import { Complex } from 'complex.js';
import { polygammaComplex } from '../../../src/compute-engine/numerics/numeric-complex';
import { digamma, polygamma, trigamma } from '../../../src/compute-engine/numerics/special-functions';

// Machine ψ and ψ₁ for x < 0 by reflection, against mpmath (30 digits). The
// reflection took sin(πx) and tan(πx) as `Math.sin(Math.PI * x)` and
// `Math.tan(Math.PI * x)`, which lose relative precision near an integer:
// ψ(−10.000000001) was off by 1.5e-7 and ψ₁(−10.000000001) by 3.1e-7.
describe('DIGAMMA AND TRIGAMMA NEAR A NEGATIVE INTEGER', () => {
  const cases: [number, number, number][] = [
    // [x, ψ(x), ψ₁(x)]
    [-1.000001, 1000000.4228639568022, 1000000000167.1782104],
    [-0.999999, -999999.57718426430315, 999999999945.13360463],
    [-3.0001, 10001.255817042408529, 100000003.00563118426],
    [-10.000000001, 999999919.61138843275, 999999834519278542.92],
    [-100.25, 7.7542389592086454484, 19.729283325349363344],
  ];
  for (const [x, psi, psi1] of cases) {
    test(`ψ(${x}) and ψ₁(${x})`, () => {
      expect(Math.abs(digamma(x) / psi - 1)).toBeLessThan(1e-13);
      expect(Math.abs(trigamma(x) / psi1 - 1)).toBeLessThan(1e-13);
    });
  }
});

describe('machine PolyGamma accuracy', () => {
  test('machine ψ⁽³⁾(2.5) ≈ 0.22390584881725206 (was 3.7 digits)', () => {
    expect(Math.abs(polygamma(3, 2.5) / 0.22390584881725206 - 1)).toBeLessThan(1e-13);
  });

  test('machine ψ⁽⁵⁾(10) ≈ 3.059451621172682e-4 (was 1.7 digits)', () => {
    expect(Math.abs(polygamma(5, 10) / 3.059451621172682e-4 - 1)).toBeLessThan(1e-13);
  });

  test('machine ψ⁽⁶⁾(0.5) ≈ -92203.45792380303', () => {
    expect(Math.abs(polygamma(6, 0.5) / -92203.45792380303 - 1)).toBeLessThan(1e-13);
  });


  test('machine ψ⁽²⁰⁰⁾(300.5) ≈ -1.4573267844436623e-123 (was NaN)', () => {
    const value = polygamma(200, 300.5);
    const expected = -1.4573267844436623001e-123;
    expect(Math.abs(value / expected - 1)).toBeLessThan(1e-11);
  });
});

function expectComplexRelative(
  got: { re: number; im: number },
  expectedRe: number,
  expectedIm: number,
  tolerance = 1e-12
) {
  const mag = Math.hypot(expectedRe, expectedIm);
  expect(
    Math.hypot(got.re - expectedRe, (got.im ?? 0) - expectedIm) / mag
  ).toBeLessThan(tolerance);
}

describe('complex PolyGamma (issue #340)', () => {
  const cases: [number, number, number, number, number][] = [
    // m, re, im, expectedRe, expectedIm
    [0, 1, 2, 0.71459151537397753, 1.3208072826422302],
    [1, 1, 2, 0.12493116214094458, -0.47782555014722975],
    [2, 0.5, 0.5, 3.5118107201640979, 4.5167701079330644],
    [0, -1, 0.5, 0.47111364277054065, 3.1126885749596478],
    [3, -2.5, 1, -2.9032639066963831, -0.049043066010140604],
    [8, 3, 4, 0.0024855495077171479, 0.021497119388720992],
    [0, 2, -3, 1.2079807107101509, -1.1041296805875762],
    [4, -0.5, 2, 0.1109929312671876, 0.20144924087670596],
  ];


  test.each(cases)('PolyGamma(%p, %p + %pi)', (m, re, im, er, ei) => {
    expectComplexRelative(polygammaComplex(m, new Complex(re, im)), er, ei, 1e-9);
  });
});

describe('PolyGamma of an order above 100 next to a half-integer (CE-189)', () => {
  // The polynomial in cot(πz) is the only form that does not cancel there; its
  // coefficients overflow a double from order 120 on, so they are carried
  // with a power-of-two exponent. Reference values: mpmath at 30 digits.
  test.each([
    [120, -0.5, 1e-5, -3.2987648555065279e177, 8.6073259540523873e232],
    [120, -0.5, 1e-4, -3.2986577240756578e177, 8.6064735137703544e233],
  ])('PolyGamma(%p, %p + %pi)', (m, re, im, er, ei) => {
    const v = polygammaComplex(m, new Complex(re, im));
    expectComplexRelative(v, er, ei, 1e-12);
  });
});
