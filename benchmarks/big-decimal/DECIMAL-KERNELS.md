# BigDecimal kernel measurements

Baseline `c19fb710c` and the working tree, Apple M5 Max (18 cores), Node
26.13.0 (V8 14.6), macOS system JavaScriptCore, mpmath 1.4.1. Run from the
repository root under the shared box lock.

```sh
node benchmarks/big-decimal/decimal-kernels.mjs > /tmp/decimal-kernels.json
```

The harness follows the fresh-process and prebuilt input conventions of
`ops-bench.mjs`. Each engine and precision gets a new process containing
both revisions bundled by esbuild for ES2022. The eight deterministic
p-digit inputs in [1,4) match the WASM experiment. Python checks use
100 extra decimal digits and round the scaled result to an integer.
Each public operation must agree exactly before and after timing.
The integer root must satisfy the floor inequalities.

Each route warms for 16 calls and calibrates on eight. The median covers
nine rounds of 8 to 65,536 calls targeting 12 ms per sample, rotating
the starting route. Caches are warm. Parsing, compilation and reference
generation are outside the timer. A public call includes range reduction,
conversion and normalization. Kernel rows start with scaled integers.
For the integer root this measures floor on a precomputed decimal
radicand. For logarithm and exponential the kernel inputs use a common
binary scale of ceil((p + 21) log₂ 10) + 16 bits. These controls do not
reconstruct every public guard or reduction, so subtracting timings does
not give an exact conversion cost.

## Final measurements

One-minute load was 7.2 at acquisition and 5.9 at release. No Jest
runner or workers were present when timing started. Each pair gives
baseline → working tree in µs. The public checks covered 336 results
per revision per engine.

### Public operations

| Engine | Digits | sqrt | ln | exp | atan |
|---|---:|---:|---:|---:|---:|
| V8 | 21 | 0.86 → 0.22 | 1.73 → 1.70 | 1.37 → 1.30 | 2.42 → 2.34 |
| V8 | 50 | 1.11 → 0.37 | 2.25 → 2.21 | 1.72 → 1.68 | 4.96 → 4.68 |
| V8 | 100 | 1.85 → 0.62 | 3.42 → 3.29 | 2.64 → 2.58 | 11.29 → 10.92 |
| V8 | 200 | 4.03 → 1.10 | 6.93 → 6.87 | 5.38 → 5.29 | 26.06 → 24.93 |
| V8 | 500 | 12.91 → 2.93 | 29.49 → 30.07 | 21.53 → 21.74 | 77.78 → 54.35 |
| V8 | 1000 | 38.58 → 8.14 | 114.02 → 97.38 | 86.91 → 81.28 | 287.91 → 216.60 |
| V8 | 5000 | 303.99 → 80.05 | 3771.51 → 2076.36 | 2051.98 → 1638.26 | 5210.31 → 4638.43 |
| JSC | 21 | 0.59 → 0.17 | 1.55 → 1.49 | 1.18 → 1.15 | 1.92 → 1.88 |
| JSC | 50 | 0.82 → 0.29 | 1.99 → 2.00 | 1.49 → 1.45 | 4.05 → 3.81 |
| JSC | 100 | 1.33 → 0.48 | 3.14 → 3.11 | 2.31 → 2.30 | 9.65 → 9.27 |
| JSC | 200 | 3.43 → 0.99 | 7.05 → 6.90 | 5.25 → 5.30 | 23.62 → 23.37 |
| JSC | 500 | 11.35 → 2.67 | 31.71 → 31.56 | 22.39 → 22.41 | 73.61 → 53.53 |
| JSC | 1000 | 35.07 → 7.38 | 130.91 → 109.46 | 97.19 → 79.67 | 272.50 → 212.92 |
| JSC | 5000 | 694.17 → 137.50 | 5952.50 → 3552.50 | 3447.50 → 2530.00 | 7467.50 → 6005.00 |

### Trigonometry and kernel controls

| Engine | Digits | sin | cos | isqrt | fpln | fpexp |
|---|---:|---:|---:|---:|---:|---:|
| V8 | 21 | 1.54 → 1.53 | 1.53 → 1.50 | 0.32 → 0.17 | 1.16 → 1.19 | 0.93 → 0.93 |
| V8 | 50 | 2.18 → 2.16 | 2.18 → 2.18 | 0.57 → 0.32 | 1.62 → 1.58 | 1.30 → 1.28 |
| V8 | 100 | 4.01 → 3.86 | 3.88 → 3.84 | 1.03 → 0.53 | 2.56 → 2.54 | 2.02 → 2.02 |
| V8 | 200 | 7.75 → 7.43 | 7.53 → 7.41 | 2.18 → 0.90 | 5.62 → 5.53 | 4.41 → 4.41 |
| V8 | 500 | 31.99 → 33.76 | 32.06 → 32.56 | 6.93 → 2.40 | 25.52 → 25.64 | 18.75 → 18.78 |
| V8 | 1000 | 116.06 → 116.61 | 114.46 → 117.39 | 20.95 → 6.40 | 104.38 → 87.90 | 78.97 → 72.16 |
| V8 | 5000 | 2285.10 → 2280.56 | 2306.90 → 2283.76 | 165.07 → 63.64 | 3693.72 → 2008.17 | 2022.35 → 1608.53 |
| JSC | 21 | 1.50 → 1.38 | 1.43 → 1.41 | 0.21 → 0.12 | 1.11 → 1.08 | 0.87 → 0.87 |
| JSC | 50 | 2.17 → 2.20 | 2.16 → 2.20 | 0.36 → 0.23 | 1.39 → 1.43 | 1.13 → 1.12 |
| JSC | 100 | 3.83 → 3.93 | 3.74 → 3.84 | 0.74 → 0.40 | 2.42 → 2.33 | 1.81 → 1.82 |
| JSC | 200 | 7.93 → 7.98 | 8.02 → 7.71 | 1.71 → 0.77 | 5.60 → 5.66 | 4.38 → 4.37 |
| JSC | 500 | 33.60 → 33.18 | 32.57 → 32.31 | 5.60 → 2.15 | 27.50 → 27.34 | 20.71 → 19.73 |
| JSC | 1000 | 119.38 → 116.14 | 120.96 → 117.05 | 18.02 → 5.76 | 121.73 → 101.67 | 87.50 → 72.08 |
| JSC | 5000 | 3250.00 → 3212.50 | 3230.00 → 3200.00 | 376.25 → 105.83 | 5760.00 → 3367.50 | 3375.00 → 2467.50 |

At 1,000 digits the complete square root improved by 4.7× on both
engines. At 5,000 digits logarithm improved by 1.82× on V8 and 1.68×
on JSC. These numbers still exceed the WASM experiment's MPFR times
of 1,143 and 1,238 µs. That comparison is across runs. Arctangent
benefits from cheaper roots in its half-angle reduction. Sine and
cosine already share argument reduction and a paired kernel. Their
code is unchanged.

## Why the changes help

For a positive normalized input s × 10^e, write e = 2h + r with r in
{0,1}. Set t = ceil((digits(s) + r)/2) − p. The significant digits are
the rounded root of s × 10^(r−2t), with exponent h + t. The shift depends
only on precision, coefficient width and parity. For a negative shift,
the integer part of twice the root determines half-up rounding exactly.
A positive discarded fraction makes the ceiling strict. Half-integer
powers have a separate ties-to-even rule and may operate on unnormalized
bounds.

The integer kernel recursively approximates the root of the high bits.
Each level needs one division by the short approximation. Only the last
level squares the result to correct it. This also benefits binary roots
inside arctangent and AGM. [GMP's square-root algorithm](https://gmplib.org/manual/Square-Root-Algorithm)
instead propagates a remainder across limb blocks. JavaScript BigInt
provides shifts and division directly and has no limb interface.

At 5,000 digits the baseline logarithm runs one exponential followed by
roughly 160 odd terms in the atanh correction. Its direct series multiplies
by the squared ratio at every step. Rectangular splitting reuses a power
table and evaluates blocks by Horner's rule. The series shares arctangent's
four-term common denominators, reversing the signs of odd powers in the
table. A zero decimal exponent also avoids a cold ln(10) calculation.
The existing highest-precision caches for ln(10), ln(2) and π continue
to serve lower precisions by shifting.

[MPFR's algorithm notes, §4.5](https://www.mpfr.org/algorithms.pdf#page=19)
derive an AGM logarithm. [mpmath](https://github.com/mpmath/mpmath/blob/master/mpmath/libmp/libelefun.py)
uses cached Taylor reduction and AGM, with special handling near one.
[Arb in FLINT](https://github.com/flintlib/flint/blob/main/doc/src/arb/index.md)
describes table reduction, rectangular splitting, Newton iteration and
bit-burst exponential evaluation. Here AGM operates on integers as wide
as 1.5 times the working precision before multiplication. Multiple
exponentials for Newton, new reduction tables and binary splitting of
general full-width arguments would need separate evidence. No external
implementation code or new runtime dependency is used.

## Exploratory checks

An initial locked sweep (one-minute load 6.4 to 5.9) exposed the two log
algorithms separately in temporary bundles. With the new roots and blocked
correction, using the original exponential schedule, these are warm kernel
medians in µs. The seed column times the one exponential alone.

| Engine | Digits | Baseline log | Seed exp | Direct log | AGM log |
|---|---:|---:|---:|---:|---:|
| V8 | 1,000 | 103 | 70 | 97 | 317 |
| JSC | 1,000 | 118 | 86 | 111 | 311 |
| V8 | 5,000 | 3,770 | 1,840 | 2,481 | 4,054 |
| JSC | 5,000 | 5,803 | 3,345 | 4,333 | 7,495 |
| V8 | 8,000 | 11,102 | 4,594 | 6,391 | 8,016 |
| JSC | 8,000 | 19,455 | 10,228 | 12,843 | 19,348 |
| V8 | 12,500 | 34,997 | 11,436 | 16,013 | 15,678 |
| JSC | 12,500 | 146,773 | 28,913 | 37,205 | 47,830 |

A separate correctness sweep checked 5,768 inputs in all three square-root
rounding modes on each engine. Python integer square root and exact squared
midpoints supplied the oracle. It covered 1 to 12,500 digits, exponents
around ±10¹², squares, ties and neighbors. Another 228 checks per engine
used mpmath with 350 extra digits, including logarithms near one, large
decimal exponents, arguments close to π/2 and large multiples of π.
For cos(10⁻⁵⁰) at 100 digits the formatter gave the lower neighbor.
The positive fourth-order term places the value above the midpoint by
about 4.17 × 10⁻²⁰². Rounding the high-precision number directly confirmed
the engine result of 1.

### Exponential schedule and accuracy

A second locked sweep (load 5.4 to 5.1) tried reduction depths of
0.70, 0.50, 0.35, 0.25, 0.18 and 0.12 times √bits. Seven rotating
rounds measured both full mantissas and the short logarithm seeds. At
100 digits, moving from 0.70 to 0.35 slowed the full-input kernel from
2.08 to 2.52 µs on V8 and 1.93 to 2.32 µs on JSC. At 5,000 digits the
same change cut it from 2,076 to 1,652 µs and 3,405 to 2,508 µs.
The selected depth of 0.35 at 3,000 bits and above also worked well at
1,000 digits. A third regime near 0.25 saved little on V8. The guard
still scales with the number of squarings. The AGM threshold remains at
40,000 bits pending measurements farther beyond the crossover.

A kernel check used 12 independent random arguments per precision at
2,047, 2,048, 2,999, 3,000, 3,001, 3,402, 6,728, 16,696, 39,999 and
40,000 bits, with mpmath at 200 extra bits. Both engines had the same
maximum absolute differences in units of the internal binary grid.
Exponential stayed within one unit. Direct log went from 391 to 26
units and AGM stayed at 9,938. These are internal errors before the
public guard of over 80 bits. The samples do not establish universal
correct rounding for transcendental functions.

### Repeat at common precisions

Repeating the command with arguments `500 200 100 50 21` under the lock
(load 6.6 to 5.5) reversed the apparent 500-digit V8 sine slowdown.
The repeat was 32.67 → 31.92 µs. At that precision V8 public log was
1.6–2.0% slower and exp 1.0–3.0% slower in the two runs, while their
kernel medians moved by about 1% or less. The high-precision branches
are inactive there. Treat small differences as unresolved. At 21–200
digits the repeat showed faster roots throughout and no consistent
slowdown in exp or log across the range.

## Follow-up experiment on logarithms

This comparison starts at `e4c15a5ad`, which already includes the faster
integer root, blocked atanh correction and tuned exponential above. Same
machine, runtimes, fixture seed and reference precision. Run from the
repository root under the box lock.

```sh
BASELINE=e4c15a5ad node benchmarks/big-decimal/decimal-kernels.mjs --ln 21 50 100 200 395 396 500 1000 5000 10000 12500 20000 40000
BASELINE=e4c15a5ad node benchmarks/big-decimal/decimal-kernels.mjs --ln 500 200 100 50 21
```

One-minute load was 4.3 on acquisition and 3.8 on release. At 10,000
digits and above, the log-only harness warms for four calls and uses
nine single-call samples per route, rotating the input. Below 10,000
digits the original sampling protocol applies. Median µs per call,
baseline → candidate. The kernel gets the scaled mantissa. Public calls
also handle decimal conversion, range reduction and final rounding.

| Digits | V8 ln | V8 kernel | JSC ln | JSC kernel |
|---:|---:|---:|---:|---:|
| 21 | 1.75 → 1.88 | 1.19 → 1.19 | 1.76 → 1.58 | 1.29 → 1.09 |
| 50 | 2.28 → 2.19 | 1.63 → 1.60 | 2.01 → 2.03 | 1.48 → 1.41 |
| 100 | 3.52 → 3.52 | 2.59 → 2.56 | 3.08 → 3.04 | 2.27 → 2.39 |
| 200 | 7.05 → 7.01 | 5.64 → 5.69 | 6.47 → 6.60 | 5.17 → 5.12 |
| 395 | 18.98 → 18.90 | 16.64 → 16.52 | 19.57 → 18.44 | 16.93 → 16.98 |
| 396 | 19.50 → 18.70 | 16.52 → 15.98 | 20.32 → 18.69 | 17.30 → 15.60 |
| 500 | 28.40 → 26.11 | 24.92 → 22.03 | 29.41 → 25.06 | 25.70 → 21.55 |
| 1000 | 93.41 → 72.40 | 84.74 → 63.27 | 108.75 → 74.71 | 96.35 → 64.87 |
| 5000 | 2050.32 → 1173.84 | 1984.32 → 1097.15 | 3480.00 → 1727.50 | 3342.50 → 1547.50 |
| 10000 | 7805.33 → 4275.67 | 7627.71 → 4051.87 | 17480.00 → 7780.00 | 16840.00 → 7180.00 |
| 12500 | 15630.54 → 6456.67 | 15409.29 → 6118.96 | 48280.00 → 12480.00 | 47680.00 → 11280.00 |
| 20000 | 32377.42 → 15165.79 | 31729.38 → 14589.71 | 130320.00 → 35380.00 | 128440.00 → 32940.00 |
| 40000 | 87521.29 → 40834.21 | 86434.13 → 39335.92 | 552700.00 → 170400.00 | 544160.00 → 163380.00 |

### Seed exponential

The estimate y has a denominator of 2^52. Divide by 2^12, evaluate
the series for exp(a / 2^64) by binary splitting and square twelve
times. A subtree needs only a small factorial product and the integer
numerator of its partial sum. Equal-length subtrees reuse powers of a.
The only general division comes after combining the tree. This exploits
the short seed specifically. A general exponential has a much wider
numerator.

A locked exploratory sweep (load 3.4 to 3.0) varied the number of
halvings and compared binary splitting with fixed-size blocks. On eight
inputs 1 + k/7 for k from 3 through 10, seven rotating rounds at 5,000
digits gave 1,342 → 425 µs for the seed alone on V8 and 2,475 → 639 µs
on JSC with eight halvings. Blocks of 32 took 491 and 551 µs respectively.
Sixteen halvings with binary splitting took 428 and 680 µs. Twelve keeps
the denominator shift a multiple of 64 between those choices. At 100
digits even the best specialized variants were slower. The production
cutoff of 1,400 working bits falls between 395 and 396 requested digits
for ln(7). The end-to-end table uses the selected schedule.

### AGM and constant initialization

The first AGM operand grows to about 1.5 times the working width. As
the smaller operand grows, divide both by the same power of two before
the next step. The lower bound on the smaller operand determines how
many bits can be removed without losing the requested precision. Once
the next two means differ by less than one grid unit, the arithmetic
mean alone suffices.

The following warm kernel comparison uses temporary exports of both
algorithms, five rotating single calls after two warmups per route and
a separate process per engine and precision (load 7.7 to 5.3). Times
are in milliseconds. A separate preliminary run followed a full suite
at high load and was excluded from the crossover decision.

| Digits | V8 direct | V8 AGM | JSC direct | JSC AGM |
|---:|---:|---:|---:|---:|
| 10,000 | 4.27 | 5.87 | 7.58 | 14.20 |
| 20,000 | 14.94 | 17.87 | 33.56 | 56.96 |
| 40,000 | 40.38 | 46.67 | 165.88 | 239.82 |
| 50,000 | 58.54 | 66.44 | 281.56 | 384.20 |
| 65,000 | 92.84 | 102.45 | 515.00 | 666.90 |
| 80,000 | 127.08 | 129.35 | 840.46 | 1,007.20 |
| 100,000 | 185.41 | 184.14 | — | — |
| 150,000 | 376.84 | 321.79 | — | — |

V8 crosses near 100,000 digits. JSC still favors direct correction at
80,000. At higher precision the exact polynomial approaches the JSC
BigInt size limit, so the common switch is at 270,000 working bits
(81,252 digits for ln(7)). JSC comparisons above 80,000 were omitted.
The crossover is machine-dependent.

For ln(2), the old single rational sum overflows the JSC BigInt limit
on the final numerator shift at 50,000 digits. Blocks of 4,096 terms
avoid that intermediate. At 40,000 digits the uncached constant went
from 23.98 to 17.71 ms on V8 and 134.76 to 51.16 ms on JSC. At 50,000
the blocked calculation took 25.28 and 81.32 ms. No speed ratio is
reported for the failing baseline. This extends the observed working
range. The host's maximum integer size still applies.

### Correctness checks

The public harness required exact agreement with mpmath before and
after timing. A separate sweep checked 131 public results on each
engine against mpmath with at least 300 extra digits. Cases included
near-one cancellation, exponents near ±10¹² and both sides of the new
AGM switch through 82,000 digits. In a direct JSC reproduction,
`new BigDecimal(7).ln(50000)` threw a RangeError on the baseline and
returned the expected exponent and final 40 digits on the candidate.

For 247 seed exponentials at 1,400–167,000 bits the rounded reference
matched exactly on both engines. Across 75 arguments forced through
each log algorithm the largest errors were 18 units for direct and
55,759 units for AGM on the internal binary grid. The ln(2) calculation
was within one unit. These checks used 180 extra reference bits. The
public guard absorbs those errors in the tested cases.

### Low-precision controls

In five fresh 21-digit V8 processes the median of the public log medians
was 1.869 → 1.974 µs. Two copies of the baseline measured 1.809 → 1.920 µs.
Reversing the route order made the candidate faster (baseline 1.937,
candidate 1.785 µs). The order effect is large enough to explain the
apparent regression. Treat these small differences as inconclusive.
The extra controls ran under the lock at load 3.0 to 3.4.

The full six-operation sweep with `BASELINE=e4c15a5ad` (load 2.4 to 3.9)
measured 21-digit log at 1.68 → 1.67 µs on V8 and 1.50 → 1.49 µs on JSC.
At 5,000 digits public exp was 1,664 → 1,652 µs on V8 and 2,568 → 2,648 µs
on JSC. The corresponding kernel medians were 1,615 → 1,609 and
2,498 → 2,488 µs. The general exponential shares a degree calculation
with the new code and keeps its existing reduction schedule.
