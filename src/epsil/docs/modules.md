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
host import always names its names.

In this version a file cannot be imported, and `import all` is not available:
a program run with no host gets the error `unsupported-specifier` for a
`from "…"`, and `import all` is the error `unsupported-import-all`.

Programs stored in files (`from "./geometry.epsil"`) are parsed, but there is
no loader for them yet. Such an import is an error unless the host resolves
the string.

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

What this form means for a program stored in a file is not decided yet.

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

**Types and protocols are not exported.** `export type` and
`export protocol` are the error `unsupported-export`; the declaration itself
is kept. A type or a protocol declared by one program is already visible to
every program of the same engine, with no import.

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

**The engine members.** `ce.importResolver` is the function that an `import`
statement calls; `ce.bindImport(name, { scope, name }, target)` binds `name`
in the scope `target` as a read-only view of a definition of another scope.
A host calls `ce.bindImport()` directly to make a definition visible
somewhere without an `import` statement, and `ce.unbindImport(name, target)`
to remove the view. See
[Lexical Scopes](/compute-engine/guides/evaluate/#importing-a-definition-from-another-scope)
in the Compute Engine guide.
