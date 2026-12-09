import type { MathJsonExpression } from '../../../src/math-json/types';
import { ComputeEngine } from '../../../src/compute-engine';
import { engine as ce } from '../../utils';

// CE-1751. The subscript of `\max` (and `\min`, `\sup`, `\inf`) is read as
// the indexing set of `\sum`: an integer range `i=a` with the superscript
// `b`, or `i=a..b`, is the set `["Range", a, b, 1]`, and the conditions after
// `x \in S` filter `S`. Both gave an `expected-set-membership` error. An
// inequality `a \le x \le b` stays an error unless its index is named `i`,
// `j`, `k`, `m` or `n` (CE-2126): under `\sup` it is usually a real interval,
// and the integers in it would give a wrong value.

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

describe('CE-1751: an extremum over a range or a filtered set', () => {
  test('the witness: the largest of 1 to 3 is 3', () => {
    const json = ['Max', ['Map', ['Function', 'i', 'i'], ['Range', 1, 3, 1]]];
    expect(raw('\\max_{i=1}^{3} i')).toEqual(json);
    expect(raw('\\max_{i=1..3} i')).toEqual(json);
    expect(value('\\max_{i=1}^{3} i')).toEqual(3);
    expect(value('\\max_{i=1..3} i')).toEqual(3);
    expect(ce.parse('\\max_{i=1}^{3} i').freeVariables).toEqual([]);
  });

  test('min, sup and inf over a range', () => {
    expect(value('\\min_{i=1}^{4} (i-3)^2')).toEqual(0);
    expect(value('\\sup_{k=0}^{5}\\frac{1}{k+1}')).toEqual(1);
    expect(value('\\inf_{k=0}^{3}\\frac{1}{k+1}')).toEqual(['Rational', 1, 4]);
  });

  test('a range with a lower bound above the upper bound is empty', () => {
    // As the sum of `i=1` to `0` is. `Range(1, 0)` with no step counts
    // down, and would give the value at 1.
    expect(raw('\\max_{i=1}^{0} i^2')).toEqual([
      'Max',
      ['Map', ['Function', ['Power', 'i', 2], 'i'], ['Range', 1, 0, 1]],
    ]);
    expect(value('\\max_{i=1}^{0} i^2')).toEqual('NaN');
  });

  test('the largest of a_1 to a_n reads the elements of a', () => {
    const local = new ComputeEngine();
    local.assign('a', local.box(['List', 5, 7, 3]));
    expect(local.parse('\\max_{i=1}^{3} a_i').evaluate().json).toEqual(7);
    expect(local.parse('\\min_{i=1..3} a_i').evaluate().json).toEqual(3);
    // A symbolic bound keeps the extremum unevaluated, and stays free.
    const expr = ce.parse('\\max_{i=1}^{n} a_i');
    expect(expr.freeVariables).toEqual(['a', 'n']);
    expect(expr.json).toEqual([
      'Max',
      [
        'Map',
        ['Function', ['Block', ['Subscript', 'a', ['Delimiter', 'i']]], 'i'],
        ['Range', 1, 'n', 1],
      ],
    ]);
  });

  test('the conditions after x in S filter the set', () => {
    expect(raw('\\max_{x \\in S, x > 1} x')).toEqual([
      'Max',
      [
        'Map',
        ['Function', 'x', 'x'],
        ['Filter', 'S', ['Function', ['Greater', 'x', 1], 'x']],
      ],
    ]);
    expect(value('\\max_{x \\in \\{1,2,3\\}, x < 3} x')).toEqual(2);
    expect(value('\\max_{x \\in \\{1,2,3\\}, x < 3, x > 1} x^2')).toEqual(4);
    // The condition reads the index by value, as the body does.
    const local = new ComputeEngine();
    local.assign('a', local.box(['List', 5, 7, 3]));
    expect(
      local.parse('\\max_{n \\in \\{1,2,3\\}, a_n < 7} a_n').evaluate().json
    ).toEqual(5);
  });

  test('the serialized LaTeX reads back as the same expression', () => {
    for (const [latex, expected] of [
      ['\\max_{i=1..3} i', '\\max_{i=1}^{3}i'],
      ['\\max_{i=1}^{0} i', '\\max_{i=1}^{0}i'],
      ['\\min_{i=2^k}^{n+1} i^2', '\\min_{i=2^{k}}^{n+1}i^2'],
      ['\\max_{x \\in S, x > 1} x', '\\max_{x\\in S, 1\\lt x}x'],
      ['\\max_{x \\in S, (x = 1)} x', '\\max_{x\\in S, x=1}x'],
      [
        '\\max_{x \\in \\{1,2,3\\}, x < 3, x > 1} x',
        '\\max_{x\\in \\lbrace1, 2, 3\\rbrace, x\\lt3\\land1\\lt x}x',
      ],
    ]) {
      const expr = ce.parse(latex);
      expect(expr.latex).toBe(expected);
      expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
      expect(ce.box(expr.json).isSame(expr)).toBe(true);
    }
  });

  test('another range or filter keeps the set form', () => {
    // `Range(1, 0)` with no step counts down: it is not the set of
    // `\max_{i=1}^{0}`.
    for (const [set, latex] of [
      [['Range', 1, 9, 2], '\\max_{i\\in1..3..9}i'],
      [['Range', 1, 3], '\\max_{i\\in1..3}i'],
      [
        ['Filter', 'S', ['Function', ['Greater', 'y', 1], 'y']],
        '\\max_{i\\in\\operatorname{Filter}(S, y\\mapsto1\\lt y)}i',
      ],
    ] as [MathJsonExpression, string][]) {
      const expr = ce.box(['Max', ['Map', ['Function', 'i', 'i'], set]]);
      expect(expr.latex).toBe(latex);
      expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
    }
  });

  test('another subscript or superscript is an error', () => {
    for (const latex of [
      // An inequality: under `\sup` it is usually a real interval, whose
      // supremum is 1/4, not the value 0 at the integers 0 and 1.
      '\\sup_{0 \\le x \\le 1} x(1-x)',
      // One bound: `i \le 3` gives no lower bound.
      '\\min_{i \\le 3} i',
      '\\max_{i \\ge 1} i',
      '\\max_{i \\ge 1}^{3} i',
      '\\max_{i=1} i',
      // A chain `Equal(i, j, 1)` names two indexes.
      '\\max_{i=j=1}^{3} i',
      // A step would be lost.
      '\\max_{i=1..3..6} i',
      // A condition after a range is not dropped.
      '\\max_{i=1..3, i \\ne 2} i',
      '\\max_{\\text{junk}, x \\in S} x',
      // A superscript that is not the one upper bound.
      '\\max_{i=1..3}^{5} i',
      '\\max_{i=1}^{3, 4} i',
      '\\max_{x \\in S}^{2} x',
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
    expect(names('\\max_{i=1}^{3} i^2')).toEqual([]);
    expect(names('\\max_{i=1}^{n} i^2')).toEqual(['n']);
    expect(names('\\max_{x \\in \\{1,2\\}, x > 1} x')).toEqual([]);
  });
});
