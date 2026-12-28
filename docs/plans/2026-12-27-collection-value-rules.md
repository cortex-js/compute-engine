# When does a collection do its work?

27 December 2026 · Proposed decision only · [Earlier investigation](2026-12-26-lazy-list-evaluation.md)

**Evaluate a bounded list with observable effects once, in order, where
the expression is evaluated. Keep pure lists free to compute on demand.**
Give each invocation its own evaluation. Use the same rule for a list in
a call, a local variable, a return value, a row or an inline operand.
Adopt this together with the order and resource rules below. The
current rules remain in force.

## Why change the rule?

The [current model](../COLLECTIONS-MODEL.md#lazy-collections) already
lists finite effectful views at assignment and user calls (CE-3190).
The November 25 decision permits repeated effects for an unassigned
view. Comparisons, arithmetic and individual consumers have acquired
different exceptions. This makes users reason about how often an
operator asks for a length. The [randomness ruling](../RANDOMNESS-MODEL.md#6-lazy-collections-draw-at-materialization)
of July 25 chooses the frame at materialization. The August 2 decision
then uses a completed element cache to make two readers see one sample.
The cache can also make two calls see one sample.

I compared source programs in the shared checkout on December 27
(`618c904ee` through `7b0f61dd8`, other work present). Fresh engines,
`executeEpsil` in interpret mode, JIT off. I inserted `listFrom` at the
producer in the second run. This models a single eager boundary. It
does not implement a general policy or measure compiler behavior.

```epsil
let n = 0
function t(k) scope { n = n + 1; n }
let r = flatMap(filter(1..3, k => t(k) > 1), k => [k,k])
(r, n)
```

In the first four rows F denotes that inline filter. Each run starts
at zero. Counts are calls to the callback, independent of machine load.

| Expression | Current result and calls | With the source listed once |
| --- | --- | --- |
| `flatMap(F, k => [k,k])` | [1,1,2,2,3,3], 5 | [2,2,3,3], 3 |
| `permutations(F)` | six permutations, 12 | [[2,3],[3,2]], 3 |
| `union(F,[9])` | {1,2,3,9}, 13 | {2,3,9}, 3 |
| `N(F)` | [1,2], 6 | [2,3], 3 |
| [CE-4788](../../issues/CE-4788.md) running totals, positions 2 through 4 | [3,12,30], 9 | [3,6,10], 5 |
| [CE-5151](../../issues/CE-5151.md) reverse of range ending at `f()+1` | [5,4,3,2,1], 4 | [2,1], 1 |

The last row also works just by naming the range. Evaluate bounds and
source calls once before inspecting shape. A pure range can then stay
compact. Do this independently of the decision about element callbacks.

### A separate identity failure

```epsil
function noise() {
  let a = [random() for i in 1..3]
  sum(a)
}
[noise(), noise()]
```

With live entropy 1/16, 2/16, … the result was [0.375,0.375] on three
draws. A local `map` and even `listFrom` around the comprehension gave
the same result. A literal of three calls gave [0.375,0.9375] on six
draws. With `CE_CACHE_OFF=element` in a separate process all four gave
the six-draw result. This isolates dependence on the element memo.
It also rules out adding a materialization call as a sufficient fix
for [CE-4883](../../issues/CE-4883.md). Disabling that memo globally
loses the existing shared sample for low-level readers.

## Decisions to approve together

1. **Order and identity.** Evaluate ordinary operands left to right.
   Finish a bounded effectful producer before its parent uses it. A
   callback that draws, prints, writes outside its call or may make an
   observable host call counts, including indirect calls. A write proved
   local alone does not. Respect quotation, held operands, short-circuit
   branches and parallel constructs' own ordering. A value passed twice
   is one sample. Two evaluations of its defining expression are two
   samples even when they share a syntax node. A later write or precision
   change cannot redraw a stored value. Numerical readers may round the
   stored elements. This makes no new promise about exact arithmetic.
2. **Operand order.** Replace the documented in-step arithmetic rule for
   effectful lists. With `bump` incrementing and returning a counter
   initially zero, `map(bump,1..2) + map(bump,1..2)` goes from [3,7] to
   [4,6]. Multiplication goes from [2,12] to [3,8]. A program needing
   alternating effects can write both calls inside one callback.
   `length(map(i => random(),1..1000))` costs zero draws today and
   1,000 with explicit capture. Calculate the length of the source
   directly to avoid the draws. Returning a finite sample from
   `withRandomSeed(1, map(i => random(),1..3))` consumes three seeded
   draws. Today the assignment outside the frame consumed three live
   draws. Listing inside the frame gave 0.9834569781146947 as the first
   value and left the first live draw for the next call.
3. **Bounds.** A finite source, a filter of it, or an operator promising
   at most k outputs such as `take(xs,k)` with concrete nonnegative k
   is bounded. A map over an endless source stays demand driven.
   `first(take(map(i => random(),1..oo),4))` drew once, listing the
   take drew four times. Adopt four, also for length. An already finite
   ten-element map under that take does all ten draws first. A direct
   first of the endless map still draws once. A filter of an endless
   stream may search forever for even one match. Keep iteration limits,
   deadlines and cancellation. A symbolic source with no computable
   elements stays pending. A source of unknown length with an iterator
   remains demand driven until bounded. Never probe to discover finiteness.
4. **Resource failure.** For implicit capture use the configured
   `ce.maxCollectionSize` (default 10,000), independent of the 100-cell
   display policy and the 100,000-cell memo. Charge stored elements
   across nested rows once per capture. Reject a known oversized output
   before element effects. For an unknown output count stop on overflow,
   preserve earlier effects and report the resource failure without
   returning a prefix or retrying. This changes a million-element random
   map, even under print or sum, to a failure at default settings. Use an
   explicit loop over a pure range, batches or a larger configured limit.
   Keep pure million-element ranges cheap. Existing explicit materialization
   requests retain their own limits. If this loss is unacceptable, choose
   the preserving alternative below instead of silently switching semantics
   at the cap.
5. **Nested and failed values.** Capture bounded effectful rows as their
   outer elements are evaluated, recursively. Preserve keys, positions,
   missing values and errors. A two-by-two random comprehension assigned
   and read twice already took four draws in row order. Keep that result.
   Preserve unresolved versus empty and the current undecided-filter
   warning. Keep [CE-5331](../../issues/CE-5331.md) separate for pure
   predicates. Do not retry an effectful incomplete walk. Propagate its
   error or report failure if some effects have run and it cannot finish.
6. **API.** Apply the rule to Epsil, MathJSON evaluation, `.evaluate()`,
   `.N()` and async evaluation. A fresh program invocation gets fresh
   producer state. A host deliberately reusing the same boxed expression
   can reuse its valid completed sample. Its returned evaluated value
   stays stable. Preserve direct `.each()` and positional access on an
   unevaluated host expression as explicit demand operations with today's
   memo, cap, invalidation and sync/async separation. Do not implicitly
   evaluate during boxing, type queries or structural comparison.

## Alternatives and expected simplification

| Choice | Benefit and cost |
| --- | --- |
| Local fixes | Repair each failing consumer and freshen local producers. Least disruption, keeps every distinction above. |
| Structural, preserve behavior | Give each invocation its own producer state. Share a single walk between a consumer's length and data reads. Keep today's seed escape, short reads, paired arithmetic and resource behavior. Still need to classify each consumer. |
| A, every finite collection | Eliminates most finite views. A pure billion-element range now costs a billion cells or fails before first. |
| B, only small collections | Cheap for large inputs. Adding one row can change which seed supplies every draw. Finding the size of a filter may itself run the effects. |
| C, bounded effects, recommended | One definition of when work runs. Costs O(n) time and storage for a bounded effectful map even if one cell is used. Saves repeated work, sometimes quadratic, for positional consumers. |
| D, distinct sequences | Clearest explicit streaming option. Requires rules for composition, arithmetic, overloads and conversion between lists and streams. Reconsider if real workloads need large effectful prefixes. |
| E, only assignment and return | Close to CE-3190. Leaves the four inline failures and does not fix invocation identity. Retain existing binding capture for pure views. |

The most promising consolidation is in [listed-element.ts](../../src/compute-engine/boxed-expression/listed-element.ts)
lines 919–1046 and [function-utils.ts](../../src/compute-engine/function-utils.ts)
lines 14821–14866. These are **174 lines to inspect**, including comments,
not a deletion estimate. Replace consumer-specific rereading, broadcast
and comparison decisions for resolved bounded effects, and the return-only
`freshBodyView` test, when the common rule subsumes them. Retain undecided
comparisons, host conversion, pure closures, incomplete walks, views of
streams, explicit iteration and the dependency machinery for host reads.
No evidence supports deleting the entire element memo. No timing study,
production diff or snapshot count is implied by these probes.

## Where to record and verify it after approval

- Make [Collections Model](../COLLECTIONS-MODEL.md#lazy-collections)
  authoritative. Link from [Architecture](../../ARCHITECTURE.md) and
  [Operand evaluation](../OPERAND-EVALUATION-MODEL.md). Align
  [Scoping](../SCOPING-MODEL.md#lazy-view-context-lifetime), [Effects](../EFFECTS-MODEL.md)
  and [Randomness §6](../RANDOMNESS-MODEL.md#6-lazy-collections-draw-at-materialization)
  on call ownership and seed discharge. Put resource failures in
  [Error Model](../ERROR-MODEL.md).
- Align [Compilation Model](../COMPILATION-MODEL.md#collections), including
  the seeded Length example. Check `lower-lists.ts` assigned versus inline
  comprehensions, `lower-arrays.ts`, effect ordering, fusion and implicit
  JIT. Preserve draw order or decline before execution. Check `library/core.ts`
  assignment capture and the synchronous and asynchronous argument paths
  in `boxed-function.ts`. Keep notebook snapshots and matrix rank independent
  of the storage strategy.
- Rewrite the collections section in [Epsil evaluation](../../src/epsil/docs/evaluation.md),
  especially paired arithmetic, oversize print and the materialization cap.
  Update seed examples, the collections reference inputs and the host
  execution-constraints guide. Review the source for generated references.
- Reproduce CE-5365 (open, four cases above, test the other consumers
  independently), CE-4788 (open, gather), CE-5151 (open, bounds) and
  CE-4883 (open, needs review) before considering closure. Revisit the
  older CE-657 witness alongside CE-4883. CE-5267 includes pure variable
  capture and endless views and needs separate work. CE-5331 remains
  needs-decision. No dispositions change with this proposal.
- A focused inventory counts 351 test declarations in eight files
  (`test`, `it` or their `.each` forms, before expansion). Review
  `ce-3190-effect-lazy-collection` (89), `with-random-seed` (80),
  `ce-1125-impure-element-reads` (17) and `ce-5205-numeric-map-draws`
  (11) for changed timing. Use `assignment-stores-lazy-collection` (69),
  `map-auto-compile` (44), `ce-2064-undecided-predicate` (21) and
  `async-element-memo` (20) as controls. This counts review scope,
  not expected failures. Compare exact and numeric values, calls and
  trailing random frame counters, plus compiler declines and allocations,
  to verify the resource bounds and identify unnecessary work.
