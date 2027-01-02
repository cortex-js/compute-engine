# Phase AQ — Exact reads of stored integrals

[Phase AP](machine-phase-ap.md) left a question about combining numerical
substitution with an exact observation of the same formula. On `c68b6545f`,
the following program declines with “Cannot close this symbolic expression.”

```epsil
let p = x^2
let a = integrate(p, (x, 0, 1))
print(a)
[a, p |> x -> 3]
```

Removing the print still leaves the decline. Replacing the last line with
`N(a)` allows compilation but prints `0.3333333333333333`. The interpreter
prints `1/3`. Writing `evaluate(p)` gives the same problem.

## Two decisions

The [formula planner](../../src/epsil/machine-formulas.ts) followed a
returned cell up to the whole list and tried to close the sibling substitution
as part of the integral. The output walk already identifies individual
returned cells. Stopping there lets each sibling choose its implementation.

The [inspection walk](../../src/epsil/machine-rewrite.ts) only protected an
integral when the compiler could compute it from the syntax alone. A stored
formula can require the same protection even when its value comes from a
parameter or a write. The walk now follows those results as well. An exact
read can coexist with a numerical exit, including inside a helper called
with the same binding or native operands. The program above prints `1/3`
and returns the machine values of one third and nine.

There is one preparation of a closed integral. Formula lowering, prepared
Core calls and symbolic emission share its exact and machine results.
A live formula uses the existing Core call at the original execution site.
Its variable stays syntax and its bounds are caller values. The compiler
reuses the effect analysis to exclude possible program closures. Held
parameters and bounds that read the dummy binding also fall outside this
live path. Independent review found all three hazards. The regression
tests require a decline before any print for the unsafe examples.

## Limits

The inspection walk still distinguishes numerical models, substitution
points and integrals. A point can have unfilled coordinates. An integral
can travel through arithmetic to an approximate result. A helper with
other model arguments still uses the prior model test. Broadening that
test to every mixed use sent unrelated arithmetic in
`interpolation-quadrature.epsil` through Core and caused a runtime error.
The application survey caught it.

This is a local improvement with a net code cost. The AN inventory still
has five selection entry points, seven specialized helpers and two point
implementations. No new pass or mathematical handler was needed. One
closed-integral proof now serves three consumers, but an observed live
value can still select symbolic execution for a whole program.

## Measurements

The two archives start at `c68b6545f`, with only the five production files
changed in the candidate. The commit after AP changed issue records.
The machine, dependencies and application fixtures match AP. Runs used
an Apple M5 Max, Node 26.13.0 and tsx 4.23.18 under the shared lock.

For the small programs, alternate the two versions in one process, discard
three warmup pairs and take the median of nine pairs. First execution
excludes linking. Each replay sample averages ten calls. Check every
numeric result to within 1e-14 and compare ordered prints, accounting for
the incorrect baseline print. Sizes are UTF-8 bytes of the generated body.
Times are milliseconds. A dash denotes a decline.

| Case | Bytes AP / AQ | Compile AP / AQ | First AP / AQ | Replay AP / AQ |
| --- | ---: | ---: | ---: | ---: |
| Direct | 48 / 48 | 12.07 / 11.00 | 0.034 / 0.034 | 0.017 / 0.016 |
| Direct with print | 120 / 120 | 10.06 / 10.14 | 2.513 / 2.470 | 2.542 / 2.575 |
| Stored | 179 / 179 | 12.13 / 11.46 | 0.035 / 0.035 | 0.016 / 0.017 |
| Stored with print | 222 / 197 | 12.00 / 4.44 | 0.038 / 4.229 | 0.017 / 4.153 |
| Independent cells | — / 198 | — / 11.30 | — / 0.036 | — / 0.017 |
| Mixed with print | — / 239 | — / 7.55 | — / 3.970 | — / 3.944 |
| Mixed loop with print | — / 327 | — / 8.54 | — / 3.865 | — / 3.937 |
| Sine loop | 249 / 249 | 8.34 / 7.84 | 0.078 / 0.080 | 0.059 / 0.061 |
| AP helper loop | 514 / 514 | 9.37 / 9.80 | 3.521 / 3.366 | 3.908 / 3.688 |

The direct control replaces `p` with inline `x^2` and omits the declaration.
The stored control uses the two declarations above and ends with `N(a)`.
The mixed loop replaces the second returned cell with
`[p |> x -> k for k in 1..250]`. The sine control substitutes the same
indices into `sin(x/250)`. The AP control prints the exact substitution of
one into `x/3` and calls the helper `g(t) = t*t + 1` on its approximation
250 times with an unrelated stored rule.

Correcting the stored print shifts the integral from preparation to each
execution. That costs about four milliseconds per replay in this example.
The 250 substitutions add little to the cost of the mixed example. The
sine control remains near 0.06 ms. These timings do not establish a
general speedup.

## Applications

Run `node --import tsx scripts/epsil-structured.mts --json` in both
archives, then repeat with `--words`. The 88 records match byte for byte,
including declines, exceptions, first and replay summaries and logs.
The following agreement counts reuse AP's interpreter run because the
interpreter, fixtures and records are unchanged.

| Profile | Compiled | Completed | Fully passed | Checks | Same summary | Same summary and logs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary | 33/44 | 32 | 20 | 2,315/2,428 | 22 | 22 |
| Bounded integers | 33/44 | 32 | 20 | 2,379/2,428 | 23 | 22 |

The exception in `optimization.epsil` predates AQ. AC measured different
fixtures and assertions. See [AP](machine-phase-ap.md) for the historical
comparison and application timings. This phase times the focused programs
above and reruns the application behavior survey.

## Next step

Measure how often an observed stored formula can reuse a closed initializer
without moving evaluation across a write or effect. A useful next change
would let Core compute the exact value once for a proven constant and keep
the live call for parameters and mutable inputs. Compare against the cost
of simply leaving those calls live before adding another proof.

## Checks

The 52 machine suites and 26 Core suites passed together. There were
9,166 passing tests, 12 skipped and 1,356 unchanged snapshots. Type
checking, oxlint, ast-grep and the dependency check passed. An independent
reviewer checked the production diff and the fixes. Production adds 102
lines and removes 43 across five files, including moving the existing
effect analysis into a local variable. Two test files change, replacing
one decline expectation with positive coverage and adding 15 net cases.
There are no API, language or snapshot changes.
