import { ComputeEngine } from '../../../src/compute-engine';
import { isImplicitVariableCandidate } from '../../../src/compute-engine/boxed-expression/implicit-variable-rule';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

// An operator that names its variable reads that name in the formula and in the
// stored formulas that it reads (`docs/SCOPING-MODEL.md`, "Operators that expect a
// function").

function engineWithG(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('G', ce.box(['Sin', 'x']));
  return ce;
}

describe('A symbol that holds a formula in the variable', () => {
  test('D reads a stored formula at the formula root', () => {
    const ce = engineWithG();
    expect(ce.box(['D', 'G', 'x']).evaluate().json).toEqual(['Cos', 'x']);
    expect(
      ce
        .box(['D', ['Evaluate', 'G'], 'x'])
        .evaluate()
        .toString()
    ).toBe('cos(x)');
    expect(
      ce
        .box(['D', ['Multiply', 2, ['Evaluate', 'G']], 'x'])
        .evaluate()
        .toString()
    ).toBe('2cos(x)');
    expect(
      ce
        .box(['D', ['Power', ['Evaluate', 'G'], 2], 'x'])
        .evaluate()
        .isSame(ce.parse('2\\sin(x)\\cos(x)'))
    ).toBe(true);
  });

  test('D with respect to another variable of the value', () => {
    const ce = new ComputeEngine();
    ce.assign('H', ce.box(['Multiply', 'y', ['Sin', 'x']]));
    expect(
      ce
        .box(['D', ['Evaluate', 'H'], 'y'])
        .evaluate()
        .toString()
    ).toBe('sin(x)');
  });

  test('Integrate reads the value at the formula root', () => {
    const ce = engineWithG();
    expect(ce.box(['Integrate', 'G', 'x']).evaluate().toString()).toBe(
      '-cos(x)'
    );
    expect(
      ce
        .box(['Integrate', ['Evaluate', 'G'], 'x'])
        .evaluate()
        .toString()
    ).toBe('-cos(x)');
    expect(
      ce
        .box(['Integrate', ['Evaluate', 'G'], ['Limits', 'x', 0, 1]])
        .evaluate()
        .isSame(ce.parse('1-\\cos(1)'))
    ).toBe(true);
    expect(
      ce.box(['Integrate', ['Evaluate', 'G'], ['Limits', 'x', 0, 1]]).N().re
    ).toBeCloseTo(1 - Math.cos(1), 12);
  });

  test('LaTeX Limit distinguishes a stored formula from a literal body', () => {
    const ce = engineWithG();
    for (const input of ['\\lim_{x\\to 0} G', '\\lim_{x\\to 0^+} G']) {
      const limit = ce.parse(input);
      expect(limit.evaluate().json).toBe(0);
      expect(ce.parse(limit.latex).isSame(limit)).toBe(true);
    }
    const literal = ce.box(['Limit', ['Function', 'G', 'x'], 0]);
    expect(ce.parse(literal.latex).isSame(literal)).toBe(true);
    // The parameter is not the `x` of `G`.
    expect(literal.evaluate().json).toEqual(['Sin', 'x']);
  });

  // CE-1433: `Limit(f, x, a)` names its variable also when `f` does not
  // contain `x` by syntax. Before, `x` was read as the point and `0` as the
  // direction.
  test('Limit with an explicit variable reads the formula on request', () => {
    const ce = engineWithG();
    expect(
      ce
        .box(['Limit', ['Evaluate', 'G'], 'x', 0])
        .evaluate()
        .toString()
    ).toBe('0');
    expect(
      ce
        .box(['Limit', ['Add', ['Evaluate', 'G'], 0], 'x', 0])
        .evaluate()
        .toString()
    ).toBe('0');
    expect(
      ce
        .box(['Limit', ['Divide', ['Evaluate', 'G'], 'x'], 'x', 0])
        .evaluate()
        .toString()
    ).toBe('1');
    expect(
      executeEpsil(
        new ComputeEngine(),
        'let G = sin(x); limit(evaluate(G) + 0, x, 0)'
      ).value.toString()
    ).toBe('0');
    expect(
      executeEpsil(
        new ComputeEngine(),
        'let G = sin(x); limit(evaluate(G), x, 0)'
      ).value.toString()
    ).toBe('0');
  });

  test('Limit with a variable that the expression does not read', () => {
    const ce = new ComputeEngine();
    // The limit of a constant in `x` is that constant.
    expect(ce.box(['Limit', 'u', 'x', 0]).evaluate().toString()).toBe('u');
    // A symbol of type `any` can be a number: `x` is its variable.
    ce.declare('h', 'any');
    const limit = ce.box(['Limit', 'h', 'x', 0]);
    expect(limit.evaluate().json).toBe('h');
    ce.assign('h', ce.box(['Square', 'x']));
    expect(limit.evaluate().json).toBe(0);
    // A constant is never the variable: `Pi` is the point.
    expect(
      ce
        .box(['Limit', ['Function', ['Divide', 1, 'x'], 'x'], 'Pi', 1])
        .evaluate()
        .toString()
    ).toBe('1 / pi');
    expect(
      ce
        .box(['Limit', ['Function', ['Divide', 'Pi', 'x'], 'x'], 'Pi', 1])
        .evaluate()
        .toString()
    ).toBe('1');
    // A symbol that names a function keeps the implicit form: the second
    // operand is the point.
    expect(ce.box(['Limit', 'Sin', 'a', 1]).json).toEqual([
      'Limit',
      'Sin',
      'a',
      1,
    ]);
  });

  test('Series reads a stored formula on request', () => {
    const ce = engineWithG();
    expect(ce.box(['Series', 'G', 'x', 0, 3]).evaluate().toString()).toBe(
      'x - 1/6 * x^3 + BigO(x^5)'
    );
    expect(
      ce
        .box(['Series', ['Evaluate', 'G'], 'x', 0, 3])
        .evaluate()
        .toString()
    ).toBe('x - 1/6 * x^3 + BigO(x^5)');
  });

  // CE-1434: the numerical operators read the value as the symbolic ones do.
  test('ND, NIntegrate and NLimit read the value', () => {
    const ce = engineWithG();
    const x01: MathJsonExpression = ['Limits', 'x', 0, 1];
    const n = (json: MathJsonExpression) => ce.box(json).N().re;
    // The value that the program gives to `x` is not read.
    for (const x of [undefined, 5]) {
      if (x !== undefined) ce.assign('x', x);
      expect(n(['ND', 'G', 'x', 1])).toBeCloseTo(Math.cos(1), 8);
      expect(n(['ND', ['Multiply', 2, 'G'], 'x', 1])).toBeCloseTo(
        2 * Math.cos(1),
        8
      );
      expect(n(['NIntegrate', 'G', x01])).toBeCloseTo(1 - Math.cos(1), 12);
      expect(n(['NLimit', ['Divide', 'G', 'x'], 'x', 0])).toBeCloseTo(1, 8);
    }
    // The parameter of a function is another name than the `x` of `G`.
    const f: MathJsonExpression = ['Function', 'G', 'x'];
    expect(n(['ND', f, 1])).toBeCloseTo(0, 8);
    expect(n(['NIntegrate', f, 0, 1])).toBeCloseTo(Math.sin(5), 12);
    // A stored formula is not a function.
    for (const json of [
      ['NIntegrate', 'G', 0, 1],
      ['ND', 'G', 1],
      ['NLimit', 'G', 1],
    ] as MathJsonExpression[])
      expect(ce.box(json).evaluate().toString()).toContain('incompatible-type');
  });

  test('symbolic and numerical derivatives follow reassignment', () => {
    const ce = engineWithG();
    const symbolic = ce.box(['D', 'G', 'x']);
    const numerical = ce.box(['ND', 'G', 'x', 1]);
    const check = (expected: number, formula: string) => {
      expect(symbolic.evaluate().toString()).toBe(formula);
      expect(numerical.N().re).toBeCloseTo(expected, 8);
    };
    check(Math.cos(1), 'cos(x)');
    ce.assign('G', ce.box(['Power', 'x', 2]));
    check(2, '2x');
  });

  test('ND reads no value that does not mention its variable', () => {
    const ce = new ComputeEngine();
    ce.assign('H', ce.box(['Sin', 'y']));
    ce.assign('y', 2);
    // `H` is a constant of `t`: its value `sin(2)` is the slope.
    expect(
      ce.box(['ND', ['Function', ['Multiply', 'H', 't'], 't'], 1]).N().re
    ).toBeCloseTo(Math.sin(2), 8);
  });

  test('a symbol in the value is read too', () => {
    const ce = engineWithG();
    ce.assign('K', ce.box(['Add', 'G', 1]));
    expect(
      ce
        .box(['D', ['Evaluate', 'K'], 'x'])
        .evaluate()
        .toString()
    ).toBe('cos(x)');
  });

  test('the result is a formula in the variable, taken at its value', () => {
    const ce = engineWithG();
    ce.assign('x', 5);
    const formula: MathJsonExpression = ['ReleaseHold', ['Hold', ['Sin', 'x']]];
    expect(ce.box(['D', formula, 'x']).evaluate().json).toEqual(['Cos', 5]);
    expect(ce.box(['Integrate', formula, 'x']).evaluate().toString()).toBe(
      '-cos(5)'
    );
  });

  test('a new value of the symbol gives a new derivative', () => {
    const ce = engineWithG();
    const d = ce.box(['D', ['Evaluate', 'G'], 'x']);
    expect(d.evaluate().toString()).toBe('cos(x)');
    ce.assign('G', ce.box(['Power', 'x', 2]));
    expect(d.evaluate().toString()).toBe('2x');
  });

  test('a cyclic assignment supplies the stored formula once', () => {
    const ce = new ComputeEngine();
    ce.assign('P', ce.box(['Add', 'Q', 'x']));
    ce.assign('Q', ce.box('P'));
    expect(ce.box(['Integrate', 'P', 'x']).evaluate().toString()).toBe(
      '1/2 * x^2 + Q * x'
    );
    expect(ce.box(['D', 'P', 'x']).evaluate().toString()).toBe('1');
    ce.assign('K', ce.box(['Add', ['Sin', 'x'], 'P']));
    expect(ce.box(['D', 'K', 'x']).evaluate().json).toEqual([
      'Add',
      ['Cos', 'x'],
      1,
    ]);
  });

  test('Limit and Series read a parameter of the running call', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'Apply',
          ['Function', ['Limit', ['Evaluate', 'f'], 'x', 0], 'f'],
          ['Add', ['Cos', 'x'], 1],
        ])
        .evaluate()
        .toString()
    ).toBe('2');
    expect(
      ce
        .box([
          'Apply',
          ['Function', ['Series', ['Evaluate', 'f'], 'x', 0, 3], 'f'],
          ['Sin', 'x'],
        ])
        .evaluate()
        .toString()
    ).toBe('x - 1/6 * x^3 + BigO(x^5)');
  });

  test('Sum keeps the lexical reading of its index', () => {
    const ce = engineWithG();
    expect(ce.parse('\\sum_{x=1}^{3} G').evaluate().toString()).toBe('3sin(x)');
    ce.assign('a', ce.parse('n+1'));
    expect(ce.parse('\\sum_{n=1}^{3} a').evaluate().toString()).toBe('3n + 3');
  });

  test('Epsil: the derivative of a variable that holds a formula', () => {
    const run = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value?.toString();
    expect(run('let G = sin(x); D(evaluate(G), x)')).toBe('cos(x)');
    expect(run('let G = sin(x); D(2*evaluate(G), x)')).toBe('2cos(x)');
    expect(run('let G = sin(x); integrate(evaluate(G), x)')).toBe('-cos(x)');
    const value = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value?.re ?? NaN;
    expect(value('let G = sin(x); ND(G, x, 1)')).toBeCloseTo(Math.cos(1), 8);
    expect(value('let G = sin(x); NIntegrate(G, (x, 0, 1))')).toBeCloseTo(
      1 - Math.cos(1),
      12
    );
    expect(value('let G = sin(x); NIntegrate(x => G, 0, 1)')).toBeNaN();
    expect(
      executeEpsil(
        new ComputeEngine(),
        'let F = cdf(normalDistribution(0, 1), x); D(evaluate(F), x)'
      )
        .value?.N()
        .subs({ x: 0 })
        .N().re
    ).toBeCloseTo(1 / Math.sqrt(2 * Math.PI), 12);
  });
});

// CE-2138: a binder of the operand that is not a calculus operator (the index
// of a `Sum`, the parameter of a function literal of a call) does not capture
// a name of the formula. Before, with `G := sin(x)`, the integral over `x` of
// `Sum(G, Limits(x, 1, 3))` was `sin(1) + sin(2) + sin(3)`.

const SUM: MathJsonExpression = ['Sum', 'G', ['Limits', 'x', 1, 3]];

describe('CE-2138: a formula value below a binder of the operand', () => {
  test('Integrate over the name of the index of a Sum', () => {
    const ce = engineWithG();
    expect(ce.box(['Integrate', SUM, 'x']).evaluate().json).toEqual([
      'Multiply',
      -3,
      ['Cos', 'x'],
    ]);
    const sum: MathJsonExpression = [
      'Sum',
      ['Evaluate', 'G'],
      ['Limits', 'k', 1, 3],
    ];
    const definite = ce
      .box(['Integrate', sum, ['Limits', 'x', 0, 1]])
      .evaluate();
    expect(definite.isSame(ce.parse('3-3\\cos(1)'))).toBe(true);
    expect(definite.N().re).toBeCloseTo(3 * (1 - Math.cos(1)), 12);
    expect(ce.box(['Integrate', sum, 'x']).evaluate().json).toEqual([
      'Multiply',
      -3,
      ['Cos', 'x'],
    ]);
  });

  test('the same integral from LaTeX', () => {
    const ce = engineWithG();
    expect(
      ce
        .parse(
          '\\int_0^1 \\left(\\sum_{k=1}^{3} \\operatorname{Evaluate}(G)\\right) dx'
        )
        .evaluate()
        .N().re
    ).toBeCloseTo(3 * (1 - Math.cos(1)), 12);
  });

  test('D, Series and Limit', () => {
    const ce = engineWithG();
    expect(ce.box(['D', ['Evaluate', SUM], 'x']).evaluate().json).toEqual([
      'Multiply',
      3,
      ['Cos', 'x'],
    ]);
    expect(
      ce
        .box(['Series', ['Evaluate', SUM], 'x', 0, 3])
        .evaluate()
        .isSame(
          ce
            .box(['Series', ['Multiply', 3, ['Sin', 'x']], 'x', 0, 3])
            .evaluate()
        )
    ).toBe(true);
    expect(ce.box(['Limit', ['Evaluate', SUM], 'x', 0]).evaluate().json).toBe(
      0
    );
  });

  test('ND, NIntegrate and NLimit', () => {
    const ce = engineWithG();
    expect(ce.box(['ND', SUM, 'x', 1]).evaluate().re).toBeCloseTo(
      3 * Math.cos(1),
      8
    );
    expect(
      ce.box(['NIntegrate', SUM, ['Limits', 'x', 0, 1]]).evaluate().re
    ).toBeCloseTo(3 * (1 - Math.cos(1)), 8);
    expect(ce.box(['NLimit', SUM, 'x', 0]).evaluate().re).toBeCloseTo(0, 8);
  });

  test('a Product, and a Sum in a Sum', () => {
    const ce = engineWithG();
    // ∫₀¹ sin(x)² dx
    expect(
      ce
        .box([
          'Integrate',
          ['Product', 'G', ['Limits', 'x', 1, 2]],
          ['Limits', 'x', 0, 1],
        ])
        .N().re
    ).toBeCloseTo(1 / 2 - Math.sin(2) / 4, 12);
    expect(
      ce
        .box([
          'Integrate',
          ['Sum', ['Sum', 'G', ['Limits', 'x', 1, 2]], ['Limits', 'x', 1, 3]],
          ['Limits', 'x', 0, 1],
        ])
        .N().re
    ).toBeCloseTo(6 * (1 - Math.cos(1)), 12);
  });

  test('the index of the Sum keeps its occurrences', () => {
    const ce = engineWithG();
    // Σ_{x=1}^{3} (G + x) is 3sin(x) + 6.
    expect(
      ce
        .box([
          'Integrate',
          ['Sum', ['Add', 'G', 'x'], ['Limits', 'x', 1, 3]],
          ['Limits', 'x', 0, 1],
        ])
        .N().re
    ).toBeCloseTo(6 + 3 * (1 - Math.cos(1)), 12);
    // The index is not the variable, also with a symbolic bound.
    expect(
      ce
        .box([
          'D',
          [
            'Sum',
            ['Multiply', ['Evaluate', 'G'], 'x'],
            ['Limits', 'x', 1, 'n'],
          ],
          'x',
        ])
        .evaluate()
        .subs({ n: 3 })
        .evaluate()
        .isSame(ce.box(['Multiply', 6, ['Cos', 'x']]))
    ).toBe(true);
  });

  test('a name of the formula that is not the variable', () => {
    const ce = new ComputeEngine();
    ce.assign('H', ce.box(['Multiply', 'y', ['Sin', 'x']]));
    // The `y` of `H` is not the index.
    expect(
      ce
        .box(['D', ['Sum', ['Evaluate', 'H'], ['Limits', 'y', 1, 3]], 'x'])
        .evaluate()
        .isSame(ce.box(['Multiply', 3, 'y', ['Cos', 'x']]))
    ).toBe(true);
    // Evaluating the whole call first preserves the free y of H.
    expect(
      ce
        .box(['D', ['Evaluate', ['Apply', ['Function', 'H', 'y'], 2]], 'x'])
        .evaluate()
        .isSame(ce.box(['Multiply', 'y', ['Cos', 'x']]))
    ).toBe(true);
  });

  test('the parameter of a function literal of a call', () => {
    const ce = engineWithG();
    // `(x ↦ G)(2)` is `sin(x)`.
    expect(
      ce
        .box([
          'Integrate',
          ['Evaluate', ['Apply', ['Function', 'G', 'x'], 2]],
          ['Limits', 'x', 0, 1],
        ])
        .evaluate()
        .isSame(ce.parse('1-\\cos(1)'))
    ).toBe(true);
  });

  test('a local of a Block', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 5);
    ce.assign('H', ce.box(['Multiply', 'y', ['Sin', 'x']]));
    // Evaluate(H) reads the global y before the block binds its own y.
    const integral = ce.box([
      'Integrate',
      [
        'Block',
        ['Declare', 'y', "'real'"],
        ['Assign', 'y', 2],
        ['Multiply', ['Evaluate', 'H'], 'y'],
      ],
      ['Limits', 'x', 0, 1],
    ]);
    expect(integral.evaluate().N().re).toBeCloseTo(10 * (1 - Math.cos(1)), 12);
  });

  test('a Sum around a calculus operator that keeps its variable', () => {
    const ce = engineWithG();
    // Σ_{x=1}^{3} G · (∫₀¹ sin(x) dx): the index is separate, the variable of
    // `NIntegrate` is not.
    expect(
      ce
        .box([
          'Integrate',
          [
            'Sum',
            ['Multiply', 'G', ['NIntegrate', 'G', ['Limits', 'x', 0, 1]]],
            ['Limits', 'x', 1, 3],
          ],
          ['Limits', 'x', 0, 1],
        ])
        .N().re
    ).toBeCloseTo(3 * (1 - Math.cos(1)) ** 2, 8);
  });

  test('a binder that captures no name keeps its index', () => {
    const ce = engineWithG();
    expect(
      ce
        .box([
          'D',
          [
            'Sum',
            ['Multiply', ['Evaluate', 'G'], 'k'],
            ['Limits', 'k', 1, 'n'],
          ],
          'x',
        ])
        .evaluate().json
    ).toEqual([
      'Sum',
      ['Multiply', 'k', ['Cos', 'x']],
      ['Limits', 'k', 1, 'n'],
    ]);
  });

  test('a symbol whose value holds the sum', () => {
    const ce = engineWithG();
    ce.assign('K', ce.box(SUM));
    expect(ce.box(['D', ['Evaluate', 'K'], 'x']).evaluate().json).toEqual([
      'Multiply',
      3,
      ['Cos', 'x'],
    ]);
    expect(
      ce.box(['Integrate', ['Evaluate', 'K'], ['Limits', 'x', 0, 1]]).N().re
    ).toBeCloseTo(3 * (1 - Math.cos(1)), 12);
  });

  test('a parameter of the running call whose value varies with the variable', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Assign',
      'g',
      [
        'Function',
        ['D', ['Sum', ['Evaluate', 'f'], ['Limits', 'k', 1, 3]], 'x'],
        'f',
      ],
    ]).evaluate();
    // Σ_{k=1}^{3} f with f = x² of the caller is 3x².
    expect(ce.box(['g', ['Power', 'x', 2]]).evaluate().json).toEqual([
      'Multiply',
      6,
      'x',
    ]);
  });

  // CE-2207: the function value of a call of a parameter has a name of the
  // index of the Sum. Before, `g(t ↦ t·y)` was 3: the `y` of the value was
  // read as the index.
  test('a call of a parameter whose function value has the name of the index', () => {
    const ce = new ComputeEngine();
    const define = (name: string, op: string, ...rest: MathJsonExpression[]) =>
      ce
        .box([
          'Assign',
          name,
          [
            'Function',
            [op, ['Sum', ['w', 'x'], ['Limits', 'y', 1, 2]], ...rest],
            'w',
          ],
        ])
        .evaluate();
    const value: MathJsonExpression = ['Function', ['Multiply', 't', 'y'], 't'];
    define('g', 'D', 'x');
    expect(ce.box(['g', value]).evaluate().json).toEqual(['Multiply', 2, 'y']);
    define('k', 'Integrate', 'x');
    expect(ce.box(['k', value]).evaluate().json).toEqual([
      'Multiply',
      'y',
      ['Power', 'x', 2],
    ]);
    define('s', 'Series', 'x', 0, 2);
    // The series of a polynomial has no remainder.
    expect(ce.box(['s', value]).evaluate().json).toEqual([
      'Multiply',
      2,
      'x',
      'y',
    ]);
  });

  test('a second evaluation gives the same value', () => {
    const ce = engineWithG();
    const expr = ce.box(['D', ['Evaluate', SUM], 'x']);
    expr.evaluate();
    expect(expr.evaluate().json).toEqual(['Multiply', 3, ['Cos', 'x']]);
  });
});

describe('CE-2138: a calculus operator in the operand keeps its variable', () => {
  // The variable of the inner operator is the variable of the formula.
  test('an inner Integrate, NIntegrate, ND and Limit', () => {
    const ce = engineWithG();
    const outer = (inner: MathJsonExpression) =>
      ce.box(['Integrate', ['Multiply', 'x', inner], ['Limits', 'x', 0, 1]]);
    // ∫₀¹ x · (∫₀¹ sin(x) dx) dx
    expect(
      outer(['Integrate', ['Evaluate', 'G'], ['Limits', 'x', 0, 1]]).N().re
    ).toBeCloseTo((1 - Math.cos(1)) / 2, 12);
    expect(
      outer(['NIntegrate', ['Function', ['Sin', 'x'], 'x'], 0, 1]).N().re
    ).toBeCloseTo((1 - Math.cos(1)) / 2, 8);
    expect(
      outer(['ND', ['Function', ['Sin', 'x'], 'x'], 1]).N().re
    ).toBeCloseTo(Math.cos(1) / 2, 8);
    expect(
      outer(['Limit', ['Function', ['Sin', 'x'], 'x'], 1]).N().re
    ).toBeCloseTo(Math.sin(1) / 2, 12);
  });

  test('a Sum in an inner Integrate', () => {
    const ce = engineWithG();
    // ∫₀¹ (x + ∫₀¹ Σ_{k=1}^{3} sin(x) dx) dx
    const sum: MathJsonExpression = [
      'Sum',
      ['Evaluate', 'G'],
      ['Limits', 'k', 1, 3],
    ];
    expect(
      ce
        .box([
          'Integrate',
          ['Add', 'x', ['Integrate', sum, ['Limits', 'x', 0, 1]]],
          ['Limits', 'x', 0, 1],
        ])
        .N().re
    ).toBeCloseTo(1 / 2 + 3 * (1 - Math.cos(1)), 12);
  });
});

describe('CE-2266: an inner binder of the operand does not capture a name of a value', () => {
  test('a held Sum keeps its literal index and summand', () => {
    const ce = engineWithG();
    const held: MathJsonExpression = [
      'Hold',
      ['Sum', ['Multiply', 'x', 'G'], ['Limits', 'x', 1, 3]],
    ];
    const result = ce
      .box(['Integrate', held, ['Limits', 'x', 0, 1]])
      .evaluate().json;
    expect(result).toEqual([
      'Integrate',
      [
        'Function',
        [
          'Block',
          ['Hold', ['Sum', ['Multiply', 'x', 'G'], ['Limits', 'x', 1, 3]]],
        ],
        'x',
      ],
      ['Limits', 'x', 0, 1],
    ]);
    // Released, the sum is Σ_{x=1}^{3} x·G = 6sin(x).
    const sum = (
      (result as MathJsonExpression[])[1] as MathJsonExpression[]
    )[1];
    expect(
      ce
        .box(['ReleaseHold', (sum as MathJsonExpression[])[1]])
        .evaluate()
        .toString()
    ).toBe('6sin(x)');
  });

  test('a held Sum keeps the outer name in the bounds of its own clause', () => {
    const ce = engineWithG();
    expect(
      ce
        .box([
          'Integrate',
          ['Hold', ['Sum', 'G', ['Limits', 'x', 1, 'x']]],
          ['Limits', 'x', 0, 1],
        ])
        .evaluate().json
    ).toEqual([
      'Integrate',
      [
        'Function',
        ['Block', ['Hold', ['Sum', 'G', ['Limits', 'x', 1, 'x']]]],
        'x',
      ],
      ['Limits', 'x', 0, 1],
    ]);
  });

  test('a literal that is called and is the literal of NIntegrate', () => {
    const ce = engineWithG();
    // The same node, not two copies.
    const f = ce.box(['Function', ['Sin', 'x'], 'x']);
    const integrand = ce.function('Add', [
      ce.function('Apply', [f, ce.number(2)]),
      ce.function('NIntegrate', [f, ce.number(0), ce.number(1)]),
    ]);
    // ∫₀¹ (sin(2) + ∫₀¹ sin(x) dx) dx = sin(2) + 1 − cos(1)
    expect(
      ce
        .function('Integrate', [
          integrand,
          ce.function('Limits', [ce.symbol('x'), ce.number(0), ce.number(1)]),
        ])
        .N().re
    ).toBeCloseTo(Math.sin(2) + 1 - Math.cos(1), 8);
  });

  test('a call of a parameter below a nested binder of the Sum', () => {
    const ce = new ComputeEngine();
    const value: MathJsonExpression = ['Function', ['Multiply', 't', 'y'], 't'];
    const define = (name: string, body: MathJsonExpression) =>
      ce.box(['Assign', name, ['Function', body, 'w']]).evaluate();
    const call: MathJsonExpression = [
      'Apply',
      ['Function', ['w', 'u'], 'u'],
      'x',
    ];
    define('g', ['D', ['Sum', call, ['Limits', 'y', 1, 2]], 'x']);
    expect(ce.box(['g', value]).evaluate().json).toEqual(['Multiply', 2, 'y']);
    define('h', [
      'D',
      ['Sum', ['Block', ['w', 'x']], ['Limits', 'y', 1, 2]],
      'x',
    ]);
    expect(ce.box(['h', value]).evaluate().json).toEqual(['Multiply', 2, 'y']);
    define('k', ['Integrate', ['Sum', call, ['Limits', 'y', 1, 2]], 'x']);
    expect(ce.box(['k', value]).evaluate().json).toEqual([
      'Multiply',
      'y',
      ['Power', 'x', 2],
    ]);
    define('s', [
      'Series',
      ['Sum', ['Block', ['w', 'x']], ['Limits', 'y', 1, 2]],
      'x',
      0,
      2,
    ]);
    // The series of a polynomial has no remainder.
    expect(ce.box(['s', value]).evaluate().json).toEqual([
      'Multiply',
      2,
      'x',
      'y',
    ]);
  });
});

describe('CE-4831: a numerical operator reads a formula that a constant holds', () => {
  const run = (...programs: string[]) => {
    const ce = new ComputeEngine();
    let result = '';
    for (const program of programs) {
      const { value, diagnostics } = executeEpsil(ce, program);
      expect(diagnostics).toEqual([]);
      result = value?.toString() ?? '';
    }
    return result;
  };
  const numbers = (text: string) => text.match(/-?\d[\d.e-]*/g)!.map(Number);
  const expectNumbers = (text: string, expected: number[]) => {
    expect(text).not.toMatch(/NaN|ND|NLimit|NIntegrate/);
    const values = numbers(text);
    expect(values).toHaveLength(expected.length);
    values.forEach((v, i) => expect(v).toBeCloseTo(expected[i], 8));
  };

  test.each([
    ['NIntegrate(c*x, (x, 1, 3))', 38 / 3],
    ['NIntegrate(c, (x, 1, 3))', 6],
    ['ND(c*x, x, 1)', 3],
    ['ND(2c, x, 1)', 2],
    ['NLimit(c*x, x, 2)', 6],
    ['NLimit(c, x, 2)', 3],
    ['NIntegrate(Evaluate(c)*x, (x, 1, 3))', 38 / 3],
    ['NIntegrate(D(c^2, x), (x, 1, 3))', 12],
    ['NIntegrate(sum(c*i, (i, 1, 3)), (x, 1, 3))', 36],
    // The index `c` of the sum is not the constant.
    ['NIntegrate(x => sum(c*x, (c, 1, 3)), 0, 1)', 3],
  ])('%s', (body, expected) => {
    expectNumbers(run(`const c = x + 1\n${body}`), [expected]);
    expectNumbers(run(`let c = x + 1\n${body}`), [expected]);
  });

  test('a constant of a function, and a constant that reads another one', () => {
    const g = 'function g(p) { const c = p; NIntegrate(c*x, (x, 0, 1)) }';
    expectNumbers(run(`${g}\ng(x^2)`), [1 / 4]);
    const program =
      'const k = x^2\nconst c = k + 1\nNIntegrate(c*x, (x, 1, 3))';
    expectNumbers(run(program), [24]);
  });

  test('a constant cannot turn a formula into a function', () => {
    const run = (operand: string) =>
      executeEpsil(
        new ComputeEngine(),
        `const c = x + 1\nNIntegrate(${operand}, 1, 3)`
      ).value;
    expect(run('c*x').operator).toBe('Error');
    // The function parameter leaves the x of c free.
    expect(run('x => c*x').operator).toBe('NIntegrate');
  });

  // The `x` of the formula is the variable of the inner operator.
  test.each([
    ['NIntegrate(limit(c, x, 1), (x, 0, 3))', 3],
    ['NIntegrate(integrate(c, (x, 0, 1)), (x, 0, 3))', 1],
    ['NIntegrate(2c, (x, 0, x))', 18],
  ])('a formula with the name of a parameter: %s', (body, expected) => {
    for (const kind of ['const', 'let']) {
      const g = `function g(p, x) { ${kind} c = p; ${body} }`;
      expectNumbers(run(`${g}\ng(x^2, 3)`), [expected]);
    }
  });

  test('checking a variable name does not call a value function', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    const value = (engine: ComputeEngine) => {
      calls += 1;
      return engine.number(2);
    };
    ce.declare('c', { isConstant: true, type: 'number', value });
    // The change of precision drops the stored value.
    ce.precision = 50;
    calls = 0;
    expect(isImplicitVariableCandidate(ce, 'c', false)).toBe(false);
    expect(isImplicitVariableCandidate(ce, 'x', true)).toBe(true);
    expect(calls).toBe(0);
  });

  test('a constant of a host, with a value assigned to the variable', () => {
    const integrand: MathJsonExpression = ['Multiply', 'c', 'x'];
    for (const options of [{}, { holdUntil: 'N' as const }]) {
      const ce = new ComputeEngine();
      ce.declare('c', { isConstant: true, value: ce.parse('x+1'), ...options });
      const e = ce.box(['NIntegrate', integrand, ['Limits', 'x', 1, 3]]);
      ce.assign('x', 1);
      expect(e.N().re).toBeCloseTo(38 / 3, 10);
      expect(ce.box(['ND', integrand, 'x', 1]).N().re).toBeCloseTo(3, 8);
      expect(ce.box(['NLimit', integrand, 'x', 2]).N().re).toBeCloseTo(6, 10);
      // The parameter of a function is another name than the `x` of `c`.
      const f: MathJsonExpression = ['Function', integrand, 'x'];
      expect(ce.box(['NIntegrate', f, 1, 3]).N().re).toBeCloseTo(8, 10);
    }
  });

  test('a constant with a value function is not read as a formula', () => {
    const ce = new ComputeEngine();
    const value = (engine: ComputeEngine) => engine.parse('x+1');
    ce.declare('c', { isConstant: true, value });
    ce.assign('x', 1);
    const integrand = ['Function', ['Multiply', 'c', 'x'], 'x'];
    const e = ce.box(['NIntegrate', integrand, 1, 3] as MathJsonExpression);
    expect(e.N().re).toBeCloseTo(8, 10);
  });

  test('a constant that is a number is not a variable', () => {
    const program =
      'const c = 3\n[NIntegrate(x => c*x, 0, 1), NIntegrate(c, (x, 0, 1))]';
    expectNumbers(run(program), [1.5, 3]);
    expectNumbers(run('NIntegrate(x => pi*x, 0, 1)'), [Math.PI / 2]);
  });

  test('a function keeps the constant that a later program declares again', () => {
    const functions = [
      'function F() { NIntegrate(c*x, (x, 0, 1)) }',
      'function G() { ND(c*x, x, 1) }',
      'function H() { NLimit(2c + x, x, 1) }',
      'function I() { NIntegrate(2c, (x, 0, 1)) }',
      'function J() { NIntegrate(c, (x, 0, 1)) }',
    ].join('\n');
    const calls = '[F(), G(), H(), I(), J()]';
    for (const later of ['const c = 5', 'let x = 7\nconst c = a + 1']) {
      const replaced = `${later}\n${calls}`;
      expectNumbers(
        run(`const c = 3\n${functions}\n${calls}`, replaced),
        [1.5, 3, 7, 6, 3]
      );
      expectNumbers(run(`const c = x + 1\n${functions}\n${calls}`, replaced), [
        5 / 6,
        3,
        5,
        3,
        1.5,
      ]);
    }
  });

  test('`references` does not list the constant', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { isConstant: true, value: ce.parse('x+1') });
    for (const form of ['raw', 'canonical'] as const) {
      const e = ce.box(
        ['NIntegrate', ['Function', ['Multiply', 'c', 'y'], 'y'], 0, 1],
        { form }
      );
      expect(e.references).not.toContain('c');
    }
  });
});
