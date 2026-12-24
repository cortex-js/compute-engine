# Each lazy view states its own facts

Status: stages 0 and 1 are done; stage 2 waits for a decision. The numbers are measured at
`e5d74e724fb09edd69a22c5ede5c6a0e39a02057`.

## The problem

A lazy view is a collection that computes its elements when they are read:
`Map`, `Filter`, `Take`, `Reverse`. The engine must know some facts about each one:
does it call a callback when it is read, does its count need a walk, does it read
its source by position.

`Map` and seven other operators already state one fact in their definition, with the
flag `callsCallbackOnRead`. The other facts are in lists of operator names, away
from the definitions:

| List                                                        | File                     | Names |
| ----------------------------------------------------------- | ------------------------ | ----- |
| `CALLBACK_VIEWS`                                            | `boxed-function.ts`      | 12    |
| `CALLBACK_FACET_VIEWS`                                      | `boxed-function.ts`      | 7     |
| `WALKED_COUNT_VIEWS`                                        | `boxed-function.ts`      | 8     |
| `SHRINKING_VIEWS`                                           | `boxed-function.ts`      | 14    |
| `POSITIONAL_VIEWS`                                          | `boxed-function.ts`      | 15    |
| `ORDERED_CALLBACK_VIEWS`                                    | `boxed-function.ts`      | 4     |
| `UNORDERED_SOURCE_VIEWS`                                    | `boxed-function.ts`      | 4     |
| `DEDUPLICATING_VIEWS`                                       | `boxed-function.ts`      | 3     |
| `VIEWS_WHOSE_COUNT_FOLLOWS_THE_SOURCE`                      | `collection-utils.ts`    | 11    |
| `VIEWS_THAT_NEED_THE_SOURCE_COUNT`                          | `collection-utils.ts`    | 7     |
| `VIEWS_THAT_READ_THE_SOURCE_BY_POSITION`                    | `collection-utils.ts`    | 17    |
| the `switch` of `countIsReadByWalk()`                       | `collection-utils.ts`    | 4     |
| the `switch` of `countWalkEvaluatesElements()`              | `collection-utils.ts`    | 4     |
| `POSITIONAL_VIEW_OPERATORS`                                 | `error-value.ts`         | 7     |
| the `switch` of `collectionSourceOperands()`                | `listed-element.ts`      | 4     |

A new view needs an entry in each list that applies. Nothing reports a missing one:
the operator then gets the default answer.

The first review named the problem as nine or more predicates to merge into one. That
was not accurate. The predicates that read the state of an expression
(`isViewOverHeldEagerSource()`, `isViewOverSequenceLiteral()`,
`isHeldSourceOfView()`) answer different questions and stay.

## What the comparison of the lists shows

**Three lists repeat others.** `POSITIONAL_VIEWS` is exactly the views that have a
`walkSteps` handler and no callback. `CALLBACK_FACET_VIEWS` is the names that are in
both `WALKED_COUNT_VIEWS` and `CALLBACK_VIEWS`. `SHRINKING_VIEWS` is
`WALKED_COUNT_VIEWS` and `VIEWS_WHOSE_COUNT_FOLLOWS_THE_SOURCE` together, without
`Insert`, `Take`, `FlatMap`, `Iterate` and `FixedPoint`.

**Two names are in the lists for nothing.** `Fill` and `FixedPoint` have no collection
handlers, so they are not views.

**Lists of the same fact disagree:**

| Fact                              | One list                      | Another list                         | Effect |
| --------------------------------- | ----------------------------- | ------------------------------------ | ------ |
| the count needs a walk            | `WALKED_COUNT_VIEWS`          | `countIsReadByWalk()` has no `ChunkBy`, `FlatMap`, `Iterate` | `reverse(chunkBy(…))` calls its callback 8 times for 4 elements, and gives a wrong value when the callback counts its calls (CE-4786) |
| a callback is called on read      | `CALLBACK_VIEWS`              | `callsCallbackOnRead` is not set on `ChunkBy` and `Comprehension` | none found: endless views returned by a function read the right parameters |
| the number of cells does not depend on their values | `VIEWS_WHOSE_COUNT_FOLLOWS_THE_SOURCE` | `POSITIONAL_VIEW_OPERATORS` has no `Slice`, `RotateLeft`, `RotateRight`, `Insert`, `DeleteAt`, `ReplaceAt` | none found: `Length` over a list with a failed cell gives the same count |

`Scan` has a count that needs no walk, but a read of one position walks from the
start. No list holds that fact, and `reverse(scan(…))` has the same defect (CE-4786).

## The proposal

The collection handlers of an operator get one internal field, `view`:

| Fact            | Values                                  | Meaning |
| --------------- | --------------------------------------- | ------- |
| `callback`      | boolean                                 | reads apply a callback |
| `count`         | `'walk'`, `'source'`, or absent         | the count needs a walk; it follows from the count of the source; or it is known by other means |
| `atMostSource`  | boolean                                 | has at most the elements of its source |
| `reads`         | `'order'`, `'position'`, `'from-count'` | how it reads its source; `'from-count'` needs the count of the source first |
| `sources`       | `'first'`, `'all'`, `'after-callback'`  | which operands are collections that it reads |
| `mergesInSet`   | boolean                                 | keeps one copy of equal elements when it gives a set |

Whether a source without positions is refused is known where
`refusingUnindexedSource()` wraps the handlers: that function records it, which
replaces `ORDERED_CALLBACK_VIEWS` and `UNORDERED_SOURCE_VIEWS`.

A view of the host states nothing and gets the answers it gets today. The facts are
read from the definition that the expression is bound to, so a user function named
`Take` is not taken for the library view; today only some readers test for that.

### Not part of this plan

- The lists that decide types (`ABSENT_CELLS_PASS_THROUGH`,
  `ELEMENT_TYPE_FORWARDING_HEADS`, `SOURCE_FIRST_COLLECTION_OPERATORS`,
  `COLLECTION_SOURCE_OPERATORS`): most of their names are not views (`Sort`, `Fold`,
  `ArgMax`), and a change there changes types.
- The lists of the compilers (`compilation/ir/`, `epsil/machine-*.ts`): they say what
  a compiler supports, not what a view is.

## Stages

Each stage ends with the full suite and a dual review.

0. **A test that compares the facts with the lists.** Add the facts to the
   definitions. The test derives each list from the facts and requires equality with
   the list in the source, with the differences of the tables above written out.
   Nothing reads the facts yet.
1. **Read the facts, with the same answers.** Replace the lists one at a time. Where
   two lists disagree, the reader keeps its present answer, as a named exception.
   No snapshot changes. The test of stage 0 becomes the check that every library view
   states its facts, so a new view without them fails the suite. Measure the time to
   read long views before and after.
2. **Walk a source once when a read of one position walks it, which changes values.**
   `Take`, `Drop`, `Rest`, `Slice` and the views that count from the end already walk
   their source once when a walk reads its count (`impureCountIsReadByWalk()`,
   `countBeforeListing()`). The test becomes: a read of one position walks the source
   from its start. This adds `Scan`, `ChunkBy`, and a view over one of them. Each
   forward view walks the source in order; a view that counts from the end lists it.
   Fixes CE-4786. A pure `Filter` stays under its view (CE-2896).
   Replace `POSITIONAL_VIEW_OPERATORS` with the facts. Keep `callsCallbackOnRead` beside
   `callback`, and document the difference: a comprehension applies its body when it is
   read, but its value is a table, which a module can export (`modules.ts`).

### Result of stages 0 and 1

`viewFacts()` (`collection-utils.ts`) reads the facts, and the lists of
`boxed-function.ts` and `collection-utils.ts` are removed. Differences from the
proposal:

- `POSITIONAL_VIEW_OPERATORS` stays. The facts give six more names than it has, so
  replacing it is a change of stage 2.
- The default of a fact is not written: a view that reads its sources in order has
  no `reads`, and one whose every operand is a source has no `sources`.
- Two exceptions keep today's answers: `WALKED_COUNT_NOT_LISTED`, and `FixedPoint`
  in `facetsApplyAsyncOnlyOperator()`, which is not a view.

4,437 combinations of a source, a view and a view over it give the same values
and call their callback the same number of times before and after. The times to read
long views do not differ by more than two runs of the same code do.

### Measurements for stage 2

With a prototype on `cc70fe0f786fbcb9e2817471dd4b6d05a02ccbe7`, over programs that each
have a source, a view, a view over it and a reader:

| Version | Results with another value | Calls of the callbacks |
| ------- | ------------------------- | ---------------------- |
| today | | 35,231 |
| list the source under `Rest`, `Slice`, `SlidingWindow`, `Differences` (the first form of this stage) | 61 | 36,174 |
| list the source under each view that reads by position | 143 | 37,296 |
| walk the source once (the form above) | 129 | 28,055 |

The first form does not correct `take(scan(…), 3)`, `sum(take(scan(…), 4))` or
`listFrom(take(scan(…), 6))`: they mix walks too. The callbacks that change a value are those
that change a variable and use it in their result.

- Calls that increase: a `length`, or a read of one element, of a view over a `Scan`
  lists the scan (0 calls to 5, for 5 elements), and `ChunkBy` under a view that counts
  from the end is walked three times and not two.
- Time: `rest`, `take` or `reverse` over a pure scan of 1,000 elements takes 1.7 s today,
  and the time is quadratic in the length. With one walk it takes 24 to 68 ms.
- Tests: the full suite with one walk for impure sources has one failure from this
  stage, the module test of a comprehension, caused by `callsCallbackOnRead` and avoided
  by keeping both facts. With the pure scans added, only the related test files were
  run, and they pass.

## Is it worth doing

For: the fifteen lists become six facts next to each definition; a forgotten entry
fails a test in place of giving a default answer; one defect found by the comparison
is fixed.

Against: the only wrong value found needs a callback that counts its calls, which few
programs have. The code that is removed is small: the lists, not the logic that reads
them. `boxed-function.ts` and `collection-utils.ts` change often, so the work should
be short.

Recommendation: do stages 0 and 1 together, then decide on stage 2 with its measured
changes.
