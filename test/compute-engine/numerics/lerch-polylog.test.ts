import { Complex } from 'complex.js';
import { lerchPhiComplex } from '../../../src/compute-engine/numerics/lerch-phi';
import { polylogComplex } from '../../../src/compute-engine/numerics/numeric-complex';
import {
  polylogOrderComplex,
  polylogOrderReal,
} from '../../../src/compute-engine/numerics/polylog';
import { polylog } from '../../../src/compute-engine/numerics/special-functions';

// Numerical reference values use mpmath (60 digits for the at-one cases).
describe('PolyLog at z = 1', () => {
  test.each([-20, -4.038, -2, -1, -0.5, 0, 0.5, 1])(
    'a real order of %s gives a pole',
    (order) => expect(polylogOrderReal(order, 1)).toBe(Infinity)
  );

  test.each([
    [1.5, 2.612375348685488],
    [2, Math.PI ** 2 / 6],
  ])('a real order of %s gives the zeta value', (order, expected) => {
    expect(polylogOrderReal(order, 1)).toBeCloseTo(expected, 13);
  });

  test('a complex order below Re s = 1 has an unsigned pole', () => {
    const value = polylogOrderComplex(new Complex(0.5, 2), Complex.ONE);
    expect(value.re).toBe(Infinity);
    expect(value.im).toBe(Infinity);
  });

  test('a complex order on Re s = 1 has no limit', () => {
    expect(polylogOrderComplex(new Complex(1, 2), Complex.ONE).isNaN()).toBe(
      true
    );
  });

  test('a complex order above Re s = 1 gives the zeta value', () => {
    const value = polylogOrderComplex(new Complex(3, 1), Complex.ONE);
    expect(value.re).toBeCloseTo(1.1072144084314092, 13);
    expect(value.im).toBeCloseTo(-0.14829086717817535, 13);
  });

  test.each([
    [0.999999, 0.6358020068028402, -0.4185646307830527],
    [0.999999999, 0.54677517259632, -0.40865080063982127],
  ])('the complex order 1 + 2i stays bounded at z = %s', (z, re, im) => {
    const value = polylogOrderComplex(new Complex(1, 2), new Complex(z));
    expect(value.re).toBeCloseTo(re, 12);
    expect(value.im).toBeCloseTo(im, 12);
  });
});

describe('integer-order PolyLog kernels', () => {
  test.each([
    [2, 0.5, 0.5822405264650125],
    [3, 0.5, 0.5372131936080402],
    [2, 0.75, 0.978469392930305],
  ])('the real kernel at order %s and z = %s', (order, z, expected) => {
    expect(polylog(order, z)).toBeCloseTo(expected, 14);
  });

  test.each([
    [2, new Complex(2), Math.PI ** 2 / 4, -Math.PI * Math.LN2],
    [4, new Complex(2), 2.4278628067547032, -0.17437130002545306],
    [2, Complex.I, -(Math.PI ** 2) / 48, 0.915965594177219],
  ] as const)('the complex kernel at order %s and z = %s', (order, z, re, im) => {
    const value = polylogComplex(new Complex(order), z);
    expect(value.re).toBeCloseTo(re, 13);
    expect(value.im).toBeCloseTo(im, 13);
  });
});

test('LerchPhi at z = a = 1 gives the zeta value below Re s = 1', () => {
  const value = lerchPhiComplex(Complex.ONE, new Complex(0.5, 2), Complex.ONE);
  expect(value?.re).toBeCloseTo(0.44054565034082944, 13);
  expect(value?.im).toBeCloseTo(-0.31164633843573973, 13);
});
