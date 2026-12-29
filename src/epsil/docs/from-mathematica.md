---
title: Epsil for Mathematica Users
sidebar_label: From Mathematica
slug: /epsil/from-mathematica/
description: "A translation guide from the Wolfram Language to Epsil: idiom-by-idiom mappings for expressions, lists, iterators, pattern matching and calculus, plus the surface forms that look alike but differ."
hide_title: true
date: Last Modified
---
# Epsil for Mathematica Users

A working translation guide for anyone coming from the Wolfram Language. Every
Epsil example on this page is executed by the documentation test suite and
its `// ➔` output verified.

**What carries over.** Almost all of the mental model. Values are symbolic
expressions; evaluation is exact unless you ask for a number; the library
is written in lowercase (`simplify`, `solve`, `integrate`, `limit`, `series`,
`factor`, `expand`) and the Wolfram spelling with a capital works too
(`simplify`, `solve`); `D`, `N` and the linear-algebra operators keep their
names; user names are lowercase and shadow a library name by scope; a
Wolfram iterator `{k, 1, n}` is `k in 1..n` in `sum`, `product` and `table`
(the tuple `(k, 1, n)` is also accepted), and the tuple `(k, 1, n)` in
`integrate`; `1..5` is `Range[5]`; indexing is 1-based and `-1`
is the last element; arithmetic threads over lists the way a `Listable`
function does.

**What to unlearn.** Four things:

1. **Function application uses parentheses**: `f(x)`, not `f[x]`. Square
   brackets are indexing (Wolfram's `[[…]]`).
2. **`{…}` is a dictionary, not a list.** An Epsil list is `[1, 2, 3]`. A set
   is written with its constructor: `set(1, 2, 2)` is the *set* `set(1, 2)`.
   A bare `{1, 2, 3}` is an error.
3. **`=` assigns only as a whole statement; inside an expression it is `Equal`.** `->` is a key/value pair. `:=` always assigns and `==` always compares
   (as in Wolfram), but replacement rules must be written `Rule(x, 3)`.
4. **There is no `%`**, no `Out[]`, and no notebook history. `%` is the
   remainder operator.

## Expressions and Evaluation

| Wolfram | Epsil |
|:--|:--|
| `f[x]`, `sin[x]` | `f(x)`, `sin(x)` |
| `x = 5` | `let x = 5` |
| `f[x_] := x^2` | `f(x) = x^2` |
| `f = Function[x, x^2]` | `f = x => x^2` |
| `#^2 &` | `x => x^2` — no slot/`&` syntax |
| `expr /. x -> 3` | `replaceAll(expr, Rule(x, 3))` |
| `expr /. f[x_] /; x > 1 -> 0` | `replaceAll(expr, Rule(f(_x), 0, x => x > 1))` |
| `a b c /. a b -> z` | `replaceAll(a*b*c, Rule(a*b, z))` — a rule for a product or a sum also replaces some of the factors or terms |
| `a == b`, `SameQ[a, b]` | `a == b`, `a === b` — see below |
| `expr // N` | `expr \|> N` (or `~>`) |
| `N[expr]`, `N[expr, 25]` | `N(expr)`, `N(expr, 25)` |
| `Hold[expr]` | `Hold(expr)` quotes syntax. Inside it `evaluate(e)` inserts a value and `ReleaseHold(h)` splices syntax. Use `HoldValues(expr)` to evaluate with assigned symbols kept symbolic. |
| `SetAttributes[f, HoldAll]; f[e_] := …` | `hold f(e) = …` — the whole definition holds its arguments. For `HoldFirst`, mark the parameter: `f(hold e, n) = …` holds `e` and evaluates `n` |
| `print[x]` | *(no printing)* — the program's value is its **last statement** |
| `%`, `Out[3]` | *(no history)* — bind with `let` |
| `(* comment *)` | `// comment` or `/* comment */` |
| `expr;` to suppress output | `;` is a statement separator, nothing is suppressed |

```epsil
f(x) = x^2 + 1
(f(3), D(f(x), x), integrate(f(x), (x, 0, 1)))
// ➔ (10, 2x, 4/3)
```

Only the value of the **last** statement is returned; an earlier statement
that evaluates to an error value also raises a diagnostic, so nothing vanishes
silently.

To replace in the value of a variable, use
`replaceAll(expr, Rule(x, 3))`. For a compound target, use
`evaluate` to compute it before matching. See
[explicit evaluation](/epsil/evaluation/#asking-for-a-value-explicitly).

### `==` vs `===` (Wolfram's `SameQ`) {#equality-vs-sameq}

`==` evaluates the operands and may leave an unresolved *condition*
such as `x == y`, which you can hand to `solve`. Like Wolfram's `SameQ`,
`===` compares the structure of the evaluated values and always answers
`True` or `False`.

```epsil
(sin(pi) == 0, sin(pi) === 0, x === y, 1 === 1.0)
// ➔ (true, true, false, true)
```

Unlike Wolfram's `Equal`, `==` has no tolerance: two floats are equal only
when they have the same value at the working precision, so
`1e-11 == 1e-12` is `false` and `1e-11 > 1e-12` is `true`. To compare two
computed values within the absolute tolerance `1e-10`, write `a ~= b`
(or `a ≈ b`). For another tolerance, write `abs(a - b) < eps`.

One caveat for Wolfram users: `SameQ[1, 1.]` is `False` there, because `1` and
`1.` are different *kinds* of number. In Epsil `1 === 1.0` is `True` — the
lexer folds `1.0` to the integer literal `1`, and `===` compares number leaves
by exact value, so `0.5 === 1/2` is `True` too.

With `let a = 1`, `a === 1` is `true`. Use `isSame` for the expressions as
written. For example, `isSame(1 + 1, 2)` is `false`. The name in
`isSame(a, 1)` stays a name and gets the
[`same-of-variable` warning](/epsil/errors/#same-of-variable).

## Lists and Parts

| Wolfram | Epsil |
|:--|:--|
| `{1, 2, 3}` (list) | `[1, 2, 3]` — braces make a **dictionary**; a set is `set(1, 2, 3)` |
| `xs[[i]]` | `xs[i]` — 1-based, as in Wolfram |
| `xs[[-1]]`, `first`, `last`, `rest` | `xs[-1]`, `first(xs)`, `last(xs)`, `rest(xs)` |
| `xs[[2 ;; 4]]` | `xs[2..4]` |
| `m[[i, j]]` | `m[i, j]` (or `m[i][j]`) |
| `Range[n]`, `Range[2, 10, 2]` | `1..n` (empty when `n < 1`, as `Range[n]` is); `Range(2, 10, 2)` |
| `length`, `sort`, `reverse`, `flatten` | same names |
| `Total[xs]` | `sum(xs)` |
| `Select[xs, f]` | `filter(xs, f)` |
| `count[xs, v]`, `count[xs, f]` | `count(xs, v)`, `count(xs, f)` — `count(xs)` is the length |
| `map[f, xs]`, `f /@ xs` | `map(f, xs)` — same order |
| `fold[f, init, xs]` | `fold(f, init, xs)` |
| `apply[f, {a, b}]`, `f @@ t` | `apply(f, (a, b))`, or spread: `f(...t)` |
| `position[xs, v]` | `indexOf(xs, v)` |
| `append[xs, v]`, `join` | `append(xs, v)`, `join(xs, ys)` |
| `tally`, `partition` | same names (`tally` returns a `(values, counts)` pair) |
| `<\|"a" -> 1\|>` (association) | `{"a": 1}`; read with `d["a"]` or `d.a`, enumerate with `keys`/`values` |
| `union`, `intersection` | same names, returning a set |

```epsil
let xs = [3, 1, 4, 1, 5]
(xs[1], xs[-1], xs[2..4], length(xs), sort(xs))
// ➔ (3, 5, [1,4,1], 5, [1,1,3,4,5])
```

`count` covers all three Wolfram spellings — the plain length, a value to
match, and a predicate:

```epsil
let xs = [3, 1, 4, 1, 5, 1]
(count(xs), count(xs, 1), count(xs, k => k > 2))
// ➔ (6, 3, 3)
```

Lists and sets are genuinely different types, so the bracket/`set` distinction
is not cosmetic:

```epsil
(type(set(1, 2, 3)), type([1, 2, 3]))
// ➔ (TypeFrom("set<integer>"), TypeFrom("vector<integer^3>"))
```

### Threading over lists

Arithmetic and the elementary functions thread over lists, so a `Listable`
habit transfers directly. Matrices multiply as matrices:

```epsil
([1, 2, 3] + 1, [1, 2, 3] * [4, 5, 6], sin([0, pi]))
// ➔ ([2,3,4], [4,10,18], [0,0])
```

```epsil
let A = [[2, 1], [1, 3]]
(determinant(A), inverse(A), A * [1, 1])
// ➔ (5, [[3/5,-1/5],[-1/5,2/5]], [3,4])
```

## Iterators and Table

A Wolfram iterator `{var, lo, hi}` is `var in lo..hi` in Epsil: an index over
a collection. `sum`, `product` and `table` read it; the tuple `(var, lo, hi)`
is also accepted, and `integrate` takes the tuple. `(var, hi)` counts from 1,
and `sum`, `product` and `table` also take a step, `(var, lo, hi, step)`:

```epsil
let squares = table(k^2, k in 1..5)
(sum(squares), sum(1/k^2, (k, 1, Infinity)), product(k, (k, 1, 5, 2)))
// ➔ (55, 1/6 * pi^2, 15)
```

`D(expr, x, x)` takes a second derivative (Wolfram's `D[expr, {x, 2}]`).
A single name supplies its stored formula. Function parameters supply
their values even inside compound formulas. Use `evaluate` to insert
a stored coefficient. For a formula stored with `Hold`, use
`ReleaseHold(expr)` in the same position.

```epsil
table(k^2, (k, 5)) |> sum
// ➔ 55
```

`table` produces its values on demand as `sum` consumes them. The same
pipeline works with a function literal. Here `g` acts on each element of
`1..4` and `sum` combines the results.

```epsil
let g = x => x^2 + 1
(g(3), 1..4 |> g |> sum)
// ➔ (10, 34)
```

## Control Flow and Pattern Matching

| Wolfram | Epsil |
|:--|:--|
| `If[c, a, b]` | `a if c else b`, or `if c { a } else { b }` — an expression |
| `Which[c1, a, c2, b, True, z]` | `if c1 { a } else if c2 { b } else { z }` |
| `Switch[x, 0, "zero", _, "other"]` | `match x { 0 => "zero"; _ => "other" }` |
| `Cases[xs, patt]` | `filter` with a predicate, or `map` over a `match` |
| `Do[body, {k, 1, n}]` | `for k in 1..n { body }` |
| `While[c, body]` | `while c { body }` |
| `Module[{t}, body]` | `do { let t = …; body }`, or a `function` block |
| `With[{t = v}, body]` | `do { const t = v; body }` |
| `Block[{x}, body]` | *(no dynamic scoping)* — Epsil is lexically scoped |

`match` replaces the whole `Switch`/`Which`/`Cases` family. It is structural
and total: it always selects a case, and a bare identifier in pattern position
**binds** rather than compares. Guards use `if`, and `= expr` pins a value.

```epsil
classify(z) = match z {
  0 => "zero"
  n if n > 0 => "positive"
  _ => "negative"
}
[-2, 0, 5] |> map(classify)
// ➔ ["negative", "zero", "positive"]
```

Because a pattern is parsed as an ordinary expression, matching on operator
structure comes for free — a case pattern `a + b` destructures an `Add` and
captures its operands, the Wolfram `Plus[a_, b_]` idiom. Blank patterns are
spelled differently: `_` is the wildcard, `name` is a named capture (Wolfram's
`name_`), `:integer` tests a type (`_Integer`), `name: type` adds a type guard (`name_Integer`), and `...rest`
captures the remainder of a list (`___`). See
[Control Flow](/epsil/control-flow/#match) for the full pattern grammar.

Scoping constructs are blocks:

```epsil
function area(r) {
  let c = pi
  c * r^2
}
(area(2), area(3))
// ➔ (4pi, 9pi)
```

## Symbolic Mathematics

This is the part that needs the least translation:

| Wolfram | Epsil |
|:--|:--|
| `simplify`, `expand`, `factor` | same names |
| `solve[x^2 == 4, x]` | `solve(x^2 == 4, x)` |
| `solve[{e1, e2}, {x, y}]` | `solve([e1, e2], [x, y])` — lists in brackets |
| `D[f, x]`, `D[f, {x, 2}]` | `D(f, x)`, `D(f, x, x)` |
| `integrate[f, x]`, `integrate[f, {x, a, b}]` | `integrate(f, x)`, `integrate(f, (x, a, b))` |
| `limit[f, x -> 0]` | `limit(f, x, 0)` |
| `series[f, {x, 0, n}]` | `series(f, x, 0)` — the tail is a `bigO` term |
| `Det`, `inverse`, `transpose`, `eigenvalues` | `determinant`, `inverse`, `transpose`, `eigenvalues` |
| `dot`, `cross`, `linearSolve` | same names |
| `Fourier[u]`, `InverseFourier[v]`, `FourierParameters -> {a, b}` | `fourier(u)`, `inverseFourier(v)`, `fourier(u, {parameters: (a, b)})` — same default; a list of exact numbers stays unevaluated, `N(fourier(u))` computes it |
| `pi`, `Infinity`, `I`, `E` | `pi`, `Infinity`, **`i`**, **`e`** — lowercase |
| `PrimeQ`, `nextPrime`, `factorInteger`, `divisors` | `isPrime`, `nextPrime`, `factorInteger`, `divisors` |
| `binomial`, `gcd`, `lcm`, `n!` | same |

```epsil
(solve(x^2 - 5x + 6 == 0, x), simplify((x^2 - 1)/(x - 1)), factor(x^2 - 4))
// ➔ ([3,2], x + 1, (x - 2) * (x + 2))
```

```epsil
(limit((1 + 1/n)^n, n, Infinity), series(cos(x), x, 0))
// ➔ (e, 1 - 1/2 * x^2 + 1/24 * x^4 + BigO(x^6))
```

`N` takes an optional precision, and the engine works to arbitrary precision:

```epsil
N(pi, 25)
// ➔ 3.141592653589793238462643
```

## Traps

Surface forms that look like Wolfram but behave differently.

| You write | What actually happens | Write instead |
|:--|:--|:--|
| `f[x]` | `f` *indexed* at `x` — an `incompatible-type` error value, not a call | `f(x)` |
| `{1, 2, 3}` for a list | An error (`brace-set-literal`): braces make a dictionary | `[1, 2, 3]` |
| `E`, `I` | Ordinary undeclared symbols — they stay symbolic, silently | `e`, `i` |
| `expr /. x -> 3` | `->` builds a `KeyValuePair`, not a `Rule` | `replaceAll(expr, Rule(x, 3))` |
| `%` for the last result | `%` is the `Mod` operator | bind results with `let` |
| `x = 4` inside `solve` | Works as expected — inside an expression `=` is `Equal`, so `solve(x^2 = 4, x)` is the equation | *(nothing to change)* |
| `expr;` to suppress | `;` only separates statements | *(nothing to suppress)* |
| `Total`, `Select`, `Cases`, `MemberQ`, `Accumulate`, `Nest` | Unknown names: the call stays **symbolic and inert**, with a did-you-mean warning naming the Epsil operator | `sum`, `filter`, `filter`, `contains(xs, v)`, `scan`, `iterate` |
| `Ceiling`, `Quotient`, `IntegerPart` | Inert (with a did-you-mean warning) | `ceil`, `floor(a/b)`, `floor` |
| `StringLength` | `length(s)` — a string is a collection of its characters | |
| `toUpperCase`, `toLowerCase` | Same names, same meaning | *(nothing to change)* |
| `stringReplace[s, t -> r]` | `stringReplace` takes positional arguments, not rules | `stringReplace(s, t, r)` |
| `StringJoin["ab", "cd"]` | A type error: `stringJoin` takes ONE list plus an optional separator, and `"ab"` is not a list | `join("ab", "cd")`, or `"{a}{b}"` |
| `StringRiffle[parts, sep]` | Unknown name: the call stays **symbolic and inert**. The collection-plus-separator form is `stringJoin`'s second argument | `stringJoin(parts, sep)` |
| `StringPosition`, `StringContainsQ`, `StringStartsQ`, `StringEndsQ` | Unknown names: **inert**. The Epsil family is generic over indexed collections and character-wise on strings, and `rangeOf` answers one *span* (or `missing`), not a list of spans | `rangeOf(s, t)`, `containsSequence`, `startsWith`, `endsWith` |
| `StringTrim`, `StringPadLeft`, `StringPadRight` | Unknown names: **inert** (`StringTrim` gets a did-you-mean warning) | `trim`/`trimStart`/`trimEnd`, `padStart`, `padEnd` |
| `ToExpression["3.14"]` | Unknown name: **inert**. Parsing a numeral is its own operator, and answers an error value (never `NaN`) on text that is not one | `numberFrom("3.14")` |
| `RandomReal[]`, `RandomInteger[n]` | Inert (with a did-you-mean warning) | `random()`, `random(1..n)` |
| `SameQ[1, 1.]` | `1 === 1.0` is `True` — the lexer folds `1.0` to `1` | *(nothing — but don't read `===` as type-aware)* |
| `3!^2` | Diagnostic — the lexer reads `!^` as one token | `3! ^ 2` |
| `a +b` | Diagnostic — an infix operator needs spaces on both sides or neither | `a + b` or `a+b` |

The rows about inert names deserve emphasis: **an unknown name is not an
error.** Epsil leaves the call symbolic (with a did-you-mean warning
when a close library name exists), exactly the way Wolfram leaves `Foo[1]`
unevaluated. A program that calls `Total(xs)` therefore returns the unevaluated
`Total([…])` rather than a number — when a result looks unfinished, check for
an inert head.

The most-reached-for Wolfram names are curated into that warning, so
`Total(xs)` reports `did you mean Sum` and `Select(xs, f)` reports
`did you mean Filter`. The suggestion is only a pointer to the right
neighborhood — it is **not** an alias, and the call shape may differ
(`Accumulate[xs]` becomes `scan(xs, Add)`, with an explicit combining
function). `MemberQ[xs, v]` maps directly to `contains(xs, v)`, same
argument order.

Also worth knowing: lazy collection operators (`Range`, `map`, `filter`,
`take`, `table`) enumerate only when materialized. Aggregate or index where
you stand.

## Next

<ReadMore path="/epsil/examples/">
**~70 complete programs**, all verified — number theory, calculus, linear
algebra, units, strings, and reproducible randomness.
</ReadMore>

<ReadMore path="/epsil/control-flow/">
**Control flow** in full — the complete `match` pattern grammar, blocks,
loops, and function forms.
</ReadMore>

<ReadMore path="/epsil/for-agents/">
The **condensed language card** — the same material at reference density.
</ReadMore>
