---
title: Epsil Syntax
sidebar_label: Syntax
slug: /epsil/syntax/
description: "The complete Epsil grammar: the notation used for productions, and the syntactic categories covering expressions, statements, literals and operators."
hide_title: true
date: Last Modified
---
# Epsil Syntax

## Notation

In the grammar below, the following notation is used:

- An arrow (→) marks grammar productions and can be read as "can consist of"
- Syntactic categories are written in lowercase italic (_newline_) on both sides
  of a production rule.
- Placeholders for recursive syntactic categories are indicated by _···_.
- Literal words and punctuation are indicated in bold (**+**) or as a Unicode
  codepoint (U+00A0) or as a Unicode codepoint range (U+2000-U+200A).
- Alternatives are indicated by a vertical bar (|)
- Optional elements are indicated in square brackets
- Elements that can repeat 1 or more times are indicated by a trailing plus sign
- Elements that can repeat 0 or more times are indicated by a trailing star sign
- Elements that can repeat 0 or more times, separated by a another element are
  indicated with a trailing hash sign, followed by the separator. If no
  separator is provided, the comma (,) is implied.

## Grammar overview

The productions below describe the source forms accepted by the current
parser. The Unicode identifier rules are described under
[Symbols](/epsil/literals/#symbols), and the type following a `:` or return
arrow is parsed using the
[Compute Engine type language](/compute-engine/guides/types/). Detailed
`match` patterns are documented under
[Control Flow](/epsil/control-flow/#match).

_quoted-text-item_ → U+0000-U+0009 U+000B-U+000C U+000E-U+0021 U+0023-U+2027
U+202A-U+D7FF | U+E000-U+10FFFF

_linebreak_ → (U+000A \[U+000D\]) | U+000D | U+2028 | U+2029

_unicode-char_ → _quoted-text-item_ | _linebreak_ | U+0022

_pattern-syntax_ → U+0021-U+002F | U+003A-U+0040 | U+005b-U+005E | U+0060 |
U+007b-U+007e | U+00A1-U+00A7 | U+00A9 | U+00AB-U+00AC | U+00AE | U+00B0-U+00B1
| U+00B6 | U+00BB | U+00BF | U+00D7 | U+00F7 | U+2010-U+203E | U+2041-U+2053 |
U+2190-U+2775 | U+2794-U+27EF | U+3001-U+3003 | U+3008-U+3020 | U+3030 | U+FD3E
| U+FD3F | U+FE45 | U+FE46

_inline-space_ → U+0009 | U+0020

_pattern-whitespace_ → _inline-space_ | U+000A | U+000B | U+000C | U+000D |
U+0085 | U+200E | U+200F | U+2028 | U+2029

_whitespace_ → _pattern-whitespace_ | U+0000 | U+00A0 | U+1680 | U+180E |
U+2000-U+200A | U+202f | U+205f | U+3000

_line-comment_ → **`//`** (_unicode-char_)\* _linebreak_)

_block-comment_ → **`/*`** (((_unicode-char_)\* _linebreak_)) | _block-comment_)
**`*/`**

_digit_ → U+0030-U+0039 | U+FF10-U+FF19

_hex-digit_ → _digit_ | U+0041-U+0046 | U+0061-U+0066 | U+FF21-FF26 |
U+FF41-U+FF46

_binary-digit_ → U+0030 | U+0031 | U+FF10 | U+FF11

_numerical-constant_ → **`NaN`** | **`Infinity`** | **`+Infinity`** |
**`-Infinity`** | **`oo`** | **`+oo`** | **`-oo`**

(`oo` is an input alias for `Infinity`; the serializer always emits the
canonical `Infinity` spelling.)

_base-10-exponent_ → (**`e`** | **`E`**) \[_sign_\](_digit_)+

_base-2-exponent_ → (**`p`** | **`P`**) \[_sign_\](_digit_)+

_exponent_ → _base-10-exponent_ | _base-2-exponent_

_binary-number_ → **`0b`** (_binary-digit_)+ \[**`.`** (_binary-digit_)+
\]\[_exponent_\]

_hexadecimal-number_ → **`0x`** (_hex-digit_)+ \[**`.`** (_hex-digit_)+
\]\[_base-2-exponent_\]

_decimal-number_ → (_digit_)+ \[**`.`** (_digit_)+ \]\[_exponent_\]

The digit runs of a number literal may contain **`_`** grouping separators
(`1_000`, `0xFF_FF`); an underscore is ignored and never begins or ends a
run. A _hexadecimal-number_ takes only a _base-2-exponent_ because `e` and
`E` are hexadecimal digits, so they cannot double as an exponent marker.

_sign_ → **`+`** | **`-`**

_signed-number_ → _numerical-constant_ | (\[_sign_\] (_binary-number_ |
_hexadecimal-number_ | _decimal-number_))

_symbol_ → _verbatim-symbol_ | _inline-symbol_

_verbatim-symbol_ → **`` ` ``** _symbol-start_ (_symbol-continue_)\*
**`` ` ``**

The content of a _verbatim-symbol_ is taken literally: no escape sequences
are applied, and it must still be a valid symbol name. The form exists to
write symbols whose name is a reserved word, e.g. `` `while` ``.

_inline-symbol_ → _symbol-start_ (_symbol-continue_)\*

_symbol-start_ and _symbol-continue_ follow the Unicode profile described
under [Symbols](/epsil/literals/#symbols). Reserved words are not accepted as
_inline-symbol_; use the verbatim form.

_escape-expression_ → **`{`** _expression_ **`}`**

_single-line-string_ → **`"`** (_escape-sequence_ | _escape-expression_ |
_quoted-text-item_)\* **`"`**

_multiline-string_ → **`"""`** _multiline-string-line_ **`"""`**

_extended-string_ → (**`#`**)+ **`"`** (_quoted-text-item_ | U+0022)\* **`"`** (**`#`**)+

_extended-multiline-string_ → (**`#`**)+ **`"""`** _multiline-string-line_
**`"""`** (**`#`**)+

The number of trailing **`#`** must match the number of leading **`#`**.
A triple quote after the opening hashes begins a multiline string when
only spaces or tabs follow it on that line. Both extended forms treat
backslashes and braces literally.

_string_ → _single-line-string_ | _multiline-string_ | _extended-string_ |
_extended-multiline-string_

String escapes, interpolation, multiline indentation and continuation are
specified in [Literals](/epsil/literals/#strings).

_parenthesized_ → **`(`** _expression_ **`)`**

_list_ → **`[`** \[(_expression_)#**`,`**\] **`]`** | **`[`** _expression_ _comprehension-clauses_ **`]`**

_dictionary_ → **`{`** \[(_dictionary-entry_)#**`,`**\] **`}`** | **`{`** _expression_ **`:`** _expression_ _comprehension-clauses_ **`}`**

_dictionary-entry_ → _symbol_ | _expression_ **`:`** _expression_ | **`...`** _expression_

_comprehension-clauses_ → \[**`parallel`**\] **`for`** (_comprehension-clause_)#**`,`**

_comprehension-clause_ → (_symbol_ | _tuple-pattern_) **`in`** _expression_ \[**`if`** _expression_\]

_block_ → **`{`** \[(_statement_)#_statement-separator_\] **`}`**

_do-block_ → **`do`** _block_

_latex-island_ → **`$`** (_unicode-char_ | **`\$`**)\* **`$`**

_pragma_ → **`#line`** | **`#column`** | **`#url`** | **`#filename`** |
**`#date`** | **`#time`** | _pragma-call_

_pragma-call_ → (**`#env`** | **`#navigator`** | **`#warning`** |
**`#error`**) **`(`** \[(_expression_)#**`,`**\] **`)`**

_if-expression_ → **`if`** (_expression_ | **`let`** _pattern_ **`=`**
_expression_) _block_ \[**`else`** (_block_ | _if-expression_)\]

_match-expression_ → **`match`** _expression_ **`{`** _match-case_+ **`}`**

_quantity_ → (_binary-number_ | _hexadecimal-number_ | _decimal-number_)
_horizontal-space_+ _unit-factor_
((**`*`** | **`⋅`**) _unit-factor_)\* \[**`/`** _unit-factor_\]

_unit-factor_ → _unit-name_ \[(**`^`** | **`**`**) \[**`-`**\] (_digit_)+ | _superscript-integer_\]

The tokens within the unit must touch. A unit name is a case-sensitive
unit symbol. Words that continue the expression, such as `in` and `if`,
retain their grammatical role. See [Quantities](/epsil/literals/#quantities).

_primary_ → _quantity_ | _signed-number_ | _symbol_ | _string_ | _pragma_ |
_latex-island_ | _parenthesized_ | _list_ | _dictionary_ |
_do-block_ | _if-expression_ | _match-expression_

_call-clause_ → **`(`** \[(_argument_)#**`,`**\] **`)`**

_argument_ → \[**`...`**\] _expression_ | _symbol_ **`in`** _expression_ **`if`** _expression_

_index-clause_ → **`[`** (_expression_)#**`,`** **`]`**

_field-clause_ → **`.`** _symbol_
&nbsp;&nbsp;&nbsp;&nbsp;— the `.` must abut the base or start a line; not
after a number literal

_member-call-clause_ → _field-clause_ _call-clause_
&nbsp;&nbsp;&nbsp;&nbsp;— the `(` must abut the member name; a protocol
function called on the base, `c.area(2)`

_postfix-expression_ → _primary_ (_member-call-clause_ | _call-clause_ |
_index-clause_ | _field-clause_ | **`!`**)\*

_expression_ → _primary_ | _prefix-expression_ | _infix-expression_ |
_postfix-expression_

_prefix-expression_ → (**`-`** | **`!`**) _expression_

_infix-expression_ → _expression_ _operator_ _expression_

_literal-parameter_ → _signed-number_ | _string_ | **`true`** | **`false`**
&nbsp;&nbsp;&nbsp;&nbsp;— a string literal parameter cannot contain interpolation

_parameter_ → _symbol_ \[**`:`** _type_\] | _literal-parameter_

_parameters_ → **`(`** \[(_parameter_)#**`,`**\] **`)`**

_effect-label_ → **`console`** | **`entropy`** | **`environment`** |
**`fs_read`** | **`fs_write`** | **`network`** | **`random`** |
**`scope`** | **`state`** | **`time`**

_effect-specifier_ → **`pure`** | **`any`** | (_effect-label_)+
&nbsp;&nbsp;&nbsp;&nbsp;— labels are space-separated; duplicates are rejected;
**`pure`** and **`any`** cannot be combined with another word

_declaration_ → (**`let`** | **`const`**) _symbol_
\[**`:`** _type_\] \[**`=`** _expression_\] |
(**`let`** | **`const`**) _tuple-pattern_ **`=`** _expression_ |
_symbol_ **`:`** _type_ \[**`=`** _expression_\]

_tuple-pattern_ → **`(`** (_symbol_ | _tuple-pattern_)#**`,`** **`)`**
&nbsp;&nbsp;&nbsp;&nbsp;— at least two elements; `_` skips a position

_math-function-signature_ → **`->`** _type_ |
_effect-specifier_ **`->`** _type_

_type-parameter_ → _symbol_ \[**`:`** _type_\]
&nbsp;&nbsp;&nbsp;&nbsp;— the bound must be a ground type (it may not mention
another type parameter)

_type-parameter-clause_ → **`<`** (_type-parameter_)#**`,`** **`>`**
&nbsp;&nbsp;&nbsp;&nbsp;— at least one parameter (`<>` is rejected); duplicate
names are rejected; the names scope over the definition's HEAD only (its
parameters, effect specifier, and return type), not over its body

_function-definition_ → \[**`hold`**\] _symbol_ _parameters_
\[_math-function-signature_\] **`=`** _expression_ |
\[**`hold`**\] **`function`** _symbol_ \[_type-parameter-clause_\] _parameters_
\[_effect-specifier_\] \[**`->`** _type_\] _block_
&nbsp;&nbsp;&nbsp;&nbsp;— the `<…>` clause is claimed only by the
**`function`** form: `f<T>(x) = x` is genuinely ambiguous with a relational
expression, so the math form does not take it; the **`hold`** prefix
(a contextual keyword — `hold` is an ordinary identifier elsewhere) makes a
definition whose arguments are bound unevaluated, see
[Hold functions](/epsil/control-flow/#hold-functions); it does not combine
with a type-parameter clause or a literal parameter. Without the prefix, a
parameter may be marked **`hold`** (`function plot(hold series, options)`):
only the arguments of the marked parameters are bound unevaluated, see
[Held parameters](/epsil/control-flow/#held-parameters). A parameter of a
`hold` definition, or of a definition with a `hold` parameter, may be marked
**`bind`** (`hold mySum(body, bind i, n)`): it receives a symbol, the bound
variable. The _effect-specifier_ slot also
accepts the algebraic words **`commutative`**, **`associative`**,
**`idempotent`**, **`involution`** (definition attributes, not effects). A
doc comment (`///` lines or `/** … */`) immediately before a definition is
its description

_type-declaration_ → **`type`** **`alias`** _symbol_
\[_type-parameter-clause_\] **`=`** _type_ |
**`type`** _symbol_ \[_type-parameter-clause_\] **`=`** _type_
&nbsp;&nbsp;&nbsp;&nbsp;— both forms take a clause (a variance marker such
as `out T` is legal only on the bare, nominal, form). The clause names scope
over the definition only, and each must be used in it. A type belongs to
the scope of its program, not to a block, so a _type-declaration_ is only
valid at the top level of a program — inside a block or function body it is
the `type-declaration-not-top-level` error

_while-statement_ → **`while`** (_expression_ | **`let`** _pattern_ **`=`**
_expression_) _block_

_for-statement_ → **`for`** _symbol_ **`in`** _expression_ _block_

_module-item_ → _symbol_ \[**`as`** _symbol_\]

_import-statement_ → \[**`from`** (_single-line-string_ | _extended-string_)\]
**`import`**
((_module-item_)#**`,`** | **`(`** (_module-item_)#**`,`** \[**`,`**\] **`)`** |
**`all`**)
&nbsp;&nbsp;&nbsp;&nbsp;— the string has no interpolation; **`all`** needs
**`from`**; **`from`**, **`as`** and **`all`** are keywords only in an
_import-statement_ or an _export-statement_

_export-statement_ → **`export`** (_declaration_ | _function-definition_) |
**`export`** (_module-item_)#**`,`**
&nbsp;&nbsp;&nbsp;&nbsp;— both statements are valid only at the top level of
a program, and the imports come before every other statement, see
[Imports and Exports](/epsil/modules/)

_statement_ → _declaration_ | _type-declaration_ | _function-definition_ |
_while-statement_ | _for-statement_ | _import-statement_ |
_export-statement_ | _expression_

_statement-separator_ → **`;`** | _linebreak_

_shebang_ → **`#!`** (unicode-char)\* (_linebreak | \_eof_)

_epsil_ → (\[_shebang_\] (_statement_)#_statement-separator_ \[_eof_\])

The Pratt (precedence-climbing) grammar for `_infix-expression_`,
`_prefix-expression_`, and `_postfix-expression_` — the operator set, its
precedence, and its associativity — is documented as a table in
[Operators](/epsil/operators/) rather than spelled out production by
production; the whitespace rule described there (an infix operator has
whitespace on both sides or neither; a prefix operator has no whitespace after
it, and a postfix operator none before it) is part of this grammar, not a
separate lexical concern.

## Statements and sequencing

A program is a sequence of statements separated by a linebreak or a `;`. Two
expressions on the same line with no separator between them is **not** a
silent sequence — it is a diagnostic:

<!-- epsil-test: expect-diagnostics -->

```epsil
1 2
```

```
Error: unexpected-symbol "2"
```

A multi-statement program is a sequence, evaluated in order, whose value is the
value of its last statement. `;` is interchangeable with a linebreak as a
separator, so these two programs are identical:

```epsil
a
2
```

```epsil
a; 2
```

## Primary expressions

A primary is the leaf of the expression grammar — the thing an operator or a
call/index applies to. The primary forms are:

- a number: `2`, `3.14`, `0x1F`, `0b101`
- a symbol: `x`, `Add`
- a verbatim symbol: `` `while` ``
- a string: `"hello"`
- a pragma: `#env("HOME")`
- a parenthesized expression: `(2 + 3)`
- a list: `[1, 2, 3]`
- a set: `set(1, 2, 3)`
- a dictionary: `{one: 1, two: 2}`
- a `do { … }` block expression: `do { let t = 3; t + 1 }`
- a `$…$` LaTeX island: `$\frac{1}{2}$` — see
  [LaTeX Islands](/epsil/literals/#latex-islands)
- a function call: `f(x, y)`
- an index expression: `xs[i]`
- a field access: `p.x`

## Calls, indexing and field access

A call is a symbol (or another primary) immediately followed — with **no**
whitespace — by a parenthesized, comma-separated argument list:

```epsil
f(x, y)
f()
```

An argument may be prefixed with `...` to spread the elements of a tuple or
of a finite list into the call's arguments (`...` is also valid in list and
dictionary literals and in `set(…)`, where it splices non-tuple collections — see
[Spread](/epsil/operators/#spread)):

```epsil
f(...p)
f(1, ...p)
```

An argument `k in xs if cond` is an indexing set with a condition, as the
clause of a comprehension is: `sum`, `product` and `table` take the values of
`xs` for which `cond` is true. Elsewhere, a conditional `a if c` needs its
`else`.

```epsil
sum(k, k in 1..10 if isPrime(k))
// ➔ 17
```

The callee does not have to be a bare symbol. A parenthesized expression, or
the result of another call, can be called too:

```epsil
(getF())(x)
(a + b)(2+1)
```

### Named arguments

An argument can be passed by the name of the parameter it is for, written
`name: value`. Named arguments may be given in any order, and may follow
positional arguments — but never precede them:

```epsil
function interest(principal: number, rate: number) -> number {
  principal * rate
}

interest(principal: 1000, rate: 0.05)   // ➔ 50
interest(rate: 0.05, principal: 1000)   // ➔ 50 — order-free
interest(1000, rate: 0.05)              // ➔ 50 — positional prefix is fine
interest(rate: 0.05, 1000)              // ✘ positional after named
```

The names checked are the ones the callee's **declaration** carries — a
`function` definition's parameters, a
[named function-type annotation](/epsil/declarations/#function-type-annotations-bind-their-parameter-names),
a function literal that a `let` declares, annotated or not
(`let f = (x: number, y: string) => x + 3` then `f(y: "ok", x: 1)`, or
`let h = (x, y) => x - y` then `h(y: 2, x: 10)`, which is `8`), or a
protocol member's requirement (both the bare call
`compare(other: y, self: x)` and the qualified
`Comparable.compare(other: y, self: x)`, which dispatch on `self`
wherever it is written). An inline function literal applied directly reads its
names from the expression itself — `((x: number) => x + 1)(x: 5)` is
`6`, and unannotated parameters work there too,
`((x, y) => x - y)(y: 2, x: 10)` is `8`.

A function definition that shadows a library operator uses the names of
its own parameters. For example, after
`function Max(a: number, b: number) { a - b }`, the call
`Max(b: 1, a: 5)` gives `4`.

A function stored in a field of a record or a dictionary takes names in
two cases. When the record is a `const`, its field cannot change, so the
call is the same as a call of the function in the field: its names, and
its `lazy` flag for a host operator, apply. When the record's declared
type gives the field a signature with named parameters, the names come
from that type, and the variable can later hold another record of the
same type:

```epsil
function scale(x: number, factor: number) -> number { x * factor }

const ns = {S: scale}
ns.S(factor: 5, x: 3)              // ➔ 15 — the same as scale(factor: 5, x: 3)

let r: record{S: (x: number, factor: number) -> number} = {S: scale}
r.S(factor: 5, x: 3)               // ➔ 15 — names from the type of r
```

Through a variable typed only `dictionary<function>`, the field's
parameter names are not known, and a named call is an error.

A parameter without a declared name is positional-only, and a callee
whose parameter names the engine cannot read cannot take named
arguments at all: a forward reference (a call *before* the statement
that pins the callee's signature), a value typed only as `function`,
or a local of a function body declared with `let` and a function literal, with
no type, when an assignment of the body writes the local — after
`let h = (x, y) => x - y` and `h = (y, x) => x - y`, the call
`h(x: 1, y: 2)` is an error, because the local can hold either
function literal; declare the type of the local as a signature with parameter
names to call it by name. A function can call itself by name in its
own body with named arguments (`function pw(x, n) { … pw(x, n: n - 1)
… }`): the names are those of its own parameters. In a later clause of
a function with several clauses, such a call is an error: call it
positionally. A misspelled name gets a "did you mean" pointing at the
closest declared one.

A call that names any argument is a **complete** call: optional
parameters may simply be omitted, but a missing required parameter is an
error — a named call never turns into a partial application — and a
variadic tail cannot be filled (nor can `...` spread arguments mix with
names). Partial application and spreads remain available through purely
positional calls.

When a function has several clauses or overloads, a named argument is
also a **branch selector**: a clause that does not declare the written
name is never chosen, even if the argument's value would have selected
it. With clauses `(z: 0)`, `(o: 1)` and `(n: integer)`, the call
`f(n: 0)` runs the general `n` clause with the argument `0`, while
`f(0)` runs the `z: 0` base clause. Among the clauses that do declare
the written names, selection works exactly as for a positional call. If
the surviving overloads read the same names in different orders and
nothing else tells them apart, the call is an error asking you to be
explicit — call it positionally.

Note the disambiguations: `f(a := 1)` passes the *assignment* `a := 1`
as an ordinary argument (the token is `:=`, not `:`), and each
diagnostic these rules produce has an extended explanation under
`epsil doc <code>` (e.g. `epsil doc argument-name-unknown`).

Indexing is a primary immediately followed — with no whitespace — by a
bracketed index expression. Indexing is **1-based** (`xs[1]` is the first
element):

```epsil
xs[i]
f(x)[0]
```

Field access is a primary immediately followed — with no whitespace — by a
`.` and a symbol. Chains associate left, and a field value can be called like
any other computed callee:

```epsil
p.x
a.b.c
p.x(2)
```

A bare number literal never takes a field: the lexer folds a trailing dot
into the number, so `2.x` is the multiplication `2. * x`, and `1..5` stays a
range. A number in parentheses does: `(2).x` reads the member `x` of 2. See
[Types](/epsil/types/#values-of-a-new-type-are-opaque) for what `p.x` means on
values of declared types, records and dictionaries.

A field clause immediately followed — again with no whitespace — by a
parenthesized argument list is a **member call**: `c.area()` calls the
protocol function `area` with `c` as its first argument, the same call as
`area(c)`, and `c.scale(2)` is `scale(c, 2)`. Only a protocol function is
reached this way; on a value whose type declares a field of that name, the
form keeps meaning "read the field, then call what it holds" (`p.x(2)`
above). The parenthesized read `(c.area)(2)` is that field read applied to
arguments, never a member call. See
[Protocols](/epsil/protocols/#dot-call).

In all three cases the `(`, `[` or `.` must directly abut the
callee/indexed expression: whitespace before it means the form is a
separate primary (or, for `.`, a diagnosed stray token), not a
call/index/field — the same whitespace-sensitivity that governs operators.

One exception: a line whose first token is the `.` of a field clause
continues the expression of the line before, after any indentation. No
statement starts with `.`, so a long chain can be broken before its dots,
at the top level, inside brackets and in a `match` case body:

```epsil
let p = {x: {y: 3}}
p
  .x
  .y
// ➔ 3
```

The field binds to the last operand of the line before, as on one line:
`a + b` followed by `.x` on the next line is `a + b.x`. A `.` after a space
on the same line (`p .x`) is still a diagnosed stray token.

## Collections, tuples, and dictionaries

- **List**: `[a, b]`; `[]` is the empty list.
- **Set**: `set(a, b)`; `set()` is the empty set. Braces never make a set:
  `{a, b}` is a `brace-set-literal` error with a fixit to `set(a, b)`.
- **Tuple**: `(a, b)`. A single parenthesized element, `(a)`, is just the
  parenthesized expression `a`, not a one-element tuple; `()` is a diagnostic
  (`expression-expected`) — there is no empty tuple — **except** immediately
  before a mapsto arrow, where `() => expr` is a zero-parameter function literal.
- **Dictionary**: `{k: v}`. An unquoted name is a string key. The empty
  dictionary is `{}`. A spread merges entries, as in `{...defaults, color: "red"}`.
  Write `{color, width}` for `{color: color, width: width}`. Shorthand
  applies to names in literals. In a pattern, write `{color: c}` to bind `c`.

Enclose a key expression in brackets to use its value as a string key.
Here `property` supplies the key `"color"`, while `width` supplies both a
key and its value.

```epsil
let property = "color"
let width = 2
let style = {[property]: "red", width, opacity: 0.5}
style.color
// ➔ "red"
```

A computed entry merges one pair at its position. If keys collide across a
merge, the later value wins. Repeating a literal key without an intervening
merge is an error. Use `:` in dictionary entries, patterns and comprehensions.
The editor offers a migration edit for the old `->` spelling.

A brace after a function or case arrow opens a block. Parenthesize a
dictionary at the start of the body: `x => ({value: x})`. Elsewhere use
`do { … }` to open a block in expression position. See
[Blocks](/epsil/control-flow/#blocks).

```epsil
{ one: 1, two: 2 }
```

### Comprehensions

A `for` clause after the first (and only) element of a list or brace literal
makes it a **comprehension**. The bracket picks the collection kind, exactly
as it does for a literal; a set comprehension is `setFrom` of a list
comprehension:

```epsil
[x^2 for x in 1..10 if x % 2 == 1]        // list: [1, 9, 25, 49, 81]
setFrom([x % 3 for x in 1..10])            // set: Set(0, 1, 2)
{s: length(s) for s in ["ab", "cde"]}    // dictionary: {"ab": 2, "cde": 3}
```

Each clause is `binding in collection`, optionally followed by `if guard`;
several clauses are separated by commas and nest left to right, so a later
collection may use an earlier binding:

```epsil
[(x, y) for x in 1..3, y in 1..x]
// ➔ [(1, 1), (2, 1), (2, 2), (3, 1), (3, 2), (3, 3)]
[p + q for (p, q) in [(1, 2), (-3, 4)] if p > 0]
// ➔ [3]
```

If the element type is unknown, the body can still operate on rows.
For example, `[x^2 for x in s]` squares each entry of each row when
`s` contains lists. You can index a row of the result, or a coordinate
of a sum of rows, without declaring the row type.

The binding is a name or a tuple destructuring pattern, with the same grammar
as the `for` statement. The bound names are visible in the guard, in the later
clauses and in the body, and nowhere outside the brackets. An element is kept
only when its guard evaluates to `true`. While a guard cannot be decided, because
a name in it has no value, the comprehension stays unevaluated, and the run gives the
warning [`undecided-predicate`](/epsil/errors/#undecided-predicate): with `y` that has no
value, `[k for k in 1..3 if k < y]` is not `[]`, and it is `[1, 2]` when `y` is 3. Over an
endless range, the search for the next element stops when it meets more than 1024
such elements, and `take([k for k in 1..oo if k > y], 3)` stays unevaluated. Write
`isTrue(…)` around such a guard to decide it. An element that does not match a tuple pattern is the
`incompatible-type` error value in its position, and the comprehension goes
on with the next element: `[p + q for (p, q) in [(1, 2), 5, (3, 4)]]` has
three elements, the second one the error. (A `for` loop stops on such an
element.)

A list comprehension is the engine's `Comprehension`, a lazy collection like
`map`, `filter` and a range: it enumerates when it is indexed, aggregated or
iterated. A set comprehension deduplicates its values. In a dictionary
comprehension the key is an **expression** — it is evaluated, and must produce
a string — unlike the unquoted key of a literal `{one: 1}`, which is the
string `"one"`. A key in brackets has the meaning it has in a literal, so
`{["a{k}"]: k for k in [1, 2]}` is the same as `{"a{k}": k for k in [1, 2]}`,
`{"a1": 1, "a2": 2}`. A repeated key keeps the last value.

The collection and the guard are read above the conditional expression, so a
conditional, a pipeline, a `??` or a `->` in either position must be
parenthesized: `[x for x in (xs |> sort)]`. The body is an ordinary expression
and needs no parentheses: `[x if x > 0 else 0 for x in xs]`.

The lowering is the engine's `Comprehension` with one `Element` clause per
`in`, and the guard as the clause's third operand:

```epsil
[x^2 for x in xs if x > 0]
// ➔ ["Comprehension", ["Power", "x", 2], ["Element", "x", "xs", ["Greater", "x", 0]]]
setFrom([x for x in xs])  // ➔ ["setFrom", ["Comprehension", "x", ["Element", "x", "xs"]]]
{k: v for (k, v) in ps} // ➔ ["DictionaryFrom", ["Comprehension", ["Tuple", "k", "v"], ["Element", ["Tuple", "k", "v"], "ps"]]]
```

With `parallel` before the first `for`, the comprehension is a **parallel
comprehension** (`[f(k) parallel for k in 1..n]`, lowered to
`ParallelComprehension`): its passes can run in any order. See
[Parallel loops](/epsil/control-flow/#parallel-loops).

Trailing commas are allowed in lists, sets, tuples, dictionaries, and
call/index argument lists — friendly to notebook editing
and diffs:

```epsil
[1, 2, 3,]    // same as [1, 2, 3]
```

They are also allowed in a type: after the last field of a `record{…}` or an
`object{…}`, the last element of a `tuple<…>`, the last argument of a generic
type (`Pair<integer,>`), and the last parameter of a function type. The type
`(integer, real,)` is `tuple<integer, real>`, but `(integer,)` is an error:
write `tuple<integer>`.

```epsil
type alias Row = record{
  id: integer,
  email: string,
}
```

A bare, top-level comma-separated sequence with no enclosing delimiter (for
example `1, 2, 3` on its own) is **not** a sequence literal — it is a
diagnostic. A sequence is written only as an explicit call, `Sequence(1, 2, 3)`.

## Round-trips

Reading a program and writing it back out reproduces its meaning, but not
necessarily its spelling. A few forms have one canonical rendering: numbers get
a single spelling (with `_` digit grouping), a division is always written with
an explicit `/`, `2x` keeps its juxtaposed form where that re-reads
unambiguously (but `2(x+1)` and `(x+y)(3+4)` keep an explicit `*`, since a
juxtaposed group would read as a call), and `is` is written as `in` — the two
spell the same membership test.

Comments are **not** preserved by a round-trip — see
[Comments](/epsil/comments/). For the exact list of normalizations, see
[Round-trip and serialization normalizations](/epsil/implementation/#round-trip-and-serialization-normalizations).

## Relationship to the loose math parser

Epsil is a **programming-language** syntax. The Compute Engine also ships a
*loose math parser* that reads LaTeX/ASCII-math notation. The two share a few
surface forms but are **not** the same language: in Epsil a juxtaposed name is
a single identifier (`sin` is one symbol, not `s·i·n`), `f(x, y)` is a function
call rather than a product, and `**` is exponentiation. Do not assume a snippet
means the same thing to both. See
[Relationship to the loose math parser](/epsil/implementation/#relationship-to-the-loose-math-parser)
for a form-by-form comparison.
