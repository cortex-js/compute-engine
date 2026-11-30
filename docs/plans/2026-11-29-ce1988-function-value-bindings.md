# A function value that reads a local of compiled code (CE-1988)

**Status: APPROVED by the user 2026-11-29 (revision 2), with the recommended
choice of each decision of section 10.** Issue `issues/CE-1988.md`
(`in-progress`). Revision 2 answers the dual review of the first revision
and the user's request for a binding that allocates no memory at a run.
Stages A, B, C and D are implemented; section 12 lists where the code
differs from the text of sections 3, 5 and 6.

This note settles the five points of the issue's Decision section: how the
function value carries its bindings to the host (sections 2 and 3), that the
function value is the same at each call of the outer function (section 4),
the list of references of a compile result that `run` fills (section 5), a
host that keeps the function after the call (section 3.5), and the shader
targets (section 6).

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

| Row | Program | Value | Shows |
| --- | --- | --- | --- |
| 1 | `do { let turn = t; let g = (x) => x + turn; turn = 200; hostApply(g) }`, `t = 10` | 201 | the function reads the local when it is called, not when it is made |
| 2 | `do { let turn = t; hostApply((x) => do { turn = turn + x; turn }); turn }` | 11 | a write in the function reaches the local |
| 3 | `hostApply((x) => do { t = t + x; t }); t` with `t` a parameter | 11 | the same for a parameter of the outer function |
| 4 | a host keeps two functions of one block and calls them after the outer call returned | 110, 111, 112, 112 | the local lives as long as a function that reads it, and the two functions share it |
| 5 | a host keeps the function of each pass of `for i in 1..3 { let k = i * t; … }` | 11, 22, 33 | each pass of a loop has its own locals |
| 6 | a host keeps the function of two calls of the outer function | 1, 2 | each call of the outer function has its own locals |
| 7 | the function values of two calls of the outer function | same `json`, not the same object, `isSame()` false | section 4 |

So a copy of the value at the call is wrong for a function that writes the
local (row 2). Rows 4, 5 and 6 matter only for a host that keeps the
function: for such a host each run, and each pass of a loop, needs locals of
its own.

What compiled JavaScript does today (instrument, section B). Each of these
declines with "a function value given to a function that reads *n*, a name of
the compiled code or an input, which the engine does not hold":

- a local of the block (the witness), a parameter of the root function
  (`(t) => hostApply((x) => x + t)`), a loop variable, a parameter of a user
  function that gives the function value, an input of the compilation.

A function value held in a local (`let g = (x) => x + 1; hostApply(g)`, the
form of row 1) declines for another reason, which this design does not change
(section 11).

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

## 2. The model: a record of the locals

The interpreter already has the binding that this issue needs. A function
value keeps the *activation* of the block that made it
(`captureNestedLocals()` of `function-utils.ts`). An activation has a
*record*: a map from the definition of each local to its value
(`boxed-expression/ambient-chain.ts`). The value accessors of a definition
are the getter and the setter of the local: `get value` returns
`record.get(definition)` and `set value` calls
`record.set(definition, value)`, for the record that
`activationRecordOf()` finds on the chain of the activation
(`boxed-expression/boxed-value-definition.ts`). An activation that is no
longer on the stack still serves both (row 4).

The design gives compiled code the same binding:

> Compiled code that gives a function value to the host has a record of the
> locals that the function value reads, and gives the host a function value
> that keeps this record. The function value is the one that the interpreter
> makes for the same literal. The compiled code and the function value read
> and write the same record.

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
case declines, as today, with a reason that names the form (the complete
list is section 3.7).

- The target is plain `javascript`, and the program has no `parallel for`.
- The function literal is not in a body that is evaluated several times (a
  callback of `Map` or `Filter`, the body of a `Sum`). A `for` or `while`
  loop around it is accepted.
- A name that the function only reads is of a reference lane: `real`,
  `integer`, `boolean` or a colour of one space (a local of the inferred
  type `number` that the code holds as a real counts as `real`). The host
  that receives the function value usually compiles it, and its compilation
  can read only a local of a reference lane from the record (section 5.4);
  for another type it would decline and run the pixel function on the
  interpreter, which is much slower than today's decline of the whole
  callback.
- A name that the function writes is a `let` local of the lane `real`,
  `integer` or `boolean`. A parameter is not accepted: compiled code declines
  every assignment of a parameter today ("a write to a name that is not a
  local"), so it has no way to rebind one after a call.

A function literal that captures no name is given to the host as today: the
same expression at each call, and no record.

### 3.2 The record of compiled code

The record of compiled code is an object with the `get`, `set` and `has` of
the interpreter's record, over an array of *slots*: one slot for each
captured name, which holds the value as the code holds it (a JavaScript
number or boolean, the code's list or record).

- The compiled code reads and writes a slot directly: `f.s[0] = v1`. No
  value of the engine is made.
- `get(definition)` makes the engine's value of the slot when the interpreter
  reads the local (`boxValue()` of `print-js.ts`). `set(definition, value)`
  stores the value of the code when the interpreter writes it. These two are
  the getter and the setter of the issue's Decision, over the storage of the
  generated code.
- A store by the code that changes a slot advances what the setter of the
  definition advances: its `_writeVersion` and the `value-write` state event
  (`docs/SCOPING-MODEL.md`, "Invalidation"). The memo of the applications of
  a function value checks `_writeVersion` (`memoDepsStillValid()` of
  `function-utils.ts`). Without it a function value would give at the second
  tick the value that it memoized at the first.
- A record of compiled code is recognized by its class (`instanceof`).
  Section 5.4 uses this. There is no side table.

The activation that holds the record is registered as the interpreter
registers one (`registerCallFrame()`), and the function value is made with
the constructor that `captureNestedLocals()` uses: the literal with a new
body `Block` whose scope has the activation as its parent and stands for the
body scope of the literal (`registerFunctionValueScope()`). One record holds
the captured names of every block of the compiled function: the interpreter
finds a value by its definition, in the first record on the chain that has
it.

### 3.3 One record for the program, or one for each run

Which one depends on what the host does with the function value.

**A host that does not keep the function.** A new flag of an operator
definition, beside `invokes` and with its form
(`OperatorDefinitionFlags` of `types-definitions.ts`):

```ts
/** Whether the operator can apply a function value that it received at
 *  this position after it returned. Default: true. Code that the operator
 *  compiled from the function value with the option `references`, and that
 *  it runs at a later call with the references of the function value of
 *  that call, does not count. */
keeps: boolean | { readonly [operandIndex: number]: boolean };
```

For a function literal given at a position declared `keeps: false`, the
record, its activation and the function value are made **once, when the code
is compiled**. A run allocates nothing: it stores each captured name in its
slot before the call. The function value is the same object at each call.

The flag at a position covers a function value anywhere inside the value
given there (Tycho's `curve` gives its function inside a list).

This is sound because the function runs only inside the call, and the code
stores every captured name before each call:

- Each pass of a loop and each call of a recursive user function stores its
  own values before its own call of the host, so a name declared in a loop
  is accepted.
- A run of the code that starts while another run of the same code is inside
  a call of the host (a function of the host that runs the code that called
  it) would store over the slots of the outer run. Such a run uses the
  interpreter. `run()` keeps one flag for this.

A function value that reaches the host through a parameter of a user
function or of a protocol member
(`function fill(self: Bitmap, c: any) { figureFillRaster(self, c) }`, called
as `picture.fill(…)`) has a record for the program only when every position of the host that it
can reach is declared `keeps: false`. A wrong declaration gives wrong
values, as a wrong type of an input does.

**A host that can keep the function** (the default). The record must be one
for each run (rows 4 and 6), and for each pass of a loop when a captured name
is declared in the loop (row 5). The record, its activation and the function
value are made at each run, at the first evaluation of a capturing literal.
Section 3.6 gives the cost. This is stage E (section 8), built after stages
A to D: until then a capturing literal given at a position that can keep
declines, as today.

### 3.4 The compiled code reads and writes the record at each call of the host

Between two calls of the host, the code keeps a captured local in a
JavaScript value, as it keeps a variable of the engine that it assigns
(`refreshState()` of `lower.ts`).

- **Before each call of the host** the code stores each captured name in its
  slot. For a record of a run, also at each normal exit of the compiled
  function.
- **After each call of the host** the code reads the slot of each captured
  name that some function literal of the compiled function writes, and
  rebinds the local. A slot that holds a value of another lane (the
  interpreter wrote it) throws the `TypeError` that a variable of the engine
  throws there.

The rule that makes this a read and a write by reference: the interpreter
can run a function value only while the code is inside a runtime entry that
evaluates an expression of the engine. Today these are a call of the host
and an allocation of an array, the points of `refreshState()`. Every runtime
entry that can evaluate an expression of the engine is such a point; a test
lists the entries of `_SYS` that call the engine and fails for one that is
not registered.

A sketch of the code for the witness with a host declared `keeps: false`
(the names of the runtime entries are not settled):

```js
(a0, _ = {}) => {
  const v1 = a0 / 10;
  _SYS.frame.s[0] = v1;                     // turn, before the call
  return _SYS.hosts[0](_SYS.closures[0]);   // the function value of the program
}
```

With `(x) => do { turn = turn + x; turn }` as the function, the call is
followed by `const v4 = _SYS.frame.get(0)`, and `turn` is `v4` after it.

One difference from a read by reference remains, for a record of a run: when
the code throws, the record holds the values of the last call of the host
before the throw. This is the rule for a variable of the engine today
(`docs/COMPILATION-MODEL.md`, "Variables that a function assigns").

### 3.5 A host that keeps the function

With a record for each run (stage E), nothing more is needed:

- The record lives as long as a function value that keeps it, and the store
  at the exit of the function gives it the last values.
- A kept function writes the record, and reads its own writes at its next
  call. Two function values of one run share the record.
- A function kept from an earlier call of the host and called during a later
  call of the same run is covered by the store before, and the read after,
  each call of the host.
- The next run makes another record, so a function kept from the first run
  still reads the locals of the first run.

"A run" is each dynamic call of a compiled function that has captured names:
the root, or a user function, also one that is called twice, called in a
loop, inlined, or compiled once for each list of argument types.

### 3.6 Cost

Measured with `scripts/repros/2026-11-29-ce1988-record-cost.mts`, which makes
the objects by hand on the witness (no compiled code makes them yet). Median
of 7 runs, 2026-11-29, on a machine with a load average of 5 to 10, so the
figures are an order of magnitude and a ranking.

| What | Time |
| --- | --- |
| A compiled run with one call of the host today, the host does nothing | 2.3 µs |
| The same, the host applies the function once on the interpreter | 17.6 µs |
| One record for the program (`keeps: false`) | a store for each captured name; no allocation |
| One record for each run, slots (this note) | 1.2 µs |
| One record for each run, a `Map` of engine values and a `WeakSet` mark (revision 1 of this note) | 1.7 µs |
| One record for each run, slots and two closures for each local | 1.3 µs |
| of which the function value alone: its scope, a `Block` and a `Function` | 0.86 µs |
| One engine number (`ce.number()`) | 0.18 µs |
| One `WeakSet.add` | 0.13 µs |

A record for each run adds about half of the cost of a call of the host that
does nothing, and most of it is the function value, which every form of a
record for each run must make. The interpreter makes the same objects at
each evaluation of a literal today. Only the record for the program removes
the cost.

### 3.7 What declines in the first version

Each line is a decline to the interpreter, as today. The witness strength is
the author's estimate (`docs/ISSUE_TRACKING.md`); a `plausible?` line is for
the user to sort.

| Case | Example | Witness |
| --- | --- | --- |
| A capturing literal given at a position that can keep, until stage E | `timer(16, t => draw(circle((t, 0), 1).on("click", e => print(t))))` (Tycho's `on` and `timer` keep) | plausible |
| With stage E: a captured name declared in a loop, at a position that can keep | `for i in 1..3 { later(() => i) }` | `plausible?` |
| A captured tuple of numbers that the function only reads | `let p = (cos(t), sin(t)); picture.fill((x, y) => … p …)` | plausible (user, 2026-11-29): CE-2066 |
| A captured string, list, record or mutable array that the function only reads | `let names = ["a", "b"]; picture.fill((x, y) => … names …)` | crafted (user, 2026-11-29) |
| A function literal inside a list given to the host; it declines today also when it captures nothing | `curve([(u) => u + turn, 0, 1])` (Tycho's `curve`, `graph`, `heatmap`) | `plausible?` |
| A function that writes a captured local, given through a user function or a protocol member | `pass((x) => do { n = n + x; n })` | crafted |
| A capturing literal in a callback of `Map` or `Filter` or in the body of a `Sum` | `Map(i => hostApply((x) => x + i), L)` | crafted |
| A function that writes a parameter of the compiled function | row 3 | crafted |
| A function that writes a captured local of another lane than `real`, `integer` or `boolean` | `(x) => do { name = "b"; x }` | crafted |
| An input of the compilation read by the function value | `inputs: { q: 'real' }` | crafted |
| `parallel for`, `interval-js`, `glsl`, the `bigint` mode | | these do not call the host |

## 4. The function value at each call

At a position declared `keeps: false`, the function value is the same object
at each call.

At another position (stage E), and from the interpreter, each evaluation of
the literal gives a new `Function` expression. Two of them are not the same
object, and `isSame()` is false for those of two runs, because they read two
records (`sameActivationRecords()` of `boxed-expression/compare.ts`). What
is the same is the `json`, the nodes of the parameters and of the body, and
the literal that the body scope stands for. The compiled code and the
interpreter use the same literal node, so a value made by the code and one
made by the interpreter for the same program are of the same literal.

A host that keeps compiled code for a function needs a key that is the same
for every function value of one literal and different for two literals with
the same text. The `json` text is not such a key (Tycho's key today): two
callbacks with the same text in two cells would share one entry. So the
engine exports:

```ts
/** An object that is the same for every function value made from one
 *  function literal, to key a WeakMap. */
functionLiteralKey(value: Expression): object | undefined
```

It returns the body scope that the value stands for
(`functionValueTemplateOf()`), or the body scope of a literal that is its own
value. For a symbol that holds a function value or a function literal, it
returns the key of that value. It costs a property read and one `WeakMap` lookup, where the `json`
text costs a walk of the function.

## 5. The references of a compile result

### 5.1 The option and the list

`compile(expr, { references: true })`. Without the option, nothing changes
(except section 5.4).

A *reference* is a name whose value the code reads at each run, where today
the value is put in the code. There are two kinds:

- `local`: a local of a record that a function value keeps, read through a
  function value that the compilation reads: the root, or the value of a
  name that the code calls (Tycho's `kernelFn`). A root that is a copy of a
  function value, boxed in the body scope of that value (Tycho's
  `typedKernel`), reads the same locals: the chain of its scopes reaches
  the same record.
- `variable`: a variable of the engine that has a value, is not a constant,
  and whose definition is not held by an activation (stage D, section 8).
  It is found in every function body that the code calls. Its type is its
  declared type, or `real` when its numeric type is inferred (`let turn = 0`
  then `turn = t / 10` is one reference of type `real`).

A name is a reference when its type is one that the target reads as an
input of the lane `real`, `integer`, `boolean` or `color`. A `variable` of
another type is treated as today. A reference is resolved once, when the
code is compiled: a `variable` to its definition and to the scope that binds
it, a `local` to its definition and to its record. It is never looked up by
name in the scope that is current at a run.

The compilation declines, with a reason that names the case, when:

- the `local` references belong to more than one record (two function values
  of two runs, `g(0) + h(0)`; two called names with two records);
- two references have the same name and two definitions;
- a `local` has the name of an input of the options `inputs`, `symbolic` or
  `vars` (today's decline, "a capture"): the code reads both by that name;
- the code writes a `local` (the host's code has no write to the record; the
  host then applies the function value on the interpreter, which writes it).

A name of `inputs`, `symbolic`, `vars` or `assigns` is not a `variable`
reference: it keeps its meaning.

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
- a `local` of a record of the program (section 3.3) from its slot. The
  function value is the same at each call, so this is the current value;
- a `local` of a record of a run (a function value of the interpreter, or of
  stage E) is **not** read by `run()`: the caller gives it in the inputs
  object, from `readReferences(functionValue)` (section 5.3). The result
  holds no function value of a run. Without the value, `run()` throws
  `StaleReferenceError`.

The value is converted as `run()` converts a variable of `assigns`
(`readAssigned()` of `print-js.ts`): the machine number of a number (also of
an exact value such as `1/3` or `Sqrt(2)`), a boolean, the colour object of
a colour input (a colour of any space, read in sRGB with its alpha). A slot
of a record of compiled code is read as it is.

The check, for each reference:

- the value is of the type of the reference: a real number for `real`, an
  integer for `integer`, a value within the range for a ranged type, `True`
  or `False` for `boolean`, a colour for `color`;
- for a `variable`, the scope that bound the name when the code was compiled
  still binds it to the same definition (a variable declared again has a new
  definition, and the old one keeps its old value).

When a check fails, or the name has no value, `run()` throws a
`StaleReferenceError` (a `TypeError` with the field `reference`, the name)
before it runs any code. The caller compiles again or runs the interpreter.

### 5.3 Another function value of the same literal

```ts
result.readReferences(functionValue?): Record<string, unknown>
```

It returns the checked values, by name, as `run()` reads them. With a
function value, each `local` is read from the first record, on the chain of
the scopes that this value keeps, that holds the definition of the local.
When no record there holds it, the call throws `StaleReferenceError`. The
check is by definition, not by literal: two function values of one block
read the same locals, and a host can compile a copy of a function value and
give the value itself here. For a result with no `local`, the argument is
not read.

`run()` does not read a reference that its inputs object gives. So a host
that keeps the code:

```js
let row = rows.get(functionLiteralKey(callback));       // a WeakMap
row ??= compile(loop, { references: true, inputs: { y: 'integer' } });
// At each call of the host, with the function value of that call:
const refs = row.readReferences(callback);     // one read and one check
for (let y = 0; y < height; y++) row.run({ ...refs, y });
```

For a root function literal the inputs object comes after the arguments, as
today: `result.run(x, y, result.readReferences(callback))`.

### 5.4 Without the option, and other types

A compilation that reads a local of a record of compiled code never puts its
value in the code:

- with `references`, a local of a reference lane is a reference;
- without the option, or for a local of another lane (a string, a list, a
  record), the compilation declines, and the reason names the option or the
  type.

The reason: during a call from compiled code, no scope of the engine holds
the local, so a host cannot see that the value changed. Tycho's check
(`bindingOf()` of `raster.ts`) would find no binding at each tick and would
keep a row with the value of the first tick. The host that gets a decline
applies the function value on the interpreter, which reads every type.

A local of a record of the interpreter keeps today's rules without the
option.

### 5.5 The other functions of a result

A result with references has `run` and `readReferences` only: it has no
`broadcast`, `broadcastAsync` or `runAsync`, and it is not `shippable`. Code
that is stored and loaded (`load()`) reads no engine: each reference is an
input that the caller gives.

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

- Tycho declares `keeps: false` on each function of the host that applies a
  function argument only before it returns: `figureFillRaster` and
  `figureMapRaster` (the function at operand 1), `figureCurveLines` and
  `figureBitmapRaster` (the function inside a list at operand 0). They
  compute every row before they return (tycho-e5, 2026-11-29); the row and
  the shader that Tycho keeps are compiled code, run at the next call with
  the references of that call. The timer callback of the witness then
  compiles whole (section 3), with no allocation at a tick; today Tycho's
  `splitCallback` gives up on it and it runs interpreted.
- Tycho's `fill` and `map` refuse a pixel function whose type declares an
  effect (`assertRasterKernel`), so the function value of compiled code has
  the type of the interpreter's value.
- `fill` compiles its pixel loop with `references: true`, keys the row with
  `functionLiteralKey(callback)` and calls `readReferences(callback)` at
  each call. The second compile with `inputs`, `rowInputOf()`,
  `inputValue()` and the `refused` field are no longer needed for the names
  in `references`.
- Without that change, the row of a callback of compiled code declines
  (section 5.4), and Tycho runs the pixel function on the interpreter: right
  pixels, and seconds for a tick where a compile at each tick costs about
  10 ms today. So the Tycho change is a blocking item of the adoption of the
  release, and the CHANGELOG entry says so.
- Tycho compiles the row on JavaScript and the kernel on GLSL. The two lists
  of references are not guaranteed to be the same: it calls
  `readReferences()` on each result.
- CE does not make the record the current scope during a call of the host.
  Compiled code never did this for a local, and
  `ce.lookupDefinition('turn')` finds nothing there.
- Two functions of Tycho's host keep a function argument: `figureTimer`
  (`timer(ms, f)`) and `figureOn` (`shape.on(name, handler)`), which a tick
  can call. They are the hosts of stage E (tycho-e5, 2026-11-29).

## 8. Stages

Each stage is one change with its tests, and can be released alone.

| Stage | Content | Done when |
| --- | --- | --- |
| A | `references` for `local` references on JavaScript (sections 5.1 to 5.3, 5.5) with the function values that the interpreter makes; `functionLiteralKey()` | With an interpreted timer callback, a host loop compiles once over 8 ticks and gives the interpreter's values at each tick; each decline of 5.1 has a test; a `run()` without the value of a `local` throws |
| B | The flag `keeps`; the outer compilation with a record for the program (sections 3.1 to 3.4); the rule of section 5.4 | Listed below |
| C | `references` on `glsl` (section 6) | A shader of the witness's pixel function has `turn` as a uniform, and `readReferences()` gives its value |
| D | `variable` references (section 5.1) | A host loop that reads a variable of the block compiles once, with no `inputs` given, and `run()` reads a new value; a variable declared again throws `StaleReferenceError` |
| E | The outer compilation with a record for each run (sections 3.3, 3.5) | Rows 4 and 6 give the interpreter's values from compiled code; a user function called twice whose function values the host keeps gives two records |

Stage B is done when, with a host declared `keeps: false`:

- the instrument prints `CE-1988: READY`, and the witness gives the
  interpreter's values over 8 ticks with one compile of the host loop;
- row 2 gives 11; a parameter of the root, a loop variable and a parameter
  of a user function give the interpreter's values; the same function value
  applied with the same argument at two ticks gives two values (the memo);
- a run that starts inside a call of the host gives the interpreter's value;
- each case of section 3.7 declines with a reason that names it; row 3 and a
  position that can keep among them;
- the test of section 3.4 lists the runtime entries that call the engine;
- the code of a program that captures no name is unchanged, and a run of the
  witness allocates no object of the engine (measured).

Stage A comes first because it removes the compile at each tick while the
timer callback still runs on the interpreter, and because stage B alone
would make Tycho's rows decline (section 5.4).

Each stage reports the time of the witness (compiles and milliseconds a
tick, with Tycho's instrument for the whole path) and the cost that it adds
to a call of the host. Stages B and E update `docs/COMPILATION-MODEL.md`
("Function values", "Functions of the host", the known-limitations list),
`compilation/ir/README.md` and `docs/EFFECTS-MODEL.md` (the flag). Stages A,
C and D update "The scope a compilation reads" and the `CompilationResult`
comments of `compilation/types.ts`. Every stage updates the compile guide of
`~/dev/cortexjs.io/docs/compute-engine/`.

## 9. Alternatives not taken

- **A copy of the value at the call.** Wrong for a function that writes the
  local (row 2).
- **One record for the program for every host.** Wrong for a host that keeps
  the function of two calls (row 6). It is the design of section 3.3 for a
  host that declares that it does not keep.
- **A getter and a setter that are JavaScript closures over a variable of
  the generated code.** The interpreter still needs a record and a function
  value, so the closures are added to them (section 3.6), and the printer
  would need a mutable variable for each captured local, where it prints
  single-assignment values today.
- **The host does it by hand**: accept a kept local as a name of `inputs` in
  the loop form, and add a function that reads a kept local of a function
  value. It is the smallest change to CE, and it leaves the two compiles and
  the checks in each host. The issue's Decision asks for the list.

## 10. Decisions for the user

Each line gives the choice of this note first.

1. **The form of the binding** (sections 3.2 and 3.4). A record of slots
   that the code stores before, and reads after, each call of the host. This
   replaces the mechanism that the issue's Decision names, "a getter and a
   setter over the local of the generated code", by closures. The `get` and
   `set` of the record are that getter and setter for the interpreter. The
   values are the same, except after a throw for a record of a run; the
   equality rests on the rule of section 3.4. The closures allocate more
   and need more of the printer (sections 3.6 and 9).
2. **The flag `keeps`, and one record for the program at a position that
   does not keep** (section 3.3): no allocation at a run. Alternative: no
   flag, and a record for each run for every host (1.2 µs a run, measured by
   hand).
3. **A host that can keep is stage E, built when Tycho names such a host**
   (section 7); until then the case declines. Tycho named `timer` and `on`
   on 2026-11-29. Stage E was then dropped for now (user, 2026-11-29): see
   section 12. Alternatives: build stage E
   with stage B; or with stage E, also a record for each pass of a loop.
4. **Another function value is given to `readReferences()`, and an input of
   `run()` wins over a reference** (section 5.3). Alternatives: a method that
   returns a runner bound to the function value; the function value as a
   named input of the compilation.
5. **`run()` does not read a `local` of a record of a run; it throws when
   the caller did not give it** (section 5.2). Alternative: `run()` reads the
   record of the function value that was compiled, which is an old value for
   a host that keeps the code and forgets the call.
6. **A stale reference throws `StaleReferenceError`** (section 5.2).
   Alternative: a method that returns the names that fail, and a `run()` that
   does not check.
7. **A local of a record of compiled code is never put in the host's code**
   (section 5.4). Alternative: put the value in the code, as for a record of
   the interpreter; a host that keeps the code then holds an old value with
   no way to see it.
8. **`variable` references are stage D of this issue.** Alternative: close
   CE-1988 after stage C and record stage D as a ROADMAP feature.

## 11. Not in this design

- A function value held in a local and given to the host
  (`let shade = (x, y) => …; picture.fill(shade)`, the form of row 1;
  `plausible?`). It declines today for any function, also one that captures
  nothing: "a function value that is not the program or the literal of a
  Map, a Filter or an Apply". With section 3.2 the function value is a
  run-time value of the code, so this decline can be removed in a separate
  change.
- Compiled code that calls a function value.
- The side tables of `ambient-chain.ts` (three `WeakMap` entries for each
  function value, in the interpreter and in stage E) as fields of the scope
  object: a change of the interpreter, with its own measurement.

## 12. As implemented (stages A, B, C and D, 2026-11-29)

Where the code differs from the text above, the code and
`docs/COMPILATION-MODEL.md` ("Function values", "The scope a compilation
reads") are right.

- **Section 3.3, a run inside a call of the host.** A run of the code that
  starts while another run is inside a call of the host uses another
  instance of the code, with its own record and function values, made at
  the first run at that depth. It does not use the interpreter. The values
  are the same.
- **Section 3.4, the points of store and read.** The code stores the
  captured names before the call of the host that receives the literal, and
  reads back after that call the names that a literal writes. It does not
  store at every call of the host nor at an allocation: at a position that
  does not keep, the function runs only inside the call that received it.
  The spellings are `_SYS.slots.store(k, v)` and `_SYS.slots.read(k)`.
- **Section 3.2.** One record for the program, and one activation and one
  function value for each capturing literal.
- **Section 3.1, where a captured name is read.** A captured name is read
  or written only in the text of the function literal. A literal that
  calls, directly or through the functions it calls, a function whose body
  reads or writes a name of the compiled code declines. So does a capturing
  literal in a user function that is on a cycle of calls: the record holds
  one value of each local, and the function could be entered again before
  the host applies the literal.
- **Section 3.3, a function that the function value makes.** A function
  that the function value makes while the host applies it, and that another
  host keeps, reads the one record later. `keeps: false` also declares that
  this does not happen; it is a known-limitations line (crafted).
- **Section 5.1, how a reference is compiled.** The lowering reads a
  reference by its definition, as an input of the type of the reference,
  and declines every other free name whose definition is a local of a
  record. So a local that the search of the expression misses gives a
  decline, never a value in the code. The values of every local on the
  chain of the function value are hidden during the compilation, so that an
  expression that reads only references (`i * t`, `sin(turn)`) is not
  computed when the host compiles during an interpreted call.
- **Section 5.1, with the option every local is a reference or the
  compilation declines.** The value of a local of a record is never put in
  the code, in the root form and in the loop form. A local of another type
  (a list, a string, a tuple), a function held by a local, and a local read
  through another function that the function value calls decline. After a
  decline the host compiles without the option, which gives the behaviour
  of before (the value in the code, the name in `symbolDeps`).
- **Section 5.1, one function value.** A reference is read only in the text
  of one function value: the root, when it is a function value or a copy
  boxed in the body scope of one, or the one function value that is the
  value of a name that the text of the root reads. The locals of one
  function value can be in several records (a local of a block and a
  variable of a loop inside it). A local of the call in progress that the
  text of the host's own loop reads declines.
- **Section 5.3, the check of the function value.** `readReferences(fv)`
  reads each local by its definition, and it also checks the literal, as
  the first text of this section said: `fv` is a value of the literal
  through whose body scope the compiled function reads its records, or a
  copy boxed in the body scope of such a value. Otherwise it throws
  `StaleReferenceError`. The definition alone is not enough: a function
  value of another literal can hold the same definition in another record.
- **Section 5.1, the type of a reference.** A local of the inferred type
  `number` whose value is real when the code is compiled is a `real`
  reference; a later value that is not a finite real number fails the check
  of `readReferences()`.
- **Section 5.2.** `run()` never reads a `local` itself, also for a record
  of the program: the caller gives every reference in the inputs object,
  from `readReferences(functionValue)`. `readReferences()` with no argument
  throws for a result with a `local`.
- **Section 5.5.** The result also has no `batch`, `willUsePool`,
  `entryPlan`, `broadcastOutputs` or `willParallelize`.
- **Section 6, the shader target.** On `glsl` the option gives the same
  list, with the GLSL type of each uniform in `lowered` (`float`, `bool`,
  `vec4`). `readReferences()` gives a colour as the array of its sRGB
  channels and its alpha, the value of the `vec4`. A function literal as the
  root does not compile on `glsl` (as before), so the host compiles a call
  of the function value. Another target declines when it finds a reference.
- **Sections 5.1 and 5.2, a `variable` reference (stage D).** The
  candidates are the names that a first compilation lists in `symbolDeps`:
  a variable of the engine that is not a constant, whose value no record
  holds, of a reference lane, and whose value depends on no other name (a
  variable that holds a formula stays in the code). The code is compiled a second time with them
  as inputs of the option `inputs`, the mechanism that a host used by hand
  before; when the second compilation declines, the first stands. The type
  is the declared type, and `real` for a numeric type that the value gave
  or a wider type that holds a real number. `run()` reads each one from its
  definition unless the inputs object gives it. A variable of a block that
  an activation holds is not a `variable` reference.
- **Stage E is dropped for now (user, 2026-11-29).** Tycho's two hosts that keep a function take it
  inside a list (`figureTimer(listFrom(args))`,
  `figureOn([handlers, name, handler, kind])`), and a function literal
  inside a list given to the host declines today for another reason
  (section 11, first item). So the witness of stage E does not reach it:
  the decline of the list comes first.
