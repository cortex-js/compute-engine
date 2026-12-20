# Epsil and Tycho compilation coverage at 0.229.1

Measured December 19, 2026 on macOS arm64, Node 26.13.0, with Compute Engine
at `5f18c929c8a77365728d08f6a507272168fe1ef5`. The question is which programs
could benefit from more compiler support. These counts measure acceptance.
They do not establish a speedup or correctness for every input.

## Epsil applications

All 26 applications ran and the interpreted runs reported 1,595 checks passed,
zero failed. To repeat from the release checkout, run

```sh
node --import tsx benchmarks/epsil-applications.mts --no-timing --json /tmp/apps.json
```

Count one row per called top-level function within each program. Exclude the
56 names starting with `check` from the 789 rows, as in the
[earlier survey](compile-benchmark-2026-12-15.md#measured-again-december-19-2026).
Both probes compile to JavaScript with fallback disabled. The typed probe
wraps the function using its declared parameter types. The closed probe uses
the operands of the slowest observed invocation.

| Result | Closed accepts | Closed declines | Total |
| --- | ---: | ---: | ---: |
| Typed accepts | 122 | 2 | 124 |
| Typed declines | 185 | 424 | 609 |
| Total | 307 | 426 | 733 |

The earlier survey at `add46a88a` counted 301 closed successes. Selection
depends on timing. A second, instrumented census at the release revision
counted 306, with one change in acceptance (`strongProbablePrime`). The net
gain of six over the earlier survey cannot be attributed to individual changes.

Of the 307 closed successes, 247 matched the interpreter on replay, 54 were
not compared and four threw on integer stores (both `lcg` functions, `mtInit`
and `mtFirst`, [CE-3234](../../issues/CE-3234.md)). Two comparisons differed.
`observedOrder` gave 4.79005 versus 4.79000, the previously observed
floating-point difference. For a missing `floorKey`, the harness printed
`null` versus `undefined`. A reduced call with keys 11 and 13 and query 5
returned JavaScript `NaN` (serialized as `null`), with `IsMissing` true and
`Coalesce` returning the supplied default.

### Where to investigate

The 307 functions account for 41.5% of summed interpreter self time, compared
with 40.8% in the earlier survey. Divide the sum of `selfMs` for the relevant
rows by the sum for all 733. This excludes time in nested measured functions.
One pass gives a rough ranking. A row's first diagnostic may mask further
declines, and a successful sample need not cover the function's other calls.

| Selected first closed diagnostic | Functions | Programs | Self time | Example |
| --- | ---: | ---: | ---: | --- |
| Value of a loop | 1 | 1 | 10.08% | `compileNode` |
| Unsupported or unproven object field read or store | 44 | 6 | 7.68% | `train`, `forward` |
| Unsupported `ReplaceAll` | 6 | 4 | 4.37% | `bfgs`, `atState` |
| Application of a nonliteral callback | 1 | 1 | 3.37% | `solveIVP` |
| Record parameter or result on a recursive call | 4 | 2 | 3.13% | `fftRadix2` |
| Possibly out-of-range index into a restricted element type | 9 | 6 | 0.86% | `sdirkStep` |
| Dictionary key unknown at compile time | 8 | 3 | 0.35% | `viterbi` |
| Unsupported pipe stage | 4 | 3 | 0.05% | `escapeHtml`, `inline`, `kneighbors`, `hmacSha256` |

1. For application coverage, start with object fields. In
   [machine-learning](../../test/epsil/applications/machine-learning.epsil),
   `forward` and `train` first decline at `net.b1`, a declared `list<real>`.
   Together they account for 1,001 calls and 3.11% of self time. Try the
   read-only path first. Check the matrix fields and aliases through an
   in-place training step before admitting writes.
2. For a single expensive program, isolate the recursive `match` arms in
   `monkey-interpreter`. Determine where the caller discards the loop result
   before lowering those arms as statements. Preserve `Nothing` wherever a
   value is observed. A general loop-value change has little corpus evidence.
3. For pipe syntax, try a single explicit topic in first argument position.
   Require the same binding, evaluation order and single evaluation as the
   interpreter. In `text-and-data`, rewriting the three
   `|> stringReplace(_, …)` stages of `escapeHtml` as nested calls compiled
   and agreed with the interpreter on `"<&>"` (`"&lt;&amp;&gt;"`).
   The same experiment on `kneighbors` still declined at its declared
   `list<integer>` result. Count each complete function after the change.

For reusable functions, 373 typed probes first rejected an input type and
158 of those accepted the closed call. For a bare `list` the counts were 92
and 48 across 15 programs. Try a typed wrapper where the host knows the
domain. With the numeric `Ordered` implementation from `data-structures`,
`lowerBound` declined with `list` and `unknown`, but a `list<real>`, `real`
wrapper compiled and returned 3 for `[1, 3, 5]` and 4, matching the interpreter.
A single sampled list cannot establish the element type for all callers.

## Tycho Showcase

The final reader outcomes were identical across 119 documents on the
installed 0.229.0 package and the 0.229.1 source. Of 419 series cells,
413 had at least one supported outcome, including data and native readers.
This is a resolver audit. It does not test rendered pixels or prove every
function of a series is available.

| Target | Successful compile records | Supported final outcomes |
| --- | ---: | ---: |
| JavaScript | 496 / 513 | 261 / 266 |
| Interval JavaScript | 100 / 104 | 50 / 268 |
| GLSL | 118 / 119 | 122 / 272 |

The left column counts deduplicated attempts, including setup. The right
counts target availability for resolved paths. A series may have several
paths and targets, including targets never attempted. The other 221 outcomes
were 213 data, three native and five reader errors. Comparing all 1,027
outcomes avoids treating a successful alternative as a lost plot.

**Check Tycho's audit path first.** Five series failed resolution because a
formula colour reached a step expecting a function colour
(`quaternion-julia-set`, `coral`, `agate`, `nautilus`, `filigree`).
The remaining cell, `exoplanet-transit` series 0, had a successful JavaScript
compile for its circle but an unavailable parametric reader at `0.fn`.
Check the conversion and reader tags against the live resolver before
inferring a rendering failure. The other four unsupported JavaScript
outcomes selected GLSL.

The 22 failed compile records on 0.229.1 break down as follows.

- 16 JavaScript setup attempts lacked declared symbolic types in
  `lagrange-points` and `elliptic-curve-group-law`. Inspect the host declarations.
- One JavaScript setup attempt in `othello` could not prove that `B[65]`
  satisfies the integer parameter of `legal`. Check the board representation
  and index guarantee before widening compilation.
- Four interval attempts declined complex values in `mandelbrot-set`,
  `mandelbrot-colorings` and `exoplanet-transit`. One GLSL attempt declined
  a complex list in `exoplanet-transit`. All five had another selected target.
  Extending those backends is a lower priority for availability.

### Repeating the comparison

Use the same Tycho checkout for both runs. The audit entry point was
`scripts/audit-ce-codegen.mts` (SHA-256 prefix `d0987639b1c15d8b`).
For a single document with an installed CE package, run from Tycho

```sh
npx tsx scripts/audit-ce-codegen.mts --compile-profile ir \
  --showcase-only exoplanet-transit --full /tmp/transit.json \
  --digest /tmp/transit-digest.json
```

For this comparison, two temporary esbuild bundles captured the same
Showcase before the dependency upgrade. One used normal package resolution.
The other resolved CE imports to the corresponding TypeScript entry points
in `src/`. Each ran in a fresh Node process from Tycho with the audit's
`ir` profile, retries and compile telemetry enabled. Run `runShowcase()`
alone, count `dedupe()` and `declineCases(entries)`, and compare `outcomes`
before the CLI appends document records. Match by document, cell, member,
path and target. Both ordered input manifests matched (SHA-256 of compact
JSON, `74bec603b2c6d474314915f066bc57ded5e7d45ccfe60876e54f981a4f1cc029`).
