const DEFAULT_API_BASE_URL = 'https://backend.composio.dev';

const GMAIL_TOOL_ALLOWLIST = Object.freeze([
  'GMAIL_GET_PROFILE',
  'GMAIL_FETCH_EMAILS',
  'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
  'GMAIL_CREATE_EMAIL_DRAFT',
  'GMAIL_SEND_DRAFT'
]);

const OUTLOOK_TOOL_ALLOWLIST = Object.freeze([
  'OUTLOOK_GET_PROFILE',
  'OUTLOOK_LIST_MESSAGES',
  'OUTLOOK_GET_MESSAGE',
  'OUTLOOK_LIST_MAIL_FOLDERS',
  'OUTLOOK_CREATE_DRAFT_REPLY',
  'OUTLOOK_UPDATE_EMAIL',
  'OUTLOOK_SEND_DRAFT'
]);

const COMPOSIO_TOOL_ALLOWLIST = Object.freeze([
  ...GMAIL_TOOL_ALLOWLIST,
  ...OUTLOOK_TOOL_ALLOWLIST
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
    if (!COMPOSIO_TOOL_ALLOWLIST.includes(toolSlug)) {
      throw new ComposioGatewayError('Composio tool is not allowlisted', { status: 403, code: 'tool_not_allowed' });
    }
    const payload = await request(
      `/api/v3.1/tool_router/session/${encodeURIComponent(requireValue(sessionId, 'COMPOSIO_SESSION_ID'))}/execute`,
      {
        method: 'POST',
        body: { tool_slug: toolSlug, arguments: toolArguments }
      }
    );
    const wrappers = [payload, payload?.data, payload?.data?.data, payload?.response, payload?.response?.data, payload?.data?.response, payload?.data?.response?.data, payload?.results?.[0]?.response, payload?.data?.results?.[0]?.response];
    if (wrappers.some((value) => value?.successful === false || value?.successfull === false
      || (value?.error !== undefined && value.error !== null && value.error !== ''))) {
      throw new ComposioGatewayError('Composio tool execution failed', { status: 502, code: 'tool_execution_failed' });
    }
    if (['OUTLOOK_CREATE_DRAFT_REPLY', 'OUTLOOK_UPDATE_EMAIL', 'OUTLOOK_SEND_DRAFT'].includes(toolSlug)
      && !wrappers.some((value) => (value?.successful === true || value?.successfull === true || value?.error === null)
        && value.data && typeof value.data === 'object' && !Array.isArray(value.data))) {
      throw new ComposioGatewayError('Outlook write success was not confirmed', { status: 502, code: 'write_result_unconfirmed' });
    }
    // Successful tool responses can contain a second data envelope.
    const data = unwrapToolData(payload);
    return (data?.successful === true || data?.successfull === true) && data?.data ? data.data : data;
  }

  return {
    async createSession({ userId }) {
      return request('/api/v3.1/tool_router/session', {
        method: 'POST',
        body: {
          user_id: requireValue(userId, 'COMPOSIO_USER_ID'),
          toolkits: { enable: ['gmail', 'outlook'] },
          tools: {
            gmail: { enable: GMAIL_TOOL_ALLOWLIST },
            outlook: { enable: OUTLOOK_TOOL_ALLOWLIST }
          },
          manage_connections: {
            enable: true,
            enable_wait_for_connections: false,
            enable_connection_removal: true
          },
          // Keep remote workbench/code execution disabled, but permit the server-only
          // fixed Outlook draft readback proxy required by COMPOSIO-05B.
          workbench: { enable: false, enable_proxy_execution: true }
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

    async createOutlookLink({ sessionId, alias, callbackUrl } = {}) {
      const body = { toolkit: 'outlook' };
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

    async executeOutlookProfile({ sessionId } = {}) {
      return executeTool({
        sessionId,
        toolSlug: 'OUTLOOK_GET_PROFILE',
        arguments: {
          user_id: 'me',
          select: ['id', 'displayName', 'mail', 'userPrincipalName']
        }
      });
    },

    async listOutlookMessages({
      sessionId,
      top = 10,
      search = '',
      pageToken,
      conversationId,
      folder = 'allfolders'
    } = {}) {
      if (!Number.isSafeInteger(top) || top < 1 || top > 20) {
        throw new ComposioGatewayError('Outlook page size is outside the bounded range', { status: 400, code: 'invalid_page_size' });
      }
      const args = {
        user_id: 'me',
        folder,
        top,
        response_detail: 'minimal',
        select: [
          'id',
          'subject',
          'from',
          'sender',
          'toRecipients',
          'ccRecipients',
          'bccRecipients',
          'receivedDateTime',
          'sentDateTime',
          'bodyPreview',
          'isRead',
          'isDraft',
          'hasAttachments',
          'conversationId',
          'parentFolderId',
          'internetMessageId'
        ]
      };
      if (typeof search === 'string' && search.trim()) {
        args.search = search.trim();
        delete args.orderby;
      } else {
        args.orderby = ['receivedDateTime desc'];
      }
      if (typeof pageToken === 'string' && pageToken) args.page_token = pageToken;
      if (typeof conversationId === 'string' && conversationId) args.conversation_id = conversationId;
      return executeTool({
        sessionId,
        toolSlug: 'OUTLOOK_LIST_MESSAGES',
        arguments: args
      });
    },

    async listOutlookFolders({ sessionId, top = 20, pageToken } = {}) {
      if (!Number.isSafeInteger(top) || top < 1 || top > 50) {
        throw new ComposioGatewayError('Outlook folder page size is outside the bounded range', { status: 400, code: 'invalid_page_size' });
      }
      const args = {
        user_id: 'me',
        top,
        include_hidden_folders: false,
        select: ['id', 'displayName', 'unreadItemCount', 'totalItemCount', 'isHidden']
      };
      if (typeof pageToken === 'string' && pageToken) args.page_token = pageToken;
      return executeTool({
        sessionId,
        toolSlug: 'OUTLOOK_LIST_MAIL_FOLDERS',
        arguments: args
      });
    },

    async fetchOutlookMessage({ sessionId, messageId, includeBody = false } = {}) {
      return executeTool({
        sessionId,
        toolSlug: 'OUTLOOK_GET_MESSAGE',
        arguments: {
          user_id: 'me',
          message_id: requireValue(messageId, 'OUTLOOK_MESSAGE_ID'),
          select: includeBody
            ? [
                'id',
                'subject',
                'from',
                'sender',
                'toRecipients',
                'ccRecipients',
                'bccRecipients',
                'receivedDateTime',
                'sentDateTime',
                'body',
                'bodyPreview',
                'isRead',
                'isDraft',
                'hasAttachments',
                'conversationId',
                'parentFolderId',
                'internetMessageId'
              ]
            : [
                'id',
                'subject',
                'from',
                'sender',
                'toRecipients',
                'ccRecipients',
                'bccRecipients',
                'receivedDateTime',
                'sentDateTime',
                'bodyPreview',
                'isRead',
                'isDraft',
                'hasAttachments',
                'conversationId',
                'parentFolderId',
                'internetMessageId'
              ]
        }
      });
    },

    async createOutlookReplyDraft({ sessionId, messageId } = {}) {
      return executeTool({ sessionId, toolSlug: 'OUTLOOK_CREATE_DRAFT_REPLY', arguments: { user_id: 'me', message_id: requireValue(messageId, 'OUTLOOK_MESSAGE_ID') } });
    },

    // Fixed, read-only request for exact approval readback. No caller-selected URL,
    // method, fields or headers and no browser/model route to a generic proxy.
    async probeOutlookProxyRead({ sessionId, messageId } = {}) {
      const id = requireValue(messageId, 'OUTLOOK_MESSAGE_ID');
      if (id.length > 2048) throw new ComposioGatewayError('Invalid Outlook message ID', { status: 400, code: 'invalid_message_id' });
      const result = await request(`/api/v3/tool_router/session/${encodeURIComponent(requireValue(sessionId, 'COMPOSIO_SESSION_ID'))}/proxy_execute`, {
        method: 'POST',
        body: {
          toolkit_slug: 'outlook',
          endpoint: `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}`,
          method: 'GET',
          parameters: [
            { name: '$select', value: 'id,isDraft,conversationId', type: 'query' }
          ]
        }
      });
      if (result?.status !== 200 || (result.error !== undefined && result.error !== null)
        || !result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
        throw new ComposioGatewayError('Outlook proxy probe unavailable', { status: 502, code: 'proxy_probe_unconfirmed' });
      }
      return result.data;
    },

    async fetchOutlookReplyDraft({ sessionId, messageId } = {}) {
      const id = requireValue(messageId, 'OUTLOOK_DRAFT_ID');
      // Microsoft Graph message identifiers are opaque and must not be assigned a format-specific
      // length assumption. Keep a defensive transport bound while allowing long provider IDs.
      if (id.length > 2048) throw new ComposioGatewayError('Invalid Outlook draft ID', { status: 400, code: 'invalid_draft_id' });
      const result = await request(`/api/v3/tool_router/session/${encodeURIComponent(requireValue(sessionId, 'COMPOSIO_SESSION_ID'))}/proxy_execute`, {
        method: 'POST',
        body: {
          toolkit_slug: 'outlook',
          endpoint: `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}`,
          method: 'GET',
          parameters: [
            { name: 'Prefer', value: 'outlook.body-content-type="text"', type: 'header' },
            { name: '$select', value: 'id,isDraft,conversationId,subject,body,toRecipients,ccRecipients,bccRecipients,hasAttachments', type: 'query' }
          ]
        }
      });
      if (result?.status !== 200 || (result.error !== undefined && result.error !== null)
        || !result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
        throw new ComposioGatewayError('Outlook draft readback unavailable', { status: 502, code: 'draft_readback_unconfirmed' });
      }
      return result.data;
    },

    async updateOutlookReplyDraft({ sessionId, messageId, content } = {}) {
      return executeTool({ sessionId, toolSlug: 'OUTLOOK_UPDATE_EMAIL', arguments: {
        user_id: 'me', message_id: requireValue(messageId, 'OUTLOOK_DRAFT_ID'),
        subject: content.subject, body: { contentType: 'Text', content: content.body },
        to_recipients: content.recipients.to, cc_recipients: content.recipients.cc, bcc_recipients: content.recipients.bcc
      } });
    },

    async sendOutlookDraft({ sessionId, messageId } = {}) {
      return executeTool({ sessionId, toolSlug: 'OUTLOOK_SEND_DRAFT', arguments: { user_id: 'me', message_id: requireValue(messageId, 'OUTLOOK_DRAFT_ID') } });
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

export { GMAIL_TOOL_ALLOWLIST, OUTLOOK_TOOL_ALLOWLIST, COMPOSIO_TOOL_ALLOWLIST };
