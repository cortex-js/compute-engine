# Six decision families for Epsil and graphs

## Completion checklist

Started 28 December 2026. The [language rules](../../ARCHITECTURE.md#language-rules)
and the linked models define current behavior. Use the
[completion criteria](#completion-criteria) before checking off a family.
A passing example alone does not close an issue. Follow the
[issue workflow](../ISSUE_TRACKING.md#architecture-reviews-and-the-batch-runner).

- [ ] **1. Binding and delay.** [Keep the origin of each read](../SCOPING-MODEL.md#a-delayed-result-can-contain-names-from-two-calls).
  The [paired tests](../../test/epsil/semantics-names.test.ts) cover early and
  late decisions, forwarding and return, held arguments and replacement bodies (CE-5221, CE-5223, CE-5249, CE-5251, CE-5253,
  CE-5255). The later assignment in CE-4949 remains open.
- [ ] **2. Formulas.** [Function and formula forms](../SCOPING-MODEL.md#operators-that-expect-a-function)
  landed. Function arguments became explicit in `f7b4ccbb6`. CE-4237,
  CE-4693, CE-4089 and CE-5445 are recorded in [CLOSED](../../issues/CLOSED.md).
  [Points](../../test/compute-engine/binding/evaluation-at-points.test.ts)
  require a function (CE-4092). A formula under a LaTeX bar names its
  variable. Constant-name limits and [symbolic negation](../../test/compute-engine/boxing/negated-product.test.ts)
  (CE-4126) have controls. On 29 December the user chose to apply a
  function to the named variables. Rejecting the pair also rejected ordinary
  integrals when their canonical function and bounds were read back.
  Distinguishing wrappers on every rebuild would preserve a diagnostic at
  the cost of another representation. The [function tests](../../test/epsil/operators-that-expect-a-function.test.ts)
  compare names, literals and calls that produce functions.
- [ ] **3. Shapes and absence.** Pending filters landed in `3a57d2457`,
  admission of absent arguments in `f7b4ccbb6`. Check unknown rank
  (CE-4707), failed parts (CE-4849, CE-4945, CE-5491, CE-5493, CE-5495,
  CE-5497), tuple preservation (CE-3909) and inference (CE-4155).
- [ ] **4. Calls and types.** [Structural matching](../SCOPING-MODEL.md#callable-resolution)
  keeps the caller's free head (CE-4160). Check direct and nested captures
  with [the binding tests](../../test/compute-engine/binding/structural-call-bindings.test.ts).
  Constructor equality (CE-4107), assignment widening (CE-4291)
  and bounded symbolic countdowns (CE-3798) remain separate.
- [ ] **5. Accuracy.** Keep the independent-sample controls and the closed
  CE-4561 timing controls. Measure overflow, underflow and ordinary product
  cost together (CE-4733).
- [ ] **6. Tycho.** Range reuse (CE-4470), shared sampling work (CE-4662)
  and opt-in partial recovery (CE-4946) each need a host design and measurements.

## Historical investigation

The tables, proposals and measurements below describe 28 December 2026.
In particular, the former proposal to infer callback parameters from
a formula is superseded. Use the checklist above for current work.

| Question | Proposed rules | Implementation |
| --- | --- | --- |
| Whose `x` does a delayed expression use? | [1. Binding and delayed evaluation](#1-binding-and-delayed-evaluation) | [Preserving names](#preserving-names) |
| What formula does a calculation use? | [2. Formula input and output](#2-formula-input-and-output) | [Reading formulas](#reading-formulas) |
| When can you use part of a result? | [3. Shapes and missing values](#3-shapes-and-missing-values) | [Keeping shape and position](#keeping-shape-and-position) |
| What can you infer from a call? | [4. Calls, types and recursion](#4-calls-types-and-recursion) | [Checking calls](#checking-calls) |
| Which shortcuts can change an answer? | [5. Priority and accuracy](#5-priority-and-accuracy) | [Priorities and measurements](#priorities-and-measurements) |
| What should happen when you redraw a graph? | [6. Tycho requests](#6-tycho-requests) | [Graph preparation and sampling](#graph-preparation-and-sampling) |

## Decisions and order of work

Use this page to choose the next investigation. Keep the experiments and
implementation steps in the linked plans. **Approved** records a user
decision about a rule. **Settled** means that a rule gives the answer, so
only the work remains. **Proposed** still needs a rule.
**Prototyped** describes evidence only. **Implemented** identifies behavior
already in the engine. Update the affected row when a decision changes or
work lands. The family numbers are stable references.

| Order | Family and status | Next check and dependencies |
| --- | --- | --- |
| 1 | [2 · Formulas](#reading-formulas). R1–R5 approved. The prototype covers part of the change, including the R4 error. The function forms are built in a worktree. The one-unknown shorthand (CE-4092) follows from R1. Waiting for numeric inputs (CE-5445) is settled and independent. | Land the function forms first, then LaTeX lowering with the error for `D(f, x)`, removal of special letters and migration by operator family. Check the series, replacement and equality examples against their own rules. |
| 2 | [1 · Delayed evaluation](#preserving-names). Caller bindings are required today. The return-only repair was prototyped and failed the mixed case. The general repair remains open. | Test now with the formula rule on and off. After family 2, isolate remaining failures before adding capture logic. Require `7x` for the local alone and `8x` with the caller's contribution, at either timing. |
| 3 | [3 · Shapes and absence](#keeping-shape-and-position). Settled: waiting for rank (CE-4707), retaining pending rows (CE-5331), using a good coordinate beside an error (CE-4849) and keeping tuples whole (CE-3909). Open: an [absent argument](#keeping-shape-and-position). | Implement these separately. Compare early and late inputs, an empty row and an unresolved row, direct calls and callbacks. Verify tuple inference independently. No dependency on formula migration. |
| 4 | [4 · Calls and types](#checking-calls). Settled: matching (CE-4160), constructor equality (CE-4107), widening inferred types on assignment (CE-4291) and bounded symbolic countdowns (CE-3798). | Share the name-capture controls with family 1. Keep fresh declarations separate from assignment. Measure indirect callers and bound recursive output size as part of each change. |
| 5 | [5 · Accuracy](#priorities-and-measurements). Independent samples are implemented. Delayed factors remain under investigation. Scaling one product (CE-4733) is settled if ordinary products stay fast. | Recheck CE-4561 with families 1 and 2. Measure CE-4733 independently against ordinary products and the existing numerical contract. |
| Parallel | [6 · Tycho](#graph-preparation-and-sampling). Range reuse, shared sampling work and partial plot recovery are three independent design requests. | Compare reuse with fresh preparation, measure work per picture and check cancellation separately. Keep each host decision and its measurements in the corresponding issue. |

The order is a recommendation. Only the dependencies in the last column
constrain parallel work. Check the [current issue state](../ISSUE_TRACKING.md#architecture-reviews-and-the-batch-runner)
before starting a report. The observations below describe the revisions
tested, including some behaviors that have since changed.

### Rules that settle the examples

Look for the rule before asking about an example. When no rule answers it,
change the rule for the whole family. Two possible results of one program
are not a decision for the user.

| Rule | Where it is written | What it settles |
| --- | --- | --- |
| An early answer holds later. A result computed before a name has a value must be right for every value the name can take. | [Architecture](../../ARCHITECTURE.md#an-early-answer-holds-later), new on 28 December | CE-5445, CE-5331, CE-4707, and the expected values of family 1 |
| A type describes successful values. An inferred type is not a contract. | [Types](../TYPE-SYSTEM.md#what-a-type-says) | CE-5495, CE-4945, CE-4291 |
| An error spreads when a value is needed, not when it is stored or passed. | [Errors](../ERROR-MODEL.md), §3 | CE-4849, CE-5491, CE-5493, CE-5497 |
| A tuple is one value. | [Collections](../COLLECTIONS-MODEL.md) | CE-3909 |
| A parameter stands for the formula the caller passes, and a name belongs to the place where it was written. | [Scoping](../SCOPING-MODEL.md#the-arguments-of-a-call) | CE-3798, CE-4160, the expected values of family 1 |
| A formula operator evaluates its formula, and a function takes no variable (R1, R4). | [Formula plan](2026-12-27-mathematical-expression-semantics.md#decisions-for-review) | CE-4237, CE-4092, CE-4089 |
| `isSame` compares what you wrote, and `==` compares values. | [Equality](../EPSIL-LANGUAGE-MODEL.md#equality-surfaces) | CE-4126, CE-4107 |
| A limit is not a value. It stops the calculation. | [Limits](../TIMEOUT-MODEL.md) | The default for CE-4946 |

These answers replace earlier decisions about single cases:

- CE-473 and CE-1015 kept an error after an assignment widened an inferred type.
- CE-3162 left every recursion that builds on a symbol unevaluated.
- CE-2064 left an undecided element out of a filter. The warning stays.
- `docs/SIMPLIFY.md` reduces `0*S` to `0` when `S` may be a list.

### Completion criteria

For each change, follow [test behavior from the rule first](../../AGENTS.md#test-behavior-from-the-rule-first).

1. Record the approved rule and a distinguishing example in the relevant
   architecture model. Update affected public references. Name any earlier
   decision it supersedes.
2. Derive a test and a contrasting control. Observe the intended failure
   before implementing a change. Start a behavior-preserving refactor with
   passing controls. Replace contradictory expectations, keep independent
   coverage and explain snapshot changes.
3. Apply the rule at the shared decision point. Report the special cases
   and code removed or explain why the remaining machinery is needed.
4. Replay the original examples and affected suites. Compare synchronous,
   asynchronous and compiled results where applicable. Record declines
   separately. Measure representative costs against the baseline, including
   effects and order where they matter.
5. Reconcile each affected issue against the committed result. Separate
   verified fixes, superseded expectations and remaining defects. Link the
   governing model and verification evidence here when marking work complete.

### Coverage of the original audit

The [assumption audit](2026-12-26-assumption-audit.md#order-of-investigation)
ranked ten questions. The [printing pilot](2026-12-26-collection-printing.md#approved-implementation-and-measurements)
landed separately. Its 100-element console prefix does not limit evaluation.

| Audit rank and question | Disposition and remaining work |
| --- | --- |
| 1 · Repeated collection reads | [Implemented](2026-12-27-collection-notebook-algebra-decisions.md#verification-on-28-december). One bounded effectful result per invocation. Keep the independent-sample control in family 5. |
| 2 · Notebook redeclaration | [Implemented](2026-12-27-collection-notebook-algebra-decisions.md#rules). Earlier callers keep their bindings. Assignment widening remains in family 4. |
| 3 · Formula parameters | Families 2 and 1 separate the value passed from the scope of each name. See the [formula decisions](2026-12-27-mathematical-expression-semantics.md#decisions-for-review). They replace the [special letters](2026-12-27-mathematical-expressions-as-values.md) of the earlier trial. |
| 4 · Domain of an integral | [Domain checks](2026-12-26-shape-specialization.md#a-general-formula-has-a-domain) remain necessary. The exceptional exponent and interior pole examples were fixed (CE-5313, CE-5315, CE-5317). Family 2 must preserve these controls. |
| 5 · Exact operands under numerical evaluation | [Implemented](2026-12-27-exact-values-under-n.md). Intermediate values may round. An infinity is not a rounding, so family 5 keeps the scale of one product. |
| 6 · Matrix algebra | [Implemented](2026-12-27-collection-notebook-algebra-decisions.md#where-the-rules-live). Preserve written order and generated cellwise intent. Family 3 covers unknown rank. |
| 7 · Missing list or missing cells | CE-5017 and CE-5147 addressed the [position of absence](../ERROR-MODEL.md). Family 3 keeps an incomplete pure filter pending. |
| 8 · Algebra before rank is known | [Scalar reciprocal implemented](2026-12-27-family-dispositions.md#algebra-and-independent-cases) for undeclared calls. Family 3 waits for declarations that admit collections. |
| 9 · Compiled inputs | Keep the [current caveats](../COMPILATION-MODEL.md). Defer broader restrictions until a concrete host program warrants reconsideration. |
| 10 · Ambiguous LaTeX calls | [Retain current syntax](2026-12-27-family-dispositions.md#algebra-and-independent-cases). Handle parser diagnostics separately from family 2's calculus parameters. |

### Related documents

| Document | Use it for |
| --- | --- |
| [Semantics of mathematical expressions](2026-12-27-mathematical-expression-semantics.md) | Family 2: the approved rules R1–R5, the prototype results and the steps |
| [Mathematical expressions as values](2026-12-27-mathematical-expressions-as-values.md) | The earlier trial with special letters. R3 reverts its `factor` part. Its evidence still stands |
| [What a name carries when an expression moves](2026-12-26-binding-and-scoping.md) | Family 1: the return-only repair, the mixed case and the [questions for the board](2026-12-26-binding-and-scoping.md#design-questions-for-the-board) |
| [Shapes and specialized formulas](2026-12-26-shape-specialization.md) | Families 2 and 3: domains of integrals and cellwise products |
| [Products of lists and matrices](2026-12-27-list-matrix-rules.md) | Family 3: the implemented product rules |
| [Decisions on collections, notebooks and products](2026-12-27-collection-notebook-algebra-decisions.md) | Families 4 and 5: implemented rules and their measurements |
| [Decisions after the backlog experiments](2026-12-27-family-dispositions.md) | Results of the earlier trials, by issue group |
| [Assumption audit](2026-12-26-assumption-audit.md) | The ten questions in the table above |
| [Scoping](../SCOPING-MODEL.md), [operand evaluation](../OPERAND-EVALUATION-MODEL.md), [compilation](../COMPILATION-MODEL.md), [errors](../ERROR-MODEL.md) | The rules in force today |

## Proposed rules for users

### 1. Binding and delayed evaluation

A delayed branch can read another variable with the same name. In this
example, deciding both conditions after the call gives `2x` today.
Deciding them before the call gives `8x`.

**A name belongs to the place where you wrote it.** Passing a formula
through another function, saving it or waiting for an `if` to choose a
branch preserves whose variables and functions it uses.

```epsil
let m = 1
function g(k, p) {
  let m = k
  If(u > 0, Simplify(m*x + p), 0)
}
g(7, If(v > 0, Simplify(m*x), 0))
```

When both conditions become true, the answer is `8x`. Inside `g`, the
local `m` contributes `7x`. The argument you wrote outside contributes `x`.
The same distinction applies to a local function called inside a derivative.

**Epsil evaluates ordinary arguments before the call.** A `hold` parameter
receives what you wrote. If the function asks for its value, it uses your
names. An unchosen branch does no work. A replacement runs only for a match.
It uses the names where you made the rule and the values supplied by
the pattern.

### 2. Formula input and output

Today `D(p, x)` can give `2x` while `D(p + 1, x)` gives zero. The
question is whether the calculation uses the name `p` or what it holds.

**Epsil calculates with the value of the formula.** With `let p = x^2` and
`x` unassigned, both derivatives give `2x`. With `let g = [1, r^2]`,
`D(g[2], r)` and `D(g, r)[2]` both give `2r`, and `D(2*g[2], r)` gives
`4r`. The same rule applies to the target of a replacement. If `k = 7`,
`replaceAll(k + y, Rule(k, 3))` gives `y + 7`. The pattern asks for the
name `k`, which has already disappeared from the sum.

**The variable must evaluate to a symbol.** This applies when you name
the variable of a derivative, integral, limit, series, equation or
polynomial. With `let v = x` and `x` unassigned, `D(x^3, v)` gives
`3x^2`. With `x = 5`, `D(3x^2, x)` is an error. To differentiate at a
point, use a function with its own parameter, as in `D(t => t^3)(2)`
for `12`.

**Pass a function on its own.** With `f = z => 5z^2`, `D(f)` returns a
function and `D(f)(3)` gives `30`. With `x` unassigned, `D(f(x), x)`
gives `10x`. Writing `D(f, x)` is an error because `f` already has a
parameter. So is `D((a, b) => a^2*b)`, which does not say which of its two
variables to use. Write `D(a^2*b, a)`. For an integral, give the bounds after
the function, as in `integrate(f, 0, 1)`.

**The parameter of that function is its own.** With
`g(p) = integrate(x => p*x, 0, 2)` and `x` unassigned, `g(x)` gives `2x`. The
`x` you passed is not the parameter, whatever the parameter is called. The
same holds for `limit`, `nIntegrate`, `nLimit` and `nd`. To integrate a
formula that `p` holds, name its variable: `integrate(p, (x, 0, 2))`.

**A function has its own variable.** In LaTeX, the variable in a
derivative, integral or limit works like a function parameter. A stored
`p` keeps its outside `x`. Write `p(x)` to use the local `x`.

| Definition in each example | Derivative with respect to `x` | Integral from 0 to 1 |
| --- | --- | --- |
| Epsil `let p = x^2` | `D(p, x)` gives `2x` | `integrate(p, (x, 0, 1))` gives `1/3` |
| LaTeX `p := x^2` | `\frac{d}{dx}p` gives `0` | `\int_0^1 p\,dx` gives `x^2` |
| LaTeX `p(x) := x^2` | `\frac{d}{dx}p(x)` gives `2x` | `\int_0^1 p(x)\,dx` gives `1/3` |

The distinction also matters with constants. If `i` means the imaginary
unit, `integrate(2i, i)` is an error. With a local parameter,
`integrate(i => 2i)` returns the function `i => i^2`.

**At a point, use the formula’s only unknown.** With
`let e = n^2 + 1`, `evaluateAt(e, 3)` gives `10` and
`evaluateAt(e + 1, 3)` should give `11`, even across notebook cells.
To substitute into the outer expression alone, write
`evaluateAt(t => t + 1, 3)` for `4`. The shorthand for an assigned
number stays the same. With `n = 7`, `evaluateAt(n^2 + 1, 3)` still
gives `10`.

**Numeric integrals and limits wait for missing inputs.** `NaN` means that
there is no value, not that one is still missing. You can save
`nIntegrate(t => t*x^2, 0, 1)` before `x` has a value and evaluate it
again at `x = 2` to get `2`. If every sample is `NaN`, the result
remains `NaN`.

**An exact series needs no remainder.** Expanding `1 + x + x^2` through
degree five gives the polynomial itself. A truncated series includes
every term through the requested order, even inside a function call.

**Choose the comparison you mean.** `isSame(1 + 1, 2)` is false because
you wrote two different expressions. `1 + 1 === 2` is true because it
compares the values after evaluation.

### 3. Shapes and missing values

An early calculation can leave you with a single zero where you expected a
matrix, or an empty row where you expected two matches.

**Wait until the result's shape is known.** If you declare `Y` as `any`
and later supply `[[1,2],[3,4]]`, `Y / Y` gives a matrix of ones.
`0 / Y` and `Y - Y` give matrices of zeros. Simplifying first should
preserve these answers. Ordinary undeclared algebraic letters keep their
usual simplifications.

**An unknown test can still succeed.** Suppose you save a row containing
the elements of `[1,2,3]` that satisfy `x <= n`. Keep that row pending
until you know which elements belong. With `n = 2` the row is `[1,2]`.
With `n = 0` it really is empty. This applies when repeating the test is
harmless. Never replay random draws or writes to a variable.

**You can use a good coordinate beside an error.** For
`(2, numberFrom("bad"))`, a function reading the first coordinate gets
`2`. Reading the second, or adding the whole point to another point,
reports the error. The same holds for a list: `[1, numberFrom("bad")]` fits
`list<number>`, its first element is `1` and its sum is the error.

**A variable keeps the error you assign to it.** After
`let x: number = numberFrom("bad")`, reading `x` shows that error. A failed
update doesn't leave the old value in place.

**A pair is still one item.** `flatMap([1,2], t => (t,t))` gives
`[(1,1),(2,2)]`. To join the contents, return a list. With
`t => [t,t]` the result is `[1,1,2,2]`.

### 4. Calls, types and recursion

A function can change the meaning of a call it extracts from a formula.
It can also reject a result because it remembers an earlier input type.

- **Matching preserves the expression you found.** Extracting `g(y)` from
  `sin(g(y))` returns that same call, even inside a function with its own
  parameter named `g`.
- **Constructed values keep their type.** Given
  `type Shape = Hollow | Circle(r: number)`, both `Circle(2) == nothing`
  and `Circle(2) == 3` are false. Declaring a record type alone still
  doesn't create a function for building records.
- **Functions see assignments to variables they use.** If a
  function pairs each element of `L` with `7`, changing `L` from `[1,2]`
  to `[1.5,2.5]` gives `[(1.5,7),(2.5,7)]`. A type you wrote explicitly
  still applies. A new declaration in a later cell creates a separate
  variable. Earlier functions continue to read the old one.
- **A known countdown can finish with an unknown value.** If `wrap` puts
  one list around its argument per step, `wrap(2,p)` gives `[[p]]` even
  before `p` has a value. Each step must make at most one recursive
  call, count down to a known stopping point and fit within the
  computation limits. A function that visits smaller parts of an
  expression can still visit several parts.

### 5. Priority and accuracy

An answer can change when a calculation is delayed, repeated or rounded.

- **Delay preserves every factor.** If a local function multiplies `x`
  by `x^2`, the derivative of three times its result is `9x^2` whether
  the surrounding condition becomes true now or later.
- **Each call makes its own sample.** Two calls that each make a list of
  three random numbers draw six times. Reading the same list twice still
  uses only three draws. Two independent draws can coincide.
- **Keep the scale of a single product.** At machine precision,
  `(10^200 / x) * (10^200 / y) * 10^-300` should give `10^100 / (x*y)`
  for nonzero `x` and `y`. Combining the factors should keep that
  coefficient finite. Separate numeric calculations can still round
  their intermediate results.

### 6. Tycho requests

Reopening a graph or dragging a slider can repeat expensive work. One
point that takes too long to compute can also make a whole curve disappear.

- **Changing a slider's allowed range should give the same graph as
  opening it with that range.** This applies when you widen it as well as
  when you narrow it.
- **Work shared by an entire picture can be done once.** A sum that uses
  only the slider value can be reused across the points of the curve.
  Moving the slider must update the sum. Fresh random draws stay fresh
  and a calculation in an unused branch stays unused.
- **Keep the other points when one hits a recursion limit.** In a plot
  that asks for partial results, leave a gap at that position and report
  the limit. A larger allowance might produce a point there. Stopping
  the plot yourself still stops the whole calculation.

## Implementation implications

At `bf6211115` the [board](../ISSUE_TRACKING.md#architecture-reviews-and-the-batch-runner)
listed 12 behavior questions, nine design requests and five review flags.
Of those 26 reports, 25 remained on the board at review time. The
[sampling example](#priorities-and-measurements) now serves as a regression test.
The review builds on the [earlier experiments](2026-12-27-family-dispositions.md)
and [assumption audit](2026-12-26-assumption-audit.md).

**Evidence.** The formula checks used fresh engines, interpreted Epsil
with JIT off, LaTeX, the boxed API and five structured compilation checks.
I compared the 28 December prototype on `0969e5d23` with `CE_CALL` and
`CE_LATEX` disabled together and enabled together. All 168 observations
with both disabled matched `main` at `bf6211115`. The comparisons below
cover those examples, including controls and repeat reads.

### Preserving names

**Keep the [caller’s bindings](../SCOPING-MODEL.md#the-arguments-of-a-call).**
With `x` unassigned, passing `x^2` as `p` to `D(2p, x)` gives `4x`.
Passing it to `x => p + x` and calling that function at `3` gives
`x^2 + 3`. Both results held in the trial. The remaining failures
distinguish what to evaluate from whose names to use.

| Report and delayed expression | On `main` | In the prototype | What remains |
| --- | --- | --- | --- |
| [CE-5221](../../issues/CE-5221.md) · `simplify(D(a*x^2,x))` with `a = 7` | `2a*x` | `14x` | The explicit `evaluate(b)` case also gave `28x` with `b = 2`. Keep both tests. |
| [CE-5223](../../issues/CE-5223.md) · local `f(z) = 7z`, outer `f(z) = z^3` | Degree `3`, coefficients `[1,0,0,0]` | Degree `1`, coefficients `[7,0]` | Only these two of eight use the new rule. Without the outer `f`, the other six still kept an unresolved call. |
| [CE-5249](../../issues/CE-5249.md) · forward a branch through another `k` | `9x` | `9x` | The argument must retain the caller's `7x`. |
| [CE-5251](../../issues/CE-5251.md) · return a local alone or [mixed with an argument](#1-binding-and-delayed-evaluation) | `x`, `2x` | `x`, `2x` | Expect `7x`, `8x`. The separate rule target improved from `84` to `28`. |
| [CE-5253](../../issues/CE-5253.md) · read a held argument | `2x` when forced, `7x` asynchronously | Same split | Use the caller at first demand. Keep the error for prohibited reads of caller locals. |
| [CE-5255](../../issues/CE-5255.md) · pass a rule containing `D(k*x^2,x)` from `k = 2` to `k = 7` | `14x` | `4x` | Direct application still gives `2k*x` first and `4x` later. A replacement calling the creator's `k(1)` still errors instead of giving `11`. |

The [return-only change](2026-12-26-binding-and-scoping.md#can-the-return-repair-stand-alone)
fixed the local alone. For forwarding and return, track where each name
came from through the first rewrite. Using one scope for the whole branch
cannot give `8x`. Keep pattern names distinct from names in the replacement.
An unmatched replacement and an unused held argument both made zero draws.

### Reading formulas

**Approved rules, pending production checks.** The
[formula decisions](2026-12-27-mathematical-expression-semantics.md#decisions-for-review)
cover ordinary formula calls (R1), local parameters for LaTeX calculus
(R2) and removal of the special mathematical letters that `factor`
introduced (R3). With R4, pass either a function alone as in `D(f)` or
a formula and its variable as in `D(f(x), x)`. Passing a function and
a variable together as in `D(f, x)` is an error. With R5, so is `D(f)` of a
function of several variables. Check that named and
literal functions agree and that integral and limit bounds survive a
MathJSON round trip without naming a function parameter twice.
The [LaTeX distinction](#2-formula-input-and-output)
was confirmed on 28 December. The trial reproduced all three rows of that table.

An indexing patch would leave `D(p + 1, x)` at zero. Sharing operand
descriptions could preserve the [current exceptions](../OPERAND-EVALUATION-MODEL.md#scope-of-the-decisions)
but would still need to hide assigned values. **Prefer ordinary calls**
where approved. They could retire the lone-name test, formula-specific
uses of `withValueShield` and parts of `closeFormula`. The trial still
uses the existing algorithms. Measure removals and runtime cost after
the redundant paths are deleted. The prototype estimated deletions and
compared nine compiled functions. Complete both checks during migration.

- [CE-4237](../../issues/CE-4237.md). The indexed and doubled derivatives
  changed from `0, 0` to `2r, 4r`. Nested indexing gave `2r` too.
  At `r = 3`, the interpreter and compiled program gave `0` and `6` on
  `main`, then both gave `6` in the trial. The [torus example](../../test/epsil/hold-functions.test.ts)
  currently expects zero without `evaluate`. In the trial both forms
  agreed with the reference curvature to within `1e-12` at the test point.
- [CE-4693](../../issues/CE-4693.md). For `g(a) = a/x^2`, the trial
  restored the missing `x^3/120` in the series of `g(sin(x))`. Keep
  exact polynomials free of `BigO`. With `let c = x` and `f(z) = z + c`,
  the series of `f(x) + c` gave `3x`. Expecting `c + 2x` assumes the
  final `c` stays a name.
- [CE-4089](../../issues/CE-4089.md). Accept the held integral on the
  current API. For the explicit MathJSON function the trial returned
  `i => i^2`, which gave `9` at `3` even after loading its MathJSON into
  a fresh engine. This avoids exposing a bare `i^2` that reads back as
  `-1`. In the worktree, `integrate(f)` is typed as a function with the
  parameters of `f` and the result `number` when `f` gives a number.

**Changes to check before switching.**

- A later assignment to `x` can break a function using `D(..., x)`.
  In CE-5223 a polynomial variable that evaluates to `3` gave an error
  at either timing. Complete the function forms first. The prototype
  interpreter gave `12` for `D(t => t^3)(2)` and `1/3` for
  `integrate(t => t^2, 0, 1)`. Structured compilation [declined](../COMPILATION-MODEL.md#fail-closed)
  both in the prototype. The production worktree gives the same values and
  compiles both.
- A function written in the call stops reading the caller's formula. In
  `g(p) = limit(x => p, 3)`, `g(x^2)` is `9` today and `x^2` under R1. The
  [scope model](../SCOPING-MODEL.md#the-arguments-of-a-call) documents `9`,
  and the tests of CE-4192 and CE-4052 check it. The numeric operators change
  with the function forms and `limit` with its own family.
- Match the evaluated target. With `k = 7`, the replacement above changes
  from `y + 3` to `y + 7`. Keep `y + 3` for unassigned `k`.
- [Order zero](../../test/compute-engine/calculus/quotation-derivative.test.ts)
  currently returns `Random()` without a draw for `D(random(), [x, 0])`.
  The trial drew once. Make this consequence of R1 explicit before
  changing the test. `Hold` and an unchosen branch still made no draws.

**Independent examples.** These gave the same results with the
prototype on and off.

- [CE-4092](../../issues/CE-4092.md). **`11` for one unknown, from R1.**
  Inline, `evaluateAt(e + 1, 3)` gives `4` in one cell and `n^2 + 2`
  across cells. Saving `let w = e + 1` and using `evaluateAt(w, 3)`
  gives `11` both ways. Under R1 the formula is evaluated first, so its
  only unknown is `n`. One case departs from R1. With `n = 7`,
  [CE-4090](../../test/compute-engine/binding/apply-binder-variable-argument.test.ts)
  gives `10` for `evaluateAt(n^2 + 1, 3)`, while `D(n^2 + 1, n)` is an error
  because `n` has a value. Review that exception when the family migrates. This rule leaves multiple inputs and
  two bounds alone.
- [CE-5445](../../issues/CE-5445.md). **Settled: wait.** Both the stored integral and a
  limit with the same missing coefficient stay `NaN` on a later read.
  Checking for missing inputs in `NIntegrate` and `NLimit` could remove
  defensive checks in derivatives and avoid more in tensor arithmetic.
  Update the CE-4052 examples and flag the change for hosts testing
  `isNaN`. Keep genuinely undefined samples separate.
- CE-4126. Keep [written equality](../EPSIL-LANGUAGE-MODEL.md#equality-surfaces).
  Fix negation producing a one-factor `Multiply` and remove the workaround
  in `normalizeAngle`. Test the evaluated value with
  `-(1.5x - 2.5x) === x` and its MathJSON.

### Keeping shape and position

- [CE-4707](../../issues/CE-4707.md). **Settled: change the documented scalar
  simplifications** for declarations that admit collections. Wait for both
  division and subtraction. With `Y: any`, the three
  examples currently collapse to `1, 0, 0`. With `number | matrix`,
  only `Y / Y` preserves the shape. A quotient-only fix costs less but
  leaves the third case wrong after simplification. Keeping `0Y` can
  leave `Y - Y == 0` undecided and needs a separate zero test for
  polynomial coefficients. Check a zero divisor too.
- [CE-5331](../../issues/CE-5331.md). **Settled: change omission for pure
  filters in lists and tuples.** On `a41d61d0a` a filter alone, its count and
  its conversion to a list already wait. Only a list around it loses
  elements. Distinguish an interrupted walk from
  a completed empty one. A saved row still gives `[]` after `n = 2`,
  unlike a fresh read. Use `n = 0` as the genuinely empty case.
  Retain [effectful filter behavior](../COLLECTIONS-MODEL.md).
- [CE-4849](../../issues/CE-4849.md). **Settled by the [error rules](../ERROR-MODEL.md),
  §3.** They replace the tuple exception. Use the same coordinate access in
  direct calls and callbacks. A body skipped today may now print or draw.
  Removing the tuple check alone let a pair pass as an integer in the
  earlier trial, so check the good parts against the parameter type
  ([CE-4945](../../issues/CE-4945.md)). Related: whole-value operations
  ([CE-5491](../../issues/CE-5491.md)), views ([CE-5493](../../issues/CE-5493.md)),
  declared variables ([CE-5495](../../issues/CE-5495.md)) and assignment
  ([CE-5497](../../issues/CE-5497.md)).
- **Open: an absent argument.** With `s: string`, a variable accepts `Missing`
  and a parameter refuses it. A pair with an absent part is refused by a
  parameter too, but a list with one is accepted. The
  [ruling of 30 September](../ERROR-MODEL.md) refuses an absent argument, and a
  type that describes successful values would accept it. Recommended: accept
  it, as a variable does, and let the operation that needs the value report
  it. The cost is a later message, and the body then runs. Library operators
  that need the value still refuse it.
- [CE-3909](../../issues/CE-3909.md). **Keep tuples intact.** After
  CE-4151, the asynchronous example produces two tuples. The list
  control gives `[1,2,2]` and sums to `5`. Retire the runtime report
  after adding the regression check. The
  [incorrect inferred type](../../issues/CE-4155.md) remains separate.

### Checking calls

- CE-4160. **Repair matching.** Carry the
  scope of an unresolved function name through both structural conversion
  and rebuilding. This generalizes the module case. Check nested calls
  and a local `g` that squares its input. Today it can turn the captured
  `g(y)` into `y^2`.
- [CE-4107](../../issues/CE-4107.md). **Repair equality.** Recognize
  disjoint kinds once a constructor has produced a value. Use a real
  constructor and an available variant name in the tests. An unresolved
  call might still produce `nothing`. Keep that comparison undecided.
- [CE-4291](../../issues/CE-4291.md). **Settled: this replaces CE-473 and CE-1015.**
  The host example rejects decimal pairs unless the list is declared
  broadly. The Epsil scalar example already gives `(1.5, 7)`. Recompute
  inferred results when an assignment widens a type. Include indirect
  readers and compiled callers.
  Simply dropping the check would advertise an integer result for
  decimal values. Measure assignment cost and exclude fresh declarations.
- [CE-3798](../../issues/CE-3798.md). **Settled: extend the tree rule to
  bounded countdowns.** The value is `[[p]]`, and leaving the call alone only
  protects against a large result. The examples `wrap(2,p)` and
  `power(y,3)` remain symbolic today. Try `[[p]]` and `y^3` respectively.
  This replaces the general refusal of CE-3162. One recursive call can still double
  the result at every step if the body uses its answer twice. Bound
  output size as well as depth. Leave branching countdowns symbolic.

### Priorities and measurements

- [CE-4561](../../issues/CE-4561.md). **Review the regression for P2.**
  Waiting for the condition changed `9x^2` to `3x^2` on `main`. The
  prototype gave `9x^2` both ways. In the longer example, an extra local
  factor `v = x^2` makes the operand `x^6` under R1. Both timings gave
  `6x^5`, superseding the old expectation of `4x^5` for that proposal.
  Recheck CE-4949's later assignment before adding another closure walk.
- [CE-4883](../../test/compute-engine/evaluation/ce-1125-impure-element-reads.test.ts).
  **Resolved by the [bounded collection rule](2026-12-27-collection-notebook-algebra-decisions.md).**
  With draws `1/16, 2/16, …`, synchronous and asynchronous execution
  gave sums `[0.375,0.9375]` on six draws and `[0.375,0.375]` on three
  for one stored sample. The existing tests count draws, so a chance
  coincidence between two samples cannot hide a failure.
- [CE-4733](../../issues/CE-4733.md). **Settled: one coefficient calculation
  per product.** Rounding is allowed, but an infinity is not a rounding. The example in part one works in Epsil. Boxing the
  factors as machine numbers gave infinity. Combine the scale of all
  coefficients, including those inside quotients, before converting to
  machine range. A complex-only repair misses the `180!` cases. Measure
  speed and rounding on ordinary products. Keep the [numeric contract](../../ARCHITECTURE.md#what-n-promises-user-decision-2026-12-27)
  for separate operations.

### Graph preparation and sampling

The three host designs can proceed independently. The local checks
cover engine results. The recorded timings come from Tycho's instruments.

- [CE-4470](../../issues/CE-4470.md). Allow explicit range changes on
  an existing revision. Recheck all direct and indirect readers, reuse
  independent definitions and keep the old revision usable. With
  `a = sqrt(7)`, `b = k` and `c = b`, a fresh preparation follows the
  new range of `k` in both `b` and `c`. Reuse is currently refused on
  narrowing and widening. Keep a fresh start for arbitrary import changes.
- [CE-4662](../../issues/CE-4662.md). Let the host name the sampled
  variables. Prepare a function per set of other inputs, computing
  independent pure terms on first use. This avoids comparing all inputs
  per point. Splitting out the sum by hand matched all 12 comparisons
  with the original at `s = 100, 300`, `A = 1`, `y = 0, 1, 2` on
  JavaScript and interval JavaScript. How shaders receive those values
  remains open.
- [CE-4946](../../issues/CE-4946.md). Prefer **opt-in** recovery for
  plots. For `P(0) = 0` and `P(k) = P(k - 1) + 1` otherwise, the
  `[0,-1,2]` input currently stops the comprehension. Keep `0` and
  `2` and report the middle position and its depth limit.
  The default stays an error, because a limit is not a value. This could
  replace Tycho's per-element workaround. A deep terminating
  call can hit the same limit. Preserve ordinary cancellation and keep
  a resource failure distinct from a mathematical missing value.
