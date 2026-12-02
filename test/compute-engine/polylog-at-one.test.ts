/**
 * PolyLog(s, 1): ζ(s) for Re s > 1; for Re s ≤ 1, Liₛ(z) ~ Γ(1 − s)(−ln z)ˢ⁻¹
 * diverges as z → 1 (on Re s = 1 there is no limit), so the value is a
 * complex infinity. `evaluate()`, `.N()` and the compiled code agree.
 */

import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compile';

const ce = new ComputeEngine();

type Json = any;
const q = (a: number, b: number) => ['Rational', a, b];

describe('PolyLog(s, 1) diverges for Re s <= 1', () => {
  const cases: [string, Json][] = [
    ['-1/2', q(-1, 2)],
    ['0.5', 0.5],
    ['-4.038', -4.038],
    ['0.5+2i', ['Complex', 0.5, 2]],
    ['1+2i', ['Complex', 1, 2]],
    ['-2', -2],
    ['-20', -20],
  ];
  for (const [name, s] of cases) {
    test(`PolyLog(${name}, 1) = ~oo (evaluate, N)`, () => {
      const call = ce.expr(['PolyLog', s, 1]);
      expect(call.evaluate().toString()).toBe('~oo');
      expect(call.N().toString()).toBe('~oo');
    });
  }

  test('the integer poles are unchanged', () => {
    expect(ce.expr(['PolyLog', 0, 1]).evaluate().toString()).toBe(
      '~oo'
    );
    expect(ce.expr(['PolyLog', -1, 1]).evaluate().toString()).toBe(
      '~oo'
    );
    expect(ce.expr(['PolyLog', 1, 1]).evaluate().toString()).toBe(
      '+oo'
    );
  });
});

describe('PolyLog(s, 1) = Zeta(s) for Re s > 1', () => {
  test('PolyLog(1.5, 1) = Zeta(1.5) = 2.6124', () => {
    const call = ce.expr(['PolyLog', 1.5, 1]);
    expect(call.N().re).toBeCloseTo(2.612375348685488, 12);
    expect(call.evaluate().re).toBeCloseTo(2.612375348685488, 12);
  });
  test('PolyLog(2, 1) = Pi^2/6', () => {
    const call = ce.expr(['PolyLog', 2, 1]);
    expect(call.N().re).toBeCloseTo(Math.PI ** 2 / 6, 13);
    expect(
      call.evaluate().isSame(ce.expr(['Divide', ['Square', 'Pi'], 6]))
    ).toBe(true);
  });
  test('PolyLog(3+i, 1) = Zeta(3+i)', () => {
    const n = ce.expr(['PolyLog', ['Complex', 3, 1], 1]).N();
    const want = ce.expr(['Zeta', ['Complex', 3, 1]]).N();
    expect(n.re).toBeCloseTo(want.re, 12);
    expect(n.im).toBeCloseTo(want.im, 12);
    expect(n.re).toBeCloseTo(1.10721440843141, 11);
  });
});

describe('PolyLog(s, 1) with a symbolic order', () => {
  test('stays unevaluated when Re s > 1 is not known', () => {
    const call = ce.expr(['PolyLog', 's', 1]);
    expect(call.evaluate().toString()).toBe('PolyLog(s, 1)');
    expect(call.N().toString()).toBe('PolyLog(s, 1)');
  });
  test('is Zeta(s) when s > 1 is assumed', () => {
    const local = new ComputeEngine();
    local.declare('t', 'real');
    local.assume(local.expr(['Greater', 't', 1]));
    expect(local.expr(['PolyLog', 't', 1]).evaluate().toString()).toBe(
      'Zeta(t)'
    );
  });
});

describe('PolyLog(s, 1) on every route, real s', () => {
  const orders = [-4.038, -2, -0.5, 0, 0.5, 1, 1.5, 2, 3];
  for (const s of orders) {
    test(`PolyLog(${s}, 1): evaluate, N and compiled JS agree`, () => {
      const f = compile(ce.expr(['PolyLog', s, 1]), { fallback: false })
        .run as unknown as () => number;
      const n = ce.expr(['PolyLog', s, 1]).N();
      const compiled = f();
      if (s <= 1) {
        expect(n.toString()).toBe(s === 1 ? '+oo' : '~oo');
        expect(compiled).toBe(Infinity);
      } else {
        expect(compiled).toBeCloseTo(n.re, 12);
      }
    });
  }

  test('a real operand z = 1 with a variable order', () => {
    const local = new ComputeEngine();
    local.declare('x', 'real');
    const f = compile(local.expr(['PolyLog', 'x', 1]), { fallback: false })
      .run as unknown as (v: { x: number }) => number;
    expect(f({ x: 0.5 })).toBe(Infinity);
    expect(f({ x: -4.038 })).toBe(Infinity);
    expect(f({ x: 2 })).toBeCloseTo(Math.PI ** 2 / 6, 12);
  });
});
