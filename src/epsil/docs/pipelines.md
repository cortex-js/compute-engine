---
title: Epsil Pipelines
sidebar_label: Pipelines
slug: /epsil/pipelines/
description: "Read a calculation from left to right, select elements, and rewrite formulas with Epsil pipelines."
hide_title: true
date: Last Modified
---
# Pipelines

Five sensors report a reading. Two readings fall outside the valid range
of 0 through 100. What is the average of the rest?

```epsil-live
[12, 250, 18, -4, 15]
  |> x => x >= 0 and x <= 100
  |> mean
// ➔ 15
```

Read from the top. The first stage keeps 12, 18 and 15. The second stage
receives all three readings together. Each `|>` passes one result to the
next stage. A name for an intermediate result is useful when you want to
inspect it or use it twice.

## What does a function receive?

Start with the parameter of the function. If it accepts the whole value,
as `mean` does above, it gets that value. Otherwise a list or a range can
supply one element at a time. A predicate keeps the elements for which it
returns true. A transformation supplies a new value for each element.

```epsil-live
1..5 |> isPrime
// ➔ [2, 3, 5]
```

To get the verdicts themselves, ask for a map explicitly.

```epsil-live
1..5 |> map(isPrime)
// ➔ [false, true, true, false, true]
```

Here the square is computed once per number, then `sum` consumes the squares.

```epsil-live
1..5 |> _^2 |> sum
// ➔ 55
```

Use `filter(p)` or `map(f)` to state the traversal explicitly. A call
`f(_)` always passes the entire value to `f`. The
[operator reference](/epsil/operators/#pipe) gives the exact type rules.

## Where does the input go?

In a call, write `_` where the result of the previous stage belongs.
Here `take` receives the sorted list first and the count second.

```epsil-live
[3, 1, 4, 2] |> sort |> take(_, 2)
// ➔ [1, 2]
```

For a built-in like `map`, the pipe can fill a missing argument when
the types fit. With several possible positions, the last fitting one wins.
Write the slot explicitly when the choice matters. A call to a user-defined
function without a slot must itself produce a stage.

## Select by value or by position

Brackets let you ask a question about each element. In the next example,
the first `_` is the entire list. The second `_` belongs to the test inside
the brackets. It stands for one number.

```epsil-live
[3, 1, 4, 2] |> _[_ > 2]
// ➔ [3, 4]
```

You can write the same test as `filter(x => x > 2)`. A set in brackets
keeps its members in input order.

```epsil-live
[3, 1, 4, 2][set(1, 4)]
// ➔ [1, 4]
```

A set can also be a stage. Give it one reading and it tests membership,
so `250 |> interval(0, 100)` gives `false`. Give it a list and it keeps
the members. Here is the sensor example again with the valid range named.

```epsil-live
let valid = interval(0, 100)
[12, 250, 18, -4, 15] |> valid |> mean
// ➔ 15
```

A lone `_` in brackets can take the piped index. Here the input is 2,
so the result is the **second** number.

```epsil-live
2 |> [3, 1, 4, 2][_]
// ➔ 1
```

A list of positions can reorder and repeat values. A boolean mask keeps
positions in their original order.

```epsil-live
[10, 20, 30][[3, 1, 3]]
// ➔ [30, 10, 30]
```

```epsil-live
[10, 20, 30][[true, false, true]]
// ➔ [10, 30]
```

If a test needs both the list and an element, give the list a name.
For the last element use `xs |> x => x[length(x)]`. In
`xs |> _[length(_)]`, the inner slot introduces a predicate and
`length` returns a number. See [Selecting elements](/epsil/reference/collections/#selecting-elements).

## Sort, then select a field

Each key of `by` describes one element. Here `_.age` asks for a person's
age. The next stage takes the names of the sorted people.

```epsil-live
let people = [{name: "Ada", age: 36}, {name: "Alan", age: 41}]
people |> by(_.age) |> _["name"]
// ➔ ["Ada", "Alan"]
```

To put the largest value first and preserve ties, reverse the **ordering**.
Alice and Carol have the same score and keep their original order.

```epsil-live
let rows = [("Alice", 2), ("Bob", 1), ("Carol", 2)]
rows |> reverse(by(_[2]))
// ➔ [("Alice", 2), ("Carol", 2), ("Bob", 1)]
```

Reversing the **result** also reverses the ties.

```epsil-live
let rows = [("Alice", 2), ("Bob", 1), ("Carol", 2)]
rows |> by(_[2]) |> reverse
// ➔ [("Carol", 2), ("Alice", 2), ("Bob", 1)]
```

See [reusable orderings](/epsil/reference/collections/#reusable-orderings)
for multiple keys and custom comparisons. Use [spans](/epsil/reference/collections/#spans)
to take a prefix, a suffix or every other element.
To change several values in place, see
[Updating a selection](/epsil/reference/collections/#updating-a-selection).

## Look up keys and convert measurements

A dictionary maps each key to its value. A missing price keeps its position
in the result, so the second entry still refers to the kiwi.

```epsil-live
let prices = {pear: 2, apple: 3}
["pear", "kiwi"] |> prices
// ➔ [2, NaN]
```

A unit after the pipe converts a quantity. To give a number its first
unit, write the unit directly after the number.

```epsil-live
2 feet |> inches
// ➔ 24 in
```

A name after the pipe is a function when the program or the library
defines it, and a unit otherwise. A few units have the name of a library
function: `90 s |> min` calls the function `min` and gives `90 s`. Write
the unit as a string to convert. A string also writes a compound unit, as
the unit operand of `unitConvert` does.

```epsil-live
90 s |> "min"
// ➔ quantity(3/2, min)
```

```epsil-live
1 gal/s |> "gal/min"
// ➔ 60 gal/min
```

## Ask several questions of one input

What are the lowest, highest and average readings? A tuple of functions
gives the whole input to each function, from left to right.

```epsil-live
[12, 18, 15] |> (min, max, mean)
// ➔ (12, 18, 15)
```

Give each result a name with a dictionary of functions.

```epsil-live
[12, 18, 15] |> {low: min, high: max}
// ➔ {"low": 12, "high": 18}
```

Each branch must be a function. To take a prefix, write `xs => take(xs, 3)`.
The input is evaluated once. A finite lazy input that fits the
[materialization cap](/epsil/reference/collections/#the-materialization-cap)
is listed once and shared. A larger pure input can be read again by each
branch. If a branch fails, the later branches do not run.

## Rewrite a formula

The two arrows answer different questions. Use `=>` to name a function
parameter, as in the sensor example. Use `->` to replace a matching part
of a formula.

```epsil-live
x^2 + 2x + 1 |> x -> 1
// ➔ 4
```

A list of rules makes one pass. The new `y` produced by the first rule
survives that pass.

```epsil-live
[x, y] |> [x -> y, y -> 2]
// ➔ [y, 2]
```

Two stages make two passes. The second visits both occurrences of `y`.

```epsil-live
[x, y] |> x -> y |> y -> 2
// ➔ [2, 2]
```

In a rule pattern, `_` is a wildcard and `_x` captures a match.
See [Rule](/epsil/reference/core/#rule) for conditions and
[evaluation](/epsil/evaluation/) for when a stage sees a formula before
it evaluates.

## How much work runs?

A range and the views produced by `map` and `filter` can supply values on
demand. You can start with an infinite range if the consumer stops.

```epsil-live
1..oo |> isPrime |> take(_, 4)
// ➔ [2, 3, 5, 7]
```

Keep callbacks pure when possible. A lazy view can read a variable when
you consume it, and another traversal can run the callback again. To
keep a finite result before changing a variable, use `listFrom`. Bound
an infinite input before trying to sort it or compute its total.
