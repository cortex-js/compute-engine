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

## Phase G at 19ae84604

| Metric out of 44 | Before | After |
| --- | ---: | ---: |
| Whole programs compiled | 12 | 15 |
| Correct on the tested inputs within machine semantics | 12 | 15 |
| All original checks passing unchanged | 10 | 10 |

The second row includes the independent calculations below for both
revisions. Eleven final artifacts agree with their JIT-off references
including output. Four differ where the reference retains exact
intermediates. Each of the fifteen was linked once and run twice, with
identical summaries and lines on replay and no engine boxing during
link or execution. The ten still pass all 627 checks. Across the fifteen,
911 of 942 checks pass. The other 31 are still reported as failures.
The 25 declines include both directory entries. Four parser errors remain.

| Program | Interpreter | Artifact | Failed checks shared with reference |
| --- | ---: | ---: | ---: |
| sparse-matrices | 59/60 | 59/60 | 1 |
| discrete-event-simulation | 85/86 | 80/86 | 1 |
| compression-codecs | 47/47 | 44/47 | 0 |
| machine-learning | 50/53 | 47/53 | 3 |
| signal-processing | 69/69 | 54/69 | 0 |

### Independent checks of the differences

Recomputed with JavaScript numbers, the source data and the formulas
below, outside the generated artifacts. The [application tests](../../test/epsil/machine-applications.test.ts)
pin the actual values and labels in order. They derive the check total
from each unchanged source. No approximate comparison enters these tests.

- **Sparse matrices.** At (1,1), evaluating the five-point numerator
  then dividing by 0.2² gives 6.598300562505254. Multiplying by the
  scaled row first gives 34.54915028125262 minus two contributions
  of 13.975424859373684, or 6.598300562505255 after compensation.
- **Discrete events.** For ρ = 4/5, dividing ρ and ρ² by 1−ρ gives
  4.000000000000001 and 3.2000000000000015. Subtracting 4 and 4ρ
  leaves nonzero residuals in Little's law. With t = (0.5²/2)×2/1.5,
  t/(1.5+t) gives 0.09999999999999999 on both routes. Starting at
  w₀ = 1 and multiplying the previous weight by (5−k), then by 0.1,
  then dividing by min(k,2)×(1/3), changes all five normalized repair
  probabilities. Their first moment is 0.9784369340122341. Capping k
  at two and dividing the moment by two gives 0.45323445989816497.
- **Compression.** Accumulate frequencies 5,2,1,1,2 each divided by 11
  in sorted symbol order. Recover each low bound by subtracting its
  probability from its high bound. Successive affine substitutions for
  abracadabra give 0.2787886510028143 and 0.27878882624976403, each
  below the rounded exact endpoint. Subtraction gives
  1.7524694972959054e−7 versus 1.7524694974069623e−7 by the product.
- **Machine learning.** The two column means and the min-max transform
  agree with the reference on their computed values. The reference
  prints some targets as fractions. Recomputing population variances
  with the two-pass correction, standardizing all 30 rows, centering
  and taking squared column norms over 29 gives diagonal entries
  1.0344827586206895, 1.0344827586206897, 1.03448275862069 and
  1.0344827586206902. Summing their deviations from one then adding
  four reproduces the compensated trace 4.13793103448276. Sequential
  mean of [1,2/3,1,1,1] gives 0.9333333333333332. For class three,
  2×0.8/(1+0.8) gives 0.888888888888889.
- **Signal processing.** Separate cosine and sine dot products with
  angle −2πjk/n reproduce all three direct transform failures, including
  1.224646799147353e−16i in the four-sample transform and a real
  residual of −8.881784197001252e−16 in bin one of eight. The twelve
  sample exact check also uses the direct transform. cos(π/2) and
  cos(3π/2) explain both Hann tests. The compensated Blackman sum
  agrees with 0.42−(0.08+0.5cos(π/2)). Substituting K = tan(π/8)
  and a = 2sin(π/4)K into (1−a+K²)/(1+a+K²) gives 0.3333333333333334.
  Three pairwise Haar stages multiply each input by 1/√2 before adding
  or subtracting. All four coefficient groups differ and their squared
  norm is 445.9999999999999. Dividing [1+√3,3+√3,3−√3,1−√3] by 4√2
  gives filter sum 1.414213562373095, squared norm 0.9999999999999997
  and lag-two dot product 5.551115123125783e−17.

### Implementation and limits

A binding inventory and trial lowerings found fewer missing services
in compression and learning than in rendering (36 candidate names).
Signal processing needed eight and reused several of the same kernels.
Service counts alone miss ordering, shape and generic dispatch barriers.

The verified plan still owns lexical identities and required services.
The scalar IR supplies Log2. Population variance and numeric vector
ArgMax use the existing compiled collection path on demand. A unary
broadcastable real function can erase its annotation when its expression
uses its parameter and already threads through pointwise operations.
Products and powers stay excluded because of matrix dispatch. Record
calls resolve an own procedure field once before evaluating arguments.
The private runtime uses complex.js arithmetic and the existing Bessel
and sinc functions. Complex comparison checks components exactly and
printing retains small components. Simplify accepts only already concrete
numbers and lists of them. There is no symbolic evaluation at runtime.

Review also exposed differences outside the fifteen observed paths.
The compiler now declines a detected operand permutation across a
subtraction, unsupported Round arity and direct calls returning possible
unhandled errors in statement position. This last analysis follows
direct named calls through conditional results. It does not prove general
diagnostic propagation through assignments or indirect calls. Rejecting
every potentially failing initializer also rejected the calendar program's
valid date parser. Mutable instances compare by identity. A set no longer
matches a list pattern. List interpolation and tuple output have differential
tests. Character versus string type tests were still open at this point
(CE-4012, addressed below). None of these changes enables
automatic selection, notebook execution or a new public API.

### Toward twenty

The next five are not established. Investigate generic conformance and
receiver resolution together for generic algebra, automatic differentiation
and geometry. The latter two also need determinant or symbolic services.
Quantum computing now reaches Trace but requires complex tensor operations.
ODE solvers now stops at a reordered subtraction and also needs a symbolic
Jacobian and substitution. Interpolation reaches LegendreP and still
requires polynomial and symbolic operations. Module linking would reach
two entries with independent reference failures. Search and puzzles
distinguishes a computed rational from a decimal after mutable updates.
A double alone cannot answer that test. Keep declining until analysis
can prove it. Twenty unchanged passes is a separate, harder target.

### Timings after expansion

Same harness and interpreter samples as above. Totals of application
medians changed from 2273.91 to 2277.18 ms compile, 185.31 to 186.92 ms
first run and 172.92 to 177.10 ms replay. Bodies stayed at 119 and grew
from 320574 to 320673 bytes. The small replay increase is concentrated
in graph algorithms and logic and sets. One pair of runs cannot establish
a regression. All ten still break even in one run.

| Program | Compile ms | Link µs | First ms | Replay ms | Bytes | I/R |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| graph-algorithms | 256.69 | 3.58 | 26.21 | 24.97 | 32964 | 165.0× |
| bioinformatics | 156.69 | 1.29 | 33.08 | 32.95 | 23156 | 47.8× |
| calendar-and-scheduling | 200.66 | 1.50 | 5.57 | 5.47 | 28753 | 882.0× |
| monkey-interpreter | 342.18 | 1.58 | 12.14 | 10.65 | 44475 | 2060.4× |
| text-and-data | 218.06 | 1.50 | 4.89 | 4.83 | 32798 | 410.1× |
| orbital-mechanics | 207.93 | 1.71 | 6.77 | 5.67 | 29573 | 287.0× |
| error-correcting-codes | 239.36 | 1.79 | 32.18 | 28.69 | 36960 | 273.9× |
| hashes-and-ciphers | 161.69 | 1.63 | 7.15 | 6.56 | 19333 | 306.4× |
| data-structures | 280.10 | 1.75 | 6.63 | 6.12 | 33748 | 1458.2× |
| logic-and-sets | 213.83 | 1.67 | 52.29 | 51.18 | 38913 | 299.7× |

### Validation

Type checks, dependency cycle check, lint, structural scans and issue
lint passed. The 21 focused suites passed 989 tests and 155 snapshots.
The clean core run at 19ae84604 passed 5,782 tests with 12 skipped and
1,357 snapshots unchanged. The two edited test files add 26 differential
and decline cases plus five full-program cases. The complete nightly
suite was green at the baseline and was not rerun for this private target.

## Semantic integrity after the independent review

Baseline de3ccb1f0 already declined the reported mixed subtraction and
two-argument Round. It also fixed mutable identity, set patterns, the
reported tuple formatting and discarded error cases. The character
classifier still returned [1,1] where the interpreter returned [1,2].
Floor and Ceil with a step could still throw after a print. The issue
was broader than a missing operator. The emitter was choosing predicates
after erasure, accepting services by name and using a partial ordering of
the surviving source occurrences.

### What the plan now establishes

- The checked program supplies constructor layouts. The plan resolves
  predicates for protocol dispatch and type tests before erasure. It
  checks the pointwise argument restriction on broadcastable real
  functions against binding identities. JavaScript still owns lexical
  scopes and calls. Scalar slices and tensor kernels still use the shared
  optimizing IR.
- For potentially effectful additions, products and comparisons, match
  operand identities in checked order. A reversed binary pair can be
  evaluated once in reverse order. Flattened computations require a
  complete ordered correspondence after removing literals. A synthesized
  operation without a parent origin may have at most one evaluation
  beyond constants and immutable scalar reads. This admits the product
  of a transformed signal and an immutable length inside a quotient.
  Simply ignoring unknown positions accepted reordered effects. Rejecting
  every synthesized product also lost that safe signal computation.
- Print sites receive stable indices during the plan walk, including
  untaken branches. A local binding named Print has no host effect.
  The plan selects service slots and checks supported arities as lowering
  requests them, before constructing the entry. Variadic calls with
  unknown counts require an unrestricted target. A fixed-arity callback
  needs a known consumer, such as a map, pipe or direct parameter whose
  uses agree. Unknown alias flows decline. Numerical kernels are still
  requested only when used.
- A character and a single-grapheme string compare by text. Only plans
  with a text type test or corresponding protocol receiver retain the
  character distinction internally. The collection services share the
  same algorithms with a selected element reader. Classifying by string
  length would misclassify the literal "a". Rejecting every string test
  would lose the table sorter in text-and-data. The tagged representation
  fixes CE-4012 through indexing, iteration, callbacks and collections.
- Matching, arithmetic and equality share collection predicates. Mutable
  objects and arrays compare by identity, including when nested. A list
  pattern excludes sets, tuples and mutable arrays. Records exclude
  mutable objects, quantities, errors and complex numbers. First and Last
  use the supplied default only for an empty collection and still evaluate
  the arguments in order.

### Validation and remaining boundaries

The review witnesses are covered by value, shape, output, identity and
pre-entry decline tests. For the mixed subtraction, unsupported rounding
and dropped diagnostic, separate JIT-off tests pin the reference result,
output and diagnostic count even though no artifact is admitted.

A fresh ten-program reference and the 44-entry survey preserved 15
compilations, 15 machine-correct results on the assessed inputs and 10
unchanged passes (627 checks). The five programs with numerical differences
still report the same 31 failures. No comparison tolerance, precision
change, fallback or application edit was used.

The plan does not prove arbitrary canonical rewrites or model all error
flows through stored values. The target signature check establishes call
arity. It does not prove every runtime operand rank, unit or domain.
Exact rational provenance through mutable storage remains unsupported.
Character tags are private machine values, with no change to the public
API. Keep structured compilation opt-in and recheck those boundaries
before widening the default or enabling notebook execution.

### Review comparison

Use the reproduction commands above, selecting the ten table entries for
the fresh interpreter reference. Run the structured benchmark on both
checkouts with that reference. Node 26.13.0 on the same host, under the
box lock. Two pairs of processes ran in opposite order. Each process
uses the warm-up, five preparations and ten replays described above.

The first implementation raised total replay from 177.14 to 187.40 ms
and from 175.26 to 181.69 ms in the reversed pair. Monkey Interpreter
rose from 10.62 to 13.69 ms and from 10.43 to 13.40 ms. The final version
compares unequal primitives without walking object representations, keeps
a single array guard in list classification and avoids the whole-collection
branch for scalar comparisons. Monkey Interpreter then took 11.05 ms.
The table compares the first baseline and the final rerun. Arrows give
before and after. Single values refer to the final compiler or the common
interpreter sample. Every application still broke even on the first run.

| Program | I ms | Compile ms | Link µs | First ms | Replay ms | I/R | Bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| graph-algorithms | 3896.15 | 251.90 → 255.60 | 2.79 | 26.76 | 23.33 → 23.89 | 163.1× | 32964 |
| bioinformatics | 1776.28 | 166.08 → 157.82 | 1.54 | 33.74 | 33.33 → 33.51 | 53.0× | 23151 |
| calendar-and-scheduling | 4452.73 | 204.25 → 207.64 | 1.62 | 5.70 | 5.38 → 5.46 | 815.7× | 28590 |
| monkey-interpreter | 19844.48 | 327.25 → 329.81 | 1.54 | 12.62 | 10.62 → 11.05 | 1795.7× | 44328 |
| text-and-data | 1833.78 | 215.09 → 221.17 | 1.50 | 4.86 | 4.76 → 4.98 | 367.9× | 32759 |
| orbital-mechanics | 1835.74 | 202.71 → 208.68 | 1.83 | 7.54 | 5.66 → 6.56 | 279.9× | 29573 |
| error-correcting-codes | 7207.90 | 237.70 → 243.17 | 1.75 | 30.66 | 28.51 → 28.79 | 250.4× | 36704 |
| hashes-and-ciphers | 2001.46 | 142.76 → 151.87 | 1.50 | 7.50 | 6.88 → 6.79 | 294.7× | 19333 |
| data-structures | 9006.62 | 290.31 → 269.79 | 1.67 | 7.13 | 6.67 → 6.36 | 1417.2× | 33647 |
| logic-and-sets | 13545.98 | 207.92 → 210.98 | 1.79 | 55.06 | 52.00 → 53.89 | 251.4× | 38913 |

The sum of medians changed from 2245.97 to 2256.52 ms for compilation,
186.78 to 191.56 ms for first execution and 177.14 to 181.29 ms for
replay (+2.3%). The same 119 bodies occupy 319962 bytes, down 711.
Orbital mechanics remains slower in these samples. The final run alone
cannot establish the size of a sustained regression. The full survey
was byte-identical before and after the comparison fast paths.

The focused run passed 1,016 tests in 21 suites and all 155 snapshots.
The differential file gained 27 cases. Type checks, dependency checks,
issue lint, code lint and structural scans passed.
