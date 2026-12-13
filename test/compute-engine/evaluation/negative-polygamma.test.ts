import { ComputeEngine } from '../../../src/compute-engine.js';

const ce = new ComputeEngine();

// Independent 77-digit quadrature of (x−t)^(−n−2) ln Γ(t)/(−n−2)!
// from t=0 to x. Include both sides of the series split and a shift.
const values: [number, number, string][] = [
  [-2, 0.5, '0.80371984962968171015199302017288909374027413505668375'],
  [-3, 1.25, '0.93670531688017976380140091873412800471877180463381927'],
  [-4, 3, '3.4744874724072401715341424092354265275522865806762346'],
  [-5, 0.5, '0.0071125933114072694340431290571292807436350190968537201'],
  [-5, 3, '3.2653972234602609332660968688884814650286324760478075'],
];

describe('repeated real integrals of LogGamma', () => {
  test('machine and decimal kernels agree with quadrature', () => {
    const saved = ce.precision;
    try {
      for (const precision of ['machine', 50, 25] as const) {
        ce.precision = precision;
        for (const [n, x, expected] of values) {
          const actual = ce.expr(['PolyGamma', n, x]).N();
          expect(Math.abs(actual.re / Number(expected) - 1)).toBeLessThan(
            1e-13
          );
          if (precision !== 'machine')
            expect(actual.bignumRe?.toPrecision(precision - 2).toString()).toBe(
              ce
                .bignum(expected)
                .toPrecision(precision - 2)
                .toString()
            );
        }
      }
    } finally {
      ce.precision = saved;
    }
  });

  test('exact calls and unsupported arguments stay symbolic', () => {
    expect(ce.expr(['PolyGamma', -3, 2]).evaluate().operator).toBe('PolyGamma');
    for (const x of [0, -1, -0.5, ce.I, 'x'])
      expect(ce.expr(['PolyGamma', -3, x]).N().operator).toBe('PolyGamma');
    expect(ce.expr(['PolyGamma', -6, 1]).N().operator).toBe('PolyGamma');
  });

  test('decimal work limits decline without rounding down to doubles', () => {
    const saved = ce.precision;
    try {
      ce.precision = 'machine';
      const large = ce.expr(['PolyGamma', -2, 2000000]).N().re;
      expect(large / 26017303806269.225).toBeCloseTo(1, 13);
      expect(ce.expr(['PolyGamma', -5, 1e80]).N().operator).toBe('PolyGamma');
      ce.precision = 50;
      expect(ce.expr(['PolyGamma', -2, 1025]).N().operator).toBe('PolyGamma');
      ce.precision = 150;
      const third = ce.expr(['PolyGamma', -2, ['Rational', 1, 3]]).N();
      // Independent integral of ln Γ from 0 to 1/3 at 175 digits.
      expect(third.bignumRe?.toString()).toBe(
        '0.67657130097389904840267491595562383453111726959764' +
        '53872421320235081610407043651009405567271311453595' +
        '93141896236580072184525626606641526894862843062735'
      );
      ce.precision = 161;
      expect(ce.expr(['PolyGamma', -2, 2]).N().operator).toBe('PolyGamma');
    } finally {
      ce.precision = saved;
    }
  });

  test('derivatives climb the order ladder across integer shifts', () => {
    for (const n of [-5, -4, -3, -2]) {
      const at = (x: number) => ce.expr(['PolyGamma', n, x]).N().re;
      for (const x of [0.5, 1, 2, 4.25]) {
        const h = 1e-5;
        const d = (at(x + h) - at(x - h)) / (2 * h);
        expect(d).toBeCloseTo(ce.expr(['PolyGamma', n + 1, x]).N().re, 8);
      }
    }
  });
});
