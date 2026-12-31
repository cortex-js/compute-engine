---
title: Epsil Control Flow
sidebar_label: Control Flow
slug: /epsil/control-flow/
description: "Control flow in Epsil: function definitions in math and block style, conditionals, pattern matching, loops and blocks."
hide_title: true
date: Last Modified
---
# Control Flow

## Functions

A function can be defined in two forms, which mean the same thing.

The **math style** is a single expression:

```epsil
f(x) = x + 1
```

```epsil
f(x, y) = x + y
```

`:=` is a synonym of `=` here: `f(x) := x + 1` is the same definition.

The **block style** wraps the body in a statement block, whose value is its
last expression:

```epsil
function f(x) { x + 1 }
```

Parameters can carry a type annotation (`f(x: real) = …`), and a
return-type annotation follows the parameter list
(`function f(x) -> real { … }`). Both are checked when the function is
called: an argument that is not of its parameter's type, or a returned value
that is not of the return type, gives an `incompatible-type` error.

```epsil
f(x: real) = x + 1
```

```epsil
function half(n: integer) -> integer { n / 2 }
half(4)   // 2
half(5)   // Error(ErrorCode("incompatible-type", "integer", "rational<2.5..2.5>"), 5/2)
```

A returned value whose type could still be the return type passes the
check: with `function h(n) -> integer { n / 2 }`, `h(x)` gives `1/2 * x`.

When compiling to JavaScript, a function can pass a list of named
tuples or records to a parameter such as `edges: list<Edge>`. The compiler
must be able to trace the elements to the same `Edge` declaration.
It can do this for a list built inside the program, including a
comprehension. A list supplied by the host with only that annotation
still declines. A parameter declared simply `list` can also receive
integer pairs and preserve their integer components when unpacked.

A local helper, `let f = x => …` or a `function f(x) { … }` inside a
function, can read the names around it and can be passed to another function.
Compiled code declines a helper that calls itself or assigns a name around it.
In `let ecdf = (s, t) => count(s, v => v <= t) / length(s)`, each
invocation of the predicate binds its own `v` and reads the current
helper argument `t`.

### Default values {#default-values}

A parameter can have a **default value**, written `= value` after its name
and its optional type annotation. A call that leaves the argument out gets
the default:

```epsil
function scaled(x: number, factor: number = 2) -> number { x * factor }
```

`scaled(3)` is `6` and `scaled(3, 5)` is `15`. The same spelling works in
every form of definition, and in a function literal:

```epsil
scaled(x, factor = 2) = x * factor
```

```epsil
(x, factor: number = 2) => x * factor
```

The call is completed when it is read, so `scaled(3)` and `scaled(3, 2)` are
the same expression, and the signature of the function shows the default:
`(x: number, factor: number = 2) -> number`. A named argument can skip a
parameter that has a default: with
`function f(x, density: number = 1, factor: number = 2)`, the call
`f(3, factor: 5)` is `f(3, 1, 5)`.

A default value is one of:

- a number, with an optional sign (`2`, `-1`, `0.5`, `NaN`, `-oo`);
- a string (`"auto"`), without interpolation;
- `true` or `false`;
- the empty list `[]` or the empty dictionary `{}` (in a parameter list, `{}`
  is the empty dictionary);
- a constant: a library constant (`pi`, `Integers`), or a symbol declared
  constant before the function is defined: a constant that the host
  declared, a `const` of an earlier program on the same engine, or a `const`
  of the same program, in the same block or an enclosing one, written before
  the function, with any value (`const W = 5; function f(k = W) { k + 1 }`
  gives `f()` = 6, and `const L = [1]; function g(k = L) { k }` gives `g()`
  = `[1]`), or a top-level `const` of the same program with a literal value
  (a number, a string, a boolean, `[]` or `{}`), written anywhere in the
  program;
- a symbol that the parameter type lists
  (`mode: symbol<Auto> | symbol<Manual> = Auto`).

A default is a constant. A symbol that names a variable (a `let` of the
program), or a symbol that is not declared and that no `symbol<…>` parameter
type lists, is not a default value: write a constant, or pass the argument.
At the top level of a program, a function statement is defined before the
other statements run. A top-level `const` with a literal value written after
it is a default all the same, and the default is that value, so a call made
before the `const` statement runs gets it too:
`function f(k = W) { k + 1 }; const W = 5; f()` gives 6, and the signature of
`f` is `(k: unknown = 5) -> number`. Any other `const` written after the
function is not a constant for its defaults:
`function f(k = W) { k + 1 }; const W = sqrt(2)` is an error, and so is a
`const` written after the function in a block that is not the top level of
the program. The order of the run does not change: a statement that reads
`W` before `const W = 5` runs is still an error. The default of a protocol
requirement (`protocol P { function f(self, k: real = W) -> real }`) still
needs the `const` written before the protocol. A known limitation:
a constant declaration that the host canonicalizes and does not run makes its
name a constant for a later default. On an engine where `W` is a variable,
canonicalize `["Declare", "W", {"value": 5, "constant": "True"}]` without
evaluating it: `(k = W) => k` is then accepted as a constant default, and a
call of it reads the variable `W`. The parameters with a
default come after the parameters without one. A function with a rest parameter (`...xs`) has no defaults.
A [constructor function](/epsil/types/#constructor-functions) has no
defaults either: `function tb(n: string, k: integer = 1)` after
`type tb = record{n: string, k: integer}` is an error. Write a second
function that calls the constructor, or pass the argument.

The type of a `const` default must fit the parameter type. When the value of
the `const` is a computed value, its type is known only when the `const`
statement runs. The check of the program before the run then accepts the
default, and the function statement checks its type when it runs: with
`type tf = tuple<num: list<number>, den: list<number>>` and
`const unity = tf([1], [1])`, `function g(h: tf = unity) { h.den }` gives
`g()` = `[1]`, and `function g(h: string = unity) { h }` is an error when it
runs.

A default fills an argument that the call leaves out, and nothing else: an
argument that the call supplies is passed to the body as it is, also when it
is `missing` or `NaN`. Write `f(x ?? 2)` to replace an absent argument.

`missing` and `nothing` are not default values. For a parameter that a call
can leave out, write a constant that the body can test: with
`f(n: integer, start: list = []) = [n] if start == [] else start`, `f(2)` is
`[2]` and `f(2, [5])` is `[5]`. When the constant is also a useful argument,
define a second function without the parameter.

Any other default is the diagnostic `default-value-invalid`, and so is a
default that names a parameter of the same list (`(x, k = x) => …`), a
default that is `Nothing`, and a default on a function with a rest
parameter. A symbol default that is not constant is the static error
`expected-a-literal-default`, reported when the function is defined, and so is
such a default in the function type of a `let`
(`let g: (x: number, k: number = n) -> number = …`). A default is not
supported yet in a function with several clauses (a
[literal parameter](#multiple-clauses-literal-parameters) makes one), on a
[`bind` parameter](#bound-variable-parameters-bind), or in a
[protocol](/epsil/protocols/) requirement.

### Which form to use

The three spellings differ only in ergonomics, so pick by the shape of the
body:

- **Math style** (`f(x) = …`) for a formula that fits on one line. It is how
  the definition would be written on paper, and it is the right default for
  mathematical code.
- **Block style** (`function f(x) { … }`) once the body needs more than an
  expression — a local `let`, a `match`, a loop. It is also the only form that
  carries a name *and* a multi-statement body.
- **Anonymous** (`x => …`) when the function is an argument to another
  function and a name would add nothing: `map(x => x^2, xs)`.

A function literal can also open a block immediately after the arrow.
To return a dictionary directly, put it in parentheses: `x => ({value: x})`.

### Local functions {#local-functions}

A function statement in a function body or a block declares a **local** of
that block, as `let` does: a variable whose value is the function, from the
statement on. It can be called after its statement, and two local functions
can call each other, since a call in a body runs when the function is called:

```epsil
function area(r) {
  function sq(x) { x^2 }
  pi * sq(r)
}
area(2)
// ➔ 4pi
```

```epsil
function parity(n) {
  function isEven(k) { if k == 0 { true } else { isOdd(k - 1) } }
  function isOdd(k) { if k == 0 { false } else { isEven(k - 1) } }
  isEven(n)
}
parity(10)
// ➔ true
```

A call of a local function before its statement is the error
`read-before-declaration`, as a read of a `let` before its declaration. A
second function statement of the same name in the block, or a `let` of that
name, is the error `variable-redeclaration`: a local function has one clause,
and the [clauses](#multiple-clauses-literal-parameters) of a function, and a
signature declared before its definition (`let f: (integer) -> integer`
then `function f(x) { … }`), are for the top level of a program. In a block,
give the type with the value:

```epsil
function g() {
  let h: (integer) -> integer = (x) => x + 1
  h(2)
}
g()
// ➔ 3
```

A [hold function](#hold-functions) statement does not declare a local.

An [effect specifier](#effect-specifiers) of a local function is a contract,
as at the top level: in a block, `function bad() pure -> real { random() }` is
refused with the error "expected `pure effects`, got `random effects`". A
local function with no effect specifier can change a variable of its block.

The type of a local function is its declared type, or `function` when it has
none, and a call of it is typed from that type. A call of a local function
can name its arguments, also when it has no declared type:

```epsil
function outer(a) {
  function pw(x, n) { if n == 0 { 1 } else { x * pw(x, n - 1) } }
  pw(a, n: 2)
}
outer(3)
// ➔ 9
```

For a local function with no declared type, a named call is the error
`argument-names-unavailable` when the block assigns to the name anywhere,
also in a nested block or function (an assignment can give the name another
function), and when the function has a rest parameter. A named call can skip
a parameter whose default is a value (`k = 1`), but not one whose default
names a constant (`k = pi`): a local of the body can hide the constant, so
give that argument.

A local function with declared parameter types can be partially applied: a
positional call with fewer arguments than its parameters gives the function
of the other parameters. This does not apply when a parameter has a default
or when the function has a rest parameter. A named call of such a function
can skip a parameter whose default is a value (`k = 1`), but not a parameter
whose default names a constant (`k = pi`), nor a parameter after it, and not
when the function has a rest parameter:

```epsil
function outer(a) {
  function g(x: real, y: real) { x * y }
  function f(x: real, k = 1, y = 2) { x + k + y }
  let h = g(a)
  [h(4), f(a, y: 5)]
}
outer(3)
// ➔ [12,9]
```

### Effect specifiers

A definition can state the effects that calling it may perform. The specifier
sits after the parameter list and before the return arrow:

```epsil
function roll(n) random -> integer { random(1..n) }
```

The ten effect labels are `console`, `entropy`, `environment`, `fs_read`,
`fs_write`, `network`, `random`, `scope`, `state`, and `time`. Several
labels may be listed with spaces. `pure` explicitly promises no effects; `any` means the
effects are unknown. `pure` and `any` must appear alone.

Without a specifier, effects are inferred from the body and may change when
the definition is replaced. A written specifier is a contract: the body's
inferred effects must be a subset of it. A pure body may satisfy a broader
contract, but a body that performs an undeclared effect is rejected.

When the body calls a function that is not defined yet, the specifier is trusted
for that function, and is not checked when the function is defined later. The
rest of the body is still checked:

```epsil
let total = 0
function next(n: integer) pure -> integer { step(n) }
step(n) = n + 1
next(3)
// ➔ 4
```

`function next(n: integer) pure -> integer { total = n; step(n) }` is rejected,
because the assignment to `total` is an effect whatever `step` does.

The block form may omit the return annotation (`function f() random { … }`),
in which case its declared result is `unknown`. In the math form, a written
effect specifier must be followed by a return arrow:

```epsil
roll(n) random -> integer = random(1..n)
```

See [Effect Specifiers](/compute-engine/guides/types/#effect-specifiers) for
subtyping, callback checks, and the distinction between inferred and declared
effects.

### Multiple clauses (literal parameters)

A parameter can be a **literal** — a number, string, boolean, `Infinity`,
`-Infinity`, or `NaN` (the spellings that are literals in expression
position; `oo` is an input alias for `Infinity`. A constant *name* like
`Pi` is a symbol and stays a parameter name — writing `f(Pi) = …` binds a
parameter named `Pi` and draws an advisory `parameter-shadows-constant`
diagnostic). Definition statements **accumulate**: defining the same name again
with a different parameter list adds a *clause* rather than replacing the
function, and a call dispatches to the most specific clause that matches
its arguments (declaration order only breaks ties between equally specific
clauses). A non-finite literal clause matches only itself — `f(NaN) = 0`
handles exactly `NaN`; a `f(x: real)` clause never captures it:

```epsil
f(NaN) = 0
f(Infinity) = 1
f(x: number) = x + 1
f(Infinity) + f(NaN)
// ➔ 1
```

```epsil
fib(0) = 0
fib(1) = 1
fib(n: integer) = fib(n - 1) + fib(n - 2)
fib(10)
// ➔ 55
```

Write all the clauses and any accompanying signature together in one
program. A function definition in another cell starts a new family, even
when its parameter list differs. Earlier functions still call the family
they captured. A plain assignment (`f = x => …`) replaces the value of
the existing binding, clauses and all.

When a declaration of the name states effects, they are a contract for every
clause. A clause can have fewer effects, and a clause with an effect that the
declaration does not state is an `incompatible-type` error:

```epsil
let w: (number) random -> number
function w(0) { 1 }
function w(n) { n * random() }
w(0)
// ➔ 1
```

A literal parameter behaves as an anonymous parameter constrained to that exact
value — the clause is selected only when the argument *is* that value.

If no clause matches the evaluated arguments, the call is a
`no-matching-clause` error. To inspect the clause set of a function, use
`about`:

```epsil
f(0) = 1
f(n: integer) = n + 1
about(f)
```

The listing shows one line per clause, in declaration order, and annotates
clauses that overlap an earlier one of equal specificity as well as clauses
made unreachable by more specific ones covering their whole (finite)
domain.

### Hold functions

By default a call **evaluates its arguments first**, and the function sees
their values: with `let a = 3`, `f(a + 1)` receives `4`. A function that
needs to see what the caller *wrote* — the expression `a + 1`, to inspect it,
transform it, serialize it, or decide whether to evaluate it at all — is
declared with the `hold` prefix, in either form:

```epsil
hold f(e) = head(e)
hold function twice(e) { let v = e; v + v }
```

In a hold function every parameter is bound to its argument **as written**
(canonicalized and bound in the caller's scope, but not evaluated — so
`f(1 + 1)` receives the canonical `2`, while `f(a + 1)` receives `a + 1`).
Reading
the parameter in an ordinary position evaluates the argument *there*, so
`hold twice(e) = e + e` computes `e` on each read (call-by-name); read it
once into a local — `let v = e` — to evaluate once. A structural operator sees
the expression itself:

```epsil
let a = 3
hold f(e) = head(e)
f(a + 1)
// ➔ Add          (an ordinary function would answer Integer: it receives 4)
```

`Latex(e)` gives the LaTeX of the argument as written when `e` is a parameter
of the hold function. Any other operand of `Latex` is evaluated first, so
`Latex(evaluate(e))` gives the LaTeX of the value:

```epsil
let a = 3
hold show(e) = [Latex(e), Latex(evaluate(e))]
show(a + 1)
// ➔ ["a+1", "4"]
```

Because the argument is never evaluated by the call, a hold function can
decide whether it runs at all — here `random()` draws only when the
condition is false:

```epsil
hold unless(cond, body) = if not cond { body } else { nothing }
unless(a > 5, random())
```

The `hold` prefix applies to the **whole definition** — every parameter is
held — and it maps to the engine's `lazy` operator flag: the definition is
installed as a `lazy` operator, and `DefineFunction` carries it as the
attribute `{hold: True}`. To hold only some parameters, mark each of them
instead ([Held parameters](#held-parameters)). For every hold function:

- A hold function is **single-clause**: a literal parameter selects a clause
  by an argument's *value*, which a held argument does not have, so
  `hold f(0) = …` is refused (`hold-literal-parameter`), and a second clause
  of a hold function — hold or not — at a different parameter list is refused
  (`hold-single-clause`). Redefining the lone clause replaces it as usual.
- Parameter types are checked against the **argument expression's** type
  (`hold k(e: integer) = …` admits `k(n + 1)` and refuses `k("s")`).
- The effects of an argument are the caller's business: they contribute to
  the call exactly as they would under an ordinary function, since the body
  may evaluate the argument.
- An argument cannot change a variable of the calling function that the hold
  function cannot see: the body evaluates the argument outside the calling
  function. Such a call is the error `held-argument-writes-caller-local`,
  also when the body does not read the parameter. Write the change before
  the call, as `g` does in the example below.

```epsil
hold id(e) = e
function f() { let q = 3; id(do { q = q + 1; q }) }
f()   // ➔ the error held-argument-writes-caller-local
function g() { let q = 3; q = q + 1; id(q) }
g()   // ➔ 4
```

- An argument cannot read a variable of the calling function in the operand
  of `Expand`, `Simplify`, `Together`, `ReplaceAll` or another operator that
  holds its operands: the call cannot replace the variable with its value there,
  and the body would get the name of the variable. Such a call is the error
  `held-argument-reads-caller-local`, also when the body does not read the
  parameter. Evaluate the expression into a local first, as `g` does below,
  or give the variable as an argument of the hold function. Written names inside `Hold` and `isSame` stay literal. An
  active escape such as `Hold(evaluate(p))` can read a caller parameter
  when the held argument is used.

```epsil
hold id(e) = e
function f(p) { id(Expand(p * (x + 1)^2)) }
f(2)   // ➔ the error held-argument-reads-caller-local
function g(p) { let e = Expand(p * (x + 1)^2); id(e) }
g(2)   // ➔ 2x^2 + 4x + 2
hold scaled(e, a) = Expand(a * e)
function h(p) { scaled((x + 1)^2, p) }
h(2)   // ➔ 2x^2 + 4x + 2
```

- A call of a hold function in the argument of another one gives the value
  of the same call alone: its arguments are bound in the calling function
  too, except a `bind` argument, which the hold function binds. The rule
  above applies at each level.

```epsil
hold id(e) = e
function f(p) { id(id(Numerator(p / x))) }
f(2)   // ➔ 2, as id(Numerator(p / x))
```

A hold function can have a [rest parameter](#function-literals):
it is bound to a list of the remaining arguments, each one as written.

```epsil
let a = 3
hold function shapes(first, ...rest) { [head(first), head(rest), Length(rest)] }
shapes(a + 1, 5, a)
// ➔ [Add, List, 2]
```

A function of the host (an operator that the host declares, with a handler
in JavaScript) receives the argument as written only when the host declares
it `lazy`: in `hold function plot(...args) { Draw(args) }`, a `lazy`
operator `Draw` reads the list `[histogram(rolls, 1), 5]` and evaluates
each item itself; an operator that is not `lazy` receives the evaluated
list, with the counts of the histogram. The handler reads the argument
with `operand.canonical.value`, and each item keeps the names of the
caller. The `lazy` flag of `OperatorDefinition` in the API reference states
this contract.

A hold function statement in a function body or a block defines a hold
function of that block, not a [local function](#local-functions): its calls
in the block hold their arguments, and its `bind` parameters bind, as at the
top level. A local function written before it in the block can call it.
The body reads the locals of the run that defined it. The name is not a
variable: when the block assigns to it, the statement is the error
`variable-redeclaration`. A hold function with a `bind` parameter in a
function body:

```epsil
function total(n) {
  hold mySum(body, bind i, m) = sum(body, (i, 1, m))
  mySum(k^2, k, n)
}
total(3)
// ➔ 14
```

#### Held parameters {#held-parameters}

To hold only some arguments, write `hold` before each parameter to hold,
and no prefix:

```epsil
function plot(hold series, options: record{title: string?} = {}) {
  [head(series), options.title]
}
let a = 3
plot(a + 1, {title: "Squares"})
// ➔ [Add, "Squares"]
```

A parameter without the marker is an ordinary parameter. The call evaluates
its argument once, before the body runs, in the order of the arguments, and
checks it against the type of the parameter, as for a function without
`hold`. An argument whose type is known before the run (a literal, a
`const`, a `let` with a type) is checked before the program runs, and a
variable whose value has the wrong type gives the same error when the call
runs:

```epsil
plot(a + 1, {title: 5})
// ➔ the error incompatible-type, before the run:
//   expected `record{title: string?}`, got `record{title: integer}`
let o = {title: 5}
plot(a + 1, o)
// ➔ the error incompatible-type, when the call runs
```

The held parameters follow the rules of this section, and the function is a
hold function: it is single-clause and has no literal parameter. Its calls
take every argument whole, so an ordinary parameter cannot be declared
`broadcastable<T>`: `f(hold e, n: broadcastable<integer>) = n` is the error
`hold-unsupported`. A `bind` parameter needs the prefix or at least one
`hold` parameter. A `hold` marker on every parameter is the same as the
prefix; with the prefix, a marker changes nothing. `DefineFunction` carries
the names of the held parameters as the attribute `{hold: ["series"]}`.

`hold` is a contextual keyword, like `type`: it claims a statement only as
the prefix of a function definition, and a parameter only when a name follows
it (`f(hold e)`; `f(hold)` has a parameter named `hold`). It stays a legal
identifier everywhere else (`let hold = 5`, `hold(2)`). Function literals
have no hold form.

### Bound-variable parameters: `bind`

A hold function can define its own **binder** — an operator like `sum` or
`D` that takes a variable to bind. Mark the parameter that receives the
variable with `bind`:

```epsil
hold mySum(body, bind i, n) = sum(body, (i, 1, n))
mySum(k^2, k, 3)
// ➔ 14
```

The caller passes a **symbol** at a `bind` position (anything else is a
`bind-symbol-expected` error), and the function's parameter is *substituted*
by that symbol throughout the body — including where the body's own binder
uses it, so `sum(body, (i, 1, n))` becomes `sum(k^2, (k, 1, 3))` and the
sum runs over the caller's `k`. The call declares that symbol in its own
scope, exactly as `sum` does with its index: a `let k = 5` outside the call
does not leak in, and `mySum(k * j, j, 3)` with `k = 5` is `30`. `bind` is
contextual (`f(bind) = …` declares an ordinary parameter named `bind`) and
requires the `hold` prefix or a `hold` parameter (`bind-requires-hold`): a
bound variable can only be received unevaluated. A `bind` parameter is held;
`bind` says that it names a variable. In a function with `hold` parameters,
the other parameters are evaluated
(`function mySum(hold body, bind i, n) { … }` evaluates `n` before the body
runs).

A value that still holds the symbol is an expression in the caller's symbol, as
the value of `D` is:

```epsil
hold plusOne(e, bind v) = e + 1
plusOne(x^2, x) - x^2
// ➔ 1
```

In a function, that symbol can be a parameter, and the value then has the
argument in its place:

```epsil
hold slope(e, bind v) = D(e, v)
function g(x) { slope(x^3, x) }
g(3)
// ➔ 27
```

A value that the body stores in a variable outside the function, in an array or
in a field has the argument in the same way:

```epsil
let last = 0
hold function keep(e, bind v) scope { last = D(e, v); 0 }
function h(x) scope { keep(x^2, x) }
h(3)
last
// ➔ 6
```

An assignment to a `bind` parameter does not change a value that is already
computed, as for any other parameter:

```epsil
hold function both(e, bind v) { [D(e, v), do { v = 5; D(e, v) }] }
function k(x) { both(x^2, x) }
k(3)
// ➔ [6, 10]
```

The substitution is by **name**, and deliberately reaches inside the body's
own binders (that is what ties `sum`'s index to the caller's variable), so it
also reaches any *other* use of that name in the body: do not reuse a `bind`
parameter's name for an unrelated local or index inside the same function.

A binder of the body that does not use a `bind` parameter does not reach the
arguments: when an argument has a name that such a binder also binds, the
binder gets another name for the call. The `j` of the argument below is the
caller's `j`, not the index of the inner `sum`:

```epsil
let j = 10
hold ss(body, bind i, n) = sum(sum(body, (j, 1, i)), (i, 1, n))
ss(k * j, k, 2)
// ➔ 50
```

### Algebraic properties

A user-defined operator can declare the algebraic properties the engine
uses when it canonicalizes a call, in the same slot as the effect specifier:

```epsil
function op(a, b) commutative associative -> number { a + b + 1 }
op(2, op(1, 3))     // ➔ 8 — sorted, flattened to op(1, 2, 3), folded pairwise
conj(z) involution -> number = -z
conj(conj(w))       // ➔ w
```

- **`commutative`** — the operands of a call are sorted into canonical order.
- **`associative`** — nested calls flatten (`op(a, op(b, c))` is `op(a, b,
  c)`); the function is written binary and a longer call is folded from the
  left, `op(op(a, b), c)`.
- **`idempotent`** — `f(f(x))` is `f(x)`.
- **`involution`** — `f(f(x))` is `x`.

The words are contracts, not checks: declaring `commutative` on a body that
is not commutative gives whatever the canonical order produces. In the math
form the slot must be followed by a return arrow (`op(a, b) commutative ->
number = …`), like an effect specifier. `commutative`/`associative` need at
least two parameters (`associative` exactly two), `idempotent`/`involution`
exactly one; a `hold` function cannot carry them (its calls are neither
reordered nor flattened); every clause of a multi-clause function must state
the same ones. `about(op)` lists them.

### Documenting a function

A **doc comment** — `///` lines or a `/** … */` block — written immediately
before a definition becomes the function's *description*: it is shown by
`about(f)`, by an editor hover, and it is the one comment that survives a
serialization round trip (it comes back as `///` lines). Ordinary `//`
comments are not attached.

```epsil
/// Doubles its argument.
/// Accepts anything `*` accepts.
twice(x) = 2x
about(twice)
```

### Function literals

A function literal uses the ASCII mapsto arrow `=>` (`⇒` in fancy-symbol
output, and `↦` is accepted as input too);
`->` itself is taken by `KeyValuePair` and by function types in annotations,
so the two arrows never collide. The same `=>` separates a `match` case from
its body — one arrow, meaning "yields", in both places (see
[Guards](#guards)):

```epsil
x => x + 1
```

```epsil
(x, y) => x + y
```

A mapsto binds loosely enough to sit on the right-hand side of an
assignment:

```epsil
let f = x => x + 1
```

A function literal can take **no** parameters — an empty parameter list `()` before the
arrow:

```epsil
() => 42
```

The last parameter can be a **rest parameter**, written `...name`. It has no
position of its own: it binds one name to a list of every argument after the
parameters before it, and that list is empty when the call supplies none. So a
function literal with a rest parameter accepts any number of arguments:

```epsil
(a, ...rest) => (a, rest)
```

Applied to `(1, 2, 3)` this yields `(1, [2, 3])`; applied to `(1)` it yields
`(1, [])`. The list is a collection: `sum(rest)`, `map(…, rest)` and
`Length(rest)` read it. Spreading the list back into a call — the `...` of a call argument
list — passes the collected arguments on unchanged, which is what a wrapper
needs:

```epsil
(...args) => Conjugate(g(...args))
```

A named definition takes a rest parameter in the same position and with the
same meaning, in the equation form and in the braced form alike:

```epsil
h(a, ...rest) = Length(rest)
```

```epsil
function h(a, ...rest) {
  Length(rest)
}
```

Either one behaves exactly like `let h = (a, ...rest) => Length(rest)`, and the
name it declares reports the arity it really accepts — `h` above has the type
`(a: unknown, any*) -> integer`, "one argument or more".

Only the last parameter may be a rest parameter, and it carries no type
annotation. `compile()` compiles a function whose one parameter is a rest
parameter on the JavaScript target, where it reads the list by `Length`, by
an index that is a constant and through `listFrom`; a rest parameter beside
other parameters, and every other target, decline and run on the
interpreter.

Writing `->` where a function was meant — `(x, y) -> x + y`,
`(n: integer) -> n^2` — is a diagnosed typo: the parser suggests `=>` with a
fixit. The editor reads it as the intended function, and the program does
not run until the arrow is fixed. And
when a declaration's annotation is a function type with named parameters, the
function literal can be omitted entirely — `const f : (x: number) -> number = x^2 + 1`
binds `x` from the annotation. See
[Function-type annotations](/epsil/declarations/#function-type-annotations-bind-their-parameter-names).

## `if` / `else` {#if-else}

`if`/`else` is an **expression**, not a statement — it evaluates to a value:

```epsil
if x > 0 { 1 } else { 2 }
```

The `else` branch is optional:

```epsil
if x > 0 { 1 }
```

When the condition is false and there is no `else`, the result is
`missing`. A typed declaration accepts this result. If the branch would
fail, the run reports that failure only when it takes the branch.

`else if` chains nest, so an `if` in `else` position is just another
conditional:

```epsil
if x > 0 { 1 } else if x < 0 { 2 } else { 3 }
```

A `{ }` block's value is its last expression — the same block semantics
as a multi-statement program (see [Blocks](#blocks) below).

### A condition that is neither true nor false {#undecided-condition}

A condition can be neither `true` nor `false`: a comparison with a name that
has no value (`m > 0` with `m` free), or a comparison that is not defined
(`(1, 1) < (2, 1)`). An `if` whose value is discarded needs a decision.
So does a branch that would transfer control with `break` or `continue`.
An undecided condition then gives an `incompatible-type` error at the
condition, as the condition of a [`while`](#loops) does. Neither branch runs.

The same rule applies **even when you use the value** if a branch has
a known impure effect. Examples include printing, drawing a random number,
calling a function that changes an enclosing variable, and assigning to a
variable declared outside the branch. That includes a parameter or local
of the enclosing function. Once the condition is decided, the selected
branch can do all of these things.

<!-- epsil-test: expect-diagnostics -->
```epsil
let n = 0
if m > 0 { n = 1 } else { n = 2 }
n
// ➔ 0, and the error incompatible-type at `m > 0`:
//   incompatible type: boolean at `0 < m`
```

In an `else if` chain the error names the condition that is undecided, and
an `if` without `else` gives the error too. An error in a function body ends
the call, and the error is the value of the call. The `if` that ends the body
of a loop is a statement when it changes a variable of the function:

<!-- epsil-test: expect-diagnostics -->
```epsil
function total(xs, m) {
  let s = 0
  for x in xs { if x > m { s = s + x } }
  s
}
let t = total([1, 2, 3], q)
t
// ➔ the error incompatible-type, when the call runs:
//   incompatible type: boolean at `q < x`
```

With `total([1, 2, 3], 1)` the value is `5`. The same holds for a function
that counts the checks it makes:

<!-- epsil-test: expect-diagnostics -->
```epsil
let passed = 0
let failed = 0
function check(actual, expected) scope {
  if actual == expected { passed = passed + 1 } else { failed = failed + 1 }
}
check(m, 2)
[passed, failed]
// ➔ [0, 0], and the error incompatible-type when the call runs:
//   incompatible type: boolean at `m == 2`
```

A pure conditional used as a **value** can stay symbolic in an initializer,
an operand, an argument or a function result. A branch can declare and
update its own temporaries. For example, `if t > 0 { let k = a; k = k + 1; k } else { 0 }`
can wait for `t`. Moving `let k = a` outside the branch makes the assignment
an effect on the enclosing scope.

A waiting branch remembers which variables it uses. Passing it to another
function with a parameter of the same name cannot redirect a read. If `k` changes
from 2 to 4 before a branch computes `k*x`, the result is `4x`.
Assigning the waiting expression to a variable saves the values already
available. Storing it while `k` is 2 gives `2x` when that branch runs.

To delay a computation with effects, put it in a function and call the
function once the condition has a value. To keep a symbolic result, keep
the branches pure.

```epsil-live
function size(x) { if x > 0 { "big" } else { "small" } }
size(m)
// ➔ If(0 < m, {"big"}, {"small"})
```

The [conditional expression](#the-conditional-expression-a-if-c-else-b)
`a if c else b` is always a value. To run a branch only when a condition is
known to be `true`, write `isTrue(c)`: it is `false` when `c` is undecided.

### The conditional expression `a if c else b`

When both branches are single expressions, the braces are noise. The
conditional form spells the same conditional without them:

```epsil
let x = 5
10 if x > 3 else 20
// ➔ 10
```

It is the *same* conditional as `if`/`else` — only the branches differ: plain
expressions instead of blocks, so it introduces no scope and no statement can
appear in a branch.

Three rules follow from where it sits in the grammar:

**The `else` is required.** It is what ends the condition, and a missing branch
would leave the false case with no value to name. `1 if c` is an error; use the
block form (`if c { 1 }`) when there is nothing to return.

**It binds looser than every operator that computes, but tighter than the four
that bind or pair — `=`, `=>`, `|>` and `->`.** So the whole conditional is the
right-hand side of an assignment, the body of a function, or the value of a
dictionary entry, and no parentheses are needed around a comparison:

```epsil
let scale = 2
let tag = n => "big" if n * scale > 10 else "small"
tag(6)
// ➔ "big"
```

```epsil
let n = 7
{ "value": n, "parity": "odd" if n % 2 == 1 else "even" }
// ➔ {"value": 7, "parity": "odd"}
```

Going the other way — a conditional used as an operand — does need
parentheses, since `1 if c else 2 + 3` reads as `1 if c else (2 + 3)`:

```epsil
(10 if 3 > 0 else 20) + 5
// ➔ 15
```

**Chains nest to the right,** so there is no `else if` spelling to learn:

```epsil
let n = 0
"zero" if n == 0 else "negative" if n < 0 else "positive"
// ➔ "zero"
```

One layout rule: the `if` must be on the **same line** as the value before it.
A line break separates statements, so an `if` that starts a line always begins
a new `if`-statement, never a continuation of the line above.

## `match`

`match` is an **expression** that inspects the structure of a subject against
a sequence of `pattern => body` cases and evaluates to the body of the first
matching case:

```epsil
match x {
  0 => "zero"
  _ => "other"
}
```

Unlike `if`/`Which`, `match` is **structural** and **total**: it always
selects a case, it never stays inert. A literal pattern (`0`) matches
structurally, and `_` is the anonymous wildcard, matching anything — with a
symbolic (unbound) `x` as the subject above, `match` selects the `_` case: `x`
is structurally not `0`, even though it *could* be zero semantically. Use
`if`/`Which` when you want that kind of semantic case-split instead.

A list pattern matches a list *value* whatever produced it: `rest(xs)`,
`drop(xs, 1)` or `Range(1, 3)` evaluate to a lazy collection rather than a
list literal, and the case holding the list pattern reads it as a list —
element by element for the positions the pattern names, at any nesting, with
a copy only for a named `...rest`. (A copy of more than 100 000 elements is
refused, and the case then does not match.)

The final catch-all may also be spelled `otherwise`, a synonym for a bare
`_` pattern (it takes a guard the same way, and binds nothing):

```epsil
match x {
  0 => "zero"
  otherwise => "other"
}
```

`otherwise` is contextual, not reserved: it means the wildcard only when it
is the entire pattern of a case. Anywhere else — including inside a
structured pattern like `[otherwise, 2]` — it is an ordinary identifier, and
a bare identifier in a nested pattern position *binds* (next section).

### Bindings

A bare identifier in pattern position **binds** a new variable to the value
at that position — for *any* name, including ones that happen to name an
engine constant (`e`, `i`, `pi`). A pattern is parsed as an ordinary
expression first, so this applies inside nested patterns too:

```epsil
match p {
  (x, e) => x + e
}
```

Matching `(2, 7)` against this case binds `x` to `2` and `e` to `7`.
Captured expressions keep the caller's bindings. For example, if the
pattern `sin(a)` captures `g(y)` as `a`, a local function named `g`
where the match runs cannot change the meaning of that call.

Because a bare binding matches unconditionally, a *non-final* case
consisting of just a binding (or
`_`) makes every case after it unreachable; this is flagged as a
`match-irrefutable-case` diagnostic (a final catch-all is expected and not
flagged):

<!-- epsil-test: expect-diagnostics -->

```epsil
match x {
  Pi => 1
  0 => 2
}
```

This does **not** match the constant π — `pi` in pattern position binds a new
variable named `pi`, shadowing the constant, and the diagnostic is the safety
net for that: it fires because the `Pi => 1` case is non-final and matches
anything, not because `pi` is a reserved name. To test against the value of
the constant, use a pin.

A nested pattern can hide a constant even when later cases are reachable.
For example, `(pi, x) => x` accepts any pair. Both `epsil check` and
execution report `pattern-shadows-constant` on the unused `pi`. Write
`(= pi, x)` to require π or `(_, x)` to ignore the first element.

The warning covers library constants with multi-letter names (including
`π`, an alias for `Pi`) and visible `const` declarations. A capture used
in a guard or body, a typed or membership binding, and a rest capture
stay quiet. Single-letter library names such as `e` and `i` are common
variables and stay quiet too. The same check applies to nested patterns
in `if let` and `while let`.

### Pins

`= expr` matches the subject against the **value** of `expr`, evaluated in
the enclosing scope — this is how to test a symbolic constant or a runtime
variable, since a bare identifier always binds instead:

```epsil
match x {
  = pi => "is-pi"
  _ => "no"
}
```

```epsil
match x {
  = limit => 1
  _ => 0
}
```

The older spelling `== expr` is also accepted. The serializer writes
`= expr`. Parenthesize a comparison or conditional to pin its result.

A pin is resolved at match time, and a pinned name may equally be a constant or
a runtime variable — the parser cannot tell the two apart lexically, and does
not need to. A pin of a *literal* (`= 5`) simply matches structurally, the
same as writing the literal directly; `Infinity`/`NaN` are numeric literals in
Epsil, so `= Infinity` is a literal pin too, with no binding trap to avoid.

A pin of a dictionary compares the whole value: `= {x: 1}` does not match
`{x: 1, y: 2}`, but the dictionary pattern `{x: 1}` does, because a dictionary
pattern ignores the other keys.

### Or-alternatives

`p₁ | p₂ | …` at the **top level** of a case pattern matches if any
alternative matches; a guard, if present, applies after whichever alternative
matched:

```epsil
match x {
  1 | 2 | = pi => "small"
  _ => "big"
}
```

For a choice of types use one union type, such as `:integer | string`.
Write separate cases for membership constraints and other guarded
patterns. The guard on an alternative applies to the whole case.

Alternatives must be **binding-free** — `_` is fine (`[0, _] | [_, 0]`), but a
named binding inside an alternative (`a | 2 => …`) is a
`match-alternative-binding` diagnostic, since there is no single value for
the body to bind `a` to when the alternatives disagree on shape.

### Membership patterns

Use `in` to test membership without naming the value. Write a name before
`in` to use the value in the guard or body. The collection can be a list,
a set such as `set(1, 2)`, a variable, or a computed range.

```epsil
let limit = 5
match 4 {
  n in 1..limit if n > 2 => n
  _ => 0
}
// ➔ 4
```

Membership uses the same test as the expression `n in collection`. It runs
after structural matching, with the pattern's bindings in scope. An
undecided test falls through. You can mix pins, types and membership at
any depth.

```epsil
match (pi, 3, 2) {
  (= pi, :integer, n in 1..3) => n
  _ => 0
}
// ➔ 2
```

### Range patterns

**Choose the range spelling carefully.** The collection `1..5` counts
by ones. The older bare pattern `1..5` tests the whole closed interval.

```epsil
match 2.5 {
  in 1..5 => 1
  1..5 => 2
  _ => 0
}
// ➔ 2
```

`lo..hi` in pattern position is an **inclusive numeric membership test**: the
case is selected when the subject is a real number or an infinity and
`lo ≤ subject ≤ hi`.
The call spelling `Range(lo, hi)` means exactly the same thing — the pattern
form keys on the operator, not on how it was written:

```epsil
match x {
  0..9 => "digit"
  10..99 => "two digits"
  _ => "big"
}
```

Both endpoints are included, and they are compared exactly, as `match`
compares every other number leaf: a subject a hair outside an endpoint does
not select the case. Only a number **on the real line** matches: a
symbol, a collection, a string, a complex number with a nonzero imaginary part
and `NaN` all fall through to the next case.

Bounds must be **numeric literals** — negated literals and `Infinity` /
`-Infinity` included, so `0..Infinity` reads as "any nonnegative number":

```epsil
match x {
  0..Infinity => "nonnegative"
  _ => "negative"
}
```

A bound that is a bare identifier (which would otherwise *bind*, like any
identifier in pattern position), a computed expression, or `NaN` is a
`range-pattern-bounds` diagnostic; a stepped range is a `range-pattern-step`
diagnostic; and a range whose lower bound exceeds its upper bound is a
`range-pattern-empty` diagnostic (that case can never match). Use a guard when
a bound is not a literal:

<!-- epsil-test: expect-diagnostics -->

```epsil
match x {
  0..limit => "in"
  _ => "out"
}
```

Write instead:

```epsil
match x {
  n if n >= 0 and n <= limit => "in"
  _ => "out"
}
```

A range pattern binds nothing, so it is legal inside an or-alternative, and a
guard on a range case can only reference names from the enclosing scope:

```epsil
match x {
  0..9 | 100..109 => "in"
  _ => "out"
}
```

Two consequences worth knowing. First, this is a **carve-out**: a `Range`
*value* can no longer be matched structurally in pattern position — write
`= Range(1, 10)` (a pin) to compare against the range value itself. Second,
a range nested inside a list, tuple or dictionary pattern keeps its ordinary
structural meaning; membership applies at the top level of a case pattern (or
of an or-alternative). A `Range` whose bounds are not literals is likewise
still an ordinary structural pattern.

A negative upper bound may touch the `..`: `-5..-1` is `-5 .. -1`, because a
run of operator characters that is an infix operator followed by a prefix `-`
reads as these two tokens (see [the whitespace
rule](/epsil/operators/#the-whitespace-rule)). The formatter writes `-5..-1`.

```epsil-live
match -3 {
  -5..-1 => "negative"
  _ => "other"
}
// ➔ "negative"
```

### Guards

`pattern if guard => body` adds a boolean condition, checked after the
pattern matches and after its bindings are in scope:

```epsil
match n {
  n if n > 3 => "big"
  _ => "small"
}
```

If the guard is undecidable for a symbolic subject, the case falls through to
the next one — consistent with `match`'s totality, a guard never leaves the
whole expression inert.

When a sum or a product matches the pattern in several ways, the guard is asked
for each one until it is true:

```epsil
match 3b * c {
  k * ...m if k == b => m
  _ => "no factor b"
}
// ➔ 3c
```

The search tries at most 10,000 matches, of the whole pattern or of a part of
it, and it leaves out some ways to share many operands between two rests. When
no match that it tried makes the guard true, and it did not try them all, the
`match` evaluates to `Error("match-search-limit", subject)`. The next cases are
not tried, because the guard can be true for a match that was not tried. A set
of 30 numbers matched with `Set(a, b, c, ...r)` can reach the limit: it has
24,360 choices for `a`, `b` and `c`. A smaller set, or a pattern with fewer
names, needs a shorter search.

A type or a membership in a pattern (`n: integer`, `n in xs`) is a guard too,
and so is one name used for an element and for a rest (`(p * ...r, r)`).

A part of the subject that the pattern excludes is not an error, also when
another part has many matches: with a set of 30 numbers `s`, the patterns
`(Set(a, b, c, ...r), 8)` and `(Set(a, b, c, ...r), d: string)` do not match
`(s, 7)`, and the next case is tried.

The same search is made in a pattern that contains a dictionary:

```epsil
match {x: 3b * c, y: 5b * d} {
  {x: k * ...m, y: k * ...n} if k == b => (m, n)
  _ => "no common factor b"
}
// ➔ (3c, 5d)
```

The guard is asked for the other matches of 20 of the values at most. When more
values have several matches and no match makes the guard true, the `match`
evaluates to the same error.

The case arrow `=>` is the same arrow that builds a function literal, so a
guard ends at the first `=>` written at the case's own level: in
`n if valid => n` the guard is `valid` and the body is `n`, never the function literal
`valid => n`. A function literal genuinely wanted in a pattern or a guard is
parenthesized — `n if (f => f)(n) => n` — which costs nothing, since a bare
function literal as a guard is a function value and therefore always true. A case BODY
has no such restriction: `0 => x => x + 1` is a case whose result is a function.

### Destructuring

List, tuple, and dictionary patterns decompose the subject and bind their
elements:

```epsil
match xs {
  [first, ...rest] => first
}
```

```epsil
match p {
  (x, y) => x
}
```

```epsil
match p {
  {x: px, y: py} => px + py
}
```

When compiling to JavaScript, you can match two constructors together.
For example, with `type slot = vacant | full(value: integer)`, a match
on `(a, b)` can handle `(vacant(), _)` and `(_, vacant())` first. The
remaining case `(full(u), full(v))` binds both values. If the first case
has a guard, it may fail even when `a` is vacant. Supply a fallback for
that possibility. Named tuples can also be unpacked in pairs by writing
their constructors in the pattern.

`...rest` (or bare `...`) captures the remaining elements of a list pattern;
at most one rest is allowed per pattern — a second one is a
`match-multiple-rest` diagnostic. The name is bound to the elements
themselves, not to a list of them: write `[rest]` for the list, which is `[]`
when no element remains.

Dictionary pattern keys are literal (not patternized); the values are full
patterns — bindings, literals, pins, or nested shapes. Dictionary matching is
**open**: a case matches when the subject is a dictionary that has *at least*
the named keys, each with a matching value; extra subject keys are ignored. A
subject missing any named key falls through to the next case. So

```epsil
match {x: 3, y: 4, z: 5} {
  {x: px, y: py} => px + py
  _ => 0
}
```

binds `px = 3` and `py = 4` (the extra `z` key is ignored) and evaluates to
`7`.

A name that a pattern repeats has one value: the case matches only when the
values are the same. This holds for a list, a tuple, a dictionary and a
constructor:

```epsil
match {x: 1, y: 2} {
  {x: a, y: a} => a
  _ => "different"
}
// ➔ "different"
```

The name of a rest follows the same rule. `[r, ...r]` matches `[2, 2]`, where
the rest is the one element `2`, and it does not match `[1, 2]`.

### Typed bindings

Write `:integer` to check the type without introducing a name. The full
type grammar applies, including unions such as `:integer | string`.

```epsil
match 2.5 {
  :integer => 1
  :real => 2
}
// ➔ 2
```

`name: type` binds like a bare identifier, plus an implicit type guard,
conjoined with any explicit guard:

```epsil
match n {
  n: integer if n > 0 => "positive integer"
  _ => "other"
}
```

### Algebraic patterns

Because a pattern is parsed as an ordinary expression, matching on operator
structure comes for free — a pattern like `a + b` dispatches on the addition
operator and captures its operands, with the same commutative matching the
rule system already uses for sums and products:

```epsil
match z {
  a + b if a > 0 => a
  _ => 0
}
```

A chain of `+`, `*`, `and` or `or` is one pattern with one operand for each
term, because the subject is one sum, product or connective: `a + b + c`
matches a sum of three terms, and `a + b` does not match it. To match a sum
with any number of terms, bind the other terms with `...`:

```epsil
match x + y + z {
  a + b => [a, b]
  a + b + c => [a, b, c]
  _ => []
}
// ➔ [x, y, z]
```

```epsil
match x + y + z {
  a + ...rest => rest
}
// ➔ y + z
```

A difference is a sum with subtracted terms, so `a - b` matches `x - y`, and a
chain such as `a + b - c` is one pattern with three terms. A subtracted term
matches only a term with a minus sign or a negative coefficient: `a - b` does
not match `x + y`. The engine writes `x - (y - 1) / z` and `x + (1 - y) / z` in
the same way, so `a - b` matches both, with `(y - 1) / z` for `b`.

```epsil
match x + y - 2z {
  a - b => [a, b]
  a + b - c => [a, b, c]
  _ => []
}
// ➔ [x, y, 2z]
```

A call pattern names its operator as an expression does: a library spelling
is the library operator, so `sin(a)` matches `sin(1)` and `set(a, b)` matches
a set of two elements, and a function of the program with the same name
shadows the spelling.

```epsil
match sin(1) {
  sin(a) => a
  _ => 0
}
// ➔ 1
```

This is symbolic destructuring, evaluated by the engine's general pattern
matcher — it works when evaluating a `match` expression, but such patterns
are not supported by `compile()`; compiling a `match` with an operator
pattern fails closed, naming the offending pattern in the error. A typed
binding, by contrast, compiles when its type has a faithful test on the
JavaScript value model — the machine numbers, strings and booleans, literal
values, numeric ranges, unions of those, and the variants and sums a `type`
statement declares when they are tagged and not generic; a binding typed
`!error`, or with a collection, record, erased-sum or generic-sum type, keeps
failing closed.

### No match

If no case matches, `match` evaluates to an `Error` value tagged
`'match-no-case'` carrying the subject, rather than throwing or silently
producing `nothing` — errors are ordinary values in Epsil (see
[Evaluation](/epsil/evaluation/)):

```epsil
match 3 {
  0 => "zero"
}
```

Evaluating this expression yields `Error("match-no-case", 3)`.

### Exhaustiveness

When the subject's type is **closed** — a sum declared with `type light = red |
green | yellow` (see [Types](/epsil/types/)), or `boolean` — `epsil check` and
a program run both report a `match-not-exhaustive` warning if some value of
that type reaches no case, spelling each uncovered value as the pattern that
would match it:

```epsil
type light = red | green | yellow
function canGo(t: light) -> boolean {
  match t {
    green() => true
  }
}
// warning: The "match" on a "light" value has no case for red(), yellow()
```

A case covers a value only when it matches it unconditionally: a constructor
pattern whose operands are all bindings, `_` or `...` (`node(v, cs)`,
`node(v, ...)`), a typed binding (`g: green`, or `x: light` for the whole
sum), a wildcard or bare binding, or an or-alternative of those. A case with
an `if` guard, a literal operand (`jnum(0)`) or a pin (`= value`) is
conditional and counts for nothing, since the check does not reason about
conditions. The subject's type is read from its annotation — a parameter, a
typed `let`/`const`, or a typed `match` binding — and only a type the check
can enumerate from a declaration is ever reported: an unannotated subject, an
ordinary type like `integer`, or a union with a member that is not a variant
(`light | nothing`) stays silent. It is a warning, not an error: the program
still runs, and an uncovered subject evaluates to the `match-no-case` error
value above.

Silence is not a proof of totality. A `boolean` subject that stays symbolic
(an undecided comparison such as `x < 3` with `x` unknown) is neither `true`
nor `false`, and a declared name with no value (`let u: light` without an
initializer) is not one of its constructors; both reach no case even when
every alternative is covered. A final `_` case handles them.

### `if let` {#if-let}

When one case is what matters and everything else is the fallback, `if let`
spells the test as a conditional. The pattern is any `match` pattern; the
block runs with the pattern's bindings in scope when the subject matches, and
the `else` branch — optional, and chainable with `else if` — when it does not:

```epsil-live
let point = (2, 5)
if let (x, y) = point { x * y } else { 0 }
// ➔ 10
```

It is sugar over `match`: the statement above is
`match point { (x, y) => { x * y }; _ => { 0 } }`, and the two forms
lower to the same expression. Without an `else`, a subject that does not
match evaluates to `missing`, as a false `if` without an `else` does.

The form earns its keep with a typed binding, which is how a result that may
have failed is taken apart without a `match` block:

```epsil-live
function head(xs: list) {
  match xs {
    [h, ...] => h
  }
}
if let h: !error = head([]) { h } else { "empty" }
// ➔ "empty"
```

`head([])` has no matching case, so it evaluates to a `match-no-case` error
value; the typed binding `h: !error` refuses it and the `else` branch runs.
With `head([4, 5])`, `4` binds to `h`. The same test reads absence:
`if let v: !missing = First(xs) { … }` binds `v` only when the list has a
first element.

A function that fails on purpose returns
[`RuntimeError`](/epsil/evaluation/#errors-are-values):

```epsil-live
function reciprocal(x) {
  if x == 0 { RuntimeError("zero-has-no-reciprocal") } else { 1 / x }
}
if let r: !error = reciprocal(0) { r } else { "no reciprocal" }
// ➔ "no reciprocal"
```

`if let` chains with `else if` in either direction, and a plain `if` can
follow an `if let`:

```epsil-live
let v = [1]
if let [] = v { "empty" } else if let [x] = v { x } else { "many" }
// ➔ 1
```

A pattern that cannot fail — a bare name or `_` with no type — makes the
`else` branch dead code; that is what `let` is for, and it is reported as an
`if-let-irrefutable` warning. There is no guard slot: to test a condition on
the bound values, nest an `if` in the block. Bindings are scoped to the
block, as in a `match` case.

### `if`, `a if c else b`, or `match`? {#choosing-a-conditional}

All three produce a value, so the choice is about what you are branching *on*.

Branch on a **condition** — something that is true or false — with `if`. Use
the block form when a branch needs more than one statement, and the
[conditional expression](#the-conditional-expression-a-if-c-else-b) when both
branches are single expressions and the braces are just noise:

```epsil-live
let n = -3
"negative" if n < 0 else "zero" if n == 0 else "positive"
// ➔ "negative"
```

Branch on the **shape** of a value — how it is built, and what is inside it —
with `match`. It tests structure and binds the pieces in the same step, which
an `if` chain cannot do without taking the value apart by hand:

```epsil-live
let v = [1, 2]
match v {
  [] => "empty"
  [x] => "one item"
  [_, ...] => "several items"
}
// ➔ "several items"
```

When only one shape matters — a non-empty list, a value that is not an
error — [`if let`](#if-let) tests it as a conditional, and the `else` takes
everything else.

Two differences are worth remembering when the subject may be symbolic.
`match` is **structural**: a symbolic `x` is not `0`, even though it might turn
out to be zero, so it takes the wildcard case. And `match` is **total**: it
always selects a case (or returns a `match-no-case` error), where an `if` on an
undecidable condition can stay symbolic when used as a pure value ([see above](#undecided-condition)). When you
want the semantic question —
"is this actually zero?" — use `if`.

## Loops

There is one loop keyword form for each of the two common shapes. Both are
evaluated **for effect**, not for their value — a loop's value is `nothing`.
Value-producing iteration over a collection belongs to the library functions
`map`/`filter`/`reduce`, not to a loop statement.

`while cond { … }` repeats its body until the condition becomes false:

```epsil
while x > 0 { x }
```

A condition that is neither `true` nor `false` ends the loop with an
`incompatible-type` error, reported as a runtime error: in
`let i = 1; while i <= n { i = i + 1 }` with `n` free, `i <= n` has no
value, and the loop stops with `i` still `1`. The condition must be decided at
each turn, the first one included: the body does not run to give a name its
value, so initialize each variable that the condition reads.

`while let pattern = subject { … }` is the loop form of [`if let`](#if-let):
each turn matches the subject against the pattern and runs the body with the
pattern's bindings in scope, and the first turn on which the subject does not
match ends the loop. It consumes a list one element at a time:

```epsil-live
let xs = [1, 2, 3]
let s = 0
while let [h, ...t] = xs { s = s + h; xs = [t] }
s
// ➔ 6
```

The pattern is any `match` pattern, so a typed binding drains a function that
may fail: `while let h: !error = head(xs) { … }` runs while `head(xs)` is not
an error value. `break` and `continue` in the body apply to this loop. It is
sugar over `while` and `match`: the loop above is
`while true { match xs { [h, ...t] => { s = s + h; xs = [t] }; _ => { break } } }`,
and the two forms lower to the same expression. A pattern that cannot fail —
a bare name or `_` with no type — makes the loop end only on a `break`; that
is `while true` with a `let` in the body, and it is reported as a
`while-let-irrefutable` warning.

`for x in xs { … }` binds the loop variable to each element in turn:

```epsil
for x in xs { x }
```

The domain `xs` must be a collection: a list, a range, a string, a set. A
domain that cannot be one is an `incompatible-type` error, as for a
comprehension. With `let n = 5`, `for i in n { … }` is reported by the static
check ("expected `collection`, got `number`"): write `for i in 1..n`. A
domain whose type does not show it (a variable of type `any` that holds `5`)
ends the loop with the same error at run time, reported as a runtime error.

An empty collection runs the body zero times. If the interpreter cannot
compute the collection, the loop stops with `unresolved-loop-domain`.
For example, `for i in 1..n { print(i) }` needs a value for `n`. If a
lazy collection fails partway through a loop, the effects of earlier
iterations remain. A `break` before the failure ends the loop normally.

The loop variable is a binding of the loop. An assignment to it in the body
changes it for the rest of that iteration only: the next iteration binds it
to the next element. Such an assignment does not write a variable outside
the loop, so in a function body it is not the `scope` effect, and the name
after the loop is not the loop variable. Compiled code does not compile such
a loop; the interpreter runs it.

The domain is read once, before the first iteration, outside the loop: a
name in it is never the loop variable. With `let n = 3`, the loop
`for n in 1..n { … }` runs three times, because the `n` of `1..n` is the
variable around the loop. A clause of a comprehension follows the same rule
for its own variable: `[n for n in 1..n]` is `[1, 2, 3]`. The domain of a
later clause still reads the variables of the earlier clauses.

The loop variable may be a **tuple pattern**, using the same grammar as
[`let (a, b) = v`](/epsil/declarations/#destructuring-declarations) — bare
names, `_` to skip a position, nested `(…)` patterns:

```epsil
let s = 0
for (p, q) in [(1, 2), (3, 4)] { s = s + p * q }
s
// ➔ 14
```

Each element must be a tuple of the pattern's shape; one that is not stops
the loop with the `incompatible-type` error value as its result, the same one
the destructuring `let` produces.

`in` is contextual: only the loop-variable `in` introduces the iterator
clause. A second, later `in` in the collection expression is still the
ordinary membership operator, so `for x in a in b { … }` iterates over the
value of `a in b`:

```epsil
for x in a in b { x }
```

A `for` loop runs for its effects. To build a collection from an iteration,
write a **comprehension** — the same clause inside a list or dictionary literal (a set is `setFrom` of a
list comprehension),
optionally with an `if` guard:

```epsil
[x^2 for x in 1..10 if x % 2 == 1]
// ➔ [1, 9, 25, 49, 81]
```

See [Comprehensions](/epsil/syntax/#comprehensions).

### Parallel loops {#parallel-loops}

`parallel for x in xs { … }` runs the body once for each element. The passes
are independent and can run in any order. Compiled JavaScript can split
eligible loops among workers. The value is `nothing`.

```epsil-live
let L = [0, 0, 0]
parallel for k in 1..6 { L[k % 3 + 1] += k }
L
// ➔ [9, 5, 7]
```

Contributions to the same element from different passes add up.
Here each middle position receives one contribution from each of two passes.

```epsil-live
let xs = [0, 0, 0, 0]
parallel for i in 1..3 { xs[[i, i + 1]] += [1, 1] }
xs
// ➔ [1, 2, 2, 1]
```

Use positions, spans or masks for `+=` and `-=`. Each update must name
distinct destinations and supply a scalar or a matching shape. A predicate
or set would read the accumulator to decide which elements to change,
so the checker reports `parallel-accumulator-read`.

To make the result the same for any order of the passes, the body follows
these rules. `epsil check` reports each one with its own code:

- The body can declare and change its own locals. It can change a variable
  declared outside the loop only with
  [`+=`](/epsil/declarations/#compound-assignment): `s += e` or `L[i] += e`.
  Any other write, such as `L[c] = v` or `L = replaceAt(L, c, v)`, is
  `parallel-outer-write`.
- A variable that the body changes with `+=` is an **accumulator**. Each pass
  adds its contributions, and the value after the loop is the value before it
  plus all the contributions. With exact numbers the result does not depend
  on the order of the passes; with machine floating-point numbers, it can
  differ in rounding. A read of an accumulator in a pass gives an
  unspecified value. `epsil check` reports a read written by name in the
  body, also in a function literal written in the body (`L[c] += L[d]`,
  `if s > 3 { … }`), as `parallel-accumulator-read`. A read by another
  route, such as a function that the body calls or a function of the host,
  is not reported, and its value is unspecified too. The
  interpreter runs the passes in order, and such a read gives the value that
  the earlier passes gave (see the examples after this list). A loop with no accumulator, and a parallel
  comprehension, can call any function.
- The effects of the body can only be `random` (see
  [effect specifiers](#effect-specifiers)): a `print` in the body is
  `parallel-effect`. The effects are the ones that the engine infers, also
  for the functions that the body calls: a function that the program defines
  has the effects of its body, and a loop variable or a parameter whose type
  is a function type has the effects of that type. So
  `parallel for f in [() => print(1)] { f() }` is `parallel-effect`. A call
  of `parse` is `parallel-effect` too: its effects are `any`, because the
  parsed expression can read and write any variable. One case
  is not seen: a call, by its name, of a loop variable, a parameter or a
  variable whose type is not known is inferred `pure`, whatever function it
  holds. So `function run(fs) { parallel for f in fs { f() } }` is
  accepted. A method call on a parameter whose type is not known, such as
  `c.matches(ink, 0.02)` in `c => …`, is inferred `pure` too. Annotate the
  parameter with the effects that it admits
  (`function run(fs: list<() any -> any>) { … }`) to have the loop refused.
  A call of a function that an expression gives in the body (`fs[i]()`)
  has the effects `any`, so
  `function run(fs) { parallel for i in 1..2 { fs[i]() } }` is refused,
  also when the type of `fs` states the effects of its functions. Loop
  over the functions instead: with `fs: list<() pure -> number>`,
  `parallel for f in fs { f() }` is accepted.
  A top-level `function` statement is prepared before the loop, even when
  its definition is written after it, so its effects are checked too. A
  top-level `let` or `const` whose value is a function literal has the
  effects of that literal, when no other statement of the program assigns
  the name or declares it again, also in an inner block: with
  `let f = () => print(1)`, `parallel for i in 1..2 { f() }` is
  `parallel-effect`. A call of any other top-level variable is not seen
  before the program runs: with `let f` then `f = () => print(1)`, it is
  inferred `pure`, as above.
- No `break`, `continue` or `return` leaves the loop (`parallel-exit`). An
  inner loop of the body can use `break` and `continue`.

The domain `xs` is read to its end before the first pass, and it is not a
part of the passes: it can read an accumulator, and a `+=` in it does not make
its target an accumulator. A domain that is computed as it is read, such as
`map((x) => s, 1..3)`, gives the values of before the loop.

A read of an accumulator written by name is reported by `epsil check`:

```epsil
let s = 0
parallel for k in 1..3 { if s < 2 { s += k } }   // parallel-accumulator-read
```

A read through a function is not reported, and its value is unspecified.
Today the interpreter gives 11 for `s` here (the
passes add 1, 3 and 7), but this value is not guaranteed:

```epsil
let s = 0
function total() { s }
parallel for k in 1..3 { s += total() + k }   // not reported
s                                             // unspecified (11 today)
```

To use values that the passes need, compute them before the loop:

```epsil-live
let s = 0
let T = [k^2 for k in 1..3]
parallel for k in 1..3 { s += T[k] }
s
// ➔ 14
```

Inside `WithRandomSeed`, each pass draws from its own random frame, derived
from the seed, the position of the pass in the domain, and one draw of the
enclosing frame. So the values of a pass do not depend on the other passes:
the third element is the same in these two lists.

```epsil
WithRandomSeed(7, [random() parallel for k in 1..3])
WithRandomSeed(7, [random() parallel for k in 1..5])
```

This applies to the direct draws of a pass, a `random()` that the pass
evaluates. The draws of a lazy view inside a pass, such as
`sum([random() for j in 1..2])`, are not specified, because the caches of a
view are shared by the passes; to get the draws of each pass, build the list
directly, as `[random(), random()]` or with a loop that appends.

The **parallel comprehension** puts `parallel` before the first `for` of a
comprehension. It is the list of the comprehension, in the order of the
domain, and its passes follow the same rules; its body changes no variable
declared outside it, also with `+=` (`parallel-comprehension-write`):

```epsil-live
[k^2 parallel for k in 1..4]
// ➔ [1, 4, 9, 16]
```

Only the first clause can be `parallel` (`parallel-clause-not-first`); the
other clauses run in order inside each pass. Unlike a plain comprehension,
which is a lazy collection, a parallel comprehension is evaluated at once.

`parallel` is a contextual keyword: it is read as a keyword only before `for`,
and it stays an identifier everywhere else. The statement lowers to
`["ParallelLoop", body, ["Element", "x", "xs"]]`, and the comprehension to
`["ParallelComprehension", body, …clauses]`.

**Compiled loops.** The interpreter runs the passes of a `parallel for`
and of a parallel comprehension in order, on one thread. JavaScript's
`run()`, GLSL and `interval-js` run supported loops in order too.
JavaScript's `runAsync()` sends a loop to the engine's worker pool when
its passes only add to numbers
(`s += e`) and to the elements of a list declared outside the loop
(`L[i] += e`), with no other read of them: each worker runs a range of the
passes, and the partial sums are added in order. JavaScript also compiles a
parallel comprehension with one unguarded clause and a pure real scalar
body. `run()` evaluates it in order. When eligible for the worker pool,
`runAsync()` returns the slices of results in domain order.

```epsil-live
function count(H: list<integer>, n: integer) -> list<integer> {
  let L = H
  parallel for k in 1..n { L[k % 3 + 1] += 1 }
  L
}
count([0, 0, 0], 9)
// ➔ [3, 3, 3]
```

See the
[compile guide](/compute-engine/guides/compiling/#parallel-loops-runasync).

## Pipelines

See [Pipelines](/epsil/pipelines/) for a tour of function stages, bracket
selectors and symbolic replacement rules.

`x |> f` gives the value `x` to the function `f`: `2 |> sqrt` is `sqrt(2)`.
For a single call that is a wash — `sqrt(2)` says it better than
`2 |> sqrt`. What the pipe buys you is **reading order** once several
transformations are applied one after another.

Here is the same computation — keep the passing scores, curve them, take the
average — written three ways.

Nested calls:

```epsil-live
let scores = [88, 42, 95, 61, 73]
mean(map(s => s + 5, filter(scores, s => s >= 60)))
// ➔ 337/4
```

Named intermediates:

```epsil-live
let scores = [88, 42, 95, 61, 73]
let passing = filter(scores, s => s >= 60)
let curved = map(s => s + 5, passing)
mean(curved)
// ➔ 337/4
```

A pipeline:

```epsil-live
[88, 42, 95, 61, 73] |> s => s >= 60 |> s => s + 5 |> mean
// ➔ 337/4
```

Each stage is a function, and its type says how the pipe uses it: a function
of one score that returns a boolean **filters** the list, a function of one
score that returns a number **maps** it, and `mean` takes the whole list.

All three compute the same value. They differ in what the reader has to do.
The nested form is written **inside-out**: to follow it you find `scores` in
the middle and unwind outward, discovering only at the end that the last step
is an average. The pipeline is written in the order the steps happen, and the
subject comes first. The `let` version reads in that order too, at the price of
naming two values that exist only to be handed to the next line.

### The placeholder `_` {#pipe-placeholder}

A stage that needs only the piped value is named bare:

```epsil-live
16 |> sqrt |> N
// ➔ 4
```

A stage that takes **more than one** argument is written as a call, with `_`
marking the slot the piped value fills. It does not have to be the first
argument:

```epsil-live
[3, 1, 2] |> sort |> take(_, 2)
// ➔ [1, 2]
```

The `_` may be left out entirely: a call that is missing required arguments
receives the piped value in the last slot that its type fits, with each
written argument in a slot that fits it — first for a collection piped into
`take(3)`, second for one piped into the callback-first `map(f)`. When two
slots fit, the piped value takes the last one: `3 |> fill(2)` is
`fill(2, 3)`, three copies of `2`. These are the same pipeline:

```epsil
[1, 2, 3] |> map(n => n^2, _)      // [1, 4, 9]
[1, 2, 3] |> map(n => n^2)         // [1, 4, 9] — implicit argument
```

The implicit argument only fills a hole. A call that is already complete is
never rewritten: `xs |> f(y)` applies the *value* of `f(y)` to `xs`, exactly
as if the pipe were not there.

When you pipe a formula into an operator with a variable, mark the
formula's position with `_`. For example, `solve(x)` already has an
argument in the function position. Write `solve(_, x)` to use `x` as
the unknown in the piped equation. The same applies to `D`, `factor`,
`series` and the polynomial functions. Without the slot, `epsil check` warns
([`pipe-into-variable`](/epsil/errors/#pipe-into-variable)).

```epsil
(x^2 == 4 |> solve(_, x), x^3 |> D(_, x))
// ➔ ([2, -2], 3x^2)
```

A stage that is a **function** of one element of the piped list is applied to
each element, so the pipeline above can shed its `map` entirely —
`[1, 2, 3] |> n => n^2` and `[1, 2, 3] |> _^2` also produce `[1, 4, 9]` — and
a function that returns a boolean filters: `[1, 2, 3] |> n => n > 1` is
`[2, 3]`. A function that takes the list as one value (`sum`, `sort`,
`l => length(l)`) is called with it. The call stages `map(f)`, `filter(f)` and
`f(_)` say explicitly which one is meant. See
[the pipe operator](/epsil/operators/#pipe) for the exact rules.

### Choosing between a pipeline and a nested call

Reach for a pipeline when:

- there are **three or more** steps, and
- each step consumes the whole result of the one before it, and
- the intermediate values have no name worth inventing.

Prefer a nested call when the expression is **mathematical** rather than a
sequence of stages. `sqrt(1 + x^2)` is how the formula is written on paper;
`1 + x^2 |> Sqrt` is the same value spelled worse. One or two calls rarely
benefit either way — `mean(xs)` needs no pipe.

When several functions need the same input, put them together in a
tuple or name their results in a dictionary. With `xs = [-2, 3, 1]`,
`xs[_ > 0] |> (min, mean, max)` gives `(1, 2, 3)`. Each function receives
the whole list of positive numbers. Compiled JavaScript can compute
all three results in one pass. For named results,
`xs |> {count: length, total: sum}` gives `{count: 3, total: 2}`.

Use `let` when the intermediate value deserves a name, when you need it
in a later statement, or when you want to inspect it while you develop.

### Precedence

`|>` sits at the loosest tier of all the computing operators, so a stage may be
an arbitrary arithmetic or boolean expression without parentheses, and a
pipeline is the whole right-hand side of an assignment:

```epsil
a + b |> f        // (a + b) |> f
a or b |> f       // (a or b) |> f
let x = a |> f    // let x = (a |> f)
```

It is left-associative, so `a |> f |> g` is `g(f(a))`, which is what reading it
left to right suggests. `~>` is an alias for `|>`; the two are the same
operator, and a program written back out uses `|>`. See
[Operators](/epsil/operators/#pipe) for the table entry.

## Blocks

Braces delimit the bodies of functions, branches and loops. After the
arrow of a function literal or a `match` case, `{` always starts a block.
For example, `() => {}` returns `nothing` and `() => ({})` returns an empty
dictionary. Elsewhere in an expression, braces start a dictionary.

Each block pushes its own lexical scope. A block's value is its last
expression; an empty block's value is `nothing`. An error stops the block.
A whole program uses `Program` instead: it stays in its caller's scope,
prepares types/protocols and functions first, and continues with the next
top-level statement after an ordinary error:

```epsil
if a { }
```

Statements inside a block are separated the same way as top-level
statements — a linebreak or a `;`:

```epsil
if a { 1; 2; 3 }
```

Blocks nest freely:

```epsil
if a { if b { 1 } }
```

### `do { … }` block expressions {#do-block-expressions}

To use a statement block **in expression position** — where a bare `{ … }`
would be the collection grammar — prefix it with `do`. `do { … }` opens a
statement block usable anywhere an expression can appear: a function literal body, an
assignment right-hand side, a function argument. Its value is its last
statement, and it pushes its own lexical scope, exactly like a keyword-led
block:

```epsil
let y = do { let t = 3; t + 1 }
```

After an arrow, omit the optional `do`:

```epsil
counter => { counter = counter + 1; counter }
```

A `for` or `while` loop is a statement. To use one where an expression is
expected, for example as the argument of a call, put it in a `do` block:

```epsil
let s = 0
let (us, _) = timing(do { for k in 1..3 { s = s + k } })
s      // ➔ 6
```

Without the `do` block, the loop is a `loop-in-expression` diagnostic.

A `do` **not** followed by `{` is an `opening-bracket-expected` diagnostic.

## `break` and `continue`

`break` leaves the innermost enclosing loop; `continue` skips to its next
iteration.

```epsil
for x in [1, 2, 3, 4] {
  if x > 3 { break }
  if x == 2 { continue }
  f(x)
}
```

They are valid anywhere inside a loop body — directly, or nested in an `if`, a
`match` case, or a `do` block:

```epsil
for x in xs {
  match x {
    0 => continue
    _ => f(x)
  }
}
```

Outside a loop they are a `control-outside-loop` diagnostic, and so are their
call forms `Break()` and `Continue()`:

<!-- epsil-test: expect-diagnostics -->

```epsil
if x > 1 { break }
```

A program with this diagnostic does not run. In MathJSON, a `Break` or a
`Continue` that reaches the end of a function body or a statement of a
`Block` is the error `control-outside-loop`: it does not end a loop of the
caller, and the next statements of the block run.

The loop context **resets at every function and function literal boundary**. A `break`
written inside a function or function literal defined in a loop body does not target
that loop — it is outside a loop, and diagnosed:

<!-- epsil-test: expect-diagnostics -->

```epsil
for x in xs {
  function h() { break }
}
```

This boundary is not a style rule; it follows from how the engine propagates a
break out of a block (see
[Loops and control transfer](/epsil/implementation/#loops-and-control-transfer)).

Only the value-less forms are surface syntax. A break that makes the loop
evaluate to a value has no Epsil spelling yet; it is bundled with the ruling on
a general `return`. Serialized back, `break` and `continue` appear in their
call form (`Break()`, `Continue()`), like the loop they belong to.

## `return`

Epsil has no `return`: an `if` is a value, and a function gives the value of
its last expression. `return x` is the diagnostic
[`other-language-syntax`](/epsil/errors/#other-language-syntax). When the
`return` ends the body of a function, the fixit removes it. An early `return`
in a nested block has no local rewrite: restructure with `if … else`, whose
branches are values.
