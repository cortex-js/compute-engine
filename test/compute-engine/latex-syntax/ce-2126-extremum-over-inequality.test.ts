import type { MathJsonExpression } from '../../../src/math-json/types';
import { ComputeEngine } from '../../../src/compute-engine';
import { engine as ce } from '../../utils';

// CE-2126. In the subscript of `\max`, `\min`, `\sup` and `\inf`, an
// inequality `a \le i \le b` is the integer range `["Range", a, b, 1]` when
// the index is named `i`, `j`, `k`, `m` or `n`. With another index name it
// stays an `expected-set-membership` error: `\sup_{0 \le x \le 1} x(1-x)` is
// usually over the real interval, whose supremum is 1/4, and the integers 0
// and 1 would give 0.

function raw(latex: string): MathJsonExpression {
  return ce.parse(latex, { canonical: false }).json as MathJsonExpression;
}

function value(latex: string): MathJsonExpression {
  return ce.parse(latex).evaluate().json as MathJsonExpression;
}

function isSubscriptError(latex: string): boolean {
  const expr = raw(latex) as MathJsonExpression[];
  const arg = expr[1] as MathJsonExpression[];
  return (
    expr.length === 2 &&
    arg[0] === 'Error' &&
    arg[1] === "'expected-set-membership'"
  );
}

describe('CE-2126: an extremum over an inequality', () => {
  test('the witness: the largest of 1 to 3 is 3', () => {
    expect(raw('\\max_{1 \\le i \\le 3} i')).toEqual([
      'Max',
      ['Map', ['Function', 'i', 'i'], ['Range', 1, 3, 1]],
    ]);
    expect(value('\\max_{1 \\le i \\le 3} i')).toEqual(3);
    expect(ce.parse('\\max_{1 \\le i \\le 3} i').freeVariables).toEqual([]);
  });

  test('each index name of the convention, under each operator', () => {
    expect(value('\\min_{1 \\le j \\le 4} (j-3)^2')).toEqual(0);
    expect(value('\\sup_{0 \\le k \\le 5}\\frac{1}{k+1}')).toEqual(1);
    expect(value('\\inf_{0 \\le m \\le 3}\\frac{1}{m+1}')).toEqual([
      'Rational',
      1,
      4,
    ]);
    expect(value('\\max_{2 \\le n \\le 4} n^2')).toEqual(16);
  });

  test('the largest of a_1 to a_n reads the elements of a', () => {
    const local = new ComputeEngine();
    local.assign('a', local.box(['List', 5, 7, 3]));
    expect(local.parse('\\max_{1 \\le i \\le 3} a_i').evaluate().json).toEqual(
      7
    );
    expect(local.parse('\\min_{1 \\le k \\le 3} a_k').evaluate().json).toEqual(
      3
    );
    // A symbolic bound keeps the extremum unevaluated, and stays free.
    expect(ce.parse('\\max_{1 \\le i \\le n} a_i').freeVariables).toEqual([
      'a',
      'n',
    ]);
  });

  test('a lower bound above the upper bound is empty', () => {
    expect(raw('\\max_{1 \\le i \\le 0} i')).toEqual([
      'Max',
      ['Map', ['Function', 'i', 'i'], ['Range', 1, 0, 1]],
    ]);
    expect(value('\\max_{1 \\le i \\le 0} i')).toEqual('NaN');
  });

  test('the serialized LaTeX is the range form, and reads back', () => {
    const expr = ce.parse('\\max_{1 \\le i \\le 3} i^2');
    expect(expr.latex).toBe('\\max_{i=1}^{3}i^2');
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
  });

  test('the accepted limit: n is an integer even under sup', () => {
    // The real supremum of n(1-n) on [0, 1] is 1/4; the rule reads `n` as an
    // integer, as the user decided.
    expect(value('\\sup_{0 \\le n \\le 1} n(1-n)')).toEqual(0);
  });

  test('another inequality is an error', () => {
    for (const latex of [
      // Another index name: a real interval, by convention.
      '\\sup_{0 \\le x \\le 1} x(1-x)',
      '\\max_{0 \\le t \\le 1} t',
      '\\max_{1 \\le i_1 \\le 3} i_1',
      // One bound: `i \le n` gives no lower bound.
      '\\min_{i \\le n} a_i',
      '\\max_{1 \\le i} i',
      // A superscript after the inequality is not used.
      '\\max_{1 \\le i \\le 3}^{5} i',
      // A condition after the inequality is not dropped.
      '\\max_{1 \\le i \\le 3, i \\ne 2} i',
      // A strict inequality, and a chain written with `\ge`.
      '\\max_{1 < i < 3} i',
      '\\max_{3 \\ge i \\ge 1} i',
    ])
      expect([latex, isSubscriptError(latex)]).toEqual([latex, true]);
  });

  test('the index is not an undeclared symbol; the upper bound is', () => {
    const names = (latex: string) =>
      (
        new ComputeEngine().parse(latex, { diagnostics: true })
          .parseDiagnostics ?? []
      )
        .filter((d) => d.code === 'undeclared-symbol')
        .map((d) => d.detail?.name);
    expect(names('\\max_{1 \\le i \\le 3} i^2')).toEqual([]);
    expect(names('\\max_{1 \\le i \\le n} i^2')).toEqual(['n']);
  });
});
