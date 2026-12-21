# Standalone Epsil machine plan · 21 December 2026

Keep the private `structured: true` choice. The [previous validation](whole-program-validation-2026-12-21.md)
established five applications and 90 differential cases. This change tests
whether numerical functions can use the shared optimizer while retaining the
same execution boundaries. The [program contract](../plans/2026-12-19-epsil-program-compilation.md)
and [IR decision](../plans/2026-12-20-epsil-program-ir.md) still apply.

## Representation and verification

1. [Preparation](../../src/epsil/compile-program.ts) passes the existing
   scope walk and the isolated, statically checked program to the
   [plan](../../src/epsil/machine-plan.ts) before the engine pops its scope.
   Check the statement permutation for bounds, uniqueness and cardinality.
   Join the resolver's identifier sites to source occurrences once. Two
   spellings of the same name may have different binding numbers. A rest
   pattern's identifier begins after the ellipsis.
2. Retain the resolved tree as the control flow. Tables on its nodes carry
   binding numbers, direct lexical captures, writes, machine storage and
   canonical operations. The [emitter](../../src/epsil/machine-program.ts)
   checks captures against the active environment. A nested function uses
   the same JavaScript location as its enclosing function. Erase type
   annotations after reading parameter representations and constructor
   layouts. Synthetic placeholders, layout tags and some lowered names
   without resolver occurrences still require lexical names.
3. Follow surviving operand identities through the source metadata objects
   forwarded by boxing. Compare identities in canonical argument order.
   A reversed pair executes once each in that order, preserving its argument
   positions. A detected permutation across flattened subexpressions declines.
   No sorting by source coordinates. This correspondence only covers
   surviving occurrences. It cannot certify arbitrary canonical rewrites.
4. During lowering collect static runtime calls by slot, with call arity
   or dynamic use, surviving checked signatures and error behavior. Verify
   each required function before constructing the entry. Internal helpers
   for patterns, storage and control flow remain direct calls. Random state
   belongs to each invocation. The host signature is synchronous
   `log(string) -> void`. Link requires it before entry. A thrown host
   failure carries its cause and the range of the executing print. No
   replay. Ordinary error values remain distinct from NaN. This is still
   short of the general statement diagnostic protocol.

## Numerical boundary

The [slice selector](../../src/epsil/machine-slices.ts) tries an enclosing
body before its children. A region has one scalar result. Its inputs are
immutable machine numbers, including typed parameters and captures.
Local declarations, updates, literal ascending unit ranges and a guarded
while loop can stay inside. Writes to outer locations, dynamic shapes,
user calls and host effects keep structured control. An IR decline leaves
smaller regions eligible. Internal compiler errors propagate.

Use the shared lowering, passes, verifier and JavaScript printer. Supply
typed leaves and raw arithmetic with constant folding off. In a probe,
canonical boxing reduced `(x-x)/(x-x)` to 1. The emitted machine division
gives NaN. Keep generated lexical slots disjoint from printer temporaries.
The existing broadcast kernels serve operations outside a region. Prepare
only referenced operators and overloads, including dependencies of updates,
reductions and the residue helper. A first-class or spread call can require
both logarithm signatures. This is static reachability, including uncalled
functions and untaken branches.

The Newton iteration in `orbital-mechanics.epsil` compiles as a function
with direct trigonometry. Its standalone test uses two input pairs.
Compiling this extract does not count as compiling the application.

## Validation and reproduction

Run the following commands under the shared box lock in an isolated tree.
For a baseline, set `bench` to the absolute path of the new harness before
changing to the older checkout.

```sh
bench="$PWD/benchmarks/epsil-structured.mts"
node --import tsx "$bench" --smoke
node --import tsx "$bench"
node --import tsx scripts/epsil-structured.mts
node --import tsx scripts/epsil-structured.mts --compare graph-algorithms bioinformatics calendar-and-scheduling monkey-interpreter text-and-data
npx jest -w 4 --runTestsByPath test/epsil/machine-*.test.ts test/epsil/compile-program.test.ts test/epsil/program-numeric.test.ts test/epsil/compile-cell.test.ts
npm run test:core
```

The baseline and candidate are separate Node 26.13.0 processes running
TypeScript sources through tsx on the same 18-core machine. Each case has
one warmup preparation and five fresh preparations, each followed by link,
one checked execution and ten checked replays. Report the median preparation
and median per-run time across the five batches. The harness counts bytes
of all JavaScript Function bodies constructed during compilation, including
wrappers and numerical kernels. It also reports entry source alone.
Instrumentation adds overhead. These are warm process times, with fixed
case order and no confidence interval.

### Matched comparison

The candidate tree matched `0669aeceb`. For the baseline take `da715f669`
plus the unrelated changes from `372a2803e`. This keeps the engine and
application sources identical and excludes only the compiler and test
changes from `3b74e50cc` and `0669aeceb`. Run candidate, baseline,
baseline, candidate, then reverse that sequence. The one-minute load
averages ranged from 3.8 to 8.0. Each cell below gives baseline → candidate,
taking the median across the four process medians per version. For the
last row sum the five application values in each process before taking
the median. The 1,000-iteration control is separate.

| Case | Compile ms | Replay ms | Entry bytes | All body bytes | Bodies |
| --- | ---: | ---: | ---: | ---: | ---: |
| loop | 26.43 → 11.29 | 0.08140 → 0.00712 | 149 → 550 | 4228 → 598 | 35 → 1 |
| graph-algorithms | 257.08 → 241.36 | 23.52 → 23.23 | 32310 → 31653 | 36389 → 32883 | 35 → 10 |
| bioinformatics | 163.84 → 164.52 | 33.33 → 33.13 | 22564 → 22088 | 26643 → 23156 | 35 → 9 |
| calendar-and-scheduling | 212.17 → 209.41 | 5.18 → 5.30 | 28209 → 27465 | 32288 → 28806 | 35 → 11 |
| monkey-interpreter | 338.64 → 328.14 | 10.28 → 10.67 | 44410 → 43660 | 48489 → 44475 | 35 → 7 |
| text-and-data | 223.20 → 224.06 | 4.72 → 4.74 | 32710 → 31562 | 36789 → 32798 | 35 → 10 |
| Five applications | 1201.57 → 1168.34 | 77.07 → 77.81 | 160203 → 156428 | 180598 → 162118 | 175 → 47 |

The control accumulated `2*i+1` to 1,002,000. Its replay was about 11.4
times faster. The larger entry includes all the loop arithmetic. Across
the five applications the generated body count fell 73% and total body
bytes fell 10.2%. An earlier build with four-character slot prefixes grew
all five programs despite fewer kernels. A one-character prefix disjoint
from the IR temporaries removed that cost.

Application preparation fell 2.8% and replay rose 1.0% by these medians.
The process totals ranged from 1,183 to 1,232 ms before and 1,142 to
1,413 ms after for preparation, and 76.44–79.64 ms before and 76.53–80.50
ms after for replay. Calendar alone took 382 ms to prepare in the first
candidate process. Keep that observation. These overlapping ranges do
not establish a general application speedup. Collection and procedure
work remains outside the scalar slices.

## Correctness and coverage

At `0669aeceb` each compiled entry ran twice without boxing at link or
execution. The JIT-disabled machine interpreter independently matched
the summary and empty failure log. The unchanged counts were 64 for graph
algorithms, 42 for bioinformatics, 89 for calendar and scheduling, 30 for
the Monkey interpreter and 47 for text and data. Total per run was **272**.

The [differential suite](../../test/epsil/machine-differential.test.ts)
grew from 90 to 103 cases. It exercises closure activations, shadowing,
sequence patterns, reordered sums, polynomial bodies, local mutation,
range and while loops, effect boundaries, reductions and overloads.
Separate tests pin the machine pole, service location and cause, fresh
inputs, kernel counts, shared loop body and the Newton iteration.
The ten focused suites passed 340 tests. The 26 core suites passed
5,782 with 12 skipped and all 1,357 snapshots intact. TypeScript checks
included explicit compilation of the private tests. Dependency, Oxlint
and trap checks passed. The nightly check of the earlier baseline
`4bd970419` failed in `ir-slice-glsl` and `runtime-error`. Neither suite
was changed here.

### Moving to ten and twenty

Both inventories gave **5 passes, 33 declines and 4 invalid inputs**
among 42 top-level single-file applications. Multi-file projects were
outside the survey. Of five changes in the first reported obstacle,
three now identify the reordered expression inside its function. The
other two reach `Dot` in ode-solvers and `i` in signal-processing.
A first obstacle reveals nothing about the number behind it.

- **Ten** looks like a reasonable next experiment. Start with the two
  `Mean` users (discrete-event-simulation and machine-learning), the two
  `Partition` users (error-correcting-codes and quantitative-finance)
  and data-wrangling (`GraphemeClusters`). Check scalar versus collection
  results, empty inputs, partial partitions and grapheme boundaries.
  Reuse existing numerical and text services. Recount complete applications
  after each group. No single operator is a promise of a pass.
- **Twenty** needs evidence for more than scalar admission. Four first
  declines involve matrix products, two involve `Dot` and one involves
  `Transpose`. Pass verified shapes to the existing tensor lowering where
  available. Keep dynamic shape, alias and failure decisions in the plan.
  The three remaining reordered expressions need correspondence through
  flattening. Generic layouts, overloaded definitions, held arguments,
  complex and symbolic values require separate representation decisions.
  Four sources need LaTeX support even to parse. The current census does
  not establish twenty reachable programs.

For either milestone require unchanged self-checks, an independent reference,
repeatable effects and differential tests of each capability. Keep dynamic
errors, budgets, publication and stale-session handling outside any rollout
decision. No public API, notebook, CLI or precision default changes here.
