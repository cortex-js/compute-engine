# Epsil compilation of numeric products · December 17, 2026

For the subsequent paired sample and the remaining blockers, see the
[application census](application-census-2026-12-17.md).

**Two more calls compiled and matched.** At the baseline weights,
`interpolation-quadrature/tanhSinh` accounts for 465.41 ms and
`sparse-matrices/jacobi` for 300.07 ms of 108,941.07 ms of interpreter
self time. Both typed wrappers still decline. For `tanhSinh` the callback
is unknown and the type `integer` alone cannot prove the precision.
For `jacobi` the wrapper cannot supply the `CSR` input.

## The operand and the precision

```epsil
function scaled(f, h, digits: integer) { N(h * f(h), digits) }
scaled(t => t + 1, 2, 40)
```

At `530ab2d07` the interpreter gave 6. JavaScript with fallback off
accepted 40 and then declined at `N` on
`list<list<any> | number | tuple> | number | tuple`. This is the
[operand problem C028](compile-declines-2026-12-15.md), distinct from
C034. The December 16 control bound the product to a local of type
`any`. Forcing a `real` local gave an interpreter type error and was
an invalid control.

JavaScript now lowers the operand once and checks that value. A union
with a numeric arm can reach the existing shape proof when the value
is present, has a known representation and holds integers or reals.
The call gives 6. A list or tuple result keeps its shape. A mixed or
ragged array, incompatible lengths, 14 digits or an unknown precision
still decline. A local increment inside the product ran once. No new
path applies to interval arithmetic, GLSL or bigint.

Both calls use the application definition unchanged, with step 1/16,
indices −80 through 80 and 40 digits. The tests compare the doubles
with both the JIT-off interpreter and the integral to 12 decimal places.

| Integrand on [0, 1] | Integral | Interpreter (leading digits) | JavaScript |
| --- | --- | ---: | ---: |
| ln(x)/(1+x) | −π²/12 | −0.822467033424113218236 | −0.8224670334241131 |
| √(1−x²) | π/4 | 0.785398163397448309616 | 0.7853981633974483 |

## A numeric list in Jacobi iteration

The same proof applies to `let r = N(b)` in `sparse-matrices/jacobi`.
The selected argument is a list of eight ones. I also checked the second
call. Both returned the same tag, iteration count and eight components
as the interpreter and a direct recurrence starting at zero. For diagonal
value d the next component is (1 + left + right)/d, with zero outside the
vector. Stop when the Euclidean residual is at most tol · √8 or at the
iteration limit.

| Diagonal | Tolerance | Limit | Result | Residual norm |
| ---: | ---: | ---: | --- | ---: |
| 4 | 1e-8 | 100 | converged at 25 | 1.683e-8 |
| 2 | 1e-6 | 5 | stopped at 5 | 1.960 |

## Paired calls

Nine application files changed between the December 16 handoff
(`0e4ab1098`) and this baseline. All 734 remaining function names
matched the handoff's selected MathJSON hashes. In `symbolic-calculus`,
`partial` no longer has a row and `lagrangeEquations` already compiles
on this baseline. That explains the change from 197 of 735 in the
handoff to 198 of 734 here. The [earlier published sample](compile-benchmark-2026-12-15.md)
used independently selected calls.

All 790 rows paired by name, entry ordinal and hash. Excluding 56
`check…` rows leaves 734 functions. Percentages use the same baseline
self times on both sides.

| Functions (share of interpreter time) | HEAD | With the operand proof |
| --- | ---: | ---: |
| Typed compilation | 100 (11.12%) | 100 (11.12%) |
| Closed compilation | 198 (33.04%) | 200 (33.74%) |
| Automatic matches | 181 (32.58%) | 183 (33.28%) |
| Closed declines | 536 (66.96%) | 534 (66.26%) |

The typed verdicts did not change. Of the 100 typed successes, 98
also compiled on the selected call. The exceptions were `depthOf`
and `pollardRho`. No closed success was lost. Of the 13 calls that
first stopped at the operand of `N`, two gained coverage. The other 11 still decline.

The four CE-3234 differences are `lcg` in two programs, `mtInit` and
`mtFirst`. The first three MT19937 outputs for seed 5489 are 3499211612,
581869302 and 3890346734 in the interpreter and 2443152181, 663791965
and 1735757685 in JavaScript. Both runs reported 1,594 application
checks passed and one failed in chemistry (CE-3226).

The harness skipped nine structured results and four calls reading free
symbols. The handoff compared the fields of `species`, `series`,
`parallel`, `feedback`, `rule`, `clenshawCurtis`, `tableau`,
`butterworth` and `CSR`, and sampled `lagrange`, `newtonEval` and
`fourierCoefficients` at x = 0, 0.5 and 2. Those earlier checks are
excluded from the automatic matches.

**Binding matters for the fourth free-symbol call.** In
`lagrangeEquations(x^2 + y^2 + z^2, x + y + z - 3, [x,y,z])`, the inputs
(x, y, z, lam) = (0, 2, 5, 3) give `[0,0,0,4]` in both compiled versions.
Substitution or assignment before interpretation supplies numbers as
differentiation variables. The first three entries are errors, for which
the [compilation contract](../COMPILATION-MODEL.md#caveats-of-compiled-code)
allows zeros. To evaluate the mathematical equations, differentiate
symbolically first and compile the resulting list. That gave
`[-3,1,7,4]`, matching the interpreter and the analytic gradient. It also
matched at (1, 1, 1, 2) and (−1, 0, 1, 2). Keep the original call skipped.

## What the December 16 application rewrite changed

The handoff held the engine at `0e4ab1098` and compared the applications
from `01a5f1992` with the rewrite in `7d796b2e5`. Across all names,
typed coverage rose from 97 of 738 to 100 of 735 and closed coverage
from 195 to 197. Both samples had 181 automatic matches.

On the 732 unchanged call hashes, the rewrite gained `gmul`,
`mixColumn`, `xorshift32` and `mtFirst` (different under CE-3234).
It lost `tanhSinh`, `ctrb` and `rsaKeyFromPrimes`. Verified gains
accounted for 77.08 ms against 385.30 ms lost at the rewrite's weights.
Moving `N` from the sum to each term in `tanhSinh` accounted for
381.90 ms of that loss. The three changed inputs were `addInto`,
`codec` and `feedback`. Only `feedback` gained compilation.
The application files still contained 39 workaround annotations,
including 11 for CE-3346. Those annotations give no direct estimate
of additional compilations.

## Joint opportunities

**For time, try the two sparse matrix changes together. For count,
try the two date proofs.** The search enumerates subsets of the causes
below, counting a function once when all its prerequisites are present.
Ties use the other objective. These are projections for ten remaining
declines with [earlier controls](compile-declines-2026-12-16.md), including
the old `ctrb` source as a control. The weights come from this baseline.
They measure coverage. The experiment did not measure speedup.

| Causes | Most time | Functions | ms | Most functions | Functions | ms |
| ---: | --- | ---: | ---: | --- | ---: | ---: |
| 1 | F | 1 | 77.79 | F | 1 | 77.79 |
| 2 | A + W | 2 | 514.07 | D + R | 3 | 14.36 |
| 3 | A + W + F | 3 | 591.85 | D + R + F | 4 | 92.15 |
| 4 | A + W + B + L | 3 | 790.83 | A + W + D + R | 5 | 528.43 |

- A expands the element alias of `list<Triple>`. W preserves tuple
  layout across indexed writes and whole-list growth. Both are needed
  for `canonicalTriples` and `toCSR`.
- F resolves the force callback in `symplecticEuler`.
- D proves the integer return of `quantitative-finance/dayNumber`.
  R adds the integer day count, reaching `days` and `yearFraction`.
- B and L give `sieve` boolean cells and stable lazy reads.
- Other single causes were inlining the local function in `sylvester`,
  formatting a proven bit in `toBits` and proving the matrix product
  in `ctrb`. The `RuntimeError` branch of `inverseMod` still prevents
  credit for `rsaKeyFromPrimes`.

## Method

Use a scratch copy of `benchmarks/epsil-applications.mts` with
`node --import tsx audit.mts --no-timing --json verdicts.json` for
each compiler. Node 26.13.0, default precision, 18 cores, box lock,
starting loads 1.5 / 2.1 / 2.0 and 3.3 / 2.9 / 2.4. One automatic
and one instrumented JIT-off run per program, no extra warmup or
compiled timing loop. The baseline used a frozen source copy. The two
runs read the same 26 application files. The comparator uses
`1e-9 * max(1, abs(a), abs(b))`.

Count calls from one at entry, including recursive calls. At return,
keep the operands of the selected ordinal in place of the slowest call.
Use the slowest call if that ordinal is absent. Replay the baseline's
actual ordinals on the candidate. Compare SHA-256 of
`JSON.stringify(ce.function(name, ops).json)` before counting any change.
A hash checks the expression only. It does not capture hidden state.

<details>
<summary>Replay ordinals for the 734 counted calls</summary>

Each row starts with the program name. The ordinals follow in ascending
function name order (case-sensitive, Unicode code points). To check
the sample, sort by program then name, and hash the UTF-8 rows
`program<TAB>name<TAB>ordinal<TAB>hash<LF>` without a header. The SHA-256
is `a1d154e46ad8588c5aeb2c14e89748c425e6daa5253b62b8ec9c9b3860700d35`.

```text
bioinformatics 1 1 5 3 1 1 1 1 5 2 1 1 1 3 1 1 3 1 2
chemistry 34 5 8 1 1 10 1 1 1 1 1 3 6 1 20 1 153 4 1 729 6 1 1
circuits-and-control 1 140 13 2 1 1 211 158 568 1 27 1 276 205 1 7 6 3 1 56 114 1 1 1 7 1 1 2 12 2 29 1 5 1 1 1 1 13 42 1 1 1 2 1 1
compression-codecs 1 1 5 4 21 4 4 3 72 1 59 748 19993 1 3 3 10 35 10 2 5 2 1 2 3 6 1
computational-geometry 1 1 1 18 14 1 1 1 1 1 1 1 439 4 12 1 1 1 1 2
data-structures 1 3 16 25 1 1 121 2 5234 1 6 1 2 1 39 1 47 1 160 1 5 38 1 3679 24 36 2 1 288 182 1 4 5 48 6 1 220 35 1 1 135 1 622 32 155 9 1 8 177 5 1 85 43 495 1 15 15 1 5 1 5 38 204 1 1 20 78 20 1 1
graph-algorithms 1 1 995 1 11 92 3 1 1 12 1 2 2 1 128 1 1 1 88 271 416 1 1 1 1 2 1 4 2 1 1 1 1 1 2 1 1 20
hashes-and-ciphers 1 2 1 2 8 31 3 1 1 136 3 46 1 1 9 81 525 1 56 1 1 1
interpolation-quadrature 1 379 1 2 1 1 1 2 24 2 2 1 1 1 1 2 10 1 1 1
linear-algebra 1 4 1 1 3 1 2 4 2 1 2 18 1 1 1 2 1 88 2 1 1 7 5
machine-learning 1 571 42 1 1 1 1 1 1 191 204 11 1 1 8 1 1 32 1 1 1 17 1 34 423
monkey-interpreter 95 968 13 355 99 13 15 254 20 29 3 4 58 17 392 13 262 336 1 3 44 17 4 49 62 61 50 26 17 193 105 446 142 549 7 554 180 4 19 85 17 119 226 65 9 9 20
number-theory 2 3 2 10 1 37 8 7 183 90 1 228 1 2 2 5 61 2 1 1 1 12 8 4 3
ode-solvers 33 6 782 1376 8 176 1 1 2 21 6 1 50 1 1 7 44 3 1 1005 1 3641 2
optimization 1 1 7 1 2 1 377 1 1 1 1 2 1 82 530 77 1 1 1
orbital-mechanics 1 1 1 2 48 1 1 1 1 1 1 1 1 2 3 1 1 1 4 1 5 18 12
pde-and-structures 2 1 1 10 6 1 1 1 3 1 1 5 1 335 1 1 18 1 2 1 115 1 2 1 1 1 116
polynomial-algebra 2 7 4 14 1 107 13 11 2 235 70 96 18 1 13 139 2 92 4 21 408 2 4 15 17 2 3 4 1 285
quantitative-finance 1 1 1 3 1 2 1 3 4 1 52 1 1 1 1 1 1 8 45 1 1
quantum-computing 32 64 1 1 4 1 3 15 17 7 75 1 2 2 1 1 4 1
search-and-puzzles 37 1 1 1 1 2 71 2 1 22 1 1 1 2 3 11 1 15 2 1 1 5 1 2 127 5 1 1 5 5 1 1 1 1 7 42 103
signal-processing 1 1 1 5 1 1 1 5 1 1 1 1 1 2 1 1 1 1 5 1 8
sparse-matrices 5289 1 11 2 1 12 1 3 1 1 1 7 1 2 2 1 1 1 158 22
statistics 1 29 30 1 113 1 2 8 1 1 1 1 1 1 1 2 4 1 1 2 1 1 11 1
symbolic-calculus 35 4 1 2 5 28 3 2 22 72 5 1 1 3 1 224 227 148 2
text-and-data 124 7 1 9 7 2 36 1 3 1 1 1 2 1 103 1 1 2 1 1 1 3 2 6 1 6 1 1 1 1 342 1 1 36 7 16 3 39 3 1 1 3 10 4 8 1 106 2
```

</details>
