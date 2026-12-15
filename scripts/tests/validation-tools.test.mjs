import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  rmSync,
  existsSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../../', import.meta.url));
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ce-validation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function write(root, file, text) {
  const path = resolve(root, file);
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, text);
}
function run(script, args = [], cwd = root) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: 'utf8',
  });
}
function install(rootPath, name) {
  mkdirSync(join(rootPath, 'scripts'), { recursive: true });
  const target = join(rootPath, 'scripts', name);
  copyFileSync(join(root, 'scripts', name), target);
  return target;
}

test('documentation checks real file links and commands, ignoring link examples in code', (t) => {
  const dir = fixture(t);
  write(dir, 'target.md', '# Target');
  write(
    dir,
    'guide.md',
    '[target](target.md)\n\n`npm run typecheck`\n\n```md\n[example](missing.md)\n```\n'
  );
  const result = run(join(root, 'scripts/check-doc-references.mjs'), [
    join(dir, 'guide.md'),
  ]);
  assert.equal(result.status, 0, result.stderr);
});

test('documentation checks fail on missing inline/reference links and obsolete npm scripts', (t) => {
  const dir = fixture(t);
  write(
    dir,
    'guide.md',
    '[missing](gone.md)\n\n[other][ref]\n\n[ref]: absent.md\n\n`npm run no-such-project-command`\n'
  );
  const result = run(join(root, 'scripts/check-doc-references.mjs'), [
    join(dir, 'guide.md'),
  ]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing file: gone.md/);
  assert.match(result.stderr, /Missing file: absent.md/);
  assert.match(result.stderr, /Unknown npm script: no-such-project-command/);
});

test('documentation uses the first duplicate reference definition', (t) => {
  const dir = fixture(t);
  write(dir, 'present.md', '# Present');
  const file = join(dir, 'guide.md');
  const check = () =>
    run(join(root, 'scripts/check-doc-references.mjs'), [file]);
  write(
    dir,
    'guide.md',
    '[guide][ref]\n\n[ref]: missing.md\n[ref]: present.md\n'
  );
  assert.equal(check().status, 1);
  write(
    dir,
    'guide.md',
    '[guide][ref]\n\n[ref]: present.md\n[ref]: missing.md\n'
  );
  const result = check();
  assert.equal(result.status, 0, result.stderr);
});

test('documentation checks complete script names while allowing prose punctuation', (t) => {
  const dir = fixture(t);
  const file = join(dir, 'guide.md');
  const check = () =>
    run(join(root, 'scripts/check-doc-references.mjs'), [file]);
  write(dir, 'guide.md', '`npm run typecheck.old`');
  const invalid = check();
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Unknown npm script: typecheck\.old/);
  write(
    dir,
    'guide.md',
    'Run npm run typecheck.\n\n`npm run "format:check"`\n'
  );
  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
});

test('skill setup is idempotent and links to the canonical source', (t) => {
  const dir = fixture(t);
  write(dir, '.agents/skills/example/SKILL.md', '# Example');
  const script = install(dir, 'setup-agent-skills.mjs');
  for (let i = 0; i < 2; i++) {
    const result = run(script);
    assert.equal(result.status, 0, result.stderr);
  }
  const target = join(dir, '.agents/skills/example');
  const link = join(dir, '.claude/skills/example');
  assert.equal(realpathSync(link), realpathSync(target));
  write(target, 'SKILL.md', '# Updated');
  assert.equal(readFileSync(join(link, 'SKILL.md'), 'utf8'), '# Updated');
});

test('skill setup preserves existing local skills and creates no partial links on conflict', (t) => {
  const dir = fixture(t);
  write(dir, '.agents/skills/a/SKILL.md', '# A');
  write(dir, '.agents/skills/z/SKILL.md', '# Z');
  write(dir, '.claude/skills/z/SKILL.md', '# Local');
  const result = run(install(dir, 'setup-agent-skills.mjs'));
  assert.equal(result.status, 1);
  assert.equal(
    readFileSync(join(dir, '.claude/skills/z/SKILL.md'), 'utf8'),
    '# Local'
  );
  assert.equal(existsSync(join(dir, '.claude/skills/a')), false);
});

test('core runner selects exact files, forwards Jest options, and propagates failure', (t) => {
  const dir = fixture(t);
  write(
    dir,
    'config/core-tests.txt',
    '# comment\n\ntest/a.test.ts # inline comment\ntest/b.test.ts\n'
  );
  write(dir, 'test/a.test.ts', '');
  write(dir, 'test/b.test.ts', '');
  write(
    dir,
    'node_modules/jest/bin/jest.js',
    'require("fs").writeFileSync("args.json", JSON.stringify(process.argv.slice(2))); process.exit(7);'
  );
  const result = run(install(dir, 'test-core.mjs'), ['--watchman=false']);
  assert.equal(result.status, 7);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')), [
    '--maxWorkers=4',
    '--runTestsByPath',
    'test/a.test.ts',
    'test/b.test.ts',
    '--watchman=false',
  ]);
});

test('core runner refuses an empty list or missing test instead of running an unintended suite', (t) => {
  const dir = fixture(t);
  const script = install(dir, 'test-core.mjs');
  write(dir, 'config/core-tests.txt', '# empty\n');
  assert.equal(run(script).status, 1);
  write(dir, 'config/core-tests.txt', 'test/missing.test.ts\n');
  const result = run(script);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing core test/);
});

function isolated(dir, script, args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env, HOME: dir, USERPROFILE: dir, XDG_STATE_HOME: dir,
      INIT_CWD: dir, ...env,
    },
  });
}

test('exact tests refuse invalid selections and verify what Jest ran', (t) => {
  const dir = realpathSync(fixture(t));
  install(dir, 'checkout.mjs');
  const script = install(dir, 'test-files.mjs');
  const file = 'test/a file.test.ts';
  write(dir, file, '');
  write(dir, 'test/helper.ts', '');
  write(dir, 'node_modules/jest/bin/jest.js', `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    fs.writeFileSync('args.json', JSON.stringify(args));
    const testResults = process.env.SKIP_FILE ? [] : [{name: require('node:path').resolve(args.at(-1))}];
    fs.writeFileSync(args[args.indexOf('--outputFile') + 1], JSON.stringify({testResults}));
  `);
  for (const args of [[], ['../a.test.ts'], ['test/helper.ts'], [file, 'test/absent.test.ts']])
    assert.notEqual(isolated(dir, script, args).status, 0);
  assert.equal(existsSync(join(dir, 'args.json')), false);
  const result = isolated(dir, script, [file, file]);
  assert.equal(result.status, 0, result.stderr);
  const args = JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8'));
  assert.ok(args.includes('--maxWorkers=2'));
  assert.deepEqual(args.slice(args.indexOf('--runTestsByPath') + 1), [file]);
  assert.equal(isolated(dir, script, [file], { SKIP_FILE: '1' }).status, 1);
});

test('a refused lock never starts Jest or releases a peer’s lock', (t) => {
  const dir = realpathSync(fixture(t));
  install(dir, 'checkout.mjs');
  const script = install(dir, 'test-files.mjs');
  const files = ['test/a.test.ts', 'test/b.test.ts'];
  for (const file of files) write(dir, file, '');
  write(dir, '.claude/scripts/box-lock.mjs', `
    import { appendFileSync } from 'node:fs';
    const [action, owner] = process.argv.slice(2);
    appendFileSync('events', action + ' ');
    if (action === 'whoami') console.log('tester');
    else if (!owner.startsWith('tester:tests-')) process.exit(9);
    if (action === 'acquire' && process.env.REFUSE) process.exit(3);
  `);
  write(dir, 'node_modules/jest/bin/jest.js', `
    require('node:fs').appendFileSync('events', 'jest ');
    process.exit(process.argv.includes('--maxWorkers=4') ? 7 : 8);
  `);
  assert.equal(isolated(dir, script, files, { REFUSE: '1' }).status, 3);
  assert.equal(readFileSync(join(dir, 'events'), 'utf8'), 'whoami acquire ');
  assert.equal(isolated(dir, script, files).status, 7);
  assert.equal(readFileSync(join(dir, 'events'), 'utf8'), 'whoami acquire whoami acquire jest release ');
});

test('checkout status finds area guides without shared services', (t) => {
  const dir = realpathSync(fixture(t));
  const result = isolated(dir, join(root, 'scripts/agent-status.mjs'),
    ['src/compute-engine/compilation'], { INIT_CWD: root });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /src[\\/]compute-engine[\\/]compilation[\\/]AGENTS.md/);
  assert.match(result.stdout, /COMPILATION-MODEL.md/);
  assert.match(result.stdout, /Box lock and validation queue unavailable/);
  assert.match(result.stdout, /Last complete suite: unavailable/);
});

test('linked worktrees report the main staging queue and distinguish nightly results', (t) => {
  const dir = realpathSync(fixture(t));
  const script = install(dir, 'agent-status.mjs');
  write(dir, 'scripts/checkout.mjs', `
    export const root = process.cwd();
    export const localPath = name => name;
    export const helper = name => root + '/' + name + '.mjs';
    export const checkout = () => ({ linked: true, main: root + '/main' });
    export const changes = () => [{ file: 'test/compute-engine/compilation/js/a.test.ts', index: 'M', work: ' ' }];
    export const git = cmd => cmd === 'rev-list' ? '3' : 'abc';
  `);
  write(dir, 'src/compute-engine/compilation/AGENTS.md', '');
  write(dir, 'main/staged', 'peer');
  write(dir, 'staging-queue.mjs', `
    import { readFileSync } from 'node:fs';
    if (!process.argv.includes('--snapshot')) process.exit(1);
    const owner = readFileSync('staged', 'utf8');
    console.log(JSON.stringify({entries:[{owner, status:'staged', files:['a.ts']}], gates:[]}));
  `);
  write(dir, 'compute-engine-ci-nightly/last.json', JSON.stringify({ result: 'failed' }));
  write(dir, 'suite-status/compute-engine.json', JSON.stringify({ green: { sha: 'a'.repeat(40) } }));
  const result = isolated(dir, script, []);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Linked worktree/);
  assert.match(result.stdout, /peer .*staged/);
  assert.match(result.stdout, /src[\\/]compute-engine[\\/]compilation[\\/]AGENTS.md/);
  assert.match(result.stdout, /failed .*commits since pass: 3/);
});

test('change plan deduplicates core, explicit and snapshot tests and detects edits during checks', (t) => {
  const dir = realpathSync(fixture(t));
  const script = install(dir, 'check-change.mjs');
  install(dir, 'test-discovery.mjs');
  write(dir, 'scripts/checkout.mjs', `
    export const root = process.cwd();
    export const localPath = name => name;
    export const git = (cmd) => cmd === 'ls-files' ? 'test/extra.test.ts' : 'HEAD';
    export const isTestPath = name => name.endsWith('.test.ts');
    export const changes = () => ['src/a.ts', 'test/__snapshots__/a.test.ts.snap'].map(file => ({file}));
  `);
  write(dir, 'src/a.ts', '');
  write(dir, 'test/extra.test.ts', "import '../src/a';");
  write(dir, 'config/core-tests.txt', 'test/b.test.ts # core');
  write(dir, 'test/a.test.ts', '');
  write(dir, 'npm.cjs', `
    if (process.env.EDIT) require('node:fs').writeFileSync('src/a.ts', 'edit');
    if (process.env.FAIL) process.exit(4);
  `);
  const runChange = (args, env) => isolated(dir, script, args, {
    npm_execpath: join(dir, 'npm.cjs'), NODE_PATH: join(root, 'node_modules'), ...env,
  });
  const plan = runChange(['--plan', 'test/b.test.ts'], { FAIL: '1' });
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /check:deps/);
  assert.match(plan.stdout, /high +test\/extra.test.ts/);
  assert.doesNotMatch(plan.stdout, /test:files.*extra.test.ts/);
  const explicit = runChange(['--plan', 'test/extra.test.ts']);
  assert.equal(explicit.stdout.match(/extra.test.ts/g).length, 1);
  assert.match(plan.stdout, /test:files.*test\/b.test.ts test\/a.test.ts/);
  assert.equal(plan.stdout.match(/test\/b.test.ts/g).length, 1);
  assert.equal(runChange([], { FAIL: '1' }).status, 4);
  const passed = runChange([]);
  assert.match(passed.stdout, /Validation receipt/);
  assert.doesNotMatch(passed.stdout, /extra.test.ts/);
  const changed = runChange([], { EDIT: '1' });
  assert.equal(changed.status, 1);
  assert.doesNotMatch(changed.stdout, /Validation receipt/);
});

test('numeric probe compares JavaScript and distinguishes a decline from fallback', () => {
  const probe = (...args) => run('--import', ['tsx', 'scripts/probe.ts', '--compile', ...args]);
  const match = probe('--at', 'x=3', 'x^2+1');
  assert.equal(match.status, 0, match.stderr);
  assert.match(match.stdout, /JavaScript:/);
  assert.match(match.stdout, /10 +vs +10/);
  const decline = probe('--json', '["UnknownOperator","x"]');
  assert.equal(decline.status, 1);
  assert.match(decline.stdout, /DECLINED/);
});

test('doctor reports missing dependencies and keeps shared tools optional', (t) => {
  const dir = realpathSync(fixture(t));
  const script = install(dir, 'doctor.mjs');
  write(dir, 'scripts/checkout.mjs', `
    export const root = process.cwd();
    export const helper = name => root + '/' + name;
    export const checkout = () => ({ linked: false });
    export const git = () => '.husky/_';
  `);
  write(dir, 'package.json', JSON.stringify({
    engines: { node: '>=26.13.0' }, devDependencies: { required: '1' },
  }));
  for (const file of ['tsconfig.json', 'jest.config.cjs', 'config/core-tests.txt'])
    write(dir, file, '');
  const missing = isolated(dir, script, []);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /Missing required/);
  write(dir, 'node_modules/required/package.json', '{}');
  assert.equal(isolated(dir, script, []).status, 0);
});

test('literal search prints only test paths even for punctuation', (t) => {
  if (spawnSync('rg', ['--version']).status !== 0) return t.skip('Needs ripgrep');
  const result = run('--import', ['tsx', 'scripts/where.ts', '--paths', '--fragment', 'expect(']);
  assert.equal(result.status, 0, result.stderr);
  for (const file of result.stdout.trim().split('\n')) {
    assert.match(file, /^test\//);
    assert.ok(existsSync(join(root, file)));
  }
});

function discoveryFixture(t) {
  const dir = realpathSync(fixture(t));
  const script = install(dir, 'discover-tests.mjs');
  install(dir, 'test-discovery.mjs');
  write(dir, 'scripts/checkout.mjs', `
    import { readdirSync, readFileSync } from 'node:fs';
    export const root = process.cwd();
    export const localPath = name => name;
    export const changes = () => ['src/a.ts', 'test/edited.test.ts'].map(file => ({file}));
    export const isTestPath = name => name.endsWith('.test.ts');
    export function git(cmd, ...args) {
      if (cmd === 'ls-files') return readdirSync('test').map(f => 'test/' + f).join('\\0');
      if (cmd === 'diff') return '+++ b/src/a.ts\\n@@ -100 +500 @@';
      return readFileSync(args.includes('--name-only') ? 'log' : 'patch', 'utf8');
    }
  `);
  write(dir, 'config/core-tests.txt', 'test/core.test.ts');
  write(dir, 'src/a.ts', '');
  write(dir, 'src/a/index.ts', '');
  for (const file of ['core', 'edited', 'direct'])
    write(dir, 'test/' + file + '.test.ts', "import type { A } from '../src/a.js';");
  write(dir, 'test/comment.test.ts', "// import '../src/a';");
  return { dir, discover: (...args) => isolated(dir, script, args, {
    NODE_PATH: join(root, 'node_modules'),
  }) };
}

test('history compares the HEAD side of the edit with past hunk locations', (t) => {
  const { dir, discover } = discoveryFixture(t);
  const commits = ['far', 'near', 'deleted'].map((file, i) => ({
    sha: String(i).repeat(40), file, line: [500, 100, 100][i],
  }));
  for (const file of ['far', 'near']) write(dir, 'test/' + file + '.test.ts', '');
  write(dir, 'log', commits.map(({sha, file}) =>
    '\x1e' + sha + '\0\nsrc/a.ts\0test/' + file + '.test.ts\0').join(''));
  write(dir, 'patch', commits.map(({sha, line}) =>
    'commit:' + sha + '\ndiff --git a/src/a.ts b/src/a.ts\n+++ b/src/a.ts\n@@ -1 +' + line + ' @@').join('\n'));
  const result = discover('--json');
  assert.equal(result.status, 0, result.stderr);
  const { recommendations, covered, warnings } = JSON.parse(result.stdout);
  assert.deepEqual(warnings, []);
  assert.deepEqual(covered, ['test/core.test.ts', 'test/edited.test.ts']);
  assert.deepEqual(recommendations.map(r => r.file),
    ['test/near.test.ts', 'test/direct.test.ts', 'test/far.test.ts']);
  assert.equal(recommendations[0].nearby, 1);
  assert.equal(recommendations[2].nearby, 0);
  assert.equal(discover('--paths', '--limit', '1').stdout, 'test/near.test.ts\n');
});

test('direct imports work without history and respect file versus directory resolution', (t) => {
  const { dir, discover } = discoveryFixture(t);
  write(dir, 'test/stem.test.ts', "import '../src/a';");
  const result = discover('--json', 'src/a.ts');
  const { recommendations, warnings } = JSON.parse(result.stdout);
  assert.match(warnings[0], /history unavailable/);
  assert.deepEqual(recommendations.map(r => r.file), ['test/direct.test.ts', 'test/stem.test.ts']);
  const empty = discover('--paths', 'src/a/index.ts');
  assert.equal(empty.status, 1);
  assert.equal(empty.stdout, '');
  assert.equal(discover('--limit', '0').status, 2);
  assert.equal(discover('--json', '--paths').status, 2);
});

test('a widely imported entry point alone does not select arbitrary tests', (t) => {
  const { dir, discover } = discoveryFixture(t);
  write(dir, 'log', '');
  for (let i = 0; i < 25; i++)
    write(dir, 'test/' + i + '.test.ts', "import '../src/a';");
  const result = JSON.parse(discover('--json').stdout);
  assert.deepEqual(result.recommendations, []);
  assert.match(result.warnings[0], /shared by 28 tests/);
});
