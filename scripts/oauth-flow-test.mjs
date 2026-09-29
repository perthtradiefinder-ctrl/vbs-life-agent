import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { GMAIL_READONLY_SCOPE, GMAIL_TOKEN_ENDPOINT } from '../src/email/gmail/index.mjs';
import { GmailOAuthFlow, PILOT_ACCOUNT_ID } from '../src/server/gmail-oauth-flow.mjs';
import { handlePilotRequest } from '../src/server/pilot-runtime.mjs';
import { AsyncCredentialVault } from '../src/server/security/credential-vault.mjs';
import { AsyncSessionStore, SESSION_COOKIE_NAME } from '../src/server/security/session-store.mjs';

class MemoryAsyncRecordStore {
  records = new Map();
  async put(key, value) { this.records.set(key, JSON.parse(JSON.stringify(value))); }
  async get(key) { return this.records.has(key) ? JSON.parse(JSON.stringify(this.records.get(key))) : null; }
  async delete(key) { return this.records.delete(key); }
}

const credentialStore = new MemoryAsyncRecordStore();
const sessionRecords = new MemoryAsyncRecordStore();
const vault = new AsyncCredentialVault({ key: randomBytes(32), store: credentialStore });
const sessions = new AsyncSessionStore({
  secret: 'synthetic-session-secret-with-sufficient-length',
  store: sessionRecords,
  idFactory: () => 'synthetic-oauth-session-id'
});
const redirectUri = 'https://pilot.synthetic.test/api/pilot/oauth/callback';

function syntheticGoogle({ candidateEmail = 'owner@synthetic.test' } = {}) {
  return async (input, options = {}) => {
    const url = String(input);
    if (url === GMAIL_TOKEN_ENDPOINT) {
      const body = new URLSearchParams(options.body);
      if (body.get('grant_type') === 'refresh_token') {
        assert.equal(body.get('refresh_token'), 'synthetic-anchor-refresh');
        return Response.json({ access_token: 'synthetic-anchor-access', scope: GMAIL_READONLY_SCOPE, token_type: 'Bearer' });
      }
      assert.equal(body.get('grant_type'), 'authorization_code');
      assert.equal(body.get('redirect_uri'), redirectUri);
      assert.ok(body.get('code_verifier'));
      return Response.json({
        access_token: 'synthetic-candidate-access',
        refresh_token: 'synthetic-candidate-refresh',
        scope: GMAIL_READONLY_SCOPE,
        token_type: 'Bearer'
      });
    }
    if (url.endsWith('/profile')) {
      const authorization = options.headers?.authorization;
      const emailAddress = authorization === 'Bearer synthetic-anchor-access'
        ? 'owner@synthetic.test'
        : candidateEmail;
      return Response.json({ emailAddress, messagesTotal: 0, threadsTotal: 0, historyId: 'synthetic' });
    }
    throw new Error('Unexpected synthetic network request');
  };
}

function makeFlow(fetchImpl = syntheticGoogle()) {
  return new GmailOAuthFlow({
    clientId: 'synthetic-client-id',
    clientSecret: 'synthetic-client-secret',
    redirectUri,
    credentialVault: vault,
    sessionStore: sessions,
    stateSecret: 'synthetic-session-secret-with-sufficient-length',
    fetchImpl
  });
}

function oauthCookie(response) {
  const header = response.headers.get('set-cookie') || '';
  const match = header.match(/vbs_oauth_state=([^;,]+)/);
  assert.ok(match, 'OAuth state cookie must be set.');
  return `vbs_oauth_state=${match[1]}`;
}

function sessionCookie(response) {
  const header = response.headers.get('set-cookie') || '';
  const match = header.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;,]+)`));
  assert.ok(match, 'Session cookie must be set.');
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

const flow = makeFlow();
assert.equal(await flow.initializeBootstrap({ refreshToken: 'synthetic-anchor-refresh' }), true);
const sealedSnapshot = JSON.stringify([...credentialStore.records.values()]);
assert.doesNotMatch(sealedSnapshot, /synthetic-anchor-refresh|owner@synthetic\.test/);

let response = await handlePilotRequest(new Request('https://pilot.synthetic.test/api/pilot/oauth/start'), { oauth: flow });
assert.equal(response.status, 302);
const authorization = new URL(response.headers.get('location'));
assert.equal(authorization.origin, 'https://accounts.google.com');
assert.equal(authorization.searchParams.get('redirect_uri'), redirectUri);
assert.equal(authorization.searchParams.get('scope'), GMAIL_READONLY_SCOPE);
assert.equal(authorization.searchParams.get('include_granted_scopes'), 'false');
assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
assert.ok(authorization.searchParams.get('code_challenge'));
assert.equal(authorization.toString().includes('synthetic-client-secret'), false);
const state = authorization.searchParams.get('state');
const browserStateCookie = oauthCookie(response);

response = await handlePilotRequest(new Request(`${redirectUri}?code=synthetic-code&state=${encodeURIComponent(state)}`, {
  headers: { cookie: browserStateCookie }
}), { oauth: flow });
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?gmail=connected#mail');
assert.equal((response.headers.get('set-cookie') || '').includes('synthetic-candidate-refresh'), false);
const browserSessionCookie = sessionCookie(response);
assert.equal((await flow.authenticate(new Request('https://pilot.synthetic.test/', { headers: { cookie: browserSessionCookie } }))).userId, 'owner_gmail_pilot');
assert.equal((await vault.read({ accountId: PILOT_ACCOUNT_ID, provider: 'gmail' })).refreshToken, 'synthetic-candidate-refresh');

response = await handlePilotRequest(new Request(`${redirectUri}?code=replayed-code&state=${encodeURIComponent(state)}`, {
  headers: { cookie: browserStateCookie }
}), { oauth: flow });
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?gmail=failed#mail');

const previousCredential = await vault.read({ accountId: PILOT_ACCOUNT_ID, provider: 'gmail' });
const mismatchFlow = makeFlow(syntheticGoogle({ candidateEmail: 'different@synthetic.test' }));
response = await handlePilotRequest(new Request('https://pilot.synthetic.test/api/pilot/oauth/start'), { oauth: mismatchFlow });
const mismatchAuthorization = new URL(response.headers.get('location'));
response = await handlePilotRequest(new Request(`${redirectUri}?code=mismatch-code&state=${encodeURIComponent(mismatchAuthorization.searchParams.get('state'))}`, {
  headers: { cookie: oauthCookie(response) }
}), { oauth: mismatchFlow });
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), 'https://pilot.synthetic.test/?gmail=failed#mail');
assert.deepEqual(await vault.read({ accountId: PILOT_ACCOUNT_ID, provider: 'gmail' }), previousCredential);

response = await handlePilotRequest(new Request('https://pilot.synthetic.test/api/pilot/oauth/disconnect', {
  method: 'POST',
  headers: { cookie: browserSessionCookie }
}), {
  oauth: flow,
  authenticate: (request) => flow.authenticate(request)
});
assert.equal(response.status, 200);
assert.deepEqual(await response.json(), { status: 'disconnected' });
assert.equal(await flow.authenticate(new Request('https://pilot.synthetic.test/', { headers: { cookie: browserSessionCookie } })), null);
await assert.rejects(() => vault.read({ accountId: PILOT_ACCOUNT_ID, provider: 'gmail' }), /not available/);
assert.ok(await vault.read({ accountId: 'owner_gmail_pilot', provider: 'gmail_owner' }), 'Owner fingerprint must survive disconnect.');

console.log('OAuth flow tests passed; state and PKCE are validated, credentials and sessions are durable server-side records, account ownership is enforced, and disconnect revokes access.');
