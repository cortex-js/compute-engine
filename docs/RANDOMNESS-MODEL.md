# Randomness Model — Design Note

**Status**: ratified and implemented 2026-07-25. This is the durable model
reference: what the engine guarantees and what a reimplementation must
reproduce. The superseded execution plans remain available in Git history.

The frame stack is the second engine-wide, dynamically-scoped runtime mechanism
alongside the deadline stack of [`TIMEOUT-MODEL.md`](./TIMEOUT-MODEL.md), and it
follows that note's one-sentence rule from the other side: **budgets compose,
configs shadow.** A time span composes with `min()`; a random seed frame
**shadows** — the innermost frame wins outright.

## 1. The model in one page

Seeding is not an argument. It is a **block-scoped frame**:

```
WithRandomSeed(42, Random())                     // deterministic real in [0,1)
WithRandomSeed("cell-a7", (Random(), Random()))  // two DIFFERENT draws; block replays
WithRandomSeed(s, WithRandomSeed(t, Random()))   // nests; innermost wins

Random()                                         // unframed: live, nondeterministic
Random(Range(1, 6))                              // domain-only; no seed argument
```

Two consequences, and they are the point:

- **Inside a frame, repeated draws differ and the frame as a whole replays.**
  `WithRandomSeed(42, (Random(), Random()))` yields two different values, and
  the same two values every time.
- **Outside a frame, randomness is live.** There is no ambient seed to set, so
  an unframed draw is nondeterministic by construction — which is what an
  animation or ticker needs. (The GLSL target has no draw at all; see §8.)

The surface:

| Form | Result |
|---|---|
| `WithRandomSeed(seed, body)` | `body` evaluated with a frame seeded by `seed` |
| `Random()` | real in `[0,1)` |
| `Random(Interval(a,b))` | real in `[a,b)` (endpoint markers ignored) |
| `Random(Range(…))` | an element of the range |
| `Random(xs)` | an element of the finite collection `xs` |
| `RandomChoice(domain, k)` | `k` draws, **with** replacement |
| `RandomSample(xs, k)` | `k` elements, **without** replacement |
| `RandomShuffle(xs)` | a permutation |

There is no seed argument anywhere in the family. `RandomInteger`, `RandomList`,
`RandomSeed`, `Sample`, `Shuffle` and the `ce.randomSeed` property are removed
(tombstoned for one release — each throws `operator-removed` naming its
replacement).

## 2. Frames

A frame is a runtime object — `{ seedLo, seedHi, next }` — held in a single
per-engine slot on the evaluation context's runtime state
(`EngineRuntimeState.randomFrame`, reached as `ce._randomFrame`). There is no
array: the *stack* is the JS call stack.

```ts
withRandomSeedFrame(ce, seed, () => { … })   // boxed-expression/utils.ts
```

saves the previous frame, installs `{ …foldSeed(seed), next: 0 }`, and restores
the previous frame in a **`finally`**. That is the whole mechanism, and it gives:

| Property | Ruling |
|---|---|
| Seed type | `real` or `string`. Complex and non-finite **literals** are signature-invalid; a seed *expression* evaluating to a non-finite or non-real value is a structured `out-of-range` error at frame entry, never a hash |
| Scoping | **Dynamic** — the frame is active through user-function calls, not just lexically inside `body` |
| Nesting | Allowed; **innermost wins** (a config shadows) |
| Counters | **Independent per frame** — a frame's *n*-th draw is `hash(seed, n)` regardless of nested frames |
| Seed evaluation | **Once per frame entry**, not per draw |
| Laziness | `WithRandomSeed` is `lazy: true` — `body` must not evaluate before the frame exists |
| Throw | The frame is restored in a `finally`; a draw evaluated after a throwing body is unframed |
| Engine isolation | The slot is per-engine runtime state, never a module-level singleton. Two engines never share frames |

Because counters are per-frame, a nested frame cannot perturb its parent:

```
WithRandomSeed(1, (
   Random(),                     // hash(1, 0)
   WithRandomSeed(2, Random()),  // hash(2, 0)
   Random()                      // hash(1, 1)  ← unaffected by the inner frame
))
```

This is what makes per-cell seeding safe for a document: adding or editing one
cell's inner frame cannot change another cell's values.

The frame stack inherits CE's existing, deliberately-unfixed constraint on
concurrent async evaluation over one engine (see `TIMEOUT-MODEL.md` §6.4). It
does not worsen it and cannot independently fix it.

### Symbolic and invalid seeds

| Seed at frame entry | Result |
|---|---|
| finite real, or string | frame installed |
| `NaN`, `±∞`, complex | `out-of-range` error — never a shared zero-seed stream |
| does not reduce to a literal (a symbol, an error) | the whole `WithRandomSeed` expression stays **unevaluated** |

### Partial evaluation keeps the frame

A body that cannot **finish** its draws — an impure application survives
evaluation, e.g. `RandomShuffle(Range(1, n))` with `n` unbound — also leaves
the whole `WithRandomSeed` expression **unevaluated**. Returning the partial
result would strip the seed frame, and every later draw from the stored
partial would be live: seeded randomness silently converted to unseeded
(Tycho item 104). Because replay is deterministic from draw 0, evaluating the
intact expression later (once the free symbol binds) reproduces any draws
that did complete and yields exactly the single-evaluation stream —
`e.evaluate().subs({n: 5}).N()` and `e.subs({n: 5}).N()` are the same values.

A bounded collection with random elements draws inside the frame (§6),
including when it is a cell of a list, tuple or dictionary. A function
value, quoted code in `Hold`, and a stream with no known bound can leave
the frame. They draw in the frame that calls the function, releases the
quotation or reads the stream. Active escape arguments draw when the
quotation is constructed.

An explicit request for all elements that cannot finish keeps the frame.
For example, with `n` unbound,
`WithRandomSeed(7, [listFrom(map(i => random(), 1..n))])` stays wrapped.
Omitting `listFrom` lets the unresolved view leave the frame. Dictionary
values follow the same rule as list cells, including values written as
`Dictionary(KeyValuePair(key, value), …)`. A structured error passes
through without a wrapper (§5).

Pending-ness is keyed on two operator flags — never on impurity in general, so
a surviving `Assign` or `Declare` is impure but owes nothing to the frame and
does not keep the expression wrapped:

- **`drawsRandom`** — the operator consumes indices from the stream (`Random`,
  `RandomShuffle`, a nested `WithRandomSeed`).
- **`readsRandomFrame`** — the operator reads the frame through a derived
  sub-stream while consuming **no** indices: the stochastic estimators. A
  *completed* estimate owes nothing (its node is gone), but one that could not
  finish — `NIntegrate(f, 0, n)` with `n` unbound — derives its sub-stream only
  when it finally runs, so the frame must survive to that point or the deferred
  completion samples live.

The stochastic **estimators** — Monte-Carlo integration, the sampled equality
probe — are `drawsRandom: false` for the same reason, and deliberately so.
They replay under a frame, but through a *derived sub-stream*: a private
counter seeded from the frame that consumes **none** of its indices (see §7).
An integral may take 1e7 samples and its sampling loop can stop at a deadline
(an internal sub-budget can catch that timeout and continue), so charging them
to the frame would both shift every later `Random()` draw and make replay
depend on wall-clock time. Because a completed estimate owes the
frame nothing, it must not pin one. One consequence worth knowing: the same
integral samples the same points wherever it sits in a frame, so `∫f - ∫f` is
exactly `0` under a seed.

**Compiled integrals are a ruled exception to the bit-parity claim above**
(ruled 2026-07-29). An integral inside a compiled artifact samples live even
within a frame. The reason is structural: the generated code emits one
independent quadrature call per limit, and the inner call of a nested integral
runs afresh at every outer quadrature node — a per-call sub-stream would
restart at `n = 0` each time, sampling identical points, which converts
independent noise into a bias the outer quadrature integrates as signal. That
is a worse trade than staying live. The exposure is narrow: a smooth integrand
folds to a constant at compile time or converges under deterministic
Gauss–Kronrod, so only a pathological integrand reaches the estimator at all.
**A seeded integral that must reproduce should be evaluated, not compiled.**

**A user-defined function carries the flag too.** `f() := Random()` gives `f`
an inferred `pure: false, drawsRandom: true`, derived from the heads its body
applies, so a draw behind a user function is seen by this gate and by the
draw-consumption accounting — a call is not a hole in the model. The inference
is a one-way downgrade from heads with a *known* definition, so it has one
documented blind spot: a head that has no definition at the point of
definition — a higher-order parameter (`f(g) := g()`), or a callee defined
*after* its caller — is assumed pure. Set the flag explicitly on the
definition when that matters.

Keeping the expression whole means a later `evaluate()` **re-runs the
body** — the standard semantics of re-evaluating any unreduced impure
expression. Draws are deterministic under the frame (replay from draw 0),
but a non-random side effect in the body (`Assign(x, x+1)`) executes once
per evaluation, exactly as it would in any other expression that did not
reduce. A pipeline that stores the kept expression should treat it like any
other unreduced impure expression: substitute, then evaluate once.

### LaTeX

`\operatorname{WithRandomSeed}(seed, body)`, serializing as
`\mathrm{WithRandomSeed}(…)`. This is a persistence surface exactly like the
hash: stored documents carry it and consumers' re-serializing passes match on
it, so parse → serialize → parse is pinned by test.

## 3. `foldSeed` — normative

A seed folds to **two u32 words**, `(seedLo, seedHi)`
(`numerics/random.ts`). This is a cross-version contract; the vectors below are
pinned by `test/compute-engine/random-vectors.test.ts`.

**Numeric seed.** Write the f64 with `DataView.setFloat64` (**big-endian** — the
`DataView` default) and read back two words: `seedLo = getUint32(0)` (the *high*
word of the bit pattern), `seedHi = getUint32(4)` (the low word). **No XOR.**

> Folding the two halves together — what the retired `hashSeed` did — discards
> half the information, which is exactly what makes seeds differing only in low
> mantissa bits collide.

**`-0`** is normalized to `0` before folding. The raw bytes differ in the sign
bit, but `-0 === 0` everywhere else in the language, so distinct streams would
be a trap.

**Non-finite** input **throws**; callers translate that into the structured
`out-of-range` error of §2.

**String seed.** Two FNV-1a runs over the string's **UTF-16 code units** — each
16-bit unit XORed *whole*, then multiplied by the FNV prime `16777619` —
differing only in the offset basis:

| Word | Offset basis |
|---|---|
| `seedLo` | `0x811C9DC5` (the standard 32-bit FNV basis) |
| `seedHi` | `0xCBF29CE4` (the high word of the 64-bit basis `0xCBF29CE484222325`) |

Published, citable constants, so a third party can reproduce them.

Worked vectors:

| Seed | `seedLo` | `seedHi` |
|---|---|---|
| `0`, `-0` | `0x00000000` | `0x00000000` |
| `0.5` | `0x3FE00000` | `0x00000000` |
| `42` | `0x40450000` | `0x00000000` |
| `"cell-a7"` | `0x1163A2F4` | `0x96EAC847` |

### Pass frames of a parallel loop — normative

A parallel loop or comprehension (the Epsil `parallel for`, the MathJSON
`ParallelLoop` and `ParallelComprehension`) runs each pass in its own frame, so
the values do not depend on the order of the passes or on how they are split
between workers. The pass `k` is the position of its element in the domain of
the first clause, from 1. Inside an enclosing frame `(seedLo, seedHi, next)`:

1. The domain of the first clause is evaluated and walked to the end, with its
   own draws from the enclosing frame.
2. The loop consumes exactly **one** index `b = next` of the enclosing frame.
3. Its base words are `(u0, u2)`, where
   `(u0, u1, u2) = pcg3d(seedLo, seedHi, b)`.
4. Pass `k` draws from the frame seeded by
   `(v0, v1)`, where `(v0, v1, v2) = pcg3d(u0, u2, k)`, with its counter
   starting at 0.

The base takes `u2`, which neither presentation of §4 nor a derived sub-stream
(§7) uses, so a pass frame does not repeat the seed words of a draw or of a
sub-stream of the same frame. PCG3D decorrelates adjacent inputs, so the frames
of adjacent passes give unrelated streams. Outside a frame, the draws of the
passes are live, as every unframed draw is, and the loop consumes nothing.

Each pass owns the draws of the bounded collections it evaluates (§6).
For example, `WithRandomSeed(7, [sum(map(i => random(), 1..2)) parallel for k in 1..3])`
gives the same three values if the map is replaced by
`[random() for i in 1..2]` or `[random(), random()]`. A collection evaluated
before the loop keeps its elements in every pass.

Worked vectors (`beginParallelLoop` and `parallelPassFrame`, `numerics/random.ts`):

| Enclosing frame | `b` | `(u0, u2)` | `k` | pass seed `(v0, v1)` | first draw |
|---|---|---|---|---|---|
| seed `42` | 0 | `(0xBC9A5701, 0x1D9BFDA6)` | 1 | `(0x99119553, 0x91A7215A)` | `0.4704818508978077` |
| seed `42` | 0 | `(0xBC9A5701, 0x1D9BFDA6)` | 2 | `(0xA189BD03, 0x517DFBF9)` | `0.9950572333920026` |
| seed `"cell-a7"` | 5 | `(0xC91C5DFD, 0x44A48E57)` | 1 | `(0x98FBAC7B, 0xEC7C13FC)` | |

The interpreter (`parallelPassValues()`, `library/control-structures.ts`)
applies these steps. Compiled code has no pass frames: a `ParallelLoop`
declines on every target, so the interpreter runs it
(`docs/COMPILATION-MODEL.md`, "`parallel for` and `runAsync()`").

## 4. The stream — PCG3D

> The *n*-th draw within a frame is **`hash(seed, n)`** — a pure function of the
> seed and the draw index, with no mutable stream state.

That is the load-bearing choice. It buys interpreted/compiled bit-parity (both
sides evaluate the same formula), GPU feasibility (a fragment shader has no
persistent stream but *can* compute `hash(seed, n)`), reset-on-entry compiled
semantics (a frame's counter starts at 0 by definition), and frame independence
as a definition rather than as bookkeeping.

`hash` is **PCG3D** — Jarzynski & Olano, *Hash Functions for GPU Rendering*,
JCGT 2020, §6 (<https://jcgt.org/published/0009/03/02/paper.pdf>) — transcribed
verbatim:

```glsl
uint3 pcg3d(uint3 v)
{
    v = v * 1664525u + 1013904223u;
    v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
    v ^= v >> 16u;
    v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
    return v;
}
```

The cross-multiply-adds are **sequential**: `v.y += v.z*v.x` reads the `v.x`
just updated. Pure u32 arithmetic everywhere, so every target is a
*transcription* of one algorithm rather than an independent reimplementation of
it — which is where a cross-target bit-parity contract would otherwise break.
JS uses `Math.imul` for the 32-bit multiplies and `>>> 0` to stay in u32 space.

The seed is 64 bits carried as two words, so all three PCG3D inputs vary — the
3→3 configuration the paper benchmarked:

```
w0, w1, w2 = pcg3d(seedLo, seedHi, n)      // w2 unused by both presentations
```

Why this generator, against the constraints above: no u64 exists in JS or in
GLSL, so a 64-bit algorithm would be emulated on both sides; PCG3D fails
**1** TestU01 BigCrush test where PCG2D fails 35; adjacent seeds decorrelate,
which matters because per-cell seeds are commonly derived (`base + cellIndex`);
and it is published and citable, so a third party can verify a stored document.

**Kernel injection point** (EFFECTS-MODEL v5, "Host capabilities"): `hash` is
the *default implementation* of the index-addressed kernel
`ce.effects.random.draw(seed, n)`. A host may install a replacement — for
mocking, for pinning a generator so replay archives stay valid across engine
versions, or for compliance-mandated generators — under the same contract this
section states: a pure function of `(seed, n)`, captured at frame entry.
Everything above the kernel (frames, draw indices, sub-stream seed derivation)
is engine-owned and unaffected by a swap. Compiled targets inline PCG3D
verbatim, so while a non-default kernel is installed, compiling a
`random`-bearing expression **fails closed** (declines with a diagnostic);
custom kernels are interpreted-only.

### Parity is tiered — the GPU cannot be bit-equal

GLSL has no f64, and GLSL ES float ops are not IEEE-pinned. A flat
bit-parity contract would promise something no shader can deliver, so the
contract is tiered around the **integer** stream:

| Tier | Contract |
|---|---|
| **Canonical object** | the integer stream `pcg3d(seedLo, seedHi, n)` — u32 ops, exact on ES 3.00 |
| **f64 targets** (interpreted, compiled JS) | bit-identical to each other; present the integer stream as f64 |
| **GPU target** (GLSL), not implemented (§8) | present the **same** integer stream as f32 through integer ops and an **exact power-of-two** conversion — never implementation-rounded float math |

The presentations:

```
f64 tier  =  (w0 * 2^21 + (w1 >>> 11)) * 2^-53      // 53 mantissa bits
GPU tier  =  (w0 >>> 8)  * 2^-24                    // top 24 bits of the SAME w0
```

Because the f32 value is the top 24 bits of the very `w0` the f64 value is built
from, the two tiers agree to within **2⁻²⁴ by construction** — a stated, bounded
difference, not a coincidence and not an unspecified "approximately".

Worked vector (seed `42`, `n = 0`):

| Quantity | Value |
|---|---|
| `(seedLo, seedHi)` | `(0x40450000, 0x00000000)` |
| `(w0, w1)` | `(0xBC9A5701, 0xBF196ADB)` |
| f64 draw | `0.7367300395263549` |
| GPU draw | `0.7367300391197205` |
| divergence | `4.07e-10` (bound `2⁻²⁴ ≈ 5.96e-8`) |

Two further contracts:

- **Draws are IEEE float64 regardless of precision mode.** The same vectors hold
  under `precision = 'machine'` and under high precision, so parity survives
  high-precision evaluation.
- **The seed→stream mapping is stable across CE versions.** A change to any
  constant, to the operation order, to `foldSeed`, or to either presentation
  formula is a **breaking change** — it re-randomizes every stored document and
  churns render ground-truth corpora. `random-vectors.test.ts` pins the raw
  words (not just the presented floats), which is what lets a third party
  validate a reimplementation against the paper. Treat a diff there as a
  release-note item, never as a test update.

## 5. The draw-consumption contract

Every operation consumes a **fixed, specified** number of draw indices. This is
load-bearing rather than incidental: every later value in a frame depends on
where the counter lands, and an implementation can return correct output while
leaving the counter in the wrong place — invisible to result-only parity tests.

| Operation | Indices consumed |
|---|---|
| `Random()` / `Random(Interval)` / `Random(Range)` / `Random(xs)` | exactly **1**, for every domain kind |
| `RandomChoice(domain, k)` | exactly **k** |
| `RandomSample(xs, k)` | exactly **k** |
| `RandomShuffle(xs)`, `n` elements | exactly **n − 1** (one per Fisher-Yates swap) |
| `k = 0`, or an empty result | **0** |
| any validation error | **0** — validation completes before the first draw |

Two rulings fall out of it:

- **No reservoir sampling anywhere in the family.** Algorithm R consumes one
  draw per element *visited* — a count-dependent number, which would make
  `Random(xs)`'s consumption depend on whether `xs` happens to be indexed.
  Non-indexed branches instead **count first** (`count` when defined, else one
  counting pass over `each()`; counting consumes **no** draws, because CE
  collections are re-iterable views), then draw exactly the promised number of
  indices, then make one targeted selection pass.
- **The counter is a u32**: the draw index is `next mod 2³²`, so a frame's
  stream has period 2³². Wraparound is documented, not an error — a single frame
  consuming four billion draws is outside any supported use.

### Draw order

`n` increments in **evaluation order**, which is dynamic, matching the scoping
rule:

- Control flow matters. `If(c, Random(), 0)` consumes an index only when the
  branch runs, and short-circuiting `And`/`Or` likewise.
- `Map` and comprehension bodies consume indices in iteration order: element
  *i*'s draws follow element *i−1*'s.
- A parallel loop or comprehension (`parallel for`) is the exception: after its
  domain is evaluated, it consumes exactly one index of the enclosing frame,
  and each pass draws from its own frame (§3, "Pass frames of a parallel
  loop"). The draws of a pass do not move the counter of the enclosing frame
  or of another pass, so the values do not depend on the order of the passes.
- Compiled code keeps the order of the arguments. When a lowering must bind an
  impure operand to a temporary (because the operand appears more than once in
  the emitted code), it binds every impure operand of that node, in argument
  order. Binding only one of them would run its draw before the draws of
  operands written to its left.
- The run-time real check of a real-only head in `complex` mode (`Max(√x, …)`,
  an ordering comparison) does not move or skip a draw. When an operand has
  an effect, every operand is evaluated before the check, once and in
  argument order, so `Max(√x, Random())` consumes one index also when `√x`
  is not real. The check binds an operand node once, so a head that has the
  same boxed node with an effect at two positions (`Max(e, e)` with
  `e = √(Random() − 0.5)`, which the interpreter evaluates twice) declines
  with the code `shared-impure-operand`, and the interpreter gives the
  value.

Consequence, stated rather than hidden: **editing a body so that it draws
earlier shifts every later draw in the same frame.** That is inherent to a
stream. It is also exactly why consumers should seed per row or per cell rather
than wrapping a whole document in one frame — see §9.

### Only evaluation consumes

**Only evaluation consumes draw indices.** The following cases leave
the counter unchanged.

- An unchosen branch such as the first branch in `If(false, Random(), 0)`.
- An endless stream that nobody reads (§6).
- A wrapper erased at **canonicalization**. `Count(RandomShuffle(xs))`
  canonicalizes to `Count(xs)`, because a count-preserving wrapper cannot change
  the answer, so the shuffle never runs and consumes **zero** draws. The same
  applies to `Length`/`IsEmpty`, and to `Contains` (which additionally erases
  `Unique`).

The shuffle shortcut acts on syntax before evaluation and applies only
where canonicalization already erases the wrapper. It does not authorize
skipping an effectful collection operand during evaluation. For example,
`length(map(i => random(), 1..3))` consumes three draws. To advance the
counter explicitly, use `Random()`.

## 6. Lazy collections draw at materialization

Under the [collection value rule](COLLECTIONS-MODEL.md#evaluation-of-collection-values),
a bounded random collection materializes during evaluation. Its draws
belong to the frame in which it is evaluated, including when a function
returns the collection or a consumer asks only for its length. Both
`WithRandomSeed(1, Map(x => Random(), Range(1, 3)))` and the same expression
with an explicit `ListFrom` inside the frame consume three seeded draws.
This applies recursively to rows and to numeric and asynchronous requests.

An endless stream draws on demand in the frame of the read. A host that
directly walks an unevaluated expression also requests elements on demand.
Constructing an expression, inspecting its type and quoting it draw nothing.

### One instance, one draw set (element memo)

**A sample belongs to one evaluation of its producer.** Each invocation
evaluates its own producers, even when the body has no parameters or
when two calls have the same arguments. A comprehension or a map in a
loop, callback or repeated operand likewise produces its own sample on
each execution. For example, `repeat(sum(map(i => random(), 1..2)), 3)`
uses six draws, even if another reduction reads the result directly.
A new invocation does not give a new identity to an existing value
that it receives or reads.

In a document, a value pass reruns the definitions selected for that
pass. If row `G` samples a list and row `H` reverses `G`, rerunning
`H` alone reads the same stored sample. Selecting both rows reruns
`G` once, and every read in that pass sees the new sample.

For example, let `noise()` bind `a = [random() for i in 1..3]` and
return `sum(a)`. Then `[noise(), noise()]` consumes six draws. If the
function instead returns `[sum(a), sum(a)]`, one call consumes three
draws and the two sums agree. Writing `listFrom` around the comprehension,
using `map`, or reading the first element of the stored sample leaves the
number of draws unchanged. Two calls using the same explicit seed can
return equal numbers while still producing independent samples.

Use these rules for synchronous and asynchronous evaluation, with or
without compilation. A numeric reader rounds the elements of the stored
sample. Indexing, iterating, passing the sample to another function or
changing a binding used to create it cannot draw again. Fusion and
common subexpression elimination must preserve both the count and the
order of draws.

#### Direct access to an unevaluated host expression

The August 2, 2026 decisions (Tycho items 126 and 127) apply to a host
that retains a boxed view and requests elements directly. The view has
its own identity. When a complete walk is kept, later reads of that
instance use those elements. A new boxed view can draw a new sample.
For a finite view that can keep its walk, a positional read obtains the
complete sample first. Negative indices and later walks agree with it.
An abandoned or oversized walk leaves no partial sample. A completed
walk kept during another suspended walk takes precedence.

A change to a dependency, a change of assumptions or a change in engine
configuration can invalidate the view's memo. An unrelated assignment
or temporary type inference during a read does not. Invalidation affects
a subsequent walk of the **expression**. A previously returned collection
**value** retains the sample it received.

The storage limits and dependency checks in
[`collection-element-memo.ts`](../src/compute-engine/boxed-expression/collection-element-memo.ts)
govern eligibility. A refused walk may leave later positional reads to
compute individual elements. A view using an async-only handler has
separate synchronous and asynchronous walks, since the synchronous route
cannot obtain that handler's value. A change during suspension or a
cancelled walk may prevent storing its results. A stream continues to
draw on demand under the rules above.

### Known limitations

- (crafted, CE-657) The purity of a node does not follow the value of a
  symbol that it reads, so a cache can keep a value computed from a random
  draw or from host code that changes at each call. With `r := Random()` and
  `x = Reverse(List(1, r))`, `WithRandomSeed(3, x)` and `WithRandomSeed(4, x)`
  give the same draw; with a host operator `q` declared `pure: false` and
  `r` declared with the value `q()`, `Reverse(List(5, r))` gives the same list
  at every evaluation, and so do `Range(1, r)` and `1 + Range(1, r)`. Four
  designs failed against the limit of `benchmarks/evaluation-caches.ts` (no
  workload slower than 1.25×).

## 7. Crossing the interpret↔compile boundary

Dynamic scoping has to survive compilation, or it silently becomes lexical at the
boundary: a compiled body would ignore the frame it is running inside and draw
live instead.

**The binding is a source, not a frame handle.** There is exactly one frame
slot per source (per engine, for the engine's), and both the interpreter and
compiled code reach it through it — one representation, not two kept in
agreement.

- `makeSysHelpers(source)` (`compilation/javascript-runtime.ts`) builds each
  compiled artifact's `_SYS` bundle over a `RuntimeSource`: the live draw,
  the framed draw, the frame slot and the deadline. The engine passes its own
  (`engineRuntimeSource(ce)`: `ce._liveRandom()`, `ce._random()`,
  `ce._randomFrame`, `ce._deadlineFrame`); `createJavaScriptRuntime`
  (`@cortex-js/compute-engine/runtime`) passes plain options, so the same
  helpers run with no engine.
- `_SYS.drawNextRandomNumber()` is `nextFrameDraw` on the active frame, the
  *same* primitive `ce._random()` uses. It resolves the frame **at call time**,
  advances that frame's counter, and returns `hash(seed, n)`; with no frame it
  draws from the source's live draw, which for the engine is the `entropy`
  handler of the host capability registry (`ce.effects.entropy`, `Math.random`
  by default — `docs/EFFECTS-MODEL.md`, "Host capabilities"), and for a
  runtime its `random` option (`null` denies the draw, which then throws).
- Compiled `WithRandomSeed` emits `_SYS.withRandomSeed(seed, () => body)`, which
  is `withSeedFrame` over the source's frame slot — the same push/`finally`-pop
  as the interpreter (`withRandomSeedFrame`).
- A runtime takes an outer frame as input (`frame`, `{ seedLo, seedHi, next }`
  or `{ seed, next }`) and keeps the advanced counter in `runtime.frame.next`,
  so a host that runs the code elsewhere sends the frame there and reads the
  counter back.

One mechanism therefore covers all three cases:

| Case | Resolution |
|---|---|
| interpreted frame → auto-compiled `Map` body | the body calls `_SYS.drawNextRandomNumber()` and reads the interpreter's frame |
| compiled function called from inside an interpreted frame | the same; the frame is ambient, which *is* dynamic scoping |
| fully compiled frame, draws inside compiled calls | compiled `WithRandomSeed` pushes on the same slot; callees read it |

Nothing is threaded through signatures, so compiled function arity is unchanged.

Three rules the implementation must keep:

- **Framed-vs-unframed is decided at CALL time, never at compile time.** A
  function is compiled once and may later be invoked from inside a frame, so the
  compiler cannot know. Every compiled `Random()` emits
  `_SYS.drawNextRandomNumber()` unconditionally and *the helper* branches.
  Emitting a bare `Math.random()` because no frame happened to be active at
  compile time turns dynamic scope into lexical scope silently — it passes every
  other test and fails only the compile-once/call-framed-and-unframed probe.
- **Codegen may not batch or elide draws.** Eliminating a repeated
  `Random()` as a common subexpression would be a correctness bug;
  `pure: false` on the random operators is what prevents it. A
  `WithRandomSeed` frame whose body has one draw site evaluated once gives
  the interpreter's draws bit for bit. Any other frame compiles in the
  compiler's order, deterministically, and the result carries the warning
  `seeded-draw-order` (`compilation/ir/README.md`, "Effects").
- **A call made outside any evaluation sees an empty slot** and draws live; two
  engines never share frames; nested compiled-calling-compiled artifacts of one
  engine share that engine's frame, which is what dynamic scoping requires.

**The unseeded arm is exempt from parity by design.** Outside a frame there is
no determinism to preserve, so compiled `Math.random()` and interpreted
`ce._random()` need not agree. There is no observable mismatch because there is
no expectation of one — the *absence* of a contract, not an exemption granted to
hide a difference.

### Domains compile to descriptors

The one domain that compiles is the interval of `RandomChoice(Interval(0, 1),
n)` (either end open or closed): the code is
`_SYS.randomChoice(_SYS.domainInterval('RandomChoice', 0, 1), n)`, whose
draws, count and order are the interpreter's. `Random` of a domain,
`RandomChoice` of another domain and `RandomSample` decline
(`compilation/ir/README.md`, "Lists"). A count that is not one in 0..10^6
after `Math.round()` throws a plain `Error` naming the operator, where the
interpreter gives an error.

### The interval target encloses every draw

On `interval-js`, a nullary `Random()` lowers to the constant interval
`[0, 1]`, the support of every possible draw. It does not follow the seeded
stream: the interval code evaluates a cell at other points, and in another
order, than the scalar code that plots the same expression, so a draw it took
from the stream would not enclose the values the scalar code draws. For the
same reason a `WithRandomSeed` frame adds nothing there and only its body is
emitted, whatever the seed. `Random(source)` declines, since the target does
not derive the support of a source (the interval mode of the IR pipeline,
`compilation/ir/lower.ts`).

One frame is the exception: a frame of a constant seed whose body is one
`RandomChoice(Interval(0, 1), n)`, the Desmos `random(n)`. Its draws are the
indices 0 to `n − 1` of a new frame, the same at every cell and in every
order, so they are the interpreter's draws as point intervals: the
interpreter's list as a literal for a constant count, and
`_IA.seededChoice(seed, n)` for a count known only when the code runs (a
slider), made again when the count changes (CE-3042). In Tycho's
`neyret/mk7duulwxf`, `random(N)` with `N: integer<1..100>` gives the
coordinates of `N` points: at `N = 20` each coordinate is the point interval
of the JavaScript sample. A count that is not one integer in 0..10^6 (a box
of several integers) gives `entire`.

## 8. The GPU target has no draw

The GLSL target has no draw: `compile()` to `glsl` declines an expression
that draws with `Random`, `WithRandomSeed`, `RandomChoice`, `RandomSample` or
`RandomShuffle`, and `canCompile()` answers `ok: false` for it.

A seeded frame whose value is a constant (`WithRandomSeed(42, Random())`) is
folded to that constant, as on every target, so it compiles to the number it
draws (`0.73673004` on `glsl`). A shader that needs random values computes
them from its own inputs (for example a hash of the fragment coordinate)
outside the engine.

A seeded list declines on `glsl` too, also with a constant count, and so does
every expression that reads it. In Tycho's `neyret/hztlhoa5ea`,
`R = WithRandomSeed(626421, RandomChoice(Interval(0, 1), N^2))` and
`s(x, y) = R[1 + ⌊x⌋ + N⌊y⌋]`, with `N` a slider, compile on `javascript` and
`interval-js` and decline on `glsl` (`WithRandomSeed on glsl`); the length
`N²` is also known only when the code runs, which a shader cannot hold
(`docs/COMPILATION-MODEL.md`). The host evaluates the list in the
interpreter at the current `N` (`ce.box(R).evaluate()`), compiles the
expression with that literal list in place of `R`, and compiles again when
`N` changes. The shader then reads the interpreter's draws, as the
JavaScript code does.

The GPU tier of §4 ("Parity is tiered") describes how a shader would present
the stream if a draw were compiled; no target implements it now.

## 9. Guidance: seed per cell, not per document

Two identical frames *anywhere* produce identical draws. That is the contract
consumers rely on, and it is also the thing that surprises someone who wraps two
cells in the same frame and finds them correlated.

The adoption shape that works:

- **One frame per row / per cell**, with a derived seed (`"cell-a7"`,
  `base + cellIndex`), never one frame around a whole document.
- Per-frame counters make this safe: adding, deleting or editing one cell cannot
  change another cell's values (§2).
- PCG3D was chosen partly because **adjacent seeds decorrelate**, so deriving
  seeds arithmetically is sound (§4).

The failure mode of the opposite arrangement is worth stating plainly: with one
document-wide frame, inserting a draw early in the document shifts every later
draw in it (§5). Nothing errors; every value below the edit simply changes.

## 10. Where the pieces live

| Piece | File |
|---|---|
| `pcg3d`, `pcg3dWords`, `frameDraw`, `foldSeed`, `RandomSeedFrame`, `MAX_RANDOM_ELEMENT_COUNT` | `src/compute-engine/numerics/random.ts` |
| `withRandomSeedFrame` | `src/compute-engine/boxed-expression/utils.ts` |
| the frame slot | `src/compute-engine/engine-runtime-state.ts`; `ce._randomFrame`, `ce._random()` in `src/compute-engine/index.ts` |
| `WithRandomSeed`, `Random`, `RandomChoice`, tombstones | `src/compute-engine/library/core.ts` |
| `beginParallelLoop`, `parallelPassFrame` (pass frames) | `src/compute-engine/numerics/random.ts` |
| the pass frames of `ParallelLoop` / `ParallelComprehension` | `parallelPassValues()` in `src/compute-engine/library/control-structures.ts` |
| `RandomShuffle` | `src/compute-engine/library/collections.ts` |
| `RandomSample` | `src/compute-engine/library/statistics.ts` |
| shared `k` validation | `src/compute-engine/library/random-utils.ts` |
| `_SYS` random helpers, domain descriptors | `src/compute-engine/compilation/javascript-runtime.ts` |
| stability vectors | `test/compute-engine/random-vectors.test.ts` |
