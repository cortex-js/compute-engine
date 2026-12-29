/**
 * CE-1951: the first operand of `Limit` can denote a function without being
 * a `Function` literal: `InverseFunction(Sin)`, `Composition(Sin, Cos)`,
 * `Derivative(Sin, 1)`. The evaluate handler and the LaTeX serializer read
 * the operands of such an operand as the body and the variable of a
 * literal: `Limit(InverseFunction(Sin), 0)` was the function name `Sin`.
 * A function of any form is applied to a variable, and the limit is that of its
 * value.
 */
import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

const arcsin: any = ['InverseFunction', 'Sin'];
const sinCos: any = ['Composition', 'Sin', 'Cos'];
const cosine: any = ['Derivative', 'Sin', 1];

function numeric(json: unknown): number {
  return ce.box(json as any).N().re;
}

describe('CE-1951: limit of an operand that denotes a function', () => {
  test('the exact limit is that of the value of the function', () => {
    for (const [f, expected] of [
      [arcsin, '0'],
      [sinCos, 'sin(1)'],
      [cosine, '1'],
    ])
      expect(ce.box(['Limit', f, 0]).evaluate().toString()).toBe(expected);
  });

  test('the exact limit of a derivative is the limit of the function it is', () => {
    expect(ce.box(['Limit', cosine, 0]).evaluate().json).toBe(1);
  });

  test('the numeric value is the limit of the function', () => {
    expect(numeric(['Limit', arcsin, 0])).toBeCloseTo(0, 10);
    expect(numeric(['Limit', sinCos, 0])).toBeCloseTo(Math.sin(1), 10);
    expect(numeric(['Limit', cosine, 0])).toBeCloseTo(1, 10);
    expect(numeric(['NLimit', sinCos, 0])).toBeCloseTo(Math.sin(1), 10);
    expect(numeric(['NLimit', sinCos, 1])).toBeCloseTo(
      Math.sin(Math.cos(1)),
      10
    );
  });

  test('a sample that is not real is not read as its real part', () => {
    // arcsin(t) for t > 1 is π/2 − i·arccosh(t): the limit at ∞ is not π/2.
    expect(ce.box(['NLimit', arcsin, 'Infinity']).N().isNaN).toBe(true);
    expect(
      ce.box(['NLimit', ['InverseFunction', 'Cos'], 'Infinity']).N().isNaN
    ).toBe(true);
  });

  test('a bare function name keeps its value', () => {
    expect(ce.box(['Limit', 'Sin', 0]).N().re).toBe(0);
  });

  test('the LaTeX form is a call of Limit that reads back as the same limit', () => {
    // Only a `Function` literal has a body and a variable for the
    // `\lim_{x\to a}` notation. Named functions keep their call form.
    // A bare scalar becomes the variable of a function literal.
    expect(ce.box(['Limit', arcsin, 0]).latex).toBe(
      '\\operatorname{Limit}(\\sin^{-1}, 0)'
    );
    expect(ce.box(['Limit', 'Sin', 0]).latex).toBe(
      '\\operatorname{Limit}(\\sin, 0)'
    );
    for (const json of [
      ['Limit', arcsin, 0],
      ['Limit', sinCos, 0, -1],
      ['Limit', 'Sin', 0],
      ['NLimit', arcsin, 0],
    ]) {
      const e = ce.box(json as any);
      expect(ce.parse(e.latex).isSame(e)).toBe(true);
    }
  });

  test('a stored formula is not a function', () => {
    const scoped = new ComputeEngine();
    scoped.assign('G', scoped.parse('\\sin(x)'));
    const byName = scoped.box(['Limit', 'G', 2]);
    expect(byName.latex).toBe('\\operatorname{Limit}(G, 2)');
    expect(byName.evaluate().operator).toBe('Error');
    expect(scoped.box(['Limit', 'G', 'x', 2]).N().re).toBeCloseTo(
      Math.sin(2),
      10
    );
    expect(scoped.box(['Limit', ['Evaluate', 'G'], 2]).N().re).toBeCloseTo(
      Math.sin(2),
      10
    );
  });
});
