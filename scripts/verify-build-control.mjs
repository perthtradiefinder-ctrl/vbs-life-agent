import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const required = [
  'MASTER_PRD.md',
  'PRD.json',
  'PROMPT.md',
  'AGENTS.md',
  'SECURITY_INVARIANTS.md',
  'ACCEPTANCE_TESTS.md',
  'PROGRESS.md',
  'README.md',
  '.env.example',
  '.github/workflows/ci.yml',
  'fixtures/README.md'
];

for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) {
    throw new Error('Missing required build-control file: ' + file);
  }
}

const prd = JSON.parse(fs.readFileSync(path.join(root, 'PRD.json'), 'utf8'));
if (prd.product !== 'VBS Life Agent' || prd.active_sprint !== true) {
  throw new Error('PRD product or active sprint flag is invalid');
}
if (!Array.isArray(prd.stories) || prd.stories.length < 10) {
  throw new Error('PRD must contain the complete story sequence');
}

const ids = new Set(prd.stories.map((story) => story.id));
if (ids.size !== prd.stories.length) {
  throw new Error('PRD story IDs must be unique');
}

const eligible = prd.stories.filter((story) => {
  if (story.passes || story.blocked) return false;
  return (story.dependencies || []).every((dependency) =>
    prd.stories.some((candidate) => candidate.id === dependency && candidate.passes === true)
  );
});
if (eligible.length === 0) {
  const unfinished = prd.stories.filter((story) => !story.passes);
  if (unfinished.length === 0) {
    console.log('Build-control checks passed; all stories are complete.');
  } else {
    console.log('Build-control checks passed; no eligible story is available. Blocked or dependency-gated stories: ' + unfinished.map((story) => story.id).join(', ') + '.');
  }
} else {
  console.log('Build-control checks passed; next eligible story is ' + eligible[0].id + '. Dependency-ready stories: ' + eligible.length + '.');
}

const security = fs.readFileSync(path.join(root, 'SECURITY_INVARIANTS.md'), 'utf8');
for (const phrase of ['no direct send capability', 'single-use', 'grounded in retrieved evidence']) {
  if (!security.toLowerCase().includes(phrase)) {
    throw new Error('Security invariant missing: ' + phrase);
  }
}
