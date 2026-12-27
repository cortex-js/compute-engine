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
