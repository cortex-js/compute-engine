# A function value that reads a local of compiled code (CE-1988)

**Status: PROPOSED, waits for user approval of the decisions in section 10.**
Issue `issues/CE-1988.md` (`needs-design`). No code is written.

This note settles the five points of the issue's Decision section: how the
function value carries its bindings to the host (sections 2 and 3), that the
function value is equal by structure at each call of the outer function
(section 4), the list of references of a compile result that `run` fills
(section 5), a host that keeps the function after the call (section 3.4), and
the shader targets (section 6).

## 1. The problem

A Tycho timer callback computes a value and gives a pixel function that reads
it to a function of the host:

```
t => do { let turn = t / 10; picture.fill((x, y) => rgb255(x + turn, y, 0)) }
```

Two compilations are involved, and each one fails on `turn` today:

- **The outer compilation**, of the timer callback. It declines: the function
  value reads `turn`, a local of the compiled code, and the engine evaluates
  the function value when the host calls it, so it can read only what the
  engine holds (`engineArgument()` of `compilation/ir/lower.ts`). The callback
  then runs on the interpreter.
- **The host's compilation**, of the pixel loop that calls the function value
  it received (Tycho's `fill`, `compileRasterRow()` of
  `~/dev/tycho/src/graph-paper/notebook/drawing/raster.ts`). It puts the value
  of `turn` in the code. The value changes at each tick, so Tycho compiles the
  loop again at each tick: 8 compiles over 8 ticks and 10.9 ms a tick, against
  2 compiles and 0.85 ms when `turn` is a variable of the block (the issue's
  measurement).

The instrument `scripts/repros/2026-11-29-ce1988-local-captured-by-host-argument.mts`
prints the facts below. Run on `main` at
`555749a2b33d14f2ecf48d0efb58508d0e7b24bb`, 2026-11-29, with
`npx tsx scripts/repros/2026-11-29-ce1988-local-captured-by-host-argument.mts`.

What the interpreter does (the values that compiled code must give):

| Program | Value | Shows |
| --- | --- | --- |
| `do { let turn = t; let g = (x) => x + turn; turn = 200; hostApply(g) }`, `t = 10` | 201 | the function reads the local when it is called, not when it is made |
| `do { let turn = t; hostApply((x) => do { turn = turn + x; turn }); turn }` | 11 | a write in the function reaches the local |
| `hostApply((x) => do { t = t + x; t }); t` with `t` a parameter | 11 | the same for a parameter of the outer function |
| a host keeps two functions of one block and calls them after the outer call returned | 110, 111, 112, 112 | the local lives as long as a function that reads it, and the two functions share it |
| a host keeps the function of each pass of `for i in 1..3 { let k = i * t; … }` | 11, 22, 33 | each pass of a loop has its own locals |
| a host keeps the function of two calls of the outer function | 1, 2 | each call of the outer function has its own locals |
| the function values of two calls of the outer function | same `json`, not the same object, `isSame()` false | section 4 |

So a copy of the value at the call is wrong for a function that writes the
local and for a host that keeps the function (rows 2 and 4). One record of
the locals shared by all the calls of the outer function is wrong too (rows 5
and 6).

What compiled JavaScript does today (instrument, section B). Each of these
declines with "a function value given to a function that reads *n*, a name of
the compiled code or an input, which the engine does not hold":

- a local of the block (the witness), a parameter of the root function
  (`(t) => hostApply((x) => x + t)`), a loop variable, a parameter of a user
  function that gives the function value, an input of the compilation.

A function value held in a local (`let g = (x) => x + 1; hostApply(g)`)
declines for another reason, which this design does not change (section 11).

What a host gets when it compiles the function value that the interpreter
gave it (instrument, sections E and F):

- As the root (`compile(g)`): the value of the local is in the code
  (`1 + a0` at the first call, `2 + a0` at the second), and the name is not
  in `symbolDeps`. With `inputs: { turn: 'real' }` the code reads `_.turn`.
- As a function that a loop calls (the form of Tycho's pixel loop): the value
  is in the code and `turn` is in `symbolDeps`, also for a local that the
  block writes twice. With `inputs: { turn: 'real' }` the compilation
  declines: "the function kernelFn reads turn, which is not a parameter (a
  capture)". The GLSL target does the same.
- During an interpreted call, `ce.lookupDefinition('turn')` finds the local,
  because the activation of the block is the current scope. This is how
  Tycho sees that the value changed and compiles again.

## 2. The model: the record of a run

The interpreter already has the binding that this issue needs. A function
value keeps the *activation* of the block that made it
(`captureNestedLocals()` of `function-utils.ts`). An activation has a
*record*: a map from the definition of each local to its value in that run
(`boxed-expression/ambient-chain.ts`). The value accessors of a definition
are the getter and the setter of the local: `get value` returns
`record.get(definition)` and `set value` calls
`record.set(definition, value)`, for the record that
`activationRecordOf()` finds on the chain of the activation
(`boxed-expression/boxed-value-definition.ts`). An activation that is no
longer on the stack still serves both (row 4 of the table).

The design gives compiled code the same binding:

> Compiled code that gives a function value to the host makes a record for
> each run, and gives the host a function value that keeps it. The function
> value is the one that the interpreter makes for the same literal. The
> record holds the locals that the function value reads. The compiled code
> and the function value read and write the same record.

Everything that the engine does with a function value then needs no change:
the application of the function by the host, `isSame()`, the host's own
`compile()` of it, and the interpreter fallback.

## 3. The outer compilation (JavaScript)

### 3.1 Which names

A *captured name* is a name that the text of the function literal reads or
writes (also in a function literal inside it) and that the lowering resolves
to a parameter or a `let` local of the function being compiled: the root
function literal, or a user function that the program calls. Today each such
name declines.

The first version takes a captured name when all of these hold. Any other
case declines, as today, with a reason that names the form (section 3.5).

- It is not declared inside a loop or inside a body that is evaluated
  several times.
- The function literal is not in a body that is evaluated several times (a
  callback of `Map` or `Filter`, the body of a `Sum`). A `for` or `while`
  loop around it is accepted.
- A name that the function only reads has a type that the code can already
  give to a function of the host as an argument (`unboxable()` of
  `lower.ts`: a real, an integer, a boolean, a string, a list, a tuple or a
  record of those, a colour of one space, a mutable array).
- A name that the function writes is a `let` local of the lane `real`,
  `integer` or `boolean`. These are the lanes that the code already reloads
  for a variable of the engine (`state.get` of `print-js.ts`), except the
  colour and the array.

A function literal that captures no name is given to the host as today: the
same expression at each call, and no record.

### 3.2 The record and the function value

At the entry of a compiled function that has captured names, the code makes
the activations of that run: one for the body of the function and one for
each block between the body and a literal that captures a name. Each is
registered as the interpreter registers it (`registerCallFrame()`,
`scopeActivation()`), with a record that holds the captured names of that
scope. The parent of the first one is the parent of the body scope of the
function, so a root that is itself a function value of a block keeps reading
that block.

Where the program evaluates the function literal, the code makes the
function value over those activations, with the constructor that
`captureNestedLocals()` uses: the literal with a new body `Block` whose scope
has the activation as its parent and stands for the body scope of the
literal (`registerFunctionValueScope()`). The operands and the parameters are
the nodes of the literal. This value is the argument that the function of the
host receives. The placeholder `null` and `HostCall.values` remain for a
literal that captures nothing.

A record that compiled code made is marked (a `WeakSet` beside
`activationValues`). Section 5.4 uses the mark.

### 3.3 The compiled code reads and writes the record at each call of the host

The code keeps a captured local in a JavaScript value between two calls of
the host, as it keeps a variable of the engine that it assigns
(`refreshState()` of `lower.ts`). The interpreter can run a function value
only inside a call of the host (or an allocation of an array, which calls
the host: the same points as `refreshState()`), so these two steps give the
values of a read and a write by reference:

- **Before each call of the host, and at the return of the function**, the
  code writes to the record each captured name whose value changed since the
  last write. The value is the engine's value that the code makes for an
  argument of the host (`boxValue()` of `print-js.ts`: a machine number for
  a number).
- **After each call of the host**, the code reads from the record each
  captured name that some function literal of the compiled function writes,
  and rebinds the local. A value that is not of the lane of the local throws
  the `TypeError` that a variable of the engine throws there.

A sketch of the code for the witness (the names of the runtime entries are
not settled):

```js
(a0, _ = {}) => {
  const f0 = _SYS.frames[0]();          // the activations of this run
  const v1 = a0 / 10;
  _SYS.frame.put(f0, 0, v1);            // turn, before the call
  const v2 = _SYS.closures[0](f0);      // the function value over f0
  return _SYS.hosts[0](v2);
}
```

With `(x) => do { turn = turn + x; turn }` as the function, the call is
followed by `const v4 = _SYS.frame.get(f0, 0)`, and `turn` is `v4` after it.

One difference from a read by reference remains: when the code throws, the
record holds the values of the last call of the host before the throw. This
is the rule for a variable of the engine today (`docs/COMPILATION-MODEL.md`,
"Variables that a function assigns").

### 3.4 A host that keeps the function

Nothing more is needed:

- The record is an object of the run. It lives as long as a function value
  that keeps it, and the write at the return of the function gives it the
  last values.
- A kept function writes the record, and reads its own writes at its next
  call. Two function values of one run share the record.
- A function kept from an earlier call of the host and called during a later
  call of the same run is covered by the write before, and the read after,
  each call of the host.
- The next run of the outer function makes another record, so a function
  kept from the first run still reads the locals of the first run.

### 3.5 What declines in the first version

Each line is a decline to the interpreter, as today, and gets a
known-limitations line with its example.

- A name declared in a loop: `for i in 1..3 { tiles[i].fill((x, y) =>
  rgb255(x + i, y, 0)) }`. Each pass needs its own record (row 5 of the
  table). The extension is one record for each pass.
- A function literal in a callback of `Map` or `Filter` or in the body of a
  `Sum` that captures a name.
- A function that writes a parameter of the compiled function, or a captured
  local of another lane than `real`, `integer` or `boolean`.
- An input of the compilation (`inputs: { q: 'real' }`) read by the function
  value: no definition of the engine holds its value during the run.
- A program with a `parallel for`, and the targets `interval-js`, `glsl` and
  the `bigint` mode, which do not call the host.

## 4. The function value at each call

Each evaluation of the literal gives a new `Function` expression, as in the
interpreter. Two of them are not the same object, and `isSame()` is false for
those of two runs, because they read two records (`sameActivationRecords()`
of `boxed-expression/compare.ts`). What is the same:

- the `json`;
- the parameter nodes and the operands of the body;
- the literal that the body scope stands for
  (`functionValueTemplateOf(value.op1.localScope)`). The compiled code and
  the interpreter use the same literal node, so a value made by the code and
  one made by the interpreter for the same program match too.

So a host that keeps compiled code for a function keys it on the structure,
as Tycho does (`JSON.stringify(callback.json)`), and gives the function value
of the current call when it runs the code (section 5.3). The engine compares
the literal, not the text: two literals with the same text in two blocks are
two functions.

## 5. The references of a compile result

### 5.1 The option and the list

`compile(expr, { references: true })`. Without the option, nothing changes
(except section 5.4).

A *reference* is a name whose value the code reads at each run, where today
the value is put in the code. There are two kinds:

- `local`: a local that a function value keeps, read through a function
  value that the compilation reads: the root, or the value of a name that
  the code calls (Tycho's `kernelFn`).
- `variable`: a variable of the engine that has a value and is not a
  constant (stage D, section 8).

A name is a reference when its type is one that the target reads as an
input of the lane `real`, `integer`, `boolean` or `color`. A name of another
type is treated as today. A reference is resolved once, when the code is
compiled, to the definition that its occurrence is bound to. It is never
looked up by name at a run. The compilation declines when two references
have the same name and two definitions.

The compiler reads a reference as it reads a name of the option `symbolic`:
the value is hidden, so no analysis uses it, and the type is the type of the
definition (`docs/COMPILATION-MODEL.md`, "The scope a compilation reads").
The code is the code that `inputs` gives today (`_.turn + a0`).

The result lists the references:

```ts
type CompiledReference = {
  name: string;
  kind: 'local' | 'variable';
  /** The type that the code was compiled for. */
  type: string;
  /** The type that the code reads it as on this target: the type of the
   *  uniform on a shader target (as `FreeSymbolType.lowered`). */
  lowered: string;
};
result.references?: CompiledReference[];
```

A reference is not in `freeSymbols` (the caller does not supply it) and not
in `symbolDeps` (a new value needs no new compilation).

### 5.2 `run` fills the references

`run()` reads the value of each reference before it runs the code, checks
it, and gives it to the code as an input:

- a `variable` from its definition;
- a `local` from the record of the function value that was compiled.

The value is converted as `run()` converts a variable of `assigns`
(`readAssigned()` of `print-js.ts`): the machine number of a number, a
boolean, the colour object of a colour input.

The check: the value must be of the type of the reference (a number that is
real for `real`, an integer for `integer`, within the range of a ranged
type). When it is not, or when the name has no value, `run()` throws a
`StaleReferenceError` (a `TypeError` with the field `reference`, the name)
before it runs any code. The caller compiles again or runs the interpreter.

### 5.3 Another function value of the same literal

A host that keeps the code and receives a new function value at each call
(section 4) reads the references from that value:

```ts
result.readReferences(functionValue?): Record<string, unknown>
```

It returns the checked values, by name, as `run()` reads them. With a
function value, each `local` reference is read from the record that this
value keeps. The value must be of the literal that was compiled
(`functionValueTemplateOf()`); otherwise the call throws
`StaleReferenceError`.

`run()` does not read a reference that its inputs object gives. So:

```js
const row = compile(loop, { references: true, inputs: { y: 'integer' } });
// At each call of the host, with the function value of that call:
const refs = row.readReferences(callback);     // one read and one check
for (let y = 0; y < height; y++) row.run({ ...refs, y });
```

For a root function literal the inputs object comes after the arguments, as
today: `result.run(x, y, result.readReferences(callback))`.

A function that the host compiles and that writes a kept local declines
(the host's code has no write to the record). The host then applies the
function value on the interpreter, which writes the record.

### 5.4 Without the option

A compilation that reads a local of a record that compiled code made
(section 3.2) never puts its value in the code: with `references` it is a
reference, and without it the compilation declines and names the option. The
reason: during a call from compiled code, no scope of the engine holds the
local, so a host cannot see that the value changed. Tycho's check
(`bindingOf()` of `raster.ts`) would find no binding at each tick and would
keep a row with the value of the first tick.

A local of a record of the interpreter keeps today's rules without the
option.

## 6. The shader targets

A shader has no `run()`. With `references: true` on `glsl`, each reference
is an input of the code, which the host declares as a uniform of the type
`lowered`. The host reads the values with `readReferences(functionValue?)`
and sets the uniforms before each draw. The list and the reader are those of
JavaScript, so a host that compiles a pixel function for both targets (Tycho)
uses one list.

Only section 5 concerns the shader targets. The outer compilation of
section 3 is on JavaScript: a shader does not call the host.

## 7. What changes for Tycho

- The timer callback of the witness compiles (section 3). `fill` receives a
  function value that keeps a record, as it does from the interpreter.
- `fill` compiles its pixel loop with `references: true`, keys the row on
  the structure as today, and calls `readReferences(callback)` at each call.
  The second compile with `inputs`, `rowInputOf()`, `inputValue()` and the
  `refused` field are no longer needed for the names in `references`.
- Without that change, the row of a callback of compiled code declines
  (section 5.4), and Tycho runs the pixel function on the interpreter: right
  pixels, more time. So Tycho adopts the option in the change that takes the
  release.
- CE does not make the record the current scope during a call of the host.
  Compiled code never did this for a local, and
  `ce.lookupDefinition('turn')` finds nothing there.

## 8. Stages

Each stage is one change with its tests, and can be released alone.

| Stage | Content | Done when |
| --- | --- | --- |
| A | `references` for `local` references on JavaScript (sections 5.1 to 5.3), with the function values that the interpreter makes | With an interpreted timer callback, a host loop compiles once over 8 ticks and gives the interpreter's values at each tick |
| B | The outer compilation (section 3) and the rule of section 5.4 | The instrument prints `CE-1988: READY`; the rows of the table of section 1 that are in scope give the interpreter's values from compiled code; the code of a program that captures no name is unchanged |
| C | `references` on `glsl` (section 6) | A shader of the witness's pixel function has `turn` as a uniform, and `readReferences()` gives its value |
| D | `variable` references (section 5.1) | A host loop that reads a variable of the block compiles once, with no `inputs` given, and `run()` reads a new value |

Stage A comes first because it removes the compile at each tick while the
timer callback still runs on the interpreter, and because stage B alone
would make Tycho's rows decline (section 5.4).

Each stage reports the time of the witness (compiles and milliseconds a tick,
with Tycho's instrument for the whole path) and the cost that it adds to a
call of the host. Stage B updates `docs/COMPILATION-MODEL.md` ("Function
values", "Functions of the host", the known-limitations list) and
`compilation/ir/README.md`; stages A, C and D update "The scope a compilation
reads", the `CompilationResult` comments of `compilation/types.ts`, and the
compile guide of `~/dev/cortexjs.io/docs/compute-engine/`.

## 9. Alternatives not taken

- **A copy of the value at the call.** Wrong for a function that writes the
  local and for a host that keeps the function (section 1).
- **One record for all the runs of the compiled code.** The function value
  could then be the same object at each call, and a kept row would need no
  second function value. It is wrong for a host that keeps the function of
  two calls, and for a recursive function.
- **The host does it by hand**: accept a kept local as a name of `inputs` in
  the loop form, and add a function that reads a kept local of a function
  value. It is the smallest change to CE, and it leaves the two compiles and
  the checks in each host. The issue's Decision asks for the list.

## 10. Decisions for the user

Each line gives the choice of this note first.

1. **How the code and the function value share the local** (section 3.3).
   A record that the code writes before, and reads after, each call of the
   host. Alternative: a getter and a setter that are JavaScript closures
   over a variable of the generated code. The values are the same except
   after a throw. The closures need a mutable variable for each captured
   local in the printer, which prints single-assignment values today, and
   two closures for each local at each run. The record uses the two
   operations that exist for a variable of the engine.
2. **One record for each run of a function; a name declared in a loop
   declines** (section 3.5). Alternative: a record for each pass in the
   first version.
3. **Another function value is given to `readReferences()`, and an input of
   `run()` wins over a reference** (section 5.3). Alternatives: a method that
   returns a runner bound to the function value; the function value as a
   named input of the compilation.
4. **A stale reference throws `StaleReferenceError` from `run()` and from
   `readReferences()`** (section 5.2). Alternative: a method that returns the
   names that fail, and a `run()` that does not check.
5. **Without `references`, a local of a record of compiled code declines**
   (section 5.4). Alternative: put the value in the code, as for a record of
   the interpreter; a host that keeps the code then holds an old value with
   no way to see it.
6. **`variable` references are stage D of this issue.** Alternative: close
   CE-1988 after stage C and record stage D as a ROADMAP feature.

## 11. Not in this design

- A function value held in a local and given to the host
  (`let shade = (x, y) => …; picture.fill(shade)`). It declines today for
  any function, also one that captures nothing: "a function value that is
  not the program or the literal of a Map, a Filter or an Apply". With
  section 3.2 the function value is a run-time value of the code, so this
  decline can be removed in a separate change.
- Compiled code that calls a function value.
- A key object for a host's cache that is cheaper than the `json` text.
