import { EmailProviderError } from '../contracts.mjs';

export const GMAIL_API_BASE_URL = 'https://gmail.googleapis.com/gmail/v1/users/me';

function categoryForStatus(status) {
  if (status === 400) return 'invalid_request';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  return 'unknown';
}

export class GmailApiTransport {
  #getAccessToken;
  #fetch;
  #baseUrl;

  constructor({ accessToken, accessTokenProvider, fetchImpl = globalThis.fetch, baseUrl = GMAIL_API_BASE_URL } = {}) {
    if (typeof accessTokenProvider === 'function') this.#getAccessToken = accessTokenProvider;
    else if (typeof accessToken === 'string' && accessToken.length > 0) this.#getAccessToken = async () => accessToken;
    else throw new TypeError('A server-side Gmail access-token provider is required');
    if (typeof fetchImpl !== 'function') throw new TypeError('A server-side fetch implementation is required');
    this.#fetch = fetchImpl;
    this.#baseUrl = baseUrl;
  }

  async request({ path, query = {}, method = 'GET', body, traceRef = null } = {}) {
    if (typeof path !== 'string' || !path.startsWith('/')) throw new EmailProviderError('invalid_request', { traceRef });
    if (!['GET', 'POST'].includes(method)) throw new EmailProviderError('invalid_request', { traceRef });

    let token;
    try { token = await this.#getAccessToken(); } catch { throw new EmailProviderError('unauthorized', { traceRef }); }
    if (typeof token !== 'string' || token.length === 0) throw new EmailProviderError('unauthorized', { traceRef });

    const url = new URL(`${this.#baseUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, item);
      else url.searchParams.set(key, value);
    }

    const headers = { accept: 'application/json', authorization: `Bearer ${token}` };
    const options = { method, headers };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await this.#fetch(url, options);
    } catch {
      throw new EmailProviderError('unavailable', { traceRef, retryable: true });
    }

    let payload = {};
    try { payload = await response.json(); } catch { payload = {}; }
    if (!response.ok) {
      const category = categoryForStatus(response.status);
      throw new EmailProviderError(category, {
        traceRef,
        retryable: ['rate_limited', 'timeout', 'unavailable'].includes(category)
      });
    }
    return payload;
  }
}
