import { Complex } from 'complex.js';
import { BigDecimal } from '../../../src/big-decimal';
import { ComputeEngine } from '../../../src/compute-engine';
import { hypergeometric2F1Complex } from '../../../src/compute-engine/numerics/numeric-complex';
import {
  bigHypergeometric2F1,
  bigHypergeometricPFQ,
  bigHypergeometricPFQComplex,
  hypergeometric2F1,
} from '../../../src/compute-engine/numerics/special-functions';

describe('GAUSS HYPERGEOMETRIC ₂F₁: CANCELLATION AND SLOW CONVERGENCE', () => {
  // Reference values from mpmath 1.4 hyp2f1 (mp.dps = 30 or 70).
  const rel = (r: { re: number; im: number }, re: number, im: number) =>
    Math.hypot(r.re - re, r.im - im) / Math.hypot(re, im);

  // ₂F₁(½, ½+m; 3/2; 2.5+i) through the 1 − 1/z formula: its series
  // ₂F₁(1, ½; 3/2−m; w) has terms that shrink below ε·sum (or underflow to
  // 0) before they grow again near n = m, and the sum used to stop there
  // with a relative error of 1 for m ≥ 41.
  test.each([
    [60.5, 0.0132129072203262185329305575701, 0.0686091095322326088919432227347],
    [95.5, 0.0104924975323882294577031401878, 0.0544831580561519332205868526268],
  ])('₂F₁(½, %d; 3/2; 2.5 + i)', (b, re, im) => {
    const r = hypergeometric2F1Complex(
      new Complex(0.5, 0),
      new Complex(b, 0),
      new Complex(1.5, 0),
      new Complex(2.5, 1)
    );
    expect(rel(r, re, im)).toBeLessThan(1e-11);
  });

  test('a polynomial of degree 1e20 returns NaN at once', () => {
    const start = Date.now();
    const r = hypergeometric2F1Complex(
      new Complex(-1e20, 0),
      new Complex(0.5, 0),
      new Complex(1.5, 0),
      new Complex(2, 0)
    );
    // The time depends on the load of the machine, so the limit is asserted
    // only in a `CE_PERF=1` run. The NaN check below does not depend on time.
    if (process.env.CE_PERF === '1')
      expect(Date.now() - start).toBeLessThan(1000);
    expect(Number.isNaN(r.re)).toBe(true);
  });

  test('a polynomial whose terms cancel is NaN, not wrong digits: ₂F₁(−100, 1; 2; 0.9)', () => {
    // The terms reach 1e24 for a value of 0.011.
    const r = hypergeometric2F1Complex(
      new Complex(-100, 0),
      new Complex(1, 0),
      new Complex(2, 0),
      new Complex(0.9, 0)
    );
    expect(Number.isNaN(r.re)).toBe(true);
  });
});

describe('slowly converging real ₂F₁ series', () => {
  const cases: [[number, number, number, number], string][] = [
    [[102, 1, 2, 0.9], '1.100110011001100110011001100110011001100110011001100110011e+99'],
    [[50, 1, 2, 0.95], '1.20934469048616970998925886143931256713211600429645542427497e+62'],
    [[20.5, 1.5, 3, 0.99], '2.71203213966410486597234418245988801216354998889910247738128e+36'],
    [[0.5, 0.5, 1, 0.999], '3.08196070869881629860053972066904513637649051472030934300473'],
  ];

  test.each(cases)('machine ₂F₁(%j)', (args, ref) => {
    const value = hypergeometric2F1(...args);
    expect(Math.abs(value / Number(ref) - 1)).toBeLessThan(1e-12);
  });

  const nightly = process.env.CE_NIGHTLY === '1';
  const context = new ComputeEngine();
  test.each(nightly ? cases : cases.slice(0, 1))('50-digit ₂F₁(%j)', (args, ref) => {
    const [a, b, c, z] = args.map((x) => new BigDecimal(x));
    const value = bigHypergeometric2F1(context, a, b, c, z, 50);
    const target = new BigDecimal(ref);
    expect(value.sub(target).div(target).abs().lt(new BigDecimal('1e-44'))).toBe(true);
  });
});

describe('HYPERGEOMETRIC 2F1 Γ FACTORS OUT OF RANGE OF A DOUBLE', () => {
  // References: mpmath 1.4.1 hyp2f1 (mp.dps = 50) at the same double
  // arguments. The Γ quotient of the Gauss summation at z = 1 and of the
  // connection formula at 1 − z has a numerator or a denominator that
  // overflows: Γ(145.156)·Γ(49.036) is about 1e311. The quotient was 0,
  // and the result was a wrong finite number (shown after each case).
  test.each([
    // Pfaff map to the case below (−8.2e-23)
    [[-75.504, 49.036, 69.652, -1.33], 9.2983728979155207896504e22, 1e-14],
    // connection formula at 1 − z (−1.5e-50)
    [[-75.504, 20.616, 69.652, 0.5708], 1.704802043558483444925595e-5, 1e-14],
    // Gauss summation at z = 1 (0)
    [[-75.504, 20.616, 69.652, 1], 3.725952279179264031949354e-8, 1e-14],
    // Γ(276.603) is itself out of range and comes from its log (NaN)
    [[117.59, -138.902, 137.701, 1], 4.496862817815133626825799e-58, 1e-11],
  ])('machine ₂F₁(%j)', (args, ref, tolerance) => {
    const [a, b, c, z] = args;
    const v = hypergeometric2F1(a, b, c, z);
    expect(Math.abs(v - ref) / Math.abs(ref)).toBeLessThan(tolerance);
  });

  // The log of Γ(1e10) is about 2.2e11 and the log of Γ(1e15) is about
  // 3.4e16. An error of a few units in the last place of such a log is a
  // relative error of about 1e-5 in Γ(1e10), and of more than 1 in
  // Γ(1e15). The values stay symbolic. Taken from the logs of the Γ
  // values, they were 0.99996 (mpmath: 1.000000000025) and a number that
  // was not near 2 (mpmath: (1e15 − 1)/(5e14 − 1)).
  test.each([
    [0.5, 0.5, 1e10, 1],
    [1, 5e14, 1e15, 1],
  ])('machine ₂F₁(%d, %d; %d; %d) is NaN when a Γ factor from its log is too inexact', (a, b, c, z) => {
    expect(hypergeometric2F1(a, b, c, z)).toBeNaN();
  });
});

describe('HYPERGEOMETRIC 2F1 CANCELLATION IN THE GAUSS SERIES', () => {
  // References: mpmath 1.4.1 hyp2f1 (mp.dps = 50) at the same double
  // arguments. The largest term of the Gauss series is 1e3 to 1e6 times its
  // sum at these points. Summed in doubles, they had relative errors of
  // 1.3e-12 to 7e-11 (shown after each case).
  test.each([
    // z < 0, the series at z cancels least (3.7e-11)
    [[-6.937, -4.123, 4.354, -0.662], 0.001125397581308023615060469],
    // z < 0, every form cancels by more than 1e5 (6.9e-11)
    [[11.897, 10.412, -6.143, -0.779], -18.84124799604871375683191],
    // 0 < z ≤ 0.5 (1.3e-12)
    [[10.492, -7.352, 3.976, 0.484], -0.003230637778790095099008605],
    // terminating polynomials (7.0e-11 and 4.7e-11)
    [[-10, 10.783, 7.174, 0.513], 0.000169403548327646056195719],
    [[-16, 1.453, 5.776, 2.228], 0.04061029352164443587142247],
  ])('machine ₂F₁(%j)', (args, ref) => {
    const v = hypergeometric2F1(args[0], args[1], args[2], args[3]);
    expect(Math.abs(v - ref) / Math.abs(ref)).toBeLessThan(1e-14);
  });

  test('machine ₂F₁ Pfaff factor with 1 − z that rounds to 1', () => {
    // ₂F₁(1, b; 1; z) = (1 − z)^{−b}. With b = 2⁵⁶ and z = −2⁻⁵⁴, 1 − z
    // rounds to 1, and the factor (1 − z)^{−b} is about e⁻⁴.
    const v = hypergeometric2F1(1, 2 ** 56, 1, -(2 ** -54));
    expect(Math.abs(v - Math.exp(-4)) / Math.exp(-4)).toBeLessThan(1e-14);
  });

  test('machine ₂F₁ skips a Pfaff form whose factor underflows', () => {
    // The factor 2⁻¹¹⁰⁰ of the b-form is 0 in doubles, and the b-form gave
    // 0. The value is 4.1127316886348191892e-60 (mpmath). No other form or
    // kernel computes it, so the result is NaN: the expression stays
    // symbolic.
    expect(hypergeometric2F1(50, 1100, 100, -1)).toBeNaN();
  });
});

describe('HYPERGEOMETRIC 2F1 FOR z < −1 AND 0.5 < z < 1', () => {
  // References: mpmath 1.4.1 hyp2f1 (mp.dps = 50) at the same double
  // arguments. These points use the connection formula at 1 − z, or at
  // 1 − w after the Pfaff map w = z/(z − 1) for z < −1. Its two parts
  // cancel, or a Γ argument is near a pole, or 1 − w is rounded: the
  // relative error was 1.6e-13 to 3.5e-12 (shown after each case). The
  // series in z (or in w) summed in double-double gives the result to
  // about one unit in the last place.
  test.each([
    // z < −1, parts of the connection formula about 1e3 times the result
    // (2.1e-12)
    [[10.214, 8.842, 11.991, -4.788], 0.000001137211485611088314556441],
    // 0.5 < z < 1, parts about 750 times the result (3.5e-12, 1.8e-12)
    [[2.461, 6.281, 8.033, 0.718], 9.193355757939432758822321],
    [[3.619, 1.788, 6.69, 0.653], 2.37748084344756919693396],
    // z < −1, the Γ argument c − a of the Pfaff form is −8.005 (2.3e-13)
    [[1.603, 10.27, -6.402, -6.998], 0.0004659878986233081825262409],
    // z < −1, 1 − w rounded from w, with s = 31.6 (1.6e-13)
    [[-39.57, -8.011, 10.13, -8.463], -13207648089455139296.00211],
    // z < −1, every real form cancels by more than 5e7 (2.1e-13)
    [[-10.48, -10.24, 11.27, -1.215], 0.01903579027690915081442574],
    // 0.5 < z < 1: an Euler form whose terms grow up to n ≈ 2500, and a
    // series of many terms that does not cancel (1.2e-15 and 4.4e-15;
    // 9.7e-14 and 1.0e-14 with too few terms or a sum in doubles)
    [[-11.833, -6.389, 5.445, 0.991], 345.6916744857329309885765],
    [[6.874, 4.243, -9.907, 0.834], 6116221145186413711486728.0],
  ])('machine ₂F₁(%j)', (args, ref) => {
    const [a, b, c, z] = args;
    const v = hypergeometric2F1(a, b, c, z);
    expect(Math.abs(v - ref) / Math.abs(ref)).toBeLessThan(1e-15);
  });

  // z < −1 where the double-double forms give no value. For a very large
  // |z| the series in 1 − w underflows (z below about −1e108) or the
  // double-double w overflows (below about −1.3e300). Then w rounds to 1
  // and the Gauss summation at w = 1 gives the value. The other cases are
  // shown before each one.
  test.each([
    [[0.25, 0.75, 1.3, -1e150], 4.2167083042604103459e-38],
    [[0.25, 0.75, 1.3, -1.7e308], 1.1677807955175349041e-77],
    // a > b: the factor (1 − z)^(−a) is 0 in doubles, and the result was
    // −0 before a and b were swapped
    [[4.886, 0.926, -2.7, -1.271e67], -7.7820886486929883847e-63],
    // an integer b − a: only the b-form of Pfaff gives the value, in both
    // orders of a and b (NaN when only the a-form was tried)
    [[-3.792, -13.792, 6.225, -77.343], 276687166671952284.03],
    [[-13.792, -3.792, 6.225, -77.343], 276687166671952284.03],
    // s = 8.000000000000002 in the Pfaff form: near an integer s the
    // poles of Γ(s) and Γ(−s) cancel in the connection formula (NaN when
    // the error estimate counted them)
    [[7.714, 15.714, -2.349, -591717.6182353095], 8.2587560943978417163e-48],
  ])('machine ₂F₁(%j) for z < −1 with a large |z| or an integer b − a', (args, ref) => {
    const [a, b, c, z] = args;
    const v = hypergeometric2F1(a, b, c, z);
    expect(Math.abs(v - ref) / Math.abs(ref)).toBeLessThan(1e-14);
  });

  test('machine ₂F₁ at w = 1 does not give only the first term of the expansion at −∞ when the next term is not small', () => {
    // w = z/(z − 1) rounds to 1, and the first term of the expansion was
    // 8.3335e-37, 3% more than the value 8.0790e-37 (mpmath), because
    // |z|^(−(b − a)) = 1e-1.5 is not small. The value stays symbolic.
    expect(hypergeometric2F1(0.25, 0.26, 1.3, -1e150)).toBeNaN();
  });
});

describe('complex ₂F₁ connection formula boundaries', () => {
  test('a badly conditioned polynomial is rejected: ₂F₁(102, 1; 2; 0.9)', () => {
    // After the Euler transformation this is (1−z)^(−101)·₂F₁(−100, 1; 2; z),
    // whose terms reach 1e24 for a sum of 0.011. The direct series is used.
    // The complex kernel is called directly: with real arguments the engine
    // evaluates ₂F₁ by another method.
    const r = hypergeometric2F1Complex(
      new Complex(102, 0),
      new Complex(1, 0),
      new Complex(2, 0),
      new Complex(0.9, 0)
    );
    const ref = 1.100110011001124754492271352e99;
    expect(Math.hypot(r.re - ref, r.im) / ref).toBeLessThan(1e-13);
  });

  test('a digamma value at a large imaginary part: ₂F₁(½, ½; 0.99 − 400i; −3000 + i)', () => {
    // The 1/z formula needs ψ(0.49 − 400i) and ln Γ(0.99 − 400i); the
    // cotangent and the reciprocal of sin(πz) of their reflection formulas
    // overflowed or underflowed for this imaginary part.
    const r = hypergeometric2F1Complex(
      new Complex(0.5, 0),
      new Complex(0.5, 0),
      new Complex(0.99, -400),
      new Complex(-3000, 1)
    );
    const re = 0.625813602151132049107027715794;
    const im = -0.2241316825355887396611937422;
    expect(Math.hypot(r.re - re, r.im - im) / Math.hypot(re, im)).toBeLessThan(
      1e-12
    );
  });

  test('a huge parameter returns quickly: ₂F₁(1e20, 1e20; ½; 2)', () => {
    // b − a = 0 selects the 1/z formula, whose first term needs
    // 1/Γ(c − a) near the pole −1e20; it overflows and the formula is
    // rejected. It must not loop over 1e20 factorial factors.
    const start = Date.now();
    const r = hypergeometric2F1Complex(
      new Complex(1e20, 0),
      new Complex(1e20, 0),
      new Complex(0.5, 0),
      new Complex(2, 0)
    );
    // The time depends on the load of the machine, so the limit is asserted
    // only in a `CE_PERF=1` run. The value check below does not depend on
    // time.
    if (process.env.CE_PERF === '1')
      expect(Date.now() - start).toBeLessThan(1000);
    expect(Number.isNaN(r.re) || Number.isFinite(r.re)).toBe(true);
  });
});

test('₃F₂ in the inverse sine antiderivative and the alternating dilogarithm series', () => {
  // Independent references from mpmath.hyper at 50 decimal digits.
  const ce = new ComputeEngine();
  const numbers = (xs: number[]) => xs.map((x) => new BigDecimal(x));
  const value = (a: number[], b: number[], z: number) =>
    bigHypergeometricPFQ(ce, numbers(a), numbers(b), new BigDecimal(z), 36);
  expect(value([1, 1.75, 1.75], [2.25, 2.75], 0.25)?.toString())
    .toBe('1.14705369976837519760410295294058688');
  expect(value([1, 1, 1], [2, 2], -0.5)?.toString())
    .toBe('0.896828413847292404886128811831548642');
  expect(value([1, 1, 1], [2], 0.1)).toBeUndefined();
  expect(value([1], [0], 0.1)).toBeUndefined();
  expect(value([1], [2], Infinity)).toBeUndefined();
});

describe('generalized hypergeometric series at complex arguments', () => {
  const numbers = (xs: number[]) => xs.map((x) => new BigDecimal(x));
  function series(a: number[], b: number[], re: number, im: number) {
    const z = { re: new BigDecimal(re), im: new BigDecimal(im) };
    const value = bigHypergeometricPFQComplex({}, numbers(a), numbers(b), z, 36);
    return value && [value.re.toString(), value.im.toString()];
  }

  // mpmath 1.4.1, mp.dps = 75, rounded to 36 significant digits.
  test('imaginary ₃F₃ arguments used in Si and Ci antiderivatives', () => {
    expect(series([1, 1, 1], [2, 2, 2], 0, 1)).toEqual([
      '0.981810799391358088712795914159007303',
      '0.122434028796737838763955505519835242',
    ]);
    expect(series([1, 1, 1], [2, 2, 2], 0, -2.5)).toEqual([
      '0.896341502310270777890148197906023635',
      '-0.275351146882294768613220599448100169',
    ]);
  });

  test('both components contribute to the term rotation and disk bound', () => {
    expect(series([1, 1, 1], [2, 2], 0.5, 0.25)).toEqual([
      '1.14469816733434263546243007125183766',
      '0.105926314812366763899415241139948815',
    ]);
    expect(series([1, 1], [2], 0.8, 0.5)).toEqual([
      '1.22505024409203685708421487440155718',
      '0.722206034545641630482032922035674683',
    ]);
    expect(series([1, 1], [2], 0.8, 0.6)).toBeUndefined();
    expect(series([1, 1], [2], 0.8, 0.8)).toBeUndefined();
  });

  test('termination outside the disk, cancellation and non-finite inputs', () => {
    expect(series([-2], [], 3, 2)).toEqual(['0', '8']);
    expect(series([], [], 0, 100)).toBeUndefined();
    expect(series([], [], 1, Infinity)).toBeUndefined();
    expect(series([1], [-1], 0, 1)).toBeUndefined();
  });
});
