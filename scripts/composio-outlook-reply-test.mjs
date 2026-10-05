import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createComposioClient, OUTLOOK_TOOL_ALLOWLIST } from '../src/server/composio/client.mjs';
import { createPilotOutlookProvider, handlePilotRequest } from '../src/server/pilot-runtime.mjs';
import { ApprovalAuthority } from '../src/approval/authority.mjs';
import { computeApprovalHash } from '../src/approval/content.mjs';
import { PilotReplyWorkflow } from '../src/server/reply-workflow.mjs';

// Only synthetic provider data. No live mailbox writes or credential retrieval.
const SOURCE = 'AQMkSyntheticSource'.repeat(9);
const ACCOUNT = 'account_outlook_pilot';
const ACTOR = 'synthetic_owner';
const contracts = JSON.parse(fs.readFileSync(new URL('../docs/outlook-write-schemas.json', import.meta.url))).tools;
const WRITE_TOOLS = ['OUTLOOK_CREATE_DRAFT_REPLY', 'OUTLOOK_UPDATE_EMAIL', 'OUTLOOK_SEND_DRAFT'];
assert.deepEqual(OUTLOOK_TOOL_ALLOWLIST.filter((slug) => /CREATE|UPDATE|SEND|DELETE/.test(slug)), WRITE_TOOLS);

function validate(schema, value) {
  if (schema.enum) assert.ok(schema.enum.includes(value));
  if (schema.type === 'object') {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value));
    for (const key of schema.required || []) assert.ok(Object.hasOwn(value, key), `Required schema field: ${key}`);
    for (const [key, item] of Object.entries(value)) {
      assert.ok(schema.properties?.[key], `Undiscovered argument: ${key}`);
      validate(schema.properties[key], item);
    }
  } else if (schema.type === 'array') {
    assert.ok(Array.isArray(value));
    for (const item of value) validate(schema.items, item);
  } else if (schema.type) assert.equal(typeof value, schema.type);
}

class MemoryStore {
  records = new Map();
  async put(key, value) { this.records.set(key, structuredClone(value)); }
  async get(key) { return structuredClone(this.records.get(key) || null); }
  async claim(key, value) {
    if (this.records.has(key)) return false;
    this.records.set(key, structuredClone(value));
    return true;
  }
}

function harness(behavior = 'success') {
  let now = Date.now();
  let changedAccount = false;
  let faultStage = null;
  let draft;
  const calls = [];
  const store = new MemoryStore();
  const clock = () => now;
  const authority = () => new ApprovalAuthority({ secret: Buffer.alloc(32, 29), clock });
  const source = {
    id: SOURCE, conversationId: 'synthetic-conversation', subject: 'Synthetic approval test',
    from: { emailAddress: { name: 'Synthetic Sender', address: 'sender@synthetic.test' } },
    toRecipients: [], ccRecipients: [], bccRecipients: [], receivedDateTime: '2026-10-01T00:00:00Z',
    parentFolderId: 'inbox', isRead: false, isDraft: false, hasAttachments: false,
    body: { contentType: 'Text', content: 'Synthetic request: please review this.' }
  };
  const client = createComposioClient({ apiKey: 'synthetic-test-key', fetchImpl: async (_url, options) => {
    const request = JSON.parse(options.body);
    const proxy = _url.endsWith('/proxy_execute');
    const slug = proxy ? 'OUTLOOK_REPLY_DRAFT_READBACK' : request.tool_slug;
    const args = proxy ? { message_id: 'synthetic-reply-draft' } : request.arguments;
    if (proxy) assert.deepEqual(request, {
      toolkit_slug: 'outlook', endpoint: 'https://graph.microsoft.com/v1.0/me/messages/synthetic-reply-draft', method: 'GET',
      parameters: [
        { name: 'Prefer', value: 'outlook.body-content-type="text"', type: 'header' },
        { name: '$select', value: 'id,isDraft,conversationId,subject,body,toRecipients,ccRecipients,bccRecipients,hasAttachments', type: 'query' }
      ]
    });
    calls.push({ slug, args });
    if (faultStage === slug) return new Response(JSON.stringify({ error: { message: 'Synthetic private content and credential sentinel', code: 'untrusted-private-code' } }), { status: 400 });
    if (contracts[slug]) validate(contracts[slug].input_schema, args);
    let data;
    if (slug === 'OUTLOOK_GET_PROFILE') data = { id: changedAccount ? 'other-account' : 'synthetic-account', mail: 'owner@synthetic.test' };
    else if (slug === 'OUTLOOK_GET_MESSAGE' || proxy) {
      data = args.message_id === SOURCE ? source : draft;
      if (args.message_id !== SOURCE && behavior.startsWith('tamper-')) {
        data = structuredClone(data);
        if (behavior === 'tamper-body') data.body.content += 'UNAPPROVED';
        if (behavior === 'tamper-subject') data.subject = 'Unapproved subject';
        if (behavior === 'tamper-recipient') data.toRecipients[0].emailAddress.address = 'other@synthetic.test';
        if (behavior === 'tamper-cc') data.ccRecipients.push({ emailAddress: { name: '', address: 'other@synthetic.test' } });
        if (behavior === 'tamper-thread') data.conversationId = 'other-conversation';
        if (behavior === 'tamper-attachment') data.hasAttachments = true;
        if (behavior === 'tamper-draft') data.isDraft = false;
        if (behavior === 'tamper-format') data.body.contentType = 'HTML';
      }
      if (args.message_id !== SOURCE && !proxy) data = { ...data, body: { contentType: 'HTML', content: '<p>Graph defaults to HTML</p>' } };
    } else if (slug === 'OUTLOOK_CREATE_DRAFT_REPLY') {
      assert.deepEqual(args, { user_id: 'me', message_id: SOURCE });
      draft = { ...structuredClone(source), id: 'synthetic-reply-draft', isDraft: true };
      data = draft;
      if (behavior === 'create-error') return new Response(JSON.stringify({ data, error: 'Synthetic failure', log_id: 'synthetic-log' }));
      if (behavior === 'create-unconfirmed') return new Response(JSON.stringify({ data }));
    } else if (slug === 'OUTLOOK_UPDATE_EMAIL') {
      assert.equal(args.message_id, 'synthetic-reply-draft');
      assert.deepEqual(Object.keys(args).sort(), ['user_id', 'message_id', 'subject', 'body', 'to_recipients', 'cc_recipients', 'bcc_recipients'].sort());
      draft.subject = args.subject;
      draft.body = args.body;
      for (const [field, graph] of [['to_recipients', 'toRecipients'], ['cc_recipients', 'ccRecipients'], ['bcc_recipients', 'bccRecipients']]) draft[graph] = args[field].map((person) => ({ emailAddress: person }));
      if (behavior === 'expire-during-write') now += 700_000;
      data = draft;
    } else if (slug === 'OUTLOOK_SEND_DRAFT') {
      assert.deepEqual(args, { user_id: 'me', message_id: 'synthetic-reply-draft' });
      if (behavior === 'ambiguous') throw new Error('Synthetic timeout; do not retry');
      if (behavior === 'tool-failure') return new Response(JSON.stringify({ successful: false, error: 'Synthetic provider failure' }));
      if (behavior === 'malformed-success') return new Response('{}');
      if (behavior === 'platform-error') return new Response(JSON.stringify({ data: {}, error: 'Synthetic failure', log_id: 'synthetic-log' }));
      if (behavior === 'contradictory-success') return new Response(JSON.stringify({ data: {}, successful: true, error: 'Synthetic failure' }));
      if (behavior === 'missing-data') return new Response(JSON.stringify({ error: null, log_id: 'synthetic-log' }));
      if (behavior === 'array-data') return new Response(JSON.stringify({ data: [], error: null, log_id: 'synthetic-log' }));
      data = {};
    } else throw new Error(`Unexpected tool ${slug}`);
    if (proxy) return new Response(JSON.stringify({ data, status: behavior === 'readback-unavailable' ? 500 : 200, headers: {} }));
    return new Response(JSON.stringify(behavior === 'nested-success' ? { data: { data, successfull: true }, successful: true } : behavior === 'legacy-success' ? { data, successful: true } : { data, error: null, log_id: 'synthetic-log' }));
  } });
  function workflow() {
    // Recreate both authority and provider as Netlify does on separate requests.
    const approvalAuthority = authority();
    const provider = createPilotOutlookProvider({ composioClient: client, composioSessionId: 'synthetic-session', approvalAuthority });
    return { provider, workflow: new PilotReplyWorkflow({ provider, approvalAuthority, providerType: 'outlook', accountId: ACCOUNT, store, clock }) };
  }
  return { calls, store, workflow, armFault: (slug) => { faultStage = slug; }, advance: () => { now += 700_000; }, switchAccount: () => { changedAccount = true; } };
}

async function approved(h) {
  let draft = await h.workflow().workflow.prepare({ messageId: SOURCE, actorId: ACTOR });
  assert.equal(draft.providerType, 'outlook');
  assert.equal(draft.accountLabel, 'owner@synthetic.test');
  assert.equal(draft.subject, 'Re: Synthetic approval test');
  assert.ok(draft.sourceMessageId.length < 96);
  draft = await h.workflow().workflow.edit({ draftId: draft.id, body: 'Exact synthetic approved reply.\nSecond line.', actorId: ACTOR });
  const review = await h.workflow().workflow.requestReview({ draftId: draft.id, actorId: ACTOR });
  await assert.rejects(() => h.workflow().workflow.send({ approvalId: review.approval.id, actorId: ACTOR }), (e) => e.code === 'explicit_approval_required');
  await h.workflow().workflow.approve({ approvalId: review.approval.id, contentHash: review.approval.contentHash, actorId: ACTOR });
  assert.equal(h.calls.filter((call) => WRITE_TOOLS.includes(call.slug)).length, 0, 'Draft/edit/review/approval must not modify mailbox');
  return { draft, approval: review.approval };
}

const good = harness();
const { draft, approval } = await approved(good);
const send = () => good.workflow().workflow.send({ approvalId: approval.id, actorId: ACTOR });
const concurrent = await Promise.allSettled([send(), send()]);
assert.equal(concurrent.filter((r) => r.status === 'fulfilled').length, 1);
assert.deepEqual(good.calls.filter((c) => WRITE_TOOLS.includes(c.slug)).map((c) => c.slug), WRITE_TOOLS);
const sent = await send();
assert.equal(sent.state, 'SENT');
assert.equal(sent.providerResult.providerMessageId, null, 'Draft reference must not be represented as a final sent message ID');
assert.equal(sent.providerResult.submissionId, 'synthetic-reply-draft');
assert.equal(good.calls.filter((c) => c.slug === 'OUTLOOK_SEND_DRAFT').length, 1);
const nested = harness('nested-success');
const nestedApproved = await approved(nested);
assert.equal((await nested.workflow().workflow.send({ approvalId: nestedApproved.approval.id, actorId: ACTOR })).state, 'SENT');
const legacy = harness('legacy-success');
const legacyApproved = await approved(legacy);
assert.equal((await legacy.workflow().workflow.send({ approvalId: legacyApproved.approval.id, actorId: ACTOR })).state, 'SENT');
const history = await good.workflow().workflow.listSentHistory({ limit: 1 });
const audit = await good.workflow().workflow.listAudit({ limit: 20 });
assert.equal(history.length, 1);
assert.equal(history[0].submissionId, 'synthetic-reply-draft');
assert.ok(audit.some((e) => e.eventType === 'SEND_SUCCEEDED' && e.contentHash === draft.contentHash));
const sanitized = JSON.stringify({ history, audit });
for (const forbidden of ['Exact synthetic', 'sender@synthetic.test', 'owner@synthetic.test', 'synthetic-session', 'synthetic-test-key', 'signature', 'idempotencyKey']) assert.equal(sanitized.includes(forbidden), false);

for (const behavior of ['tamper-body', 'tamper-subject', 'tamper-recipient', 'tamper-cc', 'tamper-thread', 'tamper-attachment', 'tamper-draft', 'tamper-format', 'expire-during-write', 'readback-unavailable', 'create-error', 'create-unconfirmed']) {
  const h = harness(behavior);
  const { approval: a } = await approved(h);
  await assert.rejects(() => h.workflow().workflow.send({ approvalId: a.id, actorId: ACTOR }));
  assert.equal(h.calls.some((call) => call.slug === 'OUTLOOK_SEND_DRAFT'), false, `${behavior} must block send`);
  const writeCount = h.calls.filter((call) => WRITE_TOOLS.includes(call.slug)).length;
  await assert.rejects(() => h.workflow().workflow.send({ approvalId: a.id, actorId: ACTOR }), (e) => ['send_failed_new_approval_required', 'send_ambiguous_reconciliation_required'].includes(e.code));
  assert.equal(h.calls.filter((call) => WRITE_TOOLS.includes(call.slug)).length, writeCount);
}
for (const behavior of ['ambiguous', 'tool-failure', 'malformed-success', 'platform-error', 'contradictory-success', 'missing-data', 'array-data']) {
  const h = harness(behavior);
  const { draft: d, approval: a } = await approved(h);
  await assert.rejects(() => h.workflow().workflow.send({ approvalId: a.id, actorId: ACTOR }), (e) => e.code === 'send_ambiguous_reconciliation_required');
  await assert.rejects(() => h.workflow().workflow.send({ approvalId: a.id, actorId: ACTOR }), (e) => e.code === 'send_ambiguous_reconciliation_required');
  await assert.rejects(() => h.workflow().workflow.requestReview({ draftId: d.id, actorId: ACTOR }));
  await assert.rejects(() => h.workflow().workflow.edit({ draftId: d.id, body: 'Retry', actorId: ACTOR }));
  assert.equal(h.calls.filter((c) => c.slug === 'OUTLOOK_SEND_DRAFT').length, 1);
  assert.equal((await h.workflow().workflow.listSentHistory()).length, 0);
  assert.ok((await h.workflow().workflow.listAudit()).some((e) => e.eventType === 'SEND_AMBIGUOUS'));
}
const pending = harness();
const pendingApproved = await approved(pending);
const pendingRecord = await pending.store.get(`approval:${pendingApproved.approval.id}`);
await pending.store.put(`approval:${pendingRecord.id}`, { ...pendingRecord, state: 'SENDING' });
await assert.rejects(() => pending.workflow().workflow.send({ approvalId: pendingRecord.id, actorId: ACTOR }), (e) => e.code === 'send_in_progress_reconciliation_required');
assert.equal(pending.calls.some((call) => WRITE_TOOLS.includes(call.slug)), false);

// A 400 at any request stage records only a fixed stage and safe category.
for (const [slug, stage] of [
  ['OUTLOOK_GET_PROFILE', 'verify_account'], ['OUTLOOK_GET_MESSAGE', 'verify_source'],
  ['OUTLOOK_CREATE_DRAFT_REPLY', 'create_reply'], ['OUTLOOK_UPDATE_EMAIL', 'update_reply'],
  ['OUTLOOK_REPLY_DRAFT_READBACK', 'readback_reply'], ['OUTLOOK_SEND_DRAFT', 'send_reply']
]) {
  const h = harness();
  const { approval: a } = await approved(h);
  h.armFault(slug);
  await assert.rejects(() => h.workflow().workflow.send({ approvalId: a.id, actorId: ACTOR }), (e) => e.code === 'send_failed_new_approval_required');
  const count = h.calls.length;
  await assert.rejects(() => h.workflow().workflow.send({ approvalId: a.id, actorId: ACTOR }), (e) => e.code === 'send_failed_new_approval_required');
  assert.equal(h.calls.length, count, 'Stage diagnostics must never replay the failed request');
  const audit = await h.workflow().workflow.listAudit();
  const failure = audit.find((e) => e.eventType === 'SEND_FAILED');
  assert.equal(failure.state, 'SEND_FAILED');
  assert.equal(failure.errorCode, 'invalid_request');
  assert.equal(failure.failureStage, stage);
  assert.equal((await h.workflow().workflow.listSentHistory()).length, 0);
  const serialized = JSON.stringify(audit);
  for (const value of ['Synthetic private', 'credential sentinel', 'untrusted-private-code', 'synthetic-session', 'synthetic-test-key', 'sender@synthetic.test']) assert.equal(serialized.includes(value), false);
  const key = `audit:event:${failure.id}`;
  const record = await h.store.get(key);
  await h.store.put(key, { ...record, failureStage: 'UNTRUSTED_PRIVATE_STAGE' });
  assert.equal(JSON.stringify(await h.workflow().workflow.listAudit()).includes('UNTRUSTED_PRIVATE_STAGE'), false);
}

// Caller input cannot choose a proxy method, target, fields or headers.
let boundedRead;
let boundedReadUrl;
const boundedClient = createComposioClient({ apiKey: 'synthetic-test-key', fetchImpl: async (_url, options) => {
  boundedReadUrl = _url;
  boundedRead = JSON.parse(options.body);
  return new Response(JSON.stringify({ status: 200, data: { id: 'synthetic-draft' } }));
} });
await boundedClient.probeOutlookProxyRead({ sessionId: 'synthetic-session', messageId: '../source?query=1', endpoint: 'https://synthetic.test', method: 'DELETE' });
assert.equal(boundedReadUrl, 'https://backend.composio.dev/api/v3/tool_router/session/synthetic-session/proxy_execute');
assert.equal(boundedRead.endpoint, 'https://graph.microsoft.com/v1.0/me/messages/..%2Fsource%3Fquery%3D1');
assert.equal(boundedRead.method, 'GET');
assert.equal(boundedRead.toolkit_slug, 'outlook');
assert.deepEqual(boundedRead.parameters, [
  { name: '$select', value: 'id,isDraft,conversationId', type: 'query' }
]);

await boundedClient.fetchOutlookReplyDraft({ sessionId: 'synthetic-session', messageId: '../draft?query=1', endpoint: 'https://synthetic.test', method: 'DELETE' });
assert.equal(boundedReadUrl, 'https://backend.composio.dev/api/v3/tool_router/session/synthetic-session/proxy_execute');
assert.equal(boundedRead.endpoint, 'https://graph.microsoft.com/v1.0/me/messages/..%2Fdraft%3Fquery%3D1');
assert.equal(boundedRead.method, 'GET');
assert.equal(boundedRead.toolkit_slug, 'outlook');
assert.deepEqual(boundedRead.parameters, [
  { name: 'Prefer', value: 'outlook.body-content-type="text"', type: 'header' },
  { name: '$select', value: 'id,isDraft,conversationId,subject,body,toRecipients,ccRecipients,bccRecipients,hasAttachments', type: 'query' }
]);
assert.equal(boundedRead.parameters.some((parameter) => Object.hasOwn(parameter, 'in')), false);
// Provider message IDs are opaque. Long IDs must survive readback unchanged rather than
// being rejected by an application-defined 240-character assumption.
const longOpaqueDraftId = 'x'.repeat(512);
await boundedClient.fetchOutlookReplyDraft({ sessionId: 'synthetic-session', messageId: longOpaqueDraftId });
assert.equal(boundedRead.endpoint, `https://graph.microsoft.com/v1.0/me/messages/${longOpaqueDraftId}`);
await assert.rejects(() => boundedClient.fetchOutlookReplyDraft({ sessionId: 'synthetic-session', messageId: 'x'.repeat(2049) }), (e) => e.code === 'invalid_draft_id');
for (const mode of ['edited', 'expired', 'account-switch']) {
  const h = harness();
  const { draft: d, approval: a } = await approved(h);
  if (mode === 'edited') await h.workflow().workflow.edit({ draftId: d.id, body: 'Changed body', actorId: ACTOR });
  if (mode === 'expired') h.advance();
  if (mode === 'account-switch') h.switchAccount();
  await assert.rejects(() => h.workflow().workflow.send({ approvalId: a.id, actorId: ACTOR }));
  assert.equal(h.calls.filter((c) => WRITE_TOOLS.includes(c.slug)).length, 0);
}

// Every exact-content field changes the same shared approval hash.
const stored = await good.store.get(`draft:${draft.id}`);
for (const field of ['providerType', 'accountId', 'providerAccountId', 'accountLabel', 'subject', 'body', 'threadId', 'replyToMessageId']) {
  assert.notEqual(computeApprovalHash({ ...stored.content, [field]: `${stored.content[field]}changed` }), draft.contentHash);
}
assert.notEqual(computeApprovalHash({ ...stored.content, recipients: { ...stored.content.recipients, to: [{ name: '', address: 'other@synthetic.test' }] } }), draft.contentHash);
await assert.rejects(() => good.workflow().provider.sendApprovedDraft({ ...stored.content, accountId: ACCOUNT, contentHash: draft.contentHash, idempotencyKey: 'unapproved' }), (e) => e.category === 'forbidden');

// Production route shape: authenticated Outlook replies reuse shared handlers without Gmail.
const routes = harness();
const route = async (suffix, method = 'GET', body, authenticated = true) => {
  const fresh = routes.workflow();
  return handlePilotRequest(new Request(`https://synthetic.test/api/pilot/outlook/reply/${suffix}`, { method, ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}) }), {
    authenticate: async () => authenticated ? { userId: ACTOR } : null,
    outlookProvider: fresh.provider, outlookReplyWorkflow: fresh.workflow
  });
};
for (const suffix of ['prepare', 'edit', 'review', 'approve', 'send', 'history', 'audit']) {
  const response = await route(suffix, ['history', 'audit'].includes(suffix) ? 'GET' : 'POST', {}, false);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
}
const prepared = await route('prepare', 'POST', { messageId: SOURCE, actorId: 'forged' });
assert.equal(prepared.status, 200);
const preparedDraft = (await prepared.json()).draft;
const reviewed = (await (await route('review', 'POST', { draftId: preparedDraft.id })).json());
assert.equal((await route('approve', 'POST', { approvalId: reviewed.approval.id, contentHash: reviewed.approval.contentHash })).status, 200);
assert.equal(routes.calls.some((c) => WRITE_TOOLS.includes(c.slug)), false);
assert.equal((await route('send', 'POST', { approvalId: reviewed.approval.id })).status, 200);
const routeAudit = await (await route('audit')).json();
assert.ok(routeAudit.items.every((item) => item.actorId === ACTOR));
assert.equal(routeAudit.items.some((item) => item.actorId === 'forged'), false);
assert.equal((await (await route('history')).json()).items.length, 1);

console.log('COMPOSIO-05B synthetic checks passed: discovered schema arguments, no writes before separate Send, fresh-instance approved reply, exact draft readback, account/content binding, concurrent duplicate claim, expiry, single-use, ambiguous no-retry, sanitized history/audit and session-gated provider routing.');
