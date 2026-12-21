# Where to evaluate a repeated calculation

18 December 2026 · [Experiment](placement.mjs) · [Frame measurements](RESULTS.md)

**Keep the two placement policies.** Share a description of the inputs of
an instruction and the constraints on moving it. Keep recipe construction
and storage planning lazy. There is no reason for a scalar caller to build
a graph of possible host batches.

## Measured results

Main at 95742a0eb, Apple M5 Max (18 cores), Node 26.13.0, V8
14.6.202.34-node.40, binary64. Capture and replay ran separately under
the shared lock. Capture load was 4.4 / 10.5 / 16.5 at acquisition and
4.3 / 10.4 / 16.4 at release. Replay went from 10.1 / 16.9 / 14.9 to
6.9 / 15.2 / 14.4. Neither check found competing Jest processes.
The local Tycho audit supplied the six Showcase setups. We selected
successful JS readers only. Other compilation attempts during document
setup included fallbacks.

A fresh capture and replay on 19 December at 420f826a5 reproduced the
placement counts, exact grid agreement and prepared sizes below. Type
checking overlapped part of that verification, so its timings are excluded.

**No additional local moves on the optimized readers.** Comparing the
enclosing region path of every original instruction by its first SSA
result, both strategies moved 98 instructions to identical destinations
on the 22 early programs. Kelvin Wake moved 8, Caustics 18 and three
Exoplanet readers 24 each. Seventeen readers had no moves. This counts
literals and would count descendants of a moved region. An initial
ops-only probe on Exoplanet series 6 and 7 found just one of 24 per
reader. Letting finite scalar literals move freed the other chains.
All seven timed readers had zero further moves on final IR. This sample
has limited power to test complex LICM, as the controls below demonstrate.

All seven final ordinary sources reproduced the captured preamble and
expression byte for byte. Final split and combined preparation and sample
source were identical on every reader. The six variants agreed exactly
within and across stages at 458,752 grid cells plus 168 edge probes
(four snapshots, Object.is on both components for complex results).
This includes 3,768 nonfinite Airfoil cells and 15,635 changes between
successive Voronoi frames. This establishes agreement with the original
compiled kernels. The nested control supplies a separate mathematical
oracle. The other 15 readers had structural checks only.

### Local motion in isolation

Medians in ms. Raw is the first pre-LICM program. Stock and trial apply
only their respective local strategy to it. Source is bytes before and
after local motion, with the same after size for both strategies. The
two cost columns cover the checked local transform including cloning.
A raw reader can contain work that later rounds would remove.

| Reader | Moves | Raw batch | Stock batch | Trial batch | Stock cost | Trial cost | Source |
|---|---:|---:|---:|---:|---:|---:|---:|
| Voronoi | 0 | 90.591 | 90.171 | 90.645 | 5.425 | 5.927 | 37171 → 37171 |
| Kelvin line | 0 | 0.098 | 0.099 | 0.098 | 0.020 | 0.020 | 26 → 26 |
| Kelvin field | 8 | 93.733 | 93.618 | 93.603 | 0.190 | 0.173 | 808 → 808 |
| Caustics | 18 | 178.520 | 178.827 | 179.255 | 0.527 | 0.495 | 1638 → 1707 |
| Airfoil | 0 | 1.677 | 1.692 | 1.680 | 0.450 | 0.468 | 2739 → 2739 |
| Lagrange | 0 | 0.275 | 0.274 | 0.273 | 0.113 | 0.123 | 563 → 563 |
| Exoplanet | 24 | 3.884 | 4.239 | 4.223 | 0.566 | 0.515 | 1635 → 1652 |

The immediate JS runtime benefit of these moves is weak. Emission can
inline literals and V8 can perform its own motion. The Exoplanet result
is a reason to measure register pressure and emitted temporaries before
broadening local speculation. These isolated timings cannot establish
the effect of disabling LICM throughout the interacting pass pipeline.

### After normal optimization

Median batch and compile times in ms. Plain, frame and combined refer to
ordinary emission, the current benchmark split and the same split with
the experimental placement walk. Bytes show plain → sample + setup,
identical for the two split variants. Scratch is bytes per context.

| Reader | Plain | Frame | Combined | Compile plain / frame / combined | Bytes | Scratch |
|---|---:|---:|---:|---:|---:|---:|
| Voronoi | 47.925 | 9.378 | 9.365 | 2.396 / 5.475 / 5.731 | 29607 → 21351 + 8819 | 768 |
| Kelvin line | 0.100 | 0.099 | 0.098 | 0.048 / 0.059 / 0.061 | 26 → 26 + 0 | 0 |
| Kelvin field | 93.742 | 40.299 | 40.236 | 0.092 / 0.213 / 0.222 | 572 → 465 + 720 | 9600 |
| Caustics | 178.315 | 14.180 | 14.202 | 0.190 / 0.381 / 0.419 | 1044 → 638 + 1406 | 9616 |
| Airfoil | 1.709 | 1.735 | 1.781 | 0.276 / 0.723 / 0.774 | 2739 → 2747 + 212 | 32 |
| Lagrange | 0.273 | 0.313 | 0.355 | 0.095 / 0.219 / 0.230 | 563 → 566 + 54 | 8 |
| Exoplanet | 4.200 | 9.103 | 12.169 | 0.151 / 0.354 / 0.379 | 1239 → 1114 + 662 | 960 |

The extra walk raised median split compilation on every reader while
emitting the same code. Voronoi, Kelvin field and Caustics retain the
large gains from preparation. Do not attribute differences between
identical kernels to the optimizer. In particular, Exoplanet gave
9.078–9.215 and 12.096–12.473 ms between the two quartile samples for
identical code in separate functions. That comparison is unreliable.
The earlier public broadcast run measured a gain on Exoplanet. Recheck
it separately in the host before changing policy.

### What the conditional opportunity costs

| Nested 3 × 4 sum | Stock | Trial | Frame | Combined |
|---|---:|---:|---:|---:|
| Always skipped, 0 < x < 1 | 0.203 | 0.438 | 0.188 | 0.409 |
| Always taken, 5 < x < 6 | 1.272 | 0.493 | 0.466 | 0.453 |

Medians in ms per 16,384 samples. Speculation saves substantial work
on the taken path. It more than doubles cost on the skipped path even
with a table. With preparation and the branch always taken, the middle
ranges overlap (0.464–0.471 vs 0.450–0.485). Keep conditional local
motion off by default. If a real workload justifies it, compare a lazy
first-use value against unconditional speculation and the unchanged
branch, including the cost of its extra test.

## What a dependency means

For a reduction inside a host batch, imagine the host supplying a new
sample coordinate on each iteration and a new parameter snapshot outside
that loop. A loop preheader can see only values that dominate the loop.
Preparation can reconstruct a value whose operands have recipes even if
none of those operands is in scope at the call site. This gives two
different answers for the same instruction.

| Term inside loops over i then j | Earliest local evaluation | Batch option |
|---|---|---|
| cos(x) | per sample | stays in sample code |
| sin(T) | per sample | one scalar per refresh |
| sin(T i) | per i | one slot per i |
| cos(x) sin(T i) | per i | multiply in sample code |
| i j | per j | skip a two-dimensional table |
| accumulator + term | each original step | keep order and carries |

A table changes the nesting order of part of the computation and introduces
a store and loads. A mask alone cannot choose it. A host frame also has
a lifetime, an eligibility check and cancellation and aliasing rules.
Represent it as an optional outer axis in the analysis. Synthesizing an
ordinary IR loop would lose those facts.

## Independent assessment of LICM

[The current pass](../../src/compute-engine/compilation/ir/passes.ts)
works from inner loops out. At one boundary its set of variant values
starts with the body's parameters and grows by **every result that stays**.
That includes an invariant result pinned for safety. Treating that set as
mathematical variation would let a use move above its definition.
The pass checks direct reads, nested instructions, yielded values and
lengths in result types. It can move a whole conditional or reduction,
a nonrecursive call, a list build or a guarded length check. It also knows
about filters, row operations and callbacks. The frame pass and the small
[older local control](motion.mjs) cannot replace those decisions.

The two passes each visit regions, identify indices and constants and
propagate dependence in SSA order. They already share effect and recursion
utilities. LICM repeatedly searches nested subtrees for external reads,
hazards and cycles. On deep nesting those scans can repeat at every
enclosing loop. A bottom-up summary of free reads and hazards is worth
testing if profiling shows a cost. Subtract local definitions, retain
captures, yield-only reads and shape lengths, and invalidate summaries
after rewriting a body or generating a guard. Do not cache them across
folding, inlining, CSE, fusion or later fixed-point rounds.

[Frame analysis](../../src/compute-engine/compilation/ir/frame.ts)
interns ordered scalar expressions. For a nonrecursive helper, a formal
gets a recipe only when every incoming call, including calls inside arms,
supplies the same fixed recipe. Two different sliders have the same
dependency bits. Their values can differ. A formal with no recipe is
still available throughout one invocation. Keep calls as boundaries.
A future bounded summary could describe result dependencies on formals
and immutable captures and substitute actuals at each call. It would
still need a reconstructible expression and proof of safe execution to
move work across that call. Avoid cloning helpers by default.

## Proposed internal contract

1. Ask for the external SSA inputs of an instruction or a whole region.
   Include operands, bounds, initial values, windows, hidden lengths and
   captured yields. Use the existing local set when asking about just
   one boundary. Track the deepest required definition when considering
   several nested preheaders. A pinned value is usable below its home.
2. For eligible batches only, add the sample, fixed and index bits and
   optional ordered recipe identity. Keep a literal distinct from a fixed
   input, including its lane and the sign of zero. Unknown, an empty set,
   and a different recipe with the same bits are three distinct cases.
   Fall back locally on exhaustion of the axis or expression budget.
3. Apply the target's execution rules independently at each boundary.
   The choices include stay, speculate, move with proof of execution,
   and emit a guarded check. Preserve the existing special cases for list
   lengths, checked rows, interval hazards and idle integrals. Select a
   dominating preheader only after the proof. Recompute the facts on the
   final optimized IR for preparation.
4. Price surviving roots after dead work is removed. Compare saved calls
   with code growth, branch frequency, loads, refresh frequency and
   storage. Retain today's one-index and memory bounds, the expensive-op
   threshold and ordinary fallback. Keep layout and emission target-specific.

### Conditions that a placement proof must cover

- Purity is a property of the operation, its children and callees.
  Speculation also requires a total spelling in the selected mode.
  An untaken arm, a zero-trip reduction or an unused callback must
  never gain a failing check. Preserve earlier effects, loop exits,
  counted passes, recursive calls, cancellation and evaluation order.
  An effect trace alone cannot detect a newly thrown exception.
- A carried value represents a fresh definition on each iteration.
  Move no mutable read, draw, engine binding, array access through a
  store, arbitrary host expression or call with unknown effects. A
  versioned immutable scalar snapshot can feed a local calculation.
  A join remains pinned unless a separate proof establishes equality
  and availability along every edge.
- Keep absence and its discharges intact. A Float64Array cannot encode
  the distinction between an absent operand and an ordinary NaN.
  Require present scalar operands and results for the numeric path.
  Keep reduction order, lane conversions and signed zero. Treat interval
  point checks, bigint failures and checked kernels as mode-specific.
- JS can reuse the same binary64 spellings in both functions. GLSL needs
  compatible intermediate rounding, intrinsics, uniform capacity and
  index layout. For example, in binary32, rounding 16777216 + 1 before
  subtracting 16777216 gives zero. Rounding only the final binary64
  answer gives one. This can flip a branch. Prefer native preparation or
  decline. WASM could use typed offsets in per-instance memory with the
  same math imports and rounding as its sample kernel. Neither target
  needs to know about JS closures in the dependency layer.
- Leave validated scalar hints, grid priority, refresh per eligible
  batch or worker slice, exception cleanup, reentrancy fallback, worker
  caches and stored source with the existing adapter. Never infer that
  a numeric input is fixed before distinguishing an index length.

## Experiment

The benchmark instruments private copies of the existing capture and
splitter. It records the program immediately before the first LICM round
and again at JS emission. It runs just the stock invariants option to
convergence on a clone of the early program. Independently, a top-down
walk consumes frame facts and a stack of preheaders. It assigns a home
to each SSA value, moving only finite scalar literals and allowlisted, speculatable scalar operations
across loops and conditional arms. Other regions fence motion. For local
use, a known definition suffices even when no host recipe exists.
The mask check is redundant when the operand homes already encode every
index dependence. This is a reason to keep the cheap local query.

The experiment also inserts this walk into the splitter after analysis,
before choosing live slots. Both decisions use the same analysis object.
No plan means the original scalar program runs. This deliberately narrow
consumer cannot replace full LICM. It tests what a common pure subset
can accomplish and whether adding it after current optimization pays.

### Reproduction

Use a private checkout with dependencies and a trusted local Tycho tree
as in [the original harness](README.md). The capture rewrites source in
a private bundle and replay executes generated JS. The script creates
exclusive temporary sibling modules in this benchmark directory and
removes them on return. The instrumentation depends on the source layout.

```sh
node --import tsx benchmarks/frame/placement.mjs check
dir=$(mktemp -d)
# Hold the box lock for both commands.
node --import tsx benchmarks/frame/placement.mjs capture "$dir/motion.bin"
node --import tsx benchmarks/frame/placement.mjs run "$dir/motion.bin"
```

The driver reports lower quartile sample, median and upper quartile sample
in ms. It rotates variant order after six warmups, with 20 timed compile
rounds and 12 timed batches, cycling through four snapshots. Each batch
writes 16,384 cells including one refresh if needed. This excludes Tycho
setup, entry checks, JS worker scheduling, rendering and GPU work. It
uses the benchmark splitter directly, so even a cheap plan that the
public adapter would veto is measured. Consult the [public broadcast
results](RESULTS.md#follow-up-on-synchronous-javascript-broadcast)
for that distinct comparison.

Local compile measurements include cloning the early IR, analysis,
motion, verification and effect checks. Final compile measurements start
with optimized IR and include emission, Function construction and buffer
allocation. They exclude lowering, the normal optimization pipeline and
first use. V8 can reuse identical source. Source sizes are UTF-8 bytes of
preamble and expression plus any separate preparation body. Scratch counts
only the typed array. No production path imports the experiment.

### Controls and limits of the proof

- The independent nested oracle sums `j < x ? cos(x) sin(T i) + j x : T`
  left to right over j, then i. Eight trip-count pairs (including empty
  and singleton loops), seven x values and five T values cover 280 cases
  per variant. Raw, stock, experimental, split and combined code agree
  exactly. Stock leaves the varying conditional intact. The trial moves
  the cosine above both loops, and the argument product, sine and product
  with the cosine above the inner loop. The `j x` term stays in the arm.
  Emitted JS grows from 373 to 413 bytes, or 375 to 415 sample bytes with
  the same 138 setup bytes and 24 scratch bytes. The table cannot encode
  a product of both indices.
- Two fixed inputs passed to the same helper cannot share one slot.
  Both local passes still move a sine out of a reduction inside that
  helper. A sine reading the carry stays in place. Flags for counted and
  parallel loops block table creation in the eligibility probes.
- Stock moves a failing presence check ahead of a nonempty reduction
  when it runs first. An empty loop never throws. A preceding host read
  still occurs once before the throw. The trial always leaves that check
  in place. The original frame controls additionally exercise skipped
  host reads, draws, missing inputs, assignments, signed zero, stale
  views and a GLSL source check. The context tests use the original
  benchmark context. No GPU or WASM execution was tested.
