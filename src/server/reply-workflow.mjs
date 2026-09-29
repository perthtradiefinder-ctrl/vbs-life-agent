import { randomUUID } from 'node:crypto';
import { EmailProviderError } from '../email/contracts.mjs';
import { assertEmailProvider } from '../email/provider.mjs';
import { ApprovalError } from '../approval/service.mjs';
import { computeApprovalHash, normalizeOutboundContent } from '../approval/content.mjs';
import { analyzeMessage } from '../intelligence/mail-intelligence.mjs';

const DEFAULT_APPROVAL_TTL_MS = 10 * 60 * 1000;

function id(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

function required(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new ApprovalError(`invalid_${label}`);
  }
  return value;
}

function clone(value) {
  return structuredClone(value);
}

function firstName(value) {
  const compact = typeof value === 'string' ? value.trim() : '';
  return compact ? compact.split(/\s+/)[0] : '';
}

function generateReplyBody(message, analysis) {
  const name = firstName(message.sender?.name);
  const greeting = name ? `Hi ${name},` : 'Hi,';
  let middle = 'Thanks, I received your email. I’ll review it and get back to you.';
  if (analysis.classification.category === 'finance') {
    const date = analysis.dates[0];
    middle = date
      ? `Thanks, I received the invoice. I’ll review it before ${date}.`
      : 'Thanks, I received the invoice. I’ll review it and get back to you.';
  } else if (analysis.actions.length > 0) {
    middle = 'Thanks, I received this. I’ll review the requested action and get back to you.';
  }
  return `${greeting}\n\n${middle}\n\nRegards,\nNorm`;
}

function publicDraft(record) {
  return clone({
    id: record.id,
    sourceMessageId: record.sourceMessageId,
    recipients: record.content.recipients,
    subject: record.content.subject,
    body: record.content.body,
    threadId: record.content.threadId,
    contentHash: record.contentHash,
    version: record.version,
    state: record.state,
    approvalId: record.approvalId || null,
    updatedAt: record.updatedAt
  });
}

function publicApproval(record) {
  return clone({
    id: record.id,
    draftId: record.draftId,
    contentHash: record.contentHash,
    state: record.state,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    providerResult: record.providerResult || null
  });
}

export class PilotReplyWorkflow {
  #provider;
  #authority;
  #store;
  #accountId;
  #clock;

  constructor({ provider, approvalAuthority, store, accountId = 'account_gmail_pilot', clock = () => Date.now() } = {}) {
    this.#provider = assertEmailProvider(provider);
    if (!approvalAuthority || typeof approvalAuthority.issue !== 'function') throw new TypeError('Approval authority is required');
    if (!store || typeof store.put !== 'function' || typeof store.get !== 'function') throw new TypeError('Reply workflow store is required');
    this.#authority = approvalAuthority;
    this.#store = store;
    this.#accountId = accountId;
    this.#clock = clock;
  }

  #draftKey(draftId) { return `draft:${draftId}`; }
  #approvalKey(approvalId) { return `approval:${approvalId}`; }

  async #loadDraft(draftId) {
    const record = await this.#store.get(this.#draftKey(required(draftId, 'draft_id', 160)));
    if (!record) throw new ApprovalError('draft_not_found');
    return record;
  }

  async #loadApproval(approvalId) {
    const record = await this.#store.get(this.#approvalKey(required(approvalId, 'approval_id', 160)));
    if (!record) throw new ApprovalError('approval_not_found');
    if (['REVIEW_REQUIRED', 'APPROVED'].includes(record.state) && record.expiresAt <= this.#clock()) {
      record.state = 'EXPIRED';
      await this.#store.put(this.#approvalKey(record.id), record);
    }
    return record;
  }

  async prepare({ messageId } = {}) {
    required(messageId, 'message_id', 180);
    const result = await this.#provider.getMessage({
      accountId: this.#accountId,
      messageId,
      includeBody: true
    });
    const message = result.message;
    const sender = message.sender?.address;
    if (typeof sender !== 'string' || !sender.includes('@')) throw new EmailProviderError('invalid_request');

    const analysis = analyzeMessage(message);
    const content = normalizeOutboundContent({
      providerType: 'gmail',
      accountId: this.#accountId,
      recipients: {
        to: [{ name: message.sender?.name || '', address: sender }],
        cc: [],
        bcc: []
      },
      subject: '',
      body: generateReplyBody(message, analysis),
      threadId: message.threadId
    });

    const now = this.#clock();
    const draft = {
      id: id('reply'),
      sourceMessageId: message.id,
      content,
      contentHash: computeApprovalHash(content),
      version: 1,
      state: 'DRAFTED',
      approvalId: null,
      createdAt: now,
      updatedAt: now
    };
    await this.#store.put(this.#draftKey(draft.id), draft);
    return publicDraft(draft);
  }

  async getDraft({ draftId } = {}) {
    return publicDraft(await this.#loadDraft(draftId));
  }

  async edit({ draftId, body } = {}) {
    const draft = await this.#loadDraft(draftId);
    if (['SENDING', 'SENT'].includes(draft.state)) throw new ApprovalError('draft_not_editable');
    if (typeof body !== 'string' || body.length === 0 || body.length > 100_000) throw new ApprovalError('invalid_body');

    if (draft.approvalId) {
      const prior = await this.#loadApproval(draft.approvalId);
      if (['REVIEW_REQUIRED', 'APPROVED'].includes(prior.state)) {
        prior.state = 'EDITED';
        await this.#store.put(this.#approvalKey(prior.id), prior);
      }
    }

    const content = normalizeOutboundContent({
      ...draft.content,
      body
    });
    draft.content = content;
    draft.contentHash = computeApprovalHash(content);
    draft.version += 1;
    draft.state = 'DRAFTED';
    draft.approvalId = null;
    draft.updatedAt = this.#clock();
    await this.#store.put(this.#draftKey(draft.id), draft);
    return publicDraft(draft);
  }

  async requestReview({ draftId, ttlMs = DEFAULT_APPROVAL_TTL_MS } = {}) {
    const draft = await this.#loadDraft(draftId);
    if (['SENDING', 'SENT'].includes(draft.state)) throw new ApprovalError('draft_not_reviewable');
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > 86_400_000) throw new ApprovalError('invalid_ttl');

    if (draft.approvalId) {
      const prior = await this.#loadApproval(draft.approvalId);
      if (['REVIEW_REQUIRED', 'APPROVED'].includes(prior.state)) {
        prior.state = 'REJECTED';
        await this.#store.put(this.#approvalKey(prior.id), prior);
      }
    }

    const now = this.#clock();
    const approval = {
      id: id('approval'),
      draftId: draft.id,
      contentHash: draft.contentHash,
      state: 'REVIEW_REQUIRED',
      createdAt: now,
      expiresAt: now + ttlMs,
      idempotencyKey: id('send'),
      providerResult: null
    };
    draft.approvalId = approval.id;
    draft.state = 'REVIEW_REQUIRED';
    draft.updatedAt = now;
    await this.#store.put(this.#approvalKey(approval.id), approval);
    await this.#store.put(this.#draftKey(draft.id), draft);
    return { draft: publicDraft(draft), approval: publicApproval(approval) };
  }

  async approve({ approvalId, contentHash } = {}) {
    const approval = await this.#loadApproval(approvalId);
    if (approval.state === 'EXPIRED') throw new ApprovalError('approval_expired');
    if (approval.state !== 'REVIEW_REQUIRED') throw new ApprovalError('approval_not_reviewable');
    const draft = await this.#loadDraft(approval.draftId);
    if (draft.approvalId !== approval.id || draft.contentHash !== approval.contentHash || contentHash !== approval.contentHash) {
      approval.state = 'EDITED';
      await this.#store.put(this.#approvalKey(approval.id), approval);
      throw new ApprovalError('content_changed');
    }

    approval.state = 'APPROVED';
    draft.state = 'APPROVED';
    draft.updatedAt = this.#clock();
    await this.#store.put(this.#approvalKey(approval.id), approval);
    await this.#store.put(this.#draftKey(draft.id), draft);
    return { draft: publicDraft(draft), approval: publicApproval(approval) };
  }

  async send({ approvalId } = {}) {
    const approval = await this.#loadApproval(approvalId);
    if (approval.state === 'SENT') return publicApproval(approval);
    if (approval.state === 'EXPIRED') throw new ApprovalError('approval_expired');
    if (approval.state !== 'APPROVED') throw new ApprovalError('explicit_approval_required');

    const draft = await this.#loadDraft(approval.draftId);
    if (draft.approvalId !== approval.id || draft.contentHash !== approval.contentHash) {
      approval.state = 'EDITED';
      await this.#store.put(this.#approvalKey(approval.id), approval);
      throw new ApprovalError('content_changed');
    }

    approval.state = 'SENDING';
    draft.state = 'SENDING';
    draft.updatedAt = this.#clock();
    await this.#store.put(this.#approvalKey(approval.id), approval);
    await this.#store.put(this.#draftKey(draft.id), draft);

    const permit = this.#authority.issue({
      approvalId: approval.id,
      providerType: 'gmail',
      accountId: this.#accountId,
      contentHash: approval.contentHash,
      idempotencyKey: approval.idempotencyKey,
      expiresAt: approval.expiresAt
    });

    try {
      const result = await this.#provider.sendApprovedDraft({
        accountId: this.#accountId,
        recipients: draft.content.recipients,
        subject: draft.content.subject,
        body: draft.content.body,
        threadId: draft.content.threadId,
        contentHash: draft.contentHash,
        idempotencyKey: approval.idempotencyKey,
        approvalPermit: permit
      });
      approval.state = 'SENT';
      approval.providerResult = {
        providerMessageId: result.providerMessageId,
        providerThreadId: result.providerThreadId || null,
        idempotencyKey: approval.idempotencyKey
      };
      draft.state = 'SENT';
      draft.updatedAt = this.#clock();
      await this.#store.put(this.#approvalKey(approval.id), approval);
      await this.#store.put(this.#draftKey(draft.id), draft);
      return publicApproval(approval);
    } catch (error) {
      const ambiguous = error instanceof EmailProviderError && (
        error.retryable || error.category === 'timeout' || error.category === 'unavailable'
      );
      approval.state = ambiguous ? 'AMBIGUOUS' : 'SEND_FAILED';
      draft.state = approval.state;
      draft.updatedAt = this.#clock();
      await this.#store.put(this.#approvalKey(approval.id), approval);
      await this.#store.put(this.#draftKey(draft.id), draft);
      throw new ApprovalError(ambiguous ? 'send_ambiguous_reconciliation_required' : 'send_failed_new_approval_required');
    }
  }
}
