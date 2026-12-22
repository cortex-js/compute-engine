import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../src/math-json/types';

/** The value of an Epsil program, as a string. */
function run(source: string): string {
  return String(executeEpsil(new ComputeEngine(), source).value);
}

/** The lines that an Epsil program prints. */
function printed(source: string): string[] {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    executeEpsil(new ComputeEngine(), source);
    return log.mock.calls.map((args) => args.join(' '));
  } finally {
    log.mockRestore();
  }
}

// A call of a function that is not declared (`a(t)`) has the type `unknown`,
// so the type of a list that holds it has no dimensions. A call that stays
// unevaluated is one cell, so the list is a matrix of symbolic numbers
// (`docs/BROADCAST-MODEL.md`, "`Multiply` of matrices").
describe('a matrix with a call of an undeclared function as a cell', () => {
  it('the witness of CE-3934', () => {
    expect(
      printed(`print(type(a(t)), " ", type(a(t)^2))
print(inverse([[a(t)^2, 0], [0, 1]]))
print(determinant([[a(t)^2, 0], [0, 1]]))
print(diagonal([[a(t), 0], [0, 1]]))
print(inverse([[s^2, 0], [0, 1]]))`).slice(1)
    ).toEqual([
      '[[a(t)^(-2),0],[0,1]]',
      'a(t)^2',
      '[a(t),1]',
      '[[s^(-2),0],[0,1]]',
    ]);
  });

  it.each([
    ['trace([[a(t)^2, 0], [0, 1]])', 'a(t)^2 + 1'],
    ['trace([[sin(a(t)), 0], [0, 1]])', 'sin(a(t)) + 1'],
    ['diagonal([a(t), 1])', '[[a(t),0],[0,1]]'],
    ['dot([a(t), 1], [1, 2])', 'a(t) + 2'],
    ['MatrixRank([[a(t), 2], [3, 1]])', '2'],
    ['Cross([a(t), 1, 2], [1, 2, 3])', '[-1,-3a(t) + 2,2a(t) - 1]'],
    ['LinearSolve([[2, 0], [0, 1]], [a(t), b(t)])', '[1/2 * a(t),b(t)]'],
    // Equal calls are equal cells.
    ['determinant([[a(t), a(t)], [a(t)^2, a(t)^2]])', '0'],
    ['determinant([[a(t), 2], [a(s), 1]])', 'a(t) - 2a(s)'],
  ])('%s', (source, expected) => {
    const ce = new ComputeEngine();
    const difference = ce.function('Equal', [
      executeEpsil(ce, source).value!,
      executeEpsil(ce, expected).value!,
    ]);
    expect(String(difference.evaluate())).toBe('True');
  });

  it('gives the result of a symbol in place of the call', () => {
    const ce = new ComputeEngine();
    const cell = (c: MathJsonExpression): MathJsonExpression => [
      'List',
      ['List', ['Power', c, 2], 2],
      ['List', 3, c],
    ];
    const M = cell(['a', 't']);
    const S = cell('s');
    const calls: ((m: MathJsonExpression) => MathJsonExpression)[] = [
      (m) => ['Determinant', m],
      (m) => ['Inverse', m],
      (m) => ['AdjugateMatrix', m],
      (m) => ['CharacteristicPolynomial', m, 'z'],
      (m) => ['Eigenvalues', m],
      (m) => ['MatrixMultiply', m, m],
      (m) => ['Multiply', m, m],
      (m) => ['Multiply', m, ['List', 1, 2]],
      (m) => ['Multiply', m, ['Range', 1, 2]],
      (m) => ['Power', m, 2],
      (m) => ['Power', m, -1],
      (m) => ['MatrixPower', m, -2],
    ];
    const at = ce.box(['a', 't']);
    for (const call of calls)
      for (const route of ['evaluate', 'N'] as const) {
        const value = ce.box(call(M))[route]();
        const expected = ce.box(call(S))[route]();
        expect(value.isSame(expected.subs({ s: at }))).toBe(true);
        expect(value.has('a')).toBe(true);
      }
  });

  // `Abs`, `Floor`, a sum and a difference of the call have a type with a
  // list arm, a point arm, or both, beside the number arm.
  it.each([
    ['Abs', (c) => ['Abs', c]],
    ['Floor', (c) => ['Floor', c]],
    ['Mod', (c) => ['Mod', c, 2]],
    ['Subtract', (c) => ['Subtract', 'y', c]],
    ['Sum', (c) => ['Sum', ['Multiply', c, 'k'], ['Limits', 'k', 1, 'n']]],
  ] as [string, (c: MathJsonExpression) => MathJsonExpression][])(
    'a cell that applies %s to the call',
    (_, cell) => {
      const ce = new ComputeEngine();
      const at = ce.box(['a', 't']);
      const matrix = (
        c: MathJsonExpression,
        lower: MathJsonExpression
      ): MathJsonExpression => [
        'List',
        ['List', cell(c), 2],
        ['List', lower, 4],
      ];
      const same = (
        call: (m: MathJsonExpression) => MathJsonExpression,
        lower: MathJsonExpression
      ) => {
        const value = ce.box(call(matrix(['a', 't'], lower))).evaluate();
        const expected = ce.box(call(matrix('s', lower))).evaluate();
        expect(value.isValid).toBe(true);
        expect(value.isSame(expected.subs({ s: at }))).toBe(true);
      };
      for (const lower of [3, 'Missing']) {
        same((m) => ['Determinant', m], lower);
        same((m) => ['Inverse', m], lower);
        same((m) => ['Trace', m], lower);
        same((m) => ['Multiply', m, ['List', 1, 2]], lower);
        same((m) => ['Power', m, 2], lower);
      }
      same((m) => ['Power', m, -1], 3);
    }
  );

  it('`Missing` in the argument of a call is not an absent cell', () => {
    const ce = new ComputeEngine();
    const M: MathJsonExpression = [
      'List',
      ['List', ['a', 'Missing'], 2],
      ['List', 3, 1],
    ];
    const power = ce.box(['Power', M, 2]).evaluate();
    expect(power.isSame(ce.box(['MatrixMultiply', M, M]).evaluate())).toBe(
      true
    );
  });

  it('a call typed as a number or a string is not a cell', () => {
    const ce = new ComputeEngine();
    ce.declare('h', '(number) -> number | string');
    const M: MathJsonExpression = [
      'List',
      ['List', ['h', 1], 2],
      ['List', 3, 4],
    ];
    expect(String(ce.box(['Trace', M]).evaluate())).toBe(
      'Trace([[h(1),2],[3,4]])'
    );
  });

  it('a cell keeps its binding under a declaration that hides it', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Determinant',
      ['List', ['List', ['Power', ['a', 't'], 2], 0], ['List', 0, 1]],
    ]);
    ce.pushScope();
    try {
      ce.declare('Power', {
        signature: '(any, any) -> number',
        evaluate: () => ce.number(99),
      });
      expect(String(e.evaluate())).toBe('a(t)^2');
    } finally {
      ce.popScope();
    }
  });

  it('the power of a list of calls does not declare a symbol per call', () => {
    const ce = new ComputeEngine();
    const list = ce.box([
      'Power',
      ['List', ...Array.from({ length: 50 }, (_, i) => ['a', i])],
      2,
    ] as MathJsonExpression);
    const declare = jest.spyOn(ce, 'declare');
    list.evaluate();
    expect(declare).not.toHaveBeenCalled();
  });

  it('a product and a power are not the product of each entry', async () => {
    expect(
      run(`let M = [[a(t), 2], [3, 1]]
(M * M, M^2, M * [1, 2])`)
    ).toBe(
      '([[a(t)^2 + 6,2a(t) + 2],[3a(t) + 3,7]], ' +
        '[[a(t)^2 + 6,2a(t) + 2],[3a(t) + 3,7]], [a(t) + 4,5])'
    );
    const ce = new ComputeEngine();
    const M: MathJsonExpression = [
      'List',
      ['List', ['a', 't'], 2],
      ['List', 3, 1],
    ];
    expect(String(await ce.box(['Power', M, 2]).evaluateAsync())).toBe(
      '[[a(t)^2 + 6,2a(t) + 2],[3a(t) + 3,7]]'
    );
  });

  it('two such vectors are multiplied entry by entry', () => {
    expect(run('[a(t), 1]^2')).toBe('[a(t)^2,1]');
    expect(run('[a(t), 1] * [3, 2]')).toBe('[3a(t),2]');
  });

  it('an error quotes the operand as written', () => {
    const ce = new ComputeEngine();
    const M: MathJsonExpression = [
      'List',
      ['List', ['a', 't'], 2, 1],
      ['List', 3, 1, 1],
    ];
    expect(ce.box(['Inverse', M]).evaluate().json).toEqual([
      'Error',
      "'expected-square-matrix'",
      "'[[a(t),2,1],[3,1,1]]'",
    ]);
  });

  it('a cell that is not a number leaves the call unevaluated', () => {
    expect(run('trace([[a(t), "x"], [0, 1]])')).toBe(
      'Trace([[a(t),"x"],[0,1]])'
    );
    expect(run('diagonal([(1, 2), a(t)])')).toBe('Diagonal([(1, 2),a(t)])');
  });

  it('the calls are evaluated once the function is defined', () => {
    const ce = new ComputeEngine();
    const M: MathJsonExpression = [
      'List',
      ['List', ['a', 't'], 2],
      ['List', 3, 1],
    ];
    const inverse = ce.box(['Inverse', M]);
    const stored = inverse.evaluate();
    ce.assign('a', ce.box(['Function', ['Multiply', 5, 'x'], 'x']));
    ce.assign('t', 2);
    expect(String(stored.evaluate())).toBe('[[1/4,-1/2],[-3/4,5/2]]');
    expect(String(inverse.evaluate())).toBe('[[1/4,-1/2],[-3/4,5/2]]');
  });
});
