import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';
import type { MathJsonExpression } from '../../../../src/math-json/types';

describe('Named points', () => {
  /**
   * The derivative of a symbol that holds a point is the zero point, not the
   * scalar `0`, because `Add` of a point and a number is a type error. With
   * `p := (1, 2)`, the derivative of a coordinate of a sum, a product or a
   * call that reads `Evaluate(p)` gives the same value as with the literal point
   * `(1, 2)` in its place.
   *
   * The zero is built from the value when explicitly requested (an
   * absent element stays absent), otherwise from its type. A symbol whose
   * type cannot hold a point (a number, a list of numbers) keeps the scalar
   * `0`. The product rule leaves out the zero term of a constant point.
   *
   * The chain rule `F′(g)·g′` declines when the argument `g` is a point: the
   * partial derivative is then a gradient, and the product would give a
   * point for the derivative of a number (`Norm(p - (sin u, u))`).
   *
   * Corpus: the "Sorry" text of the Desmos document `art/2ki2hjsouf` (Tycho)
   * offsets a curve along its normal with `d/du S(u).y`, and pieces of the
   * curve add the named points `p_1` and `p_2`.
   */

  const ce = new ComputeEngine();
  ce.declare('p', {
    type: 'tuple<real, real>',
    value: ce.box(['Tuple', 1, 2]),
  });
  ce.declare('S', {
    type: 'list<tuple<real, real>>',
    value: ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]),
  });
  ce.declare('M', {
    type: 'list<tuple<real, real>>',
    value: ce.box(['List', ['Tuple', 1, 2], 'Missing']),
  });
  ce.declare('q', 'tuple<real, real>');
  ce.declare('V', { type: 'list<real>', value: ce.box(['List', 1, 2, 3]) });
  ce.parse('g(t, z) \\coloneq t^2 z').evaluate();

  const curve = ['Tuple', ['Sin', 'u'], ['Power', 'u', 2]];
  const u2 = ['Power', 'u', 2];

  function d(json: unknown): unknown {
    return ce.box(json as never).evaluate().json;
  }

  describe('CE-1115: the derivative of an expression with a named point', () => {
    test('a coordinate of a named point plus a curve', () => {
      expect(d(['D', ['PointY', ['Add', 'p', curve]], 'u'])).toEqual(
        d(['Multiply', 2, 'u'])
      );
      expect(d(['D', ['PointX', ['Add', 'p', curve]], 'u'])).toEqual([
        'Cos',
        'u',
      ]);
    });

    test('a coordinate of a named point times a function', () => {
      expect(
        d(['D', ['PointY', ['Multiply', u2, ['Evaluate', 'p']]], 'u'])
      ).toEqual(d(['Multiply', 4, 'u']));
    });

    test('a coordinate of a call with a named point as an argument', () => {
      expect(d(['D', ['PointY', ['g', 'u', ['Evaluate', 'p']]], 'u'])).toEqual(
        d(['Multiply', 4, 'u'])
      );
    });

    test('a coordinate of a named list of points times a function', () => {
      expect(
        d(['D', ['PointY', ['Multiply', u2, ['Evaluate', 'S']]], 'u'])
      ).toEqual(d(['List', ['Multiply', 4, 'u'], ['Multiply', 8, 'u']]));
    });

    test('a point bound by a Block, as a Desmos `with` binding', () => {
      expect(
        d([
          'Block',
          ['Declare', 'w', "'unknown'", ['Tuple', 1, 2]],
          ['D', ['PointY', ['Multiply', u2, ['Evaluate', 'w']]], 'u'],
        ])
      ).toEqual(d(['Multiply', 4, 'u']));
    });

    test('LaTeX: a function whose formula adds a named point', () => {
      const engine = new ComputeEngine();
      engine.assign('p_1', engine.box(['Tuple', 1, 2]));
      engine.parse('C(u) \\coloneq p_1 + (\\sin u, u^2)').evaluate();
      expect(engine.parse('\\frac{d}{du} C(u).y').evaluate().json).toEqual(
        engine.box(['Multiply', 2, 'u']).evaluate().json
      );
    });

    test('the derivative of a named point is the zero point', () => {
      expect(d(['D', 'p', 'u'])).toEqual(['Tuple', 0, 0]);
      // A point with no value: the zero is built from its type.
      expect(d(['D', 'q', 'u'])).toEqual(['Tuple', 0, 0]);
      expect(d(['D', ['Add', 'p', curve], 'u'])).toEqual(
        d(['Tuple', ['Cos', 'u'], ['Multiply', 2, 'u']])
      );
    });

    test('an absent element of a named list stays absent', () => {
      expect(d(['D', ['Multiply', u2, ['Evaluate', 'M']], 'u'])).toEqual(
        d([
          'List',
          ['Tuple', ['Multiply', 2, 'u'], ['Multiply', 4, 'u']],
          'Missing',
        ])
      );
    });

    test('a stored list has its value', () => {
      expect(d(['D', 'V', 'u'])).toEqual(['List', 0, 0, 0]);
      expect(d(['D', ['Multiply', 'u', 'V'], 'u'])).toEqual(['List', 1, 2, 3]);
      expect(d(['D', ['Multiply', 'u', ['Evaluate', 'V']], 'u'])).toEqual([
        'List',
        1,
        2,
        3,
      ]);
      // A declared length over the size limit of a differentiation: no zero
      // list is built.
      const engine = new ComputeEngine();
      engine.declare('W', 'vector<real^30000>');
      expect(engine.box(['D', 'W', 'u']).evaluate().json).toEqual(0);
    });

    test('the product rule leaves out the zero term of a constant point', () => {
      expect(d(['D', ['Multiply', u2, 'q'], 'u'])).toEqual(
        d(['Multiply', 2, 'u', 'q'])
      );
      // Every factor is constant: the result is the zero point.
      expect(d(['D', ['Multiply', 2, ['Evaluate', 'p']], 'u'])).toEqual([
        'Tuple',
        0,
        0,
      ]);
    });

    test('a function of a point argument', () => {
      // The norm of a written point has a value in its coordinates.
      for (const arg of [
        ['Subtract', 'p', ['Tuple', ['Sin', 'u'], 'u']],
        ['Subtract', ['Tuple', 1, 2], ['Tuple', ['Sin', 'u'], 'u']],
        ['Multiply', 'u', 'p'],
      ]) {
        const norm = (u: number) =>
          ce
            .box(['Norm', arg] as MathJsonExpression)
            .subs({ u })
            .N().re;
        const result = ce.box(['D', ['Norm', arg], 'u']).evaluate();
        for (const u of [0.4, 1.3])
          expect(result.subs({ u }).N().re).toBeCloseTo(
            (norm(u + 1e-6) - norm(u - 1e-6)) / 2e-6,
            5
          );
      }
      // With no value, the partial derivative with respect to a point is a
      // gradient: the chain rule cannot multiply it by the derivative of the
      // point.
      expect(
        ce.box(['D', ['f', ['Tuple', 'u', u2]], 'u']).evaluate().operator
      ).toBe('D');
    });

    test('a derivative key that gives a number for a point argument', () => {
      // The Jacobian of `G` is `2·I`, so the chain rule multiplies `2` by the
      // derivative of the point.
      const engine = new ComputeEngine();
      engine.declare('G', {
        signature: '(tuple<real, real>) -> tuple<real, real>',
        derivative: [['Function', 2, 'z']],
      });
      expect(
        engine.box(['D', ['G', ['Tuple', 'u', u2]], 'u']).evaluate().json
      ).toEqual(engine.box(['Tuple', 2, ['Multiply', 4, 'u']]).evaluate().json);
    });

    test('a constant point inside a call that gives a number', () => {
      // `h(u, (1, 2))` is a number: the chain rule of `k` applies.
      const engine = new ComputeEngine();
      engine.declare('h', '(real, tuple<real, real>) -> real');
      engine.declare('k', '(real) -> real');
      const result = engine
        .box(['D', ['k', ['h', 'u', ['Tuple', 1, 2]]], 'u'])
        .evaluate();
      expect(result.operator).toBe('Multiply');
    });
  });
});

describe('Joined lists', () => {
  /**
   * The derivative of a `ListJoin` (the canonical form of a list literal with
   * a spread, and the form of a Desmos `join`) is the `ListJoin` of the
   * derivatives of its operands: a single point is one element, and a list,
   * or an expression whose value is a list (a `Block`), gives its elements.
   * A coordinate accessor of the join then reads the derivative of each
   * element, in order. Before this rule, each of these derivatives stayed
   * `D(…)` unevaluated.
   *
   * A `ListJoin` with an operand that is a set or a string declines: the
   * derivative of a set does not keep the order or the number of its
   * elements.
   *
   * Corpus: the "Sorry" text of the Desmos document `art/2ki2hjsouf` (Tycho)
   * is `join(piece_1, …, piece_25)`, offset along its normal with
   * `d/du S(u).y`.
   */

  const ce = new ComputeEngine();

  const a = ['Tuple', 'u', ['Power', 'u', 2]];
  const b = ['Tuple', 'u', ['Power', 'u', 3]];
  const c = ['Tuple', ['Sin', 'u'], ['Cos', 'u']];
  /** A Desmos `with` binding whose value is a list of points. */
  const W = [
    'Block',
    ['Declare', 'k', "'unknown'", 2],
    ['List', ['Tuple', 'u', ['Multiply', 'k', 'u']], b],
  ];

  function d(json: unknown): unknown {
    return ce.box(json as never).evaluate().json;
  }

  describe('CE-1116: the derivative of a ListJoin', () => {
    test('a coordinate of a join of single points', () => {
      expect(d(['D', ['PointY', ['ListJoin', a, b]], 'u'])).toEqual(
        d(['List', ['Multiply', 2, 'u'], ['Multiply', 3, ['Power', 'u', 2]]])
      );
    });

    test('a coordinate of a join of a point and a list of points', () => {
      expect(
        d(['D', ['PointX', ['ListJoin', a, ['List', b, c]]], 'u'])
      ).toEqual(['List', 1, 1, ['Cos', 'u']]);
    });

    test('a coordinate of a join with a Block whose value is a list', () => {
      expect(d(['D', ['PointY', ['ListJoin', ['List', a], W]], 'u'])).toEqual(
        d(['List', ['Multiply', 2, 'u'], 2, ['Multiply', 3, ['Power', 'u', 2]]])
      );
    });

    test('the join itself gives a list of the derivative points', () => {
      expect(d(['D', ['ListJoin', a, b], 'u'])).toEqual(
        d([
          'List',
          ['Tuple', 1, ['Multiply', 2, 'u']],
          ['Tuple', 1, ['Multiply', 3, ['Power', 'u', 2]]],
        ])
      );
    });

    test('a constant point and a constant list give zero points', () => {
      expect(
        d([
          'D',
          [
            'PointY',
            [
              'ListJoin',
              a,
              ['Tuple', 1, 2],
              ['List', ['Tuple', 3, 4], ['Tuple', 5, 6]],
            ],
          ],
          'u',
        ])
      ).toEqual(d(['List', ['Multiply', 2, 'u'], 0, 0, 0]));
    });

    test('a selector of the join reads the same element', () => {
      expect(d(['D', ['At', ['ListJoin', a, b], 2], 'u'])).toEqual(
        d(['Tuple', 1, ['Multiply', 3, ['Power', 'u', 2]]])
      );
      expect(d(['D', ['Last', ['ListJoin', a, ['List', b, c]]], 'u'])).toEqual(
        d(['Tuple', ['Cos', 'u'], ['Negate', ['Sin', 'u']]])
      );
    });

    test('a join with a set or a string is the list of the elements', () => {
      // A point is one element of the join
      // (`docs/plans/2026-11-29-tuple-as-value.md`, decision D9).
      const withSet = d([
        'D',
        ['ListJoin', a, ['SetFrom', ['List', 'u', ['Add', 'u', 1]]]],
        'u',
      ]);
      expect(withSet).toEqual(['List', d(['D', a, 'u']), 1, 1]);
      // A character has no derivative.
      const withString = d(['D', ['ListJoin', a, "'ab'"], 'u']) as unknown[];
      expect(withString.length).toBe(4);
      expect(withString[1]).toEqual(d(['D', a, 'u']));
      expect(JSON.stringify(withString[2])).toMatch(/^\["D"/);
    });
  });

  describe('CE-4531: a computed operand of a join', () => {
    const run = (source: string) =>
      String(executeEpsil(new ComputeEngine(), source).value);

    test.each([
      ['D([...take([x, y], 2)], x)', '[1,0]'],
      ['D([x, ...take([x], 1)], x)', '[1,1]'],
      ['D(join([x], take([x, y], 2)), x)', '[1,1,0]'],
      ['D(join([x], [y, x]), x)', '[1,0,1]'],
    ])('%s is %s', (source, expected) => {
      expect(run(source)).toBe(expected);
      expect(run(`let x = 5\n${source}`)).toBe(expected);
    });

    test.each([
      ['D([...sin(take([x, y], 2)), x], x)', '[cos(x),0,1]'],
      ['D([...map(t => t * x, 1..3), x], x)', '[1,2,3,1]'],
      ['D([[...take([x, y], 2)], [x, x]], x)', '[[1,0],[1,1]]'],
      ['D([...take([x^2, y], 2)], x, x)', '[2,0]'],
    ])('%s is %s', (source, expected) => {
      expect(run(source)).toBe(expected);
    });

    test('the count of the operand is read at each evaluation', () => {
      expect(
        run(`let c = 2
f(t) = [...take([t, y, t], c)]
let a = Derivative(f, 1)(5)
c = 3
let b = Derivative(f, 1)(5)
(a, b)`)
      ).toBe('([1,0], [1,0,1])');
    });

    test.each([
      // `x` has no order with 2, so the elements are not known.
      'D([...sort([x, 2]), x], x)',
      // `x` is an element for some values of `x` only.
      'D([...filter([x, 7], t => t > 4), x], x)',
      'D([...takeWhile([x, 7], t => t > 4), x], x)',
    ])('%s stays unevaluated', (source) => {
      expect(run(source)).toMatch(/^D\(/);
    });

    test.each([
      'map(t => t * x, 1..30000)',
      // A count that is not known before the walk.
      'map(t => t * x, filter(1..30000, t => t > 0))',
    ])('a long list has its derivative element by element: %s', (list) => {
      const d = `D([...${list}, x], x)`;
      expect(run(`${d}[7]`)).toBe('7');
      expect(run(`${d}[30001]`)).toBe('1');
    });

    test('a function with no body is an operand with no value', () => {
      const ce = new ComputeEngine();
      ce.declare('g', '(number) -> list<number>');
      const value = (source: string) => String(executeEpsil(ce, source).value);
      expect(value('D([...take(g(x), 2), x], x)')).toMatch(/^D\(/);
      expect(value('D([...(2 * g(x)), x], x)')).toMatch(
        /^ListJoin\(.*Derivative\(g, 1\).*, \[1\]\)$/
      );
    });

    test('an operand with an effect is evaluated once', () => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('tick', {
        signature: '(number) -> boolean',
        pure: false,
        evaluate: () => {
          calls += 1;
          return ce.True;
        },
      });
      const value = executeEpsil(
        ce,
        'D([...filter([x, 2], t => tick(t)), x], x)'
      ).value;
      expect(String(value)).toBe('[1,0,1]');
      // One call for each element of `[x, 2]`.
      expect(calls).toBe(2);
    });
  });
});

describe('Per-element differentiation budgets', () => {
  /**
   * The size limit of the differentiator (`MAX_DERIVATIVE_NODES`,
   * symbolic/derivative.ts) applies to each element of a list. The derivative
   * of a list is the list of the derivatives of its elements, so its size
   * grows with the number of elements. With one limit for the whole list, a
   * curve made of 14 or more small cubic Bezier pieces was refused (the
   * derivative stayed `D(…)`), although each piece alone was differentiated.
   *
   * One element whose derivative passes the limit still makes the whole
   * derivative decline.
   *
   * Corpus: the "Sorry" text of the Desmos document `art/2ki2hjsouf` (Tycho)
   * is a list of 29 such pieces, offset along its normal.
   */

  /** A literal list of 31 points, different for each `seed`. */
  function points(seed: number): unknown {
    return [
      'List',
      ...Array.from({ length: 31 }, (_, i) => [
        'Tuple',
        +(Math.sin(seed * 31 + i) * 4).toFixed(3),
        +(Math.cos(seed * 17 + i) * 4).toFixed(3),
      ]),
    ];
  }

  /** One cubic Bezier piece, read from `points(seed)` by `At(P, 3⌈u⌉ + j)`. */
  function piece(seed: number): unknown {
    const list = points(seed);
    const frac = ['Add', 'u', ['Negate', ['Floor', 'u']]];
    const s = ['Add', 1, ['Negate', frac]];
    const at = (j: number) => [
      'At',
      list,
      ['Add', ['Multiply', 3, ['Ceil', 'u']], j],
    ];
    return [
      'Add',
      ['Multiply', at(1), ['Power', frac, 3]],
      ['Multiply', 3, frac, at(0), ['Power', s, 2]],
      ['Multiply', 3, s, at(-1), ['Power', frac, 2]],
      ['Multiply', at(-2), ['Power', s, 3]],
    ];
  }

  /** `(x + e) / (1 + x·e)`, nested `depth` times, starting from `x`. At depth
   * 6 its first derivative passes the size limit. */
  function nestedQuotient(depth: number): unknown {
    let e: unknown = 'x';
    for (let i = 0; i < depth; i++)
      e = ['Divide', ['Add', 'x', e], ['Add', 1, ['Multiply', 'x', e]]];
    return e;
  }

  function hasD(json: unknown): boolean {
    return JSON.stringify(json).includes('"D"');
  }

  const PIECE_COUNT = 16;
  const pieces = Array.from({ length: PIECE_COUNT }, (_, k) => piece(k + 1));

  describe('CE-1117: the derivative size limit applies to each list element', () => {
    test('a list of 16 Bezier pieces is differentiated, each as the piece alone', () => {
      const ce = new ComputeEngine();
      const d = (body: unknown) =>
        ce
          .box(['D', ['Multiply', 'v', ['PointX', body]], 'u'] as never)
          .evaluate();
      const list = d(['List', ...pieces]);
      expect(hasD(list.json)).toBe(false);
      expect(list.operator).toBe('List');
      expect(list.nops).toBe(PIECE_COUNT);
      for (let k = 0; k < PIECE_COUNT; k++) {
        const alone = d(pieces[k]);
        expect(hasD(alone.json)).toBe(false);
        expect(list.ops![k].isSame(alone)).toBe(true);
      }
    });

    test('a Join of 16 Bezier pieces is differentiated', () => {
      const ce = new ComputeEngine();
      const result = ce
        .box(['D', ['PointX', ['Join', ...pieces]], 'u'] as never)
        .evaluate();
      expect(hasD(result.json)).toBe(false);
      expect(result.operator).toBe('List');
      expect(result.nops).toBe(PIECE_COUNT);
    });

    test('one element over the limit still makes the list decline', () => {
      // An element under the limit would make the list and the Join be
      // differentiated, so these checks also show that the derivative of
      // `nestedQuotient(6)` passes the limit.
      const ce = new ComputeEngine();
      const inList = ce
        .box(['D', ['List', 'x', nestedQuotient(6)], 'x'] as never)
        .evaluate();
      expect(inList.operator).toBe('D');
      const inJoin = ce
        .box([
          'D',
          ['Join', ['List', 'x'], ['List', nestedQuotient(6)]],
          'x',
        ] as never)
        .evaluate();
      expect(inJoin.operator).toBe('D');
    });

    test('an element kept as a D placeholder over the limit makes the list decline', () => {
      // `D(Hold(e), x)` is not computed and stays as a placeholder that holds
      // `e`. Here `e` has more than 25 000 nodes.
      const ce = new ComputeEngine();
      const big = [
        'Add',
        ...Array.from({ length: 9000 }, (_, i) => ['Multiply', 'x', `a${i}`]),
      ];
      const result = ce
        .box(['D', ['List', 'x', ['Hold', big]], 'x'] as never)
        .evaluate();
      expect(result.operator).toBe('D');
    });

    test('a list does not raise the limit of an operand after it', () => {
      // The list of 8 elements comes before the operand over the limit, and
      // then after it: both orders decline, as the operand alone does. The
      // operand passes the limit of its footprint (the nodes it builds), so
      // this test covers that limit, not the limit of the size of a result.
      const ce = new ComputeEngine();
      const list = ['List', 'x', 'x', 'x', 'x', 'x', 'x', 'x', 'x'];
      for (const ops of [
        [list, nestedQuotient(6)],
        [nestedQuotient(6), list],
      ]) {
        const result = ce
          .box(['D', ['Tuple', ...ops], 'x'] as never)
          .evaluate();
        expect(result.operator).toBe('D');
      }
    });

    test('a list of small elements, and a nested list, are unchanged', () => {
      const ce = new ComputeEngine();
      const result = ce
        .box([
          'D',
          [
            'List',
            ['Power', 'x', 2],
            ['Sin', 'x'],
            ['List', 'x', ['Power', 'x', 3]],
          ],
          'x',
        ] as never)
        .evaluate();
      expect(result.json).toEqual([
        'List',
        ['Multiply', 2, 'x'],
        ['Cos', 'x'],
        ['List', 1, ['Multiply', 3, ['Power', 'x', 2]]],
      ]);
    });
  });
});

describe('A variable passed to a broadcastable parameter (CE-3526)', () => {
  /**
   * The variable that `D` binds takes its type from its uses: passed to a
   * function with a `broadcastable<number>` parameter, it is
   * `broadcastable<number>`, so a call that reads it could be a call on a
   * list. A derivative is taken with respect to a number, so it has the
   * value that it has when the parameter is `real`.
   *
   * Corpus: the "Sorry" text of the Desmos document `art/2ki2hjsouf`
   * (Tycho). Its rows are `R_3((S(u).x + … d/du S(u).y, …)[r], …) + T`, a
   * list of 29 points. When Tycho states `broadcastable<number>` for the
   * parameter of `S`, each derivative stayed `D(…)`, the `R_3` call stayed a
   * `PointList` and the row stayed a sum of two terms.
   */

  const ce = new ComputeEngine();
  ce.declare('u', 'real');
  ce.declare('v', 'real');
  const define = (name: string, signature: string, body: unknown) => {
    ce.declare(name, signature);
    ce.assign(name, ce.box(['Function', body, 't'] as never));
  };
  ce.declare('P', {
    type: 'list<tuple<real, real>>',
    value: ce.box([
      'List',
      ['Tuple', 0, 1],
      ['Tuple', 2, 3],
      ['Tuple', 4, 1],
      ['Tuple', 6, 0],
    ]),
  });
  define('b', '(t: broadcastable<real>) -> tuple<real, real>', [
    'Tuple',
    't',
    ['Square', 't'],
  ]);
  // A curve that joins pieces, as the "Sorry" text does: a piece reads the
  // list `P` at an index that depends on `t`.
  const curve = [
    'ListJoin',
    [
      'Add',
      [
        'Multiply',
        ['Subtract', 1, ['Mod', 't', 1]],
        ['At', 'P', ['Ceil', 't']],
      ],
      ['Multiply', ['Mod', 't', 1], ['At', 'P', ['Add', ['Ceil', 't'], 1]]],
    ],
    ['List', ['Tuple', ['Multiply', 2, 't'], 1]],
    ['b', 't'],
  ];
  define(
    'S',
    '(t: broadcastable<number>) -> list<tuple<number, number>>',
    curve
  );
  define('S_r', '(t: real) -> list<tuple<number, number>>', curve);
  ce.declare('R', {
    type: '(p: broadcastable<tuple<real, real, real>>, a: broadcastable<number>) -> tuple<number, number, number>',
  });
  ce.assign(
    'R',
    ce.box([
      'Function',
      [
        'PointList',
        [
          'Subtract',
          ['Multiply', ['PointX', 'p'], ['Cos', 'a']],
          ['Multiply', ['PointY', 'p'], ['Sin', 'a']],
        ],
        [
          'Add',
          ['Multiply', ['PointX', 'p'], ['Sin', 'a']],
          ['Multiply', ['PointY', 'p'], ['Cos', 'a']],
        ],
        ['PointZ', 'p'],
      ],
      'p',
      'a',
    ] as never)
  );
  /** The row of the corpus, with the curve `s`. */
  const row = (s: string) => [
    'Add',
    [
      'R',
      [
        'At',
        [
          'PointList',
          [
            'Add',
            ['PointX', [s, 'u']],
            ['Multiply', 'v', ['D', ['PointY', [s, 'u']], 'u']],
          ],
          ['PointY', [s, 'u']],
          0.4,
        ],
        ['Range', 1, 3],
      ],
      0.5,
    ],
    ['Tuple', 5, 6, 4],
  ];
  const at = (json: unknown, u: number, v = 0.5) =>
    ce
      .box(json as never)
      .evaluate()
      .subs({ u: ce.number(u), v: ce.number(v) })
      .N().json;

  test('the row of the corpus is a list of points', () => {
    const value = ce.box(row('S') as never).evaluate();
    expect(value.operator).toBe('List');
    expect(value.nops).toBe(3);
    expect(value.type.toString()).toBe('list<tuple<real, real, real>^3>');
    // The same value as with a parameter of type `real`.
    for (const u of [0.3, 2.7])
      expect(at(row('S'), u)).toEqual(at(row('S_r'), u));
  });

  test('the derivative of a coordinate of the curve', () => {
    const json = ['D', ['PointY', ['S', 'u']], 'u'];
    expect(ce.box(json as never).evaluate().operator).toBe('List');
    // At u = 0.3 the first piece goes from (0, 1) to (2, 3).
    expect(at(json, 0.3)).toEqual(['List', 2, 0, 0.6]);
  });

  test('a function of a point', () => {
    define('f', '(t: broadcastable<real>) -> any', [
      'Tuple',
      ['Square', 't'],
      ['Multiply', 2, 't'],
    ]);
    define('g', '(t: broadcastable<real>) -> any', [
      'List',
      ['Tuple', ['Square', 't'], ['Multiply', 2, 't']],
      ['Tuple', ['Multiply', 3, 't'], 1],
    ]);
    const d = (json: unknown) => ce.box(json as never).evaluate().json;
    expect(d(['D', ['PointY', ['f', 'u']], 'u'])).toEqual(2);
    expect(d(['D', ['PointY', ['g', 'u']], 'u'])).toEqual(['List', 2, 0]);
  });

  test('a variable declared broadcastable is written back', () => {
    ce.declare('w', 'broadcastable<real>');
    expect(
      ce.box(['D', ['Power', 'w', 3], 'w'] as never).evaluate().json
    ).toEqual(['Multiply', 3, ['Power', 'w', 2]]);
    // The stand-in of `w` does not take the name of another variable.
    ce.declare('w_1', 'real');
    expect(
      ce.box(['D', ['Power', 'w', 3], 'w', 'w_1'] as never).evaluate().json
    ).toEqual(0);
  });

  test('the stand-in does not take the name of a global of a called body', () => {
    ce.declare('u_1', 'real');
    ce.declare('u_scalar', 'real');
    define('k', '(t: broadcastable<real>) -> real', [
      'Add',
      't',
      'u_1',
      'u_scalar',
    ]);
    expect(ce.box(['D', ['k', 'u'], 'u'] as never).evaluate().json).toEqual(1);
  });

  test('CE-3683: a free u in a called body is the variable of D', () => {
    define('product', '(t: broadcastable<real>) -> real', [
      'Multiply',
      't',
      'u',
    ]);
    expect(at(['D', ['product', 'u'], 'u'], 3)).toBe(6);
  });

  test('CE-3683: a parameter named u still allows a scalar argument', () => {
    ce.declare('curve', '(u: broadcastable<real>) -> any');
    ce.assign(
      'curve',
      ce.box(['Function', ['Tuple', 'u', ['Square', 'u']], 'u'])
    );
    expect(at(['D', ['PointY', ['curve', 'u']], 'u'], 3)).toBe(6);
  });

  test('a derivative left unevaluated keeps the variable', () => {
    define('h', '(t: broadcastable<real>) -> real', ['Square', 't']);
    // `D(Mod(u, 2, 1), u)` stays unevaluated, with respect to `u`: a
    // derivative with respect to the stand-in of `u` would be `0`.
    expect(
      ce
        .box(['D', ['Add', ['h', 'u'], ['Mod', 'u', 2, 1]], 'u'] as never)
        .evaluate().json
    ).toEqual(['Add', ['Multiply', 2, 'u'], ['D', ['Mod', 'u', 2, 1], 'u']]);
  });
});

describe('The derivative of a point-typed symbol (CE-3848)', () => {
  /**
   * The derivative of a point symbol has the same shape as the point. The
   * type was `number`, so a function `p ↦ D(p, u)` with a point parameter
   * had the result type `number`, which contradicted its value.
   *
   * A symbol declared `broadcastable<tuple<…>>` is a point or an array of
   * points. Without a value to settle the shape, the derivative stays
   * unevaluated.
   *
   * Corpus: `b_umpLayer` of the Desmos document `art/ks9ty4ijnv` (Tycho)
   * passes `\frac{d}{du}p` for a parameter `p` stated
   * `broadcastable<tuple<number, number, number>>`.
   */
  const point = 'tuple<number, number, number>';
  const broadcastPoint = `broadcastable<${point}>`;

  test('a point symbol: the type and the value are a point', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    ce.declare('q', point);
    const d = ce.box(['D', 'q', 'u']);
    expect(d.type.toString()).toBe(point);
    expect(d.evaluate().toString()).toBe('(0, 0, 0)');
  });

  test('a function of a point parameter has a point result', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    for (const decl of [point, broadcastPoint]) {
      const f = ce.box([
        'Function',
        ['D', 'p', 'u'],
        ['Typed', 'p', `'${decl}'`],
      ] as never);
      expect(f.type.toString()).toBe(`(p: ${decl}) -> ${point}`);
      expect(
        ce
          .box(['Apply', f, ['Tuple', 1, 2, 3]])
          .evaluate()
          .toString()
      ).toBe('(0, 0, 0)');
    }
    const g = ce.box([
      'Function',
      ['D', 'p', 'u'],
      ['Typed', 'p', `'${broadcastPoint}'`],
    ] as never);
    expect(
      ce
        .box(['Apply', g, ['List', ['Tuple', 1, 2, 3], ['Tuple', 4, 5, 6]]])
        .evaluate()
        .toString()
    ).toBe('[(0, 0, 0),(0, 0, 0)]');
  });

  test('a point alias: the type has no range, and keeps a name without one', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    ce.declareType('P', 'tuple<real<1..>, real<1..>>', { alias: true });
    ce.declareType('V', 'tuple<real, real>', { alias: true });
    ce.declare('q', 'P');
    ce.declare('w', 'V');
    const dq = ce.box(['D', 'q', 'u']);
    expect(dq.type.toString()).toBe('tuple<real, real>');
    expect(dq.evaluate().toString()).toBe('(0, 0)');
    expect(ce.box(['D', 'w', 'u']).type.toString()).toBe('V');
  });

  test('an excluded value through an alias is removed from the type', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    ce.declareType('Scalar', 'real', { alias: true });
    ce.declare('q', 'tuple<Scalar & !0, Scalar & !0>');
    const d = ce.box(['D', 'q', 'u']);
    expect(d.type.toString()).toBe('tuple<real, real>');
    expect(d.evaluate().toString()).toBe('(0, 0)');
  });

  test('a broadcastable point symbol: the derivative declines', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    ce.declare('q', broadcastPoint);
    const d = ce.box(['D', 'q', 'u']);
    expect(d.type.toString()).toBe(broadcastPoint);
    expect(d.evaluate().operator).toBe('D');
  });

  test('an undeclared symbol: the derivative is a number or a point', () => {
    // `\dot{x}` is `D(x, t)` with an undeclared `x`, which can name a point
    // (CE-3862). An equation of it stays a boolean.
    const ce = new ComputeEngine();
    expect(ce.box(['D', 'x', 't']).type.toString()).toBe('number | tuple');
    expect(
      ce.box(['Equal', ['D', 'x', 't'], ['Negate', 'x']]).type.toString()
    ).toBe('boolean');
  });
});

describe('The derivative of a symbol of numbers (CE-3848)', () => {
  /**
   * The derivative of a symbol whose type cannot hold a point is the scalar
   * `0`, also for a list or a matrix of numbers, so its type is `number`.
   * A symbol that can be a number or a point has no zero of one shape, and
   * its derivative stays unevaluated.
   */
  test.each(['list<real>', 'vector<real^3>', 'matrix<real^(2x2)>'])(
    '%s: the type and the value are a number',
    (decl) => {
      const ce = new ComputeEngine();
      ce.declare('u', 'real');
      ce.declare('q', decl);
      const d = ce.box(['D', 'q', 'u']);
      expect(d.type.toString()).toBe('number');
      expect(d.evaluate().toString()).toBe('0');
    }
  );

  test.each(['list', 'list<any>'])(
    '%s: the type admits the scalar 0 that the derivative gives',
    (decl) => {
      const ce = new ComputeEngine();
      ce.declare('u', 'real');
      ce.declare('q', decl);
      const d = ce.box(['D', 'q', 'u']);
      expect(d.type.toString()).toBe(`${decl} | number`);
      expect(d.evaluate().toString()).toBe('0');
    }
  );

  test('a function next to a variable that is not its parameter is an error', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    const d = ce.box([
      'D',
      ['Function', ['List', 't', ['Square', 't']], 't'],
      'u',
    ]);
    expect(d.evaluate().toString()).toBe(
      'Error("unexpected-argument", "the operand is a function: write its value, as in `f(u)`, and name `u`")'
    );
  });

  test('a number or a point: the derivative declines', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    ce.declare('q', 'real | tuple<real, real>');
    const d = ce.box(['D', 'q', 'u']);
    expect(d.type.toString()).toBe('real | tuple<real, real>');
    expect(d.evaluate().operator).toBe('D');
  });
});

describe('An element of a written-out list (CE-3922)', () => {
  test('the element of a matrix parameter', () => {
    const source = `
      function f(g) { D(g[1][2], y) }
      let first = f([[x, y], [x, y]])
      function h(g) { D(g[1][2], x) }
      let second = h([[1, 2], [1, x]])
      let third = h([[1, x^2], [1, x]])
      (first, second, third)`;
    const { value } = executeEpsil(new ComputeEngine(), source);
    expect(value?.toString()).toBe('(1, 0, 2x)');
  });

  const rows: MathJsonExpression = [
    'List',
    ['List', 'x', 'y'],
    ['List', ['Square', 'y'], 1],
  ];
  // The symbols have no known type, so the scalar `0` in the derivative
  // of a row does not tell whether it stands for a number or for a point.
  test.each<[string, MathJsonExpression, string]>([
    ['At of At', ['At', ['At', rows, 1], 2], '1'],
    ['negative indexes', ['At', ['At', rows, -1], -2], '2y'],
    ['At with two indexes', ['At', rows, 1, 2], '1'],
    ['First', ['First', ['List', 'x', 'y']], '0'],
    ['Second', ['Second', ['List', 'x', 'y']], '1'],
    ['Third', ['Third', ['List', 'x', 1, 'y']], '1'],
    ['Last of First', ['Last', ['First', rows]], '1'],
    [
      'a row of a list of matrices',
      ['At', ['At', ['List', rows], 1], 1],
      '[0,1]',
    ],
    [
      'a coordinate of a point',
      ['PointY', ['First', ['List', ['Tuple', 'x', 'y']]]],
      '1',
    ],
    ['an absent element', ['First', ['List', 'Missing', 'y']], '"Missing"'],
  ])('%s', (_name, element, expected) => {
    const ce = new ComputeEngine();
    expect(ce.box(['D', element, 'y']).evaluate().toString()).toBe(expected);
  });

  test('a constant element that is a stored list gives a list of zeros', () => {
    const ce = new ComputeEngine();
    ce.assign('V', ce.box(['List', 1, 2]));
    const list: MathJsonExpression = ['List', 'V', ['List', 'x', 1]];
    for (const element of [
      ['First', list],
      ['At', list, 1],
    ])
      expect(
        ce
          .box(['D', element as MathJsonExpression, 'x'])
          .evaluate()
          .toString()
      ).toBe('[0,0]');
  });

  test.each([
    ['first([v, [x, 1]])', '[0,0]'],
    ['[[v, [x, 1]], [v, v]][1, 1]', '[0,0]'],
    ['first([1..3, [x, 1]])', '[0,0,0]'],
    ['norm([w, [x, 1]][1])', '0'],
    ['max([w, [x, 1]][1])', '0'],
    ['x * norm([w, [x, 1]][1])', '5'],
  ])('a constant list in a formula: D(%s, x)', (formula, expected) => {
    const source = `
      let v = [1, 2]
      let w: vector<integer^2> = [3, 4]
      D(${formula}, x)`;
    const { value } = executeEpsil(new ComputeEngine(), source);
    expect(value?.toString()).toBe(expected);
  });

  test('a constant element that is a call with a point value', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(real) -> tuple<real, real>');
    ce.declare('y', 'real');
    const d = ce.box([
      'D',
      ['First', ['List', ['g', 'y'], ['Tuple', 'x', 'x']]],
      'x',
    ]);
    expect(d.evaluate().toString()).toBe('(0, 0)');
  });

  test('a user function with the name of a selector is not read as one', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'First',
      ce.box(['Function', ['List', 't', ['Square', 'x']], 't'])
    );
    const d = ce.box([
      'D',
      ['At', ['First', ['List', 'x', ['List', 1, 1]]], 1],
      'x',
    ]);
    expect(d.evaluate().toString()).not.toBe('0');
  });
});

describe('CE-4232: a coefficient whose type allows a number and a point', () => {
  // The inferred type of `w` in `let v = k; let w = v + 1` is a union with a
  // number and a tuple. The zero of `w` is read from its value.
  const run = (source: string): string => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value!.toString();
  };

  test.each([
    ['g(3)', '4'],
    ['g(m)', 'm + 1'],
  ])('a local computed from a variable of the outer block: %s', (call, value) =>
    expect(
      run(
        `function g(k) { let v = k; do { let w = v + 1; D(w*u, u) } }\n${call}`
      )
    ).toBe(value)
  );

  test.each([
    ['g(3)', '4'],
    ['g(m)', 'm + 1'],
  ])('an inner local with the name of the parameter: %s', (call, value) =>
    expect(
      run(
        `function g(k) { let v = k; do { let k = v + 1; D(k*u, u) } }\n${call}`
      )
    ).toBe(value)
  );

  test.each([
    ['g(3)', '12u'],
    ['g(m)', '4m * u'],
    // The `u` of the caller is the variable: the derivative of `2u * u^2`.
    ['g(u)', '6u^2'],
    ['g((1, 2))', '(4u, 8u)'],
    ['g((m, 2))', '(4m * u, 8u)'],
    ['g([(1, 2), (3, 4)])', '[(4u, 8u),(12u, 16u)]'],
  ])('D(w*u^2, u) with `w = 2k` in %s', (call, value) =>
    expect(
      run(`function g(k) { let v = k; let w = 2*v; D(w*u^2, u) }\n${call}`)
    ).toBe(value)
  );

  test('a constant point is added to a curve', () => {
    expect(
      run(
        `function g(k) { let v = k; let w = 2*v; D(w + (sin(u), u^2), u) }\n[g((1, 2)), g((m, 2))]`
      )
    ).toBe('[(cos(u), 2u),(cos(u), 2u)]');
  });

  test.each([
    ['w/u', '[(-1 / u^2, -2 / u^2),(-3 / u^2, -4 / u^2)]'],
    ['w*u^2', '[(2u, 4u),(6u, 8u)]'],
    ['w + u*w', '[(1, 2),(3, 4)]'],
  ])('a list of points in a local of type any: D(%s, u)', (body, value) =>
    expect(
      run(
        `function g(k) { let w: any = k; D(${body}, u) }\ng([(1, 2), (3, 4)])`
      )
    ).toBe(value)
  );

  test('the zero follows the value of a variable that is assigned again', () => {
    const ce = new ComputeEngine();
    ce.declare('w', 'number | tuple<number, number>');
    const product = ce.box(['D', ['Multiply', 'w', ['Square', 'u']], 'u']);
    const sum = ce.box(['D', ['Add', 'w', ['Tuple', ['Sin', 'u'], 'u']], 'u']);
    // With no value, the zero of `w` is not known.
    expect(product.evaluate().has('D')).toBe(true);
    ce.assign('w', 4);
    expect(product.evaluate().toString()).toBe('8u');
    expect(sum.evaluate().isValid).toBe(false);
    ce.assign('w', ce.box(['Tuple', 1, 2]));
    expect(product.evaluate().toString()).toBe('(2u, 4u)');
    expect(sum.evaluate().toString()).toBe('(cos(u), 1)');
  });

  test('the zero follows a variable that the value reads', () => {
    const ce = new ComputeEngine();
    const type = 'number | tuple<number, number> | list<tuple<number, number>>';
    ce.declare('w', type);
    ce.declare('p', type);
    ce.assign('w', ce.symbol('p'));
    const sum = ce.box(['D', ['Add', 'w', ['Tuple', ['Sin', 'u'], 'u']], 'u']);
    const point = ce.box(['Tuple', 1, 2]);
    ce.assign('p', point);
    expect(sum.evaluate().toString()).toBe('(cos(u), 1)');
    ce.assign('p', ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    expect(sum.evaluate().toString()).toBe('[(cos(u), 1),(cos(u), 1)]');
    ce.assign('p', point);
    expect(sum.evaluate().toString()).toBe('(cos(u), 1)');
  });

  test('the zero in a nested derivative that was evaluated before follows a variable that the value reads', () => {
    const ce = new ComputeEngine();
    const type = 'number | tuple<number, number> | list<tuple<number, number>>';
    ce.declare('w', type);
    ce.declare('p', type);
    ce.assign('w', ce.symbol('p'));
    const inner = ce.box([
      'D',
      ['Add', 'w', ['Tuple', ['Sin', 'u'], ['Square', 'u']]],
      'u',
    ]);
    const outer = ce.function('D', [inner, ce.symbol('u')]);
    ce.assign('p', ce.box(['Tuple', 1, 2]));
    // The derivative of `outer` uses the record of `inner`.
    expect(inner.evaluate().toString()).toBe('(cos(u), 2u)');
    expect(outer.evaluate().toString()).toBe('(-sin(u), 2)');
    ce.assign('p', ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    expect(outer.evaluate().toString()).toBe('[(-sin(u), 2),(-sin(u), 2)]');
  });

  test('a coefficient whose value has an effect is evaluated once', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Eff', {
      signature: '() -> tuple<number, number>',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.box(['Tuple', 1, 2]);
      },
    });
    ce.declare('w', 'number | tuple<number, number>');
    ce.declare('p', 'number | tuple<number, number>');
    ce.assign('p', ce.box(['Eff']));
    ce.assign('w', ce.symbol('p'));
    calls = 0;
    const d = ce.box(['D', ['Multiply', 'w', 'u'], 'u']).evaluate();
    expect(d.toString()).toBe('(1, 2)');
    expect(calls).toBe(1);
  });
});

describe('CE-4761: a sum of a list that is constant and the variable', () => {
  const run = (source: string) =>
    String(executeEpsil(new ComputeEngine(), source).value);

  test('the program of the issue', () => {
    const printed: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void printed.push(line),
        readLine: () => undefined,
      },
    };
    executeEpsil(
      ce,
      `print(D([1, 2] + j, j))
print(D(abs([1, 2]) + j, j))
print(D(sin([1, 2]) + j, j))`
    );
    expect(printed).toEqual(['[1,1]', '[1,1]', '[1,1]']);
  });

  test.each([
    ['D(j^2 - abs([1, 2]), j)', '[2j,2j]'],
    ['D(D(abs([1, 2]) + j^2, j), j)', '[2,2]'],
    ['D(abs([[1, 2], [3, 4]]) + j, j)', '[[1,1],[1,1]]'],
    ['D(abs([a, 2]) + j, j)', '[1,1]'],
    ['D((1..3) + j, j)', '[1,1,1]'],
    ['D(max([1, 2]) + j, j)', '1'],
    // The derivative of another term is a list: the zeros are not needed.
    ['D(abs([1, 2]) + [j, j^2], j)', '[1,2j]'],
    ['let v = [1, 2]; D(v + j, j)', '[1,1]'],
    ['let v = [[1, 2], [3, 4]]; D(v + j, j)', '[[1,1],[1,1]]'],
    ['let v = [1, 2]; D(v + j*v, j)', '[1,2]'],
    ['f(u) = D(abs(u) + j, j); f([1, 2])', '[1,1]'],
    // The type of `u` does not say that it holds a list.
    ['f(u) = D([1, 2] + j*u, j); f([1, 2])', '[1,2]'],
    ['f(u) = D(abs([1, 2]) + j*u, j); f([1, 2])', '[1,2]'],
    // The function is called for each element of its argument.
    [
      'f(u: broadcastable<number>) = D(abs([1, 2]) + j*u, j); f([3, 4])',
      '[[3,3],[4,4]]',
    ],
    ['f(u) = D(abs([1, 2]) + j*u[1], j); f([[3, 4], [5, 6]])', '[3,4]'],
    // A number that is read from a list does not give the shape of a list.
    ['let w = [3, 4]; N(D([1, 2] + j*max(w), j))', '[4,4]'],
    ['let w = [3, 4]; D(abs([1, 2]) + j*max(w), j)', '[4,4]'],
    // `w` holds a list of numbers, so `w[1]` is not a row and is copied to each
    // cell (CE-5375).
    ['f(w) = D([1, 2] + j*w[1], j); f([3, 4])', '[3,3]'],
    // A list is added to each row of a matrix.
    ['D([[1, 2], [3, 4]] + [j, j^2], j)', '[[1,1],[2j,2j]]'],
    ['D(abs([[1, 2], [3, 4]]) + [j, j^2], j)', '[[1,1],[2j,2j]]'],
    ['D(sin([1, 2]) + [j, j^2], j)', '[1,2j]'],
  ])('%s is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('the derivative with an element of a parameter has a value (CE-5375)', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'f(w) = D([1, 2] + j*w[1], j); f([3, 4])'
    );
    expect(String(value!.evaluate())).toBe('[3,3]');
  });

  test('the length of the list is read again after an assignment', () => {
    const ce = new ComputeEngine();
    ce.assign('L', ce.box(['List', 1, 2]));
    const d = ce.box(['D', ['Add', 'L', 'x'], 'x']);
    expect(d.evaluate().toString()).toBe('[1,1]');
    ce.assign('L', ce.box(['List', 1, 2, 3]));
    expect(d.evaluate().toString()).toBe('[1,1,1]');
  });

  test('a list with no value has the shape of its type or of its later value', () => {
    const ce = new ComputeEngine();
    ce.declare('V', 'vector<3>');
    ce.declare('W', 'list<number>');
    const x2 = ['Power', 'x', 2] as const;
    expect(
      ce
        .box(['D', ['Add', 'V', x2], 'x'])
        .evaluate()
        .toString()
    ).toBe('[2x,2x,2x]');
    const first = ce.box(['D', ['Add', 'W', x2], 'x']);
    const d = first.evaluate();
    const second = ce.box(['D', first, 'x']).evaluate();
    expect(second.has('D')).toBe(false);
    ce.assign('W', ce.box(['List', 5, 6]));
    expect(d.evaluate().toString()).toBe('[2x,2x]');
    expect(second.evaluate().toString()).toBe('[2,2]');
  });

  test.each(['broadcastable<number>', 'number | list<number>'])(
    'a coefficient of type %s is a number or a list',
    (type) => {
      for (const term of [
        ['List', 1, 2],
        ['Abs', ['List', 1, 2]],
      ] as MathJsonExpression[]) {
        const ce = new ComputeEngine();
        ce.declare('u', type);
        const d = ce.box(['D', ['Add', term, ['Multiply', 'x', 'u']], 'x']);
        const open = d.evaluate();
        ce.assign('u', 3);
        expect(open.evaluate().toString()).toBe('[3,3]');
        expect(d.evaluate().N().toString()).toBe('[3,3]');
        ce.assign('u', ce.box(['List', 3, 4]));
        expect(open.evaluate().toString()).toBe('[3,4]');
        expect(d.evaluate().N().toString()).toBe('[3,4]');
      }
    }
  );

  test('a number branch of a conditional keeps the zeros of a written list', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'f(u) = D([1, 2] + (j*u if j > 0 else 0), j); f([3, 4])'
    );
    expect(value.subs({ j: -1 }).evaluate().toString()).toBe('[0,0]');
  });

  test('an absent element stays absent', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['Add', ['Abs', ['List', 1, 'Missing']], 'x'], 'x']);
    expect(d.evaluate().json).toEqual(['List', 1, 'Missing']);
    const xs: MathJsonExpression = ['List', 'x', 'x'];
    for (const term of [
      ['List', 1, 'Missing'],
      ['Abs', ['List', 1, 'Missing']],
    ] as MathJsonExpression[])
      expect(ce.box(['D', ['Add', term, xs], 'x']).evaluate().json).toEqual([
        'List',
        1,
        'Missing',
      ]);
  });

  test('compiled code gives a list', () => {
    const ce = new ComputeEngine();
    ce.declare('W', 'list<number>');
    const d = (term: MathJsonExpression) =>
      compile(ce.box(['D', ['Add', term, ['Power', 'x', 2]], 'x']), {
        to: 'javascript',
        fallback: false,
      });
    expect(d(['Abs', ['List', 1, 2]]).run!({ x: 3 })).toEqual([6, 6]);
    expect(d('W').run!({ x: 3, W: [5, 6] })).toEqual([6, 6]);
  });
});
