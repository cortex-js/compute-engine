---
title: Core Reference
sidebar_label: Core
slug: /epsil/reference/core/
description: "The core library of Epsil: every definition with its Epsil spelling, MathJSON name, signature, and full description."
hide_title: true
date: Last Modified
# GENERATED FILE — do not edit. The entries come from the library
# definitions (src/compute-engine/library/) as `epsil doc` describes them;
# the introduction comes from core.intro.md when that file exists.
# Regenerate with `npm run doc` (scripts/build-library-reference.ts).
---
# Core

The **core** library holds the operations that every program uses: the
markers for absent values, declarations and assignments, the inspection and
control of evaluation, comparison, errors, types as values, strings, and the
conversion to and from LaTeX. This introduction gives the concepts you need
before you read the entries.

## Syntax and library names

Many core definitions are the engine form of an Epsil construct. You write
the construct, and the engine receives the definition. The entries list these
definitions under their MathJSON name.

| Epsil syntax                          | Definition           |
| :------------------------------------ | :------------------- |
| `let x = 3`, `const c = 1`            | `Declare`            |
| `x = x + 1`                           | `Assign`             |
| `f(x) = x^2`, `function f(x) { … }`   | `DefineFunction`     |
| `x => x^2`                            | `Function`           |
| `xs \|> sort`                         | `Pipe`               |
| `f(...t)`                             | `Spread`             |
| `f(rate: 0.05)`                       | `NamedArgument`      |
| `x is integer`                        | `MatchesType`        |
| `type point = tuple<x: number, y: number>` | `DeclareType`   |
| `type shape = circle(r: number) \| square(s: number)` | `DeclareSumType` |
| `protocol Area { … }`                 | `DeclareProtocol`    |
| `type string is Copyable`             | `DeclareConformance` |

A library name with a lowercase Epsil spelling (`head` for `Head`,
`simplify` for `Simplify`, `missing` for `Missing`) is shown with that
spelling. A name without one (`Hold`, `HoldValues`, `Subtype`, `Latex`, `N`)
keeps its MathJSON spelling.

## Absent values

Three values mark that a value is absent. They do not behave the same way.

| Value       | Meaning                                                                   |
| :---------- | :------------------------------------------------------------------------ |
| `nothing`   | The value of an empty block or of a statement with no value. It is kept where it is written. |
| `missing`   | A position exists, but its value is absent (R `NA`, Julia `missing`).      |
| `NaN`       | A number that is not defined (Not a Number).                              |

`nothing` is kept where it is written, and an arithmetic operation on it is a
type error. `missing` keeps its position, and an arithmetic operation on it
gives `missing`:

```epsil
[12, nothing, 34]
// ➔ [12,nothing,34]
```

```epsil
[missing + 1, 2]
// ➔ [missing,2]
```

`isMissing` is true for `missing` and `NaN`. `Coalesce` returns
the first operand that is not absent:

```epsil
Coalesce(missing, NaN, 3, 4)
// ➔ 3
```

## Declaring, assigning and assuming

`let` declares a name whose value can change, and `const` declares a name
whose value cannot change. The `=` operator gives a new value to a name that
`let` declared. The value is evaluated when the assignment is evaluated.

```epsil
const c = 299792458
let t = 2
t = t + 1
c * t
// ➔ 899377374
```

Once a name has a type, a new value must be compatible with that type. A
name that has no value is a free symbol: it stays symbolic in expressions.

`assume` records a fact about a symbol, for example that it is positive. It
does not declare the symbol. It evaluates to a string that reports the
outcome: `"ok"` when the fact was recorded, `"tautology"` when the known
facts already imply it, `"contradiction"` when it conflicts with them, and
`"not-a-predicate"` when the argument is not a condition.

```epsil
[assume(x > 0), assume(x > -1), assume(x < 0), assume(42)]
// ➔ ["ok", "tautology", "contradiction", "not-a-predicate"]
```

`HoldValues` evaluates an expression as if some names had no value. The
declared type and the assumptions of each name still apply. With one
argument, every name that has a value is held. With a list as the second
argument, only the names in the list are held:

```epsil
let x = 5
let y = 2
(x + y, HoldValues(x + y), HoldValues(x + y, [y]))
// ➔ (7, x + y, y + 5)
```

## The structure of an expression

An expression has a **head**, the name of its operator, and a **tail**, its
operands. `head` and `tail` read the expression as it is written, before
the operands are evaluated:

```epsil
head(x^2)
// ➔ Power
```

```epsil
[tail(1 + x)]
// ➔ [1, x]
```

This is so for every argument, also a call of a library function or an element
of a list: `head` gives the name of the call, and `tail` gives its arguments,
each one evaluated.

```epsil
(head(max(1, 2)), [tail(max(1 + 1, 5))], [tail(max(1, 2) + x)])
// ➔ (max, [2, 5], [2, x])
```

A variable stands for the value it holds. To inspect the value of a call or an
element of a list, store it in a variable first. `evaluate` does not help here,
because it is a call too: `head(evaluate(e))` is `Evaluate`.

```epsil
let equations = [y == 2x]
let eq = equations[1]
(head(equations[1]), head(eq), [tail(eq)])
// ➔ (At, Equal, [y, 2x])
```

`Hold` quotes the written expression. Ordinary calls inside it stay
unevaluated until you release the quotation.

```epsil
Hold(1 + 2)
// ➔ Hold(1 + 2)
```

```epsil
ReleaseHold(Hold(1 + 2))
// ➔ 3
```

Inside `Hold` and the two operands of `isSame`, use `evaluate(e)` to insert
the value of `e`. Use `ReleaseHold(p)` to splice the contents of a quotation
without running them. If `p` has no wrapper, its value goes in unchanged.

```epsil
let p = Hold(1 + 2)
(Hold(evaluate(p)), Hold(ReleaseHold(p)), Hold(evaluate(ReleaseHold(p))))
// ➔ (Hold(Hold(1 + 2)), Hold(1 + 2), Hold(3))
```

```epsil
let y = a
let z = Hold(x + ReleaseHold(y))
y = 4
z
// ➔ Hold(x + a)
```

Escapes run once each, from left to right, when the quotation is built.
The surrounding syntax does not run. Even a term multiplied by zero can
contain an active escape. A nested `Hold` protects its own escapes until
that quotation is constructed. Inserted syntax is left alone for this pass.

Assignment and function return keep written names intact. Use `evaluate`
to capture a value now. When you release the quotation, the remaining
names resolve in the scope where you release it.

```epsil
function f(v) { Hold([v, evaluate(v)]) }
let p = f(3)
let v = 7
ReleaseHold(p)
// ➔ [7, 3]
```

A function declared with `hold` receives each argument as it is written, not
its value. Its body can then inspect the expression:

```epsil
let a = 3
hold f(e) = head(e)
f(a + 1)
// ➔ Add
```

## Comparing expressions

The `==` operator compares **values**. It approximates an exact value when
the other operand is a float, and it uses no tolerance: `1e-12 == 0` is
`false`. The `===` operator evaluates its operands and compares the
structure of the resulting values. Use `isSame` to compare the expressions
as written.

```epsil
(sin(pi) == 0, sin(pi) === 0, isSame(sin(pi), 0), 1e-12 == 0, 1e-12 > 0)
// ➔ (true, true, false, false, true)
```

```epsil
let x = 5
(x == 5, x === 5)
// ➔ (true, true)
```

To compare canonical expressions without reading the value of `x`,
canonicalize the contents of a quotation and compare the held results.

```epsil
let x = 3
(canonicalForm(Hold(x + 0)) === Hold(x), canonicalForm(Hold(x + 0)) === Hold(3))
// ➔ (true, false)
```

The same value comparison works in a predicate.

```epsil
filter([1, 2, 3], e => e === 2)
// ➔ [2]
```

`===` always gives `True` or `False`. `==` can stay unevaluated when the
answer is not known, for example `x == y` with two free symbols. `NaN` is not
equal to itself with `==`, but it is the same as itself with `===`:

```epsil
(NaN == NaN, NaN === NaN)
// ➔ (false, true)
```

## Exact evaluation and approximation

Evaluation is **exact**. A result that has no exact decimal form stays
symbolic:

```epsil
ln(2)
// ➔ ln(2)
```

`N` gives a numeric approximation. A second argument sets the number of
significant digits:

```epsil
N(ln(2))
// ➔ 0.693147180559945309417
```

```epsil
N(pi, 20)
// ➔ 3.1415926535897932385
```

`N(expr)` can round intermediate values. `N(evaluate(expr))` computes the exact
value first, and rounds only the result:

```epsil
N(evaluate(floor(3 * (1/3))) + 1/2)
// ➔ 1.5
```

`simplify` changes an expression to a simpler form, and `solve` finds the
values of an unknown that make an equation true:

```epsil
simplify(sin(x)^2 + cos(x)^2)
// ➔ 1
```

```epsil
solve(x^2 - 5x + 6 == 0, x)
// ➔ [3, 2]
```

## Errors are values

A problem at run time, such as an argument of the wrong type, does not stop
the program. It gives an `Error` value. The error goes up through the
expressions that contain it, and becomes their value. `isError` tests for an
error value:

```epsil
isError(ln("a"))
// ➔ true
```

To make an error value of your own, use `RuntimeError`. Its argument is a
code string, or an `ErrorCode("code", details…)` expression when the error
carries data. Do not write `Error(…)` for this: a written `Error` marks the
program itself as wrong.

```epsil
function reciprocal(x) {
  if x == 0 { RuntimeError("zero-has-no-reciprocal") } else { 1 / x }
}
[reciprocal(4), reciprocal(0)]
// ➔ [1/4, Error("zero-has-no-reciprocal")]
```

`NaN` is not an error. It is a number.

## Types as values

`type` gives the static type of an expression as a **type value**. The type
is as precise as the engine can make it: the type of `3` is the literal type
`3`, a subtype of `integer`.

```epsil
type(3)
// ➔ TypeFrom("3")
```

`typeFrom` makes a type value from its text, and `stringFrom` gives the text
of a type value. The `is` operator tests whether a value has a type, and
`Subtype` tests whether one type is a subtype of another:

```epsil
(3 is integer, 3 is string)
// ➔ (true, false)
```

```epsil
Subtype("integer", "real")
// ➔ true
```

## Strings

A string is a sequence of **characters**. A character is what a reader sees
as one character (a grapheme cluster), even when Unicode encodes it with
several code points. `length`, `characters` and the other string operations
count characters. `unicodeScalars`, `utf8` and `utf16` give the encoded
integers.

```epsil
characters("naïve")
// ➔ ["n", "a", "ï", "v", "e"]
```

Indexing a string gives a character. A character and the one-character string
with the same content are the same value, so every string operation accepts a
character where it accepts a string, and a dictionary accepts a character as a
key. The result is the result for the one-character string:

```epsil
toUpperCase("abc"[1])
// ➔ "A"
```

An operation on one string maps over a list of strings: `characters`,
`graphemeClusters`, `toUpperCase`, `toLowerCase`, `caseFold`, `trim`,
`trimStart`, `trimEnd`, `unicodeScalars`, `utf8` and `utf16`. A string is
never split into its characters by this mapping, and the characters to remove
of `trim` stay one set:

```epsil
toUpperCase(["ab", "cd"])
// ➔ ["AB", "CD"]
```

```epsil
trim(["-a+", "+b-"], ["-", "+"])
// ➔ ["a", "b"]
```

A string literal can include the value of an expression with `{…}`:

```epsil
let n = 7
"n = {n}"
// ➔ "n = 7"
```

## LaTeX

`Latex` converts an expression to a LaTeX string, and `parse` converts a
LaTeX string to an expression. In an extended string literal (`#"…"#`), a
backslash is an ordinary character, so LaTeX commands need no escapes:

```epsil
Latex(x^2 / 2) == #"\frac{x^2}{2}"#
// ➔ true
```

A string value is shown as a string literal, with its backslashes and braces
escaped. `print` writes the LaTeX itself:

```epsil
let formula = Latex(x^2 / 2)
print(formula) // prints: \frac{x^2}{2}
formula
// ➔ "\\frac\{x^2\}\{2\}"
```

```epsil
parse(#"\frac{x}{2}"#)
// ➔ 1/2 * x
```

Each definition is listed under its Epsil spelling (the MathJSON name when
it has none), with its signature in the engine's type syntax. The
[Standard Library](/epsil/library/) page is the one-page index of every
category.

## Definitions

### about

MathJSON `About` · `(any) -> dictionary<any>`

- argument 1 — The expression to describe; it is not evaluated, so a name describes its definition. Sample: `pi`.

Return information about an expression as a dictionary: its kind (symbol, constant, function, number, string, expression), its static type and, when applicable, its name, value, signature, clause listing, attributes (the algebraic flags and `lazy`), description, examples, keywords, wikidata and url.

```epsil
about(pi)
// ➔ {"name": "Pi", "kind": "constant", "type": "real<3.141592653589793..3.141592653589794>", "description": "The constant π ≈ 3.14159, the ratio of a circle's circumference to its diameter.", "examples": ["N(Pi)","Cos(Pi)"], "wikidata": "Q167"}
```

### angle

MathJSON `Angle` · `(any+) -> number`

- arguments 1, … — A point of the angle, in order; the vertex is the middle one of three. Sample: `A`.

Angle mark / measure (`\angle ABC`, `\varangle XYZ`, `∠ABC`) — opaque typed head; not evaluated.

```epsil
angle(A, B, C)
// ➔ Angle(A, B, C)
```

### Annotated

`(expression, dictionary<any>) -> expression`

Attach metadata or style annotations to an expression.

```epsil
Annotated(x^2, {"color": "blue"})
// ➔ x^2
```

### apply

MathJSON `Apply` · `(name: any, arguments: any*) -> unknown`

- `name` — The function: a name or a function literal; another expression is read as a function of its free variables. Sample: `sqrt`.
- `arguments` — An argument; a function literal maps over a list argument at a parameter declared broadcastable&lt;T&gt;. Sample: `16`.

Apply a function to a list of arguments

```epsil
apply(sqrt, 16)
// ➔ 4
```

### applyWhole

MathJSON `ApplyWhole` · `(name: any, arguments: any*) -> unknown`

- `name` — The function: a name or a function literal. Sample: `x => (x, x)`.
- `arguments` — An argument, bound whole: a list argument is not mapped over. Sample: `[1, 2]`.

Apply a function to arguments, each bound whole (engine-internal).

```epsil
applyWhole(x => (x, x), [1, 2])
// ➔ ([1,2], [1,2])
```

### arbitraryConstant

MathJSON `ArbitraryConstant` · `(integer) -> number`

- argument 1 — The index `k` of the constant, a positive integer; the same index is the same value. Sample: `1`.

ArbitraryConstant(k): an arbitrary number, the k-th of a result: a constant of integration, the free parameter of an identity. Inside one result, two calls with the same index are the same value, and two calls with different indexes are independent. It has no value.

```epsil
arbitraryConstant(1) - arbitraryConstant(1)
// ➔ 0
```

### arbitraryInteger

MathJSON `ArbitraryInteger` · `(integer) -> integer`

- argument 1 — The index `k` of the integer, a positive integer; the same index is the same value. Sample: `1`.

ArbitraryInteger(k): an arbitrary integer, the k-th of a result: the parameter of a family of roots, of a diophantine or a congruence solution. Inside one result, two calls with the same index are the same value, and two calls with different indexes are independent. It has no value.

```epsil
solve(sin(x) == 0, x)
// ➔ [pi * ArbitraryInteger(1)]
```

### arc

MathJSON `Arc` · `(any+) -> number`

- arguments 1, … — A point of the arc, in order. Sample: `A`.

Arc / wide-hat accent measure (`\widehat{ABC}`) — opaque typed head; not evaluated.

```epsil
arc(A, B, C)
// ➔ Arc(A, B, C)
```

### AssertPresent

`(any) -> unknown`

Assert that a value is present: return it unchanged, or an `expected-present` error when it is ABSENT (`missing`, `NaN`, or a point whose coordinates are all `NaN`). `nothing` is the value of an empty block, not an absent datum, and passes through; an error operand propagates. Epsil spells it `x?!`. Only the value itself is checked, never the cells of a collection.

```epsil
[1, 2][1]?!
// ➔ 1
```

### Assign

`(expression | symbol, any) scope -> any`

Assign a value to a symbol or define a sequence. The RHS is evaluated immediately and `ce.assign(name, val)` mutates the binding in the current scope chain. When used inside a `Block`, the assignment is visible to subsequent statements in the block (sequential semantics).

```epsil
let x = 3
x = x + 1
x
```

### assume

MathJSON `Assume` · `(any) scope -> string`

- argument 1 — The predicate to assume, such as an inequality or a membership; another expression gives "not-a-predicate". Sample: `x > 0`.

Record an assumption about a symbol. Evaluates to the outcome as a string: "ok", "tautology", "contradiction", "not-a-predicate" or "internal-error".

```epsil
assume(x > 0)
```

### baseForm

MathJSON `BaseForm` · `(x: T, base: (number | string)?) -> T where T: number`

- `x` — The number. Sample: `255`.
- `base` — The base in which the number is written, 10 by default; a symbol for a symbolic base. Sample: `16`.

BaseForm(x, base): the number `x` unchanged, marked to be written in `base` (10 by default). In LaTeX, a numeral with a base subscript, `10111_2` or `161_b`, parses to it.

```epsil
baseForm(23, 2)
// ➔ 23
```

### Block

`(unknown*) -> unknown`

Evaluate a sequence of expressions in a local scope, **sequentially**. Each operand is evaluated in order; later operands observe side effects (`Assign`, `Declare`) of earlier operands. The block's value is the value of the last expression. Short-circuiting heads (`Return`, `Break`, `Continue`) terminate the sequence early.

IMPORTANT — consumers translating *simultaneous* action tuples (e.g. Desmos `(a → 1, b → a + 1)` where `b` reads the *pre-action* `a`) must rewrite to a snapshot-then-commit Block: bind each RHS to a fresh temp first, then assign the temps to the LHS symbols. See https://cortexjs.io/compute-engine/reference/control-structures/ for the canonical recipe.

### BuiltinFunction

`(string | symbol) -> symbol`

Return a built-in function symbol by name.

```epsil
BuiltinFunction("Sqrt")(16)
// ➔ 4
```

### callOrMultiply

MathJSON `CallOrMultiply` · `(head: any, argument: any, postfixes: any*) -> unknown`

- `head` — A function or a factor. Sample: `x => x + 1`.
- `argument` — The argument, or the other factor. A `Sequence` holds several arguments: in the product, they are the group `(x, y)`, a tuple or a list of points. Sample: `2`.
- `postfixes` — An exponent, or the symbol of a postfix operator such as `Factorial` or `Transpose`, which applies to the call or to the other factor. Sample: `3`.

The call `f(x)` when `f` is a function, and the product `f * x` when it is not (engine-internal). It is the form of `f(x)` in a LaTeX island when only the evaluation tells what `f` is.

```epsil
callOrMultiply(3, 2)
// ➔ 6
```

```epsil
callOrMultiply(x => x + 1, 2)
// ➔ 3
```

### canonicalForm

MathJSON `CanonicalForm` · `(any, (string | symbol)*) -> any`

- argument 1 — The expression, as written; with no form, its full canonical form is returned. Sample: `1 + x`.
- arguments 2, … — A canonical form to apply: "InvisibleOperator", "Number", "Multiply", "Add", "Power", "Divide", "Flatten" or "Order". Sample: `"Order"`.

Return the canonical form of an expression.

For a quotation, construct it before canonicalizing the contents. Use `canonicalForm(evaluate(h))` for a stored quotation.

Can be used to sort arguments of an expression.

Sorting arguments of commutative functions is a weak form of canonicalization that can be useful in some cases, for example to accept "x+1" and "1+x" while rejecting "x+1" and "2x-x+1"

```epsil
canonicalForm(Hold(1 + x), "Order")
// ➔ Hold(x + 1)
```

### caseFold

MathJSON `CaseFold` · `(broadcastable<character | string>) -> string`

- argument 1 — The text to fold. Sample: `"Straße"`.

CaseFold(s): a case-folded form of `s`, for case-insensitive comparison — `caseFold(a) == caseFold(b)` tests equality ignoring case. An approximation of Unicode full case folding.

```epsil
caseFold("Straße")
// ➔ "strasse"
```

```epsil
caseFold("Hello") == caseFold("HELLO")
// ➔ true
```

### characterFrom

MathJSON `CharacterFrom` · `(character | string) -> character`

- argument 1 — The text of exactly one character (one grapheme cluster). Sample: `"é"`.

CharacterFrom(s): the character `s` denotes. `s` must be exactly one user-perceived character (one grapheme cluster) after NFC normalization; an empty or multi-character string is an error.

```epsil
characterFrom("é")
// ➔ "é"
```

### characters

MathJSON `Characters` · `(broadcastable<character | string>) -> list<character>`

- argument 1 — The text to split; an empty string gives `[]`. Sample: `"héllo"`.

Characters(s): split a string into a list of user-perceived characters (grapheme clusters). Synonym: GraphemeClusters. For stable integer decompositions see UnicodeScalars, Utf8 and Utf16. A non-string argument leaves the expression unevaluated.

```epsil
characters("héllo")
// ➔ ["h","é","l","l","o"]
```

### Coalesce

`(any+) -> unknown`

Return the first operand that is not ABSENT (`missing`, `NaN`, or a point whose coordinates are all `NaN`), evaluated left-to-right. If every operand is absent, the last operand’s value is returned verbatim (still absent). `nothing` passes through without selecting a fallback.

```epsil
Coalesce(missing, NaN, 3, 4)
// ➔ 3
```

### Colon

`(any, any) -> expression`

Type annotation (`a : b`) — opaque typed head.

### composition

MathJSON `Composition` · `(function*) -> function`

- arguments 1, … — A step of the composition; the rightmost step is applied first, and no step gives the identity function. Sample: `sin`.

The composition of functions, applied right to left: `composition(f, g, h)(x)` is `f(g(h(x)))`

```epsil
composition(sin, exp)(0)
// ➔ sin(1)
```

```epsil
composition(f, g)(x)
// ➔ f(g(x))
```

### conforms

MathJSON `Conforms` · `(subject: any, protocols: string+) -> boolean`

- `subject` — The value whose type is tested, or a type value to test that type. Sample: `"abc"`.
- `protocols` — The name of a protocol; an unknown name is an error. Sample: `"Copyable"`.

True iff the subject conforms to EVERY named protocol. A `type` VALUE subject asks whether that type conforms (the branch is unambiguous because the `type` primitive itself declares no conformances); any other subject is evaluated once and its precise type is asked. This is the lowering of the Epsil `x is Hashable & Comparable` test. A valueless or unresolved subject stays symbolic; an unknown protocol name is an error; an Error-valued subject answers `False` (the `error` type declares no conformances). Conformance is monotone but late-bound: the answer reflects the registry at the moment of evaluation.

```epsil
protocol Copyable {}
type string is Copyable
conforms("abc", "Copyable")
```

### decimalString

MathJSON `DecimalString` · `(x: broadcastable<real>, digits: integer) -> string`

- `x` — The real number: an integer, an exact rational or a float of any precision. Sample: `3.14159`.
- `digits` — The number of digits after the decimal point, from 0 to 1,000,000. Sample: `3`.

`decimalString(x, digits)` return the decimal text of the real number `x` with exactly `digits` digits after the decimal point, as `%.3f` in C or Python, and no decimal point when `digits` is 0. The value is rounded as `round(x, 10^-digits)`: a tie away from zero by default, or by the rule of the `roundingTies` setting. A float is rounded from its decimal digits, so `decimalString(1.005, 2)` is `"1.01"`, and an exact rational from its exact value. The text is that of the rounded value: a negative value keeps its sign, and a value that rounds to zero has none, so `decimalString(-0.0004, 3)` is `"0.000"` where `%.3f` writes `-0.000`. A value that is not a finite real number, as `NaN`, an infinity or a complex number, is a type error. A value whose text would have more than 1,000,000 digits before the decimal point stays unevaluated, as a `digits` above 1,000,000 does. An operand that is not a number literal, as `pi` or a symbol with no value, stays unevaluated; `N(decimalString(pi, 5))` gives the text of the constant, `"3.14159"`.

```epsil
decimalString(3.14159, 3)
// ➔ "3.142"
```

```epsil
decimalString(-12.3456, 3)
// ➔ "-12.346"
```

```epsil
decimalString(1/3, 4)
// ➔ "0.3333"
```

```epsil
decimalString(2.5, 0)
// ➔ "3"
```

```epsil
decimalString(-0.0004, 3)
// ➔ "0.000"
```

### Declare

`(symbol, type: (string | symbol)?, value: any?, attributes: dictionary<any>?) scope -> any`

Declare a symbol in the current scope, optionally assigning a type and an initial value. An optional trailing attributes dictionary (with keys `type`, `value`, `constant` and `holdUntil`) can further describe the definition, e.g. to declare a constant. Another key in that dictionary is the error `invalid-declaration-attribute`: a dictionary given as the initial value is the `value` attribute, or is followed by an attributes dictionary. With a value, evaluates to that value; otherwise evaluates to `nothing`.

```epsil
let x: integer = 5
x + 1
```

### DeclareConformance

`(target: string | symbol, protocols: any, whereClauseOrImplementation: any?, implementation: dictionary<any>?) scope -> nothing`

Declare that a type CONFORMS to one or more protocols — the lowering of the Epsil `type string is Hashable & Comparable` statement. The target rides as a type-expression string and must be named and ground (not a union, an anonymous structural type or a `type alias` name); the protocols ride as a `List` of names. An optional trailing dictionary carries the implementation block, member name -&gt; function literal (property handlers under the mangled keys `__get__x` / `__set__x`); it may only accompany a SINGLE protocol. A CONDITIONAL conformance carries, ahead of that block, the source text of its trailing `where` clause as a string: the target is then a head pattern naming the variables the clause binds (`list<T>` with `"where T is Comparable"`). Conformance is monotone — it can be added but never removed — and a re-declaration is a no-op. Evaluates to `nothing`.

```epsil
protocol Copyable {}
type string is Copyable
"abc" is Copyable
```

### DeclareProtocol

`(string | symbol, members: dictionary<any>?, parents: any?, attributes: dictionary<any>?) scope -> nothing`

Declare a PROTOCOL: a set of function and property requirements a type may declare itself to satisfy. A protocol is declared in the scope that the program runs in, once per scope, like a type (a program run in an inner scope shadows it there), but it is NOT a type. This is only valid at the top level of a program. The name is a symbol (or a string); the optional members ride as a dictionary of `member -> ["Pair", "function"|"readonly"|"readwrite", signature]`, with the signature as a type-expression string. A `function` member's first parameter must be typed `Self`, the substitution token standing for the conforming type. A protocol with no members is a SEMANTIC protocol (a marker). An optional third operand `["List", parent, …]` names the protocols this one EXTENDS: a type that conforms to it conforms to each of them, and its implementation block may implement their members. The members operand is then required (`["Dictionary"]` when there are none). An optional fourth operand documents the protocol: `["Dictionary", description: string, members: ["Dictionary", member: string]]` (the `///` comments of an Epsil `protocol` statement); the two operands before it are then required. Evaluates to `nothing`.

```epsil
protocol Area { function area(self: Self) -> number }
type square = tuple<side: number> is Area {
  function area(self: square) -> number { self.side^2 }
}
area(square(3))
```

### DeclareSumType

`(string | symbol, any*) scope -> nothing`

Declare a SUM TYPE: N nominal variants plus the transparent union that names them, in one statement — the lowering of the Epsil sugar `type node = lit(num: number) | plus(op1: node, op2: node)`. The name is a symbol (or a string); each variant is a `["Tuple", name, payload]` pair whose payload is a type string (`"nothing"` for a nullary variant). An optional attributes dictionary at operand 1 — ahead of the variants — carries `typeParams -> "T"` for a generic sum, whose parameters are distributed to each variant by usage. The sum name is forward-registered before the variants are declared, so a payload may name it bare. A variant name that already names a type, is reserved, or is a builtin is rejected and NOTHING is declared. Like `DeclareType`, it declares in the scope that the program runs in, once per scope, and is only valid at the top level of a program. Evaluates to `nothing`.

```epsil
type shape = circle(r: number) | square(s: number)
match square(3) {
  circle(r) => pi * r^2
  square(s) => s^2
}
```

### DeclareType

`(string | symbol, type: string | symbol | type, attributes: dictionary<any>?) scope -> nothing`

Declare a type. The type belongs to the scope that the program runs in, and a name is declared once per scope; a program run in an inner scope may declare the name again, and its type shadows the outer one there. This is only valid at the top level of a program — inside a block or function body it is an error. The name is a symbol (or a string) and the type a string holding a type expression, e.g. `"tuple<x: integer, y: integer>"`. The type is nominal by default; an optional trailing attributes dictionary with `alias -> True` makes it a structural alias instead, and an additional `typeParams -> "T, U: number"` entry makes it a GENERIC alias whose uses must be applied (`Pair<integer>`). The declaration also mints a value constructor of the same name — `["point", 1, 2]`, an inert tagged value for a nominal type, a checked identity for an alias — except for a `record` body, which mints none. Evaluates to `nothing`.

```epsil
type point = tuple<x: number, y: number>
point(1, 2)
```

### DefineFunction

`(symbol, function, dictionary<any>?) scope -> nothing`

Define one clause of a (possibly multi-clause) function: `DefineFunction(f, Function(body, params…))`. Unlike `Assign` — which replaces the binding wholesale — `DefineFunction` ACCUMULATES: a clause with the same parameter domain replaces the earlier clause in place, any other clause is appended, and calls dispatch to the most specific clause admitting the arguments.

```epsil
fact(0) = 1
fact(n) = n * fact(n - 1)
fact(5)
```

### Delimiter

`(any, string?) -> any`

Group expressions with explicit delimiters.

```epsil
Delimiter(1 + 2)
// ➔ 3
```

### digitsFrom

MathJSON `DigitsFrom` · `(s: character | string, base: (character | integer | string)?) -> integer`

- `s` — The digits, with an optional sign; with a base, a digit not valid in it is an error; without one, the longest prefix of decimal digits is read (a 0x or 0b prefix is accepted), and text with none gives `NaN`. Sample: `"ff"`.
- `base` — The base, from 2 to 36, 10 by default; a numeric string is read as a number. Sample: `16`.

Return an integer representation of the string `s` in base `base`.

```epsil
digitsFrom("ff", 16)
// ➔ 255
```

```epsil
digitsFrom("1010", 2)
// ➔ 10
```

### error

MathJSON `Error` · `(expression<ErrorCode> | string, expression?) -> nothing`

- argument 1 — The nature of the error: a code string, or an `ErrorCode` expression with arguments. Sample: `"oops"`.
- argument 2 — The context of the error, such as the expression where it occurs. Sample: `x + 1`.

Represent an error expression.

```epsil
[1, RuntimeError("zero")]
// ➔ [1,Error("zero")]
```

### ErrorCode

`(string, any*) -> error`

Structured error code with optional arguments.

```epsil
[1, RuntimeError(ErrorCode("out-of-range", 5))]
// ➔ [1,Error(ErrorCode("out-of-range", 5))]
```

### evaluate

MathJSON `Evaluate` · `(any) -> unknown`

- argument 1 — The expression to evaluate. Sample: `x + x`.

Evaluate an expression.

In scalar polynomial arithmetic, resolve the mathematical letters of a factorization in the current scope. Each request opens one layer.

Inside `Hold` or `isSame`, insert the value at that position. For example, `isSame(evaluate(1 + 1), 2)` is True.

```epsil
evaluate(x + x)
// ➔ 2x
```

### evaluateAt

MathJSON `EvaluateAt` · `(f: function, lower: expression, upper: expression?) -> unknown`

- `f` — The function or formula. A formula uses its unknowns first. When all names have values, eligible names can still be variables. Sample: `x => x^2`.
- `lower` — The lower bound; without `upper`, the point at which `f` is evaluated. Sample: `1`.
- `upper` — The upper bound: the result is `f(upper) - f(lower)`. Sample: `3`.

Evaluate a function at one point or between two bounds.

```epsil
evaluateAt(x => x^2, 1, 3)
// ➔ 8
```

### Export

`(any*) -> nothing`

Export names of a program: `Export(item, …)`, where an item is a name or `Tuple(local, public)`. Valid only as a statement of a `program`; each local name is a constant or a function that the program declares at its top level, or an imported name.

### findRoot

MathJSON `FindRoot` · `(equations: any, params: list<symbol | tuple> | symbol | tuple, options: dictionary?) -> dictionary`

- `equations` — An equation, a residual expression read as `= 0`, or a list of either; a bare name that is not a parameter supplies its value. Sample: `x^2 - 2`.
- `params` — A parameter spec or a list of them: a symbol, `(a, a0)` with a start value, or `(a, a0, lo, hi)` with bounds. Sample: `[(x, 1)]`.
- `options` — The options of the search; an unknown key is an error. Sample: `{global: {x: [0, 2]}}`.
  - `global` (`dictionary<list<real>>`) — The parameters (at most two) to search over a range `[lo, hi]` or `[lo, hi, step]` for the lowest sum of squared residuals. Sample: `{x: [0, 2]}`.

FindRoot(equations, params): numerically find parameter values that zero the residuals. `equations` is an equation (`lhs == rhs`), a bare residual expression (read as `= 0`), or a list of either. `params` is a spec or a list of specs (a bare symbol, `(a, a0)`, or `(a, a0, lo, hi)` with box constraints), matching `findFit`: a tuple is one spec, so `(x, 1)` is `[(x, 1)]`. Returns a record &#123;parameters, converged, stationary, residualNorm, iterations&#125;.

`converged` is true only at a root: every residual is within the engine's tolerance scaled by its own equation, `|r_i| ≤ tolerance · (1 + Σ_j |J_ij| · max(1, |θ_j|))`, with `J` the Jacobian and `θ` the parameters, so a minimum of the sum of squared residuals that is not a root (`a^2 + 1 = 0`) is `converged: False`.

When the residual is above `tolerance`, the residual itself must confirm the Jacobian term: with each parameter moved by `±2 · tolerance · max(1, |θ_j|)` toward and away from the zero, the change of the residual is the change the Jacobian predicts to within half, and the residual reaches `tolerance`, changes sign, or touches 0 to within the rounding of the parameters. So a steep equation with no root (`2 - sin(10^18 a) = 0`) is not `converged` either.

`stationary` is the solver's own stop test, true at such a minimum too; a stacked system of data rows next to an equation reads it as `findFit` reads `converged`. An equation given as a bare name supplies its value; use `evaluate(G)` for a stored equation inside a larger expression or a list, and `evaluate(ps)` for stored specs, because a bare `ps` is a parameter. An optional third argument is the options dictionary of `findFit`: `{global: {b: [lo, hi]}}` searches the named parameters (at most two) over the range for the lowest sum of squared residuals of the whole system; the constant phase coefficients of the equations (`3.22` in `cos(3.22 b + c)`) space the grid as the span of a variable does for a fit. With a kernel pool on the engine (`ce.workers`), `evaluateAsync()` scans the grid on the workers.

```epsil
findRoot(x^2 - 2, [(x, 1)])
// ➔ {"parameters": {"x": 1.4142135624638652}, "converged": true, "residualNorm": 2.567368539985182e-10, "iterations": 4, "stationary": true}
```

### Function

`(expression, (function | symbol)*) -> function`

Function(body, param1, param2, …): a function literal.

A parameter is a symbol, `Typed(symbol, type)`, a rest parameter `Spread(symbol)` (last), a destructuring pattern `Tuple(…)`, or a parameter with a default value `Optional(param, default)`, where `param` is a symbol or `Typed(symbol, type)` and `default` is a number, a string, `True`, `False`, a symbol, `List()` or `Dictionary()`. The parameters with a default come after the required ones. A call that supplies the required parameters is a full call: each parameter it leaves out receives its default.

```epsil
(x => x^2 + 1)(3)
// ➔ 10
```

```epsil
((x, k = 2) => x * k)(3)
// ➔ 6
```

### graphemeClusters

MathJSON `GraphemeClusters` · `(broadcastable<character | string>) -> list<character>`

- argument 1 — The text to split; an empty string gives `[]`. Sample: `"héllo"`.

A collection of grapheme clusters from a string. Synonym of Characters.

```epsil
graphemeClusters("héllo")
// ➔ ["h","é","l","l","o"]
```

### head

MathJSON `Head` · `(any) -> symbol`

- argument 1 — The expression; a number gives its kind (`Integer`, `Real`, `Rational`, …), a symbol with no value `Symbol`. Sample: `x^2`.

Return the head of an expression, the name of the operator.

The expression is read as written, without evaluating it: the head of a call is the name of the function called, and the head of `xs[1]` is `At`. A variable stands for the value it holds. To read the head of the value of a call, store the value in a variable first.

```epsil
head(x^2)
// ➔ Power
```

### Hold

`(any) -> unknown`

Quote an expression as written. During construction, `evaluate` inserts a value and `ReleaseHold` splices one layer of quoted syntax. A nested quotation owns its own escapes.

```epsil
Hold(1 + 2)
// ➔ Hold(1 + 2)
```

### HoldValues

`(any, any?) -> expression`

HoldValues(body): evaluate `body` with its assigned free symbols shielded — each such symbol becomes a pure symbol (its declared type and in-scope assumptions apply, its assigned value does NOT) for the duration. The value-blind counterpart of evaluating `body` directly; analogous to Mathematica's `Block[{x}, …]`.

HoldValues(body, [x, y]): shield only the listed symbols (a List, Set, Tuple, or a single symbol); every other symbol resolves normally.

Constants (`pi`, `exponentialE`, …) are never shielded, assumptions survive the shield, and the global values are intact afterwards.

```epsil
let x = 5
let y = 2
(x + y, HoldValues(x + y), HoldValues(x + y, [y]))
```

### HorizontalSpacing

`(number) -> nothing`

Horizontal spacing annotation.

### identity

MathJSON `Identity` · `(T) -> T where T`

- argument 1 — The value to return. Sample: `x + 1`.

Return the argument unchanged

```epsil
identity(x + 1)
// ➔ x + 1
```

### Import

`(any*) -> nothing`

Import names into a program: `Import(source, item, …)`, where `source` is a string or `nothing` (the host) and an item is a name, `Tuple(name, local)` or `all`. Valid only as a statement of a `program`; each local name is a read-only view of the definition that `ce.importResolver` finds.

### IndexedSequence

`(any, symbol, any, any?) -> expression`

Indexed sequence `\{a_n\}_{n=1}^{\infty}` — inert head `IndexedSequence(term, index, lower, upper?)`; not evaluated.

```epsil
IndexedSequence(1/n, n, 1, oo)
// ➔ {1 / n : n = 1..+oo}
```

### input

MathJSON `Input` · `(prompt: string?) console -> nothing | string`

- `prompt` — The text displayed before the line is read. Sample: `"Your name? "`.

Read one line of text from the host: the terminal in a command-line host, the `prompt()` dialog in a browser. The optional operand is a prompt string, displayed before reading. Evaluates to the line read, without the trailing newline; to `nothing` at end-of-input (or a canceled dialog). On a host with no interactive input, stays unevaluated. When the host denies console access, evaluates to a `capability-denied` error.

```epsil
input("Your name? ")
```

### integerString

MathJSON `IntegerString` · `(n: broadcastable<integer>, base: integer?, length: integer?) -> string`

- `n` — The integer; a negative one keeps its sign. Sample: `255`.
- `base` — The base, from 2 to 36, 10 by default. Sample: `16`.
- `length` — The number of digits, not counting the sign: fewer digits are padded on the left with zeros, more are cut to the last ones. Sample: `8`.

`integerString(n, base=10, length)`       return a string representation of the integer `n` in base `base`.       With `length`, the digits of |n| are padded on the left with zeros,       or cut to the last `length` digits, and a negative `n` keeps its       sign before them.

```epsil
integerString(255, 16)
// ➔ "ff"
```

```epsil
integerString(10, 2)
// ➔ "1010"
```

```epsil
integerString(5, 2, 8)
// ➔ "00000101"
```

```epsil
integerString(-5, 10, 2)
// ➔ "-05"
```

### InvisibleOperator

`function`

Implicit operator used for juxtapositions such as function application or multiplication.

```epsil
InvisibleOperator(2, x)
// ➔ 2x
```

### isError

MathJSON `IsError` · `(any) -> boolean`

- argument 1 — The expression to test; it is held, so an error in it is inspected, not propagated. Sample: `ln("a")`.

True if the expression is an `error` value, or a frozen expression embedding one (`"a" + 1`). False otherwise. Total.

```epsil
isError(ln("a"))
// ➔ true
```

```epsil
isError(1 + 1)
// ➔ false
```

### isMissing

MathJSON `IsMissing` · `(any) -> boolean`

- argument 1 — The value to test. Sample: `NaN`.

True for `missing`, `NaN`, or a point whose coordinates are all `NaN`, regardless of provenance. `nothing` is not an absent datum.

```epsil
[isMissing(missing), isMissing(NaN), isMissing(0)]
// ➔ [true,true,false]
```

### Latex

`(any+) -> string`

Serialize an expression to LaTeX.

The expression is evaluated first. An operand that is only the name of a parameter of a `hold` function gives the LaTeX of the argument as written.

```epsil
Latex(sqrt(x) / 2)
// ➔ "\\frac\{\\sqrt\{x\}\}\{2\}"
```

### LatexString

`(string) -> string`

Value preserving type conversion/tag indicating the string is a LaTeX string

```epsil
parse(LatexString(#"\frac{1}{2}"#))
```

### MatchesType

`(subject: any, type: string | type) -> boolean`

True iff the first operand, EVALUATED, is a value of the given type — the engine form of the Epsil `x is T` test and of `match` type patterns, which both lower here. The subject is never unwrapped: a type VALUE is a value like any other, so `MatchesType(TypeFrom("integer"), "number")` is `False` while `MatchesType(TypeFrom("integer"), "type")` is `True`; the type-to-type question is `Subtype`. A settled subject is decided both ways; a valueless or unresolved subject answers from its static type when that decides it, and stays symbolic otherwise.

```epsil
MatchesType([1, 2], "list<integer>")
// ➔ true
```

### missing

MathJSON `Missing` · variable `missing`

A value that is absent but whose position is preserved (Julia `missing`, R `NA`); the sole member of the `missing` type.

```epsil
missing + 1
// ➔ missing
```

### Module

`(symbol, string?) -> unknown`

The definition of a name in the standard library, also where a local definition shadows the name, in the file module whose identity is the second operand, or in the namespace that the second operand, a symbol, names

```epsil
Module(Pi)
// ➔ pi
```

```epsil
apply(Module(Floor), 2.5)
// ➔ 2
```

### N

`(any, (real | tuple<+oo | real<1..>, +oo | real>)?) -> unknown`

N(expr): numerically evaluate an expression.

N(expr, precision): truncate the precision to a whole number of significant digits. A precision below 1 uses the engine precision.

N(expr, (precision, accuracy)): truncate precision and round accuracy up. Precision must be at least 1. Use positive infinity for one goal to request only the other. An unresolved precision leaves the call unevaluated.

```epsil
N(pi)
// ➔ 3.14159265358979323846
```

```epsil
N(1/3, 4)
// ➔ 0.3333
```

```epsil
N(exp(100), (positiveInfinity, 20))
// ➔ 2.688117141816135448412625551580013587361111877374192241519160862e+43
```

### nSolve

MathJSON `NSolve` · `(any, any*) -> list`

- argument 1 — The equation, an expression read as `= 0`, a function of one variable, or a list of equations. Sample: `x^2 == 2`.
- arguments 2, … — An unknown, a list of unknowns, or a domain spec as for `Solve`; by default, the free variable of the equation. Sample: `x`.

NSolve(equation, unknown): the solutions of an equation as floats.

It is Mathematica `nSolve`: it takes the same operands as `solve`, including literal unknowns, `evaluate(vs)` for computed names, domain specs and systems of equations, and gives the `N` of each solution of `solve`. A bare first name supplies its value.

Inside an equation use `evaluate(a)` to read a coefficient or `ReleaseHold(h)` to splice held syntax. For example, `nSolve(x^2 == 2, x)` → `[1.414…, -1.414…]`. When `solve` finds no solution set, `nSolve` stays unevaluated: for a polynomial `solve` already gives numeric roots when there is no closed form, and `findRoot` gives one local root from a start value.

```epsil
nSolve(x^2 == 2, x)
// ➔ [1.4142135623730950488,-1.4142135623730950488]
```

### NamedArgument

`(string, any) -> nothing`

NamedArgument(name, value): one named argument of a call (Epsil surface syntax: `f(rate: 0.05)`).

A parse-level carrier, like `Spread`, but one that never survives: the enclosing call consumes it at canonicalization, permuting the written arguments into the order its callee declares.

Reaching this definition therefore means the carrier was NOT consumed — the callee supplied no parameter names to match — which is the `argument-names-unavailable` error.

```epsil
((x, y) => x - y)(y: 2, x: 10)
// ➔ 8
```

### nothing

MathJSON `Nothing` · variable `nothing`

The value of an empty block or of a statement with no value; the sole member of the unit type. A list keeps it as an element.

```epsil
[1, nothing, 2]
// ➔ [1,nothing,2]
```

### numberFrom

MathJSON `NumberFrom` · `(s: character | string, base: (character | integer | string)?) -> number`

- `s` — The numeral; text that is not a numeral is an error value. Sample: `"3.25"`.
- `base` — The base, from 2 to 36; with a base, only an integer numeral is accepted. Sample: `16`.

NumberFrom(s): the number the string `s` denotes — optional surrounding whitespace, an optional sign, then ASCII digits with an optional "." fraction and an optional e/E exponent, or one of "oo", "+oo", "-oo", "NaN", "Indeterminate". The integer part may be omitted before a fraction (".5" is 0.5); a trailing "." with no fraction digits ("5.") is not accepted. Any other text, including "", is an error value (never NaN).

NumberFrom(s, base): the integer `s` denotes in `base` (2 to 36); only integer numerals are accepted.

```epsil
numberFrom("3.25")
// ➔ 3.25
```

```epsil
numberFrom("ff", 16)
// ➔ 255
```

### numericApproximation

MathJSON `NumericApproximation` · `(any) -> unknown`

- argument 1 — The expression to approximate. Sample: `sqrt(2)`.

Numerically evaluate an expression, as the `.N()` method does (engine-internal).

```epsil
numericApproximation(sqrt(2))
// ➔ 1.4142135623730950488
```

### Object

`(any, string?) -> unknown`

Provenance head for the snapshot of a mutable object: `["Object", <record>, "'TypeName'"]`. The record holds the object's stored fields at the moment it was serialized; the second operand names the nominal type the object had. Not a constructor and not an ascription — it wraps data, it does not make an object.

### Optional

`(any, any) -> nothing`

Optional(param, default): a parameter of a function literal with a default value (Epsil surface syntax: `(x, k = 2) => x * k`).

A call that leaves out the argument of the parameter receives the default. `param` is a symbol or `Typed(symbol, type)`; `default` is a number, a string, `True`, `False`, a symbol, `[]` or `{}`.

A parse-level carrier, like `Spread`: only the parameter list of a `Function` literal reads it. Anywhere else it is the `unexpected-argument` error.

```epsil
((x, k = 2) => x * k)(3)
// ➔ 6
```

### OverParen

`(any+) -> expression`

Over-paren accent (`\overparen{BC}`) — opaque typed head; not evaluated.

```epsil
OverParen(B, C)
// ➔ OverParen(B, C)
```

### padEnd

MathJSON `PadEnd` · `(s: character | string, n: integer, pad: (character | string)?) -> string`

- `s` — The text to pad. Sample: `"abc"`.
- `n` — The length of the result, in characters, a non-negative integer; a shorter `s` is padded, a longer one returned unchanged. Sample: `6`.
- `pad` — The padding, repeated and cut to fit, a space by default; it must not be empty. Sample: `"."`.

PadEnd(s, n, pad=" "): `s` padded at the END to `n` characters by repeating `pad` (its final copy truncated on a character boundary). Returned unchanged when `s` already has `n` or more characters. `n` must be a non-negative integer; an empty `pad` is an error; a non-string `pad` leaves the expression unevaluated.

```epsil
padEnd("abc", 6, ".")
// ➔ "abc..."
```

### padStart

MathJSON `PadStart` · `(s: character | string, n: integer, pad: (character | string)?) -> string`

- `s` — The text to pad. Sample: `"42"`.
- `n` — The length of the result, in characters, a non-negative integer; a shorter `s` is padded, a longer one returned unchanged. Sample: `5`.
- `pad` — The padding, repeated and cut to fit, a space by default; it must not be empty. Sample: `"0"`.

PadStart(s, n, pad=" "): `s` padded at the START to `n` characters by repeating `pad` (its final copy truncated on a character boundary). Returned unchanged when `s` already has `n` or more characters. `n` must be a non-negative integer; an empty `pad` is an error; a non-string `pad` leaves the expression unevaluated.

```epsil
padStart("42", 5, "0")
// ➔ "00042"
```

### parallel

MathJSON `Parallel` · `(any, any) -> expression`

- argument 1 — A line or a segment. Sample: `l`.
- argument 2 — The other line or segment. Sample: `m`.

Parallelism relation (`AB \parallel CD`) — opaque typed head; not evaluated.

```epsil
parallel(l, m)
// ➔ Parallel(l, m)
```

### parse

MathJSON `Parse` · `(string) any -> any`

- argument 1 — The LaTeX source; an empty string gives `Nothing`. Sample: `"x^2 + 1"`.

Parse a LaTeX string and evaluate to a corresponding expression

```epsil
parse(#"\frac{\pi}{2}"#)
```

### perpendicular

MathJSON `Perpendicular` · `(any, any) -> expression`

- argument 1 — A line or a segment. Sample: `l`.
- argument 2 — The other line or segment. Sample: `m`.

Perpendicularity relation (`AB \perp CD`) — opaque typed head; not evaluated.

```epsil
perpendicular(l, m)
// ➔ Perpendicular(l, m)
```

### Pipe

`(value, collection<expression<Rule>> | dictionary | expression<By> | expression<Rule> | function | set | tuple) -> unknown`

Pass a value to a function or rewrite a formula with rules.

A set tests membership or filters a sequence. A dictionary looks up one or more keys.

A tuple or nonempty dictionary of functions passes the whole input to each in order.

An unbound unit expression, or a unit written as a string literal (`"min"`), converts a quantity to that unit.

`Pipe(x, f)` calls `f(x)`. When `x` is a list and `f` takes one of its elements, the pipe applies `filter(x, f)` when `f` returns a boolean and `map(f, x)` otherwise.

A known rule stage matches the written formula, taking the value of a bare name or a preceding pipe. A dynamic stage takes the evaluated input.

```epsil
Pipe([3, 1, 2], sort)
// ➔ [1,2,3]
```

```epsil
16 |> sqrt
// ➔ 4
```

```epsil
1..20 |> isPrime
// ➔ [2,3,5,7,11,13,17,19]
```

### prescript

MathJSON `Prescript` · `(T, any, any) -> T where T`

- argument 1 — The base. Sample: `C`.
- argument 2 — The script on the lower left, or `Nothing`. Sample: `6`.
- argument 3 — The script on the upper left, or `Nothing`. Sample: `14`.

Scripts on the left of a base (`{}_{n}C_k`, `{}^{14}_{6}C`) — opaque typed head; not evaluated.

```epsil
prescript(C, 6, 14)
// ➔ Prescript(C, 6, 14)
```

```epsil
prescript(x, p, nothing)
// ➔ Prescript(x, p, nothing)
```

### prime

MathJSON `Prime` · `(T, integer?) -> T where T`

- argument 1 — The primed expression, often a function. Sample: `f`.
- argument 2 — The order of the derivative; by default, 1. Sample: `2`.

Derivative or prime notation (`f'`, `f^{(n)}`) — opaque typed head until a derivative library handler runs.

```epsil
prime(f)
// ➔ Prime(f)
```

### print

MathJSON `Print` · `(any*) console -> nothing`

- arguments 1, … — A value to print; a string prints its content, without the quotes. Sample: `"Hello"`.

Print the operands to the host console, separated by spaces and followed by a newline. String operands print their content (without quotes); other expressions print their text form, with a symbol written as its name, without quotes, and the booleans and the absence markers written `true`, `false`, `nothing` and `missing`, also inside a collection. Each list or range shows at most its first 100 elements, followed by `...` if more remain. Evaluates to `nothing`. On a host without a console, prints nothing. When the host denies console access, evaluates to a `capability-denied` error.

```epsil
print("Hello", 42)
```

### program

MathJSON `Program` · `(unknown*) -> unknown`

- arguments 1, … — A statement; a statement that gives an error does not stop the program. Sample: `x + 1`.

Evaluate a program in the caller scope, continuing after statement errors, and return the value of its last statement.

```epsil
program(error("boom"), 2 + 3)
// ➔ 5
```

### ProtocolDefault

constant `unknown`

Stands for the default value of a parameter in a call of a protocol member: the call receives the default that the selected requirement declares for that parameter.

```epsil
protocol Scaled { function scale(self: Self, by: real = 2, shift: real = 0) -> real }
type number is Scaled { function scale(self, by, shift) -> real { self * by + shift } }
scale(5, shift: 1)
```

### ProtocolMember

`(protocol: string, member: string, arguments: any*) -> unknown`

Invoke a protocol member on a value — the lowering of a QUALIFIED protocol call (`Comparable.compare(x, y)` or `x.(Comparable.compare)(y)` in Epsil, and `apply(field(Comparable, "compare"), x, y)`, which canonicalize to `ProtocolMember("Comparable", "compare", x, y)`). The first two operands name the protocol and the member; the rest are the call arguments. Dispatch is dynamic and restricted to the named protocol: the most specific conformance implementation for the runtime type of the first argument is invoked. Several equally specific implementations are `protocol-call-ambiguous`; none is `protocol-implementation-missing`; an argument whose type cannot decide the question leaves the call symbolic.

```epsil
protocol Negatable { function negated(self: Self) -> Self }
type number is Negatable { function negated(self) -> number { -self } }
Negatable.negated(5)
```

### ProtocolProperty

`(protocol: string, property: string, receiver: any, value: any?) -> unknown`

Read (or write) a protocol PROPERTY through a NAMED protocol — the lowering of the qualified field form `person.(Nameable.name)` (protocols design P6, amending the D16 field grammar). The first two operands name the protocol and the property; the third is the receiver. A fourth operand makes it a property STORE — the qualified write `person.(Nameable.name) = v` — which invokes the `set` accessor against the receiver, discards what it returns, and evaluates to the value assigned; a receiver that is not an object is `immutable-value-assignment`. Dispatch is dynamic and restricted to the named protocol: the most specific conformance implementation for the runtime type of the receiver is invoked.

```epsil
protocol Signed { readonly sign: string }
type number is Signed {
  get sign(self) -> string { if (self < 0) { "-" } else { "+" } }
}
let x = -12
x.(Signed.sign)
```

### quadrilateral

MathJSON `Quadrilateral` · `(any+) -> expression`

- arguments 1, … — A vertex of the quadrilateral. Sample: `A`.

Quadrilateral mark (`\square ABCD`) — opaque typed head; not evaluated.

```epsil
quadrilateral(A, B, C, D)
// ➔ Quadrilateral(A, B, C, D)
```

### random

MathJSON `Random` · `((collection<any> | set<real>)?) random -> any`

- argument 1 — The domain: a real is drawn from an interval, an element from a range or a finite non-empty collection; by default, a real in [0, 1). Sample: `1..6`.

Random(): non-deterministic real in [0, 1)

Random(Interval(a, b)): a real in [a, b) (endpoint markers ignored)

Random(Range(...)): an element of the range.

Random(xs): an element of the finite collection `xs`.

```epsil
random()
```

```epsil
random(1..6)
```

### randomChoice

MathJSON `RandomChoice` · `((T, k: number) random -> T where T: string) & ((collection<any> | set<real>, k: number) random -> list<any>)`

- argument 1 — The domain to draw from, as for `Random`; a string gives a string of its characters. Sample: `["a", "b", "c"]`.
- `k` — The number of draws, from 0 to 1,000,000; it may exceed the size of the domain. Sample: `5`.

RandomChoice(domain, k): a list of k independent draws from `domain`, with replacement. `k` may exceed the size of the domain — that is what replacement means. Choosing from a string yields a string.

```epsil
randomChoice(["a", "b", "c"], 5)
```

### randomExpression

MathJSON `RandomExpression` · `() entropy -> expression`

Generate a random expression.

```epsil
randomExpression()
```

### ReleaseHold

`(any) -> unknown`

Release an expression held by `Hold` In a value position, evaluate the released contents. In a quotation, including a replacement target or pattern, splice the contents without running them. A value without a wrapper is inserted unchanged.

```epsil
ReleaseHold(Hold(1 + 2))
// ➔ 3
```

### replaceAll

MathJSON `ReplaceAll` · `(any, (collection<expression<Rule> | nothing> | expression<Rule> | nothing)+) -> any`

- argument 1 — The expression in which to replace; it is evaluated after the replacement. Sample: `x^2 + x`.
- arguments 2, … — A rule, or a list of rules; all the rules are applied at once, in a single pass. Sample: `Rule(x, 3)`.

ReplaceAll(expr, rules): apply one or more replacement rules to `expr`, then evaluate the result (Mathematica `expr /. rules`).

Write `Rule(lhs, rhs)` here. LaTeX also accepts `lhs -> rhs` (parsed as `to`).

In Epsil, `->` builds a rule only as a pipe stage or in its rule list.

A stored key-value pair cannot supply a rule. Several rules may be given as extra arguments or as a `List`/`set` of rules; they are applied simultaneously in a single pass.

A rule whose left side is a sum or a product, with no term or factor that is a wildcard, also replaces some of the terms of a longer sum, or some of the factors of a longer product, and keeps the others, so `replaceAll(a*b*c, Rule(a*b, z))` is `c*z`. Each call replaces one group of terms or factors of a sum or product. A product that has a matrix factor keeps the order of its factors, so it is replaced whole only.

A single name supplies its value. Match a compound target as written, then evaluate the result. With `let k = [h^2, 3h]`, `replaceAll(k[2], Rule(h, 2))` gives `3h`.

Use `replaceAll(evaluate(k[2]), Rule(h, 2))` to match the value of the element and get `6`. Inside the target and the pattern, `evaluate` inserts a value and `ReleaseHold` splices quoted syntax before matching. A variable or computation can supply a rule or a finite collection of rules.

```epsil
replaceAll(x^2 + x, Rule(x, 3))
// ➔ 12
```

```epsil
replaceAll(a*b*c, Rule(a*b, z))
// ➔ c * z
```

### Rule

`(match: expression, replace: expression, predicate: function?) -> expression<Rule>`

Rule(match, replace, predicate): a pattern replacement rule.

In Epsil, `expr |> lhs -> rhs` means `expr |> Rule(lhs, rhs)`.

Use the call form for a guard or to store a rule.

Inside the pattern, `evaluate` inserts a value and `ReleaseHold` splices syntax once when the rule is built. The replacement waits for a match.

With a predicate, `replaceAll` replaces a match only when the predicate gives `True`. The predicate receives one argument for each named wildcard of `match`, in the order of their first occurrence; the capture of a sequence wildcard (`__x`) is a list. A predicate that is not decided (`x > 0` for an unknown `x`) does not replace.

When a sum or a product matches in several ways, `replaceAll` tries them until the predicate gives `True`: `_k * __v` matches `3 * b * c` with `3`, `b` or `c` for `_k`. It tries at most 10,000 matches, of the whole pattern or of a part of it: when it reaches this limit, the rule does not replace.

```epsil
replaceAll(x + y, Rule(x, 2))
// ➔ y + 2
```

```epsil
replaceAll(sin(1) + sin(2) + sin(3), Rule(sin(_x), 0, x => x > 1))
// ➔ sin(1)
```

### RuntimeError

`(expression<ErrorCode> | string) -> never`

Construct an error value when evaluated: the runtime counterpart of a written `Error(…)`, which is a static diagnostic node. Evaluates to `error(code)`.

```epsil
isError(RuntimeError("oops"))
// ➔ true
```

### Sequence

`function`

Ordered sequence of expressions.

```epsil
[0, Sequence(1, 2), 3]
// ➔ [0,1,2,3]
```

### Signature

`(symbol) -> nothing | string`

Return the signature string of an operator.

```epsil
Signature(stringRepeat)
// ➔ "(character | string, n: integer) -> string"
```

### simplify

MathJSON `Simplify` · `(any, assumptions: any?) -> expression`

- argument 1 — The expression to simplify. Sample: `sin(x)^2 + cos(x)^2`.
- `assumptions` — A boolean assumption, or a list of them, that holds during the simplification only. Sample: `x > 0`.

Simplify(expr): simplify an expression.

Simplify(expr, assumptions): simplify under one or more boolean assumptions (e.g. `x > 0`), or a `List`/`And` of them. The assumptions hold only for the duration of the simplification.

```epsil
simplify(sin(x)^2 + cos(x)^2)
// ➔ 1
```

```epsil
simplify(sqrt(x^2), x > 0)
// ➔ x
```

### solve

MathJSON `Solve` · `(any, any*) -> list`

- argument 1 — An equation, a bare expression read as `= 0`, a function of one variable, or a list of equations. Sample: `x^2 - 1 == 0`.
- arguments 2, … — The unknown, or a list of unknowns for a system; by default, the equation's single free variable. Sample: `x`.

Solve(equation, unknown): the list of solutions of an equation for the unknown. The equation may be an `Equal` expression or a bare expression (read as `= 0`), e.g. `solve(x^2 - 1 == 0, x)` or `solve(x^2 - 1, x)`.

The unknown may be omitted: it defaults to the equation's single free variable, or to `x` when there are several and one of them is `x`.

When no unknown can be chosen, Solve stays unevaluated.

A function of one variable supplies the unknown, so that `solve(t => t^2 - 4)` gives `[2, -2]`.

A bare first name supplies its value once, including a stored system.

A compound equation is literal. Use `evaluate(a)` to read a coefficient or `ReleaseHold(h)` to splice a held equation.

If a host function returns an error while reducing a coefficient, Solve stays unevaluated. An empty list means there are no solutions.

A solution outside the declared range of an unknown (`u: real<0..>`) or outside an assumption on it (`u > 0`) is removed, also for a system. When this is not decided, Solve stays unevaluated.

A solution whose domain or condition depends on a parameter is given with that condition: `solve([x == c, x > 1], x)` → `[If(1 < c, c)]`.

The Lambert forms `p(x)·b^q(x) = c`, with `p` and `q` linear in `x` or `p = a·x^m` and `q = g·x^n + d` (`m` divides `n`), are solved with `lambertW`: `solve(x·e^x == 2, x)` → `[lambertW(2)]`. For an unknown declared `real`, the roots are the principal branch `W₀` and, when `-1/e < z < 0` for the argument `z` of `W`, the branch `W₋₁`, the second real root; there is none for `z < -1/e`. For an unknown with no type, a linear `q` gives the family `lambertW(z, k)` for an integer `k`.

Solve([eq1, eq2, …], [x, y, …]): solve a system of equations; each solution is a tuple of values in the order of the variable list, e.g. Solve([x + y == 3, x - y == 1], [x, y]) → [(2, 1)].

Unknowns are literal names. Use `evaluate(vs)` to supply a symbol or list of symbols by value, or `[x, evaluate(v)]` to compute one name. A spread such as `[...vs, z]` reads the collection.

An equation that is a polynomial in `u = x^a`, for a real symbol or an exact constant `a` other than zero, is solved for `u`, then `x = u^(1/a)`: `solve(x^(2a) - 3x^a + 2 == 0, x)` → `[2^(1/a), 1]`.

This substitution gives a root `u` that is not positive only when `|a| ≥ 1` is known from the type or the assumptions of `a`; otherwise it does not apply. For an exponent that is not rational (a symbol, or a constant such as `π`), the roots are the principal values `u^(1/a)`: the other complex roots of `x^a = u` are not given.

```epsil
solve(x^2 - 1 == 0, x)
// ➔ [1,-1]
```

```epsil
solve(x * e^x == 2, x)
// ➔ [LambertW(2, ArbitraryInteger(1))]
```

```epsil
solve([x + y == 3, x - y == 1], [x, y])
// ➔ [(2, 1)]
```

```epsil
solve(x^(2a) - 3x^a + 2 == 0, x)
// ➔ [2^(1 / a),1]
```

### Spread

`(any) -> unknown`

Spread(t): splice the elements of the tuple or finite list `t` into the enclosing argument list (Epsil surface syntax: `f(...t)`).

A literal tuple or list splices at canonicalization; a symbolic argument is spliced by the enclosing call at evaluation (step 0 of the evaluate path), which re-validates the resulting arity.

```epsil
max(...(4, 9, 2))
// ➔ 9
```

### String

`(broadcastable<any>*) -> string`

A string created by joining its arguments. A string argument contributes its content; another argument its text form as `print` writes it, with a symbol written as its name and a boolean or an absence marker as `true`, `false`, `nothing` or `missing`.

```epsil
String("x", 2)
// ➔ "x2"
```

### stringCompare

MathJSON `StringCompare` · `(character | string, character | string) -> integer`

- argument 1 — The first string. Sample: `"apple"`.
- argument 2 — The second string. Sample: `"banana"`.

StringCompare(a, b): -1 when `a` sorts before `b`, 0 when they are equal, 1 when `a` sorts after `b`. The order compares Unicode scalar sequences code point by code point (NOT UTF-16 code units, which would sort astral characters below U+E000..U+FFFF).

```epsil
stringCompare("apple", "banana")
// ➔ -1
```

### stringFrom

MathJSON `StringFrom` · `(any, format: string?) -> string`

- argument 1 — The value to convert; with no format, an integer or a list of integers is read as Unicode scalar values. Sample: `65`.
- `format` — The format: `"default"`, `"unicode-scalars"`, `"utf-8"` or `"utf-16"`; another name is an `expected-value` error. Sample: `"utf-8"`.

StringFrom(value, format?): create a string from `value`. With no format, a number or a list of numbers is read as Unicode scalar values (`stringFrom(65)` is `"A"`), and any other value is printed (`stringFrom(True)` is `"True"`). The formats are `"default"` (print the value), `"unicode-scalars"`, `"utf-8"` and `"utf-16"`; another format name is an `expected-value` error.

```epsil
stringFrom(65)
// ➔ "A"
```

```epsil
stringFrom([72, 105])
// ➔ "Hi"
```

### stringJoin

MathJSON `StringJoin` · `(list<character | string>, separator: (character | string)?) -> string`

- argument 1 — The finite list of strings or characters to join; an empty list gives `""`. Sample: `["a", "b", "c"]`.
- `separator` — The text placed between consecutive elements; by default, none. Sample: `"-"`.

StringJoin(xs): join the elements of the finite list `xs` (strings or characters), in order, into a string. A string, a set or a tuple is an `incompatible-type` error: to join the characters of a string `s`, write StringJoin(Characters(s), sep).

StringJoin(xs, sep): the same, with `sep` between consecutive elements. The inverse of StringSplit. An empty list joins to "", a one-element list to that element. An element that cannot be text, such as a number, is an `incompatible-type` error; an element that may still be text, or a non-finite list, leaves the expression unevaluated. For variadic concatenation use Join(a, b, …) or string interpolation.

```epsil
stringJoin(["a", "b", "c"], "-")
// ➔ "a-b-c"
```

### stringRepeat

MathJSON `StringRepeat` · `(character | string, n: integer) -> string`

- argument 1 — The string to repeat. Sample: `"ab"`.
- `n` — The number of copies, a non-negative integer; 0 gives `""`. Sample: `3`.

StringRepeat(s, n): `n` copies of the string `s`, concatenated. StringRepeat(s, 0) is "". A negative or non-integer `n` is an error.

```epsil
stringRepeat("ab", 3)
// ➔ "ababab"
```

### stringReplace

MathJSON `StringReplace` · `((character | string, character | string, character | string, count: integer?) -> string) & ((character | string, regexp, character | string, count: integer?) -> string) & ((character | string, regexp, function, count: integer?) -> string)`

- argument 1 — The string in which to replace. Sample: `"banana"`.
- argument 2 — The text to find, which must not be empty, or a regular expression. Sample: `"a"`.
- argument 3 — The replacement text, empty to delete, or, with a regular expression, a function of the match record that returns it. Sample: `"o"`.
- `count` — The largest number of occurrences to replace, from the left, a positive integer; by default, all of them. Sample: `1`.

StringReplace(s, target, replacement): replace every non-overlapping occurrence of `target` in `s`, scanning left to right over whole characters.

StringReplace(s, target, replacement, count): replace at most `count` occurrences, from the left. An empty `target` is an error (the "insert at every boundary" behavior is deliberately not inherited); an empty `replacement` means deletion. `count` must be a positive integer.

StringReplace(s, pattern, replacement, count?): `target` may be a regular expression, matched with the host dialect. `$1`-style templates are NOT expanded in `replacement`.

StringReplace(s, pattern, f, count?): `replacement` may be a function, called with the same match record StringMatch returns, so each replacement can be computed from its captures.

```epsil
stringReplace("banana", "a", "o")
// ➔ "bonono"
```

```epsil
stringReplace("banana", "a", "o", 1)
// ➔ "bonana"
```

### stringSplit

MathJSON `StringSplit` · `((character | string, (character | string)?) -> list<string>) & ((character | string, regexp) -> list<string>)`

- argument 1 — The string to split. Sample: `"a,b,c"`.
- argument 2 — The separator string, with the empty parts kept, or a regular expression; an empty separator splits into characters, and by default the split is on runs of whitespace. Sample: `","`.

StringSplit(s): split a string on runs of whitespace (the Unicode White_Space code points), dropping empty parts.

StringSplit(s, sep): split a string on the separator string `sep` (empty parts are kept). An empty separator splits into user-perceived characters (grapheme clusters), like Characters. A non-string argument leaves the expression unevaluated.

StringSplit(s, pattern): split on each match of a regular expression, with the host dialect's own semantics — including splitting at a zero-width match. Captures are not interleaved into the result; use StringMatchAll for those.

```epsil
stringSplit("a,b,c", ",")
// ➔ ["a","b","c"]
```

```epsil
stringSplit("  one two  three ")
// ➔ ["one","two","three"]
```

### Subscript

`(collection<any>, any) -> any`

Subscript notation for indexing or compound symbols.

```epsil
Subscript([10, 20, 30], 2)
// ➔ 20
```

### Subtype

`(subtype: string | type, supertype: string | type) -> boolean`

True iff the FIRST operand is a subtype of the second — `Subtype("integer", "number")` is `True`, `Subtype("number", "integer")` is `False`. This is the same compatibility relation annotations and signatures use. Operands are type values or type text; a quantified (`where`) type is not comparable and errors.

```epsil
Subtype("integer", "number")
// ➔ true
```

### symbol

MathJSON `Symbol` · `(broadcastable<any>*) -> unknown`

Construct a new symbol with a name formed by concatenating the arguments: the text of a string, the digits of an integer. An argument that is a symbol gives its value when that value is a string, or an integer after the first argument, and its own name otherwise. The value is the value of the new symbol, as for the name written out: with `x = 5` and `nm = "x"`, `symbol(nm) + 1` is 6. In the formula of `D`, `integrate`, `limit`, `series`, `solve` or `jacobianMatrix`, the new symbol stays a symbol and its value does not apply, also as a coefficient and inside an `evaluate` of the formula

```epsil
symbol("x", 2)
// ➔ x2
```

### tail

MathJSON `Tail` · `(any) -> collection`

- argument 1 — The expression whose operands are returned; an expression with no operands gives `Nothing`. Sample: `max(a, b, c)`.

Return the tail of an expression, the operands of the expression.

The expression is read as written, without evaluating it: the tail of a call is its arguments, not the operands of its value. Each operand is then evaluated, as an argument of a call is. A variable stands for the value it holds. To read the operands of the value of a call, store the value in a variable first.

```epsil
[tail(max(a, b, c))]
// ➔ [a,b,c]
```

### Text

`(any*) -> string`

A sequence of strings, annotated expressions and other Text expressions

```epsil
Text("Total: ", 42)
// ➔ "Total: 42"
```

### timing

MathJSON `Timing` · `(value, repeat: integer?) -> tuple<number, value>`

- argument 1 — The expression to evaluate and time. Sample: `2 + 2`.
- `repeat` — The number of evaluations; a count below 3 counts as 3, and the fastest and the slowest are dropped from the mean. Sample: `10`.

`timing(expr)` evaluates `expr` and returns a pair: the time the evaluation took, in microseconds, then the value; read them as `timing(expr)[1]` and `timing(expr)[2]`. `timing(expr, n)` evaluates `expr` n times (at least 3), drops the fastest and the slowest run, and returns the mean time of the others

```epsil
timing(2 + 2)[2]
// ➔ 4
```

### to

MathJSON `To` · `(any, any) -> nothing`

- argument 1 — The left side of the arrow. Sample: `x`.
- argument 2 — The right side of the arrow. Sample: `3`.

Action arrow / mapping (`a \to b`) — opaque typed head.

```epsil
replaceAll(x^2 + x, to(x, 3))
// ➔ 12
```

### toLowerCase

MathJSON `ToLowerCase` · `(broadcastable<character | string>) -> string`

- argument 1 — The string to convert. Sample: `"Hello World"`.

ToLowerCase(s): the string `s` mapped to lower case using the Unicode default (locale-independent) mappings.

```epsil
toLowerCase("Hello World")
// ➔ "hello world"
```

### toUpperCase

MathJSON `ToUpperCase` · `(broadcastable<character | string>) -> string`

- argument 1 — The string to convert. Sample: `"straße"`.

ToUpperCase(s): the string `s` mapped to upper case using the Unicode default (locale-independent) mappings. The character count can change ("ß" uppercases to "SS").

```epsil
toUpperCase("straße")
// ➔ "STRASSE"
```

### triangle

MathJSON `Triangle` · `(any+) -> expression`

- arguments 1, … — A vertex of the triangle. Sample: `A`.

Triangle primitive — opaque typed head.

```epsil
triangle(A, B, C)
// ➔ Triangle(A, B, C)
```

### trim

MathJSON `Trim` · `(broadcastable<character | string>, chars: (character | collection<character | string> | string)?) -> string`

- argument 1 — The string to trim. Sample: `"  hi  "`.
- `chars` — The characters to remove at both ends, as a character, a string or a collection of them; by default, whitespace. Sample: `"-"`.

Trim(s): remove leading and trailing whitespace (the Unicode White_Space characters).

Trim(s, chars): remove leading and trailing characters that belong to `chars` — a SET of characters, given as a character, a string (meaning the set of that string's characters) or a collection whose elements each contribute their own characters.

```epsil
trim("  hi  ")
// ➔ "hi"
```

```epsil
trim("--hi--", "-")
// ➔ "hi"
```

### trimEnd

MathJSON `TrimEnd` · `(broadcastable<character | string>, chars: (character | collection<character | string> | string)?) -> string`

- argument 1 — The string to trim. Sample: `"  hi  "`.
- `chars` — The characters to remove at the end, as a character, a string or a collection of them; by default, whitespace. Sample: `"-"`.

TrimEnd(s): remove trailing whitespace (the Unicode White_Space characters).

TrimEnd(s, chars): remove trailing characters that belong to `chars` — a SET of characters, as for Trim.

```epsil
trimEnd("hi!!", "!")
// ➔ "hi"
```

### trimStart

MathJSON `TrimStart` · `(broadcastable<character | string>, chars: (character | collection<character | string> | string)?) -> string`

- argument 1 — The string to trim. Sample: `"  hi  "`.
- `chars` — The characters to remove at the start, as a character, a string or a collection of them; by default, whitespace. Sample: `"-"`.

TrimStart(s): remove leading whitespace (the Unicode White_Space characters).

TrimStart(s, chars): remove leading characters that belong to `chars` — a SET of characters, as for Trim.

```epsil
trimStart("007", "0")
// ➔ "7"
```

### type

MathJSON `Type` · `(any) -> type`

- argument 1 — The expression whose static type is returned; it is not evaluated. Sample: `[1, 2, 3]`.

The STATIC type of an expression, as a type value: `type("hi")` is `TypeFrom("string")`. The observer does not evaluate its operand, except a name with no declared type, which gives the widened type of the value it holds. Recover the text with `stringFrom(type(x))`; in a string interpolation a type value renders as its text directly. BREAKING (2026-08-19, ruling R3 of `docs/TYPE-SYSTEM.md`): the result used to be a STRING, and `type(x) == "some text"` is now always `False` — use `x is T`, `Subtype(type(x), u)`, or compare `stringFrom` text.

```epsil
type("hi")
// ➔ TypeFrom("string")
```

```epsil
type([1, 2, 3])
// ➔ TypeFrom("vector<integer^3>")
```

### typeFrom

MathJSON `TypeFrom` · `(text: string) -> type`

- `text` — The text of the type; an unknown type name is an error. Sample: `"list<integer>"`.

A type expression as a first-class value, constructed from its text: `TypeFrom("list<integer>")`. The value SETTLES at construction — the text is parsed, reduced, and stored back as its canonical form — so two values built from equivalent spellings (`"integer|real"`, `"real|integer"`) are the same value. `==` between two type values is mutual subtyping (it also equates an alias with its body); `==` between a type value and anything else, a string included, is `False`. Construction never touches the type registry: a forward reference (`type X`) or an unknown name is an error, not a registration.

```epsil
TypeFrom("integer | real") == TypeFrom("real")
// ➔ true
```

### Typed

`(any, string | symbol) -> unknown`

Ascribe a type to an expression. The type is asserted for the type system. At evaluation, a concrete value that does not conform to the type is an `incompatible-type` error; any other value is returned unchanged. Used to annotate `Function` literal parameters and return types.

```epsil
Typed(2 + 3, "integer")
// ➔ 5
```

### Unevaluated

`(any) -> unknown`

Prevent an expression from being evaluated

### unicodeScalars

MathJSON `UnicodeScalars` · `(broadcastable<character | string>) -> list<integer>`

- argument 1 — The string to decompose. Sample: `"A😀"`.

A collection of Unicode scalars from a string, same as UTF-32

```epsil
unicodeScalars("A😀")
// ➔ [65,128512]
```

### utf16

MathJSON `Utf16` · `(broadcastable<character | string>) -> list<integer>`

- argument 1 — The string to encode. Sample: `"A😀"`.

A collection of UTF-16 code units from a string.

```epsil
utf16("A😀")
// ➔ [65,55357,56832]
```

### utf8

MathJSON `Utf8` · `(broadcastable<character | string>) -> list<integer>`

- argument 1 — The string to encode. Sample: `"A€"`.

A collection of UTF-8 code units from a string.

```epsil
utf8("A€")
// ➔ [65,226,130,172]
```

### Wildcard

`(symbol) -> symbol`

Single-expression pattern wildcard.

```epsil
Wildcard(x)
// ➔ _x
```

### WildcardOptionalSequence

`(symbol) -> symbol`

Pattern wildcard matching zero or more expressions.

```epsil
WildcardOptionalSequence(x)
// ➔ ___x
```

### WildcardSequence

`(symbol) -> symbol`

Pattern wildcard matching one or more expressions.

```epsil
WildcardSequence(x)
// ➔ __x
```

### withRandomSeed

MathJSON `WithRandomSeed` · `(seed: real | string, body: any) -> expression`

- `seed` — The seed: a finite real or a string; the same seed gives the same draws. Sample: `42`.
- `body` — The expression to evaluate, held until the seed frame exists. Sample: `random(1..6)`.

WithRandomSeed(seed, body): evaluate `body` with a random seed frame seeded by `seed` (a finite real or a string). The block replays identically, while repeated draws WITHIN the frame differ (the n-th draw is hash(seed, n)).

Scoping is dynamic: the frame is active through user-function calls, not just lexically inside `body`. Frames nest and the innermost wins.

Counters are per-frame, so a nested frame does not perturb its parent's subsequent draws.

Outside any frame, draws are live (non-deterministic).

A lazy collection (a comprehension, a `map`) draws when it is read, which can be after the frame has ended: read it inside the frame to replay it, `withRandomSeed(42, listFrom([random(1..6) for k in 1..5]))`.

```epsil
withRandomSeed(42, [random(1..6), random(1..6), random(1..6)])
// ➔ [5,3,5]
```
