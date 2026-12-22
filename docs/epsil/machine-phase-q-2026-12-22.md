# Phase Q — Passing closed formula records through numerical loops

The [regression suite](../../test/epsil/machine-formula-records.test.ts)
extracts the check helpers and the complete BFGS section of
[optimization.epsil](../../test/epsil/applications/optimization.epsil)
and appends a result expression. The JIT-off machine interpreter and
two runs of one linked artifact pass all five checks in 35 iterations.
Neither compiled run logs a failure or boxes an expression.

| Execution | First coordinate | Second coordinate |
| --- | ---: | ---: |
| Interpreter | 0.9999999999405452 | 0.9999999998784118 |
| Compiled | 0.9999999999405564 | 0.9999999998784345 |

## What the compiler proves

Trace immutable parameters backwards through every direct caller to
top-level record initializers. Each factory accepts a formula and a
literal list of distinct free names in either parameter order. Check
every field, including unused fields, before erasing the factory and
variable list. A name shared by a type and a factory can appear in
annotations. Account for every executable occurrence independently of
those annotations. Decline escaping records and unverified callers.

Keep the record as a private collection of numeric kernels and constants.
Each substitution reads its formula and variable order from the same
binding. Specialize the kernels with that order at preparation time.
The same procedure at the point [2, 3] can thus return the Rosenbrock
gradient [802, −200] in u, v order and the gradient [4, 3] of 3u + v²
in v, u order. The point is evaluated once per call.

For numerical iterations, infer real tensor rank from initializers,
arguments, checked expressions and known substitution results. Verify
all updates against the inferred ranks, including loop back edges.
This proves that a point stays a real vector. The shared tensor kernels
still handle dimensions. A vector transpose declines before entry because
the available kernel takes a matrix. The host profiles are unchanged.

## Whole programs

Compared `node --import tsx scripts/epsil-structured.mts --json` and
the same command with `--words` on 551375961 and an isolated checkout
with identical source plus this change. In both modes, 25 of 44 programs
compiled and replayed with stable summaries, ten passing all checks.
Ordinary mode passed 1,605 of 1,786 checks and experimental bounded
integers passed 1,667. All 697 focused and 5,965 core tests passed,
with 12 core skips and 1,357 unchanged snapshots.

Only the optimization diagnostic changed, from the point parameter
`p` to `LA`. The complete program still declines. Its augmented
Lagrangian builds a new objective from `f + lam * c + mu / 2 * c^2`
inside a loop. Supporting this requires capturing the current coefficients
at construction, keeping them stable through each inner solve and
refreshing them for the next outer iteration.
