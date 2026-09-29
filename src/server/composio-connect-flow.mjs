import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { SESSION_COOKIE_NAME } from './security/session-store.mjs';

const STATE_RECORD_ID = 'composio_connect_state';
const STATE_PROVIDER = 'composio_auth';
const COOKIE_NAME = 'vbs_composio_state';
const DEFAULT_STATE_TTL_MS = 10 * 60 * 1000;

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const [candidate, ...value] = part.trim().split('=');
    if (candidate === name && value.length) return value.join('=');
  }
  return null;
}

function signature(state, secret) {
  return createHmac('sha256', secret).update(state).digest('base64url');
}

function stateCookie(state, secret, maxAgeSeconds) {
  return `${COOKIE_NAME}=${state}.${signature(state, secret)}; Max-Age=${maxAgeSeconds}; Path=/api/pilot/connect/callback; HttpOnly; SameSite=Lax; Secure`;
}

function clearCookie(name, path = '/') {
  return `${name}=; Max-Age=0; Path=${path}; HttpOnly; SameSite=Lax; Secure`;
}

function redirect(location, status = 303, cookies = []) {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status, headers });
}

function httpsUrl(value, label) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError(`${label} must be a valid URL`); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError(`${label} must use HTTPS`);
  return url;
}

function composioRedirectUrl(value) {
  const url = httpsUrl(value, 'Composio redirect URL');
  if (!(url.hostname === 'composio.dev' || url.hostname.endsWith('.composio.dev'))) {
    throw new Error('Composio returned an unexpected redirect host');
  }
  return url.toString();
}

function emailMatches(profile, expectedEmail) {
  return typeof profile?.emailAddress === 'string'
    && profile.emailAddress.trim().toLowerCase() === expectedEmail.trim().toLowerCase();
}

export class ComposioConnectFlow {
  #client;
  #userId;
  #expectedEmail;
  #callbackUrl;
  #appUrl;
  #vault;
  #sessions;
  #stateSecret;
  #clock;
  #stateTtlMs;
  #sessionUserId;

  constructor({
    client,
    userId,
    expectedEmail = userId,
    callbackUrl,
    credentialVault,
    sessionStore,
    stateSecret,
    sessionUserId = 'owner_gmail_pilot',
    clock = () => Date.now(),
    stateTtlMs = DEFAULT_STATE_TTL_MS
  } = {}) {
    if (!client || typeof client.createSession !== 'function' || typeof client.createGmailLink !== 'function' || typeof client.executeGmailProfile !== 'function') {
      throw new TypeError('Composio client is required');
    }
    if (typeof userId !== 'string' || !userId.trim()) throw new TypeError('Composio user ID is required');
    if (typeof expectedEmail !== 'string' || !expectedEmail.includes('@')) throw new TypeError('Expected Gmail identity is required');
    const callback = httpsUrl(callbackUrl, 'Composio callback URL');
    if (callback.pathname !== '/api/pilot/connect/callback') throw new TypeError('Composio callback path is invalid');
    if (!credentialVault || typeof credentialVault.save !== 'function' || typeof credentialVault.read !== 'function' || typeof credentialVault.delete !== 'function') {
      throw new TypeError('Credential vault is required');
    }
    if (!sessionStore || typeof sessionStore.create !== 'function' || typeof sessionStore.readFromCookie !== 'function') {
      throw new TypeError('Session store is required');
    }
    if (typeof stateSecret !== 'string' || Buffer.byteLength(stateSecret, 'utf8') < 32) throw new TypeError('State secret is too short');
    this.#client = client;
    this.#userId = userId.trim();
    this.#expectedEmail = expectedEmail.trim();
    this.#callbackUrl = callback.toString();
    this.#appUrl = callback.origin;
    this.#vault = credentialVault;
    this.#sessions = sessionStore;
    this.#stateSecret = stateSecret;
    this.#clock = clock;
    this.#stateTtlMs = stateTtlMs;
    this.#sessionUserId = sessionUserId;
  }

  async #createAppSession() {
    return this.#sessions.create({ userId: this.#sessionUserId });
  }

  async #verifiedProfile(sessionId) {
    const profile = await this.#client.executeGmailProfile({ sessionId });
    if (!emailMatches(profile, this.#expectedEmail)) throw new Error('Connected Gmail identity does not match the pilot user');
    return profile;
  }

  async start() {
    try {
      const session = await this.#client.createSession({ userId: this.#userId });
      if (typeof session?.session_id !== 'string' || !session.session_id) throw new Error('Composio session was not created');

      try {
        await this.#verifiedProfile(session.session_id);
        const appSession = await this.#createAppSession();
        return redirect(`${this.#appUrl}/?gmail=connected#mail`, 303, [appSession.cookie]);
      } catch {
        // No usable Gmail connection yet. Create a one-time browser-bound link flow.
      }

      const state = randomBytes(32).toString('base64url');
      const expiresAt = this.#clock() + this.#stateTtlMs;
      await this.#vault.save({
        accountId: STATE_RECORD_ID,
        provider: STATE_PROVIDER,
        credentials: { state, expiresAt }
      });

      const callback = new URL(this.#callbackUrl);
      callback.searchParams.set('state', state);
      const link = await this.#client.createGmailLink({
        sessionId: session.session_id,
        callbackUrl: callback.toString()
      });
      const location = composioRedirectUrl(link?.redirect_url);
      return redirect(location, 302, [stateCookie(state, this.#stateSecret, Math.floor(this.#stateTtlMs / 1000))]);
    } catch {
      return redirect(`${this.#appUrl}/?gmail=failed#mail`, 303);
    }
  }

  async callback(request) {
    const failed = () => redirect(`${this.#appUrl}/?gmail=failed#mail`, 303, [clearCookie(COOKIE_NAME, '/api/pilot/connect/callback')]);
    try {
      const url = new URL(request.url);
      const state = url.searchParams.get('state');
      const token = readCookie(request.headers.get('cookie'), COOKIE_NAME);
      const split = token?.lastIndexOf('.') ?? -1;
      const cookieState = split > 0 ? token.slice(0, split) : null;
      const cookieSignature = split > 0 ? token.slice(split + 1) : null;
      if (!state || !safeEqual(state, cookieState) || !safeEqual(cookieSignature, signature(state, this.#stateSecret))) return failed();

      let record;
      try {
        record = await this.#vault.read({ accountId: STATE_RECORD_ID, provider: STATE_PROVIDER });
      } catch {
        return failed();
      }
      await this.#vault.delete({ accountId: STATE_RECORD_ID });
      if (!record || !safeEqual(record.state, state) || !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= this.#clock()) return failed();

      const session = await this.#client.createSession({ userId: this.#userId });
      if (typeof session?.session_id !== 'string' || !session.session_id) return failed();
      await this.#verifiedProfile(session.session_id);

      const appSession = await this.#createAppSession();
      return redirect(`${this.#appUrl}/?gmail=connected#mail`, 303, [
        appSession.cookie,
        clearCookie(COOKIE_NAME, '/api/pilot/connect/callback')
      ]);
    } catch {
      return failed();
    }
  }

  authenticate(request) {
    return this.#sessions.readFromCookie(request.headers.get('cookie') || '');
  }

  async disconnect(request) {
    await this.#sessions.revokeFromCookie(request.headers.get('cookie') || '');
    const headers = new Headers({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    });
    headers.append('set-cookie', clearCookie(SESSION_COOKIE_NAME));
    return new Response(JSON.stringify({
      status: 'signed_out',
      provider: 'gmail',
      connectionRetained: true
    }), { status: 200, headers });
  }
}
