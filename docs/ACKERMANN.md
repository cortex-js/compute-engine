# Ackermann and large integers

Use `ce.expr(['Ackermann', m, n]).evaluate()` with nonnegative integers.
The two-argument [Ackermann–Péter function](https://oeis.org/A143796)
starts with A(0,n) = n+1. The next row starts at A(m+1,0) = A(m,1)
and follows A(m+1,n+1) = A(m,A(m+1,n)).

| Input | Exact result |
|---|---|
| `Ackermann(3, 3)` | 61 |
| `Ackermann(4, 2)` | 2^65536 − 3, an integer of 19,729 digits |
| `Ackermann(4, 3)` | 2 ↑↑ 6 − 3 |
| `Ackermann(5, 0)` | 65,533 |
| `Ackermann(5, 1)` | 2 ↑↑↑ 4 − 3 |

Rows 0, 1 and 2 use n+1, n+2 and 2n+3. Row 3 uses 2^(n+3) − 3.
From row 3 onward, results above one million digits use the identity
A(m,n) = (2 ↑^(m−2) (n+3)) − 3. The superscript counts arrows.
The engine builds one symbolic node for the tower, even for a very
large row index. Negative inputs stay unevaluated.

## Reading and entering the arrows

`KnuthUpArrow(a, k, b)` has a positive base, a positive arrow count and
a nonnegative right operand. One arrow means exponentiation. Two mean a
right-associated tower of b copies of a. Each additional arrow iterates
the preceding operation, starting from 1. The right operand 0 gives 1.
The evaluator checks growth before expanding and keeps oversized towers
symbolic. The size estimate can be conservative for very large bases.

For example, `ce.parse('2\\uparrow\\uparrow 4').evaluate()` gives 65,536.
LaTeX also accepts a count, as in `2\uparrow^{3}4`. Serialization uses
the count above three arrows. An oversized symbolic answer survives
another evaluation and a LaTeX round trip.

A [Conway chain](https://mathworld.wolfram.com/ChainedArrowNotation.html)
is one sequence of positive integers. Use `ConwayChain(a, b, k)` or
`\operatorname{ConwayChain}(a,b,k)` in LaTeX. The ordinary `\to` and
`\rightarrow` still describe mappings.

- One entry gives that entry. Two entries give a power.
- Three entries give `KnuthUpArrow(a, k, b)`. The arrow count comes last.
- A 1 ends the effective chain. A chain starting with 1 gives 1.
  Every chain starting with 2 → 2 gives 4. Other chains with more
  than three effective entries stay symbolic.

## JavaScript compilation

Use the interpreter for symbolic results and for direct calls to the two
arrow operators. Compiled `Ackermann` uses the same integer algorithm.
Choose `mode: 'bigint'` for exact integers. Double mode rounds and can
overflow. Neither compiled mode can return an expression, so a symbolic
result at runtime gives NaN.
