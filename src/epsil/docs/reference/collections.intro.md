A **collection** groups several elements into one value. This page lists
every operation on collections. This introduction gives the concepts you need
before you read the entries: the kinds of collection, indexed and non-indexed
collections, finite and infinite collections, lazy and eager collections, and
element types.

## Kinds of collection

| Kind         | Epsil literal          | Description                                                 |
| :----------- | :--------------------- | :---------------------------------------------------------- |
| list         | `[1, 2, 3]`            | Elements in order, read by index. Duplicates are allowed.  |
| set          | `set(1, 2, 3)`         | Unique elements, not in order.                              |
| tuple        | `(1, "a")`             | A fixed number of elements, each with its own type.         |
| dictionary   | `{"a": 1, "b": 2}` | Key-value pairs. The keys are strings.                      |
| range        | `1..10`                | Numbers from a start to an end, with an optional step.      |
| string       | `"hello"`              | The characters of the text, in order.                       |

A set removes duplicates and stores its elements in the canonical
order, so two sets with the same elements are written, printed and walked
alike. The empty set is `set()`, and the empty dictionary is `{}`:

```epsil
set(3, 1, 3, 2)
// ➔ Set(1, 2, 3)
```

Collections are **immutable**. An operation never changes a collection: it
returns a new one.

```epsil
let xs = [1, 2, 3]
let ys = append(xs, 4)
xs
// ➔ [1, 2, 3]
```

A string is a collection of its characters, so `length`, `reverse`, `sort`,
`filter` and most other operations apply to it. An operation that selects or
reorders the characters of a string (`reverse`, `take`, `sort`, `unique`,
`filter`) returns a string. An operation that transforms the elements (`map`,
`flatMap`, `scan`, `zip`) returns a list.

```epsil
reverse("stressed")
// ➔ "desserts"
```

```epsil
filter("banana", c => c != "a")
// ➔ "bnn"
```

## Indexed and non-indexed collections

An **indexed** collection has its elements in a fixed order, and you can read
an element by its position. Lists, tuples, ranges and strings are indexed.

A **non-indexed** collection has no positions. You can enumerate its elements
and test membership, but you cannot read an element by index. Sets and
dictionaries are non-indexed. You read a dictionary value by its key.

The first element has index `1`. A negative index counts from the end of a
finite collection: `-1` is the last element, `-2` the element before it.

```epsil
[2, 5, 7, 11][3]
// ➔ 7
```

```epsil
[2, 5, 7, 11][-3]
// ➔ 5
```

```epsil
{a: 1, b: 2}["b"]
// ➔ 2
```

An index that is out of range does not stop the program. It gives an absence
marker: `NaN` when the elements are numbers, `Missing` otherwise. See
[at](#at) for the details.

Membership works on every collection:

```epsil
3 in set(1, 2, 3)
// ➔ true
```

### Selecting elements

Use a predicate in brackets to keep the elements that pass a test. Each
`_` in the test denotes the same element. A named predicate or an explicit
function of one argument works too.

```epsil
[10, 20, 30, 40][_ > 20]
// ➔ [30, 40]
```

```epsil
(1..10)[isPrime]
// ➔ [2, 3, 5, 7]
```

A set tests membership. The input determines the order and duplicates.
An integer range still selects positions, and a list of booleans is a mask.

```epsil
[3, 4, 3][set(3, 5)]
// ➔ [3, 3]
```

Predicates and sets use [filter](#filter) on lists, ranges, strings and
sets. Filtering an infinite range stays lazy. A string yields a string.
Tuples, dictionaries and records do not accept these selectors.

```epsil
"banana"[_ != "a"]
// ➔ "bnn"
```

A comma applies the next selector to each retained row. A second pair
of brackets applies it to the result as a whole.

```epsil
let m = [[1, 2, 3], [4, 5, 6], [7, 8, 9]]
m[1..3, _ > 5]
// ➔ [[], [6], [7, 8, 9]]
```

### Spans

Omit the first position to start at the beginning, the last to continue
to the end, or both to keep every position. A negative bound counts
from the end. The last position is `-1`.

```epsil
let xs = [10, 20, 30, 40, 50, 60]
xs[-2..]
// ➔ [50, 60]
```

Write `by` after the endpoint to choose a nonzero integer step. The walk
includes the endpoint if it lands on it. A negative step with an omitted
start begins at the last position.

```epsil
let xs = [10, 20, 30, 40, 50, 60]
xs[2..6 by 2]
// ➔ [20, 40, 60]
```

```epsil
let xs = [10, 20, 30, 40, 50, 60]
xs[..1 by -1]
// ➔ [60, 50, 40, 30, 20, 10]
```

With **both bounds and no stride**, the expression inside the brackets
is an ordinary ascending range. So `xs[2..-1]` is empty, while
`xs[2..-1 by 1]` counts from the second position to the last, like
`xs[2..]`. To store a range with a step, write `Range(2, 6, 2)`.

A span keeps out-of-range positions as absent values. Use [slice](#slice)
to clip the selection instead. For an infinite input choose a bounded
prefix such as `(1..oo)[..4]` or use [drop](#drop) for a suffix.

```epsil
[10, 20, 30][..4]
// ➔ [10, 20, 30, NaN]
```

A comma selects within each retained row. Each row supplies its own
length when a bound counts from the end.

```epsil
let m = [[1, 2, 3], [4, 5, 6], [7, 8, 9]]
m[.., 2]
// ➔ [2, 5, 8]
```

When compiling to JavaScript, you can sum a suffix of a numeric list
with `xs[2..] |> sum` or a column of numeric pairs with
`pairs[.., 2] |> sum`. Both can run in one loop. A short row keeps its
place in a projected column and contributes `NaN` for a missing number.
For writes, see [Updating a selection](#updating-a-selection).

### Fields and projections

One string reads a field. On a sequence of records or dictionaries, the
same selector reads that field from every row in order.

```epsil-live
let rows = [{name: "Ada", age: 36}, {name: "Grace", age: 85}]
rows["name"]
// ➔ ["Ada", "Grace"]
```

A list of field names builds a dictionary in the requested order. On a
sequence the result has one dictionary per row.

```epsil-live
let rows = [{name: "Ada", age: 36}, {name: "Grace", age: 85}]
rows[["age", "name"]]
// ➔ [{"age": 36, "name": "Ada"}, {"age": 85, "name": "Grace"}]
```

Use distinct names. Keep positions and names in separate selectors.
A plain `[]` gathers zero positions. An empty `list<string>` selects no
fields and gives an empty dictionary for each row. A dictionary of
records is a dictionary, so a single string looks up a key in it.
A missing field keeps its place, with `NaN` for a numeric field and
`missing` otherwise.

JavaScript can compile a column or a nonempty list of literal field names
when the rows share a known dictionary layout. If you project a column
from a prefix such as `rows[..3]["name"]`, make sure there are enough rows.
A short prefix can cause a compilation decline or a run-time range error.

### Collections as pipe stages

A set tests a single value for membership. On a sequence it filters,
keeping repetitions and input order. A dictionary looks up a key or
a sequence of keys. Each string is one key.

```epsil-live
[3, 4, 3] |> set(3, 5)
// ➔ [3, 3]
```

```epsil-live
let prices = {pear: 2, apple: 3}
["pear", "kiwi"] |> prices
// ➔ [2, NaN]
```

JavaScript can combine a string set filter, a price lookup and a sum in
one pass. Filter out refunds before looking up the prices so a missing
price won't make the total `NaN`.

```epsil-live
let prices = {adult: 12, child: 6}
["child", "refund", "adult", "adult"][set("child", "adult")] |> prices |> sum
// ➔ 30
```

A nonempty dictionary of functions or a tuple of functions sends the
whole input to each branch. Write an explicit function such as
`xs => take(xs, 3)` when a branch needs more arguments. To look up a
function by its key, use `d[k]`.

```epsil-live
1..10 |> {low: min, high: max, total: sum}
// ➔ {"low": 1, "high": 10, "total": 55}
```

Branches run in order and stop at the first propagated error. A bounded
lazy input within the [materialization cap](#the-materialization-cap)
is listed once for all branches. A larger pure input can be read again
by each branch. For a source with effects, bound it and use `listFrom`
first if its size cannot be established.

### Reusable orderings

`by` describes how to order elements. Use the same ordering in a pipe,
in brackets, or as the second argument of `sort` or `ordering`. The
`ordering` function returns the original positions in sorted order.

```epsil
ordering([3, 1, 2], by(_))
// ➔ [2, 3, 1]
```

Each key has its own `_` for the current element. Epsil computes all
keys once per present element, left to right, in input order. The first
key that differs decides the order. Reverse one key with
`by(_.department, reverse(by(_.name)))` or reverse the whole ordering.

Reversing an ordering keeps ties in input order. Reversing the sorted
list also reverses the ties.

```epsil
let rows = [("Alice", 2), ("Bob", 1), ("Carol", 2)]
rows |> reverse(by(_[2]))
// ➔ [("Alice", 2), ("Carol", 2), ("Bob", 1)]
```

```epsil
let rows = [("Alice", 2), ("Bob", 1), ("Carol", 2)]
rows |> by(_[2]) |> reverse
// ➔ [("Carol", 2), ("Alice", 2), ("Bob", 1)]
```

A single two-argument function compares elements. A true result or a
negative number puts the first element first. To break ties with another
key, wrap the comparison in its own `by`. Missing elements always come
last. A `NaN` key also goes last in either direction.

```epsil
[3, NaN, 1] |> reverse(by(_))
// ➔ [3, 1, NaN]
```

To find the first element with the largest magnitude, reverse the
ordering and ask for `first`. The tie between `3` and `-3` goes to `3`.

```epsil
let xs = [3, -3, 2, -2]
let rank = by(abs(_))
xs |> reverse(rank) |> first
// ➔ 3
```

JavaScript can compile this example to one scan. It can also sort by
several pure numeric keys. For example, `xs |> by(abs(_), -_)`
puts the larger number first within each magnitude. Use the interpreter
for a two-argument comparison inside `by`.

### Updating a selection

A selection in the last bracket can update a mutable list or matrix.
Use a scalar to give every selected element the same value. Use a list
to give them different values in selection order.

```epsil-live
let xs = [3, -1, 4, -1, 5, -9]
xs[_ < 0] = 0
xs[[1, 3, 5]] = [10, 20, 30]
xs
// ➔ [10, 0, 20, 0, 30, 0]
```

An integer removes one level of nesting. A span, a list of positions,
a mask, a set or a predicate retains one. Match the replacement to
each retained level, including empty or uneven rows.

```epsil-live
let m = [[1, 2, 3], [4, 5, 6], [7, 8, 9]]
m[.., 2] = 0
m[1..2, 1..2] = [[1, 0], [0, 1]]
m
// ➔ [[1, 0, 3], [0, 1, 6], [7, 0, 9]]
```

Choose each destination once. On a three-element list, positions 1 and
-3 name the same element. Reading both is legal, writing both is an error.
The selectors run before the right-hand side, so `xs[[1, 2]] = xs[[2, 1]]`
swaps two old values. With `+=` or `-=` each predicate sees the old value
once. If a position, shape or value fails validation, no selected element
changes. If a callback or another task writes the target during the update,
that write stands and the selection update fails.

JavaScript can compile these updates on a local, flat list of numbers.
Use a list of positions, a span, a boolean mask or a pure predicate.
If the list comes from a lazy operation such as a map, use `listFrom`
before updating it. The following example reads both values before
writing either of them.

```epsil-live
let ys = [1, 2, 3]
ys[[1, 2]] = ys[[2, 1]]
ys
// ➔ [2, 1, 3]
```

Use the interpreter for matrix updates and set selectors in assignments.

Earlier brackets must select one position each. Use `m[.., 2]` to update
a column. A sorted value and a field projection are read-only.
See [parallel loops](/epsil/control-flow/#parallel-loops) for accumulation.

## Nested collections

The elements of a collection are its **top-level** elements. A matrix (a list
of lists) is a collection of rows. So `count` of a matrix is its number of
rows, and `first` is its first row:

```epsil
count([[2, 3, 4], [6, 7, 9]])
// ➔ 2
```

```epsil
first([[2, 3, 4], [6, 7, 9]])
// ➔ [2, 3, 4]
```

To read one entry of a nested collection, give one index per level:

```epsil
[[2, 3, 4], [6, 7, 9]][2, 3]
// ➔ 9
```

An index that is a list or a range selects several elements, and the indices
after it read each selected element. So a range of rows followed by a column
number is a column:

```epsil
[[2, 3, 4], [6, 7, 9]][1..2, 3]
// ➔ [4, 9]
```

The [Linear Algebra](/epsil/reference/linear-algebra/) page has the
operations on vectors, matrices and tensors.

## Finite and infinite collections

A collection can be **finite** (it has a definite number of elements) or
**infinite**. `1..oo` is the positive integers, and the number sets such as
`integers`, `realNumbers` and `primes` are infinite sets.

```epsil
count(1..oo)
// ➔ +oo
```

## Lazy and eager collections

An **eager** collection has all its elements computed when it is made. The
list, set, tuple and dictionary literals are eager.

A **lazy** collection computes an element only when something reads it. A
range, `map`, `filter`, `take`, a comprehension, `cycle`, `iterate` and
`repeat` make lazy collections. Because of this, you can work with an
infinite collection when you read only a finite part of it:

```epsil
1..oo |> filter(isPrime) |> take(10) |> listFrom
// ➔ [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]
```

Only the first ten primes are computed here. The elements of a lazy
collection are computed on the first read and kept, so a second read of the
same collection does not compute them again. The kept elements are computed
again when a value they depend on changes.

**To materialize** a lazy collection, that is to compute all its elements and
make an eager collection, use [listFrom](#listfrom) or [setFrom](#setfrom):

```epsil
listFrom(1..10)
// ➔ [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
```

`takeWhile` cuts an infinite collection where a predicate first fails:

```epsil
1..oo |> takeWhile(x => x^2 < 50) |> listFrom
// ➔ [1, 2, 3, 4, 5, 6, 7]
```

The end is searched up to a limit (see
[the materialization cap](#the-materialization-cap)). When the predicate holds
for every element up to it, the call stays unevaluated.

The console operation `print` shows up to 100 elements per list, including
ranges and nested lists. An ellipsis means more elements follow. When a
program returns an infinite collection, the command line shows a shorter
preview of its first elements.

```epsil
map(x => x^2, 1..oo)
// ➔ [1, 4, 9, 16, 25, …]
```

### Use a range, not a number set, as an infinite indexed source

`integers` and the other number sets are **sets**. They have no order and no
indexes. The operations that need an indexed collection (`at`, `take`,
`drop`, `first`, `second`, `third`, `last`, `rest`, `most`) reject them with
an `incompatible-type` error. `filter` keeps the kind of its source, so
`filter(integers, x => x > 0)` is a set too.

For an infinite source that you can index and take from, use `1..oo`. To test
membership in a number set, use `in`:

```epsil
filter(1..30, x => x in primes)
// ➔ [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]
```

### The materialization cap

The engine setting `maxCollectionSize` (default `10000`) limits how many
elements a lazy collection can have when the engine changes it into a list
by itself, for example to print or evaluate a result. Such an automatic
conversion of a pure collection keeps the lazy form when the list would be larger. You can still
read the elements one at a time, and operations such as `length` still work.
An explicit conversion with `listFrom` or `setFrom` does not check the
setting. For example, `listFrom(1..20000)` makes the whole list.

A bounded result with observable effects must fit, including nested rows.
An oversized result gives `collection-size-limit`. When the size is known
in advance, the engine checks it before running element callbacks. Otherwise
effects up to the point of overflow have already happened.

```epsil
repeat(7, 3)
// ➔ [7, 7, 7]
```

```epsil
repeat(7, 20000)
// ➔ Repeat(7, 20000)
```

```epsil
length(repeat(7, 20000))
// ➔ 20000
```

The cap applies only to materialization. An operation applied to each element
of a lazy collection (such as `+` over a range) is not limited by it.

A list literal with a spread, `join` and `append` count the elements that they
add to their longest list, not the elements of that list, which already
exist. So a loop that adds to a list, such as
`for k in 1..n { out = [...out, k] }`, keeps a list in `out` whatever its
length.

## Element types

The type of a collection includes the type of its elements: `list<integer>`,
`set<string>`, `tuple<integer, string>`, `dictionary<number>`. A dictionary
with a fixed set of known keys has a record type, such as
`record{x: integer}`. A list of numbers with a known length has a vector type,
such as `vector<integer^3>`.

```epsil
(type([1, 2, 3]), type(set(1, 2)), type((1, "a")), type({x: 1}))
// ➔ (TypeFrom("vector<integer^3>"), TypeFrom("set<integer>"), TypeFrom("tuple<integer, string>"), TypeFrom("record\{x: integer\}"))
```

When the elements have different types, the element type is their union:

```epsil
type(["a", 1])
// ➔ TypeFrom("list<integer | string>")
```

In a signature, `collection` means any collection, indexed or not, finite or
infinite. `indexed_collection` means a collection that you can read by index,
such as a list, a tuple, a range or a string.

## Functions as arguments

Many operations take a function: a predicate for `filter`, `any` or
`countIf`, a key for `sort` or `groupBy`, a reducer for `reduce`. You can
write it as a function literal, `x => x > 5`, or as an expression with the
placeholder `_`, `_ > 5`:

```epsil
countIf([5, 2, 10, 18], _ > 5)
// ➔ 2
```

### Where the function goes

An operation that takes one collection and a function takes the collection
first and the function second: `filter(xs, p)`, `flatMap(xs, f)`,
`sort(xs, key)`, `reduce(xs, f, initial)`.

`map` is the exception: the function is its first argument, `map(f, xs)`.
`map` takes any number of collections and calls the function with one element
of each, so the function has the one fixed position and the collections
follow it:

```epsil
map((x, y) => x + y, [1, 2, 3], [10, 20, 30])
// ➔ [11, 22, 33]
```

`fold(f, initial, xs)` also takes its function first. It is `reduce` with the
arguments in another order.

An argument in the wrong position is an `incompatible-type` error:
`map([1, 2, 3], x => x^2)` reports that the list is not a function. When the
two arguments are in each other's place, the diagnostic says that they look
exchanged, and its fixit exchanges them.

The pipe `|>` passes a collection to the next operation, so a sequence of
operations reads from left to right. The collection fills the argument slot
the operation is missing, so the pipe is the same for both orders:
`xs |> filter(isPrime)` is `filter(xs, isPrime)`, and `xs |> map(f)` is
`map(f, xs)`. A
[comprehension](/epsil/syntax/#comprehensions) is another way to make a
filtered and transformed list:

```epsil
1..10 |> filter(isPrime) |> map(x => x^2)
// ➔ [4, 9, 25, 49]
```

```epsil
[x^2 for x in 1..10 if x % 2 == 1]
// ➔ [1, 9, 25, 49, 81]
```

See [Pipe](/epsil/operators/#pipe) for the complete rules of the pipe.
