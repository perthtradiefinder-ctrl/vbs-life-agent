import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  GMAIL_READONLY_SCOPE,
  GmailApiTransport,
  buildGmailAuthorizationUrl,
  createPkceChallenge,
  createPkceVerifier,
  exchangeGmailAuthorizationCode,
  refreshGmailAccessToken
} from '../email/gmail/index.mjs';
import { SESSION_COOKIE_NAME } from './security/session-store.mjs';

export const PILOT_ACCOUNT_ID = 'account_gmail_pilot';
const OWNER_RECORD_ID = 'owner_gmail_pilot';
const OWNER_PROVIDER = 'gmail_owner';
const OAUTH_PROVIDER = 'gmail_oauth';
const OAUTH_STATE_RECORD_ID = 'oauth_state_active';
const SESSION_USER_ID = 'owner_gmail_pilot';
const OAUTH_COOKIE_NAME = 'vbs_oauth_state';
const DEFAULT_STATE_TTL_MS = 10 * 60 * 1000;

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBytes = Buffer.from(left, 'utf8');
  const rightBytes = Buffer.from(right, 'utf8');
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function requiredHttpsUrl(value, label) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError(`${label} must be a valid URL`); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError(`${label} must use HTTPS`);
  return url;
}

function readCookie(cookieHeader, name) {
  if (typeof cookieHeader !== 'string') return null;
  for (const part of cookieHeader.split(';')) {
    const [candidate, ...value] = part.trim().split('=');
    if (candidate === name && value.length > 0) return value.join('=');
  }
  return null;
}

function stateSignature(state, secret) {
  return createHmac('sha256', secret).update(state).digest('base64url');
}

function stateCookie(state, secret, maxAgeSeconds) {
  return `${OAUTH_COOKIE_NAME}=${state}.${stateSignature(state, secret)}; Max-Age=${maxAgeSeconds}; Path=/api/pilot/oauth/callback; HttpOnly; SameSite=Lax; Secure`;
}

function clearCookie(name, path = '/') {
  return `${name}=; Max-Age=0; Path=${path}; HttpOnly; SameSite=Lax; Secure`;
}

function json(payload, status = 200, cookies = []) {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(payload), { status, headers });
}

function redirect(location, status, cookies = []) {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status, headers });
}

async function optionalVaultRead(vault, input) {
  try {
    return await vault.read(input);
  } catch (error) {
    if (/not available/.test(error?.message || '')) return null;
    throw error;
  }
}

function normalizedEmailHash(email) {
  if (typeof email !== 'string' || !email.includes('@') || email.length > 320) throw new Error('Gmail profile is unavailable');
  return createHash('sha256').update(email.trim().toLowerCase()).digest('base64url');
}

async function gmailProfileHash(accessToken, fetchImpl) {
  const transport = new GmailApiTransport({ accessToken, fetchImpl });
  const profile = await transport.request({ path: '/profile' });
  return normalizedEmailHash(profile.emailAddress);
}

function readOnlyScopeGranted(scope) {
  if (typeof scope !== 'string') return false;
  const granted = scope.trim().split(/\s+/).filter(Boolean);
  return granted.length === 1 && granted[0] === GMAIL_READONLY_SCOPE;
}

export class GmailOAuthFlow {
  #clientId;
  #clientSecret;
  #redirectUri;
  #appUrl;
  #credentialVault;
  #sessionStore;
  #stateSecret;
  #fetch;
  #clock;
  #stateTtlMs;

  constructor({
    clientId,
    clientSecret,
    redirectUri,
    credentialVault,
    sessionStore,
    stateSecret,
    fetchImpl = globalThis.fetch,
    clock = () => Date.now(),
    stateTtlMs = DEFAULT_STATE_TTL_MS
  } = {}) {
    if (typeof clientId !== 'string' || clientId.length === 0 || typeof clientSecret !== 'string' || clientSecret.length === 0) {
      throw new TypeError('Gmail OAuth client configuration is required');
    }
    const callback = requiredHttpsUrl(redirectUri, 'Gmail OAuth redirect URI');
    if (callback.pathname !== '/api/pilot/oauth/callback') throw new TypeError('Gmail OAuth redirect path is invalid');
    if (!credentialVault || typeof credentialVault.read !== 'function' || typeof credentialVault.save !== 'function') {
      throw new TypeError('A sealed async credential vault is required');
    }
    if (!sessionStore || typeof sessionStore.create !== 'function' || typeof sessionStore.readFromCookie !== 'function') {
      throw new TypeError('A durable async session store is required');
    }
    if (typeof stateSecret !== 'string' || Buffer.byteLength(stateSecret, 'utf8') < 32) {
      throw new TypeError('OAuth state signing secret is too short');
    }
    if (typeof fetchImpl !== 'function' || typeof clock !== 'function') throw new TypeError('OAuth runtime dependencies are invalid');
    if (!Number.isSafeInteger(stateTtlMs) || stateTtlMs < 60_000 || stateTtlMs > 30 * 60 * 1000) {
      throw new RangeError('OAuth state TTL is outside the allowed range');
    }
    this.#clientId = clientId;
    this.#clientSecret = clientSecret;
    this.#redirectUri = callback.toString();
    this.#appUrl = callback.origin;
    this.#credentialVault = credentialVault;
    this.#sessionStore = sessionStore;
    this.#stateSecret = stateSecret;
    this.#fetch = fetchImpl;
    this.#clock = clock;
    this.#stateTtlMs = stateTtlMs;
  }

  async initializeBootstrap({ refreshToken } = {}) {
    let owner = await optionalVaultRead(this.#credentialVault, { accountId: OWNER_RECORD_ID, provider: OWNER_PROVIDER });
    let credential = await optionalVaultRead(this.#credentialVault, { accountId: PILOT_ACCOUNT_ID, provider: 'gmail' });
    const anchorRefreshToken = refreshToken || credential?.refreshToken;

    if (owner && credential) return true;
    if (!anchorRefreshToken) return Boolean(owner);

    const refreshed = await refreshGmailAccessToken({
      clientId: this.#clientId,
      clientSecret: this.#clientSecret,
      refreshToken: anchorRefreshToken,
      fetchImpl: this.#fetch
    });
    const emailHash = await gmailProfileHash(refreshed.accessToken, this.#fetch);
    if (owner && !safeEqual(owner.emailHash, emailHash)) throw new Error('Gmail owner anchor mismatch');

    if (!owner) {
      await this.#credentialVault.save({
        accountId: OWNER_RECORD_ID,
        provider: OWNER_PROVIDER,
        credentials: { emailHash }
      });
      owner = { emailHash };
    }
    if (!credential) {
      await this.#credentialVault.save({
        accountId: PILOT_ACCOUNT_ID,
        provider: 'gmail',
        credentials: { refreshToken: anchorRefreshToken, scope: GMAIL_READONLY_SCOPE }
      });
      credential = { refreshToken: anchorRefreshToken };
    }
    return Boolean(owner && credential);
  }

  async start() {
    const owner = await optionalVaultRead(this.#credentialVault, { accountId: OWNER_RECORD_ID, provider: OWNER_PROVIDER });
    if (!owner?.emailHash) return json({ error: 'gmail_owner_anchor_required' }, 503);

    const state = randomBytes(32).toString('base64url');
    const verifier = createPkceVerifier();
    const expiresAt = this.#clock() + this.#stateTtlMs;
    await this.#credentialVault.save({
      accountId: OAUTH_STATE_RECORD_ID,
      provider: OAUTH_PROVIDER,
      credentials: { state, verifier, expiresAt }
    });
    const authorizationUrl = buildGmailAuthorizationUrl({
      clientId: this.#clientId,
      redirectUri: this.#redirectUri,
      state,
      scopes: [GMAIL_READONLY_SCOPE],
      codeChallenge: createPkceChallenge(verifier),
      includeGrantedScopes: false
    });
    return redirect(authorizationUrl, 302, [stateCookie(state, this.#stateSecret, Math.floor(this.#stateTtlMs / 1000))]);
  }

  async callback(request) {
    const failed = () => redirect(`${this.#appUrl}/?gmail=failed#mail`, 303, [clearCookie(OAUTH_COOKIE_NAME, '/api/pilot/oauth/callback')]);
    try {
      const url = new URL(request.url);
      if (url.searchParams.has('error')) return failed();
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const cookieToken = readCookie(request.headers.get('cookie'), OAUTH_COOKIE_NAME);
      const separator = cookieToken?.lastIndexOf('.') ?? -1;
      const cookieState = separator > 0 ? cookieToken.slice(0, separator) : null;
      const cookieSignature = separator > 0 ? cookieToken.slice(separator + 1) : null;
      if (!code || !state || !safeEqual(state, cookieState) || !safeEqual(cookieSignature, stateSignature(state, this.#stateSecret))) return failed();

      const record = await optionalVaultRead(this.#credentialVault, { accountId: OAUTH_STATE_RECORD_ID, provider: OAUTH_PROVIDER });
      await this.#credentialVault.delete({ accountId: OAUTH_STATE_RECORD_ID });
      if (!record || !safeEqual(record.state, state) || !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= this.#clock() || typeof record.verifier !== 'string') return failed();

      const exchanged = await exchangeGmailAuthorizationCode({
        code,
        clientId: this.#clientId,
        clientSecret: this.#clientSecret,
        redirectUri: this.#redirectUri,
        codeVerifier: record.verifier,
        fetchImpl: this.#fetch
      });
      if (!exchanged.refreshToken || !readOnlyScopeGranted(exchanged.scope)) return failed();

      const candidateHash = await gmailProfileHash(exchanged.accessToken, this.#fetch);
      const owner = await optionalVaultRead(this.#credentialVault, { accountId: OWNER_RECORD_ID, provider: OWNER_PROVIDER });
      if (!owner?.emailHash || !safeEqual(owner.emailHash, candidateHash)) return failed();

      await this.#credentialVault.save({
        accountId: PILOT_ACCOUNT_ID,
        provider: 'gmail',
        credentials: { refreshToken: exchanged.refreshToken, scope: GMAIL_READONLY_SCOPE }
      });
      const session = await this.#sessionStore.create({ userId: SESSION_USER_ID });
      return redirect(`${this.#appUrl}/?gmail=connected#mail`, 303, [
        session.cookie,
        clearCookie(OAUTH_COOKIE_NAME, '/api/pilot/oauth/callback')
      ]);
    } catch {
      return failed();
    }
  }

  authenticate(request) {
    return this.#sessionStore.readFromCookie(request.headers.get('cookie') || '');
  }

  async readProviderCredential() {
    return optionalVaultRead(this.#credentialVault, { accountId: PILOT_ACCOUNT_ID, provider: 'gmail' });
  }

  async disconnect(request) {
    await this.#credentialVault.delete({ accountId: PILOT_ACCOUNT_ID });
    await this.#sessionStore.revokeFromCookie(request.headers.get('cookie') || '');
    return json({ status: 'disconnected' }, 200, [clearCookie(SESSION_COOKIE_NAME)]);
  }
}
