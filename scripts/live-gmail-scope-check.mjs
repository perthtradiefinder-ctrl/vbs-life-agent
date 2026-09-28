const token = process.env.GMAIL_LIVE_ACCESS_TOKEN;

if (!token) {
  console.error('Gmail OAuth scope check blocked: GMAIL_LIVE_ACCESS_TOKEN is not configured.');
  process.exit(2);
}

let response;
try {
  response = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), {
    headers: { accept: 'application/json' }
  });
} catch {
  console.error('Gmail OAuth scope check could not reach Google tokeninfo.');
  process.exit(2);
}

if (!response.ok) {
  console.error(`Gmail OAuth scope check failed with HTTP ${response.status}; token details were not printed.`);
  process.exit(2);
}

const payload = await response.json();
const scopes = new Set(String(payload.scope || '').split(/\s+/).filter(Boolean));
const readOnly = scopes.has('https://www.googleapis.com/auth/gmail.readonly');
const metadata = scopes.has('https://www.googleapis.com/auth/gmail.metadata');
const send = scopes.has('https://www.googleapis.com/auth/gmail.send');

console.log(`Gmail OAuth scope check: readonly=${readOnly}; metadata=${metadata}; send=${send}.`);

if (!send) process.exit(3);
