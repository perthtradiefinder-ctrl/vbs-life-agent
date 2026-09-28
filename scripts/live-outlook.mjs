import {
  GRAPH_MAIL_READ_BASIC_SCOPE,
  OutlookEmailProvider,
  OutlookGraphTransport
} from '../src/email/index.mjs';

const token = process.env.OUTLOOK_LIVE_ACCESS_TOKEN;

if (!token) {
  console.error('BLOCKED: OUTLOOK_LIVE_ACCESS_TOKEN is not configured for a dedicated Outlook test account. No live request was made.');
  process.exit(2);
}

const provider = new OutlookEmailProvider({
  accountId: 'account_outlook_live',
  displayLabel: process.env.OUTLOOK_TEST_ACCOUNT_LABEL || 'Dedicated Outlook test account',
  providerAccountId: process.env.OUTLOOK_TEST_ACCOUNT_LABEL || 'me',
  scopes: [GRAPH_MAIL_READ_BASIC_SCOPE],
  transport: new OutlookGraphTransport({ accessToken: token })
});

try {
  const folders = await provider.listFolders({ accountId: 'account_outlook_live', limit: 1 });
  const search = await provider.search({ accountId: 'account_outlook_live', limit: 1 });
  console.log(`Outlook live smoke passed with bounded metadata requests: folders=${folders.items.length}, messages=${search.items.length}`);
} catch (error) {
  const category = error?.category || 'unknown';
  console.error(`Outlook live smoke failed safely: ${category}`);
  process.exit(1);
}
