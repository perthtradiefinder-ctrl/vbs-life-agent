import { createHash } from 'node:crypto';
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
import { computeApprovalHash, normalizeOutboundContent } from '../../approval/content.mjs';
import { ApprovalPermitError } from '../../approval/authority.mjs';
import {
  GMAIL_METADATA_SCOPE,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE,
  buildGmailAuthorizationUrl
} from './oauth.mjs';

const MESSAGE_HEADERS = ['From', 'To', 'Cc', 'Bcc', 'Subject', 'Date'];
const ALLOWED_SCOPES = new Set([GMAIL_READONLY_SCOPE, GMAIL_METADATA_SCOPE, GMAIL_SEND_SCOPE]);

function providerIdToInternal(prefix, providerId) {
  const encoded = Buffer.from(providerId, 'utf8').toString('base64url');
  if (encoded.length <= 70) return `${prefix}_${encoded}`;
  return `${prefix}_${createHash('sha256').update(providerId).digest('hex').slice(0, 40)}`;
}

function encodeGmailPageToken(token) {
  if (!token) return null;
  return Buffer.from(JSON.stringify({ version: 1, token }), 'utf8').toString('base64url');
}

function decodeGmailPageToken(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (parsed.version !== 1 || typeof parsed.token !== 'string' || parsed.token.length === 0 || parsed.token.length > 1000) throw new Error('invalid');
    return parsed.token;
  } catch {
    throw new EmailProviderError('invalid_request');
  }
}

function encodeFolderCursor(offset) {
  return Buffer.from(JSON.stringify({ version: 1, offset }), 'utf8').toString('base64url');
}

function decodeFolderCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (parsed.version !== 1 || !Number.isSafeInteger(parsed.offset) || parsed.offset < 0 || parsed.offset > 10000) throw new Error('invalid');
    return parsed.offset;
  } catch {
    throw new EmailProviderError('invalid_request');
  }
}

function headerMap(headers = []) {
  return new Map(headers.filter((header) => typeof header?.name === 'string').map((header) => [header.name.toLowerCase(), header.value || '']));
}

function parseAddress(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  const match = raw.match(/^(.*?)\s*<([^>]+)>$/);
  if (!match) return { name: '', address: raw || 'unknown@provider.invalid' };
  return { name: match[1].replace(/^"|"$/g, '').trim(), address: match[2].trim() };
}

function parseAddresses(value) {
  if (typeof value !== 'string' || value.trim() === '') return [];
  return value.split(/,\s*(?=[^<,]+@)/).map((part) => parseAddress(part));
}

function decodeBase64Url(value) {
  if (typeof value !== 'string' || value.length === 0) return '';
  return Buffer.from(value, 'base64url').toString('utf8');
}

function collectPayload(part, output) {
  if (!part || typeof part !== 'object') return;
  const mimeType = typeof part.mimeType === 'string' ? part.mimeType : '';
  if (part.filename && part.body?.attachmentId) {
    output.attachments.push({
      id: providerIdToInternal('attachment_gmail', part.body.attachmentId),
      filename: part.filename,
      mediaType: mimeType || 'application/octet-stream',
      size: Number.isSafeInteger(part.body.size) ? part.body.size : 0,
      providerAttachmentId: part.body.attachmentId
    });
  }
  if (part.body?.data && mimeType === 'text/plain' && !output.text) output.text = decodeBase64Url(part.body.data);
  if (part.body?.data && mimeType === 'text/html') output.htmlAvailable = true;
  for (const child of part.parts || []) collectPayload(child, output);
}

function timestampFromGmail(raw, headers) {
  const milliseconds = Number(raw.internalDate);
  if (Number.isFinite(milliseconds) && milliseconds > 0) return new Date(milliseconds).toISOString();
  const parsed = Date.parse(headers.get('date') || '');
  return Number.isNaN(parsed) ? new Date(0).toISOString() : new Date(parsed).toISOString();
}

function folderSystem(labelId) {
  const systems = new Set(['INBOX', 'SENT', 'DRAFT', 'TRASH', 'SPAM', 'STARRED', 'IMPORTANT', 'ALL', 'UNREAD']);
  return systems.has(labelId) ? labelId.toLowerCase() : 'custom';
}

function encodedSubject(subject) {
  if (!subject) return '';
  return `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
}

function formatAddress(person) {
  if (!person.name) return person.address;
  const escaped = person.name.replace(/(["\\])/g, '\\$1');
  return `"${escaped}" <${person.address}>`;
}

function recipientsHeader(list) {
  return list.map(formatAddress).join(', ');
}

function buildRawMessage(content) {
  const lines = [];
  if (content.recipients.to.length) lines.push(`To: ${recipientsHeader(content.recipients.to)}`);
  if (content.recipients.cc.length) lines.push(`Cc: ${recipientsHeader(content.recipients.cc)}`);
  if (content.recipients.bcc.length) lines.push(`Bcc: ${recipientsHeader(content.recipients.bcc)}`);
  lines.push(`Subject: ${encodedSubject(content.subject)}`);
  lines.push('MIME-Version: 1.0');
  lines.push('Content-Type: text/plain; charset=UTF-8');
  lines.push('Content-Transfer-Encoding: 8bit');
  lines.push('');
  lines.push(content.body.replace(/\r?\n/g, '\r\n'));
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

export class GmailEmailProvider extends EmailProvider {
  #accountId;
  #displayLabel;
  #clientId;
  #redirectUri;
  #scopes;
  #transport;
  #approvalAuthority;
  #messageIds = new Map();
  #threadIds = new Map();

  constructor({
    accountId,
    displayLabel = 'Gmail account',
    clientId,
    redirectUri,
    scopes = [GMAIL_READONLY_SCOPE],
    transport,
    approvalAuthority = null
  } = {}) {
    super();
    if (typeof accountId !== 'string' || accountId.length === 0 || typeof displayLabel !== 'string' || displayLabel.length === 0) {
      throw new TypeError('Gmail account identity is required');
    }
    if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((scope) => !ALLOWED_SCOPES.has(scope))) {
      throw new TypeError('Gmail adapter scopes are restricted to approved Gmail scopes');
    }
    if (!transport || typeof transport.request !== 'function') throw new TypeError('Gmail API transport is required');
    this.#accountId = accountId;
    this.#displayLabel = displayLabel;
    this.#clientId = clientId;
    this.#redirectUri = redirectUri;
    this.#scopes = new Set(scopes);
    this.#transport = transport;
    this.#approvalAuthority = approvalAuthority;
  }

  #trace(operation, { resourceType, providerId } = {}) {
    return makeTraceRef({ providerType: 'gmail', operation, accountId: this.#accountId, resourceType, providerId });
  }

  #requireAccount(accountId, operation) {
    if (accountId !== this.#accountId) throw new EmailProviderError('not_found', { traceRef: this.#trace(operation, { resourceType: 'account' }) });
  }

  #hasFullRead() {
    return this.#scopes.has(GMAIL_READONLY_SCOPE);
  }

  #hasRead() {
    return this.#hasFullRead() || this.#scopes.has(GMAIL_METADATA_SCOPE);
  }

  #hasSend() {
    return this.#scopes.has(GMAIL_SEND_SCOPE) && this.#approvalAuthority && typeof this.#approvalAuthority.consume === 'function';
  }

  #rememberMessage(providerMessageId) {
    const id = providerIdToInternal('message_gmail', providerMessageId);
    this.#messageIds.set(id, providerMessageId);
    return id;
  }

  #rememberThread(providerThreadId) {
    const id = providerIdToInternal('thread_gmail', providerThreadId);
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
      } catch { /* fall through */ }
    }
    if (typeof value === 'string' && value.length > 0) return value;
    throw new EmailProviderError('invalid_request');
  }

  async #request(operation, path, query = {}, options = {}) {
    return this.#transport.request({
      path,
      query,
      method: options.method || 'GET',
      body: options.body,
      traceRef: this.#trace(operation)
    });
  }

  #normalizeMessage(raw, { includeBody = false } = {}) {
    if (!raw || typeof raw.id !== 'string') throw new EmailProviderError('unknown', { traceRef: this.#trace('normalizeMessage') });
    const headers = headerMap(raw.payload?.headers || []);
    const payload = { text: '', htmlAvailable: false, attachments: [] };
    if (includeBody) collectPayload(raw.payload, payload);
    const labelIds = Array.isArray(raw.labelIds) ? raw.labelIds : [];
    const providerThreadId = typeof raw.threadId === 'string' && raw.threadId.length > 0 ? raw.threadId : raw.id;
    const messageId = this.#rememberMessage(raw.id);
    const threadId = this.#rememberThread(providerThreadId);
    const primaryLabel = labelIds.find((label) => label === 'INBOX') || labelIds[0] || 'ALL';
    const folderId = providerIdToInternal('folder_gmail', primaryLabel);
    return normalizeMessage({
      id: messageId,
      accountId: this.#accountId,
      providerMessageId: raw.id,
      threadId,
      providerThreadId,
      sender: parseAddress(headers.get('from')),
      recipients: {
        to: parseAddresses(headers.get('to')),
        cc: parseAddresses(headers.get('cc')),
        bcc: parseAddresses(headers.get('bcc'))
      },
      subject: headers.get('subject') || '',
      body: { text: payload.text || '', htmlAvailable: payload.htmlAvailable },
      attachmentRefs: payload.attachments,
      timestamp: timestampFromGmail(raw, headers),
      folder: { id: folderId, accountId: this.#accountId, name: primaryLabel, system: folderSystem(primaryLabel) },
      readState: labelIds.includes('UNREAD') ? 'unread' : 'read',
      isDraft: labelIds.includes('DRAFT')
    });
  }

  async authorize({ state, codeChallenge } = {}) {
    if (typeof this.#clientId !== 'string' || this.#clientId.length === 0 || typeof this.#redirectUri !== 'string' || this.#redirectUri.length === 0) {
      throw new EmailProviderError('invalid_request', { traceRef: this.#trace('authorize') });
    }
    return {
      status: 'authorization_required',
      authorizationUrl: buildGmailAuthorizationUrl({
        clientId: this.#clientId,
        redirectUri: this.#redirectUri,
        state,
        scopes: [...this.#scopes],
        codeChallenge
      }),
      traceRef: this.#trace('authorize')
    };
  }

  async listAccounts({ limit = 1, cursor } = {}) {
    if (!this.#hasRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('listAccounts', { resourceType: 'account' }) });
    const pageSize = boundedLimit(limit);
    if (cursor) throw new EmailProviderError('invalid_request', { traceRef: this.#trace('listAccounts', { resourceType: 'account' }) });
    const profile = await this.#request('listAccounts', '/profile');
    const account = normalizeEmailAccount({
      id: this.#accountId,
      providerType: 'gmail',
      providerAccountId: profile.emailAddress || 'me',
      displayLabel: this.#displayLabel,
      connectionState: 'connected',
      capabilities: {
        read: this.#hasRead(),
        metadataSearch: this.#hasRead(),
        fullSearch: this.#hasFullRead(),
        draft: false,
        send: this.#hasSend(),
        folders: this.#hasRead(),
        threadSupport: this.#hasRead(),
        attachmentMetadata: this.#hasRead()
      }
    });
    return { items: pageSize > 0 ? [account] : [], nextCursor: null, traceRef: this.#trace('listAccounts', { resourceType: 'account' }) };
  }

  async listFolders({ accountId, limit = 20, cursor } = {}) {
    this.#requireAccount(accountId, 'listFolders');
    if (!this.#hasRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('listFolders', { resourceType: 'folder' }) });
    const pageSize = boundedLimit(limit);
    const offset = decodeFolderCursor(cursor);
    const response = await this.#request('listFolders', '/labels');
    const labels = (response.labels || []).slice(offset, offset + pageSize).map((label) => normalizeFolder({
      id: providerIdToInternal('folder_gmail', label.id),
      accountId: this.#accountId,
      name: label.name || label.id,
      system: label.type === 'SYSTEM' ? folderSystem(label.id) : 'custom'
    }));
    const nextOffset = offset + labels.length;
    return {
      items: labels,
      nextCursor: nextOffset < (response.labels || []).length ? encodeFolderCursor(nextOffset) : null,
      traceRef: this.#trace('listFolders', { resourceType: 'folder' })
    };
  }

  async search({ accountId, query = '', limit = 20, cursor } = {}) {
    this.#requireAccount(accountId, 'search');
    if (!this.#hasRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('search', { resourceType: 'message' }) });
    const pageSize = boundedLimit(limit);
    if (typeof query !== 'string' || query.length > 500) throw new EmailProviderError('invalid_request', { traceRef: this.#trace('search', { resourceType: 'message' }) });
    if (query && !this.#hasFullRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('search', { resourceType: 'message' }) });
    const pageToken = decodeGmailPageToken(cursor);
    const response = await this.#request('search', '/messages', {
      maxResults: pageSize,
      pageToken,
      q: query || undefined
    });
    const messages = [];
    for (const summary of (response.messages || []).slice(0, pageSize)) {
      if (summary?.payload?.headers && typeof summary.id === 'string') {
        messages.push(this.#normalizeMessage(summary, { includeBody: false }));
      } else {
        messages.push(await this.#getNormalizedMessage(summary.id, { includeBody: false }));
      }
    }
    return { items: messages, nextCursor: encodeGmailPageToken(response.nextPageToken), traceRef: this.#trace('search', { resourceType: 'message' }) };
  }

  async #getNormalizedMessage(providerMessageId, { includeBody = false } = {}) {
    if (!this.#hasRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('getMessage', { resourceType: 'message', providerId: providerMessageId }) });
    if (includeBody && !this.#hasFullRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('getMessage', { resourceType: 'message', providerId: providerMessageId }) });
    const response = await this.#request('getMessage', `/messages/${encodeURIComponent(providerMessageId)}`, {
      format: includeBody ? 'full' : 'metadata',
      metadataHeaders: includeBody ? undefined : MESSAGE_HEADERS
    });
    return this.#normalizeMessage(response, { includeBody });
  }

  async getMessage({ accountId, messageId, includeBody = false } = {}) {
    this.#requireAccount(accountId, 'getMessage');
    const providerMessageId = this.#resolveProviderId(messageId, 'message_gmail', this.#messageIds);
    const message = await this.#getNormalizedMessage(providerMessageId, { includeBody });
    return { message, traceRef: this.#trace('getMessage', { resourceType: 'message', providerId: providerMessageId }) };
  }

  async getThread({ accountId, threadId, includeBody = false } = {}) {
    this.#requireAccount(accountId, 'getThread');
    if (!this.#hasRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('getThread', { resourceType: 'thread' }) });
    const providerThreadId = this.#resolveProviderId(threadId, 'thread_gmail', this.#threadIds);
    if (includeBody && !this.#hasFullRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('getThread', { resourceType: 'thread', providerId: providerThreadId }) });
    const response = await this.#request('getThread', `/threads/${encodeURIComponent(providerThreadId)}`, { format: includeBody ? 'full' : 'metadata' });
    const messages = (response.messages || []).map((message) => this.#normalizeMessage(message, { includeBody }));
    if (messages.length === 0) throw new EmailProviderError('not_found', { traceRef: this.#trace('getThread', { resourceType: 'thread', providerId: providerThreadId }) });
    const normalizedThread = normalizeThread({
      id: this.#rememberThread(providerThreadId),
      accountId: this.#accountId,
      providerThreadId,
      messageIds: messages.map((message) => message.id),
      subject: messages[0].subject
    });
    return { thread: normalizedThread, messages, traceRef: this.#trace('getThread', { resourceType: 'thread', providerId: providerThreadId }) };
  }

  async createDraft() {
    throw new EmailProviderError('not_supported', { traceRef: this.#trace('createDraft', { resourceType: 'draft' }) });
  }

  async sendApprovedDraft({
    accountId,
    recipients,
    subject,
    body,
    threadId = null,
    contentHash,
    idempotencyKey,
    approvalPermit
  } = {}) {
    this.#requireAccount(accountId, 'sendApprovedDraft');
    if (!this.#hasSend()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('sendApprovedDraft', { resourceType: 'draft' }) });

    const content = normalizeOutboundContent({
      providerType: 'gmail',
      accountId,
      recipients,
      subject,
      body,
      threadId
    });
    const computedHash = computeApprovalHash(content);
    if (computedHash !== contentHash) throw new EmailProviderError('forbidden', { traceRef: this.#trace('sendApprovedDraft', { resourceType: 'draft' }) });

    try {
      this.#approvalAuthority.consume(approvalPermit, {
        providerType: 'gmail',
        accountId,
        contentHash: computedHash,
        idempotencyKey
      });
    } catch (error) {
      if (error instanceof ApprovalPermitError) {
        throw new EmailProviderError('forbidden', { traceRef: this.#trace('sendApprovedDraft', { resourceType: 'draft' }) });
      }
      throw error;
    }

    let response;
    if (typeof this.#transport.sendApprovedDraft === 'function') {
      if (content.recipients.to.length !== 1 || content.recipients.cc.length !== 0 || content.recipients.bcc.length !== 0) {
        throw new EmailProviderError('not_supported', { traceRef: this.#trace('sendApprovedDraft', { resourceType: 'draft' }) });
      }
      response = await this.#transport.sendApprovedDraft({
        recipientEmail: content.recipients.to[0].address,
        body: content.body,
        threadId: content.threadId ? this.#resolveProviderId(content.threadId, 'thread_gmail', this.#threadIds) : null,
        traceRef: this.#trace('sendApprovedDraft', { resourceType: 'draft' })
      });
    } else {
      const payload = { raw: buildRawMessage(content) };
      if (content.threadId) payload.threadId = this.#resolveProviderId(content.threadId, 'thread_gmail', this.#threadIds);
      response = await this.#request('sendApprovedDraft', '/messages/send', {}, { method: 'POST', body: payload });
    }
    if (!response || typeof response.id !== 'string' || response.id.length === 0) {
      throw new EmailProviderError('unknown', { traceRef: this.#trace('sendApprovedDraft', { resourceType: 'message' }) });
    }
    return {
      providerMessageId: response.id,
      providerThreadId: typeof response.threadId === 'string' ? response.threadId : null,
      idempotencyKey,
      traceRef: this.#trace('sendApprovedDraft', { resourceType: 'message', providerId: response.id })
    };
  }

  async health() {
    if (!this.#hasRead()) throw new EmailProviderError('not_supported', { traceRef: this.#trace('health') });
    await this.#request('health', '/profile');
    return { status: 'ok', traceRef: this.#trace('health') };
  }

  async capabilities({ accountId } = {}) {
    this.#requireAccount(accountId, 'capabilities');
    return {
      accountId: this.#accountId,
      capabilities: {
        read: this.#hasRead(),
        metadataSearch: this.#hasRead(),
        fullSearch: this.#hasFullRead(),
        draft: false,
        send: this.#hasSend(),
        folders: this.#hasRead(),
        threadSupport: this.#hasRead(),
        attachmentMetadata: this.#hasRead()
      },
      traceRef: this.#trace('capabilities', { resourceType: 'account' })
    };
  }
}
