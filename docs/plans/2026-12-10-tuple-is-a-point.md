# A tuple is a point: no function maps over it

**Status: APPROVED by the user on 2026-12-10, with the decisions of section
8. The work is done and on `main`: step 1
(`02b072b97cd31c0fbbcb459a8a6ffeb10d8fa61a`), the branches of `±` as a list
(D3, `2edacea3332cd65777321389aa3154424ba8ea10`), and the rule of section 2
(section 7, "Step 2 implemented").** A follow-up
of CE-1983 (`2026-11-29-tuple-as-value.md`), which is on `main` and not
released.

## 1. The problem

CE-1983 made a tuple a value that is not a collection. It kept one collection
behavior: a function that maps element by element maps over the components of
a tuple (item 4 of that plan, from section 2b of the parameter-binding model).
The engine therefore reads a tuple in two ways. On `main`
(`50035027d34e55eebb95ff8c6517588c0f04dbd3`):

| Expression         | Value                               | A mapped container would give |
| ------------------ | ----------------------------------- | ----------------------------- |
| `Sin((1, 2))`      | `(Sin(1), Sin(2))`                  | the same                      |
| `2·(1, 2)`         | `(2, 4)`                            | the same                      |
| `(1, 2) + (3, 4)`  | `(4, 6)`                            | the same                      |
| `(1, 2) + 1`       | error `incompatible-type`           | `(2, 3)`                      |
| `(1, 2)·(3, 4)`    | error `no-product-between-points`   | `(3, 8)`                      |
| `Abs((3, 4))`      | `5`                                 | `(3, 4)`                      |
| `Sin(("a", 2))`    | a tuple that holds an error         |                               |
| `Sin` of a dictionary, of a set | error `incompatible-type` |                              |

Arithmetic and `Abs` read a tuple as a point: one value, with the operations
of a vector. The unary element-wise functions read it as a container. No
other value that is not a list is mapped: a record, a dictionary and a set
are refused. Nothing separates a tuple from a record here.

The cost in the code is the tuple arm of the tests that admit an operand at a
scalar position (`typeCouldBeCollection`, `typeCouldBeUnkeyedCollection`,
`typeCouldBeNumericTuple` in `collection-utils.ts`), the exclusions beside
them, the set `TUPLE_NORM_HEADS = {Abs, Hypot}` that keeps two operators out
of the mapping, and the typing of a mapped tuple.

## 2. The rule

1. **A tuple is one value at every parameter.** `broadcastable<T>` maps a
   list, a tensor or a lazy collection, and nothing else. A tuple is bound
   whole, and it must be a `T`.
2. **An operator accepts a tuple only when its signature names it.** The
   parameter of `Sin` is a number, so `Sin((1, 2))` is `incompatible-type`,
   as `Sin` of a dictionary is. The parameter of `Abs` and of `Hypot` names
   `tuple`: `Abs((3, 4))` is `5` because the tuple is a `T`, bound whole, and
   the handler gives its norm. `Abs([(3, 4), (6, 8)])` is `[5, 10]` by the
   ordinary mapping of a list.
3. **Point arithmetic is unchanged**
   (`2026-07-07-tuple-point-semantics.md`): `−P`, `P + Q`, `P − Q`, `k·P`,
   `P/k`, and the errors of `P + 1` and `P·Q`. These operators take `value`
   operands and their handlers read the point.
4. **Component reads are unchanged**: `At`, `First`, `Second`, `Third`,
   `Last`, `.x`, `.y`, `.z`, and `ListFrom` to get a list.

## 3. What it breaks

- An element-wise function of a point: `Sin(P)`, `Sqrt(P)`, `Round(P)`,
  `Floor(P)`, `Power(P, 2)`, `Mod(P, 2)`, `Conjugate(P)`. Write the
  components (`(Round(P.x), Round(P.y))`), or map over a list
  (`TupleFrom(Round(ListFrom(P)))`).
- A parameter declared `broadcastable<real>` applied to a point. A parameter
  with no declared type keeps working: `(x ↦ 2x)((1, 2))` binds the point
  whole and is `(2, 4)` by point arithmetic.
- A tuple beside a list at such a function (`Power((1, 2), [3, 4])`), which
  is a list of mapped points today.

## 4. The signature of `Abs` and `Hypot`

On 2026-12-10 the signatures were changed alone, to
`broadcastable<complex | infinity | quantity | tuple>` and
`broadcastable<real | infinity | tuple>`. Every value over a tuple was kept,
and 35 tests failed for one reason: three readers of a parameter type ask
"is this parameter a number" and saw a tuple arm.

- The inference of a free name typed `x` in `|x|` as
  `complex | infinity | tuple`; `D(|x|, x)` then stayed unevaluated where it
  was `Sign(x)` (20 tests, with limits and integrals).
- The validation of an operand at a mapping parameter accepted
  `Abs` of a `list<string>` (6 tests).
- The typing of an absent cell and one message (5 tests).

The engine already has the answer for an arm that an operator accepts beside
its numbers: the kind arms (`withoutKindArms`, `src/common/type/utils.ts`).
The parameter of `Abs` names `quantity`, and those readers drop that arm, so
a free `x` in `|x|` is not inferred to be a quantity. The proposal is that
the same readers drop a `tuple` arm in the same way: one rule ("the numeric
readers of a parameter ignore its arms that are not numbers"), not an
exception at each site. This is measured in section 6, step 1.

## 5. Evidence

- **Corpus.** In Tycho's two corpora of Desmos documents (688 documents,
  6,596 distinct expressions), an element-wise function is applied to an
  operand typed as a tuple once: `Mod(0.2, (t, 1))` in `neyret/swbn9rmwz9`.
  None is applied to a list of points. The count does not see a point behind
  an untyped symbol, and Desmos documents cannot show the demand for a form
  that Desmos does not have.
- **The tests refuse a tuple today only by measurement.** With the tuple arm
  removed from the two collection tests and nothing else changed, 298 tests
  failed; most of them are `Abs`, `Hypot` and point arithmetic, which this
  rule keeps.

## 6. Measurement

In a worktree, one full suite per step:

1. The signatures of `Abs` and `Hypot` name `tuple`, the numeric readers of
   section 4 drop a tuple arm, and the set `TUPLE_NORM_HEADS` and the tuple
   lane of validation are removed where the signature replaces them.
   Expected: no value changes.
2. Rule 1 and rule 2: no other scalar position admits a tuple. The failures
   are sorted into the values that section 3 names, and the others.

## 7. Result (2026-12-10, on `50035027d34e55eebb95ff8c6517588c0f04dbd3`)

**Step 1 holds.** 10 files, +122/−56. One helper states the rule,
`numericPartOfParameter(t, kinds)` in `src/common/type/utils.ts` (a parameter
type without its kind arms and its tuple arms), with `isNumericParameter`
beside it; the readers of section 4 call it. `TUPLE_NORM_HEADS` is deleted:
`parameterNamesTupleBesideNumbers` (`broadcast-lift-type.ts`) reads the
signature, and it counts a `tuple` arm only beside numbers, so the color
operators (`color | string | tuple`) are not norm operators. No value and no
type of a library operator changes; the expected type of `Abs` in an
`incompatible-type` error now ends in `| tuple`. The rule holds for every
signature, so a user operator declared `(real | tuple) -> real` changes as
the CHANGELOG says: an absent operand is `Missing` where it was an error,
and a free name at the parameter is inferred `real`. This step is on `main`.

**Step 2 refuses what section 3 names and keeps what section 2 keeps**, by
the probe: point arithmetic, `Abs` and `Hypot`, component reads,
`(x ↦ 2x)((1, 2))`, a parameter typed `tuple<…>` or
`broadcastable<tuple<…>>`, every list case, and the compiled point sums. The
full suite has 442 failures in 61 files. The classes are estimates by file:

| Class | About | What |
| ----- | ----- | ---- |
| A value section 3 names | 210 | `Sin`, `Cos`, `Exp`, `Power`, `Sqrt`, `Round`, `Floor`, `Mod` of a point; a `broadcastable<number>` user parameter applied to a point |
| The measurement code is unfinished | 95 | a list of points at an element-wise function changes value but keeps a numeric static type |
| Compiled code | 55 | the same programs, declined with `static-type-error`; no kernel of point arithmetic stopped compiling |
| Types and messages only | 55 | the open form loses its `tuple` arm |
| A kept behavior broke | 23 | below |

The step 2 code disables the mapping and does not delete it. The code that
the rule makes dead is about 400 source lines (`tupleBroadcastCells`,
`declaredScalarTupleType`, `liftedTupleArityMismatch`, the
`broadcastsOverTuples` branches of `broadcast-lift-type.ts`, and others).

**Obstacles.**

1. **The branches of `±`.** With the parse option `plusMinus: 'branches'`,
   `PlusMinus(p, q)` evaluates to the tuple `(p − q, p + q)`, and the
   documented behavior relies on the mapping: `2^{\pm 1}` and
   `\cos(a \pm b)` are tuples. The same choice already gives a documented
   wart: `(a \pm b) + c` is an `incompatible-type` error, because a tuple
   plus a number is. The branches need a value of their own, or a list
   (D3).
2. **One corpus document.** In `neyret/ra1p9naofs`, the assignment
   `r := p ↦ … l(f(p))` becomes an invalid function. The cause is not
   isolated. It must be fixed before the rule lands.
3. **Logic over a tuple.** `Not((p, q))` and `And(tuple, list)` map too, and
   one compile test uses them (`ir-at-mask`). The rule refuses them; section
   3 did not name them.
4. **Defects of the measurement code**, to fix in the real change: the list
   arm of the typing of a user call, `count` of a point sum, a read of a
   `PointList`, and three routes that the refusal does not reach yet (a
   function literal applied directly, a tuple beside a list at a user
   parameter, a tuple cell of a list).

**Work to finish.** Step 2: about 6 source files, about 440 test expectations
in about 55 files, no snapshot, the broadcast and parameter-binding models,
`docs/COMPILATION-MODEL.md`, the plan of CE-1983, and the cortexjs.io pages.

**Step 2 implemented.** The
rule holds on every route: a tuple at a `broadcastable<T>` parameter whose
`T` cannot hold a tuple, or at a scalar parameter, is `incompatible-type`.
The refusal happens when the call is boxed for a tuple literal or a tuple of
declared type, and when it is evaluated for a tuple of inferred type; sync
and async evaluation agree. Logic over a tuple is refused (D4). The mapping
code is deleted (`tupleBroadcastCells`, `declaredScalarTupleType`,
`liftedTupleArityMismatch`, `tupleComponentCells`, the `broadcastsOverTuples`
branches of `broadcast-lift-type.ts`, `literalTupleMaps`, and others): the
source diff is about +920/−1570 lines in 23 files. Compiled code declines a
refused program with `static-type-error`; no kernel of point arithmetic, of
`Abs` or of `Hypot` stopped compiling. Obstacle 2 is gone:
`census-head-new-declines` passes. Obstacles 3 and 4 are fixed. A list of
points at an element-wise function keeps a numeric static type, and its
cells are errors when it is evaluated (the convention of
`docs/ERROR-MODEL.md`: a type describes the values that succeed).

## 8. Decisions (user, 2026-12-10)

- D1. **The signatures of `Abs` and `Hypot` name `tuple` (step 1).** Done:
  it changes no value of a library operator and is right under either model.
- D2. **The rule of section 2 is adopted.** No function maps over a tuple.
- D3. **The branches of `±` are a list.** `PlusMinus(p, q)` evaluates to the
  list `[p − q, p + q]`, so every operation maps over the branches and
  `(a \pm b) + c` is `[a − b + c, a + b + c]`.
- D4. **Logic over a tuple is refused** as the rule says: `Not((p, q))` and
  `And` of a tuple are `incompatible-type`.
- D5. The change ships in the breaking release of CE-1983 (not released when
  this was decided).
