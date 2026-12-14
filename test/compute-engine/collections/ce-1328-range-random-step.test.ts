import { ComputeEngine } from '../../../src/compute-engine/index.ts';

// The canonical form of `Range` folds a step whose symbols are all
// constants, so `Range(0, 3, Pi/4)` keeps an exact step. A step that holds a
// random draw is impure: folding it would make the draw once, at boxing, and
// each evaluation would then give the same list (CE-1328).

const ce = new ComputeEngine();

describe('CE-1328: a Range step that holds a random draw', () => {
  test('the canonical form keeps the draw', () => {
    const expr = ce.box(['Range', 0, 3, ['Add', 0.5, ['Random']]]);
    expect(expr.json).toEqual(['Range', 0, 3, ['Add', 0.5, ['Random']]]);
    expect(expr.isPure).toBe(false);
  });

  test('each evaluation draws a new step', () => {
    const expr = ce.box(['Range', 0, 3, ['Add', 0.5, ['Random']]]);
    const steps = new Set<string>();
    for (let i = 0; i < 10; i++)
      steps.add(JSON.stringify(expr.evaluate().json));
    expect(steps.size).toBeGreaterThan(1);
  });

  test('a pure constant step is still folded', () => {
    expect(ce.box(['Range', 0, 3, ['Divide', 1, 2]]).json).toEqual([
      'Range',
      0,
      3,
      ['Rational', 1, 2],
    ]);
  });
});
