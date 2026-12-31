---
title: Epsil CLI
sidebar_label: CLI
slug: /epsil/cli/
description: "The epsil command-line interface: run files, evaluate inline programs, format and check programs, or start an interactive REPL."
hide_title: true
date: Last Modified
---
# Epsil CLI

The `@cortex-js/compute-engine` package installs an `epsil` command for
evaluating Epsil source from a terminal. It can run a source file, evaluate an
inline program, read a program from standard input, or start an interactive
REPL.

:::warning

Epsil and its command-line interface are experimental. Their syntax and
behavior may change between releases.

:::

## Installation

Install the Compute Engine package in a project:

```shell
npm install @cortex-js/compute-engine
```

The package exposes `epsil` through npm's local executable directory. Run it
through `npx` or from a package script:

```shell
npx epsil --version
```

## Running Programs

With a source file:

```shell
npx epsil program.epsil
```

With an inline program:

```shell
npx epsil --eval 'Simplify(2 + 2x)'
```

From standard input:

```shell
printf '1/2 + 1\n' | npx epsil
```

Use `-` as the file name to explicitly read standard input:

```shell
npx epsil - < program.epsil
```

A program imports from other `.epsil` files with
`from "./geometry.epsil" import area`. The path is read from the folder of
the file that writes it; an inline program, standard input and the REPL read
it from the working folder. Each module runs once, before the program, and
in the REPL once for the session, until `.clear`. See
[Importing from a file](/epsil/modules/#importing-from-a-file).

The conventional Epsil file extension is `.epsil`. A source file
can be made directly executable with a hashbang:

```epsil
#!/usr/bin/env epsil

let radius = 3
pi * radius^2
```

## Options

| Option | Description |
|:--|:--|
| `-e`, `--eval <source>` | Evaluate Epsil source supplied on the command line. |
| `--json` | Write the result as formatted [MathJSON](/epsil/implementation/), the representation Epsil programs are evaluated in. Finite lazy collections (`Range`, `Map` results, …) are materialized into their elements, up to 10,000. |
| `--epsil` | Write the result as serialized Epsil source. |
| `--latex` | Write the result as LaTeX. |
| `--from <format>` | The notation of the source: `epsil` (the default) or `latex`, a single LaTeX expression. See [LaTeX Input and Output](#latex-input-and-output). |
| `--fancy-symbols` | With `--epsil`, write the Unicode notations instead of the ASCII spellings: `√x` for `sqrt(x)`, `∛x` and `∜x` for cube and fourth roots, `x²` for `x ^ 2`, and `×`, `÷`, `−`, `≠`, `⩽`, `⩾`, `∈`, `⇒` for the operators. Every notation reads back to the same expression. |
| `--diagnostics <fmt>` | Write diagnostics as `text` (the default) or as a `json` array. |
| `--time-limit <ms>` | Set the evaluation deadline in milliseconds. The default is `10000`; `0` disables it. |
| `--compile` | Compile the program to JavaScript and run the generated code instead of interpreting it. See [Running a Compiled Program](#running-a-compiled-program). |
| `--workers <n>` | Give the engine a pool of `<n>` worker threads and run each program asynchronously. See [Worker Threads](#worker-threads). The default is `0`, no pool. The largest value is `256`. `--workers auto` uses the number of processor cores minus one, from 1 to 8. |
| `--no-color` | Disable color in diagnostics. The [`NO_COLOR`](https://no-color.org/) environment variable is also honored. |
| `-h`, `--help` | Display command help. |
| `-v`, `--version` | Display the package version. |

`--json`, `--epsil` and `--latex` are mutually exclusive, and
`--fancy-symbols` requires `--epsil`. With neither output option, results use the ordinary textual
representation of a value. An imaginary number is written with `i` (`2i`), or as
a call, `complex(0, 2)`, when the program gives `i` another meaning. In the same
way, a call of a library function is written `max(x, y)`, or `Max(x, y)` when the
program gives `max` another meaning. Symbolic sums, products, integrals and
limits print as calls you can enter again, including their variables and bounds.

```bash
$ npx epsil --epsil -e 'Sqrt(2) * x^2'
Sqrt(2) * x ^ 2
$ npx epsil --epsil --fancy-symbols -e 'Sqrt(2) * x^2'
√2 × x²
```

## LaTeX Input and Output

With `--from latex`, the source is a single LaTeX expression instead of an
Epsil program. It can come from `--eval`, a file, or standard input, and
combines with every output option:

```shell
$ npx epsil --from latex -e '\int_0^1 x^2\,dx'
1/3
$ npx epsil --from latex --latex -e '\frac{1}{2}+\frac{1}{3}'
\frac{5}{6}
$ echo '\frac{d}{dx} \sin(x^2)' | npx epsil --from latex
2x * cos(x^2)
```

A LaTeX parse error is reported like a runtime error, quoting the LaTeX
where the parser stopped:

```shell
$ npx epsil --from latex -e '1+'
error: Unexpected operator at `+`
```

In the REPL, `--from latex` makes each entry a LaTeX expression (`.load`
still reads an Epsil file). `--latex` also applies to Epsil programs: it
writes the value of the program as LaTeX.

```shell
$ npx epsil --latex -e 'Sqrt(8) / 2'
\sqrt{2}
```

## Running a Compiled Program

With `--compile`, the program is compiled to JavaScript and the generated
code is run, instead of the program being interpreted:

```shell
npx epsil --compile program.epsil
```

The value of the compiled program is written the same way as an interpreted
result, and every output option (`--json`, `--epsil`, `--latex`) and
`--from latex` apply. Use this mode to see what a compiled program answers
(a host that compiles Epsil, such as a graphing application, runs the same
generated code) and to compare it with the interpreter.

The compiled route differs from the interpreter in three ways:

- **Arithmetic is machine arithmetic.** Every number is a float: `1/3` is
  `0.3333333333333333`, `sqrt(2)` is `1.4142135623730951`, and `2 + 1` is the
  float `3.0` (written `3`, and `{num: "3.0"}` with `--json`). A pole is
  `+oo` or `NaN`, where the interpreter answers an exact value. Rounding can
  change the answer of a test for equality, as the example below shows.
- **Every symbol must have a value.** The interpreter keeps a symbol with no
  value symbolic (`x + 1` evaluates to `x + 1`); compiled code has no
  symbolic values, so such a program is a runtime error naming the symbol.
- **A construct the JavaScript target does not compile is an error.** The
  error names the construct (`Simplify`, a pattern the target has no lowering
  for) instead of falling back to the interpreter. A program with an `import`
  is such a program: run it without `--compile`. So is a program with a
  function that reads a top-level variable that the program assigns again
  after its declaration: give the value to the function as an argument. A
  function can read a top-level `const`, or a `let` that is not assigned
  again, that holds a number, a boolean, a color, or a list or tuple of
  numbers.

```bash
$ npx epsil --compile -e 'f(x) = x^2 + 1
f(3)'
10
$ npx epsil --compile -e 'x + 1'
error: Unbound symbol: `x` has no value; a compiled program cannot keep a symbol symbolic
 --> 1:1
  |
1 | x + 1
  | ^^^^^
```

The weights `1/6`, `1/3`, `1/3` and `1/6` add to exactly 1, and the sum of the
four floats does not. A program that tests the sum with `==` takes the other
branch when it is compiled:

```bash
$ npx epsil -e 'isUnit(w: list<real>) = sum(w) == 1
isUnit([1/6, 1/3, 1/3, 1/6])'
true
$ npx epsil --compile -e 'isUnit(w: list<real>) = sum(w) == 1
isUnit([1/6, 1/3, 1/3, 1/6])'
false
```

Where an approximate answer is enough, compare with a tolerance:
`abs(sum(w) - 1) < 1e-9` gives `true` on both routes. Where the algorithm needs
exact cancellation, such as a polynomial division that tests a remainder for
zero, do not compile it.

A value the compiled code answers that cannot be printed (the program
evaluates to a function) is a runtime error too. A color is answered in the
OKLCh color space, the canonical space of the compiled targets, whichever
constructor the program wrote. Parse errors and static type errors are
reported as they are for an interpreted program. The `--time-limit` deadline
covers parsing and compiling; the generated code then runs to completion.

## Checking a Program Without Evaluating It

`epsil check` parses a program and reports its diagnostics — syntax errors,
malformed strings, invalid type annotations, `match` shape problems (a
`match` over a sum type that leaves a variant uncovered included), and the
trap lints (`=` inside a call argument, a literal index `0`, a `//` comment
that reads as floor division) — without evaluating anything. It also prepares
the program to run (still without running it) and reports the problems that
surface there — type errors such as `"a" + 1`, a wrong argument count, or a
call whose argument cannot satisfy a parameter annotation of the function it
names (`let k = (n: integer) => n + 1` then `k(1.5)`) — as
`static-type-error` diagnostics anchored to the offending statement.
An `Error(…)` value the program itself builds is not reported: errors are
values. It accepts the same source forms as evaluation: a file,
`--eval`, or standard input. The modules that the program imports
(`from "./geometry.epsil" import area`) are read and checked, and none
runs: a problem of a module is reported at the `import`, and an imported
name has the type that the module gives it.

```shell
npx epsil check program.epsil
npx epsil check --eval 'let x = 5; x +'
```

The exit status is `0` when there are no error diagnostics (warnings are
allowed) and `1` otherwise. With `--json`, a machine-readable envelope is
written to standard output instead of formatted text on standard error:

```shell
$ npx epsil check --eval 'a+ b' --json
{
  "ok": true,
  "diagnostics": [
    {
      "severity": "warning",
      "code": "asymmetric-operator-whitespace",
      "args": ["+"],
      "message": "asymmetric operator whitespace: +",
      "start": 1,
      "end": 2,
      "line": 1,
      "column": 3,
      "fixits": [{ "start": 1, "end": 2, "value": " + " }]
    }
  ]
}
```

`start`/`end` are 0-based character offsets into the source; `line`/`column`
are 1-based. A `fixits` entry is a replacement (`value`) for the source range
`[start, end)`. The same structured form is available during evaluation with
`--diagnostics json`, which writes the array to standard error.

### Reporting the effects of each function

With `--effects`, `check` also reports what the engine inferred about the
**effects** of each top-level function the program defines — a `function`
statement (any of its spellings), or a `let`/`const` whose value is written
as a function literal. The report goes to standard output, one line per function:

```shell
$ npx epsil check --effects --eval 'function f(x) { Print(x); x + 1 }
function g(x) pure { x * 2 }
let k = x => Random() + x'
f (line 1): console
g (line 2): pure (declared)
k (line 3): random
```

The labels are the [effect labels](/epsil/control-flow/#effect-specifiers) the body
reaches (`console`, `random`, `state`, …), `pure` when there are none, and
`any` when the body calls something the engine does not know, so nothing can
be ruled out. `(declared)` marks a contract the author wrote on the
definition (`pure`, `random`, …); the labels are then what the author
promised, which the check has verified against the body. A multi-clause
function is one entry, the union of its clauses, at the line of its first
clause. Functions defined inside a block are not listed.

With `--json`, the same report is the `effects` array of the envelope:
`name`, `effects` (a list of labels, or `"any"`, or `null` when nothing could
be inferred), `declared`, and the position of the name (`start`/`end`
offsets, `line`/`column`). The MCP `check` tool accepts `"effects": true` for
the same array.

Because `check` does not evaluate, it does not report runtime problems —
unknown-function suggestions, type mismatches at call sites, or error values.
Those surface when the program runs.

## Formatting a Program

`epsil format` writes a program in the Epsil style, within 80 columns. Without
a file, it reads the program from standard input and writes the formatted text
to standard output:

```shell
$ echo 'f(x)=x^2+2*x+1' | npx epsil format
f(x) = x^2 + 2 * x + 1
```

With `--write`, each file is rewritten in place, and the name of each file
that changed is printed. With `--check`, nothing is written: the name of each
file that is not formatted is printed, and the exit status is `1` when there
is one, which suits a continuous-integration step.

```shell
npx epsil format --write *.epsil
npx epsil format --check *.epsil
```

A program with a syntax error is not formatted: its diagnostics are printed
and the exit status is `1`. Formatting changes only the space between tokens,
the line breaks, the trailing commas and the `;` between statements. Names,
numbers, strings, comments, LaTeX islands and the spelling of each operator
(`:=` stays `:=`) are kept. Before it writes anything, the formatter parses its
output and checks that it is the same program with the same comments. A
position or clock pragma (`#line`, `#column`, `#date`, `#time`) is compared
as written, not by its value: after formatting, `#line` and `#column` give
the position in the formatted text. The style has no options:

- An indent is two spaces. A line breaks only where it does not fit in 80
  columns; a line longer than that remains only when nothing in it can break
  (a long string, a comment).
- `^` and `..` are written tight (`x^2`, `1..10`), also before a prefix `-`
  or `!` (`x^-1`, `0..-1`), but not after a postfix operator (`n! ^ 2`);
  every other infix operator has a space on each side (`1 / k`, `2 * x`). A
  compound unit written tight after a pipe stays tight, as in a quantity
  (`36 km/h |> m/s`). A type keeps
  its spelling
  (`list<real>`). A type written on several lines is put on one line. A type
  declaration that does not fit has each field of its record type on a line,
  with no comma after the last field, or each variant of its sum type on a
  line that starts with `|`. With a `|` before the first variant, each variant
  is always on a line; a union followed by `is` stays on one line. A field
  whose type is a record stays on one line.
- A type, or the parameters in `f(x, y) = …`, with a comment at the end of one
  of its lines has each argument or field on a line, before its comment.
- A list, a tuple or an argument list that does not fit has one element per
  line and a trailing comma. A list of literals (numbers, strings, names, and
  lists or tuples of them) fills each line instead. When the last argument of
  a call is a list or a function with a body, and the call up to it fits, it
  opens on the line of the call: `map(isValid, [` … `])`,
  `any(xs, x => {` … `})`.
- A long right side of `=` moves to the next line when it fits there whole;
  otherwise it breaks inside its brackets.
- A chain of operators that does not fit breaks before each operator, so each
  continuation line starts with the operator. When the first operand of a
  chain on the right side of `=` does not fit on the line of `=` but fits on
  the next line, the line breaks after `=`, and each operand is on a line of
  its own, one level in. In the condition of `if`,
  `while` and `for`, the continuation lines are indented by four spaces, so
  they stand apart from the body. In the result of a case of `match`, after `=>`
  and outside brackets, the chain breaks after each operator: a line that starts with an operator
  starts the next case (`== lim => …`).
- A body with one statement is on one line when it fits; a body with several
  statements has one statement per line. `else` follows `}` on the same line.
  A dictionary is written tight against its braces (`{a: 1}`), a body with a
  space inside them (`{ x + 1 }`).
- Comments at the end of consecutive lines are aligned. A comment is never
  re-wrapped. At most one blank line separates two statements.

For example:

```shell
$ cat sample.epsil
let table = [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]
if abs(e[1] - k) < 1e-6 and abs(e[2] - x) < 1e-6 and abs(e[3] - y) < 1e-6 and abs(e[4] - z) < 1e-6 { good = false }
$ npx epsil format sample.epsil
let table = [
  (1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"),
  (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I"),
]
if abs(e[1] - k) < 1e-6
    and abs(e[2] - x) < 1e-6
    and abs(e[3] - y) < 1e-6
    and abs(e[4] - z) < 1e-6 {
  good = false
}
```

To keep a layout that the style would change, such as a matrix written as
aligned rows, put the statements between `// epsil-format: off` and
`// epsil-format: on`. Each directive is a comment on a line of its own,
between two statements. The statements between them are copied as written,
except that they move with the indentation of their body, and their line
breaks become `\n`. (A line inside a string or a comment that spans lines does
not move, since that would change it, and nothing moves when a tab indents a
line.) A directive `off` with no `on` runs to the end of its body, or of the
file. `epsil fix` leaves these statements as written too.

```epsil
// epsil-format: off
let rotation = [
  [cos(t), -sin(t), 0],
  [sin(t),  cos(t), 0],
  [0,       0,      1],
]
// epsil-format: on
```

A directive that changes nothing (a value other than `off` or `on`, or a
directive at the end of a line of code or inside an expression) is reported as
a warning on standard error.

A host formats a program with `formatEpsil()`; see
[Formatting](/epsil/implementation/#formatting).

## Fixing a Program

`epsil fix` rewrites each call written in its MathJSON spelling to its Epsil
spelling, then formats the program as `epsil format` does. It takes the same
options: without a file it writes to standard output, `--write` rewrites each
file, and `--check` lists the files that would change.

```shell
$ cat sample.epsil
let xs = List(3, 1, 4)
let ok = And(Element(1, xs), Not(IsEmpty(xs)))
Range(1, 5) |> Map(_, k => Mod(k, 3))
let n = Length(xs)
String(n)
$ npx epsil fix sample.epsil
let xs = [3, 1, 4]
let ok = 1 in xs and not isEmpty(xs)
1..5 |> map(_, k => k % 3)
let n = length(xs)
String(n)
```

The idiomatic formatter also writes logical operators as words, uses
shorthand for repeated names in dictionaries (`{color: color}` becomes
`{color}`), and drops `do` directly after an arrow.
Plain `epsil format` keeps the original spelling.

When migrating an older program, replace `\(name)` with `{name}` in strings
and change dictionary entries such as `{color -> "red"}` to `{color: "red"}`
before running `epsil fix`. Check strings that already contain
braces. An ordinary string such as `"x^{n}"` now evaluates `n`. For the
literal text, use `#"x^{n}"#`. Also check functions and cases that return
dictionaries, especially `() => {}`. Put parentheses around the dictionary
to keep the old meaning, as in `() => ({})`. The formatter cannot infer which
meaning you intended.

A call is rewritten only when the program keeps its meaning: after each
rewrite, the program is parsed again, with its library names resolved as when
it runs, and it must give the same MathJSON as before. Otherwise the call stays
as written. `String(n)` stays, because `"{n}"` is a different expression
with the same value; `Typed(x, "integer")` stays, because `x` would lose its
type; `Range(a, b)` becomes `a..b` only when `a` and `b` are integers with
`a ≤ b`, because with no step `Range(5, 1)` counts down and `5..1` is empty;
`Length(xs)` stays when the program defines `length`. Each operand keeps its
text, its comments and its LaTeX islands.

A conversion to a unit that the call writes out becomes a pipe:
`unitConvert(d, km)` becomes `d |> km`, and `unitConvert(v, "m/s")` becomes
`v |> m/s`. The call stays when the pipe would not read the same unit: when a
name of the unit is also a name of the library (`unitConvert(t, min)`,
`unitConvert(f, N)`) or a name that the program defines around the call, and
when the unit is computed or has a number in it (`"1/s"`). It also stays
where the pipe would need parentheses (`unitConvert(d, km) + 1 km`). For a
quantity the two forms give the same value. For a plain number the call stays
unevaluated, and the pipe is the error `unitless-pipe`: the call stays when
`epsil check` would report that error (`unitConvert(2, cm)`, a variable
declared `real`). A value whose type the program does not declare, such as an
untyped parameter, is taken to be a quantity.

A `quantity` call with a number becomes a quantity literal:
`quantity(0.25, "L/(mol*s)")` becomes `0.25 L/(mol*s)`, and
`quantity(12e-6, "1/K")` becomes `12e-6 K^-1`. The number keeps its spelling.
The literal is in parentheses where it would take what follows into its
unit: `quantity(2, m)^2` becomes `(2 m)^2`. The call stays when its magnitude
or its unit is computed (`quantity(k, min)`, `quantity(205 / 9, degC)`).

A program that imports every name of a module
(`from "./trajectory.epsil" import all`) defines the names that the module
exports: `epsil fix` reads the module, without running it, from the folder of
the file. The modules of a file also give their types to the names that the
program imports, by name or with `import all`: `unitConvert(d, cm)` stays when
a module exports `const d: real = 2`. A conversion to a unit that the module
exports as a name stays, and so does every conversion when the module exports
`unitConvert`, and every `quantity` call when it exports `quantity`;
`Range(a, b)` stays when it exports `Range`, and the loops of `--loops` and the
chains of `--pipes` stay when it exports a name of the library. When a module
cannot be read, or the program comes from standard input, all of these stay.
A program that imports a module, by name, with `import all` or as a namespace,
that declares or imports a `hold function` is left as written by these rules,
as a program that declares one.

The MathJSON spelling is valid Epsil: `epsil fix` changes the style of a
program, and `epsil check` does not report it. In VS Code, the light bulb on
such a call offers its rewrite.

`epsil fix` resolves the names of the program with the standard library, as
`epsil` runs it. A program written for a host that defines a lowercase name
of the library (its own `length`) should be fixed by the host, which passes
its engine to `fixEpsil()`.

With `--pipes`, `epsil fix` also writes a chain of three or more nested calls
as a pipeline, which reads in the order the steps happen:

```shell
$ echo 'sum(filter(takeWhile(map(fibonacci, 1..100), f => f <= 4000000), isEven))' | npx epsil fix --pipes
map(fibonacci, 1..100)
  |> takeWhile(_, f => f <= 4000000)
  |> filter(_, isEven)
  |> sum
```

The innermost call starts the pipeline, and each call around it is a stage
with `_` in the place of the inner call (or its bare name, when the inner call
is its only argument). A chain is rewritten only when each call has exactly
one call among its arguments, and not when the pipeline would need parentheses
around it, as inside a comparison. Two nested calls, such as
`sum(filter(xs, p))`, stay as they are.

The same `--pipes` option shortens selections when it can identify a list
or a range and a suitable predicate or ordering.

```shell
$ echo 'let xs = [3, -1, 4]
filter(xs, x => x > 0)' | npx epsil fix --pipes
let xs = [3, -1, 4]
xs[_ > 0]
```

A simple key such as `by(row => row.age)` becomes `by(_.age)`.
An assignment such as `xs = replaceAt(xs, [1, 2], 0)` becomes
`xs[[1, 2]] = 0`. The editor also offers these shortcuts individually.
A dictionary or an unknown source keeps the explicit `filter` call.
This matters because a dictionary accepts a string key in brackets and
does not accept a predicate there.

With `--loops`, `epsil fix` also writes a loop that builds a list or counts
as the expression it stands for. A declaration followed by its loop becomes one
declaration:

```shell
$ printf 'let words = ["fig", "apple"]\nlet long = []\nfor w in words { if length(w) > 3 { long = append(long, w) } }\n' | npx epsil fix --loops
let words = ["fig", "apple"]
let long = [w for w in words if length(w) > 3]
```

The rewrites are `let v = []` followed by a loop whose one statement is
`v = append(v, e)` or `v = [...v, e]` (with or without an `if`), which becomes
`let v = [e for x in xs if p]`, and `let v = 0` followed by
`for x in xs { if p { v += 1 } }`, which becomes
`let v = length([x for x in xs if p])` (not `count(xs, x => p)`, which stays
unevaluated when `p` cannot be decided for an element, where the loop skips
it).
A comprehension may be evaluated later than the loop would run, so a loop is
rewritten only when `e`, `p` and `xs` call nothing but functions of the library
that have no effect, and `v` is written nowhere else. A sum stays a loop: `sum` adds
with compensated rounding, and the loop does not. In VS Code, the light bulb on
such a loop offers the same rewrite.

A host fixes a program with `fixEpsil()`; see
[Fixing](/epsil/implementation/#fixing).

## Looking Up Documentation

`epsil doc` shows the definition of a library symbol — its kind, signature
or type, description, and keywords — or searches the library when the
argument is not an exact name. Search matches identifiers, descriptions,
curated keywords, and LaTeX commands:

```shell
$ npx epsil doc Sin
Sin (function) (number) -> number — Sine of an angle.
  keywords: sine

$ npx epsil doc greatest common divisor
GCD (function) (any*) -> number — Greatest Common Divisor
...
```

Use `--limit <n>` for more search matches (default 10) and `--json` for a
structured `{ query, matches }` envelope. The exit status is `1` when
nothing matches.

## MCP Server

`epsil mcp` starts a [Model Context Protocol](https://modelcontextprotocol.io)
server, giving AI agents structured access to the same operations as the CLI.
The default transport is standard input/output:

```shell
npx epsil mcp
```

Use the native Streamable HTTP transport for clients that connect to a URL:

```shell
npx epsil mcp --transport streamable-http
```

The HTTP endpoint defaults to `http://127.0.0.1:8000/mcp`. Configure it with
`--host <address>`, `--port <number>`, and `--path <path>`. The server binds
only to loopback by default. A non-loopback address requires
`--auth-token-env <name>`; every request must then carry the value of that
environment variable as a Bearer token. The value must be nonempty and have no
leading or trailing whitespace. This adds authentication, not TLS, so put a
public endpoint behind HTTPS. Repeat `--allow-origin <origin>` to allow a browser
client from a non-local origin.

| Tool        | Purpose                                                        |
| :---------- | :------------------------------------------------------------- |
| `evaluate`  | Run a complete program; returns the value as display text, Epsil source and MathJSON, plus diagnostics |
| `check`     | Parse and report diagnostics without evaluating                |
| `format`    | Write a program in the Epsil style (see [Formatting a Program](#formatting-a-program)); a `margin` argument changes the 80-column limit |
| `fix`       | Rewrite the calls written in their MathJSON spelling, then format (see [Fixing a Program](#fixing-a-program)) |
| `doc`       | Look up a library symbol, or search the library by keywords    |
| `parse`     | Convert Epsil source to MathJSON                              |
| `serialize` | Convert MathJSON to Epsil source                              |
| `compile`   | Compile a program to a target's source code without running it; a decline is reported, not replaced by an interpreter fallback |

The server also exposes the agent-facing language card
(`/epsil/for-agents/`) as the resource `epsil://docs/for-agents`. A host that
puts the card in a prompt of its own reads the file that the package exports as
`@cortex-js/compute-engine/for-agents.md`; the Compute Engine card is
`@cortex-js/compute-engine/compute-engine-for-agents.md`.

Each `evaluate` call runs in a fresh session: definitions do not persist
between calls, so every program must be self-contained. The
`--time-limit <ms>` option sets the default evaluation deadline for the
all tools (default 10000). An `evaluate` or `compile` call can shorten it with
its `timeLimit` argument, but cannot extend or disable the server deadline.

<ReadMore path="/epsil/mcp/">
See how to **connect ChatGPT, Claude Code, Claude Desktop, or another MCP
client**, and what to expect once it is connected.
</ReadMore>

## Interactive REPL

Run `epsil` with no file or `--eval` while standard input is a terminal:

```text
$ npx epsil
Epsil 0.92.1
Type .help for more information.

epsil> let x = 5
5
epsil> x^2
25
```

The REPL keeps one session, so top-level declarations and assignments persist
between inputs. `.clear` starts a fresh session and clears that state.

An input that more text at its end can complete continues at a secondary
prompt: an unclosed block, collection, call, string or block comment (also
after an opening bracket or a comma, as in `[1,`), an expression that ends
with an operator, and a statement that ends before its next part (`if x`,
`for x`):

```text
epsil> if x > 0 {
...   x + 1
... }
6
```

### REPL Commands

| Command | Description |
|:--|:--|
| `.help` | List the available REPL commands. |
| `.clear` | Reset to a fresh session. The modules that the session imported are read again at their next import. |
| `.load <file>` | Execute an Epsil source file in the current session. |
| `.ast` | Toggle [MathJSON](/epsil/implementation/) result output. |
| `.time` | Toggle elapsed-time output. |
| `.editor` | Enter Node's multiline editor mode. |
| `.break` | Abandon the current multiline input. |
| `.save <file>` | Save the entered REPL source to a file. |
| `.exit` | Exit the REPL. |

Command history is stored in `~/.epsil_history`. Set
`EPSIL_REPL_HISTORY` to use a different path.

## Results, Diagnostics, and Exit Status

The value of the last statement is written to standard output. Diagnostics are
written to standard error with their source location and an excerpt:

```text
error: Unexpected symbol "+"
 --> 1:3
  |
1 | 1 +
  |   ^
```

The process exits with:

- `0` after successful evaluation, including evaluations that emit warnings;
- `1` for source, runtime, cancellation, or file errors;
- `2` for invalid command-line usage.

Evaluation is symbolic and exact by default. Use `N(expr)` in the program when
a numeric approximation is required.

Host-state pragmas such as `#env` and `#navigator` remain disabled in the CLI.
The command does not provide an option to enable them.

## Evaluation Limits

Each input has a 10-second evaluation deadline by default. This prevents a
runaway synchronous calculation from leaving an interactive session
unresponsive:

```shell
npx epsil --time-limit 30000 long-running.epsil
```

Set `--time-limit 0` for no deadline. The iteration and
recursion limits continue to apply independently.

## Worker Threads

`--workers <n>` gives the engine a pool of `<n>` worker threads, and runs each
program asynchronously, one top-level statement after the other. Some
operations then do their numeric work on the workers: a `findFit` with a
`"global"` search scans its grid on them. A program gives the same values with
or without the pool; there is nothing to declare in the program.

```shell
npx epsil --workers 4 fit.epsil
```

`--workers auto` selects the size of the pool from the computer: the number of
processor cores minus one (one core stays for the main thread), at least 1 and
at most 8.

The workers start when the first such operation needs them, so a program with
none starts no worker. The deadline of `--time-limit` applies to the whole
program. The option also applies to the REPL and to `epsil mcp`, where the
engine of each `evaluate` call uses the same pool. `--workers` cannot be used
with `--compile` or `--from latex`, since neither runs the program
asynchronously. The default, `0`, runs each program on the main thread.

In the REPL with `--workers`, Ctrl-C stops the entry that runs (or the file of
a `.load` that runs). The REPL writes
`error: the entry was interrupted (Ctrl-C)` and shows the prompt again. The
session keeps its declarations, including those of the statements of the
stopped entry that ran before Ctrl-C. Entries that already wait their turn,
for example the next lines of a paste, run after it, one after the other:
press Ctrl-C again to stop each of them. If an entry does not stop after
Ctrl-C (for example, during long work that does not check for the
interruption), a second Ctrl-C on the same entry ends the process at once
(the shell reports the exit code 130). While an entry or a `.load`
runs, the REPL reads no input: the lines typed in that time, `.exit` included,
are read after it. When no entry runs, Ctrl-C does what
it does in the Node REPL: it clears the current line, and a second Ctrl-C on
an empty line exits. Without `--workers`, Ctrl-C does not stop an entry.
