# Phase AI — Numerical slices alongside quotations

[Phase AH](machine-phase-ah.md) shared symbolic storage. A single quotation
still switched off every numerical slice, even a loop in a separate
function. This pass makes the choice locally for scalar arithmetic, loops
and comparisons.

## Decision

Reuse the scalar compiler's existing walk over candidate slices. A local
write must still stay inside the slice. At its boundary, an immutable
scalar parameter can enter as a machine number when all direct calls
supply numerical literals or lengths. The compiler caches this decision
per parameter and uses it for comparisons too. A real parameter may
otherwise hold an exact Core number. One call with a released fraction
keeps reads of that parameter on the general path. A comparison known to
produce a native boolean can also end the program directly.

The compiler leaves division, sine, cosine and explicit numerical
evaluation to Core in quotation programs. For example, inspecting the
head of the result of `(x+1)/3` at 1 must still give Rational. Unknown
calls and held arguments use the general path. The quotation emitter
now owns the reads of held arguments, including head and tail.

This recovers numerical work even when both results feed the same
condition. Partitioning top-level statements by shared names would join
those computations again. There is no second dependency analysis, new
runtime check or new planner. The main emitter shrank by 25 lines.
Production grew by 13 lines net across four files (64 added, 51 removed).

The switch remains program-wide for planning substitutions, preparing
equation services and restricting result shapes. Closed numerical
substitution plans assume that every use has been checked. Enabling
them blindly could replace a written name before a quotation inspects it.

## Measurement

The baseline is `c572b92d4`, which includes AH and subsequent compiler
changes. The mixed case in [machine-rewrite.test.ts](../../test/epsil/machine-rewrite.test.ts)
sums 1,000 terms and checks both the sum and a released quotation. For
the numerical control, omit the declaration of q and the second conjunct.
Compile with `structured: true`, link once per sample and assert true on
every call. Use the [AH survey commands](machine-phase-ah.md#reproduction)
for the applications. All timings are medians in milliseconds on Node
26.13.0 after one warmup, with five samples and ten replays per sample.

| Program | Bytes before → AI | Compile before → AI | First before → AI | Replay before → AI |
| --- | ---: | ---: | ---: | ---: |
| Numerical control | 589 → 589 | 13.21 → 12.33 | 0.037 → 0.035 | 0.0167 → 0.0172 |
| Mixed loop | 374 → 763 | 9.37 → 9.57 | 8.93 → 2.38 | 8.86 → 2.52 |
| Circuits and control | 55,017 → 55,017 | 598.4 → 510.9 | 58.0 → 49.8 | 55.6 → 47.9 |
| Logic and sets | 41,072 → 41,072 | 300.3 → 314.3 | 100.6 → 105.0 | 99.2 → 104.6 |
| Polynomial algebra | 53,044 → 53,044 | 2732.8 → 2726.1 | 71.5 → 75.5 | 69.5 → 70.1 |
| Rewrite rules and transforms | 54,891 → 54,891 | 527.6 → 531.4 | 577.9 → 570.8 | 575.5 → 567.6 |

The mixed loop uses the same IR as the numerical control. Its entry
grew by 389 bytes and replay took 72% less time. It still pays for
the symbolic provider on each execution. The two small cases count
entry bytes. The applications include generated helpers. Their body
counts and sizes were unchanged and timings varied in both directions.
On the 18-core shared machine the load averages for the baseline
application run were 2.4/2.2/2.1 → 3.2/2.7/2.3. The lock covering both
loop measurements and the updated applications ran at 3.1/2.8/2.4 →
3.0/3.5/2.9.

All 44 survey records matched in each profile, including logs, replays
and declines. Each compiled 33 applications, returned 32 summaries and
passed 20 applications in full. Ordinary numbers passed 2,315 of 2,428
checks and bounded integers passed 2,379. Seven tests in one file cover
selection, replay, comparison exits, exact fractions and held reads.
The final diagnostic fix kept lexical reads out of Core call counts.
No snapshot changed.

All 2,163 tests in 51 machine suites passed. The core set passed 6,331
with 12 skipped. Type checks, lint, static scans, dependency checks and
both reviews passed. The full suite remains with the nightly run.
