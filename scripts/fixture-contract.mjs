import fs from 'node:fs';
import path from 'node:path';

const policy = fs.readFileSync(path.join(process.cwd(), 'fixtures', 'README.md'), 'utf8').toLowerCase();
for (const phrase of ['synthetic', 'dedicated test accounts', 'important personal mailboxes']) {
  if (!policy.includes(phrase)) throw new Error('Fixture policy missing: ' + phrase);
}
const entries = fs.readdirSync(path.join(process.cwd(), 'fixtures')).filter((name) => name !== 'README.md');
if (entries.length !== 0) throw new Error('Real or unreviewed fixture files are present');
console.log('Fixture policy passed; no mailbox fixture files are present.');

