# Exact values under `N()`: remove the record of where a value came from

Status: direction approved on 2026-12-27. Stage 1 is written. Stages 2 and 3 wait for the
user's review of stage 1.

## The promise

This replaces "What `.N()` promises" (user decision 2026-09-30, `ARCHITECTURE.md`) when
stage 2 lands:

> `N(expr)` calculates numerically and may round intermediate values. If the result depends
> on an exact comparison or rounding, use `N(evaluate(expr))`: it calculates exactly first,
> and rounds only the result.

A function such as `Floor` still reads an operand that is written in its call exactly. What
goes is the exactness of a value that went through a function parameter, a local or a
returned list. For those, an exact result is best effort.

## Why

Today a parameter holds a float, and the call records the expression that the float came
from. Each route from an argument to a jump needs its own code to find the record. Some
routes have none, so ordinary programs are wrong (`issues/CE-5384.md`).

The usual need is to round a final result. `N(evaluate(expr))` does that with no record. It
did not work before stage 1, because `N(Evaluate(x))` was simplified to `N(x)`.

## Stages

| Stage | Work | State |
| --- | --- | --- |
| 1 | `N(Evaluate(x))` evaluates `x` exactly, then approximates the value | written |
| 2 | A parameter holds the exact value of a small argument. Remove the records of arguments, of computed locals and of returned lists | waits |
| 3 | Change the tests that need a record, `ARCHITECTURE.md` and the guides | waits, with stage 2 |

### Stage 2, in detail

- An argument of an outermost call is bound as its exact value. In a loop or a recursion, a
  number of more than about 100 digits, or a constant that is not a number (`cos(1/3)`), is
  rounded when it is stored. Without that, 60 steps of `z = cos(z) + z/2` took 8.7 s in place
  of 37 ms.
- **Accepted loss**: a nested call. With `g(x) = x/2` and `f(x) = floor(3x)`,
  `N(f(g(2/3)))` is 1 today and becomes 0. `N(evaluate(f(g(2/3))))` is 1.
- `f(hold e, x: real) = floor(3x)` at `(0, 1/3)`, and probably a tuple argument, have the same
  loss in the prototype. Repair them only if it is simple.
- **Not removed**: the record of the operands before a later operand writes a variable
  (`OperandRecord`), the exact search, the cells of a comparison and the elements of a
  selection. They are not records of arguments. Without the first one, the prototype gave
  40401 in place of 9.
- No mark for a rounded value. An earlier version of this plan asked for one.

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
powers took twice as long (about 50 ms in place of 25). To be measured again.

### The 16 tests

| Group | Tests | Decision |
| --- | ---: | --- |
| Nested call; `hold` parameter; destructured tuple; `Sinc(Pi)`; nearly singular matrix (4) | 8 | Change to `N(Evaluate(…))` where the loss is accepted, keep the others |
| "The float of the argument is kept" | 3 | Test the time, which is their purpose |
| Fewer calls (12 in place of 23); an expected failure that passes | 2 | Update |
| `2^2000` modulo 7 | 1 | Keep. The size estimate is probably too strict |
| `0 / exp(-790)` | 1 | Keep if an exact 0 repairs it |
| An assumption, and an element read at a rounded index | 1 | Cause not known |

## Rejected

- **A value near an integer is taken as that integer.** It made 7 more application tests fail,
  and it changes `evaluate()`.
- **Every `N(x)` evaluates exactly first.** 60 steps of `z = cos(z) + z/2` took 14.5 s in place
  of 48 ms, and `(36501/36500)^10950` 3.2 s in place of 1 ms.
- **The arguments of each call are evaluated exactly, once.** It would repair the nested call,
  at an unknown cost. `N(evaluate(expr))` makes it unnecessary.
