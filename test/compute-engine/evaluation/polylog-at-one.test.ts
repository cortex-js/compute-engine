/**
 * PolyLog(s, 1): ζ(s) for Re s > 1; for Re s < 1, Liₛ(z) ~ Γ(1 − s)(−ln z)ˢ⁻¹
 * diverges as z → 1, so the value is a complex infinity. On Re s = 1, s ≠ 1,
 * that term is bounded and has no limit: the call stays unevaluated.
 * `evaluate()`, `.N()` and the compiled code agree.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';
import { GLSL_COMPLEX_SPECIAL_HELPERS } from '../../../src/compute-engine/compilation/ir/glsl-complex-special-helpers';
import { gpuPolyLogModel } from '../gpu-lerch-f32-model';

const ce = new ComputeEngine();

type Json = any;
const q = (a: number, b: number) => ['Rational', a, b];

describe('PolyLog(s, 1) diverges for Re s < 1', () => {
  const cases: [string, Json][] = [
    ['-1/2', q(-1, 2)],
    ['0.5', 0.5],
    ['-4.038', -4.038],
    ['0.5+2i', ['Complex', 0.5, 2]],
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
    expect(ce.expr(['PolyLog', 0, 1]).evaluate().toString()).toBe('~oo');
    expect(ce.expr(['PolyLog', -1, 1]).evaluate().toString()).toBe('~oo');
    expect(ce.expr(['PolyLog', 1, 1]).evaluate().toString()).toBe('+oo');
  });
});

describe('PolyLog(s, 1) on Re s = 1, s != 1, has no value', () => {
  // Li_(1+2i)(z) stays within |Γ(−2i)| ≈ 0.077 of ζ(1+2i) as z → 1 and
  // does not converge: neither ζ(1+2i) nor an infinity.
  test('PolyLog(1+2i, 1) stays unevaluated (evaluate, N)', () => {
    const call = ce.expr(['PolyLog', ['Complex', 1, 2], 1]);
    expect(call.evaluate().operator).toBe('PolyLog');
    expect(call.N().operator).toBe('PolyLog');
  });
  test('the value near z = 1 is bounded, around Zeta(1+2i)', () => {
    const zeta = ce.expr(['Zeta', ['Complex', 1, 2]]).N();
    for (const z of [0.999999, 0.999999999]) {
      const v = ce.expr(['PolyLog', ['Complex', 1, 2], z]).N();
      expect(Math.hypot(v.re - zeta.re, v.im - zeta.im)).toBeLessThan(0.08);
      expect(Math.hypot(v.re - zeta.re, v.im - zeta.im)).toBeGreaterThan(0.07);
    }
  });
});

describe('PolyLog(s, 1) with an exact order next to 1', () => {
  // Both orders are the double 1: the comparison with 1 is exact.
  const order = (n: string) => [
    'Rational',
    { num: n },
    { num: '100000000000000000000' },
  ];
  test('an order above 1 by 1e-20 is Zeta(s)', () => {
    const call = ce.expr(['PolyLog', order('100000000000000000001'), 1]);
    expect(call.evaluate().operator).toBe('Zeta');
  });
  test('an order below 1 by 1e-20 is a complex infinity', () => {
    const call = ce.expr(['PolyLog', order('99999999999999999999'), 1]);
    expect(call.evaluate().toString()).toBe('~oo');
  });
});

describe('PolyLog(s, 1) in compiled code, with a variable order', () => {
  // A literal order is folded by the interpreter: a variable one runs the
  // kernels.
  const local = new ComputeEngine();
  local.declare('s', 'complex');
  type C = { re: number; im: number };
  const f = compile(local.expr(['PolyLog', 's', 1]), { fallback: false })
    .run as unknown as (v: { s: C }) => C | number;

  test('a complex order with Re s < 1 is the unsigned pole', () => {
    expect(f({ s: { re: 0.5, im: 2 } })).toEqual({
      re: Infinity,
      im: Infinity,
    });
  });
  test('a complex order with Re s = 1 is NaN', () => {
    expect(f({ s: { re: 1, im: 2 } })).toBeNaN();
  });
  test('a complex order with Re s > 1 is Zeta(s)', () => {
    const v = f({ s: { re: 3, im: 1 } }) as C;
    const want = ce.expr(['Zeta', ['Complex', 3, 1]]).N();
    expect(v.re).toBeCloseTo(want.re, 12);
    expect(v.im).toBeCloseTo(want.im, 12);
  });
  test('a real order with s <= 1 is Infinity', () => {
    for (const re of [-2, 0.5, 1])
      expect(f({ s: { re, im: 0 } })).toBe(Infinity);
  });
  test('the f32 model of the GLSL helper is +inf for s < 1', () => {
    for (const s of [0.5, -4.038, -2, 0, -1])
      expect(gpuPolyLogModel(s, 1)).toBe(Infinity);
  });
});

describe('LerchPhi(1, s, 1) keeps the value Zeta(s)', () => {
  // Φ(1, s, a) is ζ(s, a) for every s. The GLSL helper took the route
  // Li_s(z)/z for a = 1 first, which is now a pole for Re s <= 1.
  test('evaluate at a complex order with Re s < 1', () => {
    const v = ce.expr(['LerchPhi', 1, ['Complex', 0.5, 2], 1]).N();
    const want = ce.expr(['Zeta', ['Complex', 0.5, 2]]).N();
    expect(v.re).toBeCloseTo(want.re, 12);
    expect(v.im).toBeCloseTo(want.im, 12);
  });
  test('the GLSL helper tests z = 1 before the route by PolyLog', () => {
    const body = GLSL_COMPLEX_SPECIAL_HELPERS._gpu_ir_clerch_phi;
    const hurwitz = body.indexOf('_gpu_ir_churwitz_zeta(s, a)');
    const polylog = body.indexOf('_gpu_ir_cpolylog(s, z)');
    expect(hurwitz).toBeGreaterThan(0);
    expect(polylog).toBeGreaterThan(hurwitz);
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
