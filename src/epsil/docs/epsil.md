---
title: Epsil
sidebar_label: Introduction
slug: /epsil/
description: Epsil is a programming language for scientific computing built on the Compute Engine.
hide_title: true
date: Last Modified
---

# Epsil

<Intro>
Epsil is a programming language for scientific computing. You can work
with fractions, formulas and measurements in the same program.
</Intro>

Try adding two square roots. Press **Run** or <kbd>⌘/Ctrl</kbd>+<kbd>Enter</kbd>.

```epsil-live
sqrt(8) + sqrt(2)
```

The result is `3 * sqrt(2)`. Epsil simplifies the expression and keeps the
square root exact. Wrap the whole expression in `N(…)` for a decimal, or
change `8` to `18` and predict the new coefficient.

[Why Epsil?](/why-epsil/) explains what the language adds to a math
library. To solve a specific problem, pick a recipe from the
[cookbook](/cookbook/).

:::warning[Experimental]
Epsil is in development. Its syntax and behavior may change between releases.
:::

## Work with formulas

An unassigned name like `x` can stand for a variable in a formula.
Here `simplify` collects like terms.

```epsil-live
simplify(2 + 3x^3 + 2x^2 + x^3 + 1)
```

Values have a type, and strings support `{…}` interpolation:

```epsil-live
let x = 2^11 - 1
"{x} has type {type(x)}"
```

Errors are ordinary values, so a program never throws to its host — a problem
surfaces as an `Error` value or a diagnostic:

```epsil-live
let half = (n) => n / 2
half("ten")
```

## Guide

The guide explains the language through examples and decisions: not only what
syntax means, but when a form is useful and why you might choose it.

<ReadMore path="/epsil/tour/">
Take **A Tour of Epsil** — a one-page, example-led introduction to exact
math, functions, collections, control flow, and types.
</ReadMore>

<ReadMore path="/epsil/getting-started/">
Follow **Getting Started** to run your first program in the browser, in a
terminal or from JavaScript.
</ReadMore>

<ReadMore path="/epsil/examples/">
Explore **complete Epsil programs** for symbolic computation, collections,
calculus, linear algebra, strings, and more.
</ReadMore>

<ReadMore path="/epsil/cli/">
Use the **CLI and interactive REPL** from a terminal.
</ReadMore>

<ReadMore path="/epsil/from-python/">
Coming from **Python**? Translate your idioms — and learn the three reflexes
that silently do the wrong thing.
</ReadMore>

<ReadMore path="/epsil/from-mathematica/">
Coming from **Mathematica**? Most of the mental model carries over; here is
what changes.
</ReadMore>

<ReadMore path="/epsil/evaluation/">
Understand **how Epsil evaluates** — exact values, mutable bindings, lazy
collections, ordinary error values, and session scope.
</ReadMore>

<ReadMore path="/epsil/style/">
Write **idiomatic Epsil** — the style guide: declarations, recursion,
pipelines, building lists, errors as values, effects, and pattern matching.
</ReadMore>

## Tools and Integrations

To embed Epsil in JavaScript, create a Compute Engine and give it an
Epsil program. The value of the last statement is the program's result.

```js
import { ComputeEngine, executeEpsil } from "@cortex-js/compute-engine/epsil";

const ce = new ComputeEngine();
const { value, diagnostics } = executeEpsil(ce, "1 + 2");
```

[Getting Started](/epsil/getting-started/#embed-epsil-in-javascript)
shows how to inspect the result and report errors.

<ReadMore path="/epsil/for-agents/">
Writing Epsil with an LLM? Give it the **language card for AI agents** — a
condensed, machine-verified reference.
</ReadMore>

<ReadMore path="/epsil/mcp/">
Connect ChatGPT, Claude, or another AI assistant to Epsil with the built-in
**MCP server** — exact math as a tool call.
</ReadMore>

## Language Reference

The reference is organized by language feature. Use it when you know what you
are looking for and need the complete rule, grammar, or edge case.

<ReadMore path="/epsil/syntax/">
Read more about the **formal syntax of Epsil** — statements, primaries,
calls and indexing.
</ReadMore>

<ReadMore path="/epsil/literals/">
**Literals** — numbers, strings, symbols, and `$…$` LaTeX islands.
</ReadMore>

<ReadMore path="/epsil/operators/">
**Operators** — arithmetic, logic, relational, and the pipeline operator.
</ReadMore>

<ReadMore path="/epsil/library/">
**Standard library** — every function and constant by category, with
signatures, summaries, and executable examples.
</ReadMore>

<ReadMore path="/epsil/pipelines/">
**Pipelines** — transform data, select elements and rewrite formulas with `|>`.
</ReadMore>

<ReadMore path="/epsil/control-flow/">
**Control flow** — `if`/`else`, `match`, loops, blocks, and functions.
</ReadMore>

<ReadMore path="/epsil/declarations/">
**Declarations** — names, `let`, `const`, destructuring, function-type
annotations that bind their parameters, scopes, and named types.
</ReadMore>

<ReadMore path="/epsil/types/">
**Types** — annotations, named types, effects, and absence values.
</ReadMore>

<ReadMore path="/epsil/protocols/">
**Protocols** — declaring operation sets, conforming types to them, and
dispatching on the receiver.
</ReadMore>

<ReadMore path="/epsil/modules/">
**Imports and exports** — names that a program takes from its host, and
the constants and functions that it makes available.
</ReadMore>

<ReadMore path="/epsil/comments/">
**Comments** — line and block comments.
</ReadMore>

<ReadMore path="/epsil/pragmas/">
**Pragmas** — parser directives embedded in the code.
</ReadMore>

<ReadMore path="/epsil/implementation/">
**Inside Epsil** — the JavaScript API, and the MathJSON each language form
lowers to. Not needed to write Epsil.
</ReadMore>

## Collections

Epsil has literal syntax for lists and dictionaries.

**Lists** are ordered and 1-indexed with `xs[i]`:

```epsil-live
[3, 5, 7, 11]
```

**Dictionaries** are sets of key/value pairs. The empty dictionary is `{}`:

```epsil-live
{one: 1, two: 2}
```

<ReadMore path="/epsil/syntax/#collections-tuples-and-dictionaries">
Read more about **lists, sets, tuples and dictionaries**.
</ReadMore>

## Future Directions

Several keywords are **reserved but not designed** — they are held so that a
future version of Epsil can introduce them without breaking existing programs.
None of the following are part of the language yet, and because the grammar
does not claim any of them, each is still an ordinary identifier today:
`let module = 5` binds a variable named `module`. Prefer not to use them as
names, so that a program keeps working when the language does claim them.

- **Modules** — `module`, and the loading of programs stored in files.
  (`import` and `export` are in use: a program imports the names that its
  host supplies and exports its constants and functions, see
  [Imports and Exports](/epsil/modules/). An import `from "./x.epsil"` is
  parsed, but no loader reads the file yet.)
- **Error-handling keywords** — `try`, `catch`, `throw`. In Epsil, errors are
  ordinary values, so these are not needed for the current design.
- **Concurrency** — `async`, `await`. (`parallel` is in use: it is the
  contextual keyword of `parallel for`, see
  [Control Flow](/epsil/control-flow#parallel-loops).)
- **Macros** and compile-time metaprogramming.

A word the grammar DOES claim — a literal or an active keyword such as `match`,
`for` or `if` — cannot be spelled as a plain symbol at all. Use the verbatim
form for those (`` `match` ``); it works for the reserved words above too.
[`literals.md`](/epsil/literals#symbols) lists which words are in which group.
