# Phase AL — Named and inline scalar formulas

## Decision

After [Phase AK](machine-phase-ak.md), a substitution could compile
inline and decline when a programmer named the same formula. For example,
both versions below give the sine of 2, about 0.9092974268256817.

```epsil
replaceAll(evaluate(sin(x)),Rule(x,2))
```

```epsil
let p=sin(x)
replaceAll(evaluate(p),Rule(x,2))
```

The second version declined at `6dd42c7d6`. The closed formula planner
had different operation lists for recognizing an initializer, finding
the enclosing formula and preparing the Core expression. A separate
list in the value planner determined which operations could reach
coefficient extraction or a finite numerical solve.

[Machine math](../../src/epsil/machine-math.ts) now describes the
arithmetic and real unary operations shared by these paths and by
dynamic application. The [formula planner](../../src/epsil/machine-formulas.ts)
uses one test for a common formula operation. It still checks library
identity and arity. Core constructs and differentiates expressions.
The compiler retains the domain proof for logarithms and square roots,
the power limit and the distinction between scalar and collection uses.

## Where to convert a value

An integral of a stored square from zero to one gives a number.
Applying sine to it must still give a number. If a list contains
two copies of that integral, applying sine must give a list.
Classifying the result as a formula everywhere lost both cases.
Treating it only as a machine number lost the ability to reuse the
result of erf as a coefficient in a later formula.

The planner now keeps the Core expression and asks Core for a numerical
approximation only when emitting a closed scalar in the final result. A finite real answer
travels as a number. Open scalars keep the existing kernel checks.
Unary functions defined on the entire real line can use the same list
traversal as other formula operations. The compiler preserves the tuple
tag during traversal and still declines an exposed tuple.

An immutable alias can reuse the prepared formula. Printing a stored
sine of one third now declines where AK printed a decimal and the
interpreter printed `sin(1/3)`. This prevents a numerical approximation
from changing the text of an exact result.

## Measurement

Four production files gained 59 lines and lost 89, a net reduction of
30. The [formula tests](../../test/epsil/machine-formulas.test.ts) add twelve
cases including coordinate order, differentiation, nested calls, lists,
closed coefficients, a missing rule and a formula escaping the program.
No snapshots changed.

For application coverage use the two [Phase AH survey commands](machine-phase-ah.md#reproduction)
at `6dd42c7d6` and in this checkout. For timings use Node 26.13.0,
machine precision and `compileEpsil(source, { structured: true })`.
Run this example for sin, cos and exp, then inline the initializer
in evaluate and omit the declaration.

```epsil
let p=sin(x/250)
[replaceAll(evaluate(p),Rule(x,k)) for k in 1..250]
```

Rotate which of the four version and source combinations runs first
in one process. Discard one warmup round and report medians of eight
rounds. Each round times compilation, the first call after linking and
the mean of twenty replays separately. Check all 250 values after every
call against the corresponding JavaScript Math function within 1e-14.
Times are milliseconds. Entry bytes exclude helper bodies.

| Case | Entry bytes | Compile | First | Replay |
| --- | ---: | ---: | ---: | ---: |
| AK inline sin | 230 | 8.75 | 0.077 | 0.059 |
| AL inline sin | 230 | 8.80 | 0.075 | 0.058 |
| AL named sin | 249 | 9.77 | 0.074 | 0.061 |
| AK inline cos | 230 | 6.76 | 0.071 | 0.056 |
| AL inline cos | 230 | 6.32 | 0.065 | 0.055 |
| AL named cos | 249 | 7.04 | 0.071 | 0.089 |
| AK inline exp | 230 | 6.36 | 0.066 | 0.056 |
| AL inline exp | 230 | 6.45 | 0.070 | 0.053 |
| AL named exp | 249 | 6.83 | 0.073 | 0.057 |

All three named programs declined in AK. Their AL entries include
19 extra bytes for the binding. The cosine replay difference prompted a
second run with 32 rounds and 40 replays per round. AL inline and named
times were 0.054 and 0.057 for sin, 0.053 and 0.063 for cos, and 0.054
and 0.060 for exp. AK inline times were 0.056, 0.053 and 0.055.
The largest gap narrowed. The gain here is coverage. Both measurements
used the shared lock on 18 cores. The first run included tests and
surveys at load 3.3/3.4/3.1 → 3.7/3.7/3.3. The repeat ran at
3.5/3.6/3.3 → 3.5/3.6/3.2.

Both 44-application surveys matched AK byte for byte. Each compiled 33,
returned 32 summaries and passed 20 applications in full. Ordinary
numbers passed 2,315 of 2,428 checks and bounded integers passed 2,379.
The main checkout passed 2,201 tests in 51 machine suites and 6,331
Core tests with 12 skipped. Type checks, lint, static scans, dependency
checks and dual review passed.
