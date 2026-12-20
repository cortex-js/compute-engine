# Compiling an Epsil program as one unit

**Private prototype through Gate 5, 2026-12-19.** The agreed direction is machine arithmetic,
type erasure, one executable and explicit runtime services. The API, linking
rules and rollout below are proposals. Existing entry points keep their
contracts while we test the design.

The [Phase A review](2026-12-20-epsil-program-ir.md) compares the private
adapter with direct block compilation and proposes the boundary between
program state and optimized computation.

## What would justify this work?

A host should be able to prepare a program once, inspect its dependencies
and run it repeatedly with different inputs. Today the CLI compiles a
closed block and the statement runner interleaves compilation and execution.
Neither delivers that artifact with session bindings. The expected gains
are less repeated compilation, shared function bodies and fewer conversions
at statement boundaries. Measure them separately from execution speed.

| Existing unit | Evidence | What it tells us |
| --- | --- | --- |
| Program | [CLI study](../epsil/usability-test-2026-12-15.md) found the first type declaration blocked all 26. The [later census](../epsil/application-census-2026-12-18.md) still found 0/26. | Erasure removes a common first obstacle. The next one is unknown. |
| Statement | The December 19 review reports 313/2,632 compiled value statements, 2.7% of interpreted time and check failures in 11 programs. | Exploratory only. The scripts were discarded. Reproduce before drawing conclusions about correctness or speed. |
| Function | [December 19 benchmark](../epsil/compile-benchmark-2026-12-15.md) compiled 301/733 as called, covering 40.8% of interpreted time. | Keep function compilation available to the interpreter when a whole program declines. These are selected calls, not an end-to-end speedup. |

Removing statement boundaries can eliminate some conversion failures. It
cannot supply an unsupported operation or prove every unknown type. The
review counts 576 statement declines involving `IsTrue`. Check its actual
semantics and frequency after erasure before prioritizing it. Do not claim
a coverage or performance improvement from the change of unit alone.

## Relation to [CE-1255.3](2026-12-01-ce1255-3-program-runner.md)

All six decisions stand for the existing runner. No API replacement or
change of Tycho defaults is authorized by this experiment.

| Decision | Proposed artifact path |
| --- | --- |
| D1, host choice | Host selects a machine artifact explicitly. Exact and higher precision stay interpreted. |
| D2, statement fallback and approximation | Keep the runner's decline and `N()` policy there. An artifact either compiles in full or declines before effects. The host can then select the existing runner for machine semantics. |
| D3, deterministic routing | Decide from program, types and declared capabilities. Never retry on a budget breach, service failure or timing result. |
| D4, execution options | Prototype a private compile/link API because the host needs the artifact before running it. Decide on a public entry point versus an option returning a prepared artifact after the trial. |
| D5, Tycho | Keep preludes in compile mode, notebook default and debugger unchanged pending adoption. Machine notebook selection would change today's default. |
| D6, budget or pool | Keep mutually exclusive. A synchronous prototype cannot take over the pool path. |

## Gate 1. Standalone acceptance tests

Compile this source once with `offset` supplied by the host as a real input.

```epsil
type alias Distance = real
function twice(n: Distance) -> Distance { 2*n }
let a = twice(offset)
a = twice(a)
a
```

Run the same artifact with 3 and 5. Expect 12 and 20. As a control,
today's direct compile declines at `DeclareType`. Replacing the alias with
`real` gives `(2 * (2 * _.offset))` and both answers. Boxing alone leaves
`twice` callable on the engine. So the arithmetic by itself proves little.

Require all of the following before proceeding.

- Instrument preparation, code generation and execution. One preparation
  and one generated entry per compile, zero compiler calls during link and
  run. No parser, engine evaluator, type registration or name lookup in
  the numerical body. Permit inlining.
- Check the caller's definitions before and after success, a late decline
  and a static error. No alias, function or variable leaks. A print before
  the decline produces no output. Run twice with fresh locals.
- Pass a real pair stored in a named record between statements and read
  both fields. Call a sufficiently large non-inlined function from two
  statements. Inspect the output for one shared body per specialization.
- Read a mutable top-level value through a function, print the first answer,
  change the value, call again and check both answers and the single print.
  This tests captures within one run. Escaping closures come later.
- Compare cold preparation and repeated runs with the statement runner on
  the same inputs. Count conversions and generated bodies. Record the IR
  changes needed. A speedup on this small example is no release criterion.

### Gate 1 result

**Reuse the existing JavaScript IR.** The
[private compiler](../../src/epsil/compile-program.ts) and
[acceptance tests](../../test/epsil/compile-program.test.ts) exercise the
boundary without changes to the shared IR, its passes or its printers.
The prototype has no public export. The following is its entire invocation
for the example above.

```ts
const result = compileEpsil(source, { inputs: { offset: 'real' } });
if (result.kind !== 'compiled') throw new Error(result.message);
const executable = result.program.link();
executable.run({ offset: 3 }); // 12
executable.run({ offset: 5 }); // 20
```

With checkpoints off the emitted expression is `(2 * (2 * _.offset))`.
The test counts one parse, one lowering and one JavaScript construction
across multiple links and calls. Inputs are copied once per invocation.
There is no conversion to an engine expression on this path.

- Prepare in a fresh machine-precision engine. Resolve aliases there.
  Box a fresh lexical block from the resolved tree. Reusing the boxed
  program statements can make the function read a host input in place
  of a changing local. Bind host inputs as locals too, so a function
  can capture one. The existing lowering passes current values at calls.
- A local function carrying a result annotation would decline. Transfer
  a real annotation to a fresh typed local at the return site. This
  forces the lowering to check each specialization before erasure.
  Simply dropping the annotation admitted a record where a real was
  promised, even when the call's result was discarded.
- A private effectful IR row emits a direct call of the supplied `print`
  service. With `checkpoints: true` a compiler-owned effectful input read
  calls `check(start, end)` before each value statement. The adapter also
  checks at exit with a zero-width range. A host can throw to cancel.
  Both hooks are synchronous. An exception propagates without replay.

The Gate 1 prototype returns a machine number. It accepts a final scalar
expression, arithmetic with addition, subtraction, negation and
multiplication, fixed records, local bindings, simple functions and
single-number print statements. It declines unsupported operations
before execution. Tagged results, symbolic services, session publication,
built-in resource budgets and statement reports remain later work.
The [measurements](../epsil/program-census-2026-12-19.md) distinguish
the compilation controls from this private entry point.

## Gate 2 result

The private [compiler](../../src/epsil/compile-program.ts) accepts a symbolic
result. For the program ending in `simplify(a*x + x)`, the same linked entry
returns handles for `13*x` and `21*x` with inputs 3 and 5. A second service
can consume a handle directly or through an unannotated local.

- The numerical block returns the real operands together. Only scalar reads,
  numeric literals and arithmetic may move to that boundary. Compute a
  coefficient with a function in an earlier statement. A block or a call
  inside `expand` can stay held, so the compiler declines those operands.
- The [symbolic part](../../src/epsil/program-symbolic.ts) emits calls in
  the same JavaScript entry. The artifact lists required services. Link
  checks the functions and free names before entry. Each run rechecks
  the names. Unexpected service exceptions stop execution with the
  cause and source range. Earlier prints remain visible exactly once.
- The injected [runtime](../../src/epsil/program-runtime.ts) provides
  synchronous symbol construction, addition, factored multiplication,
  simplification and expansion. Only the host unwraps its own handles.
  Numerical operands arrive as machine numbers, including the binary64
  sum of 0.1 and 0.2. The numerical IR has no handle representation.

This experiment requires a straight-line symbolic suffix. Symbolic
assignment, general held operands, handle-to-number conversion, Epsil
error values and shared notebook bindings remain outside its scope.

## Contract

1. Prepare the entire source in an isolated environment. Share parsing,
   name resolution, diagnostics and canonical ordering with
   [Epsil execution](../../src/epsil/execute-epsil.ts). Install types and
   protocols for analysis, resolve function groups and signatures, then
   preserve the order of the remaining statements. Compilation cannot
   execute user effects or publish bindings to the caller.
2. Resolve binding identities, effects, captures and representations before
   erasure. Lower functions and top-level control flow into one JavaScript
   artifact. Use the [existing IR](../../src/compute-engine/compilation/ir/README.md)
   for supported computations. Share a body per required specialization.
   Keep a single mutable location for a binding observed through closures.
   Decline when the representation or semantics cannot be established.
3. Link the artifact against its inputs, runtime and destination before any
   effect. Each invocation gets fresh locals. Preserve source order of
   effects within canonical execution order. See the session rules below.
4. Static errors are diagnostics. Valid unsupported source declines with a
   reason and range. A host can choose another route before execution.
   After entry, never replay any part of the program. A service returning
   an Epsil error follows ordinary error semantics. An unexpected host
   exception terminates with a host failure and the active source range.

## Observable statement boundaries

Apply the [compiled-code caveats](../COMPILATION-MODEL.md) inside numerical
computations only where their permitted substitutes cannot change observable
control flow, errors, effects, published bindings or the kind of result.
Keep machine precision throughout. If a possible error would become an
indistinguishable NaN that affects a branch, emit a discriminant where the
language requires it or decline. Never infer an error from NaN alone.

At the host boundary return a tagged result carrying a machine value, a
session-owned symbolic handle, `Nothing` or an Epsil error with its payload.
Map statement indices and failing operations to source ranges in side data.
An ordinary unhandled nonfinal error produces a diagnostic and execution
continues as in [Epsil evaluation](../../src/epsil/docs/evaluation.md).
Test a final `Nothing`, a `RuntimeError` inspected by `match`, and an
unhandled error between two writes. Require the later write and the original
diagnostic range. Until supported these cases must decline.

When observable, keep entry and exit checkpoints for each top-level
statement, including calls inlined into it. Optimizations may cross them
only if reports, state, effects and limits are unchanged. A reporting run
provides the [statement report](../../src/epsil/execute-epsil.ts) range,
declared or assigned names, declaration or compiled route, run and
conversion times, warnings and loop reports. Charge preparation once to
the artifact. Do not divide its cost among statements.

| Limit | Scope and enforcement | Outcome on breach |
| --- | --- | --- |
| Whole-run deadline | Earliest enclosing deadline, polled at statement entry, loop back edges and around services | Stop with `timeout` at the first expired check |
| Compiled iteration budget | Reset per top-level statement, shared by its loops and callees | Stop with `iteration-limit-exceeded` |
| Element limit | After each statement, check each written value or the result if no writes, per the existing runner | Keep writes and stop with `element-limit` |
| Allocation limit | Cumulative across the run, interpreter only initially | Stop with `allocation-limit` |
| Interpreter iteration or recursion cap | Per construct, interpreter only | Retain partial writes, report cancellation and continue with the next statement |

Use the runner's error value and nonfinal diagnostic for each breach.
Test two statements each within budget but together over it, then exceed
the same budget inside one statement and verify a later print is skipped.
Synchronous polling cannot interrupt a blocking service. Gate 1 supports
only bounded straight-line work with checks at entry and statement boundaries.
Decline requested limits that cannot be enforced, including independent
statement deadlines initially. Hard cancellation requires a terminable
worker. Report worker termination to the host as cancellation, without
claiming a final value or recovering unpublished state.

The [statement runner](../../src/epsil/compiled-statements.ts) remains
available. Its read/write analysis and conversion rules are useful inputs.
Its strategy of compiling during execution cannot implement this contract.
Keep the CLI's closed-program mode and expression compiler unchanged initially.

## Proposed boundary

```ts
const result = compileEpsil(source, { environment, inputs, expose, requires });
if (result.kind === 'compiled') {
  const executable = result.program.link(runtime, session);
  const outcome = executable.run(values);
}
```

The environment describes visible definitions. Inputs specify the types
of late-bound values. The host chooses which top-level bindings to retain
through `expose`, subject to Epsil module visibility. Start with synchronous,
in-memory JavaScript. A linked executable belongs to its session. The same
artifact can link against another compatible session.

| Part | Contents |
| --- | --- |
| Code | Entry, functions, constants, required numerical helpers |
| Compiler interface | Visible types, signatures, binding identities and any bodies needed for later specialization |
| Link requirements | Input slots, required services and versions, assumptions about definitions and settings |
| Source map and report | Statement locations, service calls, diagnostics and reasons for declines |
| Run result | Final value, published bindings, diagnostics and statement reports and optional captured output |

The prototype accepts only trusted in-memory artifacts. Automatic use
respects [the implicit compilation policy](../../src/compute-engine/implicit-compile.ts).
With JIT off, never attempt automatic code generation. Explicit compilation
still reports an environment refusal. A host forbidding dynamic code must
select interpretation before construction. Never deserialize source or
accept a handle owned by another session, even with matching type names.

`requires` lists mandatory capabilities. Initially decline exact arithmetic,
write containment, allocation accounting, debugging, asynchronous input,
parallel execution and unsupported limits with `unsupported-requirement`.
Check required services and versions before publishing anything.

## Sessions and linking (gate 3)

The environment is a read-only view of binding identities, types, function
definitions and settings. Separate the following cases.

- Mutable values of earlier cells occupy typed slots. Never fold their
  contents. Resolve the slot by [binding identity](../SCOPING-MODEL.md)
  on each link. Read its current value at invocation.
- Only fold computations proven pure, deterministic and safe to evaluate
  during preparation. Initially exclude user function execution. Record
  every folded external constant, default dependency, function body,
  nominal type and setting used as an assumption.
- Check assumptions at link and again before each run if the environment
  changed. Rebind declared input slots of compatible representation.
  Reject a changed identity or version of a referenced definition even
  if its spelling and signature match. Test two links with shared immutable
  dependencies and different input values, then a same-name replacement
  with a different body. The latter must fail before output.

A standalone run discards its locals. A session publishes exposed types
and functions to its compiler interface during preparation of the **run**,
before value statements. Publish callable bindings and values to the
destination scope when the corresponding declaration or write takes effect.
Reflect those writes in the result. Prepared functions and completed writes
survive early termination. A rerun initializes its own declarations afresh.
Only explicit reads of surrounding bindings see previous session state.

Expose `Distance`, `twice` and `a` from gate 1. Compile a second cell once.

```epsil
let b: Distance = twice(a)
b
```

With the first cell run at 3, expect 24. Rerun it at 5 and expect 40 from
the same second artifact, relinking slots if necessary. This requires the
same logical declarations and unchanged body versions across replay.
If a host recreates identities, invalidate or supply a verified mapping.
Start with concrete noncapturing exported functions. Escaping closures
must retain their defining frame.

### Gate 3 result

The private [cell compiler](../../src/epsil/compile-cell.ts) uses the same
JavaScript entry as standalone compilation. Its [frame](../../src/epsil/program-frame.ts)
keeps immutable declaration identities separate from current real values.
The [two-cell tests](../../test/epsil/compile-cell.test.ts) give 24 and 40
with one downstream compilation. Replacing the body invalidates both a
new link and a previously linked run before output.

- Compile against a frame, then link to it or a fork with the same
  dependencies. A fork copies values, including hidden captured slots.
  Replay of a producer reuses its identities. Recompilation creates new
  ones. At link and entry, check the identities of the declarations the
  consumer actually references. Read current values at entry.
- Publish selected aliases and function definitions before the value
  statements. A consumer specializes the referenced definitions in its
  own entry. Captured reads follow the original slot even when a new
  declaration shadows it. A function can keep a private slot alive.
- Deliver each write, print and nonfinal diagnostic in order through the
  existing effectful scalar output row. A host exception stops the run
  and completed writes survive. If a print callback changes the same
  frame, stop before the outer entry can reuse its stale inputs.
- Support direct real aliases, real slots and functions reading those
  slots. A literal top-level `RuntimeError("bad")` yields a diagnostic
  and execution continues, or a final `{ error: "bad" }` if last.
  A declaration-only cell returns `undefined` for `Nothing`.

The cell experiment declines library-name shadowing, writes to constants,
nested writes, function captures of host inputs,
symbolic session values and general error handling. Module imports and
publication into a live interpreter or Tycho remain outside the trial.

### Gate 4 result

The [application measurements](../epsil/whole-program-gate-4-2026-12-19.md)
cover both private entries, the existing statement runner and two interpreter
precisions. Neither private entry accepts an entire application yet. All 26
programs maintain check state across function calls and return a string.

A Tycho prelude calls a function that calls a later-defined helper. Cells
now track those dependencies through all referenced definitions. Changing
a helper invalidates linked callers before effects. A consumer declines if
a helper is shadowed, replaced or omitted from the producer's exposed names.
This also matters for helpers such as `check` calling `record` in finance
and text processing. Those programs still require writes through captures,
branching and collection operations.

### Gate 5 result

The [Tycho trial](../epsil/whole-program-gate-5-2026-12-19.md) compared two
preludes and replayed four private notebook artifacts across precision
changes. Publication order, limit diagnostics and exact fractions still
differ. Keep the trial opt-in and retain the existing runners.

## Erasure and runtime services

Erase aliases, annotations and resolved dispatch. Preserve only observable
data, such as a variant tag used by a match. Fold a query like `type(42)`
when possible. A dynamic type query or protocol call needs enough data to
give the specified answer or must decline. An annotation alone never adds
a per-operation check.

A name declared in `inputs` must have a supplied slot. Check presence in
the host adapter before entry, leaving the numerical core unchecked.
Respect resolution and static errors. Only a legal free symbol outside
those inputs may become a symbolic handle. With `x` free, replace the
last line of the first test with

```epsil
simplify(a*x + x)
```

For `offset = 3`, check symbolic equality to `13*x` with `isEqual` returning
true. Also pass `0.1 + 0.2` as a coefficient and inspect the service input
for the binary64 value `0.30000000000000004`. Do not reconstruct a rational.
The generated program constructs the symbolic operands and calls the simplification
service. Keep symbolic values as opaque handles owned by the linked runtime.
A numerical operation can consume a handle only after a defined conversion.
A held operand must reach its service unevaluated, with its bindings intact.
Decline unsupported binding forms before execution.

Give each service a fixed operation, argument and result representations,
effect contract and failure behavior. List required services on the artifact.
Linking fails before execution if a service is missing. A generic call to
evaluate an arbitrary source subtree is outside the contract. Keep the
existing numerical runtime independently usable. The
[host-call lowering](../../src/compute-engine/compilation/ir/lower.ts)
currently restricts result types. Prototype a symbolic handle at the program
boundary before adding a new representation throughout numerical IR.

## Initial coverage and decline reasons

Gate 1 targets aliases, real scalars, fixed records of reals, straight-line
bindings and assignment, statically resolved functions and a synchronous
print service. Gate 2 adds symbol construction, addition, multiplication,
simplification and a second consumer of symbolic handles. Exercise error
handling there too. Keep the service set explicit.

| Proposed reason | Unsupported until |
| --- | --- |
| `symbolic-service` | Gate 2 for the listed operations, further services by witness |
| `session-binding`, `module-binding` | Gate 3 for exposed names, imports and exports only after identity and initialization tests |
| `async-input`, `parallel-loop` | Host trial with async and worker contracts, including `input()` |
| `random-state`, `unsupported-pragma` | A measured need and tests for draw order, seeds and pragma semantics. Enforce restrictions even during preparation. |
| `observable-error`, `unsettled-representation` | A correct representation is demonstrated for the case |

Retain existing compiler reasons for other declines. Separate deliberately
excluded features from failures within the promised subset.

## Host policy and compatibility

Tycho's proposed rule is compilation for machine precision, interpretation
for higher precision or exact work. Use the document setting. Today's
interpreted machine-precision `1/3` stays rational. The compiler gives a
binary64 value. Prefer the existing machine statement runner on decline
where its contract fits. Never silently select exact interpretation.
An interpreted cell keeps its exact binding. At a machine cell's input
boundary approximate a numeric value with `N()` and convert only if the
declared representation supports it. Otherwise refuse the link. Test an
exact third entering a real slot, an incompatible symbolic input and a
machine result read back by an interpreted cell without recovering exactness.

## Implementation order and gates

0. **Baseline before implementation.** Retain the published 0/26 baseline.
   Before changing lowering, record each program's first decline, source
   range and compiler revision on a clean checkout. Repeat after erasure.
   Track the next blocker even when the total stays zero.

1. **Prove the boundary.** Run all standalone tests above using the
   existing compiler with explicit inputs and outputs. Reuse it if those
   tests pass. If sharing, checkpoints or capture identity cannot survive
   block lowering, stop and document the smallest failing program and IR
   changes before proposing a separate program representation.

2. **Prove the runtime.** Run the symbolic variant and pass its result to a
   second service. Verify a missing helper causes zero writes. Print once
   before a failing service and verify there is no replay. Check that a
   decline after a syntactic print performs no print at all.
3. **Prove linking.** Run the two-cell test, replace the upstream definition
   and verify invalidation. Test a captured mutable binding, shadowing and
   writes before a runtime error against the interpreter. Add imports only
   with a test for module identity and once-only initialization.
4. **Measure applications.** Starting with the first prototype, record the
   first decline for every unchanged [application](../../test/epsil/applications/README.md).
   Group by cause and use actual programs to choose extensions. Report
   successful whole artifacts out of 26, checks, values, logs, effects,
   compile time and repeated run time separately. Compare with machine
   semantics and document exact-sensitive differences. The
   [previous census](../epsil/application-census-2026-12-18.md) found zero
   whole artifacts. Interpreted runs never count toward coverage.
   Coverage is informational. Require zero unexplained mismatches on
   accepted programs. If no real host example benefits from reuse, pause
   expansion and compare function compilation before requesting adoption.
5. **Trial Tycho.** Compare prelude outputs, published functions, limits and
   diagnostics first. Then test notebook replay, settings changes and
   mixed interpreted and compiled cells. Keep adoption opt-in. Retain the
   statement runner for partial coverage unless the trial demonstrates
   parity for fallback, diagnostics, limits and host outputs. Replacing it
   or changing defaults requires a separate decision.

The first implementation ends at gate 1. Its purpose is to settle how much
of the existing compiler can be reused before committing to a new IR or
public API. No Tycho default changes are part of that experiment.
