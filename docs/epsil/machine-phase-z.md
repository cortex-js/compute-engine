# Phase Z — Polynomial values in machine programs

The [previous survey](machine-phase-y.md) stopped at a Lagrange helper
called with a free coordinate. Its coefficients come from program data.
The same function also runs on numbers. Preparing one fixed numerical
kernel for the helper would lose the coordinate on one of those paths.

## Coverage

Both surveys used the application files and compiler at 6b67cfd40,
including the island changes at 743e6b300. Every completed application
repeated its return value and ordered log. Only probability and simulation
differed between the two profiles.

| Structured machine profile | Compile / 44 | Finish twice | All original checks | Checks passed |
| --- | ---: | ---: | ---: | ---: |
| Phase Y ordinary | 28 | 27 | 10 | 1,830 / 2,030 |
| Phase Z ordinary | 29 | 28 | 10 | 1,874 / 2,096 |
| Phase Y bounded integers | 28 | 27 | 10 | 1,892 / 2,030 |
| Phase Z bounded integers | 29 | 28 | 10 | 1,936 / 2,096 |

## Decisions

- At 6b67cfd40 the [planner](https://github.com/cortex-js/compute-engine/blob/da97bf9316e408249ac1049213ca51aaa4a39bc3/src/epsil/machine-polynomial-plan.ts)
  starts from the explicit coordinate of a library Polynomial or
  CoefficientList. It follows one binding through immutable declarations,
  positional calls, comprehensions, reductions and arithmetic. It checks
  the uses of the accumulator as well as the return value. A final
  polynomial, an unknown consumer, mutation or multiple coordinates
  decline before entry. The standalone path does not extend host profiles.
- The generated lexical program calls an injected
  [provider](https://github.com/cortex-js/compute-engine/blob/da97bf9316e408249ac1049213ca51aaa4a39bc3/src/epsil/machine-polynomials.ts) at those sites.
  Numerical calls retain the linked operation. A formal operand selects
  Core through an activation-local handle. Only the provider owns boxed
  expressions. It receives values after lexical evaluation and dispatches
  the selected library operation. It cannot run Epsil source or retry a
  failed program. The regular numerical IR and prepared formula kernels
  still handle their existing cases.
- CoefficientList returns descending machine coefficients. Its direct
  arithmetic operand is held. For example, the coefficients of x − x
  are [0, 0] there and [0] after assigning the difference to a variable.
  ExpandAll descends into lists. A polynomial equality is admitted only
  under isTrue and uses structural sameness of evaluated Core values.
  Printing uses Core's bare-symbol display. A separate derivative proof
  can follow a single immutable binding to a proven comparison.
- This path supports scalar polynomials and vector arithmetic, with a
  nonzero real scalar divisor. Integer exponents are limited to 0…64,
  including vectors from zero with unit stride. The conservative degree
  limit is 128. Literal powers and products are checked during planning.
  Data-dependent degrees, coefficient values and lengths are checked by
  the provider and can throw. Rounding before cancellation can preserve
  a leading term and change the coefficient count. Exact and higher
  precision work still belongs to the interpreter.
- At bfb40230f the arithmetic and number theory definitions select
  numerical services for Rationalize and FromContinuedFraction.
  For a closed prefix of π, e or the square root of a positive integer,
  Core can prepare up to 64 terms before rounding. Each run gets a
  fresh vector. A rounded input cannot certify a periodic expansion.

## Interpolation and quadrature

The application is byte-identical to 2236a9df9. Both profiles return
44 passed and 22 failed twice with identical ordered output. The
independent machine interpreter with JIT off passes 63/66, with the same
three tanh-sinh differences and no diagnostics. It retains rational
intermediates that the compiler rounds to binary64.

| Original failures | Evidence |
| --- | --- |
| 18 scalar or collection comparisons | The largest absolute difference is below 1e−12. These cover two Newton checks, five spline checks, two least-squares checks, one integral, one Clenshaw–Curtis check, three tanh-sinh checks and four Padé checks. |
| 3 polynomial comparisons | The Runge leading coefficient is 0.10000000000000002. Subtracting the two interpolants leaves a quadratic term of 8.88e−16. The fitted leading coefficient is 0.24999999999999822. Evaluating both interpolants independently from their coefficients recovers all five samples within 1e−10. |
| 1 continued fraction | The loop on 415/93 tests equality before taking a reciprocal. A binary64 remainder survives step four. A separate JavaScript recurrence reproduces all ten terms, beginning 4, 2, 6, 7, 262386368408. The exact loop stops at four. |

These differences are consistent with the documented machine semantics
for this run. The [tests](../../test/epsil/machine-polynomials.test.ts)
keep the strict count and assess the numerical evidence separately.
The completion adds zero programs passing every original check.

Reproduce with `node --import tsx scripts/epsil-structured.mts --json`
and again with `--words`. The reference command is
`node --import tsx benchmarks/epsil-machine-reference.mts interpolation-quadrature`.

## Remaining barriers and next milestone

The survey reports only the first barrier each
program reaches. Of the 15 declines, three stop at LaTeX admission
(analysis notebook, mathematical physics and tensor calculus). Engineering
units now reaches a quantity type test. Geodesy and robot kinematics
require module linking. The ten compiler declines break down as follows.

- Circuits needs symbolic closure through constructors. Polynomial algebra
  reaches a symbolic denominator in partial fractions and also needs
  multivariate term inspection. Rewrite rules needs Rule values.
- Generic algebra, engineering units, symbolic calculus and verified
  numerics need layout or type distinctions after erasure.
- Chemistry needs Kernel, linear algebra needs dynamic matrix product
  selection, and number theory reaches PowerMod.

Optimization compiles and stops at the real substitution guard. The
table excludes its partial checks.

The next milestone is a definition-backed Kernel service for finite
real matrices, used by both chemistry and linear algebra. Establish the
basis orientation, normalization, rank and empty-basis conventions against
Core before specializing. Verify residuals and the original balances,
then replay the unchanged 57-check chemistry program. Measure the next
decline in each application independently. A successful Kernel call alone
does not establish a completion.
