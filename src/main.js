const labels = {
  ask: 'Ask',
  important: 'Important',
  mail: 'Mail',
  reminders: 'Reminders',
  people: 'People'
};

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
const voiceButton = document.querySelector('#voice-button');
const voiceStatus = document.querySelector('#voice-status');
const installButton = document.querySelector('#install-button');
const installHelp = document.querySelector('#install-help');

let deferredInstallPrompt = null;

function selectView(view) {
  const nextLabel = labels[view] || labels.ask;
  pageTitle.textContent = nextLabel;

  for (const panel of panels) {
    panel.hidden = panel.dataset.viewPanel !== view;
  }

  for (const item of navigation) {
    const active = item.dataset.view === view;
    item.classList.toggle('nav-item--active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
}

for (const item of navigation) {
  item.addEventListener('click', () => selectView(item.dataset.view));
}

for (const prompt of document.querySelectorAll('[data-quick-prompt]')) {
  prompt.addEventListener('click', () => {
    askInput.value = prompt.dataset.quickPrompt;
    askInput.focus();
  });
}

document.querySelector('#ask-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const question = askInput.value.trim();
  responseText.textContent = question
    ? 'The pilot shell is ready. A mailbox answer is shown only after the secure server retrieves bounded Gmail evidence.'
    : 'Ask a question or use a quick prompt. Mailbox answers require retrieved evidence.';
  response.hidden = false;
});

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(REMINDER_STORE)) {
        db.createObjectStore(REMINDER_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(PEOPLE_STORE)) {
        db.createObjectStore(PEOPLE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Local pilot storage is unavailable.'));
  });
}

async function withStore(storeName, mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;
    try {
      result = action(store);
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => {
      db.close();
      resolve(result);
    };
    transaction.onerror = () => {
      db.close();
      reject(new Error('Local pilot storage transaction failed.'));
    };
  });
}

function allRecords(storeName) {
  return new Promise(async (resolve, reject) => {
    let db;
    try {
      db = await openDatabase();
      const transaction = db.transaction(storeName, 'readonly');
      const request = transaction.objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(new Error('Could not read local pilot records.'));
      transaction.oncomplete = () => db.close();
    } catch (error) {
      if (db) db.close();
      reject(error);
    }
  });
}

function saveRecord(storeName, record) {
  return withStore(storeName, 'readwrite', (store) => store.put(record));
}

function deleteRecord(storeName, id) {
  return withStore(storeName, 'readwrite', (store) => store.delete(id));
}

function makeId(prefix) {
  const suffix = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
  const total = document.querySelector('#reminder-count');
  const openCount = document.querySelector('#open-count');
  const waitingCount = document.querySelector('#waiting-count');

  const reminders = (await allRecords(REMINDER_STORE)).sort((left, right) => {
    if (left.state === 'done' && right.state !== 'done') return 1;
    if (right.state === 'done' && left.state !== 'done') return -1;
    return String(left.due || '9999-12-31').localeCompare(String(right.due || '9999-12-31'));
  });

  list.replaceChildren();
  total.textContent = String(reminders.length);
  openCount.textContent = String(reminders.filter((item) => item.state === 'open').length);
  waitingCount.textContent = String(reminders.filter((item) => item.state === 'waiting').length);
  empty.hidden = reminders.length > 0;

  for (const reminder of reminders) {
    const card = document.createElement('article');
    card.className = 'record-card';

    const body = document.createElement('div');
    body.className = 'record-card__body';

    const title = document.createElement('h3');
    title.textContent = reminder.title;
    body.append(title);

    const meta = document.createElement('p');
    meta.className = 'record-meta';
    const parts = [reminderStateLabel(reminder.state)];
    if (reminder.due) parts.push(`Due ${reminder.due}`);
    meta.textContent = parts.join(' · ');
    body.append(meta);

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
  const total = document.querySelector('#people-count');
  const people = (await allRecords(PEOPLE_STORE)).sort((left, right) => left.name.localeCompare(right.name));

  list.replaceChildren();
  total.textContent = String(people.length);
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
  const title = document.querySelector('#reminder-title').value.trim();
  if (!title) return;
  await saveRecord(REMINDER_STORE, {
    id: makeId('reminder'),
    title,
    state: document.querySelector('#reminder-state').value === 'waiting' ? 'waiting' : 'open',
    due: document.querySelector('#reminder-due').value || '',
    createdAt: new Date().toISOString()
  });
  event.currentTarget.reset();
  await renderReminders();
});

document.querySelector('#person-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.querySelector('#person-name').value.trim();
  if (!name) return;
  await saveRecord(PEOPLE_STORE, {
    id: makeId('person'),
    name,
    context: document.querySelector('#person-context').value.trim(),
    createdAt: new Date().toISOString()
  });
  event.currentTarget.reset();
  await renderPeople();
});

document.querySelector('#reminder-list').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const id = button.dataset.recordId;
  if (button.dataset.action === 'delete-reminder') {
    await deleteRecord(REMINDER_STORE, id);
  } else if (button.dataset.action === 'done-reminder') {
    const reminders = await allRecords(REMINDER_STORE);
    const reminder = reminders.find((item) => item.id === id);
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
    recognition.addEventListener('error', () => {
      voiceStatus.textContent = 'Voice input was unavailable. You can keep typing.';
    });
    recognition.addEventListener('end', () => {
      voiceButton.disabled = false;
    });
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
  document.querySelector('#reminder-empty p').textContent = 'Local reminder storage is unavailable in this browser.';
  document.querySelector('#people-empty p').textContent = 'Local people storage is unavailable in this browser.';
});

selectView('ask');
