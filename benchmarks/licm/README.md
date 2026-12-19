# When does loop motion pay?

19 December 2026 · [Earlier placement study](../frame/PLACEMENT.md) · [Driver](driver.mjs)

**Keep the shared operand query and the current production policies.**
The one clear reason to retain LICM here is an invariant whole-list
operation inside a dynamic reduction. Requiring proof of a nonempty
loop loses it. Neither conditional speculation nor extracting helper
arguments changed any of the 22 Tycho readers. Both require extra work
at compile time. Keep them in the benchmark until a real workload
demonstrates the opportunity.

## What changed after the complete pipeline

Main at `f684dbe6c`, Apple M5 Max, 18 cores, macOS 27.2.1, Node
26.13.0 with V8 14.6.202.34-node.40 and the system JavaScriptCore
shell, binary64. Capture ran under the shared lock. Load averages went
from 6.67 / 13.06 / 12.46 to 5.91 / 11.42 / 11.89 during the first
check, capture and replay. Some short JSC rounds fell below clock
resolution. The results below use a second replay with longer batches.
It ran under the same lock protocol at load 3.74 / 9.30 / 14.71
through 4.15 / 8.30 / 13.88. Neither start check detected competing
Jest processes. Small differences are descriptive on this shared machine.

### Tycho

Six live Showcase documents yielded 22 successful JavaScript series
readers. Other compilation attempts during setup included fallbacks.
Recompiling stock reproduced all 22 expressions and preambles exactly.
Across seven selected readers all distinct ordinary and prepared sources
agreed with stock on 458,752 cells per engine using `Object.is` on each
component, including nonfinite values. The other 15 readers received
structural checks only. This tests agreement within an engine. It cannot
detect a mathematical error common to all policies.

| Policy | Moves across 22 | Changed ordinary sources | Sum of seven V8 compile medians (ms) |
|---|---:|---:|---:|
| stock | 98 | — | 79.24 |
| off | 0 | 4 | 75.93 |
| costly | 74 | 0 | 78.97 |
| guaranteed | 98 | 0 | 79.74 |
| arms | 98 | 0 | 78.89 |
| summary | 98 | 0 | 81.66 |
| inline128 | 98 | 0 | 78.76 |

The filtered pass still pays for its reverse walk. Saving 24 moves
bought no clear compile win. Turning LICM off changed Caustics and
three Exoplanet sources. Kelvin field had eight stock moves but identical
ordinary output even with LICM off. Its prepared sources differed at
equal size. Source identity after emission is more informative than
counting moves alone.

Stock batch medians in ms, ordinary / prepared. The Kelvin line has
no frame. Parentheses give approximate local counts. The first six
rows use the multi-reader run. Exoplanet uses isolated measurements.

| Reader | V8 | JSC | Ordinary bytes (locals) | Prepared bytes |
|---|---:|---:|---:|---:|
| Voronoi | 47.681 / 8.580 | 20.450 / 4.960 | 29607 (316) | 30170 |
| Kelvin field | 93.170 / 40.025 | 53.330 / 18.810 | 572 (8) | 1185 |
| Kelvin line | 0.109 | 0.330 | 26 (0) | 26 |
| Caustics | 172.302 / 13.560 | 83.560 / 10.920 | 1044 (15) | 2044 |
| Airfoil | 0.961 / 0.916 | 1.590 / 1.450 | 2739 (42) | 2959 |
| Lagrange | 0.315 / 0.322 | 0.280 / 0.280 | 563 (7) | 620 |
| Exoplanet | 3.729 / 3.494 | 2.800 / 2.470 | 1239 (17) | 1776 |

On Caustics, disabling LICM reduced ordinary output to 975 bytes
(12 locals) and prepared output to 2,020. V8 measured 172.25 / 13.52 ms
and JSC 83.17 / 10.98 ms. Preparing a batch accounts for the large gain.
The other filters give the stock Caustics source.

#### Exoplanet and the measurement site

In the shared harness even stock ordinary V8 varied from 3.68 to
11.47 ms across three processes. The prepared stock median was 11.78 ms.
The following control launches a fresh process per distinct expression
with just one evaluator at the call site. Five processes per variant
rotate launch order. Each does eight warmups and 32 timed batches.
The table shows median and range of process medians in ms.

| Source | V8 | JSC |
|---|---:|---:|
| Ordinary stock | 3.729 (3.717–3.879) | 2.800 (2.780–2.820) |
| Ordinary off | 3.769 (3.740–3.954) | 2.800 (2.780–2.890) |
| Prepared stock | 3.494 (3.405–3.588) | 2.470 (2.420–2.560) |
| Prepared off | 3.474 (3.459–3.533) | 2.500 (2.440–3.540) |
| Prepared costly | 3.500 (3.470–3.518) | 2.500 (2.440–2.570) |

The apparent large regression disappears. This changes warmup history
and call-site diversity together, so the data cannot identify a specific
JIT mechanism. There is no reliable reason here to veto LICM on this
reader. Disabling it saves 17 ordinary bytes and one local, or 25 prepared
bytes with unchanged scratch space (120 doubles).

### Loop controls

Median of three process medians per invocation. Columns list stock /
off, with costly third for collection. Taken and skipped compare stock /
arms. Identical sources reuse the same execution time. The scalar control
emits the same 29 bytes under every policy. Its V8 compilation medians
range from 0.157 to 0.171 ms.

| Case | V8 µs | JSC µs | V8 compile ms | Bytes (locals) |
|---|---:|---:|---:|---:|
| scalar | 0.021 / 0.021 | 0.023 / 0.023 | 0.162 / 0.164 | 29 (0) / 29 (0) |
| fixed | 0.313 / 0.313 | 0.308 / 0.303 | 0.218 / 0.180 | 154 (3) / 137 (2) |
| cheap | 0.312 / 0.315 | 0.293 / 0.293 | 0.147 / 0.124 | 481 (6) / 464 (5) |
| nested | 8.482 / 8.408 | 4.922 / 4.922 | 0.194 / 0.174 | 928 (11) / 909 (10) |
| collection | 0.640 / 23.339 / 0.745 | 0.469 / 33.359 / 0.508 | 0.300 / 0.268 / 0.320 | 1157 (13) / 1183 (13) / 1169 (13) |
| taken | 1.750 / 0.299 | 0.322 / 0.303 | 0.224 / 0.267 | 541 (6) / 558 (7) |
| skipped | 1.077 / 0.303 | 0.322 / 0.313 | 0.177 / 0.200 | 541 (6) / 558 (7) |
| small | 0.327 / 0.330 | 0.332 / 0.337 | 0.299 / 0.287 | 522 (7) / 484 (5) |
| thomas | 2.488 / 2.488 | 2.422 / 2.422 | 1.429 / 1.282 | 6912 (90) / 6912 (90) |
| thetaMethod | 20.458 / 20.634 | 19.687 / 20.469 | 4.624 / 4.364 | 16093 (210) / 16063 (208) |

The collection control sums `Max(L) * L[k]` over 256 entries. Hoisting
the maximum removes a repeated scan. The expensive-only filter retains
the scan and moves three instructions instead of five. The static trip
filter emits exactly the disabled version. For a fixed 512-trip sine
sum that filter does move the sine. The nested control has 512 outer
iterations and a runtime inner bound of 32. The sine depends on the
outer index and must stay inside that loop.

For the conditional control the same expression runs with every arm
taken or every arm skipped. Moving the sine changes 512 calls to one
in the first case and **zero to one** in the second, adding 17 bytes
and one local in both. The branch stays in place. Purity alone supplies
no frequency information. Even the skipped case sped up on V8,
which cannot be explained by fewer trig calls. JSC changed little.

The 256-point Thomas solve and ten-step theta method use the Epsil
application definitions with real list types. Independent checks cover
the tridiagonal residual and the propagation factor of a discrete sine
mode to absolute tolerance 2e-11. Scalar references use direct sums
with tolerance 1e-11 times the larger of one and the reference magnitude.
Dynamic scalar reductions include empty and singleton cases. Each policy
also agrees exactly with stock.

### Oversized user functions

The small control already inlines and stock LICM reduces 1,024 sine
and cosine evaluations to two. The large helper iterates
`u = abs(0.93 * u - 0.37)` 26 times before returning
`u * sin(s) + cos(s)`. Each sum calls it over 512 iterations. Two
sites can share the same varying input or use `k` and `k + 1`. In
both cases each site has its own fixed angle. The mixed case varies
one angle, and the varying case has a single site and no fixed angle.

Columns list stock / summary / inline128 with the same units as above.

| Case | V8 µs | JSC µs | V8 compile ms | Bytes (locals) |
|---|---:|---:|---:|---:|
| helper | 8.449 / 4.580 / 2.330 | 6.406 / 4.375 / 4.375 | 2.307 / 2.512 / 2.982 | 1319 (7) / 1375 (9) / 1273 (8) |
| two-sites | 19.660 / 8.089 / 2.553 | 12.812 / 4.531 / 4.687 | 2.284 / 2.596 / 3.036 | 1366 (8) / 1494 (12) / 1383 (11) |
| distinct | 18.846 / 8.137 / 4.688 | 12.812 / 8.828 / 8.438 | 2.277 / 2.486 / 3.383 | 1372 (8) / 1502 (12) / 2117 (11) |
| mixed | 21.342 / 21.342 / 8.092 | 15.625 / 15.625 / 6.250 | 2.286 / 2.176 / 2.987 | 1373 (8) / 1373 (8) / 1369 (10) |
| varying | 12.254 / 12.254 / 7.973 | 8.828 / 8.828 / 5.781 | 2.270 / 2.113 / 2.618 | 1326 (7) / 1326 (7) / 1260 (7) |

The summary moves two roots and changes 1,024 trig evaluations to two
at one site or 2,048 to four across two sites. It leaves both mixed
and varying code byte-identical to stock. Raising the inlining limit
can also improve fully varying calls, so the whole gain cannot be
attributed to invariant motion. Inlining exposes the repeated arithmetic
for sharing when both calls use the same input. With distinct inputs
it adds 745 bytes where extraction adds 130.

For a single oversized call on V8, extraction adds about 204 µs of
compilation and saves 3.87 µs per sum. Inlining adds 675 µs and saves
6.12 µs. That suggests roughly 53 and 111 runs to amortize the added
compilation respectively, assuming warm execution and ignoring startup.
The helper is synthetic. No measured Tycho reader pays back such work.

**Next criterion for production work.** Find a hot, surviving helper
with repeated invariant math in a real application. Compare targeted
inlining with a bounded recipe at that site, charging for compile
latency and duplicated code. Keep the test for a surviving candidate
ahead of any summary construction. The experimental whole-program scan
would otherwise also visit plain scalar expressions. No production
code, public API, shader or WASM output changes in this study.

## Experiment

Run the full optimization pipeline. The [plugin](plugin.mjs) edits a private
esbuild input in memory. It retains the scheduler, pass ordering, repetition
limits and normal back end. For each policy the first compilation enables
the IR verifier and effect checks. Timing runs use normal checks. No
production module imports the [experimental policies](policies.mjs).

| Policy | Change to stock |
|---|---|
| stock | Current optimizer, including inlining and LICM |
| off | Skip only the invariants pass in every round |
| costly | Feed LICM only calls, loops, regions, selected math operations and their operand chains, including nested captures |
| guaranteed | Require statically nonempty bounds and exclude callbacks, counted passes, windows and early exits |
| arms | Lift a speculatable scalar math operation from an immediate conditional arm to before its branch when its operands dominate the loop |
| summary | Extract invariant calculations from a surviving straight-line helper into each caller |
| inline128 | Raise the individual inlining limit from 64 to 128 while preserving the shared budget |

The two additions run once after first-round CSE, immediately before
stock LICM. Both skip programs with arrays in mutable storage, hosts,
assignments or records and look only directly inside ordinary loops
without windows, parallelism, pass counting or exits. The math allowlist
is sin, cos, exp, ln, acos and sqrt. This is a cost hypothesis for this
sample. A cheap instruction can unlock an expensive one. A call can be
cheap and a rarely taken branch can make any speculation wasteful.

### Formal dependencies

For each surviving internal scalar helper, seed each parameter with its
own position and each constant with the empty set. Union positions through
allowlisted arithmetic. A candidate needs at least one position and every
call must supply each of those positions from outside its immediate loop.
Two sites can pass different fixed values. A varying argument at either
site vetoes the shared rewrite for that root.

Copy just the required instructions in definition order at each call,
map parameters to actuals, and pass the results as extra arguments.
Reuse the old result IDs as new formals. LICM can now place the recipes
and subsequent passes can share or delete work. No helper cloning or
reassociation is required. The bounds are four roots, eight sites and
32 copied instructions in total per helper. The prototype excludes nested
calls, recursion, conditionals and any non-speculatable instruction in
the helper. It assumes ordinary JS numeric lanes and present scalars.

This IR experiment provides no proof for speculation through missing
values, failures, mutable reads, loop-carried state or control transfers.
Keep those constraints in the existing legality checks. Any extension to
other targets must also preserve conversions, intermediate precision and
evaluation order. Frame storage, refresh, scratch allocation and the
profitability of host transfers remain separate decisions.

## Reproduction

Use a private checkout with dependencies and a trusted local Tycho checkout
(`TYCHO` defaults to `~/dev/tycho`). Hold the shared box lock throughout.
The driver executes generated JavaScript and creates temporary sibling
modules during capture. Use only trusted input. Capture requires a new file.

```sh
dir=$(mktemp -d)
node --import tsx benchmarks/licm/driver.mjs check
node --import tsx benchmarks/licm/driver.mjs capture "$dir/readers.json"
node --import tsx benchmarks/licm/driver.mjs run "$dir/readers.json" > "$dir/results.jsonl"
node --import tsx benchmarks/licm/driver.mjs isolate "$dir/readers.json" > "$dir/isolated.jsonl"
```

The check uses separate processes for instrumented sine and cosine counts.
Compilation starts from a boxed expression and includes optimization and
JS construction, with six warmups and twelve measured rounds per policy.
Tycho compilation is measured once on V8 during capture and repeated in
the output for both engines. Local controls compile on each engine.
Identical preamble and expression pairs share one execution measurement.
The harness rotates order and reports lower quartile sample, median and
upper quartile sample in ms after eight warmups and sixteen timed rounds.
Each row gives its repetition count. Controls and Exoplanet run in three
fresh processes per engine, the other readers in the first process only.
JSC is skipped with a warning where the system shell is unavailable.

The Tycho comparison uses the [field definitions](../frame/fields.mjs)
and four snapshots. A batch refreshes any frame and evaluates 16,384
points with a checksum. It excludes rendering and worker scheduling.
The benchmark splitter includes plans that public broadcast can veto.
Source size counts UTF-8 bytes of preamble, expression and any separate
setup. Local counts approximate temporaries by counting declaration
keywords with an identifier, excluding named helper definitions. They
do not measure register pressure. Move counts include moves in subsequent
rounds and any generated guards.
