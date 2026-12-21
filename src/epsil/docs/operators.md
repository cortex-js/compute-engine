---
title: Epsil Operators
sidebar_label: Operators
slug: /epsil/operators/
description: "Operators in Epsil: infix, prefix and postfix forms, precedence and associativity, and the whitespace rules that govern how operands are parsed."
hide_title: true
date: Last Modified
---
# Operators

Most operators are infix operators: they have two operands, a left-hand side
(lhs) operand and a right-hand side operand (rhs).

An infix operator can either have whitespace before and after the operator or
have no whitespace neither before nor after the operator.

Infix operators have a precedence that indicate how strongly they bind to their
operand and a left or right associativity.

A few operators are prefix operators: they only have a right-hand side. Prefix
operators are followed immediately by their operand: they cannot be separated by
whitespace.

A postfix operator (`!`, `Factorial`) has only a left-hand side and follows it
immediately: like a prefix operator, it cannot be separated from its operand by
whitespace.

:::info

The whitespace rules are necessary to support unambiguous parsing of expressions
spanning multiple lines without requiring a separator between expressions

:::

The table below is the complete set of operators, with their spelling,
precedence and associativity — if a symbol is not listed there, it is not an
operator.

## Precedence

The operator at the root of the parse tree has the lowest precedence.

Precedence tiers are numbered in gaps of 10, **loosest to tightest** — a
higher number binds **tighter**. Operators in the same tier have the same
precedence (for example `+` and `-`, or `*` and `/`).

| Tier | Operator            | ASCII  | Fancy | Kind   | Associativity |
| ---- | -------------------- | ------ | ----- | ------ | ------------- |
| 10   | Assign                | `:=`   |       | infix  | right         |
| —    | Assign _or_ Equal     | `=`    |       | infix  | positional    |
| 15   | MapsTo                | `=>`   | `⇒`   | infix  | right         |
| 18   | Coalesce              | `??`   |       | infix  | right         |
| 20   | Pipe                  | `\|>`  |       | infix  | left          |
| 20   | Pipe                  | `~>`   |       | infix  | left          |
| 30   | KeyValuePair          | `->`   | `→`   | infix  | left          |
| 40   | Or                    | `or`, `\|\|` | `⋁`   | infix  | left          |
| 50   | And                   | `and`, `&&`   | `⋀`   | infix  | left          |
| 55   | Not                   | `not`  |       | prefix |               |
| 60   | Equal                 | `==`   |       | infix  | n-ary chain   |
| 60   | Same                  | `===`  |       | infix  | n-ary chain   |
| 60   | NotEqual              | `!=`   | `≠`   | infix  | n-ary chain   |
| 60   | Less                  | `<`    |       | infix  | n-ary chain   |
| 60   | Greater               | `>`    |       | infix  | n-ary chain   |
| 60   | LessEqual             | `<=`   | `⩽`   | infix  | n-ary chain   |
| 60   | GreaterEqual          | `>=`   | `⩾`   | infix  | n-ary chain   |
| 60   | Element               | `in`   | `∈`   | infix  | n-ary chain   |
| 60   | Element (type test)   | `is`   |       | infix  |               |
| 60   | NotElement            | `not in`, `!in`  | `∉`   | infix  | n-ary chain   |
| 65   | Range                 | `..`   | `‥`   | infix  | left          |
| 70   | Add                   | `+`    |       | infix  | left          |
| 70   | Subtract              | `-`    | `−`   | infix  | left          |
| 80   | Multiply              | `*`    | `×`   | infix   | left          |
| 80   | Divide                | `/`    | `÷`   | infix   | left          |
| 80   | Mod                   | `%`    |       | infix   | left          |
| 90   | Negate                | `-`    | `−`   | prefix  |               |
| 90   | Not                   | `!`    | `¬`   | prefix  |               |
| 100  | Power                 | `^`    |       | infix   | right         |
| 100  | Power                 | `**`   |       | infix   | right         |
| 101  | Sqrt, Root            |        | `√` `∛` `∜` | prefix |          |
| 110  | Factorial             | `!`    |       | postfix |               |
| 110  | AssertPresent         | `?!`   | `⁈`   | postfix |               |
| 110  | Power                 |        | `x²` `xⁿ⁺¹` | postfix |        |
| 110  | Subscript             |        | `xₖ₊₁` | postfix |              |

The second column names the function that the operator calls: a function of
the program with that name changes the operator (see
[Defining an operator for your own types](#overloading)).

Postfix calls and indexing (`f(x)`, `xs[i]`) bind tighter than every entry in
this table — they are handled directly by the parser rather than through the
operator table, since they are not spelled with an operator symbol.

The qualified name `std::name` is not in the table either. It is one
primary, like a name: `std::floor(x)` is a call of `std::floor`, and
`std::pi^2` is the square of `std::pi`. See
[Qualified names](#qualified-names).

The three Unicode-only rows — the radical signs, and the superscript and
subscript runs — have no ASCII spelling. By default the serializer writes the
ASCII forms `sqrt(x)`, `x ^ 2` and `Subscript(x, k + 1)`. In its
fancy-symbol mode (the `fancySymbols` option of `serializeEpsil`, or
`epsil --epsil --fancy-symbols`) it writes `√x`, `∛x`, `∜x`, and an
integer-literal exponent as a superscript (`x²`, `x⁻¹`); a symbolic exponent
keeps `^`, and a subscript expression keeps `Subscript(…)`. See
[Radical signs](#radical-signs) and
[Superscripts and subscripts](#scripts).

The conditional expression `a if c else b` is not an operator row either, but
it has a place in this order: between `KeyValuePair` (30) and `Or` (40), so it
binds looser than every operator that computes and tighter than the forms that
bind or pair (`=`, `=>`, `|>`, `->`). See
[Control Flow](/epsil/control-flow/#the-conditional-expression-a-if-c-else-b).

## The whitespace rule

An infix operator must have whitespace on **both** sides or on **neither**
side. A prefix symbol must touch its operand, as in `-x` and `!p`.
Separate the word `not` from a name with a space, as in `not p`. These
rules let a multi-line program parse deterministically without a separator
between every expression:

```epsil
a + b     // infix addition
a+b       // same: whitespace on neither side
```

<!-- epsil-test: expect-diagnostics -->

```epsil
a +b
```

Here `+` has whitespace before but not after: it is **not** treated as infix.
The expression `a` ends there; `+b` is left over on the same line with no
separator before it, which is a diagnostic (`unexpected-symbol`) rather than a
silently-inferred sequence — see [Statements and Sequencing](/epsil/syntax/).
On its own line (after a linebreak or `;`), `+b` is a valid new statement:
unary `+` is the identity, so `a` and `+b` are simply two statements.

```epsil
a+ b
```

Here `+` has whitespace after but not before: an **asymmetric** case. The
parser recovers as infix `Add` but reports an
`asymmetric-operator-whitespace` diagnostic (with a fix-it), since this is
more useful to the author than silently ending the statement.

An infix operator may touch a prefix `-` or `!` that follows it: `10^-3` is
`10 ^ -3`, `x=-1` is `x = -1`, and `p&&!q` is `p && !q`. The lexer reads a
run of operator characters as one token, but a run that is not an operator
and is an infix operator followed by `-` or `!` is read as these two tokens.
A run that is an operator keeps its meaning (`->`, `=>`, `!=`), and the
precedence is that of the spaced form: `2^-x^2` is `2 ^ -(x^2)`.

```epsil-live
[10^-3, 2*-3, 5==-5]
// ➔ [1/1000, -6, false]
```

## Pipe: `|>` and `~>` {#pipe}

For a worked introduction, start with [Pipelines](/epsil/pipelines/).

`x |> f` gives the value `x` to the function `f`: `16 |> sqrt` is `sqrt(16)`.
Chained, it lets a sequence of transformations be read in the order they
happen instead of inside-out:

```epsil-live
[3, 1, 2] |> sort |> reverse
// ➔ [3, 2, 1]
```

The value on the right determines what the stage does.

| Stage | What it does |
| --- | --- |
| `f` or `x => expression` | Call a function on the whole input or on each element |
| `take(_, 2)` | Put the whole input in the indicated position |
| `x -> 1` or a list of rules | Rewrite the formula |
| `by(_.age)` | Sort by a key, preserving ties |
| `set(2, 3, 5)` | Test a scalar for membership or filter a sequence |
| `{pear: 2, apple: 3}` | Look up a key or each key of a sequence |
| `(min, max)` or `{low: min, high: max}` | Call each function with the whole input |
| `inches` or `km/h` | Convert a compatible quantity if no binding shadows the unit |

A nonempty dictionary whose values are all functions runs those functions.
To retrieve a function instead, use brackets. In `by`, each key binds its
own element slot. A local function named `by` follows normal call rules.

A **rule stage** rewrites the whole formula. Write `->` to replace
matches and `=>` to apply a function. A list of rules makes one pass,
in order. Each new pipe starts another pass.

```epsil-live
x^2 + 2x + 1 |> x -> 1
// ➔ 4
```

```epsil-live
[x, y] |> [x -> y, y -> 2]
// ➔ [y, 2]
```

```epsil-live
[x, y] |> x -> y |> y -> 2
// ➔ [2, 2]
```

Use `Rule(pattern, replacement, guard)` for a condition, or store
`Rule(pattern, replacement)` in a variable. A finite collection of rules
also works. An empty list typed `list<expression<Rule>>` leaves the input
unchanged. A stored key-value pair cannot stand in for a rule.

```epsil-live
let sines = sin(1) + sin(2) + sin(3)
sines |> Rule(sin(_x), 0, x => x > 1)
// ➔ sin(1)
```

See [evaluation](/epsil/evaluation/) for when the stage sees the formula
and when it sees its value.

A stage that takes more than one argument is written as a call, with `_` in the
slot the piped value fills:

```epsil-live
1..10 |> filter(_, n => n % 2 == 1) |> map(n => n^2, _) |> sum
// ➔ 165
```

The `_` may be left out: a call stage that is missing required arguments
receives the piped value in the last slot that its type fits, with each
written argument in a slot that fits it. So `xs |> take(10)` means
`xs |> take(_, 10)` and `xs |> map(f)` means `xs |> map(f, _)` (the mapping
function is `map`'s first argument). When the piped value fits two slots,
it takes the last one, as a missing argument is usually the last one:

```epsil-live
3 |> fill(2)
// ➔ [2, 2, 2]
```

This is `fill(2, 3)`, three copies of `2`. Write `3 |> fill(_, 2)` for
`fill(3, 2)`. The implicit argument only fills a hole — a call that is already complete keeps its ordinary
meaning, and an explicit `_` anywhere in the call says exactly where the
piped value goes. A value piped into a call of a
[protocol function](/epsil/protocols/#dot-call) of its type is the
receiver: `c |> scale(2)` is `c.scale(2)`.

A stage may also be a **function**: the name of a function (`sort`, `sqrt`),
or a function literal written inline without parentheses. After `|>` the
arrow binds tighter than the pipe, and the body of the function literal ends
at the next `|>`; `_^2` is shorthand for the function literal `x => x^2`.

The types of the piped value and of the function decide how the function is
used:

1. **The whole value.** A function whose parameter takes the piped value as
   one value is called with it: `xs |> f` is `f(xs)`. This is the case for a
   value that is not a list (`16 |> sqrt`), for a parameter declared with a
   type that admits the value (`l: list<number>`, `x: any`), and for a
   function literal whose body uses its parameter as a collection
   (`l => length(l)`, `l => l[1]`). So `xs |> sum` and `xs |> sort` take the
   whole list.
2. **Each element.** Otherwise, when the piped value is a list or a range
   and its elements fit the parameter, the function is applied to each
   element:
   - a function that returns a `boolean` **filters**: `xs |> f` is
     `filter(xs, f)`;
   - a function that returns any other type **maps**: `xs |> f` is
     `map(f, xs)`.

   The elements fit a parameter declared with their type (`n: integer`), and
   a parameter with no declaration that the body does not use as a
   collection (`n => n^2`, `_ > 2`). An element that the function does not
   accept is an error in its place in the result:
   `[1, "a"] |> (n: integer) => n + 1` is `[2, Error(…)]`.

```epsil-live
1..10 |> n => n % 2 == 1 |> n => n^2 |> sum
// ➔ 165
```

The first stage is a predicate, so it keeps the odd numbers. The second
returns a number, so it squares each one. `sum` takes the whole list. A named
function is used the same way:

```epsil-live
1..30 |> isPrime
// ➔ [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]
```

For a **function stage**, a tuple, a string, a set and a dictionary are each one value. Only a list,
a range or another indexed collection is taken one element at a time. When
the type of the piped value is not known before the program runs (a
parameter with no declared type), its value decides when the pipe is
evaluated.

These two rules are shortcuts for the most common uses of a function in a
pipeline, and they take nothing away. Each use has an explicit spelling, as a
**call** stage, which always means that call:

| To                                         | Write               | Example                                           |
| ------------------------------------------ | ------------------- | ------------------------------------------------- |
| apply `f` to each element, whatever it returns | `xs \|> map(f)`     | `1..5 \|> map(isPrime)` is a list of five booleans |
| keep the elements that `f` accepts         | `xs \|> filter(f)`  | `1..5 \|> filter(isPrime)` is `[2, 3, 5]`          |
| call `f` with the whole list               | `xs \|> f(_)`       | `[3, 1, 2] \|> (l => (l, l))(_)` is a pair of lists |

A declared parameter type says the same thing in the function itself:
`(l: list) => (l, l)` takes the whole list, and `(s: string) => length(s)`
takes one string of a list of strings.

In an ordinary **call** stage, `_` is the piped value (`take(_, 10)`).
In an **operator-written** stage (`_^2`, `_ + 1`) it is the parameter of
the function literal. In a **rule** pattern, `_` matches anything and
`_x` names a capture.

In a [selector](/epsil/reference/collections/#selecting-elements), a compound
test binds its own `_`. In the next example the first `_` is the list
and the second is one element.

```epsil-live
[1, 2, 3, 4] |> _[_ > 2]
// ➔ [3, 4]
```

A lone `_` in brackets still takes the piped value when a pipe binds it,
even inside a call. Outside a pipe, `flags[_]` keeps the true elements
of a boolean collection. Write `flags[x => x]` for that test inside a pipe.

```epsil-live
2 |> abs([-4, -9][_])
// ➔ 9
```

An explicit `At` call introduces no placeholder scope. In
`xs |> At(_, length(_))` both slots refer to the list. To read its last
element with brackets, write `xs |> x => x[length(x)]`. Earlier versions
also accepted `xs |> _[length(_)]` for this purpose. Now the inner
expression is a predicate and a length is not a boolean.

A pipe hands a function stage exactly **one** value, so a stage that declares more
than one parameter is a `pipe-stage-arity` error rather than a partial
application — a leftover function is never what a pipeline was written to
produce:

```epsil
[100, 200] |> (x, y, z) => x + y + z
// ✘ A pipe passes its stage exactly 1 value; `(x, y, z) => …` declares 3
```

The fix is the **call** form above, with `_` marking the piped value's slot
(`xs |> fold(f, 0, _)`). The same applies to a named stage: `xs |> add` on a
two-parameter `add` is this error, not a partially applied `add`.

When the piped value is a collection whose elements are tuples and you want to
name their components, write a function literal with a **tuple pattern** parameter — the
extra parentheses are what make it one parameter taking a pair. Each element
is a pair, so the function is applied to each element:

```epsil-live
[(1, 2), (3, 4)] |> ((p, q)) => p + q
// ➔ [3, 7]
```

`|>` and `~>` are aliases for `Pipe` and sit at the **loosest** precedence
tier, right below `Assign` — looser than arithmetic, relational, and boolean
operators (Elixir-style). It is left-associative, so `a |> f |> g` is `g(f(a))`:

```epsil
a + b |> f       // (a + b) |> f
a or b |> f      // (a or b) |> f
let x = a |> f   // let x = (a |> f)
```

<ReadMore path="/epsil/control-flow/#pipelines">
When to reach for a **pipeline** — and when a nested call or a named
intermediate reads better.
</ReadMore>

## Absence coalescing: `??` {#absence-coalescing}

`a ?? b` is `Coalesce(a, b)`: the value of `a` unless `a` is **absent**
(`missing` or `NaN`), in which case the value of `b`. It is lazy — `b` is not
evaluated when `a` is present.

```epsil
let timeout = config.timeout ?? 30
let first = xs[1] ?? 0
```

`??` discharges **absence**. It does _not_ rescue an `Error`: an error operand
is an error, not a missing value, and propagates.

A function does not accept an absent value at a parameter annotated with a
non-numeric type, and a declared type cannot name `missing`. With
`function f(p: string)` and `xs: list<string>`, the read `xs[i]` is typed
`string`, and the call `f(xs[i])` is an `incompatible-type` error when `i`
is past the end. Write `f(xs[i] ?? "")` to give a fallback, or leave the
parameter without an annotation and test `isMissing(p)` in the body. A
parameter with no annotation receives the absent value, and a parameter
annotated with a numeric type (`number`, `integer`, `real`) reads it as
`NaN`, which such a parameter accepts. A read past the end of a list of
points is a point whose coordinates are `NaN`: when no point matches,
`first(filter(xs, c => c[1] > 5))` is `(NaN, NaN)`, which a parameter
`p: tuple<number, number>` accepts. `??` and `isMissing` read such a point
as absent: `ps[i] ?? (0, 0)` is `(0, 0)` when
`i` is past the end.

It is right-associative, so a chain falls through left to right:

```epsil
a ?? b ?? c      // Coalesce(a, Coalesce(b, c))
```

Its precedence (18) sits between `=>` and `|>`, which fixes the two groupings
that matter:

```epsil
xs |> f ?? 0     // (xs |> f) ?? 0 — the default is for the pipeline's RESULT
x => x.a ?? 0   // x => (x.a ?? 0) — the default is inside the body
```

A dictionary value can be a whole expression, as in `{a: 1, b: x ?? 2}`.
The `??` operator binds more loosely than `or` and `and`
(the C# position), so `a ?? b or c` is `a ?? (b or c)`.

## Presence assertion: `?!` {#presence-assertion}

`x?!` is `AssertPresent(x)`: the value of `x`, or an `expected-present` error
when `x` is **absent** (`missing`, or `NaN`, which is also the value of an
indeterminate form such as `0/0`). It is the third way to discharge a possibly absent value, beside a
fallback (`??`) and a guard (`isMissing`): use it where absence is a violated
precondition and an invented replacement would hide a bug.

```epsil
function f(p: string) { p }
let xs: list<string> = ["a", "b"]
let i = 2
f(xs[i]?!)         // "b"; with i = 5, Error("expected-present", …)
```

The type of `xs[i]?!` is the type of `xs[i]` (`string`): a read is typed by
the element it reads, and the absent value is not part of its type. The
assertion turns an absent value into an error at the read, before it reaches
a parameter or a declaration. Only the value itself is checked, never the cells of a
collection: `xs?!` asserts that the list is there, not that no cell is
absent. `Nothing` is the value of an empty block, not an absent datum, and
passes through; an error operand propagates unchanged.

`?!` is a postfix operator at the factorial's precedence (110). It must abut
its operand, like `!`, and a following operator needs a space, because an
operator run is one token: write `x?! + 1`, not `x?!+1` (as `3! + 1`, not
`3!+1`). `⁈` (U+2048) is an alias. A postfix operand is parenthesized when
serialized: `(n!)?!`, `(x?!)!`.

Compiled code raises on the absent branch (JavaScript, the interval
JavaScript target) with the
message `expected-present: <operand> is absent`; the check is left out when
the operand's type already excludes absence (a declared length with a literal
index, a type without `nan`). A shader target (GLSL) cannot raise:
there the assertion compiles as the identity and the absent value flows on
as `NaN`, and a later absence test on the value keeps its own rule.

## Type test: `is`

`x is integer` tests at runtime whether a value inhabits a type. It is the
same test a `match` type pattern performs, and lowers to the same
`Element(value, type)` expression:

```epsil
x is integer
x is string and y is boolean
```

The right operand is a **type name**, not an expression, so a typo is a
parse-time diagnostic rather than a comparison against an undeclared symbol.
This first version resolves **simple named types** only: a compound type
(`!error`, `integer | string`, `list<integer>`) parses but reports
`type-pattern-unsupported`, exactly as the equivalent typed pattern does.

In the branches of `if x is T`, a parameter `x` declared with a union type
has a narrower type: in the first branch, the part of its type that is `T`;
in the `else` branch, the other types of the union. So a call in a branch
checks the argument against that type:

```epsil
function shape(a: real, opts: dictionary) -> real { a }
function f(w: real, radius: real | dictionary) -> real {
  if radius is dictionary { shape(w, radius) } else { w + radius }
}
```

Here `radius` is a `dictionary` in the call of `shape` and a `real` in
`w + radius`. Without the test, `shape(w, radius)` is a static error. The
narrowing applies only to a parameter that the body of the function never
assigns, also in a local function, and never uses as the index of a loop.

A `const`, and a `let` that its block never assigns again, also in a local
function, are narrowed in the same way:

```epsil
function g(w: real, x: real | dictionary) -> real {
  let r = x
  if r is dictionary { shape(w, r) } else { w }
}
```

A `let` at the top level of a program is not narrowed: the host or a later
statement can change its value.

The test narrows in the same way after `and` and `or`, and in the cases of a
`match`:

```epsil
function h(w: real, radius: real | dictionary) -> real {
  match radius {
    d: dictionary => shape(w, radius)
    _ => w + radius
  }
}
```

In `radius is dictionary and shape(w, radius) > 0`, `radius` is a `dictionary`
in the call. After `or`, it has the other types: in
`radius is real or shape(w, radius) > 0`, it is a `dictionary`. In a `match`,
the case `d: dictionary` (or `_ if radius is dictionary`) reads `radius` as a
`dictionary`, and the cases after it read it with the types that are left.

`is` is a **contextual** word, not a reserved one — it is recognized only
between an operand and a type name, so `let is = 5` and `f(is)` remain legal.

Since `is` and `in` express the same membership test, a program written back
out from its parsed form uses `in` for both.

## Function literals: `=>` {#anonymous-functions}

The mapsto operator constructs a function literal:

```epsil
x => x^2
(x, y) => x + y
```

It is right-associative, so `x => y => x + y` constructs a function that
returns another function. It binds tighter than assignment but more loosely
than the other expression operators, so `f = x => x + 1` assigns the complete
function to `f`. Typed parameters can be written in parentheses:

```epsil
(x: integer) => x + 1
```

A parameter can instead be a **tuple pattern**, written with a second pair of
parentheses. It is still ONE parameter — it takes one argument, a tuple, and
binds a name to each component:

```epsil
[(True, True), (True, False)] |> map(((p, q)) => p and q, _)
// ➔ [true, false]
```

The doubled parentheses are the whole difference: `(p, q) => p and q` is the
two-parameter function it has always been, and `((p, q)) => p and q` is the
one-parameter function that takes a pair apart. Patterns mix with plain
parameters and nest, exactly as in
[`let (a, b) = v`](/epsil/declarations/#destructuring-declarations) — bare
names, `_` to skip a position, nested `(…)` patterns, and nothing else (a
literal or a per-element type annotation is a diagnostic):

```epsil
(x, (p, q)) => x + p + q   // two parameters, the second destructured
((a, (b, c))) => a + b + c // one parameter, nested
((p, _)) => p              // one parameter, second component discarded
```

The argument must be a tuple of the pattern's shape; anything else yields an
error value (`incompatible-type`, or `unevaluated-tuple` for a value that has
a tuple type but did not evaluate to a tuple), the same one the destructuring
`let` produces. A destructuring function literal is interpreted, never compiled: no
compile target lowers the tuple match, so a compiled context falls back
rather than emit code that binds the wrong names.

**Callbacks and arity.** An ordinary call with too few arguments partially
applies the function — `f(1)` on a two-parameter `f` is a function awaiting
the second argument. Inside a collection operator that never happens: the
operator decides how many arguments the callback receives (`map` supplies
one element per source collection, `filter`/`any`/`all`/`count`/`takeWhile`
supply one, `reduce`/`fold` supply the accumulator and the element), and a
function literal whose parameter count cannot match is a `callback-arity` error at
parse/canonicalization time rather than a list of leftover closures. The
message names both sides and, for the pair case, the fix:

```epsil
map((p, q) => p + q, [(1, 2), (3, 4)])
// error: Map calls its callback with 1 argument (each element of the
// collection); `(p, q) => p + q` declares 2 parameters. To take a pair
// apart, use a tuple pattern parameter: ((p, q)) => …
```

`sort` (a key or a comparator) and `iterate` (`f(previous)` or
`f(index, previous)`) accept either of their two arities; a `() => …`
literal is a constant and fits any slot. A callback whose arity is not
statically known — a value typed `function` or `callback<…>`, a generic
function — is not checked here and is applied as before.

The `MapsTo` name in the table is internal to parsing: it names the operator,
not the function value the expression produces.

The same arrow separates a `match` case's pattern from its body
(`pattern [if guard] => body`) — one glyph meaning "yields", in both places.
Nothing is ambiguous: a case reserves the first `=>` at its own level for
itself. A case body can be a block, as in `0 => { 2 }`, or an expression,
including another function literal. To return a dictionary directly,
write `0 => ({value: 2})`.

```epsil
match n {
  0 => x => x + 1   // body is the function literal `x => x + 1`
  n if n > 0 => n   // guard is `n > 0`, body is `n`
}
```

A function literal genuinely wanted inside a pattern or a guard is parenthesized:
`n if (f => f)(n) => n`.

The Unicode arrows `⇒` (U+21D2) and `↦` (U+21A6) are both accepted as input
aliases for `=>`. `⇒` is the one the serializer emits — for a function literal and for a
`match` case alike — in its fancy-symbol mode; `↦`, the traditional
mathematical mapsto glyph, is accepted but never produced.

Earlier versions spelled this arrow `|->`. That spelling now reports the
`mapsto-arrow-legacy` diagnostic, with a fixit rewriting it to `=>`; the
expression is still parsed as the function it meant.

A `->` whose left side is shaped like a parameter list — `(x, y) -> x + y`,
`(n: integer) -> n^2`, `f = x -> x + 1` — is diagnosed as a wrong-arrow typo
(with a fixit) and recovered as the intended function: `->` builds a
`key -> value` pair, and none of those shapes is a valid key.

In a pipe stage, `x -> x^2` is a replacement rule. If a literal input
cannot contain `x`, Epsil warns and suggests `=>`. The rule still runs.
A parameter list or typed parameter before `->` remains an error.

A bare name before `->` in a call argument is the key of a rule argument, in
every argument position: `f(GridLines -> 1, Axes -> 2)` passes two
`KeyValuePair` arguments, as `f(x, GridLines -> 1)` does. When the parameter
at that position expects a function, the rule is reported as the same
wrong-arrow typo, with a fixit to `=>`: `map(x -> x^2, xs)` passes a
key-value pair where `map` expects a function. That call is not recovered as
`map(x => x^2, xs)`; apply the fixit.

## Ranges: `..` {#ranges}

`a..b` is the range that counts up from `a` to `b` by 1, with both ends
included. It is the call `Range(a, b, 1)`:

```epsil
1..5          // Range(1, 5, 1): 1, 2, 3, 4, 5
1..n - 1      // Range(1, n - 1, 1)
k in 1..5     // k in Range(1, 5, 1)
```

When `a` is greater than `b`, the range is empty: `for k in 1..n { … }` runs
zero times when `n` is 0, `sum(1..n)` is then 0, and `xs[1..n]` is `[]`. To
count down, write a negative step: `Range(5, 1, -1)` is 5, 4, 3, 2, 1. A range
with two literal bounds that has no element, such as `5..1`, gets the
`range-empty` warning, with that call as its fix-it.

The call `Range(a, b)` with no step is another range: it counts toward `b` in
either direction, so `Range(5, 1)` is 5, 4, 3, 2, 1 and `Range(1, 0)` is 1, 0.
This is the rule of the `Range` operator of MathJSON, and of a range written
in LaTeX.

`..` binds tighter than relational operators and more loosely than addition
and subtraction. The Unicode two-dot leader `‥` is an input alias.
Serialization writes `Range(a, b, 1)` as `a .. b`, and writes `Range(a, b)`
and a range with another step, `Range(a, b, step)`, as calls. The command
line prints a range in a list the same way: `[1..2, 1..3]` prints
`[1..2,1..3]`. A range alone prints its elements: `1..3` prints `[1,2,3]`.

## Qualified names: `::` {#qualified-names}

`std::name` is the definition of `name` in the standard library, also where
a binding of the program shadows the name. The name takes either spelling:
`std::pi` and `std::Pi` are the constant π.

```epsil
function f() { let Pi = 3; std::pi + Pi }
f()
// ➔ 3 + pi
```

```epsil
let floor = 7
std::floor(2.5) + floor
// ➔ 9
```

The `::` must follow the module name with no space, as the `.` of a field
follows its base. A module name is `std`, or a namespace that the program
imports with `import "./file.epsil" as name` (see
[Importing a file module as a namespace](/epsil/modules/#importing-a-file-module-as-a-namespace));
any other name before `::` is the error `unknown-module`. A qualified name
does not nest (`std::a::b` is an error). See [Naming Conventions](/epsil/naming/) for the rules of
shadowing.

## Spread: `...` {#spread}

A prefix `...` splices a value's elements into the surrounding sequence. It
is accepted in two positions — a **call argument list** and a **list
literal** — and the three-dot token is distinct from the range operator
`..`; anywhere else `...` is a diagnostic. (In a `match` pattern, `...rest`
is the same idea in reverse: it *collects* the remaining elements.)

In a **call argument list**, `...` spreads a tuple or a finite list into
the call's arguments: its elements become ordinary positional arguments.

```epsil
f(...t)          // t's elements become f's arguments
f(1, ...t, q)    // splices between positional arguments
g(...p, ...q)    // several spreads splice in order
max(...t)        // variadic built-ins accept spreads
```

In a call, a **tuple** or a finite **list** spreads, so a rest parameter,
which holds a list, forwards its arguments: `(...args) => g(...args)`.
Another value (a number, a string, a set, a dictionary) is an
`incompatible-type` error: spread a set with `...listFrom(s)`. A
literal tuple splices immediately; a symbolic argument is spliced when the call evaluates,
and until then the call stays symbolic (the spread never binds positionally
to a single parameter).

In a **list literal** or the arguments of **`set(…)`**, `...` splices a
collection — a list, a set, a range:

```epsil-live
let xs = [1, 2]
[...xs, 3, ...(4..6)]
// ➔ [1, 2, 3, 4, 5, 6]
```

```epsil-live
let s = set(2, 3)
set(1, ...s, ...[3, 4])
// ➔ Set(1, 2, 3, 4)
```

The splice happens at canonicalization: literal collections splice
immediately, and a symbolic or lazy segment lowers to the equivalent
`join` expression — a lone spread `[...xs]` is `join(xs)`, the list
materialization of `xs`, and an infinite segment stays lazy
(`[...(1..oo), 5] |> Take(3)` is `[1, 2, 3]`). A literal is a value, so
when it is evaluated, every finite segment is listed, also a lazy one:
`[...take(xs, 1), 9]` is a plain list, not a `join` recipe. An element
that is a finite lazy collection is listed too (`[1..3, 4]` is
`[[1, 2, 3], 4]`). A set deduplicates as usual.

**Tuples do not spread here** — a tuple is a unit (a point, a pair), and
splicing it would quietly discard that; spreading one is a `spread-tuple`
error. To use a tuple's elements, convert explicitly:
`[...ListFrom(t), 3]`. A scalar operand is one element (`[...5]` is
`[5]`), and a string operand contributes its characters (`[..."ab", 1]` is
`["a", "b", 1]`). In a call, a tuple spreads: see above.

In a **dictionary literal**, `...` merges the entries of a dictionary.
Entries combine left to right and a **later entry wins** on a key
collision — so a literal entry after a spread overrides it, the usual
defaults idiom:

```epsil-live
let defaults = {"verbose": false, "depth": 3}
{...defaults, "verbose": true}
// ➔ {"verbose": true, "depth": 3}
```

(Duplicate **literal** keys are different: they are almost certainly typos,
so they keep the literal rule — first wins, with a
`duplicate-dictionary-key` diagnostic.)

The type of a merge is `dictionary<V>`, with `V` the join of the value types
of its parts (the copy of a value of a declared record type keeps the fields
of the record), so a dictionary variable can take a merge of itself with a
new entry:

```epsil-live
let counts: dictionary<integer> = {"a": 1}
counts = {...counts, "b": 2}
counts
// ➔ {"a": 1, "b": 2}
```

A brace of only spreads is a dictionary merge. The union of two sets is a
spread in `set(…)`:

```epsil
{...d1, ...d2}      // a dictionary merge of d1 and d2
set(...a, ...b)     // a SET containing the elements of a and b
```

## Unary prefix: `-` and `!` {#unary-prefix}

`-` (`Negate`) and `!` (`Not`) are prefix operators. They must abut their
operand with no whitespace:

```epsil
-x        // negation
!a        // logical not
!!a       // double negation — `!!` lexes as one token that peels into two
```

`Negate`/`Not` bind looser than `Power`, so a leading minus does not reach
inside an exponent:

```epsil
-x^2      // -(x^2), not (-x)^2
```

A unary minus applied directly to a number literal folds into the literal
rather than becoming a negation:

```epsil
-2        // the literal -2, not a negation of 2
```

Unary `+` is accepted the same way but is the identity: `+(2 + 1)` is just
`2 + 1`.

## Power: `^` and `**` {#power}

`Power` is the tightest operator in the table and is **right-associative**.
`**` is an accepted alias for `^` (same table row, same precedence):

```epsil
x^2       // exponentiation
x**2      // the same
2^3^2     // 2^(3^2) — right-associative
```

Because `Power` binds tighter than `Multiply`/`Divide`:

```epsil
x^1/2     // (x^1)/2, not x^(1/2)
```

## Radical signs: `√`, `∛`, `∜` {#radical-signs}

A radical sign is a prefix operator: `√x` is `sqrt(x)`, `∛x` is `root(x, 3)`,
`∜x` is `root(x, 4)`. Its operand is what a function call would take — a
primary with its postfix clauses and scripts, or another prefix operator — but
not an infix operator:

```epsil
√3          // Sqrt(3)
√(x + 1)    // Sqrt(x + 1)
√x²         // Sqrt(x^2) — the script belongs to the operand
√f(x)       // Sqrt(f(x))
√√2         // Sqrt(Sqrt(2))
-√2         // Negate(Sqrt(2))
√x^2        // Sqrt(x)^2 — `^` does not
√x + 1      // Sqrt(x) + 1
```

This is how Lean reads `√`, and it keeps `√2x` the "√2 times x" every reader
expects (see [Invisible multiplication](#invisible-multiplication)). Unlike `-`
and `!`, a radical sign may be separated from its operand by whitespace
(`√ 2`): it has no infix reading, so there is nothing for the whitespace to
disambiguate.

## Superscripts and subscripts {#scripts}

A run of superscript characters written against an operand is its exponent:

```epsil
x²          // x^2
x¹⁰         // x^10
x⁻¹         // x^(-1)
xⁿ⁺¹        // x^(n + 1)
xʸ          // x^y
(x + 1)²    // (x + 1)^2
f(x)²       // f(x)^2
2²          // 2^2
```

The exponent may use the superscript digits `⁰`–`⁹`, the signs `⁺` `⁻`, the
parentheses `⁽` `⁾`, and the superscript Latin letters (`ⁱ`, `ⁿ`, `ˣ`, `ʸ`,
…). A script binds like the postfix factorial — tighter than `^` and than the
prefix minus — and composes with `!` in written order:

```epsil
-x²         // -(x^2)
2x²         // 2·(x^2)
2^x²        // 2^(x^2)
x²^3        // (x^2)^3
x²!         // (x^2)!
3!²         // (3!)^2
```

A subscript run of letters and digits directly after a name is part of the
name (`xₙ` is the symbol `x_n`; see [Naming](/epsil/naming/#subscripts)). Any
other subscript run — one holding a sign or a parenthesis, or one written
after a non-symbol operand — is a `Subscript`:

```epsil
xₖ₊₁        // Subscript(x, k + 1)
(a + b)ₖ    // Subscript(a + b, k)
xₙ²         // (x_n)^2
```

A `Subscript` whose index evaluates to an integer or a symbol names the same
symbol the folded spelling names: with `k = 3`, `xₖ₊₁` evaluates to `x_4`, and
to the value of `x_4` if it has one. An index that stays unknown, or is not an
integer, keeps the expression symbolic.

Like the factorial, a script must **abut** its operand: `x ²` ends the
expression at `x`, and the stray `²` is a diagnostic. A run that is not an
expression (`x⁺`) is diagnosed at the run.

## Modulo: `%` {#modulo}

`%` is `Mod`, an infix operator at the multiplicative tier (the same
precedence as `*` and `/`), left-associative:

```epsil
a % b       // remainder
a + b % c   // a + (b % c)
a % b % c   // (a % b) % c — left-associative
```

## Factorial: postfix `!` {#factorial}

`!` in **postfix** position is `Factorial`. Position disambiguates it from the
prefix `!` (`Not`): a `!` that abuts the preceding operand is a factorial
(`x!`), while a `!` at the start of an operand is `Not` (`!x`).

```epsil
5!          // factorial
n!          // factorial
!x          // prefix not, unchanged
```

`Factorial` binds tighter than `Power` (tier 110 vs. 100), so it reaches inside
a `Power` operand, and a leading minus stays outside it:

```epsil
2^3!        // 2^(3!)
3! ^ 2      // (3!)^2
-3!         // -(3!)
```

It also applies after a parenthesized expression, a call, or an index:

```epsil
(a + b)!    // factorial of the sum
f(x)!       // factorial of the result
```

Like a prefix operator, a postfix `!` must **abut** its operand: `x!` is a
factorial, but `x !y` is not — the space before `!` ends the `x` expression,
leaving `!y` (a prefix `Not`) with no separator, which is a diagnostic. Because
the lexer maximal-munches a run of operator characters into one token, a `!`
directly followed by another operator character is not seen as a lone `!`
(write `3! ^ 2`, not `3!^2`; `x! + 1`, not `x!+1`). The `!=` (`NotEqual`) and
`!in` (`NotElement`) operators are unaffected: the lexer keeps `!=` whole and
`!in` is recognized as a compound before the postfix `!`.

## Invisible multiplication

A number literal immediately followed — with **no** whitespace — by a symbol
or an opening parenthesis is read as an implicit `Multiply`:

```epsil
2x        // 2 * x
3x^3      // 3·(x^3)
2i        // 2 * i, where `i` is the imaginary unit
2(2 + 1)  // 2 * (2 + 1)
```

A number literal under radical signs and superscript exponents is a numeric
coefficient too, so it leads (and continues) an invisible multiplication
exactly as a bare literal does, and a radical sign may follow a literal:

```epsil
2√3       // 2 * Sqrt(3)
√2x       // Sqrt(2) * x
√2(x + 1) // Sqrt(2) * (x + 1)
2²x       // 2^2 * x
2√3x      // 2 * Sqrt(3) * x
```

Only the glyph spellings qualify: `Sqrt(2)x` and `2^2x` are still diagnostics.

Note that a **symbol** immediately followed by `(` is a **function call**, not
an invisible multiplication: `x(2+1)` calls `x`, and `(a+b)(2+1)` calls the
value of `a+b`. Only a *number* on the left means multiplication. See
[Calls and Indexing](/epsil/syntax/).

Horizontal space between a number and a unit introduces a
[quantity](/epsil/literals/#quantities). Write `2 m` for two metres
and `2m` or `2 * m` for twice the value of `m`. The slash in `36 km/h`
belongs to the unit. With spaces, `36 km / h` divides a distance by
the variable `h`. Two numbers separated by a space, as in `2 1/2`,
still give an `unexpected-symbol` diagnostic.

## Chained relational operators

Relational operators (precedence tier 60) are **chainable**, matching how
mathematicians write inequalities: `a < b < c` means what it looks like, and so
does a chain that mixes operators —

```epsil
a < b <= c
```

means `a < b and b <= c`. A mixed chain is rewritten into that pairwise
conjunction before it is evaluated, so both kinds of chain have the usual
mathematical chained-comparison semantics. Both kinds also short-circuit like
`and`: the operands are evaluated left to right and evaluation stops at the
first adjacent pair that is false, so in `a < b < c` the operand `c` is not
evaluated when `a < b` is false.

## Logic operators

Write `and`, `or` and `not` for logic, `x not in xs` for nonmembership
and `x is not real` for a negative type test. Comparisons bind more
tightly than `not`, followed by `and`, then `or`. For example, `not x == y`
means `not (x == y)`. The prefix symbols `!` and `¬` bind more tightly:
`!x == y` means `(not x) == y`.

- `and` and `or` **short-circuit**: the operands are evaluated left to right and
  evaluation stops at the first operand that decides the result — the first
  `false` for `and`, the first `true` for `or`. The remaining operands do not
  run, so `k <= n and xs[k] > 0` never reads `xs[k]` when `k` is out of range,
  and `false and f()` never calls `f()`. An operand that fails (its value is
  an error) does not stop the evaluation, and an operand after it can still
  decide: with `function g(x) { 1/x }`, `g("a") > 0 or true` is `true`, as
  `true or g("a") > 0` is, and `g("a") > 0 and false` is `false`. When no
  operand decides, the result is the error of the first operand that
  failed. Because the written order is
  meaningful, `and`/`or` operands are never reordered by canonicalization. The
  exception is an element-wise application — an operand that is a list of
  booleans (`[true, false] and xs`) makes the result a list, cell by cell, and
  every operand is then evaluated once.

The equivalence infix operator `<=>` is reserved but not implemented: write
`equivalent(a, b)`. The token `=>` is not available as logical implication
(write `implies(a, b)`): it is the mapsto arrow (see
[Function literals](#anonymous-functions)), which is also what separates a
`match` pattern from its result.

## The order of the operands of an arithmetic operator

The order in which the operands of an arithmetic operator (`+`, `-`, `*`, `/`)
are evaluated is not specified: canonicalization reorders the operands of a sum
and of a product. So the value of an expression that calls a function which
assigns a variable, and that also reads that variable, is not specified:

```epsil
let total: real = 0
let bump = (t: real) => { total = total + t; total }
bump(3) + total     // the value is not specified
```

To read the variable after the call, call the function in a statement of its
own:

```epsil
let a = bump(3)
a + total           // 6
```

## Assignment vs. equality

Three spellings, two meanings:

- **`:=` always assigns.** It never compares.
- **`==` always compares** (and `===` is `Same`, structural identity).
  `===` evaluates both operands and compares the structure of the values.
  After `let a = 1`, `(a === 1, 1 + 1 === 2, a == 1)` is
  `(true, true, true)`. Use `isSame` to compare expressions as written.
  Both `isSame(a, 1)` and `isSame(1 + 1, 2)` are `false`. The former gets
  the [`same-of-variable` warning](/epsil/errors/#same-of-variable).
  The function `identicallyEqual` asks the prover whether the two sides are equal
  for **every** value of their free variables:
  `identicallyEqual(sin(t)^2 + cos(t)^2, 1)` is `True`, where `==` leaves
  the equation as an inert condition. It is deliberately spelled as a call,
  never as an operator — the equivalence glyphs `≡`, `≢`, and `≣` are
  rejected outright, because their bar counts cross the `=`-run lengths
  (`≡` has three bars, `≣` four) and a visual transliteration would
  silently land on the wrong tier.
- **`=` is positional.** It assigns when it is the top-level operator of a
  **statement** whose left side is a binding target — a name, or a field/index
  path rooted at one. Everywhere else it compares.

So a statement assigns:

```epsil
let count = 0
count = 5
count = count + 1
```

…while the same `=` inside any larger expression is an equation, which is what
a reader of mathematics expects:

```epsil
solve(x^2 = 4, x)        // Equal — the equation, not an assignment
if a = true { 1 } else { 2 }
[a = 1, b = 2]
```

This is why `=` needs no parentheses to be safe in a condition: `if a = true`
cannot silently assign, and the C footgun does not exist in Epsil.

As a comparison, `=` binds at the relational tier (60) like `==`, so
`if x = 5 and y` groups as `(x = 5) and y`. As an assignment it binds loosest
(10), taking the whole right-hand side.

Three consequences worth knowing:

**A function head defines the function.** As a statement, `f(x) = body`
defines the function `f`, and `f(x) := body` is the same definition. This also
applies to typed parameters, a return type and literal-pattern clauses
(`f(0) := 1`).

**A non-binding left side compares, even as a statement.** `x^2 = 4` on its own
line is the equation, because `x^2` is not a name. A bare name always assigns,
so write `==` when you mean the equation:

```epsil
let y = 0
y == 2 * x + 1           // the equation
y = 2 * x + 1            // assigns to y
```

**A chain is diagnosed.** `a = b = 5` would assign `a` the *boolean* `b == 5`,
which is never what a chained assignment means:

<!-- epsil-test: expect-diagnostics -->

```epsil
a = b = 5
```

Write `a := b := 5` to chain the assignment, or `a = (b = 5)` if the comparison
really was intended.

**A tuple pattern with a bare `=` is diagnosed.** A parenthesized left side is
not a binding target, so `(a, b) = (b, a)` is a *comparison* of two tuples
whose result is discarded — the swap it looks like silently does nothing:

<!-- epsil-test: expect-diagnostics -->

```epsil
(a, b) = (b, a)
```

Write `(a, b) := (b, a)` to
[destructure](/epsil/declarations/#destructuring-assignment), or `==` if the
comparison really was intended. The diagnostic is narrow: it fires only when
the left side is shaped exactly like the target of a destructuring assignment
(bare names, elements `a[i]`, fields `p.x`, `_`, nested tuples), so a genuine tuple equation with computed components —
`(x + 1, y) = t` — stays silent.

**A body that is only `name = value` is a warning when nothing reads its value.**
In an expression body, `=` compares and leaves the variable unchanged.
Inside a block, the same line is an assignment statement.

```epsil
let a = 0
match 1 { 1 => a = 2 }
a
```

Write `1 => { a = 2 }` to assign, or `1 => a == 2` if the comparison was
meant. An element or a field of a variable gets the same warning: write
`1 => { a[1] = 2 }` to store an element. A body whose value is read
(`let r = match k { 1 => a = 2 }`, a function literal passed to `map`), and an equation
of a free name, of a constant, of a parameter or of a pattern variable, or of
an element or a field of one, stay silent. See
[`equation-not-assignment`](/epsil/errors/#equation-not-assignment).

**An assignment in a condition is an error.** `:=` always assigns, so it
can be written in a condition where a bare `=` compares. An assignment is a
statement, not a value, and the condition of an `if` or a `while` and a guard
are operands like any other:

```epsil
if flag := true { 1 }   // error: assignment-in-operand
```

Write `==` to compare, or assign in a statement before the condition. See
[`assignment-in-operand`](/epsil/errors/#assignment-in-operand).

**Serialization uses the explicit spellings.** An expression written back out
by the formatter or serializer always uses `:=` for assignment and `==` for
comparison, never a bare `=` — so a round-trip is exact regardless of position.
`=` is an input convenience.

## Defining an operator for your own types {#overloading}

Each operator builds a call of the name in the [Precedence](#precedence)
table: `a + b` is `Add(a, b)`, `a - b` is `Subtract(a, b)`, `-a` is
`Negate(a)`, `a < b` is `Less(a, b)`, `a and b` is `And(a, b)`. Indexing
`xs[i]` is `At(xs, i)`. A function of the program with that name is what the
operator calls (see
[User names and shadowing](/epsil/naming/#user-names-and-shadowing)).

To give an operator a meaning for a type of your own, define its function
with [several clauses](/epsil/control-flow/#multiple-clauses-literal-parameters):
one clause for each combination of operand types that it handles, and one
clause with untyped parameters that calls the library operator,
[`std::Add`](/epsil/naming/#the-qualified-name-stdname), for every other
operand. A call goes to the most specific clause that matches its operands,
so numbers, lists and symbols still reach the library:

```epsil-live
type vec = tuple<x: real, y: real>

function Add(a: vec, b: vec) -> vec { vec(a.x + b.x, a.y + b.y) }
function Add(a, b) { std::Add(a, b) }

function Negate(v: vec) -> vec { vec(-v.x, -v.y) }
function Negate(a) { std::Negate(a) }

function Subtract(a: vec, b: vec) -> vec { a + -b }
function Subtract(a, b) { std::Subtract(a, b) }

function Multiply(k: real, v: vec) -> vec { vec(k * v.x, k * v.y) }
function Multiply(v: vec, k: real) -> vec { k * v }
function Multiply(a, b) { std::Multiply(a, b) }

let u = vec(1, 2)
let w = vec(3, 5)
(u + w, w - u, -u, 2 * u, u * 2, 1 + 2 * 3)
// ➔ (vec(4, 7), vec(2, 3), vec(-1, -2), vec(2, 4), vec(2, 4), 7)
```

**The operands arrive in the written order.** `u * 2` calls
`Multiply(u, 2)` and `2 * u` calls `Multiply(2, u)`, so a mixed operation
needs a clause for each order. A combination with no clause of its own goes
to the fallback clause, and the library leaves it unevaluated:

```epsil-live
type vec = tuple<x: real, y: real>
function Add(a: vec, b: vec) -> vec { vec(a.x + b.x, a.y + b.y) }
function Add(a, b) { std::Add(a, b) }

(vec(1, 2) + 1, [1, 2] + [3, 4])
// ➔ (1 + vec(1, 2), [4, 6])
```

A fallback with typed parameters, `function Add(a: number, b: number)`,
makes `vec(1, 2) + 1` an `incompatible-type` error instead, but it also
refuses the operands it does not name, such as the lists of `[1, 2] + [3, 4]`.

**Each operator is its own function.** `a - b` calls `Subtract` and `-a`
calls `Negate`: `a - b` is not rewritten as `a + -b`. Without a `Subtract`
clause for `vec`, `w - u` reaches the library `Subtract`, which is an
`incompatible-type` error. In the same way `/` calls `Divide`, `^` calls
`Power` and `%` calls `Mod`.

**Without the fallback clause, every `+` of the program goes to your
clauses**, also the `+` of two numbers, and also the `a.x + b.x` in the body
of the clause itself:

<!-- epsil-test: expect-diagnostics -->

```epsil
type vec = tuple<x: real, y: real>
function Add(a: vec, b: vec) -> vec { vec(a.x + b.x, a.y + b.y) }
[vec(1, 2) + vec(3, 5), 1 + 2]
// error: Expected `vec`, got `real` (at `a.x`), and got `1`
```

**The fallback calls `std::Add`, not `+`.** In a definition such as
`function Add(x, y) { x + y }`, the `+` calls the definition itself, and the
call never ends: the result is the error "Recursion limit exceeded".

```epsil
function Add(x, y) { x + y }
1 + 2
// ➔ Error("Recursion limit exceeded", "recursion-depth-exceeded")
```

**Write the clauses of an operator before the functions that use it.** The
check of a function body reads only the clauses declared above it: with
`function double(t: real) { t + t }` between the clause for `vec` and the
fallback clause, `t + t` is the error ``Expected `vec`, got `real` ``, though
the call would go to the fallback.

**A chain is a series of calls with two operands.** `a + b + c` calls
`Add(Add(a, b), c)`, and `reduce(xs, (s, v) => s + v, start)` calls `Add`
once for each element. A library function that adds a whole list builds one
call with all the operands: `sum(vs)` of three `vec` values calls `Add` with
three arguments, and so do `mean([1, 2, 3])` and `sum([x, y, 1])`. With only
clauses for two operands, each of these is the error "Unexpected argument".
A clause for three or more operands adds them two at a time:

```epsil-live
type vec = tuple<x: real, y: real>
function Add(a: vec, b: vec) -> vec { vec(a.x + b.x, a.y + b.y) }
function Add(a, b) { std::Add(a, b) }
function Add(a, b, c, ...more) { Add(Add(a, b), c, ...more) }

let vs = [vec(1, 2), vec(3, 5), vec(0, 1)]
(vs[1] + vs[2] + vs[3], sum(vs), mean([1, 2, 3]))
// ➔ (vec(4, 8), vec(4, 8), 2)
```

A fallback can also take any number of operands and pass them all to the
library with a spread argument:

```epsil-live
type vec = tuple<x: real, y: real>
function Add(a: vec, b: vec) -> vec { vec(a.x + b.x, a.y + b.y) }
function Add(...xs) { std::Add(...xs) }

(vec(1, 2) + vec(3, 5), 1 + 2, mean([1, 2, 3]))
// ➔ (vec(4, 7), 3, 2)
```

**Symbolic computation goes through your function too.** While a program
`Add` with an untyped fallback clause is in scope, `x + 1` with an
undeclared `x` stays `Add(x, 1)`: no clause can be chosen until the type of
`x` is known. `D`, `integrate` and
`solve` do not compute an expression that holds `+`: `D(x^2 + x, x)` gives
a form with `Derivative(Add, 1, 0)` in place of `2x + 1`. Keep the
operators in a module, as the next section shows, and do the symbolic work
in a program that does not see them.

**The effects of a clause are the effects of the operator.** When a clause
of `Add` writes a variable (`state`), every `+` of the program can have that
effect, and a function that declares its effects and writes `+` must declare
it too.

**Compiled code** interprets a program that defines an operator: see
[User names and shadowing](/epsil/naming/#user-names-and-shadowing).

### Keeping an overload in a module {#overloading-in-a-module}

An operator defined at the top level of a program applies to the whole
program. A [module](/epsil/modules/#importing-from-a-file) that defines an
operator and does not export it keeps it to itself: its functions use it,
and the program that imports them keeps the library operator. The module
exports the type and functions with ordinary names:

```epsil
// vec.epsil
export type vec = tuple<x: real, y: real>

function Add(a: vec, b: vec) -> vec { vec(a.x + b.x, a.y + b.y) }
function Add(a, b) { std::Add(a, b) }
function Multiply(k: real, v: vec) -> vec { vec(k * v.x, k * v.y) }
function Multiply(a, b) { std::Multiply(a, b) }

export function vadd(a: vec, b: vec) -> vec { a + b }
export function midpoint(a: vec, b: vec) -> vec { 0.5 * (a + b) }
```

```epsil
// main.epsil
from "./vec.epsil" import vec, vadd, midpoint
let u = vec(1, 2)
let w = vec(3, 6)
[vadd(u, w), midpoint(u, w), 1 + 2, D(x^2 + x, x)]
// ➔ [vec(4, 8), vec(2, 4), 3, 2x + 1]
```

In `main.epsil`, `u + w` is an `incompatible-type` error: its `+` is the
library `Add`. To let the importing program write `u + w`, export the
operator with an export list, `export Add`, after its clauses (an `export`
before each clause is refused: "Two exports have the name `Add`"). The
program then imports `Add` with the type, and its `+` is the module's `Add`
everywhere, with every consequence of the section above; it cannot add
clauses of its own to an imported `Add` (`import-conflict`). Export named
functions such as `vadd` when the program also does symbolic work, and the
operator when the program computes with the values and nothing else.

### Operators and protocols

A [protocol](/epsil/protocols/) does not change an operator. A protocol
member named `Add` is not what `a + b` calls, and not what `Add(a, b)`
calls either: as for `Floor` in
[When the bare name is taken, qualify](/epsil/protocols/#when-the-bare-name-is-taken-qualify),
the capitalized name of a library function calls the library, or the
function of the program with that name. The two work together the other
way: a generic function written for a protocol,
`function total(xs: list<T>) -> T where T is Zero`, can write `s + v`, and
each call goes to the operator clause for the type of the values. Write one
clause for each concrete type: an operator clause cannot be generic
(`function Add(a: T, b: T) where T is P`) when the function has other
clauses ("`Add` is defined by a generic function; it cannot be extended with
clauses").
