# Phase O — Symbolic preparation in standalone programs

## What the corpus shows

At 0016a0cdc, 25 of 44 applications compiled, 15 declined and four had
LaTeX input barriers. Seven of the 15 stopped first on a symbolic use.
The first diagnostic alone understates the differences between them.

| Application | What must be known before lowering |
| --- | --- |
| Quantitative finance | A function produces a formula. A second function substitutes a fixed set of market values into inline derivatives. The actual price also uses variable denominators and transcendental functions. |
| Optimization | A record carries the objective, its ordered variables and its Jacobian. The rules are built by indexing that list alongside the numerical point. |
| Rewrite rules and transforms | The first variable is itself a parameter. Later rules involve fresh symbols and pattern matching. |
| Polynomial algebra | Conversions between a coefficient vector and powers of a formal variable have to preserve order and degree. |
| Interpolation and quadrature | The Padé residual uses coefficients computed by a numerical solve. The planner cannot read those values while preparing a symbolic polynomial. |
| Combinatorics and sequences | A recurrence solver produces an equation. Its right side is projected before substitution. |
| Circuits and control | A list of tagged circuit elements carries symbolic components through matrix assembly and a linear solve. The first rejected constructor belongs to that list. |

These are first barriers and dependencies observed in the source. Removing
one does not establish whole-program coverage.

## A smaller experiment

Consider this closed program.

```epsil
price(t) = t^3 + 2*t
let g = price(x)
atPoint(e) = N(replaceAll(evaluate(e), Rule(x,3)))
atPoint(D(evaluate(g),x))
```

With JIT disabled the interpreter returns 29. Initially the compiler
declined at the call to `atPoint`. Inlining the polynomial into the
declaration of `g` and naming the derivative in a second declaration
already worked. This isolates two restrictions on how a formula reaches
the numerical IR.

A formula can now come from a unique immutable expression-bodied
function within the supported algebra. A direct argument of a substitution
helper uses the same preparation rules as a declaration. The planner
checks all uses of the helper and restricts its formula parameter to the
substitution. The helper itself still runs at the call site. Its numerical
result can be stored, printed or used in arithmetic, and its ordinary
arguments and effects retain their execution order. The generated kernels
take their inputs in the rule order of each helper.

No user procedure runs during preparation. The existing engine handles
symbolic differentiation and simplification, and the existing numerical
IR compiles each closed scalar. Unknown calls, escaping formulas, mutable
captures, unbound variables and unsupported effects still decline.

## Next experiment

Trace fixed ordered lists of distinct variables through direct helper
calls. Prove that an indexed rule comprehension visits each variable once
in order and reads the matching coordinate of a passive numerical input.
Compare it with explicit rules, including permutations, missing entries
and repeated calls at different points. Start with a closed list before
attempting to carry it through the optimization record. Keep arbitrary
rewrite rules outside that experiment.

The finance application now reaches division by `sigma * sqrt(T)` in
`d1`. Relaxing that check alone would leave logarithms, the normal CDF,
put-call parity and a separate symbolic stationarity check. A later
extension should test domain assumptions before simplifying expressions
whose singularities depend on the substitution.

## Validation

The numerical example above returned 29 twice from one link. The tests
also compare repeated derivatives, mixed partials, negation, two different
rule orders, stored numerical results and a helper printing its numerical
argument against JIT-off interpretation. The focused suites passed 649
tests and core passed 5,965 with 12 skipped and 1,357 unchanged snapshots.

Run `node --import tsx scripts/epsil-structured.mts --json` and repeat
with `--words`. Ordinary mode changed two of 44 records compared with
0016a0cdc. In addition to the finance diagnostic, interpolation now
identifies the earlier declaration `let rungePoly = lagrange(rx, ry, x)`.
Its block builds a polynomial with nested comprehensions and a filtered
product. The previous diagnostic was the later coefficient parameter
`cs`. Neither change counts as a new complete program.

Both modes compiled 25 files and all 25 replayed with the same result.
Ten passed every check. Ordinary mode passed 1,605 of 1,786 checks and
experimental bounded integers passed 1,667. No application source,
public host policy or precision setting changed.
