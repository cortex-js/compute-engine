# Epsil execution in a host

Private first increment, December 21, 2026. Keep the public entry points,
defaults and closed application benchmarks unchanged. This plan remains
active through worker and prelude adoption. See the [program contract](2026-12-19-epsil-program-compilation.md),
[IR decision](2026-12-20-epsil-program-ir.md), [host trial](../epsil/whole-program-gate-5-2026-12-19.md),
[validation](../epsil/whole-program-validation-2026-12-21.md),
[machine plan](../epsil/machine-plan-2026-12-21.md),
[Phase F](../epsil/machine-phase-f-2026-12-21.md) and
[Phase G review](../epsil/machine-phase-g-2026-12-21.md).

## One compilation unit

Compile one complete program, cell or prelude. Tycho still schedules a
graph of units. Its formulas and plot sampling kernels can continue to
compile as expressions. The worker owns executable code. No generated
source, closure or live binding goes through a notebook file or the page
mirror.

1. Prepare in isolation. Use the existing parser, library resolution,
   program sites, static checker, checked statement permutation and
   canonical operand order. Capture the checked facts while the static
   scope exists. Never initialize a user program during preparation.
2. Verify and lower once. Use the same structured emitter, numerical
   slices and runtime as standalone applications. Consume static types
   before erasure. Keep layouts, nominal identity, method selection,
   effect order and observable predicates where needed. Decline when
   erasure would lose them. Preparation and compilation can share one
   private entry point.
3. Link immutable code to an environment. Validate required locations
   and synchronous services before admitting entry. The link holds
   references to those locations. Each invocation checks them again,
   snapshots read-only inputs once, and creates fresh lexical state,
   random state, counters and output storage.
4. Execute once. A host can choose an alternative only before entry.
   Neither a thrown service nor a failed last conversion permits replay.

Illustrative internal types, with the failure arms abbreviated:

```ts
interface RealLocation { type: 'real'; value: number }
interface Environment {
  inputs?: Record<string, RealLocation>;
  log?: (site: Site, line: string) => void;
}
interface Artifact {
  readonly sites: readonly Site[];
  link(environment: Environment): LinkFailure | Linked;
}
interface Linked {
  run(): LinkFailure | Completed | Interrupted;
}
```

For a slider, update the value in the same location. A different location
with the same name requires a new link. A consumer that specializes on a
body, constant, layout, conformance or settings must also validate that
assumption before reuse. The first profile accepts finite real inputs
only. The caller approximates an exact value explicitly without modifying
its owner. No arbitrary object, writable import or engine crosses this
boundary. Use lexical locations for internal writes and closures. A
captured write and a direct read see the same location. Shadowing creates
a distinct binding. A new activation cannot inherit the previous value.

## Policy and observable sites

Machine arithmetic is explicit. It accepts binary64 division and the
[compiled caveats](../COMPILATION-MODEL.md), including explained rounding
and exceptional values. NaN alone never identifies a language error.
Choose interpretation up front for exact or higher precision, debug hooks,
protected evaluations and unavailable code generation. A valid unsupported
program declines. Invalid source retains its diagnostic. An incompatible
link can be replaced before entry. Preserve existing machine statement
execution where its contract fits. A warm cache must never decide whether
a third is rational.

Identify each site by source revision and a deterministic ordinal in the
resolved source tree before optimization. Keep source statement index,
half-open range, role and binding number for a write. Execution order is
separate. A skipped print emits nothing. A print in a loop emits repeatedly
at one site. Nested function effects have their definition sites, even
when a different statement calls them. Use the enclosing range for
synthetic nodes. Tycho maps transformed plot source back to the original.

Report top-level statement completions, explicit writes, logs, diagnostics
and program completion only as requested. A declaration or assignment
reports the assigned value to the statement observer even though its
ordinary result is Nothing. Pass machine values directly. Avoid boxing
intermediates for reporting (the plot runner measured 1.4 s versus 0.5 s for 160,000
points). Emit effects at the actual operation. Do not recover their meaning
from callback position. Decline unsupported write targets or error flows.
Keep the normal standalone path free of host calls and counters.

Use verified numerical service slots. Require a synchronous site-aware
log sink for print. Future symbolic operations can use the existing
program runtime's engine-owned opaque handles and individually checked
services such as simplify and expand. Keep them outside numerical slices.
Do not expose arbitrary engine dispatch. Host callbacks are trusted,
synchronous and non-reentrant. A callback failure ends this invocation.

## Limits and outcomes

Poll a monotonic deadline and cancellation at statement boundaries, loop
back edges, calls and around observable services. Share a compiled pass
budget among a top-level statement and its callees. Reset it for the next
statement. This differs from interpreter per-construct caps. Track active
Epsil call depth independently. Do not let a numerical slice absorb a
required check or write. Keep scalar arithmetic within slices. Bound
collection construction before allocating or decline it. A per-value
element cap differs from cumulative allocation accounting. Decline a
requested guarantee that the selected profile cannot enforce, including
unmetered kernels, asynchronous pools or protected dynamic writes.

A deadline is cooperative. A worker must enforce a hard wall-clock limit
around preparation, blocking services and execution. A synchronous worker
cannot service Stop messages while busy. Poll a synchronously visible
signal or let the owner terminate the worker. Worker termination provides
no final value or cleanup. Keep acknowledged output and the previous
successful mirror. Never claim recovery of unpublished state.

For `print(2); RuntimeError("bad"); print(7); 3`, the script policy emits
both lines, records the nonfinal diagnostic and returns 3. A final error
remains a value with its range. The prelude policy rejects initialization
on the first unhandled error. Cancellation, resource exhaustion and an
unexpected exception are distinct terminal outcomes. Partial effects
already delivered remain delivered. No host failure becomes a numerical
sentinel. Completion observers run only on ordinary completion.

## Publication and ownership

A script exposes no names by default. Tycho owns child scopes, pre-seeding
of writes, group ownership, imports, retained timers, run latches, output
completion, stale badges and the distinction between run status and a
runtime diagnostic. Resolve a whole block import before entry. Preserve
call-time lookup for block(). Keep unsupported requests on existing paths.

For a plot prelude, request an explicit snapshot of selected values and
resolved function declarations after successful initialization. Replay
on a fresh engine using existing CE definitions. For example, initialize
`let s1 = 0.5; function f(k) { s1*k }; let r1 = f(4)` once and call
`f(7)` in each destination. Preserve the original definition for other
compilers. Require a self-contained export set. Retain Tycho's validation,
lambda placement, source display order, scratch engine, element checks
and document revision tests. A partially initialized snapshot never
replaces a library. An incremental host can instead consume completed
writes as they occur, subject to its own visibility policy.

Install the drawing library per engine. Keep type records, conformances,
callbacks and mutable state local to that environment. Future dependencies
initialize once per environment generation in dependency order. Reject
initialization cycles. Group recursive declarations before values. Named
notebook exports require a separate decision on dependency semantics.

Cache code by source, static input interface, arithmetic settings, selected
observations, protections and compiler/runtime version. Refresh locations
on replacement or deletion. Invalidate consumers of changed assumptions.
Drop links and retained activations on disposal. A worker restart rebuilds
code from trusted source. Persist only existing host result data initially.

## Convergence and gates

Keep the private cell adapter as a comparison until its frame, capture,
diagnostic and publication tests pass through the verified plan. Then
remove its positional event decoder. Share conversion and statement
reporting with the existing statement runner. Retain that runner for
mixed execution and parallel loops until whole-unit admission covers
their guarantees. Do not choose it in response to a failure after entry.

First exercise independent links, changed slider values, effects, limits
and isolated prelude replay. Compare against JIT-off interpretation and
Tycho fixtures. Measure preparation, link, first execution and replay
separately with observations and protections toggled. Subsequent gates are
a private worker trial, plot prelude trial, default plot adoption and then
default machine notebook adoption. None changes a public default here.

See the [private implementation and measurements](../epsil/host-execution-2026-12-21.md).
