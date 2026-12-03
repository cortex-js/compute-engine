import assert from 'node:assert/strict';
import { isNumber } from '../../../src/compute-engine/boxed-expression/type-guards';
import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine({ precision: 'machine' });

describe('BESSEL FUNCTIONS: RESULTS AND OPERANDS', () => {
  afterEach(() => {
    ce.precision = 'machine';
  });

  test('N(BesselJ(1, 1/3), 30) carries 30 digits', () => {
    ce.precision = 30;
    expect(
      ce
        .expr(['BesselJ', 1, ['Rational', 1, 3]])
        .N()
        .toString()
    ).toBe('0.164362543814270735363798698286');
  });

  test('BesselJ(0.5, 2) at machine precision is sqrt(2/(2π))·sin 2', () => {
    const v = ce.expr(['BesselJ', 0.5, 2]).N().re;
    expect(Math.abs(v - Math.sqrt(1 / Math.PI) * Math.sin(2))).toBeLessThan(
      1e-15
    );
  });

  test('exact operands stay exact under evaluate()', () => {
    expect(
      ce
        .expr(['BesselJ', 1, ['Rational', 1, 3]])
        .evaluate()
        .toString()
    ).toBe('BesselJ(1, 1/3)');
    expect(
      ce
        .expr(['BesselK', ['Rational', 1, 3], 2])
        .evaluate()
        .toString()
    ).toBe('BesselK(1/3, 2)');
  });

  test('a float operand gives a float at 30 digits', () => {
    ce.precision = 30;
    const v = ce.expr(['BesselI', 1, { num: '0.5' }]).N();
    assert(isNumber(v));
    expect(v.isExact).toBe(false);
    expect(v.toString().length).toBeGreaterThan(25);
  });

  test('J_n(0) stays the exact value', () => {
    ce.precision = 30;
    expect(ce.expr(['BesselJ', 0, 0]).N().toString()).toBe('1');
    expect(ce.expr(['BesselJ', 1, 0]).N().toString()).toBe('0');
  });

  test('a call the kernel cannot vouch for stays unevaluated', () => {
    ce.precision = 30;
    // I_0(5000) is past the series cap; a non-integer order at a negative
    // argument and at 0 is complex or a pole.
    expect(ce.expr(['BesselI', 0, 5000]).N().toString()).toBe(
      'BesselI(0, 5000)'
    );
    expect(ce.expr(['BesselJ', 0.5, -2]).N().toString()).toBe(
      'BesselJ(0.5, -2)'
    );
    expect(ce.expr(['BesselK', 0.5, 0]).N().toString()).toBe('BesselK(0.5, 0)');
  });

  test('N() with a non-integer order stays real and finite across the heads', () => {
    for (const kind of ['J', 'Y', 'I', 'K']) {
      const v = ce.expr([`Bessel${kind}`, { num: '2.5' }, 3]).N();
      expect(Number.isFinite(v.re)).toBe(true);
      expect(v.im).toBe(0);
    }
  });

  // One reference per head at real, non-integer order tests that .N() passes
  // the requested precision to the kernel and boxes its decimal result.
  // References are mpmath 1.3.0 at 80 digits, rounded to 28.
  test.each([
    ['BesselJ', '0.4127100322097159934374967959'],
    ['BesselY', '-0.3690407300737978973452268699'],
    ['BesselI', '1.515339446681965137740578653'],
    ['BesselK', '0.08406063197411738265285773161'],
  ])('%s boxes a high-precision result at non-integer order', (head, expected) => {
    ce.precision = 30;
    const value = ce.expr([head, { num: '2.5' }, 3]).N();
    expect(value.bignumRe?.toPrecision(28).toString()).toBe(expected);
    expect(value.im).toBe(0);
  });
});

test('BesselJ remains symbolic until numeric approximation', () => {
  const ce = new ComputeEngine();
  expect(ce.expr(['BesselJ', 0, 1]).evaluate().operator).toBe('BesselJ');
});
