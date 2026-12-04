import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

const ce = new ComputeEngine();
ce.declare('d', 'real');
ce.assign('fixedDivisor', 500);

function rangeLength(divisor: 'd' | 'fixedDivisor') {
  const step = ['Divide', ['Multiply', 2, 'Pi'], divisor] as const;
  return ce.box([
    'Length',
    ['Range', 0, ['Subtract', ['Multiply', 2, 'Pi'], step], step],
  ]);
}

describe('compiled range counts include the last step', () => {
  test('range length with a runtime divisor', () => {
    const fn = compile(rangeLength('d'), { fallback: false });
    expect(fn.success).toBe(true);
    expect(fn.run!({ d: 500 })).toBe(500);
  });

  test('range length with an assigned divisor', () => {
    const fn = compile(rangeLength('fixedDivisor'), { fallback: false });
    expect(fn.success).toBe(true);
    expect(fn.run!({})).toBe(500);
  });

  test('a materialized range includes a rounded endpoint', () => {
    const fn = compile(ce.box(['Range', 0, 'h', 's']), { fallback: false });
    expect(fn.success).toBe(true);
    const v = fn.run!({ h: 0.3, s: 0.1 }) as number[];
    expect(v.length).toBe(4);
    // A zero or sign-mismatched step at run time is the empty range, as in
    // the interpreter.
    expect(fn.run!({ h: 0.3, s: 0 })).toEqual([]);
    expect(fn.run!({ h: 0.3, s: -0.1 })).toEqual([]);
  });

  test('a counted loop visits the rounded endpoint', () => {
    const fn = compile(
      ce.box([
        'Comprehension',
        'k',
        ['Element', 'k', ['Range', 'lo', 'hi', 'step']],
      ]),
      { fallback: false, constantFold: false }
    );
    expect(fn.success).toBe(true);
    const v = fn.run!({
      lo: 0,
      hi: (2 - 2 / 500) * Math.PI,
      step: (2 * Math.PI) / 500,
    }) as number[];
    expect(v.length).toBe(500);
    expect((fn.run!({ lo: 0, hi: 0.3, step: 0.1 }) as number[]).length).toBe(
      4
    );
  });
});
