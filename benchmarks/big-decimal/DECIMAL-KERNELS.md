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
