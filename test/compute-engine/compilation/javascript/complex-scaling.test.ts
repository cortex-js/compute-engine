import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { complexQuotientRows } from '../../fixtures/complex-scaling';

const ce = new ComputeEngine();
ce.declare('z', 'complex');

test.each(complexQuotientRows)(
  'compiled %s(%p + %pi)',
  (head, re, im, expectedRe, expectedIm) => {
    const result = compile(ce.box([head, 'z']), { fallback: false });
    expect(result.success).toBe(true);
    const value = result.run!({ z: { re, im } }) as number | { re: number; im: number };
    const [vr, vi] = typeof value === 'number' ? [value, 0] : [value.re, value.im];
    expect(vr === 0 ? 0 : vr).toBe(expectedRe);
    expect(vi === 0 ? 0 : vi).toBe(expectedIm);
  }
);
