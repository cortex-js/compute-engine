import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const tool = fileURLToPath(
  new URL('../worktree-node-modules.mjs', import.meta.url)
);

function run(cwd, command, ...args) {
  execFileSync(command, args, { cwd, stdio: 'ignore' });
}

// A main tree whose node_modules links to a vendored package, as
// `"deepmerge": "file:vendor/deepmerge"` does (a junction on Windows), and a
// worktree of it. The `&` in the path would be a command separator for
// `cmd.exe`.
function setUp(root) {
  const repo = join(root, 'a&b', 'repo');
  mkdirSync(join(repo, 'vendor', 'dep'), { recursive: true });
  writeFileSync(join(repo, 'vendor', 'dep', 'index.js'), 'x');
  mkdirSync(join(repo, 'node_modules'));
  writeFileSync(join(repo, 'node_modules', 'marker'), 'x');
  symlinkSync(
    join(repo, 'vendor', 'dep'),
    join(repo, 'node_modules', 'dep'),
    'junction'
  );
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n');
  run(repo, 'git', 'init', '-q');
  run(repo, 'git', 'add', '.gitignore', 'vendor');
  run(
    repo,
    'git',
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '-m',
    'init'
  );
  const worktree = join(root, 'a&b', 'wt');
  run(repo, 'git', 'worktree', 'add', '-q', '--detach', worktree);
  return { repo, worktree };
}

function assertMainTreeKept(repo, worktree) {
  assert.equal(existsSync(worktree), false);
  assert.ok(existsSync(join(repo, 'node_modules', 'marker')));
  assert.ok(existsSync(join(repo, 'vendor', 'dep', 'index.js')));
}

function withRoot(body) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ce-wt-nm-')));
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('removing a worktree keeps the files that its node_modules links to', () =>
  withRoot((root) => {
    const { repo, worktree } = setUp(root);
    run(repo, 'node', tool, 'link', worktree, join(repo, 'node_modules'));
    assert.ok(existsSync(join(worktree, 'node_modules', 'dep', 'index.js')));

    run(repo, 'node', tool, 'remove', repo, worktree);

    assertMainTreeKept(repo, worktree);
  }));

// The node_modules that `ln -s` made in Git Bash: a copy of the folder, with
// the link of the vendored package in it.
test('removing a worktree with a copied node_modules keeps the files of its links', () =>
  withRoot((root) => {
    const { repo, worktree } = setUp(root);
    mkdirSync(join(worktree, 'node_modules'));
    writeFileSync(join(worktree, 'node_modules', 'marker'), 'x');
    symlinkSync(
      join(repo, 'vendor', 'dep'),
      join(worktree, 'node_modules', 'dep'),
      'junction'
    );

    run(repo, 'node', tool, 'remove', repo, worktree);

    assertMainTreeKept(repo, worktree);
  }));
