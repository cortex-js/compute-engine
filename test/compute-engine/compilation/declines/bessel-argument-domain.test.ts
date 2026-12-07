import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

describe('COMPILED BESSEL FUNCTIONS ARE REAL-ONLY', () => {
  test('a complex operand is refused, not computed by the real kernel', () => {
    const ce = new ComputeEngine();
    ce.declare('z', 'complex');
    for (const h of ['BesselJ', 'BesselY', 'BesselI', 'BesselK']) {
      const f = compile(ce.box([h, 0, 'z'])) as any;
      // The real kernel of `BesselI` gave 1 at 1 + i (the value is
      // 0.9376 + 0.4965i).
      const value = f.success ? f.run({ z: { re: 1, im: 1 } }) : null;
      expect(value === null || Number.isNaN(value)).toBe(true);
    }
  });
});
