---
title: Epsil Evaluation
sidebar_label: Evaluation
slug: /epsil/evaluation/
description: "How an Epsil program evaluates: top-level statements run sequentially in one session scope, values stay exact, and errors are ordinary values."
hide_title: true
date: Last Modified
---
# Evaluation

A whole program is prepared before any statement executes. Types and
protocols come first, then function definitions with their paired signature
declarations, then all remaining statements in source order. Statements are
evaluated **sequentially** in that canonical order, and the program's value
is the **last statement's** value:

```epsil
let x = 5
x = x + 3
x
// ➔ 8
```

No scope is pushed around the whole program: declarations persist across
statements, and across cells in a notebook or inputs in a REPL that share one
session. Blocks and function bodies still push their own lexical scopes (see
[Control Flow](/epsil/control-flow/)). A later program may redeclare a
session name and establish a new type; assignment keeps the existing
binding's contract. See [Declarations](/epsil/declarations/).

## Symbolic by default

When you factor a scalar polynomial with numeric coefficients in an
explicit variable, the result keeps that variable symbolic. Use
`evaluate` to read its value where you need it.

```epsil
let k = 7
let p = factor(k+1, k)
k = 10
[p, evaluate(p)]
// ➔ [k + 1, 11]
```

This rule covers the two-argument form. Without the variable,
`factor` reads ordinary names as usual. Each `evaluate` opens one
layer of polynomial arithmetic. To evaluate an element of a list,
apply `evaluate` to that element.

Values stay **exact** unless you ask otherwise. A transcendental of an exact
argument stays symbolic —

```epsil
ln(2)
```

evaluates to the symbolic `ln(2)` (the MathJSON `["Ln", 2]`), not a decimal
approximation.

**Numeric approximation is explicit**, via `N(expr)` — it is a function
call, not a language mode:

```epsil
N(ln(2))
```

evaluates to `0.6931471805599453…`.

`N(expr)` can round intermediate values. When the result depends on a rounding
function or a comparison, use `N(evaluate(expr))`: it computes the exact value
first, and rounds only the result.

```epsil
thirds(xs: list<number>) = sum(floor(3 * xs))
N(evaluate(thirds([1/3, 2/3, 1])))
// ➔ 6
```

The exact computation can be much slower, for example in a loop that computes
each value from the previous one. Use `N(expr)` there.

## Values and bindings

Epsil keeps apart two things many languages blur together:

- A **value** — a number, a string, a list, a dictionary, a function — is
  **immutable**. Once it exists, nothing anywhere can change it.
- A **binding** — the association between a name and a value — is the part
  that changes. `let` introduces a binding you may reassign; `const` one you
  may not. See [Declarations](/epsil/declarations/).

Everything below follows from those two sentences. Two kinds of values are
the exception, made to change in place: an object (a value of an
`object{…}` type) and an array (see
[Arrays](/epsil/evaluation/#arrays)).

**There is no in-place modification.** An assignment to an element,
`xs[2] = 9`, does not change the list: it builds a new list and rebinds the
name, as `xs = replaceAt(xs, 2, 9)` does. Another name that holds the old
list keeps it:

```epsil
let xs = [1, 2, 3]
let ys = xs
xs[2] = 9
[xs, ys]
// ➔ [[1, 9, 3], [1, 2, 3]]
```

So the target must be a name that the program can assign: with
`const xs = [1, 2, 3]`, `xs[2] = 9` is the error `constant-assignment`. An
element of a nested list has the same form, `m[2][1] = 9` or `m[2, 1] = 9`,
which rebinds `m`.

A write that cannot give a list is an error, and the name keeps its value. A
position past the end, zero or not an integer is the error `out-of-range`
(`xs[5] = 9` when `xs` has three elements); the length of a string is its
number of characters. A target with no value is the error
`assignment-to-list-element`, and a target that is a number is the error
`incompatible-type` that `replaceAt` gives, and so is a target that is a
tuple: a tuple is a value, not a collection (`p[1] = 5` with `p = (1, 2)`).
A string is written as `replaceAt` writes it, and gives a list: with
`s = "abc"`, `s[1] = "z"` gives the list of characters `["z", "b", "c"]`. A
string position on a list (`xs["a"] = 9`) is the error `incompatible-type`,
because `replaceAt` takes only an integer position in a list. A
position that is a name with no value (`xs[k] = 9` with `k` unknown) leaves
the write unevaluated, and `xs` holds it.

An entry of a dictionary has the same form, with a string key: `d["k"] = v`
rebinds `d` to a copy with the entry `k -> v`, as `d = replaceAt(d, "k", v)`
does. The entry is added when `d` has no key `k`, and its value is replaced
otherwise. Another name that holds the old dictionary keeps it:

```epsil
let d = {"a": 1}
let e = d
d["b"] = 2
d["a"] = 5
(d, e)
// ➔ ({"a": 5, "b": 2}, {"a": 1})
```

A local whose first value is a dictionary holds a dictionary of any keys
later, with values of the widened type of its first values: after
`let d = {"a": 1}`, `d["b"] = "x"` is an error, and `d` keeps its value.
Declare the type (`let d: dictionary<number | string> = …`) to hold values of
more types. A local whose first value is a record with values of several
types (`{ok: true, x: 1}`) keeps its keys, and a write of another key is an
error too. The type of each of its fields is widened (`x` holds a
`number`). A key in a nested target (`d["a"][1] = 9`), and a key with
no value when the write runs, are the error `assignment-to-list-element`. Each write copies the dictionary, so a write
costs time in proportion to the number of entries.

Operators never modify what you hand them — `append`, `sort`, `join`,
`map`, `filter` all return a **new** collection:

```epsil
let xs = [3, 1, 2]
let ys = sort(xs)
(xs, ys)
// ➔ ([3, 1, 2], [1, 2, 3])
```

**Reassigning one name never disturbs another.** Two names holding the same
value are independent, because there is no way to reach a value *through* a
name and alter it:

```epsil
let a = [1, 2, 3]
let b = a
a = [9, 9, 9]
b
// ➔ [1, 2, 3]
```

This is what makes a value safe to pass around: no function you call, and no
name you assign to, can change a collection out from under you. There are no
references, no aliasing and no object identity — two collections are the same
when they have the same contents, and that is all `==` ever asks:

```epsil
[1, 2, 3] == [1, 2, 3]
// ➔ true
```

**A parameter is a binding of its own.** A function may reassign its
parameter; the caller's binding is untouched:

```epsil
function reset(v) {
  v = 0
  v
}
let n = 7
let r = reset(n)
(n, r)
// ➔ (7, 0)
```

**A closure captures the binding, not a snapshot of its value.** This is the
one place where the distinction is directly visible. A function that refers
to an outer name reads that name's *current* value each time it runs:

```epsil
let x = 1
f() = x
x = 2
f()
// ➔ 2
```

Each call of an enclosing function creates fresh bindings, so closures made
by separate calls have separate state, while closures made by the same call
share it:

```epsil
function counter() {
  let n = 0
  function bump() scope { n = n + 1; n }
  bump
}
let c1 = counter()
let c2 = counter()
(c1(), c1(), c2())
// ➔ (1, 2, 1)
```

`c1` and `c2` count independently.

`bump` writes to `n`, which belongs to the enclosing call rather than to
`bump` itself. Writing to a binding outside the function is the `scope`
effect, and it must be declared — without the specifier the definition is
rejected and `counter()` never produces a callable. See
[Effect specifiers](/epsil/control-flow#effect-specifiers). A local of the
function body is declared with `let`: each call gets its own binding, a later
declaration of the same name is not written, and it is not the `scope` effect
(see
[Reassignment vs. declaration](/epsil/declarations/#reassignment-vs-declaration)):

```epsil
function step(k) { let s = k * 2; s + 1 }
let s = 10
(step(1), step(2), s)
// ➔ (3, 5, 10)
```

A read of such a local before its declaration in the function body
(`function step(k) { let r = s; let s = k; r }`) is the
`read-before-declaration` error, and an assignment to a name that is not
declared (`function g(c) { if c { t = 1 }; t }`) is the
`assignment-to-undeclared-variable` error; `epsil check` reports both before
the program runs.

Reach for `const` when a name should not move at all. Constness is a property
of the *binding*, not of the value it holds — every value is immutable
already — and writing to one yields an `Error` value rather than quietly
taking effect:

```epsil
const c = 1
c = 2
```

## Arguments are values — unless the function holds them {#arguments-are-values-unless-the-function-holds-them}

A call evaluates its arguments first and hands the function their values:
with `let a = 3`, `f(a + 1)` receives `4`. A function declared with the
`hold` prefix instead receives each argument **as written** — canonicalized
and bound in the caller's scope, but not evaluated — and evaluates it only
where its body reads it, so it can inspect the expression (`head(e)`),
transform it, or decide whether to evaluate it at all:

```epsil
let a = 3
hold f(e) = head(e)
f(a + 1)
// ➔ Add
```

The `hold` prefix holds every parameter; a `hold` marker on one parameter
(`f(hold e, n) = …`) holds only that one, and the other arguments are
evaluated as usual. A held parameter read twice is evaluated twice — read
it once into a `let` when that matters. See
[Hold functions](/epsil/control-flow/#hold-functions).

### Asking for a value explicitly

For `evaluateAt`, a formula uses unknown names first. If all its names
already have values, the point can still replace a variable. For example,
after running `let c = 5` in another cell, `evaluateAt(c + 1, 3)` gives 4.
To keep `c` fixed, name the parameter explicitly. Then
`evaluateAt(t => c + 1, 3)` gives 6.

Some library functions take an expression or a name in a particular
position. Use `evaluate` to supply a value in that position.
For example, `replaceAll` matches the target before evaluating the result.
To match the expression stored in a list, read it first.

```epsil
let k = [h^2, 3h]
(replaceAll(k[2], Rule(h, 2)), replaceAll(Evaluate(k[2]), Rule(h, 2)))
// ➔ (3h, 6)
```

A name on its own supplies its value, including a function argument.
With `let e = x^2`, `replaceAll(e, Rule(x, 3))` gives 9. An unbound name
supplies the symbol. A compound input keeps its written names, even
when it simplifies to one name. To supply a literal name, splice it
from a quotation.

```epsil
let k = 7
let r = Rule(k, 3)
(replaceAll(k, r), replaceAll(k+0, r), replaceAll(ReleaseHold(Hold(k)), r))
// ➔ (7, 3, 3)
```

A wildcard carries the free names of the part it matched. In the
following rule, the parameter of `map` supplies 1. The `t` matched by
`_x` stays free.

```epsil
replaceAll(sin(t), Rule(sin(_x), map(t => t + _x, [1])))
// ➔ [t + 1]
```

For structural replacement, hold the target. The rule can match inside
the wrapper, which keeps the result unevaluated.

```epsil
replaceAll(Hold(x^2), Rule(x, 3)) // Hold(3^2)
ReleaseHold(replaceAll(Hold(x^2), Rule(x, 3))) // 9
```

A rule can itself come from a variable or a list. Its left side is a
pattern. Write `Rule(Evaluate(names[i]), 5)` to use the value of a list
element as the pattern.

Escapes work anywhere inside the target or pattern, up to the next
quotation. `evaluate` inserts a value. `ReleaseHold` splices one layer of
syntax. For example, the first rule below sees `x^2` and the second sees
`9`.

```epsil
let x = 3
let p = Hold(x^2)
(replaceAll(ReleaseHold(p), Rule(x, 5)), replaceAll(evaluate(ReleaseHold(p)), Rule(x, 5)))
// ➔ (25, 9)
```

A [rule stage](/epsil/operators/#pipe) matches a compound formula as
written, including calls, member access and indexing. A bare name supplies
its value if bound, including a function parameter. An unbound name
supplies the symbol. A previous pipe supplies its result. Parentheses
around the input or stage make no difference.

```epsil-live
let x = 5
let r = Rule(x, 3)
(x^2 + 1 |> r, Evaluate(x^2 + 1) |> r)
// ➔ (10, 26)
```

This holds for a literal rule, the built-in `Rule`, a nonempty list of
known rules and a stage whose type guarantees a rule or a collection of
rules. A stage of type `expression<Rule> | function` is dynamic. Epsil
evaluates the input first, then the stage, and applies a returned rule
to that value. To match the formula even with a dynamic stage, write
`replaceAll(formula, stage)`. A whole name supplies the same value
in either form.

Building a rule prepares its pattern once. Storing it copies the values
its right side reads. A wildcard such as `_x` takes its value from the match.

If a function declares which effects it uses, write the rules directly
in `replaceAll` or in a list there. The effect checker can inspect those
replacements and predicates. When it cannot see the rules supplied by a
variable or a computation, it assumes they can have any effect.

```epsil
let x = 7
let r = Rule(x, x + 1)
(r, replaceAll(x^2, r))
// ➔ (Rule(x, 7 + 1), 64)
```

`D`, `integrate`, `limit`, `series`, `jacobianMatrix`, `solve` and `nSolve`
use the same rules for formulas.

- The mathematical variable keeps its name even if it has a value.
- A function parameter supplies its argument anywhere in the formula.
- A single name supplying the whole formula gives its stored value.
- Inside a larger formula, other names stay symbolic. Use `evaluate`
  to insert a value.

With `let p = x^2`, `D(p, x)` gives `2x` and `D(2*p, x)` gives `0`.
In `function f(v) { D(2*v, x) }`, the call `f(x^2)` gives `4x` when
`x` is unassigned. If `x` is 5, the function receives 25 and gives 0.

A definite integral follows the same rule, also when the value of the name
holds the variable of the integral. The `x` in the value of `c` is the `x` of
the program:

```epsil
let c = x + 1
(Integrate(c*x, Limits(x, 1, 3)), Integrate(evaluate(c)*x, Limits(x, 1, 3)))
// ➔ (4c, 38/3)
```

`nIntegrate`, `nLimit` and `nd` also read the argument in their variable, during
the call and in a list or a function that the call returns:

```epsil
function g(p) { [nIntegrate(t => k*p, 0, 1) for k in 1..2] }
g(t^3)
// ➔ [0.25, 0.5]
```

The parameter of any other function is separate from the names in the argument:

```epsil
function h(p) { map(t => p + t, [1, 2]) }
h(t^2)
// ➔ [t^2 + 1, t^2 + 2]
```

Here the first derivative keeps both symbols,
the second uses the value of the coefficient, and the third differentiates
the number `75`.

```epsil
let a = 3
let x = 5
(D(a*x^2, x), D(evaluate(a)*x^2, x), D(evaluate(a*x^2), x))
// ➔ (2*a*x, 6*x, 0)
```

The result stays symbolic until another operation evaluates it. To keep
the formula for later use, wrap the calculation in `Hold` and request its
value inside the quotation.

```epsil
let a = 3
let x = 5
Hold(evaluate(D(a*x^2, x)))
// ➔ Hold(2*a*x)
```

The variable of `D`, `integrate`, `limit`, `series` and polynomial operations
such as `polynomialDegree` is a name. With `let v = x`, `D(x^3, v)` gives
`0`. Write `D(x^3, Evaluate(v))` for `3x^2`. The request runs before the
variable is bound and must yield a symbol. In an order specification,
write `D(x^3, [Evaluate(v), 2])` for `6x`.

With `let g = [x*y, x+y]`, `jacobianMatrix(g, [x,y])` gives
`[[y,x],[1,1]]`. The pipe `g |> jacobianMatrix` also supplies the value.
A named function supplies its body and its declared parameter order.

In `solve` and `nSolve`, a bare first name supplies its value. With
`let eqs = [x+y == 3, x-y == 1]`, both `solve(eqs, [x,y])` and
`solve(evaluate(eqs), [x,y])` give `[(2, 1)]`.

Inside a written equation or list, ordinary coefficients stay symbolic. With `let a = 5`,
`solve(x-a, x)` gives `[a]` and `solve(x-evaluate(a), x)` gives `[5]`.
After `let a: real`, with no value, `solve(x-a, x)` is the error
`read-before-initialization`.
To keep an equation intact when `x` has a value, store
`let h = Hold(x^2 == 4)` and use `solve(ReleaseHold(h), x)`.

Names are also literal in variable lists in `solve`, `nSolve` and
`jacobianMatrix`. With `let vs = [y, x]`, bare `vs` names a single
variable. Use `evaluate(vs)` to read the list. Its order determines the
order of solution tuples and the columns of a Jacobian.

```epsil
let vs = [y, x]
solve([x + y == 3, x - y == 1], evaluate(vs))
// ➔ [(1, 2)]
```

To compute one name, use `[x, evaluate(v)]`. To unpack a collection
alongside other names, use `[...vs, z]`. A domain applies to the names
supplied by a request. For example, with `let v = x`,
`solve(x^2 - 4, Element(evaluate(v), 1..5))` gives `[2]`.

## Collections: literals are values, pipelines are generators

A collection **literal** — a list `[…]`, set `set(…)` or dictionary — and a
tuple `(…)` evaluate their elements when the statement executes. Assigning
one to a variable stores a snapshot of the element *values*:

```epsil
let k = 1
let xs = [k, k + 1]
k = 10
xs
// ➔ [1, 2]
```

A value of a type with a constructor is a snapshot in the same way: each
finite collection that it is made with is stored as the list of its elements.

```epsil
type tf = tuple<num: list, gain: number>
let k = 1
let t = tf(filter([1, 2, 3], x => x > k), 4)
k = 0
t.num
// ➔ [2, 3]
```

`repeat(v, n)` holds the elements of a finite collection `v` too, as the list
literal of `n` copies of `v` does:

```epsil
repeat(map(x => x + 1, [1, 6]), 2)
// ➔ [[2, 7], [2, 7]]
```

A spread inside a list literal, `[...xs, k]`, is a snapshot too: the literal
holds the elements of each finite spread operand, also of a lazy one such as
`take(xs, 2)`. Only an infinite spread (`[...1..oo]`) stays a lazy list. See
the [Style Guide](/epsil/style/#building-a-list-one-element-at-a-time) before
growing a list in a loop.

```epsil
let ys = [1, 2, 3, 4]
[...take(ys, 1), 9, ...drop(ys, 2)]
// ➔ [1, 9, 3, 4]
```

Lazy collection **operators** — `Range`, `map`, `filter`, `take`, `join` —
are *generators*: their operands (bounds, sources, functions) are evaluated
when the expression is, but enumeration is deferred until the collection is
materialized (displayed, indexed, aggregated, or iterated).

An **assignment** is a snapshot for them too. When the right-hand side of a
`let` or an `=` is a lazy collection that reads a variable, its elements are
those that the values of the variables at that statement give:

```epsil
let xs = [1, 2, 3]
let ys = filter(xs, c => c > 1)
xs = filter(xs, c => c > 2)
(xs, ys)
// ➔ ([3], [2, 3])
```

A collection inside a list, a tuple, a set or a dictionary is stored in the
same way: after `let k = 3`, `let d = {a: filter(1..oo, c => c > k)}` and
`k = 10`, `first(d.a)` is `4`.

An assignment to a field of an object stores a snapshot too, so a field can be
computed from its own elements:

```epsil
type Counter = object{counts: list<integer>}
let c = Counter(counts: [1, 2])
c.counts = [n + 1 for n in c.counts]
c.counts
// ➔ [2, 3]
```

The constructor of an object type stores each field in the same way, and
`arrayFrom` each cell: with `type T = object{f: any}`, after `let k = 3`,
`let o = T(f: filter(1..oo, c => c > k))` and `k = 5`, `first(o.f)` is `4`.

The statement stores such a collection in one of two forms. A short one is
stored as the list of its elements. One with no last element
(`filter(1..oo, p)`), or whose source has more elements than the
[materialization cap](/epsil/reference/collections/#the-materialization-cap),
stays lazy, and the statement saves with it the values of the variables that
it reads, also those that its function reads:

```epsil
let k = 3
let big = filter(1..oo, c => c > k)
k = 10
first(big)
// ➔ 4
```

The variable that the statement initializes has no value yet, so an element
that reads it is the error `read-before-initialization`, for a short
collection as for one with no last element. In a collection with no last
element, this includes a read in a function that is itself an element. Define
a recursive sequence with a function:

```epsil
function fib(n) { if n < 3 { 1 } else { fib(n - 1) + fib(n - 2) } }
let fibs = map(fib, 1..oo)
fibs[6]
// ➔ 8
```

A function that a `let` gives a name is a variable too, and is saved with the
values of the variables that it reads. Three things are not saved:

- The content of an object or of an array. The collection holds the object
  itself, so an infinite collection sees a later write to one of its fields
  or elements. A finite collection that reads an object or an array is
  stored as a list, whatever its length.
- What a function defined with `function` or `f(x) = …` reads. See the end of
  this section.
- Any variable of an infinite collection whose function has an effect, or
  calls a function whose effects are not known (an element of a list of
  functions). The function reads the variables when an element is computed.

A collection that reads no variable and has no effect (`map(f, 1..1000000)`)
stays lazy whatever its length: nothing can change it. The elements that a
read computes are kept (up to 100 000 of them), so a second read of the same
`let` or `const` does not call the function again. A `filter` over a
dictionary that has no effect also stays lazy, with the values of its
variables. One that has an effect is stored as a dictionary.

To store the elements of a part of an infinite collection, list them with
`listFrom`:

```epsil
let k = 3
let firsts = listFrom(take(filter(1..oo, c => c > k), 3))
firsts
// ➔ [4, 5, 6]
```

A lazy collection that is not assigned (an argument, an operand) still reads
program state **at materialization time**, like a generator in Python.

A finite lazy collection **with an effect** is listed when it is assigned
and when it is passed to a function of the program, to `print`, which
writes its elements, or to `dedup`, which compares them. A comparison (`==`,
`!=`, `<`, `≈` and the others) lists its operands too. `===`, which compares
the structure, does not. A collection has an effect when its function assigns
a variable outside itself, prints, draws a random number, or calls a function that does; here a named function counts. Its
effects happen once, in the order of the elements, at the statement or at
the call, and a read of the variable or of the parameter does not make them
again:

```epsil
let c = 0
function bump(x) scope { c = c + 1; c }
let a = [bump(k) for k in 1..3]
(sum(a), sum(a), c)
// ➔ (6, 6, 3)
```

```epsil
let c = 0
function bump(x) scope { c = c + 1; c }
function two(xs) { (listFrom(xs), listFrom(xs)) }
(two(map(bump, 1..3)), c)
// ➔ (([1, 2, 3], [1, 2, 3]), 3)
```

```epsil
let c = 0
function bump(x) scope { c = c + 1; c }
let same = [bump(k) for k in 1..3] == [1, 2, 3]
(same, c)
// ➔ (true, 3)
```

Arithmetic, and a function such as `abs` that applies to each element, lists an
operand with an effect when only its elements give its length: a `filter`, a
`takeWhile`, a comprehension with a condition. The elements of any other operand
are computed in step, one of each operand at a time:

```epsil
let c = 0
function bump(x) scope { c = c + 1; c }
let kept = filter(1..3, k => bump(k) > 1) + 1
(kept, c)
// ➔ ([3, 4], 3)
```

A function that needs the length and the elements of such a list, such as `sort`,
`unique`, `groupBy`, `last` or `norm`, reads both from one computation of the
elements. So do `flatMap`, `permutations`, `N` and the set operators, such as
`union`:

```epsil
let c = 0
function bump(x) scope { c = c + 1; c }
let kept = sort(filter(1..3, k => bump(k) > 1))
(kept, c)
// ➔ ([2, 3], 3)
```

An operand that reads its elements from the call of a function (`map(f, g())`,
`1..g()`) calls that function once, before its length is read:

```epsil
let c = 0
function next() scope { c = c + 1; c }
let r = (1..next() + 1) + 1
(r, c)
// ➔ ([2, 3], 1)
```

Each element of a comprehension is a computation of its own, also when it
is a collection that reads no index:

```epsil
let c = 0
function bump(x) scope { c = c + 1; c }
let t = [[bump(i) for i in 1..2] for j in 1..2]
(t, c)
// ➔ ([[1, 2], [3, 4]], 4)
```

A collection with an effect and no last element (`map(bump, 1..oo)`) stays
lazy: its function runs when an element is read, at each read. An argument
that can have more elements than the
[materialization cap](/epsil/reference/collections/#the-materialization-cap)
stays lazy too, so `print(map(bump, 1..1000000))` writes the call and does
not run `bump`. For a `filter` or a `takeWhile`, the length of its source
counts. A comparison can read the elements of such a collection more than once:
to compare them, write `listFrom(map(bump, 1..20000)) == ys`. A collection with
no effect stays lazy, whatever its length.

The **value of a program**, that is the value of its last statement, is a
snapshot too. When the last statement gives a finite lazy collection, the
program gives the list (or the set, or the dictionary) of its elements, so
a host that shows the value shows the elements:

```epsil
map(u => u + 1, [5, 6])
// ➔ [6, 7]
```

The elements are computed once, when the program runs. A range (`1..4`)
stays a range, and a collection with no last element (`map(f, 1..oo)`) or
with more elements than the
[materialization cap](/epsil/reference/collections/#the-materialization-cap)
stays lazy. A lazy collection that a statement other than the last one
gives is not listed: nothing reads its value.

```mermaid
flowchart TD
  rhs["let xs = … or xs = …"] --> lit{"right-hand side<br/>is a literal?"}
  lit -- yes --> snap["stored as its elements: a snapshot"]
  lit -- "no: a lazy collection" --> reads{"reads a variable, as written?<br/>(an inline function counts;<br/>a named function is not inspected)<br/>or has an effect?"}
  reads -- "no, as map(f, 1..1000000)" --> lazy["stays lazy: enumerated when materialized"]
  reads -- yes --> fin{"short?<br/>(a last element, and a source<br/>within the materialization cap)"}
  fin -- "no, as filter(1..oo, c => c > k)" --> bound["stays lazy, with the values<br/>of its variables at this statement"]
  fin -- yes --> snap2["stored as the list of its elements,<br/>computed with the values at this statement"]
```

The test "reads a variable" looks at the expression as written, and does not
look inside a named user function. An inline function that reads a variable
makes the `map` read it, so the assignment stores the elements. A named
function that reads the same variable does not: the `map` stays lazy, and
its elements are computed when they are read, with the value the variable
has then.

```epsil
let n = 1
let v = map((k) => k * n, 1..3)
n = 10
v
// ➔ [1, 2, 3]
```

```epsil
let n = 1
function scale(k) { k * n }
let v = map(scale, 1..3)
n = 10
v
// ➔ [10, 20, 30]
```

To get the elements with the value of `n` at the `let`, write the function
inline, or make a list literal of the elements:
`let v = [...map(scale, 1..3)]` gives `[1, 2, 3]` after `n = 10`.

Such a function can also read the collection that the statement assigns.
By the time the function runs, the variable holds the collection. For
example, the second element below needs only the first element.

```epsil
function f(x) { if x == 1 { 42 } else { take(v, 1) } }
let v: any
v = map(f, 1..oo)
v[2][1]
// ➔ 42
```

A single read can finish even when displaying the entire result would
never finish. With `function f(x) { x + v }`, displaying `v[1]` expands
another view of `v` at every step. The engine stops the expansion with
`recursion-depth-exceeded`. Calling the collection as `v(x)` gives
`incompatible-type` because a collection is not a function.

## Arrays: cells that change in place {#arrays}

An **array** is the one collection whose elements change in place. It holds
a fixed number of *cells*, and a store writes a cell of the array: it does
not build a new array, and it does not rebind a name. Every name that holds
the array sees the store, because an array has an identity, as an object
does:

```epsil
let a = arrayFrom([1, 2, 3])
let b = a
a[1] = 7
(b[1], a == b, a == arrayFrom(a))
// ➔ (7, true, false)
```

The same statements with a list give `(1, false)` for `(ys[1], xs == ys)`:
`xs[1] = 7` gives `xs` a new list, and `ys` keeps the old one. Use an array
for a buffer that a loop writes many times (a raster, a table of a dynamic
program, a sieve); use a list everywhere else.

### Making an array

`arrayFrom(xs)` makes a new array with the elements of the finite collection
`xs`, and `arrayFrom(xs, "type")` gives the type of its cells. There is no
array literal. Each evaluation makes a new array, also of the same source.

```epsil
arrayFrom(repeat(0, 64000), "integer<0..255>")
// ➔ array<integer<0..255>> of 64000
```

The type of the cells chooses the storage:

| Cell type                                          | Storage                          |
| -------------------------------------------------- | -------------------------------- |
| An integer type with a range, such as `integer<0..255>` | One machine integer of 1, 2 or 4 bytes for each cell |
| `real`                                             | One machine number for each cell |
| A tuple of four integers in `0..255` (a pixel)     | Four bytes for each cell         |
| Any other type                                     | One value for each cell          |

JavaScript compiles machine cells (the first three rows and `color`).
For unbounded `"integer"` cells, compiled code can use a named array
from the engine or make a local array from a list of integers or a
repeated integer. It reads the current cells and throws if a cell holds
a symbolic value. Compiled arithmetic uses JavaScript numbers.
For an array parameter, give the range of the integers, such as
`"integer<-1..1>"` for steps of -1, 0 and 1, to get machine cells.
In the interpreter an integer cell holds its
value exactly. A `real` cell holds the machine
number of the value, so `a[1] = 1/3` reads back as `0.3333333333333333`,
where a list keeps `1/3`; declare `array<rational>` or `array<number>` to keep
exact values. Without the type, the cells take the element type that a
variable initialized with `xs` takes: `arrayFrom([1, 2, 3])` is an
`array<number>`, with one value for each cell. A program gets machine cells
only where it names their type.

A declared type does not give the cell type to the value:
`let px: array<integer<0..255>> = arrayFrom(repeat(0, n))` is the error
`incompatible-type`, because `arrayFrom(repeat(0, n))` is an `array<number>`.
Name the type once with a type alias, and give it to `arrayFrom`:

```epsil
type alias Byte = integer<0..255>
let px = arrayFrom(repeat(0, 4), "Byte")
px[1] = 200
px[2] += 55
listFrom(px)
// ➔ [200, 55, 0, 0]
```

A type alias is another name for the same type. A type declared with `type`
is a new type whose values carry its name (`type Byte = integer<0..255>`
makes `Byte(1)`, and `0` is not a `Byte`), so `arrayFrom(repeat(0, 4),
"Byte")` is then `incompatible-type`. The one declared type with machine
cells is a tuple of four bytes:

```epsil
type alias Byte = integer<0..255>
type Pixel = tuple<r: Byte, g: Byte, b: Byte, a: Byte>
let img = arrayFrom(repeat(Pixel(0, 0, 0, 255), 4), "Pixel")
img[2] = Pixel(255, 128, 0, 255)
(img[2].g, img[1].a)
// ➔ (128, 255)
```

A tuple is a value, so `img[2].r = 9` is the error
`immutable-value-assignment`: store a whole tuple in the cell.

A transparent alias of the same four-byte tuple takes plain tuples such as
`(255, 128, 0, 255)` as cell values. Reads keep the field names from the
cell type. Both `img[2].g` and `img[2][2]` read the second byte.

### Reading an array

An array is read as a list is: `a[i]` from 1, `a[-1]` the last cell, a range
or a list of indexes gives a list of those cells now, and `length(a)` is the
number of cells. `listFrom(a)` is a list of the cells now: a later store
does not change it.

```epsil
let a = arrayFrom([10, 20, 30, 40, 50], "integer")
(a[1], a[-1], a[2..4], length(a), listFrom(a))
// ➔ (10, 50, [20, 30, 40], 5, [10, 20, 30, 40, 50])
```

An index that is 0, not an integer or past the end reads `NaN` in a number
cell, as for a list.

### Storing in an array

A store is an assignment to a cell, or a `+=` of a cell. The base of the
cell can be any expression that gives an array: a name, a field of an
object, an element of a list of arrays.

```epsil
type Screen = object{w: integer, pixels: array<integer<0..255>>}
let s = Screen(w: 2, pixels: arrayFrom(repeat(0, 4), "integer<0..255>"))
s.pixels[3] = 255
s.pixels[4] += 7
listFrom(s.pixels)
// ➔ [0, 0, 255, 7]
```

```epsil
let m = [arrayFrom([1, 2]), arrayFrom([3, 4])]
m[2][1] = 30
m[1][2] += 10
[listFrom(m[1]), listFrom(m[2])]
// ➔ [[1, 12], [30, 4]]
```

`m[2][1] = 30` stores in the array `m[2]`, and `m` is not rebound. A store
does not change the binding, so a constant that holds an array accepts it:

```epsil
const a = arrayFrom([1, 2, 3])
a[2] = 9
listFrom(a)
// ➔ [1, 9, 3]
```

`swap(a, b)` exchanges the cells of two arrays of one cell type, with no
cell copied. Each array keeps its identity: every name that held `a` still
holds `a`, with the cells and the count that `b` had.

```epsil
let a = arrayFrom([1, 2])
let b = arrayFrom([3, 4, 5])
let c = a
swap(a, b)
(listFrom(a), listFrom(b), listFrom(c), a == c)
// ➔ ([3, 4, 5], [1, 2], [3, 4, 5], true)
```

### What an array is not

An array is not a list and not a collection. The collection operators
(`sum`, `map`, `filter`, `sort`, …) and arithmetic refuse it with
`incompatible-type`; take a list of its cells first:

```epsil
let a = arrayFrom([1, 2, 3])
sum(listFrom(a))
// ➔ 6
```

`==` compares identity, not cells: two arrays with the same cells are not
equal. A store is checked when it runs:

- an index that is 0, not an integer or past the end is the error
  `out-of-range` (`a[4] = 1` when `a` has three cells): a store never grows
  the array;
- a value that the cell type does not hold is the error `incompatible-type`
  (`a[1] = 12` in an `array<integer<0..9>>`);
- a store into an element of a value that is not an array is the error
  `immutable-value-assignment`: `s.px[2] = 9` with `px` a list field of an
  object. Store a new value in the field, `s.px = replaceAt(s.px, 2, 9)`, or
  declare the field an array, `px: array<integer>`.

### Example: the sieve of Eratosthenes

```epsil
function primes(n: integer) {
  let composite = arrayFrom(repeat(0, n), "integer<0..1>")
  let found = []
  for k in 2..n {
    if composite[k] == 0 {
      found = [...found, k]
      let j = k * k
      while j <= n {
        composite[j] = 1
        j += k
      }
    }
  }
  found
}
primes(30)
// ➔ [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]
```

### Example: a step of the Game of Life

The board is two arrays of the same size, one cell for each square, with
the rows one after the other. `step()` writes each cell of `next` from the
eight neighbors in `cur`, then exchanges the two arrays, so that `cur` holds
the new board and `next` the old one, which the next step overwrites.

```epsil
let w = 5
let h = 5
let cur = arrayFrom(repeat(0, w * h), "integer<0..1>")
let next = arrayFrom(repeat(0, w * h), "integer<0..1>")

// The cell at column x and row y, from 0, with wrapped indexes.
cell(x, y) = (y % h) * w + x % w + 1

function step() {
  for y in 0..(h - 1) {
    for x in 0..(w - 1) {
      let n = 0
      for dy in -1..1 {
        for dx in -1..1 {
          if dx != 0 or dy != 0 { n += cur[cell(x + dx, y + dy)] }
        }
      }
      let alive = cur[cell(x, y)]
      next[cell(x, y)] = if n == 3 or (alive == 1 and n == 2) { 1 } else { 0 }
    }
  }
  swap(cur, next)
}

rows() = [listFrom(cur[(y * w + 1)..(y * w + w)]) for y in 0..(h - 1)]

// A blinker: three live cells in a row turn to a column.
for x in 1..3 { cur[cell(x, 2)] = 1 }
step()
rows()
// ➔ [[0, 0, 0, 0, 0], [0, 0, 1, 0, 0], [0, 0, 1, 0, 0], [0, 0, 1, 0, 0], [0, 0, 0, 0, 0]]
```

## Errors are values

Per [Principles](/epsil/principles/), "errors are values": a *runtime*
problem — a type error, an out-of-domain argument, reassigning a `const` —
becomes an `Error` value that propagates outward through the enclosing
expressions and becomes their result, not a thrown exception. A program never
throws to its host for an ordinary runtime problem. Each top-level statement
fails on its own, so an invalid statement or a thrown runtime error does not
prevent later siblings from running:

```epsil
let z = "a" + 1
5
// ➔ 5, with diagnostics for the invalid statement
```

A nested block or function body stops at its error instead of continuing its
remaining statements. Cancellation stops the program; it is not an ordinary
statement failure.

*Parse*-time problems are different: a malformed program surfaces as a
**diagnostic**, not as a value. So do the few execution-time problems that are
really about the source, not the computation — a gated host pragma, or an
`#error` directive (see below).

Because only the **last** statement's value is the program's result, an error
value produced by an earlier statement would otherwise vanish silently. Each
*non-final* statement that evaluates to an error value therefore also emits
a `runtime-error` diagnostic — for example an assignment to an element past
the end of a list (`xs[5] = 9` when `xs` has three elements), or reassigning
a library constant such as
`Pi`. An error that the static check already reported is not reported a
second time at runtime: a diagnostic of the check with the same error code and
the same range stands for both. So `let s = "x"; print(s * 2)` gives one
diagnostic, on `s`.

The same applies inside a block: a statement of a loop body, a function body
or an `if` branch whose value is discarded and holds an error is reported, once
for each place in the source. So is the list of a `for` loop or comprehension
header, which no statement holds: in `for x in [1, 1 / "a", 3] { n = n + 1 }`
the loop runs three turns, and the list `[1, 1 / "a", 3]` is reported, also
when the body does not use `x`. A header that is a variable (`for x in xs`) is
not reported again: the statement that gave `xs` its value is. A comprehension
is evaluated when its elements are read, so its header is reported only when
the program reads the list. A `map` or `filter` also reads its list later, but
a statement such as `let ys = map((u) => u, [1, 1 / "a", 3])` is reported at
once, because each read of `ys` gives the error.

A program constructs an error value of its own with `RuntimeError`:

```epsil-live
function reciprocal(x) {
  if x == 0 { RuntimeError("zero-has-no-reciprocal") } else { 1 / x }
}
[reciprocal(4), reciprocal(0)]
// ➔ [1/4, Error("zero-has-no-reciprocal")]
```

The call evaluates to `Error("zero-has-no-reciprocal")`, which a caller takes
apart with [`if let`](/epsil/control-flow/#if-let) or
[`match`](/epsil/control-flow/#match) like any other error value. The
argument is a code string, or an `ErrorCode("code", details…)` when the
error carries data. In both, the code can be a variable that holds the string.
The details are evaluated when the error is made, so a detail can be a local
variable or an interpolated string:

```epsil-live
function check(x) {
  if x < 0 { RuntimeError(ErrorCode("negative", "value {x}")) } else { x }
}
check(-2)
// ➔ Error(ErrorCode("negative", "value -2"))
```

When the evaluation of a detail gives an error, that error is the result.

Do not write `Error("…")` for this. A written `Error(…)` is a *static*
diagnostic — the node the engine itself inserts where a program is wrong,
such as a type mismatch — and it marks the whole expression around it as
invalid: a function whose body spells `Error("neg")` never gets defined. The
two spellings make the distinction explicit: `Error` is a problem *with the
program*, `RuntimeError` is a failure *produced by running it*.

## Console input and output

`print` writes its operands to the host console — the terminal for the
command-line tools, the developer console in a browser — separated by
spaces and followed by a newline. Strings print their content, without the
quotes. Booleans and absence markers appear as `true`, `false`, `nothing` and
`missing`. The result of `print` is `nothing`.

```epsil
let x = 6
print("x is", x * 7)
// prints: x is 42
```

For each list, `print` shows up to 100 elements in order and adds `...` if
there are more. This includes ranges and lists inside other values.
`print([1..2, 1..3])` writes `[[1,2],[1,2,3]]`. A range and the list made
from it with `listFrom` print alike. The limit applies to display only.
For example, a callback that updates a counter for all 110 elements still
runs 110 times. To use the whole list, return it as the program's value.

`input` reads one line of text and evaluates to it as a string, without the
trailing newline. An optional operand is a prompt, displayed before
reading. In a terminal it reads from the terminal (piped standard input
works too); in a browser it opens the `prompt()` dialog. At end-of-input —
or when the dialog is canceled — it evaluates to `nothing`; on a host with
no interactive input at all, the call stays symbolic.

```text
> let name = input("Who? ")
Who? Arno
> print("Hello,", name)
Hello, Arno
```

`print` and `input` are the lowercase spellings of the `Print` and `Input`
operators, like `sin` for `Sin` — not keywords — so a local declaration of
`print` shadows the command like any other library name. See
[Naming](/epsil/naming/).

## Pragma security

`#env(...)` and `#navigator(...)` read state from the host process (or the
browser) at parse time. Because a notebook document can be shared or opened
in an unfamiliar environment, both are **gated off by default**:

<!-- epsil-test: expect-diagnostics -->

```epsil
#env("HOME")
```

by default produces a `host-pragma-disabled` diagnostic and no host read — the
pragma evaluates to `nothing`. A host can opt back in and let `#env`/
`#navigator` read as documented in [Pragmas](/epsil/pragmas/).

The benign pragmas — `#line`, `#column`, `#url`, `#filename`, `#date`,
`#time` — always work; they don't read anything sensitive from the host.

`#error(...)` never crashes the host embedding the program: it becomes an
`error-directive` diagnostic, so a single bad cell is contained.

## Interruptibility

A host can give an evaluation an explicit time budget, and independent
count-based bounds on iteration and recursion depth. A breached limit becomes
an error value (or an `evaluation-canceled` diagnostic when it happens in a
non-final statement) — see
[Execution](/epsil/implementation/#execution) for how a host sets one.

The two kinds of limit end differently:

- An expired **time budget ends the program**. The budget is one deadline for
  the whole run, so once it has passed no later statement could run either:
  the statement that hit it becomes the last one executed, the program's
  value is its `Error("Timeout exceeded", "timeout")`, and the statements
  after it are not evaluated. Statements that completed before the expiry keep
  their effects. The deadline is checked before every statement (and before
  every statement of the static pass), so a program of many cheap statements
  is bounded too, not only one whose single statement runs long. A spent
  **allocation limit** (the `allocationLimit` option: the number of elements
  that the collections made during the run may have in total) ends the
  program the same way, with the cause `"allocation-limit"`, and so does a
  value of a statement over the **element limit** (the `elementLimit`
  option: the number of elements of the value of each top-level name that a
  statement writes, or of the value of a statement that writes no name), with
  the cause `"element-limit"`.
- A breached **count-based cap** (`iterationLimit`, `recursionLimit`) is
  per-construct: the next statement gets a fresh allowance, so the program
  continues past it. The statement that breached evaluates to the error value,
  and — because a loop is imperative — whatever it assigned before the breach
  stays assigned. A program that reads such a variable afterwards therefore
  sees a *partial* result alongside the `evaluation-canceled` diagnostic.

A program that ends early on a budget (the time budget, the allocation limit,
the `iterationBudget` of a compiled statement or a step budget of
`ce.withStepBudget()`)
keeps the functions that it prepared. The program defines its top-level
`function` statements before its first statement runs (see the start of this
page), so a function whose statement comes after the statement that hit the
budget is defined although its statement did not run, and a later program on
the same engine can call it:

```ts
const source = `let s = 0
while true { s += 1 }
function g(x) { x + 1 }`;
executeEpsil(ce, source, { timeLimitMs: 300 }).value.json;
// ➔ ["Error", "'Timeout exceeded …'", "'timeout'"]
executeEpsil(ce, "g(2)").value.json;
// ➔ 3
```

A budget that expires while the program is prepared, before its first
statement runs, can leave some of these functions not defined.

An Epsil program has **no iteration limit** by default: a loop runs until it
ends, and a program that does not end is a valid program. The time budget is
the bound a host should use. The engine's own default iteration limit (1024
turns of a loop or of a lazy walk) is removed on an engine the first time it
runs an Epsil program, and it stays removed for everything that engine
evaluates afterwards, so that a lazy collection the program returns can be
read in full.

The command line previews a lazy result separately from `print`. Both
previews keep a bound on a search through an infinite source. The search stops after 1024 elements in a row that a `filter`
of an infinite collection rejects or that a set made from one drops as
duplicates. A collection whose first elements it does not find prints as
written. The value of `filter(1..oo, x => x < 5)` has 4 elements, and the
reading looks for a fifth one, so it prints as `Filter(1..oo, (x) => x < 5)`;
`filter(1..oo, x => x < 7)` as a final value shows `[1,2,3,4,5,...]`.
An explicit `print(filter(1..oo, x => x < 7))` seeks a seventh element
and shows the call when it reaches the search bound.

The reading of a collection that is known to be finite, such as a
`take(…, n)`, has no bound, and neither has a loop:
`print(take(filter(1..oo, x => x > 2000), 3))` prints
`[2001,2002,2003]`. A request for more elements than exist does not end:
`print(take(filter(1..oo, x => x < 5), 6))` looks for a fifth element forever.

```epsil
let total = 0
for i in 1..5000 { total = total + i * 2 }
total
// ➔ 25005000
```

A host that wants a count-based bound assigns `ce.iterationLimit` before it
runs a program. An assigned limit is kept and applies to Epsil programs: a
loop that exceeds it stops with `iteration-limit-exceeded`, and the host must
then surface `diagnostics` with `value`, because the variables the loop
assigned hold a partial result.

The recursion limit defaults to 256 nested calls of user functions. The engine
also checks this limit when it lists nested lazy collections. Each element gets
the same remaining depth as its siblings. Expansion stops at 256 levels even if
the host sets a higher limit.

A recursion can stop with the same error before it reaches the limit, when the
JavaScript stack of the host is nearly full. Each nested call uses several
kilobytes of the stack, more when the body of the function is more complex.
With the default stack of Node.js, about 1 MB, a function such as
`cnt(n) = if n == 0 { 0 } else { 1 + cnt(n - 1) }` reaches about 140 nested
calls in a new process, and more after the JavaScript engine has optimized the
code. For more steps than about 100, use a loop or `fold`, which do not nest
calls.

These limits are cooperative. A browser that evaluates untrusted or potentially
unbounded programs should run Epsil in a Web Worker it can terminate from the
outside. See
[Execution Constraints](/compute-engine/guides/execution-constraints/) for the
complete cancellation model.
