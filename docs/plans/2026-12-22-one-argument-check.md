# One check of the arguments of a call

Status: stages 0 to 3 are written. Stage 4 is not started. "The problem"
and the table of the checks describe the code before stage 1, at
`c3b4dcf13a40aef1c20fc6a68c1d701e7ae32b07`.

## The problem

`validateArguments()` (`boxed-expression/validate.ts`, 1,994 lines) decides
whether each operand of a call fits its parameter. It has three loops, one for the
required parameters, one for the optional ones and one for the repeated one
(`T*`). Each loop has the whole list of checks:

| Loop     | Lines | Without comments | Exits (`continue`) |
| -------- | ----- | ---------------- | ------------------ |
| Required | 432   | 260              | 38                 |
| Optional | 326   | 275              | 33                 |
| Repeated | 286   | 239              | 32                 |

A new rule is written three times. The file had 57 commits from 2026-12-01 to
2026-12-22.

## The three loops do not agree today

A line by line comparison, with the names of the variables made equal, finds seven
checks that are not in all three loops:

| Check                                                        | Is in    | Effect                                                             |
| ------------------------------------------------------------ | -------- | ------------------------------------------------------------------ |
| A parameter typed by its index reads (`p[1]`), issue #448    | required | `zip(p, [7, 8])` is refused after `p[1] + 1` (CE-4264)            |
| A literal symbol (`symbol<All>`) that has a value            | optional | refused at a required or repeated parameter (CE-4264)                |
| A tuple at a parameter of an operator with scalar controls   | optional | none seen: `Clamp(5, q, 9)` and `Round(2.5, q)` accept a tuple `q` |
| The record given to a constructor function                   | required | none: that function has one parameter, a required one              |
| A possibly absent operand (`refusesAbsentArgument()`)        | required, optional | none seen: `string \| missing` at `string*` gives the same answers |
| `Abs` of a symbol that holds a string; an inferred signature | required | none: `Abs` has one parameter; the second check decides nothing   |

The first two are defects of the copies: nothing in the documents says that these
rules depend on the kind of the parameter.

A second comparison put the same parameter type at the three kinds of positions:
40 types and 45 operands, 1,800 cases. The verdict, the error and the types that
the call gave to the symbols were the same in all of them. So the copies agree
except in the rare cases above, and one loop can replace them.

## The design

**One loop over the operands.** The parameter of the operand `idx` is a required
one, then an optional one, then the repeated one. The code that finds it exists
(the loop that fills `provisionalIdx`). An operand with no parameter gives
`unexpected-argument`, and a parameter with no operand gives `missing`, after the
loop. No function is added, so a call costs no more.

**Then one function for each phase.** The function does five things, one after the
other: select an arm of an overload set, solve the type variables, check each
operand, check the bounds of the type variables, and write the inferred types.

**Not proposed: a table of rules.** The order of the checks matters, some of them
replace the operand, and one writes a type. A table hides the order and adds a
call for each rule.

## The stages

Each stage is one commit that can ship alone. The line counts are estimates.

| Stage | Content                                                                                                       | Lines removed |
| ----- | ------------------------------------------------------------------------------------------------------------- | ------------- |
| 0     | A test that puts each type and operand at the three kinds of positions, with the two known differences listed | 0             |
| 1     | One loop. The checks that only one loop has keep a test of the kind of the parameter. Every value stays        | 550           |
| 2     | The two defects: these checks apply at every position, and the tests of the kind are removed, after a decision on each of the other three. Closes CE-4264  | 10            |
| 3     | One loop, in place of three, that writes the inferred types                                                   | 30            |
| 4     | The phases become functions, with the state that they share in one object                                      | 0             |

Stages 1 to 3 are the gain. Stage 4 only makes the function easier to read, so do
it only if the measurements stay flat.

Only stage 2 changes results: calls that are refused today are accepted.

## Checks for each stage

- The test of stage 0, and the 1,800 cases before and after.
- The full suite.
- The time to box small calls with required, optional and repeated parameters,
  the old code and the new code in turn in one process. (`benchmarks/boxing-build.mjs`
  counts constructor calls, which this plan does not change.)

Stop and report when boxing is more than 3% slower.

## Results

| Stage | Lines of `validate.ts` | Results that changed                                    | Time to box a small call              |
| ----- | ---------------------- | ------------------------------------------------------- | ------------------------------------- |
| 1     | 8,535 before, 7,962 after | 0 of 5,400 at the three positions; 0 of 82,121 values; 0 of 60,000 random calls   | about 1% less (mean of 14 calls) |
| 2, 3  | 7,928 after | 0 of the 5,400 and 0 of the 82,121; 98 of the 60,000 random calls, as intended (below) | no change (mean of 14 calls) |

After stage 1, five checks still tested the kind of the parameter. In stage 2 each
one applies at every position:

- **The index reads**: the first defect of CE-4264.
- **The literal symbols**: the second case of CE-4264 was wrong. With `abc := True`,
  `F(abc)` receives `True`, so it must be refused, and only the optional parameter
  accepted it, to fail when it was evaluated. The defect was the other way: `All`,
  `Sin` or `Integers`, which have a type and no value, were refused at a required or
  repeated parameter. The check now accepts a literal symbol that has no value.
- **A tuple whose type was inferred from a value**, at a parameter of an operator
  with scalar controls: refused when the call is evaluated, as
  `docs/BROADCAST-MODEL.md` says. This changes seven operators with a required
  control (`DecimalString`, `ComplexRoots`, `BitRotateLeft`, `BitRotateRight`,
  `DirichletCharacter`, `DirichletL`, `JacobiTheta`): the expression is valid, and
  its value is the same error as before. An operand with a symbol that has no value
  (a parameter `p` that is read as `p[1]`) is refused before the evaluation, so that
  the static check of Epsil reports it, now also at an optional control.
- **A possibly absent operand**: no program was found where it matters.
- **`Abs` of a symbol that holds a string**: matters only when a host declares `Abs`
  again with an optional or a repeated parameter; the call then gives the count.

The required and the optional parameters are now one list, so the parameter of an
operand is found by one expression in the three places that need it.

The test of stage 0 does not cover every check: when each of 37 conditions was
limited to required parameters, one at a time, it found 17. In some of the others
a later check gives the same result.

## Risks

- The loops count positions in different ways (`idx`, `i` before its increment,
  `i - 1`). An error of one position changes which operand maps over a list or
  accepts `NaN`. The test of stage 0 also checks the position of the operand
  that is refused. A signature cannot have both optional and repeated parameters.
- The comments differ: many in the last two loops only refer to the first. Those
  are removed; a comment that states a fact of its own is kept.
- `validate.ts` changes often, so stage 1 must land quickly.

## Later, not in this plan

- `checkNumericArgs()` is a second check of operands, for the arithmetic operators.
  It has some of the same rules.
- `docs/` has no document that describes the order of the checks. Stage 1 gives
  one place to describe.
