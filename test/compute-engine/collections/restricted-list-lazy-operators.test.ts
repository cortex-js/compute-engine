import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil.ts';

// A restricted collection, `[1,3,5]{0<t}`, is ONE held restriction over the list
// (user decision 2026-09-25). A collection operator threads it whole: the
// result is computed on the present list and restricted by the condition, so
// it is absent as a whole (`Missing`, also for a number: an operator over
// `Missing` gives `Missing`, `docs/ERROR-MODEL.md`, "`Missing` is a result
// only") once the condition fails. Before, the lazy operators with a source slot (`TakeWhile`,
// `DropWhile`, `Scan`, `ArgMax`, `ArgMin`, `Differences`) refused the held
// restriction before the condition was threaded (step 2c'' of the evaluation,
// `heldEagerSources()` in `boxed-expression/boxed-function.ts`), and the
// operators with no `threadsConditionals` flag read the held restriction cell by
// cell: `DeleteAt` was refused at boxing, `IndexWhere` stayed unevaluated,
// `CountIf` threw, `RotateLeft` gave a `Set`, `StartsWith` gave `False`,
// `ListFrom` gave a list of restricted cells.

const LIST = ['List', 1, 3, 5];
const RL = ['If', ['Less', 0, 't'], LIST];
const RL_TEX = '[1,3,5]\\{0<t\\}';
const lt4 = ['Function', ['Less', 'x', 4], 'x'];
const gt2 = ['Function', ['Greater', 'x', 2], 'x'];

/** [name, MathJSON with `L` for the list, LaTeX with `L` for the list,
 * value with `t` free, value with `t = 1`, value with `t = -1`] */
const CASES: [string, unknown, string, string, string, string][] = [
  [
    'TakeWhile',
    ['TakeWhile', 'L', lt4],
    '\\operatorname{TakeWhile}(L, x\\mapsto x<4)',
    'If(0 < t, TakeWhile([1,3,5], (x) => x < 4))',
    '[1,3]',
    '"Missing"',
  ],
  [
    'DropWhile',
    ['DropWhile', 'L', lt4],
    '\\operatorname{DropWhile}(L, x\\mapsto x<4)',
    'If(0 < t, DropWhile([1,3,5], (x) => x < 4))',
    '[5]',
    '"Missing"',
  ],
  [
    'Scan',
    ['Scan', 'L', 'Add'],
    '\\operatorname{Scan}(L, \\operatorname{Add})',
    'If(0 < t, Scan([1,3,5], "Add"))',
    '[1,4,9]',
    '"Missing"',
  ],
  [
    'ArgMax',
    ['ArgMax', 'L'],
    '\\operatorname{ArgMax}(L)',
    'If(0 < t, 3, "Missing")',
    '3',
    '"Missing"',
  ],
  [
    'ArgMin',
    ['ArgMin', 'L'],
    '\\operatorname{ArgMin}(L)',
    'If(0 < t, 1, "Missing")',
    '1',
    '"Missing"',
  ],
  [
    'Differences',
    ['Differences', 'L'],
    '\\operatorname{Differences}(L)',
    'If(0 < t, Differences([1,3,5]))',
    '[2,2]',
    '"Missing"',
  ],
  [
    'DeleteAt',
    ['DeleteAt', 'L', 1],
    '\\operatorname{DeleteAt}(L, 1)',
    'If(0 < t, [3,5])',
    '[3,5]',
    '"Missing"',
  ],
  [
    'IndexWhere',
    ['IndexWhere', 'L', gt2],
    '\\operatorname{IndexWhere}(L, x\\mapsto x>2)',
    'If(0 < t, 2, "Missing")',
    '2',
    '"Missing"',
  ],
  [
    'CountIf',
    ['CountIf', 'L', gt2],
    '\\operatorname{CountIf}(L, x\\mapsto x>2)',
    'If(0 < t, 2, "Missing")',
    '2',
    '"Missing"',
  ],
  [
    'RotateLeft',
    ['RotateLeft', 'L', 1],
    '\\operatorname{RotateLeft}(L, 1)',
    'If(0 < t, RotateLeft([1,3,5], 1))',
    '[3,5,1]',
    '"Missing"',
  ],
  [
    'RotateRight',
    ['RotateRight', 'L', 1],
    '\\operatorname{RotateRight}(L, 1)',
    'If(0 < t, RotateRight([1,3,5], 1))',
    '[5,1,3]',
    '"Missing"',
  ],
  [
    'RangeOf',
    ['RangeOf', 'L', ['List', 3]],
    '\\operatorname{RangeOf}(L, [3])',
    'If(0 < t, Range(2, 2))',
    '[2]',
    '"Missing"',
  ],
  [
    'ContainsSequence',
    ['ContainsSequence', 'L', ['List', 3, 5]],
    '\\operatorname{ContainsSequence}(L, [3,5])',
    'If(0 < t, True)',
    'True',
    'False',
  ],
  [
    'StartsWith',
    ['StartsWith', 'L', ['List', 1]],
    '\\operatorname{StartsWith}(L, [1])',
    'If(0 < t, True)',
    'True',
    'False',
  ],
  [
    'EndsWith',
    ['EndsWith', 'L', ['List', 5]],
    '\\operatorname{EndsWith}(L, [5])',
    'If(0 < t, True)',
    'True',
    'False',
  ],
  [
    'ListFrom',
    ['ListFrom', 'L'],
    '\\operatorname{ListFrom}(L)',
    'If(0 < t, [1,3,5])',
    '[1,3,5]',
    '"Missing"',
  ],
  [
    'SetFrom',
    ['SetFrom', 'L'],
    '\\operatorname{SetFrom}(L)',
    'If(0 < t, Set(1, 3, 5))',
    'Set(1, 3, 5)',
    '"Missing"',
  ],
  [
    'TupleFrom',
    ['TupleFrom', 'L'],
    '\\operatorname{TupleFrom}(L)',
    // A tuple of numbers is a point, and a false restriction of a point is
    // the point of `NaN` coordinates; the list here is absent as a whole,
    // so the held form keeps `Missing` as its else branch.
    'If(0 < t, (1, 3, 5), "Missing")',
    '(1, 3, 5)',
    '"Missing"',
  ],
  [
    'Partition',
    ['Partition', 'L', 2],
    '\\operatorname{Partition}(L, 2)',
    'If(0 < t, [[1,3],[5]])',
    '[[1,3],[5]]',
    '"Missing"',
  ],
];

function withList(json: unknown, list: unknown): unknown {
  if (json === 'L') return list;
  if (Array.isArray(json)) return json.map((x) => withList(x, list));
  return json;
}

function engine(t?: number): ComputeEngine {
  const ce = new ComputeEngine();
  if (t !== undefined) ce.assign('t', t);
  return ce;
}

describe('a collection operator over a restricted list', () => {
  describe.each([
    [
      'box',
      (ce: ComputeEngine, json: unknown, _tex: string) =>
        ce.box(withList(json, RL) as never),
    ],
    [
      'parse',
      (ce: ComputeEngine, _json: unknown, tex: string) =>
        ce.parse(tex.replace('(L', '(' + RL_TEX)),
    ],
  ])('the %s route', (_route, make) => {
    test.each(CASES)(
      '%s threads the condition',
      (_op, json, tex, free, tPositive, tNegative) => {
        const free_ = make(engine(), json, tex);
        expect(free_.isValid).toBe(true);
        expect(free_.evaluate().toString()).toBe(free);

        expect(make(engine(1), json, tex).evaluate().toString()).toBe(
          tPositive
        );
        expect(make(engine(-1), json, tex).evaluate().toString()).toBe(
          tNegative
        );
      }
    );

    test.each(CASES)(
      '%s: the held result agrees with a fresh evaluation',
      (_op, json, tex, _free, tPositive, tNegative) => {
        const ce = engine();
        const e = make(ce, json, tex);
        const held = e.evaluate();
        ce.assign('t', 1);
        expect(held.evaluate().toString()).toBe(tPositive);
        ce.assign('t', -1);
        expect(held.evaluate().toString()).toBe(tNegative);
        expect(e.evaluate().toString()).toBe(tNegative);
        expect(e.N().toString()).toBe(tNegative);
      }
    );
  });

  test('the result is the operation on the list, without a condition', () => {
    // The value once the condition holds is the value over the plain list.
    for (const [, json, , , tPositive] of CASES)
      expect(
        engine()
          .box(withList(json, LIST) as never)
          .evaluate()
          .toString()
      ).toBe(tPositive);
  });

  test('the held result of a lazy operator is a collection of the present elements', () => {
    const r = engine()
      .box(['TakeWhile', RL, lt4] as never)
      .evaluate();
    expect(r.operator).toBe('If');
    expect(r.isCollection).toBe(true);
    expect(r.count).toBe(2);
    expect(Array.from(r.each()).map((x) => x.toString())).toEqual([
      'If(0 < t, 1)',
      'If(0 < t, 3)',
    ]);
    expect(r.evaluate({ materialization: true }).toString()).toBe(
      'If(0 < t, [1,3])'
    );
  });

  test('a Which over lists distributes', () => {
    const W = ['Which', ['Less', 0, 't'], LIST, 'True', ['List', 9, 2]];
    expect(
      engine()
        .box(['ArgMax', W] as never)
        .evaluate()
        .toString()
    ).toBe('Which(0 < t, 3, True, 1)');
    expect(
      engine()
        .box(['DeleteAt', W, 1] as never)
        .evaluate()
        .toString()
    ).toBe('Which(0 < t, [3,5], True, [2])');
    expect(
      engine(-1)
        .box(['Scan', W, 'Add'] as never)
        .evaluate()
        .toString()
    ).toBe('[9,11]');
  });
});

describe('Partition over an absent collection', () => {
  // A collection operator answers `Missing` for an absent collection (user
  // decision 2026-09-25). `Partition` declared no `missingBehavior`, and its
  // `integer | function` parameter kept the default policy from reading it as
  // a collection operator: the absent operand was an `incompatible-type`
  // error.
  test.each([
    ['size', ['Partition', 'Missing', 2]],
    ['predicate', ['Partition', 'Missing', gt2]],
  ])('the %s form answers Missing', (_form, json) => {
    const e = engine().box(json as never);
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('missing');
    expect(e.evaluate().toString()).toBe('"Missing"');
  });

  test('the parse route', () => {
    expect(
      engine()
        .parse('\\operatorname{Partition}(\\operatorname{Missing}, 2)')
        .evaluate()
        .toString()
    ).toBe('"Missing"');
  });
});

// The cells of a literal list are there when their condition is false, each
// with an absent value, so the number of cells does not depend on the
// condition, also when every cell has the same one.
describe('the number of cells that all have the same condition (CE-4785)', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value.toString();

  test('the witness', () => {
    expect(run('let c = 0\nLength([If(1 < c, c)])')).toBe('1');
    expect(run('Length([If(1 < c, c)])')).toBe('1');
    expect(run('Length([If(1 < c, c), 3])')).toBe('2');
    expect(run('IsEmpty([If(1 < c, c)])')).toBe('False');
    expect(run('Count([If(1 < c, c)])')).toBe('1');
  });

  const r = (x: unknown) => ['If', ['Less', 0, 't'], x];
  const CELLS = ['List', r(4), r(5)];
  const ROWS = ['List', ['List', r(1), r(2)], ['List', r(3), r(4)]];

  test.each([
    [['Length', CELLS], '2'],
    [['Length', ROWS], '2'],
    [['Length', ['List', r(['List', 1, 2]), r(['List', 3])]], '2'],
    [['Count', CELLS], '2'],
    [['IsEmpty', CELLS], 'False'],
  ])('%j does not depend on the condition', async (json, expected) => {
    for (const t of [undefined, 1, -1]) {
      const e = engine(t).box(json as never);
      expect(e.evaluate().toString()).toBe(expected);
      expect((await e.evaluateAsync()).toString()).toBe(expected);
    }
  });

  test('a restricted list stays absent as a whole', () => {
    const e = ['Length', r(['List', 4, 5])] as never;
    expect(engine().box(e).evaluate().toString()).toBe(
      'If(0 < t, 2, "Missing")'
    );
    expect(engine(-1).box(e).evaluate().toString()).toBe('"Missing"');
  });

  // An operator that reads the cells cannot answer before the condition is
  // decided, so the condition stays outside of the list.
  test.each([
    [['Count', CELLS, 4], '1'],
    [['IndexOf', ['Reverse', CELLS], 4], '2'],
    [['Count', ['Take', CELLS, 2], 4], '1'],
    [['IndexOf', ['ListFrom', CELLS, 9], 4], '1'],
    [['ReplaceAt', ['List', 10, 20], ['List', r(1)], 7], '[7,20]'],
  ])('%j follows a later value', (json, expected) => {
    const ce = engine();
    const held = ce.box(json as never).evaluate();
    ce.assign('t', 1);
    expect(held.evaluate().toString()).toBe(expected);
  });
});

// The cells of `[If(1 < c, c), If(1 < c, 2)]` are absent when the condition is
// false, and the list is present. So the value of an operator over it, computed
// before `c` has a value, follows `c` as a new evaluation does.
describe('an operator over cells with the same condition (CE-5147)', () => {
  const g = (x: unknown) => ['If', ['Less', 1, 'c'], x];
  const L = ['List', g('c'), g(2)];
  const LL = ['List', L, L];
  const P = ['List', g(['Tuple', 'c', 1]), g(['Tuple', 2, 3])];
  const inc = ['Function', ['Add', 'x', 1], 'x'];
  const twice = ['Function', ['List', 'x', 'x'], 'x'];

  const reals = (values: Record<string, number> = {}) => {
    const ce = new ComputeEngine();
    ce.declare('c', 'real');
    ce.declare('d', 'real');
    for (const name in values) ce.assign(name, values[name]);
    return ce;
  };

  /** [expression, value at `c = 0`, value at `c = 3`] */
  const CELLS: [unknown[], string, string][] = [
    // The witness of the issue
    [['Reverse', L], '[NaN,NaN]', '[2,3]'],
    [['Take', L, 1], '[NaN]', '[3]'],
    [['ListFrom', L], '[NaN,NaN]', '[3,2]'],
    [['Sort', L], '[NaN,NaN]', '[2,3]'],
    [['Unique', L], '[NaN]', '[3,2]'],
    [['IndexOf', L, 2], '0', '2'],
    [['Count', L, 2], '0', '1'],
    [['Norm', L], 'NaN', 'sqrt(13)'],
    // The other operators that the issue names
    [['Rest', L], '[NaN]', '[2]'],
    [['Most', L], '[NaN]', '[3]'],
    [['Drop', L, 1], '[NaN]', '[2]'],
    [['Slice', L, 1, 2], '[NaN,NaN]', '[3,2]'],
    [['RotateLeft', L, 1], '[NaN,NaN]', '[2,3]'],
    [['RotateRight', L, 1], '[NaN,NaN]', '[2,3]'],
    [['DeleteAt', L, 1], '[NaN]', '[2]'],
    [['Insert', L, 1, 7], '[7,NaN,NaN]', '[7,3,2]'],
    [['ReplaceAt', L, 1, 7], '[7,NaN]', '[7,2]'],
    [['Partition', L, 1], '[[NaN],[NaN]]', '[[3],[2]]'],
    [['Chunk', L, 1], '[[NaN,NaN]]', '[[3,2]]'],
    [['Zip', L, ['List', 5, 6]], '[(NaN, 5),(NaN, 6)]', '[(3, 5),(2, 6)]'],
    [['Take', ['Cycle', L], 3], '[NaN,NaN,NaN]', '[3,2,3]'],
    [['TupleFrom', L], '(NaN, NaN)', '(3, 2)'],
    [['Tally', L], '([NaN], [2])', '([3,2], [1,1])'],
    [['SetFrom', L], 'Set(NaN)', 'Set(2, 3)'],
    [['PointX', P], '[NaN,NaN]', '[3,2]'],
    [['At', L, ['List', 2, 1]], '[NaN,NaN]', '[2,3]'],
    [['First', LL], '[NaN,NaN]', '[3,2]'],
    [['At', LL, 1], '[NaN,NaN]', '[3,2]'],
    [['Map', inc, L], '[NaN,NaN]', '[4,3]'],
    [['Map', inc, ['Reverse', L]], '[NaN,NaN]', '[3,4]'],
    [['Map', inc, ['Sort', L]], '[NaN,NaN]', '[3,4]'],
    [['FlatMap', L, twice], '[NaN,NaN,NaN,NaN]', '[3,3,2,2]'],
    [['Scan', L, 'Add'], '[NaN,NaN]', '[3,5]'],
    [['Differences', L], '[NaN]', '[-1]'],
    [['Reduce', L, 'Add', 0], 'NaN', '5'],
    [['Dot', L, ['List', 1, 1]], 'NaN', '5'],
    // An operator over the result of another one
    [['IndexOf', ['Reverse', L], 2], '0', '1'],
    [['IndexOf', ['ListFrom', L, 5], 2], '0', '2'],
    [['IndexOf', ['Insert', L, 1, 7], 2], '0', '3'],
    [['IndexOf', ['Map', inc, L], 3], '0', '2'],
    [['Add', ['Norm', L], 1], 'NaN', '1 + sqrt(13)'],
    [['Add', ['Unique', L], 1], '[NaN]', '[4,3]'],
    // A list with other cells beside the conditional ones
    [['IndexOf', ['List', 7, g(3)], 3], '0', '2'],
    [['Unique', ['List', g(7), 7]], '[NaN,7]', '[7]'],
    [['Sort', ['List', g('c'), 7, 1]], '[1,7,NaN]', '[1,3,7]'],
    // A list restricted as a whole is absent
    [['Reverse', g(['List', 'c', 2])], '"Missing"', '[2,3]'],
    [['IndexOf', g(['List', 'c', 2]), 2], '"Missing"', '2'],
  ];

  test.each(CELLS)('%j', async (json, absent, present) => {
    const ce = reals();
    const e = ce.box(json as never);
    const held = e.evaluate();
    expect((await e.evaluateAsync()).isSame(held)).toBe(true);
    for (const [c, expected] of [
      [0, absent],
      [3, present],
    ] as const) {
      ce.assign('c', c);
      expect(held.evaluate().toString()).toBe(expected);
      expect(
        reals({ c })
          .box(json as never)
          .evaluate()
          .toString()
      ).toBe(expected);
    }
  });

  test('a numeric callback runs on NaN, with the same exceptions as a direct call', () => {
    for (const declaration of ['function f(x: real) { 7 }', 'let f = (x: real) => 7']) {
      const ce = new ComputeEngine();
      executeEpsil(ce, declaration);
      expect(ce.expr(['Map', 'f', ['List', 'NaN']]).evaluate({ materialization: true }).json)
        .toEqual(['List', 7]);
      expect(ce.expr(['Map', 'f', ['List', 'Missing']]).evaluate({ materialization: true }).json)
        .toEqual(['List', 7]);
      expect(ce.expr(['Map', 'f', ['List', 'NaN', 'Missing']]).evaluate({ materialization: true }).json)
        .toEqual(['List', 7, 7]);
      const bad = ce.expr(['f', "'bad'"]).evaluate();
      expect(bad.isValid).toBe(false);
      const mixed = ce.expr(['Map', 'f', ['List', 'Missing', "'bad'"]])
        .evaluate({ materialization: true });
      expect(mixed.toString()).toBe(ce.function('List', [ce.number(7), bad]).toString());
    }
    // A string parameter and a clause selection still refuse a numeric NaN.
    for (const declaration of ['function f(s: string) { 7 }',
      'function f(x: integer) { 7 }\nfunction f(s: string) { 8 }']) {
      const ce = new ComputeEngine();
      executeEpsil(ce, declaration);
      expect(ce.expr(['f', 'NaN']).evaluate().isValid).toBe(false);
      expect(ce.expr(['Map', 'f', ['List', 'NaN']]).evaluate().isValid).toBe(false);
    }
  });

  test('RandomShuffle keeps the cells, and draws once', () => {
    const ce = reals();
    const held = ce.box(['RandomShuffle', L] as never).evaluate();
    ce.assign('c', 0);
    expect(held.evaluate().toString()).toBe('[NaN,NaN]');
  });

  test('lists with two conditions', () => {
    const M = ['List', ['If', ['Less', 1, 'd'], 'd'], 5];
    for (const c of [0, 3])
      for (const d of [0, 3])
        for (const json of [
          ['Dot', L, M],
          ['Union', L, M],
          ['Zip', L, M],
          ['Dot', L, ['If', ['Less', 1, 'd'], ['List', 1, 1]]],
        ]) {
          const ce = reals();
          const held = ce.box(json as never).evaluate();
          ce.assign('c', c);
          ce.assign('d', d);
          expect(held.evaluate().toString()).toBe(
            reals({ c, d })
              .box(json as never)
              .evaluate()
              .toString()
          );
        }
  });

  test('a callback with an effect runs once for each cell', () => {
    const value = executeEpsil(
      reals(),
      'let n = 0; let r = map(x => do { n = n + 1; x }, [If(1 < c, c), If(1 < c, 2)]); [n, r, n]'
    ).value;
    expect(value.toString()).toBe('[2,[If(1 < c, c),If(1 < c, 2)],2]');
  });

  test('a recursive function with a condition that is not decided', () => {
    const run = (source: string) => {
      const ce = new ComputeEngine();
      ce.declare('k', 'integer');
      return executeEpsil(ce, source).value.toString();
    };
    const f = 'function f(n) { [1, If(0 < n, f(n - 1))] }; ';
    expect(run(`${f}Reverse([1, If(0 < k, f(k))])`)).toBe(
      '[If(0 < k, f(k)),1]'
    );
    // The call beside a `Which`, and the function as a callback
    const g = 'function f(n) { if n <= 0 { 0 } else { f(n - 1) } }; ';
    expect(
      run(`${g}Reverse([If(0 < k, f(k)), Which(0 < k, 1, True, 2)])`)
    ).toBe('[Which(0 < k, 1, True, 2),If(0 < k, f(k))]');
    expect(
      run(
        'function t(n) { Reverse([1, If(0 < n, Sum(map(t, [n - 1])))]) }; t(k)'
      )
    ).toBe('[If(0 < k, sum(Map(t, [k - 1]))),1]');
  });

  test('a list of selections beside a list restricted by the same condition', () => {
    const json = [
      'Dot',
      ['List', ['Which', ['Less', 1, 'c'], 'c', 'True', 5], g(2)],
      g(['List', 1, 2]),
    ];
    const ce = reals();
    const held = ce.box(json as never).evaluate();
    ce.assign('c', 0);
    expect(held.evaluate().toString()).toBe('"Missing"');
    ce.assign('c', 3);
    expect(held.evaluate().toString()).toBe('7');
  });

  test('an exact value and its nearest double are two outcomes', () => {
    const ce = reals();
    ce.precision = 30;
    const cell = ce._fn('Which', [
      ce.box(['Less', 1, 'c']),
      ce.box(['Divide', 14, 15]),
      ce.True,
      ce.number(14 / 15),
    ]);
    const held = ce._fn('First', [ce._fn('List', [cell])]).evaluate();
    ce.assign('c', 3);
    expect(held.evaluate().toString()).toBe('14/15');
  });

  test('a long lazy view stays lazy', () => {
    const held = reals()
      .box(['ListJoin', ['List', g(2)], ['Range', 1, 1000000]] as never)
      .evaluate();
    expect(held.operator).not.toBe('List');
  });

  // `[r, r]` repeated 40 times has 2^40 cells and 41 different lists.
  test('a list that occurs many times in a list is read once', () => {
    expect(
      executeEpsil(
        reals(),
        'let r = [If(1 < c, 2), 1]; for i in 1..40 { r = [r, 1] }; Length(Reverse(r))'
      ).value.toString()
    ).toBe('2');
    const ce = reals();
    let r = ce.box(['List', g(2), 1] as never);
    for (let i = 0; i < 40; i++) r = ce._fn('List', [r, r]);
    expect(ce._fn('Reverse', [r]).evaluate().count).toBe(2);
    expect(
      executeEpsil(
        reals(),
        'let r = [1, 2]; for i in 1..40 { r = [r, r] }; Length(Reverse(r))'
      ).value.toString()
    ).toBe('2');
  });
});
