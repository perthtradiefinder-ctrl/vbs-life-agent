const READ_CAPABILITIES = Object.freeze({
  read: true,
  metadataSearch: true,
  fullSearch: true,
  draft: true,
  send: false,
  folders: true,
  threadSupport: true,
  attachmentMetadata: true
});

export const FAKE_EMAIL_FIXTURES = Object.freeze({
  accounts: [
    {
      id: 'account_fake_primary',
      providerType: 'fake',
      providerAccountId: 'fake-account-primary',
      displayLabel: 'Synthetic primary mailbox',
      connectionState: 'connected',
      capabilities: READ_CAPABILITIES
    },
    {
      id: 'account_fake_secondary',
      providerType: 'fake',
      providerAccountId: 'fake-account-secondary',
      displayLabel: 'Synthetic secondary mailbox',
      connectionState: 'connected',
      capabilities: READ_CAPABILITIES
    }
  ],
  folders: [
    { id: 'folder_fake_primary_inbox', accountId: 'account_fake_primary', name: 'Inbox', system: 'inbox' },
    { id: 'folder_fake_primary_drafts', accountId: 'account_fake_primary', name: 'Drafts', system: 'drafts' },
    { id: 'folder_fake_secondary_inbox', accountId: 'account_fake_secondary', name: 'Inbox', system: 'inbox' }
  ],
  messages: [
    {
      id: 'message_fake_primary_1',
      accountId: 'account_fake_primary',
      providerMessageId: 'fake-message-primary-1',
      threadId: 'thread_fake_primary_1',
      providerThreadId: 'fake-thread-primary-1',
      sender: { name: 'Synthetic Sender', address: 'sender@synthetic.test' },
      recipients: { to: [{ name: 'Synthetic User', address: 'user@synthetic.test' }] },
      subject: 'Synthetic appointment follow-up',
      body: { text: 'Synthetic message body for bounded provider contract tests.', htmlAvailable: false },
      attachmentRefs: [{ id: 'attachment_fake_primary_1', filename: 'synthetic-agenda.txt', mediaType: 'text/plain', size: 128, providerAttachmentId: 'fake-attachment-1' }],
      timestamp: '2026-09-28T08:00:00.000Z',
      folder: { id: 'folder_fake_primary_inbox', accountId: 'account_fake_primary', name: 'Inbox', system: 'inbox' },
      readState: 'unread'
    },
    {
      id: 'message_fake_primary_2',
      accountId: 'account_fake_primary',
      providerMessageId: 'fake-message-primary-2',
      threadId: 'thread_fake_primary_1',
      providerThreadId: 'fake-thread-primary-1',
      sender: { name: 'Synthetic User', address: 'user@synthetic.test' },
      recipients: { to: [{ name: 'Synthetic Sender', address: 'sender@synthetic.test' }] },
      subject: 'Re: Synthetic appointment follow-up',
      body: { text: 'Synthetic reply body for thread ordering tests.', htmlAvailable: false },
      attachmentRefs: [],
      timestamp: '2026-09-28T09:00:00.000Z',
      folder: { id: 'folder_fake_primary_inbox', accountId: 'account_fake_primary', name: 'Inbox', system: 'inbox' },
      readState: 'read'
    },
    {
      id: 'message_fake_secondary_1',
      accountId: 'account_fake_secondary',
      providerMessageId: 'fake-message-secondary-1',
      threadId: 'thread_fake_secondary_1',
      providerThreadId: 'fake-thread-secondary-1',
      sender: { name: 'Synthetic Office', address: 'office@synthetic.test' },
      recipients: { to: [{ name: 'Synthetic User', address: 'user@synthetic.test' }] },
      subject: 'Synthetic invoice reference',
      body: { text: 'Synthetic secondary-account body for account scoping tests.', htmlAvailable: false },
      attachmentRefs: [],
      timestamp: '2026-09-27T10:00:00.000Z',
      folder: { id: 'folder_fake_secondary_inbox', accountId: 'account_fake_secondary', name: 'Inbox', system: 'inbox' },
      readState: 'unread'
    }
  ],
  threads: [
    {
      id: 'thread_fake_primary_1',
      accountId: 'account_fake_primary',
      providerThreadId: 'fake-thread-primary-1',
      messageIds: ['message_fake_primary_1', 'message_fake_primary_2'],
      subject: 'Synthetic appointment follow-up'
    },
    {
      id: 'thread_fake_secondary_1',
      accountId: 'account_fake_secondary',
      providerThreadId: 'fake-thread-secondary-1',
      messageIds: ['message_fake_secondary_1'],
      subject: 'Synthetic invoice reference'
    }
  ]
});
