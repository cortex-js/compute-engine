/**
 * The discrete Fourier transform of a list of complex numbers in machine
 * precision, for the `Fourier` and `InverseFourier` operators
 * (`library/fourier.ts`). No `Expression` dependency.
 *
 * `dft()` computes, for `s = 0 … n−1`,
 *
 *     X_s = scale · Σ_{r=0}^{n−1} x_r · e^(sign · 2πi · r·s / n)
 *
 * in O(n log n) operations for every length: a radix-2 FFT for a length
 * that is a power of two, and Bluestein's method (the chirp z-transform)
 * for another length, which writes the transform as a convolution of
 * length `m ≥ 2n − 1`, a power of two, computed with three radix-2 FFTs.
 *
 * The twiddle factors are computed from a table of `cos` and `sin` at the
 * angles `2πk/m` (no recurrence), reduced to the first octant in integers,
 * and the angle of the chirp, `π·k²/n`, is reduced with `k² mod 2n` in
 * integers, so the error of an output is a few
 * ulps times `log n` of the largest input, as for any FFT.
 */

/** A complex vector, its real parts and its imaginary parts. */
export type ComplexVector = { re: Float64Array; im: Float64Array };

/**
 * `cos(2πk/m)` and `sin(2πk/m)` for an integer `0 ≤ k < m`, reduced to the
 * first octant with exact integer arithmetic, so that the values at a
 * multiple of π/4 are exact (`cos(π/2)` is 0, not 6e-17) and symmetric
 * angles give values of equal magnitude.
 */
function unitRoot(k: number, m: number): [cos: number, sin: number] {
  // 8k/m in quarter turns: the quadrant q, and k' = k − q·m/4 in [0, m/4).
  const q = Math.floor((4 * k) / m);
  const r = 4 * k - q * m; // 4·k', in [0, m)
  // In the quadrant, the angle is 2π·r/(4m); past the octant (r > m/2) use
  // the complement, π/2 − angle = 2π·(m − r)/(4m).
  let c: number;
  let s: number;
  if (2 * r <= m) {
    const angle = (2 * Math.PI * r) / (4 * m);
    c = r === 0 ? 1 : Math.cos(angle);
    s = r === 0 ? 0 : Math.sin(angle);
  } else {
    const angle = (2 * Math.PI * (m - r)) / (4 * m);
    c = Math.sin(angle);
    s = Math.cos(angle);
  }
  // Rotate by q quarter turns.
  switch (q & 3) {
    case 0:
      return [c, s];
    case 1:
      return [-s, c];
    case 2:
      return [-c, -s];
    default:
      return [s, -c];
  }
}

/** Is `n` a power of two (1 included)? */
function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

/**
 * The in-place radix-2 FFT of `re`, `im` (of a length `m` that is a power of
 * two), unscaled, with the kernel `e^(sign · 2πi · r·s / m)`.
 */
function radix2(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  const m = re.length;
  if (m <= 1) return;
  // The bit-reversal permutation.
  for (let i = 1, j = 0; i < m; i++) {
    let bit = m >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  // The twiddle factors e^(sign · 2πi · k / m), k < m/2.
  const half = m >> 1;
  const wr = new Float64Array(half);
  const wi = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    const [c, s] = unitRoot(k, m);
    wr[k] = c;
    wi[k] = sign * s;
  }
  for (let len = 2; len <= m; len <<= 1) {
    const step = m / len;
    const h = len >> 1;
    for (let start = 0; start < m; start += len) {
      for (let k = 0; k < h; k++) {
        const cr = wr[k * step];
        const ci = wi[k * step];
        const a = start + k;
        const b = a + h;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

/**
 * Bluestein's method: the unscaled transform of `re`, `im` (any length
 * `n`), with the kernel `e^(sign · 2πi · r·s / n)`, in place.
 *
 * With `r·s = (r² + s² − (s − r)²) / 2`, `X_s = w_s · Σ_r (x_r · w_r) ·
 * conj(w_{s−r})` where `w_k = e^(sign · πi · k² / n)`: a convolution of
 * `x·w` with `conj(w)`, computed by FFTs of a power-of-two length.
 */
function bluestein(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  const n = re.length;
  let m = 1;
  while (m < 2 * n - 1) m <<= 1;
  // The chirp w_k = e^(sign · πi · k² / n). The angle is periodic in k² with
  // period 2n: reduce k² mod 2n in integers, from (k+1)² = k² + 2k + 1.
  const cr = new Float64Array(n);
  const ci = new Float64Array(n);
  const period = 2 * n;
  for (let k = 0, k2 = 0; k < n; k++) {
    const [c, s] = unitRoot(k2, period);
    cr[k] = c;
    ci[k] = sign * s;
    k2 = (k2 + 2 * k + 1) % period;
  }
  // a = x · w, padded with zeros to m.
  const ar = new Float64Array(m);
  const ai = new Float64Array(m);
  for (let k = 0; k < n; k++) {
    ar[k] = re[k] * cr[k] - im[k] * ci[k];
    ai[k] = re[k] * ci[k] + im[k] * cr[k];
  }
  // b = conj(w) at the indices −(n−1) … n−1, stored circularly.
  const br = new Float64Array(m);
  const bi = new Float64Array(m);
  br[0] = cr[0];
  bi[0] = -ci[0];
  for (let k = 1; k < n; k++) {
    br[k] = br[m - k] = cr[k];
    bi[k] = bi[m - k] = -ci[k];
  }
  // The circular convolution a ⊛ b, by FFTs.
  radix2(ar, ai, -1);
  radix2(br, bi, -1);
  for (let k = 0; k < m; k++) {
    const xr = ar[k] * br[k] - ai[k] * bi[k];
    ai[k] = ar[k] * bi[k] + ai[k] * br[k];
    ar[k] = xr;
  }
  radix2(ar, ai, 1);
  // X_s = w_s · (a ⊛ b)_s / m (the inverse FFT above is unscaled).
  for (let s = 0; s < n; s++) {
    const xr = ar[s] / m;
    const xi = ai[s] / m;
    re[s] = xr * cr[s] - xi * ci[s];
    im[s] = xr * ci[s] + xi * cr[s];
  }
}

/**
 * Scale `re` and `im` in place by a power of two `p` when the largest finite
 * entry times `growth` is not a double, and return `p` (1 when nothing is
 * scaled). `growth` is a bound of the ratio of the largest intermediate
 * value of the transform to the largest entry. The sums of the transform
 * then stay finite, and the caller divides the outputs by `p`: without this,
 * `Fourier([1e308, 1e308])` was infinite, although its value `1.41e308` is a
 * double.
 *
 * The scale is the smallest that is sufficient (2^-76 at most, for 2^24
 * entries), so it changes no bit of an entry that stays a normal number, and
 * it applies only when the largest entry is above about 1e285: the small
 * entries of `[1e200, 1e-200, -1e200, 1e-200]` keep their value.
 */
function guardOverflow(
  re: Float64Array,
  im: Float64Array,
  growth: number
): number {
  let peak = 0;
  for (let k = 0; k < re.length; k++) {
    const a = Math.abs(re[k]);
    if (a > peak && a !== Infinity) peak = a;
    const b = Math.abs(im[k]);
    if (b > peak && b !== Infinity) peak = b;
  }
  if (peak === 0) return 1;
  const bits = Math.ceil(Math.log2(peak)) + Math.ceil(Math.log2(growth));
  if (bits <= 1023) return 1;
  const p = 2 ** (1023 - bits);
  for (let k = 0; k < re.length; k++) {
    re[k] *= p;
    im[k] *= p;
  }
  return p;
}

/**
 * The discrete Fourier transform of `x` (of length n ≥ 1), with the kernel
 * `e^(sign · 2πi · r·s / n)`, each output multiplied by `scale`. Returns a
 * new vector; `x` is not changed.
 */
export function dft(
  x: ComplexVector,
  sign: 1 | -1,
  scale: number
): ComplexVector {
  const re = Float64Array.from(x.re);
  const im = Float64Array.from(x.im);
  const n = re.length;
  // The largest intermediate value: for radix 2, a sum of n entries, each
  // times a root of unity (√2 for one component). For Bluestein, the
  // unscaled inverse transform of length m < 4n of a product of two
  // transforms, which are at most √2·n and 2n times the largest entry.
  const radix = isPowerOfTwo(n);
  const p = guardOverflow(re, im, radix ? 2 * n : 16 * n ** 3);
  if (radix) radix2(re, im, sign);
  else bluestein(re, im, sign);
  if (scale !== 1 || p !== 1) {
    for (let k = 0; k < re.length; k++) {
      re[k] = (re[k] * scale) / p;
      im[k] = (im[k] * scale) / p;
    }
  }
  return { re, im };
}

/**
 * The two-dimensional transform of the `rows × columns` matrix `x`, stored
 * row by row: the transform of each row, then of each column, with the
 * kernel `e^(sign · 2πi · …)`, each output multiplied by `scale`. (The scale
 * of a 2D transform is the product of the scales of the transforms of the
 * two axes, applied once: `(rows · columns)^e`, not `rows^e · columns^e`,
 * which rounds twice.)
 */
export function dft2(
  x: ComplexVector,
  rows: number,
  columns: number,
  sign: 1 | -1,
  scale: number
): ComplexVector {
  const re = Float64Array.from(x.re);
  const im = Float64Array.from(x.im);
  // The outputs before the scale are sums of rows·columns entries. Each
  // one-dimensional transform guards its own intermediate values.
  const p = guardOverflow(re, im, 4 * rows * columns);
  for (let i = 0; i < rows; i++) {
    const at = i * columns;
    const r = dft(
      {
        re: re.subarray(at, at + columns),
        im: im.subarray(at, at + columns),
      },
      sign,
      1
    );
    re.set(r.re, at);
    im.set(r.im, at);
  }
  const cre = new Float64Array(rows);
  const cim = new Float64Array(rows);
  for (let j = 0; j < columns; j++) {
    for (let i = 0; i < rows; i++) {
      cre[i] = re[i * columns + j];
      cim[i] = im[i * columns + j];
    }
    const c = dft({ re: cre, im: cim }, sign, scale);
    for (let i = 0; i < rows; i++) {
      re[i * columns + j] = c.re[i] / p;
      im[i * columns + j] = c.im[i] / p;
    }
  }
  return { re, im };
}
