import { createHash, randomBytes } from 'node:crypto';
import { EmailProviderError } from '../contracts.mjs';

export const GRAPH_MAIL_READ_BASIC_SCOPE = 'https://graph.microsoft.com/Mail.ReadBasic';
export const GRAPH_MAIL_READ_SCOPE = 'https://graph.microsoft.com/Mail.Read';
export const GRAPH_OFFLINE_ACCESS_SCOPE = 'offline_access';
export const GRAPH_AUTHORIZATION_BASE_URL = 'https://login.microsoftonline.com';

const ALLOWED_MAIL_SCOPES = new Set([GRAPH_MAIL_READ_BASIC_SCOPE, GRAPH_MAIL_READ_SCOPE]);

function required(value) {
  if (typeof value !== 'string' || value.length === 0) throw new EmailProviderError('invalid_request');
  return value;
}

function tenantSegment(tenant = 'common') {
  const value = required(tenant);
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(value)) throw new EmailProviderError('invalid_request');
  return value;
}

function validateScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((scope) => !ALLOWED_MAIL_SCOPES.has(scope))) {
    throw new EmailProviderError('invalid_request');
  }
  return [...new Set([...scopes, GRAPH_OFFLINE_ACCESS_SCOPE])];
}

export function createGraphPkceVerifier() {
  return randomBytes(32).toString('base64url');
}

export function createGraphPkceChallenge(verifier) {
  return createHash('sha256').update(required(verifier)).digest('base64url');
}

export function graphAuthorizationEndpoint(tenant = 'common') {
  return `${GRAPH_AUTHORIZATION_BASE_URL}/${tenantSegment(tenant)}/oauth2/v2.0/authorize`;
}

export function graphTokenEndpoint(tenant = 'common') {
  return `${GRAPH_AUTHORIZATION_BASE_URL}/${tenantSegment(tenant)}/oauth2/v2.0/token`;
}

export function buildGraphAuthorizationUrl({ clientId, redirectUri, state, scopes = [GRAPH_MAIL_READ_BASIC_SCOPE], tenant = 'common', codeChallenge } = {}) {
  const approvedScopes = validateScopes(scopes);
  const params = new URLSearchParams({
    client_id: required(clientId),
    redirect_uri: required(redirectUri),
    response_mode: 'query',
    response_type: 'code',
    scope: approvedScopes.join(' '),
    state: required(state)
  });
  if (codeChallenge !== undefined) {
    params.set('code_challenge', required(codeChallenge));
    params.set('code_challenge_method', 'S256');
  }
  return `${graphAuthorizationEndpoint(tenant)}?${params.toString()}`;
}

async function postTokenRequest({ body, tenant, fetchImpl }) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A server-side fetch implementation is required');
  let response;
  try {
    response = await fetchImpl(graphTokenEndpoint(tenant), {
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

export function exchangeGraphAuthorizationCode({ code, clientId, clientSecret, redirectUri, codeVerifier, scopes = [GRAPH_MAIL_READ_BASIC_SCOPE], tenant = 'common', fetchImpl = globalThis.fetch } = {}) {
  const body = {
    client_id: required(clientId),
    client_secret: required(clientSecret),
    code: required(code),
    grant_type: 'authorization_code',
    redirect_uri: required(redirectUri),
    scope: validateScopes(scopes).join(' ')
  };
  if (codeVerifier !== undefined) body.code_verifier = required(codeVerifier);
  return postTokenRequest({ body, tenant, fetchImpl });
}

export function refreshGraphAccessToken({ clientId, clientSecret, refreshToken, scopes = [GRAPH_MAIL_READ_BASIC_SCOPE], tenant = 'common', fetchImpl = globalThis.fetch } = {}) {
  return postTokenRequest({
    body: {
      client_id: required(clientId),
      client_secret: required(clientSecret),
      grant_type: 'refresh_token',
      refresh_token: required(refreshToken),
      scope: validateScopes(scopes).join(' ')
    },
    tenant,
    fetchImpl
  });
}
