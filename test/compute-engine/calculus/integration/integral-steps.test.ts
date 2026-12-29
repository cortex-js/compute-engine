import { ComputeEngine } from '../../../../src/compute-engine';
import type { MathJsonExpression } from '../../../../src/compute-engine';

// Inputs for the steps of `Integrate` that no other test reaches
// (`INTEGRAL_STEPS` in `library/integrate.ts`).

const integral = (
  body: MathJsonExpression,
  ...limits: MathJsonExpression[]
): MathJsonExpression => ['Integrate', ['Function', body, 'x'], ...limits];

describe('Integrate: declined integrals', () => {
  test('the integral of a function with no limit is a function', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(integral(['Square', 'x']));
    expect(expr.evaluate().toString()).toBe('(x) => 1/3 * x^3');
    expect(expr.N().operator).toBe('Function');
  });

  test('NaN up to a list with no value stays unevaluated', () => {
    const ce = new ComputeEngine();
    ce.declare('V', 'list<number>');
    const expr = ce.box(integral('NaN', ['Limits', 'x', 0, 'V']));
    expect(expr.evaluate().operator).toBe('Integrate');
    expect(expr.N().operator).toBe('Integrate');
  });

  test('an antiderivative with no value at an infinite bound', () => {
    const ce = new ComputeEngine();
    ce.declare('s', 'real');
    const body: MathJsonExpression = [
      'Add',
      [
        'Multiply',
        ['Power', 'x', 3],
        ['Exp', ['Negate', ['Multiply', 's', 'x']]],
      ],
      'x',
    ];
    const limit: MathJsonExpression = ['Limits', 'x', 0, 'PositiveInfinity'];
    const value = ce.box(integral(body, limit)).evaluate();
    expect(value.operator).toBe('Integrate');
  });
});

test('bounds that are equal in value and not in form', () => {
  // `sin(π/12)` is `(√6 − √2)/4`.
  const ce = new ComputeEngine();
  const lower: MathJsonExpression = ['Sin', ['Divide', 'Pi', 12]];
  const upper: MathJsonExpression = [
    'Divide',
    ['Subtract', ['Sqrt', 6], ['Sqrt', 2]],
    4,
  ];
  const expr = ce.box(integral(['Square', 'x'], ['Limits', 'x', lower, upper]));
  expect(expr.evaluate().is(0)).toBe(true);
});

test('a list argument and a list bound of different lengths, under N()', () => {
  const ce = new ComputeEngine();
  const body: MathJsonExpression = ['Multiply', 'p', 'x', ['Random']];
  const limit: MathJsonExpression = ['Limits', 'x', 0, ['List', 1, 2]];
  ce.box(['Assign', 'f', ['Function', integral(body, limit), 'p']]).evaluate();
  expect(ce.box(['f', ['List', 1, 2, 3]]).N().json).toEqual([
    'Error',
    "'incompatible-dimensions'",
    "'3 vs 2'",
  ]);
});

test('an integration provider that throws an error is not used', () => {
  const ce = new ComputeEngine();
  let calls = 0;
  ce._integrationProvider = () => {
    calls += 1;
    throw new Error('no rule');
  };
  const expr = ce.box(integral(['Square', 'x'], ['Limits', 'x', 0, 1]));
  expect(expr.evaluate().json).toEqual(['Rational', 1, 3]);
  expect(calls).toBeGreaterThan(0);
});

describe('equal bounds of a limit next to a list bound of another one', () => {
  const over = (
    x: MathJsonExpression[],
    y: MathJsonExpression[]
  ): MathJsonExpression => [
    'Integrate',
    ['Function', 1, 'x', 'y'],
    ['Limits', 'x', ...x],
    ['Limits', 'y', ...y],
  ];
  const list: MathJsonExpression = ['List', 1, 2];
  const three: MathJsonExpression = ['List', 1, 2, 3];

  test.each<[string, MathJsonExpression]>([
    ['the last limit has the list', over([0, 0], [0, list])],
    ['the first limit has the list', over([0, list], [3, 3])],
    ['the equal bounds are lists', over([list, list], [0, list])],
  ])('one zero for each element: %s', (_, json) => {
    const expr = new ComputeEngine().box(json);
    for (const value of [expr.evaluate(), expr.N()]) {
      expect(value.operator).toBe('List');
      expect([...value.each()].map((x) => x.re)).toEqual([0, 0]);
    }
  });

  test('the integrand has a parameter with no value', () => {
    const expr = new ComputeEngine().box([
      'Integrate',
      ['Function', ['Multiply', 'a', 'x'], 'x', 'y'],
      ['Limits', 'x', list, list],
      ['Limits', 'y', 0, list],
    ]);
    for (const value of [expr.evaluate(), expr.N()])
      expect(value.json).toEqual(['List', 0, 0]);
  });

  test('lists of different lengths are an error', () => {
    const expr = new ComputeEngine().box(over([three, three], [0, list]));
    for (const value of [expr.evaluate(), expr.N()])
      expect(value.operator).toBe('Error');
  });
});

// `NDSolve` makes the integral canonical, so each spelling of the limits binds
// the same variables.
describe('a double integral in the equation of NDSolve', () => {
  const first: MathJsonExpression = ['Tuple', 's', 0, 1];
  const second: MathJsonExpression = ['Tuple', 'u', 0, 's'];
  test.each<[string, MathJsonExpression[]]>([
    [
      'two Limits',
      [
        ['Limits', 's', 0, 1],
        ['Limits', 'u', 0, 's'],
      ],
    ],
    ['two tuples', [first, second]],
    ['a Limits and a tuple', [['Limits', 's', 0, 1], second]],
    ['names and bounds', ['s', 0, 1, 'u', 0, 's']],
  ])('an inner bound is the outer variable: %s', (_, limits) => {
    for (const value of [undefined, 5]) {
      const ce = new ComputeEngine();
      if (value !== undefined) ce.assign('s', value);
      const rate: MathJsonExpression = [
        'Integrate',
        ['Multiply', 's', 'u'],
        ...limits,
      ];
      const solution = ce
        .box([
          'NDSolve',
          ['Equal', ['D', ['y', 't'], 't'], rate],
          'y',
          ['Tuple', 't', 0, 1],
          1,
          1,
        ])
        .evaluate();
      const [, last] = [...solution.each()].map((point) =>
        [...point.each()].map((x) => x.re)
      );
      expect(last[1]).toBeCloseTo(1 + 1 / 8, 8);
    }
  });
});

test('a bound that is an integral of a polynomial of high degree', () => {
  // The closed form of the bound is not kept, which must not stop the outer
  // integral.
  const ce = new ComputeEngine();
  const value = ce
    .parse('\\int_0^{\\int_1^2 t^{12}e^{-t}dt} x^2 dx')
    .evaluate();
  expect(value.operator).not.toBe('Integrate');
});

// CE-4948: the inner integral that is written back was a function of the
// variables of all the limits, and the numeric method declines a parameter that
// no limit names.
describe('the integral that is written back is a function of its own variable', () => {
  const yy = ['Power', 'y', 'y'];
  const real = (name: string) => ['Typed', name, { str: 'real' }];
  test.each([
    ['two parameters', ['Function', yy, 'x', 'y'], 'x', 0.380396],
    [
      'parameters in the other order',
      ['Function', yy, 'y', 'x'],
      'x',
      0.380396,
    ],
    ['typed parameters', ['Function', yy, real('x'), real('y')], 'x', 0.380396],
    ['a formula', yy, 'x', 0.380396],
    ['constant bounds', ['Function', yy, 'x', 'y'], 1, 0.783431],
    [
      'an integrand with both variables',
      ['Function', ['Multiply', 'x', yy], 'x', 'y'],
      1,
      0.391715,
    ],
  ])('%s', (_, integrand, upper, expected) => {
    for (const x of [undefined, 5]) {
      const ce = new ComputeEngine();
      if (x !== undefined) ce.assign('x', x);
      const value = ce
        .expr([
          'Integrate',
          integrand,
          ['Limits', 'x', 0, 1],
          ['Limits', 'y', 0, upper],
        ] as any)
        .evaluate();
      expect(value.operator).toBe('Integrate');
      expect(value.N().re).toBeCloseTo(expected as number, 4);
    }
  });
});

test('a parameter that no limit names stays a parameter of the integral', () => {
  const ce = new ComputeEngine();
  ce.assign('q', 5);
  const expr = ce.expr([
    'Integrate',
    ['Function', ['Power', ['Add', 'x', 'q'], 'x'], 'x', 'q'],
    ['Limits', 'x', 0, 1],
  ]);
  expect(expr.N().operator).toBe('Integrate');
  expect(expr.evaluate().N().operator).toBe('Integrate');
});
