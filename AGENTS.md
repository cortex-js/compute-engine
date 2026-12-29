# Agent instructions

This is the shared instruction file for coding agents. Do not maintain copies in
agent-specific files. The user has approved every rule in this file: follow each
rule as written, and propose a change to a rule rather than skip it.

Start with `npm run agent:status` for the checkout, visible sessions, staging
queue, box lock and last complete suite. Pass paths to find their guides, for
example `npm run agent:status -- src/compute-engine/compilation`. The snapshot
grants no lock or staging turn.

## Read the relevant reference

| Task                                  | Reference                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Write code or comments                | [CODING-STYLEGUIDE.md](CODING-STYLEGUIDE.md)                                                                        |
| Understand engine behavior            | [ARCHITECTURE.md](ARCHITECTURE.md) and the focused models it links                                                  |
| Build, validate, or prepare a release | [BUILD.md](BUILD.md)                                                                                                |
| Review code                           | [docs/REVIEW-CHECKLIST.md](docs/REVIEW-CHECKLIST.md)                                                                |
| File, answer or pick an issue         | [docs/ISSUE_TRACKING.md](docs/ISSUE_TRACKING.md)                                                                    |
| Coordinate work on the shared machine | [docs/COMPUTE-ENGINE-BOX-SPECIFICS.md](docs/COMPUTE-ENGINE-BOX-SPECIFICS.md) and `~/.claude/SHARED-BOX-PROTOCOL.md` |

`src/epsil/`, `src/compute-engine/latex-syntax/`,
`src/compute-engine/compilation/` and `vscode-epsil/` each have an `AGENTS.md`
that names the documents and tests of that area. Those files hold pointers only:
a rule goes in this file or in the document it names.

Read the shared-machine rules before editing shared files, running tests,
reviewing, or staging. They own worktrees, worker limits, locks, review
requirements, staging, and handoffs. If a session-start notice reports a failed
nightly run, tell the user; do not take over that investigation unless asked.

## What a call does with its arguments

This rule decides many scoping questions. Read it before you call a result with
a formula argument right or wrong, and before you change a substitution.

1. An argument is evaluated in the caller, before the call. With `x = 5`,
   `f(x^2)` passes 25. Only a `hold` parameter receives the argument as written.
2. An argument that still has a name with no value is a formula, an ordinary value.
   Its names stay names of the caller. They are never the parameter of a function, a
   local or an index with the same spelling: with `g(p) = (x => p + x)`,
   `g(x^2)(3)` is `x^2 + 3`.
3. An operator that names its variable (`D(e, x)`, `integrate(e, (x, a, b))`,
   `limit(e, x, a)`, `solve(e, x)`, …) is about the name `x`: every `x` in `e`, and in
   the formulas that `e` reads, is the variable. With `g(p) = D(2p, x)`, `g(x^2)` is
   `4x`. The other names have their values, and a function that `e` calls runs as usual.
4. Where a library operator expects a function (`map`, `nIntegrate`, `D`, …) and no
   variable is named, an expression that is not a function is not evaluated: it is
   read as a function. Its parameters are the names written in it, except constants,
   whether or not they have a value. When their number is not the one that the
   operator needs, the call is an error. A name alone is the name of a function.
5. The result does not depend on when the body runs. An element of a list, a
   `map` or a function that the call returns has the value it has during the
   call.

The cases, with examples and the functions that implement them, are in
[docs/SCOPING-MODEL.md](docs/SCOPING-MODEL.md), "The arguments of a call".

## What a type says

**A type describes successful values.** Any expression can also give an error or
an absent value, whatever its type, and no type needs to say so. `list<number>`
means that each element that has a value is a number.

1. A check of a value against a declared type tests its good parts. Do not refuse a
   value because one of its parts is an error or `Missing`.
2. An error spreads when an operation needs the value, not when the value is stored
   or passed on. With `p = (2, err)`, `p[1]` is 2, and `p + (1, 1)` is the error.

The rules are in [docs/TYPE-SYSTEM.md](docs/TYPE-SYSTEM.md), "What a type says", and
[docs/ERROR-MODEL.md](docs/ERROR-MODEL.md), §3, which also lists where the engine
does not follow them yet.

## An example with an unclear answer

An unclear answer to an example means that a rule is unclear. Fix the rule, not
the example. The answer to one corner case matters less than a result that is
consistent and easy to predict.

1. Find the general rule that should answer the example. Look for the rule of the
   whole family (how arguments are evaluated), not of one operator.
2. If the rule is unclear, reword it so that it answers the example and the others
   like it. The new wording does not name the example and adds no exception.
3. If it cannot be reworded without an exception, the rule is probably wrong. Look
   for a simpler rule, also when some answers change, and propose it to the user
   as the next section says.
4. Make the code follow the rule, preferably by removing special cases. The
   example becomes a test only when it shows the rule better than the existing
   tests do.
5. If the rule was clear and the code breaks it, it is an ordinary bug. Fix it
   where the rule is applied. If the fix needs special handling for the example,
   do not make it: record the limitation.

Ask the user about a rule, never about the answer to one example. A recorded user
decision about one example is not a rule: when it needs an exception to a general
rule, treat it as step 3.

## Assumption review

The cost of implementing a decision is new evidence about its merits. When a
fix or review reveals disproportionate complexity, ask which behavior users
need and what would happen if we simplified it. Revisit even a documented
contract or an explicit user decision when new evidence warrants it. Keep
the current rule in force until the user approves a change.

Look for repeated fixes to the same distinction, exceptions that break other
plausible programs, or two implementations that must reconstruct the same
discarded information. Pay particular attention when explaining the result
requires explaining how the engine stores or evaluates a value. For example,
should two lists with the same elements print differently because only one
was materialized? Check what users would lose before recommending a change.

In **every architectural investigation**, compare a local repair, a structural
change that preserves behavior, and at least one simpler rule that changes
behavior. If the simpler rule loses an essential guarantee, show the program
that needs it. Apply the same comparison to a costly assumption found during
a fix, in proportion to the change.

Raise the question in the report to the user. Keep it short.

- State the observable rule and its purpose. Cite the decision if known and
  label any inferred motivation.
- Show a representative example under both rules and the new evidence of
  cost or fragility. Distinguish measured costs from estimates.
- Say what users gain and lose, what code or checks could go away, what
  compatibility costs remain, and which option you recommend.

Continue small, sound fixes and independent work. Ask the user before a
substantial expansion whose sole purpose is to preserve the questioned
distinction. Follow the existing witness and issue rules below. An assumption
review alone neither files a defect nor changes its priority.

## Test behavior from the rule first

For a bug fix or a change in behavior, work in this order.

1. **Find the rule.** Name the observable result and its home in the
   architecture or a focused model. Reuse an existing rule. If it is
   missing or ambiguous, clarify it there with a small example. Apply
   [Assumption review](#assumption-review) when the rule itself is costly.
   Keep an approved rule and its tests in force until the user changes it.
2. **Choose the examples.** Write down the expected result before running
   the implementation. Include a nearby control that distinguishes the rule
   from a plausible alternative. For example, reading one saved sample
   twice reuses its draws, while two calls produce independent samples.
   Check effects and their order when the answer alone cannot tell.
3. **See the failure.** Use an existing test if it already expresses the
   rule. Otherwise add the smallest test that does. Run it before changing
   the implementation and check that it fails for the intended reason.
   If it passes, investigate the witness and the test before editing code.
   For a refactor that preserves behavior, start with passing controls.
4. **Make the rule pass and simplify.** Apply the rule at the shared
   decision point. Remove obsolete branches, duplicated checks and
   reconstruction made unnecessary by the change. Rerun the examples and
   the affected tests, including other execution paths the rule covers.

An old test records an expectation. If it conflicts with the rule, resolve
the conflict before preserving either behavior in code. Replace superseded
expectations, consolidate duplicates and retain independent coverage in
mixed tests. Explain any changed snapshot from the rule. Report the failing
example, the passing checks and what was simplified. Say when a failure
could not be reproduced. Documentation and tooling edits that do not
change behavior need only their relevant checks.

## Working rules

- Preserve other sessions' edits. Do not commit or publish without explicit user
  instructions.
- Keep changes focused. Check documented contracts before treating surprising
  behavior as a bug. Do not change a snapshot to hide a failure.
- Fix every defect that the change introduces, or that blocks the task, in the
  same change. These are not reasons to defer such a fix: the diff grows,
  snapshots or pinned emissions change (measure and report them instead), or a
  sub-agent reported it as "not fixed". A defect in older code is fixed in the
  same change in three cases:
  - It has the same cause and the same fix as the defect being fixed, also in
    code the change does not touch. A similar symptom with another cause or
    another fix is not this case.
  - The fix, with the test it needs, takes less effort than an issue file,
    also when it has nothing to do with the task: a typo in a comment, a wrong
    link, a one-line slip. Fix it when you see it and name it in one line of
    the report. A fix that needs a decision, changes a documented contract or
    needs a review of its own is not small.
  - It is in code the change rewrites (lines the diff replaces or changes) and
    its priority is P1: the table value of `docs/ISSUE_TRACKING.md` for a new
    issue, the recorded priority once the board has reviewed it; a proposed P0
    waits for the board.

  Every other defect the task finds is an issue file in `issues/`, with its
  impact, probability and witness, written as that document says (search
  `issues/` and `issues/CLOSED.md` first: a match is a decided item). In this
  repository this rule replaces the one in `~/.claude/SHARED-BOX-PROTOCOL.md`
  §5.2, which has the first two cases and no priority for rewritten code.
  A compiled-code difference with a `crafted` witness is one line in the
  known-limitations list of `docs/COMPILATION-MODEL.md` instead. A defect is
  not queued in a handoff file or in a report. The Bug Review Board picks the
  work; an agent takes the next item from `node scripts/issues.mjs backlog`. An
  issue with a `crafted` witness is not in that list: fix one only when the fix
  removes more source code than it adds, or when the board gives it a release. An
  issue is `needs-decision` only when a general rule must change ("An example
  with an unclear answer", step 3): it states the current rule, the simpler rule
  and an example of each.
- Compiled code gives the interpreter's value within the caveats of
  `docs/COMPILATION-MODEL.md`, "Caveats of compiled code": the precision of the
  target, and `NaN`, `0`, `±Infinity`, `undefined`, a throw or a decline where
  the interpreter gives `Missing`, `Nothing`, `Indeterminate`, an unevaluated
  form or an error; and an unspecified value for every operator other than a
  discharge (`IsMissing`, `Coalesce`, `AssertPresent`) or a
  position-preserving accessor (`At`, `First`, `Last`, `Rest`, `Length`, a `Map`
  binding) applied to an absent operand, and for everything computed from that
  value. A wrong finite number or a wrong shape for a program with inputs of
  their declared types is a defect. A compilation declines when a sub-expression
  is invalid or has the static type `error`. Every other case is unspecified,
  and compiled code need not check for it: an error that the static type does
  not show (`If(u > 1, "ab", 1) + 1`), an input value outside its type (`"ab"`
  for an input declared `real`, `NaN` for `real`, `7` for `real<0..5>`), an
  input left out. One exception: in the JavaScript `bigint` compile mode, a
  `number` result (`NaN` or `Infinity`) means that a sub-expression had no
  finite value, and it need not equal the interpreter's value; a `bigint` or
  `boolean` result must. A `bigint` cannot hold a non-finite value, and the one
  catch that returns it skips every operator between the pole and the result
  (`docs/plans/2026-10-31-ce715-bigint-compile-mode.md`, §3.4). In the same
  mode, a quotient or a power whose value the code needs as an integer and
  that is not one (`n/2` at an odd `n`) throws a `RangeError` at run time,
  where the interpreter gives the rational: the code gives no value there,
  never another value (`docs/COMPILATION-MODEL.md`, "The `bigint` mode").
- Compiled code gets shapes and types from static analysis wherever it can, so
  that the code needs no run-time check. A run-time check is not forbidden: on a
  target that supports it, it is an option where the analysis cannot settle the
  question, and its cost is judged as the next rule says. When neither settles
  the shape of a value, the compilation declines; it never guesses. What
  compiles and what declines today, for each target, is only in
  `docs/COMPILATION-MODEL.md`, "Shapes are settled at compile time". A limit
  described there is the current state, not a goal: check it against the source
  before you give it as the reason for a decline, and change it there when the
  code changes.
- A run-time check of a value (a length, a dimension, an order, a range) is
  judged by its cost against the cost of the operation it guards. An
  operation whose cost is one or a few machine operations (arithmetic, a
  comparison, a boolean operator, a string operation, one read of an element)
  gets no check that the interpreter's value does not require: the check
  would be most of its cost, so the case is a caveat or a decline. An
  operation that already costs a loop over its operand (a matrix product, a
  determinant, an inverse, a transpose, a kernel of the runtime) may run a
  check once, outside its loops, when the check removes a decline or a wrong
  value: it throws where the interpreter gives an error.
- A decline where the shape of a value is not settled is not a defect.
  Removing it is a balance, judged on a `corpus` or `plausible` witness. A
  reasonable program, one that a user expects to work as written, should
  compile: extend the analysis for it. Where that needs complex machinery and
  the host can settle the question simply, with a type declaration, ask for the
  declaration and document the case with an example. When a rule that
  compiled code must follow needs a hard static analysis, implement the simple,
  sound version first: it may give no value where the interpreter has one, and
  that case is documented with an example, but it never gives a different value.
  A more precise version is a separate task, judged by the same balance.
- A decline is not a defect: it falls back to the interpreter, and it is the
  preferred fix for a case that would otherwise need a handler of its own. The
  witness strengths (`corpus`, `plausible`, `crafted`) and where each is
  recorded are defined once, in `docs/ISSUE_TRACKING.md`. A decline is
  removed, or a wrong value is fixed with a handler, only for a `corpus` or
  `plausible` witness. A `crafted` witness gets a decline or a
  known-limitations line, and is never a question for the user, in a report,
  an entry or a review finding. It can show that a rule is unclear: follow "An
  example with an unclear answer".
  When the agent cannot tell `plausible` from `crafted`, it writes a
  known-limitations line marked `plausible?` with the one-or-two-line program;
  the user sweeps those lines.
- Judge a design change first by correctness within the caveats (a wrong finite
  value or shape is never acceptable; an expression whose static type is `error`
  declines), then by the code it removes or adds: a change that gives the same
  values with fewer handlers is better. Declines removed per target count only
  for `corpus` or `plausible` witnesses. The number of changed tests and
  snapshots is a cost to report, not a reason to choose.
- When working autonomously, continue independent work while a decision is
  pending. Report unresolved decisions and verification failures explicitly. At
  a design choice, take the option you recommend, continue to the end, and
  report each choice with its alternatives so the user can reverse it. Stop to
  ask only before an action that is hard to undo or outside this repo, before
  reversing a decision the user made, or when no option is clearly sound; put
  such questions together in one message at the end. This grouping does not
  apply to a defect found during the task that the task's own code could fix:
  report it to the user in the same turn you find it, with the option you
  recommend.
- `issues/` holds the open issues and `ROADMAP.md` holds the features and
  workstreams. Both must get shorter over time. Take an issue from the backlog
  list without asking; an issue in `needs-decision` or `needs-design` waits for
  the board. A `ready` ROADMAP entry may be started; one that `waits for user`
  waits. An idea (a capability, a performance change, a design or a task) goes
  in the report to the user in one line, and becomes a ROADMAP entry only when
  the user says to record it. A defect never goes in `ROADMAP.md`.
- Do small follow-up work without asking, and report it: a review that the
  process still requires, a `CLOSED.md` line (`issues.mjs close`) or a
  known-limitations line for a limitation the user decided, and
  removal of the worktrees, references and temporary files you created. Actions
  outside the repo still need the user's approval, except the documentation
  edits in the next rule. Which git commands need approval, commits included,
  is only in `~/.claude/CLAUDE.md`, "Git safety": it applies to every repo.
- When a change adds or changes public behavior (an exported API, a type string,
  a MathJSON operator, LaTeX or Epsil syntax), check the user-facing guides and
  references in `~/dev/cortexjs.io/docs/compute-engine/` and update the pages
  that describe that behavior. You may edit these files directly, without asking
  first. Run no git command in that repo, and list each edited page in the
  report. Do not hand-edit `changelog.md` or `api.md` there: the site build
  makes them from `CHANGELOG.md` and `src/api.md`. Do not edit
  `~/dev/cortexjs.io/docs/epsil/`: the site build copies it from
  `src/epsil/docs/`, so edit the page in this repo instead. Run each example
  that a page shows against the current source before you write its result.
- Tycho files its requests to CE as issue files in `issues/` with
  `source: tycho`. CE answers such an issue within one day, in the body: the
  priority, the disposition and the workaround when one exists
  (`docs/ISSUE_TRACKING.md`, "Who does what"). A Tycho request has one record,
  the issue file, never a `ROADMAP.md` entry.
- Follow BUILD.md and the shared-box specifics for completion checks; after-edit
  hooks do not replace them. Capture test exit codes
  directly rather than relying on the exit status of an output-filtering pipe.
- The instructions exist to make the work efficient. Worktrees, sub-agents, the
  size of a review, wide test runs, corpus runs and handoff files are tools: use
  each one when the task needs it, and leave it out when it only adds cost (a
  check that already ran on the same content, a full suite that the change
  cannot affect, a sub-agent for a change of a few lines). Say in the report
  what you left out and why, in one line. The safety rules (git, the index and
  the staging queue, the box lock, the worker limits) are not tools: follow
  them as written.

## Delegated work

Follow
[BUILD.md's delegated-task checklist](BUILD.md#completing-delegated-tasks). The
orchestrator sets the validation plan and can adapt the defaults. Sub-agents
must distinguish checks they ran from validation left to the orchestrator.

## Investigation tools

For suggested area tests, see `npm run test:discover` or the preview from
`npm run check:change -- --plan`. Suggestions do not run automatically.
Use `npm run where` to locate an operator's implementation and tests, and
`npm run probe` to inspect expressions or compare values numerically.
[BUILD.md](BUILD.md#investigation) gives examples. Read [benchmarks/README.md](benchmarks/README.md)
before adding or changing benchmarks. Use the shared `add-operator` skill for
operator implementations and `benchmarks` for benchmark work. Their canonical
files live in `.agents/skills`; see BUILD.md for Claude setup. Skills supplement
the architecture contracts and review checklist.

## User authorization — 2026-09-10

"I hereby authorize using Claude for code reviews. Note this is a permanent
authorization."
