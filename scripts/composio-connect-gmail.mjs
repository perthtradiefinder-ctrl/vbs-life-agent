import { createComposioClient } from '../src/server/composio/client.mjs';

const apiKey = process.env.COMPOSIO_API_KEY;
const userId = process.env.COMPOSIO_USER_ID;

if (!apiKey || !userId) {
  console.error('BLOCKED: COMPOSIO_API_KEY and COMPOSIO_USER_ID must be configured server-side.');
  process.exitCode = 2;
} else {
  try {
    const client = createComposioClient({ apiKey, baseUrl: process.env.COMPOSIO_API_BASE_URL });
    const session = await client.createSession({ userId });
    const link = await client.createGmailLink({
      sessionId: session.session_id,
      callbackUrl: process.env.COMPOSIO_CONNECT_CALLBACK_URL || undefined
    });
    console.log('Composio Gmail connection created. Open the connect URL below, then keep the session ID server-side for the smoke test.');
    console.log(`Connect URL: ${link.redirect_url}`);
    console.log(`Session ID: ${session.session_id}`);
  } catch (error) {
    console.error(`Composio Gmail connection failed safely: ${error?.code || error?.name || 'unknown_error'}.`);
    process.exitCode = 1;
  }
}
