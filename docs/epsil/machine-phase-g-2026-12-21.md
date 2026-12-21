# Standalone machine compiler, Phase G

## Baseline at 0c9dbadf0

Inventory the same 44 entries on both routes, including two module trees.
A compile means a closed program was generated. For machine correctness
require two runs of a single link, compare results, logs and errors with
an independent interpreter, and explain any difference by a separate
machine calculation. An unexplained difference stays unverified. For
unchanged success also require the original final count and no failure
output. Counts describe these programs and inputs only.

The interpreter passed 27/44. Sixteen reported failed checks and one
stopped completing checks after an error. Structured compilation produced
12 artifacts. Ten matched completely (627 checks). Sparse matrices matched
including its failure. Discrete event simulation needs separate accounting
for five more failures. The other 32 include four parser refusals for
embedded LaTeX and two module entries outside the standalone linker.

| Application | Interpreter passed/total | First structured result |
| --- | ---: | --- |
| analysis-notebook | 119/121 | LaTeX between `$…$` is not available here |
| automatic-differentiation | 66/67 | Unsupported program operation `DeclareConformance`. |
| bioinformatics | 42/42 | 42 passed, 0 failed |
| calendar-and-scheduling | 89/89 | 89 passed, 0 failed |
| chemistry | 54/57 | Unresolved machine binding `LCM`. |
| circuits-and-control | 67/67 | Cannot lower matrix powers. |
| combinatorics-and-sequences | 164/164 | Cannot select an overload of `derangements`. |
| compression-codecs | 47/47 | Unresolved machine binding `Log2`. |
| computational-geometry | 63/63 | Unknown protocol receiver. |
| data-structures | 56/56 | 56 passed, 0 failed |
| data-wrangling | 103/110 | Unresolved machine binding `Append`. |
| discrete-event-simulation | 85/86 | 80 passed, 6 failed |
| engineering-units | 142/145 | LaTeX between `$…$` is not available here |
| error-correcting-codes | 83/83 | 83 passed, 0 failed |
| generic-algebra | 120/120 | Unsupported program operation `DeclareConformance`. |
| geodesy | 95/97 | Multi-file entry requires module linking. |
| graph-algorithms | 64/64 | 64 passed, 0 failed |
| hashes-and-ciphers | 40/40 | 40 passed, 0 failed |
| interpolation-quadrature | 63/66 | Unresolved machine binding `Zeros`. |
| linear-algebra | 81/81 | Cannot identify a dynamic matrix product. |
| logic-and-sets | 120/120 | 120 passed, 0 failed |
| machine-learning | 50/53 | Unresolved machine binding `PopulationVariance`. |
| mathematical-physics | 157/159 | LaTeX between `$…$` is not available here |
| monkey-interpreter | 30/30 | 30 passed, 0 failed |
| number-theory | 72/72 | Unresolved machine binding `PowerMod`. |
| ode-solvers | 49/49 | Unsupported program operation `MemberCall`. |
| optimization | 38/42 | Unresolved machine binding `Derivative`. |
| orbital-mechanics | 56/56 | 56 passed, 0 failed |
| pde-and-structures | 65/65 | Cannot reorder effectful operands. |
| polynomial-algebra | 64/64 | Unresolved machine binding `x`. |
| probability-and-simulation | 155/157 | Unresolved machine binding `PDF`. |
| quantitative-finance | 73/80 | Unresolved machine binding `ReplaceAll`. |
| quantum-computing | 75/75 | Unresolved machine binding `i`. |
| rendering-and-color | 118/118 | Unresolved machine binding `Fract`. |
| rewrite-rules-and-transforms | 144/144 | Cannot preserve these function attributes. |
| robot-kinematics | 78/80 | Multi-file entry requires module linking. |
| search-and-puzzles | 50/50 | Cannot reorder effectful operands. |
| signal-processing | 69/69 | Unresolved machine binding `i`. |
| sparse-matrices | 59/60 | 59 passed, 1 failed |
| statistics | 86/90 | Unresolved machine binding `Inverse`. |
| symbolic-calculus | 110/110 | Cannot preserve these function attributes. |
| tensor-calculus | 144/144 | LaTeX between `$…$` is not available here |
| text-and-data | 47/47 | 47 passed, 0 failed |
| verified-numerics | 109/114 | Cannot reorder effectful operands. |

## Ten passing programs

Node 26.13.0, same 18-core host under the box lock, separate processes.
I measures one complete interpret invocation per source on a fresh engine
with machine precision and JIT off, including parse and check, excluding
engine creation and reading the entry file. The compiler includes its
preparation. After a warm-up take five fresh preparations, each linked
once and run once then ten more times. Report medians, with R the median
batch mean. Bytes sum generated function bodies including helpers.
Link time is in microseconds. Other times are milliseconds.

| Program | I | Compile | Link µs | First | R | Bytes | I/R | Break-even runs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| graph-algorithms | 4120.39 | 259.32 | 2.75 | 27.16 | 23.56 | 32964 | 174.9× | 1 |
| bioinformatics | 1575.00 | 157.31 | 1.79 | 32.79 | 33.24 | 23156 | 47.4× | 1 |
| calendar-and-scheduling | 4822.58 | 206.12 | 1.58 | 6.25 | 5.47 | 28729 | 880.9× | 1 |
| monkey-interpreter | 21953.09 | 333.07 | 1.75 | 12.19 | 10.76 | 44475 | 2041.1× | 1 |
| text-and-data | 1981.79 | 223.74 | 1.75 | 4.72 | 4.83 | 32798 | 410.4× | 1 |
| orbital-mechanics | 1627.24 | 217.57 | 1.71 | 6.87 | 5.64 | 29573 | 288.5× | 1 |
| error-correcting-codes | 7858.36 | 243.38 | 1.71 | 30.39 | 28.43 | 36885 | 276.4× | 1 |
| hashes-and-ciphers | 2010.25 | 151.93 | 1.71 | 7.74 | 6.99 | 19333 | 287.7× | 1 |
| data-structures | 8929.60 | 264.06 | 1.79 | 6.69 | 6.16 | 33748 | 1449.4× | 1 |
| logic-and-sets | 15336.37 | 217.42 | 1.79 | 50.50 | 47.84 | 38913 | 320.6× | 1 |

Break-even is the first positive n with C + L + F + (n − 1)R ≤ nI.
All ten recovered preparation in one invocation here. I/R compares whole
source execution to replay. It includes avoided parsing and checking and
does not isolate arithmetic throughput. Single references, host load,
warm process caches and sub-millisecond linking limit reproducibility.

## Reference differences

These are observed symptoms on the interpreter alone. A machine engine
can retain rational or symbolic intermediates. It is an independent
reference, with no guarantee that its intermediate values are doubles.

- Analysis notebook differed by about 4e−15 in both Stirling estimates.
- Automatic differentiation's one-step Newton solution rounded off target.
- Chemistry showed last-place mass differences for calcium hydroxide,
  hydrated copper sulfate and calcium phosphate.
- Data wrangling showed decimal residue in south stats, north pivot,
  column totals, grand total, daily and weekend revenue. Money rounding
  dropped the final cent on 1234567.005.
- Discrete events rounded Erlang C to 0.09999999999999999.
- Engineering units differed on relative roughness, equivalent laminar
  pressure formulas and the converted pressure drop.
- Geodesy missed latitude cosine by 1.11e−16 and Clarke inverse flattening
  by 7.62e−12.
- Interpolation missed two references for the same logarithmic integral
  and a high-precision quarter-circle target.
- Machine learning differed on setosa means, training means and an exact
  min-max scaling check.
- Mathematical physics returned energy 0.9999839979304207 and retained
  an unevaluated hypergeometric expression for Laguerre.
- Optimization received NaN instead of a list. Five diagnostics including
  dependent failures left four checks unexecuted.
- Probability retained expressions in e for theoretical correlation and
  variance reduction.
- Finance missed half-up rounding, exact cents, formatted money, final
  amortization, mean return and two Kelly fractions.
- Robot kinematics counted two boundary solutions instead of one and
  rounded a cubic midpoint to 0.7999999999999998.
- Sparse matrices failed exact stencil agreement.
- Statistics differed on variance, slope and intercept. The Pearson tail
  gave zero for a reference near 2e−18.
- Verified numerics missed the H30 error bound, high precision target,
  e enclosure and containment of two Krawczyk coordinates.

## Reproduction

Run separately under the box lock, in the same checkout.

```sh
node --import tsx benchmarks/epsil-machine-reference.mts > /tmp/epsil-reference.jsonl
node --import tsx scripts/epsil-structured.mts --json
node --import tsx benchmarks/epsil-structured.mts --reference /tmp/epsil-reference.jsonl
```
