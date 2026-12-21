# BigDecimal

Arbitrary-precision decimal arithmetic for TypeScript, backed by native
`bigint`.

Built as a replacement for [decimal.js](https://github.com/MikeMcl/decimal.js/)
in the Compute Engine, with the goal of being faster while matching or exceeding
its accuracy.

## Representation

A value is stored as:

```
value = significand * 10^exponent
```

where `significand` is a `bigint` and `exponent` is a `number`.

Values are always **normalized**: trailing zeros in the significand are stripped
and the exponent adjusted. This means equal values have identical
`(significand, exponent)` pairs, which enables O(1) equality checks.

Special values use sentinel exponents:

| Value     | significand | exponent   |
| --------- | ----------- | ---------- |
| NaN       | `0n`        | `NaN`      |
| +Infinity | `1n`        | `Infinity` |
| -Infinity | `-1n`       | `Infinity` |

## Module Structure

| File                 | Purpose                                                                                                                                                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `big-decimal.ts`     | Core class: construction, arithmetic, comparison, conversion, formatting, directed-rounding `divToward`/`sqrtToward`                                                                                                                           |
| `transcendentals.ts` | `sqrt`, `cbrt`, `nthRoot`, `exp`, `expm1`, `ln`, `log`, `log2`, `log1p`, `sin`, `cos`, `tan`, `atan`, `asin`, `acos`, `atan2`, `sinh`, `cosh`, `tanh`, `asinh`, `acosh`, `atanh` -- attached to `BigDecimal.prototype` via declaration merging |
| `utils.ts`           | Fixed-point bigint primitives (`fpsqrt`, `fpexp`, `fpln` [direct correction + AGM], `fpsincos`, `fpatan`), `pow10` cache, `bigintDigits`/`bitLength`, `bigintSqrt`, Chudnovsky π / binary-split ln 2, PI table (2370 digits)                   |
| `index.ts`           | Barrel export; imports `transcendentals.ts` for side effects                                                                                                                                                                                   |

## Precision Model

An operation that takes an optional final `prec` argument uses it for that call.
Omit it to use `BigDecimal.precision`, which defaults to 50 significant decimal
digits. Precision belongs to the operation. The same value can be used in
calculations at different precisions, and rounding an intermediate discards
digits that a later call at higher precision cannot recover.

```ts
const one = new BigDecimal(1);
one.div(7, 6).toString();  // "0.142857"
one.div(7, 12).toString(); // "0.142857142857"
```

| Operation                              | How precision affects the result                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mul`, `neg`, `abs`, `mod`             | Preserve the exact finite result where defined. The remainder uses integer arithmetic.                                                                      |
| `add`, `sub`                           | Preserve all digits up to the exponent-gap limit described below.                                                                                           |
| `mulBounded`                           | Retains up to `2 * prec + 20` significant digits to limit growth over repeated products.                                                                    |
| `div`, `pow`, transcendental functions | Use the requested significant-digit precision. Intermediate calculations can carry additional guard digits, for example when evaluating a cosine near zero. |
| `divToward`, `sqrtToward`              | Return the floor or ceiling at the requested significant-digit precision, according to the direction argument.                                              |
| `toPrecision(n)`                       | Rounds a value to at most `n` significant digits, with ties rounded to even.                                                                                |

**Constants.** `BigDecimal.eulerGamma(prec)` returns γ at the requested
precision. `BigDecimal.pi(prec)` returns π with four extra significant digits
for intermediate calculations. Use `toPrecision(prec)` for a final result.

```ts
BigDecimal.pi(6).toString();                // "3.141592654"
BigDecimal.pi(6).toPrecision(6).toString(); // "3.14159"
```

**Widely separated operands.** If the smaller operand lies more than
`maxAlignedGap(prec)` digits below the last digit of the larger one, exact
addition would allocate a significand as wide as the gap. Beyond that limit (at
least one million digits), `add` and `sub` use the bounded sum. They keep the
sign of the smaller operand and place a single digit `1` at
`max(10_000, 4 * prec + 100)` places below the larger operand’s last digit.
Later cancellation can expose the approximation. At 50 digits,
`(1 + 10^(−1000002)) − 1` gives `1e-10000` with BigDecimal operations. The
engine uses exact rationals for this exact-arithmetic case.

## Algorithms

### Fixed-point kernel

The transcendental kernels use a **base-2 fixed-point bigint** representation:
`fp / 2^bits`. Scaling by the radix is then a bit-shift (`>> bits` / `<< bits`)
rather than a division by `10^p`, which is the dominant cost in the
Taylor/Newton inner loops — 2–4× faster at identical accuracy (see the kernel
header in `utils.ts` and ROADMAP item 17.1). The fixed-point grid also avoids
repeated normalization and `BigDecimal` object allocation in inner loops. The
`toFixedPoint` / `fromFixedPoint` helpers in `transcendentals.ts` convert
decimal↔binary at the boundary. On the way back, truncate the magnitude with at
least one extra decimal digit, then round once to the requested precision with
ties away from zero. This rounds the binary approximation, whose accuracy still
depends on the kernel's guard bits.

### Square root

For a result with decimal exponent d, scale the radicand by 10^(-2d). An integer
square root then gives the significant digits directly. For a fractional
radicand R, taking the integer root of floor(4R) retains the half-unit bit. The
ordinary square root rounds to nearest with ties up. Directed roots round
outward and keep exact results unchanged.

The integer kernel takes a floating-point seed from at most 96 bits, then
approximately doubles the root width per Heron step. One final square selects
the requested rounding. Binary fixed-point callers share this kernel.

### Cube root

Scale the magnitude by 10^(-3d) for result exponent d. For this scaled radicand
R, the integer cube root of floor(8R) is floor(2∛R). Its low bit decides whether
to round up, even for an exact midpoint. Restore the sign after rounding, so
ties go away from zero. The integer kernel starts with at most 126 bits of the
radicand and roughly doubles the width per Newton step. One final cube
comparison gives the exact integer root.

### Exponential

The fixed-point kernel halves the argument to shorten the Taylor series, then
recovers the exponential by repeated squaring. Below 224 bits it evaluates the
terms in order. At higher precision it groups the terms into blocks, reuses
powers of the reduced argument across blocks, and combines each block using a
common factorial denominator. This rectangular splitting reduces the number of
full-width bigint multiplications.

From 5,000 through 200,000 working bits, the reduced exponential uses bit-burst
evaluation for magnitudes in [2^-36, 4). Smaller arguments already have a short
Taylor series. Divide the argument by 2^12 and split it into successive binary
fractions ending at bits 48, 96, 192, and so on. Each fraction has roughly twice
as many bits as the preceding one but requires about half as many Taylor terms.
Binary splitting evaluates each polynomial with one division. Multiply the
exponentials and square twelve times. The upper cutoff limits the size of exact
intermediates.

### Natural logarithm

Split x into a decimal mantissa m and a power of ten. For m in [1, 10), a
floating-point estimate y leaves a small correction
`ln(m) − y = 2 atanh((m exp(−y) − 1)/(m exp(−y) + 1))`. At 1,400 working bits
and above, the exponential uses the short binary fraction y directly. Twelve
halvings put its denominator at 2^64. Binary splitting sums the Taylor
polynomial with one division, then twelve squarings restore the original scale.
Short atanh series accumulate directly. Longer series share rectangular
splitting with arctangent.

At 270,000 working bits the kernel switches to the arithmetic-geometric mean.
Both means are rescaled together as the smaller one grows, keeping the operands
near the requested precision. The cached ln(2) comes from a table or binary
splitting in blocks of 4,096 terms. The working precision includes extra digits
for cancellation near one.
[Measurements and trade-offs](../../benchmarks/big-decimal/DECIMAL-KERNELS.md)

### Sine / Cosine

Computed simultaneously via `fpsincos`:

1. **Range reduction**: mod 2pi (extended precision for large arguments)
2. **Quadrant reduction**: fold to `[0, pi/2]` with sign tracking
3. **Argument halving**: `k ~ 0.87 * sqrt(p)` halvings (capped at 18) to balance
   Taylor terms vs reconstruction cost
4. **Taylor series**: below 192 working bits, accumulate the sine and cosine
   terms together. From 192 bits onward, evaluate cosine and sin(t)/t in blocks
   that share powers of −t², then multiply the latter by t.
5. **Double-angle reconstruction**: `sin(2t) = 2*sin(t)*cos(t)`,
   `cos(2t) = 2*cos^2(t) - 1`

The block method reduces the number of full-width multiplications for a series
of N terms to O(√N). From 1,600 working bits, a block starting at power `t^(2k)`
uses `2kd` fewer fractional bits when `|t| < 2^-d`. The outer powers absorb this
loss. The final block uses full precision.

### Arctangent

1. Sign reduction and reciprocal identity (`atan(x) = pi/2 - atan(1/x)` for
   `|x| > 1`). The fixed-point kernel fetches pi only for this identity.
2. Repeated halving via `atan(x) = 2*atan(x / (1 + sqrt(1 + x^2)))` until
   `|x| <= 0.4` below 1700 working bits, or `|x| <= 0.075` at higher precision.
   The lower cutoff shortens the Taylor series.
3. Taylor series: `atan(t) = t - t^3/3 + t^5/5 - ...`. At 512 working bits and
   an estimated series length of at least 24 terms, evaluate `atan(t)/t` as a
   polynomial in `t²`. Rectangular splitting shares powers within blocks and
   applies Horner's rule between blocks. This uses O(√N) full-width
   multiplications for N terms. At 1,600 bits and above, this series and the
   logarithm correction use the same variable precision as sine and cosine,
   keeping one extra bit per term because the coefficients lack factorial decay.
   Smaller series or lower working precisions accumulate terms directly when
   below the splitting cutoffs.

### Arcsine / Arccosine

Away from the endpoints, `asin(x) = atan(x / sqrt(1 - x^2))` is computed in
fixed point. Near either endpoint, the magnitude is `pi/2 - acos(|x|)`. For
`x >= 0`, arccosine uses `acos(x) = 2 * asin(sqrt((1 - x)/2))`, taking the
square root of the decimal gap before converting to fixed point. For negative
arguments it uses `acos(x) = pi - acos(|x|)`.

### Hyperbolic functions

Built on `exp`:

- `sinh(x) = (exp(x) - 1/exp(x)) / 2`
- `cosh(x) = (exp(x) + 1/exp(x)) / 2`
- `tanh(x) = (exp(2x) - 1) / (exp(2x) + 1)`

## Performance design

- **Native `bigint`** for the significand vs Decimal.js's base-10^7 digit arrays
  with manual carry propagation. V8's bigint implementation uses optimized
  algorithms (Karatsuba, Toom-Cook, Burnikel-Ziegler) under the hood.
- **Fixed-point kernel** for transcendentals avoids per-operation normalization
  and object allocation.
- **Normalized representation** enables O(1) equality via field comparison
  instead of digit-by-digit.
- **Adaptive argument reduction** (sin/cos halving scales as sqrt(p) instead of
  constant).

## Potential Future Improvements

> Tracked as ROADMAP item 17 (`../../ROADMAP.md`), with mpmath-derived lessons
> ranked by ROI. **Landed 2026-06-13** (items 1–7 there):
>
> - **Base-2 internal kernel** — the per-term `/scale` is now a bit-shift;
>   **2–4× faster** transcendentals at identical accuracy. A/B record:
>   `benchmarks/big-decimal/kernel-base2-experiment.ts`.
> - **AGM logarithm** for very high precision. See the current algorithm
>   selection under [Natural logarithm](#natural-logarithm).
> - **On-demand Chudnovsky π** + **binary-split `ln 2`** — no precision ceiling
>   for π / trig / inverse-trig / `BigDecimal.PI` (was ~2350 digits).
> - **Elementary functions** `expm1`, `log1p`, `log2`, `asinh`, `acosh`,
>   `atanh`, `nthRoot`; **directed rounding** `divToward`/`sqrtToward`.

Still open:

- **Interval-arithmetic (`iv`) mode**: the directed-rounding primitives
  (`divToward`/`sqrtToward`) are in place; a full `[lo, hi]` interval type on
  top (mpmath's `iv` context) would give rigorous sign/zero determination. Build
  when a consumer needs it.

- **Lazy normalization**: `add` and `sub` normalize on every call (strip
  trailing zeros). Deferring normalization to "observation points" (toString,
  comparisons) could speed up chains of additions, at the cost of more complex
  invariant management.

- **Subquadratic multiplication threshold**: For very high precisions (p >
  10000), the native bigint multiply becomes the bottleneck. A Number-Theoretic
  Transform (NTT) based multiplication could help, though V8 already uses
  Karatsuba/Toom-Cook internally (it has no FFT, which caps the binary-splitting
  and AGM asymptotic wins in the low-thousands of digits).
