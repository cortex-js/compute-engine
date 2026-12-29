import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

// A function whose body is a definite integral, a limit or a series, called
// with a list for its input and a list for a coefficient: element `i` of the
// value is the value of the call with the two scalars of position `i`
// (`library/parameter-lists.ts`).

type Json = unknown;

const X = ['List', 1, 2];
const P = ['List', 10, 100];
const PT = ['Multiply', 'p', 't'];

const integral = (body: Json, lower: Json = 0, upper: Json = 'x') => [
  'Integrate',
  body,
  ['Limits', 't', lower, upper],
];
const limit = (body: Json, point: Json = 'x') => [
  'Limit',
  ['Function', body, 't'],
  point,
];

/** The value of `F(...args)` with `F := (x, p) ↦ body`. */
function value(body: Json, args: Json[], numeric = false) {
  const ce = new ComputeEngine();
  ce.assign('F', ce.box(['Function', body, 'x', 'p'] as never));
  const call = ce.box(['F', ...args] as never);
  return numeric ? call.N() : call.evaluate();
}

/** The real numbers that the elements of `list` hold. A quadrature gives a
 * `Measurement`, which is read through its estimate. */
function numbers(list: ReturnType<typeof value>): number[] {
  expect(list.isIndexedCollection).toBe(true);
  return [...list.each()].map((x) => {
    const n = x.N();
    const estimate = n.operator === 'Measurement' ? n.ops![0] : n;
    return estimate.re;
  });
}

function expectPairs(body: Json, exact = true) {
  for (const numeric of exact ? [false, true] : [true]) {
    const pairs: [Json[], Json[][]][] = [
      [
        [X, P],
        [
          [1, 10],
          [2, 100],
        ],
      ],
      [
        [1, P],
        [
          [1, 10],
          [1, 100],
        ],
      ],
      [
        [X, 10],
        [
          [1, 10],
          [2, 10],
        ],
      ],
    ];
    for (const [args, scalars] of pairs) {
      const got = numbers(value(body, args, numeric));
      const expected = scalars.map(
        (a) => numbers(value(['List', body], a, numeric))[0]
      );
      expect(got.length).toBe(2);
      got.forEach((x, i) => {
        expect(Number.isFinite(expected[i])).toBe(true);
        expect(Math.abs(x - expected[i])).toBeLessThanOrEqual(
          1e-9 * Math.max(1, Math.abs(expected[i]))
        );
      });
    }
  }
}

describe('A function defined as a definite integral or a limit pairs its lists (CE-3411)', () => {
  test('the issue as written', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'F',
      ce.box([
        'Function',
        [
          'Integrate',
          ['Multiply', ['Power', 't', 2], 'p'],
          ['Limits', 't', 0, 'x'],
        ],
        'x',
        'p',
      ])
    );
    expect(
      ce
        .box(['F', ['List', 1, 2], ['List', 10, 100]])
        .evaluate()
        .toString()
    ).toBe('[10/3,800/3]');
    const both = numbers(ce.box(['F', ['List', 1, 2], ['List', 10, 100]]).N());
    expect(both.length).toBe(2);
    expect(both[0]).toBeCloseTo(10 / 3, 10);
    expect(both[1]).toBeCloseTo(800 / 3, 10);
    const one = numbers(ce.box(['F', 1, ['List', 10, 100]]).N());
    expect(one.length).toBe(2);
    expect(one[0]).toBeCloseTo(10 / 3, 10);
    expect(one[1]).toBeCloseTo(100 / 3, 10);

    ce.assign(
      'G',
      ce.box([
        'Function',
        ['Limit', ['Function', ['Multiply', 'p', 't'], 't'], 'x'],
        'x',
        'p',
      ])
    );
    expect(
      ce
        .box(['G', ['List', 1, 2], ['List', 10, 100]])
        .evaluate()
        .toString()
    ).toBe('[10,200]');
  });

  test.each<[string, Json]>([
    ['a coefficient', integral(PT)],
    ['the list at the lower bound', integral(PT, 'x', 0)],
    ['the list in both bounds', integral(PT, 'x', ['Multiply', 2, 'x'])],
    ['both lists in a bound', integral(PT, 0, ['Multiply', 'x', 'p'])],
    ['the input in the integrand', integral(['Multiply', 'x', PT])],
    ['a function of the coefficient', integral(['Sin', PT])],
    [
      'a conditional closed form',
      integral(['Power', 't', ['Divide', 'p', 10]]),
    ],
    [
      'a nested integral',
      [
        'Integrate',
        ['Integrate', ['Multiply', PT, 'u'], ['Limits', 'u', 0, 't']],
        ['Limits', 't', 0, 'x'],
      ],
    ],
    [
      'two limits',
      [
        'Integrate',
        ['Multiply', PT, 'u'],
        ['Limits', 't', 0, 'x'],
        ['Limits', 'u', 0, 1],
      ],
    ],
    ['a limit', limit(PT)],
    ['a removable point', limit(['Divide', ['Sin', PT], 't'])],
    [
      'a limit of an integral',
      limit(['Integrate', ['Multiply', 'p', 'u'], ['Limits', 'u', 0, 't']]),
    ],
  ])('%s', (_name, body) => expectPairs(body));

  test.each<[string, Json]>([
    [
      'no closed form',
      integral(['Exp', ['Negate', ['Multiply', 'p', ['Power', 't', 2]]]]),
    ],
  ])('a numeric value: %s', (_name, body) => expectPairs(body, false));

  test('an integral added to its coefficient', () => {
    const body = ['Add', integral(PT), 'p'];
    expect(value(body, [X, P]).toString()).toBe('[15,300]');
    expect(value(body, [1, P]).toString()).toBe('[15,150]');
    expect(numbers(value(body, [X, P], true))).toEqual([15, 300]);
  });

  test('a piecewise integrand', () => {
    const body = integral(['If', ['Less', 't', 1], PT, 't']);
    const [first, second] = numbers(value(body, [X, P], true));
    expect(first).toBeCloseTo(5, 10);
    expect(second).toBeCloseTo(51.5, 10);
  });

  test('an integral with no closed form is a list of integrals', () => {
    const body = integral(['Power', 't', ['Multiply', 'p', 't']]);
    expect(value(body, [X, P]).toString()).toBe(
      '[int_(0)^(1)(t^(10t) dt),int_(0)^(2)(t^(100t) dt)]'
    );
  });

  test('the closed form of an element can need its coefficient', () => {
    // The sign of `p` selects the closed form.
    const body = integral([
      'Exp',
      ['Negate', ['Multiply', 'p', ['Power', 't', 2]]],
    ]);
    const list = value(body, [X, P]);
    expect(list.has('Integrate')).toBe(false);
    const [first, second] = [...list.each()].map((x) => x.N().re);
    // √(π/p)/2 · erf(x√p)
    expect(first).toBeCloseTo(0.2802473905066427, 10);
    expect(second).toBeCloseTo(0.08862269254527581, 10);
  });

  test('a list longer than the limit of an eager broadcast', () => {
    const count = 205;
    const list = (f: (i: number) => number) => [
      'List',
      ...Array.from({ length: count }, (_, i) => f(i)),
    ];
    const args = [list((i) => i), list((i) => i + 1)];
    for (const [body, f] of [
      [integral(PT), (i: number) => (i * i * (i + 1)) / 2],
      [limit(PT), (i: number) => i * (i + 1)],
    ] as [Json, (i: number) => number][])
      expect(numbers(value(body, args))).toEqual(
        Array.from({ length: count }, (_, i) => f(i))
      );
  });

  test('a range is read as a list', () => {
    const ranges = [
      ['Range', 1, 2],
      ['Range', 3, 4],
    ];
    expect(value(integral(PT), ranges).toString()).toBe('[3/2,8]');
    expect(value(limit(PT), ranges).toString()).toBe('[3,8]');
    expect(numbers(value(integral(PT), ranges, true))).toEqual([
      expect.closeTo(1.5, 9),
      expect.closeTo(8, 9),
    ]);
    expect(value(limit(PT), ranges, true).toString()).toBe('[3,8]');
  });

  test('an empty list does not hide a length mismatch', () => {
    const empty = ['List'];
    const series = ['Series', ['Multiply', 'p', 't'], 't', 'x', 2];
    for (const numeric of [false, true])
      for (const body of [integral(PT), limit(PT), series]) {
        expect(value(body, [empty, P], numeric).toString()).toBe(
          'Error("incompatible-dimensions", "2 vs 0")'
        );
        expect(value(body, [X, empty], numeric).toString()).toBe(
          'Error("incompatible-dimensions", "0 vs 2")'
        );
        expect(value(body, [empty, empty], numeric).toString()).toBe('[]');
      }
  });

  test('a row of a matrix takes one element of the coefficient', () => {
    const rows = ['List', ['List', 1, 2], ['List', 3, 4]];
    expect(value(integral('p'), [rows, P]).toString()).toBe(
      '[[10,20],[300,400]]'
    );
    const areas = value(integral(PT), [rows, P], true);
    expect(areas.ops!.map((row) => numbers(row))).toEqual([
      [expect.closeTo(5, 9), expect.closeTo(20, 9)],
      [expect.closeTo(450, 9), expect.closeTo(800, 9)],
    ]);
    // The rows need not have the length of the coefficient.
    const wide = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];
    for (const numeric of [false, true])
      expect(value(limit(PT), [wide, P], numeric).toString()).toBe(
        '[[10,20,30],[400,500,600]]'
      );
  });

  test('a matrix with an operator that reads the whole coefficient', () => {
    const rows = ['List', ['List', 1, 2], ['List', 3, 4]];
    const wide = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];
    const at = limit(['Multiply', ['At', 'p', 1], 't']);
    expect(value(at, [rows, P], true).toString()).toBe('[[10,20],[30,40]]');
    expect(value(at, [wide, P], true).toString()).toBe(
      '[[10,20,30],[40,50,60]]'
    );
    const max = limit(['Multiply', ['Max', 'p'], 't']);
    expect(value(max, [rows, P], true).toString()).toBe(
      '[[100,200],[300,400]]'
    );
    // `p` is read whole by `Max` and element by element by the product.
    const ratio = ['Divide', PT, ['Max', 'p']];
    expect(value(limit(ratio), [rows, P], true).toString()).toBe(
      '[[0.1,0.2],[3,4]]'
    );
    const areas = value(integral(ratio), [wide, P], true);
    expect(areas.ops!.map((row) => numbers(row))).toEqual(
      [
        [0.05, 0.2, 0.45],
        [8, 12.5, 18],
      ].map((row) => row.map((n) => expect.closeTo(n, 9)))
    );
  });

  test('a user function in the integrand, with a matrix at the bound', () => {
    const ce = new ComputeEngine();
    const rows = ['List', ['List', 1, 2], ['List', 3, 4]];
    ce.assign('h', ce.box(['Function', ['Multiply', 'q', 'u'], 'q', 'u']));
    ce.assign(
      'F',
      ce.box(['Function', integral(['h', 'p', 't']), 'x', 'p'] as never)
    );
    const areas = ce.box(['F', rows, P] as never).N();
    expect(areas.ops!.map((row) => numbers(row))).toEqual(
      [
        [5, 20],
        [450, 800],
      ].map((row) => row.map((n) => expect.closeTo(n, 9)))
    );
  });

  test('the sorted elements of a range', () => {
    const body = integral(['Multiply', ['Sort', 'p'], 't']);
    const range = ['Range', 1, 2];
    for (const numeric of [false, true])
      expect(numbers(value(body, [range, range], numeric))).toEqual([
        expect.closeTo(0.5, 9),
        expect.closeTo(4, 9),
      ]);
  });

  test('a limit that reads a global list and has no value stays a limit', () => {
    const ce = new ComputeEngine();
    ce.assign('M', ce.box(['List', 3, 4]));
    const body = limit(['Multiply', 'M', ['Floor', 't']], ['List', 1.5, 2.5]);
    expect(ce.box(body as never).evaluate().operator).toBe('Limit');
  });

  test('a list of its own that an operator gives is paired past 100 elements', () => {
    const n = 205;
    const p = Array.from({ length: n }, (_, i) => ['Rational', n - i, 7]);
    const x = Array.from({ length: n }, (_, i) => i + 1);
    const body = integral(['Multiply', ['Sort', 'p'], 't']);
    const got = numbers(
      value(body, [
        ['List', ...x],
        ['List', ...p],
      ])
    );
    expect(got.length).toBe(n);
    // `Sort(p)` is `[1/7, 2/7, …]`.
    got.forEach((v, i) => expect(v).toBeCloseTo((i + 1) ** 3 / 14, 4));
  });

  test('a tuple integrand gives one tuple for each bound', () => {
    const body = ['Multiply', 'p', ['Tuple', 't', 1]];
    expect(value(integral(body), [X, P]).toString()).toBe(
      '[(5, 10),(200, 200)]'
    );
    expect(value(limit(body), [X, P]).toString()).toBe('[(10, 10),(200, 100)]');
  });

  test('a list that a symbol outside the function holds is paired too', () => {
    const call = (body: Json, m: Json, args: Json[]) => {
      const ce = new ComputeEngine();
      ce.assign('M', ce.box(m as never));
      ce.assign('F', ce.box(['Function', body, 'x', 'p'] as never));
      return ce.box(['F', ...args] as never);
    };
    const body = ['Multiply', 'M', 'p', 't'];
    const M = ['List', 3, 4];
    expect(call(integral(body), M, [X, P]).evaluate().toString()).toBe(
      '[15,800]'
    );
    expect(numbers(call(integral(body), M, [X, P]).N())).toEqual([
      expect.closeTo(15, 9),
      expect.closeTo(800, 9),
    ]);
    expect(call(limit(body), M, [X, P]).evaluate().toString()).toBe('[30,800]');
    expect(call(limit(body), M, [X, P]).N().toString()).toBe('[30,800]');
    // With no list in a parameter.
    expect(call(limit(body), M, [X, 2]).N().toString()).toBe('[6,16]');
    expect(call(limit(body), ['List', 3, 4, 5], [X, P]).N().toString()).toBe(
      'Error("incompatible-dimensions", "3 vs 2")'
    );
  });

  test('a list that a local variable holds is paired', () => {
    const body = (last: Json) => [
      'Block',
      ['Declare', 'q', "'unknown'"],
      ['Assign', 'q', ['Multiply', 2, 'p']],
      last,
    ];
    const QT = ['Multiply', 'q', 't'];
    expect(value(body(integral(QT)), [X, P]).toString()).toBe('[10,400]');
    expect(value(body(limit(QT)), [X, P]).toString()).toBe('[20,400]');
  });

  test('a symbolic element does not stop the others', () => {
    const at = (p: Json) => value(limit(PT), [X, p]).toString();
    expect(at(['List', 'x', 3])).toBe('[x,6]');
    expect(at(['List', 3, 'x'])).toBe('[3,2x]');
    const symbolic = value(integral(PT), [X, ['List', 'x', 3]], true);
    expect(symbolic.ops![0].operator).toBe('Integrate');
    expect(symbolic.ops![1].ops![0].re).toBeCloseTo(6, 9);
  });

  test('lists of different lengths are an error, as for the formula', () => {
    const args = [['List', 1, 2, 3], P];
    const error = 'Error("incompatible-dimensions", "2 vs 3")';
    // The product reports its dimensions in written factor order.
    expect(value(['Multiply', 'x', 'p'], args).toString()).toBe(
      'Error("incompatible-dimensions", "3 vs 2")'
    );
    for (const numeric of [false, true]) {
      expect(value(integral(PT), args, numeric).toString()).toBe(error);
      expect(value(limit(PT), args, numeric).toString()).toBe(error);
    }
  });

  test('a result without the coefficient does not hide a mismatch', () => {
    const zeros = ['List', 0, 0, 0];
    const error = 'Error("incompatible-dimensions", "2 vs 3")';
    for (const body of [integral(PT), limit(PT)]) {
      expect(value(body, [zeros, P]).toString()).toBe(error);
      expect(value(body, [['List', 0, 0], P]).toString()).toBe('[0,0]');
    }
  });

  test('an operator that reads a whole list keeps it', () => {
    const first = ['At', 'p', 1];
    expect(value(integral(['Multiply', first, 't']), [X, P]).toString()).toBe(
      '[5,20]'
    );
    // `p` is read whole by `At` and element by element by the product.
    expect(
      value(integral(['Multiply', first, 'p', 't']), [X, P]).toString()
    ).toBe('[50,2000]');
    expect(
      value(integral(['Multiply', ['Sort', 'p'], 't']), [
        X,
        ['List', 100, 10],
      ]).toString()
    ).toBe('[5,200]');
    expect(value(limit(['Multiply', first, 't']), [X, P]).toString()).toBe(
      '[10,20]'
    );
    // A list that the formula writes holds the whole list `p`.
    expect(value(limit(['List', 'p', 't']), [X, P]).toString()).toBe(
      '[[10,100],[1,2]]'
    );
  });

  test('a row of the points and a sorted list have different lengths (CE-5375)', async () => {
    const rows = ['List', ['List', 1, 2, 3], ['List', 4, 5, 6]];
    const sorted = ['Multiply', ['Sort', 'p'], 't'];
    const table = '[[10,20,30],[400,500,600]]';
    expect(value(limit(PT), [rows, P]).toString()).toBe(table);
    expect(value(limit(sorted), [rows, P]).toString()).toBe(table);
    expect(value(limit(sorted), [rows, P], true).toString()).toBe(table);
    expect(value(limit(sorted), [X, P]).toString()).toBe('[10,200]');
    expect(value(integral(sorted), [rows, P]).toString()).toBe(
      '[[5,20,45],[800,1250,1800]]'
    );
    const series = ['Normal', ['Series', sorted, 't', 'x', 1]];
    expect(value(series, [rows, P]).toString()).toBe(
      '[[10t,10t,10t],[100t,100t,100t]]'
    );
    const ce = new ComputeEngine();
    ce.assign('F', ce.box(['Function', limit(sorted), 'x', 'p'] as never));
    const call = ce.box(['F', rows, P] as never);
    expect((await call.evaluateAsync()).toString()).toBe(table);
  });

  test('a sorted list pairs with a list of matrices (CE-5375)', () => {
    const matrices = [
      'List',
      ['List', ['List', 1, 2, 3], ['List', 1, 2, 3]],
      ['List', ['List', 4, 5, 6], ['List', 4, 5, 6]],
    ];
    const sorted = ['Multiply', ['Sort', 'p'], 't'];
    for (const operator of [limit, integral])
      expect(value(operator(sorted), [matrices, P]).toString()).toBe(
        value(operator(PT), [matrices, P]).toString()
      );
    expect(value(limit(sorted), [matrices, P]).toString()).toBe(
      '[[[10,20,30],[10,20,30]],[[400,500,600],[400,500,600]]]'
    );
    // An empty row does not show that the sorted list has three elements.
    const three = ['List', 10, 20, 30];
    const empty = ['List', ['List'], ['List']];
    for (const operator of [limit, integral])
      expect(value(operator(sorted), [empty, three]).toString()).toMatch(
        /incompatible-dimensions/
      );
  });

  test('a lazy list of points that calls a function is not read twice (CE-5375)', () => {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 20;
    let calls = 0;
    ce.declare('tick', {
      signature: '() -> number',
      pure: false,
      evaluate: () => ce.number(++calls),
    });
    ce.assign('F', ce.box(['Function', limit(PT), 'x', 'p'] as never));
    const points = ['Repeat', ['tick'], 120];
    ce.box(['F', points, ['Range', 1, 120]] as never).evaluate();
    // No call when the list is refused for its size.
    expect(calls).toBeLessThanOrEqual(120);
  });

  test('a sum of lists of different lengths is an error (CE-5375)', () => {
    const sorted = ['Multiply', ['Sort', 'p'], 't'];
    const matrix = (n: number) => [
      'List',
      ['List', 1, 2, 3].slice(0, n + 1),
      ['List', 4, 5, 6].slice(0, n + 1),
    ];
    const list = ['List', 1, 2, 3];
    // The points `t`, or the rows of two points, do not have three entries.
    for (const points of [X, matrix(2)])
      for (const operator of [limit, integral]) {
        const v = value(operator(['Add', list, sorted]), [points, P]);
        for (const cell of v.operator === 'List' ? v.ops! : [v])
          expect(cell.toString()).toMatch(/^Error\("incompatible-dimensions"/);
      }
    // The rows of three points have as many entries as the written list.
    for (const factor of ['p', ['Sort', 'p']])
      expect(
        value(limit(['Add', list, ['Multiply', factor, 't']]), [
          matrix(3),
          P,
        ]).toString()
      ).toBe('[[11,22,33],[401,502,603]]');
  });

  test('a symbol in a list supplies the integration variable', () => {
    // `t` is also the integration variable, and `x` and `p` the parameters.
    expect(value(integral(PT), [X, ['List', 't', 1]]).toString()).toBe(
      '[1/3,2]'
    );
    expect(value(integral(PT), [X, ['List', 'x', 'p']]).toString()).toBe(
      '[1/2 * x,2p]'
    );
  });

  test('the asynchronous route', async () => {
    const ce = new ComputeEngine();
    ce.assign('F', ce.box(['Function', integral(PT), 'x', 'p'] as never));
    const call = ce.box(['F', X, P] as never);
    expect((await call.evaluateAsync()).toString()).toBe('[5,200]');
  });

  test('LaTeX', () => {
    const ce = new ComputeEngine();
    ce.parse('F(x,p):=\\int_0^x p t^2 dt').evaluate();
    expect(ce.parse('F([1,2],[10,100])').evaluate().toString()).toBe(
      '[10/3,800/3]'
    );
  });
});

describe('A limit at a list of points is one limit for each point (CE-3411)', () => {
  test.each<[Json, Json, string]>([
    [['Divide', ['Sin', 't'], 't'], ['List', 0, 1], '[1,sin(1)]'],
    [
      ['Divide', ['Subtract', ['Power', 't', 2], 1], ['Subtract', 't', 1]],
      ['List', 1, 2],
      '[2,3]',
    ],
    [['Divide', 1, 't'], ['List', 'PositiveInfinity', 2], '[0,1/2]'],
    // With no limit, the element stays unevaluated.
    [['Divide', 1, 't'], ['List', 0, 1], '[lim_(t -> 0) {1 / t},1]'],
  ])('%j at %j', (body, points, expected) => {
    const ce = new ComputeEngine();
    const expr = ce.box(limit(body, points) as never);
    expect(expr.evaluate().toString()).toBe(expected);
  });

  test('a coefficient does not hide an undefined element', () => {
    const body = ['Divide', ['Subtract', ['Power', 'p', 't'], 1], 't'];
    const points = ['List', 0, 1];
    const at = (x: Json, p: Json) => value(limit(body), [x, p]);
    expect(at(points, 3).ops![0].isSame(at(0, 3))).toBe(true);
    expect(at(points, 3).ops![1].isSame(at(1, 3))).toBe(true);
    expect(at(0, 3).N().re).toBeCloseTo(Math.log(3), 9);
  });
});

describe('A function defined as a series pairs its lists (CE-3411)', () => {
  test.each([false, true])('numeric: %s', (numeric) => {
    const body = ['Series', ['Multiply', 'p', ['Power', 't', 2]], 't', 'x', 2];
    const at = (...args: Json[]) => value(['Subtract', body, 0], args, numeric);
    const list = value(body, [X, P], numeric);
    expect(list.nops).toBe(2);
    for (const [i, args] of [
      [0, [1, 10]],
      [1, [2, 100]],
    ] as [number, Json[]][])
      for (const t of [0, 3])
        expect(list.ops![i].subs({ t }).N().re).toBeCloseTo(
          at(...args)
            .subs({ t })
            .N().re,
          9
        );
  });
});

describe('An integral beside a parameter that holds a list (CE-3495)', () => {
  // The body `p·t` of the integrand is typed `number` when `F` is defined,
  // but its value is a list when the call gives a list to `p`.
  test('the witness', () => {
    const ce = new ComputeEngine();
    ce.parse(String.raw`F(x,p):=\int_0^x p t dt + p`).evaluate();
    expect(ce.parse('F(1,[10,100])').evaluate().toString()).toBe('[15,150]');
    expect(ce.parse('F(1,[10,100])').N().toString()).toBe('[15,150]');
  });

  test('a product of the integral and the parameter', () => {
    const ce = new ComputeEngine();
    ce.parse(String.raw`G(x,p):=p\int_0^x p t dt`).evaluate();
    expect(ce.parse('G(1,[10,100])').evaluate().toString()).toBe('[50,5000]');
    expect(ce.parse('G(1,[10,100])').N().toString()).toBe('[50,5000]');
  });

  test.each<[string, number[]]>([
    [
      String.raw`\int_0^x \sin(p t) dt + p`,
      [2 - Math.cos(1), 2.5 - Math.cos(2) / 2],
    ],
    [String.raw`\int_0^x (p t + 1) dt + p`, [2.5, 4]],
    [String.raw`\int_0^x \int_0^1 p t s\, ds\, dt + p`, [1.25, 2.5]],
  ])('%s', (body, expected) => {
    const ce = new ComputeEngine();
    ce.parse(`F(x,p):=${body}`).evaluate();
    const list = ce.parse('F(1,[1,2])').N();
    const actual = numbers(list);
    expect(actual).toHaveLength(2);
    actual.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 9));
  });

  test('a body that reads the whole list is a number', () => {
    const ce = new ComputeEngine();
    ce.parse(
      String.raw`F(x,p):=\int_0^x \operatorname{Length}(p) t\, dt`
    ).evaluate();
    expect(ce.parse('F(1,[1,2])').N().re).toBeCloseTo(1, 9);
  });

  test('an integral over no interval draws no random number', () => {
    const ce = new ComputeEngine();
    ce.parse(
      String.raw`F(x,p):=\int_0^x (\operatorname{Length}(p) t + \operatorname{Random}()) dt`
    ).evaluate();
    const after = (first: Json) =>
      ce
        .box(['WithRandomSeed', 42, ['List', first, ['Random']]] as never)
        .N()
        .toString();
    expect(after(['F', 0, ['List', 1, 2]])).toBe(after(0));
  });
});

// The integrand holds a list of its own, or reads a constant that holds one:
// the lists are combined as in the integrand, and there is one integral for
// each element (CE-4625).
describe('A LIST ARGUMENT AND A LIST IN A DEFINITE INTEGRAL', () => {
  const T = ['List', 7, 9];
  const evaluated = (list: Json, body: Json, upper: Json, args: Json[]) => {
    const ce = new ComputeEngine();
    ce.declare('c', { isConstant: true, value: ce.box(list as never) });
    ce.assign(
      'F',
      ce.box(['Function', integral(body, 0, upper), 'x', 'p'] as never)
    );
    return ce.box(['F', ...args] as never).evaluate();
  };

  test.each<[string, Json]>([
    ['a constant', 'c'],
    ['a written list', T],
  ])('%s', (_, list) => {
    const product = ['Multiply', 'p', list, 't'];
    // Each result is that of the same product outside the integral, times 2.
    expect(evaluated(T, product, 2, [0, ['List', 1, 2]]).toString()).toBe(
      '[14,36]'
    );
    const matrix = ['List', ['List', 1, 2], ['List', 3, 4]];
    expect(evaluated(T, product, 2, [0, matrix]).toString()).toBe('[50,114]');
    // A list bound.
    expect(evaluated(T, product, 'x', [X, ['List', 1, 2]]).toString()).toBe(
      '[7/2,36]'
    );
    for (const upper of [2, 'x'])
      expect(
        evaluated(T, product, upper, [X, ['List', 1, 2, 3]]).toString()
      ).toBe('Error("incompatible-dimensions", "3 vs 2")');
  });

  test('a product of a list and a matrix, with a list bound', () => {
    // The product `[2, 3, 0]` has three elements, as the bound does.
    const matrix = ['List', ['List', 1, 0, 0], ['List', 0, 1, 0]];
    const product = ['Multiply', 'p', matrix, 't'];
    const upper = ['List', 1, 2, 3];
    expect(evaluated(T, product, 'x', [upper, ['List', 2, 3]]).toString()).toBe(
      '[1,6,0]'
    );
  });

  test('a pole for one element of the constant', () => {
    const pole = ['Divide', 'p', ['Square', ['Subtract', 't', 'c']]];
    const list = ['List', 1, 9];
    expect(evaluated(list, pole, 5, [0, ['List', 1, 2]]).toString()).toBe(
      '[+oo,5/18]'
    );
  });

  test('lists of more than 100 elements', () => {
    const range = ['Range', 1, 101];
    const product = ['Multiply', 'p', 'c', 't'];
    const withConstant = evaluated(range, product, 'x', [range, range]);
    expect([...withConstant.each()]).toHaveLength(101);
    // `100·100·100²/2`
    expect(withConstant.at(100)?.toString()).toBe('50000000');
    const alone = evaluated(range, PT, 'x', [range, range]);
    expect([...alone.each()]).toHaveLength(101);
    expect(alone.at(100)?.toString()).toBe('500000');
  });

  test('a collection with no computable elements is not an empty list', () => {
    const ce = new ComputeEngine();
    const linspace = ['Linspace', 'a', 1, 3];
    for (const limits of ['a', ['Limits', 'a', 0, 1]])
      expect(
        ce.box(['Integrate', linspace, limits] as never).evaluate().operator
      ).toBe('Integrate');
  });
});

describe('CE-4755: a limit or an integral in another formula pairs its lists', () => {
  const run = (...lines: string[]) => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      lines.join('\n')
    );
    expect(diagnostics).toEqual([]);
    return value!;
  };
  const DLIMIT = 'function d(p, x) { D(limit(p*t*j, t, x), j) }';
  const DINTEGRAL = 'function e(p, x) { D(integrate(p*t*j, (t, 0, x)), j) }';

  test.each([
    ['D(integrate(t^2*b^2,t),b)', '[2,64/3]'],
    ['D(D(t^2*b^2,t),b)', '[12,32]'],
    ['integrate(integrate(t*b,t),b)', '[9/4,16]'],
  ])('CE-5363: nested points in %s', (body, expected) => {
    const f = `function g(t,b) { ${body} }`;
    expect(run(f, 'g([1,2],[3,4])').toString()).toBe(expected);
    expect(run(f, 'g([1,2],[3,4,5])').toString()).toContain(
      'incompatible-dimensions'
    );
    expect(run(f, 'g([],[])').toString()).toBe('[]');
  });

  test('CE-5363: an unsolved integral keeps the point of its own pair', () => {
    const f = 'function g(t,b) { D(integrate(q(t)*b^2,t),b) }';
    expect(run(f, 'g([1,2],[3,4])').toString()).toBe(
      run(f, '[g(1,3),g(2,4)]').toString()
    );
  });

  test('the witnesses', () => {
    expect(run(DLIMIT, 'd([1, 2], [3, 4])').toString()).toBe('[3,8]');
    expect(run(DINTEGRAL, 'e([1, 2], [3, 4])').toString()).toBe('[9/2,16]');
    const integral = run(
      'function c(p, x) { integrate(j => D(p*x^2*j, x)) }',
      'c([1, 2], [3, 4])'
    );
    expect(integral.has('p')).toBe(false);
  });

  test.each([
    ['integrate(integrate(p*t*j, (t, 0, x)), j)', '[9/4 * j^2,8j^2]'],
    ['integrate(limit(p*t*j, t, x), (j, 0, 1))', '[3/2,4]'],
    ['integrate(limit(p*t, t, x)*u, (u, 0, x))', '[27/2,64]'],
    ['series(limit(p*t*j, t, x), j, 0, 2)', '[3j + BigO(j^3),8j + BigO(j^3)]'],
    ['limit(limit(p*t*j, t, x), j, 1)', '[3,8]'],
    ['limit(integrate(p*t*j, (t, 0, x)), j, 1)', '[9/2,16]'],
    ['D(D(limit(p*t*j^2, t, x), j), j)', '[6,16]'],
    ['D(sin(limit(p*t*j, t, x)), j)', '[3cos(3j),8cos(8j)]'],
    ['D(limit(length(p)*p*t*j, t, x), j)', '[6,16]'],
    ['let q = 2*p; D(limit(q*t*j, t, x), j)', '[6,16]'],
    ['D(integrate(p*t*j^2, (t, x, 10)), j)', '[91j,168j]'],
    // The coefficient of the outer formula is a symbol of the inner one.
    ['D(integrate(p*t*k*j, (t, 0, x)), j)', '[9/2 * k,16k]'],
    // The outer formula reads a list too.
    ['D(integrate(p*t*j, (t, 0, x))/p, j)', '[9/2,8]'],
    ['limit(integrate(p*t*j, (t, 0, x))/p, j, 1)', '[9/2,8]'],
    ['D(limit(p*t*j, t, x) - p*limit(t*j, t, x), j)', '[0,0]'],
    ['D(p*limit(t*j/p, t, x), j)', '[3,4]'],
    ['D(limit(p*t*j, t, x)*x, j)', '[9,32]'],
    ['D(limit([1, j]*t*p, t, x), j)', '[0,8]'],
  ])('%s', (body, expected) => {
    expect(
      run(`function f(p, x) { ${body} }`, 'f([1, 2], [3, 4])').toString()
    ).toBe(expected);
  });

  test('one list, or lists of other values, after a first call', () => {
    const calls = 'd([1, 2], [3, 4])';
    const last = (call: string) => run(DLIMIT, calls, call).toString();
    expect(last('d([5, 6], [3, 4])')).toBe('[15,24]');
    expect(last('d(2, [3, 4])')).toBe('[6,8]');
    expect(last('d([5, 6], 7)')).toBe('7 * [5,6]');
  });

  test('a list outside the function', () => {
    const lines = [
      'let H = [1, 2]',
      'function f(p, x) { D(limit(p*H*t*j, t, x), j) }',
      'let first = f([1, 2], [3, 4])',
    ];
    expect(run(...lines, 'first').toString()).toBe('[3,16]');
    expect(run(...lines, 'H = [5, 6]', 'f([1, 2], [3, 4])').toString()).toBe(
      '[15,48]'
    );
  });

  test('lists of different lengths are an error', () => {
    expect(run(DLIMIT, 'd([1, 2, 3], [3, 4])').toString()).toBe(
      'Error("incompatible-dimensions", "3 vs 2")'
    );
  });

  test('a nested limit that is read whole', () => {
    const f =
      'function f(x) { integrate(length(limit(t, t, x))*j, (j, 0, [1, 2, 3])) }';
    expect(run(f, 'f([3, 4])').toString()).toBe('[1,4,9]');
  });

  test.each([
    ['let c = 7; D([1, 2]*c*limit(t*j, t, x), j)', '[21,56]'],
    ['let c = 7; D(limit(p*t*j*c, t, x), j)', '[21,56]'],
    ['let c = 7; integrate(p*c*limit(t*j, t, x), (j, 0, 1))', '[21/2,28]'],
    ['let c = 2; D(limit(p*t*j, t, c*x), j)', '[6,16]'],
    ['let g = z => 2*z; D(limit(p*g(t)*j, t, x), j)', '[6,16]'],
    ['[D(limit(p*t*j*k, t, x), j) for k in 1..2]', '[[3,8],[6,16]]'],
  ])('a local variable: %s', (body, expected) => {
    expect(
      run(`function f(p, x) { ${body} }`, 'f([1, 2], [3, 4])').toString()
    ).toBe(expected);
  });

  test('a local variable with the name of a symbol of the caller', () => {
    const f = 'function f(p, x) { let c = 7; D(limit(p*t*j*c, t, x), j) }';
    expect(run(f, 'f([c, 2], [3, 4])').toString()).toBe('[21c,56]');
  });

  test('a point that a function gives', () => {
    expect(
      run(
        'function h() { [3, 4] }',
        'function f(p) { D(limit(p*t*j, t, h()), j) }',
        'f([1, 2])'
      ).toString()
    ).toBe('[3,8]');
  });

  test('an empty list of points', () => {
    const f = 'function f(p) { D(limit(p*t*j, t, h()), j) }';
    const call = (list: string) =>
      run('function h() { [] }', f, `f(${list})`).toString();
    expect(call('[]')).toBe('[]');
    expect(call('[1, 2]')).toBe('Error("incompatible-dimensions", "2 vs 0")');
    expect(run(DLIMIT, 'd([], [])').toString()).toBe('[]');
  });

  // The value of the formula at one point is a list.
  test('a formula whose value is a list', () => {
    const matrix = '[[3,4],[6,8]]';
    for (const body of ['[t, 2*t]*j', '[t*j, 2*t*j]'])
      expect(
        run(
          `function f(x) { D(limit(${body}, t, x), j) }`,
          'f([3, 4])'
        ).toString()
      ).toBe(matrix);
    expect(run('D(limit([t, 2*t]*j, t, [3, 4]), j)').toString()).toBe(matrix);
    expect(
      run(
        'function f(x) { D(limit([t, 2*t, 3*t]*j, t, x), j) }',
        'f([3, 4])'
      ).toString()
    ).toBe('[[3,4],[6,8],[9,12]]');
    expect(
      run(
        'function w(t) { [t, 2*t] }',
        'function f(p, x) { D(limit(w(t)*j*sum(p), t, x), j) }',
        'N(f([1, 2], [3, 4]))'
      ).toString()
    ).toBe('[[9,12],[18,24]]');
  });

  test('a list for the variable of the derivative', () => {
    const f = 'function f(p, x, j) { D(limit(p*t*j^2, t, x), j) }';
    const at = (j: string) => run(f, `f([1, 2], [3, 4], ${j})`).toString();
    expect(at('[5, 6]')).toBe('[30,96]');
    expect(at('5')).toBe('[30,80]');
  });

  test('a name of a list that is also the name of a parameter', () => {
    expect(run(DLIMIT, 'd([x, 2], [3, 4])').toString()).toBe('[3x,8]');
    expect(run(DLIMIT, 'd([p, x], [x, 4])').toString()).toBe('[p * x,4x]');
  });

  // The `k` of the argument is a name of the caller, not the list of the function.
  describe('CE-4431: a list with the name of a symbol of the caller', () => {
    test('the witnesses', () => {
      expect(
        run(
          'function g(p) { let k = 3; [D(D(p*u/k, u), t) for i in 1..2] }',
          'function h(p) { let k = t^2; D(D(p*u/k, u), t) }',
          '[g(k*t), g(m*t), h(k*t), h(m*t)]'
        ).toString()
      ).toBe('[[1/3 * k,1/3 * k],[1/3 * m,1/3 * m],k / t^2,m / t^2]');
      const f = 'function f(t, k, p) { integrate(k*p*t, t) }';
      expect(run(f, 'f([1, 2], [3, 4], k*s)').toString()).toBe(
        '[3/2 * k * s,8k * s]'
      );
      expect(run(f, 'f([1, 2], [3, 4], m*s)').toString()).toBe(
        '[3/2 * m * s,8m * s]'
      );
    });

    test.each([
      ['integrate(k*p*x, (x, 0, t))', '[3/2 * k * s,8k * s]'],
      ['integrate(p*x/k, (x, 0, t))', '[1/6 * k * s,1/2 * k * s]'],
      ['limit(k*p*x, x, t)', '[3k * s,8k * s]'],
      [
        'series(k*p*x, x, t, 2)',
        '[3k * s * (x - 1) + 3k * s,4k * s * (x - 2) + 8k * s]',
      ],
      ['D(k*p*t^2, t)', '[6k * s,16k * s]'],
      ['let q = k; integrate(q*p*t, t)', '[3/2 * k * s,8k * s]'],
    ])('at a list: %s', (body, expected) => {
      const f = `function f(t, k, p) { ${body} }`;
      expect(run(f, 'f([1, 2], [3, 4], k*s)').toString()).toBe(expected);
    });

    test('a local variable', () => {
      const f = 'function f(t, p) { let k = [3, 4]; integrate(k*p*t, t) }';
      expect(run(f, 'f([1, 2], k*s)').toString()).toBe('[3/2 * k * s,8k * s]');
    });

    // The value keeps its two elements when the list is not in the closed form.
    test.each([
      ['limit(k*x + p, x, 0)', '[k,k]'],
      ['limit(x^k*p, x, 1)', '[k,k]'],
      ['D(k + p*x, x)', '[k,k]'],
      ['integrate(k*x + p, (x, -1, 1))', '[2k,2k]'],
    ])('no list in the closed form: %s', (body, expected) => {
      const f = `function f(k, p) { ${body} }`;
      expect(run(f, 'f([3, 4], k)').toString()).toBe(expected);
    });

    test.each([
      [
        'function f(t, k, p) { limit(k*x + p, x, t) }',
        'f(0, [3, 4], k)',
        '[k,k]',
      ],
      [
        'function f(t, p) { let k = [3, 4]; limit(k*x + p, x, t) }',
        'f(0, k)',
        '[k,k]',
      ],
      [
        'function f(t, k, p) { integrate(k*p*t, t) }',
        'f([1, 2], [3, 4], k)',
        '[3/2 * k,8k]',
      ],
      [
        'function f(t, p) { let k = [3, 4]; integrate(k*p*t, t) }',
        'f([1, 2], k)',
        '[3/2 * k,8k]',
      ],
    ])('a symbol that the host declared: %s', (f, call, expected) => {
      const ce = new ComputeEngine();
      ce.declare('k', 'real');
      const { value, diagnostics } = executeEpsil(ce, `${f}\n${call}`);
      expect(diagnostics).toEqual([]);
      expect(value!.toString()).toBe(expected);
    });
  });

  test('ranges, and a numeric value', () => {
    expect(run(DLIMIT, 'd(1..3, 4..6)').toString()).toBe('[4,10,18]');
    expect(run(DINTEGRAL, 'e(1..3, 4..6)').toString()).toBe('[8,25,54]');
    expect(run(DINTEGRAL, 'N(e([1, 2], [3, 4]))').toString()).toBe('[4.5,16]');
  });

  // The element of the coefficient goes with the row, not with the numbers of
  // the row, although the integral up to the matrix computes one up to each row.
  test('a square matrix at the bound or the point', () => {
    const args = '([1, 2], [[3, 4], [5, 6]])';
    expect(
      run(
        'function g(p, x) { integrate(p*t, (t, 0, x)) }',
        `g${args}`
      ).toString()
    ).toBe('[[9/2,8],[25,36]]');
    expect(run(DINTEGRAL, `e${args}`).toString()).toBe('[[9/2,8],[25,36]]');
    expect(run(DLIMIT, `d${args}`).toString()).toBe('[[3,4],[10,12]]');
  });

  test('a list longer than the limit of an eager broadcast', () => {
    const list = (f: (i: number) => number) =>
      `[${Array.from({ length: 205 }, (_, i) => f(i)).join(', ')}]`;
    const args = `(${list((i) => i + 1)}, ${list(() => 2)})`;
    for (const [definition, call] of [
      [DLIMIT, 'd'],
      [DINTEGRAL, 'e'],
    ])
      expect(numbers(run(definition, `${call}${args}`))).toEqual(
        Array.from({ length: 205 }, (_, i) => 2 * (i + 1))
      );
  });
});

// The closed form for a coefficient can have no value for one element of its
// list: `(2^(n + 1) - 1)/(n + 1)` at `n = -1`. That element has the integral of
// the formula with its value.
describe('CE-5313: a closed form with no value for one element of a list', () => {
  const run = (program: string) =>
    String(
      executeEpsil(new ComputeEngine(), program.replaceAll('; ', '\n')).value
    );
  const F = 'f(n, b) = Integrate(x^n, Limits(x, 1, b))';

  test('the witness', () => {
    expect(
      run(`f(n, b) = Integrate(x^n, Limits(x, 1, b))
f([-1, 2], 2)`)
    ).toBe('[ln(2),7/3]');
  });

  test.each([
    ['f(-1, 2)', 'ln(2)'],
    ['f([2, -1], 2)', '[7/3,ln(2)]'],
    ['f([-1, -1], 2)', '[ln(2),ln(2)]'],
    ['f([-1, 2], [2, 3])', '[ln(2),26/3]'],
    ['f([2, -1], [3, 2])', '[26/3,ln(2)]'],
    ['f([1, 2], 2)', '[3/2,7/3]'],
    ['f([-1, 2], 0)', '[-oo,-1/3]'],
    ['f([[-1, 2], [3, -1]], 2)', '[[ln(2),7/3],[15/4,ln(2)]]'],
    ['f([-1, 2], [2, 3, 4])', 'Error("incompatible-dimensions", "2 vs 3")'],
  ])('%s', (call, expected) => {
    expect(run(`${F}; ${call}`)).toBe(expected);
  });

  test('a name of the caller with the name of a parameter', () => {
    expect(run(`${F}; f([-1, b], 2)`)).toBe(
      '[ln(2),If(b != -1, -1 / (b + 1) + 2^(b + 1) / (b + 1))]'
    );
  });

  test.each([
    ['g(n) = Integrate(cos(n*x), Limits(x, 0, 2))', 'g([0, 1])', '[2,sin(2)]'],
    ['g(n) = Integrate(x^n, Limits(x, 1, oo))', 'g([-1, -2])', '[+oo,1]'],
    // Two lists stay paired.
    [
      'g(n, k) = Integrate(k*x^n, Limits(x, 1, 2))',
      'g([-1, 2], [3, 4])',
      '[3ln(2),28/3]',
    ],
    // The whole list is read, and each element too.
    [
      'g(n) = Integrate(length(n)*x^n, Limits(x, 1, 2))',
      'g([-1, 2])',
      '[2ln(2),14/3]',
    ],
    [
      'g(n) = Integrate(x^n*y^n, Limits(x, 1, 2), Limits(y, 1, 2))',
      'g([-1, 2])',
      '[ln(2)^2,49/9]',
    ],
    [
      'g(n) = Integrate((x^n, x), Limits(x, 1, 2))',
      'g([-1, 2])',
      '([ln(2),7/3], 3/2)',
    ],
    [
      'h(x, n) = x^n; g(n, b) = Integrate(h(x, n), Limits(x, 1, b))',
      'g([-1, 2], 2)',
      '[ln(2),7/3]',
    ],
    [
      'h(x, n) = x^n; g(n, b) = Integrate(h(x, n), Limits(x, 1, b))',
      'g([-1, 2], [2, 3])',
      '[ln(2),26/3]',
    ],
    [
      'h(x, n) = (x^n, x); g(n) = Integrate(h(x, n), Limits(x, 1, 2))',
      'g([-1, 2])',
      '([ln(2),7/3], 3/2)',
    ],
    [
      'h(x, n) = [x^n, x]; g(n) = Integrate(h(x, n), Limits(x, 1, 2))',
      'g([-1, 2])',
      '[[ln(2),7/3],3/2]',
    ],
    [
      'h(x, n) = [x^n, x, 1]; g(n) = Integrate(h(x, n), Limits(x, 1, 2))',
      'g([-1, 2])',
      '[[ln(2),7/3],3/2,1]',
    ],
    [
      'h(x, n) = x^n; g(n, k) = Integrate(k*h(x, n), Limits(x, 1, 2))',
      'g([-1, 2], [3, 4])',
      '[3ln(2),28/3]',
    ],
  ])('%s; %s', (definition, call, expected) => {
    expect(run(`${definition}; ${call}`)).toBe(expected);
  });

  // CE-5235
  test.each([
    ['f(v) = integrate(r^v, r)', 'f([-1, 1])', '[ln(|r|),1/2 * r^2]'],
    ['f(v) = integrate(cos(v*r), r)', 'f([0, 1])', '[r,sin(r)]'],
    ['f(v, k) = integrate(k*r^v, r)', 'f([-1, 1], [3, 4])', '[3ln(|r|),2r^2]'],
    // The variable keeps its name when it has a value, as for one exponent.
    [
      'let r = 5; f(v) = integrate(r^v, r)',
      'f([-1, 1])',
      '[ln(|r|),1/2 * r^2]',
    ],
    ['f(v, r) = integrate(r^v, r)', 'f([-1, 1], 3)', '[ln(3),9/2]'],
  ])('an antiderivative: %s; %s', (definition, call, expected) => {
    expect(run(`${definition}; ${call}`)).toBe(expected);
  });
});

// The value of a coefficient is hidden while a derivative or a limit is
// computed. A sum with a written list reads whether that value is a list.
describe('a list that the formula writes beside a coefficient', () => {
  const run = (source: string, ce = new ComputeEngine()) =>
    String(executeEpsil(ce, source).value);

  test.each([
    ['limit(p*t + [1, 2], t, x)', '[101,22]'],
    ['limit(p*t + [1, 2]*max(p), t, x)', '[200,220]'],
    ['limit(p*t + [1, 2]*p[1], t, x)', '[200,220]'],
    ['p*x + [1, 2]*p[1]', '[200,220]'],
    ['limit(p*t*[1, 2], t, x)', '[100,40]'],
    // A sum adds a number to each row, and a product is the matrix product.
    ['limit(p*t + [[1, 2], [3, 4]], t, x)', '[[101,102],[23,24]]'],
    ['limit(p*t*[[1, 2], [3, 4]], t, x)', '[160,280]'],
    ['p*x*[[1, 2], [3, 4]]', '[160,280]'],
    ['limit(p*t + [1, 2, 3], t, x)', 'Error("incompatible-dimensions", "2 vs 3")'],
  ])('%s pairs the lists', (body, expected) => {
    expect(run(`f(x, p) = ${body}; f([1, 2], [100, 10])`)).toBe(expected);
  });

  // The whole list of points in place of `t` would divide 0 by 0.
  test.each([
    ['p*t + [2, 4] + sin(t)/t', '[1, 0]', '[102 + sin(1),5]'],
    ['p*t + [2, 4] + sin(t)/t', '[0, 1]', '[3,14 + sin(1)]'],
    ['p*sin(t)/t + [1, 2]*max(p)', '[1, 0]', '[100 + 100sin(1),210]'],
    ['p*sin(t)/t + [p[1], 2*p[1]]', '[0, 1]', '[200,200 + 10sin(1)]'],
    // The limit at 0 has no value.
    [
      'p*sin(1/t) + [1, 2]',
      '[0, 1]',
      '[lim_(t -> 0) {100sin(1 / t) + 1},2 + 10sin(1)]',
    ],
  ])('the limit of %s at %s, where a point is singular', (body, x, expected) => {
    expect(run(`f(x, p) = limit(${body}, t, x); f(${x}, [100, 10])`)).toBe(
      expected
    );
  });

  test.each([
    ['w', '3', '[7, 1]', '[w + 3,w + 8]', 'w + [3,8]'],
    [
      'w[1]',
      '[5, 6]',
      '[[1, 2], [3, 4]]',
      '[At(w, 1) + 3,At(w, 1) + 8]',
      'At(w, 1) + [3,8]',
    ],
  ])(
    'the derivative with the coefficient %s follows an assignment',
    (coefficient, scalar, list, split, whole) => {
      const start = (value: string) => {
        const ce = new ComputeEngine();
        run(
          `let w: any = ${value}; g() = D(j*[3, 8] + ${coefficient}*j, j)`,
          ce
        );
        return ce;
      };
      const ce = start(scalar);
      expect(run('g()', ce)).toBe(split);
      expect(run(`w = ${list}; g()`, ce)).toBe(whole);
      const other = start(list);
      expect(run('g()', other)).toBe(whole);
      expect(run(`w = ${scalar}; g()`, other)).toBe(split);
    }
  );
});
