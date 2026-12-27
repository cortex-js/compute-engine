# How the arguments of a call are checked

This document gives the order of the checks that decide whether the operands of a
call are valid, and where each check is. What a type admits is in
[TYPE-SYSTEM.md](TYPE-SYSTEM.md). What an error, `NaN` or an absent value does in a call
is in [ERROR-MODEL.md](ERROR-MODEL.md). When an operand is evaluated is in
[OPERAND-EVALUATION-MODEL.md](OPERAND-EVALUATION-MODEL.md).

A call is checked twice: when it is boxed, from the types of its operands, and when it
is evaluated, from their values. Boxing also reads the value that a variable holds at that
time: with `w` declared `value`, `Ln(w)` is valid, and it is refused when it is boxed
after `w := "a"`. Unless another file is named, the functions are in
`src/compute-engine/boxed-expression/validate.ts`.

## When the call is boxed

| Callee                                                  | Check                                                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| An arithmetic operator (`Add`, `Sqrt`, `Ln`, …) | `checkNumericArgs()`, without the signature. Only `Conjugate` is also checked with its signature |
| An operator with no `canonical` handler                 | `validateArguments()`                                                                               |
| An operator with a `canonical` handler                  | the handler, then `validateArguments()` when the result is a valid call of the same operator        |
| A function with a declared or an annotated signature    | `validateArguments()`. A parameter with no annotation admits every operand                          |
| A function whose signature is only inferred             | none: the inferred types are given to the operands                                                  |
| A variable that holds a function                        | `validateArguments()` with the type of the variable                                                 |
| The constructor of a type                               | `validateArguments()`. A field with a type that is not known yet is admitted                        |

The calls are in `applyOperatorDefinition()` and `makeCanonicalFunctionCore()`
(`box.ts`).

A call with a `Spread` operand (`f(...t)`) is not checked: the number of its operands is
not known. It is boxed again, and checked, when the spread is replaced by its elements.

When the engine is not strict (`ce.strict = false`), no type is checked. A required
operand that is not given is still replaced by an `Error("missing")`, so that a handler
never reads an operand that does not exist.

### An arithmetic operator

`checkNumericArgs()` is separate from `validateArguments()` for two reasons. The
declared signatures do not state the rule: the signature of `Add` admits a string, and
the signature of `Negate` refuses a point. And it is several times faster, for
the calls that are boxed most often.

The table `NUMERIC_OPERATORS` (`kind-admission.ts`) lists these operators. For each one it
gives the number of operands, and what is admitted beside a number: a point, a value of a
kind that has a hook (a residue class), a value of a kind that is read as a number (a
measurement). To add an operator, add a row and call `checkNumericArgs()` with its name.

For each operand, the first test that applies decides:

1. An operand after the last one is `unexpected-argument`.
2. An operand that is invalid makes the call invalid.
3. A value of a kind that the operator admits is admitted, also in a list or a point. This
   is before the tests that read a cell as a number.
4. A point, or a list of points, is refused by an operator that takes no point.
5. `numericOperandTypeRefused()` decides on the type. When the type is admitted, the cells
   of a list literal are read if the type does not give them.
6. An operand whose type is refused is admitted when it is a `Hold` (unless its type is a
   collection whose cells cannot be numbers), or a letter that names an operator and is
   read as a variable (`N`).

The type rule for a call that is not boxed (`deriveApplicationType()`) uses the same table
and the same function `numericOperandTypeRefused()`, when the operator is the one of the
library. A definition that replaces it is checked with its own signature. Known
difference: the type rule does not refuse a list of points at an operator that takes no
point (`Sqrt`).

### Every other operator

`validateArguments()` does these steps in order:

1. **Choose the overload**, when the signature is a set of signatures.
   `resolveOverload()` (`overload.ts`) keeps those with the right number of parameters,
   solves the type variables of each one, tries it with `validateArguments()` itself, and
   takes the most specific. A trial writes no type. When none is admitted, a second pass
   also admits a type that only overlaps its parameter.
2. **Solve the type variables** from the types of the operands, or use the solution of
   step 1. The later steps read only parameter types with no variable.
3. **Check each operand** (below).
4. **Report what is missing**: a required operand, then a repeated one.
5. **Check the bounds** of the type variables. When something is invalid, return here.
6. **Infer types.** A symbol with no declared type gets the type of its parameter. With
   several overloads, it gets the union over all those that admit the call, because the
   choice of one is not evidence about the symbol.

In step 3 the first test that applies decides. A test that admits an operand without
proof _defers_ it: no type is inferred from it in step 6, and the evaluation decides. In
order:

1. No parameter for the operand: `unexpected-argument`. An operator that holds its
   operands (`lazy`) checks nothing more.
2. An invalid operand makes the call invalid. One that holds an error value is admitted,
   and gives its own error when it is evaluated.
3. A type that is `unknown` or `any` is admitted.
4. A value of a kind that the parameter admits is admitted.
5. At a parameter that maps over a collection, a collection is checked by its elements
   (`checkThreadableOperand()`).
6. A function with more required parameters than the parameter supplies is refused. This is
   before every test of a subtype, because a subtype test accepts it.
7. A symbol whose type was inferred is admitted when its type fits, or when its type can be
   narrowed to the type of the parameter.
8. A type that is a subtype of the parameter is admitted.
9. Then the exceptions for a type that is not a subtype, in this order: `NaN`; an absent
   value that the parameter refuses; the elements of a list literal; a function; a
   character; a value inside a range; an absent value that the operator admits; an operator
   that is read as a variable; and last a type that overlaps the parameter.
10. Every other operand is `incompatible-type`.

The order is part of the behavior. A new test goes after the tests that it relies on, and
it applies at required, optional and repeated parameters in the same way.

## When the call is evaluated

| Callee | Check |
| --- | --- |
| An operator with no `canonical` handler, and `Sqrt`, `Ln`, `Log` | `runtimeConformanceError()`: the value of each operand against its parameter. A value that is still a formula is not refused |
| An operator with a `canonical` handler | its `evaluate` handler. The arithmetic operators call `nonNumericOperandError()` there: a value that is not a number is an error |
| A function with annotations or type variables | `validateArguments()` with the evaluated arguments (`function-utils.ts`) |
| A function with a signature declared on its name | also `declaredScalarConformance()`, for the parameters that the function does not annotate |
| A function with none of these | none: the operators of its body check what they receive |

An operator that holds its operands (`lazy`) is not checked here. The conditions are in
`genericRuntimeConformance()` (`boxed-function.ts`).

## Examples

| Call                                        | When it is boxed                             | When it is evaluated                     |
| ------------------------------------------- | -------------------------------------------- | ---------------------------------------- |
| `Sin(1, 2)`                                 | `unexpected-argument`                        |                                          |
| `Sin()`                                     | `missing`                                    |                                          |
| `Ln("a")`                                   | `incompatible-type`                          |                                          |
| `Ln(w)`, with `w` declared `value`, no value yet | valid: a `value` can be a number        | `incompatible-type` when `w` is `"a"`    |
| `f("a")`, with `f(x: number) = 2x`          | `incompatible-type`                          |                                          |
| `f("a")`, with `f(x) = 2x`                  | valid                                        | `incompatible-type`, from the product    |

## Tests

- `test/compute-engine/types/calls/numeric-operand-check.test.ts`: the operands that each
  arithmetic operator refuses, and that the type rule gives the same answer.
- `test/compute-engine/types/calls/argument-check-positions.test.ts`: `validateArguments()`
  gives the same answer at required, optional and repeated parameters.
- `test/compute-engine/types/calls/overload-resolution.test.ts` and `overload-trials.test.ts`:
  the choice of an overload.
