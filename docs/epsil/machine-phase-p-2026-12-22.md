# Phase P — Fixed variable lists at changing numerical points

## What now compiles

The [tests](../../test/epsil/machine-rule-lists.test.ts) extract the
original three-argument `evalAt` helper from
[optimization](../../test/epsil/applications/optimization.epsil).
They pass the objective and the first Jacobian row directly. One linked
artifact runs twice with no engine boxing. With JIT disabled the machine
interpreter gives the same results.

| Point | Rosenbrock objective | Gradient in u, v order |
| --- | ---: | --- |
| (2, 3) | 101 | (802, −200) |
| (1, 1) | 0 | (0, 0) |
| (0, 0) | 1 | (−2, 0) |

The objective is `100*(v-u^2)^2+(1-u)^2`. Supplying variables in order
`[v,u]` and point `[3,2]` gives the same first result. The order used to
evaluate the gradient is independent of the order of its Jacobian columns.

## Compiler decisions

For a helper returning a single substitution, verify the complete rule
comprehension. Both projections must use the same loop binding, ranging
from one through the length of the variable list with unit stride.
Exclude filters, additional statements and indirect calls. Every direct
call must supply a literal or immutable top-level list of distinct free
symbols. A helper has one width, between 1 and 64, matching the existing
formula comprehension bound. Each call can supply its own order.

The compiler specializes the existing scalar kernels to that order.
The erased variable argument keeps its position as a numeric width.
The caller evaluates the point once. Generated code reads its coordinates
through the linked indexing service and calls the existing substitution
runtime. A short point supplies NaN for a missing coordinate. Extra
coordinates are ignored. No symbolic rules are constructed at runtime.

Require evidence for a real list at the call or in the initializer of
an immutable binding. Even unused coordinates are read. A complex entry
could otherwise trigger a throw after earlier effects. Jacobian rows
remain held unless explicitly evaluated. For `f=u^2`, the interpreter
differentiates `[f]` as a symbol and `[evaluate(f)]` by value. At three
the derivatives are zero and six respectively. The compiler declines
the former before entry and supports the latter.

## Coverage and next boundary

Compare `node --import tsx scripts/epsil-structured.mts --json` and the
same command with `--words` on 9de7e3ab9 and an isolated checkout with
only these changes. Each mode changed only the optimization diagnostic.
Both compiled and replayed 25 of 44 programs, ten passing all checks.
Ordinary mode passed 1,605 of 1,786 checks and experimental bounded
integers passed 1,667. The 676 focused and 5,965 core tests passed with
1,357 unchanged snapshots and 12 core skips.

The complete application still declines. Its wrappers forward `p: list`,
which does not prove that the coordinates are real. The variable order
also comes from `ob.vars`. Investigate propagation from all direct callers
through immutable parameters and record fields, keeping the value and
gradient paired with their own variable list. Test separate objectives
with reversed orders and reject escaping records. The augmented Lagrangian
additionally rebuilds an objective with a changing multiplier. That
requires a separate proof of when the coefficients are sampled.
