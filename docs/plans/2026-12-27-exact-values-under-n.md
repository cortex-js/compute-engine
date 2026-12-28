# Exact values under `N()`: remove the record of where a value came from

Status: direction approved on 2026-12-27. Stage 1 is committed (`22e730c4b`). Stages 2 and 3
are written and wait for the user's review.

## The promise

"What `.N()` promises" in `ARCHITECTURE.md` states it:

> `N(expr)` calculates numerically and may round intermediate values. If the result depends
> on an exact comparison or rounding, use `N(evaluate(expr))`: it calculates exactly first,
> and rounds only the result.

A function such as `Floor` still reads an operand that is written in its call exactly. What
goes is the exactness of a value that went through a function parameter, a local or a
returned list. For those, an exact result is best effort.

## Why

Today a parameter holds a float, and the call records the expression that the float came
from. Each route from an argument to a jump needs its own code to find the record. Some
routes have none, so ordinary programs were wrong (CE-5384).

The usual need is to round a final result. `N(evaluate(expr))` does that with no record. It
did not work before stage 1, because `N(Evaluate(x))` was simplified to `N(x)`.

## Stages

| Stage | Work | State |
| --- | --- | --- |
| 1 | `N(Evaluate(x))` evaluates `x` exactly, then approximates the value | committed |
| 2 | A parameter holds the exact value of a small argument. Remove the records of arguments, of computed locals and of returned lists | written |
| 3 | Change the tests that need a record, `ARCHITECTURE.md` and the guides | written, with stage 2 |

### Stage 2, in detail

- An argument of an outermost call is bound as its exact value. In a loop or a recursion, a
  number of more than about 100 digits, or a constant that is not a number (`cos(1/3)`), is
  rounded when it is stored. Without that, 60 steps of `z = cos(z) + z/2` took 8.7 s in place
  of 37 ms.
- **Accepted loss**: a nested call. With `g(x) = x/2` and `f(x) = floor(3x)`,
  `N(f(g(2/3)))` is 1 today and becomes 0. `N(evaluate(f(g(2/3))))` is 1.
- A function with a `hold` parameter and a tuple argument are read exactly. The prototype lost
  them.
- **Not removed**: the record of the operands before a later operand writes a variable
  (`OperandRecord`), the exact search, the cells of a comparison and the elements of a
  selection. They are not records of arguments. Without the first one, the prototype gave
  40401 in place of 9.
- Stage 2 fixes CE-5169, CE-5209, CE-5211, CE-5213, CE-5219, CE-5269, CE-5277 and CE-5384.
- No mark for a rounded value. An earlier version of this plan asked for one.

- An exact call that rounded a value has its own key in the application memo, so that a later
  `evaluate()` does not read a rounded value.

## Measurements of the prototype of stage 2

The prototype has the records of arguments, computed locals and returned lists disabled, and
exact values bound.

| Check | Today | Prototype |
| --- | ---: | ---: |
| 37 short programs with thirds, at two precisions: wrong | 9 of 74 | 0 of 74 |
| Full suite: failed | 0 | 16 of 119,582 |
| Epsil application programs: failed | 3 of 99 | the same 3 |

The 37 programs were written to reach a jump, and they had no nested call. They show what can
go wrong, not how often.

About 420 lines (677 with doc comments) have no more use. The prototype adds about 60.

Times, for an earlier version that rounded more constants: of 17 programs, 3 were faster (1.8
to 4 times), 13 were within 15% on a loaded machine, and the sum of a stored list of 600
powers took twice as long (about 50 ms in place of 25). Measured again
before the review: 25 ms in place of 20 for the powers (22 in place of 12 at machine
precision), and most of the other 14 programs took less time.
A sum of 2,000 fractions stored in a local is slower (about 0.8 s): its terms are added
exactly, as for an integer argument.

### Known limits

- A nearly singular matrix (`[[1, 1], [1, 1 + 10^-30]]`) in a function of several statements:
  `Inverse(p)` stays unevaluated with a rounded operand, and the application evaluates this
  result again. `Inverse` then gives an error, and `PseudoInverse` the value for the rounded
  matrix.
- A numeric call reads the exact value of an equal call from the memo when there is one, so
  its value can be more accurate after an exact evaluation. Separate entries made functions
  run more often, and at least four tests failed.

### The 16 tests

| Group | Tests | Decision |
| --- | ---: | --- |
| Nested call; `hold` parameter; destructured tuple; `Sinc(Pi)`; nearly singular matrix (4) | 8 | Change to `N(Evaluate(…))` where the loss is accepted, keep the others |
| "The float of the argument is kept" | 3 | Test the time, which is their purpose |
| Fewer calls (12 in place of 23); an expected failure that passes | 2 | Update |
| `2^2000` modulo 7 | 1 | Kept: the size estimate was too strict |
| `0 / exp(-790)` | 1 | Now `NaN`, at machine precision only. A float that underflowed is stored as the same 0, so nothing tells them apart without a record |
| An assumption, and an element read at a rounded index | 1 | Repaired |

## Rejected

- **A value near an integer is taken as that integer.** It made 7 more application tests fail,
  and it changes `evaluate()`.
- **Every `N(x)` evaluates exactly first.** 60 steps of `z = cos(z) + z/2` took 14.5 s in place
  of 48 ms, and `(36501/36500)^10950` 3.2 s in place of 1 ms.
- **The arguments of each call are evaluated exactly, once.** It would repair the nested call,
  at an unknown cost. `N(evaluate(expr))` makes it unnecessary.
