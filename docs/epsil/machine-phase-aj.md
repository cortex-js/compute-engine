# Phase AJ — Returning closed symbolic values

## Decision

[Phase AI](machine-phase-ai.md) recovered numerical loops inside programs
that use quotations. A list of ten permitted final operations still
excluded ordinary calls, arithmetic and collections. The last operation
can tell us very little about its value. For example, both an open
variable and a fraction can come from exactly the same list access.

The [quotation planner](../../src/epsil/machine-rewrite.ts) now declines a
directly returned quotation or the direct release of a quotation known
to contain an unresolved name. It also checks the initializer of a
named result. An unrelated open quotation no longer rules out a closed
release. There is no analysis of all the ways the value could have
arrived at the last statement.

The [symbolic provider](../../src/epsil/machine-symbolic.ts) owns the
remaining check. It retains exact values during execution. On return it
asks Core for the numerical value of a remaining expression and uses the
machine representation of a real or complex number. A result that stays
symbolic raises `Open symbolic result.` at execution, as for propositions.
This can happen after earlier effects. A closure could expose a token on
a later call, so a quotation program cannot return a function, including
inside a collection.

The provider copies result collections, preserving shared references and
cycles. Both a tuple's numbered cells and its immutable named fields
must expose the same converted values. Rewriting indices alone would
leave tokens accessible through the field names. The cost is a traversal
and storage proportional to the returned graph. No intermediate list
needs this conversion.

## Examples

```epsil
let q=Hold(1/3)
let x=ReleaseHold(q)
map(t=>t+x,[1,2])
```

Core gives the exact list [4/3, 7/3]. The compiled program returns its
two machine numbers. Inspecting the head of x before exit still gives
Rational. The [tests](../../test/epsil/machine-rewrite.test.ts) cover both
observations, a closed sine, complex arithmetic, nested values, records,
sets, named tuples and repeated execution. A former decline in the
[differential tests](../../test/epsil/machine-differential.test.ts) now
checks that ignoring a held call leaves the counter at zero and preserves
the preceding log on both runs.

Program-wide restrictions remain for preparing equations, planning
numerical substitutions and accepting host inputs alongside quotations.

## Architecture cost

The planner shrank by 11 lines. The provider grew by 23, for a net
increase of 12 production lines in two files (47 additions and 35
removals). This removes the list of final operations and uses the
existing Core numerical service. The extra code handles results that
used to be declined. Native errors keep their internal state. Copying
their visible properties loses the stack. The tests also check frozen
cyclic lists and preservation of the original values.

## Measurement

Use Node 26.13.0, machine precision and the shared box lock. Compare
`b49b9874a` with the same checkout plus these changes to keep the
intervening integral change out of the comparison. Use the
[Phase AH survey commands](machine-phase-ah.md#reproduction) for both
profiles and the four timed applications. For the two small examples,
use `compileEpsil(source, { structured: true })` with the example above,
and again replacing the last line with `ReleaseHold(q)` for the control.
Assert the result after every run. Measure the first run separately and
average ten replays per link. Take the median of five samples after one
warmup. Bytes count the entry for the examples and all generated bodies
for applications. Times are milliseconds.

| Program | Bytes AI → AJ | Compile AI → AJ | First AI → AJ | Replay AI → AJ |
| --- | ---: | ---: | ---: | ---: |
| Released third | 162 → 162 | 4.24 → 4.65 | 2.93 → 2.83 | 2.82 → 3.01 |
| Map with exact offset | declined → 191 | — → 7.09 | — → 2.71 | — → 2.62 |
| Circuits and control | 55,017 → 55,017 | 507.9 → 708.5 | 50.2 → 68.1 | 46.8 → 64.2 |
| Logic and sets | 41,072 → 41,072 | 314.8 → 447.9 | 103.5 → 129.3 | 100.7 → 123.8 |
| Polynomial algebra | 53,044 → 53,044 | 3035.1 → 2943.3 | 83.4 → 77.0 | 75.6 → 74.5 |
| Rewrite rules and transforms | 54,891 → 54,891 | 562.2 → 578.2 | 627.4 → 683.0 | 620.6 → 630.4 |

Both surveys matched byte for byte across all 44 applications, including
logs, replays and declines. In each profile 33 programs compiled, 32
returned summaries and 20 passed in full. Ordinary numbers passed 2,315
of 2,428 checks and bounded integers passed 2,379.

To measure the exit alone, call `symbolicProvider(undefined, undefined, true)`
once per version. Pass the provider's `exit` a list of the integers 0
through 9,999. Take the median of five batches of 100 calls after one
warmup batch, checking the output of each batch. Time per call rose
from 0.046 to 0.066 ms. Filling the same length with one shared result
of `run('Divide', 1, 3)` took 0.117 ms in AJ and threw in AI.

The separate application timings are sensitive to machine load. On the
18-core machine the load averages were 1.7/1.2/1.2 → 4.1/2.5/1.7 for
the AI survey and 5.8/6.0/3.9 → 8.1/7.3/5.1 for the final AJ run. The
latter lock included the tests and list measurements. The small AI
control used a separate lock at 4.9/3.6/2.3 → 5.8/6.0/3.9.

A second comparison linked both versions once in the same process,
alternated which ran first on each pair, discarded two warmup pairs
and took the median of ten pairs per application. All four generated
entries were identical across versions. Replay times in the table's
application order were 81.4 → 84.6, 116.4 → 113.0, 120.2 → 121.8 and
611.7 → 607.8 ms. Load was 7.0/7.1/5.1 → 8.9/7.6/5.4. The large
differences in the separate runs did not repeat. The measurements
do not establish an application speedup.

The main checkout at `6e0a67c75` passed 2,178 tests in 51 machine
suites and 6,331 core tests with 12 skipped. Fifteen tests were added
and one decline became an interpreter comparison. No snapshots changed.
Type checks, lint, static scans, dependencies and dual review passed.
The full suite remains with the nightly run.
