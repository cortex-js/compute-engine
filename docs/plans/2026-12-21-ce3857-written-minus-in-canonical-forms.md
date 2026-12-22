# CE-3857 — A written minus in the canonical forms of arithmetic

**Status:** not needed, no code was written. By the decision of CE-3982
(2026-12-21) a reading in `degC` or `degF` is negated and multiplied in kelvin,
so `2 * -t` and `-2 * t` have one value and the canonical form can stay the
same for both.
**Issue:** CE-3857, closed by the fix of CE-3982.
**Contract that changes:** the canonical form of `Multiply`, `Divide`,
`Negate` and `Subtract` for an operand that is not known to be a number
(`src/compute-engine/boxed-expression/arithmetic-mul-div.ts`,
`src/compute-engine/boxed-expression/negate.ts`), and the reading of the sign
of a term in a sum of temperatures (`src/compute-engine/library/quantity-kind.ts`,
`src/compute-engine/library/quantity-arithmetic.ts`).

## 1. The two rules and the form that merges them

Two rules give a value to a temperature reading on a scale with an offset
(`degC`, `degF`) with a sign:

- **R1, a written minus negates the temperature** (decision of CE-3834):
  with `t = 5 degC`, `-t` is `Negate(5 degC)`, −278.15 K. It prints as
  `-(5 degC)`.
- **R2, a number scales the number of degrees**
  (`src/epsil/docs/reference/units.intro.md`): `-1 * t` and `-2 * t` are the
  readings `-5 degC` and `-10 degC`.

The canonical form of a product reads a written minus as a factor −1 and
merges it into the number coefficient, unless an operand is known to hold a
kind value when the product is made (`holdsKindValue()`,
`arithmetic-mul-div.ts`, the early return before "Remove negations"). The
canonical form of `Negate` and of a subtraction distributes the minus into the
coefficient of a product (`canonicalNegate()` and `negate()`, `negate.ts`),
with no such test. So one canonical form stands for two programs that R1 and
R2 give different values.

Measured at `1bd5ad9d3b6a44c7c9d470a161259d7b3474d220`, the canonical forms
of the Epsil line `[2 * -t, -t / 2, -1 * t, -2 * t, 20 degC + (-2) * t, 20 degC - 2 * t]`:

| Operand | One program (`let t = 5 degC`) | `let t: quantity = 5 degC`, or `t` from an earlier cell |
| --- | --- | --- |
| `2 * -t` | `Multiply(-2, t)` | `Multiply(2, Negate(t))` |
| `-t / 2` | `Multiply(-1/2, t)` | `Divide(Negate(t), 2)` |
| `-1 * t` | `Negate(t)` | `Multiply(-1, t)` |
| `-2 * t` | `Multiply(-2, t)` | `Multiply(-2, t)` |
| `20 degC + (-2) * t` | `Add(20 degC, Multiply(-2, t))` | the same |
| `20 degC - 2 * t` | `Add(Multiply(-2, t), 20 degC)` | the same |

In one program, `t` has no type when the line is made into its canonical
form: the `let` assigns the value later. In the sum, the two forms are the
same in every configuration, and `quantityAddFolds()` reads the negative
coefficient as a subtraction (`hasNegativeCoefficient()`), so
`20 degC + (-2) * t` is `10 deltaK` where R2 gives `5563/10 K`.

## 2. The rule of the design

**A written minus stays a `Negate` in the canonical form when its operand is
not known to be a number.** "Known to be a number" means that the type of the
operand is a subtype of `number`, or that the operand is a number literal. A
negative number factor or divisor stays a number. So:

1. **Product.** A factor `Negate(o)` where `o` is not known to be a number
   stays `Negate(o)`. A negative number factor stays a number factor, also
   `-1`. The number factors fold among themselves as today.
   `2 * -t` is `Multiply(2, Negate(t))`, `-2 * t` is `Multiply(-2, t)`,
   `-1 * t` is `Multiply(-1, t)`, `-t` is `Negate(t)`.
2. **Quotient.** A numerator or a divisor `Negate(o)` where `o` is not known
   to be a number stays as written: `-t / 2` is `Divide(Negate(t), 2)`, as it
   is today when `t` has a declared type. `t / -2` keeps its negative number
   divisor (or the equal coefficient `-1/2`): either form reads R2.
3. **Negation and subtraction.** `Negate(p)` where `p` is a product or a
   quotient with an operand that is not known to be a number stays
   `Negate(p)`: `canonicalNegate()` and `negate()` do not distribute the
   minus into the coefficient. `20 degC - 2 * t` is
   `Add(20 degC, Negate(Multiply(2, t)))`, and `20 degC + (-2) * t` stays
   `Add(20 degC, Multiply(-2, t))`.
4. **The sum of temperatures reads only a written minus.**
   `hasNegativeCoefficient()` (`quantity-kind.ts`) and `isNegatedOperand()`
   (`quantity-arithmetic.ts`) count a `Negate` as a subtraction and no longer
   count a negative number factor or divisor: by R2 that factor makes a
   reading below zero, which is a term of the sum.

When every operand is known to be a number, nothing changes: the minus folds
into the coefficient as today. For a number, `Negate(o)` and `-1 · o` have
the same value, so a form that keeps the minus gives the same value as the
folded form when `o` turns out to be a number.

### 2.1 Which symbols are "not known to be a number"

- A symbol declared with no type in an Epsil program (`let t = 5 degC` in one
  program), or with a type that is not a subtype of `number` (`quantity`,
  `any`, `unknown`): not known. This fixes the one-program configuration.
- A free symbol of LaTeX or MathJSON (`x` in `2\times -x`): the canonical form
  of a product types it `real` before the rule reads it (`checkNumericArgs()`,
  `validate.ts`, `x._infer(…)`), so it is known. The forms of the LaTeX and
  MathJSON routes do not change (section 4).
- **The parameter of a user function with no declared type** (`x` in
  `function half2(x) { -x / 2 }`): its type is inferred from the body, `real`
  here, so by the rule above it is known, and `half2(t)` stays
  `2819/5 K` where `half(t)` with `x: quantity` is `35/2 deltaK`. This is the
  open question of section 6.

### 2.2 Folding a kept minus when the operand is later a number

The canonical form is not made again when a symbol gets a type or a value
later. A kept minus needs no fold for the value: evaluation negates a number
operand as today. Two places can see the kept form:

- **Structural equality.** `2 * -t` and `-2 * t` are no longer `isSame()`
  when `t` has no type. They are equal in value for a number `t`, and
  `Equal` evaluates them. This is the purpose of the change.
- **The collection of like terms in a sum.** With the rule of 2.1 as stated,
  the measured core tests need no change. With the parameter option (b) of
  section 6, the like-term collection of the canonical sum must read
  `Negate(Multiply(2, x))` as the monomial `-2x`: without it,
  `\int \cos(2x-2x)\,dx` stays unevaluated (measured, section 4), because
  the bound variable `x` of `Integrate` has an inferred type.

## 3. The other consumers of `Negate(reading)`

These are regressions of CE-3834 that the fix of this item covers
(`issues/CE-3857.md`, "Other consumers"). Each is a handler change and does
not depend on the canonical forms.

| Consumer | File | Change |
| --- | --- | --- |
| `Max`, `Min` | `src/compute-engine/library/arithmetic.ts`, the test `isKindValue(item)` of the extremum | Read the kind value of `Negate(v)` too (`kindValueOf()`, `kind-compare.ts`), so that `max(-t, 1 degC)` is `1 degC` |
| `QuantityMagnitude`, `QuantityUnit` | `src/compute-engine/library/units.ts`, the tests `isFunction(arg, 'Quantity')` | For `Negate(reading)`, the magnitude and the unit of the negated temperature in kelvin: `-278.15` and `K` |
| `Abs` | `evaluateAbs()`, `arithmetic.ts` | `Abs(Negate(r))` of an offset reading is the absolute value of the temperature in kelvin, not `Abs(r)`: with `s = -3 degC`, `abs(-s)` is `270.15 K` |
| LaTeX and ASCII of a product | `definitions-arithmetic.ts` (`Multiply`), `ascii-math.ts` | A factor `Negate(reading)` in a product keeps its parentheses: `2\times(-(5\,\mathrm{degC}))`, not `-2\times5\,\mathrm{degC}`, which parses to the reading `-10 degC` |

## 4. Measured effect

A prototype of rules 1 to 4 (not committed) was run at
`1bd5ad9d3b6a44c7c9d470a161259d7b3474d220` on `npm run test:core` (26 files,
5788 tests) and on 301 more files: every file of `test/epsil/` and the files
of `test/compute-engine/evaluation/` and `test/compute-engine/boxing/` whose
name holds `quantit`, `unit`, `temperat`, `measure`, `kind` or `residue`. The
full suite was not run. The prototype used the existing "keep as written" path
of the product for rule 1, which also skips the fold of the number factors, so
it can show fewer folds than the design.

| Variant | `test:core` | 301 files | Witnesses |
| --- | --- | --- | --- |
| Rules 1–3 for a product and a quotient only, declared types (2.1) | no failure | 3 failures | W1 and W2 the same in the three configurations; `half2` and the sum not fixed |
| The same, with rules 3 (subtraction) and 4 | no failure | 5 failures | W1, W2 and the sum the same in the three configurations; `half2` not fixed |
| The same, and an inferred type also counts as not known | 1 failure (`\int \cos(2x-2x)\,dx`) | 5 failures | every witness of the first two groups, `half2` too |

The five failures of the 301 files are expected changes:

- `test/compute-engine/evaluation/temperature-product-kelvin.test.ts`, "a
  negated reading times a plain number keeps the scale": `-t * 2` and
  `-t / 2` in one program become `-(10 degC)` and `-(5/2 degC)`, as in the
  typed configuration and as the issue states.
- The same file, "a negative number scales the number of degrees":
  `20 degC + t / -2` becomes `2819/5 K` (the reading `-5/2 degC` is a term
  of the sum, R2), where CE-3834 pinned `35/2 deltaK`.
- The same file, "an unevaluated term of an arithmetic method":
  `(20 degC).add(Multiply(-2, 5 degC))` becomes `5563/10 K`, the sum
  witness of CE-3855, where CE-3834 pinned `10 deltaK`.
- `test/epsil/renamed-call-error-location.test.ts`, two tests of `-w/2`: the
  frame of the error is `in Negate argument 1, in Divide argument 1`, and the
  range is `w`, not `-w`. The range still holds the operand with the error.

The canonical forms of the LaTeX and MathJSON routes on free symbols do not
change (`2\times -x` is `Multiply(-2, x)`, `-1\times x` is `Negate(x)`): the
core files `simplify`, `parsing`, `operators`, `solve` and the calculus files
pass.

The consumers of section 3 do not change with the prototype: `max`, `min`,
`quantityMagnitude`, `quantityUnit` stay unevaluated, `abs(-s)` is `3 degC`,
and the LaTeX of `Multiply(2, Negate(5 degC))` is `-2\times5\,\mathrm{degC}`.

## 5. Implementation steps

1. A predicate `isKnownNumberOperand(x)` in `boxed-expression/` (a number
   literal, or a type that is a subtype of `number`), used by the four rules.
2. Rule 1 in `canonicalMultiply()`: in the sign pass, keep `Negate(o)` when
   `o` is not a known number operand, and keep a negative number factor as a
   number when a factor is not a known number operand. Keep the existing folds
   of the number factors.
3. Rule 2 in `canonicalDivide()`, rule 3 in `canonicalNegate()` and
   `negate()`.
4. Rule 4 in `hasNegativeCoefficient()` and `isNegatedOperand()`.
5. The consumers of section 3.
6. Tests: one test file that holds each witness of `issues/CE-3857.md` as
   written, in the three configurations, with the expected values; the five
   pinned expectations of section 4 updated.

Size, an estimate from the prototype: about 150 lines of `src/`, and the
tests.

## 6. Decisions for the board

1. **Approve the rule of section 2** (recommended), or ask for a change.
2. **The parameter of a user function with no declared type** (witness:
   `function half2(x) { -x / 2 }`, then `20 degC + half2(t)` is `2819/5 K`,
   where `half(t)` with `x: quantity` is `35/2 deltaK`):
   - **(a) Read the declared type only** (recommended). The inferred type
     `real` of `x` says that the body treats `x` as a number, so `-x / 2`
     folds as for a number. The difference is documented in
     `src/epsil/docs/reference/units.intro.md` with the workaround
     `x: quantity`. Cost: none beyond section 5. The witness `half2` keeps its
     value, so the issue states it as a documented limitation.
   - **(b) An inferred type of a parameter of a user function counts as not
     known.** `half2(t)` is `35/2 deltaK`. Cost: the parameters of a library
     scoping operator (the variable of `Integrate`, `Sum`, a lambda given to a
     library function) also have inferred types, so the predicate must tell a
     user `function` parameter from them, and the like-term collection of the
     canonical sum must read `Negate(Multiply(c, x))` as `-c·x`
     (section 2.2). The measured prototype that counted every inferred type
     broke `\int \cos(2x-2x)\,dx`.
