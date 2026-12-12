import { MathJsonExpression } from '../../math-json/types.js';
import { isNumberObject, machineValue } from '../../math-json/utils.js';
import { BigDecimal } from '../../big-decimal/index.js';
import {
  roundToDecimalPlace,
  roundToSignificant,
  validateDisplayDigits,
  withFractionPart,
} from '../numerics/strings.js';
import { isFloatSpelling } from '../numerics/expression.js';
import { NumberFormat, NumberSerializationFormat } from './types.js';

// Some vocabulary:
// 123.456e78
// - 123.456 = significand
// - 123 = wholePart
// - 456 = fractionalPart
// - 78 = exponent
//
// Avoid using mantissa which has several definitions and is ambiguous.

/**
 * Round the MathJSON number `num` as the `digits` option asks, when `num` is
 * a float. A float is what `isFloatSpelling()` says: a JSON number that is
 * not a safe integer, or a number string with a fraction part or a negative
 * exponent (`"3.14159"`, `"1e-5"`). An exact number (`314`, `"1e+800"`, and
 * a repeating decimal such as `"0.(3)"`) is returned unchanged, as in the
 * MathJSON serialization.
 *
 * The rules are those of the MathJSON serialization of a float, so that a
 * number already rounded by `toMathJson()` with the same `digits` (the
 * `toLatex()` route) is returned with the same digits and the same spelling:
 * - `{ fractional: n }` rounds to `n` digits after the decimal point and pads
 *   with zeros (`toFixed` semantics). With `n = 0` the result is an integer
 *   spelling.
 * - `{ significant: n }` rounds to `n` significant digits. A float with an
 *   integer value (`"123456.0"`) is not rounded, and a result with an integer
 *   value keeps a float spelling (`123.456` gives `"123.0"`), so that it is
 *   not read back as an exact integer.
 * The value is rounded as a decimal (a `BigDecimal`), a JSON number included:
 * a JSON number and the same value as a number string give the same digits,
 * and a count of more than 100 digits, which `Number.toPrecision()` refuses,
 * works. A negative zero is written `0`.
 *
 * `"auto"`, `"max"` and `undefined` leave `num` unchanged: this layer has no
 * engine precision to round to. Any other value, a bare number included, is
 * rejected before serialization starts, by `LatexSyntax` and by
 * `toMathJson()` (`validateDisplayDigits()`): an error thrown here would be
 * caught by the serializer, which writes an empty string for the number.
 *
 * A standalone `LatexSyntax` serializer has no MathJSON step, so this is
 * where its `digits` option is applied.
 */
function roundFloatForDisplay(
  num: string | number,
  digits: unknown
): string | number {
  const d = validateDisplayDigits(digits);
  if (d === undefined || d === 'auto' || d === 'max') return num;
  if (!isFloatSpelling(num) || (typeof num === 'string' && num.includes('(')))
    return num;

  const value = new BigDecimal(typeof num === 'number' ? String(num) : num);
  let result: string;
  if ('fractional' in d) {
    result = roundToDecimalPlace(value, d.fractional);
  } else {
    if (value.isInteger()) return num;
    result = withFractionPart(
      roundToSignificant(value, d.significant).toString()
    );
  }
  // `-0.00` and `-0` have the value zero: write them without the sign.
  if (/^-0(\.0*)?$/.test(result)) result = result.slice(1);
  return result;
}

/**
 * Return the formatted fractional part of a number. When
 * `options.repeatingDecimal` asks for it, a repeating pattern is written with
 * the selected notation (`1233333` -> `12(3)`); otherwise the digits are
 * written as given, with the fractional group separators. The number of
 * digits is chosen before this point (`roundFloatForDisplay()`).
 */
function formatFractionalPart(
  digits: string,
  options: NumberSerializationFormat
): string {
  if (options.repeatingDecimal && options.repeatingDecimal !== 'none') {
    // The last digit may have been rounded off, if it exceeds the precision,
    // which could throw off the repeating pattern detection. Ignore it.
    const truncatedDigits = digits.slice(0, -1);
    for (let i = 0; i < digits.length - 16; i++) {
      // Offset is the part of the fractional part that is not repeating
      const offset = truncatedDigits.substring(0, i);
      // Try to find a repeating pattern of length j
      for (let j = 0; j < 17; j++) {
        const cycle = truncatedDigits.substring(i, i + j + 1);
        const times = Math.floor(
          (truncatedDigits.length - offset.length) / cycle.length
        );
        if (times <= 3) break;
        if ((offset + cycle.repeat(times + 1)).startsWith(truncatedDigits)) {
          // We've found a repeating pattern!
          if (cycle === '0') {
            // Psych! That pattern is '0'...
            return insertFractionalGroupSeparator(offset, options);
          }
          // There is what looks like a true repeating pattern...
          const repeatingDecimalPatterns: Record<string, string> = {
            vinculum: '\\overline{#}',
            parentheses: '(#)',
            dots: '\\overset{\\cdots}{#1}#2\\overset{\\cdots}{#3}',
            arc: '\\wideparen{#}',
          };
          let pattern =
            repeatingDecimalPatterns[options.repeatingDecimal] ??
            '\\overline{#}';
          pattern = pattern
            .replace(/#1/g, cycle[0])
            .replace(/#2/g, cycle.slice(1))
            .replace(/#3/g, cycle.slice(-1))
            .replace(/#/, cycle);
          return insertFractionalGroupSeparator(offset, options) + pattern;
        }
      }
    }
  }

  //
  // There was no repeating pattern we could find...
  //

  // The digits are written as given: the `digits` option was applied before
  // this point (`roundFloatForDisplay()`).

  // Insert group separators if necessary
  return insertFractionalGroupSeparator(digits, options);
}

function formatExponent(exp: string, options: NumberFormat): string {
  if (!exp || exp === '0') return '';
  if (options.beginExponentMarker) {
    return (
      options.beginExponentMarker + exp + (options.endExponentMarker ?? '')
    );
  }
  return `10^{${exp}}`;
}

/**
 * @param expr - A number, can be represented as a string
 *  (particularly useful for arbitrary precision numbers) or a number (-12.45)
 * @return A textual representation of the number, formatted according to the
 * `options`
 */
export function serializeNumber(
  expr: MathJsonExpression | null,
  options: NumberSerializationFormat
): string {
  if (expr === null) return '';
  let num: string | number;
  if (typeof expr === 'number' || typeof expr === 'string') {
    num = expr;
  } else if (typeof expr === 'object' && 'num' in expr) {
    num = expr.num;
  } else return '';

  // A number string with a decimal point and no digit after it (`"5."`,
  // `"5.e3"`) is a float with an empty fraction part. Give it the fraction
  // part `0` here, once: the layout functions below assume a digit after the
  // point, and wrote `"5."` as `5..0`.
  if (typeof num === 'string')
    num = num.replace(/^([+-]?\d+)\.(?=$|[eE])/, '$1.0');

  num = roundFloatForDisplay(num, options.digits);

  // With `repeatingDecimal: 'auto'` (the default), only an EXACT repeating
  // decimal gets a repetend mark. In MathJSON, a number string with a
  // repetend in parentheses (`"0.(3)"`) is the exact rational 1/3: it is
  // written `0.\overline{3}`, and the parser reads that back as the same
  // exact rational. Any other number with a fraction part is a float. If the
  // digits of a float repeat and are written with an overline, the parser
  // reads the result as an exact rational, and a LaTeX round trip changes a
  // float into an exact number. So a float is written with its digits
  // (`0.333\,333\,333`). An explicit style (`'vinculum'`, `'dots'`,
  // `'parentheses'`, `'arc'`) also looks for a repeating pattern in the
  // digits of a float.
  if (options.repeatingDecimal === 'auto') {
    options = {
      ...options,
      repeatingDecimal:
        typeof num === 'string' && /\([0-9]+\)/.test(num) ? 'vinculum' : 'none',
    };
  }

  if (typeof num === 'number') {
    if (num === Infinity) return options.positiveInfinity;
    else if (num === -Infinity) return options.negativeInfinity;
    else if (Number.isNaN(num)) return options.notANumber;

    // A JSON number is read back as an exact integer only when it is a safe
    // integer: any other JSON number is a float
    const isFloat = !Number.isSafeInteger(num);
    let result: string | undefined = undefined;
    if (options.notation === 'engineering') {
      result = serializeScientificNotationNumber(
        num.toExponential(),
        options,
        isFloat,
        3
      );
    } else if (options.notation === 'scientific') {
      result = serializeScientificNotationNumber(
        num.toExponential(),
        {
          ...options,
          avoidExponentsInRange: null, // Scientific notation should always use exponents
        },
        isFloat
      );
    } else if (options.notation === 'adaptiveScientific') {
      result = serializeScientificNotationNumber(
        num.toExponential(),
        options,
        isFloat
      );
    }
    if (result !== undefined) return result;
    // The sign is written in front of the digits of the magnitude.
    // `serializeAutoNotationNumber` moves the decimal point of a spelling
    // with an exponent, and a sign in that spelling ended up among the
    // digits: `-1.5e-7` was written `0.000\,00-15`.
    if (num < 0)
      return (
        '-' + serializeAutoNotationNumber((-num).toString(), options, isFloat)
      );
    return serializeAutoNotationNumber(num.toString(), options, isFloat);
  }

  num = num.toLowerCase().replace(/[\u0009-\u000d\u0020\u00a0]/g, '');

  if (
    num === 'infinity' ||
    num === '+infinity' ||
    num === 'oo' ||
    num === '+oo'
  )
    return options.positiveInfinity;
  else if (num === '-infinity' || num === '-oo')
    return options.negativeInfinity;
  else if (num === 'nan') return options.notANumber;

  if (!/^[-+.]?[0-9]/.test(num)) return '';

  num = num.replace(/[nd]$/, '');

  // Do we have repeating digits?
  // If so, "unrepeat" (expand) them. Expand enough copies that
  // `formatFractionalPart` can re-detect the repeating pattern (it needs the
  // fractional part to exceed ~17 digits, with at least ~4 copies of the
  // repetend) and emit a `\overline{…}` marker. A fixed 6 copies is too few for
  // short repetends (e.g. `0.(3)` → `0.333333`, which reads as a terminating
  // decimal and loses ~3e-7 on re-parse).
  if (/\([0-9]+\)/.test(num)) {
    const [_, body, repeat, trail] = num.match(/(.+)\(([0-9]+)\)(.*)$/) ?? [];
    const copies = Math.max(6, Math.ceil(20 / repeat.length) + 2);
    num = body + repeat.repeat(copies) + trail;
  }

  let sign = '';
  if (num[0] === '-') {
    sign = '-';
    num = num.substring(1);
  } else if (num[0] === '+') {
    num = num.substring(1);
  }

  // Remove any leading zeros
  while (num[0] === '0') num = num.substring(1);

  if (num.length === 0) num = '0';
  else if (num[0] === '.') num = '0' + num;

  // A number spelled with a fraction part (`2.0`, `1.5e+23`) or with a
  // negative exponent (`1e-7`) is a float. An exact integer (`2`, `1e+30`)
  // has neither.
  const isFloat = num.includes('.') || /e-/.test(num);

  let result: string | undefined = undefined;
  if (options.notation === 'engineering') {
    result = serializeScientificNotationNumber(num, options, isFloat, 3);
  } else if (options.notation === 'scientific') {
    result = serializeScientificNotationNumber(
      num,
      {
        ...options,
        avoidExponentsInRange: null, // Scientific notation should always use exponents
      },
      isFloat
    );
  } else if (options.notation === 'adaptiveScientific') {
    result = serializeScientificNotationNumber(num, options, isFloat);
  }

  return (
    sign +
    (result ??
      serializeAutoNotationNumber(
        num,
        {
          ...options,
        },
        isFloat
      ))
  );
}

/**
 * Scientific notation has:
 * - a whole part [1..9]
 * - an optional fractional part (many digits)
 * - an optional exponent
 * @param valString
 * @param options
 * @param isFloat - true if the number is a float (inexact). The result then
 * keeps a fraction part (`2.0`, `1.0\times10^{800}`), because a LaTeX
 * number without one is read back as an exact integer.
 * @returns
 */
function serializeScientificNotationNumber(
  valString: string,
  options: NumberSerializationFormat,
  isFloat: boolean,
  expMultiple = 1
): string | undefined {
  // For '7' returns '7e+0'
  let m = valString.match(/^(.*)[e|E]([-+]?[0-9]+)$/);
  if (!m) {
    // Valstring wasn't in exponential form, convert it.

    // Remove the sign
    let sign = '';
    if (valString[0] === '-') {
      sign = '-';
      valString = valString.substring(1);
    } else if (valString[0] === '+') {
      valString = valString.substring(1);
    }

    if (valString.indexOf('.') < 0) {
      if (valString.length === 1) {
        valString = sign + valString + 'e+0';
      } else {
        // A long integer, convert to exponential form
        valString =
          sign +
          valString[0] +
          '.' +
          valString.slice(1) +
          'e+' +
          (valString.length - 1).toString();
      }
    } else {
      // A decimal number, convert to exponential form
      // eslint-disable-next-line prefer-const
      let [_, whole, fraction] = valString.match(/^(.*)\.(.*)$/)!;
      if (!fraction) fraction = '';
      while (whole.startsWith('0')) whole = whole.substring(1);
      if (!whole) {
        // Need to normalize: .123 -> 1.23e-1, .00123 -> 1.23e-3
        let leadingZeros = 0;
        while (fraction[leadingZeros] === '0') leadingZeros++;

        if (leadingZeros === fraction.length) {
          // All zeros, the number is 0
          valString = sign + '0e+0';
        } else {
          // Remove leading zeros and normalize
          const significand = fraction.slice(leadingZeros);
          const firstDigit = significand[0];
          const restDigits = significand.slice(1);
          const exponent = -(leadingZeros + 1);

          if (restDigits) {
            valString = sign + firstDigit + '.' + restDigits + 'e' + exponent;
          } else {
            valString = sign + firstDigit + 'e' + exponent;
          }
        }
      } else {
        // 1.234  -> 1.234e+0
        // 12.345 -> 1.2345e+1
        // 1234.0 -> 1.234e+3 (the trailing zeros of an integer-valued
        // float are not significant digits)
        let digits = whole.slice(1) + fraction;
        if (/^0*$/.test(fraction)) digits = digits.replace(/0+$/, '');
        valString =
          sign +
          whole[0] +
          '.' +
          (digits || '0') +
          'e+' +
          (whole.length - 1).toString();
      }
    }
    m = valString.match(/^(.*)[e|E]([-+]?[0-9]+)$/);
  }
  console.assert(m !== null);
  if (!m) return serializeAutoNotationNumber(valString, options, isFloat);

  let exponent = parseInt(m[2]);
  let mantissa = m[1];

  // Normalize mantissa to have exactly one digit before decimal point
  // e.g., '602e+21' -> '6.02e+23'
  {
    const signMatch = mantissa.match(/^(-?)/);
    const sign = signMatch ? signMatch[1] : '';
    const unsigned = sign ? mantissa.substring(1) : mantissa;
    const parts = unsigned.match(/^(\d+)(?:\.(\d*))?$/);
    if (parts) {
      let whole = parts[1];
      let fraction = parts[2] ?? '';
      if (whole.length > 1) {
        // Need to normalize: '602' -> '6.02', exponent += 2
        fraction = whole.slice(1) + fraction;
        exponent += whole.length - 1;
        whole = whole[0];
      }
      mantissa = sign + whole;
      if (fraction) mantissa += '.' + fraction;
    }
  }

  if (Math.abs(exponent) % expMultiple !== 0) {
    // Need to adjust the exponent and values, e.g. for engineering notation:
    // the exponent goes down to the multiple below it, for both signs, and
    // the decimal point moves right by the same count (`1.2e-5` is
    // `12e-6`, `1.2e5` is `120e3`).
    const adjust = ((exponent % expMultiple) + expMultiple) % expMultiple;
    exponent -= adjust;
    // Don't use numeric operations, which may introduce artifacting
    // eslint-disable-next-line prefer-const
    let [_, whole, fraction] = mantissa.match(/^(.*)\.(.*)$/) ?? [
      '',
      mantissa,
      '',
    ];
    mantissa =
      whole +
      (fraction + '00000000000000000').slice(0, Math.abs(adjust)) +
      '.' +
      fraction.slice(Math.abs(adjust));
  }

  // Is the exponent in a range to be avoided?
  const avoid = options.avoidExponentsInRange;
  if (avoid && exponent >= avoid[0] && exponent <= avoid[1]) return undefined;

  let fractionalPart = '';
  let wholePart = mantissa;
  m = wholePart.match(/^(.*)\.(.*)$/);
  if (m) {
    wholePart = m[1];
    fractionalPart = m[2];
  }

  const expString = formatExponent(Number(exponent).toString(), options);

  fractionalPart = formatFractionalPart(fractionalPart, options);
  // An integer-valued float keeps one zero after the decimal separator. (A
  // request for no fractional digits, `digits: { fractional: 0 }`, rounds
  // the float to an integer spelling first, so it does not reach this line
  // as a float.)
  if (!fractionalPart && isFloat) fractionalPart = '0';
  if (fractionalPart)
    fractionalPart = options.decimalSeparator + fractionalPart;

  wholePart = insertWholeGroupSeparator(wholePart, options);

  if (!expString) return wholePart + fractionalPart;
  return wholePart + fractionalPart + options.exponentProduct + expString;
}

/**
 * `isFloat` is true if the number is a float (inexact). The result then keeps
 * a fraction part (`2.0`, `1.0\cdot10^{800}`), because a LaTeX number without
 * one is read back as an exact integer.
 */
function serializeAutoNotationNumber(
  valString: string,
  options: NumberSerializationFormat,
  isFloat: boolean
): string {
  let m = valString.match(/^(.*)[e|E]([-+]?[0-9]+)$/i);
  // if valString === '-1234567.89e-123'
  // m[1] = '-1234567.89'
  // m[2] = -123

  // Is there is an exponent...
  let exp = 0;
  let originalExp = 0; // Save the original exponent for avoid range check
  if (m?.[1] && m[2]) {
    exp = parseInt(m[2]);
    originalExp = exp;
    valString = m[1];
  }

  let wholePart = m?.[1] ?? valString;

  let fractionalPart = '';
  m = valString.match(/^(.*)\.(.*)$/);
  if (m?.[1] && m[2]) {
    wholePart = m[1];
    fractionalPart = m[2];
  }

  // If we have some fractional digits *and* an exponent, we need to
  // adjust the whole part to include the fractional part.
  // 1.23e4 -> 123e2
  // A float keeps its mantissa as it is (`1.5\cdot10^{300}`, not
  // `15.0\cdot10^{299}`): it needs a fraction part anyway.
  if (exp !== 0 && fractionalPart && !isFloat) {
    wholePart += fractionalPart;
    exp -= fractionalPart.length;
    fractionalPart = '';
  }

  const avoid = options.avoidExponentsInRange;
  // Plain floats also obey the range. Read the exponent from the digits
  // without rounding a big decimal or taking a logarithm near a power of ten.
  if (options.notation === 'auto' && isFloat && exp === 0 && avoid) {
    const exponent =
      wholePart === '0'
        ? -1 - fractionalPart.search(/[1-9]/)
        : wholePart.length - 1;
    if (exponent < avoid[0] || exponent > avoid[1]) {
      const scientific = serializeScientificNotationNumber(
        valString,
        options,
        true
      );
      if (scientific !== undefined) return scientific;
    }
  }
  if (exp !== 0 && avoid) {
    // Use the original exponent (before fractional part adjustment) for the avoid check
    if (originalExp >= avoid[0] && originalExp <= avoid[1]) {
      // We want to avoid an exponent, so we'll pad the whole part
      // with zeros and adjust the exponent
      [wholePart, fractionalPart] = toDecimalNumber(
        wholePart,
        fractionalPart,
        exp
      );
      exp = 0;
    }
  }

  const exponent = formatExponent(exp.toString(), options);

  if (fractionalPart)
    fractionalPart = formatFractionalPart(fractionalPart, options);
  // An integer-valued float keeps one zero after the decimal separator (see
  // the same rule above).
  if (!fractionalPart && isFloat) fractionalPart = '0';
  if (fractionalPart)
    fractionalPart = options.decimalSeparator + fractionalPart;

  wholePart = insertWholeGroupSeparator(wholePart, options);

  // The mantissa is written even when it is `1`: `1\cdot10^{30}` is read
  // back as a number literal, but `10^{30}` is read back as a power, and the
  // Epsil `e22` as a symbol.
  // An exact integer stored with an exponent above the upper bound of
  // `avoidExponentsInRange` (20 by default) is therefore written
  // `1\cdot10^{24}`, not with all its digits. User decision 2026-10-21: keep
  // this behavior. A caller who wants all the digits sets a wider
  // `avoidExponentsInRange`.
  if (!exponent) return wholePart + fractionalPart;
  return wholePart + fractionalPart + options.exponentProduct + exponent;
}

/**
 * `value` is a base-10 number, possibly a floating point number with an
 * exponent, i.e. "0.31415e1"
 */
// export function serializeBaseNotation(value: string, base: number): string {
//   const alphabet = '01234567890abcdef'.substr(0, base);
//   const m = value.match(/^([+-]?[0-9_]*)(\.([0-9]*))?n?([e|E]([-+]?[0-9]+))$/);
//   if (!m) return '';
//   const [, wholePart, , fractionalPart, , exponent] = m;
//   let w = parseInt(wholePart);
//   if (w.toString() !== value) return ''; // Out of range
//   const sign = w < 0 ? '-' : '';
//   w = Math.abs(w);

//   let significand = '';
//   while (w > 0) {
//     significand = alphabet[w % base] + significand;
//     w = Math.floor(w / base);
//   }

//   if (fractionalPart) {
//     if (!significand) significand = '0';
//     significand += '.';

//     let f = parseInt(fractionalPart);
//     if (f.toString() !== fractionalPart) return ''; // Out of range
//     while (f > 0) {
//       significand =
//     }
//   }

//   return sign + (exponent ? 'p' + exponent : '');
// }

/**
 * Return a C99 hex-float formated representation of the floating-point `value`.
 *
 * Does not handle integer and non-finite values.
 */
export function serializeHexFloat(value: number): string {
  console.assert(Number.isFinite(value) && !Number.isInteger(value));
  const digits = '0123456789abcdef';

  const sign = value < 0 ? '-' : '';
  value = Math.abs(value);

  let significand = '';
  let exponent = 0;
  let wholePart = Math.trunc(value);
  let fractionalPart = value - wholePart;

  // Reduce the whole part to an odd number.
  // The C99 standard does not specify a normal exponent/wholepart, so
  // multiple representations are acceptable.
  // We choose to normalize by having the largest positive exponent possible
  // if the whole part is not 0, or the largest negative exponent possible
  // if the whole part is 0
  if (wholePart !== 0) {
    while (wholePart % 2 === 0 && wholePart > 0) {
      wholePart /= 2;
      fractionalPart /= 2;
      exponent += 1;
    }
  } else {
    let adjustedFractionalPart = fractionalPart;
    while (adjustedFractionalPart * 2 < 2) {
      adjustedFractionalPart *= 2;
      exponent -= 1;
    }
    wholePart = Math.trunc(adjustedFractionalPart);
    fractionalPart = adjustedFractionalPart - wholePart;
  }

  // Calculate the whole part as hex digits
  while (wholePart !== 0) {
    significand = digits[wholePart % 16] + significand;
    wholePart = Math.trunc(wholePart / 16);
  }

  if (!significand) {
    significand = '0.';
  } else {
    significand += '.';
  }

  // Calculate the fractional part as hex digits
  if (fractionalPart === 0) {
    significand += '0';
  } else {
    while (fractionalPart > 0) {
      const digit = Math.trunc(fractionalPart * 16);
      significand += digits[digit];
      fractionalPart = 16 * fractionalPart - digit;
    }
  }

  return (
    sign +
    '0x' +
    significand +
    'p' +
    (exponent < 0 ? '-' : '') +
    Number(Math.abs(exponent)).toString()
  );
}

function insertSeparatorEveryNDigitsFromLeft(
  numberString: string,
  n: number,
  separator: string
): string {
  const regex = new RegExp(`(\\d{${n}})(?=\\d)`, 'g');
  return numberString.replace(regex, `$1${separator}`);
}

function insertSeparatorEveryNDigitsFromRight(
  numberString: string,
  n: number,
  separator: string
): string {
  const regex = new RegExp(`(\\d{${n}})(?=\\d)`, 'g');
  const reversedSeparator = separator.split('').reverse().join('');
  return numberString
    .split('')
    .reverse()
    .join('')
    .replace(regex, `$1${reversedSeparator}`)
    .split('')
    .reverse()
    .join('');
}

function insertIndianNumberingSystem(numberString: string, separator: string) {
  const reverseString = numberString.split('').reverse().join('');
  const reversedSeparator = separator.split('').reverse().join('');
  let formattedString = reverseString.replace(
    /(\d{3})(?=\d)/,
    `$1${reversedSeparator}`
  );
  formattedString = formattedString.replace(
    /(\d{2})(?=(\d{2})+,)/g,
    `$1${reversedSeparator}`
  );
  return formattedString.split('').reverse().join('');
}

function insertGroupSeparator(
  numberString: string,
  options: NumberSerializationFormat,
  part: 0 | 1
): string {
  let group = options.digitGroup;
  if (typeof group !== 'string' && Array.isArray(group)) group = group[part];

  const separator =
    typeof options.digitGroupSeparator === 'string'
      ? options.digitGroupSeparator
      : options.digitGroupSeparator[part];
  if (!separator) return numberString;

  if (group === 'lakh') {
    if (part === 0) return insertIndianNumberingSystem(numberString, separator);
    return insertSeparatorEveryNDigitsFromLeft(numberString, 3, separator);
  }

  if ((group as unknown) === false || group <= 0) return numberString;
  if (part === 1)
    return insertSeparatorEveryNDigitsFromLeft(numberString, group, separator);
  return insertSeparatorEveryNDigitsFromRight(numberString, group, separator);
}

function insertFractionalGroupSeparator(
  numberString: string,
  options: NumberSerializationFormat
): string {
  return insertGroupSeparator(numberString, options, 1);
}

function insertWholeGroupSeparator(
  numberString: string,
  options: NumberSerializationFormat
): string {
  return insertGroupSeparator(numberString, options, 0);
}

// Given a whole part, fractional part and exponent, return a new whole part
// and fractional part that represents the number in decimal form
// For example, toDecimalNumber(123, 456, 2) -> 12345.6
function toDecimalNumber(
  wholePart: string,
  fractionalPart: string,
  exp: number
): [string, string] {
  // Combine the whole part and fractional part into a single string
  let combinedNumber = wholePart + fractionalPart;

  // Find the length of the whole part
  const wholeLength = wholePart.length;

  // Calculate the new position of the decimal point
  const newDecimalPosition = wholeLength + exp;

  let newWholePart: string;
  let newFractionalPart: string;

  // Handle cases where the new decimal position is within the number, or outside
  if (newDecimalPosition > 0) {
    if (newDecimalPosition >= combinedNumber.length) {
      // If the new decimal position is beyond the number length, pad with zeros
      combinedNumber =
        combinedNumber + '0'.repeat(newDecimalPosition - combinedNumber.length);
      newWholePart = combinedNumber;
      newFractionalPart = '';
    } else {
      // If the new decimal position is within the number length, split at the decimal point
      newWholePart = combinedNumber.slice(0, newDecimalPosition);
      newFractionalPart = combinedNumber.slice(newDecimalPosition);
    }
  } else {
    // If the new decimal position is negative or zero, pad with zeros in front
    newWholePart = '0';
    newFractionalPart = '0'.repeat(-newDecimalPosition) + combinedNumber;
  }

  return [newWholePart, newFractionalPart];
}

/**
 * The facts about a part of a `Complex` expression that its serializer
 * needs: is it zero, `1` or `-1`, is it negative. `null` when the part is
 * not a number literal (an exact part such as `['Sqrt', 2]`).
 *
 * A number literal written as a string of digits is read from its digits,
 * not only from its double: `2.5e-800` rounds to the double `0` and
 * `1.00000000000000000001` rounds to `1`, but the first is not zero and the
 * second is not one. A literal with at most 15 significant digits is equal
 * to `1` exactly when its double is.
 */
export function complexPartShape(x: MathJsonExpression | null | undefined): {
  isZero: boolean;
  isOne: boolean;
  isNegativeOne: boolean;
  isNegative: boolean;
} | null {
  const value = machineValue(x);
  if (value === null) return null;
  const fromDouble = {
    isZero: value === 0,
    isOne: value === 1,
    isNegativeOne: value === -1,
    isNegative: value < 0,
  };
  const literal = x ?? null;
  const digits =
    typeof literal === 'string'
      ? literal
      : isNumberObject(literal) && typeof literal.num === 'string'
        ? literal.num
        : undefined;
  if (digits === undefined || !Number.isFinite(value)) return fromDouble;
  const match = /^([+-]?)(\d*)\.?(\d*)(?:[eE][+-]?\d+)?$/.exec(digits.trim());
  if (match === null) return fromDouble;
  const significant = (match[2] + match[3])
    .replace(/^0+/, '')
    .replace(/0+$/, '');
  const isZero = significant.length === 0;
  const exact = significant.length <= 15;
  return {
    isZero,
    isOne: exact && value === 1,
    isNegativeOne: exact && value === -1,
    isNegative: !isZero && match[1] === '-',
  };
}
