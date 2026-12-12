# Epsil unit literals

**Proposal for review, 2026-12-11.** The examples in the first column
are proposed syntax. The second column works today.

| Proposed input | Equivalent Epsil | Value |
| --- | --- | --- |
| `2@min` | `std::quantity(2, "min")` | 2 min |
| `2.1e-3@kg` | `std::quantity(2.1e-3, "kg")` | 0.0021 kg |
| `unitConvert(36@"km/h", "m/s")` | `unitConvert(std::quantity(36, "km/h"), "m/s")` | 10 m/s |
| `unitConvert(20@degC, "degF")` | `unitConvert(std::quantity(20, "degC"), "degF")` | 68 degF |
| `2@m^2` | `std::quantity(2, "m")^2` | 4 m² |
| `2@"m^2"` | `std::quantity(2, "m^2")` | 2 m² |

## The boundary of a unit

Use `@` immediately after a number. Read one name or one quoted unit.
The end of a bare name ends the unit. This gives the reader a way to tell
whether an exponent applies to the quantity or only to its unit.

```ebnf
quantity-literal = NUMBER "@" (unit-name | unit-string)
unit-name        = ASCII-letter { ASCII-letter | ASCII-digit | "_" }
unit-string      = single-line double-quoted string without interpolation
```

All three tokens touch. Keep the existing number scanner, including its
rules for exponents. Read a bare name as the characters written, preserving
case. Require the quoted form for a compound unit or a name outside the
bare grammar, such as `2@"µs"`. Reject a partial bare name followed immediately
by an identifier continuation. An interpolated unit or a computed magnitude
can use the existing function call.

A literal is a primary expression. A sign belongs to the enclosing expression,
so `-3@m^2` gives −9 m². In `36@km / h`, `h` is a program variable. The same
is true without spaces. Write `36@"km/h"` for a speed. Keep normal rules for
postfix operations. The literal does not act as a number coefficient for
invisible multiplication. Use an explicit `*` to multiply it by a variable.

## Why mark the unit?

The current parser at `bb1a960e3` reads `2m` as a product, `2[m]` as
indexing and `2"m"` as a product with a string. Preserve all three parses.
Choosing by a table of known units would make a new unit change the meaning
of existing programs. Choosing by the names in scope would make parsing
depend on imports and host bindings.

A space, as in `36 km/h`, is attractive for printed mathematics. In source,
a space also precedes the words in `2 in [1, 2]` and `2 if true else 3`.
Even after excluding those words, the reader needs a rule for where the
unit ends and division by a variable begins. Quoting the entire unit after
`@` makes that boundary explicit. Requiring quotes for simple units too
would give a smaller grammar at the cost of two characters in `2@m`.

## Lowering and diagnostics

In expression position lower the literal to the same raw tree as the
qualified call. For `2@min`, the expression inside `Program`, in raw
MathJSON with source locations omitted, is

```json
{"fn":["Apply", {"fn":["Module", {"sym":"quantity"}]}, {"num":"2"}, {"str":"min"}]}
```

Use the existing qualified-name resolution and unit-string path. A local
`quantity` function cannot intercept the literal, and a local `min` cannot
change minutes into the value of a variable. Keep the numeric payload as
text. No new MathJSON head, value type, unit table or evaluation rule is
needed. Keep the existing restrictions on patterns, type bounds and
parameter defaults, where a call may be invalid.

Give the whole call the range of the literal, the number its own range,
the synthetic callee the range of `@`, and the string the range of the
unit. A missing unit after `@` should point just after the mark and suggest
a name or a quoted unit. Leave the next statement intact. Send the decoded
string to the same `unitOperand()` path as an explicit call. It diagnoses
`"m/"` as `unexpected-argument`, accepts an unknown unit name as a symbol,
and lets units cancel, so `3@"m/m"` gives 3. A bare name introduces no
binding, reference or rename target.

## Round trip

Preserve the literal in the source formatter. Keep `serializeEpsil()` on
its existing call spelling for the lowered tree. Parsing that spelling must
recover the same raw tree up to source locations. This also keeps explicit
calls stable. Once boxed, a unit may have become a product or quotient or
cancelled completely. Compare evaluated values after serialization there.
Do not try to recover the original spelling from the simplified unit.

## Checks before shipping

1. Pin the table above in parser, evaluation and round-trip tests. Check
   the old product, index, membership and conditional parses alongside it.
2. Exercise a local `min`, a local `quantity`, a missing suffix, a malformed
   compound unit, an interpolated string and a newline after `@`. Check
   source spans and recovery, including in a larger expression.
3. Check formatting twice for stability. Check highlighting, completion and
   rename at the suffix, including `src/epsil/highlight-js-mode.js` and the
   VS Code extension. Leave `@` inside comments, strings and LaTeX alone.
4. Update the language model, operators guide and units reference. Run the
   examples against the actual syntax before adding it to public docs.

The current parser rejected both proposed forms. The values in the table
were checked by executing their explicit calls and repeating the evaluation
after serializing and reparsing the raw trees.
