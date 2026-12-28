# Semantics of mathematical expressions

27 December 2026 · Design investigation, for review

**Status.** Proposal. No source, test, contract or issue was changed. The
decisions in [Decisions for review](#decisions-for-review) come first; the
[plan](#8-plan) starts only after them.

**Summary.**

- Names in an operand are read as in any other code. The exception is a name
  that the operator takes as its variable: while the operand is evaluated, that
  variable holds its *letter*, a value with no program binding. The result is a
  finished value.
- This gives every derivative and factorization example of the request, and
  removes the lone-name exception and the rule that depends on whether a
  coefficient has a value.
- It does **not** give the `replaceAll(k+y, Rule(y,3))` → `k+3` example. That
  needs a second rule for one operator, or `HoldValues` in the program.
- A prototype supports the rule for the calculus operators. It does not support
  a claim that the whole family of undecided-branch issues disappears.
- Commit `7b0f61dd85b0243a87bafed6824b2ca1cbdc280f` (below: `7b0f61dd8`): keep
  its letters and its explicit `evaluate`; replace its eligibility test for
  `factor`. It also introduced a regression with `assume` that needs a fix
  whatever is decided ([D7](#d7-commit-7b0f61dd8)).

Terms: a **letter** is a mathematical variable. It is identified by its
spelling and has no program binding. A **program name** is a lexical binding: a
global, a parameter, a local or an index.

## Decisions for review

Each one can be answered alone. The recommendation is first.

### D1. Are coefficients read, or kept as names?

`let a=5; let x=3; D(a*x^2, x)`

- **Recommended: `10x`.** `a` is ordinary code and is read. `x` is the variable
  of `D`. To keep `a`, write `D(HoldValues(a*x^2), x)`.
- Alternative: `2a·x`. Every name of a compound operand stays a letter, and a
  lone name supplies its value.

The alternative is the convention under discussion. It fails as a general rule:

- In a function, `D(a*x^2, x)` called with `a = 3` would return `2a·x`. The
  result then contains the name of a parameter, so renaming a parameter changes
  the result. Today a parameter is read there and a global is not.
- `let q = E; op(q)` and `op(E)` differ. `let p=x^2` gives `D(p,x)` = `2x` and
  `D(2*p,x)` = `0` today.
- In the 52 application programs, `Simplify` has 200 operands that contain a
  program name outside `evaluate`, and 57 inside. `simplify(actual - expected)`
  needs the values.

### D2. What does `replaceAll(k+y, Rule(y,3))` give when `k = 7`?

- **Recommended: `10`**, the same rule as D1. `replaceAll(HoldValues(k+y),
  Rule(y,3))` gives `k+3`.
- Alternative: `k+3`, as in the request. `ReplaceAll` then quotes its target.

This is the one example of the request that the recommendation does not meet.
Quoting has a cost: `let t = k+y; replaceAll(t, …)` gives 10 and
`replaceAll(k+y, …)` gives `k+3`. In the application programs no `ReplaceAll`
target contains a program name outside `evaluate`, and 45 contain one inside,
so authors already ask for the values. Those programs were adapted to today's
rule, so this is weak evidence. If `k+3` matters most, take the alternative: it
affects one operator and changes nothing else here.

In both cases the names written in the pattern of an inline rule are letters
in the target: `let x=3; replaceAll(x^2, Rule(x,5))` is `25`, as now.

### D3. A function whose body is a derivative in its own parameter

`f(x) := d/dx x³`, then `f(2)`

- **Recommended: `3x²` in Epsil**, as the request says for `f(5)`, **and `12`
  for a definition written in LaTeX**: the parser puts `Evaluate` around a
  derivative or an indefinite integral that is the body of a definition.
- Alternative A: `3x²` in both. A mathematician reads the LaTeX line as 12.
- Alternative B: `12` in both, which rejects the `f(5)` example.

`h'(2)` and `F(x) = ∫₀ˣ t² dt` are not affected (12 and 9 in the prototype).

### D4. Is an unbound name a letter for good?

`let r = x+3`, and later `let x = 7`

- **Recommended: `r` stays `x+3`**, and `evaluate(r)` is 10. Otherwise two
  values that print the same (`x+3` from a sum, `x+3` from a derivative) behave
  differently.
- Alternative: `r` reads `x` when `x` gets a value, as now.

This is independent of D1 and has its own cost: a stored undecided `if` no
longer resolves when its condition gets a value. It needs `evaluate`. A
notebook that defines a name in a later cell sees the change. Do it last, or
not at all.

### D5. Do `Sum` and `Product` name their variable as `integrate` does?

With `p = x²`, `sum(p, (x,1,3))` gives `3x²` and `integrate(p, (x,0,1))` gives
`1/3`.

- **Recommended: yes**, so the sum is `14`. A comprehension, `map`, `for` and a
  function literal stay program binders.
- Alternative: keep `Sum` as a program loop.

### D6. How far does `evaluate` reach?

- **Recommended:** it gets the value of its operand, then gives each letter the
  value that its spelling has at the request, once. It enters literal lists and
  records, enters a lazy collection when an element is read, and never enters a
  function value.
- Alternative: a collection needs `map(evaluate, …)`.

### D7. Commit `7b0f61dd8`

With `assume(r > 0)` and `let p = factor(r^2-1, r)`, `p - (r-1)*(r+1)` stays
unfinished and `expand(p) - r^2` gives `-r^2 + r^2 - 1`. The parent commit
(`618c904ee4de15c6ce460a35f6a51dacf0809738`) gives `0` and `-1`. The assumption
gives the name `r` a definition, a letter has none, and the two no longer
compare as the same symbol.

- **Recommended:** keep the letters and `evaluate`, repair this case first
  (step 1), and redesign the `factor` part in step 2.
- Alternative: revert the `factor` part now. Choose this if a release comes
  before step 1, or if D1 is rejected.

## 1. Language specification

This section does not depend on the implementation.

**Kinds of things.**

| Kind | Example | Reading it | `evaluate` |
| --- | --- | --- | --- |
| Program expression | `a*x^2` in code | runs it | gives its value |
| Mathematical value | the `3x²` that `D(x^3,x)` returns | gives it back | gives its letters their values |
| Function value | `x => p + x` | gives it back | unchanged |
| Quoted syntax | `Hold(D(t^2,t))` | gives it back | unchanged; `ReleaseHold` runs it |
| Deferred computation | an undecided `if`, a lazy list | continues if it can | asks it to continue, then opens the answer |

A mathematical value is distinguished by what it contains, not by a wrapper: a
value whose free names are letters. A number is one with no letters.

**Rules.**

1. *Names are read.* An operand of any operator is evaluated in the place where
   it is written. Globals, parameters, locals and indexes behave the same.
2. *A named variable holds its letter.* An operator that names a variable (`D`,
   `integrate`, `limit`, `series`, `solve`, `factor(e, x)`, the polynomial
   operators) evaluates that operand while the variable visible at the operator
   holds its letter. All code that reads **that** variable sees the letter,
   including a local function. Another variable with the same spelling is not
   affected. If no variable is visible, the name is the letter already.
   Bounds, points and orders are read normally.
3. *Results are finished.* Storing, returning, indexing, passing and adding a
   mathematical value never looks up its letters and never runs its operand
   again.
4. *Same spelling, same letter.* The operand of an operator matches its
   variable with the letters of a value it receives. `f(p) = D(2p, x)` and
   `f(x^2)` give `4x`.
5. *Program binders do not capture letters.* A parameter, local or index is
   never the letter of the same spelling: `g(p) = (x => p+x)`, `g(x^2)(3)` is
   `x²+3`.
6. *`evaluate(e)`* gets the value of `e` once, then reads the program variable
   of each free letter, in the scope of the request. What a value brings in is
   not opened again.
7. *`HoldValues(e)`* is the opposite request: the assigned names of `e` are
   letters while `e` is evaluated.
8. *Rules.* The names of a pattern are letters. The replacement is ordinary
   code, read when the rule is made, in which the names of the pattern are
   letters. A condition that needs a match runs at the match.
9. *Automatic reduction* is exact and has no effects: `x+x` → `2x`, `cos(0)` →
   `1`. It calls no program function and reads no variable. `N` approximates
   the numbers and leaves the letters.
10. *An undecided `if`* is a computation that has stopped. The names of its
    branches denote the variables of the place where it was written.

**Assumptions and types.** `assume` states facts about a letter, by spelling.
The type of a letter is the declared type of the name when it was made a
letter, or unknown. A fact about a program value is not a fact about the letter.

**Equality.** Letters compare by spelling. `p == 3*x^2` with `x = 5` compares
`3x²` with 75 and is the equation `3x² == 75`. Compare with
`HoldValues(3*x^2)`.

**Serialization.** MathJSON writes a letter as a symbol. Reading it back as a
program expression reads the name. A host that needs the value back asks for
symbols to be read as letters. Two bound names that would collide are renamed
at output.

**Compilation.** The letters of a value that the host compiles are the inputs
of the compiled function. Inside a program, a letter used where a number is
needed declines.

**Remaining trap.** `function h(x) { let p = x^2; D(p, x) }` gives `0` in every
model considered, because `p` was computed from the parameter. A warning can
name it.

## 2. Decision table

"Today" is `985033dd5`. "Prototype" is the result of the recommended rules in
an isolated worktree. Results are the same in the synchronous and asynchronous
evaluation unless noted.

| Program | Today | Recommended | Prototype |
| --- | --- | --- | --- |
| `let x=5; let p=D(x^3,x); [p, p+1, D(p,x), evaluate(p)]` | `[75, 76, 0, 75]` | `[3x², 3x²+1, 6x, 75]` | same |
| then `x=10; [p, evaluate(p)]` | `[75, 75]` | `[3x², 300]` | same |
| `function f(x){D(x^3,x)}; [f(5), f(10)]` | `[75, 300]` | `[3x², 3x²]` | same |
| the same with `evaluate(D(…))`, `f(5)` | `75` | `75` | same |
| `let k=7; let p=replaceAll(k+y,Rule(y,3)); [p,p+1,evaluate(p)]` | `[10, 11, 10]` | `[10, 11, 10]` (D2: `[k+3, k+4, 10]`) | `[10, 11, 10]` |
| `let x=5; let p=factor(x^2-1,x); [p, evaluate(p)]` | `[(x-1)(x+1), 24]` | same | same |
| `let x=5; factor(sin(x)^2-1, x)` | `(-1+sin 5)(1+sin 5)` | in `x` | not adapted |
| `let x=5; factor([x^2-1, x^2-4], x)` | `[24, 21]` | in `x` | not adapted |
| `a=5, x=3`: `[D(a*x^2,x), D(evaluate(a)*x^2,x), evaluate(D(a*x^2,x))]` | `[2a·x, 10x, 2a·x]` | `[10x, 10x, 30]` | same |
| `function f(p){D(2*p,x)}; f(x^2)` | `4x` | `4x` | same |
| the same with a global `x=5` | `0` | `0` (the argument is 25) | same |
| `function g(p){x => p+x}; g(x^2)(3)` | `x²+3` | `x²+3` | same |
| `[D(k*x^2,x) for k in 1..3]` | `[2x,4x,6x]` | same | same |
| `[D(x^2,x) for x in 1..3]` | `[2,4,6]` | `[2x,2x,2x]` | same |
| `x=5; p=x^2; q=D(x^3,x); [p,q,p+q,evaluate(q)]` | `[25,75,100,75]` | `[25, 3x², 3x²+25, 75]` | same |
| `let p=x^2; [D(p,x), D(2*p,x), D(p+0,x)]` | `[2x, 0, 0]` | `[2x, 4x, 2x]` | same |
| `let x=5; f(a)=a*x^2; D(f(3),x)` | `6x` | `6x` | same |
| `function g(x){let f = z => z+x; D(f(1)*x,x)}; g(7)` | `15` | `2x+1` | same |
| `D(tick()*x^2, x)` stored, then read twice | runs `tick` at each read | runs it once | once |
| `function h(p){let k=t^2; D(p/k,t)}; h(c*t)` | `c/t²` | `-c/t²` | same |
| `let xs=[1,2,3]; D(xs[2]*x^2, x)` | an unfinished `At(Map(…))` form | `4x` | same |
| `D(x^2,x)+t` over an endless list, first two | numbers at `x=5` | `[2x+1, 2x+2]` | same |

`c/t²` in the `h(c*t)` row is wrong: `D(c*t/t^2, t)` gives `-c/t²` today.

Held-out programs were written, with predictions, before the prototype ran.
The predictions held except for three: `HoldValues` had to return letters (now
rule 7), `EvaluateAt` was not adapted, and `if p > 3` with `p = 2x` gives a
symbolic `if` where an error was predicted.

## 3. Principles, recommendations, open questions

**From the request, kept:** a mathematical expression is a value; its letters
are independent of program bindings; explicit evaluation interprets them.

**Recommended, not agreed:** D1 to D7 and rule 2 in the form "the visible
variable holds its letter".

**One correction to the starting principle.** "Expressions do not implicitly
acquire program values" holds for values. It cannot hold for the text of an
operand, because the operand is program code until it is evaluated.

**Open:**

- How an undecided branch keeps its variables ([below](#undecided-branches)).
- Whether an effect in an operand of `D` needs a warning now that it runs once.
- The conversion that a host uses to read MathJSON as letters.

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
assumption is made about that name ([D7](#d7-commit-7b0f61dd8)). This breaks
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

## 8. Plan

Each step is one change that can be reverted alone. Steps 1 to 3 need D1, D3
and D7. A changed expectation in a test is listed with its class, as in
section 4; a snapshot is not updated to hide a difference.

| Step | Change | Accept when | Abandon when |
| --- | --- | --- | --- |
| 0 | Record the approved rules as executable examples, outside the current suites | the table of section 2 runs and fails only where expected | |
| 1 | Facts, declared type and compilation inputs for letters; repair of the D7 regression | the D7 programs give `0` and `-1`; `compile(D(x^3,x))` works; then, with the prototype of step 3, `tensor-calculus` passes 145 checks in about its time of today | letters need a second copy of the assumption system |
| 2 | `factor(e, x)` by rule 2; remove its eligibility test | the `sin` and list rows are in `x`; no application check is lost | the written form is needed for more than a few operands |
| 3 | `D`, then `integrate`, `limit`, `series`, `solve`, `EvaluateAt` and the numerical operators, synchronous and asynchronous together | rows of section 2; no wrong finite value; mixed partial is 1; `replaceAll(D(x^2,x), Rule(x,2))` is 4 | a lazy value or an interleaved evaluation reads the wrong variable and the shield cannot cover it |
| 4 | Remove the lists and repairs of section 6 | the code removed is more than the code added in 1–3 | it is not: then revert 3 and keep 2 |
| 5 | Trial: an undecided branch keeps its environment | the witnesses of CE-5221, 5223, 5249, 5251, 5301 **and** the two counterexamples of section 4; memory of 10⁴ stored branches measured | it needs a second form of closure, or retains whole calls |
| 6 | D2, D5, D6 | their rows | |
| 7 | D4, unbound names | notebook programs with a later definition reviewed by the user | the user keeps live names |

For every step: the affected suites and the full application set, the
asynchronous route, compiled against interpreted values, a MathJSON round trip,
and a timing on a quiet machine. A change that makes ordinary code more than 3%
slower stops the step.

Before step 3, find the cause of the two unexplained checks of
`analysis-notebook`, and check by hand the values of the class "declined before,
computed now".

## Limits of this investigation

- The prototype changed `D`, `Integrate`, `Limit`, `Series`, `Solve` and the
  undecided `if`. It passes expressions as JSON, which loses types.
- 24 suites and 19 application programs were run, not the full suite. No type
  check, compiled comparison or memory measurement was made.
- One suite did not finish, and 5 of the 50 sampled differences are not
  classified.
