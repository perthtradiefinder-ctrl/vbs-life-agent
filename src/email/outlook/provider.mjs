import { createHash } from 'node:crypto';
import { computeApprovalHash, normalizeOutboundContent } from '../../approval/content.mjs';
import { ApprovalPermitError } from '../../approval/authority.mjs';
import {
  EmailProviderError,
  boundedLimit,
  makeTraceRef,
  normalizeEmailAccount,
  normalizeFolder,
  normalizeMessage,
  normalizeThread
} from '../contracts.mjs';
import { EmailProvider } from '../provider.mjs';
import {
  GRAPH_MAIL_READ_BASIC_SCOPE,
  GRAPH_MAIL_READ_SCOPE,
  buildGraphAuthorizationUrl
} from './oauth.mjs';

const METADATA_SELECT = [
  'id',
  'conversationId',
  'subject',
  'sender',
  'from',
  'toRecipients',
  'ccRecipients',
  'bccRecipients',
  'receivedDateTime',
  'parentFolderId',
  'isRead',
  'isDraft',
  'hasAttachments',
  'internetMessageId'
].join(',');

const FULL_SELECT = `${METADATA_SELECT},body`;

function providerIdToInternal(prefix, providerId) {
  const encoded = Buffer.from(providerId, 'utf8').toString('base64url');
  if (encoded.length <= 70) return `${prefix}_${encoded}`;
  return `${prefix}_${createHash('sha256').update(providerId).digest('hex').slice(0, 40)}`;
}

function encodeGraphCursor(nextLink) {
  if (!nextLink) return null;
  return Buffer.from(JSON.stringify({ version: 1, nextLink }), 'utf8').toString('base64url');
}

function decodeGraphCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (parsed.version !== 1 || typeof parsed.nextLink !== 'string' || parsed.nextLink.length === 0 || parsed.nextLink.length > 3000) throw new Error('invalid');
    return parsed.nextLink;
  } catch {
    throw new EmailProviderError('invalid_request');
  }
}

function parseGraphPerson(input) {
  const email = input?.emailAddress || input || {};
  return {
    name: typeof email.name === 'string' ? email.name : '',
    address: typeof email.address === 'string' && email.address.length > 0 ? email.address : 'unknown@provider.invalid'
  };
}

function parseGraphRecipients(input) {
  return Array.isArray(input) ? input.map((item) => parseGraphPerson(item)) : [];
}

function folderSystem(folder = {}) {
  const wellKnown = (folder.wellKnownName || folder.displayName || '').toLowerCase().replace(/\s+/g, '');
  const systems = new Map([
    ['inbox', 'inbox'],
    ['sentitems', 'sent'],
    ['sent', 'sent'],
    ['drafts', 'draft'],
    ['deleteditems', 'trash'],
    ['trash', 'trash'],
    ['junkemail', 'spam'],
    ['junk', 'spam'],
    ['archive', 'archive']
  ]);
  return systems.get(wellKnown) || 'custom';
}

function graphBody(raw, includeBody) {
  if (!includeBody) return { text: '', htmlAvailable: false };
  const content = typeof raw.body?.content === 'string' ? raw.body.content : '';
  const contentType = typeof raw.body?.contentType === 'string' ? raw.body.contentType.toLowerCase() : '';
  return { text: contentType === 'text' ? content : '', htmlAvailable: contentType === 'html' && content.length > 0 };
}

function attachmentRefs(raw) {
  if (!Array.isArray(raw.attachments)) return [];
  return raw.attachments.map((attachment) => ({
    id: providerIdToInternal('attachment_outlook', attachment.id || `${raw.id}:${attachment.name}`),
    filename: attachment.name || 'attachment',
    mediaType: attachment.contentType || 'application/octet-stream',
    size: Number.isSafeInteger(attachment.size) ? attachment.size : 0,
    providerAttachmentId: attachment.id
  })).filter((attachment) => attachment.providerAttachmentId);
}

function quotedSearch(query) {
  const value = query.replace(/["\\]/g, ' ').trim();
  if (!value) return undefined;
  return `"${value}"`;
}

function graphFilterValue(value) {
  return String(value).replace(/'/g, "''");
}

export class OutlookEmailProvider extends EmailProvider {
  #accountId;
  #displayLabel;
  #providerAccountId;
  #clientId;
  #redirectUri;
  #tenant;
  #scopes;
  #transport;
  #approvalAuthority;
  #messageIds = new Map();
  #threadIds = new Map();

  constructor({ accountId, displayLabel = 'Outlook account', providerAccountId = 'me', clientId, redirectUri, tenant = 'common', scopes = [GRAPH_MAIL_READ_BASIC_SCOPE], transport, approvalAuthority } = {}) {
    super();
    if (typeof accountId !== 'string' || accountId.length === 0 || typeof displayLabel !== 'string' || displayLabel.length === 0) throw new TypeError('Outlook account identity is required');
    if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((scope) => ![GRAPH_MAIL_READ_BASIC_SCOPE, GRAPH_MAIL_READ_SCOPE].includes(scope))) throw new TypeError('Outlook adapter scopes are restricted to read-only scopes');
    if (!transport || typeof transport.request !== 'function') throw new TypeError('Outlook Graph transport is required');
    this.#accountId = accountId;
    this.#displayLabel = displayLabel;
    this.#providerAccountId = providerAccountId;
    this.#clientId = clientId;
    this.#redirectUri = redirectUri;
    this.#tenant = tenant;
    this.#scopes = new Set(scopes);
    this.#transport = transport;
    this.#approvalAuthority = approvalAuthority;
  }

  #trace(operation, { resourceType, providerId } = {}) {
    return makeTraceRef({ providerType: 'outlook', operation, accountId: this.#accountId, resourceType, providerId });
  }

  #requireAccount(accountId, operation) {
    if (accountId !== this.#accountId) throw new EmailProviderError('not_found', { traceRef: this.#trace(operation, { resourceType: 'account' }) });
  }

  #hasFullRead() {
    return this.#scopes.has(GRAPH_MAIL_READ_SCOPE);
  }

  #hasApprovedSend() {
    return typeof this.#approvalAuthority?.consume === 'function' && typeof this.#approvalAuthority?.verify === 'function' && typeof this.#transport.sendApprovedDraft === 'function';
  }

  async replyContext(message) {
    const profile = await this.#transport.profile();
    const accountLabel = profile?.mail || profile?.userPrincipalName;
    if (!profile?.id || !accountLabel) throw new EmailProviderError('unauthorized');
    return { subject: /^re:/i.test(message.subject) ? message.subject : `Re: ${message.subject}`, replyToMessageId: message.providerMessageId, providerAccountId: profile.id, accountLabel };
  }

  #rememberMessage(providerMessageId) {
    const id = providerIdToInternal('message_outlook', providerMessageId);
    this.#messageIds.set(id, providerMessageId);
    return id;
  }

  #rememberThread(providerThreadId) {
    const id = providerIdToInternal('thread_outlook', providerThreadId);
    this.#threadIds.set(id, providerThreadId);
    return id;
  }

  #resolveProviderId(value, prefix, cache) {
    if (cache.has(value)) return cache.get(value);
    if (typeof value === 'string' && value.startsWith(`${prefix}_`)) {
      const encoded = value.slice(prefix.length + 1);
      try {
        const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
        if (decoded) return decoded;
      } catch { /* fall through to provider ID handling */ }
    }
    if (typeof value === 'string' && value.length > 0) return value;
    throw new EmailProviderError('invalid_request');
  }

  async #request(operation, path, query = {}, headers = {}) {
    return this.#transport.request({ path, query, headers, traceRef: this.#trace(operation) });
  }

  #normalizeFolder(raw) {
    if (!raw || typeof raw.id !== 'string') throw new EmailProviderError('unknown', { traceRef: this.#trace('normalizeFolder') });
    return normalizeFolder({
      id: providerIdToInternal('folder_outlook', raw.id),
      accountId: this.#accountId,
      name: raw.displayName || raw.id,
      system: folderSystem(raw)
    });
  }

  #normalizeMessage(raw, { includeBody = false } = {}) {
    if (!raw || typeof raw.id !== 'string') throw new EmailProviderError('unknown', { traceRef: this.#trace('normalizeMessage') });
    const providerThreadId = typeof raw.conversationId === 'string' && raw.conversationId.length > 0 ? raw.conversationId : raw.id;
    const folderProviderId = raw.parentFolderId || 'unknown';
    return normalizeMessage({
      id: this.#rememberMessage(raw.id),
      accountId: this.#accountId,
      providerMessageId: raw.id,
      threadId: this.#rememberThread(providerThreadId),
      providerThreadId,
      sender: parseGraphPerson(raw.sender || raw.from),
      recipients: {
        to: parseGraphRecipients(raw.toRecipients),
        cc: parseGraphRecipients(raw.ccRecipients),
        bcc: parseGraphRecipients(raw.bccRecipients)
      },
      subject: raw.subject || '',
      body: graphBody(raw, includeBody),
      attachmentRefs: includeBody ? attachmentRefs(raw) : [],
      timestamp: raw.receivedDateTime || new Date(0).toISOString(),
      folder: { id: providerIdToInternal('folder_outlook', folderProviderId), accountId: this.#accountId, name: folderProviderId, system: 'custom' },
      readState: raw.isRead ? 'read' : 'unread',
      isDraft: Boolean(raw.isDraft)
    });
  }

  async authorize({ state, codeChallenge } = {}) {
    if (typeof this.#clientId !== 'string' || this.#clientId.length === 0 || typeof this.#redirectUri !== 'string' || this.#redirectUri.length === 0) {
      throw new EmailProviderError('invalid_request', { traceRef: this.#trace('authorize') });
    }
    return {
      status: 'authorization_required',
      authorizationUrl: buildGraphAuthorizationUrl({
        clientId: this.#clientId,
        redirectUri: this.#redirectUri,
        state,
        scopes: [...this.#scopes],
        tenant: this.#tenant,
        codeChallenge
      }),
      traceRef: this.#trace('authorize')
    };
  }

  async listAccounts({ limit = 1, cursor } = {}) {
    const pageSize = boundedLimit(limit);
    if (cursor) throw new EmailProviderError('invalid_request', { traceRef: this.#trace('listAccounts', { resourceType: 'account' }) });
    const account = normalizeEmailAccount({
      id: this.#accountId,
      providerType: 'outlook',
      providerAccountId: this.#providerAccountId,
      displayLabel: this.#displayLabel,
      connectionState: 'connected',
      capabilities: {
        read: true,
        metadataSearch: true,
        fullSearch: this.#hasFullRead(),
        draft: false,
        send: this.#hasApprovedSend(),
        folders: true,
        threadSupport: true,
        attachmentMetadata: true
      }
    });
    return { items: pageSize > 0 ? [account] : [], nextCursor: null, traceRef: this.#trace('listAccounts', { resourceType: 'account' }) };
  }

  async listFolders({ accountId, limit = 20, cursor } = {}) {
    this.#requireAccount(accountId, 'listFolders');
    const pageSize = boundedLimit(limit);
    const nextLink = decodeGraphCursor(cursor);
    const response = await this.#request('listFolders', nextLink || '/mailFolders', nextLink ? {} : {
      $top: pageSize,
      $select: 'id,displayName,parentFolderId,totalItemCount,unreadItemCount,wellKnownName,isHidden',
      includeHiddenFolders: false
    });
    const folders = (response.value || []).slice(0, pageSize).map((folder) => this.#normalizeFolder(folder));
    return { items: folders, nextCursor: encodeGraphCursor(response['@odata.nextLink']), traceRef: this.#trace('listFolders', { resourceType: 'folder' }) };
  }

  async search({ accountId, query = '', limit = 20, cursor } = {}) {
    this.#requireAccount(accountId, 'search');
    const pageSize = boundedLimit(limit);
    if (typeof query !== 'string' || query.length > 500) throw new EmailProviderError('invalid_request', { traceRef: this.#trace('search', { resourceType: 'message' }) });
    if (query && !this.#hasFullRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('search', { resourceType: 'message' }) });
    const nextLink = decodeGraphCursor(cursor);
    const response = await this.#request('search', nextLink || '/messages', nextLink ? {} : {
      $top: pageSize,
      $select: METADATA_SELECT,
      $search: quotedSearch(query)
    });
    const messages = (response.value || []).slice(0, pageSize).map((message) => this.#normalizeMessage(message, { includeBody: false }));
    return { items: messages, nextCursor: encodeGraphCursor(response['@odata.nextLink']), traceRef: this.#trace('search', { resourceType: 'message' }) };
  }

  async getMessage({ accountId, messageId, includeBody = false } = {}) {
    this.#requireAccount(accountId, 'getMessage');
    if (includeBody && !this.#hasFullRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('getMessage', { resourceType: 'message' }) });
    const providerMessageId = this.#resolveProviderId(messageId, 'message_outlook', this.#messageIds);
    const message = await this.#request('getMessage', `/messages/${encodeURIComponent(providerMessageId)}`, {
      $select: includeBody ? FULL_SELECT : METADATA_SELECT
    }, includeBody ? { Prefer: 'outlook.body-content-type="text"' } : {});
    return { message: this.#normalizeMessage(message, { includeBody }), traceRef: this.#trace('getMessage', { resourceType: 'message', providerId: providerMessageId }) };
  }

  async getThread({ accountId, threadId, includeBody = false } = {}) {
    this.#requireAccount(accountId, 'getThread');
    if (includeBody && !this.#hasFullRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('getThread', { resourceType: 'thread' }) });
    const providerThreadId = this.#resolveProviderId(threadId, 'thread_outlook', this.#threadIds);
    const response = await this.#request('getThread', '/messages', {
      $top: 50,
      $select: includeBody ? FULL_SELECT : METADATA_SELECT,
      $filter: `conversationId eq '${graphFilterValue(providerThreadId)}'`,
      $orderby: 'receivedDateTime asc'
    }, includeBody ? { Prefer: 'outlook.body-content-type="text"' } : {});
    const messages = (response.value || []).map((message) => this.#normalizeMessage(message, { includeBody }));
    if (messages.length === 0) throw new EmailProviderError('not_found', { traceRef: this.#trace('getThread', { resourceType: 'thread', providerId: providerThreadId }) });
    const thread = normalizeThread({
      id: this.#rememberThread(providerThreadId),
      accountId: this.#accountId,
      providerThreadId,
      messageIds: messages.map((message) => message.id),
      subject: messages[0].subject
    });
    return { thread, messages, traceRef: this.#trace('getThread', { resourceType: 'thread', providerId: providerThreadId }) };
  }

  async createDraft() {
    throw new EmailProviderError('not_supported', { traceRef: this.#trace('createDraft', { resourceType: 'draft' }) });
  }

  async sendApprovedDraft({ accountId, recipients, subject, body, threadId, replyToMessageId, providerAccountId, accountLabel, contentHash, idempotencyKey, approvalPermit } = {}) {
    this.#requireAccount(accountId, 'sendApprovedDraft');
    if (!this.#hasApprovedSend()) throw new EmailProviderError('not_supported');
    const content = normalizeOutboundContent({ providerType: 'outlook', accountId, recipients, subject, body, threadId, replyToMessageId, providerAccountId, accountLabel });
    if (!content.replyToMessageId || !content.providerAccountId || !content.accountLabel || computeApprovalHash(content) !== contentHash) throw new EmailProviderError('forbidden');
    try {
      this.#approvalAuthority.consume(approvalPermit, { providerType: 'outlook', accountId, contentHash, idempotencyKey });
    } catch (error) {
      if (error instanceof ApprovalPermitError) throw new EmailProviderError('forbidden');
      throw error;
    }
    let profile;
    let message;
    let failureStage = 'verify_account';
    try {
      profile = await this.#transport.profile();
      if (profile?.id !== content.providerAccountId || (profile?.mail || profile?.userPrincipalName) !== content.accountLabel) throw new EmailProviderError('forbidden');
      failureStage = 'verify_source';
      ({ message } = await this.getMessage({ accountId, messageId: content.replyToMessageId, includeBody: false }));
      if (message.threadId !== content.threadId) throw new EmailProviderError('forbidden');
    } catch (error) {
      if (error instanceof EmailProviderError) error.failureStage = failureStage;
      throw error;
    }
    const assertApproval = () => {
      try { this.#approvalAuthority.verify(approvalPermit, { providerType: 'outlook', accountId, contentHash, idempotencyKey }); }
      catch { throw new EmailProviderError('forbidden'); }
    };
    const result = await this.#transport.sendApprovedDraft({ content, providerThreadId: message.providerThreadId, assertApproval });
    return { ...result, idempotencyKey };
  }

  async health() {
    await this.#request('health', '/mailFolders', { $top: 1, $select: 'id,displayName' });
    return { status: 'ok', traceRef: this.#trace('health') };
  }

  async capabilities({ accountId } = {}) {
    this.#requireAccount(accountId, 'capabilities');
    return {
      accountId: this.#accountId,
      capabilities: {
        read: true,
        metadataSearch: true,
        fullSearch: this.#hasFullRead(),
        draft: false,
        send: this.#hasApprovedSend(),
        folders: true,
        threadSupport: true,
        attachmentMetadata: true
      },
      traceRef: this.#trace('capabilities', { resourceType: 'account' })
    };
  }
}
