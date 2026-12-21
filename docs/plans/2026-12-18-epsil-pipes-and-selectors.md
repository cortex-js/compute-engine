# Epsil proposal — pipes, selectors and stable ordering

Status: implemented. One rule differs from this plan: a string after the
pipe is a unit stage (`90 s |> "min"` gives `1.5 min`); see
`src/epsil/docs/pipelines.md`, which states the rules in force.

Draft · 18 December 2026 · Language design for discussion

Epsil is the public target. Examples below specify proposed behavior unless
marked **existing**. The implementation lowers to existing MathJSON operators,
some with a wider signature, and adds one library operator, `By`
([section 4](#4-ordering-as-a-value)). It adds no LaTeX spelling. This draft
makes no change to the language.

```epsil
x^2 + 2x + 1 |> x -> 1                             // 4
(1..99)[isPrime][reverse(by(_))][1..3]             // [97, 89, 83]
employees[_.active][by(_.department, -_.salary)]   // Di, Ada, Ed, Bo
readings[validValues] |> (min, mean, max)          // (12, 15, 18)
```

Here `validValues` is a set of admissible values, `interval(0, 100)`. The
data of the examples is in [section 7](#acceptance-data). Brackets select
positions, values or fields, possibly in a new order. A pipe passes a result
to a stage. A selector that describes a predicate or an ordering works in
both places.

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
  pair, and the key must be a string. `=>` introduces a function. A bare name
  before `->`, outside a call argument or a list, is the wrong-arrow error
  `mapsto-arrow-expected`, with a fixit to `=>`. Today
  `x^2 + 2x + 1 |> x -> 1` and `let r = x -> 1` are both this error.
  Dictionary entries use `:` and sets use `set(...)`.
- **Proposed** — in stage position only, a literal `p -> q` is a rule
  ([section 2](#rewrite-a-formula)). The wrong-arrow error stays there for a
  left side that is a parenthesized list of names or a typed parameter
  (`(x, y) -> e`, `(n: integer) -> e`), and everywhere outside stage
  position. A warning takes its place for the typo `xs |> x -> x^2`
  ([Held input](#held-input)).
- **Existing** — `1..100[isPrime]` parses as `1..(100[isPrime])`. Write
  `(1..99)[isPrime]` for primes below 100, or use today's `1..99 |> isPrime`.
  Preserve `1..xs[i]`. This proposal adds no half-open value range.
- **Existing** — `m[i, j]` reads down two levels. Commas keep that meaning at
  every rank. Use `xs[[2, 4, 6]]` to gather three positions. Inferring the
  meaning of commas from rank would change generic code on nested lists.
- **Proposed** — recognize selector syntax only inside adjacent indexing
  brackets. Introduce `by` as a library name and a contextual stride word.
  User bindings still win in calls. No new globally reserved words.
- **Changed** — the following existing readings change.
  - `people["lastName"]` on a list of records gives the list of the fields,
    where it gives `missing` today
    ([Fields and projections](#fields-and-projections)).
  - Inside a pipe stage, a compound selector binds its own `_`.
    `xs |> _[length(_)]` gives the last element
    today; write `xs |> x => x[length(x)]`
    ([Binding the placeholder](#binding-the-placeholder)).
  - A pipe into a unit gets a meaning: `2 feet |> inches` is the unevaluated
    call `inches(2 ft)` today.

  A pipe into a tuple, a dictionary or a set is an `incompatible-type` error
  today, so those stages change no valid program.

### Binding the placeholder

A free `_` belongs to the innermost construct around it that binds one:

1. a key argument of the built-in `by`: `_` is **one element**;
2. a compound selector in brackets, where `_` denotes one element of the
   indexed value and the selector is a predicate, or a standalone `_`
   selector when no enclosing pipe placeholder is available;
3. a function literal, an operator-written pipe stage or a call stage, with
   today's meaning.

Repeated occurrences in one binder refer to the same element. Thus
`by(_.x + _.y, -_.z)` has two unary keys. A function literal, a nested
selector or another key starts its own scope. When the entire selector is
`_` (ignoring redundant parentheses) and an enclosing pipe would bind it
under today's rules, preserve that binding. This includes calls within a
stage. Write `xs[x => x]` for an explicit identity predicate. A call to
`At` introduces no selector scope. Preserve explicit function parameters
and pattern wildcards such as `_x`.

| Expression | Reading |
| --- | --- |
| `xs[_ > 2]` | The predicate `e => e > 2` |
| `xs[_]` outside a pipe | The identity predicate `e => e`: valid for boolean elements, otherwise the diagnostic of a nonboolean predicate |
| `2 \|> xs[_]` and `2 \|> abs(xs[_])` | Read `xs[2]` and `abs(xs[2])` respectively |
| `xs[ys[_]]` outside a pipe | The inner bracket binds `_`: `ys[e => e]` is evaluated first, and its value is the selector of `xs`. Write `xs[e => ys[e]]` to test each element of `xs` |
| `xs \|> _[_ > 2]` | `x => x[e => e > 2]`: the first `_` is the stage parameter, the second is the element. For `[1, 2, 3, 4]` it gives `[3, 4]`, as today's mask reading does |
| `xs \|> At(_, _ > 2)` | Existing: both are the piped value, `At(xs, xs > 2)` |
| `xs \|> f(_[_ > 0])` | `f(xs[e => e > 0])`: the first `_` is the piped value |

In ordinary pipe calls `_` retains its meaning of **the whole input**.
Recognize a complete ordering expression, including `reverse(by(...))`,
before pipe argument insertion. Never insert the input into a key. For
example, `xs |> by(-_)` sorts descending and `xs |> reverse` reverses the
sequence. The explicit form `sort(xs, x => -x)` remains available.

### Choosing an interpretation

1. Identify known rule stages before evaluating either side. Recognize the
   built-in stage constructors and literal branch containers before expanding
   call placeholders. The built-in stage constructors are `by(...)`,
   `Rule(...)`, and `reverse(o)` where `o` is written as `by(...)` or another
   reversed ordering, or is known to have type `expression<By>`. Inside them `_` is never the piped value. Resolve names
   by binding, never by spelling alone: a user binding of `by`, `Rule` or
   `reverse` turns the exemption off for that name.
2. Preserve successful ordinary calls and function stages. For a stage value
   use its kind, including a value stored in a variable. A call producing a
   stage can be bound to a name to avoid implicit argument insertion.
3. Use static information when decisive. Otherwise inspect the value once,
   without running callbacks to discover their result type or consuming a
   generator to classify it. Require explicit syntax where two meanings
   remain possible. An unresolved symbolic operation stays unevaluated.
   A known invalid combination gives a diagnostic with an explicit spelling.

Evaluate each input and stage expression once: the input first, then the
stages in source order. A known rule stage can hold its input
([Held input](#held-input)). Preserve the
underlying operation's effects, laziness, absence markers and errors unless
explicitly specified here.

## 2. Pipe stages

### Rewrite a formula

```epsil
x^2 + 2x + 1 |> x -> 1                    // 4
a*x + b |> [a -> 2, b -> 3] |> expand     // 2x + 3
sines |> Rule(sin(_x), 0, x => x > 1)     // sin(1)
trig |> identities |> simplify            // 1
```

A literal `p -> q` in stage position constructs `Rule(p, q)` directly, before
normal pair evaluation. A nonempty list of these pairs or rules builds one
ordered rule list. Also accept a stored `Rule` or finite collection of rules,
including a typed empty rule list as the identity. An arbitrary stored pair
has already evaluated its operands. Require an explicit rule for that case.

A **known rule stage** is identifiable without executing code. It is a
literal pair in stage position, a built-in `Rule` call, a nonempty literal
list of known rules, or a stage with a declared or inferred type that
guarantees a rule or finite collection of rules. This includes a variable
or parameter of type `expression<Rule>`. A literal pair in such a list is
converted directly, even alongside a stored rule. Use the type at the
source location, before optimization or inlining. A union admitting a
function as well as a rule is dynamic.

Use the existing `replaceAll` pattern, guard, capture, replacement evaluation
and traversal rules. A list is one call. Two stages perform two successive
calls. Never iterate to a fixed point implicitly. Apply the rule to the
entire expression, including a list. Keep the existing effect check for
opaque rule variables.

#### Held input

A known rule stage takes a formula. Follow the CE convention for a position
that expects an expression. A single bound symbol can supply its value.
Here this applies both to the input formula and to a name supplying a rule.
It does not substitute the names inside a compound formula or the pattern
of `Rule`. Ignore redundant grouping parentheses before classifying either
side. The examples use `let k = [h^2, 3h]`.

| Input of a known rule stage | Matched against | Example |
| --- | --- | --- |
| A bare name with a value, including a parameter | Its value, as `replaceAll(Evaluate(name), r)` | After `let expr = x^2`, both `expr \|> x -> 3` and `(expr) \|> x -> 3` give `9` |
| A bare name with no value | The symbol | `x \|> x -> 3` gives `3` |
| A previous pipeline, including a grouped pipe | Its result | `(k[2] \|> identity) \|> h -> 2` gives `6` |
| Any other expression, including a call, index or member access | The formula as written, as in `replaceAll(e, r)` | `k[2] \|> h -> 2` gives `3h`. `Evaluate(k[2]) \|> h -> 2` gives `6` |

Use `Hold` to retain quoted syntax, `ReleaseHold` to splice one layer of
syntax and `Evaluate` to insert a computed value. Use explicit
`replaceAll(name, r)` to match a bound name itself.

```epsil
let x = 5
let r = Rule(x, 3)
x^2 + 1 |> x -> 3                 // 10
(x^2 + 1) |> r                    // 10
Evaluate(x^2 + 1) |> r            // 26
Hold(x^2) |> r                    // Hold(3^2)
let p = Hold(x^2)
ReleaseHold(p) |> r               // 9
```

A **dynamic stage** takes the evaluated input first. If only its run-time
value reveals a rule, apply it to that value without re-evaluating the
input. For example, when `chooseStage()` can return either a function or
a rule, `tick() + x |> chooseStage()` runs `tick()` once before
`chooseStage()`. With the bindings above, `x^2 + 1 |> chooseStage()`
gives 26 when the dynamic stage returns `r`. Narrowing its declared result
to a rule makes the stage known and gives 10. Use explicit
`replaceAll(e, chooseStage())` to request a formula independently of type.

Warn about a possible `=>` typo for a bare-name pattern only if the name
provably cannot match the actual target. Offer a fix to `=>` and keep the
rule meaning. Warn for `[1, 2, 3] |> x -> x^2`. Numeric type alone proves
nothing about the syntax of a held expression. Suppress the warning for
`x^2 + 1 |> x -> 3` even when `x` is numeric, and for a bound input,
escape or prior stage whose content is unknown.

### Apply several functions to one input

```epsil
1..10 |> (min, max, sum)                     // (1, 10, 55)
1..10 |> {low: min, high: max, total: sum}   // {low: 1, high: 10, total: 55}
```

Each branch receives the **whole** input once as a unary call. The
element-wise rule of a function stage does not apply inside a branch:
`xs |> (isPrime, length)` calls `isPrime(xs)` and `length(xs)`, where
`xs |> isPrime` alone filters. Retain tuple positions or dictionary keys and
infer their individual result types. Branches run serially.

A branch is an expression whose value is a function of one parameter: a
function name, a function literal, or a call that returns a function. It is
evaluated as an ordinary expression, with no argument insertion and no `_`
for the piped value. Write `xs => take(xs, 3)`, not `take(_, 3)` or
`take(3)`. A rule, an ordering, a set, a unit or a nested container is not a
branch.

The order of the branches is the written order for a literal container. For
a stored tuple it is the position. For a stored dictionary it is the order of
`keys(d)`: the order of insertion, where a replaced key keeps its place
(existing).

When a branch gives a propagated error, the later branches do not run, and
the stage gives that error alone, not a container that holds it.

Evaluate the input expression once before the branches. Apply the existing
[materialization cap](../../src/epsil/docs/reference/collections.md#the-materialization-cap)
and source-size rules. Materialize a finite lazy sequence within the cap
once for all branches. Beyond the cap or for an unbounded source, share
only a pure, replayable sequence. Each branch may enumerate it anew. Do
not promise caching or retain an unbounded prefix. A branch that needs
the entire sequence has the same limits as a direct call.

If the source is effectful or single-pass and safe materialization cannot
be established within the cap, reject the fan-out before consuming it or
invoking a branch. Suggest explicitly bounding and materializing the input.
Do not probe an effectful generator to decide whether it fits.

A nonempty tuple or dictionary whose entries are all functions denotes
branches. An empty tuple is an error. A tuple with a nonfunction entry
is an error that names the entry. A dictionary with any other value denotes
lookup, as an empty dictionary does.
Use `d[k]` to retrieve a function from a dictionary of functions. Static
types decide where they can. Otherwise the run-time value decides: check
every entry, never only the first. When an entry is an unresolved symbol,
the stage stays unevaluated; write explicit lookup or explicit calls.

### Other typed stages

| Input and stage | Meaning | Example |
| --- | --- | --- |
| Quantity and compatible unit expression | `unitConvert` | `2 feet \|> inches` gives `24 in` |
| Scalar and set | Membership | `3 \|> set(2, 3, 5)` gives true |
| Indexed sequence and set | Filter by membership | `[3, 4, 3] \|> set(3, 5)` gives `[3, 3]` |
| Key and dictionary | Key lookup, as `d[k]` | `"pear" \|> prices` gives `2` |
| Sequence of keys and dictionary | Map lookup, retaining missing positions | `["pear", "kiwi"] \|> prices` gives `[2, NaN]` |
| Sortable sequence and ordering | Stable sort | `words \|> by(length)` gives `["fig", "pear", "kiwi", "apple"]` |

A stage is a unit expression when it is a unit name, or a product, a
quotient or an integer power of unit names (`km/h`, `m/s^2`), and no binding
shadows any of the names. A string is not a unit stage. The unit reading
takes priority over the unevaluated call that a free name gives today. Use
normal dimensional errors. A number with no unit is not a quantity:
`2 |> inches` is a diagnostic that names `2 inches`, because a conversion
never attaches a unit.

A string key is atomic. Use explicit membership to test a collection as a
single set member. A set with interval membership works like any other set.
Integer ranges remain positional in brackets. There is no implicit gather,
slice or mask stage after a pipe.

## 3. Selectors

Given `xs = [10, 20, 30, 40, 50, 60]`, the following are acceptance examples.

| Selector | Result | Status |
| --- | --- | --- |
| `xs[-1]` | `60` | Existing |
| `xs[2..4]` | `[20, 30, 40]` | Existing |
| `xs[[3, 1, 3]]` | `[30, 10, 30]` | Existing |
| `xs[[true, false, true]]` | `[10, 30]` | Existing |
| `xs[5..7]` | `[50, 60, NaN]` | Existing |
| `xs[2..-1]` | `[]`, with the warning `range-empty` | Existing |
| `xs[-1..-3]` | `[]`, with the warning `range-empty` | Existing |
| `xs[..3]` | `[10, 20, 30]` | Proposed |
| `xs[4..]` | `[40, 50, 60]` | Proposed |
| `xs[-2..]` | `[50, 60]` | Proposed |
| `xs[..-2]` | `[10, 20, 30, 40, 50]` | Proposed |
| `xs[2..6 by 2]` | `[20, 40, 60]` | Proposed |
| `xs[2..-1 by 1]` | `[20, 30, 40, 50, 60]` | Proposed |
| `xs[-1..-3 by -1]` | `[60, 50, 40]` | Proposed |
| `xs[..1 by -1]` | `[60, 50, 40, 30, 20, 10]` | Proposed |
| `xs[_ > 40]` | `[50, 60]` | Proposed |
| `xs[set(20, 60)]` | `[20, 60]` | Proposed |

### Spans

```text
selector  = expression | span
span      = ".." [bound] | bound ".." | [bound] ".." bound "by" step
```

A stride requires a written upper bound (the endpoint after `..`, even
when stepping down). Recognize `by` only after a complete bound at the
outermost selector level, with whitespace before it and a following step
expression. Thus `xs[..1 by -1]` reverses the sequence. In `xs[1.. by - 1]`
and `xs[1..by - 1]`, `by` starts the bound in both cases. With `let by = 4`
both select positions 1 through 3. Likewise `xs[.. by -1]` uses the bound
`by - 1`. If that name is unbound, suggest `xs[..1 by -1]` for reversal.
Parentheses disambiguate a bound containing a range or a call to `by`. A span is a
selector, not an expression: `xs[(2..6 by 2)]` is a syntax error whose message names
`xs[2..6 by 2]` and `Range(2, 6, 2)`. An ordinary complete range with no
stride remains an expression, including when stored in a variable. Extend
only omitted-bound or strided forms.

For the new forms, evaluate written integer bounds and step once. Step
defaults to 1 and must be nonzero. For a sequence of length n, default to
1 through n for positive steps. With a negative step an omitted start
is n. The endpoint after `..` is mandatory for either explicit stride.
Resolve a written negative endpoint i to n + i + 1 once. Walk inclusively
while the endpoint is reachable in the chosen direction, stopping before
crossing it. An incompatible direction gives an empty selection. Positions
outside 1 through n give the usual absence marker, even after normalization.
Use `slice` for clipping. For an empty input `[..]` is empty.

Preserve ordinary range semantics even for `xs[2..-1]` (an empty ascending
range). For this empty ascending range, supplement `range-empty` with a
suggestion to use `xs[2..]` if the suffix was intended. A stride changes the
reading of a negative endpoint: `xs[2..-1]` is empty and `xs[2..-1 by 1]` is
the suffix. This is intended, and the formatter never removes a written
`by 1`. Require a known finite length for end-relative positions, omitted
ends or traversal from the end. A bounded positive prefix such as `[..10]`
needs only those positions.

A bound or a step that is provably not an integer (`xs[1.5..]`, `by 0.5`, a
range as in `xs[(1..2)..]`) is an error, and so is a zero step. The error is
static when the value is a literal. A bound, a step or a length that cannot
be decided (an unknown `n` in `xs[n..]`, a symbolic collection) leaves the
selection unevaluated, as `At` does for an index it cannot decide. A form
that needs the length of a provably infinite collection (`(1..oo)[4..]`,
`(1..oo)[..1 by -1]`) is an error that names `drop` or an explicit end.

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
m[.., reverse(by(_))]   // [[3, 2, 1], [6, 5, 4], [9, 8, 7]]
```

A second bracket selects on the result. For example, `m[..][2]` is row 2.
Allow ragged results. Never infer a rectangular shape from the first row.

### Input kinds

A selector gives what the operation it stands for gives on that input: `At`
for a span, an index list or a mask, `filter` for a predicate or a set,
`sort` for an ordering.

| Input | Span, index list, mask | Predicate, set | Ordering |
| --- | --- | --- | --- |
| List | List | As `filter` | List |
| Range, other finite indexed collection | List. Existing: `(1..10)[2..3]` is `[2, 3]` | As `filter` | List, as `sort` |
| String | List of characters. Existing: `"banana"[2..4]` is `["a", "n", "a"]` | String, as `filter`: `"banana"[_ != "a"]` is `"bnn"` | String, as `sort`: `"banana"[by(_)]` is `"aaabnn"` |
| Tuple | List. Existing: `(10, 20, 30)[2..3]` is `[20, 30]` | Error, as `filter` | Error, as `sort` |
| Set | Error: a set is not indexed | Set, as `filter` | Error: a set is not indexed |
| Dictionary, record | Error. A list of keys is a projection ([Fields and projections](#fields-and-projections)) | Error | Error |
| Infinite indexed collection | A bounded positive prefix only | As `filter`, lazy | Error, as `sort` |

### Fields and projections

```epsil
let person = people[1]
person[["age", "lastName"]]   // {age: 85, lastName: "Hopper"}
people["lastName"]            // ["Hopper", "Turing", "Lovelace", "Hopper"]
people[["lastName", "age"]]   // [{lastName: "Hopper", age: 85}, …]
```

`person[["age", "lastName"]]` builds a dictionary in request order.
`people["lastName"]` maps field lookup over a list, or another indexed
sequence, of records or dictionaries. `people[["lastName", "age"]]` returns
projected rows in source order.

Field mapping applies to an indexed sequence only. On a dictionary or a
record a string is always a key read, also in a dictionary of records, so
the data never picks the meaning. This changes one existing result:
`people["lastName"]` on a list gives `missing` today. Preserve every other
single-key read. Retain a missing field as the absent value of its type, as
`field` and `At` do: `NaN` for a numeric field, `missing` otherwise. Reject
duplicate projection names. An index list that mixes strings and integers
(`xs[[1, "a"]]`) is an error. An untyped empty list keeps its existing
gather meaning.

## 4. Ordering as a value

```epsil
let alphabetic = by(_.lastName, _.firstName)
people[alphabetic]                                   // Dana, Grace, Ada, Alan
people |> reverse(alphabetic)                        // Alan, Ada, Grace, Dana
employees |> by(_.department, reverse(by(_.name)))   // Di, Cy, Ada, Ed, Bo
employees |> by(_.department, -_.salary)             // Cy, Di, Ada, Ed, Bo
words |> by((a, b) => length(a) > length(b))         // apple, pear, kiwi, fig
```

`by` constructs a reusable ordering for an element type. It requires at
least one argument. Accept unary key functions and nested orderings as
lexicographic components, or a single binary comparator using the existing
boolean or numeric convention. Use the existing sort arity rules. `by(_)`
is the identity key. Accept the ordering in `sort(xs, o)`, `ordering(xs, o)`,
`xs[o]` and `xs |> o`. The last two give the sorted value. `ordering`
continues to return the one-based permutation. Preserve string sort results.

`by` is the Epsil spelling of a new standard library operator, `By`, as
every Epsil library name is the spelling of an operator
(`src/epsil/library-names.ts`). `By` holds its arguments. Its value has the
type `expression<By>`, as a rule has the type `expression<Rule>`. Use that
type for a parameter (`o: expression<By>`), for hover and for static
dispatch. `sort` and `ordering` add it to the types of their `order`
argument, and `reverse` gains the overload
`(expression<By>) -> expression<By>`.

Holding the arguments lets `By` bind placeholders. Resolve the key and
comparator functions once when constructing the ordering, with the same
lexical bindings and capture rules as ordinary Epsil functions. For example,
after `let o = by(f)`, sorting with `o` uses the function supplied at
construction. If it closes over a variable, later changes have exactly
the effect they would have on a direct call of that closure.

Keep the written grouping and print `reverse(by(a, b))` compactly.
Serialization must preserve behavior on a round trip. A runtime ordering
can store a direction per component. Flatten nested keys for comparison
and toggle directions for reversal without recursively rewriting a reversed
key. Thus `reverse(by(a, b))` and `by(reverse(by(a)), reverse(by(b)))`
induce the same order. This equivalence imposes no new structural equality
rule. A stored ordering works in `reverse(o)` just like a literal one.

Compute each key once per present element in input order and components left
to right. Compare keys using the existing sort relation, proceeding to the
next component on equality. Keep the original position as the final
tie-breaker. Preserve sort errors and undecidable comparisons. Apply the
same finite input and materialization limits as sorting today.

Absence is outside the ordering, as in sorting today. An absent element
(`missing`) sorts last, and no key or comparator is called for it. An element
with a `NaN` key, and a `NaN` element under a comparator, sort last too.
This holds in both directions: `reverse(o)` reverses the order of the
present elements only, so `[3, NaN, 1] |> reverse(by(_))` is `[3, 1, NaN]`.
In a composite, the rule applies to each component in turn.

`reverse(o)` swaps the compared operands of an ordering, including a
comparator. It leaves ties in input order. Double reversal restores the
ordering. A reversed composite reverses all of its components. Sequence
reversal is unchanged. No `asc` or `desc` names are needed.

A numeric comparator ties on zero, or on a `NaN` result as in existing
sorting. A boolean comparator `c` puts `a` first when `c(a, b)` is true.
When it is false and a later component could break a tie, test `c(b, a)`.
A true result puts `b` first. Two false results advance to the next
component. For example, `by(by((a, b) => a.age < b.age), _.name)` uses
the name only for equal ages. Apply reversal before these tests and
propagate callback failures on either call. The last component can use
today's stable sort without the extra call. A non-strict comparator such
as `<=` can answer true in both directions. In that case the relative
order is unspecified.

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
let xs = [3, -1, 4, -1, 5, -9]
xs[_ < 0] = 0                     // xs is [3, 0, 4, 0, 5, 0]
xs[[1, 3, 5]] = [10, 20, 30]      // xs is [10, 0, 20, 0, 30, 0]
let m = [[1, 2, 3], [4, 5, 6], [7, 8, 9]]
m[.., 2] = 0                      // m is [[1, 0, 3], [4, 0, 6], [7, 0, 9]]
m[1..2, 1..2] = [[1, 0], [0, 1]]  // m is [[1, 0, 3], [0, 1, 6], [7, 0, 9]]
```

A selection write lowers as a scalar write does: `xs[s…] = v` is
`Assign(xs, ReplaceAt(xs, s…, v))`, and `xs[s…] += e` is
`AddTo(At(xs, s…), e)`. `ReplaceAt` accepts the selectors of this section.

Only the last bracket of a path may hold a multi-selection. The brackets
before it hold scalar selectors, as in `m[1][2] = 9` today. So
`xs[_ > 0][1] = 0` and `m[..][2] = v` are static errors: the first bracket
gives a value, not a place. Write `m[.., 2] = v`.

The target is a list or a matrix. A string, a tuple, a set, a dictionary, an
array and a lazy collection keep today's scalar rules, and a multi-selection
write to one of them is a static error.

The following steps govern ordinary assignments. Parallel accumulation
has separate rules below.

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
   checks to callbacks and RHS evaluation. From the capture of step 1 to the
   commit, a write to the root binding by anything else (a selector
   callback, the RHS, another task while the assignment is suspended) is a
   conflict, whether or not it touches a selected path. The effect checker
   reports it statically where it can see the write. Otherwise it is a
   run-time error at the commit: the assignment writes nothing, and the
   other write stands.
5. Support existing compound assignment operators under the same rules,
   computing from captured values. For example, `xs[_ < 0] += 10` tests
   each original value once. Swapping with `xs[[1, 2]] = xs[[2, 1]]`
   reads both old values before either write.

### Parallel accumulation

In a later increment, allow `+=` and `-=` on outer lists in `parallel for`
with positional selectors (index lists, spans and masks). Reject `=` with
`parallel-outer-write`. A predicate or set selector reads the accumulator
and is rejected with `parallel-accumulator-read`.

Resolve positions against the fixed shape at loop entry. Within one update,
validate the entire selection and contribution shape and reject duplicate
destinations before emitting contributions. Across passes, overlapping
positions are legal. For example, with eleven initial zeros,

```epsil
parallel for i in 1..10 {
  xs[[i, i + 1]] += [1, 1]
}
// xs is [1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1]
```

Each position receives contributions through the existing scalar reduction
mechanism. Passes never read and overwrite a captured accumulator value.
Permitted contributions are exempt from the root-binding conflict check.
Other writes remain subject to the existing parallel and conflict rules.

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
| `table[["name", "age"]]` on a table with named columns | Project the columns and keep the table structure | Needs a table type. Epsil has none today: a list of records is the nearest, and it follows [Fields and projections](#fields-and-projections). |

Defer implicit solving, differentiation, numeric pipe indices, bare binary
predicate sorting, bare operator values and rank-dependent comma
indexing. Their meanings overlap existing or equally plausible uses.

## 7. Delivery and verification

Deliver independently usable Epsil increments in this order. Lower to
existing operations where semantics match.

1. Rule literals, known rule bindings and dynamic rule stages.
2. Predicate and set selection, including placeholder scope.
3. First-class orderings and stable reversal with `By` from section 4.
4. Open-ended spans and strides, keeping gathers distinct from clipping.
5. Projections, dictionary lookup, set membership stages and unit conversion.
6. Tuple and dictionary fan-out within the existing collection limits.
7. Sequential selection assignments, sharing path resolution with reads.
8. Parallel selection accumulation.

Section 6 can proceed independently. For each increment check parsing,
formatting and serialization round trips, scope, types, effects, diagnostics,
hover and completion, synchronous and asynchronous evaluation, and the
guides below. Preserve generated MathJSON where possible. Only `By` needs a
new public MathJSON operator. No LaTeX spelling is required. If a compiler
cannot establish the semantics or result shape, decline and use the
interpreter under the [compilation model](../COMPILATION-MODEL.md).

These pages state a contract that an increment changes. Update each one in
the same change as the behavior.

| Page | What changes |
| --- | --- |
| `src/epsil/docs/operators.md` | Pipe: the stage kinds, "the two readings of `_`", "A tuple, a string, a set and a dictionary are always one value", and the wrong-arrow paragraph of the function literals |
| `src/epsil/docs/reference/core.md` | `replaceAll` ("in Epsil `->` builds a dictionary entry, which is not a rule") and `Rule` |
| `src/epsil/docs/reference/collections.md` | `At`, `replaceAt`, `sort`, `ordering`, `reverse`, and the new `by` |
| `src/epsil/docs/evaluation.md` | "Asking for a value explicitly": the held input of a rule stage |
| `~/dev/cortexjs.io/docs/compute-engine/` | The pages that describe `At`, `ReplaceAt`, `Sort`, `Ordering`, `Reverse` and the new `By` |

### Acceptance data

Use the examples above as acceptance cases. Each one gives its expected
value in a comment or in its sentence. A result written as a list of names
stands for the list of those rows. The examples use this data.

```epsil
let employees = [
  {name: "Ada", department: "Eng", salary: 120, active: true},
  {name: "Bo", department: "Ops", salary: 90, active: true},
  {name: "Cy", department: "Eng", salary: 150, active: false},
  {name: "Di", department: "Eng", salary: 130, active: true},
  {name: "Ed", department: "Ops", salary: 95, active: true}
]
let people = [
  {firstName: "Grace", lastName: "Hopper", age: 85},
  {firstName: "Alan", lastName: "Turing", age: 41},
  {firstName: "Ada", lastName: "Lovelace", age: 36},
  {firstName: "Dana", lastName: "Hopper", age: 50}
]
let readings = [12, 250, 18, -4, 15]
let validValues = interval(0, 100)
let words = ["pear", "fig", "apple", "kiwi"]
let prices = {pear: 2, apple: 3}
let sines = sin(1) + sin(2) + sin(3)
let trig = sin(t)^2 + cos(t)^2
let identities = [Rule(sin(_x)^2, 1 - cos(_x)^2)]
```

### Boundary checks

Include these boundary checks before enabling each feature.

| Area | Regression check |
| --- | --- |
| Parsing | `1..xs[i]` keeps its tree. `x \|> x -> 1 \|> f` has two stages. A local function named `by` receives ordinary call arguments. `xs \|> (x, y) -> x + y` keeps `mapsto-arrow-expected`. `[1, 2, 3] \|> x -> x^2` warns. A held numeric expression containing `x` does not. With `let by = 4`, both `xs[1.. by - 1]` and `xs[1..by - 1]` select positions 1 through 3, also after formatting. `xs[(2..6 by 2)]` is a syntax error. |
| Dispatch | `xs \|> take(_, 2)` still fills the whole-input slot. `xs \|> by(_[2])` binds the element. Check all rows of the table in "Binding the placeholder". With a dynamic stage and a counter in `tick()`, `tick() + x \|> chooseStage()` runs `tick()` once before the stage, for a rule result and for a function result. Test typed and untyped parameters and empty inputs. |
| Rules | Compare direct formulas, bound formulas, guarded rules, stored rules and two successive stages with explicit calls. Check the four rows of the table in "Held input", and `x^2 + 1 \|> x -> 3` against `x^2 + 1 \|> r` with `let x = 5` (both give 10). Repeat with a typed parameter, grouping parentheses and each explicit escape. A dynamic rule stage gives 26. Confirm dictionary pairs retain their meaning. |
| Selection | Compare `(1..99)[isPrime]` with `1..99 \|> isPrime` including all 25 primes. Cover zero step, empty spans, missing positions, short masks and ragged rows. Compare `xs[2..-1]` with `xs[2..-1 by 1]`, also after formatting. Cover a non-integer bound, an undecided bound and an infinite length. Check each cell of the table in "Input kinds". Check `people["lastName"]` on a list and on a dictionary of records, a missing numeric field and `xs[[1, "a"]]`. |
| Ordering | Check duplicate keys, string keys, mixed directions, comparator errors, empty sequences, key call counts and equality with gathering the permutation for lists. Check `missing` and `NaN` in ascending, reversed and mixed orderings, with key call counts. Check a non-strict comparator, boolean ties before a secondary key and closure capture. Round-trip the compact `reverse(by(a, b))` and compare its permutation with component-wise reversal. |
| Assignment | Reject duplicate aliases, shape mismatch and an error at the final leaf without an earlier write. Check self-swaps and empty selections. Reject `xs[_ > 0][1] = 0` and a selection write to a string and to a tuple. Check a RHS that writes the target, a write from another task during a suspended assignment, and overlapping parallel contributions versus duplicates within one update. |
| Other stages | Check a missing lookup key, a scalar string key, incompatible units, a shadowed unit, `2 \|> inches`, a failing branch and an empty tuple. Below and at the cap verify one materialization. Above it test pure replay, bounded reads of an infinite source and rejection of unsafe sources before consumption. Check the branch order of a stored dictionary with a counter, and a tuple with an entry that is not a function. |
