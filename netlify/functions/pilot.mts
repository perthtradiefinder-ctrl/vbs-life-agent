import { handlePilotRequest } from '../../src/server/pilot-runtime.mjs';

function readEnv() {
  return {
    GOOGLE_CLIENT_ID: Netlify.env.get('GOOGLE_CLIENT_ID') || '',
    GOOGLE_CLIENT_SECRET: Netlify.env.get('GOOGLE_CLIENT_SECRET') || '',
    GMAIL_REFRESH_TOKEN: Netlify.env.get('GMAIL_REFRESH_TOKEN') || '',
    GMAIL_LIVE_ACCESS_TOKEN: Netlify.env.get('GMAIL_LIVE_ACCESS_TOKEN') || '',
    GMAIL_TEST_ACCOUNT_LABEL: Netlify.env.get('GMAIL_TEST_ACCOUNT_LABEL') || ''
  };
}

export default async (request: Request) => {
  return handlePilotRequest(request, { env: readEnv(), fetchImpl: fetch });
};

export const config = { path: '/api/pilot/*' };
