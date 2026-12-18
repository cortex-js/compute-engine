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
