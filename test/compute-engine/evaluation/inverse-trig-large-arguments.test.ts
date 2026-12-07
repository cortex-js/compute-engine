import assert from 'node:assert/strict';
import { BigDecimal } from '../../../src/big-decimal';
import { ComputeEngine } from '../../../src/compute-engine';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { expectComplexClose } from '../fixtures/inverse-trig';

const ce = new ComputeEngine();
const nightly = process.env.CE_NIGHTLY === '1';

function value(
  engine: ComputeEngine,
  name: string,
  re: number,
  im = 0
): { re: number; im: number } {
  const arg =
    im === 0 ? engine.number(re) : engine.number(engine.complex(re, im));
  const result = engine.function(name, [arg]).N();
  return { re: result.re, im: result.im };
}

describe('boxed inverse trig at double-range boundaries', () => {
  test('the poles at ±1 and ±i', () => {
    for (const [name, re, im, expected] of [
      ['Artanh', 1, 0, '+oo'],
      ['Artanh', -1, 0, '-oo'],
      ['Arcoth', 1, 0, '+oo'],
      ['Arcoth', -1, 0, '-oo'],
      ['Arctan', 0, 1, '~oo'],
      ['Arccot', 0, -1, '~oo'],
    ] as const) {
      const arg = im === 0 ? ce.number(re) : ce.number(ce.complex(re, im));
      expect(ce.function(name, [arg]).N().toString()).toBe(expected);
    }
  });

  test.each([
    ['Arsech', 0.999999, 0, 0.0014142141516291261, 0],
    ['Arcoth', 0.999999, 0, 7.2543286192620472, -1.5707963267948966],
    ['Arccsc', 1e-320, 0, 1.5707963267948966, -737.52037693865456],
    ['Arcsec', 1e-320, 0, 0, 737.52037693865456],
    ['Arcsch', 1e-320, 0, 737.52037693865456, 0],
    ['Arsech', 1e-320, 0, 737.52037693865456, 0],
  ] as const)('%s(%p) uses the decimal input', (name, re, im, expRe, expIm) =>
    expectComplexClose(value(ce, name, re, im), [expRe, expIm])
  );

  test('LaTeX scientific notation and exact powers use the same dispatch', () => {
    for (const latex of ['\\arcsin(10^{300})', '\\arcsin(1e300)']) {
      const v = ce.parse(latex).N();
      expectComplexClose(
        { re: v.re, im: v.im },
        [1.5707963267948966, -691.46867507877365]
      );
    }
    const v = ce.parse('\\operatorname{arccosh}(-1000000)').N();
    expectComplexClose(
      { re: v.re, im: v.im },
      [14.508657738523969, 3.1415926535897932]
    );
  });

  test('an engine above machine precision gets the same values', () => {
    const big = new ComputeEngine();
    big.precision = 30;
    expectComplexClose(
      value(big, 'Arcsin', -1e6),
      [-1.5707963267948966, 14.508657738523969]
    );
    expectComplexClose(
      value(big, 'Arcsin', 1e300),
      [1.5707963267948966, -691.46867507877365]
    );
    // The real reciprocal functions are computed with big decimals.
    for (const [name, x, expected] of [
      ['Arcsch', -1e-8, '-19.1138279245123108065611637589'],
      ['Arcoth', 1e15, '1.00000000000000000000000000000e-15'],
      ['Arsech', 0.999999, '0.00141421415162912610776555069395'],
    ] as const) {
      const actual = big.bignum(
        big
          .function(name, [big.number(x)])
          .N()
          .toString()
      );
      const target = big.bignum(expected);
      expect(actual.sub(target).div(target).abs().lt(big.bignum('1e-28'))).toBe(
        true
      );
    }
  });
});

describe('boxed inverse trig outside the normal double range', () => {
  test('exact decimal powers survive machine projection and working-precision rounding', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    let v = machine.parse('\\arcsin(10^{400})').N();
    expectComplexClose(
      { re: v.re, im: v.im },
      [1.5707963267948966, -921.72718437817822]
    );
    v = machine.parse('\\operatorname{arcsec}(10^{-320})').N();
    expectComplexClose({ re: v.re, im: v.im }, [0, 737.52037693865456]);
    v = machine.parse('\\arcsin(10^{400}+10^{400}i)').N();
    expectComplexClose(
      { re: v.re, im: v.im },
      [0.78539816339744831, 922.07375796845819]
    );
    const big = new ComputeEngine();
    big.precision = 30;
    expect(big.parse('\\arcsin(10^{400})').N().toString()).toBe(
      '(1.57079632679489661923132169164 - 921.727184378178218916613813995i)'
    );
  });

  test('an exact argument stays symbolic under evaluate()', () => {
    expect(ce.parse('\\arcsin(10^{400})').evaluate().operator).toBe('Arcsin');
  });

  test('a float argument at a precision above machine', () => {
    const big = new ComputeEngine();
    big.precision = 30;
    const v = big.parse('\\arcsin(1.5\\times10^{400})').evaluate();
    // π/2 − i·ln(3·10⁴⁰⁰), mpmath
    expect(v.toString()).toBe(
      '(1.57079632679489661923132169164 - 922.132649486286383298591827111i)'
    );
  });

  test('an angle in degrees is converted before the rounding', () => {
    const deg = new ComputeEngine();
    deg.precision = 21;
    deg.angularUnit = 'deg';
    expect(deg.parse('\\arctan(10^{400})').N().toString()).toBe('90');
    expect(deg.parse('\\arcsin(-10^{-400})').N().toString()).toBe(
      '-5.72957795130823208768e-399'
    );
  });

  test('a subnormal float stays on the double kernels at machine precision', () => {
    // `ce.number(1e-320)` is the double nearest 10⁻³²⁰: at machine precision
    // the complex kernel reads that double, as before.
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expectComplexClose(value(machine, 'Arcsec', 1e-320), [0, 737.52038807153385]);
  });
});


describe('boxed inverse trig with a component outside the double range', () => {
  // A complex argument whose smaller part is too small for a double next to
  // the larger one (less than 10⁻²⁸⁰ times it). The sign of the smaller part
  // selects the side of a branch cut on the axis (`arcsin(2 + 10⁻⁴⁰⁰i)` is
  // above the cut), and a part of the value that the smaller part makes
  // nonzero keeps its size (`arccos(1 + 10⁻⁴⁰⁰i)`, at the branch point 1, is
  // `(1 − i)·10⁻²⁰⁰`). Expected values: mpmath at 1700 digits.
  const NEAR_AXIS: [string, MathJsonExpression, MathJsonExpression, string, string][] = [
    [
      'Arcsin',
      ['Power', 10, 400],
      1,
      '1.5707963267948966',
      '9.2172718437817822e+2',
    ],
    [
      'Arcsin',
      2,
      ['Power', 10, -400],
      '1.5707963267948966',
      '1.3169578969248167',
    ],
    [
      'Arcsin',
      2,
      ['Negate', ['Power', 10, -400]],
      '1.5707963267948966',
      '-1.3169578969248167',
    ],
    ['Arccos', 1, ['Power', 10, -400], '1.0e-200', '-1.0e-200'],
    [
      'Arsinh',
      ['Power', 10, -400],
      2,
      '1.3169578969248167',
      '1.5707963267948966',
    ],
    ['Arccos', ['Power', 10, 400], 1, '1.0e-400', '-9.2172718437817822e+2'],
    [
      'Artanh',
      2,
      ['Power', 10, -400],
      '5.4930614433405485e-1',
      '1.5707963267948966',
    ],
    [
      'Arcoth',
      ['Rational', 1, 2],
      ['Negate', ['Power', 10, -400]],
      '5.4930614433405485e-1',
      '1.5707963267948966',
    ],
    [
      'Arcsec',
      ['Rational', 1, 2],
      ['Power', 10, -400],
      '2.3094010767585031e-400',
      '1.3169578969248167',
    ],
    [
      'Arcsin',
      ['Power', 10, -400],
      ['Power', 10, -800],
      '1.0e-400',
      '1.0e-800',
    ],
    [
      'Arccos',
      ['Negate', ['Power', 10, 400]],
      ['Negate', ['Power', 10, -400]],
      '3.1415926535897932',
      '9.2172718437817822e+2',
    ],
    [
      'Arctan',
      ['Power', 10, -400],
      2,
      '1.5707963267948966',
      '5.4930614433405485e-1',
    ],
    [
      'Arctan',
      ['Negate', ['Power', 10, -400]],
      2,
      '-1.5707963267948966',
      '5.4930614433405485e-1',
    ],
    [
      'Arcosh',
      -3,
      ['Negate', ['Power', 10, -400]],
      '1.7627471740390861',
      '-3.1415926535897932',
    ],
    [
      'Arccsc',
      ['Rational', 1, 3],
      ['Negate', ['Power', 10, -400]],
      '1.5707963267948966',
      '1.7627471740390861',
    ],
    [
      'Arsech',
      -2,
      ['Power', 10, -400],
      '2.8867513459481288e-401',
      '-2.0943951023931955',
    ],
    [
      'Arsinh',
      ['Negate', ['Power', 10, 500]],
      3,
      '-1.1519856936775828e+3',
      '3.0e-500',
    ],
    // At a logarithmic branch point (±1 for artanh and arcoth, ±i for
    // arctan and arccot) a part grows as ln(1/δ).
    [
      'Artanh',
      1,
      ['Power', 10, -400],
      '460.86359218908911',
      '0.78539816339744831',
    ],
    [
      'Arcoth',
      1,
      ['Power', 10, -400],
      '460.86359218908911',
      '-0.78539816339744831',
    ],
    [
      'Artanh',
      -1,
      ['Negate', ['Power', 10, -400]],
      '-460.86359218908911',
      '-0.78539816339744831',
    ],
    [
      'Arctan',
      ['Power', 10, -400],
      1,
      '0.78539816339744831',
      '460.86359218908911',
    ],
    [
      'Arctan',
      ['Power', 10, -400],
      -1,
      '0.78539816339744831',
      '-460.86359218908911',
    ],
    [
      'Arccot',
      ['Power', 10, -400],
      1,
      '0.78539816339744831',
      '-460.86359218908911',
    ],
  ];

  const box = (
    engine: ComputeEngine,
    name: string,
    re: MathJsonExpression,
    im: MathJsonExpression
  ) =>
    engine
      .function(name, [
        engine.box(['Add', re, ['Multiply', ['Complex', 0, 1], im]]),
      ])
      .N();

  // Keep both sides of a cut, an exact branch point, and one small
  // component in each coordinate in the standard run.
  const big = new ComputeEngine({ precision: 30 });
  const machine = new ComputeEngine({ precision: 'machine' });
  const axisCases = nightly
    ? NEAR_AXIS
    : NEAR_AXIS.filter((_, i) => [1, 2, 3, 4, 5].includes(i));
  test.each(axisCases)(
    '%s(%j + %j·i) at 30 digits',
    (name, re, im, eRe, eIm) => {
      const v = box(big, name, re, im);
      const close = (x: BigDecimal, e: string) => {
        const target = new BigDecimal(e);
        if (target.isZero()) return x.isZero();
        return x.sub(target).div(target).abs().lt(new BigDecimal('4e-16'));
      };
      const vr = v.bignumRe ?? new BigDecimal(v.re);
      const vi = v.bignumIm ?? new BigDecimal(v.im);
      if (!close(vr, eRe) || !close(vi, eIm))
        throw new Error(`expected ${eRe} + ${eIm}i, got ${v.toString()}`);
    }
  );

  test('a larger part next to a branch point, closer than a double can tell, stays unevaluated', () => {
    // The double of 1 + 10⁻³⁰ is 1, and the kernels gave the value at the
    // branch point: arcosh(1 + 10⁻³⁰ + 10⁻⁴⁰⁰i) was 10⁻²⁰⁰(1 + i), where
    // mpmath gives 1.4142135623730950e−15 + 7.0710678118654752e−386i.
    const big = new ComputeEngine();
    big.precision = 50;
    const near = ['Add', 1, ['Power', 10, -30]] as const;
    const tiny = ['Power', 10, -400] as const;
    for (const [name, re, im] of [
      ['Arcosh', near, tiny],
      ['Arcsin', ['Negate', near], tiny],
      ['Artanh', near, tiny],
      ['Arctan', tiny, near],
      ['Arsinh', tiny, near],
    ] as const)
      expect(box(big, name, re, im).operator).toBe(name);
    // Farther from the branch point the double holds the distance well
    // enough. mpmath: arcosh(1.001 + 10⁻⁴⁰⁰i) =
    // 0.044717633608309310 + 2.2355091700494794e−399i.
    const v = box(big, 'Arcosh', ['Add', 1, ['Rational', 1, 1000]], tiny);
    expect(Math.abs(v.re / 0.04471763360830931 - 1)).toBeLessThan(1e-12);
  });

  test('a larger part next to a branch point that is not a double is corrected to its exact distance', () => {
    // The double of 100001/100000 is off by about 10⁻¹¹ of its distance
    // from 1, and that error is in the value too: the value is corrected to
    // the exact distance. Expected values: mpmath at 600 digits.
    const big = new ComputeEngine();
    big.precision = 50;
    const near = ['Rational', 100001, 100000] as const;
    const tiny = ['Power', 10, -400] as const;
    const relative = (x: BigDecimal | number, e: string) =>
      new BigDecimal(x)
        .sub(new BigDecimal(e))
        .div(new BigDecimal(e))
        .abs()
        .toNumber();
    for (const [name, re, im, eRe, eIm] of [
      ['Arcosh', near, tiny, '0.0044721322282280021', '2.236062387350809e-398'],
      ['Arcsin', near, tiny, '1.5707963267948966', '0.0044721322282280021'],
      [
        'Artanh',
        ['Add', 1, ['Power', 10, -10]],
        tiny,
        '11.859499055275201',
        '1.5707963267948966',
      ],
    ] as const) {
      const v = box(big, name, re, im);
      expect(v.operator).not.toBe(name);
      expect(relative(v.bignumRe ?? v.re, eRe)).toBeLessThan(1e-11);
      expect(relative(v.bignumIm ?? v.im, eIm)).toBeLessThan(1e-11);
    }
  });

  test.each(axisCases)(
    '%s(%j + %j·i) at machine precision',
    (name, re, im, eRe, eIm) => {
      const v = box(machine, name, re, im);
      expectComplexClose({ re: v.re, im: v.im }, [Number(eRe), Number(eIm)]);
    }
  );
});

test('a real operand on a cut uses working precision for both parts', () => {
  const big = new ComputeEngine();
  big.precision = 50;
  const result = big.box(['Arcsin', 2]).N();
  expect(result.bignumRe?.toString()).toBe(
    '1.5707963267948966192313216916397514420985846996876'
  );
  expect(result.bignumIm?.toString()).toBe(
    '-1.3169578969248167086250463473079684440269819714675'
  );
});

describe('A complex kernel value with a NaN part', () => {
  test('is NaN, and no assertion fails', () => {
    // At machine precision `10⁴⁰⁰ + i` is the double `Infinity + i`. Until
    // 2026-10-18 it reached the complex kernel of `sin`, which gave a NaN
    // part. Since then a value with an infinite real part and a finite
    // imaginary part is boxed as `+∞`, so `sin(10⁴⁰⁰ + i)` gives the
    // answer of `sin(10⁴⁰⁰)`: `+∞` is not in the carrier of `Sin`. A NaN
    // part from the host is still NaN.
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    const spy = jest.spyOn(console, 'assert');
    try {
      expect(machine.parse('\\sin(10^{400}+i)').N().toString()).toBe(
        machine.parse('\\sin(10^{400})').N().toString()
      );
      expect(machine.parse('\\sin(10^{400}+i)').N().operator).toBe('Error');
      expect(machine.number({ re: Infinity, im: NaN }).isNaN).toBe(true);
      expect(machine.number({ re: NaN, im: 1 }).isNaN).toBe(true);
      expect(spy.mock.calls.filter(([condition]) => !condition)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('boxed inverse trig on exact real inputs near ±1', () => {
  // ±(1 ± 10⁻⁴⁰⁰): a big decimal at the working precision, and a double, read
  // it as ±1, so `arcsin(1 + 10⁻⁴⁰⁰)` was the real π/2. The exact rational is
  // read again with the digits that tell it from ±1. Expected values: mpmath
  // at 1700 digits, on the side of each cut that the engine takes at ±1/2
  // and ±3/2.
  const NEAR_ONE: [string, MathJsonExpression, string, string][] = [
    [
      'Arcsin',
      ['Add', 1, ['Power', 10, -400]],
      '1.57079632679489661923132169164',
      '-1.41421356237309504880168872421e-200',
    ],
    [
      'Arcsin',
      ['Subtract', 1, ['Power', 10, -400]],
      '1.57079632679489661923132169164',
      '0',
    ],
    [
      'Arcsin',
      ['Negate', ['Add', 1, ['Power', 10, -400]]],
      '-1.57079632679489661923132169164',
      '1.41421356237309504880168872421e-200',
    ],
    [
      'Arcsin',
      ['Add', -1, ['Power', 10, -400]],
      '-1.57079632679489661923132169164',
      '0',
    ],
    [
      'Arccos',
      ['Add', 1, ['Power', 10, -400]],
      '0',
      '1.41421356237309504880168872421e-200',
    ],
    [
      'Arccos',
      ['Subtract', 1, ['Power', 10, -400]],
      '1.41421356237309504880168872421e-200',
      '0',
    ],
    [
      'Arccos',
      ['Negate', ['Add', 1, ['Power', 10, -400]]],
      '3.14159265358979323846264338328',
      '-1.41421356237309504880168872421e-200',
    ],
    [
      'Arccos',
      ['Add', -1, ['Power', 10, -400]],
      '3.14159265358979323846264338328',
      '0',
    ],
    [
      'Arcosh',
      ['Add', 1, ['Power', 10, -400]],
      '1.41421356237309504880168872421e-200',
      '0',
    ],
    [
      'Arcosh',
      ['Subtract', 1, ['Power', 10, -400]],
      '0',
      '1.41421356237309504880168872421e-200',
    ],
    [
      'Arcosh',
      ['Negate', ['Add', 1, ['Power', 10, -400]]],
      '1.41421356237309504880168872421e-200',
      '3.14159265358979323846264338328',
    ],
    [
      'Arcosh',
      ['Add', -1, ['Power', 10, -400]],
      '0',
      '3.14159265358979323846264338328',
    ],
    [
      'Artanh',
      ['Add', 1, ['Power', 10, -400]],
      '4.60863592189089109458306906998e+2',
      '-1.57079632679489661923132169164',
    ],
    [
      'Artanh',
      ['Subtract', 1, ['Power', 10, -400]],
      '4.60863592189089109458306906998e+2',
      '0',
    ],
    [
      'Artanh',
      ['Negate', ['Add', 1, ['Power', 10, -400]]],
      '-4.60863592189089109458306906998e+2',
      '1.57079632679489661923132169164',
    ],
    [
      'Artanh',
      ['Add', -1, ['Power', 10, -400]],
      '-4.60863592189089109458306906998e+2',
      '0',
    ],
    [
      'Arccsc',
      ['Add', 1, ['Power', 10, -400]],
      '1.57079632679489661923132169164',
      '0',
    ],
    [
      'Arccsc',
      ['Subtract', 1, ['Power', 10, -400]],
      '1.57079632679489661923132169164',
      '-1.41421356237309504880168872421e-200',
    ],
    [
      'Arccsc',
      ['Negate', ['Add', 1, ['Power', 10, -400]]],
      '-1.57079632679489661923132169164',
      '0',
    ],
    [
      'Arccsc',
      ['Add', -1, ['Power', 10, -400]],
      '-1.57079632679489661923132169164',
      '1.41421356237309504880168872421e-200',
    ],
    [
      'Arcsec',
      ['Add', 1, ['Power', 10, -400]],
      '1.41421356237309504880168872421e-200',
      '0',
    ],
    [
      'Arcsec',
      ['Subtract', 1, ['Power', 10, -400]],
      '0',
      '1.41421356237309504880168872421e-200',
    ],
    [
      'Arcsec',
      ['Negate', ['Add', 1, ['Power', 10, -400]]],
      '3.14159265358979323846264338328',
      '0',
    ],
    [
      'Arcsec',
      ['Add', -1, ['Power', 10, -400]],
      '3.14159265358979323846264338328',
      '-1.41421356237309504880168872421e-200',
    ],
    [
      'Arcoth',
      ['Add', 1, ['Power', 10, -400]],
      '4.60863592189089109458306906998e+2',
      '0',
    ],
    [
      'Arcoth',
      ['Subtract', 1, ['Power', 10, -400]],
      '4.60863592189089109458306906998e+2',
      '-1.57079632679489661923132169164',
    ],
    [
      'Arcoth',
      ['Negate', ['Add', 1, ['Power', 10, -400]]],
      '-4.60863592189089109458306906998e+2',
      '0',
    ],
    [
      'Arcoth',
      ['Add', -1, ['Power', 10, -400]],
      '-4.60863592189089109458306906998e+2',
      '1.57079632679489661923132169164',
    ],
    [
      'Arsech',
      ['Add', 1, ['Power', 10, -400]],
      '0',
      '1.41421356237309504880168872421e-200',
    ],
    [
      'Arsech',
      ['Subtract', 1, ['Power', 10, -400]],
      '1.41421356237309504880168872421e-200',
      '0',
    ],
    [
      'Arsech',
      ['Negate', ['Add', 1, ['Power', 10, -400]]],
      '0',
      '3.14159265358979323846264338328',
    ],
    [
      'Arsech',
      ['Add', -1, ['Power', 10, -400]],
      '1.41421356237309504880168872421e-200',
      '3.14159265358979323846264338328',
    ],
  ];

  const closeTo = (a: BigDecimal, e: string, tolerance: string): boolean => {
    const target = new BigDecimal(e);
    if (target.isZero()) return a.isZero();
    return a.sub(target).div(target).abs().lt(new BigDecimal(tolerance));
  };

  const big30 = new ComputeEngine({ precision: 30 });
  const big50 = new ComputeEngine({ precision: 50 });
  const machine = new ComputeEngine({ precision: 'machine' });
  const nearOneCases = nightly
    ? NEAR_ONE
    : NEAR_ONE.filter(
        ([head], i) => NEAR_ONE.findIndex(([name]) => head === name) === i
      );
  test.each(nearOneCases)('%s(%j) at 30 digits', (name, x, eRe, eIm) => {
    const v = big30.function(name, [big30.box(x)]).N();
    const vr = v.bignumRe ?? new BigDecimal(v.re);
    const vi = v.bignumIm ?? new BigDecimal(v.im);
    if (!closeTo(vr, eRe, '1e-27') || !closeTo(vi, eIm, '1e-27'))
      throw new Error(`expected ${eRe} + ${eIm}i, got ${v.toString()}`);
  });

  // At 50 digits the value next to ±1 keeps all its digits: the argument
  // is read with the digits that hold |x| ∓ 1 (mpmath at 400 digits).
  const NEAR_ONE_50: [string, MathJsonExpression, string, string][] = [
    [
      'Arcsin',
      ['Add', 1, ['Power', 10, -10]],
      '1.5707963267948966192313216916397514420985846996876',
      '-1.4142135623613099357821780971792877360394873290858e-5',
    ],
    [
      'Arcsin',
      ['Subtract', 1, ['Power', 10, -10]],
      '1.5707821846592727704297034743429381821152672681116',
      '0',
    ],
    [
      'Arcsin',
      ['Negate', ['Add', 1, ['Power', 10, -10]]],
      '-1.5707963267948966192313216916397514420985846996876',
      '1.4142135623613099357821780971792877360394873290858e-5',
    ],
    [
      'Arcsin',
      ['Add', 1, ['Power', 10, -40]],
      '1.5707963267948966192313216916397514420985846996876',
      '-1.4142135623730950488016887242096980785696600902639e-20',
    ],
    [
      'Arcsin',
      ['Subtract', 1, ['Power', 10, -40]],
      '1.5707963267948966192171795560160204916105678124455',
      '0',
    ],
    [
      'Arcsin',
      ['Negate', ['Add', 1, ['Power', 10, -40]]],
      '-1.5707963267948966192313216916397514420985846996876',
      '1.4142135623730950488016887242096980785696600902639e-20',
    ],
    [
      'Arcsin',
      ['Add', 1, ['Power', 10, -45]],
      '1.5707963267948966192313216916397514420985846996876',
      '-4.4721359549995793928183473374625524708812367188504e-23',
    ],
    [
      'Arcsin',
      ['Subtract', 1, ['Power', 10, -45]],
      '1.5707963267948966192312769702802014463046565162142',
      '0',
    ],
    [
      'Arccos',
      ['Add', 1, ['Power', 10, -10]],
      '0',
      '1.4142135623613099357821780971792877360394873290858e-5',
    ],
    [
      'Arccos',
      ['Subtract', 1, ['Power', 10, -10]],
      '1.4142135623848801618217296813259983317431575920216e-5',
      '0',
    ],
    [
      'Arccos',
      ['Negate', ['Add', 1, ['Power', 10, -10]]],
      '3.1415926535897932384626433832795028841971693993751',
      '-1.4142135623613099357821780971792877360394873290858e-5',
    ],
    [
      'Arccos',
      ['Add', 1, ['Power', 10, -40]],
      '0',
      '1.4142135623730950488016887242096980785696600902639e-20',
    ],
    [
      'Arccos',
      ['Subtract', 1, ['Power', 10, -40]],
      '1.41421356237309504880168872420969807856968366049e-20',
      '0',
    ],
    [
      'Arccos',
      ['Negate', ['Add', 1, ['Power', 10, -40]]],
      '3.1415926535897932384626433832795028841971693993751',
      '-1.4142135623730950488016887242096980785696600902639e-20',
    ],
    [
      'Arccos',
      ['Add', 1, ['Power', 10, -45]],
      '0',
      '4.4721359549995793928183473374625524708812367188504e-23',
    ],
    [
      'Arccos',
      ['Subtract', 1, ['Power', 10, -45]],
      '4.4721359549995793928183473374625524708812367195957e-23',
      '0',
    ],
    [
      'Arcosh',
      ['Add', 1, ['Power', 10, -10]],
      '1.4142135623613099357821780971792877360394873290858e-5',
      '0',
    ],
    [
      'Arcosh',
      ['Subtract', 1, ['Power', 10, -10]],
      '0',
      '1.4142135623848801618217296813259983317431575920216e-5',
    ],
    [
      'Arcosh',
      ['Negate', ['Add', 1, ['Power', 10, -10]]],
      '1.4142135623613099357821780971792877360394873290858e-5',
      '3.1415926535897932384626433832795028841971693993751',
    ],
    [
      'Arcosh',
      ['Add', 1, ['Power', 10, -40]],
      '1.4142135623730950488016887242096980785696600902639e-20',
      '0',
    ],
    [
      'Arcosh',
      ['Subtract', 1, ['Power', 10, -40]],
      '0',
      '1.41421356237309504880168872420969807856968366049e-20',
    ],
    [
      'Arcosh',
      ['Negate', ['Add', 1, ['Power', 10, -40]]],
      '1.4142135623730950488016887242096980785696600902639e-20',
      '3.1415926535897932384626433832795028841971693993751',
    ],
    [
      'Arcosh',
      ['Add', 1, ['Power', 10, -45]],
      '4.4721359549995793928183473374625524708812367188504e-23',
      '0',
    ],
    [
      'Arcosh',
      ['Subtract', 1, ['Power', 10, -45]],
      '0',
      '4.4721359549995793928183473374625524708812367195957e-23',
    ],
    [
      'Artanh',
      ['Add', 1, ['Power', 10, -10]],
      '1.1859499055275201074797948334150930155376590062407e+1',
      '-1.5707963267948966192313216916397514420985846996876',
    ],
    [
      'Artanh',
      ['Subtract', 1, ['Power', 10, -10]],
      '1.1859499055225201074797948334150888488709923395741e+1',
      '0',
    ],
    [
      'Artanh',
      ['Negate', ['Add', 1, ['Power', 10, -10]]],
      '-1.1859499055275201074797948334150930155376590062407e+1',
      '1.5707963267948966192313216916397514420985846996876',
    ],
    [
      'Artanh',
      ['Add', 1, ['Power', 10, -40]],
      '4.6398275450160886335068445154416372436059804839756e+1',
      '-1.5707963267948966192313216916397514420985846996876',
    ],
    [
      'Artanh',
      ['Subtract', 1, ['Power', 10, -40]],
      '4.6398275450160886335068445154416372436059754839756e+1',
      '0',
    ],
    [
      'Artanh',
      ['Negate', ['Add', 1, ['Power', 10, -40]]],
      '-4.6398275450160886335068445154416372436059804839756e+1',
      '1.5707963267948966192313216916397514420985846996876',
    ],
    [
      'Artanh',
      ['Add', 1, ['Power', 10, -45]],
      '5.2154738182646000545113423791127282955062533561578e+1',
      '-1.5707963267948966192313216916397514420985846996876',
    ],
    [
      'Artanh',
      ['Subtract', 1, ['Power', 10, -45]],
      '5.2154738182646000545113423791127282955062533561078e+1',
      '0',
    ],
    [
      'Arccsc',
      ['Add', 1, ['Power', 10, -10]],
      '1.5707821846592734775364846255351235265048744512715',
      '0',
    ],
    [
      'Arccsc',
      ['Subtract', 1, ['Power', 10, -10]],
      '1.5707963267948966192313216916397514420985846996876',
      '-1.4142135624320206139043683835255921720018552185588e-5',
    ],
    [
      'Arccsc',
      ['Negate', ['Add', 1, ['Power', 10, -10]]],
      '-1.5707821846592734775364846255351235265048744512715',
      '0',
    ],
    [
      'Arccsc',
      ['Add', 1, ['Power', 10, -40]],
      '1.5707963267948966192171795560160204916105678124455',
      '0',
    ],
    [
      'Arccsc',
      ['Subtract', 1, ['Power', 10, -40]],
      '1.5707963267948966192313216916397514420985846996876',
      '-1.414213562373095048801688724209698078569730800942e-20',
    ],
    [
      'Arccsc',
      ['Negate', ['Add', 1, ['Power', 10, -40]]],
      '-1.5707963267948966192171795560160204916105678124455',
      '0',
    ],
    [
      'Arccsc',
      ['Add', 1, ['Power', 10, -45]],
      '1.5707963267948966192312769702802014463046565162142',
      '0',
    ],
    [
      'Arccsc',
      ['Subtract', 1, ['Power', 10, -45]],
      '1.5707963267948966192313216916397514420985846996876',
      '-4.4721359549995793928183473374625524708812367210864e-23',
    ],
    [
      'Arcsec',
      ['Add', 1, ['Power', 10, -10]],
      '1.414213562314169483706610462791559371024841603774e-5',
      '0',
    ],
    [
      'Arcsec',
      ['Subtract', 1, ['Power', 10, -10]],
      '0',
      '1.4142135624320206139043683835255921720018552185588e-5',
    ],
    [
      'Arcsec',
      ['Negate', ['Add', 1, ['Power', 10, -10]]],
      '3.1415785114541700967678063171748749686034591509591',
      '0',
    ],
    [
      'Arcsec',
      ['Add', 1, ['Power', 10, -40]],
      '1.4142135623730950488016887242096980785696129498118e-20',
      '0',
    ],
    [
      'Arcsec',
      ['Subtract', 1, ['Power', 10, -40]],
      '0',
      '1.414213562373095048801688724209698078569730800942e-20',
    ],
    [
      'Arcsec',
      ['Negate', ['Add', 1, ['Power', 10, -40]]],
      '3.141592653589793238448501247655771933709152512133',
      '0',
    ],
    [
      'Arcsec',
      ['Add', 1, ['Power', 10, -45]],
      '4.4721359549995793928183473374625524708812367173597e-23',
      '0',
    ],
    [
      'Arcsec',
      ['Subtract', 1, ['Power', 10, -45]],
      '0',
      '4.4721359549995793928183473374625524708812367210864e-23',
    ],
    [
      'Arcoth',
      ['Add', 1, ['Power', 10, -10]],
      '1.1859499055275201074797948334150930155376590062407e+1',
      '0',
    ],
    [
      'Arcoth',
      ['Subtract', 1, ['Power', 10, -10]],
      '1.1859499055225201074797948334150888488709923395741e+1',
      '-1.5707963267948966192313216916397514420985846996876',
    ],
    [
      'Arcoth',
      ['Negate', ['Add', 1, ['Power', 10, -10]]],
      '-1.1859499055275201074797948334150930155376590062407e+1',
      '0',
    ],
    [
      'Arcoth',
      ['Add', 1, ['Power', 10, -40]],
      '4.6398275450160886335068445154416372436059804839756e+1',
      '0',
    ],
    [
      'Arcoth',
      ['Subtract', 1, ['Power', 10, -40]],
      '4.6398275450160886335068445154416372436059754839756e+1',
      '-1.5707963267948966192313216916397514420985846996876',
    ],
    [
      'Arcoth',
      ['Negate', ['Add', 1, ['Power', 10, -40]]],
      '-4.6398275450160886335068445154416372436059804839756e+1',
      '0',
    ],
    [
      'Arcoth',
      ['Add', 1, ['Power', 10, -45]],
      '5.2154738182646000545113423791127282955062533561578e+1',
      '0',
    ],
    [
      'Arcoth',
      ['Subtract', 1, ['Power', 10, -45]],
      '5.2154738182646000545113423791127282955062533561078e+1',
      '-1.5707963267948966192313216916397514420985846996876',
    ],
    [
      'Arsech',
      ['Add', 1, ['Power', 10, -10]],
      '0',
      '1.414213562314169483706610462791559371024841603774e-5',
    ],
    [
      'Arsech',
      ['Subtract', 1, ['Power', 10, -10]],
      '1.4142135624320206139043683835255921720018552185588e-5',
      '0',
    ],
    [
      'Arsech',
      ['Negate', ['Add', 1, ['Power', 10, -10]]],
      '0',
      '3.1415785114541700967678063171748749686034591509591',
    ],
    [
      'Arsech',
      ['Add', 1, ['Power', 10, -40]],
      '0',
      '1.4142135623730950488016887242096980785696129498118e-20',
    ],
    [
      'Arsech',
      ['Subtract', 1, ['Power', 10, -40]],
      '1.414213562373095048801688724209698078569730800942e-20',
      '0',
    ],
    [
      'Arsech',
      ['Negate', ['Add', 1, ['Power', 10, -40]]],
      '0',
      '3.141592653589793238448501247655771933709152512133',
    ],
    [
      'Arsech',
      ['Add', 1, ['Power', 10, -45]],
      '0',
      '4.4721359549995793928183473374625524708812367173597e-23',
    ],
    [
      'Arsech',
      ['Subtract', 1, ['Power', 10, -45]],
      '4.4721359549995793928183473374625524708812367210864e-23',
      '0',
    ],
  ];

  const nearOneAt50 = nightly
    ? NEAR_ONE_50
    : NEAR_ONE_50.filter(
        ([head], i) => NEAR_ONE_50.findIndex(([name]) => head === name) === i
      );
  test.each(nearOneAt50)('%s(%j) at 50 digits', (name, x, eRe, eIm) => {
    const v = big50.function(name, [big50.box(x)]).N();
    const vr = v.bignumRe ?? new BigDecimal(v.re);
    const vi = v.bignumIm ?? new BigDecimal(v.im);
    if (!closeTo(vr, eRe, '1e-47') || !closeTo(vi, eIm, '1e-47'))
      throw new Error(`expected ${eRe} + ${eIm}i, got ${v.toString()}`);
  });

  test.each(nearOneCases)('%s(%j) at machine precision', (name, x, eRe, eIm) => {
    const v = machine.function(name, [machine.box(x)]).N();
    expectComplexClose({ re: v.re, im: v.im }, [Number(eRe), Number(eIm)]);
  });
});

describe('inverse trig evaluates its operand once', () => {
  // The exact operand is evaluated again only when it is built from number
  // literals with arithmetic (`isLiteralArithmetic`): a `Random()` operand
  // must not draw twice. The draw after the expression is the second draw
  // of the frame, as after `Random()` alone.
  const tail = (engine: ComputeEngine, body: MathJsonExpression) =>
    engine
      .box(['WithRandomSeed', 7, ['Block', ['List', body], ['Random']]])
      .evaluate().re;
  test.each<[string, MathJsonExpression]>([
    ['Arcsin', ['Add', 1, ['Random']]],
    ['Arccos', ['Multiply', 0, ['Random']]],
    ['Arsinh', ['Multiply', ['Complex', 0, 1], ['Add', 1, ['Random']]]],
    ['Arctan', ['Add', 1, ['Random']]],
    ['Arcosh', ['Multiply', -1, ['Random']]],
  ])('%s(%j) draws once', (name, operand) => {
    for (const precision of ['machine', 30] as const) {
      const engine = new ComputeEngine();
      engine.precision = precision;
      expect(tail(engine, [name, operand])).toBe(tail(engine, ['Random']));
      expect(tail(engine, ['N', [name, operand]])).toBe(
        tail(engine, ['N', ['Sin', operand]])
      );
    }
  });
});

describe('inverse trig bounds exact reevaluation', () => {
  test('returns without computing the huge exact operand', () => {
    // The exact value of `(10^{1000}+1)^{10000}` has 10⁷ digits: the hook
    // that reads the exact operand bounds the digits before it evaluates.
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    for (const latex of [
      '\\arcsin((10^{1000}+1)^{10000})',
      '\\arcsin(((10^{10}+1)^{1000}+1)^{10000})',
    ]) {
      const expr = machine.parse(latex);
      const start = Date.now();
      expr.N();
      // The time depends on the load of the machine, so the limit is asserted
      // only in a `CE_PERF=1` run. The test then still checks that `.N()` does
      // not throw or hang.
      if (process.env.CE_PERF === '1')
        expect(Date.now() - start).toBeLessThan(200);
    }
  });
});

describe('Arctan: the type of a symbol operand', () => {
  test('a valueless symbol is typed from the signature', () => {
    // The `canonical` handler of `Arctan` runs the validation that a head
    // without one runs, so the operand is typed as before.
    const engine = new ComputeEngine();
    const expr = engine.box(['Arctan', 'y']);
    expr.evaluate();
    assert(isFunction(expr, 'Arctan'));
    expect(expr.op1.type.toString()).toBe('complex | signed_infinity');
  });
});

describe('an exact real argument next to a branch point, at machine precision (CE-180.2)', () => {
  // Reference values from mpmath at 30 digits:
  // acoth(1 + 1e-10) = 11.8594990552752010747976340739
  // acosh(1 + 1e-10) = 1.41421356236130993578262255631e-5
  test.each([
    ['Arcoth', 11.8594990552752],
    ['Arcosh', 1.41421356236131e-5],
  ])('%s(1 + 10^-10) reads the exact sum, not its double', (name, expected) => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    // A sum of two exact literals, not the single rational that
    // `1 + 1/10^10` folds to.
    const arg = machine.parse('1+10^{-10}');
    const v = machine.function(name, [arg]).N();
    expect(Math.abs(v.re / expected - 1)).toBeLessThan(1e-14);
  });
});
