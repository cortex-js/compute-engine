# Epsil modules: types, protocols, namespaces (CE-2178.2)

**Status:** APPROVED by the user on 2026-12-10, with the recommended option
of each decision of section 9 (E1 to E7). DONE: work items 1 to 7 are on main (items 1 and 4 in `50035027d34e55eebb95ff8c6517588c0f04dbd3`, 2 and 3 in `678ddac0c146e9d957fea8d30d6697a7b251623c`, 5 and 6 in `6db6a470d26fe1647bea9c5fd7f7f8ced49b8f4f`, 7 in the documents). A module
cannot see a protocol of the host or of the root program (its scope's parent
is the system scope, CE-2178.1 D2), and the library declares none, so SR4
in a module is reached only through an imported type (item 3).

**Scope:** the export and import of a `type`, a sum type and a `protocol`,
for a file module and for a name that a host supplies; the declarations of a
file module (rule M2 lifted); namespace imports (`import "./g.epsil" as g`,
`g::area`); and dynamic import, for which this note recommends no work
(E7).

It builds on four documents and repeats none of their rules:

- [`2026-11-30-epsil-import-export.md`](2026-11-30-epsil-import-export.md)
  (the "stage 1 spec"): the syntax, rules R1 to R6 of an import, the
  operators `Import` and `Export`, `ce.importResolver`, `ce.bindImport()`.
- [`2026-12-10-ce2178-1-epsil-file-modules.md`](2026-12-10-ce2178-1-epsil-file-modules.md)
  (the "CE-2178.1 note"): the loader, rules M1 to M6, the interface scope of
  an editor (section 8, D8), `["Module", name, id]`.
- [`2026-11-30-scoped-types-and-protocols.md`](2026-11-30-scoped-types-and-protocols.md)
  (the "scoped-types note", CE-2188, on main): rules R1 to R4 of a
  declaration (to avoid a clash with the import rules, this note writes them
  SR1 to SR4), consequences C1 to C4, and Tycho's needs T1 to T4.
- [`2026-09-05-epsil-import-system.md`](2026-09-05-epsil-import-system.md)
  (the "file draft"): section 9 (the target contract for types) and section
  12 (dynamic import).

## 1. What a program sees

```epsil
// shapes.epsil
export type Point = tuple<x: real, y: real>
export protocol Shape {
  function area(self) -> real
}
type Square = tuple<side: real>          // private
type Square is Shape {
  function area(self: Square) -> real { self.side^2 }
}
export function unitSquare() -> Shape { Square(1) }
export area                               // the member (its dispatcher)
```

```epsil
// main.epsil
from "./shapes.epsil" import Point, Shape, area, unitSquare
const p = Point(1, 2)                    // the constructor comes with the type
function norm(q: Point) -> real { sqrt(q.x^2 + q.y^2) }
area(unitSquare())                       // 1: Square is private, its value is not
type Circle = tuple<r: real>
type Circle is Shape {                   // main owns Circle (SR4)
  function area(self: Circle) -> real { pi * self.r^2 }
}
area(Circle(1))                          // pi
```

```epsil
// other.epsil
import "./shapes.epsil" as shapes
shapes::area(shapes::unitSquare())       // 1
function f(p: shapes::Point) { p.x }
```

## 2. The export of a type or a protocol

- `export type T = …`, `export protocol P { … }`, and a name of a type or a
  protocol in an export list (`export Point, Shape as Figure`) are allowed.
  The parser error `unsupported-export` goes.
- **One name, every namespace (E1).** A name in an export or an import
  names what the program declares under it: a type (with its constructor,
  the function of the same name, file draft section 9), a protocol, a value
  or a function. A type `Point` and its constructor `Point` are one item:
  `import Point` brings both, under one alias. An exported name that is
  bound in no namespace is `invalid-export`, as today.
- **A sum type exports its variants only when they are listed.** The
  variant constructors are names of their own (`export Shape, Circle`);
  each keeps its record and the exhaustiveness data of its sum type (file
  draft section 9).
- **The members of a protocol are names of their own.** `export Shape`
  exports the protocol: an importer names it in a signature
  (`q: Shape`), conforms a type of its own to it, and calls a member through
  the protocol (`Shape.area(c)`) or the dot form (`c.area()`). The bare call
  `area(c)` needs `area` in the export list and in the import. An extending
  protocol (`protocol Solid extends Shape`) keeps the record of `Shape` that
  it resolved (C2): the importer need not import `Shape` to use `Solid`.
- **A private type can appear in an exported signature.** A value keeps its
  record (C3): `unitSquare()` gives a value of `Square`, and its conformance
  to `Shape` travels with the record (scoped-types note, 4.2), so `area` of
  the importer dispatches to it. The importer cannot write `Square`. A
  diagnostic that shows the type names it with its module when the bare
  name reads another record or none: `Square (shapes.epsil)`.
- **`programInterface(source).exports`** gives each item a `kind`:
  `'value' | 'type' | 'protocol'` (a type with a constructor is `'type'`).
  This is Tycho's T2: the graph edge from a reader of `Point` to the cell
  that exports it.

## 3. The import of a type or a protocol: record views

An imported type or protocol is a **view** of the exporter's record, as an
imported value is a view of its definition (stage 1 spec, R3). This is T2
of the scoped-types note:

- `bindRecordView(scope, record)` and `unbindRecordView(scope, name)` in
  `scoped-registry.ts`, next to `recordOfScope()`. The view makes `record`
  resolve in `scope` under its own name or an alias, with no new record and
  no new key: a value made by the exporter has the importer's type (C3), and
  `isSubtype` compares one key. `recordsOfName()` and `lookupRecord()` see
  the view. It is not a declaration of `scope` for SR2, but a later
  declaration of the name in `scope` is `import-conflict`, as for an import
  view of a value. The registry rollback point of the static pass and of a
  failed run restores it.
- `ce.bindImport(name, { scope, name }, target)` binds every namespace that
  the name has in `scope`: the view of the value definition (today) and the
  view of the record. `ce.unbindImport()` removes both. A host (Tycho) uses
  the same call for a type that a cell exports.
- An alias (`import Shape as Figure`) is resolved by the view: the record
  keeps its key and its name; a diagnostic writes the alias the program
  used.
- **Conformances (E2).** SR4 (ownership) holds for a module as for any
  program: a module conforms a type or a protocol that it declares, or that
  the root declares. An imported type is neither: `type Point is Shape {…}`
  where both are imported is `protocol-conformance-not-owned`, the error
  that SR4 gives today (`engine-protocols.ts`, the function above
  `protocol-conformance-not-owned`): a record view is not a declaration of
  the importer. Two modules that both
  own their side never conflict, so the order of loading cannot change a
  dispatch (file draft section 9, "fail during linking"). A module that
  declares a protocol may conform a library type to it (the protocol holds
  the edge, scoped-types note 4.1).

## 4. The declarations of a file module

Rule M2 of the CE-2178.1 note goes: a module declares types, protocols and
conformances, private unless exported. Two parts of the engine change.

**4.1 A contained run accepts a declaration of its own scope (E3).** A
module runs with `containWrites` (M3). Today `assertRegistryWriteContained`
(`contained-writes.ts:290`) refuses every declaration of a type, a protocol,
a conformance or a value kind, because before CE-2188 such a declaration
wrote one engine-wide table. Now the record belongs to a scope (SR2), so a
declaration whose scope is the scope of the run, or a scope under it, writes
nothing that another scope resolves through. It is accepted. What the
declaration still writes engine-wide is bookkeeping: the chain of a name in
`_typeRegistry` and `_protocolRegistry`, `SERIALS` and `KEY_INDEX` of
`scoped-registry.ts`, the `member -> protocol records` index, the value-kind
registry and the per-scope dispatchers. A contained run is allowed to write
them, and the rollback of a failed run (`rollbackTypeHalf`, the registry
rollback point) restores each of them. A conformance in a contained run
obeys SR4, so it can only add an edge to a record of the run.

This changes the documented contract of a contained run
(`docs/SCOPING-MODEL.md`, "Contained runs"): "a declaration of a type, a
protocol, a conformance or a value kind" becomes "such a declaration whose
scope is outside the run". Tests: an asynchronous contained run that
declares a type, interleaved with other work on the engine; a failed run
whose declarations are rolled back. The loader takes the registry rollback
points before a module runs and applies them when the run fails
(`modules.ts`, `run()`); they restore the tables and the record in front of
each name. They do not restore `SERIALS`: a key is never given twice (the
rule of `scoped-registry.ts`), so a module that declares `Point` after a
failed one gets the next key.

**4.2 Rule M5 and types.** A module keeps no mutable state (M5). A type, a
protocol and a conformance are immutable records (C1); the value of an
exported `const` of a module's type is checked by M5 as any value.

**4.3 Names.** Two modules that both declare `Point` make two records,
`Point` and `Point#2` (scoped-types note 3.2). A program that imports one
of them sees `Point`; a program that imports both under one name is
`import-conflict`, and under two aliases sees two types.

## 5. The editor

The interface scope of the CE-2178.1 note (D8) is the scope of the static
pass of the module. That pass rolls back the type and protocol registries
when it ends (`staticDiagnostics()`, "the registry rollback is the
pre-pass's isolation"), so the records that the module declares would be gone
from its interface. In a checker the pass of a module keeps them: they belong
to the module's interface scope, which nothing else resolves through, as in
a contained run (4.1). `checkedProgramScope()` takes an option that skips the
rollback of the records of its own scope, and the checker drops the
interface scope (and its records, through the rollback point taken before
the pass) when it builds the interface again. Completion lists an imported
type where a type is expected; hover and signature help show it by name.

## 6. Namespace imports

```epsil
import "./geometry.epsil" as g
g::area(2)          // the export `area`
g::Point(1, 2)      // a type's constructor
function f(p: g::Point) { p.x }
```

- **The form (E4).** `import "<file>" as g` binds the **namespace** `g`.
  For a file module this replaces the error `unsupported-namespace-import`.
  For a source that a host supplies, the form keeps its stage 1 meaning (the
  export `default`); the resolver of the host decides, as today. A file
  module has no `default` export: `import "./x.epsil" as g` is never a value.
- **`g::name` is the qualified name of the library** (`std::pi`,
  `parseQualifiedName()` in `parser.ts`). The parser accepts as module name
  `std` and each name that an `import "…" as g` of the program binds;
  another name stays `unknown-module`. `g::name` parses to
  `["Module", "name", "g"]`, whose second operand is a symbol; the canonical
  form resolves `g` through the import and gives
  `["Module", "name", "<id>"]`, the form of the CE-2178.1 note, section 3. In
  a type, `g::Point` resolves through the same view.
- **A namespace is not a value (E5).** `g` alone, `g.area`, and `g` as an
  argument are `namespace-as-value`. Every member access is static, so the
  static check types `g::area(2)`, and the editor completes after `g::` from
  the interface of the module. Only exported names are members:
  `g::tau` for a private `tau` is `import-not-exported`.
- A namespace import is not an import of the names: `area` alone stays a
  free name of the program. `import all` stays for that.

## 7. Dynamic import

The file draft (section 12) asks for an expression, `import(specifier)`,
that loads a module when it runs, with a specifier computed at run time.
It needs an asynchronous model in the language (suspension or a future
value), a typing of a namespace whose exports are not known statically, an
effect label for a function that loads, and cancellation of a shared load.
Epsil has none of these: `async` and `await` are reserved words with no
meaning (`src/epsil/docs/epsil.md`, "Concurrency").

No `corpus` or `plausible` witness asks for a specifier computed at run time:
a program split over files, a shared library of functions, and Tycho's cells
all name their sources in the text. A host that chooses a module at run time
(a plugin) prepares it with `prepareAsync()` and gives its scope to
`ce.bindImport()`. **E7 recommends no dynamic import** in CE-2178.2, and no
ROADMAP entry until a witness exists.

## 8. Work

1. **Contained declarations** (4.1): `contained-writes.ts`, the rollback of
   the bookkeeping, `docs/SCOPING-MODEL.md`; tests of an asynchronous
   interleaved run and of a rolled-back run.
2. **Record views** (3): `bindRecordView()`, `unbindRecordView()`,
   `ce.bindImport()` of a type or a protocol for a host; T1 and T2 tests of
   the scoped-types note.
3. **Export of types and protocols** (2): the parser, `Export`, the
   interface `kind`, the sum-type and protocol-member rules, SR4 in a module
   (`protocol-conformance-not-owned` for a record view).
4. **M2 lifted**: `moduleStatementProblem()` keeps no refusal; the error
   `unsupported-module-declaration` and its explanation go.
5. **The editor** (5): the records of an interface scope; completion and
   hover of an imported type.
6. **Namespace imports** (6): the parser, the canonical form of
   `["Module", name, g]`, `namespace-as-value`, the editor after `g::`.
7. **Documents**: `src/epsil/docs/modules.md`, `types.md`, `protocols.md`,
   `docs/EPSIL-LANGUAGE-MODEL.md`, `docs/SCOPING-MODEL.md`, `CHANGELOG.md`,
   and the Tycho row of `~/dev/tycho/docs/COMPUTE_ENGINE.md` that waits for
   `export type` (scoped-types note, section 5).

Items 1 and 2 are engine work with no syntax and land first; Tycho can adopt
`export type` in code cells after item 3.

## 9. Decisions

- **E1. One name, every namespace.** An export or an import of `Point`
  takes the type and its constructor together. Alternative: separate forms
  (`export type Point`, `import type Point`, as TypeScript), which let a
  program import the type without its constructor; no witness needs that.
- **E2. SR4 in a module.** A module conforms only what it declares (or what
  the root declares). Alternative: allow a conformance of an imported type
  to an imported protocol, with a link-time error when two modules declare
  the same pair; the load order of a session then decides what a third
  module sees.
- **E3. A contained run accepts the declarations of its own scope**, and the
  engine-wide bookkeeping that they write. Alternative: run a module that
  declares types without `containWrites`, and check its writes another way;
  that loses M3 for the module.
- **E4. `import "<file>" as g` is a namespace.** Alternative: keep the
  stage 1 meaning (`default`) for files too, and add a separate form for a
  namespace (`import * as g from "…"`, as JavaScript). The stage 1 form is
  unused for files today, and a file module has no `default`.
- **E5. A namespace is not a value; members are read with `g::name`.**
  Alternative: a namespace is a dictionary value (`g.area`), as Python; its
  members are then known only at run time to the static check, and `g`
  can be passed to a function, which defeats the static typing of section 1.
- **E6. The editor keeps the records of an interface scope** (5).
  Alternative: no type in the interface (an imported type is `unknown` in
  the editor), which gives false errors on every use of an imported type.
- **E7. No dynamic import** (7). Alternative: design the asynchronous model
  that it needs, a separate L task.
