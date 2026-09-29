import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'src'), { recursive: true });
fs.mkdirSync(path.join(dist, 'icons'), { recursive: true });

for (const [source, target] of [
  ['index.html', 'index.html'],
  ['styles.css', 'styles.css'],
  ['manifest.webmanifest', 'manifest.webmanifest'],
  ['service-worker.js', 'service-worker.js'],
  ['src/main.js', 'src/main.js'],
  ['icons/life-agent.svg', 'icons/life-agent.svg']
]) {
  fs.copyFileSync(path.join(root, source), path.join(dist, target));
}
console.log('Static site build completed with public PWA assets only.');
