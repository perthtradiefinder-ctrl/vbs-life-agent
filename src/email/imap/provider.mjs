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

function providerIdToInternal(prefix, providerId) {
  const encoded = Buffer.from(providerId, 'utf8').toString('base64url');
  if (encoded.length <= 70) return `${prefix}_${encoded}`;
  return `${prefix}_${createHash('sha256').update(providerId).digest('hex').slice(0, 40)}`;
}

function encodeCursor(cursor) {
  if (!cursor) return null;
  return Buffer.from(JSON.stringify({ version: 1, cursor }), 'utf8').toString('base64url');
}

function decodeCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (parsed.version !== 1 || typeof parsed.cursor !== 'string' || parsed.cursor.length === 0 || parsed.cursor.length > 1000) throw new Error('invalid');
    return parsed.cursor;
  } catch {
    throw new EmailProviderError('invalid_request');
  }
}

function parseAddress(raw) {
  if (typeof raw === 'object' && raw !== null) {
    return {
      name: typeof raw.name === 'string' ? raw.name : '',
      address: typeof raw.address === 'string' && raw.address.length > 0 ? raw.address : 'unknown@provider.invalid'
    };
  }
  const value = typeof raw === 'string' ? raw.trim() : '';
  const match = value.match(/^(.*?)\s*<([^>]+)>$/);
  if (!match) return { name: '', address: value || 'unknown@provider.invalid' };
  return { name: match[1].replace(/^"|"$/g, '').trim(), address: match[2].trim() };
}

function parseAddresses(raw) {
  if (Array.isArray(raw)) return raw.map((item) => parseAddress(item));
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  return raw.split(/,\s*(?=[^<,]+@)/).map((part) => parseAddress(part));
}

function folderSystem(raw = {}) {
  const name = (raw.system || raw.name || raw.path || '').toLowerCase().replace(/[^a-z]/g, '');
  const systems = new Map([
    ['inbox', 'inbox'],
    ['sent', 'sent'],
    ['sentmail', 'sent'],
    ['drafts', 'draft'],
    ['draft', 'draft'],
    ['trash', 'trash'],
    ['deleteditems', 'trash'],
    ['bulkmail', 'spam'],
    ['spam', 'spam'],
    ['junk', 'spam'],
    ['archive', 'archive']
  ]);
  return systems.get(name) || 'custom';
}

function bodyFromRaw(raw, includeBody) {
  if (!includeBody) return { text: '', htmlAvailable: false };
  return {
    text: typeof raw.bodyText === 'string' ? raw.bodyText : '',
    htmlAvailable: Boolean(raw.htmlAvailable || raw.bodyHtmlAvailable)
  };
}

function attachmentRefs(raw, providerType) {
  if (!Array.isArray(raw.attachments)) return [];
  return raw.attachments.map((attachment) => ({
    id: providerIdToInternal(`attachment_${providerType}`, attachment.id || `${raw.id}:${attachment.filename}`),
    filename: attachment.filename || attachment.name || 'attachment',
    mediaType: attachment.mediaType || attachment.contentType || 'application/octet-stream',
    size: Number.isSafeInteger(attachment.size) ? attachment.size : 0,
    providerAttachmentId: attachment.id
  })).filter((attachment) => attachment.providerAttachmentId);
}

function threadProviderId(raw) {
  const envelope = raw.envelope || {};
  if (typeof raw.threadId === 'string' && raw.threadId.length > 0) return raw.threadId;
  if (typeof envelope.inReplyTo === 'string' && envelope.inReplyTo.length > 0) return envelope.inReplyTo;
  if (Array.isArray(envelope.references) && envelope.references.length > 0) return envelope.references[0];
  if (typeof envelope.messageId === 'string' && envelope.messageId.length > 0) return envelope.messageId;
  return raw.id;
}

export class ImapSmtpEmailProvider extends EmailProvider {
  #accountId;
  #displayLabel;
  #providerAccountId;
  #providerType;
  #transport;
  #manualAuth;
  #supportsFullSearch;
  #supportsBodyRead;
  #messageIds = new Map();
  #threadIds = new Map();

  constructor({
    accountId,
    displayLabel = 'IMAP account',
    providerAccountId = 'imap-account',
    providerType = 'imap',
    transport,
    manualAuth = {},
    supportsFullSearch = false,
    supportsBodyRead = true
  } = {}) {
    super();
    if (!['imap', 'yahoo'].includes(providerType)) throw new TypeError('IMAP provider type is invalid');
    if (typeof accountId !== 'string' || accountId.length === 0 || typeof displayLabel !== 'string' || displayLabel.length === 0) throw new TypeError('IMAP account identity is required');
    if (!transport || typeof transport.listMailboxes !== 'function' || typeof transport.searchMessages !== 'function' || typeof transport.getMessage !== 'function' || typeof transport.getThread !== 'function' || typeof transport.health !== 'function') {
      throw new TypeError('IMAP/SMTP transport is required');
    }
    this.#accountId = accountId;
    this.#displayLabel = displayLabel;
    this.#providerAccountId = providerAccountId;
    this.#providerType = providerType;
    this.#transport = transport;
    this.#manualAuth = Object.freeze({
      mode: manualAuth.mode || 'server_secret',
      requiredSecretKeys: Array.isArray(manualAuth.requiredSecretKeys) ? [...manualAuth.requiredSecretKeys] : []
    });
    this.#supportsFullSearch = Boolean(supportsFullSearch);
    this.#supportsBodyRead = Boolean(supportsBodyRead);
  }

  #trace(operation, { resourceType, providerId } = {}) {
    return makeTraceRef({ providerType: this.#providerType, operation, accountId: this.#accountId, resourceType, providerId });
  }

  #requireAccount(accountId, operation) {
    if (accountId !== this.#accountId) throw new EmailProviderError('not_found', { traceRef: this.#trace(operation, { resourceType: 'account' }) });
  }

  #rememberMessage(providerMessageId) {
    const id = providerIdToInternal(`message_${this.#providerType}`, providerMessageId);
    this.#messageIds.set(id, providerMessageId);
    return id;
  }

  #rememberThread(providerThreadId) {
    const id = providerIdToInternal(`thread_${this.#providerType}`, providerThreadId);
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

  #normalizeFolder(raw) {
    if (!raw || typeof raw.id !== 'string') throw new EmailProviderError('unknown', { traceRef: this.#trace('normalizeFolder') });
    return normalizeFolder({
      id: providerIdToInternal(`folder_${this.#providerType}`, raw.id),
      accountId: this.#accountId,
      name: raw.name || raw.path || raw.id,
      system: folderSystem(raw)
    });
  }

  #normalizeMessage(raw, { includeBody = false } = {}) {
    if (!raw || typeof raw.id !== 'string') throw new EmailProviderError('unknown', { traceRef: this.#trace('normalizeMessage') });
    const envelope = raw.envelope || {};
    const providerThreadId = threadProviderId(raw);
    const folder = raw.folder || { id: raw.folderId || 'INBOX', name: raw.folderName || raw.mailbox || 'INBOX' };
    const flags = Array.isArray(raw.flags) ? raw.flags.map((flag) => String(flag).toLowerCase()) : [];
    return normalizeMessage({
      id: this.#rememberMessage(raw.id),
      accountId: this.#accountId,
      providerMessageId: raw.id,
      threadId: this.#rememberThread(providerThreadId),
      providerThreadId,
      sender: parseAddress(envelope.from || raw.from),
      recipients: {
        to: parseAddresses(envelope.to || raw.to),
        cc: parseAddresses(envelope.cc || raw.cc),
        bcc: parseAddresses(envelope.bcc || raw.bcc)
      },
      subject: envelope.subject || raw.subject || '',
      body: bodyFromRaw(raw, includeBody),
      attachmentRefs: includeBody ? attachmentRefs(raw, this.#providerType) : [],
      timestamp: envelope.date || raw.date || new Date(0).toISOString(),
      folder: {
        id: providerIdToInternal(`folder_${this.#providerType}`, folder.id || folder.path || folder.name || 'INBOX'),
        accountId: this.#accountId,
        name: folder.name || folder.path || folder.id || 'INBOX',
        system: folderSystem(folder)
      },
      readState: flags.includes('\\seen') || flags.includes('seen') ? 'read' : 'unread',
      isDraft: flags.includes('\\draft') || flags.includes('draft')
    });
  }

  async authorize() {
    return {
      status: 'manual_secret_required',
      mode: this.#manualAuth.mode,
      requiredSecretKeys: this.#manualAuth.requiredSecretKeys,
      traceRef: this.#trace('authorize')
    };
  }

  async listAccounts({ limit = 1, cursor } = {}) {
    const pageSize = boundedLimit(limit);
    if (cursor) throw new EmailProviderError('invalid_request', { traceRef: this.#trace('listAccounts', { resourceType: 'account' }) });
    const account = normalizeEmailAccount({
      id: this.#accountId,
      providerType: this.#providerType,
      providerAccountId: this.#providerAccountId,
      displayLabel: this.#displayLabel,
      connectionState: 'connected',
      capabilities: {
        read: true,
        metadataSearch: true,
        fullSearch: this.#supportsFullSearch,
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
    const response = await this.#transport.listMailboxes({
      accountId: this.#accountId,
      limit: pageSize,
      cursor: decodeCursor(cursor),
      traceRef: this.#trace('listFolders', { resourceType: 'folder' })
    });
    return {
      items: (response.items || []).slice(0, pageSize).map((folder) => this.#normalizeFolder(folder)),
      nextCursor: encodeCursor(response.nextCursor),
      traceRef: this.#trace('listFolders', { resourceType: 'folder' })
    };
  }

  async search({ accountId, query = '', limit = 20, cursor, folderId = 'INBOX' } = {}) {
    this.#requireAccount(accountId, 'search');
    const pageSize = boundedLimit(limit);
    if (typeof query !== 'string' || query.length > 500) throw new EmailProviderError('invalid_request', { traceRef: this.#trace('search', { resourceType: 'message' }) });
    if (query && !this.#supportsFullSearch) throw new EmailProviderError('not_supported', { traceRef: this.#trace('search', { resourceType: 'message' }) });
    const response = await this.#transport.searchMessages({
      accountId: this.#accountId,
      folderId,
      query,
      limit: pageSize,
      cursor: decodeCursor(cursor),
      includeBody: false,
      traceRef: this.#trace('search', { resourceType: 'message' })
    });
    return {
      items: (response.items || []).slice(0, pageSize).map((message) => this.#normalizeMessage(message, { includeBody: false })),
      nextCursor: encodeCursor(response.nextCursor),
      traceRef: this.#trace('search', { resourceType: 'message' })
    };
  }

  async getMessage({ accountId, messageId, includeBody = false } = {}) {
    this.#requireAccount(accountId, 'getMessage');
    if (includeBody && !this.#supportsBodyRead) throw new EmailProviderError('not_supported', { traceRef: this.#trace('getMessage', { resourceType: 'message' }) });
    const providerMessageId = this.#resolveProviderId(messageId, `message_${this.#providerType}`, this.#messageIds);
    const raw = await this.#transport.getMessage({
      accountId: this.#accountId,
      messageId: providerMessageId,
      includeBody,
      traceRef: this.#trace('getMessage', { resourceType: 'message', providerId: providerMessageId })
    });
    return { message: this.#normalizeMessage(raw, { includeBody }), traceRef: this.#trace('getMessage', { resourceType: 'message', providerId: providerMessageId }) };
  }

  async getThread({ accountId, threadId, includeBody = false } = {}) {
    this.#requireAccount(accountId, 'getThread');
    if (includeBody && !this.#supportsBodyRead) throw new EmailProviderError('not_supported', { traceRef: this.#trace('getThread', { resourceType: 'thread' }) });
    const providerThreadId = this.#resolveProviderId(threadId, `thread_${this.#providerType}`, this.#threadIds);
    const response = await this.#transport.getThread({
      accountId: this.#accountId,
      threadId: providerThreadId,
      includeBody,
      limit: 50,
      traceRef: this.#trace('getThread', { resourceType: 'thread', providerId: providerThreadId })
    });
    const messages = (response.items || []).map((message) => this.#normalizeMessage(message, { includeBody }));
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

  async sendApprovedDraft() {
    throw new EmailProviderError('not_supported', { traceRef: this.#trace('sendApprovedDraft', { resourceType: 'draft' }) });
  }

  async health() {
    await this.#transport.health({ accountId: this.#accountId, traceRef: this.#trace('health') });
    return { status: 'ok', traceRef: this.#trace('health') };
  }

  async capabilities({ accountId } = {}) {
    this.#requireAccount(accountId, 'capabilities');
    return {
      accountId: this.#accountId,
      capabilities: {
        read: true,
        metadataSearch: true,
        fullSearch: this.#supportsFullSearch,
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
