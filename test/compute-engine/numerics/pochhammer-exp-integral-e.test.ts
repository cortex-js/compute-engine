import {
  expIntegralE,
  pochhammer,
} from '../../../src/compute-engine/numerics/special-functions';

// Machine kernels of the rising factorial `(a)_k` and of the generalized
// exponential integral `Eₙ(x)` (`numerics/special-functions.ts`), which the
// compiled `Pochhammer` and `ExpIntegralE` call, and the interpreter's
// `Pochhammer` at machine precision.
//
// The reference values are mpmath at 50 digits (`gamma(a + k)/gamma(a)`,
// `expint(n, x)`), at the doubles of the operands, rounded to the nearest
// double.

/** `|actual − expected|` relative to `expected`. */
const relativeError = (actual: number, expected: number): number =>
  Math.abs(actual - expected) / Math.abs(expected);

describe('pochhammer', () => {
  // The product of the factors, for an integer `k` up to 20 in size.
  // prettier-ignore
  const PRODUCT: [a: number, k: number, value: number][] = [
    [2.5, 3, 39.375],
    [3, 4, 360],
    [3, -2, 0.5],
    [-2.5, 3, -1.875],
    [0.5, 20, 3.050145976761606e17],
    [7.25, -20, -1.1810178477320633e-12],
    [-7.5, 0, 1],
  ];
  // The quotient of two Γ values that are doubles.
  // prettier-ignore
  const QUOTIENT: [a: number, k: number, value: number][] = [
    [2.5, 0.5, 1.5045055561273502],
    [-2.5, 0.25, 1.8436462374301157],
    [10, 21, 7.309657732919727e26],
    [-30.25, -2.5, 0.0001727257388265444],
    [60.5, 30.5, 1.385930127185536e57],
  ];
  // A Γ value outside the doubles, where no large logarithms are
  // subtracted: two arguments from 100 (the Stirling series of the
  // difference), and two negative arguments (reflected first).
  // prettier-ignore
  const DIFFERENCE: [a: number, k: number, value: number][] = [
    [200.5, 2.5, 574557.9767613956],
    [1e10, 0.5, 99999.99999875],
    [-1000.25, 0.5, -31.630681801604883],
    [-1000000.5, 0.25, 44.721369332790424],
  ];
  // A value whose logarithm is several hundred in size: the relative error
  // of its exponential is about 1e-16 times that logarithm.
  // prettier-ignore
  const LOGARITHM: [a: number, k: number, value: number][] = [
    [1000.25, -30.5, 5.098585514029967e-92],
    [-1000.25, -30.5, 1.9509169537079494e-92],
    [1e6, 21, 1.000210020616257e126],
    [99, 73.5, 1.7252746772962907e156],
    [150, 25, 1.6869404486892264e55],
    [171, 1.5, 2241.014741225386],
    [200.5, -30.5, 7.660036957944488e-70],
    [1e-8, 73.5, 5.222923717968313e96],
  ];

  test.each([...PRODUCT, ...QUOTIENT, ...DIFFERENCE])(
    '(%d)_%d',
    (a, k, value) => {
      expect(relativeError(pochhammer(a, k), value)).toBeLessThan(1e-14);
    }
  );

  test.each(LOGARITHM)('(%d)_%d, from logarithms', (a, k, value) => {
    expect(relativeError(pochhammer(a, k), value)).toBeLessThan(1e-13);
  });

  test('the poles of Γ', () => {
    // A factor 0 of the denominator of the product.
    expect(pochhammer(1, -1)).toBe(Infinity);
    expect(pochhammer(3, -5)).toBe(Infinity);
    // Past the product: 0 where `a` is a pole, +∞ where `a + k` is one, and
    // no value where both are.
    expect(pochhammer(-3, 0.5)).toBe(0);
    expect(pochhammer(-3, 25)).toBe(0);
    expect(pochhammer(-2.5, 0.5)).toBe(Infinity);
    expect(pochhammer(0.5, -100.5)).toBe(Infinity);
    expect(pochhammer(-30, 25)).toBeNaN();
    // Inside the product, the value at two poles is the product.
    expect(pochhammer(-30, 3)).toBe(-30 * -29 * -28);
  });

  test('the product and the Γ ratio agree where one ends', () => {
    // 20 factors, then the ratio of Γ(a + 21) and Γ(a).
    const ratio = pochhammer(2.5, 21) / pochhammer(2.5, 20);
    expect(relativeError(ratio, 22.5)).toBeLessThan(1e-14);
  });

  test('an infinite or NaN operand', () => {
    expect(pochhammer(NaN, 2)).toBeNaN();
    expect(pochhammer(2, NaN)).toBeNaN();
    expect(pochhammer(Infinity, Infinity)).toBeNaN();
    // An infinite `a`.
    expect(pochhammer(Infinity, 0)).toBe(1);
    expect(pochhammer(Infinity, 2.5)).toBe(Infinity);
    expect(pochhammer(Infinity, -2.5)).toBe(0);
    expect(pochhammer(-Infinity, 2)).toBe(Infinity);
    expect(pochhammer(-Infinity, 3)).toBe(-Infinity);
    expect(pochhammer(-Infinity, -2)).toBe(0);
    expect(pochhammer(-Infinity, 0.5)).toBeNaN();
    // An infinite `k`.
    expect(pochhammer(2, Infinity)).toBe(Infinity);
    expect(pochhammer(-1.5, Infinity)).toBe(Infinity);
    expect(pochhammer(-2.5, Infinity)).toBe(-Infinity);
    expect(pochhammer(-3, Infinity)).toBe(0);
    expect(pochhammer(-3, -Infinity)).toBe(0);
    expect(pochhammer(2, -Infinity)).toBeNaN();
  });
});

describe('expIntegralE', () => {
  // `x ≥ 1` and `x ≥ 2 − n`: `e^(−x)` times the continued fraction.
  // prettier-ignore
  const FRACTION: [n: number, x: number, value: number][] = [
    [2, 1.5, 0.07310078653848084],
    [2.5, 1.5, 0.06399497210969068],
    [1, 10, 4.156968929685325e-6],
    [50, 100, 2.485525377564545e-46],
    [-0.5, 3, 0.019035620703223125],
    [0, 2, 0.06766764161830635],
    [20, 700, 1.3694522116512558e-307],
    [1000, 30, 9.093641987621595e-17],
  ];
  // The product `x^(n − 1)·Γ(1 − n, x)`.
  // prettier-ignore
  const PRODUCT: [n: number, x: number, value: number][] = [
    [1, 0.1, 1.8229239584193906],
    [2, 1e-8, 0.9999998115653491],
    [0.5, 0.3, 1.4192574335273311],
    [1.5, 0.9, 0.2087671463169471],
    [-3, 0.3, 740.543843562947],
    [-10.5, 1.5, 112324.97791167053],
    [-30, 10, 26.52528386349474],
    [3, 0.999, 0.10984057245784717],
  ];
  // `x^(n − 1)` is below the doubles: the power series.
  // prettier-ignore
  const SERIES: [n: number, x: number, value: number][] = [
    [50, 1e-8, 0.02040816305697279],
    [1000, 0.3, 0.0007413369337556753],
    [7, 1e-300, 0.16666666666666666],
    [2.5, 1e-300, 0.6666666666666666],
    [39.5, 0.001, 0.025947373001295817],
  ];
  // `Γ(1 − n)` is above the doubles: from logarithms, with a relative error
  // of about 1e-16 times the logarithm.
  // prettier-ignore
  const LOGARITHM: [n: number, x: number, value: number][] = [
    [-200, 3, 9.897293320312052e278],
    [-170.5, 100, 9.483367566314023e-36],
    [-200, 30, 9.897293320312052e77],
  ];

  test.each([...FRACTION, ...PRODUCT, ...SERIES])('E_%d(%d)', (n, x, value) => {
    expect(relativeError(expIntegralE(n, x), value)).toBeLessThan(1e-14);
  });

  test.each(LOGARITHM)('E_%d(%d), from logarithms', (n, x, value) => {
    expect(relativeError(expIntegralE(n, x), value)).toBeLessThan(2e-13);
  });

  test('at 0 and at +∞', () => {
    expect(expIntegralE(1, 0)).toBe(Infinity);
    expect(expIntegralE(3, 0)).toBe(0.5);
    expect(expIntegralE(1.5, 0)).toBe(2);
    // A pole at an integer order below 1, no value at a fractional one.
    expect(expIntegralE(0, 0)).toBe(Infinity);
    expect(expIntegralE(-2, 0)).toBe(Infinity);
    expect(expIntegralE(0.5, 0)).toBeNaN();
    expect(expIntegralE(2, Infinity)).toBe(0);
    expect(expIntegralE(-3.5, Infinity)).toBe(0);
    // Below the doubles.
    expect(expIntegralE(2, 800)).toBe(0);
  });

  test('no real value', () => {
    // Complex, or a real value that the kernel does not compute, for x < 0.
    expect(expIntegralE(2, -1.5)).toBeNaN();
    expect(expIntegralE(0, -1)).toBeNaN();
    expect(expIntegralE(2, -Infinity)).toBeNaN();
    expect(expIntegralE(NaN, 1)).toBeNaN();
    expect(expIntegralE(1, NaN)).toBeNaN();
    expect(expIntegralE(Infinity, 1)).toBeNaN();
    // The interpreter leaves an order past 10,000 unevaluated.
    expect(expIntegralE(10001, 1)).toBeNaN();
    expect(expIntegralE(-10001, 1)).toBeNaN();
    expect(expIntegralE(10000, 1)).toBeGreaterThan(0);
  });
});
