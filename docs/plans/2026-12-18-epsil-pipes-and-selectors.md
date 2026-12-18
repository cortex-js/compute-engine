# Epsil proposal — pipes, selectors and stable ordering

Draft · 18 December 2026 · Language design for discussion

Epsil is the public target. Examples below specify proposed behavior unless
marked **existing**. An implementation can reuse MathJSON operations without
adding public MathJSON syntax. This draft makes no change to the language.

```epsil
x^2 + 2x + 1 |> x -> 1                         // 4
(1..99)[isPrime][reverse(by(_))][1..3]          // [97, 89, 83]
employees[_.active][by(_.department, -_.salary)]
readings[validRange] |> (min, mean, max)
```

Here `validRange` is a set of admissible values. Brackets select positions,
values or fields, possibly in a new order. A pipe passes a result to a stage.
A selector that describes a predicate or an ordering works in both places.

## 1. Compatibility and parsing

The baseline is [Pipe](../../src/epsil/docs/operators.md#pipe),
[At, slice, sort and ordering](../../src/epsil/docs/reference/collections.md),
[symbolic evaluation](../../src/epsil/docs/evaluation.md) and the
[Epsil language model](../EPSIL-LANGUAGE-MODEL.md).

- **Existing** — application to the whole value takes priority when the
  function accepts it. Otherwise the current element-wise rule maps a
  function or filters with a boolean result. Keep call insertion, protocol
  calls, error propagation, `~>` as a pipe alias and all existing precedences.
- **Existing** — `->` binds more tightly than `|>`. It constructs a key-value
  pair. `=>` introduces a function. Only a rule stage gives a literal pair
  the meaning below. Dictionary entries use `:` and sets use `set(...)`.
- **Existing** — `1..100[isPrime]` parses as `1..(100[isPrime])`. Write
  `(1..99)[isPrime]` for primes below 100, or use today's `1..99 |> isPrime`.
  Preserve `1..xs[i]`. This proposal adds no half-open value range.
- **Existing** — `m[i, j]` reads down two levels. Commas keep that meaning at
  every rank. Use `xs[[2, 4, 6]]` to gather three positions. Inferring the
  meaning of commas from rank would change generic code on nested lists.
- **Proposed** — recognize selector syntax only inside adjacent indexing
  brackets. Introduce `by` as a library name and a contextual stride word.
  User bindings still win in calls. No new globally reserved words.

### Binding the placeholder

In a predicate selector and each key argument of the built-in `by`, free
occurrences of `_` refer to **one element**. Repeated occurrences refer to
the same element. Thus `by(_.x + _.y, -_.z)` has two unary keys. A lambda,
a nested selector or another key introduces its own scope. Preserve explicit
function parameters and pattern wildcards such as `_x`.

In ordinary pipe calls `_` retains its meaning of **the whole input**.
Recognize a complete ordering expression, including `reverse(by(...))`,
before pipe argument insertion. Never insert the input into a key. For
example, `xs |> by(-_)` sorts descending and `xs |> reverse` reverses the
sequence. The explicit form `sort(xs, x => -x)` remains available.

### Choosing an interpretation

1. Identify literal rules before evaluating either side. Recognize the
   built-in stage constructors and literal branch containers before expanding
   call placeholders. Resolve names by binding, never by spelling alone.
2. Preserve successful ordinary calls and function stages. For a stage value
   use its kind, including a value stored in a variable. A call producing a
   stage can be bound to a name to avoid implicit argument insertion.
3. Use static information when decisive. Otherwise inspect the value once,
   without running callbacks to discover their result type or consuming a
   generator to classify it. Require explicit syntax where two meanings
   remain possible. An unresolved symbolic operation stays unevaluated.
   A known invalid combination gives a diagnostic with an explicit spelling.

Evaluate each input and stage expression once in source order, subject to the
held formula exception below. Preserve the underlying operation's effects,
laziness, absence markers and errors unless explicitly specified here.

## 2. Pipe stages

### Rewrite a formula

```epsil
x^2 + 2x + 1 |> x -> 1
a*x + b |> [a -> 2, b -> 3] |> expand
expr |> Rule(sin(_x), 0, x => x > 1)
expr |> identities |> simplify
```

A literal `p -> q` in stage position constructs `Rule(p, q)` directly, before
normal pair evaluation. A nonempty list of these pairs or rules builds one
ordered rule list. Also accept a stored `Rule` or finite collection of rules,
including a typed empty rule list as the identity. An arbitrary stored pair
has already evaluated its operands. Require an explicit rule for that case.

For a directly written formula, `e |> p -> q` means
`replaceAll(e, Rule(p, q))`. Use the existing pattern, guard, capture,
replacement evaluation and traversal rules. A list is one `replaceAll` call.
Two pipe stages perform two successive calls. Never iterate to a fixed point
implicitly. Apply a rule to the entire expression, including a list.

A **bare value binding** or a previous pipeline result supplies its value,
as in `replaceAll(evaluate(expr), r)`. This lets `let expr = x^2` followed by
`expr |> x -> 3` yield 9. An unbound symbol remains symbolic. For compound
syntax use `evaluate(k[2]) |> h -> 2` to match inside the computed element.
Use explicit `replaceAll(expr, r)` to match a bound name itself. This choice
preserves the motivating formula while making named transformations useful.
Keep the existing effect check for opaque rule variables.

### Apply several functions to one input

```epsil
1..10 |> (min, max, sum)                  // (1, 10, 55)
1..10 |> {low: min, high: max, total: sum}
```

Each branch receives the **whole** input once as a unary call, in written
order. Retain tuple positions or dictionary keys and infer their individual
result types. Stop on a propagated error. Evaluate a finite lazy input once
and share the materialized value, subject to the existing collection limit.
Reject an unbounded source requiring materialization. Branches run serially.

A nonempty tuple or dictionary of functions denotes branches. A dictionary
with other values denotes lookup. For an empty dictionary use lookup.
Use `d[k]` to retrieve a function from a dictionary of functions. Where
the value type is unknown and branching cannot be established, require
explicit lookup or explicit calls. Do not guess from the first entry.

### Other typed stages

| Input and stage | Meaning | Example |
| --- | --- | --- |
| Quantity and compatible unit expression | `unitConvert` | `2 feet \|> inches` gives `24 inches` |
| Scalar and set | Membership | `3 \|> set(2, 3, 5)` gives true |
| Indexed sequence and set | Filter by membership | `[3, 4, 3] \|> set(3, 5)` gives `[3, 3]` |
| Key and dictionary | Existing key lookup | `"pear" \|> prices` |
| Sequence of keys and dictionary | Map lookup, retaining missing positions | `["pear", "apple"] \|> prices` |
| Sortable sequence and ordering | Stable sort | `words \|> by(length)` |

Only resolved units qualify, including compound units such as `km/h`.
Use normal dimensional errors. A string key is atomic. Use explicit membership
to test a collection as a single set member. A set with interval membership
works like any other set. Integer ranges remain positional in brackets.
There is no implicit gather, slice or mask stage after a pipe.

## 3. Selectors

Given `xs = [10, 20, 30, 40, 50, 60]`, the following are acceptance examples.

| Selector | Result | Status |
| --- | --- | --- |
| `xs[-1]` | `60` | Existing |
| `xs[2..4]` | `[20, 30, 40]` | Existing |
| `xs[[3, 1, 3]]` | `[30, 10, 30]` | Existing |
| `xs[[true, false, true]]` | `[10, 30]` | Existing |
| `xs[5..7]` | `[50, 60, NaN]` | Existing |
| `xs[..3]` | `[10, 20, 30]` | Proposed |
| `xs[4..]` | `[40, 50, 60]` | Proposed |
| `xs[2..6 by 2]` | `[20, 40, 60]` | Proposed |
| `xs[.. by -1]` | `[60, 50, 40, 30, 20, 10]` | Proposed |
| `xs[_ > 40]` | `[50, 60]` | Proposed |
| `xs[set(20, 60)]` | `[20, 60]` | Proposed |

### Spans

```text
selector  = expression | span
span      = [bound] ".." [bound] ["by" step]
```

Parse `by` as a stride only after the range delimiter at the selector's
outermost level, separated by whitespace, with a following expression.
Parentheses disambiguate a bound containing a range or a call to `by`.
An ordinary complete range with no stride remains an expression, including
when stored in a variable. Extend only omitted-bound or strided forms.

For the new forms, evaluate written integer bounds and step once. Step
defaults to 1 and must be nonzero. For a sequence of length n, default to
1 through n for positive steps and n through 1 for negative steps.
Resolve a written negative endpoint i to n + i + 1 once. Walk inclusively
while the endpoint is reachable in the chosen direction, stopping before
crossing it. An incompatible direction gives an empty selection. Positions
outside 1 through n give the usual absence marker, even after normalization.
Use `slice` for clipping. For an empty input `[..]` is empty.

Preserve ordinary range semantics even for `xs[2..-1]` (an empty ascending
range). Write `xs[2..]` for the suffix. Require a known finite length for
end-relative positions, omitted ends or traversal from the end. A bounded
positive prefix such as `[..10]` needs only those positions.

### Predicates and dimensions

`xs[p]` with a unary predicate selects elements in input order using
`filter(xs, p)` semantics, including lazy evaluation and callback failures.
A set selects by membership. A bare binary function or a known nonboolean
callback is invalid. Suggest `by(f)` for sorting or `xs |> f` for mapping.
A single boolean key keeps its existing meaning. A boolean list keeps the
existing mask rule, stopping at the shorter length.

Each scalar selector removes one level. Each multi-selection retains a level
and applies remaining selectors separately to each selected element.

```epsil
let m = [[1, 2, 3], [4, 5, 6], [7, 8, 9]]
m[.., 2]                // [2, 5, 8]
m[[3, 1], [2, 3]]       // [[8, 9], [2, 3]]
m[.., _ > 5]            // [[], [6], [7, 8, 9]]
m[.., reverse(by(_))]   // sort each row descending
```

A second bracket selects on the result. For example, `m[..][2]` is row 2.
Allow ragged results. Never infer a rectangular shape from the first row.

### Fields and projections

`person[["name", "age"]]` builds a dictionary in request order.
`people["name"]` maps field lookup over records or dictionaries.
`people[["name", "age"]]` returns projected rows in source order. The same
rules apply to tables with named columns, preserving table structure where
supported. Preserve existing single-key reads, including genuine dictionary
keys. Retain missing fields as `missing`. Reject duplicate projection names.
An untyped empty list keeps its existing gather meaning.

## 4. Ordering as a value

```epsil
let alphabetic = by(_.lastName, _.firstName)
people[alphabetic]
people |> reverse(alphabetic)
employees |> by(_.department, reverse(by(_.name)))
employees |> by(_.department, -_.salary)
words |> by((a, b) => length(a) > length(b))
```

`by` constructs a reusable ordering for an element type. It requires at
least one argument. Accept unary key functions and nested orderings as
lexicographic components, or a single binary comparator using the existing
boolean or numeric convention. Use the existing sort arity rules. `by(_)`
is the identity key. Accept the ordering in `sort(xs, o)`, `ordering(xs, o)`,
`xs[o]` and `xs |> o`. The last two give the sorted value. `ordering`
continues to return the one-based permutation. Preserve string sort results.

Compute each key once per element in input order and components left to
right. Compare keys using the existing sort relation, proceeding to the
next component on equality. Keep the original position as the final
tie-breaker. Preserve sort errors and undecidable comparisons. Apply the
same finite input and materialization limits as sorting today.

`reverse(o)` swaps the compared operands of an ordering, including a
comparator. It leaves ties in input order. Double reversal restores the
ordering. A reversed composite reverses all of its components. Sequence
reversal is unchanged. No `asc` or `desc` names are needed.

```epsil
let rows = [("Alice", 2), ("Bob", 1), ("Carol", 2)]
rows |> reverse(by(_[2]))    // Alice, Carol, Bob
rows |> by(_[2]) |> reverse  // Carol, Alice, Bob
```

For ordinary finite numeric keys, negation is a concise alternative.
Use reversed orderings for strings, composite keys or custom comparisons.

## 5. Assignment through selections

Extend existing assignable paths rooted in mutable bindings to positional
lists, spans, masks, sets and predicates on writable lists and matrices.
Keep the current scalar assignment rules. Sorting, symbolic matching and
field projections produce values and are read-only in this draft.

```epsil
xs[_ < 0] = 0
xs[[1, 3, 5]] = [10, 20, 30]
m[.., 2] = 0
m[1..2, 1..2] = [[1, 0], [0, 1]]
```

1. Resolve the target and selectors once, left to right. Capture the original
   selected paths and values before writes. Resolve negative aliases first.
2. Reject absent destinations and repeated paths, including `xs[[1, -3]]`
   for a three-element list. A repeated read remains legal. Rejecting
   duplicates avoids choosing between last-write-wins and accumulation.
3. Evaluate the RHS once. Broadcast a scalar to all selected leaves, or
   require a collection matching the selection shape at each retained
   dimension. An empty selection accepts a scalar or a matching empty shape.
4. Validate all results before committing any selected write. On failure
   leave the selected storage unchanged. This guarantee covers the writes
   performed by the assignment alone. Apply existing ownership and effect
   checks to callbacks and RHS evaluation. Reject conflicting writes to the
   target while resolving the update.
5. Support existing compound assignment operators under the same rules,
   computing from captured values. For example, `xs[_ < 0] += 10` tests
   each original value once. Swapping with `xs[[1, 2]] = xs[[2, 1]]`
   reads both old values before either write.

## 6. Extensions with separate design dependencies

These are part of the proposal for discussion. They can follow the core
without reserving ambiguous spellings in today's programs.

| Form | Recommended meaning | Dependency or alternative |
| --- | --- | --- |
| `expr[pattern(sin(_x))]` | Return matching subexpressions, including a matching root, in preorder, preserving duplicates and descending into matches | Reuse held rule patterns and the same formula boundary as rewriting. Use an explicit constructor to distinguish function names. |
| `xs[pattern(p)]` | Retain elements matching the whole pattern | Sequence input selects at one level. Use an explicit held expression for tree traversal. |
| `xs[integer]` | Select values satisfying a type test | Require an unambiguous type value. Respect shadowing and use a predicate otherwise. |
| `x \|> real` | Apply a defined explicit conversion | Require a type value and a specified conversion, including failure and precision rules. Never infer rounding or reinterpret an annotation as a cast. |
| `f \|> g` with two functions | Compose as `x => g(f(x))` | Only when ordinary application is provably impossible and unary signatures compose. Keep explicit lambdas for unknown signatures. |
| `min(xs, by(f))`, `max(xs, by(f))` | Return an original element, taking the first on ties | Check existing overloads and alignment with `minBy` and `maxBy` before adoption. |
| `top(xs, n, o)` | First n elements in order o | Start with `take(sort(xs, o), n)`. Add a dedicated operation only if a bounded selection algorithm warrants it. |

Defer implicit solving, differentiation, numeric pipe indices, bare binary
predicate sorting, bare operator values and rank-dependent comma
indexing. Their meanings overlap existing or equally plausible uses.

## 7. Delivery and verification

1. **Epsil first.** Implement rule literals, predicate selection and stable
   orderings with parser, scope, type and effect tests. Lower to existing
   operations where semantics match. `by` needs a distinguishable value
   that can survive a binding. A key list with direction per key is enough
   for mixed orders. Do not encode it as the permutation from `ordering`.
2. Add spans, dimensional selection and assignment through selections.
   Preserve the difference between a gathered list of positions and a
   clipped slice. Share path resolution between reads and writes.
3. Add projections, lookup, set and unit stages and branch containers.
   Keep each independently testable. Section 6 can proceed separately.
4. For each increment check formatting and parse round trips, diagnostics,
   hover and completion, interpreter and asynchronous execution, and the
   user-facing Epsil guides. Preserve generated MathJSON where possible.
   No new public MathJSON operator or LaTeX spelling is required. If a
   compiler cannot establish the semantics or result shape, decline and
   use the interpreter under the [compilation model](../COMPILATION-MODEL.md).

Use the examples above as acceptance cases. Include these boundary checks
before enabling each feature.

| Area | Regression check |
| --- | --- |
| Parsing | `1..xs[i]` keeps its tree. `x \|> x -> 1 \|> f` has two stages. A local function named `by` receives ordinary call arguments. |
| Dispatch | `xs \|> take(_, 2)` still fills the whole-input slot. `xs \|> by(_[2])` binds the element. Test typed and untyped parameters and empty inputs. |
| Rules | Compare direct formulas, bound formulas, guarded rules, stored rules and two successive stages with explicit calls. Confirm dictionary pairs retain their meaning. |
| Selection | Compare `(1..99)[isPrime]` with `1..99 \|> isPrime` including all 25 primes. Cover zero step, empty spans, missing positions, short masks and ragged rows. |
| Ordering | Check duplicate keys, string keys, mixed directions, comparator errors, empty sequences, key call counts and equality with gathering the permutation for lists. |
| Assignment | Reject duplicate aliases, shape mismatch and an error at the final leaf without an earlier write. Check self-swaps and empty selections. |
| Other stages | Check a missing lookup key, a scalar string key, incompatible units, a shadowed unit, a failing branch and a counted lazy source consumed just once. |
