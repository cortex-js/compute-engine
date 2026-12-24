# Phase X — Symbolic services and fixed substitution points

## Assessment at 2236a9df9

The [operator inventory](../plans/2026-12-22-epsil-operator-implementations.md)
showed that expanding eager value transport alone left application coverage
unchanged. The [first symbolic barriers](machine-phase-o-2026-12-22.md)
have different lifetimes. A closed integral can disappear during preparation.
A held equation with explicit reads needs the coefficients of the current
activation. A formula passed to a helper can stay in the numerical IR when
all substitutions have a proven domain. Keep these decisions separate.

The first milestone was to prepare the closed definite integrals in
quadrature and symbolic calculus. The application milestone was to admit a
complete new program, replay it from a single link, compare against the
JIT-off machine interpreter and account independently for every failed
original check. Use the application bytes at 2236a9df9 throughout.

## Placement and representation

- At 3299ec142, the [Core planner](../../src/epsil/machine-core-calls.ts)
  checks a bounded grammar of scalar integrands with one or two independent
  limits. It checks the original bindings before cancellation can hide a
  read. Core evaluates the integral symbolically in isolation. A residual
  integral cannot proceed to numerical estimation, which can read a random
  frame. Only finite real results enter the constant table. All seven
  consecutive definite-integral checks in symbolic calculus passed in
  isolation on both runs and under interpretation. The six quadrature
  integrands have separate numerical tests.
- At 44b8f4758, an explicitly evaluated real coefficient can be a read
  or arithmetic on proven reads. Dense monic polynomials in descending
  powers, degree one through five, retain their degree for every input.
  The private linker requires `monicSolve` before entry. The service gets
  the resolved operation and a fresh vector of signed coefficients below
  the leading one. It uses Core's own Solve or NSolve with an unrestricted
  dummy in a fresh machine engine. The caller validates and copies every
  root. A fault keeps the source range and prior log, with no retry.
  The [tests](../../test/epsil/machine-core-calls.test.ts) exercise both
  equation services in one program and the original weak-acid helper.
  Chemistry now reaches Kernel, whose basis is consumed as rationals.
- The [formula planner](../../src/epsil/machine-formulas.ts) proves
  positivity for logarithm and square root arguments and for symbolic
  divisors using all numerical rule sites. This deliberately loses cases
  where an unrelated substitution omits the coordinate. A separate formal
  substitution into a first derivative can use free parameters when Core
  reduces the enclosing simplification to a finite real before any stored
  values are imported. No free parameter crosses the boundary.
- The arithmetic library registers binary ElementMax and ElementMin
  through the [installed definition](../../src/compute-engine/library/machine-alternatives.ts).
  The verified call and the kernel engine must both have the registration.
  The existing scalar IR and list threading implement both operations.
  The inventory's bare-name probes have no checked definition or operands
  and therefore cannot select this route. Wider arities remain outside it.

## Independent binary64 checks for quantitative finance

The [application test](../../test/epsil/machine-applications.test.ts)
pins all eleven original failure lines, including the malformed currency
string. Reproduce the differences with ordinary JavaScript numbers.

| Checks | Independent calculation |
| --- | --- |
| Half up, exact cents, money format | `-Math.floor(1.005/.01+.5)*.01` gives −1. Adding 0.1 and 0.2 gives 0.30000000000000004. The remainder `Math.round(1234567.891/.01)*.01*100%100` gives 89.00000001490116, which the program appends after the decimal point. |
| TVM inverse | With `g=1.01**12`, `-(1000*g)/g` gives −999.9999999999999. |
| Last principal and interest total | Start at 10000. Round monthly interest with `Math.floor(balance*.005/.01+.5)*.01`. Subtract 860.66 less interest eleven times to get 856.4200000000009. Kahan summation of all twelve interest amounts gives 327.96000000000004. |
| Par bond | Sum ten terms `(k===10?102.5:2.5)/1.025**k` from k = 1. The price is 100.00000000000009. |
| Mean return | Sum the twenty source returns left to right and divide by twenty to get −0.0010000000000000007. |
| Three Kelly checks | `.6-(1-.6)`, `.55-(1-.55)/2` and `.08/.2**2` give 0.19999999999999996, 0.32500000000000007 and 1.9999999999999996. |

The monetary examples show why accepting binary64 differences does not
make these results suitable for exact decimal work. Keep exact execution
interpreted. No application, tolerance, host policy or precision default
changes in this phase.

## Whole-program evidence

The two sides of this comparison use separate worktrees at 44b8f4758.
The second includes the formula and registered-kernel changes in this
phase. The baseline applications are byte-identical to 2236a9df9.
A concurrent session subsequently changed fourteen source files at
340834f67. The two spellings of the finance derivatives both gave 69/80
in separate probes. No edited input contributed to the table.

| Profile | Compiled | Completed twice | All original checks | Checks passed |
| --- | ---: | ---: | ---: | ---: |
| Bounded integers before formulas | 26 | 25 | 10 | 1,667 / 1,786 |
| Bounded integers after | 27 | 26 | 10 | 1,736 / 1,866 |
| Ordinary after | 27 | 26 | 10 | 1,674 / 1,866 |

The only changed bounded-integer record was quantitative finance. On the
final tree only probability and simulation differed between profiles.
Every completing program reproduced its summary and ordered log. These
are completion counts. The assessment of machine correctness in this
phase covers the new application, without reclassifying the earlier failures.

The independent JIT-off reference completed finance without errors and
passed 73/80. Its seven failure lines were identical to the corresponding
compiled lines. The four additional differences are TVM inverse, interest
total, par bond and the exact Kelly fraction. The binary64 checks above
explain all four. The symbolic derivatives, put-call identity, stationary
point, tree and seeded simulation checks all passed. Both linked runs
completed without engine boxing.

Run these commands under the shared lock. Each JSON survey links once
and runs twice. The last command uses only the interpreter.

```sh
node --import tsx scripts/epsil-structured.mts --json
node --import tsx scripts/epsil-structured.mts --json --words
node --import tsx benchmarks/epsil-machine-reference.mts quantitative-finance
```

## Remaining barriers on the pinned inputs

| First barrier | Applications |
| --- | --- |
| Symbolic closure or rewrite rules | circuits-and-control, combinatorics-and-sequences, interpolation-quadrature, polynomial-algebra, rewrite-rules-and-transforms |
| Type distinctions after erasure or union layout | generic-algebra, symbolic-calculus, verified-numerics |
| Kernel, dynamic matrix product, PowerMod | chemistry, linear-algebra, number-theory respectively |
| LaTeX front end | analysis-notebook, engineering-units, mathematical-physics, tensor-calculus |
| Module linking | geodesy, robot-kinematics |

Optimization still compiles and stops at the [Phase R substitution
guard](machine-phase-r-2026-12-22.md). Its partial checks do not enter
the totals. The four LaTeX entries remain separate from compiler
declines so island admission can be measured independently.

The next experiment should trace a recurrence solution from a held
Core call through projection and repeated substitution at integer
indices. Compare the complete Fibonacci, Jacobsthal and Mersenne sections
of combinatorics-and-sequences with JIT-off Core, including k = 0 and
replay. Retain an opaque formula only inside the provider if numerical
lowering cannot preserve the values. A section pass alone never increases
the whole-program total.
