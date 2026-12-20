# Compiling whole Epsil programs · Phase B, December 20, 2026

**Keep one numerical optimizer.** The [standalone entry](../../src/epsil/compile-program.ts)
now compiles the six [Phase A controls](../plans/2026-12-20-epsil-program-ir.md)
and the orbital mechanics Newton iteration. A small [procedure compiler](../../src/epsil/program-effects.ts)
handles the two check helpers. They share an entry plan, service validation
and execution machinery. The experiment adds no instructions to the shared IR.

## Numerical programs

The existing compiler accepts a complete lexical block with local
assignments, conditionals, indexing, numerical loops and functions. The
standalone front end admits the tested operations before canonicalization,
including the single-argument form of `N`. Unsupported source still declines
even inside a discarded branch. The shared IR checks the resulting types
and operations. The input names, final result and runtime dependencies
must still match the entry contract.

The [Newton test](../../test/epsil/program-numeric.test.ts) takes the whole
`keplerE` definition from [orbital mechanics](../../test/epsil/applications/orbital-mechanics.epsil#L146)
and adds a call with two dynamic inputs. Its generated function contains
one numerical loop with local updates, direct trigonometric calls and
chunked runtime polling. There is no interpreter, host call per arithmetic
operation or boxing of the iterates.

With `checkpoints: true` the host supplies `check(start, end)`. It can
throw at a statement boundary, at exit or during a long loop. The current
top-level range repeats when accumulated loop work reaches 1,024 passes.
A nested invocation restores the caller's polling function on return or
throw. Polling is cooperative. It cannot interrupt a blocked host service.
Unchecked code retains the JavaScript target's unbounded loop policy.
The prototype does not provide the statement runner's iteration budget,
deadlines, element limits or structured cancellation diagnostics.

## Procedure programs

A deferred write to a program binding selects the procedure path before
code generation. This avoids passing a captured variable by value. The
existing numerical path can read captures, but the bare block experiment
also declined the declaration of a mutable local of type `list<string>`.
The procedure path keeps these locals in one JavaScript scope per execution.

- A declaration allocates a local. A procedure body refers to the local
  from its defining scope. Each distinct parameter representation gets
  one body, shared across matching calls. Recursive calls decline.
- The program compiler emits assignments, branches and console calls
  exactly where they occur. A branch can skip a call, and multiple
  invocations can execute the same call. The cell adapter's positional
  event list is unnecessary for this path.
- Scalar addition and real equality use the shared compiler. The program
  layer handles string interpolation, string lists, spread and length.
  Text output requires a linked `log(line)` service. A scope-only
  procedure cannot log directly or through a console procedure. Both
  interpolation and output format the machine result using the target's
  text helpers. A third prints as `0.3333333333333333` and positive
  infinity as `+oo`. Exact and symbolic text requires interpretation.
- A bare free name in the caller needs `symbolic.requireFree` at link and
  entry. Its spelling suffices to print it. Comparing it with a real
  yields an undecided truth value, which `isTrue` discharges as false.
  Other symbolic comparisons decline. No symbolic evaluator runs here.
- A host failure propagates without replay. Checkpoints and procedure
  locals belong to the invocation, including under synchronous re-entry.

The [tests](../../test/epsil/program-effects.test.ts) extract unchanged
declarations, procedures and summary expressions from statistics and
quantitative finance. The latter delegates from `check` to `record`.
For success, failure, undecided and success, both match the interpreter.
They return `2 passed, 2 failed`, retain the names `wrong` and `unknown`
in that order, and print exactly these two lines.

```text
FAIL wrong: 2 expected 3
FAIL unknown: x expected 4
```

## One program with both kinds of function

The combined test gives `keplerE` a real result alias and passes two calls
to the statistics helper. One artifact contains a single Newton loop,
the procedure, the top-level bindings and the final summary. The alias
disappears. The same link returns
`2 passed, 0 failed` for (1, 0) and `1 passed, 1 failed` for (1, 0.5).

The program layer keeps each closed numerical definition in its own
lexical scope so the printer can reuse temporary names. It passes the
arguments through real input slots at a call. The loop runs entirely
inside the numerical function. A numerical definition in this mixed path
must take all inputs explicitly. Calls to another user function from a
numerical definition and captures of program data decline before entry.

These are deliberately narrow paths. The procedure compiler accepts
unannotated mutable locals, explicit scope effects and calls used as
statements. It declines nominal declarations, unused procedures, unsupported
parameter representations and arbitrary numerical bodies. The cell
adapter retains its straight-line restrictions. No public API, Tycho
setting or default runner changed.

## Reproduction

Use a checkout with installed dependencies. Run the last two commands with
a sibling Tycho checkout. Use the shared machine lock for the timed runs
and application census, with each timing in a fresh process.

```sh
node --import tsx scripts/epsil-capabilities.mts --probe
node --import tsx benchmarks/epsil-kepler.mts --smoke
node --import tsx benchmarks/epsil-kepler.mts direct
node --import tsx benchmarks/epsil-kepler.mts artifact
node --import tsx benchmarks/epsil-whole.mts whole
node --import tsx scripts/epsil-prelude-trial.mts ../tycho
node --import tsx scripts/epsil-notebook-trial.mts ../tycho
```

The [Kepler benchmark](../../benchmarks/epsil-kepler.mts) compares
installing the definition and compiling a call with preparing and linking
the whole source. Both routes check three application references and a
circular orbit, then verify the residual of Kepler's equation to 1e-13.
The benchmark records setup and first execution separately. Replay uses
one warmup and eleven measured batches of 40,000 calls, rotating over the
same inputs with an answer check on every call. The two routes include
their own input handling. Setup is a single observation.
