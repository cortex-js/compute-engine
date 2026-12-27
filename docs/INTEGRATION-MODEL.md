# How an integral is evaluated

The evaluation of `Integrate` is in `src/compute-engine/library/integrate.ts`. The
definition of the operator is in the table of `library/calculus.ts`. This document
describes the order of the work and the rules that each part relies on. The names in
an integral (its variable, the bounds, the formulas it reads) are described in
[SCOPING-MODEL.md](SCOPING-MODEL.md), and the methods in
[definite-integration-reductions.md](definite-integration-reductions.md) and the
documents it links.

## The files

| File                              | Content                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------- |
| `library/integrate.ts`            | the steps, the exact methods, the numeric method for several limits             |
| `library/calculus-formulas.ts`    | variables, formulas, lists and calls of an operand, for every calculus operator |
| `library/integrand-quadrature.ts` | the quadrature of one integrand on one interval, also used by compiled code     |

`calculus.ts` imports `integrate.ts`, never the reverse. The two shared files import
none of the other three.

## The steps

1. `prepareIntegralInputs()` evaluates the bounds once.
2. Under `evaluate()`, `withSymbolicIntegrand()` hides the values of the
   coefficients, so that the closed form is a formula, and gives them back after.
3. `valueOfIntegral()` runs the steps of `INTEGRAL_STEPS` in order.

A step is a function that receives an `IntegralCall` and does not change it. It
returns one of three answers:

- an expression: the value of the integral;
- `'unevaluated'`: no later step may try this integral;
- `undefined`: the step does not apply, and the next one runs.

**The order is part of the behavior.** A step relies on what the steps before it
refused. A new step goes where the steps before it have refused what it cannot read.

**Six steps change the integrand** (a block, a variable that is not written, a called
parameter, a distribution, a called function, a user function with a library name).
Each one evaluates a new integral, which goes through all the steps again. This
repeats almost no work, because these steps come first.
`integralWithInlinedCalls()` runs the steps on the new integral itself, and not
through `valueWith()`: with `k := 2` and `g := t ↦ 2k·x`, `∫₀¹ Σₖ g(k) dx` over 3
terms would be `3k`, not 6.

**The exact method is a loop over the limits**, from the last to the first
(`integralByAntiderivative()`). The value over a limit is the integrand of the next
one. Code that runs in it reads the integrand again (`liftIntegrand()`), because the
names have other definitions while their values are hidden.

**An integral that is written back** is a function of its own variable only, when the
limits name all the parameters of the integrand (`inVariable()`). The numeric method
declines a parameter that no limit names, so `evaluate().N()` would have no value.

## A list as a bound

An integral with a list bound is the list of the integrals over its elements
(`integralOfEachBound()`), for every integrand and before a method is chosen. The
tests for a pole and for the value at a bound read one bound, not a list.

- A matrix gives one integral for each entry, row by row.
- A list that the integrand reads (a constant, a variable of the program, a
  parameter, a local) is paired with the bound: element `i` with element `i`. This
  is done before the integral is computed, and not in the closed form
  (`integralsOverPairedLists()`).
- Lists of different lengths are one `incompatible-dimensions` error.
- In the list, the condition of an element (`If(0 < s, …)`) is decided with the
  current values when it is true (`withDecidedElements()`). A false condition stays:
  the closed form is not the one for these values.
- The exact value costs one integral for each element. A bound with more than 100
  elements gives a lazy list, whose elements are computed when they are read
  (`integrateLongLists()`), except when one closed form is correct for every element
  (`hasOneClosedForm()`) or a parameter holds a list to pair with the bound.
