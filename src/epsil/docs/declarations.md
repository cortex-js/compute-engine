---
title: Epsil Declarations
sidebar_label: Declarations
slug: /epsil/declarations/
description: "Declare symbols in Epsil: let for mutable bindings, const for immutable ones, with optional type annotations and lexical scoping rules."
hide_title: true
date: Last Modified
---
# Declarations

A declaration introduces a symbol into the current scope. Epsil has two
declaration keywords:

- **`let`** declares a **mutable** symbol.
- **`const`** declares an **immutable** symbol.

```epsil
let x = 5
const c = 6.28
```

Reach for `const` when the name stands for something fixed — a physical
constant, a conversion factor, a lookup table — so that an accidental write is
reported. Use `let` for anything that varies: accumulators, loop state, 
values you refine as you go.

A type annotation also **implies** a declaration, even without a keyword:

```epsil
x: real = 5
```

is a declaration of `x` with type `real`, exactly as if it had been written
`let x: real = 5`. The keyword is only mandatory for an **untyped**
declaration — that's what distinguishes a declaration from a plain
reassignment (see below).

## Destructuring declarations

A `let` or `const` may bind the components of a **tuple** in one statement:

```epsil
divmod(a, b) = (floor(a / b), a % b)
let (q, r) = divmod(17, 5)
(q, r)
// ➔ (3, 2)
```

The pattern is a parenthesized list of **at least two** elements, each a bare
symbol, a `_` (which skips that position), or a nested tuple pattern:

```epsil
let ((a, b), _, c) = ((1, 2), 99, 5)
a + b + c
// ➔ 8
```

The pattern is **irrefutable in form** — no literals, pins, or guards (use
[`match`](/epsil/control-flow/) for conditional destructuring). The value is
evaluated once; it must be a tuple of the same shape, otherwise the
declaration yields an `incompatible-type` **error value** and binds nothing.
A value that is itself an error is the value of the declaration.
A value whose type is a tuple type but that did not evaluate to a tuple, such
as `svd([[1, 2], [3, 4]])`, which stays unevaluated until `N`, yields the
error `unevaluated-tuple` instead. With `const`, every bound name is a
constant. An initializer is required, and a type annotation is not accepted
on a pattern. Duplicate names anywhere in one pattern are a diagnostic.

## Destructuring assignment

The same pattern may appear on the left of an assignment, to write bindings
that already exist instead of declaring new ones:

```epsil
let a = 1
let b = 2
(a, b) := (b, a)
(a, b)
// ➔ (2, 1)
```

The right side is evaluated **once, in full, before any target is written**,
so a swap means what it reads — `(a, b) := (b, a)` exchanges the two values
rather than assigning `b` to both. The same holds for a rotation
(`(a, b, c) := (c, a, b)`) and for the pair-carrying loop step that is the
usual reason to want this:

```epsil
let a = 0
let b = 1
for k in 1..10 {
  (a, b) := (b, a + b)
}
a
// ➔ 55
```

The pattern grammar is the one above — at least two elements, each a bare
symbol, a `_` skipping that position, or a nested tuple pattern — with one
addition: a position can also be an element of a list or of an array
(`a[i]`), an entry of a dictionary (`d["k"]`) or a field of an object (`p.x`).
A swap of two elements needs no temporary variable:

```epsil
let a = arrayFrom([1, 2, 3], "number")
(a[1], a[2]) := (a[2], a[1])
listFrom(a)
// ➔ [2, 1, 3]
```

Each position is written as the single assignment `a[i] := v` or `p.x := v`
writes it: an element of a list rebinds the variable that holds the list, and
a cell of an array or a field of an object changes the array or the object.
The function that does it needs the same
[effect](/epsil/control-flow/#effect-specifiers) as for the single assignment.

The indexes and the objects of the pattern are evaluated first, from left to
right, then the right side, then the targets are written from left to right.
An index therefore has the value from before the assignment:

```epsil
let a = [1, 2, 3]
let i = 1
(i, a[i]) := (2, 5)
(i, a)
// ➔ (2, [5, 2, 3])
```

A shape mismatch is the same error value as for a `let` (`incompatible-type`
or `unevaluated-tuple`), which writes **nothing**: the whole pattern is
matched before any target is written, so a mismatch nested under a position
that would have bound leaves that one alone too.

The differences from a destructuring `let` are the ones assignment always has:
the targets keep their identity and their declared type (a value that does not
fit a target's type is an error value), and assigning to a `const` fails.
Unlike a shape mismatch, these failures are **not** always found before the
first write: targets earlier in the pattern can be written and stay written.

The assignment operator must be spelled `:=`. A statement-leading `(a, b) = …`
is a **comparison**, not an assignment — a parenthesized left side is not a
binding target, so the bare `=` reads as `Equal`. Because that is almost
always a typo for the destructuring assignment, it is
[diagnosed](/epsil/operators/).

## Declaring a type

A third declaration keyword, `type`, introduces a **type** name rather than a
symbol — and, with it, a constructor of the same name:

```epsil
type point = tuple<x: number, y: number>
type alias pair = tuple<number, number>
let p = point(1, 2)
let a: pair = (1, 2)
```

`type` declares a new, distinct type; `type alias` declares another name for
an existing one, and takes a type-parameter clause if it needs one
(`type alias Pair<T> = tuple<T, T>`). Unlike `let` and `const`, `type` is not
a reserved word — only these statement shapes claim it. See
[Declaring a type](/epsil/types/#declaring-a-type) for the whole story.

## Function-type annotations bind their parameter names

A parameter name **binds wherever it appears**. When a declaration's
annotation is a function type written out at the declaration site with named
parameters, those names become the parameters of the declared function — the
initializer is its **body**:

```epsil
const f : (x: number) -> number = x^2 + 2x + 1
f(3)
// ➔ 16
```

This is the same function as `= (x) => x^2 + 2x + 1`, and the same as the
definition form `f(x: number) -> number = x^2 + 2x + 1`. The initializer may
instead be an explicit function literal; the annotation's names must then agree with the
function literal's (a disagreement is a diagnostic, with a fixit) — or leave the
annotation's parameters unnamed, and let the function literal name them:

```epsil
const g : (number) -> number = (x) => x + 1
```

So a name appears in **one** place (or in both, agreeing) — never with two
meanings. These declared names are also what callers use to pass
[named arguments](/epsil/syntax/#named-arguments) — `f(x: 3)` — so
renaming a parameter is a visible change to the function's interface. When the annotation is named, the initializer is read as a pointwise
*body*; when it is unnamed, the initializer must *be* a function value, as in
`const h : (number) -> number = g`.

The names bind only where they are **written**: an annotation through a
`type alias` never binds (its names are documentation), a zero-parameter
signature has nothing to bind (`const t : () -> number = makeCounter()` keeps
meaning what it says), and for a curried signature only the **outermost**
arrow binds — `const add : (x: number) -> (y: number) -> number = (y) => x + y`
binds `x` around an explicit inner function literal. Generic (a `where` clause), effectful,
optional/variadic, and partially named signatures do not bind either; give
those an explicit function literal.

## Reassignment vs. declaration

A bare `x = 5` — no `let`/`const` keyword, no type annotation — is not
declaration syntax: it is an **assignment**, and it writes a variable that is
already declared:

```epsil
let x = 0
x = 5
```

An assignment never declares a name. An assignment to a name that no `let`,
`const` or parameter declares, and that no earlier program or the host
declared, is an error (`assignment-to-undeclared-variable`), at the top level
of a program as in a block or a function body. `let` introduces a mutable
binding.

## Variable bindings {#the-rules-of-block-locals}

The same declaration and assignment rules apply to a program and to block
locals. A binding has a fixed type contract and a separate initialization state:

1. **A declaration can be initialized later.** `let x = v` declares and
   initializes `x`; `let x` reserves an uninitialized binding. When a unique
   later assignment initializes it in the same straight-line statement sequence
   before any use, preparation infers its contract from that assignment. Thus
   `let x; x = 1` establishes `number`, but the slot remains uninitialized until
   the assignment runs. A read before initialization is the run-time error
   `read-before-initialization`. `let x = v` gives `x` its value only when
   its statement runs: a function called before that statement and that
   reads `x` gives the same error, and so does one that assigns `x`.
   Preparation does not search branches, loops or called functions for an
   initializer. An intervening runtime application, or one in the proposed
   later initializer, also stops this inference: `let x; x=1+2` stays unknown;
   `let x=1+2` or an explicit annotation provides the contract. Without such
   evidence the contract remains `unknown`, even after a runtime write.
   An explicit annotation fixes the contract independently of initialization.
   At the top level, a function type can also be paired with a `function`
   statement (or a definition `f(x) = …`) of the same name. The definition
   supplies its value from the start of the program, and the declaration
   supplies its signature:
   `let f: (integer) -> integer; function f(x) { x + 1 }; f(2)` is `3`. In
   a function body or a block, a function statement declares a local
   ([local functions](/epsil/control-flow#local-functions)), so the two
   statements are two declarations of `f` (`variable-redeclaration`): give
   the type with the value, `let f: (integer) -> integer = (x) => x + 1`.
   An assignment to
   a name that is not declared is an error
   (`assignment-to-undeclared-variable`), also in a branch of an `if` or a
   `match` and in the body of a loop: declare the name with a value before
   the branch. A `let` in a branch declares a local of the block of that
   branch. A use of a local in a statement before the statement that
   declares it is an error (`read-before-declaration`). A use of the local
   in the body of a function literal is not checked, because the body runs
   when the function is called, and the check does not follow calls: in
   `function g() { let f = () => t; let v = f(); let t = 1; v }`, the call
   `f()` reads `t` before its declaration.
2. **An assignment is a statement, not a value.** `f(a := 2)` is an error
   (`assignment-in-operand`), and `a := b := 5` is a syntax error
   (`chained-assignment`): write two statements. A block whose last statement
   is an assignment or a declaration has the value `Nothing`; end the block
   with the name to give its value.

A mutable variable can be assigned again after its declaration, also in a
branch, a loop body or a nested block. Assignment preserves the binding's
type. An explicit annotation is its contract; otherwise the initializer's
type is widened: a number gives `number`, a string gives `string`, a
character gives `character | string`, a boolean gives `boolean`, and the
elements of a list, set or tuple widen the same way: `let kept =
characters("ab")` declares `kept` as `list<character | string>`. A character
is not a string, so `kept` is refused at a parameter typed `list<string>`;
pass `map(c => String(c), kept)` there. Mutable lists lose fixed lengths;
tuples keep their arity. A dictionary, and a record whose values widen to one type, give a
dictionary of that type and lose their keys: `let d = {"a": 1}` declares `d`
as `dictionary<number>`, so `d["b"] = 2` is valid. A record with values of
several types (`{ok: true, x: 1}`) keeps its keys, and so does a record
in a list (`let ps = [{w: 2, h: 3}]`); the type of each field is widened
(`ps` is a `list<record{w: number, h: number}>`, so `ps = [...ps, {w: 0.5,
h: 1}]` is valid). An empty list without an
annotation has no known element type, and later writes do not infer one. Annotate it, for example `let xs: list<real> = []`,
when operations or compilation need that information. So `let s = 0` then
`s = s + 0.5` is valid, while
`let s = 0` then `s = "x"` is `assignment-type-mismatch`. A variable whose
initializer has no known type keeps `unknown`. Later assignments validate
against the contract; they never widen it. Evaluation and numerical approximation
change values without changing these static types. Constants may retain more
precise static information.

An unannotated variable initialized with a function, or with a name known to
hold a function, has type `function`. Each function value retains its own
parameter annotations, defaults, closure and effects. Those properties do
not become a permanent contract for the variable:

```epsil
let f = (n: integer) => n + 1
f = (s: string) => s
f("a")
// ➔ "a"
```

A later function assignment is checked against `function`, and a call is
checked against the function value being called. A nonfunction value cannot
replace it. To require one signature for every replacement, annotate the
variable explicitly, for example `let f: (integer) -> integer = (x) => x + 1`.
A `const` still rejects every assignment, including a replacement function.

`epsil check` reports declaration errors and statically known incompatible
writes before evaluation. It does not run a program to discover an unknown
value. A statement rejected during preparation gives an error value.

At the top level, `let` and `const` create names in the session scope. All
statements are prepared before any executes: types and protocols come
first, then function definitions with their paired signature declarations,
then the remaining statements in source order. A direct use before a later
`let` or `const` is an error here too. Assignment preserves the declared
contract: `let a = 1; a = "x"; a` reports `assignment-type-mismatch` and
finishes with `1`, because the failed assignment leaves `a` unchanged.

| Program                                    | Result                                 |
| ------------------------------------------ | -------------------------------------- |
| `let a = 1; let b = a + 1; b`              | `2`                                    |
| `let a = 1; b = a + 1; b`                  | error: `assignment-to-undeclared-variable` |
| `let s = 0; for i in 1..3 { s = s + i }; s` | `6`                                   |
| `let a = 1; if c { a = 2 }; a`             | `2` when `c` is true, else `1`         |
| `let a: integer; if c { a = 1 }; a`        | `1` when `c` is true, else error: `read-before-initialization` |
| `let f: (integer) -> integer; function f(x) { x + 1 }; f(2)` | `3` |
| `let f: (integer) -> integer; f(2)`        | error: `read-before-initialization`    |
| `let a = g(); let c = 2; function g() { c^2 }; a` | error: `read-before-initialization` |
| `let a = g(); let c = 2; function g() scope { c = 3; c }; a` | error: `read-before-initialization` |
| `if c { a = 1 }; a`                        | error: `assignment-to-undeclared-variable` |
| `do { if c { a = 1 }; a }`                 | error: `assignment-to-undeclared-variable` |
| `do { let a = 1; a = "x"; a }`             | error: `assignment-type-mismatch`      |
| `let a = 0; f(a := 2) + a`                 | error: `assignment-in-operand`         |
| `do { let b = 2 }`                         | `Nothing`                              |

An assignment in a function body writes the variable that is in scope where
the function is **defined**: a parameter, a local of the body, a local of an
enclosing function, or a name of the program. A local of a function body is
declared with `let` or `const`, and each call of the function gets its own
local. Such a local is not a variable outside the function, so a write to it
is not the `scope` effect, and the function needs no effect specifier:

```epsil
function g(k) { let t = k + 1; t }
let t = 0
[g(1), g(2), t]
// ➔ [2, 3, 0]
```

A use of such a local before its declaration is an error that is found
before the program runs:

```epsil
function g(k) { let u = t; let t = k; u }
```

A closure that reads a local reads it when it is called, so
`do { let f = () => t; let t = 1; f() }` gives `1`. The body of a loop keeps
the locals of an enclosing block from one iteration to the next, so the
second iteration reads the value that the first one assigned.

An assignment to a name that an enclosing scope declares when the function
is defined — a top-level `let`, a parameter or a
local of an enclosing function — writes that binding. In a
function body, this is the `scope` effect, which must be declared (see
[Effect specifiers](/epsil/control-flow#effect-specifiers)):

```epsil
let n = 0
function bump() scope { n = n + 1; n }
[bump(), bump(), n]
// ➔ [1, 2, 2]
```

A local function that the body only calls, and that assigns only names that
the body declares before it, does not write outside the body. The function
that holds it needs no effect specifier:

```epsil
function count(xs) {
  let n = 0
  function visit(x) { if x > 0 { n = n + 1 } }
  for x in xs { visit(x) }
  n
}
count([1, -2, 3])
// ➔ 2
```

This does not apply when the body returns or stores the local function,
passes it to a function, calls it from a function literal, or assigns its
name: the local function can then outlive the call, and a body that calls it
or assigns a local that it assigns must declare the `scope` effect.
A local function may call itself, or another local function of the body
that the body only calls: such a call runs only while the body runs.
A call from a function literal that `count`, `any`, `all` or `indexWhere`
applies counts as a call of the body, because the result of these functions
cannot keep the function literal. This function needs no effect specifier
either:

```epsil
function countPositive(xs) {
  let n = 0
  function visit(x) { if x > 0 { n = n + 1 }; true }
  count(xs, x => visit(x))
  n
}
countPositive([1, -2, 3])
// ➔ 2
```

A function literal given to `map` or `filter` does not count: their result
keeps it.

A function that passes a function literal to a function that **keeps** it does not
need the `scope` effect for the assignments of the function literal: they happen when
the function literal is called, later. Here the host function `register` keeps a
handler and calls it at a click:

```epsil
let n = 0
function later(h) { register([h]) }
function scene() { later(e => { n = n + 1 }) }
```

`scene` needs no effect specifier. A function literal given to a function of the
program, or to a method of a protocol, counts as an assignment by the caller
only when the body of that function visibly calls it: with
`function callIt(g) { g(1) }`, the function
`function f() { callIt(x => { n = n + x }) }` must declare `scope`, and so
must `function f() { map(x => { n = n + x }, [1, 2]) }`. The type of
`scene` still has the `scope` effect of its function literal.

The declarations of a program are known when its function bodies are
prepared, including variables declared later in the text. A function can
therefore assign such a variable when called after its initialization:

```epsil
function g(k) scope { t = k + 1; t }
let t = 0
[g(1), t]
// ➔ [2, 2]
```

An explicit function-type annotation must admit the function's effects:

```epsil
let n = 0
let bump: () scope -> number = () => { n = n + 1; n }
[bump(), bump(), n]
// ➔ [1, 2, 2]
```

An unannotated function-valued variable has type `function`; the value
carries its inferred effects. It does not need a separate `scope`
annotation on the variable, whether it is declared in a program or a block:

```epsil
let n = 0
let bump = () => { n = n + 1; n }
[bump(), bump(), n]
// ➔ [1, 2, 2]
```

Reassigning a symbol that was declared `const` produces an
[error value](/epsil/evaluation/#errors-are-values), not a parse error or a
thrown exception:

```epsil
const c = 1
c = 2
```

`c = 2` still parses as a perfectly ordinary assignment; the failure happens at
evaluation time, and its result is an error value. Because the `const` is in the
same program, `epsil check` also reports the assignment before anything runs
(`constant-assignment`), wherever it is: at the top level, in a block, a loop
body or a function body. This holds for a `const` at any depth, and for each
name of a destructuring `const`. A function defined before a `const` of the
same block is included, because the `const` of a block is declared when the
block starts: an assignment in the function writes the constant when the
call comes after the `const`. An assignment to a `let` or a parameter that shadows
the constant is not reported.

A `const` without an initializer is the error `declaration-without-value`:
no assignment can give the constant a value, so `epsil check` reports
`const c` and `const c: integer`. A `let` without an initializer is valid:
`let x: integer` declares `x`, and a later assignment gives it a value. A read
of `x` before that assignment is the error `read-before-initialization`. For a
mutable variable
without an annotation, the initializer determines a widened binding type:
`let x = 5` declares `x` as `number`, allowing later numeric assignments.

Constness is a property of the **binding**, not of the type: `const` says that
*this name* will not be written again, and says nothing about the value it
holds — there is no such thing as a constant type. See
[Declarations](/epsil/implementation/#declarations) for the underlying
representation.

## Scoping

Declarations live in the current scope. A program (a notebook cell or a
chain of cells sharing one engine scope) declares at the top level; a block
introduced by `if`/`else`/`while`/`for`, or a function body, pushes its own
lexical scope, so a `let`/`const` inside a block does not leak into the
enclosing scope. A name that the program imports is declared for the whole
program and is read-only (see [Imports and Exports](/epsil/modules/)).

A top-level `function` statement defines its name for the **whole program**,
including statements before its definition. In a block or function body,
a function statement declares a local from that statement onward; see
[Local functions](/epsil/control-flow/#local-functions).

```epsil
let a = g(3)
function g(k) { k^2 }
a
// ➔ 9
```

A variable initialized with a function follows the ordinary declaration
order. In `let a = h(1); let h = (x) => x + 1; a`, the first statement is
`read-before-declaration`; a later function-valued initializer does not make
that earlier call valid. Reassigning an already declared function variable
takes effect when the assignment executes.

A call reads the function that its name denotes **where the call is
written**. A function of the same name defined in another scope does not
change which function the call runs; assigning another function to that same
name does.

A name is declared **once within a program or block**. A second `let` or
`const` of the same name, or a declaration that repeats a parameter or loop
index of the same scope, is `variable-redeclaration`. At the top level the
first declaration stands and later sibling statements still run:

```epsil
function f(x) {
  let x = x + 1   // error: x is a parameter of f
  x
}
```

To update a binding, assign to it (`x = x + 1`); to hold a second value,
choose another name. A `let` in a **nested** block is not a re-declaration:
it shadows the outer name for that block, and its initializer reads the outer
value.

```epsil
let t = 1
for k in 1..3 {
  if k > 1 {
    let t = t * 2   // shadows the outer t; reads 1, so t is 2 here
    t
  }
}
```

A function literal in the initializer is different when the initializer does
not call it: when it is the initializer, or an element of a list, a tuple or a
dictionary that the initializer makes, its body reads the new local when the
function is called. A function literal that the initializer calls reads the
outer value, as the rest of the initializer does:

```epsil
let t = 5
do { let t = [t, (n) => t]; t[2](0) }   // the list [5, (n) => t]
do { let t = map((v) => v + t, [1, 2]); t }   // [6, 7]
```

Across programs — a rerun notebook cell or a later REPL line — a top-level
`let` or `const` may replace an earlier declaration and establish a new
type. For example, a later `let value = "text"` can replace an earlier
`let value = 1`. A subsequent assignment `value = 2` keeps the new `string`
contract, fails, and leaves `value` equal to `"text"`. Redeclaration creates
a new contract; assignment writes a value under the existing contract. A
function of an earlier program that reads a variable declared again reads the
new binding, and its result type follows the new type, unless the
function states its result type: after `let x = 3` and `function g() { x }`, a
later `let x = [1, 2]` gives `g` the type `() -> list<number>`.

The same applies to a function that is declared again: after
`function f(x: real) { x + 1 }` and `function g(u: real) { f(u) }`, a later
`let f = (x: real) => x + 100` makes `g(1)` return `101`. A value stored
before keeps the earlier function: after `let h = f` and
`let ys = [f(x) for x in 1..3]`, the new `f` changes neither `h(1)`, which is
`2`, nor `ys`, which is `[2, 3, 4]`. A closure that captured `ys` also keeps
those elements. A recursive call in the body of the
earlier function is a call of the name, and calls the new one. The list `ys`
and `h(1)` also stay the same after a later
`function f(x: real) { x + 100 }`, and after an assignment
`f = (x: real) => x + 100`. An assignment can thus extend the function: after
`f = (x: real) => h(x) * 10`, `f(1)` is `20`. An endless list, or a list
whose elements need too much work at that moment, is not computed:
`map(f, 1..oo)` keeps the earlier function, and `map(x => f(x), 1..oo)` uses
the new one.

This also works when the function copies the variable into a local with
an inferred type. Suppose one cell defines `let x = 3` and
`function g() { let a = x; a }`. A later `const x = [1, 2]` makes `g()`
return `[1, 2]`, and a subsequent `let x = 5` makes it return `5`. A
function keeps the value of a `const` that it read when it was made, also
when that value is a function that it calls: after `const f = (x) => x + 1` and
`function g() { f(1) }`, a later `const f = (x) => x + 100` leaves `g()` at
`2`. The same is true in a formula: after `const c = 1` and
`function h() { Simplify(x + c + 1) }`, a later `const c = 100` leaves `h()` at
`x + 2`. To make `g` call the new `f`, run the definition of `g` again.

[Type declarations](/epsil/types/) are the exception: types (and their
constructors) are **global** — a `type` statement is only allowed at the top
level of a program, and the declared name means the same thing everywhere on
the engine.

`let` and `const` are the binding keywords. Destructuring declarations
(`let (x, y) = t`) and destructuring assignments (`(x, y) := t`) are described
above.

## Compound assignment {#compound-assignment}

Use `xs[_ < 0] += 10` to add ten to every negative element of a mutable
list. A [selection write](/epsil/reference/collections/#updating-a-selection)
can also supply one increment per selected element.

`s += e` adds `e` to the variable `s`: it is `s = s + e`. `L[i] += e` adds `e`
to an element of a list: it is `L[i] = L[i] + e`, with the positions that
`L[i] = v` accepts (`m[j, i] += e`, `m[j][i] += e`). Each position is
evaluated once, before `e`.

```epsil-live
let L = [1, 2, 3]
L[2] += 10
L
// ➔ [1, 12, 3]
```

The base of an element can be any expression that gives an
[array](/epsil/evaluation/#arrays): `p.pixels[i] += e` and `f(x)[i] += e`
add `e` to a cell of that array. Any other target (a field `p.x`, a call, a
string position) is the error `add-to-target`. In the body of a
[`parallel for` loop](/epsil/control-flow/#parallel-loops), it adds a
contribution to a variable declared outside the loop. The MathJSON form is
`["AddTo", target, e]`.

`s -= e` subtracts `e`: it is `s += -e`, with the same targets and the same
rules, also in a `parallel for` loop. Its MathJSON form is
`["AddTo", target, ["Negate", e]]`.

```epsil-live
let n = 3
let steps = []
while n > 0 {
  steps = append(steps, n)
  n -= 1
}
steps
// ➔ [3, 2, 1]
```

`+=` and `-=` are the only compound assignments.

