# Phase W — Standard library inventory

First step of the [service selection plan](../plans/2026-12-22-epsil-service-selection.md).
The [catalog](../../test/epsil/library-coverage.tsv) covers every definition
from Core at `85b010e84`. It separates declared capabilities from executable
examples. This change leaves compilation and execution unchanged.

## Reproduce the inventory

Run from the repository root.

```sh
node --import tsx scripts/epsil-library.ts
node --import tsx scripts/epsil-library.ts --json
npx jest -w 2 --watchman=false --runTestsByPath test/epsil/library-coverage.test.ts
```

The [generator](../../scripts/epsil-library.ts) reads all definition tables
and resolves each name in a fresh machine engine. JSON includes signature
arms and standalone test inputs and expectations. Generating the catalog
does not execute those programs. The [test](../../test/epsil/library-coverage.test.ts)
checks the catalog against the current engine and runs the examples.
When a definition changes, review the differences, update classification
and examples as needed, then redirect the first command to
`test/epsil/library-coverage.tsv` and rerun the test. Avoid editing the
generated rows by hand.

## Baseline

The 19 libraries supply 737 operators and 52 values. Physics supplies
only values. There are 28 operators with a top-level union or intersection,
giving 786 signature entries when split once, including generic functions.

| Dimension | Counts |
| --- | --- |
| Source form | 609 named, 27 operator tokens, 50 grammar constructs, 24 relations, 7 keywords, 4 literal constructors, 2 single-letter canonical names, 1 engine-bound spelling, 13 internal |
| Evaluation metadata | 55 explicit operand role handlers, 143 lazy defaults, 539 eager defaults |
| Standalone planner candidates | 39 math, 11 tensor, 254 other services, 433 unlisted |
| Standalone examples | 25 live real inputs tested at two values each, 7 fixed replays, 5 expected declines |

The source column identifies the primary spelling category. A grammar
node may occur only as part of a larger construct. The evaluation column
describes operand handling. Eager operands can still include callbacks.

The candidate column queries the existing planner with bare names. It
counts a candidate even if every argument still needs validation. An
unlisted operation may compile through control flow, a prepared Core
call or specialized lowering. For example, And is unlisted and its scalar
case succeeds. Use per-call decisions after lowering to measure actual
implementation selection in the next phase.

## What the examples establish

29 operators have at least one successful standalone example in this
suite. The other 708 have no example here. Each live real case links once
and compares two inputs with independent JIT-off machine evaluations.
The fixed cases check Core's printed value and both compiled results.
The scalar host separately accepts scalar And and declines the tested Sort
and Length calls. Other host cases and unexercised overloads remain open.

Sort illustrates why coverage needs separate entries for each source form.
Integer and real lists, a string and an inline key work. The qualified call
`std::sort([2,1])` stops at Module. A named Length key stops at the service
signature. The two symbolic examples both stop at the free variable,
although Core orders one and preserves an unevaluated Sort for the other.
The remaining decline is a list-valued And. These cases pinpoint the
first barrier without implying how later stages would behave.

Next, record the retained implementation and dependencies per occurrence,
including calls eliminated by fusion. Compare the result against current
emission before changing selection. Keep the application census separate
from these small tests.
