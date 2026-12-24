# One record of what a compilation can do, in place of mode names

Status: stages 0 and 1 are written; stage 2 waits for a decision. "The problem"
describes the code before stage 1. The numbers are measured at
`bb708f03b6887418fa19835c55d19e2ace0594f6`.

## The problem

The lowering (`compilation/ir/lower*.ts`) serves six configurations: JavaScript
in the modes `strict`, `complex`, `bigint` and `interval`, and GLSL in the modes
`strict` and `complex`. A place that behaves differently tests the name of a mode
or of a target. There are 450 such tests in `compilation/ir/`, 382 of them in the
lowering (`lower*.ts` and `operators.ts`). A condition with several names counts
as one test.

Each test was evaluated for the six configurations. The 450 tests ask a few
questions, each with its negation:

| Question                                            | Tests | Ways to write it |
| --------------------------------------------------- | ----- | ---------------- |
| JavaScript, not `bigint` and not `interval`         | 158   | 11               |
| `bigint`                                            | 100   | 5                |
| `interval`                                          | 67    | 3                |
| JavaScript with `bigint`, not `interval`            | 60    | 13               |
| GLSL                                                | 24    | 4                |
| JavaScript, `strict` only                           | 15    | 4                |
| `complex`                                           | 9     | 3                |
| Nine other questions                                | 17    | 10               |

This has three effects.

**One name has three meanings.** `javascript` is a different set of modes in
different places:

| Where                                                                                 | `strict` | `complex` | `bigint` |
| ------------------------------------------------------------------------------------- | -------- | --------- | -------- |
| `options.javascript` (`LowerOptions`)                                                 | yes      | yes       | yes      |
| `javascript` in `lower.ts`, `lower-functions.ts`, `lower-match.ts`, `lower-records.ts`, `lower-protocols.ts` | yes | yes | no |
| `javascript` in `lower-arrays.ts` and `lower-objects.ts`                              | yes      | no        | no       |

`lower.ts` uses the first two: 34 tests read `options.javascript`, and 80 read
`javascript`. To take one for the other compiles without an error.

**The same question has many definitions.** "JavaScript, not `bigint` and not
`interval`" is defined five times under three names (`javascript`, `sums` twice,
`checks` twice). "JavaScript with `bigint`" is defined five times under five
names (`recordsHeld`, `strings`, `agreements`, `constructors`, `runTimeRows`).
In 20 tests a part of the condition is redundant: 15 test `interval` beside
`options.javascript`, which already excludes it, and 5 test `bigint` beside a
`javascript` that already excludes it.

**A test does not say why.** `if (javascript && …)` can mean that the `bigint`
mode has no spelling for the operation, that the code computes with doubles, or
that nobody has extended the mode yet. A session that extends the mode has to
find out for each test. Since 2026-11-23, 60 commits changed a line that names
`bigint` in the four largest lowering files.

A table of this kind exists: `Profile` in `ir/index.ts`, "what a target can hold
and print". It has one entry per target, none per mode, and the lowering receives
one of its fields (`runtimeLengths`).

## What was tried

The tests that exclude the `bigint` mode are not leftovers. With `javascript` in
`lower.ts` made true in that mode, 122 tests of 6,276 fail, in 30 of the 98 test
files that name the mode. So the first step must keep every answer, and
a test can change its meaning only one at a time, with a measurement.

## The design

One record, made once from the target and the mode, in a new module
`ir/capabilities.ts`. The lowering receives it as `cx.can`, and the names
`javascript`, `glsl`, `bigint` and `interval` are removed from `LowerOptions` and
from the parameters of the lowering modules.

The type and the table are in `ir/capabilities.ts`. Its fields:

| Field             | True for                                          | Reason of a test                                                             |
| ----------------- | ------------------------------------------------- | ---------------------------------------------------------------------------- |
| `numbers`         | `double`, or `bigint` or `interval` in that mode  | How a number is held                                                         |
| `complex`         | `complex`                                         | A number of no declared type can be complex                                  |
| `runtimeLengths`  | JavaScript                                        | A list of a length known only at run time                                    |
| `quadrature`      | JavaScript                                        | A quadrature at run time                                                     |
| `closedIntegrals` | all but `interval`                                | The closed form of a definite integral                                       |
| `dynamicLists`    | JavaScript, not `interval`                        | Rows of a run-time length, lengths compared by the code, endless lists       |
| `records`         | JavaScript, not `interval`                        | Strings, records and dictionaries                                            |
| `hostProgram`     | JavaScript, not `interval`                        | List locals that are written, loops with no bound, the numeric derivative    |
| `sumValues`       | JavaScript, `strict` and `complex`                | Values whose type is known only at run time                                  |
| `fullRuntime`     | JavaScript, `strict` and `complex`                | The rest of the JavaScript runtime, on doubles                               |
| `objects`         | JavaScript, `strict`                              | Mutable arrays and objects                                                   |
| `shader`          | GLSL                                              | The program is the text of a shader                                          |
| `shaderInputs`    | GLSL, `strict`                                    | Arrays and records that are inputs of a shader                               |
| `handlerTarget`   | (a name)                                          | What a compile handler of the host receives; not a test                      |

The first version of this plan had seven fields. The others were added in stage 1,
because the old constants stated a reason (`sums`, `agreements`) that one common
field would have lost.

`double` for GLSL means a machine number: GLSL holds 32 bits.

A test for a number that is held in another way (`cx.bigint ? absent.int : NaN`)
stays a test of `numbers`: that is what it asks. A rare combination of two fields
stays a combination.

The public options (`to`, `mode`) do not change.

## Stages

| Stage | Work                                                                                          | Emitted code that changes |
| ----- | --------------------------------------------------------------------------------------------- | ------------------------- |
| 0     | `scripts/compile-emission.ts`: the emitted code of the Epsil corpus in each configuration, written to a file or compared with one | none |
| 1     | The record; the 382 tests of the lowering read it; the ten repeated definitions and the 20 redundant parts go away; a test refuses a mode or a target name in `lower*.ts` | none |
| 2     | Each test of `fullRuntime` is turned on alone in the `bigint` mode and measured. Those that ask for a known property get a field for it | none, or a program that compiles where it declined; reported one by one |

Each stage stops staged. Stage 1 can be split by file, because the old names can
stay beside the record until the last file is changed.

Stage 2 is a separate decision. Its value depends on how the tests of
`fullRuntime` divide, which is not known: if most of them have a cause of their
own, a field for each is no better than the name of the mode, and stage 2 is not
worth doing. The measurement comes first and answers this.

## Checks

- After stage 1, each test has the same answer in the six configurations as
  before (the script of stage 0), and the emitted code of the corpus is identical,
  byte for byte.
- The compilation tests after each file; the full suite once after stage 1.
- The time to compile: the record is made once per compilation, so no change is
  expected.

## Not proposed

- **A field for the 41 tests of `ir/index.ts`.** They choose the passes and the
  printer of a configuration, once, in one function. The name of the mode is the
  right question there. They can move into the table later.
- **The spelling of integer operations per mode** (`absent.int`, `floordiv.int`),
  which would remove some of the 38 choices `bigint ? a : b`. It changes the
  lanes of results in the default mode and pinned code, so it needs its own plan.
- **Lengths and indices as JavaScript numbers in the `bigint` mode.** The review
  that found this problem examined it and rejected it: a missed conversion gives
  a wrong boolean (`5 === 5n` is false), not an error.

## What this gives

- One name for each question, and one table that shows what each mode has.
- A new mode or target is a new row, not a search through 382 tests.
- The gain in lines is small, about 50 (an estimate). The cost is a wide diff in
  `lower.ts` and `lower-functions.ts`, which other sessions often change, so
  stage 1 should be done in one go and landed quickly.
