const labels = { ask: 'Ask', important: 'Important', mail: 'Mail', reminders: 'Reminders', people: 'People' };
const API_BASE = '/api/pilot';
const DB_NAME = 'vbs-life-agent-local';
const DB_VERSION = 1;
const REMINDER_STORE = 'reminders';
const PEOPLE_STORE = 'people';

const panels = [...document.querySelectorAll('[data-view-panel]')];
const navigation = [...document.querySelectorAll('[data-view]')];
const pageTitle = document.querySelector('#page-title');
const askInput = document.querySelector('#ask-input');
const response = document.querySelector('#ask-response');
const responseText = document.querySelector('#response-text');
const evidenceList = document.querySelector('#ask-evidence');
const voiceButton = document.querySelector('#voice-button');
const voiceStatus = document.querySelector('#voice-status');
const installButton = document.querySelector('#install-button');
const installHelp = document.querySelector('#install-help');
const gmailStatus = document.querySelector('#gmail-status');
const gmailStatusText = document.querySelector('#gmail-status-text');
const gmailConnect = document.querySelector('#gmail-connect');
const gmailDisconnect = document.querySelector('#gmail-disconnect');
const gmailUse = document.querySelector('#gmail-use');
const outlookStatus = document.querySelector('#outlook-status');
const outlookConnect = document.querySelector('#outlook-connect');
const outlookReconnect = document.querySelector('#outlook-reconnect');
const outlookUse = document.querySelector('#outlook-use');
const mailProviderPill = document.querySelector('#mail-provider-pill');
const activeProviderTitle = document.querySelector('#active-provider-title');
const mailActivitySections = [...document.querySelectorAll('.mail-activity')];
const importantList = document.querySelector('#important-list');
const importantEmpty = document.querySelector('#important-empty');
const importantCount = document.querySelector('#important-count');
const mailList = document.querySelector('#mail-list');
const mailEmpty = document.querySelector('#mail-empty');
const mailDetail = document.querySelector('#mail-detail');
const sentHistoryList = document.querySelector('#sent-history-list');
const sentHistoryEmpty = document.querySelector('#sent-history-empty');
const auditList = document.querySelector('#audit-list');
const auditEmpty = document.querySelector('#audit-empty');
const activityRefresh = document.querySelector('#activity-refresh');

let deferredInstallPrompt = null;
let gmailConnected = false;
let outlookConnected = false;
let activeProvider = 'gmail';
let pilotConnected = false;
let activeView = 'ask';
let importantLoadPromise = null;
let importantLoadedAt = 0;
const IMPORTANT_CACHE_MS = 15000;
const connectionParams = new URLSearchParams(window.location.search);
const oauthOutcome = connectionParams.get('gmail');
const outlookOutcome = connectionParams.get('outlook');
if (oauthOutcome || outlookOutcome) window.history.replaceState(null, '', window.location.pathname + window.location.hash);

function providerLabel() {
  return activeProvider === 'outlook' ? 'Outlook' : 'Gmail';
}

function providerPath(path, provider = activeProvider) {
  return provider === 'outlook' ? '/outlook' + path : path;
}

function providerApi(path, options = {}) {
  return api(providerPath(path), options);
}

function updateProviderUI() {
  pilotConnected = activeProvider === 'outlook' ? outlookConnected : gmailConnected;
  if (mailProviderPill) mailProviderPill.textContent = providerLabel();
  if (activeProviderTitle) activeProviderTitle.textContent = `${providerLabel()} is the active mail provider`;

  if (gmailUse) gmailUse.hidden = !gmailConnected || activeProvider === 'gmail';
  if (outlookUse) outlookUse.hidden = !outlookConnected || activeProvider === 'outlook';
  if (outlookConnect) outlookConnect.hidden = outlookConnected;
  if (outlookReconnect) outlookReconnect.hidden = !outlookConnected;
  for (const section of mailActivitySections) section.hidden = activeProvider !== 'gmail';

  gmailStatusText.textContent = pilotConnected
    ? `${providerLabel()} read access is available through the secure server.`
    : `${providerLabel()} is not connected yet.`;
}

function activateProvider(provider) {
  if (provider === 'outlook' && !outlookConnected) return;
  if (provider === 'gmail' && !gmailConnected) return;
  activeProvider = provider;
  importantLoadedAt = 0;
  importantLoadPromise = null;
  importantList.replaceChildren();
  mailList.replaceChildren();
  mailDetail.hidden = true;
  updateProviderUI();
  if (activeView === 'important') loadImportant({ force: true });
  if (activeView === 'mail') {
    loadMail();
    loadReplyActivity();
  }
}

function selectView(view) {
  activeView = labels[view] ? view : 'ask';
  const nextLabel = labels[activeView] || labels.ask;
  pageTitle.textContent = nextLabel;
  window.location.hash = activeView;
  for (const panel of panels) panel.hidden = panel.dataset.viewPanel !== activeView;
  for (const item of navigation) {
    const active = item.dataset.view === activeView;
    item.classList.toggle('nav-item--active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  if (activeView === 'important' && pilotConnected) loadImportant();
  if (activeView === 'mail' && pilotConnected) {
    loadMail();
    loadReplyActivity();
  }
}

for (const item of navigation) item.addEventListener('click', () => selectView(item.dataset.view));
for (const prompt of document.querySelectorAll('[data-quick-prompt]')) {
  prompt.addEventListener('click', () => {
    askInput.value = prompt.dataset.quickPrompt;
    askInput.focus();
  });
}

async function api(path, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(API_BASE + path, {
      ...options,
      signal: controller.signal,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(options.headers || {}) }
    });
    const payload = await response.json().catch(() => ({ error: 'invalid_server_response' }));
    if (!response.ok) {
      const error = new Error(payload.error || 'request_failed');
      error.code = payload.error || 'request_failed';
      throw error;
    }
    return payload;
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('request_timeout');
      timeoutError.code = 'request_timeout';
      throw timeoutError;
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

function connectionMessage(code) {
  if (code === 'authentication_required') return 'Connect a mail account to start the secure private pilot.';
  if (code === 'gmail_read_scope_required') return 'Gmail is connected, but the secure server needs Gmail read permission.';
  if (code === 'gmail_authorization_required') return 'The Gmail connection needs re-authorisation.';
  if (code === 'gmail_setup_required') return 'Gmail read access still needs to be configured on the secure server.';
  if (code === 'outlook_read_scope_required') return 'Outlook is connected, but the secure server needs Microsoft Mail.Read permission.';
  if (code === 'outlook_authorization_required') return 'The Outlook connection needs re-authorisation.';
  if (code === 'outlook_setup_required') return 'Connect Outlook from the Account Centre first.';
  if (code === 'request_timeout') return `${providerLabel()} took too long to respond. Try again.`;
  if (code === 'outlook_temporarily_unavailable') return 'Outlook is temporarily unavailable. Check the secure server connection.';
  return `${providerLabel()} is temporarily unavailable. Check the secure server connection.`;
}

function replyMessage(code) {
  if (code === 'content_changed') return 'The reply changed after review. Save it and approve the new exact content.';
  if (code === 'approval_expired') return 'This approval expired. Review and approve the reply again.';
  if (code === 'explicit_approval_required') return 'Explicit approval is required before sending.';
  if (code === 'send_ambiguous_reconciliation_required') return 'Send result is uncertain. Sending is blocked. Check Sent Items and Drafts before preparing another reply.';
  if (code === 'send_in_progress_reconciliation_required') return 'This send is already in progress. Sending is blocked; check Sent history and Audit trail.';
  if (code === 'send_failed_new_approval_required') return 'The send failed and this draft is blocked. Check the mailbox and Audit trail before preparing another reply.';
  if (code === 'reply_workflow_unavailable') return 'Reply workflow is unavailable on the secure server.';
  return connectionMessage(code);
}

function replyRecipientLabel(draft) {
  const recipient = draft?.recipients?.to?.[0];
  return recipient ? (recipient.name ? `${recipient.name} <${recipient.address}>` : recipient.address) : 'Unknown recipient';
}

function renderReplyDraft(draft, approval = null) {
  if ((draft.providerType || 'gmail') !== activeProvider) return;
  const existing = mailDetail.querySelector('.reply-review');
  if (existing) existing.remove();

  const card = document.createElement('section');
  card.className = 'reply-review';
  card.dataset.provider = draft.providerType || 'gmail';
  card.dataset.subject = draft.subject || '';
  card.dataset.accountLabel = draft.accountLabel || draft.accountId || 'account_gmail_pilot';
  card.dataset.draftId = draft.id;
  card.dataset.sourceMessageId = draft.sourceMessageId || '';
  card.dataset.contentHash = draft.contentHash;
  const primaryRecipient = draft?.recipients?.to?.[0] || {};
  card.dataset.recipientAddress = primaryRecipient.address || '';
  card.dataset.recipientName = primaryRecipient.name || '';
  if (approval?.id) card.dataset.approvalId = approval.id;

  const kicker = document.createElement('p');
  kicker.className = 'card-kicker';
  kicker.textContent = draft.state === 'SENT' ? (approval?.providerResult?.submissionId ? 'Reply submitted' : 'Reply sent') : 'Reply review';

  const title = document.createElement('h3');
  title.textContent = draft.state === 'SENT' ? (approval?.providerResult?.submissionId ? 'Outlook accepted the approved reply' : 'Sent through approved Gmail workflow') : 'Review the exact reply before approval';

  const to = document.createElement('p');
  to.className = 'reply-review__recipient';
  to.textContent = 'To: ' + replyRecipientLabel(draft);

  const context = document.createElement('p');
  context.textContent = `${draft.providerType || 'gmail'} · ${card.dataset.accountLabel} · Subject: ${draft.subject || '(reply in original thread)'}`;

  const body = document.createElement('textarea');
  body.className = 'reply-review__body';
  body.rows = 7;
  body.value = draft.body || '';
  body.dataset.savedBody = draft.body || '';
  body.setAttribute('aria-label', 'Reply body');
  body.disabled = ['REVIEW_REQUIRED', 'APPROVED', 'SENDING', 'SENT'].includes(draft.state);

  const status = document.createElement('p');
  status.className = 'status-line reply-review__status';
  status.textContent = draft.state === 'REVIEW_REQUIRED'
    ? 'Review created. Approve only if the recipient and reply text are correct.'
    : draft.state === 'APPROVED'
      ? 'Exact draft approved. Sending still requires the final Send button.'
      : draft.state === 'SENT'
        ? (approval?.providerResult?.submissionId ? 'Submitted to Outlook. Confirm receipt in Sent Items; this approval cannot be reused.' : 'Reply sent. This approval cannot be reused.')
        : 'This draft exists only in Life Agent until explicit approval.';

  const actions = document.createElement('div');
  actions.className = 'reply-review__actions';

  if (draft.state === 'DRAFTED') {
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'secondary-button';
    save.textContent = 'Save edit';
    save.dataset.replyAction = 'save';

    const review = document.createElement('button');
    review.type = 'button';
    review.className = 'primary-button';
    review.textContent = 'Review exact draft';
    review.dataset.replyAction = 'review';
    actions.append(save, review);
  }

  if (draft.state === 'REVIEW_REQUIRED' && approval) {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary-button';
    edit.textContent = 'Edit reply';
    edit.dataset.replyAction = 'enable-edit';

    const approve = document.createElement('button');
    approve.type = 'button';
    approve.className = 'primary-button';
    approve.textContent = 'Approve exact draft';
    approve.dataset.replyAction = 'approve';
    actions.append(edit, approve);
  }

  if (draft.state === 'APPROVED' && approval) {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary-button';
    edit.textContent = 'Edit again';
    edit.dataset.replyAction = 'enable-edit';

    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'primary-button reply-review__send';
    send.textContent = 'Send approved reply';
    send.dataset.replyAction = 'send';
    actions.append(edit, send);
  }

  if ((draft.providerType || 'gmail') === 'outlook' && draft.sourceMessageId && draft.state !== 'SENT') {
    const doctor = document.createElement('button');
    doctor.type = 'button';
    doctor.className = 'secondary-button';
    doctor.textContent = 'Run Outlook doctor';
    doctor.dataset.outlookDoctorMessageId = draft.sourceMessageId;
    actions.prepend(doctor);
  }

  card.append(kicker, title, to, context, body, status, actions);
  mailDetail.append(card);
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderOutlookDoctor(card, result) {
  card.querySelector('.outlook-doctor')?.remove();
  const panel = document.createElement('section');
  panel.className = 'outlook-doctor';
  const title = document.createElement('h4');
  title.textContent = 'Outlook doctor';
  const summary = document.createElement('p');
  summary.className = 'status-line';
  summary.textContent = result.status === 'ready'
    ? 'Read-only diagnostics passed. No mailbox write was attempted.'
    : 'Diagnostics found a condition that should be resolved before another send.';
  const facts = document.createElement('ul');
  facts.className = 'mail-detail__facts';
  const rows = [
    ['Session', [result.checks?.session?.state, result.checks?.session?.mode, result.checks?.session?.proxyCapability].filter(Boolean).join(' · ')],
    ['Account', result.checks?.account?.state || 'not_run'],
    ['Source', [result.checks?.source?.state, result.checks?.source?.direction].filter(Boolean).join(' · ')],
    ['Proxy readback', [result.checks?.proxyReadback?.state, result.checks?.proxyReadback?.http ? `HTTP ${result.checks.proxyReadback.http}` : '', result.checks?.proxyReadback?.category].filter(Boolean).join(' · ')],
    ['Proxy reason', String(result.checks?.proxyReadback?.reason || 'not_classified').replaceAll('_', ' ')],
    ['Mailbox writes', result.checks?.mailboxWrites?.state || 'not_attempted'],
    ['Recommendation', String(result.recommendation || 'inspect_diagnostics').replaceAll('_', ' ')]
  ];
  for (const [label, value] of rows) {
    const item = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = label + ': ';
    item.append(strong, document.createTextNode(value || 'unknown'));
    facts.append(item);
  }
  panel.append(title, summary, facts);
  card.append(panel);
}

async function prepareReply(messageId, provider = activeProvider) {
  const result = await api(providerPath('/reply/prepare', provider), {
    method: 'POST',
    body: JSON.stringify({ messageId })
  });
  if (provider === activeProvider) {
    renderReplyDraft(result.draft);
    await loadReplyActivity();
  }
}

async function loadStatus() {
  let gmailStatusResult = null;
  let outlookStatusResult = null;

  try {
    gmailStatusResult = await api('/status');
    gmailConnected = gmailStatusResult.status === 'connected';
  } catch {
    gmailConnected = false;
  }

  try {
    outlookStatusResult = await api('/outlook/status');
    outlookConnected = outlookStatusResult.status === 'connected';
  } catch {
    outlookConnected = false;
  }

  gmailStatus.textContent = gmailConnected ? 'Connected' : 'Not connected';
  gmailStatus.className = gmailConnected ? 'availability availability--ready' : 'availability availability--muted';
  outlookStatus.textContent = outlookConnected ? 'Connected' : 'Not connected';
  outlookStatus.className = outlookConnected ? 'availability availability--ready' : 'availability availability--muted';

  gmailConnect.hidden = gmailConnected;
  gmailDisconnect.hidden = !gmailConnected;
  gmailDisconnect.textContent = gmailStatusResult?.credentialMode === 'composio_session' ? 'Sign out' : 'Disconnect Gmail';

  if (activeProvider === 'outlook' && !outlookConnected && gmailConnected) activeProvider = 'gmail';
  if (activeProvider === 'gmail' && !gmailConnected && outlookConnected) activeProvider = 'outlook';
  updateProviderUI();

  if (!gmailConnected && oauthOutcome === 'failed') {
    gmailStatusText.textContent = 'Gmail connection was not completed. Try Connect Gmail again.';
  } else if (!outlookConnected && outlookOutcome === 'failed') {
    gmailStatusText.textContent = 'Outlook connection was not completed. Try Connect Outlook again.';
  } else if (outlookConnected && outlookOutcome === 'reauthorized') {
    gmailStatusText.textContent = 'Outlook permissions refreshed. Prepare a new controlled reply; do not retry an old approval.';
  }

  if (pilotConnected) {
    if (activeView === 'important') loadImportant({ force: true });
    if (activeView === 'mail') {
      loadMail();
      loadReplyActivity();
    }
  }
}

gmailConnect.addEventListener('click', () => {
  gmailConnect.disabled = true;
  gmailStatusText.textContent = 'Opening Google’s secure consent screen…';
  window.location.assign(API_BASE + '/connect/start');
});

if (outlookConnect) {
  outlookConnect.addEventListener('click', () => {
    outlookConnect.disabled = true;
    gmailStatusText.textContent = 'Opening Microsoft’s secure consent screen…';
    window.location.assign(API_BASE + '/outlook/connect/start');
  });
}

if (outlookReconnect) {
  outlookReconnect.addEventListener('click', () => {
    outlookReconnect.disabled = true;
    gmailStatusText.textContent = 'Opening Microsoft’s secure consent screen to refresh Outlook reply permissions…';
    window.location.assign(API_BASE + '/outlook/connect/start?reauthorize=write');
  });
}

if (gmailUse) gmailUse.addEventListener('click', () => activateProvider('gmail'));
if (outlookUse) outlookUse.addEventListener('click', () => activateProvider('outlook'));

gmailDisconnect.addEventListener('click', async () => {
  gmailDisconnect.disabled = true;
  gmailStatusText.textContent = 'Disconnecting Gmail…';
  try {
    const result = await api('/connect/disconnect', { method: 'POST', body: '{}' });
    gmailConnected = false;
    outlookConnected = false;
    pilotConnected = false;
    gmailStatus.textContent = 'Disconnected';
    gmailStatus.className = 'availability availability--muted';
    gmailStatusText.textContent = result.connectionRetained
      ? 'Signed out of Life Agent. Gmail remains connected securely in Composio.'
      : 'Gmail is disconnected. Local reminders and people were not changed.';
    gmailConnect.hidden = false;
    gmailDisconnect.hidden = true;
    importantList.replaceChildren();
    mailList.replaceChildren();
  } catch (error) {
    gmailStatusText.textContent = connectionMessage(error.code);
  } finally {
    gmailDisconnect.disabled = false;
  }
});

function renderEvidenceItem(evidence, index) {
  const item = document.createElement('li');
  item.className = 'evidence-item';
  const text = document.createElement('span');
  const label = evidence.citation || `[${index + 1}]`;
  const sender = evidence.sender?.name || evidence.sender?.address || 'Mail';
  const date = evidence.timestamp ? new Date(evidence.timestamp).toLocaleDateString('en-AU') : '';
  text.textContent = [label, sender, evidence.subject || '(no subject)', date].filter(Boolean).join(' · ');
  item.append(text);
  const explainId = evidence.explainId || evidence.providerMessageId || evidence.messageId;
  if (explainId) {
    const explain = document.createElement('button');
    explain.type = 'button';
    explain.className = 'evidence-action';
    explain.textContent = 'Explain';
    explain.dataset.messageId = explainId;
    item.append(explain);
  }
  return item;
}

async function showExplanation(messageId) {
  const provider = activeProvider;
  mailDetail.hidden = false;
  mailDetail.replaceChildren();
  const loading = document.createElement('p');
  loading.className = 'mail-detail__loading';
  loading.textContent = `Explaining message from ${providerLabel()} evidence…`;
  mailDetail.append(loading);
  try {
    const result = await providerApi('/explain?messageId=' + encodeURIComponent(messageId));
    if (provider !== activeProvider) return;
    mailDetail.replaceChildren();

    const heading = document.createElement('div');
    heading.className = 'mail-detail__heading';
    const kicker = document.createElement('p');
    kicker.className = 'card-kicker';
    kicker.textContent = 'Grounded explanation';
    const title = document.createElement('h3');
    title.textContent = result.evidence?.subject || 'Email explanation';
    heading.append(kicker, title);

    const summary = document.createElement('p');
    summary.className = 'mail-detail__summary';
    summary.textContent = result.summary || 'No message summary was available.';

    const facts = document.createElement('ul');
    facts.className = 'mail-detail__facts';
    const rows = [
      ['Sender', result.evidence?.sender?.name || result.evidence?.sender?.address || 'Unknown sender'],
      ['Actions', result.actions?.join(' ') || 'No action detected'],
      ['Dates', result.dates?.join(', ') || 'No date detected'],
      ['Amounts', result.amounts?.join(', ') || 'No amount detected'],
      ['Classification', result.classification?.category || 'general']
    ];
    for (const [label, value] of rows) {
      const item = document.createElement('li');
      const strong = document.createElement('strong');
      strong.textContent = label + ': ';
      item.append(strong, document.createTextNode(value));
      facts.append(item);
    }

    const evidence = document.createElement('p');
    evidence.className = 'mail-detail__evidence';
    evidence.textContent = 'Evidence: ' + [
      result.evidence?.sender?.name || result.evidence?.sender?.address,
      result.evidence?.subject,
      result.evidence?.timestamp ? new Date(result.evidence.timestamp).toLocaleString('en-AU') : ''
    ].filter(Boolean).join(' · ');

    mailDetail.append(heading, summary, facts, evidence);
    {
      if (provider === 'outlook') {
        const doctor = document.createElement('button');
        doctor.type = 'button';
        doctor.className = 'secondary-button mail-detail__reply';
        doctor.textContent = 'Run Outlook doctor';
        doctor.dataset.outlookDoctorMessageId = messageId;
        mailDetail.append(doctor);
      }

      const reply = document.createElement('button');
      reply.type = 'button';
      reply.className = 'primary-button mail-detail__reply';
      reply.textContent = 'Draft reply';
      reply.dataset.replyMessageId = messageId;
      reply.dataset.provider = provider;
      mailDetail.append(reply);
    }
    mailDetail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    mailDetail.replaceChildren();
    const message = document.createElement('p');
    message.textContent = connectionMessage(error.code);
    mailDetail.append(message);
  }
}

document.querySelector('#ask-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const question = askInput.value.trim();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  if (!question) return;
  button.disabled = true;
  response.hidden = false;
  responseText.textContent = `Checking bounded ${providerLabel()} evidence…`;
  evidenceList.replaceChildren();
  try {
    const result = await providerApi('/ask', { method: 'POST', body: JSON.stringify({ question }) });
    responseText.textContent = result.answer;
    (result.evidence || []).forEach((evidence, index) => evidenceList.append(renderEvidenceItem(evidence, index)));
  } catch (error) {
    responseText.textContent = connectionMessage(error.code);
  } finally {
    button.disabled = false;
  }
});

evidenceList.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-message-id]');
  if (!button) return;
  selectView('mail');
  await showExplanation(button.dataset.messageId);
});


function formatAuditTime(value) {
  if (!Number.isFinite(Number(value))) return '';
  return new Date(Number(value)).toLocaleString('en-AU');
}

function compactHash(value) {
  if (typeof value !== 'string' || value.length < 16) return value || '';
  return value.slice(0, 12) + '…' + value.slice(-8);
}

function auditEventLabel(eventType) {
  const labels = {
    REPLY_PREPARED: 'Reply prepared',
    REPLY_EDITED: 'Reply edited',
    REVIEW_REQUESTED: 'Review requested',
    APPROVAL_GRANTED: 'Approval granted',
    APPROVAL_INVALIDATED: 'Approval invalidated',
    APPROVAL_SUPERSEDED: 'Approval superseded',
    APPROVAL_EXPIRED: 'Approval expired',
    SEND_STARTED: 'Send started',
    SEND_SUCCEEDED: 'Send succeeded',
    SEND_FAILED: 'Send failed',
    SEND_AMBIGUOUS: 'Send ambiguous'
  };
  return labels[eventType] || eventType || 'Reply event';
}

function appendActivityField(container, label, value) {
  if (value === null || value === undefined || value === '') return;
  const row = document.createElement('p');
  row.className = 'activity-record__meta';
  const strong = document.createElement('strong');
  strong.textContent = label + ': ';
  const codeLike = /hash|message id|thread id/i.test(label);
  const detail = document.createElement(codeLike ? 'code' : 'span');
  detail.textContent = value;
  row.append(strong, detail);
  container.append(row);
}

function renderSentHistoryItem(item) {
  const card = document.createElement('article');
  card.className = 'activity-record activity-record--sent';

  const heading = document.createElement('div');
  heading.className = 'activity-record__heading';
  const title = document.createElement('strong');
  title.textContent = item.submissionId ? 'Submitted to Outlook' : 'Sent';
  const date = document.createElement('span');
  date.textContent = formatAuditTime(item.sentAt);
  heading.append(title, date);

  const body = document.createElement('div');
  appendActivityField(body, 'Approved by', item.approvedBy || item.actorId);
  appendActivityField(body, 'Content hash', item.contentHash);
  appendActivityField(body, 'Message ID', item.providerMessageId);
  appendActivityField(body, 'Thread ID', item.providerThreadId);
  appendActivityField(body, 'Draft submission ID', item.submissionId);
  appendActivityField(body, 'Approval ID', item.approvalId);

  card.append(heading, body);
  return card;
}

function renderAuditItem(item) {
  const card = document.createElement('article');
  card.className = 'activity-record';

  const heading = document.createElement('div');
  heading.className = 'activity-record__heading';
  const title = document.createElement('strong');
  title.textContent = auditEventLabel(item.eventType);
  const date = document.createElement('span');
  date.textContent = formatAuditTime(item.occurredAt);
  heading.append(title, date);

  const body = document.createElement('div');
  appendActivityField(body, 'Actor', item.actorId);
  appendActivityField(body, 'State', item.state);
  appendActivityField(body, 'Content hash', item.contentHash);
  appendActivityField(body, 'Message ID', item.providerMessageId);
  appendActivityField(body, 'Thread ID', item.providerThreadId);
  appendActivityField(body, 'Draft submission ID', item.submissionId);
  appendActivityField(body, 'Error', item.errorCode);
  const stageLabels = {
    verify_account: 'Verify Outlook account', verify_source: 'Verify source message', reply_session: 'Resolve reply session',
    create_reply: 'Create reply draft', validate_created_reply: 'Check new draft', update_reply: 'Set approved draft content',
    readback_reply: 'Read back approved draft', validate_reply: 'Check exact draft content', send_reply: 'Submit approved draft'
  };
  appendActivityField(body, 'Stage', Object.hasOwn(stageLabels, item.failureStage) ? stageLabels[item.failureStage] : null);

  card.append(heading, body);
  return card;
}

async function loadReplyActivity() {
  if (!sentHistoryList || !auditList) return;
  const provider = activeProvider;
  for (const section of mailActivitySections) section.hidden = false;
  sentHistoryList.replaceChildren();
  auditList.replaceChildren();
  try {
    const [history, audit] = await Promise.all([
      providerApi('/reply/history?limit=10'),
      providerApi('/reply/audit?limit=25')
    ]);

    if (provider !== activeProvider) return;
    sentHistoryList.replaceChildren();
    const sentItems = Array.isArray(history.items) ? history.items : [];
    sentHistoryEmpty.textContent = 'No approved replies have been sent yet.';
    sentHistoryEmpty.hidden = sentItems.length > 0;
    for (const item of sentItems) sentHistoryList.append(renderSentHistoryItem(item));

    auditList.replaceChildren();
    const auditItems = Array.isArray(audit.items) ? audit.items : [];
    auditEmpty.textContent = 'No reply workflow events yet.';
    auditEmpty.hidden = auditItems.length > 0;
    for (const item of auditItems) auditList.append(renderAuditItem(item));
  } catch (error) {
    if (provider !== activeProvider) return;
    sentHistoryEmpty.hidden = false;
    sentHistoryEmpty.textContent = replyMessage(error.code);
    auditEmpty.hidden = false;
    auditEmpty.textContent = replyMessage(error.code);
  }
}

if (activityRefresh) {
  activityRefresh.addEventListener('click', async () => {
    activityRefresh.disabled = true;
    try {
      await loadReplyActivity();
    } finally {
      activityRefresh.disabled = false;
    }
  });
}

function renderImportantItem(item) {
  const card = document.createElement('article');
  card.className = 'mail-card';
  const icon = document.createElement('div');
  icon.className = 'mail-card__icon mail-card__icon--amber';
  icon.textContent = '!';
  const body = document.createElement('div');
  body.className = 'mail-card__body';
  const top = document.createElement('div');
  top.className = 'mail-card__topline';
  const sender = document.createElement('span');
  sender.textContent = item.evidence?.sender?.name || item.evidence?.sender?.address || 'Mail';
  const date = document.createElement('span');
  date.textContent = item.evidence?.timestamp ? new Date(item.evidence.timestamp).toLocaleDateString('en-AU') : '';
  top.append(sender, date);
  const title = document.createElement('h3');
  title.textContent = item.evidence?.subject || '(no subject)';
  const summary = document.createElement('p');
  summary.textContent = item.summary || item.importance?.reasons?.join(' ') || 'Review this message.';
  const actions = document.createElement('div');
  actions.className = 'mail-card__actions';
  const tag = document.createElement('span');
  tag.className = 'signal-tag';
  tag.textContent = item.classification?.category === 'security_review' ? 'Security review' : 'Important';
  actions.append(tag);
  const explainId = item.evidence?.explainId || item.evidence?.providerMessageId || item.evidence?.messageId;
  if (explainId) {
    const explain = document.createElement('button');
    explain.type = 'button';
    explain.className = 'record-action';
    explain.textContent = 'Explain';
    explain.dataset.messageId = explainId;
    actions.append(explain);
  }
  body.append(top, title, summary, actions);
  card.append(icon, body);
  return card;
}

async function loadImportant({ force = false } = {}) {
  if (importantLoadPromise) return importantLoadPromise;
  if (!force && importantLoadedAt > 0 && Date.now() - importantLoadedAt < IMPORTANT_CACHE_MS) return;

  importantLoadPromise = (async () => {
    importantEmpty.hidden = false;
    importantEmpty.querySelector('h3').textContent = `Checking ${providerLabel()}…`;
    importantEmpty.querySelector('p').textContent = `Scanning a bounded set of ${providerLabel()} messages for review signals.`;
    importantList.replaceChildren();
    try {
      const result = await providerApi('/important');
      importantCount.textContent = String(result.items.length);
      importantEmpty.hidden = result.items.length > 0;
      if (result.items.length === 0) {
        importantEmpty.querySelector('h3').textContent = 'No important items found';
        importantEmpty.querySelector('p').textContent = `The bounded ${providerLabel()} scan did not find review signals in the current result set.`;
      }
      for (const item of result.items) importantList.append(renderImportantItem(item));
      importantLoadedAt = Date.now();
    } catch (error) {
      importantCount.textContent = '0';
      importantEmpty.hidden = false;
      importantEmpty.querySelector('h3').textContent = 'Important Mail unavailable';
      importantEmpty.querySelector('p').textContent = connectionMessage(error.code);
    } finally {
      importantLoadPromise = null;
    }
  })();

  return importantLoadPromise;
}

function renderMailItem(item) {
  const card = document.createElement('article');
  card.className = 'mail-row';
  card.dataset.messageId = item.id;
  const main = document.createElement('span');
  main.className = 'mail-row__main';
  const sender = document.createElement('strong');
  sender.textContent = item.sender?.name || item.sender?.address || 'Unknown sender';
  const subject = document.createElement('span');
  subject.textContent = item.subject || '(no subject)';
  main.append(sender, subject);
  const meta = document.createElement('span');
  meta.className = 'mail-row__meta';
  meta.textContent = item.timestamp ? new Date(item.timestamp).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '';
  const explain = document.createElement('button');
  explain.type = 'button';
  explain.className = 'mail-row__explain';
  explain.textContent = 'Explain';
  explain.dataset.messageId = item.explainId || item.id;
  if (item.readState === 'unread') card.classList.add('mail-row--unread');
  card.append(main, meta, explain);
  return card;
}

async function loadMail() {
  mailEmpty.hidden = false;
  mailEmpty.querySelector('h3').textContent = `Checking ${providerLabel()}…`;
  mailList.replaceChildren();
  try {
    const result = await providerApi('/mail');
    mailEmpty.hidden = result.items.length > 0;
    if (result.items.length === 0) {
      mailEmpty.querySelector('h3').textContent = 'No mail found';
      mailEmpty.querySelector('p').textContent = `No messages were returned by the bounded ${providerLabel()} request.`;
    }
    for (const item of result.items) mailList.append(renderMailItem(item));
  } catch (error) {
    mailEmpty.hidden = false;
    mailEmpty.querySelector('h3').textContent = 'Mail unavailable';
    mailEmpty.querySelector('p').textContent = connectionMessage(error.code);
  }
}

mailList.addEventListener('click', async (event) => {
  const button = event.target.closest('.mail-row__explain[data-message-id]');
  if (!button) return;
  await showExplanation(button.dataset.messageId);
});

importantList.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-message-id]');
  if (!button) return;
  selectView('mail');
  await showExplanation(button.dataset.messageId);
});

mailDetail.addEventListener('click', async (event) => {
  const doctor = event.target.closest('[data-outlook-doctor-message-id]');
  if (doctor) {
    doctor.disabled = true;
    const originalText = doctor.textContent;
    doctor.textContent = 'Checking Outlook…';
    try {
      const result = await api('/outlook/doctor?messageId=' + encodeURIComponent(doctor.dataset.outlookDoctorMessageId || ''));
      const container = doctor.closest('.reply-review') || mailDetail;
      renderOutlookDoctor(container, result);
      doctor.textContent = result.status === 'ready' ? 'Doctor passed' : 'Doctor found blocker';
    } catch (error) {
      doctor.textContent = 'Doctor unavailable';
      const message = document.createElement('p');
      message.className = 'status-line';
      message.textContent = 'Outlook doctor could not complete: ' + (error.code || 'diagnostic_unavailable');
      (doctor.closest('.reply-review') || mailDetail).append(message);
    } finally {
      window.setTimeout(() => {
        doctor.textContent = originalText;
        doctor.disabled = false;
      }, 1200);
    }
    return;
  }

  const draftReply = event.target.closest('[data-reply-message-id]');
  if (draftReply) {
    draftReply.disabled = true;
    try {
      await prepareReply(draftReply.dataset.replyMessageId, draftReply.dataset.provider);
    } catch (error) {
      const message = document.createElement('p');
      message.className = 'status-line';
      message.textContent = replyMessage(error.code);
      mailDetail.append(message);
    } finally {
      draftReply.disabled = false;
    }
    return;
  }

  const action = event.target.closest('[data-reply-action]');
  if (!action) return;
  const card = action.closest('.reply-review');
  const textarea = card?.querySelector('.reply-review__body');
  const status = card?.querySelector('.reply-review__status');
  if (!card || !textarea || !status) return;

  if (card.dataset.sendBlocked === 'true') return;

  if (action.dataset.replyAction === 'enable-edit') {
    textarea.disabled = false;
    textarea.focus();
    status.textContent = 'Editing invalidates the current approval once you save.';
    action.closest('.reply-review__actions')?.replaceChildren((() => {
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'secondary-button';
      save.textContent = 'Save edit';
      save.dataset.replyAction = 'save';
      return save;
    })(), (() => {
      const review = document.createElement('button');
      review.type = 'button';
      review.className = 'primary-button';
      review.textContent = 'Review new draft';
      review.dataset.replyAction = 'review';
      return review;
    })());
    return;
  }

  const replyApi = (path, options) => api(providerPath(path, card.dataset.provider), options);
  action.disabled = true;
  try {
    if (action.dataset.replyAction === 'save') {
      const result = await replyApi('/reply/edit', {
        method: 'POST',
        body: JSON.stringify({ draftId: card.dataset.draftId, body: textarea.value })
      });
      renderReplyDraft(result.draft);
      await loadReplyActivity();
      return;
    }

    if (action.dataset.replyAction === 'review') {
      let draftId = card.dataset.draftId;
      let draft = null;
      if (textarea.value !== textarea.dataset.savedBody) {
        const edited = await replyApi('/reply/edit', {
          method: 'POST',
          body: JSON.stringify({ draftId, body: textarea.value })
        });
        draft = edited.draft;
        draftId = draft.id;
      }
      const result = await replyApi('/reply/review', {
        method: 'POST',
        body: JSON.stringify({ draftId })
      });
      renderReplyDraft(result.draft, result.approval);
      await loadReplyActivity();
      return;
    }

    if (action.dataset.replyAction === 'approve') {
      const result = await replyApi('/reply/approve', {
        method: 'POST',
        body: JSON.stringify({
          approvalId: card.dataset.approvalId,
          contentHash: card.dataset.contentHash
        })
      });
      renderReplyDraft(result.draft, result.approval);
      await loadReplyActivity();
      return;
    }

    if (action.dataset.replyAction === 'send') {
      const confirmed = window.confirm('Send this exact approved reply now? This action is immediate.');
      if (!confirmed) return;
      card.dataset.sendBlocked = 'true';
      for (const button of card.querySelectorAll('[data-reply-action]')) button.disabled = true;
      textarea.disabled = true;
      status.textContent = 'Sending the approved reply. Do not retry while the result is pending.';
      const result = await replyApi('/reply/send', {
        method: 'POST',
        body: JSON.stringify({ approvalId: card.dataset.approvalId })
      });
      const sentDraft = {
        id: card.dataset.draftId,
        providerType: card.dataset.provider,
        accountLabel: card.dataset.accountLabel,
        accountId: card.dataset.provider === 'outlook' ? 'account_outlook_pilot' : 'account_gmail_pilot',
        subject: card.dataset.subject,
        recipients: {
          to: [{
            name: card.dataset.recipientName || '',
            address: card.dataset.recipientAddress || ''
          }]
        },
        body: textarea.value,
        contentHash: card.dataset.contentHash,
        state: result.approval.state
      };
      renderReplyDraft(sentDraft, result.approval);
      await loadReplyActivity();
      return;
    }
  } catch (error) {
    if (card.dataset.sendBlocked === 'true') {
      const actions = card.querySelector('.reply-review__actions');
      actions?.replaceChildren();
      if (card.dataset.provider === 'outlook' && card.dataset.sourceMessageId) {
        const doctor = document.createElement('button');
        doctor.type = 'button';
        doctor.className = 'secondary-button';
        doctor.textContent = 'Run Outlook doctor';
        doctor.dataset.outlookDoctorMessageId = card.dataset.sourceMessageId;
        actions?.append(doctor);
      }
      status.textContent = ['send_ambiguous_reconciliation_required', 'send_in_progress_reconciliation_required', 'send_failed_new_approval_required'].includes(error.code)
        ? replyMessage(error.code)
        : ['approval_expired', 'content_changed', 'explicit_approval_required'].includes(error.code)
          ? 'This approval cannot send. Sending is blocked; prepare a new draft for exact review and approval.'
        : 'Send result could not be confirmed. Sending is blocked. Check Sent Items, Drafts and Audit trail before preparing another reply.';
      await loadReplyActivity();
    } else status.textContent = replyMessage(error.code);
  } finally {
    action.disabled = card.dataset.sendBlocked === 'true';
  }
});

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('IndexedDB is unavailable.'));
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(REMINDER_STORE)) db.createObjectStore(REMINDER_STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(PEOPLE_STORE)) db.createObjectStore(PEOPLE_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Local pilot storage is unavailable.'));
    request.onblocked = () => reject(new Error('Local pilot storage is blocked.'));
  });
}

async function allRecords(storeName) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readonly');
    const request = transaction.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error || new Error('Could not read local records.'));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error('Could not read local records.')); };
  });
}

async function saveRecord(storeName, record) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).put(record);
    transaction.oncomplete = () => { db.close(); resolve(record); };
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error('Could not save local record.')); };
    transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Could not save local record.')); };
  });
}

async function deleteRecord(storeName, id) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).delete(id);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error('Could not delete local record.')); };
  });
}

function makeId(prefix) {
  const suffix = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${suffix}`;
}

function createActionButton(label, action, recordId) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'record-action';
  button.textContent = label;
  button.dataset.action = action;
  button.dataset.recordId = recordId;
  return button;
}

function reminderStateLabel(state) {
  if (state === 'waiting') return 'Waiting on';
  if (state === 'done') return 'Done';
  return 'To do';
}

async function renderReminders() {
  const list = document.querySelector('#reminder-list');
  const empty = document.querySelector('#reminder-empty');
  const reminders = (await allRecords(REMINDER_STORE)).sort((a, b) => String(a.due || '9999-12-31').localeCompare(String(b.due || '9999-12-31')));
  list.replaceChildren();
  document.querySelector('#reminder-count').textContent = String(reminders.length);
  document.querySelector('#open-count').textContent = String(reminders.filter((item) => item.state === 'open').length);
  document.querySelector('#waiting-count').textContent = String(reminders.filter((item) => item.state === 'waiting').length);
  empty.hidden = reminders.length > 0;
  for (const reminder of reminders) {
    const card = document.createElement('article');
    card.className = 'record-card';
    const body = document.createElement('div');
    body.className = 'record-card__body';
    const title = document.createElement('h3');
    title.textContent = reminder.title;
    const meta = document.createElement('p');
    meta.className = 'record-meta';
    meta.textContent = [reminderStateLabel(reminder.state), reminder.due ? `Due ${reminder.due}` : ''].filter(Boolean).join(' · ');
    body.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'record-actions';
    if (reminder.state !== 'done') actions.append(createActionButton('Done', 'done-reminder', reminder.id));
    actions.append(createActionButton('Delete', 'delete-reminder', reminder.id));
    card.append(body, actions);
    list.append(card);
  }
}

async function renderPeople() {
  const list = document.querySelector('#people-list');
  const empty = document.querySelector('#people-empty');
  const people = (await allRecords(PEOPLE_STORE)).sort((a, b) => a.name.localeCompare(b.name));
  list.replaceChildren();
  document.querySelector('#people-count').textContent = String(people.length);
  empty.hidden = people.length > 0;
  for (const person of people) {
    const card = document.createElement('article');
    card.className = 'record-card';
    const body = document.createElement('div');
    body.className = 'record-card__body';
    const name = document.createElement('h3');
    name.textContent = person.name;
    body.append(name);
    if (person.context) {
      const context = document.createElement('p');
      context.className = 'record-meta';
      context.textContent = person.context;
      body.append(context);
    }
    const actions = document.createElement('div');
    actions.className = 'record-actions';
    actions.append(createActionButton('Delete', 'delete-person', person.id));
    card.append(body, actions);
    list.append(card);
  }
}

document.querySelector('#reminder-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const status = document.querySelector('#reminder-status');
  const title = document.querySelector('#reminder-title').value.trim();
  if (!title) return;
  button.disabled = true;
  status.textContent = 'Saving…';
  try {
    await saveRecord(REMINDER_STORE, {
      id: makeId('reminder'),
      title,
      state: document.querySelector('#reminder-state').value === 'waiting' ? 'waiting' : 'open',
      due: document.querySelector('#reminder-due').value || '',
      createdAt: new Date().toISOString()
    });
    form.reset();
    status.textContent = 'Reminder saved on this device.';
    await renderReminders();
  } catch {
    status.textContent = 'Could not save this reminder on the device.';
  } finally { button.disabled = false; }
});

document.querySelector('#person-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const status = document.querySelector('#people-status');
  const name = document.querySelector('#person-name').value.trim();
  if (!name) return;
  button.disabled = true;
  status.textContent = 'Saving…';
  try {
    await saveRecord(PEOPLE_STORE, {
      id: makeId('person'),
      name,
      context: document.querySelector('#person-context').value.trim(),
      createdAt: new Date().toISOString()
    });
    form.reset();
    status.textContent = 'Person saved on this device.';
    await renderPeople();
  } catch {
    status.textContent = 'Could not save this person on the device.';
  } finally { button.disabled = false; }
});

document.querySelector('#reminder-list').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const id = button.dataset.recordId;
  if (button.dataset.action === 'delete-reminder') await deleteRecord(REMINDER_STORE, id);
  if (button.dataset.action === 'done-reminder') {
    const reminder = (await allRecords(REMINDER_STORE)).find((item) => item.id === id);
    if (reminder) await saveRecord(REMINDER_STORE, { ...reminder, state: 'done' });
  }
  await renderReminders();
});

document.querySelector('#people-list').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action="delete-person"]');
  if (!button) return;
  await deleteRecord(PEOPLE_STORE, button.dataset.recordId);
  await renderPeople();
});

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRecognition) {
  voiceButton.hidden = false;
  voiceButton.addEventListener('click', () => {
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-AU';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    voiceStatus.textContent = 'Listening…';
    voiceButton.disabled = true;
    recognition.addEventListener('result', (event) => {
      askInput.value = event.results[0][0].transcript;
      voiceStatus.textContent = 'Voice input captured. Review it before asking.';
    });
    recognition.addEventListener('error', () => { voiceStatus.textContent = 'Voice input was unavailable. You can keep typing.'; });
    recognition.addEventListener('end', () => { voiceButton.disabled = false; });
    recognition.start();
  });
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  installButton.hidden = false;
  installHelp.textContent = 'This browser can install Life Agent as an app.';
});
installButton.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  installButton.hidden = true;
});
if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) {
  installHelp.textContent = 'Life Agent is running from your Home Screen.';
  installButton.hidden = true;
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').catch(() => {
      installHelp.textContent = 'Offline setup is unavailable until this site is served securely.';
    });
  });
}

Promise.all([renderReminders(), renderPeople()]).catch(() => {
  document.querySelector('#reminder-status').textContent = 'Local reminder storage is unavailable in this browser.';
  document.querySelector('#people-status').textContent = 'Local people storage is unavailable in this browser.';
});

const initialView = labels[window.location.hash.slice(1)] ? window.location.hash.slice(1) : 'ask';
selectView(initialView);
loadStatus();
