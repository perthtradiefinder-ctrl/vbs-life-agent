import { createComposioClient } from '../src/server/composio/client.mjs';

const isNetlifyProduction = process.env.NETLIFY === 'true' && process.env.CONTEXT === 'production';

if (!isNetlifyProduction) {
  console.log('Composio production gate skipped outside Netlify production.');
  process.exit(0);
}

const apiKey = process.env.COMPOSIO_API_KEY;
const userId = process.env.COMPOSIO_USER_ID;

if (!apiKey || !userId) {
  console.error('COMPOSIO-03 BLOCKED: required production Composio server configuration is missing.');
  process.exit(2);
}

try {
  const client = createComposioClient({
    apiKey,
    baseUrl: process.env.COMPOSIO_API_BASE_URL || undefined,
    fetchImpl: fetch
  });
  const session = await client.createSession({ userId });
  if (typeof session?.session_id !== 'string' || session.session_id.length === 0) {
    throw new Error('Composio session was not created');
  }

  const profile = await client.executeGmailProfile({ sessionId: session.session_id });
  if (typeof profile?.emailAddress !== 'string' || profile.emailAddress.length === 0) {
    throw new Error('Connected Gmail profile was not returned');
  }
  if (profile.emailAddress.toLowerCase() !== userId.toLowerCase()) {
    throw new Error('Connected Gmail profile does not match COMPOSIO_USER_ID');
  }

  console.log('COMPOSIO-03 production gate passed: the configured Platform user returned the expected Gmail profile. No mailbox content was read or printed.');
} catch (error) {
  console.error(`COMPOSIO-03 BLOCKED: production Composio Gmail verification failed safely (${error?.code || error?.name || 'unknown_error'}).`);
  process.exit(1);
}
