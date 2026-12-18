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
