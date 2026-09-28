const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,95}$/i;
const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

export const PROVIDER_ERROR_CATEGORIES = Object.freeze([
  'invalid_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'rate_limited',
  'timeout',
  'unavailable',
  'not_supported',
  'conflict',
  'unknown'
]);

const SAFE_ERROR_MESSAGES = Object.freeze({
  invalid_request: 'Provider request was invalid.',
  unauthorized: 'Provider authorization is required.',
  forbidden: 'Provider access was denied.',
  not_found: 'Provider resource was not found.',
  rate_limited: 'Provider rate limit was reached.',
  timeout: 'Provider request timed out.',
  unavailable: 'Provider is temporarily unavailable.',
  not_supported: 'Provider operation is not supported.',
  conflict: 'Provider operation conflicted with current state.',
  unknown: 'Provider operation failed.'
});

function deepFreeze(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) deepFreeze(child, seen);
  return Object.freeze(value);
}

function boundedText(value, label, maxLength, { required = true } = {}) {
  if (value === undefined || value === null) {
    if (!required) return '';
    throw new TypeError(`${label} is required`);
  }
  if (typeof value !== 'string' || value.length > maxLength || (required && value.length === 0)) {
    throw new TypeError(`${label} is invalid`);
  }
  return value;
}

function boundedId(value, label) {
  const id = boundedText(value, label, 96);
  if (!ID_PATTERN.test(id)) throw new TypeError(`${label} must be an internal identifier`);
  return id;
}

function boundedProviderReference(value, label = 'Provider reference') {
  return boundedText(value, label, 200);
}

export class EmailProviderError extends Error {
  constructor(category, { traceRef = null, retryable = false } = {}) {
    if (!PROVIDER_ERROR_CATEGORIES.includes(category)) category = 'unknown';
    super(SAFE_ERROR_MESSAGES[category]);
    this.name = 'EmailProviderError';
    this.category = category;
    this.retryable = Boolean(retryable);
    this.traceRef = traceRef || null;
  }

  toJSON() {
    return {
      name: this.name,
      category: this.category,
      retryable: this.retryable,
      traceRef: this.traceRef
    };
  }
}

export function makeTraceRef({ providerType = 'unknown', operation, accountId, resourceType, providerId } = {}) {
  const trace = {
    providerType: boundedText(providerType, 'Provider type', 64),
    operation: boundedText(operation, 'Provider operation', 64)
  };
  if (accountId !== undefined) trace.accountId = boundedId(accountId, 'Account ID');
  if (resourceType !== undefined) trace.resourceType = boundedText(resourceType, 'Resource type', 64);
  if (providerId !== undefined) trace.providerId = boundedProviderReference(providerId);
  return deepFreeze(trace);
}

export function boundedLimit(limit = DEFAULT_PAGE_SIZE) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new EmailProviderError('invalid_request');
  }
  return limit;
}

export function encodePageCursor(offset) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new EmailProviderError('invalid_request');
  return Buffer.from(String(offset), 'utf8').toString('base64url');
}

export function decodePageCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return 0;
  if (typeof cursor !== 'string' || cursor.length > 100) throw new EmailProviderError('invalid_request');
  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^\d+$/.test(decoded)) throw new EmailProviderError('invalid_request');
  const offset = Number(decoded);
  if (!Number.isSafeInteger(offset)) throw new EmailProviderError('invalid_request');
  return offset;
}

export function normalizePerson({ name = '', address, providerContactId } = {}) {
  const person = {
    name: boundedText(name, 'Person name', 200, { required: false }),
    address: boundedText(address, 'Person address', 320)
  };
  if (providerContactId !== undefined) person.providerContactId = boundedProviderReference(providerContactId, 'Provider contact ID');
  return deepFreeze(person);
}

export function normalizeRecipients({ to = [], cc = [], bcc = [] } = {}) {
  if (![to, cc, bcc].every(Array.isArray)) throw new TypeError('Recipients must be arrays');
  return deepFreeze({
    to: to.map((recipient) => normalizePerson(recipient)),
    cc: cc.map((recipient) => normalizePerson(recipient)),
    bcc: bcc.map((recipient) => normalizePerson(recipient))
  });
}

export function normalizeAttachmentRef({ id, filename, mediaType, size, providerAttachmentId } = {}) {
  const attachment = {
    id: boundedId(id, 'Attachment ID'),
    filename: boundedText(filename, 'Attachment filename', 255),
    mediaType: boundedText(mediaType, 'Attachment media type', 160),
    size: Number.isSafeInteger(size) && size >= 0 ? size : 0
  };
  if (providerAttachmentId !== undefined) attachment.providerAttachmentId = boundedProviderReference(providerAttachmentId, 'Provider attachment ID');
  return deepFreeze(attachment);
}

export function normalizeCapabilities(input = {}) {
  const fields = ['read', 'metadataSearch', 'fullSearch', 'draft', 'send', 'folders', 'threadSupport', 'attachmentMetadata'];
  const capabilities = Object.fromEntries(fields.map((field) => [field, Boolean(input[field])]));
  return deepFreeze(capabilities);
}

export function normalizeEmailAccount({ id, providerType, providerAccountId, displayLabel, connectionState = 'connected', capabilities } = {}) {
  if (!['connected', 'needs_auth', 'disconnected', 'error'].includes(connectionState)) throw new TypeError('Connection state is invalid');
  return deepFreeze({
    id: boundedId(id, 'Account ID'),
    providerType: boundedText(providerType, 'Provider type', 64),
    providerAccountId: boundedProviderReference(providerAccountId, 'Provider account ID'),
    displayLabel: boundedText(displayLabel, 'Account display label', 160),
    connectionState,
    capabilities: normalizeCapabilities(capabilities)
  });
}

export function normalizeFolder({ id, accountId, name, system = 'custom' } = {}) {
  return deepFreeze({
    id: boundedId(id, 'Folder ID'),
    accountId: boundedId(accountId, 'Account ID'),
    name: boundedText(name, 'Folder name', 160),
    system: boundedText(system, 'Folder system', 64)
  });
}

export function normalizeMessage({
  id,
  accountId,
  providerMessageId,
  threadId,
  providerThreadId,
  sender,
  recipients,
  subject,
  body,
  attachmentRefs = [],
  timestamp,
  folder,
  readState = 'unread',
  isDraft = false
} = {}) {
  if (!['read', 'unread'].includes(readState)) throw new TypeError('Read state is invalid');
  if (typeof timestamp !== 'string' || Number.isNaN(Date.parse(timestamp))) throw new TypeError('Message timestamp is invalid');
  const normalizedBody = typeof body === 'string'
    ? { text: boundedText(body, 'Message body', 100_000, { required: false }), htmlAvailable: false }
    : { text: boundedText(body?.text, 'Message body', 100_000, { required: false }), htmlAvailable: Boolean(body?.htmlAvailable) };
  return deepFreeze({
    id: boundedId(id, 'Message ID'),
    accountId: boundedId(accountId, 'Account ID'),
    providerMessageId: boundedProviderReference(providerMessageId, 'Provider message ID'),
    threadId: boundedId(threadId, 'Thread ID'),
    providerThreadId: boundedProviderReference(providerThreadId, 'Provider thread ID'),
    sender: normalizePerson(sender),
    recipients: normalizeRecipients(recipients),
    subject: boundedText(subject, 'Message subject', 998, { required: false }),
    body: deepFreeze(normalizedBody),
    attachmentRefs: attachmentRefs.map((attachment) => normalizeAttachmentRef(attachment)),
    timestamp,
    folder: normalizeFolder(folder),
    readState,
    isDraft: Boolean(isDraft)
  });
}

export function normalizeThread({ id, accountId, providerThreadId, messageIds, subject = '' } = {}) {
  if (!Array.isArray(messageIds) || messageIds.length === 0) throw new TypeError('Thread message IDs are required');
  return deepFreeze({
    id: boundedId(id, 'Thread ID'),
    accountId: boundedId(accountId, 'Account ID'),
    providerThreadId: boundedProviderReference(providerThreadId, 'Provider thread ID'),
    messageIds: messageIds.map((messageId) => boundedId(messageId, 'Message ID')),
    subject: boundedText(subject, 'Thread subject', 998, { required: false })
  });
}
