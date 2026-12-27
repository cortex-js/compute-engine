# Which behaviors justify their implementation cost?

The [follow-up decisions](2026-12-27-family-dispositions.md) cover
the ten questions below and the observed costs of the trials.

Decision brief for the Bug Review Board · 26 December 2026 · `2a695519c`

**After the printing pilot, investigate one evaluation of a lazy collection
and the effect of redeclaring a function across notebook cells.** One needs
a stronger implementation of an existing guarantee. The other has a credible
alternative user contract. Both can be tested on short programs with
different observable answers.

Keep ordinary repairs moving, especially divergent integrals CE-5315 and
CE-5317. Neither requires a policy vote to rule out a wrong finite answer.
This audit proposes comparisons only. The [decision records](../../issues/)
and current contracts stand.

## Order of investigation

Benefit estimates the likely reduction in recurring work and risk to users.
Confidence concerns the case for spending time on the comparison. It does
not predict how much code a rewrite will remove. Rank balances both with
migration risk. Costs below are inferred unless a measurement is cited.

| Rank | Question | Benefit | Confidence | First choice |
| --- | --- | --- | --- | --- |
| 1 | Can a list be consumed twice with different answers? | High | High | Share the result of one evaluation across consumers |
| 2 | Should an old cell's function see a new declaration? | High | High | Compare fixed bindings with live references |
| 3 | How far must implicit binding extend into a formula? | High | High | Preserve ordinary formulas, test explicit binders at ambiguous calls |
| 4 | When may an integral be replaced by a formula? | High | High | Check the domain before accepting the formula |
| 5 | When may a rounded value replace an exact operand? | High | High | Keep the answer at jumps, share the original operand |
| 6 | Should a rectangular list select matrix algebra? | High | Medium | Keep written products, distinguish generated products |
| 7 | Can a condition move outside a list? | Medium | High | Preserve the position of absence |
| 8 | What algebra should boxing do automatically? | Medium | Medium | Limit assumptions about unknown ranks |
| 9 | How much should compilation infer for a host? | Medium | Medium | Keep the present numerical caveats and require evidence before narrowing coverage |
| 10 | Should parentheses imply a call in ambiguous LaTeX? | Medium | Medium | Compare clearer diagnostics with stricter syntax |

[Printing](2026-12-26-collection-printing.md) is the separate pilot.
Ranks 2, 4 and 10 emerged from looking
outside the proposed subject list. The largest files did not determine
these choices. For instance, the 14 records with `area: redeclaration` include ten
plausible programs and span stale types, effects and values.

## Evidence and limits

I compared first-parent history across three intervals, counted the issue
records and read selected programs, fixes, models and source paths. This is
a historical audit. Outputs attributed to issues are the original
observations, which may predate fixes. Outputs attributed to models are
requirements. Examples under changed rules are predictions. Reproduce each
pair on the same revision before deciding a change.

| Path under `src/compute-engine/` unless marked | July 19 | Nov 15 | Dec 21 | Dec 26 | Commits touching path in last 500 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `function-utils.ts` | 1,241 | 9,627 | 14,291 | 19,025 | 68 |
| `boxed-expression/boxed-function.ts` | 2,744 | 25,300 | 30,538 | 33,087 | 66 |
| `library/calculus.ts` | 1,397 | 10,472 | 13,726 | 17,589 | 57 |
| `boxed-expression/quotation.ts` | 0 | 0 | 1,261 | 4,613 | 37 |
| `library/collections.ts` | 5,988 | 28,185 | 36,526 | 37,856 | 34 |
| `../epsil/machine-previews.ts` | 0 | 0 | 0 | 3,105 | 23 |
| `compilation/ir/lower.ts` | 0 | 2,242 | 14,972 | 15,353 | 14 |
| `../epsil/static-diagnostics.ts` | 0 | 4,722 | 8,070 | 8,550 | 14 |
| `engine-declarations.ts` | 957 | 6,055 | 6,350 | 6,435 | 9 |
| `compilation/javascript-target.ts` | 3,857 | 18,822 | 0 | 0 | 0 |

Reproduce with `git log 2a695519c --first-parent -6000 --no-renames --numstat`.
Count each path once per commit, including adds and deletes. Count newline
bytes in each blob at `c8773f42a`, `e0ddc3676`, `e39c2a5f8`, `2a695519c`
(6,000, 3,000, 500 and zero first parents back). Zero includes absent paths.
The leading files changed frequently even before this week. Across the
oldest 3,000 commits, `boxed-function.ts` changed 416 times and
`javascript-target.ts` 410. Across the next 2,500, `ir/lower.ts` changed
320 times. File moves, new features, comments and the compiler replacement
all count. These figures identify places to look. **No row estimates
deletable lines or bugs caused by one contract.**

As a scale check, recursive `git ls-tree` counts of `src/**/*.ts` including
top-level files grew from 319 to 940 and `test/**/*.test.ts` from 311 to
2,935 across those endpoints. I read the front matter of all 498
`issues/CE-<number>.md` blobs at the snapshot, dropping inline comments.
466 have state `open`. Across all states, 207 witnesses are plausible,
three corpus, 283 crafted and five lack that field. Of 81 collections
records, 44 are plausible. Of 143 symbolic records, 45 are plausible.
This covers all priorities including 287 P4s. Counts reflect search effort,
not incidence. I searched the 258 lines starting with `- CE-` in
[CLOSED.md](../../issues/CLOSED.md) and checked the dispositions below.
Some record fixes, others deliberate limitations. Ordinary fixed files
usually disappear, which is why the history matters.

## 1. One evaluation, one set of elements

The [randomness ruling of July 25](../RANDOMNESS-MODEL.md) puts draws
at materialization, in the frame active then. A finite effectful view can
be listed at assignment or a call. A fresh invocation must get fresh draws.
CE-3579 in the closed ledger fixed a random filter by reusing its walk.
CE-5205 reports that for a two-element random map `L`,
`Sum(L) - (At(L,1) + At(L,2))` gives zero under evaluation but different
samples under `.N()`. CE-4883 goes the other way, reusing a local random
list across calls. CE-5331 shows why an unreadable filter needs its own
state. A filter on `x <= n` inside a pair must still yield `[1,2]` after
`n = 2`, even if read before `n` had a value.

- **Local** — Repair each consumer's use of the memo and its handling of
  incomplete walks. Retain the regressions even if consumers later share code.
- **Structural** — Extend the [one evaluation work](2026-12-22-one-evaluation-core.md)
  to compare which reads share a listing, which retry an incomplete walk
  and which start a fresh call. Trace `newListingMemo` in
  [collection-utils.ts](../../src/compute-engine/collection-utils.ts) and
  `listedAssignedValue` in [core.ts](../../src/compute-engine/library/core.ts).
  Shared state can remove per-consumer guesses. Retaining whole results
  across calls would break freshness and increase memory.
- **Simpler rule** — Construct every known finite effectful map eagerly.
  Then `ListFrom(WithRandomSeed(1, Map(x => Random(), Range(1,3))))`
  would replay the seeded draws. Today that view escapes and draws outside
  the frame. Eagerness removes some order checks but makes reading one
  element pay for all draws, including side effects users never requested.
  Unknown lengths and infinite inputs still require lazy evaluation.

**Keep draw timing for now.** Compare the two consumers in both orders,
then repeat in another activation and under sync and async evaluation.
Count callback invocations and peak retained elements. Test a rejected
predicate separately from an undecided one. Even after a print change,
the compiler's [effect checks](../../src/epsil/machine-view-effects.ts)
still protect order and evaluation count.

## 2. Live redeclaration across cells

The [scoping model](../SCOPING-MODEL.md#callable-resolution) draws a
distinction that a notebook user can observe. Define `f(x) = x + 1`,
`g() = f(1)` and store `let h = f`. A later cell's
`let f = (x) => x + 100` makes `g()` give 101 while `h(1)` remains 2.
The initializer of `let f = g()` instead reads the preceding definition.
The apparent benefit is interactive editing without rerunning dependent
cells. The cost reaches beyond dispatch. See fixes `8a7195f2d` (stored
function), `bc1556e57` (defaults), `38fd0be70` (stored list) and
`1b7ef2417` (indexing readers). CE-3661 reports stale type information,
CE-4549 stale purity when a callee starts drawing, and CE-4809 an ignored
redeclaration.

- **Local** — Correct the missed refresh paths individually.
- **Structural** — Use one dependency update for the callee, result type,
  defaults and effects. Compare the affected callers with a clean replay.
  Keep the distinction between a saved function value and a direct call.
- **Simpler rule** — Bind earlier programs to the declaration they saw.
  Then `[g(), h(1), f(1)]` becomes `[2, 2, 101]` instead of `[101, 2, 101]`.
  This could remove special cases in `currentDefinition` and the refresh
  of inferred locals after replacement. Assignment to the same binding
  still needs invalidation. Old closures may retain more definitions.
  A notebook wanting live behavior would have to rerun dependents, which
  can repeat effects. A host changing a definition via its API is a separate
  contract.

**Investigate before adding more refresh paths.** Compare both choices
on those three issues, saved callbacks, recursive calls and a dependent
cell that prints. Count invalidations, retained definitions and repeated
effects. Keep live references if normal editing would require replaying
effects without consent.

## 3. Formula parameters and implicit variables

The [call rules](../SCOPING-MODEL.md#the-arguments-of-a-call) deliberately
make `g(p) = D(2p,x)` give `4x` at `x^2`, while `(x => p+x)(3)` gives
`x^2+3`. With `x=5` before the call the derivative is zero. A policy
that treats every argument as an opaque constant would lose the first
answer. It would also miss the failure in CE-5251, where a returned
conditional loses the local 7 in `Simplify(m*x)`. Compare CE-5221 with
the earlier stored conditional and derivative repairs `a6825985f` and
`f7310f7b7`.

- **Local** — Correct the wrappers that hide operand roles from
  `snapshotRunVariables`. Check a binding occurrence and a use separately.
- **Structural** — Use [operand roles](../OPERAND-EVALUATION-MODEL.md)
  and the scope of the original occurrence for capture and rebuilding.
  Trace a local, a caller formula and a held name through the same wrapper.
  Avoid another walk per wrapper or per derivative order.
- **Simpler rule** — Require an explicit function at ambiguous substitutions.
  With `let e = n^2+1`, CE-4092 reports `evaluateAt(e+1,3)` giving 4 or
  leaving `n^2+2` depending on the cell. Under this alternative it would
  ask for a binder. Writing `evaluateAt(n => n^2+2,3)` specifies 11.
  Fewer name guesses cost shorthand and migration. They do nothing for
  lost locals under fully explicit binders.

**Keep the formula rules.** Compare the narrower syntax change at CE-4092
with resolving the held formula once. Respect the December 26 choice on
CE-4090 to give 10 for `evaluateAt(n^2+1,3)` across cells. That case and
the December 16 pipe decision in closed CE-3371 are controls against
silently changing established shorthand.

## 4. When an integral may become a formula

Commits `da9d52e1e`, `0dd47ef9f`, `55cdb3915`, `73e01e4e1` and
`cddf6455e` extend pole checks to constants, indexed values, stored
formulas and individual bounds. The [pole checks](../../src/compute-engine/symbolic/interior-pole.ts)
occupy 2,296 lines. Detecting divergence is essential. The discretionary
part is how often the engine tries to produce a closed form while the
interval remains uncertain.

CE-5315 reports that `f(b) = Integrate(1/(x-1)^2, Limits(x,0,b))`
at symbolic `c` gives a formula that later yields −5/4 at 5, whereas
`f(5)` diverges to positive infinity. The existing direct integral waits.
CE-5317 has fully numeric bounds and a hidden fourth-order pole.

**Repair the numeric case independently.** Locally extend factor inspection
and fix the call boundary. Structurally share one check of the specialized
integrand and bounds before accepting an antiderivative. A simpler policy
would wait on *every* unknown bound, also withholding `b^2/2` for the
integral of `x` from 0 to real `b`. That would reduce symbolic case analysis
but hurt parameterized graphs (compare Tycho CE-4792). Prefer waiting only
when a possible pole has unresolved location. Test direct and wrapped forms
on both sides of 1. Measure lost closed forms alongside incorrect answers.

## 5. Exact operands in a numerical result

Under the [September 30 decision](../../ARCHITECTURE.md#what-n-promises-user-decision-2026-09-30),
`Floor((25!−1)/24!).N()` must give 24. Rounding the quotient first at 21
digits gives 25. Commits `f1959eacd`, `bb5df5ea0`, `d229b768a` and
`edde604aa` address recursion and writes between operand reads. CE-5195
reports that testing the minimum through `Take` under `.N()` gives 0
instead of 1.

Local fixes propagate exactness through individual operators. Prefer
testing the [shared exact operand reader](2026-12-23-exact-operands-under-n.md)
against the listing from rank 1, including a later assignment. An
always-rounded evaluator would avoid exact retries but change discrete
answers. Always evaluating exactly first also has a cost. The architecture
guide records 80 ms versus 5 ms on a sum of 1,000 reciprocal squares,
a historical observation without a comparable load here. Keep the current
contract. Count rereads and verify the result and effects before optimizing.

## 6. Broadcasting and matrix algebra

The [October 22 decision](../BROADCAST-MODEL.md#multiply-of-matrices-decision-2026-10-22)
lets rectangular numeric lists select matrix products. Two copies of
`[[1,2],[3,4]]` multiply to `[[7,10],[15,22]]`. If plain lists always
paired entries, the result would be `[[1,4],[9,16]]`, and users would
write `MatrixMultiply` for the former. That removes some checks of row
lengths and unknown cells when selecting an operation. It also silently
changes valid answers in existing programs. Explicit matrix operations
still need dimension checks.

Commits `d18179cb9` and `95316ac89` protected written products through
simplification. In CE-5321 the product *introduced* by differentiating
`sin(t*W)` should pair corresponding cells of `W` and `cos(t*W)`. Locally
correct that derivative rule. Prefer a structural comparison that preserves
the scalar operation through differentiation and uses an explicit
elementwise product where justified. Test a written matrix product alongside
it and include CE-5363, whose two lists require paired integration points.
Do not count CE-5363 as solved by changing multiplication alone.

## 7. Missing list or list with missing entries?

The [November 2 error model](../ERROR-MODEL.md) distinguishes a selection
with no result from undefined arithmetic in a numeric cell. CE-5017
reports `Max(L)` for `L = If(x>0,[1,2])` becoming `NaN` instead of
`Missing` after a delayed negative value of `x`. CE-5147 has the opposite
direction. Reversing `[If(1<c,c),If(1<c,2)]` at `c=0` should retain two
positions, `[NaN,NaN]`. Moving the guard outside gives `Missing`.

Locally block the invalid movement in each operator. Prefer preserving
whether the guard belongs to the collection or a cell through the shared
rewrite, then compare early and late substitution. The simpler alternative
of always lifting equal guards would erase two positions and change
length and indexing. Keep positional behavior. Measure whether dropping
the optimization entirely in this case avoids per-operator exceptions
without duplicating evaluation of an effectful guard.

## 8. Automatic algebra before the rank is known

For an undeclared `a(t)`, should `w*a(t)^(-1) - w/a(t)` simplify to zero?
Yes for a nonzero scalar. For a matrix the inverse and entrywise division
are different. CE-3944 records the December 26 choice to assume a number
in a negative integer power of an undeclared function call. Its trial of
the more conservative alternative lost an integral and logarithm and
square-root simplifications. These are real compatibility costs.

Implementing that choice locally changes the matrix eligibility test.
A structural alternative would give canonical powers, products and
simplification the same rank evidence. A stricter language could leave
every such expression alone until a scalar declaration or explicit request
for scalar algebra. It would reduce speculative rewrites at the cost of
the examples above. Keep the approved rule and compare CE-4084 and CE-4076
before generalizing it. Retain explicit matrix and noncommutative controls.

## 9. Compiled numerical behavior and input declarations

The [compilation model](../COMPILATION-MODEL.md#shapes-are-settled-at-compile-time)
already permits a host input of unresolved shape to decline. A parameter
inside a JavaScript expression can instead take its shape from a call.
For example, applying `v: real | list<real>` to a known list `[2,3,4]`
and evaluating `If(v is real, v, Sum(v))` compiles to give 9 (R4).
A monomorphic-only rule would decline and require a separate list
signature. That removes some specialization but loses acceleration.
Closed CE-1180 documents ten Tycho records in five documents that once
lost direct GLSL compilation when list calls declined.

Keep the local fallback for unresolved inputs. Prefer sharing a proof of
the argument shape across lowering and target selection before reducing
supported signatures. Measure emitted checks and lost coverage separately
per target. Do not add runtime tests to cheap arithmetic. The December 17
decisions on closed CE-3252 and CE-3254 already permit rounding to change
an exact zero test and its consequences. For instance the Runge–Kutta
weights `[1/6,1/3,1/3,1/6]` sum to one exactly but the compiled equality
test can fail. General permission for wrong finite answers would sacrifice
far more than this specific concession. No further relaxation is justified.

## 10. LaTeX that depends on the current definition

The [September 18 and November 5 decisions](../../ARCHITECTURE.md#latex-syntax)
let `k(2)` be a call for a free name and multiplication after numerical
declaration. Commit `6e68f56c3` covers an untyped parameter. CE-4065
reports `function h(a) { $a (2+1)$ }` failing at `h(4)`, while an explicit
product gives 12. Compare the function-valued head in CE-4081. The
separate Beta/byte collision in closed CE-2954 was addressed by a dictionary
entry. Counting all three as one parser failure would be misleading.

Repair the missed context locally or share one resolution of the head
between LaTeX islands and standalone parsing. A stricter rule would always
read `a(2+1)` as a call and require `a \cdot (2+1)` for multiplication.
It removes context checks but would also reject familiar `x(x+1)` for a
number. Preserve the convention. First compare a diagnostic suggesting
explicit multiplication against changes in round trips and notebook cells.

## Decision and stopping rule

Approve the first two comparisons independently. Run the same examples
before and after a change of path, such as returning a value or moving a
declaration into the next cell. Record the observable answer, effects,
checks removed and new compatibility costs. A successful comparison may
reaffirm the contract. Stop expanding a proposal when it cannot remove
duplicated decisions or prevent a demonstrated failure at acceptable cost.
Use existing issue decisions for individual cases. No priority, disposition
or roadmap entry changes here.
