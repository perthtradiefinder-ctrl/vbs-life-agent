import { EmailProviderError } from '../email/contracts.mjs';
import {
  ComposioGmailTransport,
  GmailApiTransport,
  GmailEmailProvider,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE,
  refreshGmailAccessToken
} from '../email/gmail/index.mjs';
import {
  ComposioOutlookTransport,
  OutlookEmailProvider,
  GRAPH_MAIL_READ_SCOPE
} from '../email/outlook/index.mjs';
import { MailIntelligence } from '../intelligence/index.mjs';
import { ApprovalError } from '../approval/service.mjs';

const ACCOUNT_ID = 'account_gmail_pilot';
const OUTLOOK_ACCOUNT_ID = 'account_outlook_pilot';

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });
}

function safeError(error, providerName = 'gmail') {
  if (error instanceof ApprovalError) {
    const status = [
      'content_changed',
      'explicit_approval_required',
      'approval_not_reviewable',
      'draft_not_editable',
      'draft_not_reviewable'
    ].includes(error.code) ? 409
      : ['draft_not_found', 'approval_not_found'].includes(error.code) ? 404
      : error.code === 'approval_expired' ? 410
      : 400;
    return json({ error: error.code }, status);
  }
  if (error instanceof EmailProviderError) {
    const prefix = providerName === 'outlook' ? 'outlook' : 'gmail';
    if (error.category === 'unauthorized') return json({ error: `${prefix}_authorization_required` }, 401);
    if (error.category === 'forbidden') return json({ error: `${prefix}_read_scope_required` }, 403);
    if (error.category === 'rate_limited') return json({ error: `${prefix}_rate_limited` }, 429);
    if (error.category === 'not_found') return json({ error: 'mail_not_found' }, 404);
    if (error.category === 'invalid_request') return json({ error: 'invalid_request' }, 400);
    if (error.category === 'not_supported') return json({ error: 'mail_operation_not_supported' }, 400);
    return json({ error: `${prefix}_temporarily_unavailable` }, error.retryable ? 503 : 500);
  }
  return json({ error: 'pilot_api_error' }, 500);
}

function credentialMode(env) {
  const hasRefresh = Boolean(env.GMAIL_REFRESH_TOKEN && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  if (hasRefresh) return 'refresh_token';
  if (env.GMAIL_LIVE_ACCESS_TOKEN) return 'access_token';
  return null;
}

export function createPilotProvider({
  env,
  fetchImpl = globalThis.fetch,
  composioClient = null,
  composioSessionId = null,
  composioSessionProvider = null,
  approvalAuthority = null
} = {}) {
  if (composioClient && (composioSessionId || composioSessionProvider)) {
    return new GmailEmailProvider({
      accountId: ACCOUNT_ID,
      displayLabel: env?.GMAIL_TEST_ACCOUNT_LABEL || 'Connected Gmail account',
      scopes: approvalAuthority ? [GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE] : [GMAIL_READONLY_SCOPE],
      approvalAuthority,
      transport: new ComposioGmailTransport({
        client: composioClient,
        sessionId: composioSessionId,
        sessionProvider: composioSessionProvider
      })
    });
  }

  const mode = credentialMode(env || {});
  if (!mode) return null;

  const accessTokenProvider = mode === 'refresh_token'
    ? async () => {
        const refreshed = await refreshGmailAccessToken({
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
          refreshToken: env.GMAIL_REFRESH_TOKEN,
          fetchImpl
        });
        return refreshed.accessToken;
      }
    : async () => env.GMAIL_LIVE_ACCESS_TOKEN;

  return new GmailEmailProvider({
    accountId: ACCOUNT_ID,
    displayLabel: env.GMAIL_TEST_ACCOUNT_LABEL || 'Connected Gmail account',
    scopes: [GMAIL_READONLY_SCOPE],
    transport: new GmailApiTransport({ accessTokenProvider, fetchImpl })
  });
}

export function createPilotOutlookProvider({
  composioClient = null,
  composioSessionId = null,
  composioSessionProvider = null,
  displayLabel = 'Connected Outlook account',
  approvalAuthority = null,
  providerAccountId = 'me'
} = {}) {
  if (!composioClient || (!composioSessionId && !composioSessionProvider)) return null;
  return new OutlookEmailProvider({
    accountId: OUTLOOK_ACCOUNT_ID,
    displayLabel,
    providerAccountId,
    approvalAuthority,
    scopes: [GRAPH_MAIL_READ_SCOPE],
    transport: new ComposioOutlookTransport({
      client: composioClient,
      sessionId: composioSessionId,
      sessionProvider: composioSessionProvider
    })
  });
}

function normalizeMailItem(message, { includeProviderLocator = false } = {}) {
  return {
    id: message.id,
    ...(includeProviderLocator && message.providerMessageId ? { explainId: message.providerMessageId } : {}),
    sender: { name: message.sender?.name || '', address: message.sender?.address || '' },
    subject: message.subject || '(no subject)',
    timestamp: message.timestamp,
    readState: message.readState,
    threadId: message.threadId
  };
}

function requireQuestion(value) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 500) {
    throw new EmailProviderError('invalid_request');
  }
  return value.trim();
}


async function readAuthenticatedSession(request, authenticate) {
  if (typeof authenticate !== 'function') return null;
  try {
    const session = await authenticate(request);
    return session && typeof session.userId === 'string' && session.userId.length > 0 ? session : null;
  } catch {
    return null;
  }
}

export async function handlePilotRequest(request, {
  env = {},
  fetchImpl = globalThis.fetch,
  provider: injectedProvider = null,
  getProvider = null,
  providerMode = null,
  accountId = ACCOUNT_ID,
  authenticate = null,
  oauth = null,
  connectionFlow = null,
  replyWorkflow = null,
  outlookReplyWorkflow = null,
  outlookProvider = null,
  outlookConnectionFlow = null,
  outlookProviderMode = 'composio_session',
  outlookAccountId = OUTLOOK_ACCOUNT_ID,
  outlookDoctor = null
} = {}) {
  let route = '';
  let errorProvider = 'gmail';
  try {
    const url = new URL(request.url);
    route = url.pathname.replace(/^\/api\/pilot\/?/, '');
    if (route.startsWith('outlook/')) errorProvider = 'outlook';

    if (route === 'outlook/connect/start' && request.method === 'GET') {
      if (!outlookConnectionFlow || typeof outlookConnectionFlow.start !== 'function') return json({ error: 'outlook_connection_unavailable' }, 503);
      return outlookConnectionFlow.start(request);
    }
    if (route === 'outlook/connect/callback' && request.method === 'GET') {
      if (!outlookConnectionFlow || typeof outlookConnectionFlow.callback !== 'function') return json({ error: 'outlook_connection_unavailable' }, 503);
      return outlookConnectionFlow.callback(request);
    }

    if ((route === 'connect/start' || route === 'oauth/start') && request.method === 'GET') {
      if (connectionFlow && typeof connectionFlow.start === 'function') return connectionFlow.start(request);
      if (oauth && typeof oauth.start === 'function') return oauth.start(request);
      return json({ error: 'connection_unavailable' }, 503);
    }
    if (route === 'connect/callback' && request.method === 'GET') {
      if (!connectionFlow || typeof connectionFlow.callback !== 'function') return json({ error: 'connection_unavailable' }, 503);
      return connectionFlow.callback(request);
    }
    if (route === 'oauth/callback' && request.method === 'GET') {
      if (!oauth || typeof oauth.callback !== 'function') return json({ error: 'oauth_unavailable' }, 503);
      return oauth.callback(request);
    }

    const session = await readAuthenticatedSession(request, authenticate);
    if (!session) return json({ error: 'authentication_required' }, 401);

    if ((route === 'connect/disconnect' || route === 'oauth/disconnect') && request.method === 'POST') {
      if (connectionFlow && typeof connectionFlow.disconnect === 'function') return connectionFlow.disconnect(request, session);
      if (oauth && typeof oauth.disconnect === 'function') return oauth.disconnect(request, session);
      return json({ error: 'connection_unavailable' }, 503);
    }

    if (route === 'outlook/doctor' && request.method === 'GET') {
      if (typeof outlookDoctor !== 'function') return json({ error: 'outlook_doctor_unavailable' }, 503);
      const messageId = url.searchParams.get('messageId');
      if (!messageId || messageId.length > 2048) throw new EmailProviderError('invalid_request');
      return json(await outlookDoctor({ messageId, actorId: session.userId }));
    }

    if (route === 'outlook/status' && request.method === 'GET') {
      if (!outlookProvider) {
        return json({
          provider: 'outlook',
          status: 'setup_required',
          credentialMode: null,
          message: 'Outlook is not connected to this Life Agent yet.'
        });
      }
      await outlookProvider.health();
      return json({
        provider: 'outlook',
        status: 'connected',
        credentialMode: outlookProviderMode,
        message: 'Outlook read access is available through the secure server.'
      });
    }

    if (route.startsWith('outlook/') && !outlookProvider) {
      return json({
        error: 'outlook_setup_required',
        message: 'Connect Outlook from the Account Centre first.'
      }, 503);
    }

    if (route === 'outlook/mail' && request.method === 'GET') {
      const result = await outlookProvider.search({ accountId: outlookAccountId, query: '', limit: 10 });
      return json({
        provider: 'outlook',
        items: result.items.slice(0, 10).map((message) => normalizeMailItem(message, { includeProviderLocator: true })),
        nextCursor: result.nextCursor || null
      });
    }

    if (route === 'outlook/important' && request.method === 'GET') {
      const intelligence = new MailIntelligence({ provider: outlookProvider });
      const items = await intelligence.importantMail({ accountId: outlookAccountId, limit: 8 });
      return json({
        provider: 'outlook',
        items: items.slice(0, 8).map((item) => ({
          summary: item.summary,
          classification: item.classification,
          actions: item.actions,
          dates: item.dates,
          amounts: item.amounts,
          suspiciousIndicators: item.suspiciousIndicators,
          suspiciousVerdict: item.suspiciousVerdict,
          importance: item.importance,
          evidence: {
            ...item.evidence,
            explainId: item.evidence.providerMessageId || item.evidence.messageId
          }
        }))
      });
    }

    if (route === 'outlook/ask' && request.method === 'POST') {
      const raw = await request.text();
      if (raw.length > 2000) throw new EmailProviderError('invalid_request');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw new EmailProviderError('invalid_request'); }
      const question = requireQuestion(body.question);
      const intelligence = new MailIntelligence({ provider: outlookProvider });
      const answer = await intelligence.answer({
        accountId: outlookAccountId,
        question,
        limit: 5
      });
      return json({
        ...answer,
        evidence: (answer.evidence || []).map((item) => ({
          ...item,
          explainId: item.providerMessageId || item.messageId
        }))
      });
    }

    if (route === 'outlook/explain' && request.method === 'GET') {
      const messageId = url.searchParams.get('messageId');
      if (!messageId || messageId.length > 240) throw new EmailProviderError('invalid_request');
      const intelligence = new MailIntelligence({ provider: outlookProvider });
      return json(await intelligence.explainMessage({ accountId: outlookAccountId, messageId }));
    }

    const isOutlookReply = route.startsWith('outlook/reply/');
    if (isOutlookReply) {
      route = route.slice('outlook/'.length);
      replyWorkflow = outlookReplyWorkflow;
    }
    const provider = isOutlookReply ? outlookProvider : injectedProvider || (typeof getProvider === 'function'
      ? await getProvider({ env, fetchImpl, session })
      : createPilotProvider({ env, fetchImpl }));

    if (route === 'status' && request.method === 'GET') {
      if (!provider) {
        return json({
          provider: 'gmail',
          status: 'setup_required',
          credentialMode: null,
          message: 'Server-side Gmail read credentials are not configured.'
        });
      }
      await provider.health();
      return json({
        provider: 'gmail',
        status: 'connected',
        credentialMode: providerMode || (injectedProvider ? 'test' : (typeof getProvider === 'function' ? 'sealed_refresh_token' : credentialMode(env))),
        message: 'Gmail read access is available through the secure server.'
      });
    }

    if (!provider) {
      return json({
        error: 'gmail_setup_required',
        message: 'Server-side Gmail read credentials are not configured.'
      }, 503);
    }

    if (route === 'mail' && request.method === 'GET') {
      const result = await provider.search({ accountId, query: '', limit: 10 });
      return json({ items: result.items.slice(0, 10).map(normalizeMailItem), nextCursor: result.nextCursor || null });
    }

    if (route === 'important' && request.method === 'GET') {
      const intelligence = new MailIntelligence({ provider });
      const items = await intelligence.importantMail({ accountId, limit: 8 });
      return json({
        items: items.slice(0, 8).map((item) => ({
          summary: item.summary,
          classification: item.classification,
          actions: item.actions,
          dates: item.dates,
          amounts: item.amounts,
          suspiciousIndicators: item.suspiciousIndicators,
          suspiciousVerdict: item.suspiciousVerdict,
          importance: item.importance,
          evidence: item.evidence
        }))
      });
    }

    if (route === 'ask' && request.method === 'POST') {
      const raw = await request.text();
      if (raw.length > 2000) throw new EmailProviderError('invalid_request');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw new EmailProviderError('invalid_request'); }
      const question = requireQuestion(body.question);
      const intelligence = new MailIntelligence({ provider });
      return json(await intelligence.answer({
        accountId,
        question,
        limit: 5
      }));
    }

    if (route === 'explain' && request.method === 'GET') {
      const messageId = url.searchParams.get('messageId');
      if (!messageId || messageId.length > 180) throw new EmailProviderError('invalid_request');
      const intelligence = new MailIntelligence({ provider });
      return json(await intelligence.explainMessage({ accountId, messageId }));
    }

    if (route === 'reply/history' && request.method === 'GET') {
      if (!replyWorkflow) return json({ error: 'reply_workflow_unavailable' }, 503);
      const requested = url.searchParams.get('limit');
      const limit = requested === null ? 20 : Number(requested);
      return json({ items: await replyWorkflow.listSentHistory({ limit }) });
    }

    if (route === 'reply/audit' && request.method === 'GET') {
      if (!replyWorkflow) return json({ error: 'reply_workflow_unavailable' }, 503);
      const requested = url.searchParams.get('limit');
      const limit = requested === null ? 50 : Number(requested);
      const draftId = url.searchParams.get('draftId');
      const approvalId = url.searchParams.get('approvalId');
      return json({
        items: await replyWorkflow.listAudit({
          limit,
          draftId: draftId || null,
          approvalId: approvalId || null
        })
      });
    }

    if (route === 'reply/prepare' && request.method === 'POST') {
      if (!replyWorkflow) return json({ error: 'reply_workflow_unavailable' }, 503);
      const raw = await request.text();
      if (raw.length > 2000) throw new EmailProviderError('invalid_request');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw new EmailProviderError('invalid_request'); }
      return json({ draft: await replyWorkflow.prepare({ messageId: body.messageId, actorId: session.userId }) });
    }

    if (route === 'reply/edit' && request.method === 'POST') {
      if (!replyWorkflow) return json({ error: 'reply_workflow_unavailable' }, 503);
      const raw = await request.text();
      if (raw.length > 120000) throw new EmailProviderError('invalid_request');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw new EmailProviderError('invalid_request'); }
      return json({ draft: await replyWorkflow.edit({ draftId: body.draftId, body: body.body, actorId: session.userId }) });
    }

    if (route === 'reply/review' && request.method === 'POST') {
      if (!replyWorkflow) return json({ error: 'reply_workflow_unavailable' }, 503);
      const raw = await request.text();
      if (raw.length > 2000) throw new EmailProviderError('invalid_request');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw new EmailProviderError('invalid_request'); }
      return json(await replyWorkflow.requestReview({ draftId: body.draftId, actorId: session.userId }));
    }

    if (route === 'reply/approve' && request.method === 'POST') {
      if (!replyWorkflow) return json({ error: 'reply_workflow_unavailable' }, 503);
      const raw = await request.text();
      if (raw.length > 3000) throw new EmailProviderError('invalid_request');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw new EmailProviderError('invalid_request'); }
      return json(await replyWorkflow.approve({ approvalId: body.approvalId, contentHash: body.contentHash, actorId: session.userId }));
    }

    if (route === 'reply/send' && request.method === 'POST') {
      if (!replyWorkflow) return json({ error: 'reply_workflow_unavailable' }, 503);
      const raw = await request.text();
      if (raw.length > 2000) throw new EmailProviderError('invalid_request');
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw new EmailProviderError('invalid_request'); }
      return json({ approval: await replyWorkflow.send({ approvalId: body.approvalId, actorId: session.userId }) });
    }

    return json({ error: 'not_found' }, 404);
  } catch (error) {
    return safeError(error, errorProvider);
  }
}
