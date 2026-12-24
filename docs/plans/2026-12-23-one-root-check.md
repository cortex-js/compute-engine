# One root check for `solve()` and its explanation

Status: all the stages are written. The shared functions are in
`boxed-expression/solve-method.ts` and `solve-domain.ts`. "The
problem" and "What disagrees today" describe the code before stage 1, at
`8e49e5543163731ff88c309bf2c5efd3a3640d31`.

## The problem

The root finder (`findUnivariateRoots()`) gives candidate roots. Five steps then
decide what the answer is:

1. for an unknown declared `real`, use the roots with their conditions
   (`guardedRealPolynomialRoots()`);
2. refuse a list that is only a part of the roots (`partialRootListReason()`);
3. apply the assumptions on the unknown (`filterPeriodicRootsByAssumptions()`);
4. decide whether an empty list is an answer (`emptyRootsAnswer()`);
5. keep one root of each periodic family (`withoutPeriodicDuplicates()`).

These steps are written in full twice: in `_solveWithValuesRead()`
(`boxed-expression/boxed-function.ts`), and in `tracedRoots()`
(`boxed-expression/explain.ts`), which also records the steps for the reader.
The guide says that `explain('solve').result` holds the roots that `solve()`
returns. Nothing in the code makes this true.

`solve()` also does work before the root finder that `explain` does not do, and
the union of the roots of alternatives (`a ∨ b`) is written twice.

## What disagrees today

`solve()`, `explain('solve').result` and the `Solve` operator were compared on
2,506 cases: the equations of the solver and explanation tests and 41 templates,
each with six settings of `x` (no declaration, `real`, `integer`, `x > 0`,
`x > 3`, a value), and pairs of templates joined by "or".

`solve()` and `explain` differ in 101 cases:

| Cases | Cause                                                                      |
| ----- | -------------------------------------------------------------------------- |
| 66    | Systems: `explain` throws where `solve()` gives `null` (54), or lists equations where `solve()` gives a record (12). The guide documents the error. Not changed here. |
| 35    | Single equations and alternatives: the causes below.                       |

The causes, with a few more programs written by hand:

| Example                                 | `solve()`   | `explain`     | Cause                                               |
| --------------------------------------- | ----------- | ------------- | --------------------------------------------------- |
| `G + x = 3`, with `G := 2x²`            | `[1, -3/2]` | `[-2x² + 3]`  | `explain` does not read values and calls (CE-4098)  |
| `2x = 3`, with a user function `Divide` | `[3/2]`     | `[]`          | `explain` does not run under `withLibraryBindings()` |
| `3x ≡ 2 (mod 7)`                        | `[3 + 7k]`  | no answer     | `explain` has no step for a congruence (CE-4100)    |
| `x = ResidueClass(2, 7)`                | `null`      | `[]`          | `explain` does not test `holdsKindValue()`          |
| `x`, with `x > 0` assumed               | `[0]`       | `[]`          | `solve()` of a symbol checks nothing (CE-4310)      |
| `3`, or another symbol                  | `null`      | `[]`          | `solve()` of a number or symbol does not solve `3 = 0` |
| `x = 1 ∨ (x = 2 ∧ 2x = 4)`              | `[1]`       | no answer     | `solveOr()` loses the root 2 (CE-4308)              |

`solve()` is wrong for `x` with `x > 0` and in the last row. No difference comes
from the five steps themselves: the two copies agree today. The differences are in the code before
and around them.

## The design

**One function for a single equation**, in `boxed-expression/solve-domain.ts`,
where the functions of the five steps are:

```ts
/** The roots of one equation, or the reason why there is no answer. */
function rootsOfEquation(
  ce: ComputeEngine,
  equation: Expression,
  x: string,
  trace?: RuleSteps
): ReadonlyArray<Expression> | IncompleteReason;
```

It is `tracedRoots()` with an optional trace, the congruence and the residue
class test. `solve()` turns a reason into `null`; `explain` shows the reason.

**One function for the preparation**: `renameBindersOfUnknowns()`,
`readValuesAndCalls()`, then `renameBindersOfUnknowns()` again. `explain` calls
it, under `withLibraryBindings()`, and adds a step that shows the equation with
the values when one was read.

**One function for alternatives**: it receives the function that solves one
alternative, reads the unknown from a record, and merges the lists.

## Not proposed: the `Solve` operator

The `Solve` operator differs from `solve()` in 295 of the cases. In 189 of them it
gives families (`π/6 + 2πk`) where `solve()` gives principal roots. It also solves
over the complex numbers and applies side conditions: these are rules of its own. It uses steps 1, 2 and 4 with other arguments, and step 3 on the
families. One function for the three routes would need an option for each
difference, so it would be longer than the two copies that it replaces. The
operator keeps its code and calls the same small functions as today.

The operator also keeps a written name: with `G := 2x²`, `Solve(G + x = 3, x)`
gives `[3 - G]`, and `Evaluate(G)` reads the value. The tests use that form
(`formula-operator-reads-called-body.test.ts`). This plan does not change it.

## Stages

| Stage | Work                                                                                     | Results that change                              |
| ----- | ---------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 0     | A test that compares `solve()` and `explain` on a table of equations; the known differences are listed in it | none                         |
| 1     | `rootsOfEquation()` replaces the two copies                                              | none                                             |
| 2     | The shared preparation, the congruence and the residue class in `explain`                | `explain` only; fixes CE-4098 and CE-4100        |
| 3     | The shared union of alternatives; `solve()` of a symbol or a number uses `rootsOfEquation()`      | `solve()`, `Solve` and `explain`; fixes CE-4308 and CE-4310 |

Each stage stops staged. Stage 2 adds two step labels (`explain-labels.ts`) and
updates the guide page on explanations.

## Checks

- The 2,506 cases again after each stage: no change after stages 0 and 1, and
  only the listed causes after stages 2 and 3.
- The tests of the solver and of the explanations after each stage; the full
  suite once after stage 1 and once after stage 3.
- `solve()` must not become slower: it passes no trace.

## What this gives

The gain in lines is small: about 40 lines of code go away in stage 1. The gain
is that `solve()` and its explanation cannot differ for a single equation or for
alternatives, and that four open defects are fixed in the shared code.

The risk is low in stages 0 to 2. Stage 3 changes answers of `solve()`: it adds
roots that are lost today and removes the root 0 where the type or an assumption
excludes it. It also gives `[]` for `3`, as the `Solve` operator does, where
`solve()` gives `null` today.
