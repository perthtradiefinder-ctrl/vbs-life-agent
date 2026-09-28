import { EmailProviderError } from '../contracts.mjs';

export const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0/me';

function categoryForStatus(status) {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  return 'unknown';
}

export class OutlookGraphTransport {
  #getAccessToken;
  #fetch;
  #baseUrl;

  constructor({ accessToken, accessTokenProvider, fetchImpl = globalThis.fetch, baseUrl = GRAPH_API_BASE_URL } = {}) {
    if (typeof accessTokenProvider === 'function') this.#getAccessToken = accessTokenProvider;
    else if (typeof accessToken === 'string' && accessToken.length > 0) this.#getAccessToken = async () => accessToken;
    else throw new TypeError('A server-side Outlook access-token provider is required');
    if (typeof fetchImpl !== 'function') throw new TypeError('A server-side fetch implementation is required');
    this.#fetch = fetchImpl;
    this.#baseUrl = baseUrl;
  }

  #urlFor(path) {
    if (typeof path !== 'string') throw new EmailProviderError('invalid_request');
    if (path.startsWith('https://')) {
      const url = new URL(path);
      if (!url.href.startsWith(`${this.#baseUrl}/`) && url.href !== this.#baseUrl) throw new EmailProviderError('invalid_request');
      return url;
    }
    if (!path.startsWith('/')) throw new EmailProviderError('invalid_request');
    return new URL(`${this.#baseUrl}${path}`);
  }

  async request({ path, query = {}, headers = {}, traceRef = null } = {}) {
    let url;
    try { url = this.#urlFor(path); } catch { throw new EmailProviderError('invalid_request', { traceRef }); }
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, item);
      else url.searchParams.set(key, value);
    }
    let token;
    try { token = await this.#getAccessToken(); } catch { throw new EmailProviderError('unauthorized', { traceRef }); }
    if (typeof token !== 'string' || token.length === 0) throw new EmailProviderError('unauthorized', { traceRef });
    let response;
    try {
      response = await this.#fetch(url, {
        method: 'GET',
        headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...headers }
      });
    } catch {
      throw new EmailProviderError('unavailable', { traceRef, retryable: true });
    }
    let payload = {};
    try { payload = await response.json(); } catch { payload = {}; }
    if (!response.ok) {
      const category = categoryForStatus(response.status);
      throw new EmailProviderError(category, { traceRef, retryable: ['rate_limited', 'timeout', 'unavailable'].includes(category) });
    }
    return payload;
  }
}
