# Phase R — Capturing coefficients at formula construction

A loop can now construct a local objective from fixed formulas and
changing real coefficients. The [regression suite](../../test/epsil/machine-formula-captures.test.ts)
uses the original functions in [optimization.epsil](../../test/epsil/applications/optimization.epsil).
All successful controls run twice per link without engine boxing.

## Semantics

A formal can supply a fixed formula when every direct call supplies the
same immutable program binding. A variable list can be forwarded when
every caller supplies the same literal sequence of distinct free names.
Check every use before erasing those arguments. Mixed orders at this
boundary decline. Separate prepared records can still carry different
orders through the same evaluator, as in [Phase Q](machine-phase-q-2026-12-22.md).

The planner treats local numerical reads in arithmetic as independent
real inputs. It checks initializers, callers and writes, differentiates
with respect to the coordinates, and emits shared scalar IR kernels.
Constructing a record binds the current coefficients to the leading
kernel parameters. The remaining parameters follow the coordinate list.
Later writes cannot change a stored objective or gradient. Calls and
writes inside the captured arithmetic decline before entry.

For example, with coefficients 3 and 7 the formula 3u² + 7v at [5, 2]
in v, u order gives 47 and gradient [7, 12]. The compiled program and
JIT-off machine interpreter agree after both coefficients are reassigned.

## Numerical checks

The Newton system section passes five checks including the symbolic
Jacobian, the exponential term and the independent FindRoot comparison.
The interpreter and compiled program both return
[1.0041687384746592, −1.72963728702587].

The constrained solver builds a new objective with each multiplier
update. A separate three-round call checks the point, multiplier and
violation history against bisection on the stationary equations.
For multiplier λ, the stationary point has x = 2/(1+λ) and y = 1+λ/2.
Solve λ = λ_old + 10(x² − y) each round. The compiled violations are
approximately 0.068405, 0.003067 and 0.00014038.

**The original six-round calculation fails in both machine routes.**
In a section probe the sixth compiled inner solve reaches its iteration
limit. The failure variant projects to NaN, and the next substitution
throws. The JIT-off machine interpreter reports that x must be a list
and received NaN. The projection proof checks the actual producer's
success payloads. A NaN failure arm is allowed only with an immediate
required list argument at the substitution boundary. The original match
and failure path still execute. No retry or tolerance change is involved.

## Whole programs

Compared `node --import tsx scripts/epsil-structured.mts --json` with
and without `--words` in isolated checkouts of b8cb36758 and 24c08cb7f
plus these compiler changes. The two base commits differ only in agent
instructions. Only the optimization diagnostic changed, from `LA` to
`derivative(f)` in the scalar Newton method.

| Route | Compiled and replayed | All checks pass | Checks passed |
| --- | ---: | ---: | ---: |
| Machine | 25/44 | 10/44 | 1,605/1,786 |
| Experimental bounded integers | 25/44 | 10/44 | 1,667/1,786 |

The full suite passed on the merged baseline. For this change, 26 of
27 focused suites passed on the first run. One old test expected a
decline for a single fixed order. Both routes returned 1. With that
case checked for agreement and a mixed-order decline added, all 28
tests in the affected suite passed on rerun. The combined checkout
passed 6,009 core tests with 12 skips and 1,357 unchanged snapshots.
