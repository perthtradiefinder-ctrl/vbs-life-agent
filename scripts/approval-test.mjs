import assert from 'node:assert/strict';
import { EmailProvider, EmailProviderError } from '../src/email/index.mjs';
import {
  ApprovalAuthority,
  ApprovalError,
  ApprovalPermitError,
  ApprovalService,
  computeApprovalHash,
  normalizeOutboundContent
} from '../src/approval/index.mjs';
import {
  GmailApiTransport,
  GmailEmailProvider,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE,
  buildGmailAuthorizationUrl
} from '../src/email/gmail/index.mjs';

class SyntheticSendProvider extends EmailProvider {
  constructor({ providerType, accountId, authority, behavior = 'success' }) {
    super();
    this.providerType = providerType;
    this.accountId = accountId;
    this.authority = authority;
    this.behavior = behavior;
    this.calls = 0;
  }

  async sendApprovedDraft(args = {}) {
    this.calls += 1;
    if (args.accountId !== this.accountId) throw new EmailProviderError('not_found');
    const content = normalizeOutboundContent({
      providerType: this.providerType,
      accountId: args.accountId,
      recipients: args.recipients,
      subject: args.subject,
      body: args.body,
      threadId: args.threadId
    });
    const contentHash = computeApprovalHash(content);
    if (contentHash !== args.contentHash) throw new EmailProviderError('forbidden');
    this.authority.consume(args.approvalPermit, {
      providerType: this.providerType,
      accountId: args.accountId,
      contentHash,
      idempotencyKey: args.idempotencyKey
    });
    if (this.behavior === 'ambiguous') {
      throw new EmailProviderError('timeout', { retryable: true });
    }
    return {
      providerMessageId: `synthetic-sent-${this.calls}`,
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

function makeIds() {
  let sequence = 0;
  return (prefix) => `${prefix}_synthetic_${++sequence}`;
}

function outbound(overrides = {}) {
  return {
    providerType: 'gmail',
    accountId: 'account_gmail_synthetic',
    recipients: { to: [{ name: 'Synthetic Recipient', address: 'recipient@synthetic.test' }] },
    subject: 'Synthetic exact-content approval',
    body: 'Synthetic body that must match the reviewed content exactly.',
    threadId: null,
    ...overrides
  };
}

async function testApprovalStateMachine() {
  let now = 10_000;
  const clock = () => now;
  const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, 7), clock });
  const gmail = new SyntheticSendProvider({
    providerType: 'gmail',
    accountId: 'account_gmail_synthetic',
    authority
  });
  const other = new SyntheticSendProvider({
    providerType: 'outlook',
    accountId: 'account_outlook_synthetic',
    authority
  });
  const service = new ApprovalService({
    providers: new Map([['gmail', gmail], ['outlook', other]]),
    approvalAuthority: authority,
    clock,
    idFactory: makeIds()
  });

  const draft = service.createDraft(outbound());
  assert.equal(draft.state, 'DRAFTED');
  const review = service.requestReview({ draftId: draft.id, ttlMs: 5_000 });
  assert.equal(review.state, 'REVIEW_REQUIRED');
  assert.equal(review.providerType, 'gmail');
  assert.equal(review.accountId, 'account_gmail_synthetic');
  assert.equal(review.recipients.to[0].address, 'recipient@synthetic.test');
  assert.equal(review.subject, outbound().subject);
  assert.equal(review.body, outbound().body);

  await expectApprovalError(
    () => service.send({ approvalId: review.id }),
    'explicit_approval_required'
  );

  const approved = service.approve({ approvalId: review.id, contentHash: review.contentHash });
  assert.equal(approved.state, 'APPROVED');
  const sent = await service.send({ approvalId: review.id });
  assert.equal(sent.providerMessageId, 'synthetic-sent-1');
  assert.equal(gmail.calls, 1);
  assert.equal(other.calls, 0);

  const duplicate = await service.send({ approvalId: review.id });
  assert.deepEqual(duplicate, sent);
  assert.equal(gmail.calls, 1, 'idempotent repeat must not call provider twice');
  assert.equal(service.getApproval(review.id).state, 'SENT');
  assert.equal(service.getDraft(draft.id).state, 'SENT');
}

async function testEditInvalidation() {
  const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, 8) });
  const provider = new SyntheticSendProvider({
    providerType: 'gmail',
    accountId: 'account_gmail_synthetic',
    authority
  });
  const service = new ApprovalService({
    providers: new Map([['gmail', provider]]),
    approvalAuthority: authority,
    idFactory: makeIds()
  });

  const draft = service.createDraft(outbound());
  const review = service.requestReview({ draftId: draft.id });
  service.approve({ approvalId: review.id, contentHash: review.contentHash });
  const edited = service.editDraft({ draftId: draft.id, body: 'Synthetic edited body.' });

  assert.notEqual(edited.contentHash, review.contentHash);
  assert.equal(service.getApproval(review.id).state, 'EDITED');
  await expectApprovalError(
    () => service.send({ approvalId: review.id }),
    'send_requires_reconciliation_or_new_approval'
  );

  const replacement = service.requestReview({ draftId: draft.id });
  assert.notEqual(replacement.contentHash, review.contentHash);
  await expectApprovalError(
    () => Promise.resolve(service.approve({ approvalId: replacement.id, contentHash: review.contentHash })),
    'content_changed'
  );
}

async function testExpiryAndPermitSingleUse() {
  let now = 50_000;
  const clock = () => now;
  const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, 9), clock });
  const provider = new SyntheticSendProvider({
    providerType: 'gmail',
    accountId: 'account_gmail_synthetic',
    authority
  });
  const service = new ApprovalService({
    providers: new Map([['gmail', provider]]),
    approvalAuthority: authority,
    clock,
    idFactory: makeIds()
  });

  const draft = service.createDraft(outbound());
  const review = service.requestReview({ draftId: draft.id, ttlMs: 1_000 });
  now += 1_001;
  await expectApprovalError(
    () => Promise.resolve(service.approve({ approvalId: review.id, contentHash: review.contentHash })),
    'approval_expired'
  );
  assert.equal(service.getApproval(review.id).state, 'EXPIRED');

  now = 100_000;
  const permit = authority.issue({
    approvalId: 'approval_synthetic_manual',
    providerType: 'gmail',
    accountId: 'account_gmail_synthetic',
    contentHash: 'a'.repeat(64),
    idempotencyKey: 'send_synthetic_manual',
    expiresAt: now + 10_000
  });
  authority.consume(permit, {
    providerType: 'gmail',
    accountId: 'account_gmail_synthetic',
    contentHash: 'a'.repeat(64),
    idempotencyKey: 'send_synthetic_manual'
  });
  assert.throws(
    () => authority.consume(permit, {
      providerType: 'gmail',
      accountId: 'account_gmail_synthetic',
      contentHash: 'a'.repeat(64),
      idempotencyKey: 'send_synthetic_manual'
    }),
    (error) => error instanceof ApprovalPermitError && error.code === 'already_used'
  );
}

async function testAmbiguousSendRequiresReconciliation() {
  const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, 10) });
  const provider = new SyntheticSendProvider({
    providerType: 'gmail',
    accountId: 'account_gmail_synthetic',
    authority,
    behavior: 'ambiguous'
  });
  const service = new ApprovalService({
    providers: new Map([['gmail', provider]]),
    approvalAuthority: authority,
    idFactory: makeIds()
  });

  const draft = service.createDraft(outbound());
  const review = service.requestReview({ draftId: draft.id });
  service.approve({ approvalId: review.id, contentHash: review.contentHash });

  await expectApprovalError(
    () => service.send({ approvalId: review.id }),
    'send_ambiguous_reconciliation_required'
  );
  assert.equal(service.getApproval(review.id).state, 'AMBIGUOUS');
  assert.equal(provider.calls, 1);

  await expectApprovalError(
    () => service.send({ approvalId: review.id }),
    'send_requires_reconciliation_or_new_approval'
  );
  assert.equal(provider.calls, 1, 'ambiguous send must never auto-resend');

  const reconciled = service.reconcile({
    approvalId: review.id,
    status: 'sent',
    providerResult: { providerMessageId: 'synthetic-reconciled-message' }
  });
  assert.equal(reconciled.state, 'SENT');
}

async function testHashBindsEveryConsequentialField() {
  const base = outbound();
  const baseHash = computeApprovalHash(base);
  const changes = [
    outbound({ accountId: 'account_gmail_other' }),
    outbound({ recipients: { to: [{ name: 'Other', address: 'other@synthetic.test' }] } }),
    outbound({ subject: 'Different synthetic subject' }),
    outbound({ body: 'Different synthetic body' })
  ];
  for (const changed of changes) assert.notEqual(computeApprovalHash(changed), baseHash);
}

async function testGmailApprovedSendBoundary() {
  const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, 11) });
  const calls = [];
  const transport = new GmailApiTransport({
    accessToken: 'synthetic-access-token',
    baseUrl: 'https://gmail.synthetic.test/gmail/v1/users/me',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'gmail-synthetic-sent-1', threadId: 'gmail-synthetic-thread-1' })
      };
    }
  });
  const gmail = new GmailEmailProvider({
    accountId: 'account_gmail_synthetic',
    displayLabel: 'Synthetic Gmail send',
    scopes: [GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE],
    transport,
    approvalAuthority: authority
  });

  const content = normalizeOutboundContent(outbound());
  const hash = computeApprovalHash(content);
  await assert.rejects(
    () => gmail.sendApprovedDraft({
      accountId: content.accountId,
      recipients: content.recipients,
      subject: content.subject,
      body: content.body,
      contentHash: hash,
      idempotencyKey: 'send_direct_attempt',
      approvalPermit: null
    }),
    (error) => error instanceof EmailProviderError && error.category === 'forbidden'
  );
  assert.equal(calls.length, 0, 'provider must not make a network request without shared approval permit');

  const service = new ApprovalService({
    providers: new Map([['gmail', gmail]]),
    approvalAuthority: authority,
    idFactory: makeIds()
  });
  const draft = service.createDraft(content);
  const review = service.requestReview({ draftId: draft.id });
  service.approve({ approvalId: review.id, contentHash: review.contentHash });
  const result = await service.send({ approvalId: review.id });

  assert.equal(result.providerMessageId, 'gmail-synthetic-sent-1');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/messages\/send$/);
  assert.equal(calls[0].options.method, 'POST');
  const payload = JSON.parse(calls[0].options.body);
  const raw = Buffer.from(payload.raw, 'base64url').toString('utf8');
  assert.match(raw, /To: "Synthetic Recipient" <recipient@synthetic\.test>/);
  assert.match(raw, /Content-Type: text\/plain; charset=UTF-8/);
  assert.match(raw, /Synthetic body that must match/);
  assert.equal(Object.hasOwn(payload, 'approvalPermit'), false);

  const capabilities = await gmail.capabilities({ accountId: 'account_gmail_synthetic' });
  assert.equal(capabilities.capabilities.send, true);

  const authUrl = buildGmailAuthorizationUrl({
    clientId: 'synthetic-client',
    redirectUri: 'https://app.synthetic.test/oauth/gmail/callback',
    state: 'synthetic-state',
    scopes: [GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE]
  });
  assert.match(decodeURIComponent(authUrl), /gmail\.readonly/);
  assert.match(decodeURIComponent(authUrl), /gmail\.send/);
}

await testApprovalStateMachine();
await testEditInvalidation();
await testExpiryAndPermitSingleUse();
await testAmbiguousSendRequiresReconciliation();
await testHashBindsEveryConsequentialField();
await testGmailApprovedSendBoundary();

console.log('Approval tests passed; exact-content binding, edit invalidation, expiry, single-use permits, idempotency, provider routing and ambiguous-send reconciliation are enforced.');
