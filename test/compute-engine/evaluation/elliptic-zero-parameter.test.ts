import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';

//
// F(φ|0) = E(φ|0) = φ for every φ (DLMF 19.6.1), the infinities included.
// Π(0; φ|m) = F(φ|m) and Π(0|m) = K(m).
//

const ce = new ComputeEngine();
ce.declare('x', 'real');

// [head, amplitude, exact value, numeric value]
const cases: [string, unknown, string, string][] = [
  ['EllipticF', 'PositiveInfinity', '+oo', '+oo'],
  ['EllipticF', 'NegativeInfinity', '-oo', '-oo'],
  ['EllipticE', 'PositiveInfinity', '+oo', '+oo'],
  ['EllipticE', 'NegativeInfinity', '-oo', '-oo'],
  ['EllipticF', 'x', 'x', 'x'],
  ['EllipticE', 'x', 'x', 'x'],
  ['EllipticF', ['Divide', 'Pi', 4], '1/4 * pi', '0.785398163397448309616'],
  ['EllipticE', 3, '3', '3'],
  ['EllipticE', 1.5, '1.5', '1.5'],
];

describe('Incomplete elliptic integrals at the parameter 0', () => {
  for (const [head, phi, exact, numeric] of cases) {
    const json = [head, phi, 0];
    test(`${JSON.stringify(json)} = ${exact} (evaluate)`, () => {
      expect(
        ce
          .box(json as never)
          .evaluate()
          .toString()
      ).toBe(exact);
    });
    test(`${JSON.stringify(json)} = ${numeric} (N)`, () => {
      expect(
        ce
          .box(json as never)
          .N()
          .toString()
      ).toBe(numeric);
    });
  }

  test('the parse route', () => {
    expect(
      ce.parse('\\operatorname{EllipticF}(x, 0)').evaluate().toString()
    ).toBe('x');
  });

  test('a float parameter answers an infinite amplitude', () => {
    expect(
      ce
        .box(['EllipticF', 'PositiveInfinity', 0.0] as never)
        .evaluate()
        .toString()
    ).toBe('+oo');
  });

  test('a nonzero parameter at an infinite amplitude stays symbolic', () => {
    expect(
      ce.box(['EllipticF', 'PositiveInfinity', 0.5] as never).evaluate()
        .operator
    ).toBe('EllipticF');
  });

  // Π(0; φ|m) = F(φ|m) and Π(0|m) = K(m) (DLMF 19.6.1)
  const zeroCharacteristic: [unknown[], string, string][] = [
    [['EllipticPi', 0, 'PositiveInfinity', 0], '+oo', '+oo'],
    [['EllipticPi', 0, 'NegativeInfinity', 0], '-oo', '-oo'],
    [['EllipticPi', 0, 'x', 0], 'x', 'x'],
    [['EllipticPi', 0, 2, 0], '2', '2'],
    [['EllipticPi', 0, 'x', 'm'], 'EllipticF(x, m)', 'EllipticF(x, m)'],
    [['EllipticPi', 0, 'm'], 'EllipticK(m)', 'EllipticK(m)'],
    [['EllipticPi', 0, 0], '1/2 * pi', '1.57079632679489661923'],
    [
      ['EllipticPi', { num: '0.0' }, 'x', 0.5],
      'EllipticF(x, 0.5)',
      'EllipticF(x, 0.5)',
    ],
    [
      ['EllipticPi', 0, 'PositiveInfinity', 0.5],
      'EllipticF(+oo, 0.5)',
      'EllipticF(+oo, 0.5)',
    ],
  ];
  for (const [json, exact, numeric] of zeroCharacteristic) {
    test(`${JSON.stringify(json)} = ${exact} (evaluate)`, () => {
      expect(
        ce
          .box(json as never)
          .evaluate()
          .toString()
      ).toBe(exact);
    });
    test(`${JSON.stringify(json)} = ${numeric} (N)`, () => {
      expect(
        ce
          .box(json as never)
          .N()
          .toString()
      ).toBe(numeric);
    });
  }

  test('Π(0; φ|m) and Π(0|m) agree with F(φ|m) and K(m)', () => {
    const value = (json: unknown) => ce.box(json as never).N().re;
    expect(value(['EllipticPi', 0, 0.7, 0.3])).toBeCloseTo(
      value(['EllipticF', 0.7, 0.3]),
      14
    );
    expect(value(['EllipticPi', 0, 0.3])).toBeCloseTo(
      value(['EllipticK', 0.3]),
      14
    );
    // A float characteristic keeps the numeric evaluation of an exact
    // amplitude and parameter.
    expect(
      ce
        .box(['EllipticPi', { num: '0.0' }, 2, ['Rational', 1, 2]] as never)
        .evaluate()
        .toString()
    ).toBe('2.44438263606111877992');
  });

  for (const head of ['EllipticF', 'EllipticE']) {
    test(`${head} compiled gives the amplitude at 0, ±∞ included`, () => {
      const f = compile(ce.box([head, 'x', 0] as never), { fallback: false })
        .run as unknown as (p: { x: number }) => number;
      for (const x of [2.5, -7, 1e9, Infinity, -Infinity])
        expect(f({ x })).toBe(x);
    });
  }

  test('EllipticPi compiled at the characteristic 0 gives EllipticF', () => {
    const f = compile(ce.box(['EllipticPi', 0, 'x', 0] as never), {
      fallback: false,
    }).run as unknown as (p: { x: number }) => number;
    for (const x of [2.5, -7, 1e9, Infinity, -Infinity])
      expect(f({ x })).toBe(x);
  });
});
