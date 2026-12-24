# Phase AF — Symbolic aggregates and solving

## Decision

[Phase AE](machine-phase-ae.md) stopped in the list of circuit elements
at a voltage source whose own arguments were all concrete. The other
elements in the list contained symbolic values. Extending a formula
converter to interpret the constructor would still leave the loops,
pattern matching and matrix assembly to implement a second time.

Keep the existing machine representations for lists, tuples, dictionaries
and variants. Store a private symbolic value in the cell that needs one.
The [use analysis](../../src/epsil/machine-symbolic-plan.ts) tracks the
path to that cell. The path records the variant and field, a tuple position
or a list element. It is specific to a lexical call. This lets a loop
filter stamps by their numerical row and column while carrying a symbolic
coefficient in the same tuple. Destructuring and matching project the
appropriate path. A repeated use at the same path ends the walk, and an
unbounded nesting of paths declines.

The application now runs its own stamp construction, branch selection,
assembly and Routh recurrence. Only values cross the Core boundary.
There is no second aggregate store, circuit representation or equation
algorithm in the compiler.

## Solver boundaries

- Keep the real matrix and real vector kernel for numerical calls to
  `linearSolve`. Complex systems and matrix right-hand sides use Core's
  numerical operation. A symbolic system uses the definition registered
  by Core and exports each solution cell through the existing provider.
  Calls to the same lexical function can select different routes.
- Keep prepared equations and the existing coefficient solvers. A
  computed scalar in `solve(evaluate(p) == 0, x)` can instead reach
  Core's `Solve` at execution time. The private route requires a single
  free coordinate, a literal right-hand side and a numerical root list.
  A coordinate with transcendental uses conservatively declines on this
  route. Infinite families would require another result representation.
- Core also provides the phase angle, matrix exponential and two-dimensional
  zeros. Core now selects the eigenvalue algorithm and preserves the
  order of real and complex results. Complex sampling points
  can enter a symbolic substitution.
- An inline map or comprehension can still be lazy when the interpreter
  substitutes. The compiler declines this combination. Assigning the
  collection first lets the planner follow the stored elements.

The [tests](../../test/epsil/machine-symbolic-aggregates.test.ts) include
mixed numerical and symbolic fields, variant captures, projections,
univariate equations, complex systems, negative cases and replay of the
unchanged circuit application.

## Coverage

The ordinary and bounded integer surveys each contain 44 applications.
The baseline is `2414dd499`. Every row except circuits and control was
unchanged, including decline sites, exceptions, values and ordered logs.

| Profile | Compile | Finish twice | Fully passing | Checks passed among completions |
| --- | ---: | ---: | ---: | ---: |
| Ordinary before | 31 | 30 | 19 | 2,105 / 2,217 |
| Ordinary AF | 32 | 31 | 19 | 2,171 / 2,284 |
| Bounded integers before | 31 | 30 | 19 | 2,169 / 2,217 |
| Bounded integers AF | 32 | 31 | 19 | 2,235 / 2,284 |

The machine-precision interpreter with JIT off passed all 67 checks.
Both compiled profiles passed 66. The transfer function, its imaginary
part at resonance, the limit gain of 30 and the pole placement checks
all passed. The remaining strict power balance compares
0.050624999999999996 with 0.050625. These are adjacent binary64
numbers. The application and its checks are unchanged.

## Architecture and verification

Production code grew by 237 lines net. Use analysis grew from 784 to
987 lines and the symbolic provider from 337 to 359. There is one new
test file and no changed snapshots. The main cost is tracking paths
through heterogeneous values. A separate aggregate planner would
duplicate the call, scope and mutation checks already in the use analysis.

One specialization was removed. The numerical adapter called Core's QR
routine directly and had its own handling for a Hermitian pair. Returning
the QR routine's complex pairs in order would give −i before i for the
two-dimensional rotation matrix. Core's analytic two-by-two solver gives
i first. This changes the sign of `im(v[1]*2)`. The registered Core
operation now decides both ordering and algorithm, including for three
by three matrices. This also eliminates the rounding discrepancy on the
closed-loop poles.

## Reproduction

Run from each checkout with Node 26.13.0 under the shared box lock.

```sh
node --import tsx scripts/epsil-structured.mts --json > ordinary.jsonl
node --import tsx scripts/epsil-structured.mts --json --words > words.jsonl
grep -E '^\{"name":"(circuits-and-control|orbital-mechanics|polynomial-algebra)"' ordinary.jsonl > active.jsonl
node --import tsx benchmarks/epsil-structured.mts --survey active.jsonl
```

## Timings

The benchmark measures the ordinary profile with one warmup and five
samples. Times are medians in milliseconds. Each replay sample averages
ten calls. Bytes include generated kernel bodies.

| Program | Bodies | Bytes | Compile | Link | First | Replay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Orbital before | 27 | 31,604 | 296.77 | 0.0048 | 8.39 | 7.02 |
| Orbital AF | 27 | 31,604 | 287.30 | 0.0055 | 9.33 | 7.69 |
| Polynomial algebra before | 13 | 39,459 | 619.75 | 0.0043 | 68.26 | 65.96 |
| Polynomial algebra AF | 13 | 39,459 | 645.48 | 0.0025 | 72.53 | 70.04 |
| Circuits and control AF | 21 | 40,536 | 462.31 | 0.0058 | 51.28 | 51.93 |

Both controls retained their generated sizes. Replay medians rose by
about 10% and 6% respectively. The one-minute load on 18 cores was
3.9 to 3.5 at the start and end of the baseline run and 4.9 to 6.5
for AF. These samples do not isolate a compiler effect from machine
load. Circuits had no compiled baseline.

The 48 machine suites passed 1,645 tests and the 26 Core suites passed
6,311 with 12 skips. Type checks, dependency analysis, lint, static
trap scan, documentation checks and dual review passed. The shared
nightly suite covers the rest of the repository. No public syntax or
API changed.
