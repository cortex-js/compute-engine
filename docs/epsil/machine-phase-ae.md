# Phase AE — Symbolic operations and structural access

## Decision

Keep the single private value store from [Phase AD](machine-phase-ad.md).
A symbolic operation needs a contract for how its arguments and results
cross the boundary. The compiler can learn from that contract that a
resultant eliminates one coordinate or a basis produces a list. Only
Core computes the resultant or the basis.

The new [library contracts](../../src/compute-engine/library/machine-alternatives.ts)
describe arity, a coordinate if present, result shape, threading and
optional order arguments. Twelve existing Core operations use them.
Quotient, remainder and GCD have identical declarations. Adding a
function with one of these contracts takes a library registration.
A native numerical implementation still needs its own entry. The five
orthogonal polynomial families share the numerical adapter for Core's
real and complex routines.

[Use analysis](../../src/epsil/machine-symbolic-plan.ts) follows a value
through bindings, calls, maps, loops and list reads. An indeterminate
local to a polynomial binder can denote the same coordinate as a free
name elsewhere. Ordinary lexical parameters retain their identity.
A write to a dictionary declared to hold numbers checks the computed
value with Core before storing it. This supports extracting multivariate
coefficients without exposing private handles to numerical code. It
does not solve the general problem of storing symbolic records in circuits.

Stored rules (now handled by the [quotation emitter](../../src/epsil/machine-rewrite.ts)) travel through
immutable names, lists and direct calls. The planner checks all uses,
including uses outside a substitution. Core constructs and applies the
rules. A residual expression can feed another operation.

```epsil
let r = Rule(x, y + 1)
let p = replaceAll(evaluate(x^2), r)
replaceAll(evaluate(p), Rule(y, 3))
```

Both the JIT-disabled interpreter and the linked program give 16.
Dynamic keys use `Rule(evaluate(v), p)`. Structural matching uses
Core's matcher with a raw pattern. The compiler binds the captures in
the selected arm and evaluates the subject once. Inspection here reads
a stored expression. For example, `[tail(e)]` contains one `nothing`
for an atom and the operands for a sum.

The private profile still requires closed exits. It admits a subset of
arithmetic wildcard patterns and reconstructed heads. It declines
effectful replacements, arbitrary callbacks, escaping rules and
unproven symbolic results. Numeric dictionary writes and dynamically
bounded powers can throw when their runtime preconditions fail.

## What changed in the compiler

| Measure | Before | AE |
| --- | ---: | ---: |
| Materialized classes and providers per link | 1 each | 1 each |
| Symbolic provider lines | 182 | 337 |
| Use analysis lines | 458 | 784 |
| Stored rule analysis lines | 0 | 134 |
| Native orthogonal adapters / families | 1 / 1 | 1 / 5 |

Production grew by 690 lines net, including the library declarations.
There is one new test file and no changed snapshots. Dispatch is shared
across the twelve operations, but the compiler grew overall. Most of
the cost is proving which values may cross a numerical boundary.

Keep numerical formula kernels, indexed rules, recurrence and derivative
plans. They close expressions before repeated evaluation and preserve
checks on effects, domains and call arguments. A trivial return block
alone does not force materialization. In particular a helper call on
the right side of a stationary-point rule keeps the existing derivative
planner. The general provider would otherwise lose quantitative finance.
No application names enter the planner.

## Application survey

The same 44 unchanged programs ran against committed baseline
`e5d74e724` and the working tree with Node 26.13.0. The commands below
produce the ordinary and bounded integer surveys.

```sh
node --import tsx scripts/epsil-structured.mts --json > ordinary.jsonl
node --import tsx scripts/epsil-structured.mts --json --words > words.jsonl
```

| Profile | Compile | Finish twice | All checks pass | Checks among completions |
| --- | ---: | ---: | ---: | ---: |
| Ordinary before | 30 | 29 | 19 | 2,047 / 2,153 |
| Ordinary AE | 31 | 30 | 19 | 2,105 / 2,217 |
| Bounded integers before | 30 | 29 | 19 | 2,111 / 2,153 |
| Bounded integers AE | 31 | 30 | 19 | 2,169 / 2,217 |

Every previously compiled program retained its result, ordered logs or
exception. Optimization still throws at the real substitution guard.
Polynomial algebra now finishes twice with 58 of 64 checks passing.
The count of fully passing applications stays at 19.

Five strict comparisons fail in the orthogonal polynomial section.
For example the recurrence yields 1.8750000000000002 where the reference
has 1.875. The sixth failure changes a discrete answer. In the square-free
factorization, Euclidean division leaves coefficients around 1e-14 where
the interpreter has an exact zero remainder. The GCD becomes [1] in
place of [2, -3, 0, 1]. Running just the application's numerical
division and GCD functions reproduces this without symbolic services.
The source comparisons and tolerances are unchanged.

Rewrite rules and transforms progresses from the dynamic key to a
tangent wildcard rule. Guarded rules and held targets also remain
outside this subset. Circuits and control still stops at the voltage
source constructor. A useful next step is to prove the storage and
access paths for symbolic fields before widening solver dispatch.

## Timings

Use each revision's ordinary survey to select the same two controls
and the newly compiled application where available.

```sh
grep -E '^\{"name":"(interpolation-quadrature|orbital-mechanics|polynomial-algebra)"' ordinary.jsonl > active.jsonl
node --import tsx benchmarks/epsil-structured.mts --survey active.jsonl
```

After one warmup the benchmark takes five samples. The table gives
medians in milliseconds. Each replay sample averages ten runs. Bytes
include the generated entry and kernel bodies.

| Program | Bodies | Bytes | Compile | Link | First | Replay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Interpolation before | 24 | 36,934 | 603.66 | 0.0068 | 56.30 | 54.72 |
| Interpolation AE | 24 | 36,934 | 625.31 | 0.0070 | 60.12 | 48.60 |
| Orbital before | 27 | 31,604 | 371.47 | 0.0064 | 11.35 | 9.26 |
| Orbital AE | 27 | 31,604 | 361.01 | 0.0060 | 10.17 | 9.10 |
| Polynomial algebra AE | 13 | 39,459 | 884.08 | 0.0023 | 94.43 | 95.67 |

These are back-to-back runs under the same box lock on an 18-core
machine with one-minute load averaging 14.4 at entry and 14.0 at exit.
The controls retain their body counts and byte sizes. Their compilation
times move in opposite directions. Timing varies substantially with
load. For example an earlier baseline interpolation run compiled in
399 ms and replayed in 36 ms. The paired measurements give no basis for
claiming a general speedup. The benchmark checks repeatability against
the survey, including its failing checks.

## Verification

The [new tests](../../test/epsil/machine-symbolic-operations.test.ts)
cover interpreter agreement, unsafe escapes, replay and the six precise
failure labels in both profiles. All 1,616 machine tests and 6,311 Core
tests passed, with 12 existing Core skips. Type checking, dependency
analysis, lint, the static trap scan and documentation checks passed.
The full nightly run covered the committed baseline. The change stays
within the private structured compiler and library registration metadata.
