/**
 * CE-1471: a recursive call of a user function whose signature states a
 * list or a point result (README of `src/compute-engine/compilation/ir/`,
 * "User functions"). The call made while the body is lowered has the
 * stated type: a list of a run-time length has two results, the length and
 * the list. GLSL has no recursion and declines.
 *
 * The values are compared with the interpreter's. A `Join` of `Range`s and
 * a `Comprehension` are lazy there, read through `ListFrom`.
 */

import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isFunction,
  isNumber,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';

type Json = unknown;
type Value = number | boolean | Value[];

/** A fresh engine with the declarations `decl` (a type with `->` is a
 *  signature) and the functions `fns`. */
function engine(decl: Record<string, string>, fns: Record<string, Json>) {
  const ce = new ComputeEngine();
  for (const [k, t] of Object.entries(decl))
    ce.declare(k, (t.includes('->') ? { signature: t } : t) as never);
  for (const [k, f] of Object.entries(fns)) ce.assign(k, ce.box(f as never));
  return ce;
}

/** The interpreter's value: a tuple or a list is an array. */
function read(e: Expression): Value {
  if (isNumber(e)) return e.re;
  if (e.symbol === 'True' || e.symbol === 'False') return e.symbol === 'True';
  if (isFunction(e, 'List') || isFunction(e, 'Tuple')) return e.ops.map(read);
  if (isFunction(e) && e.isCollection && e.isFiniteCollection)
    return read(e.engine.function('ListFrom', [e]).evaluate().N());
  throw new Error(`no value: ${e.toString()}`);
}

/** The message of a compilation that throws, or `undefined`. */
function failure(f: () => unknown): string | undefined {
  try {
    f();
  } catch (x) {
    return (x as { diagnostic?: { message: string } }).diagnostic?.message;
  }
  return undefined;
}

type Case = {
  decl?: Record<string, string>;
  fns: Record<string, Json>;
  json: Json;
  options?: object;
  /** The inputs, numbers. */
  at: Record<string, number>;
};

const compileTo = (c: Case, to: string) => {
  const ce = engine(c.decl ?? {}, c.fns);
  return compile(ce.box(c.json as never), {
    to,
    fallback: false,
    ...c.options,
  } as never);
};

/** The interpreter's value of the case. */
function interpreted(c: Case): Value {
  const ce = engine(c.decl ?? {}, c.fns);
  for (const [k, v] of Object.entries(c.at)) ce.assign(k, v);
  return read(
    ce
      .box(c.json as never)
      .evaluate()
      .N()
  );
}

/** Compiles on JavaScript with no fallback, and gives the interpreter's
 *  value; declines on GLSL. */
function check(c: Case, close = false) {
  const r = compileTo(c, 'javascript');
  expect(r).toMatchObject({ success: true });
  const got = r.run!(c.at as never) as Value;
  const want = interpreted(c);
  if (close) {
    const [g, w] = [got as number[], want as number[]];
    expect(g.length).toBe(w.length);
    g.forEach((x, i) => expect(x).toBeCloseTo(w[i], 12));
  } else expect(got).toEqual(want);
  expect(failure(() => compileTo(c, 'glsl'))).toBeDefined();
  return r;
}

const fn = (body: Json, ...params: string[]) => ['Function', body, ...params];
const which = (c: Json, a: Json, b: Json) => ['Which', c, a, 'True', b];

/** `F(k) = Which(k = N - 1, [k], True, ListJoin([k], F(k + 1)))`. */
const witness1: Case = {
  decl: { N: 'real', F: '(real) -> list<real>' },
  fns: {
    F: fn(
      which(
        ['Equal', 'k', ['Add', 'N', -1]],
        ['List', 'k'],
        ['ListJoin', ['List', 'k'], ['F', ['Add', 'k', 1]]]
      ),
      'k'
    ),
  },
  json: ['F', 0],
  options: { symbolic: ['N'] },
  at: { N: 4 },
};

/** `F(k, p) = Which(k = 0, p, True, F(k - 1, p) + (1, 0))`. */
const witness2: Case = {
  decl: { N: 'real', F: '(real, tuple<real, real>) -> tuple<real, real>' },
  fns: {
    F: fn(
      which(['Equal', 'k', 0], 'p', [
        'Add',
        ['F', ['Add', 'k', -1], 'p'],
        ['Tuple', 1, 0],
      ]),
      'k',
      'p'
    ),
  },
  json: ['F', 'N', ['Tuple', 1, 2]],
  options: { symbolic: ['N'] },
  at: { N: 3 },
};

/** Tycho's `F(n, K) = {n = K: [n], join([n], F(n + 1, K))}` of
 *  `F(0, K - 1)`, with the base list `base`. */
const argument = (base: Json, K: number, decl = {}): Case => ({
  decl,
  fns: {
    F: fn(
      which(['Equal', 'n', 'K'], base, [
        'Join',
        base,
        ['F', ['Add', 'n', 1], 'K'],
      ]),
      'n',
      'K'
    ),
  },
  json: ['F', 0, ['Subtract', 'K', 1]],
  options: { inputs: { K: 'real' } },
  at: { K },
});

describe('CE-1471: a recursive call of a declared list or point result', () => {
  test('a list of a run-time length (witness 1)', () => {
    check(witness1);
    expect(compileTo(witness1, 'javascript').run!({ N: 4 } as never)).toEqual([
      0, 1, 2, 3,
    ]);
  });

  test('the base case only', () => {
    check({ ...witness1, at: { N: 1 } });
  });

  test('a point (witness 2)', () => {
    check(witness2);
    expect(compileTo(witness2, 'javascript').run!({ N: 3 } as never)).toEqual([
      4, 2,
    ]);
    expect(failure(() => compileTo(witness2, 'glsl'))).toMatch(
      /a recursive function/
    );
  });

  test('a list of a stated length', () => {
    check({
      decl: { k: 'real', F: '(real) -> list<real^2>' },
      fns: {
        F: fn(
          which(
            ['LessEqual', 'j', 0],
            ['List', 0, 0],
            ['Add', ['F', ['Subtract', 'j', 1]], ['List', 1, 'j']]
          ),
          'j'
        ),
      },
      json: ['F', 'k'],
      options: { inputs: { k: 'real' } },
      at: { k: 3 },
    });
  });

  test('an integer body of a list of reals', () => {
    check({
      decl: { k: 'integer', F: '(integer) -> list<real>' },
      fns: {
        F: fn(
          which(
            ['LessEqual', 'j', 0],
            ['List', 1],
            // Integer in both arms: the result takes the declared lane.
            ['Range', 1, ['Add', ['Length', ['F', ['Subtract', 'j', 1]]], 1]]
          ),
          'j'
        ),
      },
      json: ['F', 'k'],
      options: { inputs: { k: 'integer' } },
      at: { k: 3 },
    });
  });

  test('the recursive list read twice', () => {
    const prev = ['F', ['Subtract', 'j', 1]];
    check({
      decl: { k: 'real', F: '(real) -> list<real>' },
      fns: {
        F: fn(
          which(
            ['LessEqual', 'j', 0],
            ['List', 1],
            ['Join', ['List', ['Sum', prev]], prev]
          ),
          'j'
        ),
      },
      json: ['F', 'k'],
      options: { inputs: { k: 'real' } },
      at: { k: 4 },
    });
  });

  test('mutual recursion', () => {
    const c: Case = {
      decl: { k: 'real', A: '(real) -> list<real>', B: '(real) -> list<real>' },
      fns: {
        A: fn(
          which(
            ['LessEqual', 'j', 0],
            ['List', 0],
            ['Join', ['List', 'j'], ['B', ['Subtract', 'j', 1]]]
          ),
          'j'
        ),
        B: fn(
          which(
            ['LessEqual', 'j', 0],
            ['List', 1],
            ['Join', ['List', ['Negate', 'j']], ['A', ['Subtract', 'j', 1]]]
          ),
          'j'
        ),
      },
      json: ['A', 'k'],
      options: { inputs: { k: 'real' } },
      at: { k: 4 },
    };
    check(c);
    expect(compileTo(c, 'javascript').run!({ k: 4 } as never)).toEqual([
      4, -3, 2, -1, 0,
    ]);
  });

  test("CE-1466's rf: Join, with the result inferred or declared", () => {
    const rf = fn(
      which(
        ['Equal', 'u', ['Subtract', 'N', 1]],
        ['List', 'u'],
        ['Join', ['List', 'u'], ['rf', ['Add', 'u', 1]]]
      ),
      'u'
    );
    const c: Case = {
      decl: { N: 'real' },
      fns: { rf },
      json: ['rf', 0],
      options: { symbolic: ['N'] },
      at: { N: 4 },
    };
    // The engine infers `(u: unknown) -> list<number>` from the body.
    expect(engine({ N: 'real' }, { rf }).box('rf').type.toString()).toBe(
      '(u: unknown) -> list<number>'
    );
    check(c);
    check({ ...c, decl: { N: 'real', rf: '(real) -> list<real>' } });
  });

  test("Tycho's list recursion of an argument bound", () => {
    check(argument(['List', 'n'], 50));
    check(argument(['List', 'n'], 50, { F: '(real, real) -> list<real>' }));
    // Lists of 200 elements at each level.
    check(argument(['Range', 'n', ['Add', 'n', 199]], 5));
  });

  test('a depth past the iteration limit of the interpreter is a value', () => {
    const c = argument(['List', 'n'], 3000);
    // The interpreter cancels the evaluation.
    expect(() => interpreted(c)).toThrow(/Iteration limit/);
    const r = compileTo(c, 'javascript');
    expect(r.run!({ K: 3000 } as never)).toEqual(
      Array.from({ length: 3000 }, (_, i) => i)
    );
    // The recursion runs as a loop (CE-5504): a depth past the JavaScript
    // stack is a value too, and a depth past the limit of the loop, 2^20, is
    // a throw.
    const deep = r.run!({ K: 1e6 } as never) as unknown as number[];
    expect(deep.length).toBe(1e6);
    expect(deep[1e6 - 1]).toBe(1e6 - 1);
    expect(() => r.run!({ K: 2 ** 21 } as never)).toThrow(RangeError);
  });

  test("Tycho's gradient recursion of a point", () => {
    // `P(k, Q) = P(k - 1, Q) - e0·G1(P(k - 1, Q))·d(P(k - 1, Q))`,
    // `P(0, Q) = Q`, with untyped helpers that take a point.
    const pt = (a: Json, b: Json) => ['PointList', a, b];
    const d = fn(
      [
        'Subtract',
        [
          'Power',
          [
            'Add',
            ['Power', ['Abs', ['PointX', 'P']], 'm'],
            ['Power', ['Abs', ['PointY', 'P']], 'm'],
          ],
          ['Divide', 1, 'm'],
        ],
        1,
      ],
      'P'
    );
    const diff = (h: Json) => [
      'Subtract',
      ['d', ['Add', 'P', h]],
      ['d', ['Subtract', 'P', h]],
    ];
    const G = fn(
      ['Divide', pt(diff(pt('e', 0)), diff(pt(0, 'e'))), ['Multiply', 2, 'e']],
      'P'
    );
    const G1 = fn(['Divide', ['G', 'P'], ['Abs', ['G', 'P']]], 'P');
    const prev = ['Pt', ['Subtract', 'k', 1], 'Q'];
    const Pt = fn(
      which(['Equal', 'k', 0], 'Q', [
        'Subtract',
        prev,
        ['Multiply', 'e0', ['G1', prev], ['d', prev]],
      ]),
      'k',
      'Q'
    );
    // The point type that Tycho declares.
    const POINT =
      'tuple<nan | real | signed_infinity, nan | real | signed_infinity>';
    const real = { e: 'real', e0: 'real', m: 'real', k: 'real' };
    check(
      {
        decl: { ...real, Pt: `(real, ${POINT}) -> ${POINT}` },
        fns: { d, G, G1, Pt },
        json: ['Pt', 'k', pt(-3.43, 5.75)],
        options: { inputs: real },
        at: { e: 0.01, e0: 0.1, m: 4, k: 5 },
      },
      true
    );
  });

  test('declines', () => {
    const F = (body: Json): Record<string, Json> => ({ F: fn(body, 'j') });
    const prev = ['F', ['Subtract', 'j', 1]];
    const at = { k: 3 };
    const options = { inputs: { k: 'real' } };
    // A body of a constant length where the recursive call takes a list
    // of a run-time length: the sum of the call and a list of a constant
    // length has a run-time length, whose check (`agree()` of
    // `lower-lists.ts`) compares the two lengths, so the body is a list of
    // a run-time length and compiles.
    const sum = {
      decl: { k: 'real', F: '(real) -> list<real>' },
      fns: F(
        which(
          ['LessEqual', 'j', 0],
          ['List', 0, 0],
          ['Add', prev, ['List', 1, 'j']]
        )
      ),
      json: ['F', 'k'],
      options,
      at,
    };
    check(sum);
    // In the interval mode the sum has the constant length (CE-3054).
    const interval = (x: number) => ({
      kind: 'interval',
      value: { lo: x, hi: x },
    });
    expect(compileTo(sum, 'interval-js').run!({ k: 3 } as never)).toEqual(
      (interpreted(sum) as number[]).map(interval)
    );
    // A body that is always the empty list: a stated length is at least 1.
    expect(
      failure(() =>
        compileTo(
          {
            decl: { k: 'real', F: '(real) -> list<real>' },
            fns: F(
              which(
                ['LessEqual', 'j', 0],
                ['List'],
                ['Block', ['Declare', 's', "'unknown'", prev], ['List']]
              )
            ),
            json: ['F', 'k'],
            options,
            at,
          },
          'javascript'
        )
      )
    ).toMatch(/of a constant length, where its recursive call/);
    // A tuple of elements of no stated type.
    expect(
      failure(() =>
        compileTo(
          {
            decl: { k: 'real', F: '(real) -> tuple<unknown, unknown>' },
            fns: F(
              which(
                ['LessEqual', 'j', 0],
                ['Tuple', 0, 0],
                ['Add', prev, ['Tuple', 1, 'j']]
              )
            ),
            json: ['F', 'k'],
            options,
            at,
          },
          'javascript'
        )
      )
    ).toMatch(/a list or tuple result of no stated type/);
  });

  test.each([false, true])('recursive point lists, folding %s', (constantFold) => {
    const prev = ['F', ['Subtract', 'j', 1]];
    const body = which(
      ['LessEqual', 'j', 0],
      ['List', ['Tuple', 0, 0]],
      ['Join', ['List', ['Tuple', 'j', 'j']], prev]
    );
    for (const k of [0, 3])
      check({
        decl: { k: 'real', F: '(real) -> list<tuple<real, real>>' },
        fns: { F: fn(body, 'j') },
        json: ['F', 'k'],
        options: { inputs: { k: 'real' }, constantFold },
        at: { k },
      });
  });
});

describe('CE-3054: a recursive list of a constant length that the signature does not state', () => {
  const prev = ['p', ['Add', 'n', -1]];
  const base = ['Equal', 'n', 0];
  const REALS = '(number) -> list<real>';
  /** `p(n) = Which(n = 0, [1, 2], True, [p(n - 1)[2] + 1, p(n - 1)[1]])`. */
  const swap = fn(
    which(
      base,
      ['List', 1, 2],
      ['List', ['Add', ['At', prev, 2], 1], ['At', prev, 1]]
    ),
    'n'
  );

  test.each([
    ['not stated', '(number) -> list<tuple<number,number>>'],
    ['stated', '(number) -> list<tuple<number,number>^2>'],
  ])('the witness: two points, bound once in a Block (%s)', (_, signature) => {
    const ce = new ComputeEngine();
    ce.declare('p', { signature });
    ce.assign(
      'p',
      ce.expr([
        'Function',
        [
          'Which',
          ['Equal', 'n', 0],
          ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
          'True',
          [
            'Block',
            ['Declare', 's', "'unknown'", ['p', ['Add', 'n', -1]]],
            ['List', ['At', 's', 2], ['At', 's', 1]],
          ],
        ],
        'n',
      ])
    );
    const e = ce.expr(['p', 3]);
    expect(e.isValid).toBe(true);
    expect(e.unknowns).toEqual([]);
    const r = compile(e);
    expect(r.success).toBe(true);
    expect(r.run!({})).toEqual([
      [3, 4],
      [1, 2],
    ]);
    expect(read(e.evaluate())).toEqual([
      [3, 4],
      [1, 2],
    ]);
  });

  test('four points, whose count and elements a caller reads', () => {
    const points: Case = {
      decl: { p: '(number) -> list<tuple<number,number>>' },
      fns: {
        p: fn(
          which(
            base,
            [
              'List',
              ['Tuple', 1, 2],
              ['Tuple', 3, 4],
              ['Tuple', 5, 6],
              ['Tuple', 7, 8],
            ],
            [
              'Block',
              ['Declare', 's', "'unknown'", prev],
              [
                'List',
                ['At', 's', 4],
                ['At', 's', 3],
                ['Add', ['At', 's', 1], ['Tuple', 1, 'n']],
                ['At', 's', 2],
              ],
            ]
          ),
          'n'
        ),
      },
      json: ['p', 3],
      at: {},
    };
    check(points);
    check({ ...points, json: ['Length', ['p', 3]] });
    check({ ...points, json: ['At', ['p', 3], 3] });
  });

  // GLSL writes the recursion of a constant argument as a loop.
  test.each(['javascript', 'interval-js', 'glsl'])(
    'the code is that of the stated length on %s',
    (to) => {
      const c: Case = {
        decl: { p: REALS },
        fns: { p: swap },
        json: ['p', 3],
        at: {},
      };
      const stated = { ...c, decl: { p: '(number) -> list<real^2>' } };
      const [a, b] = [compileTo(c, to), compileTo(stated, to)];
      expect(a.success).toBe(true);
      expect([a.preamble, a.code]).toEqual([b.preamble, b.code]);
      if (to === 'javascript') expect(a.run!({})).toEqual(interpreted(c));
    }
  );

  test.each<[string, Json]>([
    ['a call of an input', ['p', 'k']],
    ['a sum of calls', ['Sum', ['At', ['p', 'i'], 1], ['Limits', 'i', 0, 5]]],
    // The step of a `Reduce` is tried in more than one form.
    [
      'a step of a Reduce',
      [
        'Reduce',
        ['List', 1, 2, 3],
        fn(['Add', 'a', ['p', 'b']], 'a', 'b'),
        ['List', 0, 0],
      ],
    ],
  ])('a list of reals: %s', (_, json) => {
    const decl = { k: 'real', p: REALS };
    const options = { inputs: { k: 'real' } };
    check({ decl, fns: { p: swap }, json, options, at: { k: 3 } });
  });

  test('the length and the sum of the recursive list', () => {
    check({
      decl: { p: REALS },
      fns: {
        p: fn(
          which(
            base,
            ['List', 1, 2],
            ['List', ['Length', prev], ['Sum', prev]]
          ),
          'n'
        ),
      },
      json: ['p', 3],
      at: {},
    });
  });

  test('two recursive functions, one for each length, on a cycle', () => {
    const q = ['q', ['Add', 'n', -1]];
    check({
      decl: { p: REALS, q: REALS },
      fns: {
        p: fn(
          which(
            base,
            ['List', 1, 2],
            ['List', ['At', q, 2], ['Add', 'n', ['At', q, 1]]]
          ),
          'n'
        ),
        q: fn(
          which(
            base,
            ['List', 5, 6, 7],
            ['List', ['At', prev, 2], ['At', prev, 1], ['At', q, 3]]
          ),
          'n'
        ),
      },
      json: ['Add', ['Sum', ['p', 5]], ['Sum', ['q', 4]]],
      at: {},
    });
  });

  test('arms of two lengths keep a run-time length', () => {
    const c: Case = {
      decl: { p: REALS },
      fns: {
        p: fn(which(base, ['List', 1], ['List', ['At', prev, 1], 2]), 'n'),
      },
      json: ['p', 3],
      at: {},
    };
    check(c);
    check({ ...c, json: ['p', 0] });
  });
});
