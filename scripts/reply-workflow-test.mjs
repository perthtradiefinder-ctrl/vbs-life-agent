import assert from 'node:assert/strict';
import { EmailProvider, EmailProviderError } from '../src/email/index.mjs';
import { ApprovalAuthority, ApprovalError, computeApprovalHash, normalizeOutboundContent } from '../src/approval/index.mjs';
import { PilotReplyWorkflow } from '../src/server/reply-workflow.mjs';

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

const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, 31) });
const provider = new SyntheticReplyProvider({ authority });
const workflow = new PilotReplyWorkflow({
  provider,
  approvalAuthority: authority,
  store: new MemoryStore(),
  accountId: 'account_gmail_pilot'
});

const draft = await workflow.prepare({ messageId: 'message_gmail_invoice' });
assert.equal(draft.state, 'DRAFTED');
assert.equal(draft.recipients.to[0].address, 'sender@synthetic.test');
assert.equal(draft.subject, '');
assert.match(draft.body, /received the invoice/i);
assert.match(draft.body, /2 October/i);
assert.equal(provider.sendCalls, 0, 'Preparing a reply must not send or create an external message.');

const edited = await workflow.edit({
  draftId: draft.id,
  body: 'Hi,\n\nThanks. I received the invoice and will review it before 2 October.\n\nRegards,\nNorm'
});
assert.equal(edited.state, 'DRAFTED');
assert.notEqual(edited.contentHash, draft.contentHash);
assert.equal(edited.version, 2);
assert.equal(provider.sendCalls, 0);

const review = await workflow.requestReview({ draftId: edited.id });
assert.equal(review.approval.state, 'REVIEW_REQUIRED');
assert.equal(review.draft.state, 'REVIEW_REQUIRED');

await expectApprovalError(
  () => workflow.approve({ approvalId: review.approval.id, contentHash: '0'.repeat(64) }),
  'content_changed'
);
assert.equal(provider.sendCalls, 0);

const replacementReview = await workflow.requestReview({ draftId: edited.id });
const approved = await workflow.approve({
  approvalId: replacementReview.approval.id,
  contentHash: replacementReview.approval.contentHash
});
assert.equal(approved.approval.state, 'APPROVED');
assert.equal(provider.sendCalls, 0, 'Approval alone must not send.');

const sent = await workflow.send({ approvalId: approved.approval.id });
assert.equal(sent.state, 'SENT');
assert.equal(sent.providerResult.providerMessageId, 'sent-synthetic-reply');
assert.equal(provider.sendCalls, 1);

const sentAgain = await workflow.send({ approvalId: approved.approval.id });
assert.equal(sentAgain.state, 'SENT');
assert.equal(provider.sendCalls, 1, 'A completed approval must not send twice.');

const ambiguousAuthority = new ApprovalAuthority({ secret: Buffer.alloc(32, 32) });
const ambiguousProvider = new SyntheticReplyProvider({ authority: ambiguousAuthority, behavior: 'ambiguous' });
const ambiguousWorkflow = new PilotReplyWorkflow({
  provider: ambiguousProvider,
  approvalAuthority: ambiguousAuthority,
  store: new MemoryStore(),
  accountId: 'account_gmail_pilot'
});
const ambiguousDraft = await ambiguousWorkflow.prepare({ messageId: 'message_gmail_invoice' });
const ambiguousReview = await ambiguousWorkflow.requestReview({ draftId: ambiguousDraft.id });
await ambiguousWorkflow.approve({
  approvalId: ambiguousReview.approval.id,
  contentHash: ambiguousReview.approval.contentHash
});
await expectApprovalError(
  () => ambiguousWorkflow.send({ approvalId: ambiguousReview.approval.id }),
  'send_ambiguous_reconciliation_required'
);
assert.equal(ambiguousProvider.sendCalls, 1);
await expectApprovalError(
  () => ambiguousWorkflow.send({ approvalId: ambiguousReview.approval.id }),
  'explicit_approval_required'
);
assert.equal(ambiguousProvider.sendCalls, 1, 'Ambiguous sends must never be automatically replayed.');

console.log('COMPOSIO-04B reply workflow passed: prepare/edit/review/approve/send is exact-content gated, persistent-store compatible, idempotent after success, and fail-closed after ambiguous send.');
