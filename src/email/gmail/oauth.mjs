import { createHash, randomBytes } from 'node:crypto';
import { EmailProviderError } from '../contracts.mjs';

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GMAIL_METADATA_SCOPE = 'https://www.googleapis.com/auth/gmail.metadata';
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const GMAIL_AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GMAIL_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

const ALLOWED_SCOPES = new Set([GMAIL_READONLY_SCOPE, GMAIL_METADATA_SCOPE, GMAIL_SEND_SCOPE]);

function required(value) {
  if (typeof value !== 'string' || value.length === 0) throw new EmailProviderError('invalid_request');
  return value;
}

function validateScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((scope) => !ALLOWED_SCOPES.has(scope))) {
    throw new EmailProviderError('invalid_request');
  }
  return [...new Set(scopes)];
}

export function createPkceVerifier() {
  return randomBytes(32).toString('base64url');
}

export function createPkceChallenge(verifier) {
  return createHash('sha256').update(required(verifier)).digest('base64url');
}

export function buildGmailAuthorizationUrl({
  clientId,
  redirectUri,
  state,
  scopes = [GMAIL_READONLY_SCOPE],
  codeChallenge,
  includeGrantedScopes = true
} = {}) {
  const approvedScopes = validateScopes(scopes);
  const params = new URLSearchParams({
    access_type: 'offline',
    client_id: required(clientId),
    include_granted_scopes: includeGrantedScopes ? 'true' : 'false',
    prompt: 'consent',
    redirect_uri: required(redirectUri),
    response_type: 'code',
    scope: approvedScopes.join(' '),
    state: required(state)
  });
  if (codeChallenge !== undefined) {
    params.set('code_challenge', required(codeChallenge));
    params.set('code_challenge_method', 'S256');
  }
  return `${GMAIL_AUTHORIZATION_ENDPOINT}?${params.toString()}`;
}

async function postTokenRequest({ body, fetchImpl }) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A server-side fetch implementation is required');
  let response;
  try {
    response = await fetchImpl(GMAIL_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(body).toString()
    });
  } catch {
    throw new EmailProviderError('unavailable', { retryable: true });
  }
  let payload = {};
  try { payload = await response.json(); } catch { payload = {}; }
  if (!response.ok || typeof payload.access_token !== 'string') {
    throw new EmailProviderError('unauthorized');
  }
  return Object.freeze({
    accessToken: payload.access_token,
    refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : null,
    expiresIn: Number.isSafeInteger(payload.expires_in) ? payload.expires_in : null,
    scope: typeof payload.scope === 'string' ? payload.scope : null,
    tokenType: typeof payload.token_type === 'string' ? payload.token_type : 'Bearer'
  });
}

export function exchangeGmailAuthorizationCode({ code, clientId, clientSecret, redirectUri, codeVerifier, fetchImpl = globalThis.fetch } = {}) {
  const body = {
    client_id: required(clientId),
    client_secret: required(clientSecret),
    code: required(code),
    grant_type: 'authorization_code',
    redirect_uri: required(redirectUri)
  };
  if (codeVerifier !== undefined) body.code_verifier = required(codeVerifier);
  return postTokenRequest({ body, fetchImpl });
}

export function refreshGmailAccessToken({ clientId, clientSecret, refreshToken, fetchImpl = globalThis.fetch } = {}) {
  return postTokenRequest({
    body: {
      client_id: required(clientId),
      client_secret: required(clientSecret),
      grant_type: 'refresh_token',
      refresh_token: required(refreshToken)
    },
    fetchImpl
  });
}
