import { EmailProviderError } from '../contracts.mjs';
import { ComposioGatewayError } from '../../server/composio/client.mjs';

const MAX_COMPOSIO_PAGE = 20;
const SAFE_HEADERS = new Set(['from', 'to', 'cc', 'bcc', 'subject', 'date']);

function providerError(error, traceRef) {
  if (error instanceof EmailProviderError) return error;
  if (error instanceof ComposioGatewayError) {
    const status = error.status;
    const category =
      status === 400 ? 'invalid_request' :
      status === 401 ? 'unauthorized' :
      status === 403 ? 'forbidden' :
      status === 404 ? 'not_found' :
      status === 429 ? 'rate_limited' :
      status >= 500 ? 'unavailable' : 'unknown';
    return new EmailProviderError(category, {
      traceRef,
      retryable: ['rate_limited', 'unavailable'].includes(category)
    });
  }
  return new EmailProviderError('unavailable', { traceRef, retryable: true });
}

function boundedMax(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_COMPOSIO_PAGE) {
    throw new EmailProviderError('invalid_request');
  }
  return number;
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function toInternalDate(timestamp) {
  const parsed = Date.parse(text(timestamp));
  return Number.isFinite(parsed) ? String(parsed) : String(Date.now());
}

function safeHeaders(raw) {
  const headers = [];
  for (const header of raw?.payload?.headers || []) {
    if (!header || typeof header.name !== 'string' || typeof header.value !== 'string') continue;
    if (SAFE_HEADERS.has(header.name.toLowerCase())) headers.push({ name: header.name, value: header.value });
  }

  const have = new Set(headers.map((header) => header.name.toLowerCase()));
  const add = (name, value) => {
    if (!have.has(name.toLowerCase()) && text(value)) headers.push({ name, value: text(value) });
  };
  add('From', raw?.sender);
  add('To', raw?.to);
  add('Subject', raw?.subject);
  add('Date', raw?.messageTimestamp);
  return headers;
}

function stripMarkup(value) {
  return text(value)
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMessage(raw, { includeBody = false } = {}) {
  const messageId = text(raw?.messageId);
  if (!messageId) throw new EmailProviderError('unknown');

  const payload = { headers: safeHeaders(raw) };
  if (includeBody) {
    const bodyText = stripMarkup(raw?.messageText);
    payload.mimeType = 'text/plain';
    payload.body = { data: Buffer.from(bodyText, 'utf8').toString('base64url'), size: Buffer.byteLength(bodyText) };
  }

  return {
    id: messageId,
    threadId: text(raw?.threadId) || messageId,
    labelIds: Array.isArray(raw?.labelIds) ? raw.labelIds.filter((label) => typeof label === 'string') : [],
    internalDate: toInternalDate(raw?.messageTimestamp),
    payload
  };
}

export class ComposioGmailTransport {
  #client;
  #getSessionId;

  constructor({ client, sessionId, sessionProvider } = {}) {
    if (!client || typeof client.executeGmailProfile !== 'function' || typeof client.fetchGmailEmails !== 'function' || typeof client.fetchGmailMessage !== 'function') {
      throw new TypeError('Composio Gmail client is required');
    }
    if (typeof sessionProvider === 'function') this.#getSessionId = sessionProvider;
    else if (typeof sessionId === 'string' && sessionId.length > 0) this.#getSessionId = async () => sessionId;
    else throw new TypeError('Composio Gmail session is required');
    this.#client = client;
  }

  async sendApprovedDraft({ recipientEmail, body, threadId = null, traceRef = null } = {}) {
    let sessionId;
    try {
      sessionId = await this.#getSessionId();
      if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error('missing session');
      if (typeof this.#client.createGmailDraft !== 'function' || typeof this.#client.sendGmailDraft !== 'function') {
        throw new EmailProviderError('not_supported', { traceRef });
      }
      const draft = await this.#client.createGmailDraft({
        sessionId,
        recipientEmail,
        body,
        threadId
      });
      const sent = await this.#client.sendGmailDraft({
        sessionId,
        draftId: draft.draftId
      });
      return {
        id: sent.providerMessageId,
        threadId: sent.providerThreadId || draft.threadId || threadId || null,
        draftId: draft.draftId
      };
    } catch (error) {
      throw providerError(error, traceRef);
    }
  }

  async request({ path, query = {}, method = 'GET', traceRef = null } = {}) {
    if (method !== 'GET' || typeof path !== 'string' || !path.startsWith('/')) {
      throw new EmailProviderError('invalid_request', { traceRef });
    }

    let sessionId;
    try {
      sessionId = await this.#getSessionId();
      if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error('missing session');
    } catch {
      throw new EmailProviderError('unauthorized', { traceRef });
    }

    try {
      if (path === '/profile') {
        const profile = await this.#client.executeGmailProfile({ sessionId });
        return {
          emailAddress: text(profile?.emailAddress),
          messagesTotal: profile?.messagesTotal,
          threadsTotal: profile?.threadsTotal,
          historyId: profile?.historyId
        };
      }

      if (path === '/messages') {
        const maxResults = boundedMax(query.maxResults ?? 10);
        const result = await this.#client.fetchGmailEmails({
          sessionId,
          query: text(query.q),
          maxResults,
          pageToken: text(query.pageToken) || undefined
        });
        return {
          messages: (result?.messages || [])
            .slice(0, maxResults)
            .map((message) => normalizeMessage(message, { includeBody: false }))
            .filter((message) => message.id),
          nextPageToken: text(result?.nextPageToken) || undefined,
          resultSizeEstimate: result?.resultSizeEstimate
        };
      }

      const match = path.match(/^\/messages\/([^/]+)$/);
      if (match) {
        const includeBody = query.format === 'full';
        if (!includeBody && query.format !== undefined && query.format !== 'metadata') {
          throw new EmailProviderError('invalid_request', { traceRef });
        }
        const raw = await this.#client.fetchGmailMessage({
          sessionId,
          messageId: decodeURIComponent(match[1]),
          includeBody
        });
        return normalizeMessage(raw, { includeBody });
      }

      throw new EmailProviderError('not_supported', { traceRef });
    } catch (error) {
      throw providerError(error, traceRef);
    }
  }
}

export const COMPOSIO_GMAIL_MAX_PAGE = MAX_COMPOSIO_PAGE;
