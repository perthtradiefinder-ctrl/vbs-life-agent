import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const html = read('index.html');
const client = read('src/main.js');
const worker = read('service-worker.js');
const manifest = JSON.parse(read('manifest.webmanifest'));
const runbook = read('PILOT_RUNBOOK.md');
const prd = JSON.parse(read('PRD.json'));

function requireMarker(content, marker, label) {
  if (!content.includes(marker)) throw new Error(`${label} missing: ${marker}`);
}

for (const marker of [
  'apple-mobile-web-app-capable',
  'rel="manifest"',
  'rel="apple-touch-icon"',
  'id="install-card"',
  'id="voice-button"',
  'id="reminder-form"',
  'id="reminder-list"',
  'id="waiting-count"',
  'id="person-form"',
  'id="people-list"',
  'Gmail is the active pilot provider',
  'Pilot ready'
]) {
  requireMarker(html, marker, 'Pilot UI marker');
}

for (const marker of [
  'indexedDB.open',
  "const REMINDER_STORE = 'reminders'",
  "const PEOPLE_STORE = 'people'",
  'SpeechRecognition',
  "navigator.serviceWorker.register('/service-worker.js')",
  "window.matchMedia('(display-mode: standalone)')"
]) {
  requireMarker(client, marker, 'Pilot client marker');
}

for (const forbidden of [
  /localStorage/i,
  /sessionStorage/i,
  /document\.cookie/i,
  /GMAIL_LIVE_ACCESS_TOKEN/i,
  /refresh_token/i,
  /client_secret/i
]) {
  if (forbidden.test(client)) throw new Error(`Pilot client contains prohibited boundary: ${forbidden}`);
}

for (const marker of [
  "self.addEventListener('install'",
  "self.addEventListener('activate'",
  "self.addEventListener('fetch'",
  "caches.open(CACHE_NAME)",
  "caches.match('/index.html')"
]) {
  requireMarker(worker, marker, 'Service worker marker');
}

if (manifest.name !== 'VBS Life Agent') throw new Error('Manifest name is incorrect');
if (manifest.display !== 'standalone') throw new Error('Manifest must use standalone display');
if (manifest.start_url !== '/' || manifest.scope !== '/') throw new Error('Manifest start_url/scope must be root');
if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) throw new Error('Manifest icon is missing');

for (const marker of [
  'Ambiguous send',
  'Do not automatically resend',
  'Rollback',
  'Disable outbound',
  'PWA reset'
]) {
  requireMarker(runbook, marker, 'Pilot runbook marker');
}

const la10 = prd.stories.find((story) => story.id === 'LA-10-01');
if (!la10) throw new Error('LA-10-01 is missing from PRD.json');
if (!la10.dependencies.includes('LA-09-01')) throw new Error('LA-10-01 must depend on LA-09-01');

console.log('Pilot check passed; installable PWA markers, local reminders/people/waiting-on, optional voice, Gmail pilot status and rollback/reconciliation runbook are present.');
