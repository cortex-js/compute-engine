# Phase Y — Recurrence projections and combinatorial programs

## Survey

The [previous phase](machine-phase-x.md) proposed following a recurrence
through projection and repeated substitution. The first decline in
`combinatorics-and-sequences` was a use of the Jacobsthal solution.
Clearing it exposed symbolic sums, symbolic comparisons, counting
operations and infinite sequences. All four capabilities were necessary
to finish the unmodified application.

| Structured machine profile | Compile / 44 | Finish twice | All original checks | Checks passed |
| --- | ---: | ---: | ---: | ---: |
| Bounded integers at b60f36804 | 27 | 26 | 10 | 1,736 / 1,866 |
| Ordinary with the 3e8a78f86 sequence result | 28 | 27 | 10 | 1,830 / 2,030 |
| Bounded integers with the 3e8a78f86 sequence result | 28 | 27 | 10 | 1,892 / 2,030 |

The application files are those at b0b29a4c1. The combinatorics file is
byte-identical to 2236a9df9. The initial service survey used the
b60f36804 front end. It counted 154/164 on combinatorics. The table
replaces that row with the two linked runs after the integer guard
correction. The concurrent front end at c0262bde6 changes the four
LaTeX diagnostics. Only combinatorics gained a completed execution.
Only probability and simulation differed between the two final profiles.
Every completed program reproduced its summary and ordered log.

The new application meets the machine-precision criterion for the
checks exercised here. Its 156/164 strict result contributes one completion and zero additional all-check
passes. This assessment does not reclassify the earlier programs.

## Representation and admission

- [Recurrence preparation](../../src/epsil/machine-recurrences.ts)
  at acfa8a09a follows all uses of the immutable solution, equation
  and right side. Core solves a closed system with shifts of at most
  two under fresh names. Each literal or unit-step comprehension
  supplies a finite set of requested indices in 0…64. The lexical
  bindings carry a single table lookup function. Both projections
  preserve the source reads. Substituting before rounding preserves
  cancellations in Binet's formula. A program value or input can
  regain the index name after solving, so ambiguous uses decline.
  The table avoids a boxed operation per iteration. Larger or dynamic
  point sets would need a separate representation.
- [Closed comparisons](../../src/epsil/machine-identities.ts) at
  b60f36804 use structural sameness of the two evaluated Core answers
  and the formula planner's proof that equality is their only observable
  use. Distinct answers decline. The geometric recurrence, generating
  series and symbolic sum and product identities use this path. Power
  sums used at numerical points instead become polynomials in the
  shared scalar IR.
- Library definitions register 22 numerical service signatures.
  Selection checks the installed definition and arity, including
  callbacks. The [provider](../../src/epsil/machine-numeric-service.ts)
  receives machine values for one operator fixed at link time.
  It owns an isolated machine Core with JIT off. It cannot execute
  a statement, inspect a caller scope or retry an Epsil program.
  Partition constraints can be flat lists. Partition enumeration
  requires a known count of at most 100,000. Results cross the
  boundary as numbers, booleans and fresh arrays.
- [Prefix planning](../../src/epsil/machine-prefix.ts) keeps infinite
  comprehensions behind finite consumers. Each use of a named source
  opens a fresh iterator. Literal bounded sums and products use lexical
  indices and the existing reductions. Core prepares decimal digits
  directly from closed integer literals or bounded factorials, including
  immutable initializers. The [digit and factor guards](../COMPILATION-MODEL.md)
  still apply to runtime integers. A registered sequence can project
  its remainder inside Core before crossing the binary64 boundary.
  This preserves all 200 Fibonacci residues and the 24 trailing zeros
  of 100 factorial. Computing either from a rounded double would give
  incorrect discrete results.

## Independent checks

JIT-off interpretation passed 164/164 with no diagnostics or log lines.
The [recurrence tests](../../test/epsil/machine-recurrences.test.ts)
compare Binet, Jacobsthal and Mersenne with iteration and Core, including
index zero and replay. The [identity tests](../../test/epsil/machine-identities.test.ts)
run the original series, geometric and closed-form checks. The
[whole-program tests](../../test/epsil/machine-sequences.test.ts)
reconstruct the eight differences with independent arithmetic.

| Strict differences | Machine explanation |
| --- | --- |
| Iteration at 100, fold at 300, Cassini at 300 | Rounding each addition differs from rounding the final integer. Subtracting the products of separately rounded Fibonacci numbers gives 9.394170331095333e108 for Cassini. |
| 100! exact | Multiplying doubles in order gives 9.33262154439441e157. Rounding the exact product once gives 9.332621544394415e157. |
| Bernoulli prefix, B(30), library comparison, vanishing odd terms | Pascal rows and compensated binary64 summation reproduce B(9) = 2.220446049250321e−16 and B(30) = 601580873.9006447. The separately rounded library value of B(30) is 601580873.9006424. |

For exact combinatorial identities and arbitrary precision, use
interpretation. Reproduce the survey under the shared lock with
`node --import tsx scripts/epsil-structured.mts --json`, then add
`--words`. Run `node --import tsx benchmarks/epsil-machine-reference.mts combinatorics-and-sequences`
for the independent reference.

## Remaining barriers

Ten compiler declines remain. Circuits, interpolation, polynomial
algebra and rewrite rules still require symbolic bindings or rewrites.
Generic algebra, symbolic calculus and verified numerics require
layout or type distinctions. Chemistry, linear algebra and number
theory first stop at Kernel, a dynamic matrix product and PowerMod.
Optimization still stops at the substitution guard. Its partial checks
are excluded. Geodesy and robot kinematics require module linking.
Four other programs remain in the separate LaTeX category. The
concurrent parser at c0262bde6 moves them to island admission.

The next milestone is interpolation and quadrature. Trace the Lagrange
helper from its numeric tables to a polynomial with a free coordinate,
then compare the complete application and its independent integration
checks with JIT-off Core.
