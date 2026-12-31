---
title: Epsil Protocols
sidebar_label: Protocols
slug: /epsil/protocols/
description: "Protocols in Epsil: declaring a set of operations, conforming types to it, protocol extension, dynamic dispatch on the receiver, properties, and conditional conformance."
hide_title: true
date: Last Modified
---
# Protocols

A **protocol** names a set of operations. A type **conforms** to a protocol
by providing an implementation of each of them, and a call to a protocol
function then runs the implementation for the value it is given — `compare`
means one thing for strings and another for numbers, and each call picks the
right one at run time.

Protocols are how code gets written once against "anything that supports
these operations": a `smallest` that works for every comparable type, a
formatter that works for everything hashable. The alternative — a
multi-clause function with one clause per type — requires editing the
function each time a type is added. With a protocol, adding a type means
declaring its conformance, and every existing call site picks it up.

An operator such as `+` is not a protocol function: it is the library
operator for every value. A type of your own gets its arithmetic from
functions with ordinary names, or from the functions of a protocol (see
[Operators and types of your own](/epsil/operators/#overloading)).

## Declaring a protocol

A `protocol` declaration lists function and property requirements —
signatures only, no bodies:

```epsil
protocol Comparable {
  function compare(self: Self, other: Self) -> "<" | "=" | ">"
}
```

Inside a protocol, the type `Self` stands for whichever type conforms. The
**first parameter of every protocol function must be `Self`** — it is the
value the call dispatches on. Writing the first parameter without a type
means the same thing (`function compare(self, other: Self)`); explicitly
typing it as anything else is the `protocol-self-required` error.

A protocol belongs to the scope its program runs in, like a
[named type](/epsil/types/): it is visible in the whole program and in the
later programs of that scope and of the scopes nested in it, and declaring
one inside a block or a function body is `protocol-scope-invalid`. A name is
declared once per scope: a second `protocol` statement for the name in the
same scope, in the same program or in a later one, is
`protocol-redefinition`. A program that runs in a nested scope may declare
the name again; that protocol is a new one, which shadows the outer one in
that scope, and a protocol that extends the outer one keeps it.

A [module](/epsil/modules/) exports a protocol with
`export protocol Shape {…}`, and its functions one by one
(`export Shape, area`). A program that
imports `Shape` conforms its own types to it, and the conformances that the
module declares come with their types. A program cannot conform an imported
type to an imported protocol (`protocol-conformance-not-owned`): only the
module that declares one of them can.

A protocol may also be empty. Such a **marker protocol** documents a
semantic promise rather than an operation set, and a bare conformance
declaration completes it:

```epsil
protocol Copyable {}
type string is Copyable
```

### Default values

A parameter of a protocol function after the required ones can have a
[default value](/epsil/control-flow/#default-values). The protocol owns the default: a call
that leaves the argument out receives it, and every implementation takes
the full parameter list.

```epsil-live
protocol Figure {
  function stroke(self: Self, color: string, width: real = 1) -> Self
}
type Pen = tuple<color: string, width: real>
type Pen is Figure {
  function stroke(self: Pen, color: string, width: real) -> Pen { Pen(color, width) }
}
let p = Pen("black", 3)
(p.stroke("red").width, p.stroke("red", 4).width, Figure.stroke(p, "blue").width)
// ➔ (1, 4, 1)
```

An implementation that leaves out `width`, or gives it another default, is
the `protocol-signature-mismatch` error; it may repeat the default
`width: real = 1`. A default is a constant, as for any function: a number, a
string, a boolean, `[]`, `{}`, or a constant symbol: a library constant
(`pi`), a constant of the host, or a `const` declared above the `protocol`
statement, in the same program or an earlier one. A parameter
without a default cannot be optional, and a parameter whose type mentions
`Self` cannot have a default: the default is checked when the protocol is
declared, before `Self` is known. Both are `invalid-protocol-declaration`.

A named argument can skip a parameter with a default, and the parameter
receives its default:

```epsil-live
protocol Figure {
  function stroke(self: Self, color: string, width: real = 1, dash: real = 0) -> Self
}
type Pen = tuple<color: string, width: real, dash: real>
type Pen is Figure {
  function stroke(self: Pen, color: string, width: real, dash: real) -> Pen { Pen(color, width, dash) }
}
let p = Pen("black", 3, 0)
(p.stroke("red", dash: 2).width, stroke(p, "red", dash: 2).dash)
// ➔ (1, 2)
```

## Conforming a type

The `is` keyword declares that a type conforms, and a braced block after it
supplies the implementations:

```epsil-live
protocol Comparable {
  function compare(self: Self, other: Self) -> "<" | "=" | ">"
}

type string is Comparable {
  function compare(self: string, other: string) -> "<" | "=" | ">" {
    if (self < other) { "<" } else if (self > other) { ">" } else { "=" }
  }
}

compare("crimson", "cyan")
// ➔ "<"
```

In an implementation, `Self` and the conforming type's own name are
synonyms — `compare(self: Self, …)` and `compare(self: string, …)` declare
the same thing.

The conforming type must be a **named, concrete type**: a built-in
(`string`, `integer`, `list<integer>`) or a [declared nominal
type](/epsil/types/#nominal-type). A union, an anonymous tuple or
record shape, or a `type alias` name cannot conform
(`protocol-conformance-target-invalid`) — wrap the shape in a nominal type
first. A sum type is the one exception, and it is a spelling, not a new
kind of conformer: see [Conforming a sum type](#conforming-a-sum-type). A
new nominal type can declare its conformance in the same statement:

```epsil-live
protocol Area { function area(self: Self) -> number }

type Circle = tuple<radius: number> is Area {
  function area(self: Circle) -> number { pi * self.radius^2 }
}

area(Circle(1)) == pi
// ➔ true
```

Conformance may also be declared **ahead of** its implementation — declare
in one statement, implement in a later one (in a later program only when the
type or the protocol is declared at the root: a program declares a
conformance only for a type or a protocol that it declares, or that is
declared at the root, and otherwise the conformance is
`protocol-conformance-not-owned`). Until
the implementation arrives the conformance is *pending*: each program run
that leaves it pending ends with a `protocol-implementation-pending`
warning, and dispatching through it produces the ordinary
`protocol-implementation-missing` error value.

A program in a nested scope can give a type and a protocol declared at the
root an implementation of its own, through a protocol that it declares and
that extends the root protocol: with `protocol Size` and
`type integer is Size { function size(self) -> integer { 1 } }` at the root,
a program in a scope pushed by the host that runs
`protocol BigSize extends Size {}` and
`type integer is BigSize { function size(self) -> integer { 5 } }` makes
`size(3)` give `5` in that scope and the scopes nested in it. The
implementation belongs to `BigSize`: the root's conformance is unchanged,
and `size(3)` is `1` again after the host pops the scope.

An implementation block is checked as it lands: a member the protocol does
not declare is `protocol-member-unknown` (with a "did you mean"), a missing
one is `protocol-implementation-missing`, and a signature that does not
match the requirement — after substituting the conforming type for `Self` —
is `protocol-signature-mismatch`. Parameter types may be *wider* than the
requirement and the result *narrower*; parameter names are not significant
for matching. Implementing the same protocol twice for one type in a single
program is `protocol-implementation-duplicate`; a later program that may
declare the conformance replaces the implementation.

### Conforming a sum type {#conforming-a-sum-type}

A sum type (`type light = red | green | yellow`) is a name for the union of
its variants, and a union cannot conform. Write the conformance for the sum
anyway: it declares the conformance once **for each variant**, with the
same implementation block, and `Self` is that variant in each of them. It
is the same as writing the block once per variant:

```epsil-live
protocol Area { function area(self: Self) -> number }

type shape = circle(r: number) | square(s: number)

type shape is Area {
  function area(self: Self) -> number {
    match self {
      circle(r) => pi * r^2
      square(s) => s^2
    }
  }
}

(area(circle(2)), area(square(3)))
// ➔ (4pi, 9)
```

Because the conformance is per variant, dispatch is unchanged: a value of
any variant finds the implementation, and each variant may still be given
its own block instead.

Three rules follow from that:

- If a variant already has its own implementation of the protocol, the sum
  block is a second implementation of that variant:
  `protocol-implementation-duplicate`, naming the variant. Nothing is
  registered — the sum spelling is all or nothing.
- A sum declared again in a nested scope (`type shape = … | triangle`) is a
  new type with new variants, and the conformance of the outer `shape` does
  not apply to them: declare the conformance for the new sum.
- A generic sum (`type tree<T> = leaf | node(value: T, kids: list<tree<T>>)`)
  cannot be written this way: each variant is declared with only the type
  parameters its own payload uses, so there is no one spelling that fits
  every variant. Write the conformance for each variant.

## Extending a protocol

A protocol can **extend** other protocols: it has every requirement of its
parents plus its own, and a type that conforms to it conforms to each of
its ancestors too. Write the parents after `extends`, separated by commas
(`protocol FloorRing extends LinearOrder, Ring {}`). One implementation
block supplies the members of the whole hierarchy:

```epsil-live
protocol PartialOrder {
  function compare(self: Self, other: Self) -> integer
}
protocol FloorOrder extends PartialOrder {
  function floor(self: Self) -> integer
}

type Money = tuple<cents: integer> is FloorOrder {
  function compare(self: Money, other: Money) -> integer { self.cents - other.cents }
  function floor(self: Money) -> integer { self.cents }
}

compare(Money(250), Money(100))
// ➔ 150
```

`Money` now conforms to `FloorOrder` and to `PartialOrder`: a function
written for `where T is PartialOrder` accepts a `Money`, and `compare`
dispatches to the implementation above.

The rules:

- **Parents first.** A parent must be declared before the protocol that
  extends it; an unknown parent is `protocol-unknown`, and a protocol cannot
  extend itself (`protocol-unknown`, or `protocol-extends-cycle` in a nested
  scope where the name is an outer protocol). A parent
  may be listed even when another parent already extends it (a diamond is
  allowed).
- **One block for the hierarchy.** The block of `type T is FloorOrder { … }`
  implements the members of `FloorOrder` and of every ancestor. A member
  that an ancestor requires and the block leaves out is
  `protocol-implementation-missing`, and nothing is registered: "the
  `PartialOrder` protocol, which `FloorOrder` extends, expects a definition
  of `compare`". An ancestor that `T` already conforms to — declared
  earlier, or inherited from a supertype — needs no members in the block. A
  member that an ancestor implemented in an earlier block of the same
  program is `protocol-implementation-duplicate`; put each member in one
  block.
- **A member name is declared by one protocol of a hierarchy.** A protocol
  cannot declare a member that one of its ancestors declares
  (`protocol-member-inherited`), and it cannot extend two parents that both
  reach a member of the same name (`protocol-extends-member-conflict`).
  Two protocols that are not related may still share a member name, as
  before.
- **A protocol keeps its parents.** A protocol is declared once per scope,
  so its parents and members do not change. A protocol of the same name
  declared in a nested scope is a new protocol, with the parents its own
  statement lists.
- **A qualified name names the protocol that declares the member.**
  `PartialOrder.compare` and `x.(PartialOrder.compare)(y)` reach `compare`;
  `FloorOrder.compare` is `protocol-member-unknown`, with the hint "write
  `PartialOrder.compare`".

## Calling a protocol function

A protocol function is called like any function. The implementation is
chosen by the **runtime type of the first argument**, and the most specific
conformance wins:

```epsil-live
protocol Describable { function describe(self: Self) -> string }
type number is Describable { function describe(self) -> string { "a number" } }
type integer is Describable { function describe(self) -> string { "an integer" } }

(describe(3), describe(2.5))
// ➔ ("an integer", "a number")
```

Subtypes inherit conformance: with only the `number` implementation
declared, `describe(3)` still answers `"a number"` — an `integer` *is* a
`number`, and the `number` implementation witnesses it. Declaring the
`integer` implementation as well, as above, is not a conflict: it is a more
specific implementation, and values that are integers get it. (Two
conformances whose types overlap without one containing the other are
rejected — `protocol-conformance-overlap` — because a value in the
intersection would have no best implementation. Values that hold no element
other than empty lists do not count: `list<string>` and `list<integer>` share
only `[]`, `list<list<string>>` and `list<list<integer>>` share only values
such as `[[]]`, so both conformances of each pair are accepted, and a call on
such a value is `protocol-call-ambiguous`.)

Calling a protocol function on a value with **no** applicable
implementation produces the `protocol-implementation-missing` error value;
a call whose receiver's type cannot be decided yet simply stays symbolic
until it can.

The other arguments are checked against the types that the protocol
declares for them. An argument whose type is known is checked where the call
is written. An argument with no type, such as a parameter with no type of
the function that makes the call, is checked when the call is evaluated:

```epsil-live
protocol Movable { function shift(self: Self, offset: tuple<real, real>) -> Self }
type Marker = tuple<x: real, y: real> is Movable {
  function shift(self: Marker, offset: tuple<real, real>) -> Marker {
    Marker(self.x + offset[1], self.y + offset[2])
  }
}
function place(m: Marker, p) { m.shift(p) }

place(Marker(1, 1), (2, 3))
// ➔ Marker(3, 4)
```

`place(Marker(1, 1), "up")` is an `incompatible-type` error value.

In full, a call of a protocol member resolves as follows (the shadowing and
ambiguity cases are described in the next two sections):

```mermaid
flowchart TD
  call["f(v) or v.f()"] --> shadow{"f(v), and a definition of f<br/>is lexically visible?"}
  shadow -- yes --> own["calls your f<br/>(v.f() still reaches the protocol)"]
  shadow -- no --> many{"more than one protocol of v's type<br/>declares f?"}
  many -- yes --> amb["protocol-call-ambiguous: qualify,<br/>Shape.f(v) or v.(Shape.f)()"]
  many -- no --> known{"runtime type of v<br/>decided yet?"}
  known -- no --> sym["the call stays symbolic"]
  known -- yes --> impl{"a conformance applies<br/>(v's type, or a supertype of it)?"}
  impl -- yes --> best["the most specific conformance wins"]
  impl -- no --> missing["protocol-implementation-missing<br/>error value"]
```

### When the bare name is taken, qualify

A protocol function member can have the name of the lowercase spelling of
a library function. After the `protocol` statement, a bare `floor(m)` calls
the protocol member when an implementation applies to `m`, and the library
function otherwise. When the type of the first argument does not settle it
(an untyped parameter), the call is decided when it runs. The capitalized
name `Floor(x)` always calls the library function.

```epsil-live
protocol Rounded { function floor(self: Self) -> integer }
type Money = tuple<cents: integer>
type Money is Rounded { function floor(self: Money) -> integer { self.cents } }

(floor(Money(3)), floor(2.5), Floor(2.5))
// ➔ (3, 2, 2)
```

The same rule places a value piped into such a call. With a member
`take(self: Self, n: integer)`, a value of a conforming type is the
receiver of the member (`s |> take(2)` is `s.take(2)`), and a value of
another type goes where the library function takes it:
`[1, 2, 3] |> take(2)` is `[1, 2]`, as without the protocol. A piped
parameter with no declared type is placed by the value it receives: in
`function f(s) { s |> map(k => k) }`, the call `f(Stack(1, []))` calls the
member `map` of `Stack`, and `f([1, 2])` calls the library function.
Another piped expression whose type is not known, such as `s[1]` or
`g(s)`, is placed by its value: in
`function f(s) { s[1] |> map(k => k) }`, the call `f([Stack(1, [])])` calls
the member, and `f([[1, 2]])` calls the library function.

A call that names its arguments takes the names of the function that it
calls. With the member `take(self: Self, n: integer)`,
`take([1, 2, 3], count: 2)` is `[1, 2]`, as without the protocol, and
`take([1, 2, 3], n: 2)` is an `argument-name-unknown` error. A first
argument of a conforming type takes the names of the member:
`take(s, n: 2)`. When the type of the first argument is not known (an
untyped parameter), or when a value of that type can conform (`list`, when
`list<integer>` conforms), the call takes the names of the member, because
the argument can conform when the call runs, and else the names of the
library function: in `function f(s) { take(s, count: 2) }`, `f([1, 2, 3])`
is `[1, 2]`. Such a call reaches the library function also when the
argument conforms when the call runs. The capitalized name
`Take(s, count: 2)` always calls the library function.

Two situations take the bare name away. A definition of your own of the
same name (a `function`, a `let`, a parameter) that is lexically visible
**shadows** protocol members — your `size` wins over any protocol's, and
your `function floor` wins over `Rounded.floor`. And two protocols can both
declare a member that applies to the same receiver, making the bare call
ambiguous. Both have the same escape hatch: qualify the member with the
protocol's name (`Rounded.floor(m)`).

```epsil
compare("a", "b")
// -> protocol-call-ambiguous: `compare` applies to a value of type
//    `string` through `Comparable(string)` and `Comparator(string)`.
//    Write `Comparable.compare("a", "b")` or `Comparator.compare("a", "b")`
//    to name the one you meant.

Comparable.compare("a", "b")   // ➔ "<" — just Comparable's
Comparator.compare("a", "b")   // ➔ -1  — just Comparator's
```

A misspelled protocol name is reported only when some protocol declares the
member: with only `Comparator` declared, `Comparble.compare("a", "b")` is
`protocol-unknown`. When no protocol declares the member, the name is an
ordinary free symbol, and the call stays unevaluated, as `x.compare("a", "b")`
does: `Comparble.compare("a", "b")` is then
`Apply(Field(Comparble, "compare"), "a", "b")`, with no diagnostic.

The qualified name is also a first-class **value** — pass it wherever a
function is expected:

```epsil-live
protocol Negatable { function negated(self: Self) -> Self }
type number is Negatable { function negated(self) -> number { -self } }

[1, 2, 3] |> map(Negatable.negated)
// ➔ [-1, -2, -3]
```

[Named arguments](/epsil/syntax/#named-arguments) work with protocol
functions in both spellings, and the call dispatches on the argument bound
to the declared first parameter wherever it is written:
`tag(prefix: "n", self: 5)` and `Tagged.tag(prefix: "n", self: 5)` both
dispatch on `5`.

A qualified name chooses among the implementations that the scope of the
call sees, as the unqualified name does: in the scope of the example above,
`Size.size(3)` is `5`, and so is `f(3)` after `let f = Size.size`.

### The dot form: `c.area()` {#dot-call}

A protocol function can also be called **with the dot**, the value first:
`c.area()` is exactly `area(c)`, and `c.scale(2)` is `scale(c, 2)`. The
value before the dot becomes the first argument, which is the argument the
call dispatches on. Because any expression can be the receiver, calls
chain from left to right:

```epsil-live
protocol Shape {
  function area(self: Self) -> number
  function scale(self: Self, k: number) -> Self
}
type Circle = tuple<r: number> is Shape {
  function area(self: Circle) -> number { pi * self.r^2 }
  function scale(self: Circle, k: number) -> Circle { Circle(self.r * k) }
}

let c = Circle(1)
(c.area(), c.scale(2).area(), c.scale(k: 2))
// ➔ (pi, 4pi, Circle(2))
```

The parentheses are what make the dot a call. Without them, `c.area` is a
field or [property](#properties) read, and on a `function` member it is
the `protocol-function-not-a-field` error; `c.area` is never a function
value that remembers `c`. And the dot reaches **members** only: a field, a
property, or a protocol function. A library function or a plain function is
not a member of anything, so `xs.Sort()` is the error
`dot-call-not-a-protocol-function`; write `sort(xs)`, or chain such calls
with the [pipe](/epsil/operators/#pipe), `xs |> sort |> reverse`.

The pipe reaches a protocol function too. A value piped into a call of a
member of its type is the receiver, as it is before the dot: with the
definitions above, `c |> scale(2)` is `c.scale(2)`, and
`c |> scale(2) |> area` is `4pi`.

Two details follow from the rest of the language. A field the receiver's
type declares wins over a protocol function of the same name, so on a
record or object whose field `f` holds a function, `v.f(2)` still calls the
stored function. And a bare number literal never takes a dot (`5.name()`
reads as `5.` followed by `name()`, the same rule that makes `2.x` a
multiplication): write the number in parentheses, `(5).name()`.

A `color` has built-in members: the fields `r`, `g`, `b`, `l`, `c`, `h`,
`alpha` and `hex`, and the functions `matches` and `update`
([the fields of a color](/epsil/reference/colors/#the-fields-of-a-color)).
A built-in member wins over a protocol member of the same name that a
program declares on `color`, as a field does. So a program can declare a
protocol function `update` for its own types, and `c.update({l: 0.8})` on a
color is still the built-in one. When the value before the dot has no
declared type (`v => v.update({alpha: 0.5})`), the call is decided when the
function is called: the built-in member for a color, the protocol function
for a value of another type. The type of such a call is `unknown`, and the
count of its arguments is checked when it is called.

When two protocols the type conforms to declare the same member, the bare
call and the dot form are both `protocol-call-ambiguous`; the qualified
dot form names the protocol: `c.(Shape.area)()`. And because the dot names
a member, it reaches the protocol even when a definition of your own has
taken the bare name (see [above](#when-the-bare-name-is-taken-qualify)):
with your own `area` in scope, `area(c)` calls yours and `c.area()` still
calls the protocol's.

## Properties

A protocol can require **properties**, read with ordinary field syntax.
`readonly` requires a getter; `readwrite` a getter and a setter:

```epsil-live
protocol Signed { readonly sign: string }

type number is Signed {
  get sign(self) -> string { if (self < 0) { "-" } else { "+" } }
}

let x = -12
x.sign
// ➔ "-"
```

A `get` implementation takes `self` and returns the property's type. A
`set` implementation takes `self` and the new value, stores it, and
**returns the receiver**:

```epsil-live
protocol Nameable { readwrite name: string }

type Person = object{first: string, last: string} is Nameable {
  get name(self) -> string { "{self.first} {self.last}" }
  set name(self, value: string) -> Person {
    self.first = value
    self
  }
}

let p = Person(first: "Ada", last: "Lovelace")
p.name = "Augusta"        // stores into p — every reference to it sees the change
p.name
// ➔ "Augusta Lovelace"
```

### The mutability gate

`Person` above is an **object** type, and that is required rather than
incidental: a writable property is meaningful only on a mutable object,
so a protocol that can modify state — one with at least one `readwrite`
property, or a function member whose declared effects include `state` —
can be conformed to only by object types. A protocol with only
`readonly` properties and no declared `state` can be conformed to by any
type, as `Signed` is by `number` above.

```epsil
protocol Identifiable { readwrite id: string }
type Badge = record{id: string} is Identifiable
// ➔ protocol-requires-object: the `Identifiable` protocol has settable
//   properties. `Badge` is a record, and records are immutable; declare
//   `Badge` as an object type to conform.
```

A **bare** requirement never gates — its effects are derived from
whatever conformers exist, so a record may conform to a bare-function
protocol with a pure implementation — and an explicit `pure` member never
gates either, since the empty effect set is not `state`.

Assigning to a property is a **store**, and the assignment evaluates to
the value assigned. The target does not have to be a variable: any
expression that evaluates to an object can be stored into, so
`xs[1].name = "Ada"` works when the list holds objects, and a `const`
binding is no obstacle either — the store writes the object, never the
binding. On a record, a tuple or any other immutable value it is
`immutable-value-assignment`, which names the two ways forward: build an
updated copy, or declare the type as `object{…}`. Providing a `set`
implementation for a `readonly` property is
`protocol-property-readonly-set`, and so is a write through the read-only
protocol view — the qualified `p.(Named.name) = v`, or the unqualified
`p.name = v` when `name` is a computed property. A `readonly` requirement
that a stored FIELD satisfies is a different matter: `readonly` constrains
that protocol's view of the field, not the object, so a holder of the object
can still write the field directly. That asymmetry is deliberate for now and
is under review (see the `readonly` entry in `ROADMAP.md`).

If two protocols declare a property with the same name, the qualified
form disambiguates, for reads and for writes alike:
`person.(Nameable.name)` and `person.(Nameable.name) = "Ada"`.

## Conditional conformance

A parameterized type can conform **only when its arguments do**. The head
names the type's variables, and the trailing `where` clause constrains
them:

```epsil-live
protocol Summable { function total(self: Self) -> number }
type integer is Summable { function total(self) -> number { self } }

type list<T> is Summable where T is Summable {
  function total(self: list<T>) -> number {
    reduce(self, (acc, x) => acc + total(x), 0)
  }
}

(total([1, 2, 3]), total([[1, 2], [3]]))
// ➔ (6, 6)
```

`list<integer>` conforms because `integer` does; `list<string>` does not,
unless `string` is made `Summable` too. The conformance is recursive for
free — `list<list<integer>>` conforms because `list<integer>` does, as the
second call shows.

A type you declare with type parameters conforms for every argument when
the conformance names the type without a `where` clause, in the declaration
(`type Bag<inout T> = … is Sized`) or after it (`type Bag is Sized` or
`type Bag<T> is Sized`, with the names of the declared parameters):

```epsil-live
protocol Sized { function size(self: Self) -> integer }

type Bag<inout T> = object{items: list<T>} is Sized {
  function size(self: Self) -> integer { length(self.items) }
}

(size(Bag(items: [1, 2])), size(Bag(items: ["a"])))
// ➔ (2, 1)
```

This is a conditional conformance whose clause has no requirement: each
parameter keeps the bound of the declaration. A built-in type such as
`list<T>` has no declared parameters, so its conformance names its variables
in a `where` clause (`type list<T> is Sized where T`).

In the body of a member, the type of a local or of a type test (`x is T`)
can name a clause variable or `Self`. Each call reads them at its receiver: for a `list<list<integer>>`,
`T` is `list<integer>` and `Self` is `list<list<integer>>`.

```epsil
protocol Describe { function describe(self: Self) -> string }
type integer is Describe { function describe(self) -> string { "integer" } }

type list<T> is Describe where T is Describe {
  function describe(self: list<T>) -> string {
    let first: T = self[1]
    describe(first)
  }
}

describe([[1, 2], [3]])
// ➔ "integer"
```

### No effect specifiers on a conditional member

A member of a **conditional** conformance may not carry an
[effect specifier](/epsil/control-flow/#effect-specifiers). Its effects are
inferred from its body instead:

```epsil
protocol Summable { function total(self: Self) -> number }

type list<T> is Summable where T: number {
  function total(self: Self) pure -> number { sum(self) }
}
```

That is refused when the conformance is declared, with
`protocol-conditional-member-effects`. Drop the `pure` and the same block
works — and `total([1, 2, 3])` answers `6`.

The restriction is specific to the conditional form. A conformance to a
ground type accepts specifiers on every member:

```epsil-live
protocol Summable { function total(self: Self) -> number }

type Box = object{n: integer} is Summable {
  function total(self: Self) pure -> number { self.n }
}

total(Box(n: 5))
// ➔ 5
```

The reason is that a conditional conformance's `Self` stands for a whole
family of types (`list<T>`, not one type), and a specifier has to be recorded
against a concrete receiver. The restriction is expected to lift; until then
the failure is reported at the declaration rather than at the call.

## Requiring conformance in a signature

A generic function can require its type variable to conform, with the `is`
slot of the [`where` clause](/epsil/types/#generic-functions):

```epsil-live
protocol Comparable {
  function compare(self: Self, other: Self) -> "<" | "=" | ">"
}
type string is Comparable {
  function compare(self, other: Self) -> "<" | "=" | ">" {
    if (self < other) { "<" } else if (self > other) { ">" } else { "=" }
  }
}

function smallest(a: T, b: T) -> T where T is Comparable {
  if (compare(a, b) == "<") { a } else { b }
}

smallest("pear", "fig")
// ➔ "fig"
```

Multiple protocols are an *and*, joined with `&`:
`where T is Comparable & Hashable`. A call whose solved type does not
conform, and has no subtype that conforms, is rejected —
`smallest(True, False)` above reports `protocol-constraint-unsatisfied`,
naming the protocol and the type.

A type that does not conform but has a subtype that does is accepted, and the
values decide when the call runs. The type of a `let` variable is
[widened](/epsil/declarations/), so `x` below is a `number`, and only
`integer` conforms:

```epsil-live
protocol Ordered { function compare(self: Self, other: Self) -> integer }
type integer is Ordered {
  function compare(self, other: integer) -> integer { self - other }
}
function smaller(a: T, b: T) -> T where T is Ordered {
  a if compare(a, b) < 0 else b
}

let x = 7
smaller(x, 3)
// ➔ 3
```

With `let x = 7.5`, the call `compare(a, b)` in the body finds no
implementation and reports `protocol-implementation-missing`. A function that
calls no member of the protocol does not report such a value.

A protocol name is **not a type**: `function sort(xs: list<Comparable>)`
is `protocol-in-type-position`, and the diagnostic shows the constrained
spelling to use instead.

## Diagnostics

The protocol diagnostics carry their explanation in the message itself —
each names the protocol, the type, and the way out. `epsil doc <code>` prints
a longer explanation of each code, with examples; the same text is in
[Errors](/epsil/errors/). The full set of codes, grouped by when they fire:

- **Declaring**: `protocol-member-keyword-missing`,
  `protocol-self-required`, `protocol-scope-invalid`,
  `protocol-name-expected` (no protocol name after `extends` or a comma),
  `protocol-unknown` (a parent that is not a declared protocol),
  `protocol-extends-cycle`,
  `protocol-member-inherited` (a member an ancestor already declares),
  `protocol-extends-member-conflict` (two protocols of one hierarchy declare
  the same member name),
  `protocol-redefinition` (a second declaration of the name in one scope).
- **Conforming**: `protocol-conformance-target-invalid`,
  `protocol-target-unknown`, `protocol-conformance-overlap`,
  `protocol-conformance-not-owned` (a program that declares neither the
  type nor the protocol, and neither is declared at the root),
  `protocol-implementation-split` (an implementation block on a
  multi-protocol `is A & B` — provide one block per protocol),
  `protocol-requires-object` (the mutability gate: a protocol that can
  modify state, conformed to by a non-object type),
  `protocol-implementation-pending` (a warning).
- **Implementing**: `protocol-implementation-missing`,
  `protocol-implementation-duplicate`, `protocol-member-unknown`,
  `protocol-signature-mismatch`, `protocol-property-readonly-set`,
  `protocol-conditional-member-effects` (an effect specifier on a member of a
  conditional conformance).
- **Calling**: `protocol-call-ambiguous`, `protocol-property-ambiguous`,
  `protocol-constraint-unsatisfied`, `protocol-in-type-position`,
  `immutable-value-assignment` (a property store on a value).
