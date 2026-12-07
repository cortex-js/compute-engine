# Run-time sum values in compiled JavaScript

**Status**: PROPOSED, waits for the board (CE-2563) · **Date**: 2026-12-07 ·
Follows the decision on CE-2544 (a union parameter settled at each call, done) · Extends
Part B of `2026-08-12-sum-type-sugar-and-compilation.md`

## 1. The problem

Compiled code gives every value one shape, settled at compile time
(`docs/COMPILATION-MODEL.md`, R1 to R6). A value whose type is known only when
the code runs declines. Measured on JavaScript at
`391b45d4adc903a1937009d2f1d008eac9da10c9` plus the change of CE-2544, with
`x: real`:

| Program | Today |
| --- | --- |
| `function g(x: real) { if x > 0 { 1 } else { true } }`, `g(x)` | declines: "arms of two types" |
| the same with the result declared `-> integer \| boolean` | declines: "arms of two types" |
| `if x > 0 { x } else { "neg" }` | declines: "arms of two types" |
| `if x > 0 { x } else { nothing }` | declines: "Nothing as a value" (`possible-nothing`) |
| `let v: real \| string = …` | declines: "a local of type `real \| string`" |
| `type js = jnum(number) \| jbool(boolean)`, `jnum(x)` | declines: "`jnum` is not the library operator here" |

The interpreter gives a value for each. The decline costs the whole function:
it runs in the interpreter.

Two reasons for the decline were given when R3 was written: a test of a type
at run time costs most of a scalar operation, and each operator would need one
handler per shape. Both hold for an operator that chooses its code from a
run-time type (`v + 1` with `v: real | list<real>`). Neither holds for a
program that writes the test itself (`if v is boolean { … }`): the test is the
operation that the program asked for, and one handler lowers it.

## 2. The rule

The sentence "compiled code emits no run-time test of a type" becomes:

> Compiled code tests a type only where the program writes the test (`is`, a
> `match` on a type or on a variant), and only between representations that
> the target tells apart in constant time. No operator chooses its code from a
> run-time type.

What does not change:

- An operator applied to a value of no settled shape declines (R3): `v + 1`,
  `Sum(U)`, `f(y)` of a union.
- An input declared with a union declines (R4). It can be lifted later with
  the same mechanism; no witness asks for it.
- `interval-js`, GLSL and the `bigint` mode decline a sum value.
- A program that has no sum value compiles to the code of today: no new
  operation is emitted for it.

## 3. The representation

A **sum** is an IR type with a list of arms, each a settled IR type. On
JavaScript the value of a sum is the value of its arm, unchanged: no box and no
tag, as Part B1 of the sum-type plan decides for a sum whose variants are
"representation-disjoint". The arms of one sum must be told apart pairwise by
this table:

| Arm | Test |
| --- | --- |
| a real or an integer (one number arm at most) | `typeof v === "number"` |
| a boolean | `typeof v === "boolean"` |
| a string | `typeof v === "string"` |
| `Nothing` | `v === null` |
| a flat list or a point of numbers (one array arm at most) | `Array.isArray(v)` |
| a record (one record arm at most) | none of the above |

Not told apart, so such a union declines as today: an integer and a real, a
list and a tuple, two lists of different element types (the empty list), two
record types, a complex number (`{re, im}`) and a record, a colour and a
record. Two record types need a tag: Part B1's `{_tag, _ops}`, stage 2c below.

The existing opaque field (`IRType.opaque`, `ir.ts`; user decision
2026-11-27) is this type restricted to a field of a record: `exact` is a sum
of one known arm, `mixed` a sum of unknown arm. `mixedField()` gives it the
lane `nothing` as a placeholder. The plan gives a sum its own lane, `sum`, so
that each of the 458 lines of `compilation/ir/` that compare a lane (counted
with `grep -c "\.lane ===\|\.lane !=="`) does not match it. A handler that
treats "not this lane" as another lane is the hazard; two measures cover it:

- `verify.ts` refuses an operation with a sum operand, other than the
  operations of section 4 and 5. A handler that was missed becomes a decline,
  not code.
- The differential tests of section 7 run each operator on a sum value and
  expect a decline.

## 4. Stage 2a: a sum is made, moved and returned

- **Made** where two arms of an `If`, a `Which` or a `Match` meet and
  `joinType()` gives no type, and where a local declared with a union is
  written. The arms must pass the table of section 3.
- **Moved**: a local, the value of a block, an argument of a parameter that
  holds the type of its argument (no stated type, `any`, a union: CE-2544;
  the sum is part of the lane key), the result of a user function, a field of
  a record declared with a union (the opaque field), an element of a record of
  no names.
- **Returned**: the result of `run()` and an argument of a function of the
  host are boxed by their run-time value, as `boxValue()` of `print-js.ts`
  boxes an opaque field today.
- **Every other read declines**, with one message: "a value of type
  `integer | boolean`, known only when the code runs, read by `Add`: test its
  type first (`if v is boolean { … }`)".

Stage 2a needs no change to the rule on control flow. It compiles the first
two rows of the table of section 1 when the host only receives the value.

## 5. Stage 2b: a test discharges a sum

`x is T` of a name `x` that holds a sum, where `T` selects some arms and
excludes the others, lowers to the test of the table (`sum.test`). In the arm
of the conditional that the test selects, `x` is bound to the value with the
type of the selected arm (`sum.take`, which emits no code); in the other arm,
to the sum of the remaining arms, or to the one remaining arm. This applies
to:

- the condition of an `If`, a `Which` or a `while` that is `x is T`, its
  `Not`, or an `And` of such tests (the `else` arm of an `And` narrows
  nothing);
- an arm of a `Match` whose pattern is a type or a variant of a
  representation-disjoint sum (Part B1 and B3 of the sum-type plan).

It does not follow an assignment, a `Return`, a `Break`, or a test stored in a
local: `let b = v is string; if b { … }` declines. The name must not be
assigned in the arm. This is the one exception to "the compiler does not follow
the paths of control flow to find a shape": it reads the condition of the
conditional whose arm it lowers.

The static types of the arm still hold the union (`v + 1` has no `real` type
in the arm), which makes the lowering decline where it requires a proof, as
CE-2544 found for a union parameter. Two remedies; the first task of the stage
is to choose:

1. Lower the arm from its expression boxed again in a scope that declares `x`
   with the type of the selected arm, as `staticType()` does for a parameter
   proven `real` (CE-2104) and `asAny()` for a union parameter (CE-2544), with
   the same check that the copy is the same program.
2. Use the narrowing that the kernel scopes already record (`ScopeNarrowing`,
   `types-kernel-evaluation.ts`), if the canonical form of an `If` on
   `x is T` already types its arms with it. Not verified: `v + 1` of
   `v: real | string` gives no static diagnostic with or without the test, so
   the probe of 2026-12-07 did not show whether the arm is narrowed.

## 6. Stage 2c: sums that need a tag

A sum whose arms are not told apart (`lit(num) | neg(num)`, two record types):
Part B1's tagged object. Not part of this plan's first delivery; listed so that
the representation of section 3 is not chosen against it. A tagged value is a
record arm with a constant `_tag` field, and its test compares the field.

## 7. Tests

- A differential file in the form of
  `test/compute-engine/compilation/calls/compile-union-parameter-ce2544.test.ts`:
  each program is compiled and run, and compared with the interpreter.
- The programs of section 1, each with the value returned, moved through a
  local, a function and a record field, and tested with `is`.
- One row per operator class (arithmetic, comparison, a list operation, a
  string operation, `At`, a call of a library function) applied to a sum:
  each declines with the message of section 4.
- The emitted code of a program with no sum does not change: the existing
  tests that compare code strings.
- A timing row in `benchmarks/`: a loop over `if c { 1 } else { true }` with a
  test, compiled, against the interpreter. No measurement exists yet.

## 8. What it removes

To check in the review of this plan, not claimed here:

- the `exact`/`mixed` flag of an opaque field and `copyOnlyParameters()`, if a
  parameter can hold a sum;
- the decline "Nothing as a value" for a result that is a value or `Nothing`,
  where the caller tests it;
- the fail-closed constructor patterns of a representation-disjoint sum (Part
  B3).

## 9. Size and order

2a, then 2b, then the sum types of Part B1 that are disjoint, then 2c. My
estimate is size L for 2a and 2b together; the audit of section 3 is most of
it. Nothing is measured.

## 10. Decisions for the board

1. **Approve 2a.** Recommended: yes.
2. **Approve 2b**, with the exception to the control-flow rule. Recommended:
   yes, once two or three programs that users wrote are named: they decide
   which arms and which forms of test come first. The one example on record is
   an `If` that gives an integer in one arm and a boolean in the other.
3. **A lane `sum`, or the flag of today.** Recommended: the lane, for the
   reason of section 3.
4. **One number arm.** `integer | real | string` has one number arm, on the
   real lane; `v is integer` of it declines. Recommended: yes; the alternative
   is `Number.isInteger`, which disagrees with the interpreter for a real
   whose value is whole only if the interpreter types `2.0` as a real, which
   is not verified.
