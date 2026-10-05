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
  { data: { id: 'sent-message-1', threadId: 't1' } },
  { redirect_url: 'https://app.composio.dev/link/outlook-test', connected_account_id: 'ca_outlook_test' },
  { data: { id: 'outlook-user-1', displayName: 'Synthetic Outlook', mail: 'outlook@synthetic.test', userPrincipalName: 'outlook@synthetic.test' } },
  { data: { value: [{ id: 'om1', subject: 'Synthetic Outlook', from: { emailAddress: { name: 'Sender', address: 'sender@synthetic.test' } }, receivedDateTime: '2026-10-01T00:00:00Z', isRead: false, conversationId: 'oc1' }], next_page_token: 'outlook-next' } },
  { data: { id: 'om1', subject: 'Synthetic Outlook', from: { emailAddress: { name: 'Sender', address: 'sender@synthetic.test' } }, receivedDateTime: '2026-10-01T00:00:00Z', isRead: false, conversationId: 'oc1', body: { contentType: 'html', content: '<p>Synthetic Outlook body</p>' } } },
  { data: { value: [{ id: 'inbox-folder', displayName: 'Inbox', unreadItemCount: 1, totalItemCount: 2, isHidden: false }] } }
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

const outlookLink = await client.createOutlookLink({ sessionId: session.session_id });
assert.match(outlookLink.redirect_url, /^https:\/\//);

const outlookProfile = await client.executeOutlookProfile({ sessionId: session.session_id });
assert.equal(outlookProfile.mail, 'outlook@synthetic.test');

const outlookList = await client.listOutlookMessages({
  sessionId: session.session_id,
  top: 5,
  search: 'invoice'
});
assert.equal(outlookList.value[0].id, 'om1');

const outlookMessage = await client.fetchOutlookMessage({
  sessionId: session.session_id,
  messageId: 'om1',
  includeBody: true
});
assert.equal(outlookMessage.id, 'om1');

const outlookFolders = await client.listOutlookFolders({
  sessionId: session.session_id,
  top: 5
});
assert.equal(outlookFolders.value[0].displayName, 'Inbox');

const createBody = JSON.parse(calls[0].options.body);
assert.deepEqual(createBody.toolkits.enable, ['gmail', 'outlook']);
assert.equal(Object.hasOwn(createBody.toolkits, 'enabled'), false);
assert.deepEqual(createBody.tools.gmail.enable, [
  'GMAIL_GET_PROFILE',
  'GMAIL_FETCH_EMAILS',
  'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
  'GMAIL_CREATE_EMAIL_DRAFT',
  'GMAIL_SEND_DRAFT'
]);
assert.equal(Object.hasOwn(createBody.tools.gmail, 'enabled'), false);
assert.deepEqual(createBody.tools.outlook.enable, [
  'OUTLOOK_GET_PROFILE',
  'OUTLOOK_LIST_MESSAGES',
  'OUTLOOK_GET_MESSAGE',
  'OUTLOOK_LIST_MAIL_FOLDERS',
  'OUTLOOK_CREATE_DRAFT_REPLY',
  'OUTLOOK_UPDATE_EMAIL',
  'OUTLOOK_SEND_DRAFT'
]);
assert.deepEqual(createBody.tools.outlook.enable.filter((tool) => /SEND|UPDATE|DELETE|CREATE/i.test(tool)), ['OUTLOOK_CREATE_DRAFT_REPLY', 'OUTLOOK_UPDATE_EMAIL', 'OUTLOOK_SEND_DRAFT']);
assert.equal(Object.hasOwn(createBody.tools.outlook, 'enabled'), false);
assert.equal(createBody.manage_connections.enable, true);
assert.equal(Object.hasOwn(createBody.manage_connections, 'enabled'), false);
assert.equal(createBody.workbench.enable, false);
assert.equal(createBody.workbench.enable_proxy_execution, true);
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

console.log('Composio client contract passed: remote workbench stays disabled, server-only proxy readback is enabled, Gmail keeps approved draft/send tools, and Outlook remains limited to bounded reads plus the three approved-reply tools.');
