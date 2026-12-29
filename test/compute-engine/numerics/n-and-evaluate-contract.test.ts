import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { executeEpsil, parseEpsil } from '../../../src/epsil';
import { resolveLibraryNames } from '../../../src/epsil/resolve-library-names';
import {
  exampleSource,
  librarySections,
} from '../../../scripts/library-docs-shared';

// The rules of `evaluate()` and `N()`, from "What `.N()` promises" in
// `ARCHITECTURE.md`. Each `describe` is one rule, and its tests cross the rule
// with the functions and with the ways to pass an operand.
//
// These tests are derived from the rules, not from the implementation or from
// past issues. When one fails, the implementation is wrong, or the rule must
// change in `ARCHITECTURE.md` first. A new test belongs here only when it checks
// a sentence of the rules. Where `N()` may round, a test accepts each allowed
// value, and a test that needs the exact value uses `N(Evaluate(x))`.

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
  definitions: Record<string, Json> = {}
): ComputeEngine {
  const ce = new ComputeEngine();
  ce.precision = precision;
  for (const [name, x] of Object.entries(definitions))
    ce.assign(name, ce.box(x));
  return ce;
}

/** Each route that computes numerically, and each one that computes exactly
 * and rounds only the result. */
const NUMERIC_ROUTES: Record<
  string,
  (x: Expression) => Expression | Promise<Expression>
> = {
  'N()': (x) => x.N(),
  'evaluateAsync': (x) => x.evaluateAsync({ numericApproximation: true }),
  'the operator N': (x) => x.engine.box(['N', x.json]).evaluate(),
};
const ROUNDED_ROUTES: typeof NUMERIC_ROUTES = {
  'evaluate().N()': (x) => x.evaluate().N(),
  'N(Evaluate(x))': (x) => x.engine.box(['N', ['Evaluate', x.json]]).evaluate(),
  'evaluateAsync, then N()': async (x) => (await x.evaluateAsync()).N(),
};

/** The value of `expr` by each route, each one in its own engine. */
async function byRoute(
  routes: typeof NUMERIC_ROUTES,
  make: () => ComputeEngine,
  expr: Json
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const [name, run] of Object.entries(routes))
    result[name] = (await run(make().box(expr))).toString();
  return result;
}

const all = (
  routes: typeof NUMERIC_ROUTES,
  value: string
): Record<string, string> =>
  Object.fromEntries(Object.keys(routes).map((name) => [name, value]));

/** The functions that jump, each one at an operand beside its jump: the exact
 * value, and the value on the other side of the jump. */
const JUMPS: [name: string, (p: Json) => Json, exact: string, other: string][] =
  [
    ['Floor', (p) => ['Floor', p], '24', '25'],
    ['Ceil', (p) => ['Ceil', ['Negate', p]], '-24', '-25'],
    ['Truncate', (p) => ['Truncate', p], '24', '25'],
    ['Round', (p) => ['Round', ['Subtract', p, R(1, 2)]], '24', '25'],
    ['Sign', (p) => ['Sign', ['Subtract', p, 25]], '-1', '0'],
    ['Heaviside', (p) => ['Heaviside', ['Subtract', p, 25]], '0', '0.5'],
    ['Less', (p) => ['Less', p, 25], 'True', 'False'],
    ['LessEqual', (p) => ['LessEqual', 25, p], 'False', 'True'],
    ['Greater', (p) => ['Greater', 25, p], 'True', 'False'],
    ['GreaterEqual', (p) => ['GreaterEqual', p, 25], 'False', 'True'],
    ['Equal', (p) => ['Equal', p, 25], 'False', 'True'],
    ['NotEqual', (p) => ['NotEqual', p, 25], 'True', 'False'],
  ];

const POSITIVE = fn(['Greater', 'k', 0], 'k');

/** The ways to pass the operand `p` to a function, other than to write it in
 * the call. */
const PASSED: [name: string, (p: Json) => Json][] = [
  ['the value of a function', (p) => ['id', ['id', p]]],
  ['an element of a list', (p) => ['At', ['List', 1, p], 2]],
  ['the last of a sorted list', (p) => ['Last', ['Sort', ['List', p, 1]]]],
  [
    'the last of a filter',
    (p) => ['Last', ['Filter', ['List', 1, p], POSITIVE]],
  ],
  ['the first of a map', (p) => ['First', ['Map', 'id', ['List', p, 1]]]],
  ['a reduction', (p) => ['Reduce', ['List', p, 1], 'Max', 0]],
  ['a branch', (p) => ['If', ['Less', 0, 1], p, 0]],
  [
    'a local variable',
    (p) => ['Block', ['Declare', 'y'], ['Assign', 'y', p], 'y'],
  ],
];
const withId = (precision: Precision) => () =>
  engine(precision, { id: fn('k', 'k') });

describe('evaluate() computes exactly', () => {
  test.each([
    [['Add', R(1, 3), R(1, 6)], '1/2'],
    [['Sqrt', 8], '2sqrt(2)'],
    [['Sin', 1], 'sin(1)'],
    [['Sum', ['Divide', 1, 'k'], ['Tuple', 'k', 1, 4]], '25/12'],
    [['Sort', ['List', R(1, 2), R(1, 3)]], '[1/3,1/2]'],
  ] as [Json, string][])('%j is %s', (expr, expected) => {
    for (const precision of PRECISIONS)
      expect(engine(precision).box(expr).evaluate().toString()).toBe(expected);
  });

  test('a value that depends on a float is a float', () => {
    const v = engine()
      .box(['Add', R(1, 2), 0.25])
      .evaluate();
    expect([v.toString(), v.isExact]).toEqual(['0.75', false]);
  });
});

describe('evaluate().N() and N(Evaluate(x)) compute exactly, and round only the result', () => {
  const ways: typeof PASSED = [['written in the call', (p) => p], ...PASSED];
  test.each(ways)('a jump at an operand that is %s', async (_way, pass) => {
    for (const precision of PRECISIONS)
      for (const [name, jump, exact] of JUMPS) {
        const v = await byRoute(
          ROUNDED_ROUTES,
          withId(precision),
          jump(pass(BELOW_25))
        );
        expect({ name, precision, ...v }).toEqual({
          name,
          precision,
          ...all(ROUNDED_ROUTES, exact),
        });
      }
  });

  test('a search and a comparison with a list', async () => {
    for (const [expr, expected] of [
      [['Element', BELOW_25, ['Set', 25]], 'False'],
      [['Contains', ['List', 25], BELOW_25], 'False'],
      [['IndexOf', ['List', 25, BELOW_25], BELOW_25], '2'],
      [['Count', ['List', 25, BELOW_25], 25], '1'],
      [['Equal', ['List', 25, 1], BELOW_25], '[False,False]'],
    ] as [Json, string][])
      expect(await byRoute(ROUNDED_ROUTES, () => engine(), expr)).toEqual(
        all(ROUNDED_ROUTES, expected)
      );
  });
});

describe('N(x) computes numerically', () => {
  // `Sqrt` is continuous: its value is the same up to rounding, whatever the
  // way to pass its operand.
  test.each(PASSED)(
    'a continuous function of an operand that is %s',
    async (_way, pass) => {
      for (const precision of PRECISIONS)
        for (const run of Object.values(NUMERIC_ROUTES)) {
          const v = await run(
            withId(precision)().box(['Sqrt', pass(BELOW_25)])
          );
          expect(v.re).toBeCloseTo(5, 12);
          expect(v.isExact).toBe(false);
        }
    }
  );

  // The value of the operand can be rounded before the function reads it, so
  // both sides of the jump are allowed, and no other value.
  test.each(PASSED)(
    'a jump at an operand that is %s can go to either side',
    async (_way, pass) => {
      for (const precision of PRECISIONS)
        for (const [name, jump, exact, other] of JUMPS)
          for (const v of Object.values(
            await byRoute(
              NUMERIC_ROUTES,
              withId(precision),
              jump(pass(BELOW_25))
            )
          ))
            expect([
              [name, exact],
              [name, other],
            ]).toContainEqual([name, v]);
    }
  );

  test.each([
    ['a sorted list', ['Sort', ['List', R(1, 2), R(1, 3)]]],
    ['a filter', ['Filter', ['List', R(1, 3), R(1, 2)], POSITIVE]],
    [
      'a view of a filter',
      ['Reverse', ['Filter', ['List', R(1, 2), R(1, 3)], POSITIVE]],
    ],
    ['a map', ['Map', fn(['Divide', 'k', 6], 'k'), ['List', 2, 3]]],
    // CE-5396
    ['a scan', ['Scan', ['List', R(1, 3), R(1, 6)], 'Add']],
    ['differences', ['Differences', ['List', 0, R(1, 3), 1]]],
    ['an iteration', ['Take', ['Iterate', fn(['Divide', 'k', 3], 'k'), 1], 3]],
    ['a list with a number', ['Divide', ['List', 2, 3], 6]],
    ['solve', ['Solve', ['Equal', ['Multiply', 6, 'z'], 2], 'z']],
    ['simplify', ['Simplify', ['Divide', 2, 6]]],
  ] as [string, Json][])(
    'the value of %s is approximated',
    async (_name, expr) => {
      for (const run of Object.values(NUMERIC_ROUTES)) {
        const v = (await run(engine().box(expr))).evaluate({
          materialization: true,
        });
        const elements = v.isCollection ? [...v.each()] : [v];
        expect(elements[0].re).toBeCloseTo(1 / 3, 12);
        expect(elements.map((x) => x.isExact)).not.toContain(true);
      }
    }
  );

  // The elements and the callback are computed in the same way, so a float has
  // the same digits in both.
  test('a callback that computes its source again finds its elements', async () => {
    const d: Json = ['d', -0.8];
    const cell = (k: number): Json => [
      'Square',
      ['Subtract', 'y', ['Divide', ['Add', k, ['Sin', k]], 4]],
    ];
    const isMin = fn(['Equal', 'w', ['Min', d]], 'w');
    for (const precision of PRECISIONS)
      for (const source of [d, ['Sort', d]] as Json[])
        for (const [expr, count] of [
          ['Filter', ['Length', ['Filter', source, isMin]]],
          [
            'Comprehension',
            [
              'Length',
              [
                'Comprehension',
                'w',
                ['Element', 'w', ['Filter', source, isMin]],
              ],
            ],
          ],
          [
            'Map',
            [
              'Sum',
              [
                'Map',
                fn(['If', ['Equal', 'w', ['Min', d]], 1, 0], 'w'),
                source,
              ],
            ],
          ],
          ['Any', ['If', ['Any', source, isMin], 1, 0]],
        ].map(([name, e]) => [e, name]) as [Json, string][])
          for (const run of Object.values(NUMERIC_ROUTES)) {
            const ce = engine(precision, {
              d: fn(['List', ...[2, 3, 5, 6].map(cell)], 'y'),
            });
            expect([count, (await run(ce.box(expr))).re]).toEqual([count, 1]);
          }
    // The time limit leaves room for a machine that runs the whole suite.
  }, 30_000);

  // `ce.list()` keeps the numbers of a list in an array.
  test('the same callback, when the float is in a list of machine numbers', () => {
    const d: Json = ['d', ['At', 'v', 1]];
    for (const precision of PRECISIONS) {
      const ce = engine(precision, {
        d: fn(
          [
            'List',
            ...[2, 3, 5, 6].map((k): Json => [
              'Square',
              ['Subtract', 'y', ['Divide', ['Add', k, ['Sin', k]], 4]],
            ]),
          ],
          'y'
        ),
      });
      ce.assign('v', ce.list([-0.8]));
      const isMin = fn(['Equal', 'w', ['Min', d]], 'w');
      const found = ce.box(['Map', isMin, d]).N();
      expect([...found.each()].map(String)).toEqual([
        'True',
        'False',
        'False',
        'False',
      ]);
    }
  });

  test('a rounding function gives a float', () => {
    for (const name of ['Floor', 'Ceil', 'Round', 'Truncate']) {
      const x = engine().box([name, R(7, 3)]);
      expect([x.evaluate().isExact, x.N().isExact]).toEqual([true, false]);
    }
  });

  test('a loop whose exact value doubles in size at each step finishes', () => {
    const logistic = fn(
      [
        'Block',
        ['Declare', 'z'],
        ['Assign', 'z', 'x'],
        [
          'Loop',
          ['Assign', 'z', ['Multiply', 4, 'z', ['Subtract', 1, 'z']]],
          ['Element', 'i', ['Range', 1, 100]],
        ],
        'z',
      ],
      'x'
    );
    const v = engine(21, { f: logistic })
      .box(['f', R(1, 3)])
      .N();
    expect(v.isExact).toBe(false);
    expect(v.re).toBeGreaterThanOrEqual(0);
    expect(v.re).toBeLessThanOrEqual(1);
  });
});

// CE-5163
describe('N(x) applies the function of a search to the elements of any collection', () => {
  const SOURCES: [name: string, xs: Json][] = [
    ['a list', ['List', R(1, 3), R(2, 3)]],
    ['a Map', ['Map', fn(['Divide', 'q', 3], 'q'), ['Range', 1, 2]]],
    ['a Filter', ['Filter', ['List', R(1, 3), R(2, 3)], POSITIVE]],
    ['a call', ['thirds', 1]],
  ];
  const SEARCHES: [operator: string, value: string][] = [
    ['CountIf', '1'],
    ['Find', '1/3'],
    ['Position', '[1]'],
    ['IndexWhere', '1'],
    ['Partition', '[[1/3],[2/3]]'],
    ['ChunkBy', '[[1/3],[2/3]]'],
    ['GroupBy', '{"True" -> [1/3], "False" -> [2/3]}'],
  ];
  const make = () =>
    engine(21, {
      thirds: fn(
        ['List', ['Divide', 'y', 3], ['Divide', ['Multiply', 2, 'y'], 3]],
        'y'
      ),
    });
  const isSmall = fn(['Less', 'c', R(1, 2)], 'c');

  test.each(SOURCES)('%s', async (_name, xs) => {
    for (const [operator, value] of SEARCHES) {
      const search: Json = [operator, xs, isSmall];
      const exact = make().box(search).evaluate();
      expect([operator, exact.toString()]).toEqual([operator, value]);
      const rounded = exact.N().toString();
      for (const [name, text] of Object.entries(
        await byRoute(NUMERIC_ROUTES, make, search)
      ))
        expect([operator, name, text]).toEqual([operator, name, rounded]);
    }
  });

  test('a set', async () => {
    const count: Json = ['CountIf', ['Set', R(1, 3), R(2, 3)], isSmall];
    for (const text of Object.values(
      await byRoute(NUMERIC_ROUTES, make, count)
    ))
      expect(text).toBe('1');
  });
});

describe('N(x) of a comprehension over a parameter or a local variable has a value', () => {
  const ROWS = '[(1, 1/3), (2, 1/7), (1, 1/2)]';
  const CASES: [name: string, body: string, value: string][] = [
    [
      'the sum of each group',
      '[sum([t[2] for t in m if t[1] == r]) for r in 1..2]',
      '[5/6,1/7]',
    ],
    [
      'a matrix of sums',
      '[[sum([t[2] for t in m if t[1] == r and r == c]) for c in 1..2] for r in 1..2]',
      '[[5/6,0],[0,1/7]]',
    ],
    [
      'the numerator of each sum: its function reads the exact elements',
      '[numerator(sum([t[2] for t in m if t[1] == r])) for r in 1..2]',
      '[5,1]',
    ],
    // CE-5480
    [
      'a local variable that holds a filter',
      'let q = m |> filter(t => t[1] > 1)\n [2 * t[2] for t in q]',
      '[2/7]',
    ],
    [
      'a local variable that holds a list',
      'let q = [(1, 1/3)]\n [2 * t[2] for t in q]',
      '[2/3]',
    ],
    [
      'two calls that each hold a list in a local variable',
      'function g(k) { let q = [(1, k/3)]\n [2 * t[2] for t in q] }\n [...g(1), ...map(x => numerator(x), g(5))]',
      '[2/3,10]',
    ],
  ];
  const make = (body: string) => () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `function f(m) { ${body} }\nlet rows = ${ROWS}`);
    return ce;
  };

  test.each(CASES)('%s', async (_name, body, value) => {
    const call: Json = ['f', 'rows'];
    expect(make(body)().box(call).evaluate().toString()).toBe(value);
    const rounded = make(body)().box(call).evaluate().N().toString();
    for (const routes of [NUMERIC_ROUTES, ROUNDED_ROUTES])
      for (const [name, text] of Object.entries(
        await byRoute(routes, make(body), call)
      ))
        expect([name, text]).toEqual([name, rounded]);
  });
});

describe('a function that jumps reads exactly an operand written in its call', () => {
  test.each(JUMPS)('%s', async (_name, jump, exact) => {
    for (const precision of PRECISIONS)
      expect(
        await byRoute(NUMERIC_ROUTES, () => engine(precision), jump(BELOW_25))
      ).toEqual(all(NUMERIC_ROUTES, exact));
  });

  test('Mod and Fract, just below the jump', async () => {
    for (const expr of [
      ['Mod', BELOW_25, 1],
      ['Fract', BELOW_25],
    ] as Json[])
      for (const run of Object.values(NUMERIC_ROUTES))
        expect((await run(engine().box(expr))).re).toBeCloseTo(1, 15);
  });

  test('each element of a list', async () => {
    // At 21 digits, `(1/3)·3` is `0.999…`.
    const thirds: Json = ['Divide', ['Range', 1, 3], 3];
    for (const [expr, expected] of [
      [['Floor', ['List', BELOW_25, 2]], '[24,2]'],
      [['Floor', thirds], '[0,0,1]'],
      [['Less', thirds, 1], '[True,True,False]'],
      // An exact scalar beside the list: `1/3` as a float does not divide 1.
      [['Mod', ['List', 1, 2], R(1, 3)], '[0,0]'],
      [['Floor', ['List', 1, 2], R(1, 3)], '[1,2]'],
    ] as [Json, string][])
      expect(await byRoute(NUMERIC_ROUTES, () => engine(), expr)).toEqual(
        all(NUMERIC_ROUTES, expected)
      );
  });

  // The result has more than 100 elements, so it stays lazy.
  test('each element of a long list', async () => {
    const thirds: Json = ['Floor', ['Divide', ['Range', 1, 300], 3]];
    for (const precision of PRECISIONS)
      for (const run of Object.values(NUMERIC_ROUTES)) {
        const v = await run(engine(precision).box(thirds));
        expect([...v.each()].map((x) => x.re)).toEqual(
          Array.from({ length: 300 }, (_, i) => Math.floor((i + 1) / 3))
        );
      }
  });

  test('an exact constant is decided with a higher precision', async () => {
    const atFive: Json = [
      'Subtract',
      ['Square', ['Add', ['Sqrt', 2], ['Sqrt', 3]]],
      ['Multiply', 2, ['Sqrt', 6]],
    ];
    for (const [expr, expected] of [
      [['Less', ['Add', 'Pi', ['Power', 10, -30]], 'Pi'], 'False'],
      [['Floor', atFive], '5'],
    ] as [Json, string][])
      expect(await byRoute(NUMERIC_ROUTES, () => engine(), expr)).toEqual(
        all(NUMERIC_ROUTES, expected)
      );
  });

  test('a comparison that an assumption decides', async () => {
    // The terms cancel, and their floats leave a rounding error.
    const zero = '\\frac{2x}{3}-\\frac{x}{3}-\\frac{x}{3}';
    const make = () => {
      const ce = engine();
      ce.declare('x', 'real');
      ce.assume(ce.parse('x > 0'));
      return ce;
    };
    for (const [latex, expected] of [
      [`0 < ${zero}`, 'False'],
      ['0 < x(\\sqrt2-1)', 'True'],
    ])
      expect(
        await byRoute(NUMERIC_ROUTES, make, make().parse(latex).json)
      ).toEqual(all(NUMERIC_ROUTES, expected));
  });

  test('a float operand is compared at its own precision', async () => {
    const nearHalf: Json = ['Subtract', R(1, 2), ['Power', 10, -30]];
    for (const [expr, expected] of [
      [['Less', nearHalf, 0.5], 'False'],
      [['Less', nearHalf, R(1, 2)], 'True'],
      [['Equal', R(1, 10), 0.1], 'True'],
    ] as [Json, string][])
      expect(await byRoute(NUMERIC_ROUTES, () => engine(), expr)).toEqual(
        all(NUMERIC_ROUTES, expected)
      );
  });
});

describe('a function of integers or rationals reads its operands exactly', () => {
  const big: Json = ['Power', 2, 1000];
  test.each([
    [['DigitSum', big], 1366],
    [['Mod', big, 7], 2],
    [['Congruent', big, 2, 7], 'True'],
    [['IsEven', big], 'True'],
    [['IsPrime', ['Subtract', ['Power', 2, 89], 1]], 'True'],
    [['GCD', ['Power', 2, 100], ['Power', 6, 50]], 2 ** 50],
    [['LCM', ['Power', 2, 60], 3], 3 * 2 ** 60],
    [['Binomial', 10, 3], 120],
    [['Factorial', 10], 3628800],
    [['Fibonacci', 20], 6765],
  ] as [Json, number | string][])('%j', async (expr, expected) => {
    for (const precision of PRECISIONS)
      for (const run of Object.values(NUMERIC_ROUTES)) {
        const v = await run(engine(precision).box(expr));
        expect(typeof expected === 'string' ? v.toString() : v.re).toBe(
          expected
        );
      }
  });

  // The elements of a computed list are read exactly too.
  const LISTS: [string, (p: Json) => Json][] = [
    ['a literal', (p) => ['List', p, 4]],
    ['sorted', (p) => ['Sort', ['List', p, 4]]],
    ['without duplicates', (p) => ['Unique', ['List', p, 4, 4]]],
    ['the value of a function', (p) => ['pair', p]],
    ['filtered', (p) => ['Filter', ['List', p, 4], POSITIVE]],
  ];
  test.each(LISTS)('each element of a list that is %s', async (_way, list) => {
    for (const precision of PRECISIONS)
      for (const [call, operand, expected] of [
        [['DigitSum', 'w'], big, 1366],
        [['Mod', 'w', 7], big, 2],
        [['GCD', 'w', 6], ['Power', 6, 50], 6],
        [['If', ['IsPrime', 'w'], 7, 0], ['Subtract', ['Power', 2, 89], 1], 7],
        [['Length', ['FactorInteger', 'w']], R(12, 35), 4],
        [['Numerator', 'w'], R(12, 35), 12],
        [['Denominator', 'w'], R(12, 35), 35],
      ] as [Json, Json, number][])
        for (const run of Object.values(NUMERIC_ROUTES)) {
          const ce = engine(precision, { pair: fn(['List', 'k', 4], 'k') });
          const v = await run(ce.box(['Map', fn(call, 'w'), list(operand)]));
          expect([call, [...v.each()].map((x) => x.re)]).toEqual([
            call,
            expect.arrayContaining([expected]),
          ]);
        }
  });

  test('the parts of the fractions of a computed list', async () => {
    const xs: Json = ['Sort', ['List', R(3, 4), R(1, 2)]];
    for (const [f, expected] of [
      ['Numerator', '[1,3]'],
      ['Denominator', '[2,4]'],
    ])
      expect(await byRoute(NUMERIC_ROUTES, () => engine(), [f, xs])).toEqual(
        all(NUMERIC_ROUTES, expected)
      );
  });

  test('a rational', async () => {
    const expected = '[(2, 2),(3, 1),(5, -1),(7, -1)]';
    expect(
      await byRoute(NUMERIC_ROUTES, () => engine(), [
        'FactorInteger',
        R(12, 35),
      ])
    ).toEqual(all(NUMERIC_ROUTES, expected));
  });
});

describe('a small argument of a function of the program is exact in its body', () => {
  // At 21 digits, `3·(1/3)` is `0.999…`.
  const jump = (x: Json): Json => ['Floor', ['Multiply', 3, x]];
  test.each([
    ['the last statement', fn(jump('x'), 'x')],
    [
      'an earlier statement',
      fn(['Block', ['Declare', 'y'], ['Assign', 'y', jump('x')], 'y'], 'x'),
    ],
    [
      'a local that holds the argument',
      fn(['Block', ['Declare', 'y'], ['Assign', 'y', 'x'], jump('y')], 'x'),
    ],
    ['a branch', fn(['If', ['Less', jump('x'), 1], 0, 1], 'x')],
  ] as [string, Json][])('%s', async (_name, f) => {
    for (const precision of PRECISIONS)
      expect(
        await byRoute(NUMERIC_ROUTES, () => engine(precision, { f }), [
          'f',
          R(1, 3),
        ])
      ).toEqual(all(NUMERIC_ROUTES, '1'));
  });
});

describe('N(x) changes nothing that a later evaluation reads', () => {
  test.each([
    ['a function', ['id', R(1, 3)], '1/3'],
    ['a variable', 'v', '1/3'],
    ['an element of a list', ['At', 'l', 1], '1/3'],
    ['a filter', ['First', ['Filter', 'l', POSITIVE]], '1/3'],
  ] as [string, Json, string][])('%s', (_name, expr, expected) => {
    const ce = engine(21, {
      id: fn('k', 'k'),
      v: R(1, 3),
      l: ['List', R(1, 3), R(1, 2)],
    });
    const x = ce.box(expr);
    x.N();
    expect(x.evaluate().toString()).toBe(expected);
    expect(ce.box(expr).evaluate().toString()).toBe(expected);
  });
});

describe('an effect runs once, and each operand is read at its turn', () => {
  const ROUTES = { 'evaluate()': (x: Expression) => x.evaluate() };
  /** Adds 1 to `c`, and its value is `p`. */
  const counted = (p: Json): Json => [
    'Block',
    ['Assign', 'c', ['Add', 'c', 1]],
    p,
  ];

  test.each([
    ...JUMPS.map(([name, jump]) => [name, jump(counted(BELOW_25))]),
    ['GCD', ['GCD', counted(12), 18]],
    ['DigitSum', ['DigitSum', counted(12)]],
    ['a function of the program', ['id', counted(R(1, 3))]],
    ['a list', ['Floor', ['List', counted(BELOW_25), 2]]],
    ['a sorted list', ['Last', ['Sort', ['List', counted(R(1, 3)), 0]]]],
    ['a search', ['Element', counted(BELOW_25), ['Set', 1, 2]]],
  ] as [string, Json][])(
    'the effect of the operand of %s',
    async (_n, expr) => {
      for (const run of Object.values({
        ...ROUTES,
        ...NUMERIC_ROUTES,
        ...ROUNDED_ROUTES,
      })) {
        const ce = engine(21, { c: 0, id: fn('k', 'k') });
        await run(ce.box(expr));
        expect(ce.box('c').evaluate().toString()).toBe('1');
      }
    }
  );

  // `x` is 3 when the first operand is read, then 99.
  test.each([
    ['Power', 'x', 2, '9'],
    ['Mod', ['Multiply', 'x', 7], 5, '1'],
    ['Less', ['id', 'x'], 50, 'True'],
    ['Equal', ['List', 'x'], ['List', 3], 'True'],
    ['IndexOf', ['List', 7, 'x'], 3, '2'],
    ['Element', 'x', ['Set', 3], 'True'],
  ] as [string, Json, Json, string][])(
    '%s(%j, …), where a later operand assigns x',
    async (operator, first, last, expected) => {
      const routes = { ...ROUTES, ...NUMERIC_ROUTES };
      expect(
        await byRoute(routes, () => engine(21, { x: 3, id: fn('k', 'k') }), [
          operator,
          first,
          ['Block', ['Assign', 'x', 99], last],
        ])
      ).toEqual(all(routes, expected));
    }
  );

  test('a later operand that assigns the function of an earlier call', async () => {
    const routes = { ...ROUTES, ...NUMERIC_ROUTES };
    expect(
      await byRoute(routes, () => engine(21, { f: fn('p', 'p') }), [
        'Power',
        ['f', 3],
        ['Block', ['Assign', 'f', fn(['Add', 'p', 50], 'p')], 2],
      ])
    ).toEqual(all(routes, '9'));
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
  'Integrate(t => t^2, 0, 1)': 'an estimate with its error',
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
