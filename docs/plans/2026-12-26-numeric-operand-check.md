# One rule for the operands of the arithmetic operators

Status: stages 0 and 1 are done; stage 2 is next. Measurements are for
`a81feb3b5d80e9548f2cf1547c4bfb4a041450c8`.

## The problem

Three functions decide whether an operand of `Add`, `Sqrt` or `Ln` can be a number:

| Function                                                          | When it runs                       | What it reads                  |
| ----------------------------------------------------------------- | ---------------------------------- | ------------------------------ |
| `checkNumericArgs()` (`validate.ts`)                              | the canonical form of the operator | the operand (174 code lines)   |
| `numericOperandTypeRefused()` (`validate.ts`)                     | the type of a call not boxed yet   | the type only                  |
| `validateArguments()` with `validateThreadableOperand()`          | every other operator, such as `Sin` | the operand and the signature |

The comment of the second one says that its branches follow those of the first. They
do not agree: with `type Meters = number` (a nominal type), `checkNumericArgs()`
refuses a `Meters` and `numericOperandTypeRefused()` does not. No program was found
where this shows.

The kinds of values that each operator admits (a residue class, a measurement) are
also written twice: in the callers of `checkNumericArgs()`
(`canonical-numeric.ts`, `library/arithmetic.ts`, `library/complex.ts`), and in the
table `NUMERIC_OPERAND_CHECK` (`derive-application-type.ts`). For `Exp`, the table has
`'carrier'` and the canonical form `carrier: 'power'`.

No document gives the order in which the arguments of a call are checked.

## What was measured

**The arithmetic operators cannot use `validateArguments()`.** Twelve operators were
given 76 operands (types and expressions) at each position, to `checkNumericArgs()`
and to `validateArguments()` with the signature of the operator:

- `Add` and `Multiply`: the call with the signature admits a string, a boolean or a
  function.
- `Subtract`, `Divide`, `Negate`: it refuses a point, `(1, 2)`.
- All the others: the verdicts are the same, except for `Hold`. The error can name another
  type (`complex | infinity` for `number`).

It is also slower. In a bundle without the `tsx` loader, one check takes:

| Operands                | `checkNumericArgs()` | `validateArguments()` |
| ----------------------- | -------------------- | --------------------- |
| number literals         | 0.06 to 0.11 µs      | 0.9 to 1.9 µs         |
| symbols of type `real`  | 0.36 to 0.79 µs      | 1.2 to 2.5 µs         |

To box `r^2` takes 1.5 µs in total.

**`checkNumericArgs()` can use the type decision.** In a prototype, the eleven branches
that read the type of the operand are one call of `numericOperandTypeRefused()`:

- `checkNumericArgs()` goes from 174 to 117 code lines, and the file loses 133 lines.
- 0 of 3,564 results differ (1,782 calls, strict and not strict, with absent values
  and nominal types).
- The nominal type must be fixed first: with `couldMatch(t, 'number')` in place of
  `!provablyDisjoint(t, 'number')` as the last test. Without that, the full suite has
  two failures (`alias-unfold.test.ts`, `type-constructors.test.ts`) and no other.
  With it, 146 test files on types, broadcast, tuples and absent values pass; the full
  suite was not run again.
- The time is the same: 1.48 µs for `r^2`, 12.3 µs for `x² + 3x + 1`. A list
  literal is up to 12% slower to check, with no difference in the time to box
  `[1, 2, r] + 1`.

## The design

**One decision on the type, `numericOperandTypeRefused()`.** `checkNumericArgs()`
keeps only what a type cannot tell: the number of operands, an operand that is
already an error, `Hold`, a tuple, the cells of a list literal whose type is not
known, and a letter such as `N` that is an operator and is read as a variable.

**One table of the operators**, with the number of operands and the kinds that each
one admits. The canonical form and the type rule read it.

**`validateArguments()` stays apart.** It answers another question, whether an operand
fits a declared parameter, and it is too slow here.

## Stages

Each stage is one commit that can ship alone.

0. **Tests** (done). `numeric-operand-check.test.ts` has the operands that twelve
   operators refuse, by type and by expression, and compares them with
   `numericOperandTypeRefused()`.
1. **One decision on the type** (done). `checkNumericArgs()` tests first whether the
   operand is a value of a kind that the operator admits: a list of residue classes
   must not be read as a list of numbers. The review found this; the grid and the full
   suite did not, because no variable in them held such a list. One result differs:
   `-""` is refused when it is boxed, as `-"a"` is, and not when it is evaluated.
2. **One table of the operators.** `NUMERIC_OPERAND_CHECK` and the options written in
   the callers become one table. First find whether `Exp` differs for a program: it
   needs a kind admitted as a number that has no `power` hook. If it does, the canonical
   form is right, because `Power` refuses such a value.
3. **The document.** `docs/ARGUMENT-CHECKS.md` gives the order of the checks for each
   kind of callee (arithmetic operator, library operator, user function, function
   value, constructor): the number of arguments, the choice of an overload, the type
   variables, each operand, the inferred types. Then delete this plan and
   `2026-12-22-one-argument-check.md`, whose last stage (functions for each phase) was
   not done, with an entry in `docs/STATUS_REPORT.md`.

Checks for each stage: the grid before and after, the full suite, and the time to box
`r^2`, `x² + 3x + 1` and `[1, 2, r] + 1` in a bundle. Stop and report when boxing is
more than 3% slower, or when a result changes.

## Decision

**Should `Add` have a signature that refuses a string?** It is `(value+) -> value`, so
the signature that a user reads admits `"a" + 1`, which is an error. _Recommended: not
in this plan._ The signature is public, and points, colors and quantities would have to
be written in it.

## Not in this plan

- The checks at evaluation (`nonNumericOperandError()`).
- `validateArguments()` itself.
