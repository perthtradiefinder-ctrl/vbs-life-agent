import assert from 'node:assert/strict';
import { createComposioClient } from '../src/server/composio/client.mjs';

const calls = [];
const replies = [
  { session_id: 'trs_test' },
  { redirect_url: 'https://app.composio.dev/link/test', connected_account_id: 'ca_test' },
  { data: { emailAddress: 'pilot@example.com', messagesTotal: 3, threadsTotal: 2 } }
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
assert.equal(profile.data.messagesTotal, 3);

const createBody = JSON.parse(calls[0].options.body);
assert.deepEqual(createBody.toolkits.enabled, ['gmail']);
assert.deepEqual(createBody.tools.gmail.enabled, ['GMAIL_GET_PROFILE']);
assert.equal(createBody.workbench.proxy_execution_enabled, false);
assert.equal(calls[2].url.endsWith('/api/v3.1/tool_router/session/trs_test/execute'), true);
assert.deepEqual(JSON.parse(calls[2].options.body), {
  tool_slug: 'GMAIL_GET_PROFILE',
  arguments: { user_id: 'me' }
});
assert.equal(calls.every((call) => call.options.headers['x-api-key'] === 'test-key'), true);
console.log('Composio client contract passed: Gmail is allowlisted to profile-only for the first integration smoke.');
