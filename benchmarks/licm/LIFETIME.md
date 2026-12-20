# How long does a Tycho formula keep its compiled function?

19 December 2026 · [Replay](lifetime.mjs) · [Measured costs](SITES.md)

**Keep the current inlining limit and loop motion policy.** Glass Sphere
retains the same compiled JavaScript function across slider updates and
playback. The stepped angle limits how frequently the function actually
runs. Even five consecutive active cycles would save less than one
millisecond in total using either experimental optimization at the
previously measured V8 rates.

## Observed calls

These are deterministic replays of two Showcase formulas through Tycho's
3-D element update path. Each scenario starts with a fresh engine and
one initial compile and call. The table counts subsequent pushes and
calls. There were **zero additional compilations** in these scenarios.

| Scenario | Value pushes | Kernel calls | Geometry changes |
|---|---:|---:|---:|
| Glass Sphere, identical values and unrelated name | 3 | 0 | 0 |
| Same engine, enable rays, sweep refractive index and dial | 471 | 471 | 471 |
| Fresh Glass Sphere, one 20 s cycle, default rays off | 1,200 | 361 | 361 |
| Fresh Glass Sphere, enable rays and play five cycles | 6,001 | 1,806 | 1,806 |
| Fresh Glass Sphere, enable rays and play one cycle at 10 Hz | 201 | 201 | 201 |
| Raindrop, one 24 s bounce | 1,440 | 720 | 720 |
| Same Raindrop engine, enable bundle | 1 | 1 | 1 |
| Same Raindrop engine, repeat bounce | 1,440 | 720 | 0 |

A Glass Sphere cycle at 60 Hz produces 361 angle changes, including
the wrap. The 21 segments with rays on are the result of one kernel
call. Counting the 126 helper calls inside that invocation would apply
the per-kernel saving 126 times. A fresh engine compiled the same
2,150-byte source again. Raindrop retained one 3,447-byte kernel across
both bounce traversals and the toggle.

In a separate Glass Sphere edit control, changing the upper bound from
`20k` to `17k` on the same engine triggered one new compilation and
returned 18 segments. Restoring `20k` reused the original runner and
restored all 21 segments exactly. The two sources have equal byte
length. Tracking calls through a separate proxy for each successful
compile distinguishes them.

## Interpreting the counts

The [previous V8 trial](SITES.md) measured extra compilation of 1.835 ms
for targeted inlining and 0.331 ms for extracting the rotation recipe.
The corresponding savings per active invocation were 1.240 and 0.556 µs.
The following **projections** multiply the observed calls with rays on
by those warm savings and subtract the extra compilation once. They
exclude the initial rays-off call. Negative values are extra cost.

| Scenario | Active calls | Net inlining saving | Net recipe saving |
|---|---:|---:|---:|
| Slider sweep including toggle | 471 | −1.251 ms | −0.069 ms |
| One active 60 Hz cycle including toggle | 362 | −1.386 ms | −0.130 ms |
| Five active cycles including toggle | 1,806 | +0.404 ms | +0.673 ms |
| One active 10 Hz cycle including toggle | 201 | −1.586 ms | −0.219 ms |

At 361 calls per 20 seconds, extraction breaks even after roughly
33 seconds and inlining after 82 seconds. The larger compile cost of
inlining takes about 122 seconds of continuous active playback to
recover relative to extraction. The default has both autoplay and rays
off. Even playing a cycle with rays off saves only about 16 µs before
compilation for inlining and 7 µs for extraction. These estimates use
a previous compiler revision and warm JS timings. They exclude startup,
JIT tiers, rendering and any change to host overhead. No session length
distribution or browser frame-rate benefit was measured.

Raindrop provides a separate lead. In bundle mode, `drop` overwrites
the angle-dependent initial offset with a value derived from the row
and reflection order. The formula still syntactically reads the angle.
All 720 refreshed lists of 40 segments were unchanged. If this path
shows up in a profile, measure the cost of rematerializing the list
before considering a more precise host dependency check. Other series
can still depend on the angle. Nothing here justifies skipping a whole
document update or moving work across a conditional.

## Reproduction and scope

Use a trusted local Tycho checkout (`TYCHO` defaults to `~/dev/tycho`)
and installed CE dependencies. Hold the shared box lock for the private
bundle and replay. The harness writes a temporary sibling module in
`benchmarks/` and removes it after import.

```sh
node benchmarks/licm/lifetime.mjs --check
node benchmarks/licm/lifetime.mjs
```

The short run checks the slider and negative controls. The full run
adds playback, formula replacement, restoration and fresh engines.
The audit driver supplies the document setup, prelude and variable
values. The harness selects Glass Sphere series 1 and Raindrop series
10. It wraps the successful JS runners at the audit's compile boundary
and counts their actual invocations. Each value-driven replacement must
correspond to one compiled call. It checks segment counts, finite
coordinates, the first ray's rotation or incidence to 1e-12 and deep
equality of successive item arrays.

The replay uses Tycho's `phaseOffsetForValue` and `playbackSample` with
the authored domains and durations and a simulated clock. It extracts
the formula update portion of `MathPlot3DElement.updateVariableValues`
from source. A small host holds the live values and formula map.
Storing data replaces the list and requesting a render does nothing.
The selected series is isolated from the rest of the scene. The
comparison does not exercise Graph Paper's already-materialized items,
the browser scheduler, real user gestures, competing cache entries,
definition edits, GPU shaders or WASM. Long runs give lower bounds on
reuse within the replay. They end when the supplied updates stop.

The initial private run used CE main at `5f18c929c`. A repeat on the
shared main checkout with stronger geometry checks gave identical counts.
Node 26.13.0, binary64, local Tycho sources, one replay of each scenario
per run under the box lock. There is no timing warmup. The harness prints
a SHA-256 fingerprint of the private bundle including both projects.
The repeat produced
`a86def291b9a86fcd82acd6948c854ffab28e41efa68555b67a83f9554bf9bc2`.
