# Phase AN — Local representation selection

## Diagnosis

[AC](machine-phase-ac.md) separated uses by binding identity. [AD](machine-phase-ad.md)
through [AF](machine-phase-af.md) replaced polynomial ownership with ordinary
value transport and projections. These proofs paid for specific transformations,
including erasing a model, checking a bounded expansion and extracting a
numerical root list. They are expensive admission tests for simply passing
an expression to another Core operation.

[AG](machine-phase-ag.md) gave syntax an entire program. That protected
quotation, active escapes, held parameters and exact fractions. It also made
a stored rule change unrelated code. [AH](machine-phase-ah.md) showed a
better division of work for Boolean expressions. Keep short circuits and
native booleans in the compiler. Send unresolved propositions to Core.
[AI](machine-phase-ai.md) through [AK](machine-phase-ak.md) recovered slices,
checked results at exit and admitted ordinary rule values. [AL](machine-phase-al.md)
shared scalar operations, and [AM](machine-phase-am.md) removed guesses
about whether a computed value was polynomial.

Two decisions still disagreed in AM. The emitter skipped all prepared
Core calls in a program with syntax. The local slice compiler admitted a
polynomial point but refused division and sine anywhere in such a program.
The first decision lost a closed integral. The second rebuilt and applied
250 rules even when all the samples went straight to numerical output.

## Decision

[Formula preparation](../../src/epsil/machine-formulas.ts) now identifies
the values delivered to the caller. Descend through list and tuple cells
and the body of a returned comprehension. Stop at a binding, a call,
a guard or a source. This walk touches only the result structure. It
does not follow aliases, trace all consumers or evaluate any expression.

- [Prepared calls](../../src/epsil/machine-core-calls.ts) use these sites
  as candidates when exact values could be observed. Closed scalars and
  arrays share a table and an emission path. Existing closure checks still
  apply to held integrands. Nothing enters a quotation looking for work.
- [Scalar slices](../../src/epsil/machine-slices.ts) can approximate a
  returned point using the same real unary operations as closed formulas.
  Core canonicalizes the evaluated formula before substitution. Ordinary
  numerical blocks retain their original operation order. A denominator
  must be a nonzero finite literal on this path. Rounding stops permission
  to approximate. In an early version, floor(x/100*100) at 29 gave 28.
- [Rule selection](../../src/epsil/machine-rewrite.ts) recognizes rule
  values even without a subsequent replacement. Direct rules of a point
  remain eligible for numerical lowering. A stored rule and a direct
  point can read the same expression. Its initializer still runs once.
  The [tests](../../test/epsil/machine-symbolic.test.ts) also check a
  structural read of an exact sine and a comprehension source containing
  a rational.

The compiler still needs all uses before changing storage, removing a
binding, specializing a function, or assuming all its callers pass native
arguments. The same applies to checking direct held calls and preventing
private handles escaping in closures. The ordering of effects, lexical
identity, imports and host admission remain program responsibilities.
An exact expression, rule or proposition can travel in the same private
store. A quotation additionally needs written names and delayed reads.
A new Core operation with a supported contract should reuse the value
route. A separate kernel needs evidence of speed or a semantic requirement.

## Cost and limits

Production gained 81 lines and lost 52 across six files, a net increase
of 29. The cost includes the result walk and recognizing standalone rules.
One test file adds nine cases. No snapshots changed.

| Decisions counted by entry point | AC | AM | AN |
| --- | ---: | ---: | ---: |
| Formula, polynomial or symbolic use, rewrite, prepared Core calls, numerical slices | 4 | 5 | 5 |
| Specialized helpers for derivatives, integral tables, recurrences, closed identities, indexed rules, formula records and ODE systems | 7 | 7 | 7 |
| Separate tables for prepared scalar and collection values | 2 | 2 | 1 |

This inventory counts selection functions, including helpers called by
other planners. It excludes the common lexical and shape analysis.
AC had polynomial use analysis and no quotation selector. AM and AN
both have symbolic use analysis and the separate quotation selector.
There are still two independent ways to compile numerical points, model
specialization and local slices. Three separate tests for approximation
(final statement, absence of syntax, arithmetic exclusions) now consult
one result set, with operation-specific checks. Two tables of prepared
values became one. No new whole-program pass, mathematical handler,
runtime representation or provider was added.

This is a partial change. Syntax still prevents model erasure, the
general symbolic use analysis and prepared equation services with
potentially live arguments. A stored exact integral used by head can
still decline. A whole quotation program still pays for a fresh Core
engine on replay. No retry is safe after earlier effects. Next, measure
the fixed provider cost separately and test whether the general Core
value path can replace more of the forward use analysis. Keep the
proofs for bounded expansion and erasure until those transformations
can be removed or justified independently.

## Evaluation

The baseline is AM at `d9953af42`. The control at `0495edd39` includes the
subsequent list-bound and integration refactor commits. Neither changed
Epsil or its application sources. Apply only the six production files to
that control for AN. Use the same dependencies and Node 26.13.0. The
shared checkout also had another session's integration changes during
validation. All comparative timings below exclude those edits.

Run these commands under the shared lock in each checkout. The final
command supplies an independent interpreter reference in the shared
checkout, with automatic JIT off. Use its returned strings and ordered
logs for comparison, excluding its timings.

```sh
node --import tsx scripts/epsil-structured.mts --json > ordinary.jsonl
node --import tsx scripts/epsil-structured.mts --json --words > words.jsonl
grep -E '^\{"name":"(logic-and-sets|rewrite-rules-and-transforms|polynomial-algebra|interpolation-quadrature)"' ordinary.jsonl > active.jsonl
node --import tsx benchmarks/epsil-structured.mts --survey active.jsonl
node --import tsx benchmarks/epsil-machine-reference.mts > reference.jsonl
```

Both 44-row surveys matched byte for byte across AM, the control
and isolated AN. The concurrent checkout gave the same two files.
The comparison includes diagnostics, ordered logs, both returns and
the existing real substitution exception in optimization.

| Profile | Compiled | Completed twice | Fully passed | Checks | Same summary as interpreter | Same summary and logs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary | 33 | 32 | 20 | 2,315/2,428 | 22/32 | 22/32 |
| Bounded integers | 33 | 32 | 20 | 2,379/2,428 | 23/32 | 22/32 |

The interpreter passed 32/44 applications, including 27 of the 32
compiled completions. Bounded integers recovered the probability and
simulation summary but its log still differs. Both profiles also differ
from the interpreter on circuits, combinatorics, compression, geometry,
interpolation, ODEs, polynomial algebra, quantitative finance and signal
processing. These are existing application-level comparisons. Matching
a summary and log does not establish equality of intermediate values.

[AC's portable corpus](machine-phase-ac.md#application-coverage) had
30 compilations, 29 completions and 19 full passes, with 2,047/2,153
ordinary and 2,111/2,153 bounded checks. Its programs and assertions
differ. The historical gains predate AN and its wall times are not a
paired baseline.

### Local workloads

Use the following program for the mixed sample. Omit the first two
lines and return just the comprehension for the plain control. Replace
the plain initializer by `x^2+2*x+1` for the polynomial control.

```epsil
let r=Rule(y,3)
let a=replaceAll(evaluate(y+1),r)
let p=sin(x/250)
[a,[replaceAll(evaluate(p),Rule(x,k)) for k in 1..250]]
```

For the integral cases use the first two lines and return
`[a,integrate(x^2,(x,0,3))]`. The inline variant puts `Rule(y,3)`
directly in the replacement and omits the rule declaration.

In one process rotate the three versions in order AM, control, AN.
Use machine precision and `compileEpsil(source, { structured: true })`.
Discard three warmup rounds. Report medians over nine further rounds.
Link once per sample. Measure compilation, first call and the mean of
ten replays separately in milliseconds. Check every result outside the
timed interval against 4, 9, the 250 sines to absolute error below
1e-14 or the squares of 2 through 251. Bytes count the entry alone.

| Workload | Version | Bytes | Compile | First | Replay |
| --- | --- | ---: | ---: | ---: | ---: |
| Plain sine | AM | 249 | 11.35 | 0.079 | 0.058 |
| | Control | 249 | 11.29 | 0.079 | 0.058 |
| | AN | 249 | 11.27 | 0.079 | 0.057 |
| Mixed sine | AM | 369 | 4.99 | 29.23 | 27.49 |
| | Control | 369 | 5.00 | 29.51 | 26.62 |
| | AN | 372 | 8.70 | 2.73 | 2.70 |
| Inline integral | AM | 145 | 11.49 | 0.033 | 0.016 |
| | Control | 145 | 12.79 | 0.034 | 0.016 |
| | AN | 145 | 11.86 | 0.034 | 0.016 |
| Stored rule and integral | AM and control | declined | — | — | — |
| | AN | 155 | 7.69 | 2.17 | 2.31 |
| Polynomial | AM | 303 | 8.50 | 0.072 | 0.053 |
| | Control | 303 | 8.84 | 0.078 | 0.055 |
| | AN | 303 | 8.02 | 0.078 | 0.056 |

The mixed case compiled about 3.7 ms slower and replayed about ten
times faster. The entry grew by three bytes. It still ran about 47
times slower than plain sine. One stored replacement, the formula
initializer and Core setup remain outside the loop. The stored integral
case shows a similar fixed cost. Both integral forms return [4,9].

### Application workloads

The structured benchmark ran AM, AN and then the control in fresh
processes. Each used one warmup, five samples and ten replays per sample.
Medians below are in milliseconds in **AM / control / AN** order.
Bytes include generated helper bodies. Each application had the same
byte count across all three versions. The shared lock covered all runs.
On 18 cores, load moved from 2.73/5.73/10.01 before timing to
2.33/3.97/8.20 after it. The surveys and tests ran before timing.

| Application | Bytes | Compile | First | Replay |
| --- | ---: | ---: | ---: | ---: |
| Interpolation | 37,252 | 386.4 / 378.6 / 389.1 | 36.7 / 36.6 / 41.6 | 34.8 / 34.9 / 34.3 |
| Logic | 41,072 | 294.0 / 293.1 / 295.1 | 100.3 / 98.5 / 97.9 | 99.0 / 95.9 / 96.9 |
| Polynomial algebra | 53,096 | 2784.9 / 2781.1 / 2786.1 | 71.8 / 70.6 / 70.2 | 67.9 / 66.1 / 66.6 |
| Rewriting | 54,907 | 522.9 / 522.2 / 525.4 | 528.7 / 524.8 / 522.1 | 525.1 / 522.5 / 523.2 |

Replay moved by at most 2.2% against AM. Interpolation's first call
rose 13% while its replay fell slightly. One process per version cannot
establish a persistent change. These applications establish no general
speedup.

## Checks

All 2,277 tests in 51 machine suites passed before the final list fix.
The first implementation marked cells alone. Both a differential probe
and Claude review found that the formula planner can emit the entire
list at once. The final version marks both. Five affected suites passed
254 tests including the two new list cases, and both isolated surveys
matched AM again. The Core set passed 6,422 with 12 skipped. Type checks,
lint, static scans, dependency checks, Codex review and the follow-up
Claude review passed. No public syntax or API changed. The full suite
remains with nightly validation.
