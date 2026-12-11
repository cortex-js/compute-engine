# Type System Roadmap

Status: living document. Started 2026-08-06 from a design conversation on
sum types, monads/functors, and protocols; the empirical probes cited were
run that day against the parameterized-nominal-types working tree.
Updated 2026-08-08 after reviewing the system against Hindley–Milner and
assessing the cost of F-bounded bounds (§5) and constrained HKT (§6);
the `Map`-precision probes cited in §6 were run that day.
Updated 2026-08-11: the forward-ref-to-alias ruling (former §2.2) is
**closed** — Rule U (defined in §2.1) admits a type variable under a union
arm, so the three spellings it was about no longer diverge. Section 2
renumbered accordingly; re-probed that day.
Updated 2026-08-13: Appendix C (named arguments) is **shipped** — the
prose rewritten as the spec (decisions folded in where they apply,
with a compact decision record at the end) and the diagnostics table
brought in line with the implementation; behaviors re-probed that day.
Updated 2026-08-26: added §8 — the finite-by-default numeric-lattice
flip (new `infinity` and `nan` types, `finite_*` tower retired),
proposed; one ratification package with `docs/ERROR-MODEL.md` §4/§5.
The behavior probes cited in §8 were run 2026-08-25/26. Also added
the §1 north star (retire the type handlers by enriching the declared
type language) and §9, the demand census that sizes its feature list;
the two audits cited in §8.5 and §9 were run the same day.

Implemented invariants are consolidated in `docs/TYPE-SYSTEM.md`. Effect rows
are normative in `docs/EFFECTS-MODEL.md`, language lowering in
`docs/LANGUAGE-MODEL.md`, and compilation representation in
`docs/COMPILATION-MODEL.md`. This roadmap now contains only genuinely open
direction, residuals, and the still-active mutable-object and sum initiatives.
Public Epsil syntax remains in `src/epsil/docs/types.md`.

### Known residuals — parameterized nominal types

All five phases landed (2026-08-06), Rule U (§2.1) included. Residuals this
roadmap builds on, still current as of 2026-08-11: `couldMatch` reports
different-argument applications as could-not-match (`bag<integer>` vs
`bag<string>` — conservative); a wrong-arity result type in a
constructor-function literal gets a misleading E1-sugar diagnostic;
re-declaring a type throws on the host API but replaces via Epsil
statement.

## 1. Where the type system is today

- **Structural type language**: unions, intersections, negations, tuples
  (named and positional), records, dictionaries, collections, function
  signatures with effect labels, numeric subtypes. Subtyping is lattice-based;
  `collection`/`indexed_collection` membership is conformance-by-handlers
  (engine-internal, closed to user types).
- **A tuple is a value, not a collection** (CE-1983,
  `docs/plans/2026-11-29-tuple-as-value.md`): `tuple<…>` is a subtype of
  `value`, beside `object`, and of no type under `collection`. `First`,
  `Second`, `Third` and `Last` take `indexed_collection | tuple`, and `At`
  and the member reads accept a tuple; the collection operators refuse a bare
  tuple, and `ListFrom` converts one. `dictionary` and `record` stay
  collections.
- **Nominal types** (`type point = …`) with minted constructors, opacity,
  `.` field access, `match` constructor patterns, smart-constructor
  functions (nominal-types design, D1–D10).
- **Generic type aliases** (`type alias Pair<T> = tuple<T, T>`): eager,
  transparent expansion; ground bounds; no self-reference (by eager-expansion
  necessity); no constructor (generic-type-aliases design, A1–A8).
- **Type variables v1**: rank-1 (quantifiers top-level only, never nested
  left of an arrow), spelled as a trailing `where` clause
  (`(T) -> T where T`) or as `function f<T>(…)`; kind-`*` only, ground
  bounds only — no F-bounded, no variable bounds (type-variables design;
  where-clause design; generic-function-literals design, G1–G11, for the
  literal and `function f<T>()` surface).
- **Function polymorphism**: multi-clause definitions, intersection-typed
  overload sets, per-position-join overload resolution
  (function-polymorphism and overload-resolution designs).
- **Effects on function types**: effect labels are part of the signature
  and participate in subtyping (`docs/EFFECTS-MODEL.md`).
- **Parameterized nominal types** (`type tree<out T> = …`): opaque
  applications, recursive bodies, declaration-site variance (`in`/`out`/
  `inout`; unannotated = out-verified), forward references via the inline
  `type name<T>` marker with defer-and-fulfil SCC verification, and a type
  variable under a single union arm (Rule U, §2.1)
  (parameterized-nominal-types design, N1–N12; N10 = ruling C; residuals
  above).
- **Compilation is type erasure** (D11, nominal-types design §4.6):
  nominal tags are static information, discharged before codegen;
  `meters(x)` compiles to `x`.

Positioning: deliberately at the "Elm/Go-generics" tier — parametric
polymorphism plus blessed concrete monad-shaped features (collections with
`Map`/`Filter`/`FlatMap`, absence via `Missing`/`NaN`/`Coalesce`, errors as
propagating values, effects via the effect system) rather than user-facing
monad/functor abstraction. The built-in propagation semantics removes most
everyday motivation for the abstraction tier; the roadmap below keeps the
door open without committing to it.

Relatedly, the system is deliberately **not Hindley–Milner**: the base
relation is a subtype lattice (join/meet), not type equality under
unification; generics are explicitly quantified and solved locally at each
call site by a bound-collection/join fold (D2: `(T, T) -> T where T` at
`(integer, real)` solves `T = real` where HM would fail to unify); and
inference of unannotated symbols is evidence-based and *revisable* (narrow
from argument use, widen from value assignment, narrow from a REFINING
value assignment — ruled 2026-08-13, so `x·v` then `v := 5` lands on
`integer` exactly like the reverse order; sound because use-narrowing is
monotone-down — non-monotone override per D11, forward-ref re-derivation)
rather than a once-and-final principal type. Principal types and whole-program inference are traded away for
subtyping, unions, refinements, overloads, and open-world incremental
sessions — the right trade for a CAS. User-facing background lives in
`src/epsil/docs/types.md` ("How the type system works").

**North star (stated 2026-08-26): retire the per-operator type
handlers by making the declared type language expressive enough to
replace them.** A type handler today is a TypeScript function from the
argument types to a result type — that is, a dependent signature, kept
outside the type language, and therefore invisible to the API surface,
the generated documentation, and Epsil programs. The handlers exist to
compensate for what declarations cannot yet say; they are a workaround,
not a feature. The goal is to enrich declarations — refinement types
over the channels the engine already computes (bounds, sign, literal
values), and eventually value-indexed (lightweight dependent)
signatures — until the built-in library's declarations state what its
type handlers compute today, and a user-defined Epsil operator can be
declared with the same precision as a built-in. This is a selection
principle for the rest of this roadmap: a feature that moves
information out of handlers into declarations advances the goal; a new
engine-private channel deepens the hole. Steps already on this path:
the bounded range types and literal singletons; ERROR-MODEL Contract
B's `definedWhen`/`requires` predicates (refinements at the
declaration); and §8's honest result unions, which make the types that
handlers infer spellable in a declaration at all. A demand census of
the handler population (§9, run 2026-08-26) ranks the candidate
features by how many handlers each one retires.

## 2. Sum types (near term)

A **sum type** expresses a choice: a value is exactly one of several
**variants**, each optionally carrying a payload. It is the choice half of
algebraic data types — the other half, the product, is the tuple/record
already in §1 — and is also called a **tagged union**, the tag being what
keeps two variants apart even when their payloads have the same shape.

The natural spelling is the sugar **proposed** in §2.3. It does not parse
today:

```epsil
type TrafficLight = red | green | yellow      // §2.3 sugar — not yet
```

Today each variant is its own nominal declaration and the union is named
with `type alias`. That union of nominal types already *is* a tagged sum
(§2.1) — this whole program runs as written:

```epsil
type red = nothing
type green = nothing
type yellow = nothing
type alias TrafficLight = red | green | yellow

function canGo(t: TrafficLight) -> boolean {
  match t {
    green() => true
    _       => false
  }
}

[canGo(green()), canGo(red())]
// ➔ [True, False]
```

`nothing` is the unit type, so a variant declared with it carries no
payload and its constructor is nullary. What distinguishes the three is
their nominal identity, not their contents — which is exactly what a tag
is.

Sums earn their keep on recursive data; an AST is the standard example.
Variants are read back with `match`, which selects on the variant and binds
its payload in one step:

```epsil
type node =                                   // §2.3 sugar — not yet
    lit(num: number)
  | plus(op1: node, op2: node)
  | times(op1: node, op2: node)

function ev(n: node) -> number {
  match n {
    lit(v)      => v
    plus(a, b)  => ev(a) + ev(b)
    times(a, b) => ev(a) * ev(b)
  }
}

ev(plus(lit(5), times(lit(2), lit(5))))
// ➔ 15
```

The variants are named `plus`/`times` rather than `Add`/`Multiply` on
purpose: a variant declared today is a free-floating global name, and
those two are builtin operators. `type Add = tuple<op1: node, op2: node>`
is accepted, but `Add(1, 2)` then still evaluates the builtin to `3` — the
constructor is silently unreachable. Scoping variants to their sum is one
of the things §2.3 buys.

Desugared, that AST is what runs today. A recursive variant names the sum
in its own payload through the forward-reference marker, since the sum
cannot be declared before the variants it lists:

```epsil
type lit = tuple<num: number>
type plus = tuple<op1: type expr, op2: type expr>   // fwd ref to the sum
type times = tuple<op1: type expr, op2: type expr>
type alias expr = lit | plus | times

function ev(n: expr) -> number { … }                // exactly as above
ev(plus(lit(5), times(lit(2), lit(5))))
// ➔ 15
```

Recursion here only works as of 2026-08-11: the declarations were accepted
and the first nested construction failed, because the alias reference
captured inside a variant's payload was never unfolded by the subtype
check. Fixed in `subtype.ts` and `reference.ts`, and pinned by
`test/compute-engine/sum-types.test.ts` — which is what a future resolver
or canonicalization change will trip over first.


When compiling to Javascript, sum types need to be represented by an object 
literal that includes a `_tag` property, unless the compiler can prove that 
the tags are not necessary, for example if the variants are non-overlapping 
JS types, i.e. `type T = integer | boolean | string | some(boolean)`.

### 2.1 Semantics by detection — largely done

A union of nominal types **is** a tagged sum: disjoint variants (nominal
opacity), per-variant constructors, `match` discrimination, no nesting
collapse. No dedicated syntax is required for the semantics — this is the
OCaml-polymorphic-variant / TS-discriminated-union "detected shape" model.
Working end to end, including the recursive generic case with the sum's own
name at recursive positions — construction, field access and `match`
(declared 2026-08-06, actually usable 2026-08-11, see below):

```epsil
type leaf = nothing
type node<T> = tuple<value: T, children: list<type tree<T>>>   // fwd ref, defers
type alias tree<T> = leaf | node<T>                            // fulfilment: OK
```

Mutual recursion (JSON's `jarr`/`jobj`) likewise works via `type` markers,
order-independent. The forward-ref machinery covers both the ordering and
the naming problem — no inlined-union repetition is needed.

**Rule U** — the rule that makes a union of variants declarable in the
first place. Ruled 2026-08-06 as N11 of the parameterized-nominal-types
design (which owns the full statement and its rationale); the sum track
depends on it, so the operative content:

- A type variable may stand **under a union arm**, in any rank-1 polytype.
  `type opt<T> = T | missing` is the flagship — before the rule it was
  undeclarable, rejected with `unsupported-variable-position`.
- **At most one arm may mention variables.** `type both<T, U> = T | U` is
  rejected: nothing at a call site says which arm a value took, so neither
  variable could be solved.
- At a call, an actual accepted by a **ground** arm binds the variables to
  `never` — the bottom of the family (`opt(Missing)` types `opt<never>`);
  otherwise the single open arm solves and refutes as usual
  (`opt(3)` types `opt<integer>`). Contravariant union positions
  contribute no bound in v1.
- A variable in an **intersection** or a **negation** is still rejected;
  the intersection message steers to the replacement spelling, a bound
  (`where T: number`).

Consequence for sums: all three spellings of a recursive generic sum are
now **declarable** — the union inlined directly in a parameterized nominal
body; a forward reference fulfilled by a nominal; and one fulfilled by a
generic alias, as above. They do **not** mean the same thing, and only the
last is a sum (re-probed 2026-08-11): `type alias tree<T> = leaf | node<T>`
is transparent, so `node<integer> <: tree<integer>` and
`leaf <: tree<integer>` both hold, while `type tree<T> = leaf | node<T>`
declares a *new opaque nominal* whose definition happens to be a union —
neither member is a member of it. The former §2.2 ruling read the three as
interchangeable, which they never were; the distinction is pinned by
`test/compute-engine/sum-types.test.ts`.

**Sums did not actually run until 2026-08-11.** Everything above declared,
and every use of a sum through a named alias failed — found while
re-probing this section, fixed the same day. Three defects had to line up,
all in the unfolding of a structural alias standing on the RIGHT of a
subtype check:

- `isSubtype` short-circuited to `sameTypeApplication` whenever BOTH sides
  were references, so a reference lhs never reached the rhs unfold at all:
  `lit <: solo` was false while `solo <: lit` was true, for
  `type alias solo = lit`. Now the name check is asked first and the unfold
  runs when it fails.
- `applyTypeReference` **snapshotted** the `alias` flag while delegating
  `def` to the declaration record. A forward reference is created by use,
  when the record is still the nominal-by-default placeholder, so an
  application captured inside a variant's payload kept `alias: false` after
  a `type alias` fulfilled it — and an unfold gated on that flag never
  fired. `alias` now delegates, like `def` and for the same reason.
- The unfold compared against the alias's OPEN body without substituting
  the application's arguments, so `node<integer> <: tree<integer>` asked
  `node<integer> <: leaf | node<T>` and failed on the variable.

The guard on that unfold is keyed on the **pair** (record + lhs identity),
not the record: an equirecursive alias reaches itself through a
constructor, so `list<list<number>> <: json` must unfold `json` once per
level, each time against a smaller lhs. A record-keyed guard cuts that off
and reports a non-subtype — it broke every recursive-JSON test when tried.

Two adjacent defects fell out of the same root and were fixed with it. A
**payload-free variant** had no callable constructor: `type leaf = nothing`
minted `(nothing) -> leaf`, and `nothing`'s sole inhabitant elides as an
operand, so `leaf()` was a missing argument and `leaf(Nothing)` collapsed
to the same call — it is nullary now, like an empty tuple body. And **Rule
U's ground-arm binding did not fire through an alias**: the rule lives in
the solver's union case, which a parameter still spelled as a
forward-reference alias never reached, so `plus(lit(5), lit(2))` solved to
`plus<unknown>` (rejected by an `expr<number>` parameter) instead of
`plus<never>`. The solver's pattern walk now unfolds a structural alias,
sharing one instantiating-unfold helper with `subtype.ts` so the two cannot
drift.

**Untagged unions** are the right choice when variants are pairwise
runtime-disjoint (the payload is its own tag). The fully untagged,
self-recursive, transparent JSON alias works today, with structural
membership (`list<list<number>> <: json`), the self-forward-ref staying
equirecursive/lazy:

```epsil
type alias json = missing | boolean | number | string
                | list<type json> | dictionary<type json>
```

Tags are a **per-variant** decision, earned when: variants overlap under
instantiation (`result<T, T>`); self-overlap under nesting
(`maybe<maybe<T>>`); constructor-based `match` and cheap exhaustiveness are
wanted; evolution safety (an added structurally-overlapping variant merges
silently instead of erroring); or a variant collides with ambient
semantics — notably `missing` as JSON null rides the absence machinery
(`IsMissing`, `Coalesce`, `Missing + 1 → NaN`) and loses "present null" vs
"absent key"; tagging exactly that variant (`type jnull = nothing`) fixes it.

### 2.2 Exhaustiveness checking

Per-scrutinee exhaustiveness over a detected sum is sound and closed: the
union lists its members. Fires at canonicalization when the scrutinee's
static type is known; degrades to the existing runtime no-match error
value otherwise (consistent with there being no separate static pass).
For untagged unions, arms dispatch on runtime type tests and exhaustiveness
becomes type-coverage reasoning — feasible, heavier machinery, lower
priority.

### 2.3 Sum-declaration sugar (mid term, modest priority)

`type json = jnull | jbool(boolean) | … | jarr(list<json>)` desugaring to
the N variant declarations + 1 alias. With detection + forward refs
already covering expressiveness, sugar buys: one statement instead of N+1;
a variant set closed *by declaration*; the
sum's name usable in variant payloads without `type` markers; variants
scoped to the sum instead of N free-floating global names (builtin-name
collision hazard); one-edit variant addition. Cosmetic-adjacent —
motivated by multi-variant recursive sums, not by `maybe`.

## 3. Compiling sums: amend D11 (blocks on sum adoption)

**Status: IMPLEMENTED** for sugar-declared sums (§2.3) on the **JavaScript**
target — `docs/plans/2026-08-12-sum-type-sugar-and-compilation.md` Part B,
`test/compute-engine/sum-compile.test.ts`. The reframing below is the shipped
rule. Fail-closed scope, all deliberate in v1: hand-assembled unions of
nominals (no sum identity to key a policy on) keep erased constructors and a
`match` that fails closed; the GPU / interval targets decline both
constructor patterns and tagged emissions; and a compiled unit whose *result*
type is a tagged sum declines rather than leak `{_tag}` objects across the
engine⇄compiled boundary (sum-typed *parameters* are supported — an in-unit
recursive `ev(n: node)` needs them).

D11's erasure argument is a **product-type** argument: the tag decides
nothing at runtime once the checker discharges opacity. **For sums the tag
is runtime data** — `match` branches on it. When sums are adopted:

- Reify tags in compiled code (`{tag, payload}` / `['some', x]`); lower
  `match` to a switch on the tag.
- Keep erasure as an *optimization* where variants are runtime-disjoint
  anyway (dispatch on `typeof`); niche optimizations later, if ever.
- Interpreter and serialization need nothing — boxed values already carry
  their type and round-trip; compilation is the only tier where the tag
  currently dies.

Suggested reframing: **"the tag is erased iff it is statically
discharged"** — one criterion covering products (erase) and sums (reify).

Protocol dispatch is this criterion's second consumer (Appendix A,
"Dispatching"): a dynamically dispatched protocol call needs the receiver's
tag at runtime exactly as `match` needs a sum's; a statically resolved call
discharges it and erases.

## 4. Protocols and conformance

**Status: SHIPPED 2026-08-12** (all five phases — declarations,
conformance, implementations, dispatch, `is`-slot constraints, properties,
conditional conformance). Surface spec = Appendix A below; implementation
architecture and ruling record (P1–P46) =
`docs/TYPE-SYSTEM.md`. The `Iterable`/`Indexable`
bridge below is not built, and it will not be built as a cleanup (user
decision 2026-11-06, CE-51 in `issues/CLOSED.md`): see "Decision
2026-11-06" at the end of this section.

Two distinct gaps stand between today and a user-facing `mappable`:

- **Constraint**: "a type that supports map" as a bound. Bounds today are
  ground types only (§5 lifts the ground restriction; the protocol-as-bound
  role is a further step).
- **Dispatch**: parametricity means a single generic `map<F, T, U>` body
  cannot iterate an arbitrary opaque container; per-type implementations
  plus selection machinery (conformance declarations, dictionary-passing
  or vtables) *are* the protocol feature — the signature is its shadow.

`collection` is the prototype: already a protocol in disguise (membership
= conformance-by-handlers), just closed to user types. **Ruled 2026-08-12:
`collection` stays purely a type.** An earlier draft followed the Swift
precedent (`Collection` protocol + `any Collection` existential) and made
the one name serve both roles; that dual role is withdrawn — the "protocol
cannot be used where a type would be used" rule (Appendix A) now holds
without exception. Instead, the protocol role goes to **two
engine-declared protocols** mirroring the two internal handler tiers:

- **`Iterable`** — the `collection` tier (iteration, size);
- **`Indexable`** — the `indexed_collection` tier (positional access).

The bridge runs in both directions. Downward, the built-in lattice types
conform out of the box: the engine declares `collection is Iterable` and
`indexed_collection is Iterable & Indexable`, implemented internally by
the existing handler tables, so every collection value dispatches
`Iterable` members. Upward, conformance **grants lattice membership** — a
nominal type conforming to `Iterable` becomes a member of the `collection`
existential, and one conforming to `Iterable & Indexable` a member of
`indexed_collection` — which is how `Map`, `Filter`, etc. come to accept
user types. The imperative per-call `type:` handler on `Map` (~50 lines of
shape propagation in `library/collections.ts`) is exactly the computation
a bound + HKT signature `<F: collection, T, U>(F<T>, (T) -> U) -> F<U>`
would express declaratively — the compiler written because the type
language couldn't say it. First deliverable on this track: user
conformance (a nominal type conforming to `Iterable` and supplying its
implementations from Epsil).

**Decision 2026-11-06 (user, CE-51 closed): the bridge is not built.**
CE-51 proposed to make the `CollectionHandlers` the implementation of
`Iterable` and `Indexable` and to move the engine's capability checks
(`x.isCollection`, and the `x.isCollection ||
x.type.matches('collection<any>')` test at about 43 sites) to a
conformance query. That move is not sound. A conformance query answers
from the TYPE only, but `isCollection` asks whether the elements can be
walked NOW. For `L` declared `list<number>` and not assigned,
`isCollection` is `false` and `L.type.matches('collection<any>')` is
`true`; `ce.conformsTo(L.type, P)` for a protocol `P` implemented on
`collection` is also `true`. A check moved to conformance would walk an
`L` that has no elements, and `Sum(L)`, which now stays unevaluated,
could give `0`. The two halves of the test answer two different
questions (the doc comment of `isCollection` in
`src/compute-engine/types-expression.ts`), so neither is redundant.
What the bridge would still give is a feature, collection types defined
in Epsil that `Map`, `Count` and the other collection operators accept.
No program needs it today, and it is not recorded as a ROADMAP entry.
If it is asked for, its design must also make `isSubtype` in
`src/common/type/` consult the conformance oracle, which that layer
cannot import today. The text above and the sketch in Appendix A stay as
the description of that feature.

## 5. F-bounded and variable-referencing bounds (mid term, unblocked)

Assessed 2026-08-08: `where T: comparable<T>` and cross-variable bounds
(`where T: list<U>`) fit the current machinery as an **incremental
extension** — no new theory. The reason is the solver's shape: bounds do
not participate in the sweeps of `solveTypeArguments`; they enter only at
the end (joined into the upper set, and as the S3 default). Since S1–S3
solve **all** variables before any satisfiability check runs, a non-ground
bound can be checked by substituting the complete binding map into it and
then running the ordinary ground subtype check — the ground-type firewall
(`assertGroundInputs`) is preserved because substitution happens before
the lattice is consulted. Work list:

- Lift the gate in `validateDeclaredType` that rejects variable-referencing
  bounds.
- Add the substitute-into-bound step in the satisfiability phase
  (`uppersOf`).
- S3: an unconstrained variable can no longer default to its bound (not
  ground) — default to `unknown`, or extend the result-reachability
  validation to require such variables be solvable from arguments.
- Teach the `Poly <: Poly` α-equivalence comparison to compare bounds up
  to renaming.

**No syntax decision is outstanding.** The `where`-clause design settled
clause ordering with the *seed all names, then parse all bounds* rule, so a
bound may reference a variable declared later in the same clause —
`(T) -> U where T: list<U>, U` is well-formed as written. Lifting the
`validateDeclaredType` gate is the whole surface change.

Recursion in the bound (`comparable<T>` where the solution itself involves
`comparable`) is already covered by nominal opacity plus the
`beginUnfold`/`endUnfold` cycle guards. Trigger: comparator-style
signatures (`Sort` with a custom comparator) or the §4 protocols track
needing a self-referential bound.

## 6. Higher-kinded types and rank-2 (long term, gated)

For genuine Functor/Monad abstraction, in dependency order:

1. **Higher-kinded type parameters** — `F` ranging over type constructors
   (`(F<A>, (A) -> B) -> F<B> where F, A, B`). Explicitly out of scope
   in the parameterized-nominal design; all current quantifiers are
   kind-`*`. Without HKT, protocols still deliver conformance and
   existentials, but `Map`-like signatures stay constructor-erased
   (`-> indexed_collection`) — HKT and protocols pay off together.
2. **Rank-2 quantification**, if protocols become first-class
   dictionaries: a `mappable` witness is
   `record{map: ((A) -> B where A, B), …}` and any function taking one is
   rank-2. (Rank = how deeply a quantifier nests left of arrows = who
   instantiates; orthogonal to kind. Also enables
   scope-enforcement types à la `runST`/`withFile`, where the nested
   quantifier makes resource escape a type error.) Inference: rank-2 is
   barely decidable, rank-3+ undecidable — annotation-required in
   practice, which fits Epsil's explicit-annotation posture.

**Syntax ruling reserved for rank-2** (where-clause design, W1): a `where`
clause in any **nested** position must be **parenthesized** —
`record{map: ((A) -> B where A, B), other: number}`. Unparenthesized, the
clause's `,` separator collides with the record field separator
(`other: number` is simultaneously a well-formed `<var_decl>` and a
well-formed field), so unparenthesized nested `where` is a **syntax error**,
never a silent reinterpretation. Same failure mode and same resolution as the
`&`-precedence rule for overload arms: mandatory parens, loud failure. (The
prefix `forall A, B.` self-delimited via its `.`; trailing `where` does not.)
Nested quantification is rejected outright today, so this is reserved, not
implemented.

**General** HKT breaks four load-bearing assumptions at once (assessed
2026-08-08): no AST node for "variable applied to arguments" and no
uniform head+args decomposition (built-in collections are distinct AST
kinds — `list` with dimensions, named-or-positional `tuple`,
`broadcastable`); matching a pattern `F<A>` against `list<integer>` is
higher-order unification, which `instantiate.ts` §4.3 explicitly declines;
constructors do not live in the subtype lattice, so the S1–S3 join/meet
fold cannot solve a constructor variable; and the variance of an unknown
constructor is unknowable, requiring variance-kinded quantification. That
is a re-architecture of `types.ts`/`instantiate.ts`/`subtype.ts`/
`variance.ts`, not an extension.

### 6.1 Constrained HKT — collections only (assessed 2026-08-08)

The cost-benefit flips if `F` is restricted to a **closed universe of
collection constructors**. Two findings sharpen the actual gap first:

- Kind-preservation with an *unchanged* element is already expressible
  today: `(T) -> T where T: indexed_collection` covers the
  `Sort`/`Reverse`/`Filter`/`Take` family with no new machinery.
- Builtins already deliver the precision imperatively, per-head fallback
  included — probed 2026-08-08: `Map` over a list types `vector<3>`
  (constructor *and* dimensions preserved), over a set `set<number>`, over
  a range `indexed_collection<number>` (correct: the image of a range is
  not a range).

So the gap is precisely **same container, different element, for
user-declared functions** — the `Map`-shaped signature family, today
constructor-erased to `-> indexed_collection`.

Under the collections-only restriction each §6 blocker shrinks: the closed
head set needs only a decompose/reapply pair (`collection-utils.ts` is
most of the decompose half); matching `F<A>` stays first-order (pure
decomposition, no type-level lambdas); if every constructor in the
universe is element-covariant the kind implies out-variance (no
`variance.ts` surface — note this assumption breaks if the deferred
mutable `array<T>` of Appendix B, invariant in `T` per B13's
stored-field rule, ever joins the collection universe: an invariant
head would need its own entry in the rebind table); and solving is
rigid — all occurrences of `F`
must agree on the same head, a syntactic check beside S1–S3, not a new
join theory (do **not** define head-joins via
`list <: indexed_collection <: collection` — joining heads erases the
preservation promise that is the point).

**Cheaper shape than constructor variables**: two built-in type operators
on kind-`*` variables — `elem<T>` and `rebind<T, B>`:

```
Map: (T, (elem<T>) -> B) -> rebind<T, B> where T: collection, B
```

No kind system, no change to what a type variable is, and the same
solve-then-reduce fit as §5: S1–S3 complete first, then `elem`/`rebind`
reduce on ground bindings before the lattice is consulted. (Rust
GATs-lite / C++ allocator-rebind precedent.)

**Landmine (either shape)**: the closed universe is not uniform.
`rebind<range, string>` is meaningless; dimensioned lists should keep
dimensions under `Map` but not under a user `Filter`; dictionaries raise
"what is the element". Scala 2.8's `CanBuildFrom` is the cautionary tale —
the same per-head problem solved with implicit resolution became the
language's most notorious complexity sink (redesigned away in 2.13). The
builtin type handlers already encode the right per-head answers, so the
spec work is transcribing them into a per-head rebind table with a defined
fallback — real spec surface, and where this "small" feature would grow.

Scoping option: make `elem`/`rebind` usable in declarations only at
first — ships the `Map`-signature win while deferring type operators in
user-facing type syntax.

Neither general HKT nor rank-2 is committed. The trigger would be demand
for user-defined container/functor abstractions that the
blessed-concrete-monads posture (§1) cannot absorb — concretely, Epsil
users declaring their own collection-generic functions once the §4
conformance track lands. When it fires, §6.1 is the likely first step,
with three rulings needed in order (see §7).

## 7. Open rulings and questions

1. Sum sugar (§2.3): adopt a desugaring form? Variants scoped to the sum?
2. `match` over untagged unions (§2.2): type-test patterns +
   type-coverage exhaustiveness — wanted?
3. D11 amendment (§3): land with (or before) constructing/reading values
   of parameterized nominal types in compiled code.
4. JSON-null vs absence (§2.1): recommend the `jnull`-tagged hybrid in
   docs/examples, or accept the conflation?
5. Constrained HKT (§6.1), when the trigger fires — three rulings in
   order: (a) `elem`/`rebind` operators vs constructor variables (lean
   rebind — the smaller theory); (b) the per-head rebind/fallback table,
   seeded from what the builtin type handlers already do; (c) whether the
   operators are user-visible type syntax or declarations-only at first.
6. Protocol rulings introduced by the 2026-08-12 revision of Appendix A —
   **ratified 2026-08-12 and shipped the same day** (record: P1–P46 in
   `docs/TYPE-SYSTEM.md`); (h) is decided by the end of §4 (not built):
   (a) dispatch on the first `Self` argument, with `Self` bound
   statically from that argument (the join-across-arguments rule is
   withdrawn); (b) property assignment as rebinding sugar, non-variable
   LHS rejected in v1 — **superseded 2026-08-16 by B10**: assignment is
   a store into a mutable object, legal on nothing else, and any
   expression evaluating to an object is a valid target (Appendix A,
   "Properties"); (c) pending-conformance lifecycle — end-of-batch
   warning, not error; (d) overlap predicate = inhabited meet, with
   incomparable overlap rejected; (e) statement-replace on Epsil re-run
   vs host-API throw for protocol/implementation re-declaration; (f)
   amending nominal-types D16 to admit `person.(Protocol.name)`; (g)
   whether engine-global conformance needs a host-side trust control
   (registry freeze / built-in-target authorization); (h) the built-in
   `Iterable`/`Indexable` protocols (§4, ruled 2026-08-12: `collection`
   stays a pure type, no dual-role names) — confirm the two-protocol
   split and names, and the membership-granting conformance rule,
   when the requirement tables get their design doc. **Decided
   2026-11-06 (user): not built** — a conformance query answers from the
   type and cannot replace the "can the elements be walked now" check;
   the reasons and the example are at the end of §4.
7. Mutable objects (Appendix B): **ratified 2026-08-13** (revised and
   spec-reviewed the same day; decisions B1–B13 indexed in the
   appendix's decision record, B4 a recorded deferral). Unimplemented;
   plan: `docs/plans/2026-08-13-mutable-objects-implementation-plan.md`.
   B10 amends item 6(b) above; B2 amends `docs/EFFECTS-MODEL.md` (the
   `state` label).
8. Named arguments (Appendix C): **shipped 2026-08-12**, all
   decisions ratified (see the appendix's decision record); the
   deliberate v1 limits are tracked in `ROADMAP.md` ("Named-argument
   calls — v1 residuals"). Appendix B's constructors can now build on
   it.
9. Numeric-lattice flip (§8): **ratified 2026-08-27, shipped
   2026-08-28.** Bare numeric types are finite-only; `infinity` and
   `nan` are types; the five `finite_*` names have retired, surviving
   one release cycle as deprecated parse-only aliases. Rulings L1–L10
   in §8.4; L5 was amended in execution — `non_finite_number` did not
   retire (§8.4). Ratified as one package with `docs/ERROR-MODEL.md`
   §4 (Contract B) and §5 (the singleton refinements).
10. Type-handler retirement (§1 north star, §9 census): which of the
    ranked declaration-language features to design first, and the
    default inversion of the closure-assumption narrowing (§9,
    category i): delete the universal no-handler narrowing from
    `BoxedFunction`, make it an opt-in shared type handler for the
    heads whose kind-closure premise holds — so "no handler" means
    "declared result taken verbatim" and the 13 suppressor constants
    delete with no new flag.

## 8. Numeric lattice: finite-by-default, `infinity`, and `nan` — RATIFIED 2026-08-27, SHIPPED 2026-08-28

**Ratified 2026-08-27 with all recommendations accepted**, plus two
amendments and one clarification recorded in the decision document
(`docs/plans/2026-08-26-numeric-lattice-ratification-brief.md`): L4 renames
the ±∞-admitting predicates (`isReal` → `isExtendedReal`, family-wide, old
names removed during migration rather than silently re-pointed); `isFinite`
means finite MAGNITUDE (`∞ + i` answers `false`); L6 = option (a), to be
documented.

Shipped in two phases: the lattice itself (finite bare tiers, `infinity`,
`nan`), then the `finite_*` name retirement on 2026-08-28. One deviation
from the ratified design, recorded at L5 below: `non_finite_number` did
not retire in this release. The section below is the design as ratified;
statements about "today" describe the pre-flip engine unless marked
otherwise, and the behavior probes cited were run on 2026-08-25/26
against the pre-flip `main`. This section and `docs/ERROR-MODEL.md` §4
(Contract B, domain signatures) and §5 (singleton refinements) were one
ratification package: each strengthens the others, and §8.6 lists what
this section changes in that document.

### 8.1 The problem (the pre-flip lattice)

Before the flip, the numeric tower (`src/common/type/types.ts`) was two
parallel towers plus one atom. The main tower `integer ⊂ rational ⊂ real
⊂ complex ⊂ number` admitted the two signed infinities at every level
below `number`; a `finite_*` twin of each level (`finite_integer`, …,
`finite_number`) excluded them; and `non_finite_number` = {`+oo`,
`-oo`} was the atom both towers shared. The two remaining exceptional
points, `~oo` and `NaN`, were admitted only by the top type `number`
(ruled 2026-08-21, pinned in
`test/compute-engine/non-finite-typing.test.ts`).

Two costs, both measured at the time:

- **The most common contract had the long name.** Most operator
  signatures want finite semantics: `finite_*` appeared ~835 times in
  `src/` (455 in `library/` alone; `library/arithmetic.ts` had 111)
  and in 158 test files. The doubled tower existed only to give those
  sites a spelling.
- **The top has an unnameable residue.** Because `~oo` and `NaN`
  inhabit only `number`, any result that might be either collapses to
  `number` — `Divide` is declared `(number, number+) -> number` — and
  no signature can say "may be an infinity" or "is NaN". (ERROR-MODEL
  §5 proposes singleton names for the residue; this section goes
  further and reorganizes the tower around them.)

### 8.2 The proposal

Flip the default: **bare numeric type names mean finite**, and two new
types name the residue.

- `integer`, `rational`, `real`, `complex` (and `imaginary`, which is
  already finite-only) contain only finite values. `number` stays the
  top type.
- New type **`infinity`** ⊂ `number`: the numeric values of infinite
  magnitude. Its notable members are three singleton (value-literal)
  types: `+oo`, `-oo`, and `~oo`. Disjoint from `complex` (see L2 for
  the exact membership rule).
- New type **`nan`** ⊂ `number`: the single value `NaN`. Disjoint from
  everything else. This is ERROR-MODEL §5's `nan` singleton, unchanged.
- The top then decomposes exactly: `number = complex ⊔ infinity ⊔ nan`
  — a disjoint tree, with no partial overlap anywhere in the numeric
  lattice. Meets and disjointness stay simple containment-table
  lookups.
- The extended real line is spelled `real | infinity` when admitting
  `~oo` too is acceptable slop (the safe direction for a result type:
  it over-admits rather than under-claims), or exactly as
  `real | +oo | -oo` with the singletons.
- `finite_number`, `finite_complex`, `finite_real`, `finite_rational`
  and `finite_integer` are retired from the `PrimitiveType` union
  (migration: L7). `non_finite_number` was to retire with them (L5);
  in execution it was kept, as a subtype of `infinity` — see L5.

Value-level consequences: `oo.type` becomes the singleton `+oo`
(principal, and it carries its sign, which the sign channel can read
off the type), widening to `infinity`; likewise `-oo`. `~oo.type`
becomes `~oo`, widening to `infinity`. `oo.matches('real')` and
`oo.matches('integer')` become **false** — probed 2026-08-25: both are
`true` today, with `oo.type` printing `non_finite_number`. Bounded
range types are unaffected: they are closed-ended over finite bounds
and already exclude the infinities.

Arithmetic admission is deliberately unchanged: `Add`, `Multiply`,
`Divide` keep `number` parameters, because arithmetic is the
propagation medium for `NaN` and the infinities (`oo + 1`, absorption
through `NaN`). The flip tightens what results *promise*, not what
operators *admit*. The payoff is on the result side: an application's
inferred type can now be an honest `real | infinity | nan` instead of
a collapse to `number`, and the sign/bounds channels can discharge
arms per call site (a proven-nonzero denominator deletes
`infinity | nan` from a quotient's type). Today that sharpness lives
in the type handlers; under the §1 north star it should eventually be
declarable, and the flip is the prerequisite — it makes the target
types spellable in a declaration at all.

Why this matches user intuition rather than fighting it: in
mathematics ℝ excludes ∞ (the *extended* reals ℝ̄ add ±∞), and IEEE 754
itself (§3.2) partitions its datums into finite numbers, two
infinities, and NaNs — "Not a Number" is the standard's own name. The
intuition "a real-ish type includes ∞ and NaN" comes from the `double`
storage type, whose Compute Engine analog is `number`, not `real`: a
user who wants the `double` contract writes `number` and gets exactly
the IEEE datum set.

### 8.3 The rejected alternative: keep the wide tower, spell finite by negation

The variant considered first: keep `real` ⊇ {±∞}, add `infinity` and
`nan`, and express the finite contract as `real & !infinity`. Rejected
for three reasons, each verified against the current implementation:

1. **Partial overlap breaks the lattice's shape.** With `~oo` inside
   `infinity` but outside `real`, `infinity` and `real` would overlap
   without either containing the other — the first such primitive pair.
   `meet(real, infinity)` then needs the set {`+oo`, `-oo`} as an
   answer, which is exactly the `non_finite_number` atom, so the atom
   the change meant to delete survives as internal structure.
2. **Negation subtyping is deliberately conservative.** `A <: !B` is
   proven via `provablyDisjoint` (`src/common/type/subtype.ts`), which
   answers "may overlap" whenever it cannot prove disjointness, and
   partial overlaps are explicitly not refuted. Today that conservatism
   only costs precision on exotic user-written types; if
   `real & !infinity` became the everyday spelling of the most common
   numeric contract, failures-to-prove would become spurious signature
   rejections. The only sound implementation is to normalize the
   blessed pattern to internal finite atoms — at which point the
   finite tower survives in hiding and the public surface has merely
   changed spelling.
3. **The verbose spelling lands on the majority case** (the usage
   counts in §8.1).

Under the flip, none of this arises: the tree is disjoint, unions —
which the machinery already handles exactly — replace negation
entirely, and the common case has the short name.

### 8.4 Rulings needed (L1–L10)

- **L1 — adopt the flip** (§8.2). Saying no keeps the doubled tower
  and the unnameable residue; ERROR-MODEL §5's singletons can still
  land alone (they are compatible with either answer).
- **L2 — membership rule for `infinity`.** Mixed directed infinite
  values exist today (`∞ + i`: infinite real part, finite imaginary
  part — kept distinct from `~oo` by the 2026-08-21 round, currently
  typed `complex`). After the flip `complex` is finite, so they need a
  home. Options: (a) define `infinity` by infinite magnitude — the
  three singletons are its notable members, mixed directed values are
  anonymous further inhabitants (**recommended**; also fixes the
  under-count ERROR-MODEL §5 notes in the old decomposition — and the
  2026-08-26 audit found the concrete sites: the `NumericValue.type`
  getters return bare `complex` for a mixed infinite value at
  `src/compute-engine/numeric-value/machine-numeric-value.ts:72` and
  `big-numeric-value.ts:66`, which under this option return
  `infinity`); (b)
  canonicalize every mixed directed infinite value to `~oo`
  (Mathematica's choice — a value-level change, not just a type
  change); (c) leave them typing bare `number` — rejected, it
  recreates the unnameable residue this section exists to remove.
- **L3 — `~oo` belongs to `infinity`.** Recommended yes: the everyday
  result contract "may blow up" is `real | infinity`, and division —
  the most common source — produces `~oo`; if `~oo` sat outside, every
  such signature would need to remember `| ~oo`, and forgetting is a
  silent under-claim (the dangerous direction). With `~oo` inside, the
  slop direction is safe, and exactness is recoverable as
  `real | +oo | -oo`. This absorbs ERROR-MODEL §5's proposed
  `complex_infinity` singleton as the `~oo` member of `infinity`; one
  naming choice follows — the singleton spelling `~oo` (recommended,
  matches the value's rendering) or the name `complex_infinity`.
- **L4 — value predicates get an explicit companion ruling.** The
  boxed-value predicates (`isReal`, `isInteger`, `isFinite`, …) are
  consumed by folds and sign logic and must not flip silently with the
  type names (precedent: a retyping of `~oo` once silently disabled an
  `Add` guard — the guard-sweep discipline from the literal-types
  rollout applies). Proposal: predicates keep their current meanings
  (`oo.isReal` stays `true` — "on the extended real line"; `isFinite`
  keeps its three-valued contract), and `type.matches('real')` becomes
  the one-word finiteness test. Whatever is ruled, it is ruled
  explicitly and the guards are swept.
- **L5 — `non_finite_number` is retired, not renamed.** It guarantees
  "a *signed, real* infinity" — the guarantee the `1/±∞ = 0` folds and
  the sign-aware gates consume — while `infinity` admits the unsigned
  `~oo`. A blanket rename would silently weaken those guards.
  Migration is site by site: to `infinity` where the site means "any
  infinite value", to `+oo | -oo` where it consumes the signed
  guarantee.
  **Amended in execution (2026-08-28): the name was kept, not
  retired.** The signed guarantee has no one-word successor and the
  ~43 sites consume it individually, so the type survives this release
  with its meaning unchanged — exactly `{+oo, -oo}` — repositioned as
  a subtype of `infinity` and no longer below `real` or `complex`.
  The site-by-site migration L5 calls for is what a future retirement
  still needs.
  **RETIRED 2026-08-31 (ruled by Arno; L5 executed).** The name was
  judged misleading — `~oo` and `∞ + i` are non-finite numbers, yet
  neither was a member — so the site-by-site migration ran: the signed
  pair is spelled `+oo | -oo` (the union of the two value types, with a
  frozen `SIGNED_INFINITY_TYPE` constant in
  `src/common/type/primitive.ts`), `infinity` is the spelling where any
  infinite value is meant, and the old name is a one-cycle parse alias
  normalizing to `+oo | -oo` — the exact same set, never the wider
  `infinity` — and is never emitted. The kernel `NumericValue.type`
  gates claim `infinity` for a signed infinity, with the sign read off
  the value.
- **L6 — the overflow escape.** A bare `real` result is a finiteness
  promise, and machine evaluation can break it: two finite operands
  can overflow (`MAX_VALUE + MAX_VALUE` → `Infinity`), and a
  mathematically finite exact value can fail to numericize
  (`Sin(10000i)` overflows to `NaN` on `.N()` — ERROR-MODEL §4). The
  `NaN` half is already covered by ERROR-MODEL's `may-marker`
  partiality (non-representability on the numeric route). The
  ∞-overflow half needs a ruling: (a) document that the declared type
  describes the mathematical value and the float image may saturate to
  an infinity (**lean**: pragmatic, matches IEEE expectations); (b)
  mechanically widen numeric-route result types with `| infinity`
  (noisy, penalizes every result for a rare escape); (c) normalize
  float overflow to the marker like other non-representability (a
  value-level change: `MAX_VALUE + MAX_VALUE` would stop being
  `Infinity`).
- **L7 — deprecation path for the retired names. Shipped as
  recommended (2026-08-28).** The five `finite_*` spellings remain
  parse-accepted deprecated aliases for one release cycle, normalizing
  to the bare names (their meanings coincide after the flip —
  `finite_number` to `complex`), and are never emitted by
  serialization. The alternative hard cut breaks every stored type
  string at once. `non_finite_number` needs no alias: it was kept
  under its own name (L5).
- **L8 — ratify as one package with ERROR-MODEL §4/§5.** The flip
  changes §5's settled placement premise, and Contract B's carrier
  discipline is what makes the flip's short names pay off (see §8.6).
  Adopting the flip while keeping Contract A (admission-wide
  signatures) would flip `oo.matches('real')` with no compensating
  signature story.
- **L9 — admission tightening at wide-parameter, finite-result
  heads.** The library already wrote parameters wide and results
  finite — the pre-flip spelling `(integer) -> finite_integer` at ~30
  sites in `library/number-theory.ts`, plus `combinatorics.ts`. After
  the flip that same declaration reads `(integer) -> integer`, which
  tightens the
  *parameter* from "integer or ±∞" to finite-only, so a call like
  `GCD(oo, 2)` moves from handler-visible to signature-rejected at
  boxing. Options: (a) accept the tightening (**recommended** — an
  infinity is outside these operators' mathematical domain, and
  rejection at the signature is Contract B's carrier discipline
  working as intended); (b) widen those parameters to
  `integer | infinity` to preserve today's admission exactly. Either
  way the behavior change is deliberate, not incidental.
- **L10 — the span constructors: infinite endpoints are extent
  markers, not members.** An unbounded span involves three separate
  facts that the ∞-admitting spellings currently conflate: the
  element type (every member of `Range(1, oo)` is a finite integer —
  iteration never reaches ∞), the extent (the collection is
  unbounded — a property of the collection, not of any member), and
  the endpoint syntax (the `oo` marks unboundedness, it does not
  designate a last element). Probed 2026-08-26, the engine is halfway
  to this reading and inconsistent about the rest:
  `Contains(Range(1,oo), oo)` is already `False` (Range exempts an
  infinite endpoint from its inclusive-endpoint convention) and
  `Last(Range(1,oo))` is already `NaN` — but `Range(1,oo).type` is
  `indexed_collection<number>` (the endpoint leaks into and widens
  the element type; the finite `Range(1,10)` gets the narrow `range`
  primitive), and `Contains(Interval(0,oo), oo)` is **`True`** — the
  two constructors answer the same question oppositely. Ruling
  recommended: in BOTH constructors an infinite endpoint marks
  unbounded extent and is never a member (Interval's answer becomes
  `False` — a fix, since ∞ is not a real number and the set claims
  `set<real>`); elements type bare `integer`/`real`;
  `library/core.ts:1098-1123`'s finite-narrowing map becomes the
  identity and is deleted; and ∞ surfaces only through
  extent-reading operators — `Length(Range(1,oo))`, inert today, can
  then honestly evaluate to `+oo` with declared type
  `integer | +oo`.

### 8.5 Migration notes

**Executed 2026-08-28.** The notes below were written before the
migration and are kept as the record of what it planned for; the
`finite_*` occurrences in them name the pre-flip spellings the codemod
consumed.

- **This is the silent-break class for consumers.** The flip changes
  the *meaning* of bare names rather than deleting them: a value
  assigned to a narrowed declaration fails loudly, but a
  `.matches('real')` in downstream code changes its answer with no
  error anywhere. Downstream consumers are known to match primitive
  type names as literal strings, so the release note must name both
  the new primitives (`infinity`, `nan`) and every retirement, and the
  change is a major-version, coordinated release.
- **Measured 2026-08-26 (full audit of `src/`, tests excluded): 902
  name-occurrences on 835 lines across 72 files, and "large but
  shallow" holds.** About 85% is mechanical or wholesale: 364
  occurrences are comments and doc strings; 189 are the lattice
  machinery in `src/common/type/` (rewritten as a unit — the
  `PRIMITIVE_SUBTYPES` table, the finite/covering-union maps, the
  widening ladders — much of which simply deletes, since it exists
  only to service the doubled tower); and 216 are signature or
  handler-result strings where `finite_X → X` is a pure rename
  (a non-finite operand never matched `finite_X` and will not match
  the bare name either). The judgment residue is exactly the
  predicted classes: the 43 `non_finite_number` code sites (each was
  classified individually; none admits a uniform successor —
  confirming L5), roughly a dozen semantic gates, and **fourteen
  classes of silent-flip sites** — code relying today on ±∞
  inhabiting bare `real`/`integer` — among them the assignment
  promotion that gives `x := oo` its declared type
  (`boxed-expression/boxed-value-definition.ts:913`), the
  `Sinh`/`Cosh` realness gate and `extremumType`'s bare-tier rungs
  (`library/type-handlers.ts`), `Sinc`/Fresnel's finite-limit gate
  (`library/trigonometry.ts:124`), and the tensor dtype dispatch
  (`tensor/tensor-fields.ts:566`).
- **Codemod scope.** Safe to automate: `finite_X → X` inside quoted
  type strings in `signature:` values, handler `return` statements,
  `parseType`/range-constructor arguments, and
  `.matches(…)`/`isSubtype(…)` calls — with the one non-obvious
  mapping `finite_number → complex` (after the flip, "any finite
  number" *is* the new finite `complex`, since
  `number = complex ⊔ infinity ⊔ nan`) — plus collapsing dual-listed
  `'X' || 'finite_X'` string-equality pairs. Excluded from the
  codemod, by construction: everything in `src/common/type/`
  (hand-rewrite), every `non_finite_number` occurrence (site by
  site, L5), the fourteen silent-flip classes above, and comments
  (rewritten for meaning, not spelling).
- **Lockstep clusters — split one and guards go silently dead.**
  `library/type-handlers.ts` and `library/type-handlers-types.ts`
  are deliberate twins (expression-shape and types-shape forms of
  the same handlers) and migrate as one change. The three
  `NumericValue.type` getters (`numeric-value/exact-…`,
  `machine-…`, `big-numeric-value.ts`) and the eleven
  string-equality gates that compare against them (`cost-function.ts`,
  `boxed-expression/boxed-number.ts`, `order.ts`,
  `arithmetic-mul-div.ts`, `numerics.ts`) are one commit: a gate
  comparing against a string the getter no longer returns fails
  silently, never loudly.
- The pins in `test/compute-engine/non-finite-typing.test.ts` assert
  the 2026-08-21 placement and flip with it; they should be rewritten
  against this section, not deleted.
- The executable conformance suite ERROR-MODEL §7 calls for should
  land with (or before) the flip, so "conforms" is checkable across
  the change.

### 8.6 Amendments this makes to ERROR-MODEL.md

- §5's settled placement premise changes: `±oo` no longer inhabit
  `real`/`complex`, and "`NaN` and `~oo` admitted only by `number`"
  becomes "only by `number` and by their own types (`nan`,
  `infinity`)". The singletons §5 proposes are kept; the
  `complex_infinity` singleton becomes the `~oo` member of `infinity`
  (L3).
- §6's erasure direction "a `finite_*` argument type proves no `NaN`
  enters through that slot" reads, after the flip, "any parameter type
  below `number` that excludes `nan`" — which is now every bare
  numeric carrier.
- Contract B's carrier discipline (§4) gains the short names: the
  precise carriers it prefers are now spelled `real`, `integer`, … —
  and "bare `number` in a signature is a smell" stands, with `number`
  now exactly the IEEE datum set.

## 9. Retiring the type handlers: the demand census (2026-08-26)

A census of the per-operator type-handler population, run 2026-08-26
to size the §1 north star: for each kind of computation the handlers
perform, what declaration-language feature would express it, and how
many handlers each feature retires. File:line citations are from that
day's `main`.

### 9.1 Inventory and structure

~194 handler sites covering ~216 operator definitions (a trig factory
at `library/trigonometry.ts:1110-1177` instantiates 24 operators from
2 sites). 84 sites are already in the pure descriptor shape
(`typeHandlerKind: 'types'`). Parallel channels: 47 `sgn:` handler
sites (~70 operators), 25 `elttype:` and 21 `eltsgn:` sites (mostly
the number-set constants in `library/sets.ts`). There is no per-head
bounds channel; bounds travel in the operand-facts record
(`facts.bounds`), fed by `ce.assume` and consumed inside handlers.

The population is head-heavy: ~15 shared functions cover roughly half
the operators (`numericTypeHandler` ~55 heads counting inline copies;
`elementaryFunctionType` 27; `boundedInverseTrigType` and its
`RealDomain` tables 13+; the Gamma, rounding, and extremum families
4-5 each). A declaration feature that expresses one shared function
retires a whole family. The `RealDomain` table
(`library/type-handlers.ts:260-274`) is the clearest case: real
intervals with open/closed ends, pole points, and pole types — an
overload set with refined parameters, already written as declarative
data, just in TypeScript instead of the type language. The long tail
is collections, not numerics: the 32 handlers in
`library/collections.ts` share little code, each encoding a bespoke
shape rule.

### 9.2 Ranked: feature → handlers retired

1. **The §8 lattice flip.** ~55 handlers whose entire job is the
   non-finite typing convention — before the flip, claiming a
   finite-twin type at a generic point and widening to `number` when
   NaN or `~oo` is possible — become plain declared signatures, now
   that `(real) -> real` finally says it. It is also the precondition
   for every row below. Two-thirds of handler text is this convention
   restated, not computation.
2. **Guarded overload clauses over refinement parameters** — arms
   like `(real<0..> & !0) -> real<0..> & !0` with first-match-or-join
   semantics. Retires ~40 sign-cased handlers (the
   `elementaryFunctionType` family, Gamma family, factorials,
   `Power`/`Root`/`Sqrt`) plus ~15 literal-pole handlers (`Zeta` at
   1, `PolyLog`, `EllipticPi`). The ranged spellings and overload
   sets both exist today; what is missing is arm selection by operand
   refinement.
3. **Dependent element/shape types** — echo of an argument's type,
   element-type application, shape/axis algebra over literal
   dimensions, a type-level broadcast lift. Retires the most code
   lines: ~70-80 collection/tensor handlers. The where-clause
   generics already carry the clean half (`FlatMap`'s declared
   signature at `library/collections.ts:5447` is literally
   `(collection<T>, (T) -> U) -> list<U>`); the handlers exist for
   the dirty half (string atomicity, indexedness preservation,
   broadcast hedges). The length half has a design note: a `where`
   variable in a collection's length slot, solved by equality from a
   literal length or a literal integer argument
   (`docs/plans/2026-09-29-dimension-variables-design.md`, issue #364).
4. **Value-indexed signatures with type-level bound arithmetic** —
   `(real<a..b>) -> real<-b..-a>`. ~15 handlers today (`Abs`,
   `Negate`, even powers, `Heaviside`/`Sign`, extremum joins) plus
   the explicitly deferred `Add`/`Multiply` interval propagation
   (`boxed-expression/arithmetic-add.ts:560-564` names the
   deferral). `negateNumericType` (`src/common/type/utils.ts:140`)
   is this feature hand-implemented on the existing `Type`
   representation — proof it fits.
5. **The assumption context as a proof oracle for declared
   refinements.** Strengthens ~40 handlers rather than retiring any
   alone; half-delivered already, since `ce.assume(x > 0)` writes
   `real<0..> & !0` into the symbol's type.
6. **Already expressible, blocked by a misplaced framework default**:
   ~25 sites (12%) are constants or verbatim echoes — but the 13
   constant handlers exist to *suppress* a narrower no-handler
   fallback (`library/statistics.ts:457-461` says so). The fallback
   is the closure-assumption narrowing
   (`boxed-expression/boxed-function.ts:5031-5071`): with no handler
   and a declared result of exactly `number` or the any-finite-number
   type (`finite_number` before the flip, `complex` after it), the
   engine narrows the result to the join of the argument types, on
   the premise that the operator maps argument kinds to themselves.
   The premise fails for aggregates twice over — `Mean(1, 2)` is
   `3/2` (kind-changing on integer inputs), and the
   `NaN`-on-absent-data outcome is visible in no operand's type —
   which is why the constants exist. **Recommended fix (proposed
   2026-08-26): invert the default.** The narrowing is an anonymous,
   engine-wide type handler with a growing exception list (a
   provably-finite-operands gate, a user-function exemption, and the
   would-be verbatim flag) — the classic signature of a wrong
   default. Delete it from the `BoxedFunction` default path and make
   it a *named shared type handler* that the heads whose closure
   premise actually holds opt into, exactly like
   `numericTypeHandler`'s family. Then "no handler" means "declared
   result taken verbatim" with no new flag, the 13 suppressor
   constants simply delete, and the string-fragile dual-listed
   declared-result trigger (a §8 flip touchpoint: it spelled the pair
   `'number' || 'finite_number'` before the flip) disappears. Probed
   2026-08-26: opaque user-declared functions
   (`ce.declare('f', '(number) -> number')`, no body) are NOT
   narrowed today, so the inversion is a library-internal migration
   with no public-API exposure; its cost is the inventory of heads
   currently served by the fallback. The verbatim flag remains the
   smaller fallback option if that inventory turns out unexpectedly
   large. The broadcast lift (the honest list-typing block that
   follows the narrowing) is a different mechanism, describes the
   value's actual shape, and stays active in either design.

Coverage arithmetic: the two cheapest steps — the §8 flip plus the
verbatim flag — retire roughly 40% of handler sites; the remaining
60% needs features 2-4, in roughly the order listed.

### 9.3 Parity blockers

Things handlers consume that no Epsil declaration can access today —
each is a violation of the §1 parity clause and must either become
declarable or be deliberately kept engine-side:

- **The `sgn` channel itself**: users cannot declare a `sgn` handler,
  so a built-in's type handler can prove signs over user expressions
  that a user operator never could (47 sites).
- **`facts.bounds` strictness**: strict endpoints away from zero
  exist only in this engine-private record — the type algebra spells
  `& !k` but assumption refinement emits it only at zero
  (`library/types-definitions.ts:442-456`).
- **`facts.closed`** (is the operand a closed constant expression,
  e.g. π/2) — gates pole widening; no type-language counterpart.
- **Literal-vs-symbol discrimination, held values behind wider
  declarations, and parity (even/odd)** — `x.isEven` reaches
  assumptions and held values; `Power`'s even-exponent range claims
  depend on it.
- **Engine registries and callback probing**: the protocol registry,
  `ce._typeResolver`, and `Map`'s scratch-scope probing of a
  callback body (`library/collections.ts:4142-4154`).

The descriptor migration's `OperandFacts` record (`type`, `finite`,
`sgn`, `bounds`, `closed`, collection facts, structural view) is the
de facto specification of what the declaration language must
eventually be able to mention — the migration is therefore a
prerequisite for the retirement, not a competing effort.

### 9.4 Shipped: the broadcast-exemption inversion (2026-08-26)

The generic broadcast machinery in `boxed-expression/boxed-function.ts`
carried seven hardcoded operator-name tests — the same disease as the
closure-assumption narrowing (§9.2 item 6), one level up. All seven are
now inverted into a declared definition flag,
`broadcastExemptions: ReadonlyArray<BroadcastExemption>`, with seven
labels (`tensors`, `tuples`, `collection-result`, `evaluated-operands`,
`whole-collection-compare`, `single-collection-join`,
`surplus-operands`), declared on `Add`, `Multiply`, `Negate`,
`Subtract`, `Divide`, `Equal`, `NotEqual`, `String`, and the
`Numerator` family (`surplus-operands`: a call with more operands than
the signature admits is refused whole, never broadcast). The engine keeps only the shape tests
(`skipBroadcastForVectorOps` and the `type()` wrapper); the
per-operator facts live in the definitions. The two ~110-line duplicate
lambda broadcast-typing routes in `type()` were also merged into one
`lambdaBroadcastType` helper. Because the flag is a public contract,
the compiler's broadcast lowering now fails closed for any definition
that declares exemptions its carve-outs do not reproduce (a
user-defined operator with exemptions falls back to the interpreted
path instead of silently diverging). Verified behavior-preserving by
the full suite (619 suites, 4238 snapshots, zero churn). This is the
near-term step toward the §1 north star for the broadcast wrapper; the
wrapper itself retires only when dependent element/shape types (§9.2
item 3) land.

## Appendix A: Protocol Syntax

> Revised 2026-08-12 after a dual-reviewer spec review. Decisions the
> revision introduces are marked **(ruling)** where they appear and are
> collected in §7 item 6 for ratification; everything else is the original
> intent, tightened.

A protocol is a set of functions and properties that a type must implement
in order to be said to **conform** to the protocol.

```epsil
protocol Comparable {
  function compare(self: Self, other: Self) -> "<" | "=" | ">"
}
```

### Grammar

```
protocol_decl    ::= "protocol" IDENT ("extends" IDENT ("," IDENT)*)?
                     "{" protocol_member* "}"     // `extends` is a soft
                                                  // keyword, see “Protocol
                                                  // extension”
protocol_member  ::= "function" IDENT "(" param_list ")" "->" type
                   | ("readonly" | "readwrite") IDENT ":" type

conformance_decl ::= "type" conf_target "is" protocol_names where_clause?
                     impl_block?                       // the clause BINDS the
                                                       // head's variables
conf_target      ::= <named ground type>               // see “Conformance targets”
                   | IDENT "<" IDENT ("," IDENT)* ">"  // conditional head, see
                                                       // “Conditional Conformance”
                                                       // (a bound belongs in the
                                                       // clause, never the head)
protocol_names   ::= IDENT ("&" IDENT)*                // protocol NAMES — not a
                                                       // type intersection

impl_block       ::= "{" impl_member* "}"
impl_member      ::= "function" IDENT "(" param_list ")" ("->" type)? block
                   | ("get" | "set") IDENT "(" param_list ")" ("->" type)? block

combined_decl    ::= "type" IDENT "=" type "is" protocol_names impl_block?
```

- Implementation members always carry the `function` (or `get`/`set`)
  keyword.
- The members of a protocol start with one of three keywords: `function`,
  `readonly`, or `readwrite`. A bare `value: string` member emits
  `protocol-member-keyword-missing` ("Did you mean `readonly value` or
  `readwrite value`?").
- Protocol members declare signatures only — no bodies.

Multiple protocols can include functions with the same name, with the same
or different signatures:

```epsil
protocol Comparable {
  function compare(self: Self, other: Self) -> "<" | "=" | ">"
}
protocol Comparator {
  function compare(self: Self, other: Self) -> -1 | 0 | 1
  // ok: does not conflict with Comparable's compare — see “Dispatching”
}
```

### `Self`

The type `Self` used in protocol member signatures refers to the type for
which the specific implementation of the protocol is defined. The first
argument of every protocol function must be of type `Self`; if its type is
omitted, `Self` is inferred. A first argument explicitly typed as anything
other than `Self` emits `protocol-self-required`:

```epsil
protocol Comparable {
  function compare(self, other: Self) -> "<" | "=" | ">"
  // Same as `function compare(self: Self, other: Self) -> "<" | "=" | ">"`
}

protocol Comparable {
  function compare(self: list, other: Self) -> "<" | "=" | ">"
  // -> protocol-self-required: the first argument of a protocol function
  //    must be of type Self
}
```

### Properties

A protocol can also define readwrite or readonly properties, prefixed with
`readwrite` or `readonly` accordingly.

Properties are mapped to getter and setter functions, which the conforming
type must provide. Providing them can be implicit: when the conforming type is
an `object{…}` type with a stored field of the property's name, that field
satisfies the requirement and the engine synthesizes the accessors — see
Appendix B, "Objects and protocols", for the exact-type rule this depends on
and for `object-property-conflict`, which refuses a field and an explicit
accessor for one name. An appropriate mangling scheme is used — for example
`__get__hash` for the `hash` property getter — but it is an implementation
detail, not part of the public surface:

```epsil
protocol Hashable {
  readonly hash: string
  // Conceptually the getter requirement:
  // function __get__hash(self: Self) -> string
}

protocol Nameable {
  readwrite name: string
}

protocol Computeable {
  value: string
  // -> protocol-member-keyword-missing: "Did you mean `readonly value` or
  //    `readwrite value`?"
}
```

Note that a property can have a `function` type, but there are important
differences between a `function` member and a property member with a
`function` type: a function member participates in dispatch, in the
unqualified global name, and in `Protocol.name` qualification; a
function-typed property is just a getter that returns a function value —
`x.compare` evaluates to a function which you then call yourself, the
returned function receives no implicit `Self`, and different instances of
the same type may return different functions (which is precisely the
legitimate use case: per-instance behavior, e.g. a sort order carried by a
collection instance).

A protocol cannot define static functions, constructors or static
properties.

### Semantic Protocols / Markers

A protocol declaration doesn't have to include any requirements. You can
use a protocol to describe semantic requirements — that is, requirements
about how values of those types behave and about operations that they
support:

```epsil
protocol Copyable {}
```

A semantic protocol's conformance is complete at declaration — the
implementation-completeness check below does not apply to it.

### Scope and lifecycle

Protocols are not scoped: they are global for the Compute Engine instance,
like types (global-type-registry design). When reading an Epsil file, the
protocol declarations can be hoisted (or processed in a first pass).
Protocols declared inside a local scope emit `protocol-scope-invalid`.

**Statement re-run replaces (ruling; scoped 2026-08-14).** Re-executing a
`protocol` declaration or an implementation block via an Epsil statement
replaces the previous one, matching the convention for `type` statements
(nominal-types D5/D13: notebook hosts re-execute whole scopes). Replacing
a protocol whose requirement set changed revalidates every registered
implementation of it; implementations left incomplete emit
`protocol-implementation-missing`. On the host API, re-declaration throws
— the same host/Epsil asymmetry already recorded for types under "Known
residuals". **Replacement is the ACROSS-unit flow only** (amended by
`docs/TYPE-SYSTEM.md`): a second `protocol`
or `type` declaration of the same name WITHIN one Epsil program is a
diagnostic error (`protocol-redefinition` / `type-redefinition`, on both
the static and evaluation tiers) — the batch boundary selects the
regime, generalizing P47's same-batch rule for implementation blocks.

**Registry changes are state events (ruling).** Declaring or replacing a
protocol, conformance, or implementation registers a state event on the
engine's invalidation machinery, so cached static-dispatch resolutions (see
"Dispatching") are invalidated rather than left stale.

### Conformance

The `is` keyword is used to declare the conformance of a type, optionally
forward — ahead of its implementation. For example, for a built-in type:

```epsil
type string is Hashable
```

Conformance can be added, but never removed (monotonicity). Statement
re-run *replacement* of an implementation is allowed; *removal* is not.

Conformance to multiple protocols can be declared using `&` — a list of
protocol names, an *AND*. (This `&` joins protocol names; it is not the
type-intersection operator — protocol names are not types.)

```epsil
type string is Hashable & Comparable
```

Note this is equivalent to:

```epsil
type string is Hashable
type string is Comparable
```

When multiple protocols are declared at once, an implementation block
cannot be attached — provide a separate implementation per protocol:

```epsil
type string is Hashable & Comparable {
  // -> protocol-implementation-split: provide a separate implementation
  //    block for each protocol
  function hash(...) ...
}
```

Re-declaring a conformance is legal and a no-op, although a warning
diagnostic may be emitted when encountered.

#### Conformance targets

The conforming type must be **named and ground** — one of (ruling,
replacing the undefined term "primitive type" of the earlier draft):

- a built-in type name, or a ground application of one: `string`, `number`,
  `list<integer>`, `dictionary<string>`;
- a nominal type, or a ground application of a parameterized nominal:
  `Point`, `tree<integer>`.

Rejected, with `protocol-conformance-target-invalid`:

- unions, intersections, negations:
  `type (integer | string) is Comparable`;
- anonymous structural types (tuple or record literals, function
  signatures) — declare a nominal wrapper instead;
- a bare type variable (`type T is Comparable`) — except as the head
  pattern of a conditional conformance (below);
- `type alias` names — aliases are structural and transparent. The
  diagnostic steers: "Use a nominal type (`type Pt`) to conform to protocol
  `Comparable`. Structural types (`type alias`) cannot conform to
  protocols." One exception (decided 2026-09-22): the name of a SUM type
  (`type shape = circle | square`) is accepted, and `type shape is Area { … }`
  desugars to one conformance edge per variant with `Self` bound to the
  variant; a variant the sum gains in a later program receives the block
  too, and a variant that already conforms on its own is reported as the
  duplicate it is (`src/epsil/docs/protocols.md`, "Conforming a sum type").

To declare a conformance, the type has to be known:

```epsil
type FooBar is Comparable
// -> protocol-target-unknown: the type `FooBar` is unknown
```

Conformance can also be declared for a user-defined **nominal** type at the
same time as the definition of the type:

```epsil
type Point = tuple<number, number> is Comparable

// or:

type Point = tuple<number, number>
type Point is Comparable
```

#### Lattice inheritance and overlap

For types in the type lattice, like `number`, if a type is
protocol-conforming its subtypes are as well: `integer` is `Comparable`
too, witnessed by the `number` implementation. An inherited implementation
satisfies the completeness requirement — a subtype needs no implementation
of its own.

A subtype may nevertheless declare its own, **more specific**
implementation (see the `number`/`integer` example under "Dispatching") —
that is not a duplicate, because the two targets are comparable (one is a
subtype of the other).

**Overlap rule (ruling).** Two conformance targets *overlap* when their
meet in the lattice is not `never`. Because the lattice is not a chain, a
new conformance whose target overlaps an existing conforming type for the
same protocol *without being comparable to it* (neither is a subtype of the
other) emits `protocol-conformance-overlap` — dispatch for values in the
intersection would be ambiguous. Bounded refinements are the realistic
case:

```epsil
type integer<1..10> is Comparable { ... }
type integer<5..20> is Comparable { ... }
// -> protocol-conformance-overlap: `integer<5..20>` overlaps
//    `integer<1..10>` (meet `integer<5..10>`) and neither contains the
//    other. Conform the common supertype (`integer`) or disjoint
//    refinements instead.
```

(Implementation note: the predicate is the lattice meet — not `couldMatch`,
which "Known residuals" records as conservative on different-argument
applications.)

#### Completeness — pending conformance

A forward-declared conformance without an implementation is **pending**.
Pending state persists across `ce.parse()` batches, so the notebook pattern
— declare in one cell, implement in the next — works (ruling; the earlier
draft made this an end-of-batch hard error, which would have broken the
incremental-session posture of §1):

- at the end of each `ce.parse()` batch, each still-pending conformance
  emits a `protocol-implementation-pending` **warning**;
- dispatching a protocol member through a pending conformance produces the
  ordinary runtime error value (`protocol-implementation-missing`);
- a later batch may fulfil the pending conformance with an implementation
  block, clearing the warning.

### Protocol extension

> Added 2026-10-31 (CE-713, GitHub issue #491). Design and decision record:
> `docs/plans/2026-10-31-protocol-refinement.md`, rules R1–R10.

A protocol may **extend** other protocols, its *parents*. It has every
requirement of its parents plus its own, and a type that conforms to it
conforms to each of its ancestors. The parents follow the soft keyword
`extends`, separated by commas (`&` stays the separator of a conformance's
protocol names). `extends` is recognized only in this position, like `is`
and `where`, so a symbol named `extends` stays legal everywhere else.

```epsil
protocol PartialOrder {
  function compare(self: Self, other: Self) -> integer
}
protocol LinearOrder extends PartialOrder {}          // a marker may extend
protocol FloorOrder extends PartialOrder {
  function floor(self: Self) -> integer
}
protocol FloorRing extends LinearOrder, FloorOrder {}
```

MathJSON: `["DeclareProtocol", name, members, ["List", parent, …]]`. The
members operand is required when the parent list is present
(`["Dictionary"]` for no members), so the position of the parents is
fixed; the two-operand form keeps its meaning, and an empty parent list is
the same as none. Host API: `ce.declareProtocol(name, members, { extends:
["PartialOrder"] })`.

The *closure* of a protocol is its ancestors plus itself, in a depth-first
post-order over the parent lists in their written order, each protocol at
its first occurrence; the protocol itself comes last. The closure of
`FloorRing` above is `PartialOrder, LinearOrder, FloorOrder, FloorRing`.
Diagnostics list the protocols of a closure in that order.

**The mechanism.** A conformance to `Q` registers one ordinary conformance
edge on every protocol of the closure of `Q` that the target does not
already conform to. `conformsTo`, dispatch, the `where T is P` constraint,
the compiled dispatch planner and inheritance by subtype read these edges
as they read any other, so `conformsTo` stays a flat lookup.

**Parents first, no cycle.** A parent must be a declared protocol; a
forward reference is refused, as for the protocol names of a conformance.

```epsil
protocol A extends Nope {}
// -> protocol-unknown: the protocol `Nope` is unknown; declare a parent
//    before the protocol that extends it
protocol B extends integer {}
// -> protocol-unknown: `integer` is a type, not a protocol
protocol C extends PartialOrder, PartialOrder {}
// -> invalid-protocol-declaration: `PartialOrder` is listed twice in the
//    parents of `C`
```

A fresh declaration cannot form a cycle; a replacement can, and is refused:

```epsil
protocol PartialOrder extends FloorOrder { … }
// -> protocol-extends-cycle: `PartialOrder` cannot extend `FloorOrder`,
//    which already extends `PartialOrder`
```

A parent that another parent already extends is allowed: the closure is a
set, so a diamond is harmless.

**One declaring protocol per member name in a closure.** A protocol may not
declare a member that one of its ancestors declares, and two parents whose
closures declare the same member name cannot be extended together. Reason:
the bare dispatcher of a member name serves every protocol that declares
it, so a conformer of the closure would reach the member through two edges,
and every call would be `protocol-call-ambiguous`. Two unrelated protocols
may still share a member name (see "Dispatching").

```epsil
protocol LinearOrder extends PartialOrder {
  function compare(self: Self, other: Self) -> integer
}
// -> protocol-member-inherited: `compare` is already a member of
//    `PartialOrder`, which `LinearOrder` extends
protocol Bad extends Comparator, FloorOrder {}   // both reach `compare`
// -> protocol-extends-member-conflict: `compare` is declared by both
//    `Comparator` and `PartialOrder`, and `Bad` extends both; …
```

A REPLACEMENT of a protocol that gives a DESCENDANT such a conflict (it adds
a member that the descendant declares, or a parent whose closure declares
what another parent of the descendant declares) is not refused at the
statement. The conflict is recorded, and the end of EVERY later batch
reports `protocol-extends-member-conflict`, naming the descendant, until a
replacement resolves it. So an edited program that moves a member from `Q`
into its parent `P` converges in one run when it declares `P` first, then
`Q` without the member. While the conflict is recorded, a conformance
statement to the descendant is refused with
`protocol-extends-member-conflict`, with or without an implementation
block.

**One block implements the closure.** `type T is Q { block }`, with closure
`P1, …, Pn, Q`, splits the block by the protocol that declares each member
(well defined, because of the rule above) and means the same as one
statement per protocol of the closure, with these differences: the
statement is all or nothing (each protocol is checked before any edge is
registered); an ancestor that `T` already conforms to (directly, through a
supertype, or through a conditional conformance whose clause `T`
satisfies) and whose part is empty gets no new edge; an ancestor that `T`
does not conform to and whose part is empty gets a BLOCK-LESS edge, which
the usual rules settle (a marker, a stored field that satisfies a
property, a supertype's implementation later). A member that no protocol
of the closure declares is `protocol-member-unknown`, with a suggestion
over the whole closure. A block-less `type T is A & B` registers the union
of the two closures; `type T is A & B { block }` stays
`protocol-implementation-split`.

```epsil
type Money is FloorOrder {
  function floor(self: Money) -> integer { self.cents }
}
// -> protocol-implementation-missing: the `PartialOrder` protocol, which
//    `FloorOrder` extends, expects a definition of `compare`
//    (nothing is registered)
type Money is FloorOrder {
  function compar(self: Money, other: Money) -> integer { 0 }
  …
}
// -> protocol-member-unknown: `compar` is not a member of the `FloorOrder`
//    protocol or of the protocols it extends. Did you mean `compare`?
```

Without a block (`type Money is FloorOrder`), each protocol of the closure
that is still pending gets its own `protocol-implementation-pending`
warning at the end of the batch. An ancestor that already has a PENDING
edge (declared ahead of its implementation) stays pending: the statement
does not take it over.

**Duplicates and replacement.** A member whose declaring ancestor already
has an implementation for the same target follows the rule of that
ancestor's own block: a second block in the same batch is
`protocol-implementation-duplicate`, a later batch replaces, and the host
API (`ce.declareProtocolImplementation`) throws. Code that declared every
ancestor by hand, parents first, keeps working: each call finds its
ancestors already conformed to and registers only its own edge. A later
batch that runs the same statement with an edited block replaces every
implementation that statement installed, so a member the edited block
drops is `protocol-implementation-missing`; an unchanged statement runs
again without a diagnostic.

**Conditional conformance.** `type list<T> is Q where T is Q { … }`
expands in the same way, and each derived edge carries the same clause.
The one-conditional-conformance-per-head rule applies to each derived edge.
An ancestor that already has a conditional conformance on the same head is
covered when its clause is IMPLIED by the new one: the heads are identical
up to a renaming of their variables, each pair of variables has the same
bound, and each protocol of the existing clause is in the closure of the
new clause's protocols. The part of the block for a covered ancestor must
be empty:

```epsil
type list<T> is PartialOrder where T is PartialOrder { … }
type list<T> is FloorOrder where T is FloorOrder {
  function compare(self: list<T>, other: list<T>) -> integer { 0 }
  …
}
// -> protocol-conformance-overlap: `list<T> where T is PartialOrder` already
//    conforms to `PartialOrder`; its implementation of `compare` cannot be
//    replaced from a conformance to `FloorOrder` under the narrower clause
//    `T is FloorOrder`
```

In the other order, the narrower conformance first, a later and wider
conformance to the ancestor (`type list<T> is PartialOrder where T is
PartialOrder { … }`) REPLACES the narrower edge only when the expansion
derived that edge and the edge has no implementation of its own, whether or
not the narrower statement had a block: the edge takes the wider clause and
the new block. When the narrower statement implemented the
ancestor's members itself, the wider one is refused:

```epsil
// -> protocol-conformance-overlap: `list<T> where T is FloorOrder` already
//    conforms to `PartialOrder` with an implementation given in a
//    conformance to `FloorOrder`; the wider conformance `list<T> where T is
//    PartialOrder` must be declared before the conformance to `FloorOrder`
//    (in a new engine if the program already ran)
```

A narrower conditional conformance written BY HAND
(`type list<T> is PartialOrder where T is FloorOrder`, not derived from a
conformance to `FloorOrder`) is not replaced: the wider one is refused by
the one-per-head rule, as before.

**Sum types.** `type shape is Q { … }` for a sum type expands per variant;
a variant the sum gains later receives the block through the closure as it
stands then.

**A replacement can add parents, never remove one.** Running a `protocol`
statement again replaces its members and its parent list. Every conformer
of the protocol gets a block-less edge on each ancestor the replacement
adds (unless it already conforms to it), with the pending reason "`T`
conforms to `Q`, which now extends `P`" until the edge is settled. A derived
edge that the overlap or one-per-head rule refuses refuses the whole
replacement, and the registry is unchanged; an object-only ancestor leaves
a value-type conformer pending, not refused. A replacement whose closure
lacks a protocol of the previous closure is refused, the same monotonicity
as conformance (added, never removed); it also keeps the clause
implication above true for later declarations:

```epsil
protocol FloorOrder { function floor(self: Self) -> integer }
// -> protocol-extends-removal: `FloorOrder` extended `PartialOrder`; an
//    extension cannot be removed. Start a new engine to drop it
```

**Qualified names name the declaring protocol.** `P.m` names only a member
that `P` declares itself. Reason: `P.m` dispatches inside `P` only, through
its edges, and an inherited member would need the edges of the ancestor
restricted to the conformers of `P`. The hint is reported when the
qualified call, dot form or property is evaluated:

```epsil
FloorOrder.compare(a, b)            // also `a.(FloorOrder.compare)(b)`
// -> protocol-member-unknown: `compare` is a member of `PartialOrder`,
//    which `FloorOrder` extends; write `PartialOrder.compare`
```

### Protocol Implementation

A protocol implementation defines the implementation of the functions and
properties of a protocol for a given type. A protocol implementation
statement is also a conformance declaration.

The name of a function and its first argument are used to dispatch a call
to the correct implementation (see "Dispatching"). Implementations are
provided in a braced block after the conformance declaration; if a type
conforms to multiple protocols, it has multiple implementation blocks:

```epsil
type string is Comparable {
  // Provide an implementation of the `compare` function for `string`
  function compare(self: string, other: string) -> "<" | "=" | ">" {
    if (self < other) { "<" }
    else if (self > other) { ">" }
    else { "=" }
  }
}
```

In an implementation, the type of an argument can be written either as
`Self` or as the conforming type's own name (`string` here): in this
context they are synonyms.

If at the end of a protocol implementation block the protocol is only
partially implemented, or the block includes members that are not part of
the protocol, diagnostics are emitted:

```epsil
type boolean is Comparable {
  function cmpare(self, other: Self) -> "<" | "=" | ">" { ... }
  // -> protocol-member-unknown: `cmpare` is not a member of the
  //    `Comparable` protocol. Did you mean `compare`?
  // -> protocol-implementation-missing: the `Comparable` protocol expects
  //    a definition of `compare`
}
```

If a conformance implementation is provided more than once **within one
compilation unit** (a single `.epsil` file / one `ce.parse()` batch), the
second is a diagnostic error. Across batches — the notebook pattern of
re-executing a cell — the re-run **replaces** (see "Scope and lifecycle").
The two cases are distinguished by the batch: same batch = duplicate,
later batch = re-run.

```epsil
type boolean is Comparable {
  function compare(self: Self, other: Self) -> "<" | "=" | ">" { ... }
}

type boolean is Comparable
// -> ok, no-op re-declaration

type boolean is Comparable {
  // -> protocol-implementation-duplicate: the type `boolean` already has
  //    an implementation of the `Comparable` protocol in this batch.
  //    (In a LATER batch this same statement replaces instead —
  //    validation first: an invalid block leaves the previous valid
  //    implementation intact. The HOST route always throws on duplicates.)
  function compare(self: Self, other: Self) -> "<" | "=" | ">" { ... }
}
```

#### Signature matching (ruling)

An implementation member satisfies a protocol requirement when, after
substituting the conforming type for `Self`, its signature is a **subtype**
of the requirement's: parameter types may widen (contravariant), the result
type may narrow (covariant), and the effect must be equal or purer —
effect labels are part of every signature and participate in subtyping
(`docs/EFFECTS-MODEL.md`). Parameter names are not significant, except that
the first parameter is the dispatch position.

The effect half of that check is **opt-in** (Appendix B, "Changing a field
is an effect"): it applies only to a requirement that *declares* an effect
specifier, which is then a ceiling its conformers may not exceed. A bare
requirement imposes no effect bound at all — the dispatcher's effects are
derived from the conformers registered at the time, and a conformer that
mutates is admitted.

v1 restrictions: same arity (no variadic parameters in protocol members,
and no optional parameter without a default value), no generic protocol
members, and exactly one implementation function per requirement (no
overload arms). A mismatch emits `protocol-signature-mismatch`:

```epsil
type string is Comparable {
  function compare(self: string, other: number) -> "<" | "=" | ">" {
    // -> protocol-signature-mismatch: the signature of `compare` does not
    //    match `Comparable.compare` at `Self = string` (argument 2 is
    //    `number`; expected `string` or a supertype)
    if (self.length < other) { "<" }
    else if (self.length > other) { ">" }
    else { "=" }
  }
}
```

A parameter of a requirement after the required ones may have a default
value (CE-1554): `function stroke(self: Self, color: string, width: real =
1) -> Self`. The requirement owns the default. A call may leave the
argument out, `r.stroke("red")`, and the dispatcher fills the default, so
every implementation receives the full argument list. An implementation
takes every parameter of the requirement: one that leaves out the defaulted
parameter, or declares another default for it, is a
`protocol-signature-mismatch`; it may repeat the requirement's default. A
default follows the rules of an operator definition
(`docs/plans/2026-10-31-parameter-default-values.md`, R1 to R4): a constant
that matches the parameter type. A default on a parameter whose type
mentions `Self` is refused, because the default is checked when the protocol
is declared, before `Self` is bound. The default is boxed once, when the
protocol is declared, in the declaring scope, so a symbol default is the
constant of that scope, also where a local of the same name is in scope at
the call. The call keeps the arguments as written, and the default of the
requirement that dispatch selects is filled, and evaluated, when the call is
evaluated: `stroke(r, "red")` and `stroke(r, "red", 1)` are two canonical
expressions with one value, a later declaration of the protocol with
another default applies to a call made before it, and a library twin (name
resolution, rule 1) receives the arguments as written. The method form
`r.stroke("red")` and the qualified form `Figure.stroke(r, "red")` take the
same default. A supplied argument is never replaced, also when it is absent
(`Missing`). A symbol default names a constant of the library, of the host,
of an earlier program, or a `const` declared above the `protocol` statement
in the same program, as for a function default. The default is read in the
declaring scope when it is filled, so a program that declares the constant
again is read with the new value (CE-1557). A constant of the same program
has no binding when the `protocol` statement is checked, so its type is
checked when it is filled: `const W = "abc"` with `k: real = W` is
`incompatible-type` at the call.

A named argument may skip a parameter with a default, in every form of the
call. With `function sc(self: Self, a: real = 1, b: real = 2) -> real`,
`sc(x, b: 5)`, `x.sc(b: 5)` and `S.sc(x, b: 5)` are `sc(x, 1, 5)`. The names
are matched when the call is canonicalized, before dispatch selects a
requirement, so the bare and the method call hold the engine-internal
placeholder `ProtocolDefault` at the skipped position (`["sc", "x",
"ProtocolDefault", 5]`; the dispatcher's signature gives it as the default
of each optional position), and the dispatcher replaces it with the default
of the selected requirement when the call is evaluated. A placeholder after
the last written argument is dropped at canonicalization, so `stroke(r,
"red")` keeps the arguments as written. A call with a placeholder before a
written argument never falls back to the library twin, which has no
parameter names to express the skipped position.

#### Property implementations

Protocol properties are implemented by functions prefixed with the `get`
and `set` keywords:

```epsil
type string is Hashable {
  get hash(self: Self) -> string { ... }
}

protocol Nameable {
  readwrite name: string
}

type Person is Nameable {
  get name(self: Self) -> string { ... }
  set name(self: Self, value: string) -> string { ... }
}
```

The signature of the `get` handler of a property has a single argument, of
type `Self`, and a result type that matches the type of the property.

The signature of the `set` handler of a property has two arguments, the
first of type `Self` and the second of a type that matches the type of the
property. Its RESULT is unconstrained and unchecked, whether or not it is
annotated: a property store discards it and evaluates to the value
assigned (Appendix B, "Assigning to a property"). Returning the receiver
is the useful convention — it makes the handler callable directly, and it
reads as what the write is — but nothing depends on it.

If the signatures of the `get` or `set` handlers are invalid,
`protocol-signature-mismatch` is emitted. If a `set` handler is provided
for a `readonly` property, `protocol-property-readonly-set` is emitted. If
a `get` handler is missing for a property,
`protocol-implementation-missing` is emitted.

`readonly` constrains the PROTOCOL's view of a property, not the object's
storage. A holder of the object writes the field directly and succeeds:

```epsil
protocol Named { readonly name: string }
type P = object{name: string} is Named
let p = P(name: "Ada")

p.name = "Grace"          // succeeds — reads back "Grace"
p.(Named.name) = "Grace"  // protocol-property-readonly-set — stays "Ada"
```

That is deliberate, and the reason is that mutability is per-protocol: a type
may conform to a `readonly Named` and a `readwrite Renameable` over the same
field, so `readonly` cannot mean "this field is immutable" without making that
combination unexpressible. Making the direct write fail would also mean that
ADDING a read-only conformance to an existing type silently breaks code that
already writes the field — conformance would stop being additive.

The mechanism for restricting direct field access is **Access Control**
(see that section): a field is `private` unless marked `public`, and a
`private` field is reachable only from a protocol implementation for that
object. `readonly` says how a property may be used THROUGH a protocol;
`public`/`private` says who may touch the storage at all. (User ruling
2026-08-20, choosing this over binding `readonly` to the object.)

A stored field of an `object{…}` conforming type stands in for the handlers
entirely: it satisfies the requirement with no `get`/`set` written, and the
completeness check above then reports no hole for that property. Writing an
accessor for a name the layout already declares is `object-property-conflict`
— a property is field-backed or computed, never both. Appendix B, "Objects
and protocols", states the type rules (exact type for `readwrite`, the
property's type or a subtype for `readonly`).

To provide an implementation of a semantic protocol, the conformance
declaration is sufficient; an empty block is also accepted:

```epsil
type MyType is Copyable
type MyType is Copyable {}   // equivalent
```

### Conditional Conformance

A parameterized type may conform only when its type arguments satisfy
constraints. The head names the target's variables; the trailing `where`
clause **binds** them — the same single-binding-site rule as function
declarations (see "Protocol Constraints") — and the constraint may be
elided for an unconstrained variable (`where T`):

```epsil
type list<T> is Comparable where T is Comparable {
  // Lexicographic comparison — defined only when the elements compare
  function compare(self: list<T>, other: list<T>) -> "<" | "=" | ">" { ... }
}
```

Rules (rulings):

- The conformance applies to exactly those instantiations whose arguments
  satisfy the constraints; other instantiations do not conform.
- At most **one** conditional conformance per (head, protocol) pair in v1,
  and a conditional conformance excludes an unconditional one on the same
  head for the same protocol (`protocol-conformance-overlap`) — no
  specialization or most-specific selection among conditional witnesses
  yet.
- Parameterized *protocols* (`protocol Mappable<...>`) are **not** in v1 —
  protocols that abstract over their element type belong to the §6 HKT
  track. (An earlier draft's example here implied them; withdrawn.)
- Every variable of the head must be bound by the clause, and every variable
  of the clause must occur in the head. A bound written **in the head**
  (`type list<T: number> is P`) is a parse error steering to the clause:
  the clause is the single binding site, so it is where a bound belongs.
- The clause's variables are in scope for the implementation block's member
  signatures, and `Self` is the head pattern — `function compare(self: Self,
  …)` and `function compare(self: list<T>, …)` are the same declaration.
  Requirement matching (`protocol-signature-mismatch`) is checked at the
  *widest* instantiation, i.e. with each variable read as its bound: a
  signature that holds there holds for every instantiation.

### Protocol Constraints

A function signature may declare that some of its arguments must conform to
protocols, using the `is` slot of the `where` clause
(`docs/TYPE-SYSTEM.md` reserves the slot
and pins its parse):

```epsil
function bar(x: T) -> boolean where T: collection { ...}

function baz(x: T) -> boolean where T: collection is Hashable { ...}

// Also acceptable
function baz(x: T) -> boolean where T: collection, T is Hashable { ...}
```

Grammar and attachment:

- **No `<T>` binder together with a `where` clause.** The where-clause spec
  rules the two binder sites alternatives — one binding site per
  declaration — so `function bar<T>(x: T) -> boolean where T: collection`
  is rejected. (An earlier draft of this appendix wrote its examples that
  way; corrected.)
- `T: collection is Hashable` should be read as
  `T: collection, T is Hashable`: both the bound (`: collection`) and the
  conformance list (`is Hashable`) attach to the **variable** `T`, never to
  the bound type. The single-declaration spelling is canonical; the comma
  spelling normalizes to it on serialization (ruling).
- A type may be required to conform to multiple protocols (not an *OR*, an
  *AND*), separated by `&`: `where T is Comparable & Hashable`. After
  `is`, only protocol names may appear — this `&` is a protocol-list
  separator, not type intersection, so the existing
  no-variables-in-intersections rule is not implicated (ruling).
- Constraints are checked like §5 bounds (ruling): after S1–S3 have solved
  all variables, the solved binding is substituted and the conformance
  registry is consulted. An unsatisfied constraint emits
  `protocol-constraint-unsatisfied`, naming the protocol and the solved
  type. No *implementation* is chosen at solve time — calls in the body
  dispatch dynamically (see "Dispatching").

```epsil
function sort(xs: list<T>) -> list<T> where T is Comparable & Hashable {
  // A protocol function can be called directly. The implementation is
  // dispatched on the runtime type of its first argument:
  if (compare(x, y) == "=") {
    //....
  }

  // If necessary, to disambiguate (a local identifier shadowing the
  // protocol function, or two protocols defining the same name), the
  // protocol name can be used as a prefix:
  if (Comparable.compare(x, y) == "=") {
  }
}
```

A protocol cannot be used where a type would be used:

```epsil
function sort(xs: list<Comparable>) -> list<Comparable> { ... }
// -> protocol-in-type-position: `Comparable` is a protocol, not a type.
//    Use a constrained variable:
//    `function sort(xs: list<T>) -> list<T> where T is Comparable`
```

This rule is **unconditional** — there are no dual-role names. `collection` and `indexed_collection` remain types only;
the protocol role for that family would belong to engine-declared
`Iterable` and `Indexable` protocols (§4, and the sketch below), which
are not built (user decision 2026-11-06, end of §4).

### Built-in protocols: `Iterable` and `Indexable` — §4 bridge (sketch)

> **Not built (user decision 2026-11-06).** This sketch describes a
> feature that is not planned: see "Decision 2026-11-06" at the end of
> §4. The engine declares no `Iterable` or `Indexable` protocol.

§4's first deliverable — a nominal type declaring itself a collection and
supplying handlers from Epsil — lands on this appendix as two
**engine-declared** protocols mirroring the engine's internal collection
handler tiers (`collection` and `indexed_collection` themselves stay pure
types — see the no-dual-role ruling above):

- **`Iterable`** — the `collection` tier: iteration and size;
- **`Indexable`** — the `indexed_collection` tier: positional access.

```epsil
type Deck = tuple<cards: list<string>> is Iterable {
  function iterate(self) -> ... { ... }
  get count(self) -> integer { ... }
}
```

Two rulings make these protocols the bridge (§4 owns the full statement):

- **Built-ins conform out of the box.** The engine declares
  `collection is Iterable` and `indexed_collection is Iterable &
  Indexable`, implemented internally by the existing handler tables — so
  every collection value dispatches `Iterable`/`Indexable` members, and by
  lattice inheritance every subtype (`list<integer>`, `set<number>`, …)
  conforms too.
- **Conformance grants lattice membership** — the special power reserved
  to these two protocols, which ordinary protocol conformance does not
  have: a nominal conforming to `Iterable` becomes a member of the
  `collection` existential; conforming to `Iterable & Indexable`, of
  `indexed_collection`. (`Indexable` alone grants no membership —
  `indexed_collection <: collection` requires the iteration tier — though
  its members still dispatch.) This is how `Map`, `Filter`, etc. come to
  accept user types.

The exact requirement sets (iteration, count, positional access, element
typing, laziness) must be transcribed from the internal
`CollectionHandlers` contract into per-protocol requirement tables; that
transcription is real spec surface and needs its own design doc before
implementation. Element typing stays `unknown` in v1 — precise element
propagation is the §6.1 `elem`/`rebind` track.

### Dispatching

**Dispatch rule.** To identify the implementation that a protocol function
call matches, the combination of the function name and the type of its
first argument (the `Self` position) is used. The dispatch is **dynamic**
and determined at runtime: the implementation chosen is always the most
specific one for the runtime type of the first argument. If there is both a
`Comparable` implementation for `number` and for `integer`, and `compare()`
is called on an `integer`, the `integer` implementation is dispatched:

```epsil
type number is Comparable {
  function compare(self: number, other: number) -> "<" | "=" | ">" {
    if (self < other) { "<" }
    else if (self > other) { ">" }
    else { "=" }
  }
}
```

**Static checking (ruling).** At a call site, `Self` binds to the
*conformance target that dispatch would select* for the first argument's
static type — the most specific implementation target that type admits —
not to the first argument's own type. Every other `Self`-typed parameter is
then checked as an ordinary argument against that binding. There is no
joining of `Self` across arguments: both positions are checked against the
same target, never a join of what each argument itself contributes.

```epsil
compare(3, 2.5)
// `real`'s Comparable conformance is the most specific edge admitting the
// receiver's static type (`integer`), so Self binds to `real`
// -> argument 2 (`2.5: real`) matches; the call is valid regardless of
//    which side carries which numeric subtype
```

```epsil
compare("a", 3)
// `string`'s own conformance IS the target here (an exact match), so this
// case is unchanged: Self binds to `string`
// -> incompatible-type: argument 2 has type `integer`; expected `string`
//    (`Comparable.compare` at `Self = string`)
```

If the first argument's static type neither conforms nor has any conforming
subtype, the call is a static diagnostic
(`protocol-implementation-missing`) — binding `Self` to the conformance
target never widens who is admitted as a RECEIVER, only what the other
`Self` positions are checked against once one applies. If conformance
cannot be decided statically (e.g. the static type is `value`, or a union
only some arms of which conform), the call is checked dynamically and
produces the ordinary runtime error value when no implementation applies.

**Name resolution.** A bare (unqualified) call resolves through this pipeline:

1. A lexically visible user definition of the name shadows all protocol
   members — the user's function matches the bare name. A library function
   does not shadow them: from its `protocol` statement onward, in the same
   batch as in a later one, a bare call of the Epsil lowercase spelling of a
   library function (`floor` for `Floor`) reaches the protocol member. The
   library function is one more candidate of that call, filtered by the
   first argument as in rule 3: when the first argument conforms to a
   protocol of the member (a conformance that is still pending included),
   the member is called, also when the library function would accept the
   call; otherwise the library function is. A call with an arity that no
   requirement admits (from its required parameters to all of them), on a
   first argument of a decided type that conforms to none, is the library
   function's. The library function receives the arguments as written: a
   default value of the requirement is filled only for a call of the
   member. A first argument whose static
   type is known to conform to none of the protocols that have conformances
   is resolved when the call is canonicalized, and keeps that verdict; one
   that is not known to conform (an undecided type, a supertype of a
   conformance target, or a member with no conformance yet) is decided at
   run time, and the call's static type is then `unknown`. The run time
   hands the library function evaluated operands, so it does not fall back
   to a `lazy` operator (`Solve`) or an asynchronous-only one: that call
   keeps `protocol-implementation-missing`. A call resolved when it is
   canonicalized reaches such an operator; a call of a member that has no
   conformance yet is not resolved then, so that a later conformance still
   reaches the member, and `solve(x^2 == 1, x)` right after
   `protocol S { function solve(self: Self, x: any) -> list }` is that
   error. `Solve(x^2 == 1, x)` is the workaround. The dispatcher's
   effects include those of the library function. Only a protocol declared
   by an Epsil program has the fallback. The capitalized name always calls
   the library function and the qualified name always the member, which
   never falls back (user decisions 2026-10-31, CE-716, and 2026-11-19,
   CE-1552).
2. Otherwise, if the name belongs to exactly one protocol, it resolves
   there.
3. Otherwise (the name is in several protocols), candidates are filtered by
   applicability to the first argument's static type: exactly one
   applicable candidate resolves; several emit `protocol-call-ambiguous`,
   suggesting qualification. (Ambiguity is per call site, not a blanket
   engine-wide name collision — declaring a colliding protocol does not
   retroactively break calls whose first argument only ever applies to
   one.)
4. A qualified call — `Comparable.compare(...)` — is always available,
   ambiguity or not.

```epsil
type string is Comparable
type string is Comparator
let c = compare("foo", "bar")
// -> protocol-call-ambiguous: `compare` is defined by the `Comparable`
//    and `Comparator` protocols, and both apply to `string`. Use a
//    qualified name to narrow the one you meant.

let c = Comparable.compare("foo", "bar")   // ok
```

**A piped value.** A pipe stage that is a bare call of a member with an
argument missing (`g |> tint(2)`) gets the piped value as an argument, as a
call of a function does. The function installed under the name of a member
declares every parameter as `any`, so its signature does not say which
parameter the piped value takes. The pipe completes the call for the
function that the call reaches under rule 1:

- A piped value whose type conforms to a protocol that declares the member
  is the receiver, the first argument: `g |> tint(2)` is `tint(g, 2)`, as
  `g.tint(2)` is, also when another parameter accepts the type of `g`
  (`g |> blend(h)` is `blend(g, h)`). The call is incomplete when it has
  fewer arguments than the requirements of those protocols require.
- Any other piped value takes the parameter that the library function of
  that name gives it, when there is one: `[1, 2, 3] |> take(2)` is
  `take([1, 2, 3], 2)` and `xs |> map(f)` is `map(f, xs)`, as without the
  protocol.
- A piped name whose type is not decided (a parameter with no declared
  type) and that has a value is placed as that value is, when the pipe is
  evaluated: `function f(b) { b |> map(g) }` is `b.map(g)` when `f`
  receives a conforming value, and `map(g, b)` when it receives a list.
- Another piped expression whose type is not decided (`b[1]`, `same(b)`) is
  evaluated once when the pipe is evaluated, and its value is placed: with a
  conforming value, `b[1] |> map(g)` is `b[1].map(g)`. When the library
  function holds its arguments (`Map`) and the expression is pure, the
  value is placed only when it conforms: the library function receives the
  expression as written, and evaluates it again. An expression with effects
  is evaluated once in every case, and its value is placed.
- With no library function of that name, any other piped value whose type
  is not decided is the receiver too: with `function same(x) { x }`,
  `same(g) |> tint(2)` is `tint(same(g), 2)`.
- With no library function of that name, a piped value of a decided type
  that conforms to no protocol of the member is not the receiver: the
  signature of the installed function places it, in the last parameter
  (`2 |> tint(g)` is `tint(g, 2)`).

The type is the one that the piped value has where the pipe places it: the
declared type of a name, the type of a literal, the type of the value of a
name or of another expression with no decided type. Reading the value of a
name has no effect. The
static type of the pipe cannot read that value, so it is `unknown` when
the type of the name is not decided and the member has the name of a
library function. A later stage of a chain
(`a |> g |> tint(2)`) places the value of the stage before it, because a
chain evaluates each stage in turn, so the type of that value is decided
there also when `a` has no declared type. The static type of such a stage
is derived from the static type of the stage before it, and is `unknown`
when that type is not decided and the member has the name of a library
function.

A stage with an explicit `_`, and a call that is complete without the piped
value (every required parameter has an argument), are not changed.

**Static resolution and compiled code.** The engine may apply **static
resolution** as an optimization when it can prove the answer is identical —
essentially only when the static type is exact and no more-specific
conformance could apply. Two consequences (rulings):

- Because conformance is monotonically *added*, a cached static resolution
  can be invalidated by a later, more specific conformance. Registry
  changes are state events (see "Scope and lifecycle") precisely so those
  caches are invalidated rather than left stale.
- Compilation follows §3's criterion — *the tag is erased iff it is
  statically discharged*. A statically resolved protocol call compiles to a
  direct call, and the receiver's nominal tag may still erase (D11). A call
  that stays dynamic needs the receiver's runtime tag reified in compiled
  code; where the receiver is an erased nominal and the target cannot be
  proven, the compiler declines compilation of that expression (consistent
  with its other fail-closed capability gates, cf. §3) rather than guess.

  *Implemented 2026-08-12* (JS target; function dispatch, bare and
  qualified, plus property GET/SET) —
  `docs/COMPILATION-MODEL.md` records the two-tier
  decision procedure, the guard model, and the deliberate divergences (a
  compiled miss throws where the interpreter yields the error value).

**Effects (ruling).** A dynamically dispatched call site carries the
*requirement's* declared effect. Implementations may not be more effectful
than the requirement (see "Signature matching"), so the static effect is
sound for every possible target.

**Properties.** Protocol properties are accessed using the standard field
syntax:

```epsil
let person: Person = getUser()
const name = person.name
// -> invokes the `get name(person)` handler

person.name = "Steve"
// -> invokes the `set name(person, "Steve")` handler, which stores;
//    the assignment evaluates to "Steve"
```

Property assignment is a **store** (Appendix B, "Assigning to a
property"): the `set` handler is invoked against the object the receiver
refers to, whatever it returns is discarded, and the assignment evaluates
to the value assigned — the same semantics a stored field has. Because it
modifies rather than rebinds, the left-hand side does not have to be a
variable: any expression that evaluates to an object can be stored into
(`xs[i].name = v`), and a `const` binding is no obstacle, since the store
writes the object and never the binding. It is legal only on objects; on a
record, a tuple or any other immutable value it emits
`immutable-value-assignment`.

(This supersedes the **rebinding sugar** originally specified here, under
which the `set` handler returned an updated value and the assignment
rebound the left-hand variable to it — the only meaning available before
the language had mutable values. It required the target's root to be an
assignable binding, and refused everything else with
`property-assignment-target-invalid`; both that restriction and that
diagnostic are retired. The mutability gate — a protocol with a
`readwrite` property admits object conformers only — is what makes the
store the only remaining case.)

If there are conflicting properties from protocols with overlapping
property names, the property name can be prefixed with the protocol name to
disambiguate, enclosed in parentheses. The qualified form is both a read
and a write; a write means the same store, restricted to the protocol
named:

```epsil
person.(Nameable.name)
person.(Nameable.name) = "Steve"
```

(This form requires amending the shipped field-access grammar —
nominal-types design D16 pins `.` + SYMBOL only — with a production for
parenthesized qualified field names; that amendment is part of this
feature.) If the property name cannot be resolved unambiguously,
`protocol-property-ambiguous` is emitted.

### Host API

The CE host API can also be used to declare protocols. The declaration
shape distinguishes the three member kinds — a flat
`Record<string, string>` cannot represent properties:

```ts
ce.declareProtocol(name: string, members: {
  functions?: Record<string, string>;   // name -> signature type string
  readonly?: Record<string, string>;    // name -> property type string
  readwrite?: Record<string, string>;
}): void;

ce.declareProtocolImplementation(
  type: string,                          // conformance target, e.g. "string"
  protocol: string,
  impl: {
    functions?: Record<string, (self, ...args) => unknown>;
    getters?: Record<string, (self) => unknown>;
    setters?: Record<string, (self, value) => unknown>;
  },
  options?: { where?: string }           // conditional-conformance constraints
): void;
```

For example:

```js
ce.declareProtocol('Comparable', {
  functions: { compare: '(self: Self, other: Self) -> "<" | "=" | ">"' },
});

ce.declareProtocolImplementation('string', 'Comparable', {
  functions: { compare: (self, other) => /* ... */ },
});
```

Host declarations validate eagerly and **throw** on error, including on
re-declaration (see "Scope and lifecycle"); the Epsil route emits
diagnostics and replaces on statement re-run. Route-parity tests must
exercise both routes (cf. the box/parse-route convention in `ARCHITECTURE.md`).

The registry also answers a plain conformance query, without calling a
member and reading `protocol-implementation-missing` as "no":

```ts
ce.conformsTo(type: Type | TypeString, protocol: string): boolean;
```

Inheritance included (a conformance registered for a supertype answers for
its subtypes) and conditional conformance included (`list<string>` answers
for a `list<T> is P where T is P` conformance the same way dispatch would).
An unknown protocol name answers `false` rather than throwing — the
question is "does this conform", and a protocol that does not exist is
answered the same as one nothing conforms to yet.

### Trust model

Conformance is engine-global and monotonic: any Epsil input can attach
behavior to built-in types for the lifetime of the engine, a later
more-specific conformance intercepts existing dynamic call sites, and
property getters execute code on ordinary-looking field reads. A host
embedding untrusted Epsil should use a dedicated engine instance per trust
domain. Whether a host-side control is warranted (freezing the registry, or
restricting conformance on built-in types to host-authorized declarations)
is an open ruling — §7 item 6(g).

## Appendix B: Mutable objects

> Status: **ratified 2026-08-13** (proposed 2026-08-12; substantially
> revised and spec-reviewed the following day) — the design is
> settled; nothing below is implemented yet. Implementation plan:
> `docs/plans/2026-08-13-mutable-objects-implementation-plan.md`. The
> prose sections are the normative content; the appendix's decisions
> are indexed by status as B1–B13 in the decision record at the end
> (B4 remains a recorded deferral by design). It
> depends on Appendix C (named arguments), which shipped 2026-08-12.
> Landing it
> supersedes two shipped decisions of Appendix A; the exact amendments are
> listed under "Changes to Appendix A".

### The idea

Every value in the engine today is immutable. A record, once built, never
changes; "changing a field" really means building a new record that
differs in one field. This appendix adds exactly one mutable thing to the
language: the **object**. An object is a reference to a record whose
fields can be changed in place. Two names can refer to the same object,
and a change made through one is visible through the other. Everything
else — numbers, strings, lists, tuples, records, nominal values — stays
immutable.

The motivation comes from protocols. A protocol can declare a settable
property (`readwrite age: integer`), but with only immutable values there
is nothing a setter can genuinely set:

```epsil
const p: Person = getUser()
p.age = p.age + 1
```

Appendix A originally made property assignment work through rebinding
sugar — the setter returned an updated copy and the variable `p` was
rebound to it (retired 2026-08-16, superseded by this appendix).
That reading had hard limits: it fails on this very example (`p` is
`const`, and rebinding a `const` variable is an error); it cannot work at
all when the value lives inside a list or another structure (there is no
variable to rebind); and a "change" made this way is invisible to anyone
else still holding the old value. With objects, the statement does what
it looks like it does: `p` keeps naming the same object, and that
object's `age` field changes. `const` protects the *binding* — which
object `p` names — not the object's contents; the same rule as
JavaScript's `const`.

### Declaring an object type

An object type is declared like other nominal types, with `object{…}`
listing its stored fields:

```epsil
type Person = object{
  firstName: string,
  lastName: string,
  age: integer,
  role: string
}
```

The constructor takes one value per stored field, passed by name:

```epsil
const p = Person(firstName: "Alan", lastName: "Turing",
                 age: 42, role: "scientist")
```

Constructor arguments are named, never positional: `Person` has two
adjacent `string` fields, and a positional call that swapped them would
be accepted silently. Because the arguments are named, their order does
not matter. Named-argument calls are their own language feature —
Appendix C, shipped 2026-08-12 — and object constructors are simply
the first place where names are *required* (ruling B11).

The constructor requires every field, so an object never exists in a
half-initialized state, and no rule is needed for "reading a field that
was never set". (A create-empty-then-fill-in style would need one;
ruling B7 defers it.)

In v1, `object{…}` may appear only as the definition of a named type,
as above — inline in an annotation it is rejected with
`object-type-not-inline` (`let x: object{id: string}`). Objects are
nominal.

### Objects and protocols

With objects, a protocol with settable properties can finally mean what
it says:

```epsil
protocol Identifiable {
  readwrite firstName: string
  readwrite lastName: string
  readonly fullName: string
  readwrite age: integer
  readwrite role: string
  function birthday(self: Self) -> Self
}
```

Note that `birthday` carries no effect specifier, even though every
realistic implementation will mutate `self`. It does not have to: a
requirement's bare arrow does not assert purity here, because a
protocol function is not an opaque declaration but a **dispatcher**
over an open set of conforming bodies, and its effect set is
*derived* — the union of the inferred effects of the currently
registered implementations, re-derived when conformances change. An
author who wants a durable caller-visible contract may declare one
(`state`, or `pure`), and the declaration then acts as a ceiling on
every conformer. See "Changing a field is an effect" below, where
these rules are laid out.

A conforming object type:

```epsil
type Person = object{
  firstName: string,
  lastName: string,
  age: integer,
  role: string
} is Identifiable {
  // fullName is not a stored field: it is computed on demand.
  get fullName(self: Person) -> string {
    "\(self.firstName) \(self.lastName)"
  }
  function birthday(self: Person) -> Person {
    self.age = self.age + 1
    self   // the protocol promises that birthday returns Self
  }
}
```

Three rules make this work:

- A `readwrite` property requirement is satisfied automatically by a
  stored field with the same name and **the same type** — no `get`/`set`
  needs to be written. `firstName`, `lastName`, `age`, and `role` are
  covered this way. Exact type match is not an oversight: the getter
  direction would allow a narrower field, the setter direction a wider
  one, and the only type satisfying both is the property's own.
- A `readonly` property requirement is satisfied by a stored field whose
  type is the property's type **or a subtype** — only the getter
  direction exists, so the ordinary covariant rule of Appendix A's
  "Signature matching" applies.
- A property implemented with an explicit `get` (plus `set`, for a
  `readwrite` property) is **computed**: it has no stored field, and its
  accessors run on each access. `fullName` is computed here. This is how
  a type can present a different surface than what it stores. Declaring
  both a stored field and an accessor for the same property name is an
  error (`object-property-conflict`) — a name is field-backed or
  computed, never both.

Field backing takes part in ordinary conformance selection, so an object
type's own stored field beats an accessor it would otherwise inherit from
a conformance of a *supertype*: with `object` conforming to `Identifiable`
through written accessors, `type Widget = object{firstName: string} is
Identifiable` reads `firstName` off the stored field, because the `Widget`
edge is the more specific one — while `Widget` still inherits the
supertype's implementations of every member its own fields do not answer.
This is the "most specific implementation wins" rule of Appendix A
("Lattice inheritance and overlap") meeting "satisfied automatically by a
stored field"; both point the same way, and a field is what the type
itself says the property is.

When a protocol is *replaced* (statement re-run, Appendix A "Scope and
lifecycle"), an object type's layout does not change: the stored fields
are fixed at declaration. The replacement re-runs conformance checking
against that fixed layout — a property whose name, type, or mutability
no longer matches a field or accessor leaves the conformance incomplete
(`protocol-implementation-missing`, as for any other replacement), and
objects constructed earlier keep their fields. Layouts never migrate.

Redefining the object *type* re-runs conformance the same way: the type's
edges are re-settled against its new layout, so an accessor synthesized for
a field the redefinition dropped stops answering and a field it adds is
picked up — while every object already constructed keeps the layout it was
built with, and is refused (`protocol-implementation-missing`) if asked for
a property its own layout cannot satisfy — including one whose stored value
no longer fits, which a *shallow* pin allows: a field typed through a
transparent alias follows that alias when it is re-declared.

Re-settling a conformance can also move an edge from pending back to
satisfied, and that can make a dispatched call more effectful than an
annotation elsewhere in the program already promised. Where a conformance
*declaration* is refused outright for this, a **type** re-declaration is
not: the type stands, and the offending edges stay pending, recording why.
The edges are judged one at a time against the violations that stand with
all of them undone, so an unrelated conformance the same re-declaration
satisfies is unaffected, a violation that pre-dates the re-declaration is
laid at nobody's door, and a re-declaration that merely un-satisfies an edge
is never refused. When the check does find something, every re-activation of
that declaration is undone, what remains is taken as the baseline, and the
edges are handed back one at a time: each that introduces nothing is kept,
each that does is left pending and told what it exceeded. One declaration may
therefore leave several conformances pending, each on its own account.

Nothing is remembered between re-declarations: the question is re-derived
every time, so an edge stays refused exactly as long as an offending
annotation exists. To satisfy it, remove that annotation, install an
implementation that does not widen, or replace the protocol — then re-run
the type declaration, which re-offers the edge. (Widening the annotation in
place rather than removing it is refused for an unrelated reason — a
redefinition is checked against the binding's previous signature — recorded
under the mutable-objects entry of `ROADMAP.md`.)

Using it:

```epsil
const p = Person(firstName: "Alan", lastName: "Turing",
                 age: 42, role: "scientist")
"Happy birthday, \(birthday(p).fullName)! You are \(p.age)."
// ➔ Happy birthday, Alan Turing! You are 43.
```

Note that `p.age` reads 43: `birthday(p)` changed the object, and the
pieces of the string evaluate left to right. Mutation makes evaluation
order observable — left-to-right stops being an implementation detail
and becomes part of the language's meaning, pinned **everywhere
operands evaluate**: call arguments, interpolation segments, block
statements, collection callbacks, and including short-circuit forms
and lazy materialization. Compiled targets must preserve the order or
decline (ruling B8).

Two qualifications, ruled 2026-08-15 when the interpreted routes were
audited (`test/compute-engine/evaluation-order.test.ts` is the
inventory, one order-witness test per route):

- **Commutative operators evaluate in canonical order, which is
  unspecified.** Canonicalization sorts the operands of `Add`,
  `Multiply`, and the other commutative operators, and evaluation
  walks the sorted list — so in `t1() + t2()` the engine may run `t2`
  first, and does so whichever way round the source wrote them. This
  is the one place B8 does not promise source order: canonical
  ordering is a foundation the whole engine rests on, and the source
  order is gone by the time the sum evaluates. When the order of
  effects inside a sum matters, sequence them as statements
  (`let a = t1()`, `let b = t2()`, `a + b`). Non-commutative
  arithmetic (`-` aside, which canonicalizes to a sum), comparisons,
  and every other route named above are source-ordered. `And`/`Or`
  are **not** in this bucket: they are short-circuit forms — left to
  right, the right operand unevaluated when the left one decides —
  and their earlier declaration as commutative-and-eager was found by
  the audit and ruled a defect.
- **Named arguments evaluate in the callee's declaration order.**
  `O(b: t2(), a: t1())` runs `t1` first: named arguments are matched
  to parameters before evaluation, and "their order does not matter"
  (above) extends to when they run.

### Which types can conform (the mutability gate)

**Why this rule exists** (user-ruled 2026-08-15, recorded because the
outcome does not explain itself). Appendix A designed protocol
properties when the language had no mutable values at all. A
`readwrite` property was therefore a conundrum: there was nothing a
write could *modify*, so `p.name = v` was given the only meaning
available — call the setter, which builds a NEW value, and rebind `p`
to it. That rebinding sugar was a workaround for a missing feature, and
recognizing it as one is what motivated mutable objects and the
`object` type in the first place.

With objects in the language the workaround is superfluous, and the
rule can be stated cleanly: **a writable property is meaningful only on
a mutable object**. The gate below is that statement. Its consequence —
that a value type may no longer present a settable property that
quietly rebuilds and rebinds — is the intent, not collateral damage:
one syntax with two meanings selected by the receiver's type is what
produced a silent aliasing defect during Phase 1D, where a store into
an object was lowered to a rebinding and every other reference to that
object kept the old contents.

A protocol that can *modify* object state — because it has at least one
`readwrite` property, or a function member whose declared effects
include the `state` label — can only be conformed to by object types. A
protocol with only `readonly` properties and `state`-free functions can
be conformed to by any type, exactly as today. (Keying on the label is
deliberately conservative: a member could carry `state` because it
mutates some *other* object rather than its `Self`; v1 accepts that
imprecision, and per-argument effect precision is a future refinement.)

The gate is also what keeps a *declared* `state` on a requirement
coherent rather than odd. It might seem strange for the *protocol* to
assert an effect when the protocol does not know who will conform — but
declaring the effect is one of the gate's two switches, so the
assertion restricts the conformer pool to exactly the types that can
discharge it: a protocol that says `state` is thereby object-only, and
the effect can never end up promised on behalf of a value type that has
no state to touch. A **bare** requirement, by contrast, never gates:
its effects are *derived* from whatever conformers exist (see "Changing
a field is an effect"), and the gate is a property of the protocol's
declaration alone — a record may conform to a bare-function protocol
with a pure implementation even while object conformers of the same
protocol mutate.

```epsil
type Badge = record{id: string} is Identifiable
// -> protocol-requires-object: the `Identifiable` protocol has settable
//    properties. `Badge` is a record, and records are immutable; declare
//    `Badge` as an object type to conform.
```

### Assigning to a property

Property assignment is a real modification, and it is only legal on
objects. On a record — or any other immutable value — it is an error
that names the two ways out:

```epsil
type Data = record{id: string, value: string}
function Data(id: string, value: string) { {id -> id, value -> value} }
let d = Data(id: "1234", value: "foo")
d.id = "456"
// -> immutable-value-assignment: `Data` is not an object type, and only
//    an object's fields can be assigned. Build an updated copy with the
//    new `id`, or declare the type as `object{…}`.
```

(A `record{…}` definition auto-declares no constructor — its fields are
named, so a positional constructor would silently depend on field
order — hence the one-line constructor function above; an `object{…}`
type, by contrast, gets its named-argument constructor for free.)

```epsil
type MutableData = object{id: string, value: string}
let d = MutableData(id: "1234", value: "foo")
d.id = "456"   // ok — the object now has id "456"
```

The assignment target no longer needs to be a variable: any expression
that evaluates to an object can be stored into (`xs[i].name = v` works
when the list holds objects). This replaces Appendix A's rebinding sugar
and its `property-assignment-target-invalid` restriction — see "Changes
to Appendix A".

### A store writes the evaluated value

The right-hand side of a field store is **evaluated, then stored** —
the same semantics as assignment to an identifier. What that
semantics is today, verified against the `Assign` evaluate handler in
`src/compute-engine/library/core.ts` and by probe (2026-08-13): the
RHS is evaluated at the exact tier (`evaluate()`, never `.N()`),
symbols with assigned values are dereferenced at store time, and the
binding holds the result. Concretely: `x := 2 + 3` stores `5`; with
`x = 5`, `z := x + 1` stores `6`, and a later `x := 100` leaves `z`
at `6`; `w := sqrt(2)` stores the exact symbolic `√2`; and
`y := t + 1` with `t` unbound stores the symbolic value `t + 1`.
Field stores behave identically: after `p.age = p.age + 1` the field
holds the evaluated result, never the unevaluated expression — and a
computed property's `set` accessor receives that evaluated value too,
so the field-backed and computed paths agree. An object-valued RHS
evaluates to the *reference*: "evaluated" never means copied (that is
the sharing semantics of "References, not copies" below).

Three consequences, each load-bearing for caching:

- **A field read is a pure load.** Because stored fields hold
  already-evaluated values, reading one runs no user code and
  evaluates nothing — which is precisely what makes the per-object
  version counter (under "Changing a field is an effect") a
  *sufficient* dependency for cached results that read the field. If
  a field could hold an unevaluated expression, every read would be
  an evaluation whose outcome depends on the ambient world, and the
  version counter alone could not invalidate correctly. A stored
  value may still be *symbolic* (`t + 1` above): the read returns it
  as a value, and any further evaluation of it happens in the
  consumer, which records its own dependencies as usual — nothing is
  attributed to the read. Computed properties are the deliberate
  exception: their accessors run on each access.
- **RHS effects fire once, at the store.** Whatever effects the RHS
  carries — including `state` from constructions inside it — happen
  at assignment time, in B8's pinned order, and are never re-fired by
  later reads. This mirrors `Assign`'s storing-writer contract: a
  stored function value is stored, not applied.
- **Stored values may be shared, and identical stores may be
  elided.** The evaluated result can be an interned node (equal
  small-integer literals share one boxed value engine-wide) and may
  be aliased into other expressions and other objects' fields; that
  is safe because everything storable is immutable except objects,
  which alias by design. It also licenses a no-op guard: a store
  whose new value is the *identical node* as the current field value
  is observably nothing (immutability guarantees no content
  difference), so the version bump and state event may be skipped —
  the same identity-only no-op rule the binding machinery already
  applies to `Assign`.

### References, not copies

Binding an object to another name does not copy it; both names refer to
the same object:

```epsil
const d = MutableData(id: "1234", value: "foo")
const e = d
d.id = "0000"
e.id
// ➔ "0000" — d and e are the same object
```

The same holds for function arguments: the function receives the object
itself, not a copy, and can modify it:

```epsil
function rename(x: MutableData) {
  x.id = "XXXX"
}
rename(d)
d.id
// ➔ "XXXX"
```

### Every construction makes a new object

Two constructor calls make two different objects, even with identical
arguments:

```epsil
MutableData(id: "1", value: "x") == MutableData(id: "1", value: "x")
// ➔ False — two distinct objects whose contents happen to be equal
```

This is a real departure. Everywhere else in the engine, evaluating the
same expression twice produces interchangeable results — `3 + 4` is `7`
both times, and the engine freely reuses cached results because nothing
can tell the difference. With objects, something *can* tell the
difference (the two results answer `==` differently), so construction
is treated the way drawing a random number already is: **constructing
an object carries the `state` effect label** (introduced under
"Changing a field is an effect"), and the rest follows from the effects
system's standard contract — effect-labeled expressions are not served
from evaluation caches and are not folded as constants. On the
observation-vs-action axis, construction is an *action* (re-running it
is observable), like a draw and unlike a clock read. The engine's habit
of sharing one boxed value for equal literals never applies to objects.

The cache work this implies is **mandatory in-scope work, not
residue** (spec-review ruling 2026-08-13): missing a single cache
serves stale values after a store, so acceptance of B2/B3 requires
(a) a cache **inventory** covering at least evaluation-result caches,
lazy-collection and element memos, the effects and type caches,
simplify/rule caches, serialization/display caches, and compiled
artifacts; (b) an **object-store state event** in the event union
(today's union has none) and the per-entry representation of
object-version dependencies; and (c) an acceptance matrix asserting
the invariant: *no cache serves a value derived from an object field
without validating that object's version* (ruling B3).

### Equality

Throughout this section, `==` is the engine's `Equal` operator — the
**arithmetic-equality tier**, `.isEqual()`. That tier *evaluates* its
operands, compares numbers within the engine tolerance, and is
three-valued: an equation it cannot decide stays inert as a condition
(`x^2 == 4` evaluates to itself). It is a different question from `===`
(`Same`, `.isSame()` — structural, total, binding-blind) and from
`IdenticallyEqual` (`.isIdenticallyEqual()` — the prover: equal for
every value of the free variables). For objects, the `==` tier's answer
is reference identity, and it always decides — object comparisons are
never inert:

```epsil
let a = MutableData(id: "1", value: "x")
let b = MutableData(id: "1", value: "x")
let c = a
a == b   // ➔ False — different objects
a == c   // ➔ True  — same object
```

Why not compare contents? Because contents change. Two objects that are
equal by contents now can differ a moment later; "are these the same
object" is the only question whose answer stays true. Comparing contents
is a legitimate but *different* question, and if it is wanted it must be
an explicit, per-type opt-in (ruling B4, deferred — direction below).

**A possible `Equatable` protocol.** The natural opt-in shape is a
protocol supplying the comparison:

```epsil
protocol Equatable {
  function equals(self: Self, other: Self) pure -> boolean
}
```

The `pure` is load-bearing, not decoration (ruled 2026-08-13, on the
spec review's finding): it is a declared **ceiling** — the opt-in
contract form of "Changing a field is an effect" — so a conformer
whose `equals` mutates, draws, or touches a host capability is
rejected at conformance time. Without it, the derived-effects rule
would let a conformer silently give `==` arbitrary effects, and
nothing specifies how `Equal` — whose caching, folding, and
compilation all assume effect-free comparison — would carry them.
Equality is also the first showcase of what the opt-in ceiling is
*for*: a protocol author making a deliberate promise on behalf of all
conformers. (Reading fields of the operands is fine under `pure` —
field reads are label-free loads tracked by version counters, so a
contents-based `equals` is still honestly pure, merely
version-dependent.)

A conforming object type's `equals` would be consulted by the `==` tier
**only**, and only when **both operands are objects of the same
conforming object type**; every other combination *involving an
object* keeps reference identity — comparisons with no object operand
are entirely unaffected and keep today's `.isEqual()` value semantics
(two records still compare by contents). Hooking this tier is sound where hooking `===` is not: the
`==` tier already runs user code (it evaluates its operands) and is
already state-dependent, and the per-object version counters make a
cached `equals` verdict invalidate correctly when either operand is
stored to. The same-type-both-sides rule confines the laws the engine
cannot enforce (symmetry, transitivity are the conformer's contract,
like every protocol contract) and closes the asymmetric-dispatch trap
where `a == b` and `b == a` could reach different implementations.
`isIdenticallyEqual` simply defers to the same answer — there is nothing
to sample or prove about references. Not `Comparable`: that name is
reserved for a future *ordering* protocol, which would refine
`Equatable` (the standard-library shape users expect).

The real cost, and why B4 stays a ruling rather than a footnote: a
protocol-backed `True` is **time-varying** — two objects equal by
contents now can be unequal after the next store. Caching is covered by
the version counters, but anything that records an equality as a durable
*fact* — `assume(a == b)`, simplification rules that consult the `==`
tier mid-rewrite — must treat the verdict as state-dependent, never
eternal. B4's residue is an audit of those consumers, sibling to B3's
cache audit.

Engine note: absent an `Equatable` conformance, all of the engine's
comparison tiers (`isSame`, `isEqual`, `isIdenticallyEqual`) answer with
reference identity for objects — and `isSame` does so **unconditionally,
protocol or no protocol**: it is the strict, cheap check used internally
as a deduplication key, it must never run user code, and it must remain
an unconditional equivalence relation, which user-supplied code cannot
guarantee. No escape hatch exists at that tier, by design.

### Cycles

Because objects are references, they can end up referring to each other
in a loop:

```epsil
type Buddy = object{name: string, friend: type Buddy | string}
let alice = Buddy(name: "Alice", friend: "none")
let bob = Buddy(name: "Bob", friend: alice)
alice.friend = bob
// alice's friend is bob, and bob's friend is alice — a cycle
```

Every part of the engine that walks a value recursively — printing,
serializing, comparing contents, inspecting types — must now be prepared
to meet a value it has already visited, or it will loop forever. The
engine has an established pattern for this (cycle guards on
definition-following walks); what is new is that ordinary user *data*
can be cyclic, so the guards must extend to value walks.

### Lifetime

Objects need no new memory management. The engine runs on a JavaScript
host, and an object is an ordinary heap value there: it lives exactly
as long as something still refers to it — a variable in scope, a field
of another live object, a closure that captured it — and is reclaimed
by the host's garbage collector when nothing does. Cycles are not a
problem either: a tracing garbage collector (unlike reference counting)
reclaims two objects that only refer to each other.

Three consequences are worth pinning (ruling B12):

- **The engine must not secretly keep objects alive.** Engine-global
  machinery that remembers values — evaluation caches, dispatch caches,
  interned literals — must either exclude objects (B3 already excludes
  them from caching for correctness reasons) or hold them weakly.
  Otherwise an object constructed once in a notebook session would live
  until the engine is discarded, even after nothing in the program
  refers to it. A binding in the global scope does keep its object
  alive, of course — that is released by rebinding or forgetting the
  symbol.
- **An object belongs to one engine instance.** It cannot be
  serialized out (see "Serialization") and cannot be handed to a
  different engine; its identity is meaningful only within the engine
  that constructed it.
- **No destructors.** Nothing runs when an object is reclaimed, and v1
  offers no way to ask for that. If a future object ever holds an
  external resource (a file handle, a network connection), that is the
  effects/capability tier's problem (`docs/EFFECTS-MODEL.md`), not the
  object system's: reclaiming memory and releasing resources are
  different problems, and tying resource release to garbage collection
  is a classic mistake this proposal declines to make.

### Serialization

MathJSON has no way to express "these two places refer to the same
object", and no way at all to express a cycle. The posture (ruling B5,
direction settled 2026-08-13): **convert by default, marked; refuse on
request.**

Why refusal cannot be the default — the reasoning matters because an
earlier draft of this section had it the other way: refusal here is
necessarily **subexpression-local**, following the engine's
errors-as-values convention — the object's position serializes as an
error expression and the rest serializes normally; the call does not
throw. (Throwing was considered and rejected: serialization is
pervasive — `.json`, display paths, debug tooling — and must not
throw.) A non-throwing refusal is therefore exactly as *silent* at the
call site as conversion is — and it **destroys the contents outright**,
where conversion preserves them. A save made under refusal loses the
object's data irrecoverably: by the time someone notices the error
node in a stored artifact, the live object may be gone. Between two
equally silent defaults, the one that keeps the data wins.

**The conversion is `DictionaryFrom`.** The engine already ships a
conversion family — `ListFrom`, `SetFrom`, `TupleFrom`,
`DictionaryFrom(collection of pairs)` (`library/collections.ts`) — and
the in-engine conversion is a new arm on that family, not a new
operator: `DictionaryFrom(object)` returns an immutable record of the
object's current contents. It is both the operation a program calls
directly and the single mechanism the serializer default (below) rides
on.

(**Amended 2026-08-15**: every sentence above said `RecordFrom` until
that operator was deleted. It declared `(collection) -> record` but
returned an inert `Record(…)` application with type `unknown`, because
`Record` has no operator definition anywhere in the engine, so its
declared result type lied. `DictionaryFrom` already returns exactly
what it promised: a dictionary value whose type derives as `record{…}`
when every key is a bare identifier — record-ness is derived from the
value rather than carried by a separate representation, which is what
made `RecordFrom` redundant rather than merely broken. See the
`RecordFrom` entry in `ROADMAP.md`. The plumbing note stands with the
new name: the shipped handler's signature is `(collection) -> …` and
its evaluate begins with an `isCollection` guard — and objects are
deliberately not collections — so the arm needs the signature widened
to `collection | object` with the object branch dispatched ahead of
that guard. Phase 1's serialization walk already emits the `Dictionary`
operator form for the same reason.)

(`Snapshot` was
considered as a name and rejected: the family already covers the
meaning, and the point-in-time detachment it would advertise is implied
by the result being an immutable record.) Its semantics:

- **Deep, necessarily.** A shallow record whose fields still held live
  object references would be neither detached nor serializable — it
  would not solve the problem the operator exists for. The walk
  converts every object it meets, wherever it sits, including inside
  lists and records held in fields.
- **Stored fields only, and the walk is structural — never
  enumerative.** Because a store writes the evaluated value (see "A
  store writes the evaluated value"), field reads are pure loads; and
  the walk traverses values as **expression trees**, never by
  enumerating collection elements. That distinction is what makes the
  guarantees real (the spec review caught the gap): a stored field can
  legitimately hold a *lazy or non-finite* collection — a store
  evaluates its RHS, but evaluation keeps lazy collections lazy
  (`Append([1,2], 3)` stays an `Append` node; `Repeat(0, ∞)` is an
  evaluated value) — and enumerating one would run callbacks or never
  finish. The walk instead treats a lazy node like any other
  expression: its *recipe* serializes as-is (MathJSON has always
  represented unevaluated forms), its operands are walked
  structurally, and an object reference found in an operand position
  converts like any other position. So the whole walk executes no
  user code, is atomic — nothing can mutate mid-walk — and terminates
  on finite expression trees, which all values are. Two deliberate
  exclusions: computed properties (their accessors are user code —
  `DictionaryFrom` captures the stored layout), and, in v1, a
  function-literal value whose *captured environment* cannot be
  structurally verified object-free — that position declines with an
  error marker rather than guessing (captured scopes are not ordinary
  operands).
- **A read, not an action.** `DictionaryFrom(p)` carries no `state` label —
  it observes. It records version-counter dependencies on every object
  it reads, so a cached result containing a snapshot invalidates
  correctly when any snapshotted object is later stored to.
- **Cycles become `CircularReference` markers.** A true back-edge — an
  object already on the current walk path — serializes as
  `["CircularReference", n]`, where `n` counts how many levels up the
  ancestor chain the cycle points; an optional third operand names the
  nominal type of the object referred back to:
  `["CircularReference", 2, "Buddy"]`. The marker is inert data, not an
  error — the caller asked for the snapshot, so a cycle is not a
  failure of the request — and the depth-plus-type encoding is
  loss-free: a future inverse (`ObjectFrom`, not proposed here) could
  reconstruct the loop. The walker emits the type operand (it knows the
  type at the back-edge for free); the shape remains valid without it.
  The back-edge guard is exactly the value-walk cycle guard the
  "Cycles" section mandates — `DictionaryFrom` is its first named consumer.
- **Two documented losses.** Sharing: a shared but acyclic reference (a
  cross-edge, not a back-edge) has a perfectly good tree representation
  and is simply duplicated — two references to one object come back as
  two unrelated records. Nominal identity: records are structural, so
  `DictionaryFrom` returns a plain `record{firstName: string, …}` — the
  `Person`-ness is gone from the *value*. In `DictionaryFrom`'s own result
  the type name survives only in `CircularReference` markers; the
  serializer route below does better.

**`toMathJSON()` converts by default.** The serializer gains an option
(spelling open, e.g. `objects: 'record' | 'reject'`, default
`'record'`). Under the default, each object position serializes as the
record `DictionaryFrom` would produce, **wrapped in a dedicated `Object`
head carrying the object's nominal type name**:

```json
["Object", ["Dictionary", ["KeyValuePair", {"str": "firstName"}, "'Alan'"], …], "'Person'"]
```

*(Amended 2026-08-14, during Phase 1.* An earlier draft of this line
wrote the body as `["Record", ["Tuple", …], …]`. There is no `Record`
operator in the engine: such a payload boxes to an inert application
whose type is `unknown`, which would make this wrapper's own contract —
"its static type is the wrapped record's type" — vacuous. `Dictionary`
is a real operator whose boxed value **derives** a `record{…}` type
from its identifier keys, so the reloaded snapshot is a genuine
record-typed value. This is the same fact that made
`RecordFrom` redundant, and it was deleted for it on 2026-08-15; see
the `RecordFrom` entry in `ROADMAP.md`. The `…From` arm named below is
therefore `DictionaryFrom`'s.)*

An earlier revision used a `Typed` ascription wrapper here, and the
spec review killed it: `Typed` is *asserted* ascription — its type
handler reports the ascribed type — so a reloaded snapshot would have
been **statically** a `Person` (an object type) while the value is a
record, admitting object-only dispatch and property stores that then
fail or corrupt at runtime. The `Object` head is not an ascription:
its static type is the wrapped **record's** type, its evaluation is
transparent (it yields the record), and the type-name operand is
provenance data, nothing more. Reconstruction is deliberately NOT its
evaluation semantics — a snapshot must never silently mint a fresh
object on evaluate; if reconstruction is ever wanted, an explicit
operation (`ObjectFrom(snapshot)`, future) can consume the same form,
which carries everything it would need (layout from the record, type
from the name, cycle topology from the depth-carrying markers). The
wrapper keeps a *default* conversion honest: the artifact declares, at
every converted position, that an object of that nominal type stood
here — a consumer that must not accept snapshots can detect them and
refuse at import. Constraints pinned now: **one walk, one mechanism**
— the record inside the wrapper is byte-identical to explicit
`DictionaryFrom` output, the serializer only adds the `Object` wrapper —
and it is a **one-way door**: the output parses back as records
(wrapped in provenance), never objects; identity, sharing, and
conformances do not survive.

**`objects: 'reject'` is the strict opt-in** for consumers that would
rather have a hole than a snapshot — a wire protocol whose peer must
never mistake a detached copy for the live object. Each object position
then serializes as a subexpression-local
`object-serialization-unsupported` error expression and the rest
serializes normally. Two costs of the *default* are worth opting out
over, and are documented rather than hidden: a reloaded snapshot is a
**semantic imposter** — a record, so `==` becomes contents comparison
and property stores fail `immutable-value-assignment`, far from the
save that caused it — and shared acyclic structure **duplicates
multiplicatively** (a diamond-shaped reference graph of depth `n`
expands toward `2^n` record copies; only true cycles are collapsed
into markers). Displays (`toString()`, LaTeX) need no option: they
were never round-trippable, and simply show contents.

### Changing a field is an effect

A function that changes a field of one of its arguments does something
its caller can observe beyond the returned value. This proposal
introduces a dedicated effect label for it: **`state`** — the
expression creates or mutates object state. Reusing the existing
`scope` label was considered and rejected: `docs/EFFECTS-MODEL.md`
defines `scope` as mutation of a *binding* on the ambient scope chain
(`Assign`, `Declare`), and its confinement and dominance analysis is
written entirely in those terms — a heap store through a reference is a
different class of write, and stretching the definition would silently
invalidate that analysis. This is also a deliberate, argued reversal
of `docs/EFFECTS-MODEL.md`'s "Examined and deferred (v6, 2026-08-08)"
disposition, which deferred a heap-mutation label (`mutable`) as
"probably never a label" because no consumer could tell it apart from
`scope` on any metadata axis. The distinguishing consumers exist now:
the B1 mutability gate keys on the label, per-object version counters
give it an invalidation channel distinct from scope generations, and
B3's cache exclusion consumes it — the exact admission criterion the
v6 note said was missing (see "Changes to shipped documents", item
8). (The name is ruled — `state`, not `mutate` or `mutating`:
construction also carries the label and creates state while mutating
nothing, and the label table's names are nouns for the state class
touched; see B2.) Three consequences:

- **Setters get `state` automatically, at both levels — nobody writes
  it.** At the protocol level, a `readwrite` property requirement
  *implies* `state` on its setter side with no spelled label (which is
  why the mutability gate keys on "has a `readwrite` property" as its
  own clause, beside "declares `state`": the property spelling is the
  state declaration for stores). At the implementation level, the
  implicit field-backed setter carries `state` by construction — every
  store goes through the single emission point — and an explicit `set`
  accessor goes through ordinary body inference like any function
  (honestly: a computed setter that does not actually store infers
  purer than the ceiling, and that is fine). Object *construction*
  carries `state` too (previous section).
- **Requirements do not anticipate their conformers' effects: a
  dispatcher's effects are derived by default; a declared specifier is
  an opt-in ceiling.** An *implementation* may leave its specifier
  bare — the shipped inferred-effects model reads its labels from the
  body. A *requirement* with a bare specifier is not thereby pure: a
  protocol function is not an opaque declaration but a dispatcher over
  an open, enumerable-at-any-moment set of conforming bodies, and the
  shipped provenance rule — "what a bare arrow asserts depends on
  whose it is" (`docs/EFFECTS-MODEL.md`, "The default: bare `->`
  means pure") — gains a third class: on a **dispatcher** the slot is
  derived, the **union of the inferred effects of the registered
  conforming implementations**, exactly as on a defined function it
  is derived from the one body. This is precision, not pessimism:
  while every conformer of a bare requirement is pure, calls through
  it are pure — cacheable, confinable, compile-eligible; the first
  mutating conformance widens the union to `state`, a drawing one to
  `state random`, and dependents re-derive. Live derivation is sound
  here where it would not be in a batch compiler because effects are
  already an invalidation-tracked quantity in this engine: reassigning
  an ordinary function re-derives its effects and invalidates
  dependents through the callable axis, and conformance registration
  is a registry state event (Appendix A, "Registry changes are state
  events") — the union rides the same machinery. (Implementation
  note: the effects cache's key must include the conformance registry
  among its axes.) Three consequences, and two rejected designs:
  - A requirement *may* declare a specifier, and the declaration is a
    **ceiling**: conformers may be purer, never more effectful
    (Appendix A's signature matching), and callers may rely on the
    bound durably — `pure` is the strongest such promise, and a
    declared `state` is also how an author makes a propertyless
    protocol object-only on purpose (the B1 gate keys on *declared*
    effects). A rejected conformance's `protocol-signature-mismatch`
    diagnostic must name the exceeded label and point at the ceiling
    as a possible fix site.
  - Widening can falsify a *declared* contract downstream: if `f` is
    annotated `pure` and calls `birthday`, registering the first
    drawing conformer makes the union include `random` and `f`'s
    annotation false. The mechanism is specified, not assumed (the
    spec review found the earlier phrasing gestured at machinery
    that does not exist): the engine keeps a **registry of
    declared-effect contracts** — the functions carrying an explicit
    specifier, a *small* set by construction, since bare-means-
    inferred is the default and annotations are deliberate acts.
    After a conformance registers (and its state event invalidates
    the effects caches), the conformance statement **re-derives the
    effect set of each registered contract-holder** — re-derivation
    walks bodies and consults callee unions, so dependency is
    naturally transitive, and the work is the ordinary cached
    derivation, recomputed only where invalidated. Any contract now
    exceeded **rejects the conformance statement**
    (`conformance-widens-declared-contract`, naming every violated
    dependent and the exceeding labels) — blocked, not merely
    flagged, the same polarity as an `Assign` that violates a
    declared type: the statement that would falsify a standing
    contract is the one that errors, and the remedy is explicit
    (widen or remove the dependent's annotation, or don't conform).
  - A serialized dispatcher signature records the union **as of
    serialization** — a snapshot, not a contract, consistent with
    serialization being resolve-only.
  - *Rejected: bare-means-pure ceilings on requirements* (an earlier
    draft of this section). Requirements would have had to anticipate
    every capability any future conformer might need (`random`,
    `network`, …) — impractical, and the checked-exceptions social
    failure follows: authors defensively declare everything, or
    `any`, and the label carries no information.
  - *Rejected: `state` by default on bare requirements.* It collides
    with the B1 gate (every protocol with an unannotated function
    member would become object-only — `Equatable`'s bare `equals`
    would gate records out) and silently pessimizes pure members.
    Derivation subsumes both defaults: it yields `state` exactly when
    some conformer actually mutates. (Swift is no precedent in either
    direction: its `mutating` covers value types only and classes
    mutate keyword-free — affordable there because nothing in Swift's
    compiler consumes effect information, where this engine's caching
    and confinement do.)
- Landing the label amends `docs/EFFECTS-MODEL.md` (see "Changes to
  shipped documents"): the label table gains `state`, and the
  confinement analysis gains a note that it does not apply to `state`
  in v1 — no escape analysis for objects; every store and construction
  emits.

Writes are only half the caching story; **reads** need their own
answer — and for a stored field, that answer is not a label, on two
grounds. The precedent: the effects model's principle is that a read
goes label-free exactly when the engine has a **precise invalidation
channel** for the state being read — "reads of non-local scope are not
an effect" (`docs/EFFECTS-MODEL.md`), because generation guards and
symbol-dependency tracking already carry the consequence
per-expression, where a label would infect essentially every arrow
while carrying no information. Reads of *host* state — the clock, the
environment, the filesystem — **are** labeled (`time`, `environment`,
`fs_read`), precisely because no invalidation channel can exist for
the outside world. The principled ground, new with this appendix: a
stored-field read runs no code at all — stores write evaluated values
(see "A store writes the evaluated value"), so a read is a pure load,
and there is nothing to label *even in principle*. (Computed
properties are the exception on both counts: their accessors run user
code, and a computed read carries whatever labels the accessor's body
infers.) Stored-field reads are therefore the second member of the
scope-read category, with their own channel: every object carries a
**version counter**, bumped on each field store. An evaluation whose result is cached records, *in that
cache entry*, a dependency on the counters of the objects it read —
the same way it records a generation dependency when it reads a
global binding today. The dependency belongs to the cache entry,
never to the value read: a field read yields an immutable value (or a
reference), and once stored elsewhere that value carries nothing with
it — "A store writes the evaluated value" cuts the chain at every
store, for fields exactly as for bindings. A cached result that read
`p.age` is invalidated by the next store to `p` — not by stores to
unrelated objects, and not retroactively: invalidation only means the
memo can no longer stand in for a fresh evaluation; the value it
produced stays a perfectly good value. The counters compose at
per-object granularity through reference-valued fields: a cached
`p.friend` depends only on `p`'s counter — the result is a reference,
and it is still the right reference whatever the friend's own fields
do — while a cached `p.friend.name` depends on both objects'
counters, one per object read through on the way. Each store also
registers a state event through the engine's event machinery (Appendix
A, "Registry changes are state events"); since every store goes through
one operation, both the version bump and the event have a single
emission point.

### No subtyping between object types

Object types are unrelated to each other, even when their shapes look
compatible. To see why the flexibility records enjoy would be unsound
here, suppose it were allowed:

```epsil
type Counter = object{count: integer}
type Gauge   = object{count: number}

let c: Counter = Counter(count: 1)
let g: Gauge = c        // suppose this were allowed…
g.count = 1.5           // …then this is fine for a Gauge…
c.count                 // …and the Counter now holds 1.5 — its type lied
```

With immutable records the first step would be harmless, because nobody
can write `1.5` into anything — which is precisely why records get to
have subtyping and objects do not. Code that should work across several
object types says so with a protocol, which is also the only
relationship this appendix needs.

### Generic object types

Parameterized object declarations are supported, riding the shipped
parameterized-nominal machinery (§1, N1–N12), with one new rule for the
variance walker: **a stored field is an invariant position**. A type
variable that occurs in a stored field verifies only as `inout`;
declaring it `out` or `in` is rejected. The unsoundness this blocks is
the parameterized twin of the Counter/Gauge example:

```epsil
type Cell<inout T> = object{value: T}

// If `out T` were accepted, Cell<integer> <: Cell<number> would hold:
let a: Cell<integer> = Cell(value: 1)
let b: Cell<number> = a      // …this upcast would then be allowed…
b.value = 1.5                // …and the Cell<integer> now holds 1.5
```

A variable that occurs only in *computed* property signatures is not a
stored field and keeps the ordinary variance rules. (Ruling B13.)

### Ref cells and mutable collections

An earlier design discussion considered a general **ref cell** — the
ML-style `ref<T>`, a single mutable slot — as the language's mutability
primitive. That idea is not dropped; it is subsumed. A ref cell is
exactly a one-field object, expressible in this appendix's machinery
as:

```epsil
type Ref<inout T> = object{value: T}
```

— the identical shape to the `Cell<inout T>` example under "Generic
object types". Every piece of engine work a dedicated ref mechanism
would need — reference identity, the `state` label, per-object version
counters, serialization refusal, the B12 lifetime rules — is the same
work objects already require, so a separate primitive would buy
nothing. The direction of derivation matters too: with objects as the
primitive, `Ref<T>` is one declaration; with ref as the primitive,
mutable records come out as either ref-of-record (stores replace the
whole record, so no field-granular writes and no field-backed property
satisfaction) or record-of-refs (every field read is a deref, and the
"stored field satisfies a `readwrite` property" rule collapses). Once
B13 lands, the library may ship `Ref<T>` as a convenience type; until
then, `type Counter = object{count: integer}` is the idiom for a
mutable scalar.

**`list` stays immutable forever; `array<T>` is the designated
mutable counterpart (revised 2026-08-13).** The two halves of that
sentence have different grounds, and an earlier draft of this section
conflated them.

Making `list` *itself* mutable is permanently off the table: the
engine shares list nodes structurally — subexpression nodes are reused
across parents, equal literals are interned — so a write through one
reference would be visible through structures that never opted into
sharing, the same "permission without uniqueness" hole that led to
deferring the `inout` parameter mode (`docs/EFFECTS-MODEL.md`,
"Priority ruling 2026-08-08").

But that argument says nothing about a **new** type, any more than it
argued against `object` on behalf of records. An `array<T>` — a
distinct, unrelated type born with identity, opt-in, never interned,
excluded from value-sharing machinery — avoids the hole exactly the
way objects do. It is the same design axis applied to the sequence
column: immutable / structural / broadcasts (`list`, `record`) versus
mutable / identity / atomic (`array`, `object`) — one distinction, two
instances, which is what keeps the pair learnable rather than trappy.
An earlier draft also called `array` "a large project"; this appendix
has since dismantled most of that estimate, because nearly everything
an array needs is object machinery it inherits: reference identity and
identity `==` (B4's logic), `state` on stores and construction with a
per-array version counter and the pure-load read story (verbatim),
lifetime (B12), cache exclusion (B3), cycles (arrays can now form
them), and serialization via the `…From` family (`ListFrom(array)` as
the snapshot arm, the `toMathJSON` default wrapping in the `Object`
provenance head,
`CircularReference` markers). Even the element-type rule is a
corollary: every array slot is a readwrite position, so `array<T>` is
**invariant** in `T` and array types have no subtyping among
themselves — B13's stored-field rule applied to slots. (An earlier
text of this paragraph let an implementation hold an array as
`object{items: list<T>}`; the storage is now flat, see the amendments
below.)

**The forcing function is algorithmic code.** A sort — or a sieve, a
partition, a dynamic-programming table, a Fisher–Yates shuffle — is
index manipulation in a loop, and it needs two things no idiom
provides: a **guaranteed O(1) indexed store**, and a per-operation
spelling a human will write. The interim idiom (below) fails the
first as a matter of principle, not tuning: its whole-field store is
O(1) only when the opportunistic uniqueness analysis fires, so the
algorithm's *complexity class* depends on an invisible optimization —
quicksort quadratic or not by luck. An asymptotic guarantee has to be
semantics, and `a[i] = v` on an array is that semantics.

`array` is deliberately **not part of this appendix's v1**: it rides
the object machinery, so it lands after it, as a follow-on with its
own short ruling list —

> **Amended 2026-11-25.** The specification of `array` is
> `docs/plans/2026-11-25-mutable-arrays-spec.md`, approved by the user
> on that date. It is normative for arrays, and it replaces five points
> of the list below (its section 17 quotes them):
>
> - **Storage.** The cell type selects flat storage: a typed array of
>   JavaScript for a bounded integer type, for `real` and for a tuple of
>   four bytes, and evaluated expressions otherwise. `ArrayFrom` of a
>   list and `ListFrom` of an array are O(n) copies, not the O(1) wraps
>   of "Construction" below, and a store never copies.
> - **Construction.** `ArrayFrom(xs, type)` takes the cell type as a
>   second operand.
> - **Collection integration and effect-directed traversal** are a later
>   stage: in the first version an array is not a `collection`, and a
>   program takes `ListFrom(a)`.
> - **Compilation.** A shader reads an array input (see B9 below); the
>   other object rules hold.
> - **Exchange.** `Swap(a, b)` exchanges the cells of two arrays.

- **Collection integration.** `array` should be a `collection`
  (enumerable, `at`, `count` — each read recording a version
  dependency), but **not broadcastable** (lean): `a + 1` on a live
  mutable reference is a stale-able result with murky provenance;
  `ListFrom(a) + 1` says what it means. The collection protocol gains
  an **`isMutable` facet** (sibling to `isIndexedCollection`), so the
  fork below is written once against the facet, not against the
  `array` type — any later mutable collection rides it.
- **Effect-directed traversal.** Iteration-during-mutation does not
  need one blanket rule; the effects system already knows which
  callbacks can mutate, so the collection operators (`Map`, `Filter`,
  `Reduce`, …) fork on `isMutable` **and the callback's effect set**:
  a callback whose effects lack `state` cannot mutate any object —
  iteration is single-threaded, so nothing can change mid-traversal —
  and the operator runs **live, zero-copy**; a callback carrying
  `state` gets a **shallow membership snapshot at entry** — the
  array's interior persistent list of *element references*, an O(1)
  grab — so the operator visits a deterministic element sequence
  rather than an ordering-dependent view of a shifting one. Shallow
  is load-bearing (the spec review caught the conflict): a *deep*
  snapshot would detach `array<Person>` elements into records, and
  the callback is typed `(p: Person) -> …` — deep detachment is the
  serialization walk's job, never the traversal's. Consequences,
  stated rather than implied: the callback receives the live element
  references, so a callback that mutates an element's *fields* is
  visible in the original (reference semantics, as everywhere);
  what the snapshot pins is only *which elements* are visited —
  element-slot stores and `Push`/`RemoveAt` during traversal affect
  the array but not the visit sequence. (Operators over immutable
  collections are unaffected — the fork exists only where
  `isMutable` is set.) Raw enumeration outside an operator's control
  (`each()`) keeps the blunt rule: pin the version at start, fault on
  change. Caveat, same as the mutability gate's: `state` is coarse in
  v1 — a callback that only *constructs* objects, or mutates an
  unrelated one, takes the snapshot path unnecessarily; per-argument
  effect precision is the recorded refinement that would sharpen the
  fork. Results stay immutable: `Map(f, array)` yields a `list`
  (`ArrayFrom` converts back when wanted).
- **Growth and mutation API.** `a[i] = v` as a primitive indexed
  store, plus in-place `Push`/`Pop`/`Insert`/`RemoveAt` — every one
  carrying `state`, with `count` version-dependent.
- **Construction.** `[1, 2, 3]` stays a list literal; the one
  constructor is **`ArrayFrom(xs)`** — the `…From` family grows the
  inverse arm, and there is deliberately no variadic `Array(…)`
  beside it. A variadic constructor would be redundant
  (`Array(1, 2, 3)` and `ArrayFrom([1, 2, 3])` would build equal
  fresh arrays — never `===`, construction is a fresh identity every
  time) and it is the home of JavaScript's arity trap: `Array(3)`
  must mean either "length 3" or "one element, 3", and both are
  common intents. With `ArrayFrom` the elements arrive as a
  collection and arity never signifies; a sized fill is
  `ArrayFrom(Repeat(0, n))`. No array literal syntax in v1 either:
  two bracket spellings for two subtly different types is a footgun.
  Source domain, per collection class — the O(1) claim is not
  universal (spec-review finding): a **materialized `list`** wraps in
  O(1) as the interior, the copy paid lazily at the first store, when
  the uniqueness analysis sees the interior shared with the caller's
  list; any **other finite collection** (a set, a range, a lazy map)
  materializes in O(n); a **non-finite or unknown-length source stays
  inert**, the same decline posture the shipped `ListFrom` takes —
  an array is finite indexed storage. Every successful construction
  is a fresh identity, `state`-labeled like object construction. And
  `ListFrom(a)` is O(1) whenever the element type contains no mutable
  types (the whole algorithmic case, `array<number>`): the interior
  *is* an immutable list, so the snapshot is handing it out, and the
  array's next store pays the one copy. Only an element type that can
  contain objects or arrays forces `ListFrom` onto the deep walk
  (`DictionaryFrom`'s detachment rule), and that is statically knowable
  from `T` — the fast path is a type check, not a scan.
- **Compilation.** JS arrays have native reference semantics;
  the GPU target and the engine⇄compiled result boundary follow the
  object rules (B9).

Until then, the interim idiom is a list inside an object:

```epsil
type MutList<inout T> = object{items: list<T>}

let ml = MutList(items: [1, 2, 3])
let other = ml                    // same object
ml.items = Append(ml.items, 4)
other.items                       // ➔ [1, 2, 3, 4] — sharing observed
```

The interior `list` stays immutable — the store rebinds the field —
and composes with the copy-elision tier when the interior reference
is unshared. It covers *shared state*; per the forcing-function
argument above, it is not a substitute for `array` where asymptotics
or per-swap ergonomics matter.

### Deferred: indexed stores through a computed accessor

`array` makes `a[i] = v` a *primitive* store on the built-in type. The
general form — a **subscript accessor** on object types, a `get`/`set`
pair addressed by index rather than by property name, with the setter
carrying `state` (the Swift `subscript` / Python `__setitem__`
analogue, which would also give `MutList`-style wrappers an indexed
spelling) — stays deferred: it needs its own surface-syntax design
and a protocol-requirement story (can a protocol require a
subscript?), and neither the object core nor `array` depends on it.

### The rest of the system

- **Broadcast**: an object is a single value; it is never iterated into
  or broadcast over (the same atomicity ruling as sum values).
- **Compilation**: JavaScript has native reference
  semantics, so objects compile naturally there. The GPU target has no
  references and declines, fail-closed like its other capability gates
  (amended 2026-11-25 for arrays: a shader reads an array input as a
  texture and declines every write,
  `docs/plans/2026-11-25-mutable-arrays-spec.md`, section 11).
  At the engine⇄compiled boundary, the tagged-sum rule of §3 is
  mirrored: object-typed *parameters* into a compiled unit are
  supported; object-typed unit *results* decline in v1 (ruling B9).
- **Where `object` sits in the type lattice** (ruling B6, ruled
  2026-08-13): bare `object` is a usable type meaning "any object",
  and it is **disjoint from `record`**, sitting beside it in the
  lattice — sibling categories, one immutable/structural, one
  mutable/nominal. A bare-`object` supertype does not contradict "No
  subtyping between object types": it relates every object type to
  one common bound, never to a sibling — the same shape as
  `collection` membership, and like it a deliberate carve-out from
  nominal opacity, not a general rule change.
- **Trust model**: objects raise the stakes of the open host-trust
  ruling (§7 item 6(g)) — a protocol property getter can now *mutate*
  any reachable object as a side effect of an ordinary-looking field
  read, where today it can only compute a value. The 6(g) decision
  should be made with objects in mind.
- **Property-name resolution**: stored fields and protocol properties
  share one namespace via the satisfied-by-a-field rule above, and the
  qualified form `p.(Protocol.name)` remains available for conflicts
  between protocols. The dictionary-key precedence rule (P46) is not
  implicated: objects are not dictionaries.

### Access Control

The fields of an `object` have an access tag: `public` or `private`. If not
specified, the field is `private`.

A `private` field can only be accessed by a function in the implementation of a
protocol for that object. Otherwise, it emits an error diagnostic during static
analysis.

```epsil
protocol Shape {
  readonly area: string
}
type Circle = object{
    radius: number
    public center: tuple<number, number>
}
type Circle is Shape {
  get area(self: Self) {
    Pi * self.radius^2
  }
}

const ce = Circle(radius: 2, center: (0, 0))
print(ce.area)      // ok
c.center = (1, 1)   // ok
print(ce.radius)    // error: the `radius` property of Circle is private
```

### Deferred: deriving the shape from the protocol

It is tempting to skip the field list and let the protocol supply it:

```epsil
type Person = object is Identifiable   // shape derived from the protocol?
```

Deferred, because two problems need solving first:

1. **Protocol replacement.** Re-running a `protocol` statement replaces
   the protocol (Appendix A, "Scope and lifecycle"). If the protocol
   defines the storage shape, replacing it changes the layout of every
   derived conformer — and objects constructed before the replacement
   still have the old shape.
2. **Multiple protocols.** Implementation blocks are per-protocol and
   may arrive in later statements or later notebook cells, so a shape
   derived from "all properties not covered by an accessor" is not known
   until every block has been seen — but the constructor may be called
   in between.
(A third problem a positional constructor would have had — parameter
order coming from protocol member order, so that reordering the
protocol's members silently breaks every construction call — does not
arise: constructor arguments are named and order-free; see Appendix C.)

Neither problem is fatal (freeze the shape at declaration time), but
each needs its own ruling, and an explicit field list has neither
problem — so v1 requires the explicit list.

The explicit list has a real cost, recorded here as the standing
motivation to revisit: the author must **replicate, name for name and
type for type, the property list the protocol already declares** —
`Person` restates four of `Identifiable`'s five properties as fields.
Replication drift is at least caught loudly rather than silently (a
missing or mistyped field leaves the conformance incomplete, via
`protocol-implementation-missing` / `protocol-signature-mismatch`), so
the duplication is checked — but the ergonomics cost is real, and it is
why the derived-shape idea stays on the table rather than being
rejected: once the two blockers above get their rulings, synthesis (or
a lighter sugar over it) should be re-examined.

One thing this proposal deliberately does **not** change: bare
`type Person is Identifiable` (without `= object`) keeps its shipped
meaning — a conformance declaration for an *existing* type, with
`protocol-target-unknown` when no such type exists. If that spelling
could also declare a new type, a typo in a type name would silently mint
a fresh object type instead of being caught.

### Decision record

The prose sections above are the normative content; this record is an
index of the appendix's decisions — their status and where each lives
— kept so the `B<n>` cross-references (here, in Appendix A, and in
§7) stay resolvable. It deliberately restates nothing: the spec
review of 2026-08-13 caught this list drifting from the prose twice,
which is what a parallel normative list does. (The heading was
"Rulings needed" while the decisions were open; the appendix was
**ratified as a whole 2026-08-13**, with B4 remaining a recorded
deferral by design.)

- **B1 — the mutability gate.** Specified; see "Which types can
  conform" (declared-`state`/`readwrite` predicate; bare requirements
  never gate).
- **B2 — the `state` effect.** Settled; name ruled 2026-08-13. See
  "Changing a field is an effect" (label semantics, the name
  rationale, derived dispatcher effects with opt-in ceilings, the v6
  `mutable`-disposition reconciliation).
- **B3 — construction is observable.** Specified, including the
  mandatory cache inventory and acceptance matrix (promoted from
  residue 2026-08-13); see "Every construction makes a new object".
- **B4 — custom equality.** Deferred; direction set 2026-08-13
  (`Equatable`, `pure` ceiling). See "Equality". Residue before
  ruling: the time-varying-verdict audit of `assume`/rule consumers.
- **B5 — serialization.** Direction settled 2026-08-13 (convert by
  default under the `Object` head; refuse on request). See
  "Serialization". Remaining bikeshed: the serializer option's
  spelling.
- **B6 — lattice placement.** Ruled 2026-08-13 (bare `object` as
  "any object"; disjoint from `record`, sitting beside it); see "The
  rest of the system".
- **B7 — initialization.** Ruled for v1 (constructors take every
  stored field); see "Declaring an object type".
- **B8 — evaluation order.** Pinned; see the note under "Objects and
  protocols" (left-to-right wherever operands evaluate; compiled
  targets preserve or decline). Audited 2026-08-15 with two ruled
  qualifications, recorded there: commutative operators evaluate in
  canonical (unspecified) order; named arguments in declaration order.
- **B9 — compile boundary.** Ruled (parameters in, results decline,
  GPU declines); see "The rest of the system". Amended 2026-11-25 for
  arrays: a GLSL program reads an array input.
- **B10 — the Appendix A amendments.** See "Changes to shipped
  documents" below.
- **B11 — named constructors.** Ruled (named arguments required;
  Appendix C shipped 2026-08-12); see "Declaring an object type".
- **B12 — lifetime.** Ruled (host GC; caches must not retain; no
  destructors); see "Lifetime".
- **B13 — generic object types.** Ruled (stored fields are invariant
  positions); see "Generic object types".

### Changes to shipped documents when this lands

To Appendix A (items 1–5 APPLIED 2026-08-16, with the store):

1. **"Properties"** — the property-assignment paragraph (rebinding
   sugar, `property-assignment-target-invalid`) is replaced: assignment
   is a store, legal only on objects; on records and other immutable
   values it emits `immutable-value-assignment`; non-variable targets
   become legal when they evaluate to objects. The `Person`/`Nameable`
   example becomes an object-backed example.
2. **"Property implementations" and the completeness check** are
   amended for field-backed satisfaction: a stored field of the right
   name and type satisfies a property requirement with no accessor
   written (rules under "Objects and protocols"); an accessor alongside
   a same-named field is `object-property-conflict`; the completeness
   diagnostics account for both. The earlier **"Properties"** section
   carries the same claim in a second place — "getter and setter
   functions, which must be implemented by the conforming type" — and
   that sentence is amended too, or field-backed satisfaction would
   land beside a sentence flatly contradicting it.
3. **§7 item 6(b)** (property assignment as rebinding sugar) is
   superseded by B10.
4. **"Signature matching"** is unchanged as a rule, but is scoped by
   "Changing a field is an effect": its purer-never-more-effectful
   check applies only to requirements that *declare* an effect
   specifier (an opt-in ceiling). A bare requirement imposes no effect
   bound — the dispatcher's effects are derived from the registered
   conformers instead.
5. **The mutability gate is a breaking change**: a shipped record-backed
   conformance to a protocol with `readwrite` properties (Appendix A's
   original `Person`/`Nameable` example was one) becomes illegal —
   revalidation emits `protocol-requires-object`. Migration is
   mechanical: redeclare the type as `object{…}` with the same fields.
   Deliberate, not collateral: the rebinding lowering those
   conformances relied on only ever worked for variable-rooted access.

To `docs/EFFECTS-MODEL.md`:

6. The label table gains **`state`** (creates or mutates object state;
   impure; an *action* on the observation-vs-action axis; no frame
   protocol; not handler-backed), and the confinement analysis gains a
   note that it does not apply to `state` in v1 — no escape analysis
   for objects; every store and construction emits.
7. The closed, versioned `<label>` production in "Grammar and AST"
   gains `state` — a spellable specifier is required for declared
   ceilings — and, per that section's own policy, adding a label is a
   minor-version event.
8. The "Examined and deferred (v6, 2026-08-08)" note — which deferred
   a heap-mutation label (`mutable`) as "probably never a label"
   because it collided with `scope` on every metadata axis and no
   consumer told the two surfaces apart — gains a resolution
   paragraph: `state` is that label, admitted now because the
   distinguishing consumers the v6 note found missing exist — the B1
   mutability gate keys on it, per-object version counters give it an
   invalidation channel distinct from scope generations, and B3's
   cache exclusion consumes it. The reversal is deliberate and argued,
   not a silent re-litigation.

## Appendix C: Named arguments

> Status: **shipped 2026-08-12**. The prose below is the spec — every
> decided behavior is stated where it applies. The decisions behind it
> (C1–C6, the proposal's open questions, ratified 2026-08-12; R1–R5,
> decisions that surfaced during implementation, ratified 2026-08-13)
> are collected with their dates in the decision record at the end of
> this appendix; the implementation design — seam placement, per-arm
> permutations, the branch-elimination enforcement guard — is
> `docs/LANGUAGE-MODEL.md` (the "design
> record"), and the deliberate v1 limits are tracked in `ROADMAP.md`
> ("Named-argument calls — v1 residuals"). This appendix stands on its
> own and landed **before** Appendix B, which needs it: object
> constructors require named arguments, but nothing here depends on
> objects.

### The idea

A call may pass an argument by the name of the parameter it is for:

```epsil
function interest(principal: number, rate: number, years: integer)
    -> number {
  principal * (1 + rate) ^ years
}

interest(principal: 1000, rate: 0.05, years: 10)
```

Before this landed, `f(name: value)` was a parse error (probed
2026-08-12), so the syntax was free to claim: no pre-existing program
changed meaning.

What it buys:

- **Error-proofing.** `Person(firstName: "Alan", lastName: "Turing")`
  cannot silently swap the two strings; `Person("Alan", "Turing")` can.
  This is the constructor case that motivated the feature (Appendix B).
- **Readable call sites.** `interest(1000, 0.05, 10)` makes the reader
  guess which number is which; the named call does not.
- **Order independence.** Named arguments may be given in any order,
  which matters most for functions with several rarely-used options.

### Rules

A named argument must use a parameter name the function declares.
Signatures already carry parameter names (`(predicate: function,
initial: any?) -> …`), so there is something to match against. An
unknown name is an error that lists the real ones:

```epsil
interest(1000, rte: 0.05, years: 10)
// -> argument-name-unknown: `interest` has no parameter named `rte`.
//    Its parameters are `principal`, `rate`, and `years`.
```

Positional and named arguments can mix: positional arguments come
first and fill parameters left to right, then named arguments fill the
rest. Once one argument is named, the remaining arguments must be named
too, and no parameter may be given twice:

```epsil
interest(1000, rate: 0.05, years: 10)  // ok: 1000 fills `principal`
interest(rate: 0.05, 1000, years: 10)  // error: positional after named
interest(1000, principal: 2000)        // error: `principal` given twice
```

Only an **exact `:`** introduces a named argument: `f(a := 1)` keeps
its assignment reading, and a colon glued to the next operator by the
lexer — `f(a:-1)`, `f(a:!true)` — is split back apart, so those parse
as `a: -1` and `a: !true`.

A call that uses any name is a **complete** call: trailing
`?`-optional parameters may be omitted, but a missing *required*
parameter is an error — it never curries into a partial application —
and a variadic tail cannot be supplied through a named call (tails are
positional-only). Partial application stays available through purely
positional calls, exactly as today. Optionals can only be omitted from
the **tail**: supplying an optional by name while an
optional declared before it is left out is `argument-optional-skipped`,
never a call with a hole — the engine has no absent-argument
placeholder that survives canonicalization, so a hole would silently
shift later arguments into the wrong parameters, the exact failure
class this feature exists to prevent.

The written order of named arguments is surface syntax only:
after normalization, the arguments of a named call
evaluate in **declaration order**. Where evaluation order is
observable (effects today; pervasively under Appendix B's objects), a
reordered named call is therefore not equivalent to the same call
evaluated in its written order.


  ```epsil
  function f(a: number, b: number) -> number { 10 * a + b }

  let n = 0
  function next() -> number { n = n + 1; n }

  f(b: next(), a: next())
```

  Reading left to right you'd expect `b = 1, a = 2`, giving 21. What actually happens: the call canonicalizes to  `f(next(), next())` in declaration order `(a, b)`, so `a` evaluates first — `a = 1, b = 2`, result 12.


A named call needs a callee whose declaration the engine can see, and
**the declaration the call resolves through supplies the names**: for
`let g: (a: number) -> number = f`, the call `g(a: 1)` checks against
`g`'s annotation, whatever `f`'s own declaration said. Parameter names
never participate in type compatibility itself — Appendix A's
"parameter names are not significant" rule for signature matching is
unchanged; names matter only at a call site that uses them. It follows
that naming an argument of a callee with no visible declaration — an
unresolved forward reference, or a bare value only known to be of type
`function` — is an error, `argument-names-unavailable`: there is
nothing to check the names against.

Two consequences of that rule are sharper in the implementation than
this appendix originally anticipated (both deliberate, v1):

- **Parameters without declared names are positional-only.** Most of
  the built-in library declares unnamed parameters (only ~60 of ~530
  library signatures carry any name). An **unannotated** function
  literal reached through a BINDING is name-addressable since
  2026-10-25 (user decision, ROADMAP CE-60): signature inference keeps
  the names of bare parameters (`(a, b) => a + b` types as
  `(a: unknown, b: unknown) -> …`). A wildcard parameter (`_`, `_1`)
  and a destructuring pattern stay positional-only.
- **Inline-literal callees permute against their own parameter list**
  (fixed 2026-08-13 — they declined in the original v1):
  `((x: number) => x + 1)(x: 5)` evaluates to 6. The `Apply` path
  reads the names SYNTACTICALLY from the literal expression
  (`inlineLiteralSignature`, `boxed-expression/named-arguments.ts`),
  so an unannotated inline literal (`((x, y) => x - y)(y: 2, x: 10)`)
  works too, its inferred name-less type notwithstanding. The other
  `Apply`-routed carve-out is the qualified protocol spelling
  `Comparable.compare(self: x, …)`, whose names are supplied by the
  named protocol's requirement (see "Protocol dispatch" below; also
  fixed 2026-08-13). What still declines through `Apply` is a callee
  whose names are genuinely unknowable there: a symbol callee
  (`Apply(f, x: 1)` — write `f(x: 1)`), a literal with a
  parameter that is not a bare symbol or a `Typed` annotation, and a
  field callee that neither case of the next item covers.
- **A field callee takes names in two cases** (decided 2026-10-01,
  GitHub issue #390). `bob.S(3, factor: 5)` canonicalizes to
  `Apply(Field(bob, "S"), …)`; the rules are in `resolveFieldCallee`
  (`boxed-expression/field-callee.ts`).
  1. **The receiver is a constant** (`isConstant: true`, or `const` in
     Epsil) whose value is a dictionary or a record. Its fields cannot
     change, so the field is read while the call is made canonical. A
     field that holds a symbol naming an operator replaces the call with
     the direct call `bob_S(3, factor: 5)` before any argument is made
     canonical: the operator's names, its `lazy` flag, its argument
     checks, its result type and its compilation all apply as for the
     direct call. A field that holds a `Function` literal replaces the
     callee with the literal, and the names are matched as for an inline
     literal. The canonical form, and so its serialization, is the
     direct call (`bob_S(3, 5)`), not the field call.
  2. **The receiver's type is a record whose field has a signature with
     named parameters** (`record{S: (x: number, factor: number?) ->
     number}`). The names are matched against that signature and the
     call stays `Apply(Field(bob, "S"), 3, 5)`. The receiver can be a
     variable: every value assigned to it satisfies its type, so the
     match never depends on the value it holds now. A signature type
     has no `lazy` flag, so on this route the arguments are always
     evaluated.

  A receiver that is not a constant is never read by value: with the
  type `dictionary<function>` (no field signatures), a named call
  through it is still `argument-names-unavailable`.

### Overloaded callees

When the callee has several overload arms or clauses, names take part
in selection — and they act **before** types and values do. A named
argument is a **branch selector**: a branch that does not declare the
written names is eliminated, even if the runtime value would have
selected it. With clauses `(z: 0)`, `(o: 1)`, and `(n: integer)`, the
call `f(n: 0)` runs the general `n` clause with argument 0, while
`f(0)` runs the `z: 0` base clause. Naming a parameter pins the clause
family that declares that name.

Among the branches that do declare the names, selection then proceeds
exactly as for a positional call — types statically, values at
runtime: `f(a: 0)` against clauses `(a: 0)`, `(a: integer)`, and
`(b: integer)` eliminates only the `b` clause and still value-selects
`(a: 0)` among the survivors.

Two arms may map the same names to *different* positions, so each
candidate arm carries its own name→position permutation through
applicability checking, generic solving, and ranking; the call is
rewritten to positional order only after one arm wins. Two
consequences:

- **Elimination is enforced, not advisory.** The rewritten positional
  call is emitted only when re-resolving it provably lands on a
  name-surviving branch that reads the arguments in the winner's
  order; otherwise the call is pinned directly to the winning clause's
  implementation. A declared-only overload set with no implementation
  to pin to **declines**, steering to a positional call: when the
  names and the positional ranking disagree and there is nothing to
  pin the call to, the engine asks the author to be explicit rather
  than guess which reading was meant.
- **Disagreeing name orders never resolve silently.** If several
  branches survive the names, their name→position permutations
  disagree, and ranking does not produce a unique winner, the call is
  an error — a silent pick would choose an argument *order*, not just
  an implementation.

### Protocol dispatch

A named call to a protocol function dispatches on the argument bound
to the *declared first parameter* (`self`), wherever the caller wrote
it: written position never changes dispatch. (Appendix A's
"Dispatching" keys on the first argument; with names in play, "first"
means the declaration's first.) The requirement's parameter names are
carried into the dispatcher's synthesized signature when every
requirement shape agrees on them.

The qualified spelling `Protocol.member(self: x, …)` works too (fixed
2026-08-13; it declined in the original v1). It routes through
`Apply`, which normally does not read names — but this callee's
parameter names are statically known (the named protocol's requirement
declares them), so the call is permuted against that requirement.
This matters because qualification is exactly what the
`protocol-call-ambiguous` diagnostic steers to: a named bare call
that turns out ambiguous can qualify without dropping its names. A
qualified name that does not designate a protocol requirement — the
protocol is unknown, the member is not one of its functions, or the
protocol's name is shadowed by a valued binding (so `Field` reads the
value instead) — declines as before.

### What the names are, and what they are not

Parameter names become part of a function's public interface: once
callers can write `rate: 0.05`, renaming the parameter breaks them.
(The library's parameter names — `predicate:`, `key:`, `mapping:`,
`reducer:` and friends — were made uniform in 2026-08; this feature is
what turns that grooming into API surface.)

The names are surface syntax, not data: at canonicalization a named
call is matched against the signature and normalized to positional
order, and everything downstream — evaluation, compilation, MathJSON —
sees an ordinary positional call. A round trip through MathJSON
therefore comes back positional; whether the Epsil serializer should
re-derive names from the signature for readability is an open
question, deferred (decision record, C4).

### Decision record

The behavior above is the product of eleven decisions, each stated in
the prose where it applies; this list only anchors their identifiers —
which tests, `ROADMAP.md`, and the design record cite — to their dates.
C1–C6 were this appendix's open questions when it was a proposal,
ratified 2026-08-12; R1–R5 surfaced during implementation and were
ratified 2026-08-13. The implemented language contract is consolidated in
`docs/LANGUAGE-MODEL.md`; detailed ruling chronology remains in Git history.

- **C1** — grammar: `name: value` in call-argument position ("Rules").
- **C2** — mixing: positional first, then named ("Rules").
- **C3** — overload resolution by per-arm permutation ("Overloaded
  callees").
- **C4** — names erase at canonicalization ("What the names are");
  serializer name re-derivation is the one part still open, deferred.
- **C5** — saturated calls only: a named call never curries ("Rules").
- **C6** — protocol dispatch on the declared first parameter
  ("Protocol dispatch").
- **R1** — no optional holes: `argument-optional-skipped` ("Rules").
- **R2** — declaration-order evaluation ("Rules").
- **R3** — disagreeing name orders never resolve silently ("Overloaded
  callees").
- **R4** — `Apply`-routed callees decline in v1 ("Rules"); narrowed
  twice on 2026-08-13 — first when the qualified protocol spelling
  gained name support ("Protocol dispatch"), then when inline-literal
  callees did ("Two consequences" above). Narrowed a third time on
  2026-10-01 (GitHub issue #390): a field of a constant record or
  dictionary that names an operator or holds a function literal, and a
  field of a record-typed receiver whose type gives the field a named
  signature ("A field callee takes names in two cases" above). The
  residual decline covers only callees whose names are unknowable at
  the `Apply` seam: symbol callees, literals with unnameable parameter
  shapes, and field callees outside those two cases.
- **R5** — names eliminate branches, persistently ("Overloaded
  callees").

## Appendix D: Diagnostics

Codes from Appendix A and Appendix C are shipped. Codes marked † are
proposed by Appendix B and are not implemented.

| Code | Emitted when |
|---|---|
| `protocol-member-keyword-missing` | protocol member lacks `function`/`readonly`/`readwrite` |
| `protocol-self-required` | first argument of a protocol function is not `Self` |
| `protocol-scope-invalid` | `protocol` declared in a local scope |
| `protocol-conformance-target-invalid` | target is a union/intersection/negation, anonymous structural type, bare variable, or alias |
| `protocol-target-unknown` | conformance names an unknown type |
| `protocol-conformance-overlap` | new target overlaps an existing one without comparability; or conditional + unconditional on one head |
| `protocol-implementation-split` | implementation block attached to a multi-protocol conformance |
| `protocol-implementation-pending` | (warning) conformance still unimplemented at end of a `ce.parse()` batch |
| `protocol-implementation-missing` | requirement unimplemented; or dispatch through a pending conformance (runtime) |
| `protocol-implementation-duplicate` | second implementation block for the same (type, protocol) pair |
| `protocol-redefinition` | second `protocol` declaration of one name within one Epsil program (across programs, replacement — `docs/TYPE-SYSTEM.md`) |
| `type-redefinition` | second `type` declaration of one name within one Epsil program, including a sum statement's variant names (across programs, replacement — same ruling) |
| `protocol-member-unknown` | implementation defines a member not in the protocol |
| `protocol-signature-mismatch` | implementation signature not a subtype of the requirement |
| `protocol-property-readonly-set` | `set` handler provided for a `readonly` property, or a write through the read-only protocol view (a stored field that satisfies the requirement can still be written directly — see the `readonly` entry in `ROADMAP.md`) |
| `protocol-conditional-member-effects` | an effect specifier on a member of a CONDITIONAL conformance; refused at the declaration, since a conditional `Self` is a head pattern and a specifier has to be recorded against a concrete receiver |
| `protocol-constraint-unsatisfied` | solved type variable fails an `is` constraint |
| `protocol-in-type-position` | protocol name used where a type is expected |
| `protocol-call-ambiguous` | bare call resolves to several applicable protocols |
| `protocol-property-ambiguous` | property name resolves to several protocols |
| `protocol-requires-object` | a protocol with settable properties (or a member with a declared `state` effect) conformed to by a non-object type |
| `immutable-value-assignment` | property assignment on a record or other immutable value |
| `object-serialization-unsupported` † | an object position serialized under `toMathJSON({ objects: 'reject' })` — B5's strict opt-in (the default converts instead) |
| `argument-name-unknown` | a named argument names a parameter the function does not declare (Appendix C) |
| `argument-order-invalid` | a positional argument follows a named argument (Appendix C) |
| `argument-name-duplicate` | the same parameter supplied more than once (Appendix C) |
| `argument-names-unavailable` | a named argument used with a callee whose parameter names cannot be read: no visible declaration (forward reference, bare `function`-typed value), unnamed or inferred parameters, an `Apply`-routed callee, or surviving overload arms whose name orders disagree (Appendix C) |
| `argument-optional-skipped` | a named optional supplied while an optional declared before it is not — the no-optional-holes rule (Appendix C) |
| `object-property-conflict` | both a stored field and an explicit accessor declared for the same property name (Appendix B) |
| `conformance-widens-declared-contract` † | a conformance whose implementation effects widen a dispatcher union past a dependent's declared effect contract; names every violated dependent and the exceeding labels (Appendix B, "Changing a field is an effect") |
| `object-type-not-inline` | `object{…}` used anywhere other than as the definition of a named type — inline in an annotation, or nested inside a declaration body (Appendix B) |
| `argument-names-required` | a call to an operator whose arguments must each be written with their parameter's name (an object-type constructor, ruling B11) passed one positionally |
