---
title: A Tour of Epsil
sidebar_label: A Tour of Epsil
slug: /epsil/tour/
description: "A fast, example-led introduction to Epsil: exact symbolic computation, bindings, functions, collections, conditionals, and types."
hide_title: true
date: Last Modified
---
# A Tour of Epsil

<Intro>
In one page, write and read the Epsil programs you will use most often.
</Intro>

Epsil is a language for scientific computing built on the Compute Engine. Its
most useful starting idea is that mathematical expressions retain their meaning:
they stay exact and symbolic until you explicitly ask for an approximation.

This tour is deliberately quick. It introduces the language through complete,
executable snippets and points to the guide when a feature deserves a deeper
explanation.

## Exact mathematics, when it matters

Ordinary arithmetic is exact. `1 / 3` is the rational number one third, not a
rounded floating-point value; symbolic expressions also remain available for
later manipulation:

```epsil
let share = 1 / 3
simplify(share + share + share)
// ➔ 1
```

This is valuable when a formula needs to be transformed, compared, or carried
through several steps without accumulating rounding error. Use `N()` at the
point where a decimal is actually useful — for presentation, plotting, or a
numerical algorithm:

```epsil
N(sqrt(2))
// ➔ 1.4142135623730950488
```

Names such as `simplify`, `sqrt`, and `N` are Compute Engine operators; a
library name also answers to its capitalized MathJSON spelling (`Simplify`,
`sqrt`). The names you introduce are lowercase too, and a name you declare
shadows a library name in its scope. See [Naming](/epsil/naming/).

## Names describe values

Use `let` for a name whose value will change, and `const` for one that should
not. Values themselves are immutable; `let` makes the *binding* movable.

```epsil
const secondsPerMinute = 60
let elapsed = 2
elapsed = elapsed + 1
elapsed * secondsPerMinute
// ➔ 180
```

That distinction makes it clear which programs are stateful. A collection is
never changed in place: an operation creates a new value, and you can choose
whether to bind it to a new name or replace an old binding.

```epsil
let readings = [3, 1, 2]
let sorted = sort(readings)
(readings, sorted)
// ➔ ([3, 1, 2], [1, 2, 3])
```

Read [Declarations](/epsil/declarations/) for scopes, destructuring, and type
annotations; [Evaluation](/epsil/evaluation/) explains the value-and-binding
model in depth.

## Functions read like formulas

For a one-line mathematical definition, put parameters in parentheses and the
formula after `=`:

```epsil
circleArea(r) = pi * r^2
circleArea(3)
// ➔ 9pi
```

For a function with local names or several steps, use a block. The last
expression is the result, so there is no `return` ceremony:

```epsil
function hypotenuse(a, b) {
  let squared = a^2 + b^2
  sqrt(squared)
}
hypotenuse(3, 4)
// ➔ 5
```

Function literals use `=>`. They are especially useful for a small
transformation in a pipeline. Here `|>` passes each integer to the function.

```epsil
1..5 |> n => n^2
// ➔ [1, 4, 9, 16, 25]
```

Use a named function when its name explains the operation or the body needs
room to grow; use a function literal when the transformation is local and obvious. More
forms, including recursion and multiple clauses, are in
[Control Flow](/epsil/control-flow/#functions).

## Branches produce values

`if` is an expression, not merely a way to choose which statements run. That
means it naturally fits in a definition or assignment:

```epsil
sign(n) = "positive" if n > 0 else "not positive"
sign(-7)
// ➔ "not positive"
```

Choose the compact conditional when both outcomes are simple expressions. Use
the block form when either branch needs local work:

```epsil
function describe(n) {
  if n % 2 == 0 { "even" } else { "odd" }
}
describe(42)
// ➔ "even"
```

The same expression-oriented style applies to `match` and blocks. It lets the
shape of a computation stay close to the shape of the value it produces.

## Transform collections in their natural order

Lists are ordered and indexed from 1. Ranges such as `1..10` include both
endpoints. Use a pipeline when data goes through several transformations:

```epsil
1..10
  |> n => n % 2 == 0                  // a predicate filters
  |> n => n^2                         // any other function maps
  |> sum                              // sum takes the whole list
// ➔ 220
```

[Pipelines](/epsil/pipelines/) read from input to result, rather than inside out. A stage can also
be a call, such as `filter(n => n % 2 == 0)` or `take(_, 3)`: the `_` marks
the argument position filled by the piped value.

When the result is a collection, a comprehension says the same thing in one
bracket. The bracket picks the kind: `[…]` builds a list, `{k: v …}` a dictionary,
and `setFrom([…])` a set.

```epsil
[n^2 for n in 1..10 if n % 2 == 0]
// ➔ [4, 16, 36, 64, 100]
```

A comprehension can be lazy. Change the upper bound to infinity (`oo`)
and ask for just the first three even squares. `take` limits the sequence
before `listFrom` collects it.

```epsil
[n^2 for n in 1..oo if n % 2 == 0] |> take(_, 3) |> listFrom
// ➔ [4, 16, 36]
```

Use `for` or `while` for effects such as printing each item, or when a
step depends on the state left by the previous one.

## Types document important boundaries

Epsil infers types for ordinary code, so annotations are optional. Write one
where it communicates an assumption that callers must meet:

```epsil
meanOfPair(a: real, b: real) -> real = (a + b) / 2
meanOfPair(2, 7)
// ➔ 9/2
```

Here the annotation is useful because the function models a numerical
operation, not because every local calculation requires paperwork. It lets
Epsil reject an unsuitable argument at the call boundary instead of leaving a
surprising expression downstream.

## Keep going

The [Getting Started](/epsil/getting-started/) guide shows how to run Epsil in
the REPL, from a file, and from JavaScript. Then choose a guide based on the
problem in front of you:

<ReadMore path="/epsil/examples/">
Browse **complete programs** for calculus, statistics, linear algebra,
strings, collections, and more.
</ReadMore>

<ReadMore path="/epsil/control-flow/">
Learn **functions, pattern matching, loops, blocks, and pipelines** in depth.
</ReadMore>

<ReadMore path="/epsil/from-python/">
Translate familiar **Python idioms**, including the differences that matter for
exact arithmetic and 1-based indexing.
</ReadMore>

When you need a precise rule rather than a guided explanation, use the
[Language Reference](/epsil/#language-reference).
