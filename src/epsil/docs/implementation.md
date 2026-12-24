---
title: Inside Epsil
sidebar_label: Implementation
slug: /epsil/implementation/
description: "How Epsil is implemented: the parse/execute/serialize API, the MathJSON each language form lowers to, round-trip normalizations, and how Epsil differs from the loose math parser."
hide_title: true
date: Last Modified
---
# Inside Epsil

This page is about **how Epsil is implemented**. Nothing here is needed to
write Epsil — the rest of the documentation describes the language on its own
terms. Read this page if you are embedding Epsil in a host application,
building tooling over it, or curious about what a construct actually does
underneath.

Epsil is a surface syntax over [MathJSON](/math-json/), and its runtime is the
[Compute Engine](/compute-engine/). A program is parsed into a MathJSON
expression, and that expression is evaluated by the engine. There is no
separate Epsil interpreter, no Epsil-specific declaration logic, and no
Epsil-side type checker — each language form maps onto a primitive the engine
already has.

```mermaid
flowchart TD
  src["Epsil source"] --> parse["parseEpsil()"]
  latex["$…$ LaTeX islands"] -. "parseLatex" .-> parse
  pragmas["pragma values"] -. "computed at parse time" .-> parse
  parse --> diag1["diagnostics"]
  parse --> json["Program MathJSON<br/>(spellings as written: sin, pi)"]
  json --> resolve["resolveLibraryNames()"]
  resolve --> bound["MathJSON<br/>(library names: Sin, Pi)"]
  bound --> canonical["Compute Engine<br/>prepares the whole Program"]
  canonical --> ce["evaluates the Program statements"]
  ce --> value["value of the last statement"]
  ce --> diag2["runtime diagnostics"]
  bound -. "serializeEpsil()" .-> out["Epsil source, regenerated"]
```

`executeEpsil()` runs the whole chain. `parseEpsil()`, `resolveLibraryNames()`
and `serializeEpsil()` expose the individual stages to a host that boxes or
evaluates the tree itself.

## The JavaScript API

The public language entry point exposes the three stages directly:

```js
import {
  ComputeEngine,
  executeEpsil,
  parseEpsil,
  serializeEpsil,
} from "@cortex-js/compute-engine/epsil";
```

### Parsing

`parseEpsil(source, url?, options?)` returns a MathJSON `Program` and an
array of diagnostics, including for empty or single-statement source:

```js
const [expression, diagnostics] = parseEpsil("2x + 1");
```

Ignoring source-location metadata, the expression is:

```json
["Program", ["Add", ["Multiply", 2, "x"], 1]]
```

Empty source gives `["Program"]`. The parser recovers from most syntax errors
and returns a partial expression alongside its diagnostics. `executeEpsil` does
not run a program whose parse has an error: it returns the diagnostics and
`Nothing`, because the partial expression is the parser's guess at the
program. A warning does not stop the run. `checkEpsil` and the editor
functions read the partial expression. With a parse error, the static type
check covers the top-level statements that hold no error and read no name
that a statement with an error may bind; `executeEpsil` and `checkEpsil`
report its diagnostics with the parse errors. Every parsed node also carries source offsets so a
host can associate a diagnostic or expression with the original text.

The tree is exactly what was written: the lowercase spelling of a library
name (`sin`, `pi`) is still `sin` and `pi` at this point. A host that boxes
or evaluates the tree itself must first run `resolveLibraryNames(expression,
source, ce)`, which rewrites every free occurrence of a spelling to the
library name it stands for (`Sin`, `Pi`) while leaving names the program or
the engine binds alone — `executeEpsil` does this itself. See
[Naming](/epsil/naming/).

### Variables of a call

`binderSitesOf(ce, node, source)` tells which names of a call to a library
operator are the call's own variables, and which ones the call reads from
outside. It gives one site per bound variable: the name, and the operands
that see it (`"all"`, or the zero-based indices of the arguments; the head is
not counted):

```js
import {
  ComputeEngine,
  binderSitesOf,
  parseEpsil,
} from "@cortex-js/compute-engine/epsil";
import { operand } from "@cortex-js/compute-engine/math-json";

const ce = new ComputeEngine();
const source = "sum(k^2, k, 1, n)";
const [program] = parseEpsil(source);
const call = operand(program, 1);
binderSitesOf(ce, call, source);
// ➔ [{ name: "k", operands: [0, 1, 2, 3] }]
```

Here `k` is bound and `n` is read. The result is `[]` for a library operator
that binds nothing in the call (`max(pi, pi)`), and `undefined` for a call of
a name that is not a library operator. The function does not see the
bindings of the program: call it only for a call whose callee the program
does not define. A `limit`, `nLimit`, `nd` or `nIntegrate` that does not
write its variable binds the variable that the engine chooses, in its first
operand only: `limit(sin(h)/h, 0)` gives `[{ name: "h", operands: [0] }]`.
The engine can read values already installed by an earlier program or the
host, so its choice can depend on that state. When `L` already holds
`[1, 2]`, the variable of `limit(total(L)*t, 0)` is `t`, because `L` is a
list. The engine does not choose a `const` name. A host that knows the names the program binds at the
call gives them as a fifth argument,
`binderSitesOf(ce, call, source, undefined, (name) => …)`: when such a name
comes first and other names follow, the result is `[]`. Without it, the
result for this call is `[{ name: "L", operands: [0] }]`. A host that also
knows how the program declares such a name gives a sixth argument, a
function that returns a `ProgramDeclaration` for the name, or `undefined`:
`{ constant, annotated, value, boxedEarly }`, for a `let` or `const` at the
top level of the program that no other statement writes. `constant` is
`true` for a `const`, `annotated` is `true` when the statement has a type
annotation, `value` is the raw initializer, and `boxedEarly` is `true` when
the call is boxed before value declarations have executed. Every occurrence
in a `Program` has this timing, including direct top-level statements and
function bodies: the whole program is prepared before its first statement
runs. Constness is already known, so the helper excludes a `const` name
without evaluating its initializer. A mutable variable's execution value is
unavailable during that preparation, even when its declaration appears
earlier in the text; an annotation does not supply that value. The helper
leaves a value-dependent choice undecided rather than predicting execution.
For a host that really boxes a call after the relevant declarations have
executed, `boxedEarly: false` allows the later-value evidence instead.

### Sites of the names of a program

`epsilProgramSites(ce, source)` gives each name that a program spells, with
its range in the source, its role and the binding it resolves to. A host
that runs a program in a scope of its own (a notebook cell over the scope
of its section) reads from it which names come from outside the program,
without a copy of the scoping rules. The program is parsed and not run. A
name that the program does not bind is looked up in the current scope of
`ce`: call the function in the scope in which the program runs.

```ts
import { ComputeEngine, epsilProgramSites } from "@cortex-js/compute-engine/epsil";

const ce = new ComputeEngine();
ce.declare("k", "integer");
ce.assign("k", 5);
ce.declare("total", "integer");
ce.assign("total", 0);
ce.pushScope();
const source = "let k = k + 1\ntotal += k\nfor k in 1..3 { total += k }";
const { bindings, sites, externalWrites } = epsilProgramSites(ce, source);
for (const s of sites)
  console.log(source.slice(s.start, s.end), s.start, s.role, bindings[s.binding].kind);
// ➔ k 4 definition program
// ➔ k 8 read external
// ➔ total 14 read-write external
// ➔ k 23 read program
// ➔ k 29 definition local
// ➔ total 41 read-write external
// ➔ k 50 read local
externalWrites;
// ➔ ["total"]
ce.popScope();
```

The result has four fields:

- `bindings`: what the sites resolve to. The `kind` of a binding is
  `program` (a declaration at the top level of the program, or a name that
  an `import` binds; the names of `import all` are known only when
  `ce.importResolver` lists them, and have no `definition` site), `local` (a
  parameter, a loop or comprehension variable, a `match` binder, a `let` of
  a block, a variable that a library call binds), `external` (a binding of
  the engine that the program does not make), `library` (a definition of
  the standard library; `name` is the library name, `Sum` for a site that
  spells `sum`) or `unresolved`. A `program` or `local` binding has a
  `form` (`variable`, `function`, `parameter`, `loop`, `pattern`, `type`,
  `import`).
  An `external` binding has a `scopeDepth`: 0 for the scope the function
  is called in, 1 for the scope around it. The indexes are those of one
  result only.
- `sites`: the names, in source order. A site has `start` and `end` (UTF-16
  code units, the end excluded, the backticks of a verbatim name included),
  the index `binding`, the index `statement` of its top-level statement, a
  `role` and `deferred`. The role is `definition` (a variable that a
  library call binds has none: each of its sites is a read), `read` (the
  head of a call is a read), `write`, `read-write` (the target of `+=`, the
  collection of `a[1] = 2` or the record of `r.x = 2`) or `reference` (a
  name that reads no value: the label of a named argument, a type name in
  an annotation). `deferred` is `true` in the body of a function literal
  and in the default value of a parameter. Such a site runs when the
  function is called, which can be in the statement itself (a function
  given to `map`).
- `statements`: for each top-level statement, its range and the indexes of
  the `program` bindings that it `reads`, `defines` and `writes`, each one
  once. The sites of a function body count.
- `externalWrites`: the names of the `external` bindings that the program
  writes, in a function body included.

The resolution follows the rules of the interpreter. A `let` or a `const`
binds its name in its whole block, or in the whole program at the top
level: in `function g() { k }` followed by `let k = 7`, the `k` of the body
is the `k` of the program. The initializer of the statement is the
exception: `let k = k + 1` reads the outer `k`. An initializer that is a
function literal names the binding itself, so that
`let f = (n) => if n == 0 { 1 } else { n * f(n - 1) }` is recursive. An
assignment declares nothing: its target is a write of the binding that is
visible, which is an `external` binding when the program has none. The
collection of a `for` clause is read outside its loop: in
`for n in 1..n`, the second `n` is the binding around the loop.

An annotation may name a type or a protocol that `ce` declares. A host that
runs the program on another engine passes the names that engine declares
in the options `typeNames` and `protocolNames`, which are added to those
of `ce`, as for `epsilCompletions()`. A statement whose annotation names an
unknown type is a parse error and has no sites:
`epsilProgramSites(ce, "let c: Figure = circle(k)", { typeNames: ["Figure"] })`
gives the sites of `c`, `circle` and `k`, and without the option it gives
none.

In `match 5 { _k => k }`, the definition site spans `_k` and the arm reads
the local binding `k`. The same rule applies to rest captures such as
`..._t` and wildcard call heads such as `_f(x)`. The rest definition
spans the name token after the ellipsis.

A host uses the result in three ways. The `external` sites with the role
`read` or `read-write` are what the program depends on. To run the program
with no write to the scope around it, the host declares a local copy of
each name of `externalWrites` first. To rename an `external` binding, the
host replaces the text of each site of that binding, and of no other site:
a site of a `program` or `local` binding of the same name keeps its text.

The sites are those of the source, not the inputs of the compiled or
simplified program: `v / v` has two sites. When the source has a parse
error, the sites are those of the tree that the parser recovered.

### Execution

`executeEpsil(ce, source, options?)` parses, resolves and boxes one `Program`,
then evaluates it in the current scope of `ce`. Boxing prepares every
statement before the first runs. The canonical order is types and protocols,
then function definitions with their paired signatures, then the other
statements in source order:

```js
const ce = new ComputeEngine();

const first = executeEpsil(ce, "let x = 5");
const second = executeEpsil(ce, "x = x + 1\nx");
// second.value.re === 6
```

Reusing the engine preserves declarations between calls, which is the
notebook/REPL execution model. A fresh `ComputeEngine` starts a fresh session.
The returned object contains the last statement's boxed value and all
diagnostics. Runtime failures are represented as error values rather than
escaping to the host as ordinary exceptions.

`$…$` LaTeX islands are read with the LaTeX syntax of the engine, as
`ce.parse(latex, { form: "raw" })` reads them. A host with a LaTeX parser of
its own gives it with the `parseLatex` option:

```js
const result = executeEpsil(ce, "2 * $\\frac{1}{2}$");
const parseLatex = (latex) => ce.parse(latex, { form: "raw" }).json;
const same = executeEpsil(ce, "2 * $\\frac{1}{2}$", { parseLatex });
```

Host-state pragmas remain disabled unless
`allowHostPragmas: true` is explicitly supplied. Pragma values are computed by
the parser and inserted into the produced MathJSON before execution begins.

The `resolveImport` option resolves the `import` statements of the program:
given `{ specifier?, name }`, it returns the scope that holds the definition
(`{ scope, name? }`), or `undefined`. It is set as `ce.importResolver` for the
run, and the previous resolver is put back when the run ends, also when it
throws. `executeEpsilAsync()`, `checkEpsil()` and the editor functions
(`epsilCompletions()`, `epsilHover()`, `epsilDefinition()`,
`epsilSignatureHelp()`) take the same option; the editor functions read the
type of an imported name from the definition that it resolves to.

A host can give an evaluation an explicit time budget by wrapping it in the
engine's `withTimeLimit()` span:

```ts
const result = ce.withTimeLimit(
  { ms: 500, label: "epsil-cell" },
  () => executeEpsil(ce, source, { parseLatex })
);
```

When the budget expires the program stops: `result.value` is the
`Error("Timeout exceeded", "timeout")` of the statement that hit the deadline,
`result.valueRange` points at that statement, and no later statement runs.
See [Evaluation](/epsil/evaluation/#interruptibility) for the rest of the
cancellation model. The option `timeLimitMs` does the same without the span:
`executeEpsil(ce, source, { timeLimitMs: 500 })`. It bounds the whole run,
beside `statementTimeLimitMs`, which bounds each statement. The option
`allocationLimit` bounds the number of elements that the collections made
during the run may have in total; over it, the run ends the same way, with
`Error(message, "allocation-limit")`. The option `elementLimit` bounds the
number of elements of the value of each top-level name that a statement
writes (or of the value of a statement that writes no name), counted over
nested lists and tuples; over it, the statement gets
`Error(message, "element-limit")` and no later statement runs.

The limits of a run bound the run only. A function that the program defines
and that the host calls after the run (an answer check applied to the answer
of a reader) runs with no limit. Call it in a span:
`ce.withAllocationLimit({ elements, label }, fn)` bounds the elements of the
collections that `fn` makes, and throws a `CancellationError` with the cause
`"allocation-limit"` over the limit; `ce.withTimeLimit` and
`ce.withStepBudget` bound its time and its steps.

```ts
const check = executeEpsil(ce, source, { allocationLimit: 1_000_000 }).value;
ce.withAllocationLimit({ elements: 1_000_000, label: 'check' }, () =>
  ce.function('Apply', [check, answer]).evaluate()
);
```

A host that runs a program it did not write (an answer check, a tool of an
assistant) can keep the writes of the run in a scope of its own with the
option `containWrites`. The program reads the names of the scopes around it,
and a write to them is refused:

```ts
ce.pushScope();
const result = executeEpsil(ce, source, { containWrites: true });
ce.popScope();
```

With `let x = 1` in the global scope, `x = 3`, `x += 1` and
`Evaluate(Parse("x := 3"))` each give the error value
`["Error", ["ErrorCode", "write-outside-run", "x"]]` and change nothing, also
when the write is in a function of an outer scope that the program calls. With
`let L = [1, 2, 3]`, `L[1] = 9` is refused the same way. A closure made before
the run that changes a local it keeps (a counter) is refused when the run calls
it. A
conformance that adds to a type or a protocol declared outside the run is refused too (a `type` or `protocol` statement is allowed: it belongs to the scope of the run), and so is a store into a cell of an array or a
field of an object that existed before the run (the payload is `array` or
`object`). The program can declare its own names (`let x = 3` shadows the outer
`x`) and change the arrays and objects that it makes. The option requires the
`interpret` mode: with `compile` or `compile-only` it throws an `Error`.

### What a run reports

Beside `value` and `diagnostics`, the result describes the run statement by
statement:

- `values`: each top-level name that the program declares (`let`, `const`)
  or assigns, with its value after the run (`expression`), the type of its
  binding (`type`), `constant`, and the annotation as written
  (`declaredType`). A name that the program only reads from the scope
  around it is not listed, and neither is a function.
- `functions`: each function of a `function` statement, with one canonical
  `DefineFunction` MathJSON expression for each clause. A host boxes and
  evaluates the clauses on another engine to declare the function there.
- `statements`: one report for each statement that ran, in source order:
  its range, its route (`declaration` for a `function`, `type`, `protocol`,
  conformance, `import` or `export` statement, `interpreted` otherwise), the
  top-level names it declares or assigns, and its time in milliseconds.

```js
const ce = new ComputeEngine();
const result = executeEpsil(
  ce,
  "const t = 1/3\nfunction f(x) { x + t }\nlet y = f(1)\ny"
);
result.values.map((v) => [v.name, v.type.toString(), v.expression.toString()]);
// ➔ [["t", "rational<0.33..0.34>", "1/3"], ["y", "number", "4/3"]]
result.functions[0].clauses;
// ➔ [["DefineFunction", "f", ["Function", ["Block", ["Add", "x", "t"]], "x"]]]
result.statements.map((s) => [s.route, s.names]);
// ➔ [["interpreted", ["t"]], ["declaration", ["f"]], ["interpreted", ["y"]], ["interpreted", []]]
```

The names stay bound in the scope the program ran in, so
`ce.box("y").evaluate()` gives `4/3` after the run.

A statement whose value holds an error, and which reads a name that an
earlier statement that failed set, also through a function of the program,
gives one diagnostic, `depends-on-failed`, in place of a `runtime-error` that
repeats the first failure. It underlines the place that the `runtime-error`
would have underlined, and its note points at the failed statement. A
statement whose value also holds an error of its own keeps the
`runtime-error` of that error. The last statement keeps its error as the
value of the program.

### The compile modes

With `mode: 'compile'`, each statement that is not a declaration is
compiled to JavaScript on its own and run. Its inputs are the names it
reads, and the names that the functions it calls read; its outputs are the
names it writes. A value goes from one compiled statement to the next as a
JavaScript value; each top-level name is bound in the scope of the program
when the run ends. Every number is a float: a statement that runs with the
engine gives the numeric value of its result.

A statement that does not compile runs with the engine, and the next
statement is compiled again. Its report has the route `interpreted` and
`declined`, with a code, a message and the input that caused it, when one
did: the code of the compiler (`outside-profile`, ...), `symbolic-input` (a
name with no value), `unknown-input-type` (a name whose type is not one
shape), `stale-read` (a function that the statement calls reads a name that
the statement assigns), `unsupported-type` (a string, a record, a function
value, a complex number) or `result-mismatch` (the compiled value is not of
the type of the name). The report of a compiled statement has the route
`compiled`, and its `time` is split into `compile`, `run` and `convert`.

```js
const ce = new ComputeEngine();
const result = executeEpsil(
  ce,
  'const t = 1/3\nlet s = 0\nfor i in 1..10 { s += i * t }\nlet name = "total"\ns',
  { mode: "compile" }
);
result.statements.map((s) => [s.route, s.declined?.code]);
// ➔ [["compiled"], ["compiled"], ["compiled"], ["interpreted", "unsupported-type"], ["compiled"]]
result.values.map((v) => [v.name, v.type.toString(), v.js]);
// ➔ [["t", "real", 0.3333333333333333], ["s", "number", 18.333333333333332], ["name", "string", undefined]]
```

`iterationBudget` limits the loop passes of each compiled statement: over
it, the value of the program is
`Error("Compiled code ran more than 100 ...", "iteration-limit-exceeded")`
and the run stops. With `parallel: true`, `executeEpsilAsync()` runs the
`parallel for` loops of a compiled statement on `ce.workers`, and the report
of the statement lists them in `loops`. A run with `debug` hooks uses the
interpret mode.

`mode: 'compile-only'` makes a statement that does not compile an error,
`compile-declined`, for tests that check that a program compiles whole.

### Compiling an isolated script (experimental)

Use `compileHostProgram(source, options?)` to prepare a whole numerical
script once and run it repeatedly with different finite real inputs.
It needs dynamic JavaScript code generation. Each run starts with fresh
locals. A completed result is a JavaScript number or boolean. Arithmetic
uses binary64, including its rounding, infinities and NaN.

```js
import { compileHostProgram } from "@cortex-js/compute-engine/epsil";

const unit = compileHostProgram("let a = 2 * gain\na + 1", {
  inputs: { gain: "real" },
  limits: { iterations: 10000, recursion: 32, elements: 10000, timeMs: 500 },
});
if (unit.kind === "compiled") {
  const inputs = { gain: { type: "real", value: 2 } };
  const link = unit.program.link({ inputs });
  if (link.kind === "linked") {
    console.log(link.run()); // { kind: "completed", value: 5 }
    inputs.gain.value = 5;
    console.log(link.run()); // { kind: "completed", value: 11 }
  }
}
```

- **Prepare.** The compiler accepts a restricted set of arithmetic,
  comparisons, conditionals, private writes, named functions and loops.
  End with a scalar expression. Prints, diagnostics, random draws, writable
  inputs and unproven results preclude compilation, even in unused branches.
  An `invalid` or `declined` result has a message and source range. For a
  compiled script, `program.sites` describes source locations and
  `program.valueRange` spans the result expression. Ranges are half-open
  UTF-16 offsets.
- **Link.** Call `program.link()` for a script without inputs. Update an
  input's `value` in place. Replacing an input location requires a new
  link. A `link-failure` from linking or running means execution did not start.
- **Run.** A run can also return `exhausted`, `cancelled` or `exception`,
  each with a source site. Treat these as terminal. The compiler never
  retries or invokes the interpreter.

Limits are optional. Use nonnegative safe integers. Each top-level
statement shares its `iterations` allowance with its callees. `elements`
caps each range, `recursion` caps active calls and `timeMs` covers one
invocation. For cooperative cancellation, set `limits.cancellation` to
`true` and pass a `signal` at link time. The script polls only its
read-only boolean `aborted` property. A synchronous getter can check a
monotonic deadline established before compilation. Use a worker and an
external deadline to bound preparation or interrupt busy code.

### Asynchronous execution

`executeEpsilAsync(ce, source, options?)` runs a program as `executeEpsil`
does and returns a promise of the same result. Each top-level statement is
evaluated with `evaluateAsync()`, so an operator that has an asynchronous
route takes it: a `findFit` whose global search runs on the engine's worker
pool (`ce.workers`), or an operator that a host declared with only an
`evaluateAsync` handler. This includes the value of a `let` or of an
assignment: `let fit = findFit(…)` runs the asynchronous `findFit`.

```ts
const controller = new AbortController();
const result = await executeEpsilAsync(ce, source, {
  parseLatex,
  signal: controller.signal,
});
```

An abort of `signal` stops the program: the promise rejects with a
`CancellationError` whose `cause` is the signal's reason, and no later
statement runs. A `withTimeLimit()` span around the call is one deadline for
the whole program, as with `executeEpsil`, although the span closes when the
call returns its promise:

```ts
let pending;
ce.withTimeLimit({ ms: 2000, label: "epsil-cell" }, () => {
  pending = executeEpsilAsync(ce, source);
});
const result = await pending;
```

The program runs in the current scope of `ce`, as with `executeEpsil`. While
the run waits (for the evaluation of a statement, or for a debugger during a
pause), other work can run on the same engine: an evaluation, a declaration,
another program. That work is not part of the run: a declaration that it
makes is not a statement of the program, an error that it gives is not in
the diagnostics of the run, its statements do not call the run's debug
hooks, and the seals of `containWrites` do not apply to it. It shares two
things with the run: the scope, so it sees a name as soon as the program
defines it, and the `allocationLimit` of the run, which also counts the
collections that work makes when it has no allocation limit of its own.

### Debugging

The `debug` option of `executeEpsilAsync()` gives a debugger two hooks:
`beforeStatement(at)` and `afterStatement(at, value)`. They are called for
each statement of the source that the run evaluates on the asynchronous
route: a top-level statement, and a statement of a function body, of a loop
body (`for`, `while` and `parallel for`), of a branch of `if` or of a `do`
block. The interpreter runs the passes of a `parallel for` in order, on the
calling thread, debugger or not. When a hook returns a promise,
the run waits until the promise settles. This is how a debugger pauses, in a
browser as well as in Node, with no worker and no shared memory. Work that a
hook starts before its first `await` is part of the run; after that `await`,
the hook runs outside the run, and `at.inScope(fn)` puts the run back in place
for `fn`.

`at.range` is the `[start, end]` offsets of the statement in the source in
which it was written, `at.sourceContent` is the text of that source (so
`at.sourceContent.slice(...at.range)` is the statement), `at.sourceUrl` is the
`url` option of the run that parsed it,
`at.callDepth` is the number of function calls in progress (0 at the top
level: compare call depths to step over or out of a call), `at.depth` is the
number of its evaluation contexts (a loop body, a block or an `if` branch
adds one, so it is not the measure for stepping), and `at.inScope(fn)` runs `fn`
in the context of the statement: there, `ce.context.lexicalScope` holds its
variables, and an expression that `fn` evaluates reads their values.

```ts
const source = `function f(n) {
  let a = n * 2
  a + 1
}
f(20)`;

const result = await executeEpsilAsync(ce, source, {
  debug: {
    beforeStatement: async (at) => {
      const text = source.slice(at.range[0], at.range[1]);
      if (text !== "a + 1") return;
      // Read the variables of the paused statement
      const a = at.inScope(() => ce.box("a").evaluate().toString());
      console.log(`paused at "${text}", call depth ${at.callDepth}, a = ${a}`);
      // The run waits until this promise settles
      await new Promise((resume) => setTimeout(resume, 100));
    },
  },
});
// ➔ paused at "a + 1", call depth 1, a = 40
result.value.toString();
// ➔ "41"
```

A statement of a function that an earlier run defined calls the hooks too: a
function of an earlier notebook cell, of a prelude, or a function value that
the host kept and a later run applies. Its `range` is in the source of the
earlier run, which `at.sourceContent` and `at.sourceUrl` name. A notebook
compares `at.sourceContent` with the text of each cell to show the statement
in its cell, and skips a statement of a source that it does not show. Give
each run a `url` to tell apart two cells with the same text:

```ts
executeEpsil(ce, "function f(t) { let k = t * 2; k + 1 }", { url: "cell-1" });
await executeEpsilAsync(ce, "f(5)", {
  url: "cell-2",
  debug: {
    beforeStatement: (at) =>
      console.log(at.sourceUrl, at.sourceContent?.slice(...at.range)),
  },
});
// ➔ cell-2 f(5)
// ➔ cell-1 let k = t * 2
// ➔ cell-1 k + 1
```

To apply a function value that the host kept, such as a timer callback that
a cell returned, use `applyEpsilAsync(ce, fn, args, options?)`. It takes the
`debug` and `signal` options of `executeEpsilAsync()`, and it calls the hooks
for the statements of the function only, with no statement for the call:

```ts
executeEpsil(ce, "let a = 0\nlet cb = t => {\n  a = a + t\n  a\n}", {
  url: "cell",
});
const callback = ce.box("cb").evaluate();
const result = await applyEpsilAsync(ce, callback, [ce.number(5)], {
  debug: {
    beforeStatement: (at) =>
      console.log(at.sourceUrl, at.sourceContent?.slice(...at.range)),
  },
});
// ➔ cell a = a + t
// ➔ cell a
console.log(result.value.json);
// ➔ 5
```

Its result has the form of the result of `executeEpsilAsync()`: a runtime
problem is an `["Error", …]` value, and a finite lazy collection is listed.
The `diagnostics` are empty, because the statements of the function are in
the source of an earlier run.

When a hook throws, or its promise rejects, the run stops and the promise of
`executeEpsilAsync()` rejects with that error: this is how a debugger ends a
run. An abort of `signal` while a hook's promise is pending takes effect only
when the promise settles.

A Pause button sets a flag that `beforeStatement` reads. The click, or the
message to a worker, is handled only when the run yields to the event loop,
and the run yields only inside a loop (every 16 ms of loop work): awaiting a
hook that returns at once does not yield. For a run of plain statements or of
recursive calls to see the flag, the hook yields itself: when 16 ms have
passed since its last yield, it awaits
`new Promise((resume) => setTimeout(resume, 0))` before it reads the flag.

A time limit counts running time only: the time while a promise that a hook
returned is pending does not count against a `withTimeLimit()` span around
the call or against `statementTimeLimitMs`. The synchronous part of a hook is
running time, as is a hook that returns no promise, and a watch that runs in
`at.inScope()` during a pause. A watch also keeps the time limit of a span
around the call of `at.inScope()`. Pauses that overlap count once. So a program
that a debugger follows keeps the time limit of a normal run: a pause of any
length does not end the run, and an endless loop still ends with a timeout.
The paused time belongs to the run, so a pause does not extend the time limit
of other work, on the same engine or on another.

A statement that the engine evaluates on the synchronous route calls no hook.
This is the case of a statement of a function that a lazy collection applies
when it produces an element: a function given to `map`, `filter`,
`takeWhile` or `count`, for example (the predicate of `any` and `all` is
awaited, and calls the hooks), and of a function called in the domain of a
`for` (`for x in g(3)`), and of a statement in an operand of
`withRandomSeed`, which evaluates its operands on the synchronous route as
long as the engine has no operator with only an asynchronous handler (with
one, an `if` in it is evaluated on the asynchronous route, and its branch
calls the hooks). A breakpoint in such a body or function does not stop the run. It is also the
case of a statement that runs after the run ends, when the host reads the
elements of a lazy collection that the program returned.

`epsilDebugStatements(ce, source)` lists the statements of a source with
`canPause`: `false` for a statement at which no debug run can call
`beforeStatement`, so that a debugger can grey out its breakpoint. It reads
the source without running it. `canPause` is `false` for a statement of a
function literal written as the function of `map` or the predicate of
`filter`, `takeWhile` or `count`, except a statement of a function or a
`hold` written there, which a later statement can call. This holds for the
library operators only: a `function Map(f, xs)` of the source hides the
library `Map`, and the statements of its callback can pause. Every other
statement is listed with `canPause: true`, also some that never pause: a
named function that only `map` applies (`map(sq, 1..3)`), a function called
only in the domain of a `for`, a `do` block in a comprehension, a statement
of `withRandomSeed`. The body of a shorthand function (`any(L, _1 > 1)`) is
listed as a statement that can pause.

```ts
const source = `let ys = map(k => { let t = k + 1; t * 2 }, 1..3)
withRandomSeed(7, do { let d = random(1..6); d * 10 })
sum(ys)`;
for (const s of epsilDebugStatements(ce, source))
  console.log(s.canPause, source.slice(...s.range));
// ➔ true let ys = map(k => { let t = k + 1; t * 2 }, 1..3)
// ➔ false let t = k + 1
// ➔ false t * 2
// ➔ true withRandomSeed(7, do { let d = random(1..6); d * 10 })
// ➔ true let d = random(1..6)
// ➔ true d * 10
// ➔ true sum(ys)
```

The list describes the hooks of `executeEpsilAsync()`. The statement hook of
the VS Code debugger, which runs the program with `executeEpsil()` on a
worker, is called on both routes, so there every statement can pause.

The hooks are installed on the engine for the duration of the run, and a loop
body is then evaluated on the asynchronous route, which is slower: 200,000
passes of `for i in 1..200000 { s += i * i }` took 1.4 to 1.5 times as long
as with `executeEpsil`, with a hook that does little work. Give a run that a
debugger follows an engine of its own.

### Completion

`epsilCompletions(ce, source, offset)` gives the completion items at an
offset of a source, for an editor. It replaces the word being typed with a
placeholder name, parses the result, and reads the context from the node
around the placeholder. The items are:

- the likely values of the expected type: `0` for a numeric type that holds
  0, `true` and `false`, `""`, `[]`, a tuple, a record or the variants of a
  sum type (`green()`) built from their fields;
- the names of the source visible at the offset, with their declared type
  or signature: a `let` is visible after its statement, a parameter in the
  body of its function;
- the names that the engine defines above the standard library (a prelude
  that the host ran with `executeEpsil()`, a name the host declared), with
  their signature or type and the first line of their `///` comment or
  description, unless a name of the source shadows them; a host name
  declared with a signature (`ce.declare("draw", "(real) -> nothing")`) is a
  function;
- the standard-library names, by their Epsil spelling, with their signature
  and the first line of their description, unless the source or the engine
  defines the spelling (a prelude's `segment` replaces the library's
  `segment`);
- the keywords valid at the position.

The type expected at the offset comes from the value of a typed `let`, the
parameter of a called function (of the source or of the library), the
element type of a list, or the type of an assigned variable. The condition
of `if`, of `a if c else b` and of `while` expects `boolean`, the collection
of `for x in` (also in a comprehension) expects `collection`, and an operand
of `+` whose other operands are numbers or tensors of numbers expects
`number | quantity`, a list of them included: `+` also adds two tuples, so
with another operand there is no expected type. The other arithmetic
operators (`-`, `*`, `/`, `^`, a unary minus) expect the parameter type of
their signature or a quantity (`number | quantity` at `A * ▮`, which admits
the matrix `A` too), and a comparison expects none. After `:` in a
declaration or a parameter, after `->` of a function header, after
`type name =` and after `is` of a type test, the items are the type names
instead.

```ts
const source = "let b = true\nlet n = 5\nif  {}";
const result = epsilCompletions(ce, source, source.length - 3);
result.expectedType; // ➔ "boolean"
result.items.filter((i) => i.kind === "variable").map((i) => [i.label, i.fit]);
// ➔ [["b", "match"], ["n", "never"]]
```

Every item is valid where it is offered. Where the grammar takes a new name
(`let ▮`, `for ▮`) or no word (`let a ▮`, `let a: integer ▮`), there are no
items; a parameter of a function header (`function f(▮`) offers `true` and
`false`, the literals of a multi-clause function, and the place after
the parameters offers the specifier words (`random`, `pure`,
`commutative`, ...). Where it takes one keyword, that keyword is the only item:
`in` after `for i`, `else` after the block of an `if`, `if` after `else`.
After a complete expression on its line (`f(1) ▮`) the items are `if`, `in`
and `is`, and `else` after a postfix `if`. After `type T is` and
`protocol P extends` the items are the protocols. A case pattern of a
`match` offers the names and `true` and `false`, but no other keyword.

```ts
const source = "let count: integer = 10\nlet a: integer = co";
const result = epsilCompletions(ce, source, source.length);
result.range;        // ➔ [41, 43]: the word "co"
result.replaceEnd;   // ➔ 43: the end of the word under the offset
result.expectedType; // ➔ "integer"
result.items[0];     // ➔ { label: "count", kind: "variable", rank: 2, detail: "integer", fit: "match" }
result.items[1].label; // ➔ "countIf": a library function returning an integer
```

The items match the word typed, ignoring case. The labels that start with
the word come first. For a name and a word of two characters or more, the
labels whose humps the word matches follow (each character continues a hump
or starts a later one: `idM` gives `identityMatrix`, `invH` gives
`inverseHaversine`, `mc` gives `max_count`). A label that holds the
characters of the word in order, but with a run that starts inside a hump,
does not match: `fte` does not give `filter`, and `ivs` does not give
`inverse`. A fix-it, a keyword and a likely value match by prefix only.

```ts
const source = "let b = isM";
const result = epsilCompletions(ce, source, source.length);
result.items.map((i) => i.label);
// ➔ ["isMissing", "isMatch", "isSquareMatrix"]
result.items[0].matchRanges; // ➔ undefined: a prefix match
result.items[2].matchRanges; // ➔ [[0, 2], [8, 9]]: "is" and "M"
```

`isMissing` and `isMatch` start with `isM`, `isSquareMatrix` matches its
humps; `isCompatibleUnit` does not match, as its `m` starts no hump. A hump
item has `matchRanges`, the characters of its label that the word matched
(offsets into the label, end excluded, adjacent characters in one range),
so that an editor can show them in bold; a prefix item has none, as its
first `range[1] - range[0]` characters matched. Of the ways a word matches
the humps, the one with the fewest ranges is chosen (`imat` on
`identityMatrixAt` gives `i` and `Mat`).

For a word of three characters or more, completion also searches the standard
library and names defined on the engine by a host or prelude. A prelude
function named `circle` whose `///` comment mentions the radius appears for
`radiu`. Names in the edited source are searched by name alone.

The first matches by search term have a keyword of their definition that
starts with the word (`antid` gives `integrate`, `average` gives `mean`).
Next come those with a word of the first paragraph of their description that
does (`adjoint` gives `adjugateMatrix` and `conjugateTranspose`, `rref`
gives `rowReduce`). A word in more than 20 descriptions across the library and
engine (`return`, `matrix`) is not searched, and a typed word that starts
such a word (`ret`, `the`) searches the keywords only. Such an item has
`matchedTerm`, the keyword or the word of the description that the typed
word starts, and no `matchRanges`; an editor that filters the items by
their label itself filters this item by `matchedTerm` instead.

```ts
const source = "let m = adjoint";
epsilCompletions(ce, source, source.length).items.map((i) => [
  i.label,
  i.matchedTerm,
]);
// ➔ [["adjugateMatrix", "adjoint"], ["conjugateTranspose", "adjoint"]]
```

Within each group, the items come sorted by `rank`:
1 for the likely values, 2 and 3 for the names of the source and of the
library whose type matches the expected type, 4 and 5 for the other names,
6 for the keywords. In one rank, the standard-library names that the Epsil
code of Tycho's notebooks writes most come first (`print`, `map`, `length`,
`pi`, `cos`), then the others, by label; the counts are in
`src/epsil/library-name-counts.ts`, made by
`scripts/build-library-name-counts.ts`. A condition of `if` or `while`, or the collection of a
`for … in`, that ends its line before its block is typed (`if ▮`,
`} else if ▮`, `for i in ▮`) is parsed with an empty block after it, and has
its expected type. Another statement that does not parse yet
(`let y = 1 if ▮`) has no expected type: its items are the names and the
keywords.

When there is an expected type, each name item and each value item (a
likely value, `true`, `false`) has a `fit`: `"match"` when its value is
always of the type (ranks 2 and 3), `"never"` when it can never be,
`"maybe"` otherwise: a broader type (`transpose` returns a `value`), a union
with an arm that fits, a generic result, or a name whose type is not known.
Where a number is expected, the non-finite values (NaN, the infinities) do
not count against `"match"`: a `number` matches `complex`. A value is judged
by the type of its literal (`true` is a `boolean`); the other keywords
(`if`, `let`) have no `fit`. In ranks 4 and 5 the `"maybe"` items come
first, and a host may hide the `"never"` items. A function name is judged
by the result of a call; where
a function is expected (a callback, the right side of `|>`, a union with a
function arm such as `function | nothing`) it is judged by its signature: it
must take the arguments and return a value of the result type. A function
whose result may be a function may fit too, since the result of a call is
passed (`xs |> f(y)`). At the right side of `|>` a function that takes more
arguments may fit (`xs |> take(2)` is `take(xs, 2)`), and so may a callback
of `map`, which takes one argument per source (`map(f, xs, ys)`). In a
call at the right side of `|>` with no `_`, an argument expects the type of
the parameter it binds once the piped value fills its slot: in
`1..10 |> filter(▮)` the predicate, in `[1, 2] |> map(▮)` the mapping
function. A parameter declared `broadcastable<T>` also admits a list of
`T`. A function with a `real` parameter takes a real in a direct call,
but `|>` can apply it to each element of a list. If the clauses of a
function disagree on the type at an argument position, completion leaves
the expected type unset. Point arithmetic accepts a tuple (`2 * (1, 2)`),
though no function maps over a tuple (`sin((1, 2))` is an error).
A `let` or a `const` with a literal value has the type of the value: `const n = 5` is an `integer`,
`let x = 5` a `number`.

```ts
const source = "let x = 2\nlet y = sin(";
const result = epsilCompletions(ce, source, source.length);
result.expectedType; // ➔ "complex | quantity"
result.items
  .filter((i) => ["x", "abs", "true", "if"].includes(i.label))
  .map((i) => [i.label, i.fit]);
// ➔ [["x", "match"], ["abs", "match"], ["if", undefined], ["true", "never"]]
```

```ts
const source = "const A: matrix = identityMatrix(2)\nA |> inv";
const result = epsilCompletions(ce, source, source.length);
result.expectedType; // ➔ "(matrix) -> any"
result.items.map((i) => [i.label, i.fit]);
// ➔ [["inverse", "match"], ["inverseFourier", "match"],
//    ["inverseFunction", "maybe"], ["inverseHaversine", "maybe"],
//    ["arccos", "maybe"], ["arcsin", "maybe"]]
```

After `.`, the items are the members of the value before the dot, and no
other name: the fields of a record or of an `object` type and the named
elements of a tuple, with their types; the properties of the protocols that
its type conforms to, with their types; and the function members of those
protocols, with their signature without the receiver. A function member
with no other parameter is inserted as a call (`area()`). The type of the
value comes from the declared or literal type of a name, also a type of the
source, or from the field before it (`a.b.`). When that type is not known,
there are no items. In an argument (`sqrt(c.▮`) the expected type is the
type of the parameter, and each member has a `fit`; a function member is
judged by the result of a call.

```ts
const source = `protocol Shape { function area(self: Self) -> number }
type Circle = tuple<r: number> is Shape {
  function area(self: Circle) -> number { Pi * self.r^2 }
}
const c: Circle = Circle(1)
c.`;
const result = epsilCompletions(ce, source, source.length);
result.items.map((i) => [i.label, i.detail, i.insertText]);
// ➔ [["area", "() -> number", "area()"], ["r", "number", undefined]]
```

A function item with a required parameter (a library function, a function
of the source, a variant constructor with a payload, a function member after
`.`) also has a `snippet`: the call, with one numbered field per required
parameter in the syntax of LSP and of CodeMirror's `snippet()`. The default
text of a field is the name of the parameter, or its type when it has none;
a name or a type with a `{`, `}`, `$`, `#`, `\` or a line break is skipped,
for the type or for `arg1`, `arg2`, .... Optional and rest parameters have
no field. After `|>` the field of the slot that the piped value fills is
left out (`xs |> fold` gives `fold(${1:reducer}, ${2:initial})${0}`, as
`xs |> fold(f, 0)` is `fold(f, 0, xs)`); there is no snippet when that slot
is not known, as when the left side has no static type. A function member
leaves out its receiver. There is no snippet before a `(` (also after spaces
or tabs), where a function value is expected (`filter(xs, isPrime)`, also an
optional one, `((real) -> real) | nothing`; not after `|>`), for a function with no required parameter left, and for an
overload set, or a function of the source defined several times, whose
definitions differ in the number of required parameters. `insertText` stays
the plain text, for an editor that does not take snippets.

```ts
const source = "let xs = [1, 2, 3]\nxs |> tak";
const result = epsilCompletions(ce, source, source.length);
result.items.find((i) => i.label === "take")?.snippet;
// ➔ "take(${1:count})${0}"   (at `tak` alone: "take(${1:xs}, ${2:count})${0}")
```

At a key of a record literal whose expected type is a record type, also
through an alias (the value of a typed `let` or `const`, an argument, the
value of a field of a record literal), the items are the fields that the
literal does not write yet, in the order of the type with the optional fields
last, and no other name. Each is inserted as `name: ` (as `name` before a
`:`), with its type as `detail`, and a `?` for an optional field. After
`x: ` the expected type is the type of the field `x`. A nominal type does
not admit a literal, so its fields are not offered.

```ts
const source = "const p: record{x: real, y: real, label: string?} = {x: 1, ";
const result = epsilCompletions(ce, source, source.length);
result.items.map((i) => [i.label, i.insertText, i.detail]);
// ➔ [["y", "y: ", "real"], ["label", "label: ", "string?"]]
```

At a case pattern of a `match` whose subject is of a sum type of the source
(also through an alias, an application of a generic sum type, or a union of
variants), the items are the variants that no other case of the `match`
matches unconditionally, in the order of the declaration, each inserted as a
pattern with one binding per field of its payload, and no other name or
keyword. A catch-all case (`_`, `otherwise`, a bare binding) leaves no item. A
fix-it item, `add the missing cases`, replaces the word at the offset with one
case `<pattern> => nothing` per missing variant, on a line each at the
indentation of the offset.

```ts
const source =
  "type Color = red | green | circle(r: real)\n" +
  "function f(c: Color) {\n  match c {\n    green() => 1\n    ";
const result = epsilCompletions(ce, source, source.length);
result.items.map((i) => [i.label, i.insertText ?? i.edits]);
// ➔ [["add the missing cases", [[99, 99, "red() => nothing\n    circle(r) => nothing"]]],
//    ["red", "red()"], ["circle", "circle(r)"]]
```

At the start of an argument of a call (after `(` or `,`), when the call
resolves through a declaration with parameter names (a function of the
source, a library function whose signature names its parameters, a variable
whose declared type is a signature that names them), the first items are
the names of the parameters that no argument fills yet, by position or by
name, inserted as `name: `, with the parameter type as `detail`, and of rank
0; the other items follow. A rest parameter is not offered. After a named
argument only the names are offered, since a positional argument cannot
follow one. In an overload set, or a function of the source defined several
times, a name is offered when every signature that can still match the call
has it, and it has a `detail` when they agree on its type. No name is offered
when no named call could be valid: a positional argument after the offset, a
required parameter with no name that is not filled, after `|>` a slot of the
piped value that is not known or that comes after the hole (`xs |> fold(`
puts it last). After `name: ` the expected type is the type of that
parameter.

```ts
const source =
  "function interest(principal: number, rate: number, years: integer = 1) -> number {\n" +
  "  principal * rate * years\n}\n" +
  "interest(rate: 0.05, ";
const result = epsilCompletions(ce, source, source.length);
result.items.map((i) => [i.label, i.insertText, i.detail]);
// ➔ [["principal", "principal: ", "number"], ["years", "years: ", "integer"]]
```

The VS Code extension serves the same items as its completions, and sends a
`snippet` as a snippet to a client that supports snippets.

Each library item also has a `description`: the paragraphs of the library
description, which the hover of the name shows. A library item, and an item
of a name that the engine defines, has `examples`: one line of Epsil each, in
the Epsil spelling (`join([1, 2], [3, 4])`, where the definition writes
`Join([1, 2], [3, 4])`), from the `examples` of the definition and the
`@example` tags of its `///` comment.

A named-argument item (`count: `) has the `documentation` of its parameter
and its `sample`, from the `parameters` of a library definition or the
`@param` and `@sample` tags of a `///` comment. In a dictionary literal
written as an argument whose parameter documents its keys (`@key`), the items
at a key are the keys that the literal does not write yet, and no other name:
each inserts `key: `, with a snippet whose field holds the sample of the
key (an empty field when it has none). A documented dictionary type alias
also supplies keys. The expected type follows tuple slots, list elements,
and record fields to the literal. In the value of a key whose type is a
union of string literals, those strings come first:

```ts
const source =
  "/// @param options the options\n" +
  "/// @key options.grid: boolean -- whether to draw a grid\n" +
  '/// @key options.theme: "light" | "dark" -- the colors\n' +
  "function plot(series, options = {}) { series }\n" +
  "plot(sin, {";
epsilCompletions(ce, source, source.length).items.map((i) => i.snippet);
// ➔ ["grid: ${1}${0}", "theme: ${1}${0}"]
const value = source + "theme: ";
epsilCompletions(ce, value, value.length).items.slice(0, 2).map((i) => i.label);
// ➔ ['"light"', '"dark"']
```

A member call and a call after `|>` give no key items.

In a `$…$` LaTeX island, after a backslash and letters, the default items are the
LaTeX commands that the parser of the engine reads (its dictionary and the
commands that the parser reads itself, such as `\begin` and `\right`), of
kind `"latex-command"`, with the names of the operators or symbols that each
one stands for as `detail`. They match by prefix, and the range starts at
the backslash. Elsewhere in an island there are no items.

```ts
const source = "let a = $\\fr";
const result = epsilCompletions(ce, source, source.length);
result.range; // ➔ [9, 12]
result.items[0]; // ➔ { label: "\\frac", kind: "latex-command", rank: 0, detail: "Divide" }
```

An editor can replace the engine's suggestions by passing `latexCommands`.
Each `label` includes the backslash. The optional `detail` describes the
command. Pass an empty list to suppress command suggestions. This option
affects completion only. To change how the island is parsed, use `parseLatex`.

```ts
const source = "let a = $\\fr";
const result = epsilCompletions(ce, source, source.length, {
  latexCommands: [
    { label: "\\frost", detail: "Frost symbol" },
    { label: "\\frame" },
  ],
});
result.items.map((item) => item.label); // ➔ ["\\frame", "\\frost"]
```

### Inlay hints

`epsilInlayHints(ce, source)` gives the types of the `let` and `const`
declarations that write none, for an editor that shows them in the text. A
hint has the declared `name`, its `type`, the `offset` after the name, where
a type annotation goes, and the `end` of the statement, for an editor that
shows the type at the end of the line. A type is widened for a `let` as
the engine widens the value of a variable, so that the hint written as an
annotation admits what the program may assign.

A top-level declaration has the type that the static check of
`checkEpsil()` infers from its value, as in `epsilHover()`: with
`const t = 54`, `let q = t + 1` is `number`, `const c = t + 1` is
`integer`, `let w = sin([1, 2])` is `list<number>`, and `let z = f(2)` has
the type of the call of the function `f` of the source. A `const` has the
tier of its value (`integer`, not `integer<55..55>`).

A declaration in a function body or a block, and a top-level declaration
that the check gives no type, has the type that completion gives the name:
the type of a literal value (`let a = 5` is `number`, `const a = 5` is
`integer`); the type of a value made by the constructor of a nominal type of
the source; and the declared result type of a function that the engine
defines (`let r = sin(1)` is `number`, `const m = length(xs)` is
`infinity | integer`). There, a call of a function that maps over a list,
with a list argument, has no hint, nor does a value of another form
(`let z = f(2)` with `f` a function of the source).

A declaration that writes a type has no hint, nor does a type that says
nothing (`any`, `unknown`, `expression`, `value`, `error`). The options are
those of `epsilCompletions()`.

```ts
const source = 'const another = 5\nlet s = "ab"\nlet k: real = 1';
epsilInlayHints(ce, source).map((h) => [h.name, h.type, h.offset, h.end]);
// ➔ [["another", "integer", 13, 17], ["s", "string", 23, 30]]
```

The VS Code extension shows these hints after the name, and a double-click
on a hint writes it as the annotation.

### Signature help

`epsilSignatureHelp(ce, source, offset)` gives the signatures of the call
whose arguments contain the offset, for an editor, or `null` outside a call.
It finds the call with the placeholder of `epsilCompletions`: the innermost
call `name(…)` around the offset, also when it is not closed. The callee is
the function of the source visible at the offset, or a standard-library
function; a callee that is not a name (`(f)(▮`) or that is unknown gives
`null`, as does an offset in a string or a comment.

```ts
const source = "function f(x: real, n: integer = 2) -> real { x }\nf(1, ";
const result = epsilSignatureHelp(ce, source, source.length);
result.callee;                        // ➔ "f"
result.signatures[0].label;           // ➔ "f(x: real, n: integer?) -> real"
result.signatures[0].parameters[1];   // ➔ { name: "n", type: "integer", range: [11, 22], optional: true }
result.activeParameter;               // ➔ 1
epsilSignatureHelp(ce, "join(", 5).signatures.length; // ➔ 2: an overload set
```

A parameter's `range` is its text in the `label`. The active parameter is
the parameter of the argument at the offset; a named argument (`f(n: ▮)`)
selects the parameter of that name, and a rest or variadic parameter stays
active for every later argument. An argument past the last parameter gives
`-1`. A library function whose signature is an overload set has one
signature per arm; the active signature is the first that has the active
parameter. Each signature also has its own `activeParameter`, since the arms
can differ: `epsilSignatureHelp(ce, "slice(s, 1, ", 12)` gives `-1, 2, -1, 2`
for the four signatures, because the two that take a `span` have no third
parameter. The VS Code extension serves the same signatures as its
signature help.

A parameter has `optional: true` when a call can leave it out (`axis1:
integer?` in `transpose`, a parameter of the source with a default value),
and `rest: true` when it takes the remaining arguments (`tuple*` in `sum`,
`...rest` in the source). These come from the signature, not from the
label. A parameter that the call fills with a value not written between
its parentheses has `implicit`: `'pipe'` for the left side of `|>`, in the
slot that the `Pipe` handler gives it (the slot of the completion
snippets; no mark when that slot is not known), and `'receiver'` for the
value before the `.` of a member call. A field is absent rather than
`false`. The active parameter skips the implicit parameter.

```ts
const piped = "let xs = [1, 2]\nxs |> map(";
const p = epsilSignatureHelp(ce, piped, piped.length);
p.signatures[0].parameters[1]; // ➔ { type: "collection<T>", range: [27, 41], rest: true, implicit: "pipe" }
p.activeParameter;             // ➔ 0: the mapping
```

A member call has the signature of the member as member completion
resolves it: a protocol function, its first parameter marked
`implicit: 'receiver'`, or a field that holds a function. With
`const c: Circle` and a protocol function `scale(self: Self, k: number)`,
`c.scale(` gives `scale(self: Circle, k: number) -> Circle` with the active
parameter 1 (`k`). A member that is not one function gives `null`, and so
does a library function, which is not a member (`xs.take(` is the error
`dot-call-not-a-protocol-function`).

A call of a protocol function by its bare name (`scale(c, ▮`) has the
signature of the member too, with `Self` read as the type of the first
argument when it is known. When several protocols declare a function of
that name, the type of the first argument chooses one, and the call has one
signature per protocol when it does not. A member can have the name of a
library function (`fill`, `map`). The program then calls the member for a
first argument of a conforming type, and the library function otherwise,
and signature help says the same. With a member
`fill(self: Self, c: any) -> integer` of a protocol that `Grid` conforms to:

| Source | Signatures |
| :--- | :--- |
| `fill(g, ▮`, with `g` a `Grid` | `fill(self: Grid, c: any) -> integer` |
| `fill(7, ▮` | `fill(value: any, integer+) -> list` |
| `fill(▮` | `fill(value: any, integer+) -> list`, then `fill(self: any, c: any) -> integer` |

After `|>`, the program gives the piped value to the member as its first
argument when the type of the piped value conforms, and signature help marks
that parameter: `g |> fill(▮` gives `fill(self: Grid, c: any) -> integer`
with `self` marked `implicit: 'pipe'` and the active parameter 1 (`c`). A
piped value of another type, or of a type that is not known, is placed by
the library function: `[1, 2] |> fill(▮` gives the two signatures of
`fill(▮`, with `value` marked in the first. For a member with no library
function of its name, the program also gives the member a piped value whose
type is not decided as its first argument. Signature help marks `self`
there for a piped parameter, loop variable or pattern variable with no known
type (`function h(x) { x |> tint(▮ }`). It marks no receiver for another
piped expression whose type it does not compute (`(1 + 1) |> tint(▮`), nor
in a call that already has every required argument of a member of that name
in some protocol.

`epsilHover` gives one answer: the name is the member where it is called
with a first argument whose type is known to conform, and the library
function elsewhere, also where the type of the first argument is not known
(a loop variable, a parameter with no type). `epsilCompletions` keeps the
item of the library function for such a name, and lists the member after
`.` on a conforming value.

A signature has the first line of the description of the callee as its
`documentation` and its paragraphs as its `description`: of a library
function, or the `///` comment of a function of the source or of the engine,
its tag lines left out. A parameter has its `documentation`, its `sample`,
and for a parameter that takes a dictionary of options, its `keys`, each with
a `name`, a `type`, a `documentation`, a `sample` and a `default`: from the
`parameters` of a library definition, keyed by parameter name or, as a list,
by position, or the tags of a `///` comment
(see [Comments](/epsil/comments/)). The documentation belongs to the
parameter: the argument at the offset finds it by position or by name, so
`take(xs, ▮` and `take(xs, count: ▮` show the same text, and a list entry
also reaches the named-argument item of completion (`count: `). A positional argument and a named
argument resolve to the same parameter. The `examples` of the result are
those of the callee. When the offset is in a dictionary literal in the
active argument, `activeKey` is the documented key whose name or value
contains the offset (`plot(s, {grid: ▮` gives `"grid"`). For a documented
type alias inside the argument, the active parameter's `keys` describe
that dictionary. A name that matches no documented key gives no
`activeKey`.

### Hover and definition

`epsilHover(ce, source, offset)` says what the name at an offset is, and
`epsilDefinition(ce, source, offset)` says where the source declares it, for
the "Show Info" and "Go to Definition" commands of an editor. Both give
`null` when the offset is not on a name: in the text of a string, a comment
or a LaTeX island, on a number, between two statements. A name in an
interpolation hole of a string (`"{x + 1}"`) is code. The name is the name
that contains the offset or ends at it. Go to Definition and Rename resolve
an early read of a shadowing local to its declaration in the block. The
diagnostic for reading it before initialization still applies.

```ts
const source =
  "/// Twice the sine.\nfunction f(x: real) -> real { 2 * sin(x) }\nlet y = f(1)";

epsilHover(ce, source, source.indexOf("f(1)"));
// ➔ { range: [71, 72], name: "f", kind: "function",
//     detail: "(real) -> real", description: ["Twice the sine."] }

epsilHover(ce, source, source.indexOf("y ="));
// ➔ { range: [67, 68], name: "y", kind: "variable", detail: "number" }

epsilHover(ce, source, source.indexOf("sin(x)"));
// ➔ { range: [54, 57], name: "sin", kind: "library-function",
//     detail: "(complex | quantity) -> number",
//     description: ["Sine of an angle."],
//     examples: ["sin(pi / 6)", "sin(1)", "N(sin(1))"],
//     reference: "https://epsil.dev/reference/trigonometry/#sin" }

epsilDefinition(ce, source, source.indexOf("f(1)"));
// ➔ { name: [29, 30], header: [20, 48] }: "f" and "function f(x: real) -> real "

epsilDefinition(ce, source, source.indexOf("x) }"));
// ➔ { name: [31, 32], header: [31, 32] }: the parameter "x"

epsilDefinition(ce, source, source.indexOf("sin(x)")); // ➔ null: a library name
```

The name is resolved in its scope, as when the program runs. A name that the
source binds at that place is described from its declaration, also when it
shadows a library name: the `kind` is `function`, `variable` or `type`, the
`detail` is the detail of its completion item (a signature, a declared type,
the body of a `type`), and the `description` is the doc comment of a
`function`, one element per paragraph, its tag lines left out, with its
`@example` tags as `examples`. A variable of a top-level `let` or `const`
that writes no type has the type that the static check of `checkEpsil()`
infers from its value: `let q = t + 1` is a `number`, widened as the engine
widens a variable, and `const q = t + 1` is an `integer`. A variable declared
in a function body or a block has no `detail` unless its declaration writes
a type or a literal value. The variable of a library call (the `k` of `sum(k^2, k, 1, 3)`)
is a `variable` of that call. Any other name is the definition of the engine
under the written name (a name that an earlier program declared), a function
member of a `protocol` of the source, a variant of a sum type, or the
standard-library name that the spelling stands for, with the paragraphs of
its description and the address of its entry in the library reference
(`library-function`, `library-constant`). A name that follows `std::` is the
standard library's, whatever the source or the engine binds. A reserved word, and `let`, `type`
or `parallel` at the head of its statement, is a `keyword`. A name that
nothing defines gives `null`, as does a name that is not a use of a binding:
a type name of the engine (`real` in `x: real`), a field name after `.`.

`epsilDefinition` gives the offsets of the name in its declaration (`name`)
and of the text that shows the declaration (`header`): the header of a
`function` up to its body, the statement of a `let`, a `const`, a first
assignment or a `type`, the `x in xs` clause of a loop variable, and the name
alone for a parameter or a variable of a `match` pattern. A `function` with
several clauses gives its first clause. A library name, a name that only the
engine defines, a keyword and the variable of a library call have no
declaration in the source: the result is `null`.

In a function body, a reference to a `let` or `const` in an enclosing scope
can resolve to that declaration even when it appears later in the source.

Both functions parse the source and do not evaluate it, and take the options
of `epsilCompletions`.

### Serialization

`serializeEpsil(expression, options?)` converts MathJSON back to Epsil:

```js
serializeEpsil(["Add", ["Multiply", 2, "x"], 1]);
// ➔ "2 * x + 1"
```

The serializer formats an expression; it does not execute it. Comments are
currently lossy on the parse side, so parsing and then serializing source code
does not preserve comments or the author's original whitespace; to rewrite
source code, use [`formatEpsil()`](#formatting). The serializer
can still *emit* a `/* … */` comment when an expression carries a `comment`
metadata field, but nothing on the parse side populates that field.

A standard-library name is written with its Epsil spelling (see
[Naming](/epsil/naming/)): `["Sin", "x"]` serializes to `sin(x)`, `"Pi"` to
`pi`, `["Map", "Sin", "xs"]` to `map(sin, xs)`. The MathJSON name is kept
where the spelling would read back as something else: when the expression
writes the spelling anywhere (a `let sin = 3`, a parameter or a pattern
named `sin` — every binding form writes the name it binds), and when the
`isBound` option reports the name bound outside the expression (the CLI
passes the session engine's `lookupDefinition`, so a result after
`let sin = 3` in an earlier cell prints `Sin(x)`, not a call of the local).
The `libraryNames: 'mathjson'` option writes the MathJSON names
throughout:

```js
serializeEpsil(["Sin", "x"]);
// ➔ "sin(x)"
serializeEpsil(["Sin", "x"], { libraryNames: "mathjson" });
// ➔ "Sin(x)"
```

A number is written with its digits in groups of three, separated by `_`.
The `numberFormat` option changes the grouping: `digitGroup: 0` or
`digitGroupSeparator: ""` writes the digits with no separator. Epsil reads
only `_` between digits, so another separator throws a `RangeError`.

```js
serializeEpsil(3811);
// ➔ "3_811"
serializeEpsil(3811, { numberFormat: { digitGroup: 0 } });
// ➔ "3811"
```

### Formatting

`formatEpsil(source, options?)` writes a program in the Epsil style, the one
`epsil format` applies (see [Formatting a Program](/epsil/cli/#formatting-a-program)).
It works on the source, not on its MathJSON: comments, names, numbers,
strings and operator spellings are kept, and only the space between tokens,
the line breaks, the trailing commas and the `;` between statements change.

```js
import { formatEpsil } from "@cortex-js/compute-engine/epsil";

formatEpsil("let   total=1+2 // sum");
// ➔ { ok: true, text: "let total = 1 + 2 // sum\n", changed: true }
```

A program with a syntax error is not formatted: the result is
`{ ok: false, diagnostics }`, with the diagnostics of `parseEpsil()`. Before it
returns, `formatEpsil()` parses its output and checks that it is the same
program with the same comments; when it is not (a defect of the formatter),
the result is `ok: false` with a `format-failed` diagnostic, and the source
should be left as it is. Formatting is idempotent: the formatted text formats
to itself.

The statements between `// epsil-format: off` and `// epsil-format: on` are
copied as written. A directive that changes nothing (a misspelled value, or a
directive that is not on a line of its own between statements) gives a
`format-directive-ignored` warning in the `warnings` field of the result; the
field is absent when there is no warning.

The options:

- `margin`: the column that a line should not pass, 80 by default.
- `cursor`: an offset in the source, such as the position of the cursor in an
  editor. The result gives the matching offset in the formatted text, at the
  same place of the same token, in `cursor`.
- `parseLatex`: the LaTeX parser used for the `$…$` islands when the program
  is parsed to check the result. By default an island is kept as its text,
  which is enough to compare the two parses.
- `typeNames`: the type names that the host declares, which an annotation may
  name, as the option of the same name of `parseEpsil()`. Without them, an
  annotation that names such a type (`let t: Timer = …`) is the error
  `type-annotation-error`, and the program is not formatted.

```js
formatEpsil("let   total=1+2", { cursor: 11 });
// ➔ { ok: true, text: "let total = 1 + 2\n", changed: true, cursor: 10 }
```

### Fixing

`fixEpsil(source, options?)` uses the preferred Epsil spellings for calls,
logic, dictionary shorthand and arrow bodies. It formats the
result with `formatEpsil()`.
`epsil fix` runs it (see [Fixing a Program](/epsil/cli/#fixing-a-program)).

```js
import { ComputeEngine, fixEpsil } from "@cortex-js/compute-engine/epsil";

const ce = new ComputeEngine();
fixEpsil("And(p, Not(q))", { ce });
// ➔ { ok: true, text: "p and not q\n", changed: true, fixes: 2 }
```

A rewrite is kept only when the program, parsed again, gives the same MathJSON
as before; otherwise the call stays as written. `fixes` counts all
rewrites. The result otherwise has the shape of the result of `formatEpsil()`,
`warnings` included, and a program with a syntax error gives
`{ ok: false, diagnostics }`. The statements between `// epsil-format: off`
and `// epsil-format: on` are left as written.

The options are `margin`, `parseLatex` and `typeNames`, as for
`formatEpsil()`, and `ce`:
the engine whose library resolves the names of the program, as when it runs.
Without `ce`, a call is not rewritten to a lowercase library name:
`Length(xs)` stays, and `length(xs)` needs the engine to tell that it is the
same call. The option `pipes` (`false` by default) also writes a chain of
three or more nested calls as a pipeline, as `epsil fix --pipes` does; the
guard then reads each stage that has one `_` as the call it stands for. It
needs `ce`, whose library tells which functions read their operand as
written. With `ce`, the same option also shortens selection expressions.
For instance, `filter(1..10, isPrime)` becomes `(1..10)[isPrime]`.
The guard checks the new parse against the intended bracket expression
and checks for static errors. `epsilIdioms()` offers these changes when
given `ce`. The option `loops` (`false` by
default) also writes a loop that builds a list or counts as a comprehension or
the length of a comprehension, as `epsil fix --loops` does. The two forms parse to different
MathJSON, so the rule checks conditions instead (the body and the collection
call only library functions without effect, the variable is written nowhere else) and the
program must have no new static error. That check knows the types of `ce`, not
those of `typeNames`: a program whose annotations name a type of `typeNames`
keeps its loops as written. `epsilIdioms()` lists these rewrites
when `ce` is given.

`epsilIdioms(source, options?)` lists the expressions that `fixEpsil()` would
rewrite, each checked alone against the source, with its offsets and its
replacement. An editor offers each one as a rewrite. Each call costs a parse
of the whole program, so an editor passes the option `range`, the offsets of
its selection, and gets only the calls that overlap it:

```js
epsilIdioms("Mod(a, b) + 1", { ce });
// ➔ [{ start: 0, end: 9, text: "Mod(a, b)", replacement: "a % b" }]
```

### Syntax highlighting

The entry `@cortex-js/compute-engine/epsil-highlight` colors Epsil source. It
contains no engine and no parser, and imports nothing, so an editor bundle can
load it alone. Its token boundaries are those of the Epsil lexer.

`epsilStreamParser` is a CodeMirror 6 stream parser:

```js
import { StreamLanguage } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { epsilStreamParser } from '@cortex-js/compute-engine/epsil-highlight';

const epsil = StreamLanguage.define({
  ...epsilStreamParser,
  tokenTable: {
    latex: tags.special(tags.string),
    rawString: tags.special(tags.string),
    functionName: tags.function(tags.variableName),
  },
});
```

`epsilHighlightTokens(source)` returns the styled ranges of a source, for
rendering outside an editor. White space has no range:

```js
epsilHighlightTokens('let x = f(2)');
// ➔ [
//   { start: 0, end: 3, style: 'definitionKeyword' },
//   { start: 4, end: 5, style: 'variableName' },
//   { start: 6, end: 7, style: 'operator' },
//   { start: 8, end: 9, style: 'functionName' },
//   { start: 9, end: 10, style: 'paren' },
//   { start: 10, end: 11, style: 'number' },
//   { start: 11, end: 12, style: 'paren' },
// ]
```

The styles are `@lezer/highlight` tag names, plus three names of its own:

| Style | Source |
| :--- | :--- |
| `controlKeyword` | `if`, `else`, `for`, `while`, `do`, `match`, `break`, `continue`, `parallel` |
| `definitionKeyword` | `let`, `const`, `function`, `type`, `alias`, `protocol`, `where`, `readonly`, `readwrite` |
| `operatorKeyword` | `in`, `is` |
| `bool` | `true`, `false`, `True`, `False` |
| `atom` | `NaN`, `Infinity`, `oo`, `Nothing`, `Missing`, … and the glyph constants `π`, `ℝ`, `∞`, … |
| `number`, `operator`, `paren`, `squareBracket`, `brace`, `separator` | numbers, operators (with superscripts, subscripts and the glyphs `∫ ∑ ∏`), brackets, `,` and `;` |
| `string`, `escape` | a string; its escape sequences and the `{` and `}` of an interpolation, whose inner code has the styles of code |
| `comment`, `docComment` | `//` and nested `/* */` comments; `///` and `/** */` doc comments |
| `meta` | a `#pragma` and the `#!` line |
| `namespace` | `std` in `std::name` |
| `variableName` | a name |
| `invalid` | an escape sequence or a character that the lexer refuses |
| `functionName` | a name directly followed by `(`, which is always a call |
| `latex` | a `$…$` island |
| `rawString` | a `#"…"#` string |

A word such as `let`, `type` or `is` is a keyword only when a name follows it
on the same line: in `let type = 5`, `type` is a `variableName`. A block
comment, a `"""` string and a `$…$` island can span lines; the stream parser
carries them from one line to the next.

## How Epsil lowers to MathJSON

The examples in this section omit the `sourceOffsets` metadata that every
parsed node carries. Except in [Blocks and programs](#blocks-and-programs),
they show individual statements or nested expressions inside the outer
`Program`, rather than the whole return value of `parseEpsil()`.

### Heads at a glance

| Epsil form | MathJSON |
| :--------- | :------- |
| `let x = 5`, `const c = 1`, `x: real = 5` | `Declare` |
| `x = 5`, `(a, b) := t` | `Assign` |
| `type p = …`, `type alias q = …` | `DeclareType` |
| `f(x) = …`, `function f(x) { … }` | `DefineFunction` + `Function` |
| `x => …` | `Function` |
| `x: real` (annotation on a parameter or body) | `Typed` |
| `if c { … } else { … }`, `a if c else b` | `If` |
| `match s { p => b }` | `Match` + `MatchCase` |
| `== e` in a pattern | `Pin` |
| `p₁ \| p₂` in a pattern | `Alternatives` |
| `while`, `for … in …` | `Loop` |
| `break`, `continue` | `Break()`, `Continue()` |
| A whole program, including empty or single-statement source | `Program` |
| `{ … }` after a keyword, `do { … }` | `Block` |
| `[a, b]` | `List` |
| `set(a, b)` | `["set", …]`, a call; library name resolution gives `Set` |
| `(a, b)` | `Tuple` |
| `{k: v}` | `Dictionary` + `KeyValuePair` |
| `a -> b` | `KeyValuePair` |
| `a..b` | `Range`, with the step 1 |
| `f(x)` (bare symbol callee) | `["f", "x"]` |
| `(expr)(x)` (computed callee) | `Apply` |
| `xs[i]` | `At` |
| `p.x` | `Field` |
| `...p` | `Spread` |
| `a \|> b` | `Pipe` |
| `x in xs`, `x is real` | `Element` |
| `"a{b}c"` | `String` |
| `Sequence(1, 2, 3)` | `Sequence` |

Note that `MapsTo` — the name the operator table uses for `=>` — is internal
to parsing. The resulting expression uses `Function`, not a `MapsTo` head.
Likewise, `is` and `in` produce the same `Element` expression, which is why a
serialized program spells both of them `in`.

### Declarations

Declarations lower to the engine's `Declare` operator — not an Epsil-specific
`Let`/`Const` head. `Declare` takes the declared symbol, an optional type
(positional, when present), and a trailing attributes `Dictionary` carrying
`value` and, for `const`, `constant: True`. `const` is a **binding attribute**
(`constant: True` → the engine's `isConstant`), not a type — the engine, not
Epsil, enforces it.

```epsil
let x = 5
```

```json
["Declare", "x", ["Dictionary", ["KeyValuePair", "value", 5]]]
```

For a mutable variable without an annotation, the initializer determines a
widened binding type (`number`, here). A function initializer or an alias
known to hold a function gives `function`; the value retains its own
annotations without making them a permanent variable contract. With an
annotation, that contract appears as a positional argument before the
attributes dictionary:

```epsil
let x: real = 5
```

```json
["Declare", "x", {"str": "real"},
  ["Dictionary", ["KeyValuePair", "value", 5]]]
```

A declaration with no initializer omits the attributes dictionary entirely:

```epsil
let x: real
```

```json
["Declare", "x", {"str": "real"}]
```

```epsil
let x
```

```json
["Declare", "x"]
```

`const` adds a `constant` key alongside `value`:

```epsil
const c = 6.28
```

```json
["Declare", "c",
  ["Dictionary", ["KeyValuePair", "value", 6.28],
    ["KeyValuePair", "constant", "True"]]]
```

A **named literal function-type annotation binds the initializer's
parameters** (the "lambda lift" — see
[Declarations](/epsil/declarations/#function-type-annotations-bind-their-parameter-names)):
before lowering, the parser wraps an initializer that is not a function literal in a `Function`
whose parameters come from the annotation, so the declared value is exactly
what the explicit `=>` spelling produces:

```epsil
const f : (x: number) -> number = x + 1
```

```json
["Declare", "f", {"str": "(x: number) -> number"},
  ["Dictionary",
    ["KeyValuePair", "value", ["Function", ["Add", "x", 1], "x"]],
    ["KeyValuePair", "constant", "True"]]]
```

Because declarations lower directly to the engine's own `Declare` primitive,
there is no separate Epsil-side declaration logic at execution time — the
program evaluates the `Declare` expression exactly like any other expression.

A destructuring declaration uses the same primitive with the pattern in the
name position:

```epsil
let (q, r) = divmod(17, 5)
```

```json
["Declare", ["Tuple", "q", "r"],
  ["Dictionary", ["KeyValuePair", "value", ["divmod", 17, 5]]]]
```

### Assignment

A bare `x = 5` — no `let`/`const` keyword, no type annotation — lowers to
`Assign`:

```epsil
x = 5
```

```json
["Assign", "x", 5]
```

The Compute Engine permits `Assign` to establish a value for a previously
unbound symbol, which is why a bare assignment to an undeclared name works at
all; `let` is nevertheless the explicit and idiomatic way to introduce a
mutable binding.

Reassigning a `const` still parses and lowers to `["Assign", "c", 2]`; it is
the engine, at evaluation time, that rejects the assignment and produces an
`["Error", …]` value.

Destructuring assignment puts the pattern in the target position:

```epsil
(a, b) := (b, a)
```

```json
["Assign", ["Tuple", "a", "b"], ["Tuple", "b", "a"]]
```

An element or a field in the pattern is an `At` or a `Field`:
`(a[1], p.x) := t` is
`["Assign", ["Tuple", ["At", "a", 1], ["Field", "p", "'x'"]], "t"]`.

### Type annotations

The parser holds a type annotation as a MathJSON string, which the engine
parses with its own type language. Type checking is not a separate Epsil-side
pass — it happens at canonicalization/evaluation time, the same way it does for
any other declared symbol.

```epsil
xs: list<integer>
```

```json
["Declare", "xs", {"str": "list<integer>"}]
```

```epsil
f: (real) -> real
```

```json
["Declare", "f", {"str": "(real) -> real"}]
```

`<`, `>`, `|`, `&`, and `->` inside the annotation are consumed entirely by the
type subparser — `u: integer | boolean` holds the whole `"integer | boolean"`
string, and none of those tokens are visible to (or reinterpreted by) the
surrounding expression grammar.

Typed parameters and typed bodies are represented with `Typed` nodes:

```epsil
f(x: integer) -> real = x + 1
```

```json
["DefineFunction", "f",
  ["Function",
    ["Typed", ["Add", "x", 1], {"str": "real"}],
    ["Typed", "x", {"str": "integer"}]]]
```

### Type declarations

A `type` statement lowers to the engine's `DeclareType` operator — the
MathJSON mirror of `ce.declareType()`. A type belongs to the scope that the
program runs in, so the statement is only legal at the top level of a
program: the parser rejects a nested one (`type-declaration-not-top-level`),
and the engine's `DeclareType` handler enforces the same rule for MathJSON
built directly. A `DeclareType` evaluated outside a `Program` declares
nothing: its value is the error `declaration-outside-program`. The body is carried as
the source text of the type. The bare form has no attributes; the `alias`
form adds an attributes dictionary with `alias -> True`:

```epsil
type point = tuple<x: number, y: number>
```

```json
["DeclareType", "point", {"str": "tuple<x: number, y: number>"}]
```

```epsil
type alias pair = tuple<number, number>
```

```json
["DeclareType", "pair", {"str": "tuple<number, number>"},
  ["Dictionary", ["KeyValuePair", "alias", "True"]]]
```

A type-parameter clause rides the same dictionary, as the text of the
clause:

```epsil
type alias Pair<T> = tuple<T, T>
```

```json
["DeclareType", "Pair", {"str": "tuple<T, T>"},
  ["Dictionary", ["KeyValuePair", "alias", "True"],
    ["KeyValuePair", "typeParams", {"str": "T"}]]]
```

The clause is carried **without** its enclosing `<`/`>`, and a variance
marker is simply part of that text — the bare form needs no other change:

```epsil
type tree<out T> = tuple<value: T, children: list<tree<T>>>
```

```json
["DeclareType", "tree", {"str": "tuple<value: T, children: list<tree<T>>>"},
  ["Dictionary", ["KeyValuePair", "typeParams", {"str": "out T"}]]]
```

A type is registered when its statement is canonicalized, which is why the
statements after it — in the same program or in a later program of the same
scope — can annotate with it. A name is declared once per scope: a second
declaration in the scope is `type-redefinition`, and a declaration in a
nested scope shadows the outer one there. A type declared by the host with
`ce.declareType()` belongs to the host's current scope and is visible to a
program the same way, constructor and all.

### Functions

Both definition forms lower to the same shape,
`["DefineFunction", name, ["Function", body, …params]]`. The math style has a
bare expression body:

```epsil
f(x) = x + 1
```

```json
["DefineFunction", "f", ["Function", ["Add", "x", 1], "x"]]
```

```epsil
f(x, y) = x + y
```

```json
["DefineFunction", "f", ["Function", ["Add", "x", "y"], "x", "y"]]
```

The block style wraps the body in a `Block`:

```epsil
function f(x) { x + 1 }
```

```json
["DefineFunction", "f", ["Function", ["Block", ["Add", "x", 1]], "x"]]
```

A parameter annotation becomes a `Typed` parameter:

```epsil
f(x: real) = x + 1
```

```json
["DefineFunction", "f",
  ["Function", ["Add", "x", 1], ["Typed", "x", {"str": "real"}]]]
```

An effect specifier is folded into a full function-type string carried by a
`Typed` node around the body:

```epsil
function roll(n) random -> integer { random(1..n) }
```

```json
["DefineFunction", "roll",
  ["Function",
    ["Typed", ["Block", ["Random", ["Range", 1, "n"]]],
      {"str": "(n: unknown) random -> integer"}],
    "n"]]
```

A [literal parameter](/epsil/control-flow/#multiple-clauses-literal-parameters)
becomes an anonymous parameter constrained to that exact value (a *value
type*):

```epsil
fib(0) = 0
```

```json
["DefineFunction", "fib",
  ["Function", 0, ["Typed", "literalParam_1", {"str": "0"}]]]
```

The type text is the literal as written, so the non-finite literals reach the
type as their own spellings: `f(NaN) = …` gives `{"str": "NaN"}`, `f(oo) = …`
gives `{"str": "oo"}`, and `f(-oo) = …` gives `{"str": "-oo"}`. The `Infinity`
spelling is normalized to `oo` on the way in — `f(Infinity) = …` also lowers to
`{"str": "oo"}` — so the two spellings produce the same clause.

### Function literals

```epsil
x => x + 1
```

```json
["Function", ["Add", "x", 1], "x"]
```

```epsil
(x, y) => x + y
```

```json
["Function", ["Add", "x", "y"], "x", "y"]
```

Because a mapsto binds loosely enough to sit on the right-hand side of an
assignment, `f = x => x + 1` is an `Assign` of a `Function`, not a
`DefineFunction`:

```epsil
f = x => x + 1
```

```json
["Assign", "f", ["Function", ["Add", "x", 1], "x"]]
```

A zero-parameter function literal is a `Function` with only a body:

```epsil
() => 42
```

```json
["Function", 42]
```

### Conditionals

Both conditional spellings produce the same `If`. The block form wraps each
branch in a `Block`; the `a if c else b` form uses plain expressions, which is
exactly why it introduces no scope:

```epsil
if x > 0 { 1 } else { 2 }
```

```json
["If", ["Greater", "x", 0], ["Block", 1], ["Block", 2]]
```

```epsil
if x > 0 { 1 }
```

```json
["If", ["Greater", "x", 0], ["Block", 1]]
```

```epsil
10 if x > 3 else 20
```

```json
["If", ["Greater", "x", 3], 10, 20]
```

An `else if` chain — and, identically, a chained conditional expression —
nests into an `If` in `else` position:

```epsil
if x > 0 { 1 } else if x < 0 { 2 } else { 3 }
```

```json
[
  "If",
  ["Greater", "x", 0],
  ["Block", 1],
  ["If", ["Less", "x", 0], ["Block", 2], ["Block", 3]]
]
```

### `match`

A `match` is a `Match` head over the subject followed by one `MatchCase` per
case. A `MatchCase` holds a pattern, an optional guard, and a body:

```epsil
match x {
  0 => "zero"
  _ => "other"
}
```

```json
[
  "Match",
  "x",
  ["MatchCase", 0, {"str": "zero"}],
  ["MatchCase", "_", {"str": "other"}]
]
```

A binding is written as a wildcard-prefixed symbol (`_x`), which is the
engine's pattern-matcher spelling for a capture; a rest binding uses the
triple prefix (`___rest`):

```epsil
match p {
  (x, e) => x + e
}
```

```json
["Match", "p", ["MatchCase", ["Tuple", "_x", "_e"], ["Add", "x", "e"]]]
```

```epsil
match xs {
  [first, ...rest] => first
}
```

```json
["Match", "xs", ["MatchCase", ["List", "_first", "___rest"], "first"]]
```

```epsil
match p {
  {x: px, y: py} => px + py
}
```

```json
[
  "Match",
  "p",
  [
    "MatchCase",
    [
      "Dictionary",
      ["KeyValuePair", {"str": "x"}, "_px"],
      ["KeyValuePair", {"str": "y"}, "_py"]
    ],
    ["Add", "px", "py"]
  ]
]
```

A pin becomes a `Pin` node. The parser lowers **every** non-literal pinned
expression to `Pin`, whether it names a constant or a runtime variable — it
cannot tell the two apart lexically, and only `Pin` resolution looks up the
value at match time. A pin of a literal drops the `Pin` head and matches
structurally:

```epsil
match x {
  = pi => "is-pi"
  _ => "no"
}
```

```json
[
  "Match",
  "x",
  ["MatchCase", ["Pin", "Pi"], {"str": "is-pi"}],
  ["MatchCase", "_", {"str": "no"}]
]
```

Or-alternatives become `Alternatives`, and a range pattern reuses the ordinary
`Range` head — the pattern form keys on the operator, not on how it was
written, which is why `Range(lo, hi)` and `lo..hi` mean the same thing in
pattern position:

```epsil
match x {
  0..9 | 100..109 => "in"
  _ => "out"
}
```

```json
[
  "Match",
  "x",
  [
    "MatchCase",
    ["Alternatives", ["Range", 0, 9], ["Range", 100, 109]],
    {"str": "in"}
  ],
  ["MatchCase", "_", {"str": "out"}]
]
```

`Infinity` and `-Infinity` bounds lower to the engine's infinity symbols:

```epsil
match x {
  0..Infinity => "nonnegative"
  _ => "negative"
}
```

```json
[
  "Match",
  "x",
  ["MatchCase", ["Range", 0, "PositiveInfinity"], {"str": "nonnegative"}],
  ["MatchCase", "_", {"str": "negative"}]
]
```

A guard occupies the optional middle slot of a `MatchCase`:

```epsil
match n {
  n if n > 3 => "big"
  _ => "small"
}
```

```json
[
  "Match",
  "n",
  ["MatchCase", "_n", ["Greater", "n", 3], {"str": "big"}],
  ["MatchCase", "_", {"str": "small"}]
]
```

Type and membership constraints use the same guard slot. The parser emits
`MatchesType` for `n: integer` and `Element` for `n in xs`. For `:integer`
and `in xs` it generates a distinct capture for each position. The serializer
omits those names when it recovers the constraints. An explicit guard
runs after the constraints.

```epsil
match n {
  n: integer if n > 0 => "positive integer"
  _ => "other"
}
```

```json
[
  "Match",
  "n",
  [
    "MatchCase",
    "_n",
    ["And", ["MatchesType", "n", ["TypeFrom", {"str": "integer"}]], ["Greater", "n", 0]],
    {"str": "positive integer"}
  ],
  ["MatchCase", "_", {"str": "other"}]
]
```

Because a pattern is parsed as an ordinary expression, an algebraic pattern is
just the corresponding operator with captures as operands, matched by the
engine's general pattern matcher (with the commutative matching it already uses
for `Add`/`Multiply`):

```epsil
match z {
  a + b if a > 0 => a
  _ => 0
}
```

```json
[
  "Match",
  "z",
  ["MatchCase", ["Add", "_a", "_b"], ["Greater", "a", 0], "a"],
  ["MatchCase", "_", 0]
]
```

Such patterns work when evaluating a `match`, but are not supported by
`compile()`; compiling a `match` with an operator pattern fails closed, naming
the offending pattern in the error.

Two other constructs fail closed the same way, both because the JavaScript
target cannot represent a distinction the interpreter makes. A multi-clause
function with a clause typed `infinity` or `nan` declines as a WHOLE and runs
interpreted — `g(a: infinity) = 1` beside `g(x: number) = 0` compiles to no
code at all — because complex infinity has no JavaScript value of its own to
test for, so no emitted guard could agree with the interpreter on every
argument.

Compiled arithmetic also projects a pole differently from the interpreter. At a
pole the interpreter answers the unsigned `~oo`, but compiled code answers the
IEEE `Infinity`: `x => 1/x` compiles to `(x) => 1 / x`, which at `x = 0` gives
`Infinity`, where the interpreter's `1/0` is `~oo`. The magnitude survives the
projection and the missing direction does not, so a program that distinguishes
the two must not rely on `compile()` to preserve it.

When no case matches, evaluation produces `Error("match-no-case", subject)`.
When a case has a guard, and the search for a match that the guard accepts stops
at its limit, evaluation produces `Error("match-search-limit", subject)` and
tries no later case.

### Loops and control transfer

Both loop forms lower to the engine's imperative `Loop`. `while` becomes a
`Loop` over a `Block` whose first statement breaks out when the condition
becomes false:

```epsil
while x > 0 { x }
```

```json
[
  "Loop",
  ["Block", ["If", ["Not", ["Greater", "x", 0]], ["Break"]], ["Block", "x"]]
]
```

`for x in xs { … }` puts the iteration clause in a second operand, using the
engine's `Element` operator as the iterator clause:

```epsil
for x in xs { x }
```

```json
["Loop", ["Block", "x"], ["Element", "x", "xs"]]
```

Only the loop-variable `in` introduces that clause. A second, later `in` in the
collection expression is still the ordinary `Element` infix operator:

```epsil
for x in a in b { x }
```

```json
["Loop", ["Block", "x"], ["Element", "x", ["Element", "a", "b"]]]
```

`break` and `continue` lower to the engine's `Break()` / `Continue()`
primitives, and serialize back in that call form. The rule that a `break` may
not cross a function or function literal boundary is not a style choice: the engine's
`Block` short-circuits on `Break`/`Continue` structurally, so a `Break`
returned out of a function literal body would otherwise transfer control to whatever loop
happened to be running. The engine's `Break(v)` — which makes the loop evaluate
to `v` — has no Epsil spelling yet.

### Blocks and programs

A whole source file is always a `Program`. It has no scope of its own: its
declarations stay in the caller's scope. A statement block is a nested
`Block`, with its own lexical scope. These examples show the complete parser
result, omitting source metadata:

```epsil
a
2
```

```json
["Program", "a", 2]
```

```epsil
a; 2
```

```json
["Program", "a", 2]
```

A `{ … }` that follows a keyword is a `Block`, while a bare `{ … }` is the
dictionary grammar:

```epsil
{ }
```

```json
["Program", ["Dictionary"]]
```

```epsil
if a { }
```

```json
["Program", ["If", "a", ["Block"]]]
```

```epsil
if a { if b { 1 } }
```

```json
["Program", ["If", "a", ["Block", ["If", "b", ["Block", 1]]]]]
```

`do { … }` produces the same `Block` in expression position, so a `let` bound
to a `do` block nests a `Block` inside the declaration's `value`:

```epsil
let y = do { let t = 3; t + 1 }
```

```json
["Program", ["Declare", "y", ["Dictionary", ["KeyValuePair", "value",
  ["Block", ["Declare", "t", ["Dictionary", ["KeyValuePair", "value", 3]]],
    ["Add", "t", 1]]]]]]
```

### Collections, calls, indexing and field access

```epsil
[a, b]          // ["List", "a", "b"]      — [] → ["List"]
set(a, b)       // ["set", "a", "b"]       — set() → ["set"], a call
(a, b)          // ["Tuple", "a", "b"]
a..b            // ["Range", "a", "b", 1]
```

A dictionary is a `Dictionary` of `KeyValuePair`s, and an unquoted key becomes
a string key. The empty dictionary, `{}`, lowers to `["Dictionary"]`:

```epsil
{ one: 1, two: 2 }
```

```json
["Dictionary",
  ["KeyValuePair", {"str": "one"}, 1],
  ["KeyValuePair", {"str": "two"}, 2]]
```

A shorthand entry such as `{width}` lowers to the same pair as
`{width: width}`. A computed entry `{[key]: value}` spreads a one-pair
dictionary built by `DictionaryFrom(List(Tuple(key, value)))`. Both
expressions are evaluated, including a key that is a bare symbol.

A call whose callee is a bare symbol uses that symbol as the head; any other
callee goes through `Apply`. Indexing lowers to `At`, field access to `Field`,
and a spread argument to `Spread`:

```epsil
f(x, y)       // ["f", "x", "y"]
f()           // ["f"]
f(1, ...p)    // ["f", 1, ["Spread", "p"]]
(getF())(x)   // ["Apply", ["getF"], "x"]
(a + b)(2+1)  // ["Apply", ["Add", "a", "b"], ["Add", 2, 1]]
xs[i]         // ["At", "xs", "i"]
f(x)[0]       // ["At", ["f", "x"], 0]
p.x           // ["Field", "p", "x"]
a.b.c         // ["Field", ["Field", "a", "b"], "c"]
p.x(2)        // ["Apply", ["Field", "p", "x"], 2]
```

A bare, top-level comma-separated sequence with no enclosing delimiter is a
diagnostic, not a `Sequence` literal. `Sequence` is available only as an
explicit call: `Sequence(1, 2, 3)` → `["Sequence", 1, 2, 3]`.

### Strings and LaTeX islands

An interpolated string is a `String` whose operands alternate between literal
text and the interpolated expressions:

```epsil
"The solution is {x}"
```

```json
["String", {"str": "The solution is "}, "x"]
```

The text between `$…$` delimiters is handed to an **injected** LaTeX parser,
and the expression it returns is spliced into the Epsil syntax tree at that
point, composing with its surroundings like any other primary:

```epsil
2 * $\frac{1}{2}$
```

```json
["Multiply", 2, ["Divide", 1, 2]]
```

Epsil's parser has no static dependency on the LaTeX parser: it is passed in by
the caller, the same way the engine itself injects `LatexSyntax` rather than
importing it directly. The functions that take an engine (`executeEpsil`,
`executeEpsilAsync`, `checkEpsil`, `epsilCompletions`, `epsilSignatureHelp`,
`epsilHover`, `epsilDefinition`, `epsilDebugStatements`, `epsilProgramSites`)
use the `parseLatex`
option, or else `ce.parse(latex, { form: "raw" })`: the LaTeX syntax of the
engine, with the engine-wide `ce.latexOptions` and the functions that the
engine knows when the program is parsed.

An island also knows the variables that the program binds where the island is,
when the program shows that their value is a number, a quantity or a list of
them. Such a variable followed by a parenthesis is a factor of a product:

```epsil
let A = 2
let sigma = 5
$\sigma A (2+1)$
// ➔ 30
```

The type annotation shows it (`A: number`, for a variable or a parameter), or
the values that the program gives to the variable: a literal, an arithmetic
expression, an element of a list of numbers, or a call of a function that the
program defines, or of the library, whose result is always such a value. The
variable shadows a definition of the host: with a function `g`
declared by the host, `let g = 5` then `$g(3)$` is 15.

Every other name keeps the reading that it has with no binding, where `A(2+1)`
is a call. These are the variables whose value is or can be a function, a
parameter with no type annotation, a name that a `match` pattern binds, and a
variable whose value the island cannot tell, such as `let A = L |> m` (a unit
conversion) or the result of a `match`. To multiply one of them, write
`$A \cdot (2+1)$`, or give the variable a type: `let A: quantity = L |> m`.

A variable or a parameter declared `any` can hold a function or a number. When
the program does not show which one, the evaluation reads the value: `f(2)` is
a call for a function, and a product for a number.

```epsil
function g(f: any) { $f(2)$ }
[g((x) => x + 1), g(3)]
// ➔ [3, 6]
```

A subscript on a list, a tuple or a string of the program is an index, and a
subscript on a function of the program is its argument:

```epsil
let x = [5, 6, 7]
function f(n) { n + 10 }
[$x_1$, $x_2^2$, $f_1$]
// ➔ [5, 36, 11]
```

The type annotation or the first value of the variable shows what it is: a list,
a comprehension, an arithmetic expression with a list, or a call whose result is
a list. When the program binds the name with the subscript (`let x_1 = 9`),
`$x_1$` is that name. On any other name, a subscript is a part of the name:
`$x_1$` is the symbol `x_1` when `x` is a number, or a parameter with no type
annotation. For the first element of such a parameter, write `x[1]` outside the
island, or give the parameter a type: `x: list<number>`.

A group in parentheses after the subscript is a factor when the value of the
function is a number, and an argument when it is a function: `$f_1(2)$` is
`f(1) * 2`, which is 22, and `$P_2(3)$` is 6 after
`function P(n) { x => n * x }` or `function P(n, x) { n * x }`. A power after the
group applies to the factor (`$f_1(2)^2$` is `f(1) * 2^2`, which is 44) or to
the call (`$P_2(3)^2$` is 36).

Two subscripts are a part of the name on a list and on a function too:

- a label: `$x_{\text{max}}$`, `$x_{\mathrm{max}}$` and `$x_{\max}$` are the
  symbol `x_max`. A variable of the program in `\mathrm{}` is an index;
- a number, in the body of the function itself: `x_0` is a symbol in
  `function x(t) { $x_0 + 2t$ }`.

Some LaTeX commands read as a name that is not the word of the command:
`\varepsilon` is the symbol `epsilonSymbol`, `\vartheta` is `thetaSymbol`, and
`\gamma` is `EulerGamma`. When the program binds the word of the command where
the island is (`let varepsilon = 0.8`, a parameter `gamma`), the command is that
variable. `$\varepsilon_r$` also reads the variable `varepsilon_r`, and
`$x_\varepsilon$` reads `x_varepsilon`. The same rule applies to `\varphi`
(`GoldenRatio`), to `\zeta` (`Zeta`), and to `\delta_1`, which is a Kronecker
delta unless the program binds `delta_1`, or binds `delta` to a list, a tuple, a
string or a function. After `let zeta = 0.1`, `$\zeta(2)$` is the product 0.2,
and the zeta function is `$\operatorname{Zeta}(2)$`. There are two exceptions:

- `\pi` and `\Pi` do not read a variable of the program. `\pi_1` reads the
  variable `pi_1`.
- `\varepsilon_0` and `\mu_0` are physical constants. With braces,
  `\varepsilon_{0}` reads the variable `varepsilon_0`.

A command whose word is the name of a function that a `function` statement
defines is a call: `$-\sigma(3)$` is the opposite of `sigma(3)`.

A command also reads a name that the program writes with the character of the
letter: `\theta` is `θ` after `let θ = 0.5`. `\theta_0` reads `θ₀`, and
`x_\theta` reads `x_θ`. The exceptions are the same, except that `\Pi` reads
`Π`.

- `θ` and `theta` are two symbols. The command is the one of the innermost
  scope. In the same scope, it is `theta`. A name of an earlier program of the
  session is in a scope outside the program.
- `\varepsilon` is `ε` and `\epsilon` is `ϵ`. A command reads the other
  character when the program has no name for its own. `\phi` reads `ϕ` and `φ`:
  the one of the innermost scope, and `ϕ` in the same scope. `\varphi` reads
  only `φ`.
- A name that the program uses and does not bind is read too:
  `D($\theta^2$, θ)` is `2θ`.
- The character `θ` in an island is `θ` when the program has that name. An
  island that has both `\theta` and `θ` reads the two as one name, that of the
  command, and so is `\operatorname{theta}` when `\theta` is `θ`. In a
  subscript, the character is a part of the name: `x_θ` is the variable `x_θ`.
  For the element `θ` of a list `x`, write `x_\theta`.

A `parseLatex` function that a host writes gets the text of the island only, and
does not know the variables: leave the option out to read the islands with the
engine. `parseEpsil` takes no engine. To get a tree whose islands read the same
names as a run of the program, pass `islandParser(ce)`:

```ts
import { islandParser, parseEpsil } from "@cortex-js/compute-engine/epsil";

const source = "let θ = 0.5\n$2\\theta$";
const [program] = parseEpsil(source, undefined, {
  parseLatex: islandParser(ce),
});
// The island is ["InvisibleOperator", 2, "θ"]: it reads θ, and not theta
```

`islandParser(ce)` is `undefined` for an engine of the core-only entry, which
has no LaTeX syntax.

Without a parser (`parseEpsil` with no `parseLatex`, or an engine of the
core-only entry), an island produces a `latex-parsing-unavailable` diagnostic
instead of a spliced expression.

### Symbol names and normalization

A symbol name must be a valid [MathJSON symbol](/math-json/#symbols). When
expressions are boxed for execution, symbol bindings are normalized to
[Unicode Normalization Form Canonical Composition (NFC)](http://www.macchiato.com/unicode/nfc-faq)
and stored and compared in that form. So `Å` written as **U+00C5 LATIN CAPITAL
LETTER A WITH RING ABOVE** and as **U+0041 LATIN CAPITAL LETTER A** followed by
**U+030A COMBINING RING ABOVE** are the same symbol.

The glyph aliases listed in [Naming](/epsil/naming/#glyph-aliases) are
canonicalized at the lexer, so `π` and `Pi` are indistinguishable by the time
an expression exists.

### Comparison chains

A run of the *same* relational operator lowers to a single n-ary node:

```epsil
a < b < c     // ["Less", "a", "b", "c"]
```

A *mix* of relational operators lowers to the conjunction of its links,
where adjacent links share their boundary term:

```epsil
a < b <= c    // ["And", ["Less", "a", "b"], ["LessEqual", "b", "c"]]
```

A parenthesized comparison is an operand, not a link. The engine reads a
comparison nested in another as a comparison of truth values:

```epsil
(a < b) <= c          // ["LessEqual", ["Less", "a", "b"], "c"]
(a <= 0) == (b <= 0)  // True when both conditions are true or both false
```

### Errors

A runtime problem — a type error, an out-of-domain argument, reassigning a
`const` — flows as an embedded `["Error", …]` value rather than a thrown
exception. `executeEpsil` never throws for a runtime problem; it catches the
underlying engine exception (for the handful of paths, like a `const`
reassignment, that still throw internally) and returns an `Error` value in its
place. See [Errors are values](/epsil/evaluation/#errors-are-values).

## Round-trip and serialization normalizations

`serializeEpsil` and `parseEpsil` are inverses over the MathJSON the grammar
can produce, up to a small set of documented normalizations.
A parser-produced `Program` keeps its outer `Program` when serialized and
parsed again. Serializing a standalone expression instead gives source whose
parsed result wraps that expression in `Program`; compare its first operand
when checking an expression-only round trip. Within that outer form, the
round trip is **structurally** equal after applying:

- **Number formatting** — `2`, `{num: "2"}` and `"2"` are the same number;
  the serializer emits a single canonical spelling (with `_` digit grouping),
  which re-parses to a `{num}` object.
- **`Negate` of a literal** — `["Negate", 3]` serializes to `-3` and
  `["Negate", -1]` to `1`; both re-parse as a signed `num` literal rather than
  a `Negate` node (the sign is folded into the number).
- **`Rational` → `Divide`** — `["Rational", 1, 2]` serializes to `1 / 2`.
  There is no rational literal in the grammar, so it re-parses as
  `["Divide", 1, 2]`.
- **Invisible multiply** — a binary `["Multiply", {num}, {sym}]` serializes to
  the juxtaposed form `2x` (only when the two abut and re-lex unambiguously as
  a number followed by a symbol). All other products — n-ary, number×group
  (`2(x+1)`), group×group — stay explicit `*`, because `(x+y)(3+4)` would
  otherwise re-parse as `Apply`, not `Multiply`.
- **Associativity** — the left-associative operators
  (`Add`/`Subtract`/`Multiply`/`Divide`/`And`/`Or`) re-parse into
  left-nested binary trees; a flat n-ary form and its left-nested spelling are
  the same expression.
- **`Element` spellings** — `is` and `in` produce the same `Element`
  expression, so a serialized program spells both of them `in`.
- **Library spellings** — a library name is written with its Epsil spelling
  (`sin(x)` for `["Sin", "x"]`), which `parseEpsil` alone reads as the raw
  head `sin`; the resolution pass (`resolveLibraryNames`, run by
  `executeEpsil` and the CLI) reads it back to `Sin`. A round trip through
  the parser alone is exact with `serializeEpsil(e, { libraryNames:
  "mathjson" })`.

Comments are **not** preserved by a round-trip — see
[Comments](/epsil/comments/).

`If` and `Match` have dedicated expression spellings. Other MathJSON heads that
do not have a special surface form serialize as ordinary function calls.

## Relationship to the loose math parser

Epsil is a **programming-language** syntax. The Compute Engine also ships a
*loose math parser* (`ce.parse(src, { canonical: false })`) that reads
LaTeX/ASCII-math notation. The two share a few surface forms but are **not** the
same language, and they overlap only partially. The Epsil column below shows
the statement inside its outer `Program`:

| Source     | Epsil `parseEpsil`                | Loose `ce.parse` (non-canonical)              | Agree? |
| ---------- | ----------------------------------- | --------------------------------------------- | ------ |
| `[1, 2, 3]` | `["List", 1, 2, 3]`                | `["List", 1, 2, 3]`                           | ✅ same |
| `x^2`      | `["Power", "x", 2]`                  | `["Power", "x", 2]`                            | ✅ same |
| `2**3`     | `["Power", 2, 3]`                   | math-parser artifact (`**` is not an operator) | ❌ diverge |
| `a \|> b`   | `["Pipe", "a", "b"]`               | `["Pipe", "a", "b"]`                           | ✅ same |
| `f(x, y)`  | `["f", "x", "y"]` (call)            | `["InvisibleOperator", "f", ["Delimiter", …]]` | ❌ diverge |
| `sin`      | `"sin"` (a symbol)                  | `["InvisibleOperator", "s", "i", "n"]`         | ❌ diverge |
| `2x`       | `["Multiply", 2, "x"]`             | `["InvisibleOperator", 2, "x"]`               | ❌ diverge |

The remaining divergences are intentional: in Epsil a juxtaposed name is a
single identifier (`sin` is one symbol, not `s·i·n`), `f(x, y)` is a function
call, and `**` is exponentiation. The two parsers do agree that `|>` produces
`Pipe`. Do not rely on them agreeing except on the rows marked *same*.
