---
title: Epsil Literals
sidebar_label: Literals
slug: /epsil/literals/
description: "Literal forms in Epsil: symbol names and the Unicode UAX31 profile they follow, numbers, strings, collections, and $…$ LaTeX islands."
hide_title: true
date: Last Modified
---
# Literals

## Symbols

**Symbols** are names that identify variables, constants and functions. A
symbol name follows a profile of
[Unicode UAX31](https://unicode.org/reports/tr31/) — a letter or underscore
followed by letters, digits and underscores, drawn from the Unicode
recommended scripts (emoji are also allowed). The prohibited characters below
can never appear in a symbol name.

Symbol names are compared after
[Unicode NFC normalization](http://www.macchiato.com/unicode/nfc-faq), so `Å`
written as **U+00C5 LATIN CAPITAL LETTER A WITH RING ABOVE** and as
**U+0041 LATIN CAPITAL LETTER A** followed by **U+030A COMBINING RING ABOVE**
are the same symbol.

### Prohibited Symbol Characters

The name of a symbol cannot contain any of the following characters:

- **U+0000** to **U+0020**
- **U+0022 QUOTATION MARK**: **`"`**
- **U+0060 GRAVE ACCENT** backtick : **`` ` ``**
- **U+2028 LINE SEPARATOR**
- **U+2029 PARAGRAPH SEPARATOR**
- **U+FEFF BYTE ORDER MARK**
- **U+FFFE** Invalid Byte Order Mark

In addition, the first character of a symbol cannot be:

- **U+0021 EXCLAMATION MARK** : **`!`**
- **U+0023 NUMBER SIGN** : **`#`**
- **U+0024 DOLLAR SIGN** : **`$`**
- **U+0025 PERCENT** : **`%`**
- **U+0026 AMPERSAND** : **`&`**
- **U+0027 APOSTROPHE** : **`'`**
- **U+0028 LEFT PARENTHESIS** : **`(`**
- **U+0029 RIGHT PARENTHESIS** : **`)`**
- **U+002E FULL STOP** : **`.`**
- **U+003A COLON** : **`:`**
- **U+003C LESS THAN SIGN** : **`<`**
- **U+003F QUESTION MARK** : **`?`**
- **U+0040 COMMERCIAL AT** : **`@`**
- **U+005B LEFT SQUARE BRACKET** : **`[`**
- **U+005D RIGHT SQUARE BRACKET** : **`]`**
- **U+005E CIRCUMFLEX ACCENT** : **`^`**
- **U+007B LEFT CURLY BRACKET** : **`{`**
- **U+007D RIGHT CURLY BRACKET** : **`}`**
- **U+007E TILDE** : **`~`**

### Verbatim Form

The Verbatim Form must be used if the symbol name is a word the grammar
claims.

**Words the grammar claims** — the only ones a plain symbol may not spell —
are the literals `true`, `false`, `Infinity`, `oo`, `NaN`, `Indeterminate`, and the active
keywords and word operators `and`, `not`, `or`, `break`, `const`, `continue`, `do`, `else`,
`export`, `for`, `function`, `if`, `import`, `in`, `match`, `protocol`, `while`.

To keep a name that now spells an operator, enclose it in backticks,
as in ``let `and` = 2``.

Every other reserved word listed below is an ordinary identifier today: it can
name a binding, be assigned to, be a `=>` parameter, and be called. The words
are listed because the language reserves the right to claim them later, and
because a future construct that can be recognized contextually — as `type`,
`alias` and `hold` already are — will not need to claim them at all. `from` and
`as` are such contextual words today: they are keywords only in an `import` or
`export` statement (`from "./geometry.epsil" import area as a`), and so is
`all`, which is not a reserved word. Prefer not to use the reserved words as
names.

**Reserved words** are: `abstract`, `at`, `and`, `as`, `async`, `assert`,
`await`, `begin`, `break`, `case`, `catch`, `class`, `const`, `continue`,
`debugger`, `default`, `delete`, `dynamic`, `do`, `each`, `else`, `end`,
`export`, `extern`, `false`, `finally`, `for`, `from`, `function`, `generator`,
`get`, `global`, `goto`, `if`, `in`, `Indeterminate`, `Infinity`, `inline`, `inout`, `interface`,
`internal`, `import`, `iterator`, `label`, `lazy`, `local`, `loop`, `match`,
`module`, `mutable`,
`namespace`, `NaN`, `native`, `new`, `not`, `of`, `on`, `oo`, `optional`, `or`, `package`,
`private`, `protected`, `protocol`, `public`, `repeat`, `return`,
`self`, `set`, `static`, `super`, `switch`, `this`, `throw`, `to`, `true`,
`try`, `union`, `until`, `using`, `var`, `variant`, `warn`, `when`,
`while`, `with`, `xor`, `yield`.

**To write a symbol with the _Verbatim Form_** , put a backtick **`` ` ``**
(**U+0060 GRAVE ACCENT**) before and after its name.

The characters between the two backticks are taken literally: no escape
sequences are applied. The name must still be a valid symbol name — the
Verbatim Form does not allow names that would otherwise be invalid, such as
names containing whitespace, a backslash, or characters with the
**Pattern_Syntax** Unicode property (`+`, `<`, `|`, ...).

Since the name cannot include a line break, a verbatim symbol must open and
close on the same line.

```epsil
`new`
`while`
```

## Numbers

Numbers can be written as:

- A decimal number, with no prefix
- A binary number, with a `0b` prefix
- A hexadecimal number, with a `0x` prefix

**Decimal digits** include **U+0030** to **U+0039** (0-9) and **U+FF10** to
**U+FF19** (**FULLWIDTH DIGIT ZERO** to **FULLWIDTH DIGIT NINE**).

Hexadecimal digits include decimal digits and **a** to **f** and **A** to **F**.

Decimal floating point numbers can include an exponent indicated by an uppercase
or lowercase letter `e`. This exponent is a power of 10. The value of the
exponent is a decimal integer.

Hexadecimal floats **must** have an exponent, indicated by an uppercase or
lowercase `p`. This exponent is a power of 2. The value of the exponent is a
decimal integer.

- `1.25e2` means $$1.25 \times 10^2$$, or $$125.0$$.
- `1.25e-2` means $$1.25 \times 10^{-2}$$, or $$0.0125$$.
- `0xFp2` means $$15 \times 2^2$$, or $$60$$.
- `0xFp-2` means $$15 \times 2^{-2}$$, or $$3.75$$.

A number literal is **exact** or a **float** by the way it is written, not by
its value:

- A literal with no fraction part and no negative exponent is an exact
  integer. This includes an exponent form: `1e3` is the exact integer `1000`,
  as `1*^3` is in Mathematica, and `0xFp2` is the exact integer `60`.
- A literal with a fraction part is a float, even when the fraction is zero:
  `1.0`, `125.0` and `1.5e3` (the float `1500.0`) are floats.
- A literal with a negative exponent is a float: `1e-3` is the float `0.001`,
  and `0xFp-2` is the float `3.75`. For the exact value, write a fraction:
  `1/1000`.

A float operand makes the result of an arithmetic operation a float, and an
exact one keeps it exact (see [Evaluation](/epsil/evaluation/)). The MathJSON
of a large exact integer uses the same exponent form (`{"num": "1e+30"}` for
$$10^{30}$$), and reading that form as exact keeps the integer exact through
a MathJSON round trip.

:::info

The hexadecimal float format is documented in
[the C99 standard](http://www.open-std.org/jtc1/sc22/wg14/www/docs/n1256.pdf)
(p.57-58).

:::

Numeric literals can contain extra formatting to make them easier to read. Both
integers and floats can be padded with extra zeros and can contain underscores
to help with readability. Neither type of formatting affects the underlying
value of the literal.

```epsil
+03.14_15_92_65
```

## Quantities

A number followed by one or more spaces or tabs and a unit is a
quantity. Keep the unit on the same line. A comment cannot take the
place of the space. Unit names are case-sensitive. Common names and
abbreviations work too, including `2 inches`, `60 mph` and `1 rpm`.
Unit symbols use the same Unicode NFC normalization as other names.
For example, both `1 Ω` and `1 Ω` denote one ohm.

```epsil
unitConvert(36 km/h, "m/s")
// ➔ 10 m/s
```

Keep the operators inside a unit together. `2 m^2` gives two square
metres and `(2 m)^2` gives four. A name that follows the number
directly is a multiplier. An unknown unit, as in `2 x`, gives an
`unknown-unit` diagnostic.

The space selects the unit even when a local variable has the same
name. After `let m = 3`, `2 m` still means two metres. Write `2 * m`
or `2m` to multiply by the variable and get `6`.

The magnitude is a single number. Write `1e3 m` or `quantity(10^3, "m")`
for a thousand metres. In `1/2 m` the entire quantity `2 m` is the
divisor. Write `0.5 m` or `quantity(1/2, m)` for half a metre.

A leading minus on a temperature reading belongs to the number.
A temperature difference changes the reading by the same amount
above and below zero.

```epsil
-10 degC + 5 deltaK
// ➔ -5 degC
```

See [Writing a unit](/epsil/reference/units/#writing-a-unit) for products,
quotients and the `quantity` function.

## Strings

### Single Line String

A single-line string is delimited by a `"` character (**U+0022 QUOTATION
MARK**).

A single-line string cannot include an unescaped `"` (**U+0022 QUOTATION
MARK**), an unescaped backslash `\` (**U+005C REVERSE SOLIDUS**), or an
unescaped **new line character** (**U+00A LINE FEED**, **U+00D CARRIAGE
RETURN**, **U+2028 LINE SEPARATOR** or **U+2029 PARAGRAPH SEPARATOR**).

### Escape Sequence

Inside a string, backslash `\` (**U+005C REVERSE SOLIDUS**) is the escape
character:

- `\{` and `\}` are literal braces
- `\0` is the NULL character (**U+0000**)
- `\\` is a backslash character
- `\'` is a single quote character
- `\"` is a quotation mark
- `\b` is a backspace character
- `\f` is a form-feed character
- `\s` is a space character
- `\t` is a tab character
- `\n` is a line feed character
- `\r` is a carriage return character
- `\u0061` is the Unicode character **U+0061 LATIN SMALL LETTER A**. In this
  form, the `\u` must be followed by exactly 4 hex-digits.
- `\u{61}` is the Unicode character **U+0061 LATIN SMALL LETTER A**. In this
  form, a string of 1 to 8 hex-digits must be included between `\u{` and `}`.

### Multi-line String Literals

A multiline string is delimited by `"""` (three quotation marks).

```epsil
let message = """
    Epsil supports
    multiline strings.
    """
```

A multiline string can contain `"` or new line characters. It can't contain an
unescaped sequence of `"""`.

Only spaces or tabs may follow the opening `"""` on its line. The line break
after the delimiter is not part of the string.

The line break before the `"""` that ends the literal is also not part of the
string. To make a multiline string literal that begins or ends with a line feed,
write a blank line as its first or last line.

A multiline string literal can be indented using any combination of spaces and
tabs; this indentation isn’t included in the string. The `"""` that ends the
literal determines the indentation: Every nonblank line in the literal must
begin with exactly the same indentation that appears before the closing `"""`;
there’s no conversion between tabs and spaces. You can include additional spaces
and tabs after that indentation; those spaces and tabs appear in the string.

Line breaks in a multiline string literal are normalized to use the line feed
character. Even if your source file has a mix of carriage returns and line
feeds, all of the line breaks in the string will be the same.

If a line of a multiline string ends with a `\` character, the next line is
considered a continuation and the string will include neither the `\` nor the
new line characters. Any whitespace between the backslash and the line break is
also omitted. This continuation form applies only to ordinary multiline strings.

```epsil
let hello = """
Hello \
World
""" // Same as "Hello World"
```

```epsil
let hello2 = """
Hello
World
""" // Same as "Hello\nWorld"

let hello3 = """
    Hello
    World
    """ // Same as "Hello\nWorld"
```

If there is some whitespace before the final `"""`, this whitespace will be
excluded from all the lines before it.

### Interpolated Strings

In a single-line or multiline string, enclose an expression in braces
to insert its value. Keep each expression on one line. It can include nested strings and balanced
braces. Write `\{` and `\}` for literal braces, or use an extended string
such as `#"x^{2}"#`. The old `\(expression)` spelling is a syntax error.
The editor offers a fix to replace the delimiters.

```epsil
"1 2 3"
"1 2 {"3"}"
"1 2 {3}"
"1 2 {1 + 2}"
```

### Extended String Literal

An extended (raw) string keeps backslashes and braces as written. It has
no escape sequences, interpolation or line continuation. Put one or more
`#` characters before the opening quote and the same number after the closing
quote. With one quote at each end, the string must fit on one line.

```epsil
#"There is no escaping now"#
#"Using "quotation marks" and \ without escaping"#
##"As many # as one needs"##
```

For several lines of literal text, put `#"""` at the end of the opening
line and `"""#` on the closing line. The indentation and line breaks follow
the [multiline string rules](#multi-line-string-literals). A backslash at
the end of a line stays in the string along with the line break.

```epsil
let formula = #"""
  \frac{a}{b}
  x^{n + 1}
  """#
formula
```

To include `"""#` in the text, use `##"""` and `"""##` as the delimiters.

## LaTeX Islands

A `$…$` island is a primary expression whose contents are LaTeX rather than
Epsil. The text between the delimiters is read by a LaTeX parser and the result
takes the island's place, composing with the surrounding expression like any
other primary — so this is `2 × ½`:

```epsil
2 * $\frac{1}{2}$
```

### Delimiters

- Islands do not nest: the first unescaped `$` after the opening `$` closes
  the island.
- `\$` inside an island is an escaped literal `$` character, not a
  delimiter.
- An unterminated island (no closing `$` before the end of input) is a
  parse error.

### Variables

An island reads the variables of the program. A variable that holds a number or a
quantity is a factor before a parenthesis, as in a paper:

```epsil
let A = 2
let T = 3
$A (T^4 - 1)$
// ➔ 160
```

A variable that holds a function is called: after `let F = (x) => x + 1`,
`$F(2)$` is 3. A capital letter that is a parameter with no type is also called.
Give it a type (`A: number`), or write the product with `\cdot`. See
[Strings and LaTeX islands](/epsil/implementation/#strings-and-latex-islands)
for the values that an island recognizes.

A subscript on a list is an index, and a subscript on a function is its argument:

```epsil
let x = [5, 6, 7]
$x_1 + x_3$
// ➔ 12
```

When the program has a variable `x_1`, `$x_1$` is that variable.

A Greek letter that is a variable is written with the command of the same name.
The program can write the letter as a character or as a word:

```epsil
let θ₀ = 0.5
let varepsilon = 0.8
let gamma = 1.4
[$2\theta_0$, $\varepsilon + 1$, $2\gamma$]
// ➔ [1, 1.8, 2.8]
```

`θ` and `theta` are two names in a program. When both are variables, `\theta` is
the one of the innermost scope, and `theta` when they are in the same scope.

With no variable of the same name, `\gamma` is Euler's constant, `\varphi` is the
golden ratio and `\zeta` is the zeta function. `\pi` is always the constant. A
variable `φ` is written `\phi` or `\varphi`.

### Dialect

The LaTeX dialect accepted inside an island is whatever the host's LaTeX parser
accepts — Epsil does not define or restrict it. In practice this is the Compute
Engine's LaTeX parser. The parser is not built into the language: a function
that runs or reads a program with an engine (`executeEpsil`, `checkEpsil`, the
editor functions) uses the host's `parseLatex` option, or else the LaTeX syntax
of the engine. A parse with no parser (`parseEpsil` without `parseLatex`, or an
engine of the core-only entry, which has no LaTeX syntax) turns every island
into a `latex-parsing-unavailable` diagnostic. See
[Strings and LaTeX islands](/epsil/implementation/#strings-and-latex-islands)
for how a host wires one up.

### Why `$` is prohibited as a symbol's first character {#why-dollar-is-prohibited}

`$` cannot start an Epsil symbol name (see
[Prohibited Symbol Characters](#prohibited-symbol-characters) above). This is
what keeps the lexer unambiguous: seeing a `$` at the start of a primary
always means "LaTeX island begins here," never "symbol reference."

