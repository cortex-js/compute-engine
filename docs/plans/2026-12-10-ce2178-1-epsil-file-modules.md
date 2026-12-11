# Epsil file modules (CE-2178.1)

**Status:** APPROVED by the user on 2026-12-10, with the recommended option
of each decision of section 10. Done: work items 1, 3, 4 and 5, M1 and M3
to M6 of item 2 (`src/epsil/modules.ts`, `test/epsil/modules.test.ts`,
`src/cli/module-host.ts`, `vscode-epsil/`), and item 6. Item 5 departs from
section 8 in two ways (D8). M2
stays until CE-2178.2: CE-2188 is on main, and a contained run still
refuses a declaration of a type or a protocol (ROADMAP, CE-2178.2).

**Scope:** `from "./x.epsil" import …`: the loader that finds, checks and
initializes the modules of a program, the identity of a free name of a
module, the restrictions on initialization, `import all`, the asynchronous
preparation of a host that fetches sources, and the hosts that supply files
(the CLI, the REPL, the MCP tools, the VS Code extension and its debugger).

It builds on two documents and repeats none of their rules:

- [`2026-11-30-epsil-import-export.md`](2026-11-30-epsil-import-export.md)
  (the "stage 1 spec"): the syntax, rules R1 to R6, the operators `Import`
  and `Export`, the resolver `ce.importResolver`, and the view primitive
  `ce.bindImport()`. All of it is on main.
- [`2026-09-05-epsil-import-system.md`](2026-09-05-epsil-import-system.md)
  (the "file draft"): its decisions 1 to 8 (section 11) are accepted, and
  section 7 of the stage 1 spec changes three of its points.

Types and protocols (`export type`), namespace imports
(`import "./g.epsil" as g`, `g::area`) and dynamic import are CE-2178.2, not
this note.

## 1. What a program sees

```epsil
// geometry.epsil
const tau = 2 * pi
export function circleArea(r) { pi * r^2 }
export function circumference(r) { tau * r }
export const unitArea = circleArea(1)
```

```epsil
// main.epsil
from "./geometry.epsil" import circleArea as area, unitArea
area(3)          // 9pi
unitArea         // pi
tau              // a free name of main.epsil: geometry's tau is private
```

- One file is one module. It runs once per session, in a scope of its own
  whose parent is the system scope (the standard library), never the scope
  of the importer.
- An import is a view (stage 1 spec, R3): `area` and `circleArea` of the
  module are one definition, and a call runs in the scope of the module, so
  `circumference` reads the module's `tau` whatever the importer declares.
- Everything that stage 1 says of an import holds unchanged: read-only, top
  level, imports first, a failed import stops the program.

## 2. The loader

The loader is host-agnostic code in `src/epsil/modules.ts`. A host gives it
two functions; the loader never reads a file.

```ts
interface EpsilModuleHost {
  /** The canonical identity of the module that `specifier`, written in the
   * module `referrer` (undefined: the entry program), names; or a refusal. */
  resolve(
    specifier: string,
    referrer: string | undefined
  ): { id: string } | { error: 'unsupported-specifier' | 'missing-import-base' | 'module-not-found' };
  /** The source of a module. `readAsync` serves `prepareAsync()`. */
  read?(id: string): string;
  readAsync?(id: string): Promise<string>;
}

interface EpsilModuleSession {
  /** Load, check and initialize every module that `source` reaches. */
  prepare(source: string, options?: { url?: string }): ModulePreparation;
  prepareAsync(source: string, options?: { url?: string; signal?: AbortSignal }): Promise<ModulePreparation>;
}

interface ModulePreparation {
  diagnostics: ParsingDiagnostic[]; // empty when every import resolved
  resolveImport: ImportResolver;    // pass it to executeEpsil()
}

function createEpsilModuleSession(ce: ComputeEngine, host: EpsilModuleHost): EpsilModuleSession;
```

The names are placeholders. A run is two calls:

```ts
const prep = session.prepare(source, { url });
if (prep.diagnostics.length === 0)
  executeEpsil(ce, source, { url, resolveImport: prep.resolveImport });
```

`prepare()` does the steps of the file draft, section 6, in this order:

1. **Discover.** Parse each source with `programInterface()` (no engine, no
   evaluation) and resolve each specifier with `host.resolve()`, relative to
   the module that writes it. The result is the graph of the program: the
   modules, their imports and their exports.
2. **Link.** With no Epsil code run: a cycle is `import-cycle`, with the
   whole chain of paths; an imported name that the exporter's
   `programInterface().exports` does not list is `import-not-exported` at
   the item; `import all` expands to the export list (section 5). A
   failure of a module anywhere in the graph is a diagnostic at the import
   item of the entry program that leads to it, with a note for each step of
   the chain. Nothing runs when this step fails.
3. **Initialize** each module that the session has not initialized, the
   dependencies before their dependents, each import in source order. A
   module runs with `executeEpsil()` in its own scope, under the
   restrictions of section 4, with a resolver that answers from the modules
   that the session holds. It publishes its exports only when every
   statement succeeded.
4. **Answer.** `resolveImport` of the preparation answers a request of the
   entry program with the scope of the module and the name: the stage 1
   operator `Import` then binds the views, as it does for a host name.

The preparation is the only step that reads sources. Execution stays
synchronous: `prepareAsync()` awaits `readAsync()` in step 1 and runs steps 2
to 4 as `prepare()` does. A browser host fetches in `readAsync()`; the
language has no `await`.

**One instance per session.** A session keeps a table from canonical
identity to module: its scope, its exports, or its failure. A second import
of a module, from another module or another program of the session, gets
the same scope. A failed module stays failed for the session, and its
failure is reported again without running it. A new session reloads every
source (the file draft's "reset-to-reload"). The session does not watch
files: a changed file is read by the next session.

## 3. A free name of a module

A name that a module uses and does not declare (`x` in
`export const p = x + 1`) is a free name whose home scope is the scope of
the module (`docs/SCOPING-MODEL.md`, "Free names"). The engine already
resolves a free name from its home scope, never from the scope of the
reader. So the run-time half of the file draft's decision 5 needs no new
code:

```epsil
// poly.epsil
export const p = x + 1
```

```epsil
// main.epsil
from "./poly.epsil" import p
let x = 10
p                 // x + 1: the x of poly.epsil, not 10
```

Measured on main (2026-12-10, `a48576e1550ba41a64b0335979b7802ba7726705`)
with the stage 1 primitives: a module run in a scope under the system scope,
and an importer in a sibling scope that declares `let x = 10` and
`const tau = 99`, read `[p, circumference(1)]` as `[x + 1, 2π]`. The
MathJSON of that value is `["List", ["Add", "x", 1], ["Multiply", 2, "Pi"]]`:
the bare `"x"` loses the module, which a reader binds to its own `x`.

What remains is the representation outside the session.

- **MathJSON.** A free name, or a binding, whose home is the scope of a
  module is written `["Module", name, id]` when the name reads another
  binding where it is read back, by the rule that writes `["Module", name]`
  for a name of the standard library (`docs/SCOPING-MODEL.md`, "Symbol
  identity"). `id` is the canonical identity of the module, as a string.
  The second operand of `Module` is reserved for this use and is an error
  today (CE-1099). Reading `["Module", name, id]` back binds the name of
  that module when the engine has a session that holds the module, and is
  the error `module-not-loaded` otherwise. (`unknown-module` is the parse
  diagnostic of `m::x` with a module `m` other than `std`.)
- **Epsil and LaTeX.** The name prints as its plain spelling. Two names
  `x` of two modules in one expression print alike; this is a known
  limitation of the printed form, and the MathJSON keeps them apart.
- **Substitution and assumptions** read a free name by its name
  (`docs/SCOPING-MODEL.md`: `subs()` replaces the free occurrences of a
  name, and the assumptions of a name apply to each binding of it). With
  `p` imported from `poly.epsil`, `p.subs({x: 3})` is `4`, and
  `ce.assume(x > 0)` makes `p` positive. Measured in work item 3. A module
  whose formula must not meet the importer's `x` exports a function
  (`export function p(x) { x + 1 }`).

Done in work item 3. The loader registers the scope of each module after its
run (`src/compute-engine/module-registry.ts`); the serializers write the
qualified form (`moduleQualifier()`, `library-shadowing.ts`), also for a
call of an operator of a module, `["Apply", ["Module", "g", id], t]`; the
canonical handler of `Module` reads it back, and the boxing of `Apply` binds
a call of a module operator. Two sessions of one engine that load the same
file register two scopes under one identity: the later one is the one that
a reader binds to.

## 4. Restricted initialization

The file draft's decision 8 is accepted: loading a module computes an
immutable module scope, with temporary local mutation, no external effect
and no persistent mutable state. A function that a module exports keeps its
ordinary effects when it is called later.

This note proposes the simple, sound version (`AGENTS.md`): it refuses some
modules that a finer analysis would accept, and it never lets one with
external effects or retained mutable state through. Each refusal is a
diagnostic at the import of the module, with a note at the offending
statement of the module.

**Static rules,** checked in the link step, before any module runs:

- **M1.** A top-level statement of a module is an import, an export, a
  `const` declaration, a function definition, or an expression. A top-level
  `let` is `module-mutable-state`.
- **M2.** A `type`, a sum type, a `protocol` or a conformance in a module is
  `unsupported-module-declaration` until CE-2188 gives each declaration the
  scope of its program; CE-2178.2 lifts the rule. Without it, a private
  `type point` of a module would enter the engine-wide registry.

**Run-time rules,** enforced while the module initializes:

- **M3. Contained run.** The module runs with `containWrites: true`
  (`docs/SCOPING-MODEL.md`, "Contained runs"): it writes no binding of the
  importer, of the system scope or of another module, and no registry. Its
  `do` blocks, loops and function calls write their own locals.
- **M4. No host capability.** The module runs under `ce.withEffects()` with
  every member of the effect registry set to `null` (today `console` and
  `entropy`, `docs/EFFECTS-MODEL.md`, "What is implemented"). `print()`,
  `input()` and an unseeded `random()` are the error `capability-denied`,
  which fails the module. The loader denies each key of the registry, so a
  capability added later is denied with no change to the loader. Host
  pragmas (`#env`, `#navigator`) are off (`allowHostPragmas: false`).
- **M5. No retained mutable state.** After the last statement, the loader
  reads the value of each top-level binding of the module. A binding whose
  initializer is written as a function literal
  (`export const area = (r) => pi * r^2`) passes: the literal captures only
  the module scope, which M1 makes immutable; a `function` statement is not
  a value binding and passes too. Every other value is
  `module-mutable-state` when it holds, at any depth:
  - a function value: a closure that a call returned
    (`const counter = makeCounter()`), a function made in a `do` block, a
    partial application (whose residual holds its evaluated arguments), a
    function of another module stored in a value;
  - an array or an object (a mutable container); a `List` or a tuple is the
    way to keep a table;
  - a lazy collection that calls a function when it is read
    (`map(step, 1..oo)`), which keeps that function and its activation.

  A precise version, which accepted a function value whose captured scope is
  a module scope, was built and refused in review: a partial application and
  a lazy collection keep state that the captured scope does not show.
- **M6. An error value fails the module.** A top-level statement whose value
  is an error (the file draft, section 6) stops the initialization; the
  module publishes nothing and keeps the failure for the session.

The time and allocation limits of the host apply to initialization as to
any run (`statementTimeLimitMs`, `allocationLimit`).

What M5 refuses that a finer analysis would accept, with the remedy:

```epsil
const scaled = makeScaler(2)        // refused: a closure made by a call
export function scaled(x) { 2 * x } // accepted

const fs = [area, perimeter]        // refused: a list of functions
export area, perimeter              // accepted

const twice = double                // refused when double is a const function
export double as twice              // accepted

const sq = map((k) => k^2, 1..5)    // refused: a lazy collection
export const sq = [k^2 for k in 1..5] // accepted
```

## 5. `import all`

`from "./g.epsil" import all` binds every name that the module exports, and
nothing else (file draft, decision 1). The loader expands it in the link
step, from `programInterface().exports`. The expansion follows the rules of
an explicit list: a name that the importer declares or imports twice is
`import-conflict`, with the location of both.

The engine side has one change: the operator `Import` asks the resolver for
the item `All`, with `{ specifier, name: '*', all: true }`, and the resolver
answers `{ names }` (the type `ImportNames`), the public names of the module.
The engine then requests each name, as for an explicit list: the answer
gives the scope and the local name, which differs from the public name for
`export a as b`. A resolver that does not answer an `all` request (a host
resolver of stage 1) keeps the error `unsupported-import-all`.

`import all` with no `from` stays the parse diagnostic
`import-all-without-from`.

## 6. Paths

The file profile of the file draft, section 7, unchanged: a specifier starts
with `./` or `../` and ends with `.epsil`, and resolves against the location
of the module that writes it. There is no implied extension, no directory
index and no search path. The CLI host makes the canonical identity with
`realpath`, so two spellings of one file, and a symbolic link, are one
module. Every other specifier is `unsupported-specifier`.

An entry program with no location (the REPL, `--eval`, standard input) uses
the working directory when the session starts. A host that gives no base for
such a program gets `missing-import-base` for a relative specifier.

`import "./g.epsil" as g` (the whole module) is `unsupported-namespace-import`
until CE-2178.2.

## 7. Hosts

| Host | Loader | Notes |
| --- | --- | --- |
| CLI `epsil run file` | a session per run, Node file host | `src/cli/session.ts` |
| REPL | one session for the REPL; `.clear` makes a new one | a later input that imports the same name of the same module binds the same view again (no change) |
| MCP server | none: its programs are self-contained, and a program it runs reads no file | `src/cli/mcp.ts`; decided in work item 4 (D7) |
| VS Code: diagnostics, hover, completion | the interface of section 8, no execution | `vscode-epsil/src/server.ts` |
| VS Code: debugger, inline runner | as the CLI | the debugger steps into the entry program only |
| Tycho | none: its specifiers are its own, through its resolver | no change |

## 8. The editor: an interface with no execution

An editor reads the modules that a source imports and does not run them (file
draft, section 7). The static check needs the type of each imported name, and
the stage 1 resolver answers with a scope. The editor's resolver answers with
an **interface scope**: `ce.createScope()` with each exported name declared
with the type that `inferredDeclarationTypes()` (`src/epsil/check-epsil.ts`)
gives for its declaration, and no value. Hover, completion and signature help
read the same scope. The diagnostics of section 2, steps 1 and 2, and M1 and
M2 are also reported in the editor; M3 to M6 need a run, so the editor does
not report them.

The interface of a module is cached by its identity and the version of its
text, so an edit of the entry program does not check its modules again.

## 9. New diagnostics

All are errors, at the import item of the program that the user runs, with a
note for each module on the chain:

| Code | When |
| --- | --- |
| `import-cycle` | the graph has a cycle; the message lists it |
| `module-not-found` | the host has no source for the identity |
| `missing-import-base` | a relative specifier, and the host gave no base |
| `module-failed` | the initialization of a module failed (M3, M4, M6); the note is the error and its statement |
| `module-mutable-state` | M1 or M5 |
| `unsupported-module-declaration` | M2 |
| `unsupported-namespace-import` | `import "./g.epsil" as g` |
| `import-not-exported` | the module does not export the requested name |
| `module-not-loaded` | MathJSON `["Module", name, id]` read with no such module |

`unsupported-specifier` is also the answer of a host that refuses a
specifier. `unresolved-import`, `import-conflict` and
`unsupported-import-all` keep their stage 1 meaning. A problem in a module
is reported with its own code when the loader finds it (the codes above),
and as `module-failed`, with the text of the error, when the parse or the
run of the module finds it. Each code gets a message
and an explanation (`src/epsil/error-explanations.ts`).

## 10. Decisions

The recommended option is first; the alternative is kept so the decision can
be reversed.

- **D1. A preparation step before the run (section 2).** Alternative: the
  resolver loads and initializes a module when the operator `Import` asks for
  it, during the canonical form of the importer. The alternative needs no
  new API, but runs a module inside the canonicalization of another program,
  cannot detect a cycle before something runs, and has no place for an
  asynchronous read.
- **D2. Module scopes under the system scope.** Alternative: under the
  global scope, so that a module sees the host's declarations. The
  alternative makes a module depend on its importer's engine, against the
  file draft (section 4).
- **D3. The run-time rules M3 to M6 reuse `containWrites` and
  `withEffects()`; M5 refuses every closure made by a call, and every array
  and object.** Alternative: an analysis of what each closure captures, and
  a freeze of the arrays and objects of a module after initialization. The
  alternative accepts more modules and is a separate task (`AGENTS.md`, the
  simple, sound version first).
- **D4. The editor checks against an interface scope of types (section 8).**
  Alternative: the editor runs each module under M3 to M6, with a time
  limit, and checks against the real scope. The alternative gives the
  editor the values (a hover on `unitArea` shows `pi`), runs code at each
  edit of a module, and makes the diagnostics depend on the time limit.
- **D5. The second operand of `Module` is the canonical identity.**
  Alternative: the specifier as the importer wrote it. A specifier is
  relative to the file that writes it, so the same module has several; the
  canonical identity is one string, but it holds a path of the host
  (`/Users/…`), which a serialized expression then carries.
- **D6. Types, protocols and conformances refused in a module until CE-2188
  (M2).** Alternative: allow them engine-wide, as in a program today. The
  alternative ships sooner and puts a private declaration of a module in the
  global registry, which the file draft (section 9) forbids.

- **D7 (work item 4).** The MCP server gets no file host. Its `evaluate`
  tool runs inline source, and its HTTP transport can serve a client on
  another machine: a file host would let such a program read any `.epsil`
  file that the server can reach (`../`). No MCP tool runs a file, so the
  row of section 7 had no tool to serve. Alternative: a file host rooted at
  the working folder, refusing a path outside it, for the stdio transport
  only.

- **D8 (work item 5).** The interface scope of a module is the scope of
  the static pass of its source (`checkedProgramScope()`), not a scope of
  names declared with the types of `inferredDeclarationTypes()`: the pass
  already gives each definition its type, a function its signature
  included, which `inferredDeclarationTypes()` does not record. The cache
  is kept per engine (`createEpsilModuleChecker()`): the language server
  checks each version of a document on a fresh engine, so its diagnostics
  build the interfaces again at each check, and only the services that
  share the hover engine (completion, signature help, inlay hints) reuse
  them. `epsil check` checks the modules the same way.

## 11. Work

Each item has its tests; items 1 to 3 are the engine and the loader, 4 and 5
the hosts.

1. **Loader core** (`src/epsil/modules.ts`): discovery, link, cycles,
   `import all` expansion, the session table, `prepare()`, `prepareAsync()`;
   M1, M2. Tests with an in-memory host in `test/epsil/modules.test.ts`,
   including the acceptance cases of the file draft, section 10, that do not
   need a run.
2. **Initialization**: M3 to M6, failure caching. Check first that a closure
   value exposes the activation it captured, which M5 reads; if it does not,
   M5 refuses every function value that is not a top-level definition of the
   module, which is coarser and still sound.
3. **Engine**: the `all` request of the operator `Import`; `["Module", name,
   id]` in the serializer and the reader; `module-not-loaded`.
4. **CLI, REPL, MCP**: the Node file host, `realpath` identities, the base of
   an entry with no file. `test/consumer/epsil-cli-smoke.mjs` runs a program
   of two files.
5. **VS Code**: the interface scope of section 8 in the language server, the
   loader in the debugger and the inline runner;
   `vscode-epsil/test/lsp.test.mjs`.
6. **Documents**: `src/epsil/docs/` (the page on modules), the rules in
   `docs/EPSIL-LANGUAGE-MODEL.md` and `docs/SCOPING-MODEL.md`, the file draft
   marked as superseded where this note decides, `CHANGELOG.md`, and the
   engine guide of `~/dev/cortexjs.io/docs/compute-engine/` for the public
   API.

Compilation is unchanged: a `Program` with an `Import` declines (stage 1
spec, 9.A), and so does a module.
