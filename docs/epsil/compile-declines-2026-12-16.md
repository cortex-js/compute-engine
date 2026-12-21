# Epsil compilation after protocol dispatch, common fields and captures · December 16, 2026

See the [December 17 paired sample](compile-declines-2026-12-17.md) for
the updated applications, the two gains from `N` and the revised ranking.

## Captured integer tables, digit conversion and tuple assignment

**Next by interpreter time, address the two sparse matrix declines together.**
The best pair for function count is the two integer date proofs. The
table ranks subsets of the remaining causes with successful scratch
controls. Each function contributes its baseline self time once, only
when the set covers every requirement identified for it.

| Causes | Most time | Calls | ms | Most calls (ties by time) | Calls | ms |
| ---: | --- | ---: | ---: | --- | ---: | ---: |
| 1 | Known function field | 1 | 93.47 | Known function field | 1 | 93.47 |
| 2 | Sparse pair | 2 | 456.13 | Date pair | 3 | 13.51 |
| 3 | Sparse pair + field | 3 | 549.60 | Date pair + field | 4 | 106.98 |
| 4 | Sparse pair + sieve pair | 3 | 699.66 | Sparse pair + date pair | 5 | 469.64 |

In `sparse-matrices`, the local `out` in `canonicalTriples` needs both
the layout of `list<Triple>` and a way to update one tuple while the
list can grow. The same local stops its caller `toCSR`. Expanding the
alias to `list<tuple<integer, integer, number>>` alone still declined.
Replacing the last tuple by rebuilding the prefix and appending the
new value alone still declined. With both edits in scratch, the full
list and all five CSR fields (`m`, `n`, `indptr`, `indices`, `data`)
matched the original interpreter on the recorded inputs. All three
scratch variants also agreed in the interpreter. Rebuilding the list
was a control. It would copy the prefix on each update.

The date pair covers `dayNumber` with the first proof and `days` and
`yearFraction` with both. The sieve pair requires boolean cells and
stable reads of the finished table. The field is the force callback
in `symplecticEuler`. The search also included local functions for
`sylvester` and bit formatting for `toBits`. Except for the sparse pair,
these use the earlier controls below, filtered to calls still declining
and weighted again. The projections cover nine calls. Other combinations remain unmeasured.

### Measured change on the original programs

On a fresh run of `823a746fe` and a replay with the compiler changes,
**189 → 194 closed** and **92 → 97 typed** among 738 non-check rows.
No success was lost. The same five rows gained both forms. Four matched
and one exposed another example of [CE-3234](../../issues/CE-3234.md).

| Program | Function | What changed | Baseline self ms | Closed value |
| --- | --- | --- | ---: | --- |
| hashes-and-ciphers | `sboxEntry` | Read the captured integer tables and prove the digit sum integral through the helper | 783.94 | Same |
| compression-codecs | `longestMatch` | Carry a fixed-width numeric tuple through the loop | 260.35 | Same |
| hashes-and-ciphers | `crc32` | Preserve the integer result through the bit operations | 134.56 | Same |
| compression-codecs | `crc32` | Preserve the integer result through the bit operations | 40.39 | Same |
| hashes-and-ciphers | `mtInit` | Prove the word can be stored in an integer cell | 327.44 | Different |

The four matches account for **1,219.24 ms**. Gross closed coverage
rose from 30.61% to 32.01% of 109,913.35 ms including the differing
row. The five rows together account for 1,546.67 ms before rounding.
These weights are exclusive interpreter time, with no compiled timings.
The two S-box tables are live captures. All 256 inputs agreed across
the interpreter, closed and parameterized JavaScript and an independent
finite-field inverse and rotation calculation. The same four-way check
with a direct match search passed at 54 positions across two strings.

The benchmark selected the slowest call per function on the baseline
and replayed its ordinal in all 26 programs using Node 26.13.0.
All selected MathJSON hashes agreed. Earlier samples selected other
calls. Compare within each pair. The closed results went from 173 to
177 matches, 12 uncompared in both, and four to five flags.

- `mtInit(5489)` first differs at word three, 2938499072 in place of
  2938499221. The integer lane proves integrality. JavaScript rounds the
  dividend 2359549185891889301 before taking its remainder modulo 2^32.
  This also explains the two existing `lcg` flags. Use the interpreter
  for the seed table. A copy through a captured integer cell likewise
  uses double precision, even if the engine holds the original exactly.
- The existing `floorKey` flag is an absent result versus NaN.
  For `subPoint`, evaluating the longitude formula with the original
  Julian date 2451545.04820708243889 and its nearest double reproduces
  the two longitudes within 10⁻¹² degrees. These fall under the absence
  and target precision caveats in the compilation model.
- All program check summaries were unchanged, including the existing
  chemistry failure (CE-3226).

## Integer search, tuple comparators and character reads

**Six more closed calls compiled, including all four projected gains.**
On a fresh sample at `49d66f7f6`, closed coverage went from **180 to
186 of 738** and typed coverage from **88 to 92**. No success was lost.
Every new closed value matched. The previous sample recorded 184 closed
successes for this compiler. The slowest call selected for a function
can change between runs, so compare each pair within its own sample.

| Required changes | Newly compiled calls | Closed | Typed | Baseline self ms |
|---|---|---:|---:|---:|
| Integer search and tuple comparator together | `knnPredict` | 1 | 1 | 832.33 |
| Character reads and comparisons | `smithWaterman`, `editDistance`, `levenshtein` | 3 | 2 | 379.20 |
| Integer search | `mtfEncode`, `allocate` | 2 | 1 | 252.89 |
| Combined, counting each function once | | **6** | **4** | **1,464.42** |

The same baseline weights give 32,776.96 and 34,241.39 of 111,895.38 ms,
or **29.29% and 30.60%** of interpreter self time. The weights describe
the functions that compiled. They do not measure a speedup.

- In `knnPredict`, sorting distance and row pairs still leaves a search
  for the first class tied for the most votes. The two changes together
  matched all 37 distinct calls in the 55 observed invocations. An
  independent calculation agreed on 95 additional combinations of query
  and neighbor count, including ties in distance and class votes.
- The character checks matched three alignments, three edit distances
  and the five pairs in the text application. `levenshtein` indexes a
  list from `Characters` explicitly. The other two functions index
  strings directly. The benchmark still declines the typed input
  `affine` in `smithWaterman`.
- All seven distinct move-to-front inputs and both cent allocations
  matched. `allocate` searches the sorted list of integer positions.
  The typed benchmark still declines its bare `list` input.

The six other calls stopped first by tuple sorting still decline.
`canonicalTriples` and `toCSR` reach a local `list<Triple>`,
`canonicalCodes` and `huffmanEncode` reach a write to the `codes` record,
`hull` reaches a user-defined `chain` and `buildKd` an unsupported field
of `node`.

A scratch copy of `benchmarks/epsil-applications.mts` ran once per
compiler with Node 26.13.0, default precision and `--no-timing`, under
the box lock. It replayed each selected call by ordinal and compared
SHA-256 hashes of the full MathJSON. All 738 matched, including
chemistry’s `channel`, whose total call count varied. Matches rose from
166 to 172. The same 12 results went unexamined and the two known
`lcg` differences (CE-3234) remained. Every program retained its check
summary, including the chemistry failure under CE-3226.

## Modular inverse, guarded halving and integer arrays

**The three changes projected to cover eight functions now cover ten.**
On the unchanged applications, modular inverse, guarded halving and local
integer arrays together raised closed coverage from **174 to 184 of 738**
and typed coverage from **80 to 88**. All ten new closed values matched.
No success was lost in either form.

| Compiler change | Newly compiled calls | Closed | Typed | Baseline self ms |
|---|---|---:|---:|---:|
| Modular inverse | `fdivmod`, `fpowmod`, `rsaKeyFromPrimes` | 3 | 1 | 4,642.47 |
| Exact halving after an evenness test | `oddPart`, `strongProbablePrime`, `millerRabin`, `jacobi` in number theory | 4 | 4 | 855.38 |
| Local integer arrays | `partitionTable`, `coinWays`, `fewestCoins` | 3 | 3 | 444.38 |
| Combined, counting each function once | | **10** | **8** | **5,942.22** |

The two polynomial functions still decline on a typed input of type
`field`. In `jacobi`, halving keeps `x` integral through the swap with
`m`. The membership test on `m % 8` now compiles. All 465 checks for
numerators from −10 to 20 and odd moduli from 3 to 31 matched.

The paired run started at `e59a5451e` and used the same 26 programs.
We selected the slowest call on that baseline and replayed its ordinal.
The full MathJSON hashes agreed for 737 calls. For chemistry’s `channel`,
the call count varied. A separate replay matched the original hash at
ordinal 1,405 instead of 1,427 and confirmed the same decline. The
benchmark reported 169 matches, 12 unexamined values and three unchanged
flags (two `lcg` calls under CE-3234 and the permitted `Missing` to `NaN`
conversion in `floorKey`). The chemistry check under CE-3226 failed on
both runs. No program’s check summary changed.

Using baseline self time for both sets, coverage rose from 29,263.55 to
35,205.78 of 113,020.82 ms **(25.89% to 31.15%)**. These weights measure
coverage, not execution speed. The original ranking and tables below
use a separate sample taken before these changes.

## Original projection

**Start with modular inverse for interpreter time, or even integer division
for function count.** Changing only the inverse in `fdivmod` let that function
and `fpowmod` compile in scratch tests. Their combined weight was 4,247.97 ms.
Proving the division in `oddPart` exact would address three matching controls
with 780.19 ms. The two changes together have evidence for **five functions
and 5,028.16 ms**, about 6.1% of the remaining interpreter time.

The original sample had **173 of 738 closed calls compiling**.
They account for 25.11% of interpreter self time. No new compiled value
difference appeared.

## Smallest sets with matching controls

Each row optimizes a fixed number of changes independently. A candidate
function contributes once and only when the set contains every change on
its tested path. The weights come from the unchanged functions. They show
the size of the opportunity if those proofs or capabilities can be
implemented soundly. The controls do not establish a general implementation.

| Changes | Most time | Functions | Self ms | Most functions | Functions | Self ms |
|---:|---|---:|---:|---|---:|---:|
| 1 | Inverse | 2 | 4,247.97 | Halving | 3 | 780.19 |
| 2 | Inverse + halving | 5 | 5,028.16 | Halving + integer arrays | 6 | 1,178.85 |
| 3 | Inverse + integer search + tuple sort | 4 | 5,477.52 | Inverse + halving + integer arrays | 8 | 5,426.82 |
| 4 | Inverse + halving + integer search + tuple sort | 7 | 6,257.71 | Inverse + halving + integer arrays + character reads | 10 | 5,686.70 |

For three changes the count winner gives up only 50.70 ms for four more
functions. I would take that set if integer storage can preserve the
interpreter’s range. The timing difference is too small to rely on in one run.

### Controls behind the ranking

I extracted definitions into scratch files, compiled with fallback disabled
and compared the original interpreter, the control interpreter and compiled
control on the same test cases. For a change of representation I compared
the corresponding inputs and outputs. The table ranks the following paths.
It excludes controls that change the observable result type or require
loss of exact equality.

| Required change | Functions | Self ms | Evidence and boundary |
|---|---|---:|---|
| Modular inverse | `fdivmod`, `fpowmod` | 4,247.97 | In `polynomial-algebra`, search for the inverse modulo 11. Both functions matched with the recorded monic divisor and with coefficients `[2,5,3]`. |
| Integer search + tuple sort | `knnPredict` | 1,012.34 | Sort indices by distance and then index. Choose the first class with the most votes. Neither change worked alone. Both worked on all six held-out flowers and the borderline query. |
| Integer arrays + integer result proof | `sboxEntry` | 792.05 | Give both lookup tables a byte range and infer the result in place of its integer declaration. Both changes were needed. All 256 inputs matched. A compiler must prove the result is integral. |
| Even halving | `oddPart`, `strongProbablePrime`, `millerRabin` | 780.19 | Only replace `d / 2` with `floor(d / 2)` inside `while d % 2 == 0`. All three matched on 341, 561, 1009, 1099 and 999983. |
| Integer arrays | `partitionTable`, `coinWays`, `fewestCoins` | 398.66 | Use ordinary lists for local storage. The full table through 200 matched. The coin answers were 292 and 3. A 32-bit store would overflow in the partition table. |
| Boolean cells + stable reads in a lazy comprehension | `sieve` | 284.33 | Use a one-bit integer range and take a snapshot after the last write. Neither change alone sufficed. The entire list through 10,000 matched. |
| Character reads | `smithWaterman`, `editDistance` | 259.88 | Compare integer code points. Three alignment cases and three edit distances matched. Preserve Epsil indexing and absence behavior for general strings. |
| Tuple reassignment | `longestMatch` | 259.68 | Split the length and offset into locals. All 54 positions across the two strings matched. `lzssEncode` still needs a writable list of variants. |
| Integer search | `mtfEncode` | 217.20 | Scan the alphabet for the first matching byte. Three strings matched. For `knnPredict` the equivalent search is over integer vote counts. |
| Known function field | `symplecticEuler` | 80.70 | Inline the harmonic oscillator force. The full 200-step trajectory matched. |
| Local function inlining | `sylvester` | 17.55 | Inline `rowOf` with its captured size. Both polynomial pairs matched. |
| Formatting a proven bit | `toBits` | 14.57 | Choose between the two digit strings. All 16 four-bit inputs matched. |
| Integer date result | `quantitative-finance/dayNumber` | 6.10 | Infer the return type for the two 2024 dates. The declared result still needs proof. |
| Integer date result + integer day-count result | `days`, `yearFraction` | 6.05 | Infer both results. Actual and 30E/360 conventions matched. |

The inverse control tried each candidate from 1 through 10. All ten
nonzero residues modulo 11 also matched in isolation. I independently
checked that quotient times divisor plus remainder reconstructs the
dividend modulo 11 and reduced the eleventh power by repeated polynomial
multiplication. A compiler needs a sound integer domain and must preserve
failure on noninvertible inputs. The declared coefficient type is
`number`, so it cannot assume every value is a small integer. The other
two first declines at this operator earn no credit.

The halving proof belongs at the guarded assignment. Simply annotating
`d` as integer still declined there. The observed call
`strongProbablePrime(999983, 37)` needed no additional change to
`PowerMod`. The two other callers that first reach `oddPart` get no
credit. In particular the recorded `factorize` input exceeds the safe
integer range of a JavaScript number.

### Where a first fix would overstate the gain

- In `solveIVP` (3,372.64 ms), removing both event traversals for the
  Lotka call with empty events preserved the interpreted result. The next
  decline was the reassigned `status` variant. Actual events still need a
  function field. This is a separate problem from immutable captures.
- In `fftRadix2` (2,842.50 ms), a complex list annotation still reached
  the recursion check. With `list<number>` the two branches disagreed on
  type. A recursive result proof has to cover real and complex values.
- For `sha256Block` (2,770.80 ms), a 32-bit unsigned array reached
  `Partition` on computed bytes inside `beWords`. The integer array row
  in the ranking credits only three local tables.
- In `laplaceSOR` (2,107.46 ms), returning `listFrom(g)` matched all
  100 grid entries and 46 sweeps. A snapshot drops the mutable identity
  of the returned array. The [array contract](../COMPILATION-MODEL.md)
  excludes this result.
- In `barycentric`, a loop comparing four small sample points matched, but
  general nodes need exact equality. The integer search proposal excludes
  this case. In `bellmanFord` a finite sentinel cannot stand for infinity
  on general graphs. Neither control contributes to the ranking.
- In AVL `remove`, nesting the two constructor matches reached the partial
  match in `minKey`. Adding a dummy leaf case in the control exposed an
  integer key proof, then a node field type check. A compiler must prove
  the leaf case unreachable.

## What compiled together

All 26 unchanged programs ran on `1ad7d334e`. This includes primitive protocol dispatch,
common fields of declared sums and immutable numeric callback captures. The last
commit after those three changed a GLSL test only.

| Measure | Functions | Interpreter self ms | Share of self time |
|---|---:|---:|---:|
| Closed calls compiled | 173 | 27,616.90 | 25.11% |
| Matched by the harness | 158 | 27,133.38 | 24.67% |
| No comparison | 13 | 385.29 | 0.35% |
| Known differences | 2 | 98.23 | 0.09% |
| Closed calls declined | 565 | 82,371.63 | 74.89% |
| Typed wrappers compiled | 80 | 8,090.15 | 7.36% |
| Typed wrappers declined | 658 | 101,898.38 | 92.64% |

The benchmark compiled 78 functions in both forms. Only
`computational-geometry/depthOf` and `number-theory/pollardRho` compiled in the
typed form alone. Wrapper compilation tests acceptance. The harness runs the
closed call to check its value.

The [earlier baseline](compile-declines-2026-12-15.md#immutable-callback-captures-december-16)
at `167f7c18d` had 162 closed and 79 typed successes. This run found all ten
closed gains previously confirmed in separate comparisons. They cover 2,683.79 ms
in this profile. The eight [data structure calls](compile-declines-2026-12-15.md#c043--runtime-protocol-selection)
and chemistry’s `rk4` matched. The typed and closed forms of
[`nodeCount`](declared-sums-2026-12-16.md) compiled. This time the circuit
read `R`, `L` and `C`, so the harness skipped comparison. The earlier
numeric replay gave 3 in both forms. The observed difference of 11 closed
successes includes one more than the ten established gains. Each run selects
its own slowest calls. There is no paired evidence for an eleventh gain.

The only differences were the two `lcg` calls in `data-structures` and
`graph-algorithms` ([CE-3234](../../issues/CE-3234.md)). Chemistry still
reported 56 passes and one failure ([CE-3226](../../issues/CE-3226.md)).
The other 25 programs reported no failed checks.

## First declines by interpreter time

Each closed decline contributes once, to its first diagnostic. Related
messages share a row. An obstacle may be in an argument or a helper.
The counts show where to investigate. They do not predict successes.

| First diagnostic | Functions | Self ms | Largest contributors |
|---|---:|---:|---|
| Boxed object operand | 68 | 18,726.91 | `compileNode`, `evalNode` |
| Array with unrestricted integer cells | 12 | 5,086.30 | `sha256Block`, `sboxEntry` |
| `ModularInverse` | 4 | 4,300.23 | `fdivmod`, `fpowmod` |
| Function literal outside supported positions | 32 | 3,703.85 | `gillespie`, `verlet` |
| Reading a `Nothing` result | 30 | 3,411.67 | `train`, `quarterRound` |
| Indirect `Apply` | 1 | 3,372.64 | `solveIVP` |
| Symbolic substitution with `ReplaceAll` | 11 | 3,312.68 | `bfgs`, `atState` |
| Unsupported helper parameter type | 45 | 3,223.97 | `chromaticNumber`, `pagerank` |
| Recursive call with unresolved layout | 3 | 2,951.18 | `fftRadix2`, `inorder` |
| Array returned to the caller | 1 | 2,107.46 | `laplaceSOR` |
| Unresolved callback dependency | 9 | 1,968.64 | `sdirkStep`, `solveFixed` |
| Declared local list layout | 8 | 1,920.50 | `tokenize`, `huffmanTree` |
| Comparator over structured values | 7 | 1,639.40 | `knnPredict`, `canonicalTriples` |
| Unsupported operand to `N` | 12 | 1,513.84 | `householderQR`, `jacobi` |
| Constructor test in `hasBranch` | 6 | 1,508.23 | `allStamps`, `transient` |
| Other messages | 316 | 23,624.13 | |

- The three Monkey functions `compileNode`, `evalNode` and `step` alone
  account for 13,341.46 ms. The recorded operands contain mutable
  compiler state, environments and machine frames. Copying their fields
  would lose shared identity. This needs a design for mutable objects.
  A procedure such as `machine-learning/train` first stops because the
  wrapper reads `Nothing`. Discarding that result still leaves a mutable net.
- Six circuit calls reach `e is vsource`, one in `hasBranch` and five
  through it. The [common-fields controls](declared-sums-2026-12-16.md)
  then reached a `number` field and an alternative pattern in `stamps`.
  Supporting the type test alone earns no credit for those five callers.
- The typed form stops at the wrapper input type for 381 functions
  (65,617.63 ms), including 93 whose first rejected input is bare `list`.
  Seven more wrappers cannot parse an unbound generic type, including
  `leaf | node<T>` in AVL operations. A closed call can supply the missing
  type. These wrapper failures give no evidence that the body fails on
  the same concrete operands.

## Programs by time in closed declines

The last column is the largest contributor's self time within the preceding
total. A function’s weight is the sum across its interpreted calls, even
though only one call supplies the verdict.

| Program | Functions | Typed OK | Closed OK | Closed declines | Declined ms | Largest decline | Self ms |
|---|---:|---:|---:|---:|---:|---|---:|
| `monkey-interpreter` | 47 | 3 | 3 | 44 | 18,421.75 | `compileNode` | 10,093.80 |
| `ode-solvers` | 23 | 2 | 9 | 14 | 6,540.38 | `solveIVP` | 3,372.64 |
| `hashes-and-ciphers` | 22 | 2 | 2 | 20 | 6,176.16 | `sha256Block` | 2,770.80 |
| `machine-learning` | 25 | 6 | 8 | 17 | 5,842.35 | `train` | 2,363.14 |
| `polynomial-algebra` | 32 | 0 | 9 | 23 | 5,526.21 | `fdivmod` | 3,551.57 |
| `search-and-puzzles` | 38 | 0 | 0 | 38 | 4,043.02 | `dpll` | 629.50 |
| `signal-processing` | 21 | 3 | 7 | 14 | 3,138.64 | `fftRadix2` | 2,842.50 |
| `graph-algorithms` | 38 | 3 | 3 | 35 | 3,038.72 | `chromaticNumber` | 482.31 |
| `optimization` | 19 | 1 | 2 | 17 | 3,010.96 | `bfgs` | 1,651.86 |
| `circuits-and-control` | 45 | 3 | 11 | 34 | 2,800.73 | `allStamps` | 1,100.86 |
| `sparse-matrices` | 20 | 0 | 3 | 17 | 2,684.86 | `sor` | 451.98 |
| `number-theory` | 25 | 4 | 4 | 21 | 2,666.13 | `pollardRho` | 674.67 |
| `data-structures` | 70 | 2 | 17 | 53 | 2,361.48 | `probes` | 450.65 |
| `linear-algebra` | 23 | 0 | 0 | 23 | 2,342.34 | `householderQR` | 783.19 |
| `pde-and-structures` | 27 | 3 | 16 | 11 | 2,184.71 | `laplaceSOR` | 2,107.46 |
| `compression-codecs` | 27 | 6 | 7 | 20 | 1,908.27 | `huffmanTree` | 451.55 |
| `chemistry` | 23 | 1 | 3 | 20 | 1,875.08 | `gillespie` | 1,158.07 |
| `quantitative-finance` | 21 | 3 | 7 | 14 | 1,730.97 | `crr` | 784.91 |
| `quantum-computing` | 18 | 0 | 1 | 17 | 1,400.83 | `hadamardAll` | 354.49 |
| `text-and-data` | 48 | 2 | 2 | 46 | 1,375.27 | `parseCsv` | 245.73 |
| `bioinformatics` | 19 | 1 | 1 | 18 | 1,246.21 | `mostProbable` | 232.88 |
| `interpolation-quadrature` | 20 | 2 | 12 | 8 | 837.53 | `barycentric` | 434.53 |
| `computational-geometry` | 20 | 1 | 5 | 15 | 555.49 | `nearest` | 165.27 |
| `symbolic-calculus` | 20 | 4 | 4 | 16 | 545.93 | `simplifyTree` | 138.57 |
| `orbital-mechanics` | 23 | 10 | 19 | 4 | 85.21 | `lambert` | 48.57 |
| `statistics` | 24 | 18 | 18 | 6 | 32.42 | `ks2` | 12.51 |

## Method and limits

Run `npx tsx benchmarks/epsil-applications.mts --no-timing --json <file>`
under the box lock. Node 26.13.0, 18-core Mac, source build, default
precision. Each program ran once with automatic compilation and once
with it disabled to capture the slowest call and profile interpreter self
time. Explicit JavaScript compilation disabled fallback. No timed compiled
loop ran. Load averages at acquisition were 31.7 / 17.8 / 9.4 after the full
suite, falling to 4.9 / 9.0 / 7.8 at release. The single-run weights are
approximate. Small timing differences can change both order and input.

Excluding 56 `check…` rows left 738 distinct program and function pairs
from 794 rows, totaling 109,988.53 ms. The [December 15 investigation](compile-declines-2026-12-15.md)
used 735 functions. Its original ranking predates several compiler changes.
Here the denominator for time is the total self time in the 738 functions.
The controls sample additional causes on selected paths. They do not
exhaust the remaining 565 declines or measure end-to-end speedup.
