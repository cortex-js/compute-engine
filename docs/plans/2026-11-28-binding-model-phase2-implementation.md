# Phase 2 of the parameter-binding model: implementation stages

**Status: ALL STAGES DONE on branch `binding-model-phase2`** (worktree
`../ce-binding-phase2`). The branch merges to `main` after phase 1 has
shipped and Tycho's corpus run has passed against it; the cortexjs.io pages
and the Tycho row are published and answered at the merge. Implements phase 2 of
`2026-11-28-parameter-binding-model.md`, approved by the user on
2026-11-28 (`issues/CE-1962.md`, "Decision"). The branch merges to `main`
after phase 1 has shipped and Tycho's corpus run has passed against it.

Each stage is one commit on the branch, with a dual review, the type check
and the tests of its area; the full suite runs at the end of each stage
under the box lock. A stage that finds its approach does not work stops and
reports.

## Stage A — one meaning of `broadcastable<T>`, per position

The meaning of section 2b at every function: built-ins, operators with a
JavaScript handler, user functions.

- A per-position plan built from the declared signature (which positions
  map, at which rank, tuples) is read by validation, eager and lazy
  mapping, the length check (`broadcastLengthMismatch` on the mapped
  positions only), result typing and compilation. `threadableGate`
  (`box.ts`) reads the plan; the flag no longer overrides it.
- A library definition whose every parameter is `broadcastable<T>` keeps the
  phase 1 working signature: it validates and types with `T` and prints with
  `broadcastable<T>`. There both signatures map the same positions, so the
  per-position plan adds nothing. Removing the working signature changed
  about 310 test results in at least eight readers (set admission, `Solve`,
  compile input typing, canonical copies, async `Numerator`, ...), none of
  them a meaning of section 2b. A definition with a mixed signature (an
  operator with a handler, or a library definition if one ever has one)
  validates and types with the declared signature, read through the plan.
- An operator with a JavaScript handler maps at its `broadcastable<T>`
  positions without the flag (fixes `issues/CE-1966.md`).
- Tuples: a `broadcastable<T>` position maps a tuple when `T` cannot hold
  one, at every function (the 2026-08-08 rule 4 is superseded).
- A tuple never zips with a list (user decision 2026-11-29): beside a list,
  every tuple operand is repeated whole in each cell and its length is not
  compared, at a built-in, a handler operator and a user function, on the
  eager and the lazy path (`liftsTuples`). Only tuples together supply the
  cells. `Power((1, 2), [3, 4])` is `[(1, 8), (1, 16)]`, typed
  `list<tuple<number, number>^2>`; compiled code declines.
- Conditional threading (`Sin(If(c, 3))`, `liftsConditionalOperands`) gets
  its own condition: the operator has a `broadcastable<T>` position.
- `broadcastable: true` on an external definition warns once that it is
  deprecated; the flag keeps working.
- The library review: `Mandelbrot` and `Julia` stop mapping (their
  positions lose `broadcastable<…>`); each of the 12 definitions that kept
  the flag narrows its parameter type or keeps its handler, decided per
  definition and listed in the commit.
- Acceptance: a mixed built-in (a mapped and a whole position) on the eager
  and the lazy path; `Sin((1, 2))`, `Power((1, 2), [3, 4])` (a list of
  two points); the CE-1966
  programs; the overload-set exception unchanged.

Stage A changes no value of a user function with an untyped or scalar
parameter: those rules are stage B.

## Stage B — P1 and P2

- P1: an untyped (or `unknown`) parameter binds its argument whole
  (variant B of the measurement: `unknown` is a wide type in
  `isWideParameterType()`), and R1, R6, R9, R10, R11 go. The inferred type
  of a parameter types the body only.
- P2: a declared type other than `broadcastable<T>` is strict, with the
  checks of section 2c. R2 and R5 go.
- The lazy-map defect of the prototype: `f := x ↦ x^2 + 1`,
  `f(Range(1, 1e8))` is a lazy collection, `count` `1e8`, `at(3)` `10`, on
  the named, `Apply` and `DefineFunction` routes.
- Every test that fails is classified (accepted change, defect, needs
  `broadcastable<T>`), with the count per class in the commit message.
  `Element`, `Range`, `Take`, `Mean(L) + L·k` are decided per operator.
- Acceptance: the rows of sections 2a, 2d and 3 as named tests.

**Stage B is done** (commits `34df275c3` to `1883d83c3` on the branch. The
full suite passed at `df35daefd`; stages C, D and E changed the code and the
tests after it, so that statement does not cover the branch, and the full
suite runs again before the merge). What it settled beyond the bullets above:

- A list at `broadcastable<T>` is always mapped, also when `T` admits it
  whole (rule 1 of the 2026-08-08 plan is kept; section 2b of the model says
  so). The alternative, a list that is a `T` binds whole, would change
  `g([[1, 2], [3, 4, 5]])` from `[2, 3]` to `2` for
  `g(x: broadcastable<value>) := Length(x)`.
- Beside a list, a tuple is a lift (user decision 2026-11-29).
- In its own body a `broadcastable<T>` parameter has the type `T`.
- A partial application of a function literal never maps: the residual
  holds a list at a `broadcastable<T>` parameter whole, and the call maps
  when the last argument arrives (`docs/EFFECTS-MODEL.md`, currying). A
  name whose value is a literal (an Epsil `let`, `ce.declare(name, {value})`)
  is applied as the literal and is curried the same way: `L([1, 2])(10)` is
  `[11, 12]`. A named function with a typed parameter (an operator
  definition: `ce.assign`, an Epsil `function`) is not curried, as before:
  its partial application is the `missing` error.
- A call with a list at an untyped parameter is typed from the body at
  that call site, and `any` when the argument may or may not be a list.
- `f := x ↦ x^2 + 1`, `f(Range(1, 1e8))`: the value is `Add(Map, 1)`, with
  the right `count` and `at()`; it is not one lazy `Map` of `f`.
- Compiled code lowers a list at an untyped parameter as a loop when every
  use of the parameter is element by element and the body uses it; it
  declines otherwise (`compilation/ir/pointwise-parameters.ts`). This part
  of stage D was done here, because the tests of stage B needed it.
- The field helper of a document declares its axes `broadcastable<real>`
  (CE-1693).
- Removed: `paramsAreScalar`, `declaredScalarParams`, the point-list map
  (`pointListParamSlots` and its steps), `literalParamsMap`,
  `inferredArgumentMaps`.

Left for stage E: the code comments that still describe the removed rules
(listed in the report of the stage B cleanup), and the cortexjs.io pages.

## Stage C — points built from a parameter

Section 6: the parse rule for a LaTeX point in a function body, the type of
`PointList` computed per call site, the serializer boundary, the round-trip
test, and a measurement of the blast radius (suite) before the rule lands.

**Stage C is done.** What it settled:

- The rule: a LaTeX point `(a, b)` in a function body is `PointList` when a
  coordinate reads a parameter that may receive a list: no declared type,
  or a declared type that is not `cannotHoldAList()` (`real | list<real>`,
  `list<number>`, `any`, `value`). A scalar type and `broadcastable<T>` read
  in the body as `T` keep `Tuple`, as do a free symbol, a point outside a
  function and a MathJSON `Tuple`. Such a coordinate counts when its type
  may be a number or a list of numbers (`mayBePointCoordinateType()`), or
  when it is a parameter of no declared type itself
  (`isUntypedParameterRead()` in `collection-utils.ts`): the operators of
  the body give that parameter a type that types the body only (`collection`
  in `(t, Sum(t))`, `dictionary<any> | indexed_collection<any>` in
  `(t, t[1])`). So `f(t) := (t, \operatorname{Sum}(t))`, the case of
  section 6, gives `[(1, 6), (2, 6), (3, 6)]` for `f([1, 2, 3])` and `(3, 3)`
  for `f(3)`. A computed coordinate keeps the type test: in the body of
  `(p, s) ↦ (s·PointX(p), …)` the coordinate is typed
  `list<…> | number | tuple`, and the point stays a `Tuple` (Tycho row 373).
- The parse rule reads `isListReceivingParameter()` in
  `boxed-expression/function-literal.ts`, a mark on the definition of the
  parameter set when the parameter is bound, in the `Delimiter` handler
  (`readsListParameter()` in `library/core.ts`).
- The serializer decides a spelling from what a re-parse of the printed text
  reads (`boxed-expression/latex-serialize-options.ts`). The printed literal
  shows only the annotation of a parameter, so a second mark records the
  annotation alone (`isListReceivingAnnotatedParameter()`); the declared
  signature of a name stays an input of the parse rule only. A `Tuple` is
  written `\operatorname{Tuple}(…)` when either mark admits a list
  (`tupleOperandSources()`): with `F` declared `(real) -> unknown`, the body
  of `F(t) := (t, t^2)` is a `Tuple`, and `F` prints as
  `t\mapsto\operatorname{Tuple}(t,t^2)`. A `PointList` is written `(…)` when
  both marks admit a list and the parse rule reads it back
  (`pointListSpellings()`, the `readsBackAsPointList` option):
  `t \mapsto (t, t^2)` prints `t\mapsto(t, t^2)`. Any other `PointList`,
  one with a list-of-numbers operand included, keeps
  `\operatorname{PointList}(…)`.
- The variable of a binder is not such a parameter. The integrand of
  `Integrate` and `Limit` is a lifted function literal, whose parameters are
  not marked; the body of `Sum`, `Product`, `D` and `Series` is not a
  function literal. `\int_0^1 (x, x^2) dx` serializes as before.
- The declared signature reads where the types are known when the body is
  canonicalized: `f(t) := (t, t^2)` after `ce.declare('f', '(real) ->
  unknown')` keeps `Tuple` (the `Assign` handler passes the declared types
  as `declaredParamTypes`). A literal parsed alone and assigned later keeps
  the reading of its parse.
- `\mapsto` keeps a delimited body as a `Delimiter`, so that the rule reads
  it when the literal is canonicalized.
- One decision, `pointListReading()` in `library/collections.ts`, is read by
  `canonical`, `type`, `evaluate` and the structural reads (`elementCount`,
  `elementAt`) of `PointList`. A `PointList` with no component that is or may
  be a list is the plain tuple of its components, whatever they are
  (option A): `PointList((5, 6), 3)` is `((5, 6), 3)`, and `Q((1, 2))` for
  `Q := a ↦ (2a, 3a)` is `((2, 4), (3, 6))`. A point, a set or a list of
  points is refused only beside a list component. The alternative, refusing
  a point in every `PointList`, changed the value of every call of such a
  body with a point argument. With no list component and a component that
  may be a list (a union with a list arm, `any`, `value`,
  `broadcastable<T>`), the value is a tuple, a list of points or an error,
  and the type is `any`: `PointList(z, (5, 6))` with `z` declared
  `real | list<real>` is typed `any` (the refusal in `canonical`, which
  applied before stage C, is not kept: with `z = 3` the value is
  `(3, (5, 6))`). A component typed `unknown` keeps the reading of a
  coordinate: a free symbol is a number for compiled code, and a parameter
  with no declared type is typed again at each call. So does a component of
  the open form `R | tuple | list<R | tuple | list<any>>`
  (`openDepthScalarArms`), the type of an operator that maps applied to a
  value typed `unknown`: `PointList(X(x) + 1, 1)` with `X` declared
  `(unknown) -> unknown` is typed as a point, as `PointList(X(x), 1)` is.
  The rule reads the type only, so it also holds when the open form comes
  from a symbol declared `broadcastable<unknown>`: `PointList(u + 1, 1)` is
  typed as a point, where `PointList(u, 1)` is typed `any`. The
  structural reads answer only for a list of points:
  `PointList([(1, 2), (3, 4), (5, 6)], 7)` has no count before evaluation,
  and its element 2 is `7`.
- The type of a call is the per-call-site type of stage B. At a parameter
  declared with a type that admits a list, the literal's own result is `any`
  (the rule above), so the call is typed from its argument:
  with `h := (t\colon real | list<real>) \mapsto (t, t^2)`, `h([1, 2])` is
  `list<tuple<integer, number>^2>`, `h(3)` is `tuple<integer, integer<0..>>`,
  and `h(y)` with `y` declared `real | list<real>` is `any`. Compiled code
  gives the interpreter value for a scalar argument and declines a list
  argument (stage D).
- Not changed: a `PointList` is not a collection head, so an operand that
  evaluates to an error makes the whole value that error (`f("s")` for
  `f(x) := (-x, x)` is the error, not `(Error(…), "s")`); the type is
  `error` in both cases.

## Stage D — compiled code

Section 6a: a list call at an untyped callee compiles with the body typed
per call site; P2 declines; P3 drives `_SYS.bcastFn` from the per-position
plan. The COMPILATION-MODEL passages are rewritten in this stage.

**Stage D is done.** What it settled:

- The element-wise call is `mapOver()` in `ir/lower-functions.ts`, built
  from `lists.over` and `lists.listSource`; there is no `_SYS.bcastFn`. A
  user function is lowered once for each lane key (`laneKey()`), and the
  key holds, for each position, whether the call maps there.
- P1: a list at a parameter of no stated type is bound whole, and the body
  is lowered for the static type of the argument at that call. When every
  read of the parameter in the body is point-wise
  (`pointwiseUntypedParameters()` in `ir/pointwise-parameters.ts`), the call
  is the element-wise loop, with the same value. The positions that hold a
  list at a call (`listPositions()`) are given to that analysis only when
  each one is a list for certain; when another argument may hold a list,
  the analysis has no call site.
- A body with an effect (`isPure` false: a draw, a write, a call of a
  function with an effect) is never lowered element by element: the loop
  evaluates the body once per element, in the order of the elements, and
  reaches an arm of a conditional only for the elements that select it,
  where the interpreter evaluates each operator once over the list. With
  `g := (x: broadcastable<real>) ↦ x + Random()`, `t ↦ If(t > 0, g(t), 0)`
  drew for the positive elements only, and `t ↦ g(g(t))` and
  `t ↦ g(t) + g(t)` drew in another order; they bind the list whole, and
  decline, as they did before stage D. `t ↦ g(t)` declines too (a
  `broadcastable<real>` argument beside a list, R3).
- The analysis of `If` and `Which`: the last condition of a `Which`, when it
  is `True` and an earlier condition is checked, picks its branch in every
  element that the earlier ones leave and is not read. Any other `True` is
  a condition that reads no parameter, so the conditional binds its lists
  whole: `Which(True, 0.5, t > 0, t)` is `0.5` for a list `t`, not
  `[0.5, 0.5, 0.5]`. With no call site, every list-bound name
  that the conditional holds must occur in every condition. At a call site,
  each condition must read one of the list-bound names that the
  conditional holds: `(a, b) ↦ If(a > 0, b, 0)` maps over a list `a` and
  binds a scalar or a list `b`; with a scalar `a` and a list `b` the arms
  have two shapes, and the call declines (R3). A call of a
  `broadcastable<T>` function in the body is point-wise at a slot whose `T`
  is a scalar, not at a point slot.
- Lists at two parameters of no stated type, one of them read only in a
  branch of a conditional (`branchOnlyParameters()`), compile only when
  their lengths are one value or equal constants (`mapOver()`): the
  interpreter compares the lengths only where an element selects that
  branch. With `(a, b) ↦ If(a > 0, b, 0)`, `a = [-1, -2, -3]` and
  `b = [7, 8]` give `[0, 0, 0]`, and `a = [1, -2, 3]` gives
  `incompatible-dimensions`; a check of the lengths before the loop threw
  in both cases. `f(L, M)` with `L, M: list<real>` declines on every
  target; `f(L, L)` and two literal lists of one length compile.
- An inferred result type is not the shape of a call that binds a list
  whole at a parameter of no stated type: the result is the shape of the
  lowered body (`inferredResult` and `untypedAt` of `signatureTypes()`).
  With `f(t) := (t, t^2)`, `f(L)` is the list of points `[(1, 1), (2, 4)]`
  for `L = [1, 2]`; `t ↦ Reverse(t)`, `t ↦ t/Sum(t)` and
  `t ↦ t + Length(t)` compile with a list.
- P3: a list of points at `broadcastable<tuple<…>>` maps one point per call
  (`pointsMapAt()`), zipped with the flat lists at `broadcastable<real>`
  parameters, each other argument bound whole; a sibling whose shape the
  call does not settle declines. GLSL writes out a list of points of a
  constant length.
- P2: a list at a parameter of another declared type is a call of the
  static type `error`, and every target declines with `static-type-error`.
- A nested list at a position that maps a flat list declines ("the compiled
  map takes a flat list only"): at a parameter of no stated type the
  interpreter binds it whole, at `broadcastable<number>` it maps to the
  cells.
- Kept declines: the crafted and `plausible?` cases are lines of the
  known-limitations list of `docs/COMPILATION-MODEL.md`. The declines that a
  rule requires are not listed there: a scalar condition with arms of two
  shapes (R3), a union of shapes at an input or a parameter (R4), two lists
  of run-time lengths on `interval-js` and GLSL, a write to a parameter,
  and a host function whose result is typed `number`.
- The `bigint` mode lowers a parameter of no stated type on the real lane,
  so almost every such call declines there (`bigint-lane`, or "a parameter:
  the lane real").
- The tests are `binding-model-phase2-compile.test.ts`: 200 programs on
  five targets (`javascript` in the modes strict, complex and bigint,
  `interval-js`, GLSL compiled but not run), each the interpreter's value,
  a caveat of an interpreter error, or a decline with its code and cause.

## Stage E — documentation and release note

`docs/BROADCAST-MODEL.md` item 1, the 2026-08-08 plan marked superseded,
`src/epsil/docs/`, the cortexjs.io guides on functions and broadcasting
(`08-guide-types.md`: the tuple arithmetic and `broadcastable<T>`
sections; `13-guide-compile.md`: `broadcast()`; `87-reference-functions.md`),
`CHANGELOG.md` (the breaking change and the migration note), the
regenerated `OPERATORS.json` and Epsil reference pages, and Tycho's request
row answered.

**Stage E is done.** What it did:

- Comments in `src/` that described the removed rules (an untyped or a
  scalar parameter that maps, the point-list map, the rules of the
  2026-08-08 plan) state P1, P2 and P3, or are deleted. The public doc of
  `signature` states how an argument binds, and the doc of the
  `broadcastable` flag states its deprecation.
- `docs/BROADCAST-MODEL.md` item 1 was probed statement by statement; the
  other model documents (`ERROR-MODEL`, `COLLECTIONS-MODEL`, `TYPE-SYSTEM`,
  `ARCHITECTURE`, `REVIEW-CHECKLIST`, `COMPILATION-MODEL`, `STRING_ROADMAP`)
  state the binding rules. A bare type variable is a strict parameter
  (`TYPE-SYSTEM.md`). The 2026-08-08 plan is marked superseded.
- `OPERATORS.json`, the Epsil reference pages, `library.md` and
  `search-symbols.json` are regenerated (`Mandelbrot` and `Julia` declare
  plain parameters, the `PointList` and `Apply` descriptions).
- `CHANGELOG.md`: one "Breaking Changes" story (P1, P2, P3 with the
  migration; the host operator with a handler and the deprecated flag; a
  tuple beside a list; the parsed point; `PointList` with no list
  component), every example run on `main` and on the branch.
- The cortexjs.io pages are edited in place; they are published at the
  merge. The answer of the Tycho row is written at the merge.

After stage E, the places where the code contradicted the rules were settled:

- P2 beside a map: a value that reaches a parameter declared other than
  `broadcastable<T>` only at evaluation (a symbol assigned after boxing, a
  lazy `Range` beside it) is checked against the declared type at each
  position that does not map, on the value route (`scalarConformance` with
  the plan of the call), the operator route (`setupDeclaredBroadcast`) and
  `Apply` (`applyLiteralMapped`), both through `wholeBoundRefusal`. The
  parameter types are those of the signature the call is declared with (the
  `signature` of `ce.declare`, with an `evaluate` literal or a JavaScript
  handler, or the declared type of the name); the annotations of the literal
  are read only when nothing is declared. The check reads the shape of the
  value: `[x]` with `x` free is a list. The result is the
  `incompatible-type` error of the call, as for the list written in place.
  A call is held only for one argument that binds whole, has no value, and
  whose admission at its parameter is undecided: one arm of its type is
  refused there and another is not (`wholeArgumentHolds`). `u: real |
  list<real>` at `b: boolean | list<real>` holds the call; `h(m, L, [1, 2])`
  with `m` undeclared and `L: list<number>` with no value at
  `L: list<number>` maps.
- A callback: a user function at `Map`, `Filter`, `Sort` and the other
  callback consumers is admitted over rows only at a parameter that maps
  (`callbackMapsOperatorWide`); a library operator still maps
  operator-wide. `Map(f, rows)` with `f: (number) -> number` is a type error.
- A partial application through a name whose value is a literal does not
  map (`isPartialLiteralApplication`), and its type is `(y: real) -> any`
  when the supplied argument may be a list (`partialApplicationType`). The
  type route decides "partial" with the same predicate: with a parameter
  with a default or a rest parameter, which `curriedSignature` does not
  describe, the partial application is typed `function`
  (`partialLiteralCallType`), as `Apply` types it. The call that completes
  a residual with a list at a parameter annotated other than
  `broadcastable<T>` is typed `error` (`partialApplicationCompletionType`),
  as is a full or a partial call through a name declared with the literal
  as its value when an annotation refuses a supplied argument
  (`literalAnnotationsRefuse`; `Missing` is refused as at boxing, not at a
  numeric or a point parameter).
- The static tests are conservative by construction. An argument is
  refused (`annotationRefusesOperand`) only when each arm of its type is,
  with each transparent alias unfolded, also inside a union (`unionArms`),
  and an arm that the evaluation accepts without a check is not refused:
  `NaN` and `Missing` at a numeric parameter, `Missing` at a point
  parameter, a `NaN` point at a parameter with a point arm of its arity.
  That admission is one function (`acceptsAbsentOrNaNTypeAt`,
  `collection-utils.ts`), which the validation at boxing, the evaluation of
  a literal (`makeLambda`) and the type of a call all read. The undecided
  hold beside a map unfolds aliases too: `u: U` with
  `U = real | list<real>` at `b: real` holds the call. The grid
  `test/compute-engine/binding-model-phase2-admission-grid.test.ts` checks
  every parameter type, argument, form and route against the value.
- `lambdaBroadcastType` always receives a slot plan; the typing arm by arm
  (`byArms`) that only ran without one is removed.
