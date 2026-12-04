import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

describe('compiled PolyLog at z = 1', () => {
  // A variable order is handled by the runtime even though z is constant.
  ce.declare('s', 'complex');
  ce.declare('x', 'real');
  const complexOrder = compile(ce.expr(['PolyLog', 's', 1]), {
    fallback: false,
  });
  const realOrder = compile(ce.expr(['PolyLog', 'x', 1]), { fallback: false });

  test('a complex order below Re s = 1 gives an unsigned pole', () => {
    expect(complexOrder.run!({ s: { re: 0.5, im: 2 } })).toEqual({
      re: Infinity,
      im: Infinity,
    });
  });

  test('a complex order on Re s = 1 gives NaN', () => {
    expect(complexOrder.run!({ s: { re: 1, im: 2 } })).toBeNaN();
  });

  test('a complex order above Re s = 1 gives the zeta value', () => {
    const value = complexOrder.run!({ s: { re: 3, im: 1 } }) as {
      re: number;
      im: number;
    };
    expect(value.re).toBeCloseTo(1.1072144084314092, 12);
    expect(value.im).toBeCloseTo(-0.14829086717817535, 12);
  });

  test('a real order uses the real runtime', () => {
    expect(realOrder.run!({ x: 0.5 })).toBe(Infinity);
    expect(realOrder.run!({ x: 2 })).toBeCloseTo(Math.PI ** 2 / 6, 12);
  });

  test('folding a real literal order preserves the pole and a finite value', () => {
    const pole = compile(ce.expr(['PolyLog', -0.5, 1]), { fallback: false });
    const finite = compile(ce.expr(['PolyLog', 1.5, 1]), { fallback: false });
    expect(pole.run!()).toBe(Infinity);
    expect(finite.run!()).toBeCloseTo(2.612375348685488, 12);
  });
});
