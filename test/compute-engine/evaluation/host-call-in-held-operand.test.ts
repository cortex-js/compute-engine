import { ComputeEngine, factorDetailed } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';
import type { OperatorDefinition } from '../../../src/compute-engine/global-types';

// CE-2728. `Solve`, `NSolve`, `Integrate` and `Limit` hold their operand and
// have no rule for an operator that the host declares with a JavaScript
// `evaluate` handler: the expression that such a call stands for is known
// only to the handler. A notebook declares `Out(n)` as "the value of cell
// n". These operators read the value of such a call before they work, as
// they read the value of a symbol (`p := 3x^2 - 2x - 4`, then
// `Solve(p, x)`), when the call is pure and has no symbol in its operands
// (`reduceHostCall()` in boxed-expression/utils.ts). Every other call of a
// host operator stays as it is: the second and third groups give the cases.

const ROOTS = [
  'List',
  ['Add', ['Rational', 1, 3], ['Divide', ['Sqrt', 13], 3]],
  ['Add', ['Rational', 1, 3], ['Negate', ['Divide', ['Sqrt', 13], 3]]],
];

/** An engine where `Out(n)` is the polynomial `3x^2 - 2x - 4`. `calls.n`
 * counts the calls of the handler. */
function engine(flags: Partial<OperatorDefinition> = {}) {
  const ce = new ComputeEngine();
  const value = ce.parse('3x^2 - 2x - 4');
  const calls = { n: 0 };
  ce.declare('Out', {
    signature: '(integer) -> any',
    evaluate: () => {
      calls.n += 1;
      return value.evaluate();
    },
    ...flags,
  });
  return { ce, calls };
}

/** An engine with two numeric operators: `Halve` gives `NaN` for a symbol,
 * and `Twice` accepts one. */
function numericEngine() {
  const ce = new ComputeEngine();
  ce.declare('Halve', {
    signature: '(number) -> number',
    evaluate: ([a], { engine }) => engine.number(a.re / 2),
  });
  ce.declare('Twice', {
    signature: '(number) -> number',
    evaluate: ([x]) => x.mul(2),
  });
  return ce;
}

describe('a call of a host operator with no symbol in its operands', () => {
  test.each([
    ['Solve, the call is the equation', ['Solve', ['Out', 2], 'x'], ROOTS],
    [
      'Solve, one side of an Equal',
      ['Solve', ['Equal', ['Out', 2], 0], 'x'],
      ROOTS,
    ],
    [
      'Solve, a system',
      [
        'Solve',
        ['List', ['Equal', ['Out', 2], 'y'], ['Equal', 'y', 1]],
        ['List', 'x', 'y'],
      ],
      ['List', ['Tuple', ['Rational', 5, 3], 1], ['Tuple', -1, 1]],
    ],
    [
      'Integrate',
      ['Integrate', ['Out', 2], 'x'],
      [
        'Add',
        ['Power', 'x', 3],
        ['Negate', ['Power', 'x', 2]],
        ['Multiply', -4, 'x'],
      ],
    ],
    [
      'a definite Integrate',
      ['Integrate', ['Out', 2], ['Limits', 'x', 0, 1]],
      -4,
    ],
    ['Limit', ['Limit', ['Out', 2], 'x', 1], -3],
  ])('%s', (_, expr, expected) => {
    const { ce } = engine();
    expect(ce.box(expr as never).evaluate().json).toEqual(expected);
  });

  test('Solve, from LaTeX', () => {
    const { ce } = engine();
    expect(
      ce.parse('\\operatorname{Solve}(\\operatorname{Out}(2), x)').evaluate()
        .json
    ).toEqual(ROOTS);
  });

  test('NSolve', () => {
    const { ce } = engine();
    const roots = ce.box(['NSolve', ['Out', 2], 'x'] as never).evaluate();
    expect(roots.operator).toBe('List');
    expect(roots.nops).toBe(2);
  });

  // The variable keeps no value while the call is evaluated: with the value
  // of `x`, the handler gives the number 61, and `Solve` answers `[]`, which
  // states that the equation has no solution.
  test.each([
    ['Solve', ['Solve', ['Out', 2], 'x'], ROOTS],
    ['Limit', ['Limit', ['Out', 2], 'x', 1], -3],
  ])('%s with a variable that has a value', (_, expr, expected) => {
    const { ce } = engine();
    ce.assign('x', 5);
    expect(ce.box(expr as never).evaluate().json).toEqual(expected);
  });

  test('a factor of the equation', () => {
    const ce = numericEngine();
    const solve = ['Solve', ['Equal', ['Multiply', 'x', ['Halve', 4]], 6], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(['List', 3]);
  });

  // The value that the handler returns is not canonical.
  test('a handler that returns a parsed expression', () => {
    const ce = new ComputeEngine();
    ce.declare('Raw', {
      signature: '(integer) -> any',
      evaluate: (_ops, { engine }) =>
        engine.parse('x^2-4', { canonical: false }),
    });
    expect(ce.box(['Solve', ['Raw', 2], 'x']).evaluate().json).toEqual([
      'List',
      2,
      -2,
    ]);
    expect(ce.box(['Integrate', ['Raw', 2], 'x']).evaluate().json).toEqual([
      'Add',
      ['Multiply', ['Rational', 1, 3], ['Power', 'x', 3]],
      ['Multiply', -4, 'x'],
    ]);
  });
});

describe('a call of a host operator with a symbol in its operands stays as it is', () => {
  // `Halve(x)` evaluates to `NaN`: `Solve` of that value is `[]`, and the
  // integral is `NaN`.
  test('a handler that gives NaN for a symbol', () => {
    const ce = numericEngine();
    const solve = ['Solve', ['Equal', ['Halve', 'x'], 1], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
    expect(ce.box(['Integrate', ['Halve', 'x'], 'x']).evaluate().operator).toBe(
      'Integrate'
    );
    expect(ce.box(['Limit', ['Halve', 'x'], 'x', 4]).evaluate().json).toEqual(
      2
    );
  });

  test('a handler that accepts a symbol', () => {
    const ce = numericEngine();
    const solve = ['Solve', ['Equal', ['Twice', 'x'], 4], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
  });

  // The index `k` has a value only while the sum is evaluated.
  test('the index of a Sum', () => {
    const ce = numericEngine();
    const sum = ['Sum', ['Halve', 'k'], ['Limits', 'k', 1, 4]];
    expect(
      ce.box(['Solve', ['Equal', sum, 'x'], 'x'] as never).evaluate().json
    ).toEqual(['List', { num: '5.0' }]);
  });

  // The local `a` has its value only while the block is evaluated.
  test('a local of a Block', () => {
    const ce = numericEngine();
    const block = [
      'Block',
      ['Declare', 'a', { str: 'integer' }],
      ['Assign', 'a', 3],
      ['Twice', 'a'],
    ];
    expect(
      ce.box(['Integrate', ['Multiply', 'x', ['Evaluate', block]], 'x'] as never).evaluate()
        .json
    ).toEqual(['Multiply', 3, ['Power', 'x', 2]]);
  });
});

describe('a call of a host operator that stays as it is for another reason', () => {
  test('a handler that gives NaN', () => {
    const ce = new ComputeEngine();
    ce.declare('Undefined', {
      signature: '(number) -> number',
      evaluate: (_ops, { engine }) => engine.number(NaN),
    });
    const solve = ['Solve', ['Equal', ['Add', 'x', ['Undefined', 1]], 6], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
  });

  test('a handler that gives an error', () => {
    const ce = new ComputeEngine();
    ce.declare('Bad', {
      signature: '(number) -> number',
      evaluate: (_ops, { engine }) => engine.error('incompatible-type'),
    });
    const solve = ['Solve', ['Equal', ['Bad', 1], 4], 'x'];
    expect(ce.box(solve as never).evaluate().json).toEqual(solve);
    // An error in a coefficient is not proof of no solution (CE-2768).
    const equation = ce.box(['Equal', ['Add', 'x', ['Bad', 1]], 4]);
    expect(equation.solve('x')).toBeNull();
    expect(
      ce.box(['Equal', ['Multiply', 'x', ['Bad', 1]], 4]).solve('x')
    ).toBeNull();
    for (const expr of [
      ce.function('Solve', [equation, ce.symbol('x')]),
      ce.box(['Solve', ['Equal', ['Multiply', 'x', ['Bad', 1]], 4], 'x']),
      ce.parse('\\operatorname{Solve}(x + \\operatorname{Bad}(1) = 4, x)'),
    ]) {
      expect(expr.evaluate().operator).toBe('Solve');
    }
    expect(ce.box(['Integrate', ['Bad', 1], 'x']).evaluate().json).toEqual([
      'Multiply',
      'x',
      ['Bad', 1],
    ]);
  });

  test('an operator that is not pure', () => {
    const pure = engine();
    const impure = engine({ pure: false });
    const solve = ['Solve', ['Out', 2], 'x'];
    expect(pure.ce.box(solve as never).evaluate().json).toEqual(ROOTS);
    expect(impure.ce.box(solve as never).evaluate().json).toEqual(solve);
  });

  // CE-3001. `D`, `Integrate`, `Solve` and `Limit` stay unevaluated when
  // their operand calls an operator that is not pure, and do not run its
  // handler, as `Expand` does.
  test.each([
    [['D', ['Multiply', 'x', ['Out', 2]], 'x']],
    [['Integrate', ['Multiply', ['Out', 2], 'x'], 'x']],
    [['Integrate', ['Out', 2], ['Limits', 'x', 0, 1]]],
    [['Solve', ['Add', ['Out', 2], -4], 'x']],
    [['Limit', ['Function', ['Add', ['Out', 2], 'x'], 'x'], 0]],
  ])('an operator that is not pure in %j', (expr) => {
    const { ce, calls } = engine({ pure: false });
    // An unsolved `Solve` holds its equation in canonical form.
    const boxed = ce.box(expr as never);
    const unevaluated = ce.function(boxed.operator, [
      boxed.op1.canonical,
      ...boxed.ops!.slice(1),
    ]).json;
    expect(boxed.evaluate().json).toEqual(unevaluated);
    expect(boxed.N().json).toEqual(unevaluated);
    expect(calls.n).toBe(0);
  });

  test('a user function that calls an operator that is not pure', () => {
    const { ce, calls } = engine({ pure: false });
    ce.assign('h', ce.box(['Function', ['Multiply', 't', ['Out', 2]], 't']));
    for (const expr of [
      ['D', ['h', 'x'], 'x'],
      ['Integrate', ['h', 'x'], 'x'],
      ['Solve', ['Add', ['h', 'x'], -4], 'x'],
    ]) {
      const boxed = ce.box(expr as never);
      expect(boxed.evaluate().json).toEqual(boxed.json);
    }
    expect(calls.n).toBe(0);
  });

  // The name of the user function is an operand: its literal is read.
  test('the name of a user function that calls an operator that is not pure', () => {
    const { ce, calls } = engine({ pure: false });
    ce.assign('h', ce.box(['Function', ['Multiply', 't', ['Out', 2]], 't']));
    const limit = ce.box(['Limit', 'h', 0]);
    expect(limit.evaluate().operator).toBe('Limit');
    expect(limit.N().operator).toBe('Limit');
    expect(ce.box(['Derivative', 'h']).evaluate().operator).toBe('Derivative');
    expect(calls.n).toBe(0);
  });

  // The unknown of an `Element` item of a bundled equation is not read.
  test('the unknown of a bundled Solve is not read', () => {
    const { ce, calls } = engine({ pure: false });
    ce.assign('x', ce.box(['Multiply', 2, ['Out', 2]]));
    const solve = ce.box([
      'Solve',
      ['List', ['Equal', 'x', 1], ['Element', 'x', ['List', 1, 2]]],
    ] as never);
    expect(solve.evaluate().json).toEqual(['List', 1]);
    expect(calls.n).toBe(0);
  });

  // The domain of a spec `Element(x, domain)` is not an unknown: a name in
  // it is read, in the equation and in the domain.
  test('the domain of a Solve spec is read', () => {
    const { ce, calls } = engine({ pure: false });
    ce.assign('a', ce.box(['Out', 2]));
    for (const eq of [
      ['Equal', 'x', 'a'],
      ['Equal', 'x', 3],
    ]) {
      const solve = ce.box([
        'Solve',
        eq,
        ['Element', 'x', ['Interval', 'a', 5]],
      ] as never);
      expect(solve.evaluate().operator).toBe('Solve');
    }
    expect(calls.n).toBe(0);
  });

  test('an operator that is not pure, from LaTeX', () => {
    const { ce, calls } = engine({ pure: false });
    for (const latex of [
      '\\operatorname{Solve}(\\operatorname{Out}(2) - 4, x)',
      '\\int_0^1 x\\operatorname{Out}(2)\\,dx',
    ]) {
      const expr = ce.parse(latex);
      expect(expr.evaluate().operator).toBe(expr.operator);
    }
    expect(calls.n).toBe(0);
  });

  test('a symbol whose value calls an operator that is not pure', () => {
    const { ce, calls } = engine({ pure: false });
    ce.assign('G', ce.box(['Multiply', 'x', ['Out', 2]]));
    expect(ce.box(['D', 'G', 'x']).evaluate().operator).toBe('D');
    expect(ce.box(['Integrate', ['Multiply', 'G', 'x'], 'x']).evaluate().json)
      .toEqual(['Multiply', ['Rational', 1, 2], 'G', ['Power', 'x', 2]]);
    const solve = ce.box(['Solve', ['Add', 'G', -4], 'x']);
    expect(solve.evaluate().json).toEqual(solve.json);
    expect(calls.n).toBe(0);
  });

  test('a call that is not pure in a held operand', () => {
    const { ce, calls } = engine({ pure: false });
    const solve = ce.box([
      'Solve',
      ['Simplify', ['Add', 'x', ['Out', 2]]],
      'x',
    ] as never);
    expect(solve.evaluate().operator).toBe('Solve');
    expect(calls.n).toBe(0);
  });

  test('the value of the variable is not read', () => {
    const { ce, calls } = engine({ pure: false });
    ce.assign('y', ce.box(['Multiply', 2, ['Out', 2]]));
    const solve = ce.box(['Solve', ['Add', 'y', -2], 'y'] as never);
    expect(solve.evaluate().json).toEqual(['List', 2]);
    const derivative = ce.box(['D', ['Power', 'y', 2], 'y'] as never);
    expect(derivative.evaluate().json).toEqual(['Multiply', 2, 'y']);
    expect(calls.n).toBe(0);
  });

  test('a value in a dictionary that calls an operator that is not pure', () => {
    const { ce, calls } = engine({ pure: false });
    const value = ['Multiply', 'x', ['Out', 2]];
    const dict = ['Dictionary', ['Tuple', "'value'", value]];
    const d = ce.box(['D', ['Field', dict, "'value'"], 'x'] as never);
    expect(d.evaluate().operator).toBe('D');
    expect(calls.n).toBe(0);
  });

  test('a call boxed before its function is declared', () => {
    const ce = new ComputeEngine();
    const calls = { n: 0 };
    const limit = ce.box(['Limit', ['Function', ['F', 'x'], 'x'], 0]);
    ce.declare('F', {
      signature: '(real) -> real',
      pure: false,
      evaluate: ([t]) => {
        calls.n += 1;
        return t.mul(t);
      },
    });
    expect(limit.N().operator).toBe('Limit');
    expect(calls.n).toBe(0);
  });

  test('a call whose canonical handler declines', () => {
    const ce = new ComputeEngine();
    ce.declare('Raw', { canonical: () => null } as never);
    const solve = ce.box(['Solve', ['Raw', 'x'], 'x'] as never);
    expect(solve.evaluate().operator).toBe('Solve');
  });

  test('the bare name of an operator that is not pure in a Limit', () => {
    const ce = new ComputeEngine();
    const calls = { n: 0 };
    ce.declare('F', {
      signature: '(real) -> real',
      pure: false,
      evaluate: ([t]) => {
        calls.n += 1;
        return t.mul(t);
      },
    });
    const limit = ce.box(['Limit', 'F', 0]);
    expect(limit.N().json).toEqual(limit.json);
    // A name whose value is the operator.
    ce.assign('g', ce.box('F'));
    const alias = ce.box(['Limit', ['Function', ['g', 'x'], 'x'], 0]);
    expect(alias.N().operator).toBe('Limit');
    expect(calls.n).toBe(0);
  });

  test('the derivative of an operator that is not pure', () => {
    const ce = new ComputeEngine();
    const calls = { n: 0 };
    ce.declare('F', {
      signature: '(real) -> real',
      pure: false,
      evaluate: ([t]) => {
        calls.n += 1;
        return t.mul(t);
      },
    });
    const derivative = ce.box(['Derivative', 'F']).evaluate();
    expect(derivative.json).toEqual(['Derivative', 'F', 1]);
    expect(calls.n).toBe(0);
    // `NIntegrate` evaluates the function at sample points.
    const integral = ce.box([
      'NIntegrate',
      ['Function', ['F', 'x'], 'x'],
      0,
      1,
    ]);
    expect(integral.N().re).toBeCloseTo(1 / 3, 10);
  });

  // The value is an error only in its canonical form: `Sin` has one operand.
  test('a handler that gives an invalid expression, not canonical', () => {
    const ce = new ComputeEngine();
    ce.declare('RawError', {
      signature: '() -> any',
      evaluate: (_ops, { engine }) =>
        engine.box(['Sin', 'x', 'x'], { canonical: false }),
    });
    const solve = ['Solve', ['Equal', ['RawError'], 1], 'x'];
    const assertions = jest.spyOn(console, 'assert');
    try {
      expect(ce.box(solve as never).evaluate().json).toEqual(solve);
      expect(ce.box(['Equal', ['RawError'], 1]).solve('x')).toBeNull();
      // The invalid raw result must never reach arithmetic (CE-2798).
      expect(assertions.mock.calls.filter(([ok]) => !ok)).toEqual([]);
    } finally {
      assertions.mockRestore();
    }
    expect(ce.box(['Integrate', ['RawError'], 'x']).evaluate().json).toEqual([
      'Multiply',
      'x',
      ['RawError'],
    ]);
  });

  // A call of a member of a protocol with no symbol in its operands is read
  // as its value, and the `k` of the body is the unknown
  // (`docs/SCOPING-MODEL.md`, "The variable of a formula"): `4k = 1`.
  test('a member of a protocol', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      `protocol Area { function area(self: Self) -> number }
type Circle = tuple<radius: number> is Area {
  function area(self: Circle) -> number { k * self.radius^2 }
}
solve(area(Circle(2)) == 1, k)`
    );
    expect(result.value.json).toEqual(['List', ['Rational', 1, 4]]);
  });
});

// CE-2758. `Expand`, `Factor`, `Together`, the polynomial operators and
// `Series` read the value of the call too (`reduceTransformerOperand()` and
// `reduceHostCalls()` in boxed-expression/utils.ts). The handler runs once.
describe('a call of a host operator in the operand of a transformer', () => {
  const CUBIC = [
    'Add',
    ['Multiply', 3, ['Power', 'x', 3]],
    ['Multiply', -2, ['Power', 'x', 2]],
    ['Multiply', -4, 'x'],
  ];
  test.each([
    ['PolynomialDegree', ['PolynomialDegree', ['Out', 2], 'x'], 2],
    ['PolynomialDegree, no variable', ['PolynomialDegree', ['Out', 2]], 2],
    [
      'CoefficientList',
      ['CoefficientList', ['Out', 2], 'x'],
      ['List', 3, -2, -4],
    ],
    ['Expand', ['Expand', ['Multiply', 'x', ['Out', 2]]], CUBIC],
    [
      'Factor',
      ['Factor', ['Add', ['Out', 2], 5]],
      ['Add', ['Multiply', 3, ['Power', 'x', 2]], ['Multiply', -2, 'x'], 1],
    ],
    [
      'Factor with a variable',
      ['Factor', ['Subtract', ['Out', 2], 1], 'x'],
      ['Multiply', 3, ['Add', 'x', 1], ['Add', 'x', ['Rational', -5, 3]]],
    ],
    [
      'Together',
      ['Together', ['Add', ['Divide', ['Out', 2], 'x'], 1]],
      [
        'Divide',
        ['Add', ['Multiply', 3, ['Power', 'x', 2]], ['Negate', 'x'], -4],
        'x',
      ],
    ],
    [
      'Series',
      ['Series', ['Out', 2], 'x', 0, 3],
      ['Add', ['Multiply', 3, ['Power', 'x', 2]], ['Multiply', -2, 'x'], -4],
    ],
    ['Solve of Expand', ['Solve', ['Expand', ['Out', 2]], 'x'], ROOTS],
  ])('%s', (_, expr, expected) => {
    const { ce, calls } = engine();
    expect(ce.box(expr as never).evaluate().json).toEqual(expected);
    expect(calls.n).toBe(1);
  });

  // The variable that is written keeps no value while the call is
  // evaluated. A variable that is not written is read with its value, as in
  // the rest of the operand.
  test.each([
    [
      'Factor with a variable',
      ['Factor', ['Subtract', ['Out', 2], 1], 'x'],
      ['Multiply', 3, ['Add', 'x', 1], ['Add', 'x', ['Rational', -5, 3]]],
    ],
    ['PolynomialDegree', ['PolynomialDegree', ['Out', 2], 'x'], 2],
    [
      'Expand, the variable is not written',
      ['Expand', ['Multiply', 'x', ['Out', 2]]],
      305,
    ],
  ])('%s with a variable that has a value', (_, expr, expected) => {
    const { ce } = engine();
    ce.assign('x', 5);
    expect(ce.box(expr as never).evaluate().json).toEqual(expected);
  });

  test('a call of an operator that is not pure stays as it is', () => {
    const { ce, calls } = engine({ pure: false });
    const product = ['Multiply', 'x', ['Out', 2]];
    expect(ce.box(['Expand', product] as never).evaluate().json).toEqual(
      product
    );
    expect(calls.n).toBe(0);
  });

  // CE-2802. The closed form of a call (`Sum` of a list, `Determinant`) is
  // not computed when an operand holds a call that is not pure.
  test.each([
    [['Sum', ['List', ['Out', 2]]]],
    [['Determinant', ['List', ['List', ['Out', 2], 1], ['List', 1, 'x']]]],
  ])('a call that is not pure in a closed-form call: %j', (operand) => {
    const { ce, calls } = engine({ pure: false });
    const expr = ce.box(['Expand', operand] as never);
    expect(expr.evaluate().json).toEqual(ce.box(operand as never).json);
    expect(calls.n).toBe(0);
  });
});

describe('factorDetailed() of a host call', () => {
  // (x + 1)(3x − 5)
  const FACTORS = [
    'Multiply',
    ['Add', 'x', 1],
    ['Add', ['Multiply', 3, 'x'], -5],
  ];

  test('with no variable, the handler runs once', () => {
    const { ce, calls } = engine();
    const result = factorDetailed(ce.box(['Subtract', ['Out', 2], 1] as never));
    expect(result.expression.json).toEqual(FACTORS);
    expect(calls.n).toBe(1);
  });

  test('the variable keeps no value', () => {
    const { ce } = engine();
    ce.assign('x', 5);
    const result = factorDetailed(
      ce.box(['Subtract', ['Out', 2], 1] as never),
      { variable: 'x' }
    );
    expect(result.expression.json).toEqual(FACTORS);
  });
});

// CE-2764. A transformer in the operand of `Factor` with a variable is
// evaluated while the variable keeps no value.
describe('a transformer in the operand of Factor with a variable that has a value', () => {
  const square = ['Expand', ['Power', ['Add', 'x', 1], 2]];
  test.each([
    ['Factor', ['Factor', square, 'x']],
    ['Factor with a generator', ['Factor', square, 'x', ['Sqrt', 2]]],
  ])('%s', (_, expr) => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(ce.box(expr as never).evaluate().json).toEqual([
      'Power',
      ['Add', 'x', 1],
      2,
    ]);
  });
});

describe('review fixes of CE-2758', () => {
  // The variable of `Series` keeps no value while the call is evaluated.
  test('Series with a variable that has a value', () => {
    const { ce, calls } = engine();
    ce.assign('x', 5);
    expect(
      ce.box(['Series', ['Out', 2], 'x', 0, 3] as never).evaluate().json
    ).toEqual([
      'Add',
      ['Multiply', 3, ['Power', 'x', 2]],
      ['Multiply', -2, 'x'],
      -4,
    ]);
    expect(calls.n).toBe(1);
  });

  // The index `x` of the sum would capture the `x` of the value `x²`: the
  // call stays as it is, and the sum is `3x²`, not `14`. So does a
  // transformer whose value reads `x` from a value (`p := x²`).
  test.each([
    ['Expand', ['Expand', ['Sum', ['Out', 2], ['Limits', 'x', 1, 3]]]],
    ['Series', ['Series', ['Sum', ['Out', 2], ['Limits', 'x', 1, 3]], 'y']],
    [
      'Expand of Expand',
      ['Expand', ['Sum', ['Expand', ['Out', 2]], ['Limits', 'x', 1, 3]]],
    ],
    [
      'Expand of Expand of a symbol',
      ['Expand', ['Sum', ['Expand', 'p'], ['Limits', 'x', 1, 3]]],
    ],
  ])(
    '%s of a sum whose index has the name of a symbol of the value',
    (_, expr) => {
      const ce = new ComputeEngine();
      const value = ce.parse('x^2');
      ce.declare('Out', {
        signature: '(integer) -> any',
        evaluate: () => value,
      });
      ce.assign('p', ce.parse('x^2'));
      expect(
        ce
          .box(expr as never)
          .evaluate()
          .N().json
      ).toEqual(['Multiply', 3, ['Power', 'x', 2]]);
    }
  );

  // CE-2800: the x of a host value is free, even in the body of a sum.
  test('a limit keeps a free symbol of a host value out of the index scope', () => {
    const ce = new ComputeEngine();
    const value = ce.parse('x^2');
    ce.declare('Out', { signature: '(integer) -> any', evaluate: () => value });
    const out = ce.box(['Out', 2]);
    for (const term of [out, ce.function('Expand', [out])]) {
      const sum = ce.box(['Sum', term, ['Limits', 'x', 1, 3]]);
      const expected = ['Multiply', 3, ['Power', 'x', 2]];
      expect(sum.evaluate().json).toEqual(expected);
      expect(ce.box(['Limit', sum, 'y', 0]).evaluate().json).toEqual(expected);
    }
  });

  // The summand reads the index `x` and the value `x²` of the call, whose
  // `x` is not the index: Σ (x + x²) over the index alone would be `20`.
  test('a transformer whose operand reads the index and a host call', () => {
    const ce = new ComputeEngine();
    const value = ce.parse('x^2');
    ce.declare('Out', { signature: '(integer) -> any', evaluate: () => value });
    const sum = [
      'Sum',
      ['Expand', ['Add', 'x', ['Out', 2]]],
      ['Limits', 'x', 1, 3],
    ];
    expect(
      ce
        .box(['Expand', sum] as never)
        .evaluate()
        .N()
        .toString()
    ).toBe('3x^2 + 6');
  });

  test('Cancel with no variable that can be found runs the handler once', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Two', {
      signature: '() -> any',
      evaluate: (_ops, { engine }) => {
        calls += 1;
        return engine.number(2);
      },
    });
    expect(ce.box(['Cancel', ['Add', ['Two'], 1]]).evaluate().json).toBe(3);
    expect(calls).toBe(1);
  });

  test('Expand, from LaTeX', () => {
    const { ce } = engine();
    expect(
      ce
        .parse('\\operatorname{Expand}(x\\operatorname{Out}(2))')
        .evaluate()
        .toString()
    ).toBe('3x^3 - 2x^2 - 4x');
  });
});
