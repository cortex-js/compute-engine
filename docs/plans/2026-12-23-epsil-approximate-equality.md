# Approximate equality in Epsil

**Status:** implemented 2026-12-23.

## What the engine does before this change

- `ApproxEqual(a, b)` is true when `|a − b|` is at most `ce.tolerance`
  (`1e-10` by default). `Chop` uses the same tolerance. It is absolute. For
  complex numbers each part is tested separately.
- `NotApproxEqual` canonicalizes to `Not(ApproxEqual(…))`.
- An unknown leaves the comparison unevaluated.
- `NaN` and an infinity are not approximately equal to anything. This
  includes two equal infinities, because `∞ − ∞` is `NaN`.
- A list, a tuple or a `Missing` operand leaves the comparison unevaluated.
- `NotApproxEqual(1, 1, 2)` is true: it negates the whole chain. `1 != 1 != 2`
  is false: it tests each adjacent pair.
- Two exact integers that differ past the working precision compare as
  approximately equal, because both are rounded before the subtraction.
- No compiled target supports either operator.
- Epsil has no infix spelling and no function spelling for them.

## Contract

`a ≈ b` (ASCII `~=`) is `ApproxEqual`. `a ≉ b` (ASCII `!~=`) is
`NotApproxEqual`. No MathJSON operator is added.

1. **Numbers.** `a ≈ b` has the value of `chop(a - b) == 0`, with the
   tolerance of the engine. The boundary is included. Exact operands are
   subtracted exactly.
2. **Complex numbers.** Both the real and the imaginary part of the difference
   are within the tolerance, as `chop` tests them.
3. **`NaN`, infinities and absent values.** `≈` is false and `≉` is true. Two
   equal infinities are included, as rule 1 gives. An absent value follows the
   two-valued rule of `==` (`docs/ERROR-MODEL.md`).
4. **Unknowns.** The comparison stays unevaluated. A pair that is false decides
   a list or a chain even when another pair is undecided.
5. **Collections.** Two lists or two tuples give one boolean: the same length,
   and corresponding elements approximately equal, at every depth. A list and
   a tuple are not approximately equal. A list and a scalar give a list of
   booleans, as `==` does. A comparison that would compute more than
   `maxCollectionSize` pairs of elements stays unevaluated. The error of a failed
   cell is the result when no other pair decides.
6. **Chains.** `a ≈ b ≈ c` means `a ≈ b and b ≈ c`. `≉` tests adjacent pairs
   too. The operators mix with the other comparisons. Operands are evaluated
   left to right, and evaluation stops at the first false pair. A chain of one
   operator evaluates each operand once. A chain of two operators
   (`a < b ≈ c`) is a conjunction that evaluates `b` twice, as for `==`.
   Approximate equality is not transitive: `a ≈ b` and `b ≈ c` do not give
   `a ≈ c`.
7. **Other values.** Strings, booleans, sets, dictionaries, quantities and
   values of a nominal type stay unevaluated, as before. A standalone compiled
   program throws a `TypeError`.
8. **Compiled code.** The tolerance is the one the engine has at compilation.
   Rounding can change an answer next to the boundary. A shape that the
   analysis cannot settle declines.

## The other approximate relations

`Approx` (`\approx` in LaTeX), `TildeEqual` and `TildeFullEqual` keep their
definitions: they compare numbers with the same test, and a list leaves them
unevaluated. In LaTeX, `\approxeq` is `ApproxEqual`. So `≈` is `ApproxEqual` in
Epsil and `Approx` in LaTeX.

## Explicit tolerance

`abs(a - b) <= tolerance` and `chop(a - b, tolerance) == 0` already state an
absolute tolerance. The first one compiles on every target; the standalone
compiler has no `chop`. `ApproxEqual` accepts any number of operands as a chain, so a third
argument cannot be a tolerance without changing what `ApproxEqual(a, b, c)`
means. No function is added.

A relative tolerance does not belong in the operator. It needs a scale, and
the useful scale depends on the calculation: the larger operand, a norm, or
an input. At zero it accepts only equality. Write the scale:
`abs(a - b) <= 1e-9 * max(abs(a), abs(b))`.

## Acceptance criteria

- Both spellings parse, format, serialize and highlight. The serializer writes
  the ASCII form by default. Epsil, MathJSON and LaTeX round trips keep the
  operator.
- `==`, `!=` and the ordered comparisons give the same values as before.
- Interpreted, IR-compiled and standalone results agree over a table of
  scalars, complex numbers, lists, matrices and boundary cases.
- Standalone programs contain no interpreter fallback for these operators.
- No application source or expected result changes.
