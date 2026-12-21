# CE-3850 · Names in symbolic formulas

The user approved the rules on 2026-12-20. Implementation is pending.
This revises the formula rules of CE-3188 for `D`, `Integrate`, `Limit`,
`Series`, `JacobianMatrix`, `Solve` and `NSolve`.

## What a user can predict

1. A function argument supplies its value wherever its parameter occurs
   in a formula. This works for a whole formula and inside a larger one.
2. A single name supplied as the whole formula gives its stored value.
   A name with no value stays a symbol.
3. Other names inside a compound formula stay symbolic. Use `Evaluate(a)`
   to insert the value of a coefficient.
4. A mathematical variable belongs to the operation that binds it.
   Its binding takes precedence over all three rules above. The variable
   slot names the variable. Use `Evaluate` there for a computed name.

Take an unassigned `x`, set `a = x²` and `b = 3`, and define
`f(p) = D(p, x)` and `g(p) = D(2p, x)`. These are target results.

| Call | Result | Reason |
| --- | --- | --- |
| `D(a, x)` | `2x` | The whole formula comes from storage. |
| `D(2a, x)` | `0` | The factor `a` is literal. |
| `D(a + 0, x)` | `0` | The written formula is a sum. |
| `D(bx², x)` | `2bx` | The coefficient keeps its name. |
| `D(Evaluate(b)x², x)` | `6x` | The caller supplies the coefficient. |
| `f(a)` | `2x` | The argument supplies `x²`. |
| `g(x²)` | `4x` | The argument supplies the factor inside the product. |
| `f((1, 2, 3))` | `(0, 0, 0)` | Differentiate each coordinate. |
| `f((x, x²))` | `(1, 2x)` | The formula variable binds the inserted `x`. |

In a separate example with `x = 5`, `D(x, x)` gives `1` and
`D(x², x)` gives `2x`. Calling `f(x²)` passes the already computed
number `25`, so the answer is `0`. The call cannot recover the spelling
of an argument from its value.

## Prepare the formula once

- Use the written operand at the entry to the built-in operator. In
  MathJSON this is the tree the caller supplies. A host that has already
  simplified a sum to a symbol has supplied a symbol. Keep this distinction
  through boxing and evaluation. Never read a mutable value while boxing.
- Extend the existing solver path in `boxed-expression/box.ts`,
  `quotation.ts` and `prepare-quotation.ts`. Decide whether to defer in
  `hasFormulaRequests`, before calculus wraps a symbol in a function.
  Share `formulaParts` between synchronous and asynchronous evaluation.
  Mark the prepared call so a resulting symbol cannot trigger another
  read. Preserve the fast path for literal arithmetic without requests.
- Use lexical bindings to identify ordinary parameters in the caller.
  Insert their already evaluated values, including repeated occurrences,
  without rerunning argument effects. Preserve existing handling of
  callable parameters. Respect shadowing by inner functions and indices.
  Explicit quotations such as `Hold` keep their own rules. A nested
  symbolic operation prepares its own formula.
- Treat an insertion like an explicit formula splice for mathematical
  binding. A caller's symbolic `x²` is differentiated with respect to
  `x`. Keep ordinary closure capture protection for unrelated bindings.
  Leave bounds, orders, points and directions in their usual value
  positions. Preserve source order for explicit requests and validate
  computed variables once before binding. Protect a written variable
  even when it is also the whole formula.
- For omitted variables infer from the supplied formula after insertion.
  Thus `D(a)` above operates on `x²`. Preserve the existing rules for
  callable names, anonymous functions and ambiguous variables.
- Key cached derivatives by the prepared formula and relevant bindings,
  or skip reuse across different activations. Never store a caller's
  argument on a shared function literal.

## Types and verification

Use the prepared formula for differentiation, including compound bodies.
Changing only the zero of a symbol misses products and negation. A point
plus a scalar must retain its type error. Shape alone cannot distinguish
the two point examples above.

Before a call, report an unresolved result when an unknown parameter
can determine the shape. Preserve known point types, scalar mathematical
binders and the scalar fallback for undeclared functions in differential
equations. Keep the declared broadcast signature separate from the
literal's inferred parameters. Check the original declared assignment
and the untyped call in CE-3850.

Run the examples through MathJSON and Epsil, including async evaluation.
Alternate scalar, pair, triple and scalar on one literal. Reassign a
stored formula between evaluations. Cover a shadowed parameter, a
computed variable, an effect counted once, and a held expression.
For each operator compare a stored formula and an argument inside a
compound formula with the corresponding direct input. Include systems
of equations, variable lists, implicit variables and an assigned unknown.
Check compiled results against interpretation or a safe decline.

Review CE-3188 expectations individually, starting with
`test/compute-engine/calculus/quotation-derivative.test.ts`. Measure
changed snapshots. Update the scoping and operand evaluation models,
architecture, public CE and Epsil guides and changelog with the change.
Retire this plan once the contracts and tests carry the decision.
