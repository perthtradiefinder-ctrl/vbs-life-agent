import assert from 'node:assert/strict';
import { EmailProvider, EmailProviderError } from '../src/email/index.mjs';
import { ApprovalAuthority, ApprovalError, computeApprovalHash, normalizeOutboundContent } from '../src/approval/index.mjs';
import { PilotReplyWorkflow } from '../src/server/reply-workflow.mjs';

const ACTOR = 'owner_gmail_pilot';

class MemoryStore {
  records = new Map();
  async put(key, value) { this.records.set(key, structuredClone(value)); }
  async get(key) { return this.records.has(key) ? structuredClone(this.records.get(key)) : null; }
  async delete(key) { return this.records.delete(key); }
}

class SyntheticReplyProvider extends EmailProvider {
  constructor({ authority, behavior = 'success' } = {}) {
    super();
    this.authority = authority;
    this.behavior = behavior;
    this.sendCalls = 0;
  }

  async getMessage({ accountId, messageId, includeBody } = {}) {
    assert.equal(accountId, 'account_gmail_pilot');
    assert.equal(messageId, 'message_gmail_invoice');
    assert.equal(includeBody, true);
    return {
      message: {
        id: 'message_gmail_invoice',
        accountId,
        providerMessageId: 'provider-message-invoice',
        threadId: 'thread_gmail_invoice',
        providerThreadId: 'provider-thread-invoice',
        sender: { name: 'Perth Tradie Finder', address: 'sender@synthetic.test' },
        recipients: { to: [{ name: 'Norm', address: 'pilot@synthetic.test' }], cc: [], bcc: [] },
        subject: 'Action required: Invoice due 2 October',
        body: { text: 'Please review the attached invoice and pay $125 by 2 October.', htmlAvailable: false },
        attachmentRefs: [],
        timestamp: '2026-09-30T05:03:45.000Z',
        folder: { id: 'folder_gmail_inbox', accountId, name: 'INBOX', system: 'inbox' },
        readState: 'unread',
        isDraft: false
      }
    };
  }

  async sendApprovedDraft(args = {}) {
    this.sendCalls += 1;
    const content = normalizeOutboundContent({
      providerType: 'gmail',
      accountId: args.accountId,
      recipients: args.recipients,
      subject: args.subject,
      body: args.body,
      threadId: args.threadId
    });
    const contentHash = computeApprovalHash(content);
    if (contentHash !== args.contentHash) throw new EmailProviderError('forbidden');
    this.authority.consume(args.approvalPermit, {
      providerType: 'gmail',
      accountId: args.accountId,
      contentHash,
      idempotencyKey: args.idempotencyKey
    });
    if (this.behavior === 'ambiguous') throw new EmailProviderError('timeout', { retryable: true });
    if (this.behavior === 'failed') throw new EmailProviderError('forbidden', { retryable: false });
    return {
      providerMessageId: 'sent-synthetic-reply',
      providerThreadId: 'provider-thread-invoice',
      idempotencyKey: args.idempotencyKey
    };
  }
}

async function expectApprovalError(fn, code) {
  let thrown;
  try { await fn(); } catch (error) { thrown = error; }
  assert.ok(thrown instanceof ApprovalError, `Expected ApprovalError, got ${thrown?.constructor?.name}`);
  assert.equal(thrown.code, code);
}

async function buildApprovedWorkflow({ behavior = 'success', secretByte = 31 } = {}) {
  const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, secretByte) });
  const provider = new SyntheticReplyProvider({ authority, behavior });
  const store = new MemoryStore();
  const workflow = new PilotReplyWorkflow({
    provider,
    approvalAuthority: authority,
    store,
    accountId: 'account_gmail_pilot'
  });

  const draft = await workflow.prepare({ messageId: 'message_gmail_invoice', actorId: ACTOR });
  const edited = await workflow.edit({
    draftId: draft.id,
    body: 'Hi,\n\nThanks. I received the invoice and will review it before 2 October.\n\nRegards,\nNorm',
    actorId: ACTOR
  });
  const review = await workflow.requestReview({ draftId: edited.id, actorId: ACTOR });
  const approved = await workflow.approve({
    approvalId: review.approval.id,
    contentHash: review.approval.contentHash,
    actorId: ACTOR
  });

  return { authority, provider, store, workflow, draft, edited, review, approved };
}

const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, 31) });
const provider = new SyntheticReplyProvider({ authority });
const store = new MemoryStore();
const workflow = new PilotReplyWorkflow({
  provider,
  approvalAuthority: authority,
  store,
  accountId: 'account_gmail_pilot'
});

const draft = await workflow.prepare({ messageId: 'message_gmail_invoice', actorId: ACTOR });
assert.equal(draft.state, 'DRAFTED');
assert.equal(draft.recipients.to[0].address, 'sender@synthetic.test');
assert.equal(draft.subject, '');
assert.match(draft.body, /received the invoice/i);
assert.match(draft.body, /2 October/i);
assert.equal(provider.sendCalls, 0, 'Preparing a reply must not send or create an external message.');

const edited = await workflow.edit({
  draftId: draft.id,
  body: 'Hi,\n\nThanks. I received the invoice and will review it before 2 October.\n\nRegards,\nNorm',
  actorId: ACTOR
});
assert.equal(edited.state, 'DRAFTED');
assert.notEqual(edited.contentHash, draft.contentHash);
assert.equal(edited.version, 2);
assert.equal(provider.sendCalls, 0);

const review = await workflow.requestReview({ draftId: edited.id, actorId: ACTOR });
assert.equal(review.approval.state, 'REVIEW_REQUIRED');
assert.equal(review.draft.state, 'REVIEW_REQUIRED');

await expectApprovalError(
  () => workflow.approve({ approvalId: review.approval.id, contentHash: '0'.repeat(64), actorId: ACTOR }),
  'content_changed'
);
assert.equal(provider.sendCalls, 0);

const replacementReview = await workflow.requestReview({ draftId: edited.id, actorId: ACTOR });
const approved = await workflow.approve({
  approvalId: replacementReview.approval.id,
  contentHash: replacementReview.approval.contentHash,
  actorId: ACTOR
});
assert.equal(approved.approval.state, 'APPROVED');
assert.equal(approved.approval.approvedBy, ACTOR);
assert.ok(Number.isSafeInteger(approved.approval.approvedAt));
assert.equal(provider.sendCalls, 0, 'Approval alone must not send.');

const sent = await workflow.send({ approvalId: approved.approval.id, actorId: ACTOR });
assert.equal(sent.state, 'SENT');
assert.equal(sent.providerResult.providerMessageId, 'sent-synthetic-reply');
assert.equal(sent.providerResult.providerThreadId, 'provider-thread-invoice');
assert.equal(provider.sendCalls, 1);

const sentAgain = await workflow.send({ approvalId: approved.approval.id, actorId: ACTOR });
assert.equal(sentAgain.state, 'SENT');
assert.equal(provider.sendCalls, 1, 'A completed approval must not send twice.');

const audit = await workflow.listAudit({ limit: 100 });
const eventTypes = audit.map((event) => event.eventType);
for (const requiredEvent of [
  'REPLY_PREPARED',
  'REPLY_EDITED',
  'REVIEW_REQUESTED',
  'APPROVAL_INVALIDATED',
  'APPROVAL_GRANTED',
  'SEND_STARTED',
  'SEND_SUCCEEDED'
]) {
  assert.ok(eventTypes.includes(requiredEvent), `Expected audit event ${requiredEvent}`);
}
assert.ok(audit.every((event) => event.actorId === ACTOR));
assert.ok(audit.every((event) => Number.isSafeInteger(event.occurredAt)));

const approvalAudit = audit.find((event) => event.eventType === 'APPROVAL_GRANTED');
assert.equal(approvalAudit.approvalId, approved.approval.id);
assert.equal(approvalAudit.contentHash, approved.approval.contentHash);
assert.equal(approvalAudit.approvedBy, ACTOR);
assert.ok(Number.isSafeInteger(approvalAudit.approvedAt));

const sendAudit = audit.find((event) => event.eventType === 'SEND_SUCCEEDED');
assert.equal(sendAudit.providerMessageId, 'sent-synthetic-reply');
assert.equal(sendAudit.providerThreadId, 'provider-thread-invoice');
assert.equal(sendAudit.contentHash, approved.approval.contentHash);

const history = await workflow.listSentHistory({ limit: 20 });
assert.equal(history.length, 1);
assert.equal(history[0].result, 'SENT');
assert.equal(history[0].actorId, ACTOR);
assert.equal(history[0].approvedBy, ACTOR);
assert.equal(history[0].contentHash, approved.approval.contentHash);
assert.equal(history[0].providerMessageId, 'sent-synthetic-reply');
assert.equal(history[0].providerThreadId, 'provider-thread-invoice');

const publicAuditText = JSON.stringify({ audit, history }).toLowerCase();
for (const forbidden of [
  'sender@synthetic.test',
  'pilot@synthetic.test',
  'please review the attached invoice',
  'thanks. i received the invoice',
  'idempotencykey',
  'approvalpermit',
  'apikey',
  'access_token',
  'refresh_token',
  'session_id',
  'client_secret'
]) {
  assert.equal(publicAuditText.includes(forbidden), false, `Audit surface leaked forbidden content: ${forbidden}`);
}

const ambiguous = await buildApprovedWorkflow({ behavior: 'ambiguous', secretByte: 32 });
await expectApprovalError(
  () => ambiguous.workflow.send({ approvalId: ambiguous.approved.approval.id, actorId: ACTOR }),
  'send_ambiguous_reconciliation_required'
);
assert.equal(ambiguous.provider.sendCalls, 1);
const ambiguousAudit = await ambiguous.workflow.listAudit({ limit: 100 });
const ambiguousEvent = ambiguousAudit.find((event) => event.eventType === 'SEND_AMBIGUOUS');
assert.ok(ambiguousEvent);
assert.equal(ambiguousEvent.errorCode, 'timeout');
assert.equal((await ambiguous.workflow.listSentHistory({ limit: 20 })).length, 0);
await expectApprovalError(
  () => ambiguous.workflow.send({ approvalId: ambiguous.approved.approval.id, actorId: ACTOR }),
  'send_ambiguous_reconciliation_required'
);
assert.equal(ambiguous.provider.sendCalls, 1, 'Ambiguous sends must never be automatically replayed.');

const failed = await buildApprovedWorkflow({ behavior: 'failed', secretByte: 33 });
await expectApprovalError(
  () => failed.workflow.send({ approvalId: failed.approved.approval.id, actorId: ACTOR }),
  'send_failed_new_approval_required'
);
const failedAudit = await failed.workflow.listAudit({ limit: 100 });
const failedEvent = failedAudit.find((event) => event.eventType === 'SEND_FAILED');
assert.ok(failedEvent);
assert.equal(failedEvent.errorCode, 'forbidden');
assert.equal((await failed.workflow.listSentHistory({ limit: 20 })).length, 0);

console.log('COMPOSIO-04C reply workflow passed: immutable sanitized audit events record actor/hash/timestamps/provider IDs plus sent, failed and ambiguous outcomes without exposing email content or secrets.');
