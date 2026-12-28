import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { parseEpsil } from '../../../src/epsil';
import { resolveLibraryNames } from '../../../src/epsil/resolve-library-names';
import {
  exampleSource,
  librarySections,
} from '../../../scripts/library-docs-shared';

// The contract of `evaluate()` and `N()` ("What `.N()` promises" in
// `ARCHITECTURE.md`). Each `describe` is one sentence of it:
//
// 1. `evaluate()` computes exactly.
// 2. `N(Evaluate(x))` is `x.evaluate().N()`: exact, with only the result rounded.
// 3. `N(x)` computes numerically, and may round intermediate values.
// 4. `N(x)` reads exactly an operand written in the call of a function that
//    jumps, and a small argument of a user function.
// 5. `N(x)` does not change what `evaluate()` gives later.
// 6. An effect runs once.
//
// A test of a value that `N()` alone is free to round belongs in the group 3,
// with each allowed value. A test that needs one exact value uses
// `N(Evaluate(x))`.

type Json = MathJsonExpression;

const R = (n: number, d: number): Json => ['Rational', n, d];
const fn = (body: Json, ...params: string[]): Json => [
  'Function',
  body,
  ...params,
];

/** `(25! − 1)/24!`: just below 25, and 25 when it is rounded. */
const BELOW_25: Json = [
  'Divide',
  ['Subtract', ['Factorial', 25], 1],
  ['Factorial', 24],
];

const PRECISIONS = ['machine', 21, 50] as const;
type Precision = (typeof PRECISIONS)[number];

function engine(
  precision: Precision = 21,
  functions: Record<string, Json> = {}
): ComputeEngine {
  const ce = new ComputeEngine();
  ce.precision = precision;
  for (const [name, f] of Object.entries(functions)) ce.assign(name, ce.box(f));
  return ce;
}

/** The value of `expr` by each request, each one in its own engine. */
async function values(make: () => ComputeEngine, expr: Json) {
  const value = async (
    f: (x: Expression) => Expression | Promise<Expression>
  ): Promise<string> => (await f(make().box(expr))).toString();
  return {
    evaluate: await value((x) => x.evaluate()),
    n: await value((x) => x.N()),
    nAsync: await value((x) => x.evaluateAsync({ numericApproximation: true })),
    evaluateThenN: await value((x) => x.evaluate().N()),
    nOfEvaluate: await value((x) =>
      x.engine.box(['N', ['Evaluate', expr]]).evaluate()
    ),
  };
}

/** `g(x) = x/2` and `f(x) = Floor(3x)`: `f(g(2/3))` is 1. */
const NESTED = {
  g: fn(['Divide', 'x', 2], 'x'),
  f: fn(['Floor', ['Multiply', 3, 'x']], 'x'),
};

/** A function of several statements, with a local and a loop. */
const LOOP: Json = fn(
  [
    'Block',
    ['Declare', 's'],
    ['Assign', 's', 0],
    [
      'Loop',
      ['Assign', 's', ['Add', 's', 'x']],
      ['Element', 'i', ['Range', 1, 3]],
    ],
    ['Floor', 's'],
  ],
  'x'
);

describe('1. evaluate() computes exactly', () => {
  test.each([
    [['Add', R(1, 3), R(1, 6)], '1/2'],
    [['Ln', 2], 'ln(2)'],
    [['Multiply', ['Sqrt', 2], ['Sqrt', 2]], '2'],
    [['Sin', ['Divide', 'Pi', 6]], '1/2'],
    [['Less', BELOW_25, 25], 'True'],
    [['Floor', BELOW_25], '24'],
    [['List', R(1, 3), 'Pi'], '[1/3,pi]'],
  ] as [Json, string][])('%j is %s', (expr, expected) => {
    for (const precision of PRECISIONS)
      expect(engine(precision).box(expr).evaluate().toString()).toBe(expected);
  });

  test('a float makes the values that depend on it floats', () => {
    const x = engine()
      .box(['List', ['Sin', 0.5], ['Sin', 1]])
      .evaluate();
    expect(x.toString()).toMatch(/^\[0\.479425538604\d*,sin\(1\)\]$/);
  });
});

describe('2. N(Evaluate(x)) is x.evaluate().N()', () => {
  test.each(PRECISIONS)('at precision %s', async (precision) => {
    const cases: [Record<string, Json>, Json, string][] = [
      [NESTED, ['f', ['g', R(2, 3)]], '1'],
      [{ f: LOOP }, ['f', R(1, 3)], '1'],
      [{}, ['Floor', BELOW_25], '24'],
      [{}, ['Less', BELOW_25, 25], 'True'],
      [{}, ['Ordering', ['List', 25, BELOW_25]], '[2,1]'],
      [{}, ['Same', BELOW_25, 25], 'False'],
      [{}, ['Length', ['Set', BELOW_25, 25]], '2'],
      [{}, ['Sign', ['Subtract', ['Tanh', 100], 1]], '-1'],
    ];
    for (const [functions, expr, expected] of cases) {
      const v = await values(() => engine(precision, functions), expr);
      expect([expr, v.evaluate, v.evaluateThenN, v.nOfEvaluate]).toEqual([
        expr,
        expected,
        expected,
        expected,
      ]);
    }
  });

  test('the result is rounded', () => {
    const ce = engine();
    expect(
      ce
        .box(['N', ['Evaluate', ['Add', R(1, 3), R(1, 3)]]])
        .evaluate()
        .toString()
    ).toBe('0.666666666666666666667');
  });
});

describe('3. N(x) computes numerically, and may round intermediate values', () => {
  test('a value that does not jump is the same, up to rounding', () => {
    const smooth: Json[] = [
      ['f', ['g', R(2, 3)]],
      ['Sum', ['Divide', 1, ['Power', 'k', 2]], ['Limits', 'k', 1, 50]],
      ['Sin', ['Sqrt', ['Add', R(1, 3), 'Pi']]],
    ];
    const functions = { ...NESTED, f: fn(['Exp', ['Multiply', 3, 'x']], 'x') };
    for (const precision of [21, 50] as const)
      for (const expr of smooth) {
        const n = engine(precision, functions).box(expr).N();
        const exact = engine(precision, functions).box(expr).evaluate().N();
        const error = n.sub(exact).div(exact).N().re;
        expect(Math.abs(error)).toBeLessThan(10 ** (3 - precision));
      }
  });

  // The value of a call is a float when it is an argument. A test must not ask
  // for one of the two values: `N(Evaluate(x))` does.
  test('a jump after a rounded value can go to either side', async () => {
    const v = await values(() => engine(21, NESTED), ['f', ['g', R(2, 3)]]);
    expect(['0', '1']).toContain(v.n);
    expect(['0', '1']).toContain(v.nAsync);
  });

  // A `Filter` keeps the exact elements, and the searched value is a float.
  const LESS_5: Json = fn(['Less', 'k', 5], 'k');
  const SELECTED: Json = ['Filter', ['List', R(1, 3), 2], LESS_5];
  test.each([
    [['Element', R(1, 3), SELECTED], 'True'],
    [['NotElement', R(1, 3), SELECTED], 'False'],
    [['Contains', SELECTED, R(1, 3)], 'True'],
    [['Element', R(1, 3), ['Reverse', SELECTED]], 'True'],
    [['Element', R(1, 3), ['Filter', ['Set', R(1, 3), 2], LESS_5]], 'True'],
    [['Element', R(20, 3), ['Filter', ['List', R(20, 3)], LESS_5]], 'False'],
    [['If', ['Element', R(1, 3), SELECTED], 1, 2], '1'],
    [['IndexOf', SELECTED, R(1, 3)], '1'],
    [['Count', SELECTED, R(1, 3)], '1'],
  ] as [Json, string][])(
    'a fraction is found in a filtered collection: %j',
    async (expr, expected) => {
      const v = await values(() => engine(), expr);
      expect([v.evaluate, v.n, v.nAsync]).toEqual(Array(3).fill(expected));
    }
  );

  // `1 + 10⁻³⁰` is 1 at 21 digits.
  const NEAR_1: Json = ['Add', 1, ['Power', 10, -30]];
  test.each([
    [['Element', NEAR_1, ['Set', 1, 2]], 'False'],
    [['NotElement', NEAR_1, ['List', 1, 2]], 'True'],
    [['Contains', ['List', 1, 2], NEAR_1], 'False'],
    [['IndexOf', ['List', 2, 1], NEAR_1], '0'],
    [['Count', ['List', 1, 1], NEAR_1], '0'],
    [['Less', ['List', 1], NEAR_1], '[True]'],
    [['Equal', ['List', 1], NEAR_1], '[False]'],
    [['Same', NEAR_1, 1], 'False'],
    [['Ordering', ['List', NEAR_1, 1]], '[2,1]'],
  ] as [Json, string][])(
    'N(Evaluate(x)) compares the exact values: %j',
    async (expr, exact) => {
      const v = await values(() => engine(), expr);
      expect([v.evaluate, v.evaluateThenN, v.nOfEvaluate]).toEqual([
        exact,
        exact,
        exact,
      ]);
    }
  );

  test.each([
    ['Simplify', ['Simplify', ['Add', ['Sqrt', 2], ['Sqrt', 3]]], '3.146'],
    ['Expand', ['Expand', ['Power', ['Add', 1, ['Sqrt', 2]], 2]], '5.828'],
    ['Factor', ['Factor', ['Multiply', 'Pi', R(1, 3)]], '1.047'],
    ['Solve', ['Solve', ['Equal', ['Power', 'x', 2], 2], 'x'], '[1.414'],
    ['ReplaceAll', ['ReplaceAll', ['Sin', 'x'], ['Rule', 'x', 2]], '0.909'],
  ] as [string, Json, string][])(
    'the value of an exact rewrite is approximated: %s',
    async (_name, expr, digits) => {
      const { n, nAsync, evaluateThenN } = await values(() => engine(), expr);
      expect(n.startsWith(digits)).toBe(true);
      expect([nAsync, evaluateThenN]).toEqual([n, n]);
    }
  );

  const monic: Json = ['Add', ['Power', 'x', 2], ['Multiply', 'Pi', 'x'], 1];
  const divisor: Json = ['Add', ['Multiply', 3, 'x'], 1];
  test.each([
    ['PolynomialRoots', ['Subtract', ['Power', 'x', 2], 2], 'x'],
    ['Discriminant', monic, 'x'],
    ['CoefficientList', monic, 'x'],
    ['PolynomialQuotient', monic, divisor, 'x'],
    ['PolynomialRemainder', monic, divisor, 'x'],
    ['Resultant', monic, divisor, 'x'],
    [
      'PolynomialGCD',
      ['Subtract', ['Power', 'x', 2], R(1, 9)],
      ['Subtract', 'x', R(1, 3)],
      'x',
    ],
    ['Polynomial', ['List', R(1, 3), 'Pi'], 'x'],
  ] as [string, ...Json[]][])(
    'the value of a polynomial operator is approximated: %s',
    async (...expr) => {
      const v = await values(() => engine(), expr as Json);
      expect(v.n).not.toBe(v.evaluate);
      expect([v.n, v.nAsync]).toEqual([v.evaluateThenN, v.evaluateThenN]);
    }
  );

  test('the approximation of a rewrite awaits an asynchronous function', async () => {
    const make = () => {
      const ce = engine();
      ce.declare('later', {
        signature: '(number) -> number',
        evaluateAsync: async ([x], { numericApproximation }) =>
          numericApproximation ? x.add(0.5) : undefined,
      });
      return ce;
    };
    for (const expr of [
      ['Simplify', ['later', 2]],
      ['ReplaceAll', ['later', 'x'], ['Rule', 'x', 2]],
    ] as Json[])
      expect([expr, (await values(make, expr)).nAsync]).toEqual([expr, '2.5']);
  });

  test('a loop whose exact value doubles in size at each step finishes', () => {
    const next: Json = ['Multiply', 4, 'z', ['Subtract', 1, 'z']];
    const f = fn(
      [
        'Block',
        ['Declare', 'z'],
        ['Assign', 'z', 'x'],
        ['Loop', ['Assign', 'z', next], ['Element', 'i', ['Range', 1, 60]]],
        'z',
      ],
      'x'
    );
    const z = engine(21, { f })
      .box(['f', R(1, 3)])
      .N().re;
    expect(z).toBeGreaterThanOrEqual(0);
    expect(z).toBeLessThanOrEqual(1);
  });
});

describe('4. N(x) reads some operands exactly', () => {
  test.each([
    ['Floor', ['Floor', BELOW_25], '24'],
    ['Ceil', ['Ceil', ['Negate', BELOW_25]], '-24'],
    ['Sign', ['Sign', ['Subtract', BELOW_25, 25]], '-1'],
    ['Less', ['Less', BELOW_25, 25], 'True'],
    ['Equal', ['Equal', BELOW_25, 25], 'False'],
    ['Floor of a list', ['Floor', ['Divide', ['Range', 1, 3], 3]], '[0,0,1]'],
    ['an integer parameter', ['DigitSum', ['Power', 2, 1000]], '1366'],
    [
      'a rational parameter',
      ['FactorInteger', R(12, 35)],
      '[(2, 2),(3, 1),(5, -1),(7, -1)]',
    ],
    [
      'a list of rationals',
      ['IsSquareFree', ['List', R(6, 35), 4]],
      '[True,False]',
    ],
  ] as [string, Json, string][])(
    'an operand written in the call: %s',
    async (_name, expr, expected) => {
      for (const precision of PRECISIONS) {
        const v = await values(() => engine(precision), expr);
        expect(v).toEqual({
          evaluate: expected,
          n: expected,
          nAsync: expected,
          evaluateThenN: expected,
          nOfEvaluate: expected,
        });
      }
    }
  );

  test.each([
    ['a scalar', '(rational) -> number', [R(1, 4)], '1.25'],
    [
      'a list that maps',
      '(broadcastable<rational>) -> number',
      [['List', R(1, 4), R(5, 4)]],
      '[1.25,2.25]',
    ],
    [
      'a scalar beside a list',
      '(broadcastable<integer>, rational) -> number',
      [['List', 1, 2], R(1, 4)],
      '[1.25,2.25]',
    ],
  ] as [string, string, Json[], string][])(
    'a rational parameter of a user function: %s',
    async (_name, signature, args, expected) => {
      const make = () => {
        const ce = engine();
        ce.declare('h', signature);
        ce.assign(
          'h',
          ce.box(
            args.length === 1
              ? fn(['Add', 'a', 1], 'a')
              : fn(['Add', 'a', 'b'], 'a', 'b')
          )
        );
        return ce;
      };
      const v = await values(make, ['h', ...args] as Json);
      expect([v.n, v.nAsync, v.evaluateThenN]).toEqual([
        expected,
        expected,
        expected,
      ]);
    }
  );

  test.each([
    ['a number', ['Floor', ['Multiply', 3, 'x']], R(1, 3), '1'],
    [
      'a list',
      ['Sum', ['Floor', ['Multiply', 3, 'x']]],
      ['List', R(1, 3), R(2, 3), 1],
      '6',
    ],
    [
      'a tuple',
      ['Floor', ['Multiply', 3, ['At', 'x', 1]]],
      ['Tuple', R(1, 3), 2],
      '1',
    ],
    [
      'a local',
      [
        'Block',
        ['Declare', 'y'],
        ['Assign', 'y', 'x'],
        ['Floor', ['Multiply', 3, 'y']],
      ],
      R(1, 3),
      '1',
    ],
  ] as [string, Json, Json, string][])(
    'a small argument of a user function: %s',
    async (_name, body, argument, expected) => {
      for (const precision of PRECISIONS) {
        const v = await values(
          () => engine(precision, { f: fn(body, 'x') }),
          ['f', argument]
        );
        expect([v.evaluate, v.n, v.nAsync]).toEqual([
          expected,
          expected,
          expected,
        ]);
      }
    }
  );
});

describe('5. N(x) does not change what evaluate() gives later', () => {
  test('a call of a user function', () => {
    const call: Json = ['f', ['g', R(2, 3)]];
    const ce = engine(21, { ...NESTED, f: fn(['Add', 'x', 'x'], 'x') });
    ce.box(call).N();
    expect(ce.box(call).evaluate().toString()).toBe('2/3');
  });

  test('a variable', () => {
    const ce = engine();
    ce.assign('v', ce.box(R(1, 3)));
    expect(ce.box('v').N().toString()).toBe('0.333333333333333333333');
    expect(ce.box('v').evaluate().toString()).toBe('1/3');
  });
});

describe('6. an effect runs once', () => {
  // The operand is not evaluated again after the later operand assigned what it
  // reads: `x` is 3, then 99.
  test.each([
    [['Power', 'x', 2], '9'],
    [['Mod', ['Multiply', 'x', 7], 5], '1'],
    [['Less', ['f', 'x'], 50], 'True'],
    [['Equal', ['List', ['f', 'x']], ['List', 3]], 'True'],
    [['IndexOf', ['List', 7, ['f', 'x']], 3], '2'],
    [['Element', ['f', 'x'], ['Set', 3]], 'True'],
  ] as [[string, Json, Json], string][])(
    'a later operand assigns what an earlier one reads: %j',
    async ([operator, first, last], expected) => {
      const v = await values(
        () => engine(21, { x: 3, f: fn('p', 'p') }),
        [
          operator,
          first,
          [
            'Block',
            ['Assign', 'x', 99],
            ['Assign', 'f', fn(['Add', 'p', 50], 'p')],
            last,
          ],
        ]
      );
      expect([v.evaluate, v.n, v.nAsync]).toEqual(Array(3).fill(expected));
    }
  );

  test.each([
    ['N()', (x) => x.N()],
    ['evaluate()', (x) => x.evaluate()],
    ['N(Evaluate())', (x) => x.engine.box(['N', ['Evaluate', x]]).evaluate()],
  ] as [string, (x: Expression) => Expression][])('%s', (_name, run) => {
    // Near a jump, so that the operand is a candidate for a second reading
    const ce = engine();
    ce.assign('c', 0);
    const operand: Json = ['Block', ['Assign', 'c', ['Add', 'c', 1]], BELOW_25];
    run(ce.box(['Floor', operand]));
    expect(ce.box('c').evaluate().toString()).toBe('1');
  });
});

/** The operators whose value is a machine number by definition, or is made from
 * one, also under `evaluate()`: the numeric methods, the colors, the units whose
 * factor has a finite decimal form, and evenly spaced numbers. */
const NUMERIC_BY_DEFINITION =
  /^(N[A-Z]|NumericApproximation|FindRoot|FindFit|As(Rgb|Hsv|Hsl|Oklab|Oklch)|Color|ContrastingColor|Hsv|Mandelbrot|Julia|Quantity|UnitConvert|UnitSimplify|Linspace|Histogram)/;

/** The examples whose `N()` has another form than `evaluate().N()`, and why. */
const OTHER_FORM: Record<string, string> = {
  'Latex(Sqrt(x) / 2)': 'the text of the approximated operand',
  '[Exp(1), Exp(Ln(x)), N(Exp(2))]': '2.718…^ln(x) in place of x',
  'Integrate(Sin(x), (x, 0, Pi))': 'an estimate with its error',
  'Binomial(n, 2)': 'not expanded',
};

// The elements of a lazy collection are compared, not its form.
const EXACT = { materialization: true };
const NUMERIC = { materialization: true, numericApproximation: true };

const isNumberLiteral = (x: Expression): boolean =>
  (x as { numericValue?: unknown }).numericValue != null;
const operands = (x: Expression): ReadonlyArray<Expression> =>
  (x as { ops?: ReadonlyArray<Expression> | null }).ops ?? [];

function hasFiniteFloat(x: Expression): boolean {
  if (isNumberLiteral(x))
    return (
      (x as { isExact?: boolean }).isExact === false && Number.isFinite(x.re)
    );
  return operands(x).some(hasFiniteFloat);
}

function isClose(a: Expression, b: Expression): boolean {
  if (isNumberLiteral(a) && isNumberLiteral(b)) {
    const close = (x: number, y: number) =>
      Object.is(x, y) ||
      x === y ||
      Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
    return close(a.re, b.re) && close(a.im, b.im);
  }
  const [xs, ys] = [operands(a), operands(b)];
  if (xs.length === 0 && ys.length === 0) return a.toString() === b.toString();
  return (
    a.operator === b.operator &&
    xs.length === ys.length &&
    xs.every((x, i) => isClose(x, ys[i]))
  );
}

describe('the documented examples of every library operator', () => {
  const ce = new ComputeEngine();
  const examples: [name: string, source: string, json: Json][] = [];
  for (const { rows } of librarySections(ce))
    for (const row of rows)
      for (const example of row.examples) {
        const source = exampleSource(example);
        const [ast, diagnostics] = parseEpsil(source);
        if (diagnostics.some((d) => d.severity === 'error')) continue;
        const json = resolveLibraryNames(ast, source, ce) as Json;
        // A random draw, a time and an error have no value to compare. The value
        // of `StringMatch` holds a range, which prints in two forms.
        if (
          /Random|Now|Today|Shuffle|Sample|Timing|Error\(|StringMatch/.test(
            source
          )
        )
          continue;
        if (ce.box(json).isPure) examples.push([row.entry.id, source, json]);
      }

  const failures = {
    hasFloat: [] as string[],
    nOfEvaluate: [] as string[],
    n: [] as string[],
    evaluateAfterN: [] as string[],
  };

  beforeAll(async () => {
    let count = 0;
    for (const [name, source, json] of examples) {
      // An engine is freed only when the event loop has a turn.
      if (++count % 5 === 0) await new Promise((done) => setImmediate(done));
      const label = `${name}: ${source}`;
      const exactFirst = new ComputeEngine();
      const value = exactFirst.box(json).evaluate(EXACT);
      const rounded = value.evaluate(NUMERIC);
      const nOfEvaluate = exactFirst
        .box(['N', ['Evaluate', json]])
        .evaluate(EXACT);
      const numericFirst = new ComputeEngine();
      const n = numericFirst.box(json).evaluate(NUMERIC);
      const later = numericFirst.box(json).evaluate(EXACT);

      if (
        !NUMERIC_BY_DEFINITION.test(name) &&
        !/\d\.\d|\bN\(/.test(source) &&
        hasFiniteFloat(value)
      )
        failures.hasFloat.push(label);
      if (!isClose(nOfEvaluate, rounded)) failures.nOfEvaluate.push(label);
      if (!(source in OTHER_FORM) && !isClose(n, rounded))
        failures.n.push(label);
      if (later.toString() !== value.toString())
        failures.evaluateAfterN.push(label);
    }
  }, 120_000);

  test('there are examples', () => {
    expect(examples.length).toBeGreaterThan(800);
  });

  test('evaluate() of an exact expression has no float', () => {
    expect(failures.hasFloat).toEqual([]);
  });

  test('N(Evaluate(x)) is x.evaluate().N()', () => {
    expect(failures.nOfEvaluate).toEqual([]);
  });

  test('N(x) is x.evaluate().N(), up to rounding', () => {
    expect(failures.n).toEqual([]);
  });

  test('N(x) does not change what evaluate() gives later', () => {
    expect(failures.evaluateAfterN).toEqual([]);
  });
});
