import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EmailProviderError,
  EmailProvider,
  FakeEmailProvider,
  GRAPH_MAIL_READ_BASIC_SCOPE,
  GRAPH_MAIL_READ_SCOPE,
  GmailApiTransport,
  GmailEmailProvider,
  GMAIL_METADATA_SCOPE,
  GMAIL_READONLY_SCOPE,
  ImapSmtpEmailProvider,
  ImapSmtpTransport,
  OutlookEmailProvider,
  OutlookGraphTransport,
  YahooEmailProvider,
  YAHOO_IMAP_CONFIG,
  createGraphPkceChallenge,
  createGraphPkceVerifier,
  createPkceChallenge,
  createPkceVerifier,
  assertEmailProvider,
  EMAIL_PROVIDER_OPERATIONS
} from '../src/email/index.mjs';

function assertSafeTrace(traceRef) {
  assert.ok(traceRef);
  assert.equal(typeof traceRef.providerType, 'string');
  assert.equal(typeof traceRef.operation, 'string');
  assert.doesNotMatch(JSON.stringify(traceRef), /Synthetic message body|appointment follow-up|invoice reference/i);
}

async function expectProviderError(operation, category) {
  await assert.rejects(operation, (error) => {
    assert.ok(error instanceof EmailProviderError);
    assert.equal(error.category, category);
    assert.deepEqual(Object.keys(error.toJSON()).sort(), ['category', 'name', 'retryable', 'traceRef']);
    assert.doesNotMatch(JSON.stringify(error.toJSON()), /synthetic message body|appointment follow-up/i);
    return true;
  });
}

function gmailFixture() {
  const headers = [
    { name: 'From', value: 'Synthetic Gmail Sender <sender@synthetic.test>' },
    { name: 'To', value: 'Synthetic User <user@synthetic.test>' },
    { name: 'Subject', value: 'Synthetic Gmail subject' },
    { name: 'Date', value: 'Mon, 28 Sep 2026 08:00:00 +0000' }
  ];
  const metadata = {
    id: 'gmail-message-1',
    threadId: 'gmail-thread-1',
    labelIds: ['INBOX', 'UNREAD'],
    internalDate: '1780128000000',
    payload: { headers }
  };
  const full = {
    ...metadata,
    payload: {
      mimeType: 'multipart/mixed',
      headers,
      parts: [
        { mimeType: 'text/plain', body: { data: Buffer.from('Synthetic Gmail body').toString('base64url') } },
        { filename: 'synthetic.txt', mimeType: 'text/plain', body: { attachmentId: 'gmail-attachment-1', size: 32 } }
      ]
    }
  };
  const second = {
    ...metadata,
    id: 'gmail-message-2',
    labelIds: ['INBOX'],
    payload: { headers: [...headers, { name: 'Subject', value: 'Synthetic Gmail reply' }] }
  };
  const calls = [];
  const transport = {
    calls,
    async request({ path: requestPath, query = {}, traceRef }) {
      calls.push({ path: requestPath, query });
      assertSafeTrace(traceRef);
      if (requestPath === '/profile') return { emailAddress: 'pilot@synthetic.test' };
      if (requestPath === '/labels') return { labels: [{ id: 'INBOX', name: 'Inbox', type: 'SYSTEM' }, { id: 'Label_synthetic', name: 'Synthetic', type: 'USER' }] };
      if (requestPath === '/messages') {
        return query.pageToken
          ? { messages: [], nextPageToken: null }
          : { messages: [{ id: 'gmail-message-1', threadId: 'gmail-thread-1' }], nextPageToken: 'gmail-page-two' };
      }
      if (requestPath === '/messages/gmail-message-1') return query.format === 'full' ? full : metadata;
      if (requestPath === '/threads/gmail-thread-1') return { id: 'gmail-thread-1', messages: [metadata, second] };
      throw new Error(`Unexpected synthetic Gmail path: ${requestPath}`);
    }
  };
  return { transport, metadata, full };
}

async function testGmailAdapter() {
  const fixture = gmailFixture();
  const gmail = new GmailEmailProvider({
    accountId: 'account_gmail_synthetic',
    displayLabel: 'Synthetic Gmail',
    clientId: 'synthetic-client-id',
    redirectUri: 'https://app.synthetic.test/oauth/gmail/callback',
    transport: fixture.transport
  });
  assert.ok(gmail instanceof EmailProvider);
  assertEmailProvider(gmail);

  const verifier = createPkceVerifier();
  const authorization = await gmail.authorize({ state: 'synthetic-state', codeChallenge: createPkceChallenge(verifier) });
  const authorizationUrl = new URL(authorization.authorizationUrl);
  assert.equal(authorizationUrl.searchParams.get('scope'), GMAIL_READONLY_SCOPE);
  assert.equal(authorizationUrl.searchParams.get('access_type'), 'offline');
  assert.equal(authorizationUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.doesNotMatch(authorization.authorizationUrl, /gmail\.send|mail\.google\.com/i);

  const accounts = await gmail.listAccounts({ limit: 1 });
  assert.equal(accounts.items[0].providerType, 'gmail');
  assert.equal(accounts.items[0].providerAccountId, 'pilot@synthetic.test');
  assert.equal(accounts.items[0].capabilities.send, false);
  const folders = await gmail.listFolders({ accountId: 'account_gmail_synthetic', limit: 1 });
  assert.ok(folders.items.some((folder) => folder.system === 'inbox'));
  assert.ok(folders.nextCursor);
  const nextFolders = await gmail.listFolders({ accountId: 'account_gmail_synthetic', limit: 1, cursor: folders.nextCursor });
  assert.equal(nextFolders.items.length, 1);
  const labelListCalls = fixture.transport.calls.filter((call) => call.path === '/labels');
  assert.deepEqual(labelListCalls[0].query, {});

  const search = await gmail.search({ accountId: 'account_gmail_synthetic', query: 'is:unread', limit: 1 });
  assert.equal(search.items.length, 1);
  assert.equal(search.items[0].body.text, '');
  assert.equal(search.items[0].attachmentRefs.length, 0);
  assert.ok(search.nextCursor);
  const messageListCall = fixture.transport.calls.find((call) => call.path === '/messages');
  assert.equal(messageListCall.query.maxResults, 1);
  assert.equal(messageListCall.query.q, 'is:unread');
  const metadataGetCall = fixture.transport.calls.find((call) => call.path === '/messages/gmail-message-1');
  assert.equal(metadataGetCall.query.format, 'metadata');

  const fullMessage = await gmail.getMessage({ accountId: 'account_gmail_synthetic', messageId: search.items[0].id, includeBody: true });
  assert.equal(fullMessage.message.body.text, 'Synthetic Gmail body');
  assert.equal(fullMessage.message.attachmentRefs[0].providerAttachmentId, 'gmail-attachment-1');
  assert.equal(Object.hasOwn(fullMessage.message.attachmentRefs[0], 'content'), false);

  const thread = await gmail.getThread({ accountId: 'account_gmail_synthetic', threadId: search.items[0].threadId });
  assert.deepEqual(thread.thread.messageIds, thread.messages.map((message) => message.id));
  assert.equal(thread.messages.length, 2);

  const nextPage = await gmail.search({ accountId: 'account_gmail_synthetic', query: 'is:unread', limit: 1, cursor: search.nextCursor });
  assert.equal(nextPage.items.length, 0);
  assert.equal(nextPage.nextCursor, null);
  const capabilities = await gmail.capabilities({ accountId: 'account_gmail_synthetic' });
  assert.equal(capabilities.capabilities.fullSearch, true);
  assert.equal(capabilities.capabilities.send, false);
  await expectProviderError(() => gmail.sendApprovedDraft({ accountId: 'account_gmail_synthetic' }), 'not_supported');

  const metadataOnly = new GmailEmailProvider({
    accountId: 'account_gmail_metadata',
    displayLabel: 'Synthetic Gmail metadata',
    scopes: [GMAIL_METADATA_SCOPE],
    transport: gmailFixture().transport
  });
  const metadataCapabilities = await metadataOnly.capabilities({ accountId: 'account_gmail_metadata' });
  assert.equal(metadataCapabilities.capabilities.fullSearch, false);
  await expectProviderError(() => metadataOnly.search({ accountId: 'account_gmail_metadata', query: 'is:unread', limit: 1 }), 'not_supported');

  let requestSeen;
  const httpTransport = new GmailApiTransport({
    accessToken: 'synthetic-access-token',
    baseUrl: 'https://gmail.synthetic.test/gmail/v1/users/me',
    fetchImpl: async (url, options) => {
      requestSeen = { url: String(url), options };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  });
  await httpTransport.request({ path: '/profile', query: { maxResults: 1 } });
  assert.match(requestSeen.url, /\/profile\?maxResults=1$/);
  assert.equal(requestSeen.options.headers.authorization, 'Bearer synthetic-access-token');
}

function outlookFixture() {
  const metadata = {
    id: 'outlook-message-1',
    conversationId: 'outlook-thread-1',
    subject: 'Synthetic Outlook subject',
    sender: { emailAddress: { name: 'Synthetic Outlook Sender', address: 'sender@synthetic.test' } },
    toRecipients: [{ emailAddress: { name: 'Synthetic User', address: 'user@synthetic.test' } }],
    ccRecipients: [],
    bccRecipients: [],
    receivedDateTime: '2026-09-28T08:00:00.000Z',
    parentFolderId: 'inbox-folder',
    isRead: false,
    isDraft: false,
    hasAttachments: true,
    internetMessageId: '<synthetic-outlook-message-1@synthetic.test>'
  };
  const full = {
    ...metadata,
    body: { contentType: 'text', content: 'Synthetic Outlook body' },
    attachments: [{ id: 'outlook-attachment-1', name: 'synthetic.txt', contentType: 'text/plain', size: 64 }]
  };
  const second = {
    ...metadata,
    id: 'outlook-message-2',
    subject: 'Synthetic Outlook reply',
    isRead: true
  };
  const calls = [];
  const transport = {
    calls,
    async request({ path: requestPath, query = {}, headers = {}, traceRef }) {
      calls.push({ path: requestPath, query, headers });
      assertSafeTrace(traceRef);
      if (requestPath === '/mailFolders') {
        if (query.$top === 1 && query.$select === 'id,displayName') return { value: [{ id: 'inbox-folder', displayName: 'Inbox', wellKnownName: 'inbox' }] };
        return {
          value: [{ id: 'inbox-folder', displayName: 'Inbox', wellKnownName: 'inbox' }],
          '@odata.nextLink': 'https://graph.synthetic.test/v1.0/me/mailFolders?$skiptoken=next'
        };
      }
      if (requestPath === 'https://graph.synthetic.test/v1.0/me/mailFolders?$skiptoken=next') {
        return { value: [{ id: 'archive-folder', displayName: 'Archive', wellKnownName: 'archive' }] };
      }
      if (requestPath === '/messages' && query.$filter) return { value: [metadata, second] };
      if (requestPath === '/messages') {
        return query.$search
          ? { value: [metadata], '@odata.nextLink': 'https://graph.synthetic.test/v1.0/me/messages?$skiptoken=next' }
          : { value: [metadata] };
      }
      if (requestPath === 'https://graph.synthetic.test/v1.0/me/messages?$skiptoken=next') return { value: [] };
      if (requestPath === '/messages/outlook-message-1') return query.$select.includes('body') ? full : metadata;
      throw new Error(`Unexpected synthetic Outlook path: ${requestPath}`);
    }
  };
  return { transport, metadata, full };
}

async function testOutlookAdapter() {
  const fixture = outlookFixture();
  const outlook = new OutlookEmailProvider({
    accountId: 'account_outlook_synthetic',
    displayLabel: 'Synthetic Outlook',
    providerAccountId: 'pilot@synthetic.test',
    clientId: 'synthetic-client-id',
    redirectUri: 'https://app.synthetic.test/oauth/outlook/callback',
    scopes: [GRAPH_MAIL_READ_SCOPE],
    transport: fixture.transport
  });
  assert.ok(outlook instanceof EmailProvider);
  assertEmailProvider(outlook);

  const verifier = createGraphPkceVerifier();
  const authorization = await outlook.authorize({ state: 'synthetic-state', codeChallenge: createGraphPkceChallenge(verifier) });
  const authorizationUrl = new URL(authorization.authorizationUrl);
  assert.match(authorizationUrl.hostname, /login\.microsoftonline\.com$/);
  assert.match(authorizationUrl.searchParams.get('scope'), /Mail\.Read/);
  assert.match(authorizationUrl.searchParams.get('scope'), /offline_access/);
  assert.equal(authorizationUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.doesNotMatch(authorization.authorizationUrl, /Mail\.Send|Mail\.ReadWrite/i);

  const accounts = await outlook.listAccounts({ limit: 1 });
  assert.equal(accounts.items[0].providerType, 'outlook');
  assert.equal(accounts.items[0].providerAccountId, 'pilot@synthetic.test');
  assert.equal(accounts.items[0].capabilities.send, false);

  const folders = await outlook.listFolders({ accountId: 'account_outlook_synthetic', limit: 1 });
  assert.equal(folders.items[0].system, 'inbox');
  assert.ok(folders.nextCursor);
  const nextFolders = await outlook.listFolders({ accountId: 'account_outlook_synthetic', limit: 1, cursor: folders.nextCursor });
  assert.equal(nextFolders.items[0].system, 'archive');
  const folderCall = fixture.transport.calls.find((call) => call.path === '/mailFolders' && call.query.$top === 1);
  assert.equal(folderCall.query.includeHiddenFolders, false);

  const search = await outlook.search({ accountId: 'account_outlook_synthetic', query: 'synthetic', limit: 1 });
  assert.equal(search.items.length, 1);
  assert.equal(search.items[0].body.text, '');
  assert.equal(search.items[0].attachmentRefs.length, 0);
  assert.ok(search.nextCursor);
  const searchCall = fixture.transport.calls.find((call) => call.path === '/messages' && call.query.$search);
  assert.equal(searchCall.query.$top, 1);
  assert.match(searchCall.query.$select, /subject/);
  assert.doesNotMatch(searchCall.query.$select, /body/);

  const nextPage = await outlook.search({ accountId: 'account_outlook_synthetic', query: 'synthetic', limit: 1, cursor: search.nextCursor });
  assert.equal(nextPage.items.length, 0);
  assert.equal(nextPage.nextCursor, null);

  const metadataMessage = await outlook.getMessage({ accountId: 'account_outlook_synthetic', messageId: search.items[0].id });
  assert.equal(metadataMessage.message.body.text, '');
  const fullMessage = await outlook.getMessage({ accountId: 'account_outlook_synthetic', messageId: search.items[0].id, includeBody: true });
  assert.equal(fullMessage.message.body.text, 'Synthetic Outlook body');
  assert.equal(fullMessage.message.attachmentRefs[0].providerAttachmentId, 'outlook-attachment-1');
  assert.equal(Object.hasOwn(fullMessage.message.attachmentRefs[0], 'content'), false);
  const fullGetCall = fixture.transport.calls.find((call) => call.path === '/messages/outlook-message-1' && call.query.$select.includes('body'));
  assert.equal(fullGetCall.headers.Prefer, 'outlook.body-content-type="text"');

  const thread = await outlook.getThread({ accountId: 'account_outlook_synthetic', threadId: search.items[0].threadId });
  assert.deepEqual(thread.thread.messageIds, thread.messages.map((message) => message.id));
  assert.equal(thread.messages.length, 2);

  const capabilities = await outlook.capabilities({ accountId: 'account_outlook_synthetic' });
  assert.equal(capabilities.capabilities.fullSearch, true);
  assert.equal(capabilities.capabilities.send, false);
  await expectProviderError(() => outlook.sendApprovedDraft({ accountId: 'account_outlook_synthetic' }), 'not_supported');

  const metadataOnly = new OutlookEmailProvider({
    accountId: 'account_outlook_metadata',
    displayLabel: 'Synthetic Outlook metadata',
    scopes: [GRAPH_MAIL_READ_BASIC_SCOPE],
    transport: outlookFixture().transport
  });
  const metadataCapabilities = await metadataOnly.capabilities({ accountId: 'account_outlook_metadata' });
  assert.equal(metadataCapabilities.capabilities.fullSearch, false);
  await expectProviderError(() => metadataOnly.search({ accountId: 'account_outlook_metadata', query: 'synthetic', limit: 1 }), 'not_supported');
  await expectProviderError(() => metadataOnly.getMessage({ accountId: 'account_outlook_metadata', messageId: 'outlook-message-1', includeBody: true }), 'not_supported');

  let requestSeen;
  const httpTransport = new OutlookGraphTransport({
    accessToken: 'synthetic-access-token',
    baseUrl: 'https://graph.synthetic.test/v1.0/me',
    fetchImpl: async (url, options) => {
      requestSeen = { url: String(url), options };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  });
  await httpTransport.request({ path: '/mailFolders', query: { $top: 1 } });
  assert.match(requestSeen.url, /\/mailFolders\?%24top=1$/);
  assert.equal(requestSeen.options.headers.authorization, 'Bearer synthetic-access-token');
}

function imapFixture() {
  const metadata = {
    id: 'imap-uid-101',
    threadId: '<synthetic-thread@synthetic.test>',
    flags: [],
    folder: { id: 'INBOX', name: 'Inbox', system: 'inbox' },
    envelope: {
      from: 'Synthetic IMAP Sender <sender@synthetic.test>',
      to: 'Synthetic User <user@synthetic.test>',
      subject: 'Synthetic IMAP subject',
      date: '2026-09-28T08:00:00.000Z',
      messageId: '<synthetic-message-101@synthetic.test>'
    }
  };
  const full = {
    ...metadata,
    bodyText: 'Synthetic IMAP body',
    htmlAvailable: false,
    attachments: [{ id: 'imap-attachment-1', filename: 'synthetic.txt', mediaType: 'text/plain', size: 88 }]
  };
  const second = {
    ...metadata,
    id: 'imap-uid-102',
    flags: ['\\Seen'],
    envelope: {
      ...metadata.envelope,
      subject: 'Synthetic IMAP reply',
      messageId: '<synthetic-message-102@synthetic.test>',
      inReplyTo: '<synthetic-thread@synthetic.test>'
    }
  };
  const calls = [];
  const driver = {
    calls,
    async listMailboxes(payload) {
      calls.push({ method: 'listMailboxes', payload });
      assertSafeTrace(payload.traceRef);
      return payload.cursor
        ? { items: [{ id: 'Archive', name: 'Archive', system: 'archive' }], nextCursor: null }
        : { items: [{ id: 'INBOX', name: 'Inbox', system: 'inbox' }], nextCursor: 'imap-folder-page-two' };
    },
    async searchMessages(payload) {
      calls.push({ method: 'searchMessages', payload });
      assertSafeTrace(payload.traceRef);
      return payload.cursor
        ? { items: [], nextCursor: null }
        : { items: [metadata], nextCursor: 'imap-message-page-two' };
    },
    async getMessage(payload) {
      calls.push({ method: 'getMessage', payload });
      assertSafeTrace(payload.traceRef);
      return payload.includeBody ? full : metadata;
    },
    async getThread(payload) {
      calls.push({ method: 'getThread', payload });
      assertSafeTrace(payload.traceRef);
      return { items: [metadata, second] };
    },
    async health(payload) {
      calls.push({ method: 'health', payload });
      assertSafeTrace(payload.traceRef);
      return { ok: true };
    }
  };
  const transport = new ImapSmtpTransport({
    config: { imapHost: 'imap.synthetic.test', imapPort: 993, smtpHost: 'smtp.synthetic.test', smtpPort: 465, requireTls: true },
    driver
  });
  return { transport, driver, metadata, full };
}

async function testImapAndYahooAdapters() {
  assert.throws(() => new ImapSmtpTransport({
    config: { imapHost: 'imap.synthetic.test', imapPort: 143, requireTls: false },
    driver: {}
  }), /TLS/);

  const fixture = imapFixture();
  const yahoo = new YahooEmailProvider({
    accountId: 'account_yahoo_synthetic',
    displayLabel: 'Synthetic Yahoo',
    providerAccountId: 'pilot@yahoo.synthetic.test',
    transport: fixture.transport
  });
  assert.ok(yahoo instanceof EmailProvider);
  assertEmailProvider(yahoo);
  assert.equal(YAHOO_IMAP_CONFIG.requireTls, true);
  assert.equal(YAHOO_IMAP_CONFIG.imapPort, 993);

  const authorization = await yahoo.authorize();
  assert.equal(authorization.status, 'manual_secret_required');
  assert.deepEqual(authorization.requiredSecretKeys, ['YAHOO_EMAIL', 'YAHOO_APP_PASSWORD']);
  assert.doesNotMatch(JSON.stringify(authorization), /password-value|Synthetic IMAP body/i);

  const accounts = await yahoo.listAccounts({ limit: 1 });
  assert.equal(accounts.items[0].providerType, 'yahoo');
  assert.equal(accounts.items[0].capabilities.send, false);
  assert.equal(accounts.items[0].capabilities.fullSearch, true);

  const folders = await yahoo.listFolders({ accountId: 'account_yahoo_synthetic', limit: 1 });
  assert.equal(folders.items[0].system, 'inbox');
  assert.ok(folders.nextCursor);
  const nextFolders = await yahoo.listFolders({ accountId: 'account_yahoo_synthetic', limit: 1, cursor: folders.nextCursor });
  assert.equal(nextFolders.items[0].system, 'archive');

  const search = await yahoo.search({ accountId: 'account_yahoo_synthetic', query: 'synthetic', limit: 1 });
  assert.equal(search.items.length, 1);
  assert.equal(search.items[0].body.text, '');
  assert.equal(search.items[0].attachmentRefs.length, 0);
  assert.ok(search.nextCursor);
  const searchCall = fixture.driver.calls.find((call) => call.method === 'searchMessages' && call.payload.query === 'synthetic');
  assert.equal(searchCall.payload.limit, 1);
  assert.equal(searchCall.payload.includeBody, false);

  const nextPage = await yahoo.search({ accountId: 'account_yahoo_synthetic', query: 'synthetic', limit: 1, cursor: search.nextCursor });
  assert.equal(nextPage.items.length, 0);

  const metadataMessage = await yahoo.getMessage({ accountId: 'account_yahoo_synthetic', messageId: search.items[0].id });
  assert.equal(metadataMessage.message.body.text, '');
  const fullMessage = await yahoo.getMessage({ accountId: 'account_yahoo_synthetic', messageId: search.items[0].id, includeBody: true });
  assert.equal(fullMessage.message.body.text, 'Synthetic IMAP body');
  assert.equal(fullMessage.message.attachmentRefs[0].providerAttachmentId, 'imap-attachment-1');
  assert.equal(Object.hasOwn(fullMessage.message.attachmentRefs[0], 'content'), false);

  const thread = await yahoo.getThread({ accountId: 'account_yahoo_synthetic', threadId: search.items[0].threadId });
  assert.deepEqual(thread.thread.messageIds, thread.messages.map((message) => message.id));
  assert.equal(thread.messages.length, 2);
  await expectProviderError(() => yahoo.sendApprovedDraft({ accountId: 'account_yahoo_synthetic' }), 'not_supported');

  const generic = new ImapSmtpEmailProvider({
    accountId: 'account_imap_synthetic',
    displayLabel: 'Synthetic IMAP',
    providerAccountId: 'imap@synthetic.test',
    transport: imapFixture().transport,
    supportsFullSearch: false,
    supportsBodyRead: false,
    manualAuth: { mode: 'server_secret', requiredSecretKeys: ['IMAP_HOST', 'IMAP_USERNAME', 'IMAP_PASSWORD'] }
  });
  assertEmailProvider(generic);
  const genericCapabilities = await generic.capabilities({ accountId: 'account_imap_synthetic' });
  assert.equal(genericCapabilities.capabilities.fullSearch, false);
  await expectProviderError(() => generic.search({ accountId: 'account_imap_synthetic', query: 'synthetic', limit: 1 }), 'not_supported');
  await expectProviderError(() => generic.getMessage({ accountId: 'account_imap_synthetic', messageId: 'imap-uid-101', includeBody: true }), 'not_supported');
}

async function run() {
  const provider = new FakeEmailProvider();
  assert.ok(provider instanceof EmailProvider);
  assertEmailProvider(provider);
  for (const operation of EMAIL_PROVIDER_OPERATIONS) assert.equal(typeof provider[operation], 'function');

  const firstAccounts = await provider.listAccounts({ limit: 1 });
  assert.equal(firstAccounts.items.length, 1);
  assert.ok(firstAccounts.nextCursor);
  assertSafeTrace(firstAccounts.traceRef);
  assert.equal(firstAccounts.items[0].providerType, 'fake');
  assert.equal(firstAccounts.items[0].capabilities.read, true);
  assert.equal(firstAccounts.items[0].capabilities.send, false);

  const secondAccounts = await provider.listAccounts({ limit: 1, cursor: firstAccounts.nextCursor });
  assert.equal(secondAccounts.items.length, 1);
  assert.equal(secondAccounts.nextCursor, null);

  const accountId = firstAccounts.items[0].id;
  const folderPage = await provider.listFolders({ accountId, limit: 10 });
  assert.ok(folderPage.items.some((folder) => folder.system === 'inbox'));
  assertSafeTrace(folderPage.traceRef);

  const firstSearch = await provider.search({ accountId, query: 'follow-up', limit: 1 });
  assert.equal(firstSearch.items.length, 1);
  assert.ok(firstSearch.nextCursor);
  assert.equal(firstSearch.items[0].accountId, accountId);
  assert.ok(firstSearch.items[0].providerMessageId);
  assert.equal(Object.hasOwn(firstSearch.items[0].attachmentRefs[0] || {}, 'content'), false);
  assertSafeTrace(firstSearch.traceRef);

  const secondSearch = await provider.search({ accountId, query: 'follow-up', limit: 1, cursor: firstSearch.nextCursor });
  assert.equal(secondSearch.items.length, 1);
  assert.equal(secondSearch.nextCursor, null);
  assert.equal(secondSearch.items[0].accountId, accountId);

  const secondarySearch = await provider.search({ accountId: 'account_fake_secondary', query: 'invoice', limit: 5 });
  assert.equal(secondarySearch.items.length, 1);
  assert.equal(secondarySearch.items[0].accountId, 'account_fake_secondary');

  const message = await provider.getMessage({ accountId, messageId: firstSearch.items[0].id });
  assert.equal(message.message.id, firstSearch.items[0].id);
  assert.ok(message.message.body.text);
  assertSafeTrace(message.traceRef);

  const thread = await provider.getThread({ accountId, threadId: message.message.threadId });
  assert.equal(thread.thread.messageIds.length, thread.messages.length);
  assert.deepEqual(thread.messages.map((item) => item.id), thread.thread.messageIds);
  assertSafeTrace(thread.traceRef);

  const draft = await provider.createDraft({
    accountId,
    threadId: message.message.threadId,
    recipients: { to: [{ name: 'Synthetic Sender', address: 'sender@synthetic.test' }] },
    subject: 'Synthetic draft subject',
    body: 'Synthetic draft body'
  });
  assert.equal(draft.draft.isDraft, true);
  assert.equal(draft.draft.accountId, accountId);
  assertSafeTrace(draft.traceRef);

  const health = await provider.health();
  assert.equal(health.status, 'ok');
  assertSafeTrace(health.traceRef);
  const capabilities = await provider.capabilities({ accountId });
  assert.equal(capabilities.capabilities.threadSupport, true);
  assert.equal(capabilities.capabilities.send, false);

  await expectProviderError(
    () => provider.listFolders({ limit: 5 }),
    'invalid_request'
  );
  await expectProviderError(
    () => provider.search({ accountId, query: 'synthetic', limit: 51 }),
    'invalid_request'
  );
  await expectProviderError(
    () => provider.search({ accountId, query: 'synthetic', cursor: 'not-a-cursor' }),
    'invalid_request'
  );
  await expectProviderError(
    () => provider.getMessage({ accountId: 'account_fake_secondary', messageId: message.message.id }),
    'not_found'
  );
  await expectProviderError(
    () => provider.sendApprovedDraft({ accountId, draftId: draft.draft.id, approvalId: 'approval-synthetic' }),
    'not_supported'
  );

  const fixtureFiles = fs.readdirSync(path.join(process.cwd(), 'fixtures')).filter((file) => file !== 'README.md');
  assert.deepEqual(fixtureFiles, []);
  await testGmailAdapter();
  await testOutlookAdapter();
  await testImapAndYahooAdapters();
}

await run();
console.log('EmailProvider contract tests passed; fake, Gmail, Outlook, Yahoo and IMAP adapters use normalized mail, bounded pagination and safe errors.');
