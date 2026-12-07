import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';

//
// F(φ|0) = E(φ|0) = φ for every φ (DLMF 19.6.1), the infinities included.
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

  for (const head of ['EllipticF', 'EllipticE']) {
    test(`${head} compiled gives the amplitude at 0, ±∞ included`, () => {
      const f = compile(ce.box([head, 'x', 0] as never), { fallback: false })
        .run as unknown as (p: { x: number }) => number;
      for (const x of [2.5, -7, 1e9, Infinity, -Infinity])
        expect(f({ x })).toBe(x);
    });
  }
});
