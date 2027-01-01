---
title: Epsil Style Guide
sidebar_label: Style Guide
slug: /epsil/style/
description: "How to write idiomatic Epsil: declarations, functions and recursion, collection pipelines, building values in loops, indexing, errors as values, inferred and declared effects, and pattern matching."
hide_title: true
date: Last Modified
---
# Style Guide

The idioms of well-written Epsil, in one place. Each rule says what to write,
why, and where the full reference is. Every example on this page is executed
by the documentation test, so the code is current.

## Expressions

Write logical conditions with `and`, `or` and `not`. Use a block for a
function body with local variables. A dictionary at the start of an
expression body needs parentheses, as in `x => ({value: x})`.

```epsil
let describe = n => {
  let small = n >= 0 and n < 10
  {label: "n = {n}", small: small}
}
describe(3).label
```

**Write coefficients next to their variables and leave a space before
units.** `2m` means twice the value of `m`. The space in `2 m` makes it
two metres. Parentheses determine whether a power applies to the whole
quantity or just the unit.

```epsil
let m = 3
(2m, 2 m, (2 m)^2, 2 m^2)
// ➔ (6, 2 m, 4 m^2, 2 m^2)
```

Keep `*` between names. For example, write `2pi * r` for a circumference.
See [Invisible multiplication](/epsil/operators/#invisible-multiplication)
and [Quantities](/epsil/literals/#quantities).

**Keep exact inputs as fractions.** When a recipe calls for a third of
a cup, write `1/3`. Ask for a decimal with `N` when you need one.

```epsil
let cups = 5 * (1/3)
(cups, N(cups, 3))
// ➔ (5/3, 1.67)
```

## Declarations

**`const` for what is fixed, `let` for what varies.** A `const` reports an
accidental write; a `let` is the honest choice for an accumulator, loop
state, or a value refined as you go.

```epsil
const g = 9.81
let speed = 0
speed = speed + g * 3
speed
// ➔ 29.43
```

**Annotate a contract, not a fact the engine already knows.** A parameter
type on a function others call is a contract worth writing; a local whose
value is `5` is already an integer. Inference types locals and infers a
parameter's type from its use, so an annotation should say something the
code does not.

```epsil
function area(r: real) -> real { pi * r^2 }
let side = 3
N(area(side), 8)
// ➔ 28.274334
```

**Destructure with a tuple pattern.** `let (q, r) = …` declares several names
at once; `(a, b) := (b, a)` writes names that exist, and evaluates the whole
right side first, so it swaps. A bare `=` at statement level assigns only to
a plain name; anywhere else it compares.

```epsil
let (q, r) = (floor(17 / 5), 17 % 5)
(q, r) := (r, q)
(q, r)
// ➔ (2, 3)
```

See [Declarations](/epsil/declarations/) and
[When to write an annotation](/epsil/types/#when-to-write-an-annotation).

## Functions and recursion

**Math style for a formula, block style for a body with statements.**
`f(x) = …` reads as the equation it is; `function f(x) { … }` is for a body
with a local `let`, a loop, or a `match`.

```epsil
square(x) = x^2
function sumOfSquares(xs: list<number>) -> number {
  let squares = [square(x) for x in xs]
  squares |> sum
}
sumOfSquares([1, 2, 3])
// ➔ 14
```

**Base cases as clauses.** A literal parameter selects a clause by value, so
a recursive definition states its base cases without an `if`.

```epsil
fib(0) = 0
fib(1) = 1
fib(n: integer) = fib(n - 1) + fib(n - 2)
fib(20)
// ➔ 6765
```

**Recursion needs no ceremony.** A one-step definition may call itself, and
two definitions may call each other, in every form; nothing has to be
declared first.

```epsil
even(n) = true if n == 0 else odd(n - 1)
odd(n) = false if n == 0 else even(n - 1)
[even(10), odd(7)]
// ➔ [true, true]
```

**Walk an expression by its parts.** A function that calls itself on a part of
its argument (an operand, the rest of a sum, the rest of a written-out list)
walks a whole expression, also when it holds symbols with no value:

```epsil
function reversed(u) {
  match u {
    f(a, b) => f(reversed(b), reversed(a))
    _ => u
  }
}
reversed(f(x, f(y, z)))
// ➔ f(f(z, y), x)
```

When the body makes the same recursive call twice, as in
`r(rest(l), x) + g(r(rest(l), x))`, the call runs once and the two places share
its value. The length of the written value can still double at each level. Equal
calls are not shared when the body changes a variable outside it or has another
effect, when it makes a function that changes a local, nor when an argument is a
function literal or a dictionary: make the call once there, with
`let q = r(rest(l), x)`, and use `q` twice.

A recursion that passes such a symbol on, and only counts down a number, is not
written out when its value grows at each level: the call stays as written. Give
the symbol a value, or use a loop. In a recursion of a function with a `bind`
parameter, the variable that the call passes there is not such a symbol.

```epsil
function power(x, n) { if n == 0 { 1 } else { x * power(x, n - 1) } }
[power(2, 3), power(y, 3)]
// ➔ [8, power(y, 3)]
```

**A function literal is for an argument.** Write `x => x^2` where a function is passed
along and a name would add nothing; name a function you call more than once.

See [Functions](/epsil/control-flow/#functions).

## Collections and pipelines

**Produce values with comprehensions and pipelines.** Use a comprehension
to describe the elements you want and a pipeline to transform or combine
them. Use `for` and `while` for effects or successive updates to state.

```epsil
(1..10)[_ % 3 == 0] |> _^2
// ➔ [9, 36, 81]
```

```epsil
1..10 |> fold((acc, k) => acc + 1/k, 0)
// ➔ 7381/2520
```

**Use brackets for a short selection.** In the first example, the test in
brackets keeps the multiples of three. The next stage squares each one.
For a longer test, name the predicate and write `xs[predicate]`. This makes
the element test explicit even if the function could take a whole list.

**Mark the piped slot with `_`.** `xs |> f` gives the value to the function
`f`, whole or one element at a time as the type of `f` says (see
[Pipe](/epsil/operators/#pipe)); when the function takes several arguments,
write a call, and `_` says which slot the value fills.

**Pipelines are lazy; materialize where you stand.** `Range`, `map`,
`filter`, `take`, `drop`, and `join` are generators that enumerate when they
are indexed, aggregated, or iterated, and a deferred mapping reads its
variables at that moment. A collection literal snapshots its elements at
once. When a later step will change a variable the pipeline reads, aggregate
or index first.

See [Pipelines](/epsil/pipelines/) and
[Collections: literals are values, pipelines are generators](/epsil/evaluation/#collections-literals-are-values-pipelines-are-generators).

## Building a list one element at a time

**Start with a comprehension when the list has a formula.** A list
comprehension can be lazy. Pipe it into `sum` to add the terms, or limit
an infinite sequence with `take` before collecting it with `listFrom`.

```epsil
[k^2 for k in 1..oo] |> take(_, 5) |> listFrom
// ➔ [1, 4, 9, 16, 25]
```

```epsil
[1 / k for k in 1..10] |> sum
// ➔ 7381/2520
```

**Growing a list in a loop is fine for lists of a few thousand elements.**
`join(xs, [k])`, `append(xs, k)` and the spread literal `[...xs, k]` all
produce a plain list literal when `xs` holds one: the engine folds a join of
list literals into one literal. Each turn copies the current list, so the
whole loop costs the square of its length — a thousand turns take under a
second on a typical machine, a hundred take a few milliseconds. Past a few
thousand elements, write the pipeline instead.

```epsil
let seen = []
for word in ["a", "b", "a"] {
  if word not in seen { seen = join(seen, [word]) }
}
seen
// ➔ ["a", "b"]
```

A loop has no iteration limit unless the host sets one (see
[Interruptibility](/epsil/evaluation/#interruptibility)), so the cost of
copying is what bounds a loop that builds a list. The measurement behind
these figures is in the
[performance note](#loop-accumulation-measured) at the end of this page.

## Indexing

**Indexing is 1-based, and a slice is a range.** `xs[1]` is the first
element and `xs[n]` the n-th; `xs[2..3]` is a slice; `first`, `last`,
`take`, and `drop` name the common cases.

```epsil
let xs = [10, 20, 30, 40]
(xs[1], xs[2..3], last(xs), first(drop(xs, 1)))
// ➔ (10, [20,30], 40, 20)
```

**A tuple is a unit, a list is a sequence.** Destructure a tuple; iterate a
list. A function that returns several values returns a tuple.

## Errors as values

**A failure is a value, not an exception.** A failing subexpression
evaluates to an error value that propagates outward; the program keeps
running. Construct one with `RuntimeError`, and let a caller decide what to
do with it.

```epsil
function reciprocal(x: number) {
  if x == 0 { RuntimeError("zero-has-no-reciprocal") } else { 1 / x }
}
[reciprocal(4), reciprocal(0) is error]
// ➔ [1/4, true]
```

**Handle an error where the value is used.** `if let v: !error = f(x)`
binds the successful value and falls to `else` otherwise; `while let`
drains a partial function; a `match` case typed `!error` does the same in
a case list. Do not test for an error with a comparison.

```epsil
function head(xs: list) { match xs { [h, ...] => h } }
if let h: !error = head([]) { h } else { "empty" }
// ➔ "empty"
```

See [Errors are values](/epsil/evaluation/#errors-are-values) and
[`if let`](/epsil/control-flow/#if-let).

## Effects

**Effects are inferred; a specifier is a contract.** A definition that
declares no effects gets them read from its body: a function that draws a
random value is `random` whether or not it says so. The engine tracks ten
effect labels (`random`, `console`, `state`, …); a function whose body
performs none is pure by inference.

```epsil
roll(n) = random(1..n)
type(roll)
// ➔ TypeFrom("(n: unknown) random -> integer")
```

**Write the specifier where the effect is part of the interface.** A
written specifier — between the parameter list and the return arrow — is a
promise the engine checks: the body's inferred effects must fit it, and
`pure` promises none, so a body that draws a random value under a `pure`
contract is rejected. Declare the effect on a function others call, so a
later edit that adds an effect is caught at the definition instead of
surprising a caller; leave inference to the rest.

```epsil
function roll(n: integer) random -> integer { random(1..n) }
let r = roll(6)
1 <= r <= 6
// ➔ true
```

**Keep effects at the edges.** A pure core is easy to test, easy to reuse
in a pipeline, and safe to evaluate lazily; put the randomness, the input,
and the printing in the function that needs them, not in a helper called
from everywhere. For a reproducible simulation, wrap the effectful part in
`withRandomSeed`.

See [Effect specifiers](/epsil/control-flow/#effect-specifiers) for the
labels, subtyping, and callback checks.

## Pattern matching

**A bare name binds; pin a value with `=`.** `match x { Pi => … }` binds a
new variable named `pi`. To compare against a value, pin it.

```epsil
classify(x) = match x {
  = pi => "pi"
  0 => "zero"
  n if n > 0 => "positive"
  _ => "other"
}
[classify(pi), classify(0), classify(3), classify(-1)]
// ➔ ["pi","zero","positive","other"]
```

**Cover every case of a closed type.** A `match` on a sum type or a
boolean that leaves a variant uncovered is reported by `epsil check`; a
final `_` case is the idiom when the remaining variants share a result.

```epsil
type light = red | green | yellow
function canGo(t: light) -> boolean {
  match t {
    green() => true
    _ => false
  }
}
canGo(red())
// ➔ false
```

See [`match`](/epsil/control-flow/#match).

## Strings

**Interpolate scalars.** `"{expr}"` splices the value of `expr`; a
collection-valued `expr` maps the string over its elements and yields a
list of strings, which is rarely what was meant.

```epsil
let n = 3
"n = {n}, n² = {n^2}"
// ➔ "n = 3, n² = 9"
```

See [Strings](/epsil/literals/#strings).

## Naming

Library operators and constants are written in lowercase (`map`, `pi`,
`print`); their MathJSON names (`Map`, `Pi`, `Print`) work too. A
user-defined variable, function, or type is lowercase as well (`total`,
`area`, `type point = …`), and a sum's variants are its constructors
(`red()`). A user name shadows a library name by scope. See
[Naming](/epsil/naming/).

## Loop accumulation, measured {#loop-accumulation-measured}

The figures in [Building a list one element at a time](#building-a-list-one-element-at-a-time)
come from this measurement, taken on one machine with the interpreter
(a compiled program copies a native array per turn and is faster still):

| Turns / elements | `map(k => k, 1..n)` | `xs = join(xs, [k])` in a loop | `xs = [...xs, k]` in a loop | `xs = listFrom(join(xs, [k]))` in a loop |
|:-----------------|--------------------:|-------------------------------:|----------------------------:|-----------------------------------------:|
| 250 | 15 ms | 127 ms | 125 ms | 165 ms |
| 500 | 8 ms | 276 ms | 272 ms | 370 ms |
| 1000 | 12 ms | 857 ms | 859 ms | 1246 ms |

The pipeline does not grow with `n` in any way that matters; every
element-per-turn form grows by a factor of about three per doubling, the
cost of copying a list that is twice as long twice as often. Before the
engine folded a join of list literals into one literal (2026-09-04), the
same loop kept a lazy `join` view with one operand per turn and re-checked
all of them on every turn: 4.7 s at 250 turns and 16.6 s at 500 on the same
kind of machine.
