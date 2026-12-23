# One evaluation core for `evaluate()` and `evaluateAsync()`

Status: stages 0 to 4 are written (`_evaluatedOperandsAnswer()`,
`_broadcastsOperands()`, `_lazyCollectionAnswer()`, `_broadcastStep()`,
`_evaluatedBroadcastStep()`, `_resultErrorRule()`, `_absorbedResult()`,
`_declinedCall()`, `_finishedResult()`,
`test/compute-engine/evaluation/evaluation-routes-agree.test.ts`). The numbers
below were measured before stage 1, at
`4d1614c6d5eaeaa0ff928f81c01363284928e362`.

## The problem

`boxed-expression/boxed-function.ts` (31,201 lines) has the central evaluation
twice: `_prepareHandlerCall()`, `_callHandler()` and `_handlerResultValue()` for
`evaluate()` (1,387 lines), and `_computeValueAsyncUnabsorbed()` for
`evaluateAsync()` (1,625 lines). A new check is written in both.

- 251 of the 326 synchronous statements are in the asynchronous version, in the
  same order, when `await` and the `Async` suffix are ignored.
- The two versions number the same steps differently (`4a-0` is `3a-0`, `4b` is
  `3b`).
- 124 comment lines of the file say that a step must agree with the other
  version.

## The two versions do not agree today

78,210 evaluations of small expressions (57 operators over lists, tuples, sets,
missing values, `NaN`, strings, lazy lists and errors) and 3,911 generated
programs, each evaluated both ways:

| Kind                                                               | Count | Example                                                                                    |
| ------------------------------------------------------------------ | ----- | ------------------------------------------------------------------------------------------ |
| Intended: a small lazy result is listed (`materializeFinalResultAsync()`) | 394   | `Join(Map(…), [4])` is a view, or its list                                                 |
| An operand is an undecided `If` that holds a list                  | 487   | `Sum(If(x > 0, [1, 2]))`: the `else` branch is `Missing`, or absent                        |
| The two handlers of one library operator differ                    | 2     | `Factorial(1/2)`: `√π/2`, or `Factorial(1/2)`                                              |
| Generated programs                                                 | 0     |                                                                                            |

The second row is CE-4240 and the third is CE-4238. In most cases of the
second row, `evaluate()` leaves the application in the branch as it is, and
`evaluateAsync()` evaluates it.

## The design

Split the evaluation by phase, not by route. A step that evaluates nothing
becomes a function that both routes call. It returns the value of the node, or
`undefined` to continue. `positionalOperandError()` already has this form.

Only three things stay separate: how an operand is evaluated, how the cells of a
broadcast are evaluated (one after the other, or together), and the call of the
handler.

**Not proposed: one generator with two drivers**, as `library/operand-steps.ts`
does for some handlers. The time is not the objection: a generator added about
24 ns per node in a small test, and a small node takes 8 to 17 µs. The stack is:
the same test reached a depth of 7,858 calls with a generator and 10,982
without. `e3bde99e69e4ac7c360cdef84769b24a873e8e73` split the synchronous
version to make recursion deeper. The asynchronous version also evaluates cells
at the same time, which a simple generator does not.

## The stages

Each stage is one commit that can ship alone, and the work can stop after any of
them. The line counts are estimates.

| Stage | Content                                                                                                             | Lines removed |
| ----- | ------------------------------------------------------------------------------------------------------------------- | ------------- |
| 0     | A comparison test of the two routes, from the matrix above, with the known differences listed. Same step numbers. | 0             |
| 1     | The checks after the operands are evaluated: errors, positions, `NaN`, preconditions, missing values, tuples        | 240           |
| 2     | The checks before: spread, held errors, the decision to broadcast, lazy views                                      | 170           |
| 3     | The broadcasts: decide and assemble in shared functions, evaluate the cells per route                               | 250           |
| 4     | After the handler: error absorption, string results, poles                                                          | 100           |

Stage 1 comes first because it has the largest block of statements with no
`await` in either version.

Stages 1 to 4 keep every value. A difference between the routes that a stage
meets is fixed in a commit of its own, except when the shared code cannot keep
it: stage 3 fixes the binding of the operator in the cells of an asynchronous
broadcast over evaluated operands.

## Checks for each stage

- The comparison test of stage 0, and the generated programs, before and after.
- The full suite. 317 test files use an asynchronous evaluation.
- `benchmarks/evaluation-caches.ts`, and the depth that a recursive user function
  reaches.

Stop and report when a benchmark is more than 3% slower, or when the depth goes
down.

## Risks

- After an `await`, the engine can hold the state of another evaluation. A shared
  step that reads the scope must run inside `withEvaluationContext()`. Some
  asynchronous steps do this and others do not; each one is checked when it
  moves.
- `withEvaluationContext()` around a shared step costs about 4% of a small
  asynchronous evaluation. Use it only after an `await` that ran, or for a node
  that reads the context.
- `boxed-function.ts` changes often (182 commits since 2026-12-01). Each stage
  must land quickly, or it conflicts with other sessions.

## Later, not in this plan

- The library has 74 `evaluateAsync` handlers, and 6 calls of the shared driver.
  Many of the others are a second copy of `evaluate`. `Factorial` shows the risk.
- The shared steps do not need the class, so they can move out of
  `boxed-function.ts`.
