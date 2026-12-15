# Where JavaScript compilation composes

At `00d1bac22`, 86 of 130 Epsil programs compiled. All 344 compiled
results matched the interpreter. All 44 declines occurred during IR lowering.
The counts describe this grid of examples. They do not estimate the fraction
of user programs that compile.

Run from the repository root with fallback disabled by the
[probe](../../scripts/probe-compilation-matrix.mjs).

```sh
CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs
CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --json
```

The second command includes each program, diagnostic code and message.
Each cell uses a fresh engine with an integer input `n`. The probe evaluates
`sample` at 0, 1, 2 and 3, including both recursive base cases and a call
back to each. Y means all four JavaScript values agreed, D means the compiler
declined, and — marks an annotation the language cannot express. The comparison
checks host values, so it cannot distinguish a tuple from a list with the same
elements or two nominal objects with the same fields. It tests transport of
values, not subsequent type tests.

| Value | Result | Declared | Local | Position | Field | SavedField | Element | Argument | Typed | Fold | SavedFold | Recursive |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Number | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| Tuple | Y | Y | Y | Y | Y | Y | Y | Y | D | Y | Y | D |
| Record | Y | Y | Y | Y | Y | Y | Y | Y | D | Y | Y | D |
| List | Y | Y | Y | Y | Y | Y | D | D | D | Y | Y | Y |
| Range | Y | Y | Y | Y | Y | Y | Y | D | Y | Y | Y | Y |
| Rows | D | Y | Y | Y | Y | Y | D | D | D | D | D | D |
| Status | Y | Y | Y | D | D | D | Y | Y | Y | D | D | D |
| ListChoice | Y | Y | D | D | D | D | Y | Y | Y | D | D | D |
| Variants | Y | Y | Y | D | D | D | D | Y | D | D | D | D |
| Optional | Y | — | Y | Y | Y | Y | Y | Y | — | D | Y | Y |
| Tree | Y | Y | Y | D | D | D | D | D | Y | D | D | Y |

## Reading the grid

- The first six values are `n`, `(n, true)`, `{x:n}`, `[n,n+1]`, `1..n` and
  `[[n],[n+1]]`. A fixed rectangular literal can infer a matrix type.
- Status, ListChoice and Variants choose between false and an integer,
  false and a singleton list, or two nominal constructors with the same
  field. The first arm runs at zero.
- Optional reads `[7][n]`. The out-of-range numeric result is NaN. This
  exercises absent data only. The language reserves `missing` for results,
  so the probe leaves the two explicit annotations out and infers the
  recursive result. It does not exercise omission (`Nothing`) or discharge.
- Tree is the result of a function declared to return
  `integer<0..0> | list<type tree>` via the recursive alias `tree`. It
  returns either zero or `[0,[0]]`.
- Result and Declared return the value with inferred and explicit result
  types. Local returns it through a binding. Position, Field and Element
  put it in `(3,v)`, `{value:v}` or `[v]`. SavedField binds it first.
- Argument and Typed call an identity function with an unannotated or
  annotated parameter. These test the whole call including result matching.
  A list may trigger automatic mapping for the unannotated parameter.
- Fold seeds with the expression at zero, replaces it with the expression
  at n, then keeps the accumulator. SavedFold binds both values first.
  Recursive returns the expression below 2 and calls `sample(n-2)` otherwise,
  with a declared result wherever possible.

## Accounting for every decline

The groups below are disjoint by cell. They classify the first obstacle.
Some cells encounter different checks for the same value depending on
whether the value is bound first. The compiler reported 38 `outside-profile`,
three `lane-mismatch` and three `unsettled-shape` diagnostics.

| Cells | Count | First obstacle |
| --- | ---: | --- |
| Status, ListChoice and Variants × Position, Field, SavedField, Fold, SavedFold | 15 | Direct conditionals cannot form a sum here. Bound sums reach a restricted read. See [sum admission](../../src/compute-engine/compilation/ir/lower.ts#L2464) and [branch construction](../../src/compute-engine/compilation/ir/lower.ts#L6533). |
| Tree × Position, Field, SavedField, Element, Argument, Fold, SavedFold | 7 | [Reads of held recursive values](../../src/compute-engine/compilation/ir/lower.ts#L2626) require a supported consumer. A parameter of the same alias works. |
| Recursive × Tuple, Record, Rows, Status, ListChoice, Variants | 6 | [Cycles and result types](../../src/compute-engine/compilation/ir/lower-functions.ts#L1685). Records hit the cycle guard. Rows, Status and Variants lack a usable recursive result in lowering despite the annotations. ListChoice fails body/result matching. |
| Tuple.Typed, Record.Typed | 2 | [Parameter conversion](../../src/compute-engine/compilation/ir/lower-functions.ts#L515) rejects the structural parameter. Both unannotated controls work. |
| List.Element, Rows.Result, Rows.Element | 3 | The same conversion rejects inferred matrix or tensor results. Rows.Declared and Rows.Local both work. |
| List.Argument, List.Typed, Range.Argument, Rows.Argument, Rows.Typed | 5 | The first three fail [function result matching](../../src/compute-engine/compilation/ir/lower-functions.ts#L2476). Rows hits [automatic mapping](../../src/compute-engine/compilation/ir/lower-functions.ts#L3610) or a whole-row read restriction. |
| Rows.Fold, Rows.SavedFold | 2 | [Accumulator admission](../../src/compute-engine/compilation/ir/lower-lists.ts#L3581) excludes this nested seed. |
| ListChoice.Local, Variants.Typed, Optional.Fold | 3 | The lowered body does not match the function result. Optional.SavedFold works with the same seed and step values. |
| Variants.Element | 1 | [List-of-sums read](../../src/compute-engine/compilation/ir/lower.ts#L2482) in the enclosing function. |

All programs passed Epsil validation. An inferred engine type can still
influence lowering. No decline here establishes a JavaScript emission
limitation or proves that a given program would emit correctly if admitted.

## What to investigate next

1. Try a status field in a positional tuple and in a dictionary. These
   cover the simplest of nine field cells across three kinds of choice.
   [FieldType](../../src/compute-engine/compilation/ir/ir.ts#L129) already
   retains the IR type's arms. Check construction, joins, extraction,
   and a guarded use after extraction before proposing more IR types.
   For nominal alternatives, test constructor identity after extraction.
2. Independently compare structural parameters with specialization from
   actual arguments. A declaration can help (Range.Typed) or hurt
   (Tuple.Typed and Record.Typed). Preserve the interpreter's distinction
   between binding the whole list and mapping over it.
3. Treat the six sum accumulator cases separately. A loop needs a stable
   type across iterations, and [loop checks](../../src/compute-engine/compilation/ir/lower.ts#L2503)
   explicitly reject sums. A successful field experiment would not settle
   that question. Recursive calls also have their own result rules.

This survey covers ordinary JavaScript. Bigint, interval and shader targets
have different value contracts and would need their own inputs and oracles.

## Experiment 1. Alternatives as fields

A temporary prototype on the same revision raised the grid from 86 to 95
successes. Only Position, Field and SavedField changed for Status, ListChoice
and Variants. All 380 comparisons passed with IR verification enabled.

The separate command below tests extraction across a function call. One
function returns a positional tuple or a dictionary. The caller reads the
second position or the named field, binds the result to a local and tests
its type. The nominal case uses `Pt(1)` and `Vec(1)` with identical payloads.
All six programs declined on the baseline. All six compiled with the
prototype and all 24 comparisons passed.

```sh
CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --fields
```

The experiment used four changes, with no emitter or runtime changes.

1. In [lower.ts](../../src/compute-engine/compilation/ir/lower.ts) and
   [lower-records.ts](../../src/compute-engine/compilation/ir/lower-records.ts),
   admit the operands of tuple and dictionary literals as moves. Permit a
   record construction instruction to store them. The inner conditional
   can then form a sum and a saved sum can be copied.
2. Keep a tuple with sum fields on the record representation even when
   its elements would fit a homogeneous list. The positions are independent.
3. In [lower-functions.ts](../../src/compute-engine/compilation/ir/lower-functions.ts),
   handle the positional result that `pointLength()` provisionally treats
   as a numeric point because a union member is loose. Check the actual
   tuple layout, arity and the unascribed body's static type before accepting
   a positional record instead. This step recovered the last three cells.
4. In [ir.ts](../../src/compute-engine/compilation/ir/ir.ts), prevent
   `sameFields()` from equating two sum fields just because both have the
   sum lane. The prototype required identical arm arrays and absence flags.
   A conditional joining two dictionaries carrying the same saved choice
   compiled. Independently built boolean/integer choices declined, as did
   a boolean/integer choice against a string/integer choice.

For production, compare the actual alternatives structurally, including
nominal identities, shapes and absence. Keep only evidence valid on both
paths. Decline incompatible field layouts. Test the case where only one
branch proves an integer refinement, multiple independent fields, and
unguarded reads before expanding admission. A list of sums as a field
is a separate case from a choice that includes a list.

The implementation now compares arm layouts structurally. Independently
constructed boolean/integer choices join, while a boolean/string field
against a boolean/integer field declines. The grid still gives 95 successes
and the six guarded reads pass. The Tree example now constructs its zero
leaves via a typed helper so the survey also runs on revisions where the
static check widens the literal leaves to integers (before the CE-3022 fix).
