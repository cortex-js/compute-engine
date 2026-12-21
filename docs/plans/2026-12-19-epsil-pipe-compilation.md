# Compiling Epsil pipes and selectors

Investigation and proposed work, 2026-12-19. The [language
contract](2026-12-18-epsil-pipes-and-selectors.md) and [compilation
model](../COMPILATION-MODEL.md) apply throughout.

The first witness is `wHops |> (sum, max)` in
[`graph-algorithms.epsil`](../../test/epsil/applications/graph-algorithms.epsil).
At baseline the pipe declined. The equivalent pair of calls already
computed both answers in one JavaScript traversal, even after a filter.

## Implemented in increments 1 and 2

Literal tuple branches use the existing reductions and accessors on a
shared flat numeric list. JavaScript also accepts literal dictionary
branches. The supported names include `first` and `last` for
[`data-structures.epsil`](../../test/epsil/applications/data-structures.epsil).
Filtered extrema and mean can share one loop. A pure map followed by
`take(2)` and `sum` can read the prefix directly. See the
[compilation model](../COMPILATION-MODEL.md) for current limits.
The tables below record the measurements before these changes.

## Implemented in increment 3

JavaScript reads numeric spans and full columns of numeric tuples,
matrices and ragged rows. The existing build and reduction passes fuse
`xs[2..] |> sum` and `pairs[.., 2] |> sum` into one loop each.
`(1..k)[..2]` reads just the requested terms. Static prefixes and
reversals of a three-element vector compile on all three targets.

All five workflows still decline on all three targets. On JavaScript,
stereo now reads the left channel and reaches the first span assignment
(increment 6). The other four first declines are unchanged.

## Implemented in increment 4

JavaScript accepts `by(_)`, `by(-_)`, numeric keys on tuples and records,
nested `reverse`, multiple keys and closed local orderings. A single
pure key followed by `first` can use one scan. An ordering with a
two-argument comparator still needs the interpreter.

The ranking stage of `qualifying.epsil` now produces Li, Bo, Ana, Jo.
The first JavaScript decline is the prefix of records in
`finishers[rank][..3]["runner"]`. All five complete workflows still
decline on all three targets. The other first declines are unchanged.

## Implemented in increment 5

JavaScript runs `ticket-sales.epsil` and `qualifying.epsil` with fallback
disabled. They give `(4, 39)` and `["Li", "Bo", "Ana"]` respectively.
A string set filter followed by a price lookup and sum uses one traversal
of a dynamic list. Numeric membership needs proof that rounding preserves
comparisons. See the [compilation model](../COMPILATION-MODEL.md) for
the limits on dictionary layouts and prefixes. The other three workflows
still stop at a list-valued trip, a span assignment and symbolic
differentiation. All five still decline on GLSL and interval JavaScript.

## Implemented in increment 6

JavaScript accepts selection assignments and additions to owned, materialized
flat numeric lists. Fixed and dynamic positions, masks and spans also work
for parallel accumulation. Pure predicate writes are sequential. The
[compilation model](../COMPILATION-MODEL.md) describes the checks and limits.
With fallback disabled, `stereo.epsil` gives `[20, 4, 15, 3, 10, 2, 5, 1]`
and `station-balance.epsil` gives `([2, 4, 4, 0], 10)`. Four of the five
workflows now compile on JavaScript. Symbolic differentiation in
`trajectory.epsil` remains with the interpreter. All five decline on
GLSL and interval JavaScript.

## Baseline

Compiler at `dc627b566`. Each row describes the specific inputs below.
Use a fresh engine with JIT off, declare the inputs, parse with
`parseEpsil`, apply `resolveLibraryNames(ast, source, ce)`, box the program
and call `compile(expr, { to, fallback: false })`. A check means the target
emitted code. Only JavaScript was executed. A dash means a decline. A
dynamic list can itself cause a GLSL decline, so compare the fixed-size
controls before attributing a decline to syntax.

- `xs: list<real>`, `vec: list<real^3>`, `x: real`, `k: integer`
- `ix: list<integer>`, `mask: list<boolean>`, `keys: list<string>`
- `m: list<list<real>>`, `pairs: list<tuple<real, real>>`
- For writes, bind `let ys = xs` before the statement and return `ys`.

| Epsil | JavaScript | interval-js | GLSL |
| --- | --- | --- | --- |
| `x \|> (_^2)` | ✓ | ✓ | ✓ |
| `xs \|> (_^2) \|> sum`, `xs[_ > 0] \|> sum` | ✓ | ✓ | – |
| Same two expressions with `vec` | ✓ | ✓ | ✓ |
| `xs[ix]`, `xs[mask]`, `xs[1..2]`, `xs[-2..-1]` | ✓ | ✓ | – |
| `vec[1..2]` | ✓ | ✓ | ✓ |
| `vec[..2]`, `xs[..]`, `xs[..k]`, `xs[2..]`, `xs[..1 by -1]`, `xs[1..3 by 2]` | – | – | – |
| `m[1, 2]` | ✓ | – | – |
| `m[.., 2]`, `pairs[.., 2]` | – | – | – |
| `[p[2] for p in pairs]` | ✓ | ✓ | – |
| `xs \|> (sum, max)`, `xs \|> {lo: min, hi: max}` | – | – | – |
| `(sum(xs), max(xs))` | ✓ | ✓ | – |
| `(sum(vec), max(vec))` | ✓ | ✓ | ✓ |
| `{lo: min(xs), hi: max(xs)}`, `sort(xs, t => -t)` | ✓ | – | – |
| `xs \|> by(-_)`, `xs \|> by(_)` | – | – | – |
| `xs[interval(0, 10)]`, `xs[set(2, 3, 5)]`, `x \|> set(2, 3, 5)` | – | – | – |
| `keys \|> {pear: 2, apple: 3}`, `"pear" \|> {pear: 2, apple: 3}` | – | – | – |
| `ys[2] = 0`, `ys[2] += 1` | ✓ | – | – |
| `ys[ix] = 0`, `ys[mask] = 0`, `ys[_ < 0] = 0`, `ys[..2] = 0` | – | – | – |
| `2 feet \|> inches`, `x^2 + 1 \|> x -> 3` | – | – | – |

For `let p = {age: x, score: 3}`, JavaScript accepts `p["age"]`.
All three decline `p[["score", "age"]]` and the column read
`people["age"]` on `let people = [{age: x, score: 3}, {age: 7, score: 5}]`.

## Fusion evidence

Inspect emitted JavaScript with a dynamic input such as `xs = [-2, 3, 1]`.
Count traversals and intermediate collections. The outer loop for budget
checks and its inner loop together make one traversal.

| Program | Value | Observed work |
| --- | --- | --- |
| `xs[_ > 0] \|> map(t => t^2) \|> sum` | 10 | One traversal, no temporary list |
| `xs[_ > 0] \|> mean` | 2 | Sum and count in one traversal |
| `(min(xs), mean(xs), max(xs))` | (-2, 2/3, 3) | Three accumulators in one traversal |
| `let ps = xs[_ >= 0]` then `(sum(ps), max(ps))` | (4, 3) | One traversal, no filtered list |
| `let ps = xs[_ > 0]` then `(min(ps), max(ps))` | (1, 3) | Builds the filtered list, then reduces it once |
| Same filter then `(min(ps), mean(ps), max(ps))` | (1, 2, 3) | Still builds the filtered list |
| `xs \|> map(t => t^2) \|> take(2) \|> sum` | 13 | Builds the full mapped list, then reads two elements |
| `xs \|> take(2) \|> map(t => t^2) \|> sum` | 13 | Reads only two elements, no temporary list |

The last two forms can differ for an effectful or failing callback.
Only forward a map into a prefix read when skipped evaluations are
unobservable. Preserve the existing size and iteration guards.

## Proposed increments

1. **Literal reduction branches.** In [lower.ts](../../src/compute-engine/compilation/ir/lower.ts),
   recognize a literal tuple of known library reductions in the active
   scope. Start with `sum`, `min`, `max`, `mean` and `length` on flat real lists.
   Bind the input once, then use the existing whole-list calls and tuple
   construction. Let each target accept the resulting operations it supports.
   Add literal record results where supported. Follow
   [pipeContainerSteps](../../src/compute-engine/library/core.ts) for the
   distinction between branches and lookup. Decline shadowed or ambiguous
   names, unresolved providers and inputs whose sharing is unsafe. Keep
   branch order and stop at the first propagated error. Test duplicated
   branches, empty and singleton lists, a filtered input, and a source that
   would expose repeated evaluation. Include the explicit calls as controls.
2. **Filtered reductions.** In [passes.ts](../../src/compute-engine/compilation/ir/passes.ts),
   inspect the count read between the filter and the fused reduction.
   The emitted min/max example tests emptiness before the loop. The
   `filters` pass rejects intervening reads of that count. Try moving a
   pure, total empty test used only after the loop to the result side,
   using the carried count. Keep the restriction for other uses. Test
   no matches, all matches, ties, NaN and signed zero against the
   unfused code. Verify one predicate evaluation per element, unchanged
   accumulator order and no intermediate array. Measure the prefix case
   separately before changing `forward`.
3. **Spans and columns.** Lower `_IndexSpan` at the selection site. Begin
   with full spans and positive literal prefixes on flat lists, then
   end-relative bounds and strides. Reuse gather and build operations.
   Evaluate the base, bounds and step once. Normalize negative endpoints
   once, preserve absent positions and distinguish `xs[2..-1]` from
   `xs[2..-1 by 1]`. Neither clipping nor a second negative-index
   adjustment is valid. Test empty inputs, out-of-range prefixes, zero
   steps, reverse strides and size limits. For Tycho's Apollonian gasket,
   compare `pairs[.., 2]` with the comprehension above. Project a known
   tuple field before tackling ragged rows.
4. **Ordering.** Compare `xs |> by(-_)` with the working direct sort.
   Share [sortBy](../../src/compute-engine/compilation/ir/lower-lists.ts)
   only where the callback, presence and ordering contracts agree.
   Preserve stable ties and keep absent elements last in either direction.
   For a pure numeric key followed by `first`, consider a single scan
   retaining the earliest winning element. Test empty and all-absent
   inputs, equal keys and descending order. Reversing a sorted array
   reverses ties. General comparators also have a different call schedule.
5. **Membership, lookup and projections.** Start with exact string keys
   and known record layouts. Test repeated keys, unknown keys, output
   field order and the distinction between a dictionary of functions
   and one of prices. Prove membership comparison semantics before
   lowering numeric sets or intervals. Keep string keys atomic.
6. **Selection writes.** First handle distinct, statically known positions
   in an owned numeric list. Extend to masks and spans with a proven
   shape. Snapshot the right side before any store, preserve aliases,
   and check duplicate positions, bounds and replacement length before
   committing writes. Parallel accumulation needs the separate conflict
   and ordering checks of the parallel loop contract.

Use the [workflows](../../test/epsil/corpus/workflows/) as end-to-end
checks. All five declined on all three targets in this checkout. The
first JavaScript blockers were `By` for qualifying, `Set` for ticket
sales, `_IndexSpan` for stereo, a collection where a scalar index was
required for station balance, and symbolic construction for trajectory.
Rerun after each increment because the first decline hides later ones.
Keep held rewrites and symbolic differentiation in the interpreter.
For units, consider constant conversion only where the target can
represent the result with its unit.
