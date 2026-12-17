import { ComputeEngine } from '../../../../src/compute-engine';

describe("Named points", () => {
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

    test('a named list of numbers keeps the scalar zero', () => {
      expect(d(['D', 'V', 'u'])).toEqual(0);
      expect(d(['D', ['Multiply', 'u', 'V'], 'u'])).toBe('V');
      expect(d(['D', ['Multiply', 'u', ['Evaluate', 'V']], 'u'])).toEqual([
        'List', 1, 2, 3,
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
        'Tuple', 0, 0,
      ]);
    });

    test('a function of a point argument declines', () => {
      // The partial derivative with respect to a point is a gradient: the
      // chain rule cannot multiply it by the derivative of the point.
      for (const arg of [
        ['Subtract', 'p', ['Tuple', ['Sin', 'u'], 'u']],
        ['Subtract', ['Tuple', 1, 2], ['Tuple', ['Sin', 'u'], 'u']],
        ['Multiply', 'u', 'p'],
      ]) {
        const result = ce.box(['D', ['Norm', arg], 'u']).evaluate();
        expect(result.operator).toBe('D');
      }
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

describe("Joined lists", () => {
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
        d([
          'List',
          ['Multiply', 2, 'u'],
          2,
          ['Multiply', 3, ['Power', 'u', 2]],
        ])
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

    test('a join with a set or a string operand declines', () => {
      // A point is one element of the join
      // (`docs/plans/2026-11-29-tuple-as-value.md`, decision D9), so a join
      // of a point and a set literal folds into a list literal: the set is
      // the value of `SetFrom` here.
      const withSet = d([
        'D',
        ['ListJoin', a, ['SetFrom', ['List', 'u', ['Add', 'u', 1]]]],
        'u',
      ]) as unknown[];
      expect(withSet[0]).toBe('D');
      const withString = d(['D', ['ListJoin', a, "'ab'"], 'u']) as unknown[];
      expect(withString[0]).toBe('D');
    });
  });
});

describe("Per-element differentiation budgets", () => {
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
        const result = ce.box(['D', ['Tuple', ...ops], 'x'] as never).evaluate();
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
