import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ComposioOutlookConnectFlow } from '../src/server/composio-outlook-connect-flow.mjs';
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
  secret: 'synthetic-outlook-session-secret-long-enough',
  store: sessionStore,
  idFactory: (() => {
    let i = 0;
    return () => `synthetic-outlook-app-session-${++i}`;
  })()
});

let connected = false;
const calls = [];
const client = {
  async createSession({ userId }) {
    calls.push({ method: 'createSession', userId });
    return { session_id: `trs_outlook_${calls.length}` };
  },
  async executeOutlookProfile({ sessionId }) {
    calls.push({ method: 'profile', sessionId });
    if (!connected) throw new Error('no active Outlook connection');
    return {
      id: 'outlook-user-1',
      displayName: 'Synthetic Outlook',
      mail: 'outlook@synthetic.test',
      userPrincipalName: 'outlook@synthetic.test'
    };
  },
  async createOutlookLink({ sessionId, callbackUrl, alias }) {
    calls.push({ method: 'link', sessionId, callbackUrl, alias });
    assert.equal(alias, undefined);
    return { redirect_url: 'https://connect.composio.dev/link/lk_outlook_synthetic' };
  }
};

const flow = new ComposioOutlookConnectFlow({
  client,
  userId: 'life-agent-user',
  callbackUrl: 'https://pilot.synthetic.test/api/pilot/outlook/connect/callback',
  credentialVault: vault,
  sessionStore: sessions,
  stateSecret: 'synthetic-outlook-session-secret-long-enough'
});

let response = await handlePilotRequest(
  new Request('https://pilot.synthetic.test/api/pilot/outlook/connect/start'),
  { outlookConnectionFlow: flow }
);
assert.equal(response.status, 302);
assert.equal(response.headers.get('location'), 'https://connect.composio.dev/link/lk_outlook_synthetic');
const stateCookie = response.headers.get('set-cookie') || '';
const stateMatch = stateCookie.match(/vbs_composio_outlook_state=([^;,]+)/);
assert.ok(stateMatch, 'Outlook state cookie must be issued.');

const linkCall = calls.find((call) => call.method === 'link');
assert.ok(linkCall);
const callback = new URL(linkCall.callbackUrl);
assert.equal(callback.pathname, '/api/pilot/outlook/connect/callback');
assert.ok(callback.searchParams.get('state'));

connected = true;
response = await handlePilotRequest(
  new Request(callback.toString(), {
    headers: { cookie: `vbs_composio_outlook_state=${stateMatch[1]}` }
  }),
  { outlookConnectionFlow: flow }
);
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?outlook=connected#mail');
const appCookie = response.headers.get('set-cookie') || '';
assert.ok(appCookie.includes(SESSION_COOKIE_NAME + '='));

response = await handlePilotRequest(
  new Request(callback.toString(), {
    headers: { cookie: `vbs_composio_outlook_state=${stateMatch[1]}` }
  }),
  { outlookConnectionFlow: flow }
);
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?outlook=failed#mail');

response = await handlePilotRequest(
  new Request('https://pilot.synthetic.test/api/pilot/outlook/connect/start'),
  { outlookConnectionFlow: flow }
);
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?outlook=connected#mail');

const linksBeforeRefresh = calls.filter((call) => call.method === 'link').length;
response = await handlePilotRequest(
  new Request('https://pilot.synthetic.test/api/pilot/outlook/connect/start?reauthorize=write'),
  { outlookConnectionFlow: flow }
);
assert.equal(response.status, 302);
assert.equal(response.headers.get('location'), 'https://connect.composio.dev/link/lk_outlook_synthetic');
assert.equal(calls.filter((call) => call.method === 'link').length, linksBeforeRefresh + 1);
const refreshCookie = response.headers.get('set-cookie') || '';
const refreshMatch = refreshCookie.match(/vbs_composio_outlook_state=([^;,]+)/);
assert.ok(refreshMatch, 'Outlook permission refresh must issue a fresh state cookie.');
const refreshLink = calls.filter((call) => call.method === 'link').at(-1);
const refreshCallback = new URL(refreshLink.callbackUrl);
assert.ok(refreshCallback.searchParams.get('state'));
response = await handlePilotRequest(
  new Request(refreshCallback.toString(), {
    headers: { cookie: `vbs_composio_outlook_state=${refreshMatch[1]}` }
  }),
  { outlookConnectionFlow: flow }
);
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?outlook=reauthorized#mail');

console.log('COMPOSIO Outlook connect flow passed: one-time browser-bound state, normal connection reuse, and explicit write-permission reauthorization are enforced.');
