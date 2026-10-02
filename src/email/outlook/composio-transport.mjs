import { EmailProviderError } from '../contracts.mjs';
import { ComposioGatewayError } from '../../server/composio/client.mjs';

const MAX_OUTLOOK_PAGE = 20;
const NEXT_LINK_ORIGIN = 'https://composio.local';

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

function bounded(value, max = MAX_OUTLOOK_PAGE) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > max) {
    throw new EmailProviderError('invalid_request');
  }
  return number;
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function stripMarkup(value) {
  return text(value)
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeMessage(raw, { includeBody = false } = {}) {
  if (!raw || typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new EmailProviderError('unknown');
  }
  const output = {
    id: raw.id,
    conversationId: text(raw.conversationId) || raw.id,
    subject: text(raw.subject),
    sender: raw.sender || raw.from || null,
    from: raw.from || raw.sender || null,
    toRecipients: Array.isArray(raw.toRecipients) ? raw.toRecipients : [],
    ccRecipients: Array.isArray(raw.ccRecipients) ? raw.ccRecipients : [],
    bccRecipients: Array.isArray(raw.bccRecipients) ? raw.bccRecipients : [],
    receivedDateTime: text(raw.receivedDateTime) || text(raw.sentDateTime) || new Date(0).toISOString(),
    sentDateTime: text(raw.sentDateTime) || null,
    parentFolderId: text(raw.parentFolderId) || 'unknown',
    isRead: Boolean(raw.isRead),
    isDraft: Boolean(raw.isDraft),
    hasAttachments: Boolean(raw.hasAttachments),
    internetMessageId: text(raw.internetMessageId) || null,
    bodyPreview: text(raw.bodyPreview)
  };

  if (includeBody) {
    const content = stripMarkup(raw?.body?.content);
    output.body = {
      contentType: 'text',
      content: content || text(raw.bodyPreview)
    };
  }

  return output;
}

function nextLink(kind, pageToken) {
  if (typeof pageToken !== 'string' || !pageToken) return null;
  const url = new URL(`/outlook/${kind}`, NEXT_LINK_ORIGIN);
  url.searchParams.set('page_token', pageToken);
  return url.toString();
}

function parseNextLink(path) {
  if (typeof path !== 'string' || !path.startsWith(NEXT_LINK_ORIGIN)) return null;
  let url;
  try { url = new URL(path); } catch { throw new EmailProviderError('invalid_request'); }
  if (url.origin !== NEXT_LINK_ORIGIN) throw new EmailProviderError('invalid_request');
  const kind = url.pathname.split('/').filter(Boolean).at(-1);
  const pageToken = url.searchParams.get('page_token');
  if (!pageToken) throw new EmailProviderError('invalid_request');
  return { kind, pageToken };
}

function extractConversationId(filter) {
  if (typeof filter !== 'string') return null;
  const match = filter.match(/conversationId\s+eq\s+'((?:''|[^'])+)'/i);
  if (!match) return null;
  return match[1].replace(/''/g, "'");
}

function unquoteSearch(value) {
  const raw = text(value).trim();
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return raw.slice(1, -1).replace(/\"/g, '"');
  }
  return raw;
}

export class ComposioOutlookTransport {
  #client;
  #getSessionId;

  constructor({ client, sessionId, sessionProvider } = {}) {
    if (!client
      || typeof client.executeOutlookProfile !== 'function'
      || typeof client.listOutlookMessages !== 'function'
      || typeof client.listOutlookFolders !== 'function'
      || typeof client.fetchOutlookMessage !== 'function') {
      throw new TypeError('Composio Outlook client is required');
    }
    if (typeof sessionProvider === 'function') this.#getSessionId = sessionProvider;
    else if (typeof sessionId === 'string' && sessionId.length > 0) this.#getSessionId = async () => sessionId;
    else throw new TypeError('Composio Outlook session is required');
    this.#client = client;
  }

  async #session() {
    try {
      const sessionId = await this.#getSessionId();
      if (typeof sessionId !== 'string' || !sessionId) throw new Error('missing session');
      return sessionId;
    } catch {
      throw new EmailProviderError('unauthorized');
    }
  }

  async profile({ traceRef = null } = {}) {
    try {
      return await this.#client.executeOutlookProfile({ sessionId: await this.#session() });
    } catch (error) {
      throw providerError(error, traceRef);
    }
  }

  async sendApprovedDraft({ content, providerThreadId, assertApproval } = {}) {
    let failureStage = 'reply_session';
    try {
      if (typeof assertApproval !== 'function') throw new EmailProviderError('forbidden');
      const sessionId = await this.#session();
      assertApproval();
      failureStage = 'create_reply';
      const created = await this.#client.createOutlookReplyDraft({ sessionId, messageId: content.replyToMessageId });
      failureStage = 'validate_created_reply';
      if (typeof created?.id !== 'string' || !created.id || created.id === content.replyToMessageId || created.isDraft !== true || created.conversationId !== providerThreadId) throw new EmailProviderError('forbidden');
      const messageId = created.id;
      assertApproval();
      failureStage = 'update_reply';
      await this.#client.updateOutlookReplyDraft({ sessionId, messageId, content });
      failureStage = 'readback_reply';
      const actual = await this.#client.fetchOutlookReplyDraft({ sessionId, messageId });
      failureStage = 'validate_reply';
      const people = (items) => (Array.isArray(items) ? items : []).map((item) => ({ name: item.emailAddress?.name || '', address: item.emailAddress?.address || '' }));
      const actualRecipients = { to: people(actual?.toRecipients), cc: people(actual?.ccRecipients), bcc: people(actual?.bccRecipients) };
      if (actual?.id !== messageId || actual.isDraft !== true || actual.conversationId !== providerThreadId
        || actual.subject !== content.subject || String(actual.body?.contentType).toLowerCase() !== 'text'
        || actual.body?.content !== content.body || actual.hasAttachments !== false
        || !['toRecipients', 'ccRecipients', 'bccRecipients'].every((key) => Array.isArray(actual[key]))
        || JSON.stringify(actualRecipients) !== JSON.stringify(content.recipients)) throw new EmailProviderError('forbidden');
      assertApproval();
      failureStage = 'send_reply';
      await this.#client.sendOutlookDraft({ sessionId, messageId });
      // Graph accepts a draft submission without returning the final Sent Items ID.
      return { providerMessageId: null, providerThreadId: null, submissionId: messageId };
    } catch (error) {
      const safeError = providerError(error);
      safeError.failureStage = failureStage;
      throw safeError;
    }
  }

  async request({ path, query = {}, traceRef = null } = {}) {
    let sessionId;
    try {
      sessionId = await this.#session();
    } catch (error) {
      throw providerError(error, traceRef);
    }

    try {
      const continuation = parseNextLink(path);

      if (path === '/mailFolders' || continuation?.kind === 'folders') {
        const top = bounded(query.$top ?? 20, 50);
        const result = await this.#client.listOutlookFolders({
          sessionId,
          top,
          pageToken: continuation?.pageToken
        });
        return {
          value: (result?.value || []).map((folder) => ({
            id: text(folder?.id),
            displayName: text(folder?.displayName),
            unreadItemCount: Number.isSafeInteger(folder?.unreadItemCount) ? folder.unreadItemCount : 0,
            totalItemCount: Number.isSafeInteger(folder?.totalItemCount) ? folder.totalItemCount : 0,
            isHidden: Boolean(folder?.isHidden)
          })).filter((folder) => folder.id),
          '@odata.nextLink': nextLink('folders', result?.next_page_token)
        };
      }

      if (path === '/messages' || continuation?.kind === 'messages') {
        const conversationId = extractConversationId(query.$filter);
        const requestedTop = Number(query.$top ?? 10);
        let top;
        if (conversationId) {
          if (!Number.isSafeInteger(requestedTop) || requestedTop < 1) {
            throw new EmailProviderError('invalid_request');
          }
          top = Math.min(requestedTop, MAX_OUTLOOK_PAGE);
        } else {
          top = bounded(requestedTop);
        }
        const result = await this.#client.listOutlookMessages({
          sessionId,
          top,
          search: unquoteSearch(query.$search),
          pageToken: continuation?.pageToken,
          conversationId,
          folder: 'allfolders'
        });
        return {
          value: (result?.value || []).slice(0, top).map((message) => normalizeMessage(message, { includeBody: false })),
          '@odata.nextLink': nextLink('messages', result?.next_page_token)
        };
      }

      const match = typeof path === 'string' ? path.match(/^\/messages\/([^/]+)$/) : null;
      if (match) {
        const includeBody = String(query.$select || '').includes('body');
        const raw = await this.#client.fetchOutlookMessage({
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

export const COMPOSIO_OUTLOOK_MAX_PAGE = MAX_OUTLOOK_PAGE;
