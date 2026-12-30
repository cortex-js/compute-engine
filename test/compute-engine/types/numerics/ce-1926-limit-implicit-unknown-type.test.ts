import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

const leftX: any = ['Function', ['If', ['Less', 'x', 0], 'x', 5], 'x'];

function evaluated(json: unknown): string {
  return ce
    .box(json as any)
    .evaluate()
    .toString();
}

describe('Function parameters with a conditional body', () => {
  test('a discontinuity has two different one-sided limits', () => {
    // The sides differ (0 from below, 5 from above): the two-sided limit
    // stays unevaluated, and its numeric value is NaN.
    expect(ce.box(['Limit', leftX, 0]).evaluate().operator).toBe('Limit');
    expect(ce.box(['Limit', leftX, 0]).N().toString()).toBe('NaN');
    expect(evaluated(['Limit', leftX, 0, -1])).toBe('0');
    expect(evaluated(['Limit', leftX, 0, 1])).toBe('5');
    expect(evaluated(['Limit', ['If', ['NotEqual', 'x', 0], 'x', 5], 'x', 0])).toBe(
      '0'
    );
    expect(evaluated(['Limit', ['If', ['Equal', 'x', 1], 5, 'x'], 'x', 1])).toBe(
      '1'
    );
  });

  test('the LaTeX form names the variable', () => {
    expect(ce.box(['Limit', ['If', ['Equal', 'x', 1], 5, 'x'], 'x', 1]).latex).toBe(
      '\\lim_{x\\to1}\\text{if }x=1\\text{ then }5\\text{ else }x'
    );
  });

  test('a second name in the condition remains free', () => {
    const body = ['If', ['Less', 'y', 0], 'x', 5];
    expect(evaluated(['Limit', body, 'x', 0])).toBe('If(y < 0, 0, 5)');
  });

  test('a call of an undeclared function is the body', () => {
    expect(evaluated(['Limit', ['g', 'x'], 'x', 0])).toBe('g(0)');
  });

  test('NLimit, ND and NIntegrate read the operand the same way', () => {
    expect(evaluated(['NLimit', leftX, 0, -1])).toBe('0');
    expect(ce.box(['ND', leftX, 1]).evaluate().re).toBeCloseTo(0, 10);
    expect(ce.box(['NIntegrate', leftX, -1, 1]).evaluate().re).toBeCloseTo(
      4.5,
      10
    );
  });

  test('an operand that denotes a function is not a body', () => {
    expect(evaluated(['Limit', ['InverseFunction', 'Sin'], 0])).toBe('0');
  });
});
