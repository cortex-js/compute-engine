# CE-111.4: an asynchronous iterator for lazy collections

Status: spec, revision 4. Revision 3 followed two dual reviews
(`docs/scratch/2026-10-31-ce111-4-async-lazy-iterator_SPEC_REVIEW.md` and
`docs/scratch/2026-10-31-ce111-4-async-lazy-iterator_SPEC_REVIEW_ROUND2.md`). The
trade-offs of section 7 were chosen by the user on 2026-10-31; on 2026-12-08 the
user replaced T3 (a) by T3 (b), and revision 4 brings the spec to the code at
commit `2450df0c5` (rules 3 and 5, rule 9, sections 3, 5, 6, 9 and 10). Decision
of 2026-10-31 (ROADMAP CE-111.4): a lazy collection gives its elements
asynchronously to the asynchronous readers.

## 1. The defect

`AsyncOnly` is declared `(number) -> number` and has only an `evaluateAsync`
handler, which returns `x + 5` (setup in
`test/compute-engine/binding/apply-evaluate-async.test.ts`). The element of a lazy view
is computed by the synchronous iterator of the view: `mapIteratorImpl()`
(`library/collections.ts`) applies the callback with the synchronous `apply()`.
So, under `evaluateAsync()`, the callback never awaits, and every reader that
gets the elements from `each()` reads the synchronous elements.

Measured on the main tree over commit
`ddf9650f0a1fb1aa4e9c4fd1bc82de6ccdc1e8bd` (with the uncommitted work of the
peer sessions) with `await ce.box(…).evaluateAsync(options)`, and measured
again at commit `fa8f72b4b` (2026-12-08): every row gives the same value,
except the three `Filter` rows, which now stay unevaluated instead of giving
or throwing the error. "Proposal" is the value under the rule of section 2 and
the choices of section 7.

`Apply` maps over a list only at a parameter declared `broadcastable<T>`
(`applyLiteralMaps`, `library/core.ts`). So the witness of the lazy `Apply` is
written with a typed parameter, `(y: broadcastable<real>) ↦ AsyncOnly(y)`;
with an untyped `y` the range is bound whole and the application is an
`incompatible-type` error on both routes.

| Input                                                      | Options                 | Today                                        | Proposal                     |
| ---------------------------------------------------------- | ----------------------- | -------------------------------------------- | ---------------------------- |
| `Map(AsyncOnly, [1, 2])`                                   | none                    | the view; prints `[AsyncOnly(1), AsyncOnly(2)]` | `List [6, 7]` (T1)        |
| `Map(y ↦ y + 1, [1, 2])`                                   | none                    | the view; prints `[2, 3]`                    | `List [2, 3]` (T1)           |
| `Take(Apply((y: broadcastable<real>) ↦ AsyncOnly(y), Range(1, 100000)), 2)` | none | the view; prints `[AsyncOnly(1), AsyncOnly(2)]` | `List [6, 7]` (T1) |
| `Map(y ↦ String(AsyncOnly(y)), [1, 2])`                    | `materialization: true` | `["AsyncOnly(1)", "AsyncOnly(2)"]`           | `["6", "7"]`                 |
| `Take(Map(AsyncOnly, Range(1, ∞)), 3)`                     | `materialization: true` | `[6, 7, 8]`                                  | `[6, 7, 8]`, 3 calls         |
| `FlatMap([1, 2], y ↦ [AsyncOnly(y)])`                      | `materialization: true` | `[AsyncOnly(1), AsyncOnly(2)]`, 0 calls      | `[6, 7]`, 2 calls            |
| `Tuple(Map(AsyncOnly, [1, 2]), 3)`                         | none                    | `(Map(AsyncOnly, [1, 2]), 3)`                | `([6, 7], 3)` (T1)           |
| `At(Tabulate(i ↦ Counted(i), 1000), 1000)`                 | none                    | `1005`, 1 call                               | `1005`, 1 call               |
| `Map(AsyncOnly, Range(1, 1000))`                           | `materialization: [2, 2]` | `[6, 7, …, 1004, 1005]`, 4 calls           | the same, 4 calls            |
| `Sum(Map(AsyncOnly, [1, 2, 3]))`                           | none                    | `AsyncOnly(1) + AsyncOnly(2) + AsyncOnly(3)` | `21`                         |
| `Mean(Map(AsyncOnly, [1, 2, 3]))`                          | none                    | unevaluated                                  | `7`                          |
| `Find(Map(AsyncOnly, [1, 2]), y ↦ y > 6)`                  | none                    | `AsyncOnly(2)`                               | `7`                          |
| `Union(Map(AsyncOnly, [1, 2]), [9])`                       | `materialization: true` | `Set(9, AsyncOnly(1), AsyncOnly(2))`         | `Set(9, 6, 7)`               |
| `Filter([1, 2, 3], y ↦ AsyncOnly(y) > 7)`                  | none                    | error "Filter predicate must return…"        | `List [3]` (T1)              |
| `Length(Filter(Range(1, 10), y ↦ AsyncOnly(y) > 10))`      | none                    | throws the same error                        | `5`                          |
| `First(Filter(Range(1, ∞), y ↦ AsyncOnly(y) > 10))`        | none                    | throws the same error                        | `6`                          |
| `At(Map(AsyncOnly, Range(1, 10)), 3)`                      | none                    | `AsyncOnly(3)`                               | `8`, 1 call                  |
| `Length(Map(Counted, Range(1, ∞)))`                        | none                    | `+∞`, 0 calls                                | `+∞`, 0 calls                |
| `Take(Reverse(Map(Counted, Range(1, 100000))), 1)`         | `materialization: true` | `[100005]`, 1 call                           | `[100005]`, 1 call           |
| `Sum(Sum(Map(y ↦ AsyncOnly(y + k), [1, 2])), k, 1, 2)`     | none                    | `2AsyncOnly(3) + AsyncOnly(2) + AsyncOnly(4)` | `32`                        |

`Counted` is an operator with a synchronous `evaluate` handler that counts its
calls. The `String` row shows why the current re-evaluation of the elements in
`materializeAsync()` is not sound: the synchronous walk applies `String` to the
held call `AsyncOnly(1)`, and re-evaluating the string `"AsyncOnly(1)"` keeps
it. A body whose operators await their operands (`If(AsyncOnly(y) > 6, 1, 0)`)
already gives the right value today, because re-evaluation reaches the held
call.

## 2. The rule

On the asynchronous route, every reader that gets the elements of a collection
gets them from one function, `eachAsync(collection, options)`, which returns an
`AsyncWalk`: an `AsyncIterable<Expression>` with the walk-local record of
rule 7. A reader reads one element with `atAsync(collection, index, options)`.

1. **Values.** Each element is the value that the view gives when every
   callback it applies is applied on the asynchronous route (`apply()` with
   `awaitStatements: true` and the `_effects`, `_contextStack`,
   `_precisionWindow` and `signal` of `options`) and awaited. A predicate, a key
   (`ChunkBy`), an accumulator (`Scan`, `Iterate`, `FixedPoint`) and an inner
   collection (`FlatMap`) are awaited before the view decides what to give next.
   When `apply()` returns a value that is not a promise (section 6, "One
   suspended frame"), that value is the element.
2. **Demand.** Elements are computed one at a time, in the order of the
   synchronous walk. For each callback view, the callback is applied to the same
   source positions, in the same order, as on the synchronous route: no more
   calls, no other positions. A view that reads its source by position on the
   synchronous route (`Reverse`, `RotateLeft`, a negative `Take`) reads it with
   `atAsync()` on the asynchronous route.
3. **Shortcut.** `eachAsync()` asks the collection for its asynchronous walk
   (section 5). A collection can give none: then it is read with its
   synchronous `each()` and `at()`, with no `await` per element. A kind-C view
   gives its walk only when its callback can apply an operator that has only
   an `evaluateAsync` handler (`appliesAsyncOnlyOperator()`,
   `async-only-descendants.ts`; an engine that has never declared such an
   operator answers `false` with one field read). Any other kind-C view has
   the same elements on both routes, and its synchronous iterator keeps the
   broadcast-chain lowering, the compiled element function and the element
   memo. A kind-P view gives its walk when a source gives one. A kind-S
   collection gives none. A custom collection decides for itself. So a
   custom view with its own asynchronous handler is never bypassed, and a
   tree with no callback that awaits costs no `await`. The test can miss an
   operator that it cannot see (a function value that a host operator with
   an `evaluate` handler returns, and that applies an asynchronous-only
   operator); such a view is read synchronously, and its elements are the
   held calls that the reader then evaluates, as before this change.
4. **Pacing.** The deadline is the deadline of the evaluation
   (`ce._deadlineFrame` and the time limit of `evaluateAsync()`); no walk adds
   its own. The walk checks `options.signal` and the deadline before each pull
   from a source and after each `await`. When the reader is a synchronous
   generator driven by `runAsync()` (`runWalkAsync()`, `collections.ts`), it
   yields the promise of each `next()` to its driver, which awaits it
   (`runAsync()` already accepts a thenable), and the driver owns the time
   slices: `eachAsync()` does not yield then. Otherwise the outermost
   `eachAsync()` or `atAsync()` yields to the event loop once per slice of
   16 ms. The inner levels of a nested walk never yield on their own.
5. **Context.** Every synchronous step of the walk (a pull from a source, the
   start of an application, the test of a predicate result) runs in the
   activation of the view (`lazy-view-context.ts`: a view keeps the activation
   of the evaluation that made it, and is read in it, as `each()` and `at()`
   do with `eachInLazyViewContext()` and `inLazyViewContext()`), in the
   operation environment that `each()` opens, and with the host capability
   registry, the working precision and the abort signal of the reader's
   evaluation (`ce.withEvaluationContext(options, …)` around the step, by the
   reader's driver). A callback that awaits resumes on the context stack of
   the reader's evaluation with the activation of the view on top
   (`lazyViewContextStack()`), so a parameter of the call that made the view
   is read through the view, also when the view is read after that call
   returned.
6. **End.** When the reader stops early (a short-circuit of `Any`, the end of a
   `Take`, an abort, an error), the walk calls `return()` on every source
   iterator it opened, as the synchronous walk does.
7. **Same outcomes as the synchronous route.** A callback error that is not a
   cancellation reaches the reader as it does on the synchronous route: as an
   error value in the cell, or as the thrown error, whichever the synchronous
   route gives for the same reader. An `iteration-limit-exceeded` that a
   synchronous handler turns into an undecided answer (`Filter.at`, `contains`,
   `count`) gives the same undecided answer.
8. **Incomplete walks.** The count of incomplete walks
   (`incompleteWalkCount()`, `incomplete-walks.ts`) belongs to the process, and
   a reading before an `await` and after it can see the walks of another
   evaluation (header of `incomplete-walks.ts`). So the asynchronous walk does
   not read it across an `await`. Each `AsyncWalk` keeps its own record,
   `missedElements` and `failedWalkError`. It sets them from measurements of
   its synchronous steps only (a pull from a synchronous source, the splice of
   an inner collection), each step measured on its own, as
   `measureWalkFailure()` does (`boxed-function.ts`). A nested walk adds its
   record to the record of the walk that reads it. A reader that the
   synchronous route makes stay unevaluated after an incomplete walk reads
   this record (section 4, items 1, 4, 5 and 6, and T1), not the count. A
   walk also calls `noteIncompleteWalk()` once when it ends with a missed
   element, so that a synchronous reader around it sees it as today.
   Limit: this record covers the pulls of the walk, not the walks that a
   callback makes after its own first `await` (a predicate that walks a
   collection with no known elements after it awaited). Those are still read
   from the shared count, which cannot be read across an `await`. ROADMAP
   CE-111.5 records the same limit for `IndexWhere`; its fix (a count for each
   evaluation context) fixes this case too, and is not part of this change.
9. **No frame across a yield.** No engine-global frame (the activation of a
   view, an evaluation context, an operation environment, a broadcast-cell
   window, `withAmbientDeadline()`, a transient precision, a random seed, the
   measurement of the incomplete-walk count) is open across a `yield` of the
   shared walk (section 7, T3 (b)). The code that drives a walk opens each
   frame around one call of `next()`, `throw()` or `return()`, and the walk
   suspends at each `yield`, so the call returns before the driver awaits.
   A frame is never opened inside the walk around a `yield`.

## 3. Which operators get the asynchronous iterator

The census is every `iterator` handler in `src/compute-engine/library` and
`collection-utils.ts`: 74 handlers at commit `2450df0c5` (72 at commit
`ddf9650f0`). Each operator is in one kind. With T3 (b), the iterator of an
operator becomes one generator, shared by the synchronous iterator and the
asynchronous walk (section 5): the operator does not get a second iterator.

- **Kind C, views that apply a callback per element.** `Map` (and so the lazy
  `Apply` and every lazy broadcast, which are `Map` views:
  `lazyBroadcastMap()`, `collection-utils.ts`), `Filter`, `Scan`,
  `TakeWhile`, `DropWhile`, `FlatMap`, `Tabulate`, `Fill`, `ChunkBy`,
  `Iterate`, `FixedPoint`, the comprehension
  (`comprehensionCollectionHandlers()`, `control-structures.ts`). `Map`,
  `Tabulate` and `Fill` also share their `at` (one application at the
  position), and `Filter` its `contains` (the source membership is read
  synchronously, then the predicate is applied to the target only). Every
  other synchronous facet of a kind-C view that applies the callback at
  chosen positions only is shared the same way; the implementation lists
  them.
- **Kind P, views over one or more sources, with no callback.** `Take`, `Drop`,
  `Rest`, `Most`, `Slice`, `Reverse`, `RotateLeft`, `RotateRight`, `DeleteAt`,
  `Insert`, `ReplaceAt`, `Append`, `Join`, `ListJoin`, `DictionaryFrom`, `Zip`,
  `Cycle`, `Repeat`, `Dedup`, `Differences`, `Partition`, `SlidingWindow`, the
  restricted view of `When` (`restrictionCollectionHandlers()`,
  `control-structures.ts`), `Union`, `Intersection`, `SetMinus`,
  `SymmetricDifference`, `Complement`, `CartesianProduct`, `PowerSet`,
  `Permutations`, `Combinations`. Each shares its iterator, and each that
  reads a source by position shares its `at`. The walk is used only when the
  source tree holds a kind-C view that gives one (rule 3).
- **Kind S, sources.** `List`, `Tuple`, `Set` literals, `Range`, `Interval`,
  `Linspace`, the number sets (`Integers`, `Primes`, `RealNumbers` and the
  others in `library/sets.ts`, `MatrixSpace`, `VectorSpace`), `QuotientRing`,
  `EmptySet`, strings, dictionaries. They keep the synchronous `each()`. A
  symbol whose value is a collection (`defaultCollectionHandlers()`) reads
  that value with `eachAsync()`.

Shared iterator code: `refusingUnindexedSource()`, `windowedCollectionOps()`
(and `stringAwareWindowedCollectionOps()`) and `JOIN_COLLECTION_HANDLERS` each
become one shared generator, so their operators do not each need their own.

Readers of section 4, item 4 that have an `evaluateAsync` handler at commit
`2450df0c5` (in `library/collections.ts`): `All`, `Any`, `ArgMax`, `ArgMin`,
`ChunkBy`, `CountIf`, `Dedup`, `DictionaryFrom`, `Find`, `FlatMap`, `GroupBy`,
`IndexWhere`, `List`, `MaxBy`, `MinBy`, `Ordering`, `Partition`, `Position`,
`Reduce`, `Set`, `Sort`, `TakeWhile`; `Sum` and `Product` in `arithmetic.ts`.
Their walks are generators driven by `runWalkAsync()` (`collections.ts`), which
already await their callbacks (`applyCallback()`, CE-111.3); each reads its
source with `each()`, which becomes a read of the source's walk (section 4).

## 4. Which readers use it

1. **Materialization.** `materializeAsync()` and `materializeLazyResultAsync()`
   (`boxed-function.ts`) take their elements from `eachAsync()` for
   `materialization: true`, and from `eachAsync()` for the head and `atAsync()`
   for the tail for `materialization: n` and `[head, tail]`. An element that
   the walk computed is not evaluated again. A nested lazy element is evaluated
   with the `materialization` option, on the asynchronous route.
2. **The checks before the element loop.** The facets that
   `materializationSteps()` reads first (`viewOverListedSource()`,
   `isEmptyCollection`, `isEnumerableCollection`, `count`) and that run a
   callback (`Filter`, `TakeWhile`, `DropWhile`, `FlatMap`, `ChunkBy`,
   `Iterate`, `FixedPoint` and a kind-P view over one of these) are computed
   from the asynchronous walk. A facet that runs no callback (the count of a
   `Map`, a `Take`, a `Reverse`) is read synchronously. As on the synchronous
   route (`RepeatableWalk`, `walkDecidesEmptiness()`), one walk is shared: the
   emptiness decision, the count to the cap and the element loop read one
   buffered `AsyncWalk`, so each callback is applied once per position. The
   count walk keeps its handling of `iteration-limit-exceeded`.
3. **Eager branches of a listed view.** `FlatMap`'s `evaluate` handler (which
   walks its source with `each()` when `materialization` is set) gets an
   `evaluateAsync` twin built on `eachAsync()`, with the same checks of an
   infinite inner collection and of `maxCollectionSize`. `ChunkBy` already has
   an `evaluateAsync` handler (the CE-111.3 work, commit `07b9f66fa`);
   its `each()` read becomes `eachAsync()`.
   `evaluateStringPreservingCollection()` gets an asynchronous form for a view
   whose tree holds a kind-C view (`Filter` over a string).
4. **Walk readers with an `evaluateAsync` handler.** `Sum`, `Product`
   (`arithmetic.ts`), `Any`, `All`, `MaxBy`, `MinBy`, `ArgMax`, `ArgMin`,
   `Reduce`, `Dedup`, `List`, `Set`, `CountIf`, `Ordering` (`collections.ts`),
   `Loop` over a lazy domain, the readers to which the CE-111.3 work (commit
   `07b9f66fa`) added awaited callbacks (`Find`, `Sort`, `GroupBy`,
   `Partition`, `ChunkBy`, `Position`, `IndexWhere`; `Fold` is rewritten to
   `Reduce` when it is canonicalized), and the eager
   branch of `Apply` (`applyLiteralMapped()` and `zipBroadcast()`,
   `library/core.ts`), which reads its rows with `eachAsync()` when an argument
   tree holds a kind-C view. Each replaces its `each()` read of a collection
   operand with `eachAsync()`. A walk that returns or keeps a source element
   (`Find`, `Sort`, `MaxBy`) then returns the awaited element.
5. **Positional and count readers.** `At`, `First`, `Second`, `Third`, `Last`,
   `Length`, `Count`, `IsEmpty`, `Contains`, `IndexOf`. Each gets an
   `evaluateAsync` handler, used only when the operand tree holds a kind-C view.
   The handler reads the facet synchronously when the facet runs no callback
   (`Length(Map(f, Range(1, ∞)))` is `+∞` with no call of `f`), reads one
   element with `atAsync()` when the view has it, and otherwise walks with
   `eachAsync()` (`Length(Filter(…))`, `First(Filter(…))`).
6. **Readers that read every element and have no asynchronous handler.** A
   named list of operators whose synchronous handler reads every element of a
   collection operand before it answers: `Mean`, `Median`, `Mode`,
   `Variance`, `StandardDeviation`, the other statistics that call
   `collectData()` (`statistics.ts`), `Max`, `Min`, `Tally`, `Total`, `Dot`.
   The implementation completes the list from the code; an operator goes on it
   only when its synchronous handler reads every element or stops at the first
   failed element. On the asynchronous route, before such a handler runs, each
   operand that is a finite lazy collection with an asynchronous iterator
   (rule 3) is materialized with `eachAsync()`, up to `engine.maxCollectionSize`
   elements. The materialization stops after the first element that is an
   error value, as `collectData()` stops at the first failed cell, so no
   later callback runs. A larger or infinite operand stays the view, and the
   handler reads it synchronously, as today: this limit is documented with the
   example `Mean(Map(AsyncOnly, Range(1, 10^6)))`. Not on the list: a user
   function (it receives the view: `g(xs) := First(xs)` applies the callback
   once), a `lazy` operator (it reads its operands itself), and a kind-P view
   or builder with an `evaluate` handler (`Union`, `SetMinus`, `ListJoin`,
   `ListFrom`, `TupleFrom`), which reads its sources through section 3.

## 5. The asynchronous handlers

**The walk protocol (internal).** A collection gives its asynchronous walk
through two internal collection handlers (`types-definitions.ts`, marked
`@internal`; `boxed-expression/element-steps.ts`):

- `walkSteps?: (collection, route) => Iterator<Expression |
  PromiseLike<unknown>, undefined, unknown> | undefined`: each step yields an
  element, or the promise of a callback applied with the options `route`
  (`awaitStatements`, the abort signal, the registry, the context stack and
  the precision window of the reader's evaluation). The driver awaits the
  promise and hands its settled value back with `next(value)`, or throws its
  rejection into the walk with `throw(error)`.
- `atSteps?: (collection, index, route) => Generator<PromiseLike<unknown>,
  Expression | undefined, unknown> | undefined`: the element at a positive
  position, as a computation that yields the promise of each callback.

The operator's iterator is one generator over a route: with no route it
applies its callbacks with no options and never yields a promise, and the
synchronous iterator is that generator driven by `next()`; with a route it is
the walk. A reader reads a source as a step of its own walk with
`yield* pullElement(eachSteps(source, route))` and
`yield* atSteps(source, index, route)` (`boxed-function.ts`), which fall back
to `each()` and `at()` when the source gives no walk. A reader driven by
`runAsync()` (`runWalkAsync()`) yields each promise to its driver, which
already awaits a thenable (rule 4); the materialization driver
(`runMaterializationAsync()`) awaits it the same way. `BoxedFunction` opens
the frames of rule 5 around each step (`_eachSteps()`, `_atSteps()`).

**The public handlers (T2 (a)).** `asyncIterator`, `atAsync` and
`containsAsync` stay the public, optional handlers of a host collection, with
the types of revision 3 below. They are added in the stage of the custom
collections (section 9): `eachAsync()` adapts an `asyncIterator` to the walk
protocol by yielding the promise of each `next()`. A host collection does not
get `walkSteps` or `atSteps` (`withHostCollectionHandlers()` copies only the
names it lists).

- `asyncIterator?: (collection: Expression, options: EvaluateHandlerOptions) =>
  AsyncIterator<Expression, undefined> | undefined` in
  `BaseCollectionHandlers`. `undefined` means "read me synchronously" (rule 3).
- `containsAsync?: (collection: Expression, target: Expression, options:
  EvaluateHandlerOptions) => Promise<boolean | undefined>` in
  `BaseCollectionHandlers`.
- `atAsync?: (collection: Expression, index: number | string, options:
  EvaluateHandlerOptions) => Promise<Expression | undefined>` in the indexed
  collection handlers.

A collection with no walk is read with its synchronous `each()` on the
asynchronous route, as today; a collection with no `atSteps`/`atAsync` or
`containsAsync` is read with `eachAsync()` up to the index or the match. A
host collection is searched with that walk only when it is known to be finite
and the host gave no synchronous facet that the handler of the search reads
(`contains` for `Contains`, `indexOf` for `IndexOf`, `indexWhere` for both);
otherwise the handler searches it synchronously, as `evaluate()` does. An
`atAsync` requires an `at`, as an `indexWhere` does.

A host collection handler is wrapped so that the memos do not keep a result
that depends on host code that does not state its purity
(`withHostCollectionHandlers()`, `COLLECTION_HANDLER_NAMES`,
`shared-evaluation-memo.ts`; rule in `host-handler-changes.ts`). The three
public handlers are added to that list. Their wrapper counts the call from its
start to the end of the promise that it returns (and, for an iterator, of each
`next()`, `return()` and `throw()`), as the host `evaluateAsync` call is
counted with `Promise.resolve(answer).finally(…)` in `boxed-function.ts`. Their
documentation in `types-definitions.ts` states rules 1, 2 and 5 as the contract
of a handler. `eachAsync()` and `atAsync()` are internal functions; a user
reads a collection on the asynchronous route through `evaluateAsync()`.

## 6. Hard cases

- **Nested lazy views.** `Map(AsyncOnly, Filter(Range(1, 10), p))`: the outer
  `Map` pulls each element of the `Filter` through `eachAsync()`, so the
  predicate is awaited before the outer callback runs. The Map lowering
  (`lowerMapSpine()`, `map-lowering.ts`) and the compiled element function
  (`mapAutoCompileRunner()`) are not used on the asynchronous route. A
  synchronous run cannot be checked afterwards: `String(AsyncOnly(1))` gives a
  string with no held call left. A test before the run is not sound either:
  the compiler reads custom `compile` handlers of operators that have no
  `evaluate` handler (`compiler-core.ts`). This applies to a view that gives
  its walk; rule 3 gives none for a view whose callback cannot apply an
  asynchronous-only operator, so a numeric `Map` under `evaluateAsync()` keeps
  the compiled route.
- **`Take` of an infinite source.** `Take(Map(AsyncOnly, Range(1, ∞)), 3)`
  pulls three elements of the `Map`, calls `return()` on it, and never computes
  a fourth element (rule 2). `TakeWhile` stops at the first awaited `False`.
  `First(Filter(Range(1, ∞), y ↦ y < 0))` stays unevaluated, as today, when the
  walk reaches `iterationLimit` (rule 7); a cancellation or the deadline throws.
- **Abort.** An abort between two elements is seen before the next pull (rule
  4). A callback that is suspended in the engine (`evaluateStatementsAsync()`)
  checks the signal itself and throws a `CancellationError`. A host
  `evaluateAsync` handler that awaits its own promise is not interrupted:
  cancellation is cooperative (`docs/TIMEOUT-MODEL.md` §6.4). The walk checks
  the signal when that promise settles and throws before it gives the element.
  In every case the walk calls `return()` on its sources and commits no
  partial element memo. The error is the `CancellationError` that
  `evaluateAsync()` throws today for an aborted walk.
- **The evaluation context across an `await`.** The callback of
  `Sum(Sum(Map(y ↦ AsyncOnly(y + k), [1, 2])), k, 1, 2)` reads the index `k`
  of the outer `Sum`. Each step after an `await` must see the scope that binds
  `k` (rule 5). The `withEvaluationEffects()` wrapper (`effects-registry.ts`)
  does this for a synchronous generator driven by `runAsync()`; the
  asynchronous iterator calls `withEvaluationContext()` around each of its
  synchronous steps.
- **The element memo (T4 (a), reconsidered for T3 (b)).** With one shared
  generator, the asynchronous walk still needs its own memo, for the reason
  of revision 3: its elements can differ from those of the synchronous walk,
  so the synchronous memo cannot serve it. Rule 3 makes the case narrow: the
  walk runs only for a view whose callback can apply an asynchronous-only
  operator, and the memo matters only for such a view that also draws
  (`Map(u ↦ Random() + AsyncPure(u), [1, 2])`). Until its stage (section 9),
  the asynchronous walk neither reads nor fills a memo, so two complete
  asynchronous walks of such a view draw twice; a view with no
  asynchronous-only operator keeps the synchronous memo on both routes. The
  design below is unchanged.
  A kind-C view keeps the elements of a complete
  synchronous walk (`elementMemo`, `collection-element-memo.ts`), and
  `docs/RANDOMNESS-MODEL.md` ("One instance, one draw set") makes two complete
  walks of one impure view give the same draws. The asynchronous walk keeps a
  second memo on the same instance, with the same size cap. A complete
  asynchronous walk serves the next asynchronous walk from it. The two memos
  are never read across: an element of the asynchronous walk (`6`) can differ
  from the synchronous one (`AsyncOnly(1)`).
  *Dependencies across an `await`.* The synchronous memo records the reads of
  mutable objects around each pull (`recordingStream()`,
  `collection-element-memo.ts`) and treats a change made inside a pull as the
  walk's own. Neither works across an `await`: a collector open across a
  suspension collects the reads of another evaluation, and a write by another
  evaluation during the `await` looks like the walk's own. So the asynchronous
  memo opens the collectors and the store guard (`beginStoreGuard()`) around
  each synchronous step only, never across an `await`, and samples, before
  and after each `await`, the version axes, the world epoch, `objectReadCount()`
  and the count of uncached host calls (`host-handler-changes.ts`). A walk in
  which any of these moved across an `await` is not committed: the walk cannot
  tell its own changes from those of another evaluation. The asynchronous
  lazy-value memo uses the same kind of rule (`objectReadCount()` sampled
  around the computation, `boxed-function.ts`). The rules that make a host
  operator with no stated purity prevent a store (`host-handler-changes.ts`)
  apply as on the synchronous route.
  *Consequence for an impure view.* The rule "two readers of the same list — a
  plot and a mean — see the same numbers" (`docs/RANDOMNESS-MODEL.md`) holds
  on each route, not across the routes: `Map(u ↦ Random(), Range(1, 1000))`
  read by a plot with `each()` and by `Mean` under `evaluateAsync()` draws
  twice and gives two different sets of numbers. So does the `toString()` of a
  view of more than 100 elements that `evaluateAsync()` returns, against the
  asynchronous reader that read it. The randomness model gets this rule and
  this example, and a test pins it, so that a later change is a decision.
- **One suspended frame per function literal.** An application with awaited
  statements waits when another application of the same literal is suspended
  (`blockingAsyncApplication()`). It is synchronous when an argument has a free
  symbol, or in the cases of ROADMAP CE-111.2 (a recursive body). Rule 1 then
  takes the synchronous value as the element; these cases keep the defect and
  are listed in CE-111.2. Rule 2 computes elements one at a time, so two
  elements of one view never overlap; in `Map(g, Map(g, xs))` the inner element
  is complete before the outer application starts. Two concurrent
  `evaluateAsync()` calls that walk one view have their own iterators; their
  applications of one literal are serialized by the same blocking rule.

## 7. Trade-offs chosen by the user (2026-10-31)

- **T1 (b).** On the asynchronous route, the final result of `evaluateAsync()`
  with `materialization` not given, when it is a lazy view with an
  asynchronous iterator (rule 3) and a count bound (below) of at most
  `MAX_SIZE_EAGER_COLLECTION` (100, `collection-utils.ts`), is materialized
  with `eachAsync()`. The result follows the kind rules of
  `materializationSteps()`: a `List`, a `Set` for a set-kind view, a
  `Dictionary` for a dictionary-kind view. The same applies to a view that is
  an element of a container literal result, as `lazyResultSteps()` does for
  the `materialization` option (`Tuple(Map(AsyncOnly, [1, 2]), 3)` gives
  `([6, 7], 3)`). This applies to the final result only, not to an operand:
  the operand of `Take(Map(f, Range(1, 100)), 1)` is not materialized, and `f`
  is applied once.
  The *count bound* is an internal function, `countBound()`: the `count` when
  it is known; for `Filter`, `TakeWhile`, `DropWhile`, `Dedup` and `ChunkBy`,
  the bound of the source; for `Take(·, n)`, the smaller of `n` and the bound
  of the source; for the other kind-P views that do not add elements, the
  bound of the source; otherwise (`FlatMap`, `Iterate`, `FixedPoint`, a custom
  view) none, and the view stays a view. `materialization: false` keeps
  the view. A view with more elements, or an unknown or infinite count, stays
  the view: a synchronous read of it later (`toString()`, `.json`) cannot
  await, and shows the synchronous elements. This also changes the
  asynchronous result of a view with no asynchronous callback (`Map(y ↦ y + 1,
  [1, 2])` becomes `List [2, 3]`). The number of changed tests and snapshots is
  measured during the implementation and reported.
- **T2 (a).** `asyncIterator`, `atAsync` and `containsAsync` are public,
  optional handlers (section 5). The user chose (a) for `asyncIterator`; the
  other two were added after that choice, by the review, and follow it.
- **T3 (b)** (user decision 2026-12-08, replaces (a)). Each iterator is one
  generator, shared by a synchronous driver and an asynchronous driver
  (section 5), as `runWalk()`/`runWalkAsync()` and `reduceEvaluate` already
  do; (a), an asynchronous twin of each iterator, was dropped because since
  revision 3 the iterators had grown many rules (the broadcast-chain
  lowering, walk-invariant values, broadcast origins, absence markers,
  activations) that a twin would have to repeat and keep in step. The
  synchronous cost of the shared generator is measured at each stage
  (section 9).
- **T4 (a).** The asynchronous walk keeps its own element memo (section 6;
  kept under T3 (b), last stage).
- **T5, the recommendation.** The positional and count readers as in section 4,
  item 5.

## 8. Not in this change

- **A held call of an operator with only an `evaluateAsync` handler as an
  undecided predicate on the synchronous route.** `Length(Filter(Range(1, 10),
  y ↦ AsyncOnly(y) > 10))` throws on `evaluate()`, because `AsyncOnly(1) > 10`
  has no unknown symbol and is read as a malformed predicate
  (`predicateResultError()`, `collections.ts`). This change does not touch the
  synchronous route. The question is reported to the user.
- **Elements computed in parallel** (`Promise.all` over a window). Rule 2 keeps
  the order of effects and the one-frame rule of CE-111.2.
- **A compiled `Map` on the asynchronous route** (section 6, first case).

## 9. Order of work

The CE-111.3 work (the awaited callbacks of the eager walk readers) is
committed in `07b9f66fa4253abc92e8ab941a04a9edd0970800`. Each stage is a change
of its own, with its tests, and the synchronous results of its operators do
not change.

1. **`Map` only, with a measurement gate.** The walk protocol (section 5,
   internal handlers, `eachSteps()`, `atSteps()`, `pullElement()`), the
   `Map` iterator and its `at` as shared generators, and the reader that
   materializes a result with the `materialization` option
   (`materializeAsync()` and `materializeLazyResultAsync()`, section 4, item
   1, the head from the walk and the tail from `atSteps`). Gate: the
   synchronous cost of a lazy `Map` read (`Sum(Map(x ↦ x^2 + 1, Range(1,
   10^5)))`, a drain of `each()`, a prefix of an infinite `Map`, repeated
   `at()`, a lowered broadcast spine), base commit against the change, several
   runs; the user decides whether the later stages go on, or need a direct
   synchronous call path. Measured for stage 1 at base
   `2450df0c50b837cfe914b1dd790412c078595cd9` against the change, same
   machine, six alternating process pairs of nine repetitions (median of the
   per-process medians): `Sum(Map(x ↦ x^2+1, Range(1, 10^5)))` 31.0 against
   31.1 ms (+0.3%); a drain of `each()` of that `Map` 70.1 against 70.5 ms
   (+0.5%); a drain of `Take(Map(…, Range(1, ∞)), 1000)` 21.0 against 21.4 ms
   (+2.0%); 2,000 `at(k)` reads on new views 729.9 against 730.5 ms (+0.1%);
   the lowered spine `Range(1, 10^5)^2 + 1`, ten pairs of fifteen
   repetitions, 121.6 against 118.7 ms (−2.4%; a first run of six pairs gave
   +4.5%, within its spread). No direct synchronous call path is needed on
   these numbers.
2. **`Filter`, `Tabulate` (and so every lazy `Apply`), T1, the checks before
   the element loop.** The shared generators of `Filter` (with `contains`)
   and `Tabulate` (with `at`); T1 for the final result (section 7); the
   facets of section 4, item 2 over the walk (one buffered walk, as
   `RepeatableWalk`). Open from stage 1: the result of a user-function call
   under `evaluateAsync({ materialization: true })`
   (`g(10)` with `g := k ↦ Map(y ↦ AsyncOnly(y + k), [1, 2])` gives
   `[AsyncOnly(11), AsyncOnly(12)]`, as before stage 1, while the view that
   `g(10)` returns, read later, gives `[16, 17]`). As implemented:
   `filterCells`, `filterContainsSteps`, `tabulateCells` and
   `tabulateAtSteps` (`library/collections.ts`) give the synchronous
   iterator, `contains` and `at` (route `undefined`) and the walk;
   `BufferedSteps` (`boxed-function.ts`) is the one buffered walk of the
   checks and the element loop, and the facets are read from it only when a
   view in the tree applies such a callback to answer them
   (`facetsApplyAsyncOnlyOperator()`); the emptiness is decided by a pull
   of the first element, also for an infinite view, as the `isEmpty` facet
   of `Filter` does; the count is walked only for such a view at the top
   (`Filter`, …), whose walk applies only the callback that decides it, and
   then the tail is read from the buffer; a `Map` over such a view is read
   only in full (`materialization: true` on a finite view), and with a head
   or a tail asked it stays a view, as its walk would apply its callback at
   positions that the synchronous route does not read (rule 2). T1 is
   `materializeFinalResultAsync()`,
   run by the `evaluateAsync()` call that starts the evaluation
   (`BoxedFunction.evaluateAsync()`, and `BoxedSymbol.evaluateAsync()` for
   the value of a symbol); it applies to a view whose tree holds a view of
   kind C (`readsCallbackView()`) and applies no asynchronous-only operator,
   as the table of section 1 and T1 say, or that gives an asynchronous walk
   (rule 3; a `Map`, `Filter` or `Tabulate` in this stage) as does each
   lazy operand on the path to such an operator (`awaitsAsyncOnlyOperators()`,
   decided from the tests of the `walkSteps` handlers, without calling
   them), and not to a view whose value is a string (stage 5 form of
   `evaluateStringPreservingCollection()`). Any other view that applies an
   asynchronous-only operator stays a view until stage 4 (stage 4 lists the
   following three):
   `Take(Map(y ↦ String(AsyncOnly(y)), Range(1, 100)), 2)`, a view over it
   (`Map(s ↦ s, Take(…))`, whose walk reads the `Take` with its synchronous
   iterator), the row of `Take(Apply(…))` in the table of section 1, and the
   `ListJoin` of a spread. T1 changed 4 tests in 3 files
   (a `Map` in a list literal, read with `evaluateAsync()`, is now listed
   with its elements awaited) and no snapshot, over the 565 test files that
   name `Filter`, `Tabulate`, `Map` or `evaluateAsync`. The function call:
   `applyFunctionLiteralAsync()` materializes the result as asked (the
   statements of the body run with no `materialization` option). Measured
   for stage 2 at base `79c95c84dcb3d510514c9bd507bfd7afd243b7b0` against
   the change, same machine, six alternating process pairs of nine
   repetitions (median of the per-process medians): the five cases of stage
   1, +0.9%, +0.5%, +1.6%, −0.1%, +0.2%; a drain of
   `Filter(Range(1, 10^5), x ↦ x mod 2 = 0)` 40.9 against 41.7 ms (+1.9%);
   `Sum(Filter(Range(1, 10^5), x ↦ x^2 mod 3 = 1))` 136.8 against 135.2 ms
   (−1.2%); a drain of `Tabulate(i ↦ i^2 + 1, 10^4)` 109.3 against 108.0 ms
   (−1.1%); 2,000 `at(k)` reads on new `Tabulate` views 112.8 against
   112.4 ms (−0.4%).
3. **The other kind-C views**, one kind at a time (`Scan`, `TakeWhile`,
   `DropWhile`, `FlatMap` with its eager branch, `Fill`, `ChunkBy`,
   `Iterate`, `FixedPoint`, the comprehension). As implemented:
   `scanCells` and `scanAtSteps`, `takeWhileCells`, `dropWhileCells`,
   `flatMapCells`, `chunkByCells`, `iterateCells` and `iterateAtSteps`
   (`library/collections.ts`) give the synchronous iterator and `at`
   (route `undefined`) and the walk; `scanStep` and `iterateStep` apply
   the callback with `applyCallback()`. `TakeWhile`, `DropWhile` and
   `ChunkBy` keep their synchronous `at` (it reads the iterator), and get
   no `atSteps`, so a `Map` over one of them read with a head and a tail
   stays a view, as over a `Filter` (an asynchronous read by position of
   these views is part of stage 5). Each `walkSteps` handler is gated by
   `appliesAsyncOnlyOperator()`, as in stage 2, and `givesAsyncWalk()`
   (`boxed-function.ts`) mirrors the gates: `Scan`, `TakeWhile`,
   `DropWhile` and `ChunkBy` (the callback views with `ViewFacts.refusesUnindexedSource`) give a walk for a
   source with positions only, as `refusingUnindexedSource()` now also
   refuses their `walkSteps` and `atSteps`; `FlatMap` and `Iterate` always.
   The walk of `FlatMap` reads the source and each inner result with
   `eachSteps()`; an inner result that applies such an operator and has no
   walk that awaits it (`awaitsAsyncOnlyOperators()`) ends the walk with
   `noteIncompleteWalk()`, so its reader keeps the view. The `evaluateAsync`
   form of the listing of `FlatMap` (`flatMapListingWalk()`) reads the same
   walks, and declines only for a source or an inner result whose
   operators are not awaited; the incomplete-walk count is read around each
   synchronous step of a pull (rule 8). The count facet of `FlatMap` does
   not walk, so `materializationLoop()` walks the count only for the other
   views of `facetsApplyCallback()` (rule 2: `FlatMap(Range(1, 3), slowF)`
   with a head of one element applies `slowF` for 1 and 2, the second to
   know that the view goes on, as the synchronous route does). The
   `ChunkBy` walk limits a run to `maxCollectionSize` elements for a source
   whose count would apply such a callback (a `Filter`), whose count it
   does not read. Not converted: `Fill` is an eager constant tensor and
   `FixedPoint` gives a scalar, so neither is a view; the eager branch of
   `ChunkBy` (at most 100 elements, `chunkByWalk()`) reads its source with
   `each()`, a stage 5 reader; the comprehension, whose stream installs the
   index values in the scope of the comprehension
   (`ComprehensionIndexFrame.install()`) and pushes an evaluation context
   around each step: an awaited body would need both across the `await`,
   against rule 9. It needs a design that gives the index values to the
   body without the scope. Stage 3 changed 12 tests in 4 files, each a
   pinned limitation that the walk of `FlatMap` removes (a `FlatMap` whose
   inner result is a `Map`, a `Filter` or a `Tabulate` that applies an
   asynchronous-only operator is now listed under `evaluateAsync()`, and
   the head of one element of `FlatMap(Range(1, 3), slowF)` applies `slowF`
   twice), and no snapshot. Measured for stage 3 at base
   `fbb7690cc1009f31d6fca4956bfb143804ea26a4` against the change, same
   machine, six alternating process pairs of nine repetitions (median of
   the per-process medians, `iterationLimit` raised to 10^6): a drain of
   `Map(x ↦ x^2 + 1, Range(1, 10^5))` (control) 70.1 against 70.3 ms
   (+0.2%); a drain of `Scan(Range(1, 10^4), (a, b) ↦ a + b)` 118.1
   against 127.0 ms (+7.5%); 50 `at(5k)` reads on new `Scan` views 76.2
   against 76.0 ms (−0.2%); a drain of `TakeWhile(Range(1, 10^5), x ↦ x <
   5·10^4)` 400.2 against 407.0 ms (+1.7%); the same `DropWhile` 385.4
   against 418.9 ms (+8.7%); a drain of `FlatMap(Range(1, 10^4), x ↦ [x, x
   + 1])` 168.6 against 170.2 ms (+1.0%); a drain of `ChunkBy(Range(1,
   10^4), x ↦ ⌊x/10⌋)` 129.3 against 130.7 ms (+1.1%); 10^4 elements of
   `Iterate(x ↦ x + 1, 0)` 73.4 against 73.5 ms (0.0%). A second run of
   the three drains with the largest differences, eight pairs of fifteen
   repetitions: `Scan` 114.3 against 116.7 ms (+2.0%), `TakeWhile` 381.4
   against 396.1 ms (+3.8%), `DropWhile` 384.2 against 391.6 ms (+1.9%).
   The old iterators were objects with a `next()` method; the shared
   generators cost a little more for each element where the work of an
   element is small.
4. **The kind-P views** (section 3), through the shared code first. As
   implemented: `takeCells` and `takeAtSteps`, `dropCells` and
   `dropAtSteps`, `restCells`, `mostCells`, `sliceCells`, `reverseCells`,
   `rotationCells` (`RotateLeft`, `RotateRight`), `joinCells` and
   `joinAtSteps` (`Join`, `ListJoin`), `windowedCells` and
   `windowedAtSteps` (`Partition`, `SlidingWindow`), `differencesCells`,
   `cycleCells` and `zipCells`, each with its `…AtSteps`
   (`library/collections.ts`), give the synchronous iterator and `at`
   (route `undefined`) and the walk. `windowedCollectionOps()`
   (`collection-utils.ts`) keeps the facets, and the `at` and `iterator`
   handlers moved to the shared generators. On the synchronous route each
   generator reads its source with `next()` or `at()` directly, not with a
   nested generator, and opens it when it is made, as before; on the
   asynchronous route it opens each source at its first step and closes it
   when it is closed (rule 6). Each `walkSteps` and `atSteps` handler is
   gated by `positionalViewWalks()` (`boxed-function.ts`), and
   `givesAsyncWalk()` mirrors it, with the source-without-positions refusal
   of `refusingUnindexedSource()` (for every source of `Zip`; not for
   `Join`, `ListJoin`, `SlidingWindow` and `Cycle`, which do not refuse such
   a source) and the drawn-source refusal of `_eachSteps`
   (`mayReadDrawnSource()`, a structural form of `viewOverDrawnSource()`
   that does not evaluate). `positionalViewWalks()` gives a walk when the
   view applies an asynchronous-only operator, except: a `Join` that gives
   a set or a dictionary (it deduplicates or merges, from its synchronous
   iterator); a `Partition` or a `SlidingWindow` whose size or step is not
   a positive integer literal (a predicate); a source whose count is a
   `bigint` or that is listed first (`viewCanListSource()`); and a source
   whose facets apply such an operator (`facetsApplyAsyncOnlyOperator()`, a
   `Filter`, …), except for a `Take` or a `Drop` of a literal count and for
   a `Join`, which read that source in order with its walk and do not read
   its count. For these three, `atSteps` is not given, so `atSteps()` reads
   the element by walking to it. `atSteps()` now does this for every view
   that gives a walk and no read by position on the route
   (`walkedAtSteps()`), where it read `expr.at()`, which applied the
   callback synchronously. Fewer callbacks than the synchronous route: the
   synchronous `Take` of a `Filter` reads the count of the `Filter`, which
   applies the predicate to every element, and the walk does not; rule 2
   allows this (no position that the synchronous route does not read).
   `awaitsAsyncOnlyOperators()` now refuses a symbol operand whose value is
   a view that applies such an operator: its walk reads the value with
   `each()`, so `Map(s ↦ s, v)` with `v := Map(y ↦ String(AsyncOnly(y)),
   [1, 2, 3])` listed held strings before this stage, and stays a view now.
   Not converted: `Insert`, `Append`, `DeleteAt`, `ReplaceAt`, `Repeat`
   (its elements are its operand), `Dedup`, `DictionaryFrom`, the
   restriction view of `When`, the set operations, `CartesianProduct`,
   `PowerSet`, `Permutations`, `Combinations`, and a `Map` that gives a
   set; the eager listing of a `Partition` and a `SlidingWindow` of at most
   100 elements by their `evaluate` handlers, with `each()` (a stage 5
   reader). Stage 4 changed 7 tests in 3 files (4 pinned limitations that
   now give a list: a `Take` of a lazy `Apply`, a `Take` inner result of
   `FlatMap`, the `ListJoin` of a spread and the `Take(Iterate(…))` inner
   result of a `FlatMap`; and 3 tests whose expression was a `Take` of
   such a view and now is a `Reverse` of a `Filter`, to keep the case of a
   view with no asynchronous walk), and no snapshot.

   Measured for stage 4 at base
   `c087ec14e8501f44651ac069f3061a8b91b483e0` against the change, same
   machine, five alternating process pairs of nine repetitions (median of
   the per-process medians, `iterationLimit` raised to 10^6): a drain of
   `Take(Range(1, 10^5), 5·10^4)` 18.75 against 19.17 ms (+2.3%); the same
   `Take` of `Map(x ↦ x + 1, Range(1, 10^5))` 170.1 against 171.6 ms
   (+0.8%); a drain of `Reverse(Range(1, 10^5))` 60.7 against 60.8 ms
   (+0.2%); a drain of `Join(Range(1, 5·10^4), Range(1, 5·10^4))` 14.91
   against 14.94 ms (+0.2%); a drain of `Partition(Range(1, 10^5), 2)` 49.5
   against 50.5 ms (+2.0%); 3,000 `at(37k)` reads on a `Take`, a `Reverse`
   and a `Join` of `Range(1, 10^5)` 3.84 against 4.05 ms (+5.4%, about
   70 ns a read: the shared `at` runs a generator under `runUnyielding()`
   where the old `at` was a direct call); the eight cases of stages 1 to 3
   between −1.5% and +1.2%. A first run, with the windows and `Cycle`
   reading the source through a nested generator for each element on the
   synchronous route, gave +7.9% for the `Partition` drain and +6.9% for
   the `at` reads; the synchronous route now reads the source directly.
5. **The walk, positional and other readers** (section 4, items 4 to 6),
   and the public handlers of T2 for host collections (section 5). As
   implemented (part): a step of `_computeValueAsyncUnabsorbed()` after
   the operands are evaluated (`boxed-function.ts`) reads the operand of a
   library reader whose first operand is a lazy view, or a symbol whose
   value is one (`lazyCollectionValue()`, `BoxedSymbol._lazyCollectionValue()`),
   that applies an operator that has only an `evaluateAsync` handler and
   awaits it. `awaitedViewRead()` answers `First`, `Second`, `Third`,
   `Last`, `At` with one integer index, `Length`, `Count` and `IsEmpty`: an
   element at a positive position with `atSteps()`; a position from the
   end with the count when the count applies no such operator, otherwise
   from the walk; a count or an emptiness that applies such an operator
   from one buffered walk (`BufferedSteps.countUpTo()`,
   `decidesEmptiness`), only for a view whose walk applies no callback that
   the facet does not apply (`walkReadsFacetPositions()`: the
   views of `facetsApplyCallback()` except `Iterate`, and a `Take`
   or a `Drop` of a literal over one). A position outside a count that
   applies no such operator is left to the handler (`NaN`). `Contains` and
   `IndexOf` of such a view stay unevaluated (`SEARCH_READERS`): the
   `contains` facet of a `Filter` applies its predicate to the searched
   value, which no walk reproduces, and before this stage they gave `False`
   and `0`. `listedReaderOperands()` lists the operand of the readers that
   read every element (`ALL_ELEMENT_READERS`: the statistics of
   `collectData()`, which stop after the first failed or non-numeric datum
   (`statisticStopsAt()`; `Mean`, which accepts points, reads on after a
   value that may be a point, `meanStopsAt()`, so when its value is an error,
   as for a list of points and numbers, it can make more calls than rule 2
   gives), `Max`, `Min`, `Supremum` and `Infimum`, which stop at a
   dictionary or `Nothing` (`extremumStopsAt()`, as
   `processMinMaxItem()` does), and `Sum`, `Product`, `Tally`, `Norm`,
   `GCD`, `LCM`, `Unique`, `ListFrom`, which read every element; the last
   two for an indexed view only), up to
   `maxCollectionSize` by `countBound()`, and the eager branch of
   `Partition` and `SlidingWindow` (sizes that are positive integer
   literals, a count of at most `MAX_SIZE_EAGER_COLLECTION` that applies
   no such operator). `Total` is not on the list: on the synchronous route
   it reads no element of such a view and stays unevaluated; `Dot` takes
   two collections and is read synchronously. The readers with
   a callback walk (`Any`, `All`, `Find`, `CountIf`, `IndexWhere`,
   `Reduce`, the source of `Sort` and `Ordering`, `MaxBy`, `MinBy`,
   `ArgMax`, `ArgMin`, `GroupBy`, `Position`, the eager `ChunkBy`, the
   predicate form of `Partition`; `library/collections.ts`) read their
   collection with `ReaderWalk` (`eachSteps()` on the route, `each()` with
   no route, with the measurement of `MeasuredWalk`) or `eagerReaderWalk()`,
   which skips the count on the asynchronous route when the count applies
   such an operator; `chunkByWalk` and the eager branch of `Partition(n)`
   decline on that route for such a source. `eachSteps()` and `atSteps()`
   follow a symbol to its lazy value, and `awaitsAsyncOnlyOperators()`
   accepts a symbol operand whose value awaits (CE-2622; stage 4 refused
   it). `evaluateStringPreservingCollectionAsync()` joins the characters of
   a finite view whose value is a string and whose string operands read a
   string value, from one buffered walk, and keeps the view when the walk
   gives an element that is not a character or a string, misses elements,
   or reaches `iterationLimit`.

   Deviations from section 4: a reader of `ALL_ELEMENT_READERS` and the
   window readers receive the list of the awaited elements, so every
   callback of the view runs before the reader starts (the set of positions
   is the one the synchronous route reads; the order of the callbacks and
   the reader's own work changes). A positional read whose walk ends before
   the position calls the handler with an empty `List` in place of the
   view, so the default of `First` and `Last` or the absence marker of the
   type of the application comes from the handler. Without a default this
   is done only when the element type of the view and the type of the
   application are both numbers (`markersAreNaN()`): the synchronous
   handler reads the marker from the element type of the view, or from its
   elements when that type does not decide it, while the handler over the
   empty `List` reads it from the type of the application, which follows
   the operand as written (a local declared `any` gives `Missing`). In the
   other cases, and for a position read with `atSteps()` from a
   view whose walk applies other callbacks than its count
   (`Map(f, Filter(…))`), the read stays unevaluated. The source of `Sort`
   and `Ordering` whose count applies such an operator is walked up to
   `maxCollectionSize`; a longer source stays unevaluated (`sortSource()`).
   Step 3d and the string join read the view in the context of the
   evaluation, so that a view held in a parameter or a local of a `Block`
   is found after an `await`.

   Not done in this part of the stage: the public handlers `asyncIterator`,
   `atAsync` and `containsAsync` for host collections (section 5, done in
   the second part below); the head and the
   tail of a view over a `Filter`-like source; `Contains` and `IndexOf`
   read from the walk; `Dedup`, `StringJoin`, `Dot` and `IsSame` of such a
   view (read synchronously); the count and the emptiness of a view over a
   `Filter`-like view other than a `Take` or a `Drop`
   (`Length(Map(Negate, Filter(…)))` stays unevaluated); and a `Partition`
   or a `SlidingWindow` of at most 100 elements over a `Filter`-like view
   (stays unevaluated). Stage 5 changed 2 tests in 1 file (the CE-2622
   witness, which pinned a view and now gives the list, and a `Filter`
   over a string, which pinned a view and now gives the string), and no
   snapshot.

   Measured for stage 5 at base
   `def866b842a8bea020ee1626417e3a1cec721ebc` against the change, same
   machine, five alternating process pairs of nine repetitions (median of
   the per-process medians, `iterationLimit` raised to 10^6), each on the
   synchronous route with `evaluate()`: `Sum(Map(x ↦ x + 1, Range(1,
   10^4)))` 4.59 against 4.59 ms (0%); 1,000 `At(Map(x ↦ x + 1, Range(1,
   10^5)), 37k)` 375.0 against 371.8 ms (−0.9%); 1,000 `First` of such a
   `Map` 330.8 against 335.3 ms (+1.4%); `Any` over `Map(x ↦ x + 1,
   Range(1, 10^4))` 9.50 against 9.08 ms (−4.4%); `Reduce` with `Add` over
   that `Map` 42.4 against 40.8 ms (−3.8%); `Sort(Map(x ↦ −x, Range(1,
   2000)))` 2.64 against 2.61 ms (−1.3%); `GroupBy(Range(1, 10^4), x ↦ x
   mod 7)` 94.9 against 97.4 ms (+2.6%).

   As implemented (second part, the public handlers of section 5):
   `asyncIterator` and `containsAsync` in `BaseCollectionHandlers`,
   `atAsync` in `IndexedCollectionHandlers` (`types-definitions.ts`, with
   rules 1, 2 and 5 as the contract of the handler);
   `defaultCollectionHandlers()` copies them (and refuses an `atAsync`
   without an `at`, as an `indexWhere` without one), and
   `withHostCollectionHandlers()` wraps them (`COLLECTION_HANDLER_NAMES`):
   a call of `atAsync` or `containsAsync`, and of `next()`, `return()` or
   `throw()` of the iterator of `asyncIterator`, is counted from its start
   to the end of its promise (an unstated host at both ends, a pure host
   when the persistent evaluation version moved), and the rule is in
   `host-handler-changes.ts`. `BoxedFunction._eachSteps()` reads a host
   collection with no `walkSteps` through `asyncIteratorSteps()`
   (`element-steps.ts`), which yields the promise of each `next()` and
   calls `return()` without awaiting it when the walk is closed before the
   end (rule 6); a `next()` that throws or rejects ends the iterator with no
   `return()`, as `for await` does. `_atSteps()` reads `atAsync`
   (`promisedElementSteps()`); with no `atAsync`, `atSteps()` walks to the
   position (`walkedAtSteps()`), so a view that reads such a collection by
   position (`Reverse`) walks it once per element. The options of the
   handler are the route with `engine` and `effects`
   (`hostHandlerOptions()`). The engine flag `_hasAsyncHostCollection` is
   set when a host declares a collection with one of the three handlers.

   The gates: a host collection has the same elements on both routes, so
   it is not an operator that has only an `evaluateAsync` handler for
   `appliesAsyncOnlyOperator()`, and the synchronous gates do not change.
   `readsAsyncHostCollection()` (`async-only-descendants.ts`) finds such a
   collection in the lazy operands of a view, and `walksAsynchronously()`
   (it or `appliesAsyncOnlyOperator()`) replaces `appliesAsyncOnlyOperator()`
   in the tests of the `walkSteps` and `atSteps` handlers of the views
   (`library/collections.ts`) and in `positionalViewWalks()`.
   `givesAsyncWalk()` answers `true` for a host collection with an
   `asyncIterator` (the handler can still return `undefined`; the walk is
   then `each()`, with the same elements). The readers of step 3d read a
   view through `readsAwaitedElements()`: for a view that applies no
   asynchronous-only operator, it reads a host collection through the walks
   of the views between them (`awaitsHostCollection()`); a host collection
   needs no `isLazy`. A reader of every element whose walk is not given
   (an `asyncIterator` that returns `undefined`) is left to its handler.
   `Contains` and `IndexOf` of a host collection (`hostSearchRead()`):
   `containsAsync` for `Contains` (`undefined` stays unevaluated; `false`
   is left to the handler when an element can be a failed cell), otherwise
   the walk of a finite collection to the match, with the answers of the
   handlers (the first failed cell), when the host gave no `contains` (for
   `Contains`), `indexOf` (for `IndexOf`) or `indexWhere` (for both); with
   one of them, or for a collection not known to be finite, the handler
   searches synchronously. A `next()` that rejects marks the walk ended in
   the rejection handler of the promise that it yields, so no `return()`
   follows whether the driver throws the rejection into the walk or awaits
   it outside and then closes the walk (`runAsync()`). The callback readers (`Any`, `Find`,
   …) read the host walk through `ReaderWalk` with no change.

   Limits: a symbol declared with collection handlers is read with
   `iterator` on both routes (`eachSteps()` reads a symbol through
   `_lazyCollectionValue()`, which is `undefined` for it); `Contains` and
   `IndexOf` of a view over a host collection (`Contains(Take(S(), 3), v)`)
   are read by their handlers, synchronously; the facets of a `Filter` over
   a host collection (its emptiness and its count) are read with `iterator`,
   as for any source, before the walk. This part changed no test and no
   snapshot, and the synchronous read path of a collection did not change
   (the gates differ only when `_hasAsyncHostCollection` is set), so it was
   not measured. Tests:
   `test/compute-engine/concurrency/host-async-collection-handlers.test.ts`.
6. **The element memo** of the asynchronous walk (T4). As implemented:
   `asyncElementMemoCaches`, `validAsyncElementMemo()` and
   `asyncElementMemoRecordingWalk()` (`collection-element-memo.ts`), a
   second `WeakMap` keyed on the instance, with the entry type and the
   validation of the synchronous memo (world version, fact-blind side,
   `memoDepsStillValid()`, `objectDepsValid()`, `memoSuspended()`,
   `cacheOff('element')`), and `ELEMENT_MEMO_CAP`. The one place is
   `BoxedFunction._eachSteps()`: for a view with the `elementMemo` flag, it
   reads the memo before the walk is made, because making the walk makes
   the walks of the sources (`mapCellsAsync()`, `filterCells()`), and the
   walk of a collection of the host calls its `asyncIterator` handler (an
   iterator that a served read would never close, rule 6). A valid entry
   was kept from a walk that the view gave, and its stamps cover what the
   handler tests to give one, so the view gives a walk now. It serves a
   valid complete entry with no `await`, and reads the entry again at the
   first pull, where it hands the object stamps of the entry to the
   collectors of the reader (an outer view opens its collectors only at its
   steps, after it made the walks of its sources); an entry that is no
   longer valid then is replaced by the walk of the view, made at that
   pull. Otherwise it makes the walk and wraps it in the recording walk, in
   the activation of the view, unless the view is infinite by its form, as
   `each()` does. The store guard is begun before the walk is made
   (`elementMemoWalkBaseline()`), as on the synchronous route. Every reader
   that walks a view on the route goes through `_eachSteps()`
   (`eachSteps()`, `BufferedSteps`, `ReaderWalk`, `walkedAtSteps()`, the
   walk of an outer view), so each one serves and fills the memo.
   `BoxedFunction._atSteps()` also serves a position that a valid entry
   covers, read before the read by position is made and again at its first
   step, so `At(v, 1)` after `Sum(v)` reads the same draw; it fills
   nothing (no partial entry). The recording walk opens a collector of
   object reads and a store guard around each synchronous step (from a
   resumption to the next `yield`, of a promise or of an element), and at
   each suspension samples `_semanticVersion`, `_worldVersion`, the
   `_writeVersion` of the value definition of each dependency of the
   instance (an ephemeral write, the index of a `Sum` of another
   evaluation, moves only that), `objectReadCount()` and the counts of the
   store guard (`host` among them), and compares them at the next step;
   the lexical scope must be the same at every step, and no step may run
   in a transient precision window. Any movement, a step whose guard moved
   beyond `ELEMENT_MEMO_ACCEPTED`, more than `ELEMENT_MEMO_CAP` elements,
   an element that holds an object, a dependency that resolves to another
   binding at the end than when the walk was made, or a walk that did not
   end (closed, aborted, thrown) commits nothing. An engine that has made a
   mutable object (`engineHasObjects()`) keeps no asynchronous walk: the
   suspended part of a callback can read a field of an object that the
   dependencies of the view do not reach, or be served by a memo whose
   stamps then go to no collector, and the samples do not always see it
   (with `Who` a pure host function that returns the object `p`,
   `v = Map(u ↦ AsyncPure(u + Who(u).age), [1, 2])` and
   `w = Map(x ↦ x + AsyncPure(x), v)`, the walk of `w` was kept with no
   stamp of `p` and served after a store to `p.age`). The first complete
   walk of an impure instance is kept, as on the synchronous route.

   Deviations: `_anyVersion` is not sampled, because the application of a
   callback that awaits ends while the walk is suspended, and the pop of
   its scope advances it: sampled, no walk with an awaited callback would
   ever be kept. The work that a callback does after its own first
   `await` runs while the walk is suspended, so the memo cannot tell it
   from another evaluation's: such a callback that writes a dependency,
   reads an object field or runs host code that states no purity there
   prevents the store (a sound narrowing; the synchronous route absorbs the
   writes of a pull). The suspension between two elements, where the
   driver can await a time slice, is sampled like the `await` of a
   callback: a reader that writes a dependency or the semantic version
   between two pulls prevents the store, where the synchronous route
   compares the dependency snapshots before and after (`depsUnmoved()`).
   The read by position of an impure view with no kept asynchronous walk
   makes one complete asynchronous walk that the memo keeps
   (`BoxedFunction._impureAtFromCompleteWalk()`), the counterpart of
   `impureElementFromCompleteWalk()`; a refused walk is recorded in
   `refusedAsyncCompleteWalks`, unless a dependency moved during the walk
   (CE-2626). The synchronous route has the gap that the first pull closes
   here: an inner view served when the outer iterator is made gives its
   object stamps to no collector (CE-2624).

   This stage changes no existing test and no snapshot; the synchronous
   route is not touched (`each()`, `at()` and the synchronous memo
   functions are unchanged; `_eachSteps()` and `_atSteps()` run only on
   the asynchronous route), so it was not measured. Tests:
   `test/compute-engine/concurrency/async-element-memo.test.ts`.

## 10. Definition of done

Each stage adds its cases to
`test/compute-engine/concurrency/lazy-collection-evaluate-async.test.ts`
(stage 1 created it). For the whole change:

- That test file with: each
  row of the table of section 1; one test per kind-C and kind-P operator over a
  kind-C source; for `Take` of an infinite `Map`, for `Length(Map(…))` and for
  `Take(Reverse(Map(…)), 1)`, the count of callback calls (3, 0 and 1); an abort
  while an engine callback is suspended, and while a host promise is pending
  (a `CancellationError`, no element after the abort); the `Sum` index case;
  `First(Filter(Range(1, ∞), y ↦ y < 0))` unevaluated; a callback error per
  reader kind, compared with the synchronous route; two complete asynchronous
  walks of `Map(u ↦ Random() + AsyncPure(u), [1, 2])` that give the same
  values, where `AsyncPure` is `AsyncOnly` declared with `pure: true` (a host
  operator with no stated purity prevents the store, tested separately); a
  synchronous and an asynchronous walk of one `Map(u ↦ Random(), Range(1,
  10))` that give different draws (section 6); a concurrent `ce.assign('a', …)`
  while the callback of `Map(u ↦ a + AsyncPure(u), [1, 2])` is suspended, then
  a second asynchronous walk that sees the new `a`; two interleaved
  evaluations, one of which reads an incomplete walk
  (`Sum(Take(FlatMap([1, 2], x ↦ Join([AsyncOnly(x)], v)), 3))` with a `v`
  that has no value stays unevaluated) while the other completes; a count of
  calls for `Filter([1, 2, 3], y ↦ AsyncOnly(y) > 0)` with `materialization:
  true` (3), for `At(Tabulate(…), 1000)` (1) and for `Contains(Filter(Range(1,
  100000), p), 100000)` (1); `Mean` over a view with a failed element in
  position 2 (no call after position 2); a custom collection whose
  synchronous and asynchronous elements differ; a host collection with an
  impure `asyncIterator` (no memo stores); `Filter` over a dictionary (a
  `Dictionary` under T1); `ChunkBy` over a small and a large source; `Filter`
  over a string; `materialization` `true`, `n` and `[2, 2]`; a free-symbol
  argument and a recursive callback (the synchronous value, as documented).
- The synchronous results of the same inputs do not change.
- `docs/COLLECTIONS-MODEL.md` gets a section on the asynchronous route (rules
  1 to 7, the kinds, T1); `docs/RANDOMNESS-MODEL.md` gets the sentence of
  section 6; the CHANGELOG gets an entry; ROADMAP CE-111.4 is closed, and the
  `FlatMap` part of CE-111.1 and the limits of section 6 and section 8 are
  recorded in CE-111.
