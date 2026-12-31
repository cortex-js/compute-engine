import { ComputeEngine } from '../../../../src/compute-engine.js';
import type { ExpressionInput } from '../../../../src/compute-engine/global-types.js';

const ce = new ComputeEngine();

const numeric = (json: ExpressionInput) => ce.expr(json).N();

const ABS_OVER_X: ExpressionInput = ['Divide', ['Abs', 'x'], 'x'];
const fOfX = (body: ExpressionInput): ExpressionInput => ['Function', body, 'x'];

describe('CE-1852 the numeric value of a Limit with no direction is two-sided', () => {
  test('one-sided limits that differ give NaN', () => {
    expect(numeric(['Limit', fOfX(ABS_OVER_X), 0]).isNaN).toBe(true);
    expect(numeric(['Limit', fOfX(['Floor', 'x']), 2]).isNaN).toBe(true);
    expect(numeric(['Limit', fOfX(['Arctan', ['Divide', 1, 'x']]), 0]).isNaN).toBe(
      true
    );
  });

  test('the form with a variable is two-sided too', () => {
    expect(numeric(['Limit', ABS_OVER_X, 'x', 0]).isNaN).toBe(true);
  });

  test('a direction selects one side', () => {
    expect(numeric(['Limit', fOfX(ABS_OVER_X), 0, 1]).re).toBe(1);
    expect(numeric(['Limit', fOfX(ABS_OVER_X), 0, -1]).re).toBe(-1);
  });

  test('a bounded sine times x has symbolic limit zero', () => {
    const f: ExpressionInput = ['Multiply', 'x', ['Sin', ['Divide', 1, 'x']]];
    expect(ce.expr(['Limit', fOfX(f), 0]).evaluate().isSame(0)).toBe(true);
    expect(numeric(['Limit', fOfX(f), 0]).re).toBe(0);
  });

  // The phase of the outer sine oscillates and has no Laurent expansion.
  // The symbolic solver declines, so the numeric path samples both sides.
  const oscillation: ExpressionInput = [
    'Multiply',
    'x',
    ['Sin', ['Sin', ['Divide', 1, 'x']]],
  ];

  test('one-sided limits that agree give their value', () => {
    const f = oscillation;
    expect(ce.expr(['Limit', fOfX(f), 0]).evaluate().operator).toBe('Limit');
    expect(numeric(['Limit', fOfX(f), 0]).re).toBeCloseTo(0, 6);
  });

  // The function has no real value on one side of the point, so that side
  // is not a side of the limit.
  test('a function with values on one side only has the limit from that side', () => {
    expect(numeric(['Limit', fOfX(['Multiply', 'x', ['Ln', 'x']]), 0]).re).toBe(0);
    // √(sin x) is real below 3π and not above. It is real again at 3π + 2π,
    // which is not near the point.
    expect(
      numeric(['Limit', fOfX(['Sqrt', ['Sin', 'x']]), ['Multiply', 3, 'Pi']]).re
    ).toBeCloseTo(0, 4);
  });

  // x^x has a real value at each negative integer, and at no other negative
  // number near it.
  test('isolated values on a side do not make it a side of the limit', () => {
    expect(numeric(['Limit', fOfX(['Power', 'x', 'x']), 0]).re).toBeCloseTo(1, 9);
  });

  // The samples just above 0 are ∞/∞. The limit is 1 from above and 0 from
  // below.
  test('a side whose samples overflow is still a side', () => {
    for (const k of [1, 1000]) {
      const e: ExpressionInput = ['Exp', ['Divide', k, 'x']];
      expect(numeric(['Limit', fOfX(['Divide', e, ['Add', 1, e]]), 0]).isNaN).toBe(
        true
      );
    }
  });

  test('the two sides of a large limit agree within a relative tolerance', () => {
    const f: ExpressionInput = ['Add', 1e7, oscillation];
    expect(ce.expr(['Limit', fOfX(f), 0]).evaluate().operator).toBe('Limit');
    expect(numeric(['Limit', fOfX(f), 0]).re).toBeCloseTo(1e7, 1);
  });

  test('interpreted samples give the same sides as compiled samples', () => {
    const interpreted = new ComputeEngine();
    interpreted.jit = 'off';
    const n = (json: ExpressionInput) => interpreted.expr(json).N();
    expect(n(['Limit', fOfX(ABS_OVER_X), 0]).isNaN).toBe(true);
    expect(n(['Limit', fOfX(['Multiply', 'x', ['Ln', 'x']]), 0]).re).toBe(0);
    expect(n(['Limit', fOfX(['Power', 'x', 'x']), 0]).re).toBeCloseTo(1, 9);
  });

  test('a limit at infinity has one side', () => {
    expect(
      numeric(['Limit', fOfX(['Divide', ['Abs', 'x'], 'x']), 'NegativeInfinity']).re
    ).toBe(-1);
  });

  test('NLimit with no direction is the limit from above', () => {
    expect(numeric(['NLimit', fOfX(ABS_OVER_X), 0]).re).toBe(1);
    expect(numeric(['NLimit', fOfX(ABS_OVER_X), 0, 0]).isNaN).toBe(true);
  });
});

describe('CE-1856 the symbolic limit reads the sign of the direction', () => {
  test('a negative direction other than -1 is the limit from below', () => {
    expect(ce.expr(['Limit', fOfX(ABS_OVER_X), 0, -2]).evaluate().toString()).toBe(
      '-1'
    );
    expect(
      ce
        .expr(['Limit', fOfX(['Divide', 1, 'x']), 0, -0.5])
        .evaluate()
        .toString()
    ).toBe('-oo');
  });

  test('a positive direction other than 1 is the limit from above', () => {
    expect(ce.expr(['Limit', fOfX(ABS_OVER_X), 0, 3]).evaluate().toString()).toBe(
      '1'
    );
  });

  test('the symbolic and the numeric paths agree', () => {
    expect(ce.expr(['NLimit', fOfX(ABS_OVER_X), 0, -2]).N().re).toBe(-1);
    expect(ce.expr(['Limit', fOfX(ABS_OVER_X), 0, -2]).N().re).toBe(-1);
  });
});
