# When equality changes an Epsil algorithm

At `58787445f`, one application uses `≈` to decide a result. In
`quantum-computing.epsil:331`, Deutsch–Jozsa distinguishes two promised
probabilities, zero and one. The compiled three-qubit constant oracle
gives 0.9999999999999991. Changing `≈` to `==` returns “balanced” for it.
The balanced control still returns “balanced”. This is a good use of an
absolute tolerance on a dimensionless quantity with well-separated answers.

**Keep this use and leave the other equality operators alone.** Among
the numerical branches below, the best candidate for a change is the
robot arm's workspace boundary. It needs a consistent decision on both
sides of the boundary.

## Scope

I scanned 52 Epsil source files in all 44 applications, including imported
modules and applications that decline compilation. I counted operator
tokens in Epsil code, excluding comments, string data and embedded LaTeX.
I used parser source ranges for checker calls and definitions
(`check`, `checkX…`, `assert`, `assertTrue`), inspected unmatched sites
and checked the Unicode spellings against the source.

| Spelling | In checker calls or definitions | Elsewhere |
| --- | ---: | ---: |
| `==` | 166 | 591 |
| `!=` or `≠` | 13 | 145 |
| `===` | 4 | 9 |
| `≈` | 16 | 1 |
| Total | 199 | 746 |

These are source occurrences. The 16 validation uses of `≈` comprise
14 helper definitions and two inline checks for clipped vertices and
stencil output. The 746 other sites include equations passed to solvers,
symbolic expressions, validation intermediates and discrete decisions.
For the preceding changes to validation see the
[numerical portability report](machine-numerical-portability-2026-12-23.md).

## Controlled comparisons

I extracted the named functions and their dependencies and changed one
predicate at a time in memory. Each of the 12 snippets ran through a fresh
machine-precision interpreter with JIT off and through structured compilation
with two runs per linked artifact. No interpreter diagnostics occurred.
Both runs agreed for each artifact. These probes say nothing about
whether the enclosing application links. The default `≈` tolerance is
absolute and inclusive at 1e-10.

The table gives the compiled results. The interpreter agreed on the
decisions except for Deutsch–Jozsa (probability 1 with either predicate)
and the first continued fraction below.

| Function and input | Original | Changed predicate and result |
| --- | --- | --- |
| `deutschJozsa(3, k => 0)`, control `k => bitGet(k,2)` | constant, balanced | `abs(s[1])^2 == 1` gives balanced, balanced |
| `ik2R` on the three targets below | 2, 0, 2 solutions | `abs(c2) ≈ 1` gives 1, 0, 1 |
| `rayTriangle` on the small triangle below | hit at (1, 0.2, 0.2) rounded | `det0 ≈ 0` gives missing |
| `brent(x => 1e-12 * (x - 0.75), 0.0, 1.0, 1e-14)` | 0.75 in one step | `not (fb ≈ 0)` in the loop guard accepts 1 in zero steps |
| `kmeans([[0],[2e-12],[3e-12],[10e-12]], [[0],[3e-12]])` | labels [1,1,1,2] | `not (next ≈ centres)` stops at [1,2,2,2] |
| `cfTerms(415/93,6)` | [4,2,6,7,262386368408,1] | `r ≈ a` gives [4,2,6,7] |
| `cfTerms(1+2^(-35),6)` in the same snippet | [1,34359738368] | `r ≈ a` gives [1] |

### Boundary decisions

In `robot-kinematics/arm.epsil:79–103`, all three targets have x = 0.
For (link lengths, y) equal to (0.4, 0.3, 0.7) and (0.1, 0.7, 0.8),
decimal arithmetic puts the tip exactly at full extension. The computed
cosine falls just inside in the first case and outside in the second.
The earlier `abs(c2) > 1` rejects the second target before equality runs.
For (0.4, 0.3, 0.699999999999) the tip is genuinely inside and has two
solutions. The default tolerance merges them.

A follow-up should give `reachable2R` and `ik2R` one shared radius test.
Bound roundoff using the scale of the lengths, reject points beyond that
bound, then handle a boundary point before taking the square root. Test
both radii, both directions of drift, changes of units and the distinct
interior solutions. A physical positioning tolerance would be a separate
input.

In `computational-geometry.epsil:706`, use origin [2e-7,2e-7,1],
direction [0,0,-1] and vertices [0,0,0], [1e-6,0,0], [0,1e-6,0].
The ray is perpendicular. The determinant is 1e-12 because it scales
with area. A fixed cutoff loses the hit. For near-parallel rays an error
bound should account for the edge and direction magnitudes.

### Termination and exact arithmetic

- `optimization.epsil:202–203` already tests bracket width, step and
  iteration count. Scaling the function preserves its root. A small
  residual alone gives no bound on position without slope information.
- `machine-learning.epsil:501` recomputes centres deterministically.
  After one round the second centre moves from 3e-12 to 5e-12, changing
  which centre is closest to 2e-12. Stable assignments provide a
  scale-independent stopping rule. An iteration limit and an explicit
  empty-cluster policy address different risks.
- `interpolation-quadrature.epsil:653` specifies exact partial quotients.
  Euclidean division of 415 by 93 gives successive remainders 43, 7, 1,
  0. The interpreter retains the rational and stops after four terms
  under both predicates. The second input has an exactly representable
  residual of 2^-35. Discarding it loses a real term. For rational inputs
  use integer remainders within a proven exact range.

## Other decisions to preserve

These observations come from source inspection.

- **Ordering.** In `discrete-event-simulation.epsil:98`, take two events
  at 0 and 5e-11 with the later event inserted first. With approximate
  ties each event precedes the other, one by time and one by sequence.
  Keep exact tie breaks for eigenvalue sorting in `circuits-and-control:479`
  and nearest neighbours in `machine-learning:192,225` too.
- **Degeneracy.** In `geodesy/geodesic.epsil:177,208`, a small sine
  occurs near both zero and π. Treating both as coincidence can return
  zero distance near antipodes. Check the cosine sign before interpreting
  a small sine. The iteration already has its own angular tolerance.
- **Zeros and normalization.** Sparse storage (`sparse-matrices:53,128`)
  must preserve small nonzero entries. GMRES (:500) already scales its
  residual by the initial norm. A small Arnoldi subdiagonal alone cannot
  certify convergence. Pivot tests (`linear-algebra:151`) and determinant
  tests (`verified-numerics:713`) likewise depend on scale.
- **Sentinels and rates.** The depth buffer in `rendering-and-color:154,279,286`
  uses infinity as a sentinel. Approximate equality excludes infinities.
  A tiny positive total reaction rate in `chemistry:618` implies a long
  waiting time, while zero means there is no next reaction.
