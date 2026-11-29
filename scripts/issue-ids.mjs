#!/usr/bin/env node
/**
 * The ids of `issues/CE-<n>.md` and of ROADMAP entries, shared by the
 * machines that file issues.
 *
 * Each machine takes its numbers from a sequence of its own: the numbers
 * whose remainder modulo STEP is the machine's slot in MACHINES. Two machines
 * never take the same number, with no network and no master, and a merge
 * cannot give two items one number. Each machine's next number is in
 * `issues/NEXT-<machine>.md`, which only that machine writes, so the file
 * never conflicts in a merge, and a number read from it by hand is still one
 * that no other machine takes.
 *
 * The machine is `CE_ISSUE_MACHINE` when it is set, otherwise `mac` on macOS
 * and `univac` on Windows on the machine named univac. Any other system (the
 * WSL clone of univac, a container) refuses, because guessing a slot is how
 * two machines would share a sequence.
 *
 * Numbers below FIRST_PER_MACHINE came from the earlier counters, and keep
 * their numbers.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The slot of each machine: it takes the numbers n with n % STEP === slot. */
export const MACHINES = { mac: 0, univac: 1 };

/** The number of slots. Adding a machine needs a larger STEP from a new start. */
export const STEP = 2;

/** The first number taken from the per-machine sequences. */
export const FIRST_PER_MACHINE = 2000;

const LOCK = path.join(
  os.homedir(),
  '.local',
  'state',
  'compute-engine-issue-ids',
  'lock'
);

/** The name of this machine in MACHINES; throws when it is not known. */
export function machineName() {
  const env = process.env.CE_ISSUE_MACHINE;
  if (env !== undefined) {
    if (!(env in MACHINES))
      throw new Error(
        `issue-ids: CE_ISSUE_MACHINE is ${JSON.stringify(env)}, not one of ${Object.keys(MACHINES).join(', ')}`
      );
    return env;
  }
  if (process.platform === 'darwin') return 'mac';
  if (process.platform === 'win32' && os.hostname().toLowerCase() === 'univac')
    return 'univac';
  throw new Error(
    `issue-ids: no number sequence for this machine (${process.platform}, ${os.hostname()}); ` +
      `set CE_ISSUE_MACHINE to one of ${Object.keys(MACHINES).join(', ')} only on a machine that files issues`
  );
}

/** The file that holds the next number of `machine`. */
export function counterFile(dir, machine) {
  return path.join(dir, `NEXT-${machine}.md`);
}

/** The number in the counter file of `machine`, or null. */
export function readCounter(dir, machine) {
  const p = counterFile(dir, machine);
  if (!fs.existsSync(p)) return null;
  const text = fs.readFileSync(p, 'utf8').trim();
  return /^\d+$/.test(text) ? Number(text) : null;
}

/** Whether `n` belongs to the sequence of `machine`. */
export function inSequence(n, machine) {
  return n >= FIRST_PER_MACHINE && n % STEP === MACHINES[machine];
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Runs `fn` while holding the lock directory, so that two sessions of this
 * machine do not take the same number. A lock older than 60 s was left by a
 * process that died, and is removed.
 */
function withLock(fn) {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  for (let k = 0; ; k++) {
    try {
      fs.mkdirSync(LOCK);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        if (Date.now() - fs.statSync(LOCK).mtimeMs > 60_000)
          fs.rmSync(LOCK, { recursive: true, force: true });
      } catch {
        // The holder released it between the two calls.
      }
      if (k > 1200) throw new Error(`issue-ids: ${LOCK} is held`);
      sleep(50);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(LOCK, { recursive: true, force: true });
  }
}

/**
 * The id of a new issue or ROADMAP entry: the first number of this machine's
 * sequence that is at least `min` and at least the machine's counter, and for
 * which `isFree(n)`. Writes the counter past it. `min` keeps the numbers near
 * the highest one in use, so that they still read in order of filing.
 */
export function allocateId(dir, min, isFree = () => true) {
  const machine = machineName();
  return withLock(() => {
    let n = Math.max(min, readCounter(dir, machine) ?? 0, FIRST_PER_MACHINE);
    while (!inSequence(n, machine) || !isFree(n)) n++;
    const p = counterFile(dir, machine);
    // Written to a new file, then renamed over the counter, so that a crash
    // never leaves it empty.
    fs.writeFileSync(`${p}.tmp`, `${n + STEP}\n`);
    fs.renameSync(`${p}.tmp`, p);
    return n;
  });
}
