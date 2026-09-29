import { handlePilotRequest } from '../../src/server/pilot-runtime.mjs';
import { SessionStore } from '../../src/server/security/session-store.mjs';

let sessionStore: SessionStore | null = null;
let configuredSessionSecret = '';

function readEnv() {
  return {
    GOOGLE_CLIENT_ID: Netlify.env.get('GOOGLE_CLIENT_ID') || '',
    GOOGLE_CLIENT_SECRET: Netlify.env.get('GOOGLE_CLIENT_SECRET') || '',
    GMAIL_REFRESH_TOKEN: Netlify.env.get('GMAIL_REFRESH_TOKEN') || '',
    GMAIL_LIVE_ACCESS_TOKEN: Netlify.env.get('GMAIL_LIVE_ACCESS_TOKEN') || '',
    GMAIL_TEST_ACCOUNT_LABEL: Netlify.env.get('GMAIL_TEST_ACCOUNT_LABEL') || ''
  };
}

function authenticate(request: Request) {
  const sessionSecret = Netlify.env.get('SESSION_SECRET') || '';
  if (sessionSecret.length < 32) return null;

  if (!sessionStore || configuredSessionSecret !== sessionSecret) {
    try {
      sessionStore = new SessionStore({ secret: sessionSecret });
      configuredSessionSecret = sessionSecret;
    } catch {
      sessionStore = null;
      configuredSessionSecret = '';
      return null;
    }
  }

  return sessionStore.readFromCookie(request.headers.get('cookie') || '');
}

export default async (request: Request) => {
  return handlePilotRequest(request, { env: readEnv(), fetchImpl: fetch, authenticate });
};

export const config = { path: '/api/pilot/*' };
