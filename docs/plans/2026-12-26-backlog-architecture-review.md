# Which issues should we investigate together?

26 December 2026 · Decision brief for the Bug Review Board · Snapshot `208da385c`

See the [outcomes for all 17 groups](2026-12-27-family-dispositions.md)
for the repairs, rejected trials and decisions after this snapshot.

**Start with the seven cases in A1.** They give us a small experiment with a
clear answer. Can we tell which names a delayed expression will read from
the meaning of each operand and the scope where it was written? Three issues
point to the same operator test. Two of those also need information that
the test alone cannot supply. Comparing the repairs will tell us whether a
shared change is worth making.

Keep CE-5315 and CE-5317 at the front of the normal P2 queue. Both can
turn a divergent integral into a finite answer. They need a common set of
examples and probably two small fixes. Neither should wait for a redesign
of scope or integration.

This is a proposal for choosing investigations. The [issue files](../../issues/)
remain the records of priority, ownership, decisions and acceptance. No issue
has been claimed or reprioritized here. Retire this brief after the board
has selected the investigations and their findings have a home.

## Where the cases concentrate

| Question | Pool | Plausible | P2 cases (CE numbers) |
| --- | ---: | ---: | --- |
| A · Which names does a formula read? | 73 | 12 | 5185, 5221, 5251, 5301 |
| B · When is it safe to round or reread an operand? | 30 | 2 | 5195 |
| C · What does one evaluation of a lazy list guarantee? | 13 | 8 | 4873, 4889, 5205, 5331 |
| D · When can we choose a result shape or specialize a formula? | 18 | 10 | 5069, 5321, 5363 |
| E · What does an integral know about its variable and poles? | 5 | 3 | 5315, 5317 |
| F · Does the structured program print a view or a full list? | 10 | 10 | — |
| G and H · Exceptional arithmetic, range and rounding | 14 | 0 | — |
| I and J · Smaller comparisons and individual cases | 19 | 11 | — |

The case for A1 rests on six plausible examples among seven and a
specific shared decision. The other 66 cases in A have only six plausible
examples between them. C has as many P2s as the whole of A. Give it
equal attention when selecting repairs.

## Evidence and limits

I compared the symptoms, witness programs, cause notes, proposed changes,
source references and links in the issue files with recent changes and
selected implementation paths. The examples below report the filings at
their recorded revisions. Reproduce them on one new baseline before relying
on them. The groupings are hypotheses about where an investigation will
pay off. No group count estimates how many defects a single change fixes.

- Of 496 issue files, 182 appear in the agents' pool (14 P2 and 168 P3,
  including six investigations). No release items. All 182 were opened on
  December 25 or 26 by agents. All 14 P2s and 42 P3s have plausible witnesses.
  The other 126 are crafted. This sample tells us where agents have looked
  recently. It cannot estimate how often users encounter a problem.
- Of 287 P4 files, 286 are omitted by the backlog filter and CE-4946 is
  awaiting design. The remaining 27 non-P4 files outside the pool comprise
  15 awaiting decisions, two awaiting design, eight other review requests,
  one in progress and one fixed awaiting verification. CE-4963 counts once
  under decisions. The five Tycho records are outside the pool.
- In the last 100 first-parent commits through `208da385c` (starting at
  `cf82978f4`), 89 commits deleted 90 issue files and the history added
  181. Of the 182 pool items, 133 cite one of 66 of those deleted IDs in
  `source-ref`, including 11 of the 14 P2s. Discovery during a fix or its
  review does not establish that the fix introduced the bug. For example,
  CE-5221 reports the same failure in 0.233.0. Don't use the addition to
  deletion ratio as a regression rate or an incentive to file fewer issues.
- In that window, 23 commits modified `function-utils.ts`, 19
  `boxed-function.ts`, 15 `quotation.ts` and 13 `library/calculus.ts`.
  These counts overlap. A shared file signals potential contention. A
  shared function and a pair of examples differing in just one respect
  give stronger evidence.
- 93 pool files have a Related section. Counting each pair once in either
  direction gives 42 links within the pool, touching just 52 issues. Eleven
  links cross areas. For example, CE-5251 is filed under shadowing and
  CE-5221 under symbolic. Grouping by links alone misses most of the pool,
  and grouping by area separates two callers of the same test.

To repeat the census, use the [issue script](../../scripts/issues.mjs)
at the snapshot, with `backlogSections()` for eligibility. Read
`issues/CE-*.md` from the same tree. Count literal CE numbers in
`source-ref` separately from those under the exact heading `## Related`
up to the next section. For history use
`git log 208da385c --first-parent -100 --name-status --no-renames`.
The appendix assigns one primary question per pool ID so totals can be
checked. A link across rows is useful evidence for a control case.

## How to schedule the work

1. **Keep the current P2 order for repairs.** Pair the pole cases (E1).
   Include CE-5331 in a focused comparison of unreadable and empty lists
   (C1). Use CE-5363 to test the limits of per-element calculus (D1).
   Recheck owners before dispatch. At the initial live check CE-4873,
   CE-4869 and CE-5069 were already being worked on. Their newly filed
   neighbors CE-5365, CE-5371 and CE-5367 fit C1, F and D2 respectively.
   Those three additions are outside the frozen counts.
2. **Run A1 as the first design investigation.** Use A2 as a check on
   the proposed boundary. Leave A3 and A4 out of the implementation scope.
   A3 has 28 crafted witnesses and no plausible one. Its size alone would
   give a misleading reason to start there.
3. **Run F in a separate Epsil session when its area is free.** It is
   a useful independent comparison with A1. Ten plausible examples test
   the same visible choice. Check the result of CE-4869 before starting.
4. **Then investigate B and C together at their intersection**, starting
   with CE-5195 and CE-5205. Follow with D if the paired examples still
   require multiple places to decide the same shape. Schedule by the
   shared-box areas and current owners. A, B, C and D all reach evaluation
   or library code and would contend if implemented in parallel.

For the regular runner, the strongest independent candidates once eligible
in queue order are CE-4887 (temperature conversion in `quantity-arithmetic.ts`),
CE-4859 (zero coefficients in `polynomials.ts`) and CE-5057 (printing a
shadowed function in the CLI). They have bounded witnesses and no obvious
dependency on the design choices below. CE-4867 is a useful diagnostic
investigation if Epsil and validation are free. The other J entries can
retain individual ownership but overlap more of the hot files. In particular
CE-5027 and CE-5161 both reach `function-utils.ts`. Stop and regroup if
a proposed local repair starts changing a shared rule.

Use the [existing selection rules](../ISSUE_TRACKING.md) and the
[runner's area checks](../COMPUTE-ENGINE-BOX-SPECIFICS.md). The runner
infers areas from paths and does not coordinate a design investigation.
Before launching a batch, compare its actual IDs with the selected family.
Avoid concurrent edits within a family. A design investigation can read
all its examples without starting or closing them. Keep fixes separate
when their causes differ. Only combine repairs once the same cause and
fix are established or a broader change is approved.

## Brief 1. Which names survive a call? (A)

Read [the arguments of a call](../SCOPING-MODEL.md#the-arguments-of-a-call)
and [operand evaluation](../OPERAND-EVALUATION-MODEL.md) first. Preserve
the distinction between an unvalued name in a caller's formula, a local
binding, a calculus variable, and a name held as data. A formula `x^2`
passed as `p` gives `4x` in `D(2p,x)` and `x^2 + 3` in `(x => p+x)(3)`.
When the caller has already assigned 5 to x, the ordinary argument is 25.

**Why start here.** Eighteen pool files mention `snapshotRunVariables`,
seven with plausible witnesses. CE-4697 (`a6825985f`) addressed a stored
conditional. CE-5249, CE-5251 and CE-5253 cite that investigation and
vary the point at which the expression leaves its scope. CE-4797
(`f7310f7b7`) addressed delayed derivatives. CE-5295 and CE-5301 test
whether a variable still binds inside a local function.

| Compare | What the pair isolates |
| --- | --- |
| CE-5251, a returned `If` with and without braces, versus the assignment in CE-4697 | Does the walk still know where the local was written? A caller's `m = 1` can replace the local 7. |
| CE-5221, `D(a*x^2,x)` versus `simplify(D(a*x^2,x))` | The extra wrapper leaves a raw operand. With a delayed guard and argument 7 the latter keeps `a` instead of giving `14x`. |
| CE-5223, polynomial operators versus `Expand` | Does the walk recognize which operands will read a name? |
| CE-5249 and CE-5253, passing the delayed value through another call | Separate where the argument originated from the receiving function's bindings. Compare sync and async. |
| CE-5255 and CE-5259, replacements that contain a calculus expression or a function | Distinguish the replacement's free names from pattern variables and the matched value. Respect the pending CE-5257 decision. |

In [function-utils.ts](../../src/compute-engine/function-utils.ts),
`snapshotRunVariables` already accepts the executing code to distinguish
raw syntax written here from values supplied by the caller.
`readsUnboundNames` consults operator sets, laziness and callback slots.
CE-5221 and CE-5223 both point there. CE-5221 also identifies an early
return in `rewriteQuotedOperand` in
[quotation.ts](../../src/compute-engine/boxed-expression/quotation.ts).
CE-5251 points to a missing scope at `resultOverRunLocals`. Adding names
to one set cannot by itself supply that scope.

**Assignment for a fresh session.** Trace the five comparisons above
from boxing through assignment, argument passing and return. Record the
first step that loses the binding, the operand's role and whether the
expression came from the caller. Compare extending the existing scope
argument and operator sets with using one per-operand rule shared by the
walks. First check what existing operator definitions can express. Avoid
a second registry. Prefer a local repair if there is no duplicated decision
to remove. Do not retain whole activation records without measuring the
lifetime of a long or endless returned list.

Use `Hold`, an ordinary lambda, a loop with the same name, an already
valued argument and a rule pattern as negative controls. Check CE-5185
separately (`D(f,x)` loses the named function interpretation) and CE-5301
(the calculus variable is renamed away from the local function's free x).
If their first differences occur after the names were resolved correctly,
split them off. Return a table of first differences, the smallest repair,
a structural alternative, functions or special cases each would remove,
and unresolved decisions. Do not implement in the investigation.

## Brief 2. What does printing observe? (F)

Six commits in the window changed
`machine-previews.ts` (since [removed](2026-12-26-collection-printing.md)), including
CE-4855, CE-4857, CE-4861, CE-4863 and CE-4865. Five pool items cite
CE-4861 alone. The interpreter can keep a lazy view and print its ends.
The structured machine has an array for both a view and a full list.
`cellsOf` and [listParameters](../../src/epsil/machine-list-parameters.ts)
help predict the distinction. The same contents can have different display
semantics. The reverse error in CE-5353 and CE-5357 rules out solving this
by always shortening long output.

**Assignment.** Run the ten programs through the interpreter and structured
entry. Compare the computed elements separately from the printed text.
For one arithmetic expression change only its source (literal, range,
append, reversed list or conditional), then only its path to print (direct,
variable, reassigned variable or returned function). Check both sides of
the preview threshold and include points and tables. Trace the first loss
of the distinction in the existing view facts, including merged branches.

Compare a correction to those facts with carrying the display choice
through the existing program representation to the print site. Prefer
the former if it covers the matrix without more source-specific tests.
Report changes to emitted code, the cost on paths that do not print and
whether an unresolved case can safely decline under the
[compilation contract](../COMPILATION-MODEL.md). Keep CE-5327 separate.
It throws during matrix multiplication before printing can decide anything.
Use plausible programs for changes to compilation coverage.

## Brief 3. Can two consumers observe different values? (B and C)

The [numeric contract](../../ARCHITECTURE.md#what-n-promises-user-decision-2026-09-30)
allows exact intermediate steps. The [exact operands plan](2026-12-23-exact-operands-under-n.md)
already consolidated checks for safe rereads. The
[shared evaluation plan](2026-12-22-one-evaluation-core.md) already covers
several sync and async steps. Investigate where the information those
mechanisms require first disappears.

| Starting pair | Evidence and proposed comparison |
| --- | --- |
| CE-5195 and CE-5205 | After CE-4177 (`1fb4a28c2`), a minimum and a search through `Take` or a second map can disagree in the last digits. After CE-4437 (`0bbfb7152`), the sum of two stored draws minus the two indexed draws can be nonzero under `N`. Check whether consumers share a source, its computed values and the precision used. |
| CE-5209, CE-5211, CE-5213 and CE-5335 | Move a just-below-integer value from an argument through a local and a map into `Floor` or comparison. Find the first place where the exact source is unavailable. |
| CE-5267, CE-5269, CE-5271, CE-5273 and CE-5287 | All cite CE-4719 (`f60350d84`). Let a later operand write a name read by the first. Record when each operand and each element actually runs. Compare masked and unmasked cases. |
| CE-4873 and CE-5331 | Counting then walking can run a predicate twice. A walk that stops at an undecided predicate can also yield no items without proving emptiness. Compare a rejecting filter, an undecided one and a counter. |
| CE-4889 and CE-5157 | Check what survives when a held name or an asynchronous element outlives the creation of a view. Include an endless input and demand only a prefix. |

**Assignment.** Start with the first row. Trace `assignedExactSource`,
[exactOperandUnderN](../../src/compute-engine/boxed-expression/exact-operand.ts),
[recordOperands](../../src/compute-engine/boxed-expression/operand-record.ts),
`_broadcastStep`, `heldEagerSources` and
[lazyMapNumericApproximation](../../src/compute-engine/collection-utils.ts).
Record exact input, numeric value, order of effects, draw count and whether
a walk completed. Compare direct use, a stored value and two independent
calls under exact, numeric, sync and async evaluation where supported.
Use the existing evaluation route agreement tests as controls.

Prefer sharing the observed result of a single evaluation when rereading
is unsafe. Compare that with repairing just the offending consumer. Do
not replay an effect to recover precision, retain a draw across independent
calls, force an endless view or change equality tolerance to reconcile two
computations. Check [randomness](../RANDOMNESS-MODEL.md), the CE-657
closure in [CLOSED.md](../../issues/CLOSED.md) and the board question in
CE-4883 before assuming any wider cache lifetime. If a pure view takes
a different numeric route but the effect count is correct, split precision
from lifetime. A completed walk and an incomplete walk need distinct tests
even if the same buffer is used.

## Brief 4. When is a shape known? (D)

CE-4991 (`ccfcb0e6e`) preserved the variable of an unsolved expression.
Its review produced three different questions. CE-5359 concerns binding,
CE-5361 leaving a bind scope, CE-5363 the shape of a nested operation.
The last example makes a particularly useful check. For
`g(t,b) = D(integrate(t^2*b^2,t),b)` the issue reports a two-by-two
table for `g([1,2],[3,4])`. The two paired calls give `[2,64/3]`.

**Assignment.** Trace the choice of dimensions through
[withParameterLists and nestedListLength](../../src/compute-engine/library/parameter-lists.ts)
and `valueForEachElement` in [calculus.ts](../../src/compute-engine/library/calculus.ts).
Compare a written list in the formula, a list parameter, a list of bounds
and a genuinely list-valued result. Use the [broadcast model](../BROADCAST-MODEL.md)
for unequal lengths. Use CE-5235 and CE-5313 to check whether substituting
into a general result is valid at exceptional parameters, including the
integral of a power at exponent −1. CE-5233 asks the same question of a
solver. For these cases compare evaluating per element with specializing
a general formula only when its conditions hold.

Separately, CE-5321 can turn a cellwise chain-rule product into a matrix
product when a parameter's type leaves its shape open. Compare a known
matrix, a broad type holding that matrix and a stored expression assigned
a matrix later. CE-5069 and CE-5085 test whether simplification also
commits too early. Check the distinction between shape unknown now and
shape known to be scalar. Return the earliest safe point to choose an
operation and a counterexample to choosing earlier. Do not assume that
Jacobian orientation (CE-5291) or a wrong result signature (CE-5089)
requires the same repair.

## Focused comparisons that need no large design up front

- **E1, poles.** CE-4975 (`cddf6455e`) rechecked poles for each bound.
  For CE-5315 compare the direct integral with a function of a symbolic
  upper bound c. Substituting 5 later gives −5/4 where the direct call
  gives positive infinity. Trace `symbolicPoleMayBeInside`. For CE-5317
  multiply the denominator `(y-1)^4` by 2 on [0, 2]. The reported
  answer changes from positive infinity to −1/3. Check factor extraction
  and repeated roots in `poleSites` in
  [interior-pole.ts](../../src/compute-engine/symbolic/interior-pole.ts).
  The second cause is conjectural. Include odd powers, an exterior pole
  and an ordinary finite integral. CE-4881 concerns classification after
  numerical divergence. Escalate to design only if those paths discard
  the same information.
- **E2, implicit variables.** Compare which names are candidates in a
  comprehension and a function. The rules for integral variables and
  bounds have since moved to the [scoping model](../SCOPING-MODEL.md).
  Resolving a variable once does not by itself settle the pole cases.
- **G, simplification.** Four quotient cases cite CE-4571 (`b9f352ae0`).
  Compare the same operands through canonicalization, the arithmetic
  methods and simplification. Vary finite, infinite, missing, error and
  undecided values before discarding an operand. Share a guard only if
  these routes have the same preconditions. CE-5049 adds the separate
  question of when an antiderivative rule applies.
- **H, numeric range and equality.** Compare CE-5197, CE-5199 and CE-5201
  for rounding order. Compare CE-4913 and CE-5281 for intermediate
  overflow. Keep complex equality and assumption bounds separate.
- **I, small comparisons.** Compare the two spread paths (CE-5007 and
  CE-5059), error propagation inside pairs and lists (CE-4849 and CE-4943)
  and derivative handling of calls (CE-5289 and CE-5297). Check CE-5053
  against the draw-count control in C2 and CE-5327 against D2. These
  are individual investigations until their traces agree.

## What the wider file set changes

The pool hides older concentrations. Checks, result types and redeclaration
together account for 69 P4 files. Examples include generic and named type
admission (CE-3987, CE-3991, CE-3993), effects through another name
(CE-3865, CE-4161) and stale callers after redeclaration (CE-3673,
CE-3675, CE-4549). If the board promotes a concrete case, compare the same
program in a fresh engine and after redeclaration, then compare checker and
runtime. The current pool alone gives little reason to schedule a type
system redesign. Other useful historical comparisons are CE-3545 for A,
CE-4839 and CE-4501 for C, CE-4521 and CE-5005 for F and CE-5045 for G.
Keep P4s off the work list unless promoted.

Bring the following dependencies to the board separately. They are
already recorded, so a design session can proceed around them.

- CE-3944 is the P1 decision on an undeclared call in a negative power.
  Compare CE-4084 and CE-4707 before assuming a value is scalar.
- CE-4827 asks for P1 review of a pole hidden behind a call. CE-4561
  reports a possible regression in delayed scope. Check both before
  declaring the related family covered.
- CE-4090, CE-4092, CE-4237, CE-4383, CE-4693 and CE-4963 ask which
  variable or held value an operator should see. CE-5257 asks about
  capture in replacements. Use settled examples for the pilot.
- CE-5087 asks what an unreadable loop source means. CE-4883 asks about
  random results across calls. A repair to a single walk cannot answer
  either policy question. The Tycho document performance and display
  records CE-4226, CE-4470, CE-4662, CE-4792 and CE-4946 keep their
  own dispositions and verification routes.

## How to judge the pilot

Before tracing A1, reserve CE-5223 and CE-5253 as checks on the design.
Trace the other five first. Then predict and verify which of the two
reserved examples the proposed rule covers. Report even a negative result.
For F reserve CE-5353 and the indirect call in CE-5371. Use the interpreter
as the reference for supported compiled programs.

Choose the shared design only if it explains failures on distinct paths,
preserves the negative controls and removes duplicated decisions or
demonstrably prevents another failure that the local repair misses. Give
the board the smallest counterexample, expected code and test changes,
cost to ordinary calls and a reversible first step. If each trace diverges
in its own handler, keep the common tests and return to individual fixes.

For the next 100 first-parent commits, count confirmed recurrences of the
same cause separately from new discoveries in nearby code. Record the
number of fixes revisiting the same decision, the number of special cases
added and removed, and the held-out examples that passed without another
change. Compare like witnesses and report how much searching was done.
A fall in filings alone is inconclusive. Revisit the grouping manually
at the next board review before proposing any runner changes.

## Appendix. Complete pool at the snapshot

Numbers below omit the CE prefix. Columns count all entries, P2s and
plausible witnesses respectively. P2s are a subset of plausible witnesses.
A row is a reading list, never a bulk closure instruction.

| Group and primary question | All | P2 | Plausible | Issue numbers |
| --- | ---: | ---: | ---: | --- |
| A1 · Delayed raw operands and their scope | 7 | 2 | 6 | 5221, 5223, 5249, 5251, 5253, 5255, 5259 |
| A2 · Closing formulas, renaming and timing | 26 | 2 | 2 | 4947, 4949, 4951, 4953, 4955, 4957, 4971, 4973, 4977, 4985, 4987, 4989, 4993, 5107, 5109, 5145, 5185, 5229, 5231, 5237, 5239, 5243, 5245, 5295, 5301, 5359 |
| A3 · Where a formula name comes from and what binds it | 28 | 0 | 0 | 4923, 4925, 4929, 4979, 5063, 5099, 5101, 5103, 5105, 5111, 5113, 5117, 5119, 5121, 5123, 5125, 5127, 5129, 5131, 5133, 5139, 5189, 5191, 5225, 5227, 5241, 5283, 5303 |
| A4 · Passing held and bind arguments | 12 | 0 | 4 | 4935, 4941, 4959, 4961, 4969, 5175, 5177, 5179, 5181, 5183, 5305, 5361 |
| B1 · Exact inputs across values and views | 19 | 1 | 2 | 4897, 4899, 4901, 4905, 4907, 5077, 5163, 5165, 5167, 5169, 5173, 5195, 5209, 5211, 5213, 5219, 5277, 5279, 5335 |
| B2 · Order, effects and rereading operands | 11 | 0 | 0 | 5075, 5261, 5263, 5265, 5267, 5269, 5271, 5273, 5275, 5287, 5337 |
| C1 · What a reader may infer from a collection | 6 | 3 | 6 | 4837, 4873, 4889, 5017, 5147, 5331 |
| C2 · When and how often a view runs | 7 | 1 | 2 | 4877, 5029, 5149, 5151, 5153, 5157, 5205 |
| D1 · Pairing lists and specializing formulas | 9 | 1 | 4 | 4917, 4919, 4927, 4939, 5115, 5233, 5235, 5313, 5363 |
| D2 · Shape information in transformations | 9 | 2 | 6 | 5033, 5061, 5069, 5085, 5089, 5291, 5293, 5321, 5323 |
| E1 · Interior poles and divergence | 3 | 2 | 3 | 4881, 5315, 5317 |
| E2 · Implicit variable selection | 2 | 0 | 0 | 4999, 5001 |
| F · Structured machine list display | 10 | 0 | 10 | 4869, 5325, 5329, 5339, 5341, 5343, 5345, 5351, 5353, 5357 |
| G · Discarding exceptional operands | 7 | 0 | 0 | 5031, 5035, 5037, 5039, 5041, 5047, 5049 |
| H · Rounding, range and equality | 7 | 0 | 0 | 4913, 5079, 5091, 5197, 5199, 5201, 5281 |
| I · Individual cases with useful comparisons | 8 | 0 | 5 | 5007, 5059, 5289, 5297, 4849, 4943, 5327, 5053 |
| J · Individual cases for ordinary triage | 11 | 0 | 6 | 4859, 4867, 4887, 5027, 5055, 5057, 5083, 5155, 5161, 5203, 5347 |
| Total | 182 | 14 | 56 | |

The six pool items marked investigate are CE-5175, CE-5177, CE-5179,
CE-5181, CE-5183 and CE-5281. Keep their cause and fix provisional.

**Live follow-up.** At `ea0527b87` the eager readers in CE-4873 had
landed. CE-5365 describes other consumers of the same filter, including
lazy views. Compare the point of materialization before copying the
eager fix. The concurrent CE-4869 work also reports coverage of CE-5357.
Check the new rendering tests and current issue state before counting
that witness as outstanding. Refresh with `node scripts/issues.mjs backlog`
before taking any item.
