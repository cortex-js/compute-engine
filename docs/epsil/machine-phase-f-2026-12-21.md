# Ten standalone Epsil applications · 21 December 2026

**Ten unmodified single-file applications pass 627 checks per run.** Each
entry was linked once and run twice. A fresh machine-precision engine
with JIT off separately reproduced each summary with no failure output
or error diagnostics. This checks observable summaries and effects.
It cannot compare every intermediate value inside a self-check.

| Revision | Passing applications | Checks per run | Differential cases |
| --- | ---: | ---: | ---: |
| Phase E `e39c2a5f8` | 5 | 272 | 103 |
| Tensor and collection services `c548f6322` | 8 | 451 | 135 |
| Methods, sets and propositions `63625b468` | 10 | 627 | 160 |

The [application test](../../test/epsil/machine-applications.test.ts)
requires the injected log service, no calls to it, and no engine boxing
during linking or either run. The [differential tests](../../test/epsil/machine-differential.test.ts)
compare machine values, tuple shapes and ordered output and also pin declines.

At `63625b468` all 26 core suites passed (5,782 tests passed and 12
skipped), as did all 20 targeted suites (927 tests). The latter include
the applications, differential suite, compiler, collection iterators and
Boolean library. Type checks, dependency cycle detection, lint and the
automated trap scan passed. No snapshots changed. The full nightly run
on **pre-Phase F** revision `e39c2a5f8` failed in
`ir-slice-glsl.test.ts` and `runtime-error.test.ts`. The targeted results
do not establish a green full suite.

## Survey and selection

The [Phase E survey](machine-plan-2026-12-21.md) counted 42 top-level
files. Repeating it gave five passes, 33 declines and four invalid inputs.
The final inventory gave ten passes, **two compiled failures**, 26 declines
and the same four LaTeX parse failures. The two directory projects are
outside both inventories. No application, expected value or tolerance changed.

To look beyond the first decline, I inspected later calls and used temporary
compile-only probes with inert names for missing operations. No such code
ran or counted. The more useful filter was to run the independent reference
early, before investing in another group of operations.

- Mean and bin counts let discrete-event-simulation run. It passes 80/86,
  with six strict comparisons affected by binary64 arithmetic. For example,
  `(4/5)/(1-4/5)` gives 4.000000000000001. The machine interpreter retains
  some rational intermediates and passes 85/86. Machine-learning also needs
  population variance and implicit broadcasting. Its reference passes
  50/53, including failures in the group and training means.
- Partition helped error-correcting-codes once word operations and modular
  row reduction were available. Quantitative-finance reaches symbolic
  substitution and also uses distribution quantiles. GraphemeClusters
  exposed a much longer list in data-wrangling, starting with Append and
  including grouped statistics, windows, histograms and correlation.
- Dynamic products, protocol dispatch and the existing real eigenvalue
  kernel got sparse-matrices to 59/60. The reference fails the same exact
  comparison between a stencil and a sparse product. A separate reference
  run of geodesy reached 95/97. Its module experiment was discarded.
- Logic-and-sets passed the reference and exercised reusable operations on
  finite domains. Data-structures needed closed protocol methods, erased
  generic layouts and dictionary deletion. These two programs supplied
  the last 176 checks.

## Architecture

Structured compilation remains private and opt-in. Keep the
[verified plan](../../src/epsil/machine-plan.ts) and the existing emitter.
A conformance retains its function nodes, captures and parameter identities.
Generated dispatch uses nominal tags or disjoint primitive representations.
Ambiguous numeric receivers and unsupported generic conformances decline.
The plan also records quantifier binders, propositional references and
checked facts for immutable numeric literal lists. A rational membership
projection uses those facts before erasure. It cannot infer exactness from
a rounded double. Direct symbolic membership remains limited in the
interpreter ([CE-3908](../../issues/CE-3908.md)).

[Tensor services](../../src/epsil/machine-tensors.ts) compile typed kernels
on a scratch engine with fallback disabled. A requested dynamic product
prepares all four vector/matrix rank combinations. This costs extra
preparation even when a particular execution only needs one. Runtime
checks reject ragged or unsupported inputs. Modular elimination and real
spectra use the library's numerical routines. Word products preserve low
bits when the operation explicitly requests a power-of-two residue.
Ordinary real arithmetic and equality retain binary64 semantics.

[Finite sets](../../src/epsil/machine-sets.ts) use structural membership
and share the library's permutation, combination and power-set iterators.
Eager enumerations are limited to 100,000 rows. A differential test found
that the interpreter rejected the empty subset of a power set despite
enumerating it. Direct membership now agrees. [Propositions](../../src/epsil/machine-logic.ts)
carry only a connective and operands or a symbol name. They share the
bit-table, prime implicant and cover kernels. Simple distribution accepts
a restricted formula grammar. There is no general symbolic evaluator in
the artifact. The service limits are 10 variables for a displayed table,
12 for covers and 20 for satisfiability and tautology.

## Measurements

Node 26.13.0, TypeScript via tsx, same 18-core host under the box lock.
One warm-up then five fresh preparations per case. Link each once, verify
the first run, then time ten replays. Report the medians of preparation
and per-replay time, and the bytes of all generated function bodies,
including helpers. Imported runtime code is excluded. Each column of
totals sums application medians, excluding the loop control. One process
per revision is a noisy comparison. The small changes on the original
five do not establish a general speedup.

| Program | Checks | Compile ms | Replay ms | Body bytes | Bodies |
| --- | ---: | ---: | ---: | ---: | ---: |
| graph-algorithms | 64 | 259.17 → 251.03 | 23.62 → 23.52 | 32,883 → 32,964 | 10 |
| bioinformatics | 42 | 168.44 → 153.14 | 33.26 → 32.50 | 23,156 | 9 |
| calendar-and-scheduling | 89 | 209.28 → 207.09 | 4.98 → 5.59 | 28,806 | 11 |
| monkey-interpreter | 30 | 318.11 → 312.19 | 10.51 → 10.16 | 44,475 | 7 |
| text-and-data | 47 | 225.30 → 218.24 | 4.68 → 4.77 | 32,798 | 10 |
| **Original five** | **272** | **1,180.30 → 1,141.69** | **77.06 → 76.54** | **162,118 → 162,199** | **47** |
| orbital-mechanics | 56 | 209.16 | 5.62 | 29,573 | 27 |
| error-correcting-codes | 83 | 231.82 | 27.91 | 36,885 | 11 |
| hashes-and-ciphers | 40 | 138.21 | 6.53 | 19,333 | 9 |
| data-structures | 56 | 271.33 | 6.41 | 33,748 | 12 |
| logic-and-sets | 120 | 201.84 | 45.83 | 38,913 | 13 |
| **All ten** | **627** | **2,194.05** | **168.84** | **320,651** | **119** |

The original five retained the same body counts. The record constructor
wrapper accounts for the 81 extra bytes in graph-algorithms. Calendar
replay rose about 12% in this sample. The 1,000-step loop went from
12.20 to 10.51 ms preparation and 0.00723 to 0.00691 ms replay, with one
598-byte body in both. The five new cases had no passing baseline artifact.

## Reproduce and assess twenty

Run each command under the shared box lock. The inventory reports partial
failures without counting them. An explicit selection requires every pass.

```sh
node --import tsx scripts/epsil-structured.mts
node --import tsx scripts/epsil-structured.mts --compare graph-algorithms bioinformatics calendar-and-scheduling monkey-interpreter text-and-data orbital-mechanics error-correcting-codes hashes-and-ciphers data-structures logic-and-sets
node --import tsx benchmarks/epsil-structured.mts
```

**Twenty remains unproven.** Screen the remaining references for machine
compatibility first. Rendering-and-color, compression-codecs and
search-and-puzzles pass their references. Rendering needs color, complex
and parallel operations and has a strict blur comparison. Compression
checks exact arithmetic coding intervals. Search needs effect ordering
through flattened operations and distinguishes rational results from
decimals. None can be counted on the strength of its first missing head.
Further groups need complex and symbolic services, held arguments,
generic constraints or LaTeX. Keep the same acceptance gate and avoid
epsilon equality, precision escalation and interpreter fallback.
Notebook integration and public interfaces remain separate work.
