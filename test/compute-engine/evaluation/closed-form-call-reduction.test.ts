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
    expect(
      evaluate(ce, ['PiecewiseExpand', ['Max', ['List', 'y', 2]]])
    ).toEqual(['Max', ['List', 'y', 2]]);
    expect(
      (evaluate(ce, ['PiecewiseExpand', ['Max', 'y', 2]]) as unknown[])[0]
    ).toBe('Which');
    // With no variable in it, the call is read (CE-3505).
    expect(evaluate(ce, ['PiecewiseExpand', ['Max', ['List', 1, 2]]])).toBe(2);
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
    ['D(det(evaluate(m)), x)', '2x - 4'],
    ['solve(det(evaluate(m)) == 0, x)', '[3,1]'],
    ['integrate(det(evaluate(m)), x)', '1/3 * x^3 - 2x^2 + 3x'],
    ['D(trace(evaluate(m)), x)', '-2'],
    ['D(sum([x^2, x]), x)', '2x + 1'],
    ['solve(trace([[x, 1], [1, x]]) == 4, x)', '[2]'],
  ])('%s', (source, expected) => {
    expect(epsil(source)).toBe(expected);
  });

  test('the control: the determinant bound to a name', () => {
    expect(epsil('let p = det(m)\nD(p, x)')).toBe('2x - 4');
    expect(epsil('let p = det(m)\nD(evaluate(p), x)')).toBe(
      epsil('D(det(evaluate(m)), x)')
    );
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

  // `Derivative` applies `f` to the hole `_`, of type `unknown`: the cells
  // `2 - _` of the body can be lists, so the closed form is found with the
  // hole read as a number (CE-2447).
  test('the derivative at a point', () => {
    expect(ce.parse("f'(2)").evaluate().json).toEqual(0);
    expect(ce.parse("f'(5)").evaluate().json).toEqual(6);
  });

  test('the derivative at a symbol', () => {
    expect(ce.parse("f'(y)").evaluate().json).toEqual([
      'Add',
      ['Multiply', 2, 'y'],
      -4,
    ]);
  });

  // The evaluation of the body rebuilds the cell `2 - y` with `.add()`, which
  // gives it the type of a sum that can broadcast: the literal reads the cell
  // as a number, so the determinant is the polynomial (CE-2501).
  test('the application to a symbol with no value', () => {
    expect(ce.parse('f(y)').evaluate().json).toEqual([
      'Add',
      ['Power', 'y', 2],
      ['Multiply', -4, 'y'],
      3,
    ]);
    expect(ce.parse('f(y)+1').evaluate().json).toEqual([
      'Add',
      ['Power', 'y', 2],
      ['Multiply', -4, 'y'],
      4,
    ]);
  });

  test('the variable also off the diagonal', () => {
    ce.parse(
      String.raw`h(x) := \det\begin{pmatrix}2-x&x\\x&2-x\end{pmatrix}`
    ).evaluate();
    ce.parse(
      String.raw`g(x) := \det\begin{pmatrix}1-x&-x\\-x&1-x\end{pmatrix}`
    ).evaluate();
    expect(ce.parse('h(y)').evaluate().json).toEqual([
      'Add',
      ['Multiply', -4, 'y'],
      4,
    ]);
    expect(ce.parse('g(y)').evaluate().json).toEqual([
      'Add',
      ['Multiply', -2, 'y'],
      1,
    ]);
  });
});

// The variable of `D` has the type `unknown`, so a matrix or a list with a
// cell that is the bare variable has no shape. A derivative is taken with
// respect to a scalar: the closed form is found with the variable read as a
// number (CE-2447).
describe('A cell that is the bare variable of D', () => {
  const X_MATRIX = ['List', ['List', 'x', 1], ['List', 1, 'x']];

  test.each([
    ['Determinant', ['Determinant', X_MATRIX], ['Multiply', 2, 'x']],
    ['Trace', ['Trace', X_MATRIX], 2],
    ['Dot', ['Dot', ['List', 'x', 1], ['List', 'x', 1]], ['Multiply', 2, 'x']],
  ])('%s', (_, call, expected) => {
    const ce = new ComputeEngine();
    expect(evaluate(ce, ['D', call, 'x'])).toEqual(expected);
  });

  test('also with the variable declared real', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    expect(evaluate(ce, ['D', ['Determinant', X_MATRIX], 'x'])).toEqual([
      'Multiply',
      2,
      'x',
    ]);
  });

  test('an assigned value of the variable is not substituted', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(evaluate(ce, ['D', ['Determinant', X_MATRIX], 'x'])).toEqual([
      'Multiply',
      2,
      'x',
    ]);
  });

  test('a name of the scalar variable that the call uses is not taken', () => {
    const ce = new ComputeEngine();
    const m = ['List', ['List', 'x', 'x_1'], ['List', 1, 'x']];
    expect(evaluate(ce, ['D', ['Determinant', m], 'x'])).toEqual([
      'Multiply',
      2,
      'x',
    ]);
  });

  test('a symbol with the name of the scalar variable that the evaluation brings in keeps its binding', () => {
    // The scalar variable is named `x_1`; the value of `a` is the other
    // symbol `x_1`, which is not the variable. The determinant is
    // `x² - x_1`, and its derivative is `2x`.
    const ce = new ComputeEngine();
    ce.declare('x_1', 'real');
    ce.assign('a', ce.expr('x_1'));
    const m = ['List', ['List', 'x', 'a'], ['List', 1, 'x']];
    expect(evaluate(ce, ['D', ['Determinant', m], 'x'])).toEqual([
      'Multiply',
      2,
      'x',
    ]);
  });

  test('a cell that is a list stays unevaluated', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<number>');
    const m = ['List', ['List', 'x', 'v'], ['List', 1, 'x']];
    expect(
      ce.expr(['D', ['Determinant', m], 'x'] as never).evaluate().operator
    ).toBe('D');
  });

  test('the Epsil program', () => {
    expect(epsil('D(dot([x, 1], [x, 1]), x)')).toBe('2x');
  });
});
