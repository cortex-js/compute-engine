# Internal Architecture Status

Last updated: 2026-12-27.

This report records the internal and architectural history that remains useful
after an implementation initiative is complete. It is not a user-facing
changelog and does not replace [`ROADMAP.md`](../ROADMAP.md), which tracks work
that remains, or [`ARCHITECTURE.md`](../ARCHITECTURE.md), which describes the
current system.

## Current posture

- [`ARCHITECTURE.md`](../ARCHITECTURE.md) is the canonical map of the current
  codebase and its dependency rules.
- The normative behavior of the type, effect, inference, string, randomness,
  and broadcast systems is maintained in the focused documents indexed by
  [`docs/README.md`](./README.md).
- Public behavior belongs in [`docs/compute-engine/` in the cortexjs.io repo](https://github.com/cortex-js/cortexjs.io/tree/master/docs/compute-engine). Internal documents should not
  duplicate public guides.
- [`docs/plans/`](./plans/) contains only active work. Completed execution
  plans are summarized here and retained in Git history; source comments must
  cite a normative model rather than keeping a completed plan alive.
- Corpus programs, fixtures, and reproducibility tooling are engineering
  assets, even when they currently live below `docs/`; they are not treated as
  narrative documentation.

## Architecture initiatives

### Quotation and operand evaluation

In December 2026 the engine adopted a shared quotation walk for execution,
reference analysis and effects. Comparison, replacement and symbolic
binders now distinguish literal syntax from explicit value requests.
Storage preserves constructed syntax and captures active reads in deferred
quotations. Numerical callbacks retain their stored-formula lookup.
See the [operand model](OPERAND-EVALUATION-MODEL.md) and
[scoping model](SCOPING-MODEL.md#quotation-storage).

### The checks of the arguments of a call — complete

In December 2026 the three loops of `validateArguments()`, for required, optional and
repeated parameters, became one loop: 8,535 lines of `validate.ts` became 7,928. Then the
arithmetic operators got one decision on the type of an operand
(`numericOperandTypeRefused()`) and one table (`NUMERIC_OPERATORS`), in place of two
copies of each. Two merges were not done. `checkNumericArgs()` cannot use
`validateArguments()`: with their declared signatures, `Add` would admit a string and
`Negate` would refuse a point, and each check takes 1 to 2 µs more. The phases of
`validateArguments()` were not made separate functions, because that removes no code. The
order of the checks is in [ARGUMENT-CHECKS.md](ARGUMENT-CHECKS.md).

### The evaluation of an integral in steps — complete

In December 2026 the function that evaluated `Integrate` became a list of named steps
(`INTEGRAL_STEPS`), and its code moved from `library/calculus.ts` (16,569 lines) to
`library/integrate.ts` and two shared files. An integral with a list bound was
computed in three ways, and one of them gave finite values for divergent integrals; it
is now one integral for each element (CE-4921). A merge of the six steps that build a
new integral was measured and not done: they answer 537 of 23,751 runs in the integral
tests, they repeat 69 ms of 233 s, and the merge removes no code. The rules are in
[INTEGRATION-MODEL.md](INTEGRATION-MODEL.md).

### The variable and the bounds of an integral — complete

In December 2026 the canonical form of `Integrate` started to write the variable in
each limit, and the bounds started to be evaluated once, before a method of
integration is chosen. Before, each reader of an integral written without its
variable found the variable again, and ten places evaluated a bound, with different
rules about the names that they hid (CE-4008, CE-4091, CE-4381, CE-4383, CE-4802).
Keeping `Nothing` in the MathJSON and the name inside only was considered and not
done: each reader of the MathJSON would still need the rule. `Integrate(f)` with no
limit, `NIntegrate`, `Limit`, `NLimit`, `ND`, `D` and `Series` keep their own rule
for a variable that is not written. The rules are in
[SCOPING-MODEL.md](SCOPING-MODEL.md), and `integral-variables-and-bounds.test.ts`
has the table of integrands, limits and bounds.

### One check of the effects that a function states — complete

In December 2026 the rule that compares the effects of a body with the stated ones
moved from eleven copies to one function, `checkEffectContract()`
(`src/compute-engine/boxed-expression/effects-inference.ts`). The rule is in
[EFFECTS-MODEL.md](EFFECTS-MODEL.md), "Definition-annotation check", and
`effect-contract-routes.test.ts` has the outcome of 680 cases: seventeen ways to
define a function, five contracts and eight bodies.

### Facts of the lazy views — complete

In December 2026 the facts of the lazy views moved from fifteen lists of operator
names to the definition of each view (`ViewFacts`). Two lists disagreed on `ChunkBy`,
and no list said that a read of one position of a `Scan` walks it from its start: the
views over them mixed the elements of several walks (CE-4786). Listing the source
first in every view was measured and not done: it applied the callbacks 37,296 times
over the test programs, where one walk in order applies them 23,159 times and the old
code 35,231 times. `callsCallbackOnRead` stays apart from `ViewFacts.callback`, because
a comprehension applies its body when it is read but its value is a table that a
module can export. The rules are in [COLLECTIONS-MODEL.md](COLLECTIONS-MODEL.md).

### Compiler capability record — complete

In December 2026 the lowering of the compiler stopped testing the names of modes
and targets. It reads one record per configuration
(`src/compute-engine/compilation/ir/capabilities.ts`), and
`scripts/compile-emission.ts` compares the emitted code of the Epsil corpus before
and after a change. A field for each reason that excludes the `bigint` mode was
measured and not done; the
[compiler's README](../src/compute-engine/compilation/ir/README.md#the-bigint-mode)
has the result.

### Engine modularization and dependency direction — complete

The February 2026 architecture work split the engine into kernel type
contracts, concrete type wrappers, runtime services, and a composition root.
It also made `LatexSyntax` injectable, established explicit package entry
points, added runtime validation around extension contracts, and eliminated
runtime circular dependencies. The resulting structure and its enforcement
commands are documented in [`ARCHITECTURE.md`](../ARCHITECTURE.md).

The original architecture reviews, refactor proposals, and cycle-elimination
plans were implementation records. Their current conclusions have been
incorporated into the architecture guide; their detailed chronology remains in
Git history.

### Numeric and package foundations — complete

The early 2026 implementation rounds introduced the native `BigDecimal`
implementation, precision-scaled special functions, package subpath
modularization, compilation constant folding, colors, and parser cleanup. The
current public contracts live in the numeric, compilation, color, and LaTeX
guides under [`docs/compute-engine/` in the cortexjs.io repo](https://github.com/cortex-js/cortexjs.io/tree/master/docs/compute-engine). Release-facing behavior remains in the already
published changelog entries; architectural details are represented by the
current code and architecture guide.

### Fungrim and Rubi integration — operational

The Fungrim translator, rule dispatcher, assumptions support, corpus loader,
and opt-in identities package have shipped. Rubi integration is also shipped as
an opt-in package. Current package behavior is documented in the public
Fungrim and integration-rule guides. Internal corpus provenance, loader
boundaries, and current coverage are kept in the concise subsystem notes under
[`docs/fungrim/`](./fungrim/) and [`docs/rubi/`](./rubi/).

### Parser corpus hardening — operational

The July 2026 MathNet and mathematical-genre sweeps converted real-world parser
failures into regression corpora and eliminated the crashing cases found by
the campaign. The lasting artifacts are the curated inputs, round-trip
exceptions, test cases, and reproducibility scripts under
[`docs/mathnet/`](./mathnet/). Narrative sweep reports and completed execution
plans are historical rather than normative.

### Correctness and performance review campaign — complete

The July 2026 multi-round review campaign dispositioned its P0/P1 findings,
promoted durable cases into the test suite, and completed its benchmark and
arbitrary-precision follow-ups. Raw findings tables, ad-hoc gates, and progress
logs were useful execution artifacts but are not maintained documentation. The
lasting outcomes are tests, benchmark harnesses, current public behavior, and
Git history.

### Runtime semantics — implemented with focused residuals

The random-family redesign, timeout spans, lazy collection regimes, tensor
unification, missing-value typing, binder mechanism, conditional values,
overload resolution, and compilation parity work have landed. Their durable
contracts live in the focused model documents and public guides. Remaining
edge cases are tracked in [`ROADMAP.md`](../ROADMAP.md), not in completed
implementation plans.

### Normative-model consolidation — complete

The August 2026 documentation pass retired the accumulated implementation
plans for shipped type, scope, collection, compilation, language, string,
randomness, and state work. Current contracts now live in the focused models
indexed by [`docs/README.md`](./README.md), while source/test references point
to those models. `docs/plans/` was reduced to the active working set; detailed
decision chronology remains available from Git history.

### Epsil language revival and roadmap consolidation — complete

The July 2026 Cortex-language revival shipped the hand-written parser,
serializer, evaluator, declarations and control flow, diagnostics, CLI/REPL,
MCP server, executable documentation, and the experimental package entry
point. The language was subsequently renamed Epsil and its implementation and
public documentation moved to `src/epsil/`.

The former `roadmap/cortex/` held 2,022 lines of phase plans, audit snapshots,
agent-evaluation notes, and completion logs. The phase work and most later
findings had landed; durable behavior is covered by `LANGUAGE-MODEL.md` and the
executable public docs. The small applicable residue was consolidated into
`docs/epsil/ROADMAP.md`; detailed chronology remains in Git history.

### Type, protocol, object, and effect systems — active evolution

Parameterized types, generic functions, protocols and compiled dispatch,
named arguments, first-class type values, inference provenance, and effect
provenance have implemented foundations. Their current contracts live in:

- [`TYPE-SYSTEM.md`](./TYPE-SYSTEM.md)
- [`TYPE_SYSTEM_ROADMAP.md`](./TYPE_SYSTEM_ROADMAP.md)
- [`EFFECTS-MODEL.md`](./EFFECTS-MODEL.md)
- [`INFERENCE_ROADMAP.md`](./INFERENCE_ROADMAP.md)

Sum compilation and mutable objects remain active implementation initiatives.

The inference-rollback and trial-overload initiative is complete. Its
microbenchmark finished within the approved gates: the post-optimization
median was about 1.15× the filter baseline, the worst measured row about 1.5×,
and workloads without overload sets stayed within noise. The implemented
rollback invariant is in `TYPE-SYSTEM.md`; the benchmark remains executable.

Implementation journals should be folded into these documents only when they
state a current invariant; completed sequencing and review narratives belong
here at initiative granularity or in Git history.

### Strings and regular expressions — implemented foundation

Strings are indexed collections of characters, with current preservation,
search, joining, and regular-expression behavior documented publicly under
[`97-reference-strings.md` in the cortexjs.io repo](https://github.com/cortex-js/cortexjs.io/blob/master/docs/compute-engine/97-reference-strings.md). The internal
[`STRING_ROADMAP.md`](./STRING_ROADMAP.md) remains the design authority for
cross-subsystem invariants and explicitly deferred work.

### Linear sessions and checkpoint/restore — active

The strict linear-session posture and checkpoint/restore work is active as of
this report. Its current design records are retained in `docs/plans/` while the
implementation and consumer contract settle. Once complete, its durable state
model belongs in `ARCHITECTURE.md` and its public API belongs in `doc/`; the
execution plans should then be removed.

## Documentation maintenance rule

When a plan completes:

1. Put user-visible behavior in `doc/` and the public API reference.
2. Put current architectural invariants in `ARCHITECTURE.md` or a focused
   normative model.
3. Put genuinely remaining work in `ROADMAP.md`.
4. Add a short initiative-level result here only when internal history will
   help future architectural decisions.
5. Remove the completed plan, review transcript, and temporary probes. Git
   history remains the detailed record.

Do not add internal implementation chronology to `CHANGELOG.md`.
