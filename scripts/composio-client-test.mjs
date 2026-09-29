import assert from 'node:assert/strict';
import { createComposioClient } from '../src/server/composio/client.mjs';

const calls = [];
const replies = [
  { session_id: 'trs_test' },
  { redirect_url: 'https://app.composio.dev/link/test', connected_account_id: 'ca_test' },
  { data: { emailAddress: 'pilot@example.com', messagesTotal: 3, threadsTotal: 2 } },
  { data: { messages: [{ messageId: 'm1', threadId: 't1' }], nextPageToken: 'next' } },
  { data: { messageId: 'm1', threadId: 't1', messageTimestamp: '2026-09-29T13:45:28Z' } },
  { data: { id: 'draft-1', message: { id: 'draft-message-1', threadId: 't1' } } },
  { data: { id: 'sent-message-1', threadId: 't1' } }
];

const fetchImpl = async (url, options = {}) => {
  calls.push({ url, options });
  return new Response(JSON.stringify(replies.shift()), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
};

const client = createComposioClient({ apiKey: 'test-key', fetchImpl });
const session = await client.createSession({ userId: 'user_test' });
assert.equal(session.session_id, 'trs_test');

const link = await client.createGmailLink({ sessionId: session.session_id });
assert.match(link.redirect_url, /^https:\/\//);

const profile = await client.executeGmailProfile({ sessionId: session.session_id });
assert.equal(profile.messagesTotal, 3);

const listed = await client.fetchGmailEmails({
  sessionId: session.session_id,
  query: 'is:unread',
  maxResults: 5
});
assert.equal(listed.messages[0].messageId, 'm1');

const message = await client.fetchGmailMessage({
  sessionId: session.session_id,
  messageId: 'm1',
  includeBody: false
});
assert.equal(message.messageId, 'm1');

const draft = await client.createGmailDraft({
  sessionId: session.session_id,
  recipientEmail: 'recipient@synthetic.test',
  body: 'Approved synthetic reply body.',
  threadId: 't1'
});
assert.equal(draft.draftId, 'draft-1');

const sent = await client.sendGmailDraft({
  sessionId: session.session_id,
  draftId: draft.draftId
});
assert.equal(sent.providerMessageId, 'sent-message-1');

const createBody = JSON.parse(calls[0].options.body);
assert.deepEqual(createBody.toolkits.enable, ['gmail']);
assert.equal(Object.hasOwn(createBody.toolkits, 'enabled'), false);
assert.deepEqual(createBody.tools.gmail.enable, [
  'GMAIL_GET_PROFILE',
  'GMAIL_FETCH_EMAILS',
  'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
  'GMAIL_CREATE_EMAIL_DRAFT',
  'GMAIL_SEND_DRAFT'
]);
assert.equal(Object.hasOwn(createBody.tools.gmail, 'enabled'), false);
assert.equal(createBody.manage_connections.enable, true);
assert.equal(Object.hasOwn(createBody.manage_connections, 'enabled'), false);
assert.equal(createBody.workbench.enable_proxy_execution, false);
assert.equal(Object.hasOwn(createBody.workbench, 'proxy_execution_enabled'), false);

assert.deepEqual(JSON.parse(calls[2].options.body), {
  tool_slug: 'GMAIL_GET_PROFILE',
  arguments: { user_id: 'me' }
});
assert.deepEqual(JSON.parse(calls[3].options.body), {
  tool_slug: 'GMAIL_FETCH_EMAILS',
  arguments: {
    user_id: 'me',
    max_results: 5,
    verbose: false,
    ids_only: false,
    include_payload: false,
    include_spam_trash: false,
    query: 'is:unread'
  }
});
assert.deepEqual(JSON.parse(calls[4].options.body), {
  tool_slug: 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
  arguments: {
    user_id: 'me',
    message_id: 'm1',
    format: 'metadata'
  }
});
assert.deepEqual(JSON.parse(calls[5].options.body), {
  tool_slug: 'GMAIL_CREATE_EMAIL_DRAFT',
  arguments: {
    user_id: 'me',
    recipient_email: 'recipient@synthetic.test',
    body: 'Approved synthetic reply body.',
    is_html: false,
    thread_id: 't1'
  }
});
assert.deepEqual(JSON.parse(calls[6].options.body), {
  tool_slug: 'GMAIL_SEND_DRAFT',
  arguments: {
    user_id: 'me',
    draft_id: 'draft-1'
  }
});
assert.equal(calls.every((call) => call.options.headers['x-api-key'] === 'test-key'), true);

await assert.rejects(
  () => client.fetchGmailEmails({ sessionId: session.session_id, maxResults: 21 }),
  /bounded range/
);

console.log('Composio client contract passed: Gmail is restricted to bounded reads plus approved draft-create and draft-send tools.');
