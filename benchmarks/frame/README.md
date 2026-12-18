# Moving invariant work across samples and loop iterations

The harness now exercises the shared IR pass used by synchronous JS batches. It takes an optimized CE
Program, produces a preparation graph and a residual Program, and checks
the latter with CE's verifier and effect trace. It uses no WASM code or
fixtures. [Measurements and recommendation](RESULTS.md).

## Reproduce

From the CE root with the repository dependencies, Node 26.13, a local
Tycho tree (default ~/dev/tycho, override with TYCHO) and the system
JavaScriptCore shell on macOS, use a fresh private directory for the
capture. Only use trusted local inputs. Replay executes generated source.

```sh
node --import tsx benchmarks/frame/check.mjs
dir=$(mktemp -d)
# Hold the shared box lock for the corpus and timing commands below.
node benchmarks/frame/capture.mjs "$dir/readers.bin"
node --import tsx benchmarks/frame/run.mjs "$dir/readers.bin" --smoke --check
node --import tsx benchmarks/frame/run.mjs "$dir/readers.bin" > "$dir/results.json"
node benchmarks/frame/summary.mjs "$dir/results.json"
```

The capture bundles an instrumented copy of Tycho's audit against this
checkout's CE. It calls only the six Showcase setups, keeps the first
successful JS emission per series/member and writes a temporary V8
serialization, preserving Maps and signed zero. It depends on the current
audit source layout. Replay requires the original code and preamble to
match byte for byte. Use --check alone to check every reader without timing.
No change to Tycho or CE source is required.

Run `node benchmarks/frame/capture.mjs --broadcast` under the same lock
to compile the readers twice at document setup with and without the public
hint. The driver checks the stored text and all projected cells over four
snapshots, then times 12 alternating calls after six warmups. This includes
the real grid and output buffer handling. Add `--check` to omit timings.
The original [kernel measurements](RESULTS.md) describe the prototype at
the commit named there.

## What the existing compiler can do

* [The standard passes](../../src/compute-engine/compilation/ir/passes.ts)
  fold constants, inline small functions within budgets, merge expressions
  with a dominating definition, hoist invariant instructions and remove dead
  work. They iterate so one pass can expose another opportunity. A parameter
  known only after compilation is still an input. The loop in the host is
  invisible to these passes. JS preambleOnce has artifact lifetime and cannot
  hold changing frame values.
* The current invariants pass propagates variation forward from the index
  and carried values of one region. It considers hidden shape dependencies,
  failure, effects, recursion, whether a loop runs, guards for lengths and
  iteration budgets. Retain those legality rules. Wrapping the Program in
  a synthetic loop alone cannot extract part of a helper, or make a value
  depending on an inner index dominate that loop.
* [Broadcast](../../src/compute-engine/compilation/broadcast.ts) already
  normalizes columns, scalar numbers, shared lists and grid indexes. A number
  can denote an index **length**. Infer invariance only from the validated
  shape, excluding indexes, lists, optional values and aliases. Preserve the
  entry plan, deadlines, output alias handling, per-cell exceptions, precision
  frame and worker slice semantics. The current JS adapter hands the batch
  loop the compiled scalar call. The optional preparation hook selects a specialized call after shape validation.

## One analysis, two placement decisions

[frame.ts](../../src/compute-engine/compilation/ir/frame.ts) assigns an axis to the host sample and to each
explicit loop, with a separate bit for fixed parameters. A constant has no
bits. An admitted operation unions its operands' bits. Unknown values block
motion. A second fact, an ordered value number, distinguishes two different
fixed arguments. The analysis walks callers before callees and intersects
their facts across all call sites, including both arms. Only the same fixed
recipe survives. Calls themselves, branch joins, carried values, region
results and unknown operations remain in place. No cloning of callees.
A later implementation could summarize pure helper results by formal
dependencies, then substitute actuals per call with a size limit.

| Expression inside a sum over j | Reads | Placement |
|---|---|---|
| cos(x) | sample | before the inner loop, once per sample |
| sin(T) | fixed | one frame slot |
| sin(j T) | index and fixed | one slot per j per frame |
| cos(j x) | index and sample | original loop |
| accumulator + term | unknown carried state | original loop in original order |

The localMotion control moves only direct scalar ops whose operands dominate
the preheader. The document experiments start after CE's existing LICM.
They use the same masks for a different decision. A backwards walk retains
only roots consumed by residual instructions, sharing recipes across scopes.
The residual reads typed synthetic ops. Preparation is a topologically
ordered DAG plus optional bounded loops. For one known index, the table
address is offset + (j − lo). No unrolling, reduction reassociation or
iteration-count changes. A table is a storage tradeoff, beyond ordinary
LICM. Constant-only tables could be built once per artifact when backend
precision and runtime identity are fixed.

The prototype admits only selected pure machine-number operations, including
nonthrowing JS arithmetic inside untaken arms. It keeps the condition and
all non-speculatable work in place. It rejects mutable engine state, host
functions, recursion, dynamic dimensions and root lambdas. Host text reads
remain effects. The raw benchmark assumes plain numeric inputs, standard
intrinsics and trusted Tycho field reads. No arbitrary getters, callbacks,
custom operator rows, BigInt, interval or alternate rounding modes. Only
one static index per recipe, at most 1,024 terms and 16,384 doubles total.
Parallel, windowed, exiting and counted loops cannot supply a table index.
These are experiment limits. A production pass should also cap analysis and
code growth before allocation, preserve metadata dependencies and decline
unsupported modes before constructing a plan.

## Host and target boundaries

For a first implementation, request a fixed set explicitly at compilation.
Keep the ordinary compile path unchanged. Emit separate preparation and
sample functions with an immutable layout. Allocate storage per caller
context. [The private sketch](javascript.mjs) uses a snapshot and a
generation-checked view with run and broadcast. Repreparing invalidates
older views, including on failure. Reject absent fixed values and attempts
to override them. A host needing concurrent frames uses separate contexts.
For production, share compiled code across contexts and guard against
reentrancy, including during cancellation. Avoid per-sample object merging
in the hot path by binding the snapshot once per batch. One closure per
frame is simpler for occasional use but rebuilds bindings on each refresh.

For a batch-only caller, specialize lazily by normalized varying mask if
the caller opts in to retaining IR. Bound the number of cached masks.
Prepare once after validation for a nonempty batch, then share read-only
storage across its slices or prepare per worker. Never key freshness by
object identity. Explicitly refresh on every new parameter snapshot.
Recompile if definitions, target or numeric mode change. Keep ordinary
scalar code for tiny batches and unsupported plans. Do not change stored
JS or worker wire formats until versioning and lifecycle are specified.

The JS emitter uses existing target spellings and binary64 slots. WASM
could use the same offsets in instance memory, with a backend-native
preparation kernel for its math and precision contract. For GLSL, the
control lowers x sin(T) via sliceProgram and prints a float uniform load.
The host would need layout metadata, reserved-name checks and uniform
capacity checks, plus a precision policy. Computing a double expression
then rounding its final value to float can change a branch relative to
shader arithmetic. Require compatible preparation or retain the original
shader. Consider device-side preparation for long tables only after
measuring transfer and lookup costs. No GPU execution was measured.
