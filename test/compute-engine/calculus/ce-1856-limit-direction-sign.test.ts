import { ComputeEngine } from '../../../src/compute-engine';
import type { ExpressionInput } from '../../../src/compute-engine/global-types';

const ce = new ComputeEngine();

const ABS_OVER_X: ExpressionInput = ['Divide', ['Abs', 'x'], 'x'];

describe('CE-1856 the symbolic limit reads the sign of the direction', () => {
  test('a negative direction other than -1 is the limit from below', () => {
    expect(ce.expr(['Limit', ABS_OVER_X, 0, -2]).evaluate().toString()).toBe(
      '-1'
    );
    expect(
      ce
        .expr(['Limit', ['Divide', 1, 'x'], 0, -0.5])
        .evaluate()
        .toString()
    ).toBe('-oo');
  });

  test('a positive direction other than 1 is the limit from above', () => {
    expect(ce.expr(['Limit', ABS_OVER_X, 0, 3]).evaluate().toString()).toBe(
      '1'
    );
  });

  test('the symbolic and the numeric paths agree', () => {
    expect(ce.expr(['NLimit', ABS_OVER_X, 0, -2]).N().re).toBe(-1);
    expect(ce.expr(['Limit', ABS_OVER_X, 0, -2]).N().re).toBe(-1);
  });
});
