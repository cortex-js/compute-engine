# Semantics of mathematical expressions

27 December 2026 · Design investigation, for review

**Superseded for operators that expect a function.** The rule for `D`, `integrate`,
`limit`, `series`, `solve`, `nSolve`, `nIntegrate`, `nLimit` and `nd` is now in
[Operators that expect a function](../SCOPING-MODEL.md#operators-that-expect-a-function):
their operand is a function, or a formula. A formula with a named variable is evaluated
with no value for that variable, as below. A formula with no named variable is held and
read as a function. Two results below change: with `x = 5`, `D(3x^2, x)` is `30`, not an
error, and a formula with several names and no named variable is an error. The rule below still
applies to operators that transform a formula: `factor`, `partialFraction`,
`coefficientList`, `polynomialDegree` and the target of `replaceAll`. The evidence and
the measurements remain valid for the engine that they describe.

**Status.** Proposal. No source, test, contract or issue was changed. This
version replaces the first proposal (letters, and an operator that hides its
variable). The evidence gathered for that proposal is in the
[appendix](#appendix-evidence-from-the-first-proposal).

## The rule

> **An operator that takes a formula is an ordinary call.** `D(e, x)` evaluates
> `e` and `x` as any call evaluates its arguments. `x` must then be a symbol:
> a name that has no value. If `x` has a value, the call is an error.
>
> **A variable that must be separate from the names around it is a function
> parameter**, or the index of a `sum`, `product`, comprehension or loop. It is
> an ordinary local.

There is no third kind of name. No operator hides a value, keeps a coefficient,
or treats a name written alone differently from the same name in a formula.

Formula operators: `D`, `integrate`, `limit`, `series`, `solve`, `NSolve`,
`factor`, `partialFraction`, `coefficientList`, `polynomialDegree`,
`jacobianMatrix`, and the target of `replaceAll`.

| Program | Today | Rule |
| --- | --- | --- |
| `D(3x^2, x)` | `6x` | `6x` |
| `let p = 3x^2; D(p, x)` | `6x` | `6x` |
| `let p = 3x^2; D(p + 1, x)` | `0` | `6x` |
| `let p = 3x^2; integrate(p, x, 0, 1)` | `1` | `1` |
| `let p = 3x^2; solve(p == 12, x)` | not solved | `[2, -2]` |
| `let p = 3x^2; replaceAll(p + 1, Rule(x, 2))` | `3x^2 + 1` | `13` |
| `let a = 3; D(a*x^2, x)` | `2a·x` | `6x` |
| `let k = 7; replaceAll(k + y, Rule(y, 3))` | `10` | `10` |
| `let x = 5; D(3x^2, x)` | `6x` | error |
| `f(x) { D(3x^2, x) }`, `f(5)` | `30` | error |
| same `f`, `f(t)` | `6t` | `6t` |
| `let p = 3x^2; sum(p, x, 1, 3)` | `9x^2` | `9x^2` |
| `let x = 5; sum(3x^2, x, 1, 3)` | `42` | `42` |

A rule pattern stays as written. With `x = 5`, the target `3x^2` is `75`, which
contains no `x`, so `replaceAll(3x^2, Rule(x, 2))` is `75` (today `12`).

### Why not "a variable that is absent from the result is a local"

That rule was discussed before the audit. `solve`, `limit`, `polynomialDegree`
and `coefficientList` give results without their variable, so each would stop
reading a stored formula. The rule here depends on what the operator takes, a
formula or a body to run, and `integrate(p, x, 0, 1)` keeps its present value.

### What follows from it

- Renaming a parameter never changes a result.
- `op(E)` and `let q = E; op(q)` agree.
- In a passed formula, a name that is the operator's variable is that variable
  (`AGENTS.md`, argument rule 3) because both are the same symbol. No renaming
  is needed for it.
- When a value leaves a call, plain substitution in a formula operator is right:
  it binds nothing. Only function literals and indexes need capture-avoiding
  renaming, as in any language with functions.

## Evidence

The rule was emulated on today's engine by writing `evaluate(...)` around the
formula and around the variable. Ten situations were run with 22 operators as
they are today, and with 11 operators in the emulated form.

- `D`, `integrate` (both forms), `limit`, `series`, `solve` and
  `jacobianMatrix`: every situation gave the value of the rule. Each case where
  the variable has a value gave an `incompatible-type` error.
- `replaceAll`: every situation gave the value of the rule.
- `factor`, `coefficientList` and `polynomialDegree` cannot be emulated. They
  keep the `Evaluate` wrapper (`Evaluate(3x^2)`) or stay unevaluated. This
  contradicts `OPERAND-EVALUATION-MODEL.md`, which gives
  `polynomialDegree(x^3*y, Evaluate(v))` as working in a comprehension.
- An undecided `if` in a function, decided after the call returned, gave the
  right derivative in the three programs tried. This is not a test of the
  undecided-branch issues (CE-5221 and others).

**Not tested:** a source prototype, the test suites under this rule, compiled
code, and LaTeX input under the rule.

### Inconsistencies found today

With `let p = 3x^2` and no value for `x`:

| | `op(p)` | `op(p + 1)` |
| --- | --- | --- |
| `D` | `6x` | **`0`** |
| `jacobianMatrix` | **`[[0]]`** | **`[[0]]`** |
| `integrate(…, x)` | `x^3` | **`p·x + x`** |
| `integrate(…, x, 0, 1)` | `1` | **`p + 1`** |
| `limit(…, x, 2)` | `12` | **`p + 1`** |
| `series` | `3x^2` | **`p + 1`** |
| `solve(… == 12)` | not solved | not solved |
| `replaceAll(…, Rule(x, 2))` | `12` | **`3x^2 + 1`** |
| `factor`, `coefficientList`, `polynomialDegree` | right | right |

Other differences:

- A global coefficient is kept (`2a·x`), a parameter or loop index is read
  (`6x`).
- `f(x) { op(3x^2, x) }` at `f(5)`: `D` gives `30`, `integrate` `125`, `series`
  `75`, `factor` `3x^2`, `partialFraction` a number.
- `findRoot(p - 12, [(x, 1)])` is an error when `x` has no value. When `x = 5`
  is set after `p`, it returns `"converged" -> False` with no error.

## Exceptions to remove, keep or decide

| Exception today | Where | Outcome |
| --- | --- | --- |
| Coefficients in a formula keep their names | `ARCHITECTURE.md`, `OPERAND-EVALUATION-MODEL.md` | Remove |
| A formula that is a single name is read, a compound one is not | same, `SCOPING-MODEL.md` | Remove |
| A parameter is read where a global is not | same | Remove |
| The value of the operator's variable is hidden, in about 48 places in 15 files (`withValueShield`) | `ARCHITECTURE.md` | Remove for formula operators. `HoldValues` keeps it |
| Renaming and rebuilding of formulas (`closeFormula`, `renameCapturingIndexes`, `spliceNestedFormulas`, `keepWrittenFormulas`, …) | `SCOPING-MODEL.md`, "The arguments of a call", about 240 lines | Remove what serves formula operators. Keep capture avoidance for literals and indexes |
| Mathematical letters | `7b0f61dd85b0243a87bafed6824b2ca1cbdc280f` | Remove |
| An omitted variable can be a name that has a value | `SCOPING-MODEL.md`, "Binders" | Remove: only a name with no value is a candidate |
| `solve`, `findRoot` and `jacobianMatrix` prepare their inputs in their own ways | `OPERAND-EVALUATION-MODEL.md` | Remove |
| Rule patterns are read as written | same | Keep: a pattern is syntax |
| `Hold`, `HoldValues` | same | Keep: written by the user |
| Unit names are not variables | same | Keep: a separate vocabulary |
| `bind` parameters of a `hold` function | `SCOPING-MODEL.md` | Decide later. `f(e, v) = D(e, v)` needs neither under the rule |
| Stored formulas read names that get a value later (`p` becomes `75`) | engine | Keep. The rule does not need a change here |

`SCOPING-MODEL.md` lists 32 open issues as departures from the argument rules.
Many are about formula operators. None was tried under a source prototype, so
no number of resolved issues is claimed.

## Costs

1. **A variable with a value is an error.** In 201 Epsil files, a text search
   found 198 calls with a written variable, and at most 14, in 7 files, where
   the same file or function gives that name a value. Some of the 14 are false
   matches. LaTeX and host code were not searched.
2. **An unrelated assignment can break a function.** With `g(n) =
   integrate(x^n, x, 0, 1)`, a later global `x = 5` makes `g(2)` an error. The
   function form `integrate(t => t^n, 0, 1)` is not affected. The error message
   must name this form.
3. **The function form is incomplete today.** It works for `NIntegrate`, `ND`
   and `limit`. `integrate(x => x^2, 0, 1)` is a type error,
   `D(x => x^3)(5)` and `solve(x => x^2 - 4)` stay unevaluated. It must work
   before the rule changes.
4. **LaTeX.** `f(x) := d/dx x^3` gives `f(2) = 12` today, and
   `f(x) := \int x^2 dx` gives `f(3) = 9`. To keep both, the parser must
   produce the function form: the derivative of `x ↦ x^3`, applied to `x`. A
   definite integral, a limit and a sum in LaTeX have a local variable in the
   same way. A stored `p` inside such a LaTeX form is then not a formula in the
   local variable: `\int_0^1 p\,dx` is `p`.

## Prototype results

Measured on 28 December 2026 in a temporary worktree at
`0969e5d23018264f7100ca2efcad72714ac23c10`. The prototype is one file of 292
lines, 47 added lines in 11 other files, and covers 12 operators: `D`,
`integrate`, `limit`, `series`, `solve`, `nSolve`, `jacobianMatrix`,
`replaceAll`, `factor`, `partialFraction`, `coefficientList` and
`polynomialDegree`.

**The rule holds with no exception for an operator.** One definition was
missing, and is now R4 below. The counts in this section were taken before R4.

**Application programs.** 50 of 51 programs give the same result, in the same
time (1,181 s today, 1,179 s with the prototype, summed over the programs). The
one that differs, `computational-geometry.epsil`, defines a matrix named `D` and
then calls `D(…)`. Today `evaluate(D(t^2, t))` is an error there, and
`replaceAll(D(t^2, t), …)` calls the library function. The prototype gives the
error in both. The program needs another name for the matrix.

**Programs in the tests.** 1,806 programs that use these operators ran on both
versions. They were written to test difficult cases, so they do not show how
often a user meets a difference.

| Result | Programs |
| --- | --- |
| The same | 1,400 |
| Unevaluated today, a value with the prototype | 102 |
| An error with the prototype, mostly because the variable has a value | 100 |
| `NaN` with the prototype, mostly in `nIntegrate` and `nLimit` | 19 |
| `0` with the prototype | 12 |
| A value today, unevaluated with the prototype | 4 |
| Another value or another form | 165 |
| Random numbers, or a name with no value | 4 |

A sample of each group was read, not every program.

**Code that becomes unused.** The algorithms do not need the old handling of
names when they receive a finished formula. With it switched off inside them
too, 1,860 of 1,865 programs give the same value. Four of the other five draw
random numbers. The last is a defect: with
`function g(p) { D(sum(p*r(x), (x, 1, n)), t) }`, `g(t*x)` gives `0`.

| File | Lines in functions | Lines no longer used |
| --- | --- | --- |
| `quotation.ts` | 3,955 | 2,808 |
| `function-utils.ts` | 17,783 | 1,099 |
| `parameter-lists.ts` | 907 | 375 |
| `prepare-quotation.ts` | 1,100 | 271 |
| `calculus-formulas.ts` | 2,567 | 227 |
| `binding-sites.ts` | 2,235 | 113 |

This compares the functions that ran in each version. It is an estimate of what
can be deleted: nothing was deleted, and a function that these programs do not
reach is not counted. `binding-sites.ts` stays, because `sum`, loops and function
parameters use it.

**Existing tests.** 330 test files with 14,337 tests ran on both versions, and
the 130 files with a changed test ran again after R4. 2,080 tests fail in those
130 files. 168 of them show the error of R4, 591 another type error (mostly a
variable that has a value), 156 `NaN`, and 31 a changed snapshot. A sample was
read, not every test. Two files stopped on the cost of a full evaluation (see
below) and are not counted. Step 6 must check each changed test against the rule.

**The LaTeX reading (R2)** was tested with 120 files. 203 tests fail only in that
run, but some of them show R4, because the files outside the 130 had not run
since R4. Many others only show the new form of the parsed expression.

**What the prototype does not do yet**

- The numeric operators (`nIntegrate`, `nLimit`, `nd`) still use the old
  handling. `function h(p) { nIntegrate(t => D(p, x), 0, 1) }` with `h(x*t)`
  gives `0.5` in both versions, because the `t` of the caller is taken for the
  parameter. They must follow the same rule.
- `N()` of a nested integral with no closed form stays unevaluated when it is
  written in LaTeX: `\int_0^1\int_0^{1-x}\sqrt{x+y^3}\,dy\,dx` is `0.3157`
  today. The numerical integration must accept a function whose value is an
  integral.
- `D((a, b) => a^2*b)` differentiates by the first parameter without a message.
  It must be an error (R5).
- The operand is evaluated in full, so its own cost is paid. `D(sum(xs), j)`
  with 20,000 exact fractions does not finish in the test, and neither does an
  integral of a polynomial of degree 65,536. `sum(xs)` alone has that cost today.
- `limit(binomial(floor(x), 2)/x^2, x, oo)` is `1/2` today and unevaluated in the
  prototype: the evaluated operand has a form that the algorithm does not know.
- Compiled code gave `75` for `D(x^3, x)` in `f(x)` at 5, where the interpreter
  gives the error. It now declines. Compiled code was compared on nine functions
  only.
- An operator with only an asynchronous handler in its operand is not supported.
- An undecided `if` prints a limit without its operands. The value is right.

## Decisions for review

**Approved by the user on 28 December 2026: R1, R2 and R3, and the prototype
(steps 1 and 2 of the plan).**

**Confirmed on 28 December 2026, after the prototype showed the results:** in
LaTeX the variable of a derivative, an integral or a limit is the parameter of a
function, so a stored formula is a constant there. With `p := x^2`,
`\frac{d}{dx} p` is `0` and `\int_0^1 p\,dx` is `x^2`. Write `p(x) := x^2` and
`\frac{d}{dx} p(x)` for `2x`.

- **R1. The rule**, with an error when the variable has a value. Recommended.
  It replaces the two-part rule, and with it the change to
  `integrate(p, t, 0, 1)`.
- **R2. LaTeX produces the function form**, so `f(2) = 12`. Recommended. The
  alternative is one error rule for both syntaxes, which rejects common
  notation.
- **R3. `7b0f61dd8`: revert its `factor` part and its letters.** Recommended
  under R1. This also removes the source of the `assume` regression described
  in the appendix. Not tested on the current source.

- **R4. A function takes no variable. Approved by the user on 28 December 2026.**
  An operator accepts two forms: a formula with its variable, `D(f(x), x)`, and a
  function alone, `D(f)`. `D(f, x)` with a function `f` is an error that names
  both forms, however `f` was defined. Today `D(f, x)` is `10x` for
  `f = z => 5z^2` by its name and `0` for the literal. The rule also settles
  `limit(f, a, 1)`: `a` is the point and `1` the direction.
- **R5. `D` of a function of several variables is an error. Approved by the user
  on 28 December 2026.** `D((a, b) => a^2*b)` does not say in which variable.
  `D(a^2*b, a)` does. `derivative(f)` keeps its present meaning, with an order for
  each argument.

## Contracts that would change

Only after approval:

- `AGENTS.md`: rules 1, 2, 4 and 5 stay. Rule 3 keeps its results and loses its
  status as an exception. State that a formula operator's arguments are
  evaluated as in rule 1.
- `ARCHITECTURE.md`, "Bound variables, free symbols, and assigned values":
  replace. Its general rule and its paragraph on coefficients contradict each
  other.
- `OPERAND-EVALUATION-MODEL.md`: the rows for mathematical variables and
  `ReplaceAll` targets, "Preserving a symbolic result", "Variable lists",
  "Solver inputs".
- `SCOPING-MODEL.md`: "Mathematical letters", "The arguments of a call",
  "Binders".
- Epsil pages on evaluation, calculus and polynomials.

One documented result changes that this page did not list before. A function
written in the call is an ordinary function, so with `g(p) = limit(x => p, 3)`,
`g(x^2)` is `x^2`. "The arguments of a call" gives `9`, and `1/3` for
`nIntegrate(x => p, 0, 1)`.

The canonical MathJSON of an integral and a limit also changes. Today it is a
`Function` with `Limits` that name the variable again. With R4 that is an error:
the limits of a function have no name.

## Plan

Each step can be reverted alone.

| Step | Change | Accept when | Abandon when |
| --- | --- | --- | --- |
| 1 | Prototype in a worktree: evaluate the operands of `D`, `integrate`, `limit`, `series`, `solve`, `factor` before the handler. No special case | the table of the rule holds; differences in the 24 calculus and binding suites are classified; application programs run | one operator needs its own exception to be usable |
| 2 | In the prototype, delete what the rule makes unused; compile the same programs | more code is removed than added; compiled and interpreted values agree | the renaming code is still needed for formula operators |
| 3 | Production: complete the function forms | `integrate`, `D`, `solve` and `limit` accept them, interpreted and compiled | |
| 4 | LaTeX produces function forms (R2) | `f(2) = 12`, `f(3) = 9` | a stored formula in LaTeX is common in real notebooks |
| 5 | Revert the `factor` part of `7b0f61dd8` (R3) | the `assume` program gives `0` and `-1` | |
| 6 | Apply the rule, one operator family at a time, with its documents | suites, applications, compiled values, timing within 3% | |
| 7 | Remove the exceptions in the table, review the 32 issues | | |

**Result of steps 1 and 2:** both conditions of step 1 are met, except that the
differences were classified by kind and sampled. For step 2, the unused code was
measured and not deleted, and compiled code was compared on nine functions only.
Recommended: continue with step 3, and include the numeric operators in it.

**Result of step 3** (in a worktree at `50a6b0036ca3620f9a8cc82d4e483d47290cbc34`,
not yet on `main`): `D`, `integrate`, `solve`, `nSolve` and `limit` accept a function
alone, interpreted and compiled. A function given to `nIntegrate`, `nLimit` or `nd` is
an ordinary function: when a value that it reads has the name of its parameter, each
sample is an ordinary call. 561 test files and the 51 applications have no failure
that the unmodified commit does not have. Eleven older test files changed their
expected values. To integrate a formula with several names, the user now writes
`nIntegrate(evaluate(k*G), 0, 1)`: these operators have no way to name the variable
of a formula.

## Alternatives

| Rule | Main objection |
| --- | --- |
| Local repairs of the present rules | 32 open departures in one section, and wrong zeros by design |
| The operator hides its variable (first proposal) | Keeps `D(3x^2, x)` = `6x` at `x = 5`, and needs hiding, letters, and an environment for undecided branches |
| Every operator variable is a local | `D(p, x)` is `0` for a stored `p` |

**The strongest argument against the recommendation** is cost 2: a function that
uses the written form depends on a global having no value, so adding a line to a
notebook can break a function that worked. Hiding prevents this. The answer is
that it fails with an error and not with a wrong value, and that the function
form has no such dependency.

# Appendix: evidence from the first proposal

The sections below were written for the superseded proposal. Their measurements
stand. Their recommendations, the names D1 to D7, and references to "rule 2",
"rule 5" or "the table of section 2" refer to that proposal.

## 4. Assessment of the current design

**Where information is lost.** At `D(e, x)` the operator knows which variable
`x` is and which names are ordinary. Today the operand is kept as text, so this
is recovered later: when a call returns, when an argument is substituted, when
a branch is decided and when a value is read. Each of those walks has to decide
again whether a spelling is the variable, a coefficient, a name of the caller
or a name of a called function.

**Size of the recovery code** (lines, measured on the syntax tree):

| Function | Lines | File |
| --- | --- | --- |
| `snapshotRunVariables` | 1064 | `function-utils.ts` |
| `closeFormula` | 398 | `function-utils.ts` |
| `renameCapturingIndexes` | 359 | `quotation.ts` |
| `formulaParts` | 309 | `prepare-quotation.ts` |
| `bindingKeyedSubs` | 294 | `function-utils.ts` |
| `heldUnreadCallerLocal` | 175 | `function-utils.ts` |
| `spliceNestedFormulas` | 154 | `quotation.ts` |
| `rewriteQuotedOperand` | 116 | `quotation.ts` |

They also serve quotations and closures, so they are not all removable.

### Commit 7b0f61dd8

*Right:* a letter is a symbol in a read-only scope, so ordinary code cannot
find a value for it. `evaluate` is the one operation that opens it. Both agree
with rules 3 and 6.

*Not general:* the operand must be a scalar polynomial made of five arithmetic
operators. Outside that set, `x` is inserted (the `sin` and list rows above).
A user cannot predict the boundary from the language.

*Missing:* a letter has no facts or type; `compile` refuses every value with a
letter, including `D(x^3,x)` in a prototype where that result has one; a letter
is not equal to its own MathJSON round trip.

*Wrong:* a letter and the name of the same spelling stop cancelling when an
assumption is made about that name (D7). This breaks
rule 4.

*Verdict:* **retain** `mathematical-scope.ts` and the `Evaluate` change;
**redesign** the `factor` eligibility by rule 2; repair the regression first.

### The failing suites

The record of the earlier trials gives totals (197 tests in 16 suites, 9 in 3)
and not the test names, so they cannot be reclassified one by one. The
prototype was run on 24 suites that concern calculus, scopes and quotation.

| Version | Tests that differ from today | Tests run |
| --- | --- | --- |
| Operand rewritten, unbound names become letters | 770 | 3014 |
| Variable holds its letter, unbound names unchanged | 597 | 3014 |
| Only: names of an undecided branch replaced at once | 94 | 4067 |

The totals are for 23 suites: one of the 24, with 1053 tests, did not finish in
the first two versions. Its last
logged operand is the sum of a long list. Today `D(sum(xs), j)` does not
compute the sum. `sum(xs)` for the 20,000 exact fractions of that suite does
not finish in 40 s today either.

A random sample of 50 of the 597, classified by hand:

| Class | Sample | Example |
| --- | --- | --- |
| Intentional change (D1, D3) | 21 | `6` expected, `2x` given |
| Undecided branch: the prototype loses a variable | 10 | `3/2` expected, `8` given |
| Declined before, computed now; values not all checked | 7 | `limit(ap(g,2),x,3)` |
| Point type or shape lost by the prototype | 3 | `(0,0)` expected, `0` given |
| `NaN` from a numerical operator that was not adapted | 3 | `nIntegrate` |
| Same value, other form | 1 | `2x(y+1)` and `2xy+2x` |
| Not classified | 5 | |

In the terms of the request:

- *Tests that encode undesirable behaviour:* at least one pins a wrong value.
  `parameter-lists.test.ts`, "the witnesses" (CE-4431), expects `k/t^2` for
  `h(k*t)`; the derivative is `-k/t^2`.
- *Loss of a necessary binding:* the ten undecided branches. This class is a
  real obstacle, not a historical expectation.
- *Mathematical errors in the prototype:* `replaceAll(D(x^2,x), Rule(x,2))`
  gives `2x` and must give `4`, because its `ReplaceAll` does not match a rule
  name with a letter; a mixed partial of a stored `x*y` gives 0 and must give 1.
- *Real loss for users:* a list given to a function no longer pairs with the
  variable of the derivative in its body. `f(p,t) = D(t^2*max(...p), t)` at two
  lists gave `[8,16]` and gives `8t`. `evaluate` in the body is the
  replacement, and is not verified for lists of points.

### Application programs

Under the first version of the prototype, 19 programs of
`test/epsil/applications` were run unchanged. Fifteen pass all their checks.
The others:

- `tensor-calculus`: 30 of 145 checks fail (none today), and it takes 64 s
  where it takes 29 s. The program makes assumptions about its coordinates. The
  one value that was traced has the cause of the regression in D7: `r/r` and
  `r - r` are not reduced. The other 29 were not traced one by one. Most of the
  additional time is consistent with the larger expressions that result (47% of
  the run is in `simplify`), which is not proved until the cause is repaired.

- `analysis-notebook`: 4 of 123 checks fail. Two need facts about letters
  (`assume(u > 1)`). Two concern the error of a Taylor polynomial and are not
  explained; a smaller program with the same expression is right.
- `engineering-units`: 1 more check fails than today, for the same facts.
- `mathematical-physics`: 2 of 159 checks do not run, because the prototype
  passes expressions as JSON and a name such as `θ` does not survive.

Nine of the programs, including these four, were run again under the
recommended version, with the same results.

Facts about letters are therefore a condition for the design, not a later
improvement.

### Undecided branches

Replacing the names of a branch by their values when the condition is found
undecided gives the right value for the witnesses of CE-5221, CE-5223, CE-5249
and CE-5251, with no list of operators. It is still the wrong mechanism:

- `[c*n for n in 1..3]` with the argument `n` gives `[1,4,9]` in place of
  `[n,2n,3n]`, unless inserted names are letters.
- `integrate(f(1), (x,0,1))` with a local `f = z => z+x` gives 3/2 when the
  condition is known and 8 when it is decided later. The text no longer says
  that the `x` of `f` is the variable of `integrate`.

The branch has to keep its environment, not its values. The engine already has
activations and closures for this. That design was not tried.

## 5. Implementation alternatives

| Alternative | Gives rules 1–6 | Main cost |
| --- | --- | --- |
| A. Simplify the current walks | no: the information is still lost first | low risk, small gain |
| B. **Letters, with the variable holding its letter during the operand** | yes, for the prototyped operators | facts, types and compilation of letters |
| C. Shared mathematical scope with rewriting of the operand | yes, but a called function that reads the variable is missed: `D(f(3),x)` gives 0 | one walk per operand |
| D. Explicit environments on every expression | yes, and undecided branches | every node or value retains a scope; largest change |
| E. Identity on each occurrence | yes | every construction and rebuild carries it; `toString`, JSON and matching need it back |
| F. No letters: results are quoted, `evaluate` releases | yes for storage | `p+1` and `D(p,x)` must enter quotations everywhere |

**Preferred: B**, and an environment only for an undecided branch (the part of
D that is needed). B uses two mechanisms that exist: the read-only scope of
`7b0f61dd8`, and `withValueShield`, which already hides the value of a variable
during an operation.

**Binding, canonicalization, evaluation.** B needs no separation of binding
from canonicalization. The operand is bound where it is written, evaluated once,
and the result has no binding left to repair.

**The strongest argument against B.** It evaluates the operand *before* the
operator sees it. Four things follow:

- An operator loses the written form. `D(log_2(x^2), x)` gives
  `2 sign(x)/(|x| ln 2)` where it gave `2/(x ln 2)`.
- An operand that is expensive and irrelevant is computed, as the long sum.
- "The variable holds its letter" is dynamic. A lazy list or a closure that
  leaves the operand and reads the variable later sees its program value. The
  shield must cover it or the value must be read before the shield ends.
  Interleaved asynchronous evaluations need the state per evaluation.
- If undecided branches still need an environment, much of
  `snapshotRunVariables` stays, and the gain in code is smaller than the table
  suggests.

The argument for B in spite of this is that the first three are visible and
local, and the current failures depend on spelling, storage and timing.

**Costs.** On five small programs (recursion, a loop, 150 derivatives, 60
integrals, a sum of 120 terms) the medians of the prototype are within or near
the spread of two runs of today's engine (for example 80 ms against 74 and
99 ms). These programs make no assumptions. `tensor-calculus` takes about twice the
time (section 4), and that has to disappear with step 1. Memory was not
measured.

- *Ordinary code:* no walk; a letter is found only by code that reads symbols.
- *Sharing:* a finished value contains no scope, so it can be shared between
  calls. Today a closed result can retain the scope of its call.
- *Invalidation:* a finished value does not depend on program values. It
  depends on facts about its letters.
- *Assumptions:* today they are found through the definition of a name. A
  letter needs the same facts by spelling, and the comparison of a letter with
  the name must not depend on whether a fact exists.
- *Synchronous and asynchronous:* one preparation step and one operator step
  for both. The prototype did not adapt the asynchronous read of an unbound
  name, and the two routes differ there.

## 6. Inventory

**Remove** after the operators have moved (each one to be confirmed by the
absence of callers):

- lists of operators: `TRANSFORMING_OPERATORS`, `POLYNOMIAL_OPERATORS`,
  `TABLE_ITERATORS`, `writtenVariables`, `readsUnboundNames`;
- repair of names around an operator: `solverApartFromCallees`,
  `renamedApartFromCallees`, `apartFromCallees`, `rebindEscapingBinderResult`,
  `calculusNodesAtValues`, `atReplacedVariables`, `freeNamesOfOthers`,
  `foldReplacedValue`;
- `isScalarPolynomial` and the arithmetic walk of `7b0f61dd8`;
- the coefficient mode of `withValueShield`.

The functions above, without the shield, are about 600 lines. This is a count of
candidates, not a measured reduction.

**Possibly remove**, depending on undecided branches: `closeFormula`,
`renameCapturingIndexes`, `keepWrittenFormulas`, `rebindWrittenFormulas`,
`carryParameterFormula`, `spliceNestedFormulas`, and most of
`snapshotRunVariables`.

**Retain:** activations, closures, writes to captured variables, module views,
`Hold` and quotation, rule predicates, `mathematical-scope.ts`, `Evaluate`.

**Introduce:** one preparation function shared by the operators that name a
variable; facts and a type for a letter; letters as inputs of a compiled
function; an environment for an undecided branch.

## 7. Issue coverage

"Demonstrated" means that the witness gave the expected value in the prototype.

| Issue | Result |
| --- | --- |
| CE-4237 element of a stored list | demonstrated |
| CE-4693 series of a call | first program demonstrated |
| CE-5185 function given by name | first program demonstrated; in an undecided `if`, still 0 |
| CE-4951 derivative in a stored rule | gives `2x`; the issue expects 6. Intentional change |
| CE-5221, 5223, 5249, 5251 | right values, with a mechanism that is rejected above |
| CE-5301 | first witnesses right, with the same mechanism; the last one gives `2x`, not `2(x+1)` |
| CE-5253, 5255 | not changed |
| CE-5101 | not changed; rule 5 needs a decision about functions in a list |
| CE-4092, 4707, 4963, 5259, 5331 | not tried; no claim |

A common cause is demonstrated for CE-4237, CE-4693 and the first part of
CE-5185: the operand is analysed as text before its values are known.
For the undecided branches a common cause is plausible: the names are resolved
after their variables have gone. A common *fix* is not demonstrated.

## Limits of this investigation

- The prototype changed `D`, `Integrate`, `Limit`, `Series`, `Solve` and the
  undecided `if`. It passes expressions as JSON, which loses types.
- 24 suites and 19 application programs were run, not the full suite. No type
  check, compiled comparison or memory measurement was made.
- One suite did not finish, and 5 of the 50 sampled differences are not
  classified.

## Result of step 3, after the merge

Measured on 28 and 29 December 2026. This replaces the earlier results of step 3 in the
plan above: a formula with several names now names its variable,
`nIntegrate(k*G, (x, 0, 1))`. The operators of
[Operators that expect a function](../SCOPING-MODEL.md#operators-that-expect-a-function)
follow the rule. The gaps that remain are listed there.

- **Existing tests.** The first complete merge
  (`f617a301355119bd66e92f1079eb025c2863b5fa`) made 1,833 of 13,051 tests fail, in 161
  files. Most of them recorded results of the earlier rules. The update of the tests
  changed 145 files and removed more than it added (4,515 lines added, 11,009
  removed): many tests of a repair of names became one test of the rule. 278 failures
  that the update left were defects of the engine. Two reviewers who did not write the
  updates checked 143 of the files.
- **Rest of the suite.** 59 of about 105,000 tests failed in the other files. At the end, all
  of the 120,025 tests of the suite pass.
- **Application programs.** 51 of 51 give the same results as before
  (`b359163a329760e65d37dde0cd23f2d25cb96a27`).
- **Guides.** The examples of the Compute Engine guides and of the library reference on
  cortexjs.io were run before and after the change. At least 13 of them give another value:
  all follow from the rule, except one (a `solve` over an interval, reported as a
  defect).
- **Issues.** Of the 32 issues that the scoping model listed as defects of the earlier
  rule, the witnesses of 6 still give a wrong value: CE-4925, CE-5175, CE-5177, CE-5181,
  CE-5183 and CE-5347. The other witnesses give the value of the rule, or have no value
  or an error by the rule. CE-5445 is also solved.
- **Step 5** is done: the mathematical letters are removed, with the part of `Evaluate`
  that opened them.
- **Removal of the old code.** Against `65a893b3d835a1bdcdc728b6ddb30e8b7cfeb8c2`, the
  TypeScript of `src/` has 5,733 lines added and 16,031 removed, and the tests 8,178 added and
  12,029 removed. The largest reductions are in `quotation.ts`, `calculus-formulas.ts`,
  `integrate.ts`, `calculus.ts`, `function-utils.ts` and `prepare-quotation.ts`. The
  functions to remove were found with the coverage of 217 test files of calculus. What is
  left of the quotation code serves `hold` functions, macros, rules and `Hold`.
- **Review.** Three reviewers who did not write the code ran about 1,200 programs on the old
  and on the new engine. They found wrong or lost values that no test showed (a name in a
  branch that is not decided, the limit of a list, a binder of a `bind` parameter, a function
  held by a parameter). Each fix has a test in
  `test/epsil/operators-that-expect-a-function.test.ts` or
  `test/epsil/operators-in-calls.test.ts`.
