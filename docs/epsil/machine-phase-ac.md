# Phase AC — Independent symbolic uses

[Phase AB](machine-phase-ab.md) required every substitution in the program
to use the same polynomial coordinate. An unrelated numerical kernel could
therefore rule out materialization. The immediate problem was the scope of
the proof. A new boxed representation for all values would leave that
problem in place and take numerical work out of the shared optimizer.

## Acceptance and evidence

The [mixed program](../../test/epsil/machine-symbolic.test.ts) has five
consumers. Two read coefficients, two sample materialized values and one
uses a scalar IR kernel. With polynomials x + 2 and 2y² + 3 and the
numerical formula (z + 1)², the expected result is
`[[1,2],[2,0,3],5,35,9]`. The JIT-off machine interpreter returned this
value without diagnostics. The test checks the selected routes and two
runs from one link. A second example maps expansion over a mixed list,
samples each element in a callback and samples a second polynomial.
Its interpreter result is `[[6,11,4],5]`.

The negative controls cover a shared lexical function, a shared alias,
mismatched rule keys, effects in a point, escaping handles and a list
at a scalar coefficient consumer. Admission still applies to the entire
program before entry. The machine examples check independent expected
values. A replay alone establishes repeatability.

## Placement and cost of the design

- The [use traversal](https://github.com/cortex-js/compute-engine/blob/da97bf9316e408249ac1049213ca51aaa4a39bc3/src/epsil/machine-polynomial-plan.ts) starts
  at binding IDs established by definition-backed polynomial construction
  or coefficient extraction. Each reached occurrence records one owner
  and a scalar, possible vector or terminal use. A second path can widen
  a scalar to a vector and revisit its consumers. A competing owner
  declines at the shared site. The proof is conservative across calls
  of the same function and across uses of the same free binding.
- Coefficients and evaluated samples are ordinary numerical values.
  They can feed another component. The [formula planner](../../src/epsil/machine-formulas.ts)
  supplies the checked rule order once. Materialization claims the rules
  reached by its traversal, leaving other numerical signatures in order.
  This removes the duplicate rule parser, the single-coordinate program
  gate and the requirement to own every substitution. No planner was
  retired. Closed identities, recurrences and IR kernels still have
  distinct preparation and domain proofs.
- Only the [provider](https://github.com/cortex-js/compute-engine/blob/da97bf9316e408249ac1049213ca51aaa4a39bc3/src/epsil/machine-polynomials.ts) sees Core
  expressions. A link creates one private machine engine and checks the
  installed service definitions once. Each binding has a separate token
  store, including bindings with the same printed name. The emitted
  JavaScript addresses the chosen provider by binding ID. Arithmetic keeps
  its numerical implementation when called on numbers. Type erasure,
  lexical evaluation order, host admission and precision policy are unchanged.
  No source execution or retry occurs after entry.
- Lists, comprehensions and single-source Map use ordinary arrays and
  lexical callbacks. A symbolic input reaches the callback parameter.
  Its return value can leave the component through a numerical consumer.
  Nested symbolic vectors and a vector reaching scalar coefficient
  extraction decline. The existing degree and point guards still apply.
  The change adds collection flow rules and no operator registrations.

## What the inventory establishes

`node --import tsx scripts/epsil-structured.mts --barriers` reports
`dependencies` for unresolved reads alongside the first refusal.
Each entry lists the binding and the half-open UTF-16 ranges of top-level
statements reached through definitions and writes, including deferred
reads. This is a syntactic overestimate. It also includes unresolved
constructor names, ignores execution order and can continue past a numerical
exit. Island reads retain their own inventory. These records cannot certify
a second compiler refusal.

In circuits and control the four statements reached from R, L and C
include the three reached from s. K reaches four disjoint statements.
The first refusal is still the voltage-source constructor in the list
used by the Laplace model. That model requires symbolic values in variants,
a linear solve and complex sampling. The gain model needs indexed reads,
row mutation, division and a solve. Neither has a polynomial constructor
or coefficient extraction to seed the current proof. Adding a handler for
either named function would leave the general representation gap open.

## Application coverage

The compiler change at 09d397464 adds 105 net production lines across
four files, with two test files changed and no snapshots changed.
The mixed, mapped and derivative-plus-reordered-rules examples all
declined on the clean baseline c0e6ed8e6. They now run. This adds zero
complete applications. No application source changed.

| Sources | Profile | Compile / 44 | Finish twice | All checks | Passed checks |
| --- | --- | ---: | ---: | ---: | ---: |
| Portable 58787445f | Ordinary | 30 | 29 | 19 | 2,047 / 2,153 |
| Portable 58787445f | Bounded integers | 30 | 29 | 19 | 2,111 / 2,153 |
| Original 2236a9df9 | Ordinary | 30 | 29 | 10 | 1,929 / 2,153 |
| Original 2236a9df9 | Bounded integers | 30 | 29 | 10 | 1,991 / 2,153 |

Every completion repeated its return value and ordered log. Optimization
still throws at the real substitution guard and contributes no checks.
The portable results match the clean baseline in both profiles, including
logs. The sole survey difference is the more specific denominator
diagnostic at `a / (x - r)` in polynomial algebra. Original totals match
[Phase AB](machine-phase-ab.md). Portable assertions measure agreement
under their own tolerances. This phase does not independently classify
the 42 remaining portable failures with bounded integers.

Run `node --import tsx scripts/epsil-structured.mts --json` with and
without `--words` under the box lock. To repeat the original survey,
extract `test/epsil/applications` from 2236a9df9 into a temporary
directory. From there run the current script by absolute path with
`node --import "$repo/node_modules/tsx/dist/loader.mjs"`, where
`repo` names the current checkout.

Nine first compiler refusals remain. Alongside circuits and polynomial
algebra, rewrite rules needs first-class Rule values. Engineering units,
generic algebra, symbolic calculus and verified numerics need type or
layout distinctions. Linear algebra needs matrix product selection and
number theory reaches PowerMod. Three programs first fail LaTeX admission
(72 of 79 islands fail individually). Two require module linking.

## Timing and generated code

The [structured benchmark](../../benchmarks/epsil-structured.mts) used
Node 26.13.0 with the box lock. Filter the ordinary baseline JSON lines
to the two completed controls below for `--survey`. The file also
contains an unfinished program without a return value, which the benchmark
cannot use. Each process warms up once and reports five-sample medians.

In the first separate runs, orbital compilation rose from 240 to 384 ms
and interpolation from 328 to 390 ms. One-minute load moved from 3.4 to
4.7 in the baseline window and 4.2 to 8.4 in the changed window. Repeating
in the order AC, baseline, baseline, AC under one lock
(load 7.1 to 5.8) gave these ranges of process medians. Times are in ms
and bytes include all helper bodies.

| Control | Revision | Body bytes | Compile | Link | First run | Replay |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Interpolation | c0e6ed8e6 | 36,890 | 326–331 | .0046–.0050 | 31.6–32.8 | 30.95–31.15 |
| Interpolation | 09d397464 | 37,074 | 343–349 | .0048–.0051 | 33.4–33.9 | 30.88–31.64 |
| Orbital | c0e6ed8e6 | 30,136 | 238–247 | .0051–.0054 | 7.65–7.90 | 7.05–7.09 |
| Orbital | 09d397464 | 30,136 | 237–251 | .0050–.0063 | 7.95 | 7.06–7.13 |

The large orbital slowdown did not repeat. Interpolation gained 184 bytes
of provider indexing and compiled about 5% slower in the repeat. Replay
ranges overlap. These short runs cannot separate the cost of analysis
from process variation.

## Next experiment

Generalize the scalar and vector use proof to indexed reads and immutable
record fields. Check that a structural consumer can recover its coordinate
after projection, that a numerical consumer still uses the IR and that an
unproved write declines before entry. Measure the two circuits dependency
sets independently. Neither declaration-level reachability nor a new
library registration proves that a symbolic solve is safe.
