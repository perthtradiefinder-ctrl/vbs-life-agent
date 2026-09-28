import {
  EmailProviderError,
  boundedLimit,
  decodePageCursor,
  encodePageCursor,
  makeTraceRef,
  normalizeEmailAccount,
  normalizeFolder,
  normalizeMessage,
  normalizeRecipients,
  normalizeThread
} from './contracts.mjs';
import { EmailProvider } from './provider.mjs';
import { FAKE_EMAIL_FIXTURES } from './fake-fixtures.mjs';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function requiredText(value, label, maxLength) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new EmailProviderError('invalid_request');
  }
  return value;
}

export class FakeEmailProvider extends EmailProvider {
  #accounts;
  #folders;
  #messages;
  #threads;
  #drafts = new Map();
  #draftSequence = 0;

  constructor({ fixtures = FAKE_EMAIL_FIXTURES } = {}) {
    super();
    this.#accounts = fixtures.accounts.map((account) => normalizeEmailAccount(clone(account)));
    this.#folders = fixtures.folders.map((folder) => normalizeFolder(clone(folder)));
    this.#messages = fixtures.messages.map((message) => normalizeMessage(clone(message)));
    this.#threads = fixtures.threads.map((thread) => normalizeThread(clone(thread)));
  }

  #trace(operation, { accountId, resourceType, providerId } = {}) {
    return makeTraceRef({ providerType: 'fake', operation, accountId, resourceType, providerId });
  }

  #account(accountId, operation) {
    if (typeof accountId !== 'string' || accountId.length === 0) {
      throw new EmailProviderError('invalid_request', { traceRef: this.#trace(operation) });
    }
    const account = this.#accounts.find((candidate) => candidate.id === accountId);
    if (!account) throw new EmailProviderError('not_found', { traceRef: this.#trace(operation, { accountId, resourceType: 'account' }) });
    return account;
  }

  #page(items, { limit, cursor, operation, accountId, resourceType }) {
    const pageSize = boundedLimit(limit);
    const offset = decodePageCursor(cursor);
    if (offset > items.length) throw new EmailProviderError('invalid_request', { traceRef: this.#trace(operation, { accountId }) });
    const page = items.slice(offset, offset + pageSize);
    const nextOffset = offset + page.length;
    return {
      items: page,
      nextCursor: nextOffset < items.length ? encodePageCursor(nextOffset) : null,
      traceRef: this.#trace(operation, { accountId, resourceType })
    };
  }

  async authorize({ accountId } = {}) {
    if (accountId !== undefined) this.#account(accountId, 'authorize');
    return { status: 'not_required', traceRef: this.#trace('authorize', { accountId }) };
  }

  async listAccounts({ limit, cursor } = {}) {
    return this.#page(this.#accounts, { limit, cursor, operation: 'listAccounts', resourceType: 'account' });
  }

  async listFolders({ accountId, limit, cursor } = {}) {
    this.#account(accountId, 'listFolders');
    const folders = this.#folders.filter((folder) => folder.accountId === accountId);
    return this.#page(folders, { limit, cursor, operation: 'listFolders', accountId, resourceType: 'folder' });
  }

  async search({ accountId, query = '', limit, cursor } = {}) {
    this.#account(accountId, 'search');
    if (typeof query !== 'string' || query.length > 200) throw new EmailProviderError('invalid_request', { traceRef: this.#trace('search', { accountId }) });
    const normalizedQuery = query.trim().toLowerCase();
    const matches = this.#messages.filter((message) => {
      if (message.accountId !== accountId) return false;
      if (!normalizedQuery) return true;
      return [message.subject, message.body.text, message.sender.name, message.sender.address]
        .some((field) => field.toLowerCase().includes(normalizedQuery));
    });
    return this.#page(matches, { limit, cursor, operation: 'search', accountId, resourceType: 'message' });
  }

  async getMessage({ accountId, messageId } = {}) {
    this.#account(accountId, 'getMessage');
    if (typeof messageId !== 'string' || messageId.length === 0) {
      throw new EmailProviderError('invalid_request', { traceRef: this.#trace('getMessage', { accountId, resourceType: 'message' }) });
    }
    const message = this.#messages.find((candidate) => candidate.accountId === accountId && candidate.id === messageId);
    if (!message) throw new EmailProviderError('not_found', { traceRef: this.#trace('getMessage', { accountId, resourceType: 'message', providerId: messageId }) });
    return { message, traceRef: this.#trace('getMessage', { accountId, resourceType: 'message', providerId: message.providerMessageId }) };
  }

  async getThread({ accountId, threadId } = {}) {
    this.#account(accountId, 'getThread');
    if (typeof threadId !== 'string' || threadId.length === 0) {
      throw new EmailProviderError('invalid_request', { traceRef: this.#trace('getThread', { accountId, resourceType: 'thread' }) });
    }
    const thread = this.#threads.find((candidate) => candidate.accountId === accountId && candidate.id === threadId);
    if (!thread) throw new EmailProviderError('not_found', { traceRef: this.#trace('getThread', { accountId, resourceType: 'thread', providerId: threadId }) });
    const messages = thread.messageIds.map((messageId) => this.#messages.find((message) => message.id === messageId)).filter(Boolean);
    return { thread, messages, traceRef: this.#trace('getThread', { accountId, resourceType: 'thread', providerId: thread.providerThreadId }) };
  }

  async createDraft({ accountId, threadId, recipients, subject, body } = {}) {
    const account = this.#account(accountId, 'createDraft');
    const normalizedSubject = requiredText(subject, 'Subject', 998);
    const normalizedBody = requiredText(body, 'Body', 100_000);
    const normalizedRecipients = normalizeRecipients(recipients);
    let draftThreadId = threadId;
    let providerThreadId = `fake-thread-draft-${this.#draftSequence + 1}`;
    if (threadId !== undefined) {
      const thread = this.#threads.find((candidate) => candidate.accountId === accountId && candidate.id === threadId);
      if (!thread) throw new EmailProviderError('not_found', { traceRef: this.#trace('createDraft', { accountId, resourceType: 'thread', providerId: threadId }) });
      providerThreadId = thread.providerThreadId;
    } else {
      draftThreadId = `thread_fake_draft_${this.#draftSequence + 1}`;
    }
    const draftFolder = this.#folders.find((folder) => folder.accountId === accountId && folder.system === 'drafts') || {
      id: `folder_fake_${account.id}_drafts`,
      accountId,
      name: 'Drafts',
      system: 'drafts'
    };
    this.#draftSequence += 1;
    const draft = normalizeMessage({
      id: `message_fake_draft_${this.#draftSequence}`,
      accountId,
      providerMessageId: `fake-draft-${this.#draftSequence}`,
      threadId: draftThreadId,
      providerThreadId,
      sender: { name: 'Synthetic User', address: 'user@synthetic.test' },
      recipients: normalizedRecipients,
      subject: normalizedSubject,
      body: normalizedBody,
      attachmentRefs: [],
      timestamp: new Date().toISOString(),
      folder: draftFolder,
      readState: 'read',
      isDraft: true
    });
    this.#drafts.set(draft.id, draft);
    return { draft, traceRef: this.#trace('createDraft', { accountId, resourceType: 'draft', providerId: draft.providerMessageId }) };
  }

  async sendApprovedDraft({ accountId } = {}) {
    this.#account(accountId, 'sendApprovedDraft');
    throw new EmailProviderError('not_supported', { traceRef: this.#trace('sendApprovedDraft', { accountId, resourceType: 'draft' }) });
  }

  async health() {
    return { status: 'ok', traceRef: this.#trace('health') };
  }

  async capabilities({ accountId } = {}) {
    const account = this.#account(accountId, 'capabilities');
    return { accountId: account.id, capabilities: account.capabilities, traceRef: this.#trace('capabilities', { accountId, resourceType: 'account' }) };
  }
}
