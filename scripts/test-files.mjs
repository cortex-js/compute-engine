import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { helper, isTestPath, localPath, root } from './checkout.mjs';

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function jest(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ce-jest-'));
  try {
    const report = join(dir, 'results.json');
    const status = run(process.execPath, [
      'node_modules/jest/bin/jest.js', '--maxWorkers=' + (files.length === 1 ? 2 : 4),
      '--watchman=false', '--json', '--outputFile', report, '--runTestsByPath', ...files,
    ]);
    if (status) return status;
    const { testResults } = JSON.parse(readFileSync(report, 'utf8'));
    const ran = new Set(testResults.map(t => resolve(t.name)));
    const missing = files.filter(file => !ran.has(resolve(root, file)));
    if (missing.length || ran.size !== files.length)
      throw new Error('Jest selection differs from request. Missing: ' + missing.join(', '));
    return 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const files = [...new Set(process.argv.slice(2).map(localPath))];
  if (!files.length) throw new Error('Pass at least one exact test file');
  for (const file of files) {
    const path = resolve(root, file);
    if (!isTestPath(file) || !statSync(path, { throwIfNoEntry: false })?.isFile() ||
        realpathSync(path) !== path)
      throw new Error('Expected a regular Jest test file under test/: ' + file);
  }
  if (files.length === 1) return jest(files);
  const lock = helper('box-lock');
  if (!existsSync(lock)) {
    if (existsSync(join(homedir(), '.claude/SHARED-BOX-PROTOCOL.md')))
      throw new Error('Missing shared box lock: ' + lock);
    return jest(files);
  }
  const session = spawnSync(process.execPath, [lock, 'whoami'], { encoding: 'utf8' });
  // A contributor in an ordinary terminal has no agent session. The lock
  // still validates the owner on acquire and tracks the lifetime of this run.
  const terminal = session.status === 1 && session.stderr.includes('no named agent session');
  if (!terminal && (session.status !== 0 || !session.stdout.trim()))
    throw new Error(session.stderr || 'Cannot determine box-lock owner');
  const owner = (terminal ? 'terminal' : session.stdout.trim()) + ':tests-' + process.pid;
  const status = run(process.execPath, [lock, 'acquire', owner, '40',
    'CE ' + files.length + ' test files', '--wait', '--pid=' + process.pid]);
  if (status) return status;
  let result;
  let release;
  try {
    result = jest(files);
  } finally {
    release = run(process.execPath, [lock, 'release', owner]);
  }
  return result || release;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
