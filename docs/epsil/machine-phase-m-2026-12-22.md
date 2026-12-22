# Phase M — Scalar kernels and capture timing

## What the compiler proves

Numerical slices, formulas, integral preparation and solvers now query
one set of lexical facts by binding ID. An immutable real input can use
scalar storage. Inferred shapes can rule out a scalar capture without
changing storage. An immutable local alias of a list is enough to rule
out that capture. The compiler leaves context-dependent annotations
such as a method's `Self` unknown when it cannot resolve them in isolation.

Generated formulas, antiderivatives, residuals and Jacobian entries
must be valid and closed over their own scalar slots before entering the
shared numerical IR. A formula may use only a subset of its module's
slots. Numerical blocks check lexical locals during lowering. The
queries run at compile time and add no per-operation tags.

## When reads happen

A lazy substitution needs a passive read because preparation can move it
earlier. A solver samples a free scalar once at each call, after evaluating
the data for a fit. All iterations and derivative evaluations share that
sample. A later call may observe a different value.

With `let t=[4,9]`, a subsequent `findRoot(x^2-t,[(x,1)])` now declines
at the captured `t` before any statements run. Previously a preceding
print could run before the solver threw. An untyped parameter or a
mutable binding can still have unknown shape. The finite-input check
then runs at the call, prior output stands and execution is never retried.
Public scalar hosts, private scripts and preludes continue to decline
solver programs.

## Compatibility check

Compare `node --import tsx scripts/epsil-structured.mts --json` at
58b5d6ebf and with only the Phase M changes applied. Repeat with
`--words`. Each mode's 44 records matched its baseline byte for byte,
including replay, ordered logs and decline locations.

| Mode | Compiled | All checks passed | Passing checks |
| --- | ---: | ---: | ---: |
| Machine | 25 | 10 | 1,605 / 1,786 |
| Experimental bounded integers | 25 | 10 | 1,667 / 1,786 |

Both modes left 15 declines and four LaTeX input barriers. This comparison
measures compatibility. It does not establish a speedup or classify the
remaining strict check failures.
