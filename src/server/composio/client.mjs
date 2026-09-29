const DEFAULT_API_BASE_URL = 'https://backend.composio.dev';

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

  return {
    async createSession({ userId }) {
      return request('/api/v3.1/tool_router/session', {
        method: 'POST',
        body: {
          user_id: requireValue(userId, 'COMPOSIO_USER_ID'),
          toolkits: { enabled: ['gmail'] },
          tools: { gmail: { enabled: ['GMAIL_GET_PROFILE'] } },
          manage_connections: {
            enabled: true,
            enable_wait_for_connections: false,
            enable_connection_removal: true
          },
          workbench: { enable: false, proxy_execution_enabled: false }
        }
      });
    },

    async createGmailLink({ sessionId, alias = 'life-agent-pilot', callbackUrl } = {}) {
      const body = { toolkit: 'gmail', alias };
      if (callbackUrl) body.callback_url = callbackUrl;
      return request(`/api/v3.1/tool_router/session/${encodeURIComponent(requireValue(sessionId, 'COMPOSIO_SESSION_ID'))}/link`, {
        method: 'POST',
        body
      });
    },

    async executeGmailProfile({ sessionId } = {}) {
      return request(`/api/v3.1/tool_router/session/${encodeURIComponent(requireValue(sessionId, 'COMPOSIO_SESSION_ID'))}/execute`, {
        method: 'POST',
        body: {
          tool_slug: 'GMAIL_GET_PROFILE',
          arguments: { user_id: 'me' }
        }
      });
    }
  };
}
