# How a function binds a collection argument — one rule

**Status: APPROVED 2026-11-28 (P1–P5, the three phases of section 7). Phase 1
is on `main` (`a4b63ebe0`). Phase 2 is approved (user, 2026-11-28; the
decisions are in `issues/CE-1962.md`), and all its stages are done on the
branch `binding-model-phase2`, which merges to `main` after phase 1 has
shipped and Tycho's corpus run has passed; the cortexjs.io pages and the
Tycho row are published and answered at the merge. The
decisions this reverses (section 2a) are approved as a group.** Prompted by GitHub
issue #665. Reviewed 2026-11-28
(Claude and Codex; 19 findings, all applied in this version).

## 1. The rules today

`docs/BROADCAST-MODEL.md` item 1 and the 2026-08-08 plan
(`2026-08-08-broadcastable-param-semantics.md`) give a list argument at a
parameter of a user function one of two treatments: the call maps over the
list (one call per element), or the parameter receives the list whole. Which
one applies depends on twelve rules:

| # | Parameter | List argument | Source |
|---|---|---|---|
| R1 | no declared type, or `unknown` | maps, to the leaves | user decision 2026-10-15 |
| R2 | declared scalar (`real`, `integer`, …) | maps; a tuple argument maps too | BROADCAST-MODEL item 1, user decision 2026-10-03 |
| R3 | declared `broadcastable<T>` | maps; same as R2 when `T` cannot hold a list, except that a tuple stays atomic | plan 2026-08-08, amended 2026-10-24 |
| R4 | declared `any`, `expression`, `value`, or a collection | whole | user decision 2026-10-30, #488 |
| R5 | declared a tuple type | maps over a list of points | `pointListParamSlots()` |
| R6 | no declared type, tuple argument | whole (a list argument maps) | user decision 2026-10-03 |
| R7 | no declared type, read by index | whole, typed as a tuple | user decision 2026-11-14 |
| R8 | no declared type, read by `Length` and other collection uses | whole | usage inference |
| R9 | no declared type, written (`Assign`) | maps, whatever the uses | user decision 2026-11-22, CE-1507 |
| R10 | no declared type, a sibling binds whole | maps | user decision 2026-11-22, CE-1697 |
| R11 | no declared type, a self-call passes it a collection | whole | user decision 2026-10-08 |
| R12 | operator with a JavaScript `evaluate` handler | `broadcastable` flag: `true` maps (lists, tensors, tuples), `false` (default) is `incompatible-type` | `OperatorDefinitionFlags` |

What makes this hard to use, measured on the current source (2026-11-28):

- The `broadcastable` flag decides R12 only. On a function whose body is an
  expression it has no effect: `broadcastable: false` and then assigning
  `Function(5, s)` gives `g([5, 5]) = [5, 5]`.
- `broadcastable<integer>` and `integer` mean the same thing at a
  parameter. Nothing means "an integer, and a list is an error" for a
  function written as an expression; a JavaScript operator gets that
  meaning by default.
- Epsil has no syntax for the flag.
- Whether an untyped parameter maps depends on how the body uses it
  (R7–R11), so the same argument binds differently in two functions that
  differ only in their bodies. #665 shows two such cases: an unused
  parameter sets the map length, and an accumulator passed to `self(…)`
  is mapped.
- `g(A) := A^2` on `[[1,2],[3,4]]` gives `[[1,4],[9,16]]`, while
  `[[1,2],[3,4]]^2` written directly gives the matrix power. A call is not
  the body with the argument put in place of the parameter.

## 2. Proposal

One rule for every function, however it is defined (expression body,
JavaScript handler, Epsil, `Apply` of a literal):

> **A parameter receives its argument whole. A parameter declared
> `broadcastable<T>` maps the call over a collection argument.**

- **P1. No declaration (or `unknown`): whole.** The argument is put in
  place of the parameter, and the operators of the body decide what happens
  to it. An inferred parameter type types the body only; it never rejects
  an argument. Only a declared type is strict (P2). R1, R6, R9, R10 and R11
  are removed; R7 and R8 stay as rules of body typing, not of binding.
- **P2. A declared type other than `broadcastable<T>` is strict.** A list
  at `s: integer` is `incompatible-type`, as for a JavaScript operator whose
  `broadcastable` is `false`. R2 and R5 are removed. Section 2c says when
  the error is raised.
- **P3. `broadcastable<T>` is the opt-in to mapping.** One meaning at every
  function from phase 2 on (section 2b).
- **P4. The type is the only spelling.** No keyword or modifier: Epsil and
  MathJSON write `x: broadcastable<real>` (user decision 2026-11-28).
- **P5. The `broadcastable` flag goes; built-in signatures carry the type**
  (section 4a). `Sin` is declared `(broadcastable<complex | quantity>) ->
  number` instead of `(complex | quantity) -> number` with
  `broadcastable: true`. A body made of built-ins still maps element by
  element: `g(x) := Sin(x) + 1` gives `[sin 1 + 1, sin 2 + 1]` on `[1, 2]`
  under P1, because `x` binds the list whole and `Sin` maps over it.

An overload set (a user function with several clauses) is an exception to
P3, as it is today (2026-08-08 plan, open ruling 1): it binds a collection
whole even when one clause declares `broadcastable<T>`, for value and type
alike. With `m(x: broadcastable<value>) := (x, x)` and `m(s: string) := s`,
`m([1, 2])` is `([1, 2], [1, 2])`, typed `tuple<value, value>`: in the body
of the clause the parameter is a `value`, and a list is a `value`. When the
collection is not a `T`, the result of the clause is the result for one `T`
and does not describe the call, which is typed `unknown`
(`collectionAtBroadcastableClause()`, `call-result-type.ts`): with
`m(x: broadcastable<number>) := x + 1` and the same second clause,
`m([1, 2])` is `[2, 3]`, typed `unknown`, and `m(3)` is typed `number`.
Choosing the clause before the binding is a separate task.

### 2a. Decisions this reverses

Approved as a group by the user on 2026-11-28. The values are derived from
the rules unless section 5 measures them.

| Decision | What it said | Under this plan | Example (today → after) |
|---|---|---|---|
| 2026-10-15 (R1) | an untyped parameter maps to the leaves | binds whole | `g(A) := A^2` on `[[1,2],[3,4]]`: `[[1,4],[9,16]]` → `[[7,10],[15,22]]` (measured) |
| BROADCAST-MODEL item 1 (R2), the user-function part of 2026-09-26 | a scalar parameter maps over a list | `incompatible-type`; strict lengths stay for `broadcastable<T>` | `g(s: integer) := 5` on `[5, 5]`: `[5, 5]` → `incompatible-type` |
| 2026-10-03, scalar part (R2) | a scalar parameter maps over a tuple | `incompatible-type` | `((u: real) ↦ 7)((3, 4))`: `(7, 7)` → `incompatible-type` |
| `pointListParamSlots()` (R5) | a tuple parameter maps over a list of points | `incompatible-type`; `broadcastable<tuple<…>>` maps | `h2(v: tuple<number, number>)` on `[(1,2),(3,4)]`: one call per point → `incompatible-type` |
| 2026-11-22, CE-1507 (R9) | a written untyped parameter maps | binds whole | `g(n) := Block(Assign(n, Range(1, n)), Sum(n))` on `[3, 4]`: `[6, 10]` → `Range` receives the list (classified in phase 2) |
| 2026-11-22, CE-1697 (R10) | an untyped sibling of a whole parameter maps | binds whole | `f([1,2,6], [1,2])` of section 3: `[3, 6]` → recursion limit (measured) |
| 2026-08-08 rule 4, "tuples stay atomic" (R3) | `broadcastable<T>` does not map over a tuple | maps over a tuple when `T` cannot hold one (section 2b) | `(x: broadcastable<number>) ↦ x + 1` on `(1, 2)`: `incompatible-type` → `(2, 3)` |
| BROADCAST-MODEL corollary "a tuple beside a list is a participant" | a built-in operator reads a tuple beside a list by position | a tuple never zips with a list: it is repeated whole in each cell (user decision 2026-11-29, section 2b) | `Power((1, 2), [3, 4])`: `[1, 16]` → `[(1, 8), (1, 16)]`; `Power((1, 2), [3, 4, 5])`: `incompatible-dimensions` → `[(1, 8), (1, 16), (1, 32)]` (measured) |

R6 (2026-10-03, untyped tuple whole), R7 (2026-11-14), R8 and R11
(2026-10-08) give the same binding under P1 and are removed as special cases
only. R4 (2026-10-30) is unchanged.

### 2b. What `broadcastable<T>` maps over

From phase 2 the same rule holds at a built-in and at a user function. At a
parameter declared `broadcastable<T>`:

- An indexed collection (a list, a tensor, a lazy collection) is always
  mapped, also when `T` admits it whole (`T = value`): rule 1 of the
  2026-08-08 plan, "broadcast wins", is kept.
- Any other argument that is a `T` binds whole (a number, a string at
  `broadcastable<string>`, a point at `broadcastable<tuple<…>>`).
- A tuple that is not a `T` is mapped. An equation is not mapped: the flag's doc comment says
  it is (`types-definitions.ts:2895`), but on the current source
  `Sin(x = 1)`, `Multiply(x = 1, 2)` and `Add(x = 1, 2)` are
  `incompatible-type`, and this plan keeps that. When `T` cannot hold a list, the map
  goes to the cells at every rank (the 2026-10-24 amendment); when it can,
  one rank (2026-08-08 rule 2). A tuple is mapped only when `T` cannot hold
  a tuple, so a list of points at `broadcastable<tuple<number, number>>`
  maps one point per call.
- Each mapped element must be a `T`; otherwise the element is a loud
  `incompatible-type` that names `broadcastable<T>`.
- Two or more mapped arguments must agree in length
  (`incompatible-dimensions`; BROADCAST-MODEL item 1). A tuple never zips
  with a list: beside a list it is repeated whole in each cell, its length
  is not compared, and each cell maps over its components
  (`Power((1, 2), [3, 4])` is `[(1, 8), (1, 16)]`; BROADCAST-MODEL,
  corollary rules). Only when every mapped argument is a tuple do the tuples
  supply the cells and their lengths have to agree. A scalar lifts.
- A parameter that is not `broadcastable<T>` is not part of the map: its
  argument is passed whole to each call (and checked under P2).

The engine keeps a per-position plan, built from the signature: which
positions map, at which rank, and which bind whole. Validation, eager and
lazy mapping, the length check, result typing and compilation read that
plan. The operator-wide boolean ("some parameter is `broadcastable<T>`")
survives only as a capability query (Tycho's `at-index-semantics.ts:1352`
reads it). In particular `lazyBroadcastMap()` and the eager path pass only
the mapped positions to `broadcastLengthMismatch()`
(`collection-utils.ts:1428`): in `f(L: list<number>, n:
broadcastable<integer>)`, `f([1, 2, 3], [4, 5])` maps over `n` and passes
`L` whole to both calls.

### 2c. When the P2 error is raised

- At boxing, when the static type of the argument is known and is not a
  `T`: `g(s: integer) := 5` then `g([5, 5])` boxes to an
  `incompatible-type` error at the argument, and the call has the type
  `error`. This is the check that a built-in argument gets today.
- At evaluation, when the static type does not decide (the argument is
  `unknown`, or a union that holds a `T`): `g(a)` with `a` undeclared and
  later assigned `[5, 5]` evaluates to `incompatible-type`.
- A function declared first (`function g(s: integer)`) and assigned later
  is checked against the declared signature. Tycho declares its functions
  this way (`SCALAR_PARAM_RULE`), so its scalar slots must become
  `broadcastable<number>` before it adopts phase 2.

### 2d. Edge cases

| Argument and parameter | Value |
|---|---|
| empty list at `s: integer` | `incompatible-type` |
| empty list at `broadcastable<integer>` | `[]` |
| empty list at an untyped parameter | the body with `[]` in place |
| set, dictionary, record or string at `broadcastable<number>` | not mapped (not indexed): `incompatible-type` |
| string at `broadcastable<string>` | binds whole (a `T`) |
| tuple `(1, 2)` at `broadcastable<number>` | `(f(1), f(2))` (section 2b) |
| `(a: broadcastable<number>, b: number)`, lists at both | `incompatible-type` for `b` |
| two `broadcastable<number>` lists of lengths 3 and 2 | `incompatible-dimensions` |
| variadic `broadcastable<number>+` | each argument is a mapped position |
| optional `broadcastable<number>?` left out | no mapped position; the call is not mapped |
| lazy or infinite collection at `broadcastable<number>` | a lazy map (the lazy threshold of 2026-08-08) |
| collection of unknown length (`Range(1, N)`, `N` unassigned) at `broadcastable<number>` | a lazy map, on each route (named, `Apply`, a function held by a declared symbol) |
| `broadcastable<number \| list<number>>` | `T` can hold a list: one rank |
| `number \| list<number>` (no `broadcastable`) | binds whole; a matrix is `incompatible-type` |
| overload set with a `broadcastable` clause | whole (section 2) |

Each row is an acceptance test of phase 2.

## 3. What changes in values

Most bodies give the same value under P1, because the operators inside them
map: `If(x > 0, 1, 0)` on `[1, -1]` gives `[1, 0]` for `x` untyped and for
`x: any`, and `Length(u)` already binds whole (`2` on `[3, 4]`). A value
changes where the body uses the argument in a way that is not element by
element:

| Program | Today | Under P1–P3 |
|---|---|---|
| `g(A) := A^2`, `g([[1,2],[3,4]])` | `[[1,4],[9,16]]` | `[[7,10],[15,22]]` |
| `g(s) := 5`, `g([1, 2])` | `[5, 5]` | `5` |
| `Apply(Function(s, s, r), [1,2,3], [])` (#665) | `incompatible-dimensions` | `[1, 2, 3]` |
| #665 accumulator `f(f, [1,2,3], [])` | `[]` | `[3, [2, [1, []]]]` |
| `f(L, n) := Which(n = 0, 0, True, Mean(L) + f(L, n - 1))`, `f([1,2,6], [1,2])` (CE-1697) | `[3, 6]` | "Recursion limit exceeded"; `n: broadcastable<integer>` gives `[3, 6]` |
| `g(s: integer) := 5`, `g([5, 5])` | `[5, 5]` | `incompatible-type` |
| `h2(v: tuple<number, number>) := v[1] + v[2]`, on a list of points | one call per point | `incompatible-type`; `broadcastable<tuple<…>>` maps |

The first five rows are measured under variant B (section 5); the last two
are derived (P2 is not prototyped). The CE-1697 row keeps the recursion
limit error as its accepted result, with a test; no new diagnostic is added
(the remedy is the declaration).

## 4a. Replacing the `broadcastable` flag with the type

Counted on 2026-11-28 by loading `getStandardLibrary()`: 232 operator
definitions are `broadcastable` (a text search for `broadcastable: true`
finds 208: some are set through a shared object); 16 of them have
`broadcastExemptions`. By library: arithmetic 74, number-theory 55,
trigonometry 37, special-functions 24, colors 10, logic 9, relop 6,
combinatorics 6, statistics 6, core 3, fractals 2. The flag is read at 82
sites in 24 files under `src/`. The list with signatures, exemptions and
the `lazy` flag: `docs/plans/2026-11-28-parameter-binding-census.tsv`.

Most signatures change mechanically: 127 of the 232 have one parameter,
86 have a fixed number of parameters, 18 are variadic, and `Symbol` has
no signature; the commonest parameter types are `integer` (32),
`complex | infinity` (31), `number` (16). Examples, with the result type
left as it is (see "Result types" below):

| Operator | Today (with `broadcastable: true`) | Phase 1 |
|---|---|---|
| `Sin` | `(complex \| quantity) -> number` | `(broadcastable<complex \| quantity>) -> number` |
| `Factorial` | `(complex \| infinity) -> number` | `(broadcastable<complex \| infinity>) -> number` |
| `And` | `(boolean+) -> boolean` | `(broadcastable<boolean>+) -> boolean` |
| `BesselJ` | `(order: complex, z: complex \| infinity) -> number` | `(order: broadcastable<complex>, z: broadcastable<complex \| infinity>) -> number` |
| `Ceil` | `(x: real \| signed_infinity \| ~oo, step: real?) -> real \| signed_infinity \| ~oo` | `(x: broadcastable<real \| signed_infinity \| ~oo>, step: broadcastable<real>?) -> real \| signed_infinity \| ~oo` |
| `Mandelbrot` | `(c: complex, maxIterations: integer) -> real` | phase 1: both positions `broadcastable<…>`; phase 2: no position maps (user, 2026-11-28), and `Julia` likewise |

### Phase 1: the flag becomes the type, values unchanged

- Every position that the flag maps today is declared `broadcastable<T>`:
  all positions of the 232 definitions, except the 12 whose `T` can hold a
  list (below), which keep `broadcastable: true` in phase 1. Phase 1 does
  not narrow any definition; the per-definition review is phase 2.
- At a built-in, a `broadcastable<T>` position keeps every arm of the flag
  in phase 1: cells at every rank, tuples, and leaf mapping when `T` can
  hold a list. These are the arms that section 2b adopts for every function in
  phase 2, except leaf mapping for a `T` that can hold a list.
- The `broadcastable` property of a boxed definition stays, derived from
  the signature (some position is `broadcastable<T>`); it is the capability
  query that hosts read (Tycho needs it). Because no built-in has mixed
  positions in phase 1, the read sites keep reading that boolean; the
  per-position plan for built-ins (section 2b) comes with the first mixed
  built-in, in phase 2. Conditional threading (`Sin(If(c, 3))`,
  `liftsConditionalOperands`) also rides on the boolean; phase 2 gives it a
  home of its own. Implementation:
  `2026-11-28-binding-model-phase1-implementation.md`.
- `broadcastExemptions` stays: it describes what a handler does with a
  tensor or a tuple (the matrix product of `Multiply`), which a parameter
  type does not express.
- User functions keep the 2026-08-08 semantics of `broadcastable<T>` in
  phase 1, so in phase 1 the type still has two meanings at a `T` that can
  hold a list or at a tuple argument. Phase 2 removes the difference.

The phase 1 invariant: **no value changes; every change of a type string,
an operator type (`ce.box('Sin').type`), a result type or an error text is
listed and measured.** Acceptance tests, on the eager and the lazy path:
`Sin((1, 2))` is `(sin 1, sin 2)`; `Power((1, 2), [3, 4])` is `[1, 16]`
(phase 2 changes it, section 2b);
`Add(Equal(x, 1), 2)` and `Multiply(Equal(x, 1), 2)` stay
`incompatible-type`; `Sin(Range(1, 1e8))` stays a lazy `Map` of count
`1e8` (all four measured on the current source); the full suite shows no
value change. A mixed built-in (a position marked and one not) is a phase 2
acceptance test.

**The deprecated flag on an external definition.** `OperatorDefinition`
keeps accepting `broadcastable: true` until the release after phase 2. The
deprecation starts in phase 2, when a `broadcastable<T>` parameter maps a
handler operator by itself (`issues/CE-1966.md`); in phase 1 the flag is
still the only way to map one:

- The flag keeps working unchanged, and the engine warns once per
  definition that it is deprecated. Its signature is not rewritten: a
  rewrite changes only the printed signature, and for `any`, `value`, a
  generic or no signature no rewrite gives the same values (one rank
  instead of leaves).
- After removal, `broadcastable: true` is an error at definition time that
  says to declare `broadcastable<T>` parameters.

**Definitions whose `T` can hold a list** (about 12): `Add (value+)`,
`Equal (any, any)` and the five other relational operators
`(any, any*)`, `String (any*)`, `Remainder (T, T)`, `Conjugate (T)`,
`Chop (x: T, …)`, `Symbol` (no signature). In phase 1 they keep the flag's
leaf mapping. In phase 2 each either narrows its parameter type (for example
`Remainder (broadcastable<real>, broadcastable<real>)`) or keeps its own
handler, decided per definition.

**As implemented, 2026-12-06 (user decision: the flag goes altogether).**
This replaces the three paragraphs above and the sentence of "Phase 1" that
keeps the `broadcastable` property of a boxed definition.

- The key `broadcastable` of an operator definition throws, with `true` and
  with `false`, and a boxed definition has no `broadcastable` property.
- The twelve definitions declare every parameter `broadcastable<T>` with
  the `T` they had: `Add (broadcastable<value>+)`, the relational operators
  `(broadcastable<any>, broadcastable<any>*)`, `String (broadcastable<any>*)`,
  `Remainder` and `Conjugate` with `broadcastable<T> where T: number`,
  `Chop`, and `Symbol (broadcastable<any>*) -> unknown`. No value and no
  call type changes (the full suite, 92,540 tests, with no test changed).
  For a `T` that can hold a list, the operator-wide map of a library
  definition goes to the leaves; that is the value of the one-rank rule of
  section 2b applied again to each row, for an operator whose value on a
  row is the map over the row. `Equal` and `NotEqual` keep the exemption
  `whole-collection-compare`.
- The engine keeps one derived boolean, `_mapsEveryOperand` (internal),
  set in `_BoxedOperatorDefinition._update` from the signature: a library
  definition whose every parameter is `broadcastable<T>`, or a handler
  operator or a clause set whose every parameter is `broadcastable<T>`
  with a `T` that holds neither a list nor a tuple. Hosts read it with the
  exported function `mapsEveryOperand(def)` (Tycho's `cutListToLength`,
  `issues/CE-2510.md`).
- A copy (a spread of a boxed definition) or an extension maps as the
  original while its parameter types are the same
  (`_mapsEveryOperandFrom`, `keepsMappedParameters()`). `addSignature`
  keeps the mapping when no parameter of an added arm takes a list or a
  tuple whole (`signatureTakesNoCollectionWhole()`); an added arm such as
  `(list<real>) -> real` ends it, for a library operator too, because the
  operator-wide map would give that arm one element at a time. Other
  parameter types are decided by their own `broadcastable<T>`.

**Result types.** Today the result-type lift is generic for flagged
operators. Recommended: the result type is computed from the plan, as for a
user function (2026-08-08 rule 5), so signatures keep `-> number`. To be
measured in phase 1: which printed operator types change.

**Printed signatures** get longer (the `OPERATORS` docs, Epsil completion).
A shorter spelling of `broadcastable<T>` is phase 3. `[T]` was suggested;
it reads as a list type to many readers, and the comment at
`src/common/type/types.ts:34` still shows `[number]` as a list, although
the grammar (line 988) has no bracket shorthand.

## 4. Impact on Tycho

From `~/dev/tycho/docs/COMPUTE_ENGINE.md`, "Declaring user functions":

- Tycho declares a parameter `number` when every use of it is scalar
  (`SCALAR_PARAM_RULE`), and relies on a list at a `number` slot mapping.
  That document already says this "is what CE's planned
  restrictive-default flip would change". Under P2 those slots become
  `broadcastable<number>`.
- A point parameter is declared as a bare `tuple<…>` and relies on R5.
  Under P2 it becomes `broadcastable<tuple<…>>`.
- Every other parameter is declared `unknown`. Under P1 it binds whole.

Tycho's answer (session `tycho-desk`, 2026-11-28, read from Tycho source; no
corpus run, the Desmos corpus is not on the Windows machine):

- **P1 is the Desmos model.** Desmos evaluates the body with the whole list
  in place of the parameter, and each operation broadcasts (measured on the
  live calculator, Tycho `src/graph-paper/graph/broadcast-positions.ts:75-84`):
  `f(x)=5` on `[1,2,3]` gives `5`; `r(p)=max(0,p[1])` gives `r([3,-1]) = 3`;
  `f(n)={n<3:[1,2],-1}` gives `f([1,5]) = [1,-1]` (21 readings, Tycho
  `STATUS_REPORT.md:5428-5452`). Today Tycho forces whole binding with a
  `real | list<real>` union; P1 makes it unnecessary.
- **Where P1 differs from Desmos**, a CE operator means something else than
  the Desmos one: `f(x)=max(x,2)` is `[2,2,3]` in Desmos and `3` in CE
  (CE `Max` reduces over a list); a list `Sum`/`Product` bound, `Range`
  operands, integral limits. Tycho already computes that parameter set and
  will declare it `broadcastable<number>`.
- **Migration:** a medium Tycho change. Signature emitters change bare
  `tuple<…>` and stated scalars to `broadcastable<…>`; the by-reference paths
  that rely on CE mapping an untyped callee declare their parameters
  `broadcastable<…>`; about 12 Tycho tests pin the current mapping.
- **The flag:** Tycho reads it once (`at-index-semantics.ts:1352`) and sets it
  nowhere. It needs the derived capability query exported or documented
  (phase 1).
- **Engine-wide is acceptable**, with three conditions: (a) unequal lengths —
  Desmos zips to the shorter list (Tycho fixture
  `tests/fixtures/desmos-ground-truth/semantics/zip-unequal-lists.json`),
  while P3 keeps CE's strict lengths (user decision 2026-09-26), so Tycho
  keeps its own lowering (`list-zip.ts`); (b) the change ships in one CE
  release with a CHANGELOG migration note; (c) a Tycho corpus run before
  Tycho adopts it.
- **Measured in Desmos afterwards:** recursion with a list argument, a
  point of lists inside a list, one list and one scalar argument (section
  5). Not measured: a point parameter over a list of points.

The 2026-08-08 plan lists this change as its last step ("the default flip
itself") and leaves open whether it is engine-wide or a host policy. This
plan makes it engine-wide: a host policy would keep two binding rules.

## 5. Measurement

Prototype of 2026-11-28, full suite run locally (baseline at `f52f2b685`:
0 failed of 88535 tests, 741 s).

- **Variant A** (an untyped parameter whose every use is a direct argument
  of a call to another user function binds whole): rejected. It fixes no
  witness, makes nearly every wrapper (`g(t) := f(t) + 1`) decline in
  compiled code, widens result types to `any`, turns the CE-1697 pairing
  into a cross product, and the suite did not finish (worker out of memory,
  over 1200 s with 634 files unrun; 143 failures in the files that ran).
- **Variant B** (P1 alone: `unknown` treated as a wide type in
  `isWideParameterType()`, a 3-line change; scalar declarations keep
  mapping): 489 failed tests in 113 files, 765 s. Grouped by an automatic
  split of the messages, checked by reading about one failure per file:
  - type pins (`(unknown) -> number` becomes `-> any`, `list<number>`
    becomes `number`): about 93;
  - compiled code (a decline code changes, or a call over a list at an
    untyped callee declines where it compiled): 69;
  - value or other: 319; recursion limit or timeout: 8.

Value changes found under B, besides the ones of section 3:

- **A tuple built from the parameter does not map.** `t ↦ (t, t^2)` over
  `[1, 2]` gives `([1,2], [1,4])` instead of `[(1,1), (2,4)]`. This breaks
  point lists in graphing. Remedy in section 6.
- **Operators that do not broadcast now receive the list:** `Range`,
  `Take`, `Element` (`["True","False"]` becomes `"False"`), `Mean(L) + L·k`
  (`incompatible-dimensions 3 vs 2`). Classified in phase 2 (section 7).
- **A lazy map loses its outer step under the prototype.** With `f`
  assigned `x ↦ x^2 + 1`, `f(Range(1, 1e8))` gives
  `Add(Map(x ↦ x^2, Range(1, 1e8)), 1)`, an `Add` left unevaluated around
  a lazy `Map`: nothing is computed eagerly, but the result is not a lazy
  collection (`count` and `at()` fail). On HEAD the same body gives a lazy
  `Map` of a `Map` when written directly (`Add(Power(Range, 2), 1)`), through
  `Apply` with `x: any`, and through a named function with `x: any`. Only
  the named route with an untyped parameter misses the lazy lift of `Add`.
  Phase 2 requirement: with `f := x ↦ x^2 + 1`, `f(Range(1, 1e8))` is a
  lazy collection, `count` is `1e8` and `at(3)` is `10`, on the named, the
  `Apply` and the `DefineFunction` routes.
- Arguably better: the #665 cases, `[[1,2]]` becomes `[1,2]` in two
  list-builder tests, `take(a, 2)` on a list argument gives a value instead
  of one error per element.

The patches and suite logs of the prototype were in the session scratchpad
and are not kept; variant B is the 3-line change described above. P2–P5 are
not prototyped.

Desmos captures for phase 2, measured by Tycho on 2026-11-28 (calculator
API v1.11, oracle file `tests/fixtures/desmos-ground-truth/semantics/binding-model.json`
in the Tycho repo), with `L = [1, 2]`:

| Case | Desmos | Under this plan |
|---|---|---|
| (a) `f(L,n)={n=0:0, mean(L)+f(L,n-1)}`, `f([1,2,6],[1,2])` | `[3, 6]`, no error; one call per element of `n`, `L` reaches `mean` whole | the recursion limit with `n` untyped; `[3, 6]` with `n: broadcastable<integer>` (section 3) |
| (b) `[(L, L^2)]` | error "Cannot store a list of points in a list." | a list holding one list of points; CE does not refuse it (a nested list is a CE value; the refusal is Tycho's) |
| (c) `(L, 5)` | `[(1,5), (2,5)]` | the same (`PointList`, a scalar coordinate repeats) |
| (d) `f(t)=(t,total(t))`, `f([1,2,3])` | `[(1,6), (2,6), (3,6)]`: whole substitution | the same (P1 and section 6) |
| (e) `g(a,b)=a+b`, `g([1,2],10)` | `[11, 12]` | the same (P1; `Add` lifts the scalar) |
| `(L, L^2)`; `h(t)=(t,t^2)`, `h(L)` | `[(1,1), (2,4)]` both | the same (section 6) |

Case (a) shows that Desmos does not substitute the whole list through a
recursion: it maps over the counter. CE does not infer this (inferring it is
R10 and R11, which P1 removes); a host that wants the Desmos value declares
the counter `broadcastable<integer>`, and Tycho emits that for a parameter
that a self-call changes.

## 6. Points built from a parameter (phase 2)

Remedy agreed with Tycho (2026-11-28): **a LaTeX point `(a, b)` in a
function body parses to `PointList` when a coordinate reads a parameter of
the enclosing function whose declared type is `unknown` or admits a list**
(`real | list<real>`, `list<number>`, `any`), as it already does when a
coordinate is a collection. A parameter declared with a scalar type, or
`broadcastable<T>` with a `T` that cannot hold a list, keeps `Tuple`: each
call receives a scalar there. Tycho declares list-admitting parameters for
list-branch piecewise bodies (`real | list<real>`) and width slots
(`list<number^N>`); in such a body Desmos gives a list of points (Tycho
oracle `binding-model.json` case H, `zip-unequal-lists.json` case Q). The
rule is limited to parameters: a free undeclared symbol is `unknown` at
parse time too, and `(a, b)` written outside a function keeps parsing to
`Tuple`, so round trips, `isSame`, pattern matching and `Solve` inputs
outside functions do not change.

Measured on the current source: `(L, L^2)` with `L: list<real>` parses to
`PointList(L, L^2)` and evaluates to `[(1,1), (2,4)]`; `(x, x^2)` with
`x: real` and `(t, t^2)` with `t` undeclared parse to `Tuple`.
`PointList(3, 9)` evaluates to the plain tuple `(3, 9)`, so the scalar call
keeps its value. `PointList` has the Desmos semantics (Tycho fixture
`zip-unequal-lists.json`, case Q: `([1,2,3], [10,20])` is
`[(1,10), (2,20)]`, zipped to the shorter list; a scalar coordinate
repeats). BROADCAST-MODEL records that a parsed LaTeX point is a pairing
constructor with these semantics, distinct from the strict lengths of
`broadcastable<T>`.

Rejected: a MathJSON `Tuple` of equal-length lists that broadcasts (Tycho's
`columns` layout relies on a code-built `Tuple(List, List)` staying a pair,
and Desmos zips unequal lengths); declaring point-returning parameters
`broadcastable<number>` (it maps where Desmos substitutes,
`f(t) = (t, total(t))`, and strict lengths error where Desmos zips).

Requirements:

- **Type.** The static type of `PointList(t, t^2)` with `t` unknown is
  `tuple<number, number>` today. It is computed per call site from the
  argument types: a `tuple<number, number>` for a scalar argument, a
  `list<tuple<number, number>>` for a list argument. It is never the union
  of the two, which compiled code declines (R4).
- **Serialization.** `serializeTuple()` and `readsAsPointList`
  (`latex-serialize-options.ts:77`) choose the explicit `Tuple` spelling for
  exactly the cases that the new parse rule would read as `PointList`: a
  `Tuple(t, t)` inside a function whose parameter `t` is `unknown` or
  admits a list prints so that it parses back as `Tuple`. Acceptance test: `Tuple` → LaTeX → parse
  inside an untyped function, evaluated with a list argument.
- **Blast radius.** Measured before the rule lands: the suite and the Tycho
  corpus with the parse rule alone.

## 6a. Compiled code (phase 2)

Under P1 a compiled call at an untyped callee settles the shape from the
static types of its arguments, at each call site: the body is typed with
the parameter read as the argument's type, and compiles when every node
then has a settled shape. With `f := t ↦ 2t` and `L: list<real>`, `f(L)`
compiles to `2·L` mapped as the body's `Multiply` maps, and gives `[2, 4]`
for `[1, 2]`; with `a: real`, `f(a)` compiles as today. A body whose shape
at a list argument is not settled declines (`f := t ↦ If(t > 0, t, [t])`).
Under variant B such a call declined; Tycho graphs `f(L)`, so the witness is
`plausible` and the call compiles.

- P2: an argument whose static type is not the declared type declines (the
  expression has the type `error`).
- P3: `_SYS.bcastFn` and the current element-wise call, driven by the
  per-position plan.

`docs/COMPILATION-MODEL.md` is rewritten where it describes the mapping at
an untyped parameter: the user-function paragraph (about lines 1364–1385)
and "Calls" (about line 3676).

## 7. Sequencing

**Phase 1 — the flag becomes the type.** Section 4a. A normal release.
Values unchanged; type and error changes listed. The derived capability
query is the `broadcastable` property of a boxed definition. The flag on an
external definition keeps working with no warning; its deprecation is
phase 2. Acceptance: the
tests of section 4a, a full suite with no value change.

**Phase 2 — P1, P2, section 2b, points, compiled code.** One breaking
release with a CHANGELOG migration note ("declare `broadcastable<T>` where
mapping is wanted"), after a Tycho corpus run and after Tycho's request is
answered. It also reviews the 232 definitions: `Mandelbrot` and `Julia` stop
mapping, and the definitions whose `T` can hold a list narrow or keep a
handler. Acceptance:

- every test that fails under phase 2 is classified as an accepted change
  (the test is updated, with the reason), a defect (fixed), or a program
  that needs `broadcastable<T>` (the test declares it); none is left
  unclassified. `Element`, `Range`, `Take` and `Mean(L) + L·k` are decided
  per operator in this pass;
- each row of sections 2a, 2d and 3 is a named test;
- the lazy-map requirement of section 5 on the three routes;
- the type, serialization and blast-radius requirements of section 6;
- the compiled-code rule of section 6a, with an example per rule;
- the Tycho corpus run shows no difference that is not explained.

**Tycho's jobs before Tycho adopts phase 2** are tracked in
`issues/CE-1962.md` (the phase 2 issue), where Tycho ticks them.

**Phase 3 — the shorthand** for `broadcastable<T>`. The release after
phase 2 also removes `broadcastable: true` (an error at definition time).

### Documents to update

| Phase | Document |
|---|---|
| 1 | `OperatorDefinition.broadcastable` doc comment (`types-definitions.ts:2895`; it also drops "equations"), `CHANGELOG.md` (the new signatures), the `OPERATORS` docs and the cortexjs.io guides that print signatures or describe the flag |
| 2 | `docs/BROADCAST-MODEL.md` item 1 (rewritten to P1–P3 and section 2b; the point constructor), the 2026-08-08 plan (superseded: rule 4, test-plan item 8, the Sequencing paragraph), `docs/COMPILATION-MODEL.md` (section 6a), `src/epsil/docs/`, `CHANGELOG.md` (migration note), the cortexjs.io guides on functions and broadcasting, Tycho's `docs/COMPUTE_ENGINE.md` row |
| 3 | the type grammar comment (`src/common/type/types.ts:34`), the guides that show the shorthand, `CHANGELOG.md` (flag removed) |
