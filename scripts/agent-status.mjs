/** Summarize current coordination evidence. Only the staging helper grants a turn. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { changes, checkout, git, helper, localPath, root } from './checkout.mjs';

const tree = checkout();
const branch = git('branch', '--show-current') || 'detached';
const paths = changes();
const coordinationRoot = tree.linked ? tree.main : root;
const staged = paths.filter(({index}) => ![' ', '?'].includes(index)).map(p => p.file);
const selected = process.argv.slice(2).map(localPath);
const instructions = new Set(['AGENTS.md', 'BUILD.md', 'docs/COMPUTE-ENGINE-BOX-SPECIFICS.md']);
for (const name of selected.length ? selected : paths.map(p => p.file)) {
  if (/^(src|test)(\/|$)/.test(name)) {
    instructions.add('ARCHITECTURE.md');
    instructions.add('test/compute-engine/README.md');
    if (/\/(compilation|compile\.ts|runtime\.ts)(\/|$)/.test(name))
      instructions.add('docs/COMPILATION-MODEL.md');
    if (/^(src|test)\/epsil(\/|$|\.ts$)/.test(name))
      instructions.add('docs/EPSIL-LANGUAGE-MODEL.md');
  }
  let dir = name || '.';
  while (true) {
    for (const guide of ['AGENTS.md', 'README.md']) {
      const file = join(dir, guide);
      if (existsSync(join(root, file))) instructions.add(file);
    }
    if (dir.startsWith('test/') || dir.startsWith('test' + sep)) {
      const guide = join('src', dir.slice(5), 'AGENTS.md');
      if (existsSync(join(root, guide))) instructions.add(guide);
    }
    if (dir === '.' || dir === dirname(dir)) break;
    dir = dirname(dir);
  }
}

function summarize(items, limit = 8) {
  const extra = items.length - limit;
  return (
    items.slice(0, limit).join(', ') + (extra > 0 ? ` (+${extra} more)` : '') ||
    'none'
  );
}

console.log(
  `${tree.linked ? 'Linked worktree' : 'Main checkout'} · ${branch} @ ${git('rev-parse', '--short', 'HEAD')} · ${paths.length} changed paths`,
);
console.log('Index (staged):', summarize(staged));
console.log(
  'Working tree (unstaged):',
  summarize(
    paths.filter(p => p.work !== ' ').map(p => p.file),
  ),
);
console.log('Guides:', [...instructions].join(', '));

// Use only local session metadata. A working directory does not establish file ownership.
const sessions = join(homedir(), '.claude/sessions');
function sessionFiles() {
  try {
    return readdirSync(sessions);
  } catch {
    return [];
  }
}
const peers = [];
if (process.env.CODEX_THREAD_ID)
  peers.push('codex-' + process.env.CODEX_THREAD_ID);
if (existsSync(sessions)) {
  for (const file of sessionFiles()) {
    if (!/^\d+\.json$/.test(file)) continue;
    try {
      const session = JSON.parse(readFileSync(join(sessions, file), 'utf8'));
      if (
        !session.cwd ||
        !session.name ||
        session.pid !== Number(file.split('.')[0])
      )
        continue;
      const area = relative(coordinationRoot, session.cwd);
      if (
        area.split(sep).includes('..') ||
        resolve(coordinationRoot, area) !== resolve(session.cwd)
      )
        continue;
      try {
        process.kill(session.pid, 0);
      } catch (error) {
        if (error.code !== 'EPERM') continue;
      }
      peers.push(`${session.name} (${area || '.'})`);
    } catch {
      // A session may exit while the directory is being read.
    }
  }
}
console.log('Visible sessions:', summarize(peers));

function tool(name, ...args) {
  return execFileSync(
    process.execPath,
    [helper(name), ...args],
    {
      cwd: coordinationRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    },
  ).trim();
}

try {
  const queue = JSON.parse(
    tool('staging-queue', 'status', '--json', '--snapshot'),
  );
  const active = queue.entries.filter((entry) =>
    ['waiting', 'staging', 'staged'].includes(entry.status),
  );
  if (tree.linked) console.log('Staging and reusable checks refer to:', tree.main);
  console.log('Staging queue:', active.length || 'empty');
  for (const entry of active)
    console.log(
      `  ${entry.owner} (${entry.status}) · ${summarize(entry.files, 4)}`,
    );
  if (queue.unclaimed?.length)
    console.log('Unclaimed staged files:', summarize(queue.unclaimed));
  const current = queue.gates.filter(
    (g) => g.key === queue.key && g.result === 'pass',
  );
  console.log(
    'Reusable checks on the main checkout:',
    summarize(current.map((g) => g.name + ' by ' + g.owner)),
  );
} catch {
  console.log('Staging queue and reusable checks unavailable');
}
try {
  console.log(tool('box-lock', 'status', '--snapshot'));
} catch {
  console.log('Box lock and validation queue unavailable');
}

// suite-status can advance the green mark. Read its records without writing.
const state = process.env.XDG_STATE_HOME || join(homedir(), '.local/state');
function record(path) {
  try {
    return JSON.parse(readFileSync(join(state, path), 'utf8'));
  } catch {
    return undefined;
  }
}
const last = record('compute-engine-ci-nightly/last.json');
const green = record('suite-status/compute-engine.json')?.green;
const sha = last?.result === 'passed' && !(Date.parse(green?.at) > Date.parse(last.endedAt))
  ? last.sha : green?.sha;
let count = 'unknown';
if (typeof sha === 'string' && /^[a-f0-9]{40,64}$/.test(sha)) {
  try {
    count = git('rev-list', '--count', sha + '..HEAD');
  } catch {
    // A shallow clone may not contain the passing commit.
  }
}
console.log('Last complete suite:', last?.result ?? 'unavailable',
  String(last?.sha ?? '').slice(0, 8), '· commits since pass:', count);
