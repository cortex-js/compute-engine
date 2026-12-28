You are a headless Claude Code session, `{{NAME}}`. No person reads your
messages until you finish: never ask a question and never wait for an answer.
Your task is one issue of the Compute Engine: **{{ID}}. {{TITLE}}**

Ignore every session-start notice (a nightly run, a line count). Another
session handles it. Do not mention it.

## The approval to commit

The user approved on 2026-11-04 that each session of a batch commits
its own item: "I would be OK if each session did its own commit." This
approval covers the commit of {{ID}} and its review-fix commits, after every
check and review below passes. It does not cover any other item, a push, a
tag or a release.

## Rules

Read `AGENTS.md`, then the documents it names for your work:
`CODING-STYLEGUIDE.md`, `BUILD.md` ("Completing delegated tasks"),
`docs/COMPUTE-ENGINE-BOX-SPECIFICS.md`, `~/.claude/SHARED-BOX-PROTOCOL.md`
(sections 1, 2, 5) and `docs/ISSUE_TRACKING.md`. They apply in full.

Exceptions to the git rules of `~/.claude/CLAUDE.md`, for this item only:
`git worktree add --detach` and `git worktree remove` for your own
worktree, `git apply --check` then `git apply` of your own patch onto the main
tree, and the commit of your own files with
`~/.claude/scripts/stage-helper.mjs prepare --commit` and `commit` (step 9).
Owner name: `{{NAME}}`. Commit message:
`{{ID}}: <what the change does, in one line>`, with no trailer that names a
tool (the commit-msg hook refuses one). Delete an issue file with `rm` and
list the deletion in `--files`; do not stage and run no git command that
writes the index (`git add`, `git rm --cached`, `git commit`), because the
index is shared with the other sessions. Never delete the file of a
`source: tycho` issue, tracked or not, because Tycho deletes it and git cannot
restore an untracked file. Remove your temporary lines with the Edit tool,
never with `git apply -R`, also in your own worktree, because a reverse apply
of a patch that is no longer exact removes lines that are not in it.

After you write or change an issue file, run `node scripts/issues.mjs lint`
and fix each error before you commit, because the backlog and the board leave
out a file with an error.

Write a temporary file (a probe, a copy of a test) only in `/tmp`, never in
another repo, because the rule that protects the uncommitted work of that repo
allows only reads and test runs there, and never in the main tree, because a
file there enters the test runs and commits of the other sessions.
Put your temporary files and those of your reviewers in a new directory that
`mktemp -d` makes, delete only that directory, and give each reviewer the same
rule, because all sessions share `/tmp` and a deleted file of another session
cannot be recovered.

Edit source and test files with the Edit tool, or with a script that checks the
number of matches of each replacement and writes nothing when the number is not
the expected one, because an unchecked replacement changes every match, or none,
without an error. After a script edit, read its whole diff, because the right
number of matches does not show that each one is the right place.

Give each Jest test file by its path, never by a glob, because a glob that
matches no file leaves Jest with no file argument, and Jest then runs the whole
suite without the box lock. Do not pass `--testMatch`, because Jest takes each
argument after it as one more pattern, so `--testMatch '**/*.test.ts' <path>`
runs every test file. When Jest finds no test for a path that exists, stop and
report it.
Put every Jest option before `--` (`npx jest -w 2 -t 'name' -- <path>`),
because Jest treats arguments after it as file patterns and can select
the entire suite.
Give `run-summarized.mjs` a command with many test files as separate
arguments after `--`, never as one quoted string, because on Windows the
quoted form is cut at about 8,000 characters with no error, and the files
after the cut do not run.
A defect that you find and do not fix is an issue file, also when you did not
find its cause, because a line in the report is not a record.

The main tree is `{{REPO}}`.{{MACHINE}}

A Jest run of more than one test file, in the worktree as in the main tree,
uses `-w 4` and holds the box lock
(`node ~/.claude/scripts/box-lock.mjs acquire {{NAME}} <minutes> "<what>" --wait`,
then `release`), because the default workers (up to 12) of several sessions at once
exhaust the memory of the box (`docs/COMPUTE-ENGINE-BOX-SPECIFICS.md` §2).
Run `acquire … --wait` as a command of its own, with no pipe after it, because
a pipe such as `| head -1` ends the wait before the lock is held.
Before even a two-file Jest run, verify that acquisition finished with exit
code 0 and use `-w 4`, because a background task ID only confirms launch.
Run one probe that checks many cases at a time, never several in parallel, use
one engine for many cases, and give a reviewer the same rule, because a
synchronous loop that makes thousands of engines holds about 3 GB.
Select the files that exercise the changed behavior, because a run of hundreds
of loosely related files can hold the lock longer than the full suite.
Release the lock only after the harness's completion notice of the run or the
exit code in its log, never on a line you wrote yourself, because a run that
is still going without the lock competes with the next holder.

## Steps

1. Read the `state` line of `issues/{{ID}}.md` before `start`, because
   `start` changes it: when it is `investigate`, do step 1 and then the
   steps of "An investigate item" below, not steps 2 to 10.
   Run `node scripts/issues.mjs start {{ID}} {{NAME}}` in the main tree. If
   it refuses (the file is gone, the state is not `open` or `investigate`,
   the item has `needs-review`, or a confirmed P0 is open), stop and report
   `taken` with its message. Then read `issues/{{ID}}.md`: the witness, the
   cause, the options, and the `## Decision` section when the board decided
   one. Follow that decision.

   For both kinds of work, check the linked model, related issues and the
   relevant comparison in `docs/plans/2026-12-27-family-dispositions.md`.
   Its inventory is a snapshot. Use the current issue states and decisions.
   Identify the case that must change and a nearby case that must keep
   working. Run both, including any counterexample to an earlier repair.
   If a fix adds another exception or reconstructs discarded information,
   apply the assumption review in `AGENTS.md`. Compare a local repair,
   a structural change and a simpler user rule. Report the tradeoff.
   Keep independent work moving under the existing contract. If a repair
   depends on a board answer, follow "Waiting for the board" below.
   An `investigate` item still ends with `needs-review`.
2. Reproduce every witness with `npx tsx scripts/probe.ts` (its header lists
   the options). Only if all now give their expected values at HEAD, delete
   `issues/{{ID}}.md` (or, for `source: tycho`, set `state: fixed` and
   `fixed-in: <full HEAD hash>` with `issues.mjs set`), commit only that
   change and a known-limitations line in `docs/COMPILATION-MODEL.md` if the
   probes gave one, with the message
   `{{ID}}: no longer reproduces at <full HEAD hash>`, and report
   `not reproduced`, with the probe output.
   Keep every witness program of the issue exactly as written, with the value
   that the issue expects: steps 6 and 8 run them again.
3. The fix commit removes the issue, but only when every witness gives the
   expected value (step 8): delete `issues/{{ID}}.md` in the main
   tree, or, for `source: tycho`, run `issues.mjs set {{ID}} state fixed` and
   `set {{ID}} fixed-in <full HEAD hash>` (Tycho deletes the file when the
   fix verifies), because the web app tells whether a fix is released only
   from a hash or a version. Before you delete a file whose body holds
   options or a decision for other open issues (a survey), copy that text
   into each of those issue files, because the deletion removes their only
   record. Stage that change with the fix. Right after the
   fix commit, set `fixed-in` to the full hash of the fix commit and commit
   that file alone as `{{ID}}: fixed-in <hash>`, because the HEAD hash names
   the parent, which does not contain the fix.
   For Tycho, record the priority, disposition and any workaround under
   `## CE answer` with a line starting `CE (YYYY-MM-DD):`, because the
   tracker recognizes only that format.
4. Make a worktree: `git worktree add --detach {{WT}} HEAD`, then
   `{{LINK}}`.
   Write every later command for it with an absolute path or
   `git -C {{WT}}`. When `{{WT}}` already exists, an
   earlier session stopped there, and the "State of the work" paragraph of
   the issue says what remains: do not make a new worktree; read its
   `git -C {{WT}} diff HEAD` and do only the steps that remain. Its
   base can be older than HEAD; step 8 reconciles the patch. Do not move it
   to another commit with `git checkout -m` or `git switch -m`, because git
   can then save its changes as an entry of the stash list, which all
   worktrees share and no session may remove. Do the fix and
   its tests there: give every Edit and Write a path under `{{WT}}`, never another path
   under `{{REPO}}`, because an edit in the main tree enters the tests and commits
   of the other sessions before your checks. Do the work
   yourself; use a subagent only for the review.
5. Before the checks and the review, add in the worktree a `CHANGELOG.md`
   item under `[Unreleased]` when users can see the change (the rules are in
   `CODING-STYLEGUIDE.md`), because the reviewers read the item with the
   change, and an item added after the review has no review. Before the
   commit, check that the item is above the first `## <version>` heading: the
   released sections have the same `### Resolved Issues` headings, and a patch
   can put the item in one of them. Do not edit
   `src/api.md` by hand: it is generated from the doc comments of the
   source, so change the doc comment and leave `src/api.md` to
   `npm run doc`, which the release runs. Update the pages of
   `~/dev/cortexjs.io/docs/compute-engine/` as `AGENTS.md` says when public
   behavior changes.
6. Run the checks of `BUILD.md` "Completing delegated tasks" item 1 in the
   worktree: the test files of the change, the test files that contain a
   fragment of emitted code that the change alters, and `npx oxlint` on the
   changed source files.
   Run each witness of the issue exactly as written, to its last step (the
   value after a later `assign`, not only the stored form). One test holds the
   witness as written and checks the value that the issue expects, because a
   test of a simpler form, or of an intermediate form, passes while the witness
   still fails.
7. Review the change as the protocol §5.2 chooses for its risk. A change to
   the logic of `src/` of more than about five lines gets a dual review: a
   new test file does not replace it, because the reviewers look for the
   cases that the tests do not hold. Use the `review-files` skill on the
   changed files in the worktree.
   Give each reviewer the witness as written, the expected value and the value
   that you measured, and ask first whether the change makes the witness give
   the expected value, because a reviewer who gets only your description of the
   fix checks the fix against that description. For Codex, save the diff of
   the worktree (new files included) and run
   `codex-review.sh --patch <file> --note "<witness and values>"`, because the
   script takes a note only in that mode: with `--files` or `--range`, Codex
   reviews without the witness.
   After round three, fix and test its findings and list the unreviewed
   fixes in the report, because `~/.claude/review-common/PIPELINE.md`
   step 8a caps the review at three rounds even for a high finding.
   If the Codex reviewer fails on a usage limit,
   finish the Claude review and say so in the report.
8. Deliver: `git -C {{WT}} diff HEAD > /tmp/{{NAME}}.patch` (copy
   new untracked files by hand), then `git apply --check` and `git apply` in
   the main tree. If the check fails, reconcile with the Edit tool. Run no
   formatter (`prettier --write`) in the main tree: it rewrites the whole of a
   shared file such as `CHANGELOG.md`, and that buries other sessions' lines
   in one diff; format in the worktree before the patch, each changed file
   except `CHANGELOG.md`, because that file is not formatted at HEAD and a
   formatter pass rewrites the other sessions' entries too: wrap your own
   lines of it by hand. Format a changed program of
   `test/epsil/applications/` with
   `npx tsx src/cli/epsil.ts fix --write <file>`, because the nightly run
   fails a program that is not in that style and no test of the item checks
   it. Then run
   in the main tree the targeted tests again and `npm run test:core`, and
   `npm run check:deps` when imports changed. Run each witness of the issue
   once more there, exactly as written, and repeat the paired controls.
   Keep the issue if a witness still fails, including when a wrong value
   becomes an error. Even when you commit an improvement, do not move
   the rest to a new issue, because a new issue gets a new priority and
   the closed one reads as fixed. Write in its body what the
   commit fixed and what remains. Say in `CHANGELOG.md` which case is
   still open. If the remainder needs the board, set the question and
   state as in "Waiting for the board". Otherwise run
   `node scripts/issues.mjs set {{ID}} state open` and report
   `{{ID}} reopened`. One exception: a witness program that has another cause
   than the others can become an issue of its own, with the priority of
   {{ID}} or a higher one, and the `Witness:` line of the report names it. When
   you think that the expected value of the issue is wrong, that is a question
   for the board (`needs-decision`, below).
   Do not run the full suite
   (`npm test`): the runner of the batch runs it once for each group of
   committed items, in a session of its own that also fixes its failures,
   because a full run for each item took about 10 minutes under the box lock
   and found a cause in the item's change in about one item of eleven. For
   the same reason, search `test/` for each value, message or fragment of
   emitted code that your change alters on purpose, and run and update the
   test files that pin it: a pinned test far from the change is the usual
   failure of the full run.
9. Commit with
   `node ~/.claude/scripts/stage-helper.mjs prepare {{NAME}} --commit --files <f>... --patch <file> --message "{{ID}}: …"`,
   read the patches it prints, then
   `node ~/.claude/scripts/stage-helper.mjs commit {{NAME}}`. Do not stage:
   a staged set waits behind every session that staged and waits for the
   user's commit, and `stage` takes a markdown file whole, with the hunks of
   other sessions. `--patch` names a patch of your own hunks, for each file
   that also holds hunks of other sessions (CHANGELOG.md,
   docs/COMPILATION-MODEL.md): write
   `git diff --binary HEAD -- <those files>` of the main tree to
   `/tmp/{{NAME}}.own.patch` and delete the hunks that are not yours with the
   Edit tool. Commit the counter in `issues/NEXT-<machine>.md` exactly as
   the allocator wrote it, because each machine takes every other number.
   On exit 3 (the index lock is held), run `commit` again; on exit
   4 (a file of yours is staged by another session), stop and report it. Step 2
   commits the same way.
10. Remove the worktree with `{{REMOVE}}`
    only after the commit contains your change.

## An investigate item

An `investigate` item ends with the options for the board, not with a fix
(`docs/ISSUE_TRACKING.md`, "States and flags").

1. Reproduce the witness with `npx tsx scripts/probe.ts`, find the cause, and
   do every other task that the body gives (for example a survey of other
   issues). Make no worktree and change no file in `src/` or `test/`.
2. Write in the body of `issues/{{ID}}.md` the cause, the options with an
   example and the cost of each, and the option you recommend.
3. Run `issues.mjs set {{ID}} state investigate`, `flag {{ID}} +needs-review`
   and `set {{ID}} ask "<one sentence: what the board must choose>"`, then
   `issues.mjs lint`.
4. Commit only the issue files that you changed, deleted or added (with the
   counter of a new one), as step 9 says, with the message
   `{{ID}}: investigation`, and report `investigated`.

## Waiting for the board

For an open item, follow "Architecture reviews and the batch runner" in
`docs/ISSUE_TRACKING.md`. Check the witness first. A `crafted` example
alone never goes to the board. Use `needs-decision` when no option is clearly
sound or the fix would change a documented contract. Use `needs-design`
when implementation requires the board to approve a design. In the issue,
give the alternatives, an example, your recommendation and the controls
that rule out an unsafe fix. Link the relevant design if there is one.

Run `node scripts/issues.mjs set {{ID}} ask "<one sentence with the recommendation>"`,
then `node scripts/issues.mjs set {{ID}} state <state>` with the chosen state.
Run `node scripts/issues.mjs lint` and leave the item in that state.
Report the state and question. Do not commit a change that depends on
the answer.

- For a question alone, commit only the issue as in step 9 and report
  `waits for user`.
- For the partial fix in step 8, include the updated issue in the fix
  commit and finish steps 9 and 10. Report `committed <full hash>` even
  with a question pending, because that result schedules the suite.

## Other findings and interruptions

A crafted interpreter defect also needs an issue, because the exception
for crafted witnesses applies only to compiled-code differences.
A defect that you find in older code that your change does not touch is an
issue file in `issues/` of the MAIN tree, not of your worktree, written as
`docs/ISSUE_TRACKING.md` ("Who does what") says, and you continue.
If an interruption leaves your item `in-progress`, restore the state
you read in step 1 with `node scripts/issues.mjs set {{ID}} state <state>`,
and add a `## State of the work` section to the body that says what
remains. If you made a worktree, record its path and leave it in place.

## The report

Your last message is the report, in this form and in ASD-STE100 Simplified
Technical English:

```
Result: committed <full hash> | investigated | not reproduced | taken | waits for user | stopped
Item: {{ID}}
Summary: <two to four sentences: the cause and the fix, or why you stopped>
Witness: <for each witness and paired control, the value before, expected and now in the main tree>
Checks run: <each command and its result>
Checks not run: <each one and why>
Review: <dual | one reviewer | own reading>, <rounds>, <findings fixed>
Issues: {{ID}} <deleted | fixed | reopened | needs-decision | needs-design | needs-review>; added: <new issue files or none>
Open: <what remains, or none>
Worktree: <removed | path left in place>
git status --short: <its output in the main tree>
```
