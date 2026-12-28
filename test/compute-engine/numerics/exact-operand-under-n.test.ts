import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

// Under `N()`, an operation that needs an exact operand evaluates the operand
// as written a second time (`boxed-expression/exact-operand.ts`). The result
// must not depend on how the operand is passed, and the second evaluation must
// not run an effect again or read a variable that another operand assigned.
// Plan: `docs/plans/2026-12-23-exact-operands-under-n.md`.

const R = (n: number, d: number): MathJsonExpression => ['Rational', n, d];

/** `(25! − 1)/24!`: just below 25, and 25 at 21 digits. */
const BELOW_25: MathJsonExpression = [
  'Divide',
  ['Subtract', ['Factorial', 25], 1],
  ['Factorial', 24],
];

/** `x := v`, with the value `result`. */
const assign = (
  v: MathJsonExpression,
  result: MathJsonExpression
): MathJsonExpression => ['Block', ['Assign', 'x', v], result];

type Operation = (operand: MathJsonExpression) => MathJsonExpression;

const SINGULAR: MathJsonExpression = [
  'List',
  ['List', R(1, 3), R(2, 3)],
  ['List', R(1, 7), R(2, 7)],
];

/** Regular, and singular at 21 digits. */
const NEARLY_SINGULAR: MathJsonExpression = [
  'List',
  ['List', 1, 1],
  ['List', 1, ['Add', 1, ['Power', 10, -30]]],
];

/** A matrix with an exact square root. */
const WITH_ROOT: MathJsonExpression = [
  'List',
  ['List', R(33, 24), R(10, 24)],
  ['List', R(15, 24), R(22, 24)],
];

const OPERATIONS: [string, Operation, MathJsonExpression][] = [
  ['Floor', (p) => ['Floor', p], BELOW_25],
  ['Fract', (p) => ['Fract', p], BELOW_25],
  ['Mod', (p) => ['Mod', p, 1], BELOW_25],
  ['Less', (p) => ['Less', p, 25], BELOW_25],
  ['GCD', (p) => ['GCD', p, ['Power', 6, 50]], ['Power', 2, 100]],
  ['LCM', (p) => ['LCM', p, 3], ['Power', 2, 100]],
  [
    'GCD of a list',
    (p) => ['GCD', p],
    ['List', ['Power', 2, 100], ['Power', 6, 50]],
  ],
  ['Congruent', (p) => ['Congruent', p, 4, 7], ['Power', 2, 2000]],
  ['ContinuedFraction', (p) => ['ContinuedFraction', p], R(649, 200)],
  ['DecimalString', (p) => ['DecimalString', p, 2], R(1005, 1000)],
  ['Mean', (p) => ['Mean', p], ['Range', -17, 0, R(1, 3)]],
  ['Variance', (p) => ['Variance', p], ['Range', -17, 0, R(1, 3)]],
  ['Sinc', (p) => ['Sinc', p], 'Pi'],
  [
    'Quantile',
    (p) => [
      'Quantile',
      ['BinomialDistribution', 10, p],
      ['Subtract', 1, ['Power', 10, -30]],
    ],
    R(1, 3),
  ],
];

const MATRIX_OPERATIONS: [string, Operation, MathJsonExpression][] = [
  ['Inverse', (p) => ['Inverse', p], SINGULAR],
  ['LinearSolve', (p) => ['LinearSolve', p, ['List', 1, 2]], SINGULAR],
  ['MatrixPower, singular', (p) => ['MatrixPower', p, -1], SINGULAR],
  ['PseudoInverse', (p) => ['PseudoInverse', p], SINGULAR],
  ['MatrixPower', (p) => ['MatrixPower', p, R(1, 2)], WITH_ROOT],
  [
    'MatrixExp',
    (p) => ['MatrixExp', p],
    ['List', ['List', 0, R(1, 3)], ['List', 0, 0]],
  ],
  [
    'Determinant',
    (p) => ['Determinant', p],
    ['List', ['List', ['Sqrt', 2], 1], ['List', 2, ['Sqrt', 2]]],
  ],
  [
    'Determinant of a product',
    (p) => ['Determinant', p],
    ['MatrixMultiply', SINGULAR, WITH_ROOT],
  ],
  [
    'Determinant of a power',
    (p) => ['Determinant', p],
    ['MatrixPower', WITH_ROOT, 40],
  ],
  ...(['MatrixRank', 'Kernel', 'RowReduce'] as const).map(
    (name): [string, Operation, MathJsonExpression] => [
      `${name} modulo 7`,
      (p) => [name, p, ['Dictionary', ['Tuple', "'modulus'", 7]]],
      ['List', ['List', R(1, 2), 1], ['List', 1, 2]],
    ]
  ),
  ['Floor of a list', (p) => ['Floor', p], ['List', BELOW_25]],
  [
    'Floor of a long range',
    (p) => ['Floor', p],
    ['Divide', ['Range', 3, 300], 3],
  ],
  ['Floor of a list by a step', (p) => ['Floor', ['List', 1, 2], p], R(1, 3)],
  ['Mod of a list', (p) => ['Mod', p, 1], ['List', BELOW_25]],
  [
    'Floor of a computed list',
    (p) => ['Floor', ['Multiply', 3, p]],
    ['List', ['Divide', BELOW_25, 3]],
  ],
];

const ROUNDED_IN_A_FUNCTION: [string, Operation, MathJsonExpression][] = [
  ['Inverse', (p) => ['Inverse', p], NEARLY_SINGULAR],
  ['PseudoInverse', (p) => ['PseudoInverse', p], NEARLY_SINGULAR],
];

/** `N()` of the operation on its operand written directly, held by a
 * variable, and passed to a function with a body of one or two statements. */
function values(op: Operation, operand: MathJsonExpression) {
  const run = (
    expr: MathJsonExpression,
    prepare?: (ce: ComputeEngine) => void
  ) => {
    const ce = new ComputeEngine();
    prepare?.(ce);
    return ce.box(expr).N().toString();
  };
  return {
    direct: run(op(operand)),
    variable: run(op('v'), (ce) => ce.assign('v', ce.box(operand))),
    oneStatement: run(['f', operand], (ce) =>
      ce.assign('f', ce.box(['Function', op('p'), 'p']))
    ),
    twoStatements: run(['f', operand], (ce) =>
      ce.assign(
        'f',
        ce.box([
          'Function',
          ['Block', ['Declare', 'q', "'number'"], ['Assign', 'q', 1], op('p')],
          'p',
        ])
      )
    ),
  };
}

describe('the result does not depend on how the operand is passed', () => {
  // The value of a user function is a float when it is an argument, and a
  // matrix that no numeric method inverts is rounded with the value of the
  // function. `Evaluate` computes exactly, and rounds the result only.
  test.each(ROUNDED_IN_A_FUNCTION)(
    'N(Evaluate(x)) of a call: %s',
    async (name, op, operand) => {
      const expected = '[[1e+30,-1e+30],[-1e+30,1e+30]]';
      const { direct, variable } = values(op, operand);
      // `N()` alone finds no inverse, and gives no wrong one.
      expect(direct).toBe(`${name}([[1,1],[1,1]])`);
      expect(variable).toBe(direct);
      const ce = new ComputeEngine();
      ce.assign(
        'f',
        ce.box(['Function', ['Block', ['Declare', 'q'], op('p')], 'p'])
      );
      const call = ce.box(['N', ['Evaluate', ['f', operand]]]);
      expect(call.evaluate().toString()).toBe(expected);
      expect((await call.evaluateAsync()).toString()).toBe(expected);
    }
  );

  test('N() of a nested call can round the inner value', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(['Function', ['Divide', 'x', 2], 'x']));
    ce.assign('f', ce.box(['Function', ['Floor', ['Multiply', 3, 'x']], 'x']));
    const call: MathJsonExpression = ['f', ['g', R(2, 3)]];
    expect(
      ce
        .box(['N', ['Evaluate', call]])
        .evaluate()
        .toString()
    ).toBe('1');
    // The value of `N()` alone is not promised, but it is a number: 0 or 1.
    const rounded = new ComputeEngine();
    rounded.assign('g', rounded.box(['Function', ['Divide', 'x', 2], 'x']));
    rounded.assign(
      'f',
      rounded.box(['Function', ['Floor', ['Multiply', 3, 'x']], 'x'])
    );
    expect(['0', '1']).toContain(rounded.box(call).N().toString());
  });

  test.each([...OPERATIONS, ...MATRIX_OPERATIONS])(
    '%s',
    (_name, op, operand) => {
      const { direct, ...others } = values(op, operand);
      expect(others).toEqual({
        variable: direct,
        oneStatement: direct,
        twoStatements: direct,
      });
    }
  );

  test.each(MATRIX_OPERATIONS)(
    '%s, evaluated asynchronously',
    async (_name, op, operand) => {
      const ce = new ComputeEngine();
      ce.assign(
        'f',
        ce.box([
          'Function',
          ['Block', ['Declare', 'q', "'number'"], ['Assign', 'q', 1], op('p')],
          'p',
        ])
      );
      const value = await ce
        .box(['f', operand])
        .evaluateAsync({ numericApproximation: true });
      expect(value.toString()).toBe(ce.box(op(operand)).N().toString());
    }
  );

  test('the mean of a range in a function has every digit', () => {
    expect(values(OPERATIONS[10][1], OPERATIONS[10][2]).oneStatement).toBe(
      '-8.5'
    );
  });
});

describe('an effect runs once (CE-4464)', () => {
  const ONE_MINUS: MathJsonExpression = ['Subtract', 1, ['Power', 10, -30]];
  test.each([
    ['Mean', ['Mean', ['Range', 'r', 9]]],
    ['Variance', ['Variance', ['Range', 'r', 9]]],
    ['StandardDeviation', ['StandardDeviation', ['Range', 'r', 9]]],
    ['Quantile', ['Quantile', ['BinomialDistribution', 10, 'r'], ONE_MINUS]],
    ['ContinuedFraction', ['ContinuedFraction', 'r']],
    ['Sinc', ['Sinc', 'r']],
    ['Arcsin', ['Arcsin', 'r']],
  ] as [string, MathJsonExpression][])(
    '%s of a variable that holds a host call',
    async (_name, expr) => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('tick', {
        signature: '() -> number',
        pure: false,
        evaluate: () => ce.number(++calls),
      });
      ce.assign('r', ce.box(['Divide', ['tick'], 20]));
      const e = ce.box(expr);
      const count = async (f: () => unknown) => {
        calls = 0;
        await f();
        return calls;
      };
      expect([
        await count(() => e.evaluate()),
        await count(() => e.N()),
        await count(() => e.evaluateAsync({ numericApproximation: true })),
      ]).toEqual([1, 1, 1]);
    }
  );
});

describe('a later operand that assigns a variable of an earlier one', () => {
  /** `N()` with `x` set to `value` first. */
  const n = (value: MathJsonExpression, expr: MathJsonExpression) => {
    const ce = new ComputeEngine();
    ce.assign('x', ce.box(value));
    return ce.box(expr).N().toString();
  };

  test('the value before the assignment is used', () => {
    expect(n(R(649, 200), ['ContinuedFraction', 'x', assign(R(1, 2), 3)])).toBe(
      '[3,4,12]'
    );
  });

  test('the assigned value is not used, and there is no wrong number', () => {
    expect(n(['Power', 2, 100], ['LCM', 'x', assign(9, 3)])).toBe(
      '3802951800684688204490109616128'
    );
    // The assignment is inside the only operand, which is not read again. The
    // float of `2^100` has no unit digit, so there is no answer.
    expect(
      n(['Power', 2, 100], ['GCD', ['List', 'x', assign(9, ['Power', 6, 50])]])
    ).toBe('NaN');
  });

  test('the root is that of the matrix before the assignment', () => {
    const fours: MathJsonExpression = ['List', ['List', 4, 0], ['List', 0, 4]];
    expect(n(WITH_ROOT, ['MatrixPower', 'x', assign(fours, R(1, 2))])).toBe(
      n(WITH_ROOT, ['MatrixPower', 'x', R(1, 2)])
    );
  });

  /** The values by the four routes, with `x` set to `value` and `f`, `g` and
   * `h` defined before each one, and the value of `x` after them. */
  const routes = async (
    value: MathJsonExpression,
    expr: MathJsonExpression
  ): Promise<{ exact: string[]; numeric: string[]; after: string[] }> => {
    const run = async (
      evaluate: (e: Expression) => Expression | Promise<Expression>
    ) => {
      const ce = new ComputeEngine();
      const define = (
        name: string,
        body: MathJsonExpression,
        ...params: string[]
      ) => ce.assign(name, ce.box(['Function', body, ...params]));
      define('f', ['Floor', 'p'], 'p', 'q');
      ce.declare('g', '(number, number) -> number');
      define('g', ['Block', ['Assign', 'q', 1], ['Floor', 'p']], 'p', 'q');
      define('h', ['Less', 'p', ['Block', ['Assign', 'p', 99], 25]], 'p');
      ce.assign('x', ce.box(value));
      const result = (await evaluate(ce.box(expr))).toString();
      return [result, ce.box('x').evaluate().toString()];
    };
    const numericApproximation = true;
    const exact = [
      await run((e) => e.evaluate()),
      await run((e) => e.evaluateAsync()),
    ];
    const numeric = [
      await run((e) => e.N()),
      await run((e) => e.evaluateAsync({ numericApproximation })),
    ];
    return {
      exact: exact.map((x) => x[0]),
      numeric: numeric.map((x) => x[0]),
      after: [...exact, ...numeric].map((x) => x[1]),
    };
  };

  test('the witnesses of CE-4466', async () => {
    const mod = await routes(BELOW_25, ['Mod', 'x', assign(7, 1)]);
    const exact = '620448401733239439359999/620448401733239439360000';
    expect(mod.exact).toEqual([exact, exact]);
    // `1 − 1/24!` at 21 digits
    expect(mod.numeric).toEqual(['1', '1']);
    expect(mod.after).toEqual(['7', '7', '7', '7']);

    const less = await routes(BELOW_25, ['Less', 'x', assign(99, 25)]);
    expect(less.exact).toEqual(['True', 'True']);
    expect(less.numeric).toEqual(['True', 'True']);
    expect(less.after).toEqual(['99', '99', '99', '99']);
  });

  const LESS: MathJsonExpression = ['Less', 'x', assign(99, 25)];
  test.each([
    ['Equal', ['Equal', 'x', assign(99, 25)], 'False'],
    ['NotEqual', ['NotEqual', 'x', assign(99, 25)], 'True'],
    ['a chain', ['Less', 1, 'x', assign(99, 25), 30], 'True'],
    ['an expression', ['Less', ['Negate', 'x'], assign(99, -25)], 'False'],
    ['If', ['If', LESS, 1, 2], '1'],
    ['Which', ['Which', LESS, 1, 'True', 2], '1'],
    ['If of a chain', ['If', ['Less', 1, 'x', assign(99, 25)], 1, 2], '1'],
    ['Floor with a step', ['Floor', 'x', assign(99, 1)], '24'],
    ['a function', ['f', 'x', assign(99, 25)], '24'],
    ['a function of an expression', ['f', ['Add', 'x', 1], assign(9, 2)], '25'],
    ['AssertPresent', ['f', ['AssertPresent', 'x'], assign(99, 25)], '24'],
    ['Evaluate', ['f', ['Evaluate', 'x'], assign(99, 25)], '24'],
    ['a declared function', ['g', 'x', assign(99, 25)], '24'],
    [
      'Apply',
      ['Apply', ['Function', ['Floor', 'p'], 'p', 'q'], 'x', assign(99, 25)],
      '24',
    ],
    ['an assigned parameter', ['h', BELOW_25], 'True'],
  ] as [string, MathJsonExpression, string][])(
    'N() reads the value before the assignment, as evaluate() does: %s',
    async (_name, expr, expected) => {
      const { exact, numeric } = await routes(BELOW_25, expr);
      expect(exact).toEqual([expected, expected]);
      expect(numeric).toEqual([expected, expected]);
    }
  );

  // CE-4725. A comparison evaluates an `If` or a `Which` that can have no value
  // before its handler runs, to lift a condition that is not decided.
  const IF: MathJsonExpression = ['If', 'True', 'x'];
  const WHICH: MathJsonExpression = ['Which', 'True', 'x'];
  test.each([
    // The witnesses
    ['If', ['Less', IF, 25], 'True'],
    ['Which', ['Less', WHICH, 25], 'True'],
    ['If with a final branch', ['Less', ['If', 'True', 'x', 0], 25], 'True'],
    ['Floor of a Which', ['Floor', WHICH], '24'],
    // The number in place of `x`
    ['If of a number', ['Less', ['If', 'True', BELOW_25], 25], 'True'],
    ['Which of a number', ['Less', ['Which', 'True', BELOW_25], 25], 'True'],
    // The other comparisons and positions
    ['the second operand', ['LessEqual', 25, IF], 'False'],
    ['Greater', ['Greater', IF, 25], 'False'],
    ['Equal', ['Equal', IF, 25], 'False'],
    ['NotEqual', ['NotEqual', WHICH, 25], 'True'],
    ['a chain', ['Less', 1, IF, 25], 'True'],
    ['no value', ['Less', ['If', 'False', 'x'], 25], 'False'],
    [
      'a list of the values',
      ['Less', ['If', 'True', ['List', 'x', 1]], 25],
      '[True,True]',
    ],
    // A later operand assigns `x`
    ['an assignment', ['Less', IF, assign(99, 25)], 'True'],
    // One condition is not decided: `t` has no value
    [
      'beside a condition with no value',
      ['Less', IF, ['If', ['Less', 0, 't'], 25]],
      'If(0 < t, True)',
    ],
    [
      'a variable beside a Which with no value',
      ['Less', 'x', ['Which', ['Less', 0, 't'], 25]],
      'Which(0 < t, True, True, False)',
    ],
  ] as [string, MathJsonExpression, string][])(
    'a comparison of a selection with no final branch: %s',
    async (_name, expr, expected) => {
      const { exact, numeric } = await routes(BELOW_25, expr);
      expect(exact).toEqual([expected, expected]);
      expect(numeric).toEqual([expected, expected]);
    }
  );

  // `IsSame(y, 5)` compares the name `y`, so it is false when `y` holds 5.
  test.each([
    ['a number', 'False', (x: MathJsonExpression) => x],
    ['a list', '[False]', (x: MathJsonExpression) => ['List', x]],
  ] as [string, string, Operation][])(
    'a condition that reads a name as syntax, beside %s',
    async (_name, expected, wrap) => {
      const ce = new ComputeEngine();
      ce.assign('y', 5);
      const selection: MathJsonExpression = [
        'Which',
        ['IsSame', 'y', 5],
        0,
        'True',
        R(1, 3),
      ];
      const e = ce.box(['Less', selection, wrap(R(1, 3))]);
      expect(e.evaluate().toString()).toBe(expected);
      expect(e.N().toString()).toBe(expected);
    }
  );

  test('a condition that reads a name as syntax, beside a number larger than a double', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 5);
    const large: MathJsonExpression = ['Power', 10, 400];
    const e = ce.box([
      'Less',
      ['Which', ['IsSame', 'y', 6], 0, 'True', ['Subtract', large, R(1, 3)]],
      large,
    ]);
    expect(e.evaluate().toString()).toBe('True');
    expect(e.N().toString()).toBe('True');
  });

  // The cells of a long list are computed when they are read.
  test.each([
    ['Any', ['If', ['Any', ['List', 'True']], 'x', 0]],
    ['Numerator', ['Divide', ['Numerator', 'x'], ['Denominator', 'x']]],
    ['Expand', ['Expand', 'x']],
    ['If', ['If', 'True', 'x', 0]],
  ] as [string, MathJsonExpression][])(
    'a cell read after an assignment has the value from before it: %s',
    (_name, operand) => {
      const ce = new ComputeEngine();
      ce.assign('x', ce.box(BELOW_25).evaluate());
      const list = ce.box(['Less', operand, ['Range', 20, 200000]]).N();
      ce.assign('x', 99);
      expect(list.at(6)!.evaluate().toString()).toBe('True');
    }
  );

  /** `(25! + 1)/24!`: just above 25, and 25 at 21 digits. */
  const ABOVE_25: MathJsonExpression = [
    'Divide',
    ['Add', ['Factorial', 25], 1],
    ['Factorial', 24],
  ];

  test.each([
    ['the other branch is 0', 0, BELOW_25, 'True'],
    ['the other branch rounds to the same number', BELOW_25, ABOVE_25, 'False'],
  ] as [string, MathJsonExpression, MathJsonExpression, string][])(
    'a cell of a selection whose condition reads a name as syntax: %s',
    (_name, other, selected, expected) => {
      const ce = new ComputeEngine();
      ce.assign('y', 5);
      const selection: MathJsonExpression = [
        'Which',
        ['IsSame', 'y', 5],
        other,
        'True',
        selected,
      ];
      const list = ce.box(['Less', selection, ['Range', 20, 200000]]).N();
      ce.assign('y', 6);
      expect(list.at(6)!.evaluate().toString()).toBe(expected);
    }
  );

  test('a cell of a user function of a held variable, read after an assignment', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Function', 'z', 'z']));
    ce.assign('x', ce.box(BELOW_25).evaluate());
    const range: MathJsonExpression = ['Range', 20, 200000];
    const list = ce.box(['Less', range, ['Expand', ['h', 'x']]]).N();
    ce.assign('x', ce.box(ABOVE_25).evaluate());
    expect(list.at(6)!.evaluate().toString()).toBe('False');
  });

  test('a user function with a value larger than a double, beside a list', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Function', ['Subtract', 'z', R(1, 3)], 'z']));
    const large: MathJsonExpression = ['Power', 10, 400];
    const e = ce.box(['Less', ['h', large], ['List', large]]);
    expect(e.evaluate().toString()).toBe('[True]');
    expect(e.N().toString()).toBe('[True]');
  });

  test('an undecided comparison of a selection keeps its exact number', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Less', ['If', 'True', 'z'], R(2, 3)]);
    expect(e.N().toString()).toBe('z < 2/3');
    expect(
      ce
        .box(['Less', 'z', R(2, 3)])
        .N()
        .toString()
    ).toBe('z < 2/3');
  });

  test('an effect in a selection with no final branch runs once', () => {
    const ce = new ComputeEngine();
    ce.assign('k', 0);
    const arm: MathJsonExpression = [
      'Block',
      ['Assign', 'k', ['Add', 'k', 1]],
      BELOW_25,
    ];
    ce.box(['Less', ['If', 'True', arm], 25]).N();
    expect(ce.box('k').evaluate().toString()).toBe('1');
  });

  // The scalar has its exact value in each cell of a list that the operand
  // with the assignment gives.
  const LIST: MathJsonExpression = ['List', 25, 3];
  test.each([
    ['Less', ['Less', 'x', assign(99, LIST)], '[True,False]'],
    ['Less, reversed', ['Less', assign(99, LIST), BELOW_25], '[False,True]'],
    ['Equal', ['Equal', 'x', assign(99, LIST)], '[False,False]'],
    ['NotEqual', ['NotEqual', 'x', assign(99, LIST)], '[True,True]'],
    ['a chain', ['Less', 1, 'x', assign(99, LIST)], '[True,False]'],
    ['If', ['If', ['Less', 'x', assign(99, LIST)], 1, 2], '[1,2]'],
    [
      'a list with a float',
      ['Less', 'x', assign(99, ['List', 25, R(1, 3)])],
      '[True,False]',
    ],
    [
      'a list with a string',
      ['Equal', 'x', assign(99, ['List', 25, "'a'"])],
      '[False,False]',
    ],
    [
      'a range',
      ['Less', 'x', assign(99, ['Range', 24, 26])],
      '[False,True,True]',
    ],
  ] as [string, MathJsonExpression, string][])(
    'beside a list from the operand that assigns: %s',
    async (_name, expr, expected) => {
      const { exact, numeric } = await routes(BELOW_25, expr);
      expect(exact).toEqual([expected, expected]);
      expect(numeric).toEqual([expected, expected]);
    }
  );

  // The broadcast over more than 100 elements is lazy.
  test.each([
    [2, 'List'],
    [150, 'Map'],
  ] as const)('Mod beside a list of %d elements', async (length, operator) => {
    const ones: MathJsonExpression = ['List', ...Array(length).fill(1)];
    const e: MathJsonExpression = ['Mod', 'x', assign(99, ones)];
    const { numeric } = await routes(BELOW_25, ['Take', e, 2]);
    expect(numeric).toEqual(['[1,1]', '[1,1]']);
    const ce = new ComputeEngine();
    ce.assign('x', ce.box(BELOW_25));
    expect(ce.box(e).N().operator).toBe(operator);
  });

  test.each(['Less', 'Mod'])(
    'an effect in an element of the list runs as often as under evaluate(): %s',
    (operator) => {
      const count = (numeric: boolean) => {
        const ce = new ComputeEngine();
        ce.assign('k', 0);
        ce.assign('x', ce.box(BELOW_25));
        const cell: MathJsonExpression = [
          'Block',
          ['Assign', 'k', ['Add', 'k', 1]],
          25,
        ];
        const map: MathJsonExpression = [
          'Map',
          ['Function', cell, 't'],
          ['List', 1, 2],
        ];
        const e = ce.box([operator, 'x', assign(99, map)]);
        const value = numeric ? e.N() : e.evaluate();
        expect(value.count).toBe(2);
        return ce.box('k').value!.toString();
      };
      expect(count(true)).toBe(count(false));
    }
  );

  // The type of an element of a list allows an absent value.
  test.each([
    ['First', ['First', ['List', 'x', 1]]],
    ['Last', ['Last', ['List', 1, 'x']]],
    ['At', ['At', ['List', 'x', 1], 1]],
    ['First of a literal', ['First', ['List', BELOW_25, 1]]],
  ] as [string, MathJsonExpression][])(
    'a comparison of an element of a list is decided: %s',
    async (_name, element) => {
      for (const bound of [25, 80]) {
        const e: MathJsonExpression = ['Less', element, assign(99, bound)];
        const less = await routes(BELOW_25, e);
        expect(less.numeric).toEqual(['True', 'True']);
        const branch = await routes(BELOW_25, ['If', e, 1, 2]);
        expect(branch.numeric).toEqual(['1', '1']);
      }
    }
  );

  test('an operand that is read as syntax keeps its variable', async () => {
    // `IsSame` compares the name `x`, so the first pair is `2 < 3` and the
    // last operand is evaluated.
    const { numeric, after } = await routes(5, [
      'Less',
      ['If', ['IsSame', 'x', 5], 3, 2],
      assign(99, 3),
      assign(7, 4),
    ]);
    expect(numeric).toEqual(['True', 'True']);
    expect(after).toEqual(['7', '7', '7', '7']);
  });

  test('the value of a call is tested against the type of the call as written', async () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'any');
    ce.assign('w', 1);
    ce.assign('f', ce.box(['Function', ['Tuple', 'p', 'w'], 'p', 'q']));
    ce.assign('w', 1.5);
    const e = ce.box(['f', 'x', assign(7, 1)]);
    ce.assign('x', ce.box(R(1, 2)));
    expect(e.N().toString()).toBe('(0.5, 1.5)');
    ce.assign('x', ce.box(R(1, 2)));
    const value = await e.evaluateAsync({ numericApproximation: true });
    expect(value.toString()).toBe('(0.5, 1.5)');
  });

  test('Mod with an offset', async () => {
    const e: MathJsonExpression = ['Mod', 'x', assign(7, 1), 3];
    const { numeric } = await routes(BELOW_25, e);
    // `4 − 1/24!` at 21 digits
    expect(numeric).toEqual(['4', '4']);
  });

  test('an undecided comparison keeps the value before the assignment', async () => {
    const { numeric, after } = await routes(5, ['Less', 'x', assign(99, 'y')]);
    expect(numeric).toEqual(['5 < y', '5 < y']);
    expect(after).toEqual(['99', '99', '99', '99']);
  });

  test('an assignment to another variable does not prevent it (CE-3976)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.assign('d', 0);
    ce.assign('x', ce.parse('\\frac{12499999999999999}{10000000000000000}'));
    const digits: MathJsonExpression = ['Block', ['Assign', 'd', 1], 1];
    expect(ce.box(['DecimalString', 'x', 1]).N().string).toBe('1.2');
    expect(ce.box(['DecimalString', 'x', digits]).N().string).toBe('1.2');
  });

  test('an earlier effect does not prevent the exact reading', () => {
    expect(n(1, ['Congruent', assign(['Power', 2, 2000], 4), 'x', 7])).toBe(
      'True'
    );
  });

  test('an effect in a cell of a later list runs after the reading', async () => {
    const ce = new ComputeEngine();
    ce.assign('x', ce.box(BELOW_25));
    const e = ce.box(['Mod', 'x', ['List', 1, ['Add', 2, ['Random']]]]);
    expect(e.N().ops![0].re).toBeCloseTo(1, 10);
    const value = await e.evaluateAsync({ numericApproximation: true });
    expect(value.ops![0].re).toBeCloseTo(1, 10);
  });

  test.each([
    ['Random', ['Multiply', 0, ['Random']]],
    ['a host function that states its effects', ['zero']],
  ] as [string, MathJsonExpression][])(
    'an effect that writes no variable does not prevent it: %s',
    (_name, zero) => {
      const run = (value: MathJsonExpression, e: MathJsonExpression) => {
        const ce = new ComputeEngine();
        ce.declare('zero', {
          signature: '() network -> number',
          evaluate: () => ce.Zero,
        });
        ce.assign('x', ce.box(value));
        return ce.box(e).N().toString();
      };
      expect(run(R(1, 3), ['Mod', ['List', 1, 2], 'x', zero])).toBe('[0,0]');
      expect(run(WITH_ROOT, ['MatrixPower', 'x', ['Add', R(1, 2), zero]])).toBe(
        run(WITH_ROOT, ['MatrixPower', 'x', R(1, 2)])
      );
      expect(run(SINGULAR, ['LinearSolve', 'x', ['List', 1, zero]])).toMatch(
        /singular-matrix/
      );
    }
  );

  test('a write in a seeded body is found beside an unknown effect', () => {
    const ce = new ComputeEngine();
    ce.assign('x', ce.box(['Power', 2, 100]));
    ce.declare('zero', {
      signature: '() any -> number',
      evaluate: () => ce.Zero,
    });
    const body: MathJsonExpression = ['Block', ['zero'], ['Assign', 'x', 9], 3];
    expect(
      ce
        .box(['LCM', 'x', ['WithRandomSeed', 42, body]])
        .N()
        .toString()
    ).toBe('3802951800684688204490109616128');
  });

  test.each(['scope', 'any'])(
    'the value before the call of a host function with the effect %s is used',
    (effect) => {
      const ce = new ComputeEngine();
      ce.assign('x', ce.box(WITH_ROOT));
      ce.declare('half', {
        signature: `() ${effect} -> number`,
        evaluate: () => {
          ce.assign('x', ce.box(['List', ['List', 4, 0], ['List', 0, 4]]));
          return ce.box(R(1, 2));
        },
      });
      expect(
        ce
          .box(['MatrixPower', 'x', ['half']])
          .N()
          .toString()
      ).toBe(n(WITH_ROOT, ['MatrixPower', 'x', R(1, 2)]));
    }
  );

  test('an operand that reads no variable is read exactly', () => {
    expect(n(1, ['LCM', ['Power', 2, 100], assign(9, 3)])).toBe(
      '3802951800684688204490109616128'
    );
  });
});

describe('a call of a function before an operand that assigns (CE-4717)', () => {
  /** `f := p ↦ p + 50`, with the value `result`. */
  const redefineF = (result: MathJsonExpression): MathJsonExpression => [
    'Block',
    ['Assign', 'f', ['Function', ['Add', 'p', 50], 'p']],
    result,
  ];

  const engine = (): ComputeEngine => {
    const ce = new ComputeEngine();
    const define = (
      name: string,
      body: MathJsonExpression,
      ...params: string[]
    ) => ce.assign(name, ce.box(['Function', body, ...params]));
    ce.assign('x', ce.box(BELOW_25));
    ce.assign('y', 1);
    define('f', 'p', 'p');
    ce.declare('g', '(number) -> number');
    define('g', 'p', 'p');
    define('nested', ['Add', ['f', 'p'], ['g', 0]], 'p');
    define('scaled', ['Multiply', 'p', 'y'], 'p');
    define('local', [
      'Block',
      ['Declare', 'q'],
      ['Assign', 'q', 'p'],
      'q',
    ], 'p');
    define('sum', [
      'Sum',
      ['Multiply', 'p', R(1, 3)],
      ['Limits', 'k', 1, 3],
    ], 'p');
    define(
      'rec',
      ['If', ['Less', 'n', 1], 'p', ['rec', 'p', ['Subtract', 'n', 1]]],
      'p',
      'n'
    );
    define('floor2', ['Floor', 'p'], 'p', 'q');
    define('readsX', ['Add', 'p', ['Multiply', 0, 'x']], 'p');
    return ce;
  };

  const values = async (expr: MathJsonExpression) => {
    const results = [
      engine().box(expr).evaluate(),
      await engine().box(expr).evaluateAsync(),
      engine().box(expr).N(),
      await engine().box(expr).evaluateAsync({ numericApproximation: true }),
    ];
    const [exact, exactAsync, numeric, numericAsync] = results.map(String);
    expect(exactAsync).toBe(exact);
    expect(numericAsync).toBe(numeric);
    return { exact, numeric };
  };

  test('the witnesses', async () => {
    expect(await values(['Less', ['f', 'x'], assign(99, 25)])).toEqual({
      exact: 'True',
      numeric: 'True',
    });
    expect(await values(['Mod', ['f', 'x'], assign(99, 1)])).toEqual({
      exact: '620448401733239439359999/620448401733239439360000',
      // `1 − 1/24!` at 21 digits
      numeric: '1',
    });
    expect(await values(['Less', ['f', 'x'], 25])).toEqual({
      exact: 'True',
      numeric: 'True',
    });
  });

  const LESS: MathJsonExpression = ['Less', ['f', 'x'], assign(99, 25)];
  test.each([
    ['a declared function', ['Less', ['g', 'x'], assign(99, 25)], 'True'],
    ['a call in a body', ['Less', ['nested', 'x'], assign(99, 25)], 'True'],
    ['a call in a call', ['Less', ['f', ['g', 'x']], assign(99, 25)], 'True'],
    [
      'a call in an expression',
      ['Less', ['Add', ['f', 'x'], 1], assign(99, 26)],
      'True',
    ],
    ['a local variable', ['Less', ['local', 'x'], assign(99, 25)], 'True'],
    ['a sum in the body', ['Less', ['sum', 'x'], assign(99, 25)], 'True'],
    [
      'the same function called by the operand that assigns',
      ['Less', ['sum', 'x'], assign(['sum', 3], 25)],
      'True',
    ],
    ['a recursion', ['Less', ['rec', 'x', 3], assign(99, 25)], 'True'],
    [
      'a body that reads another variable',
      ['Less', ['scaled', 'x'], assign(99, 25)],
      'True',
    ],
    ['Equal', ['Equal', ['f', 'x'], assign(99, 25)], 'False'],
    ['a chain', ['Less', 1, ['f', 'x'], assign(99, 25), 30], 'True'],
    ['If', ['If', LESS, 1, 2], '1'],
    ['Floor with a step', ['Floor', ['f', 'x'], assign(99, 1)], '24'],
    [
      'a list',
      ['Less', ['f', 'x'], assign(99, ['List', 25, 3])],
      '[True,False]',
    ],
    [
      'LCM',
      ['LCM', ['f', ['Power', 2, 100]], assign(9, 3)],
      '3802951800684688204490109616128',
    ],
    [
      'a sum with no function',
      [
        'Less',
        ['Sum', ['Divide', BELOW_25, 3], ['Limits', 'k', 1, 3]],
        assign(99, 25),
      ],
      'True',
    ],
  ] as [string, MathJsonExpression, string][])(
    'N() gives the value of evaluate(): %s',
    async (_name, expr, expected) => {
      expect(await values(expr)).toEqual({
        exact: expected,
        numeric: expected,
      });
    }
  );

  // The call must not be evaluated again with the new definition.
  test.each([
    ['Less', ['Less', ['f', 3], redefineF(25)], 'True'],
    ['a chain', ['Less', 1, ['f', 3], assign(99, 25), redefineF(30)], 'True'],
    ['If', ['If', ['Less', ['f', 3], redefineF(25)], 1, 2], '1'],
    ['Power', ['Power', ['f', 3], redefineF(2)], '9'],
    ['in a body', ['Less', ['nested', 3], redefineF(25)], 'True'],
  ] as [string, MathJsonExpression, string][])(
    'a later operand that assigns the function: %s',
    async (_name, expr, expected) => {
      expect(await values(expr)).toEqual({
        exact: expected,
        numeric: expected,
      });
    }
  );

  // What a function reads is not always known: the names in an operand that is
  // held as written are not recorded.
  test.each([
    [
      'a held operand',
      [
        'Add',
        'p',
        ['Multiply', 'y', ['PolynomialDegree', ['Power', 't', 2], 't']],
      ],
      '3',
    ],
    [
      'a dictionary',
      [
        'Add',
        'p',
        ['At', ['Dictionary', ['Tuple', "'a'", ['Multiply', 2, 'y']]], "'a'"],
      ],
      '3',
    ],
    ['a variable with no value', ['Add', 'p', 'w'], 'w + 1'],
  ] as [string, MathJsonExpression, string][])(
    'the value from before the assignment is used: %s',
    async (_name, body, value) => {
      const run = async (expr: MathJsonExpression) => {
        const results: string[] = [];
        for (const numericApproximation of [false, true])
          for (const isAsync of [false, true]) {
            const ce = new ComputeEngine();
            ce.assign('x', 1);
            ce.assign('y', 1);
            ce.assign('h', ce.box(['Function', body, 'p']));
            const e = ce.box(expr);
            const result = isAsync
              ? await e.evaluateAsync({ numericApproximation })
              : e.evaluate({ numericApproximation });
            results.push(result.toString());
          }
        return results;
      };
      const writers: MathJsonExpression[] = [
        ['Assign', 'y', 100],
        ['Assign', 'h', ['Function', ['Add', 'p', 50], 'p']],
      ];
      for (const writer of writers)
        for (const argument of ['x', 1]) {
          const call: MathJsonExpression = ['h', argument];
          const power = await run(['Power', call, ['Block', writer, 2]]);
          const less = await run(['Less', call, ['Block', writer, 25]]);
          const isNumeric = value === '3';
          expect(power).toEqual(Array(4).fill(isNumeric ? '9' : power[0]));
          expect(less).toEqual(Array(4).fill(isNumeric ? 'True' : less[0]));
          if (!isNumeric) expect(less[0]).toContain('w');
        }
    }
  );

  test('a body that reads the assigned variable is not evaluated with its new value', async () => {
    const far = await values(['Less', ['readsX', 3], assign('Nothing', 25)]);
    expect(far.numeric).toBe('True');
  });

  test.each([
    ['Less', ['Less', ['h', 'x'], assign(99, 25)], 'True'],
    ['If', ['If', ['Less', ['h', 'x'], assign(99, 25)], 1, 2], '1'],
    ['Mod', ['Mod', ['h', 'x'], assign(99, 1)], '0.333333333333333333333'],
  ] as [string, MathJsonExpression, string][])(
    'the call is evaluated once far from a jump: %s',
    (_name, expr, expected) => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('count', {
        signature: '(number) -> number',
        evaluate: ([p]) => {
          calls += 1;
          return p;
        },
      });
      ce.assign('h', ce.box(['Function', ['count', 'p'], 'p']));
      ce.assign('x', ce.box(R(1, 3)));
      const e = ce.box(expr);
      calls = 0;
      expect(e.N().toString()).toBe(expected);
      expect(calls).toBe(1);
    }
  );
});

// Under `N()`, a statement of a function that applies itself runs exactly, and
// its parameter holds the float of the argument.
describe('a statement of a recursive function (CE-4723)', () => {
  /** `p := v`, with the value `result`. */
  const assignP = (
    v: MathJsonExpression,
    result: MathJsonExpression
  ): MathJsonExpression => ['Block', ['Assign', 'p', v], result];

  /** The values of `k(x)` by the four routes, with
   * `k(p) = Block(If(condition, Return(1)), If(p > limit, k(p − 1), 2))`. */
  const values = async (
    condition: MathJsonExpression,
    x: MathJsonExpression = BELOW_25,
    limit: MathJsonExpression = 1000,
    signature = '(number) -> number'
  ): Promise<string[]> => {
    const results: string[] = [];
    for (const numericApproximation of [false, true])
      for (const isAsync of [false, true]) {
        const ce = new ComputeEngine();
        const define = (
          name: string,
          body: MathJsonExpression,
          ...params: string[]
        ) => ce.assign(name, ce.box(['Function', body, ...params]));
        define('f', ['Floor', 'q'], 'q', 'r');
        define('id', 'q', 'q');
        define('last', ['Floor', 's'], 'q', 'r', 's');
        ce.assign('y', 0);
        ce.assign('x', ce.box(x));
        ce.declare('k', signature);
        define('k', [
          'Block',
          ['If', condition, ['Return', 1]],
          ['If', ['Greater', 'p', limit], ['k', ['Subtract', 'p', 1]], 2],
        ], 'p');
        const e = ce.box(['k', 'x']);
        const result = isAsync
          ? await e.evaluateAsync({ numericApproximation })
          : e.evaluate({ numericApproximation });
        results.push(result.toString());
      }
    return results;
  };

  test.each([
    ['no assignment', ['Less', 'p', 25]],
    ['Less', ['Less', 'p', assignP(99, 25)]],
    ['a chain', ['Less', 1, 'p', assignP(99, 25)]],
    ['Mod', ['Greater', ['Mod', 'p', assignP(99, 5)], 1]],
    ['Floor', ['Equal', ['Floor', 'p', assignP(99, 1)], 24]],
  ] as [string, MathJsonExpression][])(
    'the witnesses: %s',
    async (_name, condition) => {
      expect(await values(condition)).toEqual(['1', '1', '1', '1']);
    }
  );

  const HALF = R(1, 2);
  test.each([
    ['Equal', ['NotEqual', 'p', assignP(99, 25)]],
    ['an expression', ['Less', ['Multiply', 2, 'p'], assignP(99, 50)]],
    [
      'a comparison that is an operand',
      ['Equal', ['Boole', ['Less', 'p', assignP(99, 25)]], 1],
    ],
    [
      'a chain that is an operand',
      ['Equal', ['Boole', ['Less', 1, 'p', assignP(99, 25)]], 1],
    ],
    ['Round', ['Equal', ['Round', ['Add', 'p', HALF], assignP(99, 1)], 25]],
    ['Truncate', ['Equal', ['Truncate', 'p', assignP(99, 1)], 24]],
    ['Element', ['NotElement', 'p', assignP(99, ['Set', 25, 3])]],
    ['an argument', ['Equal', ['f', 'p', assignP(99, 1)], 24]],
    [
      'Apply',
      [
        'Equal',
        ['Apply', ['Function', ['Floor', 'q'], 'q', 'r'], 'p', assignP(99, 1)],
        24,
      ],
    ],
    ['a call', ['Less', ['id', 'p'], assignP(99, 25)]],
    [
      'a local that an earlier operand assigns',
      [
        'Block',
        ['Declare', 'z'],
        [
          'Less',
          ['Block', ['Assign', 'z', 'p'], 1],
          'z',
          ['Block', ['Assign', 'z', 99], 25],
        ],
      ],
    ],
    // Far from a jump, and a value that is not below the bound
    ['another value', ['Less', 'p', assignP(1, 26)]],
    ['a false comparison', ['Not', ['Less', 'p', assignP(99, 24)]]],
  ] as [string, MathJsonExpression][])(
    'the value from before the assignment is read: %s',
    async (_name, condition) => {
      expect(await values(condition)).toEqual(['1', '1', '1', '1']);
    }
  );

  test('an argument that is a constant, or is rounded to an integer', async () => {
    const one = ['1', '1', '1', '1'];
    const isPi: MathJsonExpression = ['Equal', 'p', assignP(99, 'Pi')];
    expect(await values(['Equal', ['Boole', isPi], 1], 'Pi')).toEqual(one);
    expect(
      await values(['Equal', ['Mod', 'p', assignP(99, 'Pi')], 0], 'Pi')
    ).toEqual(one);
    expect(await values(['Less', 'p', assignP(99, 1)], ['Tanh', 100])).toEqual(
      one
    );
  });

  test('an argument that is a dictionary', () => {
    const ce = new ComputeEngine();
    ce.declare('k', '(any) -> any');
    ce.assign(
      'k',
      ce.box([
        'Function',
        [
          'Block',
          ['If', ['Equal', 'p', assignP(99, 25)], ['Return', 1]],
          ['If', ['Equal', 'p', 98], ['k', 'p'], 2],
        ],
        'p',
      ])
    );
    const dictionary = ce.box(['Dictionary', ['Tuple', "'a'", R(1, 3)]]);
    expect(ce.function('k', [dictionary]).N().toString()).toBe('2');
  });

  test('an operand that calls a function that is then assigned', async () => {
    const condition: MathJsonExpression = [
      'Less',
      ['id', 3],
      'p',
      ['Block', ['Assign', 'id', ['Function', 99, 'q']], assignP(99, 25)],
    ];
    expect(
      await values(condition, BELOW_25, 1000, '(number) scope -> number')
    ).toEqual(['1', '1', '1', '1']);
  });

  test('an argument after the operand that assigns', async () => {
    const assignY: MathJsonExpression = ['Block', ['Assign', 'y', 99], 1];
    const condition: MathJsonExpression = [
      'Equal',
      ['last', 0, assignY, 'p'],
      24,
    ];
    expect(
      await values(condition, BELOW_25, 1000, '(number) scope -> number')
    ).toEqual(['1', '1', '1', '1']);
  });

  test('the argument of a recursive call', async () => {
    // `k(x)` calls `k(x − 1)`, whose argument is just below 24.
    const condition = ['Less', 'p', assignP('p', 24)] as MathJsonExpression;
    expect(await values(condition, BELOW_25, 24)).toEqual(['1', '1', '1', '1']);
  });
});

describe('a loop in a function body', () => {
  // More than 100 elements: the broadcast of `Floor` is lazy.
  test.each([20, 120])(
    'the exact value of a list of %d is computed once',
    (length) => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('same', {
        signature: '(number) -> number',
        pure: true,
        evaluate: ([x]) => {
          calls += 1;
          return x;
        },
      });
      ce.assign(
        'f',
        ce.box([
          'Function',
          [
            'Block',
            ['Declare', 'q', "'number'"],
            ['Assign', 'q', 1],
            ['Sum', ['At', ['Floor', 'p'], 'k'], ['Limits', 'k', 1, 10]],
          ],
          ['Typed', 'p', "'list<number>'"],
        ])
      );
      const cells = Array.from({ length }, (_, i): MathJsonExpression => [
        'same',
        i === 0 ? BELOW_25 : i,
      ]);
      expect(
        ce
          .box(['f', ['List', ...cells]])
          .N()
          .toString()
      ).toBe('69');
      // Once for the float of the argument, and once for its exact value.
      expect(calls).toBe(2 * length);
    }
  );
});

describe('an operand of a function body that reads more than the parameter', () => {
  const RANGE = (first: MathJsonExpression, last: MathJsonExpression) =>
    ['Mean', ['Range', first, last, R(1, 3)]] as MathJsonExpression;
  const engine = () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Function', ['Floor', 'z'], 'z']));
    ce.assign('G', ce.box(['List', 0, ['Power', 2, 2000]]));
    return ce;
  };

  test.each([
    ['a user function', RANGE(-17, ['h', 'p']), R(1, 3), '-8.5'],
    [
      'a global list',
      RANGE(['At', 'p', 1], ['At', 'G', 1]),
      ['List', -17, 2],
      '-8.5',
    ],
    [
      'a global list in a congruence',
      ['Congruent', ['Multiply', ['At', 'G', 2], ['At', 'p', 1]], 4, 7],
      ['List', 1, 2],
      'True',
    ],
  ] as [string, MathJsonExpression, MathJsonExpression, string][])(
    '%s',
    async (_name, body, argument, expected) => {
      const ce = engine();
      ce.assign('f', ce.box(['Function', body, 'p']));
      const e = ce.box(['f', argument]);
      expect(e.N().toString()).toBe(expected);
      expect(
        (await e.evaluateAsync({ numericApproximation: true })).toString()
      ).toBe(expected);
    }
  );
});

describe('a function body that assigns a variable of its argument', () => {
  // The argument is evaluated before the body, so the assignment does not
  // change it.
  test.each([
    ['ContinuedFraction', 649, 1, ['Divide', 'a', 200], '[3,4,12,4]'],
    ['Mean', 0, 5, ['Range', 'a', 9], '4.5'],
    // The variable is read in the body of the function `h`.
    ['Mean', 0, 5, ['Range', ['h', 0], 9], '4.5'],
    ['Floor', 3, 4, ['Subtract', 'a', ['Power', 10, -30]], '2'],
  ] as [string, number, number, MathJsonExpression, string][])(
    '%s',
    (operator, before, after, argument, expected) => {
      const ce = new ComputeEngine();
      ce.assign('a', before);
      ce.assign('h', ce.box(['Function', ['Add', 'a', 'z'], 'z']));
      ce.declare(
        'f',
        operator === 'Mean'
          ? '(indexed_collection<number>) scope -> any'
          : '(any) scope -> any'
      );
      ce.assign(
        'f',
        ce.box([
          'Function',
          ['Block', ['Assign', 'a', after], [operator, 'p']],
          'p',
        ])
      );
      expect(ce.box(['f', argument]).N().toString()).toBe(expected);
      expect(ce.box('a').value!.toString()).toBe(String(after));
    }
  );
});

describe('a search next to an element (CE-4721)', () => {
  const engine = () => {
    const ce = new ComputeEngine();
    ce.assign('x', ce.box(BELOW_25));
    return ce;
  };

  test('the witness', () => {
    const ce = new ComputeEngine();
    const x: MathJsonExpression = [
      'Divide',
      ['Subtract', ['Factorial', 25], 1],
      ['Factorial', 24],
    ];
    const e = ce.box(['Element', x, ['Set', 25, 3]]);
    expect(e.evaluate().toString()).toBe('False');
    expect(e.N().toString()).toBe('False');
  });

  const EPS: MathJsonExpression = ['Power', 10, -30];
  const ONE: MathJsonExpression = [
    'Add',
    ['Power', ['Sin', 1], 2],
    ['Power', ['Cos', 1], 2],
  ];
  const cases: [MathJsonExpression, string][] = [
    [['Element', BELOW_25, ['List', 25, 3]], 'False'],
    [['Element', 'x', ['Set', 25, 3]], 'False'],
    [['Element', 'x', ['List', 25, 3]], 'False'],
    [['NotElement', BELOW_25, ['Set', 25, 3]], 'True'],
    [['NotElement', 'x', ['List', 25, 3]], 'True'],
    // The approximated operand is an element
    [['Element', 25, ['Set', 'x', 3]], 'False'],
    [['Element', 'x', ['Set', 'x', 3]], 'True'],
    [['Element', ['Tuple', 'x', 3], ['Set', ['Tuple', 25, 3]]], 'False'],
    [['Element', 'x', ['Range', 1, 30]], 'False'],
    [['Element', 'x', ['Interval', 25, 30]], 'False'],
    [['Element', 'x', ['Interval', 20, ['Open', 25]]], 'True'],
    [['Element', ['Subtract', 'Pi', EPS], ['Interval', 'Pi', 4]], 'False'],
    [['Element', 'x', 'Integers'], 'False'],
    [['Element', 'x', ['SetMinus', 'RealNumbers', ['Set', 25]]], 'True'],
    [['Contains', ['List', 25, 3], 'x'], 'False'],
    [['IndexOf', ['List', 25, 3], 'x'], '0'],
    [['IndexOf', ['List', 'x', 25], 25], '2'],
    [['Count', ['List', 25, 'x', 'x'], 'x'], '2'],
    [['Count', ['List', 25, ['List', 'x']], 'x', 2], '1'],
    [['If', ['Element', 'x', ['Set', 25]], 1, 2], '2'],
    [['f', 'x'], 'False'],
    // In a statement that is not the last one
    [['g', 'x'], '2'],
    // A float has no exact value
    [['Element', 0.1, ['Set', R(1, 10)]], 'True'],
    [['Element', ['Multiply', R(1, 49), 49], ['Set', 1]], 'True'],
    [['h', 'x'], '2'],
    // The float of `3t` is not `1`
    [['Element', ['Multiply', 3, 't'], ['Set', 1, 2]], 'True'],
    [['Element', ['Add', 't', 't'], ['List', R(2, 3)]], 'True'],
    [['Contains', ['List', 1, 2], ['Multiply', 3, 't']], 'True'],
    [['IndexOf', ['List', 2, 1], ['Multiply', 3, 't']], '2'],
    [['Count', ['List', 1, 2], ['Multiply', 3, 't']], '1'],
    [['IndexOf', ['Range', 1, 3], ['Multiply', 3, 't']], '1'],
    [['Count', ['Range', 0, 1, R(1, 3)], ['Add', 't', 't']], '1'],
    [
      [
        'IndexOf',
        ['Map', ['Function', ['Divide', 'k', 3], 'k'], ['Range', 1, 5]],
        ['Add', 't', 't'],
      ],
      '2',
    ],
    // The other element is not a number
    [
      ['Element', 'x', ['List', 25, ['Function', ['Add', 'k', 1], 'k']]],
      'False',
    ],
    [
      ['Element', ['Tuple', ['Multiply', 3, 't'], 2], ['Set', ['Tuple', 1, 2]]],
      'True',
    ],
  ];
  test.each(cases)('%j is %s', async (expr, expected) => {
    const ce = engine();
    ce.assign('f', ce.box(['Function', ['Element', 'p', ['Set', 25]], 'p']));
    ce.assign(
      'g',
      ce.box([
        'Function',
        [
          'Block',
          ['Declare', 't', "'boolean'"],
          ['Assign', 't', ['Element', 'p', ['Set', 25]]],
          ['If', 't', 1, 2],
        ],
        'p',
      ])
    );
    ce.assign(
      'h',
      ce.box([
        'Function',
        [
          'Block',
          ['Declare', 'b', "'boolean'"],
          ['Assign', 'b', ['Element', 25, ['Set', 'p']]],
          ['If', 'b', 1, 2],
        ],
        'p',
      ])
    );
    ce.assign('t', ce.box(R(1, 3)));
    const e = ce.box(expr);
    expect([
      e.evaluate().toString(),
      e.N().toString(),
      (await e.evaluateAsync({ numericApproximation: true })).toString(),
    ]).toEqual([expected, expected, expected]);
  });

  // The numeric value of `tanh(100)` is the machine number 1 (CE-4729).
  const rounding = new ComputeEngine();
  rounding.declare('q', 'real');
  rounding.assign('q', 100);
  test.each([
    [['Element', ['Tanh', 'q'], ['Set', 1, 3]], 'False'],
    [['Element', ['Tanh', 100], ['Set', 1, 3]], 'False'],
    [['Element', ['Tanh', 'q'], ['Interval', 1, 2]], 'False'],
    [['Element', 1, ['Set', ['Tanh', 'q']]], 'False'],
    [['Element', 1, ['Interval', 0, ['Tanh', 'q']]], 'False'],
    [['Contains', ['List', 1], ['Tanh', 'q']], 'False'],
    [['IndexOf', ['List', 1], ['Tanh', 'q']], '0'],
    [['Count', ['List', 1, 1], ['Tanh', 'q']], '0'],
    [['Element', ['Multiply', 2, 'q'], ['Set', 200]], 'True'],
    [['Element', ['Multiply', 2, 'q'], ['Range', 1, 300]], 'True'],
    // A list that is the argument of a function, read before the last statement
    [
      [
        [
          'Function',
          [
            'Block',
            ['Declare', 't', "'boolean'"],
            ['Assign', 't', ['Contains', 'p', 1]],
            ['If', 't', 1, 2],
          ],
          'p',
        ],
        ['List', ['Tanh', 'q'], 3],
      ],
      '2',
    ],
  ] as [MathJsonExpression, string][])(
    'a value that is rounded to a whole number: %j is %s',
    (expr, expected) => {
      const e = rounding.box(expr);
      expect(e.evaluate().toString()).toBe(expected);
      expect(e.N().toString()).toBe(expected);
    }
  );

  test('an undecided exact search between constants keeps the approximation', () => {
    const e = engine().box(['Element', ONE, 'Integers']);
    expect(e.evaluate().operator).toBe('Element');
    expect(e.N().toString()).toBe('True');
  });

  test.each([
    [['IndexOf', ['List', 1, 2], ONE], '1'],
    [['IndexOf', ['List', 2, ONE], 1], '2'],
    [['Count', ['List', 1, 2], ONE], '1'],
    [['Contains', ['List', 1, 2], ONE], 'True'],
    [['Element', ONE, ['List', 1, 2]], 'True'],
    [['IndexOf', ['Range', 1, 2], ONE], '1'],
    [['Count', ['Range', 1, 2000], ONE], '1'],
    // The two constants differ
    [['IndexOf', ['Range', 1, 2], ['Add', ONE, EPS]], '0'],
    [['Contains', ['List', 1, 2], ['Add', ONE, EPS]], 'False'],
  ] as [MathJsonExpression, string][])(
    'a constant that is equal to an element is found: %j is %s',
    (expr, expected) => {
      expect(engine().box(expr).N().toString()).toBe(expected);
    }
  );

  test('the operands are not evaluated exactly far from a jump', () => {
    // The exact value of the iteration has more than 10⁵ digits.
    const ce = new ComputeEngine();
    const value: MathJsonExpression = [
      'Reduce',
      ['Range', 1, 40],
      [
        'Function',
        ['Multiply', R(39, 10), 'a', ['Subtract', 1, 'a']],
        'a',
        'b',
      ],
      R(1, 3),
    ];
    const set: MathJsonExpression = ['SetMinus', 'RealNumbers', ['Set', 0]];
    expect(ce.box(['Element', value, set]).N().toString()).toBe('True');
    expect(
      ce
        .box(['Element', value, ['Set', 5]])
        .N()
        .toString()
    ).toBe('False');
    const nearOne: MathJsonExpression = [
      'Add',
      1,
      ['Multiply', ['Power', 10, -12], value],
    ];
    expect(ce.box(['Element', nearOne, 'RealNumbers']).N().toString()).toBe(
      'True'
    );
  });

  test.each([
    ['Element', (v, xs) => ['Element', v, xs], 'False'],
    ['NotElement', (v, xs) => ['NotElement', v, xs], 'True'],
    ['Contains', (v, xs) => ['Contains', xs, v], 'False'],
  ] as [
    string,
    (v: MathJsonExpression, xs: MathJsonExpression) => MathJsonExpression,
    string,
  ][])('%s stays undecided with an unknown', (name, op, expected) => {
    const ce = engine();
    ce.declare('q', 'number');
    const v: MathJsonExpression = ['Add', 1, EPS];
    const e = ce.box(op(v, ['Set', 1, 'q'])).N();
    expect(e.operator).toBe(name);
    // The approximated element is in the collection
    const reversed = ce.box(op(1, ['Set', v, 'q'])).N();
    expect(reversed.operator).toBe(name);
    ce.assign('q', 7);
    expect(e.N().toString()).toBe(expected);
    expect(reversed.N().toString()).toBe(expected);
  });

  test('a predicate with an effect is not applied again', () => {
    const calls = (set: (filter: MathJsonExpression) => MathJsonExpression) => {
      const ce = new ComputeEngine();
      let n = 0;
      ce.declare('keep', {
        signature: '(number) -> boolean',
        pure: false,
        evaluate: () => {
          n += 1;
          return ce.True;
        },
      });
      const e = ce.box([
        'Element',
        0.5,
        set(['Filter', ['Range', 0.5, 'PositiveInfinity'], 'keep']),
      ]);
      e.evaluate();
      const exact = n;
      n = 0;
      e.N();
      return [exact, n];
    };
    const [exact, numeric] = calls((f) => ['SetMinus', 'RealNumbers', f]);
    expect(exact).toBeGreaterThan(0);
    expect(numeric).toBe(exact);
  });

  test('an operand with an effect is evaluated once', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.box(R(1, 3));
      },
    });
    const third = ['Divide', ['tick'], 1] as MathJsonExpression;
    const e = ce.box(['Element', R(1, 3), ['List', third, 25]]);
    expect(e.N().toString()).toBe('True');
    expect(calls).toBe(1);
  });
});

test('GCD of many operands is linear in their number', () => {
  const ce = new ComputeEngine();
  const time = (n: number) => {
    const e = ce.box([
      'GCD',
      ...Array.from({ length: n }, (_, i) => ['Power', 2, 80 + (i % 9)]),
    ] as MathJsonExpression);
    let best = Infinity;
    for (let i = 0; i < 4; i++) {
      const start = performance.now();
      e.N();
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };
  time(200);
  // 8 times the operands; it took 250 times as long when each operand
  // examined all the later ones.
  expect(time(1600)).toBeLessThan(60 * time(200));
});

// A function whose body has one statement puts the argument in the body. With
// two statements, the parameter holds the float of the argument, and an
// operation reads the argument that the call recorded.
describe('a list or a dictionary computed from a parameter (CE-4468)', () => {
  const block = (body: MathJsonExpression): MathJsonExpression => [
    'Block',
    ['Declare', 'q'],
    ['Assign', 'q', 1],
    body,
  ];
  const literal = (
    body: MathJsonExpression,
    ...params: string[]
  ): MathJsonExpression => ['Function', body, ...params];
  const MERSENNE: MathJsonExpression = ['Subtract', ['Power', 2, 61], 1];
  const MATRIX: MathJsonExpression = ['List', ['List', 1, 2], ['List', 3, 4]];
  const modulus = (p: MathJsonExpression): MathJsonExpression => [
    'Dictionary',
    ['Tuple', "'modulus'", p],
  ];
  const kTimes = (p: MathJsonExpression): MathJsonExpression =>
    literal(['Floor', ['Multiply', 'k', p]], 'k');
  const TWICE: MathJsonExpression = ['Element', 'k', ['Range', 1, 2]];

  test.each([
    // The witnesses
    [
      'Floor, beside Missing',
      (p) => ['Floor', p],
      ['List', BELOW_25, 'Missing'],
      '[24,"Missing"]',
    ],
    [
      'Join',
      (p) => ['Floor', ['Join', p, ['List', 1]]],
      ['List', BELOW_25],
      '[24,1]',
    ],
    [
      'Filter',
      (p) => ['Floor', ['Filter', p, literal(['Greater', 'x', 2], 'x')]],
      ['List', BELOW_25],
      '[24]',
    ],
    [
      'Comprehension',
      (p) => ['Comprehension', ['Floor', p], TWICE],
      ['List', BELOW_25],
      '[[24],[24]]',
    ],
    ['Map', (p) => ['Map', kTimes(p), ['List', 1, 2]], BELOW_25, '[24,49]'],
    ['MatrixRank', (p) => ['MatrixRank', MATRIX, modulus(p)], MERSENNE, '2'],
    // The dictionary is the argument
    [
      'MatrixRank with its options in a parameter',
      (p) => ['MatrixRank', MATRIX, p],
      modulus(MERSENNE),
      '2',
    ],
    // The filter keeps the exact element and not its float
    [
      'Filter that reads the exact element',
      (p) => ['Floor', ['Filter', p, literal(['Less', 'x', 25], 'x')]],
      ['List', BELOW_25, 3],
      '[24,3]',
    ],
    [
      'Map in a Map',
      (p) => [
        'Map',
        literal(
          [
            'Map',
            literal(['Floor', ['Multiply', 'j', 'k', p]], 'j'),
            ['List', 1, 2],
          ],
          'k'
        ),
        ['List', 1, 2],
      ],
      BELOW_25,
      '[[24,49],[49,99]]',
    ],
    [
      'Floor of a Comprehension',
      (p) => ['Floor', ['Comprehension', ['Multiply', 'k', p], TWICE]],
      BELOW_25,
      '[24,49]',
    ],
    ['Take', (p) => ['Floor', ['Take', p, 1]], ['List', BELOW_25, 1], '[24]'],
    [
      'Map of a power with small exponents',
      (p) => [
        'Map',
        literal(['Floor', ['Power', p, 'k']], 'k'),
        ['List', 1, 2],
      ],
      BELOW_25,
      '[24,624]',
    ],
    [
      'Map of a power of a number',
      (p) => [
        'Map',
        literal(['Floor', ['Multiply', p, ['Power', 10, 'k']]], 'k'),
        ['List', 0, 1, 2],
      ],
      BELOW_25,
      '[24,249,2499]',
    ],
    [
      'Comprehension of a power with small exponents',
      (p) => ['Comprehension', ['Floor', ['Power', p, 'k']], TWICE],
      BELOW_25,
      '[24,624]',
    ],
  ] as [string, Operation, MathJsonExpression, string][])(
    '%s',
    async (_name, op, argument, expected) => {
      const apply = (body: MathJsonExpression): MathJsonExpression => [
        'Apply',
        literal(body, 'p'),
        argument,
      ];
      const n = (e: MathJsonExpression) =>
        new ComputeEngine().box(e).N().toString();
      const nAsync = async (e: MathJsonExpression) =>
        (
          await new ComputeEngine()
            .box(e)
            .evaluateAsync({ numericApproximation: true })
        ).toString();
      expect({
        direct: n(op(argument)),
        one: n(apply(op('p'))),
        two: n(apply(block(op('p')))),
        oneAsync: await nAsync(apply(op('p'))),
        twoAsync: await nAsync(apply(block(op('p')))),
      }).toEqual({
        direct: expected,
        one: expected,
        two: expected,
        oneAsync: expected,
        twoAsync: expected,
      });
    }
  );

  test('a parameter in a dictionary is not read by its name in the callee', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'h',
      ce.box(literal(block(['MatrixRank', MATRIX, 'p']), 'p', 'm'))
    );
    ce.assign('k', ce.box(literal(block(['h', modulus('m'), 7]), 'm')));
    expect(ce.box(['k', MERSENNE]).N().toString()).toBe('2');
  });

  // The exact value of `z ↦ 4z(1 − z)` has two times as many digits at each
  // step: 40 steps from an exact 1/3 do not end.
  test('an iteration keeps the float of its argument', () => {
    const ce = new ComputeEngine();
    const step = literal(['Multiply', 4, 'z', ['Subtract', 1, 'z']], 'z');
    ce.assign(
      'f',
      ce.box(
        literal(
          block(['Map', 'Floor', ['Take', ['Iterate', step, 'p'], 40]]),
          'p'
        )
      )
    );
    const value = ce.box(['f', R(1, 3)]).N();
    expect([...value.each()].map((x) => x.toString())).toEqual(
      Array(40).fill('0')
    );
  });

  // A power or a mean of an exact parameter is computed numerically.
  test.each([
    [
      'a power whose exponent is the element',
      ['Map', literal(['Floor', ['Power', 'p', 'k']], 'k'), ['Range', 1, 2000]],
    ],
    [
      'a comprehension of functions with a power of their argument',
      [
        'Comprehension',
        literal(['Floor', ['Power', 'p', 'k']], 'k'),
        ['Element', 'j', ['List', 1, 2]],
      ],
    ],
    [
      'a mean of the elements of a Map',
      [
        'Map',
        literal(
          [
            'Floor',
            [
              'Add',
              'p',
              [
                'Mean',
                [
                  'Apply',
                  literal(
                    [
                      'Map',
                      literal(['Divide', 1, ['Add', 'j', 'z']], 'j'),
                      ['Range', 1, 3000],
                    ],
                    'z'
                  ),
                  'p',
                ],
              ],
            ],
          ],
          'k'
        ),
        ['List', 1],
      ],
    ],
  ] as [string, MathJsonExpression][])(
    'a call with a fraction takes a short time: %s',
    (_name, body) => {
      const ce = new ComputeEngine();
      ce.assign('f', ce.box(literal(block(body), 'p')));
      const start = performance.now();
      const value = ce.box(['f', R(3, 2)]).N();
      for (const x of value.each()) x.N();
      expect(value.isValid).toBe(true);
      // 60 to 300 ms on a machine with no other work
      if (process.env.CE_PERF === '1')
        expect(performance.now() - start).toBeLessThan(5000);
    }
  );

  test('a name that a function binds can be the name of another parameter', () => {
    const ce = new ComputeEngine();
    const keep = literal(['Greater', 'x', 2], 'x');
    ce.assign(
      'f',
      ce.box(literal(block(['Floor', ['Filter', 'p', keep]]), 'p', 'x'))
    );
    expect(
      ce
        .box(['f', ['List', BELOW_25], R(1, 3)])
        .N()
        .toString()
    ).toBe('[24]');
  });

  test('a dictionary that a recursion computes does not grow without a limit', () => {
    const ce = new ComputeEngine();
    const at: MathJsonExpression = ['At', 'd', "'x'"];
    ce.assign(
      'r',
      ce.box(
        literal(
          [
            'If',
            ['LessEqual', 'n', 0],
            ['Floor', at],
            [
              'r',
              ['Subtract', 'n', 1],
              ['Dictionary', ['Tuple', "'x'", ['Multiply', at, at]]],
            ],
          ],
          'n',
          'd'
        )
      )
    );
    const start: MathJsonExpression = ['Dictionary', ['Tuple', "'x'", R(1, 3)]];
    expect(ce.box(['r', 40, start]).N().toString()).toBe('0');
  });

  // `Missing − 1` is `Missing`: the recursion does not reach its base case.
  test('a recursion over Missing stays unevaluated', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'fac',
      ce.box(
        literal(
          [
            'If',
            ['LessEqual', 'n', 0],
            1,
            ['Multiply', 'n', ['fac', ['Subtract', 'n', 1]]],
          ],
          'n'
        )
      )
    );
    expect(ce.box(['fac', 'Missing']).evaluate().json).toEqual([
      'fac',
      'Missing',
    ]);
    expect(ce.box(['fac', 'Missing']).N().json).toEqual(['fac', 'Missing']);
  });
});

describe('a list argument of fractions (CE-5384, CE-5209, CE-5211, CE-5213, CE-5219, CE-5269)', () => {
  const thirds: MathJsonExpression = ['List', R(1, 3), R(2, 3), 1];
  const fn = (body: MathJsonExpression, p: string): MathJsonExpression => [
    'Function',
    body,
    p,
  ];
  const floor3 = (x: MathJsonExpression): MathJsonExpression => [
    'Floor',
    ['Multiply', 3, x],
  ];
  const floorOf3 = fn(floor3('x'), 'x');
  test.each([
    ['a sum of floors', ['Sum', floor3('p')], thirds, '6'],
    [
      'the length of a filter',
      [
        'Length',
        ['Filter', 'p', fn(['GreaterEqual', ['Multiply', 3, 'x'], 1], 'x')],
      ],
      thirds,
      '3',
    ],
    ['a map', ['Map', floorOf3, 'p'], thirds, '[1,2,3]'],
    [
      'a local copy',
      ['Block', ['Declare', 'y'], ['Assign', 'y', 'p'], floor3('y')],
      thirds,
      '[1,2,3]',
    ],
    [
      'a list just below an integer, copied to a local',
      ['Block', ['Declare', 'y'], ['Assign', 'y', 'p'], ['Floor', 'y']],
      ['List', BELOW_25],
      '[24]',
    ],
    [
      'the map of a function in a body of two statements',
      ['Block', ['Declare', 'q'], ['Assign', 'q', 1], ['Map', 'Floor', 'p']],
      ['List', BELOW_25],
      '[24]',
    ],
    [
      'an assignment of another variable in a later operand',
      [
        'Block',
        ['Declare', 'c', 0],
        ['Floor', 'p', ['Block', ['Assign', 'c', 1], 1]],
      ],
      ['List', BELOW_25],
      '[24]',
    ],
    ['a coordinate', floor3(['At', 'p', 1]), ['Tuple', R(1, 3), 2], '1'],
    [
      'a comparison in a body of two statements',
      ['Block', ['Declare', 'q'], ['Assign', 'q', 1], ['Less', 'p', 25]],
      ['List', BELOW_25, 'Missing'],
      '[True,False]',
    ],
    [
      'a power whose exponent comes from a computed list',
      [
        'Map',
        fn(
          ['Map', fn(['Floor', ['Power', 'p', 'k']], 'k'), ['Range', 1, 'j']],
          'j'
        ),
        ['List', 1, 2],
      ],
      BELOW_25,
      '[[24],[24,624]]',
    ],
  ] as [string, MathJsonExpression, MathJsonExpression, string][])(
    '%s',
    async (_name, body, argument, expected) => {
      const ce = new ComputeEngine();
      const call = ce.box(['Apply', fn(body, 'p'), argument]);
      expect(call.evaluate().toString()).toBe(expected);
      expect(call.N().toString()).toBe(expected);
      const value = await call.evaluateAsync({ numericApproximation: true });
      expect(value.toString()).toBe(expected);
    }
  );

  test.each([
    [
      'GCD',
      ['Power', 2, 100],
      ['Equal', ['GCD', 'p', ['Power', 6, 50]], ['Power', 2, 50]],
    ],
    ['Congruent', ['Power', 2, 2000], ['Congruent', 'p', 4, 7]],
    ['Sign', BELOW_25, ['Equal', ['Sign', ['Subtract', 'p', 25]], -1]],
    ['a call of a function', BELOW_25, ['Less', ['same', 'p'], 25]],
    ['If', BELOW_25, ['Less', ['If', 'True', 'p'], 25]],
  ] as [string, MathJsonExpression, MathJsonExpression][])(
    'a condition of a recursive function (CE-5277): %s',
    async (_name, argument, condition) => {
      const ce = new ComputeEngine();
      ce.declare('k', '(any) -> any');
      ce.assign('same', ce.box(fn('q', 'q')));
      const next: MathJsonExpression = [
        'If',
        ['Greater', 'p', ['Power', 10, 5000]],
        ['k', ['Subtract', 'p', 1]],
        2,
      ];
      const body = ['Block', ['If', condition, ['Return', 1]], next];
      ce.assign('k', ce.box(fn(body as MathJsonExpression, 'p')));
      const call = ce.box(['k', argument]);
      expect(call.N().toString()).toBe('1');
      const value = await call.evaluateAsync({ numericApproximation: true });
      expect(value.toString()).toBe('1');
    }
  );

  /** The value of `call` under `.N()`, on the two routes, in an engine where
   * `functions` are assigned. */
  const bothRoutes = async (
    functions: Record<string, MathJsonExpression>,
    call: MathJsonExpression,
    prepare?: (ce: ComputeEngine) => void
  ): Promise<string[]> => {
    const engine = () => {
      const ce = new ComputeEngine();
      prepare?.(ce);
      for (const [name, f] of Object.entries(functions))
        ce.assign(name, ce.box(f));
      return ce.box(call);
    };
    const value = await engine().evaluateAsync({ numericApproximation: true });
    return [engine().N().toString(), value.toString()];
  };
  const twoStatements = (value: MathJsonExpression): MathJsonExpression => [
    'Block',
    ['Declare', 'q'],
    ['Assign', 'q', 1],
    value,
  ];
  const TINY: MathJsonExpression = ['Power', 10, -120];

  test('`Evaluate` in a function computes its operand exactly', async () => {
    const f = (value: MathJsonExpression) => fn(twoStatements(value), 'p');
    expect(
      await bothRoutes(
        {
          g: fn(twoStatements(['Floor', 'x']), 'x'),
          f: f(['Evaluate', ['g', ['Subtract', 'p', TINY]]]),
        },
        ['f', 1]
      )
    ).toEqual(['0', '0']);
    // The value that the called function stores is exact too.
    const g: MathJsonExpression = [
      'Block',
      ['Declare', 'q'],
      ['Assign', 'q', ['Subtract', 'x', TINY]],
      ['Floor', 'q'],
    ];
    expect(
      await bothRoutes({ g: fn(g, 'x'), f: f(['Evaluate', ['g', 'p']]) }, [
        'f',
        1,
      ])
    ).toEqual(['0', '0']);
  });

  test('a fraction beside a float in a list is read exactly', async () => {
    const f = fn(twoStatements(['Numerator', ['At', 'p', 1]]), 'p');
    const list: MathJsonExpression = ['List', R(1, 2), 0.25];
    expect(await bothRoutes({ f }, ['f', list])).toEqual(['1', '1']);
  });

  test('a fraction in a dictionary is read exactly', async () => {
    const third: MathJsonExpression = [
      'Dictionary',
      ['KeyValuePair', "'a'", R(1, 3)],
    ];
    const floor3 = (d: MathJsonExpression) =>
      fn(twoStatements(['Floor', ['Multiply', 3, ['At', d, "'a'"]]]), 'p');
    expect(await bothRoutes({ f: floor3('p') }, ['f', third])).toEqual([
      '1',
      '1',
    ]);
    const f = floor3(['At', 'p', 1]);
    expect(await bothRoutes({ f }, ['f', ['List', third]])).toEqual(['1', '1']);
  });

  test.each([
    ['a string', ['Tuple', "'s'", R(1, 3)], ['At', 'p', 2]],
    ['a tuple', ['Tuple', ['Tuple', R(1, 3), 1], 2], ['At', ['At', 'p', 1], 1]],
    ['a list', ['Tuple', ['List', R(1, 3), 1], 2], ['At', ['At', 'p', 1], 1]],
    [
      'a dictionary',
      ['Tuple', ['Dictionary', ['KeyValuePair', "'a'", R(1, 3)]], 2],
      ['At', ['At', 'p', 1], "'a'"],
    ],
  ] as [string, MathJsonExpression, MathJsonExpression][])(
    'a fraction in a tuple that holds %s is read exactly',
    async (_name, argument, third) => {
      const f = fn(twoStatements(['Floor', ['Multiply', 3, third]]), 'p');
      expect(await bothRoutes({ f }, ['f', argument])).toEqual(['1', '1']);
    }
  );

  test('two elements of a set that round to one number are one element', async () => {
    const f: MathJsonExpression = [
      'Block',
      ['Declare', 's'],
      [
        'Assign',
        's',
        [
          'Set',
          ['Subtract', 'p', TINY],
          ['Subtract', 'p', ['Multiply', 2, TINY]],
        ],
      ],
      ['Sum', 's'],
    ];
    expect(await bothRoutes({ f: fn(f, 'p') }, ['f', 1])).toEqual(['1', '1']);
  });

  test('`Evaluate` does not read the rounded value of an equal call', async () => {
    const r: MathJsonExpression = [
      'If',
      ['LessEqual', 'n', 0],
      'z',
      ['r', ['Multiply', 4, 'z', ['Subtract', 1, 'z']], ['Subtract', 'n', 1]],
    ];
    const next: MathJsonExpression = ['g', 'L', ['Subtract', 'd', 1]];
    // With `first`, the numeric call runs before the exact one.
    const g = (first: MathJsonExpression): MathJsonExpression => [
      'Function',
      [
        'If',
        ['LessEqual', 'd', 0],
        ['Denominator', ['r', ['First', 'L'], 8]],
        ['List', first, ['Evaluate', next]],
      ],
      'L',
      'd',
    ];
    const last = async (first: MathJsonExpression) => {
      const functions = {
        r: ['Function', r, 'z', 'n'] as MathJsonExpression,
        g: g(first),
      };
      const call: MathJsonExpression = ['At', ['g', ['List', R(1, 3)], 1], 2];
      return bothRoutes(functions, call);
    };
    const alone = await last(0);
    expect(Number(alone[0])).toBeGreaterThan(1e100);
    expect(await last(next)).toEqual(alone);
  });

  test('an argument with an asynchronous operator is awaited', async () => {
    const f = fn(twoStatements(['Add', 'p', 'q']), 'p');
    const [, value] = await bothRoutes({ f }, ['f', ['Slow', R(1, 3)]], (ce) =>
      ce.declare('Slow', {
        signature: '(number) -> number',
        pure: true,
        evaluateAsync: async ([x]) => x.add(1),
      })
    );
    expect(value).toMatch(/^2\.3333/);
  });

  // With exact fractions, the number of digits doubles at each of the 40
  // steps, and the loop does not finish.
  test.each([
    ['a tuple', (x) => ['Tuple', x, 1], 1],
    ['a dictionary', (x) => ['Dictionary', ['KeyValuePair', "'a'", x]], "'a'"],
  ] as [
    string,
    (x: MathJsonExpression) => MathJsonExpression,
    MathJsonExpression,
  ][])(
    'a loop that keeps a fraction in %s rounds it',
    async (_name, state, key) => {
      const x: MathJsonExpression = ['At', 's', key];
      const f: MathJsonExpression = [
        'Block',
        ['Declare', 's'],
        ['Assign', 's', state('p')],
        [
          'Loop',
          ['Assign', 's', state(['Multiply', 4, x, ['Subtract', 1, x]])],
          ['Element', 'i', ['Range', 1, 40]],
        ],
        x,
      ];
      for (const value of await bothRoutes({ f: fn(f, 'p') }, ['f', R(1, 3)]))
        expect(Number(value)).toBeGreaterThan(0);
    }
  );

  test('an exact call after a numeric one does not get a rounded value', () => {
    const ce = new ComputeEngine();
    // Each step doubles the number of digits.
    ce.declare('r', '(number, integer) -> number');
    ce.assign(
      'r',
      ce.box([
        'Function',
        [
          'If',
          ['LessEqual', 'n', 0],
          'z',
          [
            'r',
            ['Multiply', 4, 'z', ['Subtract', 1, 'z']],
            ['Subtract', 'n', 1],
          ],
        ],
        'z',
        'n',
      ])
    );
    const call = ce.box(['r', R(1, 3), 9]);
    const fresh = call.evaluate().json;
    const other = new ComputeEngine();
    other.declare('r', '(number, integer) -> number');
    other.assign('r', other.box(ce.box('r').value!.json));
    const again = other.box(['r', R(1, 3), 9]);
    again.N();
    expect(again.evaluate().json).toEqual(fresh);
  });
});
