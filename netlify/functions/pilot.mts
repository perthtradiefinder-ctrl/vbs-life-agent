import { getStore } from '@netlify/blobs';
import { GmailOAuthFlow } from '../../src/server/gmail-oauth-flow.mjs';
import { createComposioClient } from '../../src/server/composio/client.mjs';
import { createPilotProvider, handlePilotRequest } from '../../src/server/pilot-runtime.mjs';
import { AsyncCredentialVault } from '../../src/server/security/credential-vault.mjs';
import { loadServerSecurityConfig } from '../../src/server/security/config.mjs';
import { AsyncSessionStore } from '../../src/server/security/session-store.mjs';

type Services = {
  oauth: GmailOAuthFlow;
  bootstrapRefreshToken: string;
  composioClient: ReturnType<typeof createComposioClient> | null;
  composioSessionProvider: (() => Promise<string>) | null;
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
    COMPOSIO_API_BASE_URL: Netlify.env.get('COMPOSIO_API_BASE_URL') || ''
  };
}

function blobJsonStore(name: string) {
  const store = getStore({ name, consistency: 'strong' });
  return {
    async put(key: string, value: unknown) { await store.setJSON(key, value); },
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
    env.COMPOSIO_API_BASE_URL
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
    const oauth = new GmailOAuthFlow({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GMAIL_OAUTH_REDIRECT_URI,
      credentialVault,
      sessionStore,
      stateSecret: security.sessionSecret,
      fetchImpl: fetch
    });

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

    services = {
      oauth,
      bootstrapRefreshToken: env.GMAIL_REFRESH_TOKEN,
      composioClient,
      composioSessionProvider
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

export default async (request: Request) => {
  const env = readEnv();
  const configured = getServices(env);
  if (!configured) {
    return handlePilotRequest(request, { env: {}, fetchImpl: fetch });
  }

  try {
    await configured.oauth.initializeBootstrap({ refreshToken: configured.bootstrapRefreshToken });
  } catch {
    const route = new URL(request.url).pathname;
    if (route.includes('/oauth/')) return setupUnavailable();
  }

  const useComposio = Boolean(configured.composioClient && configured.composioSessionProvider);

  return handlePilotRequest(request, {
    env,
    fetchImpl: fetch,
    authenticate: (candidate: Request) => configured.oauth.authenticate(candidate),
    oauth: configured.oauth,
    providerMode: useComposio ? 'composio_session' : 'sealed_refresh_token',
    getProvider: async () => {
      if (configured.composioClient && configured.composioSessionProvider) {
        return createPilotProvider({
          env: { GMAIL_TEST_ACCOUNT_LABEL: env.GMAIL_TEST_ACCOUNT_LABEL },
          composioClient: configured.composioClient,
          composioSessionProvider: configured.composioSessionProvider,
          fetchImpl: fetch
        });
      }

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
