import assert from 'node:assert/strict';
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';

test('compiled Integrate finds a narrow peak with a variable bound (CE-1312)', () => {
  const ce = new ComputeEngine();
  const result = compile(
    ce.box([
      'Integrate',
      ['Multiply', ['Power', 'x', 25], ['Exp', ['Negate', 'x']]],
      ['Limits', 'x', 0, 'y'],
    ])
  );

  expect(result.success).toBe(true);
  assert(result.run);
  const expected = 1.5511210043330986e25; // 25!
  for (const y of [1e4, 1e7]) {
    const value = result.run({ y });
    assert(typeof value === 'number');
    expect(Math.abs(value - expected)).toBeLessThan(1e-9 * expected);
  }
});
