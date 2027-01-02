# Phase AS — Preparing the two observations of a closed value

[Phase AR](machine-phase-ar.md) moved integration out of replay for a
stored constant. About two milliseconds remained in the following case
on that run.

```epsil
let p = x^2
let a = integrate(p, (x, 0, 1))
print(a)
N(a)
```

## Where the time went

On an Apple M5 Max with Node 26.13.0 and tsx 4.23.18, constructing a
machine-precision Core engine took 3.87 ms in a startup probe. Creating the
lazy symbolic provider took 0.004 ms and importing the rational into an
existing engine took 0.002 ms. These are separate medians of 100 samples
after 40 engine constructions. An engine without libraries took 0.18 ms.
A CPU profile of 1,200 constructions attributed about three quarters of
the samples to installing the libraries, including building deferred
operator bindings. These figures locate the cost. Compare versions using
the paired runs below because machine load varied between runs.

I tried object literal accessors for deferred operators, combining library
installation and provenance recording, and sharing accessor code with
per-binding state. The last variant improved source replay from 2.52 to
2.21 ms but changed bundled replay only from 1.77 to 1.74 ms. Those
experiments stayed in temporary source archives. The existing decision
to initialize library constants eagerly remains in force (CE-1289).
Reusing a live engine would require proving that no assumptions,
definitions, configuration or private values survive a call, including a
failed or reentrant call.

## Decision

In the opening example the only observations of the prepared result are
its displayed text and its machine value. Core already computes the latter.
The [emitter](../../src/epsil/machine-program.ts) runs the ordinary
symbolic import and console formatter during preparation to obtain the
text. The log call still executes at its original position on each run.
The example prints `1/3` and returns `0.3333333333333333`.

The existing top-level declaration walk checks that every use of an
unchanged result is a direct print, a numerical output or a single-argument
`N` at such an output. At least one print must need the text. The proof
covers direct integrals and AR's stored formulas. For a stored formula
the initializer must have only the integral as its reader. Its slot is
still declared, and both the integral and a prepared print keep their
lexical reads. This preserves a failure before initialization. A second
formula reader, structural inspection, mutation, quotation or assumptions
can keep the live path. The compiler still creates a separate symbolic
provider on every run and creates its engine on demand.

The gain costs one local use check and a map of emitted expressions. The
number of whole-program passes and mathematical planners is unchanged.
The AN inventory still has five selection entry points, seven specialized
helpers and two numerical point implementations.

## Paired measurements

The baseline is `bcc7f04b0`. Separate source archives shared dependencies
and differed only in `machine-program.ts`. The temporary driver ran under
the box lock with `node --import tsx measure.mjs source` and
`node measure.mjs bundle`. For the bundle, esbuild 0.28.2 bundled the
same two exports with `--platform=node --format=esm --packages=external`.
These are local development bundles. Each row alternates revision order,
discards five warmup pairs and reports medians of 15 pairs. First execution
excludes linking. Replay averages ten calls per sample. Every call checks
numeric results to within 1e-14 and compares the ordered log with the
expected exact text. Times are milliseconds. Sizes count UTF-8 bytes of
generated JavaScript.

| Build and case | Bytes AR / AS | Compile AR / AS | First AR / AS | Replay AR / AS |
| --- | ---: | ---: | ---: | ---: |
| Bundle stored | 170 / 117 | 10.2353 / 14.7975 | 2.6740 / 0.0450 | 2.8294 / 0.0157 |
| Bundle direct | 120 / 99 | 11.8067 / 16.7970 | 2.9033 / 0.0493 | 2.9285 / 0.0210 |
| Bundle unprinted | 179 / 179 | 10.7552 / 11.9250 | 0.0319 / 0.0317 | 0.0136 / 0.0133 |
| Bundle trig | 182 / 127 | 31.3560 / 36.1960 | 3.4578 / 0.0403 | 2.8275 / 0.0151 |
| Bundle mixed | 212 / 212 | 14.6663 / 15.1153 | 2.6644 / 3.0521 | 2.8647 / 3.0511 |
| Bundle assume | 257 / 257 | 4.4771 / 4.9900 | 5.7288 / 5.6663 | 5.4120 / 5.5976 |
| Bundle sine | 249 / 249 | 9.1438 / 9.6833 | 0.0512 / 0.0510 | 0.0299 / 0.0304 |
| Source stored | 170 / 117 | 14.8558 / 18.9287 | 3.3492 / 0.0664 | 3.8938 / 0.0312 |
| Source direct | 120 / 99 | 14.9024 / 16.8548 | 3.5390 / 0.0577 | 3.5570 / 0.0318 |
| Source unprinted | 179 / 179 | 14.1038 / 16.1584 | 0.0367 / 0.0397 | 0.0167 / 0.0197 |
| Source trig | 182 / 127 | 45.9192 / 53.2165 | 4.2190 / 0.0541 | 3.9333 / 0.0248 |
| Source mixed | 212 / 212 | 17.5824 / 18.7627 | 3.3337 / 4.0572 | 3.4857 / 3.8002 |
| Source assume | 257 / 257 | 6.5697 / 5.9595 | 7.8715 / 7.5271 | 8.0016 / 7.1429 |
| Source sine | 249 / 249 | 14.0715 / 12.1632 | 0.0861 / 0.0875 | 0.0645 / 0.0616 |

Stored replay was about 125 times faster from source and 180 times faster
in the bundle. The added compile time was about 4.1 and 4.6 ms
respectively. Including the first execution, both recovered that cost
on the second call. The stored example shrank by 53 bytes. The cost of
a fresh engine itself was unchanged in the source code. Its measured
median varied by about 5% between the two copies. The mixed result ran
about 9% slower in the source pair with identical code. Small differences
in the controls are inconclusive.

The direct control inlines `x^2` and omits the declaration of `p`. The
unprinted control drops the print. The trigonometric case uses
`const p=sin(x)` and `evaluate(p)`, with expected text `1 - cos(1)`.
The mixed case returns `[a,p |> x -> 3]`. The assumption control prepends
`assume(x>0)`. The sine control substitutes 250 integers into
`sin(x/250)`. The last three and the unprinted control have identical
generated code in both revisions.

## Coverage and checks

A separate machine-precision interpreter run with JIT off verified all
seven reference values and ordered logs. The controls also compared
equal as generated source.

With the clock fixed for the calendar program, all generated JavaScript
and service requirements matched AR for the 33 compiled applications in
each profile. The ordinary profile produced 1,181,804 bytes, the bounded
integer profile 1,182,777. Each profile had the same nine declines and two
multi-file exclusions. Since the artifacts, runtime and fixtures are
unchanged, the [AR execution results](machine-phase-ar.md) were reused.
Each profile completed 32 programs and passed 20 in full. The application
suite demonstrates preserved coverage. The gains above apply to the
focused examples.

The changed checkout passed type checking, oxlint, ast-grep and the
dependency check. An independent reviewer checked the change. Production
adds 66 lines and removes one in one file. Five new cases in one test file
cover the observations, nested runs of the same entry, recovery after
a throwing logger, reads before initialization, later assignments and a
second formula reader. Core and the public API are unchanged.

All 52 machine suites and 26 Core suites passed together, with 9,179
passing tests, 12 skipped and 1,356 unchanged snapshots. The full suite
last passed on `f29a5cc62`. The localized compiler change was covered by
the targeted checks and the application comparison.

## Next step

The mixed case still constructs Core values when its second reader
already has a numerical substitution kernel. Investigate whether that
kernel can report that it has consumed the read. This could replace the
single-reader check without teaching the declaration emitter which
substitutions are safe. Measure the number of real applications that
would benefit before extending this optimization.
