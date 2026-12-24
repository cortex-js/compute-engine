# Definition-driven implementations for compiled Epsil

Reviewed design proposal, based on `5db4d05b3`. This extends the
[selection design](2026-12-22-epsil-service-selection.md) and
[Phase W measurements](../epsil/machine-phase-w.md). Start in the private
structured standalone compiler. Public APIs, Tycho profiles, precision
defaults and other targets stay unchanged.

## The promise to a library author

A new ordinary standard-library operation in an attested family within
the supported eager value contract works in a compiled unit with a Core
provider. Its author supplies
the usual definition and tests. No compiler edit, entry in a second name
table, target-specific implementation or new spelling rule is required.
An optional registration can make the same operation faster. A genuinely
new evaluation convention, representation or IR primitive may require
compiler work.

Measure this by adding a previously unknown operation after the compiler
has been built. The test must pass through parsing, checking, compilation,
linking and two executions with changing data. Calling a dispatch helper
directly would miss the principal integration risk.

## What changes

Today [planServices](../../src/epsil/machine-services.ts) skips names outside
its signature table and math set. It recognizes numeric Sort explicitly,
[the verifier](../../src/epsil/machine-plan.ts) supplies a Sort predicate,
and the tensor builder knows the implementation ID. The slot split works,
but each new specialization would repeat these edits. Qualified names have
a separate math-only path. The inventory's synthetic head queries have no
typed operands.

Make the resolved **definition and overload** the unit of eligibility.
Keep a generic selector and reusable evidence predicates in the compiler.
Keep optimization choices beside the library definition. Keep executable
kernels in the target or provider. Reuse the existing service plan,
numerical IR, diagnostic report and linker. There is no additional optimizer.

The [compile hook](../../src/compute-engine/types-expression.ts) can return
an expression rewrite or defer with `undefined`. Returning target code
as text is unsupported. Preserve precedence and recursion rules inside
shared IR lowering. A successful rewrite retains the dependencies of
its lowered result. Never run a hook to enumerate capabilities. A throw
or unsupported legacy result declines. The hook cannot certify a service.

## Registration and identity

Install a private immutable catalog through the library loader. Only the
trusted build configuration can supply it. Ordinary custom libraries and
host code cannot opt themselves in. Each audited family table declares
a versioned value-call contract and any exclusions. For example, a table
with `valueCalls: { contract: 'scalar-v1', exclude: [...] }` promises the
domain, effects, termination and transport guarantees below for every
mechanically eligible member outside its exclusions. A new member inherits
that promise. Require declared conformance cases covering domain edges
and result representation for each eligible member before accepting an
attested catalog. Run them in library validation. These cases exercise
the author's guarantee and cannot establish totality. Missing attestation
has its own refusal reason. Neither standard-library origin nor implicit
purity suffices.

Optional data beside that table describes exceptions and optimizations.
Associate it with the actual installed definition after deferred loading,
and where relevant a Core-resolved signature arm. Keep the association
in engine-owned state. This keeps target imports out of the library and
leaves public definition types unchanged.

The following is illustrative data for the library loader. The fields
are proposed internal contracts.

```ts
{
  definition: sortDefinition,
  alternatives: [{
    target: 'javascript-machine',
    args: [{ type: 'list<real>', storage: 'dense-real-list' }],
    result: 'fresh-real-list',
    implementation: 'js-tensor/Sort.numeric',
    abi: 1
  }]
}
```

The argument vector describes the exact supplied arity after Core's
resolution. Here it excludes keys, comparators, spread and callable
references. It restricts an existing signature and cannot add an overload.
For generic arms, use Core's instantiated types. For several alternatives
use explicit declaration order, first proven match wins. Reject duplicate
or malformed registrations, unavailable predicate vocabulary and incompatible
provider contracts at installation. Optional targets absent from a build
are ineligible. A missing implementation **after selection** fails linking.

An existing kernel can be referenced by ID alone. A new unboxed helper
also needs a provider factory registration declaring its version,
argument and result representations, effects, failure convention,
dependencies and lifetime. This is executable library/target work outside
the selector. Reject duplicate provider-qualified IDs before merging
tables. Instantiate retained factories only, in dependency order. Reject
cycles, missing dependencies and incompatible versions before entry.
An IR alternative must lower through an existing supported
IR operation and its verifier. Data cannot inject source code.

For a standard library use an immutable catalog snapshot with stable
library, definition and overload IDs and a revision covering semantics,
registrations and policy. Link across fresh engines using that snapshot,
never object identity across engines or name equality. Locally associate
the installed objects with those IDs. An extension gets a new
identity. Initially reject replacements of built-ins at installation.
A revised family can add an arm under a fresh catalog revision. Revalidate
all affected routes, including legacy ones. Pin provider and catalog
generation at link and check freshness before each run. Include both
identities in cache keys. Never resolve by name again after entry.

## The default Core call

Pass the same catalog to [compileUnit](../../src/epsil/compile-program.ts),
every scratch engine used for preparation or fusion and the isolated
machine-precision provider. The acceptance fixture adds a trusted table
through this loader. Build the [Epsil name view](../../src/epsil/resolve-library-names.ts)
per catalog revision instead of relying on the process-wide standard
cache. Preserve reserved words, aliases, lexical ownership and module
resolution. Exclude ambient notebook definitions and arbitrary host code.

First support a deliberately small contract.

- Trusted installed library definition, synchronous value handler,
  effect-free call with no state reads, capabilities, draws, callbacks,
  hidden binders or scope changes. A user declaration, an assigned JS
  function or the default value of a purity flag cannot prove trust.
- One resolved fixed-arity call, ordinary eager value operands and a
  lossless machine boundary. Start with finite real scalars and booleans.
  No optional, named, spread, lazy, threaded, conditional, missing,
  unit-bearing, symbolic or collection operands in the first adapter.
  Exclude a case if result representation, domain or failure behavior is
  unknown. Expressions with static errors remain invalid.
- The library must guarantee the indicated value contract. For new
  trusted libraries adopt this as a documented family-level invariant
  with conformance tests. Existing libraries with incomplete metadata
  migrate by audited family. Mere presence of an evaluate handler or a
  real return annotation cannot prove totality. Unattested families
  stay closed. An ordinary new member of a conforming family inherits
  the guarantee, subject to the checks above.

For scalar-v1, snapshot each required live input once before entry.
Check finiteness on that copy for real slots used by this contract.
Reject a failed check before any statement. Require static evidence for
intermediate operands. Even finite x does not justify passing x*x to a
finite-only service. Decline during preparation unless another route
covers the full domain. A real result contract must specify how to carry
overflow, infinities and NaN when possible. Never treat a valid machine
NaN as a provider failure.

A new internal Core value-call entry is a prerequisite. Factor it from
the shared machinery in [Core evaluation](2026-12-22-one-evaluation-core.md).
That project alone does not supply this interface. Prepare an immutable
descriptor at link. Execute it with already evaluated values once each
in verified order, in machine numerical approximation mode. Share Core
validation, handler dispatch and result processing. Skip expression
construction, canonical rewrites and operand evaluation at execution.
Exclude definitions that depend on these steps unless preparation
proves equivalent semantics. No raw handler calls from generated code,
arbitrary AST, caller scope or interpreter retry.

Preparation returns a callable or a decline. Execution returns a value
or a site error. An unevaluated result or unexpected redispatch violates
the contract. Internal boxing is allowed only with a codec preserving
binary64, signed zero and machine provenance even for integral doubles.
Ordinary number construction can intern zero and exact integers. Prove
the codec separately or keep real calls disabled and start with booleans.
Future contracts may cover complex values, copied lists and scoped
symbolic handles. An undecided symbolic Sort cannot satisfy a list demand.

A provider contract violation, cancellation or runtime error reports the
originating site once and terminates that activation. No replay after
effects. Ordinary machine caveats follow the
[compilation model](../COMPILATION-MODEL.md). Enforce budget and blocking
policy before selection. A native-only unit needs no live Core provider.
A linked artifact can share immutable descriptors. Give each execution
fresh mutable state and prevent a handler from changing the catalog
seen by an active call.

## Planning and linking

1. Check the complete source and host policy before fusion. Have Core
   record the raw occurrence, installed definition, declared arm,
   instantiated types, dispatch finality, evaluation order, site and
   result demand. Preserve qualified identity and rewrite provenance.
   A matching head or whole signature cannot supply this evidence.
   Require a Core verdict that dispatch is invariant across all allowed
   values and codec conversions. A currently selected arm can still be
   open. Initially decline open calls on the new routes, even when result
   codecs agree. An arm ID describes evidence and cannot force handler
   dispatch. Gate **every** shortcut, including spelling-based reboxing,
   closed preparation, fusion and legacy services, on verified definition
   identity and applicable semantics. Missing evidence disables that
   shortcut. Preserve independently verified general routes.

2. Classify control, held arguments, binders and callbacks before eager
   selection. Keep their existing planners. Preserve the caller's formula
   bindings, including calculus variables, and the timing of captures.
   NSolve remains a prepared or injected equation service. Its numerical
   result does not turn its held operands into eager values.
3. Apply legal closed preparation, then shared IR lowering with its
   existing hook precedence and fusion. For residual eager calls try
   registered alternatives in order, then verified legacy services,
   then the default Core contract. Match checked types, representation,
   effects, policy and capabilities before erasure. A missing name or
   arity in a legacy table is a miss and selection continues. A semantic
   refusal such as unsafe evaluation order ends selection before effects.
   Record a precise reason. Never switch providers after entry.

4. Validate every occurrence before sharing. Intern retained slots by
   implementation ID, ABI, compatible argument and result codecs,
   failure and lifetime contract and provider identity. Include the
   resolved definition and arm in a generic Core slot. Share a native
   slot across compatible arities only when its contract supports them.
   Keep per-site order, diagnostics and bindings separate. Preserve
   implicit math and tensor dependencies and activation-local state.
5. Report candidate, selected route, implementation, proof or refusal,
   dependencies and source range in the private diagnostics. Retain
   only selected requirements after host-aware lowering. Validate all
   external requirements and backing kernels before any user statement.

## Migration and acceptance

0. **Prove resolution and transport.** For literal-zero and general real
   overloads with distinct boolean answers, exercise 0 and 2 on one link
   through a verified general route or require pre-entry decline. Reject
   built-in replacements of Sin and Length before they can affect sin(x),
   sin(x)+1 or length(xs). Test real identity with Object.is on -0,
   a subnormal and a large double. Check machine provenance at 2 and 2.5
   with a numerical logarithm, overflow results, and refusal of unproved
   `x*x` inputs. Verify one read per live slot. Boolean-only experiments
   may proceed independently. Gate 1 requires the real codec to pass.
1. **Prove the default path first.** Add a test-only trusted eager
   definition with signature `(real) -> boolean` implementing a finite
   threshold predicate. Use a fresh canonical name, an external real
   input and two different inputs on one link. Verify JIT-off parity,
   one provider call per reached occurrence, no calls during compilation,
   no calls on a skipped branch and no evaluation of a whole AST. Repeat
   with a second name without touching compiler or adapter code. Test
   absent provider before print, stale links, local shadowing, overrides,
   bad result, throwing provider, cancellation and non-finite inputs.
   Register an unboxed provider for the first new name on the same
   build. Toggle registration and assert equal values and effects, a
   route change, zero Core calls or boxing on a native-only link and
   failure before print when the selected implementation is missing.
   Add an eligible arity to an existing family operator under a new
   revision and verify that the old signature table cannot block it.
2. **Move Sort.** Replace the Sort-specific selector and verifier callback
   with definition data and generic representation evidence. Reuse the
   current JS helper as a registered provider. Preserve the general Sort
   contract for text, tuples, unknown inputs and callbacks. Test mixed
   slot orders, source aliases, a qualified call, signed zero, NaNs,
   stable ordering, mutation and replay. A qualified spelling that
   previously declined is a separate admission change. Remove displaced
   compiler branches in the same increment.
3. **Prove reuse.** Add a second specialization using only existing
   predicates and a provider registration. Use Length on proven dense
   lists as the candidate. Preserve grapheme semantics for strings.
   Verify an unchanged compiler build accepts the registration. Measure
   compile, link, replay, code size, provider calls and boxing. Compare
   the unboxed path against the current implementation.
4. **Classify all libraries.** Extend the generated
   [inventory](../../scripts/epsil-library.ts) with default eligibility,
   alternatives, missing evidence and per-profile refusals. Exercise
   individual signature arms and distinguish untested from unsupported.
   Compare full application results, logs, diagnostics and repeated runs
   in both arithmetic profiles. Report compiler branches removed and
   new registrations separately. Keep Tycho, exact arithmetic and public
   extension APIs outside this rollout.

The release criterion for each migrated family is a new ordinary operation
working without a compiler edit, a rejected unsafe operation with a source
diagnostic, and no regressions in value, shape, effect order or replay.
The current inventory and application counts do not predict how many
operations qualify. Publish measured coverage before widening the default.

## Gate 0 evidence

The [private scalar boundary](../../src/epsil/machine-scalar-boundary.ts)
uses Core's `triStateSelect` on fixed, ground positional signatures. It
requires the installed definition and direct real input bindings by
identity. Its evidence records the arm index, ordered slots and result
codec. The planner still needs to pair each original call with its
checked occurrence and verify catalog membership before using this
evidence. In particular, a successful proof says nothing about whether
the handler is trusted.

The [boundary tests](../../test/epsil/machine-scalar-boundary.test.ts)
exercise Core's existing inexact factory, plain logarithm evaluation,
overflow and identity checks under lexical shadowing. A finite slot
requirement is optional on the shared input snapshot. Existing routes
set none. The tests use direct Core calls to isolate transport from
dispatch. They do not certify an injected value-call entry, installation
policy or fusion. Gate 1 must exercise those through the whole compiler
before enabling a catalog.

## Gate 1 implementation

The private [scalar catalog](../../src/epsil/machine-catalog.ts) installs
a trusted family through the existing library loader. It accepts fresh
identifiers using their exact spelling. The catalog instance identifies
one immutable revision within a worker. Retiring it invalidates existing
links before the next activation. No public registration API, ambient
host definitions or Tycho settings participate.

An ordinary member supplies a signature, an evaluate handler and test
cases. Run `catalog.validate()` in the library's tests. It checks the
expected results against Core and any native implementation with
`Object.is`. Compilation and linking never run the conformance cases.
The family remains responsible for synchronous, pure, terminating
behavior on its declared domain.

The first contract permits positional calls on direct finite real input
slots with real or boolean results. Every arm has fixed arity and all
parameters are real, so name and arity uniquely identify an arm within
the revision. Registration checks the native result codec and ABI.
Additional arms can independently use Core. A provider supplies the
isolated execution engine factory and available native factories at
link time. A native-only link creates no Core execution engine. The
[Core entry](../../src/compute-engine/boxed-expression/scalar-value-call.ts)
binds a template once and uses the shared numeric handler path with
inexact number atoms. No source tree is supplied by the generated code.

The [integration tests](../../test/epsil/machine-catalog.test.ts) cover
two fresh names, a mixed implementation on an extended family member,
shadowing, failure sites and repeated runs. Structured programs decline
assignments to external inputs before execution. Cancellation checks
cover entry and scalar service boundaries only. The adapter does not
interrupt blocking handlers. Built-in replacements, extending an existing
standard-library definition in place, computed arguments, named arguments
and automatic spelling aliases remain outside this first contract.

## Gate 2 implementation

The [collections table](../../src/compute-engine/library/collections.ts)
registers the numeric Sort alternative beside its definitions. The
[loader](../../src/compute-engine/library/library.ts) captures the
[registration](../../src/compute-engine/library/machine-alternatives.ts)
at installation and associates it with the actual operator when that
operator materializes. A copied definition or a new binding with the
same spelling cannot inherit the registration.

For a direct positional call, [service planning](../../src/epsil/machine-services.ts)
checks the supplied arity, the bound library definition and each argument's
representation. A dense real list requires both a checked element type
and evidence of dense storage. The [JavaScript provider](../../src/compute-engine/compilation/javascript-list-providers.ts)
uses the shared IR's stable sorting helper. It accepts only the registered
contract object. The ordinary Sort service still handles text, tuples,
callbacks and calls without storage evidence. Qualified module calls
retain their existing admission rules.

The [integration tests](../../test/epsil/machine-sort.test.ts) install a
fresh standard operator on the same build, with no general service entry.
It reuses the numeric implementation and slot. When evidence is missing
it declines. A semantic refusal still blocks selection even if an
implementation exists. This first registration used one list contract
and a fixed set of providers.

Compared with `30c37c54a`, both arithmetic profiles selected the same
five numeric and 60 general Sort services across the application corpus.
Of 42 single-file programs, 26 compiled, 25 completed twice and ten
passed all checks. The existing substitution error in optimization
remained. Twelve declined and four were invalid. Two further applications
require module linking. Selections, services, diagnostics, results and
logs matched the baseline. Generated code also matched with the clock
held fixed for the calendar program's `#time` literal.

## Gate 3 implementation

The private structured compiler accepts a [list provider set](../../src/compute-engine/compilation/javascript-list-providers.ts)
per compilation. It defaults to the standard set, as do the host paths.
An extension can add a provider to a copy or supply a separate set.
The selected implementation must share the exact frozen contract object
installed with the library. Qualified implementation IDs distinguish
these slots from general services. Selection checks alternatives in
order. If a provider is absent, another candidate can qualify. If the
selected factory supplies no function, preparation fails before entry.

List ABI 1 describes synchronous, dependency-free, pure kernels over
dense real arrays. Each retained factory runs once during artifact
preparation. All links and runs share its stateless kernel. It must
neither mutate nor retain inputs. It must return a machine number or
a fresh dense numeric array, according to the contract. It must handle
signed zero, infinities and NaN like the operation it replaces. Throws
are provider faults. Library tests check these promises outside timed
runs. Each new contract needs conformance coverage. Identity alone
cannot establish equivalent behavior.

Length reuses the same argument evidence as Sort. The specialized
kernel reads the array length. Text stays on the grapheme-aware path.
The [tests](../../test/epsil/machine-length.test.ts) add a fresh standard
definition and a new provider to the same compiler build. Only the
compilation given that provider can use it. Three linked runs of
`length([offset,2,3])` made three calls to the selected implementation
in each configuration. Neither link nor execution called Core's
`box` or `expr`.

On 2026-12-23, compare `5ee44ca55` with Gate 3 on `0aa695571` using
`node --import tsx benchmarks/epsil-sort.mts --length /Users/arno/dev/compute-engine/.claude/worktrees/wt-length-gate3-90d6`
with the baseline checkout at the last argument. The same command with
`--smoke` passed first. Node v26.13.0 ran on the shared 18-core machine
with one-minute load 6.23 to 6.13. Medians below cover 11 alternating
paired rounds after three warmups. Each round compiles, links, checks
the first run and times 3,000 replays (300 for the large list).

| Input | Compile ms before → after | Link µs | Replay µs | Body bytes both |
| --- | --- | --- | --- | --- |
| Two graphemes | 4.92 → 5.09 | 1.33 → 1.25 | 17.45 → 17.17 | 49 |
| 8 numbers | 4.45 → 4.77 | 0.83 → 0.96 | 16.48 → 16.11 | 36 |
| 256 numbers | 5.23 → 5.70 | 0.87 → 0.96 | 17.11 → 17.23 | 934 |

Compilation took longer in all three cases, including the unchanged
text route. The complete program timings include activation overhead
and show no consistent replay speedup. These results establish reuse
and unchanged body size. They do not isolate the cost of the kernel.

In each arithmetic profile, 66 Length sites in 11 applications selected
the new provider and 556 retained the general service. The 42 single-file
programs matched Gate 2 on compilation outcomes, services, diagnostics,
results, logs and replay. Of 26 compiled, 25 completed twice, ten passed
all checks and optimization still threw on substitution. Emitted bodies
differed only in service slot numbers and the calendar clock literal.
The two module applications remain outside this comparison.

## Gate 4 inventory

Run `node --import tsx scripts/epsil-library.ts --coverage` to generate
the JSON report. The original TSV remains the signature baseline.
`--json` adds static evidence without compiling examples. The coverage
command compiles each example separately for each policy and never
enters the program. The [coverage tests](../../test/epsil/library-coverage.test.ts)
check standalone results against JIT-off machine Core and replay the
linked programs. Random examples run inside the same seed frame on
both sides. Host observations in this inventory cover preparation only.

On 2026-12-23 the 19 installed libraries supplied 738 operators and
52 values. The 787 signature entries include two alternatives of
Rational's union, which Core does not treat as an overload set.
For each definition, `scalarV1` lists definition and arm barriers.
The shared catalog checks cover operand and result representations,
arity, generics, threading, scope and effects. The report also flags
special handlers and operand roles for review. Only a trusted private
catalog can attest the family and its cases. None is installed by the
standard loader. No standard definition clears this initial screen.
Only Degrees has the required scalar signature, and it has both a
canonical handler and elementwise threading. This finding concerns
scalar-v1 alone. The ordinary planner already lists 304 candidates,
and the installed providers for Sort and Length are available. Their
use still requires argument evidence at each call.

The 95 example programs include 53 additional probes for overloads.
Core attributed 86 examples to 79 signature entries, including 53 of
the 77 entries of multi-signature definitions. Evidence distinguishes
a single declared signature, a validated overload, Core's result typing
and a decided value dispatch. Three examples changed head during
canonicalization and six had undecided operand types. The report
retains these nine with their results outside the arm totals.

| Profile | Examples compiled / declined | Arms compiled only | Declined only | Mixed | Untested |
| --- | --- | --- | --- | --- | --- |
| Standalone | 82 / 13 | 73 | 4 | 2 | 708 |
| Scalar host | 7 / 88 | 6 | 72 | 1 | 708 |
| Script | 7 / 88 | 6 | 72 | 1 | 708 |
| Prelude | 1 / 94 | 0 | 78 | 1 | 708 |

Each status summarizes only the observed sources. A refusal can come
from another operand or the host policy. For example, 25 prelude
examples supply a live input and fail the self-contained rule. Use
the recorded diagnostic and range to identify the actual barrier.
Untested entries make no claim about implementation support.

This gate removed zero operator-specific compiler branches and added
zero provider registrations. Execution checks exposed a missing string
conversion in the existing arrangements service. Permutations and
Combinations now split text into graphemes and rejoin each row from
Core's existing generators, including the single empty string at size
zero. The list and integer forms keep their original representations.

Compared with `84823f742`, all 42 unmodified single-file applications
matched in each arithmetic profile on admission, diagnostics, service
selection, first results, replay and logs. Generated code differed
only in the calendar's clock literal. In each profile 26 compiled,
25 completed twice and ten passed every check. The existing substitution
error in optimization remained. Twelve declined and four were invalid.
The two multi-file examples still need module linking.

## Eager values after Gate 4

The private standalone catalog accepts a second contract, `value-v1`.
It is opt-in. The public compiler, host policies, precision settings
and the original `scalar-v1` restrictions stay unchanged. The existing
`scalars` link slot carries the provider for either contract. There is
one selection plan, one site table and one runtime call per reached
occurrence. Preparation and linking never run conformance examples.

### Adding a member

For a standard family, attach `registerValueFamily` to its definition
tables, as in the [text library](../../src/compute-engine/library/core.ts).
Supply input and expected output examples for every supported arity.
The optional third argument gives ordered native alternatives for the
same definitions. The library author promises a total, synchronous,
effect-free value operation with no dependence on the caller's scope,
evaluation time, exactness of an integer literal or hidden state.
A list operation must depend only on the ordered elements. A literal
and a view of the same elements must give the same answer.
The catalog checks shapes and handlers. Its `validate()` method compares
examples through ordinary Core evaluation and the machine value adapter,
including exact integers where available. For each list argument it
also passes the handler a reversed view of the reversed sample. This
exercises the view even when ordinary evaluation would list it before
dispatch. These examples cannot prove
the author's promise for all operands.

Use a private `ScalarCatalog` with `contract: 'value-v1'` and
`standard: true` to include those families. New private definitions
can also be supplied as a table with matching cases. The
[integration tests](../../test/epsil/machine-value-catalog.test.ts)
add operations after compiler import, exercise both routes on a single
definition and verify repeated execution with live inputs. The
[inventory](../../scripts/epsil-library.ts) reports the attached
capability under `valueV1.attested` separately from scalar-v1 eligibility.
Its `resultStorage` field records an explicit storage rule when present.

### Selection and transport

Semantic refusals precede selection. A proven native alternative wins,
then an existing service of the right arity, then the Core value call.
For differential testing only, `preferCore: true` moves a proven value
call ahead of the existing service. Native alternatives keep priority.
Missing providers fail at link. A stale standard definition declines
when used and a replacement between preparation and link invalidates
that link. A list call also checks the installed List handlers.
Unrelated retained sites stay usable. There is no retry after entry.

Core selects a signature before erasure. Arity must identify one
layout, including an optional tail on a single signature. The slot key
includes the supplied arity. An elementwise handler can participate
only with proven scalar operands. Held expressions, callbacks, generics,
variadic calls and uncertain representations remain outside this ABI.

The [boundary proof](../../src/epsil/machine-value-boundary.ts) pairs
source operands with checked expressions. It accepts finite machine
reals from literals or snapshotted real inputs, boolean and string
literals, and flat dense homogeneous lists of those values. A text
parameter accepting either a character or a string can receive a proven
string. Character identity, tagged arrays, tuples and sets cannot cross
as ordinary values. Text that Core would change during normalization or
surrogate repair lacks lossless input evidence. Nested calls require
independent evidence for the same checked occurrence. Numeric results
can be nonfinite, so nested real and real-list producers do not supply
finite input evidence. List results are copied on every call.

### Standard library inventory

Run `node --import tsx scripts/epsil-library.ts --json` for one record
per installed definition. The inventory and the loader share the
[contract check](../../src/epsil/machine-value-contract.ts). For each
operator, `valueV1` shows the first incompatible property, or the
argument and result representations for every supported arity. The
latter still require the author's registration, conformance examples
and evidence at the call. A compatible signature alone grants no
execution rights.

On 2026-12-23 the inventory covered 738 operators and 52 separate
value definitions. The 14 registered operators all have existing
machine services. LatexString is the one compatible unregistered
operator. Epsil reserves it for syntax. The other 723 operators fail
at least one check. These counts describe the eager interface only.
Many operators have other compilation routes.

| First barrier in the contract check | Operators |
| --- | ---: |
| Operand roles or lazy evaluation | 199 |
| Effects or asynchronous handler | 29 |
| Conditional threading | 50 |
| Canonical handler | 119 |
| No evaluation handler | 37 |
| Generic, variadic or overloaded optional arguments | 34 |
| Unsupported result representation | 220 |
| Unsupported operand representation | 35 |

The initial text registrations cover ToUpperCase, ToLowerCase, CaseFold
and StringJoin. Trim, TrimStart and TrimEnd also accept a proven string
for each supplied argument. Their signatures allow wider domains, so
the planner must prove that neither broadcasting nor a collection of
trim characters is needed. The restricted route preserves grapheme
clusters. The existing machine service still has a collection limitation
(CE-4478).

The [logic registrations](../../src/compute-engine/library/logic.ts)
cover Not, ToCNF, ToDNF, MinimalCNF, MinimalDNF, IsSatisfiable and
IsTautology. Their examples exhaust both concrete truth values.
A symbolic proposition can have static type boolean and still require
the separate formula route. Only proven boolean values can cross
this interface. As with other registered names, the opt-in catalog
declines external input slots named after these operators, such as
`Not` and `Trim`. No default priority or host policy changed.

### Local and computed values

For an immutable local the planner follows its binding to a unique
checked initializer. It rejects writes even in nested functions and
stops on cycles. The proof retains the original input checks. It
neither substitutes expressions nor repeats the producer at a use.

A registered definition can supply result evidence even when the
existing service wins. Inspecting that evidence does not select a
different route. For a new eager value operator the checked signature
and its validated result codec provide this evidence. The trialWords
integration test installs a new list producer after compiler import
and feeds the result to StringJoin through a local binding.

For operations that already have a machine implementation, attach
`registerResultStorage` to the library definition table. The
[registration](../../src/compute-engine/library/machine-alternatives.ts)
binds the guarantee to the exact installed definition. A copied entry
or one whose handler changed before installation loses that evidence.
This registration grants no permission to execute an operation.
A new implementation or a new kind of evidence still needs support
in the corresponding runtime or analysis.

The [text definitions](../../src/compute-engine/library/core.ts) attach
`string` to IntegerString, StringReplace and StringRepeat, and
`list<string>` to StringSplit. All guarantee normalized text on success. In the
[collection definitions](../../src/compute-engine/library/collections.ts),
Rest, Most, Reverse, Take and Drop use `subsequence` to preserve element
evidence for an already proven list. Map uses `map` to require separate
source and callback proofs.

The `boolean` result guarantee means a concrete truth value on every
successful machine return. IsTrue, IsError, IsMissing, IsEmpty, StartsWith,
EndsWith and IsMatch carry this guarantee. For example, the planner can
pass the result of IsTrue to Not without proving anything about the
representation of the value inspected by IsTrue.

For immutable string and boolean parameters, the planner uses the shared
[caller analysis](../../src/epsil/machine-kernels.ts). It checks every
direct call of a unique named function, pairing the source argument with
the checked operand at the same position. Forwarding and immutable aliases
can preserve evidence. An omitted argument, a spread, an escaping function,
a cycle in the proof or one unproven actual prevents selection. This is
a proof about storage only. Arguments still run once at their original
call sites, including when the function reads a parameter repeatedly.

For a single-source Map the planner requires a numeric list established
by the shared kernel analysis, directly or at every call supplying an
immutable parameter. A single-expression callback must prove the
result element representation independently. This keeps unordered
sources out even when the runtime would discard their tags. The wider
static type of Map can leave a single fixed signature undecided.
Storage evidence for every operand can settle that case. It cannot
choose among overloads or override a refutation.

### Application check

On 2026-12-23, enabling the standard value catalog with ordinary
priority preserved every selection in both arithmetic profiles on
42 single-file applications. Each profile retained 86 StringJoin,
seven CaseFold, five ToUpperCase and three ToLowerCase sites on their
existing services. The comparison tests compatibility. The focused
fixtures separately exercise the injected route and provider selection.

Results, diagnostics, logs and replay matched with the catalog disabled.
Generated code matched apart from the calendar clock literal. As at
Gate 4, 26 compiled, 25 completed twice and ten passed every check.
Optimization still stopped at the real substitution guard. Twelve
declined, four were invalid and the two multi-file applications remain
outside this run.

With Core preferred, two StringJoin sites per profile selected the
injected provider. Bioinformatics joins the remaining words after
a split. Error-correcting codes joins the result of mapping IntegerString.
Two similar sites in hashes-and-ciphers kept their existing services
because the planner could not prove ordered input storage at every
caller. Selection counts sites in the plan, including code a run may
never reach. First results, replay, errors, diagnostics and logs matched
the disabled catalog in both profiles.

Repeating the comparison after the logic and trim registrations
preserved these results. Counting calls at the linked provider showed
three StringJoin calls from bioinformatics and two from error-correcting
codes on each run in each profile. The ten new operators accounted for
259 selected sites per profile, all on their existing services even
with Core preferred. These comprised 217 Not sites, 16 trim sites and
26 logic analysis or normal form sites. Examples include negating an
IsTrue result, trimming a function argument and reasoning about a
symbolic proposition. The focused tests exercise the new registrations.
The applications establish compatibility, with no increase in coverage.

### Propagating Boolean and string evidence

After adding producer and parameter evidence, the same 42 applications
retained their ordinary selections, results, diagnostics and logs in
both arithmetic profiles. With Core preferred, nine applications selected
22 sites. Counting invocations at the linked provider gave the same totals
on the first run and replay in each profile.

| Operator | Sites | Calls per corpus run |
| --- | ---: | ---: |
| Not | 20 | 1,726 |
| StringJoin | 2 | 5 |

This moved 20 of the 259 sites above to the test route. None of the
16 trim sites had sufficient evidence. For example, data-wrangling
passes indexed fields to parseDate alongside literal strings. Proving
the storage of those fields requires evidence about both the list and
the index. The focused fixtures cover the successful parameter proofs.
Application pass counts stayed unchanged. The call counts measure
exercised paths only. They give no reason to change the priority of
cheap Boolean operations.

## Review decisions

Independent Codex and Claude reviews identified open dispatch and
numeric transport as prerequisites. This design puts both in gate 0.
Codex also prompted the override and new-name specialization tests.
Claude prompted explicit family trust, catalog-scoped names, provider
factories and the legacy arity test. The first adapter accepts checked
finite real inputs to limit the promise made by existing handlers.
Supporting exceptional inputs requires a contract that covers them.
