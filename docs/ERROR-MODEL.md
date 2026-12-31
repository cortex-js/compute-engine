# Error Model

## Reading a result

- A value can still depend on an unknown. [An early answer holds later](../ARCHITECTURE.md#an-early-answer-holds-later)
  explains when to leave the calculation pending.
- An absent result is decided. Use `isMissing` to test for it, `??` to give
  a fallback or `?!` to require a value. These work for `Missing`, `NaN`
  and a point with every coordinate `NaN`. A later assignment cannot
  supply a result for a selection that already found no match.
- A failure has a diagnostic. A collection keeps a failed element in place.
  Reading another element can succeed. [Propagation](#3-propagation--rules-agreed-2026-12-28-implementation-pending-where-marked)
  defines which operations require which parts.
- A [type](TYPE-SYSTEM.md#what-a-type-says) describes successful values.
  See [Absent arguments](#absent-arguments) for the current call rules.

Sections marked proposed or open describe alternatives. The
[conformance snapshot](#7-conformance-snapshot-and-open-questions)
records measurements at earlier revisions. Use the rules above and the
marked implementation gaps to interpret those records.

### Inference and content contracts — clarification of 2026-10-20

The [type model](TYPE-SYSTEM.md#the-subtype-hierarchy-and-the-role-of-unknown)
defines `unknown`, `any`, `expression` and `value`. An inference marker
provides no evidence of presence. Use `provablyAdmits()` in
`common/type/subtype.ts` when a check requires evidence that a type
admits a marker.

A lazy view keeps each raw callback result, and `ListFrom` materializes it
as a list with the same elements. Storing, passing or nesting a view does
not compact it, and a data tuple keeps every slot. Record types are
closed, a field can be optional (`b: string?`), and a field that holds
`Missing` keeps its key (user decision of 2026-11-07,
`docs/plans/2026-11-07-ce71-record-fields.md`).

A [declared variable](TYPE-SYSTEM.md#declared-types-and-absence) accepts
`Missing`. A library operator can refuse it at a data parameter.
The presence assertion is the postfix
`x?!` (alias `⁈`, MathJSON `AssertPresent`). It is a runtime check that uses
the same absence predicate as `??`: it fails with `expected-present` for
`Missing`, `NaN` and a `NaN` point, and passes `Nothing`
through. Its type is `presentType()` of the operand (`coalesce.ts`), which
removes those absence forms and keeps `nothing`. A compiler omits the check
only when the operand's type proves presence; the JavaScript target
raises, and a target that cannot raise compiles the identity without
reading the assertion as a proof. See the
[design note](plans/2026-10-20-bare-tuple-record-any.md) for the collection
rules and [type-system reference](TYPE-SYSTEM.md) for current subtyping.
In particular, accepting a possibly absent argument can mean
propagating it, handling it, or checking it at runtime; it does not make
`missing` a subtype of the parameter's content type.

### Numeric absence handling — agreed change of 2026-10-20

**Implemented** (the presence assertion since 2026-10-21): `NaN` is absent
for `IsMissing`, `Coalesce` / `??`, and the presence assertion `x?!`. It
counts as absent, selects a fallback, and fails the assertion:
`IsMissing(0/0)` is `True` and `Coalesce(0/0, 5)` is `5`. `Missing`
continues to do so (`Undefined` is no longer an absent value: "`Missing` is
a result only", below). `Nothing` is not an absent datum: `IsMissing(Nothing)`
is `False`. Since the user decision of 2026-11-02 ("One static error, one
dynamic non-value per domain", below) `NaN` is the one numeric marker; the
second marker, `Indeterminate`, of this decision is removed.

### `Missing` is a result only — user decision of 2026-11-02

**Settled, implemented 2026-11-03** (option A of page 1 of
`docs/plans/2026-11-02-language-axes-options.md`).

1. **`missing` cannot be declared.** A declared type of an input, a
   parameter, a local or an element may not name `missing`, at any depth
   (`real | missing`, `list<string | missing>`, `(real | missing) ->
   real`). The declaration fails on the channel of an invalid type:
   `ce.declare` throws, an operator signature throws, a parameter
   annotation of a function literal and a signature string give an
   `invalid-type-annotation` error, a `Declare` statement gives an
   `invalid-type-declaration` error, and Epsil reports a
   `type-annotation-error`. The result type of a signature may name it
   (`(real) -> real | missing`). An inferred type is not a declaration
   and is not checked. The library symbol `Missing` keeps its type
   `missing`. An Epsil pattern annotation is a type test, not a
   declaration, and is not checked.
2. **The producers.** `Missing` is produced by a selection with no
   match, an accessor out of range and the written symbol. The value
   follows the domain of the position: `NaN` for a number, a point whose
   coordinates are all `NaN` for a point, `Missing` otherwise. So
   `At([(1, 2), (3, 4)], 5)` is `(NaN, NaN)` and `At(["a", "b"], 5)` is
   `Missing`. A restriction `If(c, e)` with `c` false follows the same
   rule (user decision of 2026-11-03): `If(c, 5)` is `NaN`,
   `If(c, (1, 2))` is `(NaN, NaN)` on every route and in compiled
   JavaScript, and `If(c, "a")` and `If(c, [1, 2])` are
   `Missing`. So `Sin(If(c, (0, 1)))` is `(NaN, NaN)`, and an accessor
   of a point over an absent list of points gives the point of `NaN`
   coordinates: `First(If(c, [(1, 2), (3, 4)]))` is `(NaN, NaN)`, while
   the restricted list itself is `Missing`. A scalar `Which` with no match
   gives `Missing` even for numeric arms. The proposed
   [alignment with If](plans/2026-12-29-rules-review.md#d-the-value-of-a-selection-with-no-match)
   would change that result.
   Compiled code tests every point for this absent value at
   `AssertPresent`, as it tests every `real` for `NaN`: a point
   typed `tuple<real, real>` can be the point of `NaN` coordinates that a
   read out of range gives, so no point is proved present by its type.
3. **The readers stay**: `IsMissing`, `Coalesce`, `AssertPresent`, the
   condition of a branch, and the position-preserving accessors. The
   readers read a `NaN` point (a point
   whose coordinates are all `NaN`) as absent, as they read `NaN` and
   `Missing`, in the interpreter and in compiled code:
   `Coalesce(At(ps, 9), (0, 0))` is `(0, 0)`. A point with one coordinate
   that is not `NaN` is present. A coordinate of an absent point is `NaN`
   (`PointX(Missing)` is `NaN`, typed `nan`), and a `NaN` point at a
   parameter declared as a point is accepted, as `NaN` is at a numeric
   parameter: the body runs with it. A parameter default is not a
   reader, since it fills only an argument
   that the call leaves out (user decision of 2026-11-02, which reverses
   the "or absent" half of R6 of
   `docs/plans/2026-11-01-absent-value-contract.md`), so with
   `g = (k: real = 2) ↦ k + 1`, `g(First([]))` is `Missing`.
   Arithmetic propagates an existing `Missing`. For instance,
   `Missing + 2`, `Sin(Missing)` and `Sum([1, Missing])` all give
   `Missing`. Broadcasting preserves the position of each missing cell,
   so `[1, Missing] + 1` gives `[2, Missing]`. A connective reads
   `Missing` as false. See "A comparison is two-valued" below. Compiled
   code keeps its caveats: `NaN`, `undefined` or a throw where the
   interpreter gives `Missing`.
4. **`Undefined` is not an absent value.** It is an ordinary symbol with
   no value: `IsMissing(Undefined)` is `False` and `Undefined + 1`
   stays `Undefined + 1`. `Missing` is the one absent symbol.
5. **Typing.** `missing` is a marker type, as `error` is. The mechanism
   is the rule of 2026-09-01 on implicit markers in a result type (§4,
   "RULED 2026-09-01: the omitted default is a RUNTIME contract only"):
   a result type describes the successful values, and the marker is
   implicit. So `At` is `(indexed_collection<T>, integer+) -> T`,
   `First` and `Last` are `(indexed_collection<T>) -> T`, `If(c, e)`
   with no else is `(boolean, T) -> T`, `IsMissing` is `(any) ->
   boolean` and `Coalesce` is `(any, T) -> T`. A read whose position
   is proved not to exist is typed by its marker (`At([1, 2], 5)` is
   typed `nan`). An operator that propagates an operand typed `missing` is typed
   `missing` (`Missing + 2`); over an operand that may be absent, the
   result gains a `missing` arm. A constructed value can hold the marker,
   and inference gives it a `missing` arm (`list<string | missing>`),
   which can be inferred but not declared. `matches` stays strict.
   A store into a declared name (`ce.assign`, `Assign`, a `Declare` with a
   value, a typed Epsil `let` or assignment) accepts a value that holds the
   marker where the declared type accepts a present value
   (`matchesOrAbsent()`, `boxed-expression/effects-inference.ts`):
   `s: string` takes `At(["a"], 5)`, `t: tuple<integer, integer>` takes
   `(2, Missing)`, and `s := 5` is still refused. `NaN` is not a marker of
   this kind: `x: real` refuses `At([1, 2], 5)`, which is `NaN`.
   Since a type does not show that a read may be absent, a presence proof
   (`Coalesce` or `AssertPresent` over an expression with free
   variables, `IsMissing`, the compiled `AssertPresent`) does not read a
   type alone: an expression that holds a
   read (`At`, `First`, `Second`, `Third`, `Last`, `Field`, `PointX`,
   `PointY`, `PointZ`), a `Which` or a restriction is never proved
   present (`mayHoldRestriction()`,
   `src/compute-engine/boxed-expression/conditional-value.ts`).

| Input                                              | Before                                | Now                                            |
| -------------------------------------------------- | ------------------------------------- | ---------------------------------------------- |
| `w: real \| missing`, `If(IsMissing(w > 0), 1, 0)` | declaration accepted; `1` when absent | `ce.declare` throws (a static error)           |
| `At([(1,2), (3,4)], 5)`                            | `Missing`                             | `(NaN, NaN)`                                   |
| `At(["a", "b"], 5)`                                | `Missing`                             | `Missing`, unchanged                           |
| `If(c, (1, 2))` with `c` false                       | `Missing`                             | `(NaN, NaN)` (decision of 2026-11-03)          |
| `If(c, [1, 2])` with `c` false                       | `Missing`                             | `Missing`, unchanged                           |
| `Coalesce(At(ps, 9), (0, 0))` with `ps = [(1, 2)]` | `(0, 0)`                              | `(0, 0)`, unchanged, and in compiled JavaScript |
| `Coalesce(At(xs, 99), 0)` with `xs: list<real>`    | `0`                                   | `0`, unchanged, and `0` in compiled JavaScript |
| `Missing + 2` in the interpreter                   | `NaN`                                 | `Missing`, typed `missing`                     |

### One static error, one dynamic non-value per domain — user decision of 2026-11-02

**Settled, implemented 2026-11-03** (option A of page 2 of
`docs/plans/2026-11-02-language-axes-options.md`).

1. **`Indeterminate` is not a value.** The exact route gives `NaN` for a
   form that has no value, as `.N()` and every compiled target do: `0/0`,
   `∞ − ∞`, `Mod(5, 0)` and `Variance([3])` are `NaN`. (`0^0` was one of
   these forms; it is `1` since the user decision of 2026-12-15, see
   "Zero to the power zero" below.) An operator
   over `NaN` gives `NaN`: `Mean([1, 0/0])` and `Max(1, 0/0)` are `NaN`.
   `NaN` keeps its IEEE behavior. The API has no `ce.Indeterminate`, no
   `Expression.isIndeterminate`, no `INDETERMINATE_VALUE` and no
   `isIndeterminateValue`; use `ce.NaN` and `isNaN`.
2. **`Indeterminate` is an input spelling of `NaN`.** The MathJSON symbol
   `"Indeterminate"`, the LaTeX `\operatorname{Indeterminate}` and
   `\mathrm{Indeterminate}`, the Epsil name `Indeterminate`,
   `NumberFrom("Indeterminate")` and the word `Indeterminate` in a type
   string (the `NaN` value type) all read as `NaN`. The serializer writes
   `NaN` (`\operatorname{NaN}` in LaTeX), and `String(0/0)` is `"NaN"`.
3. **`Nothing` is the value of an empty block or of a statement with no
   value, and it is kept as an element wherever it appears.** No
   construction removes it: `[1, Nothing]` has length 2, `f(1, Nothing)`
   has two arguments, and `{a: Nothing}` keeps the key `a`. `Map` keeps a
   `Nothing` result: `ListFrom(Map(x ↦ If(x > 1, x, Nothing), [1, 2]))` is
   `[Nothing, 2]`. `Filter` does not drop a `Nothing` element. `Sum`,
   `Product`, `Min`, `Max`, `Mean`, the statistics and the covariance
   family do not skip it, and a lazy view keeps it. There is no static
   error for `Nothing`: an operator that needs a value and meets `Nothing`
   gives its ordinary `incompatible-type` error when it is evaluated.
   `Add(1, Nothing)`, `Sum([1, Nothing])`, `Mean([1, Nothing, 3])`,
   `Length(Nothing)`, and `2y` with `y` assigned `Nothing`, are
   `incompatible-type` errors. `Nothing` is not an absent value:
   `IsMissing(Nothing)` is `False`. The type `nothing` does not change: an
   action such as `To` keeps it, and the element type of a list literal
   does not show it (`[1, Nothing, 3]` is typed `list<integer>`).
4. **An empty `Sequence()` stays `Sequence()`** in canonical form (it was
   `Nothing`). A list or an argument list splices it out:
   `[1, Sequence(), 2]` is `[1, 2]`. An Epsil rest capture `[h, ...t]` of
   a list of one element binds `t` to the empty `Sequence`, so `[t]` is
   `[]`.
5. **The parser does not produce `Nothing`.** An empty slot, in `(3,,4)`,
   `[3,,4]` or `f(3,,4)`, holds the parse error `Error('missing')`. A
   trailing comma (`[1, 2,]`) is dropped. In `cases`, an empty row and a
   trailing comma in a condition cell give `Which(c, v)`, the parse of a
   piecewise with no default: `\{x>0: x,\}` is `Which(0 < x, x)`. `\sum x`
   is `Sum(x)`, as before, and `\partial f` is `PartialDerivative(f)`.
6. **`Error`, `NaN`, `Missing` and the `NaN` point do not change.** An
   aggregate gives the first of these that it meets in this order: an
   error, then `Missing`, then `NaN`. `Mean([0/0, Missing])` is `Missing`
   and `Mean([0/0, Error("x")])` is the error. `IsMissing(0/0)` is `True`
   and `Coalesce(0/0, 5)` is `5`.
7. **Compiled code does not change.** It already gave `NaN` for every
   form with no value. A list literal with a `Nothing` element, an
   aggregate over one, and a `Map` or `Filter` whose callback can give
   `Nothing`, decline, as before.

| Input | Before | Now |
| --- | --- | --- |
| `0/0` on the exact route | `Indeterminate` | `NaN` |
| `Mean([1, 0/0])` | `Indeterminate`, exact | `NaN` |
| `Max(1, 0/0)` | `Indeterminate` | `NaN` |
| `\operatorname{Indeterminate}` | `Indeterminate` | `NaN` |
| `ListFrom(Map(x ↦ If(x > 1, x, Nothing), [1, 2]))` | `[2]` | `[Nothing, 2]`, no error |
| `Sum` over the view `Map(x ↦ If(x > 1, x, Nothing), [1, 2])` | `2` (`Nothing` skipped) | `incompatible-type` error at the `Sum`, not a static error |
| `[1, Nothing]` | `[1]` | `[1, Nothing]`, length 2 |
| `{a: Nothing}` | `{}` | `{a: Nothing}` |
| `Add(1, Nothing)` | `1` (`Nothing` spliced out) | `incompatible-type` error |
| `Sequence()` | `Nothing` | `Sequence()` |
| `(3,,4)` | `(3, 4)` | `(3, Error('missing'), 4)`, a parse error |
| `RangeOf([1, 2, 3], [9])` (decision of 2026-11-04) | `Nothing` | `Missing`, typed `range \| missing` |
| `Slice([1, 2, 3], RangeOf([1, 2, 3], [9]))` (decision of 2026-11-04) | `Nothing` | `Missing` |
| `Slice([1, 2, 3], Nothing)` (decision of 2026-11-04) | `Nothing` | `incompatible-type` error |
| `Find([1, 2, 3], x ↦ x > 5)` (decision of 2026-11-04) | `Nothing` | `NaN`, typed `integer \| nan` |
| `Find([(1, 2)], p ↦ First(p) > 5)` (decision of 2026-11-04) | `Nothing` | `(NaN, NaN)` |
| `Find(["a"], x ↦ x = "b")` (decision of 2026-11-04) | `Nothing` | `Missing`, typed `missing \| string` |

Two operators still produced `Nothing` after this decision: a failed
sequence search and a `Find` with no match. The user decisions of
2026-11-04 (ROADMAP CE-802 and CE-804) gave each the absent value of its
domain. `RangeOf` gives `Missing`, so `Slice` has no `Nothing` case: an
absent span gives `Missing` by the rule that every operator over `Missing`
gives `Missing`. `Find` gives the value of a read out of range of the same
collection: `NaN` for numbers, the `NaN` point for points, `Missing`
otherwise.

This decision supersedes, in the text below: the second member of `nan`,
`Indeterminate`, with its exact propagation and its `isIndeterminate`
test (the amendment of 2026-09-28 in §5, and the dated records here and in
§7 that name it); the `Nothing` erasure policy (the splice at argument, list and
dictionary construction, the omission by `ListFrom`, the `Map` bypass, the
`Filter` drop, and the skip by the aggregates, the statistics and the
covariance family); and the parse of an empty slot to `Nothing`. Those
passages are kept as history.

### Block locals: initialization and statement assignments

Program and Block declarations may reserve uninitialized slots (accepted
2026-11-16). An explicit annotation fixes the contract; otherwise preparation
uses an initializer or a unique later straight-line initialization before any use.
It does not search branches, loops or calls. Reading an uninitialized slot gives
`read-before-initialization` at runtime; there is no symbolic read of that slot.
A slot declared with an initializer is uninitialized until its `Declare` runs,
so a function called before it that reads the slot gives the same error
(`Block(Declare(a, "unknown", g()), Declare(c, "unknown", 2))` with `g` reading
`c`).
Compilation conservatively declines source declarations without an initializer,
except signatures paired with their function definitions. Standalone `Declare`
outside these sequences retains `declaration-without-value`. A constant
declaration (`constant: True`, the Epsil `const`) without a value is
`declaration-without-value` in a sequence too, with the payload
`[name, "constant"]`: no assignment can give a constant a value.

The other declaration-placement, name and assignment errors below remain static
errors in the canonical form. A fixed contract uses the same store admission
whether annotated or inferred: a refused store retains the previous admitted
value and reports its error; a failed RHS does not overwrite a numeric slot.

| Code                                | Example                                              | Replacement                                         |
| ----------------------------------- | ---------------------------------------------------- | --------------------------------------------------- |
| `read-before-initialization`        | `Block(Declare(x, "integer"), x)`                   | initialize `x` before reading it                     |
| `declaration-below-statement`       | `Block(If(c, Declare(t, "unknown", 1)), t)`          | `Block(Declare(t, "unknown", 0), If(c, Assign(t, 1)), t)` |
| `invalid-declaration-attribute`     | `Block(Declare(d, "unknown", {a: 3}), d)`            | `Block(Declare(d, "unknown", {a: 3}, {}), d)`        |
| `assignment-to-undeclared-variable` | `Block(Assign(a, 1), a)`, `If(c, Assign(a, 1))`      | `Block(Declare(a, "unknown", 1), a)`                |
| `read-before-declaration`           | `Block(Declare(b, "unknown", k), Declare(k, "integer", 2))` | declare `k` before the first use             |
| `assignment-in-operand`             | `f(Assign(a, 2))`, `Assign(t, Assign(u, v))`         | `Block(Declare(a, "unknown", 2), f(a))`             |
| `assignment-type-mismatch`          | `Block(Declare(a, "unknown", 1), Assign(a, "x"), a)` | use another name                                    |

- A dictionary that is the last operand of a `Declare` is its attributes
  (`type`, `value`, `constant`, `holdUntil`), not its value. A key that is
  not one of these is the error `invalid-declaration-attribute` with the
  key, in a block and at the top level. A dictionary value is the `value`
  attribute, or is followed by an attributes dictionary.
- A declaration is `Declare(x, type, v)`, a `Declare` whose attributes
  dictionary has a `value` entry, or a declaration reserving a slot without a
  value. The three-operand `Declare(x, "unknown",
  v)` of the `where` clause and of the `;` parse is a declaration. Only a
  `Declare` that is a statement of a block or a function body declares a
  local. An `Assign` writes the variable that is in scope and never makes
  one: in a block, a function body or a branch, an `Assign` to a name that
  no scope declares is an error. Outside every block (`ce.assign()`, an
  `Assign` that the host evaluates alone) it declares the variable in the
  current scope. `ce.declare()` and `ce.assign()` do not change.
- An `Assign` or a `Declare` is valid only at a statement position: an
  operand that the operator's definition declares as a statement (the
  `operands` handler gives it the role `statement`), or the expression of
  `Hold` and of `Error` (the role `opaque`). At any other operand it is
  `assignment-in-operand`. The statements of a `Block` declare locals. Every
  other statement position is a branch: a branch of an `If`, a value of a
  `Which`, the body of a `Loop`, the body of a `MatchCase`, a statement
  operand of a host operator (`Do(body, n)`).
- A `Declare` in a branch is an error, also at the top level, outside
  every block (`If(c, Declare(t, "unknown", 1))` boxed alone); a `Declare`
  that is a statement of a block in the branch declares a local of that
  block. An assignment to a name that the engine declares (`ce.declare()`,
  an earlier top-level `Assign`) or to a parameter writes that name. The
  term of a `Comprehension` is a value, not a branch: a block there
  declares its own locals.
- A use of a local in a function literal is not checked: it runs when the
  function is called.
- The type of a local is its declared type, or else the type of its first
  value, widened for the test: a number to `number`, a string to `string`, a
  character to `character | string`, a boolean to `boolean`, and the
  elements of a list, a set or a tuple the same way. A value whose type is `unknown` or `any`, or is absent,
  is accepted. The static type of the local is the join of the types of its
  values, which is a subtype of the widened type. A local whose first value
  has the type `unknown` (an untyped parameter) has the type `unknown`, and
  accepts a value of any type.
- A block whose last statement is an `Assign` or a `Declare` has the value
  `Nothing`, which is kept where the block is used (`[1, Block(Assign(b,
  2))]` is `[1, Nothing]`). A top-level `Assign(x, v)` outside every block
  keeps its value `v`.
- The LaTeX parser reads `\operatorname{let} k \coloneq v` as `Declare(k,
  "unknown", v)`, and a chained `a \coloneq b \coloneq v` as the syntax error
  `chained-assignment`. The Epsil parser reports `a := b := v` with the same
  code. It reads `L[k] \coloneq v` as the rebinding `Assign(L, ReplaceAt(L,
  k, v))`, and `M[j, i] \coloneq v` (or `M[j][i] \coloneq v`) as `Assign(M,
  ReplaceAt(M, j, i, v))`; the Epsil parser reads `xs[i] = v` in the same way
  (user decision 2026-11-06). Lists keep value semantics: another variable
  that holds the old list keeps it. The syntax error
  `assignment-to-list-element` remains for a string index (`d["x"] \coloneq
  v`: `ReplaceAt` refuses a string index), for a target whose list is not a
  symbol, for an element target in a `\operatorname{let}` statement or a
  `where` item, which declare a new name, and for the subscript spelling at
  the top level (`n_{1} \coloneq v` with `n` a list): in a block, `n_{1}` is
  the name of the local `n_1` (Tycho row 410), and `n_{1}[1] \coloneq v`
  changes that local. A write that does not give a list is an error, and the
  variable keeps its value (user decision 2026-11-06): a numeric position
  that is zero, not an integer or past the end is `out-of-range` (the length
  of a string is its number of characters), a target with no value is
  `assignment-to-list-element`, and an error that `ReplaceAt` gives (a number
  as the target or at an inner level: `incompatible-type`) is the value of
  the assignment. A string or a tuple is written as `ReplaceAt` writes it,
  and gives a list. A position with no numeric value, or a level whose count
  is not known, keeps the unevaluated `ReplaceAt`, as `ReplaceAt` documents.
  The value is evaluated once, and the check reads the result: the operands
  of a `ReplaceAt` that stays unevaluated (in a chain, the value of the inner
  write). The evaluation of `Assign` makes this check for
  every assignment whose value is a `ReplaceAt` chain rooted at the target
  symbol, parsed or written in MathJSON: `Assign(L, ReplaceAt(L, 99, 1))` is
  `out-of-range`, and `L` keeps its value. On a name that holds a mutable
  array, and through any base that evaluates to one (`p.pixels[i] \coloneq v`,
  `Assign(At(base, i), v)`), the write is a store to a cell and no list is
  made (`docs/plans/2026-11-25-mutable-arrays-spec.md`, section 6): an index
  that is zero, not an integer or out of range is `out-of-range`, a value
  outside the cell type is `incompatible-type`, and the array keeps its
  cells. A write to an element of a value that is neither an array nor a
  list that a name holds (a list field of an object, a list cell of an
  array) is `immutable-value-assignment`. A construction whose storage the
  host's `ce.arrayAllocation` refuses, or that JavaScript cannot allocate, is
  `array-allocation-refused`. A `ReplaceAt` that is not such a
  rebinding keeps its documented result: `ReplaceAt([1, 2], 5, 1)` alone, or
  `y \coloneq \operatorname{ReplaceAt}(L, 5, 1)`, stays unevaluated. It reads an
  assignment whose target is a function of a library (`a+b \coloneq 5`,
  `\sin(x) \coloneq 5`, `N(x) \coloneq x+1`, `\operatorname{First} \coloneq x
  \mapsto 5`), in a block too, as the syntax error
  `assignment-to-library-function`: the assignment would change every later
  use of the function, for the whole engine (user decision 2026-11-06). A new
  name is a definition, a value that is not a function is a variable
  (`N \coloneq 5`), and a host that replaces a library function declares the
  name first (`ce.declare('D', 'function')`). The explicit forms are not
  refused: the MathJSON `Assign("Add", Function(…))` and the LaTeX
  `\mathrm{Assign}(\operatorname{Add}, x \mapsto 5)`. A subscript on a library
  function is the same error when the evaluation of the assignment would
  define the function or a sequence with its name: `N_n \coloneq n+1`, or a
  recurrence (`N_n \coloneq N_{n-1}+1`, `N_{n+1} \coloneq N_{n}+1`,
  `N_{n,k} \coloneq N_{n-1,k}+1`). These stay valid, because they do not
  define `N`: a term of a sequence with integer indices (`N_0 \coloneq 1`,
  `N_{0,0} \coloneq 1`), a text subscript (`N_{\text{max}} \coloneq 5` is the
  variable `N_max`), a target whose joined name `N_n` is declared, and a
  statement of a block, where `N_n \coloneq 5` declares the local `N_n`.

### A comparison is two-valued — user decision of 2026-11-02

**Settled, implemented 2026-11-02** (option A of page 3 of
`docs/plans/2026-11-02-language-axes-options.md`). A comparison is `True`
or `False`, in the interpreter and in every compiled target. An operand
that does not decide it makes it `False`: `NaN`, an
absent value (`Missing`), a pole, a value with no order.
`NotEqual` is `Not(Equal)`, so it is `True` there. `ApproxEqual` and
`NotApproxEqual` follow the same rule (2026-12-23). A connective
(`And`, `Or`, `Not`, `Xor`, `Equivalent`, `Implies`, `Nand`, `Nor`) and
a quantifier (`Any`, `All`, `Exists`, `ForAll`) read an absent value as
`False`. The element-wise form of a comparison is a list of booleans. A
chain stays the conjunction of its adjacent pairs. A comparison over
symbols with no value stays held. The condition of an `If` or a `Which`
reads an absent value as `False`, so the branch takes its next arm: the
absent-condition error is gone.

This EXTENDS the decision of 2026-10-20 (Tycho ledger rows 411 and 413)
and its extension of 2026-10-21 to `Missing`, to the connectives and to the
condition of `If`/`Which`. It does not reverse them: a `NaN` operand
already made a comparison `False`, and the branch already took its next
arm.

Under a LIST of conditions, a position that no condition selects holds:
`NaN` for a number, the `NaN` point for a point (unchanged), `False` for a
relation (a boolean: the region of a plot is not drawn there), and
`Rgb(NaN, NaN, NaN)` for a colour. Tycho reads a colour with a channel that
is not finite as "no colour here", and it drops the whole colour list for a
`Missing`, `NaN` or `False` cell (Tycho item 189, a corpus witness; the
other option was to keep `Missing`). A restriction of a relation by a
SCALAR condition, `If(c, r)`, is `False` where `c` is false. A scalar
`Which` with no selected clause stays `Missing` (Tycho reads it), and a
restriction of a number stays `NaN`.

| Input | Before 2026-11-02 | Now |
| --- | --- | --- |
| `Missing > 0` | `Missing` | `False` |
| `Missing \ne 0` | `Missing` | `True` |
| `Not(Missing > 0)` | `Missing` | `True` |
| `And(Missing > 0, True)` | `Missing` | `False` |
| `Or(Missing > 0, True)` | `True` | `True` (unchanged) |
| `Not(Missing)` | `Missing` | `True` |
| `If(Missing, 1, 2)` | absent-condition error | `2` |
| `If(Missing, 1)` | absent-condition error | `NaN` |
| `Which(Missing, 1, True, 2)` | absent-condition error | `2` |
| `0 < Missing < 1` | `Missing` | `False` |
| `Equal([1, Missing], [1, Missing])` | `Missing` | `False` |
| `Equal([1, Missing], 1)` | `[True, Missing]` | `[True, False]` |
| `Any([1, Missing], x ↦ x > 2)` | `Missing` | `False` |
| `Any(Missing, x ↦ x > 2)`, `All(Missing, x ↦ x > 2)` | `Missing` | `False` |
| `Element(2, Missing)`, `Contains(Missing, 3)`, `IsEmpty(Missing)` | `Missing` | `False` |
| `NotElement(2, Missing)`, `NotSubset(Missing, {1})` | `Missing` | `True` |
| `L < 3` with `L: list<integer> \| missing`, its type | `list<boolean> \| missing` | `boolean \| list<boolean>` |
| a relation cell under a list of conditions, not selected | `Missing` | `False` |
| a colour cell under a list of conditions, not selected | `Missing` | `Rgb(NaN, NaN, NaN)` |
| `If(c_2 < 1, 0 < If(c_1 < 1, 1))` with `c_1 = 2`, `c_2 = 0` (corpus row neyret/xhlkk7k9aq) | `Missing` | `False` |

Desmos, measured by Tycho on 2026-11-02, gives the same values:
`\{u<1:5,7\}` is 7 with `u` undefined; `\{L<2:5,7\}` with
`L=[1,0/0,3]` is `[5,7,7]`; `5\{u<1\}` is undefined.

What the decision does NOT change: the symbolic three-valued logic of the
assumptions and of set membership (`common/kleene.ts`, `contains()`), which
answers "unknown" for a question it cannot decide; the reading of an error
operand by a connective ("The connectives with a failed operand", §3); and
the value of an operator that is not a boolean predicate over an absent
collection (`Reverse(Missing)` and `Length(Missing)` are `Missing`, by the decision
"`Missing` is a result only", above).

A boolean predicate of the collection and set libraries is two-valued too:
an absent operand (`Missing` or a restriction whose condition
is false) makes it `False`, and makes its negated form (`NotElement`,
`NotSubset`, `NotSuperset`, `NotSupersetEqual`) `True`. The predicates are
`Any`, `All`, `Contains`, `ContainsSequence`, `StartsWith`, `EndsWith`,
`IsEmpty`, `Element`, `Subset`, `SubsetEqual`, `Superset`, `SupersetEqual`
and the negated forms (`absentPredicateAnswer()` in
`src/compute-engine/boxed-expression/validate.ts`). `All(Missing, p)` is
`False` because an absent value is not a collection in which every element
holds. So a predicate over a restricted collection gives one value on every
route: `Element(2, If(c, L))` is `False` when `c` is false, both when it is
evaluated again from its held form `If(c, True)` and when it is evaluated
fresh over `Missing`. The rule covers an absent collection (or set)
operand only. The value that `Element` and `NotElement` search for is an
ordinary element (user decision 2026-09-26): `Element(Missing, [1,
Missing])` is `True`, `Element(Missing, Integers)` is `False`, and a
membership that the search cannot decide stays held
(`Element(Missing, Set(7))`, `Element(Undefined, Integers)`). The
number-theory predicates (`IsPrime(Missing)`, `IsEven`, `Divides`) and
`Congruent` still answer `Missing`.

The type of a comparison or a connective follows: it has no `missing` arm.
With `L: list<integer> | missing`, `L < 3` is typed
`boolean | list<boolean>` (before: `list<boolean> | missing`), and with
`y: collection | integer | missing`, `y < x` is typed
`broadcastable<boolean>`.

In compiled code, a value computed from an absent value is still not
specified (§6, and `docs/COMPILATION-MODEL.md`, "Caveats of compiled
code"). For example, with `w: real | missing` passed as `undefined`,
`If(w > 0, 1, 0)` compiles to `NaN` on JavaScript where the interpreter
gives `0`. A `NaN` value is not an absent value there: with `w = NaN`, the
compiled comparison is the plain IEEE comparison, `false`, and the compiled
`If(w > 0, 1, 0)` is `0`, as in the interpreter.

### An undefined operand makes a comparison false, in a branch too — user decision of 2026-10-20

**Settled, implemented 2026-10-20** (Tycho ledger rows 411 and 413; Desmos
and IEEE 754 parity). An ordered comparison (`<`, `≤`, `>`, `≥`) or an
equality (`=`) whose operand is an undefined numeric value (`NaN`,
`Indeterminate`) is `False`. This was already its value when it is
evaluated alone; it is now also its value in the condition of an `If` or a
`Which`, so the branch takes its next arm (the else arm). The rule holds on
every route: the interpreter, the `javascript` compile target, and
`interval-js` for an operand that is undefined over the WHOLE
cell (`empty`). The GPU target (`glsl`) already selected by the
IEEE `false` and did not change.

| Input | Before 2026-10-20 | Now |
| --- | --- | --- |
| `0/0 > 0`, `0/0 = 0`, evaluated alone | `False` | `False` (unchanged) |
| `\left\{\frac{0}{0}>0:1,0\right\}` (also `<`, `≤`, `≥`, `=`), interpreter | `Missing` | `0` |
| `If(0/0 > 0, 1, 0)`, interpreter | `Missing` | `0` |
| `\left\{x > 0: 1, 0\right\}`, `javascript`, run at `{x: NaN}` | `NaN` | `0` |
| `0 < \sqrt{x}`, `interval-js`, `x` = [-1, -1] (`\sqrt{x}` is `empty`) | `'maybe'` | `'false'` |
| the same, `x` = [-1, 1] (`\sqrt{x}` is `partial`) | `'maybe'` | `'maybe'` (unchanged) |
| `\sqrt{x} \ge 0`, `interval-js`, `x` = [-1, 1] | `'true'` | `'maybe'` |
| `\mathrm{NaN} \ne 0`, interpreter | `True` | `True` (unchanged) |
| `\sum_{n=0}^{100} M(n)` with `M(n) := \{K(n) > 0: 1, 0\}` and `K(0)` undefined | `NaN` | `100` |

What the decision does NOT change:

- **`≠` (`NotEqual`)** kept its earlier behavior until the user decision of
  2026-10-23: a branch on a `NotEqual` with a NaN operand took no arm
  (`Missing` in the interpreter, `NaN` on the `javascript` target).
  Since that decision `NaN ≠ 0` is `True` in a branch condition
  too, as IEEE reads it and as the cell of an element-wise condition always
  was, so `If(NaN ≠ 0, a, b)` takes `a` on the interpreter and on the
  `javascript` target, the same arm as `If(¬(NaN = 0), a, b)`.
  The GPU targets took the then arm before and still do. `interval-js`
  still answers `'maybe'` for `\sqrt{x} \ne 0` over an `empty` operand.
- A compiled function requires all its inputs at their declared types.
  An unassigned collection in an interpreted loop gives
  `unresolved-loop-domain`. An explicit `Missing` runs zero iterations.
- **A `partial` operand** on `interval-js` (undefined over part of the cell
  only) gives at most `'maybe'`: where it is undefined the comparison is
  false, so it cannot hold over the whole cell. Before 2026-10-20 the
  verdict was read off the enclosure of the defined part alone, so
  `\sqrt{x} \ge 0` over [-1, 1] answered `'true'`; it now answers `'maybe'`
  (`holds`, `interval/comparison.ts`). A `partial` operand that is false
  where it is defined stays `'false'`.

#### Extension: a value with no order — user decision of 2026-10-21

**Settled, implemented 2026-10-21** (Tycho ledger row 413 (a)). A value
that is undefined for an ordering also decides `False` in an ordered
comparison, in a branch and everywhere else. Such a value is the pole
`ComplexInfinity` (`~oo`, the value of `1/0`), a number that is not real
(`i`, `\sqrt{-1}`, `\ln(-1)`, any value with a nonzero imaginary part), or
any other numeric value that is not a real number. The real numbers include
`+∞` and `−∞`: `0 < \infty` stays `True`. The ordering of such a value is
not defined, so `<`, `≤`, `>` and `≥` answer `False`, and an `If` or a
`Which` on such a comparison takes its next arm.

For `=`, the two kinds differ:

- an operand that is the pole decides `False`: the pole has no value, so
  `1/0 = 1/0` is `False`, as `NaN = NaN` is;
- an operand that is a complex number keeps the ordinary equality, which is
  defined: `i = i` is `True`, `i = 0` is `False`, unchanged.

| Input | Before 2026-10-21 | Now |
| --- | --- | --- |
| `0 < \frac{1}{0}` | `Less(0, ComplexInfinity)` (unevaluated) | `False` |
| `\frac{1}{0} = \frac{1}{0}` | `True` | `False` |
| `\frac{1}{0} = 0` | `False` | `False` (unchanged) |
| `0 < i` | `Less(0, Complex(0, 1))` | `False` |
| `0 < \ln(-1)` | `Less(0, Ln(-1))` | `False` |
| `i = i`, `i = 0` | `True`, `False` | unchanged |
| `\left\{\frac{1}{0} > 0: 1, 0\right\}` | the held `Which` | `0` |
| `\left\{\sqrt{-1} > 0: 1, 0\right\}` | the held `Which` | `0` |
| `\frac{1}{0} \ne 0` | `True` | `True` (unchanged) |
| `0 < \infty`, `\infty = \infty` | `True` | `True` (unchanged) |
| `0 < x`, `x` free | `Less(0, x)` | `Less(0, x)` (unchanged) |
| `x < i`, `x` free | `Less(x, Complex(0, 1))` | `False` |
| `\ln(-1) \le \ln(-1)` | `True` | `False` |
| `0 < i < \mathrm{Missing}` | `Missing` | `False` |
| `\sum_{n=0}^{10} M(n)` with `M(n) := \left\{\frac{1}{n} > 0: 1, 0\right\}` | a held sum | `10` |

What the extension does NOT change:

- **`≠` (`NotEqual`)**, as in the 2026-10-20 decision: `1/0 ≠ 0` stays
  `True`, and `i ≠ 0` is `True`.
- **A chain** is the conjunction of adjacent pairs. Evaluation stops at
  the first false pair. A comparison with `Missing` is false, so
  `Missing < 0 < i` already fails at the first pair. For compiled
  comparisons with an absent operand see the
  [caveats](COMPILATION-MODEL.md#caveats-of-compiled-code).

The comparison stays inert only when no operand has a value with no order
and every operand that is not a number is a free symbol or an unevaluated
form that depends on one: `0 < x` with `x` free stays `Less(0, x)`, and so
does `0 < ix`. A value with no order decides `False` also next to a free
symbol, as `NaN` does (`x < NaN` is `False`): `x < i`, `\ln(-1) < x` and
`x < \frac{1}{0}` are `False`, and so is `\frac{1}{0} = x`.

How an operand is read:

- A number literal is read without a tolerance: `1 + 10^{-800}i` is not
  real, although its imaginary part is the double `0` (`isComplex`).
- A constant expression with no free variable that `evaluate()` leaves
  symbolic (`\ln(-1)`, `e^{25} + \ln(-1)`) is approximated to find its
  imaginary part, when the comparison methods did not decide the comparison
  and when a `≤` or `≥` was decided `True` (a tie: `\ln(-1) \le \ln(-1)` is
  `False`, as `i \le i` is). An imaginary part of that approximation of at
  most `10^{-14}` times the modulus is not read as nonzero: it can be the
  rounding error of a real value computed through complex values. This is
  the noise rule of `boxComplexResult()` in `library/arithmetic.ts`. The
  approximation of a quadrature is a `Measurement`, read through its
  nominal value: `0 < \int_0^1 e^{ix^2} dx` is `False`.
- No approximation is made for an operand whose type is `real`, or that
  holds a `Sum`, `Product`, `Limit`, `NLimit` or `NDSolve` (an iteration with
  no fixed bound): `0 < \sum_{k=1}^{\infty} \frac{\ln(-k)}{k^3}` stays
  unevaluated, and costs one numeric evaluation of the sum, not two.
- `=` is not approximated: only the literal `ComplexInfinity` decides it
  (`1/0`, `\Gamma(0)` and `\tan(\pi/2)` evaluate to it).

The engine builds some conditions as ordered comparisons. Those that can
see a complex constant are written for it:

- the convergence condition of an improper integral is on the real part of
  the exponent: `\int_0^1 x^{i\pi} dx` is `\frac{1}{1 + i\pi}` (the
  condition `0 < \operatorname{Re}(1 + i\pi)` is `True`), where
  `0 < 1 + i\pi` would have dropped the value;
- the root of an equation in a logarithm with a base that is not real has
  the condition `b \ne 0 \land b \ne 1`, not `0 < b`: `\log_{1+i}(x) = 2`
  has the root `2i`.
- **The comparison methods** (`isLess()`, `isGreater()`, `isLessEqual()`,
  `isGreaterEqual()`) still answer `undefined` for a complex operand. Engine
  code reads a `false` from them as "the other order holds", which is not
  true of a complex value.

Compiled routes. The compiled arithmetic does not change. On the
`javascript` target a pole computed at run time, and the
constant pole next to a variable, is the IEEE `Infinity`, which is ordered
(on `interval-js` the constant pole is a hoisted constant that compares as
`+∞`): this is a lane difference, recorded with the other divergences of
the `Infinity` projection in `docs/COMPILATION-MODEL.md`. Measured
2026-10-21:

| Expression | Input | Compiled | Interpreter |
| --- | --- | --- | --- |
| `\left\{\frac{1}{x} > 0: 1, 0\right\}` | `x = 0`, `javascript` | `1` (`(0 < 1 / _.x) ? 1 : 0`) | `0` |
| `\frac{1}{x} = \frac{1}{x}` | `x = 0`, `javascript` | `true` | `False` |
| `\left\{\frac{1}{x} > 0: 1, 0\right\}` | `x` = [0, 0], `interval-js` | [0, 0] (`\frac{1}{x}` is `empty`, so the comparison is `'false'`) | `0` |
| `\left\{\sqrt{x} > 0: 1, 0\right\}` | `x = -1`, `javascript` | `0` (the runtime rule of the complex modes) | `0` |
| `x < \frac{1}{0}` | `x = 1`, `javascript`, `interval-js` | `true` (`_.x < Infinity`, `'true'`) | `False` |
| `\frac{1}{0} = x` | `x = 1`, the same targets | `false` (`true` at `x = Infinity` on `javascript`) | `False` |
| `0 < \frac{1}{0}`, closed | `interval-js` | `'true'` (`_IA.less(_k1, _k2)`; no fold) | `False` |
| `\frac{1}{0} = \frac{1}{0}`, closed | `interval-js` | `'true'` (`_IA.equal(_k1, _k1)`; no fold) | `False` |

A closed comparison (no variable) folds to the value of the interpreter on
`javascript` and `glsl`, with or without `constantFold`
(a comparison folds under the opt-out because its result jumps at a point;
the fold reads the pole `ComplexInfinity` as a value with no order, not as
a float). Measured
2026-10-21, the same code with `constantFold: true` and `constantFold:
false`:

| Expression | `javascript` | `glsl` | `interval-js` |
| --- | --- | --- | --- |
| `0 < \frac{1}{0}` | `false` | `false` | `'true'` (no fold) |
| `\frac{1}{0} = \frac{1}{0}` | `false` | `false` | `'true'` (no fold) |
| `\frac{1}{0} = 0` | `false` | `false` | `'false'` (no fold) |
| `\frac{1}{0} \ne 0` | `true` | `true` | `'true'` (no fold) |
| `0 < i`, `0 < \ln(-1)` | `false` | `false` | compile-time decline |
| `i = i` | `true` | `true` | compile-time decline |
| `0 \le \infty` | `true` | `true` | `'true'` |

Before, the interpreter left the comparisons with a value with no order
unevaluated, the fold failed and the code was structural (`0 < Infinity`,
`true`), and under `constantFold: false` the code of a
comparison with the pole stayed structural also after the interpreter
decided it, since the pole is not an exact number. `interval-js` never
folds a comparison: its code computes an enclosure. `i < x` is still the
compile-time decline of a statically non-real operand, although the
interpreter answers `False` for it.

On `interval-js`, `1/x` over the point [0, 0] is already `empty`, so the
comparison is `'false'` (the 2026-10-20 rule) and nothing changed there.
Other kernels answer a pole over a point cell with `singular`, not `empty`:
`\frac{1}{x^2}`, `\cot x`, `\csc x` and `\Gamma(x)` at [0, 0], and
`\sec(x - \frac{\pi}{2})` at [0, 0]. A comparison with them is `'maybe'`,
which is sound but not the `'false'` of the interpreter; a `singular` result
does not record the cell, so the comparison cannot tell a point cell from a
wider one.

Implementation: `nonRealKind()`, `undecidedOrderedRelation()` and
`unorderedChainPair()` (`library/relational-operator.ts`), called by
`decideOrdered`, `decideEqual` and the adjacent-pair deciders of a chain
(`CHAIN_PAIR_IS_FALSE`). The conditions built over a real part:
`guardRealPart()` (`library/integrate.ts`) and the logarithm roots in
`boxed-expression/solve.ts`. Pinned in
`test/compute-engine/compilation/control-flow/condition-nan-undecided.test.ts` ("Tycho row 413
(a)").

## 1. The response channels — Settled taxonomy; the host-throw amendment is Proposed

When an operator receives an argument that is wrong in some way, the engine
answers through one of four channels. Which channel is not a per-operator
style choice; it is determined by *what kind* of wrongness it is.

**`Error` — the out-of-band diagnostic channel.** An `Error` expression
(type `error`) means *a language or operation contract was violated*: a
type mismatch (`Sin("banana")`), a parse fragment (`1+`), an arity
violation, a runtime conformance failure (a deferred type check that
settles against the slot), a failed dispatch (a non-function callee), a
violated precondition (an invalid option value, a dimension mismatch), or
an explicitly constructed `Error(…)`. It is the channel for wrongness that
is *about the program*, not about a mathematical value. A WRITTEN
`Error(…)` is therefore a static diagnostic node — it invalidates every
tree above it — and a program that wants to *produce* an error value at
run time calls `RuntimeError(code)` (ruled 2026-09-03), a valid application
typed `never` whose evaluation yields the `Error(code)` value. Its consumer is a
human or an IDE, so it carries provenance: an error code, the offending
sub-expression, and (as it propagates) a breadcrumb of the operators it
passed through. As a content type, `error` is a subtype of `any`, but not
of `value` or `expression`. It is a subtype of the inference marker
`unknown`, which restricts nothing. An explicit `any` or a union containing `error` can
describe error content, while ordinary successful-value signatures need
not enumerate evaluation failure.

**`NaN` — the in-band numeric indeterminacy value.** `NaN` means *the
mathematics was performed and has no answer in the numeric codomain*:
`Mod(1, 0)`, `0 * oo`, on the exact route, with a float operand and
under `.N()` (described below). It carries no provenance and follows IEEE 754
semantics: quiet, absorbing through numeric operations, `NaN == NaN` is
`False`. Within the numeric hierarchy, `NaN` is admitted **by `number`
and its own type `nan`** — the other numeric branches exclude
it (`complex`, `real`, `rational`, `integer`, all of which are
finite-only; `infinity`; and the signed-pair spelling `+oo | -oo`, which
is `±oo` exactly). `~oo` (`ComplexInfinity`) is likewise outside `complex`, but
it now has a home of its own: it is a member of `infinity`. The top
therefore decomposes with nothing left over —
`number = complex ⊔ infinity ⊔ nan` — and the exceptional points that
§5 set out to name are named. (The non-finite typing convention is in
`ARCHITECTURE.md`, "Non-finite typing convention for type handlers";
`src/common/type/types.ts` documents the numeric tower.) By the missing-value ruling of 2026-07-24 (next paragraph) `NaN`
also serves as the *absence* marker inside numeric domains.

**A form with no value is `NaN` on every route** (user decision of
2026-11-02, "One static error, one dynamic non-value per domain", above).
The exact route answers `NaN` for a form that has no value: `0/0`, `∞/∞`,
`0·∞`, `∞ − ∞`, `∞^0`, `1^∞`, `(−1)^±∞`, `Mod(x, 0)`,
`Remainder(x, 0)`, `Fract(±∞)`, `Log(1, 1)`, a special function at an
infinite point where it has no limit (`Gamma(−∞)`), the sample variance and
standard deviation of one datum (`Variance([5])`), and the skewness and
kurtosis of data whose values are all equal, one datum included
(`Skewness([5])`, `Kurtosis([√2, √2])`). The population variance of one
datum is `0`. `.N()` and every compiled target give the same `NaN`.
`Indeterminate` is an input spelling of `NaN` only: the MathJSON symbol
`"Indeterminate"`, the LaTeX `\operatorname{Indeterminate}` and the Epsil
name `Indeterminate` parse to `NaN`. Under `.N()`, a base raised to `±∞` is
compared with 1 after it is rounded to the working precision, so a base
closer to 1 than that precision can show is read as `1`: at
`ce.precision = 21`, with `x := (10^{100} + 1)/10^{100}`, `x^∞` evaluates
to `+∞` but its `.N()` is `NaN`. A pole stays `~oo` (`5/0`, `Gamma(0)`).

**Zero to the power zero** (user decision of 2026-12-15, CE-3146). A
finite base to the power 0 is `1` on every route, `0^0` included: at
canonicalization, under `evaluate()`, `.N()` and `simplify()`, over a
list (`[0, 1, 2]^0` is `[1, 1, 1]`), in a residue (`Mod(0^0, 5)` is `1`)
and on every compile target. This holds for an exact `0`, for `0.0` and
`-0.0`, for a complex 0, for a variable or a constant whose value is 0,
and for an exponent known only at run time: compiled JavaScript cannot tell
`0` from `0.0`, and a power series written from `k = 0` (`Σ x^k/k!`) or
the row `[t^j for j in 0..n]` of a Vandermonde matrix must have its first
term `1` at 0. `∞^0`, `NaN^0`, `1^∞`, `0^{-1}` (`~oo`) and a base whose
finiteness is not known (it keeps its power) do not change. `Root(0, ±∞)`
stays `NaN`: the exponent `1/n` is a limit there, and `0^{1/n}` is 0 for
every finite `n`. `Limit` does not read this value: in a limit, `0^0` is an
indeterminate form (`x^x` at `0⁺` is 1, `0^x` at `0⁺` is 0), and a limit
that does not exist is `NaN`. On `interval-js`, `x^0` is `[1, 1]` for every
base box, and the point base `0` with an exponent box `[0, d]` is a
`singular` jump enclosed by `[0, 1]` (`docs/COMPILATION-MODEL.md`).

**`Missing` preserves a position.** A read outside a collection uses
[the marker for the result](#missing-is-a-result-only--user-decision-of-2026-11-02).
A numeric miss and an undefined calculation can both give `NaN`.
`IsMissing` recognizes both and cannot distinguish their causes.

In `src/compute-engine/library/collections.ts`, `absenceMarker()` reads
the element type, or the value type for a dictionary or record. It
ignores the `missing` arm and uses `domainAbsenceMarker()` for a known
type. If the type gives no information, a bounded sample of a small
finite collection can establish a numeric result. Otherwise the read
type can supply the domain, with `Missing` as the fallback.

A read needs proof that the position lies outside the collection. This
can be a miss from the `at`
handler of a collection whose count is finite, a position past a finite
count, a position counted from the end of a collection of infinite count
(`Last(Range(1, ∞))` — there is no last element), or any position of a
collection that produces no elements (`Range(-∞, -1)`). A positive
position into an enumerable collection of infinite count has no such
proof — its handler can decline a position it cannot compute while the
position exists — so `At(xs, 5000)` over it stays unevaluated
(`isProvablyOutOfRange`, issue #449).

**Inert — "not yet", never "no".** An application that stays unevaluated is
a claim that evidence might still arrive: a symbol may get a value, a type
may be narrowed. Inertness is not a failure channel, and it must never be
the terminal answer to a question the engine could decide from what it
already has. Distinguish this from an application that *has* evaluated to
its own exact symbolic form (`Arcsin(2)`, `Ln(2)`): that is a decided exact
value awaiting numericization under the exactness contract (§2), not a
pending question.

Distinct from all four: **`Nothing` is the value of an empty block or of a
statement with no value, not a failure channel** (user decision of
2026-11-02, "One static error, one dynamic non-value per domain", above).
It is an ordinary element: no construction removes it, so a list, a tuple,
an argument list, a dictionary entry and a lazy view keep it in its
position, and `Map`, `Filter`, the aggregates and the statistics see it as
any other element. An operator that needs a value and meets it gives the
`incompatible-type` error: `Sum([1, Nothing])` is an error, not `1`. Using
`Nothing` for a failed computation or an out-of-band access is wrong: that
is what `Missing` and `NaN` are for.

A dictionary entry whose value is `Missing` is kept too (`{a: Missing}`
keeps the key `a`), as a tuple keeps its slot and a list its position (user
decision of 2026-11-07). A record type is closed, and a field that a value
can leave out is declared optional (`record{a: integer, b: string?}`). A
store of a record whose field holds `Missing` is accepted where the field
type accepts a present value (rule 5 below). A program that leaves a field
out says so: `DeleteAt(r, "b")` returns a copy without the key, and a
conditional spread (`{->, ...(if c { {b -> "x"} } else { {->} }), a -> 1}`)
builds the record with or without it. Design record:
`docs/plans/2026-11-07-ce71-record-fields.md`.

**Host exceptions.** The settled core: throws are reserved for API misuse
by the embedding program, cancellation, and compiled-code boundaries per
`docs/COMPILATION-MODEL.md`. Beyond that core, current behavior is more
throw-friendly than this model proposes, in two distinct ways:

- **Native faults from built-in strict handlers are converted, not
  loud.** A `TypeError`/`RangeError`/`ReferenceError` escaping a
  built-in, non-lazy `evaluate` handler is deliberately converted to a
  boxed error value (`boxed-function.ts`, the crash-conversion wrapper) —
  a shipped fix for real host crashes: an engine bug must not kill the
  embedding editor mid-evaluation. Amended and shipped 2026-09-02 (ruled
  the same day): the conversion is kept (host resilience is right), and
  the boxed error carries the distinct `internal-error` code with the
  message and the first frames of the stack as the parts of its
  `ErrorCode`, so an engine fault is never disguised as a user mistake and
  a bug report can be traced without re-running the crash
  (`handlerThrowToErrorValue`, `boxed-function.ts`; pinned in
  `test/compute-engine/evaluation/runtime-conformance.test.ts`).
- **A set of language-level contractual throws exists and is
  test-pinned**: the `Assign` redefinition discipline, a predicate returning a
  non-boolean (`Count`/`Filter`), a
  mistyped key function (`GroupBy`), element-wise failures enriched with
  broadcast context. *Proposed amendment (2026-08-25 review, pending
  ratification):* convert these to `Error` values; the inventory above is
  the migration list, and each is pinned by a test that will need an
  inline update. Function over-application ("Too many arguments") was
  converted on 2026-10-09 (user decision): a function literal applied to
  more arguments than it declares evaluates to
  `Error("unexpected-argument", <the first surplus argument>)`, with the
  frame of the call (`makeLambda`, `function-utils.ts`). A literal with no
  parameter — including the shorthand constant function, `Apply(3, 5)` is
  `3` — ignores its arguments. `Pipe` and `Map` are stricter than `Apply`: a
  number literal in the function position is the `incompatible-type` error
  (`5 |> 3` and `Map(3, [1, 2])`), because it is never a function. A symbol
  in that position is not refused, so that it can be assigned later: `5 |> f`
  evaluates to `f(5)`.

## 2. Which channel, when — Proposed (codifies current behavior, with the deviations listed in §7)

One definition the rules below lean on — *the exactness contract*:
`evaluate()` returns the most exact form — a function of an exact argument
stays exact or symbolic (`Ln(2)` stays `Ln(2)`) — while `.N()`
(equivalently `evaluate({numericApproximation: true})`) produces a float;
an inexact (float) argument numericizes under plain `evaluate()` too
(`Sin(5.1) → -0.925…`). (Previously written down only in the untracked
`ARCHITECTURE.md`; this sentence is its durable statement.)

Given an operator receiving a wrong or dubious argument, apply the first
rule that matches. The gate throughout is **evidence-based**: reject when
disjointness is *provable*, admit when types overlap or are unknown, and
re-check whenever new evidence settles.

1. **Provable contract violation, at the earliest layer that can prove
   it** — the operand's type is provably disjoint from the parameter type
   (the check argument validation performs in
   `src/compute-engine/boxed-expression/validate.ts`), or the defect is
   structural: a parse fragment, a missing or excess argument, an unknown
   named argument. Produce an `Error` at that layer — the parser for
   syntax, canonicalization for types and arity — wrapping the offending
   operand in place and preserving the surrounding structure
   (`Sin("banana")` boxes as `Sin(Error(…))`, not as a bare error), so
   diagnostics keep their position. Wrapping in place rather than
   collapsing is what keeps the expression a *document*: an expression can
   carry several independent error nodes and report them all at once, it
   still serializes back to the user's original formula with each offender
   annotated in place, and a structural repair (replace the one bad
   operand) has something to grab. The collapse still happens — at
   evaluation (§3), and in the type channel, where any invalid tree
   reports type `error` without being evaluated. This is the same division
   compiler frontends use: parse errors become error *nodes* in a full
   tree, never a bare error *value*, so downstream tooling keeps working
   on broken input.

2. **Admission for the uncertain** — an operand whose type merely
   *overlaps* the parameter type, or is unknown, is admitted at boxing.
   The interactive user gets leeway; evidence may arrive later. The check
   re-runs when it does: if evaluation settles the type against the slot,
   the same `incompatible-type` `Error` is produced then, at runtime
   (`Sum(["a", "b"])` boxes inertly because the list's element type was
   indeterminate, and evaluates to `Error(incompatible-type)` when the
   accumulator meets a string). This is the permissive-boxing posture the
   arithmetic operators already use: box permissively, guard in the
   evaluate handler.

3. **Value outside the naive domain, but mathematics has a standard
   extension** — return the extension, in no failure channel at all:
   `1/0 → ~oo` (projective infinity), `Ln(0) → -oo`, `Arcsin(2)` stays
   exact and numericizes into the complex plane, `Factorial(-2) → ~oo`
   (pole of Gamma). The empty-range conventions belong here too
   (`Sum` over an empty index range is `0`).

4. **A well-typed mathematical operation with no result in its codomain —
   return the codomain's absence marker at evaluation.** This rule is for
   *domain* failures of otherwise well-formed mathematical questions
   (`Mod(1, 0)` — a false `definedWhen` condition, in §4's terms), not
   for violated preconditions — an invalid option value, a dimension
   mismatch, an ill-formed index kind are contract violations (`requires`
   conditions, §4) and belong to rules 1/6. For example, `Mod(1, 0)` is
   `NaN`. An operation consuming an existing marker follows §3 instead.
   `Sin(Missing)` is `Missing`.

5. **Absent element or out-of-band access.** Apply the
   [selection rules](#missing-is-a-result-only--user-decision-of-2026-11-02)
   to an index out of range, a key with no entry or the first element of
   an empty collection.

6. **Runtime contract violations** — return an `Error` from evaluation.
   The line against rules 4/5: the marker applies when the operation is
   well-formed and simply has no answer or finds nothing there; an
   `Error` applies when the operation *itself* violates its contract (a
   failed `requires` condition, in §4's terms) and that only became
   provable at runtime. The known producers: the
   deferred check of rule 2 settling against the slot; an ill-formed
   operation on strings, collections, or structures (wrong index kind,
   invalid option, dimension mismatch); a non-function callee applied to
   arguments (`a := 5; a(x)`); a handler failure surfaced as an
   evaluation error rather than a host throw.

7. **Cannot decide** — the operand is symbolic, the type is indeterminate,
   the value is not yet known: stay inert. By the definition in §1, an
   operator may stay inert only while a later re-evaluation could still
   change the answer.

## 3. Propagation — rules agreed 2026-12-28, implementation pending where marked

**An error spreads when something needs its value, not when it is only
stored.** (User decision of 2026-12-28. It replaces the rule that a collection
keeps a failed cell and every other value does not, with its exceptions for a
tuple, a dictionary and a view.) In the examples, `err` is an expression whose
value is an `Error`, such as `numberFrom("bad")`.

1. **An error is the value of the operation that failed.** A value that holds an
   error is not itself an error: `[1, err]`, `(2, err)` and `{a: 2, b: err}` are
   a list, a tuple and a dictionary with one failed part. The rule is the same
   for a set, a record and an object.
2. **A read of a part needs only that part.** `(2, err)[1]` is `2` and
   `(2, err)[2]` is the error. A read of the shape needs no part:
   `Length([1, err])` is `2`.
3. **An operation that uses the whole value needs every part**, so it gives the
   error of the first failed part: `Sum([1, err])`, `Norm([3, err])` and
   `(2, err) + (1, 1)` are the error. An operator over an operand that is an
   error gives that error: `err + 1` and `Sin(err)` are the error.
4. **To pass a value to a function is not to use it.** The body runs, and rules 2
   and 3 apply in it: `(t => t[1])((2, err))` is `2`, and `(t => 1)((2, err))`
   is `1`. An argument that is an error is the value of the call, and the body
   does not run: `f(err)` is the error.
5. **When the good parts settle the answer, that is the answer.** This holds for
   a selection, a connective, a quantifier, a comparison and a membership test
   only: `If(True, 5, err)` is `5`, `And(err, False)` is `False`,
   `Element(2, [2, err])` is `True` and `(2, err) == (1, 3)` is `False`. When the
   answer depends on a failed part, it is the error: `(2, err) == (2, 1)`.
   Arithmetic never settles an answer in this way: `0 * err` is the error.
6. **An operation on each element fails one element at a time.** `[2, err] + 1`
   is `[3, err]`. A tuple is not a collection
   (`docs/plans/2026-11-29-tuple-as-value.md`), so it is one element:
   `[(2, err), (1, 2)] + (1, 1)` is `[err, (2, 3)]`.

An operator that is made to inspect errors (`IsError`, `Type`, `Match`) is the
one exception: it receives the error as a value.

[A declared type checks the successful parts](TYPE-SYSTEM.md#what-a-type-says).
For example, `(1, err)` fits `tuple<number, number>` and fails the check
against `tuple<string, number>`. A call that stops on an error preserves
the original diagnostic.

**An assignment stores the value, also when the value is an error.** (User
decision of 2026-12-28.) To assign is to store, not to use. After `let x: number = err`,
and after `x = err` with an earlier value of `x`, a read of `x` gives the error,
and the program reports it. A value of the wrong type is still refused: with
`x: number`, `x = "a"` is an `incompatible-type` error.

The cost of rules 2 and 4 is that a failure in a part that no operation reads
does not appear in the result. An Epsil program reports an error in a value that
a statement assigns, also when no later statement reads the failed part.

### Where the engine does not follow these rules yet

Measured on 2026-12-28 at `a41d61d0a90750aaf820f3f66008c7c44635e625`, in the
interpreter.

| Rule | Program | Today | By the rule | Issue |
| --- | --- | --- | --- | --- |
| 4 | `(t => t[1])((2, err))` | not evaluated | `2` | CE-4849 |
| 4 | `map(t => t[1], [(2, err), (1, 2)])` | `[err, 1]` | `[2, 1]` | CE-4849 |
| 3 | `(2, err) + (1, 1)` | not evaluated | the error | CE-4849 |
| 5 | `(2, err) == (2, 1)` | not evaluated | the error | CE-4849 |
| 3 | `norm([3, err])`, and `dot`, `trace`, `determinant`, `inverse` | the list or the matrix | the error | CE-5491 |
| 3 | `take([1, 2], err)`, `reverse(err)` | not evaluated | the error | CE-5493 |
| type | `let x: list<number> = [1, err]` | refused | accepted | CE-5495 |
| store | `let x: number = err`, then `x` | no value | the error | CE-5497 |
| store | `let x = 1`, `x = err`, then `x` | `1` | the error | CE-5497 |
| type | `((n: integer) => 3)(v)`, with `v` an `any` that holds `[err, 2]` | `3` | an `incompatible-type` error | CE-4945 |

CE-4807 (a named function called with a dictionary by an operator) is a
deviation from rule 4 too.

### The mechanism

Evaluating an expression that demands an operand whose value is an error gives
the first embedded error, with the traversed frames pushed onto its breadcrumb.
The cases that do not absorb are the first three exits of `_invalidValue()`
(`src/compute-engine/boxed-expression/boxed-function.ts`):

- **Observers** — operators flagged `inspectsErrors` run their handler on
  error operands instead of bubbling: `IsError(err) → True`, `Type(err)`
  reports `error`, and `Match` can dispatch on an error subject. Surface
  `match` is the sanctioned recovery boundary in Epsil. An observer inspects
  its declared operands only: the error of a surplus operand is the value of
  the call, as for any other operator (`Expand(x, 1)` is an
  `unexpected-argument` error).
- **A constructor stores its operands.** A `List`, `Tuple`, `Set` or dictionary
  literal keeps a failed part in place, so `[1, err, 3]` stays a length-3
  iterable list.
  The other cells of a `List` or `Set` literal are evaluated, and each failed
  cell stays as it is: with `a := 5`, `[a, ln("b")]` is
  `[5, ln(Error(…))]`, and `[I, err].N()` approximates the integral `I`. A
  set comprehension with a failed cell stays as it is, and so does a set
  literal of two elements whose second element is an `Element` or a
  `Condition` (the shape of a comprehension). The container is preserved, but its tree
  is still **invalid** — `isValid` is `false` for any tree containing an
  `Error` node, container or not (`error-value.ts`). Its type is still a
  collection type: the element type of a list literal leaves the failed cell
  out (`[1, err, 3]` is typed `vector<integer^3>`), so `[1, err, 3]` retains a
  collection type, not the whole-value type `error`, and `ListJoin` splices it
  as it splices any list. Today a variable declared `list<number>` refuses
  `[1, err, 3]`, against the rule above (CE-5495).
  Giving containers a validity notion distinct from their cells (a valid list
  with invalid cells) is a possible future refinement, not current behavior.

  The element type is a statement about the cells that did not fail, not a
  contract that every cell is present and successful. It does not change
  error propagation or container validity.

  **A `List` or `Set` literal with a failed cell is a collection that can be
  iterated** (decided 2026-10-19). Although its tree is invalid,
  `isCollection` is `true`, its count is the number of its cells, and a walk
  of its elements (`each()`, `at()`) gives the failed cell as the value of
  that element. A collection operator whose only errors sit in the cells of
  such literals (`Map(f, [1, err])`, `Reverse([1, err])`), or under a
  selecting operator such as an `If` in its callback
  (`Map(u ↦ If(u = 2, 1/"a", u), Range(1, 5))`, whose second element is the
  error), is a collection too, typed by its own type handler. An operator that reads the cells gives
  the failed cell to its body or callback, and the ordinary rules apply to
  what the body computes with it:

  - A positional operator keeps the cell: `Length([1, err, 3])` and
    `Count([1, err, 3])` are `3`, `First([1, err, 3])` is `1`, `[1, err,
    3][2]` is the error, and `Reverse`, `Take`, `Append` keep it in place.
  - A loop runs one turn for each cell, a `Map`, a comprehension and a
    broadcast give the cell to the body: `Map(u ↦ u + 1, [1, err, 3])`,
    `[x + 1 for x in [1, err, 3]]`, `[1, err, 3] + 1` and `Sin([1, err, 3])`
    are lists whose second cell is the error. A user function applied to the
    failed cell is the error (rule 4), so its body does not run for that
    cell. A selection keeps the error of a predicate or a guard in place:
    `Filter([1, err, 3], x ↦ x > 1)` is `[err, 3]`, as is the comprehension
    with the guard `x > 1`. An Epsil loop body that discards a value holding
    the error reports it as a nested statement.
  - An operator that demands the value of every cell answers the error of
    the first failed cell: `Sum`, `Product`, `Reduce`, `Max`, `Min`, `Mean`
    and the other statistics, `Sort`, `Ordering`, `ArgMax`, `MaxBy` and
    their `Min` twins, and `CountIf`. `Sort` and `Ordering` read the
    elements of a lazy source once, so a valid source that computes a failed
    element gives its error too: with `h(2)` an error, `Sort(Map(h, [3, 2,
    1]))` is that error.
  - `Count(xs, p)` gives the error only when the verdict of `p` for an
    element is an error. A failed cell that `p` selects is counted:
    `Count([1, err, 3], IsError)` is `1`, and `Count([[2, err], [1]], u ↦
    True)` is `2`. A user function applied to a bare failed cell is the
    error (rule 4), so `Count([1, err, 3], u ↦ True)` is the error.
  - **Membership and equality.** An answer that a valid cell decides is
    given; an answer that depends on the value of a failed cell is that
    cell's error. `Element(1, [1, err])`, `Contains([1, err], 1)` and `1 ∈
    {1, err}` are `True`; `Element(2, [1, err])` and `NotElement(2, [1,
    err])` are the error. `IndexOf(xs, v)` is the position of a match found
    before the first failed cell, otherwise the error. `Count(xs, v)`,
    `Union`, `Intersection`, `SetMinus` and `SymmetricDifference` are the
    error, since whether a failed cell is the same as another element
    depends on its value. `Unique` and `Tally` are the error only when
    there are at least two distinct elements (by `isSame()`): with one,
    nothing is compared, so `Unique([err])` and `Unique([err, err])` are
    `[err]` (two cells that are the same expression have the same value).
    Two collections are `Equal` (and not `NotEqual`) to the error when the
    comparison reaches a failed cell, and `False` (`NotEqual`: `True`) when
    their counts differ or two valid cells at the same position differ,
    before or after the failed cell: `[1, err] = [1, err]` is the error,
    `[1, err] = [2, err]` is `False`. The facts that decide the equality of
    two valid collections come first, with no walk: a set and a sequence,
    a string and another collection, or a `Tuple` and a collection
    are never equal, and neither are two collections whose counts are
    known and differ, an infinite count included (`[1, err] =
    Range(1, 10^12)`, `[1, err] = Range(1, +oo)` and `{1, err} = [1, 2]`
    are `False` at once). Otherwise the two collections are walked
    together, and the walk stops at the first pair that differs. A
    comparison that would walk more than `maxCollectionSize` pairs (all
    levels of nesting and all pairs of a chain together) stays undecided,
    also when it already met a failed cell, since a pair that it did not
    see could still differ. A chain decides pair by pair: a pair that
    differs makes `Equal` `False`, and a pair that is equal makes
    `NotEqual` `False` (`NotEqual([1], [1], [2, err])` is `False`). An
    operand that is not a collection value yet (`X` declared
    `list<number>` with no value) keeps the comparison inert before any
    failed cell is read. Two sets are compared by value, so a failed cell
    makes their equality the error. `isSame()` and `isEqual()` do not change: they
    compare the trees. A quantifier combines the answers by three-valued
    (Kleene) logic, as `Or` and `And` do (see "The connectives with a failed
    operand" below), so the order of the cells does not change the answer:
    an element that decides wins wherever it is. `Any([1, err, 3], x ↦ x >
    2)` is `True`, `All([1, err, -3], x ↦ x > 0)` is `False`, and
    `Any([1, err], x ↦ x > 2)` and `All([1, err, 3], x ↦ x > 0)` are the
    error. When no element decides, the answer is the error of the first
    failed element, also beside an element whose answer is undetermined or
    `Missing`. The walk still stops at the first element that decides. After
    a failed element it goes on to look for one. A source that is known to
    be finite is read to its end, however large. Any other source
    (`Range(1, +oo)`, `Repeat(5)`, a `Filter` over an unbounded range) is
    read for at most `iterationLimit` elements, the cap of the index
    searches over such a source, with or without a failed element: when no
    element decides before the cap, the quantifier stays unevaluated, since
    an element that decides can come later. `Any(Range(1, +oo), u ↦ u < 0)`
    stays unevaluated (it walked forever before), and
    `Any(Range(1, +oo), u ↦ u > 500)` is `True`. `ForAll` and `Exists` over
    a finite domain (`x ∈ [1, 2, 3]`, `x ∈ Range(1, 5)`) follow the same
    rule, and so does `ExistsUnique`, where a second witness decides
    `False`: `Exists(x ∈ [1, 2], (x = 2 ? err : x) > 5)` is the error (it
    was `False`), and an answer with a free symbol (`Exists(x ∈ [1, 2], x >
    n)`) keeps the quantifier unevaluated (it was `False`). Their domain is
    never walked past 1000 elements: a larger or infinite domain keeps them
    unevaluated.
    `Dedup` compares each element with the element before it, so a failed
    cell next to an element that is not the same expression gives the
    error: `Dedup([1, err, 1])` is the error (it is `[1]` if the cell is
    `1`), while `Dedup([err])` and `Dedup([err, err])` are `[err]`. `Dedup`
    evaluates a source that is not a lazy view once, and compares the
    numeric values of the elements under a numeric request
    (`Dedup([1/2, 0.5]).N()` is `[0.5]`). It works on that value, on the
    synchronous and the asynchronous route alike. The same rules apply to a
    valid lazy source that computes a failed element: with `h(2)` an error,
    `Element(5, Map(h, [1, 2]))`, `Contains(Map(h, [1, 2]), 5)`,
    `IndexOf(Map(h, [1, 2, 3]), 3)` and `Dedup(Map(h, [1, 2, 3]))` are that
    error, and `Element(1, Map(h, [1, 2]))` is `True`. Only a source that
    can hold a failed cell is read again for this check: an invalid
    collection, or a view that evaluates something for each element (`Map`,
    `Filter`, a comprehension), whose elements are memoized. A view that
    keeps the elements of a valid literal is not such a source: with `h(2)`
    an error, `Dedup(Rest([1, 1, h(2)]))` is `[1, err]`. A `Range` or an
    `Interval` keeps its arithmetic test (`Element(0.5, Range(1, 10^6))` is
    `False` with no walk), and an infinite source is not walked
    (`Element(0, Map(h, Range(1, +oo)))` stays unevaluated). A `List` or
    `Set` literal is read in full. A lazy view is read at most
    `maxCollectionSize` elements, and a read that stops there leaves the
    answer undecided, since a failed element can come later. `Dedup` does
    not check a lazy source that has an effect and is not listed (it can
    have more than `maxCollectionSize` elements, or its length has no known
    bound), because the check would run the effects one more time: a failed
    cell is then an element of the view.
    A set operation over several operands gives a definite error that it finds
    in any operand, also when the walk of another operand stopped early.
    The `contains` handler of a valid view decides alone when it declines:
    `Filter` declines when its predicate gives an error for the searched
    value, and the membership stays undecided. A search over
    a valid source that its own handler leaves undecided stays undecided:
    `Element(1.5, Filter([1.5, 2.5], (n: integer) ↦ n > 0))` stays
    unevaluated.
  - **A nested failed cell.** A cell that is itself a `List` or `Set`
    holding an error (`[1, err]` in `[[1, err], 2]`) is a failed cell. An
    operator that demands its value answers the first error at any depth of
    the cell, never the inner list: `Mean([[1, err], 2])` and `Sort([[2,
    err], [1]])` are the error. A function applied to such a cell receives
    it as a value, as it receives any list (`Map(u ↦ 1, [[1, err], [3]])` is
    `[1, 1]`), and a broadcast reaches the inner list (`[[1, err], 2] + 1`
    is `[[2, err], 3]`). The helper is `failedCellError()`.

  - **A dictionary with a failed entry** is a value for a function literal, as
    a list with a failed cell is: the body runs, and a read of another entry
    gives its value. `map(x => x["b"], [{a: err, b: 2}, {a: 1, b: 5}])` is
    `[2, 5]`, and `x => x["a"]` gives `[err, 1]`. `Filter`, `Reduce` and the
    other operators that call a function literal do the same. The valid
    entries must fit the declared type of the parameter. An operator that
    calls a named function with such a dictionary keeps the call unevaluated
    today (CE-4807), and so does a call of any function with a tuple that has
    a failed part (CE-4849). The predicate is `isFrozenArgument()`
    (`boxed-expression/error-value.ts`).

  A lazy operator holds its operands as written: a held `List` or `Set`
  literal with a failed cell is bound when the operator reads it, and so is an
  application whose only errors sit in the cells of such literals
  (`failedCellsAreIterable()`: `Reverse([1, err])`, `Sin([1, err])`,
  `f([1, err])`). The `canonical` getter binds these, while it keeps any other
  invalid tree as it is. So `ce.box(["Sum", ["List", 1, ["Error", "'oops'"], 3]])`
  is the error on the box route as on the parse route, and
  `Sum(Reverse([1, err]))` is the error too.
  Compilation is unchanged: a tree that holds a failed cell does not compile.
  The predicates are `isIterableWithFailedCells` and
  `isInvalidNonCollection` (`boxed-expression/error-value.ts`).

  Absorption looks at operands, not arbitrarily deep through stored
  values: `Sin([err])` is not the error, it is the list `[err]` (rule 6),
  while `Sin(err)` is the error. By rule 3, a view whose source or count is an
  error is that error. Today a view (an operator with a `collection` handler
  block, such as `Take`, `Reverse` or `Rest`) keeps an error in any of its
  operands in place (CE-5493): with `n := 5`, `Reverse(n)` evaluates to
  `Reverse(Error(…))`. An enclosing operator descends into it and gives the
  error: `Sin(Reverse(n))` is the error with the frames `{Reverse, 1}` and
  `{Sin, 1}`. The lazy operators that evaluate a held source (`Map`, `Filter`,
  `Differences` and the other operators listed in
  `docs/COLLECTIONS-MODEL.md`) follow rule 3 when the value of the source
  cannot be a collection: `Filter(n, f)` with `n := 5` evaluates to the error
  with the frame `{Filter, 1}`. The literal `Filter(5, f)`, refused at boxing,
  keeps the error in place.
- **A non-function callee reports its own problem first** (`a := 5;
  a(err)` reports that `a` is not callable rather than bubbling the
  argument's error).
- **A selecting operator propagates only what it demands** — ratified
  2026-08-27 with Contract B, implemented 2026-08-28. An error in an
  operand such an operator never demands does not bubble at evaluation:
  `If(True, 5, err).evaluate()` is `5`, and so are `And(False, err)` →
  `False` and `Coalesce(5, err)` → `5`. The boxed expression still carries
  the error for editor diagnostics — static analysis sees dead code;
  evaluation does not execute it. This matches the declared lazy semantics
  ("lazy in unselected arms", `docs/LANGUAGE-MODEL.md`). The dual
  obligation holds: a handler that *does* demand an operand and gets an
  error propagates it (`If(False, 5, err)`, `If(err, 5, 7)`). The
  implementation DEFERS absorption past the handler rather than skipping
  it, which is what discharges the dual obligation automatically — an
  error the handler demanded is embedded in its result and bubbles from
  there. The scope is the `selectsOperands` definition flag, NOT laziness:
  most lazy operators demand every operand, and several answer something
  else entirely when a demanded operand is unusable, so they keep
  absorbing before the handler runs (§7, the 2026-08-28 entry).

  **The rule holds under composition.** It is a property of the
  expression, not of the root: `1 + If(True, 5, err)` is `6`,
  `Not(And(False, err))` is `True`, and `[If(True, 5, err)]` is `[5]`,
  each the same answer the selecting subexpression gives on its own. An
  enclosing operator therefore treats a selecting subtree as opaque when
  it looks for errors to absorb, and evaluates it like any other operand;
  what that evaluation *returns* is what bubbles. The dual obligation
  still holds one level up — `Sin(If(False, 5, err))` is the error,
  because the selection demanded the failing arm and the error is then
  the operand's value. A selection that is not decided yet
  (`If(x == 4, 5, err)` with a free `x`, `Coalesce(x, err)`) stays inert
  with its diagnostic in place: it has neither demanded nor rejected the
  failing arm.

  **The connectives with a failed operand** (decided 2026-10-19). `Or`,
  `And`, `Nand`, `Nor` and `Implies` use three-valued (Kleene) logic for an
  operand that evaluates to an error, so the answer does not depend on the
  order of the operands. An operand that decides the answer decides it
  wherever it is, also after a failed operand: a `True` operand of `Or` or
  `Nor`, a `False` operand of `And` or `Nand`, and for `Implies(p, q)` a
  `False` antecedent or a `True` consequent. So `Or(err, True)` and
  `Or(True, err)` are `True`, `And(err, False)` is `False`,
  `Nand(err, False)` is `True`, `Nor(err, True)` is `False` and
  `Implies(err, True)` is `True`. When no operand decides, the answer is the
  error of the first failed operand, in the written order, also beside an
  unknown or an absent operand: `Or(err, False)`, `Or(err, A)`, `Or(A, err)`,
  `Or(err, Missing)` and `Implies(True, err)` are the error. An operand that
  is not a boolean is such a failed operand, since canonicalization replaces
  it with an `incompatible-type` error: `And(1, False)` and `And(False, 1)`
  are `False`, and `And(1, True)` is the error. A value that only the
  evaluation shows is not a boolean is refused in the same way, with the same
  error: `And(A, g(5))` with `g: (any) -> any` that returns its argument
  (`nonBooleanOperandError`, `src/compute-engine/boxed-expression/validate.ts`).
  Beside a list operand, the cells are refused, not the list. The condition of
  an `If` or a `Which` gives the same answer. Evaluation still goes left
  to right and stops at the first operand that decides, so the operands
  after it do not run; a failed operand does not stop it, so the operands
  after a failed one run, with their side effects. Symbolic operands keep
  their rules (`Or(A, True)` is `True`, `Or(A, False)` is `A`). `Xor` and
  `Equivalent` have no operand that decides the answer, so an error operand
  stays the answer. `Any` and `All` follow the same rule over the cells of a
  collection (see "Membership and equality" above). Compiled code does not
  change: a tree that holds an error does not compile, and the fallback
  evaluates it by these rules. The handlers are `evaluateShortCircuit` and
  its async twin (`src/compute-engine/library/logic.ts`),
  `quantifierWalk` (`src/compute-engine/library/collections.ts`) and
  `foldQuantifierAnswers` (`src/compute-engine/library/logic-analysis.ts`).

**Why collapse at evaluation rather than stay inert.** Expressions are
immutable, so evaluating does not destroy the in-place, multi-error
document form — the caller still holds the boxed expression; `evaluate()`
*selects* a result, it does not overwrite the original. Given that, an
inert result would add almost nothing for diagnostics (the boxed form
already serves them, and an invalid tree already reports type `error`
unevaluated) while costing the value-consuming side: every host consumer
would have to search a tree for the failure certificate instead of being
handed one, breadcrumbs (the evaluation path — an exception's stack
trace) would not exist, and — decisively — invalid trees flowing inert
through evaluation would be pattern-matchable by every rule and handler,
so a rewrite like `x·0 → 0` could silently launder a malformed input into
a clean-looking value unless every rule carried its own validity guard.
Absorption makes "garbage never becomes a plausible value" a locally
checkable invariant enforced at one choke point. The dividing principle
of the rules above: **absorb where a value was demanded of the
error; keep or skip it where the error is merely stored or never
demanded** — `Sin(err)` demanded a value, `[1, err, 3]` stores one,
`If(True, 5, err)` never asks.

**`NaN` propagates by IEEE**: absorbing through numeric operations,
`Equal(NaN, NaN) → False`, orderings involving `NaN` are `False`.
Aggregates propagate it (`Max(1, NaN, 3) → NaN`) and absence-discharge
operators treat it as absent (`IsMissing(NaN) → True`) — with the
information loss stated in §1.

**An operation that propagates `Missing` returns `Missing`.** This includes
numeric arithmetic. `Missing + 1` is `Missing`. The rules for producing
an absent value in a selection are [separate](#missing-is-a-result-only--user-decision-of-2026-11-02).
Comparisons with an absent operand follow the
[two-valued rule](#a-comparison-is-two-valued--user-decision-of-2026-11-02).
`Equal([1, Missing], [1, Missing])` is `False` and
`Equal([1, Missing], 1)` gives `[True, False]`. A comparison that depends
on a symbol with no value can still be undecided.

An explicit tuple preserves every coordinate. `(Missing, Missing)` has
two positions and is present. `Zip` preserves row and coordinate alignment.

One boxing-time exception,
ruled 2026-09-09: a big-operator bound WRITTEN as the literal `NaN` or the
symbol `Missing` (`Sum(x, (x, NaN, 3))`) is a program defect and is
rejected at boxing with a type error, like a string bound; a bound that only
EVALUATES to an absence (a piecewise call with no matching arm) is a
run-time value and the operator answers `NaN`. The per-operator policy — an
operator can reject, propagate, handle, or pass through an absent operand
— is the `missingBehavior` mechanism in
`src/compute-engine/types-definitions.ts`; elementwise and broadcast
interactions follow `docs/COLLECTIONS-MODEL.md` and
`docs/BROADCAST-MODEL.md`.

The tuple constructor no longer performs all-absent point normalization.
Whole-point absence still propagates through point arithmetic; further point
normalization must be specified by the mathematical operation rather than by
erasing an explicitly constructed data tuple.

`Nothing`, `Missing` and `NaN` all keep their position in a constructed list
and in a lazy view. An aggregate or a statistic does not skip a `Nothing`
element: it gives the `incompatible-type` error (`Mean([1, Nothing, 3])`).

**A WRITTEN absence symbol lowers to the target's object-domain null** —
`undefined` on JavaScript, and the target's numeric marker where there is no
object axis (the shader targets, the interval target). It is
a value the compiler spells out, not a free variable the caller supplies, so
`compile(Missing).freeSymbols` is empty; the object null rather than the
numeric marker, because the whole-collection rule above must keep an absent
cell distinct from a `NaN` one, and each target's numeric absence test
therefore reads the object null as absent too (2026-09-22).

For compiled operations on absent inputs see the
[compiled code caveats](COMPILATION-MODEL.md#caveats-of-compiled-code).
Use `Coalesce(p, 0) + 1` to supply a value before arithmetic.

**Absent values in collection operators** follow the same rules as other
values. See `test/compute-engine/collections/collections-absent.test.ts`.

- **A. Positional operators keep an absent cell in place.** `Length`, `Count`
  of a collection, `Join`, `Append`, `Insert`, `Reverse`, `Take`, `Drop`,
  `Zip`, `Sort`, `Unique`, `Tally`, `Map`, `At`, `First`, `Last`. An absent
  cell is a position like any other: `Length([1, Missing, 3])` is `3`,
  `Append([1], Missing)` is `[1, Missing]`, `Sort` puts absent cells last,
  `Unique` and `Set` keep one occurrence of each distinct marker.
  `Map(x ↦ 2x, [1, Missing, 3])` gives `[2, Missing, 6]`.
- **B. Aggregates propagate.** A failed element takes precedence over
  `Missing`, which takes precedence over `NaN`. `Sum([])` is still `0`.
  To skip absent elements, filter them out first.
- **C. Search is structural: a marker is found where the same marker sits.**
  `Contains`, `IndexOf`, `Element`, `NotElement`, `Count(xs, value)` compare
  by structural identity, the notion `Unique`, `Set` and `Tally` use.
  `IndexOf([1, NaN], NaN)` is `2`, `Contains([1, Missing], Missing)` is
  `True`, `Element(NaN, [1, NaN])` is `True`. A marker cell matches only the
  same marker, so the other cells decide every other answer:
  `Contains([Missing, 5], 5)` is `True`, `Contains([1, Missing], 5)` is
  `False`, and `IndexOf([1, NaN], Missing)` is `0`. A search never answers a
  marker, except for an absent collection (rule E). The search reads the
  needle as a value. A computed `Missing` matches `Missing`, a computed
  `NaN` matches `NaN`. Equality asks a different question. `NaN = NaN`
  and `Equal([1, Missing], [1, 5])` both give `False`.
- **D. A predicate selects a cell when it returns true.** An absent
  predicate result counts as false. `Filter([1, Missing, 3], x ↦ x > 0)`
  gives `[1, 3]`, and `All([1, Missing, 3], x ↦ x > 0)` is false.
  A predicate can select the marker itself, as in `Filter(xs, IsMissing)`.
  An undecided predicate in a pure filter leaves the selection pending.
  See [An early answer holds later](../ARCHITECTURE.md#an-early-answer-holds-later).
- **E. An absent collection makes the whole result absent** (ruled
  2026-09-26): `Length(Missing)`, `IndexOf(Missing, 3)` and
  `Reverse(Missing)` are `Missing`. A boolean predicate is the exception
  since the user decision of 2026-11-02 (two-valued comparisons, above):
  `Contains(Missing, 3)`, `Element(3, Missing)` and `IsEmpty(Missing)` are
  `False` (they were `Missing` before). `NaN` in a
  collection slot is a number, not an absent collection, so `Length(NaN)` is
  the same `incompatible-type` error as `Length(5)`, and `Join([1], NaN)`
  lifts the scalar to `[1, NaN]`.

For target support see the [compiler model](COMPILATION-MODEL.md).
The default propagation policy for numeric and collection parameters is
`signatureParamsPropagateAbsence()` in `boxed-operator-definition.ts`.
A search tests its needle as a value. For instance, a needle that is a
restriction with an undecided condition can still become `NaN`, so a
search whose result depends on that condition waits.

**Admission of a collection** tests its successful elements.
`list<missing | string>` as an inferred type can supply a `list<string>`
parameter even though the former is not a subtype of the latter. See
`absentElementsMatchParam` in `boxed-expression/validate.ts`.

At run time, the operator that reads an absent element decides, by the rules
above and by its `missingBehavior`. A text operator answers the error a scalar
absent operand gets, and the error names the element: `StringJoin(["a",
Missing, "b"])` and `Trim("xax", ["x", Missing])` are "expected `character |
string`, got `missing`" at `Missing`. An aggregate propagates the marker, a
positional operator keeps the cell, and a selection tests the predicate.
In Epsil, `stringJoin(map(i => xs[i], [1, 2]), "")` is `"ab"` with no
diagnostic, and with the indices `[1, 3]` the static check accepts the program
and the run answers that error. The `??` operator at the element
(`xs[i] ?? ""`) is still the way to supply a fallback instead.

Because errors absorb *before* ordinary handlers run, an ordinary
operator handler never receives an error operand and needs no error
tests — laziness does not change that, since a lazy handler that demands
every operand is served by the same pre-absorption. A **selecting**
handler (`selectsOperands`) is the exception: it runs on the invalid tree
and owns propagation for the operands it demands. An operator that wants
to *see* errors must be declared an observer. Any
future recovery operator (an `IfError(expr, fallback)` in the style of
Mathematica's `Check`) would be built on the same `inspectsErrors` flag
plus a hold on its first operand; the mechanism already exists.

## 4. What a signature promises — RATIFIED 2026-08-27: Contract B adopted

(Contract B below was adopted 2026-08-27 as part of the numeric-lattice
ratification package — decision record:
`docs/plans/2026-08-26-numeric-lattice-ratification-brief.md`, ruling R-A.
Contract A remains documented as the status quo being migrated away from.
The per-operator signature style — precision versus readability, leniency,
boxing-time versus evaluation-time surfacing — is governed by
`docs/SIGNATURE-GUIDELINES.md`.)

The shared core, in either contract:

> **The declared result type of a signature constrains *successful* values.
> It does not assert that the function is defined for every argument
> admitted by the parameter types.**

This is the optimistic (partial-function) reading, and it is what every
practical language does: a Java `int f(int)` may still throw; Haskell's
`head :: [a] -> a` is partial on `[]`. Two consequences hold under both
contracts below:

- **Evaluation failure is implicit; ordinary signatures need not append
  `| error`.** A successful-value signature does not guarantee that
  evaluation succeeds. This is distinct from explicitly describing error
  content with `error`, a union containing it, or `any`.
- **Input positions need no `| error` either**: §3's absorption guarantees
  a non-observer strict handler never receives an error operand.

The following contracts distinguish what declared types *describe*; Contract
B was adopted, while the broader presence questions remain in the design
note. A signature is
asked to do three jobs at once — **admission** (what input is a type
error), **domain description** (where the successes live), and
**documentation** (what a user, a doc page, or an Epsil hover learns) —
and the two contracts split those jobs differently. Take `Heaviside` as
the running example: its truth is "defined exactly on the real line
(`H(±oo)` included), where it takes exactly the values 0, ½, 1".

### Contract A — admission signatures (historical model being migrated away from)

The parameter type is the admission contract and must stay wide enough for
anything the operator should quietly tolerate: `NaN` types as bare
`number`, so a numeric parameter narrower than `number` turns a quiet
runtime `NaN` into a boxing-time `incompatible-type` `Error` under the
current checker (verified 2026-08-24: with `f` declared
`(real) -> number`, `f(NaN)` boxes as `f(Error(incompatible-type))`). The
declared result type must likewise stay wide enough to admit failure
values. So `Heaviside` declared `(number) -> number`, and the sharp truth
lived only in a hand-written per-operator type handler, which answered
`rational<0..1>` for a proven-real argument and wide `number` otherwise.

The cost, and it is real: **the public signature is nearly
information-free.** The most valuable facts about the operator — its
domain, its exact success values — are invisible in the API surface, the
generated documentation, and any tool that reads signatures; they exist
only as an implementation detail of the typing layer.

### Contract B — domain signatures — Ratified 2026-08-27 (as amended by both review rounds)

A definition declares **three separable facts**, of which only the first
is mandatory:

1. **The carrier signature** `(D₁, D₂, …) -> S`: each parameter's
   mathematical domain type, and the exact success type. Prefer the
   *precise* carriers — `real`, `complex`, `integer` — over bare
   `number`: since `NaN` (and `~oo`) inhabit only `number`, writing bare
   `number` as a parameter type smuggles the exceptional points into the
   domain and blurs the policies below. Bare `number` in a signature
   should be read as a smell.
2. **A per-parameter NaN policy** `nanBehavior: propagate | handle |
   reject`, symmetric with the existing `missingBehavior`. `propagate` —
   a `NaN` in this slot makes the application evaluate to `NaN`.
   `handle` — the handler sees the `NaN` and answers in its own codomain
   (membership predicates: `IsPrime(NaN) → False`). `reject` — `NaN` in
   this slot is a contract violation → `Error` (an index, a digit count,
   a dimension). The default is derived per parameter by a *mechanical*
   test — the conformance sweep depends on it being computable from the
   declaration alone: `propagate` when the slot's carrier is a subtype
   of `complex` that is **not** a subtype of `integer`, *and* the result
   type is numeric; `reject` otherwise. So `At(xs, NaN)` and
   `N(expr, NaN)` (integer slots) reject with no annotation, and `Sin`
   and `Heaviside` propagate with no annotation. The test is a default,
   not an inference of role — an integer slot can be a mathematical
   operand rather than an administrative index (`GCD`), and such an
   operator overrides explicitly. `handle` is always an explicit opt-in
   — a boolean codomain never implies the handler understands `NaN`.
   `propagate` is only *legal* on declarations whose result type is
   numeric: a quiet failure must speak the codomain's vocabulary
   (rule 4), so a non-numeric-result operator handles or rejects.
3. **A partiality declaration.** Being inside the carrier types does
   **not** prove success — `Mod(1, 0)` has both arguments proven finite
   integers and still has no answer; `0 · oo` makes a `nan` value
   (`NaN` on every route) from
   `NaN`-free inputs. Two *distinct* kinds of condition attach to a
   declaration, because they feed different channels — the distinction
   is central to the taxonomy:
   - **`definedWhen(args)`** — the *mathematical* domain condition;
     false → the rule-4 marker (`Mod`: `definedWhen: b ≠ 0`).
     `partiality: total` is the claim that no such condition exists
     (`Heaviside` on `real`); `may-marker` concedes a domain failure is
     possible without naming the condition. **Omitted partiality means
     `may-marker`** — the sound default; inferring `total` would
     recreate the `Mod(1, 0)` unsoundness. Authors opt into `total`, or
     supply the predicate so the gate — or a static analysis — can
     discharge it and recover sharpness.

     **RULED 2026-09-01: the omitted default is a RUNTIME contract only
     — it does not add `| nan` or `| missing` to the result type.**
     With no `partiality` declared, the
     value of an application may still be the codomain marker at
     runtime (rule 4 of §2, the `definedWhen` gate, and NaN propagation
     all keep their obligations), but the derived application type
     retains the success type `S` unless more specific typing applies.
     The rationale was to avoid adding the marker indiscriminately: a
     default alone cannot distinguish applications that return present
     results from those that can produce a marker. Spelling it on every
     handler-less head would lose precision (measured
     2026-09-01: binding `S | marker(S)` engine-wide broke 412 tests
     across 86 suites, turning `vector<integer^3>` into
     `list<integer | nan^3>`). For a numeric codomain this also matches
     the IEEE expectation that any numeric value may be `NaN` and that
     `NaN` propagates. A type therefore describes the *successes*; the
     result type says `| nan` (or `| missing`) exactly when an author
     DECLARES the partiality
     (`partiality: 'may-marker'`, or a `definedWhen` predicate that the
     arguments do not discharge) or the operands PROVE it (a provably
     `NaN` argument in a propagating slot). `total` stays meaningful as
     the stronger, auditable claim that even the runtime cannot produce
     the marker. The same holds on the INPUT side, for the same reason
     `| error` is never spelled there: an operand may arrive as a marker
     (`Length(First(t))` receives `Missing` when `t` is empty) without
     the parameter type saying so, and the per-parameter
     `missingBehavior` / `nanBehavior` policies govern what happens —
     a `propagate` slot absorbs it to the result marker, `reject`
     errors, `handle` lets the handler answer.

     **Clarification:** this rule describes the existing successful-value
     convention, not proof that markers cannot occur. For example,
     `Length(Missing)` produces `Missing`. Analysis and compiled code must not
     use the absence of a displayed marker union as a presence guarantee.
     Preserving known absence while keeping concise signatures is part of
     the design note; it does not require turning `unknown` into a content
     type that excludes markers.

     `may-marker` also covers
     *numeric-route* failures, not only mathematical ones: an exact
     value whose float image is not representable produces the marker
     too (`Sin(10000i)` is mathematically finite, but `.N()` overflows
     to `NaN` — verified 2026-08-25), so `total` asserts
     representability on the numeric route as well as mathematical
     definedness.
   - **`requires(args)`** — a *contract* precondition; false → `Error`
     (`MatrixMultiply`: `requires: columns(a) = rows(b)`; an option
     value in range; a well-formed index kind). This is the declared
     form of §2 rule 6.

   Both attach **per overload**, not to the operator as a whole.
   Mathematical domains can be *relational*, so the framework
   centralizes the mechanics but the operator supplies the condition:
   as a declared predicate, or as a check inside the handler routed to
   the matching channel.

### Absent arguments

[Declared types and absence](TYPE-SYSTEM.md#declared-types-and-absence)
covers storage. These rules describe what happens at a call.

**An absent argument at a library parameter that excludes absence is refused
— decided 2026-10-21 (decision P2).** The resolved absence behavior of an
operator (`resolvedMissingBehavior`, `boxed-operator-definition.ts`) used to
leave the `pass-through` class with no rule: the handler received the absent
value and answered as it happened to (an error value from `ToUpperCase`, a
value computed from the marker by `Parse` or `IsSquareMatrix`, the marker
from `ToCNF`). Now `refusesAbsentOperandAt(i)` gives one default: an absent
scalar operand at a position whose declared parameter type excludes absence
and is read as data (not a number, a collection, a function, `expression`,
`symbol`, `any` or `unknown`) is an `incompatible-type` error naming the
parameter. A
declared `handle`, a resolved `propagate`, an operator that holds its
operands (`lazy`, a hold class other than `evaluate`) and a function literal
are exempt. An expression transformer (`Expand`, `ExpandAll`,
`PiecewiseExpand`, `Factor`, `Together`, `Distribute`, `Cancel`,
`PartialFraction`, `Apart`, `TrigExpand`, `TrigToExp`, `TrigReduce`) holds
its operand but gives the same error itself when the operand it reduced
(`reduceTransformerOperand`) has the static type `missing`
(`absentTransformerOperandError`, `boxed-expression/utils.ts`; CE-70):
`Expand(At(["a", "b"], 5))` is refused. The operand is not evaluated, so an
operand absent only by its value is given back.
A caller can use a guard, `??` or the presence assertion `x?!`.
See `test/compute-engine/evaluation/absent-argument-library-default.test.ts`.

**User functions.** Bind `Missing` at any parameter, including a typed
parameter. Check the successful parts of a structured argument. A direct
error still stops the call. A literal clause requires its literal, so
with `f(0) = 1` and `f(x: real) = 7`, `f(Missing)` gives 7. The body
runs with all its effects. To prevent a call on absence, guard the call
or assert presence at the argument. A supplied value never triggers a
default. A point of `NaN` coordinates is still a point.

In particular a read past the end of a list of points can supply a point
of `NaN` coordinates. See
`test/compute-engine/binding/absent-argument-annotated-parameter.test.ts`.
A result type describes successful values, and a potentially absent argument
may be present at the call. A program cannot annotate a parameter with
`T | missing`. Compiled code has its own
[caveats for absent arguments](COMPILATION-MODEL.md#caveats-of-compiled-code).

**A user function accepts `NaN` at a numeric parameter — RULED
2026-09-30.** `NaN` is what a numeric computation answers when it has no
value: a restricted number whose condition fails, a read past the end of a
list of numbers, `0/0` with a float. In the lattice `nan` is a member of
`number` and not of `integer` or `real`, so `f(n: integer)` refused an
argument that `f(n: number)` accepts, an Epsil `function` answered an
`incompatible-type` error where the same body declared through
`ce.declare` answered `NaN`, and the literal `NaN` was refused at boxing on
both routes. A user function with one clause (a function literal, a
function held as a value, an Epsil `function` with one parameter list) now
accepts a `NaN` argument at every parameter typed with a numeric type, at
boxing (`acceptsNaNArgument`, `boxed-expression/validate.ts`) and when it is
applied (`acceptNaNAtNumericParams`, `function-utils.ts`). A function with
several clauses does NOT accept `NaN` at a numeric parameter (user decision
2026-10-17, which amends this ruling): the clauses are selected by the value
of the argument, and no clause is the correct one for `NaN` (`fib(NaN)` with
the clauses `fib(0)`, `fib(1)` and `fib(n: integer)` would select `fib(0)`, or
recurse on `NaN − 1` until the recursion limit). With the clauses
`f(n: integer)` and `f(s: string)`, `f(NaN)` is
`Error(incompatible-type, "integer | string", NaN)`, and `f(x)` with
`x: number := NaN` is the same error with the type `number`; the one-clause
`g(n: integer) = n + 1` gives `g(NaN) = NaN`. A clause whose parameter is
the literal `NaN` (`f(NaN) = 0`) still matches `NaN`. The function is
applied and its body computes with `NaN`: this is not a `propagate`
policy, and the conservative floor of §4 (a user callable has unknown NaN
behavior) is unchanged. A
number that is not `NaN` is checked as before (`1.5` at `integer` is
refused), and library operators keep their own `NaN` policy.

**Declared scalar parameters.** A signature supplied to `ce.declare`
constrains the present value when the function runs, including a value
unavailable when the call was boxed. A list or point fails a scalar
check. A `broadcastable<T>` parameter checks each mapped item against
`T`. Both forms bind `Missing` and use the numeric policy above.
See `declaredScalarConformance` in `boxed-expression/boxed-function.ts`.

**A symbolic argument whose type does not decide.** With `h` declared `(integer) -> integer` and assigned `k ↦ 2k`,
and `m` with no value, `h(m)` gave `2m`. The result held no trace of the
parameter type, so after `m := 1.5` its value was `3`, where `h(1.5)` is an
`incompatible-type` error. The call now stays `h(m)` over its evaluated
arguments, and a later evaluation checks the value
(`declaredArgumentUndecided`, `boxed-expression/boxed-function.ts`). What each
argument with no concrete value does:

- Its type fits the parameter and rests on no inferred type: the body is
  applied. `h(n)` with `n` declared `integer` gives `2n`.
- The parameter admits every real number (`real`, `number`), and the argument
  is a symbol with no declared type, or its type fits the parameter: the body
  is applied, because a symbol with no declared type stands for a real number.
  `f(x)` with `f` declared `(real) -> real` gives `x^2`, and `D(f(x), x)` gives
  `2x`. A later value outside the parameter type (`x := i`) is not checked in
  that result. `f(x + i)` and `f(Sqrt(x))` stay, because their types do not fit.
  `f(x + 1)` stays too while `x` has neither a declared nor an inferred type,
  because the type of `x + 1` is then `number`. With `x` declared `real`, or
  after an earlier `f(x)` has inferred `x: real`, the type of `x + 1` is `real`,
  and the body is applied.
- It has a boolean type, or another type that is not numeric, and it is not a
  bare symbol: the body is applied. `p(x > 0)` at a `boolean` parameter does.
- Otherwise the call stays: `h(m)`, `h(m + 1)`, `h(z)` with `z` declared `real`.
  This reads the type and not how it was derived, so `h(Floor(q))` stays, although
  its value always fits.

The rule applies at a list, a tuple or a record parameter too. With `F = (x: list<real>) ↦ x`, `F(s)` stays for `s` with no declared
type and for `s` declared `real | list<real>` (CE-2119). A transparent alias is
read as the type it names: `s` declared `U`, with `U = real | list<real>`, is
admitted at `list<real>` before it has a value, and `F(s)` stays. A component of
a tuple, an element of a list or a field of a record declared `unknown` stands
for a real number, as a symbol with no declared type does:
`q: tuple<unknown, unknown>` fits `tuple<real, real>`, `L: list<unknown>` fits
`list<real>` and `r: record{x: unknown}` fits `record{x: real}`, and the body is
applied. A later value outside the parameter type (`q := ("a", "b")`) is not
checked in that result. At `record{x: integer}`, the call with `r` stays, and
after `r := {x: 2}` it gives the value of the body (CE-2270). A record with a key
that the parameter does not have is still refused. A record field of a wider
declared type defers, as a tuple component does: `r: record{x: real}` at
`record{x: integer}` stays, as `q: tuple<real, real>` at
`tuple<integer, integer>` does, and after `r := {x: 1.5}` the call is an
`incompatible-type` error. The call of a user function checks the fields of a
dictionary value when it runs. A dictionary literal is read field by field: with
`L = [1, 2]`, `h({a: L[1]})` at `record{a: real}` is admitted, as `L[1]` is at
`real`, and `{a: "s"}` is refused at once (CE-3299). A record argument that
has a field with no value waits, as a scalar argument does: with `y` declared
`number`, `h({a: y})` at `record{a: integer}` stays. An argument whose type
has an arm that is not a record (`real | record{x: real}`) is refused. A host
operator does not check the fields when it runs, so it still refuses a field of
a wider type.

A symbol is a value of the type `symbol`, so at a parameter that admits `symbol`
the body is applied to it: with `f` declared `(symbol) -> symbol` and assigned
`s ↦ s`, `f(q)` gives `q`. The type that a use in arithmetic inferred for the
symbol does not change this: after `q^2`, `q` is typed `number`, and `f(q)` is
still `q`, as is `[q]` at `list<symbol>` (`freeSymbolsAdmitted()`,
`validate.ts`). A variable declared `symbol` or `list<symbol>` takes the same
values (`freeSymbolsFit()`, `free-symbol-admission.ts`). A symbol with a
declared type (`let q: number`), a constant and a symbol with a value are refused at `symbol`: after `q := 2`, `f(q)` is an
`incompatible-type` error. In a function with several clauses, a clause that
accepts the inferred type is selected first: after `q^2`, `g(q)` selects
`g(x: number)` and not `g(x: symbol)`.

The same rule applies to a parameter that the author annotated on the literal
(`makeLambda`, `function-utils.ts`). With `function h(k: integer) { 2*k }`, `h(m)`
stays `h(m)`, and after `m = 1.5` it is an `incompatible-type` error. A literal
applied directly stays as an inert `Apply` of the literal:
`((k: integer) => 2*k)(m)`. So does a callback: `Map` over `[m, 1]` with
`(k: integer) ↦ 2k` gives `[Apply(…, m), 2]`. A bare parameter beside an annotated
one holds nothing, and neither does a type that element-type inference wrote on a
callback parameter: `Map` over `[m, 1]` with `k ↦ 2k` gives `[2m, 2]`. An inner
application that stays is a value of the function that holds it, and that
function has its own rule: `w = x ↦ ((k: integer) ↦ 2k)(x)` gives
`w(m) = Apply(…, m)`.

Not in this rule, for a declared parameter and for an annotated one:

- An element of a declared `broadcastable<T>` map or of a point-list map: with
  `h` declared `(broadcastable<integer>) -> integer`, `h([m, 1])` applies the
  body to `m` (`[2m, 2]`). An element with a declared type that neither fits
  the parameter nor is provably outside it is decided by its value. With no
  value, its cell is the call of the function on it, which stays by the rule
  above: with `z` declared `real`, `h([z, 1])` is `[h(z), 2]`, then `[6, 2]`
  after `z := 3`, and an `incompatible-type` error in the first cell after
  `z := 1.5`. Two limits. When a mapped parameter has a type that can hold a
  list (`broadcastable<number | list<number>>`), such an element with no value
  is still the `incompatible-type` error of its cell. When another mapped
  argument is a list of lists, the row maps again and the element is a scalar
  beside a mapped argument (the next item): with `F` declared
  `(broadcastable<integer>, broadcastable<real>) -> real` and assigned
  `(k, x) ↦ k x`, `F([z], [[1, 2]])` is `[[z, 2z]]`, as `F(z, [1, 2])` is
  `[z, 2z]`. A list at a plain scalar parameter is not mapped:
  the parameter is strict, and with `h` declared `(integer) -> integer`,
  `h([m, 1])` is an `incompatible-type` error (P2 of
  `docs/plans/2026-11-28-parameter-binding-model.md`).
- A symbolic scalar beside a mapped argument of a declared `broadcastable<T>` or
  point-list map: with `h` declared `(integer, broadcastable<real>) -> real`,
  `h(m, [1, 2])` is the list `[m, 2m]`, and the map does not stay for `m`. A
  length error of the mapped arguments and a lazy collection beside them need
  the map to run, so the check does not come first. A function declared with
  `evaluate` also applies the body at evaluation when a call boxed while `m` had
  no value is evaluated after `m := 1.5`.
- An argument with a collection type that is not a symbol (`Range(1, 2)`): no
  later assignment decides it. The broadcast and the maps handle it.

**An accessor states the absent case only when it can happen — RULED
2026-09-30.** `First`, `Second`, `Third`, `Last` and `At` with a literal
index are typed `T | marker(T)` (§3.C) when the access can find nothing,
and `T` when the operand is proved to hold the position: a list type with
a length (the type of a list literal), a string literal, a `Range` with
literal bounds (`provenLengthD`, `library/collections.ts`).
`First([(1, 2)])` is `tuple<integer, integer>`; `First(Filter(xs, p))` is
`missing | tuple<integer, integer>`. A position proved not to exist keeps
`T | marker(T)`, so that a chained read still chooses its marker from the
element type (`M[7][1]` over a matrix is `NaN`).

The three worked declarations:

```
Heaviside: (real) -> rational<0..1>          // partiality: total
Sin:       (complex) -> complex              // may-marker: sin(±oo) has no
                                             //   limit; float overflow
Mod:       (real, real) -> real              // definedWhen: b ≠ 0
```

with every `nanBehavior` above left to its derived default (`propagate`).

**The derived application type** follows from the three facts and stays
honest about what has and has not been proven:

```
S
  | marker(S)   while a DECLARED partiality condition is not discharged
  | nan         while a propagating parameter might receive NaN
```

narrowing to exactly `S` when *both* are discharged: the declared
partiality (`may-marker`, or a `definedWhen` predicate) is absent,
`total`, or proven for these arguments, *and* every propagating slot's
argument type excludes `NaN`. (Per the 2026-09-01 ruling above, only a
DECLARED partiality puts `marker(S)` into the type; an omitted one does
not.) This needs the `nan`
singleton of §5 to be expressible — `rational<0..1> | nan` says vastly
more than a collapse to bare `number`. Under B the type of `Heaviside` is
read off its declaration, `(real | signed_infinity) -> rational<0..1>`, by
the generic derivation, with no hand-written type handler
(`library/arithmetic.ts`).

**The derived behavior table.** For each argument of a declared
`(D) -> S`, the first matching row wins — and the `NaN` row runs
**before** domain membership, so the policy applies whether or not the
carrier happens to contain `NaN`:

| The argument… | Behavior | Phase |
| --- | --- | --- |
| is `NaN` | per that slot's `nanBehavior`: propagate → `NaN` · handle → handler answers · reject → `Error` | evaluate |
| provably inside `D` | handler runs; success in `S`, or the rule-4 marker where the partiality condition fails | evaluate |
| provably disjoint from `D` | `Error(incompatible-type)` | the moment disjointness is provable |
| overlaps `D`, not settled | admitted; inert until evidence arrives, then a row above | boxing admits; evaluate re-tests |

Signed infinities need no row of their own — they are ordinary values of
`real`/`complex` and land in the membership rows. `~oo` lands in the
membership rows too once it has a nameable type (§5): outside every
carrier below `number`, hence provably disjoint from a `(real)` or
`(complex)` parameter — `Heaviside(~oo)` → `Error` at boxing. Until that
singleton exists, `~oo` types bare `number`, which *overlaps* `real`, so
the gate must recognize the concrete value to reject it early — one of
the two reasons §5 proposes the singletons now.

**NaN composition.** The precise ordering, so multi-argument cases have
exactly one answer:

1. At boxing, the NaN policy is tested *before* ordinary type
   disjointness: a proven `NaN` in a `reject` slot becomes an `Error`
   immediately; a proven `NaN` in a `propagate` or `handle` slot is
   admitted even though `nan` lies outside the carrier.
2. At evaluation, every demanded strict operand is still evaluated —
   quiet propagation never skips a sibling operand's effects and never
   changes evaluation counts.
3. Across operands, the stronger channel wins: an embedded `Error` or a
   `reject`-slot `NaN` → `Error`; else any `propagate`-slot `NaN` →
   `NaN`; else `handle` slots and ordinary evaluation proceed.

So a function receiving `NaN` in both a rejecting and a propagating slot
produces the `Error`, and a propagating `NaN` alongside an effectful
strict sibling still runs the sibling.

Today's box-error / evaluate-error / inert variability stops being three
policies an author chooses among: it is one policy indexed by *when the
argument's evidence settles* (a literal settles at boxing; a collection
element may settle at evaluation; an unbound symbol never does). Because
success is claimed only where the partiality declaration says so,
inertness means exactly "no value yet" — never "a value the handler
declined". The user-facing summary needs no per-operator knowledge:
wrong kind of thing → immediate error; `NaN` in → `NaN` out unless the
signature says otherwise; a well-formed question with no answer → the
codomain's marker; unknown → waits. The residual judgment — carriers,
policy overrides, partiality — is the operator's mathematical definition
itself, irreducible but made once, in one declaration, guided by the
criteria below. And the table is executable: a conformance sweep can
derive each operator's expected behavior from its declaration, probe it
with the canonical kit (a string, `NaN`, `~oo`, `i`, a non-integer, an
unknown symbol), and turn library-wide drift into a test failure instead
of an anecdote.

**Choosing carriers.** For the real-vs-complex choice on numeric
operators the criterion is crisp: *does the definition depend on the
order of the real line?* Order is exactly what the complex numbers lack,
so order-dependent operators (`Heaviside`, `Max`/`Min`,
`Floor`/`Ceil`/`Round`, comparisons) declare `(real)`, and operators with a
genuine complex extension (`Sin`, `Sqrt`, `Ln`, `Exp`, `Arcsin`, `Erf`, and
`Sign`, whose complex extension is `z/|z|`) declare `(complex)`.

The carrier is not "the narrowest interesting input" — it can push the
other way. **Predicates declare wide**: a membership-style predicate
(`IsPrime`, `IsInteger`, …) is a claim "x ∈ S", and `False` is a
*success* value, not a failure — "3.5 is not prime" is a well-formed true
sentence, so `IsPrime` is genuinely total on its numeric carrier and
declares `(number) -> boolean` with `nanBehavior: handle` (explicit),
answering `False` for a provably non-integer argument, `NaN` included.
The one part of `number` it does not accept — the infinities — is
enforced by the HANDLER, not written into the signature: a declared
parameter type is also what an undeclared argument symbol is inferred
from, so the narrower spelling declared the caller's own `n` as
`complex | nan`. Put in the signature what a caller should be held to;
put in the handler what only the implementation knows.
`IsPrime(~oo)`, by contrast, is an `Error` (outside the carrier), and the
asymmetry with `IsPrime(NaN) → False` is deliberate:
`NaN` is the one value governed by a *policy* channel — IEEE gives it
dataflow semantics of its own — while `~oo` is an ordinary, if
exceptional, value governed by carrier types like any other. A pure
membership reading could defensibly answer `False` instead; the
carrier-discipline reading is chosen for predictability, and the
convention is stated here so the boundary is deliberate, not accidental.
It
does not widen to `any`: for a string the question is type confusion, not
membership, and the boxing Error is the wanted diagnostic (Mathematica's
fully-total `PrimeQ["banana"] → False` is the cautionary tale — typos
flow through as `False` forever). The general criterion: when the
codomain contains a truthful off-domain answer, the carrier widens to
everywhere that answer is truthful; when it does not (`Heaviside(i)` has
no value under any convention), the carrier stays the success region.

**One implementation, not one per operator.** The table, the marker rule,
and the derived typing belong in the generic dispatch path, not in
operator definitions. The evaluation pipeline already has three generic
stages no operator implements for itself — error absorption
(`_invalidValue()`), signature validation, and hold processing — and B
adds the remaining ones in the same style: the evidence-based admission
test in the validation layer, and a pre-handler gate applying the table.
What the framework *cannot* do is prove relational mathematical domains;
those enter as declared predicates or in-handler checks (fact 3 above),
and the handler otherwise contains only mathematics. The sanctioned
opt-outs remain the existing flags (observers, collection heads, lazy
operands). The known migration hazard: operators with canonical handlers
currently bypass declared-signature validation entirely, so the generic
gate must claim that class too — otherwise they remain exactly the drift
population this section exists to eliminate.

**Policies are part of a callable's contract.** `nanBehavior` and
partiality shape both runtime semantics and the derived application
type, so higher-order call sites need them: `Map(f, xs)` and a function
value stored in a symbol must let the engine derive whether applying `f`
can produce `nan` or a marker. The representation is an open
implementation design (§7): carry the policies as effects/refinements in
the function type; attach definition metadata to callable values; or —
the conservative floor that must hold regardless of representation —
treat an unknown or user-defined callable as `may-marker` with unknown
NaN behavior. This touches function subtyping, callback validation, and
compilation.

Why B is feasible now rather than aspirational: the operand-descriptor
layer has already stopped trusting declared result types as unconditional
truths about applications — application finiteness is read from the
expression's own evidence as a backstop, a posture adopted after
measurement showed contract-only reasoning wrong. That is exactly the
consumer discipline B requires. The remaining migration cost is every
reader of a *declared* type that treats it as an unconditional claim
(type-keyed guards, compile lowerings reading declared ranges): each must
either condition on the derived application type or on proven domain
membership. Signature flips can then land operator-by-operator.

Precedents for B's shape: refinement-type systems (Liquid Haskell, F*)
declare exactly such domain/success types with side conditions discharged
separately — `partiality: predicate(args)` is a refinement condition by
another name; Lean makes partial reals total with a junk value
(`Real.sqrt (-1) = 0`) — the marker is that junk value, IEEE's own; and
IEEE itself is the precedent for per-slot `NaN` propagation combined with
documented domains.

### The worked example under each contract

| | Contract A (status quo) | Contract B (as amended) |
| --- | --- | --- |
| Declared | `(number) -> number` | `(real) -> rational<0..1>` · partiality `total` · `nanBehavior` derived (`propagate`) |
| What a user/doc/hover learns | nothing beyond "numeric" | domain, exact success values, NaN policy, totality |
| `Heaviside("banana")` | `Error` at boxing | `Error` at boxing |
| `Heaviside(i)` | admitted; inert forever today | `Error` at boxing |
| `Heaviside(~oo)` | admitted; inert forever today | `Error` — at boxing with the §5 singleton, at evaluation without it |
| `Heaviside(NaN)` | admitted; inert today | `NaN` at evaluation |
| `Heaviside(±oo)` | `1` / `0` | `Error` at boxing — `real` is finite-only, so `±oo` is out of the declared domain; `(real \| +oo \| -oo) -> …` is the spelling that keeps admitting it |
| `Heaviside(x)`, `x` unproven | `.type` = `number` (type handler) | `.type` = `rational<0..1> \| nan`, derived |
| `Heaviside(x)`, `x` proven real | `.type` = `rational<0..1>` (type handler) | `.type` = `rational<0..1>` exactly (total + `real` excludes `NaN`), derived |
| Where the sharp claim lives | bespoke type handler | the declaration itself |

## 5. The exceptional numeric points and the lattice — RATIFIED 2026-08-27 (singletons adopted; placement superseded by the lattice flip)

(The singleton refinements below were adopted 2026-08-27 — ruling R-B of
`docs/plans/2026-08-26-numeric-lattice-ratification-brief.md` — together
with the finite-by-default lattice flip, which supersedes this section's
placement premise as the amendment paragraph at the end of the section
describes: the `~oo` singleton is spelled `~oo` and is a member of the new
`infinity` type.)

Settled placement (ruled 2026-08-21, pinned in
`test/compute-engine/types/numerics/non-finite-typing.test.ts`): `NaN` **and** `~oo`
are admitted only by the top type `number`. Every carrier below `number`
excludes both. `~oo` is *undirected* — a value counts as `~oo` exactly
when its imaginary part is infinite; a directed infinite value (`∞ + i`,
`±oo`) is a different thing and lives inside `complex`/`real`. Do not
"fix" `~oo` back into `complex`: that state existed, produced three
sign-consistency bugs, and was deliberately removed. (Note in passing:
the pre-flip numeric-tower comment decomposed `complex` into its finite
twin plus the signed pair `non_finite_number`, which under-counted —
mixed directed infinities like `∞ + i` were `complex` but in neither
named part. The flip closes that hole: such values are members of
`infinity`, which is defined by infinite magnitude.)

Proposed — **introduce two singleton refinements now** (upgraded from
"demand-driven" by the 2026-08-25 reviews):

- `nan <: number`, disjoint from `complex` and everything below it,
  disjoint from `error`;
- `complex_infinity <: number`, likewise disjoint from `complex` and
  from `nan` (its value population is exactly the engine's
  `isComplexInfinity` test).

These are *new names for existing regions*, not moves: `~oo` and `NaN`
keep matching `number` and keep not matching `complex`, so the 2026-08-21
ruling and its pins stand. What the names buy: Contract B's derived types
stay sharp (`rational<0..1> | nan` instead of a collapse to
`number`); and provable-disjoint early rejection works by ordinary
subtype tests (`Heaviside(~oo)` → `Error` at boxing) instead of
concrete-value recognition wired into the gate. With both singletons the
top decomposes exactly: `number = complex ⊔ nan ⊔ complex_infinity`.
Migration caution, learned the hard way: retyping the `~oo` and `NaN`
*literals* changes what type-keyed guards see (a previous retyping of
`~oo` silently disabled an `Add` guard), so the flip needs the same
guard-sweep discipline the literal-types rollout used.

Rejected: making `nan` a subtype of `error`. The two channels answer
different questions (§1): `0/0` is a perfectly well-formed question whose
answer is indeterminate, not a violated contract. Merging them would make
every numeric signature reject its own outputs (`Sin: (complex) ->
complex` would no longer accept `Sin(0/0)` as input to a further
`Sin`), and would pull `error` — deliberately outside `expression` — into
the value lattice. `~oo` is likewise *not* an error and not a `nan`: it
is a definite point with defined arithmetic (`1/~oo = 0`, `2·~oo = ~oo`),
unlike `NaN`, which absorbs.

Amendment — the finite-by-default lattice flip
(`docs/TYPE_SYSTEM_ROADMAP.md` §8), ratified 2026-08-27 and shipped.
The bare numeric types `integer`/`rational`/`real`/`complex` are
finite-only, and an `infinity` type (whose members include the
singletons `+oo`, `-oo`, `~oo`) joins the `nan` singleton, so the top
decomposes as `number = complex ⊔ infinity ⊔ nan`; the
`complex_infinity` singleton proposed above is absorbed as the `~oo`
member of `infinity`. This replaces the settled placement premise
above: the directed infinities no longer inhabit `real`/`complex`, and
the pins on `matches('real')` for `±oo` flipped with it.

Amendment — the `Indeterminate` value
(`docs/plans/2026-09-28-indeterminate-value.md`), decided 2026-09-28 and
shipped 2026-09-29. SUPERSEDED by the user decision of 2026-11-02 ("One
static error, one dynamic non-value per domain", at the top): `nan` has
the one member `NaN` again, and `Indeterminate` parses to `NaN`. The
word "singleton" above no longer applies to `nan`:
the type `nan` has two members, `NaN` (the floating-point failure and the
numeric absence marker) and `Indeterminate` (the exact-route answer to a
form with no value, §1). Each literal has its own value type, printed
`NaN` and `Indeterminate`, and both value types widen to `nan`, so
`matches('nan')` is `true` for both and a list `[1, 0/0]` is still typed
`list<integer | nan^2>`. No type-keyed guard changed, because the type
`nan` itself did not change; the decomposition
`number = complex ⊔ infinity ⊔ nan` stands.

## 6. Interpreter vs. compiled code — Settled: compilation is fail-closed

Compilation policy is owned by `docs/COMPILATION-MODEL.md`, which is
normative and already answers this model's question: **a target emits
code only when it can preserve the interpreter's value, effects,
evaluation count, and error contract — it never emits plausible but
different code.** This error model adds nothing to that rule; it only
maps its channels onto it:

- A compiled expression may *erase* a check when static evidence proves
  it unnecessary. Note the direction of proof: any parameter type below
  `number` that excludes `nan` — which is now every bare numeric carrier
  — proves no `NaN` *enters* through that slot; only a discharged
  partiality condition (§4) proves the operation cannot *produce* a
  marker — `Mod(1, 0)` makes `NaN` from `NaN`-free inputs. Proof, not
  hope, and the two proofs are different.
- Where the outcome cannot be proven away and the target can represent
  it, the compiler *guards* — the `NaN` channel is usually free here,
  since IEEE propagation is native to every float target; preserving
  per-slot `propagate` costs nothing.
- Where the target cannot represent an outcome (a boxed `Error` on a
  numeric-only GLSL/interval lane, a `Missing` on a float lane), the
  compiler *declines* with a structured diagnostic — interpreted fallback
  when enabled, a visible decline otherwise. It does not quietly
  reinterpret an `Error` as a throw, a `NaN`, or a plausible ordinary
  value.
- Any native-semantics escape hatch must be an **explicitly named unsafe
  mode**, chosen by the caller — never a silent default. One exception,
  decided 2026-11-01 (`docs/plans/2026-11-01-absent-value-contract.md`,
  option (a)): an operator other than a discharge (`IsMissing`, `Coalesce`,
  `AssertPresent`) or a position-preserving accessor
  (`At`, `First`, `Last`, `Rest`, `Length`, the binding of a `Map`
  parameter) applied to an ABSENT operand gives an unspecified value in
  compiled code: the target's own value (`NaN`, `false`, `undefined`, a
  throw) or a decline, and everything computed from it is unspecified too.
  The interpreter's comparisons (two-valued since the user decision of
  2026-11-02, Kleene before it) and its absorption of `Missing` into
  `NaN` are its own behavior, not a contract that compiled code follows.
  The host discharges a possibly absent value before computing on it. The
  statement of the rule is in `docs/COMPILATION-MODEL.md`, "Caveats of
  compiled code". Where a paragraph of §3 below says what compiled code
  gives for an operator over an absent operand, it describes the interpreter
  and the compiled code as they are, not a promise of the compiled value.
- The compiled targets have only the IEEE `NaN`, so every form with no
  value compiles to the target's `NaN` (`NaN` in JavaScript,
  `uintBitsToFloat(0x7fc00000u)` in GLSL). This agrees with the interpreter,
  which also answers `NaN` (§1), so it is not a divergence. `Indeterminate`
  is an input spelling of `NaN` and reaches no target as a symbol.
- The non-values of compiled code are one per domain: `NaN` for a
  number, the `NaN` point for a point, and the absent value of the target
  (`undefined` in JavaScript) otherwise. A cell of an element-wise
  selection that no clause selects is `false` when the cells are booleans
  and a colour with `NaN` channels when they are colours. Compiled code has no
  representation of `Nothing` as a value. A compilation declines, with the
  diagnostic code `possible-nothing`, when the symbol `Nothing` is read as
  an operand (`[1, Nothing]`, `If(c, Nothing, 7)`), and when a static type
  has an explicit `nothing` arm (`nothing`, `real | nothing`): the type
  of an element of a collection, of a coordinate of a tuple, of the result
  of a callback of `Map`, `Tabulate` or `Scan`, of the operand of
  `IsMissing`, `Coalesce` or `AssertPresent`, or of the value of a
  dictionary entry. `any` and `unknown` have no such arm. Compiled code
  produces `Nothing` only from the symbol `Nothing` read as a value or
  from a statement read as a value, and both decline where they occur. A
  `Nothing` that the host supplies for a value typed `any` is outside its
  type, and the result is unspecified. The test reads only static types:
  `Map(u ↦ If(c, Nothing, 7), xs)` declines at the symbol `Nothing`, and
  no analysis of a callback body shows that it cannot return `Nothing`.
- Compiled code does not test a value against its own static type at run
  time (rule R5 of `docs/COMPILATION-MODEL.md`). A condition of `If` or
  `Which` whose static type admits a value that is not a boolean
  (`boolean | integer`) declines, and a predicate whose result is not a
  boolean declines or is an error of the canonical form: no run-time check
  of a condition or of a predicate result remains.

An earlier revision of this document proposed that compiled code "sheds
the Error channel" and leaves residual failures to target semantics; that
contradicted the fail-closed contract and is withdrawn. Consequence worth
acting on: any compiled behavior that disagrees with the interpreter on
these channels is a bug against `COMPILATION-MODEL.md`, not a documented
divergence — the review reported `compile(Heaviside)(NaN) → 1` (not yet
reproduced here); if confirmed, that is exactly the "plausible but
different" class the rule prohibits, and the compiled-lane conformance
probes belong in the §7 sweep. The exceptions that the user accepted are
named in `docs/COMPILATION-MODEL.md`: the `Infinity` spelling of `~oo` on a
real target, with the sign tests it changes (`Heaviside`, `Sign`, `Floor`,
comparisons, a point divided by zero).

## 7. Conformance snapshot and open questions

**Note of 2026-11-04 on compiled code.** Several entries below describe
compiled mechanisms that are gone. The three-valued (Kleene) lowering of
conditions and the decidability guards of comparisons were removed in step
4, row 2 of `docs/plans/2026-11-02-compiler-contraction-plan.md` (a
comparison is two-valued). The proofs that a callback or an element read
cannot give `Nothing`, and the run-time throw of `_SYS.cond` for a
condition that is not a boolean, were removed in row 7 of the same plan. §6 states
the compiled rule as it is now. The entries are kept as the record of what
was probed and decided at their dates.

First probed 2026-08-24/25 against `src/` and re-probed 2026-08-28/29
after the conformance round (route: `ce.box(json)` then `.evaluate()` /
`.N()`; every row is also executed on all three construction routes by
the suite named at the end of this section). "exact, unreduced" means the
application evaluated to its own exact symbolic form and awaits
numericization (§1) — it is not rule-7 inertness.

| Input | Boxed | `evaluate()` | `.N()` | Verdict vs. §2 |
| --- | --- | --- | --- | --- |
| `Sin("banana")`, `Sin(True)` | `Sin(Error(incompatible-type))` | `Error` | `Error` | conforms (rule 1) |
| `"banana" + 1` | `Error(…) + 1` | `Error` | `Error` | conforms (rules 1, §3) |
| `Sum(["a", "b"])` | inert (element type indeterminate) | `Error(incompatible-type)` | `Error` | conforms (rules 2, 6) |
| `1/0` | `~oo` | `~oo` | `~oo` | conforms (rule 3) |
| `Factorial(-2)` | inert | `~oo` | `~oo` | conforms (rule 3) |
| `Arcsin(2)` | exact, unreduced | exact, unreduced | complex value | conforms (rule 3) |
| `Ln(0)` | exact, unreduced | `-oo` | `-oo` | conforms (rule 3) |
| `Mod(1, 0)` | inert | `NaN` | `NaN` | conforms (rule 4, §1) |
| `At([1,2], 99)` | inert | `NaN` | `NaN` | conforms (rule 5, numeric elements) |
| `First([])` | inert | `Missing` | `Missing` | conforms (rule 5) |
| `First(E)`, `At(E, 5)` with `E: list<integer>` and `E := []` | inert | `NaN` | `NaN` | conforms (rule 5: the element type of the read is the declared one, user decision 2026-10-20; with `E: list<string>`, or `E := []` with no declaration, it is `Missing`) |
| `Sin(NaN)` | inert | `NaN` | `NaN` | conforms (§4 propagate) |
| `Heaviside(NaN)` | inert | `NaN` | `NaN` | conforms (§4 propagate) |
| `IsPrime(3.5)`, `IsPrime(π)`, `IsPrime(i)`, `IsPrime(NaN)` | inert | `False` | `False` | conforms (§4 predicates) |
| `IsPrime(-7)` | inert | `False` | `False` | conforms (convention ruled 2026-08-29) |
| `IsPrime(~oo)`, `IsPrime(±oo)` | valid | `Error(incompatible-type)` | `Error` | conforms (outside the carrier, ruling L9) |
| `If(True, 5, err)` | error preserved in place | `5` | `5` | conforms (demanded operands, §3) |
| `1 + If(True, 5, err)`, `[If(True, 5, err)]` | error preserved in place | `6`, `[5]` | same | conforms (demanded operands under composition, §3) |
| `Factorial(NaN)`, `Root(NaN, 3)`, `GCD(NaN, 2)` | inert | `NaN` | `NaN` | conforms (§4 propagate) |
| `Sum(x, (n, 5, 1))` | inert | `0` | `0` | conforms (rule 3, empty range) |

Conformance record. Each entry was a gap — a place where the engine did
not do what this model asks — until the ruling named in it settled the
answer and the fix landed. An entry with no FIXED date is still open.

- **FIXED 2026-08-28: `Sin(NaN)` evaluates to `NaN`.** `NaN` is a float,
  and by the exactness contract (§2) a numeric function of an inexact
  argument numericizes under plain `evaluate()`; the per-slot `propagate`
  policy says the same, and the aggregates already behaved this way
  (`Max(1, NaN, 3) → NaN`). The cause was a single shared exactness test:
  `BoxedNumber.isExact` admitted every non-finite raw number as exact, so
  a `NaN` operand looked like an exact value with something to preserve —
  while the same value stored as a `MachineNumericValue` or a
  `BigNumericValue` already reported `false`, so one mathematical value
  answered two ways depending on how it happened to be stored. Excluding
  `NaN` there conformed the whole numeric family at once (`Sin`, `Cos`,
  `Tan`, `Exp`, `Ln`, `Sqrt`, `Arctan`, `Sinh`, `Abs`, `Gamma`, `Floor`,
  `Round`, `Erf`, …), not `Sin` alone. The signed infinities are untouched
  and stay exact.
- **FIXED 2026-08-28: `Heaviside(NaN)` answers `NaN` under `evaluate()`
  and `.N()`.** Same propagate class as `Sin(NaN)`, but its handler is a
  sign dispatch, not a numeric kernel: all three of its sign tests are
  `false` for `NaN`, so the shared exactness fix does not reach it and it
  carries its own `NaN` arm. `Sign` had the identical handler shape and
  was fixed with it. This also closes the route divergence the compiled
  lane opened: `compile(Heaviside)(NaN)` had been conformed to `NaN`
  first, leaving the interpreter inert.
- **FIXED 2026-08-28: the `IsPrime` family answers `False` for a decidable
  non-member.** A membership predicate's `False` is a success value, so
  `IsPrime(3.5)`, `IsPrime(π)`, `IsPrime(i)` and `IsPrime(NaN)` are all
  `False` (`docs/SIGNATURE-GUIDELINES.md` §3.3). The predicate answers
  `False` whenever the argument is provably not an integer — from its
  value, or, for a constant with no literal integrality answer (`π`, `e`,
  `φ`), from its type not overlapping `integer`; an argument that could
  still be an integer stays inert. `IsPrime(~oo)` (and the signed pair) is
  the wanted `incompatible-type` Error under ruling L9, minted by the
  HANDLER: the declared carrier stays the wide `(number)`, because a
  declared parameter type is also what an undeclared argument symbol is
  inferred from, and the narrower `complex | nan` spelling declared the
  caller's own `n` as `complex | nan`. `NaN` needs no arm of its own —
  it rides in on `number` and the handler answers `False`, which is what
  Contract B will name `nanBehavior: 'handle'`. A negative integer
  answers `False` too, under
  the convention ruled 2026-08-29 (below). `IsComposite` gained a real
  definition in the same change: it used to canonicalize to
  `Not(IsPrime(n))`, which called `0` and `1` composite and would have
  called `3.5` and `NaN` composite once `IsPrime` started deciding them.
- **FIXED 2026-08-28: `If(True, 5, err)` evaluates to `5`.** The
  demanded-operands rule (§3) now has an implementation: absorption is
  DEFERRED past the handler for an operator that chooses among its
  operands, instead of happening before it. Deferring rather than skipping
  is what keeps the dual obligation — an operand the handler does demand
  comes back as the error, so the error is embedded in the handler's
  result and bubbles from there (`If(False, 5, err)`, `If(err, 5, 7)`,
  `And(True, err)`). The scope is a new definition flag,
  `selectsOperands`, set on `If`, `Which`, `And`, `Or`, `Implies`, `Nand`,
  `Nor` and `Coalesce`; keying it on `lazy` instead was measured and is
  wrong, because most lazy operators demand every operand and several
  answer something else entirely when a demanded operand is unusable
  (`Numerator(err)` answered `Nothing`, `D(err, x)` threw out of the
  handler). `If` and `Which` gained an explicit propagation of their
  condition's error, which is the obligation the flag imposes.
- **FIXED 2026-08-29: the demanded-operands rule holds under
  composition.** `If(True, 5, err)` answered `5` on its own but made
  every expression it was nested in fail — `1 + If(True, 5, err)`,
  `Not(And(False, err))`, `Block(If(True, 5, err))` were all the error,
  and `[If(True, 5, err)]` froze the unevaluated `If` into the list.
  The cause was that an enclosing node's absorption walked the whole
  operand tree, straight through the selecting head. The error walks now
  treat a selecting subtree as opaque at any depth, and a node whose
  errors all sit behind one EVALUATES instead of freezing; what the
  subtree returns is what bubbles. A selection that is undecided
  (`If(x == 4, 5, err)` with a free `x`) stays inert with its diagnostic
  in place. The absorption a selecting operator owes is now attached to
  its RESULT rather than to its operands, which also restored the
  breadcrumb frame those operators had been dropping: `If(err, 1, 2)`
  records `{If, 1}` the way `Sin(err)` records `{Sin, 1}`.
- **FIXED 2026-08-29: the multi-argument numeric heads propagate `NaN`.**
  `Root(NaN, 3)`, `Mod(NaN, 2)`, `Binomial(NaN, 2)` and `Power(2, NaN)`
  stayed inert even under `.N()`. Their kernels are reached through
  `apply2`, whose real branch skipped a NaN operand outright and left the
  application with no result — reading a propagated NaN as the kernels'
  "outside my implemented domain" signal, which it is not. `apply2` now
  answers `NaN` for a NaN argument, as `applyN` already did, and `apply`
  carries the same guard. `Factorial`, `Factorial2`, `GCD` and `LCM`
  compute without those dispatchers, so each gained its own arm. The
  INFINITE arguments of the factorial family remain inert (`ROADMAP.md`,
  the 2026-08-29 conformance round).
- **FIXED 2026-08-28: `markerType()` answers `nan`.** The §5 singleton is
  live, so the type-level absence marker of a numeric slot names exactly
  `NaN` instead of the whole `number` tier, and `withMarker(T)` is a
  genuinely additive `T | nan` — the `NaN ∈ number` absorption reasoning
  was repealed by the lattice flip. The stored types of the
  out-of-band-capable accessors sharpened accordingly:
  `At([1,2,3], 99)`, `First([1,2,3])` and `Last([1,2,3])` type
  `integer | nan` where they typed a bare `number`. The arms are joined
  with `reduceType`, not `widen`: widening climbs the numeric ladder and
  would answer `number` for `integer ⊔ nan`, losing the element tier
  again. Values did not move — an out-of-band numeric access is still
  `NaN`, and `Missing` is still the non-numeric marker.
- **FIXED 2026-09-03: an operand that becomes an error only by EVALUATING
  it bubbles like one that was an error at boxing time.** `Sin(Length(5))`
  evaluated to the invalid tree `sin(Error(…))`, `1 + Length(5)` to
  `1 + Error(…)`, and `Sin(g(-1))` for a user function that fails likewise —
  inert answers to decided failures, against §3 (`Sin(err) → err`, which
  draws no line between the two). Cause: the pre-handler scan over the
  evaluated operands (step 4-err of `_computeValueUnabsorbed`) and the late
  absorption on the result were both gated on the node being INVALID at
  boxing time, so an error minted during the evaluation itself never
  propagated. Both now also run for a node that was valid, under the same
  exclusions (an observer sees the error, a collection keeps its failed
  cell, a selecting operator decides for itself —
  `_absorbsEvaluatedOperandError`); the async lane, which had neither step,
  mirrors both, and so do a spread argument that evaluates to an error and a
  broadcast lift that does. Breadcrumbs gain the operator hop (`Sin` argument
  1). A consequence for user functions: the inert refusal form a literal
  answers when an annotated parameter rejects its argument
  (`Apply((n) => n + 1, Error(…))`, the document form of decision 6 in the
  lambda design) now collapses to the error at the call, with the hop named
  after the function the user wrote (`bump` argument 1) — so an element-wise
  failure's cell is the error itself, still carrying its `ErrorBroadcast`
  context. Pinned by `test/compute-engine/evaluation/evaluation-time-error-bubbling.test.ts`
  and the updated `broadcast-error-context.test.ts`.
  Since 2026-10-03 the anonymous application collapses the same way:
  `Apply((u: real) ↦ 7, "abc")` is the error `Error(incompatible-type, …)`,
  with the hop `Apply` argument 2, and not the inert
  `Apply((u) => 7, Error(…))`. The inert form is now only an internal step:
  the literal's own application (`makeLambda` in `function-utils.ts`) still
  returns it, and each route that calls a literal replaces it with the
  error (`_refusedArgumentError` for a named call,
  `refusedLiteralArgumentError` for `Apply`, for the cells of a mapped
  list, for the cells of a `Map` and for the callbacks of `FlatMap`, `Scan`,
  `ChunkBy`, `GroupBy` and `Iterate`). The frame of a `Map` cell is `Map` and
  the position of the source of the refused element: the second cell of
  `Map((n: integer) ↦ n + 1, [1, 2.5, 3])` is the error with the frame
  `{Map, 2}`. The other collection operators also name the operand that
  supplied the argument: the source for an element (`{FlatMap, 1}`), the
  initial value of `Iterate` (`{Iterate, 2}`) and of `Scan` (`{Scan, 3}`),
  and the function for a later accumulator of `Iterate` (`{Iterate, 1}`).
  The error takes the place of the inner result of `FlatMap` and of the
  element of `Scan` and `Iterate`; in `ChunkBy` it is an element between two
  runs (`[[1], Error(…), [3]]`), and it is the value of `GroupBy`, whose
  dictionary has no position for it. An argument whose type certainly does
  not match (a string or a boolean at a `real` parameter) is refused when
  the call is boxed, on all three routes, so the call is invalid and typed
  `error` before it is evaluated. Pinned by
  `test/compute-engine/binding/typed-function-literals.test.ts`.
  On the two named routes, an assignment can later replace the function
  (`h := (u: real) ↦ 7`, or `f` declared `function` and then assigned), so
  that refusal states only what the name held when the call was boxed. The
  call keeps the operands it was written with, and its evaluation and its
  type box it again against the function that the name holds now
  (`BoxedFunction._recheckedCall()`): with `f` declared `function` and
  assigned `(u: real) ↦ 7`, `f("abc")` boxed then is typed `error`; after
  `f` is assigned `(u: string) ↦ 1`, the same call is typed `integer` and
  evaluates to `1`, as a call boxed after the assignment does. The same
  applies when the call is an operand at any depth: an expression that
  contains a refused call is boxed again from the checked calls when it is
  evaluated or typed (`BoxedFunction._recheckedTree()`), so `f("abc") + 1`
  evaluates to `2` and `[f("abc"), 1]` to `[1, 1]` after the assignment.
  When the callee is still the same, the expression still runs its handler
  instead of bubbling the error first, because one of its own statements can
  replace the callee: `Block(Assign(h, u ↦ 7), h("abc") + 1)` evaluates to
  `8` after `h := (u: real) ↦ 7`. If the call is still refused after the
  handler, the error bubbles as before, with the same breadcrumb, and a
  collection keeps the refused call in its cell. Because the handler runs,
  its effects are those of an error that appears at evaluation:
  `Assign(x, h("abc") + 1)` assigns the error to `x`, as
  `Assign(x, Length(5) + 1)` does. The boxed expression
  itself does not change, so its `isValid` stays `false` even when it
  evaluates to a value: `isValid` reports the tree as it was boxed. A
  declared signature (`ce.declare('k', '(real) -> real')`) is a contract
  that an assignment cannot change, and its refusal is not checked again.
  The opposite direction is covered too: a call that the function
  ACCEPTED when it was boxed records the definition of its name and a
  change counter of that definition (`BoxedFunction._calleeStamp`; the
  counter is `_writeVersion` on the value or operator definition). When
  the type of the call is read, or the call is evaluated or simplified,
  after the name got another definition or the definition changed, the call
  is boxed again against the definition as it is now, and the type and the value
  are those of the new call (`BoxedFunction._reboxedForCallee()`). With
  `h := (u) ↦ 1`, the call `h("abc")` is typed `integer`; after
  `h := (u: real) ↦ 7` the same call is typed `error` and evaluates to the
  `incompatible-type` error, as a call boxed after the assignment. Its
  `isValid` stays `true`, for the reason given above. When the definition
  did not change, the cost is one comparison of the definition and one of
  the counter. This applies to a call of a user function (an operator
  definition from an assigned function literal or an Epsil `function`) and
  to a call through a variable declared `function` or with no declaration;
  a variable declared with a signature is not checked again, because the
  signature is a contract. The new call is used only when it is bound to
  the same binding as the old one. A named call through a variable with no
  declared type also keeps the names it was written with, so that its names
  are matched against the function the variable holds when the call is
  evaluated: with `alias = bob_S` (`(x, factor)`), the call
  `alias(x: 3, factor: 5)` evaluates to `bob_S(3, 5)`, and after
  `alias = other` (`(factor, x)`) to `other(5, 3)`. Pinned by
  `test/compute-engine/binding/call-follows-function-reassignment.test.ts`.
- **RULED and IMPLEMENTED 2026-09-03: `RuntimeError(code)` constructs an
  error value at run time.** A written `Error(…)` stays what §1 says it is —
  a static diagnostic node that invalidates its tree, so a function whose
  body spells `Error("neg")` never gets a function type and its declaration
  is inert (the trap Epsil's `if let` docs first hit). The ruling adds the
  runtime counterpart instead of exempting held bodies from the validity
  rule: `RuntimeError("neg")` is a valid application, typed `never` because
  a signature describes the successes (§4) and it has none, whose evaluation
  produces `Error("neg")`. An operand of type `never` of a selecting
  operator (`selectsOperands`: `If`, `Which`, `And`, `Or`, `Implies`, …)
  does not make the selection `never`, because another operand can still
  give the value: `If(c, RuntimeError("e"), 2)` has the type `integer`, and
  `And(RuntimeError("e"), False)` is `False` (CE-3154).
  So `(x) => If(x > 0, x, RuntimeError("neg"))` types
  `(unknown) -> unknown`, as with any other second arm, is declarable, and
  answers `Error("neg")`
  for a non-positive argument. Only the code is taken — the `where` operand
  of `Error` names the offending sub-expression of a static diagnostic,
  which a runtime failure does not have (user ruling). Default JavaScript
  can throw for a literal code in a final `If` arm when the host receives
  the result directly. A standalone `RuntimeError` still declines, as
  does a caller that could inspect the error. Pinned by
  `test/compute-engine/evaluation/runtime-error.test.ts` and
  `test/epsil/runtime-error.test.ts`.
- **FIXED 2026-09-03: a user function answers with the error value its
  body evaluates to.** Application of a function literal (`makeLambda`,
  `src/compute-engine/function-utils.ts`) DECLINED when the body's result
  was invalid — a gate from 2024 that predates this model — so the call
  stayed inert: `len := x ↦ Length(x); len(5)` answered `len(5)` where
  `Length(5)` is the `incompatible-type` error, an Epsil
  `function head(xs: list) { match xs { [h, ...] => h } }` applied to `[]`
  answered `head([])` instead of the `match-no-case` error, and no Epsil
  function could ever return an error value. §3's rule — "Error values
  propagate through ordinary function application", as
  `docs/LANGUAGE-MODEL.md` states it — now holds for user functions: an `Error` result — or one embedding an error reachable without
  crossing a selecting operator or a collection literal — is the
  application's value; a frozen container or an undecided selection is
  returned as it is, with its diagnostic in place (`bodyResultValue`).
  Pinned by `test/compute-engine/evaluation/user-function-error-result.test.ts`. Still
  OPEN, and a ruling: a WRITTEN `Error(…)` in a function body makes the
  literal itself invalid (type `error`), so the declaration never takes
  effect — see `ROADMAP.md`, "a written `Error(…)` literal in a function
  body".
- **FIXED 2026-09-02 (ruled the same day): native handler faults carry
  the `internal-error` code with the stack.** A `TypeError`, `RangeError`
  or `ReferenceError` thrown inside a built-in, non-lazy handler used to
  be converted to `Error(evaluation-error, message)` — the same code a
  legitimate domain failure reports, so an engine bug was
  indistinguishable from bad input and the stack was lost. It now converts
  to `Error(ErrorCode("internal-error", message, stack))` with the first
  frames of the stack; the conversion itself (no host exception) is
  unchanged (`handlerThrowToErrorValue`, `boxed-function.ts`).
- **FIXED 2026-08-28: `compile(Heaviside)(NaN)` answers `NaN`** under
  ratified Contract B's derived `propagate` default (it answered `1` — a
  fail-closed violation, confirmed 2026-08-26: both comparisons in the
  kernel are false for NaN, so the final arm caught it). All three
  lowerings were swept: the JavaScript kernel gained a leading
  `Number.isNaN` arm; the interval kernel propagates a NaN interval
  (it answered `singular at 0`); the GPU preambles propagate through an
  arithmetic carrier (`0.5 + 0.0 * x` on the fall-through arm — `isnan`
  is unreliable under fast-math, so shader NaN answers stay best-effort
  by design). Conformed pin in `test/compute-engine/evaluation/error-model.test.ts`.
- **RULED 2026-08-28 (pole encoding): a float-only compile target answers
  the IEEE `Infinity` where the interpreter answers `~oo`** — the float
  projection keeps the magnitude and drops the direction `~oo` never had,
  and it is what the bare division instruction already answers at a
  runtime pole. The constant fold, the embedded `~oo` literal, the
  `Factorial` negative-integer pole and the GPU `Gamma` pole guard were
  aligned (they answered `NaN`, so the same pole spelled differently by
  fold and by runtime). `NaN` stays reserved for the indeterminate
  (`0/0`, `0·∞`, which the interpreter's exact route answered with
  `Indeterminate` from 2026-09-29 to 2026-11-02, and with `NaN` since)
  and for `propagate`. Documented as the float-target
  carve-out in `docs/COMPILATION-MODEL.md`; conformed pins in the suite.
- **RULED 2026-08-30 (pole-encoding extension, shipped): the projection
  also applies at the argument boundary** — a `~oo` value passed into
  compiled code becomes `+Infinity` at entry instead of throwing (a
  genuine complex value still rejects on a real lane). The second half
  of the proposal — re-admitting `infinity`/`nan` parameter clause
  guards under the now-faithful encoding — was REFUTED by measurement:
  float arithmetic degrades one non-finite class into another before a
  guard runs (compiled `1/w - 1/w` at `w = 0` is `NaN`; the
  interpreter's operand stays `~oo`), so every non-finite primitive
  clause type AND every non-finite value-literal clause still declines
  the whole function. Two accepted divergences, recorded in
  `ROADMAP.md`: compiled `Heaviside(~oo)` → `1` and compiled
  `~oo > 0` → `true`, both symbolic in the interpreter at the time (since
  2026-10-21 the interpreter answers `~oo > 0` → `False`: see "An undefined
  operand makes a comparison false" at the top of this document). Details
  in `docs/COMPILATION-MODEL.md`.

Open questions (each phrased so it can be answered without this
document's history):

- **RULED 2026-08-27: Contract B as amended (§4) is ratified** — the
  headline ruling, adopted as ruling R-A of the numeric-lattice
  ratification package
  (`docs/plans/2026-08-26-numeric-lattice-ratification-brief.md`). The
  adopted package: carrier signatures with precise domains and success
  types; `error` as implicit effect; the `nan` and `complex_infinity`
  singletons (§5); per-parameter `nanBehavior` with derived defaults and
  the composition rule; the `definedWhen`/`requires` split with
  `may-marker` as the omitted default; evidence-based admission;
  demanded-operands error propagation (§3); fail-closed compilation
  (§6). Implementation has not started; the callable-metadata
  representation (next item) remains an open implementation design item,
  and the ROADMAP defects gated on the NaN policy (compiled
  `Heaviside(NaN)`, the compiled-lane pole encodings) are now unblocked.
- **RULED 2026-09-02: callables carry NO policy metadata — the
  conservative floor is the representation.** A user function (a lambda,
  a declared-then-assigned function, a multi-clause definition) is
  `may-marker` with unknown NaN behavior at every consumer, and the
  precision a caller wants comes only from a DECLARED signature with
  precise carriers (`(real) -> real`), which the derivation already reads.
  Weighed and not taken: inferring `nanBehavior`/`partiality` from a
  literal's body (a new inference pass with its own soundness questions —
  a body that branches on `IsNaN(x)` must infer `handle`), and policies
  as effects in the function type (`(real) -> real ! nan-propagate`; the
  type grammar, parser, printer and subtyping would all grow). Measured
  before ruling: at the VALUE level a user function already behaves like
  a library one (`g := x ↦ √x`; `g(NaN)` is NaN; `Map(g, [1, NaN])` is
  `[1, NaN]`), and only the sharper static claim (`nan` instead of
  `number`) is lost, which no higher-order consumer needs today. Revisit
  only when one does.
- **RULED 2026-09-01: the omitted `may-marker` default is a runtime
  contract only — it does not add `| nan` or `| missing` to the result
  type** (§4, with the derived-type block amended).
  Weighed after re-measuring the doc-faithful alternative once Phase F
  was complete: binding `S | marker(S)` for every head with no declared
  partiality failed 412 tests across 86 suites (and 7 snapshots) —
  `integer → integer | nan`, `string → missing | string`, shape claims
  such as `vector<integer^3>` collapsing to `list<integer | nan^3>` —
  and the alternative of declaring `partiality: 'total'` on every total
  builtin was judged a library-wide migration for no sharpness gain
  over silence. Adopted: a type describes the successes; the marker
  arm appears only from a declared partiality or from proven NaN
  evidence; `total` remains the stronger auditable claim; on the input
  side the marker is governed by `missingBehavior`/`nanBehavior`, never
  spelled in the parameter type. Recorded expectation: this may surface
  as a user surprise ("`Length` said `integer` and returned `Missing`")
  — for `NaN` it is the IEEE expectation, for `Missing` it is the same
  bargain as `error`; revisit if feedback shows otherwise.
- **RULED 2026-08-27: `~oo` is a singleton member of the `infinity`
  type.** The options weighed were: (a) inside `complex` — rejected: it
  breaks `complex`'s structural promise (every complex value has
  real/imaginary parts; `~oo` has no direction); (b) bare `number` with
  gates recognizing the concrete value — the former status quo,
  workable, imprecise; (c) a `complex_infinity` singleton that names the
  region without moving it; (d) the `~oo` member of `infinity`, which
  the lattice flip made available and which subsumes (c). (d) was
  adopted with the flip.
- **RULED 2026-08-27, shipped 2026-08-28: the finite-by-default lattice
  flip** (`docs/TYPE_SYSTEM_ROADMAP.md` §8). Bare numeric types are
  finite-only; `±oo` moved out of `real`/`complex` into the `infinity`
  type, which sits beside the `nan` singleton under `number`; the
  extended real line is spelled `real | +oo | -oo` (the
  `EXTENDED_REAL_TYPE` constant — `real | infinity` would also admit the
  unsigned `~oo`). The five `finite_*`
  twins have retired: `finite_integer`, `finite_rational`,
  `finite_real`, `finite_complex` and `finite_number` remain
  parse-accepted deprecated aliases for one release cycle — normalizing
  to `integer`, `rational`, `real`, `complex` and `complex`
  respectively — and are never emitted. `non_finite_number` initially
  survived the flip, repositioned below `infinity` — and then RETIRED on
  2026-08-31 (the name was misleading: `~oo` and `∞ + i` are non-finite
  numbers, yet neither was a member). The signed pair is spelled
  `+oo | -oo`; the old name is a one-cycle parse alias for that union,
  never emitted. The flip amends §5's
  placement (the singletons stay; the directed infinities moved) and
  strengthens Contract B's carrier discipline (§4) by giving the
  precise carriers the short names.
- **RULED 2026-08-29: `IsPrime(-7)` is `False` — a prime is a positive
  integer greater than 1.** This is the general rule about per-operator
  conventions, settled on its type case. Where references diverge, the
  authority is this engine's own documented definition, not external
  agreement: Mathematica's `PrimeQ` accepts the negatives of primes
  (primality up to units), SymPy's `isprime` does not (naturals above 1).
  That is a definitional difference, not a mathematical indeterminacy, so
  "references disagree → return the marker" is NOT the rule — CE picks one
  definition, writes it in the operator's definition with the precedent
  cited, and the conformance suite pins it. External practice is evidence
  for the choice, never the decider. SymPy's convention was adopted: it
  keeps the uniform set-membership reading the predicate gives every other
  decidable non-member (`3.5`, `π`, `i`, `NaN` are all `False`), so no
  argument in the carrier is answered by inertness except one that could
  genuinely still be prime. `IsComposite` inherits it through its
  positivity test, so no negative integer is composite either. Recorded in
  `isPrime` (`src/compute-engine/boxed-expression/predicates.ts`) and
  pinned on all three routes in the conformance suite.
- **Restrictions on collections.** Preserve the position of absence
  (CE-5147). A scalar condition on a list selects the whole list.
  When `c` is false, `[1, 2]{c}` is `Missing`, while `[1{c}, 2{c}]` has
  two `NaN` cells. While `c` is undecided, a pure transformation of
  the first list must preserve the possibility of an absent list, and
  a transformation of the second must preserve its length when the
  operation preserves length. For instance, `Reverse([1{c}, 2{c}])`
  gives `[2{c}, 1{c}]`. A scalar restriction in a broadcast expression
  applies to each cell, so `[1, 2] + 2{c}` gives `[3{c}, 4{c}]`.
- **A missing operand and a missing element.** `Append(Missing, 1)`
  is `Missing`. `Append([1], Missing)` is `[1, Missing]`. The same
  distinction governs `Insert` and `ReplaceAt`. Only the collection
  position propagates absence (`missingStrip: [0]`). A set operation on
  an absent set gives `Missing`. `Union({1, Missing}, {2})` retains
  the element.

- **Container vs. cell validity (§3) — DEFERRED by ruling 2026-09-02; the
  iteration part DECIDED 2026-10-19.** Should a collection whose cells
  include errors eventually be a *valid* container of partially-invalid
  cells, with a type that says so (`list<number | error>`)? Today one error
  cell still makes the whole tree invalid: `[1, Sin("a"), 3]` has
  `isValid === false`, and `.errors` lists the error. Its type is
  `vector<integer^3>`, the type of `[1, 2, 3]`: a type describes the
  successes (§4), so an element typed `error` is left out of the element
  type of a list or set literal when another element of the same level
  succeeded (user decision 2026-10-22). A level whose elements all failed
  keeps the type `list<unknown>` (`[Sin("a")]`), because a cell type
  `never` would be read as a type with no value. (The next statement is current behavior. The decision of 2026-12-28, §3,
  replaces it: a failed part passes a declared type.) A symbol with a declared
  type still refuses such a list unless the declared element type admits
  `error` (`any`, `unknown`, an explicit `error` arm): the declared-type
  check reads the elements of the value, not only its type
  (`failedElementRefusedBy`, `boxed-expression/type-compatibility-error.ts`).
  A parameter binding does not refuse it: a call of a function whose
  parameter is declared `list<number>` with the argument `[1, Sin("a")]`
  runs. It was
  `list<unknown>` from 2026-10-19 to 2026-10-22, and `error` before
  2026-10-19, when `ListJoin` wrapped such a list as one element. A NaN or
  `~oo` cell is an
  ordinary value (`[1, 1/0, 3]` is the valid `[1, ~oo, 3]`). The behavior
  this entry asked for is in place since 2026-10-19 without the validity
  change: the list is a collection that can be iterated (`isCollection` is
  `true`), so `Length` answers the length (`3`: the count is known, and
  reading it demands no cell), `Sum` demands every cell and answers the
  error, and a `Map`, a loop or a comprehension gives the failed cell to the
  body (§3). Before, `isCollection` was `false` for the invalid tree, so
  `Length` stayed inert, a loop ran no turn and `Map` returned the list
  unchanged. What stays open is the validity of the container itself (a
  `true` `isValid`, an `error` cell type in the lattice); no consumer has
  asked for it, so no change is scheduled.
- **FIXED 2026-09-02 (ruled the same day): an infinite leg dominates a NaN
  leg in every Euclidean norm, and `~oo` counts as infinite.**
  `Norm((+oo, NaN))` and `Abs` of that point answered NaN while
  `Hypot(+oo, NaN)` answered `+oo` under the IEEE rule ruled 2026-08-31;
  `Hypot(~oo, 3)` was an `incompatible-type` Error while `Norm((~oo, 3))`
  was `+oo`. One rule now: an infinite leg — signed or `~oo`, whose
  modulus is `+oo` by definition — makes the norm `+oo`; otherwise a NaN
  leg makes it NaN. `Hypot`'s carrier admits `~oo`. `Distance` follows
  the same rule by a follow-up ruling the same day: `Distance(p, q)` is
  `Norm(p − q)`, so `Distance((+oo, 0), (0, 0))` is `+oo` and
  `Distance((NaN, 0), (0, 0))` is NaN, in band, where a `!isFinite` guard
  used to answer an out-of-band `Error("expected-value")`.
- **FIXED 2026-09-02 (ruled the same day): a compiled `If`/`Which` takes
  no branch on an undecided condition.** SUPERSEDED IN PART 2026-10-20 by
  the user decision at the top of this document ("An undefined operand
  makes a comparison false, in a branch too"): a NaN operand of `<`, `≤`,
  `>`, `≥` or `=` now decides the comparison `False` on every route, and
  the branch takes its next arm; what follows is the history, and it still
  holds for `≠` and for an absent (`Missing`) operand. (For an unsupplied
  variable it no longer holds in compiled code: the result is undefined, see
  the item "An unsupplied variable" at the top of this document.) The compiled JavaScript picked a
  branch by JavaScript truthiness — `If(x > 0, 1, -1)` at `x = NaN`
  returned `-1`, an unset boolean parameter returned the else arm — while
  the interpreter holds such an application inert. A compiled condition
  that is not exactly `true`/`false` now yields `NaN`, the numeric
  codomain marker, which is what the compiled element-wise `Which` already
  answers for a no-match cell. Weighed and not taken: throwing (a NaN
  sample in a drawing loop would abort the plot) and documenting the
  truthiness (a silently selected branch). An unsupplied variable reads
  as `undefined` whatever its declared type, so every numeric condition
  operand is guarded, `real`-typed ones included. Two follow-up rulings
  the same day: a STATEMENT-form `If` in a loop or block body executes no
  branch on an undecided condition and the body continues (the
  interpreter's inertness; "throw" and "keep truthiness" were weighed and
  not taken); and the `And`/`Or`/`Not` connectives, which short-circuited
  by JavaScript logic when every reached operand was undecided, now get a
  three-valued (Kleene) lowering — FIXED 2026-09-02, the same day: the
  condition compiles to a short-circuiting three-valued value (a
  decided-false guard never evaluates what follows it; an undecided one
  still does) and is selected through the value-shaped test, on the
  JavaScript target; `If(x > 0 ∧ y > 0, 1, -1)` at `x = 1,
  y = NaN` is `NaN`, at `x = -1, y = NaN` it is `-1`. A third follow-up
  ruling the same day settles the other compile targets:
  the GPU target (GLSL) keeps JavaScript-style selection for now,
  because NaN propagation is not guaranteed on every driver, and stay on
  the ROADMAP item that records that reason. CORRECTION (measured
  2026-09-02): "the interpreter holds such an application inert" is true
  of an UNKNOWN operand (a free symbol), where the interpreter is Kleene;
  for a NaN VALUE the interpreter's ordered comparison answers `False`
  (IEEE) and `If(NaN > 0, 1, -1)` evaluates to `-1`, so the two lanes
  disagreed at a literal NaN. RULED 2026-09-03 (Arno): the INTERPRETER
  changes — a NaN operand of a branch condition is undecided, so the
  `If`/`Which` selects no arm (the comparison itself keeps its IEEE
  `False` everywhere else); the compiled lane's answer stands. Three
  companion rulings the same day: the three-valued lowering extends to
  IMPURE conditions (every leaf bound once — the triple-evaluation reason
  for the exemption no longer holds under the lazy shape; FIXED
  2026-09-04: `conditionDecidability` admits an impure operand whenever
  the target can bind it, and `If(Random() > 0.5 ∧ x > 0, a, b)` draws
  once per call and answers `NaN` at `x = NaN` — pinned in
  `test/compute-engine/compilation/control-flow/compile-impure-condition.test.ts`); a repeated
  vars-object member read inside a guard stays free (a getter with
  effects is outside the compiled contract); a desugared `while` exit
  test keeps the no-arm rule (an undecided loop condition runs to the
  iteration cap). FIXED 2026-09-03: the `If`/`Which` evaluate handlers
  read their condition through `evaluateCondition`
  (`library/control-structures.ts`), which reads the NaN evidence on the
  OPERANDS of a relational head (`Less`, `LessEqual`, `Greater`,
  `GreaterEqual`, `Equal`, `NotEqual`) before the relation's own value
  has lost it, and combines `And`/`Or`/`Not` (and `Nand`/`Nor`/`Implies`
  through their `And`/`Or` spelling) three-valued as the compiled lowering
  does, keeping the short circuit: an operand a decided one guards is
  never evaluated, an error operand propagates, a still-symbolic sibling
  holds the connective inert with its original sub-conditions, and a
  collection-shaped operand takes the element-wise path unflagged. A condition decided by a NaN operand selects no arm and
  the application answers `Missing` — the no-selection value an else-less
  `If` and an unselected `Which` already answer — where the compiled lane
  answers `NaN`, its spelling of the same marker. A reached `Which` guard
  with a NaN operand ends the selection (no fall-through). A
  statement-form `If` in a block runs neither branch and the block
  continues. An element-wise condition is unchanged: a NaN CELL takes the
  else cell on both lanes (measured). Pinned in
  `test/compute-engine/compilation/control-flow/condition-nan-undecided.test.ts`. REVERSED
  2026-10-20 by the user (Tycho rows 411 and 413, Desmos and IEEE parity)
  for `Less`, `LessEqual`, `Greater`, `GreaterEqual` and `Equal`: a NaN or
  `Indeterminate` operand decides them `False` in a branch as everywhere
  else, on the interpreter and the compiled lanes, so `If(NaN > 0, 1, -1)`
  is `-1` again and the two lanes now agree on the IEEE answer instead of
  on no arm. REVERSED for `NotEqual` too on 2026-10-23 by the user: a NaN
  operand decides it `True`, so `If(NaN ≠ 0, 1, -1)` is `1`. The compiled
  operand test keeps no NaN conjunct. (The test of each variable for an
  unsupplied value was removed later: an unsupplied variable gives an
  undefined result, see the item "An unsupplied variable" at the top of this document.) A link of a chain with an absent operand kept the NaN
  conjunct until the user decision of 2026-10-23 that `Less(0, NaN,
  Missing)` is `False`. Consequences for the companion rulings above:
  `If(Random() > 0.5 ∧ x > 0, a, b)` at `x = NaN` answers `b`; a desugared
  `while` whose exit test compares a NaN with `<`, `≤`, `>`, `≥` or `=`
  exits instead of running to the iteration cap, and one whose exit test is
  a `≠` with a NaN operand keeps running. The table and the
  exceptions are in the decision at the top of this document.
- **FIXED 2026-09-02 (ruled the same day): a provably non-boolean
  condition is refused at boxing.** The 2026-08-31 inertness ruling
  removed the host throw that carried the only diagnostic for
  `Which(10, …)`. A condition whose static type is disjoint from `boolean`
  — a number, a string, a symbol declared with such a type — now becomes
  an `incompatible-type` error OPERAND at boxing, as a wrong-typed argument
  to `Sin` does, and the evaluate handlers propagate it as the demanded
  condition's error. A symbol of unknown type (a misspelled `Tru` is a
  free variable), a relation with free variables, a `missing`-admitting
  type, and a collection whose cells could be condition values (a list of
  booleans selects element-wise; a bare or `unknown`-element collection
  may) stay inert. A value that can never select — a tuple, which
  binds whole; a set, a dictionary or a record; a string; an indexed
  collection with provably non-boolean cells such as `list<number>` or
  `range` — is refused like a scalar; an empty collection (`list<never>`)
  is not, since it has no cell to contradict and broadcasts to an empty
  result (`conditionOperand`, `control-structures.ts`; pinned in
  `test/compute-engine/internals/condition-diagnostic.test.ts`). The check exposed
  one parser defect, fixed with it: a `\begin{cases}` row with a trailing
  `&` and an empty condition cell parsed to a `Nothing` condition — a dead
  row — and now parses to the `True` default clause.
- **The executable conformance suite EXISTS** (built 2026-08-26;
  146 tests as of 2026-08-29): `test/compute-engine/evaluation/error-model.test.ts`
  — every row of the table above across the three construction routes
  (`ce.box`, `ce.parse`, `ce.function` with pre-boxed arguments), the §3
  propagation rules, the §5 `~oo` arithmetic, and the compiled-lane rows.
  The block that pinned the documented gaps as CURRENT behavior is gone:
  the rulings settled every gap it held, so those rows are ordinary
  conformance pins now, grouped under the rule that decides each. A new
  gap goes back into a labeled block naming the eventual behavior, and the
  pin is what measures the change. One negative finding worth keeping: the
  three routes AGREED on every probe in the canonical kit — no route
  divergence exists there today. For an absent collection use §3, rule E.

## Failure during collection evaluation

A bounded effectful value that exceeds the automatic storage budget gives
`collection-size-limit`. If a walk starts but cannot deliver all the
elements, propagate its failure or give `incomplete-collection`. Effects
that already ran remain observable. No consumer retries the original
view. An unresolved source stays unresolved before such a walk starts.
See [Evaluation of collection values](COLLECTIONS-MODEL.md#evaluation-of-collection-values).

## Related documents

- `docs/COMPILATION-MODEL.md` — the normative fail-closed compilation
  contract this model defers to in §6.
- `docs/LANGUAGE-MODEL.md` — normative one-paragraph statements this model
  expands: error propagation, recovery boundaries, host-throw policy,
  lazy semantics.
- `docs/COLLECTIONS-MODEL.md` and `docs/BROADCAST-MODEL.md` — elementwise
  and broadcast behavior of the absence markers.
- `ARCHITECTURE.md` — the non-finite typing convention (ruled
  2026-08-21) that places `NaN` and `~oo` under `number` only.
- `src/common/type/types.ts` — the numeric tower.
- `src/compute-engine/boxed-expression/boxed-function.ts`
  (`_invalidValue()`, the handler crash-conversion wrapper) and
  `src/compute-engine/boxed-expression/error-value.ts` — the
  error-absorption implementation, its exceptions, and the validity walk.
- `src/compute-engine/library/collections.ts` (`absenceMarker()`,
  `markerType()`, `withMarker()`) — the type-directed absence marker,
  including the bounded runtime probe.
- `test/compute-engine/types/numerics/non-finite-typing.test.ts` — the pins for the
  `NaN`/`~oo` placement.
