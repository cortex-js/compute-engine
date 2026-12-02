# Epsil `import` and `export`

**Status:** APPROVED by the user on 2026-11-30, with the recommended option of
each decision of section 8. Stage 1 is implemented, and section 9 is its
contract as built; `docs/EPSIL-LANGUAGE-MODEL.md` ("Imports and exports") and
`docs/SCOPING-MODEL.md` ("Import views") hold the rules. Stages 2 and 3 are
not started.

**Scope:** the syntax of `import` and `export`, what an import binds, and the
interface with which a host (a notebook) supplies and collects names. File
modules keep the accepted decisions of
[`2026-09-05-epsil-import-system.md`](2026-09-05-epsil-import-system.md) (the
"file draft" below); section 7 lists the three points where this note changes
that draft.

## 1. Two uses, one mechanism

1. **File modules.** A program imports names that another `.epsil` file
   exports.
2. **Notebook names.** A code cell of a Tycho notebook imports a name that
   another block of the notebook defines (a code cell that exports it, a formula
   cell, a table, a slider, an image), and exports the names that the notebook
   makes available to the other blocks.

Both are the same operation: **an import binds a local, read-only name to a
definition that lives in another scope.** The two uses differ only in who finds
that scope. For a file module it is the loader of the file draft. For a notebook
it is the host. So the notebook use needs no loader, no file path and no module
initialization, and it is the first stage (section 6).

## 2. Syntax

```text
import-statement ::= ["from" specifier] "import" import-list
                   | "import" specifier "as" name
import-list      ::= item ("," item)* | "(" item ("," item)* [","] ")" | "all"
export-statement ::= "export" declaration
                   | "export" item ("," item)*
item             ::= name ["as" name]
specifier        ::= a single-line string literal with no interpolation
```

```epsil
import samples, gain as g            // names supplied by the host
from "./geometry.epsil" import area  // names exported by a file (stage 2)

export const threshold = 0.5
export function scale(xs: list<real>) { xs |> map(x => g * x) }

const scaled = scale(samples)
export scaled as result              // list form: a name declared elsewhere
```

- **An import with no `from`** names the host: the notebook that holds the
  cell, or the application that runs the program. A program run with no host
  that supplies names (the CLI) gets `unresolved-import` for it.
- **`import "specifier" as name`** (CE-2296) takes the source as a whole: it
  is the same import as `from "specifier" import default as name`, and the
  request to the resolver carries `whole: true`. Stage 2 decides what the
  form means for a file module; a namespace of the file's exports is the
  likely answer, and a file resolver then reads `whole`, not `default`.
- **A specifier is an opaque string for the host.** Stage 2 defines the file
  profile (`"./x.epsil"`). A notebook can give a meaning to other strings later
  (a section name, a cell label) with no change to the language.
- **`all` needs a `from`.** A host import always names its names: a cell that
  takes every name of a notebook would depend on every block.
- **`export declaration`** accepts a `const` declaration and a function
  definition in each of its spellings. The list form exports a top-level name
  of the program, or an imported name (a re-export), under an optional other
  name.
- `import` and `export` are reserved today and not in use
  (`src/epsil/reserved-words.ts`), so they become active keywords at the start
  of a statement. `from`, `as` and `all` are read only in these statements.

## 3. Rules

**R1. Top level only, imports first.** `import` and `export` are valid only as
direct statements of the program. The imports come before every other
statement (comments and pragmas excepted). An export list can be anywhere at
the top level and can name a later declaration.

**R2. An import declares a read-only local.** The name is declared in the
scope of the program, for the whole program. An assignment to it, a
declaration of the same name at the top level, a second import of the same
local name, and a new clause for an imported function are static errors. A
nested block or a parameter can shadow it. An imported name wins over a
library name: after `import sin`, `sin(x)` calls the imported function and
`std::sin(x)` the library one.

**R3. An import is a view, not a copy.** A read gives the current value of the
exporter's binding. A call of an imported function runs its body in the scope
where the function was defined: it reads the locals of its own cell or file,
never names of the importer. This is the case that Tycho cannot serve today (a
function sent to another cell as a value loses its scope:
`~/dev/tycho/requirements/archive/NOTEBOOK_CELL_SCOPE_AND_REFERENCES.md`, C5).

**R4. Exports are immutable.** Only a `const` and a function can be exported
(file draft, decision 3). The value of a host name (a slider) can change
between two reads, because the host owns it; the importer still cannot write
it.

**R5. Resolution comes before execution.** Every import is resolved, and every
export checked against a declaration, before a statement runs. An import that
does not resolve, or an export of a name that the program does not declare, is
a diagnostic at that statement, and the program does not run.

**R6. Values only in the first version.** `export type`, `export protocol` and
an import of a type name are the diagnostic `unsupported-export`: types and
protocols are engine-wide today, so a program already sees them without an
import (file draft, section 9).

## 4. Lowering

Two declaration operators of `Program`, held and with the value `Nothing`:

- `["Import", source, item, …]`: `source` is a string or `Nothing`; an item is
  the symbol `name` or `["Tuple", name, local]`.
- `["Export", item, …]`, with the same item form (`local`, `public`).

`export const k = 5` lowers to the declaration followed by `["Export", "k"]`, so
no reader of a declaration changes; the serializer and the formatter print an
`Export` of one name that follows its declaration as the prefix form. This
shape is a proposal: stage 1 confirms it against the round-trip tests.

## 5. Host interface

Three additions. The names are placeholders.

1. **A static query**, with no evaluation and no resolver: the imports of a
   source (specifier, name, local name, range) and its exports (local name,
   public name, range). A notebook builds its dependency graph from it: a cell
   reads its imports and defines its exports.
2. **A resolver option** of `executeEpsil()`, `checkEpsil()`, the debugger and
   the editor functions: `resolveImport({ specifier, name })` returns the scope
   that holds the definition, and the name in that scope, or nothing. The static
   check reads the type from the definition; it needs no value.
3. **A view primitive** on the engine: bind a read-only name in one scope to a
   definition of another scope. The `import` statement uses it. A host uses it
   directly, for example to make an export of a code cell visible to the
   formula cells of its section.

The host keeps the scope in which it ran a program, so it needs no "exports
of the run" result: an export is a definition of that scope, and the host
answers a later `resolveImport` with that scope. An exported function stays
valid as long as the host keeps the scope.

**Notebook profile (Tycho owns it; a sketch).** A code cell with exports is a
definer of those names in its scope group, with the existing owner and
`duplicate` rules. A table, a slider and a formula definition are already
definitions of the group's scope, so an import of one resolves to that scope.
An image needs a name in the file format and a value type; that is Tycho's
design. Whether an import reaches another section is Tycho's choice, in the
resolver.

## 6. Stages

1. **Host names.** The syntax, the two operators, R1 to R6, the static query,
   the resolver and the view primitive; `from "…"` is parsed and goes to the
   host's resolver, and gives `unsupported-specifier` when no resolver is set.
   The
   formatter, the highlighter, completion, hover, the VS Code extension, the
   MCP tools and the pages of `src/epsil/docs/` are part of the stage. This is
   all that Tycho needs.
2. **File modules.** The loader of the file draft: `.epsil` paths, one
   instance per session, restricted initialization, cycles refused, module-owned
   free symbols, the CLI.
3. **Later, each with its own note:** types and protocols, namespace imports
   (`geometry::area`), dynamic import.

## 7. Changes to the file draft

- The import with no `from` is new.
- The file draft has only the export list. This note adds the prefix form
  (`export const`, `export function`).
- The file draft leaves "live binding or snapshot" undecided, because its
  exports are immutable. R3 decides it: a view. For a file module the two are
  the same, because nothing can change an export after initialization.

Everything else in the file draft stands, and the draft is revised when stage
2 starts.

## 8. Decisions

The user took the first option of each line on 2026-11-30. The alternative is
kept so that a decision can be reversed.

- **D1. The host import is `import x`, with no `from`.** Alternative: every
  import has a specifier (`from "notebook" import x`). The specifier adds
  nothing in a notebook, and a cell would repeat it on every line.
- **D2. Both export forms.** Alternative: the list only, as in the file draft.
  A short cell reads better with `export function f(x) { … }` than with a
  separate list, and re-exports and aliases need the list.
- **D3. Exports are `const` and functions only (R4).** Alternative: `export
  let` in a program that the host runs (not in a file module), read live by the
  importers. A cell that accumulates in a `let` then writes
  `export const total = sum`. The alternative makes a notebook depend on when
  the exporter last wrote the variable, and CE has no notification for it.
- **D4. Imports first (R1).** Alternative: anywhere at the top level, in
  effect for the whole program. The strict rule can be relaxed later; the
  reverse breaks programs.
- **D5. A failed import stops the program (R5).** Alternative: each statement
  fails alone, as in `Program`. The alternative gives one error per use of the
  missing name.
- **D6. In a notebook, `import` is added to the implicit reads.** Today a code
  cell reads the names of its section with no declaration (rule S3 of Tycho's
  cell-scope document), and existing notebooks rely on it. Alternative: a code
  cell reads an outside name only through `import`. The alternative gives the
  exact read set of a cell from its source, which Tycho's graph wants, and
  breaks every code cell that reads a slider or a table until it is edited.
  This is a Tycho decision; it needs no CE change in either case.
- **D7. The host keeps the scopes (section 5).** Alternative: `executeEpsil()`
  returns the exported values. A returned value cannot carry a function with
  its scope (R3), which is the case the feature exists for.

## 9. Stage 1: the contract of the implementation

Three work items. Items A and B do not depend on each other; item C needs
both.

### 9.A Engine

**Types and API** (public; the names are final unless a conflict is found):

```ts
type ImportRequest = { specifier?: string; name: string };
type ImportSource = { scope: Scope; name?: string }; // name: default, the requested name
type ImportResolver = (request: ImportRequest) => ImportSource | undefined;

ce.importResolver: ImportResolver | undefined;
ce.bindImport(name: string, source: ImportSource, scope?: Scope): void;
ce.unbindImport(name: string, scope?: Scope): boolean;
```

- **`ce.bindImport()` is the view primitive.** It binds `name` in `scope`
  (default: the current lexical scope) to the definition OBJECT that
  `source.scope` holds as an own binding under `source.name ?? name`, and
  records `name` as a view of `scope`. One object in two scopes gives R3
  (measured 2026-11-30: a read is live, and a function runs in its defining
  scope). It throws when `source.scope` has no own binding of that name, and
  when `scope` has an own binding of `name` that is not a view. A view can be
  bound again, to the same definition or to another one: a host that runs the
  exporter again binds the new definition.
- **`ce.unbindImport()` removes a view** and leaves the definition of the
  owner; it returns `false` when the scope has no such view. A host uses it
  when the block that exports a name is deleted.
- **A view outlives the program that bound it**, as a declaration does: a later
  program in the same scope reads it with no import. A later program that
  does not import the name and declares it at its top level replaces the
  view, as it replaces a declaration of an earlier program. An assignment to
  it stays refused.
- **A write through a view is refused.** `Assign`, `AddTo`, `DefineFunction`
  and `Declare` of a name whose binding, found from the current scope, is a
  view of the scope that holds it give the error `read-only-import` and change
  nothing. The record is per scope and per name, not on the definition: the
  owner still writes its binding. The existing seal of a Document row
  (`boxed-expression/prepared-import-binding.ts`) is on the definition object,
  so it cannot serve. A declaration in a nested scope shadows a view, as it
  shadows any outer name.

**Operators.** `Import` and `Export`, both lazy, of type `nothing` and value
`Nothing`, valid only as a direct statement of a `Program` (elsewhere:
`misplaced-import`, `misplaced-export`).

- `["Import", source, item, …]`: `source` is a string or `Nothing`; an item is
  a symbol `name`, `["Tuple", name, local]`, or the symbol `All`. The
  canonical form of a `Program` handles its `Import` statements before every
  other statement: for each item it calls `ce.importResolver`, and it binds
  the items with `ce.bindImport()` only when every item of the program has
  resolved, so a failed import binds nothing. Errors: `unresolved-import` (no
  result from the resolver, no resolver for an import with no specifier, or
  an answer that names no binding), `import-conflict` (two imports of one
  local name, or a top-level declaration of the program with that name),
  `unsupported-specifier` (a specifier when no resolver is set),
  `unsupported-import-all` (`All` in stage 1; a code of its own, so that its
  message does not depend on the arguments of `unsupported-specifier`).
- `["Export", item, …]`: an item is a symbol `local` or
  `["Tuple", local, public]`. Each local name is, in the scope of the program,
  a constant or a function that the program declares at its top level (before
  or after the `Export`), or a view. Errors: `invalid-export` (no such
  top-level name, or a variable), `duplicate-export` (two exports of one
  public name).
- **R5.** A `Program` with an `Import` or `Export` statement in error evaluates
  no statement; its value is the first such error.
- **Compilation.** A `Program` with an `Import` or `Export` statement declines
  in stage 1 unless the existing compiler already handles it with no new code;
  no handler is added.

### 9.B Syntax

- The parser reads the statements of section 2 and lowers them as section 4
  says, with the source offsets of each statement. `import` and `export`
  become active keywords (the verbatim form `` `import` `` still names a
  symbol); `from` is read as a keyword only at the start of a statement and
  before a string; `as` and `all` only inside these statements.
- Parser diagnostics: `misplaced-import` and `misplaced-export` (not at the
  top level), `import-not-first` (R1), `import-all-without-from`, an
  interpolated or multi-line specifier, an empty list.
- `export type` and `export protocol` give `unsupported-export` (R6).
  `export let` is parsed; the engine refuses it with `invalid-export` (R4).
- `serializeEpsil()`, the formatter and the highlighter read and print the
  two statements. An `Export` of one name that directly follows the
  declaration of that name prints as the prefix form.
- The static query, in `src/epsil/program-interface.ts` and exported from the
  Epsil entry point:

```ts
programInterface(source: string): {
  imports: { specifier?: string; name: string; local: string; range: [number, number] }[];
  exports: { local: string; name: string; range: [number, number] }[];
  diagnostics: ParsingDiagnostic[];
}
```

  `import all` is one entry whose `name` and `local` are `"*"`. The range of
  an entry is the range of its item.

### 9.C Wiring, tools and documentation

- The option `resolveImport` of `executeEpsil()`, `executeEpsilAsync()`,
  `checkEpsil()` and the debugger sets `ce.importResolver` for the run and
  puts the previous value back.
- The static checks treat an import as a binder: the library-name pass does
  not rewrite an imported name, and an assignment to an imported name is the
  static diagnostic `read-only-import` at the assignment.
- Messages and explanations for each new code; completion, hover, occurrences
  and definition sites know an imported name; the MCP tools and the VS Code
  grammar know the two keywords.
- The pages of `src/epsil/docs/` (a new page for modules, the reserved-word
  lists), `CHANGELOG.md`, and the engine guide of
  `~/dev/cortexjs.io/docs/compute-engine/` for the two engine members.
- An end-to-end test of the notebook case: two programs in two sibling
  scopes, the second imports a function of the first that reads a local of
  the first.
