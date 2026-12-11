/**
 * GitHub #638, census of 0.204.3: three forms that declined and now compile
 * on JavaScript.
 *
 * - A `List()` that no place gives a lane takes the integer lane
 *   (`First(Tuple(List(), n))`).
 * - `IndexOf` of a needle of the integer lane in a `list<integer>`, whose
 *   static type is `real` (`Mod(i, n) + 1` of the parameter of a `Map`).
 * - A list of rank 2 as the argument of a parameter of type
 *   `list<list<integer>>` binds as its rows.
 * - `At(T, k)` of a tuple input whose parts are flat lists of numbers, at
 *   an index known at run time: out of range the row is absent (its
 *   `Length` is NaN, `IsMissing` of it is true).
 * - `Fold` from a tuple of a number and a list (a record accumulator).
 * - A row at an index known at run time as an element of a list of rows:
 *   in range the interpreter's row; absent, the empty row (a caveat: no
 *   compiled list is absent).
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';

const ce = new ComputeEngine();
ce.declare('n', 'integer');
ce.declare('P', 'list<integer>');
ce.declare('S', 'list<string>');

const box = (json: unknown): Expression => ce.box(json as never);

/** The interpreter's value: a collection is an array. */
function read(e: Expression): unknown {
  if (e.symbol === 'True' || e.symbol === 'False') return e.symbol === 'True';
  if (typeof e.string === 'string') return e.string;
  // A tuple is not a collection: its components are its operands.
  if (e.operator === 'Tuple') return e.ops!.map(read);
  if (e.isCollection) return [...e.each()].map(read);
  return e.N().re;
}

const toJson = (x: unknown): unknown =>
  Array.isArray(x) ? ['List', ...x.map(toJson)] : x;

function interpreted(json: unknown, args: Record<string, unknown>): unknown {
  const values: Record<string, Expression> = {};
  for (const [k, v] of Object.entries(args)) values[k] = box(toJson(v));
  return read(box(json).subs(values).evaluate());
}

function compiled(json: unknown, args: Record<string, unknown>): unknown {
  const r = compile(box(json), { fallback: false });
  expect(r.success).toBe(true);
  return r.run!(args as never);
}

describe('#638: an empty list that no place types', () => {
  test.each([
    [['First', ['Tuple', ['List'], 'n']], { n: 3 }],
    [['Last', ['Tuple', ['List'], 'n']], { n: 3 }],
    [['Length', ['First', ['Tuple', ['List'], 'n']]], { n: 3 }],
    [['Join', ['List'], ['Range', 1, 'n']], { n: 3 }],
    [['Append', ['List'], ['Divide', 'n', 2]], { n: 3 }],
    [['Join', ['List'], 'P'], { P: [4, 5] }],
  ])('%j at %j', (json, args) => {
    expect(compiled(json, args)).toEqual(interpreted(json, args));
  });

  test('the program List() is the empty list', () => {
    expect(compiled(['List'], {})).toEqual([]);
  });

  test('a join with a list of strings declines', () => {
    expect(() =>
      compile(box(['Join', ['List'], 'S']), { fallback: false })
    ).toThrow();
  });
});

describe('#638: IndexOf of a needle of the integer lane', () => {
  const json = [
    'Map',
    [
      'Function',
      ['IndexOf', 'P', ['Add', ['Mod', 'i', ['Length', 'P']], 1]],
      'i',
    ],
    ['Range', 1, ['Length', 'P']],
  ];
  test.each([[{ P: [3, 1, 2] }], [{ P: [2, 2, 5, 1] }], [{ P: [7] }]])(
    'at %j',
    (args) => {
      expect(compiled(json, args)).toEqual(interpreted(json, args));
    }
  );

  test('a needle of the real lane still declines', () => {
    expect(() =>
      compile(
        box([
          'Map',
          ['Function', ['IndexOf', 'P', ['Divide', 'i', 3]], 'i'],
          ['Range', 1, 3],
        ]),
        { fallback: false }
      )
    ).toThrow(/may hold exactly/);
  });
});

describe('#638: a list of rank 2 at a parameter list<list<integer>>', () => {
  const d = ['Typed', 'd', "'list<list<integer>>'"];
  test.each([
    [['At', ['At', 'd', 1], 1], [[1, 2], [3, 4]]],
    [['At', ['At', 'd', 2], 2], [[1, 2], [3, 4]]],
    [['Length', 'd'], [[1, 2, 3], [4, 5, 6], [7, 8, 9]]],
    [['Map', ['Function', ['Length', 'r'], 'r'], 'd'], [[1, 2], [3, 4]]],
    [['Length', ['Flatten', 'd']], [[1, 2], [3, 4]]],
  ])('Apply of %j to %j', (body, arg) => {
    const json = ['Apply', ['Function', body, d], toJson(arg)];
    expect(compiled(json, {})).toEqual(interpreted(json, {}));
  });

  test('a list of rank 2 of reals at a parameter of integers declines', () => {
    expect(() =>
      compile(
        box([
          'Apply',
          ['Function', ['Length', 'd'], d],
          ['List', ['List', 1.5, 2], ['List', 3, 4]],
        ]),
        { fallback: false }
      )
    ).toThrow();
  });
});

describe('#638: At of a tuple of lists at an index known at run time', () => {
  const engine = new ComputeEngine();
  engine.declare('T', 'tuple<list<integer>, list<integer>>');
  engine.declare('U', 'tuple<list<integer>, list<real>, list<integer>>');
  engine.declare('k', 'integer');
  const T = [[1, 2], [3]];
  const U = [[1, 2], [0.5], [7, 8, 9]];
  const tuple = (x: number[][]) =>
    engine.box(['Tuple', ...x.map(toJson)] as never);
  /** The interpreter's value, with `Missing` as NaN, the compiled
   *  absent number. */
  const expected = (json: unknown, k: number): unknown => {
    const v = engine
      .box(json as never)
      .subs({ T: tuple(T), U: tuple(U), k: engine.number(k) })
      .evaluate();
    return v.symbol === 'Missing' ? NaN : read(v);
  };
  test.each([
    [['Length', ['At', 'T', 'k']]],
    [['IsMissing', ['At', 'T', 'k']]],
    [['Coalesce', ['Length', ['At', 'T', 'k']], -1]],
    [['Length', ['At', 'U', 'k']]],
    [['At', ['At', 'U', 'k'], 1]],
  ])('%j', (json) => {
    const r = compile(engine.box(json as never), { fallback: false });
    expect(r.success).toBe(true);
    for (const k of [1, 2, 3, -1, -2, -3, 0, 4])
      expect([k, r.run!({ T, U, k } as never)]).toEqual([k, expected(json, k)]);
  });

  test('the row as the result declines', () => {
    expect(() =>
      compile(engine.box(['At', 'T', 'k'] as never), { fallback: false })
    ).toThrow(/as the result/);
  });
});

describe('#638: Fold from a tuple of a number and a list', () => {
  const step = (body: unknown) => ['Function', body, 'a', 'b'];
  const fold = (body: unknown, seed: unknown) => [
    'Fold',
    step(body),
    seed,
    ['Range', 1, 'n'],
  ];
  const grow = [
    'Tuple',
    ['Add', ['At', 'a', 1], 'b'],
    ['Append', ['At', 'a', 2], 'b'],
  ];
  const keep = [
    'Tuple',
    ['Add', ['At', 'a', 1], 1],
    ['Filter', ['At', 'a', 2], ['Function', ['Greater', 'x', 'b'], 'x']],
  ];
  test.each([
    [['At', fold(grow, ['Tuple', 0, 'P']), 1]],
    [['At', fold(grow, ['Tuple', 0, 'P']), 2]],
    [['Length', ['At', fold(grow, ['Tuple', 0, 'P']), 2]]],
    [fold(grow, ['Tuple', 0, 'P'])],
    [['At', fold(keep, ['Tuple', 0, 'P']), 2]],
  ])('%j', (json) => {
    for (const args of [
      { P: [1, 2], n: 4 },
      { P: [5], n: 0 },
      { P: [3, 1, 4, 1, 5], n: 2 },
    ])
      expect(compiled(json, args)).toEqual(interpreted(json, args));
  });

  test('a Reduce with no seed over a list of tuples starts at the second', () => {
    const json = [
      'Reduce',
      [
        'List',
        ['Tuple', 'n', ['List', 1, 2]],
        ['Tuple', 2, ['List', 3]],
        ['Tuple', 4, ['List', 5, 6, 7]],
      ],
      [
        'Function',
        ['Tuple', ['Add', ['At', 'a', 1], ['At', 'b', 1]], ['At', 'b', 2]],
        'a',
        'b',
      ],
    ];
    expect(compiled(json, { n: 1 })).toEqual([7, [5, 6, 7]]);
    expect(compiled(json, { n: 1 })).toEqual(interpreted(json, { n: 1 }));
  });

  test.each([
    // A step that gives a real where the seed holds an integer.
    [
      [
        'Tuple',
        ['Divide', ['At', 'a', 1], 2],
        ['At', 'a', 2],
      ],
    ],
    // A step that swaps the fields.
    [['Tuple', ['At', 'a', 2], ['At', 'a', 1]]],
  ])('a step of another type declines: %j', (body) => {
    expect(() =>
      compile(box(['At', fold(body, ['Tuple', 1, 'P']), 1]), {
        fallback: false,
      })
    ).toThrow(/not a record of its type/);
  });
});

describe('#638: a row at a run-time index as an element of a list of rows', () => {
  const engine = new ComputeEngine();
  engine.declare('L', 'list<list<integer>>');
  engine.declare('k', 'integer');
  engine.declare('n', 'integer');
  const L = [[1, 2], [3], [4, 5, 6]];
  const run = (json: unknown, args: Record<string, number>) => {
    const r = compile(engine.box(json as never), { fallback: false });
    expect(r.success).toBe(true);
    return r.run!({ L, ...args } as never);
  };
  const block = [
    'At',
    'L',
    ['IndexWhere', 'L', ['Function', ['Equal', ['At', 'b', 1], 'k'], 'b']],
  ];

  test('the corpus form: the block that holds k, in a list', () => {
    const json = ['List', block, ['List', 1]];
    expect(run(json, { k: 3 })).toEqual([[3], [1]]);
    expect(run(json, { k: 4 })).toEqual([[4, 5, 6], [1]]);
  });

  test.each([
    [['List', ['At', 'L', 'k'], ['List', 1]], { k: -1 }, [[4, 5, 6], [1]]],
    [['Map', ['Function', ['At', 'L', 'i'], 'i'], ['Range', 1, 'n']], { n: 2 }, [[1, 2], [3]]],
    [['Append', 'L', ['At', 'L', 'k']], { k: 2 }, [[1, 2], [3], [4, 5, 6], [3]]],
  ])('%j in range at %j', (json, args, value) => {
    expect(run(json, args)).toEqual(value);
  });

  test.each([
    [['List', ['At', 'L', 'k'], ['List', 1]], { k: 4 }, [[], [1]]],
    [['List', block, ['List', 1]], { k: 9 }, [[], [1]]],
    [['Map', ['Function', ['At', 'L', 'i'], 'i'], ['Range', 1, 'n']], { n: 4 }, [[1, 2], [3], [4, 5, 6], []]],
    [['IsMissing', ['At', ['List', ['At', 'L', 'k'], ['List', 1]], 1]], { k: 4 }, false],
  ])('%j absent at %j is the empty row', (json, args, value) => {
    expect(run(json, args)).toEqual(value);
  });

  test.each([
    ['as the result', ['At', 'L', 'k']],
    ['carried by a Fold', ['Fold', ['Function', ['At', 'L', 'k'], 'a', 'b'], ['List', 1], ['Range', 1, 'n']]],
  ])('the row %s still declines', (_, json) => {
    expect(() => compile(engine.box(json as never), { fallback: false })).toThrow();
  });
});
