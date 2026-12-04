import assert from 'node:assert/strict';
import { ComputeEngine, compile } from '../../../../src/compute-engine';

type ComplexValue = { re: number; im: number };

describe('JavaScript compilation of Zeta with a complex argument (CE-1600)', () => {
  const ce = new ComputeEngine();
  ce.declare('z', 'complex');
  ce.declare('t', 'real');
  ce.declare('x', 'real');

  const zeta = compile<'javascript', ComplexValue | number>(
    ce.box(['Zeta', 'z']),
    { fallback: false }
  );

  test('a complex input reaches the complex helper and returns both components', () => {
    expect(zeta.success).toBe(true);
    expect(zeta.code).toContain('ir.czeta(');
    assert(zeta.run);
    const value = zeta.run({ z: { re: 2, im: 3 } });
    assert(typeof value === 'object');
    // Independent mpmath reference, also used by the direct kernel suite.
    expect(value.re).toBeCloseTo(0.7980219851462758, 12);
    expect(value.im).toBeCloseTo(-0.1137443080529385, 12);
  });

  test('a complex input on the real axis gives a real value', () => {
    assert(zeta.run);
    const value = zeta.run({ z: { re: 2, im: 0 } });
    const re = typeof value === 'number' ? value : value.re;
    const im = typeof value === 'number' ? 0 : value.im;
    expect(re).toBeCloseTo(Math.PI ** 2 / 6, 12);
    expect(im).toBe(0);
  });

  test('a real parameter feeds the complex helper and Abs returns a scalar', () => {
    const magnitude = compile<'javascript', number>(
      ce.box([
        'Abs',
        [
          'Zeta',
          ['Add', ['Rational', 1, 2], ['Multiply', 'ImaginaryUnit', 't']],
        ],
      ]),
      { fallback: false }
    );
    expect(magnitude.success).toBe(true);
    expect(magnitude.code).toContain('ir.czeta(');
    assert(magnitude.run);
    expect(magnitude.run({ t: 5 })).toBeCloseTo(0.7388634282752647, 12);
  });

  test('the pole gives a non-finite result', () => {
    assert(zeta.run);
    const value = zeta.run({ z: { re: 1, im: 0 } });
    if (typeof value === 'number') expect(Number.isFinite(value)).toBe(false);
    else expect(Number.isFinite(value.re) && Number.isFinite(value.im)).toBe(false);
  });

  test('a real input stays on the real kernel in complex mode', () => {
    const real = compile(ce.box(['Zeta', 'x']), {
      mode: 'complex',
      fallback: false,
    });
    expect(real.success).toBe(true);
    expect(real.code).toContain('ir.zeta(');
    expect(real.code).not.toContain('czeta');
  });
});
