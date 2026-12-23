# Phase U — Closed derivative equalities

The [Wallis check](../../test/epsil/applications/optimization.epsil)
compares `D(wallis(x), x)` with `3x^2 - 2`. The
[regression suite](../../test/epsil/machine-derivative-equality.test.ts)
uses the original function, check procedure and assertion. The JIT-off
machine interpreter and both runs of one linked program each recorded
one pass and no failures. Neither compiled run boxed an expression.

## Preparation

The differentiation variable is a local binder. Its counterpart in the
expected expression is a free name. The formula planner pairs the binder
with a single sibling expression containing an unresolved symbol of the
same spelling. It keeps that coordinate separate from substitution inputs.

Both expressions must close before the planner imports numeric declarations.
For example, `let n=2` does not license replacing the held coefficient
in `D(n*x^2,x)` with 2. The planner uses the existing differentiator and
requires identical symbolic structure after lowering. It never infers
inequality from a failed match.

Both positions share one private scalar kernel compiled by the shared IR.
The existing equality proof checks the consumer. A helper must be called
with all positional arguments and compare the parameters directly. Calling
the kernels at different points could make an assumed unreachable failure
log observable. Returning or displaying a formula declines before entry.

## Whole programs

Compared `scripts/epsil-structured.mts --json` with and without `--words`
at bb2ae9df8 and with the planner change. Only the optimization diagnostic
changed. The next stop is `solve(D(quartic(x), x) == 0, x)`. The application
expects the two distinct roots 0 and 9/4, including the repeated root 0
once. The later cubic solve also consumes complex roots.

Both modes compiled and replayed 25 of 44 unchanged applications with
stable summaries. Ten passed every check. Ordinary mode passed 1,605 of
1,786 checks and experimental bounded integers passed 1,667.
