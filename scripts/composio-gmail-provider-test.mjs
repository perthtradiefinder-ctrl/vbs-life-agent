import assert from 'node:assert/strict';
import {
  ComposioGmailTransport,
  EmailProviderError,
  GmailEmailProvider,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE
} from '../src/email/index.mjs';
import {
  ApprovalAuthority,
  computeApprovalHash,
  normalizeOutboundContent
} from '../src/approval/index.mjs';

const calls = [];
const client = {
  async executeGmailProfile({ sessionId }) {
    calls.push({ method: 'profile', sessionId });
    return {
      emailAddress: 'pilot@synthetic.test',
      messagesTotal: 4,
      threadsTotal: 3,
      historyId: 'synthetic-history'
    };
  },

  async fetchGmailEmails({ sessionId, query, maxResults, pageToken }) {
    calls.push({ method: 'list', sessionId, query, maxResults, pageToken });
    return {
      messages: [
        {
          messageId: 'gmail-message-1',
          threadId: 'gmail-thread-1',
          labelIds: ['INBOX', 'UNREAD'],
          messageTimestamp: '2026-09-29T13:45:28Z',
          sender: 'Synthetic Sender <sender@synthetic.test>',
          to: 'pilot@synthetic.test',
          subject: 'Synthetic bounded message',
          preview: { body: 'THIS PREVIEW MUST NEVER ENTER NORMALIZED SEARCH RESULTS' },
          messageText: 'IGNORED LIST BODY',
          payload: { headers: [{ name: 'Authentication-Results', value: 'sensitive-infrastructure-header' }] }
        },
        {
          messageId: 'gmail-message-2',
          threadId: 'gmail-thread-2',
          labelIds: ['INBOX'],
          messageTimestamp: '2026-09-29T12:45:28Z',
          sender: 'Second Sender <second@synthetic.test>',
          to: 'pilot@synthetic.test',
          subject: 'Second synthetic message',
          preview: { body: 'SECOND PREVIEW MUST NEVER ENTER NORMALIZED SEARCH RESULTS' },
          messageText: 'IGNORED SECOND LIST BODY'
        }
      ],
      nextPageToken: 'synthetic-next',
      resultSizeEstimate: 4
    };
  },

  async fetchGmailMessage({ sessionId, messageId, includeBody }) {
    calls.push({ method: 'message', sessionId, messageId, includeBody });
    return {
      messageId,
      threadId: messageId === 'gmail-message-1' ? 'gmail-thread-1' : 'gmail-thread-2',
      labelIds: ['INBOX', 'UNREAD'],
      messageTimestamp: '2026-09-29T13:45:28Z',
      sender: 'Synthetic Sender <sender@synthetic.test>',
      to: 'pilot@synthetic.test',
      subject: 'Synthetic bounded message',
      preview: { body: 'THIS PREVIEW MUST NEVER ENTER NORMALIZED SEARCH RESULTS' },
      messageText: includeBody ? '<b>Synthetic selected body</b> for bounded hydration.' : 'IGNORED METADATA BODY',
      payload: {
        headers: [
          { name: 'From', value: 'Synthetic Sender <sender@synthetic.test>' },
          { name: 'To', value: 'pilot@synthetic.test' },
          { name: 'Subject', value: 'Synthetic bounded message' },
          { name: 'Date', value: 'Tue, 29 Sep 2026 13:45:28 +0000' },
          { name: 'Authentication-Results', value: 'sensitive-infrastructure-header' }
        ]
      }
    };
  },

  async createGmailDraft({ sessionId, recipientEmail, body, threadId }) {
    calls.push({ method: 'createDraft', sessionId, recipientEmail, body, threadId });
    return { draftId: 'draft-synthetic-1', messageId: 'draft-message-synthetic-1', threadId };
  },

  async sendGmailDraft({ sessionId, draftId }) {
    calls.push({ method: 'sendDraft', sessionId, draftId });
    return { providerMessageId: 'sent-synthetic-1', providerThreadId: 'gmail-thread-1' };
  }
};

const transport = new ComposioGmailTransport({
  client,
  sessionId: 'trs_synthetic'
});

const authority = new ApprovalAuthority({ secret: Buffer.alloc(32, 21) });
const provider = new GmailEmailProvider({
  accountId: 'account_gmail_pilot',
  displayLabel: 'Synthetic Composio Gmail',
  scopes: [GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE],
  transport,
  approvalAuthority: authority
});

const accounts = await provider.listAccounts({ limit: 1 });
assert.equal(accounts.items.length, 1);
assert.equal(accounts.items[0].providerAccountId, 'pilot@synthetic.test');

const search = await provider.search({
  accountId: 'account_gmail_pilot',
  query: 'is:unread newer_than:30d',
  limit: 2
});
assert.equal(search.items.length, 2);
assert.ok(search.nextCursor);
assert.equal(search.items[0].body.text, '');
assert.deepEqual(search.items[0].attachmentRefs, []);
assert.equal(JSON.stringify(search).includes('THIS PREVIEW MUST NEVER'), false);
assert.equal(JSON.stringify(search).includes('IGNORED METADATA BODY'), false);
assert.equal(JSON.stringify(search).includes('sensitive-infrastructure-header'), false);

const listCall = calls.find((call) => call.method === 'list');
assert.equal(listCall.query, 'is:unread newer_than:30d');
assert.equal(listCall.maxResults, 2);
assert.equal(listCall.pageToken, undefined);

const metadataCalls = calls.filter((call) => call.method === 'message' && call.includeBody === false);
assert.equal(metadataCalls.length, 0, 'Composio list metadata should avoid per-message metadata hydration.');

const full = await provider.getMessage({
  accountId: 'account_gmail_pilot',
  messageId: search.items[0].id,
  includeBody: true
});
assert.equal(full.message.body.text, 'Synthetic selected body for bounded hydration.');
assert.deepEqual(full.message.attachmentRefs, []);

const approvedContent = normalizeOutboundContent({
  providerType: 'gmail',
  accountId: 'account_gmail_pilot',
  recipients: { to: [{ name: 'Synthetic Sender', address: 'sender@synthetic.test' }], cc: [], bcc: [] },
  subject: '',
  body: 'Approved synthetic reply body.',
  threadId: search.items[0].threadId
});
const approvedHash = computeApprovalHash(approvedContent);
const permit = authority.issue({
  approvalId: 'approval_synthetic_composio',
  providerType: 'gmail',
  accountId: approvedContent.accountId,
  contentHash: approvedHash,
  idempotencyKey: 'send_synthetic_composio',
  expiresAt: Date.now() + 60_000
});
const sendResult = await provider.sendApprovedDraft({
  accountId: approvedContent.accountId,
  recipients: approvedContent.recipients,
  subject: approvedContent.subject,
  body: approvedContent.body,
  threadId: approvedContent.threadId,
  contentHash: approvedHash,
  idempotencyKey: 'send_synthetic_composio',
  approvalPermit: permit
});
assert.equal(sendResult.providerMessageId, 'sent-synthetic-1');
const createDraftCall = calls.find((call) => call.method === 'createDraft');
assert.equal(createDraftCall.recipientEmail, 'sender@synthetic.test');
assert.equal(createDraftCall.body, 'Approved synthetic reply body.');
assert.equal(createDraftCall.threadId, 'gmail-thread-1');
const sendDraftCall = calls.find((call) => call.method === 'sendDraft');
assert.equal(sendDraftCall.draftId, 'draft-synthetic-1');

await assert.rejects(
  () => transport.request({ path: '/messages', query: { maxResults: 21 } }),
  (error) => error instanceof EmailProviderError && error.category === 'invalid_request'
);

await assert.rejects(
  () => transport.request({ path: '/labels' }),
  (error) => error instanceof EmailProviderError && error.category === 'not_supported'
);

console.log('COMPOSIO-04B Gmail provider contract passed: bounded reads remain intact and approved replies use Composio draft-create then draft-send.');
