import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { changes, git, isTestPath, localPath, root } from './checkout.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { plan: { type: 'boolean' } },
});
const initial = changes();
const before = values.plan ? undefined : fingerprint(initial);
const changed = initial.map(p => p.file);
const touches = pattern => changed.some(file => pattern.test(file));
const source = touches(/^src\//);
const harness = touches(/^(config\/)?jest\.|^test\/jest-config|^config\/core-tests\.txt$/);
const tools = touches(/^(scripts\/|package(-lock)?\.json$|config\/core-tests\.txt$)/);
const tests = new Set(positionals.map(localPath));
for (const file of changed) {
  const path = file.replace(/\/__snapshots__\/([^/]+)\.snap$/, '/$1');
  if (isTestPath(path) && existsSync(join(root, path))) tests.add(path);
}

const checks = [];
function add(name, reason, ...args) {
  checks.push({ name, reason, args });
}
if (tools || touches(/\.md$/)) add('check:docs', 'guidance or commands');
if (tools) add('test:tools', 'developer tooling');
if (touches(/^issues\//)) add('issues', 'issue ledger');
if (source || touches(/^(tsconfig.*\.json|package(-lock)?\.json|scripts\/.*\.ts)$/))
  add('typecheck', 'source, TypeScript tooling or project configuration');
if (source) {
  add('lint', 'engine source');
  add('check:deps', 'source may change the import graph');
}
if (source || harness) {
  if (!tests.size)
    console.warn('Select area tests with npm run check:change -- <paths>. Only core tests inferred.');
  const core = readFileSync(join(root, 'config/core-tests.txt'), 'utf8')
    .split(/\r?\n/).map(line => line.replace(/#.*/, '').trim()).filter(Boolean);
  if (!core.length) throw new Error('Empty core test set');
  for (const file of core) tests.add(file);
}
if (tests.size)
  add('test:files', source || harness ? 'core and selected tests' : 'changed or requested tests', ...tests);
if (touches(/^src\/(compute-engine\/boxed-expression|common\/type)\/|^(config\/)?jest\.|^test\/jest-config|^package(-lock)?\.json$/))
  console.warn('Review full-suite triggers in the shared-box guide §5 (including dependency changes).');
if (touches(/^src\/compute-engine\/compilation\/|^src\/(compile|runtime)\.ts$/))
  console.warn('For changed emissions, add the tests found by npm run where -- --fragment <text>.');

for (const { name, reason, args } of checks)
  console.log(name, '—', reason, ...args);
if (!checks.length) console.log('No automatic checks selected.');
if (values.plan || !checks.length) process.exit(0);

// Include untracked files. A check of a changing tree cannot certify the result.
function fingerprint(paths) {
  const hash = createHash('sha256').update(git('rev-parse', 'HEAD'));
  for (const { file } of paths) {
    hash.update(JSON.stringify(file));
    const path = join(root, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) hash.update('deleted');
    else if (stat.isSymbolicLink()) hash.update('link:' + readlinkSync(path));
    else if (stat.isFile()) {
      hash.update(String(stat.mode));
      hash.update(createHash('sha256').update(readFileSync(path)).digest());
    } else throw new Error('Cannot fingerprint ' + path);
  }
  return hash.digest('hex');
}
const npm = process.env.npm_execpath ? [process.execPath, process.env.npm_execpath] : ['npm'];
for (const { name, args } of checks) {
  const command = name === 'issues'
    ? [process.execPath, 'scripts/issues.mjs', 'lint']
    : [...npm, 'run', name, '--', ...args];
  const result = spawnSync(command[0], command.slice(1), {
    cwd: root, env: { ...process.env, INIT_CWD: root }, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (before !== fingerprint(changes())) {
  console.error('Checkout changed during validation. Results cannot be certified.');
  process.exit(1);
}
console.log('Validation receipt', JSON.stringify({
  passed: checks.map(c => c.name), tests: [...tests], tree: before,
  node: process.version, finished: new Date().toISOString(),
}));
