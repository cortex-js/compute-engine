# CE-1255.3: a compiled run of an Epsil program, statement by statement

**Status:** APPROVED by the user on 2026-12-01, after a review by tycho-desk
the same day (its findings are in sections 3, 4, 5, 7, 8 and 9). Work
started 2026-12-01; this note replaces the ROADMAP entry CE-1255, whose last
piece this is. Still open from that entry: the comparison of
`epsilProgramSites()` with Tycho's prelude walker
([`2026-11-19-program-sites.md`](2026-11-19-program-sites.md), "Checks before
adoption"), which Tycho runs before it replaces its walker.

**Scope:** a mode of `executeEpsil()` and `executeEpsilAsync()` in which each
top-level statement of a program runs as compiled JavaScript when it compiles
and in the interpreter when it does not, and the result that both modes
return. It is the runner that Tycho's plot prelude implements by hand today
(`~/dev/tycho/src/plot-core/prelude-runner.ts`, 3,145 lines). The record of
the earlier discussion is section 5 of
[`2026-11-12-program-operator-spec.md`](2026-11-12-program-operator-spec.md).

## 1. What Tycho does today, and what moves to CE

Tycho's prelude runner walks the top-level statements of a program, runs
each value statement compiled when it can (`compileValueStatement`), falls
back to the interpreter for that statement when the compile declines, keeps
the values between statements as JavaScript ("carriers", `prelude-runner.ts`
about lines 1281 to 1540), and reports the route and the time of each
statement. It also holds Tycho's own rules for what a prelude may contain.

tycho-desk's estimate (2026-11-30, from the layout of the functions, not a
measured diff): about 1,300 to 1,400 lines go when CE runs the statements and
carries the values; about 640 more if `epsilProgramSites()` replaces Tycho's
scope walker; about 1,100 stay, because they are Tycho's policy (size cap,
reserved names, self-containment, the rules of function bodies, the
diagnostics it refines, `throwawayCheck`). CE does not take that policy
over.

## 2. Decisions (approved)

The user approved these on 2026-11-12 (as reported by tycho-desk) and
confirmed them on 2026-11-30 and 2026-12-01:

- **D1. Two modes, chosen by the host.** `interpret` runs as `executeEpsil()`
  does today, with exact values: `const t = 1/3` is the rational `1/3`.
  `compile` runs each statement that compiles as JavaScript, and its numbers
  are floating point: `const t = 1/3` is `0.333…`. A third value,
  `compile-only`, fails on a decline instead of falling back; it is for
  tests. No analysis of the kind of a value chooses the mode.
- **D2. The only fallback is a decline.** In the `compile` mode a statement
  that the compiler declines runs in the interpreter, and the next statement
  is compiled again. Every numeric result of the `compile` mode is floating
  point, also the result of a statement that ran in the interpreter: its value
  is approximated (`N()`) before it is bound. So the type of a name does not
  depend on the route of its statement. (Confirmed by the user 2026-12-01.)
- **D3. The route depends on the program and its types only,** not on load,
  timing or workers. So a statement that exceeds the iteration budget is an
  error, not a fallback.
- **D4. Options of `executeEpsil()`, not a new entry point** (user,
  2026-12-01). The runner adds options and result fields to `executeEpsil()`
  and `executeEpsilAsync()`. A single expression is a program of one
  statement, so no other entry point is needed for it later.
- **D5. Tycho's use.** The plot prelude always runs in the `compile` mode. A
  notebook cell has a mode of its own, `interpret` by default. The cells of a
  section share a scope, so the values of earlier cells are inputs of a later
  cell's program. Stepping in the debugger uses the interpreter.
- **D6. Budget or pool, chosen by the host** (tycho-desk, 2026-11-30). A
  statement runs either with an iteration budget, in order, or with its
  parallel loops on the worker pool and no budget, limited by time only. A
  budget that the pool honours is not needed. Tycho's prelude worker runs
  with no budget and is ended by its page at a deadline; the main-thread run
  of a bare `<math-plot>` element, which has no pool, uses the budget.

## 3. The interface

```ts
interface ExecuteEpsilOptions {
  // … the options of today (url, parseLatex, onStatement,
  // statementTimeLimitMs, resolveImport, …)

  /** `interpret` (default), `compile`, or `compile-only` (section 2, D1). */
  mode?: 'interpret' | 'compile' | 'compile-only';

  /** Compiled statements only: the number of loop passes that ONE compiled
   * statement may make (the `iterationBudget` of `compile()`, given to each
   * statement). Over it, the statement is an error (`iteration-budget`) and
   * the run stops. Absent or `Infinity`: the code counts no pass. Excludes
   * `parallel`. Interpreted statements are bounded by the time limits. */
  iterationBudget?: number;

  /** `executeEpsilAsync()` only: run the parallel loops of compiled
   * statements on `ce.workers`. Excludes `iterationBudget`. */
  parallel?: boolean;

  /** A time limit for the whole run, in milliseconds, beside the limit of
   * each statement of today (`statementTimeLimitMs`). */
  timeLimitMs?: number;
}

interface ExecuteEpsilResult {
  // … the fields of today (value, diagnostics, valueRange, …)

  /** Each top-level name that the program defines or assigns, in the order
   * of its first definition, with its value after the run and its static
   * type. Present in both modes. A name the program only reads from the
   * scope around it (a slider of a notebook) is not listed. */
  values: EpsilTopValue[];

  /** Each top-level function that the program defines, for a host that
   * declares it again on another engine. Present in both modes. */
  functions: EpsilTopFunction[];

  /** One report per top-level statement that ran, in source order. Present
   * in both modes. */
  statements: EpsilStatementReport[];
}

interface EpsilTopValue {
  name: string;
  /** The static type of the name after its defining statement. Under D2, a
   * value of the `compile` mode that `N()` approximated has its float type
   * (`real`, not `rational`). `type.toString()` serializes it. */
  type: BoxedType;
  /** `true` for a `const`. */
  constant: boolean;
  /** The type annotation of the `let` or `const`, as written, if any. */
  declaredType?: string;
  /** The route of the last statement that wrote the name. */
  route: 'compiled' | 'interpreted';
  /** The value as an engine expression. In the `compile` mode a value that
   * a compiled statement made is kept as JavaScript and boxed on the first
   * read of this field. */
  readonly expression: Expression;
  /** The JavaScript value when the last statement that wrote the name ran
   * compiled; `undefined` otherwise. A host that passes the value to its own
   * compiled code reads it here and pays no conversion. */
  readonly js?: unknown;
}

interface EpsilTopFunction {
  name: string;
  /** One entry per clause (an overload set has several), each the canonical
   * `DefineFunction` MathJSON with all its operands, the attribute
   * dictionary of a `hold` function included. */
  clauses: MathJsonExpression[];
}

interface EpsilStatementReport {
  range: [start: number, end: number];
  route: 'compiled' | 'interpreted' | 'declaration';
  /** The top-level names the statement declares or assigns. */
  names: string[];
  /** Why a statement of the `compile` mode ran in the interpreter: the code
   * and the message of the decline, or one of the codes of section 4.4
   * (`symbolic-input`, `unknown-input-type`, `stale-read`), naming the input
   * when there is one. */
  declined?: { code: string; message: string; input?: string };
  /** Milliseconds: compile, run, and conversion of values at the boundary. */
  time: { compile?: number; run: number; convert?: number };
  /** The parallel loops that ran on the pool (`runAsync()`'s `onLoop`). */
  loops?: ParallelLoopReport[];
  /** Warnings of the compile (`CompilationResult.warnings`), such as the
   * seeded draw. */
  warnings?: Diagnostic[];
}
```

The names are proposals; the shapes are what Tycho reads (tycho-desk,
2026-11-30 and its review of 2026-12-01): MathJSON, a type, the constness,
the annotation and the route of each top-level value, and the clauses of
each function, for the replay on another engine (`prelude-replay.ts`,
`document-ce-manager.ts`); the JavaScript values, for its own compiled code
(the length of a list, which Tycho caps, is `js.length`); the names of each
statement (`PreludeStatementRun.names`).

**The scope after the run.** In both modes each top-level name is bound in
the scope the program ran in when the run ends, so `ce.box(name).evaluate()`
gives its value (boxed on that read in the `compile` mode). A notebook shares
the values of a section through that scope, not through `values`.

## 4. The run

### 4.1 Statements and their kinds

The run walks the top-level statements of the `Program` in source order, as
`executeEpsil()` does (functions first, then values in order: the rules of
the `Program` operator, `2026-11-12-program-operator-spec.md`, section 2).
Each statement is one of:

- **a declaration**: a `function`, `type`, `protocol`, conformance, `import`
  or `export`. It runs as today in both modes (route `declaration`). A
  function is compiled when a compiled statement calls it, as part of that
  statement.
- **a value statement**: any other statement (`let`, `const`, an
  assignment, an expression). In the `compile` mode it is one compile unit.

The order is the same in both modes. Tycho's runner moves a `const` with a
literal value before the functions, because its "functions first" order made
the engine refuse a default parameter that names the constant
(`function f(k = c)`). The `Program` operator needs no such move: with
`const c = 2` written before `function f(k = c) { k + 1 }`, `f()` gives `3`
(checked 2026-12-01 with `executeEpsil()`); with the function written first,
the default is refused (`expected-a-literal-default`), in both modes. Tycho's
runner accepts that second order, so a prelude written that way would fail
under the runner. **Decision D7 (user, 2026-12-01): a default parameter may
name a top-level `const` with a literal value (a number, a string, a boolean,
`[]`, `{}`) declared anywhere in the same program.** The check of the default
treats it as a constant, and the default is that literal value, so a call
made before the `const` statement runs gets it too. The order of the run
does not change, and a read of a top-level name before its declaration stays
an error (user decision 2026-11-12, `2026-11-11-bound-once-spec.md`, after
D9). Not chosen: running literal constants before the functions, as Tycho's
runner does, which would reverse that decision; keeping the error. The rule
belongs to the `Program` operator, so it holds in both modes and in
`executeEpsil()` today (work item W0).

### 4.2 The inputs and outputs of a value statement

From `epsilProgramSites()` (CE-1255.2), which gives for each statement the
top-level bindings it reads, defines and writes, function bodies included:

- **inputs**: the top-level names the statement reads, and the top-level
  names read by the functions it calls, transitively (the reads of the
  `function` statements it calls, through the statement graph);
- **outputs**: the names the statement defines (`let`, `const`) and the
  earlier top-level names it assigns. An assignment to a name that an
  earlier statement defined is a result that the run writes back.

The sites are those of the source: a library function that reads a variable
of the engine adds a dependency with no site (`program-sites.ts`). Such a
variable is not a top-level name of the program, so it does not change the
inputs; compiled code reads it as `compile()` does today.

### 4.3 A compiled statement

1. Each input is given to the compiled code with its static type and no
   value in a pushed scope, and its value is passed at run time. A list
   input is always an argument: Tycho measured that folding a bound list
   value into the code made one compile 13.6 ms against 1.6 ms (CE 0.182.0;
   `prelude-runner.ts`, comment of `compileValueStatement`). A scalar input
   declared `const` may be folded; the implementation chooses, and the value
   is the same within the compile contract.
   An input whose value is `NaN` or `±Infinity` is declared with a type that
   admits it, so the compiled code never assumes a finite value.
2. The statement is compiled with `compile()` on the JavaScript target, with
   `fallback: false`, and the code returns its outputs. When a compile with
   list arguments fails in a way the arguments can cause (the statement does
   not box, the compile declines or throws, the result does not match its
   static type), the statement is compiled again with those lists bound as
   values, as Tycho's runner does (`afterArguments`): the arguments never
   send a statement to the interpreter. Any other decline sends it there
   (4.4).
3. The code runs with `run()`, or `runAsync()` with `parallel`. Its outputs
   are stored as JavaScript values with their static types. Values are
   checked at the boundary against their static type as `compile()`'s entry
   plan does; a value outside its type is a decline of that statement, not a
   wrong value. A value typed `number` that may be complex must be a real
   JavaScript number: a complex value declines, and is never read as wrong
   reals.
4. The type of an output that the statement assigns is the static type of
   the name (bound once), not the type of the assigned expression:
   `L = fill(…, L)` where `fill` has no result type keeps the type of `L`,
   and the boundary check of step 3 applies.

The results are within the compile contract (agreement within `1e-12`
relative with the interpreter followed by `N()`, section 2 of
`2026-11-12-js-route-course-correction.md`), not the bits of an interpreted
run.

### 4.4 An interpreted statement in the `compile` mode

A statement runs in the interpreter when the compiler declines it, when an
output has a static type with no compiled form, or in these cases, each
reported with its code and the input it names:

- `symbolic-input`: it reads an input that has no value (a free name);
- `unknown-input-type`: it reads an input whose static type is not settled
  (4.5);
- `stale-read`: it assigns a top-level name that a function it calls reads
  (`for j in 1..3 { s = s + f(1) }`, with `f` reading `s`). The compiled
  statement works on a local copy of `s` and writes it back at the end, so
  `f` would read the old value at each pass. The simple, sound rule is to
  decline; letting the compiled `f` read the local is a later improvement.

Before it runs, each input
that a compiled statement left as JavaScript is boxed. After it runs, each
output is approximated (`N()`, D2) and bound. The next statement is compiled
again.

### 4.5 Types

Each top-level name has one static type after its defining statement
(bound-once spec, step 1). A name whose type is not settled (`unknown`, a
union of shapes) is not an error: the statements that read it run in the
interpreter. A statement that assigns a name a value of another type is the
static error of today, in both modes.

### 4.6 Values between statements

A value that a compiled statement made stays JavaScript while compiled
statements read it, and is boxed when an interpreted statement reads it or
when the host reads `EpsilTopValue.expression`. A boxed value is kept, so it
is boxed once. Tycho pays the conversion twice today on lists of several
hundred thousand elements.

## 5. Limits

- **The iteration budget** applies to each compiled statement, as Tycho's
  runner does (`PreludeRunOptions.iterationBudget`, 1e8 per statement): it is
  the `iterationBudget` of `compile()`, so no reader of the pass counter is
  needed. With no budget, or `Infinity`, the code counts no pass.
- **The pool.** A loop compiled with `iterationBudget` never runs on the pool
  (`compilation/pool-loop.ts`, reason `iteration-budget`). With D6 the host
  chooses one or the other, so no change to the pool is needed.
- **Time.** `statementTimeLimitMs` keeps its meaning. `timeLimitMs` bounds
  the whole run (Tycho runs a whole prelude under one span, `runEvalSpan`).
  A compiled statement is checked between statements and inside its loops
  where `compile()` already checks a deadline.

## 6. Errors and diagnostics

- A statement that fails gives every diagnostic it has, with source ranges,
  as `executeEpsil()` does today.
- A statement that reads a name whose statement failed gives one diagnostic,
  `depends-on-failed`, naming that statement, not the cascade of errors of
  today (Tycho's request, `2026-11-12-program-operator-spec.md`, section 5).
- In the `compile` mode, after an error the run continues with the
  statements that do not depend on the failed one, as the interpreter does.
  An exceeded budget or time limit stops the run.
- A read through a call of a name defined by a later statement
  (`issues/CE-1007.md`) is refused in both modes by the rule of the `Program`
  operator once CE-1007 is fixed; the runner adds nothing for it.

## 7. Effects, debugging and callbacks

- `print` and the other effects of an interpreted statement are captured as
  today (`ce.withEffects`). A compiled statement with an effect that compiled
  code does not run declines, and runs in the interpreter.
- With `debug` hooks (`executeEpsilAsync()`), the run uses the `interpret`
  mode, whatever `mode` says (D5).
- A function value called later by a timer or an event handler
  (`applyEpsilAsync()`) is out of scope: the run does not change how it is
  called. (Tycho's notebook splits a timer callback into compiled pieces
  itself, `splitCallback` in `ce-notebook-evaluator.ts`.)
- A random draw in a compiled statement follows the compile contract (a
  seeded draw gives the warning of the compile, reported in `warnings`).

## 8. Work

- **W0.** D7: the check of a default parameter
  (`isConstantSymbolDefault()`, `src/compute-engine/function-utils.ts`, near
  line 1300) accepts a top-level literal `const` of the same program declared
  later, and the default is its literal value. Independent of the runner; it
  can land first.
- **W1.** The options and the result fields of section 3, with `values` and
  `statements` filled in the `interpret` mode.
- **W2.** The `compile` mode: inputs and outputs (4.2), the compiled
  statement (4.3), the fallback (4.4), the values between statements (4.6),
  the boundary conversion from a static type (the "static type to boxing
  recipe" that the compiler session asked for).
- **W3.** The `functions` field, the binding of the values in the scope
  after the run (section 3), and the decline codes of 4.4.
- **W4.** `depends-on-failed` (6).
- **W5.** Tests: each kind of statement in both modes; a decline in the
  middle of a program; a statement reading a free name; a budget exceeded;
  the pool route under `executeEpsilAsync()`; the values of `compile` against
  `interpret` followed by `N()`, within `1e-12` relative.
- **W6.** Documentation: the Epsil guide and `executeEpsil()`'s reference;
  the CHANGELOG.

**Acceptance** (agreed with tycho-desk, 2026-12-01), measured by Tycho on its
corpus of preludes before it deletes code, with a CE build of W1 and W2:

- values within `1e-12` relative of Tycho's runner;
- the same route for each statement, except a named class or a stated reason.
  One class is expected: a statement whose value is an exact fraction, which
  Tycho's runner sends to the interpreter, compiles under D2 and gives a
  float;
- time: the corpus total no slower, and no single prelude more than 10%
  slower (median of 5 runs, same machine), on both paths: the synchronous
  path with a budget (a bare `<math-plot>` element) and
  `executeEpsilAsync()` with `parallel` (the prelude worker).

The prelude stops at its first failing statement today, so it reads only the
first error; continuing after an error (section 6) costs it nothing.

## 9. Points settled in the review (tycho-desk, 2026-12-01)

- **O1.** `values` lists only the names the program defines or assigns, not
  the names it reads from the scope around it.
- **O2.** A function is compiled with each statement that calls it, not once
  ahead, in the first version; Tycho does the same today. The timing of the
  acceptance shows whether it matters.
- **O3.** An input of a cell whose type is not settled makes the statements
  that read it interpreted, with the decline code `unknown-input-type` naming
  the input, so the notebook can show why the cell ran interpreted.

## 10. As implemented (2026-12-01)

W0 `c1f6d2c091865414a2992bbb3004ac22029cbb36`; W1, W3 and W4
`19707fb314b409d143cf205d161a77331f28fd96` and
`bdf3752840e57a799d4f5f8bbfc1a9c9ad0e9cb1`; W2
`31e23c24c8417f39f8711486c21c64ef0c289e61`. Differences from the sections
above:

- `depends-on-failed` fires only when every failure of the statement comes
  from a failed statement; a statement with an error of its own keeps its
  `runtime-error`. Its range is the range of the diagnostic it replaces, and
  its message carries that diagnostic's chain of frames as a fourth element.
- The protocol requirement defaults are not covered by D7: a `const` named by
  a default of a protocol requirement is still written before the protocol.
- An exceeded iteration budget reports the engine's cause
  `iteration-limit-exceeded`, not `iteration-budget`.
- The values held as JavaScript values are boxed when the run ends, not on
  the first read of `expression`.
- Strings, records and function values are not passed between compiled
  statements: a statement that reads or writes one runs in the interpreter
  (`unsupported-type`).
- More fallback codes than 4.4 lists: `constant-assignment`, `no-value`,
  `run-error`, `result-mismatch`, `unsupported-type`, `compile-error`.
- A run with `debug` hooks uses the `interpret` mode.
- In the `compile` mode, `onStatement` receives a statement's value only when
  the compiled code keeps it; a tuple pattern with `_` whose initializer is not
  a literal tuple gives `Nothing`.
- Not tested: `parallel` with a real worker pool (the tests have none and
  report `no-pool`).

**Acceptance, synchronous path (tycho-desk, 2026-12-01):** PASSED on the 15
showcase preludes, with a packed build of
`2f2e38a9bc1de4e71157aec50f567ef7b61ac4bc` against Tycho's runner, same
engine and budget, median of 5 runs:

- no value outside `1e-12`;
- two route differences, both in the expected exact-fraction class;
- no errors;
- corpus total 1,607 ms against 1,854 ms.

Every function-only prelude is within 4%, over 21 runs. Not measured yet:
`executeEpsilAsync()` with `parallel`, and the `functions` field against
Tycho's own definitions.

**Acceptance, parallel path (tycho-desk, 2026-12-01):** PASSED on the same 15
preludes, with a packed build of `bad9f49289d29721063b80a85393f0d0d4f5a491`.
The pool had 8 workers and was kept across runs, as in Tycho's prelude
worker; results are the median of 7 runs:

- no value outside `1e-12`;
- the same two exact-fraction route differences;
- the parallel loop of `buddhabrot` runs on the pool on both sides;
- corpus total 1,297 ms against 1,424 ms, with no prelude slower beyond noise.

Not covered: an abort during a pooled loop (Tycho ends its worker instead),
and `debug` hooks with a pool. Tycho switches to the `compile` mode, and
deletes its runner code, once a CE release contains `bad9f49`.
