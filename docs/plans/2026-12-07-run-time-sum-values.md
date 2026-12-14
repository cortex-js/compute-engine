# Run-time sum values in compiled JavaScript

**Status**: stages 2a and 2b APPROVED by the user on 2026-12-07 and
implemented for scalar arms (section 11). Flat lists of scalar sums are
implemented (section 13). One numeric list arm is implemented (section 14).
Immutable recursive values in typed folds are implemented (section 18). ·
**Date**: 2026-12-07 ·
Follows the decision on CE-2544 (a union parameter settled at each call, done) · Extends
Part B of `2026-08-12-sum-type-sugar-and-compilation.md` · Corpus witness:
GitHub #638 (section 1)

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

**A corpus.** GitHub #638, the reporter's census of 2026-12-03 on 0.208.0
(every definition of a combinatorics corpus through
`compile(ce.box(expr), { fallback: false })`, counted at its first decline):
"`If` arms of two types" is the most common decline left, 13 family operations
and 38 maps. The reporter gives two forms; the split between them is not
given. Measured on JavaScript at `b72384d5d71e81e8cd70eb252586177e9ee0691a`,
with `n: integer`:

| Program | Today | In this plan |
| --- | --- | --- |
| `If(n < 0, False, If(n < 3, 0, True))` | declines: "arms of two types" | stage 2a: the value is the result |
| `Map(i ↦ If(i < 2, 0, True), Range(1, n))` (mine, not the reporter's) | the same | not in 2a as written: an element of a list (section 4) |
| `Equal(If(n < 0, False, n), False)` (mine) | the same | not in 2b as written: a comparison, not `is` (section 5) |
| `If(n < 0, List(), [[1], [2]])` | the same | not a sum: an empty list of rows, CE-2569 |

The census shows the first decline of a definition, not what the definition
does with the value. In the reporter's form the value is the result of the
program, which stage 2a compiles. No program on record tests such a value.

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
two rows of the table of section 1 when the host only receives the value, and
the first form of #638.

Question at the time of delivery (answered in section 12): a sum as an element of a
list (`Map(i ↦ If(i < 2, 0, True), Range(1, n))`). A list of numbers is a
typed array or an array of numbers on the real lane; a list of sums is a plain
array of another lane, and every consumer of a list would have to refuse it.
It is left out of 2a unless the corpus holds it.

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

A program written in MathJSON has no `is`: it compares the value with a
literal (`Equal(v, False)`, `If(v == False, …)`). A comparison of a sum with a
literal of one arm is a test of the same cost (`v === false`), and it
discharges only that literal, not the arm. It is not part of 2b as written;
it is added if the corpus of #638 reads its two-type values that way.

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

1. **Approve 2a.** Recommended: yes. GitHub #638 is its corpus witness (51
   definitions, of which a part not stated has the second form of section 1,
   CE-2569).
2. **Approve 2b**, with the exception to the control-flow rule. The user named
   GitHub #638 for it on 2026-12-07. The programs of #638 give the value as
   their result, which is 2a; none tests it. Recommended: yes, with 2a, and
   the `is` form first. Its witness is `plausible`, which is enough to remove
   a decline: `let v = g(x); if v is boolean { 0 } else { v + 1 }`, with `g`
   of section 1, gives `2` at `x = 2` and `0` at `x = -2` in the interpreter
   and declines in `compile()` (measured at
   `b72384d5d71e81e8cd70eb252586177e9ee0691a`). A corpus is not a fair test
   for it: a census counts the first decline of a definition, which is the
   `If` that makes the value, and a host that needs compiled code rewrites
   such a definition. Without 2b, the program cannot use a value that 2a
   lets it make. The reporter's answer decides two points of scope only: a
   comparison with a literal as a test (section 5), and a sum as an element
   of a list (section 4).
3. **A lane `sum`, or the flag of today.** Recommended: the lane, for the
   reason of section 3.
4. **One number arm.** `integer | real | string` has one number arm, on the
   real lane; `v is integer` of it declines. Recommended: yes; the alternative
   is `Number.isInteger`, which disagrees with the interpreter for a real
   whose value is whole only if the interpreter types `2.0` as a real, which
   is not verified.

## 11. What the first delivery holds (CE-2563)

The contract is `docs/COMPILATION-MODEL.md`, "A value of a type known only
when the code runs"; the code is described in
`src/compute-engine/compilation/ir/README.md`, "Sum values"; the tests are
`test/compute-engine/compilation/control-flow/compile-sum-values-ce2563.test.ts`.

Delivered:

- The lane `sum` with arms of three kinds: a number (an integer and a real
  are one arm), a boolean, a string.
- 2a: made by an `If` or a `Which` whose value is moved; moved as a result,
  through a block, a local, the result of a user function (inferred or
  declared with the union), an argument of a parameter that holds the type
  of its argument, a local declared with the union (also written in an arm
  of a conditional).
- 2b: `x is T` of a name, in the condition of an `If` or a `Which`, with
  `Not`, `And` and `Or`.
- The static types in the arm (section 5): neither remedy was needed for the
  operators on numbers and booleans and for `==` of strings, which lower
  from the IR type of the narrowed name. A handler that selects its code
  from the static type declines (`length(v)` of a string arm). Remedy 1 is
  the next step if a program needs it.
- Decision 4 (one number arm): as recommended. `v is integer` of a real arm
  declines.

Not delivered, each a decline today:

- arms `Nothing`, a list, a record (section 3), and stage 2c;
- a sum as a field of a record or as an element of a list or of a record of
  no names (section 4);
- a `Match` on a type and the condition of a `while` as tests (section 5);
- a comparison with a literal as a test (`v == False`, section 5);
- a loop that carries a sum, and a write of a local of no stated type that
  holds one;
- a recursive function whose result is a sum;
- the timing row of section 7.

## 12. What it takes to compose sums and lists (2026-12-13)

**Original recommendation.** Start with a list of scalar sums on ordinary JavaScript.
Require a complete round trip from construction through selection to an
explicit test and a typed use. Keep a single list arm as a separate decision.
For unbounded nesting, investigate a declared recursive type before inferring
one from a loop. These are proposals. The [compilation contract](../COMPILATION-MODEL.md)
still applies.

### What the census measures

The [December 9 answer](https://github.com/cortex-js/compute-engine/issues/638#issuecomment-7567374256)
accounts for the 51 first declines in section 1. Two membership definitions
return a boolean or a number directly to the host. The rest join empty and
nonempty lists of rows (CE-2569). Neither membership definition needs a
comparison with a literal or a list of these values. The host had already
encoded the outcomes as integers and worked around 19 empty seeds by
inserting and dropping a row. A census after those rewrites would miss both
needs. Count the definitions helped by a fix separately from the operations
that a value can participate in. For a proposed extension, name the natural
program, the workaround, the common rule that would replace it and the
operations that must still decline.

### Three different types

Use `n: integer`, JavaScript and `fallback: false`. These results were
checked on `78007a989` (0.221.0). The letters refer to the
[December 7 examples](https://github.com/cortex-js/compute-engine/issues/638#issuecomment-7499132264).

| Program | What the compiler needs | Today |
| --- | --- | --- |
| `[0, True]`, `[1, [2]]` | A different type at each fixed position | Compile as unnamed records |
| `[If(n == 0, 0, True)]` | One position can hold either scalar | Declines at the conditional |
| `M = Map(i ↦ If(i < 2, 0, True), Range(1, n))` | Every position has the same union type | The engine gives `list<boolean \| integer>`. Compilation of M, Length(M) and At(M, 1) declines |
| A, `If(n == 0, 0, [1])` | One value with a scalar arm and a list arm | Declines at the conditional |
| C and D, replace the second zero by either zero or `[s[1]]`, or always by `[s[1]]` | The resulting list has a wider element type than the input | C declines at the conditional. D requires a scalar replacement even without a conditional |
| F, append either zero or `[i]` to an initially empty list | A stable accumulator of type `list<integer \| list<integer>>` | Cannot establish the seed's element type |

None of A, C, D or F requires unbounded depth. F never puts a previous
element inside a new node. This variation does:

```text
Fold((a: list<any>, i) ↦ ReplaceAt(a, 1, [At(a, 1)]), [0], Range(1, n))
```

At `n = 3` the interpreter gives `[[[[0]]]]`. Compilation declines at the
replacement. Each step adds a level. No finite number of attempts to widen
the accumulator to a deeper list type will settle it for all n.

### Experiment with scalar elements

In a disposable copy of `6c9ac3402`, I admitted scalar sums at list
construction and a one-source Map body, let the build region yield one,
allowed rank one in the sum verifier and target profile, compared outer
shapes in subtyping, and admitted selected Length and At paths. I reused
`atu` for selection. These experimental permissions were broader than a
safe implementation. No printer change was needed. The emitted loop allocated
one `new Array(count)` and stored the selected scalar directly at each index.
There was no tag, box or type test per element.

With `CE_IR_CHECKS=1` and fallback off, I compared against the interpreter
at `n = -2, 0, 1, 2, 3, 4, 12, 33`. I enumerated lazy results and compared
each scalar by `Object.is`, reading an absent selection as `undefined`.

| Body over Range(1, n) | Results that agreed | Still declined in this experiment |
| --- | --- | --- |
| `If(i < 2, 0, True)` | Map, Length, At at −1, 1, 2 and 4 (48 comparisons) | A variable index, a direct read of a short literal Map, IsMissing and Coalesce of a selection |
| `If(i == 1, "a", If(i == 2, 0, False))` | Map and Length (16 comparisons) | All four At forms |

For the first body, binding `At(M, 2)` to a local v and evaluating
`if v is boolean { 0 } else { v + 1 }` gave 1 and 0 at n = 0 and 3, as
interpreted (`Range(1, 0)` descends). The equivalent Apply still declined.
So did `Sum(M)` and unguarded addition, as required. These are feasibility
checks. They establish neither complete coverage nor a speedup.

### First extension and its acceptance criteria

1. **Keep the shape of the container separate from the arms.** Use
   `lane: 'sum', shape: [n], arms: …` for a list of scalar sums. In
   `ir.ts`, `withShape` already keeps the arms and `elementType` removes
   the outer length. Check lengths before comparing element arms. Retain
   the current fixed-position record path and homogeneous numeric paths.
   `typeToString` prints only the arms today and `lower-functions.ts`
   uses it in `laneKey`. Distinguish a scalar, a list and its length class
   before specializing a function. Drop any unproved element refinement.
2. **Admit moves explicitly.** In `lower.ts` and `lower-lists.ts`, admit
   List, Map, Length and single-position selection. Cover both unrolled
   and region builds, direct lazy reads and materialized lists. Preserve
   evaluation order and the count of effects. Permit an element to move
   through a local or a held argument and the existing explicit test.
   Keep `sumTest` in `lower-match.ts` restricted to scalar subjects.
   A test of the list must never narrow its elements.
3. **Keep two checks.** Replace blanket refusals in `value` and `b.check`
   only for the admitted operand positions. In `verify.ts` check the
   rank, arms, build result and index result independently, including
   after optimization. Reject a whole list as the operand of scalar
   `sum.*`. Limit the profile change to ordinary JavaScript in `index.ts`.
   Keep batches, host callbacks, union inputs, other targets and modes out.
4. **Preserve absence.** A read outside the list must not turn into zero,
   false or the other arm of a test. Reuse the JavaScript helper that
   returns `undefined`. Check both that spelling and numeric `NaN` at
   discharges. Carry possible absence through selection and moves. Decline
   narrowing of a possibly absent value until discharged or proved present.
   Test `IsMissing`, `Coalesce` and `AssertPresent` on each read path.
5. **Check the boundary.** Extend `compile-sum-values-ce2563.test.ts`,
   separating the list case from the tuple and record refusals. Compare
   all scalar arms, empty results, negative and variable indices, arrays
   returned through functions and two specializations of the same function.
   Keep arithmetic, sorting and reductions on untested elements declined.
   Compare emitted numeric code before and after. Measure compile time,
   throughput and allocation against homogeneous Map and an equivalent
   hand-written mixed array loop. Mixed arrays can lose numeric storage
   optimizations even with identical loop text.

### A list as one arm

Keep the outer sum scalar and retain the list's **full type** in one arm.
Today `sumArm` rejects a shape and `armsOf` constructs a scalar from its
lane. Simply accepting another kind would erase the element and length.
Start with a fixed-length flat numeric list. Use `Array.isArray` only for
an explicit test and only for a representation guaranteed to be a plain
array. Exclude tuples, typed arrays, records and competing list arms.
For a variable length, bind the length inside the selected branch from the
array itself. A length computed inside one branch cannot be referenced
outside it. Test returning A, then selecting and reading the list after
narrowing. This alone does not implement C, D or F.

For C and D, `lower-assignments.ts` must allow a value replacement and
join its type with the old element type. Build a fresh array when widening.
Writing a list into numeric storage can coerce it or change an aliased
input. For F, check Join and the Fold back edge against one invariant,
including the empty seed. Prefer a declared element type or a single
inference from the step followed by a checked second lowering. Decline
if it grows again. Repeatedly copying a growing accumulator costs quadratic
time. Measure that separately before proposing an in-place optimization.

### Unbounded depth

An Epsil probe on `78007a989` accepted these declarations without diagnostics:

```epsil
type alias tree = integer | list<type tree>
function wrap(a: tree) -> tree { [a] }
```

`wrap(wrap(0))` evaluated to `[[0]]`. Compilation declined at the parameter
of `wrap`. The integer arm permits more leaves than the reporter's zero.
This tests a declaration and construction, not recursive dispatch.

| Approach | Benefit | Cost or limit |
| --- | --- | --- |
| Declared recursive alias | One stable element type for the stack, with a known child type after narrowing | Intern a reference in the IR. Guard subtype, equality, formatting and function keys against cycles. Check each constructor and loop edge against that reference |
| Opaque cells restricted to immutable compiler-built values | Can move arbitrary depth without proving a recursive type | No precise child type on extraction. Needs its own rules for provenance, escape, missing values and permitted reads. A `list<any>` input supplies no such proof |
| Tagged variants | Distinguish two variants with the same representation | Adds allocation or a new host representation and conversion. The number/list distinction alone needs no tag |

Prefer the declared alias for a second experiment. Keep the recursive
reference folded as in [the type model](../TYPE-SYSTEM.md). Validate the
finite program at compile time, with no traversal of a tree per move.
Use the depth-growing fold above and a stack that combines two previous
children, keeps a sibling and returns the root. Check that older versions
remain unchanged and that code size is independent of depth. Compare with a
flat parent array and ask for a real unrank program to assess the cost of
the workaround. Compiling tree construction does not solve self-application
([#639](https://github.com/cortex-js/compute-engine/issues/639)).

## 13. Flat lists of scalar sums

The [contract](../COMPILATION-MODEL.md#a-value-of-a-type-known-only-when-the-code-runs)
and [IR notes](../../src/compute-engine/compilation/ir/README.md#sum-values)
describe the implementation. The regression tests use a one-source Map
both to make a list and to read it. They include the first experiment's
string case, an empty source, a variable index and explicit discharges
before narrowing. The interpreter infers a provisional numeric type for
some callback parameters. The bound sum must take precedence when the
callback explicitly tests an element.

On the change against `7afbf35e0`, the emitted JavaScript for M in
section 12 and for the same Map with 1 in place of True each had one
`new Array` and no type test. Length(M) had no allocation in its emitted
body, and At(M, 1) had one. The preamble and body were byte-identical
to the baseline for a numeric Map, a boolean Map, a Range read, a numeric
list literal and a numeric conditional. These are code observations only.
They do not measure storage inside the JavaScript engine.

In a local timing probe (`CE_IR_CHECKS=0 node --import tsx --input-type=module`
reading the probe on stdin, Node 26.13.0, source, precision 21, box lock,
load 4.7 on 18 cores), the median times in microseconds were:

| Program | Compile | Run with n = 10,000 |
| --- | ---: | ---: |
| M | 440 | 19.0 |
| M with 1 in place of True | 456 | 16.0 |
| Hand-written array loop | — | 7.7 |

Box the two expressions once, then time `compile(expr, { fallback: false })`
separately from `run({ n })`. For the control allocate `new Array(n)` and
write `i < 1 ? 0 : true` at each zero-based index. Check each entire array
against the expected values before timing. Rotate the starting program,
warm up three rounds and take nine rounds of 30 compiles or 500 runs per
program with `performance.now()`. The hand-written loop omits the compiled
entry checks, range setup and iteration budget. The difference between
the two compiled loops includes the cost of storing different values.
These figures describe one workload and do not establish a general
slowdown for mixed arrays.

## 14. Design for one list arm

Separate two changes so that the cost and the supported programs of each
are visible.

1. **Make, return and test A.** Add one kind to the arm table in section 3.
   Accept only a compiler-built, immutable flat numeric list of known width
   and plain array representation. Keep its full IR type in the arm.
   Preserve the outer rank, so an array arm adds no axis to the sum itself.
   Two array arms must agree on their element lane and width or have an
   existing homogeneous join. Otherwise decline. Keep a tuple, record,
   mutable array and input of unknown representation out. On an explicit
   test of a name, partition the arms by static subtype and disjointness
   first. Only then emit the array test when the partition needs it.
   Reuse the selected array without copying. A test that needs a scan
   of the elements declines. If widths must vary later, carry the length
   with the array and obtain it inside the selected arm. No branch-local
   length may escape into a specialization key.
2. **Move A through collections.** The new element type can live in
   `shape: [n]`. For C and D join the original element type with the
   replacement before emitting the update, retaining the original length.
   Preserve evaluation of the index and the replacement and the existing
   out-of-range behavior. Start with a copying update. For F specialize
   Join on an empty seed and one appended element. Lower the step with
   the declared invariant, or infer one from the append and lower once
   more. Check that both the seed and the result of the step fit it.
   Keep the changing outer length separate from the element invariant.
   An accumulator read as a number, or one whose depth increases on the
   second lowering, declines. Do not infer a recursive type by iteration.

First compare A, C, D and F to the interpreter, including a selection
followed by Length in the array arm. Include a read of the old list after
replacement, an empty iteration, an invalid index, and negative tests for
two indistinguishable array arms. A bare `list<any>` host input remains
outside the profile. The literal argument in C and D supplies much more
information than that declaration alone.

**Implementation.** A, C, D and F now compile. F uses a simpler proof
than repeated lowering. For a pure conditional independent of the prefix,
each iteration contributes exactly one element, so the compiler emits
the existing Map loop. This avoids copying a growing prefix and leaves
accumulator-dependent folds outside this extension. C and D use the
copying update. Numeric arms of equal width can widen from integer to
real. An explicit list test emits `Array.isArray`. A move emits no test.

## 15. Recursive alias experiment

A disposable Node prototype read the engine's type for `stack: list<tree>`
after the declaration in section 12. The element of the alias's list arm
was the same reference object as the alias itself. The prototype accepted
that one equation and checked a small MathJSON subset against it. It
generated a JavaScript loop independently of the production IR. It neither
compiled an arbitrary Epsil function nor added a compiler target.

The programs were `Fold((a, i) ↦ ReplaceAt(a, 1, child), seed, Range(1, n))`.
The check admitted an integer literal, the index i, a statically in-bounds
read of the old stack, or a list of admitted children. Each iteration
copied the outer stack and read all children from the previous version.

| Seed | Child | At n = 2 |
| --- | --- | --- |
| `[0]` | `[a[1]]` | `[[[0]]]` |
| `[0, 7]` | `[a[1], a[2]]` | `[[[0, 7], 7], 7]` |
| `[0, 7]` | `[a[1], a[2], i]` | `[[[0, 7, 1], 7, 2], 7]` |

All 21 comparisons with the engine agreed at n = −1, 0, 1, 2, 3, 7 and
16. With the same generated functions at n = 10,000, an iterative walk
down the first child measured depth 10,000 and both two-cell stacks
retained 7. Only the small cases were compared with the interpreter.
A boolean leaf, a boolean inside a list and position 3 of a two-cell
stack all declined during construction of the loop.

The useful result is a finite check for a growing value. Give a declared
alias one local identifier, compare references at the back edge and check
each constructor against one unfolding. This prototype assumed a fixed
stack width and an explicit invariant supplied to the checker. Integrating
it still requires handling aliases in IR equality, specialization and the
verifier, and settling how a real program supplies the invariant. The
next test should use a varying-width stack and a complete unrank operation
before deciding whether the extra machinery justifies a production change.

## 16. Unranking an ordered full binary tree (835de35f1)

The [reporter's representation](https://github.com/cortex-js/compute-engine/issues/638#issuecomment-7499132264)
is a zero leaf or a list of children. This experiment supplies an unranking
algorithm and ordering. The reporter did not supply their implementation.

### A complete program

Take n internal nodes and a valid zero-based rank r among the Catalan(n)
trees. Encode preorder by 0 for a leaf and 1 for a branch, with 0 before
1 in lexicographic order. For n = 2, ranks 0 and 1 give `[0,[0,0]]` and
`[[0,0],0]`. The following pseudocode describes the MathJSON tested.

```text
state = [n, r]
for i from 2n + 1 down to 1:
    [a, k, ...w] = state
    leaves = 1 if a == 0 else 0 if i == 2a + 1 else
             Choose(i - 2, a) - Choose(i - 2, a - 1)
    state = [a, k, 0, ...w] if k < leaves else [a - 1, k - leaves, 1, ...w]
word = Rest(Rest(state))
```

Here a counts remaining branches and leaves counts valid completions
starting with a leaf. Prepending the chosen bit puts the last subtree
first. Current JavaScript compiles this Fold over Range in ordinary and
bigint modes with fallback off. The second Fold builds the tree.

```text
type alias tree = integer<0..0> | list<type tree>
step(st: list<tree>, b) =
    If(b == 0, Join([0], st),
       Join([[AssertPresent(At(st, 1)), AssertPresent(At(st, 2))]],
            Rest(Rest(st))))
root = At(Fold(step, [], word), 1)
```

The first two stack cells become the left and right children. The stack
grows or shrinks by one. The engine evaluates the complete expression.
At the time of the experiment compilation declined at the empty seed of Reduce.
The callback's first parameter retains the recursive reference. With the
zero refinement the inferred result can be wider than the parameter.
Check each constructor against that parameter instead of assuming the
inferred result proves the invariant. Keep the list arm unshaped. The
constructor supplies two children. See CE-2984 for the shaped spelling.

### What the prototype proved

A disposable JavaScript emitter read the boxed callback signature and
canonical body. It checked the zero arm and the reference back to the
same alias, then admitted zero, lists of checked children and explicitly
present stack reads. It checked the two Join forms against a stack of
those cells. No value inspection is needed to distinguish a leaf from a
branch during construction. The traversal bit directs the step.

- Both copying and private stack versions and a flat parent array decoded
  back to trees agreed with all 2,056 trees through n = 8, independently
  enumerated by splitting n − 1 between the two children and sorting by
  preorder. The complete interpreted expression agreed on all 197 through
  n = 6. The zero refinement and a broader integer leaf both worked.
- At each n from 9 through 29, six ranks (first two, one third, middle,
  last two) round-tripped through exact integer ranking. At n = 30, 32,
  40, 64 and 100 the same check passed with the bigint encoder. Only its
  zero and one bits were converted to numbers for the separate decoder.
- The checker rejected a nonzero leaf, a nonzero child, a boolean child,
  an unchecked read, addition and a tuple. The harness checked stack
  underflow and required a single final root for valid traversal words.
- The same private stack loop decoded left and right chains of depth
  10,000. These were synthetic words, without ranking or interpretation.
  The peak widths were 10,001 and 2. Summing the new stack lengths gives
  100,020,001 and 30,001 output cells for a copying implementation,
  excluding temporaries. A private stack pushes 20,001 times in either
  case. These are counts, not timings. The numeric Fold also copies a
  growing word, so optimizing the decoder alone cannot make the whole
  program linear.

### A variable number of children

The same preorder words encode ordered trees with n edges. Read a run of
k ones followed by a zero as a node with k children. For example, 11000
gives degrees 2, 0, 0 and the tree `[0,0]`. On the already reversed word,
a numeric Fold appends 0 for a zero bit and increments the last entry
with ReplaceAt for a one bit. This Fold also compiles on current JavaScript.

Keep the same stack declaration and leaf case. For a positive degree b
the step is `Join([Take(st, b)], Drop(st, b))`. The prefix itself becomes
the node. The emitter needed a rule for a prefix of a stack of trees as
a tree and the matching suffix as a stack. Both use the same reference.
The experiment assumes valid degrees from the encoder. General Take and
Drop must preserve their semantics on any input.

Both generated loops agreed with a separate recursive preorder reader
on all 2,056 ordered trees through eight edges. The complete interpreted
expression agreed on all 197 through six edges. Both families therefore
exercise the same recursive constructor with different arities.

### Recommendation

Use the compiled word plus a host stack as the immediate workaround. A
parent array adds a conversion when the host needs nested output. For
a compiler experiment, carry one folded reference per declared alias,
separate from the changing stack length. Check the seed and each update
against it and keep reads subject to the existing presence rules. Start
with immutable updates. A private stack is sound only when the prefix
cannot escape and both children are read before either is removed.

The prototype generated only the decoder outside the production IR.
Try the two programs through the real IR next. Use the callback argument
to type the empty seed, keep the alias folded through specialization and
verify each loop edge. Require a common implementation for both programs.
Neither needs arbitrary heterogeneous host inputs, implicit run-time
type tests or recursive function calls.

## 17. CE types as evidence in the IR

**Recommendation.** Keep the CE type on a value when a later operation
needs a fact its representation loses. Start with existing sum values.
Use the type system to answer semantic questions and the IR to check
physical compatibility. The experiments below used isolated checkouts
of `a901c106f`. They changed no shipping behavior.

### Audit

The spelling matters. In the baseline IR directory, a textual count of
TypeScript occurrences followed by an opening parenthesis found 109
`isSubtype` and 9 `typesOverlap` occurrences from CE, alongside 33
`isSubType`, 94 `isSubLane`, 25 `sameShape` and 12 `joinType`. These
include definitions and comments. They measure the extent of the audit,
not the number of redundant checks.

| Where | Question | Disposition |
| --- | --- | --- |
| `lower-context.ts:scalarSumOf` and `lower-functions.ts:resultSum` | Which CE union members share a JavaScript representation? | Use one projection with an explicit policy for list arms. CE decides subtyping. The target decides which kinds it can distinguish. |
| `lower.ts:value`, `lower-functions.ts:held`, `lower-match.ts:sumTest` | Which static type was established for this value? | Consolidate the per-value `sumProven` table with `IRType.proven`. Record a fact at the producer. A use narrowed on one path cannot strengthen a shared definition. |
| `lower-match.ts:engineTypeOf` and `valueTypeOf`, `lower-records.ts:laneProves` and `listProves` | Can we recover the interpreter's type from a lane? | Prefer retained evidence. Keep conservative fallbacks. A tuple and a list can have the same layout. A double can stand for an interpreter value outside the reals. |
| `lower-functions.ts:checkUnionArgument`, `provenKey` and checks of the unascribed body | Can a call use this specialization? | Keep CE subtype checks, reject unknown evidence, and key on facts used by generated code. A return annotation can impose a runtime obligation. |
| `ir.ts:isSubType`, `sameFields`, `joinType`, `withShape` | Can an instruction use this value unchanged? | Retain representation checks. A lane, record layout, mutable storage, a specific length variable and a carried length are compiler facts. CE type equality cannot substitute for them. |
| `lower-lists.ts:reduceBy`, `verify.ts` | Is a list still valid after a loop step? | Check the seed and updates against the callback argument with CE. Check the length value, element representation and presence independently in the IR. |

A resolved declaration is an input to code generation. Rechecking the
legality of recursion would duplicate frontend work. A walk that follows
a reference still has to terminate. In this experiment it was sufficient
to retain the reference, delegate subtype questions to CE and compare
reference identity conservatively inside one compilation. This is not
a general equivalence test for two aliases.

### Two prototypes

The selective version used `IRType.proven` and removed `sumProven`. It
combined the scalar and fixed-list union projections. It added a JavaScript
lane for moving an immutable value with a known CE type whose internal
structure the current operation does not need. No second recursive type
graph, printer, host callback or tree-specific operator was needed.

For the two section 16 programs, the callback argument gives the stack
type S and its element T. The existing subtype predicate proves
`list<never> <: S` and `S <: T`. The latter permits a stack prefix to
become one child value. A list constructor checks its individual operands
against T. This matters for `integer<0..0> | list<type tree>`. Each zero
satisfies T, while the inferred type of `[0,0]`, `vector<integer^2>`,
has lost the refinement. Neither callback's inferred result alone proves
S. A wider inferred type is inconclusive. It does not invalidate the
program or justify trusting the result without checking the constructors.

The experiment propagated the expected type to literals through blocks,
conditional arms and joins. Existing lowering handled At, AssertPresent,
Rest, Take, Drop, Join, If and the loop. The verifier checked constructed
elements. The JavaScript printer used its existing arrays and control flow.
With `CE_IR_CHECKS=1` and fallback disabled, each compiled program agreed
with 2,056 enumerated trees and 197 interpreter runs. Neither body emitted
`typeof`, `Array.isArray` or `instanceof`. Fourteen negative controls
declined, including a nonzero leaf, a tuple, an unchecked read, arithmetic
on a tree, an untrusted stack input and the other targets or modes.

The eager variant also recorded the source type on newly produced values
at the expression boundary. This extra field was observational. It did
not count as proof. Counting final IR parameters and instruction outputs
in all regions after optimization gave the following coverage.

| Program | IR values | With source type | With selective evidence |
| --- | ---: | ---: | ---: |
| Numeric plot | 5 | 5 | 0 |
| Scalar choice | 5 | 5 | 1 |
| Map of choices | 13 | 8 | 2 |
| Rank to traversal word | 95 | 38 | 0 |
| Binary tree | 142 | 37 | 24 |
| Ordered tree | 170 | 36 | 19 |

The columns can overlap. Lowering creates counters, lengths and temporary
values, and optimization can replace a value. A source type on every
expression still leaves many IR values without a source. Assigning them
invented types would obscure the distinction between evidence and layout.

### Limits of the experiment

The selective patch changed eight IR files (+98/−72 before production
formatting and tests). It is a feasibility result. It uses a scoped table
keyed by expression for expected list types. A production implementation
should pass expectations per use and include them in reuse decisions when
one expression is shared between contexts. A fact must survive a merge
only if every incoming value proves it. Presence, alias identity across
specializations, escapes and host boundaries need dedicated checks.
The prototype admits a narrow set of constructors and keeps copying
updates. It proves neither unrestricted recursive functions nor general
union dispatch. A production version should test updates to shared stacks
and the cost of copies separately.

### Measurements and decision

The stock harness's 17 cases and eight additional sum programs gave
identical SHA-256 digests for the emitted preamble and body on all three
checkouts. The extra programs were a scalar choice, a Map of choices,
A, C, D and F from section 12, an explicit list test of A and a read of C
followed by a list test. The baseline declined both complete tree builders.
There is no compiled baseline time for those two programs.

| Warm compilation | Baseline | Selective | Eager |
| --- | ---: | ---: | ---: |
| Median of ratios across 17 stock cases | 1.000 | 1.006 | 1.023 |
| Median of ratios across 8 sum cases | 1.000 | 1.002 | 1.009 |
| Median of ratios across all 25 | 1.000 | 1.005 | 1.021 |
| Shared functions, depth 4 (ms) | 2.893 | 2.927 | 3.228 |
| Shared functions, depth 7 (ms) | 5.577 | 5.589 | 6.543 |

Node 26.13.0, Apple M5 Max, TypeScript source via tsx, machine precision,
same dependencies. Ran `node --import tsx benchmarks/compilation-cost.mjs . --check`
and `RUNS=7 ITERATIONS=20 node --expose-gc --import tsx benchmarks/compilation-cost.mjs .`.
The additional driver used `node --expose-gc --import tsx check-sums.mjs`
with seven trials of 40 compiles of the same boxed expressions. Both
warmed five calls per trial and checked results outside the timer. Each
round ran separate processes in order BSE, SEB, EBS (baseline, selective,
eager). For each case take the median of the three process medians, then
divide by the corresponding baseline. These measure compilation alone.

Load averages were 23.3 / 17.5 / 10.8 at lock acquisition after another
suite and 8.0 / 13.6 / 10.0 at release after the tests. No Jest workers
were detected during the timing checks. A CPU sample during the first
round was 88% idle. The selective median over all cases varied from
0.998 to 1.013 across rounds. Small differences are inconclusive. The
eager cost on shared functions was consistent. At depth seven its three
process medians were 6.52–6.56 ms against 5.54–5.63 ms on the baseline.
This comparison combines the cost of querying the type and storing it.

Both versions passed typechecking. The selective version passed the
dependency check, 26 core suites and 22 targeted compiler suites
(7,524 tests passed, 14 skipped, 1,351 snapshots unchanged). Lint gave
two existing warnings in untouched files.

**First production change.** The compiler now keeps sum evidence in
`IRType.proven`. A single projection, `declaredSum()`, distinguishes
scalar declarations from function results that can include a fixed
numeric list. The 25 emission checks above matched the pre-change output
at `4e75cfd15`.

**Second production change.** The expected CE type travels with each
use of a list constructor. The memo checks type identity before reusing
a value. This replaces the temporary map for empty literals and covers
typed fold steps, block results, conditional arms and joins. A shared
empty literal can fill two tuple positions with different element types.
The expectation alone proves nothing about a nonempty value.

## 18. Immutable recursive values in production

The JavaScript compiler now handles both section 16 builders with the
same fold lowering. The CE type system validates the alias and proves
containment. The IR keeps the alias reference on each held value, tracks
the stack length independently and checks presence before construction.
The verifier checks every list element and loop edge. A shared empty
seed retains the identity of its alias through optimization.

With fallback disabled and IR checks enabled, the two builders matched
4,112 enumerated trees and 394 interpreter evaluations. Neither emitted a
type test. The 25 existing emission checks matched `a4c2b19e2`.

At this stage each update still copied the stack. Recursive functions
and arbitrary recursive host inputs remain separate questions.

## 19. Fixed prefix replacement

The numeric encoder in section 16 replaces two cells with three. The
binary decoder replaces zero cells with one or two cells with one.
Both now use the same private array optimization in JavaScript. The
printer checks every use of the old stack after the passes. A previous
stack kept as a child, a shared slice or a variable count keeps the
immutable implementation (IR README, "Fixed prefix updates").

On 2026-12-14 the two builders agreed with independent enumeration for
4,112 trees. In 5,120 generated numeric cases, enabling the optimization
gave the same results as disabling it. The variable-arity decoder emitted
identical code in the two runs. Its numeric encoder benefited too.

Median microseconds per call, using the same final IR printed with and
without prefix updates, from source at `3f41dfb9f` plus this change.

| Input | Ordinary | Private |
| --- | ---: | ---: |
| Binary chain, 4,096 branches, peak width 4,097 | 28,945 | 68.6 |
| Binary chain, 4,096 branches, peak width 2 | 93.2 | 62.7 |
| Balanced binary, 4,095 branches | 155.4 | 59.4 |
| Ordered star, 4,096 children (unchanged control) | 9,957 | 9,977 |
| Complete binary unranking, n = 29 | 9.30 | 4.24 |
| Complete ordered unranking, n = 29 | 10.00 | 6.16 |

The first four rows only decode synthetic words. The last two average a
batch of 32 ranks from first to last, with the degree conversion for
ordered trees. Each variant ran through the stored JavaScript loader in
strict mode. Compilation, loading and checks were outside the timer.
Four warmups, batches doubled to 5 ms or 65,536 calls, nine alternating
samples. Node 26.13.0 arm64 on an Apple M5 Max, CE precision 21. The box
lock covered the run, with load 3.3/6.3/6.0 to 3.5/6.3/6.0 on 18 cores.

## 20. Grouping children with a signed count

For the ordered decoder the step `Join([Take(s,d)], Drop(s,d))` now
copies each child into its node once. The printer proves both slices
partition the same stack at the same count. The existing Take loop pops
a prefix or reads a suffix. Negative counts can leave unused slots at
the low end of the reversed array. The next push compacts the live suffix
when those slots outnumber it. The variable case excludes additional
indexed reads and fixed nonzero drops. See the IR README, "Grouping a
variable number of children".

Both programs matched all 4,112 enumerated trees through size eight. An
independent stack checked every word through length seven over the five
integers from −2 to 2, once with zero pushing a leaf and once with zero
grouping an empty list (195,312 comparisons). Negative and oversized
counts, order after compaction and stored code have regression tests.

Median microseconds per call on 2026-12-14. The baseline is the stored
code from `40e0da989`, including the fixed prefix optimization. Both
versions ran in the same process with the loader and timing procedure
of section 19. Box lock load 10.5/8.0/6.3 to 10.4/8.0/6.3 on 18 cores.
A run concurrent with browser tests was discarded.

| Input | Fixed only | Paired slices |
| --- | ---: | ---: |
| Ordered star, 256 children | 34.71 | 1.29 |
| Ordered star, 1,024 children | 512.14 | 5.01 |
| Ordered star, 4,096 children | 8,411.46 | 19.27 |
| 4,096 leaves then 4,096 counts of −1 | 37,117.92 | 68.28 |
| Ordered chain, 4,096 single-child nodes | 57.72 | 62.33 |
| Narrow binary chain, 4,096 branches (control) | 67.58 | 67.63 |
| Complete ordered unranking, n = 29 | 5.90 | 5.55 |

The single-child chain keeps only one stack cell. There is little copying
to save and the extra bookkeeping costs about 8% on this input. Assigning
the array length on each step was considerably slower. Consuming the cells
in Take also avoids a second loop. Complete ordered unranking still copies
a growing list during conversion of the traversal word to degrees.
