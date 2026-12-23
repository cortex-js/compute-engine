# Phase W — Type-directed service selection for Epsil compilation units

Design proposal at `cd511a955`. Extends [Core service placement](2026-12-22-epsil-core-services.md)
to general-purpose operations. Start with the opt-in structured standalone
compiler. Keep Tycho's current profiles, public APIs and exact execution
policy unchanged.

## Decision

Choose an implementation **per resolved call, before type erasure**.
A single program can sort machine integers, strings and expressions using
different implementations. Give the unit a manifest of just the services
its chosen code needs. Supply implementations at link time. Each invocation
starts with fresh mutable state.

Core defines the meaning of an operation. The compiler owns evaluation
order, storage, capture, placement and the conversion at each boundary.
The shared IR owns numerical optimization. A native implementation can
call an unboxed helper. A numerical operation such as NSolve can require
Core even when every live input and output is a machine number.

## Existing sources of information

| Source | Reuse | What remains to prove |
| --- | --- | --- |
| [Operator definitions](../../src/compute-engine/types-definitions.ts), [overloads](../../src/compute-engine/boxed-expression/overload.ts) | Resolved definition, signature, result type, evaluation and compile hooks, effects, threading, missing and NaN policy | A signature admits operands. It cannot guarantee their machine representation, a transportable result or bounded execution. |
| [Operand roles](../../src/compute-engine/library/operand-roles.ts), [binding sites](../../src/compute-engine/boxed-expression/binding-sites.ts), [machine plan](../../src/epsil/machine-plan.ts) | Held operands, lexical IDs, checked occurrences, source sites, writes and control flow | Match each raw operand to its evaluation site. Preserve shadowing, including named callbacks, pipes, By and qualified standard calls. |
| [Shared lowering](../../src/compute-engine/compilation/ir/lower-context.ts) and [list lowering](../../src/compute-engine/compilation/ir/lower-lists.ts) | Existing compile hook and specialized lowering, including operations with no single source head in the IR table | Can this exact call and all its captures lower with fallback disabled under the active observation and budget policy? |
| [Service planning](../../src/epsil/machine-services.ts) | Per-occurrence validation, linked and activation targets, implicit dependencies and selected implementations | Slots currently share by name. Some signatures and shapes are hand-coded. Emission still discovers retained dependencies. |
| [Core calls](../../src/epsil/machine-core-calls.ts), [formulas](../../src/epsil/machine-formulas.ts), [solvers](../../src/epsil/machine-solver.ts) | Validated templates, binders, captured coefficients and prepared kernels | Preserve these proofs when exposing their requirements to the common linker. |

Resolve overloads once in Core. Use the checked type together with storage
and absence facts. An operand descriptor can already have stripped Missing.
Keep target-specific evidence in the compiler. Avoid a second operator
catalog or a second overload resolver.

## Selection procedure

1. Validate the complete unit, including host restrictions on dead or
   subsequently fused code. Refuse invalid and statically erroneous
   expressions. Resolve lexical bindings before library names.
2. Extend the existing ServiceCall record. Attach the checked overload,
   operand roles, static representations, absence and shape evidence,
   source site, effects, required result representation and host profile.
   Keep unresolved evidence explicit. A consumer can require a dense vector,
   permit an opaque expression or demand scalar control flow.
3. Determine evaluation semantics first. Keep short circuiting, branching,
   binders, lazy operands and callback invocation under their existing
   planners. An ordinary eager adapter accepts only explicitly supported
   value operands. It evaluates each once in the required order.
4. Consider bounded preparation for closed, pure, deterministic calls with
   stable assumptions and a representable result. Avoid speculative errors
   in untaken branches. Copy mutable results at each observation.
5. For live calls, prefer an existing fused IR implementation when proven
   equivalent. Otherwise consider an unboxed helper or a Core service.
   Choose among equivalent implementations using setup, replay, conversion
   and code-size costs. A small standalone call may favor a linked helper.
   A failed lowering attempt during preparation can select another proven
   implementation before entry.
6. With incomplete evidence, use a service that covers the entire remaining
   domain and result contract, or decline at the source site. A boundary
   check on an expensive operation can select between prelinked branches
   when justified by measurement. Avoid scanning a list solely to rediscover
   erased types or tagging every scalar. A failed operation never triggers
   a retry, interpreter fallback or replay of earlier effects.

## Calling conventions

| Family | Inputs and guarantees | Examples |
| --- | --- | --- |
| Native values | Proven scalar or homogeneous storage, target semantics and absence behavior | Integer sort, text case conversion, boolean negation |
| Shared value service | Explicit machine representations, validated shapes, fresh or immutable results | String segmentation, tuple ordering, dense matrix Eigenvalues, distribution Quantile |
| Callback service | Checked arity, capture lifetime, effect order, invocation count and budget | Map, keyed Sort, NIntegrate with a compiled integrand |
| Prepared Core service | Immutable held template or compiled model plus ordered live inputs, explicit result conversion | NSolve with live coefficients, FindRoot and FindFit |
| Symbolic Core service | Scoped expression handles, preserved assumptions, possible unevaluated result | Simplify, D, symbolic Sort |
| Control or state | Compiler-managed reachability, activation-local services and checkpoints | And, Or, If, random draws and logs |

For a pure eager family, one adapter can accept many resolved definitions
through a shared argument and result codec. Require explicit eligibility
for those definitions. Derive common arity and operand checks from Core.
Keep only representation restrictions, target dependencies and genuine
semantic exceptions in the adapter. Absence of an eligible adapter means
decline. Never pass user source or an arbitrary operator name to an
interpreter. A Core adapter can box its declared inputs internally and
invoke the specified operation in an isolated engine context.

Expression handles belong to that context and activation. Keep them opaque
across consecutive symbolic calls. Export only through a supported result
codec. An unresolved result cannot enter a machine list or number slot.
Preserve the distinction between a free symbolic variable, a bound dummy
and an unresolved program input. No implicit lookup in ambient notebook
scope. No live Core objects cross worker boundaries.

## Sort as the first vertical test

Use [Core's Sort definition](../../src/compute-engine/library/collections.ts)
and compare the existing [machine helper](../../src/epsil/machine-lists.ts)
with shared IR lowering. Require stable order, a fresh sorted copy for
lists, unchanged input aliases and the correct return shape.

| Evidence at the call | Proposed selection |
| --- | --- |
| Dense list of machine integers, default order | Reuse `sort.int` in an existing slice or an equivalent linked numeric implementation. No JS default string comparison. |
| Dense real list | Use `sort` with Core's NaN-last rule. Test descending order independently. |
| String, character list or string list | Rebuild a string from graphemes for string input. Distinguish code point ordering of characters from UTF-16 ordering of strings before erasure. |
| Tuples | Prove the permitted lexicographic fields. Nested lists require their own contract. |
| Unary key or binary comparator | Resolve required arity from the callable definition. Compute keys once in source order. Preserve Core's boolean or numeric comparator protocol. A reverse call after false can duplicate effects. Decline unproven effectful callbacks. |
| Symbolic expressions | Ask Core when the operands can be represented and the consumer accepts every possible outcome. Preserve undecided ordering as an expression. |
| Unknown element representation | Select a proven general service or decline. A numeric annotation on the result alone is insufficient. |

An integer sort and an expression sort in the same function need separate
implementation IDs. Two numeric calls with the same contract may share a
slot even though their source sites and argument evaluations differ.

## Other representative operations

- **Collections.** Length needs the collection representation. Indexing,
  Map and filtering also need absence and callback rules. Reuse the
  existing accessors and threading logic. Check one-based indexing,
  order, empty inputs, aliases and missing positions.
- **Strings.** A text helper can share grapheme segmentation across Length,
  indexing and sorting. JS string length counts UTF-16 units. Case conversion
  can expand the result. Preserve character identity where it affects a
  later call.
- **Booleans.** A proven scalar And or Or can use native short circuiting.
  A mask needs elementwise semantics and a settled shape. A symbolic logical
  expression needs held operands where Core requires them. Passing eagerly
  evaluated operands into one generic boolean function loses reachability.
- **D and Simplify.** Prepare closed symbolic work where scope permits.
  Keep a machine kernel when the only demand is validated numerical
  substitution. For observable symbolic results use the handle contract.
- **NSolve and FindRoot.** Keep [Phase V's](../epsil/machine-phase-v-2026-12-22.md)
  closed equation and injected runtime routes. A live equation needs its
  binder and domain. A compiled residual for FindRoot needs ordered captures
  and the solver's result record. Share linking and diagnostics across both.
- **NIntegrate, distributions and Eigenvalues.** Reuse Core numerical
  routines behind adapters. Preserve the integrand's invocation policy,
  distinguish sample and distribution Quantile, and verify matrix shape,
  complex support and result order. Keep unsupported domains closed.

## Unit manifest and linking

Separate immutable per-site decisions from shared implementations. For
example, a unit with two integer sorts, one symbolic sort and one live
equation might retain the following private plan. The labels are illustrative.

| Site | Implementation | Requirement |
| --- | --- | --- |
| 4 | Fused integer sort | None beyond the emitted slice |
| 8 | Linked integer sort | Slot 0, dense integer list to fresh list |
| 9 | Core expression sort | Slot 1, scoped expression to expression |
| 13 | Prepared NSolve | Slot 2, template and real coefficients to copied roots |

Intern by implementation identity and compatible contract including version,
representation, arity where relevant, effects, failure policy and lifetime.
Validate every occurrence before sharing. Keep site IDs independent of slot
numbers. Retain only dependencies of chosen implementations after host-aware
fusion, including implicit math kernels, tensor operations and activation
helpers. During migration compare emitted dependencies with the plan.
Eventually emission should only read the finalized plan.

Link internal helpers automatically and expose only required external
capabilities through the existing unit boundary. Keep the private manifest
separate from the current external service names. Check backing kernels
as well as wrappers, service version, context identity and host policy
before entry. Bind slots once. Keep random state, counters, callbacks,
diagnostic ranges and mutable values isolated per run. Revalidate stale
links before entry. Report a dynamic failure once at its original site.
A missing service must fail before an earlier print can run.

Allow a host to omit symbolic or blocking services entirely. Keep native-only
units independent of a live Core instance at execution. Preserve cancellation,
time and allocation policies. A blocking service requires a host capable
of enforcing its limits. Keep the scalar worker profile closed until it
can enforce those contracts.

## Evidence and migration gates

Focused JIT-off machine and structured standalone probes at `cd511a955`.
These observations describe the present routes.

| Epsil expression | JIT-off result | Structured |
| --- | --- | --- |
| `sort([10,2,2,-1])` | `[-1,2,2,10]` | Same |
| `sort("cba")` | `"abc"` | Same |
| `sort(["pear","fig","apple"],s=>length(s))` | `["fig","pear","apple"]` | Same |
| `sort(["pear","fig","apple"],length)` | Same ordered list | Declines at Length |
| `sort([x+1,x])` | `[x,x+1]` | Unresolved x |
| `sort([3,x,1])` | Unevaluated Sort | Unresolved x |
| `length("👩‍🔬a")` | 2 | Same |
| `toUpperCase("straße")` | `"STRASSE"` | Same |
| `[true,false] and [true,true]` | `[True,False]` | Declines at list condition |
| `simplify(x+x)` | `2x` | Unresolved x |
| `D(x^3,x)==3x^2` | True | Same |
| `eigenvalues([[2,0],[0,3]])` | `[2,3]` | Same |
| `quantile([1,2,3],0.5)` | 2 | Same |
| `nIntegrate(x=>exp(-x),0,1)` | 0.6321205588285578 | Same |

The [Phase V census](../epsil/machine-phase-v-2026-12-22.md) recorded
26/44 compiled, 25 completing twice, ten passing all checks, 1,605/1,786
checks in ordinary mode and 1,667/1,786 with bounded integers. Expect zero
additional programs from the parity refactor. No further whole-program gain
is established. Chemistry has both a live equation barrier and a subsequent
Kernel barrier. Optimization already compiles and fails during execution.

1. **Inventory and parity.** Generate the library inventory below alongside
   the application census. Add private per-site implementation IDs and
   a diagnostic dump. Compare the old and proposed selections on unchanged
   applications. Count by resolved overload, route and refusal reason.
   Record the first and next independent barrier per file. Keep the two
   arithmetic profiles separate. Require unchanged traces, declines and
   replay results before removing duplicate signature checks.
2. **Mixed selections.** Exercise Sort, Length and scalar booleans together.
   Test shared slots, shadowing, named and inline keys, Unicode, false
   comparators, skipped effects and mask declines. Compare compile, link,
   first run, replay, emitted bytes and boxing with the existing JS helper.
   Add specialized lowering only where it pays or closes a real gap.
3. **Common linking.** Move existing NSolve and one callback service onto
   the manifest. Test incompatible or missing providers, bad results,
   mutation across replays, tracing, limits and failure after output.
   Require no new worker privileges or native-only runtime dependencies.
4. **Standard-library coverage.** Classify every standard operation. Work
   through families that share an adapter, including those absent from the
   applications. Use the applications to check integration and replay.
   Demonstrate symbolic Sort and Simplify together with a handle-aware
   consumer before widening symbolic availability. Compare with independent
   JIT-off runs, including undecided results. Count complete programs,
   passing checks and eliminated handlers separately.

## Library inventory and completion criteria

Generate the inventory from [getStandardLibrary('all')](../../src/compute-engine/library/library.ts).
Flatten each library's definition tables and apply the engine's own
`isValidOperatorDef` classification. At `c6a3f26fb` this gives 19 libraries,
789 distinct names and 737 operator definitions. Of these operators, 609
appear in [epsilLibraryNames()](../../src/epsil/library-names.ts). The
remaining 128 include dedicated syntax and internal forms. These counts
measure the inventory only. Keep constants and other values in a separate
binding inventory.

1. Record library, canonical definition, source forms and accessibility.
   Account for syntax, qualified calls and aliases without counting a
   spelling twice. Give internal or inaccessible entries a reason. Check
   the resolved Core definition for each callable operation.
2. Split coverage by overload, relevant representation and host profile.
   Include default, optional and variadic arguments where selection changes.
   For generic operations, use representative classes such as numeric,
   text, symbolic and unknown elements. Mark untested classes explicitly.
   A passing integer sort establishes only the integer case.
3. For each case record the selected implementation, required capability,
   reproducible witness and result, or the specific decline and its reason.
   Generate simple inputs from signatures where sound. Use curated fixtures
   for domains, binders, callbacks, state and effects. Compare values, shapes,
   diagnostics and effect order with JIT-off Core within machine semantics.
   Check replay and pre-entry refusals separately.
4. Report inventory completeness, verified support, partial support, policy
   exclusions, unsupported cases and untested cases separately. Flag new
   definitions and changed signatures for classification in CI. Keep this
   report derived from Core and compiler decisions so it cannot become a
   second dispatch registry.

The first milestone is an explicit disposition for every definition.
Prioritize implementation by how many cases a shared change unlocks,
semantic risk and measured cost. Application and notebook usage can break
ties. Retain justified declines where the target lacks the required semantics.
Track whole-program outcomes independently so improving library coverage
cannot hide an application regression.
