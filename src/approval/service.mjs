import { randomUUID } from 'node:crypto';
import { EmailProviderError } from '../email/contracts.mjs';
import { assertEmailProvider } from '../email/provider.mjs';
import { computeApprovalHash, normalizeOutboundContent } from './content.mjs';

const ACTIVE_APPROVAL_STATES = new Set(['REVIEW_REQUIRED', 'APPROVED']);
const TERMINAL_SEND_STATES = new Set(['SENT', 'SEND_FAILED', 'AMBIGUOUS']);

export class ApprovalError extends Error {
  constructor(code) {
    super('Approval operation is not permitted.');
    this.name = 'ApprovalError';
    this.code = code;
  }
}

function id(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

function clone(value) {
  return structuredClone(value);
}

function boundedTtl(ttlMs) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 || ttlMs > 86_400_000) {
    throw new ApprovalError('invalid_ttl');
  }
  return ttlMs;
}

export class ApprovalService {
  #providers;
  #authority;
  #clock;
  #idFactory;
  #drafts = new Map();
  #approvals = new Map();
  #sendResults = new Map();

  constructor({ providers, approvalAuthority, clock = () => Date.now(), idFactory = id } = {}) {
    if (!(providers instanceof Map) || providers.size === 0) throw new TypeError('Provider registry is required');
    this.#providers = new Map();
    for (const [providerType, provider] of providers.entries()) {
      this.#providers.set(providerType, assertEmailProvider(provider));
    }
    if (!approvalAuthority || typeof approvalAuthority.issue !== 'function') throw new TypeError('Approval authority is required');
    if (typeof clock !== 'function' || typeof idFactory !== 'function') throw new TypeError('Approval service dependencies are invalid');
    this.#authority = approvalAuthority;
    this.#clock = clock;
    this.#idFactory = idFactory;
  }

  #draft(draftId) {
    const draft = this.#drafts.get(draftId);
    if (!draft) throw new ApprovalError('draft_not_found');
    return draft;
  }

  #approval(approvalId) {
    const approval = this.#approvals.get(approvalId);
    if (!approval) throw new ApprovalError('approval_not_found');
    return approval;
  }

  #expireIfNeeded(approval) {
    if (['REVIEW_REQUIRED', 'APPROVED'].includes(approval.state) && approval.expiresAt <= this.#clock()) {
      approval.state = 'EXPIRED';
      return true;
    }
    return false;
  }

  #publicDraft(draft) {
    return clone({
      id: draft.id,
      providerType: draft.content.providerType,
      accountId: draft.content.accountId,
      recipients: draft.content.recipients,
      subject: draft.content.subject,
      body: draft.content.body,
      threadId: draft.content.threadId,
      contentHash: draft.contentHash,
      version: draft.version,
      state: draft.state,
      currentApprovalId: draft.currentApprovalId
    });
  }

  #publicApproval(approval) {
    this.#expireIfNeeded(approval);
    return clone({
      id: approval.id,
      draftId: approval.draftId,
      providerType: approval.providerType,
      accountId: approval.accountId,
      recipients: approval.recipients,
      subject: approval.subject,
      body: approval.body,
      threadId: approval.threadId,
      contentHash: approval.contentHash,
      state: approval.state,
      createdAt: approval.createdAt,
      expiresAt: approval.expiresAt,
      idempotencyKey: approval.idempotencyKey,
      providerResult: approval.providerResult || null
    });
  }

  createDraft(content) {
    const normalized = normalizeOutboundContent(content);
    if (!this.#providers.has(normalized.providerType)) throw new ApprovalError('provider_not_registered');
    const draft = {
      id: this.#idFactory('draft'),
      content: normalized,
      contentHash: computeApprovalHash(normalized),
      version: 1,
      state: 'DRAFTED',
      currentApprovalId: null
    };
    this.#drafts.set(draft.id, draft);
    return this.#publicDraft(draft);
  }

  editDraft({ draftId, recipients, subject, body, threadId } = {}) {
    const draft = this.#draft(draftId);
    if (draft.state === 'SENT') throw new ApprovalError('draft_already_sent');

    if (draft.currentApprovalId) {
      const prior = this.#approval(draft.currentApprovalId);
      if (ACTIVE_APPROVAL_STATES.has(prior.state)) prior.state = 'EDITED';
    }

    const next = normalizeOutboundContent({
      providerType: draft.content.providerType,
      accountId: draft.content.accountId,
      recipients: recipients ?? draft.content.recipients,
      subject: subject ?? draft.content.subject,
      body: body ?? draft.content.body,
      threadId: threadId === undefined ? draft.content.threadId : threadId
    });
    draft.content = next;
    draft.contentHash = computeApprovalHash(next);
    draft.version += 1;
    draft.state = 'DRAFTED';
    draft.currentApprovalId = null;
    return this.#publicDraft(draft);
  }

  requestReview({ draftId, ttlMs = 600_000 } = {}) {
    const draft = this.#draft(draftId);
    if (draft.state === 'SENT') throw new ApprovalError('draft_already_sent');
    const ttl = boundedTtl(ttlMs);

    if (draft.currentApprovalId) {
      const prior = this.#approval(draft.currentApprovalId);
      if (ACTIVE_APPROVAL_STATES.has(prior.state)) prior.state = 'REJECTED';
    }

    const now = this.#clock();
    const approval = {
      id: this.#idFactory('approval'),
      draftId: draft.id,
      providerType: draft.content.providerType,
      accountId: draft.content.accountId,
      recipients: draft.content.recipients,
      subject: draft.content.subject,
      body: draft.content.body,
      threadId: draft.content.threadId,
      contentHash: draft.contentHash,
      state: 'REVIEW_REQUIRED',
      createdAt: now,
      expiresAt: now + ttl,
      idempotencyKey: this.#idFactory('send')
    };
    this.#approvals.set(approval.id, approval);
    draft.currentApprovalId = approval.id;
    draft.state = 'REVIEW_REQUIRED';
    return this.#publicApproval(approval);
  }

  approve({ approvalId, contentHash } = {}) {
    const approval = this.#approval(approvalId);
    if (this.#expireIfNeeded(approval)) throw new ApprovalError('approval_expired');
    if (approval.state !== 'REVIEW_REQUIRED') throw new ApprovalError('approval_not_reviewable');
    const draft = this.#draft(approval.draftId);
    if (draft.currentApprovalId !== approval.id || draft.contentHash !== approval.contentHash || contentHash !== approval.contentHash) {
      approval.state = 'EDITED';
      throw new ApprovalError('content_changed');
    }
    approval.state = 'APPROVED';
    draft.state = 'APPROVED';
    return this.#publicApproval(approval);
  }

  reject({ approvalId } = {}) {
    const approval = this.#approval(approvalId);
    if (!['REVIEW_REQUIRED', 'APPROVED'].includes(approval.state)) throw new ApprovalError('approval_not_rejectable');
    approval.state = 'REJECTED';
    const draft = this.#draft(approval.draftId);
    if (draft.currentApprovalId === approval.id) draft.state = 'DRAFTED';
    return this.#publicApproval(approval);
  }

  getDraft(draftId) {
    return this.#publicDraft(this.#draft(draftId));
  }

  getApproval(approvalId) {
    return this.#publicApproval(this.#approval(approvalId));
  }

  async send({ approvalId } = {}) {
    const approval = this.#approval(approvalId);
    if (approval.state === 'SENT') return clone(approval.providerResult);
    if (approval.state === 'EDITED') throw new ApprovalError('content_changed');
    if (TERMINAL_SEND_STATES.has(approval.state)) throw new ApprovalError('send_requires_reconciliation_or_new_approval');
    if (this.#expireIfNeeded(approval)) throw new ApprovalError('approval_expired');
    if (approval.state !== 'APPROVED') throw new ApprovalError('explicit_approval_required');

    const draft = this.#draft(approval.draftId);
    if (draft.currentApprovalId !== approval.id || draft.contentHash !== approval.contentHash) {
      approval.state = 'EDITED';
      throw new ApprovalError('content_changed');
    }

    if (this.#sendResults.has(approval.idempotencyKey)) {
      approval.state = 'SENT';
      approval.providerResult = this.#sendResults.get(approval.idempotencyKey);
      draft.state = 'SENT';
      return clone(approval.providerResult);
    }

    const provider = this.#providers.get(approval.providerType);
    if (!provider) throw new ApprovalError('provider_not_registered');

    approval.state = 'SENDING';
    draft.state = 'SENDING';
    const permit = this.#authority.issue({
      approvalId: approval.id,
      providerType: approval.providerType,
      accountId: approval.accountId,
      contentHash: approval.contentHash,
      idempotencyKey: approval.idempotencyKey,
      expiresAt: approval.expiresAt
    });

    try {
      const result = await provider.sendApprovedDraft({
        accountId: approval.accountId,
        recipients: approval.recipients,
        subject: approval.subject,
        body: approval.body,
        threadId: approval.threadId,
        contentHash: approval.contentHash,
        idempotencyKey: approval.idempotencyKey,
        approvalPermit: permit
      });
      const safeResult = clone(result);
      this.#sendResults.set(approval.idempotencyKey, safeResult);
      approval.providerResult = safeResult;
      approval.state = 'SENT';
      draft.state = 'SENT';
      return clone(safeResult);
    } catch (error) {
      const ambiguous = error instanceof EmailProviderError && (
        error.retryable || error.category === 'timeout' || error.category === 'unavailable'
      );
      approval.state = ambiguous ? 'AMBIGUOUS' : 'SEND_FAILED';
      draft.state = approval.state;
      throw new ApprovalError(ambiguous ? 'send_ambiguous_reconciliation_required' : 'send_failed_new_approval_required');
    }
  }

  reconcile({ approvalId, status, providerResult = null } = {}) {
    const approval = this.#approval(approvalId);
    if (approval.state !== 'AMBIGUOUS') throw new ApprovalError('reconciliation_not_required');
    const draft = this.#draft(approval.draftId);
    if (status === 'sent') {
      if (!providerResult || typeof providerResult !== 'object') throw new ApprovalError('provider_result_required');
      approval.providerResult = clone(providerResult);
      this.#sendResults.set(approval.idempotencyKey, clone(providerResult));
      approval.state = 'SENT';
      draft.state = 'SENT';
    } else if (status === 'not_sent') {
      approval.state = 'SEND_FAILED';
      draft.state = 'SEND_FAILED';
    } else {
      throw new ApprovalError('invalid_reconciliation_status');
    }
    return this.#publicApproval(approval);
  }
}
