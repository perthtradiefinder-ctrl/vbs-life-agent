import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('index.html');
const client = read('src/main.js');
const worker = read('service-worker.js');
const manifest = JSON.parse(read('manifest.webmanifest'));
const runbook = read('PILOT_RUNBOOK.md');
const netlify = read('netlify.toml');

for (const marker of [
  'apple-mobile-web-app-capable',
  'rel="manifest"',
  'id="voice-button"',
  'id="reminder-form"',
  'id="reminder-list"',
  'id="waiting-count"',
  'id="person-form"',
  'id="people-list"',
  'id="gmail-status"',
  'id="gmail-connect"',
  'id="gmail-disconnect"',
  'id="outlook-status"',
  'id="outlook-connect"',
  'id="outlook-use"',
  'id="mail-provider-pill"',
  'id="important-list"',
  'id="mail-list"',
  'data-quick-prompt="What needs my attention?"',
  'data-quick-prompt="Do I have any invoices due?"',
  'data-quick-prompt="How much do I need to pay?"',
  'id="sent-history-list"',
  'id="audit-list"',
  '>Sent history<',
  '>Audit trail<'
]) {
  if (!html.includes(marker)) throw new Error(`Pilot UI marker missing: ${marker}`);
}

for (const marker of [
  'indexedDB.open',
  "const API_BASE = '/api/pilot'",
  "providerApi('/ask'",
  "providerApi('/important'",
  "providerApi('/mail'",
  "providerApi('/explain?messageId='",
  "api(providerPath('/reply/prepare', provider)",
  "replyApi('/reply/edit'",
  "replyApi('/reply/review'",
  "replyApi('/reply/approve'",
  "replyApi('/reply/send'",
  "'Send approved reply'",
  "'Approve exact draft'",
  "'Run Outlook doctor'",
  "'Proxy reason'",
  "doctor.dataset.outlookDoctorMessageId = messageId",
  "actions.prepend(doctor)",
  "'/outlook/doctor?messageId='",
  "providerApi('/reply/history?limit=10')",
  "providerApi('/reply/audit?limit=25')",
  "window.location.assign(API_BASE + '/connect/start')",
  "window.location.assign(API_BASE + '/outlook/connect/start')",
  "activateProvider('outlook')",
  "activateProvider('gmail')",
  "item.explainId || item.id",
  "evidence.explainId || evidence.providerMessageId || evidence.messageId",
  "api('/connect/disconnect'",
  'SpeechRecognition',
  "navigator.serviceWorker.register('/service-worker.js')"
]) {
  if (!client.includes(marker)) throw new Error(`Pilot client marker missing: ${marker}`);
}

for (const forbidden of [/localStorage/i,/sessionStorage/i,/document\.cookie/i,/GMAIL_LIVE_ACCESS_TOKEN/i,/GMAIL_REFRESH_TOKEN/i,/client_secret/i]) {
  if (forbidden.test(client)) throw new Error(`Pilot client contains prohibited boundary: ${forbidden}`);
}

if (!worker.includes("CACHE_NAME = 'vbs-life-agent-shell-v17'")) throw new Error('Service worker cache version was not advanced');
if (!worker.includes("url.pathname.startsWith('/api/')")) throw new Error('Service worker must never cache pilot API responses');
if (manifest.display !== 'standalone') throw new Error('Manifest must use standalone display');
if (!netlify.includes('publish = "dist"')) throw new Error('Netlify must publish only the built public directory');
if (!netlify.includes('directory = "netlify/functions"')) throw new Error('Netlify functions directory is missing');

for (const marker of ['Ambiguous send','Do not automatically resend','Rollback','Disable outbound','PWA reset']) {
  if (!runbook.includes(marker)) throw new Error(`Pilot runbook marker missing: ${marker}`);
}

console.log('Pilot check passed; functional UI markers, safe local persistence, uncached same-origin API, restricted static publish and rollback runbook are present.');
