import assert from 'node:assert/strict';
import { FakeEmailProvider } from '../src/email/fake-provider.mjs';
import { createPilotProvider, handlePilotRequest } from '../src/server/pilot-runtime.mjs';
import { SESSION_COOKIE_NAME, SessionStore } from '../src/server/security/session-store.mjs';

const provider = new FakeEmailProvider();
const base = 'https://pilot.synthetic.test/api/pilot';
const read = (response) => response.json();
const sessions = new SessionStore({
  secret: 'synthetic-session-secret-with-sufficient-length',
  idFactory: () => 'synthetic-pilot-session-id'
});
const session = sessions.create({ userId: 'synthetic-user' });
const sessionCookie = `${SESSION_COOKIE_NAME}=${session.token}`;
const authenticated = async (request) => sessions.readFromCookie(request.headers.get('cookie'));
const authenticatedRequest = (path, init = {}) => new Request(base + path, {
  ...init,
  headers: { ...(init.headers || {}), cookie: sessionCookie }
});

const providerCalls = { health: 0, search: 0, getMessage: 0 };
const guardedProvider = {
  async health() { providerCalls.health += 1; return { status: 'ok' }; },
  async search() { providerCalls.search += 1; return { items: [], nextCursor: null }; },
  async getMessage() { providerCalls.getMessage += 1; throw new Error('Anonymous request reached provider.'); }
};
const anonymousRequests = [
  new Request(base + '/status'),
  new Request(base + '/mail'),
  new Request(base + '/important'),
  new Request(base + '/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'appointment' })
  }),
  new Request(base + '/explain?messageId=message_fake_primary_1')
];

for (const request of anonymousRequests) {
  const denied = await handlePilotRequest(request, { provider: guardedProvider, accountId: 'account_fake_primary' });
  assert.equal(denied.status, 401);
  assert.deepEqual(await read(denied), { error: 'authentication_required' });
  assert.equal(denied.headers.get('cache-control'), 'no-store');
}
assert.deepEqual(providerCalls, { health: 0, search: 0, getMessage: 0 });

const tampered = await handlePilotRequest(new Request(base + '/status', {
  headers: { cookie: `${sessionCookie}tampered` }
}), { provider: guardedProvider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(tampered.status, 401);
assert.deepEqual(providerCalls, { health: 0, search: 0, getMessage: 0 });

const configuredProvider = createPilotProvider({
  env: { GMAIL_LIVE_ACCESS_TOKEN: 'synthetic-access-token' },
  fetchImpl: async () => { throw new Error('Network must not be called while constructing the provider.'); }
});
assert.ok(configuredProvider, 'Configured Gmail credentials should construct the pilot provider.');
assert.equal((await configuredProvider.capabilities({ accountId: 'account_gmail_pilot' })).accountId, 'account_gmail_pilot');

let response = await handlePilotRequest(authenticatedRequest('/status'), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(response.status, 200);
assert.equal((await read(response)).status, 'connected');

response = await handlePilotRequest(authenticatedRequest('/mail'), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
const mail = await read(response);
assert.equal(response.status, 200);
assert.equal(mail.items.length, 2);
assert.equal(JSON.stringify(mail).includes('Synthetic message body'), false);

response = await handlePilotRequest(authenticatedRequest('/important'), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(response.status, 200);
assert.ok(Array.isArray((await read(response)).items));

response = await handlePilotRequest(authenticatedRequest('/ask', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ question: 'appointment' })
}), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(response.status, 200);
assert.equal((await read(response)).grounded, true);

response = await handlePilotRequest(authenticatedRequest('/explain?messageId=message_fake_primary_1'), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(response.status, 200);
assert.equal((await read(response)).evidence.messageId, 'message_fake_primary_1');

response = await handlePilotRequest(authenticatedRequest('/status'), { env: {}, authenticate: authenticated });
assert.equal((await read(response)).status, 'setup_required');

response = await handlePilotRequest(authenticatedRequest('/mail'), { env: {}, authenticate: authenticated });
assert.equal(response.status, 503);
assert.equal((await read(response)).error, 'gmail_setup_required');

console.log('Pilot API tests passed; anonymous requests fail closed before provider access, while authenticated Ask, Important, Mail and Explain retain bounded behavior.');
