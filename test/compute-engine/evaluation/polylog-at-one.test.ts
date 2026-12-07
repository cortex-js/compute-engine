import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();

describe('boxed PolyLog at z = 1', () => {
  test.each([
    ['an exact rational order', ['Rational', -1, 2]],
    ['an inexact real order', -4.038],
    ['a complex order', ['Complex', 0.5, 2]],
    ['an integer order', -20],
  ] as const)('%s below Re s = 1 gives complex infinity', (_, order) => {
    const call = ce.expr(['PolyLog', order, 1]);
    expect(call.evaluate().toString()).toBe('~oo');
    expect(call.N().toString()).toBe('~oo');
  });

  test('the elementary reductions distinguish unsigned and positive poles', () => {
    expect(ce.expr(['PolyLog', 0, 1]).evaluate().toString()).toBe('~oo');
    expect(ce.expr(['PolyLog', -1, 1]).evaluate().toString()).toBe('~oo');
    expect(ce.expr(['PolyLog', 1, 1]).evaluate().toString()).toBe('+oo');
  });

  test('a complex order on Re s = 1 stays unevaluated', () => {
    const call = ce.expr(['PolyLog', ['Complex', 1, 2], 1]);
    expect(call.evaluate().operator).toBe('PolyLog');
    expect(call.N().operator).toBe('PolyLog');
  });

  // Both orders round to the same double. The boxed comparison is exact.
  const order = (numerator: string) =>
    ['Rational', { num: numerator }, { num: '100000000000000000000' }] as const;

  test('an exact order above 1 by 1e-20 reduces to Zeta(s)', () => {
    const call = ce.expr(['PolyLog', order('100000000000000000001'), 1]);
    expect(call.evaluate().operator).toBe('Zeta');
  });

  test('an exact order below 1 by 1e-20 gives complex infinity', () => {
    const call = ce.expr(['PolyLog', order('99999999999999999999'), 1]);
    expect(call.evaluate().toString()).toBe('~oo');
  });

  test('an inexact order above 1 evaluates numerically', () => {
    const call = ce.expr(['PolyLog', 1.5, 1]);
    expect(call.N().re).toBeCloseTo(2.612375348685488, 12);
    expect(call.evaluate().re).toBeCloseTo(2.612375348685488, 12);
  });

  test('an integer order of 2 reduces to the exact Pi squared over 6', () => {
    const call = ce.expr(['PolyLog', 2, 1]);
    expect(
      call.evaluate().isSame(ce.expr(['Divide', ['Square', 'Pi'], 6]))
    ).toBe(true);
  });

  test('an order with unknown real part stays unevaluated', () => {
    const call = ce.expr(['PolyLog', 's', 1]);
    expect(call.evaluate().toString()).toBe('PolyLog(s, 1)');
    expect(call.N().toString()).toBe('PolyLog(s, 1)');
  });

  test('an order assumed to be greater than 1 reduces to Zeta', () => {
    const local = new ComputeEngine();
    local.declare('t', 'real');
    local.assume(local.expr(['Greater', 't', 1]));
    expect(local.expr(['PolyLog', 't', 1]).evaluate().toString()).toBe(
      'Zeta(t)'
    );
  });
});

test('boxed LerchPhi at z = a = 1 reaches the zeta value', () => {
  const value = ce.expr(['LerchPhi', 1, ['Complex', 0.5, 2], 1]).N();
  expect(value.re).toBeCloseTo(0.44054565034082944, 12);
  expect(value.im).toBeCloseTo(-0.31164633843573973, 12);
});
