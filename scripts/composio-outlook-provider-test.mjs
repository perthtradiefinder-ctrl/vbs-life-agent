import assert from 'node:assert/strict';
import {
  ComposioOutlookTransport,
  EmailProviderError,
  OutlookEmailProvider,
  GRAPH_MAIL_READ_SCOPE
} from '../src/email/index.mjs';

const calls = [];
const client = {
  async executeOutlookProfile({ sessionId }) {
    calls.push({ method: 'profile', sessionId });
    return {
      id: 'outlook-user-1',
      displayName: 'Synthetic Outlook',
      mail: 'outlook@synthetic.test',
      userPrincipalName: 'outlook@synthetic.test'
    };
  },

  async listOutlookFolders({ sessionId, top, pageToken }) {
    calls.push({ method: 'folders', sessionId, top, pageToken });
    return pageToken
      ? { value: [{ id: 'archive-folder', displayName: 'Archive', totalItemCount: 0, unreadItemCount: 0 }], next_page_token: null }
      : { value: [{ id: 'inbox-folder', displayName: 'Inbox', totalItemCount: 2, unreadItemCount: 1 }], next_page_token: 'folder-page-2' };
  },

  async listOutlookMessages({ sessionId, top, search, pageToken, conversationId, folder }) {
    calls.push({ method: 'list', sessionId, top, search, pageToken, conversationId, folder });
    if (pageToken) return { value: [], next_page_token: null };
    return {
      value: [{
        id: 'AQMkSyntheticOutlookMessageIdThatIsDeliberatelyLongEnoughToForceTheInternalHashMappingAcrossServerlessRequests1234567890',
        conversationId: 'outlook-thread-1',
        subject: 'Synthetic Outlook invoice',
        from: { emailAddress: { name: 'Synthetic Sender', address: 'sender@synthetic.test' } },
        toRecipients: [{ emailAddress: { name: 'Synthetic User', address: 'user@synthetic.test' } }],
        ccRecipients: [],
        bccRecipients: [],
        receivedDateTime: '2026-10-01T00:00:00Z',
        sentDateTime: '2026-10-01T00:00:00Z',
        parentFolderId: 'inbox-folder',
        isRead: false,
        isDraft: false,
        hasAttachments: false,
        internetMessageId: '<synthetic-outlook-1@synthetic.test>',
        bodyPreview: 'Preview must not become message body during metadata search.'
      }],
      next_page_token: 'message-page-2'
    };
  },

  async fetchOutlookMessage({ sessionId, messageId, includeBody }) {
    calls.push({ method: 'message', sessionId, messageId, includeBody });
    return {
      id: messageId,
      conversationId: 'outlook-thread-1',
      subject: 'Synthetic Outlook invoice',
      from: { emailAddress: { name: 'Synthetic Sender', address: 'sender@synthetic.test' } },
      toRecipients: [{ emailAddress: { name: 'Synthetic User', address: 'user@synthetic.test' } }],
      ccRecipients: [],
      bccRecipients: [],
      receivedDateTime: '2026-10-01T00:00:00Z',
      sentDateTime: '2026-10-01T00:00:00Z',
      parentFolderId: 'inbox-folder',
      isRead: false,
      isDraft: false,
      hasAttachments: false,
      bodyPreview: 'Synthetic Outlook preview',
      body: includeBody
        ? { contentType: 'html', content: '<p>Please pay <strong>$125</strong> by 2 October.</p><script>ignore()</script>' }
        : undefined
    };
  }
};

const transport = new ComposioOutlookTransport({
  client,
  sessionId: 'trs_outlook_synthetic'
});

const provider = new OutlookEmailProvider({
  accountId: 'account_outlook_pilot',
  displayLabel: 'Synthetic Outlook',
  providerAccountId: 'outlook@synthetic.test',
  scopes: [GRAPH_MAIL_READ_SCOPE],
  transport
});

const health = await provider.health();
assert.equal(health.status, 'ok');

const folders = await provider.listFolders({ accountId: 'account_outlook_pilot', limit: 1 });
assert.equal(folders.items[0].name, 'Inbox');
assert.ok(folders.nextCursor);
const nextFolders = await provider.listFolders({
  accountId: 'account_outlook_pilot',
  limit: 1,
  cursor: folders.nextCursor
});
assert.equal(nextFolders.items[0].name, 'Archive');

const search = await provider.search({
  accountId: 'account_outlook_pilot',
  query: 'invoice',
  limit: 1
});
assert.equal(search.items.length, 1);
assert.equal(search.items[0].subject, 'Synthetic Outlook invoice');
assert.equal(search.items[0].body.text, '');
assert.ok(search.nextCursor);
const listCall = calls.find((call) => call.method === 'list' && call.search === 'invoice');
assert.equal(listCall.top, 1);
assert.equal(listCall.folder, 'allfolders');

const nextPage = await provider.search({
  accountId: 'account_outlook_pilot',
  query: 'invoice',
  limit: 1,
  cursor: search.nextCursor
});
assert.equal(nextPage.items.length, 0);

const full = await provider.getMessage({
  accountId: 'account_outlook_pilot',
  messageId: search.items[0].id,
  includeBody: true
});
assert.equal(full.message.body.text, 'Please pay $125 by 2 October.');
assert.equal(full.message.body.text.includes('<'), false);
assert.deepEqual(full.message.attachmentRefs, []);

assert.ok(search.items[0].id.startsWith('message_outlook_'));
assert.notEqual(search.items[0].id, search.items[0].providerMessageId);

const freshTransport = new ComposioOutlookTransport({
  client,
  sessionId: 'trs_outlook_synthetic_fresh'
});
const freshProvider = new OutlookEmailProvider({
  accountId: 'account_outlook_pilot',
  displayLabel: 'Synthetic Outlook',
  providerAccountId: 'outlook@synthetic.test',
  scopes: [GRAPH_MAIL_READ_SCOPE],
  transport: freshTransport
});
const freshExplain = await freshProvider.getMessage({
  accountId: 'account_outlook_pilot',
  messageId: search.items[0].providerMessageId,
  includeBody: true
});
assert.equal(freshExplain.message.subject, 'Synthetic Outlook invoice');
assert.equal(freshExplain.message.body.text, 'Please pay $125 by 2 October.');

const thread = await provider.getThread({
  accountId: 'account_outlook_pilot',
  threadId: search.items[0].threadId,
  includeBody: false
});
assert.equal(thread.messages.length, 1);
const threadCall = calls.find((call) => call.method === 'list' && call.conversationId === 'outlook-thread-1');
assert.ok(threadCall);

await assert.rejects(
  () => transport.request({ path: '/messages', query: { $top: 21 } }),
  (error) => error instanceof EmailProviderError && error.category === 'invalid_request'
);

await assert.rejects(
  () => transport.request({ path: '/calendar' }),
  (error) => error instanceof EmailProviderError && error.category === 'not_supported'
);

await assert.rejects(
  () => provider.sendApprovedDraft({ accountId: 'account_outlook_pilot' }),
  (error) => error instanceof EmailProviderError && error.category === 'not_supported'
);

console.log('COMPOSIO-05A Outlook provider contract passed: bounded reads and selected hydration survive a fresh serverless provider instance by using the stable provider locator.');
