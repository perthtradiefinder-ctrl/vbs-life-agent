import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('index.html');
const client = read('src/main.js');

for (const marker of [
  'name="viewport"',
  'data-view="ask"',
  'data-view="important"',
  'data-view="mail"',
  'data-view="reminders"',
  'data-view="people"',
  'id="gmail-status"',
  'id="gmail-connect"',
  'id="gmail-disconnect"',
  'id="outlook-reconnect"',
  'id="important-list"',
  'id="mail-list"',
  'id="reminder-status"',
  'id="people-status"'
]) {
  if (!html.includes(marker)) throw new Error(`Shell acceptance marker missing: ${marker}`);
}

if (/<input[^>]+type=["']password/i.test(html)) throw new Error('Client shell must not contain credential fields');

for (const forbidden of [
  /XMLHttpRequest/i,
  /localStorage/i,
  /sessionStorage/i,
  /document\.cookie/i,
  /GMAIL_LIVE_ACCESS_TOKEN/i,
  /GMAIL_REFRESH_TOKEN/i,
  /client_secret/i,
  /https:\/\/gmail\.googleapis\.com/i
]) {
  if (forbidden.test(client)) throw new Error(`Client shell contains a forbidden credential/provider boundary: ${forbidden}`);
}

if (!client.includes("const API_BASE = '/api/pilot'")) throw new Error('Pilot API must use the same-origin provider-neutral server route');
if (!client.includes('fetch(API_BASE + path')) throw new Error('Functional pilot must call the same-origin pilot API');
if (!fs.existsSync(path.join(root, 'manifest.webmanifest'))) throw new Error('Installable shell manifest is missing');

console.log('Mobile shell contract passed; five-screen navigation, same-origin pilot API and client credential boundary are present.');
