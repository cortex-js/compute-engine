# Exact values under `N()`: bind them, or record where they came from?

Status: review complete, waits for the user's decision. No change to the source.
Measured at `b93eefbc06ae49ef1836f9e5bff9aa2f08e5111d`.

## Recommendation

Keep the rule of 2026-09-30: under `N()`, `Floor`, a comparison and the other functions
that jump read an exact operand exactly. Change how a function call keeps it. Today a
parameter holds a float, and the call records the expression that the float came from.
**Bind the exact value to the parameter instead, and round a value when it is stored if it
has more than about 100 digits or is not a number literal.**

In the prototype this repairs nine ordinary programs, is not slower, and leaves about 420
lines of code (without doc comments) with no use. It is not ready to merge: 33 tests of
119,582 fail, and one group of them shows a real gap (below).

## The question

The rule itself is needed. With the default precision of 21 digits, 3 times the float of 1/3
is 0.999…, so `floor(3x)` at 1/3 would be 0. Fractions such as thirds are enough; no
factorial is necessary.

The first proposal of this review was to stop the guarantee at a list that goes through a
function. **It is rejected.** With that part disabled, `f(xs) = floor(3*xs)` at
`[1/3, 2/3, 1]` gives `[0,2,3]`.

The present design also fails on such programs: five are in `issues/CE-5384.md`. Each route from
an argument to a jump needs its own code to find the recorded expression, and these routes
have none.

## Experiments

A worktree had a switch for each part of the mechanism. Three measures were used:

- **Programs**: 37 short Epsil programs with thirds, at two precisions. The value under
  `N()` must be the numeric value of `evaluate()`. 74 cases.
- **Tests**: 222 test files about exactness, 18,441 tests.
- **Full suite**: the final prototype only, without the nightly tests.

| Variant | Wrong programs | Failed tests |
| --- | ---: | ---: |
| Today | 9 of 74 | 0 of 18,441 |
| Today, with `isSameWritten()` corrected for lists | 8 of 74 | not run |
| No record of arguments, nothing in its place | not counted | 190 of 18,441 |
| Exact binding, first version | 0 of 74 | 19 of 18,441 |
| Exact binding, constants rounded when stored | 0 of 74 | 33 of 119,582 (full suite) |

Each other part was disabled alone, with the present design:

| Part | Failed tests | A program of the 74 that changes |
| --- | ---: | --- |
| Record of the operands before a later operand writes a variable | 90 | none |
| Exact source of a number in the cells of a comparison | 47 | none |
| Exact search (`Element`, `Count`, `IndexOf`) | 39 | `f(xs) = contains(3*xs, 1)` |
| Exact argument put in a returned lazy list | 6 | `map(k => floor(k*p), 1..200)` |
| Exact elements of a selection | 4 | none |
| Exact source of an assigned local | 3 | `let y = p; g(y)` |

"None" means none of these programs. It does not show that no ordinary program exists.

## Cost

Median of seven runs in milliseconds, default precision. The range is over two runs of the
whole set. These are for the first version of the prototype, before constants were rounded.

| Program | Today | Exact binding, 100 digits |
| --- | ---: | ---: |
| `4z(1 − z)`, 18 steps | 9.6–13.1 | 7.6–7.7 |
| `4z(1 − z)`, 200 steps | 18.8–23.9 | 17.4–17.5 |
| Newton for a square root, 30 steps | 7.4–10.9 | 6.2–6.4 |
| Euler, 300 steps | 77–94 | 17.5–18.3 |
| Mean of 2,000 fractions | 29.6–35.8 | 29.3–29.8 |
| `f(k/7)` for 1,000 values | 164–211 | 161–166 |

One program was slower in single measurements: the sum of a stored list `p^k`, `k` to 600,
took 52 ms in place of 24 ms.

Precision is better where it was compared with a reference value:

| Program                            | Reference                | Today                     | Prototype                 |
| ---------------------------------- | ------------------------ | ------------------------- | ------------------------- |
| `4z(1 − z)`, 18 steps from 1/3     | `0.99897909470189463822` | `0.998979094701894632303` | `0.99897909470189463821`  |
| Sum of `(8/7)^k`, `k` from 1 to 600 | `4.99181145838972451422·10³⁵` | `4.99181145838972450682·10³⁵` | `4.99181145838972451422·10³⁵` |

**Rounding a stored constant is necessary.** Without it, `z = cos(z) + z/2` nests one more
`cos` at each step: 60 steps took 8.7 s in place of 37 ms, and 15 steps of Newton did not end
in the time allowed.

## What the prototype does not do yet

1. **A rounded value is not marked.** With an assumption about `x + z`, a rounded argument now
   decides `x + z < c` as `True`, where the answer must stay undecided. Three tests show it. The
   records gave this information. A value that is rounded when it is bound needs a mark.
   This is the first thing to design, because the answer is wrong and not only less precise.
2. **An argument that is a constant loses its exact form** when the function has several
   statements: `tanh(q)` near 1, or a predicate near a tie. An argument could keep it, because
   only an assignment or a recursion can nest it.
3. **Large exact values are rounded too early**: a residue of an integer of 602 digits, a
   nearly singular matrix, the mean of a range. The limit must be larger for an integer, and
   a range and a matrix must be bound exactly.
4. **Three tests require a float in a returned list** whose elements are powers up to 2,000, to
   limit the cost. A returned list needs its own limit.
5. **One new loss**: `let y = pi*p; floor(y/pi*3)` at 1/3 gives 0, and gives 1 today. It follows
   from rounding a stored constant.

The other failures were not studied one by one.

## Options

| | Users | Code |
| --- | --- | --- |
| **1. Local repair**: record the argument on each missing route | The five programs work. The next route fails in the same way | Grows. Closed issues with this subject added about 3,800 net lines of source from 22 to 27 December |
| **2. Exact binding** (recommended) | The five programs work, without code for each route. Item 5 is lost | About 420 lines (677 with doc comments) have no more use, before what items 1 to 4 add |
| **3. Simpler rule**: the guarantee stops at a function call | `f(x) = floor(3x)` at 1/3 gives 0 | Removes the most. Rejected: ordinary programs are wrong |
| **4. Evaluate exactly, then round** | Correct | Rejected on 2026-09-30: 80 ms against 5 ms for a sum of 1,000 terms |

## A second, separate question

The record of the operands before a later write (`OperandRecord`, about 220 lines) protects
programs such as `Mod(x, (x := 7; 1))` near a jump. Its tests are crafted, and no program of
the 74 needs it. Without it, the approximation is used near the jump. Recommended: decide
after option 2, because option 2 already removes the part of it that marks arguments.

## Stages, if option 2 is approved

| Stage | Work | Stop when |
| --- | --- | --- |
| 0 | Add the 37 programs as a test, with the known wrong ones listed | |
| 1 | Design the mark of a rounded value (item 1) | it needs a record for each route again |
| 2 | Bind exact arguments, with items 2 to 4. Keep the records beside it | a benchmark is more than 3% slower |
| 3 | Remove the records and what only they use | |

CE-5209, CE-5211 and CE-5269 are to be measured again after stage 2. They were not run with
the prototype. Do not repair them one by one before the decision.
