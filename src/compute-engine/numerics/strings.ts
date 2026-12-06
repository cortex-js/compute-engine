import type { BigDecimal } from '../../big-decimal/index.js';
import type { DisplayDigits } from '../types-kernel-serialization.js';

/**
 * Round a value to `n` significant figures, returning a value of the same kind
 * (used by the number-display `{ significant: n }` control).
 *
 * Truncation only — no trailing-zero padding. For machine numbers, the value
 * is round-tripped through `parseFloat(x.toPrecision(n))` so that the caller
 * can serialize it through the normal string path; this avoids the exponential
 * notation that `Number.prototype.toPrecision` injects for large/small
 * magnitudes (e.g. `(1500).toPrecision(2)` → `"1.5e+3"` would otherwise leak
 * into fixed-notation output).
 */
export function roundToSignificant(value: number, n: number): number;
export function roundToSignificant(value: BigDecimal, n: number): BigDecimal;
export function roundToSignificant(
  value: number | BigDecimal,
  n: number
): number | BigDecimal;
export function roundToSignificant(
  value: number | BigDecimal,
  n: number
): number | BigDecimal {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return value;
    return parseFloat(value.toPrecision(n));
  }
  return value.toPrecision(n);
}

/**
 * Round a value to `k` digits after the decimal point (`toFixed` semantics),
 * returning the fixed-point string (used by the number-display
 * `{ fractional: k }` control). May include trailing zeros (e.g. `2` → `2.00`).
 */
export function roundToDecimalPlace(
  value: number | BigDecimal,
  k: number
): string {
  // `toFixed` accepts at most 100 digits. For a machine number with a smaller
  // magnitude than that allows (a value next to 1e-300 with an error 1e-9
  // times smaller), write the number in exponential notation with the same
  // last decimal place instead of throwing a `RangeError` (CE-185.8).
  if (typeof value === 'number' && k > 100 && Number.isFinite(value)) {
    if (value === 0) return '0';
    const exponent = parseInt(value.toExponential().split('e')[1], 10);
    // The first digit is at the place `10^exponent`. When it is past the
    // requested place `10^-k`, the value rounds to `0`, or to one unit of
    // that place when it is at least half of it.
    if (exponent + k < 0) {
      if (exponent + k === -1 && Math.abs(value) >= 0.5 * 10 ** -k)
        return `${value < 0 ? '-' : ''}1e-${k}`;
      return '0';
    }
    return value.toExponential(Math.min(100, exponent + k));
  }
  return value.toFixed(k);
}

/**
 * Validate a `digits` serialization option ({@link DisplayDigits}) and return
 * it with `n` rounded to an integer, or `undefined` when no option is given.
 *
 * The accepted values are `'auto'`, `'max'`, `{ significant: n }` with
 * `n ≥ 1` and `{ fractional: n }` with `n ≥ 0`. Any other value, a bare
 * number included, throws an `Error` that names the accepted values: a
 * misspelled option fails at once instead of being ignored. (A bare number
 * was accepted until the `fractionalDigits` option was removed, with that
 * option's convention; it is no longer.)
 *
 * The MathJSON, LaTeX and AsciiMath serializers all call this function, so
 * they accept and reject the same values.
 */
export function validateDisplayDigits(d: unknown): DisplayDigits | undefined {
  if (d === undefined || d === 'auto' || d === 'max') return d;
  if (typeof d === 'object' && d !== null) {
    const v = d as { significant?: unknown; fractional?: unknown };
    if (
      typeof v.significant === 'number' &&
      Number.isFinite(v.significant) &&
      v.significant >= 1
    )
      return { significant: Math.round(v.significant) };
    if (
      typeof v.fractional === 'number' &&
      Number.isFinite(v.fractional) &&
      v.fractional >= 0
    )
      return { fractional: Math.round(v.fractional) };
  }
  throw new Error(
    `Invalid \`digits\` option: ${JSON.stringify(d)}. Expected \`"auto"\`, \`"max"\`, { significant: n } with n ≥ 1, or { fractional: n } with n ≥ 0.`
  );
}

/**
 * Error-aware display rounding for a Measurement `value ± error`, honoring the
 * `digits` serialization control ({@link DisplayDigits}). Returns the two
 * formatted decimal strings.
 *
 * - `'auto'` (the default): round the error to **2** significant figures, then
 *   round the nominal to the error's least-significant displayed decimal place
 *   (value and uncertainty share a decimal place, per physics convention).
 * - `{ significant: n }`: round the error to `n` significant figures, nominal
 *   to that error's least-significant displayed place. (`'auto'` is `n = 2`.)
 * - `{ fractional: k }`: round **both** the nominal and the error to `k`
 *   decimal places (`toFixed(k)`).
 * - `'max'`: no rounding — nominal and error at full precision.
 *
 * Trailing zeros produced by the shared-place alignment are significant and
 * kept (e.g. `5.10`, `8.00`).
 *
 * Only ever called with `error > 0` (a zero error canonicalizes the Measurement
 * back to the bare value, so `Measurement(v, e)` always has `e > 0`).
 *
 * Examples (`'auto'`): `(8, 0.2236)` → `{ value: '8.00', error: '0.22' }`;
 * `(1234.5, 12)` → `{ value: '1235', error: '12' }`. `{ significant: 1 }`:
 * `(5.134, 0.021)` → `{ value: '5.13', error: '0.02' }`.
 */
export function roundMeasurementForDisplay(
  value: number,
  error: number,
  digitsOption: DisplayDigits = 'auto'
): { value: string; error: string } {
  // An invalid value (a bare number, for example) throws, as in the number
  // serializers.
  const digits = validateDisplayDigits(digitsOption) ?? 'auto';
  // No rounding.
  if (digits === 'max') return { value: String(value), error: String(error) };

  // Fixed number of decimal places for both nominal and error.
  if (typeof digits === 'object' && 'fractional' in digits) {
    const k = digits.fractional;
    return {
      value: roundToDecimalPlace(value, k),
      error: roundToDecimalPlace(error, k),
    };
  }

  // `'auto'` (2 significant figures) or `{ significant: n }`.
  const n =
    digits === 'auto' ? 2 : (digits as { significant: number }).significant;
  // Round the error to `n` significant figures.
  const er = roundToSignificant(error, n);
  // Decimal exponent of the rounded error's *leading* significant digit. Read
  // it from the exponential form to avoid log10 rounding artifacts at powers of
  // ten (e.g. `Math.log10(0.1)` is not exactly −1).
  const exp = parseInt(er.toExponential().split('e')[1], 10);
  // Least-significant displayed decimal place of the `n`-significant-figure
  // error: `p = n - 1 - floor(log10(er))`. Both the nominal and the error are
  // rounded to this shared place so they carry the same precision.
  const p = n - 1 - exp;
  if (p > 0) {
    return {
      value: roundToDecimalPlace(value, p),
      error: roundToDecimalPlace(er, p),
    };
  }
  // p <= 0: the error's last significant digit is at the 10^(-p) place (units,
  // tens, …); round both to that place rather than using `toFixed` with a
  // negative argument.
  const place = Math.pow(10, -p);
  return {
    value: String(Math.round(value / place) * place),
    error: String(Math.round(er / place) * place),
  };
}

function fromRoman(roman: string): [result: number, rest: string] {
  if (roman === 'N') return [0, ''];

  const romanMap: Record<string, number | undefined> = {
    I: 1,
    V: 5,
    X: 10,
    L: 50,
    C: 100,
    D: 500,
    M: 1000,
  };

  let total = 0;
  let prevValue = 0;

  roman = roman.toUpperCase();

  for (let i = roman.length - 1; i >= 0; i--) {
    const currentValue = romanMap[roman[i]];
    if (currentValue === undefined) return [total, roman.slice(i)];

    if (currentValue < prevValue) total -= currentValue;
    else total += currentValue;

    prevValue = currentValue;
  }

  return [total, ''];
}

export function fromDigits(
  s: string,
  baseInput?: string | number
): [result: number, rest: string, exact?: bigint] {
  s = s.trim();
  if (s.length === 0) return [NaN, ''];
  if (s.startsWith('+')) return fromDigits(s.slice(1), baseInput);
  if (s.startsWith('-')) {
    const [v, r, e] = fromDigits(s.slice(1), baseInput);
    return [-v, r, e === undefined ? undefined : -e];
  }
  if (typeof baseInput === 'string') baseInput = baseInput.toLowerCase();
  if (baseInput === 'roman') return fromRoman(s);
  if (baseInput === 'base64' || baseInput === 'base-64') {
    try {
      return [parseInt(btoa(s)), ''];
    } catch {
      return [NaN, ''];
    }
  }
  let base: number | undefined =
    typeof baseInput === 'number'
      ? baseInput
      : typeof baseInput === 'string'
        ? parseInt(baseInput)
        : undefined;

  // A `0x` or `0b` prefix is read only when no base is given or when the base
  // is the prefix's own: in another base, `0b1` is a numeral of that base
  // (177 in base 16), and in base 10 the `x` of `0x10` is not a digit.
  // A prefix with no digit after it (`0x`, `0x_`) is NaN.
  let prefixRead = false;
  const prefix = /^0([xb])/i.exec(s);
  if (prefix) {
    const prefixBase = prefix[1].toLowerCase() === 'x' ? 16 : 2;
    if (base === undefined || base === prefixBase) {
      base = prefixBase;
      s = s.slice(2);
      prefixRead = true;
    }
  }
  base ??= 10;

  let digitCount = 0;
  let value = 0;
  // The double loses digits past 2^53; `exact` is the integer itself.
  const bigBase = Number.isInteger(base) && base >= 2 ? BigInt(base) : null;
  let exact = 0n;
  for (let i = 0; i < s.length; i++) {
    const k = {
      ' ': -1,
      '\u00a0': -1, // NBS
      '\u2000': -1, // EN QUAD
      '\u2001': -1, // EM QUAD
      '\u2002': -1, // EN SPACE
      '\u2003': -1, // EM SPACE
      '\u2004': -1, // THREE-PER-EM SPACE
      '\u2005': -1, // FOUR-PER-EM SPACE
      '\u2006': -1, // SIX-PER-EM SPACE
      '\u2007': -1, // FIGURE SPACE
      '\u2008': -1, // PUNCTUATION SPACE
      '\u2009': -1, // THIN SPACE
      '\u200a': -1, // HAIR SPACE
      '\u200b': -1, // ZWS
      '\u202f': -1, // NARROW NBS
      '\u205f': -1, // MEDIUM MATHEMATICAL SPACE
      '_': -1,
      ',': -1,
      '0': 0,
      '1': 1,
      '2': 2,
      '3': 3,
      '4': 4,
      '5': 5,
      '6': 6,
      '7': 7,
      '8': 8,
      '9': 9,
      'a': 10,
      'b': 11,
      'c': 12,
      'd': 13,
      'e': 14,
      'f': 15,
      'g': 16,
      'h': 17,
      'i': 18,
      'j': 19,
      'k': 20,
      'l': 21,
      'm': 22,
      'n': 23,
      'o': 24,
      'p': 25,
      'q': 26,
      'r': 27,
      's': 28,
      't': 29,
      'u': 30,
      'v': 31,
      'w': 32,
      'x': 33,
      'y': 34,
      'z': 35,
      // Letter digits are case-insensitive: `"FF"` and `"ff"` both denote 255
      // in base 16 (uppercase hex is the more common spelling in the wild),
      // so the lookup lowercases the character rather than doubling the table.
    }[s[i].toLowerCase()];
    if (k !== -1) {
      if (k === undefined || k >= base) return [value, s.substring(i)];
      value = value * base + k;
      if (bigBase !== null) exact = exact * bigBase + BigInt(k);
      digitCount += 1;
    }
  }

  if (prefixRead && digitCount === 0) return [NaN, ''];
  return [value, '', bigBase !== null ? exact : undefined];
}

/**
 * Return the decimal spelling `s` of a number with a fraction part in its
 * mantissa: `2` becomes `2.0`, `-2` becomes `-2.0` and `1e+800` becomes
 * `1.0e+800`. A spelling that already has a fraction part, or that is not a
 * plain decimal number (`NaN`, a repeating decimal `0.(3)`), is returned
 * unchanged.
 *
 * The exactness of a number literal follows its spelling: a literal with a
 * fraction part is a float, a literal without one is an exact integer. An
 * integer-valued float is written with this spelling so that it is read back
 * as a float.
 */
export function withFractionPart(s: string): string {
  const m = /^([+-]?\d+)([eE][+-]?\d+)?$/.exec(s);
  if (!m) return s;
  return `${m[1]}.0${m[2] ?? ''}`;
}

export function numberToString(
  num: number | bigint,
  fractionalDigits?: number | string
): string {
  if (typeof fractionalDigits === 'number' && typeof num === 'number')
    return num.toFixed(fractionalDigits);

  const numStr = num.toString();

  // A double is printed as JavaScript prints it: the shortest digit string
  // that reads back as the same double, with an exponent when the magnitude
  // is at or beyond 1e21 or below 1e-6 (`1e+300`, `1.1805916207174113e+21`,
  // `1e-7`). Expanding such a double to its full integer value
  // (`BigInt(num).toString()`) would print the exact binary value of the
  // double, `1000000000000000052504760255204420248704` for `1e300`, whose
  // digits past the first 17 are not information the number holds. This
  // keeps the machine-precision spelling the same as the big-decimal
  // spelling (`1e+300`, `1e+23`).
  if (typeof num === 'number') return numStr;

  // A bigint is exact, so every digit is information; a long run of trailing
  // zeros is compacted to an exponent (`1e+30` for `10n ** 30n`).
  const trailingZeros = numStr.match(/0+$/);
  const trailingZerosCount = trailingZeros ? trailingZeros[0].length : 0;
  if (trailingZerosCount > 5)
    return `${numStr.slice(0, -trailingZerosCount)}e+${trailingZerosCount}`;

  return numStr;
}
