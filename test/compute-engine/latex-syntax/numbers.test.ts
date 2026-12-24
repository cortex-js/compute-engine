import type { SerializeLatexOptions } from '../../../src/latex-syntax';
import { isNumber } from '../../../src/compute-engine/boxed-expression/type-guards';
import { exprToString, engine as ce } from '../../utils';

function parse(s: string) {
  return ce.parse(s);
}

/** parseVal checks that the result is a numericValue (or an integer) */
function parseVal(s: string): string | number {
  const expr = ce.parse(s);
  if (!isNumber(expr)) return NaN;
  const result = expr.numericValue;
  if (typeof result === 'number') return result;
  return result.toString();
}

describe('PARSING OF NUMBER', () => {
  test('Basic Parsing', () => {
    expect(parseVal('1')).toEqual(1);
    expect(parseVal('-1')).toEqual(-1);
    // A literal with a fraction part is a float, even when its value is an
    // integer: its numeric value is a big decimal, not a JavaScript integer
    expect(parseVal('1.0')).toEqual('1');
    expect(parseVal('-1.0')).toEqual('-1');
    expect(parseVal('-12.1234')).toEqual('-12.1234');
    expect(parseVal('-123 456.123 4')).toEqual('-123456.1234');
  });

  test('Parsing Exponents', () => {
    expect(parseVal('-12.1234 e 5')).toEqual('-1212340');
    expect(parseVal('-12.1234 E 5')).toEqual('-1212340');
    expect(parseVal('-12.1234e-5')).toEqual('-0.000121234');
    expect(parseVal('3 \\times 10 ^ 4')).toEqual(30000);
    expect(parse('1.234\\times 10^ { -5678 }')).toMatchInlineSnapshot(
      `1.234e-5678`
    );
    // Invalid exponent (decimal point in exponent)
    expect(parseVal('1.234\\times10^{1.234}')).toMatchInlineSnapshot(`NaN`);
  });

  test('Special Values', () => {
    expect(parseVal('+0')).toEqual(0);
    expect(parseVal('-0')).toEqual(0);
    expect(parseVal('-\\infty')).toEqual(-Infinity);
    expect(parseVal('\\mathrm{NaN}')).toEqual(NaN);
  });

  test('Exponent too large to materialize does not throw (regression)', () => {
    // `1e1000000000000000000000` has an exponent (1e21) far larger than any
    // digit string that can be allocated. Parsing must not throw a RangeError
    // ("Invalid string length"); it falls back to a machine ±∞ float, and the
    // result must be serializable through the public API without throwing.
    expect(() => parse('1e1000000000000000000000')).not.toThrow();
    const expr = parse('1e1000000000000000000000');
    // The exponent overflows to `+∞`, and a literal's public type is the
    // singleton naming its value (ruling O9); the tier below it is the
    // signed pair.
    expect(expr.type.toString()).toBe('+oo');
    expect(expr.type.matches('signed_infinity')).toBe(true);
    expect(() => expr.json).not.toThrow();
    expect(expr.re).toBe(Infinity);
    // The decimal-mantissa variant never reaches bigint() and crashed at
    // serialize time instead — same class, same fallback.
    expect(() => parse('1.5e1000000000000000000000').json).not.toThrow();
    expect(parse('1.5e1000000000000000000000').re).toBe(Infinity);
    expect(parse('-2.75e9999999999').re).toBe(-Infinity);
    // A legitimately large integer (100k digits) is still parsed exactly.
    expect(parse('1e100000').isInteger).toBe(true);
  });

  test('Parsing plus/minus', () => {
    expect(parseVal('+1')).toEqual(1);
    expect(parseVal('-1')).toEqual(-1);
    expect(parse('++1')).toMatchInlineSnapshot(`1`);
    expect(parse('-++1')).toMatchInlineSnapshot(`-1`);
    expect(parse('--1')).toMatchInlineSnapshot(`1`);
    expect(parse('-+-1')).toMatchInlineSnapshot(`1`);

    expect(parse('2--1')).toMatchInlineSnapshot(`3`);
    expect(parse('2++1')).toMatchInlineSnapshot(`3`);
  });

  test('Parsing invisible add/mixed fraction', () => {
    expect(parse('3\\frac14')).toMatchInlineSnapshot(
      `["Add", 3, ["Rational", 1, 4]]`
    );
    // Negative mixed fraction -> -(3 + 1/4), kept as a sum so that it is
    // written back as the mixed number `-3\frac{1}{4}`
    expect(parse('-3\\frac14')).toMatchInlineSnapshot(
      `["Add", -3, ["Rational", -1, 4]]`
    );
    expect(parse('3\\frac14+\\frac12')).toMatchInlineSnapshot(
      `["Rational", 15, 4]`
    );
  });

  test('Parsing numbers with repeating pattern', () => {
    expect(parse('1.(3)')).toMatchInlineSnapshot(`["Rational", 4, 3]`);
    expect(parse('0.(142857)')).toMatchInlineSnapshot(`["Rational", 1, 7]`);
    expect(exprToString(ce.expr({ num: '1.(3)' }))).toMatchInlineSnapshot(
      `["Rational", 4, 3]`
    );
    expect(exprToString(ce.expr({ num: '0.(142857)' }))).toMatchInlineSnapshot(
      `["Rational", 1, 7]`
    );
    expect(parse('x=.123')).toMatchInlineSnapshot(`["Equal", "x", 0.123]`);
    expect(parse('x=.123(45)')).toMatchInlineSnapshot(
      `["Equal", "x", ["Rational", 679, 5500]]`
    );
    expect(parse('x=-987.123(45)')).toMatchInlineSnapshot(
      `["Equal", "x", ["Rational", -5429179, 5500]]`
    );

    // Vinculum
    expect(parse('0.\\overline{142857}')).toMatchInlineSnapshot(
      `["Rational", 1, 7]`
    );

    // Dots
    expect(parse('1.\\overset{.}{3}')).toMatchInlineSnapshot(
      `["Rational", 4, 3]`
    );
    expect(parse('0.\\overset{.}{1}4285\\overset{.}{7}')).toMatchInlineSnapshot(
      `["Rational", 1, 7]`
    );

    // Parentheses
    expect(parse('1.54\\left(2345\\right)')).toMatchInlineSnapshot(
      `["Rational", 1542191, 999900]`
    );

    // Arc
    expect(parse('1.54\\overarc{2345}')).toMatchInlineSnapshot(
      `["Rational", 1542191, 999900]`
    );

    // Repeating number with no whole part
    expect(parse('.\\overline{1234}')).toMatchInlineSnapshot(
      `["Rational", 1234, 9999]`
    );

    // Repeating number with trailing dots
    expect(parse('.\\overline{1234}\\ldots')).toMatchInlineSnapshot(
      `["Rational", 1234, 9999]`
    );
  });

  // A float with repeating digits is written with its digits by default: a
  // repetend mark (`\overline{…}`) parses as an exact rational, so a LaTeX
  // round trip would change the float into an exact number.
  test('Serializing a float with short repeating digits writes the digits', () => {
    for (const src of ['1/3', '2/3', '1/6', '1/11', '1/7'])
      expect(ce.parse(src).N().latex).not.toContain('\\overline');
    expect(ce.parse('1/3').N().latex).toMatch(/^0\.333(\\,333)+/);
  });

  // RT-P0-5: when the `vinculum` notation is asked for, short repetends
  // (length 1-2) must serialize with a `\overline{…}` marker rather than a
  // fixed 6-copy expansion (`0.333\,333`), which reads as a terminating
  // decimal and changes the value by ~3e-7 on re-parse.
  test('Serializing short repeating decimals with the vinculum notation uses \\overline', () => {
    const vinculum = (src: string) =>
      ce.parse(src).N().toLatex({ repeatingDecimal: 'vinculum' });
    expect(vinculum('1/3')).toMatchInlineSnapshot(`0.\\overline{3}`);
    expect(vinculum('2/3')).toMatchInlineSnapshot(`0.\\overline{6}`);
    expect(vinculum('1/6')).toMatchInlineSnapshot(`0.1\\overline{6}`);
    expect(vinculum('1/11')).toMatchInlineSnapshot(`0.\\overline{09}`);
    // Longer repetends keep working
    expect(vinculum('1/7')).toMatchInlineSnapshot(`0.\\overline{142857}`);
  });

  test('Short repeating decimals round-trip through LaTeX', () => {
    for (const src of ['1/3', '2/3', '1/6', '1/11', '5/6']) {
      const original = ce.parse(src).N();
      const back = ce.parse(original.latex).N();
      const diff = Math.abs((back.sub(original).N().re as number) ?? 1);
      // Round-trip is value-preserving (well within working precision).
      expect(diff).toBeLessThan(1e-19);
    }
  });

  test('Parsing numbers with truncation mark', () => {
    expect(parse('x=.123\\ldots')).toMatchInlineSnapshot(
      `["Equal", "x", 0.123]`
    );
    expect(parse('x=.123\\ldots e4')).toMatchInlineSnapshot(
      `["Equal", "x", {num: "1230.0"}]`
    );
    expect(parse('x=.123\\ldots e4+1')).toMatchInlineSnapshot(
      `["Equal", "x", ["Add", 1, {num: "1230.0"}]]`
    );
    expect(parse('x=.123\\ldots e-423+1')).toMatchInlineSnapshot(
      `["Equal", "x", ["Add", 1, "1.23e-424"]]`
    );
  });

  test('Parsing numbers with INVALID truncation mark', () => {
    // Invalid: \ldots after repeating pattern
    expect(parse('x=.123(45)\\ldots')).toMatchInlineSnapshot(
      `["Equal", "x", ["Rational", 679, 5500]]`
    );
  });

  test('Parsing numbers with grouping', () => {
    expect(parse('123\\,456')).toMatchInlineSnapshot(`123456`);
    expect(parse('123\\,45\\,67')).toMatchInlineSnapshot(`1234567`);
    expect(parse('123\\,45\\,67.123\\,456\\,78')).toMatchInlineSnapshot(
      `1234567.12345678`
    );
  });

  test('Parsing numbers with spacing', () => {
    expect(parse('123\\,45\\,67.123\\,456\\,')).toMatchInlineSnapshot(
      `1234567.123456`
    );
    expect(parse('123\\,45\\,67.123\\,456\\,e5')).toMatchInlineSnapshot(
      `123456712345.6`
    );
    // With a decimal point, this is now treated as approximate (BigNumericValue)
    expect(parse('123\\,45\\,67.123\\,456\\,e12\\,345')).toMatchInlineSnapshot(
      `1.234567123456e+12351`
    );

    expect(parse('-1 2')).toMatchInlineSnapshot(`-12`);
  });

  test('Parsing whitespace with number sign', () => {
    expect(parseVal('  1')).toEqual(1);
    expect(parseVal('+ 1')).toEqual(1);
    expect(parseVal(' -  +   -   -1')).toEqual(-1);
  });

  // Desmos-style dot numbers: a trailing dot (`1.`) is the integer 1, and a
  // leading dot (`.85`) is 0.85. The dot must still work as the member-access
  // operator when followed by a letter (`1.x`), and `1.4` stays one number.
  describe('Desmos dot-number lexing', () => {
    test('Trailing-dot numbers', () => {
      expect(parse('1.')).toMatchInlineSnapshot(`1`);
      expect(parse('x>1.')).toMatchInlineSnapshot(`["Less", 1, "x"]`);
      // z^{1.} → z^1 → z, proving the exponent lexed as the integer 1.
      expect(parse('z^{1.}')).toMatchInlineSnapshot(`z`);
      expect(parse('\\{1.65>x>1.\\}')).toMatchInlineSnapshot(
        `["If", ["Less", 1, "x", 1.65], 1]`
      );
    });

    test('Trailing-dot number round-trips as a normal number', () => {
      expect(ce.parse('x>1.').latex).toMatchInlineSnapshot(`1\\lt x`);
      expect(ce.parse('1.').latex).toMatchInlineSnapshot(`1`);
    });

    test('Leading-dot numbers', () => {
      expect(parseVal('.85')).toEqual('0.85');
      expect(parse('.5+.5')).toMatchInlineSnapshot(`["Add", 0.5, 0.5]`);
      expect(parse('[.1,.2]')).toMatchInlineSnapshot(`["List", 0.1, 0.2]`);
    });

    test('1.4 stays a single number', () => {
      expect(parseVal('1.4')).toEqual('1.4');
    });

    test('Dot before a letter stays member access', () => {
      // `1.x` is member access (parses to PointX(1)), NOT `1` then `.x`.
      // Read RAW: a scalar receiver is an `incompatible-type` error at
      // canonicalization since 2026-08-10 (`PointX` no longer declares `any`
      // — Tycho item 116), which would bury the lexing this test is about.
      expect(ce.parse('1.x', { form: 'raw' })).toMatchInlineSnapshot(
        `["PointX", 1]`
      );
      // `1.\operatorname{count}` is member access, not a trailing-dot number.
      expect(parse('1.\\operatorname{count}')).toMatchInlineSnapshot(
        `["Length", 1]`
      );
    });

    test('Degenerate dot sequences produce errors, not misparses', () => {
      expect(parse('1.2.3').isValid).toBe(false);
      expect(parse('..5').isValid).toBe(false);
    });
  });

  test('Parsing digits', () => {
    // Numbers with decimal points are treated as approximate (BigNumericValue)
    // Number with exactly three digits after the decimal point
    expect(parseVal('3.423e4')).toEqual('34230');
    // Number with more than three, less than six digits after the decimal point
    expect(parseVal('3.42334e4')).toEqual('34233.4');
    // Number with more than 6 digits after the decimal point
    expect(parseVal('3.424242334e4')).toEqual('34242.42334');
  });

  test('Complex Numbers', () => {
    expect(parseVal('2i')).toMatchInlineSnapshot(`2i`);
    expect(parseVal('1-i')).toMatchInlineSnapshot(`(1 - i)`);
    expect(parseVal('2-3i')).toMatchInlineSnapshot(`(2 - 3i)`);
    expect(parseVal('-1.2345-5.6789i')).toMatchInlineSnapshot(
      `(-1.2345 - 5.6789i)`
    );
    // This is an expression (Add of a real and a complex), not a single number
    expect(parseVal('2-1.2345-5.6789i')).toMatchInlineSnapshot(`NaN`);
  });

  test('Rationals and radicals', () => {
    expect(parseVal('\\sqrt{2}')).toMatchInlineSnapshot(`sqrt(2)`);
    expect(parseVal('3\\sqrt{2}')).toMatchInlineSnapshot(`3sqrt(2)`);
    expect(parseVal('\\frac{3}{4}\\sqrt{2}')).toMatchInlineSnapshot(
      `3sqrt(2)/4`
    );
    // This is an expression, not a number, should be NaN
    expect(parseVal('\\sqrt{2.1}')).toMatchInlineSnapshot(`NaN`);

    // This is also an expression (not a small integer), so should be NaN
    expect(parseVal('\\sqrt{9007199254740997}')).toMatchInlineSnapshot(`NaN`);

    expect(parseVal('9007199254741033\\sqrt{3}')).toMatchInlineSnapshot(
      `9007199254741033sqrt(3)`
    );

    // We expect to get NaN because the radical is too large for this
    // to be represented as a numeric value
    expect(
      parseVal('9007199254741033\\sqrt{9007199254740997}')
    ).toMatchInlineSnapshot(`NaN`);
    expect(
      parseVal(
        '\\frac{9007199254741033}{9007199254740997}\\sqrt{9007199254740997}'
      )
    ).toMatchInlineSnapshot(`NaN`);
  });

  test('Non-machine number', () => {
    // Exponent larger than 10^308 (Number.MAX_VALUE = 1.7976931348623157e+308)
    // With decimal point, treated as approximate BigNumericValue
    expect(ce.parse('421.35e+1000')).toMatchInlineSnapshot(`4.2135e+1002`);
    // Exponent smaller than 10^-323 (Number.MIN_VALUE = 5e-324)
    expect(ce.parse('421.35e-323')).toMatchInlineSnapshot(`4.2135e-321`);

    //  More than 15 digits
    expect(ce.parse('9007199234534554740991')).toMatchInlineSnapshot(
      `{num: "9007199234534554740991"}`
    );

    expect(ce.parse('900719923453434553453454740992')).toMatchInlineSnapshot(
      `{num: "900719923453434553453454740992"}`
    );
    expect(
      ce.parse(
        '900719923453434553982347938645934876598347659823479234879234867923487692348792348692348769234876923487692348769234876923487634876234876234987692348762348769234876348576453454740992123456789'
      )
    ).toMatchInlineSnapshot(`
      {
        num: "900719923453434553982347938645934876598347659823479234879234867923487692348792348692348769234876923487692348769234876923487634876234876234987692348762348769234876348576453454740992123456789"
      }
    `);
    // With decimal point, treated as approximate BigNumericValue
    expect(ce.parse('31324234.23423143\\times10^{5000}')).toMatchInlineSnapshot(
      `3.132423423423143e+5007`
    );
  });

  test('Non-finite numbers', () => {
    expect(parseVal('-\\infty')).toEqual(-Infinity);
    expect(parse('2+\\infty')).toMatchInlineSnapshot(
      `["Add", 2, "PositiveInfinity"]`
    );
    expect(parse('\\infty-\\infty')).toMatchInlineSnapshot(
      `["Subtract", "PositiveInfinity", "PositiveInfinity"]`
    );
    // Should not be interpreted as infinity
    expect(parseVal('\\frac{0}{0}')).toEqual(NaN);
  });

  test('Not numbers', () => {
    expect(parse('3\\times x')).toMatchInlineSnapshot(`["Multiply", 3, "x"]`);
    expect(parse('3\\times10^n')).toMatchInlineSnapshot(
      `["Multiply", 3, ["Power", 10, "n"]]`
    );
    expect(parseVal('\\frac{2}{0}')).toMatchInlineSnapshot(`~oo`);
    expect(parseVal('\\operatorname{NaN}')).toEqual(NaN);
  });

  test('Scientific notation with a braced base {10}', () => {
    // `{10}` reads the same as `10`, in both grammars
    const raw = (s: string, strict: boolean) =>
      ce.parse(s, { strict, form: 'raw' }).json;
    const pairs: [string, string][] = [
      ['2\\times{10}^{-1}', '2\\times10^{-1}'],
      ['4.35\\times{10}^2', '4.35\\times10^2'],
      ['2\\times{10}^3', '2\\times10^{3}'],
      ['a/2\\times{10}^3', 'a/2\\times10^{3}'],
      ['2\\cdot{10}^{2}', '2\\cdot10^{2}'],
      ['-2\\times{10}^{3}', '-2\\times10^{3}'],
      ['2\\times{10}^{+3}', '2\\times10^{+3}'],
      ['2 \\times {10}^{-3}', '2 \\times 10^{-3}'],
      // Not a number with either spelling
      ['2\\cdot{10}^2', '2\\cdot10^2'],
    ];
    for (const strict of [true, false])
      for (const [braced, plain] of pairs)
        expect(raw(braced, strict)).toEqual(raw(plain, strict));

    expect(raw('2\\times{10}^{-1}', true)).toEqual(0.2);
    expect(raw('a/2\\times{10}^3', true)).toEqual(['Divide', 'a', 2000]);
  });

  test('Not scientific notation with a braced base', () => {
    const raw = (s: string) => ce.parse(s, { form: 'raw' }).json;
    expect(raw('{10}^{3}')).toEqual(['Power', 10, 3]);
    expect(raw('2\\times{10}^{n}')).toEqual([
      'Multiply',
      2,
      ['Power', 10, 'n'],
    ]);
    expect(raw('2\\times{11}^{3}')).toEqual(['Multiply', 2, ['Power', 11, 3]]);
  });

  test('Bigints', () => {
    expect(parse('9007199254741033')).toMatchInlineSnapshot(
      `{num: "9007199254741033"}`
    );
  });

  // Numbers with decimal points are approximate, without are exact
  test('Decimal vs integer representation', () => {
    // With decimal point -> approximate BigNumericValue
    expect(parseVal('6.02e23')).toMatchInlineSnapshot(`6.02e+23`);
    expect(ce.parse('6.02e23').numericValue?.constructor.name).toBe(
      'BigNumericValue'
    );

    // Without decimal point -> exact ExactNumericValue (bigint)
    expect(parseVal('602e21')).toMatchInlineSnapshot(`602e+21`);
    expect(ce.parse('602e21').numericValue?.constructor.name).toBe(
      'ExactNumericValue'
    );

    // Very large exponent with decimal -> still approximate (not huge bigint)
    expect(parseVal('6.02e250')).toMatchInlineSnapshot(`6.02e+250`);
    expect(ce.parse('6.02e250').numericValue?.constructor.name).toBe(
      'BigNumericValue'
    );
  });
});

describe('SERIALIZATION OF NUMBERS', () => {
  test('Auto', () => {
    const format: Partial<SerializeLatexOptions> = {
      notation: 'auto',
      avoidExponentsInRange: null,
      exponentProduct: '\\times',
    };
    const reformat = (s: string) => {
      return ce.parse(s).toLatex(format);
    };
    expect(reformat('0')).toMatchInlineSnapshot(`0`);
    expect(reformat('0.00001')).toMatchInlineSnapshot(`0.000\\,01`);
    expect(reformat('0.0123')).toMatchInlineSnapshot(`0.012\\,3`);
    expect(reformat('0.001')).toMatchInlineSnapshot(`0.001`);
    expect(reformat('0.123')).toMatchInlineSnapshot(`0.123`);
    expect(reformat('5')).toMatchInlineSnapshot(`5`);
    expect(reformat('5.1234')).toMatchInlineSnapshot(`5.123\\,4`);
    expect(reformat('42')).toMatchInlineSnapshot(`42`);
    expect(reformat('420')).toMatchInlineSnapshot(`420`);
    expect(reformat('700')).toMatchInlineSnapshot(`700`);
    expect(reformat('1420')).toMatchInlineSnapshot(`1\\,420`);
    expect(reformat('1420.567')).toMatchInlineSnapshot(`1\\,420.567`);
    expect(reformat('12420')).toMatchInlineSnapshot(`12\\,420`);
    expect(reformat('7000')).toMatchInlineSnapshot(`7\\,000`);
    expect(reformat('12420\\times10^{7}')).toMatchInlineSnapshot(
      `124\\,200\\,000\\,000`
    );
    expect(reformat('12420.54\\times10^{7}')).toMatchInlineSnapshot(
      `124\\,205\\,400\\,000.0`
    );

    // *NOT* a repeating pattern (fewer digits than precision)
    expect(reformat('1.234234234')).toMatchInlineSnapshot(`1.234\\,234\\,234`);
  });

  test('Scientific', () => {
    const reformat = (s: string) =>
      ce.parse(s).toLatex({
        notation: 'scientific',
        avoidExponentsInRange: null,
        exponentProduct: '\\times',
      });
    expect(reformat('0')).toMatchInlineSnapshot(`0`);
    expect(reformat('1')).toMatchInlineSnapshot(`1`);
    expect(reformat('0.00001')).toMatchInlineSnapshot(`1.0\\times10^{-5}`);
    expect(reformat('0.0123')).toMatchInlineSnapshot(`1.23\\times10^{-2}`);
    expect(reformat('0.001')).toMatchInlineSnapshot(`1.0\\times10^{-3}`);
    expect(reformat('0.123')).toMatchInlineSnapshot(`1.23\\times10^{-1}`);
    expect(reformat('5')).toMatchInlineSnapshot(`5`);
    expect(reformat('5.1234')).toMatchInlineSnapshot(`5.123\\,4`);
    expect(reformat('42')).toMatchInlineSnapshot(`4.2\\times10^{1}`);
    expect(reformat('420')).toMatchInlineSnapshot(`4.2\\times10^{2}`);
    expect(reformat('700')).toMatchInlineSnapshot(`7\\times10^{2}`);
    expect(reformat('1420')).toMatchInlineSnapshot(`1.42\\times10^{3}`);
    expect(reformat('1420.567')).toMatchInlineSnapshot(
      `1.420\\,567\\times10^{3}`
    );
    expect(reformat('12420')).toMatchInlineSnapshot(`1.242\\times10^{4}`);
    expect(reformat('7000')).toMatchInlineSnapshot(`7\\times10^{3}`);
    expect(reformat('12420\\times10^{7}')).toMatchInlineSnapshot(
      `1.242\\times10^{11}`
    );
    expect(reformat('12420.54\\times10^{7}')).toMatchInlineSnapshot(
      `1.242\\,054\\times10^{11}`
    );
    expect(reformat('70000')).toMatchInlineSnapshot(`7\\times10^{4}`);

    // *NOT* a repeating pattern (fewer digits than precision)
    expect(reformat('1.234234234')).toMatchInlineSnapshot(`1.234\\,234\\,234`);
  });

  test('Engineering', () => {
    const reformat = (s: string) =>
      ce.parse(s).toLatex({
        notation: 'engineering',
        avoidExponentsInRange: null,
        exponentProduct: '\\times',
      });
    expect(reformat('0')).toMatchInlineSnapshot(`0`);
    expect(reformat('1')).toMatchInlineSnapshot(`1`);
    expect(reformat('0.00001')).toMatchInlineSnapshot(`10.0\\times10^{-6}`);
    expect(reformat('0.0123')).toMatchInlineSnapshot(`12.3\\times10^{-3}`);
    expect(reformat('0.001')).toMatchInlineSnapshot(`1.0\\times10^{-3}`);
    expect(reformat('0.123')).toMatchInlineSnapshot(`123.0\\times10^{-3}`);
    expect(reformat('5')).toMatchInlineSnapshot(`5`);
    expect(reformat('5.1234')).toMatchInlineSnapshot(`5.123\\,4`);
    expect(reformat('42')).toMatchInlineSnapshot(`42`);
    expect(reformat('420')).toMatchInlineSnapshot(`420`);
    expect(reformat('700')).toMatchInlineSnapshot(`700`);
    expect(reformat('1420')).toMatchInlineSnapshot(`1.42\\times10^{3}`);
    expect(reformat('1420.567')).toMatchInlineSnapshot(
      `1.420\\,567\\times10^{3}`
    );
    expect(reformat('12420')).toMatchInlineSnapshot(`12.42\\times10^{3}`);
    expect(reformat('7000')).toMatchInlineSnapshot(`7\\times10^{3}`);
    expect(reformat('12420\\times10^{7}')).toMatchInlineSnapshot(
      `124.2\\times10^{9}`
    );
    expect(reformat('12420.54\\times10^{7}')).toMatchInlineSnapshot(
      `124.205\\,4\\times10^{9}`
    );
    expect(reformat('70000')).toMatchInlineSnapshot(`70\\times10^{3}`);

    // *NOT* a repeating pattern (fewer digits than precision)
    expect(reformat('1.234234234')).toMatchInlineSnapshot(`1.234\\,234\\,234`);
  });

  test('Number with lakh digit grouping', () => {
    const format = (num: string) =>
      ce.expr({ num }).toLatex({ digitGroup: 'lakh' });

    expect(format('12345678')).toMatchInlineSnapshot(`1\\,23\\,45\\,678`);
    expect(format('12345678.12345678')).toMatchInlineSnapshot(
      `1\\,23\\,45\\,678.123\\,456\\,78`
    );
    expect(format('1234')).toMatchInlineSnapshot(`1\\,234`);
    expect(format('123')).toMatchInlineSnapshot(`123`);
    expect(
      ce
        .expr({ num: '-123456789' })
        .toLatex({ digitGroup: 'lakh', digitGroupSeparator: ',' })
    ).toMatchInlineSnapshot(`-12,34,56,789`);
  });

  test('scientific notation within avoidExponentsInRange', () => {
    const result = ce.expr(1 / 7000000).toLatex({
      notation: 'scientific',
    });
    expect(result).toMatchInlineSnapshot(
      `1.428\\,571\\,428\\,571\\,428\\,5\\cdot10^{-7}`
    );
  });

  test('scientific notation outside avoidExponentsInRange', () => {
    const result = ce.expr(1 / 70000000).toLatex({
      notation: 'scientific',
    });
    expect(result).toMatchInlineSnapshot(
      `1.428\\,571\\,428\\,571\\,428\\,6\\cdot10^{-8}`
    );
  });

  test('auto notation within avoidExponentsInRange', () => {
    const result = ce.expr(1 / 7000000).toLatex({
      notation: 'auto',
    });
    expect(result).toMatchInlineSnapshot(
      `0.000\\,000\\,142\\,857\\,142\\,857\\,142\\,85`
    );
  });

  test('auto notation outside avoidExponentsInRange', () => {
    const result = ce.expr(1 / 70000000).toLatex({
      notation: 'auto',
    });
    expect(result).toMatchInlineSnapshot(
      `1.428\\,571\\,428\\,571\\,428\\,6\\cdot10^{-8}`
    );
  });

  test('adaptiveScientific notation within avoidExponentsInRange', () => {
    const result = ce.expr(1 / 7000000).toLatex({
      notation: 'adaptiveScientific',
    });
    expect(result).toMatchInlineSnapshot(
      `0.000\\,000\\,142\\,857\\,142\\,857\\,142\\,85`
    );
  });

  test('adaptiveScientific notation outside avoidExponentsInRange', () => {
    const result = ce.expr(1 / 70000000).toLatex({
      notation: 'adaptiveScientific',
    });
    expect(result).toMatchInlineSnapshot(
      `1.428\\,571\\,428\\,571\\,428\\,6\\cdot10^{-8}`
    );
  });

  // Issue #284: Scientific notation should normalize mantissa regardless of
  // internal representation (bigint vs float)
  test('Scientific notation normalization of large numbers', () => {
    const reformat = (s: string) =>
      ce.parse(s).toLatex({
        notation: 'scientific',
        avoidExponentsInRange: null,
        exponentProduct: '\\times',
      });

    // These numbers are stored as bigints internally, but should still
    // produce normalized scientific notation output
    expect(reformat('6.02e23')).toMatchInlineSnapshot(`6.02\\times10^{23}`);
    expect(reformat('602e21')).toMatchInlineSnapshot(`6.02\\times10^{23}`);
    expect(reformat('6020e20')).toMatchInlineSnapshot(`6.02\\times10^{23}`);

    // Negative large numbers
    expect(reformat('-6.02e23')).toMatchInlineSnapshot(`-6.02\\times10^{23}`);

    // Numbers with more significant digits
    expect(reformat('6.022e23')).toMatchInlineSnapshot(`6.022\\times10^{23}`);
    expect(reformat('6.02214076e23')).toMatchInlineSnapshot(
      `6.022\\,140\\,76\\times10^{23}`
    );

    // Very large exponents
    expect(reformat('1.23e100')).toMatchInlineSnapshot(`1.23\\times10^{100}`);
    expect(reformat('123e98')).toMatchInlineSnapshot(`1.23\\times10^{100}`);
  });

  test('Adaptive scientific notation normalization of large numbers', () => {
    const reformat = (s: string) =>
      ce.parse(s).toLatex({
        notation: 'adaptiveScientific',
        exponentProduct: '\\times',
      });

    // These should produce normalized scientific notation (outside avoid range)
    expect(reformat('6.02e23')).toMatchInlineSnapshot(`6.02\\times10^{23}`);
    expect(reformat('602e21')).toMatchInlineSnapshot(`6.02\\times10^{23}`);
    expect(reformat('-6.02e23')).toMatchInlineSnapshot(`-6.02\\times10^{23}`);
  });

  test('Scientific notation edge cases', () => {
    const reformat = (s: string) =>
      ce.parse(s).toLatex({
        notation: 'scientific',
        avoidExponentsInRange: null,
        exponentProduct: '\\times',
      });

    // Very small numbers (negative exponents)
    expect(reformat('1.23e-100')).toMatchInlineSnapshot(`1.23\\times10^{-100}`);
    expect(reformat('123e-102')).toMatchInlineSnapshot(`1.23\\times10^{-100}`);
    expect(reformat('-1.23e-100')).toMatchInlineSnapshot(
      `-1.23\\times10^{-100}`
    );

    // Very large exponents
    expect(reformat('1.23e400')).toMatchInlineSnapshot(`1.23\\times10^{400}`);
    expect(reformat('1.23e-400')).toMatchInlineSnapshot(`1.23\\times10^{-400}`);

    // Single digit mantissa
    expect(reformat('5e10')).toMatchInlineSnapshot(`5\\times10^{10}`);
    expect(reformat('5e-10')).toMatchInlineSnapshot(`5.0\\times10^{-10}`);

    // Edge case: mantissa with trailing zeros
    expect(reformat('1.20e5')).toMatchInlineSnapshot(`1.2\\times10^{5}`);
    expect(reformat('120e3')).toMatchInlineSnapshot(`1.2\\times10^{5}`);
  });

  test('Engineering notation with large numbers', () => {
    const reformat = (s: string) =>
      ce.parse(s).toLatex({
        notation: 'engineering',
        avoidExponentsInRange: null,
        exponentProduct: '\\times',
      });

    // Engineering notation uses exponents that are multiples of 3
    // 6.02e23 -> exponent 23 rounds to 21, so 602e21
    expect(reformat('6.02e23')).toMatchInlineSnapshot(`602.0\\times10^{21}`);
    expect(reformat('6.02e24')).toMatchInlineSnapshot(`6.02\\times10^{24}`);
    expect(reformat('6.02e25')).toMatchInlineSnapshot(`60.2\\times10^{24}`);
  });

  test('Number with repeating pattern', () => {
    // A repeating-decimal *literal* now boxes as an exact Rational (which
    // serializes as a fraction), so exercise the four repeatingDecimal
    // serialization styles on a float, where pattern detection applies.
    const format = (p: string) =>
      ce
        .parse('1/7')
        .N()
        .toLatex({ repeatingDecimal: p as any });
    expect(format('vinculum')).toMatchInlineSnapshot(`0.\\overline{142857}`);
    expect(format('dots')).toMatchInlineSnapshot(
      `0.\\overset{\\cdots}{1}42857\\overset{\\cdots}{7}`
    );
    expect(format('parentheses')).toMatchInlineSnapshot(`0.(142857)`);
    expect(format('arc')).toMatchInlineSnapshot(`0.\\wideparen{142857}`);
  });
});

// REVIEW.md C6: a typo (`\wideparent`) in the repeating-decimal lookahead broke
// the arc notation after a *leading* decimal separator — `.\wideparen{3}`
// failed while `0.\wideparen{3}` worked.
describe('Repeating decimal arc after a leading separator (REVIEW.md C6)', () => {
  test('.\\wideparen{3} parses like 0.\\wideparen{3}', () => {
    const withLeadingZero = exprToString(parse('0.\\wideparen{3}'));
    const withoutLeadingZero = exprToString(parse('.\\wideparen{3}'));
    expect(withoutLeadingZero).toBe(withLeadingZero);
    expect(withoutLeadingZero).toBe(`["Rational", 1, 3]`);
  });
});

// An imaginary part outside the double range (`10^{-800}`, `10^{800}`) is
// held exactly (a rational) or as a big decimal, never as the double it
// rounds to (`0`, `Infinity`). The LaTeX serializer reads the digits of the
// part, not its double, so the round trip parse → serialize → parse keeps the
// value. Design note: `docs/plans/2026-09-27-big-decimal-imaginary-part.md`
// §2.5.
describe('Round trip of an imaginary part outside the double range', () => {
  for (const [latex, printed] of [
    ['10^{-800}i', '1e-800i'],
    ['10^{800}i', '1e+800i'],
  ] as const) {
    test(`${latex}, exact`, () => {
      const value = ce.parse(latex).evaluate();
      const again = ce.parse(value.latex).evaluate();
      expect(again.isSame(value)).toBe(true);
      expect(again.json).toEqual(value.json);
    });

    test(`${latex}, big-number form`, () => {
      const value = ce.parse(latex).N();
      expect(value.toString()).toBe(printed);
      const again = ce.parse(value.latex).N();
      expect(again.isSame(value)).toBe(true);
      expect(again.toString()).toBe(printed);
    });
  }

  test('an inexact part below the double range is not serialized as 0', () => {
    const value = ce.box(['Complex', 0, { num: '2.5e-800' }]);
    expect(value.latex).toBe('2.5\\cdot10^{-800}\\imaginaryI');
    expect(ce.parse(value.latex).isSame(value)).toBe(true);
  });

  test('a real part below the double range is not dropped', () => {
    const value = ce.box(['Complex', { num: '2.5e-800' }, 1]);
    expect(value.latex).toBe('2.5\\cdot10^{-800}+\\imaginaryI');
  });
});

test('CE-2822: auto notation applies the exponent range to plain floats', () => {
  const options: Partial<SerializeLatexOptions> = {
    avoidExponentsInRange: [-4, 5],
  };
  for (const n of [12345678.9, -12345678.9, 0.00001234, -0.00001234]) {
    const latex = ce.number(n).toLatex(options);
    expect(latex).toContain('10^{');
    expect(ce.parse(latex).N().re).toBe(n);
  }
  for (const n of [0.0001234, 123456.7, 12345678])
    expect(ce.number(n).toLatex(options)).not.toContain('10^{');
  expect(ce.box(['Multiply', 12345678.9, 'x']).toLatex(options)).toContain(
    '10^{7}'
  );
  expect(ce.number('12345678.912345678901').toLatex(options)).toContain(
    '10^{7}'
  );
});
