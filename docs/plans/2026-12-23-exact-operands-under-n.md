# One function that reads an operand exactly under `N()`

Status: all the stages are written. "The problem" and "What disagrees today"
describe the code before stage 1, at
`0aa695571576129ad0a5a0c3ee531f9595955a6e`.

## The problem

Under `N()`, a handler receives operands that are already approximated. Some
operations need the exact operand: `Floor` near an integer, the test for a
singular matrix, the terms of a continued fraction. Their handlers take the
operand as written (`options.expression`) and evaluate it a second time,
exactly.

A second evaluation is correct only when four conditions hold:

1. The written operands and the received operands match one for one.
2. The operand has no effect, also through the values its symbols hold
   (`isTransitivelyPure()`): otherwise the effect runs twice.
3. No other operand has an effect that can change the value: `x` in
   `GCD(x, (x := 9; 6))` is read again after the assignment.
4. A parameter of a user function holds the approximated argument, so the
   argument that the call recorded is read instead
   (`exact-argument-source.ts`).

Each handler writes these tests itself. The review of 2026-12 counted seven
copies. A new reading of the code gives 22 places, and most of them omit one or
more of the conditions:

| Place                                                             | 2: no effect         | 3: other operands | 4: recorded argument |
| ----------------------------------------------------------------- | -------------------- | ----------------- | -------------------- |
| `exactRealValueOf()` (rounding, comparisons, `Mod`)               | yes                  | no                | yes                  |
| `exactIntegerOriginals()` (`GCD`, `LCM`)                          | yes                  | no                | yes, its own copy    |
| `DecimalString`                                                   | yes                  | yes               | yes                  |
| `exactValue()` (values of a kind, measurements)                   | yes                  | no                | no                   |
| `enclosureMembership()` (`Element`)                               | yes                  | yes               | no                   |
| `Congruent`                                                       | yes                  | yes               | no                   |
| `modularOperands()` (`MatrixRank`, `Kernel`, `RowReduce`)         | yes                  | yes               | no                   |
| `ContinuedFraction`                                               | yes                  | no                | no                   |
| `PseudoInverse`, `MatrixExp`, `Determinant` (two places)          | yes                  | one operand       | no                   |
| `singularMatrixError()`, `MatrixPower`                            | yes                  | no                | no                   |
| `exactJumpBroadcastOperands()` (`Floor` of a list)                | yes                  | no                | no                   |
| `Quantile`                                                        | `isPure` only        | no                | no                   |
| `rangeClosedFormOfOperand()` (`Mean`, `Variance`), `Sinc`         | `isPure` only        | one operand       | no                   |
| `Arcsin` and the other inverse functions, under `evaluate()`      | `isPure` only        | one operand       | does not apply       |
| `exactOperands()`, `rescueExactCoefficients()`, `exactValueOutOfDoubleRange()` (sums, products, quotients) | yes | in sums and products | no |

## What disagrees today

28 operations were run under `N()` with the operand written directly, held by a
variable, and passed to a user function, at 21 and at 50 digits. Sixteen
programs with an assignment in the second operand were compared with
`evaluate()`. Three defects were found. Each has an issue file with its table.

| Issue   | Example                                                        | Result                                     | Expected          | Condition |
| ------- | -------------------------------------------------------------- | ------------------------------------------ | ----------------- | --------- |
| CE-4462 | `Mean(p)` in a function, with `p` the range −17 to 0, step 1/3 | `-8.50000000000000060577`                  | `-8.5`            | 4         |
| CE-4462 | `Inverse(p)` in a function, with a singular matrix             | unevaluated                                | the error         | 4         |
| CE-4464 | `Mean(Range(r, 9))`, with `r` that holds a host call           | two calls                                  | one call          | 2         |
| CE-4466 | `LCM(x, (x := 9; 3))`, with `x = 2^100`                        | `9`                                        | `3.8·10^30`       | 3         |

CE-4462 is the one that a user can reach with an ordinary program. The programs
of the other two are made up to show the defect.

## The design

The module `boxed-expression/exact-operand.ts`. Its main function:

```ts
/** The exact value of the operand `i` of `expression`, a call with `count`
 * evaluated operands; `undefined` when it cannot be evaluated again. */
function exactOperandUnderN(
  expression: Expression | undefined,
  count: number,
  i: number
): Expression | undefined;
```

`exactOperandSource()` gives the expression without evaluating it, for a caller
that reads the bounds of a range. `exactRealOperand()` gives the value only when
it is an exact real number.

It tests the four conditions in one place. For condition 3, only the
operands after this one are tested: the operands are evaluated in order, so an
effect of an earlier operand happened before the first evaluation. An operand
that reads no variable (`readsNoVariable()`) is always read. For condition 4, it uses the code of `exactRealValueOf()`, which then
becomes this function plus a test that the value is an exact real number.

The caller keeps what is particular to it:

- **when** to read: only near a jump, or only when the exact value is small
  enough (`exactOperandSize()`). A second evaluation can cost much more than the
  first;
- **what** it accepts: a number, a matrix, a range;
- **what it does with no value**: use the approximation, or give no answer.

## Not proposed

- **The guard-digit functions** (`library/exact-operands-under-n.ts`). They
  approximate the operand again with more digits; they do not evaluate it
  exactly. They are already shared.
- **The handlers that only look at the written form** (`Sin` of a multiple of π,
  `LambertW`, `Beta`, the exponent of a power). They evaluate nothing, so only
  condition 1 applies.
- **Sums and products.** They record each operand at its turn
  (`ReadAgainForms`), which is more precise than condition 3. They keep that
  record.
- **Integer parameters** (`exactIntegerOperand()`). The operand is evaluated
  exactly first, once, so there is no second evaluation.
- **Evaluating every operand exactly first, for all operations.** It would
  remove the whole problem, but `ARCHITECTURE.md` records that it was measured
  and was too slow (80 ms against 5 ms for a sum of 1,000 fractions).

## Stages

| Stage | Work                                                                                                       | Results that change                    |
| ----- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 0     | A test with the table of operations and the three ways to pass the operand; the known differences are listed in it | none                           |
| 1     | The function; `exactRealValueOf()` and the number operations use it (`GCD`, `Congruent`, `ContinuedFraction`, `DecimalString`, `Element`, `Quantile`, `Mean`, `Sinc`); `Arcsin` tests condition 2 in full | fixes CE-4464, the numbers of CE-4462, and part of CE-4466 |
| 2     | The matrix operations and `Floor` of a list use it                                                         | fixes the rest of CE-4462              |

Each stage stops staged. `ARCHITECTURE.md` ("What `.N()` promises") names
the function in stage 1, so that a new handler uses it.

## Checks

- The 28 operations and the 16 programs again after each stage: only the listed
  differences change.
- The tests of each area after each stage; the full suite once after stage 2.
- The time of `N()` for `Floor`, `Less`, `GCD`, `Mean` and `MatrixPower` before
  and after: the function runs only where a second evaluation runs today.

## What this gives

The gain in lines is small: each place loses 5 to 10 lines of tests and
comments (an estimate). The gain is that a new handler cannot omit a condition.

Two limits:

- The stages do not fix CE-4466 completely. When a later operand can write a
  variable (the effect `scope`, or unknown effects, as those of a host function
  declared `pure: false`), the function gives no value and the approximation is
  used. `LCM` then gives `NaN` and not `9`, but `Mod` and `<` next to a jump can
  still be wrong. A separate change fixes these: it records each operand at its
  turn (`boxed-expression/operand-record.ts`). An operand that calls a function
  whose body reads the assigned variable keeps its approximation.
- A matrix operation in a user function does more work under `N()`: it evaluates
  the recorded matrix exactly, as the same operation does outside a function.
