import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// `D`, `Expand`, `Solve`, `Integrate` and `Limit` hold their operand. A call
// of a library operator that computes a number from written-out elements
// (`Determinant`, `Trace`, `Dot`, `Norm`, `Mean`, `Sum` of a collection) is
// reduced to its closed form before their rules run
// (`reduceClosedFormCall()` in `boxed-expression/utils.ts`), with the
// variable kept symbolic. Each result equals the result for the closed form
// written out (CE-2410).

const MATRIX = [
  'List',
  ['List', ['Subtract', 2, 'x'], 1],
  ['List', 1, ['Subtract', 2, 'x']],
];
const DET = ['Determinant', MATRIX];

function evaluate(ce: ComputeEngine, json: unknown): unknown {
  return ce.expr(json as any).evaluate().json;
}

function epsil(source: string): string {
  const ce = new ComputeEngine();
  const result = executeEpsil(
    ce,
    `let m = [[2 - x, 1], [1, 2 - x]]\n${source}`,
    { parseLatex: (latex: string) => ce.parse(latex).json }
  );
  expect(result.diagnostics).toEqual([]);
  return result.value.toString();
}

describe('A determinant in a held operand (MathJSON)', () => {
  const ce = new ComputeEngine();

  test('D differentiates the closed form', () => {
    expect(evaluate(ce, ['D', DET, 'x'])).toEqual([
      'Add',
      ['Multiply', 2, 'x'],
      -4,
    ]);
  });

  test('Expand expands the closed form', () => {
    expect(evaluate(ce, ['Expand', DET])).toEqual([
      'Add',
      ['Power', 'x', 2],
      ['Multiply', -4, 'x'],
      3,
    ]);
  });

  test('Solve solves the closed form', () => {
    expect(evaluate(ce, ['Solve', ['Equal', DET, 0], 'x'])).toEqual([
      'List',
      3,
      1,
    ]);
  });

  test('Integrate integrates the closed form', () => {
    expect(evaluate(ce, ['Integrate', DET, ['Limits', 'x', 1, 3]])).toEqual([
      'Rational',
      -4,
      3,
    ]);
    expect(evaluate(ce, ['Integrate', DET, 'x'])).toEqual([
      'Add',
      ['Multiply', ['Rational', 1, 3], ['Power', 'x', 3]],
      ['Multiply', -2, ['Power', 'x', 2]],
      ['Multiply', 3, 'x'],
    ]);
  });

  test('an assigned value of the variable is not substituted', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(evaluate(ce, ['D', DET, 'x'])).toEqual([
      'Add',
      ['Multiply', 2, 'x'],
      -4,
    ]);
    expect(evaluate(ce, ['Solve', ['Equal', DET, 0], 'x'])).toEqual([
      'List',
      3,
      1,
    ]);
  });
});

describe('A call with no closed form stays as it is', () => {
  const ce = new ComputeEngine();

  test('Max is not reduced: PiecewiseExpand rewrites it', () => {
    expect(evaluate(ce, ['PiecewiseExpand', ['Max', ['List', 1, 2]]])).toEqual([
      'Max',
      ['List', 1, 2],
    ]);
  });

  test('Max of a symbol', () => {
    expect(
      evaluate(ce, ['Expand', ['Multiply', ['Max', 'y', 1], ['Add', 'y', 1]]])
    ).toEqual(['Add', ['Multiply', 'y', ['Max', 'y', 1]], ['Max', 'y', 1]]);
  });

  test('D does not differentiate the closed form of Norm', () => {
    // The closed form holds `Abs` of each element, and the rule of `Abs`
    // takes its argument as real: for `sin(x) + i` it would give `i` at 0,
    // where the derivative is 0.
    const norm = [
      'Norm',
      ['List', ['Add', ['Sin', 'x'], 'ImaginaryUnit'], 2],
      1,
    ];
    expect(ce.expr(['D', norm, 'x'] as never).evaluate().operator).toBe('D');
    // A Norm inside a Sum is evaluated with the Sum: the guard reads the
    // closed form, not the operator of the call.
    expect(
      ce.expr(['D', ['Sum', ['List', norm, 'x']], 'x'] as never).evaluate()
        .operator
    ).toBe('D');
    // An Abs of the call does not let the Abs of the closed form through.
    const mixed = [
      'Norm',
      [
        'List',
        ['Abs', ['Add', 'x', 1]],
        ['Add', ['Sin', 'x'], 'ImaginaryUnit'],
      ],
      1,
    ];
    expect(ce.expr(['D', mixed, 'x'] as never).evaluate().operator).toBe('D');
  });

  test('Mean of symbols', () => {
    expect(
      evaluate(ce, ['Expand', ['Mean', ['List', 'y', ['Multiply', 3, 'y']]]])
    ).toEqual(['Mean', ['List', 'y', ['Multiply', 3, 'y']]]);
  });
});

describe('The Epsil programs of the notebook', () => {
  test.each([
    ['expand(det(m))', 'x^2 - 4x + 3'],
    ['D(det(m), x)', '2x - 4'],
    ['solve(det(m) == 0, x)', '[3,1]'],
    ['integrate(det(m), x)', '1/3 * x^3 - 2x^2 + 3x'],
    ['D(trace(m), x)', '-2'],
    ['D(sum([x^2, x]), x)', '2x + 1'],
    ['solve(trace([[x, 1], [1, x]]) == 4, x)', '[2]'],
  ])('%s', (source, expected) => {
    expect(epsil(source)).toBe(expected);
  });

  test('the control: the determinant bound to a name', () => {
    expect(epsil('let p = det(m)\nD(p, x)')).toBe(epsil('D(det(m), x)'));
  });
});

describe('A user function whose body is a determinant (LaTeX)', () => {
  const ce = new ComputeEngine();
  ce.parse(
    String.raw`f(x) := \det\begin{pmatrix}2-x&1\\1&2-x\end{pmatrix}`
  ).evaluate();

  test('the definite integral', () => {
    expect(ce.parse(String.raw`\int_1^3 f(x)\,dx`).evaluate().json).toEqual([
      'Rational',
      -4,
      3,
    ]);
  });

  test('Solve', () => {
    expect(
      ce.parse(String.raw`\operatorname{Solve}(f(x)=0,x)`).evaluate().json
    ).toEqual(['List', 3, 1]);
  });
});
