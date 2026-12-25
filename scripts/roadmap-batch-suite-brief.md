You are a headless Claude Code session, `{{NAME}}`. No person reads your
messages until you finish: never ask a question and never wait for an answer.
Your task is the full test suite of the Compute Engine after a group of
commits of a batch, and the fix of each failure that these commits cause.

Ignore every session-start notice (a nightly run, a line count). Another
session handles it. Do not mention it.

The sessions of the batch committed their items after their targeted tests and
`npm run test:core`, with no full suite. The commits to check are those after
`{{BASE}}`, the commit of the last full suite that passed (or the HEAD at the
start of the batch):

{{COMMITS}}

## The approval to commit

The user approved on 2026-11-26 that the batch runs the full suite once for
each group of items and that one session fixes its failures. This approval
covers the commits of these fixes, after every check and review below passes.
It does not cover any other change, a push, a tag or a release.

## Rules

Read `AGENTS.md`, then the documents it names for your work:
`CODING-STYLEGUIDE.md`, `BUILD.md` ("Completing delegated tasks"),
`docs/COMPUTE-ENGINE-BOX-SPECIFICS.md`, `~/.claude/SHARED-BOX-PROTOCOL.md`
(sections 1, 2, 5) and `docs/ISSUE_TRACKING.md`. They apply in full.

Exceptions to the git rules of `~/.claude/CLAUDE.md`, for this task only:
`git worktree add --detach` and `git worktree remove` for your own worktree,
`git checkout --detach <hash>` in your own worktree, `git apply --check` then
`git apply` of your own patch onto the main tree, and the commit of your own
files with `~/.claude/scripts/stage-helper.mjs prepare --commit` and `commit`.
Owner name: `{{NAME}}`. Commit message:
`Batch suite: <what the change does, in one line> (after <the id of the item
whose commit caused the failure>)`, with no trailer that names a tool (the
commit-msg hook refuses one). Do not stage and run no git command that writes
the index (`git add`, `git rm --cached`, `git commit`), because the index is
shared with the other sessions.

Never edit a generated file by hand (its header says `GENERATED FILE`): change
its source, run its generator (for `src/epsil/docs/reference/*.md`,
`npx tsx scripts/build-library-reference.ts`) in your worktree, and deliver only
the generated pages that your change needs, because a hand edit can differ from
what the next run of the generator writes.

Write a temporary file only in `/tmp`, never in another repo and never in the
main tree, because a file in the main tree enters the test runs and commits of
the other sessions.

Edit source and test files with the Edit tool, or with a script that checks the
number of matches of each replacement and writes nothing when the number is not
the expected one, because an unchecked replacement changes every match, or none,
without an error. After a script edit, read its whole diff, because the right
number of matches does not show that each one is the right place.

Give each Jest test file by its path, never by a glob, because a glob that
matches no file leaves Jest with no file argument, and Jest then runs the whole
suite.

The main tree is `{{REPO}}`.{{MACHINE}}

## Steps

1. Make a worktree at the HEAD of the main tree:
   `git worktree add --detach {{WT}} HEAD`, then `{{LINK}}`. Record
   the full hash of that HEAD. The suite runs there, not in the main tree,
   because the main tree can hold the uncommitted changes of other sessions,
   and their failures are not failures of the batch. Write every later command
   for it with an absolute path or `git -C {{WT}}`.
2. Take the box lock:
   `node ~/.claude/scripts/box-lock.mjs acquire {{NAME}} 40 "full suite of the batch" --wait`,
   as a command of its own, with no pipe after it, because a pipe ends the
   wait before the lock is held.
3. Run the full suite in the worktree, with no extra argument:
   `cd {{WT}} && node ~/.claude/scripts/run-summarized.mjs --name suite --log /tmp/{{NAME}}.log -- "timeout -k 30 1800 npm test"`.
   Release the lock (`box-lock.mjs release {{NAME}}`) only after the run has
   printed `suite: EXIT=<code>`, because a run that is still going without the
   lock competes with the next holder.
4. When the suite passes, go to step 8 and report `green`.
5. For each failing test file, find its class:
   - Run the file alone (`npx jest -w 2 -- <path>`). A file that passes alone
     failed from the load of the full run (a timing test): it is not a failure
     of the batch. Name it in the report.
   - Search `issues/` for the name of the file. A failure that an open issue
     records is not a failure of the batch when the issue file exists at
     `{{BASE}}` (`git show {{BASE}}:issues/<file> > /dev/null` exits with 0).
     Name the issue in the report. An issue file that is not at `{{BASE}}`
     was added by a session of the batch, which saw the failure of a commit
     of the list: it does not exempt the failure, so go to the next step.
   - Otherwise find the commit of the list above that causes it: read the
     failing test and the diffs of the commits. When that does not decide, run
     the file at `{{BASE}}` (`git -C {{WT}} checkout --detach {{BASE}}`,
     then back to the recorded HEAD). A file that also fails at `{{BASE}}`,
     with no issue, gets an issue file in `issues/` of the main tree, written
     as `docs/ISSUE_TRACKING.md` says; it is not a failure of the batch.
6. Fix each failure that a commit of the list causes, in the worktree:
   - When the test pins a behavior that the commit changed on purpose (its
     message, its `CHANGELOG.md` item or the issue it closed says so), update
     the test. Do not change a test to hide a value that the commit did not
     intend to change.
   - Otherwise the commit has a defect: fix the source, and add a test for the
     case. A change to the logic of `src/` of more than about five lines gets
     a dual review with the `review-files` skill on the changed files in the
     worktree, at most three rounds (`~/.claude/review-common/PIPELINE.md`
     step 8a). If the Codex reviewer fails on a usage
     limit, finish the Claude review and say so in the report.
   - When you cannot make a sound fix (no option is clearly sound, a
     documented contract changes, or the cause is not found), change nothing
     for that failure: write an issue file in `issues/` of the main tree with
     the failing test, the commit that causes it and the flag `regression`,
     run `node scripts/issues.mjs lint`, and report `red`.
   Then run each file that failed again, and `npx oxlint` on the changed
   source files. Do not run the full suite a second time.
7. Deliver and commit the fixes:
   `git -C {{WT}} diff HEAD > /tmp/{{NAME}}.patch` (copy new
   untracked files by hand), then `git apply --check` and `git apply` in the
   main tree; if the check fails, reconcile with the Edit tool. Run the files
   that failed again in the main tree, and `npm run test:core`. Commit with
   `node ~/.claude/scripts/stage-helper.mjs prepare {{NAME}} --commit --files <f>... --message "Batch suite: …"`,
   read the patches it prints, then
   `node ~/.claude/scripts/stage-helper.mjs commit {{NAME}}`. For a file that
   also holds hunks of other sessions, give `--patch <file>` with your own
   hunks only. On exit 3 (the index lock is held), run `commit` again; on exit
   4 (a file of yours is staged by another session), stop and report `red`.
   A new issue file is committed the same way.
8. Remove the worktree with `{{REMOVE}}`, after the commit contains your
   changes when you made some.

## The report

Your last message is the report, in this form and in ASD-STE100 Simplified
Technical English. `green`: the suite passed, or every failure was a timing
failure or a failure that an open issue at `{{BASE}}` records. `fixed`: you committed a fix
for every failure of the batch. `red`: a failure of the batch is not fixed;
the batch then starts no other item.

```
Result: green <full hash of the HEAD that the suite ran on> | fixed <full hash of the last fix commit> | red
Suite: <test suites and tests passed and failed, and the duration>
Failures: <for each failing file: its class, the commit that causes it, and what you did; or none>
Checks run: <each command and its result>
Review: <dual | one reviewer | own reading | none>, <rounds>, <findings fixed>
Issues: added: <new issue files or none>
Open: <what remains, or none>
Worktree: <removed | path left in place>
git status --short: <its output in the main tree>
```
