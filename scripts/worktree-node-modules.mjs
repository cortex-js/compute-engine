// Links the node_modules of the main tree into a worktree, and removes a
// worktree without going into a link. scripts/release.sh and
// scripts/ci-nightly.sh use it.
//
//   node scripts/worktree-node-modules.mjs link <worktree> <node_modules>
//   node scripts/worktree-node-modules.mjs remove <main tree> <worktree>
//
// On Windows (Git Bash), `ln -s` copies the folder, and the copy keeps the
// junctions that npm makes for `file:` dependencies (`deepmerge` is a link
// to `vendor/deepmerge`). `git worktree remove --force` follows a junction
// and deletes the files of its target in the main tree. So the link is a
// junction (a symbolic link elsewhere), and `remove` deletes the
// node_modules of the worktree before git sees the worktree: `unlink` for a
// link, and `rmSync`, which removes a link in a folder without going into
// it, for a folder that an older version of the scripts copied. The paths
// are arguments of a Node call, so no shell or `cmd.exe` reads them.

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

function lstatOrNull(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function link(worktree, nodeModules) {
  symlinkSync(resolve(nodeModules), join(worktree, 'node_modules'), 'junction');
}

function remove(repo, worktree) {
  const nodeModules = join(worktree, 'node_modules');
  const stat = lstatOrNull(nodeModules);
  if (stat?.isSymbolicLink()) unlinkSync(nodeModules);
  else if (stat) rmSync(nodeModules, { recursive: true, force: true });
  if (lstatOrNull(nodeModules)) {
    throw new Error(`could not remove ${nodeModules}; ${worktree} is kept`);
  }
  try {
    execFileSync(
      'git',
      ['-C', repo, 'worktree', 'remove', '--force', worktree],
      {
        stdio: 'ignore',
      }
    );
  } catch {
    // Not a worktree that git knows (an earlier prune): remove the folder.
  }
  if (existsSync(worktree)) rmSync(worktree, { recursive: true, force: true });
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'link' && args.length === 2) link(args[0], args[1]);
  else if (command === 'remove' && args.length === 2) remove(args[0], args[1]);
  else {
    console.error(
      'Usage: worktree-node-modules.mjs link <worktree> <node_modules> | remove <main tree> <worktree>'
    );
    process.exit(2);
  }
} catch (error) {
  console.error(`worktree-node-modules: ${error.message}`);
  process.exit(1);
}
