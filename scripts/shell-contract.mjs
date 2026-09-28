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
  'data-view-panel="ask"',
  'data-view-panel="important"',
  'data-view-panel="mail"',
  'data-view-panel="reminders"',
  'data-view-panel="people"',
  'Gmail is the active pilot provider',
  'Pilot ready',
  'Deferred'
]) {
  if (!html.includes(marker)) throw new Error(`Shell acceptance marker missing: ${marker}`);
}

if (/<input[^>]+type=["']password/i.test(html)) {
  throw new Error('Client shell must not contain credential fields');
}

for (const forbidden of [
  /fetch\s*\(/i,
  /XMLHttpRequest/i,
  /localStorage/i,
  /sessionStorage/i,
  /document\.cookie/i,
  /(?:password|refresh_token|client_secret|api_key)\s*=/i
]) {
  if (forbidden.test(client)) throw new Error(`Client shell contains a forbidden credential or network boundary: ${forbidden}`);
}

if (!fs.existsSync(path.join(root, 'manifest.webmanifest'))) {
  throw new Error('Installable shell manifest is missing');
}

console.log('Mobile shell contract passed; navigation, unavailable states and client credential boundary are present.');
