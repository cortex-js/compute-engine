# Frame preparation on six Tycho documents

17 December 2026 · CE main at fb5d19048 · Apple M5 Max, 18 cores ·
Node 26.13.0, V8 14.6.202.34-node.40 and system JavaScriptCore · binary64.
[Design and commands](README.md) · [Raw samples](samples.json)

**Recommend an opt-in JS batch specialization**, starting with expensive
scalar recipes and bounded one-index tables. Use one dependency analysis
for both local loops and host samples, with separate rules for legality,
storage and profitability. Keep the current LICM pass as the reference for
effects, dominance and guaranteed execution. Start with explicit fixed
parameters, add inference from validated batches later, and keep the scalar
path free of analysis, preparation and dispatch. These initial results cover the prototype. The follow-up below measures
the public API.

## What moved

* Voronoi Diagram goes from 192 static sine/cosine instructions in the
  helper bodies to 32 in preparation and zero in evaluation. The 96 slots
  also contain derived offsets. Runtime counts depend on which arms run.
  The nearly eight million figure in the earlier experiment counted WASM
  crossings. This run measures JS directly.
* Kelvin Wake reuses four coefficients per wave, including the angular
  terms, while retaining the host read of k₀ and the x cutoff. Underwater
  Caustics reuses three values per ray and two scalar values. The surface
  guard and exponential still run per sample. The scalar-only ablation
  below isolates the contribution of the table.
* Joukowsky Airfoil reuses the sine and cosine of the angle and two signs.
  Lagrange Points can save only a negation in the contour. The Newton
  solves are document setup. The guide line is identical with no slots.
  Exoplanet Transit reuses three real values per ring, preserving the
  complex operations and reduction order. The chosen light curve and
  guide line are independent of animation time.

## Measurements

Every variant agreed at all 65,536 samples per reader, including 3,768
nonfinite airfoil results. Voronoi changed at 15,635 positions across
successive frames on both engines. The lock covered the timed run. Load
went from 5.7 / 10.1 / 10.9 to 4.3 / 9.3 / 10.6 with no competing Jest
process detected. Capture ran separately under the lock at 5.0 / 6.4 / 7.6.

Medians for 16,384 samples, V8 unless marked. Total includes one refresh
when there is a plan. Steady excludes the refresh. The final column gives
the first tested batch size with a sustained gain across larger batches,
excluding compilation, on powers of two through 128.

| Reader | Original total ms | Prepared total ms | Speedup | Original steady ms | Prepared steady ms | Refresh µs | Crossover |
|---|---:|---:|---:|---:|---:|---:|---:|
| Voronoi | 47.734 | 8.565 | 5.57× | 48.036 | 8.401 | 0.200 | 1 |
| Voronoi JSC | 20.500 | 4.980 | 4.12× | 20.650 | 5.010 | 0.088 | 1 |
| Kelvin Wake | 92.982 | 39.219 | 2.37× | 93.055 | 39.276 | 2.420 | 1 |
| Caustics | 172.499 | 13.587 | 12.70× | 172.617 | 13.590 | 10.947 | 2 |
| Caustics, scalars only | 172.499 | 172.499 | 1.00× | 172.617 | 172.490 | 0.025 | untested |
| Airfoil | 0.922 | 0.917 | 1.01× | 0.920 | 0.935 | 0.010 | unclear |
| Lagrange | 0.197 | 0.201 | 0.98× | 0.198 | 0.205 | 0.006 | none established |
| Exoplanet | 3.819 | 3.589 | 1.06× | 3.758 | 3.553 | 0.051 | 8 |
| Kelvin guide | 0.103 | 0.103 | 1.00× | 0.103 | 0.103 | — | no plan |

Caustics at one sample ran at 0.95×, at two 1.71× and at 32 8.88×.
Airfoil's middle eight total times overlapped (0.908–0.950 vs
0.910–0.932 ms). Lagrange was slower on the full grid. Skip both.
Exoplanet's gain was small but the middle eight separated (3.735–3.850
vs 3.512–3.659 ms). Profile actual adaptive curve batches before enabling.

| V8 reader | Original compile ms | Split compile ms | Original bytes | Residual bytes | Setup bytes | Context payload bytes |
|---|---:|---:|---:|---:|---:|---:|
| Voronoi | 2.162 | 5.871 | 29,607 | 21,095 | 8,723 | 768 |
| Kelvin Wake | 0.119 | 0.272 | 572 | 430 | 685 | 9,600 |
| Caustics | 0.139 | 0.383 | 1,044 | 609 | 1,377 | 9,616 |
| Caustics, scalars only | 0.139 | — | 1,044 | 1,051 | 108 | 16 |
| Airfoil | 0.209 | 0.639 | 2,739 | 2,741 | 208 | 32 |
| Lagrange | 0.080 | 0.209 | 563 | 565 | 53 | 8 |
| Exoplanet | 0.128 | 0.553 | 1,239 | 1,088 | 636 | 960 |
| Kelvin guide | 0.047 | 0.060 | 26 | 26 | 0 | 0 |

The residual shrinks on the big wins but **total source grows**. Counting
the extra compile cost changes the decision for short-lived artifacts.
For one refresh, estimate samples as (extra compile time + refresh time)
divided by steady savings per sample at grid throughput. That gives roughly
1,530 for Voronoi, 47 for Kelvin Wake, 26 for Caustics and 34,000 for
Exoplanet. These are extrapolations, sensitive to JIT warmup and masking.
At the measured grid size the first three repay compilation in one frame.

## Method and limits

Each case uses the first successful JS reader of the named series.
Series 0 is the field or contour, except for Kelvin's guide (1) and
Exoplanet's limb-darkened curve (5). Fields use 128 × 128 centres and
lines use 16,384 centres over their respective document ranges. Four
snapshots change T, speed, angle or mass where applicable. The host
supplies the corresponding derived parameters. The comparator is the
original optimized JS for the same inputs, reprinted byte for byte.
The scripts check every cell with Object.is, both components for complex
results, plus six edge points per frame including signed zero. The
independent reduction and effect controls are in check.mjs. This measures
equivalence to CE's emitted code, without testing the mathematical accuracy
of each document or the interpreter.

Each full timing rotates implementations and alternates evaluation-only and
inclusive calls over eight warmups and sixteen measured rounds. Medians
of separate measurements can invert within noise. Preparation alone uses
128 refreshes for large tables and 4,096 for small ones, with a checksum.
Tiny batches use dispersed points, three warmups, eight measured rounds,
at least 16 refreshes and at least 256 cells per round. Their crossover
depends on branch coverage. A wholly masked batch can pay preparation for
no benefit.

Compilation is warm latency **from optimized IR** on Node, alternating
three warmups and twelve measured repetitions. It includes copying,
analysis, verification and effect comparison on the experimental path,
printing, Function construction and buffer creation. Identical source
may hit the engine cache. Excludes common document setup, lowering, the
existing passes, first execution and JIT warmup. Source bytes count UTF-8
preamble plus expression and separate setup body. Memory counts the exact
extra typed-array payload per active context, excluding JS object headers,
transient compiler allocations and machine code. The prototype rebuilds
even time-independent tables on each refresh.

These are hot kernel calls with a reused row and output, excluding the
example view's object copies, public entry checks, batch scheduling,
drawing, shader compilation and GPU transfers. Only Voronoi was replayed
in JSC. No WASM performance follows from this experiment. Before adoption,
measure the public batch path in Tycho, especially samples per refresh and
the fraction already served by a shader. Keep a cost threshold and skip
cheap recipes. Avoid hard-coding these crossover points.

## Follow-up on synchronous JavaScript broadcast

CE 1c59de5cb plus the frame integration, same machine and Node/V8 as above.
Run `node benchmarks/frame/capture.mjs --broadcast` under the shared lock.
Load averaged 9.4 / 15.0 / 13.9 at acquisition and 8.6 / 14.6 / 13.8 at
release. No Jest workers were detected at either check.
[Raw times in ms](broadcast-samples.json).

Each pair uses the same Tycho reader with and without `frameInputs`.
After six warmups, alternate call order for 12 timed pairs over four
snapshots. Compare median times for 16,384 samples (128 × 128 or one line).
Times include batch setup, frame refresh, traversal and writing a reused
output buffer. They exclude document setup, compilation, first-use code
generation and rendering.

| Reader | Ordinary ms | With hint ms | Speedup |
| --- | ---: | ---: | ---: |
| Voronoi Diagram | 47.470 | 8.348 | 5.69× |
| Kelvin Wake heatmap | 95.601 | 41.250 | 2.32× |
| Kelvin Wake line | 0.0207 | 0.0211 | 0.98× |
| Underwater Caustics | 173.324 | 14.031 | 12.35× |
| Joukowsky Airfoil | 1.067 | 0.755 | 1.41× |
| Lagrange Points | 0.168 | 0.170 | 0.99× |
| Exoplanet Transit | 4.107 | 3.331 | 1.23× |

All 65,536 values per reader agreed exactly across the four snapshots.
The warmed Voronoi grid made 32 sine and cosine calls in total with Tycho's
iteration budget enabled. The two fastest controls showed small slowdowns
with overlapping middle samples. Keep specialization opt-in.
