# Epsil compilation and Core services

Design proposal after [Phase U](../epsil/machine-phase-u-2026-12-22.md),
reviewed at 538b40659. Scope is the opt-in structured standalone compiler.
The first implementation should exercise a single path from preparation to
execution before migrating existing operators. No change to Tycho defaults,
public APIs or exact arithmetic policy is proposed.

## Decision

Separate **who implements the operation** from **when it executes**.
Core owns the mathematical operation, including numerical algorithms,
domains, ordering, multiplicity and failure semantics. The Epsil compiler
owns lexical resolution, captures, evaluation order, placement and the
conversion to machine values. A numerical result alone gives no reason to
implement its algorithm in the compiler.

| Source requirement | Placement | Example |
| --- | --- | --- |
| Closed, pure, bounded computation with a representable result | Ask Core once during preparation and embed the result | A polynomial with literal coefficients, including the quintic in polynomial-algebra |
| A formula with variable inputs and an existing numerical lowering | Prepare with Core and compile the resulting kernel through the shared IR | A derivative sampled in Newton's method |
| A library algorithm with run-dependent operands | Invoke a linked Core service at the original call site | `nSolve(x^2 == evaluate(a), x)` with a runtime coefficient |
| Unproven binding, effect, domain, capability or result representation | Decline before entry | A solution containing a free parameter in a numeric-only program |

Retain native JavaScript for lexical control and the shared IR for numerical
kernels. Prefer an existing unboxed Core routine for a runtime service when it
has the required semantics. For example, [FindRoot and FindFit](../../src/epsil/machine-solver.ts)
already use Core's `solveCompiledModel` with compiled callbacks. A host can
inject a Core service even when the result is wholly numerical.

## What the current implementation tells us

[Core](../../src/compute-engine/library/core.ts) gives Solve and NSolve
the same held operand preparation and private `solvePrepared` implementation.
NSolve takes the numerical value of the solutions. A one-root search cannot
stand in for it. Start through Core's operator entry so canonicalization,
formula evaluation and the unknown's domain are preserved. Extract a shared
Core entry only if measurements justify it. Calling the private routine on
unprepared arguments would bypass part of the contract.

Machine precision, JIT off, at the review commit gave these results.

| Input | Core result |
| --- | --- |
| `solve(D(quartic(x), x) == 0, x)` with `quartic(x) = x^4 - 3*x^3 + 2` | `[0, 9/4]` with zero returned once |
| `nSolve(x^5 - 4x + 2 == 0, x)` | Five roots including a conjugate pair. Filtering real roots and sorting gives approximately −1.518512, 0.508499 and 1.243596 |
| `nSolve(x^2 + 1 == 0, x)` | `[i, -i]` with an unrestricted unknown, `[]` over the reals |
| `let a=2` followed by `nSolve(x^2 == a, x)` | `[sqrt(a), -sqrt(a)]` because the equation holds the coefficient |
| The same equation with `evaluate(a)` | Approximately `[1.414214, -1.414214]` |
| `nSolve(sin(x) == x, x)` | Unevaluated NSolve |

The [formula planner](../../src/epsil/machine-formulas.ts) declares its
scratch coordinates real. Reusing that default for a solver would silently
drop complex roots. Retain the declared domain or the absence of a
declaration independently of machine storage. The quintic's downstream
filter belongs to the program.

## A prepared call

1. **Resolve the occurrence.** Use checked bindings, source ranges and
   [kernel facts](../../src/epsil/machine-kernels.ts). Prove the library
   binding and distinguish the unknown, hidden binders, held coefficients
   and explicit value reads. Retain the checked formula with positional
   inputs. Do not pass source text, the whole scope or a generic evaluator
   to generated code. Preserve exact literal syntax until Core has prepared
   the operation. Expand only verified pure, immutable definitions.
2. **Choose placement before emission.** Reuse the existing call plan and
   [service contracts](../../src/epsil/machine-services.ts). Record the
   operator, formula, unknowns and domains, ordered input locations, result
   conversion, failure policy and source site. Validate each occurrence
   even when it shares a service slot. An effect, a mutable capture or a
   setting that can vary across activations prevents constant folding.
   Budget preparation separately and decline if its limits cannot be met.
   A failed speculative fold must not report a runtime error from an
   untaken branch.
3. **Link.** Closed results need no service at execution. Dynamic calls
   require a specific capability such as numerical solution lists, with a
   validated Core adapter, before entry. The structured branch of
   [compile-program](../../src/epsil/compile-program.ts) currently advertises
   only logs externally. Extend its private link contract explicitly.
   The older straight-line symbolic suffix is a precedent for injection.
   Avoid a parallel execution route or an unrestricted expression callback.
4. **Run.** Read each dynamic input at its prescribed occurrence once per
   reached call. Scope mutable solver state and Core bindings to the
   activation. Use an isolated Core context with no ambient user definitions
   or effects. Link-time identity must cover operator definitions and
   relevant settings. A changed dependency invalidates the link before
   entry. Propagate a failure at its source site, preserve earlier effects
   once and never retry through the interpreter.
5. **Convert at the boundary.** Initially admit flat lists of finite real
   and complex machine numbers. Preserve order, multiplicities and empty
   lists. Materialize fresh containers and complex values so mutation cannot
   poison replay. Convert an exact root to binary64 only at a proven numeric
   use. Decline when downstream code observes exact provenance, symbolic
   structure or unsupported result shapes. For a dynamic call require a
   proven numeric result domain or an explicit supported failure contract.
   Unevaluated results must never turn into an empty solution list.

A Core service may box an equation internally. Keep the current no-boxing
tests intact. Measure service-backed programs separately, counting calls,
conversions and work inside Core. Require no boxing outside the adapter
during execution. No service can execute arbitrary Epsil statements or
resume a declined program. Keep blocking calls out of protected host
profiles until cancellation, budgets and observation semantics are enforced.

## Implementation order and acceptance

1. Start with closed univariate Solve and NSolve using the same preparation
   code. Exercise the unchanged [optimization](../../test/epsil/applications/optimization.epsil)
   stationary-point and cubic expressions and the [polynomial-algebra](../../test/epsil/applications/polynomial-algebra.epsil)
   quintic. Compare raw roots before filtering, and test changed domains,
   empty and unevaluated results, shadowing, untaken branches and repeated
   runs. Require zero solver calls after linking. Keep the full application
   census separate from extracted checks.
2. Exercise an actual runtime call with
   `function roots(a){nSolve(x^2 == evaluate(a),x)}` and
   `[roots(4),roots(9)]`. The reference gives `[[2,-2],[3,-3]]`.
   The current compiler reports a missing capture of `x`. Exclude only
   proven bound occurrences from the capture inventory. An unrelated read
   of the same spelling must retain its capture. Require two service calls
   per run and zero in a skipped branch. Test relinking, changing inputs,
   missing capability before a print, failure after a print and fresh replay.
3. Measure preparation, linking, first execution and replay separately.
   Reuse the proven boundary for existing derivative, substitution and
   integral handling where it removes code. Keep the specialized compiled
   kernels for inner loops. Recheck both corpus modes and the host decline
   matrix before widening admission.
