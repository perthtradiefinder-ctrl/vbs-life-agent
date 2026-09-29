import { getStore } from '@netlify/blobs';
import { GmailOAuthFlow } from '../../src/server/gmail-oauth-flow.mjs';
import { createPilotProvider, handlePilotRequest } from '../../src/server/pilot-runtime.mjs';
import { AsyncCredentialVault } from '../../src/server/security/credential-vault.mjs';
import { loadServerSecurityConfig } from '../../src/server/security/config.mjs';
import { AsyncSessionStore } from '../../src/server/security/session-store.mjs';

type Services = {
  oauth: GmailOAuthFlow;
  bootstrapRefreshToken: string;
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
    CREDENTIAL_ENCRYPTION_KEY: Netlify.env.get('CREDENTIAL_ENCRYPTION_KEY') || ''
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
    env.CREDENTIAL_ENCRYPTION_KEY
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
    services = { oauth, bootstrapRefreshToken: env.GMAIL_REFRESH_TOKEN };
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

  return handlePilotRequest(request, {
    env,
    fetchImpl: fetch,
    authenticate: (candidate: Request) => configured.oauth.authenticate(candidate),
    oauth: configured.oauth,
    getProvider: async () => {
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
