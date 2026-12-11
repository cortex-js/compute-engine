# A tuple is a value, not a collection

**Status: APPROVED by the user on 2026-11-29, with the recommended option of
each decision in section 6.** CE-1983. Phase 2 of the parameter-binding
model, which this work needed first, is on `main` (0.209.0). Stages 1 to 4
(section 5) are on `main` (`b8a5b8a7d33fd52179c19baaa915cd2a2ea6bd1e`),
and stages 5 (cleanup) and 6 (documents) follow it. The work is done; it
ships in a release of its own (D5).

## 1. The problem

A tuple is a point, a pair of results or a row of data: a fixed number of
positions, each with its own type and meaning. The type lattice says that it
is a collection: `tuple<integer, integer>` is a subtype of
`indexed_collection` and of `collection` (`src/common/type/primitive.ts`,
`INDEXED_COLLECTION_TYPES`; `src/common/type/subtype.ts`, the
`indexed_collection` and `collection` arms). The engine then takes the tuple
back out of most collection paths, one path at a time.

Measured on commit `5c804dcfff988193c6abb0f25edd1d55e0dc1152`:

| Expression | Value | Reads the tuple as |
| --- | --- | --- |
| `(1,2) + (3,4)` | `(4, 6)` | a point |
| `1 + (2,3)` | `incompatible-type` | a point |
| `Multiply((1,2), [3,4,5])` | three points | a point |
| `Join((1,2), [3])` | `[(1, 2), 3]` | one value |
| `Sum((1,2))` | `3` | a collection |
| `Mean((1,2))` | `3/2` | a collection |
| `Reverse((1,2))`, `Sort((2,1))`, `Take((1,2), 1)` | a list | a collection, and the result is no longer a tuple |
| `Max((1,2), [0,5])` | `5` | a collection, flattened |
| `Length((1,2))` | `2` | a collection |

At the value level, a `Tuple` literal answers `isCollection` and
`isIndexedCollection` true, and a symbol declared `tuple<number, number>`
with no value answers false to both.

The cost in the source: 27 tests of `!isTuple(…)` that take a tuple out of a
collection path, 13 lines that test collection-ness and tuple-ness together,
and 119 functions with "tuple" in their name in 39 files (`grep` on the
phase 2 branch, commit `749c4269593fca5e5421891468a400ac1f5a4cfa`). Not every
one of these exists because of the lattice; the measurement of stage 1 says
which do.

Consumers pay too. Tycho has two workarounds that exist only because a tuple
counts as a collection: `computed-collections.ts:2800-2808` (a head allowlist,
because a point read `isCollection` with count 2 and became a 2-element
list) and `classify-formula.ts:2522-2531` (a point's scalar members were
walked as points, and a parametric curve was refused). Desmos does not read a
point as a list: on the live calculator `length((3,4))` is `1` (Tycho,
`desmos-import/normalize/length.ts:9-31`), and Tycho rewrites `Length(point)`
to `1` on import because CE gives `2`.

## 2. The proposal

1. **Type.** `tuple` leaves `INDEXED_COLLECTION_TYPES` and sits in
   `VALUE_TYPES` beside `object`: a value that is not a collection.
   `tuple<…>` is a subtype of `value`, `expression` and `any`, of a tuple
   type of the same shape, and of nothing under `collection`. It is not a
   `scalar` either: `scalar` is a number, a boolean or a character, a value
   with no parts, and a tuple has components that `At` reads and that an
   element-wise function maps over. `object` is the precedent
   (`primitive.ts`: "a value, but deliberately NOT a collection: field access
   is not element access").
2. **Value.** A `Tuple`, `Pair`, `Triple` or `Single` answers `isCollection`
   and `isIndexedCollection` false. The engine reads its components through
   one helper (the operands of the literal, or the value of a symbol that
   holds one), not through the collection handlers.
3. **Component access.** `At`, `First`, `Second`, `Third`, `Last` and the
   member reads `.x`, `.y`, `.z` accept a tuple by name in their signatures
   (`indexed_collection | tuple`). Their result type is the type of the
   component when the index is a literal, the union of the component types
   otherwise, as today.
4. **Element-wise functions.** A tuple at a `broadcastable<T>` position whose
   `T` cannot hold a tuple is mapped over its components and the result is a
   tuple (`Sin((1,2))` is `(sin 1, sin 2)`), as section 2b of the
   parameter-binding model says. The rule names the tuple; it no longer goes
   through "a numeric collection" (`checkNumericArgs`,
   `typeCouldBeNumericCollection` in `validate.ts`).
   **Replaced** by `2026-12-10-tuple-is-a-point.md`: no function maps over a
   tuple, and `Sin((1, 2))` is an `incompatible-type` error.
5. **Point arithmetic** is unchanged (`2026-07-07-tuple-point-semantics.md`):
   `(1,2) + (3,4)`, `2·(1,2)`, `−(1,2)`, the errors for `1 + (2,3)` and
   `(1,2)·(3,4)`.
6. **Beside a list** a tuple is a lift, never a zip participant (user
   decision 2026-11-29, done in phase 2 of the binding model). With the tuple
   outside `collection`, this needs no rule of its own: a value that is not a
   collection is repeated in each cell.
7. **Collection operators** (`Map`, `Filter`, `Reduce`, `Sum`, `Product`,
   `Mean`, `Max`, `Min`, `Sort`, `Reverse`, `Join`, `Take`, `Drop`, `Element`,
   …) refuse a bare tuple with `incompatible-type`, as they refuse a number.
   `ListFrom((1,2))` is the explicit conversion and gives `[1, 2]`.
   A list of tuples is a list, as today.
8. **Not affected.** The bounds of `Sum`, `Product` and `Integrate`
   (`(i, 1, n)`) are read by their operators, which are lazy. The entries of
   a dictionary or a record stay `tuple<string, V>`. `PointList` and the
   LaTeX point rule (parameter-binding model, section 6) are unchanged.

## 3. Measurement of the type change alone

Experiment on commit `5c804dcff…`, with six edits: `tuple` moved from
`INDEXED_COLLECTION_TYPES` to `VALUE_TYPES`; in `subtype.ts`, the three arms
that make a tuple a subtype of a collection removed, `tuple` removed from
`isIndexedCollection()` and added to `isValue()`; in
`boxed-operator-definition.ts`, the check "a collection handler needs a
collection result type" relaxed for a tuple result. Nothing else was adapted:
no accessor, no admission of a tuple at a numeric position.

Full suite: **1,836 tests fail in 303 files** (85,744 pass). Among the
failures that print an `incompatible-type` error, about 390 expected a number
(`number`, `real`, `integer`: point arithmetic and `Sin((1,2))`, which admit
a tuple as a numeric collection), and about 200 expected an indexed
collection (the accessors). The rest fail on a type string or a value with no
error printed, and are not classified.

So tuple-aware accessors are the smaller part of the work. The larger part is
item 4: the admission of a tuple at a numeric position.

## 4. Consumers

Tycho (census by `tycho-desk`, 2026-11-29): no Tycho code passes a bare
tuple to a collection operator or iterates one. One call site needs a change
(`document-ce-manager.ts:5217`, a prelude point put in the collection-name
set so that `P_1` parses as `At`; its sibling at `:5357` already tests the
tuple arity). About eight sites need a check before the change
(`ce-notebook-evaluator.ts:1361` and `:1553`, `point-size-formula.ts:129` and
`:159`, `dynamic-color.ts:365` and `:422`, `relation-family.ts:818-1222`,
`row-list-fan.ts:172-174`, `action-lifecycle.ts:460`). The two workarounds of
section 1 can go.

Public API: a host that tests `expr.isCollection` or
`type.matches('collection')` on a tuple gets `false` after the change. This
is a breaking change with a migration note.

## 5. Stages

Each stage is one commit with its review and the tests of its area; the full
suite runs at the end of each stage.

1. **Measure.** On a branch, make the six edits of section 3, the accessors of
   item 3 and the admission of item 4, and run the suite. Classify every
   failure: a test that pins a collection reading of a tuple (accepted
   change), a path that still needs the tuple as a collection (design gap,
   back to the user), a defect. Report the counts before going on. If the
   count of design gaps is large, stop and report.
2. **Type and value.** Items 1 to 4 and 6, with the helper that reads the
   components.
3. **Collection operators.** Item 7, one operator family at a time, with the
   decisions of section 6.
4. **Compiled code.** Each target gives the interpreter's value or declines;
   `docs/COMPILATION-MODEL.md` is updated.
5. **Cleanup.** Remove the exclusions and helpers that the change makes dead
   (`!isTuple(…)` beside a collection test, the "numeric tuple collection"
   predicates). The count of removed lines is in the commit message.
6. **Documents.** `docs/BROADCAST-MODEL.md`, `docs/TYPE_SYSTEM_ROADMAP.md`,
   `CHANGELOG.md` (breaking change and migration note), the cortexjs.io pages
   on types and collections, and the regenerated `OPERATORS.json`. Tycho
   adopts the change from the breaking changes of the CHANGELOG; the call
   sites it must check are in section 4.

## 6. Decisions

The user approved option (a) of each decision on 2026-11-29.

- **D1. `Length` of a tuple.** (a) Keep `2`, the number of components: it is
  what `At` indexes, and Tycho's import rewrite already covers Desmos.
  (b) `1`, as Desmos. (c) `incompatible-type`. Recommended: (a).
- **D2. Reductions over a bare tuple** (`Sum((1,2))`, `Mean((1,2))`,
  `Max((1,2))`). (a) Refuse, with `ListFrom` as the explicit conversion:
  one rule for every collection operator. (b) Keep them. Recommended: (a). Example of what changes: `Max((1,2))` is `2` today and becomes
  `incompatible-type`; `Max(ListFrom((1,2)))` is `2`.
- **D3. `Element(1, (1,2))`.** (a) Refuse. (b) Keep `True`. Recommended: (a).
- **D4. Where `tuple` sits.** (a) Under `value`, beside `object`. (b) Under
  `scalar`. Recommended: (a), for the reason in item 1.
- **D5. Release.** (a) One breaking release of its own, after the release
  that carries phase 2 of the binding model. (b) The same release as phase 2.
  Recommended: (a): two changes of meaning in one release are harder for a
  host to tell apart when a document changes.

The measurement of stage 1 found four more questions. The user approved the
recommended answer of each on 2026-12-10:

- **D6. An index read in an inferred parameter type.** `p[1]` in a body
  requires `indexed_collection<T> | tuple`, so `h := p => p[1] + p[2]` gives
  `3` at `(1,2)`. This follows item 3.
- **D7. A rest parameter** binds its arguments as a `List`, not a `Tuple`
  (`function-utils.ts`): its count is data, the property of a collection
  (section 7). `f(...xs) := Count(xs); f(1,2,3)` is `3`.
- **D8. `Equal` compares whole values.** `Equal([1,2], (1,2))` is `False`: a
  tuple beside a list is not lifted there.
- **D9. `Join` keeps a bare tuple as one element**, as before:
  `Join((1,2), (3,4))` is `[(1, 2), (3, 4)]`. It is the one exception to
  item 7; Tycho's path functions join points.

Stages 2 and 3 found two more, which follow from D7. The user decided them on
2026-12-10:

- **D10. `Spread` splices a finite `List` in an argument list**, as it splices
  a `Tuple`, so a rest parameter forwards: Epsil `(...args) => g(...args)` and
  `Apply(g, Spread(rest))`. A list that may be infinite is not spliced: the call
  stays unevaluated.
- **D11. `Count` and `Length` of a rest parameter are typed `integer`:** their
  type handlers recognize the rest parameter, whose length is finite. The
  type `list` alone does not say that a list is finite, and `list<any^?>` does
  not hold a rest list whose arguments are lists.

- **D12. Plain braces in a set position read as a set.** A brace group with
  commas (`{3, 4}`, not `\{3, 4\}`) parses as a `Tuple`. As an operand of a
  set operator (`Union`, `Intersection`, `SetMinus`, the second operand of
  `Element`, …) it parses as a `Set`, so Tycho's corpus rows 93–94
  (`[0, 1) ∪ {3, 4} ∪ (5, +∞)`) and `x ∈ {3, 4, 5}` keep their value.
  Parentheses keep their reading (an interval or a tuple).

Known limitation: a parameter read at an index that is not a literal (`p[j]`)
and passed at a position declared `tuple<number, number>` makes the function
invalid. The witness is crafted; a call before the read could narrow the
tuple, which is a separate task.

Two causes that stage 1 listed as gaps follow from the plan and are defects of
the change: `Join` of dictionaries reads a `tuple<string, V>` as an entry
(item 8), and `B_2` of a tuple-valued `B` parses as `At` (item 3).

## 7. Dictionary and record stay collections

Question of the user, 2026-11-29: should `dictionary` and `record` move under
`value` too? Recommended: no. Measured on commit
`48d072bd8c9fab0df5a85572512538c95a54d677`, with
`D = {"a": 1, "b": 2}`:

| Expression | Value |
| --- | --- |
| `Length(D)`, `Count(D)` | `2` |
| `ListFrom(D)` | `[("a", 1), ("b", 2)]` |
| `Reduce(D, (a, p) ↦ a + Second(p), 0)` | `3` |
| Epsil `for e in d { s += e[2] }` | `s` is `3` |
| `Map(p ↦ Second(p), D)` | typed `collection<integer>` |
| `Filter(D, …)` | typed `dictionary<any>` |
| `Union(D, D)`, `Tally(D)` | a set and a tally of the entries |
| `Sin(D)`, `D + 1`, `D + D`, `D · [3, 4]` | `incompatible-type` |
| `Reverse(D)`, `Sort(D)`, `First(D)`, `Take(D, 1)` | `incompatible-type` (not indexed) |
| `Sum(D)`, `Max(D)` | `incompatible-type` at the first entry, a `tuple<string, integer>` |

1. A dictionary has one reading. It is a collection of entries
   `tuple<string, V>` with no order, and no operator reads it as a number or
   a point: arithmetic and the element-wise functions refuse it already. The
   cost that section 1 measures for the tuple (two readings, and the
   collection reading taken out one path at a time) does not exist here.
2. A dictionary has the two properties of a collection that a tuple lacks:
   its values have one type `V`, and its size is data. Iteration over the
   entries is used (`for … in`, `Map`, `Filter`, `Reduce`, `Length`).
3. A record cannot move alone. `record <: dictionary`
   (`src/common/type/subtype.ts`, "A record is a dictionary with statically
   known keys"), and a `Dictionary` literal has a record type:
   `{"a": 1, "b": 2}` is typed `record{a: integer, b: integer}`. A record
   outside `collection` would need a new type for the literal or the loss of
   that subtype rule.
4. The value with named fields that is not a collection exists: `object`
   (`src/common/type/primitive.ts`).

After this change a dictionary still iterates as tuples: each entry is a
value of type `tuple<string, V>`, which is not a collection (section 2,
item 8).
