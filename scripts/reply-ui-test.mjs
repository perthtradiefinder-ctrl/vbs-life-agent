import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the actual browser action handler with a minimal DOM surface.
// Synthetic content only; no browser credentials or live provider requests.
const source = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const handlerSource = source.slice(source.indexOf("mailDetail.addEventListener('click'"), source.indexOf('\nfunction openDatabase()'));
const messageSource = source.slice(source.indexOf('function replyMessage('), source.indexOf('\nfunction replyRecipientLabel('));
assert.ok(handlerSource && messageSource);

async function exercise({ code, confirmed = true, success = false } = {}) {
  let handler;
  let sends = 0;
  let refreshes = 0;
  let removed = false;
  let rendered;
  const textarea = { value: 'Synthetic approved reply', disabled: true };
  const status = { textContent: '' };
  const edit = { dataset: { replyAction: 'enable-edit' }, disabled: false };
  const action = { dataset: { replyAction: 'send' }, disabled: false, closest: () => card };
  const actions = { replaceChildren: () => { removed = true; } };
  const card = {
    dataset: { provider: 'outlook', draftId: 'synthetic-draft', approvalId: 'synthetic-approval', contentHash: 'synthetic-hash' },
    querySelector: (selector) => selector.endsWith('__body') ? textarea : selector.endsWith('__status') ? status : actions,
    querySelectorAll: () => [action, edit]
  };
  const context = vm.createContext({
    mailDetail: { addEventListener: (_event, callback) => { handler = callback; } },
    window: { confirm: () => confirmed },
    providerPath: (path, provider) => `/${provider}${path}`,
    connectionMessage: () => 'Synthetic connection error',
    api: async (path) => {
      sends++;
      assert.equal(path, '/outlook/reply/send');
      assert.equal(action.disabled, true);
      assert.equal(edit.disabled, true, 'Editing must be blocked while a send is pending');
      if (!success) throw Object.assign(new Error('Synthetic failure'), { code });
      return { approval: { state: 'SENT', providerResult: { submissionId: 'synthetic-draft' } } };
    },
    renderReplyDraft: (draft) => { rendered = draft; },
    loadReplyActivity: async () => { refreshes++; }
  });
  vm.runInContext(messageSource + '\n' + handlerSource, context);
  const event = { target: { closest: (selector) => selector === '[data-reply-action]' ? action : null } };
  await handler(event);
  if (!confirmed) {
    assert.equal(sends, 0);
    assert.equal(action.disabled, false);
    assert.equal(edit.disabled, false);
    return;
  }
  assert.equal(sends, 1);
  assert.equal(refreshes, 1, 'Send outcomes must refresh sanitized history and audit');
  if (success) assert.equal(rendered.state, 'SENT');
  else {
    assert.equal(removed, true, 'Uncertain/failed sends must not retain Send or Edit buttons');
    assert.equal(action.disabled, true);
    assert.equal(textarea.disabled, true);
    assert.match(status.textContent, /blocked/i);
  }
  await handler(event);
  assert.equal(sends, 1, 'Repeated interaction must not replay the send request');
}

async function exerciseDoctor() {
  let handler;
  let doctorCalls = 0;
  let rendered = null;
  const doctor = {
    dataset: { outlookDoctorMessageId: 'synthetic-source-message' },
    disabled: false,
    textContent: 'Run Outlook doctor',
    closest: () => null
  };
  const context = vm.createContext({
    mailDetail: {
      addEventListener: (_event, callback) => { handler = callback; },
      append() {}
    },
    window: {
      confirm: () => false,
      setTimeout: (callback) => { callback(); return 1; }
    },
    api: async (path) => {
      doctorCalls++;
      assert.equal(path, '/outlook/doctor?messageId=synthetic-source-message');
      return {
        status: 'attention',
        recommendation: 'choose_inbound_message',
        checks: { mailboxWrites: { state: 'not_attempted' } }
      };
    },
    renderOutlookDoctor: (_container, result) => { rendered = result; },
    providerPath: (path, provider) => `/${provider}${path}`,
    connectionMessage: () => 'Synthetic connection error',
    prepareReply: async () => { throw new Error('Doctor must not prepare or send a reply'); },
    replyMessage: () => 'Synthetic reply error',
    document: { createElement: () => ({ className: '', textContent: '' }) },
    loadReplyActivity: async () => {}
  });
  vm.runInContext(handlerSource, context);
  const event = {
    target: {
      closest: (selector) => selector === '[data-outlook-doctor-message-id]' ? doctor : null
    }
  };
  await handler(event);
  assert.equal(doctorCalls, 1);
  assert.equal(rendered?.checks?.mailboxWrites?.state, 'not_attempted');
  assert.equal(doctor.disabled, false);
  assert.equal(doctor.textContent, 'Run Outlook doctor');
}

assert.ok(source.includes("doctor.dataset.outlookDoctorMessageId = messageId"), 'Outlook explanation must expose Doctor before Draft reply');
assert.ok(source.includes("actions.prepend(doctor)"), 'Outlook reply card must expose Doctor before approval/send');
await exerciseDoctor();

for (const code of ['send_ambiguous_reconciliation_required', 'send_in_progress_reconciliation_required', 'send_failed_new_approval_required', 'request_timeout', 'authentication_required', 'approval_expired', 'content_changed', 'explicit_approval_required', undefined]) await exercise({ code });
await exercise({ confirmed: false });
await exercise({ success: true });
const auditFields = [];
const auditContext = vm.createContext({
  document: { createElement: () => ({ append() {} }) },
  auditEventLabel: () => 'Synthetic failure', formatAuditTime: () => 'Synthetic time',
  appendActivityField: (_container, label, value) => { if (value) auditFields.push({ label, value }); }
});
vm.runInContext(source.slice(source.indexOf('function renderAuditItem('), source.indexOf('\nasync function loadReplyActivity()')) + '\nrenderAuditItem({failureStage:"update_reply",errorCode:"invalid_request"}); renderAuditItem({failureStage:"__proto__"}); renderAuditItem({failureStage:"UNTRUSTED_PRIVATE_STAGE"});', auditContext);
assert.equal(auditFields.filter((f) => f.label === 'Stage').length, 1);
assert.equal(auditFields.find((f) => f.label === 'Stage').value, 'Set approved draft content');
console.log('Reply UI regression passed: Outlook Doctor is available before send without reply writes; cancel performs no send; failed outcomes remain blocked and non-retryable.');
