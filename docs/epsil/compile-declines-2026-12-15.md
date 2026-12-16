# Which compiler changes would help Epsil applications? 2026-12-15

See the [December 16 ranking](compile-declines-2026-12-16.md) for the
remaining declines after protocol dispatch, common fields and captures.

## Ranking for unchanged source

**Start with result aliases (CE-3240).** Five functions accounting for 4,071.59 ms of interpreter self time passed the equivalent expansion. For a second change, numeric row binding (CE-3268) brings the projected total to **seven functions and 5,622.72 ms**. For the largest function count, pair result aliases with integer loop inference (CE-3230) instead. That yields **nine functions and 4,356.07 ms**.

These are candidates for changes to the JavaScript compiler. The original ranking used scratch controls. The follow-up measurement below tests six implemented changes. The evidence is the value of a scratch control that supplies the fact the compiler would have to prove or performs the lowering it would have to implement. The original programs stay as written. A compiler must still decline when the proof fails.

### Best sets of analysis fixes

Only gaps with a complete path to a matching value enter this table. A function earns credit once, when the set contains **every** cause on its successful path. Ties on time favor more functions and ties on count favor more time. Each row is optimized independently. The numbers are incremental to the 95 closed successes.

| Fixes | Most time | Functions | Self ms | Most functions | Functions | Self ms |
|---|---|---|---|---|---|---|
| 1 | CE-3240 | 5 | 4,071.59 | CE-3240 | 5 | 4,071.59 |
| 2 | CE-3240 + CE-3268 | 7 | 5,622.72 | CE-3230 + CE-3240 | 9 | 4,356.07 |
| 3 | CE-3240 + CE-3258 + CE-3268 | 9 | 5,971.68 | CE-3230 + CE-3232 + CE-3240 | 12 | 4,399.92 |
| 4 | CE-3240 + CE-3264 + CE-3266 + CE-3268 | 9 | 6,600.92 | CE-3230 + CE-3232 + CE-3240 + CE-3268 | 14 | 5,951.04 |
| 5 | CE-3240 + CE-3258 + CE-3264 + CE-3266 + CE-3268 | 11 | 6,949.88 | CE-3230 + CE-3232 + CE-3240 + CE-3258 + CE-3268 | 16 | 6,300.01 |
| 6 | CE-3230 + CE-3240 + CE-3258 + CE-3264 + CE-3266 + CE-3268 | 15 | 7,234.36 | CE-3230 + CE-3232 + CE-3240 + CE-3248 + CE-3258 + CE-3268 | 18 | 6,468.21 |
| 7 | CE-3230 + CE-3240 + CE-3258 + CE-3260 + CE-3264 + CE-3266 + CE-3268 | 16 | 7,441.06 | CE-3230 + CE-3232 + CE-3240 + CE-3248 + CE-3258 + CE-3260 + CE-3268 | 19 | 6,674.91 |
| 8 | CE-3230 + CE-3240 + CE-3248 + CE-3258 + CE-3260 + CE-3264 + CE-3266 + CE-3268 | 18 | 7,609.26 | CE-3230 + CE-3232 + CE-3240 + CE-3248 + CE-3258 + CE-3264 + CE-3266 + CE-3268 | 20 | 7,446.41 |
| 9 | CE-3230 + CE-3232 + CE-3240 + CE-3248 + CE-3258 + CE-3260 + CE-3264 + CE-3266 + CE-3268 | 21 | 7,653.11 | CE-3230 + CE-3232 + CE-3240 + CE-3248 + CE-3258 + CE-3260 + CE-3264 + CE-3266 + CE-3268 | 21 | 7,653.11 |
| 10 | CE-3230 + CE-3232 + CE-3240 + CE-3248 + CE-3258 + CE-3260 + CE-3262 + CE-3264 + CE-3266 + CE-3268 | 22 | 7,654.02 | CE-3230 + CE-3232 + CE-3240 + CE-3248 + CE-3258 + CE-3260 + CE-3262 + CE-3264 + CE-3266 + CE-3268 | 22 | 7,654.02 |

The four-fix time winner illustrates why the ranking changes. Keeping integer degree results and specializing a scalar multiplier separately win no measured call. Together with alias resolution they bring in polynomial division and the Sturm chain. They displace digit width at this budget. A first-error count would miss that joint payoff.

### Functions behind the estimates

| Required fixes | Functions with a matching control | Self ms |
|---|---|---|
| CE-3240 | `circumcenter`, `deCasteljau`, `padd`, `pmul`, `trim` | 4,071.59 |
| CE-3268 | `ode-solvers/combine`, `polynomial-algebra/signChanges` | 1,551.12 |
| CE-3240 + CE-3264 + CE-3266 | `pdivmod`, `sturmSequence` | 978.20 |
| CE-3258 | `mdPad`, `make` | 348.96 |
| CE-3230 | `shortestDyadic`, `lowBit`, `bitUnion`, `nextPowerOfTwo` | 284.48 |
| CE-3260 | `winding` | 206.70 |
| CE-3248 | `aTimes`, `orderConditions` | 168.20 |
| CE-3232 | `reduceForm`, `julianDate`, `flows` | 43.85 |
| CE-3248 + CE-3262 | `rowSums` | 0.91 |

Ablation in polynomial-algebra used all 16 combinations of expanding return aliases, expanding parameter aliases, declaring the degree result integer and declaring the multiplier real. The recorded trim, padd and pmul calls required only the first. pdivmod required the first, third and fourth. sturmSequence also needed the inferred result of prem resolved through its parameter alias. CE-3240 here covers both written and inferred results. Spelling out only the result in circumcenter and deCasteljau worked too. The row argument of signChanges was varied separately. The table counts one issue once even when several helpers require it.

### What else would require a design or a stronger proof?

These controls also gave matching values. Their changes can restrict inputs, specialize a callback, move an effect or change representation. They show where a compiler design could help. They receive no credit in the main ranking.

| Conditions | Matching controls | Self ms |
|---|---|---|
| Calling a parameter (C004) + Variable precision (C034) | `tanhSinh` | 1,006.15 |
| Rectangular matrix declaration (C042) | `fitLogistic`, `machine-learning/powerIteration` | 641.42 |
| CE-3230 + Runtime protocol selection (C043) | `lowerBound` | 372.14 |
| Array cell representation (C005) + Store lacks an integer proof (C057) | `partitionTable` | 341.29 |
| Array cell representation (C005) + Effect in a lazy comprehension (C022) | `sieve` | 232.65 |
| CE-3230 + Division into an integer local (C063) | `oddPart` | 170.01 |
| CE-3230 + Division into an integer local (C063) + PowerMod argument type (C066) | `strongProbablePrime` | 111.12 |
| Function value in data or a local (C012) | `symplecticEuler`, `sylvester` | 87.29 |
| Array cell representation (C005) | `coinWays`, `fewestCoins` | 46.37 |
| CE-3244 + Calling a parameter (C004) | `romberg` | 31.01 |
| Formatting a computed real (C061) | `toBits` | 17.90 |
| Integer result without proof (C047) | `quantitative-finance/dayNumber` | 7.63 |
| Calling a parameter (C004) | `richardson` | 6.67 |
| Composite result proof (C067) + Real list assigned to integer list (C108) | `arithDecode` | 6.22 |

For example, fitLogistic and powerIteration accept nested lists. A compiler cannot assume that every such list is rectangular. It could prove rectangularity of the closed argument, or check once outside the matrix operation if its cost permits. The tanhSinh control specializes both the integrand and precision. A general caller can supply a different function or a precision below the threshold. partitionTable(200) used a list to avoid an overflowing 32-bit array. A general integer array would need storage semantics beyond that test.

For comparison, if **all** those conditions could be met without changing the source, this is the sensitivity of the ranking. The C numbers in this table identify conditions below. The table assumes every condition can be satisfied.

| Fixes | Most time | Functions | Self ms | Most functions | Functions | Self ms |
|---|---|---|---|---|---|---|
| 1 | CE-3240 | 5 | 4,071.59 | CE-3240 | 5 | 4,071.59 |
| 2 | CE-3240 + CE-3268 | 7 | 5,622.72 | CE-3230 + CE-3240 | 9 | 4,356.07 |
| 3 | C042 + CE-3240 + CE-3268 | 9 | 6,264.13 | CE-3230 + CE-3232 + CE-3240 | 12 | 4,399.92 |
| 4 | C004 + C034 + CE-3240 + CE-3268 | 9 | 6,635.54 | CE-3230 + CE-3232 + CE-3240 + CE-3268 | 14 | 5,951.04 |
| 5 | C004 + C034 + C042 + CE-3240 + CE-3268 | 11 | 7,276.96 | C042 + CE-3230 + CE-3232 + CE-3240 + CE-3268 | 16 | 6,592.46 |
| 6 | C004 + C034 + C042 + CE-3240 + CE-3258 + CE-3268 | 13 | 7,625.92 | C042 + CE-3230 + CE-3232 + CE-3240 + CE-3258 + CE-3268 | 18 | 6,941.42 |

### Follow-up measurement of six fixes

All **16 predicted functions** compiled with CE-3230, CE-3232, CE-3240, CE-3264, CE-3266 and CE-3268 together. They accounted for 6,350.90 ms of the baseline’s 87,147.99 ms in declined functions (7.29%). This set tests the first two implementation tracks. The six-fix time winner above includes digit width instead of named record parameters.

| Source at d07ba1bf9 | Typed | Closed | Matched by harness | Uncompared | Different |
|---|---:|---:|---:|---:|---:|
| Baseline | 47 | 95 | 76 | 17 | 2 |
| Numeric changes alone | 52 | 99 | 80 | 17 | 2 |
| Aliases and rows alone | 47 | 105 | 86 | 17 | 2 |
| Combined | 52 | 112 | 92 | 18 | 2 |

Only the combined compiler accepted both `pdivmod` and `sturmSequence`. Neither patch alone accepted either recorded call. Together those functions accounted for 859.43 ms. The next stop in `isolate` was a join of two different types. The simultaneous list update in `squareFree` still declines, and the exact cancellation risk in CE-3254 remains.

The combined run retained every baseline success. Of the 17 new closed calls, 16 matched automatically. A separate field comparison verified the record from `reduceForm`. The two differences remain the known `lcg` cases (CE-3234). The program check summaries were unchanged, including the chemistry failure. The typed gain includes `pollardRho`, whose large recorded integer still prevents closed compilation.

The seventeenth closed success was `partialTrace`. The slowest call changed between runs. Replaying both inputs showed that the real Bell matrix now gives the expected diagonal matrix with entries ½. The baseline’s complex matrix still declines. The aliases-only run selected the positional Euler call to `tableau`, which declines, while the baseline and combined runs selected record constructors that compile. The 16-function estimate above excludes this call-dependent gain. Different calls to the same function can also have different costs, so the time figures measure function coverage only.

These runs used `npx tsx benchmarks/epsil-applications.mts --no-timing --json <file>` under the box lock on Node 26.13.0 with the harness defaults. Each ran all 26 unchanged programs once per mode. At this revision the same filter retained 738 functions. The earlier `pde-and-structures/atLength` is absent. All weights here come from the fresh baseline. The ranking above and traces below retain their original population.

### Follow-up measurement of digit widths, patterns and numeric tables

The next paired run used isolated worktrees at `696f6b524`, one with the
compiler changes below. Both ran all 26 unchanged programs on Node 26.13.0
under the box lock with
`npx tsx benchmarks/epsil-applications.mts --no-timing --json <file>`.
The harness defaults ran each program once per mode. Removing the 56
`check…` rows from 794 left the same 738 functions. The later merge
`9915d4003` changed five application files and is outside this comparison.

| Compiler | Typed | Closed | Matched by harness | Uncompared | Different |
|---|---:|---:|---:|---:|---:|
| Six fixes at `696f6b524` | 52 | 111 | 91 | 18 | 2 |
| With these changes | 55 | 122 | 101 | 19 | 2 |

Every earlier success remained. **Eleven additional closed calls and
three additional typed functions compiled.** The eleven functions took
879.03 ms of interpreter self time in this baseline. This measures coverage,
not speedup. No program check summary changed. Chemistry still had one
failing check. Both differences are the known `lcg` cases (CE-3234).

| Analysis | New closed successes | Also new typed successes |
|---|---|---|
| Digit width (CE-3258) | `mdPad`, `make` | both |
| Guarded cases (CE-3260) | `winding` | |
| Record fields and empty rows (CE-3248, CE-3262) | `rowSums`, `aTimes`, `orderConditions`, `rule`, `clenshawCurtis` | `clenshawCurtis` |
| Pair binders (CE-3250) | `macaulay`, `convexity` | |
| Whole-list simultaneous writes (CE-3242) | `leapfrog` | |

Nine of the eleven matched automatically. For the two quadrature records
the harness skips, a separate check compared both the lengths and all the
entries of `nodes` and `weights` at 4 and 16 against the interpreter. The
largest absolute difference was 2.23 × 10⁻¹⁶ or less. An existing success,
`branchStamp`, switched from a call with free symbols to a comparable one.
That accounts for the tenth additional automatic match.

Both runs picked a complex `partialTrace`, which declines. Replaying the
real Bell matrix as a closed argument on both compilers gave the diagonal
matrix with entries ½. This explains the earlier 112. The selected calls
also varied for `winding`, `mdPad`, `make` and `aTimes`. The harness keeps
only the first 160 characters of each printed call.

The new first declines help separate analysis from design work.

- The explicit map topic (CE-3256) works in `beWords`, which has no
  measured row. `encode` reaches the limit on partitioning a computed
  list and `decode` needs proof of an integer count. Both CRC programs
  reach integer argument checks. `millerRabin` and `factorize` reach the
  result proof for `oddPart`, where division can give a real.
- Starting a table with one row or a typed empty list (CE-3244, CE-3246)
  works in isolation. `romberg` still calls a function parameter.
  `squareFree` starts with an untyped empty list and reaches a computed
  simultaneous replacement inside `pgcd`. Compiling the polynomial
  remainder without an exactness strategy risks CE-3254.
- A numeric table field supports variable row lengths. It does not prove
  that a matrix is rectangular. `observedOrder` reaches a callback.
  `algebraicOrder` reaches a guarded comprehension over real pairs.
  Keep this exact test interpreted. The RK4 control in CE-3252 returned
  4 interpreted and 0 compiled. Four quarters gave 4 on both paths.
  Comparing an approximate residual with zero needs an explicit numerical
  policy, even though the residual itself passes the harness tolerance.
- A pair from an untyped list can still lack integer coordinates in
  `simpleGraph` and `kuhnMatching`. String indexing stops `smithWaterman`
  and `mazeMoves`. The sparse graph functions reach the `COO` parameter
  of `toCSR`.

### Rectangular matrix arguments after the sync

I repeated the command above on Node 26.13.0 under the box lock, comparing
clean `9915d4003` with both changes together. All 26 programs ran unchanged.
Both runs measured the same 737 non-check functions. The earlier
`symbolic-calculus.solveLinear` row was absent from both.

| Compiler | Typed | Closed | Matched by harness | Uncompared | Different |
|---|---:|---:|---:|---:|---:|
| Clean `9915d4003` | 52 | 111 | 91 | 18 | 2 |
| With both changes | 55 | 124 | 103 | 19 | 2 |

The eleven closed gains and three typed gains above held. Two more
closed calls compiled, with **no lost successes**. The 13 functions
accounted for 2,034.03 ms of baseline interpreter self time. This is
coverage. The run did not time compiled code. The slowest recorded input
changed for three gains, `mdPad`, `make` and `aTimes`. The harness matched
11 of the 13 gains and skipped the two record comparisons discussed
above. The only differences were the same two `lcg` cases (CE-3234).
Chemistry still reported one failing check.

In `machine-learning.epsil`, `fitLogistic` (1,029.98 ms) and
`powerIteration` (15.85 ms) both matched the interpreter on identical
recorded calls. Together they account for 1,045.83 ms of the gain.
The JavaScript compiler now preserves the caller's proof that a numeric
table is rectangular and has at least one row. The declared nested list
type alone allows ragged rows, so both typed attempts still decline.
Recursive calls keep the general row representation because a later call
can supply rows of different lengths.

### Known callbacks and literal precision, December 16

Both runs used Node 26.13.0 under the box lock, with the compiler loaded
from source in a detached worktree at `1030125a8`. The second run applied
only the compiler patch. The command was
`npx tsx benchmarks/epsil-applications.mts --no-timing --json <file>`.
The harness records the slowest interpreted call, so the selected inputs
can change. These are coverage counts, with no timing comparison.

All 26 unchanged programs ran, with the same 737 non-check functions.

| Compiler | Typed | Closed | Matched by harness | Uncompared | Different |
|---|---:|---:|---:|---:|---:|
| Clean `1030125a8` | 55 | 124 | 103 | 19 | 2 |
| With callback and precision changes | 55 | 127 | 105 | 20 | 2 |

The three new closed calls all used identical recorded inputs and
matched. No success was lost. The harness recorded a symbolic call of
`branchStamp` that reads `L` and `s` on the second run. Replaying the
baseline `branchStamp(1, 0, 3, 0)` matched. The same two `lcg` calls
differed (CE-3234), and chemistry still had one failing check.

**C004.** Calling the closed literal is sufficient for `richardson`.
In `romberg` the engine does not infer a numeric table from a callback
result. The lowered loop variable already holds rows, so the join can
use the same checked row conversion as a statically typed table. Both
original integrands agree with the interpreter in the regression tests.

**C034.** With callback lowering alone, `tanhSinh` reached
`N(sum(terms), digits)` and declined. Each original call supplies 40.
The precision proof checks every call to the specialization, including
recursive calls. The log and semicircle integrals agree with the
interpreter and with −π²/12 and π/4 to machine precision.

**Limits.** Free function names read inside a user body are captures.
Allowing the captured `decay` through `solveFixed` exposed the documented
amplification in [CE-3252](../../issues/CE-3252.md). For Dormand–Prince
the interpreter gave 4.790000626817823 and the provisional compiled
version gave 4.790050552986543. Both RK4 and Dormand–Prince
`observedOrder` calls remain interpreted. The provisional run also
selected `nodeV([], 2)`. The interpreter returned `Missing` and JavaScript
returned `NaN`, a permitted difference.

**Next declines.** Optimization's `bisect`, `secant`, `brent` and `golden`
now reach variant constructors (`gaveUp` or `converged`). The next
blocker for `fem1d` is `LinearSolve`. In `solveIVP` the compiler lacks a
list proof for the whole replacement of `fy`. The recorded `stages`
argument changed to a callback reading `u1`. A separate explicit
midpoint step with `decay`, t = 0, y = 1 and h = 1/16 matched the
interpreter. The typed entry points still lack a known callback.

### Callback results and LinearSolve, December 16

The comparison used Node 26.13.0 and
`npx tsx benchmarks/epsil-applications.mts --no-timing --json <file>`
under the box lock. Two detached trees at `9d4db7c5c` ran the original
harness on the same 26 programs. Only the second had the solver patch.
Both yielded 737 functions after excluding the 56 check helpers.

| Compiler | Typed | Closed | Matched | Uncompared | Different |
|---|---:|---:|---:|---:|---:|
| Clean HEAD | 55 | 128 | 107 | 19 | 2 |
| With solver changes | 55 | 131 | 111 | 18 | 2 |

**Two additional closed calls matched on identical inputs.** Both used
`LinearSolve`. The sinusoidal load of `fem1d` gave the three interior
values of sin(πx) to machine precision. The regression tests also check
the constant and linear loads. The quadratic `polyfit` gave coefficients
17/14, 9/140 and 1/4 to within 1e-12. The typed entries still lack a
known integrand and concrete list types respectively.

The harness picks the slowest interpreted call. In `onQubit` a callback
that reads `c` changed to `k => true`, which also compiled and matched
on clean HEAD. In `branchStamp` numeric arguments replaced symbolic ones.
Neither counts as a gain. No closed or typed success disappeared.
Both runs still had two `lcg` differences (CE-3234) and one failing
chemistry check (CE-3226).

**ODE boundaries.** With `lotka`, the callback body proves the list type
of `fy`. The next decline is `ev.g(t, y)` in the initial comprehension,
even for an empty event list. Event records need a way to identify
their function fields, or the compiler needs proof that the iteration
is empty. The typed entry stops at the collection type of `events`.

A separate probe passed the original models through a two-argument
callback. Lorenz, SIR and the pendulum read model constants. Supporting
these would require distinguishing immutable bindings from live captures
and tracking their dependencies. Robertson reads symbolic variables and
also needs `ReplaceAll`. An explicit `decay` matched, while a function
passing the free name `decay` still declined. Keep that distinction for
CE-3252. Both RK4 and Dormand–Prince order probes remain interpreted.

### Immutable callback captures, December 16

The merged source at `167f7c18d` has 738 non-check functions, including
`symbolic-calculus/atS`. Both detached trees ran all 26 unchanged
applications on Node 26.13.0 under the box lock. A temporary copy of
`benchmarks/epsil-applications.mts` recorded the ordinal of each slowest
call in the baseline and selected that ordinal in the second run
(`npx tsx benchmarks/cap-pair.mts --no-timing --json <file>`). The
ordinals and full MathJSON of all 738 selected calls matched. The total
number of calls to chemistry's `channel` varied, but both runs selected
its first call. These are coverage counts only.

| Compiler | Typed | Closed | Matched | Uncompared | Different |
|---|---:|---:|---:|---:|---:|
| Clean `167f7c18d` | 79 | 162 | 149 | 11 | 2 |
| With immutable captures | 79 | 163 | 150 | 11 | 2 |

The only gain was chemistry's `rk4`. Its callback reads `k1` and `k2`.
At three seconds the compiled concentrations matched the interpreter
within 1e-13 and the analytic solution within 1e-8. No successes were
lost. Both `lcg` differences (CE-3234) and the failing chemistry check
(CE-3226) remained. All program summaries were unchanged.

Separate probes called the original Lorenz, SIR and pendulum derivatives
through a function parameter at their initial states. All three had
declined and now match the interpreter. These probes do not add three
functions to the table. The recorded `solveIVP` call still uses Lotka
and stops at `ev.g(t, y)`. With empty events each of the three models
also reaches this call. With the original pendulum and SIR events the
compiler stops earlier at the function literal stored in the event.
In a separate midpoint probe, `stages` cannot yet append a vector to
its initially empty list of derivatives. Passing a free function name
such as `decay` inside the solver remains a decline (CE-3252).

### High-time programs

A constructor or object boundary often prevents a value-preserving control. No estimate assumes that fixing that boundary would clear the rest of the program. In particular CE-3236 cannot be evaluated as if every first encounter with a variant were a success.

| Program | Declines | Self ms | Gap candidates | All matching controls |
|---|---|---|---|---|
| monkey-interpreter | 47 | 14,371.79 | 1 | 1 |
| polynomial-algebra | 29 | 10,735.58 | 6 | 7 |
| ode-solvers | 20 | 9,804.99 | 4 | 5 |
| machine-learning | 23 | 6,769.50 | 0 | 2 |
| data-structures | 69 | 6,459.53 | 1 | 2 |
| hashes-and-ciphers | 21 | 5,833.79 | 1 | 1 |
| graph-algorithms | 36 | 4,034.94 | 1 | 1 |
| circuits-and-control | 35 | 4,004.86 | 0 | 1 |

- **monkey-interpreter**. evalNode sees a program variant and an environment object. compileNode sees a compiler object and a node. The discarded calls run into object arguments. make reaches fixed-width digits independently of the VM.
- **polynomial-algebra**. After expanding field, fdivmod reaches ModularInverse. fgcd also hits two list bindings and a simultaneous write. The ordinary polynomial chain above has a separate precision hazard.
- **ode-solvers**. A row in a tableau becomes a positional record. The Euler table adds an empty row after the field is split out. solveIVP goes from unknown y to the call through f and then to the model’s inferred tuple parameter. The Robertson callback captures symbolic variables. Its atState helper independently declines at ReplaceAll.
- **machine-learning**. Ignoring the result of train exposes a Net object. Sorting row indices in knnPredict exposes exact IndexOf. Replacing the mutable point in bestSplit exposes SetFrom.
- **data-structures**. Mutation and recursive variants dominate. Expanding SortedMap reaches protocol dispatch. Specializing lowerBound for numeric keys exposes the integer result of its loop.
- **hashes-and-ciphers**. sha256Block goes through array storage, the pipeline in beWords, the width in bits and an integer requirement at shl inside rotr. Handling the first three still leaves the last. sboxEntry reaches the global tables through ginv.
- **graph-algorithms**. Explicit adjacency rows still contain pairs, beyond numeric row binding. bellmanFord reaches negativeCycle after the cell change. floydWarshall and maxFlow reach effects in comprehensions.
- **circuits-and-control**. Variant operands stop the stamp paths. poles and zerosOf reach Eigenvalues through polyRoots. Direct character indexing and string conversion are independent in the Boolean minimizer.

### How to read the evidence

The unit is one called top-level function. One instrumented run with automatic compilation off supplied the weights. Time is the sum of self milliseconds over all calls, excluding measured children and the cost of saving operands. It is neither the duration of the slowest call nor a predicted speedup. Compilation uses that slowest call. The typed probe instead builds a root function from the engine signature, including inferred types. The two populations overlap and are never added.


The benchmark produced 795 rows. Excluding the 56 names beginning with check leaves **739**. Removing the two record helpers plus expect and expectPeek reproduces **735**. The earlier note does not specify these four exclusions. I retained the parser functions and the two helpers for auditability. All four decline, with no gain in either ranking. There are **644 closed declines**, **95 closed successes**, **47 typed successes** and 48 closed successes with a typed decline. The 735-row comparison has 640 closed declines. Total measured self time is 109,497.18 ms, of which 98,994.48 ms is in the 644. The 22 gap candidates cover 7,654.02 ms and all 39 matching controls cover 10,731.88 ms.

The search enumerated unions of complete requirement sets up to all ten productive gaps in the first table and up to six changes in the broader scenario. Every productive set can drop any fix that contributes to no completed function. Thus the enumeration covers every distinct payoff within that budget. No weighting assumes a fixed engineering cost per issue. Beyond these sets, a decline with an unresolved tail could change either ranking.

## Causes

The counts below use all 739 rows. “First” and “seen” refer to closed calls. Seen includes first plus later diagnostics and explicitly identified controls, once per function. It is a lower bound. “Typed” counts the independent first diagnostic of the typed wrapper. The individual traces below the catalog distinguish a callee and an operand. A message shared by several constructs is split when it calls for different compiler work.

Each example loads the definitions with executeEpsil, evaluates the operands, then compiles the final call with fallback disabled. In JavaScript examples ce is a fresh engine with jit off. Diagnostics are normalized for names, types and operand text. A source location is relative to src/compute-engine/compilation/ir at 84fc9f117. A second location can report the same underlying cause. Intended limits cite sections of [the compilation model](../COMPILATION-MODEL.md). Each workaround describes a diagnostic experiment. The goal is compiler support for the original expression.

### C001 · Variant constructor

**Missing capability**. First 96 (15,775.80 ms). Seen 101 (16,365.67 ms). Typed 13 (640.83 ms).

In `lower.ts:3292 (node)`, for example in `monkey-interpreter/evalNode`. The diagnostic reads “`circle` is not the library operator here (a user definition)”.

```epsil
type shape = circle(r:real) | empty
function ff(x:shape){1}
ff(circle(2))
```

CE-3236 covers the design. A fixed case can be specialized outside the kernel. Recursive trees, mixed instructions and heterogeneous stamp lists need a representation for all variants.

### C002 · Boxed object argument

**Intended under “Sums and objects”**. First 67 (9,576.03 ms). Seen 94 (13,096.82 ms). Typed 0 (0.00 ms).

In `lower.ts:3182 (node)`, for example in `machine-learning/train`. The diagnostic reads “not a number, a symbol, a string, a dictionary or a function”.

```epsil
type Box = object{x:real}
function ff(b:Box){b.x}
ff(Box(x:2))
```

Pass immutable scalar fields to a pure helper. Say that object identity cannot cross this boundary. A field copy cannot substitute for shared mutation.

### C003 · Call argument proof

**Intended under “Shapes are settled at compile time, R2”**. First 0 (0.00 ms). Seen 12 (7,938.21 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:3744 (call)`, `lower-functions.ts:3713 (call)`, for example in `ode-solvers/solveIVP`. The diagnostic reads “an argument of `g` that is not `integer`”.

```epsil
function g(x:integer){x}
function ff(x:real){g(x)}
ff(2)
```

State the helper result explicitly. In pdivmod declare degree(p:poly) → integer before passing a difference of degrees to shift. Show the offending argument.

### C004 · Calling a parameter

**Intended under “Function values”**. First 10 (1,447.25 ms). Seen 14 (7,026.45 ms). Typed 12 (1,860.39 ms).

In `lower.ts:3292 (node)`, for example in `ode-solvers/solveIVP`. The diagnostic reads “`f` is not the library operator here (a user definition)”.

```epsil
function ff(f,x){f(x)}
ff(t=>exp(t), 1)
```

The December 16 follow-up below the original ranking admits closed
literals and explicit named arguments on JavaScript. The example now
compiles. The diagnostic for a callback that is not closed names the
parameter.

### C005 · Array cell representation

**Intended under “Arrays”**. First 14 (5,591.88 ms). Seen 17 (6,565.49 ms). Typed 11 (4,506.21 ms).

In `lower-arrays.ts:327 (cellsOf)`, for example in `hashes-and-ciphers/sha256Block`. The diagnostic reads “an array of expression cells (`array<integer>`), which compiled code does not hold: only an array of machine cells compiles (an integer type with a range such as `integer<0..255>`, `real`, a tuple of four bytes, or `color`)”.

```epsil
function ff(n:integer){let a=arrayFrom(repeat(0,n),"integer"); a[1]}
ff(3)
```

Use a proved bounded integer type or real. For sieve encode flags as 0 and 1. For partitionTable use a numeric list because p(200) exceeds 32 bits. The existing message gives examples.

### C006 · Named record parameters

**Gap CE-3232**. First 36 (6,086.86 ms). Seen 37 (6,140.89 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:519 (scalarOf)`, for example in `polynomial-algebra/fdivmod`. The diagnostic reads “the parameter `p` of `ff` is not a scalar (`P`)”.

```epsil
type alias P = record{a:real}
function ff(p:P){p.a}
ff({a:1})
```

Expand the record in the signature. A list of records can still stop at the element layout.

### C007 · Digit width

**Gap [CE-3258](../../issues/CE-3258.md)**. First 8 (1,483.18 ms). Seen 15 (5,162.78 ms). Typed 8 (1,483.18 ms).

In `lower-lists.ts:4714 (integerList)`, for example in `hashes-and-ciphers/sha256Block`. The diagnostic reads “`IntegerDigits` of 3 operands”.

```epsil
function ff(x:integer){integerDigits(x,2,8)}
ff(3)
```

For nonnegative fitting inputs extract position k as floor(x/base^(w-k)) % base. make uses base 256. Avoid this expansion beyond the safe integer range.

### C008 · Result aliases

**Gap CE-3240**. First 9 (4,140.21 ms). Seen 11 (5,127.16 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:519 (scalarOf)`, for example in `polynomial-algebra/trim`. The diagnostic reads “the result of `ff` is not a scalar (`poly`)”.

```epsil
type alias poly = list<real>
function ff(x:poly)->poly{x}
ff([1,2])
```

Write out the return type, including on helpers. In polynomial-algebra change → poly to → list<number>. The point alias P gives the same refusal.

### C009 · Symbolic substitution

**Missing capability**. First 10 (3,647.23 ms). Seen 13 (4,530.23 ms). Typed 6 (896.41 ms).

In `lower.ts:4917 (node)`, for example in `optimization/bfgs`. The diagnostic reads “the operator `ReplaceAll` is not supported by the compiler”.

```epsil
function ff(n:integer){ReplaceAll(x^2,Rule(x,n))}
ff(2)
```

For a fixed expression generate a numeric function with explicit variables. Dynamic formula manipulation needs the interpreter.

### C010 · Modular inverse

**Missing capability**. First 1 (0.18 ms). Seen 5 (4,392.29 ms). Typed 1 (0.18 ms).

In `lower.ts:4917 (node)`, for example in `polynomial-algebra/fdivmod`. The diagnostic reads “the operator `ModularInverse` is not supported by the compiler”.

```epsil
function ff(n:integer){modularInverse(n,7)}
ff(2)
```

Use a checked extended Euclidean algorithm on bounded inputs. Preserve noninvertibility.

### C011 · Whole write of unknown shape

**Intended under “Shapes are settled at compile time, R3”**. First 3 (3,393.26 ms). Seen 4 (4,242.71 ms). Typed 0 (0.00 ms).

In `lower.ts:8618 (statement)`, for example in `ode-solvers/solveIVP`. The diagnostic reads “a list local written whole whose value is of type `unknown`”.

```epsil
function ff(q0){let q=q0;q=q+q;q}
ff([1,2])
```

Declare the initial vector, for example y0:list<real> in solveIVP. Suggest annotating the source parameter.

### C012 · Function value in data or a local

**Intended under “Function values”**. First 29 (3,890.97 ms). Seen 34 (4,060.11 ms). Typed 12 (1,446.38 ms).

In `lower.ts:4907 (node)`, for example in `chemistry/gillespie`. The diagnostic reads “a function value that is not the program or the literal of a `Map`, a `Filter` or an `Apply`”.

```epsil
function ff(x){let g=t=>t+1; g(x)}
ff(2)
```

Inline a local literal or pass its data separately. In sylvester substitute the two row expressions. In symplecticEuler substitute −q for the oscillator acceleration.

### C013 · Captured callback

**Intended under “Function values”**. First 9 (3,738.30 ms). Seen 9 (3,738.30 ms). Typed 0 (0.00 ms).

In `lower.ts:10152 (engineArgument)`, for example in `ode-solvers/stages`. The diagnostic reads “a function value given to a function that reads u, a name of the compiled code or an input, which the engine does not hold”.

```epsil
function ff(a){a}
ff(t=>t+u)
```

Lift the body and make captured values explicit. Identify the unavailable binding. The Robertson right side reads symbolic u1, u2 and u3.

### C014 · Reading Nothing

**Intended under “Fail closed”**. First 30 (3,733.74 ms). Seen 30 (3,733.74 ms). Typed 0 (0.00 ms).

In `lower.ts:3250 (node)`, for example in `machine-learning/train`. The diagnostic reads “a call of `ff`, whose value Nothing is read”.

```epsil
type Box = object{x:real}
function ff(b:Box){b.x=2}
ff(Box(x:1))
```

Call the procedure as a statement and return an ordinary value from the enclosing block. Mention that the statement still needs compilable arguments and effects.

### C015 · Pipeline placeholder

**Gap [CE-3256](../../issues/CE-3256.md)**. First 4 (46.44 ms). Seen 8 (3,134.63 ms). Typed 4 (46.44 ms).

In `lower.ts:4821 (node)`, for example in `hashes-and-ciphers/sha256Block`. The diagnostic reads “`Pipe` of a stage that is not a function literal, a name or a call missing one argument”.

```epsil
function ff(a){a |> map(x=>x+1,_)}
ff([1,2])
```

Call map or fold directly. In beWords packing each group of four bytes also avoids the pipe.

### C016 · Insufficient parameter type

**Intended under “Shapes are settled at compile time, R2”**. First 26 (1,988.94 ms). Seen 42 (3,113.66 ms). Typed 5 (119.85 ms).

In `lower-functions.ts:519 (scalarOf)`, for example in `graph-algorithms/chromaticNumber`. The diagnostic reads “the parameter `a` of `ff` is not a scalar (`collection`)”.

```epsil
function ff(a:collection){a[1]}
ff([[1,2],[3,4]])
```

Name the shape at the call boundary. combine needs vector y, vector w and numeric rows ks, signChanges takes rows, and scale needs a real c. Ask for the concrete type and name the parameter.

### C017 · Recursive record specialization

**Intended under “User functions and dispatch”**. First 3 (3,018.65 ms). Seen 3 (3,018.65 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:1863 (checkCycle)`, for example in `signal-processing/fftRadix2`. The diagnostic reads “a recursive call of `ff`, on a cycle of calls with a record parameter or result (the type of a record on a cycle of calls is not computed)”.

```epsil
function ff(a,n:integer){if n<1 {a} else {ff(a,n-1)}}
ff({x:1}, 1)
```

Pass stable scalar or list components around the cycle. Name the recursive edge and the changing layout.

### C018 · Typed local list of records or variants

**Missing capability**. First 6 (2,749.84 ms). Seen 6 (2,749.84 ms). Typed 3 (1,728.64 ms).

In `lower.ts:8587 (statement)`, for example in `monkey-interpreter/tokenize`. The diagnostic reads “a local of type `list<P>`”.

```epsil
type alias P=record{a:real}
function ff(x){let a:list<P> = [];a=[...a,{a:x}];a}
ff(1)
```

Parallel lists of primitive fields can work for uniform records. Removing the annotation alone can expose a loop or a variant constructor.

### C019 · Array escapes the call

**Intended under “Arrays”**. First 1 (2,528.97 ms). Seen 1 (2,528.97 ms). Typed 1 (2,528.97 ms).

In `lower.ts:9744 (program)`, for example in `pde-and-structures/laplaceSOR`. The diagnostic reads “an array as the result of the compiled code, alone or in a record or a list (the result holds no reference of the engine)”.

```epsil
function ff(n:integer){let a=arrayFrom(repeat(0,n),"real"); (a,n)}
ff(2)
```

Return listFrom(a) only when a snapshot suffices. Explain that the caller loses mutable storage identity.

### C020 · Numeric rows in a record

**Gap [CE-3248](../../issues/CE-3248.md)**. First 5 (206.91 ms). Seen 7 (2,427.31 ms). Typed 0 (0.00 ms).

In `lower-lists.ts:553 (source)`, `lower-records.ts:916 (node)`, for example in `ode-solvers/stages`. The diagnostic reads “`At` of a record at an index that is not a constant in range (a record is read at a constant position)”.

```epsil
type tbl = record{a:list<list<real>>}
function tbl(a:list){{a}}
function ff(t:tbl,i:integer){t.a[i][1]}
ff(tbl([[1],[2,3]]), 2)
```

Pass the three tableau fields independently as list<list<real>>, list<real> and list<real>. rowSums reports a scalar where a list is required. The indexed path reports nonconstant record access.

### C021 · Exact membership

**Intended under “Caveats of compiled code”**. First 2 (503.04 ms). Seen 4 (2,208.46 ms). Typed 3 (558.22 ms).

In `lower-lists.ts:2533 (search)`, `lower-lists.ts:2541 (search)`, for example in `monkey-interpreter/tokenize`. The diagnostic reads “`Element` of a value that the interpreter may hold exactly”.

```epsil
function ff(a:list<real>,x:real){x in a}
ff([1,2], 1)
```

Use explicit comparisons only for values known to have exact machine representations. Keep exact membership interpreted otherwise.

### C022 · Effect in a lazy comprehension

**Intended under “Caveats of compiled code”**. First 4 (1,118.12 ms). Seen 7 (2,076.72 ms). Typed 4 (1,118.12 ms).

In `lower-lists.ts:1820 (comprehension)`, for example in `graph-algorithms/maxFlow`. The diagnostic reads “a `Comprehension` with an effect (the interpreter evaluates its elements lazily)”.

```epsil
function ff(n:integer){let a=arrayFrom(repeat(0,n),"real");[k for k in 1..n if a[k]==0]}
ff(3)
```

Snapshot the completed array before the comprehension, as in sieve, where no later write is observed. Mention the lazy evaluation order.

### C023 · Exact IndexOf

**Intended under “Caveats of compiled code”**. First 8 (981.08 ms). Seen 9 (1,925.35 ms). Typed 6 (530.04 ms).

In `lower-lists.ts:2533 (search)`, for example in `machine-learning/knnPredict`. The diagnostic reads “`IndexOf` of a value that the interpreter may hold exactly”.

```epsil
function ff(a:list<real>,x:real){indexOf(a,x)}
ff([1,2], 1)
```

Search bounded integer indices when equality is exact or retain the interpreter. A rounded comparison may select another position. Explain the precision constraint.

### C024 · Comparator on structured elements

**Missing capability**. First 5 (1,306.66 ms). Seen 7 (1,611.74 ms). Typed 3 (987.13 ms).

In `lower-lists.ts:2631 (withFrame)`, for example in `machine-learning/knnPredict`. The diagnostic reads “`Sort` by a comparator of elements that are not real numbers”.

```epsil
function ff(a){sort(a,(p,q)=>p[1]<q[1])}
ff([(2,1),(1,2)])
```

Sort indices with a numeric comparator, keeping a deterministic tie rule. knnPredict then reaches IndexOf.

### C025 · Loop integers

**Gap CE-3230**. First 10 (1,205.49 ms). Seen 12 (1,595.66 ms). Typed 8 (1,191.48 ms).

In `lower-functions.ts:2940 (define)`, `lower-functions.ts:2972 (define)`, for example in `number-theory/pollardRho`. The diagnostic reads “a body of `ff` that is not `integer`”.

```epsil
function ff(n:integer)->integer{let x=0; while x<n{x=x+1}; x}
ff(3)
```

Declare mutable counters as integer. In bitUnion and lowerBound letting the body determine the result also worked. A count here is a result-proof diagnostic on this path, not proof that every write is integral.

### C026 · Pair binder

**Gap [CE-3250](../../issues/CE-3250.md)**. First 8 (657.91 ms). Seen 12 (1,572.15 ms). Typed 0 (0.00 ms).

In `lower-lists.ts:1803 (comprehension)`, for example in `compression-codecs/huffmanTree`. The diagnostic reads “a `Comprehension` that is not of one clause `Element(i, L)` or `Element(i, L, condition)`”.

```epsil
function ff(a){[x+y for (x,y) in a]}
ff([(1,2),(3,4)])
```

Bind one element and read positions 1 and 2, including in the guard. simpleGraph then needs proof that both coordinates are integers.

### C027 · Numeric row binding

**Gap CE-3268**. First 2 (1,551.12 ms). Seen 2 (1,551.12 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:519 (scalarOf)`, for example in `ode-solvers/combine`. The diagnostic reads “the parameter `ks` of `ff` is not a scalar (`list`)”.

```epsil
function ff(y,h,w:list,ks:list){let r=y;for k in 1..length(w) {r=r+h*w[k]*ks[k]};r}
ff([1,2], 1, [1], [[1,2]])
```

Specialize a list or unannotated parameter to the numeric rows supplied at the call. The control gives signChanges an explicit chain type and combine a vector y and w plus rows ks.

### C028 · Numeric conversion of a composite

**Missing capability**. First 10 (1,499.60 ms). Seen 10 (1,499.60 ms). Typed 2 (8.09 ms).

In `lower-match.ts:230 (numeric)`, for example in `linear-algebra/householderQR`. The diagnostic reads “`N` of a value of type `matrix` (only a number, a string, a boolean, or a list or a tuple of real numbers or of such lists and tuples)”.

```epsil
function ff(x:matrix){N(x)}
ff([[1,2],[3,4]])
```

Apply N to individual numeric entries with the same precision if safe. Removing a precision operation can change an iterative algorithm.

### C029 · List with unsupported element layout

**Missing capability**. First 13 (585.86 ms). Seen 25 (1,342.45 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:519 (scalarOf)`, for example in `graph-algorithms/bfs`. The diagnostic reads “the parameter `x` of `ff` is not a scalar (`list<P>`)”.

```epsil
type alias P = record{a:real}
function ff(x:list<P>){x[1].a}
ff([{a:1}])
```

Separate the fields into homogeneous columns or supply a concrete layout. Expanding the element alias alone can leave a nested list, dictionary or tuple with no binding.

### C030 · String indexing

**Missing capability**. First 9 (863.79 ms). Seen 10 (1,148.94 ms). Typed 10 (865.99 ms).

In `lower.ts:1877 (given)`, for example in `search-and-puzzles/winner`. The diagnostic reads “`At` of `string`, `integer`”.

```epsil
function ff(a:string,k:integer){a[k]}
ff("ab", 1)
```

Index characters(s) when the representation and out-of-range behavior permit. In combine this exposes an incompatible branch, in literal a possibly absent character.

### C031 · Set construction

**Missing capability**. First 5 (794.14 ms). Seen 6 (1,077.21 ms). Typed 4 (778.15 ms).

In `lower.ts:4917 (node)`, for example in `search-and-puzzles/dpll`. The diagnostic reads “the operator `SetFrom` is not supported by the compiler”.

```epsil
function ff(x){setFrom(x)}
ff([1,2])
```

Deduplicate outside the numeric kernel. Do not substitute a list unless ordering and equality are preserved.

### C032 · Inferred degree result

**Gap CE-3264**. First 1 (967.09 ms). Seen 5 (1,034.03 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:3744 (call)`, for example in `polynomial-algebra/pdivmod`. The diagnostic reads “an argument of `shift` that is not `integer`”.

```epsil
type alias poly=list<number>
degree(p:poly)=length(p)-1
shift(k:integer)=k+1
function ff(p:poly,q:poly){let r=p;while degree(r)>degree(q){r=q};shift(degree(r)-degree(q))}
ff([1,2], [1])
```

Keep the integer proof of length(p)−1 across helper calls. An explicit result on degree isolates the failure at shift even when the poly aliases have already been expanded.

### C033 · Inferred scalar multiplier

**Gap CE-3266**. First 0 (0.00 ms). Seen 5 (1,034.03 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:519 (scalarOf)`, for example in `polynomial-algebra/pdivmod`. The diagnostic reads “the parameter `c` of `scale` is not a scalar (`poly | value`)”.

```epsil
type alias poly=list<number>
function trim(p:poly)->list<number>{p}
scale(p:poly,c)=trim(p*c)
function ff(p:poly){scale(p,2)}
ff([1,2])
```

Use the actual argument to specialize an unannotated c. The control c:real eliminates the poly-or-value ambiguity in scale.

### C034 · Variable precision

**Intended under “Caveats of compiled code”**. First 0 (0.00 ms). Seen 1 (1,006.15 ms). Typed 0 (0.00 ms).

In `lower-match.ts:194 (numeric)`, for example in `interpolation-quadrature/tanhSinh`. The diagnostic reads “`N` of a precision that is not a literal integer of at least 15 digits”.

```epsil
function ff(x,d:integer){N(x,d)}
ff(1, 40)
```

The December 16 follow-up propagates the precision proof from the
integer argument. The example now compiles on JavaScript. A precision
chosen at run time still declines. The compiled answer remains a machine
approximation.

### C035 · Whole composite-list write

**Intended under “List updates”**. First 1 (108.52 ms). Seen 5 (980.58 ms). Typed 0 (0.00 ms).

In `lower-assignments.ts:933 (wholeLocal)`, for example in `ode-solvers/verlet`. The diagnostic reads “a list local written whole of type `Dictionary(a: integer)[1]`: only a list of reals, integers or booleans, or of points of reals, of a run-time length”.

```epsil
function ff(x){let a=[x];a=[...a,x];a}
ff({a:1})
```

Keep separate lists for independent scalar fields. A list of pairs of vectors, such as the Kepler path, still needs nested shapes. Show the element type.

### C036 · Indirect write target

**Intended under “List updates”**. First 4 (789.28 ms). Seen 4 (789.28 ms). Typed 0 (0.00 ms).

In `lower.ts:9113 (writable)`, for example in `sparse-matrices/sor`. The diagnostic reads “a write that is not to a name”.

```epsil
function ff(x){let a=x;a[1]=2;sum(a)}
ff([1,2])
```

Bind a local list and update a single level. A computed expression cannot serve as a mutable location. Show the target.

### C037 · Possibly absent string cell

**Intended under “Caveats of compiled code”**. First 0 (0.00 ms). Seen 5 (767.33 ms). Typed 0 (0.00 ms).

In `index.ts:1316 (compileSlice)`, for example in `search-and-puzzles/winner`. The diagnostic reads “a string read of a list that can be out of range, other than as the result or in `IsMissing`, `Coalesce` or `AssertPresent` on javascript”.

```epsil
function ff(s:string,i:integer){characters(s)[i]=="a"}
ff("a", 1)
```

Handle absence with Coalesce or IsMissing before reading the character. The compiler already lists the permitted consumers.

### C038 · List of adjacency rows

**Missing capability**. First 10 (713.71 ms). Seen 11 (750.88 ms). Typed 0 (0.00 ms).

In `lower.ts:3997 (node)`, for example in `graph-algorithms/bfs`. The diagnostic reads “a scalar where a list is required”.

```epsil
function ff(adj:list){length(adj)}
ff([[(1,2)],[(2,3),(3,4)]])
```

Use flat neighbor and weight buffers with row offsets. The generic list hides a list of variable-length lists of pairs. Spelling that type out still fails parameter binding.

### C039 · Character value

**Missing capability**. First 5 (632.76 ms). Seen 6 (748.18 ms). Typed 0 (0.00 ms).

In `lower.ts:3182 (node)`, for example in `search-and-puzzles/eliminate`. The diagnostic reads “not a number, a symbol, a string, a dictionary or a function”.

```epsil
function ff(a){a}
ff(characters("a"))
```

Pass strings or code points where the algorithm permits. An Epsil character in a recorded list is distinct from an ordinary one-character string.

### C040 · Object construction

**Intended under “Sums and objects”**. First 21 (697.31 ms). Seen 21 (697.31 ms). Typed 18 (522.78 ms).

In `lower.ts:10395 (why)`, for example in `monkey-interpreter/parse`. The diagnostic reads “a call of the function `Box` of the host, of type `Box`, not real, integer, boolean or nothing”.

```epsil
type Box = object{x:real}
function ff(x:real){Box(x:x)}
ff(2)
```

Construct the object outside the kernel. The host-call message should identify the object constructor. No general rewrite preserves aliases.

### C041 · Dynamic dictionary key

**Intended under “Dictionary literals”**. First 6 (615.08 ms). Seen 8 (665.56 ms). Typed 3 (337.32 ms).

In `lower-records.ts:908 (node)`, for example in `search-and-puzzles/exactCover`. The diagnostic reads “`At` of a dictionary at an index that is not a constant key”.

```epsil
function ff(k:string){let a={a:1};a[k]}
ff("a")
```

Use a literal key or enumerate keys of a known dictionary. The error should suggest keys(d) where applicable.

### C042 · Rectangular matrix declaration

**Intended under “Fail closed”**. First 4 (659.08 ms). Seen 4 (659.08 ms). Typed 4 (659.08 ms).

In `lower-matrices.ts:89 (numbers)`, for example in `machine-learning/fitLogistic`. The diagnostic reads “`MatrixMultiply` of a list of lists of run-time length (its rows can have different lengths)”.

```epsil
function ff(a:list<list<real>>){matrixMultiply(a,[1,2])}
ff([[1,0],[0,1]])
```

Declare the operand matrix<real> if rectangular. This alone cleared fitLogistic and powerIteration. The message should show that spelling.

### C043 · Runtime protocol selection

**Intended under “User functions and dispatch”**. First 1 (372.14 ms). Seen 6 (653.27 ms). Typed 3 (288.12 ms).

In `lower-protocols.ts:163 (dispatch)`, for example in `data-structures/lowerBound`. The diagnostic reads “the protocol method `compare` on a value that is not a record (`real`): the implementation is selected at run time”.

```epsil
protocol Ordered { function compare(self: Self, other: Self) -> integer }
type number is Ordered { function compare(self, other: number) -> integer { sign(self - other) } }
function ff(keys:list,x){compare(keys[1],x)}
ff([1,2], 1)
```

**C043 follow-up, December 16.** On the unchanged `data-structures`
program at `167f7c18d`, JavaScript compiled 9 of 70 closed calls before
the change, 15 with primitive dispatch, and 17 after specializing
protocol-bound keys in declared sums. Typed wrappers stayed at 2.
All three runs reported 56 checks passed. No previous success was lost.

| New closed calls | Baseline interpreter self time (ms) |
| --- | ---: |
| `lowerBound` | 283.21 |
| `put` | 235.72 |
| `lookup`, `floorKey`, `ceilingKey`, `countBetween` | 4.63 |
| `insert` | 1,598.04 |
| `contains` | 37.74 |

Together the eight functions accounted for 2,159.35 of 7,220.96 ms
(29.90%). Seven benchmark matches accounted for 2,157.94 ms (29.88%).
The other call, `floorKey(sm, 5)`, returned `Missing` in the interpreter
and `NaN` in JavaScript, permitted by the compilation caveats. The
benchmark prints that NaN as JSON `null`. The existing `lcg` difference
(CE-3234) persisted. These figures measure coverage of sampled calls.
They do not measure speedup or compilation of the whole program.

The benchmark's typed entry still lacks a list element type for
`lowerBound`, a supported `SortedMap` input and a binding for AVL's `T`.
Closed `remove` reaches a tuple of constructor patterns. A local probe
past that decline reached the partial match in `minKey`, where an
exhaustiveness proof needs to exclude `leaf`. A hash method for
`integer` alone cannot cover the real input of `bucketOf`.

Run `npx tsx benchmarks/epsil-applications.mts --no-timing --json <file> data-structures`
on Node 26.13.0 with default precision, one run per mode. Exclude the
two names starting with `check`. Local instrumentation saved the baseline
operands as MathJSON and replayed them when the slowest call changed.
The verification runs retained each live operand whose MathJSON matched
and reboxed only changed operands. All 72 calls then matched the saved
MathJSON in both runs. Reboxing whole argument lists in the first
replays had changed some mutable trie objects. No verdict changed.
A separate present-key check of `floorKey(sm, 250)` gave 242 in both modes.

Box load on 18 cores was 3.2 / 5.8 / 8.3 to 3.6 / 5.8 / 8.2 at baseline,
3.5 / 5.7 / 8.2 to 3.6 / 5.5 / 8.0 for the first replays and
3.8 / 4.9 / 7.5 to 4.2 / 4.9 / 7.4 for verification.

### C044 · Whole tuple reassignment

**Intended under “List updates”**. First 2 (570.73 ms). Seen 3 (644.01 ms). Typed 3 (578.98 ms).

In `lower.ts:8618 (statement)`, for example in `compression-codecs/longestMatch`. The diagnostic reads “a list local written whole whose value is of type `tuple<integer, integer>`”.

```epsil
function ff(x:real){let a=(1,2);a=(x,3);a}
ff(2)
```

Split the tuple into scalar locals or rebuild the tuple only on return. Say that an immutable point differs from a mutable list.

### C045 · Guarded match

**Gap [CE-3260](../../issues/CE-3260.md)**. First 5 (632.90 ms). Seen 5 (632.90 ms). Typed 5 (1,183.36 ms).

In `lower-match.ts:631 (arm)`, for example in `number-theory/millerRabin`. The diagnostic reads “a case of a `Match` with a guard”.

```epsil
function ff(n:integer){match n { k if k>0 => 1; _ => 0 }}
ff(3)
```

Bind the subject once and test guards in order. winding binds the endpoints outside two ordered orientation tests.

### C046 · Computed sorting function

**Intended under “Function values”**. First 3 (619.14 ms). Seen 3 (619.14 ms). Typed 1 (277.13 ms).

In `lower-lists.ts:2912 (literalOf)`, for example in `polynomial-algebra/leadExp`. The diagnostic reads “`Sort` by a function that is not a literal of one or two parameters of distinct names”.

```epsil
function ff(a,g){sort(a,g)}
ff([1,2], (x,y)=>x<y)
```

Write a literal comparator of one or two parameters. The existing message states the arity.

### C047 · Integer result without proof

**Intended under “Shapes are settled at compile time, R5”**. First 3 (571.07 ms). Seen 3 (571.07 ms). Typed 2 (563.44 ms).

In `lower-functions.ts:2972 (define)`, for example in `hashes-and-ciphers/iroot`. The diagnostic reads “a body of `ff` that is not `integer`”.

```epsil
function ff(x:integer)->integer{x/2}
ff(4)
```

Use a justified integer conversion or let the body infer its result, as in dayNumber. Say which expression lost integrality. A declared return type does not round values.

### C048 · Non-list collection source

**Intended under “Shapes are settled at compile time, R3”**. First 5 (518.66 ms). Seen 6 (561.92 ms). Typed 2 (331.60 ms).

In `lower-lists.ts:553 (source)`, for example in `bioinformatics/bwt`. The diagnostic reads “a scalar where a list is required”.

```epsil
function ff(a){[sum(r) for r in a]}
ff([[(1,2)],[(2,3),(3,4)]])
```

Pass the concrete list directly. For graph degrees the source is ragged pairs. Identify which source needs a list.

### C049 · Mixed or unsupported list writes

**Intended under “List updates”**. First 3 (288.37 ms). Seen 4 (551.77 ms). Typed 0 (0.00 ms).

In `lower-assignments.ts:718 (listLocal)`, for example in `bioinformatics/smithWaterman`. The diagnostic reads “a write to a constant (the interpreter refuses it) or to a list local other than `ReplaceAt` or `AddTo` of an element”.

```epsil
function ff(a:list<real>){let x=a;x[1]=2;x=[...x,1];x}
ff([1,2])
```

Use exclusively whole-list updates or exclusively indexed stores. Say which write prevents the in-place representation.

### C050 · Incompatible element shapes

**Intended under “Shapes are settled at compile time, R3”**. First 5 (279.82 ms). Seen 8 (509.76 ms). Typed 1 (102.96 ms).

In `lower.ts:6819 (join)`, for example in `circuits-and-control/combine`. The diagnostic reads “arms of two types”.

```epsil
function ff(x){[...x,1]}
ff(["s"])
```

Normalize both arms or both concatenated lists before entering the kernel. Name both shapes instead of reporting only two types.

### C051 · Nested function definition

**Missing capability**. First 8 (489.58 ms). Seen 8 (489.58 ms). Typed 6 (422.72 ms).

In `lower.ts:8674 (statement)`, for example in `search-and-puzzles/queens`. The diagnostic reads “a function definition that is not the binding of its calls”.

```epsil
function ff(a){function foo(t){t+1};foo(a)}
ff(2)
```

Lift the helper and pass its captures explicitly. Recursive helpers also need stable bindings.

### C052 · Generic protocol parameter

**Missing capability**. First 3 (479.94 ms). Seen 3 (479.94 ms). Typed 7 (1,198.26 ms).

In `lower-functions.ts:519 (scalarOf)`, `lower.ts:10884 (Builder.region)`, for example in `sparse-matrices/cg`. The diagnostic reads “the parameter `x` of `ff` is not a scalar (`T`)”.

```epsil
protocol Sized { function size(self:Self)->integer }
type P = tuple<x:integer> is Sized { function size(self:Self)->integer{self.x} }
function ff(x:T) -> integer where T is Sized { size(x) }
ff(P(1))
```

Specialize the solver for a concrete representation. The typed wrapper also loses the where binder. Parsing T in isolation does not test a concrete operator.

### C053 · Loop grows a statically enumerated list

**Intended under “List updates”**. First 4 (342.21 ms). Seen 6 (446.30 ms). Typed 4 (342.21 ms).

In `lower.ts:8836 (counted)`, for example in `text-and-data/parseCsv`. The diagnostic reads “a loop that writes a list local whose elements are known when the code is emitted (only a loop over the keys of a dictionary literal can)”.

```epsil
function ff(p:list<real>){let a=[];for k in 1..2 {a=[...a,(k,p)]};a}
ff([1,2])
```

Accumulate homogeneous vectors and construct the final records afterward. Explain that the elements must be representable at run time.

### C054 · Field or dictionary mutation

**Intended under “Records”**. First 6 (421.84 ms). Seen 6 (421.84 ms). Typed 3 (174.70 ms).

In `lower.ts:8263 (bindLocal)`, for example in `polynomial-algebra/maddScaled`. The diagnostic reads “a record in the local a, which a statement writes other than with a whole value”.

```epsil
function ff(k:string){let a={a:1};a[k]=2;a}
ff("a")
```

Rebuild a fixed record as a whole. A changing key set requires a different representation. Name the whole-write rule.

### C055 · Dependent comprehension clauses

**Missing capability**. First 4 (375.93 ms). Seen 4 (375.93 ms). Typed 2 (59.27 ms).

In `lower-lists.ts:1880 (product)`, for example in `sparse-matrices/toCOO`. The diagnostic reads “a `Comprehension` of several clauses that are not each `Element(i, L)` of a list that reads no index”.

```epsil
function ff(a:list<real>){[x+y for x in a, y in 1..x]}
ff([1,2])
```

Split into nested loops retaining traversal order and filter position.

### C056 · Set literal

**Missing capability**. First 2 (374.89 ms). Seen 2 (374.89 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `search-and-puzzles/lifeStep`. The diagnostic reads “the operator `Set` is not supported by the compiler”.

```epsil
function ff(x){Set(x,2)}
ff(1)
```

Use a fixed membership mask only for a bounded domain. A general set needs equality and iteration rules.

### C057 · Store lacks an integer proof

**Intended under “Arrays”**. First 0 (0.00 ms). Seen 1 (341.29 ms). Typed 0 (0.00 ms).

In `lower-arrays.ts:531 (mismatch)`, for example in `number-theory/partitionTable`. The diagnostic reads “a store of a value of type `real` in an `array<integer<0..255>>`”.

```epsil
function ff(x:real){let a=arrayFrom([0],"integer<0..255>");a[1]=x;a[1]}
ff(1)
```

Type the accumulator as integer and verify its bounds. A range for the destination cannot prove the type of the source. The message already gives both types.

### C058 · Several indices

**Missing capability**. First 2 (240.49 ms). Seen 4 (317.10 ms). Typed 1 (1.51 ms).

In `lower.ts:3539 (node)`, for example in `linear-algebra/jacobiRotation`. The diagnostic reads “`At` with an index for each level”.

```epsil
function ff(x:matrix){x[1,2]}
ff([[1,2],[3,4]])
```

Try chained reads A[i][j] for nested lists. Do not replace a gather or slice by a single read.

### C059 · Unbound recorded input

**Intended under “Shapes are settled at compile time, R1”**. First 2 (30.01 ms). Seen 3 (309.93 ms). Typed 0 (0.00 ms).

In `lower.ts:6085 (nameValue)`, `lower-functions.ts:4108 (capture)`, for example in `quantitative-finance/bisect`. The diagnostic reads “the input `p` of type `poly`”.

```js
executeEpsil(ce,'type alias poly=list<number>')
ce.declare('p','poly')
compile(ce.box('p'),{fallback:false})
```

Materialize the lazy operand in the caller or bind the free symbol with a supported type. A saved Take in pgcd reads p after its caller returns. Name that input.

### C060 · Dictionary initializer proof

**Intended under “Dictionary literals”**. First 3 (309.15 ms). Seen 3 (309.15 ms). Typed 3 (309.15 ms).

In `lower.ts:8508 (statement)`, for example in `compression-codecs/lzwEncode`. The diagnostic reads “a value of type `record{a: unknown}` for a local declared `dictionary<integer>`”.

```epsil
function ff(x){let d:dictionary<integer> = {a:x};d}
ff(1)
```

Keep a fixed key set with explicit field types. Report the inferred dictionary element type.

### C061 · Formatting a computed real

**Missing capability**. First 4 (305.99 ms). Seen 4 (305.99 ms). Typed 5 (308.52 ms).

In `lower-strings.ts:154 (refuse)`, for example in `circuits-and-control/covers`. The diagnostic reads “String of an operand that is not a string, an integer or a number input”.

```epsil
function ff(x:real){String(x/2)}
ff(3)
```

For a bit select the literal strings "0" and "1" directly. General number formatting needs the interpreter’s conversion rules.

### C062 · Array of lists

**Intended under “Arrays”**. First 3 (296.05 ms). Seen 4 (298.35 ms). Typed 0 (0.00 ms).

In `lower-arrays.ts:327 (cellsOf)`, for example in `graph-algorithms/adjacency`. The diagnostic reads “an array of expression cells (`array<list>`), which compiled code does not hold: only an array of machine cells compiles (an integer type with a range such as `integer<0..255>`, `real`, a tuple of four bytes, or `color`)”.

```epsil
function ff(n:integer){let a=arrayFrom(repeat([],n),"list");a[1]}
ff(2)
```

Use flat storage and row offsets. Explain that there is no machine cell for a list. A range annotation cannot help here.

### C063 · Division into an integer local

**Intended under “Shapes are settled at compile time, R5”**. First 0 (0.00 ms). Seen 3 (284.73 ms). Typed 0 (0.00 ms).

In `lower-assignments.ts:108 (assignment)`, for example in `number-theory/oddPart`. The diagnostic reads “a value that is not integer”.

```epsil
function ff(n:integer){let d:integer=n; d=d/2;d}
ff(4)
```

For oddPart divide only in the even branch and use floor(d/2). The message should identify the division. Never round an arbitrary quotient to bypass a check.

### C064 · Unsupported replacement element

**Intended under “List updates”**. First 1 (28.04 ms). Seen 2 (280.17 ms). Typed 1 (28.04 ms).

In `lower-assignments.ts:526 (replaced)`, for example in `search-and-puzzles/alphabeta`. The diagnostic reads “`ReplaceAt` of a value that is not a list of reals, integers or booleans or a list of sums”.

```epsil
function ff(s:string){replaceAt(characters(s),1,"a")}
ff("bc")
```

Rebuild immutable text with slices or use numeric codes. Say which element layout is supported.

### C065 · Field type proof

**Intended under “Records”**. First 4 (268.84 ms). Seen 5 (277.22 ms). Typed 4 (268.84 ms).

In `lower-records.ts:556 (construct)`, `lower-records.ts:486 (construct)`, for example in `text-and-data/civil`. The diagnostic reads “the field `x` of `P`: a value of type `real`, which does not prove `integer`”.

```epsil
type P = tuple<x:integer>
function ff(x:real){P(x)}
ff(2)
```

Construct a field with the required type. Check the numeric operation that made it real before adding floor. Show the field and both types.

### C066 · PowerMod argument type

**Intended under “Fail closed”**. First 1 (98.51 ms). Seen 3 (213.23 ms). Typed 1 (98.51 ms).

In `lower.ts:1877 (given)`, for example in `number-theory/strongProbablePrime`. The diagnostic reads “`PowerMod` of `real`, `integer`, `integer`”.

```epsil
function ff(n:integer){let x=2; while x < 3 {x=powerMod(x,2,n)};x}
ff(7)
```

Declare x and the loop counter integer in strongProbablePrime. Identify the noninteger argument. An unrestricted real exponent cannot be silently truncated.

### C067 · Composite result proof

**Intended under “User functions and dispatch”**. First 3 (144.03 ms). Seen 4 (150.25 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:519 (scalarOf)`, `lower-functions.ts:2940 (define)`, `lower-functions.ts:2881 (define)`, for example in `linear-algebra/householder`. The diagnostic reads “a body of `ff` that is not `list<any>`”.

```epsil
function ff(n:integer)->list<any>{[i*k for k in 1..n]}
ff(2)
```

Declare a concrete element type or specialize the helper. Mention the result layout that the body actually proves.

### C068 · Linear systems

**Missing capability**. First 1 (9.22 ms). Seen 3 (136.88 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `pde-and-structures/fem1d`. The diagnostic reads “the operator `LinearSolve` is not supported by the compiler”.

```epsil
function ff(x){linearSolve(x,[1,1])}
ff([[1,0],[0,1]])
```

Factor and solve outside the kernel. Preserve the treatment of singular systems.

### C069 · Physical units

**Missing capability**. First 2 (131.95 ms). Seen 2 (131.95 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `signal-processing/detectPitch`. The diagnostic reads “the operator `Quantity` is not supported by the compiler”.

```epsil
function ff(x){quantity(x,"g")}
ff(10)
```

Convert to a fixed unit before the numeric computation and retain dimensional checks outside it.

### C070 · Typed local list of strings

**Intended under “List updates”**. First 2 (130.93 ms). Seen 2 (130.93 ms). Typed 2 (130.93 ms).

In `lower.ts:8587 (statement)`, for example in `monkey-interpreter/disassemble`. The diagnostic reads “a local of type `list<string>`”.

```epsil
function ff(x:string){let a:list<string>=[]; a=[...a,x];a}
ff("s")
```

Accumulate a single string only if later operations never require the individual parts. Name the supported element types.

### C071 · Structured match

**Missing capability**. First 6 (127.64 ms). Seen 6 (127.64 ms). Typed 13 (1,700.75 ms).

In `lower-match.ts:650 (arm)`, for example in `hashes-and-ciphers/sha1Round`. The diagnostic reads “a pattern of a `Match` that is not a string, a real number, _ or a `Tuple` of distinct names”.

```epsil
function ff(n:integer){match n { 1..3 => 1; _ => 0 }}
ff(3)
```

Use explicit tests and constant component reads. In sha1Round replace the final binding with a wildcard and use ceil(t/20) in its body.

### C072 · Symbolic Jacobian

**Missing capability**. First 1 (19.96 ms). Seen 2 (119.45 ms). Typed 1 (19.96 ms).

In `lower.ts:4917 (node)`, for example in `optimization/objective`. The diagnostic reads “the operator `JacobianMatrix` is not supported by the compiler”.

```epsil
function ff(x){jacobianMatrix([x*t],[t])}
ff(2)
```

Differentiate the fixed system before compiling the numerical step.

### C073 · Runtime dictionary construction

**Intended under “Dictionary literals”**. First 2 (117.30 ms). Seen 2 (117.30 ms). Typed 1 (28.15 ms).

In `lower.ts:9345 (dictionaryFrom)`, for example in `compression-codecs/huffmanDecode`. The diagnostic reads “`DictionaryFrom` of a list whose elements are not known when the code is emitted”.

```epsil
function ff(p:list){dictionaryFrom(p)}
ff([("a",2)])
```

Build the dictionary outside the kernel or keep keys and values in parallel. State that the keys must be fixed.

### C074 · Possibly absent composite element

**Intended under “Caveats of compiled code”**. First 5 (98.47 ms). Seen 5 (98.47 ms). Typed 3 (884.74 ms).

In `lower.ts:2396 (node)`, for example in `machine-learning/gnbPredict`. The diagnostic reads “an index that can be out of range, of a list of booleans, of complex numbers or of lists”.

```epsil
function ff(i:integer){let a=[[1,2],[3,4]];sum(a[i])}
ff(1)
```

Use a fixed in-range index or pass the selected row as an input. Name the element type whose missing value cannot be represented.

### C075 · UTF-8 encoding

**Missing capability**. First 1 (92.30 ms). Seen 1 (92.30 ms). Typed 1 (92.30 ms).

In `lower.ts:4917 (node)`, for example in `data-structures/hash2`. The diagnostic reads “the operator `Utf8` is not supported by the compiler”.

```epsil
function ff(x:string){utf8(x)}
ff("a")
```

Pass encoded bytes from the caller. A code point is not in general a byte.

### C076 · In-place write of unknown shape

**Intended under “List updates”**. First 2 (91.51 ms). Seen 2 (91.51 ms). Typed 0 (0.00 ms).

In `lower.ts:8636 (statement)`, for example in `linear-algebra/backSub`. The diagnostic reads “a list local written in place whose value is of type `unknown`”.

```epsil
function ff(t){let a=t;a[1]+=1;a}
ff([1,2])
```

Declare the source as a concrete flat list. Identify its element type and rank.

### C077 · Complex input on a real path

**Intended under “Compile modes”**. First 4 (44.54 ms). Seen 5 (89.81 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:3744 (call)`, for example in `circuits-and-control/bisect`. The diagnostic reads “an argument of `ff` that is not `real`”.

```epsil
function ff(x){x+1}
ff(2i)
```

Use a complex kernel with compatible parameter types. Report the real specialization selected at the call.

### C078 · Dynamic complex rows

**Intended under “Fail closed”**. First 2 (87.35 ms). Seen 2 (87.35 ms). Typed 1 (67.95 ms).

In `lower-lists.ts:1619 (rowLane)`, for example in `quantum-computing/phaseEstimate`. The diagnostic reads “a list of lists of run-time length of complex numbers”.

```epsil
function ff(n:integer){[[i*k*j for j in 1..n] for k in 1..n]}
ff(2)
```

Separate real and imaginary parts or fix dimensions where possible. The row representation supports real and integer cells.

### C079 · Whole ragged operand

**Intended under “Fail closed”**. First 1 (86.95 ms). Seen 1 (86.95 ms). Typed 1 (86.95 ms).

In `lower.ts:5914 (symbol)`, for example in `machine-learning/covariance`. The diagnostic reads “`a` of type `list<list<real>>` other than in an element read `a`[i][j] or as an argument of a parameter of that type”.

```epsil
function ff(a:list<list<real>>){a-[a[1]]}
ff([[1],[2]])
```

Use a matrix for rectangular operations or compute row by row. Suggest the declaration only if the lengths agree.

### C080 · Simultaneous list writes

**Gap [CE-3242](../../issues/CE-3242.md)**. First 0 (0.00 ms). Seen 3 (80.51 ms). Typed 0 (0.00 ms).

In `lower-assignments.ts:718 (listLocal)`, for example in `polynomial-algebra/fgcd`. The diagnostic reads “a write to a constant (the interpreter refuses it) or to a list local other than `ReplaceAt` or `AddTo` of an element”.

```epsil
function ff(x:list<real>,y:list<real>){let u=x;let v=y;(u,v):=(v,u);u}
ff([1,2], [3])
```

Compute the remainder in a temporary, then assign u=v and v=temp in that order.

### C081 · Writable destructured lists

**Gap [CE-3242](../../issues/CE-3242.md)**. First 0 (0.00 ms). Seen 3 (80.51 ms). Typed 0 (0.00 ms).

In `lower.ts:8401 (statement)`, for example in `polynomial-algebra/fgcd`. The diagnostic reads “a list or a point u that the block writes”.

```epsil
function ff(x:list<real>,y:list<real>){let (u,v)=(x,y);u=v;u}
ff([1,2], [3])
```

Declare u and v separately before the loop.

### C082 · Compound element update

**Intended under “List updates”**. First 0 (0.00 ms). Seen 1 (79.92 ms). Typed 0 (0.00 ms).

In `lower-assignments.ts:459 (addTo)`, for example in `sparse-matrices/cooToDense`. The diagnostic reads “`AddTo` of an element of a list that is not a list local written in place”.

```epsil
function ff(n:integer){let D=repeat(repeat(0,n),n); D[1,1]+=1;D}
ff(2)
```

Use an explicit read and supported flat store for a simple local index evaluated once. State that this target is not an eligible list local.

### C083 · Constructor payload proof

**Intended under “Records”**. First 2 (67.27 ms). Seen 2 (67.27 ms). Typed 1 (55.10 ms).

In `lower-records.ts:704 (declared)`, for example in `interpolation-quadrature/clenshawCurtis`. The diagnostic reads “a value of the type `tbl` whose payload, of type `record{a: list}`, does not prove `record{a: list<real>}`”.

```epsil
type tbl = record{a:list<real>}
function tbl(a:list){{a}}
function ff(x:list){tbl(x)}
ff(["a"])
```

Give constructor parameters the declared field types. For rule, nodes and weights need numeric list annotations. Name the first unsupported field.

### C084 · Decoding code points

**Missing capability**. First 1 (2.84 ms). Seen 2 (66.41 ms). Typed 1 (2.84 ms).

In `lower.ts:4917 (node)`, for example in `compression-codecs/lzwDecode`. The diagnostic reads “the operator `StringFrom` is not supported by the compiler”.

```epsil
function ff(x){stringFrom(x,"unicode-scalars")}
ff([65])
```

Return numeric code points and construct the string at the boundary. Keep invalid-code-point handling.

### C085 · Joining non-string elements

**Intended under “Collections”**. First 1 (64.80 ms). Seen 1 (64.80 ms). Typed 1 (64.80 ms).

In `lower-strings.ts:110 (checkTextDomains)`, for example in `text-and-data/quote`. The diagnostic reads “`StringJoin` of an operand that is not a list of strings”.

```epsil
function ff(x){stringJoin([x])}
ff(true)
```

Convert each element to text before joining. The error should show the element type.

### C086 · Range instead of a scalar index

**Missing capability**. First 1 (64.00 ms). Seen 1 (64.00 ms). Typed 1 (64.00 ms).

In `lower.ts:3658 (node)`, for example in `compression-codecs/gammaDecode`. The diagnostic reads “a list where a scalar is required”.

```epsil
function ff(s:string,i:integer){stringJoin(characters(s)[1..i])}
ff("ab", 2)
```

Use Take and Drop on known list bounds. A string slice also needs character handling.

### C087 · Exact integer square root

**Missing capability**. First 3 (53.23 ms). Seen 3 (53.23 ms). Typed 3 (53.23 ms).

In `lower.ts:4917 (node)`, for example in `number-theory/sqrtContinuedFraction`. The diagnostic reads “the operator `IntegerSqrt` is not supported by the compiler”.

```epsil
function ff(n:integer){integerSqrt(n)}
ff(4)
```

Keep exact arithmetic for large products. floor(sqrt(n)) can round up near a square.

### C088 · Derivative as data

**Missing capability**. First 1 (37.49 ms). Seen 1 (37.49 ms). Typed 1 (37.49 ms).

In `lower.ts:4917 (node)`, for example in `optimization/newton`. The diagnostic reads “the operator `Derivative` is not supported by the compiler”.

```epsil
function ff(x){Derivative(x,1)}
ff(t=>t^2)
```

Form the derivative before compilation when the callee and order are known.

### C089 · Parallel assignment of a computed tuple

**Missing capability**. First 1 (35.87 ms). Seen 1 (35.87 ms). Typed 1 (35.87 ms).

In `lower-assignments.ts:390 (parallelAssign)`, for example in `chemistry/parseFormula`. The diagnostic reads “a parallel assignment whose value is not a `Tuple` of the same length”.

```epsil
function ff(x){let (u,v)=(1,2);(u,v):=x;u}
ff((1,2))
```

Save the right side once, then read its components at constant positions.

### C090 · Whole string-list write

**Intended under “List updates”**. First 2 (33.18 ms). Seen 2 (33.18 ms). Typed 2 (33.18 ms).

In `lower-assignments.ts:933 (wholeLocal)`, for example in `text-and-data/soundex`. The diagnostic reads “a list local written whole of type `list<string^1>`: only a list of reals, integers or booleans, or of points of reals, of a run-time length”.

```epsil
function ff(x){let a=[x];a=[...a,x];a}
ff("abc")
```

Build the list once with a comprehension when possible. State the restriction on a loop-carried string list.

### C091 · Growing triangular table

**Gap [CE-3244](../../issues/CE-3244.md)**. First 0 (0.00 ms). Seen 1 (31.01 ms). Typed 0 (0.00 ms).

In `lower-assignments.ts:933 (wholeLocal)`, for example in `interpolation-quadrature/romberg`. The diagnostic reads “a list local written whole of type `list<list<real^1>^1>`: only a list of reals, integers or booleans, or of points of reals, of a run-time length”.

```epsil
function ff(x:real,n:integer){let R=[[x]]; R=[...R,[x,x]];R}
ff(2, 1)
```

In Romberg integration store the previous row only. Replace R[k−1] by R, append by R=row and return last(R).

### C092 · Captured mutable list

**Intended under “List updates”**. First 1 (30.97 ms). Seen 1 (30.97 ms). Typed 1 (30.97 ms).

In `lower-assignments.ts:751 (listLocal)`, for example in `search-and-puzzles/simplex`. The diagnostic reads “the list local `x`, written in place, read in a function literal (a capture)”.

```epsil
function ff(a:list<real>){let x=a;x[1]=2;map(i=>x[i],1..2)}
ff([1,2])
```

Read an immutable snapshot in the callback, if no intervening write must be seen. The existing diagnostic identifies the capture.

### C093 · Zero-filled tensors

**Missing capability**. First 2 (22.92 ms). Seen 3 (28.50 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `interpolation-quadrature/thomas`. The diagnostic reads “the operator `Zeros` is not supported by the compiler”.

```epsil
function ff(n:integer){zeros(n)}
ff(2)
```

For a vector use repeat(0,n). Higher ranks still need dimensions.

### C094 · Grouping

**Missing capability**. First 1 (25.95 ms). Seen 1 (25.95 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `text-and-data/frequencies`. The diagnostic reads “the operator `GroupBy` is not supported by the compiler”.

```epsil
function ff(x){groupBy(x,t=>t)}
ff([1,2])
```

Precompute groups where the keys are fixed. Dynamic keys require a representation and order policy.

### C095 · Identity matrix

**Missing capability**. First 1 (22.75 ms). Seen 1 (22.75 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `circuits-and-control/kalman`. The diagnostic reads “the operator `IdentityMatrix` is not supported by the compiler”.

```epsil
function ff(n:integer){identityMatrix(n)}
ff(2)
```

Build rows with 1 on the diagonal and 0 elsewhere. The result must also establish rectangular shape.

### C096 · In-place write of composite cells

**Intended under “List updates”**. First 1 (22.65 ms). Seen 1 (22.65 ms). Typed 0 (0.00 ms).

In `lower-assignments.ts:730 (listLocal)`, for example in `computational-geometry/deBoor`. The diagnostic reads “a list local written in place that is not a list of reals, integers or booleans”.

```epsil
function ff(a:list<tuple<real,real>>){let x=a;x[1]=(1,2);x}
ff([(1,2)])
```

Update parallel scalar lists, then rebuild the points. Mention the rank-one restriction.

### C097 · Partition size limit

**Intended under “Fail closed”**. First 1 (10.93 ms). Seen 2 (20.83 ms). Typed 1 (10.93 ms).

In `lower-lists.ts:3313 (chunks)`, for example in `hashes-and-ciphers/chachaBlock`. The diagnostic reads “Partition of a computed list (the interpreter leaves it unevaluated past maxCollectionSize)”.

```epsil
function ff(x:list<real>){partition(x,4)}
ff([1,2,3,4])
```

Supply a bounded literal or index groups directly where the length is known. Explain the interpreter’s collection-size limit.

### C098 · Wide object constructor

**Intended under “Sums and objects”**. First 2 (19.26 ms). Seen 2 (19.26 ms). Typed 2 (19.26 ms).

In `lower.ts:10395 (why)`, for example in `circuits-and-control/runPid`. The diagnostic reads “a call of the function `Box` of the host, with more than 4 arguments”.

```epsil
type Box = object{a:real,b:real,c:real,d:real,e:real}
function ff(x){Box(a:x,b:x,c:x,d:x,e:x)}
ff(1)
```

Packing arguments alone still leaves an object result. Name the object limit before suggesting a shorter call.

### C099 · Predicate on undecided expressions

**Missing capability**. First 0 (0.00 ms). Seen 2 (16.90 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `quantitative-finance/record`. The diagnostic reads “the operator `IsTrue` is not supported by the compiler”.

```epsil
function ff(x){isTrue(x)}
ff(true)
```

Leave the assertion helper outside the kernel. Treating an undecided predicate as JavaScript truthiness is unsound.

### C100 · Typed empty row accumulator

**Gap [CE-3246](../../issues/CE-3246.md)**. First 0 (0.00 ms). Seen 1 (15.72 ms). Typed 0 (0.00 ms).

In `lower.ts:8587 (statement)`, for example in `polynomial-algebra/squareFree`. The diagnostic reads “a local of type `list<list<real>>`”.

```epsil
function ff(p:list<real>){let a:list<list<real>> = [];for k in 1..2 {a=[...a,p]};a}
ff([1,2])
```

Start factors with take([p],0). This supplies the row type without inserting a factor.

### C101 · Untyped empty accumulator

**Intended under “List updates”**. First 0 (0.00 ms). Seen 1 (15.72 ms). Typed 0 (0.00 ms).

In `lower-lists.ts:1785 (joinLists)`, for example in `polynomial-algebra/squareFree`. The diagnostic reads “an operand of `ListJoin` of a list of lists of run-time length that is not a list of lists of numbers”.

```epsil
function ff(p:list<real>){let a=[];for k in 1..2 {a=[...a,p]};a}
ff([1,2])
```

An empty untyped list starts on the integer lane. Seed with take([p],0) for rows. Suggest the row type once CE-3246 is addressed.

### C102 · Frequency tables

**Missing capability**. First 1 (10.28 ms). Seen 1 (10.28 ms). Typed 1 (10.28 ms).

In `lower.ts:4917 (node)`, for example in `bioinformatics/mostFrequent`. The diagnostic reads “the operator `Tally` is not supported by the compiler”.

```epsil
function ff(x){tally(x)}
ff([1,2])
```

For a finite alphabet use parallel symbols and counts. Preserve first occurrence order.

### C103 · Nonscalar summand

**Intended under “Collections”**. First 2 (9.91 ms). Seen 2 (9.91 ms). Typed 0 (0.00 ms).

In `lower-lists.ts:760 (Builder.region)`, for example in `computational-geometry/centroid`. The diagnostic reads “a term that is not a number”.

```epsil
function ff(n:integer){sum([(k,k) for k in 1..n])}
ff(1)
```

Sum one component at a time when the shape is known, preserving the empty case. Identify the summand type.

### C104 · Regular expression separator

**Missing capability**. First 2 (9.08 ms). Seen 2 (9.08 ms). Typed 2 (9.08 ms).

In `lower-strings.ts:218 (textList)`, for example in `circuits-and-control/parseValue`. The diagnostic reads “`StringSplit` of an operand that is not a string”.

```epsil
function ff(s:string){stringSplit(s,RegExp("a"))}
ff("abc")
```

Use a fixed string separator only where equivalent. Otherwise tokenize before entering the kernel.

### C105 · Record field needs a matrix

**Intended under “Fail closed”**. First 1 (8.93 ms). Seen 1 (8.93 ms). Typed 0 (0.00 ms).

In `lower-records.ts:486 (construct)`, for example in `circuits-and-control/toSS`. The diagnostic reads “the field `x` of `P`: a value of type `list<list<real>>`, which does not prove `matrix`”.

```epsil
type P = tuple<x:matrix>
function ff(x:list<list<real>>){P(x)}
ff([[1]])
```

Give the producer a rectangular matrix type where justified. State that a nested list alone permits ragged rows.

### C106 · Explicit error path

**Missing capability**. First 2 (8.73 ms). Seen 2 (8.73 ms). Typed 2 (8.73 ms).

In `lower.ts:4917 (node)`, for example in `number-theory/inverseMod`. The diagnostic reads “the operator `RuntimeError` is not supported by the compiler”.

```epsil
function ff(x){RuntimeError("bad")}
ff(1)
```

Keep validation in the interpreter. Eliminating the error arm is unsound for general inputs.

### C107 · Global value and type disagree

**Intended under “The scope a compilation reads”**. First 1 (6.82 ms). Seen 1 (6.82 ms). Typed 0 (0.00 ms).

In `lower.ts:5821 (expression)`, for example in `polynomial-algebra/exprOf`. The diagnostic reads “the value of `mvars`, of another type than `vector<3>`”.

```epsil
// In polynomial-algebra with mvars and keyExp in scope
function exprOf(p:mpoly){sum([p[k]*product(mvars^keyExp(k)) for k in keys(p)])}
exprOf({"2,0,0":1,"0,1,0":1,"0,0,0":1})
```

Supply the symbolic variables explicitly or keep symbolic evaluation outside the kernel. Show both the value and the declaration.

### C108 · Real list assigned to integer list

**Intended under “List updates”**. First 1 (6.22 ms). Seen 1 (6.22 ms). Typed 0 (0.00 ms).

In `lower-assignments.ts:980 (mismatch)`, for example in `compression-codecs/arithDecode`. The diagnostic reads “a value of type `list<real>` written to a list local of type `list<integer>`”.

```epsil
function ff(a:real){let x:list<integer> = []; x=[...x,a];x}
ff(1)
```

Preserve integer provenance or let the local widen. For arithDecode, infer the output list and result, then check all decoded entries. The reported types help.

### C109 · Eigenvalues

**Missing capability**. First 3 (5.39 ms). Seen 3 (5.39 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `circuits-and-control/polyRoots`. The diagnostic reads “the operator `Eigenvalues` is not supported by the compiler”.

```epsil
function ff(x){eigenvalues(x)}
ff([[1,0],[0,2]])
```

Compute the spectrum separately. The matrix is dynamic in polyRoots, so constant folding alone cannot help.

### C110 · Removing units

**Missing capability**. First 1 (4.81 ms). Seen 1 (4.81 ms). Typed 0 (0.00 ms).

In `lower.ts:4917 (node)`, for example in `orbital-mechanics/stackDv`. The diagnostic reads “the operator `QuantityMagnitude` is not supported by the compiler”.

```epsil
function ff(x){quantityMagnitude(quantity(x,"m"))}
ff(1)
```

Extract magnitudes only after conversion to the requested unit. Retain conversion errors.

### C111 · Symbolic equation solving

**Missing capability**. First 1 (3.61 ms). Seen 1 (3.61 ms). Typed 1 (3.61 ms).

In `lower.ts:4917 (node)`, for example in `chemistry/weakAcidH`. The diagnostic reads “the operator `Solve` is not supported by the compiler”.

```epsil
function ff(x){solve(u^2==x,u)}
ff(4)
```

Solve symbolically before compilation if the equation is fixed. Preserve branch selection.

### C112 · Dot on an unsupported layout

**Intended under “Collections”**. First 1 (3.47 ms). Seen 1 (3.47 ms). Typed 1 (3.47 ms).

In `lower-lists.ts:2105 (dot)`, for example in `quantitative-finance/portfolioVariance`. The diagnostic reads “`Dot` of other than vectors, points or lists of points of real numbers”.

```epsil
function ff(a:matrix,w:list<real>){dot(a,w)}
ff([[1,2]], [1,2])
```

Use matrixMultiply for a rectangular matrix-vector product with matching dimensions. State which rank was found.

### C113 · Exact subsequence search

**Intended under “Caveats of compiled code”**. First 1 (2.89 ms). Seen 1 (2.89 ms). Typed 1 (2.89 ms).

In `lower-lists.ts:3957 (sequence)`, for example in `text-and-data/csvField`. The diagnostic reads “`ContainsSequence` of a value that the interpreter may hold exactly”.

```epsil
function ff(s:string){containsSequence(s,",")}
ff("a")
```

For strings, use a text-specific search with the same character semantics when available. Identify the exact comparison.

### C114 · Text passed to list Join

**Intended under “Collections”**. First 1 (2.54 ms). Seen 1 (2.54 ms). Typed 0 (0.00 ms).

In `lower-lists.ts:2022 (joinLists)`, for example in `text-and-data/filterValue`. The diagnostic reads “`Join` of other than lists”.

```epsil
function ff(s:string){Join("$",s)}
ff("ab")
```

Use stringJoin on a list of strings for text. Suggest the distinction in the message.

### C115 · Polynomial degree

**Missing capability**. First 1 (2.37 ms). Seen 1 (2.37 ms). Typed 1 (2.37 ms).

In `lower.ts:4917 (node)`, for example in `polynomial-algebra/exponentsOf`. The diagnostic reads “the operator `PolynomialDegree` is not supported by the compiler”.

```epsil
function ff(x){polynomialDegree(x,t)}
ff(t^2)
```

Pass trimmed coefficients and derive degree from their length for univariate numeric polynomials only.

### C116 · Computed map callback

**Intended under “Function values”**. First 0 (0.00 ms). Seen 1 (2.20 ms). Typed 0 (0.00 ms).

In `lower-lists.ts:1291 (build)`, for example in `bioinformatics/alignmentScore`. The diagnostic reads “`Map` of a function that is not a literal of one parameter”.

```epsil
function ff(x){map(x,[1,2])}
ff(t=>t^2)
```

Inline a one-parameter callback. Keep evaluation of captured expressions in their original scope.

### C117 · Declared local and initializer disagree

**Intended under “Shapes are settled at compile time, R5”**. First 1 (1.93 ms). Seen 1 (1.93 ms). Typed 0 (0.00 ms).

In `lower.ts:8528 (statement)`, for example in `optimization/quadF`. The diagnostic reads “a value of type `unknown` for a local declared `list<number>`”.

```epsil
function ff(x){let a:list<number> = x;a}
ff([1,2])
```

Give the producer a compatible result. Show the inferred initializer type.

### C118 · Distribution CDF

**Missing capability**. First 1 (1.87 ms). Seen 1 (1.87 ms). Typed 1 (1.87 ms).

In `lower.ts:4917 (node)`, for example in `bioinformatics/hardyWeinberg`. The diagnostic reads “the operator `CDF` is not supported by the compiler”.

```epsil
function ff(x){CDF(ChiSquareDistribution(1),x)}
ff(1)
```

Evaluate a supported closed form only for a known distribution. Preserve tail accuracy.

### C119 · Empty numeric row

**Gap [CE-3262](../../issues/CE-3262.md)**. First 0 (0.00 ms). Seen 1 (0.91 ms). Typed 0 (0.00 ms).

In `lower-functions.ts:3086 (checkRows)`, for example in `ode-solvers/rowSums`. The diagnostic reads “an argument of `ff` for the parameter 1, a list of lists of two lengths not stated, that is not a list of lists of run-time length”.

```epsil
function ff(a:list<list<real>>){[sum(r) for r in a]}
ff([[]])
```

Pass [repeat(0,n)] at n=0 to keep one row and force a carried length. Dropping the empty row changes the method.

### C120 · Overloaded call

**Missing capability**. First 1 (0.85 ms). Seen 1 (0.85 ms). Typed 0 (0.00 ms).

In `lower.ts:3292 (node)`, for example in `circuits-and-control/feedback`. The diagnostic reads “`ff` is not the library operator here (a user definition)”.

```epsil
function ff(a:integer){a+1}
function ff(a:string){a}
ff(1)
```

Select a single named implementation with explicit arguments. feedback has overlapping arities.

### C121 · Typed wrapper input

**Intended under “Shapes are settled at compile time, R1”**. First 0 (0.00 ms). Seen 0 (0.00 ms). Typed 428 (69,517.11 ms).

In `lower.ts:10950 (program)`, for example in `monkey-interpreter/evalNode`. The diagnostic reads “the input `arg_1` of type `list`”.

```js
executeEpsil(ce, 'function ff(a:list){length(a)}')
compile(ce.box(['Function',['ff','arg_1'],['Typed','arg_1',"'list'"]]),{fallback:false})
```

Declare the concrete shape or specialize the call. A type name from a signature is not necessarily a supported host input. Name the input and the accepted spelling.

### C122 · Static error in the wrapper

**Intended under “Fail closed”**. First 0 (0.00 ms). Seen 0 (0.00 ms). Typed 13 (283.75 ms).

In `lower.ts:3189 (node)`, for example in `optimization/objective`. The diagnostic reads “a sub-expression of the static type error (an error of the canonical form)”.

```epsil
function ff(x:integer){x+1}
ff("x")
```

Build the call for a single signature and its arity. The wrapper may lose overloads. Keep the static error and show the missing operand.

### C123 · Field on a nonrecord

**Intended under “Records”**. First 0 (0.00 ms). Seen 0 (0.00 ms). Typed 4 (142.02 ms).

In `lower-records.ts:928 (named)`, `lower.ts:1877 (given)`, for example in `data-structures/hmGet`. The diagnostic reads “`Field` of a value that is not a record”.

```js
executeEpsil(ce, 'function ff(x){x.a}')
compile(ce.box(['Function',['ff','arg_1'],['Typed','arg_1',"'unknown'"]]),{fallback:false})
```

Provide the record layout explicitly. Identify the missing field or receiver type.

### C124 · Write to a helper’s external state

**Intended under “Variables that a function assigns”**. First 0 (0.00 ms). Seen 0 (0.00 ms). Typed 2 (16.90 ms).

In `lower.ts:10680 (why)`, for example in `quantitative-finance/record`. The diagnostic reads “an assignment of `failures`, of type `list<unknown>`”.

```js
executeEpsil(ce, 'let failures=[]\nfunction ff(x:string) scope console {failures=[...failures,x]}')
compile(ce.box(['Function',['ff','arg_1'],['Typed','arg_1',"'string'"]]),{fallback:false})
```

Keep the test harness outside the compiled function. Name the global that would need publishing.

### C125 · Destructuring without a known point

**Intended under “Shapes are settled at compile time, R3”**. First 0 (0.00 ms). Seen 0 (0.00 ms). Typed 1 (3.96 ms).

In `lower.ts:8175 (bind)`, for example in `search-and-puzzles/mazeMoves`. The diagnostic reads “a pattern of 2 names for a value that is not a point of 2 elements”.

```epsil
function ff(x){let (a,b)=x; a+b}
ff(2)
```

Declare the pair type. Say which binding lacks a fixed width.

### C126 · Nothing used as data

**Intended under “Fail closed”**. First 0 (0.00 ms). Seen 0 (0.00 ms). Typed 1 (10.15 ms).

In `lower.ts:5928 (nameValue)`, for example in `symbolic-calculus/firstOrderLinear`. The diagnostic reads “Nothing as a value”.

```epsil
function ff(x){if x>0 {nothing} else {x}}
ff(2)
```

Discard it in a statement and return a supported result. Name the value the caller tries to read.

## Function traces

Read left to right. A bare code belongs to the function. An @ suffix identifies the callee or the argument, call boundary or free input. A repeated cause in the same function counts once. The typed column is independent. “Gap” means a matching control whose requirements are all analysis gaps. “Control” includes stronger assumptions. “Diff” is excluded. A dash in the outcome means the investigation stopped without verifying a complete path. An argument failure alone does not establish that the body compiles.

The last column logs each automated scratch attempt in order, including unsuccessful substitutions. A helper name precedes the change when the attempt targeted a callee. “Match” means the rewritten interpreter value agreed with the original, “print” means only their printed forms agreed, “unknown” means comparison was inconclusive and “unchecked” means no comparison ran. A match here alone says nothing about compiled execution. The outcome column incorporates the separate compiled checks and follow-up probes described above.

### [monkey-interpreter](../../test/epsil/applications/monkey-interpreter.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `tokenize` | 1642.23 | C018 → C021 | C018 | — | expand token (unknown), untyped (print) |
| `show` | 193.87 | C001@arg | C121 | — | — |
| `advance` | 50.81 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `fail` | 0.15 | C002@arg | C121 | — | — |
| `expectPeek` | 64.85 | C002@arg | C121 | — | — |
| `parseStatement` | 536.61 | C002@arg | C121 | — | — |
| `parsePrefix` | 144.43 | C002@arg | C121 | — | — |
| `parseInfix` | 201.19 | C002@arg | C121 | — | — |
| `parseList` | 235.79 | C002@arg | C121 | — | — |
| `parseBlock` | 119.73 | C002@arg | C121 | — | — |
| `parseIf` | 51.02 | C002@arg | C121 | — | — |
| `parseFn` | 45.38 | C002@arg | C121 | — | — |
| `parse` | 269.83 | C040@parseProgram | C040 | — | — |
| `typeName` | 2.17 | C001@arg | C121 | — | — |
| `inspect` | 14.66 | C001@arg | C121 | — | — |
| `envGet` | 311.77 | C002@arg | C121 | — | — |
| `envSet` | 15.80 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `callBuiltin` | 121.01 | C001@arg | C121 | — | — |
| `binaryOp` | 248.44 | C001@arg | C121 | — | — |
| `unaryOp` | 3.72 | C001@arg | C121 | — | — |
| `indexOp` | 4.13 | C001@arg | C121 | — | — |
| `evalNode` | 4402.95 | C001@arg | C121 | — | — |
| `applyFn` | 490.06 | C001@arg | C121 | — | — |
| `interpret` | 8.06 | C040@parseProgram | C040 | — | — |
| `make` | 345.88 | C007 | C007 | Gap | digits (match) |
| `disassemble` | 67.37 | C070 → C053 | C070 | — | untyped (match) |
| `define` | 11.58 | C002@arg | C121 | — | — |
| `defineFree` | 2.02 | C002@arg | C121 | — | — |
| `resolve` | 19.49 | C002@arg | C121 | — | — |
| `emit` | 86.23 | C002@arg | C121 | — | — |
| `addConst` | 47.08 | C002@arg | C121 | — | — |
| `removeLastPop` | 4.30 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `changeOperand` | 13.02 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `enterScope` | 7.10 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `leaveScope` | 7.33 | C002@arg | C121 | — | — |
| `loadSymbol` | 14.83 | C002@arg | C121 | — | — |
| `compileNode` | 2053.46 | C002@arg | C121 | — | — |
| `compileSource` | 90.79 | C040 | C040 | — | — |
| `push` | 205.22 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `pop` | 45.64 | C002@arg | C121 | — | — |
| `pushResult` | 45.60 | C002@arg | C121 | — | — |
| `popN` | 59.24 | C002@arg | C121 | — | — |
| `callValue` | 190.07 | C002@arg | C121 | — | — |
| `returnFromCall` | 62.40 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `step` | 1181.83 | C002@arg | C121 | — | — |
| `runVM` | 603.26 | C001@arg | C121 | — | — |
| `vmRun` | 29.38 | C040@compileSource | C040 | — | — |

### [polynomial-algebra](../../test/epsil/applications/polynomial-algebra.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `trim` | 3555.35 | C008 | C121 | Gap | expand poly (match) |
| `padd` | 171.41 | C008@trim | C121 | Gap | trim expand poly (match), expand poly (match) |
| `pmul` | 321.70 | C008 | C121 | Gap | expand poly (match) |
| `pdivmod` | 967.09 | C032 → C008@trim → C033@scale | C121 | Gap | degree degree (match), trim expand poly (match), padd expand poly (match), scale real (match) |
| `pgcd` | 19.86 | C059@arg → C081 → C080 → C032@pdivmod → C008@trim → C033@scale | C121 | Diff | — |
| `squareFree` | 15.72 | C008@trim → C081@pgcd → C080@pgcd → C032@pdivmod → C033@scale → C101 → C100 | C121 | Diff | trim expand poly (match), pgcd split (match), pgcd swap (match), degree degree (match) |
| `sturmSequence` | 11.11 | C008@trim → C032@pdivmod → C033@scale | C121 | Gap | trim expand poly (match), degree degree (match) |
| `signChanges` | 82.01 | C027 | C121 | Gap | chain type (match) |
| `isolate` | 20.24 | C008@trim → C032@pdivmod → C033@scale → C050 | C121 | — | trim expand poly (match), trim infer (match) |
| `refine` | 210.11 | OK | C121 | Baseline | — |
| `sylvester` | 18.44 | C012 | C121 | Control | inline (match) |
| `fdivmod` | 3581.54 | C006 → C010 | C121 | — | expand field (match) |
| `fgcd` | 44.93 | C006 → C081 → C080 → C006@fdivmod → C010@fdivmod | C121 | — | expand field (match), split (match), swap (match), fdivmod expand field (match) |
| `fpowmod` | 711.18 | C006 → C010@fdivmod | C121 | — | expand field (match), fdivmod expand field (match) |
| `distinctDegree` | 36.73 | C006 → C053 | C121 | — | expand field (match) |
| `equalDegree` | 54.46 | C006 → C010@fdivmod | C121 | — | expand field (match), fpowmod expand field (match), fdivmod expand field (match) |
| `lexGreater` | 44.24 | OK | C121 | Baseline | — |
| `exponentsOf` | 2.37 | C115 | C115 | — | — |
| `mpolyOf` | 35.96 | C054 | C054 | — | — |
| `termsOf` | 7.73 | C071 | C071 | — | — |
| `exprOf` | 6.82 | C107 | C121 | — | — |
| `mclean` | 68.20 | C054 | C121 | — | — |
| `maddScaled` | 156.28 | C054 | C121 | — | — |
| `leadExp` | 313.08 | C046 | C121 | — | — |
| `mdivide` | 207.93 | C029 → C016 | C121 | — | expand mpoly (print), bind gs (print) |
| `spoly` | 28.93 | C046@leadExp | C121 | — | — |
| `buchberger` | 37.17 | C029 → C038 | C121 | — | expand mpoly (print), bind gens (print) |
| `reduceBasis` | 43.25 | C029 → C048 | C121 | — | expand mpoly (print), bind basis (print) |
| `cyclotomic` | 41.52 | C053 | C053 | — | — |
| `orthogonal` | 157.35 | C012@arg | C121 | — | — |
| `pintegral` | 263.58 | OK | C121 | Baseline | — |
| `partialFractions` | 17.21 | C017 | C121 | — | — |

### [ode-solvers](../../test/epsil/applications/ode-solvers.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `tableau` | 26.09 | OK | C122 | Baseline | — |
| `rowSums` | 0.91 | C020 → C119 | C121 | Gap | — |
| `aTimes` | 32.82 | C020 | C121 | Gap | — |
| `orderConditions` | 135.39 | C020@aTimes | C121 | Gap | — |
| `algebraicOrder` | 18.04 | C020@aTimes → C026 → C025 | C121 | Diff | — |
| `stages` | 1794.40 | C013@arg → C020 → C004 | C121 | — | — |
| `combine` | 1469.11 | C027 | C121 | Gap | — |
| `solveFixed` | 426.01 | C013@arg → C020@stages → C004@stages | C121 | — | — |
| `observedOrder` | 19.76 | C020@stages → C004@stages | C121 | Diff | — |
| `event` | 0.62 | C012@arg | C122 | — | — |
| `solution` | 1.89 | C001@arg | C122 | — | — |
| `hermite` | 6.50 | OK | OK | Baseline | — |
| `sol` | 2.18 | C001@arg | C121 | — | — |
| `crosses` | 23.93 | C001@arg | C121 | — | — |
| `locate` | 3.56 | C012@arg | C121 | — | — |
| `errorNorm` | 256.10 | OK | C121 | Baseline | — |
| `solveIVP` | 3339.03 | C011 → C004 → C003 | C121 | — | vector (unchecked), specialize model (unchecked) |
| `atState` | 749.48 | C009 | C009 | — | — |
| `sdirkStep` | 859.10 | C013@arg → C009@atState | C074 | — | — |
| `solveStiff` | 10.25 | C013@arg → C009@atState | C074 | — | — |
| `separable` | 0.21 | C012@arg | C122 | — | — |
| `verlet` | 849.45 | C012@arg → C011 → C035 | C121 | — | Kepler (match), vectors (match) |
| `symplecticEuler` | 68.86 | C012@arg | C121 | Control | oscillator (match) |

### [machine-learning](../../test/epsil/applications/machine-learning.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `classIndex` | 39.89 | C001@arg | C121 | — | — |
| `colStds` | 18.37 | OK | OK | Baseline | — |
| `groupMeans` | 191.20 | C001@arg | C121 | — | — |
| `standardScaler` | 228.48 | C012 | C012 | — | — |
| `knnPredict` | 944.28 | C024 → C023 | C024 | — | indices (match) |
| `minMaxScaler` | 4.95 | C012 | C012 | — | — |
| `kneighbors` | 25.74 | C015 | C015 | — | — |
| `fitGnb` | 22.33 | C012 | C012 | — | — |
| `jointLogLikelihood` | 20.22 | C074 | C123 | — | — |
| `gnbPredict` | 46.20 | C074@jointLogLikelihood | C123 | — | — |
| `fitLogistic` | 626.01 | C042 | C042 | Control | matrix (match) |
| `gini` | 142.39 | OK | OK | Baseline | — |
| `bestSplit` | 283.07 | C044 → C031 | C044 | — | vector (match) |
| `grow` | 11.89 | C001 | C001 | — | — |
| `predictTree` | 13.09 | C001@arg | C121 | — | — |
| `depthOf` | 1.58 | C001@arg | C121 | — | — |
| `leaves` | 1.81 | C001@arg | C121 | — | — |
| `describe` | 10.15 | C001@arg | C121 | — | — |
| `kmeans` | 207.47 | C023 | C023 | — | — |
| `covariance` | 86.95 | C079 | C079 | — | — |
| `powerIteration` | 15.41 | C042 | C042 | Control | matrix (match) |
| `forward` | 1089.99 | C002@arg | C121 | — | — |
| `train` | 2611.21 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `crossValidate` | 286.07 | C021 | C021 | — | — |
| `report` | 1.51 | C058 | C058 | — | — |

### [data-structures](../../test/epsil/applications/data-structures.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `lcg` | 42.40 | OK | OK | CE-3234 | — |
| `isEmpty` | 1.15 | C002@arg | C052 | — | — |
| `hash2` | 92.30 | C075 | C075 | — | — |
| `binaryHeap` | 0.43 | C040 | C040 | — | — |
| `siftUp` | 17.55 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `siftDown` | 81.60 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `heapPush` | 5.34 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `heapPop` | 6.56 | C002@arg | C121 | — | — |
| `heapify` | 0.97 | C040 | C040 | — | — |
| `unionFind` | 0.25 | C040 | C040 | — | — |
| `find` | 13.28 | C002@arg | C121 | — | — |
| `unite` | 6.49 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `connected` | 0.09 | C002@arg | C121 | — | — |
| `height` | 481.91 | C001@arg | C071 | — | — |
| `mk` | 266.89 | C001@arg | C001 | — | — |
| `rotateRight` | 27.82 | C001@arg | C071 | — | — |
| `rotateLeft` | 52.55 | C001@arg | C071 | — | — |
| `balanceOf` | 829.57 | C001@arg | C071 | — | — |
| `rebalance` | 757.17 | C001@arg | C045 | — | — |
| `insert` | 520.01 | C001@arg | C052 | — | — |
| `minKey` | 9.59 | C001@arg | C071 | — | — |
| `remove` | 143.62 | C001@arg | C052 | — | — |
| `contains` | 53.55 | C001@arg | C052 | — | — |
| `inorder` | 92.32 | C001@arg | C071 | — | — |
| `isAVL` | 79.34 | C001@arg | C071 | — | — |
| `lowerBound` | 372.14 | C043 → C025 | C121 | Control | numeric (match), infer (match) |
| `put` | 270.70 | C006 → C043@lowerBound | C121 | — | expand SortedMap (print) |
| `lookup` | 2.26 | C006 → C043@lowerBound | C121 | — | expand SortedMap (match) |
| `floorKey` | 4.24 | C006 → C043@lowerBound | C121 | — | expand SortedMap (match) |
| `ceilingKey` | 2.24 | C006 → C043@lowerBound | C121 | — | expand SortedMap (match) |
| `countBetween` | 1.69 | C006 → C043@lowerBound | C121 | — | expand SortedMap (match) |
| `trie` | 0.13 | C040 | C040 | — | — |
| `child` | 370.27 | C002@arg | C121 | — | — |
| `addWord` | 93.43 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `walk` | 11.53 | C002@arg | C121 | — | — |
| `countPrefix` | 0.75 | C002@arg | C121 | — | — |
| `wordsWithPrefix` | 7.36 | C002@arg | C121 | — | — |
| `longestCommonPrefix` | 54.75 | C002@arg | C121 | — | — |
| `isWord` | 0.62 | C002@arg | C121 | — | — |
| `deque` | 0.34 | C040 | C040 | — | — |
| `slot` | 14.24 | C002@arg | C121 | — | — |
| `grow` | 1.33 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `pushBack` | 9.34 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `pushFront` | 0.58 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `popFront` | 1.57 | C002@arg | C121 | — | — |
| `popBack` | 4.39 | C002@arg | C121 | — | — |
| `peekFront` | 5.82 | C002@arg | C121 | — | — |
| `peekBack` | 4.65 | C002@arg | C121 | — | — |
| `windowMax` | 48.53 | C040@deque | C040 | — | — |
| `lruCache` | 0.61 | C098 | C098 | — | — |
| `unlink` | 6.26 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `linkFront` | 6.71 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `get` | 9.86 | C002@arg | C121 | — | — |
| `set` | 22.21 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `lruOrder` | 1.92 | C002@arg | C121 | — | — |
| `lowBit` | 108.98 | C025 | C025 | Gap | count (match) |
| `addAt` | 46.67 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `prefixSum` | 2.59 | C002@arg | C121 | — | — |
| `segmentTree` | 7.12 | C040 | C040 | — | — |
| `setValue` | 9.12 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `rangeMin` | 109.88 | C002@arg | C121 | — | — |
| `bloom` | 0.37 | C040 | C040 | — | — |
| `probes` | 560.54 | C002@arg | C121 | — | — |
| `add` | 29.18 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `mightContain` | 354.61 | C002@arg | C121 | — | — |
| `hashMap` | 0.61 | C040 | C040 | — | — |
| `bucketOf` | 153.04 | C002@arg | C043 | — | — |
| `hmGet` | 70.92 | C002@arg | C123 | — | — |
| `hmPut` | 131.32 | C002@arg | C043 | — | — |
| `hmRemove` | 3.77 | C014 → C002@arg | C043 | — | discard (unchecked) |

### [hashes-and-ciphers](../../test/epsil/applications/hashes-and-ciphers.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `iroot` | 467.90 | C047 → C003@call | C047 | — | root (match) |
| `mdPad` | 3.08 | C007 | C007 | Gap | digits (match) |
| `sha256Block` | 2736.56 | C005 → C015@beWords → C007@bits → C003@rotr | C005 | — | range (match), beWords pack (match), bits digits (match) |
| `sha1Round` | 88.66 | C071 → C007@bits → C003 | C071 | — | wildcard (match), bits digits (match) |
| `sha1Block` | 108.82 | C005 → C015@beWords → C003@rotr | C005 | — | range (match), beWords pack (match) |
| `hmacSha256` | 9.90 | C015@sha256Bytes → C007@mdPad → C097@sha256Bytes | C015 | — | sha256Bytes fold (match), mdPad digits (match) |
| `crc32` | 118.55 | C007@bits → C003 | C007 | — | bits digits (match) |
| `adler32` | 0.85 | OK | OK | Baseline | — |
| `murmur3` | 28.07 | C051 | C051 | — | — |
| `gmul` | 14.74 | C007@bits | C007 | — | bits digits (match) |
| `sboxEntry` | 660.61 | C007@bits → C005@ginv | C007 | — | bits digits (match) |
| `expandKey` | 301.18 | C005 → C007@bits | C005 | — | range (match), bits digits (match) |
| `mixColumn` | 294.46 | C007@bits | C007 | — | bits digits (match) |
| `aesEncrypt` | 212.34 | C005@expandKey → C007@bits | C005 | — | expandKey range (match), bits digits (match) |
| `quarterRound` | 196.05 | C014 → C005@arg | C005 | — | discard (unchecked) |
| `chachaBlock` | 10.93 | C097 | C097 | — | — |
| `encode` | 178.13 | C006 → C015 | C121 | — | expand codec (match) |
| `decode` | 64.68 | C006 → C015 | C121 | — | expand codec (match) |
| `vigenere` | 2.84 | C084@word | C084 | — | — |
| `xorshift32` | 5.33 | C007@bits → C003 | C007 | — | bits digits (match) |
| `mtInit` | 330.34 | C005 → C007@bits → C003 | C005 | — | range (match), bits digits (match) |
| `mtFirst` | 0.61 | C005@mtInit → C007@bits → C003@mtInit | C005 | — | mtInit range (match), bits digits (match) |

### [graph-algorithms](../../test/epsil/applications/graph-algorithms.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `Graph` | 68.47 | C029 | C122 | — | expand Edge (unknown) |
| `simpleGraph` | 8.38 | C026 → C065 | C121 | — | unpack (print) |
| `lcg` | 63.36 | OK | OK | CE-3234 | — |
| `randomEdges` | 110.71 | C065 | C065 | — | expand Edge (print) |
| `adjacency` | 251.76 | C062 | C121 | — | — |
| `degrees` | 21.27 | C048 → C029 → C016 | C121 | — | adjacency (match), bind adj (match) |
| `minHeap` | 2.36 | C040 | C040 | — | — |
| `heapSwap` | 104.16 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `before` | 91.15 | C002@arg | C121 | — | — |
| `heapPush` | 83.89 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `heapPop` | 221.37 | C002@arg | C121 | — | — |
| `bfs` | 329.88 | C038 → C029 → C016 | C121 | — | adjacency (match), bind adj (match) |
| `dfsPreorder` | 90.04 | C038 → C029 → C016 | C121 | — | adjacency (match), bind adj (match) |
| `components` | 5.05 | C038 → C029 → C038 | C121 | — | adjacency (match), bind adj (match) |
| `dijkstra` | 59.96 | C038 → C029 → C038 | C121 | — | adjacency (match), bind adj (match) |
| `pathTo` | 0.92 | OK | OK | Baseline | — |
| `shortestRoute` | 2.26 | C038@dijkstra → C029@dijkstra → C038@dijkstra | C121 | — | dijkstra adjacency (print), dijkstra bind adj (print) |
| `describe` | 1.02 | C001@arg | C121 | — | — |
| `bellmanFord` | 553.49 | C005 → C001 | C121 | — | range (unknown) |
| `floydWarshall` | 99.99 | C005 → C022 | C121 | — | range (unknown) |
| `topoSort` | 22.63 | C062@adjacency | C121 | — | — |
| `bitUnion` | 168.44 | C025 | C025 | Gap | infer (match) |
| `longestPath` | 2.29 | C005 → C062@adjacency | C121 | — | range (match) |
| `tarjanSCC` | 71.75 | C038 → C029 → C016 | C121 | — | adjacency (match), bind adj (match) |
| `disjointSets` | 0.75 | C040 | C040 | — | — |
| `findRoot` | 41.51 | C002@arg | C121 | — | — |
| `union` | 18.93 | C002@arg | C121 | — | — |
| `kruskal` | 85.68 | C040@disjointSets | C121 | — | — |
| `prim` | 21.66 | C062@adjacency | C121 | — | — |
| `maxFlow` | 625.96 | C005 → C022 | C121 | — | range (print) |
| `twoColouring` | 48.08 | C038 → C029 → C038 | C121 | — | adjacency (match), bind adj (match) |
| `kuhnMatching` | 136.65 | C026 | C121 | — | — |
| `flowMatching` | 11.37 | C026 | C121 | — | — |
| `cutStructure` | 67.83 | C038 → C029 → C016 | C121 | — | adjacency (print), bind adj (print) |
| `greedyColouring` | 30.04 | C038 → C029 → C016 | C121 | — | adjacency (match), bind adj (match) |
| `largestFirst` | 21.61 | C048@degrees → C029@degrees → C016@degrees | C121 | — | degrees adjacency (match), degrees bind adj (match) |
| `isProperColouring` | 8.83 | C038 → C029 → C016 | C121 | — | adjacency (match), bind adj (match) |
| `chromaticNumber` | 545.73 | C016 | C121 | — | bind adj (match) |

### [circuits-and-control](../../test/epsil/applications/circuits-and-control.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `parseValue` | 5.93 | C104 | C104 | — | — |
| `parseLine` | 8.19 | C030 | C030 | — | — |
| `parseNetlist` | 13.61 | C030@parseLine | C030 | — | — |
| `hasBranch` | 101.10 | C001@arg | C121 | — | — |
| `nodeCount` | 131.96 | C001@arg | C121 | — | — |
| `nodeV` | 21.23 | OK | C121 | Baseline | — |
| `gStamp` | 7.86 | OK | OK | Baseline | — |
| `branchStamp` | 5.73 | OK | OK | Baseline | — |
| `stamps` | 872.86 | C001@arg | C121 | — | — |
| `allStamps` | 1498.64 | C001@arg | C121 | — | — |
| `matrixOf` | 9.09 | C067 | C121 | — | — |
| `rhsOf` | 46.51 | OK | C121 | Baseline | — |
| `assemble` | 191.98 | C001@arg | C121 | — | — |
| `solveCircuit` | 33.28 | C001@arg | C121 | — | — |
| `vOut` | 0.62 | C001@arg | C001 | — | — |
| `transient` | 230.63 | C001@arg | C121 | — | — |
| `newtonDC` | 11.40 | C001@arg | C121 | — | — |
| `polyMul` | 18.00 | OK | C121 | Baseline | — |
| `polyAdd` | 1.26 | OK | C121 | Baseline | — |
| `polyVal` | 30.33 | C077@call | C121 | — | — |
| `series` | 1.41 | OK | C121 | Baseline | — |
| `parallel` | 0.89 | OK | C121 | Baseline | — |
| `feedback` | 0.85 | C120 | C122 | — | — |
| `evalTf` | 9.13 | C077@call | C121 | — | — |
| `polyRoots` | 5.02 | C109 | C121 | — | — |
| `poles` | 0.11 | C109@polyRoots | C121 | — | — |
| `zerosOf` | 0.27 | C109@polyRoots | C121 | — | — |
| `routhColumn` | 22.08 | C049 | C121 | — | — |
| `signChanges` | 1.53 | OK | C121 | Baseline | — |
| `bodeMag` | 0.77 | C077 | C121 | — | — |
| `bodePhase` | 4.32 | C077 | C121 | — | — |
| `bisect` | 45.27 | C004 → C077 | C004 | — | specialize (match) |
| `toSS` | 8.93 | C105 | C121 | — | expand ss (print) |
| `ctrb` | 4.13 | OK | C121 | Baseline | — |
| `acker` | 4.42 | C103 | C121 | — | — |
| `stepResponse` | 92.93 | C028 | C121 | — | — |
| `pidStep` | 9.73 | C002@arg | C121 | — | — |
| `runPid` | 18.65 | C098 | C098 | — | — |
| `kalman` | 22.75 | C095 | C121 | — | — |
| `toBits` | 17.90 | C061 | C061 | Control | string bit (match) |
| `combine` | 188.16 | C030 → C050 | C030 | — | chars (match) |
| `covers` | 285.15 | C061@toBits → C030 → C037 | C061 | — | toBits string bit (match), chars (match) |
| `primeImplicants` | 77.30 | C031 | C031 | — | — |
| `minimalCover` | 43.59 | C031 | C031 | — | — |
| `literal` | 7.92 | C030 → C037 | C030 | — | chars (match) |

### [search-and-puzzles](../../test/epsil/applications/search-and-puzzles.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `queens` | 175.92 | C051 | C051 | — | — |
| `firstQueens` | 127.60 | C051 | C051 | — | — |
| `lcs` | 201.33 | C022 | C022 | — | — |
| `editDistance` | 27.40 | C030 → C037 | C030 | — | chars (match) |
| `matrixChain` | 10.95 | C022 | C022 | — | — |
| `coinWays` | 22.54 | C005 | C005 | Control | range (match) |
| `fewestCoins` | 23.83 | C005 | C005 | Control | range (match) |
| `knapsack` | 181.93 | C029 → C016 | C121 | — | expand item (match), bind items (match) |
| `makeBoard` | 44.35 | C051 | C051 | — | — |
| `eliminate` | 442.79 | C039@arg | C121 | — | — |
| `parseGrid` | 63.19 | C006 → C021 | C121 | — | expand board (match) |
| `solveSudoku` | 2.97 | C006 → C035@eliminate | C121 | — | expand board (match), assign expand board (match), eliminate expand board (match), eliminate count (match) |
| `countSolutions` | 6.51 | C006 → C035@eliminate | C121 | — | expand board (match), assign expand board (match), eliminate expand board (match), eliminate count (match) |
| `astar` | 223.09 | C013@arg | C001 | — | — |
| `mazeMoves` | 3.96 | C026 | C125 | — | — |
| `slide` | 5.83 | C023 | C023 | — | — |
| `tileDistance` | 52.64 | C055 | C055 | — | — |
| `exactCover` | 261.38 | C041 | C121 | — | — |
| `dominoRows` | 6.86 | C060 | C060 | — | — |
| `simplex` | 30.97 | C092 | C092 | — | — |
| `lifeStep` | 371.50 | C056@arg | C121 | — | — |
| `lifeRun` | 3.39 | C056@arg | C016 | — | — |
| `winner` | 351.32 | C030 → C037 | C030 | — | chars (match) |
| `play` | 28.04 | C064 | C064 | — | — |
| `alphabeta` | 252.14 | C030@winner → C064@play | C030 | — | winner chars (match), chars (match) |
| `dpll` | 652.45 | C031 | C031 | — | — |
| `pigeons` | 9.16 | C051 | C051 | — | — |
| `queensCNF` | 37.63 | C051 | C051 | — | — |
| `countModels` | 7.48 | C071 | C071 | — | — |
| `matchHere` | 12.36 | C030 | C030 | — | — |
| `matchStar` | 2.21 | C039@arg | C030 | — | — |
| `regexMatch` | 2.69 | C030 | C030 | — | — |
| `show` | 18.46 | C001@arg | C121 | — | — |
| `walk` | 16.98 | C001@arg | C121 | — | — |
| `occurs` | 8.05 | C001@arg | C121 | — | — |
| `extend` | 2.78 | C001@arg | C121 | — | — |
| `unify` | 30.40 | C001@arg | C121 | — | — |
| `resolve` | 6.25 | C001@arg | C121 | — | — |

### [optimization](../../test/epsil/applications/optimization.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `counted` | 0.32 | C002@arg | C121 | — | — |
| `bisect` | 15.15 | C004 | C004 | — | — |
| `secant` | 3.37 | C004 | C004 | — | — |
| `newton` | 37.49 | C088 | C088 | — | — |
| `brent` | 28.24 | C004 → C001 | C004 | — | specialize (print) |
| `golden` | 12.89 | C004 | C004 | — | — |
| `nelderMead` | 256.08 | C049 | C121 | — | — |
| `quadF` | 1.93 | C117 | C121 | — | — |
| `steepest` | 5.42 | C011 | C016 | — | — |
| `objective` | 99.49 | C016 → C072 | C122 | — | bind expr (unknown) |
| `evalAt` | 668.55 | C009 | C121 | — | — |
| `outer` | 19.17 | OK | C121 | Baseline | — |
| `eye` | 5.23 | OK | OK | Baseline | — |
| `bfgs` | 2043.65 | C009@evalAt | C121 | — | — |
| `levenbergMarquardt` | 58.80 | C012 | C121 | — | — |
| `newtonSystem` | 9.06 | C016 → C068 | C121 | — | bind J (print) |
| `nextUniform` | 50.23 | C002@arg | C121 | — | — |
| `anneal` | 158.47 | C002@arg | C121 | — | — |
| `augmentedLagrangian` | 26.66 | C016@objective | C121 | — | objective bind expr (unknown) |

### [signal-processing](../../test/epsil/applications/signal-processing.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `dft` | 3.02 | C067 | C121 | — | — |
| `nextPowerOfTwo` | 3.82 | C025 | C025 | Gap | count (match) |
| `fftRadix2` | 2993.33 | C017 | C121 | — | — |
| `convolve` | 5.63 | OK | C121 | Baseline | — |
| `fftConvolve` | 8.44 | C025@nextPowerOfTwo → C012 | C121 | — | nextPowerOfTwo count (match) |
| `cosineTerms` | 1.43 | C001@arg | C121 | — | — |
| `windowValues` | 14.14 | C001@arg | C121 | — | — |
| `firwin` | 21.80 | C001@arg | C121 | — | — |
| `butterworth` | 1.29 | OK | OK | Baseline | — |
| `cascadeCoefficients` | 12.83 | OK | C121 | Baseline | — |
| `lfilter` | 16.58 | OK | C121 | Baseline | — |
| `stepSection` | 8.45 | C002@arg | C121 | — | — |
| `sosfilt` | 64.22 | C040 | C121 | — | — |
| `goertzelPower` | 22.91 | OK | C121 | Baseline | — |
| `spectrogram` | 24.66 | C028 | C121 | — | — |
| `acorrFft` | 5.58 | C025@nextPowerOfTwo → C093 | C121 | — | nextPowerOfTwo count (match) |
| `detectPitch` | 128.10 | C069@arg | C121 | — | — |
| `resample` | 8.11 | C017@fftRadix2 | C121 | — | — |
| `dwtStep` | 26.94 | C012 | C121 | — | — |
| `idwtStep` | 6.71 | C093 | C121 | — | — |
| `wavedec` | 1.82 | C012@dwtStep | C121 | — | — |

### [pde-and-structures](../../test/epsil/applications/pde-and-structures.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `interior` | 143.52 | OK | C121 | Baseline | — |
| `lefts` | 39.58 | OK | C121 | Baseline | — |
| `rights` | 44.58 | OK | C121 | Baseline | — |
| `withBoundary` | 69.59 | OK | C121 | Baseline | — |
| `ftcs` | 343.96 | OK | C121 | Baseline | — |
| `thomas` | 80.06 | OK | C121 | Baseline | — |
| `thetaMethod` | 27.46 | OK | C121 | Baseline | — |
| `ftcsError` | 7.23 | C028 | C028 | — | — |
| `observedOrder` | 0.86 | C028@ftcsError | C028 | — | — |
| `leapfrog` | 10.20 | C049 | C121 | — | — |
| `laplaceSOR` | 2528.97 | C019 | C019 | — | infer (unchecked) |
| `back` | 89.85 | OK | C121 | Baseline | — |
| `ahead` | 45.07 | OK | C121 | Baseline | — |
| `advect` | 433.54 | C001@arg | C121 | — | — |
| `fem1d` | 118.60 | C004 → C068 | C004 | — | specialize (match) |
| `barStiffness` | 6.84 | OK | OK | Baseline | — |
| `solveTruss` | 18.22 | C029 | C121 | — | expand node (unknown) |
| `at` | 17.79 | C009 | C009 | — | — |
| `fitConstants` | 30.55 | C009 | C121 | — | — |
| `atLength` | 1.56 | C009 | C009 | — | — |
| `cantilever` | 15.38 | C074 | C074 | — | — |
| `area` | 2.48 | C029 | C121 | — | expand rect (unknown) |
| `centroid` | 2.13 | C029 | C121 | — | expand rect (unknown) |
| `inertia` | 2.04 | C029 | C121 | — | expand rect (unknown) |
| `mohr` | 0.30 | OK | OK | Baseline | — |
| `principalAngle` | 1.04 | OK | OK | Baseline | — |
| `vonMises` | 0.42 | OK | C121 | Baseline | — |
| `traction` | 1.44 | C016 | C121 | — | bind S (match) |

### [sparse-matrices](../../test/epsil/applications/sparse-matrices.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `cooFromDense` | 3.62 | C016 | C121 | — | — |
| `cooToDense` | 79.92 | C006 → C082 | C121 | — | expand COO (match) |
| `CSR` | 50.51 | OK | C122 | Baseline | — |
| `canonicalTriples` | 293.78 | C024 | C121 | — | — |
| `toCSR` | 251.05 | C006 → C024@canonicalTriples | C121 | — | expand COO (print) |
| `toCOO` | 256.60 | C055 | C121 | — | — |
| `multiply` | 54.03 | C018 → C006@toCSR → C016@toCSR → C024@canonicalTriples | C121 | — | expand Triple (print), toCSR expand COO (print), toCSR expand Triple (print), toCSR bind c (print) |
| `diags` | 6.63 | C055 | C055 | — | — |
| `kron` | 60.05 | C055 | C121 | — | — |
| `diagonalOf` | 3.75 | OK | C121 | Baseline | — |
| `jacobi` | 400.93 | C028 | C121 | — | — |
| `sorSweep` | 215.65 | C036 | C121 | — | — |
| `sor` | 495.65 | C036@sorSweep | C121 | — | — |
| `cg` | 202.92 | C052 | C052 | — | bind A (unknown) |
| `bicgstab` | 130.59 | C052 | C052 | — | bind A (unknown) |
| `gmres` | 146.43 | C052 | C052 | — | bind A (unknown) |
| `linkMatrix` | 11.92 | C026 | C121 | — | — |
| `pagerank` | 466.46 | C026@linkMatrix | C121 | — | — |
| `laplacian` | 6.20 | C026 | C121 | — | — |
| `fiedler` | 408.65 | OK | C121 | Baseline | — |

### [compression-codecs](../../test/epsil/applications/compression-codecs.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `frequencies` | 15.98 | C031 | C121 | — | — |
| `entropy` | 12.97 | C026 | C121 | — | — |
| `rleEncode` | 115.42 | C018 → C039@arg | C121 | — | — |
| `huffmanTree` | 851.74 | C018 → C026 | C121 | — | untyped (unknown) |
| `codeLengths` | 88.32 | C001@arg | C121 | — | — |
| `canonicalCodes` | 33.91 | C024 | C024 | — | — |
| `huffmanEncode` | 8.94 | C024@canonicalCodes | C024 | — | — |
| `huffmanDecode` | 89.14 | C073 | C121 | — | — |
| `longestMatch` | 287.66 | C044 | C044 | — | count (match) |
| `lzssEncode` | 73.28 | C018 → C044@longestMatch | C018 | — | untyped (print), longestMatch count (print) |
| `lzssDecode` | 70.21 | C001@arg | C121 | — | — |
| `lzwEncode` | 285.39 | C060 | C060 | — | — |
| `lzwDecode` | 63.56 | C070 → C084 | C070 | — | untyped (match) |
| `bwt` | 95.38 | C023 | C023 | — | — |
| `ibwt` | 102.96 | C050 | C050 | — | — |
| `mtfEncode` | 215.32 | C023 | C023 | — | — |
| `mtfDecode` | 145.02 | OK | OK | Baseline | — |
| `gammaEncode` | 5.66 | OK | OK | Baseline | — |
| `gammaDecode` | 64.00 | C086 | C086 | — | — |
| `makeModel` | 4.81 | C031@frequencies | C031 | — | — |
| `arithInterval` | 8.75 | OK | C121 | Baseline | — |
| `shortestDyadic` | 3.25 | C025 | C025 | Gap | count (match) |
| `arithDecode` | 6.22 | C108 → C067 | C121 | Control | count (unknown), untyped (match), infer (match) |
| `hammingEncode` | 3045.09 | OK | OK | Baseline | — |
| `hammingDecode` | 254.74 | OK | OK | Baseline | — |
| `crc32` | 40.53 | C007@bxor → C003 | C007 | — | bxor digits (match) |
| `codec` | 4.05 | C013@arg | C122 | — | — |

### [quantitative-finance](../../test/epsil/applications/quantitative-finance.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `record` | 10.13 | C014 → C099 | C124 | — | discard (unchecked) |
| `roundHalfEven` | 2.77 | OK | OK | Baseline | — |
| `money` | 1.36 | C061 | C061 | — | — |
| `allocate` | 8.30 | C023 | C121 | — | — |
| `bisect` | 279.92 | C013@arg → C059 | C004 | — | specialize (unknown) |
| `amortize` | 7.88 | C053 | C053 | — | — |
| `flows` | 40.64 | C006 | C121 | Gap | expand bond (match) |
| `macaulay` | 26.72 | C006 → C026 | C121 | — | expand bond (match) |
| `convexity` | 17.75 | C006 → C026 | C121 | — | expand bond (match) |
| `bootstrap` | 1.75 | OK | C121 | Baseline | — |
| `greeks` | 10.96 | OK | OK | Baseline | — |
| `impliedVol` | 10.40 | OK | OK | Baseline | — |
| `crr` | 1093.69 | C012 | C012 | — | — |
| `normals` | 511.39 | C022 | C022 | — | — |
| `mcCall` | 394.46 | C022@normals | C022 | — | — |
| `portfolioVariance` | 3.47 | C112 | C112 | — | — |
| `dayNumber` | 7.63 | C047 | C121 | Control | infer (match) |
| `days` | 7.48 | C001@arg | C121 | — | — |
| `yearFraction` | 0.73 | C001@arg | C121 | — | — |
| `accrued` | 0.78 | C006 → C001 | C121 | — | expand bond (match) |
| `dirtyPrice` | 5.70 | C006 → C001 | C121 | — | expand bond (match) |

### [number-theory](../../test/epsil/applications/number-theory.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `sieve` | 232.65 | C005 → C022 | C005 | Control | bits (match), snapshot (match) |
| `oddPart` | 170.01 | C025 → C063 | C025 | Control | division (match), count (match), integer (match) |
| `strongProbablePrime` | 111.12 | C025@oddPart → C066 → C063@oddPart | C025 | Control | oddPart division (match), oddPart count (match), oddPart integer (match), count (match), integer (match) |
| `millerRabin` | 316.60 | C045 | C045 | — | — |
| `pollardRho` | 622.27 | C025 → C003@call | C025 | — | count (match) |
| `factorize` | 57.28 | C045@millerRabin | C045 | — | — |
| `egcd` | 59.22 | OK | OK | Baseline | — |
| `inverseMod` | 6.68 | C106 | C106 | — | — |
| `crt` | 2.05 | C106@inverseMod | C106 | — | — |
| `smallestPrimitiveRoot` | 98.51 | C066 | C066 | — | count (match) |
| `bsgs` | 16.90 | C060 | C060 | — | count (match) |
| `jacobi` | 216.96 | C021 | C021 | — | — |
| `tonelliShanks` | 3.61 | C025@oddPart → C066@legendre → C063@oddPart | C025 | — | oddPart division (match), oddPart count (match), oddPart integer (match) |
| `sqrtContinuedFraction` | 30.02 | C087 | C087 | — | — |
| `convergents` | 30.42 | OK | OK | Baseline | — |
| `pell` | 7.66 | C087@sqrtContinuedFraction | C087 | — | — |
| `multiplicative` | 0.69 | C012@arg | C121 | — | — |
| `partitionTable` | 341.29 | C005 → C057 | C005 | Control | range (unknown), count (unknown) |
| `quo` | 3.66 | OK | OK | Baseline | — |
| `reducedForms` | 15.55 | C087 | C087 | — | — |
| `reduceForm` | 1.50 | C006 | C121 | Gap | expand form (print) |
| `ecAdd` | 34.86 | C001@arg | C121 | — | — |
| `ecMul` | 0.96 | C001@arg | C121 | — | — |
| `pointOrder` | 2.41 | C001@arg | C121 | — | — |
| `rsaKeyFromPrimes` | 0.18 | C010 | C010 | — | — |

### [linear-algebra](../../test/epsil/applications/linear-algebra.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `matmul` | 144.18 | C048@arg | C121 | — | — |
| `luFactor` | 84.40 | C016 | C121 | — | — |
| `forwardSub` | 75.84 | C036 | C121 | — | — |
| `backSub` | 74.83 | C076 | C121 | — | — |
| `luSolve` | 63.92 | C006 → C058 | C121 | — | expand LU (print) |
| `cholesky` | 12.04 | C028 | C121 | — | — |
| `householder` | 131.91 | C067@reflector | C121 | — | — |
| `householderQR` | 668.30 | C028 | C121 | — | — |
| `leastSquares` | 3.20 | C028@householderQR | C121 | — | — |
| `lowerSolve` | 2.15 | C036 | C121 | — | — |
| `jacobiRotation` | 238.98 | C058 | C121 | — | — |
| `jacobiEigen` | 207.43 | C016 | C121 | — | — |
| `qrAlgorithm` | 48.81 | C011 | C016 | — | — |
| `powerIteration` | 31.61 | C016 | C121 | — | — |
| `inverseIteration` | 33.57 | C016 | C121 | — | — |
| `singularValuesJacobi` | 62.12 | C016@rows | C016 | — | — |
| `luInverse` | 6.24 | C028 | C121 | — | — |
| `cond2` | 0.12 | C016@rows | C016 | — | — |
| `expm` | 126.10 | C016 | C121 | — | — |
| `rref` | 50.57 | C016 | C121 | — | — |
| `nullSpace` | 2.78 | C016@rref | C121 | — | — |
| `bareiss` | 16.68 | C076 | C121 | — | — |
| `gaussJordanInverse` | 5.14 | C074 | C121 | — | — |

### [chemistry](../../test/epsil/applications/chemistry.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `species` | 6.79 | OK | C122 | Baseline | — |
| `addInto` | 24.99 | C054 | C121 | — | — |
| `readCount` | 55.18 | C039@arg | C021 | — | — |
| `readItems` | 122.87 | C039@arg | C054 | — | — |
| `parseFormula` | 35.87 | C089 | C089 | — | — |
| `molarMass` | 11.71 | C041 | C121 | — | — |
| `reaction` | 6.72 | C029 | C122 | — | expand species (unknown) |
| `parseReaction` | 19.92 | C012 | C012 | — | — |
| `balance` | 156.43 | C050@allSpecies | C121 | — | — |
| `equationText` | 3.37 | C012 | C121 | — | — |
| `massDefect` | 7.12 | C050@allSpecies | C121 | — | — |
| `limiting` | 3.84 | C069@arg | C121 | — | — |
| `vdwVolume` | 7.62 | C006 → C012 | C121 | — | expand gasConstants (match) |
| `reactionSum` | 9.64 | C050@allSpecies | C121 | — | — |
| `weakAcidH` | 3.61 | C111 | C111 | — | — |
| `alphas` | 254.06 | OK | OK | Baseline | — |
| `bisect` | 133.22 | C013@arg | C004 | — | specialize (unknown) |
| `polyproticPH` | 1.33 | C012 | C012 | — | — |
| `rk4` | 179.90 | C004 | C004 | — | — |
| `channel` | 5.87 | C012@arg | C122 | — | — |
| `gillespie` | 1185.63 | C012@arg | C121 | — | — |
| `configuration` | 82.40 | C041 | C041 | — | — |
| `unpaired` | 23.56 | C012 | C012 | — | — |

### [interpolation-quadrature](../../test/epsil/applications/interpolation-quadrature.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `lagrange` | 27.22 | OK | C121 | Baseline | — |
| `dividedDifferences` | 4.22 | OK | C121 | Baseline | — |
| `newtonEval` | 5.17 | OK | C121 | Baseline | — |
| `thomas` | 16.20 | C093 | C121 | — | — |
| `splineMoments` | 23.12 | C001@arg | C121 | — | — |
| `cubicSpline` | 16.13 | C001@arg | C121 | — | — |
| `pchipSlopes` | 4.65 | C012 | C121 | — | — |
| `hermite` | 36.28 | OK | C121 | Baseline | — |
| `barycentric` | 442.74 | C023 | C121 | — | — |
| `polyfit` | 9.22 | C068 | C121 | — | — |
| `romberg` | 31.01 | C004 → C091 | C004 | Control | specialize (match), row (match) |
| `adaptiveSimpson` | 298.06 | C002@arg | C121 | — | — |
| `rule` | 12.17 | C083 | C122 | — | — |
| `gaussLegendre` | 26.91 | C012 | C012 | — | — |
| `clenshawCurtis` | 55.10 | C083@rule | C083 | — | expand rule (print) |
| `tanhSinh` | 1006.15 | C004 → C034 | C004 | Control | specialize (match), precision (match) |
| `richardson` | 6.67 | C004 | C004 | Control | specialize (match) |
| `cfTerms` | 114.73 | OK | OK | Baseline | — |
| `convergents` | 3.86 | OK | C121 | Baseline | — |
| `pade` | 8.53 | C012 | C121 | — | — |

### [text-and-data](../../test/epsil/applications/text-and-data.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `record` | 6.77 | C014 → C099 | C124 | — | discard (unchecked) |
| `atEnd` | 32.16 | C002@arg | C121 | — | — |
| `peek` | 23.28 | C002@arg | C121 | — | — |
| `advance` | 11.87 | C002@arg | C121 | — | — |
| `skipSpace` | 17.57 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `expect` | 5.71 | C014 → C002@arg | C121 | — | discard (unchecked) |
| `readString` | 74.49 | C002@arg | C121 | — | — |
| `readNumber` | 9.56 | C002@arg | C121 | — | — |
| `readWord` | 2.14 | C002@arg | C121 | — | — |
| `parseArray` | 14.93 | C002@arg | C121 | — | — |
| `parseObject` | 34.49 | C002@arg | C121 | — | — |
| `parseJson` | 1.96 | C040 | C040 | — | — |
| `quote` | 64.80 | C085 | C085 | — | — |
| `dumps` | 53.36 | C001@arg | C121 | — | — |
| `pretty` | 25.13 | C001@arg | C121 | — | — |
| `get` | 28.14 | C001@arg | C121 | — | — |
| `path` | 15.11 | C001@arg | C121 | — | — |
| `parseCsv` | 285.77 | C053 | C053 | — | — |
| `csvField` | 2.89 | C113 | C113 | — | — |
| `toCsv` | 2.00 | C029 → C016 | C121 | — | bind rows (match) |
| `fromCsv` | 0.92 | C029 → C016 | C121 | — | bind rows (print) |
| `sortBy` | 90.11 | C016 | C121 | — | — |
| `groupAgg` | 1.65 | C016 | C121 | — | — |
| `innerJoin` | 0.57 | C016 | C121 | — | — |
| `pivot` | 5.69 | C016 | C121 | — | — |
| `fixed2` | 1.57 | C061 | C061 | — | — |
| `report` | 9.38 | C016 | C121 | — | — |
| `dayNumber` | 114.10 | OK | OK | Baseline | — |
| `civil` | 152.44 | C065 | C065 | — | expand date (print) |
| `isoWeek` | 1.11 | C065@civil | C065 | — | civil expand date (unknown) |
| `easter` | 4.58 | C065 | C065 | — | expand date (print) |
| `isoText` | 1.52 | OK | OK | Baseline | — |
| `frequencies` | 25.95 | C094 | C121 | — | — |
| `escapeHtml` | 2.12 | C015 | C015 | — | — |
| `inline` | 8.68 | C015 | C015 | — | — |
| `blocks` | 3.15 | C104 | C104 | — | — |
| `render` | 2.26 | C001@arg | C121 | — | — |
| `filterValue` | 2.54 | C114 | C061 | — | — |
| `lookup` | 4.68 | C041 | C123 | — | — |
| `renderTemplate` | 7.54 | C016 | C121 | — | — |
| `toRoman` | 277.13 | C046 | C046 | — | — |
| `fromRoman` | 138.37 | C041 | C041 | — | — |
| `wrap` | 7.03 | C053 | C053 | — | — |
| `levenshtein` | 95.54 | C047 → C037 | C047 | — | count (match) |
| `soundex` | 26.95 | C090 | C090 | — | — |
| `slot` | 4.31 | C001@arg | C121 | — | — |
| `named` | 18.33 | C001@arg | C001 | — | — |
| `parseArgs` | 28.15 | C073 | C073 | — | — |

### [quantum-computing](../../test/epsil/applications/quantum-computing.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `kron` | 20.50 | C016 | C121 | — | bind a (match) |
| `add` | 17.86 | C002@arg | C121 | — | — |
| `onQubit` | 203.00 | C016 | C121 | — | bind m (match) |
| `applyGate` | 304.09 | C001@arg | C121 | — | — |
| `partialTrace` | 19.40 | C078@arg → C016 | C121 | — | bind rho (match) |
| `entropy` | 11.53 | C074@arg | C121 | — | — |
| `hadamardAll` | 335.77 | C001 | C121 | — | — |
| `deutschJozsa` | 5.47 | C001@hadamardAll | C001 | — | — |
| `bernsteinVazirani` | 4.07 | C012 | C012 | — | — |
| `grover` | 106.38 | C001@hadamardAll | C001 | — | — |
| `qft` | 3.92 | C040@newCircuit | C040 | — | — |
| `phaseEstimate` | 67.95 | C078@dft | C078 | — | — |
| `kraus` | 13.35 | C001@arg | C121 | — | — |
| `sample` | 283.21 | C028 | C121 | — | — |
| `chsh` | 58.84 | C016@kron | C121 | — | kron bind a (match) |
| `superdense` | 56.98 | C040@newCircuit | C040 | — | — |
| `swapTest` | 24.63 | C040@newCircuit | C121 | — | — |
| `pauliExpect` | 75.88 | C016 | C121 | — | bind paulis (match) |

### [bioinformatics](../../test/epsil/applications/bioinformatics.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `parseFasta` | 6.63 | C012 | C012 | — | — |
| `findOrfs` | 116.54 | C041@reverseComplement | C041 | — | — |
| `needlemanWunsch` | 116.95 | C006 → C005 → C012 | C121 | — | expand scoring (print), range (print) |
| `alignmentScore` | 2.20 | C006 → C116 | C121 | — | expand scoring (match) |
| `smithWaterman` | 263.41 | C006 → C049 | C121 | — | expand affine (match) |
| `mostFrequent` | 10.28 | C102 | C102 | — | — |
| `deBruijn` | 15.87 | C054 | C054 | — | — |
| `eulerianPath` | 120.53 | C054 | C121 | — | — |
| `bwt` | 231.23 | C048@suffixArray | C048 | — | — |
| `fmCount` | 100.37 | C048@suffixArray | C048 | — | — |
| `argMaxBy` | 9.71 | C039@arg | C121 | — | — |
| `mostProbable` | 231.10 | C016 | C121 | — | — |
| `forward` | 21.74 | C006 → C041 | C121 | — | expand hmm (match) |
| `viterbi` | 28.74 | C006 → C041 | C121 | — | expand hmm (match) |
| `contract` | 9.79 | OK | OK | Baseline | — |
| `argMinPair` | 8.25 | C013@arg | C044 | — | — |
| `upgma` | 13.13 | C018 → C035 | C018 | — | expand cluster (match), untyped (unknown) |
| `neighborJoining` | 6.23 | C090 | C090 | — | — |
| `hardyWeinberg` | 1.87 | C118 | C118 | — | — |

### [symbolic-calculus](../../test/epsil/applications/symbolic-calculus.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `at` | 40.20 | C009 | C009 | — | — |
| `partial` | 85.48 | C009 | C009 | — | — |
| `solveLinear` | 1.89 | C009@partial | C009 | — | — |
| `curl` | 19.96 | C072@jacobian | C072 | — | — |
| `lagrangeEquations` | 8.07 | C009@partial | C121 | — | — |
| `eulerLagrange` | 13.63 | C006 → C009@partial | C121 | — | expand mechanics (print) |
| `fourierCoefficients` | 155.06 | OK | OK | Baseline | — |
| `inverseTerm` | 2.35 | C045 | C045 | — | — |
| `inverseLaplace` | 3.41 | C071 | C071 | — | — |
| `firstOrderLinear` | 10.15 | C059@input | C126 | — | — |
| `classifyRoots` | 2.43 | C001 | C001 | — | — |
| `generalSolution` | 7.36 | C071 | C071 | — | — |
| `rootKind` | 0.73 | C001@arg | C121 | — | — |
| `toTree` | 49.97 | C045 | C045 | — | — |
| `fromTree` | 62.12 | C001@arg | C121 | — | — |
| `dependsOn` | 1.37 | C001@arg | C121 | — | — |
| `deriv` | 34.92 | C001@arg | C121 | — | — |
| `simp1` | 134.07 | C001@arg | C121 | — | — |
| `simplifyTree` | 301.79 | C001@arg | C121 | — | — |
| `size` | 116.09 | C001@arg | C121 | — | — |

### [computational-geometry](../../test/epsil/applications/computational-geometry.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `inCircle` | 884.12 | OK | C121 | Baseline | — |
| `circumcenter` | 15.10 | C008 | C121 | Gap | expand P (match) |
| `winding` | 206.70 | C045 | C121 | Gap | if (match) |
| `centroid` | 5.49 | C103 | C121 | — | — |
| `hull` | 25.76 | C024 | C121 | — | — |
| `intersect` | 10.64 | C001 | C121 | — | — |
| `closestPair` | 29.81 | C051 | C121 | — | — |
| `delaunay` | 108.52 | C035 | C121 | — | — |
| `canonical` | 12.59 | C029 → C016 | C121 | — | expand P (match), bind tris (match) |
| `clip` | 37.05 | C051 | C121 | — | — |
| `buildKd` | 12.73 | C001 | C121 | — | — |
| `nearest` | 192.88 | C001@arg | C121 | — | — |
| `depthOf` | 8.06 | C001@arg | C121 | — | — |
| `deCasteljau` | 8.04 | C008 | C121 | Gap | expand P (match) |
| `deBoor` | 22.65 | C096 | C121 | — | — |
| `qmul` | 13.00 | C071 | C071 | — | — |
| `raySphere` | 5.41 | OK | C121 | Baseline | — |
| `rayTriangle` | 3.67 | C050 | C121 | — | — |
| `circleFrom` | 21.54 | C008@circumcenter → C050 | C121 | — | circumcenter expand P (match) |
| `welzl` | 79.62 | C006@dist2 → C003 | C121 | — | dist2 expand P (match) |

### [statistics](../../test/epsil/applications/statistics.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `var` | 7.37 | OK | OK | Baseline | — |
| `percentile` | 6.35 | OK | OK | Baseline | — |
| `medianOf` | 1.22 | OK | OK | Baseline | — |
| `gammaQcf` | 569.72 | OK | OK | Baseline | — |
| `betaCf` | 1207.20 | OK | OK | Baseline | — |
| `betaI` | 157.52 | OK | OK | Baseline | — |
| `cdfOf` | 356.99 | C001@arg | C121 | — | — |
| `pmfOf` | 0.73 | C001@arg | C121 | — | — |
| `quantileOf` | 49.98 | C001@arg | C121 | — | — |
| `tTest1` | 0.95 | C001@twoSided | C001 | — | — |
| `welch` | 0.71 | C001@twoSided | C001 | — | — |
| `pooled` | 0.66 | C001@twoSided | C001 | — | — |
| `chiSquareTest` | 4.97 | C042 | C042 | — | — |
| `anova` | 2.86 | C001 | C001 | — | — |
| `ranks` | 1.69 | C023 | C023 | — | — |
| `mannWhitney` | 4.34 | C023@ranks | C023 | — | — |
| `ks2` | 13.19 | C012 | C012 | — | — |
| `ks1` | 2.86 | C001@arg | C121 | — | — |
| `pearson` | 5.87 | OK | OK | Baseline | — |
| `corrP` | 0.55 | C001@twoSided | C001 | — | — |
| `linregress` | 3.77 | OK | OK | Baseline | — |
| `ols` | 12.70 | C042 → C058 | C042 | — | matrix (print) |
| `bootstrapMeans` | 177.48 | OK | OK | Baseline | — |
| `kde` | 1.33 | C012 | C012 | — | — |

### [orbital-mechanics](../../test/epsil/applications/orbital-mechanics.epsil)

| Function | Self ms | Closed path | Typed | Outcome | Scratch checks |
|---|---|---|---|---|---|
| `angleBetween` | 1.49 | OK | C121 | Baseline | — |
| `rotZ` | 35.89 | OK | C121 | Baseline | — |
| `rotX` | 9.12 | OK | C121 | Baseline | — |
| `keplerE` | 11.30 | OK | OK | Baseline | — |
| `keplerF` | 28.68 | OK | OK | Baseline | — |
| `shapeOf` | 1.66 | C006 → C001 | C121 | — | expand elements (print) |
| `periodOf` | 1.75 | C001@arg | C121 | — | — |
| `angleFrom` | 2.04 | OK | OK | Baseline | — |
| `rv2coe` | 15.54 | OK | C121 | Baseline | — |
| `coe2rv` | 31.46 | C006 → C012 | C121 | — | expand elements (match) |
| `describeConic` | 0.47 | C001@arg | C121 | — | — |
| `propagateKepler` | 4.67 | C006@withNu → C016@withNu → C006@coe2rv → C016@coe2rv → C012@coe2rv | C121 | — | withNu expand elements (match), withNu bind o (match), coe2rv expand elements (match), coe2rv bind o (match) |
| `hohmann` | 1.39 | OK | OK | Baseline | — |
| `biElliptic` | 1.37 | OK | OK | Baseline | — |
| `stackDv` | 4.81 | C110 | C121 | — | — |
| `stumpffC` | 2.02 | OK | OK | Baseline | — |
| `stumpffS` | 2.58 | OK | OK | Baseline | — |
| `lambert` | 49.79 | C012 | C121 | — | — |
| `cr3bp` | 404.76 | OK | C121 | Baseline | — |
| `jacobi` | 2.21 | OK | C121 | Baseline | — |
| `julianDate` | 1.71 | C006 | C121 | Gap | expand epoch (match) |
| `gmst` | 4.20 | OK | OK | Baseline | — |
| `subPoint` | 20.54 | OK | C121 | Baseline | — |

## Limits of the investigation

- **Measured scope.** Run from the root with `npx tsx benchmarks/epsil-applications.mts --no-timing --json <scratch>/verdicts.json`. Node 26.13.0 on the 18-core Mac, default precision, box lock, initial load 5.6. The instrument runs each program first with automatic compilation and then once with jit off. There is no repeated timing or confidence interval. The source was the benchmark revision 84fc9f117, including the five fixes in the [baseline report](compile-benchmark-2026-12-15.md). The baseline fingerprint was stable. Chemistry had the known CE-3226 check failure with jit off.
- **Replay.** The JSON contains a truncated call string, not serializable live operands. I repeated the capture with the same interpreter instrumentation and inspected the IR exception, operand identity and function literal. A first shared-tree replay was torn by concurrent source changes and its sparse-matrices reduction timed out. I discarded that run and completed all 26 programs in a detached checkout of the benchmark revision, with at most three workers under the lock. The second capture can choose a different slowest call. The original verdicts determine first counts and weights. In particular rleEncode, partialTrace, tableau, stages and combine changed diagnostic family or success. A different constructor of the same sum also occurs. Alternative calls for rleEncode and partialTrace appear after the baseline diagnostic. They are separate witnesses, not sequential repairs.
- **Depth.** The eight programs above were selected by declined self time. All rows were probed, with one short control per diagnostic family. Scratch reduction tried the offending argument alone or successively removed top-level statements while preserving the message. In the isolated run 168 operands and 456 function slices retained a diagnostic. They are not all independent minimal programs. Large slices can still require application bindings. Sparse matrices used the site controls instead of repeating the timed-out minimization. The exprOf example requires the original symbolic environment. The typed column records first stops only.
- **What remains unknown.** An opaque object, a recursive variant or an unavailable operator often stops the investigation before later statements. Some paths stop at a second unresolved type, a retained diagnostic after rewriting, or an invalid scratch substitution. The table omits errors created solely by a scratch substitution. It includes separate callee probes where stated, such as atState on the Robertson path. There is no transitive credit for a callee compiling at another shape. The ranking cannot predict the gains from a general sum or object design. It is an optimum over witnessed paths only.
- **Comparison.** Numeric leaves use the benchmark tolerance of 10⁻⁹ times the larger of one and the two magnitudes. Shapes and sequence lengths must agree. The automated sweep recorded 273 intermediate attempts, 182 matching converted values, 36 matching printed forms, 22 indeterminate and 33 without a comparison, including the 30 probes that discard a procedure result. The latter are compilation probes only. Mutated object state cannot be reconstructed from the recorded reference. A printed match alone earns no credit. Separate checks covered the record fields of reduceForm, numeric list version of partitionTable, the Euler empty row, the polynomial chain and the tableau calculation. Some matching controls specialize the recorded shape and do not cover all calls to that function. No full program was compiled. In particular a successful closed case does not imply that a host can pass a value of that type to the typed entry.
- **Differences.** Of 95 baseline successes, 76 matched, 17 were not compared and the two lcg calls differed as in CE-3234. [CE-3252](../../issues/CE-3252.md) records algebraicOrder returning 0 in place of 4 for RK4 and 5 for Dormand–Prince, plus the amplified observedOrder differences. [CE-3254](../../issues/CE-3254.md) records the lost polynomial factor in pgcd and squareFree. These appear after the diagnostics are bypassed. Target precision explains how small residuals reach exact decisions. None is a verified gain. The typed and closed counts should not be combined.
