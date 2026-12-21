# JavaScript coverage of the 26 Epsil applications · December 18, 2026

## Local sets at d00ff3797

Two more closed calls compile with fallback disabled. Neither earns a
typed gain. The type of the adjacency list in `greedyColouring` leaves its
rows unknown. An arbitrary list of primes in `minimalCover` need not
supply an element at the first position of the sorted candidates.

- In `greedyColouring` the set is a snapshot of the colours of neighbours.
  The program writes to the colour array after building the set. A lazy
  comprehension by itself would not establish when those reads happen.
  On the 34 vertices and 78 edges of the karate graph, taking vertices
  by decreasing degree and then increasing vertex number, and assigning
  the smallest available colour, reproduced all assignments and used
  five colours.
- In `minimalCover` a count of one proves the first filtered prime exists.
  The essential primes form a string set. Enumeration of all 81 possible
  patterns and subsets of the prime candidates gave the unique minimum
  `["--10", "-00-", "01-1"]` and, with don't cares, one of two minima
  `["-100", "1--0", "1-1-"]`. Both calls matched the interpreter with
  folding enabled and disabled. The truth table check covered 16 inputs.

`primeImplicants` still reassigns a set. Removing that obstacle in a
probe exposed a multi-clause guard and a choice between a string and
`Missing` in `combine`. Counting the whole chain would overstate the gain.

### Paired measurement

We used the [December 17 method](application-census-2026-12-17.md#reproduction-and-exceptions)
under the box lock. Starting loads were 6.05/7.68/7.47 and 6.24/7.38/7.39.
Of 789 observed functions, 56 check helpers were excluded. All 733
application selections agreed across the pair on ordinal, argument hash,
signature and direct callees. The unions of callees over all invocations
also agreed. Results and logs matched across the 26 applications, with
1,594 checks passing and the known chemistry failure (CE-3226). Channel
counts varied from 1,880 to 1,894.

| Default JavaScript | Baseline | Local sets |
| --- | ---: | ---: |
| Closed successes | 228 | 230 |
| Closed declines | 505 | 503 |
| Matches | 209 | 211 |
| Skipped | 13 | 13 |
| Flagged | 6 | 6 |
| Typed successes | 110 | 110 |

The two gains account for 72.737 ms of baseline interpreter self time.
There were no losses. The same six flags remain in the random generators
(CE-3234), the absent result of `floorKey` and longitude precision in
`subPoint`. The local set run preceded a scope correction for nested
expressions. The next cumulative run includes that correction.

### Joint opportunities

There are 284 links between declines on selected calls and 335 over
all invocations. The counts of declines with no declining callee fell
from 315 to 313 and from 304 to 302 respectively. Of 213 diagnostic
suffixes, 34 occur in multiple applications. The largest groups by
calls and applications are boxed values (74 in 14), function values
(29 in 13), pattern fields (13 in 6), dynamic dictionary keys (12 in 4)
and arms of two types (11 in 7). These counts overlap the caller graph.

### Changes since the December 17 ledger

The ledger remains historical. There were 690 exact pins. `toBits` was
no longer called. The new input to `strongProbablePrime` was
`(2305843009213693951, 31)` and declined on both sides. The baseline
already includes the integer string width change.

For 18 unreachable ordinals we used invocation one on both sides.
These were `configuration`, `unpaired`, `literal`, `hammingDecode`,
`hammingEncode`, `nearest`, `classIndex`, `jointLogLikelihood`, `egcd`,
`inverseMod`, `oddPart`, `aTimes`, `cyclotomic`, `orthogonal`, `padd`,
`trim`, `easter` and `isoText`.

Another 25 retained their ordinal with a changed argument hash.
These were `iroot`, `hermite`, `addConst`, `callValue`, `compileNode`,
`emit`, `enterScope`, `leaveScope`, `pop`, `popN`, `push`, `pushResult`,
`removeLastPop`, `returnFromCall`, `step`, `millerRabin`,
`strongProbablePrime`, `propagateKepler`, `resolve`, `show`, `walk`, `CSR`,
`dayNumber`, `render` and `toRoman`.

## Local array rows after 437990771

The original graph functions use a separate mutable number array for
each row. The last call to the local search function in `maxFlow`
matters even when it returns false. Its visited vertices give the source
side of the cut. The compiler now preserves that call and the shared
identity of a row and its local alias. An alias cannot escape as an
independent array or be treated as present after a failed lookup.

The closed calls compiled with and without folding. A typed `Graph`
parameter still leaves the input unsupported.

- For `floydWarshall`, repeated Bellman–Ford on the 15 vertices and 40
  edges of F reproduced all 225 distances. The 198 finite values summed
  to 2,046, with maximum 33. The other 27 distances were infinite.
- The four `maxFlow` values and cut capacities were 23, 5, 23 and 13.
  For the pinned 32-vertex network, enumeration of the 32,768 subsets
  of the left side, minimizing each right vertex independently, gave
  135 minimum cuts of capacity 13. Their intersection was the returned
  source side `[1,2,3,5,9,10,11,19,20,29,31]`.
- Ten small directed graphs exercised zero and half-unit capacities
  and disconnected vertices. Every distance agreed with Bellman–Ford
  and the flows agreed with exhaustive cuts.

The final paired run started at load 6.35/5.78/5.94 and included the
scope and comprehension corrections to local sets. It gave 232 closed
successes, 501 declines, 213 matches and 110 typed successes. The four
gains covered 727.118 ms of baseline self time. All 789 selections,
callee sets and 26 results and logs agreed. Channel counts varied from
1,880 to 1,893. No previous success was lost.

Three links between declines disappeared on both measures.
`floydWarshall` and `maxFlow` each called `Graph`, and `flowMatching`
called `maxFlow`. That leaves 281 selected links and 332 across all
calls. The leaf counts stayed at 313 and 302. The 213 suffixes still
included 34 shared across applications.

## Vector trajectories

The pinned second call to `verlet` is the Kepler orbit. The oscillator
had already compiled. An initial position and momentum of length two
establish the width of the vectors stored at each step. The loop must
preserve that width. A callback operating on a vector can establish
a list result even when the record type gives only `function`.

The position and momentum pairs at all 401 steps matched the interpreter
with folding both on and off. The maximum absolute difference across
1,604 components from an independent 56-digit kick–drift–kick calculation
was below 2 × 10⁻¹⁴. Angular momentum stayed within 1.6 × 10⁻¹⁵ of
√3 / 2. The typed wrapper still has no known force callback.

With the same selections at load 6.12/5.88/5.96, the only new success
was this closed call. The count reached 233 successes, 500 declines
and 214 matches. The five gains covered 2,324.880 ms of baseline self
time. Channel count was 1,869. Links stayed at 281 and 332. Leaf counts
fell to 312 and 301. Of 213 suffixes, 33 were shared. Only `qrAlgorithm`
still reported an unknown type for a list local replaced whole.

## Captured scalar parameters and mapped callbacks after 31d59b3d9

In `crr`, the price function closes over the starting price S as well
as the local factors u and d. Its caller supplies the payoff to
`map`. The American put at 100 steps returned 9.23411337270681.
The interpreter returned 9.234113372707057. An independent 48-digit
recursion of discounted exercise values and conditional expectations
gave 9.23411337270705757. The European put returned 9.027276354814017.
Both matched the application's NumPy references with and without
folding. The typed wrapper still lacks the payoff function.

In `gaussLegendre`, the helper that computes the derivative captures
the integer node count. Both the closed and typed call compiled. The
second invocation still has argument hash
`0a62d720255649e6b67032e629d4301b32b7959a1bcaf8163d18b32bfde9a595`.
There is exactly one formal of type `integer`. The recorded literal
10 is an integer, the JavaScript argument was 10 and the wrapper had
no free symbols. The same typed code ran at 1, 5, 10 and 2 nodes in
sequence. In both folding modes the nodes and weights matched the
interpreter. The n-node rules integrated all monomials through degree
2n − 1 on [−1, 1]. At n = 10 the maximum moment error was 4.44 × 10⁻¹⁶.

### Cumulative results through 7a34fb8e5

The final run started at load 6.23/5.93/5.96. All 26 programs had the
same results and logs as the baseline, including the known chemistry
failure. The 789 ordinals, argument hashes, signatures, invocation
counts and caller links agreed. There were no losses.

| Default JavaScript | d00ff3797 | Cumulative |
| --- | ---: | ---: |
| Closed successes | 228 | 235 |
| Closed declines | 505 | 498 |
| Automatic matches | 209 | 215 |
| Automatic skips | 13 | 14 |
| Flagged | 6 | 6 |
| Typed successes | 110 | 111 |

The additional skip is the manually checked quadrature record. The
seven closed gains account for 3,295.616 ms of baseline self time.
This measures how much work the interpreter did on these functions.
It does not measure speedup or a change in full program coverage.

The 281 selected links connect 188 callers to 166 callees. Across all
invocations 332 links connect 199 callers to 192 callees. The remaining
leaf counts are 310 and 299. There are 213 suffixes, 33 shared. The
function value group fell to 27 calls in 12 programs. The leading
boxed value group still covers 74 calls in 14 programs. Pattern fields,
dynamic keys and different arm types remain at 13, 12 and 11 calls.

## Numeric search in barycentric interpolation

At 7a34fb8e5 the closed call in `interpolation-quadrature` declined
at `indexOf(xs, t)`. Selection 356 had argument hash
`c33dae5e705dad3b5a22f503ff0c525dc8f8d5c123721d663bca2771d032b432`.
All 17 nodes and the search value survive conversion to double. The
compiler checks both arguments on each call that shares the body.
The declarations alone do not prove that equality survives rounding.
There is no typed gain.

At t = 0.54 the interpreter returned 0.1690787968703381. With folding
on and off, JavaScript returned 0.16907879687033814. Evaluating the
Lagrange basis for the Runge function at 27/50 with exact arithmetic
gave 342547801694830590089513/2025965455370025634765625. The tests
also cover exact hits at 0.5, 0 and −1. Separately, direct and mapped
searches could confuse 0.54000000000000000001 with 0.54 or 2⁵³ + 1
with 2⁵³. Searches that lose those distinctions now decline.

### Paired results against 785605e73

The locked replay started at load 24.77/16.20/9.17. It compared the
same selections on both sides, including the 18 first calls listed
above and the first invocation of each excluded check helper. All 789
ordinals, argument hashes, signatures and callee sets matched.
Only the invocation count of `channel` varied, from 1,837 to 1,910.
The 26 results and logs agreed. Both automatic runs passed 1,595
checks. Both instrumented runs passed 1,594 with the same chemistry
failure (CE-3226).

The only change among 733 application calls was `barycentric`, which
compiled and matched. This brings closed successes from 235 to 236
and declines from 498 to 497. Across all eight gains there are now
216 automatic matches, 14 skips and the same six flags. Typed
successes stayed at 111.

Excluding self calls, the 281 selected links and 332 links across all
invocations were unchanged. The counts of declines with no declining
callee fell to 309 and 298. Of 213 diagnostic suffixes, 33 were
shared across applications. Boxed values still lead with 74 calls
in 14 programs, followed by function values with 27 in 12.

### Graph constructor probe

On three vertices and the edges (1, 2) and (2, 3), `simpleGraph`
lost the integer type of each endpoint on entry to the function. In
a separate probe preserving the integer type let `Edge` compile.
The next decline was the `list<Edge>` argument of `Graph`. The
matching programs have further obstacles in recursive augmentation
and `SetFrom` of pairs. None is included in the counts above.

## Lists of declared records and bindings inside helpers

The next baseline is `83022ae64`. It already had one more closed match
and one more typed compilation than the preceding table. The paired
change adds seven closed calls in four applications and one verified
typed call. All 26 whole sources still decline in the CLI.

| Default JavaScript | Baseline | With both changes |
| --- | ---: | ---: |
| Closed successes | 237 | 244 |
| Closed declines | 496 | 489 |
| Automatic matches | 217 | 222 |
| Automatic skips | 14 | 16 |
| Flagged | 6 | 6 |
| Typed compilations | 112 | 113 |

We used the [paired replay](application-census-2026-12-17.md#reproduction-and-exceptions)
on isolated copies of the same commit under one box lock, with the
18 substitutions above and invocation one for check helpers. Node
26.13.0 ran three children at a time at default precision, with no
warmup or timing loop. The command for each child was
`node --import tsx benchmarks/audit18.mts --child PROGRAM no-timing FILE SIDE`
using a scratch copy of the application harness. Starting loads on 18
cores were 6.1/6.0/6.1 and 6.40/6.23/6.14. At release the load was
7.1/6.5/6.3.

All 789 selections agreed on ordinal, argument hash, signature, direct
callees and the union of callees across invocations. Only the call
count of `channel` varied (1,883 and 1,839). Excluding 56 check helpers
left 733 calls, 690 matching the historical pins. Results, logs and CLI
declines agreed across the pair. Automatic execution passed 1,595 checks.
With the JIT off, 1,594 passed and chemistry failed one (CE-3226).
No successful compilation was lost. The four random generator flags
(CE-3234), `floorKey` and `subPoint` were unchanged.

### Which changes worked together

All seven were first invocations. Each ran without fallback or free
symbols and gave the same JavaScript value with constant folding on
and off. Together they accounted for 43.255 ms of baseline interpreter
self time. This gives no estimate of speedup.

| Evidence needed at the call | Closed gains | Typed gains |
| --- | --- | --- |
| Same nominal element declaration | `Graph`, `area`, `centroid`, `inertia` | 0 |
| That declaration and integer tuple components | `simpleGraph` | 0 |
| Fresh local in each helper call | `pchipSlopes` | 0 |
| Predicate parameter in its own scope | `ks2` | 1 |

The automatic comparator skipped both graph results. We checked each
against the interpreter's tagged dictionary and the original karate
edge list. Both returned 34 vertices, an undirected graph and all 78
ordered endpoint pairs with weight one. Keeping the integer lane alone
still leaves `Graph` declining. The specialization uses both width and
lane at a declared list parameter. An untyped function called first on
points and then on a scalar keeps its earlier decline.

For the I-beam, subtracting the two side voids from the enclosing
rectangle gives area 200 × 300 − 190 × 260 = 10,600. Symmetry gives
centroid 150 and the second moment is (200 × 300³ − 190 × 260³) / 12
= 515140000/3. JavaScript returned 171713333.3333333. The declared
element identity comes from the actual constructors. Host record lists
and the open `pairs: list` annotation alone do not supply it.

The endpoint helper in `pchipSlopes` gave slopes
`[0, 0, 1.5, 0, 0, 1.5]`. Fourteen additional cases agreed with
the clipped one-sided estimates and the weighted harmonic mean on
interior intervals, including plateaus, reversals and unequal spacing.
The original parameters are bare lists.

The `ks2` call retained SHA-256
`da04ed3c60390a632d69374ed7b536cf7d4a276567f5f561ad14a4ac4fcdae35`.
The wrapper had exactly the two formals of the declaration, each
`list<real>`. The actual vectors had 10 and 12 real entries. We checked
both JavaScript arrays element by element against the recorded literals,
reading decimal objects such as `{num: "6.0"}` as numbers. Both typed
runners had no free symbols and gave 0.75, the interpreter's 3/4.
A separate sweep combined equal observations before updating integer
counts on a common denominator. Both folding modes agreed with the sweep
and interpreter on all 64 ordered pairs of eight samples.

### Remaining joint opportunities

| Decline graph, excluding self calls | Before | After |
| --- | ---: | ---: |
| Selected edges / callers / callees | 281 / 188 / 166 | 273 / 183 / 163 |
| All edges / callers / callees | 332 / 199 / 192 | 320 / 190 / 189 |
| No declining callee, selected / all | 308 / 297 | 306 / 299 |
| Distinct suffixes / shared by programs | 212 / 33 | 206 / 32 |

Grouping by the text after the last colon and space, the leading
families now cover 74 boxed values in 14 applications, 25 function
values in 12, 13 pattern fields in six, 12 dynamic keys in four and
11 incompatible arms in seven. Together they cover 135 calls in 21
applications. Only 81 have no declining selected callee, or 78 over
all invocations. The first two families alone cover 99 calls in 19
applications, with 55 and 52 such leaves. Across all invocations these
99 call 25 distinct declining functions outside the two families.
An observed dependency need not be the next compiler refusal.

- The boxed group still has 68 objects supplied by callers and six
  characters. A snapshot of an object would lose writes through aliases.
  The character sites are `argMaxBy`, `readCount`, `readItems`,
  `rleEncode`, `eliminate` and `matchStar`. A scratch probe passing
  character literals through the string lane exposed exact membership,
  a writable list of runs and a possibly absent text read in
  `readCount`, `rleEncode` and `matchStar` respectively. We discarded
  that probe without running its output.
- Returning a closure (`kde`, `standardScaler`) still needs a function
  value at the boundary. Bypassing capture checks in a separate diagnostic
  probe left `pade` and `dwtStep` reading list parameters of unknown
  layout. Neither probe contributes a gain.
- `kuhnMatching` now reaches the binding of the local augmentation
  function. `flowMatching` still needs a set of pairs. `solveTruss`
  reaches a possibly out-of-range index. `reaction` still declines
  on its list of species with different atom dictionaries, and the
  structural records in `groupMeans` carry no nominal identity.

## Indexed writes through a copy of a parameter after 4ea51aebd

| 733 selected calls | Baseline | With indexed writes |
| --- | ---: | ---: |
| Closed compilations | 244 | 248 |
| Declines | 489 | 485 |
| Interpreter matches | 222 | 226 |
| Uncompared / flagged | 16 / 6 | 16 / 6 |
| Typed compilations | 113 | 113 |

We repeated the paired replay above in separate worktrees at the same
commit, using the same pins, substitutions, precision and three children
per side. Each side held the box lock. Starting loads were 4.7/5.6/6.8
and 6.4/6.1/6.9 on 18 cores (the second lock also covered area tests).
The final load was 9.2/7.7/7.4. All 789 selections, including the 56
check helpers, matched by ordinal, argument hash, signature and both
callee sets. There were 690 historical matches. Only the invocation
count of `channel` varied (1,925 and 1,887).

The 26 results, logs and whole-program declines matched. Automatic
execution passed 1,595 checks and the interpreter passed 1,594 with the
one known chemistry failure (CE-3226). No compilation was lost. The same
six flags remain, including the four generator cases (CE-3234).
`simpleGraph` still compiles and remains outside the harness comparison.

### Four newly checked calls

An open parameter can leave `y[i] = v` as an indexed assignment at
boxing. The call supplies a list type for the initial value of `y`.
The local owns a copy. Tracking cell writes separately preserves the
identity of mutable arrays across loops, including the fresh boolean
table used in a sieve. The triangular solvers also need one ordered
read per term in a comprehension consumed immediately by a sum. A saved
comprehension or an additional effect still declines.

| Function | Invocation | Independent check | Maximum absolute error |
| --- | ---: | --- | ---: |
| `forwardSub` | 1 | residual of the unit lower system | 0 |
| `backSub` | 1 | residual of the upper system | 1.12e-16 or less |
| `lowerSolve` | 1 | residual of the lower system | 0 |
| `sorSweep` | 22 | one sequential update in compressed row order | 5.56e-17 or less |

With folding on and off, all four had no free symbols. The largest
absolute difference from the interpreter was below 9.3e-15. For the
sparse check we updated each component by adding the relaxation factor
times the difference between the unrelaxed solution and the old entry.
A second check used the four application function bodies with known
integer solutions at sizes 1, 2, 3, 5 and 8. We formed each right-hand
side by matrix multiplication and used a lower triangular system with
unit relaxation for the sweep. All 40 runs recovered the solution.

None supplies a typed gain. The first three wrappers lack a concrete
matrix type for argument one and the last needs a `CSR` input. In
`luSolve`, the permuted right-hand side still proves only
`indexed_collection<number>`. In `sor`, the argument of the protocol
method `apply` lacks proof of `list<number>`. The refusals in
`singularValuesJacobi` and `cond2` now point to the matrix local
`W` whose rows are replaced, outside the rank-one update rule.

### Joint opportunities after the sweep

| Decline graph, excluding self calls | Before | After |
| --- | ---: | ---: |
| Selected edges / callers / callees | 273 / 183 / 163 | 269 / 181 / 160 |
| All edges / callers / callees | 320 / 190 / 189 | 316 / 188 / 186 |
| No declining callee, selected / all | 306 / 299 | 304 / 297 |
| Distinct suffixes / shared by programs | 206 / 32 | 206 / 31 |

The five largest groups above still cover 135 calls in 21 programs,
with 81 selected leaves and 78 over all invocations. Boxed values
and function values still account for 74 and 25. Their combined 99
calls have 55 selected leaves and 52 over all invocations, with 25
distinct declining callees outside the two groups across invocations.
A local list copy gives no proof that copying an external object
would preserve its aliases or that a returned closure can be represented.

## Live object arguments after a9837cff8

A closed JavaScript call can hold a direct engine object by reference.
Its nominal type fixes the fields. The compiled code reads the current
values, even after the interpreter replaces an array. The same object
in two argument positions stays shared. The compiler accepts the same
integer fields and boxed integer or number arrays as for local objects.
It never substitutes the contents at compilation time. A non-integer
store throws before changing the integer field. In particular, reading
outside an integer array cannot write `NaN` into the caller's object.

| 733 selected calls | Baseline | Live references |
| --- | ---: | ---: |
| Closed compilations | 248 | 261 |
| Declines | 485 | 472 |
| Ordinary harness matches | 226 | 226 |
| Separate call-entry matches | 0 | 13 |
| Other uncompared / flagged | 16 / 6 | 16 / 6 |
| Typed compilations | 113 | 113 |

The paired replay used the same pins and substitutions as above, in
separate worktrees at the same commit under the box lock. Node 26.13.0
ran three children at a time at default precision, without warmup or
timing repetitions. Starting loads on 18 cores were 13.1/9.7/8.0 and
7.5/8.1/7.8. All 789 selections including helpers matched on ordinal,
argument hash, signature and both callee sets. There were 690 historical
matches. Only the count for `channel` varied (1,909 and 1,830).

Results, logs and all 26 whole-program declines agreed. Automatic
execution passed 1,595 checks. The interpreter passed 1,594 with the
known chemistry failure (CE-3226). No previous compilation was lost
and no flag changed. The four generator flags (CE-3234), `floorKey`
and `subPoint` remain. No typed gain follows from a closed call that
already supplies the identity of the object.

### How to compare a live argument

The historical hash identifies the retained call. It does not establish
the state of a mutable operand when the call began. A heap may have
been emptied by the time the program finishes. The ordinary benchmark
therefore reports a compilation verdict and skips comparisons and
repeated timings for direct object arguments. It reports 29 uncompared
calls including these 13.

For the separate check, the scratch harness saved the slots and boxed
array cells **before** the selected invocation. It built fresh objects
of the pinned types from that state, preserving shared references within
each copy. One copy went to the interpreter and one to each compilation
with folding off and on. We checked the starting field hash again after
compilation, required no free symbols and compared both the returned
value and every final field and array cell with the harness comparator.
All 26 comparisons passed. The application programs were unchanged.

| Program | Function, invocation and interpreted result |
| --- | --- |
| Data structures | `heapPop` 11 → 10, `slot` 44 → 3, `peekFront` 1 → 1, `peekBack` 55 → 32 |
| Data structures | `popFront` 1 → 8, `popBack` 10 → 10, `prefixSum` 1 → 223, `rangeMin` 17 → 2 |
| Graph algorithms | `before` 1324 → true, `heapPop` 84 → (59, 16), `findRoot` 1 → 9, `union` 45 → false |
| Optimization | `nextUniform` 356 → 1507797950/2147483647 |

### What remains of the 99 calls

| Decline graph, excluding self calls | Before | After |
| --- | ---: | ---: |
| Selected edges / callers / callees | 269 / 181 / 160 | 253 / 173 / 151 |
| All edges / callers / callees | 316 / 188 / 186 | 300 / 181 / 177 |
| No declining callee, selected / all | 304 / 297 | 299 / 291 |
| Distinct suffixes / shared by programs | 206 / 31 | 220 / 31 |

Of the original 99 calls in 19 programs, 86 still decline in 18
programs. Of those, 48 have no declining selected callee, or 45 over
all invocations. Across all invocations they call 23 distinct declining
functions outside the group. The suffix count rose because diagnostics
now identify individual fields.

- Of the 74 boxed values, the same six characters still decline. Of
  the 68 objects, 13 compiled and 48 need other field types in seven
  applications. The Monkey interpreter alone has 24 such cases involving
  tokens, constants and environment dictionaries. Other examples include
  the character list in `Cursor`, bounded integer arrays in `UnionFind`
  and `BloomFilter`, and the scalar state of `pidStep` and `stepSection`.
  Three calls use a generic hash map. `isEmpty` reaches its type
  parameter and `anneal` reaches a field of `converged`.
- `adaptiveSimpson` and `counted` now reach function values, bringing
  that group from 25 to 27 calls in 12 applications. Twenty have no
  declining callee by either measure. The other seven include
  `wavedec` calling `dwtStep` and `gillespie` calling `channel`.
  Returning a closure (`counted`, `kde`, both scalers and
  `multiplicative`) and returning a record with a function field
  (`channel`, `event`, `separable`) require a representation at the
  result boundary. A direct local helper need not escape. In `coe2rv`
  the helper reads an orbital record and calls user-defined rotations.
  A scratch compilation allowing those captures and calls still declined
  on the result type `tuple<unknown, unknown>`. We discarded the probe.
- Another 27 calls with object arguments were outside the original 99.
  They decline earlier because the top-level call asks for the value
  of a procedure returning `Nothing`. A compiled helper can still call
  such a procedure for its effects, as in the heap operations above.

## Real object fields and captured list parameters after b66b44a9b

Two changes apply across applications. A local or live object can hold
scalar `real` and `number` fields. A directly called local helper can
read a numeric vector parameter of its enclosing function. The compiler
checks the parameter's definition at the declaration of the helper.
A single unfiltered range inside the helper can bind its index in the
element expression. The range bounds still use the outer bindings.
This admits a sum over a filter without admitting escaping functions.

The same paired replay ran on separate trees at `b66b44a9b` under the
box lock, with the earlier substitutions, Node 26.13.0, default precision,
three children and no timing passes. We also ran an intermediate replay
with just the object changes. The final replay includes the constructor
guard added after review.

| 733 selected calls | Baseline | Object changes | Combined |
| --- | ---: | ---: | ---: |
| Closed compilations | 261 | 264 | 266 |
| Declines | 472 | 469 | 467 |
| Ordinary matches | 226 | 227 | 229 |
| Separate call-entry matches | 13 | 15 | 15 |
| Other uncompared / flagged | 16 / 6 | 16 / 6 | 16 / 6 |
| Typed compilations | 113 | 114 | 114 |

Starting loads on 18 cores were 10.6/8.5/7.3, 10.0/9.2/7.9 and
5.6/7.2/7.5. All 789 selections including check helpers retained their
ordinals, argument hashes, signatures and both sets of direct callees.
There were 690 matches to the historical pins. Only the invocation
count of `channel` varied between baseline and final (1,904 and 1,861).
Logs and program results agreed. Automatic execution passed 1,595 checks
and the interpreter passed 1,594 with CE-3226. All 26 whole programs
still declined. No earlier compilation was lost. The six flags remained
the four generator cases (CE-3234), `floorKey` and `subPoint`.

### Evidence for the new calls

- `runPid(50)`, invocation 1, still has the signature
  `(steps: integer) state -> list<unknown>`. The wrapper was
  `Function(Block(runPid(arg_1)), Typed(arg_1, "integer"))`. It took one
  positional integer and had no free symbols. The SHA-256 of the selected
  call was `f2a222706300aaebb1e08f58a4369593134780becb194b870c6bdf6a3134a326`.
  We ran the typed wrapper and separately compiled closed calls at 1, 2,
  10, 21, 50 and 91 steps with folding on and off, without fallback.
  Each returned exactly the requested number of samples.
  For an independent check, start at output zero, integral zero and
  previous error one. Set `a = exp(-0.1)`. For each error `e = 1 - y`,
  add `e / 10` to the integral, set `u = 2e + integral + e - previous`,
  save `e` and update `y = a*y + (1-a)*u`. Against 65-digit decimal
  arithmetic, the largest absolute error across the interpreter and
  four compiled runs (875 samples) was 2.23 × 10⁻¹⁶ or less.
- `pidStep` invocation 8 returned 1.0474271865297753 and left the
  integral at 0.4593813960889869. `stepSection` invocation 16 returned
  0.002211707222771227 and left the two delays at −0.05162149232212791
  and −0.00975800017830131. We checked the controller and biquad
  equations separately from the call-entry comparison above. Both
  folding settings matched the interpreter on every field and cell
  for all 15 live calls. Neither object parameter is a typed gain.
- `pade` invocation 1 captured the Taylor coefficients. The numerator
  and denominator of the [3/3] approximant of the exponential both
  have absolute coefficients 1, 1/2, 1/10 and 1/120, with alternating
  signs in the denominator.
- `dwtStep` invocation 5 captured the input signal. We recomputed all
  16 coefficients by periodic convolution at even offsets with the D4
  filter and its reversed, alternating-sign detail filter. Across both
  folding settings and the interpreter the largest absolute error was
  below 3 × 10⁻¹⁵ for D4 and 5 × 10⁻¹⁶ for the Padé coefficients.
  Both calls still decline at a bare `list` input in the typed wrapper.

### Joint opportunities

| Declining calls only | Baseline | Combined |
| --- | ---: | ---: |
| Selected edges / callers / callees | 253 / 173 / 151 | 250 / 170 / 148 |
| All edges / callers / callees | 300 / 181 / 177 | 297 / 178 / 174 |
| No declining callee, selected / all | 299 / 291 | 297 / 289 |
| Distinct suffixes / shared by programs | 220 / 31 | 216 / 32 |

Of the 48 field and 27 function-value declines, 71 remain. Of those,
38 have no declining selected callee, or 35 over all invocations.
Together they call 21 distinct declining functions outside the group
over all invocations. The fifth gain, `runPid`, had declined at a
constructor. It needed both construction and the calls to `pidStep`.

Function-value diagnostics fell to 24 in 11 programs, including 18
with no declining callee. Two compiled. The third, `wavedec`, now
reaches the join of detail rows with lengths known only at run time.

In isolated compilation probes we bypassed the capture restriction
for specific helpers to find the next decline. We did not run that
code or count it. `needlemanWunsch` then reached a loop writing a list
with statically known elements. `fitGnb` reached a restriction on the
use of rows. `lambert` reached a non-scalar tuple result. Only the
coefficient lookup and the filter sum had a common path through the
existing list operations. Neither requires returning a function.

### Boundaries

The declaration fixes a scalar field's lane even when the initializer
is zero. Construction and assignment reject non-finite values for
`real`. The same values can be stored in `number`. Reading a complex
or symbolic field cannot silently return its real part. In `sosfilt`
the delay constructor now lowers, but a lazy comprehension that creates
mutable objects still declines. Eager allocation could change when
objects are created and which references the program shares.

The remaining 46 field declines span five programs. These are the first
unsupported fields, so resolving one need not resolve the call.

| Program | Calls | First unsupported fields |
| --- | ---: | --- |
| Monkey interpreter | 24 | `consts` (10), `toks` (9), `store` (5) |
| Data structures | 12 | `edges` (6), `slotOf` (2), `parent` (2), `bits` (2) |
| Text and data | 8 | `cs`, a list of characters |
| Machine learning | 1 | `W1`, a list of rows |
| Quantum computing | 1 | `ops`, a list without a declared element type |

The dictionary fields in the trie, cache and Monkey environments have
different value types. The trie also needs lists, and the environments
can link to other environments. The bounded integer arrays in union-find
and the Bloom filter use machine storage. JavaScript's `arraySync()`
tracks array arguments, direct references and allocations. It does
not discover a replacement array by following an object field.
Reusing raw cell reads would skip that synchronization.

`simpleGraph` and `Graph` still compile. We separately checked the
`simpleGraph` result against the tagged interpreter dictionary and
the two source lists of pairs. Both folding modes preserved the vertex
count, undirected flag, edge order, endpoints and unit weights on the
karate club (34 vertices, 78 edges) and Petersen (10 vertices, 15 edges)
graphs. These checks add no new compilations.

## Live integer dictionaries after 4a8d8a541

The trie and LRU cache use `dictionary<integer>`. The first replay
with direct lookup and partial layouts compiled `get` and `lruOrder`.
A string probe also compiled `child`, but the selected call passed a
boxed character. Only the final replay with a proof about the parameter's
uses compiled that call.

| Selected call | Invocation | Independent check |
| --- | ---: | --- |
| `child` | 961 | Node 6 and the character “e” select the edge `6:e` with value 7. |
| `get` | 93 | Key 12 has no slot. The result is −1 and the links stay unchanged. |
| `lruOrder` | 1 | Following the links from the least recent key gives 7, 15, 11, 4, 2, 8, 18, 14. |

The comparison used the same pins and substitutions under the box lock
with Node 26.13.0 at default precision, three children and no timing
passes. The two first trees started at `4a8d8a541`, the last at
`ef76bd3f5` with identical compiler and application sources before this
patch. Starting loads were 8.8/9.1/12.1, 6.1/8.1/11.3 and 26.3/21.9/16.2
on 18 cores. These runs measure coverage only.

For the trie and cache we saved immutable dictionary and list values
at call entry, alongside the existing scalar and array snapshots.
We checked the starting state, result and final fields on fresh copies
with folding on and off, without fallback or free symbols. Our first
baseline check compared serialized decimals and doubles. That flagged
`pidStep` and `stepSection`. Replaying all five programs with live
matches and comparing numbers numerically confirmed that the largest
difference in those fields was below 6.26 × 10⁻¹⁷.

| 733 selected calls | Baseline | Dictionary lookup | With character proof |
| --- | ---: | ---: | ---: |
| Closed compilations | 266 | 268 | 269 |
| Closed declines | 467 | 465 | 464 |
| Ordinary matches | 229 | 229 | 229 |
| Separate call-entry matches | 15 | 17 | 18 |
| Other uncompared / flagged | 16 / 6 | 16 / 6 | 16 / 6 |
| Typed compilations | 114 | 114 | 114 |

The 789 selections including check helpers agreed on ordinal, argument
hash, signature and both callee sets. We retained 690 historical pins.
Only the invocation count of `channel` varied (1,867 at baseline and
1,904 at the end). The program results, logs and all 26 whole-program
declines agreed. Automatic execution passed 1,595 checks, the interpreter
1,594 with CE-3226. No compilation was lost. The same six flags remain
(four generator cases under CE-3234, `subPoint` and `floorKey`).
The three new calls supply the actual object as an operand. None
establishes a typed entry point for an object parameter.

### Joint opportunities

| Declining calls only | Baseline | Final |
| --- | ---: | ---: |
| Selected edges / callers / callees | 250 / 170 / 148 | 246 / 168 / 147 |
| All edges / callers / callees | 297 / 178 / 174 | 291 / 175 / 173 |
| No declining callee, selected / all | 297 / 289 | 296 / 289 |
| Distinct suffixes / shared by programs | 216 / 32 | 222 / 33 |

Of the original 46 field declines, 43 remain. The 13 whose first
unsupported field was a dictionary included six trie calls, two cache
calls and five Monkey calls. Ten still decline, five with no declining
selected callee, or four over all invocations. Over all invocations the
group calls four declining functions outside it. Function-value declines
remain at 24. The six earlier boxed-character declines also remain.

### What a dictionary lookup needs

A live object has already been constructed. We can leave fields outside
the supported layout alone and decline when an operation tries to use
one. This matters for the trie, which also stores two lists. A local
constructor still has to supply every field. The lookup reads the
current dictionary before evaluating the key. A present entry must
be a boxed integer. The code represents an absent key as `NaN`, so
`IsMissing` and `Coalesce` can distinguish it from a stored zero.
We checked missing, zero, positive and negative entries across repeated
runs with interpreter replacements. A symbolic integer threw instead of
taking the missing branch.

In a separate replay, we used the unchanged cache functions and the
application's 150 operations. We generated the 300 draws independently
with integer arithmetic from seed 77. The interpreter ran `set` on
two fresh caches of capacity eight. One used interpreted `get`, the
other used a compiled call per key, reused after insertions and
evictions. We compared every field and array cell after each operation
and compared compiled `lruOrder` with a JavaScript `Map` maintained in
recency order. Both folding settings gave 46 hits and 57 misses and
ended at `[7, 15, 11, 4, 2, 8, 18, 14]` from least to most recent.
The compiled trie lookup for the first letter of “ab” returned zero
on an empty trie and 2 after the interpreter inserted the word.

### Why the other accesses still decline

- The trie's `walk` passes an object read into a fold over characters.
  The callback restriction still applies. `countPrefix` also needs
  indexing into the `below` list. Adding words and updating the cache
  require dictionary replacement, which this change does not compile.
- Monkey uses `dictionary<any>` for two different purposes. In an
  isolated probe, the unchanged `envGet` read an integer locally and
  a string through an outer environment. `resolve` returned the named
  tuple `sym("a", "GLOBAL", 0)`. The current contents of a dictionary
  cannot prove the type of a later lookup. `define` also reads
  `outer` and `defineFree` appends to the list of free symbols. Both
  replace the stored dictionary. Treating it as an integer table would
  fail even on these small examples.

### Why a boxed character needs a use check

Converting every boxed character literal to text was unsafe. A host
predicate that distinguishes a character from a string returned true
in the interpreter and false after JavaScript reboxed its argument.
Both direct and forwarded calls now decline. A named function can
receive the text of a character at an unannotated parameter if every
read feeds a string interpolation or supplies the key of an integer
dictionary field. A nested function or any other use prevents that
conversion. The selected `child` call uses interpolation. Separate
key checks included a composed and decomposed accent, a multi-code-point
emoji and the strings `__proto__` and `constructor`.

## Character lists on direct cursor arguments after 8561f1c38

Eight calls in `text-and-data` first declined on the `cs` field of
`Cursor`. Two had no declining callees. The list is already a sequence
of boxed characters. Counting them and indexing one cell need neither
a copy nor another pass over the text. Joining a range visits only
the selected cells. Reading the field before the index matters because
the index expression can have effects.

We ran the same 26 programs on two trees based on `8561f1c38`, using
the same pins and substitutions, Node 26.13.0, default precision, three
children and no timing passes. Both runs held the box lock. The starting
loads were 8.6/10.9/14.9 and 10.4/11.4/14.2 on 18 cores. For a cursor
we saved the immutable list and the position at call entry. Each replay
started with an independent object. The proof compares the result,
the full list and the final position with folding off and on, fallback
disabled and no free symbols.

| Selected call | Invocation | Independent check on saved input |
| --- | ---: | --- |
| `atEnd` | 349 | Position 152 of 176 gives false and stays at 152. |
| `peek` | 453 | Position 74 holds “o” and stays at 74. |
| `advance` | 135 | Position 74 holds “o” and advances to 75. |
| `readWord` | 3 | Positions 104 through 107 spell “true”. The result is true and the next position is 108. |

| 733 selected calls | Baseline | Cursor reads |
| --- | ---: | ---: |
| Closed compilations | 269 | 273 |
| Closed declines | 464 | 460 |
| Ordinary matches | 229 | 229 |
| Separate call-entry matches | 18 | 22 |
| Other uncompared / flagged | 16 / 6 | 16 / 6 |
| Typed compilations | 114 | 114 |

All 789 selections including check helpers agreed on ordinal, call
hash, signature and both callee sets, with 690 historical pins.
Only the invocation count of `channel` varied (1,858 and 1,914).
All 26 results, logs and whole-program declines agreed. Automatic
execution passed 1,595 checks and the interpreter passed 1,594
(CE-3226). The four CE-3234 flags, `subPoint` and `floorKey` were
unchanged. No success was lost. Each new call supplies the object
directly. A typed `Cursor` parameter still declines.

### Boundaries

- A single missing cell gives `undefined`. A missing position in a
  joined range raises an error before the cursor advances. The
  `readWord` probe agreed on result or failure and final position for
  224 combinations of four inputs, seven positions, four words and
  two folding settings. It included empty inputs, negative indexes,
  decomposed accents and a multi-code-point emoji.
- A character may pass through a branch and a helper return. Sending it
  to a host function as a string would lose its type. The compiler tracks
  these uses and declines both direct and forwarded host arguments.
- `readNumber` needs `IsMatch`. The Unicode escape in `readString`
  advances the cursor in a lazy comprehension. Eager evaluation could
  change which positions it reads.
- The standalone `skipSpace` and `expect` calls ask for a `Nothing`
  result. Calling `skipSpace` for its effects and returning the position
  in a separate probe exposed another decline at membership in a list
  of whitespace strings.
  Both `parseArray` and `parseObject` now reach that membership test.

### Joint opportunities

| Declining calls only | Baseline | Cursor reads |
| --- | ---: | ---: |
| Selected edges / callers / callees | 246 / 168 / 147 | 231 / 163 / 143 |
| All edges / callers / callees | 291 / 175 / 173 | 276 / 170 / 169 |
| No declining callee, selected / all | 296 / 289 | 297 / 290 |
| Distinct suffixes / shared by programs | 222 / 33 | 222 / 34 |

Function values still account for 24 calls across 11 programs, 18
without a declining callee over all invocations. Unsettled pattern
fields account for 13 across six programs, ten without a declining
callee. Nonconstant dictionary keys account for 12 across four
programs, eight without a declining callee.

Grouping the function-specific messages for a `Nothing` result gives
30 calls across seven programs, 20 without a declining callee over all
invocations. In separate probes we used each heap's `heapPush`, the
graph heap's `heapSwap` and the binary heap's `siftUp` and `siftDown`
as statements and returned the size. After pushing 4 and 2 and
exercising the helpers, both heaps agreed with the interpreter on
size and every cell after each operation. These probes earn no gains.
The original root calls still need a result convention for `Nothing`.

## Direct procedures on live objects after 0c0255e83

The earlier heap probes needed a wrapper to put the procedure call
in statement position. A JavaScript function literal ending in such
a call already returns `NaN` for `Nothing`. A direct user procedure
call with an engine object among its arguments can use the same
convention when the call is the entire expression. The compiler still
checks the body before lowering it as a statement. This exception does
not extend to a host call, a dispatched method, a standalone loop or
a procedure used as a list element.

### How we checked mutations

We saved the fields at the selected invocation, including a copy of
every mutable array, and again immediately after the procedure ran.
A separate interpreter replay had to give `Nothing` and the original
post-call state. Each JavaScript replay used a fresh copy, no fallback
and no free symbols. Compiling had to leave the copy unchanged. Running
had to give `Number.isNaN(result)` and the interpreter's final fields,
with folding both off and on. We also calculated the expected changes
from the initial fields and arguments independently.

| Program | Call and invocation | Check on the selected input |
| --- | --- | --- |
| Data structures | `heapPush` 55 | The size rises from 54 to 55 and cell 55 receives 809. |
| Data structures | `siftUp` 55 | Cell 55 already satisfies the heap order. No cell changes. |
| Data structures | `siftDown` 41 | Starting at the root changes six cells. |
| Data structures | `unlink` 1 and `linkFront` 1 | Each operation on slot 2 changes one predecessor and one successor. |
| Data structures | `addAt` 65 | Subtracting 9 at position 64 changes only the last Fenwick cell. |
| Data structures | `setValue` 10 | Setting position 55 to 31 changes one leaf. Recomputing all minima confirms the ancestors. |
| Graph algorithms | `heapPush` 305 | Inserting key 1/7 and item 22 changes three key and item pairs. The size rises from 34 to 35. |
| Graph algorithms | `heapSwap` 101 | Slots 1 and 8 exchange both keys and items. |
| Monkey interpreter | `advance` 1,185 | The position moves from 23 to 24. The tokens and errors stay unchanged. |

The selected `siftUp` needed no swaps. In a separate probe with cells
[2, 4, 6, 1], sifting from position 4 gave [1, 2, 6, 4]. An update at
position 1 in an eight-element Fenwick tree and a new minimum at
position 7 in an eight-element segment tree each changed four cells.
Both folding settings agreed with the interpreter. Compiling a push
onto an empty heap left it empty. Running the same code twice inserted
two entries.

### Paired census

We ran two pairs under the box lock on all 26 unchanged programs, with
Node 26.13.0, default precision, three children, the same pins and
substitutions, and no timing passes. The first pair at `0c0255e83`
started at loads 25.0/22.1/17.8 and 10.7/17.3/16.5 on 18 cores.
It went from 273 to 283 closed compilations. The snapshot helper had
no support for the parser's list of tokens, so that run proved only
nine new results. The second pair at `292ea868f` saved the parser's
immutable lists and ran under one lock starting at 4.8/10.0/13.8.
The intervening list changes already compiled `cooFromDense` with
a matching result. The table isolates the procedure change.

| 733 selected calls | Updated baseline | Direct procedures |
| --- | ---: | ---: |
| Closed compilations | 274 | 284 |
| Closed declines | 459 | 449 |
| Ordinary matches | 230 | 230 |
| Separate call-entry matches | 22 | 32 |
| Other uncompared / flagged | 16 / 6 | 16 / 6 |
| Typed compilations | 114 | 114 |

All 789 selections including check helpers agreed on invocation,
argument hash, signature and both callee sets. There were 690 historical
pins. Only `channel` varied in call count (1,911 and 1,920 in the first
pair, 1,847 and 1,928 in the second). Results, logs and all 26
whole-program declines agreed. Automatic execution passed 1,595 checks
and the interpreter passed 1,594 (CE-3226). No success was lost. The
four generator flags (CE-3234, also CE-3500 for the two `lcg` calls),
`floorKey` and `subPoint` did not change. No typed gain follows from
compiling a call with an existing object.

### Joint opportunities

| Declining calls only | Updated baseline | Direct procedures |
| --- | ---: | ---: |
| Selected edges / callers / callees | 231 / 163 / 143 | 219 / 158 / 137 |
| All edges / callers / callees | 276 / 170 / 169 | 261 / 165 / 162 |
| No declining callee, selected / all | 296 / 289 | 291 / 284 |
| Distinct suffixes / shared by programs | 222 / 34 | 196 / 35 |

Of the 30 original procedure declines, ten now compile and 17 reach
another limit. Three still ask for `Nothing` without a direct object
argument. Among the 17, the three deque procedures reach the lazy
comprehension in `grow`, which also replaces the ring array.
`unite` and `add` need object fields containing arrays of ranged
integers. `train` reads and replaces lists of real numbers.
`skipSpace` and `expect` both reach membership in a list of strings.

Across the corpus, nine declines in five programs now report an
effectful comprehension. Nine in two programs report a store outside
a numeric object field. These are different stores, including a trie
list, a cache dictionary and Monkey's stack state.

## Assigned comprehensions after a6e46eff2

Nine closed calls across five programs reached the same diagnostic.
Two different evaluation rules account for five of them.

- In the deque, the list reads mutable cells in logical order. Its
  declaration and its only use in the next statement see the same
  cells. The next statement replaces the field with a fresh array.
  Aliases of the old ring retain its previous contents. A write in
  the index helper, a delayed copy or a later read of the list declines.
- In quantitative finance, the interpreter lists the assigned pairs
  of draws at declaration (CE-3190). Each iteration must draw twice
  even if the last sample is discarded. An inline comprehension can
  still be lazy. The compiler checks both the source expression and
  the two draws in the emitted loop.

### Evidence for the five calls

We saved the deque at entry and after the original call, replayed
the interpreter and ran each compilation on a separate copy. With
folding on and off, compilation left the input untouched, no free
symbols remained, and the result represented `Nothing`. All cells,
the front and the count matched the original, the replay and an
independent rotation and insertion calculation.

| Call and ordinal | Change |
| --- | --- |
| `grow` 1 | Append four zeros to [1, 2, 3, 4]. Keep front 1 and count 4. |
| `pushBack` 62 | Overwrite stale cell 1 with 57. The count rises from 0 to 1. |
| `pushFront` 1 | Store 6 in cell 8. The front wraps from 1 to 8 and the count rises from 5 to 6. |

Another 88 runs covered all four front positions, full growth and both
pushes at occupancies zero through four, with both folding settings.
Each checked the old array reference as well as the new state.

For `normals` and `mcCall`, we compiled the exact application definitions
as closed calls and as the benchmark's typed functions, including
the `unknown` parameters of `mcCall`. We disabled fallback and tested
both folding settings. All 36 executions had no free symbols. We
started the interpreter and JavaScript in separate frames with seed
2024 and compared every component, the draw count and the following
draw. The largest absolute difference was below 9 × 10⁻¹⁵.

- `normals` at 1, 2, 5, 6 and 2,000 samples used 2, 2, 6, 6 and 2,000
  draws. Its ordinary unseeded census row is stateful.
- `mcCall` at 2, 5, 6 and 2,000 samples left the outer frame unchanged.
  At the selected arguments the interpreter gave a price of
  5.814694298236843 and a standard error of 0.2340539470126332.
  JavaScript gave 5.814694298236844 and 0.23405394701263563.
  The seeded draw order warning remains.

### Remaining effects

Allowing fresh rows of ranged integers in a disposable probe moved
`lcs` to incompatible branch types at list concatenation. In
`matrixChain`, the recursive local function `paren` captures the split
table and still declines. We discarded the probe. `sosfilt` needs
a separate mutable delay object per section. In `readString`, each
Unicode escape advances a cursor four times and can encounter missing
input. Neither case has the evaluation rule of the deque or the
random pairs.

### Paired census and joint opportunities

We ran the 26 applications under the box lock with Node 26.13.0,
default precision, three children, the existing pins and substitutions
and no timing passes. The baseline at `3964207bd` and the candidate
on `287d54cc8` differed otherwise only in planning documents. Starting
loads were 2.4/10.2/17.5 and 3.1/5.7/10.9 on 18 cores. These runs
gave 285 and 290 closed compilations. After `eb9fedd8b` changed only
the optimization application we reran that program on both sides
under the lock at 3.8/5.1/8.2. Its `outer` compiled in both forms on
both sides. After review we preserved compatible annotations on the
two kinds of local (CE-2726) and repeated all 26 candidate runs on
`eb9fedd8b` starting at 5.0/9.1/12.3. The updated counts below
exclude the gain for `outer` from the delta.

| 733 selected calls | Baseline | Assigned comprehensions |
| --- | ---: | ---: |
| Closed compilations | 286 | 291 |
| Closed declines | 447 | 442 |
| Ordinary matches | 231 | 232 |
| Separate call-entry matches | 32 | 35 |
| Separately seeded stateful calls | 0 | 1 |
| Other uncompared / flagged | 16 / 7 | 16 / 7 |
| Typed compilations | 116 | 118 |

Across all 789 rows the selected ordinals, argument hashes, signatures
and direct and nested call sets matched. Both sides retained 690
historical pins. Only the number of calls to chemistry's `channel`
varied (1,847 and 1,871). Logs matched. All 26 whole programs still
declined. Automatic execution passed 1,595 checks and the interpreter
passed 1,594 on both sides (CE-3226).

No flag changed between sides. Compared with the previous investigation,
the baseline also flagged `observedOrder` at invocation 21, Dormand-Prince
5(4) with 16 steps. The interpreter gave 4.790000626817823 and JavaScript
gave 4.790050552986543, the documented precision case in CE-3252.
The four generator flags, `subPoint` and `floorKey` remain.

Direct edges between declines fell from 217 to 215 (155 callers,
133 callees, 287 leaves). Including nested calls, 259 edges fell to
256 (161 callers, 157 callees, 281 leaves). Of 206 distinct diagnostic
suffixes, 37 occur in several programs. Pattern fields without a
settled type affect 13 calls in six programs, including ten leaves.
Dynamic dictionary reads affect 12 in four, including eight leaves.
These counts overlap through callees and give no guaranteed gains.

`simpleGraph` and `Graph` remain closed compilations outside ordinary
comparison. No first decline reports an unsupported boxed value or
a list of declared records. Seven reports in six programs still cite
a function value, including the two scalers, `multiplicative`,
`counted`, `orthogonal` and `kde` as leaves.

## Computed dictionary keys and numeric patterns after 781fd2d41

Commit `a5d4629e7` contains the pattern change for `splineMoments`.
The combined results below also include a separately tested dictionary
candidate. Both `molarMass` and `fromRoman` depend on that candidate.

We compared the same 26 programs at `c92834b4c` with and without both
compiler changes. The intervening work on functions in record fields
already compiled the stateful `gillespie` call. Both runs used the box
lock, Node 26.13.0, default precision, three children, the previous
pins and substitutions and no timing passes. Starting loads on 18
cores were 4.0/5.3/11.0 and 7.8/14.5/14.2.

| 733 selected calls | Baseline | Both changes |
| --- | ---: | ---: |
| Closed compilations | 292 | 295 |
| Closed declines | 441 | 438 |
| Ordinary matches | 232 | 235 |
| Separate call-entry matches | 35 | 35 |
| Stateful / other uncompared / flagged | 2 / 16 / 7 | 2 / 16 / 7 |
| Typed compilations | 118 | 119 |

All 789 rows retained their ordinals, hashes, signatures and direct
and nested calls. Both runs matched 690 historical pins. Only the call
count of chemistry's `channel` changed (1,895 to 1,910). The logs and
the seven existing flags matched. Automatic execution passed 1,595
checks and the interpreter passed 1,594 (CE-3226). All 26 whole
programs still declined. The later work on CE-3500 in a separate
session was outside both runs.

### Evidence for each gain

We disabled fallback, required no free symbols and ran each selected
call with constant folding off and on. All results matched the
interpreter under the census comparator.

| Program and call | Result |
| --- | --- |
| Chemistry, `molarMass` 1 | The calcium hydroxide sample gave 74.09200000000001. Both the mass table and atom counts use computed keys. |
| Interpolation and quadrature, `splineMoments` 1 | The natural spline gave [0, −30/7, 36/7, −30/7, 0] to machine precision. The clamped case with endpoint slopes 1 and −1 separately gave [2.5, −5, 5.5, −5, 2.5]. |
| Text and data, `fromRoman` 109 | `MMMCMXCVII` gave 3,997 in the closed call and in the benchmark's typed function with a string parameter. |

Only `fromRoman` adds a typed compilation. We also compared the typed
function with the interpreter and a separate Roman numeral encoder
on 119 cases, including the application's step of 37 and subtractive
pairs. Eight sequences agreed for the typed `reverseComplement`
definition and a separate base substitution and reversal. That
shorthand definition has no census row and adds no gain.

### What the two rules settle

A nonempty dictionary literal can have a common scalar representation
even when the key is unknown. A lookup uses only own keys and gives
the corresponding absence marker on a miss. Mixed values, nested
tables, lists and terms still decline. Of 12 original dictionary
declines, two compile and two reach a loop that writes a list local
(`findOrfs` and `configuration`). Eight remain in three programs, four
of them leaves. The two hidden Markov model functions now pass the
start probabilities but need a second lookup in an emission table.

For a scalar field declared `number`, the constructor already requires a
real operand. We allow the projection in a pattern only after checking
that the entire program has no entry parameters or host calls. An
arbitrary input could hold a complex value. A probe specializing the
function on the constructor tag was unnecessary for the spline.
Four of 13 pattern-field declines remain in three programs. Of the
other nine, one compiles, `describe` and `dumps` reach string conversion,
`stamps`, `simp1` and `simplifyTree` reach alternative patterns, and
`deriv` reaches an explicit error. The other two reach a closure
and a symbolic result.

### Joint opportunities

Direct edges between declines fell from 214 to 211 (153 callers,
130 callees, 285 leaves). Including nested calls, 255 edges fell to
252 (159 callers, 154 callees, 279 leaves). The candidate has 206
diagnostic suffixes, 40 shared across programs. Incompatible branches
lead with 11 calls in seven programs. String conversion and loops
that write a list whose elements must be known at compile time each
account for nine in five. These groups can overlap through callees.

`simpleGraph` remains a closed compilation outside ordinary comparison.
No first decline reports an unsupported boxed value or a list of
declared records. Six function-value declines remain in five programs,
all leaves.

## Numeric point results and computed keys, December 19

At `4e6f22450` we compared all 26 programs before and after the
dictionary change above and two changes to numeric points. We used
the box lock, three children, Node 26.13.0, default precision, the
same pinned calls and substitutions, and no timing passes. The loads
on 18 cores at acquisition were 4.5/12.1/10.1 and 29.2/17.6/12.3.

| 733 selected calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 293 | 297 |
| Closed declines | 440 | 436 |
| Ordinary matches | 233 | 237 |
| Typed compilations | 118 | 120 |

All 789 rows kept their ordinals, hashes, signatures and call edges.
Both runs matched 690 historical pins. The call count for chemistry's
`channel` varied from 1,902 to 1,892. The same seven calls were flagged.
The two `lcg` calls now throw on both sides after CE-3500. The 35
call-entry checks agreed, with two stateful and 16 other uncompared
calls. Automatic execution passed 1,595 checks and the interpreter
passed 1,594 (CE-3226). All 26 whole programs still declined.

### Four gains in four programs

Every new closed call ran without fallback or free symbols, with
folding disabled and enabled. The same checks passed for the two new
typed functions with the benchmark signatures and the pinned inputs.

- `codeLengths` in compression and codecs, call 113, returned all
  13 symbol and depth pairs in order. The typed function also agreed
  with the interpreter and an independent walk on seven trees of
  1 to 23 leaves at starting depths 0, 1 and 5.
- `rayTriangle` in computational geometry, call 1, gave
  `(1, 0.25, 0.25)`. A separate miss gave a point of three NaNs.
  The typed input alias `V3` still declines.
- `molarMass` and `fromRoman` repeated the dictionary results above.
  Only `fromRoman` adds a typed dictionary result.

During review, a missing string lookup inside a list threw on
normalization when read at a variable index. The zero-based and
one-based accessors now share the rule that an absent element stays
absent. Tests cover a list literal and a map, including negative indices.

### What “arms of two types” covers

Two of the 11 calls now compile. A recursive match can choose between
lists of points with different counts because each point has the same
width. A function returning a point or an explicit `missing` can use
NaN coordinates when the caller cannot observe the width of the miss.

Five of the nine remaining diagnostics come from selecting an element
inside `ListJoin`. In chemistry, `balance`, `massDefect` and
`reactionSum` reach `allSpecies`. Joining two species with the same
atom keys succeeded in isolation. Changing just the atom key from
hydrogen to oxygen made the nested dictionaries disagree on layout.
In `ibwt` and `isolate`, the untyped empty accumulator starts as
integers and later receives strings or pairs.

The other four need different proofs. A list of NaNs in
`twoColouring` would still be present. A probe admitting the missing
string arm in `combine` reached a potentially out-of-range string read.
`circleFrom` returns a nested tuple and `kraus` chooses between lists
of matrices. Neither has the fixed-width point layout used here.

Direct edges between declines fell from 213 to 210 (153 callers,
129 callees, 283 leaves). Including nested calls, 254 fell to 251
(159 callers, 153 callees, 277 leaves). Of 206 diagnostic suffixes,
40 span programs. Stores outside numeric object fields account for
10 calls in three programs. String conversion and loops writing a list
whose elements must be known at compile time each account for nine in
five. `simpleGraph` remains closed and uncompared. Six function-value
declines remain in five programs, all leaves. No first diagnostic
reports an unsupported boxed value or a list of declared records.

### Repeat after the application update

Commit `31a21a9dc` changed 18 application files in another session.
We repeated both runs on that revision under one lock (starting load
32.8/20.4/14.7). The fourth `sortBy` call no longer exists. We reran
text and data on both sides with call 1 under the lock (6.5/11.3/12.1).
This and a changed `child` hash left 688 historical pins. All 789
rows matched within the new pair on ordinal, hash, signature and
edges. Only the `channel` count varied (1,885 to 1,846). The table,
four gains, typed proofs, flags, whole-program results and edge
counts above held. There are now 205 diagnostic suffixes, 40 shared
across programs. A potentially out-of-range index also accounts for
nine calls across six programs.

## Updating collections on live objects, December 19

The paired run at `688def762` used one box lock, three children,
Node 26.13.0, default precision and no timing passes. Both sides ran
the same 26 application files. We used the previous substitutions
and selected call 1 for `fourierCoefficients` and `murmur3` because
their historical ordinals were no longer reached. Both runs matched
682 historical pins. All 789 rows agreed across the pair on ordinal,
argument hash, signature and callees. Only the invocation count of
chemistry's `channel` varied (1,900 to 1,926).

| 733 calls after excluding check helpers | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 297 | 299 |
| Closed declines | 436 | 434 |
| Ordinary matches | 237 | 237 |
| Live object replays | 35 | 37 |
| Typed compilations | 120 | 120 |

Both automatic execution and the interpreter passed 1,595 checks on
each side. All 26 whole programs still declined. The same seven flags,
two stateful calls and 16 other uncompared calls remain.

### Evidence for the two gains

The ordinary comparison skips live objects. We saved their fields and
numeric array cells at call entry and replayed each call on fresh
copies. The interpreter reproduced the original final state. Both
folding modes matched its return and state without fallback or free
symbols. We compared numeric cells at target precision with the
benchmark tolerance. Comparing MathJSON literally also flagged
`heapPush`, `stepSection` and `pidStep` on both sides. After numeric
conversion only the last differed, by about 1e-16.

- The first `set` in data structures put key 1 in slot 2 of an empty
  two-entry cache. It returned `Nothing` (JavaScript `NaN`). A separate
  eight-entry cache replay checked all fields and recency against the
  interpreter and checked results and order against an independent
  map after each of 47 writes and 103 reads (46 hits and 57 misses).
- Monkey's `fail` appended “no prefix parse function for = found” to
  the existing error and returned a tagged `badNode` with that message.
  The five tokens and position 2 stayed unchanged.

Neither typed signature proves a live object at entry. The first
inputs are `LRUCache` and `Parser`. Both still decline. During review,
an empty key and a character selected by `s[1] ?? ""` exposed invalid
updates. An invalid dictionary copy now throws before the store.
The compiler requires a proven string for the key or appended message
because a character shares its JavaScript representation.

### Joint opportunities

The 210 direct edges connect 153 callers to 129 callees, leaving 281
declines without a declining callee. Across all invocations 251 edges
fell to 250 (159 callers, 152 callees, 275 leaves). Of 205 diagnostic
suffixes, 40 span programs. Four groups have nine calls each.

| First diagnostic | Programs | Calls without a declining callee across all invocations |
| --- | ---: | ---: |
| String conversion | 5 | 7 |
| Possibly out-of-range index | 6 | 4 |
| Incompatible branches | 7 | 6 |
| Loop writing a list with statically known elements | 5 | 8 |

Two conversion leaves, `fixed2` and `money`, both format
`floor(cents / 100)` and the remainder. The loop group includes
`parseFasta` and `findOrfs`, which append records to initially empty
lists. No first diagnostic names a list of declared records or an
unsupported boxed value. The six function-value declines in five
programs are all leaves. They include two scalers that return closures.

Of the ten object stores, eight remain in three programs. The trie
needs boolean and integer lists. Monkey needs symbols, objects, scopes
and frames. Supporting the failure string alone would still leave the
stack write in `push` and both callers that reach it. The counter in
`adaptiveSimpson` is numeric, but its captured receiver lacks the
object layout inside the closure.

`simpleGraph` remains outside the ordinary comparison. In both folding
modes its closed result agreed with the interpreter's tagged record
and the source pairs for the karate and Petersen graphs, including
all 78 and 15 edges respectively, their order and unit weights.
The typed `pairs: list` still leaves the element shape unknown.

## Formatting a scaled amount, December 19

We compared all 26 unchanged applications at `f684dbe6c` under one
box lock with three children, Node 26.13.0, default precision, the
same substitutions as above and no timing passes. Load at acquisition
was 4.0/5.2/5.9 on 18 cores. Of 789 rows, 682 still matched historical
pins. All ordinals, argument hashes, signatures and caller edges agreed
within the pair. Only the count of `channel` varied (1,856 to 1,900).
Both automatic and interpreted execution passed 1,595 checks on each
side. All 26 whole programs declined.

| 733 selected calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 299 | 300 |
| Closed declines | 434 | 433 |
| Ordinary matches | 237 | 238 |
| Typed compilations | 120 | 120 |

The sole gain was `fixed2(38.25)`, call 1 in text and data. Both
folding settings gave `"38.25"` without fallback or free symbols.
Of 247 amounts tested separately, 213 compiled and matched both the
interpreter and an independent formatter using integer cents. The
other 34 declined in both modes. We used every cent from −120 to 120
and six larger amounts. Neither the benchmark signature nor a real
input declaration proves that multiplication gives an exact count.

### Why the two formatters differ

The first probe accepted the integer lane alone. It printed `"1.00"`
at 1.005 where the interpreter printed `"1.01"`. The double product
falls just below 100.5. The compiler now checks that the scaled
magnitude is already the same integer below 2^52 on both sides.
It follows the rounded local to the quotient and remainder, checking
each call sharing the helper. Even 0.29 declines because the machine
product is just below 29.

The pinned `money(999.995, "$")` uses a separate half-even helper
and multiplies its result by 100. It lacks the proof above. Temporarily
admitting the whole part exposed `Partition` of a computed list of
characters. The last group may be short and the input count is not
known at compile time. The existing variable-width path requires a
bounded source of numbers or booleans. Neither relaxation shipped.

### Joint opportunities

Direct edges between declines fell from 210 to 208 (151 callers,
128 callees, 282 leaves). Across all invocations 250 fell to 248
(157 callers, 151 callees, 276 leaves). Both `report` and `filterValue`
call `fixed2`. The former still needs tabular input support and the
latter reaches `Join` on strings. Eight string conversions remain in
five programs, six without a declining callee. A probe admitting integer
pattern fields reached a recursive map in Monkey's `inspect` and a
pipeline in the Markdown renderer.

Of 205 diagnostic suffixes, 40 span programs. Loops that write a list
with statically known elements still account for nine calls in five
programs, eight of them leaves. Six function-value declines remain in
five programs. No first diagnostic names unsupported boxed values or
lists of declared records. `simpleGraph` remains closed and outside
ordinary comparison. The benchmark still skips 37 live objects and
16 other uncompared results.

### Comparing calls that draw random numbers

The unseeded baseline reported `[37,63]` against `[35,65]` for
`gillespie`. Its two interpreter draws happened to agree, so the
benchmark missed the stateful call. On both revisions the decay
example gave `[39,61]`, `[36,64]` and `[40,60]` at seeds 7, 2024 and
11 respectively in the interpreter and both folding modes.

The benchmark now gives each comparison of a function known to draw
random numbers its own frame seeded with 2024. It uses the engine's
`drawsRandom` flag, which covers inferred effects too. Timing samples
still use live draws. We first reran chemistry and quantitative finance
under the lock (load 19.0/21.6/14.4), then repeated the full pair with
the final detector. The only invocation count that varied in the final
pair was `channel` (1,941 to 1,791). All other counts above held.

`gillespie` and `normals` now matched in both runs. The inferred draw
in `mcCall` already had an explicit inner seed and still matched.
A control substituting a wrong compiled result was detected. Including
the two previously stateful calls gives 239 and 240 matches respectively,
with the same seven existing flags. The table above excludes those
two calls from ordinary matches.

## Carrying a list of strings through a loop, December 19

On `add46a88a` we ran all 26 unchanged applications before and after the
change under the box lock. We repeated the pair on `767090869` under
one lock after a concurrent compiler change. The totals and gains
agreed. Each side used Node 26.13.0, default precision,
three children, the same pins and substitutions, and no timing passes.
All 789 rows matched within the pair by ordinal, argument hash, signature
and caller edges. Of these, 682 matched the historical pins. Only the
invocation count of `channel` varied (1,878 to 1,794 and 1,885 to 1,884). Each side passed
1,595 checks with automatic compilation and again with the interpreter.
All 26 whole programs declined.

| 733 selected calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 300 | 301 |
| Closed declines | 433 | 432 |
| Ordinary matches | 240 | 241 |
| Typed compilations | 120 | 121 |

The only closed and typed gain was call 2 of `wrap` in text and data.
The interpreter and JavaScript produced the same five lines at width
28. Both folding modes compiled the benchmark function literal with
fallback disabled and no free symbols. We reused each compiled function
on 12 texts at ten widths from −1 to 200. All 240 results matched both
the interpreter and a separate greedy wrapper using Unicode whitespace
and `Intl.Segmenter` for grapheme counts. Cases included empty input,
long words, decomposed accents, emoji and nonbreaking spaces.

The compiler can infer a string list from an append in a counted loop.
It carries both the list and its length, including when no lines were
emitted. A final conditional can append the last line or return the list
as it stands. Every write must preserve the string type. Character
order differs from string order, and a branch still cannot forward a
raw host list without conditioning its text.

### Why the other loop examples still decline

- In a discarded prototype, a fixed numeric dictionary layout carried
  the rows of `amortize(10000, 6 / 100, 12)`. All 12 installments agreed
  with the interpreter and an integer-cent recurrence using a monthly
  rate of 1/200 and a payment of 86,066 cents. The typed call at
  `(205, 0.06, 12)` exposed a full cent of error. Dividing the first
  interest by 0.01 gave 102.49999999999999 in JavaScript. Half-up rounding
  gave 1.02 against 1.03, leaving 188.38 against 188.39. A fixed row
  layout gives no precision guarantee. Both closed calls and the typed
  literal still decline with folding on and off.
- `parseFasta` now reaches `stringJoin(body)` in the captured helper.
  Its list lacks the required static text type. The result also needs
  a list of records. This changed diagnostic earns no gain.
- `needlemanWunsch` prepends indexed characters and string gaps. A probe
  allowing mixed writes and the final join reached the guard for an
  out-of-range character read. `parseCsv` also needs nested string lists.
  `findOrfs` needs a mixed strand and sequence pair. `configuration`,
  `cyclotomic` and `distinctDegree` use heterogeneous pairs.

### Joint opportunities

The direct graph kept 208 edges, 151 callers and 128 callees. Leaves
fell from 282 to 281. Across all invocations the graph kept 248 edges,
157 callers and 151 callees, with 276 leaves falling to 275. There
were still 205 diagnostic suffixes, 40 shared across applications.
The loop diagnostic fell from nine calls to seven in five programs,
six without a declining callee.

Eight multi-clause comprehensions in four programs share a diagnostic,
seven without a declining callee. The existing product uses fixed
strides. `diags` and `queensCNF` have independent sources but need tuple
bindings. `toCOO`, `pigeons` and `reducedForms` have ranges that depend on
an earlier index. `tileDistance` uses a dependent singleton and
`isProperColouring` reads the current adjacency row. `kron` needs both
tuple bindings and `toCOO`.

No first diagnostic reports an unsupported boxed value or a list of
declared records. Six function-value declines in five programs are
leaves. Both scalers, `kde`, `multiplicative` and `counted` return
closures. `orthogonal` calls the function stored in a family record.
The 53 uncompared results include 37 live objects. We checked
`simpleGraph` separately against the interpreter's tagged dictionary
and all 78 karate and 15 Petersen edges in source order with unit
weights in both folding modes. Its bare `list` input still declines.
The same three value differences and four throws remained.

## Dependent final generators and integer pairs, December 19

We kept the programs unchanged. The first pair used `4c4b41de9` after
the application updates. Of 733 selected calls, closed compilations
rose from 301 to 306, declines fell from 432 to 427 and typed
compilations rose from 121 to 124. The two box lock acquisitions
started at loads of 3.1/2.7/2.5 and 6.1/6.5/5.2 on 18 cores.

After selection writes and parallel contributions landed, we repeated
both sides at `309c4e5b8` in one detached checkout under one box lock
(load 7.8/6.9/5.6). Both pairs gave the same totals. We used Node
26.13.0, default precision and three children, without warmup or
timing comparisons. A temporary copy of `benchmarks/epsil-applications.mts`
ran `--child "$program" no-timing "$output"` with the call selection
above, hashes, direct and all-invocation edges, automatic execution
and whole-program compilation. Of 789 rows, 682 matched historical
pins. Signatures, selected ordinals, argument hashes and observed
edges agreed within each pair. Only the call count of `channel` in
chemistry varied (1905 to 1888 and 1866 to 1843).

In each run the interpreter and automatic mode each passed all 1,595
checks. All 26 whole programs still declined. Ordinary matches rose
from 241 to 246. The same three differences, four throws and 53
uncompared results (37 live objects) remained. No compilation was lost.

| Declining calls | Edges | Callers | Callees | Leaves |
| --- | ---: | ---: | ---: | ---: |
| Selected invocation, before | 208 | 151 | 128 | 281 |
| Selected invocation, after | 207 | 150 | 127 | 277 |
| All invocations, before | 248 | 157 | 151 | 275 |
| All invocations, after | 247 | 156 | 150 | 271 |

The 205 diagnostic suffixes (40 shared across programs) became 207
(39 shared). Arms of different types account for nine declines in
seven programs, six leaves across all invocations. Possible out-of-range
indices account for nine in six programs, four leaves. Unsupported
`Match` patterns account for eight in seven programs, six leaves.

### Evidence for the five gains

All five closed calls agreed. We also ran independent checks with
fallback disabled, no free symbols and constant folding both on and
off. The ordinal is the invocation within the application.

- In graph algorithms, `isProperColouring` (1) reads each adjacency
  row at the vertex numbered by the outer range. We checked a greedy
  colouring and an all-zero colouring on the 34-vertex karate graph.
- In sparse matrices, `toCOO` (158) ranges between successive row
  pointers. We checked all 64, 33 and 12 triples of the grid Laplacians
  of sides 4, 3 and 2 in order.
- In number theory, `reducedForms(-3)` (1) now compiles with an
  integer parameter too. We enumerated primitive reduced forms by the
  inequalities and gcd for −3 through −64, −71, −84, −104, −163 and −427.
- In search and puzzles, `pigeons(3)` and `queensCNF(3)` (both 2)
  also compile with an integer parameter. We compared every clause
  against independent loops over holes or conflicting squares at
  sizes 3, 1, 2, 4, 5, 6, 7, 0, −1 and 3 again.

These are 174 executions of reused typed functions across the two
folding modes. Each agreed with the interpreter and the independent
result. **One gain depends on prior evaluation.** As in the census,
we interpreted `queensCNF(3)` before compiling. In a fresh engine the local
`q` in `queensCNF` still has a real result and both compilations
decline until integer coordinates are established. The two other
typed gains compile cold. Another 120 range comparisons covered
both directions, omitted and explicit steps, empty ranges and guards.

### What still declines

Of the eight original calls across four programs, three still decline.
`tileDistance` binds a dependent singleton `[numberFrom(state[i])]`.
`diags` zips real values with offsets and `kron` binds triples. Probes
that allowed those layouts still stopped at `toCSR(c: COO)`. Only
`kron` and `tileDistance` still mention several clauses in their first
diagnostic. The declining edge from `kron` to `toCOO` is gone.

There is still no first diagnostic for unsupported boxed values or
lists of declared records. The six function-value leaves in five
programs are unchanged. Five return closures and `orthogonal` calls a
stored callback. The census still skips comparing the live graph from
`simpleGraph`. We verified its tagged interpreter dictionary and the
compiled graph with both folding settings, including all 78 karate
and 15 Petersen edges with unit weights in source order. The bare
`pairs: list` parameter still lacks an element layout.

## Points in branches and empty accumulators, December 19

At `5f18c929c` (0.229.1), nine selected calls in seven programs still
declined with “arms of two types”. Two now compile and agree. Seven
remain in five programs, four of them leaves across all invocations.

We used the preceding section's instrumented runner in one detached
checkout, under separate box locks before and after the change. Node
26.13.0, default precision, three children, no timing comparisons.
The 26 unchanged programs gave 789 rows, 733 after excluding checks.
Both sides matched 682 historical pins. Selected ordinals, argument
hashes, signatures and observed edges agreed. The only call count that
changed was chemistry's `channel` (1,826 to 1,907).

| Selected calls | Before | After |
| --- | ---: | ---: |
| Closed compilations | 306 | 308 |
| Declines | 427 | 425 |
| Ordinary matches | 246 | 248 |
| Typed compilations | 124 | 124 |

Neither gain extends to the declared parameter. There were no losses
or new differences. The same three differences, four throws and 53
uncompared results (37 live objects) remain. Each side passed 1,595
checks in each of interpreter and automatic mode. Whole-program
compilation still declined on all 26 programs.

### What the compiler can prove

- Geometry's `circleFrom` (18) chooses a pair of a point and a squared
  radius. The fields can widen from integers to reals independently.
  A tuple proof on both arms and matching coordinate widths suffice.
  The empty input still supplies no point width, which also blocks
  `welzl`. The declared input `list<P>` still declines.
- Polynomial algebra's `isolate` (2) appends a pair of endpoints to an
  initially empty list. A literal tuple supplies a candidate width.
  Every lowered write must fit, including after integer coordinates
  widen to reals. For coefficients `[2,-4,0,0,0,1]` the intervals are
  `[(-5,0),(0,0.625),(0.625,1.25)]`. The `poly` parameter still declines.

With fallback off and no free symbols, both folding modes agreed with
the interpreter for 30 sets of one to three points and five polynomials.
For these 70 runs we also checked distances to the center, the one-
and two-point centers, and ordered, disjoint intervals containing the
known real roots. A complex coordinate, a changed width or a list
in place of a tuple still declines.

### Remaining opportunities

The selected-call graph still has 207 edges, 150 callers and 127
callees, now with 275 leaves. Across all invocations the edge from
`welzl` to `circleFrom` drops out, leaving 246 edges, 155 callers,
149 callees and 270 leaves. There are still 207 diagnostic suffixes,
39 shared across programs. Potentially out-of-range reads account for
nine calls in six programs, four leaves. Unsupported match patterns
account for eight in seven programs, six leaves.

Three chemistry callers still join species with different atom keys.
In a probe using `parseReaction` and `allSpecies`, `H -> H` compiled.
Changing just the second species to oxygen produced incompatible
dictionary fields. In `ibwt`, the indexed character has type
`character | string`. Treating it as a string would lose the ordering
distinction and the index still needs a bounds proof. `combine` and
`twoColouring` need an absent string and an absent list respectively.
`kraus` chooses between four complex and two real 2-by-2 matrices.

No first diagnostic names unsupported boxed values or a list of
declared records. The same six function-value leaves span five
programs. We rechecked `simpleGraph` separately in both folding modes
against the tagged interpreter value and all 78 karate and 15 Petersen
edges. Its untyped list elements still block the typed entry.

## Bounded matrix rows, December 19

On `5491d1338`, the preceding runner gave 425 → 423 closed declines
and 248 → 250 ordinary matches. Typed successes stayed at 124. The
two runs used separate box locks, Node 26.13.0, default precision,
three children and no timing comparisons. Both selected 789 calls
(733 excluding checks), with 682 historical pins. The only call count
that changed was chemistry's `channel` (1,911 → 1,866).

The merge at `2c26e7bde` included changes to the XOR network and
object fields. Only `forward` and `train` changed argument hashes
across revisions. Both now compile with live object inputs and are
uncompared. To separate those changes, we repeated the pair on the
merge under one lock, keeping all 26 applications fixed within the
pair. Again there were 789 rows, 733 excluding checks, now with 680
historical pins. Only the `channel` count varied (1,900 → 1,930).

| On the merge | Before | After |
| --- | ---: | ---: |
| Closed declines | 423 | 421 |
| Ordinary matches | 248 | 250 |
| Uncompared (39 live) | 55 | 55 |
| Typed successes | 124 | 124 |
| Selected edges / callers / callees / leaves | 206 / 149 / 126 / 274 | 204 / 147 / 125 / 274 |
| All edges / callers / callees / leaves | 245 / 154 / 148 / 269 | 243 / 152 / 147 / 269 |
| Diagnostic suffixes / shared | 206 / 39 | 207 / 39 |

In each pair, selected ordinals, argument hashes, signatures and
observed calls between functions agreed. The two edges leaving the
declining graph were `sol` → `solution` and `gnbPredict` →
`jointLogLikelihood`. All four runs passed 1,595 checks each in the
interpreter and automatic mode. All 26 whole programs still declined.
The same three differences (`floorKey`, `subPoint`, `observedOrder`)
and four throws (two `lcg` calls, `mtInit`, `mtFirst`) remained.

### Proof and remaining declines

- Machine learning's `jointLogLikelihood` (call 1) reads one row of
  means and variances per class. The compiler tracks the actual index
  of a unit range from 1 to a positive constant. Each matrix must have
  enough rows. A zero endpoint can give a descending range.
- ODE solvers' `sol` (call 1) interpolates between rows k and k+1.
  The carried index starts at 1 and can only stay put or advance by
  one under a strict upper bound. The first condition of the short-
  circuit conjunction establishes that bound. Reading the successor
  needs one extra row in each table.

With fallback off, no free symbols and folding both off and on, 40
Gaussian likelihood runs (one to eight features) matched the interpreter
and a scalar log-density calculation. Another 70 interpolation runs on
grids of 2, 3, 4, 8 and 20 knots matched the interpreter and the known
curve (t, t², t³). The declared `gnbModel` and `solution` inputs still
decline. Neither gain supplies evidence for the typed path.

Potentially out-of-range reads fell from nine in six programs (four
leaves) to four in four (two leaves). Three calls changed blockers.
`gnbPredict` needs exact equality in `IndexOf(j, Max(j))`, where rounded
scores may tie. `solveTruss` partitions a list with an effect and
`sdirkStep` reaches `ReplaceAll`. Of the four remaining, `crossValidate`
gets past the original row read but indexes another table via filtered
indices. `entropy` computes an index from bits, `gaussJordanInverse`
gets its bound from a helper and `levenbergMarquardt` uses the length
of a changing parameter vector.

No first diagnostic names unsupported boxed values or lists of declared
records. Six function-value leaves remain in five programs. In both
folding modes `simpleGraph` again matched the tagged interpreter result
and all 78 karate and 15 Petersen unit edges in order. Its `pairs: list`
input still lacks a declared element type. Unsupported match patterns
span seven programs (eight calls, six leaves).

## Constructor patterns in tuples and final names, December 19

At `328c1c447` we repeated the [December 17 procedure](application-census-2026-12-17.md#reproduction-and-exceptions)
with the preceding selection rules. The scratch command was
`node --import tsx benchmarks/auditR.mts --child PROGRAM no-timing FILE.json`
in two isolated checkouts under separate box locks (Node 26.13.0,
default precision, three children, no warmup or timing loop). Starting
loads were 31.8/25.0/17.2 and 10.1/18.8/15.8 on 18 cores. We compared
results only. Both runs selected 789 calls including 56 check helpers.
All ordinals, argument hashes, signatures and both sets of callees
matched, with 680 historical pins. Only chemistry's `channel` changed
call count (1,881 → 1,860).

| Across 733 application calls | Before | After |
| --- | ---: | ---: |
| Closed declines | 421 | 417 |
| Ordinary matches | 250 | 253 |
| Outside the comparator (39 live) | 55 | 56 |
| Typed successes | 124 | 126 |
| Selected edges / callers / callees / leaves | 204 / 147 / 125 / 274 | 200 / 144 / 122 / 273 |
| All edges / callers / callees / leaves | 243 / 152 / 147 / 269 | 238 / 149 / 144 / 268 |
| Diagnostic suffixes / shared | 206 / 39 | 207 / 39 |

No successes were lost. The three differences and four throws listed
above were unchanged. The interpreter and automatic execution each
passed 1,595 checks on each side. All 26 whole sources still declined
through the CLI. No application source changed in the comparison.

### Four gains in four programs

All additional checks used fallback off, no free symbols and folding
both off and on. The two typed gains used the same typed function
literals as the census, called with positional arguments.

- Computational geometry's `qmul` (call 2) unpacks two nominal tuples.
  The declaration fixes each field's position and gives the captured
  coordinates type `real`. The ordinary comparator does not decode
  `Quat`. We checked its constructor and all four fields separately.
  Closed and typed results matched the interpreter and the scalar
  and vector parts of the quaternion product on 49 ordered pairs,
  including the selected pair, the unit basis and fractional inputs.
- In hashes and ciphers, `sha1Round` (21) uses a final name to bind
  the computed numeric subject after two literal cases. Closed and
  typed results matched both interpreter tuple elements for all 80
  positions using the selected call's other three arguments.
- Number theory's `ecAdd` (6) handles the two zero cases first. Each
  failure eliminates a constructor in just one position. Closed calls
  agreed for all 16 ordered pairs of the identity and three points on
  the application's small curve. The typed `curve` input still declines.
- Monkey's `binaryOp` (356) matched both constructor and payload for
  integer addition, string concatenation and both orders of mixed
  integer and boolean operands. Its typed body still reaches equality
  of two arbitrary `obj` values.

### Joint opportunities

Across all calls the declining graph lost the edges from `ecMul`
and `pointOrder` to `ecAdd`, from `evalNode` and `step` to `binaryOp`,
and from `sha1Block` to `sha1Round`. The eight unsupported patterns
in seven programs (six leaves) fell to two in two (one leaf).
`termsOf` and `inverseLaplace` split a symbolic sum with `u + ...w`.
A numeric result alone cannot recover that expression's terms.

Two other calls reached later declines. In `remove`, `minKey` covers
only nodes and needs a proof that its argument cannot be a leaf.
In `indexOp` the read of `xs[k + 1]` does not prove a present `obj`
for the declared result. Neither counts as a gain.

No first diagnostic names an unsupported boxed value or list of
declared records. The same six function-value leaves span five
programs. We checked `simpleGraph` against the tagged interpreter
dictionary and all 78 karate and 15 Petersen unit edges in order.
The typed `pairs: list` still lacks an element type. String conversion
accounts for eight declines in five programs, six leaves.

## Printing recursive values and routes, December 19

At `e7da36fff` the baseline had 415 closed declines, two fewer than the
preceding run, and two more uncompared calls with live object operands.
We measured only the change within this pair. We used the same ledger
and selection rules in separate checkouts and box locks with
`node --import tsx benchmarks/auditR.mts --child PROGRAM no-timing FILE.json`
(Node 26.13.0, default precision, three children, no timing loop or
warmup, starting loads 4.4/2.8/2.6 and 2.8/3.7/4.1 on 18 cores).

Both sides selected 789 calls across the 26 unchanged applications.
All ordinals, argument hashes, signatures and both sets of callees
matched, with 680 historical pins. Only chemistry's `channel` varied in
call count (1,922 → 1,928). The interpreter and automatic execution
each passed all 1,595 checks on both sides. The CLI declined all 26
whole sources. The three differences and four throws were unchanged.
No success was lost.

| Excluding 56 check helpers | Before | After |
| --- | ---: | ---: |
| Closed declines | 415 | 411 |
| Ordinary matches | 253 | 257 |
| Uncompared (41 live) | 58 | 58 |
| Typed successes | 126 | 129 |
| Selected edges / callers / callees / leaves | 199 / 143 / 121 / 272 | 197 / 143 / 120 / 268 |
| All edges / callers / callees / leaves | 235 / 148 / 142 / 267 | 233 / 148 / 141 / 263 |
| Diagnostic suffixes / shared | 207 / 39 | 207 / 38 |

### Four matching calls and three typed proofs

A mapped collection can have a provisional element type even though
its lowered callback returns one string. Checking the lowered list
lets a recursive printer join the text of its children. For the
following three functions we executed both the closed and the census
typed forms with folding off and on, fallback disabled and no free
symbols. Each result agreed with the interpreter and expected text.

- Search and puzzles' `show` (call 5) printed 13 terms, including
  `f(X, g(a, Y))` and functions with zero to ten arguments.
- Monkey's `show` (119) printed 17 nodes. An absent else branch is
  represented by `block([])`. The tag must match before the list
  length is read. An empty program in that position still prints
  the else keyword. Function parameters exercise a list of strings.
- Monkey's `inspect` (44) printed eight objects, including the selected
  array `[2, 4, 6, 8]`. It needs the node printer for function bodies.

Graph algorithms' `describe` (1) printed `17: 1 → 13 → 24 → 40`.
The path is a declared integer list. The distance is a `number`, so we
require a closed program and an integer literal at that position at
every constructor site. With both folding settings, 21 closed routes
agreed, including empty paths and negative distances. A second route
with distance 1/3 still forces a decline. The typed input cannot give
that guarantee and stays out of the gains.

### Joint opportunities

The declining graph lost the edges from `interpret` and `vmRun` to
`inspect`. The first diagnostic for `String` fell from eight calls in
five programs to three in three. The remaining operands are a list
length in `callBuiltin`, a real split threshold in machine learning's
`describe` and the half-even amount in `money`. Forcing conversion in
a scratch probe exposed a possibly absent argument, a string `Join`
and a computed character partition respectively. None of these
assumptions shipped. `StringJoin` fell from three leaves to one,
`parseFasta`.

Three calls reached other blockers. `interpret` needs a local
`list<token>`, `dumps` a pattern field holding a list of key-value
tuples, and `render` a pipeline stage in `inline`. No first diagnostic
uses the old unsupported boxed value or list of declared records
message. Ten declines in three programs (five leaves) name a local
of list type, including lists of declared values. Seven calls in
five programs (six leaves) write a list with statically known elements
in a loop. The six function-value leaves still span five programs.
We rechecked `simpleGraph` in both folding modes against the tagged
interpreter dictionary and all 78 karate and 15 Petersen unit edges
in order. The typed entry still has no element type for `pairs`.

## Carrying records through a loop, December 20

Two of the seven blocked functions can use the existing JavaScript
loop with a list and its length. We give the empty list a candidate
record layout from the appended literal. Each actual write must
preserve the field names, order, lanes and tuple marks. A branch can
skip an append. We keep the layout through the branch and check
positional pairs separately because a list of unlike elements can
have the same internal representation as a tuple.

- In quantitative finance, `amortize(10000, 6/100, 12)` appends
  `{k, interest, principal: toPrincipal, balance}`. An independent
  calculation used integer cents, a rational monthly rate and
  half-up rounding of the payment and each month's interest. We checked
  every field in 94 rows across nine schedules, including half-cent
  ties. The last payment clears the outstanding balance.
- In polynomial algebra, `cyclotomic(1)` is the selected call. The
  local holds pairs of an integer and a coefficient list. Giving
  the list field its own length lets the fold read polynomials of
  different degrees. For every n from 1 through 24, multiplying
  the polynomials for all positive divisors of n gave x^n − 1.
  We also checked −6 through −1 against the interpreter.

For both functions we ran the census function literal directly and
compiled the closed calls separately, with folding on and off and
fallback disabled. Neither form had free symbols. All results agreed
with the interpreter. Only the month count is explicitly typed in
`amortize`. The two unknown parameters were tested with numeric inputs.

### Paired census

Both worktrees used `a0fc28b9c` and the same 26 source files, before
other sessions changed Monkey. We ran a scratch copy of
`benchmarks/epsil-applications.mts` following the December 17 method,
using the ledger ordinal when reachable and otherwise invocation one.
Node 26.13.0, default precision, three children under each box lock,
no warmup and no timing loop. Starting loads on 18 cores were
5.66/6.77/8.76 and 14.46/18.81/14.22.

The nightly failure at this revision is CE-3692. The two `luSolve`
calls reject the local factorization's inferred type. In both runs,
automatic and interpreted execution passed 1,590 checks and failed
the same five in linear algebra. All 26 whole sources declined at
the CLI. Four calls from the preceding census were absent from both
selections (`inverseIteration`, `luInverse`, `pigeons`, `queensCNF`).
We count only gains within this pair.

The 785 calls matched by name, ordinal, argument hash, signature and
both sets of direct callees. Only chemistry's `channel` varied in
invocation count (1,902 to 1,890). Application logs were identical.
After excluding 56 check helpers, 676 selections matched the historical
pins. The same three differences and four throws remained. No success
was lost.

| 729 application calls | Before | After |
| --- | ---: | ---: |
| Closed declines | 405 | 403 |
| Ordinary matches | 255 | 257 |
| Uncompared (45 live) | 62 | 62 |
| Typed successes (both gains verified) | 127 | 129 |
| Selected edges / callers / callees / leaves | 193 / 141 / 118 / 264 | 193 / 141 / 118 / 262 |
| All edges / callers / callees / leaves | 225 / 146 / 135 / 259 | 225 / 146 / 135 / 257 |
| Diagnostic suffixes / shared | 205 / 38 | 205 / 38 |

### Remaining opportunities

The five remaining loop refusals span four programs. In scratch
lowerings, `configuration` reached a dictionary lookup for an
exception, and `distinctDegree` reached a computed list on the
right of a parallel assignment in `fgcd`. Neither probe shipped.
`findOrfs` needs a string field, `needlemanWunsch` prepends indexed
characters and gaps, and `parseCsv` builds nested string lists.

The first diagnostics include ten locals of list type in three
applications (five leaves), including lists of declared values.
None directly names a list of declared records. Six boxed characters
in four programs still reach the generic unsupported value diagnostic
(four leaves). The six function values in five programs are all leaves.
The eight dynamic dictionary reads in three programs have four leaves.
The seven stores outside numeric object fields span three programs
and have five leaves.

`simpleGraph` still lacks a typed element for `pairs: list`. We checked
the closed calls separately with folding on and off. The interpreted
tagged dictionary and the compiled graph agreed with the original 78
karate and 15 Petersen pairs in order, each with unit weight.

## Computed dictionary keys, December 20

The eight dictionary refusals in three programs had four leaves.
Two kinds of read account for six refusals. Default JavaScript now
compiles both, giving four new closed matches across two programs.

- `forward` reads transition and emission weights with two string
  keys. We checked three and seven observations by enumerating all
  8 and 128 state paths and summing their weights independently.
  The interpreter and JavaScript with folding off and on agreed
  (0.03628 and 0.00032847569088). `viterbi` now stops at `IndexOf`
  on scores that the interpreter may hold exactly.
- `walk`, `occurs` and `resolve` use a dictionary of tagged terms.
  The guard in `walk` proves only the checked entry present. The
  self-call carries the dictionary unchanged. A replacement still
  declines, even with the same keys. `unify` now stops at the
  dictionary field of `bindings`. A typed dictionary input still
  lacks a fixed layout. No typed gain is claimed.

`exactCover` needs a list of integers at each key. Template `lookup`
reads from a changing accumulator in a reduction. Neither has the
representation proved here.

### Paired census

Both runs used the same 26 programs at `2f2c40193`, before and after
the compiler changes. The five programs added later are outside this
pair. Node 26.13.0, default precision, three children under each box
lock, no warmup or timing loop. Initial loads on 18 cores were
2.12/2.73/6.47 and 6.85/10.07/10.81.

All 785 selections matched by name, ordinal, argument hash, signature
and both sets of direct callees. Only the invocation count of
chemistry's `channel` changed (1,921 to 1,876). After excluding 56
check helpers, 676 calls matched the historical pins. Application
logs were identical. Both modes passed 1,590 checks with the same
five linear algebra failures (CE-3692). All 26 whole sources still
declined at the CLI. No prior success was lost. The same three
differences and four throws remain.

| 729 application calls | Before | After |
| --- | ---: | ---: |
| Closed declines | 401 | 397 |
| Ordinary matches | 257 | 261 |
| Uncompared (47 live) | 64 | 64 |
| Typed successes | 129 | 129 |
| Selected edges / callers / callees / leaves | 192 / 140 / 117 / 261 | 189 / 137 / 116 / 260 |
| All edges / callers / callees / leaves | 223 / 145 / 133 / 256 | 219 / 142 / 131 / 255 |
| Diagnostic suffixes / shared | 205 / 38 | 206 / 38 |

### Remaining opportunities

Two dictionary diagnostics remain, one a leaf. Ten list locals in
three programs include five leaves. These include Monkey tokens and
nodes, codec trees and tokens, strings and `upgma` clusters. No first
diagnostic directly names a list of declared records. Six unsupported
boxed characters in four programs have four leaves. All six function
values in five programs are leaves. The two original `simpleGraph`
calls again preserved all 78 and 15 ordered unit edges with folding
off and on. The bare `pairs: list` still gives no typed element proof.

## Declared list locals, December 20

Ten calls in three applications first declined on a list declaration.
Five were leaves. An empty initializer can use the declared layout
before the loop starts. The compiler checks each whole write against
that layout. A list of named tuples keeps its nominal type. A list
of sum values can acquire new tags from the same sum in later passes.

The change moves six calls past their declarations. Only the LZSS
encoder finishes. Monkey's `tokenize`, `parse` and `interpret` reach
`c in blanks`. Its `parseList` and `parseBlock` read a token by index
from the parser object. Neither later refusal counts as a gain.

### Proof of the typed gain

The selected second call of `lzssEncode` encodes the application's
rain sentence. Its closed result matched the interpreter. We compiled
the declared `list<integer>` entry with fallback disabled, checked
that it had no free symbols, and ran it with folding on and off.
For each setting, the exact tags, fields and order agreed with both
the interpreter and a separate encoder on 132 inputs. These were the
empty list, the binary digits of each integer from 0 through 127,
both application strings and a run of 30 identical bytes. The oracle
searched backwards from the nearest offset, retained the first longest
match and allowed overlap. It used a 4,096-byte window and lengths
from 3 through 18.

### Paired census

The same 26 programs as in the previous pair ran at `ee97e46bc`
before and after the compiler change. We used Node 26.13.0, default
precision, three children under each box lock and no timing or warmup
passes. Loads on 18 cores started at 4.76/6.07/6.27 and 5.77/6.09/6.25.
All 791 selections matched by name, ordinal, argument hash, signature
and both sets of direct callees. Only the invocation count of chemistry's
`channel` varied (1,919 to 1,897). Excluding 56 check helpers leaves
735 calls, 680 matching the historical pins.

The logs were identical. Both modes passed all 1,595 checks, including
the five linear algebra checks that failed in the previous pair.
All 26 whole sources still declined at the CLI. The same three
differences and four throws remained. No prior success was lost.

| 735 application calls | Before | After |
| --- | ---: | ---: |
| Closed declines | 398 | 397 |
| Ordinary matches | 264 | 265 |
| Uncompared (49 live) | 66 | 66 |
| Typed successes | 131 | 132 |
| Selected edges / callers / callees / leaves | 193 / 139 / 118 / 259 | 193 / 139 / 118 / 258 |
| All edges / callers / callees / leaves | 221 / 143 / 131 / 255 | 221 / 143 / 131 / 254 |
| Diagnostic suffixes / shared | 206 / 39 | 203 / 39 |

### Remaining opportunities

Four list declarations remain across three applications, three leaves.
In isolated probes, `huffmanTree` needed proof that the queue elements
passed to `weight` were present. The `upgma` cluster initializer built
records, then the distance matrix stopped compilation. The string lists
in `lzwDecode` and `disassemble` reached `StringFrom` and formatting a
computed offset respectively. These probes did not ship.

Eight `Element` refusals involving text span three programs, two leaves.
Checking membership alone would leave Monkey with boxed character
constants and a range read of a character list. Eight indexed object
field refusals in Monkey have one leaf. Six unsupported boxed characters
in four programs have four leaves. All six function values in five
programs are leaves. No first diagnostic directly names a list of
declared records. The two closed `simpleGraph` calls still preserve
all 78 and 15 ordered unit edges under both folding settings. The bare
`pairs: list` annotation still supplies no typed element proof.

## Text membership, December 20

At `a97b03ebb`, ten selected calls across three applications first
declined on `Element` with text, two of them leaves. The earlier pair
had eight. Monkey's `compileSource` and `vmRun` now also reach the
lexer. All ten pass that check in default JavaScript. Only `skipSpace`
compiles all the way through.

For a string collection the compiler compares whole grapheme clusters.
A list supplies its whole elements. A character and a string compare by
normalized text in either case. The existing first-match scan also
handles `IndexOf` on the characters of a string. With folding off and on,
we compared 16 collections with 16 needles for each of eight searches
in default JavaScript and two in bigint mode. All 4,096 and 1,024
comparisons agreed, including combining accents, emoji sequences,
flags, empty strings and multi-cluster needles.

### Checking the live cursor

The harness skips replay of live object arguments. We saved the
immutable character list and position on entry to each of the 135
`skipSpace` calls, then gave the interpreter and each compiled run
a separate cursor. With folding off and on, every call had no free
symbols, preserved the character list and ended at the interpreter's
position. Twenty-six advanced. The selected call (41) moved from 137
to 139. The interpreter returns `Nothing`, represented here by `NaN`
in JavaScript. We count one fewer closed decline and keep this call
out of the ordinary matches. The typed `Cursor` input still declines.

### Paired census

Both runs used the original 26 programs at the same revision,
Node 26.13.0, default precision and three children under each box lock.
There were no timing or warmup passes. Starting loads on 18 cores were
3.88/6.62/8.04 and 4.35/9.92/13.51. All 791 selections matched by name,
ordinal, argument hash, signature and both sets of direct callees.
Only chemistry's `channel` varied in invocation count (1,824 to 1,895).
After excluding 56 check helpers, 680 of 735 calls matched historical
pins. Logs were identical and both modes passed all 1,595 checks.
The same three differences and four throws remained. No success was
lost. All 26 whole sources still declined at the CLI.

| 735 application calls | Before | After |
| --- | ---: | ---: |
| Closed declines | 397 | 396 |
| Ordinary matches | 265 | 265 |
| Uncompared by harness (live) | 66 (49) | 67 (50) |
| Typed successes | 132 | 132 |
| Selected edges / callers / callees / leaves | 193 / 139 / 118 / 258 | 189 / 138 / 117 / 258 |
| All edges / callers / callees / leaves | 221 / 143 / 131 / 254 | 217 / 142 / 130 / 254 |
| Diagnostic suffixes / shared | 202 / 39 | 203 / 39 |

### Remaining opportunities

Five Monkey calls now stop at a boxed character in the lexer's
captured alphabet. This brings the unsupported boxed characters to
eleven calls in five programs, five leaves. The typed chemistry calls
`readCount` and `readItems` reach the same limit. `parseGrid` needs a
non-integer pair in a product comprehension. `slide` passes `IndexOf`
and reaches an early guard in a comprehension. In the text parser
`expect` reaches `Print`, and `parseArray` and `parseObject` reach the
loop building the member list.

Four declared list locals remain across three applications, three
leaves. No first diagnostic directly names a list of declared records.
Six function values in five programs are all leaves. The two closed
`simpleGraph` checks preserved all 78 and 15 ordered unit edges with
folding off and on. The bare `pairs: list` still lacks a typed element.

## Passing characters to comparison helpers, December 20

The first run on `b832afb0d` reproduced 396 closed declines and 132
typed compilations. Eleven calls in five programs first encountered
boxed characters. The separate Monkey lexer change in `62885f731`
removed five of those diagnostics and compiled `tokenize`. Both sides
of the comparison below include that change.

### The recursive pattern matcher

In `search-and-puzzles`, `matchHere` passes `re[i]` to `matchStar`.
The latter compares the character with a character of the subject
or with `"."` inside a loop. A possibly absent character can cross
this call when every use of the parameter in the compiled helper is
text equality or inequality. The check includes nested branches and
loops. It rejects a return, a forwarded argument or a second use that
could observe the value as a string. The selected closed `matchStar`
also needs a boxed character argument. For that case we checked the
uses of the unannotated parameter in the source before lowering it.

All three closed calls agreed, at invocations 15 of `matchHere`, 2 of
`matchStar` and 5 of `regexMatch`. The unchanged typed wrappers for
`matchHere` and `regexMatch` agreed on all 42 and 10 recorded calls
respectively, with folding off and on, no fallback and no free symbols.

**Two proven typed gains.** The harness reports three new compilations.
The first parameter of `matchStar` is `unknown`. As a positional
parameter of the root function it defaults to a real number (CE-2104).
Passing the recorded characters to that numeric entry gave false
where the interpreter gave true on three of five calls in each mode.
With a numeric control (1), all five agreed. A separate wrapper
declaring that parameter as `character` agreed on all five original
calls in both modes. Neither control earns a gain for the original
wrapper. A closed call or a call from `matchHere` has the character
argument available during compilation.

### Paired census on `62885f731`

We ran the original 26 programs under the box lock with three children,
Node 26.13.0, default precision, no timing or warmup and starting loads
of 26.91/19.56/17.58 and 8.72/15.02/16.03 on 18 cores. All 791 selections
matched by ordinal, argument hash, signature and both sets of direct
callees. Only the invocation count of chemistry's `channel` changed
(1,900 to 1,906). After excluding 56 check helpers, 680 calls matched
historical pins. Logs matched and both execution modes passed 1,595
checks. The three existing closed differences and four throws stayed
the same. All 26 whole sources still declined at the CLI.

| 735 application calls | Before | After |
| --- | ---: | ---: |
| Closed declines | 395 | 392 |
| Ordinary matches | 265 | 268 |
| Uncompared by harness (live) | 68 (50) | 68 (50) |
| Typed compilations before replay | 133 | 136 |
| Selected edges / callers / callees / leaves | 188 / 138 / 116 / 257 | 186 / 136 / 115 / 256 |
| All edges / callers / callees / leaves | 216 / 142 / 129 / 253 | 213 / 139 / 127 / 253 |
| Diagnostic suffixes / shared | 204 / 38 | 204 / 38 |

Five closed calls in four programs still stop at boxed characters.
The four leaves are `readCount`, `rleEncode`, `argMaxBy` and `eliminate`.
The last three store characters in records, pass them to a callback
or carry them in pairs. The typed `readCount` now reaches a possibly
absent read. Four other leaves in three programs reach that diagnostic
in closed calls (`mazeMoves`, `winner`, `bwt` and `literal`).
Six function values in five programs are leaves, including four
helpers that produce a closure and `counted`, which also mutates a
counter. Four list locals remain in three programs, three leaves.
No first diagnostic names a list of declared records. `simpleGraph`
still compiles closed and its bare `pairs: list` still declines typed.

## Indexed text searches, December 20

On `3b934a1c5`, chemistry's `readCount` stopped twice. Its closed
argument was a list of boxed characters. Its typed argument allowed
indexing, but a possibly absent element then reached a search. The
loop tests the element with `isDigit` and uses `indexOf` to obtain its
value. JavaScript now admits both searches. Before optimization the
compiler checks that a converted list supplies only positions for
these searches or its length. A return or an argument to a host
function can expose the difference between characters and strings
and still declines. Adjacent characters keep separate positions.
An empty list takes its element type from the parameter.

All 196 original calls agreed in both closed and typed JavaScript,
with constant folding off and on, fallback disabled and no free
symbols. We compared both the count and the next position. The
lists had 1 to 11 characters. Sixty-six calls advanced the position.
The selected call (98) returned `(2, 8)`. This proves **one typed
gain**. The count below includes the unverified `matchStar` wrapper
on both sides, as in the preceding comparison.

### Paired census

Both trees used the same revision, original 26 programs, Node 26.13.0,
default precision and three children under the box lock, with no
timing or warmup. The candidate started at 7.74/8.11/8.14 on 18 cores.
The baseline starting load was not retained. All 791 selections agreed
by ordinal, argument hash, signature and both sets of direct callees.
Only the number of calls to chemistry's `channel` changed (1,893 to
1,896). Excluding 56 check helpers left 735 calls, 680 matching
historical pins. Logs matched and both execution modes passed all
1,595 checks. The same three differences and four throws remained.
All 26 whole sources still declined at the CLI.

| 735 application calls | Before | After |
| --- | ---: | ---: |
| Closed declines | 392 | 391 |
| Ordinary matches | 268 | 269 |
| Uncompared by harness (live) | 68 (50) | 68 (50) |
| Typed compilations before replay | 136 | 137 |
| Selected edges / callers / callees / leaves | 186 / 136 / 115 / 256 | 184 / 136 / 114 / 255 |
| All edges / callers / callees / leaves | 213 / 139 / 127 / 253 | 211 / 139 / 126 / 252 |
| Diagnostic suffixes / shared | 204 / 38 | 204 / 38 |

`readItems` now reaches the parallel assignment from `readCount`,
also seen in `parseFormula` and `parseReaction`. Three boxed character
declines remain in three programs, all leaves. `eliminate` carries
pairs, `rleEncode` builds records and `argMaxBy` invokes a callback.
There are still four list locals in three programs and no direct
diagnostic for a list of declared records. `simpleGraph` compiles
closed. Its `pairs: list` still lacks a typed element.

### What the six function values require

All six are leaves across five programs. For three of them we also
tried a different question. Once the interpreter creates the closure,
can JavaScript compile that value as the root function? For
`standardScaler` (32) and `minMaxScaler` (1), the first row of each
selected training input gave all four coordinates within the census
tolerance, with folding off and on and no free symbols. For `kde` (1),
the unannotated `t` still admits a collection and does not settle
a scalar input. None of these probes compiles the factory call.

`multiplicative` captures the supplied rule. The closure from
`counted` writes the caller's counter and forwards a variable number
of arguments. `orthogonal` takes a record whose `step` field holds the
recurrence function. Its result is a polynomial. Treating every one
of these declines as a returned closure would miss that case.

## Assigning a computed numeric tuple, December 20

Chemistry uses `(n, j) := readCount(cs, j + 1, 1)` to read a multiplier
and advance the cursor. Default JavaScript now evaluates the right side
once, checks the length and each component, then writes the distinct
numeric locals. The position keeps its integer proof when a different
component is real. This does not admit computed list replacements
(CE-3254), record targets or a read of the assignment's value.

We replayed the 196 `readCount` inputs in separate wrappers assigning
the pair to two locals. The typed wrapper took a character list and the
closed wrapper split a string with `characters`. Both components matched
the interpreter exactly on every call with folding off and on, without
fallback. The closed wrapper taking boxed characters directly still
declined on `H2O` with folding off. The wrappers are outside the census.

### Paired census

We took the 26 program paths from `2f2c40193` and used their contents at
`a49f3db8e` for both runs. Node 26.13.0 ran three children under the box
lock at default precision without timing or warmup. Starting loads on
18 cores were 39.36/26.06/18.45 and 9.71/14.56/15.38. The selections
matched on ordinal, argument hash, signature and both sets of direct
callees for all 791 rows. Only the call count of chemistry's `channel`
varied (1,856 to 1,861). Excluding 56 check helpers left 735 calls,
680 matching historical pins. Logs matched. Interpreted and automatic
execution each passed all 1,595 checks on both sides. The CLI still
declined all 26 whole sources.

| Measure | Both runs |
| --- | ---: |
| Closed declines | 388 |
| Ordinary matches | 271 |
| Uncompared by harness (live) | 69 (51) |
| Known differences / throws | 3 / 4 |
| Typed compilations before replay | 138 |
| Selected edges / callers / callees / leaves | 176 / 133 / 111 / 255 |
| All edges / callers / callees / leaves | 201 / 136 / 123 / 252 |
| Diagnostic suffixes / shared | 203 / 36 |

Only three calls changed their first refusal, each in both forms.
`readItems` reaches the dictionary `{[sym]: 1}`. In `parseFormula`
and its caller `parseReaction`, the next pair `(part, j)` includes a
composition record. There is no closed or typed gain.

### Shared opportunities

Six calls in five programs now stop at `DictionaryFrom` with unknown
elements. Four are leaves across three programs. The uses differ.
`dominoRows` spreads two dictionaries of lists, `huffmanDecode` looks
up a code that may be absent and `lzwEncode` adds keys in a loop.
A fixed set of fields cannot represent a growing dictionary.
Chemistry also needs `addInto` to update a key in a local copy.

The six function values in five programs and three boxed characters
in three programs remain leaves as in the preceding census. Four list
locals remain across three programs. No call stops directly at a list
of declared records. Both closed `simpleGraph` examples agreed on the
vertex count, direction and all 78 and 15 ordered unit edges with
folding off and on and no fallback. The typed input `pairs: list`
still lacks an element type.

## Inverting a fixed codebook, December 20

Of the six calls stopped at `DictionaryFrom` with unknown elements,
`huffmanDecode` has both sets of keys at compile time. The input maps
decimal byte labels to bit strings. Default JavaScript now lowers
`{codes[s]: numberFrom(s) for s in keys(codes)}` once per known key.
The labels are exact safe integers, so the lookup of a partial code
can distinguish a missing entry from a decoded byte. The compiler
declines an unknown output key, a filter or an effectful comprehension.
A list of dictionaries has no keys of its own. Both the comprehension
and the existing loop over keys now require a scalar dictionary.

The selected closed call decoded 149 bits to the 43 UTF-8 bytes of
“the rain in spain stays mainly in the plain”. For each of the five
original samples, including one and ten copies of “a”, we passed the
interpreter's encoded pair to the original decoder. The interpreter
and compiled code matched the input bytes exactly at defaults, with
constant folding off and with passes off, without fallback or free
symbols. Only the selected call counts. The typed codebook parameter
`dictionary<string>` does not settle the keys. No typed gain.

### Paired census

Both runs used the 26 paths from `2f2c40193` at `ec494a0bc`, Node
26.13.0 and default precision. Three children ran under the box lock
without timing or warmup. Starting loads on 18 cores were
7.90/11.26/12.58 and 5.91/9.27/11.54. All 791 selections matched on
ordinal, argument hash, signature and both sets of direct callees.
Only chemistry's `channel` varied in call count (1,901 to 1,897).
Excluding 56 check helpers left 735 calls, 680 matching historical
pins. Logs matched and both execution modes passed all 1,595 checks
on both sides. The same three differences and four throws remained.
All 26 whole sources declined at the CLI.

| 735 application calls | Before | After |
| --- | ---: | ---: |
| Closed declines | 385 | 384 |
| Ordinary matches | 274 | 275 |
| Uncompared by harness (live) | 69 (51) | 69 (51) |
| Typed compilations before replay | 140 | 140 |
| Selected edges / callers / callees / leaves | 176 / 133 / 111 / 252 | 176 / 133 / 111 / 251 |
| All edges / callers / callees / leaves | 201 / 136 / 123 / 249 | 201 / 136 / 123 / 248 |
| Diagnostic suffixes / shared | 205 / 35 | 205 / 35 |

Five calls in five programs still reach the same dictionary refusal,
three of them leaves. The two callers with declining dependencies
are `readItems` and `parseArgs`. The latter spreads a map of slots
with unlike values, including a list for repeated positional arguments.
A fixed inverse table does not settle these layouts. Four leaves in
three programs now share the restriction on a possibly absent string
read (`mazeMoves`, `winner`, `bwt` and `literal`).

The three boxed character and six function-value leaves are unchanged.
There are four list locals across three programs and no first refusal
for a list of declared records. Both closed `simpleGraph` examples
again matched all 78 and 15 ordered unit edges with folding off and on
and no fallback. The typed `pairs: list` still lacks an element type.

## Indexed text in comparisons, joins and grids, December 20

Four calls in three programs shared the string-read refusal. All four
now match closed. All three with declared string inputs also match
typed. We replayed every recorded invocation against the interpreter
with fallback disabled, constant folding off and on and no free symbols.

| Original function | Invocations | Distinct arguments | Typed replay |
| --- | ---: | ---: | --- |
| Search and puzzles `mazeMoves` | 63 | 32 | Parameter `p` has no point type |
| Search and puzzles `winner` | 140 | 82 | 140 |
| Compression codecs `bwt` | 15 | 6 | 15 |
| Circuits and control `literal` | 6 | 6 | 6 |

The maze checks both bounds of the same row index before reading
a grid of constant strings. The board selects the first element of a
filtered list. A second indexed read must preserve an absent element.
The compression transform compares indexed rotations and joins the last
column. The circuit expression joins the two arms of a conditional.
The separate bioinformatics `bwt` needs a string operation in its suffix
array and still declines.

Comparing or joining absent text can throw. Making every comparison and
join potentially throwing kept three independent operations inside a
loop in an emission probe. After restricting that treatment to indexed
comparisons and joins of builds yielding reads or conditionals, the
generated code for ordinary `StringCompare` and both arities of
`StringJoin` in those loops matched the baseline byte for byte.

### Paired census

We used the original 26 paths from `2f2c40193` at `abac42536` on both
sides, Node 26.13.0 at default precision, three children under the box
lock and no timing or warmup. Starting loads on 18 cores were
11.81/11.13/14.97 and 43.19/36.81/25.53. All 791 selections agreed
on ordinals, argument hashes, signatures and both sets of direct callees.
Only the count for chemistry's `channel` varied (1,927 to 1,807).
Excluding 56 check helpers left 735 calls, 680 matching historical pins.
Logs matched. Interpreted and automatic execution both passed all
1,595 checks on each side. The CLI still declined all 26 whole programs.
The same three differences and four throws remained.

| Measure | Before | After |
| --- | ---: | ---: |
| Closed declines | 380 | 376 |
| Ordinary matches | 279 | 283 |
| Uncompared by harness (live) | 69 (51) | 69 (51) |
| Typed compilations before replay | 140 | 143 |
| Selected edges / callers / callees / leaves | 175 / 132 / 110 / 248 | 173 / 131 / 108 / 245 |
| All edges / callers / callees / leaves | 200 / 135 / 122 / 245 | 198 / 135 / 120 / 241 |
| Diagnostic suffixes / shared | 200 / 36 | 199 / 35 |

The starting point `fc425286f` had 384 closed declines. Four of the
eight fewer declines preceded this patch. The typed `minimalCover`
still declines on a possibly absent string. Both closed `simpleGraph`
examples matched 78 and 15 ordered unit edges in both folding modes.
The typed list still lacks a pair type. The three boxed character and
six function-value leaves, four list locals and five dictionary refusals
remain. No first refusal names a list of declared records.

## Declared string accumulators, December 20

Monkey's original `disassemble` now compiles. The local `lines` starts
at an empty `list<string>` and grows only by string joins. An integer
counter with a constant offset can supply the address. A mapped integer
from an accumulator of fixed element type is checked for absence before
formatting. A prototype printed NaN for a truncated operand. For
`[20]`, `[0]` and `[26, 0, 1]` the interpreter reports an incompatible
element and compiled execution now throws. A list of exact fractions
still declines. Both closed and typed calls matched all eight distinct
observations with folding off and on, no fallback and no free symbols.

The baseline at `4905e2460` includes two more closed matches from
concurrent matrix work (`luSolve` and `jacobiRotation`). Against that
revision, the paired run of the original 26 programs under the box
lock changed one of 735 application calls. Closed declines went from
374 to 373, matches from 285 to 286 and typed compilations from 143 to
144. Of the 11 fewer declines since `fc425286f`, five come from the
indexed reads and string accumulator changes here.

Selected edges, callers and callees stayed at 170, 131 and 106 with
242 leaves. All references gave 195, 135 and 118 with 238 leaves.
Of 196 diagnostic suffixes, 34 span programs. Three list declarations,
three boxed characters and six function values still stop compilation.
The selected signatures, body hashes, call ordinals and edges matched.
Chemistry's `channel` invocation count varied, with the same selected
call. Each side passed 1,595 checks in each interpreter mode. No default
whole program compiled. The three differences, four throws and 69
uncompared calls were unchanged. Both `simpleGraph` probes still gave
78 and 15 ordered unit edges.

## Optional results of direct calls, December 20

Two programs ended a function with a string or list on one branch
and `missing` on the other. The entry can keep the two alternatives
separate and return `undefined` for absence. The initial experiment
returned NaN, allowed by the compiled-code caveats but different from
the harness representation. Only the entry gets this conversion.
A nested length, a nested list result and a scoped helper that writes a
counter still decline.

All 204 circuit `combine` invocations (194 distinct argument pairs)
matched closed and typed with fallback disabled, no free symbols and
folding both off and on. All three graph `twoColouring` invocations
matched closed. A bare `list` gives no adjacency element layout for a
typed invocation. Both `simpleGraph` cases kept the same 78 and 15
ordered unit edges.

The locked comparison added this change alone to the previous
candidate on `4905e2460`. Across the original 26 programs and 735
application calls, declines fell from 373 to 371, matches rose from
286 to 288 and typed compilations rose from 144 to 145. The selected
edges, callers, callees and leaves now number 169, 130, 105 and 241.
All references give 194, 134, 117 and 237. Of 196 suffixes, 34 span
programs. The same invocations were selected even as the chemistry
`channel` count varied. The 1,595 checks passed in both modes on
both sides. No default whole program compiled. The same three
differences, four throws and 69 uncompared calls remain. Seven of
the 13 fewer declines since `fc425286f` come from these changes.

## Grapheme slices, December 20

The bioinformatics suffix comparison drops a different prefix at
each index. Slicing the grapheme clusters and rejoining the result
lets the original `bwt` compile. All seven calls (two distinct strings)
matched closed and typed, folding off and on, with no fallback or free
symbols. The transform of `banana$` is `annb$aa`. The next blocker in
`fmCount` is `Join(text, "$")`.

`Take`, `Drop`, `Rest` and `Most` preserve a string's shape. An experiment
that also reversed clusters changed a double reversal of `🇺🇸🇬` into
`🇸🇬🇺`. Rejoining between reversals can regroup regional indicators.
String reversal stays outside this rule.

The box-locked candidate on top of the optional outputs changed
one of 735 application calls across the original 26 programs. Closed
declines went from 371 to 370, matches from 288 to 289 and typed
compilations from 145 to 146. Eight of the 14 fewer declines since
`fc425286f` came from this series. Selected edges, callers, callees
and leaves are 168, 129, 104 and 241. All references give 193, 133,
116 and 237. Of 196 suffixes, 35 span programs. The chemistry
`channel` invocation count varied again without changing the selected
call. The three differences, four throws and 69 uncompared calls were
unchanged. No default whole program compiled. Both modes passed 1,595
checks on each side. Both `simpleGraph` edge lists matched again.

## Leading text slots in pipes, December 20

The text application's `escapeHtml` runs three replacements in order.
A JavaScript text transformation with a single leading `_` and literal
options can lower as one direct library call. The same rule works for
padding. A second placeholder, a callback or an arbitrary expression as
an option does not qualify. A broader trial reached the result of
`kneighbors` but could not prove integer indices after sorting pairs
of distances and indices. That trial is excluded.

All four distinct `escapeHtml` calls matched closed and typed without
fallback or free symbols, with folding off and on. Against the preceding
grapheme slice candidate, the locked run of the original 26 programs
moved one of 735 application calls. Closed declines fell from 370 to
369, matches rose from 289 to 290 and typed compilations from 146 to
147. Selected edges, callers, callees and leaves now number 167, 128,
103 and 241. All references give 192, 132, 115 and 237. Of 196 suffixes,
35 span programs. Nine of the 15 fewer declines since `fc425286f` are
from this series.

Both sides passed 1,595 checks in each mode. All default whole programs
still declined. The three differences, four throws and 69 uncompared
calls were unchanged. The `channel` count varied without changing the
selected invocation. Both ordered `simpleGraph` results matched.

## Pair comprehensions, December 20

The compression application's `entropy` and `makeModel` both discard
the first component of a numeric pair. The model then binds a whole
pair from `[freqs[i]]` for each index in `1..length(freqs)`. An unrelated
upper bound still declines. Closed execution matched five entropy calls
(four distinct lists) and both model calls with folding off and on and
no fallback or free symbols. Both model inputs matched typed execution
as well, including the order and endpoints of all intervals. Entropy's
bare `list` gives no typed input layout.

The new baseline used `1669a7db7` plus the pipe change in `f2abdb2b6`.
Relative to the preceding candidate six more closed calls matched from
concurrent matrix work. They were `luFactor`, `cholesky`, `householder`,
`powerIteration`, `rref` and `gaussJordanInverse`. None supplied a new
typed gain. Across the 26 original programs under the lock, this pair
change took the 735 calls from 363 declines to 361, from 296 matches
to 298 and from 147 typed compilations to 148. Eleven of the 23 fewer
declines since `fc425286f` came from this series.

Selected edges, callers, callees and leaves now number 162, 124, 100
and 237. All references give 187, 128, 112 and 233. Of 191 suffixes,
35 span programs. Chemistry's `channel` count varied without changing
the selected invocation. All 1,595 checks passed twice on each side.
The same three differences, four throws and 69 uncompared calls
remain. Both `simpleGraph` cases matched. No default whole program
compiled.

## Numeric approximation of a flat list, December 20

The finite-difference grid gives `sin(pi * x)` the type `list<number>`.
When lowering proves a flat, present list of real or integer elements,
JavaScript can use that value for `N`. A complex broadcast still declines.
The original five `ftcsError` calls (four distinct inputs) and both
`observedOrder` calls in the PDE program matched closed and typed, with
no free symbols, fallback disabled and folding off and on. The unrelated
ODE solver function of the same name still differs. The quantum sampler
now reaches an unresolved list argument in a mapped call.

The box-locked comparison added only this proof to the pair comprehension
candidate at `e61804932`. The original 26 programs gave 791 selections,
735 application calls and 680 historical pins. Ordinals, hashes,
signatures, both sets of edges and application logs matched. Only the
chemistry `channel` count varied. Each side passed 1,595 automatic and
1,595 interpreted checks. All 26 default whole programs still declined.

| Measure | Before | After |
| --- | ---: | ---: |
| Closed declines | 361 | 359 |
| Ordinary matches | 298 | 300 |
| Typed compilations | 148 | 150 |
| Selected edges / callers / callees / leaves | 162 / 124 / 100 / 237 | 161 / 123 / 99 / 236 |
| All edges / callers / callees / leaves | 187 / 128 / 112 / 233 | 186 / 127 / 111 / 232 |
| Diagnostic suffixes / shared | 191 / 35 | 191 / 34 |

Since `fc425286f` closed declines fell by 25 from 384. The seven
comparisons here account for 13 of those calls and all ten additional
typed compilations. Concurrent changes account for twelve. The evidence
covers 464 closed and 393 typed invocations per folding setting across
the new cases. Both `simpleGraph` calls still match all 78 and 15 ordered
unit edges. Its bare list parameter does not prove a pair layout.

Unchanged are 69 uncompared calls (51 live), four throws and the three
differences in `floorKey`, `subPoint` and ODE `observedOrder`. These
totals measure calls. They do not include opt-in whole-program results.

### Remaining joint opportunities

- Six function-value leaves in five programs still lead by program count.
  Compiling a scaler after the interpreter creates it does not compile
  its factory. Returning it would require a host calling convention for
  the captured values. Other examples include a mutable counter, a
  callback in a record and a captured rule.
- Five effectful comprehensions in four programs depend on when the
  interpreter enumerates each element. For example `lcs` builds mutable
  rows. Eagerly evaluating all such sources would change allocation or
  store order. Symbolic construction and `ReplaceAll` each span four
  programs and require expression semantics.
- Three boxed character leaves remain in `eliminate`, `rleEncode` and
  `argMaxBy`. Erasing a character to text would lose its identity in a
  returned field. No first refusal names a list of declared records.
  The three local list declarations include the cluster list in
  `upgma`, whose height widens and whose rows are rebuilt after merges.
  Five dictionary constructions still need unknown keys, including
  three leaves. A fixed inverse table cannot represent a growing table.
- A compile-only probe past regex splitting reached unproved text reads
  in the circuit parser and `StringMatch` in the block parser. Formatting
  the count in Monkey's `callBuiltin` still left a constructor match on
  a possibly absent value.
- An isolated trial accepting a scalar for a tagged `any` field matched
  `secant`. For `golden`, the interpreter gave 2.249999999976744 and the
  trial gave 2.250000020007639. That exceeds the census tolerance.
  The trial was discarded and neither result is counted.

## Native JavaScript vector functions, December 21

A direct factory call can now return a local function of one real
vector. The factory copies captured vectors once. Forwarding a build
through the returned function had undone that copy when the function
read a capture twice. In a regression test, changing the caller's
second element from 4 to 100 left the second result at 32 after the
fix. The prototype had given 800. Mutable captures and stored or worker
execution remain outside this calling convention.

At `0527eb2c7` and with this change, three children under the box lock
ran the same 26 program sources as the December 20 pair. The 791
selections agreed on ordinals, hashes, signatures and edges. Only
chemistry's `channel` count varied (1,894 and 1,817). Logs matched.
Each side passed 1,595 checks in each of automatic and interpreted
execution. All 26 default whole programs still declined.

Closed declines fell from 359 to 357 of 735 calls and typed compilation
rose from 150 to 152. The general comparison has no representation of
a closure, so its uncompared count rose to 71, including 51 live calls.
Ordinary matches stayed at 300. The same four throws and three
differences remained. We separately applied the returned functions
to every training row, with no fallback or free symbols.

| Factory | Calls | Distinct inputs | Rows per execution mode |
| --- | ---: | ---: | ---: |
| `standardScaler` | 36 | 6 | 1,044 |
| `minMaxScaler` | 1 | 1 | 24 |

All 1,068 rows agreed with interpreter application in closed and typed
execution, with folding on and off. These are two gains in each count.
Since `fc425286f`, closed declines fell by 27, including 15 from these
eight changes, and typed compilations rose by 12. The selected graph
has 160 edges, 122 callers, 98 callees and 235 leaves. Across all
invocations the counts are 185, 126, 110 and 231. Of 192 diagnostic
suffixes, 34 span programs. `kde` lacks a stated vector parameter,
`counted` writes a counter, `multiplicative` captures another function
and `orthogonal` stores a callback inside a record.

## Alignment tables and text, December 21

A comprehension can allocate a fresh bounded integer array for each
row. A local can collect characters and strings by prepending one at
a time, provided the only reader joins the list. The compiler checks
uses through branches and loop iterations. The join throws if it needs
a missing character. A second reader that could observe the list still
prevents this lowering.

On the same 26 sources at `0527eb2c7` plus the vector function change,
adding these two rules reduced closed declines from 357 to 355 of 735.
Both calls of `lcs` agreed in closed and typed execution. All three
calls of `needlemanWunsch` agreed in closed execution. Its `scoring`
parameter still declines. These checks used both folding settings,
no fallback and no free symbols. Typed compilation rose from 152 to
153. Since `fc425286f` that is 29 fewer declines (17 from this series)
and 13 more typed compilations.

The paired runs had identical logs, selections and edges, with 680
matching pins. Of the 791 rows only the call count of `channel` varied
(1,817 and 1,824). Each mode passed 1,595 checks. There were 302
matches, 71 uncompared calls, the same four throws and three differences
and 26 default whole-program declines. Selected and all-call edge
counts stayed at 160 and 185, with 233 and 229 leaves respectively.
Of 193 diagnostic suffixes, 34 span programs. The table in `matrixChain`
now compiles up to the recursive local function that reads it.

## Soundex and indexed characters, December 21

A direct character read can now change case inside its guard or
supply a key to a dictionary of integers. A missing key can select
an integer default before formatting. The initial string in a list
such as `[toUpperCase(cs[1])]` also establishes that it can grow by
appending strings. A missing first letter makes the conversion throw.
A general list of strings still needs a discharge before conversion.

All seven original `soundex` calls agreed in closed and typed execution
without fallback or free symbols, with folding off and on. On
`4c92f44e0` with the alignment and character changes, the same 26
sources had 354 closed declines, 154 typed compilations, 303 matches,
71 uncompared calls and the same four throws and three differences.
Both modes passed 1,595 checks. No whole program compiled by default.
Compared with the alignment run, the selections, logs and edges
matched. The `channel` count went from 1,824 to 1,857. Concurrent
matrix work moved the first refusal of `inverseIteration` to
`luSolve`. Only `soundex` changed compilation status.

The selected graph has 232 leaves and the all-call graph 228. Of 192
diagnostic suffixes, 34 span programs. The cumulative change since
`fc425286f` is 30 fewer declines, 18 from this series, and 14 additional
typed compilations.

## Returning a runtime error, December 21

Default JavaScript can throw for a literal `RuntimeError` selected by
a final `If`. The interpreter constructs a value that the caller could
inspect. Before any inlining or removal of unused results, the compiler
checks that the error can only reach the host as the whole result.
A condition decided by the type of an input uses the same rule for
either arm. An error in a list or inside another computation still
declines. This leaves two callers of `inverseMod` outside the rule.

On `4c92f44e0` with the preceding changes, enabling this rule reduced
closed declines from 354 to 353 and raised typed compilations from 154
to 155. All 62 original `inverseMod` calls (58 distinct) agreed with
the interpreter in both forms, with folding off and on, no fallback
and no free symbols. Across the 26 original programs the 791 selections,
680 matching application pins, logs and call edges stayed the same.
Only the `channel` invocation count varied (1,857 and 1,869). Automatic
and interpreted runs each passed 1,595 checks. All 26 default whole
programs still declined.

| Of 735 application calls | At this step |
| --- | ---: |
| Closed declines | 353 |
| Ordinary matches | 304 |
| Uncompared, including the two separately checked vector factories | 71 |
| Throws | 4 |
| Differences | 3 |

The exceptions and differences are unchanged. Since `fc425286f` there
are 31 fewer declines, 19 from this series and 12 from concurrent
changes. Typed compilations rose by 15. Selected dependencies have
158 edges, 120 callers, 97 callees and 233 leaves. Across invocations
there are 183 edges, 124 callers, 109 callees and 229 leaves. Of 193
diagnostic suffixes, 33 span programs.

### Remaining joint opportunities

- Seven leaves in graph algorithms and data structures return mutable
  objects. In a discarded experiment each of `minHeap`, `disjointSets`,
  `binaryHeap`, `heapify`, `deque`, `segmentTree` and `lruCache` produced
  distinct objects on two runs. The type names and stored field values
  matched on sample inputs. Returning a live engine reference would
  change the host contract. None is counted.
- No first diagnostic names a list of declared records. The constructor
  `reaction` still takes lists of species whose nested atom dictionaries
  have different keys. A computed dictionary of lists in `dominoRows`
  and a growing dictionary in `lzwEncode` also need more than a fixed
  set of fields.
- Three boxed character leaves still carry pairs, build records or pass
  an element to a callback. Four function-value leaves need a mutable
  capture, another callback or a wider argument contract. The remaining
  three effectful comprehensions span three programs. Allocating fresh
  numeric rows does not settle their evaluation order.

## Integrated comparison through bd1e87fd2, December 21

A final pair under the box lock used `26e98079b` on both sides. The
second side applied only the character and runtime error changes.
Its source tree matched `bd1e87fd2`. All 26 original sources, the
791 selected rows, their ordinals, signatures, hashes and edges, and
the output logs agreed. There were 680 matching application pins.
Only the invocation count of `channel` varied (1,919 and 1,852).
Both sides passed 1,595 checks each in automatic and interpreter modes.
All 26 whole programs still declined on the default route.

| Application calls | Integrated baseline | With both changes |
| --- | ---: | ---: |
| Closed declines | 347 | 345 |
| Closed compilations | 388 | 390 |
| Typed compilations | 153 | 155 |
| Ordinary matches | 309 | 311 |
| Uncompared | 72 | 72 |
| Throws / differences | 4 / 3 | 4 / 3 |
| Selected edges / callers / callees / leaves | 154 / 117 / 96 / 230 | 152 / 115 / 95 / 230 |
| All edges / callers / callees / leaves | 179 / 121 / 108 / 226 | 177 / 119 / 107 / 226 |
| Diagnostic suffixes / shared | 189 / 33 | 190 / 32 |

Only `soundex` and `inverseMod` changed status in this pair. Comparing
the earlier alignment run with this integrated baseline isolates eight
other changes. Six linear algebra calls and `stepResponse` matched.
The eighth, `generalSolution`, reads `C1`, `t` and `C2`, so the harness
could not compare its value. None added a typed compilation.

Relative to `fc425286f`, declines fell from 384 to 345, with 19 from
this series and 20 from concurrent changes. Typed compilations rose
from 140 to 155. The seven object factories remain the largest shared
group with a concrete representation available in the runtime.
`luInverse` now reaches an effectful comprehension, bringing that group
to four selected leaves. Seven leaves across four programs need symbolic
construction and five across four need `ReplaceAll`.
