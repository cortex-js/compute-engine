# Numerical comparisons in the Epsil applications

Nineteen of 29 completed programs now pass every check in both machine
profiles. Ten did before. Of 44 programs, 30 compiled and optimization
stopped during execution. The nine additional passes reflect changes to
application comparisons. Compiler coverage stayed the same.

## What changed

The [original audit](machine-check-discrepancies-2026-12-23.md) examined
119 failures in 25 programs. By [Phase Z](machine-phase-z.md), finance,
combinatorics and interpolation brought the total to 160 failures in
28 completed programs with bounded integers. On that compiler at
`f268d4e8b`, this pass brought the ordinary result from 1,874 to 1,990
and the bounded result from 1,936 to 2,054 out of 2,096 checks.

[Phase AA](machine-phase-aa.md) then admitted chemistry. The table uses
its original results at `45a08fc19` and the same compiler with revised
applications at `bf1cc5cd9` plus the working tree changes. The only
commit between those revisions added documentation. The other 28
completed programs had identical summaries and logs to the revised
Phase Z run.

| Profile | Scope | Checks before | Checks after | Programs passing before → after |
| --- | --- | ---: | ---: | ---: |
| Structured | 29 completed | 1,929 / 2,153 | 2,047 / 2,153 | 10 → 19 |
| Structured with bounded integers | 29 completed | 1,991 / 2,153 | 2,111 / 2,153 | 10 → 19 |
| Independent machine interpreter, JIT off | 16 edited | 1,234 / 1,266 | 1,255 / 1,266 | 6 → 11 |

The interpreter row combines the 15 programs measured at `f268d4e8b`
with the separate Phase AA chemistry reference. The table below uses the
bounded-integer profile. Ordinary mode gives the same results except in
probability and simulation, which goes from 81 to 91 passes. Its different
random stream still changes the observed difference and Poisson statistics.

| Application | Before | After | Total | Remaining failures |
| --- | ---: | ---: | ---: | --- |
| Automatic differentiation | 61 | 67 | 67 | |
| Chemistry | 55 | 57 | 57 | |
| Computational geometry | 53 | 61 | 63 | Near-collinear orientation and symbolic π/4 rotation |
| Data wrangling | 107 | 109 | 110 | Rounding at a half cent |
| Discrete event simulation | 80 | 86 | 86 | |
| Interpolation and quadrature | 44 | 55 | 66 | Three polynomial identities, exact interpolation at nodes, one integral, quadrature weights, three high-precision integrals, a continued fraction and Padé order |
| Machine learning | 47 | 53 | 53 | |
| PDE and structures | 58 | 65 | 65 | |
| Probability and simulation | 143 | 155 | 157 | Two tight antithetic variance bounds |
| Quantitative finance | 69 | 73 | 80 | Decimal rounding, cents, formatting, exact inverse, two amortization checks and rational Kelly fraction |
| Quantum computing | 39 | 75 | 75 | |
| Rendering and color | 117 | 118 | 118 | |
| Search and puzzles | 49 | 50 | 50 | |
| Signal processing | 54 | 66 | 69 | Three exact direct Fourier transforms |
| Sparse matrices | 59 | 60 | 60 | |
| Statistics | 84 | 89 | 90 | Pearson tail cancellation |

The other 15 failures are in untouched programs. Combinatorics checks
large integers and Bernoulli identities (8), compression checks rational
intervals (3), and the ODE program proves exact tableau identities (4).
The interpreter still fails 11 checks across the edited programs, in
money formatting and rounding (5), tanh-sinh integration (3), antithetic
variance (2) and the Pearson tail (1).

## How to choose a comparison

- For computed probabilities, normalized states, fitted coefficients and
  other quantities with a meaningful absolute scale, `checkApprox` uses
  `isTrue(actual ≈ expected)`. This keeps the diagnostics for both
  operands and treats an undecided comparison as a failure. The default
  threshold is 1e−10 per real or imaginary component. The checks include
  related calculations that already passed, such as all four region
  summaries. A missing cent or a changed integer count still fails.
- Chemistry checks the five molar masses against sums of the tabulated
  weights. Atom counts, charges and integer reaction balances stay exact.
- The blur uses an absolute bound of 1e−12 on a sum of nine weighted
  bytes. For the I-beam moment near 1.7e8 mm⁴, the 1e−7 bound is about
  three representable steps. Existing explicit tolerances are unchanged.
  In particular, absolute comparison with the default tolerance would
  accept zero for the Pearson p-value of about 2e−18.
- The clipped polygon check compares coordinates of computed intersections.
  The orientation predicate stays exact. The stencil check compares two
  numerical vectors. The simplex vertex uses approximate comparison while
  the separate rational type test stays exact.
- Only the Deutsch–Jozsa classifier changes an algorithmic decision.
  Under its constant-or-balanced promise the exact probability is 1 or 0.
  The check for 1 now allows rounding from the Hadamard gates. Both constant
  oracles and both balanced oracles are tested against their original labels.
- The Newton evaluator runs on numbers and a symbolic coordinate. The
  compiler cannot prove that its result reaches only numerical comparisons
  when passed to `checkApprox`. Direct evaluation and node reproduction
  retain exact comparisons. Numerical coefficient vectors can use `≈`.

## Verification

Run these commands under the shared box lock before and after the changes.
For the interpreter pass the 16 edited application basenames as arguments.

```sh
node --import tsx scripts/epsil-structured.mts --json
node --import tsx scripts/epsil-structured.mts --json --words
node --import tsx benchmarks/epsil-machine-reference.mts "$@"
```

Every completed artifact returned the same summary and ordered diagnostics
on two runs of one link. The first edited survey exposed the Newton decline. Both full Phase AA
surveys include the corrected program. Checks in the 16 edited sources
retain their mathematical reference values and totals.
Every remaining failure also occurred with the same printed values before
the changes. The [application tests](../../test/epsil/machine-applications.test.ts),
[bounded stream tests](../../test/epsil/machine-words.test.ts),
[chemistry tests](../../test/epsil/machine-physical-systems.test.ts) and
[interpolation tests](../../test/epsil/machine-polynomials.test.ts)
also run strict controls to keep the original binary64 differences visible.
