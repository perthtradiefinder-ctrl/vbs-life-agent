import { createHash, timingSafeEqual } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { GmailOAuthFlow } from '../../src/server/gmail-oauth-flow.mjs';
import { createComposioClient } from '../../src/server/composio/client.mjs';
import { ComposioConnectFlow } from '../../src/server/composio-connect-flow.mjs';
import { ComposioOutlookConnectFlow } from '../../src/server/composio-outlook-connect-flow.mjs';
import { createPilotOutlookProvider, createPilotProvider, handlePilotRequest } from '../../src/server/pilot-runtime.mjs';
import { PilotReplyWorkflow } from '../../src/server/reply-workflow.mjs';
import { ApprovalAuthority } from '../../src/approval/authority.mjs';
import { AsyncCredentialVault } from '../../src/server/security/credential-vault.mjs';
import { loadServerSecurityConfig } from '../../src/server/security/config.mjs';
import { AsyncSessionStore } from '../../src/server/security/session-store.mjs';
import { runOutlookDoctor } from '../../src/server/outlook-doctor.mjs';

type Services = {
  oauth: GmailOAuthFlow | null;
  connectionFlow: ComposioConnectFlow | null;
  outlookConnectionFlow: ComposioOutlookConnectFlow | null;
  sessionStore: AsyncSessionStore;
  bootstrapRefreshToken: string;
  composioClient: ReturnType<typeof createComposioClient> | null;
  composioSessionProvider: (() => Promise<string>) | null;
  approvalAuthority: ApprovalAuthority;
};

let services: Services | null = null;
let configuredServicesKey = '';

function readEnv() {
  return {
    GOOGLE_CLIENT_ID: Netlify.env.get('GOOGLE_CLIENT_ID') || '',
    GOOGLE_CLIENT_SECRET: Netlify.env.get('GOOGLE_CLIENT_SECRET') || '',
    GMAIL_REFRESH_TOKEN: Netlify.env.get('GMAIL_REFRESH_TOKEN') || '',
    GMAIL_OAUTH_REDIRECT_URI: Netlify.env.get('GMAIL_OAUTH_REDIRECT_URI') || '',
    GMAIL_TEST_ACCOUNT_LABEL: Netlify.env.get('GMAIL_TEST_ACCOUNT_LABEL') || '',
    SESSION_SECRET: Netlify.env.get('SESSION_SECRET') || '',
    CREDENTIAL_ENCRYPTION_KEY: Netlify.env.get('CREDENTIAL_ENCRYPTION_KEY') || '',
    COMPOSIO_API_KEY: Netlify.env.get('COMPOSIO_API_KEY') || '',
    COMPOSIO_USER_ID: Netlify.env.get('COMPOSIO_USER_ID') || '',
    COMPOSIO_SESSION_ID: Netlify.env.get('COMPOSIO_SESSION_ID') || '',
    COMPOSIO_API_BASE_URL: Netlify.env.get('COMPOSIO_API_BASE_URL') || '',
    COMPOSIO_CONNECT_CALLBACK_URI: Netlify.env.get('COMPOSIO_CONNECT_CALLBACK_URI') || '',
    COMPOSIO_DIAGNOSTIC_KEY: Netlify.env.get('COMPOSIO_DIAGNOSTIC_KEY') || ''
  };
}

function blobJsonStore(name: string) {
  const store = getStore({ name, consistency: 'strong' });
  return {
    async put(key: string, value: unknown) { await store.setJSON(key, value); },
    async claim(key: string, value: unknown) {
      const result = await store.setJSON(key, value, { onlyIfNew: true });
      return result.modified === true && typeof result.etag === 'string' && result.etag.length > 0;
    },
    async get(key: string) { return store.get(key, { type: 'json' }); },
    async delete(key: string) { await store.delete(key); return true; }
  };
}

function getServices(env: ReturnType<typeof readEnv>) {
  const nextKey = [
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    env.GMAIL_OAUTH_REDIRECT_URI,
    env.SESSION_SECRET,
    env.CREDENTIAL_ENCRYPTION_KEY,
    env.COMPOSIO_API_KEY,
    env.COMPOSIO_USER_ID,
    env.COMPOSIO_SESSION_ID,
    env.COMPOSIO_API_BASE_URL,
    env.COMPOSIO_CONNECT_CALLBACK_URI
  ].join('\u0000');
  if (services && configuredServicesKey === nextKey) return services;

  try {
    const security = loadServerSecurityConfig(env);
    const credentialVault = new AsyncCredentialVault({
      key: security.credentialEncryptionKey,
      store: blobJsonStore('vbs-life-agent-credentials')
    });
    const sessionStore = new AsyncSessionStore({
      secret: security.sessionSecret,
      store: blobJsonStore('vbs-life-agent-sessions')
    });
    const approvalAuthority = new ApprovalAuthority({
      secret: createHash('sha256')
        .update('vbs-life-agent:approval\u0000' + security.sessionSecret, 'utf8')
        .digest()
    });
    let oauth: GmailOAuthFlow | null = null;
    if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GMAIL_OAUTH_REDIRECT_URI) {
      oauth = new GmailOAuthFlow({
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        redirectUri: env.GMAIL_OAUTH_REDIRECT_URI,
        credentialVault,
        sessionStore,
        stateSecret: security.sessionSecret,
        fetchImpl: fetch
      });
    }

    let composioClient: ReturnType<typeof createComposioClient> | null = null;
    let composioSessionProvider: (() => Promise<string>) | null = null;
    if (env.COMPOSIO_API_KEY && (env.COMPOSIO_SESSION_ID || env.COMPOSIO_USER_ID)) {
      composioClient = createComposioClient({
        apiKey: env.COMPOSIO_API_KEY,
        baseUrl: env.COMPOSIO_API_BASE_URL || undefined,
        fetchImpl: fetch
      });
      let cachedSessionId = env.COMPOSIO_SESSION_ID;
      composioSessionProvider = async () => {
        if (cachedSessionId) return cachedSessionId;
        if (!env.COMPOSIO_USER_ID) throw new Error('Composio user is not configured');
        const session = await composioClient!.createSession({ userId: env.COMPOSIO_USER_ID });
        if (typeof session?.session_id !== 'string' || session.session_id.length === 0) {
          throw new Error('Composio session was not created');
        }
        cachedSessionId = session.session_id;
        return cachedSessionId;
      };
    }

    let connectionFlow: ComposioConnectFlow | null = null;
    if (composioClient && env.COMPOSIO_USER_ID && env.COMPOSIO_CONNECT_CALLBACK_URI) {
      connectionFlow = new ComposioConnectFlow({
        client: composioClient,
        userId: env.COMPOSIO_USER_ID,
        expectedEmail: env.COMPOSIO_USER_ID,
        callbackUrl: env.COMPOSIO_CONNECT_CALLBACK_URI,
        credentialVault,
        sessionStore,
        stateSecret: security.sessionSecret
      });
    }

    let outlookConnectionFlow: ComposioOutlookConnectFlow | null = null;
    if (composioClient && env.COMPOSIO_USER_ID && env.COMPOSIO_CONNECT_CALLBACK_URI) {
      const baseCallback = new URL(env.COMPOSIO_CONNECT_CALLBACK_URI);
      const outlookCallbackUrl = new URL('/api/pilot/outlook/connect/callback', baseCallback.origin).toString();
      outlookConnectionFlow = new ComposioOutlookConnectFlow({
        client: composioClient,
        userId: env.COMPOSIO_USER_ID,
        callbackUrl: outlookCallbackUrl,
        credentialVault,
        sessionStore,
        stateSecret: security.sessionSecret
      });
    }

    services = {
      oauth,
      connectionFlow,
      outlookConnectionFlow,
      sessionStore,
      bootstrapRefreshToken: env.GMAIL_REFRESH_TOKEN,
      composioClient,
      composioSessionProvider,
      approvalAuthority
    };
    configuredServicesKey = nextKey;
    return services;
  } catch {
    services = null;
    configuredServicesKey = '';
    return null;
  }
}

function setupUnavailable() {
  return new Response(JSON.stringify({ error: 'oauth_setup_unavailable' }), {
    status: 503,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

function diagnosticDenied() {
  return new Response(null, {
    status: 404,
    headers: { 'cache-control': 'no-store' }
  });
}

function secureEquals(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function runComposioDiagnostic(configured: Services, env: ReturnType<typeof readEnv>) {
  if (!configured.composioClient || !configured.composioSessionProvider) {
    return new Response(JSON.stringify({ status: 'unavailable' }), {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }

  let preflightSessionId = '';
  try {
    preflightSessionId = await configured.composioSessionProvider();
  } catch (error) {
    const safeError = error as { status?: number; code?: string; name?: string };
    return new Response(JSON.stringify({
      status: 'preflight_failed',
      stage: 'session_create',
      http: Number.isInteger(safeError?.status) ? safeError.status : null,
      code: typeof safeError?.code === 'string' ? safeError.code : (safeError?.name || 'unknown_error')
    }), {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }

  try {
    const profile = await configured.composioClient.executeGmailProfile({ sessionId: preflightSessionId });
    if (typeof profile?.emailAddress !== 'string' || profile.emailAddress.length === 0) {
      return new Response(JSON.stringify({
        status: 'preflight_failed',
        stage: 'gmail_profile',
        http: null,
        code: 'profile_missing'
      }), {
        status: 503,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
  } catch (error) {
    const safeError = error as { status?: number; code?: string; name?: string };
    return new Response(JSON.stringify({
      status: 'preflight_failed',
      stage: 'gmail_profile',
      http: Number.isInteger(safeError?.status) ? safeError.status : null,
      code: typeof safeError?.code === 'string' ? safeError.code : (safeError?.name || 'unknown_error')
    }), {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }

  try {
    const provider = createPilotProvider({
      env: { GMAIL_TEST_ACCOUNT_LABEL: env.GMAIL_TEST_ACCOUNT_LABEL },
      composioClient: configured.composioClient,
      composioSessionProvider: configured.composioSessionProvider,
      fetchImpl: fetch
    });
    if (!provider) throw new Error('provider unavailable');

    const authenticate = async () => ({ userId: 'composio-production-diagnostic' });
    const base = 'https://diagnostic.invalid/api/pilot';
    const invoke = (path: string, init: RequestInit = {}) => handlePilotRequest(
      new Request(base + path, init),
      { provider, authenticate, providerMode: 'composio_session' }
    );

    const statusResponse = await invoke('/status');
    const statusBody = await statusResponse.json();

    const mailResponse = await invoke('/mail');
    const mailBody = await mailResponse.json();

    const importantResponse = await invoke('/important');
    const importantBody = await importantResponse.json();

    const askResponse = await invoke('/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'What important email needs action?' })
    });
    const askBody = await askResponse.json();

    const result = {
      status: 'ok',
      providerMode: statusBody?.credentialMode === 'composio_session' ? 'composio_session' : 'unexpected',
      routes: {
        status: statusResponse.status === 200 && statusBody?.status === 'connected',
        mail: mailResponse.status === 200 && Array.isArray(mailBody?.items),
        important: importantResponse.status === 200 && Array.isArray(importantBody?.items),
        ask: askResponse.status === 200 && typeof askBody?.grounded === 'boolean'
      },
      http: {
        status: statusResponse.status,
        mail: mailResponse.status,
        important: importantResponse.status,
        ask: askResponse.status
      },
      errors: {
        status: typeof statusBody?.error === 'string' ? statusBody.error : null,
        mail: typeof mailBody?.error === 'string' ? mailBody.error : null,
        important: typeof importantBody?.error === 'string' ? importantBody.error : null,
        ask: typeof askBody?.error === 'string' ? askBody.error : null
      },
      counts: {
        mail: Array.isArray(mailBody?.items) ? mailBody.items.length : 0,
        important: Array.isArray(importantBody?.items) ? importantBody.items.length : 0
      },
      askGrounded: Boolean(askBody?.grounded)
    };

    const passed = result.providerMode === 'composio_session' && Object.values(result.routes).every(Boolean);
    return new Response(JSON.stringify(result), {
      status: passed ? 200 : 503,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  } catch {
    return new Response(JSON.stringify({ status: 'unavailable' }), {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }
}

async function runComposioPreflight(configured: Services) {
  if (!configured.composioClient || !configured.composioSessionProvider) {
    return new Response(JSON.stringify({ status: 'failed', stage: 'configuration', http: null, code: 'composio_unavailable' }), {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }

  let sessionId = '';
  try {
    sessionId = await configured.composioSessionProvider();
  } catch (error) {
    const safeError = error as { status?: number; code?: string; name?: string };
    return new Response(JSON.stringify({
      status: 'failed',
      stage: 'session_create',
      http: Number.isInteger(safeError?.status) ? safeError.status : null,
      code: typeof safeError?.code === 'string' ? safeError.code : (safeError?.name || 'unknown_error')
    }), {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }

  try {
    const profile = await configured.composioClient.executeGmailProfile({ sessionId });
    if (typeof profile?.emailAddress !== 'string' || profile.emailAddress.length === 0) {
      return new Response(JSON.stringify({ status: 'failed', stage: 'gmail_profile', http: null, code: 'profile_missing' }), {
        status: 503,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
    return new Response(JSON.stringify({ status: 'ok', stage: 'gmail_profile' }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  } catch (error) {
    const safeError = error as { status?: number; code?: string; name?: string };
    return new Response(JSON.stringify({
      status: 'failed',
      stage: 'gmail_profile',
      http: Number.isInteger(safeError?.status) ? safeError.status : null,
      code: typeof safeError?.code === 'string' ? safeError.code : (safeError?.name || 'unknown_error')
    }), {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }
}

export default async (request: Request) => {
  const env = readEnv();
  const configured = getServices(env);
  if (!configured) {
    return handlePilotRequest(request, { env: {}, fetchImpl: fetch });
  }

  const route = new URL(request.url).pathname;
  if (route === '/api/pilot/_composio-preflight') {
    if (request.method !== 'GET') return diagnosticDenied();
    return runComposioPreflight(configured);
  }
  if (route === '/api/pilot/_composio-diagnostic') {
    const presented = request.headers.get('x-vbs-diagnostic-key') || '';
    if (request.method !== 'GET' || !env.COMPOSIO_DIAGNOSTIC_KEY || !secureEquals(presented, env.COMPOSIO_DIAGNOSTIC_KEY)) {
      return diagnosticDenied();
    }
    return runComposioDiagnostic(configured, env);
  }

  if (!configured.connectionFlow && configured.oauth) {
    try {
      await configured.oauth.initializeBootstrap({ refreshToken: configured.bootstrapRefreshToken });
    } catch {
      if (route.includes('/oauth/')) return setupUnavailable();
    }
  }

  const useComposio = Boolean(configured.composioClient && configured.composioSessionProvider && configured.connectionFlow);
  const authenticate = configured.connectionFlow
    ? (candidate: Request) => configured.connectionFlow!.authenticate(candidate)
    : configured.oauth
      ? (candidate: Request) => configured.oauth!.authenticate(candidate)
      : null;

  if (useComposio && configured.composioClient && configured.composioSessionProvider) {
    const provider = createPilotProvider({
      env: { GMAIL_TEST_ACCOUNT_LABEL: env.GMAIL_TEST_ACCOUNT_LABEL },
      composioClient: configured.composioClient,
      composioSessionProvider: configured.composioSessionProvider,
      approvalAuthority: configured.approvalAuthority,
      fetchImpl: fetch
    });
    const outlookProvider = createPilotOutlookProvider({
      composioClient: configured.composioClient,
      composioSessionProvider: configured.composioSessionProvider,
      displayLabel: 'Connected Outlook account',
      approvalAuthority: configured.approvalAuthority
    });
    const replyWorkflow = provider
      ? new PilotReplyWorkflow({
          provider,
          approvalAuthority: configured.approvalAuthority,
          store: blobJsonStore('vbs-life-agent-replies')
        })
      : null;

    const outlookReplyWorkflow = outlookProvider ? new PilotReplyWorkflow({
      provider: outlookProvider,
      providerType: 'outlook',
      accountId: 'account_outlook_pilot',
      approvalAuthority: configured.approvalAuthority,
      store: blobJsonStore('vbs-life-agent-outlook-replies')
    }) : null;

    const outlookDoctor = outlookProvider ? ({ messageId }: { messageId: string }) => runOutlookDoctor({
      provider: outlookProvider,
      composioClient: configured.composioClient!,
      getSessionId: configured.composioSessionProvider!,
      messageId,
      accountId: 'account_outlook_pilot',
      sessionMode: env.COMPOSIO_SESSION_ID ? 'configured_static' : 'created_from_user'
    }) : null;

    return handlePilotRequest(request, {
      env,
      fetchImpl: fetch,
      authenticate,
      oauth: configured.oauth,
      connectionFlow: configured.connectionFlow,
      outlookConnectionFlow: configured.outlookConnectionFlow,
      providerMode: 'composio_session',
      provider,
      outlookProvider,
      outlookProviderMode: 'composio_session',
      replyWorkflow,
      outlookReplyWorkflow,
      outlookDoctor
    });
  }

  return handlePilotRequest(request, {
    env,
    fetchImpl: fetch,
    authenticate,
    oauth: configured.oauth,
    connectionFlow: configured.connectionFlow,
    outlookConnectionFlow: configured.outlookConnectionFlow,
    providerMode: 'sealed_refresh_token',
    getProvider: async () => {
      if (!configured.oauth) return null;
      const credential = await configured.oauth.readProviderCredential();
      if (!credential?.refreshToken) return null;
      return createPilotProvider({
        env: {
          GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID,
          GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET,
          GMAIL_REFRESH_TOKEN: credential.refreshToken,
          GMAIL_TEST_ACCOUNT_LABEL: env.GMAIL_TEST_ACCOUNT_LABEL
        },
        fetchImpl: fetch
      });
    }
  });
};

export const config = { path: '/api/pilot/*' };
