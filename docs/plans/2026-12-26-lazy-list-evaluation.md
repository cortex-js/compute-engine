# When should two readers see the same list?

Decision for the Bug Review Board · 26 December 2026 · `232381758` ·
[Assumption audit, rank 1](2026-12-26-assumption-audit.md)

**Keep draws at materialization. Give the numeric reader of an impure map
the same source elements as the exact reader. Keep independent calls fresh.**
Commit `9300c6021` implements CE-5205 and CE-5195. The measurements below
describe the preceding behavior. A general cache across a whole evaluation would work
against CE-4883. Keep the handling of an undecided filter a separate
decision. Neither decision needs to block the [console change](2026-12-26-collection-printing.md).

## The distinction users need

A plot and a mean of the same random sample must agree. Asking for two
samples must still draw twice. The [July 25 rule](../RANDOMNESS-MODEL.md#6-lazy-collections-draw-at-materialization)
selects the active frame when the elements are produced. The
[August 2 rule](../RANDOMNESS-MODEL.md#one-instance-one-draw-set-element-memo)
lets successive readers reuse a complete walk of the same instance until its
dependencies change. A new invocation has its own locals. A write to an
unrelated name should leave an existing sample alone. Impure prefixes and
walks over the memo limit do not enjoy the complete-walk guarantee.

The hard question is which evaluations produce a *new sample*. Changing
precision for the consumer of a stored sample should not create one.
Evaluating the body of a sample generator again should.

## Two failures in opposite directions

I ran the [CE-5205 program](../../test/compute-engine/collections/ce-5205-numeric-map-draws.test.ts) with a fresh engine
per row, JIT off and default precision. In the probe only, I supplied live
draws 1/16, 2/16, … by replacing the engine instance's `_liveRandom`.
Each callback contains exactly one draw. Let `L` be the host-assigned
`Map(k => Random(), Range(1,2))`, `S = Sum(L)` and
`A = At(L,1) + At(L,2)`. Each column is an independent experiment.
`[A,S]` changes the order of the consumers, without changing their source.

| Route | `[S,A]` | `[A,S]` | `S - A` | Draws per program |
| --- | --- | --- | --- | ---: |
| `evaluate()` | [0.1875, 0.1875] | [0.1875, 0.1875] | 0 | 2 |
| `evaluateAsync()` | [0.1875, 0.1875] | [0.1875, 0.1875] | 0 | 2 |
| `N()` | [0.1875, 0.4375] | [0.1875, 0.4375] | 0.25 | 4 |
| `evaluateAsync({ numericApproximation: true })` | [0.1875, 0.4375] | [0.1875, 0.4375] | 0.25 | 4 |

The subtraction can evaluate its terms in canonical order. The two list
orders isolate the first reader. `[Max(L), A]` gives [0.125, 0.1875] with
two draws both exactly and numerically. Two independently boxed random
maps summed separately give [0.1875, 0.4375] with four draws in both modes,
as required. Evaluating the map alone with either route makes zero draws.

For [CE-4883](../../issues/CE-4883.md), run this in Epsil interpretation
with the same draw sequence.

```epsil
function noise() { let a = [random() for i in 1..3]
sum(a) }
[noise(), noise()]
```

The two calls gave [0.375, 0.375] with **three** draws. Replacing the
comprehension with `map(i => random(), 1..3)` did the same. A literal
`[random(),random(),random()]` gave [0.375, 0.9375] with **six** draws.
A complete three-element memo was committed just once in each lazy
variant. This does not by itself identify whether an enclosing expression
cached the answer or the view was reused. Check invocation and assignment
entry before changing the memo key. Preserve the existing board review
request on this issue.

## What the measurements isolate

[Numeric approximation of a map](../../src/compute-engine/collection-utils.ts#L6758)
rewrites the callback and caches the derived map. The [shared evaluation path](../../src/compute-engine/boxed-expression/boxed-function.ts#L12234)
can consequently let `Sum` consume a different instance from `At`.
[Element memo storage](../../src/compute-engine/boxed-expression/collection-element-memo.ts#L1970)
keys the complete result on the instance. The [handler listing memo](../../src/compute-engine/collection-utils.ts#L787)
has another job. It replays a handler's own reads, with a lifetime bounded
by the call. Extending that stack through an `await` risks sharing state
between overlapping evaluations.

For `[Sum(L), First(L)]` I repeated the experiment with live draw `i` equal
to `(((i-1) mod 128)+1)/256`. In an isolated Node process the probe observed
`WeakMap.set` entries having `worldVersion`, `complete` and `elements`,
keeping the last buffer length for each distinct key. All recorded entries
here were complete maps. The observer kept keys alive for counting.

| Length | Exact draws / recorded slots | Numeric draws / recorded slots |
| ---: | ---: | ---: |
| 2 | 2 / 2 | 4 / 4 |
| 128 | 128 / 128 | 256 / 256 |
| 1,024 | 1,024 / 1,024 | 2,048 / 2,048 |

These are peak completed element slots under observation, excluding working
buffers and any other caches. They do not measure production heap residency.
The periodic stream hides the repeated draws in the larger returned values.
Counting the calls detects them. `First` alone on the two-element impure
map already drew twice, as [the positional reader](../../src/compute-engine/boxed-expression/collection-element-memo.ts#L2823)
requires. The saving to target is the second callback pass. A rounded
output may still need a second buffer. No wall-time comparison was made
while other sessions tested on this box.

## What a common fix cannot settle

- **Undecided versus rejected.** In [CE-5331](../../issues/CE-5331.md),
  save the evaluated value of `[Filter([1,2,3], x => x <= n), [1,2]]`.
  With `n` declared integer but unset, and separately with `n = 0`, all
  three routes `evaluate`, `N` and `evaluateAsync` gave `[[],[1,2]]`.
  After assigning 2, the original expression gave `[[1,2],[1,2]]` but
  both saved values kept the empty row. The second saved value is correct.
  [The listing rule](../../src/compute-engine/boxed-expression/listed-element.ts#L669)
  deliberately allows skipping undecided filter elements. Recommend
  preserving a deferred filter on an undecided *pure* walk in a list or
  tuple. A proven rejection still yields an empty list. This changes what
  users relying on omission see. For predicates with effects, first require
  a way to preserve completed work without rerunning it. The CE-4873
  control (`ea0527b87`) with `t(k)` incrementing and returning `n` from
  zero, `sort(filter(1..3, k => t(k) > 1))`, returned [2,3] and `n = 3`.
- **Precision of a pure source.** In [CE-5195](../../test/compute-engine/collections/lazy-operator-eager-source.test.ts)
  the minimum test gave 1 exactly and 0 under `N` through `Take` or an
  identity `Map`. `Reverse` and an always-true `Filter` gave 1 in both.
  `Rest` removes the minimum and gave 0 in both. Reusing an exact sample
  everywhere would miss this distinction. Leave pure numeric propagation
  to a separate comparison. Do not loosen equality to cover it.
- **Escaping scope.** [CE-4889](../../issues/CE-4889.md) concerns a value
  that cannot be fully listed while a variable is hidden. A memo of
  completed finite elements cannot restore that environment.

## Choices and next experiment

1. **Local repair.** For a known impure map, round the elements of the
   original instance, leaving the numeric wrapper for pure callbacks.
   Start with this reversible change. Verify both consumption orders,
   independent sites and nested seed frames. Exact evaluation before
   rounding can be expensive for a callback containing a large exact
   sum. Preserve per-element precision requirements and test that case
   before widening the rule.
2. **Structural alternative.** If another adapter shows the same split,
   pass source identity and the result of the original walk through
   [the shared evaluation steps](2026-12-22-one-evaluation-core.md).
   Use the existing complete, partial and incomplete distinctions. Avoid
   a new engine-wide cache. Keep activation ownership with the original
   source, preserve dependency invalidation and use the same rule for sync
   and async readers. This can remove checks for which consumer ran first.
   It cannot remove the per-instance dependency checks, the handler replay
   memo or [assignment snapshots](../SCOPING-MODEL.md#lazy-view-context-lifetime).
3. **Simpler behavior.** Eagerly compute every finite effectful map at
   construction. This would eliminate some escape and scheduling checks,
   but `ListFrom(WithRandomSeed(1, Lexpr))` with the *inline* map expression
   above used two live draws and gave [0.0625, 0.125].
   `WithRandomSeed(1, ListFrom(Lexpr))` used zero live draws and gave
   approximately [0.983457, 0.206477]. Eagerness would make the first
   program behave like the second and run unused callbacks. Unknown counts,
   over-budget lists and infinite sources still require a deferred path.
   Reject this change.

**Acceptance.** Require two draws for every same-sample row and four for
independent sites. Require six for the two local calls, with two distinct
activation records even under the same seed. Verify unrelated writes,
dependency changes, interrupted reads and the current 100,000-element
memo cap separately. Stop at the local repair if the structural variant
cannot eliminate a second demonstrated duplication. Keep the undecided
filter policy independent of timing and the numeric repair.

All measurements used the snapshot above with concurrently edited modules
read from Git in memory. Line references refer to that snapshot.
