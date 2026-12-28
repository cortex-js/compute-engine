# Collections Model

**Status:** normative internal reference for implemented collection behavior.

## One representation

Collection values use ordinary boxed collection heads. Tensors are canonical
`List` expressions with a lazy tensor view; there is no second `BoxedTensor`
value representation. Shape and cell type are derived from the collection and
may be cached, but the view does not change expression identity.

Dimensioned tensor types bridge to their nested-list encoding. Shape
regularity is independent of the cell type, and tensor operations must keep
the inferred cell type a sound upper bound of the literal cells.

A mutable array (`array<T>`, a `BoxedArray`;
`docs/plans/2026-11-25-mutable-arrays-spec.md`) is not a collection: its type
is disjoint from `collection` and `indexed_collection`, it is never broadcast
over, and no collection handler reads it. Four operators read it: `At` (a
cell; with a `Range`, a list of indexes or a list of booleans as the index, a
list of cells built at once), `Length`, `ListFrom` (a list of the cells now,
a copy) and `ArrayFrom` (an array from an array). Every other operator gives
no value for an array: `incompatible-type` where its signature states a
collection or a number, an unevaluated expression otherwise. `ArrayFrom` is
the arm of the `…From` family that makes an array from a finite collection;
`ListFrom(a)` is the way from an array to the collection operators
(`Sum(ListFrom(a))`).

## Broadcasting and pairing

Implicitly lifted operators use strict length agreement. Explicit pairing
constructors (`Zip`, variadic `Map`, and `PointList`) use shortest-input
semantics. Scalars lift and are evaluated once, before the elements of the
lists. When that evaluation writes a variable, a list operand written before the
scalar is evaluated first, so it has the value that it had at its turn: with `x`
holding `[5, 3]`, `Mod(x, (x := [8, 8]; 2))` is `[1, 1]` (`EarlyListValues` in
`boxed-expression/operand-record.ts`). The detailed mismatch policy,
including unknown and infinite lengths, is normative in
`BROADCAST-MODEL.md`.

Result typing follows the value route. If an operator broadcasts over a
collection, its scalar result type is lifted to a collection result exactly
once. Tensor-specialized `Add` and `Multiply` provide their tensor result type
directly and are not wrapped a second time.

Elementwise `If`/`Which` belongs to the strict lifted regime. Conditions and
selected list-valued arms share a length; selection is lazy per element;
unmatched positions preserve shape with the documented absence value.

## Tuple slots and aligned rows

A data tuple has fixed positions. `Nothing` occupies a slot rather than
removing it: `(1, Nothing, 3)` has three coordinates, and its second coordinate
is `Nothing`. Counting or indexing the tuple does not evaluate earlier
coordinates to discover which ones survive. Tuple types retain the same slots,
including `nothing` and possible `nothing` results.

A tuple whose coordinates are all missing is still present:
`(Missing, Missing)` is a pair, not a missing whole value. `Zip` constructs one
such tuple per aligned source position, up to the shortest source length. It
keeps `Nothing` coordinates and all-missing rows, and `ListFrom(Zip(...))`
keeps these rows: `ListFrom(Zip([1, Nothing], [3, 4]))` is
`[(1, 3), (Nothing, 4)]`.

The LaTeX spelling `(x,)` still constructs a singleton tuple; its trailing
comma is syntax. `(x, Nothing)` constructs a pair whose second coordinate is
`Nothing`. An explicit empty `Sequence()` operand still splices out.
`Single`, `Pair` and `Triple` retain `Nothing` slots and validate the resulting
arity. A list, an argument list and `TupleFrom` keep a `Nothing` element too
(user decision of 2026-11-02, `docs/ERROR-MODEL.md`, "One static error, one
dynamic non-value per domain"): `[1, Nothing]` has length 2 and
`TupleFrom([1, Nothing, 3])` is `(1, Nothing, 3)`. The effect/capture rules
for nested views are separate work. The legacy empty-tuple type reduces
to `nothing`; a distinct unit/empty-tuple type remains a design question.

Compilation refuses tuple construction with possible `Nothing` coordinates and
`Zip` sources with possible immediate `Nothing`: the targets cannot
distinguish it from missing data. JavaScript preserves explicitly constructed
all-missing tuples in its existing tuple representation.

## Map types and compilation of omission

In this section, "omission" means a `Nothing` element or callback result.
`Map` calls its callback on every element, `Nothing` included, and keeps a
`Nothing` result: `ListFrom(Map(x ↦ If(x > 1, x, Nothing), [1, 2]))` is
`[Nothing, 2]`. A callback that needs a value gives the `incompatible-type`
error for a `Nothing` element. A source declared `list<any>` can supply
nested collections, missing data and `Nothing`, and its mapped result keeps
those possibilities. A source declared `any` keeps the same possibilities
when its value is a collection.

A callback's output type describes its results. For example, an opaque
callback declared `(integer) -> any` over a list of integers yields
`list<any>`; the input's integer type cannot stand in for an unknown result.
Positional accessors can derive their result from the input's component type:
`Map(First, strings)` produces character data, with a missing arm where an
empty string is possible.

The compiler must prove that omission cannot occur at an unsupported boundary.
It still refuses omission-capable sources such as `list<any>`, even for a
constant callback. A broad callback result type alone need not cause refusal
when the callback body proves that every return path excludes `Nothing`.
Unknown calls, a possible omitted branch, and an early unit return do not
supply that proof. The proof never runs the callback or enumerates its source.
A runtime callback parameter or a mutable local callback can instead declare
its result, for example `h: (real) -> real`. This contract excludes omission;
an unannotated callback cannot borrow the type of a global with the same name.
For a mutable local whose possible functions are visible in the source, all
of their return paths must exclude omission; an annotation cannot hide a
visible omitted return.

Use a real content contract when the compiler needs one: `list<real>` says
that each immediate datum is numeric and cannot be `Nothing`. It allows
numeric aggregation and predicate counting to compile. `collection<any>`
keeps accepting arbitrary elements, so those omission-sensitive operations
remain refused until the target can represent omission distinctly. Narrowing
an annotation is a promise about the data, not an unchecked override.

## Lazy collections

### Evaluation of collection values

A bounded collection whose elements have observable effects is a value
at the point of evaluation. Evaluate its sources once, then compute its
elements once in order in the current activation and effect frame. Finish
one ordinary value operand before evaluating the next. This rule applies
to inline operands, arguments, results, bindings and nested rows, including
numeric and asynchronous evaluation. A new invocation starts fresh.
Reads of an evaluated value never repeat effects.

A broadcast comparison visits both literals and views in operand order.
For example, if the left operand increments a counter three times, the
list on the right reads the updated counter. Descending comparisons
preserve this order too. Canonicalization may reverse a pure comparison.

Drawing, printing, writing outside the callback and calling a function
that can do these things count as observable effects. Preserve the order
of observations even when the consumer only needs a length. Held syntax,
unchosen branches and structural inspection do no such evaluation.
Parallel operations retain their own ordering rules.

A finite source bounds a map or filter. Taking a finite prefix bounds the
result even from an endless source. Unknown and endless sequences stay
demand driven. Never walk a source to discover whether it ends. Pure
collections can stay lazy whenever the result is unchanged. Direct host
iteration of an unevaluated expression remains demand driven.

Automatic capture uses `maxCollectionSize` across nested rows. A known
oversize result fails before element effects. Otherwise stop at overflow
and report `collection-size-limit`. Do not replay effects or publish a
partial value. Explicit conversion, iteration limits, cancellation and the
console display length have independent contracts. Keep collection kind,
keys, errors and missing positions. An unresolved source is distinct from
an empty collection.

When listing a filter, keep the elements whose predicate is true and
retain the warning for undecided predicates. A walk that cannot finish
after starting effects propagates its error or gives `incomplete-collection`.
An unindexed mapping that produces repeated values without keys needs an
ordered list to retain every occurrence. Explicit conversion lifts the
size limit on its immediate operand. Nested sources still finish first.

An eager producer may declare `canEnumerate` when its elements can be walked
without first replacing the expression with a materialized list. Unknown
enumerability stays `undefined`; callers must not collapse it to `false`.

A lazy view of the library (`Map`, `Take`, `Reverse`) states what it is in its
definition: the field `view` of its collection handlers (`ViewFacts`,
`types-definitions.ts`). The facts are: it applies a callback when it is read, its
count needs a walk or follows from the count of its source, it has at most the
elements of its source, it reads its source by position, a read of one of its
positions walks it from its start (`positionWalks`), which operands decide its kind, and it keeps one copy of equal elements when it gives a set. Read a fact with
`viewFacts()` (`collection-utils.ts`); do not make a list of operator names. A view
that states nothing, such as a view of the host, has the default of each fact. A new
view of the library states its facts, `{}` when each has its default
(`view-facts.test.ts`).

A view that reads several elements of its source reads them from **one walk** when
each read by position would walk the source again from its start
(`isReadByOneWalk()`, `collection-utils.ts`). Such a source is a `Filter`,
`TakeWhile`, `DropWhile`, `Dedup` or `ChunkBy` whose callback is not pure, a `Scan`
or an `Iterate`, pure or not, and a view over one of them. The elements of one listing
then come from one walk also when the callback changes a variable, and a view of a
`Scan` takes a time that is linear in its length. How the view reads the source:

- **in order**, from the first element to the last one that it needs, when it reads the
  elements in the order of the source and their positions are known: `Take`, `Drop`,
  `Rest`, and over a `Scan`, whose count needs no walk, also `Slice`, `Most`, `Insert`,
  `DeleteAt`, `ReplaceAt` and a negative bound. `Cycle` keeps the elements of its first
  walk;
- **from a list** of the source, for `Reverse` and the rotations (`outOfOrder`), and for
  each view that needs the count of an impure `Filter`. A `length` or a read of one
  element of such a view can then apply the callback to every element. A source of more
  than `maxCollectionSize` elements is not listed: over a `Scan` the view reads by
  position, and over an impure `Filter`, or a view whose count needs the walk of one, it
  stays unevaluated.

A pure `Filter` stays under its view: the element memo keeps its walk. On the
asynchronous route, a source whose callback applies an operator with only an
`evaluateAsync` handler is still read by position. An eager handler that reads all its source does not read a count that is
itself such a walk (`eagerSourceElements()`, `library/collections.ts`).

A lazy operator holds its operands. When its source is not a collection
value yet, the evaluation of the lazy node evaluates that source once and
applies the operator to the value. Such a source is an eager operator call
(the element read `At(t, 1)`, a `Sort`), a call of a user function, or a
symbol whose value is such a call. With `t` assigned `([3, 1, 2], [4])`,
`Dedup(At(t, 1))` evaluates to `Dedup([3, 1, 2])`, a view that materializes
to `[3, 1, 2]`, and `ArgMax(At(t, 1))` evaluates to `1`. The rule applies to:

- the source slots (the slots typed as a collection) of `Map`, `Filter`,
  `Reduce`, `Scan`, `Any`, `All`, `TakeWhile`, `DropWhile`, `FlatMap`,
  `MaxBy`, `MinBy`, `ArgMax`, `ArgMin`, `Dedup` and `Differences`;
- the first domain of a `Comprehension`. Its index is out of scope in its
  own domain, so a matching name reads the surrounding binding. Evaluate a
  later domain once per visit from the preceding clauses. Inspect its bound
  without running its effects. A possibly infinite domain stays demand driven;
- a collection-typed operand at a numeric parameter of a lazy broadcastable
  operator (`Numerator`, `Denominator`, `NumeratorDenominator`), which then
  broadcasts over the value as it does over a literal list;
- a view whose operands are evaluated (`Reverse`, `Join`, `Take`, ...) under
  an explicit `materialization` option: the view is materialized after its
  operands are evaluated, so `Reverse(At(t, 1)).evaluate({ materialization:
  true })` is `[2, 1, 3]`. The type of the operand does not have to be a
  collection type: a call typed `any`, `unknown` or a union with a collection
  member (`integer | list<integer>`) is evaluated first too, also in a nested
  view (`Reverse(Rest(q(1)))`).

A source that is a view over such an operand, at any depth, is evaluated once
too (`isViewOverHeldEagerSource()`): `Dedup(Rest(h()))` is evaluated over
`Rest([3, 1, 2])`, and a view with no end, such as `Cycle(h())`, stays lazy over
`[3, 1, 2]`. An eager collection operation such as `Union(h(), {7})`
also settles its pending call before a surrounding `Map` reads the set.

Evaluate an effectful bound once before inspecting finiteness, counting or
walking the result. This applies to `Range(1, f())`, `Take(xs, f())` and
the dimensions of `Tabulate`. The generator expression of `Tabulate` is
also an ordinary argument. Evaluate it once and call the resulting function
for each cell in row order. A bounded view whose only effect is in its
callback, such as `Map(f, Range(1, 3))` with an effectful `f`, computes
its elements when evaluated.

An operator that maps over its operands (`Add`, `Abs`, `Equal`) evaluates a view
over a source that is not a collection value yet once too, whether or not it has
an effect, in operand order, before it reads whether the view is finite
(`_viewsOverHeldSource()`): `Map(f, g()) + 1` calls `g` once. When the result
is a view (more than 100 elements), it holds the value of the source.

Under a numeric request, the source is evaluated exactly, and the request
applies to what the operator computes from the elements, as for a list literal:
with `l` the list of `√2`, `√3` and `√5`, `Map(w ↦ Floor(w * w), Sort(l)).N()`
is `[2, 3, 5]`, and the floats of the roots would give `[2, 2, 5]`. There are three
exceptions. A call of a host operator that is not pure is evaluated with the
request only, so that its effect runs once (`readsImpureHostSource()`). A source
whose exact value is not a collection (a call that has a value only under a
numeric request) is evaluated again with the request. A source that can compute
a value from its own previous value (a loop, a sum, a recursive function, a term
of a sequence, the power of a matrix, `Iterate`, `Scan`, `Reduce`, `Fold`,
`FixedPoint`) is evaluated with the request only, because an exact rational can
double in size at each step (`canFeedBack()`); a function that jumps then reads
floats (CE-5173).

A source that reads a float has float elements in its exact value too, and their
last digits can differ from those of its evaluation with the request. A callback
that computes the same expression, `w ↦ w = Min(f(x))` over `f(x)`, must get the
same digits:

- The callback of a `Map` that is not materialized is evaluated with the request
  (`lazyMapNumericApproximation()`), so the source is evaluated with the request
  too, and gives the float elements. The exact elements are kept
  (`withRequestedFloats()`). The same applies to an operator with no callback,
  such as `Dedup`, and to a view over the source, such as `Reverse(f(x))`.
- The callback of `Reduce` or of a comprehension is evaluated exactly, and it
  reads the exact value of the source as it is.
- The predicate of `Filter` is evaluated exactly too. The value of the `Filter`
  is then the list of the selected elements, with the floats of the request
  (`filterWithRequestedFloats()`).

The elements of `Filter`, `TakeWhile`, `DropWhile` and a comprehension, and of a
view over one of them (`Reverse(Filter(xs, p))`), are exact when they are read,
also under a numeric request (`givesExactElements()`). The request applies to what
is given back:

- An operator that reads such a collection gets the exact elements, so its
  function does too, and an element that it gives as its value is approximated:
  `Max(Filter([1/3, Sin(1)], p)).N()` is `0.841…` (`_approximatedRead()`).
- The exact element, or the exact elements of a list such as `Sort(Filter(xs, p))`,
  are recorded for that value (`recordExactRead()`, `recordExactElements()`). A
  function applied to it in the same evaluation reads the exact ones: with `f` the
  function `w ↦ Floor(w * w)`, `f(Last(Filter([√3], p))).N()` is 3. A value of the
  operator `N` does not keep them.
- When the collection is itself the value, the value is
  `Map(_1 ↦ NumericApproximation(_1), xs)` (`approximatedElements()`). An operator
  evaluated over this value reads `xs` in its place (`withExactElements()`).

If the value of the source is an error, the error is the value of the node,
with a breadcrumb that names the operator and the operand. If the value cannot
be a collection (the number `5`), the value of the node is the
`incompatible-type` error that names the expected collection type. If the
source stays symbolic (`Sort(xs)` for a valueless `xs`), the node stays as it
is. The display preview (`toString()`, the `latex` getter, `toLatex()` without
a `materialization` option) does not evaluate an operand of a view that is not
a collection value yet: an unevaluated view over such an operand prints as
written (`\mathrm{Reverse}(t[1])`, `\mathrm{Join}(\mathrm{src}(1), [4])`), and
its value prints after an evaluation. At a source slot, the operand can have any
type: with `h` declared `() -> any`, `Join(h(), [4])` prints as written. At
another slot, only an operand typed as a collection counts: `Range(1, f(2))`
with `f(2)` typed `any` prints its elements. The source of a nested view counts
too (`Reverse(Rest(h()))`, `Dedup(Rest(h()))`): the evaluation evaluates it once
and keeps its value, so `Dedup(Rest(h()))` evaluates to a view over `[3, 1, 2]`,
and a print of that value does not call `h`. A call that the evaluation keeps in
its value does not count, because the preview is how that value prints. This is
the case of an operand of a lazy operator that is not a source (the initial value
of `Scan`), and of a call in a comprehension that is not in the collection of the
first clause. The implementation is
`heldEagerSources()`, `materializesAfterOperands()`,
`previewHoldsEagerOperand()`, `isViewOverHeldEagerSource()` and
`settlesHeldSource()` in `boxed-expression/boxed-function.ts`.

A cell of a mutable array, a field of an object and an argument of an evaluated
call of a type with no constructor (`R(…)` after `type R = record{…}`) hold the
elements of a finite lazy collection, by the rules of a list literal, so their
text shows the elements: `R([1,4,9])`. A range stays a range, and a collection
with no end stays lazy (`storedPart()` in `library/core.ts`, `evaluateArrayFrom()` in
`library/collections.ts`,
`listedTypeCallOperands()` in `boxed-expression/boxed-function.ts`).

The callback of `Map` and `Filter` is evaluated at each element. In one walk
of the view (one `each()`), a sub-expression of a pure callback body that
reads no name bound in the callback (a parameter, a local, the variable of a
binder) and no parameter or local of an enclosing call is evaluated once, and
its value is used at the next elements while no write happens between two
elements: in `Map(j ↦ At(Abs(C), j), Range(1, n))`, `Abs(C)` is evaluated once
per walk, not `n` times. A value is kept when it is a collection, or when
the sub-expression reads a collection (`Min(d)` for a list `d`): both cost a
time that grows with the length of the collection. A kept value that is
evaluated in the walk is evaluated once, and that result is kept too: a
branch condition evaluates the values of the operands of its relation again
(`Which(k = Min(d), …)`). A read by position (`at()`) is not a walk and
evaluates the sub-expression each time.
The implementation is `boxed-expression/walk-invariant-values.ts`.

The argument of a function of the host is another place where a finite view
becomes a list: a function declared with `ce.declare()` and an `evaluate`
handler, not `lazy`, receives the `List` of the elements of each argument
that evaluates to a finite lazy indexed collection, within
`ce.maxCollectionSize` elements (`listedHostArguments()` in
`boxed-expression/listed-element.ts`; `docs/COMPILATION-MODEL.md`,
"Functions of the host"). An endless view, a set, a dictionary and the
operands of a `lazy` function stay as they are. Decision of the user,
2026-11-25 (CE-1807).

A source that is provably not a collection is refused when the call is boxed,
as for an eager operator: `Dedup(5)` is `Dedup(Error(incompatible-type,
collection, 5))`, an invalid call typed `error`
(`refusedCollectionSourceOperands()` in `boxed-expression/validate.ts`).

A source slot declared `indexed_collection` (`Differences`, `ArgMax`,
`ArgMin`) reads its source by position, and refuses a collection without
positions (a set, a dictionary, `Integers`). The boxing refuses a literal
set: `Differences(Set(3, 1))` is `Differences(Error(incompatible-type,
indexed_collection, set<integer>))`. A symbol of a wider declared type that
holds a set is admitted by the boxing, and the evaluation gives the error as
the value of the node, with the frame of the operator. The positional eager
operators `DeleteAt`, `ReplaceAt` and `Insert` do the same: with
`c: collection<integer>` assigned `Set(3, 1)`, `DeleteAt(c, 1)` is
`Error(incompatible-type, indexed_collection, set<integer>)`, as `Sort(c)` is.
Before, these operators read the set in its iteration order. Decision of the
user, 2026-10-17.

A `Map` or a `Filter` over a collection without positions has none either,
although its type (`collection<…>` for a `Map` of a dictionary) does not show
it. The positional views (`Take`, `Drop`, `Rest`, `Most`, `Slice`, `Reverse`,
the rotations, `Zip`) refuse it, and so does a read by position (`At` with an
index, a gather or a mask): with `d = {a: 1, b: 6}`, `Take(Map(f, d), 1)` and
`At(Map(f, d), 1)` are `Error(incompatible-type, …)`, as `Take(d, 1)` is.
A view whose value is a dictionary or a record (a `Filter` or a `Dedup` of a
dictionary, a `Join` of dictionaries) is not refused: `At` admits a
dictionary, and an index reads the entries of the view in the order of its
walk, so `At(Filter(d, e ↦ e[2] > 1), 1)` is `("b", 6)`. An index into a
written dictionary leaves `At` unevaluated: `At(d, 1)` stays `At(d, 1)`.

Memoized collection elements record their actual dependencies. A state event
invalidates only entries whose dependency axes changed. The variable of a `D`,
a `Series` or an indefinite `Integrate` is a dependency, although the operator
binds it: the value of `D(w^2, w)` reads the `w` around it
(`ElementMemoDep.point`, `collection-element-memo.ts`). Cyclic lazy views stay
symbolic rather than recursing without bound.

A predicate walk (`Any`, `All`, `Find`, `CountIf`, `Reduce`, `Sum`, `Max`,
`MaxBy` with an arbitrary callback) over a collection whose count is a bigint,
such as `Permutations(Range(1, 25))`, has no engine-side limit: it walks until
it has an answer or the host stops it. A walk that finds its answer early
still answers (`Any(S, x ↦ True)` is `True` at once). A host that needs a
bound evaluates inside `ce.withTimeLimit()`. A non-terminating read of a huge
collection is a defect only when a facet of the collection could answer it
without a walk. Decision of the user, 2026-10-18.

Under `.N()`, a search (`CountIf`, `Count` with a predicate, `Position`, `Find`,
`IndexWhere`, `Partition`, `ChunkBy`, `GroupBy`) applies its callback to the
exact elements, as `Filter` does, and gives the approximated elements in its
result: `CountIf([1/3, 2/3], c ↦ Numerator(c) = 1).N()` is 1. The callback reads
the float of an element, and records the written element for a jump, when the
exact value has no useful bound on its size (the callback or the source has a
loop, a sum, a recursion or a large power) and when the source is not pure. The
keys of `GroupBy` have the text of their approximation. It also reads the
float when the condition on the exact element is undecided
(`writtenElements()` and `overWrittenElements()`, `library/collections.ts`).

A `Range` with no step counts toward its end in either direction, so it is
never empty: `Range(7, 4)` is `[7, 6, 5, 4]`, and `Range(0)` is `[1, 0]`. Only
a range with an explicit step can be empty: `Range(7, 4, 1)` is `[]`. A
rewrite that turns a recursion or a comprehension into `Map(g, Range(s, K))`
must write the step, or handle the case `s > K` itself (for example with
`Which(s > K, [], …)`).

The Epsil range `a..b` is `Range(a, b, 1)`: it counts up, and it has no
element when `a > b`, so `for k in 1..n { … }` runs zero times when `n` is 0.
The call `Range(a, b)` written in Epsil, and a range written in LaTeX, keep
the rule of the operator. Decision of the user, 2026-11-20 (CE-1604).

The user decided five rules on 2026-09-29:

- **A read that stops at the iteration limit stays unevaluated.** When an
  element read walks a source that is not known to be finite and stops at
  `ce.iterationLimit`, the walk did not prove that the element is absent, so
  the read is not `NaN` or `Missing`: `Second(Dedup(Cycle([1, 1])))` stays as
  written. The preview of a collection (`toString()`, a `materialization`
  option) follows the same rule: `Filter(Range(1, ∞), x ↦ x < 5)` shows as
  written, not as `[1,2,3,4,...]`. The mark `...` states that the walk found
  one more element. An element read of a finite source that stops at the limit
  follows the same rule: `First(Filter(Range(1, 3000), k ↦ k > 2000))` stays as
  written on an engine with the default limit. The `at` handler that catches
  the cancellation records the miss with `noteIncompleteWalk()`.
- **A restriction over an infinite carrier, or a carrier of unknown length,
  pairs over the length of the mask.** `If([True, False], Range(1, ∞))` is
  `[1, NaN]`: the second element is masked, and a masked number is `NaN`.
  Before, it was `[Range(1, ∞), Missing]`. A carrier whose type has a tuple or
  string arm is not read element by element: a point is one value
  (`hasTupleOrStringArm()` in `collection-utils.ts`).
- **A list literal with a spread is always a list,** whatever the spread
  operand holds. Its canonical form is `ListJoin`: with `a` declared
  `set<integer>`, `[...a, 0]` is `ListJoin(ListFrom(a), [0])`, of type
  `list<integer>`. A set literal with a spread is always a set. `Join` and
  `Append` over an operand declared `collection<T>`, which can hold a set, are
  typed `collection<T>`.
- **An undeclared parameter takes the whole collection** (P1 of
  `docs/plans/2026-11-28-parameter-binding-model.md`), and the operators of
  the body decide what happens to it. With `h(x) := mean(x)`, `h([1, 2,
  3])` is `2` and `h(5)` is `5`; with `g(x) := x^2 + 1`, `g([1, 2, 3])` is
  `[2, 5, 10]`, because `Power` and `Add` map over the list. When the only
  use of the parameter is an operand of a whole-collection operator, the
  printed signature types the parameter as a collection
  (`wholeCollectionParameterType()`, `boxed-expression/effects-inference.ts`,
  lists the operators). The call can be in a local initializer, as in
  `function h(x) { let m = mean(x); m }`.
- **A call of a user function over an argument declared `collection<T>` is
  typed from its body:** with `c: collection<real>` and `g(x) := x^2 + 1`,
  `g(c)` is typed `broadcastable<real>`.

## The shape of an unevaluated application

Two questions about a collection have two names:

- `staticShape` answers the SHAPE question: what does this expression promise
  to be? It is `undefined` when the expression promises no collection, else
  `{ indexed, count, elementType }`. It does not evaluate an application or a
  symbol. For a collection value it reads the collection facets, and the
  `count` of a lazy view over an eager source (`Join(f(1), [4])`, a `Filter`)
  evaluates that source: it calls `f`, or runs the filter's function once per
  element.
- `isCollection` (with `isIndexedCollection`, `count`, `isFiniteCollection`
  and `isEmptyCollection`) answers the CAPABILITY question: is a collection
  value present that I can walk now? The lazy operators of the library read
  it to decide whether to evaluate a source first (see "Lazy collections"),
  and the compiler reads it to fold a value. These getters do not read the
  type of an application (CE-1150, user decision 2026-11-08).

With `f := n ↦ [n, n+1, n+2, n/2]`, the unevaluated `f(3)` types
`vector<rational^4>`. Its `isCollection` is `false` and its `count` is
`undefined`, and its `staticShape` is
`{ indexed: true, count: 4, elementType: 'rational' }`.

`staticShape` answers from these sources:

- **A collection value** (a list, a string, a dictionary, a symbol that holds
  a collection) answers from its collection facets.
- **A symbol with no collection value** answers from its declared type:
  `L: vector<2>` promises an indexed collection of 2 elements. A type that
  the engine inferred from the uses of an undeclared name is not a promise.
- **An application whose head is bound** answers from its static type. The
  head is bound when it is a library operator, a lambda operator definition,
  a function literal assigned to a name, or a declared signature, overload
  set (an intersection of signatures) or union of signatures.
  `g(3)` with `g: (integer) -> list<real>` promises an indexed collection
  with no count. A `missing`, `nothing` or `never` arm of the type is an
  absence of the whole value, not another shape, and is set aside (an error
  constructor such as `RuntimeError` types `never`)
  (`(integer) -> list<real> | nothing` promises a list). A union of two
  shapes (`list<real> | integer`) promises nothing, and so does a string
  type. The count is the one that the getters already answer (the length of
  a broadcast, the `elementCount` of an eager producer), else the length
  that the type names.
- **A slice returned by a literal or named function** (CE-2946, CE-3028) can promise its
  length from integer arguments alone. For `T: list<real>`,
  `Apply((i: real) ↦ T[1..i], 2)` promises two elements. A bounded walk
  reads the two endpoints of a `Range`, including descending ranges,
  and can select a `Which` arm by comparing known integers. It also
  counts a `Map` over two zipped slices by their shorter length.
  A named call reads the function literal from the binding of the call.
  For `f(lo, hi) = T[lo..hi]`, `ListJoin(f(2, 3), f(1, 3))` promises
  five elements without reading `T`. A `ListJoin` of such calls and
  literal lists adds their counts before
  consulting the collection handlers. This proof reads no source elements
  and runs no callbacks. An unavailable bound or unsupported calculation
  gives no new evidence. The collection getters are unchanged.
- **A selection** whose arms agree answers their shape: an `If` with an else
  branch or a `Which` whose arms all promise a collection, none a point or a
  string, is indexed when every arm is, with the count that every arm names
  when they name the same one. Its element type is the widening of the
  element types of the arms when every arm names one. An arm whose type is
  only an absence gives no value and is skipped:
  `If(c, [1, 2], RuntimeError("neg"))` promises 2 elements. A `Which` with
  no default condition can give no value; that absence is set aside like a
  `nothing` arm. The two-operand
  `If` is a restriction and answers from its own handlers. A condition whose
  type can be a collection is a mask (`Which([True, False], [1, 2])`,
  `If(L > 0, A, B)` with `L` a list): the selection is element-wise and an
  unmatched cell is `NaN` or a `NaN` point, so the selection answers from its
  static type, not from its arms.

**The vacuous lift.** A call of an undeclared name promises nothing: the name
binds vacuously and its result type lifts over a collection argument, so
`Total([1, 2])` on a bare engine types `list<unknown^2>` although no rule
produces its elements and `each()` walks none (Tycho item 169). A broadcast
promises a collection only when one of its operands promises one, so
`x + Total([1, 2])` promises nothing either. An operator whose own result is a
collection type also promises nothing when an operand has such a vacuous
collection type that it does not itself promise (its `staticShape` is
`undefined`): with `foo` undeclared, the type of `AbsArg(foo([1, 2]))` lifts
over the operand, but `foo([1, 2])` evaluates to itself and no broadcast
happens. The same rule applies to an inferred symbol, a selection of points,
a restriction that opted out of the collection facets, and an unevaluated
collection operator over a valueless declared symbol; it is conservative.

**The elements come from the value.** For a call of a function, and for a
library operator with no collection handlers, `each()` and `at()` evaluate
the application once and walk the value. A selection must be evaluated
before a walk: the handlers of `If` opt out of the collection facets for
three operands, so `each()` of the unevaluated `If(True, [1, 2], [3, 4])`
yields nothing and `at(1)` is `undefined`, although its `staticShape`
promises 2 elements. Write `sel.evaluate().each()`. When the value does not have the declared
type, `each()` can give another number of elements than `staticShape.count`:
a host that declares `(integer) -> vector<3>` and returns two elements wrote
a type error, reported where the definition is checked, and the walk gives
the two elements. The host supplies values of the declared types.

## Lists of machine numbers

A broadcast over more than a hundred elements answers a lazy `Map`. That form
exists for a source that is itself lazy or very large, such as a `Map` over a
long `Range`. A `List` of machine numbers is already in memory, so for such
operands the arithmetic is computed at once, on doubles, and answered as a
list that holds its numbers unboxed (`ce.list()`). Decision of the user,
2026-09-21: eager arithmetic for machine-numeric lists at machine precision.
The implementation is `machineBroadcast`
(`boxed-expression/machine-broadcast.ts`); both places that choose between
the lazy form and the element loop ask it first (`lazyBroadcastMapIfNeeded`
and `broadcastOverIndexedCollections` in `collection-utils.ts`).

The one rule: the doubles are used only when they are the values the
interpreter computes element by element. Every other case takes the route it
took before.

- **Operands.** A `List` for which `isMachineNumeric` is true, a symbol whose
  value is such a list, or a machine number. An exact rational (`1/2`), a
  radical, a complex number, a symbol or a nested list among the elements
  declines. An exact rational SCALAR is admitted in a sum or a product of two
  operands (`L / 3` is `Multiply(1/3, L)`): with a float the interpreter
  makes one operation with the double of the rational, `x·(p/q)` or
  `x + (p/q)` (measured on 16,000 cells each); a list that holds an integer
  declines, because `(1/3)·2` is the exact `2/3`. Every value must be finite:
  `0 · ∞`, `∞ − ∞` and `NaN` are decided by the interpreter.
- **Heads.** `Add` and `Multiply` of two or more operands, `Negate`, and a
  scalar times a vector on the tensor route (`scaleMachineVector`). One
  operation on two doubles is correctly rounded in any order; with three or
  more operands the integers are combined first, exactly, as the interpreter
  does, and then the floats from left to right. The last digit of a float
  may then differ from the element-by-element value, which is accepted for
  the performance (user decision, 2026-09-21). An exact value never
  changes.
- **Functions of one number.** `Sin`, `Cos`, `Tan`, `Cot`, `Sec`, `Csc`,
  `Sinh`, `Cosh`, `Tanh`, `Ln`, `Sqrt`, `Abs`, `Floor`, `Ceil`, `Round`,
  `Power` with a machine-number exponent, `Arctan`, `Arcsin`, `Arccos` and a
  power of `e` (`machine-broadcast.ts`, `FUNCTION_KERNELS`). Each kernel is
  the `Math` primitive the scalar route
  computes for a machine float, measured bit for bit on 3,000 random floats
  per head under both routes. `Round` is the one head whose kernel is not a
  bare `Math` primitive: a value halfway between two integers is rounded
  with the rule of `ce.roundingTies` (by default away from zero:
  `Round(-0.5)` is `-1`), which `Math.round` does not do, so the kernel is
  `roundToInteger` — the rule the scalar route follows at every precision. The inputs on which the scalar route takes
  another way are declined, and the whole list then keeps the lazy form:
  an integer element under `evaluate()` (`Sinh(1)` and `Sqrt(2)` are exact;
  `|−3|`, `⌊2.5⌋` and `3^2` are admitted), an argument outside the real
  domain (`Sqrt` and `Ln` of a negative, `Arcsin` outside `[−1, 1]`), a
  value past a million in magnitude for `Tan` and its relatives (the pole
  `~oo`), under `evaluate()` the exponent `0.5` of `e` (`e^0.5` is `√e`),
  an angular unit other than radians, and a non-finite result. The
  trigonometric heads and their inverses decline no special argument: the
  scalar route answers an exact value only for an exact argument (an exact
  rational multiple of `π` for `Sin`, the exact `1/2` for `Arcsin`), and a
  float is never special, so `Sin(3.141592653589793)` is the float
  `1.2246467991473532e-16` and `Arcsin(0.5)` is `0.5235987755982989`, on
  both routes. `Log` and `Lb` (canonically `Log(x, 2)`), and
  `Log(x, 10)`, compute `Math.log10` and `Math.log2`, the primitives of the
  `N()` route; another base has no kernel.
- **Reductions of a body.** `Sum(…).N()` of a body with no indexing set
  first evaluates the body on the numeric route and adds the doubles when
  the value is a finite list of machine numbers, so that `Sum(Exp(L)).N()`
  reaches a kernel that works under `N()` only; `Sum(L / 3).N()` then adds
  `0.333… · v` where `Sum(L / 3).evaluate().N()` adds `v / 3`. Any other
  value (an overflow to an infinity, a pole, a lazy collection) takes the
  exact route, as before.
- **Precision.** Machine precision only. Above it a broadcast of integers
  over a symbol keeps the lazy `Map` that the exact compiled tier reads (see
  "Map execution"). Each float must be stored as a double. A float made at a higher precision
  keeps its decimal digits after the engine is set to machine precision, and
  the interpreter multiplies those digits (`0.1 · 3` is `0.3` for such a
  `0.1`; the doubles give `0.30000000000000004`).
- **Exact integers.** A cell whose operands are all integers declines when
  an operand or the result is past the safe integer range. Any result that is an integer past the safe range declines,
  because `ce.number()` makes it an exact big integer.
- **Reductions.** At machine precision `Sum`, `Max` and `Min` fold the doubles
  of such a list. `Sum` adds in order, which is what the fold does. `Max` and
  `Min` apply the rules of the comparison the fold uses: a value replaces the
  extremum so far only when it differs from it by more than the tolerance of
  the engine, except against `0`, whose comparison reads the sign.
- **Coordinates.** `PointX`, `PointY` and `PointZ` over a written-out list of
  more than a hundred points answer a list of unboxed doubles when every
  coordinate is a machine number.

What a consumer of the lazy form sees: the result is a `List` of numbers where
it was `Map(f, L)`. It is a value, as the result already was for a hundred
elements or fewer: a later assignment to `L` does not change it, where the
lazy `Map` named the symbol `L` and followed it. The elements are the same
numbers. One difference in later arithmetic is known: an element that is an
integer-valued result of float arithmetic (`1.5 + 1.5`) is held as the integer
`3`, and a `Sum` of such elements past `2^53` is then the exact integer where
the fold over the lazy form answered a rounded float.

## Map execution

Stacked eligible `Map` views may lower to one element loop. Lowering preserves
per-level numeric-approximation mode, effects, dependency revalidation,
failure behavior, and `at()`/iterator parity. It does not fuse through
predicate or reshaping views, nor through a `Map` that keeps another
activation than the drained map (`docs/SCOPING-MODEL.md`, "Lazy view context
lifetime").

Implicit JIT is controlled by the engine-wide `jit` setting. Exact and
bignum drains remain interpreted unless an exactness proof admits a compiled
route. Per-element ABI failures fall back according to the documented route;
environment failures latch implicit JIT off for that engine.

## Points and `PointList`

Numeric tuples are point values only where the point contract applies; tuple
structure in general remains structural data. `PointList` pairs its collection
sources to the shortest source and lifts scalar components. Components are
evaluated once in operand order.

A tuple is one value in a collection operation. `Join` appends a tuple operand
as one element, as `Append` does: `Join([1, 2], (3, 4))` is `[1, 2, (3, 4)]`,
and `Join((1, 2), (3, 4))` is `[(1, 2), (3, 4)]`. The rule reads the static
type, so a symbol typed as a tuple is appended whole too. A tuple is a
value, not a collection (`docs/TYPE-SYSTEM.md`): `Map`, `Filter`, `Reduce`,
`Sum`, `Max`, `Sort`, `Take`, `Element` and the other collection operators
refuse a bare tuple with `incompatible-type`, as they refuse a number, and
`ListFrom` is the conversion: with `f` assigned `x ↦ 2x`, `Map(f, (1, 2, 1))`
is an error and `Map(f, ListFrom((1, 2, 1)))` is `[2, 4, 2]`. `At`, `First`,
`Second`, `Third`, `Last` and `Length` read a tuple (`Length((1, 2))` is
`2`), and `Join` is the one collection operator that takes a bare tuple, as
one element.

A coordinate is a number or a list of numbers, so a component that is a
point is refused. A component whose type is a tuple (the bare `tuple`,
`tuple<…>`, a union of tuples, possibly absent) is refused when the call is
boxed: `PointList([1, 2], (5, 6))` is `PointList([1, 2],
Error(incompatible-type, list<number> | number, tuple<integer, integer>))`.
A component whose value is a tuple (a symbol declared `unknown`) is refused
when the call is evaluated. Before, the whole point was put in each
coordinate: `[(1, (5, 6)), (2, (5, 6))]`. Decision of the user, 2026-10-17.

JavaScript compilation emits the same shortest zip. Point projections may
compile directly when shape is known. GPU construction remains fail-closed;
the implemented GPU `At` boundary is specified in `COMPILATION-MODEL.md`.

## Strings

Strings are indexed collections of grapheme-cluster `character` values, while
preserving their string kind through operations designated as
string-preserving. Search ranges and slicing count grapheme clusters, never UTF
code units. Regular expressions, sequence operations, joining, and collation
rules are normative in `STRING_ROADMAP.md` until that document is renamed.
