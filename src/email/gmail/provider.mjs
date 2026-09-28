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
import {
  GMAIL_METADATA_SCOPE,
  GMAIL_READONLY_SCOPE,
  buildGmailAuthorizationUrl
} from './oauth.mjs';

const MESSAGE_HEADERS = ['From', 'To', 'Cc', 'Bcc', 'Subject', 'Date'];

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

export class GmailEmailProvider extends EmailProvider {
  #accountId;
  #displayLabel;
  #clientId;
  #redirectUri;
  #scopes;
  #transport;
  #messageIds = new Map();
  #threadIds = new Map();

  constructor({ accountId, displayLabel = 'Gmail account', clientId, redirectUri, scopes = [GMAIL_READONLY_SCOPE], transport } = {}) {
    super();
    if (typeof accountId !== 'string' || accountId.length === 0 || typeof displayLabel !== 'string' || displayLabel.length === 0) throw new TypeError('Gmail account identity is required');
    if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((scope) => ![GMAIL_READONLY_SCOPE, GMAIL_METADATA_SCOPE].includes(scope))) throw new TypeError('Gmail adapter scopes are restricted to read-only scopes');
    if (!transport || typeof transport.request !== 'function') throw new TypeError('Gmail API transport is required');
    this.#accountId = accountId;
    this.#displayLabel = displayLabel;
    this.#clientId = clientId;
    this.#redirectUri = redirectUri;
    this.#scopes = new Set(scopes);
    this.#transport = transport;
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
      } catch { /* fall through to provider ID handling */ }
    }
    if (typeof value === 'string' && value.length > 0) return value;
    throw new EmailProviderError('invalid_request');
  }

  async #request(operation, path, query = {}) {
    return this.#transport.request({ path, query, traceRef: this.#trace(operation) });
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
    const normalized = normalizeMessage({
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
    return normalized;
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
        read: true,
        metadataSearch: true,
        fullSearch: this.#hasFullRead(),
        draft: false,
        send: false,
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
      messages.push(await this.#getNormalizedMessage(summary.id, { includeBody: false }));
    }
    return { items: messages, nextCursor: encodeGmailPageToken(response.nextPageToken), traceRef: this.#trace('search', { resourceType: 'message' }) };
  }

  async #getNormalizedMessage(providerMessageId, { includeBody = false } = {}) {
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

  async sendApprovedDraft() {
    throw new EmailProviderError('not_supported', { traceRef: this.#trace('sendApprovedDraft', { resourceType: 'draft' }) });
  }

  async health() {
    await this.#request('health', '/profile');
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
        send: false,
        folders: true,
        threadSupport: true,
        attachmentMetadata: true
      },
      traceRef: this.#trace('capabilities', { resourceType: 'account' })
    };
  }
}
