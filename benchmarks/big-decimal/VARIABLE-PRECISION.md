# Variable precision and bit-burst evaluation

Compare the [previous kernels](DECIMAL-KERNELS.md) at `1d4ba0923` with
the working tree. Run from the repository root under the shared box lock.

```sh
export BASELINE=1d4ba0923
node benchmarks/big-decimal/decimal-kernels.mjs 21 50 100 200 500 1000 1500 2000 5000
node benchmarks/big-decimal/decimal-kernels.mjs --ln 10000 20000 40000
```

Use the same ES2022 bundles, eight prebuilt inputs, warm caches and
nine interleaved rounds as the previous comparison. Each engine and
precision runs in a fresh process. The regular sweep warms for 16 calls
and calibrates on eight. Each sample targets 12 ms with at least eight
calls. The longer logarithm run warms for four and rotates inputs over
nine single calls. Entries are median microseconds per call, before → after.
The kernel rows exclude conversion and public argument reduction.

Apple M5 Max, 18 cores, Node 26.13.0 (V8 14.6), macOS system
JavaScriptCore and mpmath 1.4.1. Load at lock acquisition and release
was 4.8 / 6.4 / 8.2 and 4.9 / 6.1 / 8.0.

### Public operations

| Engine | Digits | ln | exp | atan | sin | cos |
|---|---:|---:|---:|---:|---:|---:|
| V8 | 21 | 1.67 → 1.69 | 1.32 → 1.31 | 2.36 → 2.34 | 1.52 → 1.54 | 1.53 → 1.53 |
| JSC | 21 | 1.54 → 1.59 | 1.18 → 1.19 | 1.89 → 1.91 | 1.45 → 1.52 | 1.45 → 1.46 |
| V8 | 50 | 2.27 → 2.27 | 1.72 → 1.71 | 4.76 → 4.70 | 2.21 → 2.20 | 2.22 → 2.22 |
| JSC | 50 | 2.19 → 2.09 | 1.53 → 1.53 | 4.00 → 3.89 | 2.40 → 2.35 | 2.23 → 2.28 |
| V8 | 100 | 3.43 → 3.49 | 2.60 → 2.62 | 11.25 → 11.26 | 3.88 → 3.81 | 3.81 → 3.82 |
| JSC | 100 | 3.18 → 3.18 | 2.32 → 2.33 | 9.75 → 9.43 | 3.87 → 3.81 | 3.87 → 3.79 |
| V8 | 200 | 6.90 → 7.00 | 5.43 → 5.51 | 25.82 → 25.28 | 7.83 → 7.92 | 7.88 → 7.55 |
| JSC | 200 | 6.75 → 6.71 | 5.08 → 5.10 | 22.79 → 22.13 | 7.67 → 7.55 | 7.50 → 7.62 |
| V8 | 500 | 26.28 → 26.33 | 21.08 → 21.15 | 52.45 → 47.74 | 32.04 → 28.88 | 31.85 → 29.45 |
| JSC | 500 | 26.45 → 26.45 | 22.14 → 22.31 | 52.72 → 45.80 | 31.84 → 29.33 | 31.91 → 29.90 |
| V8 | 1000 | 77.63 → 71.09 | 82.33 → 79.84 | 219 → 176 | 117 → 101 | 115 → 100 |
| JSC | 1000 | 87.78 → 77.76 | 88.29 → 84.56 | 228 → 181 | 125 → 111 | 122 → 108 |
| V8 | 1500 | 143 → 131 | 163 → 136 | 471 → 356 | 240 → 203 | 241 → 203 |
| JSC | 1500 | 176 → 163 | 203 → 156 | 536 → 422 | 284 → 255 | 289 → 252 |
| V8 | 2000 | 232 → 209 | 284 → 212 | 813 → 612 | 418 → 353 | 415 → 361 |
| JSC | 2000 | 290 → 263 | 358 → 250 | 914 → 696 | 495 → 424 | 494 → 422 |
| V8 | 5000 | 1238 → 969 | 1729 → 869 | 4870 → 3284 | 2396 → 1821 | 2421 → 1812 |
| JSC | 5000 | 1803 → 1504 | 2623 → 1287 | 6300 → 4527 | 3340 → 2688 | 3325 → 2678 |

### Fixed-point kernels and square root control

| Engine | Digits | fpln | fpexp | sqrt | isqrt |
|---|---:|---:|---:|---:|---:|
| V8 | 21 | 1.16 → 1.17 | 0.93 → 0.93 | 0.22 → 0.22 | 0.17 → 0.17 |
| JSC | 21 | 1.15 → 1.14 | 0.89 → 0.89 | 0.17 → 0.18 | 0.12 → 0.13 |
| V8 | 50 | 1.64 → 1.61 | 1.28 → 1.29 | 0.39 → 0.38 | 0.32 → 0.32 |
| JSC | 50 | 1.52 → 1.50 | 1.21 → 1.19 | 0.29 → 0.30 | 0.24 → 0.24 |
| V8 | 100 | 2.63 → 2.58 | 2.05 → 2.03 | 0.64 → 0.63 | 0.55 → 0.54 |
| JSC | 100 | 2.37 → 2.38 | 1.82 → 1.81 | 0.50 → 0.49 | 0.40 → 0.40 |
| V8 | 200 | 5.65 → 5.61 | 4.47 → 4.48 | 1.11 → 1.12 | 0.91 → 0.92 |
| JSC | 200 | 5.45 → 5.45 | 4.40 → 4.35 | 0.95 → 0.98 | 0.77 → 0.77 |
| V8 | 500 | 22.70 → 22.72 | 18.63 → 18.71 | 2.83 → 2.83 | 2.35 → 2.36 |
| JSC | 500 | 22.45 → 22.88 | 19.71 → 20.00 | 2.58 → 2.59 | 2.10 → 2.10 |
| V8 | 1000 | 66.25 → 60.40 | 71.48 → 71.45 | 8.13 → 8.11 | 6.34 → 6.41 |
| JSC | 1000 | 76.55 → 66.63 | 76.87 → 76.11 | 7.95 → 7.86 | 6.43 → 6.38 |
| V8 | 1500 | 127 → 116 | 151 → 122 | 14.93 → 14.95 | 12.47 → 12.44 |
| JSC | 1500 | 156 → 146 | 192 → 140 | 16.19 → 15.73 | 12.33 → 12.27 |
| V8 | 2000 | 211 → 189 | 265 → 192 | 23.98 → 24.14 | 19.55 → 19.50 |
| JSC | 2000 | 260 → 231 | 333 → 226 | 25.91 → 26.00 | 20.07 → 20.00 |
| V8 | 5000 | 1165 → 886 | 1678 → 816 | 84.78 → 84.47 | 66.42 → 66.96 |
| JSC | 5000 | 1642 → 1341 | 2525 → 1172 | 145 → 145 | 112 → 112 |

### Long logarithms

| Engine | Digits | ln | fpln |
|---|---:|---:|---:|
| V8 | 10000 | 4261 → 3155 | 4076 → 2951 |
| JSC | 10000 | 8060 → 6480 | 7460 → 5780 |
| V8 | 20000 | 15885 → 11280 | 15242 → 10705 |
| JSC | 20000 | 36780 → 27440 | 34300 → 25080 |
| V8 | 40000 | 43048 → 31999 | 41555 → 30629 |
| JSC | 40000 | 176400 → 127120 | 167660 → 117940 |

## Common precisions

Repeat the regular command with `21 50 100 200` twice, plus two runs
with the module order reversed in the cell invocation. Load went from
7.2 / 6.9 / 7.9 to 5.5 / 6.5 / 7.7. Across those four fresh processes
per precision and engine, median time changes for public exp ranged
from −0.5% to +1.5%. The largest apparent slowdown was public ln on
V8 at 50 digits (+3.5%, individual changes −1.2% to +5.5%). Its
fixed-point kernel measured +0.3%. These small differences are
inconclusive. The 21–200 digit cases retain the original algorithms.

## Algorithm choices

For a block beginning at term k in a polynomial in z, the remaining
Horner steps multiply its error by z^k. For |z| below 2^-s we can drop
ks low bits from the power table in this block. Multiplying the previous
sum by a power at the current scale requires shifting by the **previous**
precision. The final block recovers the full scale.

Sine and cosine share one table and get extra attenuation from the
factorial denominators. For atan and the logarithm's atanh correction,
set s to one less than the bound from squaring the argument. Otherwise
errors can accumulate when the argument approaches a power of two from
below. At 33,200 bits just below 1/16, an early prototype missed atan
by 39 binary grid units. Retaining that bit per term reduced the error
to one unit or less. Shorter blocks help because each power in the
table still costs a full-width product while most Horner steps get
cheaper. The odd series uses 0.6 times the old width before rounding
up to a multiple of four.

For exp, a temporary kernel sweep compared cheaper Taylor blocks with
a product of exponentials of short binary fractions. The latter reuses
the logarithm seed's binary splitting on each fraction. On eight inputs
of alternating sign and magnitude below one at 5,000 digits, the existing
kernel, variable precision Taylor (0.23√bits halvings, 0.7√degree block
width), and bit-burst (eight halvings, 32 initial bits) took 1,561 / 1,167 /
765 µs on V8 and 2,415 / 1,822 / 1,118 µs on JSC. At 500 digits the same
bit-burst prototype took 27 / 28 µs against 18 / 20 µs. These exploratory
medians used seven rotating rounds after eight correctness calls and
eight calibration calls, in separate engine processes per precision.
Load at lock acquisition and release was 3.4 / 7.7 / 9.5 and 4.0 / 7.2 / 9.3.

With inputs up to 36/13 in magnitude, twelve halvings and a 48-bit
initial denominator exponent gave 826 / 1,150 µs at 5,000 digits
against 1,729 / 2,453 µs. At 1,000 digits that choice gave 69 / 72
against 74 / 77, and at 1,500 digits 125 / 140 against 151 / 177.
Use it from 5,000 working bits (roughly 1,500 decimal digits) to share
the squaring code with the logarithm seed. Above 200,000 bits use
the old kernel to limit intermediate growth on JSC. The upper bound
is conservative. It is not a measured speed crossover.

## Tiny exponentials

The main tables precede a final dispatch guard. Retain the old Taylor
path when the magnitude is below 2^-36, so the first 48-bit chunk after
twelve halvings would be empty for the absolute value. At 1,500 digits
on inputs between 5/13 and 12/13 times 2^-36 with alternating signs,
baseline / unguarded / guarded medians were 73 / 80 / 72 µs on V8 and
84 / 98 / 86 µs on JSC. At 5,000 digits the same cutoff forgoes some
speed on these inputs (1,038 / 596 / 1,033 and 1,500 / 950 / 1,465).
At ±1 unit on the 5,000-digit binary grid, the times were 0.52 / 360 /
0.55 and 0.74 / 671 / 0.77. The guard avoids computing twelve full
squarings for a series that can finish in one term.

The temporary sweep used the seven-round protocol above with bounded
calibration. A first attempt with an unresolved timer interval was
discarded. Repeating the public command with `1000 1500 5000` after
the guard gave 5,000-digit exp at 1,710 → 864 µs on V8 and 2,563 →
1,261 µs on JSC. Load at lock acquisition and release for these checks
was 5.8 / 11.4 / 11.4 and 5.6 / 10.6 / 11.1.

## Correctness

The harness checks all public outputs against mpmath at 100 extra
decimal digits before and after timing. A separate comparison on each
engine at 200 extra binary bits covered 370 fixed-point results per
revision, including both signs, single-bit tails, inputs adjacent to
powers of two and both sides of the dispatch thresholds up to 200,001
bits. Maximum absolute errors in units of the binary grid were the same
for each revision, 2 for exp, 1 for atan, sine and cosine, and 16 for
logarithm. These are sampled errors, not guarantees of correct rounding.

A further 140 public cases per engine and revision used 260 extra
decimal digits, at 500 to 10,000 digits. They included inputs near one,
multiples of ln(10) and π, the atan halving boundary, and inverse images
of points 0.00001 decimal ULP either side of a rounding midpoint.
Both revisions missed the same 28 cases by one ULP, all just below the
midpoint for ln, atan, sin and cos. The shared conversion rounds twice
(CE-3384). Truncating its first step in a separate control resolved those
28 discrepancies but broke an exact cube-root tie. This change leaves
conversion alone.

## CE-3384 follow-up — rounding once

The correction after `ba9caf3fc` truncates the magnitude before the
final decimal rounding. Cube roots now use the integer cube root of
eight times the scaled radicand, retaining the half-unit bit exactly.
All 140 public cases above matched mpmath on both engines, including
the 28 previous misses. Separate checks compared 2,848 cube roots and
2,560 conversions per engine with exact integer midpoint inequalities
through 5,000 digits. All passed.

The command was `BASELINE=ba9caf3fc node /tmp/ce3384/bench.mjs`.
This was a temporary copy of `decimal-kernels.mjs` with three changes
to the measured routes and fixtures. Add `cbrt` to the Python operation
list after `sqrt`, re-export `fromFixedPoint` from `./transcendentals`
in the bundle and add the route `i => m.fromFixedPoint(fp[i], bits, p)`
before `fpln`. The same machine, runtimes and regular sampling procedure
as above were used. Load went from 8.4 / 9.4 / 10.6 to 8.4 / 9.2 / 10.5.
The conversion column measures the binary-to-decimal step alone on
prebuilt inputs. Cube root now bypasses it entirely.

| Digits | V8 cbrt (µs) | JSC cbrt (µs) | V8 conversion (µs) | JSC conversion (µs) |
|---:|---:|---:|---:|---:|
| 21 | 1.083 → 0.307 | 0.871 → 0.234 | 0.189 → 0.159 | 0.181 → 0.155 |
| 50 | 1.794 → 0.672 | 1.221 → 0.500 | 0.229 → 0.203 | 0.245 → 0.193 |
| 100 | 2.776 → 1.040 | 2.125 → 0.825 | 0.316 → 0.276 | 0.314 → 0.282 |
| 200 | 6.733 → 1.832 | 5.800 → 1.542 | 0.519 → 0.448 | 0.542 → 0.460 |
| 500 | 36.902 → 5.432 | 34.779 → 4.913 | 1.240 → 1.061 | 1.321 → 1.144 |
| 1000 | 104.040 → 15.329 | 138.958 → 16.599 | 2.909 → 2.609 | 3.392 → 3.003 |
| 5000 | 1146.693 → 161.481 | 3490.000 → 316.000 | 26.468 → 24.458 | 36.977 → 34.756 |

The first 1,000-digit JSC run measured exp at 85.97 → 95.14 µs.
Four additional processes per engine at that precision, two reversing
module order, did not reproduce the slowdown. The median of their
medians was 81.25 → 81.78 µs on JSC and 78.84 → 78.98 µs on V8.
The conversion alone took 3.10 → 2.62 and 2.89 → 2.44 µs respectively.
Load went from 6.6 / 8.2 / 10.0 to 5.6 / 7.9 / 9.8.
