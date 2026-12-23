---
title: Epsil Imports and Exports
sidebar_label: Imports and Exports
slug: /epsil/modules/
description: "Imports and exports in Epsil: the import and export statements, read-only imported names that stay live, and how a host such as a notebook supplies the names."
hide_title: true
date: Last Modified
---
# Imports and Exports

A program **imports** a name that is defined somewhere else, and **exports**
the names that it makes available to other programs. In a notebook, a code
cell imports a name that another cell defines, and exports the names that the
other cells can use:

```epsil
import samples, gain as g

export const threshold = 0.5
export function amplify(xs: list<real>) { xs |> map(x => g * x) }

const amplified = amplify(samples)
export amplified as result
```

An imported name is read-only, and it is not a copy: a read gives the current
value of the definition, and an imported function runs where it was defined.

The standard library needs no import: `sin`, `map` and `sum` are available
in every program.

## Importing a name

`import` is followed by a list of names, separated by commas. `as` gives a
name another local name: after `import gain as g`, the program writes `g`.

```epsil
import samples
import gain as g, threshold
```

A long list can be put in parentheses, over several lines, with a trailing
comma:

```epsil
import (
  samples,
  gain as g,
  threshold,
)
```

An import with no `from` asks the **host** for the name: the notebook that
holds the cell, or the application that runs the program. The host decides
which names exist and where their definitions are. A program run with no host
that supplies names, such as `epsil run` on the command line, gets the error
`unresolved-import`.

`from "…"` names where the names come from:

```epsil
from "./geometry.epsil" import area, perimeter
from "./geometry.epsil" import all
```

The string is read by the host, and only a host gives it a meaning. The
program does not compute it: it is a single-line string with no
interpolation. `import all` takes every exported name and needs a `from`: a
host import always names its names. A host that cannot list the names of a
source gives the error `unsupported-import-all`.

## Importing from a file

On the command line and in the REPL, a program imports the names that
another Epsil file exports. A file that a program imports is a **module**:

```epsil
// geometry.epsil
const tau = 2 * Pi
export function area(r) { Pi * r^2 }
export function perimeter(r) { tau * r }
```

```epsil
// main.epsil
from "./geometry.epsil" import area, perimeter
[area(3), perimeter(1)]
// ➔ [9pi,2pi]
```

**The path.** The string starts with `./` or `../` and ends with `.epsil`.
It is read from the folder of the file that writes it, so a module imports
the modules next to it the same way. A program with no file (`epsil -e`,
standard input, the REPL) reads it from the working folder. Any other string
is the error `unsupported-specifier`, and a file that does not exist is
`module-not-found`. Two paths to one file, also through a symbolic link, are
one module.

**A module runs once, before the program.** Each module that the program
reaches, through its imports and theirs, is read and checked before any of
them runs: an import cycle (`import-cycle`), a missing file, or a name that
a module does not export (`import-not-exported`) stops everything. Then each
module runs once, the modules it imports first. In the REPL, the modules run
once for the session: `.clear` starts over, and reads the files again.

**A module keeps its own names.** A function of a module reads the names of
its module, never those of the program that imports it, and a name that a
module uses without declaring it stays the module's own:

```epsil
// poly.epsil
export const p = x + 1
```

```epsil
// main.epsil
from "./poly.epsil" import p
let x = 10
p
// ➔ x + 1
```

**What a module can contain.** A module is shared by every program that
imports it, so it keeps no state that can change:

- no `let` at its top level, and no constant whose value holds an array, an
  object, or a function that is not written as a function literal
  (`module-mutable-state`). A `do` block can still use its own `let`
  variables to compute a constant, and a function written as a literal or
  with `function` is allowed;
- no output and no unseeded random number: `print` and `random()` are
  refused while a module runs;
- the first statement whose value is an error fails the module
  (`module-failed`), and the program does not run.

A module can export a function with the name of a library function, such as
`Add`. The program that imports it calls it as `Add(…)`, and the `+` of the
program stays the operator of the library. See
[Operators and types of your own](/epsil/operators/#overloading).

A module can declare types, protocols and conformances. They belong to the
module: two modules that both declare `Point` declare two types, and a
program that imports a function of the module can use the values that it
returns, of a type that the program cannot name. A conformance adds to a type
or a protocol that the module declares. A message writes a type of a module
with the identity of its module when the program cannot name the type by its
name: a private type of the module ("got `Square (/shapes.epsil)`"), a type
that the program does not import or imports under another name, or one of
two types of one name ("Expected `Point (/b.epsil)`, got
`Point (/a.epsil)`"). An error made in the code of a module names the types
as the module reads them.

`type(v)` of such a value names the type of the module, also when the
program cannot name it. The value is written with the name that the program
reads (`P` after `import Point as P`), or else with the name that the module
gives it, and a test such as `MatchesType(v, t)` or `t == type(w)` reads the
type of the module, not a type of the program with the same name. A set
and a list operator (`Set`, `Unique`, `in`, `IndexOf`, `Count`) read two
type values of one name that name two types as two values. When one
type value holds two types of one name, the second one is written with a
number: `tuple<Point, Point_2>`. The text alone, as `StringFrom(t)` gives
it, does not name the type of the module: `TypeFrom(StringFrom(t))` reads
the name in the program.

A problem in a module is reported at the `import` of the program that leads
to it, with a note for each module on the way.

`import "./geometry.epsil" as geometry` imports the whole module under one
name, a namespace: see "Importing a file module as a namespace" below. The
MCP server runs self-contained programs and does not read files.

`epsil check` and the VS Code extension read the modules that a program
imports and run none of them. A problem of a module is reported at the
`import`, also an error that the check of the module alone gives, such as a
wrong call in it. An imported name has the type that the module gives it: after
`from "./geometry.epsil" import area`, where `area` is declared
`function area(r: real) -> real`, the call `area("x")` is an error, and the
editor shows the signature of `area` as you type a call. The editor reads a
module that is open in another tab as it is there, saved or not; running a
program (the results shown inline, the debugger) reads the files on disk. A
problem that only a run finds (a `print` in a module, a module whose value
is an error) is reported when the program runs.

## Importing a source as a whole

`import "…" as name` takes the source itself, not a name that it exports. In
a notebook, a picture, a table or a drawing has one value and no exported
names, and its label is a string:

```epsil
import "Sales 2026" as sales
from "primes" import sieve
```

`as` is required: the string is not a name. The import is the same as
`from "…" import default as name`: the value of a source is its export
`default`, and a host that supplies one spelling supplies both. The rules
below apply unchanged.

For a file module, this form imports a namespace.

## Importing a file module as a namespace

`import "./shapes.epsil" as g` binds the namespace `g`. The program reads
each name that the module exports as `g::name`: a value, a function, a
type in an annotation, the constructor of a type, a protocol in a type
test.

```epsil
import "./shapes.epsil" as g
function f(p: g::Point) -> real { p.x + p.y }
f(g::Point(3, 4))           // 7
g::square(3) is g::Shape    // true
```

A namespace imports no name: `square` alone is a name of the program, not
of the module. Only the names that the module exports are members:
`g::tau` for a private value `tau` is the error `import-not-exported`, and
`g::Square` for a private type or protocol `Square` is an unknown type. A
namespace is not a value: `g` alone, `g.area` and `g` as an argument are the
error `namespace-as-value`. The qualifier of `g::` names the namespace that
the program imports, as `std::` names the standard library: a parameter or a
local named `g` does not hide it. The editor completes the members after
`g::`.

## Exporting a name

`export` before a `const` declaration or a function definition exports the
name that it declares. Every spelling of a function definition can be
exported:

```epsil
export const threshold = 0.5
export const (low, high) = (0.1, 0.9)
export function amplify(xs: list<real>) { xs |> map(x => 2x) }
export area(r) = pi * r^2
```

An export list exports names declared elsewhere in the program, before or
after the list. `as` gives the name that importers use:

```epsil
export area, total as sum

area(r) = pi * r^2
const total = area(1) + area(2)
```

An imported name can be exported again:

```epsil
import gain
export gain as level
```

## The rules

**Top level only, imports first.** `import` and `export` are statements of
the program, never of a block or a function body (`misplaced-import`,
`misplaced-export`). The imports come before every other statement; only
comments and pragmas can come before them (`import-not-first`). An export
list can be anywhere at the top level.

<!-- epsil-test: expect-diagnostics -->

```epsil
let x = 1
import samples      // import-not-first
```

**An imported name is read-only.** The name is declared for the whole
program. An assignment to it is the error `read-only-import`:

```epsil
import threshold
threshold = 1
// ➔ Error(ErrorCode("read-only-import", "threshold"))
```

A declaration of the same name at the top level, a definition of a function
of the same name (also a new clause of an imported function), and a second
import of the same local name are the error `import-conflict`. In each case
the program does not run:

```epsil
import threshold
const threshold = 1
// ➔ Error(ErrorCode("import-conflict", "threshold"))
```

A parameter, and a declaration in a block, can use the name of an import.
They hide the import where they are in scope, as they hide any outer name:

```epsil
import threshold
function above(xs: list<real>, threshold) {
  xs |> filter(x => x > threshold)
}
[above([1, 5, 9], 4), do { let threshold = 7; threshold }, threshold]
// ➔ [[5,9],7,0.5]
```

An imported name hides a library name of the same spelling: after
`import sin`, `sin(x)` calls the imported function, and `std::sin(x)` the
library one (see [Naming](/epsil/naming/#the-qualified-name-stdname)).

**An import is a view, not a copy.** A read gives the current value of the
definition. A call of an imported function runs its body where the function
was defined: it reads the names of its own program, never the names of the
importer. If another cell defines `const k = 2` and
`export function scale(x) { k * x }`:

```epsil
import scale
const k = 100
[scale(3), k]
// ➔ [6,100]
```

**Only constants and functions are exported.** An export of a variable
(`export let`, or a `let` name in an export list) is the error
`invalid-export`, and so is an export of a name that the program does not
declare at its top level. Two exports with one public name are
`duplicate-export`. The value of a name that the host supplies, such as a
slider of a notebook, can change between two reads, because the host owns
it; the importer still cannot write it.

**Every import is resolved before the program runs.** Every import is
resolved, and every export is checked, before the first statement runs. If
one of them fails, no statement runs, and the value of the program is the
error:

```epsil
import samples, volume
samples
// ➔ Error(ErrorCode("unresolved-import", "volume"))
```

**Types and protocols.** `export type Point = …` and
`export protocol Shape {…}` export a type or a protocol, and an export list
can name one (`export Point, Shape`). An import binds every meaning of the
name: `import Point` gives the type and its constructor. A sum type exports
its variants only when the list names them, and the members of a protocol
are exported one by one (`export Shape, area`). A conformance is not
exported: it goes with its type (`export type Sq is Shape {…}` is
`invalid-export`). Between the programs of one scope, a type or a protocol
belongs to the scope that its program runs in,
and is visible in the later programs of that scope and of the scopes nested
in it, with no import (see [Protocols](/epsil/protocols/)).

You can rename a protocol member when importing it. After
`from "./shapes.epsil" import area as measure, unitSquare`,
`measure(unitSquare())` calls the imported member even if the importing
module defines its own function named `area`.

A program that only exports runs on its own: an export does not need an
importer.

```epsil-live
export const k = 2
export function double(x) { k * x }
double(5)
// ➔ 10
```

## For hosts

A host is the JavaScript code that runs Epsil programs: a notebook, an
editor, an application. It supplies the names of an import with no `from`,
and it keeps the scope in which it ran each program: an export is a
definition of that scope.

**`programInterface(source)`** reads the imports and the exports of a source
with no engine and no evaluation. A notebook builds its dependency graph from
it: a cell reads its imports and defines its exports.

```ts
import { programInterface } from "@cortex-js/compute-engine/epsil";

programInterface("import gain as g\nexport const k = 2 * g");
// ➔ {
//     imports: [{ name: "gain", local: "g", range: [7, 16] }],
//     exports: [{ local: "k", name: "k", range: [30, 31] }],
//     diagnostics: [],
//   }
```

An import with a `from` has a `specifier` and a `specifierRange`, the range
of the string with its quotes: a notebook that renames a block rewrites the
string there. `import "…" as name` is the item
`{ specifier, specifierRange, name: "default", local, whole: true, range }`.

**The `resolveImport` option** of `executeEpsil()` and `checkEpsil()` finds
the definition of each imported name. It receives `{ specifier, name }` and
returns `{ scope, name }`: the scope that holds the definition and, when it
differs from the requested name, the name of the definition in that scope.
It returns `undefined` for a name that does not resolve. The option sets
`ce.importResolver` for the run. For `import "…" as name` the request is
`{ specifier, name: "default", whole: true }`; a resolver that answers the
export `default` serves both spellings of the import.

This host runs two programs, each in its own scope. The second imports a
function of the first, and the function reads a local of the first:

```ts
import { ComputeEngine, executeEpsil } from "@cortex-js/compute-engine/epsil";

const ce = new ComputeEngine();

const cell1 = ce.createScope({});
ce.pushScope(cell1);
executeEpsil(ce, `
const k = 2
export function scale(x) { k * x }
`);
ce.popScope();

const cell2 = ce.createScope({});
ce.pushScope(cell2);
const result = executeEpsil(ce, `
import scale
const k = 100
[scale(3), k]
`, {
  resolveImport: ({ name }) => (name === "scale" ? { scope: cell1 } : undefined),
});
ce.popScope();

console.log(result.value.toString());
// ➔ [6,100]
```

**A view stays in its scope.** An import binds its name in the scope in
which the program runs, and the name stays there after the run, as a
declaration does. A later program run in the same scope reads it with no
import. A later program that declares the name at its top level, and does not
import it, replaces the import with its own declaration.

**`import all`.** For `from "…" import all`, the resolver receives
`{ specifier, name: "*", all: true }` and returns `{ names }`, the exported
names of the source; the engine then asks for each name. A resolver that
returns `undefined` for this request gives the error
`unsupported-import-all`.

**Files.** `createEpsilModuleSession(ce, host)` loads the modules of
`from "./….epsil"`. The host resolves a string to the identity of a file
(`resolve(specifier, referrer)`) and reads its source (`read(id)`, or
`readAsync(id)` for `prepareAsync()`). `prepare(source, { url })` checks and
runs the modules that the program imports, each one once for the session,
and returns the problems of the modules and the resolver to pass to
`executeEpsil()`:

```ts
import {
  ComputeEngine,
  createEpsilModuleSession,
  executeEpsil,
} from "@cortex-js/compute-engine/epsil";

const files = {
  "/geometry.epsil": "export function area(r) { Pi * r^2 }",
};
const ce = new ComputeEngine();
const session = createEpsilModuleSession(ce, {
  resolve: (specifier) => ({ id: specifier.slice(1) }),
  read: (id) => files[id],
});

const main = 'from "./geometry.epsil" import area\narea(3)';
const { diagnostics, resolveImport } = session.prepare(main, {
  url: "/main.epsil",
});
console.log(executeEpsil(ce, main, { resolveImport }).value.toString());
// ➔ 9pi
```

An editor checks a program without running its modules:
`createEpsilModuleChecker(ce, host).check(source, { url })` reads the
modules, checks them, and returns their problems and a resolver that answers
each imported name with its type and no value. Pass the resolver to
`checkEpsil()` and to the editor services (`epsilCompletions()`,
`epsilHover()`, `epsilSignatureHelp()`, `epsilInlayHints()`) as
`resolveImport`. Each check reads the sources again; the checker keeps the
interface of a module while its source and the interfaces of the modules that
it imports are the same.

`prepare()` and `check()` report a problem of a module once, at the first
import item that leads to it. `failedImports` holds the range of each import
item that a problem prevents. `checkEpsil()` can report such an item again,
as an `unresolved-import` or an `unsupported-import-all`: leave out that
second error when you show the problems of the modules.

```ts
const typed = {
  "/geometry.epsil": "export function area(r: real) -> real { Pi * r^2 }",
};
const checker = createEpsilModuleChecker(ce, {
  resolve: (specifier) => ({ id: specifier.slice(1) }),
  read: (id) => typed[id],
});
const program = 'from "./geometry.epsil" import area\narea("x")';
const checked = checker.check(program, { url: "/main.epsil" });
checkEpsil(ce, program, { resolveImport: checked.resolveImport });
// ➔ diagnostics: Expected `real`, got `string`
```

A name of a module that the MathJSON of a value holds is written
`["Module", name, id]` where the bare name would read another definition, so
the value keeps its meaning when it is read back on the same engine.

**The engine members.** `ce.importResolver` is the function that an `import`
statement calls; `ce.bindImport(name, { scope, name }, target)` binds `name`
in the scope `target` as a read-only view of a definition of another scope.
A host calls `ce.bindImport()` directly to make a definition visible
somewhere without an `import` statement, and `ce.unbindImport(name, target)`
to remove the view. See
[Lexical Scopes](/compute-engine/guides/evaluate/#importing-a-definition-from-another-scope)
in the Compute Engine guide.
