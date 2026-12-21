# Standalone Epsil machine validation, December 21, 2026

**Keep structured compilation opt-in.** The five [Phase D](whole-program-phase-d-2026-12-20.md)
programs exercise real lexical state, closures, effects and heterogeneous
values. Passing them alone would have missed a comparison reading only two
of three arguments, an ignored function clause, and evaluation of a held
argument. These are observable even with small exact integers.

This review covers the private JavaScript path from `fdc79b2cf` and
`1e8babcef`, starting at `0527eb2c7`. The
[program specification](../plans/2026-12-19-epsil-program-compilation.md)
and [machine contract](../plans/2026-12-20-epsil-program-ir.md) govern the
comparison. No change to the CLI, notebook path, shared IR or public API.

## Decisions

| Boundary | Decision and evidence |
| --- | --- |
| Preparation | Inspect the already checked program while the static scope is live. Use the engine's source permutation, collection types and installed layouts. Reinstalling just the type declarations lost the context needed to distinguish a vector condition from whole-list equality. The observer runs only after error diagnostics have been ruled out. |
| Structured lowering | Keep lexical locations, procedure calls and ordered control flow here. A trailing definition must leave the previous value intact. An assignment yields Nothing, a final compound update yields its new value and an untaken single-arm conditional can be missing. Reject overloads and held or algebraic definitions before erasure. A doc comment alone has no execution semantics. |
| Numerical IR | Keep the existing scalar kernels with constant folding off. The statement emitter still calls a kernel per operation. It builds even unused kernels, and the optimizer cannot see across calls. The shared IR already owns arithmetic, numerical effects and printing. Larger pure slices with explicit captures are preferable to another optimizer or new statement and notebook primitives in that IR. |
| Runtime | One implementation now identifies persistent lists, constructs tuples, extracts graphemes for finite domains and threads two operands over a list axis. Equality compares collections as whole values and maps a scalar against a list. Pattern pins and repeated bindings always compare whole values. Random state stays per invocation. |
| Admission | Decline comparison chains pending single-evaluation, short-circuit lowering. Decline statically visible vector branches and short circuits, unsupported matrix products and powers, and top-level expressions known never to return an ordinary value. A dynamic list reaching a scalar condition stops execution instead of using JavaScript array truthiness. NaN alone never establishes an error. |

### Why keep a link to canonical operands?

Let `tick(x)` append the digit `x` to a counter and return `x`. Both routes
gave true for `tick(3) > tick(2)` before the fix. The counter was 32 in
generated code and 23 in the interpreter. The engine canonicalizes the
comparison to `tick(2) < tick(3)`. Sums and products can also reorder calls.
The emitter now matches reversed binary operands by source span, evaluates
each once in canonical order and passes the two values in their original
positions. For an effectful flattened sum with three reordered operands it
declines. It does not sort user expressions independently. A direct scalar
comparison is emitted where both operand types are real.

This is a limited correspondence between two trees. A source span need
not identify every synthetic expression produced by canonicalization.
The analysis cannot certify arbitrary rewrites. Use the checked binding and
operand identities as the basis of a future program plan if the private
path is extended.

## Results

The application baseline passed at `0527eb2c7`. The differential harness
landed in `f1dc94675`, the block fixes in `f3a153e13` and the checked
lowering and runtime changes in `cbeb04e0b`. Across these changes the eight
Epsil source files gained 256 lines and lost 69. One new test file covers
68 positive and 22 decline cases. All 90 passed. No snapshot or application
source changed.

| Unmodified application | Checks on each compiled run | Machine interpreter |
| --- | ---: | ---: |
| graph-algorithms | 64 | 64 |
| bioinformatics | 42 | 42 |
| calendar-and-scheduling | 89 | 89 |
| monkey-interpreter | 30 | 30 |
| text-and-data | 47 | 47 |
| **Total** | **272** | **272** |

At `cbeb04e0b` all five matched twice without fallback, failure lines or
boxing during link and execution. The interpreter emitted no error
diagnostics. The isolated tree matched the commit before and after the
run. The 26 core files and nine targeted suites passed, as did typecheck,
dependency checks, Oxlint and the review trap scan. The 90 cases and the
five application tests passed again at `06208d141` after concurrent IR
changes. The review included independent Claude feedback and local
verification of the proposed witnesses.

## How to reproduce

Run the focused suite with `npm run test:files -- test/epsil/machine-differential.test.ts`.
The [suite](../../test/epsil/machine-differential.test.ts) requires compilation
for positive cases. It interprets each source on a fresh machine engine with
JIT off, rejects error diagnostics, and checks the linked artifact twice.
It compares console lines in order, exact scalar results and recursive shapes
including tuple markers. The arithmetic grid uses exact inputs with at most a
final conversion of a quotient. It does not round away a branching difference.
The [entry tests](../../test/epsil/machine-program.test.ts) separately require
binary64 evaluation of `0.1 + 0.2 == 0.3` to give false. Erased annotations
are checked through behavior and generated code. Unsupported cases require a
decline despite a preceding print.

Under the shared box lock, run

```sh
node --import tsx scripts/epsil-structured.mts --compare graph-algorithms bioinformatics calendar-and-scheduling monkey-interpreter text-and-data
```

Each named source must pass independently. The script compiles and links
once, runs twice and only then executes a separate JIT-disabled interpreter.
The [application test](../../test/epsil/machine-applications.test.ts) pins
the five counts independently of source comments and checks for zero boxing
during link and execution. The comparison observes the final summary and
console output. It cannot see intermediate values of a passing self-check.

## Readiness

The [standalone adapter](../../src/epsil/compile-program.ts) still has
capabilities outside the structured profile, including checkpoints and
symbolic services. A default switch needs a capability decision before
effects, coverage of the existing standalone controls, and a policy for
unsettled dynamic shapes. The current emitter still reconstructs lexical
slots by name and emits calls by runtime property name. It lacks a verified
plan of binding identities, service signatures, source sites and failure
behavior. The error checks above cover a subset of the specified diagnostic
protocol. For example, the adapter declines a top-level `numberFrom` result
or direct initializer even on valid text, since the same call can require
a diagnostic on invalid text. A handled `isError(numberFrom("bad"))` works.
Passing a list through an untyped parameter to a scalar branch can still
throw after entry. No retry is safe after a print or a write.

For Tycho the [existing host trial](whole-program-gate-5-2026-12-19.md)
is evidence about the private cell adapter only. Structured code has no
session publication, version validation, protected writes, statement
reports or enforceable host budgets. Require replay tests across precision
changes, binding replacement and cancellation with prior effects intact
before a host trial. Keep exact and higher-precision execution interpreted.
