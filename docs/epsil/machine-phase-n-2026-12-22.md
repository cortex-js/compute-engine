# Phase N — Integer matrix powers

## Selection

A new survey at 538706c1e found 15 declines and four LaTeX input
barriers. Two declines involved matrix operations. The circuits and
control application uses explicit `matrixPower(A, k)` with both a range
index and a degree derived from a matrix dimension. The shared numerical
IR already implements that operation. Linear algebra stops separately
at a matrix product inside a matrix exponential check.

## Admission and execution

Each explicit call needs a checked source site and an integer exponent.
The compiler follows integer literals, length, addition, subtraction,
negation, immutable initializers and integer ranges. A named integer
parameter requires a unique definition and evidence at every direct
call. Unproven inputs and recursive dependencies decline.

This proof follows the source arithmetic. For example, exact
simplification of `1/10 + 2/10 - 3/10` yields zero, while the emitted
binary64 calculation has a nonzero residual. Trusting just the simplified
type would allow output before the matrix kernel rejected
the exponent. Fractional powers and implicit rewrites from `A^k`
remain outside this service.

The compiler links the shared JavaScript IR kernel for a real square
matrix and an integer exponent with fallback and constant folding off.
For complex inputs, the real block matrix with rows of blocks
`[A, -B]` and `[B, A]` represents the action of `A+iB`. Its powered
first block column gives the real and imaginary parts. This doubles
the matrix order only for complex inputs. The existing inverse kernel
can retain signed zero. For example, raising `[[1,2],[0,1]]` to −2
gives −0 in the lower left entry where exact evaluation gives 0.
A singular inverse power returns a matrix of NaNs.

## Application evidence

The tests extract the original polynomial multiplication, controllability
and pole placement functions and supply a closed three-state input.
Two executions of one linked artifact give the expected controllability
matrix and feedback gains `[24,21,3]` without boxing. These are partial
program tests. The complete circuits and control application now declines
during symbolic preparation at `vsource("V1", 1, 0, 1)`.

Run `node --import tsx scripts/epsil-structured.mts --json` and repeat
with `--words`. In ordinary mode only the above decline changed across
44 records. Both modes still compile 25 applications and pass every
check in ten. Ordinary mode passes 1,605 of 1,786 checks, and experimental
bounded integers pass 1,667. The application sources are unchanged.
