const DEFAULT_API_BASE_URL = 'https://backend.composio.dev';

const GMAIL_TOOL_ALLOWLIST = Object.freeze([
  'GMAIL_GET_PROFILE',
  'GMAIL_FETCH_EMAILS',
  'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
  'GMAIL_CREATE_EMAIL_DRAFT',
  'GMAIL_SEND_DRAFT'
]);

function requireValue(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${name} is required`);
  }
  return value.trim();
}

function safeJson(text) {
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { raw: text.slice(0, 500) }; }
}

function unwrapToolData(payload) {
  const candidates = [
    payload?.data,
    payload?.response?.data,
    payload?.data?.response?.data,
    payload?.results?.[0]?.response?.data,
    payload?.data?.results?.[0]?.response?.data
  ];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object') return candidate;
  }
  return payload && typeof payload === 'object' ? payload : {};
}

export class ComposioGatewayError extends Error {
  constructor(message, { status = 500, code = 'composio_error' } = {}) {
    super(message);
    this.name = 'ComposioGatewayError';
    this.status = status;
    this.code = code;
  }
}

export function createComposioClient({
  apiKey,
  baseUrl = DEFAULT_API_BASE_URL,
  fetchImpl = globalThis.fetch
} = {}) {
  const key = requireValue(apiKey, 'COMPOSIO_API_KEY');
  const origin = requireValue(baseUrl, 'COMPOSIO_API_BASE_URL').replace(/\/$/, '');
  if (typeof fetchImpl !== 'function') throw new Error('fetch implementation is required');

  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetchImpl(`${origin}${path}`, {
      method,
      headers: {
        'x-api-key': key,
        'content-type': 'application/json'
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const payload = safeJson(await response.text());
    if (!response.ok) {
      const remoteMessage = payload?.error?.message || payload?.message || payload?.error;
      throw new ComposioGatewayError(
        typeof remoteMessage === 'string' ? remoteMessage : `Composio request failed (${response.status})`,
        { status: response.status, code: payload?.error?.code || 'composio_request_failed' }
      );
    }
    return payload;
  }

  async function executeTool({ sessionId, toolSlug, arguments: toolArguments = {} }) {
    if (!GMAIL_TOOL_ALLOWLIST.includes(toolSlug)) {
      throw new ComposioGatewayError('Composio tool is not allowlisted', { status: 403, code: 'tool_not_allowed' });
    }
    const payload = await request(
      `/api/v3.1/tool_router/session/${encodeURIComponent(requireValue(sessionId, 'COMPOSIO_SESSION_ID'))}/execute`,
      {
        method: 'POST',
        body: { tool_slug: toolSlug, arguments: toolArguments }
      }
    );
    return unwrapToolData(payload);
  }

  return {
    async createSession({ userId }) {
      return request('/api/v3.1/tool_router/session', {
        method: 'POST',
        body: {
          user_id: requireValue(userId, 'COMPOSIO_USER_ID'),
          toolkits: { enable: ['gmail'] },
          tools: { gmail: { enable: GMAIL_TOOL_ALLOWLIST } },
          manage_connections: {
            enable: true,
            enable_wait_for_connections: false,
            enable_connection_removal: true
          },
          workbench: { enable: false, enable_proxy_execution: false }
        }
      });
    },

    async createGmailLink({ sessionId, alias, callbackUrl } = {}) {
      const body = { toolkit: 'gmail' };
      if (typeof alias === 'string' && alias.trim()) body.alias = alias.trim();
      if (callbackUrl) body.callback_url = callbackUrl;
      return request(`/api/v3.1/tool_router/session/${encodeURIComponent(requireValue(sessionId, 'COMPOSIO_SESSION_ID'))}/link`, {
        method: 'POST',
        body
      });
    },

    async executeGmailProfile({ sessionId } = {}) {
      return executeTool({
        sessionId,
        toolSlug: 'GMAIL_GET_PROFILE',
        arguments: { user_id: 'me' }
      });
    },

    async fetchGmailEmails({ sessionId, query = '', maxResults = 10, pageToken } = {}) {
      if (!Number.isSafeInteger(maxResults) || maxResults < 1 || maxResults > 20) {
        throw new ComposioGatewayError('Gmail page size is outside the bounded range', { status: 400, code: 'invalid_page_size' });
      }
      const args = {
        user_id: 'me',
        max_results: maxResults,
        verbose: false,
        ids_only: false,
        include_payload: false,
        include_spam_trash: false
      };
      if (typeof query === 'string' && query.trim()) args.query = query.trim();
      if (typeof pageToken === 'string' && pageToken) args.page_token = pageToken;
      return executeTool({ sessionId, toolSlug: 'GMAIL_FETCH_EMAILS', arguments: args });
    },

    async fetchGmailMessage({ sessionId, messageId, includeBody = false } = {}) {
      return executeTool({
        sessionId,
        toolSlug: 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
        arguments: {
          user_id: 'me',
          message_id: requireValue(messageId, 'GMAIL_MESSAGE_ID'),
          format: includeBody ? 'full' : 'metadata'
        }
      });
    },

    async createGmailDraft({ sessionId, recipientEmail, body, threadId } = {}) {
      const args = {
        user_id: 'me',
        recipient_email: requireValue(recipientEmail, 'GMAIL_RECIPIENT_EMAIL'),
        body: typeof body === 'string' ? body : '',
        is_html: false
      };
      if (typeof threadId === 'string' && threadId.trim()) args.thread_id = threadId.trim();
      const result = await executeTool({
        sessionId,
        toolSlug: 'GMAIL_CREATE_EMAIL_DRAFT',
        arguments: args
      });
      const draftId = result?.id || result?.draft_id;
      if (typeof draftId !== 'string' || !draftId) {
        throw new ComposioGatewayError('Gmail draft was not created', { status: 502, code: 'draft_create_failed' });
      }
      return {
        draftId,
        messageId: result?.message?.id || result?.message_id || null,
        threadId: result?.message?.threadId || result?.thread_id || threadId || null
      };
    },

    async sendGmailDraft({ sessionId, draftId } = {}) {
      const result = await executeTool({
        sessionId,
        toolSlug: 'GMAIL_SEND_DRAFT',
        arguments: {
          user_id: 'me',
          draft_id: requireValue(draftId, 'GMAIL_DRAFT_ID')
        }
      });
      const providerMessageId = result?.id || result?.message?.id || result?.message_id;
      if (typeof providerMessageId !== 'string' || !providerMessageId) {
        throw new ComposioGatewayError('Gmail draft send returned no message ID', { status: 502, code: 'draft_send_failed' });
      }
      return {
        providerMessageId,
        providerThreadId: result?.threadId || result?.message?.threadId || result?.thread_id || null
      };
    }
  };
}

export { GMAIL_TOOL_ALLOWLIST };
