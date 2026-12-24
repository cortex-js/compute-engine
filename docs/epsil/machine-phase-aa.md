# Phase AA — Kernel bases and physical systems

## Application coverage

The [Phase Z](machine-phase-z.md) target was a shared Kernel service and
an end-to-end run of chemistry. The survey used the compiler at 45a08fc19
and isolated application sources at f268d4e8b. This keeps measurements
independent of the concurrent work on portable assertions. Chemistry
is unchanged from 2236a9df9.

| Structured machine profile | Compile / 44 | Finish twice | All original checks | Passed checks |
| --- | ---: | ---: | ---: | ---: |
| Phase Z ordinary | 29 | 28 | 10 | 1,874 / 2,096 |
| Phase AA ordinary | 30 | 29 | 10 | 1,929 / 2,153 |
| Phase Z bounded integers | 29 | 28 | 10 | 1,936 / 2,096 |
| Phase AA bounded integers | 30 | 29 | 10 | 1,991 / 2,153 |

Every completed application repeated its summary and ordered log. Only
probability and simulation differed between the two profiles. The check
totals cover completed applications. Optimization still stops at the
real substitution guard.

Chemistry meets the machine-precision criterion on this corpus. It passed
55/57 original checks in both profiles. All six reaction balances passed,
including the nine-species oxidation. The two strict differences were
molar masses. The hydrate gave 249.67700000000002 against 249.677 and
calcium phosphate gave 310.17400000000004 against 310.174. Both absolute
errors are below 1e−13. JIT-off Core passed 54/57 with no diagnostics.
It had both differences and a third one for calcium hydroxide. These counts
preserve the original assertions and make no claim about exact arithmetic.

## Decisions and limits

- **Basis and row reduction.** At d62b32652 and bbb6ed89a the library
  definitions select Core for unary Kernel and RowReduce. The two-argument
  modular implementations keep their own slots. No second elimination
  algorithm is needed. The [tests](../../test/epsil/machine-kernel.test.ts)
  check zero residuals, an empty basis for independent columns, the
  identity basis for a zero matrix and one vector per free column in
  column order. The four-column linear algebra example returns
  [[−2, 1, 0, 0], [−1, 0, −1, 1]], with rank two and nullity two.
- **Integer normalization.** A basis of an integer matrix can contain
  rational entries. A linked provider records their denominators before
  conversion to machine numbers and associates them with the returned
  rows by weak reference. The [proof](../../src/epsil/machine-basis.ts)
  follows immutable aliases, positional sources and integer-preserving
  producers. A type annotation alone cannot distinguish 2 from 2.0.
  The compiler declines unproved denominator requests. Unsafe denominators
  throw. Variadic GCD and LCM use Core, with the existing fast path for
  binary numerical GCD. Subsequent multiplication still rounds in binary64.
- **Physical calculations.** At 45a08fc19 constant quantities use the
  installed library value, including its unit. Compound conversions and
  division by a quantity use the existing unit algebra. A positional
  argument may carry its declared label. Reordering or skipping an
  intervening parameter declines. Preview analysis follows the same
  unwrapped argument as code generation.
- **First-order systems.** The [ODE planner](../../src/epsil/machine-ode.ts)
  rebuilds closed systems using binding identities and private names.
  It accepts explicit grids of 1…256 intervals and up to eight dependent
  variables in equation order. The right side uses arithmetic, time,
  current state and finite literals or immutable literal bindings.
  Core solves the system during preparation with JIT disabled. Only a
  complete finite grid is emitted, fresh on each run. This pays integration
  cost at compile time even on a branch that may never run. Dynamic
  coefficients and shifted arguments decline. The
  [physical systems tests](../../test/epsil/machine-physical-systems.test.ts)
  compare a decay system with the analytic solution and verify conservation.
  The weak-acid equation uses the existing linked monic solver.

## Remaining barriers and next milestone

Nine compiler declines remain. Linear algebra needs dynamic matrix product
selection. Circuits, polynomial algebra and rewrite rules need symbolic
closure, rational expressions and Rule values respectively. Engineering
units, generic algebra, symbolic calculus and verified numerics stop at
type or layout distinctions. Number theory reaches PowerMod. Three
additional declines concern LaTeX islands in analysis notebook,
mathematical physics and tensor calculus. Geodesy and robot kinematics
require module linking.

Target the 81-check linear algebra application next. Its first decline
comes from the statement comparing a nilpotent matrix exponential with
I + N + N²/2. Recover the source product through canonicalization, prove
rank or delegate through the existing rank-dispatched kernels, and test
vector, matrix and scalar multiplication independently. Check MatrixExp
against the nilpotent identity and damped rotation before counting a
whole-program completion.

Reproduce under the shared lock with
`node --import tsx scripts/epsil-structured.mts --json`, then add
`--words`. Run
`node --import tsx benchmarks/epsil-machine-reference.mts chemistry`
for the independent reference.
