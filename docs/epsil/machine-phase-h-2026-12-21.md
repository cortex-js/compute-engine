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
