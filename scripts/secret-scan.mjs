import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const ignored = new Set(['.git', 'node_modules', 'coverage', 'dist']);
const textExtensions = new Set(['.md', '.json', '.mjs', '.js', '.ts', '.tsx', '.yml', '.yaml', '.env', '.example', '.html', '.css', '.webmanifest']);
const patterns = [
  /-----BEGIN [A-Z ]+ PRIVATE KEY-----/i,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{12,}\b/,
  /\b(password|app_password|refresh_token|api_key|client_secret)\s*=\s*[^\s#]{8,}/i
];

function walk(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (textExtensions.has(path.extname(entry.name)) || entry.name === '.env.example') files.push(full);
  }
  return files;
}

const findings = [];
for (const file of walk(root)) {
  const relative = path.relative(root, file);
  if (relative === '.env.example') continue;
  const content = fs.readFileSync(file, 'utf8');
  for (const pattern of patterns) {
    if (pattern.test(content)) findings.push(relative + ': ' + pattern);
  }
}

if (findings.length) {
  throw new Error('Potential secret material found:\n' + findings.join('\n'));
}
console.log('Secret scan passed; no credential-shaped values found.');
