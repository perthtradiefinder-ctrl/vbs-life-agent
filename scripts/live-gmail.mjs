import { GmailApiTransport, GmailEmailProvider, GMAIL_READONLY_SCOPE } from '../src/email/index.mjs';

const accessToken = process.env.GMAIL_LIVE_ACCESS_TOKEN;
if (typeof accessToken !== 'string' || accessToken.length === 0) {
  console.error('BLOCKED: GMAIL_LIVE_ACCESS_TOKEN is not configured for a dedicated Gmail test account. No live request was made.');
  process.exitCode = 2;
} else {
  const accountId = 'account_gmail_live';
  const provider = new GmailEmailProvider({
    accountId,
    displayLabel: process.env.GMAIL_TEST_ACCOUNT_LABEL || 'Dedicated Gmail test account',
    scopes: [GMAIL_READONLY_SCOPE],
    transport: new GmailApiTransport({ accessToken })
  });

  try {
    const accounts = await provider.listAccounts({ limit: 1 });
    if (accounts.items.length !== 1) throw new Error('No Gmail account profile returned');
    const search = await provider.search({ accountId, query: '', limit: 1 });
    if (search.items.length > 1) throw new Error('Gmail result bound was exceeded');
    console.log('Gmail live smoke passed: bounded profile and read/search requests completed without printing mailbox content.');
  } catch (error) {
    const category = error?.category || 'unknown';
    console.error(`Gmail live smoke failed with safe category: ${category}.`);
    process.exitCode = 1;
  }
}
