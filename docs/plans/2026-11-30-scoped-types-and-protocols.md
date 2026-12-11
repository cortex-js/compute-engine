# Types and protocols: owned by a program, declared once per scope

**Status:** APPROVED by the user on 2026-11-30 (rules R1 to R3 of section 2,
with `ce.declareType()` kept as a shorthand for a program). Steps 1 to 4 and 6
of section 9 are implemented (ROADMAP CE-2188, closed). Step 5, the export of
types and protocols and T2, is ROADMAP CE-2178.2, which builds on this change.
It replaces CE-311.1 (a strict error for a type declared again by a later
program).

**Scope:** what a declaration of a `type`, a sum type, a `protocol` or a
conformance creates, which code sees it, where a conformance is stored, and
the cost of each on the paths that run at each evaluation. The measurements
are of the tree of 2026-11-30; the counts of call sites come from read-only
searches with `file:line` references, checked by hand where section 10 says
so.

## 1. The problem

A `type`, `protocol` or conformance is engine-global today
(`docs/TYPE-SYSTEM.md`, "Declarations and the global registry"). In one
program a second declaration of a name is an error. A later program that
declares the name again **updates the record in place**: every type and value
that captured the record sees the new definition. In-place update needs code
that repairs what the old definition settled:

| Code | Where | Lines |
| --- | --- | --- |
| `resettleTypeConformances` | `engine-protocols.ts:3214` | 232 |
| `refuseWideningReactivations` | `engine-protocols.ts:3468` | 115 |
| `failedInheritanceSource` | `engine-protocols.ts:3170` | 35 |
| replacement branch of `declareProtocolImpl`, `deriveAddedAncestorEdges` | `engine-protocols.ts:486-744`, `:1986-2083` | about 260 |
| `pinnedLayoutRefusal`, `valueOutOfContract`, `memoizedRequirementType` | `engine-protocols.ts:6964-7209` | 271 |
| dependent re-check of `settleVarianceGroup`, `mentionsOf` | `engine-declarations.ts:2032-2315` | part of 301 |
| object pinning (`detachNominalType`, `detachDefinitionBody`) | `boxed-object.ts:609-648` | 78, of which `detachNominalType` stays for `boxed-array.ts:866` |

The line counts include the doc comments. Two test suites exist only for this
code: `protocol-type-redefinition.test.ts` and
`protocol-resettle-invariants.test.ts`, 1,894 lines. Part of it costs time on
ordinary runs: the identity check of `pinnedLayoutRefusal` runs at every read
and write of a field-backed property, and `valueOutOfContract` runs one
`isSubtype` per read.

CE-311.1 proposed to delete this code by making the later declaration an
error, with names still global. Tycho's notebook cannot accept that
(tycho-desk, 2026-11-30): a Run of a code cell is one `executeEpsil()` on an
engine that lives as long as the notebook, so pressing Run twice on a cell
that declares `type Point` declares the name again.

## 2. The rules

- **R1. Only a `Program` declares.** A `type`, sum type, `protocol` or
  conformance is a statement of a `Program`, and the program owns what it
  declares. Declarations stay top-level only (`src/epsil/parser.ts:2439`,
  `notAtTopLevel` in `core.ts:5319`). A `Document` declares nothing. A
  `Declare*` operator evaluated outside a program (the box route) is an
  error.
- **R2. A name is declared once per scope.** The declarations of a program
  belong to the scope the program runs in: the root for a host or a program
  run at the root, the pushed scope for a program that a host runs in a scope
  of its own (a notebook cell). A second declaration of a name in one scope,
  by the same program or by a later one, is an error (`type-redefinition`,
  `protocol-redefinition`). A program run in an inner scope may declare a name
  of an outer scope: that declaration **shadows** the outer one for the inner
  scope and its descendants. A declaration of a sibling scope is not visible.
- **R3. The host declares through a program.** `ce.declareType()` and the
  other host declaration calls run a one-statement program in the current
  scope: `ce.declareType('Point', '{x: real, y: real}')` is the program
  `type Point = {x: real, y: real}`. There is one code path. The library's own
  types are declared by a library program at the root.

What follows from them:

- **C1. A record is never updated.** A record is created by one statement of
  one program and stays as it is. Nothing is repaired, so the code of
  section 1 goes. A forward reference inside one program is still fulfilled
  in place: the placeholder of `type Tree = …` read before its declaration is
  the record (this is not a second declaration).
- **C2. A reference keeps the record it resolved.** `type Line = {a: Point}`
  holds the `Point` it resolved when its program ran. A `Point` declared in an
  inner scope shadows it for code of that scope only; `Line` keeps its own.
  Likewise `protocol Q extends P` keeps the `P` it resolved.
- **C3. A value keeps its record.** An object made by a cell holds its type
  after the cell's scope is popped, and prints by name. An old value is not of
  a type declared later in another scope with the same name, as in Python or
  JavaScript when a class is declared again. The user ruled (2026-11-30) that
  such stale values are not a concern.
- **C4. Re-running a notebook cell is shadowing.** Each Run of a Tycho cell is
  a program in a fresh child of the section scope, so its declarations are
  new records in a new scope: no error, no update.

## 3. Identity and resolution

### 3.1 The tables stay global; each record has a scope

`_typeRegistry` and `_protocolRegistry` stay name-keyed tables on the engine.
Each record holds the scope that declared it and its program. A name declared
in one scope has one record in the table, as today. A name declared in several
scopes (shadowing, or two sibling cells; rare) has its most recent record in
the table and a list of the others on it.

Resolution (`engine-type-resolver.ts:104`, today a plain
`_typeRegistry[name]`):

1. `r = table[name]`. If `r` is undefined, the name is unknown.
2. If `r.scope` is the root, or is the reading scope, return `r`. This is the
   case of every library type, every type declared at the root, and every type
   read in the scope that declared it.
3. Otherwise walk the chain of the reading scope; at each scope, look for a
   record of that scope among `r` and its list. Scopes are a few levels deep.

Where the reading scope comes from: 58 of the 180 calls of `parseType()` in
`src/` pass `ce._typeResolver` or a wrapper of it, so `ce.context.lexicalScope`
is at hand. Of the 121 calls with no engine, about 95 parse built-in literal
strings, and the others cannot resolve a user name today either (with no
resolver, a user name throws). Three calls use the resolver stored in a
`BoxedType` (`boxed-type.ts:117`, `:163`, `:256`) and must carry the scope
where the type was built.

The cost falls when an expression is built, not when it runs: an expression is
bound once (`docs/plans/2026-11-11-bound-once-spec.md`), and a type is parsed
when the expression is boxed. Steps 1 and 2 are one table read and one or two
pointer comparisons. The two registry reads on hot paths, `isValueForm`
(`type-value-utils.ts:178`) and `isKindType` (`value-kinds.ts:498`), read a
record that they already hold, by identity.

### 3.2 Identity keys

A nominal type is compared by name at 11 places (`sameTypeApplication`,
`subtype.ts:4951`, decides a bare `Point` against `Point` on the name alone;
also `subtype.ts:3023`, `reduce.ts:1880`, `instantiate.ts:3169`,
`sum-representation.ts:170`, `boxed-object.ts:661`,
`type-constructors.ts:809`, `lower-functions.ts:1453`, `ir.ts:759`,
`completion.ts:3361`, `value-kinds.ts:499`), and 18 places build a key from
the name (`typeToDedupKey`, `typeToIdentityKey`, `type.toString()`: for
example `reduce.ts:338`, `subtype.ts:2774`, `subtype.ts:5007`,
`conditional-conformance.ts:80`, `overload.ts:1792`, `boxed-object.ts:147`).
Two records of one name (shadowing, sibling cells) would merge there.

Each record gets a `key`: the name for the first record of a name, and
`Point#2`, `Point#3`, ... for the later ones. The 29 places read `key` instead
of `name`: the same string comparison at the same cost, and for a name
declared once the same string as today. Diagnostics and `typeToString` for
display print the name, and add the key only when two records of the name
appear in one message. The prototype (section 8) built this.

### 3.3 Stored type text resolves through its program

Types are stored as text and parsed again later at more places than a search
for `Typed` finds: the MathJSON `Typed` operands (`function-utils.ts:748`,
`collection-utils.ts:5613`, `engine-declarations.ts:6045`), the result of
`Signature` (`core.ts:11084`), the compiler IR `nominal` string (`ir.ts:181`,
resolved by name at `lower-match.ts:94`, `lower-protocols.ts:174`,
`lower-arrays.ts:774`), and, found by the prototype, implementation blocks
(with `Self` written as the type's name), the signatures of requirements and
the types of properties.

Text that a declaration stores is resolved again **through its program**: each
program keeps a small table of the outside names it resolved when it was
prepared, and a later parse of its stored text reads that table before the
scope chain. So the text keeps meaning the record it meant (C2), and most of
it stays text. The compiler IR holds the key and resolves it through a weak
table from key to record. `Typed` operands, `Signature` and the Document API
are MathJSON for a reader outside the engine; they keep the name.

The worker wire (`kernel-protocol.ts`) carries no types, only the names of
value kinds (`valueKinds`); the value-kind registry (`value-kinds.ts:76`) is
keyed by the record key.

## 4. Conformances and dispatch

### 4.1 A conformance lives on its owner

- **R4 (ownership).** A program declares a conformance only for a type or a
  protocol that it declares itself, or that is declared at the root (the rule
  of the file draft `2026-09-05-epsil-import-system.md`, section 9).

A conformance is stored on the record of its owner: on the type record when
the program owns the type, on the protocol record when it owns only the
protocol (a protocol implemented for library types). Today every conformance
is in one array on the protocol record (`record.conformances`,
`types-engine.ts:363-466`).

With R2 and C1, this removes the pile-up that the prototype measured (F1 in
section 8): a new record starts with its own conformances, and an old value
keeps the conformances of its old record. Nothing accumulates on a shared
array.

### 4.2 Dispatch

Dispatch does no precomputation today. Each call of a protocol member scans
every protocol record for the member (`protocolsWithMember`,
`engine-protocols.ts:4892`), then every conformance of the matching records
(`bestCandidates`, `:6310`), with an `isSubtype` per edge. The static half
(`dispatcherCanonical`, `:5841`) scans up to three times. `conformsTo`
(`engine-type-resolver.ts:73`) scans the edges of the protocol and has no
memo.

The new path:

1. **An index `member -> protocol records`**, rebuilt when a protocol is
   declared (`syncProtocolDispatchers` already runs then, `:5098`). It
   replaces the scans of `protocolsWithMember` and `protocolsWithProperty`
   (`:6710`).
2. **A nominal receiver** looks at the conformances on its own record first,
   then at those its protocols hold for library types. No scan of unrelated
   edges.
3. **A structural or generic target** (`list<T>`, a union, a conditional
   conformance) keeps today's scan of the edges held by the protocol, which
   is short.

Which conformances a call sees: those on the receiver's record are always
seen (they travel with the type, C3), and those held by a protocol are seen
where the protocol is. Code at the root that calls a member on a value whose
type a cell declared reaches that cell's conformance through the value's
record. tycho-desk confirmed that the drawing prelude does not depend on
anything else (2026-11-30).

## 5. What it changes for Tycho, and when it ships

Without scopes, R2 is CE-311.1: a second Run of a cell would be an error. So
the scope rule ships with the rest, in one stage. With it, a type that a cell
declares is gone from later cells when the cell's scope is popped (C4), and a
later cell reads it only through `export type Point`. Today a code cell
publishes nothing: Tycho has not adopted import/export stage 1 (its
`docs/COMPUTE_ENGINE.md`, "Imports and exports in Epsil cells", "How Tycho
adopts it", steps 1 to 9: an export makes a cell a definer, the cell scope is
kept, `ce.bindImport()` into the group scope).

So this change lands in a CE release that Tycho adopts only after both:

- CE-2178.2, `export type` and `export protocol`;
- Tycho's adoption of export in code cells, at least steps 1 to 4 of its plan.

Tycho's section S6 then changes from "a type follows the order of the runs" to
"a type follows the graph, like any export", which is Tycho's decision.

What Tycho needs (tycho-desk, 2026-11-30):

- **T1.** A kept run (timer ticks, event handlers) re-enters a cell scope with
  `ce.pushScope(kept.scope)` after the scope was popped. The types, protocols
  and conformances declared in that scope resolve and dispatch after the
  re-entry. This needs a test.
- **T2.** `ce.bindImport()` accepts an exported type or protocol, so that the
  group scope and every later cell see it, and
  `programInterface(source).exports` lists exported types and protocols, so
  that Tycho's compute graph gets an edge from a reader of `Point` to the cell
  that exports it.
- **T3.** No CE requirement: Tycho's command palette never boxes or executes
  a declaration. It accepts a program of one statement and refuses an impure
  one before `executeEpsil()` (`math-worker.ts:110`, `:147`), and it now
  refuses a `Declare*` statement before boxing it (boxing a bare
  `type P = …` registered `P` before the impure check; under R1 that box is an
  error).
- **T4.** Tycho's one host declaration, `ce.declareType(SHAPE_TYPE, "value",
  {mint: false})` in `src/plot-core/geometry-operators.ts:201`, which swallows
  "already defined", becomes a program at the root under R3; it runs once per
  engine. Tycho calls it a second time inside the `configureProfile` callback
  of `createDocumentEnvironment()` (Tycho `document-ce-manager.ts:1688`),
  where a guard per engine makes it a no-op today. Under R2 that does not
  work: the profile scope of a Document environment is a child of the
  library scope, `ce.contextStack[0]`, not of the root scope where the host
  declares (`document-environment.ts:99`), so a type declared at the root is
  not visible to the rows of a document. And today every declaration throws
  while the environment is live: the registry reader is taken before
  `configureProfile` runs (`document-environment.ts:100-106`,
  `assertDocumentRegistryWritable`). The rule: **`configureProfile` may
  declare types and protocols, as programs (R3) in the profile scope**; the
  registries become read-only when `sealPreparedNamespace` seals the profile,
  not before. Tycho then guards its declaration per scope instead of per
  engine. The alternative, resolving type names of a document through the
  root scope too, would break the isolation of the Document environment that
  its profile scope exists for.

Not affected (tycho-desk, 2026-11-30): formula cells (LaTeX, values cross as
MathJSON with no type); the drawing prelude, declared once at the root; the
plot prelude, which refuses declarations; stored outputs, which drop a declared
type at the boundary of a cell (Tycho rule O3).

Other hosts that run programs at the root: the Epsil REPL and CLI. A REPL
that runs each entry in a scope nested in the previous entry's lets a later
entry see the earlier declarations and shadow them. How the REPL runs entries
today is not checked.

## 6. What it deletes and what it changes in the engine

Deleted:

- the code of section 1 and its two test suites (the prototype found
  `resettleTypeConformances` and the pinned-layout refusals idle once nothing
  is updated in place; section 8);
- the declaration-route marker (`_epsilDeclarationRoute`,
  `withStatementRoute`, `statementOrigin`, about 90 to 150 lines by the count
  of the August audit), because R1 leaves one route;
- the replace path of the box route.

Kept: the redefinition discipline inside one program (`declaration-origin.ts`),
which becomes the check of R2 per scope, and the statement identity that makes
a second registration of one statement a no-op.

Changed:

- the host declaration calls become programs (R3). Code in `src/` calls them
  at `index.ts:1836`, `:1841`, `group-theory.ts:1273`,
  `combinatorics/loader.ts:137`; the sum and conformance internals
  (`engine-protocols.ts:2279`, `:2345`, `engine-declarations.ts:1957`, `:1976`)
  stay internal;
- the conformance store and the dispatch path (section 4);
- the identity keys and resolution (section 3).

## 7. Tests and documents

Tests (counts from the read-only search and the prototype):

- 97 tests in 11 files assert in-place update: the same record object after a
  redeclaration (14), an old value or type seen through the new definition
  (20), conformances re-settled or kept across a new protocol record (63).
  Under R2 most of them become a `type-redefinition` error or a shadowing
  test.
- 12 test blocks in 8 files declare a type or protocol in a pushed scope and
  read it after `popScope()` or from another scope
  (`test/compute-engine/typed-function-literals.test.ts:958-980`,
  `type-constructors.test.ts:445`, `:464`,
  `closure-assigned-to-same-name.test.ts:390`, `:414`,
  `test/epsil/protocols.test.ts:499`, `program.test.ts:418`,
  `parameterized-nominal-types.test.ts:409`).
- Two tests pin the box route (`test/compute-engine/declare-type.test.ts:128`,
  `protocols.test.ts:1177`).
- About 113 test files call the host declaration calls; under R3 they keep
  working unless they declare a name twice in one scope. The measurement of
  the implementation counts those.

Documents that promise global types or in-place replacement:
`docs/TYPE-SYSTEM.md:727-735`, `docs/TYPE_SYSTEM_ROADMAP.md:1346`, `:2393`,
`docs/EFFECTS-MODEL.md:2659`, `src/epsil/docs/types.md:620-658`,
`src/epsil/docs/protocols.md:41-44`, `src/epsil/docs/syntax.md:250`,
`src/epsil/docs/implementation.md:1427`, `:1477`,
`src/epsil/docs/errors.md:505-557`, `src/epsil/docs/reference/core.md:648`,
`:676`, `src/epsil/error-explanations.ts:369`, `:395`,
`src/epsil/diagnostics.ts:34`, `:42`, and the types guide of the site
(`~/dev/cortexjs.io/docs/compute-engine/08-guide-types.md:3216`, `:3225`,
`:3509`). The CHANGELOG entry of the release states the change of contract.

## 8. The prototype (2026-11-30)

A prototype of an earlier form of this note (a later declaration creates a new
record and wins, names still global) was built and measured in the worktree
`/tmp/wt-compute-engine-c9` on `8cc095d90b7af41bc7c2f2880066cceafa68950d`: 24
files, 379 lines added and 52 removed, nothing deleted, typecheck clean. Its
findings carry over to these rules; its code needs rework for R2 and for
conformances on their owner. The patch (with its temporary instrumentation,
`CE_STAGEA_STATS`) and the two benchmarks are in
[`2026-11-30-scoped-types-evidence/`](2026-11-30-scoped-types-evidence/); the
worktree is removed.

- **Tests.** Full suite on this machine under the box lock: the base fails 1
  flaky test (in both trees); the prototype changes 97 tests in 11 files, each
  asserting in-place update (section 7). No other failure remained after one
  prototype bug was fixed.
- **Time.** A micro-benchmark of member calls and field-backed reads (11
  runs, ABBA order, load about 5.9 on 18 cores): the dispatch loop and the
  declaration of 20 types within the noise (about ±10%) of the base;
  declaring the 20 types again took about half the time (12 ms against
  24 ms).
- **Re-settle.** With nothing updated in place, `resettleTypeConformances`
  moved nothing needed: idle at all 123 forward-reference fulfilments once the
  edges of displaced records were skipped, never run for a variance group. The
  pinned-layout refusals were never reached.
- **F1, conformances pile up** on the protocol's array when a type is declared
  again (153 edges after 50 runs of 3 types; the dispatch loop about 5.8 times
  slower, measured without the lock). Answered by section 4.1.
- **F2, stored type text drifts** to the newest record. Answered by section
  3.3.
- **F3, a protocol declared again and its children.** Answered by C2.
- **F4, smaller items** to carry into the implementation: diagnostics must
  print the name, not `Point#2`; the JavaScript printer must apply the
  constructor of the record the key names; `_sumOf` and the variant
  information go by name today; the box route created two records per
  evaluation (gone under R1); the table from key to record must be weak.

## 9. Work

1. R1 and R3: declarations only in a program; the host calls as programs; the
   box route refused. Remove the declaration-route marker.
2. R2 and section 3: a scope and a program on each record, the list of
   records of a name, the resolution of 3.1, the keys of 3.2, the table of
   resolved names per program (3.3), the scope of the three stored resolvers
   of `BoxedType`.
3. Section 4: conformances on their owner (R4), the `member -> records` index,
   the dispatch of 4.2. The index is on main
   (`9e642a0f373c609f69b4d2f3368a5b4dbfc4dcd0`, 2026-12-01).
4. Delete the code of section 1 and its suites.
5. With CE-2178.2: `export type`, `export protocol` and their import, T2.
6. Tests (section 7), T1, and the documents.

Before step 4, measure again: the protocol micro-benchmark of section 8
against main under the box lock, and the full suite.

## 10. What was checked by hand

Read in the source: the per-call scan of `protocolsWithMember` and
`bestCandidates` (`engine-protocols.ts:4892`, `:6310`), `sameTypeApplication`
deciding a bare name by name (`subtype.ts:4951`), the plain table read of the
resolver (`engine-type-resolver.ts:104`), `notAtTopLevel` (`core.ts:5319`),
the same-statement no-op (`engine-declarations.ts`, near line 1203), that the
Epsil top level is always a `Program` (`src/epsil/parser.ts:1283`) and that
no LaTeX or Document path builds a `Declare*` operator, and the line spans of
the table of section 1 (measured with the TypeScript parser). The other
`file:line` references and counts come from read-only searches and the
prototype's report, and are approximate.
