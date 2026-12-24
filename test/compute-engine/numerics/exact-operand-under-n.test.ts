import { ComputeEngine } from '../../../src/compute-engine';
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
  [
    'Inverse of a matrix that rounds to a singular one',
    (p) => ['Inverse', p],
    NEARLY_SINGULAR,
  ],
  ['PseudoInverse', (p) => ['PseudoInverse', p], SINGULAR],
  [
    'PseudoInverse of a matrix that rounds to a singular one',
    (p) => ['PseudoInverse', p],
    NEARLY_SINGULAR,
  ],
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
    // The float of `2^100` has no unit digit, so there is no answer.
    expect(n(['Power', 2, 100], ['LCM', 'x', assign(9, 3)])).toBe('NaN');
    expect(
      n(['Power', 2, 100], ['GCD', ['List', 'x', assign(9, ['Power', 6, 50])]])
    ).toBe('NaN');
  });

  test('the root of the matrix before the assignment is not that of the assigned one', () => {
    const fours: MathJsonExpression = ['List', ['List', 4, 0], ['List', 0, 4]];
    // The float of the matrix has no exact root: there is no answer.
    expect(n(WITH_ROOT, ['MatrixPower', 'x', assign(fours, R(1, 2))])).toMatch(
      /^MatrixPower/
    );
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
    ).toBe('NaN');
  });

  test.each(['scope', 'any'])(
    'a host function with the effect %s can have written it',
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
      ).toMatch(/^MatrixPower/);
    }
  );

  test('an operand that reads no variable is read exactly', () => {
    expect(n(1, ['LCM', ['Power', 2, 100], assign(9, 3)])).toBe(
      '3802951800684688204490109616128'
    );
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
