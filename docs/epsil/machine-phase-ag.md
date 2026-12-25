# Phase AG — Rewriting, held arguments and lazy sources

## Representation decision

[Phase AF](machine-phase-af.md) could carry an expression through a
collection and substitute numerical values for its coordinates. That
works when the consumer wants the value of a cell. A rewrite can also
inspect a name, distinguish that name from its value, or match a sequence
of operands. A numerical point kernel loses those distinctions before
the match.

The [selector](../../src/epsil/machine-rewrite.ts) chooses a representation
for a closed program that inspects syntax. Ordinary formula programs keep
the existing scalar kernels, bounded polynomial operations and prepared
substitutions. Within a rewrite program, the same lexical function can
receive syntax, a number or an expression on different calls. Its
arithmetic goes through Core even on numerical calls. This trades some
numerical throughput for one implementation of the function body.

- Generated JavaScript runs blocks, loops, mutation, lexical functions,
  match alternatives and their guards. A direct held call passes delayed
  reads. Looking at an argument's canonical head does not run its effects.
- A quotation records names. An active escape reads its lexical slot
  during construction. Release resolves the remaining names in the
  consuming scope. Nested quotations postpone their own escapes.
- The [provider](../../src/epsil/machine-rewrite-service.ts) uses the private
  expression store from [Phase AD](machine-phase-ad.md). Core constructs
  rules, matches patterns, tests predicates and performs substitutions,
  fixed points, simplification and calculus. A pure predicate or transform
  can be a Core function. The compiler restricts the syntax admitted there.
  User code such as the application's differentiator and Laplace transform
  table lookup runs in the generated program.
- Each execution starts with a fresh engine. Calls with local assumptions
  unwind their Core scope even on an early return. Exact rational operands
  can stay in the store through comparisons with native numbers.

## Why substitution must precede enumeration

With `let r=[x,x+1]`, substituting 3 for x in
`evaluate(map(t=>t+1,r))` sees the name r inside the view. Reading the
elements afterwards gives `[x+1,x+2]`. Writing the source list directly
inside the map exposes x and gives `[4,5]`. Storing the mapped result in
a local and substituting in its evaluated value also gives `[4,5]`.
The tests check both source forms and an inline comprehension against the
machine-precision interpreter with JIT off.

This is a closed standalone profile. Host inputs, indirect held calls,
unproved bind arguments, mutable guard captures and open expression
results are outside the supported boundary. A rule can use sequence wildcards. A match arm cannot export a named sequence, and only a singleton list consumes a tail sequence. Only a restricted set of
observations can end the program. The final conversion checks that a
private expression has not escaped. The compiler still declines the open
aggregate examples from AF.

## Cost and verification

The two symbolic paths now share head and tail inspection, capture
conversion and generation of match arms. No existing point or polynomial
planner was removed. This phase adds support for syntax and increases
total compiler size by 599 lines net. Selection and emission add 394 lines, the provider and shared inspection add 148, and the three existing files grow by 57 in total. There is one new test file and no snapshot changes. The [focused tests](../../test/epsil/machine-rewrite.test.ts)
include replay in both integer profiles. The unchanged
[application](../../test/epsil/applications/rewrite-rules-and-transforms.epsil)
also passes all 144 checks in the machine-precision interpreter with JIT off.

## Application coverage

Of the 44 applications, only rewrite rules and transforms changed in
either profile. The baseline declined at the tangent rule. AG completes
twice with 144 passes and no logs. The other 43 survey rows are identical,
including the existing exception, decline locations and ordered logs.

| Profile | Compile | Finish twice | Fully passing | Checks passed among completions |
| --- | ---: | ---: | ---: | ---: |
| Ordinary before | 32 | 31 | 19 | 2,171 / 2,284 |
| Ordinary AG | 33 | 32 | 20 | 2,315 / 2,428 |
| Bounded integers before | 32 | 31 | 19 | 2,235 / 2,284 |
| Bounded integers AG | 33 | 32 | 20 | 2,379 / 2,428 |

## Performance

Ordinary profile medians in milliseconds after one warmup and five
samples. Each sample averages ten replays. Bytes include generated helper
bodies. The rewrite application has one generated body and a 50,157-byte
entry. The two controls retained the same number of bodies and bytes.
These separate runs on a shared machine do not establish a speedup.

| Application | Bytes | Compile | First run | Replay |
| --- | ---: | ---: | ---: | ---: |
| Circuits before | 40,536 | 439.5 | 51.0 | 49.4 |
| Circuits AG | 40,536 | 408.2 | 47.7 | 44.7 |
| Polynomial algebra before | 39,459 | 625.4 | 67.4 | 68.2 |
| Polynomial algebra AG | 39,459 | 608.9 | 66.6 | 69.0 |
| Rewrite rules and transforms AG | 50,205 | 246.6 | 546.9 | 544.1 |

All 1,681 tests in 49 machine suites passed, including 36 new cases.
The core set passed 6,311 tests with 12 skipped and 1,357 snapshots
unchanged. Type checks, lint, static trap and dependency scans passed.
The full repository suite remains with the nightly run because this
change is confined to the private structured Epsil compiler.

## Reproduction

The baseline is `381dfd7f8`. Run with Node 26.13.0 under the shared box lock.

```sh
node --import tsx scripts/epsil-structured.mts --json > ordinary.jsonl
node --import tsx scripts/epsil-structured.mts --json --words > words.jsonl
grep -E '^\{"name":"(circuits-and-control|rewrite-rules-and-transforms|polynomial-algebra)"' ordinary.jsonl > active.jsonl
node --import tsx benchmarks/epsil-structured.mts --survey active.jsonl
```
