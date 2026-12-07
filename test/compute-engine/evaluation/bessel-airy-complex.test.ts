import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();

function relErr(got: { re: number; im: number }, want: [number, number]) {
  return Math.hypot(got.re - want[0], got.im - want[1]) / Math.hypot(...want);
}

function complexArg([x, y]: [number, number]): any {
  // A float argument: `{ num: '…' }` keeps the decimal point, so the
  // argument is inexact.
  return y === 0
    ? { num: x.toFixed(1) }
    : ['Complex', { num: x.toFixed(2) }, { num: y.toFixed(2) }];
}

describe('Bessel branch-cut dispatch and result types', () => {
  test('exact Y and inexact K return the upper-edge value', () => {
    const y = ce.box(['BesselY', 0, -2]).N();
    expect(relErr(y, [0.51037567264974512, 0.44778155828247134])).toBeLessThan(1e-13);
    const k = ce.box(['BesselK', 1, { num: '-2.0' }]).evaluate();
    expect(relErr(k, [-0.13986588181652243, -4.9971330570578088])).toBeLessThan(1e-13);
  });
  test('the result type admits a complex value', () => {
    expect(ce.box(['BesselY', 0, -2]).type.toString()).toBe('number');
    expect(ce.box(['BesselK', 1, -2]).type.toString()).toBe('number');
    expect(ce.box(['BesselY', 0, 2]).type.toString()).toBe('real');
    expect(ce.box(['BesselJ', 0, -2]).type.toString()).toBe('real');
  });
});

describe('J and I on the imaginary axis', () => {
  // J_n(iy) = iⁿ·I_n(y) and I_n(iy) = iⁿ·J_n(y): one part is exactly 0.
  test('J_3(0.7i) is pure imaginary', () => {
    const v = ce.box(['BesselJ', 3, ['Complex', 0, 0.7]]).N();
    expect(v.re).toBe(0);
    expect(v.im).toBeCloseTo(-0.007367373607628007, 17);
  });
  test('J_{−3}(0.7i) = −J_3(0.7i)', () => {
    const v = ce.box(['BesselJ', -3, ['Complex', 0, 0.7]]).N();
    expect(v.re).toBe(0);
    expect(v.im).toBeCloseTo(0.007367373607628007, 17);
  });
  test('I_3(0.7i) is pure imaginary', () => {
    const v = ce.box(['BesselI', 3, ['Complex', 0, 0.7]]).N();
    expect(v.re).toBe(0);
    expect(v.im).toBeCloseTo(-0.00692965482675084, 17);
  });
  test('J_2(−1.5i) and I_2(−1.5i) are real', () => {
    const j = ce.box(['BesselJ', 2, ['Complex', 0, -1.5]]).N();
    expect(j.im).toBe(0);
    expect(j.re).toBeCloseTo(-0.3378346183356807, 15);
    const i = ce.box(['BesselI', 2, ['Complex', 0, -1.5]]).N();
    expect(i.im).toBe(0);
    expect(i.re).toBeCloseTo(-0.2320876721442147, 15);
  });
  test('I_0(2.5i) = J_0(2.5)', () => {
    const v = ce.box(['BesselI', 0, ['Complex', 0, 2.5]]).N();
    expect(v.im).toBe(0);
    // 2.5 is next to the first zero of J_0 (2.405): only the absolute error
    // is meaningful there.
    expect(v.re).toBeCloseTo(-0.048383776468197996, 15);
  });
});

describe('Exactness and range', () => {
  test('an exact argument stays symbolic under evaluate()', () => {
    for (const expr of [
      ['BesselJ', 0, ['Complex', 1, 2]],
      ['BesselY', 0, -2],
      ['BesselK', 1, ['Complex', 0, 1]],
      ['AiryAi', ['Complex', 0, 1]],
    ]) {
      const v = ce.box(expr).evaluate();
      expect(v.operator).toBe(expr[0]);
    }
  });
  test('a float argument numericizes under evaluate()', () => {
    const v = ce.box(['BesselJ', 0, complexArg([1, 2])]).evaluate();
    expect(relErr(v, [1.5862594502023713, -1.3916024523273359])).toBeLessThan(
      1e-13
    );
    const a = ce.box(['AiryAi', complexArg([0.5, 0.5])]).evaluate();
    expect(relErr(a, [0.21618634477812599, -0.11483063987764813])).toBeLessThan(
      1e-13
    );
  });
  test('a complex value past the range stays unevaluated', () => {
    expect(ce.box(['BesselI', 0, ['Complex', 1000.5, 1]]).N().operator).toBe(
      'BesselI'
    );
    expect(ce.box(['AiryBi', ['Complex', 150, 1]]).N().operator).toBe('AiryBi');
    // K_0(−1000) = K_0(1000) − iπ·I_0(1000): the imaginary part overflows
    expect(ce.box(['BesselK', 0, -1000]).N().operator).toBe('BesselK');
  });
  test('a real value past the double range is +∞ at machine precision', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expect(
      machine.box(['BesselI', 0, 1000]).N().isSame(machine.PositiveInfinity)
    ).toBe(true);
  });
  test('a real value past the double range keeps its digits above it', () => {
    // I_0(1000) = 2.48568609607586417456...e432 (mpmath)
    const wide = new ComputeEngine();
    wide.precision = 21;
    expect(wide.box(['BesselI', 0, 1000]).N().toString()).toBe(
      '2.48568609607586417456e+432'
    );
  });
  test('a non-integer order stays symbolic', () => {
    const v = ce.box(['BesselJ', ['Rational', 1, 2], ['Complex', 1, 2]]).N();
    expect(v.operator).toBe('BesselJ');
  });
});

describe('BESSEL J ON THE IMAGINARY AXIS PAST THE DOUBLE RANGE', () => {
  test('an even order is real: a signed infinity', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const J = (n: number, y: number) =>
      ce
        .box(['BesselJ', n, ['Complex', 0, y]])
        .N()
        .toString();
    // J_n(iy) = iⁿ·I_n(y), and I_n(1000) overflows.
    expect(J(0, 1000)).toBe('+oo');
    expect(J(2, -1000)).toBe('-oo');
    expect(J(-2, 1000)).toBe('-oo');
    // An odd order is imaginary: it stays unevaluated.
    expect(J(1, 1000)).toBe('BesselJ(1, 1000i)');
  });
});
