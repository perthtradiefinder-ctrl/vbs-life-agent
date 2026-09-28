import { randomBytes } from 'node:crypto';
import {
  GmailApiTransport,
  GmailEmailProvider,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE
} from '../src/email/gmail/index.mjs';
import {
  ApprovalAuthority,
  ApprovalService
} from '../src/approval/index.mjs';

const SUBJECT = 'VBS Life Agent controlled send smoke';
const BODY = 'This is a controlled VBS Life Agent send-smoke message. It was sent only after exact-content human approval.';

const accessToken = process.env.GMAIL_LIVE_ACCESS_TOKEN;
const recipient = process.env.GMAIL_SEND_TO;
const approvedHash = process.env.GMAIL_LIVE_SEND_APPROVAL_HASH;

if (!accessToken || !recipient) {
  console.error('Live Gmail send smoke blocked before request: a send-scoped GMAIL_LIVE_ACCESS_TOKEN and GMAIL_SEND_TO are required.');
  process.exit(2);
}

const authority = new ApprovalAuthority({ secret: randomBytes(32) });
const accountId = 'account_gmail_live_send';
const transport = new GmailApiTransport({ accessToken });
const provider = new GmailEmailProvider({
  accountId,
  displayLabel: process.env.GMAIL_TEST_ACCOUNT_LABEL || 'Dedicated Gmail test account',
  scopes: [GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE],
  transport,
  approvalAuthority: authority
});
const service = new ApprovalService({
  providers: new Map([['gmail', provider]]),
  approvalAuthority: authority
});

const draft = service.createDraft({
  providerType: 'gmail',
  accountId,
  recipients: { to: [{ name: '', address: recipient }] },
  subject: SUBJECT,
  body: BODY
});
const review = service.requestReview({ draftId: draft.id, ttlMs: 600_000 });

if (!approvedHash || approvedHash !== review.contentHash) {
  console.error('Live Gmail send smoke blocked before request: explicit exact-content approval is required.');
  console.error(`Review subject: ${SUBJECT}`);
  console.error(`Review body: ${BODY}`);
  console.error(`Approval content hash: ${review.contentHash}`);
  console.error('Confirm the configured GMAIL_SEND_TO separately, then set GMAIL_LIVE_SEND_APPROVAL_HASH to this hash only after approval.');
  process.exit(2);
}

service.approve({ approvalId: review.id, contentHash: approvedHash });
await service.send({ approvalId: review.id });
console.log('Gmail live send smoke completed through the shared exact-content approval service without printing recipient or mailbox content.');
