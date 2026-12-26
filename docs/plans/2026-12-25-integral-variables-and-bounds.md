# The variable and the bounds of an integral are settled once

Status: stages 0 to 3 are done, with the recommended option of each decision.
Stage 4 is not started. "The problem" and "What was measured" describe the code
at `453e142f6315a7da3144a63150cba9c6f5fe1e49`, before stage 1. The rules of
stages 1 and 3 are in `docs/SCOPING-MODEL.md`.

## The problem

**The variable.** An integral can be written without its variable:
`\int_0^1 \sqrt{x}` is `Integrate(√x, Limits(Nothing, 0, 1))`. The canonical form
makes the integrand a function of `x`, and keeps `Nothing` in the limit. Each
reader then finds the variable again: `limitVariable()`,
`implicitVariablesRead()`, `limitsWithImplicitVariables()` and
`nIntegrateMultiple()` in `library/calculus.ts`, `implicitIntegrationVariable()`
in `integration-variables.ts`, and a second copy of the rule in
`binding-sites.ts` (`implicitIntegralNames()`). The scope of the integral does
not bind such a variable, so the code that evaluates a bound must hide its value
by name.

CE-3913 already writes the name in the limit, but only when it is the name of a
constant (`i`, `e`, `Pi`).

**The bounds.** Ten places evaluate a bound, with different rules about which
names are hidden. With `x := 5`, the integral from 0 to `x` is:

| Integrand | `evaluate()` | `N()`                | Expected  |
| --------- | ------------ | -------------------- | --------- |
| `2x`      | `25`         | `25`                 | `25`      |
| `3`       | `15`         | `15`                 | `15`      |
| `[1, 2x]` | `[x, x^2]`   | two integrals        | `[5, 25]` |
| `(1, 2x)` | `(x, x^2)`   | two integrals        | `(5, 25)` |

The bounds `x + 1`, `[x, 1]` and `[[x, 1], [2, 3]]` differ in the same way. With
a bound named `a`, all the routes agree. This is the cause of CE-4008.

A bound with no effect is computed up to 6 times by `evaluate()` and 2 times by
`N()`. A bound with an effect is computed once, because
`prepareIntegralInputs()` evaluates it before the routes.

## What was measured

A prototype writes the variable in every limit that takes a parameter of the
integrand, definite or indefinite. On the full suite, 114,772 tests pass and 10
change:

- 9 compare a MathJSON or LaTeX form, and see the variable in place of `Nothing`.
  No computed value changes in any test.
- 1 is the internal check of `parse-diagnostics.ts` (CE-1171), which reports a
  variable that the parser did not see. It must learn about this one.

Other results of the prototype:

- The LaTeX has its differential: `\int_{0}^{1}\!\sqrt{x}\, \differentialD x`.
- `\int_0^1\int_0^1 xy` was written `\int_{0}^{1}\!\int_{0}^{1}\!\left(xy;\right)`,
  and is now written with `dx` and `dy` (CE-4802).
- CE-4091 is not fixed. Its bound is bound to the wrong variable before the
  `canonical` handler of `Integrate` runs, so a written function literal must
  give its names earlier (stage 1).

## The design

**The variable is written once, when the integral is made canonical.**

- The integrand is a function literal: its parameters are known from its syntax.
  The names are written in the limits before the operands are bound
  (`canonicalizeBinder()`, `boxed-expression/box.ts`). The scope of the integral
  then binds all of them. This replaces the special case of CE-3913 and fixes
  CE-4091.
- The integrand is a formula: the variables are chosen from its canonical body,
  as today (`implicitLiteralParameters()`), and written in the limits.

After that, `Nothing` in a canonical limit has one of two meanings:

- the integrand has no variable (`\int_0^1 \pi`): the integral is
  `π·(1 − 0)`;
- the integrand is a single name (`\int_0^1 x`). The name can supply a formula
  at evaluation, so its variable is not known before. The evaluation already
  rewrites this integral with its variable, and keeps doing so.

`implicitIntegrationVariable()` keeps one caller for the second case.
`binding-sites.ts` keeps its rule for forms that are not canonical only.

**The bounds are evaluated once, in `prepareIntegralInputs()`.** This step
already does it for a bound with an effect. It does it for each bound, in the
scope where the bound is written:

- a name that the integral binds is the variable of an earlier limit and stays a
  symbol; a name of the caller is read, also when it has the same spelling;
- the value is exact, also under `N()`: a bound `2π` selects the residue method,
  and the numeric route takes the decimal value of the exact one. A sum, a
  product or an integral gets its decimal value, which takes less time;
- the routes receive the values and evaluate no bound;
- an integral with no closed form keeps its bounds as written, as a scalar
  integral does today: with `a := 5`, `∫₁ᵃ xˣ dx` stays `∫₁ᵃ xˣ dx`.

## Stages

0. **Tests that hold the current values** (done:
   `test/compute-engine/calculus/integration/integral-variables-and-bounds.test.ts`; the
   wrong rows are `test.failing`, and the number of evaluations of a bound is left
   to stage 3). A table of integrals: the integrand (a
   number, a formula, a list, a tuple, `NaN`, with `Abs`), the limit (named, not
   named, two limits, reversed), the bound (a number, the name of the variable,
   another name, a list, a matrix), under `evaluate()` and `N()`, with the number
   of evaluations of a bound. The wrong rows above are marked as such.
1. **Write the variable** (done). Update the 9 forms, the check of
   `parse-diagnostics.ts` and the compiled code tests. Close CE-4091 and
   CE-4802. Measure the time to box an integral: the prototype makes the
   integrand canonical twice.
2. **Remove the readers** that find the variable again (done).
3. **Evaluate the bounds once**, and remove the evaluations in the routes (done).
   Close CE-4008. It also closes CE-4381, and CE-4383 with its option A.
4. Move the rules to `docs/SCOPING-MODEL.md`, add the entry in
   `docs/STATUS_REPORT.md`, and delete this plan.

Each stage ends with the full suite. Stages 1 and 2 are one commit, stage 3 is
another. If stage 3 changes a value that the table does not mark as wrong, it
stops there and the difference is reported.

## Decisions

1. **The public form changes.** The MathJSON of an integral written with no
   variable has the variable, and its LaTeX has a differential that the user did
   not write. *Recommended: yes.* The form says what is computed, and it reads
   back as the same integral. The alternative is to keep `Nothing` in the output
   and the name inside only: each reader of the MathJSON then still needs the
   rule, and the LaTeX of nested integrals needs its own fix.
2. **Indefinite integrals too.** `\int \sin(x)` is written back with `dx`.
   *Recommended: yes*, for one rule.

## Not in this plan

- `Integrate(f)` with no limit: its variables follow another rule
  (`docs/SCOPING-MODEL.md`).
- `NIntegrate`, `Limit`, `NLimit`, `ND`, `D` and `Series` with no variable.
- Splitting the `evaluate` handler of `Integrate` into phases. It is easier after
  stage 3, and needs its own plan.
