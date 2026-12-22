# Phase S — Unary derivatives as compiled functions

The [regression suite](../../test/epsil/machine-derivative.test.ts) exercises
the original Newton, annealing, gas-volume and reaction-rate definitions
from [optimization](../../test/epsil/applications/optimization.epsil)
and [chemistry](../../test/epsil/applications/chemistry.epsil).
Each positive control compares the JIT-off machine interpreter with two
runs of one linked program. Neither compiled run boxes an expression.

| Calculation | JIT-off machine | Compiled |
| --- | ---: | ---: |
| Wallis root | 2.0945514815423265 | 2.0945514815423265 |
| Kepler root | 1.4987011335178484 | 1.4987011335178484 |
| Newton refinement after annealing | 0 | 6.02 × 10⁻³⁶ |
| CO₂ molar volume in L/mol | 0.36569153587846703 | 0.3656915358784669 |
| Reaction-rate derivative at the maximum | −2.78 × 10⁻¹⁷ | −2.31 × 10⁻¹⁷ |

## How it works

The planner resolves `derivative(f)` by binding identity. It prepares a
symbolic derivative once per source function, using the same differentiator
as the solver. The shared numerical IR emits a scalar kernel with explicit
inputs for captures and one real argument. Local derivatives bind their
coefficients on each activation. Reading a captured field requires proof
of an own numeric field in every source record.

For a function parameter, require all calls to be direct. Pair each
ordinary callback with its derivative kernel in the same argument position,
and unpack the pair in the callee. This preserves the other arguments,
including optional ones, and lets different callers share one Newton body.
No run-time function lookup or symbolic evaluator is needed.

The compiler accepts immediate application or an immutable local derivative
with direct unary uses. It checks argument ranks through callers and loop
updates. For an annealing result, follow the immutable result binding to
the specific producer and check the selected payload. A vector or imaginary
payload declines before entry. Mutable captures, effects in the model,
escaping derivatives and unknown callbacks also decline. Host execution
profiles and the public API are unchanged.

## Whole programs

Ran `node --import tsx scripts/epsil-structured.mts --json` with and
without `--words` in isolated checkouts at f8058b616 before and after
the change. Only the optimization diagnostic changed. It moved from
`derivative(f)` to `lo < s < hi` in Brent's method. Chemistry still
declines earlier at `kernel([...rows, chargeRow])`. Neither whole file
is counted as a success.

Both modes compiled and replayed 25 of 44 programs with stable summaries.
Ten passed every check. Ordinary mode passed 1,605 of 1,786 checks,
and experimental bounded integers passed 1,667. The merged baseline
passed the full suite. The combined working tree passed 737 focused
tests and 6,009 core tests, with 12 core skips and all 1,357 snapshots
unchanged.
