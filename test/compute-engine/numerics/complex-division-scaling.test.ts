import { Complex } from 'complex.js';
import { MachineNumericValue } from '../../../src/compute-engine/numeric-value/machine-numeric-value';
import { BigNumericValue } from '../../../src/compute-engine/numeric-value/big-numeric-value';
import {
  complexDivide,
  complexInverse,
  complexQuotient,
  scaledComplexDivide,
} from '../../../src/compute-engine/numerics/numeric-complex';

import { close, expectComplex, HUGE, TINY, INV_HUGE, INV_TINY } from '../fixtures/complex-division';

describe('SCALED COMPLEX DIVISION: numeric-value methods', () => {
  test('MachineNumericValue.div and .inv', () => {
    const one = new MachineNumericValue(1);
    const huge = new MachineNumericValue({ re: HUGE, im: HUGE });
    const tiny = new MachineNumericValue({ re: TINY, im: TINY });
    expectComplex(one.div(huge), INV_HUGE);
    expectComplex(one.div(tiny), INV_TINY);
    expectComplex(huge.inv(), INV_HUGE);
    expectComplex(tiny.inv(), INV_TINY);
    expectComplex(huge.div(new MachineNumericValue({ re: 1, im: 1 })), {
      re: HUGE,
      im: 0,
    });
  });

  test('BigNumericValue.div and .inv', () => {
    const one = new BigNumericValue(1);
    const huge = new BigNumericValue({ re: HUGE, im: HUGE });
    const tiny = new BigNumericValue({ re: TINY, im: TINY });
    expectComplex(one.div(huge), INV_HUGE);
    expectComplex(one.div(tiny), INV_TINY);
    expectComplex(huge.inv(), INV_HUGE);
    expectComplex(tiny.inv(), INV_TINY);
    expectComplex(huge.div(new BigNumericValue({ re: 1, im: 1 })), {
      re: HUGE,
      im: 0,
    });
  });
});

describe('SCALED COMPLEX DIVISION: helpers', () => {
  test('scaledComplexDivide', () => {
    expectComplex(scaledComplexDivide(1, 0, HUGE, HUGE), INV_HUGE);
    expectComplex(scaledComplexDivide(1, 0, TINY, TINY), INV_TINY);
    expectComplex(scaledComplexDivide(HUGE, HUGE, 1, 1), { re: HUGE, im: 0 });
  });

  test('complexQuotient scales a subnormal numerator part', () => {
    // 1e-300 / (1e-10 + 1e-10i) = 1e-300(1 − i)/(2e-10) = 5e-291 − 5e-291i.
    // The textbook numerator 1e-300 · 1e-10 is subnormal and has lost digits.
    const q = complexQuotient(1e-300, 0, 1e-10, 1e-10);
    expect(close(q.re, 0.5e-290, 1e-15)).toBe(true);
    expect(close(q.im, -0.5e-290, 1e-15)).toBe(true);
  });

  test('complexQuotient keeps the textbook formula for ordinary values', () => {
    // Bit for bit the formula the numeric values used before.
    const [a, b, c, d] = [3, 4, 1, 2];
    const den = c * c + d * d;
    expect(complexQuotient(a, b, c, d)).toEqual({
      re: (a * c + b * d) / den,
      im: (b * c - a * d) / den,
    });
  });

  test('complexDivide and complexInverse', () => {
    const r = complexDivide(new Complex(1, 0), new Complex(HUGE, HUGE));
    expectComplex(r, INV_HUGE);
    expectComplex(complexInverse(new Complex(TINY, TINY)), INV_TINY);
    expectComplex(complexInverse(new Complex(HUGE, HUGE)), INV_HUGE);
  });

  test('complexDivide matches Complex.div for ordinary values, bit for bit', () => {
    const pairs: [Complex, Complex][] = [
      [new Complex(3, 4), new Complex(1, 2)],
      [new Complex(-1.5, 0.25), new Complex(7, -3)],
      [new Complex(2, -9), new Complex(0.1, 0.3)],
    ];
    for (const [a, b] of pairs) {
      const expected = a.div(b);
      const actual = complexDivide(a, b);
      expect([actual.re, actual.im]).toEqual([expected.re, expected.im]);
    }
  });

  test('complexDivide and complexInverse keep the Complex.div edge values', () => {
    const cases: [Complex, Complex][] = [
      [new Complex(1, 1), new Complex(0, 0)],
      [new Complex(0, 0), new Complex(0, 0)],
      [new Complex(1, 1), new Complex(Infinity, 0)],
      [new Complex(Infinity, 0), new Complex(1, 1)],
      [new Complex(NaN, 0), new Complex(1, 1)],
      [new Complex(1, 1), new Complex(NaN, 1)],
    ];
    for (const [a, b] of cases) {
      const expected = a.div(b);
      const actual = complexDivide(a, b);
      expect([actual.re, actual.im]).toEqual([expected.re, expected.im]);
    }
    for (const z of [
      new Complex(0, 0),
      new Complex(Infinity, 1),
      new Complex(NaN, 1),
    ]) {
      const expected = z.inverse();
      const actual = complexInverse(z);
      expect([actual.re, actual.im]).toEqual([expected.re, expected.im]);
    }
  });
});
