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

## Inspect the selected implementations

The private structured compiler accepts `inspectSelection: true`. The
[report](../../src/epsil/machine-selection.ts) is available on a successful
compilation as `program.selection`. Ordinary compilation omits that property.
There is no change to the public scalar host. Run the first command for
the library examples. Run the other two under the shared box lock for the
applications.

```sh
node --import tsx scripts/epsil-library.ts --selection
node --import tsx scripts/epsil-structured.mts --selection
node --import tsx scripts/epsil-structured.mts --selection --words
```

All three commands compile without running the resulting programs. The
library command writes one JSON array. The application commands write one
JSON object per entry. For each single-file application they also compile
with inspection disabled and compare emitted JavaScript and external
requirements or the complete failure diagnostic. A discrepancy fails the
command. Multi-file entries still need module linking.

Read `entries` as decisions made during lowering. A loop can execute one
entry many times. A conditional can skip it altogether. A single source
operation can also require multiple decisions. Each entry carries the
operator or implementation name and a copy of its source range when
available. The entries and dependency arrays are frozen.

| Route | Interpretation |
| --- | --- |
| `linked` | A retained reference to a runtime slot. Check arity and backing math or tensor kernels separately. |
| `activation` | The runtime supplies the operation for each run. |
| `slice`, `words` | The shared IR accepted a numerical slice or the private bounded integer path selected a kernel. Only successful slices publish their operations. |
| `native`, `control`, `literal` | Direct scalar comparison, conditional or logical control, list or dictionary construction. |
| `helper` | A direct helper such as residue, incremental update or substitution. |
| `prepared-core`, `injected-core` | A Core result prepared once or a call requiring the live solver at link time. |
| `solver`, `formula` | A prepared numerical model or a symbolic kernel. |
| `log` | A console output site. |

The top-level `services` list describes the host's obligations. The
selection's `math` and `tensors` lists give the retained kernel requirements,
including implicit dependencies. Slot numbers can have gaps after fusion.
In `[log(100),log(8,2),log(100)]` all three calls use slot zero, but both
`Log/1` and `Log/2` are required. The
[selection tests](../../test/epsil/machine-selection.test.ts) check this
and compare execution with the expected values.

At the inspection baseline the 37 library examples produced 32 compiled programs and five declines.
The compiled examples contain 32 linked references, three list literals
and one control decision. The inline sort key accounts for a second
reference in one program. Even integer Sort uses a linked service here.

The report covers retained service references and selected specialized
paths. It omits some structural operations, direct helpers, user function
calls and the interiors of prepared templates. Absence from the trace
cannot establish lack of support. Treat the report as evidence for
designing the manifest. The linker still uses the existing service plan.

## Application baseline

Both arithmetic profiles matched their uninspected controls on all 42
single-file programs at `52d165a4d` with inspection added. Each profile
compiled 26, declined 12 and reported four invalid inputs. Two further
entries require module linking. This comparison checks compilation only.

| Recorded decisions across 26 compiled programs | Ordinary | Bounded integers |
| --- | ---: | ---: |
| Linked references | 15,254 | 15,244 |
| Distinct slots summed per unit | 1,427 | 1,424 |
| Distinct linked names across units | 290 | 290 |
| Direct helpers recorded | 417 | 415 |
| Operations accepted in numerical slices | 120 | 120 |
| Bounded integer kernels | 0 | 6 |
| Prepared Core results | 3 | 3 |
| Numerical solver sites | 5 | 5 |

In ordinary mode the most frequent linked name is At with 2,119 references.
Length has 622. Sort has 65 across 18 programs, with 39 unary and 26 binary
references. These counts describe emitted references, so they cannot
establish where execution spends time. They exclude specialized routes
such as a pipe with a Sort stage. Helper names can denote pipe modes and
formula names can be local bindings. The 114 linked references without a
source range all refer to Not.

Use Sort to test sharing a slot across calls with compatible contracts
and separating slots when argument representations require different
implementations. Keep At and Length as controls for frequent operations
where adding a per-access type test would be expensive.

## Type-directed Sort

At `4f20f2c60` the private service plan interns slots by implementation
identity. The selection report keeps both the library name and the linked
implementation. A direct unary Sort can use `Sort.numeric` when the checked
library call and storage proof agree. The proof accepts dense numeric
literals including immutable real inputs, declared numeric list parameters
and immutable aliases with sufficient type information. Uncertain inputs,
callbacks, bare function values and strings keep the general Sort service.
Lexical definitions take precedence over both. No runtime type scan is needed.

Both numeric lanes use the shared JavaScript IR's stable, NaN-last copy.
The first implementation compiled a separate vector expression. That
required a scratch engine even for a program consisting solely of a sort.
At `6ce864dd5` the linker uses the same JavaScript helper directly and
requests the scratch engine only for kernels that need one. The
[tests](../../test/epsil/machine-sort.test.ts) cover both slot orders,
repeated numeric calls, signed zeros, empty inputs, fresh copies and replay.

Of the 65 linked Sort references, four in statistics and one in probability
and simulation select the numeric kernel. Probability and simulation also
retains four general calls. In ordinary mode the JSON lines from
`node --import tsx scripts/epsil-structured.mts --json` matched the
`cd6486326` baseline byte for byte across 44 entries, including diagnostics,
summaries and logs. Ten passed all checks, 15 completed with failed checks,
and optimization still stopped at the existing substitution error. The
other 18 entries did not compile.

### Paired measurement

Run from the final checkout with a sibling checkout at `cd6486326`.

```sh
node --import tsx benchmarks/epsil-sort.mts ../wt-sort-selection-baseline
```

Node v26.13.0, TypeScript sources via tsx, standalone machine precision,
three warmups and eleven alternating paired rounds. Each replay batch
followed a checked first run. Batches used 3,000 runs except for the
256-element list, which used 300. Each column gives baseline → final
medians. Body sizes exclude linked services.

| Case | Compile ms | Link µs | Replay µs | Body bytes, both |
| --- | ---: | ---: | ---: | ---: |
| String control | 7.26 → 7.02 | 1.50 → 1.29 | 21.23 → 21.77 | 25 |
| 8 integers | 6.60 → 6.00 | 0.92 → 0.83 | 18.45 → 17.96 | 36 |
| 256 integers | 6.23 → 6.26 | 0.87 → 0.92 | 31.68 → 28.05 | 934 |

All route and output checks passed. One-minute system load was 18.9
at the start and 18.5 at the end on 18 cores. Treat these timings as
preliminary. The string control moved about as much as the small integer
case, and these measurements establish no whole-application speedup.
