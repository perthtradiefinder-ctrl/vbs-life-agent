import { createComposioClient } from '../src/server/composio/client.mjs';

const apiKey = process.env.COMPOSIO_API_KEY;
const sessionId = process.env.COMPOSIO_SESSION_ID;

function findProfile(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.emailAddress === 'string') return value;
  for (const nested of Object.values(value)) {
    const found = findProfile(nested);
    if (found) return found;
  }
  return null;
}

if (!apiKey || !sessionId) {
  console.error('BLOCKED: COMPOSIO_API_KEY and COMPOSIO_SESSION_ID must be configured server-side.');
  process.exitCode = 2;
} else {
  try {
    const client = createComposioClient({ apiKey, baseUrl: process.env.COMPOSIO_API_BASE_URL });
    const result = await client.executeGmailProfile({ sessionId });
    const profile = findProfile(result);
    if (!profile) throw new Error('Gmail profile was not present in the Composio response');
    const messageCount = Number.isFinite(profile.messagesTotal) ? profile.messagesTotal : 'available';
    console.log(`Composio Gmail smoke passed: authenticated profile returned; mailbox message total is ${messageCount}. No message content was read or printed.`);
  } catch (error) {
    console.error(`Composio Gmail smoke failed safely: ${error?.code || error?.name || 'unknown_error'}.`);
    process.exitCode = 1;
  }
}
