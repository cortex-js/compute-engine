# Six decision families for Epsil and graphs

28 December 2026 · Draft for the Bug Review Board · 26 reports

Read the [proposed rules](#proposed-rules-for-users) to decide what a
program should do. The examples include changes that still need approval.
The [implementation notes](#implementation-implications) distinguish those
changes from fixes and reports that may already be resolved. The
[issue records](../ISSUE_TRACKING.md#architecture-reviews-and-the-batch-runner)
still govern what a batch worker can take.

| Question | Proposed rules | Implementation |
| --- | --- | --- |
| Whose `x` does a delayed expression use? | [1. Binding and delayed evaluation](#1-binding-and-delayed-evaluation) | [Preserving names](#preserving-names) |
| What formula does a calculation use? | [2. Formula input and output](#2-formula-input-and-output) | [Reading formulas](#reading-formulas) |
| When can you use part of a result? | [3. Shapes and missing values](#3-shapes-and-missing-values) | [Keeping shape and position](#keeping-shape-and-position) |
| What can you infer from a call? | [4. Calls, types and recursion](#4-calls-types-and-recursion) | [Checking calls](#checking-calls) |
| Which shortcuts can change an answer? | [5. Priority and accuracy](#5-priority-and-accuracy) | [Priorities and measurements](#priorities-and-measurements) |
| What should happen when you redraw a graph? | [6. Tycho requests](#6-tycho-requests) | [Graph preparation and sampling](#graph-preparation-and-sampling) |

## Proposed rules for users

### 1. Binding and delayed evaluation

Today a function can return `7x` if a condition is known and `x` if you
supply the same condition later. Even adding braces can change the answer.

**A name belongs to the place where you wrote it.** Passing a formula
through another function, storing it or waiting for an `if` to choose
a branch doesn't change whose variables and functions it uses.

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

**Only run what you need.** An ordinary argument is evaluated before
the call. A `hold` parameter receives what you wrote and uses your names
if the function asks for its value. An unchosen branch does no work. A
replacement runs only for a match, using the names where you made the
rule and the values the pattern matched.

### 2. Formula input and output

Today adding `1` to a stored formula or reading it from a list can turn a
nonzero derivative into zero. Other calculations can report a number
before all their inputs are known.

**Use the formula you get by evaluating the argument.** With `r` unassigned
and `let g = [1, r^2]`, both `D(g[2], r)` and `D(g, r)[2]` give `2r`.
Doubling the element before differentiating gives `4r`. A replacement
also works on the value. With `k = 7`, `replaceAll(k + y, Rule(k, 3))`
gives `y + 7`. The pattern still asks for the name `k`, which has already
disappeared from the sum.

**Use an unassigned name as the variable of a formula.** This applies
to differentiation, integration, limits, series, equations and polynomials.
With `x = 5`, `D(3x^2, x)` would be an error. To differentiate at a
point, give the function its own parameter. Under this proposal,
`D(t => t^3)(2)` gives `12`. The LaTeX definition `f(x) := \frac{d}{dx}x^3`
still gives `f(2) = 12`. Loop and sum indices also have local names.

Choose a letter such as `t` for an antiderivative. If `i` already means
the imaginary unit, an answer written as `i^2` would mean `-1`.

**Name the input if a point is ambiguous.** With `let e = n^2 + 1`,
`evaluateAt(e, 3)` gives `10`. In `evaluateAt(e + 1, 3)`, you could mean
to replace `e` or `n`. Epsil would ask you to write a function.
Write `evaluateAt(n => n^2 + 2, 3)` for `11`.

**Numeric integrals and limits wait for missing inputs.** You can store
`nIntegrate(t => t*x^2, 0, 1)` while `x` has no value. Evaluating it
again with `x = 2` gives `2`. If every sample is `NaN`, the result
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

**An unknown test can still succeed.** If you save a row containing the
elements of `[1,2,3]` that satisfy `x <= n`, a later `n = 2` gives
`[1,2]`. Only a completed search with no matches gives `[]`. This rule
applies when repeating the test is harmless. A test that draws a random
number or changes a variable must never be replayed automatically.

**A pair is one item, and you can use its good coordinate.** In
`(2, numberFrom("bad"))`, a function that reads the first coordinate
gets `2`. Reading the second reports the error. An operation that needs
both also reports it. When `flatMap` produces two pairs, you get two
items. Return lists if you want it to join their contents.

### 4. Calls, types and recursion

A call can lose its meaning when you take it out of a larger expression.
A function can also reject a perfectly good result after you edit its inputs.

- **Matching preserves the expression you found.** Extracting `g(y)` from
  `sin(g(y))` returns that same call, even inside a function with its own
  parameter named `g`.
- **A value you constructed is present.** Given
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
  before `p` has a value. This works when each step makes one recursive
  call, the count goes down to a known stopping point and the result
  fits within the computation limits.

### 5. Priority and accuracy

An answer can change when a calculation is delayed, repeated or rounded.

- **Delay preserves every factor.** If a local function multiplies `x`
  by `x^2`, the derivative of three times its result is `9x^2` whether
  the surrounding condition becomes true now or later.
- **Each call makes its own sample.** Two calls that each make a list of
  three random numbers draw six times. Reading the same list twice still
  uses only three draws. Two independent draws can coincide.
- **Keep the scale of the whole product.** At machine precision,
  `(10^200 / x) * (10^200 / y) * 10^-300` should give `10^100 / (x*y)`
  for nonzero `x` and `y`. An intermediate product too large to store
  should never turn that representable coefficient into infinity.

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

The board at `9af2ec232` had 12 behavior questions, nine design requests
and five review flags. The observations below use targeted checks on
that revision. They extend the [earlier experiments](2026-12-27-family-dispositions.md)
and [assumption audit](2026-12-26-assumption-audit.md).

### Preserving names

**Test the [formula prototype](#reading-formulas) before adding more
exceptions.** It could simplify how we preserve names inside a formula.
We still need the [caller’s bindings](../SCOPING-MODEL.md#the-arguments-of-a-call).
For an unassigned `x`, passing `x^2` as `p` to `D(2p, x)` gives `4x`,
while passing it to `x => p + x` and calling that function at `3` gives
`x^2 + 3`.

- [CE-5221](../../issues/CE-5221.md) and [CE-5223](../../issues/CE-5223.md).
  Preserve the parameter inside a wrapped derivative and the local
  function in all eight polynomial operations. Delaying the branch gave
  `2a*x` instead of `14x` and left the degree of `f(x)` unresolved
  instead of `1`. Test a different outer `f` and an explicit `evaluate`
  inside the formula before extending any operator lists.
- [CE-5249](../../issues/CE-5249.md) and [CE-5251](../../issues/CE-5251.md).
  Forwarding through a parameter named `k` gave `9x` instead of `7x`. The
  [return experiment](2026-12-26-binding-and-scoping.md#can-the-return-repair-stand-alone)
  recovered `7x` for a local alone but still gave `2x` for the mixed
  example above. Trace the first rewrite that loses one of the two
  meanings of `m`. Substituting every `m` from either scope cannot work.
- [CE-5253](../../issues/CE-5253.md) and [CE-5255](../../issues/CE-5255.md).
  Use the caller's scope when a held argument is first needed. Forcing
  the synchronous result gives `2x`. The asynchronous call gives `7x`.
  Preserve the error for
  prohibited reads of caller locals. For a replacement, distinguish
  names supplied by the match from the rule author's names, including
  function names. With the author's `k = 2` and the receiving function's
  `k = 7`, applying the rule gives `14x`. Direct application gives
  `2k*x`, then `4x` on evaluation. Under R1, check for `4x` on both
  paths at the match. Leave a failed match free of replacement effects.

### Reading formulas

**Approved for a prototype.** The 28 December working revision of
[Mathematical expression semantics](2026-12-27-mathematical-expression-semantics.md)
records R1–R3. Treat formula operators as ordinary calls, translate
LaTeX calculus to functions with local parameters, and remove the special
handling of mathematical letters and the associated `factor` change.
Production rollout depends on the prototype.

- [CE-4237](../../issues/CE-4237.md). This supersedes the earlier
  recommendation to keep the indexed derivative at `0`. Reading the
  element explicitly gives `2r` today. A common input rule could retire
  the lone-name test, formula-specific uses of `withValueShield` and
  parts of `closeFormula`. Keep explicit holds, patterns and local names
  in functions and sums. Test the indexed curvature example in CE-3938.
- **Migration risk.** A later global `x = 5` can break a function that
  uses `D(..., x)`. Complete the function forms before switching.
  `D(t => t^3)(2)` still stays unevaluated today. With
  `k = 7`, the old binding trials required `y + 3` for the replacement
  example. Under R1 the target evaluates first and gives `y + 7`.
  Keep `y + 3` as a check with **unassigned** `k`. Revisit the CE-5223
  case where the polynomial variable evaluates to `3`. R1 would give
  an error there, even if a local function has been preserved correctly.

**Separate decisions.** R1 alone cannot settle the following cases.

- [CE-4092](../../issues/CE-4092.md). Diagnose an ambiguous point.
  `evaluateAt(e + 1, 3)` gives `4` in one cell and `n^2 + 2` across cells.
  Automatically expanding `e` would give `11` but would silently choose
  `n`. Preserve the numeric shorthand of CE-4090, including
  `evaluateAt(n^2 + 1, 3) = 10` even with `n = 7`.
- [CE-4693](../../issues/CE-4693.md). Keep exact series free of `BigO`.
  With `g(a) = a/x^2`, the series of `g(sin(x))` through degree three
  still loses `x^3/120`. Compare with the expanded input. Under R1,
  `let c = x` and `f(z) = z + c` make `f(x) + c` exactly `3x`. The old
  expected `c + 2x` assumes the last `c` stays a name.
- [CE-5445](../../issues/CE-5445.md). Both the stored integral and a
  limit with the same missing coefficient stay `NaN` on a later read.
  Check for missing inputs in `NIntegrate` and `NLimit` themselves.
  This could remove defensive
  checks in derivatives and avoid adding them to tensor arithmetic.
  The change affects callers that test for `NaN` and the CE-4052 examples.
- [CE-4089](../../issues/CE-4089.md). Accept the current held integral
  in the boxed API. Reading a bare `i^2` back as MathJSON could turn it
  into `-1`. Declaring `i` real gives `i^2`. Test explicit Epsil variables
  under R1 separately.
- [CE-4126](../../issues/CE-4126.md). Keep [written equality](../EPSIL-LANGUAGE-MODEL.md#equality-surfaces).
  Fix negation producing a one-factor `Multiply` and remove the workaround
  in `normalizeAngle`. Test the evaluated value with `===` and MathJSON.

### Keeping shape and position

- [CE-4707](../../issues/CE-4707.md). **Change the documented scalar
  simplifications** for declarations that admit collections. I recommend
  waiting for both division and subtraction. With `Y: any`, the three
  examples currently collapse to `1, 0, 0`. With `number | matrix`,
  only `Y / Y` preserves the shape. A quotient-only fix costs less but
  leaves the third case wrong after simplification. Keeping `0Y` can
  leave `Y - Y == 0` undecided and needs a separate zero test for
  polynomial coefficients. Check a zero divisor too.
- [CE-5331](../../issues/CE-5331.md). **Change omission for pure
  filters in lists and tuples.** Distinguish an interrupted walk from
  a completed empty one. A saved row still gives `[]` after `n = 2`,
  unlike a fresh read. Use `n = 0` as the genuinely empty case.
  Retain [effectful filter behavior](../COLLECTIONS-MODEL.md).
- [CE-4849](../../issues/CE-4849.md). **Change the [tuple error rule](../ERROR-MODEL.md).**
  Use the same coordinate access in direct calls and callbacks. A body
  skipped today may now print or draw. Removing the tuple check alone
  let a pair pass as an integer in the earlier trial. Validate the
  parameter type and retain errors for whole-point arithmetic.
- [CE-3909](../../issues/CE-3909.md). **Keep tuples intact.** After
  CE-4151, the asynchronous example produces two tuples. The list
  control gives `[1,2,2]` and sums to `5`. Retire the runtime report
  after confirming the rule and adding the regression check. The
  [incorrect inferred type](../../issues/CE-4155.md) remains separate.

### Checking calls

- [CE-4160](../../issues/CE-4160.md). **Repair matching.** Carry the
  scope of an unresolved function name through both structural conversion
  and rebuilding. This generalizes the module case. Check nested calls
  and a local `g` that squares its input. Today it can turn the captured
  `g(y)` into `y^2`.
- [CE-4107](../../issues/CE-4107.md). **Repair equality.** Recognize
  disjoint kinds once a constructor has produced a value. Use a real
  constructor and an available variant name in the tests. An unresolved
  call might still produce `nothing`. Keep that comparison undecided.
- [CE-4291](../../issues/CE-4291.md). **Revisit CE-473 and CE-1015.**
  The host example still rejects decimal pairs unless the list is
  declared broadly. Recompute inferred results when an assignment
  widens a type. Include indirect readers and compiled callers.
  Simply dropping the check would advertise an integer result for
  decimal values. Measure assignment cost and exclude fresh declarations.
- [CE-3798](../../issues/CE-3798.md). **Extend the tree rule only for
  bounded countdowns.** The examples `wrap(2,p)` and
  `power(y,3)` remain symbolic today. Try `[[p]]` and `y^3` respectively.
  Revisit CE-3162 explicitly. One recursive call can still double
  the result at every step if the body uses its answer twice. Bound
  output size as well as depth. Leave branching countdowns symbolic.

### Priorities and measurements

- [CE-4561](../../issues/CE-4561.md). **Recommend P2 for the regression.**
  The delayed derivative gives `3x^2` against `9x^2` immediately. Try
  passing the known locals of the finished call into the nested walk
  before changing how every call is classified as running. Keep the
  CE-4949 control where a variable receives its value later.
- [CE-4883](../../issues/CE-4883.md). **Verify for closure.** The
  [bounded collection rule](2026-12-27-collection-notebook-algebra-decisions.md)
  already covers this. With draws `1/16, 2/16, …`, both execution paths
  gave sums `[0.375,0.9375]` on six draws and `[0.375,0.375]` on three
  for one stored sample. Keep the [per-call tests](../../test/compute-engine/evaluation/ce-1125-impure-element-reads.test.ts).
  No additional cache appears necessary.
- [CE-4733](../../issues/CE-4733.md). **Measure a common coefficient
  calculation.** Combine real and complex factors, including those in
  quotients, before rounding to machine range. A complex-only fix misses
  the `180!` cases. Compare ordinary products for speed and rounding
  changes. The product above works in Epsil but gives infinity when
  boxed with machine-number factors. For the complex example,
  `evaluate()` gives `3e-200` and `.N()` gives zero.

### Graph preparation and sampling

These are independent host designs. Local checks cover engine behavior.
The timings in the reports come from Tycho's instruments.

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
  This could replace Tycho's per-element workaround. A deep terminating
  call can hit the same limit. Preserve ordinary cancellation and keep
  a resource failure distinct from a mathematical missing value.
