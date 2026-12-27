# Decisions after the backlog experiments

27 December 2026 · Follow-up to the [family inventory](2026-12-26-backlog-architecture-review.md)
and [assumption audit](2026-12-26-assumption-audit.md)

**Keep the existing binding architecture.** Both wider trials changed
what a rule matches. The narrow trial fixes a bare return but fails when
one branch reads both a local and a caller formula.

**For batch workers.** Start with the [current issue and its state](../ISSUE_TRACKING.md#architecture-reviews-and-the-batch-runner).
Use the [inventory](2026-12-26-backlog-architecture-review.md#appendix-complete-pool-at-the-snapshot)
to find a group, then use the comparisons below to choose a control.
The inventory predates the fixes. Newer issues can share a comparison
even when their number is absent. A shared source file alone does not
make two issues depend on the same decision.

For delayed operands see the [separate binding proposals](2026-12-26-binding-and-scoping.md#design-questions-for-the-board).
For a generated chain-rule product see the [late assignment test](2026-12-26-shape-specialization.md#a-derivative-needs-a-cellwise-product).
The proposals describe what the board needs to assess. Only the issue
records determine which work is eligible.

The inventory names 182 cases at `208da385c`. At `0886908b6`, 163 of
those files remained. Of the 19 removed, ten were the earlier display
change and two were independent fixes already on main. Seven came from
the repairs below. Additional audit cases sit outside that inventory.
A file count measures neither severity nor coverage. The current
[issue records](../../issues/) own the queue. These results are a
sample of each group, with no inference that its other members are fixed.

Across the eight repair commits from `9300c6021` through `95ae0d1e0`,
production TypeScript gained 315 lines and lost 115. Ten test files
gained 489 lines and lost 23. No snapshot files changed. Eleven issue
records were removed for fixes and one for a board decision. The
earlier console simplification is outside these counts.

The combined run also exposed a difference between a sample and a
callback that writes to the surrounding scope. The follow-up preserves
numeric compilation checks on callbacks whose writes prevent storage.
For a shared sample, the compiler may see only the rounding operation.
With an explicit numeric callback, 200 failed real powers still use
exactly 200 draws. With the original unmarked callback the numeric
and exact readers agree in both orders with compilation on or off.
Commit `36c898ee3` updates the older assertions for paired integrals,
unresolved loops and a reciprocal of an undeclared LaTeX head.

## Names and evaluation order

The [binding comparison](2026-12-26-binding-and-scoping.md) records the
two prototypes against `662bd4823`, counterexamples, costs and controls.
The [notebook comparison](2026-12-26-notebook-redeclaration.md) covers
redeclared functions. Reproduce the cell tests by calling `executeEpsil`
once per cell on the same engine. Use fresh engines between examples.

| Group | Paired result | Local repair, structural alternative and simpler rule |
| --- | --- | --- |
| A1 · Delayed operands | The two wider trials changed the bare return from x to 7x, the wrapped derivative from 2ax to 14x and the forwarded expression from 9x to 7x. Both lost the match of k in `ReplaceAll(k+y,Rule(k,3))`. | Reject both for production. The narrower return repair still gives 2x instead of 8x in [CE-5251](../../issues/CE-5251.md). Early binding rebuilt twelve nodes in a shared expression and retired no walk. Requiring braces avoids the bare return but still fails on a rule target. Keep the immediate and delayed match as acceptance tests. |
| A2 · Closing formulas | CE-5185 gives 5 for a named function and 0 for the same function passed to `D(f,x)`. CE-5301 gives 2(x+1) until an unused local function is added, then 0. | Triage named application and renaming separately. A shared description of binder positions does not distinguish a named function from its literal. Treating both as literals would also lose the working 5. |
| A3 · Origin of names | CE-5103 gives 6j after selecting a function from a list, versus 12 for the inline lambda at j = 2. | Trace the selected callback separately from the A1 raw operands. A structural solution would carry its origin through selection. Opening every callback as formula syntax would also capture free caller names in stored closures. Keep the written and stored function distinction. |
| A4 · Held arguments | CE-5177 gives 2kt through a held derivative wrapper versus kt directly. CE-5181 gives [5t,5t] through the wrapper versus [2t,4t] directly in a comprehension. | Separate a local formula from the loop binding. Test an explicit record of the argument's caller and the operator variable before extending substitution. Evaluating all arguments up front breaks the purpose of hold and would use the outer 5 in the second example. |
| B1 · Numeric requests | Exact and numeric Max agree at 1 directly. Through Take or an identity Map, numeric Max was 0. Both now give 1. | `9300c6021` carries requested floats through pure views. A single exact source for all requests would preserve the mismatch. Changing Equal to use a tolerance would change comparisons everywhere. CE-5209 and CE-5211 still need separate work on exact inputs to Floor, where [25] replaces [24]. |
| B2 · Order and effects | CE-5267 reads a later assignment in a lazy map, giving [13,14] instead of [10,11]. In CE-5269 a later write changes whether Floor sees the exact input, giving [25] instead of [24]. | Preserve the pre-write value in the first case and its exact source in the second. A shared operand record is worth trying only if it preserves both without rerunning a write. Eagerly consuming every earlier operand loses finite-prefix access to endless lists. Keep these separate from numeric view propagation. |

**Audit 2 and 3.** Calling f, its caller g, a saved h and a saved list
before and after replacing f gave `[2,2,2,[2,3,4]]` and
`[101,101,2,[2,3,4]]`. Keep ordinary calls live and saved values stable.
Local refresh fixes can be compared with shared invalidation of type,
effect and value. Pinning all references would change g to 2 and require
replaying cells with effects. CE-4809 remains with the board.

Use separate boundaries for the two approved changes. In `8507a7d9f`
a user replacement substitutes without capturing the match. Renaming
the callback t to s now leaves both answers at [t+1]. A structural
rule can still give [2], and a wildcard supplying the variable of a
derivative still gives 2t. In `0886908b6`, EvaluateAt tries implicit
variables only after unknowns run out. With n = 7 the next cell gives
10 for n²+1 at 3, formerly 50. With c = 5, c+1 at 3 now gives 4.
An explicit constant function still gives 6. Requiring explicit
functions everywhere would remove inference and lose the shorthand.

## Lists, shapes and integrals

The [reader comparisons](2026-12-26-lazy-list-evaluation.md) cover audit
1, 5 and 7. The [shape experiments](2026-12-26-shape-specialization.md)
cover 4, 6 and 8. The examples separate the obligation to preserve an
element from the decision to compute it.

| Group | Paired result | Disposition and cost |
| --- | --- | --- |
| C1 · Collection evidence | In CE-5331 saving a filtered row before n is set leaves [] after n becomes 2. Evaluating the original gives [1,2]. CE-5017 changes a missing list to NaN after Max. CE-5147 changes two absent positions to one absent list after Reverse. | [Board decision requested](../../issues/CE-5331.md). Keep the pure filter pending when its walk is incomplete. A common walk result could separate rejection, missing cells and an absent list. Dropping all undecided cells is cheaper but loses later matches. Replaying effectful predicates can duplicate writes. Keep these cases distinct. |
| C2 · Repeated reads | A sum minus its two cells now gives zero, with two draws in either order. Two independent maps draw four times. CE-4873 separately verified three predicate calls for three inputs. | `9300c6021` rounds elements of the original impure map and stops fusion across that reader. The price is exact work before rounding. A cache for the whole evaluation could merge independent samples. Drawing on every read would break the sum. The separate sort fix is `ea0527b87`. |
| D1 · Pairing and specialization | The derivative of the indefinite integral at paired lists now gives [2,64/3] instead of four cells. Unsimplified integrals keep their own points. In CE-5313 the exponent −1 still gives NaN instead of ln(2). | `d7980922b` shares the position of nested calculus variables and checks lengths. A universal loop over arguments would change whole reads such as p[1]. Making all pairing explicit would lose the existing paired bounds rule. Treat validity of a general antiderivative at −1 separately from indexing. |
| D2 · Transformations | `829d824e4` keeps a possible list product and gives [35,6] after substitution. For CE-5321 an explicitly declared matrix gives first row [0.5403,−0.8323]. A stored derivative with W declared any gives [−0.7081,−1.0001] after assignment. | Board recommendation below. Skip unsafe simplifications such as CE-5085 individually. A guard that can refuse a rewrite cannot choose which product to generate. Keep Jacobian orientation and Limit result typing independent. |
| E1 · Poles | A symbolic upper bound now keeps the integral pending. Substituting 5 into the saved case agrees with a direct call at 5. A scaled fourth-order pole inside gives positive infinity, outside gives 7/48. The odd pole gives NaN. | `28dc56798` uses the evaluated bound's free names and inspects factors before polynomial expansion. A shared proof of validity would need endpoint and cancellation rules too. Refusing every symbolic or factored integral would also lose valid answers outside the interval. Keep the two checks local. |
| E2 · Implicit variables | CE-4999 gives [27,27] through a constant alias versus [13.5,27] directly. CE-5001 gives 40.5 through a local versus 54 directly. | Keep individual alias tests. A shared representation needs both the formula's origin and the inner binder. Substituting all locals broke the nested Limit control in CE-5001, giving 27 instead of 3. Requiring an explicit variable removes inference but breaks valid direct calls. The EvaluateAt fallback cannot settle scope here. |
| F · Printing | The same long list from an eager value and a view now shows the first 100 entries. A short list prints in full. | The [approved console rule](2026-12-26-collection-printing.md) in `f00081c3e` removed 3,055 net production lines. Repairing each producer or sharing a preview planner would retain construction history. Consumers needing all entries must use data export. |

**Decision for the board on generated products.** Keep written matrix
multiplication. Preserve cellwise intent for chain-rule factors until
rank is known. Reading the current value alone cannot fix a derivative
stored before assignment. Prefer comparing an internal representation
with a deferred derivative before extending the public HadamardProduct
operator to scalars and ragged lists. Requiring a matrix declaration
works for known inputs but would change the validity of ordinary untyped
calls. No such restriction was introduced. CE-5321 needs a design
that covers the stored derivative.

**The approved loop decision** in `95ae0d1e0` distinguishes a completed empty walk from
an unresolved domain. In CE-5087 the interpreter used to report zero
iterations in both cases. It now reports `unresolved-loop-domain` on
failure. Measuring each pull avoids mistaking an incomplete read in the
body for the state of the source. A preflight walk can repeat effects
and never finish for an endless input. A warning alone would let a
function use an incorrect count. An explicit Missing still runs no
iterations. This diagnostic cannot recover the missing binding in CE-4935.

## Algebra and independent cases

| Group | Paired result | Disposition and cost |
| --- | --- | --- |
| G · Exceptional operands | Before the change both tan(π/2) and x times Missing gave zero over infinity. They now give NaN and Missing respectively. A list keeps both missing positions. Exact and numeric tan(1) over infinity still give zero. | `b209dc350` checks the numerator before discarding it. Share the existing possible-pole predicate with multiplication by zero. A universal finite assumption gives wrong answers. Always holding the quotient would lose the finite control. Denominator products such as CE-5039 need a separate proof. |
| H · Precision | In machine precision CE-5197 differs in the last digit of 0.7/√2. In CE-5199 multiplying √2 by [√3,0.5] can round the factors or the product. Exact equality with the numeric route is false in each. | Triage scalar division and broadcast input precision separately. A shared rounding point is useful only if it also preserves jumps such as Floor in B1. A tolerance in Equal would identify distinct nearby values. Keep exact comparison. |
| I · Related symptoms | CE-5007 gives 28824005 through Apply and 280 through implicit multiplication for the same two spread values. CE-5059 expands a direct spread to ab+a but retains a Spread inside Sequence. | Resolve callee dispatch separately from splicing a value operand. A shared operand-role check could help the latter. Splicing every Sequence would also flatten intentional structure in Delimiter and Function. |
| J · Independent cases | In CE-4859 a leading coefficient sin²(1)+cos²(1)−1 leaves degree 2. Simplifying first gives 1. In CE-4887 doubling 35.25 °F before or after conversion to kelvin disagrees in the last digits. Starting in kelvin agrees. | Separate polynomial zero testing from affine unit conversion. No common computation is discarded. A universal simplification pass adds work to every coefficient and cannot recover a rounded conversion. A tolerance changes equality without proving a symbolic coefficient zero. |

**Audit 8.** Implemented the chosen scalar reciprocal of an undeclared
call in `5f96b11e1`. The derivative times the reciprocal now agrees
with the quotient. The wider change to matrix eligibility lost the
zero in `w*a(t)^(-2) - w/a(t)^2`. Keep the power and ordering checks
outside the reciprocal case. A host supplying a matrix later must
declare the possible matrix result before boxing to retain the inverse.
CE-4084 was closed under this decision.

**Audit 9.** For JavaScript, `u+1` with u declared list of reals compiled
and gave [2,3] for [1,2]. A real declaration gave 4 for 3. The union of
those types declined with fallback disabled and gave [2,3] via fallback.
Keep the local decline. Sharing shape proofs could help known calls.
Forcing monomorphic input everywhere would lose specializations such as
the sum of [2,3,4] in the audit. No target code or caveat changed.

**Audit 10.** In CE-4065 the untyped parameter in `a (2+1)` is read as
a call and fails at 4. Explicit multiplication gives 12. In CE-4081 a
negative coefficient before a named sigma call fails while a coefficient
of 2 gives 8. Keep individual parser diagnostics separate from a shared
decision about callable heads. Always requiring a multiplication sign
would also reject familiar scalar x(x+1). No syntax change proposed.

## Evidence and limits

Used the issue programs with the TypeScript source, fresh ComputeEngine
instances and Epsil calls. For held results compare evaluation before
and after assigning the missing name. For numeric requests compare
`evaluate()` and `N()` on the same expression, including callback counts.
For JS compilation inspect the success flag as well as the returned
value. The linked studies record their own revisions. Checks on the
shared checkout are working-tree observations. These comparisons leave
the other issue records and their priorities intact.
