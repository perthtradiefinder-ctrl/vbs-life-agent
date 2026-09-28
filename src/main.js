const labels = {
  ask: 'Ask',
  important: 'Important',
  mail: 'Mail',
  reminders: 'Reminders',
  people: 'People'
};

const panels = [...document.querySelectorAll('[data-view-panel]')];
const navigation = [...document.querySelectorAll('[data-view]')];
const pageTitle = document.querySelector('#page-title');
const askInput = document.querySelector('#ask-input');
const response = document.querySelector('#ask-response');
const responseText = document.querySelector('#response-text');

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
    ? `This offline shell received “${question}”. A connected account would be searched through the unified email layer before I answer.`
    : 'I can help you review messages and follow-ups once an account is connected securely.';
  response.hidden = false;
});

selectView('ask');
