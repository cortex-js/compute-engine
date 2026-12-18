# JavaScript coverage of the 26 Epsil applications · December 17, 2026

## Follow-up at e0a3bcae2 · Local heaps and shortest paths

The default JavaScript compiler now creates a fresh `MinHeap` for each
run. The heap helpers see one object through every alias. The keys
and items keep their array identity. The size is a mutable integer.
An object supplied by the caller or returned from the entry still
declines.

The compiler records which components of a numeric tuple were integers
before widening. This lets `heapPop` return a real key and an integer
vertex without rounding or changing point indexing, `dot` or `norm`.
The caller can unpack the distance and predecessor lists because their
record came from a tuple of the right length. A declaration alone proves
neither fact.

With fallback disabled and folding both on and off, two runs per
compilation matched the interpreter and an independent linear scan of
the frontier for all 40 distances and predecessors on W. The route
to 40 cost 17 and visited `[1, 13, 24, 40]`. Vertex 36 was unreachable.
A four-vertex graph exercised a zero-weight edge, a stale queue entry
and empty rows. The typed wrappers still decline with `adj: list`,
which leaves the shape of each edge unknown.

### Joint opportunities after local heaps

The [paired audit](#reproduction-and-exceptions) froze all 26 programs
at e0a3bcae2. Only the compiler changed between runs. The baseline and
candidate held the box lock separately, with starting loads of
4.08/8.01/11.11 and 5.40/5.85/6.71.

The sample change before this comparison removed `toBits` and left
`covers` declining on the three-argument `IntegerString` in both modes.
These account for the two fewer closed and typed successes since the
number-array audit. Of the remaining 733 [ledger calls](application-census-2026-12-17.tsv),
714 retained their argument hashes. At the same ordinals, 14 hashes
changed in the Monkey interpreter, four in polynomial algebra
(`orthogonal`, `padd`, `pintegral`, `trim`) and one in sparse matrices
(the known `CSR` case). Use the refreshed baseline arguments for both
runs. Neither selected graph input changed.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 223 | 225 |
| Closed declines | 510 | 508 |
| Typed compilations | 108 | 108 |
| Automatic matches | 204 | 206 |
| Skipped comparisons | 13 | 13 |
| Comparison flags | 6 | 6 |

All 789 calls including 56 excluded check helpers paired by ordinal,
argument hash, signature and both callee sets. All program logs and
results agreed, including 1,594 passes and the known chemistry failure
(CE-3226). The `channel` invocation count varied from 1,886 to 1,913.
The same six comparisons flagged. No earlier success was lost.
The two new matches accounted for 74.89 ms of baseline interpreter
self time. This measures coverage only.

Of the remaining declines, 22 closed and 18 typed diagnostics changed.
Six closed calls now stop at an object result, 12 at unsupported fields
and four at other operations. For example, `kruskal` reaches the sort
comparator and `windowMax` reaches protocol dispatch for `size`.

Links between declines fell from 294 to 290 for the selected calls and
from 345 to 341 across all invocations. Both lost the link from
`shortestRoute` to `dijkstra` and the three from `dijkstra` to `minHeap`,
`heapPush` and `heapPop`. The remaining 215 diagnostic suffixes include
35 shared by several programs. The largest groups are unsupported
boxed values (74 calls across 14 programs), function values (29 across
13), pattern fields (13 across six) and dynamic dictionary keys (12
across four).

## Investigation at cc0923068 · Heap identity and tuple fields

A scratch JavaScript compiler ran the original `dijkstra` and
`shortestRoute` definitions with fallback disabled. Both entry-1
argument hashes matched the ledger. The table shows cumulative
controls. The checkout's compiler and coverage counts are unchanged.

| Scratch change | `dijkstra` | `shortestRoute` |
| --- | --- | --- |
| Baseline | Declines at `MinHeap` | Same |
| Engine objects passed through helpers | Declines at `prev[v] = u` | Same |
| Keep the integer proof for the vertex returned by `heapPop` | Matches | Declines binding `(dist, prev)` |
| Unpack a positional record known to be a tuple | Matches | Matches |

The object control used `ce._object`, `_field` and `_store` as effectful
operations. After two pushes through aliases and one pop, both aliases
saw size 1 and the remaining item was correct. A second probe joined
two sets through `union` and read the root through `findRoot`. These
probes cover local construction and calls to helpers. They do not
establish safety for arbitrary host objects, changing type bindings,
escaping references or object-valued results.

Making every mixed real and integer pair a record broke dynamic
indexing, `norm` and `dot` on numeric points. A narrower control kept
the numeric point. Before widening its components, it recorded which
scalar operands the IR proved integer. Only that information crossed
a completed nonrecursive call. A constant position in a destructuring
pattern recovered the integer without rounding. A fractional operand
and a branch with a possible fraction still declined at an integer
store. The two-list result needed a separate proof of tuple origin
and matching arity before reading the fields with `records.field`.

With folding enabled and disabled, two runs per compilation matched
the interpreter on all 40 distances and predecessors, the route of
length 17 through `[1, 13, 24, 40]` and the unreachable vertex 36.
Twelve additional directed graphs of 5 to 13 vertices used integer
weights from 0 to 7. Repeated calls matched the interpreter, and
independent edge relaxation confirmed the distances. No typed wrapper
or whole-program gain was measured.

## Follow-up at c659abf0f · Local number arrays

The default JavaScript target now keeps expression cells for local
`arrayFrom(xs, "number")` tables built from numeric lists or repeats.
Only real scalar values, including infinities, enter the table from
compiled code. A read checks the cell's current numeric representation.
A host can replace a cell, even with an imaginary part too small for
a JavaScript double. The read then throws. Stores use the engine's
version tracking. The applications are unchanged.

### Checking the distance tables

The regression test extracts the original graph generators, types,
Bellman–Ford function and three inputs. With constant folding on and
off, all three closed calls matched the interpreter and the independent
distance checks described below.
Only W is a selected entry. It accounted for 345.48 ms of interpreter
self time in the baseline run. That is a coverage weight, not a speedup.
The `Graph` parameter still declines. There is no typed gain.

### What the heap needs

The four other calls from the investigation reached the subsequent
declines in its table. The two matrix builders allocate mutable rows
in lazy comprehensions. The heap calls reach `MinHeap`, an object with
two array fields and a mutable integer size. An isolated counter
confirmed that constructing a local object and reading an existing
object argument are separate declines. An alias must observe size
changes made by a helper through the other reference.

In a diagnostic fragment I represented the heap by a tuple of the two
arrays and a one-cell integer array for the size. A push and pop of
`(0.5, 1)` worked across helper calls. On the pinned W calls, the next
decline was the store `prev[v] = u`. The pair returned by `heapPop`
combines a real key and an integer vertex. The compiler widens both
to real and loses the proof that the vertex fits the integer lane.

In the fragment only, `floor(u)` at that store let `dijkstra` compile
and reproduce all 40 distances and predecessors. `shortestRoute`
then declined when binding the two lists returned by `dijkstra`.
Both argument hashes matched the ledger. These controls measure no
coverage gain. The integer proof must come from the vertex field.

A second control required no rounding. Representing the two fields
of the heap result as a record preserved the integer vertex and gave
the same distances and predecessors. Representing the two lists in
the result of `dijkstra` as record fields as well let `shortestRoute`
return the interpreter's distance 17 and path `[1, 13, 24, 40]`.
These changes to extracted fragments show what field information the
compiler needs to preserve in the original tuples.

### Joint opportunities after number arrays

The [paired audit](#reproduction-and-exceptions) used frozen sources
and the same 26 applications. Only the compiler patch for number arrays
differed. The baseline and final candidate ran under the box lock with
starting loads of 6.84/5.44/4.03 and 6.66/6.76/5.17. Both runs used the corrected infinity check.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 224 | 225 |
| Closed declines | 510 | 509 |
| Typed compilations | 110 | 110 |
| Automatic matches | 205 | 206 |
| Skipped comparisons | 13 | 13 |
| Comparison flags | 6 | 6 |

All 790 calls paired by ordinal, argument hash, signature and callee
sets. The same 733 of 734 application hashes matched the historical
ledger, with the known CSR exception. Results and logs agreed, with
1,594 passing checks and one failure (CE-3226). The `channel` count
varied from 1,880 to 1,883 with the same selected result.

The only link removed between two declines was `bellmanFord` to
`Graph`. That leaves 293 selected links and 341 over all invocations.
Of 217 diagnostic suffixes, 34 occur in several programs. Unsupported
boxed values still account for 74 calls across 14 programs. Three
calls now reach the heap constructor, including `minHeap` itself
(68.87 ms of baseline self time). The two lazy comprehensions in
`floydWarshall` and `maxFlow` account for 671.67 ms.

## Investigation at f3d2085a2 · Graph distance arrays

Of the five closed calls that first decline on `array<number>`, only
`bellmanFord` compiled in a scratch implementation. The compiler and
applications in the checkout are unchanged. No gain enters the ledger.

The interpreter keeps `oo`, `1/3`, `pi` and `2 + 3i` in expression cells
of type `number`. A `real` array rejects positive infinity, which marks
unreachable vertices. A compile-only control treated `number` cells
as machine reals to expose later declines. I did not run that code.

| Closed call | Ledger entry | First remaining obstacle in the control |
| --- | ---: | --- |
| `bellmanFord` | 1 | Compiled |
| `dijkstra` | 1 | Construction of the mutable `MinHeap` object |
| `shortestRoute` | 1 | The same construction in `dijkstra` |
| `floydWarshall` | 1 | A lazy comprehension allocates a mutable array per row |
| `maxFlow` | 4 | A lazy comprehension allocates a mutable array per row |

The second scratch build kept boxed storage for a local JavaScript
`arrayFrom(repeat(v, n), "number")` with a reusable scalar fill on the
real lane. Reads and writes stayed effectful. Reads checked the current
cell before extracting its real part. Stores used the engine's `_store`.
A write through an alias changed the array and preserved an earlier
`listFrom` snapshot. Complex and list stores declined. Injecting a
complex value or symbolic π through `arrayCreated` caused a read to
throw. The narrower build still declined the inner list construction
in `floydWarshall`. The typed entries still lacked a representation
for `Graph` or enough information about the rows of `list`.

Both controls used the [ordinal replay](#reproduction-and-exceptions)
on the unchanged graph program under the box lock, with Node 26.13.0,
source imports and no timing loop. All 38 graph entries matched the
ledger hashes. The boxed build ran all three closed `bellmanFord` calls
without fallback or free symbols. The constructors and fields matched
the interpreter exactly. Independently rebuilding the random edges
with integer arithmetic and running Floyd–Warshall gave both distance
vectors, including infinity at vertex 36 of W and vertices 3 and 6 of
NB. The 39 finite distances of W totalled 1,909. In NB the distance to
vertex 10 was 3, so the added edge of weight −10 back to vertex 1
creates a reachable negative cycle. Both runs returned
`negativeCycle(12)`.

### Comparing infinite distances

The application benchmark previously accepted a finite distance and
infinity, or infinities of opposite signs, because the absolute error
and its tolerance both became infinity. Only finite pairs now use
the tolerance. Equal infinities and paired NaNs still match. Controls
checked both operand orders inside a tagged distance vector, including
finite pairs inside and outside the tolerance.

The [paired audit](#reproduction-and-exceptions) changed only that
comparison across the 26 programs. Starting loads were 2.30/2.25/2.12
and 7.01/4.33/2.98. All 790 selected calls paired, including 56 helpers.
The historical ledger matched 733 of 734 hashes, with the same CSR
exception described below. Both sides gave 224 closed compilations,
510 declines, 110 typed compilations, 205 matches, 13 skips and the
same six flags. Results and logs agreed, with 1,594 checks passing
and the known chemistry failure (CE-3226). The invocation count for
`channel` varied from 1,838 to 1,826 with the same selected result.

## Follow-up at 550aa18ff · Graph adjacency lists

The [paired audit](#reproduction-and-exceptions) ran on frozen copies of
the 26 applications under the box lock. Both sides used the same source
files. Since the previous audit, upstream edits changed chemistry,
circuits and control, ODE solvers, optimization and symbolic calculus.
The baseline once again reached all 734 calls and 56 helpers.
Of the 734 historical pins, 733 matched. The exception was
`sparse-matrices/CSR` entry 6,937, now with argument hash
`99ec9f4ee06ca271d10411341b000bca5d56ddcad40d96329fbb85e694a75b59`.
The historical ledger is unchanged.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 220 | 224 |
| Closed declines | 514 | 510 |
| Typed compilations | 110 | 110 |
| Automatic matches | 201 | 205 |
| Skipped comparisons | 13 | 13 |
| Comparison flags | 6 | 6 |

All 790 selected ordinals, hashes, signatures and observed callee sets
matched across the two runs. Results and logs matched byte for byte,
with 1,594 passing checks and the known chemistry failure (CE-3226).
The invocation count of chemistry's `channel` varied from 1,846 to
1,861 with the same selected result. Starting loads on 18 cores were
3.1/2.9/3.3 and 3.3/7.5/7.9. All four gains had no free symbols.
Another 162 matches would cover half the ledger.

### Checking the four graph calls

The 34 rows of the karate club graph contain 156 integer pairs, with
1 to 17 neighbours per vertex. All four calls previously stopped at
`adj` with “a scalar where a list is required”. The IR held the
unequal rows as fields of a positional record. Its fields establish
the pair layout even though the function declares only `adj: list`.
The corresponding typed wrappers still decline because a host input
declared only as `list` establishes neither the row nor the pair type.

The tests extract the original functions and rebuild the undirected
adjacency lists from the application's edge pairs. With constant
folding enabled and disabled, the compiled and interpreted values
matched independent checks.

- `degrees` entry 1 returns the row lengths, totalling 156.
- `bfs` entry 12 starts at vertex 11. A queue gives the same visit
  order and all distances. The five layers contain 1, 3, 14, 8 and
  8 vertices, with distances summing to 87.
- `dfsPreorder` entry 2 starts at vertex 1. Recursively visiting unseen
  neighbours in row order gives the application's iterative preorder.
- `largestFirst` entry 1 sorts vertex numbers by decreasing row length,
  retaining vertex order for ties. Vertices 34, 1 and 33 come first.

### Joint opportunities after adjacency lists

Of the twelve calls blocked on `adj`, four now compile. Two scratch
controls kept the record layout and disabled one reader at a time on
those four calls. Iteration alone covered `degrees` and `largestFirst`
(29.82 ms of baseline interpreter self time). Variable indexing alone
covered `bfs` and `dfsPreorder` (434.41 ms). Together they covered
four distinct calls and 464.23 ms. These weights describe where the
interpreter spent time, not a measured speedup.

Eight calls reached further declines. `components` joins a list of
rows. `tarjanSCC` and `cutStructure` write list locals. `dijkstra` and
its caller `shortestRoute` construct an array of `number` cells filled
with positive infinity. `twoColouring` returns either a list or
`Missing`. `greedyColouring` uses a local set, and `isProperColouring`
iterates over a row selected by the preceding comprehension index.
One additional diagnostic changed in `chromaticNumber`. It gets past
`largestFirst` and reaches the binding of the nested function `extend`.
None of these nine calls counts as a gain.

Across all programs, distinct caller–callee pairs linking two declines
fell from 298 to 294 on the selected calls and from 346 to 342 over
all invocations. The 510 declines have 218 diagnostic suffixes, 34
shared across programs. Unsupported boxed values account for 74 calls
across 14 programs, function values for 29 across 13 and pattern fields
of unsettled type for 13 across six. There are 52 selected links between
calls blocked by boxed values, rising to 72 over all invocations.

The `array<number>` diagnostic now groups five graph calls with
1,059.36 ms of baseline self time. Alongside `dijkstra` and
`shortestRoute` are `bellmanFord`, `floydWarshall` and `maxFlow`.
The local set restriction affects six calls across three programs
(629.06 ms). Only `bwt`, `fmCount` and `matmul` still report a scalar
where a list is required. These are first blockers only.

## Follow-up at e296a0b1e · Prime sieve

I ran two [paired audits](#reproduction-and-exceptions) under the box
lock. Each used frozen sources and the 26 unchanged applications. The
current checkout no longer reaches every historical call. To separate
that change from compiler coverage, the second pair uses the OLS
handoff tree (3bb1c3d80 plus the compilation changes from 59669dfef).
The candidate in each pair adds only the compiler patch for this change.

| Application calls | Current baseline | Current candidate | OLS baseline | OLS candidate |
| --- | ---: | ---: | ---: | ---: |
| Selected calls | 714 | 714 | 734 | 734 |
| Closed compilations | 211 | 212 | 219 | 220 |
| Closed declines | 503 | 502 | 515 | 514 |
| Typed compilations | 103 | 104 | 109 | 110 |
| Automatic matches | 192 | 193 | 200 | 201 |
| Skipped comparisons | 14 | 14 | 13 | 13 |
| Comparison flags | 5 | 5 | 6 | 6 |

At e296a0b1e, 692 calls matched the historical ordinal and argument
hash, 22 changed and 20 were absent. For an unreachable ordinal the
current replay retained the first invocation. The 692 unchanged calls
gained one match (188 to 189). Both runs recorded 1,508 passing and 15
failing checks. The affected historical samples were in bioinformatics,
chemistry, machine learning, orbital mechanics, polynomial algebra,
sparse matrices, symbolic calculus and text and data. These changes
were present before the sieve patch. For example, the current run
never called `subPoint`, which accounts for the lower flag count.

The handoff replay paired all 734 ledger calls and 56 helpers with
1,594 checks passing and the known chemistry failure (CE-3226).
Another 166 matches would cover half the ledger. The 514 remaining
declines have 220 distinct suffixes and 298 caller–callee pairs
among selected invocations (346 over all invocations).

Within each pair, results and logs matched byte for byte, including
the failures. Only `sieve` changed a compilation or comparison verdict.
The chemistry `channel` call count varied from 1,868 to 1,900 on
current sources and 1,793 to 1,850 on handoff sources. The selected
inputs and results stayed the same. Starting loads on 18 cores were
12.7/18.2/14.1 and 5.8/11.7/12.3 respectively. Baseline interpreter
self time for the selected sieve was 266.51 ms and 277.98 ms.

### Checking the prime list

The first decline was the boolean expression cells of
`arrayFrom(repeat(false, n), "boolean")`. An integer control with
zero and one in place of the flags reached the next decline, an
effect in the guard of the lazy comprehension. The boolean fill alone
reached the same decline. Together the two changes cover one call.
The read stays effectful. The compiler checks for later effects in
the same loop and in callers, including alias stores and host hooks.

The ledger call is `sieve(10000)`. The typed wrapper takes one
positional integer. Its captured argument has literal type `10000`
and converts exactly to that JavaScript number. Neither form has free
symbols. Trial division through the integer square root of each
candidate gave the same 1,229 entries as the interpreter and both
compiled forms. Entry 1,000 is 7,919. The sum below 1,000 is 76,127
and the full sum is 5,736,396.

A separate control let the count assign a variable read by the fill.
Compiled code read the old value. Plain `Repeat` and `ArrayFrom` now
evaluate the count first. An empty boolean array skips the fill.

### Joint opportunities after the sieve

At e296a0b1e, 502 closed declines have 216 distinct diagnostic
suffixes, 33 shared across programs. Of 194 declined callers with
another declined callee, the selected invocations show 282 distinct
caller–callee pairs, rising to 331 over all invocations. Of these,
51 and 71 respectively link two functions blocked by boxed objects.
The largest shared diagnostics concern unsupported boxed values
(74 calls across 14 programs), function values (25 across 13) and
a scalar where a list is required (15 across three).

Twelve of those 15 list diagnostics are reads of `adj` in graph
algorithms. Each selected input is a list of unequal rows of integer
pairs. The 34-vertex rows have 1 to 17 entries and the 40-vertex
rows have 1 to 6. Eight calls have no other observed declined callee
on the selected invocation. Start with `degrees` for row lengths and
`bfs` for pair iteration. Test empty rows as well. The other three
diagnostics involve strings in `bwt` and `fmCount` and the transpose
in `matmul`. A shared message alone does not predict a gain.

## Follow-up at 3bb1c3d80 · Ordinary least squares

The [paired audit](#reproduction-and-exceptions) used frozen copies of
the 26 unchanged applications under the box lock. Starting loads on
18 cores were 8.3/9.7/11.2 and 22.8/19.3/15.1. All 734 [ledger calls](application-census-2026-12-17.tsv)
and 56 helpers matched by program, name, entry ordinal and argument hash.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 216 | 219 |
| Closed declines | 518 | 515 |
| Typed compilations | 108 | 109 |
| Automatic matches | 197 | 200 |
| Skipped comparisons | 13 | 13 |
| Comparison flags | 6 | 6 |

The three new closed matches had no free symbols. All 26 results and
logs matched byte for byte, including 1,594 passing checks, the chemistry
failure (CE-3226) and the orbital assertions (CE-3378). Chemistry called
`channel` 1,926 and 1,880 times with the same selected call and result.
The same six flags remain. Another 167 matches would cover half the
application calls.

Both `ols` and `machine-learning/report` still decline as typed wrappers
at `Transpose`. The declared lists of lists permit unequal row lengths.
The latter wrapper previously stopped at the diagonal read. Two other
closed calls passed their first matrix reads. `luSolve` reaches an indexed
write in `forwardSub`, and `jacobiRotation` reaches `N(IdentityMatrix(n))`.

### Checking all ten regression values

The first `ols` call has argument hash
`7a683d239fb4c20e289dead5bb93bddca124f8e14d3843ef8a2f3dc50c5cb27e`.
The design matrix has ten rows with columns 1, the integers 1 through
10, and [3, 1, 4, 1, 5, 9, 2, 6, 5, 3]. The response has ten entries.
The first decline was `Dot(Xt, ys)`. Substituting `MatrixMultiply` in a
scratch control exposed the diagonal read `xtxInv[j, j]`. Both operations
now compile in the original function. Matrix–vector products preserve
the vector axis in either order. Two scalar indices use the numeric cell
reader, which can also read unequal rows because it checks the column
against the selected row.

For an independent check, solve the normal equations by Cramer's rule
on exact rationals. The coefficients are 5298/3725, 9737/11175 and
4013/2682, with R² = 327490217/330509565. Compute each diagonal entry d of
the inverse Gram matrix by cofactors. The corresponding standard error
is √(d × RSS / 7), where RSS is the residual sum of squares.
For each coefficient divided by its standard error, t,
evaluate the two-sided Student probability by Simpson's rule with 4,096
intervals, integrating (32/(5π)) sin⁶(u) from 0 to atan2(√7, |t|).

| Term | Coefficient | Standard error | Two-sided p |
| --- | ---: | ---: | ---: |
| Intercept | 1.422281879195 | 0.433702780794 | 0.0134983470584 |
| x1 | 0.871319910515 | 0.0662528145413 | 3.43032450846e−6 |
| x2 | 1.496271439224 | 0.0812166617448 | 3.44057209558e−7 |

With constant folding enabled and disabled, all fields matched the
interpreter and this check within 1e−12 absolute error for coefficients,
standard errors and R², and 1e−8 relative error for probabilities.

### Checking the two additional matches

The first `machine-learning/report` call reads the diagonal of
[[10, 0, 0], [0, 10, 0], [0, 2, 8]]. Dividing by column sums gives
precision [1, 5/6, 1], and by row sums gives recall [1, 1, 4/5].
The harmonic means are [1, 10/11, 8/9]. Their average is 277/297
and 28 of 30 classifications are correct. All five fields agreed with
these values and the interpreter.

Only `portfolioVariance` gained a typed compilation. Entry 4 takes a
single argument of type `vector<real^3>`, which satisfies `list<number>`.
The captured decimals are 0.670921944281770274566,
0.0207872500627457234442 and 0.30829080565548400199. Passing their
finite doubles as one positional vector required no extra arguments or
free symbols. Multiply the weights by 0.15, 0.25 and 0.20 respectively
to get a, b and c. Expanding the covariance form gives
a² + b² + c² + 0.6ab + 0.4ac + bc. The exact decimal calculation rounds
to 0.017073095143478625, as do the interpreter, closed and typed results.
Both additional calls were checked with and without constant folding.

### Joint opportunities after OLS

The [previous projection](#joint-opportunities-after-ctrb) counted only
`ols` for this pair. Matrix–vector products alone cover `portfolioVariance`
(3.57 ms of baseline interpreter self time), and two-index reads alone
cover `report` (2.72 ms). Together they add `ols` (11.55 ms), for three
calls and 17.85 ms. The remaining pair, boolean cells and stable lazy
reads, would cover `sieve` together (261.78 ms) and zero calls separately.
Across the remaining 515 declines there are 221 message suffixes.
The largest groups are unsupported boxed values (74), function values
(29) and a scalar where a list is required (15). A first diagnostic
alone gives no lower bound on gains.

## Follow-up at 7e59f0067 · Controllability matrix

The [paired audit](#reproduction-and-exceptions) used frozen copies of
all 26 programs under the box lock. Starting loads were 4.5/5.7/8.1 and
6.1/9.6/10.9 on 18 cores. The baseline includes the change to
`data-structures` in CE-3344. All 734 application calls retained their
ledger ordinals and hashes.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 215 | 216 |
| Closed declines | 519 | 518 |
| Typed compilations | 108 | 108 |
| Automatic matches | 196 | 197 |
| Skipped comparisons | 13 | 13 |
| Comparison flags | 6 | 6 |

The closed `ctrb` call compiled without free symbols. Its typed wrapper
still declines on an input of type `ss`. The caller `acker` still stops at
a nonnumeric term of its sum. Another 170 matches would cover half the
application calls.

All 790 calls paired, including 56 helpers. All 26 program results and
logs matched byte for byte, including 1,594 passing checks, the chemistry
failure (CE-3226) and the orbital assertions (CE-3378). The six comparison
flags were unchanged. Chemistry called `channel` 1,885 and 1,919 times
with the same selected call and result.

### Checking the controllability matrix

Entry 3 of `ctrb` has the same argument hash as the [ledger](application-census-2026-12-17.tsv).
The captured `ss` holds A = [[0, 1, 0], [0, 0, 1], [0, −5, −6]],
B = [[0], [0], [1]] and C = [[1, 0, 0]]. The state transition maps
(x, y, z) to (y, z, −5y − 6z). Applying it twice from the column B
gives AB = (0, 1, −6) and A²B = (1, −6, 31). Thus the columns form

```text
 0   0   1
 0   1  -6
 1  -6  31
```

Expanding along the first row gives determinant −1 and hence rank 3.
Both consumers and the matrix itself agreed with the interpreter with
constant folding on and off.

A scratch control changing only `Dot` to `MatrixMultiply` already gave
these results. The compiler now passes the original two matrix values
to the same product code. This preserves the column axis before
`Flatten` and the order of effects in the operands. A list of points
also has rank two but carries a tuple mark. Two such lists still give
one inner product per pair.

### Joint opportunities after ctrb

Of the [previous controls](#joint-opportunities-after-bit-formatting),
B (boolean cells) and L (stable lazy reads) remain. Neither by itself
covers a call. Together they could cover `sieve`, one call with 318.37 ms
of baseline interpreter self time. This exhausts the earlier controls,
so ranking more changes needs a fresh look at the remaining declines.

One other closed diagnostic moved. In `statistics/ols`, `Dot(Xt, X)`
now compiles and `Dot(Xt, ys)` reaches a vector on the right. With the
same argument hash, using `MatrixMultiply` in a scratch control reaches
`xtxInv[j, j]`. Changing that read alone to `xtxInv[j][j]` still leaves
the product. Together the two controls compile and give the three
reference coefficients within 1e-12. This suggests another pair of
changes for one call. Neither earns credit here.

The candidate has 223 distinct decline message suffixes. The largest
groups are unsupported boxed values (74, including 68 objects), function
values (29) and a scalar where a list is required (15). These counts
identify first blockers only.

## Follow-up at fb5d19048 · Binary digits

The [paired audit](#reproduction-and-exceptions) used the same frozen
copy of all 26 applications on both sides. This keeps a concurrent change
to `data-structures` out of the comparison. All 734 [sampled calls](application-census-2026-12-17.tsv)
and 56 helpers matched by program, name, entry ordinal and argument hash.
Starting loads were 7.1/6.6/8.0 and 8.7/16.1/12.7 on 18 cores.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 213 | 215 |
| Closed declines | 521 | 519 |
| Typed compilations | 106 | 108 |
| Automatic matches | 194 | 196 |
| Skipped comparisons | 13 | 13 |
| Comparison flags | 6 | 6 |

Only `toBits` and `covers` changed status. Both typed wrappers had no
free symbols. The captured integers 3, 4 and 0 are exact safe integers,
and `"0-01"` is a string. These satisfy the declared pairs
(integer, integer) and (string, integer) respectively. Running each
wrapper on those inputs agreed with its closed call, the interpreter and
the independent check below. Another 171 matches would cover half the
application calls. No remaining decline message changed. Both forms of
`primeImplicants` still decline at `SetFrom` because the set is used
inside the algorithm.

All 26 logs and results matched byte for byte. Each run reported 1,594
passing checks and the known chemistry failure (CE-3226), with the
same orbital assertions (CE-3378) and six comparison flags. Chemistry
called `channel` 1,915 and 1,950 times with the same selected call and
result.

### Checking binary digits

Both calls first declined at `String(Floor(m / 2^k) % 2)`. The inferred
type of the remainder is `real | nan`. Its integer lane alone cannot
prove it is safe to print. For example, at −1 the logarithm in
`String(Floor(Ln(t)) % 2)` can leave symbolic text in the interpreter.
Accepting any floored dividend would have printed `"NaN"` instead.

The compiler checks the scalar remainder, floor, division and power
operations and the integer types of the dividend and exponent. It uses
the two existing values in a right shift by `max(k, -1)`, then takes the
remainder modulo two. This preserves the sign bit at (−1, 1024), where
the power would overflow. At (0, −1100) it gives zero without dividing
by a power that rounds to zero. The shared integer proof stays unchanged.

The selected `toBits` call (entry 551) takes 3 and 4. The four low bits
of 3, padded on the left, give `"0011"`. The selected `covers` call
(entry 420) takes `"0-01"` and 0. The last bit of zero fails the final
1 in the pattern, so the answer is false. The regression test also checks
negative numbers, truncation, padding, matching patterns, positions above
the safe integer width and a dividend that increments a counter.

### Joint opportunities after bit formatting

[The previous projection](#joint-opportunities-after-sylvester) credited T
with only the direct call. The caller `covers` also clears its remaining
checks once that call compiles. Of the remaining controls, C is the
product in `ctrb`. B and L together are boolean cells and stable lazy
reads in `sieve`. Both objectives now pick the same subsets at each
budget. Weights are baseline interpreter self times.

| Changes | Subset | Additional calls | ms |
| ---: | --- | ---: | ---: |
| 1 | C | 1 | 3.93 |
| 2 | B L | 1 | 386.16 |
| 3 | B C L | 2 | 390.09 |

## Follow-up at 1d4ba0923 · Block-local helpers

The [paired audit](#reproduction-and-exceptions) used the same 26 unchanged
applications under the box lock. On this baseline two former skips in
`symbolic-calculus` already decline. `fourierCoefficients` encounters a
symbolic formula with a construction request in both forms.
`lagrangeEquations` encounters an input `x` of type `complex | infinity`
in its closed form. Neither call previously counted as an automatic
match.

The 734 [application calls](application-census-2026-12-17.tsv) and 56
helpers matched by program, function, entry ordinal and argument hash.
Starting loads were 3.9/7.2/9.2 and 7.1/7.2/8.8 on 18 cores.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 212 | 213 |
| Closed declines | 522 | 521 |
| Typed compilations | 106 | 106 |
| Automatic matches | 193 | 194 |
| Skipped comparisons | 13 | 13 |
| Comparison flags | 6 | 6 |

Only `sylvester` changed status. `needlemanWunsch` now reaches the scoring
helper that reads the scoring record. `fftConvolve` passes its padding
helper and reaches a recursive call with a record in `fftRadix2`. Both
still decline. All 26 logs and results matched byte for byte, including
the known chemistry failure and orbital assertions. Both runs reported
1,594 passing checks and one failure. The same six flags remain.
Chemistry called `channel` 1,870 and 1,861 times with the same selected
call and result. Another 173 matches would cover half the application
calls.

### Checking the Sylvester matrix

The fourth `sylvester` call takes polynomials with ascending coefficients
[−2, 1, 1] and [−5, 5, −1, 1]. The helper `rowOf(c, k)` reads `size`,
initialized once from the two degrees. Putting the literal at the call
site in a control expression removed the first decline. Calling it by
its local name also requires the compiler to see the result as numeric
rows despite the inferred type `list<unknown>`.

The first three rows contain [1, 1, −2] shifted right by zero, one and
two positions. The last two contain [1, −1, 5, −5] shifted by zero and
one. Every row sums to zero, so the determinant vanishes. With constant
folding both on and off, all five application matrices agreed with the
interpreter. Independent cofactor expansion gave 5, 643, 643, 0 and −2.
Only the fourth call counts in the sample. The typed input `poly`
still declines. A separate call of `presultant` reaches `Determinant`,
which needs a proof of equal row widths.

Two scope controls matter. A comprehension index named like a captured
local changes the argument and leaves the capture alone. A helper made
inside an unrolled `Map` can capture a fresh value on each pass. Reusing
the first call or its enclosing expression would lose that change.

### Joint opportunities after Sylvester

Remove S (23.64 ms of baseline self time) from the
[previous controls](#joint-opportunities-after-locate). T is bit formatting
in `toBits`, C the product in `ctrb`, and B and L the boolean cells and
lazy reads needed together in `sieve`. These are projections of coverage,
with ties broken by self time. Probe T next for one change.

| Changes | Most calls | Calls | ms | Most time | Calls | ms |
| ---: | --- | ---: | ---: | --- | ---: | ---: |
| 1 | T | 1 | 19.81 | T | 1 | 19.81 |
| 2 | C T | 2 | 23.64 | B L | 1 | 268.29 |
| 3 | B L T | 2 | 288.10 | B L T | 2 | 288.10 |
| 4 | B C L T | 3 | 291.93 | B C L T | 3 | 291.93 |

## Follow-up at e4c15a5ad · Numeric constants in record callbacks

The [paired audit](#reproduction-and-exceptions) replayed all 26 unchanged
programs under the box lock. The 734 [application calls](application-census-2026-12-17.tsv)
and the first calls of 56 helpers matched by name, ordinal and argument
hash. Starting loads were 12.6/15.4/10.5 and 7.2/12.3/9.9 on 18 cores.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 213 | 214 |
| Closed declines | 521 | 520 |
| Typed compilations | 107 | 107 |
| Automatic matches | 192 | 193 |
| Skipped comparisons | 15 | 15 |
| Comparison flags | 6 | 6 |

Only `ode-solvers/locate` changed verdict. All 26 program logs and results
matched byte for byte. The six comparison flags,
chemistry failure and orbital assertions were unchanged. Both sides
reported 1,594 passing checks and one failure. The total number of
`channel` calls in chemistry varied from 1,831 to 1,853 as in the
[previous replay](#follow-up-at-c19fb710c--calling-a-function-field).
Another 174 automatic matches would cover half the application calls.

### Checking the epidemic peak

The second call looks for the zero of `u[1] - 1 / r0` on a Hermite
interpolant. The existing callback check proves that `r0` reads the
stored finite real constant 3 from its defining scope. It becomes a
dependency of the compiled call. The typed parameter `ev: event` still
leaves the function unknown.

The interpreter and JavaScript both gave 38.35536570830002 days at
double precision. Independently expand the first component of the
cubic from the two endpoint states and derivatives, subtract 1/3 and
bisect for 250 steps at 85-digit precision. This gives
38.35536570830002089655 days. As a separate control, the linear
interpolant u(t) = 1 − t on [0, 1] gave 2/3 with folding on and off.

### Joint opportunities after locate

The [prior controls](#joint-opportunities-after-the-force-callback)
still apply. The new baseline gives 4.58 ms of self time for `locate`.
For one change try S (`sylvester`). For two, S and T (`toBits`) cover
two calls while B and L together (`sieve`) cover the most self time.
C is the product in `ctrb`. These are projections of coverage.

| Changes | Most calls | Calls | ms | Most time | Calls | ms |
| ---: | --- | ---: | ---: | --- | ---: | ---: |
| 1 | S | 1 | 19.52 | S | 1 | 19.52 |
| 2 | S T | 2 | 36.28 | B L | 1 | 263.87 |
| 3 | C S T | 3 | 40.25 | B L S | 2 | 283.39 |
| 4 | B L S T | 3 | 300.14 | B L S T | 3 | 300.14 |

## Follow-up at c19fb710c · Calling a function field

The [paired audit](#reproduction-and-exceptions) used the same 26 files
and 790 calls under the box lock. The 734 application calls matched the
[ledger](application-census-2026-12-17.tsv) by program, function, entry
ordinal and argument hash. The other 56 were the first calls of helpers.
Starting loads on 18 cores were 6.3/7.2/7.5 and 5.6/6.0/6.7.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 212 | 213 |
| Closed declines | 522 | 521 |
| Typed compilations | 107 | 107 |
| Automatic matches | 191 | 192 |
| Skipped comparisons | 15 | 15 |
| Comparison flags | 6 | 6 |

Only `ode-solvers/symplecticEuler` moved from decline to match. All program
outputs and logs agreed, including the existing chemistry failure and
orbital assertions (1,594 checks passed, one failed). The same six flags
remain. Chemistry called `channel` 1,897 times on the baseline and
1,850 times on the final run. Intermediate runs gave 1,894 and 1,903.
The selected call, its arguments and its result stayed the same.
A separate baseline probe counted 25 calls of `gillespie` outside the
seed frame and two direct replays inside it. The comprehensions on lines
644 and 660 of `chemistry.epsil` draw when the caller materializes them
([randomness model](../RANDOMNESS-MODEL.md), §6).

Another 175 automatic matches would cover half the application calls.

### Checking the oscillator

The first call supplies a `separable` record holding `q => -q`. Compiling
the closed call lets JavaScript specialize the solver for that function.
The typed input tells us only that the field holds a function, so the
typed call still declines. Two models with different force laws in one
expression gave different first steps, as expected.

With initial state (1, 0), step h = 0.1 and θ = acos(1 − h²/2), write
s = sin(kθ)/sin θ. The symplectic Euler recurrence gives
qₖ = cos(kθ) − h²s/2 and pₖ = −hs. Across all 201 states with constant
folding on and off, the largest absolute errors were below 8.9e−16
against the interpreter and 9.2e−15 against the formula. The deviation
of q² + p² − hqp from 1 stayed below 1.9e−15. Zero and one step also
agreed.

Scalar `verlet` gave qₖ = cos(kθ) and pₖ = −h(1 − h²/4)s to within
9.3e−15, and agreed with the interpreter to within 5.6e−16. Its sampled
call is the second one, with a vector Kepler acceleration. This now
reaches the declaration of `a`, where a list assigned as a whole has
unknown type. It still counts as a decline.

The second `locate` call in the same program uses the event function
`(t, u) => u[1] - 1 / r0`. Its reference to `const r0` falls outside the
present rule for function fields. Ordinary callback parameters already
check the binding and stored value of a numeric constant.

### Joint opportunities after the force callback

Remove F (97.17 ms of baseline self time) from the
[previous controls](#joint-opportunities-after-setfrom). S is the local
function in `sylvester`, T the bit formatting in `toBits` and C the product
in `ctrb`. B and L together cover boolean cells and lazy reads in `sieve`.
These are projections using the new baseline, with ties broken by self
time. Probe S next for a single change.

| Changes | Most calls | Calls | ms | Most time | Calls | ms |
| ---: | --- | ---: | ---: | --- | ---: | ---: |
| 1 | S | 1 | 22.90 | S | 1 | 22.90 |
| 2 | S T | 2 | 39.80 | B L | 1 | 255.18 |
| 3 | C S T | 3 | 45.06 | B L S | 2 | 278.07 |
| 4 | B L S T | 3 | 294.98 | B L S T | 3 | 294.98 |

## Follow-up at 0220d5d26 · SetFrom

The [paired audit](#reproduction-and-exceptions) matched all 790 calls
in the 26 unchanged files by program, function, entry ordinal and argument
hash. The 734 application calls used the [ledger](application-census-2026-12-17.tsv)
ordinals and the 56 helpers used their first calls. The frozen baseline at
b4323884f and the repeat after the polynomial fit change agreed on every
comparison and compilation outcome. `sqrtContinuedFraction` already worked
on both. Starting loads for the second baseline and candidate were
5.1/5.9/5.0 and 7.4/6.7/5.4 on 18 cores. Both ran under the box lock.

| Application calls | Baseline | Candidate |
| --- | ---: | ---: |
| Closed compilations | 211 | 212 |
| Closed declines | 523 | 522 |
| Typed compilations | 106 | 107 |
| Automatic matches | 190 | 191 |
| Skipped comparisons | 15 | 15 |
| Comparison flags | 6 | 6 |

Only `machine-learning/bestSplit` changed status. The same six flags,
chemistry failure and orbital assertion messages remained. Both runs
reported 1,594 passing checks and one failure. No application was edited.
This leaves 176 more automatic matches to reach half of the 734 calls.

### Checking the new call

The source uses `sort(setFrom(column(X, j)) |> listFrom)`. For each
column, sort a copy once and keep the first value in each equal run.
Follow the reads through the column helper back to the input matrix.
For a computed value such as `0.1 + 0.2`, equality to `0.3` can change on
rounding. Decline when the read cannot be proved safe. For a numeric
literal list the engine determines distinctness before conversion, so
`1/3` and its rounded decimal can still occupy two positions.

The typed wrapper has no free symbols. The captured matrix had 24 rows
of four finite reals each and the label list had 24 integers in 1..3.
Both compiled calls agreed with the interpreter. Independently consider
each midpoint between consecutive distinct values in each column, 58 in
total. For each side of size n subtract the sum of squared class counts
divided by n from n. Sum both contributions and divide by 24. The first
minimum gives (1/3, 3, 2.5). With folding disabled, four rows consisting
of two copies each of [0,0,1,3] and [2,2,1,3], labelled [1,1,2,2], tied
on features 1 and 2 and gave (0, 1, 1). Two identical rows labelled
[1,2] had no threshold and kept (2, 0, 0). The other eight calls with
a first decline at `SetFrom` still decline. In `grow` the next blocker
is a local function value.

### Constructor work

Under the lock, count the operands passed to the first construction of
`Set` during evaluation, after boxing the expression with JIT off.
For `Repeat(7,n)`, `Zeros(n)` and `Ones(n)` at n = 1,000 and 10,001
this fell from n to one. The 1,000-element eager `Repeat` also dropped
from one intermediate list to zero. Repeating a tuple still builds the
small list, but the lazy case now passes just one tuple. A literal list
retains its element evaluations and passes the evaluated operands
directly. Compiled `SetFrom(Repeat(0,1000000))` emits `[0]`. These are
counts of work and allocations. No timing speedup was measured.

### Joint opportunities after SetFrom

Recompute the [earlier controls](#joint-opportunities-after-sparse-conversion)
with the latest baseline self times. Remove D and I. F is the callback in
`symplecticEuler`, S the local function in `sylvester`, T bit formatting
in `toBits`, and C the product in `ctrb`. B and L together cover boolean
cells and lazy reads in `sieve`. The table counts prospective closed calls,
with ties broken by self time. Probe F first.

| Changes | Most calls | Calls | ms | Most time | Calls | ms |
| ---: | --- | ---: | ---: | --- | ---: | ---: |
| 1 | F | 1 | 112.68 | F | 1 | 112.68 |
| 2 | F S | 2 | 137.00 | B L | 1 | 290.39 |
| 3 | F S T | 3 | 157.65 | B F L | 2 | 403.07 |
| 4 | C F S T | 4 | 162.50 | B F L S | 3 | 427.39 |

## Follow-up at e16ada310 · Sparse tuple lists

JavaScript can now replace an element of a growing list of numeric tuples.
The list keeps its tuple width and can change length. The compiler uses
the existing copying form of `ReplaceAt`. Each indexed write builds a
new list, so an earlier read sees the old value. This costs a traversal
per replacement. No speedup was measured.

### Isolating the causes

I ran the original `canonicalTriples` and `toCSR` bodies with an evaluated
COO argument for the latter. Each control changed only a scratch copy.
The baseline declined both calls in the first three cases.

| Local type | Duplicate update | Baseline | Candidate |
| --- | --- | --- | --- |
| list of Triple | replace last tuple | local type | match |
| list of Triple | rebuild prefix and append | local type | match |
| expanded tuple type | replace last tuple | local type | match |
| expanded tuple type | rebuild prefix and append | match | match |

The 3×3 control used the entries (2,1,1.25), (1,2,3), (2,1,−1),
(1,2,−3), (1,3,7), (2,1,2). Sorting, summing duplicates and dropping
zeros leaves [(1,3,7), (2,1,2.25)]. The CSR row offsets are [0,1,2,2],
including the empty last row. Both column indices and both values
agreed with the interpreter. Constant folding was disabled.

The compiler also needs the element layout at a function result, for
example when a function returns its local list. Following the alias there
also lets `partialFractions` return a list of residue and pole pairs.
When the declaration is omitted, the initializer can establish that a
list contains tuples. That is how `deBoor` updates its working list.
The tests cover both paths and aliases of the entire list, mismatched
widths, integer and real elements, bounds, earlier reads, and the order
of random draws in the index and replacement.

### Paired results

The two runs of 26 unchanged files paired all 790 calls by program,
function, entry ordinal and argument hash. The 734 application calls
used the [ledger](application-census-2026-12-17.tsv) ordinals and the
56 helpers their first calls. Typed successes stayed at 105, closed
compilations rose from 206 to 210, and declines fell from 528 to 524.
Automatic matches rose from 186 to 189, leaving 178 to reach 50%.
The 15 skipped comparisons include one new structured result, checked
separately below. The same six comparison flags, chemistry failure and
orbital assertion messages remained. No earlier success was lost.

| Closed call | Verification | Typed input still declined |
| --- | --- | --- |
| sparse-matrices/canonicalTriples | 85 input entries, 36 output triples | indexed_collection&lt;any&gt; |
| sparse-matrices/toCSR | 16×16, 64 entries, all five fields | COO |
| polynomial-algebra/partialFractions | [(0.5,0), (−1,1), (0,−1), (1.5,2)] | poly |
| computational-geometry/deBoor | (71/48, 91/32) at 0.5 | list of knots |

For each sparse input, accumulate values in a map keyed by row and
column, remove zeros, then sort by row and column. Compare the complete
result with JavaScript and the interpreter. For the nominal CSR result,
read the wrapped dictionary in the interpreter. Check m, n, indices,
data and the full indptr array. Offset i counts retained entries with
row at most i, starting at zero. This check is outside the automatic
tally. The residue pairs agree with the sample's partial fractions.
At 1.5 and 2 the spline also gave (127/32, 81/32) and (59/12, 2).

In sparse multiplication the next decline is the COO parameter at
the call of `toCSR`. The two search-and-puzzles functions `play` and
`alphabeta` retain their declines with updated diagnostic wording.

The [reproduction method](#reproduction-and-exceptions) used a frozen
source copy for the baseline, with starting loads 4.2/4.9/4.6 and
5.7/5.5/4.9 respectively. HEAD advanced during the first investigation.
The repeated baseline at e16ada310 agreed with 8f4327fcf on every
selected call hash and comparison. This run measured individual calls
only. Whole-file declaration support was unchanged.

### Joint opportunities after sparse conversion

Recompute the [earlier projections](#joint-opportunities-after-the-date-change)
with these baseline self times, removing A and W. D is ordered deduplication
in `bestSplit`, F the force callback in `symplecticEuler`, I exact integer
square root in `sqrtContinuedFraction`, S the local function in `sylvester`,
and B plus L boolean cells and lazy reads in `sieve`. The other candidates
are bit formatting and the matrix product in `ctrb`. None earns credit
until its value is verified. Probe D next with duplicate values and ties.

| Changes | Most calls | Calls | ms | Most time | Calls | ms |
| ---: | --- | ---: | ---: | --- | ---: | ---: |
| 1 | D | 1 | 320.45 | D | 1 | 320.45 |
| 2 | D F | 2 | 408.74 | D F | 2 | 408.74 |
| 3 | D F I | 3 | 442.62 | B D L | 2 | 587.14 |
| 4 | D F I S | 4 | 462.24 | B D F L | 3 | 675.43 |

## Follow-up at 14a6c8bdd · One-dimensional Zeros

**Closed declines fell from 528 to 526.** JavaScript now builds a list
of integer zeros using the same loop as `Repeat(0, n)` when it can prove
a single integer extent. The length is evaluated once. A negative or zero
length gives an empty list. The check for an integer matters because the
existing loop can also accept a real count.

The [ledger](application-census-2026-12-17.tsv) records the sample at the
tuple change. These are all the changes to its closed verdicts.

| Program | Function | After Zeros |
| --- | --- | --- |
| interpolation-quadrature | thomas | matches |
| interpolation-quadrature | splineMoments | pattern field of unsettled type |
| interpolation-quadrature | cubicSpline | pattern field of unsettled type |
| signal-processing | idwtStep | matches |
| signal-processing | acorrFft | recursive fftRadix2 with a record on the cycle |

The new totals are 206 closed compilations, 186 automatic matches, 14
skips and the same six flags. Another 181 matches reach 50%. All 105
typed successes are unchanged. Both new matches still have an input of
type `list` with no element type in their wrappers. Both runs retained
the chemistry failure and the orbital mechanics assertions described below.

Replay used the [method below](#reproduction-and-exceptions) on unchanged
sources in all 26 programs. The 734 counted calls used the ledger ordinals,
the 56 helpers their first call. All 790 ordinals and hashes paired.
Starting loads were 2.5/2.1/2.2 and 4.4/3.2/2.6. This pass measured
function calls only. It did not change whole-file declaration support.

With constant folding disabled, I also compared both functions with the
interpreter and independent values for lengths 1, 2, 3 and 8. For
`thomas`, choose alternating half-integer multiples with increasing
magnitude, starting at 0.5, and form the right side as four times each
entry minus its two neighbours, using zero outside the list. The solution
must recover the original entries. For `idwtStep`, each coefficient pair
(a, d) with filter [0.6, 0.8] gives [0.6a + 0.8d, 0.8a − 0.6d].
All entries agreed within 1e-10.

### Remaining joint opportunities

Using the [earlier candidate set](#joint-opportunities-after-the-date-change)
without Z and this replay's baseline weights, both objectives now choose
the same groups. D still needs correct set ordering and deduplication.
I would next test A and W together, since they share a list representation
in two sparse conversions. The two spline calls above need a separate
probe before counting any gain from pattern fields.

| Changes | Candidates | Calls | Interpreter self time (ms) |
| ---: | --- | ---: | ---: |
| 1 | D | 1 | 333.10 |
| 2 | A W | 2 | 498.72 |
| 3 | A D W | 3 | 831.82 |
| 4 | A D F W | 4 | 921.32 |

## Baseline census and tuple aliases

**Five more closed calls match the interpreter.** Following numeric tuple
aliases in function parameters removed the shared decline in `dayNumber`
and four callers. All 26 whole files still decline compilation. A host
can compile individual calls after loading definitions in the interpreter.

| Measure | d62810c32 | With tuple aliases |
| --- | ---: | ---: |
| Whole files compiled | 0/26 | 0/26 |
| Typed wrappers compiled | 100/734 | 105/734 |
| Closed calls compiled | 199/734 | 204/734 |
| Closed calls matching automatically | 179/734 | 184/734 |
| Closed calls skipped by the comparator | 14 | 14 |
| Closed calls flagged by the comparator | 6 | 6 |
| Closed calls declined | 533/734 | 528/734 |

The first milestone of 50% automatic matches needs another 183 calls.
The denominator counts one observed call per function, excluding test
helpers. A typed wrapper uses the declared inputs. A closed probe uses
the selected operands, which can still contain free names. Only 103
functions compile both ways. `depthOf` and `pollardRho` compile only as
wrappers. In 374 of the 629 typed declines the first diagnostic names
a wrapper input. A successful closed probe cannot establish that input.

## What changed

The declaration of `date` gives the year, month and day integer types.
The compiler used to lose that information in the parameter and could
not prove the integer result of `dayNumber`. Resolving the tuple once
for both its layout and element type also proves the day count in
`days`. In this sample `yearFraction`, `accrued` and `dirtyPrice` all
called `days`. The latter two still decline as wrappers on `bond`.

I ran all five newly compiled wrappers with their actual positional inputs.
None had free symbols. Each date has three integers, each point two real
coordinates, and the convention has the nullary tag `{_tag: 'act365F'}`.

| Wrapper | Arguments in order | Result |
| --- | --- | --- |
| dayNumber | (2024,3,15) | 19797 |
| days | act365F(), (2024,3,15), (2024,6,3) | 80 |
| yearFraction | same as days | 80/365 |
| inCircle | (19,6), (11,3), (17,2), (18,18) | −1 |
| circumcenter | (5,3), (11,3), (9,17) | (8,68/7) |

The two geometry calls already compiled closed. A separate check with
constant folding disabled compared the interpreter and compiled calls
against UTC day numbers around 1900, 1970 and 2000, actual/360,
actual/365 fixed, European 30/360 and bond examples. For example, the
80 days of a 184-day coupon period accrue 2.5 × 80/184. On the coupon
date the accrued amount is zero.

## Per program

The first whole-file decline is the declaration operator with the prefix
`Declare` omitted. There were no source errors. Processing declarations
alone would expose further statements, including effects. No whole-file
gain is projected from skipping declarations or checks.

| Program | First decline | Functions | Typed | Closed | Matched | Declined |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| bioinformatics | Type | 19 | 1 | 2 | 2 | 17 |
| chemistry | Type | 23 | 1 | 3 | 2 | 20 |
| circuits-and-control | SumType | 45 | 3 | 11 | 7 | 34 |
| compression-codecs | Type | 27 | 9 | 10 | 10 | 17 |
| computational-geometry | Type | 20 | 3 | 5 | 5 | 15 |
| data-structures | Protocol | 70 | 2 | 17 | 15 | 53 |
| graph-algorithms | Type | 38 | 3 | 3 | 2 | 35 |
| hashes-and-ciphers | Type | 22 | 9 | 9 | 7 | 13 |
| interpolation-quadrature | SumType | 20 | 2 | 12 | 8 | 8 |
| linear-algebra | Type | 23 | 0 | 0 | 0 | 23 |
| machine-learning | SumType | 25 | 7 | 9 | 9 | 16 |
| monkey-interpreter | Type | 47 | 3 | 3 | 3 | 44 |
| number-theory | Type | 25 | 9 | 9 | 9 | 16 |
| ode-solvers | Type | 23 | 2 | 9 | 8 | 14 |
| optimization | SumType | 19 | 1 | 2 | 2 | 17 |
| orbital-mechanics | Type | 23 | 10 | 19 | 18 | 4 |
| pde-and-structures | SumType | 27 | 3 | 16 | 16 | 11 |
| polynomial-algebra | Type | 30 | 0 | 11 | 11 | 19 |
| quantitative-finance | Type | 21 | 6 | 13 | 13 | 8 |
| quantum-computing | SumType | 18 | 0 | 1 | 1 | 17 |
| search-and-puzzles | Type | 37 | 3 | 3 | 3 | 34 |
| signal-processing | SumType | 21 | 3 | 7 | 6 | 14 |
| sparse-matrices | Type | 20 | 0 | 4 | 3 | 16 |
| statistics | SumType | 24 | 18 | 18 | 18 | 6 |
| symbolic-calculus | Type | 19 | 4 | 5 | 3 | 14 |
| text-and-data | SumType | 48 | 3 | 3 | 3 | 45 |

## Where to work next

**Try one-dimensional `Zeros` first for count.** Check the length, numeric
lane, writes and independent storage against the interpreter for
`interpolation-quadrature/thomas` and `signal-processing/idwtStep`.
For the larger group, trace object identity, mutation and aliases through
a data structure operation and a Monkey interpreter operation before
designing a common JavaScript representation.

The largest groups of first closed declines are object values (68),
parameter layouts (44), callback position (33), a read of a `Nothing`
result (30), host calls (23), a scalar where a list is needed (15),
dictionary indexing (12), pattern fields (11) and `N` operands (11).
The [function ledger](application-census-2026-12-17.tsv) also records
the smaller groups. Among the 74 generic boxed-value refusals a diagnostic
probe found 68 objects and six characters.

The object group includes 24 functions each in data structures and Monkey.
Among distinct declined callers and callees on selected calls there are
51 directed edges within the object group, 15 from host-call declines
to object declines, and 11 in each direction between objects and
`Nothing` results. These are observed calls. A compiler can visit other
branches and may reject a caller before visiting a callee.

In a scratch compiler I changed one condition at a time to inspect the
next diagnostic. No substitute was used to compute a result or credited
as a gain.

| First obstacle | Diagnostic control | Reached code generation | Remaining obstacles |
| --- | --- | --- | --- |
| 30 reads of Nothing | discard result in Block(call, 1) | 0 | 27 objects, two IsTrue, one array of expression cells |
| 9 SetFrom | use the operand | 1, bestSplit | eight still decline |
| 5 Zeros | Repeat(0, n) | 2, thomas and idwtStep | two pattern fields, one cycle |
| 3 IntegerSqrt | Floor(Sqrt(n)) | 1, sqrtContinuedFraction | numerator and comprehension |

Thus 95 distinct calls encounter an object directly or after discarding
a result. Supporting those objects alone could still leave all 95
declining. In particular a procedure must preserve its effects.

### Joint opportunities after the date change

I enumerated subsets of the following changes, counting a call once when
all its prerequisites are present. Ties use the other objective. Weights
are baseline interpreter self time in ms. They give no speedup estimate.
The projections assume correct implementations and are particularly
uncertain for D (deduplication and order) and I (exact integer rounding).

| Changes | Most calls | Calls | ms | Most time | Calls | ms |
| ---: | --- | ---: | ---: | --- | ---: | ---: |
| 1 | Z | 2 | 22.66 | D | 1 | 339.08 |
| 2 | D Z | 3 | 361.74 | A W | 2 | 499.75 |
| 3 | A W Z | 4 | 522.41 | A D W | 3 | 838.83 |
| 4 | A D W Z | 5 | 861.49 | A D F W | 4 | 927.59 |

Z, D and I are the Zeros, SetFrom and IntegerSqrt probes above. The
[earlier controls](compile-declines-2026-12-17.md#joint-opportunities)
supply seven further candidates whose first blockers remain. A and W
together handle the Triple element alias and tuple writes for
`canonicalTriples` and `toCSR`. F binds the `symplecticEuler` callback.
Boolean cells and stable lazy reads together address `sieve`. Three
individual changes address the local function in `sylvester`, bit
formatting in `toBits` and the matrix product in `ctrb`. The last
control used an older source. These estimates exclude the five date
calls now verified.

## Reproduction and exceptions

Use a scratch copy of `benchmarks/epsil-applications.mts` on Node 26.13.0,
default precision, under the box lock. Run three children at a time with
`node --import tsx audit.mts --child PROGRAM no-timing FILE.json`. On
18 cores the starting loads were 1.5/2.5/3.5 and 2.3/3.2/3.6. Each side
ran once automatically and once with instrumentation and the JIT off,
without extra warmup or a timing loop. The diagnostic run used only the
instrumented phase. Separately pass each whole source to the CLI's
`evaluateCompiled` with a fresh engine, Epsil input and no time limit.

For a fresh baseline choose the slowest observed invocation. This sample
differs from the [preceding sample](compile-declines-2026-12-17.md).
For replay use the ledger on both sides. Increment the ordinal at entry
starting at one, including recursion. At return retain the operands of
the requested ordinal instead of updating the slowest call. Require
SHA-256 of UTF-8 `JSON.stringify(ce.function(name, ops).json)` to match.
All 790 names, ordinals and hashes paired across the three runs, including
56 excluded `check…` helpers. A hash does not capture hidden state.

In the ledger, `=` repeats the preceding verdict, `ok` means compiled
with fallback disabled, and `-` means empty or untested. Diagnostics
show the message suffix. The family groups the candidate closed verdict.
Push a set per invocation and add the callee name to its parent's set
at entry. Save that set for the selected call (`direct`) and its union
over all invocations of the same caller (`all_direct`). Only instrumented
functions appear. The final column gives the diagnostic control outcome.

No prior success was lost and every existing comparison verdict was
unchanged. The comparator uses 1e-9 × max(1, |a|, |b|). It skipped nine
structured results and five calls with free symbols. Four flags are
CE-3234 (`lcg` in two programs, `mtInit` and `mtFirst`). The other two
are absence in `floorKey` and longitude precision in `subPoint`. Both
runs reported 1,594 passing application checks and the same chemistry
failure (CE-3226). Orbital mechanics also prints assertion messages on
both sides (CE-3378).
