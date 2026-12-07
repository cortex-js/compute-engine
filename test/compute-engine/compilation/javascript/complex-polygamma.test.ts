import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

const ce = new ComputeEngine();

describe('PolyGamma JS compile: a complex-typed argument', () => {
  ce.declare('pg340_n', 'integer');
  ce.declare('pg340_z', 'complex');

  test('the complex lane preserves both components (CE-1600)', () => {
    const compiled = compile(ce.box(['PolyGamma', 'pg340_n', 'pg340_z']));
    expect(compiled.success).toBe(true);
    const got = compiled.run?.({
      pg340_n: 1,
      pg340_z: { re: 1, im: 2 },
    } as any) as unknown as { re: number; im: number };
    expect(got.re).toBeCloseTo(0.12493116214094458, 12);
    expect(got.im).toBeCloseTo(-0.47782555014722975, 12);
  });
});
