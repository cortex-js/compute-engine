# CE-3236. Declared sums in Epsil applications, December 16, 2026

Of the [96 closed calls first blocked by a variant constructor](compile-declines-2026-12-15.md#c001--variant-constructor),
31 now compile and match the interpreter. A different sample of
`orbital-mechanics/shapeOf` also reached a constructor and compiled.
Together the 32 functions took 3,117.52 ms of the 100,329.43 ms of
interpreter self time in the baseline (3.11%). The 24 new typed wrappers
accounted for 474.35 ms (0.47%). The sets overlap. These shares measure the interpreter time
covered by successful compilation.

| JavaScript form | Before | After | New | Lost | New results checked | New mismatches |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Closed call | 124 | 156 | 32 | 0 | 32 | 0 |
| Typed wrapper | 55 | 79 | 24 | 0 | 24 | 0 |

The closed calls gave 142 matches, 12 unchecked results and the same two
`lcg` differences as before ([CE-3234](../../issues/CE-3234.md)).
Seven existing successes became checkable because the benchmark can now
compare dictionary keys and values. The wrapper check ran only on new
successes. All 26 program summaries stayed the same.

## What still declines

Of the original 96 closed cases, 65 still decline. For example, Monkey's
`evalNode` takes a mutable environment and `show` reaches a string join.
Six calls in circuits-and-control reach `Field(e, "a")` before
selecting a constructor. A pattern can extract a field
when its type is settled. A generic field or a tuple operand can still
lack a supported representation.

Of the 13 typed cases first blocked by a constructor in the earlier
survey, six now compile. Other typed gains come from accepting a sum
at entry. The benchmark leaves the argument of AVL `height` untyped.
An explicit `avl<integer>` argument compiles. Conversely, the typed
`computational-geometry/depthOf` works while constructing its input
from a literal point still declines.

## Follow-up on common fields in circuits-and-control

With `167f7c18d` as the baseline, the same six calls now get past both
endpoint reads. Of 47 functions observed in this application, closed
successes increased from 10 to 11 and typed successes from 2 to 3.
No success was lost. The application reported 67 passes in both runs.

| Function | First decline before | Result after, both forms |
| --- | --- | --- |
| `nodeCount` | `Field(e, "a")` | 3, matching the interpreter |
| `allStamps`, `assemble`, `solveCircuit`, `vOut`, `transient` | `Field(e, "a")` | `e is vsource` inside `hasBranch` |

The benchmark was `benchmarks/epsil-applications.mts` on Node 26.13.0,
without timing, limited to `circuits-and-control`. Temporary instrumentation
saved each of the six closed calls as MathJSON in the baseline and checked
the round trip in both runs. It also saved `hasBranch` and `stamps` as
controls. The `nodeCount` sample had one voltage source, four resistors
and one current source. Both the closed call and the typed wrapper on
the converted operands gave the same value. No new mismatch was observed.
The five declines produced no compiled value to compare.

The endpoint fields have integer types on every constructor. Their
maximum is an integer when present. The empty list gives `NaN`, so the
compiled function preserves that possibility in its result. In a separate
diagnostic probe, equivalent constructor patterns in place of the type
tests reached the `number` field `r` of `resistor` in `stamps`. Restricting
the probe's component values to reals then reached the alternative pattern
`dcOp() | newton(_)`. Neither probe changed the application or the counts.

## Method and timings

Run `npx tsx benchmarks/epsil-applications.mts --no-timing --json <file>`
with Node 26.13.0 on the shared Mac, on `1030125a8` and with CE-3236
applied to that revision alone. Both runs found 793 functions across 26
programs. Excluding the 56 names starting with `check` leaves 737 in
both runs. Pair on program and function. The program runs with automatic
compilation off for profiling, and explicit compilation disables fallback.

Local instrumentation saved the baseline call's MathJSON, reused 524
identical calls and replayed 165 changed samples after checking a round
trip. A free symbol in `lagrange` needed the original program binding.
The other 48 pairs declined in both forms on both runs. Every new closed
success had either identical (22) or replayed (10) operands. For new typed
wrappers the corresponding counts were 17 and 7. The check passed the
interpreted operands in their JavaScript representation to each new
wrapper and compared the result with evaluation of the same call.

For new closed successes only, the local run enabled the benchmark's
five-sample median after comparing values. Compile time is a single
measurement. Repeated runs reuse constant inputs and can share entire
trees. Interpreter time includes conversion to JavaScript. The box load
at acquisition was 3.6 / 7.7 / 8.8 and at release 4.2 / 4.7 / 7.0
on 18 cores. Very short calls are sensitive to loop overhead.

| New closed call | New typed wrapper | Compile ms | Interpreted µs | Compiled µs |
| --- | --- | ---: | ---: | ---: |
| `compression-codecs/lzssDecode` | yes | 5.27 | 11,316.58 | 1.0714 |
| `data-structures/height` | — | 2.34 | 4,397.77 | 0.0072 |
| `data-structures/mk` | — | 3.00 | 7,252.15 | 0.0229 |
| `data-structures/rotateRight` | — | 7.28 | 12,778.10 | 0.0311 |
| `data-structures/rotateLeft` | — | 4.62 | 15,040.63 | 0.0285 |
| `data-structures/balanceOf` | — | 2.81 | 12,059.38 | 0.0192 |
| `data-structures/rebalance` | — | 13.71 | 69,979.58 | 0.0759 |
| `data-structures/isAVL` | — | 5.14 | 55,490.37 | 0.1336 |
| `machine-learning/classIndex` | yes | 1.73 | 65.66 | 0.0020 |
| `machine-learning/predictTree` | yes | 1.94 | 1,041.32 | 0.0237 |
| `machine-learning/depthOf` | yes | 1.66 | 1,147.66 | 0.0228 |
| `machine-learning/leaves` | yes | 2.76 | 1,455.15 | 0.0397 |
| `monkey-interpreter/typeName` | yes | 2.23 | 103.20 | 0.0053 |
| `monkey-interpreter/unaryOp` | yes | 3.78 | 349.76 | 0.0574 |
| `ode-solvers/crosses` | yes | 3.25 | 152.01 | 0.0026 |
| `orbital-mechanics/shapeOf` | — | 2.99 | 181.56 | 0.0065 |
| `orbital-mechanics/periodOf` | yes | 2.38 | 328.00 | 0.0117 |
| `orbital-mechanics/describeConic` | yes | 0.88 | 85.02 | 0.0126 |
| `pde-and-structures/advect` | — | 5.95 | 258,280.46 | 13.9164 |
| `signal-processing/cosineTerms` | yes | 2.30 | 103.42 | 0.0064 |
| `statistics/cdfOf` | yes | 20.61 | 9,158.17 | 0.1314 |
| `statistics/pmfOf` | yes | 2.33 | 352.05 | 0.0110 |
| `statistics/quantileOf` | yes | 43.53 | 608,040.54 | 10.6648 |
| `statistics/tTest1` | yes | 22.11 | 5,823.08 | 0.1723 |
| `statistics/welch` | yes | 23.46 | 6,035.46 | 0.2040 |
| `statistics/pooled` | yes | 22.46 | 6,256.69 | 0.2118 |
| `statistics/anova` | yes | 25.97 | 3,926.09 | 0.2511 |
| `statistics/ks1` | yes | 21.91 | 11,383.04 | 0.5461 |
| `statistics/corrP` | yes | 17.89 | 3,252.36 | 0.1252 |
| `symbolic-calculus/classifyRoots` | yes | 2.23 | 127.09 | 0.0023 |
| `symbolic-calculus/rootKind` | yes | 0.89 | 75.74 | 0.0122 |
| `symbolic-calculus/dependsOn` | yes | 3.65 | 105.19 | 0.0118 |
