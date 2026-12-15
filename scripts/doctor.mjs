import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkout, git, helper, root } from './checkout.mjs';

function check(ok, label, advice) {
  console.log(ok ? 'OK' : 'FAIL', label, ok ? '' : advice);
  if (!ok) process.exitCode = 1;
}

const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const minimum = manifest.engines.node.slice(2).split('.').map(Number);
const version = process.versions.node.split('.').map(Number);
const diff = version.findIndex((v, i) => v !== minimum[i]);
check(diff === -1 || version[diff] > minimum[diff], process.version, 'Need Node ' + manifest.engines.node);

const { main, linked } = checkout();
const modules = join(root, 'node_modules');
if (linked) {
  const source = join(main, 'node_modules');
  check(existsSync(modules) && existsSync(source) && realpathSync(modules) === realpathSync(source),
    'Worktree dependencies', 'Link node_modules to ' + source);
}
const missing = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
  .filter(name => !existsSync(join(modules, name, 'package.json')));
check(!missing.length, 'Direct dependencies', 'Missing ' + missing.join(', ') + '. See BUILD.md for installation.');
for (const file of ['tsconfig.json', 'jest.config.cjs', 'config/core-tests.txt'])
  check(existsSync(join(root, file)), file, 'Missing project configuration');
console.log(spawnSync('rg', ['--version']).status === 0
  ? 'ripgrep available'
  : 'Optional: install ripgrep for npm run where');
try {
  console.log('Git hooks:', git('config', '--get', 'core.hooksPath'));
} catch {
  console.log('Git hooks: default path. See BUILD.md for Husky setup.');
}
for (const name of ['box-lock', 'staging-queue', 'stage-helper', 'suite-status'])
  console.log(name, existsSync(helper(name)) ? 'available' : 'unavailable (shared machine only)');
