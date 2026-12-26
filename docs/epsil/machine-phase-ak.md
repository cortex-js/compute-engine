# Phase AK — Local numerical substitution and ordinary rule values

## Decision

[Phase AJ](machine-phase-aj.md) made the result boundary responsible for
keeping private symbolic values inside the program. The compiler still
traced stored rules backwards through immutable bindings and function
parameters, and then traced their residual expressions forwards to prove
that every substitution closed. It also disabled numerical substitution
throughout a program containing a quotation.

The [quotation planner](../../src/epsil/machine-rewrite.ts) now identifies
direct numerical candidates during its existing inspection of syntax.
A stored rule, computed key or symbolic replacement can travel as an
ordinary Core expression. Lexical slots, calls, assignments and collections
transport these values. Core constructs the rule, matches it and applies
it. Its registered symbolic services also identify operations such as
Polynomial and LegendreP. The compiler no longer needs a second rule
representation or a proof that all possible rule values bind the same
coordinates.

```epsil
let p=x^2+1
let r=Rule(x,2)
[replaceAll(evaluate(p),r),replaceAll(evaluate(p),Rule(x,4)),head(p)===Add]
```

The interpreter and compiled program return `[5,17,true]`. The first
replacement uses Core. The second uses a scalar kernel. The head is
still Add because the compiler leaves p intact. The
[selection tests](../../test/epsil/machine-symbolic.test.ts) check the two
routes for the same binding.

## Boundaries

- A [numerical slice](../../src/epsil/machine-slices.ts) can read a direct
  evaluated expression or a simple immutable initializer. Every free
  coordinate must have a distinct passive machine point. A literal, a
  proven scalar parameter and an integer range variable can qualify.
  The numerical compiler handles the arithmetic. A failed proof leaves
  evaluation to Core. In particular an exact fraction remains available
  for inspection before the result crosses the numerical boundary.
- Closed programs without quotation semantics retain the existing model
  planner. It can erase a complete model, specialize lexical functions
  and prepare tables and indexed rule lists. These transformations need
  proofs across uses. In mixed programs only individual scalar points
  take the fast path. Equation preparation and host inputs still have
  program-wide restrictions.
- A raw target retains its written names. A named source of a quoted
  map must be known to be a collection. A stored rule may be reassigned.
  A returned rule or an expression left open by a rule raises
  `Open symbolic result.` at exit. This replaces three static declines
  and can occur after earlier effects. The
  [rule tests](../../test/epsil/machine-symbolic-operations.test.ts)
  check these cases and continue to require a decline for an effectful
  rule body.
- A symbolic replacement goes through the [degree limit](machine-phase-ad.md)
  of 128 per element as soon as Core returns it. A named function visible
  in the result of a quotation program, including a list element, makes
  the compiler decline before execution. This can lose a compilation
  that previously returned a callable alongside a stored substitution.
  The exit check still rejects dynamically returned closures that could
  carry private values.

## Cost and coverage

Against `dbfbe1c23`, nine production files gain 171 lines and lose 295,
a net reduction of 124. This removes the 134-line stored-rule planner
and its separate rule construction and application methods. The cost
includes the new local point selection, the degree check and the
function result check. Four former decline expectations changed. One
now checks the value of a reassigned rule and three check the exit
error. Two test files gain eleven cases in total. No snapshots changed.

## Measurements

Use the [Phase AH commands](machine-phase-ah.md#reproduction) with
Node 26.13.0 and machine precision in the baseline and current checkout.
For the three small cases below, compile with `{ structured: true }`
and link the entry once per version in the same process. Alternate
which version runs first, discard two warmup pairs and take the median
of twenty more pairs in milliseconds. Check every returned element
outside the timed region.

```epsil
let p=x^2+2*x+1
[replaceAll(evaluate(p),Rule(x,k)) for k in 1..250]
```

The mixed case adds `let h=Hold(x)` before that program. The stored
case uses the following program.

```epsil
let r=Rule(x,3)
let p=x^2+1
[replaceAll(evaluate(p),r) for k in 1..250]
```

| 250 substitutions | Entry bytes | Compile ms | First ms | Paired replay ms |
| --- | ---: | ---: | ---: | ---: |
| Plain | 303 → 303 | 12.21 → 11.93 | 0.084 → 0.087 | 0.061 → 0.060 |
| Mixed | 348 → 396 | 4.92 → 8.18 | 11.67 → 2.65 | 12.66 → 3.88 |
| Stored | 263 → 259 | 7.81 → 4.10 | 5.77 → 5.67 | 6.12 → 6.43 |

Compile and first call are separate runs with one warmup and five
samples per version. First call includes the result assertion.
The mixed program spends 3.26 ms more compiling and emits 48 extra
bytes. Replaying it takes about a third of the time. Replaying a stored
rule costs about 5% more, while compiling it takes about half the time.
The plain program keeps the whole-model optimization.

Both surveys match the baseline byte for byte across 44 applications.
In each profile 33 compiled, 32 returned summaries and 20 passed in
full. Ordinary numbers passed 2,315 of 2,428 checks and bounded integers
passed 2,379. The following application timings use the ordinary profile,
one warmup and five samples with ten replays per sample. Bytes include
helper bodies.

| Application | Bytes | Compile ms | First ms | Replay ms |
| --- | ---: | ---: | ---: | ---: |
| Circuits and control | 55,017 → 55,017 | 524.9 → 531.0 | 49.6 → 51.9 | 48.3 → 48.5 |
| Logic and sets | 41,072 → 41,072 | 313.1 → 295.6 | 105.0 → 103.0 | 100.0 → 102.5 |
| Polynomial algebra | 53,044 → 53,044 | 2726.4 → 2760.3 | 76.4 → 72.6 | 67.8 → 68.7 |
| Rewrite rules and transforms | 54,891 → 54,888 | 530.5 → 528.6 | 574.2 → 572.9 | 561.3 → 563.4 |

All four application replay times rose by 0.4–2.6%. The runs used
separate locks on the 18-core machine. Load averages went from
2.0/2.1/1.6 to 2.3/2.3/1.8 for the baseline and from 7.4/10.8/7.2
to 3.5/6.4/6.3 for AK, including tests and both versions of the small
programs. These runs provide no evidence of an application speedup.

The main checkout passed 2,189 tests in 51 machine suites and 6,331
Core tests with 12 skipped. Type checks, lint, static scans, dependency
checks and dual review passed. The nightly suite covers committed HEAD.
