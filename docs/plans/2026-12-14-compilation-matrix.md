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

## Experiment 2. Structural parameters

At `9b571688b`, passing an ordinary dictionary to an identity function
works. Declaring the exact record type of its parameter can make the same
call decline. The distinction also affects a function that reads one field.

```epsil
function consume(x: record{a: integer}) { x.a }
function sample(n: integer) { consume({a:n}) }
```

The engine accepts the program. JavaScript lowering reports that the
parameter is not a scalar. Both removing the annotation and changing it to
`dictionary<integer>` let this example compile.

Run the survey with the following command. Add `--json` to see each program
and the first diagnostic.

```sh
CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --parameters
```

Every cell calls `consume` from `sample(n: integer)`. Identity returns the
argument unchanged. Param, Result and Both annotate the parameter, result
or both on that identity function. Read and TypedRead inspect one part
of the value, including a guarded read of the second position of StatusTuple.
Bound and TypedBound store the identity call in a local before returning it.
TypedCaller annotates the parameter of `consume` and the result of `sample`.

| Value | Identity | Param | Result | Both | Read | TypedRead | Bound | TypedBound | TypedCaller |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Point | D | Y | D | Y | D | Y | Y | Y | Y |
| Tuple | Y | D | Y | D | D | D | Y | D | D |
| StatusTuple | Y | D | D | D | D | D | Y | D | D |
| Record | Y | D | Y | D | Y | D | Y | D | D |
| Reordered | Y | D | Y | D | Y | D | Y | D | D |
| Dictionary | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| Nominal | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| List | D | D | D | D | Y | Y | Y | Y | Y |
| Vector | D | Y | D | Y | Y | Y | Y | Y | Y |
| Range | D | Y | D | Y | Y | Y | Y | Y | Y |
| Rows | D | D | D | D | D | Y | D | Y | Y |

### The parameter restriction

In [lower-functions.ts](../../src/compute-engine/compilation/ir/lower-functions.ts),
`signatureTypes()` recognizes a numeric tuple as a point. For a mixed
positional tuple or a structural record it keeps the declaration in
`point`. The existing `heldOf()` paths for untyped, nominal and dictionary
parameters do not pick up these structural declarations. Without a binding
for the argument's layout, `define()` eventually calls `scalarOf()`.

An isolated prototype extended `heldOf()` on JavaScript. It kept the actual
record layout when the engine proved that the argument's static type was
a subtype of the structural parameter, excluding untyped arguments. It
required a non-nominal positional record for a tuple and a dictionary
literal for a record. The existing function specialization key then kept
the argument's field order. Reordered passes `{b:true,a:n}` at
`record{a: integer, b: boolean}` and reads `x.a`.

All five parameter-annotated columns changed from D to Y for Tuple,
StatusTuple, Record and Reordered. No other cell changed. Successes rose
from 59 to 79 out of 99, with all 316 comparisons passing. The controls
repeat six sources across paired annotations, giving 54 to 74 successes
out of 93 distinct programs. The original grid went from 95 to 97, and
all six field probes still passed. The prototype was removed.

For production, use an explicit structural parameter descriptor, preserve
the interpreter's whole-argument binding, and require proof at each call.
The prototype is insufficient to establish safety for recursion, aliases,
or inferred and broadcastable parameters. Test calls with different field
orders in the same program, plus negative controls for nominal types,
lists, insufficient evidence and mismatched fields.

### The separate result restriction

For `consume(x: list<integer>) { x }`, returning `consume([n,n+1])`
directly fails the caller's inferred fixed-width result check. Adding
`let saved = consume([n,n+1]); saved` works. Declaring the caller result
as `list<integer>` or the parameter as `vector<integer^2>` also works.
For nested rows, a typed reader already works and a typed identity needs
a local or a declared caller result. The untyped case can instead reach
automatic mapping. Investigate what length and element evidence survives
a call separately from the admission of structural parameters.

## Experiment 3. Why a local changes the result check

At `9b571688b`, these three callers compute the same values.

```epsil
function consume(x: list<integer>) { x }
function direct(n: integer) { consume([n,n+1]) }
function bound(n: integer) { let z = consume([n,n+1]); z }
function declared(n: integer) -> list<integer> { consume([n,n+1]) }
```

Tracing `signatureTypes()` and `define()` in
[lower-functions.ts](../../src/compute-engine/compilation/ir/lower-functions.ts)
shows the same lowered body for all three callers, a list of integers
whose length is the length result of the call. The expected results differ.

| Caller | Expected type | Check |
| --- | --- | --- |
| direct | `vector<integer^2>` | Cannot prove the returned length equals 2 |
| bound | `list<number>` | Any width and a numeric element suffice |
| declared | `list<integer>` | Any width and integer elements suffice |

The local widens the expected type. The direct call has a precise engine
type that the lowered call can no longer prove. The interpreter checks
and the IR verifier have different roles here. A declaration alone cannot
prove a length. The [verifier](../../src/compute-engine/compilation/ir/verify.ts)
requires a dynamically sized call result to refer to the length output
of that call.

### A proof from the callee

```sh
CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --lengths
```

The probe varies the body of `consume`. Direct, Bound and Open correspond
to the three callers above. Pair explicitly requests `vector<integer^2>`.
The interpreter materializes lazy results for comparison. No fallback is
allowed. The baseline gave 18 successes in 28 cells.

| Body | Direct | Bound | Open | Pair |
| --- | --- | --- | --- | --- |
| `x` | D | Y | Y | D |
| `reverse(x)` | D | Y | Y | D |
| `map(i => i + 1, x)` | D | Y | Y | D |
| `pass(x)`, through a second typed identity | D | Y | Y | D |
| `rest(x)` | Y | Y | Y | D |
| `filter(x, i => i > 1)` | Y | Y | Y | D |
| `[x[1]?!, x[1]?!]` | Y | Y | Y | Y |

An isolated prototype recorded a length equality only when the lowered
body's result length was a length parameter, directly or through a
previously proven call. At each call it substituted the corresponding
actual length argument. It consulted this evidence only when comparing
the caller's result shape against a constant width. It left the IR,
verifier, generated call convention and number of specializations alone.

All eight declines in the first four rows became successes. All 104
comparisons across the 26 compiled cells passed. The two Pair declines
for Rest and Filter remained. The parameter grid moved from 59 to 61
successes, both in the List row. In a separate control, returning
`reverse(b)` from a function of two lists used the second argument's
length. A declared pair still declined for a singleton, an unknown range
and a conditional of two lengths. The prototype was removed.

A production version should scope the proof to a lowering and a call,
exclude unfinished or recursive assumptions, and preserve it only across
exact length identities. Check repeated calls at different lengths, nested
calls, zero lengths, and discarded speculative lowerings. There is no
need to recognize specific operators such as Reverse or Map.

### What this leaves open

The untyped identity over a flat list is mapped in this example. The
parameter is lowered as a real scalar and the mapped result has real
elements. A fixed length alone cannot prove that these are integers.
The untyped numeric pair binds whole but also loses the integer lane.
Both can pass the wider numeric check of a local. A typed nested list
introduces a separate representation issue: the direct result expects
a rectangular matrix, while the callee returns rows that may have
different widths. These cases need independent evidence. Relaxing all
inferred result checks would also admit unproven claims.

## Combined implementation

The two changes in `lower-functions.ts` use the existing static proof
and specialization machinery. Structural binding applies to explicitly
stated, non-broadcastable parameters with compatible anonymous layouts.
The length proof also handles a constant established inside a wrapper,
so a third function can return the wrapper's pair. The compiler records
the source of each call's length separately, without changing the IR
type of the call or adding a test to the generated code.

| Survey | After experiment 1 | With both call changes |
| --- | ---: | ---: |
| Main grid | 95/130 | 98/130 |
| Guarded field reads | 6/6 | 6/6 |
| Parameter annotations | 59/99 | 81/99 |
| List lengths | 18/28 | 26/28 |

All compiled cells matched the interpreter at all four inputs. The
parameter survey gains 20 structural cases and two fixed-width list
cases. The length survey still declines the pair result for Rest and
Filter. The two changes leave untyped numeric binding and matrix width
inference unchanged.

## Experiment 3 — Integer arguments of untyped functions

Run `CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --integers`
to reproduce the baseline with both call changes above. The prototype ran
in a disposable source copy. Each cell compares JavaScript with the
interpreter for integer inputs 0 through 3, with fallback disabled.

```epsil
function consume(x) { x + 1 }
function sample(n: integer) { consume([n,n+1]) }
```

This declines, yet binding the list to a local first compiles. So does
replacing the second element with `n+0.5`. The direct integer result
needs a proof that the mapped values are integers. The scalar call
receives an element, but the source expression still describes the list.
Checking whether that expression is an integer misses the element proof.

There is a second loss when the parameter takes the whole argument.
For example, `consume(x) { x[1] }` needs a list or point. Its default
real representation forgets the integer element or coordinate type.

| Static evidence retained at the call | Compiled out of 69 |
| --- | ---: |
| Baseline | 37 |
| Whole argument only | 45 |
| Mapped element only | 57 |
| Both | 66 |

The extra case that needs both is `consume(pass([n,n+1]))` with an
untyped identity and a first-element read. The three declines all read
the first coordinate of `(n,n+0.5)`, alone or alongside an integer
point in either call order. A single real lane cannot prove that one
coordinate is an integer. Keep that decline for now.

With both proofs the main grid went from 98 to 100 of 130 (List and
Range as arguments), and the parameter grid from 81 to 87 of 99.
Guarded reads stayed at 6 of 6 and lengths at 26 of 28. All compiled
results matched. These grids overlap and measure coverage of selected
programs, not frequency in the corpus.

For JavaScript, pass the element proof alongside the specific mapped
argument. For whole values, preserve an existing proof for a flat integer
list or a point whose coordinates are all integers, including through
forwarding. Limit this to untyped parameters and reuse the specialization
key. The integer IR lane alone is insufficient because operations such as
`floor(ln(n))` can produce a non-finite value. Keep result checks and
mapping decisions intact. No new IR type or runtime test was needed.
The potential cost is additional specializations for calls at different
types. Measure that cost during implementation.

### Implementation and specialization counts

The implementation reproduces all five prototype scores above. Repeating
`--integers` now measures the implementation. The initial call and the
element call both select the integer scalar key for a mapped integer
list. To measure the cost, trace the lane key in `define()` for
`function f(x) { x }` and count distinct keys per program.

| Arguments to f in one program | Before | After |
| --- | ---: | ---: |
| Integer lists of lengths 2 and 3 and the range 1..n | 1 | 1 |
| Integer scalar, integer pair as a list, range 1..n | 2 | 1 |
| Integer list and list containing a fraction | 1 | 2 |
| Integer point and point containing a fraction | 1 | 2 |

These are distinct IR specializations. A compiler retry can lower a
key again. No runtime type check is emitted.

## Experiment 4 — Union accumulators

Run the probe with `--folds` for the 21 cases. The original Fold and
SavedFold replace n with 0 in the seed. The compiler can decide that
conditional up front, so the loop starts with only one arm. Dynamic
and SavedDynamic change just the seed to use n − 1. Range and SavedRange
also use 1..n and an item based on n − 2, exercising zero iterations
and both alternatives. Guard tests the result of Range in a caller,
including the identity of nominal constructors with the same fields.

| Seed and use | Current | Disposable prototype |
| --- | ---: | ---: |
| Constant, direct or saved | 0/6 | 0/6 |
| Dynamic, direct or saved | 0/6 | 5/6 |
| Dynamic with range, direct or saved | 0/6 | 5/6 |
| Guarded range result | 0/3 | 3/3 |

The prototype admitted sums at the seed and step, reused the record
loop with a subtype check on the step, and relaxed the loop admission
check in the isolated copy. All 13 compiled cells matched at all four
inputs. The saved list choice still failed result matching in both
dynamic groups. The experiment did not check general loop safety.

Start with present, seeded sums whose step preserves the seed's
representation. Restrict admission to that loop and check each carried
value. A constant seed that needs a wider type requires separate evidence
for the other arm before lowering the step. Do not infer it from the
first iteration, which may never run.

## Experiment 5 — Where the wider type comes from

At `2f9817427`, run
`CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --widening`
with the new survey. The seven steps start with a single alternative.
Each one returns the fold directly, saves the seed first, or tests the
result. Inputs 0 through 5 include an empty range, an unsuccessful search
and two successful searches.

```epsil
function sample(n: integer) {
  fold((a,i) => if i > 3 { i } else { a }, false, 1..n)
}
```

The interpreter returns false through n = 3, then 4 and 5. The engine
already infers the loop type. During canonicalization,
[`fixpointLiteral`](../../src/compute-engine/library/collections.ts#L3098)
widens the seed with the step result until the type settles. The
signature leaves the accumulator parameter `unknown` so it imposes
no new runtime constraint. The **binding** of the bare parameter
inside the function has type `boolean | integer`. Read it the same
way as [`accumulatorBindingType`](../../src/compute-engine/library/collections.ts#L3939).

The fold result is a separate fact. With step `(a,i) => i` and seed
`false`, the binding has type `boolean | number`. The result is
`boolean | number` over `1..n`, but just `number` over `[1,2,3,4]`.
The first iteration still receives false. Conversely, for
`(a,i) => if a is boolean { i } else { a+1 }` over `1..n`, the
binding reads as `number` and the result includes the boolean seed.
Neither source alone establishes the loop invariant.

### Disposable JavaScript prototypes

| Source of the proposed loop type | Main /130 | Folds /21 | Widening /21 |
| --- | ---: | ---: | ---: |
| Committed compiler | 100 | 0 | 0 |
| Existing union seed | 100 | 13 | 0 |
| Also project the accumulator binding with `declaredSum` | 102 | 15 | 11 |
| Also project two named tuples with integer fields | 104 | 17 | 14 |
| Also try a real representation for `number` | 105 | 18 | 18 |
| Use the fold result instead of the binding for the broad trial | 105 | 18 | 21 |

The final trial kept the seed path and the named tuple projection.
All compiled cells agreed with the interpreter. The three remaining
fold declines involved a saved list choice and a result inferred as
`boolean | list<number>`. The other four surveys were unchanged in
the final trial. The grids overlap. These experiments measure the
examples above, not the safety of admitting arbitrary loop values.

### Recommended boundary

Share the existing record fold loop and use the seed's sum when present.
Otherwise use the binding of a bare accumulator to propose a sum with
[`declaredSum`](../../src/compute-engine/compilation/ir/lower-context.ts#L287).
This already covers the search, list search and alternating accumulator.
Check the seed against that representation, lower the step once with
the proposed parameter, and require its result to fit the same type.
Keep the checks for absence, tuple marks, effects and result matching.
Limit loop admission to the checked slot. The existing IR verifier checks
the initial value, body yield and loop result against the parameter.

This needs no second inference pass or new runtime test. Named tuple
widening needs a layout for each constructor, including its nominal key.
Keep the broad numeric trial separate. A declaration of `number` alone
cannot prove a real representation. The trial also relaxed loop admission
in an isolated copy, so its coverage is not a production guarantee.

### Implementation

The JavaScript lowering now uses the accumulator binding and includes
named tuples with scalar fields. It checks both the seed and the step
without using the broader numeric trial. The main grid reaches 104/130,
folds 17/21 and widening 14/21. The field, parameter, length and integer
surveys remain at 6/6, 87/99, 26/28 and 66/69. Every compiled cell
matched the interpreter.

The remaining widening declines are the saved zero in Reverse and all
three forms of Count and Replace. The saved seed widens to `number`,
Count lacks a union on the binding, and Replace infers `boolean | number`.
The original fold survey still declines SavedFold for Status and all
three saved forms for ListChoice.

## Matrix results across calls

At `c1a48d73d`, these functions give the same value. Only the last two
compile to JavaScript.

```epsil
function f(n: integer) { [[n], [n+1]] }
function g(n: integer) -> list<list<integer>> { [[n], [n+1]] }
function h(n: integer) { let rows = [[n], [n+1]]; rows }
```

The inferred result of `f` is precise, `matrix<integer^(2x1)>`.
In `ir/lower-functions.ts`, `signatureTypes` obtains both dimensions
from `tupleOrInputType`, then admits only rank one or a list of points
to the list result check. The scalar diagnostic comes from the fallback.
The declaration in `g` and the widened local in `h` take the more general
grid path, which already accepts the rectangular body. At width two the
same discrepancy occurs on GLSL.

### Measurement

```sh
CE_IR_CHECKS=1 node --import tsx scripts/probe-matrix-results.mjs --webgl
```

Each cell is a producer and a use, tested at n = 1, 2 and 3. The survey
deliberately repeats a producer across contexts to measure the effect
of a call. Counts measure expressiveness in this grid, not usage frequency.
The changes below are cumulative experiments in a disposable source copy.

| Result handling | JavaScript | GLSL |
| --- | ---: | ---: |
| Current compiler | 35/74 | 13/74 |
| Admit rank two with both dimensions fixed | 57/74 | 29/74 |
| Also allow a variable row count with fixed width | 62/74 | 32/74 |
| Also preserve proven uniform width across JS calls | 64/74 | 32/74 |

All accepted JS results matched the interpreter. Chromium WebGL 2
matched every scalar and every matrix entry on the baseline (219 values)
and final experiment (390). The original JavaScript grid moved from
104 to 106 of 130, gaining List.Element and Rows.Result.

### Recommended scope

1. Route numeric rank-two results of fixed width through the existing
   list result check. It checks the lane, tuple mark, rank and dimensions
   against the body. A 2×2 body declared 3×2 still declined on both targets.
   The existing call convention can carry a variable leading length.
   This covers both literal matrices and `map(i => [i,n], 1..n)`.
   Even `1..3` has a variable outer length in the signature, though the
   body can settle it for GLSL. Start with nonrecursive calls and test
   that recursive results and unrelated lanes retain their existing checks.
2. Separately preserve a proof of uniform width for JavaScript rows.
   `map(i => 1..n, 1..n)` supports inline trace and transpose already.
   A call carries the row element type but loses the proof recorded in
   `rowWidths`. For a completed nonrecursive function with that proof,
   the experiment emitted `rows.width` on the returned value in the caller.
   This keeps the callee's local width expression inside its scope. Reading
   the first row costs constant time. It supplies the width only after the
   compiler has proved uniformity. With `1..i` for the inner range, both
   operations still declined. At n = 0 the interpreter left the uniform
   trace and transpose unevaluated and JS gave 0 and [] respectively,
   just as inline. Check empty results with independently varying width
   before generalizing this rule.

Keep the two representations. A rectangular IR value already carries
dimensions. General rows can be ragged. Neither change requires scanning
rows, testing a type at runtime or changing the calling convention.

The current GLSL profile uses arrays of vectors with 2–4 components.
Widths 1 and 5 still decline as matrix results, though a folded length
can compile. Variable row counts must resolve before emission. These
are limits of this representation. A variable inner dimension after
transpose, an index into a possibly empty row collection, uneven literal
rows and rank-three results remain separate cases.

## Recursive trees in tuples and dictionaries

At `f4f882be3`, a JavaScript function can take and return a present tree.
Putting that same value in a field prevents compilation. To check that a
field remains useful to its caller, the survey reads it back and computes
a number. The alias and constructors are those of the main grid.

```epsil
function make(n: integer) { {cost:n, root:branch(n)} }
function degree(t: tree) -> integer { if t is list { length(t) } else { 0 } }
function sample(n: integer) { degree(make(n).root) }
```

The interpreter gives 0, 2, 2, 2 for n from 0 to 3. Run the survey with
`CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --tree-fields`.
Add `--json` to see the programs and decline messages. The four layouts are
an integer and a tree in a tuple, a pair of trees, a dictionary with a
cost and a tree, and a nested dictionary. The nine uses include returning
the container, reading it across a call, binding a local before or after
construction, guarding the extracted node, joining branches, returning
the field under its alias, passing the whole container and folding it.

| Cumulative experiment in a disposable copy | Matched out of 36 |
| --- | ---: |
| Current compiler | 0 |
| Admit a present tree as a tuple or dictionary field | 3 |
| Keep its alias on extraction and represent a pair of trees as two fields | 30 |
| Preserve and compare the alias through record widening and joins | 34 |

The other cells declined. The general grid rose from 106 to 109 of 130.
It checks only the returned value for Position, Field and SavedField, so
the first experiment already scored all three gains. This is why the new
survey checks how a caller uses the result.

### Implementation implications

- In `lower.ts`, allow a present scalar tree at a field initializer.
  Prefer a scoped initializer context like the immutable binding path.
  A general permission to move a tree would also reach lists and
  consumers that do not know how to read one.
- `FieldType` already carries the alias in `proven`. For a held tree this
  reference identifies its type. `lower-records.ts` drops it on extraction
  alongside optional facts about ordinary fields. Keep it for trees.
  In `fitsList`, a pair of trees needs the same treatment as a pair of
  independent choices, so it stays a tuple of fields.
- In `ir.ts`, preserve the alias in `looseRecord` and require matching
  alias identity and presence in `sameFields`. A fold can then replace a
  record with another of the same type without forgetting what the field
  holds. The prototype needed no new runtime representation or type test.

In separate controls, two distinct aliases with identical definitions
declined at a typed read, a record join and a fold step, including a step
that unconditionally replaces the seed. Unguarded length and a possibly
missing child declined. Inside the list arm, storing `t[2]?!` and reading
its degree worked. A list containing a tree and a bare tree accumulator
remain separate problems.

### Remaining parameter cases

Both tuple layouts decline at `function use(v) { degree(v[2]) }`.
The inferred parameter is `tuple<unknown, tree>`. The signature check
rejects it before reading the field. As a diagnostic, changing only
`use(v)` to `use(v: any)` allowed specialization from the argument and
all 36 cells passed. Explicit `tuple<integer, tree>` worked for the mixed
tuple, while `tuple<tree, tree>` still declined for the pair.

### Implementation

The field and alias rules landed together in the JavaScript lowering.
The focused survey reaches 34/36 and the main grid 109/130. The parameter
issue remains separate. Compare other partially inferred tuple types
before changing specialization.

## Partially inferred parameters

At `cff0abee5`, run
`CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --partial`.
The survey compares 13 argument layouts across four contexts. Direct
reads the field directly. Inferred passes the field to a typed identity
function. Any and Declared keep the typed read and annotate the outer
parameter. Each accepted JavaScript call must agree with the interpreter
at n = 0, 1, 2 and 3. Add `--json` for the programs and declines.

```epsil
function takeValue(x: integer) { x }
function use(v) { takeValue(v[2]) }
function sample(n: integer) { use((true,n)) }
```

The inferred `tuple<unknown, integer>` describes what the body needs.
The argument supplies both fields. Even `function use(v) { v[2] }`
declines here, with a union of indexable types. In contrast, reading
`v[1]` through an integer parameter can cause the compiler to commit to
a numeric point before it sees the second field. Filling in individual
`unknown` slots would address only one of these cases.

### Isolated JavaScript experiments

| Approach | Partial | Tree fields | Parameters | Integers |
| --- | ---: | ---: | ---: | ---: |
| Current compiler | 35/52 | 34/36 | 87/99 | 66/69 |
| Treat all inferred parameters as any | 49/52 | 36/36 | 89/99 | 45/69 |
| Specialize unannotated parameters from actual record layouts | 49/52 | 36/36 | 89/99 | 66/69 |
| Also preserve both fixed matrix dimensions | 52/52 | — | 90/99 | — |

A dash means the survey was not run for that variant. All accepted cells
matched. The record experiment also kept the general survey at 109/130,
fields at 6/6, lengths at 26/28, folds at 17/21 and widening at 14/21.
The two parameter gains are Read for Tuple and StatusTuple. The general
survey passes the tuple through an identity function and misses this
distinction.

### Recommended implementation

1. Follow P1 in `ir/lower-functions.ts`. For a JavaScript parameter
   classified by `untypedAt`, let the lowered record argument supply the
   layout. This covers heterogeneous tuples and dictionaries. Reuse
   the same decision for the specialization key, binding and cycle guard.
   Ensure the argument is available before choosing the parameter layout.
   Changing only `heldArgument` reached 48/52 and missed First.Inferred.
   Retain the existing checks for declarations and the mapping plan for
   broadcastable parameters. Replacing inferred types wholesale with
   `any` loses useful integer specializations.
2. Separately handle fixed numeric matrix arguments bound whole at
   unannotated or `any` parameters. Preserve the element lane and both
   dimensions in the key and the parameter. With a variable row count,
   `v[2][2]` still declines because the selected row can be absent.
   Specializing by dimensions can emit a function per size. Measure the
   number of variants before extending this to variable shapes. The gain
   in the parameter survey is Rows.Read. Returning the matrix from an
   untyped identity remains a separate result-matching problem.

Additional calls in one program checked both orders of numeric and
heterogeneous tuples, different tuple arities, a tuple and a list, reordered
dictionary keys and matrices differing in width or height. A declared
tuple with reversed field types and a list supplied to a strict integer
parameter still gave static type errors. Explicit broadcasting over
integers and over points matched the interpreter, as did whole-list
sum and length. The experiments used disposable source copies.

## A body narrower than its declared result

At `f1c347120`, run
`CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs --results`.
The 19 producers each have four result annotations (inferred, precise,
broad and any). The first four columns pass the result back through a
caller. The Read columns consume it first. Each accepted cell is checked
against the interpreter at n = 0, 1, 2 and 3. The survey also requires
a complex square root at n = -1, outside the grid.

```epsil
function integerOnly(x: integer) { x + 1 }
function produce(n: integer) -> real { n }
function sample(n: integer) { integerOnly(produce(n)) }
```

The interpreter returns 4 for `sample(3)`. The producer compiles alone,
but the call to `integerOnly` declines. Both `-> number` and omitting the
annotation work. The same loss occurs through a local, a conditional
and a second function forwarding the result.

### Experiments in a disposable JavaScript compiler

| Change | Matched out of 152 |
| --- | ---: |
| Current compiler | 128 |
| Let bodyResult narrow real from the source type | 134 |
| Instead retain an integer proved by the lowered body at a real result | 138 |
| Also accept fixed-width numeric matrices at an open result | 144 |
| Also accept flat string lists at inferred, list and open results | 151 |

The remaining cells declined. A source-level subtype test alone misses
cases where a local has widened, an inner function has a broad signature
or a generic parameter gets its type at the call. In the second prototype
`define()` checked the lowered body against the declaration first, then
gave the completed nonrecursive function an integer result when the
declaration was plain real and the body proved a scalar integer. Real and
integer use the same JavaScript number representation. The signature
visible to the engine was unchanged. A caller's separate static test
`produce(n) is integer` still declined.

The matrix cases use the dimensions already known to the body. A
declaration of `any` currently excludes these shapes even though a
specific matrix declaration works. The string cases expose a separate
result admission gap. The existing list checks can use the string lane
that `inputType` already supports. The main, field, parameter, length,
integer, fold and widening grids kept their counts in the combined trial.
These experiments did not include the parameter prototype.

### Where the declaration matters

```epsil
function produce(n: integer) -> complex { n }
function sample(n: integer) { sqrt(produce(n)) }
```

The interpreter and current compiler give i at -1. A separate experiment
that replaced the complex result with an integer gave NaN because the
caller chose a real square root. Keep the conversion to complex.
The final grid's one decline is `integerOnly(produce(n))` under this
complex declaration. Exploiting the integer evidence there would require
preserving the caller's numeric domain as well.

In separate checks an integer-only reader of `n/2` declared real still
declined, as did a declaration of integer over that body and a three-item
body declared to have length two. Boolean and list bodies declared real
were rejected as static errors. A recursive real result kept its declared
representation. Start with the checked real-to-integer case and handle
the additional list results independently. Preserve nominal identities,
constraints and any representation already assumed by a recursive call.

### Combined implementation

With IR checks enabled, the argument and result changes together match
52/52 partial annotations (from 35), 36/36 tree fields (from 34), 90/99
parameter cases (from 87) and 151/152 result cases (from 128). The
complex case above still declines. The other six grids retain their
counts. These grids overlap and measure examples, not usage frequency.

Four calls to `function use(v) { v[2][2] }` with two 2×2 matrices, one
2×3 and one 3×2 use three layouts. In the generated JavaScript the two
2×2 reads folded into the caller and the other sizes emitted one helper
each. A recursive call can reuse an existing shape. A new shape on a
cycle declines to bound specialization.
