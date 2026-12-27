# The evaluation of an integral in named steps

Status: stages 0 to 5 are done; stage 6 is next. Line numbers and measurements are for
`acc64062d8e44c1b30fd2ce5d03d2940be3415d1`.

## The problem

The definition of `Integrate` has 2,095 lines in
`src/compute-engine/library/calculus.ts`. The function `integrate()` in its
`evaluate` handler has 1,830 of them, with 482 statements. It does four things:

| Part                              | Lines       | Code lines |
| --------------------------------- | ----------- | ---------- |
| Declines and rewritten integrands | 12417–12765 | 214        |
| Regions and residues              | 12767–12840 | 59         |
| Tests before the numeric method   | 12842–12882 | 24         |
| The numeric method                | 12884–13339 | 295        |
| The symbolic method               | 13341–14245 | 666        |

The parts share local variables, so a reader must follow all of them to change
one. The same work is also written several times:

- The names of the integration variables are collected in six places, with small
  differences.
- An integral over one limit is written back unevaluated in nine places, with
  the same code.
- The lengths of the list bounds are compared in five places in the file, two of
  them in this function.
- An integral with a list bound is computed in three ways: by element for a list
  of lists, by element in the numeric method, and with the whole list in the
  antiderivative in the symbolic method.

**The last one gives wrong values.** The tests of the symbolic method for a pole
and for a bound where the antiderivative has no value do not read a list. Under
`evaluate()`:

| Integral              | Value today    | Value for each bound alone |
| --------------------- | -------------- | -------------------------- |
| `1/x²`, −1 to `[1,2]` | `[-2, -3/2]`   | `+∞`, `+∞`                 |
| `1/x`, `[-1,1]` to 2  | `[ln 2, ln 2]` | `NaN`, `ln 2`              |
| `ln x`, 0 to `[1,2]`  | `[NaN, NaN]`   | `-1`, `-2 + 2 ln 2`        |

`N()` is right in the three cases. The first two are finite values of divergent
integrals. This is CE-4921.

## What was measured

**The tests cover the function.** The full suite runs 460 of the 482 statements.
The other 22 are listed in stage 0.

**The function calls itself through a new integral.** Five steps change the
integrand, build a new `Integrate` and evaluate it, so all the earlier steps run
again. In the full suite the function runs 22,058 times, 4,364 of them inside
another run. In the comparison tables (2,107 integrals) it runs 24,628 times,
20,262 of them inside another run; an inner integral is one of the reasons.

**One integral for each element of a list bound**, for every integrand and before
a method is chosen. A prototype widens `integrateNestedListBound()` to all the
list bounds:

- In the tables, no value is lost. 32 rows with no value get one, 76 rows with no
  closed form are a list of integrals in place of an integral with a list bound,
  and 10 rows have a simpler form (`1/2 · L · [1,4] + 0L` is `[1/2 · L, 2L]`).
- The three integrals above are right.
- In eight test files on list bounds, 313 tests pass and 3 fail (stage 3).

**The file.** Of the functions of `calculus.ts`, 102 (4,940 lines) are used by
`Integrate` only, and 46 (2,361 lines) by `Integrate` and other operators, such
as `NIntegrate`.

## The design

**A step is a function with a name.** It receives one record, the class
`IntegralCall`, and returns one of three answers, which were not told apart
before without reading the code:

```ts
type IntegralAnswer =
  | Expression // the value of the integral
  | 'unevaluated' // no later step may try this integral
  | undefined; // this step does not apply: try the next one
```

`integrate()` becomes the list of the steps, `INTEGRAL_STEPS`, in the order of today. The order is
part of the behavior: a step can rely on what an earlier one refused.

**The record holds what several steps read**: the engine, the operands, the
names of the variables, whether the value is numeric, whether every limit is
indefinite, and the integrand out of its function literal (computed when a step
first reads it). A step does not change the record.

**One helper writes an integral back**, `unevaluatedIntegral(expr, variable,
lower, upper)`.

**The symbolic method is a loop over the limits.** The body of the loop, 638 code
lines, becomes `integrateOverLimit()`, which has three steps of its own: the
reductions that need no antiderivative, the choice of the antiderivative
(provider or built-in), and its value at the bounds.

The value shield stays where it is: code that runs inside it lifts the integrand
again, because the names have other definitions there.

## Stages

0. **Tests** (done). `integral-steps.test.ts` has an input for equal bounds found
   by the sign of their difference, an endpoint still `NaN`, an error of the
   provider, a bound typed as a list whose value is not one, and the error of a
   list argument with a list bound. The default variable and the guards for
   operands that are not limits are removed: `IntegralCall` writes each limit as a
   `Limits`, and an operand that is not a limit is an error. The conversion is not
   in `prepareIntegralInputs()`: there, the bound of an inner limit written as a
   tuple loses the variable of the outer one (`NDSolve`, see also CE-5306). No input
   was found for two statements, which stay because each one refuses a wrong
   value: the verdict on a pole after a reduction (`definiteReduction()`), and a
   complex infinity at an endpoint (`antiderivativeAtBounds()`).
1. **The steps** (done), with no change of a value. The comparison tables have no
   difference, and the time of an integral is the same.
2. **The steps that build a new integral** (measured, not merged). There are six,
   with the one for a call that has the name of a library function. In 284 test
   files on integrals they answer 537 of 23,751 runs, and one of them follows
   another 5 times. The steps repeated before a new integral take 69 ms of 233 s.
   Five of the six are one call of `valueWith()`, so a merge removes no code.
   `integralWithInlinedCalls()` cannot use it: with `k := 2` and `g := t ↦ 2k·x`, `∫₀¹ Σₖ g(k) dx` over 3 terms would be `3k`, not 6.
3. **One integral for each element of a list bound** (done, CE-4921), in the step
   `integralOfEachBound()`, before the methods. A matrix bound goes through the
   same step, row by row. The list code of the numeric method, of the `NaN`
   integrand and of the symbolic method is removed.
   - The condition of an element (`If(0 < √(s⁻²), …)`) is decided with the values of
     its symbols when it is true (`withDecidedElements()`). A condition that is
     false stays: the closed form is not the one for these values.
   - Lists of different lengths in the integrand are one error.
   - A list that the integrand reads is paired with the bound before the integral
     is computed (`integralsOverPairedLists()`), and not in the closed form.
   - The exact value costs one integral for each element. The search for the
     antiderivative is about a fifth of that time.
   - A bound with more than 10,000 numbers is not split: CE-4975.
4. **CE-4948** (done): the integral that is written back is a function of its own
   variable only (`inVariable()`, in the helper of stage 1).
5. **The files** (done). `library/integrate.ts` has the evaluation of `Integrate`
   and the functions that only it uses. The shared functions are in two files that
   do not use each other: `library/calculus-formulas.ts` (variables, formulas,
   lists and calls of an operand) and `library/integrand-quadrature.ts` (the
   quadrature of one integrand). The definition of the operator stays in the table
   of `calculus.ts`. `calculus.ts` imports `integrate.ts`, never the reverse.
6. Move the rules to the model documents, add the entry in
   `docs/STATUS_REPORT.md`, and delete this plan.

Each stage ends with the full suite and is one commit. Stages 0 to 2 change no
value; if one does, it stops and the difference is reported.

## Decisions

1. **An integral with a list bound and no closed form is a list of integrals**
   (stage 3). `∫₀^[1,2] xˣ dx` is `[∫₀¹ xˣ dx, ∫₀² xˣ dx]`. _Recommended: yes._ A
   double integral written as two nested integrals gives this today. The elements
   hold the values of the bounds: with `a := 3`, the bound `[1, a]` gives an
   integral to `3`. The alternative is to put the elements back in one integral
   when none has a value: the output does not change, and the code for it stays.
2. **Move the code to other files** (stage 5). _Recommended: yes, last_, because
   the move makes a merge with other work in `calculus.ts` harder. The
   alternative is to stop after stage 4.

## Not in this plan

- The methods of integration themselves (`antiderivative()`, the definite
  reductions, the quadrature).
- The `type` and `canonical` handlers of `Integrate`.
- `NIntegrate` and the compiled code.
