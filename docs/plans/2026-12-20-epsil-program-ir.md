# Whole Epsil programs · Phase A decision, December 20, 2026

**Use two levels of representation and one optimizing compiler.** Keep the
existing slice IR for computations it can represent, including local control
flow. Give the program layer explicit ownership of observable effects,
binding lifetimes and the host contract. Start with a small, structured
representation in the private Epsil front end. Add a separate optimizer
only if a measured opportunity requires it.

This is a design for the next experiment after [Gates 1–5](2026-12-19-epsil-program-compilation.md).
It changes no public entry point, target contract or notebook default.

## What the corpus says

At `a0fc28b9c`, the [inventory](../../scripts/epsil-capabilities.mts) walks
all 26 application trees after library name resolution and before boxing,
including unused functions and both arms of a branch. It counts every
operator head, including user calls and parser-generated nodes. The one
additional row counts writes and read-writes to program bindings in
deferred code, using the scope walk. It excludes writes to shadowing locals.
This measure does not detect indirect mutation through an alias.

The middle column excludes the bodies and signatures of top-level functions
named `check*` or `record`. Calls and their arguments remain in the tree.
This convention isolates much of the common test code. It does not separate
every test from production logic. Sites are static occurrences across all
files, including helpers. Neither frequency nor presence proves execution
cost or support.

| Construct | Files | Files outside helpers | Sites |
| --- | ---: | ---: | ---: |
| Deferred write to program binding | 26 | 0 | 113 |
| Print | 26 | 1 | 55 |
| IsTrue | 26 | 2 | 57 |
| If | 26 | 26 | 761 |
| Loop | 26 | 26 | 417 |
| Break | 25 | 25 | 155 |
| Divide | 26 | 26 | 1,335 |
| At | 26 | 26 | 2,211 |
| List | 26 | 26 | 1,972 |
| Field | 26 | 26 | 1,361 |
| Comprehension | 25 | 25 | 578 |
| Match | 25 | 25 | 141 |
| DeclareSumType | 22 | 22 | 36 |
| DeclareProtocol | 3 | 3 | 5 |
| Simplify | 11 | 11 | 46 |
| Expand | 6 | 6 | 26 |

The only print outside those helpers is in the JSON parser in
`text-and-data.epsil`. The two remaining uses of `IsTrue` occur in
`compression-codecs.epsil` and `monkey-interpreter.epsil`. The shared
check helper is an excellent test of observable effects and a poor proxy
for the work the numerical optimizer should prioritize.

Run from the root under the box lock for the census. The JSON includes the
per-file matrix, occurrence counts and first half-open UTF-16 ranges.
Synthetic nodes without a nonempty range use the enclosing statement.
Pass explicit Epsil paths to study a different corpus.

```sh
node --import tsx scripts/epsil-capabilities.mts
node --import tsx scripts/epsil-capabilities.mts --json
node --import tsx scripts/epsil-capabilities.mts --probe
```

## Which layer declined?

The six small controls use one real input, 3 then −6. Each compares the standalone adapter
with the same source resolved and boxed as a lexical block with a local
input. Direct JavaScript compilation has fallback and constant folding
disabled. Each answer is checked against a hand-computed pair.

| Example | Private program | Direct block results |
| --- | --- | --- |
| Multiply by two | Accepted | 6, −12 |
| Divide by three | Declined at Divide | 1, −2 |
| Conditional absolute value | Declined at If | 3, 6 |
| Index the second of two elements | Declined at At | 6, −12 |
| Add 1 through 3 to a local in a loop | Declined at Loop | 9, 0 |
| Increment a local only when positive | Declined at If | 4, −6 |

Five declines come from the [front end](../../src/epsil/compile-program.ts)
before the shared compiler gets a chance. Removing its entire allowlist
would be unsafe. Boxing may eliminate an unsupported operation before
the backend sees it. Expand admission only after checking source validity,
effects and representation, including discarded results and dead arms.
The probes establish support for these examples only.

The seventh probe extracts [`keplerE`](../../test/epsil/applications/orbital-mechanics.epsil#L146)
unchanged. Its Newton iteration updates three locals and has a convergence
test and an iteration bound. The direct path installs the definition on a
scratch engine and compiles the call with two real inputs and fallback off.
For (π/6, 0.1) it returned 0.5782551344400951, matching the application's
independent reference within 1e-13. For (1, 0) it returned 1, as the
equation requires. The standalone path must take the definition and the
call together. It declined at `N` in the initializer. The direct path
demonstrates that the optimizer can already handle the loop. It does
not establish that stripping `N` is safe for arbitrary arguments.

| Capability | Existing mechanism | Remaining work |
| --- | --- | --- |
| Pure math, local branches, reductions, bounded loops | Slice IR, verified passes and target printers | Admit proven forms and preserve scope and budgets |
| Mutable locals, lists, records | Specialized lowering for known shapes and operations | Prove identity, layout and escape behavior across boundaries |
| Named types, constructors, dispatch | Resolver and selected specialized lowerings | Resolve introduced names before rejecting free reads, preserve observable tags |
| Captured state, publication and ordered effects | Frame identities, private straight-line event list | Execute each effect at its actual control-flow site |
| Symbolic computation | Session-owned handles and a symbolic suffix | Explicit typed service calls where a program needs them |
| Host policy | Existing runners and [Tycho trial](../epsil/whole-program-gate-5-2026-12-19.md) | Keep host limits, diagnostic formatting and scope protection on existing paths |

## Where the boundary belongs

A syntactic expression can print, fail or read mutable state. A statement
can be a purely local step of a vector calculation. Splitting by syntax
would split loops from their arithmetic. Splitting strictly at purity
would also eject operations that can fail from the optimizer that already
understands them. The [effect analysis](../../src/compute-engine/compilation/ir/effects.ts)
distinguishes pure, potentially failing and effectful instructions and
propagates effects through calls. Reuse those rules.

1. Resolve names and validate the entire source once. Retain definition
   identities, source ranges, storage requirements and service signatures.
   Erase annotations after checking. Preserve observable variant tags,
   aliasing and dynamic dispatch data when required. Decline unresolved
   representations before entry.
2. Represent a program as structured sequences, branches, loops and
   functions where host-visible work requires them. Refer to bindings by
   identity. Give reads, writes, service calls, diagnostics and checkpoints
   explicit sites. Keep declarations and link requirements in side tables.
3. Lower the largest supported computation with explicit inputs, results
   and effects to one slice. A whole function or loop can be a slice.
   Pass local values directly. A mutable read depends on the current
   binding and cannot move past a possible write. Keep potentially failing
   operations in the branch that executes them. Never hoist a service
   call across a checkpoint.
4. Emit one JavaScript unit with shared bodies and one link environment.
   A slice boundary need not generate a function call. No boxing, engine
   dispatch, reparsing or dynamic compilation between arithmetic steps.
   Keep the existing verifier, optimization passes and target printers
   responsible for slice internals. Verify the surrounding program for
   defined bindings, branch results, required services and ordered effects.

For example, a loop accumulating a local total belongs entirely to the
slice. A conditional that publishes a failure and prints its name must
execute those operations only on the failure path. The [cell adapter](../../src/epsil/compile-cell.ts)
currently decodes an ordered stream of numeric callbacks by position. A
skipped branch or a repeated loop body would desynchronize that stream.
Replace it with explicit operations or direct calls carrying stable site
identities before admitting those cases. A site can run zero or many times.

**Alternative to test first.** If explicit effectful rows in the shared IR
can carry the site, argument representations, ordering and failure semantics
for both witnesses below, keep the upper level as a binding and link plan.
Do not duplicate control flow. Introduce structured program nodes only for
work the slice cannot express cleanly. Two independent optimizers would
duplicate lowering, effect reasoning, verification and debugging. A single
IR containing notebook publication and symbolic session rules would impose
host concerns on other targets.

## Machine execution contract proposed for programs

Follow the [compiled-code caveats](../COMPILATION-MODEL.md#caveats-of-compiled-code).
Use machine operations at the declared target precision. For ordinary
JavaScript real arithmetic use binary64, including literals, division and
comparisons. Use integers only under the target's supported integer rules.
No automatic rational reconstruction, precision escalation, epsilon equality
or interpreter retry. A host needing exact arithmetic selects it before
execution. Keep an exact caller's binding intact when approximating an
explicit real input. A symbolic service operates on its declared handles.

Rounding can affect a branch. Overflow, underflow, loss of significance
or crossing a numerical domain boundary can yield a nonfinite result or
an observable absence even when exact arithmetic succeeds. For example,
the rounded operands of `(1 + 1e-20 - 1) / (1 + 1e-20 - 1)` can both be
zero. A direct binary64 division then yields NaN. This illustrates the
arithmetic, without prescribing a particular simplification of the source.

Accept a loss when a target-level calculation explains it. Preserve the
operator's contract for observing absence, including `IsMissing` and
`Coalesce`. Never use NaN or Missing as a substitute for an unsupported
operation, invalid source, stale binding or missing service. A wrong
binding, wrong result shape unrelated to rounding, reordered effect or
unexplained finite difference remains a defect. A host failure after entry
must propagate once. No replay.

Classify comparisons against three references separately. Use hand-checked
machine operations for sensitive cases, the interpreter for program state
and effects under equivalent inputs, and exact results to quantify loss.
The machine-precision interpreter still preserves some rationals. The
statement runner introduces extra conversions. Neither alone defines the
machine answer.

## Phase B acceptance criteria

- **Computation.** Admit the five declined controls. Then compile the
  `keplerE` definition and call together with dynamic inputs. Inspect the lowered loop
  and generated code for a single numerical region, no per-iteration
  service dispatch where none was requested, and retained optimization.
  Compare preparation and replay separately against direct block compilation.
- **Effects.** Extract the statistics check helper unchanged. Run success,
  failure, undecided comparison and success again. Verify the counter,
  ordered names, output, final summary and absence of duplicate effects.
  Repeat with the finance helper calling `record`. Include a skipped print,
  a repeated print and a throwing host. Decline an unsupported comparison
  before entry until its representation is defined.
- **Decision.** Keep the smallest implementation that passes both sets of
  tests. Report which program nodes remain necessary, changed code size,
  compilation time and replay cost. Re-run the unchanged application census
  and Tycho fixtures. Track fully compiled programs separately from the
  number of accepted controls. No adoption decision follows from this phase.

## Phase B result

The [implementation report](../epsil/whole-program-phase-b-2026-12-20.md)
records the numerical and procedure cases, the remaining restrictions
and the commands to reproduce them.
