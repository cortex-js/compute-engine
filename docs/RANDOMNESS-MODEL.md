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

Two shapes are **completed values**, not pending draws, and do strip the
frame: a lazy view whose lambda draws at materialization (the §6 ruling — the
escape stays a live-draw escape, whether the view is the result itself or a
cell of a returned list, tuple or dictionary; a view that BINDS its own
variables, such as a `Comprehension`, counts here too — its body is the
lambda, spelled without a `Function` node), and quoted code inside `Hold`
(inert until release, under whatever frame is active then). Active escape
arguments draw in the frame that constructs the quotation. A lazy view beneath a
**surviving eager consumer** (`ListFrom(Map(x ↦ Random(), range))` whose
length has not resolved) is the opposite case: the materialization was asked
for *inside* the frame, so its draws are owed and the frame is kept.

The cells of a dictionary are its values, so the two cases apply to a value
exactly as to a list cell. `WithRandomSeed(42, {"a" -> Map(x ↦ Random(),
xs)})` strips the frame and reports the `random` effect, the same as
`WithRandomSeed(42, [Map(x ↦ Random(), xs)])`. A dictionary value that holds
`ListFrom(Map(x ↦ Random(), Range(1, n)))` with `n` unbound keeps the frame,
and the kept expression replays the same draws as the list form once `n` is
bound. This applies to the dictionary value and to the raw
`Dictionary(KeyValuePair(key, value), …)` form. A function value stored in a
dictionary is not invoked by the dictionary, so it is a completed value, as
in a list. A body
that evaluates to a structured error passes the error through (§5: an error
consumed zero draws), rather than hiding it behind an inert wrapper.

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

The frame of a pass applies to its **direct** draws: a `random()` that the pass
evaluates, as in `s += random()` or `[random(), random()]`. The draws of a
**lazy view** that draws inside a pass are not specified: a comprehension
(`sum([random() for j in 1..2])`, `[j for j in 1..10 if random() < 0.5]`), a
`Map` with a random callback, held in the body, in a `let`, in a function
literal or reached through a variable. The reason: the passes evaluate the same
boxed body, and the caches of a view are per instance (§6, "One instance, one
draw set"), so the interpreter can give one pass the draws that the view made
in another pass, and its values can differ from those of compiled code. An
element of a parallel comprehension that is a lazy view stays a view. To get
draws of each pass, draw directly: build the list as a list literal
(`[random(), random()]`) or with a loop in the pass
(`do { let v = []; for j in 1..2 { v = append(v, random()) }; v }`). A view
filled before the loop keeps its elements in every pass.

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

**Draw indices are consumed by evaluation, and only by evaluation.** The engine
is free to *not* evaluate what it can prove it does not need, and in every such
case the counter does not advance:

- a branch not taken — `If(c, Random(), 0)` when `c` is false;
- a lazy view never materialized — `Map(x => Random(), xs)` that nobody
  consumes (§6);
- a wrapper erased at **canonicalization** — `Count(RandomShuffle(xs))`
  canonicalizes to `Count(xs)`, because a count-preserving wrapper cannot change
  the answer, so the shuffle never runs and consumes **zero** draws. The same
  applies to `Length`/`IsEmpty`, and to `Contains` (which additionally erases
  `Unique`).

These are three instances of one policy, not three special cases. The practical
rule for consumers: **do not rely on a discarded expression's draws for counter
positioning.** An expression written only to advance the counter may be erased
before it ever runs; draw explicitly (`Random()`, or a fresh frame) instead.

## 6. Lazy collections draw at materialization

**Ruling (2026-07-25): draws happen at materialization, from whatever frame is
active *then*.**

`Map(…, xs).evaluate()` is a lazy view; its body draws when elements are
actually produced. A view created inside a frame but materialized after the
frame has exited draws from whatever frame is active at that later moment. This
is dynamic scoping applied consistently, not a defect.

An assignment statement (`Assign`, `Declare` with a value, an Epsil `let`
or `=`) and a call of a function of the program are materializations: a
finite view whose body has an effect (a draw among them) is listed there,
so it draws once, at the statement or the call (CE-3190).

A caller who wants framed values therefore **materializes inside the frame**:

```
WithRandomSeed(1, ListFrom(Map(x => Random(), Range(1, 3))))   // replays
WithRandomSeed(1, At(Map(x => Random(), Range(1, 3)), 1))      // replays
WithRandomSeed(1, Sum(Map(x => Random(), Range(1, 3))))        // replays

ListFrom(WithRandomSeed(1, Map(x => Random(), Range(1, 3))))   // LIVE draws:
                                                    // the view escaped the frame
```

**Trap**: `N()` over a lazy `Map` view does **not** force materialization — it
returns another lazy view, so the draws still happen later, outside the frame.
Use an operator that actually consumes the collection (`ListFrom`, an index, a
reducer such as `Sum`).

**Trap**: materialize at the VIEW, not merely at the top of the expression. A
consuming operator only reaches the view if the view is what it consumes, so a
lazy view nested inside another structure survives a top-level `ListFrom`
untouched:

```
ListFrom(Tuple(Comprehension(Random(), Element(n, Range(1, 5)))))
  ->  [Comprehension(Random(), Element(n, Range(1, 5)))]   // still lazy
```

The elements of that list draw when something later walks the inner
comprehension, under whatever frame is active then. Wrap the view itself.

**This is a CLASS of heads, not a short list.** Any head that pairs a
per-element (or per-cell) callback with `collection.isLazy: () => true` in
`library/collections.ts` behaves this way when its callback draws. `Map`,
`Comprehension`, `Tabulate` (and its `Table` alias), `Filter` and `FlatMap`
have each been measured doing so — `FlatMap` takes its collection FIRST
(`FlatMap(Range(1, 3), x ↦ [Random()])`), and the swapped spelling does not
canonicalize, which is why an earlier attempt to measure it read as
inconclusive. The signature matches roughly eight heads in total (`Scan`
and `Iterate` among the unmeasured), and nothing about the mechanism
singles out the measured five. Treat the property as belonging to
lazy-view-ness, not to the particular names written here — a list of names in
a document goes stale the moment a head is added.

**Not every deferred-looking shape escapes the frame**, and the difference is
worth checking before assuming: an elementwise operation over a large
collection evaluates to a `Map` (the hybrid-laziness rule) whose *scalar*
operands were already drawn and folded in as literals. `Multiply(Random,
Range(1, 300))` is seeded identically whether the frame encloses the
materialization or the expression, because there is ONE draw, taken at
`evaluate()` inside the active frame and then scaled per element — visible in
the result as elements standing in exact 1:2:3 ratio. Measured 2026-08-21.

**`Comprehension` is a lazy view too** — and it is the shape the LaTeX
comprehension syntax parses to, so the trap is one keystroke away in a
document:

```
WithRandomSeed(1, [Random() for k = [1...6]])              // LIVE draws
WithRandomSeed(1, ListFrom([Random() for k = [1...6]]))    // replays
```

The bracket spelling reads like a list literal, but `[… for …]` builds a
`Comprehension`, whose body draws per element at materialization exactly as a
`Map`'s lambda does. It follows this section, not the "partial evaluation
keeps the frame" rule of §2: a `Comprehension` body is per-element work, not a
draw the enclosing evaluation owed (Tycho item 106). Its *clauses* are a
different matter — a clause collection is the view's source, the counterpart
of a `Map`'s source operand, so `Comprehension(k, Element(k,
RandomShuffle(Range(1, n))))` with `n` unbound does keep the frame.

### One instance, one draw set (element memo)

**Ruling (2026-08-02, Tycho item 126): the per-instance element memo applies
to IMPURE element bodies too.** The first complete walk of a lazy view
materializes its elements — drawing then, from whatever frame is active, per
the rule above — and later walks of the SAME instance are served from the
instance's element memo: same elements, no further draws. A distinct instance
(a re-parse, a re-box, a re-derived view) fills its own memo with fresh
draws.

This is the resolution of two principles that pull in opposite directions:

- **Site identity** (the CSE and hoisting guardrails): two `Random()` call
  sites are never merged into one draw. Compilation and simplification
  preserve *how many times the program draws*.
- **Value coherence**: a collection read twice is one value. Two readers of
  the same list — a plot and a mean — must see the same numbers. One call
  site read twice is ONE draw.

The memo delivers coherence as a consequence of memoization, not as a
special case for randomness.

**The coherence window is bounded by the memo's own invalidation — which is
dependency-precise (revised 2026-08-02, Tycho item 127).** The memo is
invalidated by: a write to a symbol the instance *transitively depends on*,
an `assume`/`forget`, an operator or type redefinition, or an
engine-configuration change (tolerance, precision, angular unit, `jit`).
After any of those, the next walk of a random-bodied instance draws fresh
values. A write to an UNRELATED symbol no longer invalidates — the draw set
survives it (this *widens* the coherence window over the original item-126
wording, which ended it at any assign; superseded). Two consequences worth
stating: "one instance = one draw set" holds until the instance's own
dependencies (or the world's global semantics) change; and it remains a
read-coherence property, not replay determinism — for guaranteed replay,
seed and materialize inside a frame (`WithRandomSeed(s, ListFrom(…))`),
exactly as before.

A type that an evaluation infers for a free name is not such a dependency of an
impure instance: it ends with the evaluation. With
`f = k ↦ Random() + Integrate(x^2, (x, 0, 1))`, `L = Map(f, Range(1, 2))` and
`M = Map(f, Range(1, 3))`, the first evaluation of `[Sum(L), Sum(M)]` computes
`M` when `x` is known to be a number, and a later one reads `L` from its memo and
infers nothing. `M` keeps its draws (`stampObjectDepsOutsideOperation()`,
`boxed-expression/object-deps.ts`). A type that another part of the reader
requires of the name, as `x + 1` in `[Sum(M), x + 1]`, does not end the set of
draws either. A type that the uses in the unit of the list or of its function
require is still a dependency. A pure instance is computed again.

One asymmetry for impure instances: PARTIAL element caches (an abandoned or
over-cap walk's prefix, a fill-to-n) are kept for pure bodies only. A
partial cache of a drawing body would be replaced wholesale by a later
complete walk's fresh draws, so an indexed read before and after that walk
would observe two different values for the same element — the memo refuses
the partial instead. A COMPLETE walk of an impure instance is cached as
usual: it is the instance's draw set.

A read BY POSITION of an impure instance (`At(v, 2)`, `First(v)`) is served
from that complete walk: the first such read walks the whole instance once,
when the instance is finite by its form and the memo can keep the walk, and
the element is read from the kept walk (revised 2026-11-08, CE-1125). The
memo keeps no partial walk and no single cell of an impure instance, so
without this walk each read by position drew again, and `(v[2], v[2], v)`
gave three different second elements. A read of an instance that is not
finite by its form (a `Map` over an infinite `Range`), or whose count is
above the memo cap, still computes its one element, with its own draws. The
instance that a read sees is also kept: `evaluate()` (or `evaluateAsync()`)
of an impure lazy view with an element memo and no `evaluate` handler (`Map`, `Filter`, `Tabulate`)
whose operands did not change is the SAME instance, not a re-box with an
empty memo, so a symbol that holds such a view gives the same draw set at
each read (CE-1125; `Comprehension`, a scoped operator, already did). A pure
view is re-boxed as before: its elements do not depend on the instance, and
the re-box applies the canonical form (`Join([1, 2], [3])` built inside a
restriction becomes `[1, 2, 3]`). When the
memo refuses the complete walk for its content (an element holds a mutable
object, the walk has more elements than the cap, the element function also
runs host code that states no purity), the refusal is recorded for the
instance, and each read by position computes its one element, with its own
draws, until a dependency of the instance changes: the refused walk is not
repeated at each read. A walk stopped at the iteration limit, or during
which a read of a sequence term was stopped, records no refusal: the next
read walks again. A read made while a walk of the same instance is
suspended (the body of a consumer of `v` reads `v[2]`) makes its own
complete walk, which the memo keeps; the suspended walk does not replace it
when it ends, so the read made during the walk and every later read agree.
The consumer of the suspended walk saw the elements of its own walk: that is
the one read that can differ.

**Numeric reads of a sample (CE-5205).** Within one route, the numeric
reader of a map with memoized draws takes the original elements and
rounds each result. A fresh numeric copy of the callback would draw a
second sample. For a two-element sample L, the sum and the two indexed
reads must account for the same two draws in either order. Loop fusion
must preserve this read of the original map. The same limits on which
walks the memo keeps apply.

**One draw set on each route, not across the routes (CE-111.4).** A view
whose function can apply an operator that has only an `evaluateAsync`
handler is read on the asynchronous route with that operator awaited
(`BoxedFunction._eachSteps()`), and its elements there differ from its
synchronous elements (`6` against the held call `AsyncOnly(1)`). Such a view
keeps a second element memo on the same instance, for its asynchronous
walks: a complete asynchronous walk serves the next asynchronous walk and a
read by position on that route, and the two memos are never read across
(`collection-element-memo.ts`, `asyncElementMemoRecordingWalk()`). So "two
readers of the same list see the same numbers" holds on each route: with
`AsyncPure` such an operator declared `pure: true` and
`v = Map(u ↦ Random() + AsyncPure(u), [1, 2])`, two `evaluateAsync()` reads
of `Sum(v)` give the same sum, and `Sum(v).evaluate()` gives
`r₁ + r₂ + AsyncPure(1) + AsyncPure(2)` with draws of its own. The same holds
for the `toString()` of such a view of more than 100 elements that
`evaluateAsync()` returns (it shows the synchronous elements) against the
asynchronous reader that read it. A view that applies no such operator has
the same elements on both routes, is read with its synchronous walk on both,
and keeps one draw set. The asynchronous memo keeps a walk only when nothing
moved while the walk waited for an operator (the semantic and world
versions, the write version of each dependency, the count of object field
reads, the counts of the store guard, among them the count of uncached host
calls): another evaluation can run during that wait, and its changes cannot
be told from the walk's own. A walk that was cut short keeps nothing, and
there is no partial asynchronous memo, for a pure view either. An engine that
has made a mutable object keeps no asynchronous walk, so there each
asynchronous walk of such a view draws again. A read by position of such a
view under `evaluateAsync()` before any complete asynchronous walk is kept
makes one complete asynchronous walk, which the memo keeps, and reads the
element from it, as the synchronous route does: `At(v, 1)` read twice gives
one number, and it is the first element of the next `Sum(v)`. When the memo
refuses that walk, the read gives the element of the walk it made. When the
cause is in the walk itself (host code that states no purity, more elements
than the cap of the memo), the refusal is recorded, and later reads by
position compute their one element with draws of their own, until a
dependency of the view changes. A cause that may not hold for the next walk
(a write while the walk waited, a stopped read of a sequence term) records
no refusal, and the next read walks again.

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
- (plausible?, CE-657) With `g := z ↦ Random()` and `LL` a list of five
  numbers, `Repeat(Sum(Map(g, LL)), 3)` gives three equal sums, where the
  literal list of three such sums gives three different ones; the same with
  `First(Map(g, LL))` and `Max(Map(g, LL))`, and with
  `Repeat(Map(Function(Random(), k), Range(1, 3)), 2)`. Probably the same
  cause, not confirmed.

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
