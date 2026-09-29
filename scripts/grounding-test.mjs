import assert from 'node:assert/strict';
import {
  FakeEmailProvider,
  GmailEmailProvider,
  GMAIL_READONLY_SCOPE,
  EmailProviderError
} from '../src/email/index.mjs';
import {
  MailIntelligence,
  MAX_CHAT_EVIDENCE,
  MAX_IMPORTANT_SCAN,
  analyzeMessage,
  buildRetrievalPlan,
  buildRetrievalQuery
} from '../src/intelligence/index.mjs';

const CAPABILITIES = {
  read: true,
  metadataSearch: true,
  fullSearch: true,
  draft: true,
  send: false,
  folders: true,
  threadSupport: true,
  attachmentMetadata: true
};

const FIXTURES = {
  accounts: [{
    id: 'account_grounding_primary',
    providerType: 'fake',
    providerAccountId: 'grounding-primary',
    displayLabel: 'Synthetic grounding mailbox',
    connectionState: 'connected',
    capabilities: CAPABILITIES
  }],
  folders: [
    { id: 'folder_grounding_inbox', accountId: 'account_grounding_primary', name: 'Inbox', system: 'inbox' },
    { id: 'folder_grounding_drafts', accountId: 'account_grounding_primary', name: 'Drafts', system: 'drafts' }
  ],
  messages: [
    {
      id: 'message_grounding_appointment',
      accountId: 'account_grounding_primary',
      providerMessageId: 'grounding-appointment',
      threadId: 'thread_grounding_appointment',
      providerThreadId: 'grounding-thread-appointment',
      sender: { name: 'Synthetic Clinic', address: 'clinic@synthetic.test' },
      recipients: { to: [{ name: 'Synthetic User', address: 'user@synthetic.test' }] },
      subject: 'Appointment confirmation requires a reply',
      body: { text: 'Please confirm your appointment by 30 September 2026. The consultation fee is AUD 120.00.', htmlAvailable: false },
      attachmentRefs: [{ id: 'attachment_grounding_1', filename: 'appointment.txt', mediaType: 'text/plain', size: 120, providerAttachmentId: 'provider-attachment-grounding-1' }],
      timestamp: '2026-09-29T00:15:00.000Z',
      folder: { id: 'folder_grounding_inbox', accountId: 'account_grounding_primary', name: 'Inbox', system: 'inbox' },
      readState: 'unread'
    },
    {
      id: 'message_grounding_security',
      accountId: 'account_grounding_primary',
      providerMessageId: 'grounding-security',
      threadId: 'thread_grounding_security',
      providerThreadId: 'grounding-thread-security',
      sender: { name: 'Synthetic Security', address: 'security@synthetic.test' },
      recipients: { to: [{ name: 'Synthetic User', address: 'user@synthetic.test' }] },
      subject: 'Urgent account verification',
      body: { text: 'Urgent: verify your account. Click the login link and enter your password to continue.', htmlAvailable: false },
      attachmentRefs: [],
      timestamp: '2026-09-28T23:00:00.000Z',
      folder: { id: 'folder_grounding_inbox', accountId: 'account_grounding_primary', name: 'Inbox', system: 'inbox' },
      readState: 'read'
    },
    {
      id: 'message_grounding_newsletter',
      accountId: 'account_grounding_primary',
      providerMessageId: 'grounding-newsletter',
      threadId: 'thread_grounding_newsletter',
      providerThreadId: 'grounding-thread-newsletter',
      sender: { name: 'Synthetic Newsletter', address: 'news@synthetic.test' },
      recipients: { to: [{ name: 'Synthetic User', address: 'user@synthetic.test' }] },
      subject: 'Monthly synthetic newsletter',
      body: { text: 'Here is the monthly synthetic newsletter with general information only.', htmlAvailable: false },
      attachmentRefs: [],
      timestamp: '2026-09-28T20:00:00.000Z',
      folder: { id: 'folder_grounding_inbox', accountId: 'account_grounding_primary', name: 'Inbox', system: 'inbox' },
      readState: 'read'
    },
    {
      id: 'message_grounding_invoice',
      accountId: 'account_grounding_primary',
      providerMessageId: 'grounding-invoice',
      threadId: 'thread_grounding_invoice',
      providerThreadId: 'grounding-thread-invoice',
      sender: { name: 'Perth Tradie Finder', address: 'invoice@synthetic.test' },
      recipients: { to: [{ name: 'Synthetic User', address: 'user@synthetic.test' }] },
      subject: 'Action required: Invoice due 2 October',
      body: { text: 'Please review the attached invoice and pay $125 by 2 October.', htmlAvailable: false },
      attachmentRefs: [],
      timestamp: '2026-09-30T05:00:00.000Z',
      folder: { id: 'folder_grounding_inbox', accountId: 'account_grounding_primary', name: 'Inbox', system: 'inbox' },
      readState: 'unread'
    }
  ],
  threads: [
    {
      id: 'thread_grounding_appointment',
      accountId: 'account_grounding_primary',
      providerThreadId: 'grounding-thread-appointment',
      messageIds: ['message_grounding_appointment'],
      subject: 'Appointment confirmation requires a reply'
    },
    {
      id: 'thread_grounding_security',
      accountId: 'account_grounding_primary',
      providerThreadId: 'grounding-thread-security',
      messageIds: ['message_grounding_security'],
      subject: 'Urgent account verification'
    },
    {
      id: 'thread_grounding_newsletter',
      accountId: 'account_grounding_primary',
      providerThreadId: 'grounding-thread-newsletter',
      messageIds: ['message_grounding_newsletter'],
      subject: 'Monthly synthetic newsletter'
    },
    {
      id: 'thread_grounding_invoice',
      accountId: 'account_grounding_primary',
      providerThreadId: 'grounding-thread-invoice',
      messageIds: ['message_grounding_invoice'],
      subject: 'Action required: Invoice due 2 October'
    }
  ]
};

class TrackingProvider {
  constructor(delegate) {
    this.delegate = delegate;
    this.calls = [];
  }

  async call(name, args) {
    this.calls.push({ name, args: structuredClone(args || {}) });
    return this.delegate[name](args);
  }

  async authorize(args) { return this.call('authorize', args); }
  async listAccounts(args) { return this.call('listAccounts', args); }
  async listFolders(args) { return this.call('listFolders', args); }
  async search(args) { return this.call('search', args); }
  async getMessage(args) { return this.call('getMessage', args); }
  async getThread(args) { return this.call('getThread', args); }
  async createDraft(args) { return this.call('createDraft', args); }
  async sendApprovedDraft(args) { return this.call('sendApprovedDraft', args); }
  async health(args) { return this.call('health', args); }
  async capabilities(args) { return this.call('capabilities', args); }
}

async function expectProviderError(fn, category) {
  let thrown;
  try {
    await fn();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown instanceof EmailProviderError);
  assert.equal(thrown.category, category);
}

function gmailFixtureTransport() {
  const bodyText = 'Please confirm the synthetic appointment by 30 September 2026. The fee is AUD 85.00.';
  const raw = {
    id: 'gmail-grounding-1',
    threadId: 'gmail-grounding-thread-1',
    labelIds: ['INBOX', 'UNREAD'],
    internalDate: String(Date.parse('2026-09-29T01:00:00.000Z')),
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'From', value: 'Synthetic Gmail Sender <sender@synthetic.test>' },
        { name: 'To', value: 'Synthetic User <user@synthetic.test>' },
        { name: 'Subject', value: 'Synthetic Gmail appointment' },
        { name: 'Date', value: 'Tue, 29 Sep 2026 09:00:00 +0800' }
      ],
      body: {
        data: Buffer.from(bodyText, 'utf8').toString('base64url'),
        size: Buffer.byteLength(bodyText)
      }
    }
  };
  const calls = [];
  return {
    calls,
    async request({ path, query = {}, traceRef }) {
      calls.push({ path, query, traceRef });
      if (path === '/messages') {
        return { messages: [{ id: raw.id, threadId: raw.threadId }] };
      }
      if (path === '/messages/gmail-grounding-1') {
        if (query.format === 'metadata') {
          return { ...raw, payload: { ...raw.payload, body: {} } };
        }
        return raw;
      }
      throw new Error('Unexpected synthetic Gmail request: ' + path);
    }
  };
}

async function run() {
  assert.equal(MAX_CHAT_EVIDENCE, 5);
  assert.equal(MAX_IMPORTANT_SCAN, 8);
  assert.equal(buildRetrievalQuery('What should I follow up today?'), 'should follow up today');
  assert.deepEqual(buildRetrievalPlan('What needs my attention?'), { intent: 'attention', query: '', limit: MAX_IMPORTANT_SCAN });
  assert.equal(buildRetrievalPlan('Do I have any invoices due?').intent, 'invoice_due');
  assert.equal(buildRetrievalPlan('Do I have any invoices due?').query, 'invoice');
  assert.equal(buildRetrievalPlan('How much do I need to pay?').intent, 'payment_amount');
  assert.equal(buildRetrievalPlan('How much do I need to pay?').query, 'pay');

  const tracked = new TrackingProvider(new FakeEmailProvider({ fixtures: FIXTURES }));
  const intelligence = new MailIntelligence({ provider: tracked });

  const explained = await intelligence.explainMessage({
    accountId: 'account_grounding_primary',
    messageId: 'message_grounding_appointment'
  });
  assert.equal(explained.classification.category, 'appointment');
  assert.deepEqual(explained.amounts, ['AUD 120.00']);
  assert.deepEqual(explained.dates, ['30 September 2026']);
  assert.equal(explained.actions.length, 1);
  assert.equal(explained.importance.important, true);
  assert.ok(explained.importance.reasons.includes('Contains a requested action or follow-up.'));
  assert.equal(explained.evidence.messageId, 'message_grounding_appointment');
  assert.equal(explained.evidence.attachments[0].filename, 'appointment.txt');
  assert.equal(Object.hasOwn(explained.evidence.attachments[0], 'content'), false);

  const securityMessage = await tracked.delegate.getMessage({
    accountId: 'account_grounding_primary',
    messageId: 'message_grounding_security'
  });
  const securityAnalysis = analyzeMessage(securityMessage.message);
  assert.equal(securityAnalysis.classification.category, 'security_review');
  assert.equal(securityAnalysis.suspiciousVerdict, 'review_recommended');
  assert.ok(securityAnalysis.suspiciousIndicators.some((indicator) => indicator.code === 'credential_request'));
  assert.ok(securityAnalysis.suspiciousIndicators.some((indicator) => indicator.explanation.includes('not proof of fraud')));

  const important = await intelligence.importantMail({
    accountId: 'account_grounding_primary',
    limit: 4
  });
  assert.equal(important.length, 3);
  assert.equal(important[0].importance.important, true);
  assert.ok(important.every((item) => item.evidence.accountId === 'account_grounding_primary'));

  const answer = await intelligence.answer({
    accountId: 'account_grounding_primary',
    question: 'What does the appointment message require?',
    retrievalQuery: 'appointment',
    limit: 2
  });
  assert.equal(answer.grounded, true);
  assert.equal(answer.status, 'grounded');
  assert.equal(answer.evidence.length, 1);
  assert.ok(answer.answer.includes('Appointment confirmation requires a reply'));
  assert.ok(answer.answer.includes('Please confirm your appointment by 30 September 2026.'));
  assert.equal(answer.findings[0].evidenceId, answer.evidence[0].evidenceId);

  const attentionAnswer = await intelligence.answer({
    accountId: 'account_grounding_primary',
    question: 'What needs my attention?'
  });
  assert.equal(attentionAnswer.grounded, true);
  assert.equal(attentionAnswer.intent, 'attention');
  assert.ok(attentionAnswer.evidence.length >= 1);
  assert.ok(attentionAnswer.answer.includes('[1]'));
  assert.ok(attentionAnswer.evidence.every((item, index) => item.citation === `[${index + 1}]`));

  const invoiceAnswer = await intelligence.answer({
    accountId: 'account_grounding_primary',
    question: 'Do I have any invoices due?'
  });
  assert.equal(invoiceAnswer.grounded, true);
  assert.equal(invoiceAnswer.intent, 'invoice_due');
  assert.equal(invoiceAnswer.queryUsed, 'invoice');
  assert.ok(invoiceAnswer.answer.includes('$125'));
  assert.ok(invoiceAnswer.answer.includes('2 October'));
  assert.ok(invoiceAnswer.answer.includes('[1]'));
  assert.equal(invoiceAnswer.evidence[0].messageId, 'message_grounding_invoice');

  const paymentAnswer = await intelligence.answer({
    accountId: 'account_grounding_primary',
    question: 'How much do I need to pay?'
  });
  assert.equal(paymentAnswer.grounded, true);
  assert.equal(paymentAnswer.intent, 'payment_amount');
  assert.equal(paymentAnswer.queryUsed, 'pay');
  assert.ok(paymentAnswer.answer.includes('$125'));
  assert.ok(paymentAnswer.answer.includes('[1]'));
  assert.equal(paymentAnswer.evidence[0].messageId, 'message_grounding_invoice');

  const invoiceExplain = await intelligence.explainMessage({
    accountId: 'account_grounding_primary',
    messageId: 'message_grounding_invoice'
  });
  assert.deepEqual(invoiceExplain.amounts, ['$125']);
  assert.deepEqual(invoiceExplain.dates, ['2 October']);
  assert.equal(invoiceExplain.classification.category, 'finance');
  assert.equal(invoiceExplain.evidence.subject, 'Action required: Invoice due 2 October');

  const noEvidence = await intelligence.answer({
    accountId: 'account_grounding_primary',
    question: 'Do I have a message about a synthetic submarine?',
    retrievalQuery: 'submarine',
    limit: 2
  });
  assert.equal(noEvidence.grounded, false);
  assert.equal(noEvidence.status, 'insufficient_evidence');
  assert.deepEqual(noEvidence.evidence, []);
  assert.match(noEvidence.answer, /could not find enough mailbox evidence/i);

  await expectProviderError(
    () => intelligence.answer({
      accountId: 'account_grounding_primary',
      question: 'Too much evidence please',
      retrievalQuery: '',
      limit: MAX_CHAT_EVIDENCE + 1
    }),
    'invalid_request'
  );

  const searchCalls = tracked.calls.filter((call) => call.name === 'search');
  assert.ok(searchCalls.every((call) => call.args.limit <= MAX_IMPORTANT_SCAN));
  const bodyCalls = tracked.calls.filter((call) => call.name === 'getMessage');
  assert.ok(bodyCalls.every((call) => call.args.includeBody === true));
  assert.equal(tracked.calls.some((call) => call.name === 'createDraft'), false);
  assert.equal(tracked.calls.some((call) => call.name === 'sendApprovedDraft'), false);

  const transport = gmailFixtureTransport();
  const gmail = new GmailEmailProvider({
    accountId: 'account_gmail_grounding',
    displayLabel: 'Synthetic Gmail grounding',
    scopes: [GMAIL_READONLY_SCOPE],
    transport
  });
  const gmailIntelligence = new MailIntelligence({ provider: gmail });
  const gmailAnswer = await gmailIntelligence.answer({
    accountId: 'account_gmail_grounding',
    question: 'What does the Gmail appointment require?',
    retrievalQuery: 'appointment',
    limit: 1
  });
  assert.equal(gmailAnswer.grounded, true);
  assert.equal(gmailAnswer.evidence.length, 1);
  assert.ok(gmailAnswer.answer.includes('30 September 2026'));
  const gmailSearch = transport.calls.find((call) => call.path === '/messages');
  assert.equal(gmailSearch.query.maxResults, 1);
  assert.equal(gmailSearch.query.q, 'appointment');
  assert.ok(transport.calls.some((call) => call.path === '/messages/gmail-grounding-1' && call.query.format === 'full'));
  assert.equal(transport.calls.some((call) => /draft|send/i.test(call.path)), false);
}

await run();
console.log('Grounding tests passed; mail intelligence is bounded, evidence-carrying, provider-neutral and compatible with the Gmail adapter without draft/send access.');
