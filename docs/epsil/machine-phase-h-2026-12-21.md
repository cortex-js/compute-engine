# Standalone machine compiler, Phase H

Baseline ecaf666cf. The 44-entry survey reproduced 15 compilations, 15
machine-correct results on assessed inputs and 10 unchanged passes. Use
the [Phase G](machine-phase-g-2026-12-21.md) measurement and validation
rules. Count an artifact only after two runs from one link, a separate
JIT-off reference and independent accounting for numerical differences.
No change to application sources, comparison semantics or host API.

An inventory of lowered heads narrowed the search. Quantum computing
needed four missing operations plus complex tensors. Geometry needs sum
type receivers, determinants, inverse and symbolic differentiation.
ODE solvers needs ordered subtraction and a Jacobian with substitution.
Conditional conformance also needs overload selection and field dispatch
in automatic differentiation. Data wrangling needs over twenty collection,
text and statistics services. Search needs exact provenance through
mutable storage. Both module trees need export views, renaming and shared
module identity plus either symbolic Jacobians or protocol and unit
services. Concatenation would lose binding identity. Keep these separate
from the parallel Tycho work on open cells and preludes.

## Complex tensors

The compiler splits complex operands into real planes for the existing
rank-dispatched IR kernels. A product uses four real products, a transpose
or trace uses two real calls. Transpose and adjoint share one kernel.
A two by two Hermitian matrix is unitarily similar to the real symmetric
matrix with the off-diagonal magnitude. Use the existing real spectrum
routine. This does not support general complex eigensystems. Determinant
and inverse reuse the real matrix runtime. Signed zero can survive the
inverse where an exact interpreter result prints zero.

Quantum computing passed 75/75 interpreted and 39/75 compiled. The
[application tests](../../test/epsil/machine-applications.test.ts) pin
every strict failure. Independent Node binary64 calculations from the
source formulas gave the following results.

- With r = 1/√2 and p = r², p = 0.4999999999999999. H twice, HXH,
  normalization, plus and S-plus Bloch components and GHZ correlations
  use ±2p. Mermin gives 8p. Bell reduction gives p on the diagonal,
  purities 4p² and 2p². Superdense probabilities are (2p)².
  For x,y,w = 1,2,3 divided separately by √14, the reduced matrices use
  x², xy, y²+w² and x²+y², ±iyw, w². In particular x² is
  0.07142857142857144. Squaring exp(iπ/4) leaves cos²−sin² =
  2.220446049250313e−16. Twice r times the separately rotated amplitudes
  gives T-plus y = 0.7071067811865474. Ry gives cos²(π/6)−sin²(π/6)
  = 0.5000000000000002.
- Both constant Deutsch–Jozsa oracles start the second transform with
  amplitude ±r³. Repeat a ← ar+ar three times. Its square is
  0.9999999999999991, so the exact branch returns balanced. Two Grover
  reflections about the mean after flipping entry 6 give probability
  0.9453124999999996. Swap tests give 4(2(pr)r)², (2p)²/2 and
  (2(pr))²+2(pr)². Evaluating the four CHSH correlations separately
  as 2r((cos a cos b)r+(sin a sin b)r) yields 2.82842712474619.
- With A = √0.775 and B = √0.075, A²+B²+B²+B² gives 0.9999999999999999.
  Replacing each square by ApA or BpB and summing with signs ++++ and
  ++−− gives 0.49999999999999983 and 0.3499999999999999. Damping
  uses d = √0.75, with d²+0.25 just below one. Its matrix has entries
  p+0.5p·0.5, pd and dpd. Twice the off-diagonal and the diagonal
  difference give the Bloch coordinates. Phase damping gives √0.64 p.
  Applying x ← √0.9 x √0.9 ten times gives 0.34867844009999976.

## Ordered reads, protocol receivers and polynomial slices

Sum types use the checked set of constructor tags for both type tests
and protocol dispatch. The order proof retains every operand identity.
A local binding read can cross a call if immutable or if no closure
captures that slot and no inline statement can write it. Reading a
reference does not read its elements. Reordering element accesses or
two effectful calls still needs a separate proof.

A closed polynomial slice is admitted for explicit substitution with
one ordered set of rule variables. Preparation resolves immutable data
and expression-bodied calls by binding id, projects literal coordinates
and asks the engine for the derivatives and simplifications. It lowers
the resulting real scalar expressions through the shared IR. Runtime
substitution applies those functions to evaluated rule values. The
engine is absent at link and execution. A checked non-callable list
named D occupies the value namespace in geometry. The calculus call
still denotes differentiation. Direct comparison of closed expressions
requires identical kernel trees. Distinct code is insufficient evidence
of mathematical inequality. Decline escaping formulas, unknown callback
flows, effects inside the polynomial and unsupported variable sets.
The visitor bounds expansion and only accepts small nonnegative literal
powers. This is a limited compiler input format, no general rewrite service.

The JIT-off references passed all 63 geometry and 49 ODE checks. Separate
binary64 calculations give the following differences.

- Geometry passed 53/63. Adding 10⁻³⁰ to 2 returns 2. The last Voronoi
  ordinate is 18−71/12 = 12.083333333333332. Clipping the square by
  signed half-plane distances with crossing fraction f/(f−g) gives
  left-edge ordinates 2.0000000000000004 and 0.6666666666666665.
  Three levels of interpolation at the source knots give x coordinates
  1.4791666666666665, 3.96875, 4.916666666666666. The inverse quarter
  turn includes cos(π/2) = 6.123233995736766e−17. Twice that residual
  subtracted from 2 gives 1.9999999999999998. At π/4 the cosine and
  sine round to 0.7071067811865476 and 0.7071067811865475. Their
  squares and product give the composed quaternion, the difference
  of squares gives the ±2.220446049250313e−16 rotation residuals.
  The offset ray gives 5−√(25−(25+0.36−1)) = 4.199999999999999.
- ODE solvers passed 45/49. The fourth Dormand–Prince row sums to
  0.7999999999999998. Dotting the Kutta, RK4, Dormand–Prince and
  embedded weights with ones, in index order, gives 0.9999999999999999,
  0.9999999999999999, 0.9999999999999998 and 0.9999999999999999.
  Each fails the first order condition. The seven differences between
  the two Dormand–Prince weight vectors sum to 2.0816681711721685e−17.

## Data wrangling

The plan asks the engine's static pipe resolver to select elementwise
maps and predicates. For a field projection from an open list, evaluate
the field once per element. A boolean column filters and a data column
maps. A dictionary of functions consumes one shared topic. The plan
recognizes a bounded take from a cycle with an optional drop. No infinite
collection is allocated. Text conditioning, chunk counts, quartiles,
binning, correlation and moments reuse the existing engine kernels.
Sliding windows share Partition. The selector shorthand is limited to
a single field or indexed selector in a key position.

The reference passed 103/110. The artifact passed 107/110. Independent
calculations on the source rows gave the following results.

- Five units at 19.99 give 99.94999999999999. Adding the three northern
  widget orders with quantities 3, 5 and 2 gives 199.89999999999998.
  Multiplying 1234567.005 by 100 gives 123456700.49999999, which rounds
  down to 123456700. These are the three shared failures.
- Python math.fsum of the six southern revenues gives 898.65. Summing
  the four widget cells gives 1151.72 and all twenty cells give 7283.97.
  The compensated reduction passes those three checks. The weekend total
  869.4300000000001 also passes because the right-hand side adds 1001/2,
  1999/20 and 13449/50 as doubles in that order, giving the same value.

## Automatic differentiation

Use checked conformance edges for conditional implementations on a list
or homogeneous single-parameter nominal tuple. A method must have a
unique receiver head. Inherited getters and ordinary fields share a
single receiver evaluation. For an explicit conformance query, use the
engine's protocol key and conformance oracle after the last declaration
on a settled literal or its immutable binding. A mixed pair of an integer
and a string can satisfy a conditional conformance even when the string
alone cannot. Decline mixed and unsettled queries before entry.

Group clauses by checked binding. Accept equal arities and pairwise
disjoint numeric or nominal signatures only. Treat real and number as
overlapping, and reject selection by erased generic arguments. Emit
ordinary lexical functions. Qualified standard arithmetic calls link to
the existing machine services even under local operator shadowing.
For numerical differentiation use the engine's result shape and shared
stencil. A shape probe on a known scalar sampled a stateful function 13
times instead of 12 during development. The differential test pins 12.
Point-valued derivatives decline until their tuple shape can be preserved.

The interpreter passed 66/67 and the artifact 61/67. Separate binary64
calculations reproduce each failure.

- The Newton step is shared. The inverse of the normal matrix
  [[10,20],[20,60]] times [50,141] gives
  [0.3×50 − 0.1×141, 0.05×141 − 0.1×50] =
  [0.8999999999999986,2.0500000000000007].
- With t = Math.PI/6, the two polar rows are [cos(t), −2 sin(t)] and
  [sin(t), 2 cos(t)]. The cosine is 0.8660254037844387 and the sine is
  0.49999999999999994.
- With x = −6/5 and r = 1 − x², (1 − x)² + 100r² is
  24.199999999999996. Put h = 200r and g = 2(x − 1) − 2xh.
  Both the gradient and the tape give [g,h] =
  [−215.59999999999997,−87.99999999999999]. The directional derivative
  g + 2h is −391.59999999999997.

## Coverage and next steps

| Survey of 44 | Baseline | Final |
| --- | ---: | ---: |
| Complete compilation | 15 | 20 |
| Machine-correct on assessed inputs | 15 | 20 |
| All original checks pass | 10 | 10 |
| Original checks passing across compiled applications | 911/942 | 1216/1306 |

The JSON survey matched all 15 prior rows exactly. Each of the 20
artifacts reproduced its value and output twice from one link. Tests
retain all 90 strict failures and check the ten complete successes
(627 checks) without engine boxing at execution. The five new independent
references ran with JIT off. The Phase G reference assessment still
applies to the unchanged rows.

Four entries need a LaTeX front end. Twenty declined. The next common
barrier is proving evaluation order for interpolation, PDEs and
probability. Extend the checked operand mapping for these before relaxing
any gate. Search, verified numerics and symbolic calculus need distinctions
lost at erasure. Further limits include generic unions, matrix powers,
dynamic products, symbolic rules and missing statistics services. Geodesy
and robot kinematics require an explicit module linker. This phase keeps
the standalone closed entry, injected services and opt-in switch intact.
The parallel Tycho session owns any later host hooks.

## Timing

Run the Phase G structured benchmark at ecaf666cf and again after Phase H.
Use one warmup and medians over five preparations with ten replays each.
For the ten applications with strict differences, use the same harness
with the surveyed summary and collect logs, checking all eleven copies
after timing. Discard overlapping runs. Bytes include generated helpers.
I is the JIT-off interpreter time from the final Phase G comparison for
the original ten and the independent Phase H runs for the new five.
Ratios compare total interpreter time to replay, including cases with
different strict check outcomes. A dash means no comparable sample.

| Program | I ms | Compile ms before → after | Link µs | First ms | Replay ms before → after | Bytes | I/replay | Break-even runs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| graph-algorithms | 3896.15 | 290.75 → 252.30 | 2.38 | 27.50 → 27.66 | 24.25 → 23.68 | 32964 | 164.5× | 1 |
| bioinformatics | 1776.28 | 169.39 → 157.26 | 1.33 | 33.47 → 33.19 | 34.72 → 33.63 | 23151 | 52.8× | 1 |
| calendar-and-scheduling | 4452.73 | 241.32 → 202.18 | 1.33 | 6.37 → 6.05 | 5.85 → 5.53 | 28590 | 805.0× | 1 |
| monkey-interpreter | 19844.48 | 392.10 → 331.23 | 1.42 | 13.66 → 12.37 | 12.24 → 11.23 | 44328 | 1767.5× | 1 |
| text-and-data | 1833.78 | 271.92 → 220.83 | 1.54 | 5.07 → 4.92 | 5.32 → 4.99 | 32759 | 367.8× | 1 |
| orbital-mechanics | 1835.74 | 236.21 → 206.38 | 1.54 | 8.00 → 6.75 | 7.20 → 6.66 | 29573 | 275.8× | 1 |
| error-correcting-codes | 7207.90 | 258.83 → 241.21 | 1.54 | 31.08 → 30.31 | 29.69 → 29.28 | 36704 | 246.2× | 1 |
| hashes-and-ciphers | 2001.46 | 158.93 → 150.82 | 1.42 | 7.90 → 7.50 | 6.72 → 6.98 | 19333 | 286.8× | 1 |
| data-structures | 9006.62 | 269.88 → 282.09 | 1.50 | 7.02 → 6.41 | 6.31 → 6.48 | 33647 | 1389.8× | 1 |
| logic-and-sets | 13545.98 | 209.85 → 209.93 | 1.50 | 54.83 → 56.88 | 54.41 → 56.56 | 38913 | 239.5× | 1 |
| automatic-differentiation | 3028.05 | 321.92 | 3.79 | 3.00 | 2.54 | 32588 | 1194.1× | 1 |
| compression-codecs | — | 168.65 | 3.29 | 17.69 | 16.34 | 20634 | — | — |
| computational-geometry | 2493.10 | 302.36 | 1.46 | 6.63 | 4.98 | 34600 | 500.3× | 1 |
| data-wrangling | 2523.76 | 162.46 | 1.54 | 5.60 | 5.59 | 31815 | 451.8× | 1 |
| discrete-event-simulation | — | 164.30 | 1.71 | 22.86 | 21.49 | 27039 | — | — |
| machine-learning | — | 201.01 | 1.54 | 25.33 | 23.43 | 30312 | — | — |
| ode-solvers | 12695.23 | 253.81 | 1.37 | 43.99 | 41.79 | 31466 | 303.8× | 1 |
| quantum-computing | 2502.30 | 214.18 | 1.63 | 8.44 | 7.27 | 30249 | 344.4× | 1 |
| signal-processing | — | 225.20 | 1.71 | 8.85 | 8.09 | 29299 | — | — |
| sparse-matrices | — | 218.92 | 1.54 | 16.11 | 15.03 | 30723 | — | — |

Across the ten strict successes, the sum of medians for preparation
went from 2499.18 to 2254.23 ms, first runs from 194.92 to 192.04 ms
and replay from 186.72 to 185.00 ms. All ten retained identical code
sizes (119 bodies, 319962 bytes total). The largest replay increases
were 3.9% for hashes and logic. Orbital replay fell 7.6%. The final
preparation total is close to the Phase G sample of 2256.52 ms, so
the larger change against this baseline may reflect host variability.
No timing threshold gates correctness.
