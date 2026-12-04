import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { expectComplex, HUGE, TINY, INV_HUGE, INV_TINY } from '../../fixtures/complex-division';

const ce = new ComputeEngine();
ce.declare('z', 'complex');
ce.declare('w', 'complex');
const result = compile(ce.box(['Divide', 'z', 'w']), { fallback: false });

test.each([
  [[1, 0], [HUGE, HUGE], INV_HUGE],
  [[1, 0], [TINY, TINY], INV_TINY],
  [[HUGE, HUGE], [1, 1], { re: HUGE, im: 0 }],
  [[3, 4], [1, 2], { re: 11 / 5, im: -2 / 5 }],
  [[1e-300, 2e-300], [3e-10, -1e-10], { re: 1e-291, im: 7e-291 }],
  // The unscaled numerator products underflow at this input.
  [[2 ** -1000, 0], [2 ** -100, 2 ** -100], { re: 2 ** -901, im: -(2 ** -901) }],
] as const)('compiled Divide(%j, %j)', ([ar, ai], [br, bi], expected) => {
  expect(result.success).toBe(true);
  const actual = result.run!({ z: { re: ar, im: ai }, w: { re: br, im: bi } }) as
    number | { re: number; im: number };
  expectComplex(typeof actual === 'number' ? { re: actual, im: 0 } : actual, expected);
});
