# Phase T — Comparison chains

Brent's method in [optimization.epsil](../../test/epsil/applications/optimization.epsil)
uses `lo < s < hi` to decide whether to accept an interpolation step.
The [regression suite](../../test/epsil/machine-comparison-chains.test.ts)
runs the original definition and all three checks with the JIT disabled,
then twice through one linked artifact. All three runs found the root
2.0945514815423265 in eight function evaluations. Neither compiled run
boxed an expression.

## Evaluation order

The planner matches a chain to its checked operands before erasing types.
The emitter stores each reached operand once and reuses a single binary
service slot for every adjacent comparison. Scalar chains stop at the
first false link. Both directions evaluate effects from left to right.
With `tick` recording and returning its argument, `tick(1) > tick(2) > tick(3)`
records 1 and 2 and skips 3. A pure descending chain may have an ascending
canonical form. The planner matches its types back to the source order.
Mixed comparisons such as `a < f() <= c` are already two comparisons
joined by `And`. The second call to `f` happens only if the first
comparison succeeds.

A skipped term must not determine the shape of the result. The planner
uses the existing rank analysis for uncertain scalar tails. Pure ordered
comparisons of lists combine masks element by element. An imaginary
component makes a value unordered, so all four order tests return false.
Effectful collection chains decline because threading can defer evaluation
of the elements. Collection equality chains decline because the engine can
select whole-value equality using information from more than one pair.

The library signature for `Equal` now accepts two or more arguments,
matching the existing evaluator. This removes an unexpected-argument
diagnostic on the last operand of `1 == 1 == 2`.

## Whole programs and validation

Compared the 44 unchanged applications at 79d592c3c before and after this
change using `node --import tsx scripts/epsil-structured.mts --json` with
and without `--words`. Only the first diagnostic in optimization changed.
The planner now reaches the symbolic equality involving `D(wallis(x), x)`.
That application still declines before entry.

Both modes compiled and replayed 25 programs with stable summaries.
Ten passed every check. Ordinary mode passed 1,605 of 1,786 checks and
experimental bounded integers passed 1,667. The held stencil method in
sparse-matrices retained its baseline 59 of 60.

The isolated full suite passed 108,635 tests and all 4,124 snapshots.
After the final change to skip comparing a held operand when the previous
link was false, repeated both corpus runs, 771 focused tests and 6,009
core tests (12 skipped, 1,357 snapshots unchanged). Five previous
decline tests now check the interpreter result.
