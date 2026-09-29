import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ComposioConnectFlow } from '../src/server/composio-connect-flow.mjs';
import { handlePilotRequest } from '../src/server/pilot-runtime.mjs';
import { AsyncCredentialVault } from '../src/server/security/credential-vault.mjs';
import { AsyncSessionStore, SESSION_COOKIE_NAME } from '../src/server/security/session-store.mjs';

class MemoryStore {
  records = new Map();
  async put(key, value) { this.records.set(key, JSON.parse(JSON.stringify(value))); }
  async get(key) { return this.records.has(key) ? JSON.parse(JSON.stringify(this.records.get(key))) : null; }
  async delete(key) { return this.records.delete(key); }
}

const credentialStore = new MemoryStore();
const sessionStore = new MemoryStore();
const vault = new AsyncCredentialVault({ key: randomBytes(32), store: credentialStore });
const sessions = new AsyncSessionStore({
  secret: 'synthetic-composio-session-secret-long-enough',
  store: sessionStore,
  idFactory: (() => {
    let i = 0;
    return () => `synthetic-composio-app-session-${++i}`;
  })()
});

let profileConnected = false;
const calls = [];
const client = {
  async createSession({ userId }) {
    calls.push({ method: 'createSession', userId });
    return { session_id: `trs_${calls.length}` };
  },
  async executeGmailProfile({ sessionId }) {
    calls.push({ method: 'profile', sessionId });
    if (!profileConnected) throw new Error('no active Gmail connection');
    return { emailAddress: 'pilot@synthetic.test', messagesTotal: 2, threadsTotal: 1 };
  },
  async createGmailLink({ sessionId, callbackUrl, alias }) {
    calls.push({ method: 'link', sessionId, callbackUrl, alias });
    assert.equal(alias, undefined);
    return { redirect_url: 'https://connect.composio.dev/link/lk_synthetic' };
  }
};

const flow = new ComposioConnectFlow({
  client,
  userId: 'pilot@synthetic.test',
  expectedEmail: 'pilot@synthetic.test',
  callbackUrl: 'https://pilot.synthetic.test/api/pilot/connect/callback',
  credentialVault: vault,
  sessionStore: sessions,
  stateSecret: 'synthetic-composio-session-secret-long-enough'
});

let response = await handlePilotRequest(
  new Request('https://pilot.synthetic.test/api/pilot/connect/start'),
  { connectionFlow: flow }
);
assert.equal(response.status, 302);
assert.equal(response.headers.get('location'), 'https://connect.composio.dev/link/lk_synthetic');
const setCookie = response.headers.get('set-cookie') || '';
const stateMatch = setCookie.match(/vbs_composio_state=([^;,]+)/);
assert.ok(stateMatch, 'Composio state cookie must be issued.');

const linkCall = calls.find((call) => call.method === 'link');
assert.ok(linkCall);
const callbackUrl = new URL(linkCall.callbackUrl);
assert.equal(callbackUrl.origin, 'https://pilot.synthetic.test');
assert.equal(callbackUrl.pathname, '/api/pilot/connect/callback');
assert.ok(callbackUrl.searchParams.get('state'));
assert.equal(linkCall.callbackUrl.includes('pilot@synthetic.test'), false);

profileConnected = true;
response = await handlePilotRequest(
  new Request(callbackUrl.toString(), {
    headers: { cookie: `vbs_composio_state=${stateMatch[1]}` }
  }),
  { connectionFlow: flow }
);
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?gmail=connected#mail');
const sessionMatch = (response.headers.get('set-cookie') || '').match(new RegExp(`${SESSION_COOKIE_NAME}=([^;,]+)`));
assert.ok(sessionMatch, 'Life Agent session cookie must be issued after verified Composio connection.');
const browserSessionCookie = `${SESSION_COOKIE_NAME}=${sessionMatch[1]}`;
assert.equal((await flow.authenticate(new Request('https://pilot.synthetic.test/', { headers: { cookie: browserSessionCookie } }))).userId, 'owner_gmail_pilot');

response = await handlePilotRequest(
  new Request(callbackUrl.toString(), {
    headers: { cookie: `vbs_composio_state=${stateMatch[1]}` }
  }),
  { connectionFlow: flow }
);
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?gmail=failed#mail');

response = await handlePilotRequest(
  new Request('https://pilot.synthetic.test/api/pilot/connect/disconnect', {
    method: 'POST',
    headers: { cookie: browserSessionCookie }
  }),
  {
    connectionFlow: flow,
    authenticate: (request) => flow.authenticate(request)
  }
);
assert.equal(response.status, 200);
assert.deepEqual(await response.json(), {
  status: 'signed_out',
  provider: 'gmail',
  connectionRetained: true
});
assert.equal(await flow.authenticate(new Request('https://pilot.synthetic.test/', { headers: { cookie: browserSessionCookie } })), null);

profileConnected = true;
response = await handlePilotRequest(
  new Request('https://pilot.synthetic.test/api/pilot/oauth/start'),
  { connectionFlow: flow }
);
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?gmail=connected#mail');

const mismatchFlow = new ComposioConnectFlow({
  client: {
    ...client,
    async executeGmailProfile() { return { emailAddress: 'different@synthetic.test' }; }
  },
  userId: 'pilot@synthetic.test',
  expectedEmail: 'pilot@synthetic.test',
  callbackUrl: 'https://pilot.synthetic.test/api/pilot/connect/callback',
  credentialVault: vault,
  sessionStore: sessions,
  stateSecret: 'synthetic-composio-session-secret-long-enough'
});
response = await handlePilotRequest(
  new Request('https://pilot.synthetic.test/api/pilot/connect/start'),
  { connectionFlow: mismatchFlow }
);
assert.equal(response.status, 302);
assert.equal(response.headers.get('location'), 'https://connect.composio.dev/link/lk_synthetic');

console.log('COMPOSIO-03A connect flow passed: browser-bound state, Composio redirect, Gmail identity verification, app-session issuance, stale OAuth aliasing and sign-out behavior are enforced.');
