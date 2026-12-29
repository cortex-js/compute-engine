/**
 * CE-1926: the first operand of the implicit form `Limit(f, a)` is the body
 * of the limit also when its type is unknown (`If(x < 0, x, 5)` with `x` of
 * unknown type, `g(x)` with `g` undeclared). Such an operand was kept as it
 * was written, and the handlers read its operands as the body and the
 * variable of a function literal: `Limit(If(x < 0, x, 5), 0)` was the limit
 * of `x < 0`, the boolean `False`.
 */
import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

const leftX: any = ['If', ['Less', 'x', 0], 'x', 5];

function evaluated(json: unknown): string {
  return ce
    .box(json as any)
    .evaluate()
    .toString();
}

describe('CE-1926: implicit limit of an operand of unknown type', () => {
  test('the witness', () => {
    expect(ce.box(['Limit', leftX, 0]).json).toEqual([
      'Limit',
      ['Function', ['Block', leftX], 'x'],
      0,
    ]);
    // The sides differ (0 from below, 5 from above): the two-sided limit
    // stays unevaluated, and its numeric value is NaN.
    expect(ce.box(['Limit', leftX, 0]).evaluate().operator).toBe('Limit');
    expect(ce.box(['Limit', leftX, 0]).N().toString()).toBe('NaN');
    expect(evaluated(['Limit', leftX, 0, -1])).toBe('0');
    expect(evaluated(['Limit', leftX, 0, 1])).toBe('5');
    expect(evaluated(['Limit', ['If', ['NotEqual', 'x', 0], 'x', 5], 0])).toBe(
      '0'
    );
    expect(evaluated(['Limit', ['If', ['Equal', 'x', 1], 5, 'x'], 1])).toBe(
      '1'
    );
  });

  test('the LaTeX form names the variable', () => {
    expect(ce.box(['Limit', ['If', ['Equal', 'x', 1], 5, 'x'], 1]).latex).toBe(
      '\\lim_{x\\to1}\\text{if }x=1\\text{ then }5\\text{ else }x'
    );
  });

  test('two names are an error, also in a condition', () => {
    const body = ['If', ['Less', 'y', 0], 'x', 5];
    expect(evaluated(['Limit', body, 0])).toContain('callback-arity');
    expect(evaluated(['Limit', body, 'x', 0])).toBe('If(y < 0, 0, 5)');
  });

  test('a call of an undeclared function is the body', () => {
    expect(evaluated(['Limit', ['g', 'x'], 0])).toBe('g(0)');
  });

  test('NLimit, ND and NIntegrate read the operand the same way', () => {
    expect(evaluated(['NLimit', leftX, 0, -1])).toBe('0');
    expect(ce.box(['ND', leftX, 1]).evaluate().re).toBeCloseTo(0, 10);
    expect(ce.box(['NIntegrate', leftX, -1, 1]).evaluate().re).toBeCloseTo(
      4.5,
      10
    );
  });

  test('a parsed operand of unknown type is the body', () => {
    for (const latex of [
      '\\mathrm{NIntegrate}(\\text{if }x\\lt0\\text{ then }x\\text{ else }5, -1, 1)',
      '\\operatorname{NIntegrate}(\\begin{cases}x & x<0\\\\ 5 & \\text{otherwise}\\end{cases}, -1, 1)',
    ])
      expect(ce.parse(latex).evaluate().re).toBeCloseTo(4.5, 10);
  });

  test('an operand that denotes a function is not a body', () => {
    expect(ce.box(['Limit', ['InverseFunction', 'Sin'], 0]).json).toEqual([
      'Limit',
      ['InverseFunction', 'Sin'],
      0,
    ]);
  });
});
