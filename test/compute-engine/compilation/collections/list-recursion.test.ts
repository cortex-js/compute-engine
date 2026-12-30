/**
 * A function that builds a list one part at a time,
 *
 *     F(n) = if (g(n)) [a, b] else [...p(n), ...F(n + 1)]
 *
 * runs as a loop, in the interpreter and in the compiled JavaScript, whether or
 * not its parameters have a type (CE-5504). The compiled code gives the value
 * of the interpreter; the length of the list is not limited by the stack.
 */
import { ComputeEngine, compile } from '../../../../src/compute-engine';

type Json = any;

const POINTS = 'list<tuple<number, number>>';
const LAST: Json = ['Equal', 'n', ['Add', 'D', -1]];
const NEXT: Json = ['F', ['Add', 'n', 1]];

/** `F(n) = { n = D - 1: base, [...part, ...F(n + 1)] }`. */
const builder = (part: Json, base: Json = part): Json => [
  'Which',
  LAST,
  base,
  'True',
  ['ListJoin', part, NEXT],
];

function engine(
  signature: string | undefined,
  body: Json,
  params: Json[] = [['Typed', 'n', "'real'"]]
): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('D', 'real');
  if (signature) ce.declare('F', signature);
  ce.assign('F', ce.box(['Function', body, ...params]));
  return ce;
}

const code = (ce: ComputeEngine, call: Json, mode = 'strict') =>
  compile(ce.box(call), {
    to: 'javascript',
    fallback: false,
    mode,
  } as any) as any;

const LOOP = /_recurs\(/;

describe('the interpreter', () => {
  it.each(['real', 'integer', 'broadcastable<number>', undefined])(
    'builds 2,000 elements with a parameter of the type %s',
    (type) => {
      const ce = engine(
        undefined,
        builder(['List', 'n']),
        type ? [['Typed', 'n', `'${type}'`]] : ['n']
      );
      ce.iterationLimit = 10_000;
      ce.assign('D', 2000);
      expect(ce.box(['Length', ['F', 0]]).evaluate().re).toBe(2000);
    }
  );

  it('checks each next argument against the type of the parameter', () => {
    const ce = engine(
      undefined,
      [
        'Which',
        LAST,
        ['List', 'n'],
        'True',
        ['ListJoin', ['List', 'n'], ['F', ['Add', 'n', ['Rational', 1, 2]]]],
      ],
      [['Typed', 'n', "'integer'"]]
    );
    ce.assign('D', 3);
    expect(ce.box(['F', 0]).evaluate().toString()).toBe(
      ce
        .box(['F', ['Rational', 1, 2]])
        .evaluate()
        .toString()
    );
  });
});

describe('compiled JavaScript', () => {
  const cases: [string, string, Json, Json[]?, Json?][] = [
    [
      'points',
      `(real) -> ${POINTS}`,
      builder(['List', ['Tuple', 'n', ['Multiply', 2, 'n']]]),
    ],
    ['numbers', '(real) -> list<real>', builder(['List', ['Square', 'n']])],
    [
      'booleans',
      '(real) -> list<boolean>',
      builder(['List', ['Greater', 'n', 1]]),
    ],
    [
      'two elements at each call, and another last list',
      '(real) -> list<real>',
      builder(['List', 'n', ['Negate', 'n']], ['List', 7, 8, 9]),
    ],
    [
      'a part that is not a literal',
      '(real) -> list<real>',
      builder(['Range', 0, 'n'], ['List', 'n']),
    ],
    [
      'two last lists and two calls',
      '(real) -> list<real>',
      [
        'Which',
        LAST,
        ['List', 'n'],
        ['Greater', 'n', 100],
        ['List', -1],
        ['Equal', 'n', 1],
        ['ListJoin', ['List', 50], ['F', ['Add', 'n', 2]]],
        'True',
        ['ListJoin', ['List', 'n'], NEXT],
      ],
    ],
    [
      'a list that each call passes on',
      '(real, list<real>) -> list<real>',
      [
        'Which',
        LAST,
        ['List', ['At', 'L', 1]],
        'True',
        [
          'ListJoin',
          ['List', ['Multiply', 'n', ['At', 'L', 2]]],
          ['F', ['Add', 'n', 1], 'L'],
        ],
      ],
      [
        ['Typed', 'n', "'real'"],
        ['Typed', 'L', "'list<real>'"],
      ],
      ['F', 0, ['List', 10, 20]],
    ],
    [
      'two arguments that change together',
      '(real, real) -> list<real>',
      [
        'Which',
        LAST,
        ['List', 'a'],
        'True',
        ['ListJoin', ['List', 'a'], ['F', ['Add', 'n', 1], ['Add', 'a', 'n']]],
      ],
      [
        ['Typed', 'n', "'real'"],
        ['Typed', 'a', "'real'"],
      ],
      ['F', 0, 3],
    ],
    [
      'an argument that is a point',
      '(real, tuple<real, real>) -> list<real>',
      [
        'Which',
        LAST,
        ['List', ['At', 'p', 1]],
        'True',
        [
          'ListJoin',
          ['List', ['At', 'p', 1]],
          [
            'F',
            ['Add', 'n', 1],
            ['Tuple', ['At', 'p', 2], ['Add', ['At', 'p', 1], ['At', 'p', 2]]],
          ],
        ],
      ],
      [
        ['Typed', 'n', "'real'"],
        ['Typed', 'p', "'tuple<real, real>'"],
      ],
      ['F', 0, ['Tuple', 1, 1]],
    ],
  ];

  for (const [name, signature, body, params, call = ['F', 0]] of cases)
    it(`${name}: a loop, with the value of the interpreter`, () => {
      const ce = engine(signature, body, params);
      const c = code(ce, call);
      expect(c.preamble).toMatch(LOOP);
      for (const D of [1, 2, 6]) {
        ce.assign('D', D);
        const value = ce.box(call).evaluate();
        expect(JSON.stringify(c.run({ D }))).toBe(
          JSON.stringify(
            [...value.each()].map((x: any) =>
              x.operator === 'Tuple'
                ? x.ops.map((y: any) => y.re)
                : x.symbol
                  ? x.symbol === 'True'
                  : x.re
            )
          )
        );
      }
    });

  it('builds 100,000 points', () => {
    const ce = engine(
      `(real) -> ${POINTS}`,
      builder(['List', ['Tuple', 'n', 1]])
    );
    const list = code(ce, ['F', 0]).run({ D: 100_000 });
    expect(list.length).toBe(100_000);
    expect(list[99_999]).toEqual([99_999, 1]);
  });

  it('throws when no call is the last one', () => {
    const ce = engine('(real) -> list<real>', builder(['List', 'n']));
    expect(() => code(ce, ['F', 0]).run({ D: 2.5 })).toThrow(RangeError);
  });

  // The value of the call is read twice, so it is not only appended.
  it('keeps the recursion of a function of another form', () => {
    const ce = engine('(real) -> list<real>', [
      'Which',
      LAST,
      ['List', 1],
      'True',
      ['ListJoin', ['List', ['Length', NEXT]], NEXT],
    ]);
    const c = code(ce, ['F', 0]);
    expect(c.preamble).not.toMatch(LOOP);
    expect(c.run({ D: 4 })).toEqual([3, 2, 1, 1]);
  });
});

describe('the mode complex', () => {
  // `number` admits a complex value, so a list declared with elements of that
  // type can hold one.
  const ROOT: Json = ['List', ['Tuple', ['Sqrt', ['Subtract', 'n', 1]], 1]];
  const I = { re: 0, im: 1 };

  it('compiles a function whose list of numbers holds complex values', () => {
    const ce = engine(`(real) -> ${POINTS}`, ROOT);
    const c = code(ce, ['F', 'D'], 'complex');
    expect(c.run({ D: 0 })).toEqual([[I, 1]]);
    expect(c.run({ D: 5 })).toEqual([[2, 1]]);
  });

  it('compiles a recursion that builds such a list to a loop', () => {
    const ce = engine(`(real) -> ${POINTS}`, builder(ROOT));
    const c = code(ce, ['F', 0], 'complex');
    expect(c.preamble).toMatch(LOOP);
    expect(c.run({ D: 3 })).toEqual([
      [I, 1],
      [0, 1],
      [1, 1],
    ]);
    expect(c.run({ D: 10_000 }).length).toBe(10_000);
  });

  it('keeps a list of reals on the real lane', () => {
    const real = `(real) -> ${POINTS}`;
    const body = builder(['List', ['Tuple', 'n', ['Multiply', 2, 'n']]]);
    expect(code(engine(real, body), ['F', 0], 'complex').preamble).toBe(
      code(engine(real, body), ['F', 0]).preamble
    );
  });
});
