import { randomUUID } from 'node:crypto';
import { EmailProviderError } from '../email/contracts.mjs';
import { assertEmailProvider } from '../email/provider.mjs';
import { ApprovalError } from '../approval/service.mjs';
import { computeApprovalHash, normalizeOutboundContent } from '../approval/content.mjs';
import { analyzeMessage } from '../intelligence/mail-intelligence.mjs';

const DEFAULT_APPROVAL_TTL_MS = 10 * 60 * 1000;
const AUDIT_INDEX_KEY = 'audit:index:v1';
const SENT_INDEX_KEY = 'sent:index:v1';
const MAX_AUDIT_INDEX = 200;
const MAX_SENT_INDEX = 100;
const MAX_AUDIT_LIMIT = 100;
const MAX_SENT_LIMIT = 50;
const SEND_FAILURE_STAGES = new Set(['verify_account', 'verify_source', 'reply_session', 'create_reply', 'validate_created_reply', 'update_reply', 'readback_reply', 'validate_reply', 'send_reply']);

function safeFailureStage(value) {
  return typeof value === 'string' && SEND_FAILURE_STAGES.has(value) ? value : null;
}

function id(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

function required(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new ApprovalError(`invalid_${label}`);
  }
  return value;
}

function boundedLimit(value, fallback, max) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new ApprovalError('invalid_limit');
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
    providerType: record.content.providerType,
    accountId: record.content.accountId,
    ...(record.content.accountLabel ? { accountLabel: record.content.accountLabel } : {}),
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
    approvedAt: record.approvedAt || null,
    approvedBy: record.approvedBy || null,
    providerResult: record.providerResult
      ? {
          providerMessageId: record.providerResult.providerMessageId || null,
          providerThreadId: record.providerResult.providerThreadId || null,
          ...(record.providerResult.submissionId ? { submissionId: record.providerResult.submissionId } : {})
        }
      : null
  });
}

function publicAuditEvent(record) {
  return clone({
    id: record.id,
    eventType: record.eventType,
    actorId: record.actorId,
    occurredAt: record.occurredAt,
    draftId: record.draftId || null,
    approvalId: record.approvalId || null,
    sourceMessageId: record.sourceMessageId || null,
    contentHash: record.contentHash || null,
    draftVersion: record.draftVersion || null,
    state: record.state || null,
    approvedBy: record.approvedBy || null,
    approvedAt: record.approvedAt || null,
    providerMessageId: record.providerMessageId || null,
    providerThreadId: record.providerThreadId || null,
    errorCode: record.errorCode || null,
    ...(safeFailureStage(record.failureStage) ? { failureStage: record.failureStage } : {}),
    ...(record.submissionId ? { submissionId: record.submissionId } : {})
  });
}

function publicSentHistory(record) {
  return clone({
    auditEventId: record.id,
    sentAt: record.occurredAt,
    actorId: record.actorId,
    approvedBy: record.approvedBy || null,
    approvedAt: record.approvedAt || null,
    draftId: record.draftId || null,
    approvalId: record.approvalId || null,
    sourceMessageId: record.sourceMessageId || null,
    contentHash: record.contentHash || null,
    providerMessageId: record.providerMessageId || null,
    providerThreadId: record.providerThreadId || null,
    result: 'SENT',
    ...(record.submissionId ? { submissionId: record.submissionId } : {})
  });
}

export class PilotReplyWorkflow {
  #provider;
  #authority;
  #store;
  #accountId;
  #clock;
  #providerType;

  constructor({ provider, approvalAuthority, store, providerType = 'gmail', accountId = 'account_gmail_pilot', clock = () => Date.now() } = {}) {
    this.#provider = assertEmailProvider(provider);
    if (!approvalAuthority || typeof approvalAuthority.issue !== 'function') throw new TypeError('Approval authority is required');
    if (!store || typeof store.put !== 'function' || typeof store.get !== 'function') throw new TypeError('Reply workflow store is required');
    this.#authority = approvalAuthority;
    this.#store = store;
    this.#accountId = accountId;
    this.#clock = clock;
    this.#providerType = providerType;
  }

  #draftKey(draftId) { return `draft:${draftId}`; }
  #approvalKey(approvalId) { return `approval:${approvalId}`; }
  #auditKey(auditId) { return `audit:event:${auditId}`; }

  async #appendIndex(indexKey, eventId, maxSize) {
    const record = await this.#store.get(indexKey);
    const ids = Array.isArray(record?.ids) ? record.ids.filter((value) => typeof value === 'string') : [];
    const next = [eventId, ...ids.filter((value) => value !== eventId)].slice(0, maxSize);
    await this.#store.put(indexKey, { ids: next, updatedAt: this.#clock() });
  }

  async #appendAudit({
    eventType,
    actorId,
    draft = null,
    approval = null,
    providerMessageId = null,
    providerThreadId = null,
    submissionId = null,
    errorCode = null,
    failureStage = null
  } = {}) {
    const actor = required(actorId, 'actor_id', 160);
    const now = this.#clock();
    const event = {
      id: id('audit'),
      eventType: required(eventType, 'event_type', 80),
      actorId: actor,
      occurredAt: now,
      draftId: draft?.id || approval?.draftId || null,
      approvalId: approval?.id || draft?.approvalId || null,
      sourceMessageId: draft?.sourceMessageId || null,
      contentHash: approval?.contentHash || draft?.contentHash || null,
      draftVersion: draft?.version || null,
      state: approval?.state || draft?.state || null,
      approvedBy: approval?.approvedBy || null,
      approvedAt: approval?.approvedAt || null,
      providerMessageId,
      providerThreadId,
      ...(submissionId ? { submissionId } : {}),
      errorCode,
      ...(safeFailureStage(failureStage) ? { failureStage } : {})
    };
    await this.#store.put(this.#auditKey(event.id), event);
    await this.#appendIndex(AUDIT_INDEX_KEY, event.id, MAX_AUDIT_INDEX);
    if (eventType === 'SEND_SUCCEEDED') {
      await this.#appendIndex(SENT_INDEX_KEY, event.id, MAX_SENT_INDEX);
    }
    return event;
  }

  async #loadDraft(draftId) {
    const record = await this.#store.get(this.#draftKey(required(draftId, 'draft_id', 160)));
    if (!record) throw new ApprovalError('draft_not_found');
    return record;
  }

  async #loadApproval(approvalId, actorId = 'system') {
    const record = await this.#store.get(this.#approvalKey(required(approvalId, 'approval_id', 160)));
    if (!record) throw new ApprovalError('approval_not_found');
    if (['REVIEW_REQUIRED', 'APPROVED'].includes(record.state) && record.expiresAt <= this.#clock()) {
      record.state = 'EXPIRED';
      await this.#store.put(this.#approvalKey(record.id), record);
      const draft = await this.#loadDraft(record.draftId);
      await this.#appendAudit({
        eventType: 'APPROVAL_EXPIRED',
        actorId,
        draft,
        approval: record,
        errorCode: 'approval_expired'
      });
    }
    return record;
  }

  async prepare({ messageId, actorId } = {}) {
    required(messageId, 'message_id', 240);
    const actor = required(actorId, 'actor_id', 160);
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
      providerType: this.#providerType,
      accountId: this.#accountId,
      recipients: {
        to: [{ name: message.sender?.name || '', address: sender }],
        cc: [],
        bcc: []
      },
      subject: '',
      body: generateReplyBody(message, analysis),
      threadId: message.threadId,
      ...(typeof this.#provider.replyContext === 'function' ? await this.#provider.replyContext(message) : {})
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
    await this.#appendAudit({ eventType: 'REPLY_PREPARED', actorId: actor, draft });
    return publicDraft(draft);
  }

  async getDraft({ draftId } = {}) {
    return publicDraft(await this.#loadDraft(draftId));
  }

  async edit({ draftId, body, actorId } = {}) {
    const actor = required(actorId, 'actor_id', 160);
    const draft = await this.#loadDraft(draftId);
    if (['SENDING', 'SENT', 'AMBIGUOUS'].includes(draft.state)) throw new ApprovalError('draft_not_editable');
    if (typeof body !== 'string' || body.length === 0 || body.length > 100_000) throw new ApprovalError('invalid_body');

    if (draft.approvalId) {
      const prior = await this.#loadApproval(draft.approvalId, actor);
      if (['REVIEW_REQUIRED', 'APPROVED'].includes(prior.state)) {
        prior.state = 'EDITED';
        await this.#store.put(this.#approvalKey(prior.id), prior);
        await this.#appendAudit({
          eventType: 'APPROVAL_INVALIDATED',
          actorId: actor,
          draft,
          approval: prior,
          errorCode: 'edited_after_review'
        });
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
    await this.#appendAudit({ eventType: 'REPLY_EDITED', actorId: actor, draft });
    return publicDraft(draft);
  }

  async requestReview({ draftId, ttlMs = DEFAULT_APPROVAL_TTL_MS, actorId } = {}) {
    const actor = required(actorId, 'actor_id', 160);
    const draft = await this.#loadDraft(draftId);
    if (['SENDING', 'SENT', 'AMBIGUOUS'].includes(draft.state)) throw new ApprovalError('draft_not_reviewable');
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > 86_400_000) throw new ApprovalError('invalid_ttl');

    if (draft.approvalId) {
      const prior = await this.#loadApproval(draft.approvalId, actor);
      if (['REVIEW_REQUIRED', 'APPROVED'].includes(prior.state)) {
        prior.state = 'REJECTED';
        await this.#store.put(this.#approvalKey(prior.id), prior);
        await this.#appendAudit({
          eventType: 'APPROVAL_SUPERSEDED',
          actorId: actor,
          draft,
          approval: prior,
          errorCode: 'new_review_requested'
        });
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
      approvedAt: null,
      approvedBy: null,
      idempotencyKey: id('send'),
      providerResult: null
    };
    draft.approvalId = approval.id;
    draft.state = 'REVIEW_REQUIRED';
    draft.updatedAt = now;
    await this.#store.put(this.#approvalKey(approval.id), approval);
    await this.#store.put(this.#draftKey(draft.id), draft);
    await this.#appendAudit({ eventType: 'REVIEW_REQUESTED', actorId: actor, draft, approval });
    return { draft: publicDraft(draft), approval: publicApproval(approval) };
  }

  async approve({ approvalId, contentHash, actorId } = {}) {
    const actor = required(actorId, 'actor_id', 160);
    const approval = await this.#loadApproval(approvalId, actor);
    if (approval.state === 'EXPIRED') throw new ApprovalError('approval_expired');
    if (approval.state !== 'REVIEW_REQUIRED') throw new ApprovalError('approval_not_reviewable');
    const draft = await this.#loadDraft(approval.draftId);
    if (draft.approvalId !== approval.id || draft.contentHash !== approval.contentHash || contentHash !== approval.contentHash) {
      approval.state = 'EDITED';
      await this.#store.put(this.#approvalKey(approval.id), approval);
      await this.#appendAudit({
        eventType: 'APPROVAL_INVALIDATED',
        actorId: actor,
        draft,
        approval,
        errorCode: 'content_changed'
      });
      throw new ApprovalError('content_changed');
    }

    const now = this.#clock();
    approval.state = 'APPROVED';
    approval.approvedAt = now;
    approval.approvedBy = actor;
    draft.state = 'APPROVED';
    draft.updatedAt = now;
    await this.#store.put(this.#approvalKey(approval.id), approval);
    await this.#store.put(this.#draftKey(draft.id), draft);
    await this.#appendAudit({ eventType: 'APPROVAL_GRANTED', actorId: actor, draft, approval });
    return { draft: publicDraft(draft), approval: publicApproval(approval) };
  }

  async send({ approvalId, actorId } = {}) {
    const actor = required(actorId, 'actor_id', 160);
    const approval = await this.#loadApproval(approvalId, actor);
    if (approval.state === 'SENT') return publicApproval(approval);
    if (approval.state === 'EXPIRED') throw new ApprovalError('approval_expired');
    if (approval.state === 'AMBIGUOUS') throw new ApprovalError('send_ambiguous_reconciliation_required');
    if (approval.state === 'SENDING') throw new ApprovalError('send_in_progress_reconciliation_required');
    if (approval.state === 'SEND_FAILED') throw new ApprovalError('send_failed_new_approval_required');
    if (approval.state !== 'APPROVED') throw new ApprovalError('explicit_approval_required');

    const draft = await this.#loadDraft(approval.draftId);
    if (draft.approvalId !== approval.id || draft.contentHash !== approval.contentHash || computeApprovalHash(draft.content) !== approval.contentHash) {
      approval.state = 'EDITED';
      await this.#store.put(this.#approvalKey(approval.id), approval);
      await this.#appendAudit({
        eventType: 'APPROVAL_INVALIDATED',
        actorId: actor,
        draft,
        approval,
        errorCode: 'content_changed'
      });
      throw new ApprovalError('content_changed');
    }

    // Claim once across serverless instances before any provider write. Never release an uncertain send.
    if (typeof this.#store.claim === 'function' && !await this.#store.claim(`send:${draft.id}`, { approvalId: approval.id })) {
      throw new ApprovalError('send_ambiguous_reconciliation_required');
    }
    approval.state = 'SENDING';
    draft.state = 'SENDING';
    draft.updatedAt = this.#clock();
    await this.#store.put(this.#approvalKey(approval.id), approval);
    await this.#store.put(this.#draftKey(draft.id), draft);
    await this.#appendAudit({ eventType: 'SEND_STARTED', actorId: actor, draft, approval });

    const permit = this.#authority.issue({
      approvalId: approval.id,
      providerType: this.#providerType,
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
        replyToMessageId: draft.content.replyToMessageId,
        providerAccountId: draft.content.providerAccountId,
        accountLabel: draft.content.accountLabel,
        contentHash: draft.contentHash,
        idempotencyKey: approval.idempotencyKey,
        approvalPermit: permit
      });
      approval.state = 'SENT';
      approval.providerResult = {
        providerMessageId: result.providerMessageId,
        providerThreadId: result.providerThreadId || null,
        ...(result.submissionId ? { submissionId: result.submissionId } : {}),
        idempotencyKey: approval.idempotencyKey
      };
      draft.state = 'SENT';
      draft.updatedAt = this.#clock();
      await this.#store.put(this.#approvalKey(approval.id), approval);
      await this.#store.put(this.#draftKey(draft.id), draft);
      await this.#appendAudit({
        eventType: 'SEND_SUCCEEDED',
        actorId: actor,
        draft,
        approval,
        providerMessageId: result.providerMessageId,
        providerThreadId: result.providerThreadId || null,
        submissionId: result.submissionId || null
      });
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
      await this.#appendAudit({
        eventType: ambiguous ? 'SEND_AMBIGUOUS' : 'SEND_FAILED',
        actorId: actor,
        draft,
        approval,
        errorCode: error instanceof EmailProviderError ? error.category : 'send_failed',
        failureStage: error instanceof EmailProviderError ? error.failureStage : null
      });
      throw new ApprovalError(ambiguous ? 'send_ambiguous_reconciliation_required' : 'send_failed_new_approval_required');
    }
  }

  async listAudit({ limit = 50, draftId = null, approvalId = null } = {}) {
    const pageSize = boundedLimit(limit, 50, MAX_AUDIT_LIMIT);
    const index = await this.#store.get(AUDIT_INDEX_KEY);
    const ids = Array.isArray(index?.ids) ? index.ids : [];
    const output = [];
    for (const auditId of ids) {
      if (output.length >= pageSize) break;
      const event = await this.#store.get(this.#auditKey(auditId));
      if (!event) continue;
      if (draftId && event.draftId !== draftId) continue;
      if (approvalId && event.approvalId !== approvalId) continue;
      output.push(publicAuditEvent(event));
    }
    return output;
  }

  async listSentHistory({ limit = 20 } = {}) {
    const pageSize = boundedLimit(limit, 20, MAX_SENT_LIMIT);
    const index = await this.#store.get(SENT_INDEX_KEY);
    const ids = Array.isArray(index?.ids) ? index.ids : [];
    const output = [];
    for (const auditId of ids.slice(0, pageSize)) {
      const event = await this.#store.get(this.#auditKey(auditId));
      if (!event || event.eventType !== 'SEND_SUCCEEDED') continue;
      output.push(publicSentHistory(event));
    }
    return output;
  }
}
