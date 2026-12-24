# Build, test, and release

This is the command reference for contributors and agents. `package.json` owns
command definitions; this document explains their responsibilities. Agent
coordination, worker limits, review, and staging policy live in
[the Compute Engine shared-box specifics](docs/COMPUTE-ENGINE-BOX-SPECIFICS.md)
and the shared protocol it references. The user has approved every rule in this
file: follow each rule as written, and propose a change to a rule rather than
skip it.

## Setup and formatting

Use Node.js **26.13.0 or newer**. Run `npm ci` after cloning. Installation
enables Husky hooks; it does not build bundles or generate documentation. Git
installs also need `npm run build` before using package exports. Worktree setup
is documented in the shared-box specifics.

All source files use Prettier, but no commit hook and no CI job formats or
checks them. Commits between releases can hold unformatted code. The release
checks (`scripts/release-checks.sh`) run `scripts/release-format.sh` first: it
runs `npm run format` and commits the files that changed as a commit of its own,
"chore format". When `src/` or `vscode-epsil/` has an
uncommitted change, it only checks the formatting and stops the release when a
file is not formatted. Agents do not run Prettier on the files they edit, so
that their diffs hold only their changes.

- `npm run format`: format all source files explicitly.
- `npm run format:check`: check source formatting without modifying files.
- `npm run lint`: Oxlint. It does not check formatting. The public explicit-`any`
  policy is an Oxlint rule, with narrow documented exceptions.

## Agent workflow

Start with `npm run agent:status`. With paths it lists the guides for those
areas. Otherwise it uses all changed files, including untracked files. Sessions
show presence only. A queue snapshot grants no staging turn. The nightly
count compares the last known passing commit with this checkout's HEAD.

`npm run doctor` checks the Node minimum, direct dependency directories,
the worktree link and key configuration files. It reports Git hooks, ripgrep
and shared helpers separately. It makes no repairs.

The shared tools live under `~/.claude/scripts/`. Status reads
`staging-queue.mjs status --json --snapshot`, `box-lock.mjs status --snapshot`
and the local nightly records. Missing services are reported as unavailable.
In a linked worktree, staging and reusable checks refer to the main checkout.
The staging helper and suite-status commands in the shared protocol still
control staging and release decisions.

## Investigation

- `npm run where -- Arcoth` shows definitions, syntax and tests. Add
  `--paths` for an uncapped list of test files, one per line. Review the
  selection before running tests. A common name can match hundreds of files.
- `npm run where -- --fragment '_.x * _.x'` searches literally, including
  snapshots, and lists their test files. Use `npm run -s where` with
  `--paths` for machine-readable output. An empty path list exits 1.
- `npm run probe -- --compile --at x=3 'x^2+1'` prints generated JavaScript
  and compares numeric scalar results with the interpreter. Without `--at`
  it uses the same seeded samples as `--check`. A decline, exception,
  nonnumeric value or mismatch exits 1. Fallback is disabled. Use deterministic
  expressions and check the [compiled-code caveats](docs/COMPILATION-MODEL.md)
  before interpreting a difference.
- `npm run probe -- --check '2x' --at x=3 'x+x'` compares expressions.
  The headers of `scripts/where.ts` and `scripts/probe.ts` list the options.

- `npx tsx scripts/compile-emission.ts --write <file>` writes the code that the
  compiler emits for the Epsil corpus on each target and in each mode;
  `--check <file>` lists the programs whose code changed since. Use it for a
  refactor of the compiler that must change no emitted code.

### Finding tests for a change

Run `npm run test:discover` for changed TypeScript files under `src/`,
including staged and untracked files. To investigate a file before editing,
use `npm run test:discover -- src/compute-engine/numerics/gauss-kronrod.ts`.
The command suggests up to three additional tests and explains each match.
Change the count with `--limit 5`. Core tests, edited tests and owners of
edited snapshots are already covered by the source change plan.

The ranking combines two clues.

- A test imports the source file directly via a relative path. Imports shared
  by more than 25 tests are too common to rank on their own.
- A test changed alongside the source in the last 300 non-merge commits
  touching `src/` or `test/`. Smaller and more recent changes count more.
  An edit within 40 lines of a previous change is marked nearby. Line numbers
  can drift. Shallow clones have less history.

High and medium describe the strength of the match. Neither guarantees
coverage. Check the [test layout](test/compute-engine/README.md) and use
`where` for operator or emission searches, especially for new code.
For automation, `npm run -s test:discover -- --json` includes the evidence,
already covered files and warnings. `--paths` prints just the recommended
paths, one per line, and exits 1 when the list is empty.

## Shared agent skills

Project skills live in the version-controlled `.agents/skills` directory. Codex
loads them there. For Claude Code, run `npm run setup:agents` once after
cloning; it creates local links under `.claude/skills`. It can be rerun safely
and never replaces an existing local skill. Both tools then read the same skill
files.

- `add-operator`: implementation across evaluation, types, syntax, targets, and
  tests.
- `benchmarks`: choosing a harness and interpreting reproducible measurements.
- `roadmap-batch`: running a batch of issues from the backlog
  (`docs/ISSUE_TRACKING.md`), one headless session per item, and reporting
  the results.

Skills refer to this guide and the architecture/style documents; they do not
maintain copies of their rules. Keep shared skill instructions portable across
agents. Repository-wide validation remains the orchestrator's responsibility.

## Validation frequency

| When                          | What to run                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------- |
| Developing a change           | Typecheck and tests for the changed area; see delegated-task guidance below. |
| Opening a PR                  | `npm run ci`. GitHub also builds and checks the package.                     |
| Changing documentation inputs | `npm run doc`; review the generated changes.                                 |
| Preparing a release           | `npm run release`; see the release sequence below.                           |

Release CI runs extended validation, and slower suites also run nightly. A local
release runs the same checks: the publish check runs the full test suite
(`scripts/ci-nightly.sh`), and `scripts/release-checks.sh` runs the checks of
`npm run ci` that the full suite does not run.

On the shared development machine, follow the
[shared-box specifics](docs/COMPUTE-ENGINE-BOX-SPECIFICS.md) for worker limits,
locks, review, and the core tests required before staging. Do not run aggregate
CI before every staging action.

Use `npm run check:change -- --plan` to preview checks for the whole checkout.
The preview lists suggestions separately. Only paths in the `test:files`
step will run. Pass any suggestions you accept as additional arguments.
Run `npm run check:change -- test/compute-engine/evaluation/arithmetic.test.ts`
to include an area test. The command includes changed tests and snapshot
owners, adds the core list for `src/`, and selects checks for tooling, docs,
issues, types, lint and dependencies. It stops at the first failure. A passing
run prints a receipt with the selected checks, test paths, Node version, time
and a fingerprint of HEAD and changed files. A different fingerprint at the
end invalidates the run. The receipt does not update the staging queue.

Choose area tests and review full-suite triggers yourself. The planner cannot
infer all affected tests, changes to emissions or the need for a corpus run.
On a shared checkout, preview the plan for unrelated work before running it.

`npm run test:files -- test/compute-engine/evaluation/arithmetic.test.ts`
runs exact paths and verifies Jest ran them. It rejects empty or missing
selections. One file uses two workers. Several use four and acquire the
shared lock automatically when installed. Run outside an existing lock.
The standalone `test:core` and direct Jest commands still need manual locking
as described in the shared-box guide.

Jest discovers `jest.config.cjs` automatically. For example, run
`npx jest -w 2 -- test/compute-engine/evaluation/arithmetic.test.ts`; no `--config` flag is
needed.

Set `CE_NUMERIC_REPORT=1` and run `npm run test:files --` with these
two paths for a numerical regression report.

- `test/compute-engine/calculus/limits/numeric-limit-corpus.test.ts` reports
  correct finite limits, correctly rejected oscillations, declined finite
  limits and wrong answers separately. A wrong answer always fails the test.
- `test/compute-engine/numerics/oscillatory-quadrature-one-sign.test.ts`
  reports the adaptive and total evaluation counts, the errors against
  known integrals and the error estimate, including a distant peak that
  should cause extrapolation to decline.

For Bessel functions, run the direct kernel suite at
`test/compute-engine/numerics/bessel.test.ts` or the boxed operator suite at
`test/compute-engine/evaluation/bessel.test.ts`. Set `CE_NIGHTLY=1` on the
kernel run to check every reference row at all three precisions. The full
nightly pipeline also runs this grid. The standalone `npm run test:nightly`
command selects only the files under `test/compute-engine/nightly/`.

The OEIS tests (`test/compute-engine/evaluation/oeis.test.ts`) query oeis.org,
so they run only when `CE_NETWORK=1` is set.

See the [test layout](test/compute-engine/README.md) for suite ownership.
The `test/compute-engine/compilation/` directory is the starting point for
compiler tests. Some other suites exercise the compiler as part of a larger
contract. After a change to emitted code, search `test/` for the emitted text
that changed, or run the full suite.

## Completing delegated tasks

The orchestrator owns the validation plan. The task prompt can adapt these
defaults to the scope, risk, available checks, and work being done in parallel.

Give each agent one issue or one ROADMAP item. Use the `implementer` agent (Opus) for
implementation and the `mechanic` agent (Sonnet) for recipe-driven edits and
read-only audits.

Before returning a delegated implementation:

1. Run the checks assigned in the task. Otherwise run only: the test files
   of the change, the probes that a finding or a design question needs,
   and `npx oxlint` on the changed source files. After a review fix, run only
   the test files that the fix can affect. Do not run, unless the task
   assigns it: a batch of many test files, the full suite, `npm run lint`,
   or a Prettier check or write (the release checks formatting). The
   after-edit hook type-checks each edit, so run the compiler by hand only
   when the hook is off or the task asks for it.
   When the change alters the emitted code of a compilation target, the test
   files of the change include those that contain a fragment of the emitted
   code it changes (`grep -rlF '<fragment>' test/`): they compare the exact
   string, and a search by operator name does not find them.
2. Report changed files, exact commands and results, checks not run and why,
   recommended remaining validation, and unresolved issues. Returning unchecked
   work is acceptable when validation is delegated; identify it as unchecked.
3. Leave integration and release validation to the orchestrator unless assigned
   a validation role. Do not independently repeat aggregate checks merely to
   satisfy a generic completion checklist.
4. For each defect found and not fixed, say which of these applies: a user
   decision blocks the fix (name it, with an example), or the defect is in
   older code that the task does not change (record it as an issue file in
   `issues/` with its impact, probability and witness, or in the
   known-limitations list of `docs/COMPILATION-MODEL.md` for a compiled-code
   difference with a `crafted` witness, and name the file in the report).
   "Out of scope" alone is not a reason; a defect that the change introduces is
   fixed in the change, and so is one in code the change rewrites when its
   priority is P1 (`docs/ISSUE_TRACKING.md`), one with the same cause and the
   same fix as the defect being fixed, and one whose fix takes less effort than
   an issue file (`AGENTS.md`, "Working rules"). When the brief of a sub-agent
   does not let it touch the file, it reports the defect and the orchestrator
   fixes it.
5. Before you ask the orchestrator or the user to decide, check the facts the
   question rests on: run the probe, and read the documented contract in
   `docs/` with its context.

The orchestrator sorts every unfixed defect of a sub-agent report before writing
its own summary: fix it (or send it back) when the change introduced it or when
`AGENTS.md` says that a defect in older code is fixed in the same change, record
it as an issue file with its witness when it is in older code that the change
does not touch, ask the user for the blocking decision, or state why it is not
a defect (an allowed difference of compiled code is not one). No defect is
queued for the session or carried in a handoff file.

Before staging, the orchestrator lists each issue file that the task created,
and for each one states in one line why the current change does not fix it:
the defect is in older code that the change does not touch, with another cause
or another fix, and is not a small fix (name the file and the function), it is
in code the change rewrites and its priority is P2 or lower, or a user decision
blocks the fix (name the decision, and say why no option is clearly sound). An
issue without one of these reasons blocks staging: fix the
defect in the change first. The list goes in the report.

The final report of a session also states how many issue files the session
added and how many it removed (a fixed issue is deleted in the commit that
fixes it), and runs `node scripts/issues.mjs lint` on the result.

The orchestrator combines the results and runs, once on that combined tree,
only the checks that no sub-agent ran on the same content. Follow
[the shared-box guide](docs/COMPUTE-ENGINE-BOX-SPECIFICS.md) §2 for reusing
results after copying files and §5 for dependency and full-suite checks.
The orchestrator can assign this work to a designated validator. Fixes require only the
checks they can affect. Send concrete failures back to the responsible
sub-agent when that is the most effective way to resolve them.

`npm run check:docs` is part of CI and can be run directly after instruction or
command changes. It checks maintained entry-point documents and shared skills,
not historical plans, external URLs, anchors, or generated API examples.

These are ownership defaults, not a fixed sequence. Apply judgment to avoid
redundant work while retaining evidence for the applicable completion and
release requirements. Worker limits and box-lock rules still apply.

<details>
<summary>Full command reference</summary>

| Command                                      | Work                                                                                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run test:core`                          | Run the curated core files with four workers; extra Jest options are forwarded.                                   |
| `npm run check:docs`                         | Check local file links and npm script names in maintained guidance and shared skills.                             |
| `npm run test:tools`                         | Test the validation/setup helpers with isolated fixtures.                                                         |
| `npm run types`                              | Incrementally check all public library entry points and emit declarations to `dist/types`.                        |
| `npm run typecheck`                          | Run `types`, then check the CLI and compile-time API assertions.                                                  |
| `npm run test:types`                         | Refresh declarations and compile the consumer declaration fixture.                                                |
| `npm run check:deps`                         | Enforce the zero-circular-dependency policy with Madge. Separate from `typecheck`.                                |
| `npm test`                                   | Run the normal runtime suite.                                                                                     |
| `npm test -- compute-engine/arithmetic -w 2` | Run a targeted suite using the historical path shorthand.                                                         |
| `npm test -- --watchman=false`               | Forward Jest options to the normal full run and canary.                                                           |
| `npm run snapshot`                           | Update snapshots; never update a snapshot marked `@fixme`.                                                        |
| `npm run coverage`                           | Runtime coverage.                                                                                                 |
| `npm run test:nightly`                       | Run only the additional `CE_NIGHTLY`-gated suites; not the full nightly pipeline.                                 |
| `npm run test:perf`                          | Run timing assertions serially with `CE_PERF=1`.                                                                  |
| `npm run ci:corpus-pipeline`                 | Check corpus regressions and generated rule artifacts.                                                            |
| `npm run ci`                                 | Lint/format, typecheck, dependencies, corpus checks, consumer declarations, and normal runtime tests.             |
| `npm run ci:extended`                        | Normal CI plus the Prettier check.                                                                                |
| `npm run build`                              | Incremental declarations, both JavaScript bundle variants, version stamping, and production consumer smoke tests. |
| `npm run build -- development`               | Generate declarations and bundles without production consumer smoke tests.                                        |
| `npm run clean`                              | Remove `build` and `dist`, including declaration cache metadata.                                                  |
| `npm start`                                  | Start the development watcher/server.                                                                             |
| `npm run doc`                                | Generate documentation explicitly; independent of builds and installation.                                        |

</details>

<details>
<summary>Specialized checks and troubleshooting</summary>

`npm run test:nightly` runs only the additional nightly suites. The local
`bash scripts/ci-nightly.sh run` checks committed HEAD in an isolated worktree
and records a green mark for the shared-machine release guard. It handles the
box lock and test configuration itself; it does not replace lint or corpus CI.

`npm run check:integration` integrates the inputs of casbench's integration
benches on the current source and checks each answer by numeric
differentiation at real points (`scripts/check-integration.ts`; bench H by
default, `--bench H,F` for both). It needs a local clone of
https://github.com/casbench/casbench.github.io at `~/dev/casbench.github.io`
(or `--casbench <dir>`, `CASBENCH_DIR`), and reads the requests of the
`results/*/<bench>_computeengine.tsv` files there. It is not part of the test
suite or of CI; run it under the box lock, like a corpus check. The exit code
is 1 when an answer is wrong.

Declaration generation and source validation share `tsconfig.types.json`.
`typecheck` checks the public-entry graph, CLI, and compile-time API assertions;
Jest checks runtime behavior. Consumer checks validate generated declarations
and bundles. For unrelated files outside the public-entry graph, use
`./node_modules/@typescript/native/bin/tsc -p tsconfig.json --noEmit`. Avoid
bare `npx tsc`, because two compiler packages coexist. After-edit hooks may
already perform the whole-source check; they do not replace repository checks.

</details>

## Releasing to npm

One command makes a release:

```sh
npm run release # a minor release; or: npm run release -- patch (major, or an explicit version)
                # --yes skips the confirmation question
npm run release force # the same, without the Prettier step, lint and the full test suite
npm run release -- patch remote # the full test suite runs on univac, not here
```

`remote` runs the full test suite of the publish check on univac, the
user's other machine (its WSL Linux, through
`~/.claude/scripts/remote-jest.mjs`), with no box lock here:
`scripts/ci-nightly.sh run --remote`. Every other check runs here, and nothing
is skipped. A test file that fails in that run is run again alone on univac.
When univac cannot be reached, the release stops
before the upload; run it again without `remote`. It does not combine with
`force`.

`force` skips the three steps that take the longest. Use it when the content
was tested before the release commit: the other checks and the build still run
(about 20 seconds for the checks), and the nightly full run tests the released
commit afterwards. It combines with a version: `npm run release -- patch force`.

`scripts/release.sh` does these steps, in this order:

1. It refuses when the current branch is not `main`, when a trial push
   (`git push --dry-run`) to `main` on `origin` fails (origin cannot be reached,
   the credentials are refused, or `main` on `origin` has a commit that the
   local `main` does not have), when files are staged, when a file that the
   release writes (the version files, `CHANGELOG.md`, the generated
   documentation) has uncommitted changes, when
   `node scripts/issues.mjs release <version>` says that an item assigned to the
   version is still open or that a confirmed P0 is open
   (`docs/ISSUE_TRACKING.md`, "Releases"), when the publish check would refuse
   the tree (an uncommitted change or an untracked file that a test can see;
   markdown outside `src/` and `test/` is allowed), or when npm does not accept
   the login. It warns when `CHANGELOG.md` has no entry under
   `## [Unreleased]`, and when the latest full test run failed. Then it runs
   `scripts/release-checks.sh`: it formats the source with Prettier and commits
   the files that changed, then runs lint, `check:docs`, `check:deps`,
   `test:tools` and the corpus pipeline, the checks of `npm run ci` that the
   full test suite does not run.
2. `npm version <bump> --no-git-tag-version`. The version hook
   (`scripts/version.sh`) gives the `## [Unreleased]` section of the changelog
   the heading of the version and date, leaves an empty `## [Unreleased]`
   heading above it, and writes the version of the VS Code extension.
3. `npm run doc`. It runs after the version change, so that the generated
   references show the release version.
4. It shows the changed files, asks for confirmation, and commits only those
   files as `<version>`.
5. `npm publish` (see below), in a worktree at the release commit
   (`~/.local/state/compute-engine-release/worktree`), not in the main tree. A
   commit or a file that another session adds to the main tree during the
   release does not change what is built, tested and uploaded, and does not
   stop the release. It has no step after the upload, so a failure of
   `npm publish` means that nothing was uploaded.
6. After the upload, it tags the release commit `v<version>`.
7. It pushes the release commit to `main` and the tag to `origin` with one
   `git push --atomic`: GitHub gets both or neither. The push names the release
   commit, not the branch tip, so a commit that another session made after the
   release commit is not pushed. When the push fails, the script prints the push
   command, continues with step 8, and exits 1. When `main` on `origin` moved
   during the release, the command it prints merges `main` from `origin` first,
   then pushes `main` and the tag.
8. It packages the VS Code extension (`scripts/package-vsix.sh`) in the same
   worktree, copies it to `vscode-epsil/epsil.vsix`, and removes the worktree.
   When a step fails, the worktree stays, and the next release removes it.

When `npm publish` fails, nothing is published, and the release commit stays
without a tag. Fix the cause, commit, and run `npm run release` again with no
version argument: it resumes the release. With no version argument, the release
resumes when HEAD descends from a commit named after the version in
`package.json`, the tag `v<version>` does not exist, and the registry answers
that the version does not exist. It then skips step 2, commits the
documentation only when it changed (as `<version>: documentation`), and
publishes, tags and pushes HEAD under that version. A version argument always
makes a new version. When
only step 7 fails, fix the cause and run the push command that the
script prints. When only step 8 fails, fix the cause and run
`bash scripts/package-vsix.sh`.

After the upload, npm validates the version before the registry serves it. Until
then `npm view` gives E404 and `latest` names the previous version. This is not
a failed publish: when the user says a release is published, tag the release
commit and push the tag without a registry lookup.

A local release takes no box lock, except for the full test suite, which
`scripts/ci-nightly.sh run --priority` runs under the lock: it waits only for the
current holder and for earlier priority entries, not for the other sessions in
the queue. Agents leave commits and publishing to the user unless explicitly
instructed otherwise.

`npm publish` checks release eligibility (the npm login, no uncommitted source
change), performs a clean production build with consumer smoke tests, runs the
full test suite at HEAD when no passing run covers it, and uploads the package.
That run is the standard tier (`scripts/ci-nightly.sh run --standard`), the
suite that every other full run takes; the nightly tier (`CE_NIGHTLY=1`, the
broad grids) takes about twice as long and runs at the next nightly run.
It does not run `scripts/release-checks.sh` (the Prettier step, lint,
`check:docs`, `check:deps`, `test:tools`, the corpus pipeline) and it does not
package the VS Code extension: only `npm run release` does these. When you run
`npm publish` without `npm run release`, generate the documentation first and
include it in the release commit, and run `bash scripts/package-vsix.sh` after
the upload.

The line that reports the full suite gives the time it took, with the wait for
the box lock. When the full run fails on at most ten test files and on nothing
else, the publish check runs those files again alone, on the same commit. When
they pass alone, the failure came from the load of the machine (a time limit, a
stack depth): the release continues, and the occurrence is written to
`~/.local/state/compute-engine-ci-nightly/release-second-look.log`, so that each
test gets an issue. When a file still fails, or another job failed (the
typecheck), the publish stops.

`CE_RELEASE_FORCE=1 npm publish` publishes without the full suite: it builds and
uploads. `npm run release force` sets the same variable, and the command resumes
a publish that stopped on the full suite.

<details>
<summary>Local release guard and previously completed validation</summary>

The shared-machine release guard requires a passing recorded run covering HEAD.
If needed, publishing runs the local nightly pipeline after the build.
`npm run ci:extended` does not record that green mark, so validation may repeat.

If extended validation already passed on the unchanged release tree, use
`CE_FULL_SUITE_PASSED=1 npm publish` to assert that result. This is also the
supported path without the local suite-status helper. Never use this assertion
for an unverified or subsequently changed tree.

The build and the VS Code extension packaging print one line per step. Their
output goes to a log in `$TMPDIR/compute-engine-publish/`, and a failing step
prints the end of its log. `CE_VERBOSE=1` (`CE_VERBOSE=1 npm run release`) shows
all the output.

</details>

Alternatively, push the version commit and create a GitHub release tagged
`v<version>`. The publish workflow runs `ci:extended`, and publishes; `prepack`
creates the production artifacts. The workflow does not generate documentation,
so include it in the release commit. `npm pack` also triggers the clean
production build.

### Names that published versions point to

Every published version of `@cortex-js/compute-engine` contains these URLs in
its `package.json`, and a published version cannot be changed:

- `homepage`: `https://cortexjs.io/compute-engine/`
- `repository`: `https://github.com/cortex-js/compute-engine.git`
- `bugs`: `https://github.com/cortex-js/compute-engine/issues/`

Keep the GitHub organization `cortex-js` and the domain `cortexjs.io` registered
permanently, also after a rename or a move of the project. GitHub redirects a
moved repository only while its old name is not taken. If the organization is
released, anyone can register it and receive the repository URL of every
published version. If the domain moves, keep its redirect path-preserving
(`cortexjs.io/compute-engine/` must reach the documentation).
