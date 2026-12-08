# CE-1287: the cost of the search for a closed form of a derivative

Status: done. The user approved the design of option (e) on 2026-12-07,
with the recommended answer to each choice, and it is implemented as
`ce.withDerivativeBudget` (commit
`853a6350f5898e1dfe3b69a424e21798df8c27b9`); "As implemented" lists what
differs from the design. CE-1287 is closed (`issues/CLOSED.md`); "Decisions"
at the end has the record. Options (f) and (g) are not started and are not
recorded elsewhere.

## The question

The closed form of a derivative is worth its search when the compiled closed
form is cheaper to evaluate than the numeric derivative, over the evaluations
that the host makes. On JavaScript the numeric derivative is the stencil
`centeredDiffHigherOrder` (`src/compute-engine/numerics/numeric.ts`), which
`_SYS.nd` calls.

## Measurement (2026-12-07)

Commit `2df52a2cda20c375381c5f0d6e779462bd5f8c2a`, the Windows box, load 0, one
`npx tsx` process, a new engine per depth. `f` is the radical
`√(x + √(x + … √x))`. Each time is the least of 7 runs of at least 40 ms over
200 points of `[0.5, 3]`, less the time of the `run()` wrapper (measured on
the compiled expression `x`). The search is
`ce.box(['D', f, 'x']).evaluate()`.

```
depth | nodes f | nodes f' | calls of f | f ns | closed | stencil | stencil / | search
      |         |          | per point  |      | ns     | ns      | closed    | ms
    1 |       2 |        6 |       12.5 |    5 |      7 |     816 |       110 |     12
    4 |      11 |       97 |       12.5 |   18 |     24 |    1016 |        43 |     33
   10 |      29 |     1141 |       12.2 |   44 |     60 |    1284 |        21 |     96
   16 |      47 |     4417 |       12.1 |   73 |     95 |    1659 |        17 |    239
   20 |      59 |     8481 |       12.1 |   89 |    115 |    1827 |        16 |    402
   24 |      71 |    14497 |       12.1 |  106 |    151 |    2026 |        13 |    607
```

The largest relative difference between the two values over the points is
about `1e-6` at every depth.

The compiler shares the repeated subexpressions of the closed form. At depth
20 the closed form has 8,481 nodes, 102 distinct subtrees, and 2,727
characters of JavaScript (375 for `f`); its compilation takes 19 ms.

## What the measurement shows

1. The number of nodes of a closed form does not measure the cost of its
   evaluation. The closed form costs about 1.3 to 1.4 times `f` at every
   depth; the stencil costs 12 calls of `f` and about 0.8 µs of its own.
2. A limit of the form "the closed form has at most c times the nodes of
   `f`" removes closed forms that are 13 to 20 times faster than the stencil.
   This criterion is withdrawn.
3. The search is the cost: 40 to 85 µs for each node of the result, because
   the differentiation builds the result as a tree, with no sharing. The
   saving per evaluation pays it back after about 78,000 evaluations at depth
   10, 235,000 at depth 20 and 324,000 at depth 24. A search that fails pays
   nothing back.
4. Only the host knows how many evaluations a row makes.

Limits of the measurement: one family of functions, one machine, one run.

## Options

- (e) A limit that the host sets for one differentiation, in nodes built
  (deterministic; the host converts it to a time with the figure above). The
  default stays 25,000. A host that draws a row once sets it low and takes the
  stencil; a host that redraws sets it high. Size S to M. It needs a public
  option, so a design of its form (an option of `evaluate()`, a span like
  `ce.withStepBudget`, or an engine setting) and the answer of Tycho.
- (f) The compiler computes `f′(x)` in forward mode: exact, a small multiple
  of the cost of `f`, and no search. `compilation/jet-derivative.ts` records
  that the previous compiler had this lowering ("the jet is 670 B" where the
  closed form of a radical of depth 20 was a 376 KB kernel); the current
  compiler keeps only its size rule, to decline at an order of 3 or more.
  It replaces the stencil, on every target that can run it. Size L, not
  estimated further. Tycho evaluates the derivative before it compiles
  (`lowerDerivatives` in `tycho/src/plot/ce-compile.ts`), so it would have to
  leave the node to the compiler.
- (g) The differentiation shares its subexpressions (the note in
  `symbolic/derivative.ts`, at `MAX_DERIVATIVE_NODES`). The result of depth 20
  has 102 distinct subtrees, so the work could follow that number. It changes
  the form of the results of `evaluate()`. Size L, a design.

(e) bounds the loss now. (f) or (g) removes the trade between the search and
the stencil.

## Tycho's answer (session tycho-desk, 2026-12-07)

The figures and views below are estimates of that session from the Tycho
source. They are not user decisions, and no census was run.

Evaluations of a row over its life:

- A row compiles once. A slider step does not compile again.
- One cold frame of a line row makes about 2,000 to 7,000 compiled calls at
  800 pixels. A frame is cold after a zoom, a resize, a change of the
  function, and each change of a slider or an animation value. A pan reuses
  the samples.
- A static row makes about 10,000 calls in its life, below the 78,000 of
  depth 10: its search is not paid back. A row that reads a slider makes
  100,000 to 400,000 calls a second during a drag or an animation: the search
  is paid back in one or two seconds, and the stencil would take about 6 ms
  of a 16 ms frame where the closed form takes 0.3 ms.
- A GLSL row has no stencil: the choice is the closed form or no GPU band.

For option (e):

- A successful search of some hundreds of milliseconds is acceptable at the
  opening of a document; the limit matters for the search that fails.
- A limit in nodes agrees with a standing rule of Tycho: wall-clock time
  must not decide how a row is drawn, and a time limit stays only as a hang
  guard. Tycho would replace its 1000 ms span by the limit. That change needs
  its own decision.
- The form that suits Tycho is a span, like `ce.withStepBudget`:
  `ce.with…({ nodes, label }, fn)`. It nests (one limit for a node inside one
  for a row), and it reaches a differentiation inside a called function,
  which an option of `evaluate()` may not. An engine setting is the worst
  form.
- A spent limit must differ from "no closed form": a `CancellationError`
  with its own `cause` and the label of the span, and no partial result
  returned as a value.
- The count must be the same on every machine, and either comparable from
  one release to the next or documented as sized again at each release.
- The limit cannot differ by target in Tycho: it lowers the derivative once,
  before a target is chosen. After a refused search, JavaScript must give the
  stencil for `D` and for `Apply(Derivative(f, 1), x)`; GLSL and interval-js
  may decline. A cap for GLSL, if one is needed, belongs on the size of the
  emitted code.
- Tycho would size the first value so that every corpus row that closes
  today still closes (39 of its 688 Desmos states hold a derivative), once a
  build with the option exists.

For option (f):

- Tycho records that its evaluation before the compile is no longer
  necessary, and has a roadmap row to remove it after a corpus measurement.
- The inputs of a compiled function keep a slider variable free: with
  `a := 3` and `f(x) := a x^2`, `f'(x)` compiles to `((2 * _.a) * _.x)`
  (probed by tycho-desk on CE 0.210.2 and on CE 0.213.0, with the same
  result on javascript, interval-js and glsl).
- Tycho would need from a forward mode: every target, or a closed form on
  the targets without it; orders of 2 and more; the exact derivative of a
  restricted body `D(If(c, e), x)`; the values of the closed form in degree
  mode and for `Arctan2`; a defined result for a `Sum` whose bound reads the
  variable.

## Design of option (e)

User decision 2026-12-07: start (e) as a span with a limit in nodes built,
with the design written first. User decision 2026-12-07: the design below is
approved, with the recommended answer to each of the choices A to E.

### The public members

```ts
ce.withDerivativeBudget({ nodes: 2_000, label: 'row 12' }, () =>
  expr.evaluate()
);
ce.derivativeBudgetSpent; // boolean, read inside the callback
ce.derivativeNodesLeft;   // number | undefined, read inside the callback
```

- Inside the callback, the differentiations build at most `nodes` nodes in
  total. A differentiation that would pass the budget declines, as one that
  passes 25,000 nodes declines today: `D(…)` stays unevaluated, and the
  compiler takes the numeric derivative where it has one (JavaScript, order
  1) or declines.
- `derivativeBudgetSpent` is true once a differentiation declined because of
  a budget of an enclosing span. It tells "too large for the budget" from
  "no closed form".
- `derivativeNodesLeft` is what remains of the innermost budget. A host
  sizes its budget with it: the nodes that a search used are the budget less
  this value.
- Spans nest, and a node counts against every enclosing budget, as a step
  does in `withStepBudget`. One span around a row and one around each
  derivative of the row give the two levels that Tycho has today in time.
- `nodes` is a non-negative safe integer. The callback is synchronous, as
  for `withTimeLimit`.

### The count

- The unit is the count that the differentiation keeps today
  (`differentiationFootprint` in `symbolic/derivative.ts`): the nodes of the
  results it builds, each node once, and the size of each result.
- The count must not depend on what the engine differentiated before. Today
  it does: the memo of node counts (`nodeCountCache`) lives for the process,
  so a node measured by an earlier differentiation is not counted again. The
  change starts a new memo at each top-level differentiation. A first
  differentiation counts the same as today, so no result of a first run
  changes.
- The count is the same on every machine. It is not comparable from one
  release to the next: a rule that builds another form changes it. The
  documentation says to size the budget again at each release, as for steps.

Measured 2026-12-07 on `1ee4fac2d2cd8aa4463cc61823551b2a1d585a63` with the
limit of the differentiator set to each value (a copy of `src`), the Windows
box, load 0. Radical: the deepest `√(x + √(x + …))` whose first derivative
closes, and the time of a decline in a process that has run other
differentiations. Quotient: the nested quotient of depth 5 of this issue, in
a new process.

```
limit  | radical closes | radical declines | quotient of depth 5
       | to depth       | in               | declines in
   500 |  6 (277 nodes) |  41 to  69 ms    |  168 ms
 1,000 |  8 (609)       |  59 to  82 ms    |  253 ms
 2,000 | 12 (1,921)     |  96 to 107 ms    |  511 ms
 5,000 | 16 (4,417)     | 180 to 184 ms    |  492 ms
10,000 | 20 (8,481)     | 392 ms           | 1,618 ms
25,000 | 28 (22,849)    | 1,072 ms (new process, depth 37) | 1,661 ms
```

The time of a decline follows the limit for the radical. For the quotient it
moves in steps: a result is counted after it is built, and the quotient of
depth 5 builds about 74,000 nodes in its last step. The quotient of depth 4
(7,681 nodes) is built in about 0.5 s before a limit of 2,000 or 5,000
refuses it.

### The memo of derivatives

- A decline that a budget caused is not recorded (`withDerivativeMemo()` in
  `library/calculus.ts`, `memoizedDerivativeResult()` and
  `memoizedPartialDerivative()` in `symbolic/derivative.ts`), as a decline
  inside another differentiation is not recorded today. The same derivative
  then closes outside the span.
- A closed form found inside a span is recorded as today. A recorded closed
  form is served inside a span and costs no node. A decline recorded at the
  default limit is served inside a span: it is a decline at every lower
  limit.

### Choices, each with the recommended answer first

- A. A spent budget: (1) the differentiation declines and
  `derivativeBudgetSpent` says why (recommended: a compilation inside the
  span still gives the numeric derivative, and an expression with two
  derivatives keeps the one that closed); (2) it throws a
  `CancellationError` with its own `cause`, as a spent step budget does
  (the form tycho-desk asked for: no partial result can be read as a value).
- B. The budget: (1) one total for the span (recommended, it nests); (2) a
  limit for each differentiation.
- C. A budget above 25,000: (1) has no effect, the limit of 25,000 stays
  (recommended: `symbolic/derivative.ts` records declines of 17 to 85 s at
  100,000); (2) raises the limit.
- D. The names: `withDerivativeBudget`, `derivativeBudgetSpent`,
  `derivativeNodesLeft`.
- E. A count inside the expansion of a product, which would make the
  quotient follow the limit: (1) not in this change; measured and proposed
  alone if the steps above matter to a host (recommended); (2) in this
  change.

### The change

`symbolic/derivative.ts` (the limit read from the span, the memo of counts,
the charge), `index.ts` and `types-engine.ts` (the three members, declared on
`IComputeEngine`), the frame of `_withBudget()`, the three memos above,
tests, the guide of the site that describes `withTimeLimit` and
`withStepBudget`, `CHANGELOG.md`. Size M.

Tests, all on counts: the radical of depth 12 closes with 2,000 nodes and
declines with 1,000; the flag; two nested spans; a decline in a span, then
the closed form outside it; the same count on a second run.

Not in this change: Tycho's use of the span, which needs its own decision
there. tycho-desk offered to size the first value on the 39 corpus states
with a derivative, on a build that has the span.

### As implemented

Code: `DerivativeBudget` in `common/interruptible.ts` (a field of the
deadline frame, with a chain of parents as `AllocationBudget` has), the
three members in `index.ts` and `types-engine.ts`, the charge in
`symbolic/derivative.ts`, the count `derivativeBudget` in
`boxed-expression/store-guard.ts`. Tests:
`test/compute-engine/calculus/differentiation/with-derivative-budget.test.ts`.

What differs from the design above:

- The charge. A differentiation takes from the budget the nodes it
  measured, or the size of its largest result when that is more. The nodes
  measured alone are fewer than the size of the result, because a result
  shares nodes (the derivative of the radical of depth 12 has 1,921 nodes,
  1,139 of them distinct), and a budget of what a span took must close the
  same derivative. With this rule `nodes - ce.derivativeNodesLeft` is that
  budget: 1,921 closes the radical of depth 12, and 1,920 declines. For one
  differentiation the budget acts as the limit of the table above.
- A spent budget has 0 left. A differentiation that declines because of a
  budget takes what it needed when it stopped, which is more than the budget
  had, so `derivativeNodesLeft` is 0 and every later differentiation of the
  span declines at once, a constant included. An expression with two
  derivatives keeps the one that closed before the budget was spent.
- The memos. The decline raises a count of the store guard instead of a
  test in each of the three memos. Every cache of an evaluated value
  compares that count, so none keeps a value that holds the decline; the
  three memos of derivatives use the guard already.
- The memo of counts starts again at each top-level differentiation, as
  designed. No expression was found whose charge depends on an earlier
  differentiation, with the old memo or the new one (9 expressions that
  share an operand with an earlier differentiation, 2026-12-07): the charge
  is at least the size of the result, which does not depend on the memo.
- The budget is in the deadline frame, so an `evaluateAsync()` call started
  in the span keeps it.
- Only a request for a derivative has the budget: the evaluation of `D` and
  of `Derivative` (the `request` argument of `differentiate()`), which a compilation runs for
  the closed form. The differentiations that integration, limits, series,
  residues and fits make for themselves have none, so a budget sized for a
  derivative does not change the result of an integral (found by the review
  of the change: the first version limited every differentiation).

### Census on the Tycho corpus (session tycho-desk, 2026-12-07)

The figures are those of tycho-desk, from one run of its instrument
(`tycho/scripts/repros/2026-12-07-ce1287-derivative-budget-census.mts`, not
committed) on Tycho commit `a294fa88c80287744d965948caff093567ba625e`, with
a production build of CE commit `853a6350f5898e1dfe3b69a424e21798df8c27b9`
and a budget of 10,000,000 nodes around each evaluation of a derivative,
inside Tycho's 1000 ms span. The times are single readings. They are not
user decisions.

- 75 of the 688 Desmos states hold a derivative (the 39 above was a
  miscount), and 24 of them reach the evaluation of a derivative: 155
  evaluations, 102 at the load of a document and 53 in rows.
- Rows: 39 derivatives close and 13 do not. The largest that close take
  760, 457, 445, 194, 154 and 101 nodes. A budget would refuse 13 of the 39
  at 50 nodes, 6 at 100, 3 at 200, 1 at 500 and none at 1,000.
- Over the 50 derivatives with a closed form (load and rows): at least 1
  node, median 17, 90th percentile 154, at most 760.
- The only derivative above 760 is the witness of this issue
  (`neyret/7kn7eakzkd`, `f'(x)`): 22,850 nodes, no closed form, 573 ms. On
  the released 0.213.0 the same evaluation ends at Tycho's 1000 ms limit.
  It is the only one of the 155 records whose outcome differs between the
  two engines.
- The other 12 row derivatives with no closed form take at most 676 nodes
  and 14 ms.
- Any budget from 760 to 22,849 nodes gives the outcomes of today on this
  corpus, and refuses the witness early.

The nodes taken are not the size of the evaluated result. In the census
`s'(x)` of `neyret/vwbagbcerj` took 445 nodes and its result has 4,794
(counted on the MathJSON), and `o'(x)` took 457 for a result of 76. Checked
in CE on 2026-12-07: with `w(x)` a radical of depth 6 and
`s(x) := w(x)·w(x + 1)·w(2x)`, `D(s(x), x)` takes 1,240 nodes and its
evaluated result has 1,993, because the evaluation writes out the bodies of
the functions after the differentiation. The budget bounds the search, not
the size of what the evaluation returns.

## Decisions

All by the user, on 2026-12-07.

- Option (a) of the issue (a term of `add()` that is a sum is not split) is
  taken as a change of performance and of the form of mixed exact and float
  sums, without closing the issue: commit
  `f3bb945bf48a058d694958f2395b88f6565aa0a2`.
- The closed form of a derivative is worth its search only when it is
  cheaper to evaluate than the numeric derivative, and the host may pass a
  budget. A limit relative to the size of `f` was withdrawn after the
  measurement above.
- Option (e) is designed first, then approved with the recommended answer
  to each of the choices A to E.
- CE-1287 is closed now that a host bounds the search. Not done: with no
  span, the nested quotient of the issue still takes more than a second and
  then declines; inside a span it follows the budget only in steps (choice
  E).
- Tycho replaces its 1000 ms span around a derivative with a budget of 2,000
  nodes. The change is made in Tycho.

