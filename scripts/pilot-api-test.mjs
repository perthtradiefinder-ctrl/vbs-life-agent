import assert from 'node:assert/strict';
import { FakeEmailProvider } from '../src/email/fake-provider.mjs';
import { createPilotProvider, handlePilotRequest } from '../src/server/pilot-runtime.mjs';
import { SESSION_COOKIE_NAME, SessionStore } from '../src/server/security/session-store.mjs';

const provider = new FakeEmailProvider();
const base = 'https://pilot.synthetic.test/api/pilot';
const read = (response) => response.json();
const sessions = new SessionStore({
  secret: 'synthetic-session-secret-with-sufficient-length',
  idFactory: () => 'synthetic-pilot-session-id'
});
const session = sessions.create({ userId: 'synthetic-user' });
const sessionCookie = `${SESSION_COOKIE_NAME}=${session.token}`;
const authenticated = async (request) => sessions.readFromCookie(request.headers.get('cookie'));
const authenticatedRequest = (path, init = {}) => new Request(base + path, {
  ...init,
  headers: { ...(init.headers || {}), cookie: sessionCookie }
});

const providerCalls = { health: 0, search: 0, getMessage: 0 };
const guardedProvider = {
  async health() { providerCalls.health += 1; return { status: 'ok' }; },
  async search() { providerCalls.search += 1; return { items: [], nextCursor: null }; },
  async getMessage() { providerCalls.getMessage += 1; throw new Error('Anonymous request reached provider.'); }
};
const anonymousRequests = [
  new Request(base + '/status'),
  new Request(base + '/mail'),
  new Request(base + '/important'),
  new Request(base + '/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'appointment' })
  }),
  new Request(base + '/explain?messageId=message_fake_primary_1'),
  new Request(base + '/reply/history'),
  new Request(base + '/reply/audit'),
  new Request(base + '/outlook/status'),
  new Request(base + '/outlook/mail'),
  new Request(base + '/outlook/important'),
  new Request(base + '/outlook/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'appointment' })
  }),
  new Request(base + '/outlook/explain?messageId=message_fake_primary_1'),
  new Request(base + '/outlook/doctor?messageId=message_fake_primary_1')
];

for (const request of anonymousRequests) {
  const denied = await handlePilotRequest(request, { provider: guardedProvider, accountId: 'account_fake_primary' });
  assert.equal(denied.status, 401);
  assert.deepEqual(await read(denied), { error: 'authentication_required' });
  assert.equal(denied.headers.get('cache-control'), 'no-store');
}
assert.deepEqual(providerCalls, { health: 0, search: 0, getMessage: 0 });

const tampered = await handlePilotRequest(new Request(base + '/status', {
  headers: { cookie: `${sessionCookie}tampered` }
}), { provider: guardedProvider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(tampered.status, 401);
assert.deepEqual(providerCalls, { health: 0, search: 0, getMessage: 0 });

const configuredProvider = createPilotProvider({
  env: { GMAIL_LIVE_ACCESS_TOKEN: 'synthetic-access-token' },
  fetchImpl: async () => { throw new Error('Network must not be called while constructing the provider.'); }
});
assert.ok(configuredProvider, 'Configured Gmail credentials should construct the pilot provider.');
assert.equal((await configuredProvider.capabilities({ accountId: 'account_gmail_pilot' })).accountId, 'account_gmail_pilot');


const replyCalls = [];
const replyWorkflow = {
  async prepare({ messageId, actorId }) {
    replyCalls.push({ method: 'prepare', messageId, actorId });
    return {
      id: 'reply_synthetic',
      sourceMessageId: messageId,
      recipients: { to: [{ address: 'synthetic@example.test' }], cc: [], bcc: [] },
      subject: '',
      body: 'Synthetic draft',
      threadId: 'thread_synthetic',
      contentHash: 'a'.repeat(64),
      version: 1,
      state: 'DRAFTED',
      approvalId: null,
      updatedAt: 1
    };
  },
  async listSentHistory({ limit }) {
    replyCalls.push({ method: 'history', limit });
    return [{
      auditEventId: 'audit_sent_1',
      sentAt: 2,
      actorId: 'synthetic-user',
      approvedBy: 'synthetic-user',
      approvedAt: 1,
      draftId: 'reply_synthetic',
      approvalId: 'approval_synthetic',
      sourceMessageId: 'message_fake_primary_1',
      contentHash: 'b'.repeat(64),
      providerMessageId: 'provider_message_1',
      providerThreadId: 'provider_thread_1',
      result: 'SENT'
    }];
  },
  async listAudit({ limit, draftId, approvalId }) {
    replyCalls.push({ method: 'audit', limit, draftId, approvalId });
    return [{
      id: 'audit_1',
      eventType: 'APPROVAL_GRANTED',
      actorId: 'synthetic-user',
      occurredAt: 1,
      draftId: 'reply_synthetic',
      approvalId: 'approval_synthetic',
      sourceMessageId: 'message_fake_primary_1',
      contentHash: 'b'.repeat(64),
      draftVersion: 1,
      state: 'APPROVED',
      approvedBy: 'synthetic-user',
      approvedAt: 1,
      providerMessageId: null,
      providerThreadId: null,
      errorCode: null
    }];
  }
};

let response = await handlePilotRequest(authenticatedRequest('/status'), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(response.status, 200);
assert.equal((await read(response)).status, 'connected');

response = await handlePilotRequest(authenticatedRequest('/mail'), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
const mail = await read(response);
assert.equal(response.status, 200);
assert.equal(mail.items.length, 2);
assert.equal(JSON.stringify(mail).includes('Synthetic message body'), false);

response = await handlePilotRequest(authenticatedRequest('/important'), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(response.status, 200);
assert.ok(Array.isArray((await read(response)).items));

response = await handlePilotRequest(authenticatedRequest('/ask', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ question: 'appointment' })
}), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(response.status, 200);
assert.equal((await read(response)).grounded, true);

response = await handlePilotRequest(authenticatedRequest('/explain?messageId=message_fake_primary_1'), { provider, accountId: 'account_fake_primary', authenticate: authenticated });
assert.equal(response.status, 200);
assert.equal((await read(response)).evidence.messageId, 'message_fake_primary_1');

response = await handlePilotRequest(authenticatedRequest('/outlook/status'), {
  outlookProvider: provider,
  outlookAccountId: 'account_fake_primary',
  authenticate: authenticated
});
assert.equal(response.status, 200);
const outlookStatusPayload = await read(response);
assert.equal(outlookStatusPayload.provider, 'outlook');
assert.equal(outlookStatusPayload.status, 'connected');

response = await handlePilotRequest(authenticatedRequest('/outlook/mail'), {
  outlookProvider: provider,
  outlookAccountId: 'account_fake_primary',
  authenticate: authenticated
});
assert.equal(response.status, 200);
const outlookMail = await read(response);
assert.equal(outlookMail.provider, 'outlook');
assert.equal(outlookMail.items.length, 2);
assert.ok(typeof outlookMail.items[0].explainId === 'string' && outlookMail.items[0].explainId.length > 0);
assert.notEqual(outlookMail.items[0].explainId, outlookMail.items[0].id);
assert.equal(JSON.stringify(outlookMail).includes('Synthetic message body'), false);

response = await handlePilotRequest(authenticatedRequest('/outlook/important'), {
  outlookProvider: provider,
  outlookAccountId: 'account_fake_primary',
  authenticate: authenticated
});
assert.equal(response.status, 200);
const outlookImportant = await read(response);
assert.ok(Array.isArray(outlookImportant.items));
if (outlookImportant.items.length > 0) {
  assert.ok(typeof outlookImportant.items[0].evidence.explainId === 'string' && outlookImportant.items[0].evidence.explainId.length > 0);
}

response = await handlePilotRequest(authenticatedRequest('/outlook/ask', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ question: 'appointment' })
}), {
  outlookProvider: provider,
  outlookAccountId: 'account_fake_primary',
  authenticate: authenticated
});
assert.equal(response.status, 200);
const outlookAsk = await read(response);
assert.equal(outlookAsk.grounded, true);
assert.ok(outlookAsk.evidence.every((item) => typeof item.explainId === 'string' && item.explainId.length > 0));

response = await handlePilotRequest(authenticatedRequest('/outlook/explain?messageId=message_fake_primary_1'), {
  outlookProvider: provider,
  outlookAccountId: 'account_fake_primary',
  authenticate: authenticated
});
assert.equal(response.status, 200);
assert.equal((await read(response)).evidence.messageId, 'message_fake_primary_1');

response = await handlePilotRequest(authenticatedRequest('/outlook/doctor?messageId=message_fake_primary_1'), {
  outlookProvider: provider,
  outlookAccountId: 'account_fake_primary',
  outlookDoctor: async ({ messageId, actorId }) => ({
    status: 'ready',
    recommendation: 'controlled_send_candidate',
    checks: {
      session: { state: 'pass', mode: 'synthetic', proxyCapability: 'requested_enabled' },
      account: { state: 'pass' },
      source: { state: 'pass', direction: 'inbound_primary', messageIdAccepted: messageId === 'message_fake_primary_1', actorBound: actorId === 'synthetic-user' },
      proxyReadback: { state: 'pass', http: 200 },
      mailboxWrites: { state: 'not_attempted' }
    }
  }),
  authenticate: authenticated
});
assert.equal(response.status, 200);
const doctorPayload = await read(response);
assert.equal(doctorPayload.status, 'ready');
assert.equal(doctorPayload.checks.source.actorBound, true);
assert.equal(doctorPayload.checks.mailboxWrites.state, 'not_attempted');

response = await handlePilotRequest(authenticatedRequest('/outlook/status'), {
  authenticate: authenticated
});
assert.equal(response.status, 200);
assert.equal((await read(response)).status, 'setup_required');

response = await handlePilotRequest(authenticatedRequest('/outlook/mail'), {
  authenticate: authenticated
});
assert.equal(response.status, 503);
assert.equal((await read(response)).error, 'outlook_setup_required');

response = await handlePilotRequest(authenticatedRequest('/status'), { env: {}, authenticate: authenticated });
assert.equal((await read(response)).status, 'setup_required');

response = await handlePilotRequest(authenticatedRequest('/mail'), { env: {}, authenticate: authenticated });
assert.equal(response.status, 503);
assert.equal((await read(response)).error, 'gmail_setup_required');

console.log('Pilot API tests passed; Gmail and Outlook routes fail closed anonymously, Outlook read/intelligence routes stay provider-neutral, and reply audit/history remain session-gated.');
