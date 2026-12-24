# What the 119 failing Epsil checks measure

This is the historical audit at `2236a9df9`. The [portability pass](machine-numerical-portability-2026-12-23.md)
uses a later, larger corpus. Labels below retain their original wording
and link to the corresponding checks after that pass.

The [bounded integer experiment](machine-phase-k-2026-12-22.md) has 1,667
unchanged passes among 1,786 checks in 25 completed programs. Ten pass all
627 checks. The other 15 pass 1,040 of 1,159. Ordinary structured compilation
has 181 failures on the same programs. The 62 additional failures there are
outside this audit. So are programs that decline or stop before completion.

I found a target-precision explanation for all 119 failures. The investigation
found no evidence of an incorrect operator, shape, binding, argument order or
random stream in these checks. That conclusion is limited to the observed
inputs. The [compilation contract](../COMPILATION-MODEL.md#caveats-of-compiled-code)
allows rounding to change the outcome of exact tests. Those changes can
still make the result unusable for a particular purpose.

| What fails | Checks | Consequence |
| --- | ---: | --- |
| Exact numeric comparison | 107 | Includes two correctly rounded masses where the comparison expression differs |
| Exact predicate | 3 | Row sums, clipping membership and stencil agreement return false |
| Discrete answer | 5 | Two method-order checks, one orientation and two oracle classifications change |
| Display | 1 | A monetary value loses a cent |
| Absolute tolerance | 2 | Antithetic correlation and variance reduction |
| Relative tolerance | 1 | A positive Pearson tail becomes zero |

## Cases that change a decision or lose information

- **Pearson p, 26.** The [source](../../test/epsil/applications/statistics.epsil#L335)
  computes twice the complement of the positive Student CDF. With the 12
  observations, SciPy Pearson gives r = 0.9998087229947192 and
  p = 2.0157001343474175e−18, matching the check. For
  t = r√(10/(1−r²)), twice the Student survival function gives
  2.0157001343477207e−18 in binary64. Independently, using integer tenths
  for y and evaluating the regularized beta I(1−r², 5, ½) at 70 decimal
  digits gives 2.0157001343438932e−18. The one-sided tail is smaller
  than 2⁻⁵⁴, the midpoint distance below 1. Rounding the CDF to 1 loses
  the whole tail. The result has 100% relative error against a 1e−5
  limit. A direct survival function retains the information. Rewriting
  a user's subtraction would change its semantics.
- **Antithetics, 13–14.** With v = (e²−1)/2−(e−1)² and c = e−(e−1)²,
  independent evaluation gives c/v = −0.96767007143451845784139 and
  v/(v+c) = 30.93109216046006364298. Both source targets are sound.
  Binary64 gives v = 0.24203560745276542 and c = −0.23421061355351425.
  Their small sum of 0.007824993899251176 amplifies the second error.
  Distances from the rounded targets are 12 and 376 steps. The absolute
  limits 1e−18 and 1e−16 each demand the same binary64 value as the
  target at these magnitudes.
- **Runge–Kutta, 39–42.** Summing 44/45, −56/15 and 32/9 gives
  0.7999999999999997. Sequential weight dots with ones, minus one, give
  −2⁻⁵³ for Kutta 3, RK4 and the embedded pair and −2⁻⁵² for Dormand–Prince.
  The order procedure requires the first condition before any later one.
  Its zeroes say nothing about the actual convergence orders.
- **Geometry, 43 and 45.** The orientation determinant is exactly 1e−10.
  Rounding 2 + 1e−30 to 2 destroys the sign before multiplication by
  1e20. Repeating the polygon intersections with fractions gives (0, 2/3).
  In doubles the same crossing gives (0, 0.6666666666666665), which
  fails membership even though the area check passes.
- **Deutsch–Jozsa, 65–66.** Applying three Hadamard butterflies, either
  constant phase and the same three butterflies again gives squared
  amplitude 0.9999999999999991. The source requires exactly 1 to choose
  "constant". Both classifications change.
- **Money, 38.** Scaling the input 1234567.005 by 100 gives
  123456700.49999999. Rounding that value to cents puts it below
  the intended half-cent tie. Decimal tie handling needs decimal input
  semantics.
- **Arithmetic coding, 90–92.** Exact affine interval updates with sorted
  counts 5, 2, 1, 1, 2 give width 50000/11¹¹. Each double endpoint is
  close to 0.279. Subtraction loses significant digits in the much
  smaller width. Its absolute error is 1.11e−17, about 6.34e−11 relative
  or 419,562 representable steps. This is the largest step count among
  the exact numeric comparisons. The product and subtraction use
  different operations.
- **Sparse stencil, 89.** At (1,1), set u = sin²(πh), v = sin(πh)sin(2πh)
  for h = 0.2. Computing (4u−v−v)/h² gives 6.598300562505254. Scaling
  each coefficient first and summing the products with compensation gives
  6.598300562505255. One element suffices to fail the matrix comparison.

## Numerical cross-checks

I used the source data and independent arithmetic outside Epsil. Fractions
and high precision served only as diagnostic references. All application
comparisons, inputs and expected values were unchanged.

- **1–7, 15–17.** Fraction elimination gives the two tridiagonal solutions
  for diagonal 8, off-diagonals −4 and loads (1,1,1)/4 and (1,2,3)/16.
  Assembling the two length-3/2 beam elements gives free coordinates
  (63/16, 189/40, 63/5, 63/10). The Markov systems give stationary
  weights (40,39,32,35)/146 and hitting times (47,34,32)/7.
  A separate pivoted Gauss–Jordan inverse followed by a matrix-vector
  product reproduced the machine results. Direct elimination rounds
  differently. Summing rectangle inertias about 150 and evaluating
  the stress quadratic form on (1,1,1)/√3 reproduce the remaining two.
- **8–12, 18–21.** Fraction masses round to 0.231139696095 and 0.124416.
  The mass routine's logarithmic formula gives both rounded values.
  The checks form products of rounded powers on the other side. The
  13 masses sum to 0.9999999999999999. Rebuilding the alias table by
  taking the last small and large columns preserves the alias indices.
  Summing the two groups left to right reproduces their mean difference.
  For two servers the waiting probability uses a²/(2−a) divided by
  1+a+a²/(2−a). Separately seeding Park–Miller from SplitMix64(61)
  and multiplying uniforms until each product crosses exp(−3.5) takes
  922 draws for 200 counts. The histogram is (3,18,36,51,33,24,24,6,4,1).
  The online variance gives 3.203919597989948 against 31879/9950.
- **22–25, 27–29.** The simplex pivot y = (6−7/3)/(4−2/3), x = 7/3−(2/3)y
  retains objective 2.7. The corner blur uses four 221s, two 222s,
  two 215s and one 216, each multiplied by 1/9. The centered variance
  and online variance give adjacent doubles for 101/360.
  Check 25 explicitly sums four binomial terms. The nearby CDF service
  check passes. Centered products and a scaled Householder fit with
  residual correction reproduce the two slopes. Subtracting 6.5 times
  the slope from the mean amplifies the intercept error.
- **30–37.** The polar Jacobian uses sine and cosine at π/6. With
  x = −1.2 and r = 1−x², the Rosenbrock gradient is
  (2(x−1)−400xr, 200r). The dual path evaluates
  −2(1−x)+100(2r(2−2x)). Multiplying the normal inverse with rows
  (0.3,−0.1) and (−0.1,0.05) by (50,141) gives the Newton step.
  Multiples of 19.99 for quantities 3, 5 and 2 explain the pivot
  and daily total.
- **44, 46–52.** The ordinate 18−71/12 and cubic de Boor interpolation
  at ½, 3/2 and 2 give the observed last bits. Quarter-turn inversion,
  separate sine and cosine at π/4, quaternion products and
  5−√(25−(0.6²+25−1)) account for the other geometry values.
- **53–88.** Squaring r = 1/√2 gives p = 0.4999999999999999. Basic
  gate, Bell and GHZ identities use 2p, 4p² or 2p². The two reductions
  of the other state use 1, 2 and 3 divided individually by √14.
  Squaring the π/4 phase leaves a real component of 2⁻⁵².
  I also checked the two mean reflections for Grover, the channel
  products with √0.775, √0.075 and √0.75, ten successive √0.9 factors
  on each side, CHSH correlations, Bloch coordinates and swap
  probabilities using the [scalar formulas](machine-phase-h-2026-12-21.md).
- **93–104.** At load 0.8 the two queue lengths divide by 1−0.8.
  Subtraction in Little's law exposes the residuals. The second
  Erlang case has load 0.5. Repair weights start at 1 and update by
  multiplying by (5−k), then 0.1 and dividing by min(k,2)/3.
  Normalization and the ordinary and capped moments reproduce all three
  results. I recalculated means, min-max scaling and the standardized
  covariance trace from the 30 source rows. Averaging (1,2/3,1,1,1)
  and evaluating 2×0.8/(1+0.8) reproduce accuracy and the last F1.
- **105–119.** Node sine and cosine sums at −2πjk/n reproduce all three
  direct transforms, including the check labelled Bluestein that calls
  dft. Window coefficients use cos(π/2) and cos(3π/2). Substituting
  K = tan(π/8), b = 2sin(π/4)K into (1−b+K²)/(1+b+K²) reproduces the
  filter value. Three Haar stages scale before addition and subtraction.
  Squared energy is 445.9999999999999. The four D4 coefficients use
  (1+√3,3+√3,3−√3,1−√3)/(4√2).

## Verification and check index

At revision `2236a9df9` I ran the 15 affected programs under Node 26.13.0.
The [structured survey](../../scripts/epsil-structured.mts) linked each
once and ran it twice. All 119 labels, actual values and expected values
repeated in order. All 15 records also matched the separate survey at
`44b8f4758`. That survey reported 26 compilations among 44 programs,
25 completions and ten strict passes. Optimization stopped during execution.
Later additions such as quantitative finance are outside this baseline.

The [independent interpreter](../../benchmarks/epsil-machine-reference.mts)
disabled JIT, checked that no statement compiled and returned no errors.
It passed 1,140 of the same 1,159 checks. Of the 119 compiled failures,
104 passed in the interpreter. Of the 15 shared failures, 12 printed
the same actual value. The interpreter retained expressions involving
e for 13 and 14 and printed 0.16363636363636047 for the intercept in 28.
Only the interpreter failed south stats, pivot column totals, pivot grand
total and weekend revenue in data wrangling. A separate interpreter run at
`340834f67`, after application edits, produced the same summaries and logs.

To reproduce at the baseline revision, pass the 15 application names in
the index as arguments to both commands under the box lock. The first
command exits 1 for named applications with failed checks. Run the second
independently.

```sh
node --import tsx scripts/epsil-structured.mts --json --words "$@"
node --import tsx benchmarks/epsil-machine-reference.mts "$@"
```

The comparison expression can itself round. In addition to the two
mass checks, the expected values in 70, 73, 77 and 92 differ from the
rounded mathematical targets by up to 2, 3, 1 and 1 steps respectively.
For 26 the application uses the sample-based SciPy reference above.

The index links each label to its current source location. A step counts adjacent
binary64 values from the nearest double to the mathematical target, taking
the maximum over nonzero real and imaginary components. At zero the table
gives the maximum absolute residual instead. These are diagnostic measures.
The checks still use their original comparisons. Of 107 exact numerical
comparisons, eight have a residual at a zero component. Of the other 99,
two hit the rounded ideal, 89 differ by one to four steps and eight differ
by more. “Both” means the JIT-off interpreter failed the same label.
“Compiled” means only the compiled program failed that check.

| ID | Application check | Discrepancy | Fails on |
| ---: | --- | --- | --- |
| | **pde-and-structures** | | |
| 1 | [FEM: f = 1, exact nodal values](../../test/epsil/applications/pde-and-structures.epsil#L347) | 2 steps | Compiled |
| 2 | [FEM: f = x, exact nodal values](../../test/epsil/applications/pde-and-structures.epsil#L352) | 2 steps | Compiled |
| 3 | [beam FEM: tip deflection exact](../../test/epsil/applications/pde-and-structures.epsil#L560) | 15 steps | Compiled |
| 4 | [beam FEM: tip rotation exact](../../test/epsil/applications/pde-and-structures.epsil#L561) | 15 steps | Compiled |
| 5 | [beam FEM: midspan deflection exact](../../test/epsil/applications/pde-and-structures.epsil#L563) | 18 steps | Compiled |
| 6 | [section: I-beam second moment](../../test/epsil/applications/pde-and-structures.epsil#L590) | 1 step | Compiled |
| 7 | [oblique: normal stress](../../test/epsil/applications/pde-and-structures.epsil#L681) | 1 step | Compiled |
| | **probability-and-simulation** | | |
| 8 | [binomial mass](../../test/epsil/applications/probability-and-simulation.epsil#L313) | rounded ideal, other side differs | Compiled |
| 9 | [negative binomial mass](../../test/epsil/applications/probability-and-simulation.epsil#L323) | rounded ideal, other side differs | Compiled |
| 10 | [binomial sums to 1](../../test/epsil/applications/probability-and-simulation.epsil#L334) | 1 step | Compiled |
| 11 | [alias table](../../test/epsil/applications/probability-and-simulation.epsil#L587) | 2 steps | Compiled |
| 12 | [alias table is exact](../../test/epsil/applications/probability-and-simulation.epsil#L598) | 1 step | Compiled |
| 13 | [theoretical correlation](../../test/epsil/applications/probability-and-simulation.epsil#L770) | 12 steps, absolute | Both |
| 14 | [variance reduction in theory](../../test/epsil/applications/probability-and-simulation.epsil#L779) | 376 steps, absolute | Both |
| 15 | [stationary distribution](../../test/epsil/applications/probability-and-simulation.epsil#L803) | 2 steps | Compiled |
| 16 | [mean return time](../../test/epsil/applications/probability-and-simulation.epsil#L810) | 4 steps | Compiled |
| 17 | [hitting times](../../test/epsil/applications/probability-and-simulation.epsil#L827) | 1 step | Compiled |
| 18 | [observed difference](../../test/epsil/applications/probability-and-simulation.epsil#L982) | 2 steps | Compiled |
| 19 | [Erlang C](../../test/epsil/applications/probability-and-simulation.epsil#L1090) | 1 step | Compiled |
| 20 | [M/M/2 Wq](../../test/epsil/applications/probability-and-simulation.epsil#L1092) | 1 step | Compiled |
| 21 | [Poisson mean and variance](../../test/epsil/applications/probability-and-simulation.epsil#L1256) | 4 steps | Compiled |
| | **search-and-puzzles** | | |
| 22 | [simplex rational](../../test/epsil/applications/search-and-puzzles.epsil#L631) | 1 step | Compiled |
| | **rendering-and-color** | | |
| 23 | [blur corner](../../test/epsil/applications/rendering-and-color.epsil#L329) | 1 step | Compiled |
| | **statistics** | | |
| 24 | [variance agrees with the library](../../test/epsil/applications/statistics.epsil#L120) | 1 step | Both |
| 25 | [binomial cdf as an exact sum](../../test/epsil/applications/statistics.epsil#L346) | 3 steps | Compiled |
| 26 | [Pearson p](../../test/epsil/applications/statistics.epsil#L574) | 0 for 2.016e−18 (relative) | Both |
| 27 | [slope is exact](../../test/epsil/applications/statistics.epsil#L604) | 1 step | Both |
| 28 | [intercept is exact](../../test/epsil/applications/statistics.epsil#L605) | 14 steps | Both |
| 29 | [library linearRegression agrees](../../test/epsil/applications/statistics.epsil#L606) | 14 steps | Compiled |
| | **automatic-differentiation** | | |
| 30 | [polar Jacobian](../../test/epsil/applications/automatic-differentiation.epsil#L564) | 1 step | Compiled |
| 31 | [gradient of the Rosenbrock function](../../test/epsil/applications/automatic-differentiation.epsil#L597) | 1 step | Compiled |
| 32 | [one Newton step solves the least-squares problem](../../test/epsil/applications/automatic-differentiation.epsil#L659) | 13 steps | Both |
| 33 | [Rosenbrock on numbers](../../test/epsil/applications/automatic-differentiation.epsil#L691) | 1 step | Compiled |
| 34 | [Rosenbrock on dual numbers: a directional derivative](../../test/epsil/applications/automatic-differentiation.epsil#L693) | 1 step | Compiled |
| 35 | [Rosenbrock on tape nodes](../../test/epsil/applications/automatic-differentiation.epsil#L701) | 1 step | Compiled |
| | **data-wrangling** | | |
| 36 | [pivot north](../../test/epsil/applications/data-wrangling.epsil#L590) | 1 step | Both |
| 37 | [daily revenue](../../test/epsil/applications/data-wrangling.epsil#L669) | 1 step | Both |
| 38 | [money](../../test/epsil/applications/data-wrangling.epsil#L887) | 1,234,567.00 for 1,234,567.01 | Both |
| | **ode-solvers** | | |
| 39 | [row sums equal c](../../test/epsil/applications/ode-solvers.epsil#L176) | false for true | Compiled |
| 40 | [algebraic orders](../../test/epsil/applications/ode-solvers.epsil#L183) | orders 0, 0, 0 for 3, 4, 5 | Compiled |
| 41 | [DOPRI embedded order](../../test/epsil/applications/ode-solvers.epsil#L189) | order 0 for 4 | Compiled |
| 42 | [DOPRI error weights sum](../../test/epsil/applications/ode-solvers.epsil#L191) | 2.082e-17 at zero | Compiled |
| | **computational-geometry** | | |
| 43 | [orient near-collinear](../../test/epsil/applications/computational-geometry.epsil#L89) | sign 0 for +1 | Compiled |
| 44 | [voronoi last](../../test/epsil/applications/computational-geometry.epsil#L429) | 1 step | Compiled |
| 45 | [clip vertices](../../test/epsil/applications/computational-geometry.epsil#L469) | false for true | Compiled |
| 46 | [de Boor](../../test/epsil/applications/computational-geometry.epsil#L593) | 1 step | Compiled |
| 47 | [inverse transform](../../test/epsil/applications/computational-geometry.epsil#L622) | 1 step | Compiled |
| 48 | [exact pi/4](../../test/epsil/applications/computational-geometry.epsil#L624) | 1 step | Compiled |
| 49 | [rotate z](../../test/epsil/applications/computational-geometry.epsil#L665) | 2.22e-16 at zero | Compiled |
| 50 | [compose rotations](../../test/epsil/applications/computational-geometry.epsil#L669) | 2.22e-16 at zero | Compiled |
| 51 | [composed quaternion](../../test/epsil/applications/computational-geometry.epsil#L672) | 2 steps | Compiled |
| 52 | [ray sphere offset](../../test/epsil/applications/computational-geometry.epsil#L721) | 1 step | Compiled |
| | **quantum-computing** | | |
| 53 | [H^2 = I](../../test/epsil/applications/quantum-computing.epsil#L97) | 2 steps | Compiled |
| 54 | [T^2 = S](../../test/epsil/applications/quantum-computing.epsil#L99) | 2.22e-16 at zero | Compiled |
| 55 | [HXH = Z](../../test/epsil/applications/quantum-computing.epsil#L100) | 2 steps | Compiled |
| 56 | [H is unitary](../../test/epsil/applications/quantum-computing.epsil#L101) | 2 steps | Compiled |
| 57 | [Bell probabilities](../../test/epsil/applications/quantum-computing.epsil#L191) | 2 steps | Compiled |
| 58 | [Bell state is normalized](../../test/epsil/applications/quantum-computing.epsil#L192) | 2 steps | Compiled |
| 59 | [reduced Bell state is I/2](../../test/epsil/applications/quantum-computing.epsil#L236) | 2 steps | Compiled |
| 60 | [pure state has purity 1](../../test/epsil/applications/quantum-computing.epsil#L240) | 4 steps | Compiled |
| 61 | [reduced Bell purity](../../test/epsil/applications/quantum-computing.epsil#L241) | 4 steps | Compiled |
| 62 | [trace out qubit 1](../../test/epsil/applications/quantum-computing.epsil#L253) | 1 step | Compiled |
| 63 | [trace out qubit 0](../../test/epsil/applications/quantum-computing.epsil#L257) | 1 step | Compiled |
| 64 | [a product state has no entanglement](../../test/epsil/applications/quantum-computing.epsil#L275) | 4 steps | Compiled |
| 65 | [DJ constant 0](../../test/epsil/applications/quantum-computing.epsil#L334) | balanced for constant | Compiled |
| 66 | [DJ constant 1](../../test/epsil/applications/quantum-computing.epsil#L335) | balanced for constant | Compiled |
| 67 | [Grover success after 2 iterations, exact](../../test/epsil/applications/quantum-computing.epsil#L370) | 4 steps | Compiled |
| 68 | [depolarizing is trace preserving](../../test/epsil/applications/quantum-computing.epsil#L465) | 1 step | Compiled |
| 69 | [amplitude damping is trace preserving](../../test/epsil/applications/quantum-computing.epsil#L470) | 1 step | Compiled |
| 70 | [depolarizing = mixing with I/2](../../test/epsil/applications/quantum-computing.epsil#L482) | 3 steps | Compiled |
| 71 | [amplitude damping of &#124;+&gt;](../../test/epsil/applications/quantum-computing.epsil#L488) | 3 steps | Compiled |
| 72 | [phase damping](../../test/epsil/applications/quantum-computing.epsil#L495) | 2 steps | Compiled |
| 73 | [ten rounds of decay](../../test/epsil/applications/quantum-computing.epsil#L506) | 4 steps | Compiled |
| 74 | [CHSH reaches Tsirelson's bound, exactly](../../test/epsil/applications/quantum-computing.epsil#L555) | 1 step | Compiled |
| 75 | [&#124;+&gt; is on the x axis](../../test/epsil/applications/quantum-computing.epsil#L592) | 2 steps | Compiled |
| 76 | [S&#124;+&gt; is on the y axis](../../test/epsil/applications/quantum-computing.epsil#L593) | 2 steps | Compiled |
| 77 | [T&#124;+&gt;](../../test/epsil/applications/quantum-computing.epsil#L597) | 2 steps | Compiled |
| 78 | [Ry(pi/3)&#124;0&gt;](../../test/epsil/applications/quantum-computing.epsil#L599) | 2 steps | Compiled |
| 79 | [depolarizing shrinks the Bloch vector](../../test/epsil/applications/quantum-computing.epsil#L606) | 1 step | Compiled |
| 80 | [amplitude damping on the sphere](../../test/epsil/applications/quantum-computing.epsil#L618) | 2 steps | Compiled |
| 81 | [superdense output is a basis state](../../test/epsil/applications/quantum-computing.epsil#L648) | 4 steps | Compiled |
| 82 | [swap test on equal states](../../test/epsil/applications/quantum-computing.epsil#L671) | 6 steps | Compiled |
| 83 | [swap test on orthogonal states](../../test/epsil/applications/quantum-computing.epsil#L676) | 4 steps | Compiled |
| 84 | [swap test on &#124;0&gt; and &#124;+&gt;](../../test/epsil/applications/quantum-computing.epsil#L682) | 3 steps | Compiled |
| 85 | [GHZ &lt;XXX&gt;](../../test/epsil/applications/quantum-computing.epsil#L706) | 2 steps | Compiled |
| 86 | [GHZ &lt;XYY&gt;, &lt;YXY&gt;, &lt;YYX&gt;](../../test/epsil/applications/quantum-computing.epsil#L707) | 2 steps | Compiled |
| 87 | [GHZ &lt;ZZI&gt; (qubits 0 and 1 agree)](../../test/epsil/applications/quantum-computing.epsil#L708) | 2 steps | Compiled |
| 88 | [Mermin value](../../test/epsil/applications/quantum-computing.epsil#L715) | 2 steps | Compiled |
| | **sparse-matrices** | | |
| 89 | [the stencil agrees with the matrix](../../test/epsil/applications/sparse-matrices.epsil#L556) | false for true | Both |
| | **compression-codecs** | | |
| 90 | [arithmetic low end](../../test/epsil/applications/compression-codecs.epsil#L534) | 1 step | Compiled |
| 91 | [arithmetic high end](../../test/epsil/applications/compression-codecs.epsil#L535) | 1 step | Compiled |
| 92 | [arithmetic width = product of probabilities](../../test/epsil/applications/compression-codecs.epsil#L536) | 419,562 steps | Compiled |
| | **discrete-event-simulation** | | |
| 93 | [M/M/1 rho 0.8](../../test/epsil/applications/discrete-event-simulation.epsil#L543) | 3 steps | Compiled |
| 94 | [M/M/1 Little](../../test/epsil/applications/discrete-event-simulation.epsil#L549) | 1.332e-15 at zero | Compiled |
| 95 | [Erlang C(2, 1/2)](../../test/epsil/applications/discrete-event-simulation.epsil#L650) | 1 step | Both |
| 96 | [repair chain](../../test/epsil/applications/discrete-event-simulation.epsil#L857) | 2 steps | Compiled |
| 97 | [repair chain: mean down](../../test/epsil/applications/discrete-event-simulation.epsil#L859) | 2 steps | Compiled |
| 98 | [repair chain: crew use](../../test/epsil/applications/discrete-event-simulation.epsil#L861) | 1 step | Compiled |
| | **machine-learning** | | |
| 99 | [group means, setosa](../../test/epsil/applications/machine-learning.epsil#L112) | 1 step | Both |
| 100 | [training means](../../test/epsil/applications/machine-learning.epsil#L148) | 1 step | Both |
| 101 | [min-max scaled flower is exact](../../test/epsil/applications/machine-learning.epsil#L233) | 1 step | Both |
| 102 | [trace of the covariance](../../test/epsil/applications/machine-learning.epsil#L581) | 1 step | Compiled |
| 103 | [mean CV accuracy](../../test/epsil/applications/machine-learning.epsil#L705) | 1 step | Compiled |
| 104 | [F1](../../test/epsil/applications/machine-learning.epsil#L712) | 1 step | Compiled |
| | **signal-processing** | | |
| 105 | [dft4 exact](../../test/epsil/applications/signal-processing.epsil#L66) | 8 steps, 1.225e-16 at zero | Compiled |
| 106 | [dft8 X1 exact](../../test/epsil/applications/signal-processing.epsil#L72) | 8.882e-16 at zero | Compiled |
| 107 | [bluestein n = 12, exact bin 2](../../test/epsil/applications/signal-processing.epsil#L162) | 3 steps | Compiled |
| 108 | [hann(5) exact](../../test/epsil/applications/signal-processing.epsil#L254) | 1 step | Compiled |
| 109 | [blackman(9)&#91;2&#93; exact](../../test/epsil/applications/signal-processing.epsil#L256) | 1 step | Compiled |
| 110 | [hann(8, sym=False)&#91;2&#93;](../../test/epsil/applications/signal-processing.epsil#L258) | 1 step | Compiled |
| 111 | [butter2 a2 exact](../../test/epsil/applications/signal-processing.epsil#L334) | 2 steps | Compiled |
| 112 | [haar a3](../../test/epsil/applications/signal-processing.epsil#L594) | 1 step | Compiled |
| 113 | [haar d3](../../test/epsil/applications/signal-processing.epsil#L595) | 1 step | Compiled |
| 114 | [haar d2](../../test/epsil/applications/signal-processing.epsil#L596) | 4 steps | Compiled |
| 115 | [haar d1](../../test/epsil/applications/signal-processing.epsil#L597) | 1 step | Compiled |
| 116 | [haar energy](../../test/epsil/applications/signal-processing.epsil#L598) | 2 steps | Compiled |
| 117 | [d4 sum](../../test/epsil/applications/signal-processing.epsil#L604) | 1 step | Compiled |
| 118 | [d4 norm](../../test/epsil/applications/signal-processing.epsil#L605) | 3 steps | Compiled |
| 119 | [d4 shift orthogonal](../../test/epsil/applications/signal-processing.epsil#L606) | 5.551e-17 at zero | Compiled |
