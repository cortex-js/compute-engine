---
title: Getting Started with Epsil
sidebar_label: Getting Started
slug: /epsil/getting-started/
description: Run Epsil in your browser, then try the command line, run a source file or embed Epsil in JavaScript.
hide_title: true
date: Last Modified
---
# Getting Started

<Intro>
Run your first Epsil program here in the browser. All you need to do
is press **Run**.
</Intro>

```epsil-live
square(x) = x^2
1..5 |> square
```

The first line defines a function. The second pipes the range `1..5` into
`square`. Here `|>` applies the function to each integer, giving
`[1, 4, 9, 16, 25]`. Change `5` to `10` and run it again.
What happens if you change the exponent to `3`?

Choose **Open in playground** to keep experimenting with your version,
or [take the tour](/epsil/tour/) for more examples. To run the same
program on your computer, follow the steps below.

:::warning[Experimental]
Epsil is experimental. Its syntax and behavior may change between releases.
:::

## Install

With Node.js and npm installed, open a terminal in your project folder
and install the Compute Engine package. It includes Epsil.

```shell
npm install @cortex-js/compute-engine
```

The package installs an `epsil` command. During development, run the
project-local command through `npx`.

## Try the REPL

Start an interactive session:

```shell
npx epsil
```

Enter a declaration, then use it in another expression:

```text
epsil> let x = 5
5
epsil> x^2
25
```

The REPL keeps declarations and assignments between inputs. Enter `.help` for
the available commands and `.exit` when you are done.

## Run a Source File

Save the original program from the top of this page as `squares.epsil`.

```epsil
square(x) = x^2
1..5 |> square
```

Run it:

```shell
npx epsil squares.epsil
```

The result is:

```text
[1,4,9,16,25]
```

The conventional file extension is `.epsil`.

## Work Symbolically

Expressions remain exact and symbolic by default:

```epsil-live
simplify(2 + 3x^3 + 2x^2 + x^3 + 1)
```

Use `N()` when you want a numeric approximation:

```epsil-live
N(sqrt(2))
```

## Embed Epsil in JavaScript

Import the experimental Epsil entry point, create a `ComputeEngine`, then
execute source text:

```js
import {
  ComputeEngine,
  executeEpsil,
} from "@cortex-js/compute-engine/epsil";

const ce = new ComputeEngine();
const { value, diagnostics } = executeEpsil(
  ce,
  "factorial(n) = 1 if n <= 1 else n * factorial(n - 1)\nfactorial(10)"
);

if (diagnostics.length > 0) console.error(diagnostics);
console.log(value.toString()); // 3628800
```

Calls made with the same `ComputeEngine` share its top-level declarations,
which is useful for notebook cells and other stateful sessions. Create a fresh
engine when you want an isolated program.

To check a program without running it, for example after each edit in an
editor, use `checkEpsil`. It gives the parse errors and the static type errors
that `executeEpsil` reports before it runs a statement. While the program has
a parse error, the type errors of the other complete statements are still
reported. It assigns no value,
defines no function and declares no type on the engine, so it is safe on a
shared engine, and a type that the engine already knows is not an error:

```js
import { ComputeEngine, checkEpsil } from "@cortex-js/compute-engine/epsil";

const ce = new ComputeEngine();
const { diagnostics } = checkEpsil(ce, 'let b = "x" + 1');
console.log(diagnostics[0].message[0]); // static-type-error
console.log(diagnostics[0].code); // incompatible-type
```

A static type error has the engine error code in its `code` field, so a host
can tell one static error from another without reading the message. Its
`args` field holds the operands of the engine error after the code, as
strings: the name of the variable for `variable-redeclaration`,
`read-before-declaration`, `assignment-to-undeclared-variable` and
`constant-assignment`, the expected and the actual type for
`incompatible-type`:

```js
const { diagnostics } = checkEpsil(ce, "let a = 1; let (a, c) = (3, 4)");
console.log(diagnostics[0].code); // variable-redeclaration
console.log(diagnostics[0].args); // [ 'a' ]
```

The
`range` of a diagnostic is the `[start, end)` offsets of the source it is
about: for a name that a statement reads before its `let`, the range of that
name.

The `message` of a diagnostic is a code and its arguments. To show it to a
user, `epsilDiagnosticMessage` gives the sentence that the `epsil` command line
shows, without the code:

```js
import { ComputeEngine, checkEpsil, epsilDiagnosticMessage } from "@cortex-js/compute-engine/epsil";

const ce = new ComputeEngine();
const { diagnostics } = checkEpsil(ce, "let x: notatype = 1");
console.log(diagnostics[0].message[0]); // type-annotation-error
console.log(epsilDiagnosticMessage(diagnostics[0])); // Unknown type `notatype`
```

The sentence does not quote the source that the `range` names: show it with
that range underlined. For `let b = "x" + 1`, the sentence is
``Expected `number`, got `string` `` and the range is `"x"`.

An error that only a run finds, such as a division by zero in a loop, is not in
these diagnostics.

## Where to Go Next

<ReadMore path="/epsil/tour/">
Read **A Tour of Epsil** for a compact, example-led introduction to the
language before diving into individual features.
</ReadMore>

<ReadMore path="/epsil/examples/">
Study **complete programs** covering control flow, collections, symbolic
calculus, linear algebra, strings, and reproducible randomness.
</ReadMore>

<ReadMore path="/epsil/cli/">
Learn the **CLI and REPL** commands, output modes, diagnostics, and evaluation
limits.
</ReadMore>

<ReadMore path="/epsil/syntax/">
Use the **language reference** for syntax, operators, declarations, types, and
control flow.
</ReadMore>

<ReadMore path="/epsil/from-python/">
Already know **Python**? Start from the idiom-by-idiom translation guide.
</ReadMore>

<ReadMore path="/epsil/from-mathematica/">
Already know **Mathematica**? Start from the Wolfram Language translation
guide.
</ReadMore>
