import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const helper = (name) => join(homedir(), '.claude/scripts', name + '.mjs');

export function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

export function checkout() {
  const common = git('rev-parse', '--path-format=absolute', '--git-common-dir');
  return {
    main: dirname(common),
    linked: git('rev-parse', '--absolute-git-dir') !== common,
  };
}

export function changes() {
  return git('status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all')
    .split('\0').filter(Boolean)
    .map((line) => ({ index: line[0], work: line[1], file: line.slice(3) }));
}

export function localPath(name) {
  const path = relative(root, resolve(process.env.INIT_CWD || process.cwd(), name));
  if (path.split(sep).includes('..') || isAbsolute(path))
    throw new Error('Outside this checkout: ' + name);
  return path.split(sep).join('/');
}

export function isTestPath(file) {
  return file.startsWith('test/') &&
    /(?:\.(?:spec|test)|\/__tests__\/.+)\.[mc]?[jt]sx?$/.test(file);
}
