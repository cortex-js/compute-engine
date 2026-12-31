# Shared-box protocol: Compute Engine specifics

Read `~/.claude/SHARED-BOX-PROTOCOL.md` for shared-machine coordination. Section
numbers below refer to that protocol. This file contains only Compute Engine
rules; [BUILD.md](../BUILD.md) owns build, validation, formatting, and release
commands. The user has approved every rule in this file: follow each rule as
written, and propose a change to a rule rather than skip it.

## §1 Worktrees and applying changes

Choose the main tree or a worktree as the shared protocol §1 says: the main
tree by default, a worktree when it helps (a subagent writes the change, the
tree stays broken for a while, or a peer's unfinished edits keep the main tree
from type-checking). In this repo, make the worktree under `.claude/worktrees/`
of the main checkout, not under `/tmp` as the shared protocol's example does:
Claude Code loads the `AGENTS.md` files (the root one and those of the areas)
in a worktree inside the repo, and none in a worktree under `/tmp`. `.gitignore`
ignores `.claude/`, and Jest in the main checkout does not collect tests there.
Link the worktree's dependencies to the main checkout:

```sh
git worktree add --detach /Users/arno/dev/compute-engine/.claude/worktrees/wt-<session-name> HEAD
ln -s /Users/arno/dev/compute-engine/node_modules /Users/arno/dev/compute-engine/.claude/worktrees/wt-<session-name>/node_modules
```

No other Git-ignored files are required for normal development.

**Files prone to conflicts:** snapshots under `test/` and files under
`src/compute-engine/boxed-expression/`. Apply completed changes from your
worktree promptly to reduce conflicts with other sessions. This is separate from
the full-suite requirements in §5.

After applying a worktree's changes, rerun the targeted tests in the main
checkout before review, except when §2 permits reuse of a delegated result.

## §2 Worker limits and the box lock

Jest defaults to one local worker for each 5 GB of memory, at most 12
(`config/jest.config.cjs`): 12 on the 64 GB machine, 2 in the 12 GB WSL of univac. Set a smaller
limit for targeted runs. For exact files, `npm run test:files -- <paths>`
applies the limits below, takes and releases the lock for several files,
and verifies the selection. Run it outside any existing lock. For direct
Jest runs, manage the lock yourself.

| Run           | Command                    |
| ------------- | -------------------------- |
| One test file | `npx jest -w 2 -- <path>`  |
| Several files | `npx jest -w 4 -- <paths>`, under the box lock |

Jest discovers the root `jest.config.cjs` automatically. Confirm that the
expected test files ran. In zsh, use `${=FILES}` to split a variable containing
several paths.

**Run only the test files that the change can affect, and never a large
batch.** A batch of about 500 files with `-w 3` took 5 to 10 minutes,
longer than the full suite (about 4 minutes with all workers), and covered
less (measured 2026-10-30). The nightly run covers the full suite. Consider
running it before staging only in the cases of §5 ("Checks before staging
source changes"), and only when the change can affect what it tests. When you
run it, run
`npm test` with no extra argument under the box lock (a first argument that
does not start with `--` is read as a test path by `scripts/test.sh`). A
sub-agent never runs it unless its task prompt assigns it.

**Each check runs once, in one place.** The task prompt says which checks
the sub-agent runs; the orchestrator does not run them again on the same
content. When the orchestrator copies a sub-agent's files into the main tree
and `cmp` shows them byte for byte the same, the sub-agent's results for
those files stand: do not repeat its tests or its lint.
On 2026-10-30 one change of 9 files ran the full suite three times, a
383-file batch on each of four fix rounds, and lint in both trees; none of
these runs found a defect.

Take the box lock for full suites, aggregate CI, builds, corpus checks, and a
targeted run of several test files. Timing tests
(`npm run test:perf`) also require the lock and run serially. Type checking and
a run of one test file do not need the lock. A Jest worker can hold about 3 GB,
so the lock limits memory as well as CPU. Worktrees and sub-agents share these
limits; a sub-agent takes the lock under `<session name>:<label>`.

**A run of several test files, or the full suite, can run on univac instead**,
with no box lock here:
`node ~/.claude/scripts/remote-jest.mjs --name <label> -- <jest arguments>`.
It tests this tree as it is (HEAD, the uncommitted changes and the untracked
files) in the WSL Linux of univac, the user's other machine, and prints the
summary of `run-summarized.mjs`. Its header gives the options. Two runs use
univac at a time; a third waits there. A run of one file takes about 3 s; the
full suite (`--timeout-min 30 -- --silent`) is slower than here, so use it when
the box lock has a queue. Leave out `--workers`: the script sets the number from
the memory of the WSL (2 at 12 GB), so that two runs fit. With more workers, WSL
kills some of them and the run gives no result. It also runs from a linked
worktree. Under load, two timing tests can fail (`ir-interval-contract` "a chain
of 1,000 Ifs", `ce-1102-provisional-registry-weak-references`); run a failing
file again alone before you read it as a defect. The local lock rules above still apply to every
run on this machine.

Exception: a local release (`npm run release`, or `npm publish`) takes no lock
for its checks and builds (`scripts/release-checks.sh`, `npm run doc`, the
production build, the VS Code extension), because the user releases only when
no other session is active. The full test suite of a
release runs through `scripts/ci-nightly.sh`, which still takes the lock,
with `--priority`: it waits in front of every queued session without
priority, and it does not take the box from its holder.

## §3 Checking for running tests

Check both the runner and its workers:

```sh
pgrep -f "bin/[j]est"
pgrep -f "[j]est-worker"
```

## §4 Detecting source changes during a shared-tree run

To certify a run against the shared tree (shared protocol §4), take this
fingerprint before and after the run:

```sh
find src test -name '*.ts' -exec stat -f "%m %N" {} + | sort | shasum
```

## §5 Review and staging

### Review scope

Both reviewers use [REVIEW-CHECKLIST.md](REVIEW-CHECKLIST.md).

- Test files are exempt from dual review, in addition to the shared protocol's
  documentation and comment-only exemptions.
- Production code gets the review that the shared protocol §5.2 chooses for
  its risk. Dependency versions, Jest/build configuration, and CI workflows
  always get a dual review: their tests do not show their effect.
- Never hand-edit generated documentation, including `src/api.md`; use the
  appropriate generator described in BUILD.md.
- Never update a snapshot marked `@fixme`.

### Waiting for a staging turn

When `stage-helper.mjs prepare` returns `WAIT` because another session is
ahead, start the queue's waiter as a background command with the same owner
you used for `prepare`. Keep the turn active and wait for the command's
completion notification while you finish any independent work.

```sh
node ~/.claude/scripts/staging-queue.mjs wait "$owner"
```

The waiter refreshes your entry and exits successfully when it is your turn.
Run `prepare` again against the current HEAD, review the selected hunks and
continue staging. If the waiter times out, check queue status and restart it
if you are still queued. Do not end the turn to ask the user to tell you
when another session has committed.

### Checks before staging source changes

The orchestrator validates the combined tree with typecheck, tests for the
changed area, and the core test set. Reuse results only when their relevant
inputs are unchanged; sub-agent handoffs follow
[BUILD.md](../BUILD.md#completing-delegated-tasks). The core test command is:

```sh
npm run test:core
```

Use `npm run where -- <Operator>` to find tests for an operator. When a
change alters the emitted code of a compilation target, also run the test files
that contain a fragment of the code it changes
(`npm run where -- --fragment '<fragment>'`, for example `.reduce((_a, _b) => _a + _b`):
these tests compare the exact emitted string, and the operator name does not
find them. After
import changes, also run `npm run check:deps`; no circular dependencies are
allowed. Follow the shared protocol's staging queue and review requirements.

Normally, leave the full suite to the nightly pipeline. Consider running it
before staging when any of these applies:

- The change affects code under `src/compute-engine/boxed-expression/` or
  `src/common/type/`, Jest configuration (`jest.config.cjs`,
  `config/jest.config.cjs`, `config/jest-environment.cjs`,
  `test/jest-config.ts`), or package dependencies.
- The change is expected to affect many snapshots. Count and report the changed
  snapshots before accepting them.
- `node ~/.claude/scripts/suite-status.mjs train` exits 3: at least five commits
  have accumulated since the last recorded passing full run.

For affected code/configuration or broad snapshot changes, take the box lock and
run `npm test` in the checkout containing the changes. For the five-commit
limit, run `bash scripts/ci-nightly.sh run`; it checks committed HEAD and
records its result. It takes the lock automatically. It does not test the
change that you are about to stage, so its result is never a check of that
change: when the change itself needs the full suite, run `npm test` in the
tree that contains it.

### Formatting, hooks, and releases

No commit hook formats the source; the release formats it and commits the
result (`scripts/release-format.sh`, BUILD.md). Do not run Prettier on a shared file: it
rewraps lines of other sessions, which then show in your diff. `npm install`
sets `core.hooksPath` to the tracked directory `.husky`, which every worktree has;
`.husky/post-commit` forwards to the common Git directory's local post-commit
hook for queue cleanup. Integrate additional hooks without replacing that path.

Follow [BUILD.md](../BUILD.md#releasing-to-npm) for releases.

## §8 Handoff

When a handoff file helps (shared protocol §8), it is
`docs/scratch/<date>-<topic>-handoff.md`. The file is not a work queue: a defect
found during the work goes to `issues/` with its witness (`AGENTS.md`, "Fix
every defect"),
and the file lists no next tasks. Delete it when the work is committed.

## §9 Context size, agent types and work areas

Delegate only when it helps (`~/.claude/CLAUDE.md`, "Subagents, reviews and
cost"); write a change of a few lines yourself. The repo's agent types are `implementer` (Opus) for implementation
and bug fixes, and `mechanic` (Sonnet) for recipe-driven edits, read-only
audits, sweeps and censuses; prefer them to `general-purpose`. Find code with the LSP tool or
`scripts/where.ts`.

Run at most three Compute Engine sessions at the same time, each in a different
area. One exception: a batch run with `scripts/roadmap-batch.mjs
--one-at-a-time` adds one session to the others, because it runs its items one
after the other. The areas, by the files they change most:

| Area                       | Main files                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| Compilation                | `src/compute-engine/compilation/`, `src/compile.ts`, `src/runtime.ts`                         |
| Evaluation and expressions | `src/compute-engine/boxed-expression/`, `src/compute-engine/numerics/`, the other `.ts` files directly in `src/compute-engine/` |
| Library and symbolic       | `src/compute-engine/library/`, `src/compute-engine/symbolic/`, `src/compute-engine/rubi/`       |
| LaTeX                      | `src/compute-engine/latex-syntax/`, `src/latex-syntax.ts`                                     |
| Epsil                      | `src/epsil/`, `src/epsil.ts`                                                                  |
| Types                      | `src/common/type/`, `src/compute-engine/types-*.ts`                                          |

Two sessions in one area wait for each other at the box lock and the staging
queue, and their changes to `compilation/ir/` and `boxed-expression/`
conflict.

`scripts/roadmap-batch.mjs` finds the areas of an issue from the source files
that its body names, and runs alone an issue that names none. A directory of
`src/` that the table does not list (`document-preparation/`, `polynomial/`)
counts there as an area of its own. An issue gets a `## Likely source files`
section, with the files that the fix is expected to change, when its body names
no source file, or names files of an area that the fix does not change. The
script then reads the areas from that section only. Name the files of two areas
when the fix changes both: with one of them missing, two sessions can change the
same files at the same time.
