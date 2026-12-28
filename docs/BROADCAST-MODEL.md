# Broadcast Model — Length-Mismatch Policy

**Status**: ratified 2026-07-27 (consult in-session; supersedes the staged
2026-07-27 attempt to pull `PointList` into the strict regime, which was
reverted the same day). The lifted-operator half shipped with the element-wise
rounds of 2026-07-24/26 (see `CHANGELOG.md` under 0.97 "Breaking Changes").
The lone-empty operand answers the EMPTY LIST since the user ruling of
2026-09-21 (it answered the erasure marker `Nothing` before that date).

## The rule

There are two regimes, and which one applies is decided by **what the user
wrote**, not by the operand shapes:

1. **An operator LIFTED over collections requires length agreement.** When an
   operator is implicitly broadcast over collection operands — `Add`,
   `Multiply`, `Divide`/`Power`/`Mod`, the ordering relations, the logical
   connectives, `ElementMax`/`ElementMin`/`Clamp`, and a user function
   called with lists at two or more `broadcastable<T>` parameters (on every
   route: `DefineFunction`, `:=`, a function declared `function` and
   assigned, and a function literal applied with `Apply`) — a length mismatch is
   `incompatible-dimensions`, never a silent zip-to-shortest. The user asked
   for `a + b`, not for a pairing; truncation would return a plausible answer
   that silently discards data.

   Which parameters of a user function map is decided by their declared
   types (`docs/plans/2026-11-28-parameter-binding-model.md`):

   - **A parameter with no declared type binds its argument whole.** So does
     a parameter declared `unknown`, `any`, `expression` or `value`, or with
     a transparent alias of one of them. With `g(A) := A^2`,
     `g([[1, 2], [3, 4]])` is the matrix power `[[7, 10], [15, 22]]`, the
     value of the body with `A` replaced by the argument.
     `(u ↦ Length(u))((3, 4))` is `2`, and `Apply(s ↦ s, [1, 2, 3])` is
     `[1, 2, 3]`. The type that the body gives such a parameter (a number
     from `A^2`, a tuple from `v[1] + v[2]`) is the printed signature and
     the type that compilation reads; it never refuses an argument: with
     `h := v ↦ v[1] + v[2]`, typed `(v: tuple<number, number>) -> number`,
     `h([(1, 2), (3, 4)])` is `(4, 6)`, the first point plus the second.
   - **A declared type other than `broadcastable<T>` is strict.** An
     argument that is not of the type is `incompatible-type`:
     `((u: real) ↦ 2u)([1, 2])` and `((u: real) ↦ 2u)((1, 2))` are errors,
     and so is a list of points at a parameter declared
     `tuple<number, number>`. The error is static when the type of the
     argument decides it, and raised at evaluation otherwise.
   - **A parameter declared `broadcastable<T>` maps.** A list, a tensor or
     a lazy collection is always mapped, also when `T` admits it whole: to
     its cells at every rank when `T` cannot hold a list
     (`((A: broadcastable<number>) ↦ A^2)([[1, 2], [3, 4]])` is
     `[[1, 4], [9, 16]]`), and one rank when it can (with
     `g := (x: broadcastable<value>) ↦ Length(x)`,
     `g([[1, 2], [3, 4, 5]])` is `[2, 3]`). Each element must then be a
     `T`. Any other argument must be a `T` and is bound whole. A tuple is
     one value, a point, and is never mapped over its components
     (`docs/plans/2026-12-10-tuple-is-a-point.md`): it is bound whole and
     must be a `T` (`g((1, 2))` is an `incompatible-type` error for
     `g := (u: broadcastable<real>) ↦ 2u`). A
     list of points at `broadcastable<tuple<number, number>>` maps one point
     per call: with `h2 := (v: broadcastable<tuple<number, number>>) ↦
     v[1] + v[2]`, `h2([(1, 2), (3, 4)])` is `[3, 7]`. Inside the body the
     parameter is a `T`, since each call receives one element. A parameter
     that is not `broadcastable<T>` is not part of the map, and its argument
     is passed whole to each call: with
     `k := (L: list<number>, n: broadcastable<integer>) ↦ Mean(L) + n`,
     `k([1, 2, 6], [1, 2])` is `[4, 5]`.
   - **A symbol with no value and no declared type at a `broadcastable<T>`
     parameter holds the call.** The symbol can get a list, which maps, or
     a `T`, which is bound, so the call is not evaluated until its type or
     its value says which. With `J` declared
     `(broadcastable<number>, broadcastable<complex>) -> complex` and `k`
     not declared, `J(k, 0.5)` stays `J(k, 0.5)`; with `k` declared `real`,
     the body is evaluated with `k` symbolic.
   - **An operator whose handler is declared `lazy` is not mapped.** It
     receives its operands unevaluated, so a `broadcastable<T>` parameter
     of its signature states a type only, and the handler maps when it
     needs to.
   - **The clauses of one name bind whole**, also when a clause declares
     `broadcastable<T>`: the argument selects the clause, so it cannot be
     split before the selection. `Map(f, L)` applies such a function to
     each element. A signature declared on the name maps: with
     `ce.declare('fib', '(broadcastable<integer>) -> integer')` before the
     clauses `fib(0)`, `fib(1)` and `fib(n)`, `fib([5, 6])` is `[5, 8]`,
     and each element selects its clause. The condition is that every
     parameter of that signature is `broadcastable<T>` with a `T` that
     holds no list and no tuple (`installClauseList()`, `multi-clause.ts`).

   A built-in operator follows the same rule: it maps at the parameters
   that its signature declares `broadcastable<T>`. `[[1, 2], [3, 4]]^2`
   written directly is the matrix power `[[7, 10], [15, 22]]`, because
   `Power` reads a square matrix at its base before it maps.

   Compiled code does not test the shape of a value at run time. It
   declines (falls back to the interpreter) arithmetic over a parameter
   declared `any` or `value`, with the code `'unsettled-shape'`: with
   `M: list<list<real>>`, `((t: any) ↦ 2t)(M)` declines, and the interpreter
   gives `[[2, 4], [6, 8]]` for `M = [[1, 2], [3, 4]]`. It also declines a
   call where an argument that can be a collection reaches a parameter
   declared `expression`:
   `((t: expression) ↦ 2t)([[1, 2], [3, 4]])` is computed by the
   interpreter as `[[2, 4], [6, 8]]`, and `((t: expression) ↦ 2t)(5)` still
   compiles. The rule is the same for a function literal and for a named
   function, in the two positions where it can be met. A direct call
   (`h(L)`) declines when an argument that can be a collection reaches such
   a parameter. A function VALUE (`compile(h)`, or `h` handed to a consumer)
   declines, because its arguments are not known. A named function at a
   callback consumer (`Map`, `Filter`, `Reduce`, `Scan`, `Tabulate`)
   declines too, whatever the type of the values it passes: with `h := (t:
   expression) ↦ 2t`, `Map(h, L)` declines when `L` is declared
   `list<real>` ("the parameter t of h is not a scalar (expression)"), and
   `Map(h, rows)` declines when `rows` is declared `list<list<real>>`. The
   function literal written in place, `Map((t: expression) ↦ 2t, L)`,
   compiles.

   A call where a collection is bound whole at a parameter with no declared
   type or with a wide type is not typed by the result of the signature,
   scalar or not: `t ↦ 2t` has the result `number`, and its value for
   `[1, 2]` is `[2, 4]`. When the argument is certainly a collection, the
   call is typed from the body with the parameter typed as the argument
   (`list<integer>` for a `list<integer>` argument). When the argument can
   be a collection but is not certainly one (`L` declared `any`, or
   `list<integer> | integer`), the call is typed `any`. The test is
   `wideParameterArgument()` (`boxed-expression/call-result-type.ts`). The
   variable of `D`, `Integrate`, `Limit`, `Series`, `Sum` or `Product` is
   read as a scalar there. A call of a name with no definition is typed
   `unknown`: `foo(L)` is one value, whatever `L` is.

   Compiled code lowers a list at a parameter with no declared type as a
   loop when every use of the parameter in the body works element by
   element, and declines otherwise
   (`compilation/ir/pointwise-parameters.ts`). It declines a list at a
   strict parameter, where the interpreter gives the error.

2. **An explicit PAIRING constructor defines its length as the shortest
   input.** `Zip`, the variadic `Map`, and `PointList` are operations whose
   *defined output* is the pairing up to the shorter operand — the shortest
   length is the contract, not a truncated version of some longer true
   answer. `PointList([1,2,3],[10,20])` is two points (a ratified consumer
   contract, Tycho item 52); `Zip` with an unbounded source is the enumerate
   idiom.

   A LaTeX point `(a, b)` is a pairing constructor with the `PointList`
   semantics when it parses to `PointList`: when a coordinate is a list of
   numbers, and, in a function body, when a coordinate reads a parameter of
   the function whose declared type is `unknown` or admits a list
   (`real | list<real>`, `list<number>`, `any`). With `f(t) := (t, t^2)`,
   `f([1, 2])` is `[(1, 1), (2, 4)]` and `f(3)` is `(3, 9)`; with
   `g(s, u) := (s, u)`, `g([1, 2, 3], [10, 20])` is `[(1, 10), (2, 20)]`,
   zipped to the shorter list, where two lists at `broadcastable<T>`
   parameters are `incompatible-dimensions` (item 1). A parameter declared
   with a scalar type, or `broadcastable<T>` with a `T` that cannot hold a
   list, keeps `Tuple`, and so do a free symbol, a point written outside a
   function and a MathJSON `Tuple`
   (`docs/plans/2026-11-28-parameter-binding-model.md`, section 6; the
   `Delimiter` canonical handler in `library/core.ts`).

Corollary rules for the strict regime:

- A **scalar** operand is a LIFT, not a participant — it never mismatches.
- A **tuple never zips with a list.** A tuple is a value, not a collection
  (`docs/TYPE-SYSTEM.md`): `tuple<…>` is not a subtype of `collection`, and
  `isCollection` is false for a `Tuple`. When at least one operand that
  supplies cells is a list (a `List`, a tensor, a `Range`, a lazy
  collection), every tuple operand is a LIFT: it is repeated whole in each
  cell, and its length is never compared with the length of a list. Each cell
  is then evaluated by the same operator, which treats the tuple as it does
  beside scalars: the point arithmetic applies its meaning to the point, and
  any other function refuses it, since no function maps over a tuple.
  `Multiply((1, 2), [3, 4, 5])` is a list of three points, and
  `Power((1, 2), [3, 4])` and `Mod((5, 7), [2, 3])` are `incompatible-type`
  errors. A comparison keeps
  the point whole in each cell (`Less((1, 2), [3, 4])` is
  `[(1, 2) < 3, (1, 2) < 4]`, each cell inert), and an operator whose
  parameter names `tuple` (`Abs`, `Hypot`) reads its norm
  (`Hypot((3, 4), [1, 2])` is `[√26, √29]`). The same holds for a user
  function or an operator with a handler at `broadcastable<T>` parameters.
  A list of points beside a deeper collection of numbers pairs each point
  with a row, so `[(1, 2)] / [[1, 2]]` is `[[(1, 2), (1/2, 1)]]`. The rule
  is `liftsTuples` (`collection-utils.ts`), which `zip` applies.
- When no operand is a list, a **tuple** supplies no cells: no function
  maps over a tuple. `Sin((1, 2))`, `Power((1, 2), 2)`, `Round((1.5, 2))`,
  `Not((p, q))` and `Log(8, (2, 3))` are `incompatible-type` errors. Only
  the point arithmetic (`−P`, `P + Q`, `P − Q`, `k·P`, `P/k`), an operator
  whose parameter names `tuple` (`Abs`, `Hypot`, the colour operators,
  `Norm`, `Dot`, `Distance`) and a parameter declared `tuple<…>` or
  `broadcastable<tuple<…>>` take a tuple. The refusal is made when the
  expression is created for a literal tuple or a declared tuple type, and
  when it is evaluated for a tuple type that was inferred from a value
  (the expression is then valid, and its value is the error).
- A **broadcast operand is evaluated ONCE** (broadcasting is an operation on
  values): `L < Random()` draws once; a per-element draw is written
  explicitly as `Map(l ↦ l < Random(), L)`.
- An **unbounded** operand against a finite one is a mismatch (`count` is
  `Infinity`, which agrees with no finite length).
- An operand whose length is **not yet known** is not compared — there is
  nothing to compare until it resolves. (Residue: the lazy variadic `Map`
  that then zips those uses shortest-input semantics, so a late-resolving
  mismatch can still truncate; see ROADMAP "Broadcast semantics residue". The
  lazy `Map` repeats a tuple whole in each cell, as the eager broadcast does:
  with `n` having no value, `Multiply((1, 2), Range(1, n))` is a `Map` that
  gives `[(1, 2), (2, 4)]` for `n = 2`, the value of a new evaluation with
  `n = 2`.)
- A lone **empty** operand broadcasts to the EMPTY LIST: `Not([])`, `Sin([])`,
  `-[]`, `|[]|`, `[] < 3`, `2·[]` and `[] + 1` all evaluate to `[]`, under
  `evaluate()` and under `.N()` alike (ruled 2026-09-21). An empty operand
  alongside a
  NON-empty one is an ordinary length mismatch, not an erasure:
  `Sin([]) + [1, 2]` is `incompatible-dimensions` (`0 vs 2`), exactly as
  `Sin([1,2,3]) + [1,2]` is. The pairing constructors are unaffected —
  `PointList` and `Zip` still pair up to the shorter input.

### Nested calculus points

When a derivative or indefinite integral takes its variable at a list
of points, nested point applications participating in the same broadcast
use the same position (CE-5363). For
`g(t,b) = D(integrate(t^2*b^2,t),b)`, the call `g([1,2],[3,4])`
gives the two scalar results `[g(1,3),g(2,4)]`, or `[2,64/3]`.
Check the lengths before solving the formula. Two empty inputs give
`[]` and lengths two and three give `incompatible-dimensions`.

An integral left unevaluated keeps its own point in each pair. An
access such as `p[1]` still reads the whole list. See the
[point application rule](SCOPING-MODEL.md#lazy-view-context-lifetime)
and [parameter list tests](../test/compute-engine/calculus/parameter-lists.test.ts).

## Why this split

- **Failure-mode asymmetry.** In the lifted case a mismatch almost always
  means a bug (an off-by-one `Range`, a `Filter` that changed length); an
  error is recoverable in seconds, while truncation produces a
  plausible-but-wrong answer whose discarded tail is undetectable after the
  fact. In the pairing case the shortest length is the documented output, and
  the permissive semantics stays *expressible* — a user who means
  "pair as far as both go" writes `Zip`/`Map` — while the reverse (recovering
  strictness from a truncating default) would be impossible.
- **Precedent.** Strict lifting is where the ecosystem converged: NumPy
  errors on shape mismatch (its broadcasting only lifts size-1 axes — the
  scalar-lift rule generalized), Julia throws `DimensionMismatch`,
  Mathematica's `Thread` errors, and R's recycling is the standing cautionary
  tale. For explicit pairing, Python's `zip` kept shortest as the default and
  added `strict=True` as an opt-in (PEP 618) — evidence both that
  shortest-zip bugs are real *and* that the remedy is an opt-in check, not a
  default flip.
- **Consistency.** `Add` on mismatched vectors has no mathematical meaning,
  so it must error; any truncating choice for comparisons or connectives
  would re-create the head-dependent inconsistency (and the old
  size-threshold incoherence) that the 2026-07-24 ruling removed. Conversely,
  making `PointList` strict while `Zip` stays shortest would create a new
  inconsistency *within* the pairing family — and making the whole family
  strict kills the unbounded-zip idiom.

## Consequences for consumers

- Desmos-style silent truncation of ragged *operator* operands is not
  replicated by the engine; an importer that wants it clamps (or lowers to
  `Zip`/`Map`) at its own boundary. `PointList` needs no such clamping — its
  shortest-zip is the Desmos-compatible pairing, contained by design in this
  one constructor (Tycho item 25 moved it out of generic `Tuple` evaluation
  for exactly this reason).
- If the hidden-bug class in pairing ever bites, the sanctioned extension is
  a PEP-618-shaped **opt-in strict mode** on the pairing operations (a
  `strict` variant answering `incompatible-dimensions`), never a flip of the
  shipped shortest default.

## Where it lives

- The single mismatch check: `broadcastLengthMismatch`, applied in
  `broadcastOverIndexedCollections`, in the `lazyBroadcastMap` funnel (both
  `collection-utils.ts`), and at the `BoxedFunction` broadcast steps.
- A tuple beside a list: `liftsTuples` (`collection-utils.ts`), read by `zip`
  and by `zipLengthMismatch`.
- The refusal of a tuple: `tupleOperandRefused`, `checkNumericArgs` and
  `validateThreadableOperand` (`boxed-expression/validate.ts`) when the
  expression is created, `evaluatedTupleRefusal` (`boxed-function.ts`) when
  it is evaluated. Compiled code reads a program the interpreter refuses as
  the static type `error` and declines (`static-type-error`); the IR keeps
  only the point arithmetic and the norm of a point (`TUPLE_RULES`,
  `compilation/ir/lower-context.ts`).
  `strictLengths = true` is the default parameter; `PointList`
  (`library/collections.ts`) is the only opt-out.
- Compiled lowering: an element-wise operation over lists is a loop that
  fills an array (`src/compute-engine/compilation/ir/README.md`, "Lists").
  Two lists of different stated lengths decline (the interpreter gives
  `incompatible-dimensions`); lists whose run-time lengths differ give an
  unspecified result. A call of a user function over a list argument maps
  the body over the list when the interpreter maps it, as the static types
  of the arguments decide at compile time (`ir/README.md`, "User
  functions").
- Compiled pairing site (2026-07-31): the JavaScript `PointList` zip lowering
  emits shortest-zip via `Math.min` over the source lengths — the pairing-regime
  contract carried into compiled code. Design:
  `docs/COLLECTIONS-MODEL.md`.
- Pins: `compiled-elementwise-boolean.test.ts` ("the mismatch ruling reaches
  every broadcast path", including the `PointList` opt-out),
  `points-arithmetic.test.ts` (zip-to-shorter),
  `pointlist-lazy-broadcast.test.ts` (ragged lazy transpose),
  `multiply-mixed-collection-kinds.test.ts` (mixed-kind operands join the
  strict regime), `linear-algebra.test.ts` (rank-1 `Multiply` mismatch
  errors), `elementwise-which.test.ts` (selection joins the strict regime),
  `empty-broadcast.test.ts` (the lone-empty operand answers `[]` on the
  interpreter and on the compiled JavaScript lane, and the empty-beside-
  non-empty mismatch).
- Selection (2026-11-02, replaces the entries of 2026-07-27 and
  2026-10-22): `If` and `Which` select element-wise only when the static
  type of a condition is a flat list of booleans; `If(c, e1, e2)` is
  `Which(c, e1, True, e2)`.
  - The condition is a boolean or a flat list of booleans. Accepted:
    `list<boolean>`, `list<boolean^3>`, `indexed_collection<boolean>`
    (`P.x > 1` over a list of points that a host types as an indexed
    collection). A static error (`incompatible-type`): a nested list
    (`If([[True], [False, True]], 7, 0)`), `M < 3` over a matrix `M`, a
    `matrix<boolean>`, a list with a `Missing` cell (`[True, Missing]`),
    a collection with no order (`collection<boolean>`, `set<boolean>`), and
    a collection whose cells are not known to be booleans (`list`,
    `list<any>`, `indexed_collection<any>`). A type that does not settle
    the number of dimensions but admits a flat list is not refused:
    `tensor<boolean>` (`x < L` with `x` declared
    `broadcastable<number | tuple>`), `list<boolean | list<any>>`
    (`L < f(u)` with `f` of result type `unknown`), `boolean | list<boolean>`.
    When the value of such a condition is a nested list, the evaluation gives
    the same `incompatible-type` error, and compiled code gives `NaN`.
  - Every arm is a scalar or a flat list of the condition's length. Only
    numbers and points need one element kind: the arms are all numbers
    (`If(L < 3, L, 0)`) or all points (`If(L < 3, (1, 2))`). A static
    error: an arm whose elements are lists
    (`If([True, False, True], [[1], [2], [3]], 0)`), a string or a list of
    strings (a string has no value for a position that is not selected), a
    set, a number arm beside a point arm (`If(L > 0, (1, 2), 0)`), and a list
    arm of another length (`If([True, False], [1, 2, 3], 0)` is
    `incompatible-dimensions`, `2 vs 3`, as `[1, 2] + [1, 2, 3]` is). An
    arm whose static type does not settle this is checked on its value when
    the selection is evaluated. An arm that is selected at some position, whose
    value has a list type and has no elements to read, keeps the selection
    held around the value of its first list condition and its evaluated arms: with
    `L = [1, 3, 5]` and `F` declared `(list<number>) -> list<number>` with
    no value, `Which(L < 2, F(L), True, 0)` is
    `Which([True, False, False], F([1, 3, 5]), True, 0)`. A copy of that value
    at each position would put a list in a cell, and N copies of a list of N
    elements. A broadcastable operator moves into the arms of the held
    selection (`1 + Which(c, F(L), True, 0)`). An operator that reads the
    whole list stays around it: `Length(Which([True, False, False], F(L),
    True, 0))` is held, and `Distance` holds in the same way. The result type is `list<T>` from the static types of the arms. A call of a name with no
    definition has the type `unknown` and is one value, so it is a scalar
    arm: with `foo` undeclared, `Which(L < 2, foo(L), True, 0)` is
    `[foo([1, 3, 5]), 0, 0]`.
  - An arm with an action (an `Assign` or an `AddTo` of a name that the arm
    does not declare, a `Return` at any depth, a `Break` or a `Continue`
    outside a loop of the arm) needs a boolean condition: an action has no
    value at each position. A list condition of such an arm, or of an
    earlier clause of a `Which`, is the `incompatible-type` error, `boolean`
    expected (user decision 2026-11-25, CE-739): in the canonical form when
    the static type of the condition is a list of booleans, and at
    evaluation when only its value is a list (`If(M[1], p ≔ 5)` with
    `M: list<any>`). The canonical form does not refuse a comparison `==` or
    `!=` of a list with a parameter of type `unknown` (a parameter with no
    annotation, a name that a `match` pattern binds), nor a connective of
    such comparisons (CE-3912): its type is `list<boolean>`, but its value is
    one boolean when the parameter receives a list. For the same reason, the
    arms of such a condition are checked at evaluation only.
    The rule reads the arm as written. A write to a local
    that a block of the arm declares changes nothing outside the arm, and is
    accepted. The body of a function literal in the arm acts when it is
    called. A call of a function whose body acts (`If(L < 0, bump())`), or of
    a user function that shadows an action name, is accepted, because the arm
    is evaluated once, whole, when a position selects it (R2).
  - A relation (a boolean arm) and a statement with no action (a
    definition, a drawing head) are accepted under a list condition, as
    before:
    `1 > 0 \text{ where } (x+2)^2 + y^2 \le (0..0.2..1.6)^2` is
    `If(… ≤ Range(0, 1.6, 0.2)^2, 0 < 1)`, a region of a plot. A position of
    a boolean arm that is not selected is `False`: the region is not drawn
    there (`If([True, False], 1 > 0)` is `[True, False]`; user decision of
    2026-11-02, two-valued comparisons; before, it was `Missing`). An arm of
    another kind that is not a string is accepted too, as a scalar arm or as
    a list arm: a colour, a symbol, a tuple that is not a point, or a list of
    these. A position of a colour arm that is not selected is
    `Rgb(NaN, NaN, NaN)`: a plotter reads a colour with a channel that is not
    finite as "no colour here", and Tycho drops the whole colour list for a
    `Missing`, `NaN` or `False` cell (Tycho item 189, the 30×30 colour grid
    `Which(Sqrt(X^2 + Y^2) <= 1, Hsv(0, 0, v), True, Hsv(0, 0, 0.8))` over
    lists `X` and `Y`; user decision of 2026-11-02; before, the cell was
    `Missing`). A position of an arm of another kind that is not selected
    is `Missing`. A boolean or a colour position is the same on the
    `javascript` target (`false`, a colour with `NaN` channels).
  - A position that is not selected is `NaN` for a number cell and a point
    whose coordinates are `NaN` for a point cell:
    `If([True, False, False], (1, 2))` is `[(1, 2), (NaN, NaN), (NaN, NaN)]`,
    and `If([1, 5] < 3, 7)` is `[7, NaN]`. A number cell or a point cell
    is never `undefined` or `Missing`, and no such cell needs `IsMissing` or
    `Coalesce` to be read; an
    operator that maps over the list reads the `NaN` point as a point
    (`Sin(If([1, 2] > 1, [(1, 2), (3, 4)]))` is
    `[(NaN, NaN), (sin(3), sin(4))]`). This reverses the decision of
    2026-10-18 that a point or a string cell with no match is absent
    (`Missing`, `undefined` in compiled JavaScript) and is read by
    `IsMissing` or `Coalesce`. The compiled JavaScript gives `[NaN, NaN]`
    for such a point. A cell read from a held restriction
    whose condition is not decided is itself a restriction
    (`If([0 < t], [(1, 2)])` read at position 1 is `If(0 < t, (1, 2))`).
    When this cell is evaluated alone after the condition becomes false, it
    is the `NaN` point, as the whole restriction gives at that position: a
    false restriction of a point by a scalar condition is the `NaN` point
    (user decision of 2026-11-03; before, it was `Missing`). A colour cell
    gives the same value as the whole restriction too: the cell read from a
    held restriction carries the no-colour value as an else branch
    (`If([C, True], [Rgb(1, 0, 0), Rgb(0, 1, 0)])` read at position 1 is
    `If(C, Rgb(1, 0, 0), Rgb(NaN, NaN, NaN))`), so it gives
    `Rgb(NaN, NaN, NaN)` when `C` becomes false, as the whole restriction
    does. A relation cell does not have it either: the cell
    `If(c, x > 0)` with `c` false is `False`, as the whole restriction
    gives.
  - A scalar condition selects an arm whole, also when the arm is a list:
    `If(t > 0, [1, 2, 3])` at `t = -1` is `Missing`, the absent value of
    the whole list. When the arm is one point, the value is the `NaN`
    point: `If(t > 0, (1, 2))` at `t = -1` is `(NaN, NaN)`, and
    `[(1, 2), (3, 4)]\{t>0\}` stays `Missing` (its arm is a list). Every reader keeps this: an operator that maps over its
    operands lifts the condition outward (`Sin(If(c, L))` is
    `If(c, Sin(L))`, `liftWholeRestrictions()` in
    `boxed-expression/boxed-function.ts`), so `\sin([1,2,3]\{0<t\})`,
    `2[1,2,3]\{0<t\}` and `[1,2,3]\{0<t\}+1` are `Missing` at
    `t = -1`. An operand that is a name whose value is a restriction is
    read as that restriction: with `L := [1,2,3]\{0<t\}`, `2L` is
    `If(0 < t, [2, 4, 6])`, and `Missing` at `t = -1`
    (`namedOperand()`). When the condition is false, the other operands
    of the operator are not evaluated: `[1,2,3]\{t>0\} + [1,2,3,4]` at
    `t = -1` is `Missing`, not `incompatible-dimensions`. The conditions of
    all the restrictions of one call are evaluated, each once, before any of
    them is read: a condition with an effect (a random draw) runs also when
    an earlier condition of the same call is false. A name whose value is a
    restriction is read after the conditions written in place, and only
    when none of those guards is false: its read evaluates its condition
    and then its collection, once for the call. So with two such names, the
    collection of the first is evaluated also when the condition of the
    second is false. A restriction whose
    condition is not decided keeps its held form,
    `If(0 < t, [sin(1), sin(2), sin(3)])`, which still presents as a
    collection (Tycho item 66). The condition is lifted only when its static
    type is a subtype of `boolean`: a condition typed `unknown` or
    `boolean | list<boolean>` can be a mask at run time. A user function
    lifts the condition in the same way at a parameter declared
    `broadcastable<T>` with a scalar `T`: with
    `f := (x: broadcastable<real>) ↦ 2x`, `f([1,2,3]\{0<t\})` is
    `If(0 < t, [2, 4, 6])`, and `Missing` at `t = -1`, also through
    `Apply` and for a literal applied directly
    (`literalRestrictionLifts()` in
    `boxed-expression/function-literal.ts`). `Apply` lifts the restriction
    written as its argument, or held by a name, before the argument is
    evaluated, as the call of a name does: with a second argument
    `[10, 20, 30]`, the value at `t = -1` is `Missing`, not a list of
    absent cells. A partial application does
    not lift it: its residual holds the restricted list whole. A generic
    signature (`where T`) does not lift it either: the bound of `T` can
    admit `Missing`, which the body discharges. A user function
    whose body can receive `Missing` (an unannotated parameter, a parameter
    whose type admits `missing`, a parameter with a default, a declared
    function whose absence behavior is not `propagate`) is not lifted over:
    the condition is evaluated once, and the function receives the list when
    it is `True`, `Missing` when it is `False`, and the restriction over the
    evaluated condition when it is not decided. With
    `f(xs) = Coalesce(xs, [0])`, `f(If(0 < t, [1, 2]))` is `[0]` at
    `t = -1`. Limit: an undecided restriction under two operators that map
    over their operands, `Sin(Cos(If(c, L)))`, is held as the list of its
    restricted cells, not as `If(c, Sin(Cos(L)))`; when this held value is
    evaluated again after `c` becomes `False`, it is `[NaN, NaN, NaN]`, not
    `Missing`.
  - The no-match value of a scalar `Which` is unchanged: `Missing`.
  - Tests: `elementwise-which.test.ts` ("the selection rule of 2026-11-02:
    what is a static error"), `compile-when-nested-mask.test.ts`,
    `tycho-item-335-when-indexed-collection-type.test.ts`.
- Restriction and single-branch `If` (2026-11-02): the parser reads a
  restriction `e\{c\}` as `If(c, e)`, not `When(e, c)`, and the restriction
  covers the whole of the smallest group that holds it: `y=x\{c\}` is
  `If(c, Equal(y, x))`, `2x\{c\}` is `If(c, 2x)`, `(a\{c\}, b)` is
  `Tuple(If(c, a), b)`, and stacked restrictions merge,
  `a\{c_1\}\{c_2\}` is `If(And(c_1, c_2), a)`. A `where` condition gives
  the same `If`: `(\cos t, \sin t) \text{ where } 0\le t\le\pi` is
  `If(0\le t\le\pi, Tuple(…))`. A single-branch `If(c, e)` with a scalar
  condition that is `False` gives the absent value of the domain of `e`, as
  `When` does: `NaN` for a number, `Missing` otherwise. Its type is the
  type of `e`, with no `nan` or `missing` arm (`integer` for `If(c, 1)`):
  the absent value is implicit in every type. With a list condition, `If(c, e)` selects
  element-wise as in the selection entry above, and a scalar condition
  selects `e` whole, also when `e` is a list. `When` is removed (item 3.2 of
  `docs/plans/2026-11-02-compiler-contraction-plan.md`). Rule: `docs/plans/2026-11-02-restriction-binding.md`
  and `docs/plans/2026-11-02-where-binding.md`. Tests:
  `latex-syntax/restriction-where-binding.test.ts`.

## Audit record (2026-07-27)

Empirical probe of every operator that can see ≥2 collection operands
(mismatched `[1,2,3]` vs `[10,20]`, plus the edge rules), on the box route.

**Conformant — strict regime errors:** `Add`, `Subtract`, `Multiply`
(mixed-kind), `Divide`, `Power`, `Root`, `Mod`, `Log(base)`, `ElementMax`,
`ElementMin`, `Clamp`, all four orderings, `And`/`Or`/`Xor`/`Nand`/`Nor`/
`Implies`/`Equivalent`, measurement lists (`[1,2,3] m + [1,2] m`), and a
scalar-parameter function literal applied to mismatched collections (incl.
an infinite operand). Edge rules all hold: scalar lift, empty vs non-empty
mismatch, lone-empty → `Nothing` (the empty LIST since the 2026-09-21
ruling), unknown-length skipped.

**Conformant — pairing regime shortest:** `Zip`, variadic `Map`, `PointList`.

**Fixed by this audit:** the `addN`/`mulN` value paths routed a provably
INFINITE operand (`Cycle`, `Range(1,∞)` — `count` is `Infinity`, a KNOWN
length) to the lazy `Map` via `isUnknownLengthBroadcast` with no mismatch
check, so `Add([1,2,3], Range(1,∞))` answered `[2,4,6]` while `Less` on the
same operands errored. The check now lives in the `lazyBroadcastMap` funnel
(strict by default, pairing opt-out threaded through).

**Out of scope, verified no silent loss:** `Quotient` and `Atan2` do not
broadcast at all (inert even at matched lengths — a coverage gap, not a
truncation; adding `broadcastable` signatures would be a separate feature).
`GCD`/`LCM`/`Max`/`Min` are flatten-REDUCERS over their collection arguments
(`GCD([4,6],[8,10])` = 2), not element-wise maps — ragged input is
well-defined. `Equal`/`NotEqual` on two collections is whole-collection
equality (mismatched lengths → definitively `False`/`True`). A comparison
with `Nothing` is whole too: `Equal([1, Missing], Nothing)` is `False`, not a
list, whatever the cells hold, because `Nothing` is not a scalar to pair with
each cell. `Dot`/`Cross` error on dimension grounds of their own.

**Known residues (tracked in ROADMAP):** a late-resolving mismatch inside
the lazy variadic `Map` can still truncate. A non-indexed collection operand
(`Add(L, Naturals)`) is lifted like a scalar, producing inert `Naturals + 1`
cells — arguably deserving its own ruling. (`Covariance`/`Correlation`
originally answered `unexpected-argument` on a length mismatch; harmonized to
`incompatible-dimensions` same day. `Multiply` of two mismatched `List`
literals — and the unit-carrying variant `[1,2,3] · ([1,2]·Meter)` — stayed
inert-symbolic until 2026-07-27; the rank-1 fold in `mulTensors` now routes
through `broadcastLengthMismatch` and errors like `Add`. The rank-2
matrix-product mismatch is the `incompatible-dimensions` error of
`MatrixMultiply` since 2026-10-22: dimension compatibility there is
`MatrixMultiply`'s question, not a broadcast length.)

## `Multiply` of matrices (decision 2026-10-22)

`Multiply` of two matrices is the matrix product (as `MatrixMultiply`),
however the factors are written: literals, symbols that hold matrices, or
computed factors. A vector or a plain list times a vector or a plain list is
the product of each entry. A number times a matrix scales each entry.
`HadamardProduct` is the product of each entry of two matrices.

### Order, grouping and generated products (decision 2026-12-27)

Preserve the relative order of factors that can be matrices. This includes
parameters without a declared type, even when arithmetic suggests a numeric
type. In `c(v,w) = w*v`, the matrix on the left is `w`. A product can
commute or cancel only when this is valid for all the admitted arguments.
A scalar declaration or substitution can establish that condition later.
Free mathematical symbols still default to scalars. If a host may assign
matrices to them, declare their types before boxing the product.

Preserve grouping when the axes of a product can change. With
`x = y = [1,2]` and `A = [[1,2],[3,4]]`, `(x*y)*A` gives [13,18] and
`x*(y*A)` gives [7,20]. A sequence of factors in `Product` combines
from the left. The structured compiler uses these same operations on the
arguments of each call, regardless of the other products in the program.

When generating a product, check what it must mean after substitution.
For a matrix `W`, the derivative of `sin(t*W)` with respect to `t` has
entries `W[i,j]*cos(t*W[i,j])`. An ordinary product of two matrices
would mix entries. Inspecting the current value alone cannot justify
that rewrite for a derivative stored before `W` is assigned. The
[comparison for CE-5321](plans/2026-12-26-shape-specialization.md#a-derivative-needs-a-cellwise-product)
shows why. When rank is unresolved, leave the multiplication as an
application of a function with two broadcastable number parameters.
Keep the entire scalar derivative formula inside the function, including
the square in the derivative of `arctan`.
The arguments then supply corresponding cells when they have values.
A list of lists can have rows of unequal lengths, so its derivative uses
this rule whether it receives those rows before or after differentiation.
When the factors are known matrices and the outer formula already acts
cell by cell, the derivative can use `HadamardProduct` directly.
A written matrix product still takes the ordered product rule.

### Determining shape

A value of type `list<list<number>>` is a matrix only when its rows have one
length. When they do not, the product with a vector pairs each row with one
number: `[[1, 2], [3]] · [1, 2]` is `[[1, 2], [6]]`. So the static type of the
product of a `list<list<number>>` and a vector is
`list<list<number>> | list<number>`.
A call of unknown type that stays unevaluated is one cell, as in `Shape`. So
`[[a(t), 2], [3, 1]]`, with `a` not declared, is a matrix in a product, in an
integer power and in the matrix operators (`Determinant`, `Inverse`, …),
although its type `list<list<unknown>>` has no dimensions
(`boxed-expression/call-cells.ts`).
A symbol that can hold a number or a list is not read as one cell: a parameter
with no declared type, or a symbol declared `any`. `[[x, 1], [2, 3]]` is a
matrix when `x` is a number, and is not one when `x` is a list, so its product
with a matrix or a vector stays as written until `x` has a value
(`hasCellsOfUnknownRank()`). So does its power, when the exponent is an integer
or has no value and may be an integer. The operation applies to each entry at
once when no value of `x` gives a matrix: rows of different lengths, a cell
that is a string, a number beside a row and, for a power, an absent cell. A list
such as `[[x, x], [2, 3, 4]]` still waits, because its first row is itself a
matrix when `x` is a list.
The same rule applies to a row that is a list by its type and has no value, as
in `[v, v]` with `v: list<number>`: the product with a vector or a matrix, and
the integer power, stay as written until `v` has a value
(`hasRowsWithoutValue()`). `simplify()` does not read the value of a variable,
so it keeps such a product also when `v` has a value.
The same rule applies to a collection whose elements cannot be read before a
symbol has a value, as a row or as a factor: `Take(v, 2)`, `Filter(v, f)`,
`Range(1, n)` (`isCollectionWithoutElements()` in
`boxed-expression/tensor-view.ts`). The length of `Take(v, 2)` is known, but a
walk of it gives no element, so `isFiniteCollection` does not tell that it can be
read. `[[5, 1], [2, 3]] * Take(v, 2)` stays as written, and so does
`[5, 6] * Take(u, 2)` with `u: list`, whose elements may be rows. The product of
two vectors, `[5, 6] * Take(v, 2)` with `v: list<number>`, is still a lazy `Map`
over their elements. A `Filter` or a `TakeWhile` of a list with a value, whose
condition reads a symbol with no value, is such a collection too: a walk of it
stops at the first condition that is not decided.
A parameter of a function literal that may receive a list (no declared type, or
a type that admits a list) can be a number or a row also when a use in the body
types it as a number: `[x, y] * [5, 6]` types `x` and `y` as numbers, and is a
matrix product when the arguments are rows. The product and the integer power
then stay as written in the body
(`readsPossibleList()` in `boxed-expression/tensor-view.ts`), so
`simplify()` computes `[[5, 1], [2, 3]] * [x, y]` only when the parameters are
declared as numbers. A symbol that is not declared, and is not a parameter, is a
number.
The same applies to a cell that has the value of such a parameter: `2x`, a branch
of `If` or `Which`, and a row `m[1]`, `first(m)` or `last(m)`. A product or a
power that waits keeps its shape when its coefficient is 0: `P - P` is `0 * P`,
not the number 0. Its integer power is not distributed: `([x, y] * [5, 6])^2` is
not `[x, y]^2 * [5, 6]^2` when `x` and `y` are rows.
A product of such a parameter and a collection or a point waits in the same way
(`hasPossibleListCofactor()` in `boxed-expression/arithmetic-mul-div.ts`):
`x * [5, 6]` is `[5x, 6x]` only when `x` is a number, and is the product of the
matching elements when `x` is a list. So `simplify()` of `x => x * [5, 6]` keeps
the product, also for `x * (5, 6)` and `x * (1..2)`, and so does `evaluate()` for
a symbol declared `any` with no value.
Every other element-wise operation waits in the same way when it is evaluated
(`hasUnresolvedCollectionOperand()` in `collection-utils.ts`): `x + [5, 6]`,
`[5, 6] / x` and `x < [5, 6]` stay as written until `x` has a value, as they do
for `x: number | list<number>`. An operand that reads such a symbol waits too: a
branch of `If`, or the point in `x * (5, 6) + [(1, 1), (2, 2)]`
(`awaitsPossibleList()` in `boxed-expression/tensor-view.ts`).
Compiled code follows the same rule where the type of the factors states
that they are matrices; the interval-js target refuses a product of lists
that may be matrices at run time (the code throws, and the runner answers
`entire`, "cannot bound this") instead of answering `empty`, "no value".

### Products, quotients and powers

- `Divide(p, q)` of two matrices stays the quotient of each entry, while
  `p·q^-1` is the matrix product with the inverse of `q`.
- At boxing, the reciprocal of an undeclared call of unknown type follows
  the same rule as an undeclared symbol. `g(x)^(-1)` becomes `1/g(x)`.
  If the host later assigns a matrix function, this quotient still divides
  each entry. Declare the result before boxing to preserve the inverse.
  A declaration such as `(any) -> any` suffices. The call still keeps
  its position in a product with a matrix.
- `Exp` of a matrix, and a power of a matrix with an exponent that is not an
  exact integer, apply to each entry. `Exp([[0, 1], [1, 0]])` is `[[1, e], [e, 1]]`,
  not the matrix exponential, and `[[4, 9], [16, 25]]^{1/2}` is `[[2, 3], [4,
  5]]`. An integer power is the matrix power. An exponent that is not known
  to be an integer or a non-integer (`A^n` with `n` an unknown or a `real`)
  keeps the power unevaluated until `n` has a value; an exponent declared
  `integer` gives `MatrixPower(A, n)`. A list whose rows are ranges, lazy
  collections or calls (`[1..2, 3..4]`, `[M[2], M[1]]`) is the matrix of the
  values of those rows, in a power as in a product; rows of different lengths
  are not a matrix, and their power applies to each entry. Because `Multiply`
  of two
  matrices is the matrix product but these functions apply to each entry, a
  rewrite rule that combines powers of the same base (`e^a·e^b = e^{a+b}`,
  `x^{1/2}·x^{1/2} = x`) is wrong when the factors are matrices.
- A written exact integer exponent and an inexact exponent with the same
  machine value select different operations. For `A = [[1,2],[3,4]]`,
  `A^2` gives [[7,10],[15,22]] and `A^2.0` gives [[1,4],[9,16]].
  Keep the exactness of the exponent when lowering a call. An ambiguous
  computed exponent must never silently choose the wrong operation.
