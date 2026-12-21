import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';
import { descriptorStats } from '../../../../src/compute-engine/boxed-expression/operand-descriptor';
import type { Expression } from '../../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../../src/math-json/types';

/**
 * The type of a list that a spread literal makes from another list and some
 * more elements (`[...xs, v]`, `ListJoin(xs, [v])`) is computed from the walk
 * of the first list and the elements added (`joinedListLiteralType()` in
 * `library/collections.ts`), when the list is data: numbers, strings,
 * booleans, records of data, and the lists and tuples of such data. It must
 * be the type of the same list written out, which the type handler of `List`
 * gives.
 *
 * A loop that appends with `out = [...out, v]` typed the whole list at each
 * turn (CE-3494).
 */

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

const list = (xs: readonly MathJsonExpression[]): Expression =>
  ce.box(['List', ...xs]).evaluate();

/** `[...first, ...added]`, as the spread literal evaluates it when `first`
 * is the value of a variable. The node is made with `_fn`: the canonical
 * form of a `ListJoin` of two list literals is one list literal, which is
 * not evaluated as a join. */
const append = (
  first: Expression,
  added: readonly MathJsonExpression[]
): Expression => {
  const joined = ce._fn('ListJoin', [first, list(added)]).evaluate();
  expect(joined.operator).toBe('List');
  return joined;
};

const str = (s: string): MathJsonExpression => ({ str: s });

const record = (
  fields: Record<string, MathJsonExpression>
): MathJsonExpression => [
  'Dictionary',
  ...Object.entries(fields).map(
    ([k, v]) => ['KeyValuePair', str(k), v] as MathJsonExpression
  ),
];

// Each case: the elements of the first list, then the elements added.
const CASES: [string, MathJsonExpression[], MathJsonExpression[]][] = [
  ['integers', [1, 2, 3], [4]],
  ['an integer after reals', [0.5, 1.5], [2]],
  ['a real after integers', [1, 2], [0.5]],
  ['a rational after integers', [1, 2], [['Rational', 1, 2]]],
  [
    'an integer past the machine range',
    [1],
    [{ num: '123456789012345678901234567890' }],
  ],
  ['NaN after integers', [1, 2], ['NaN']],
  ['an infinity after integers', [1, 2], ['PositiveInfinity']],
  ['a complex number after integers', [1, 2], [['Complex', 1, 2]]],
  ['strings', [str('a')], [str('b')]],
  ['a string after numbers', [1, 2], [str('a')]],
  ['a number after strings', [str('a')], [1]],
  ['an element added to the empty list', [], [1]],
  ['nothing added', [1, 2], []],
  ['nothing added to the empty list', [], []],
  ['several elements added', [1], [2, 0.5, 3]],
  ['a row of the same length', [['List', 1, 2]], [['List', 3, 4]]],
  [
    'a row of reals after rows of integers',
    [['List', 1, 2]],
    [['List', 0.5, 4]],
  ],
  ['a row of another length', [['List', 1, 2]], [['List', 3]]],
  [
    'a row after rows of two lengths',
    [
      ['List', 1, 2],
      ['List', 3],
    ],
    [['List', 4, 5]],
  ],
  ['a number after rows', [['List', 1, 2]], [3]],
  ['a row after numbers', [3], [['List', 1, 2]]],
  ['an empty row after an empty row', [['List']], [['List']]],
  ['a row after an empty row', [['List']], [['List', 1]]],
  [
    'a matrix after a matrix',
    [['List', ['List', 1, 2], ['List', 3, 4]]],
    [['List', ['List', 5, 6], ['List', 7, 8]]],
  ],
  [
    'a row of strings after a row of numbers',
    [['List', 1, 2]],
    [['List', str('a'), str('b')]],
  ],
  ['a pair after pairs', [['Tuple', 1, 2]], [['Tuple', 3, 4]]],
  ['a pair of other types', [['Tuple', 1, 2]], [['Tuple', 0.5, str('a')]]],
  ['a triple after pairs', [['Tuple', 1, 2]], [['Tuple', 1, 2, 3]]],
  ['a number after pairs', [['Tuple', 1, 2]], [3]],
  ['a pair after numbers', [3], [['Tuple', 1, 2]]],
  [
    'a pair that holds a list',
    [['Tuple', 1, ['List', 1, 2]]],
    [['Tuple', 2, ['List', 3]]],
  ],
  ['a row of pairs', [['List', ['Tuple', 1, 2]]], [['List', ['Tuple', 3, 4]]]],
  ['a boolean after booleans', ['True'], ['False']],
  ['a boolean after numbers', [1], ['True']],
  ['a number after booleans', ['True'], [1]],
  ['a row of booleans', [['List', 'True']], [['List', 'False']]],
  ['a pair with a boolean', [['Tuple', 1, 'True']], [['Tuple', 2, 'False']]],
  ['a record after records', [record({ a: 1 })], [record({ a: 2 })]],
  [
    'a record with a real after records with an integer',
    [record({ a: 1 })],
    [record({ a: 0.5 })],
  ],
  ['a record with other keys', [record({ a: 1 })], [record({ b: str('x') })]],
  ['a record with one more key', [record({ a: 1 })], [record({ a: 2, b: 3 })]],
  [
    'a record that holds a list',
    [record({ a: 1, xs: ['List', 1, 2] })],
    [record({ a: 2, xs: ['List', 3] })],
  ],
  [
    'a record that holds a record',
    [record({ a: record({ b: 1 }) })],
    [record({ a: record({ b: 0.5 }) })],
  ],
  [
    'a record that holds a boolean and a pair',
    [record({ on: 'True', p: ['Tuple', 1, 2] })],
    [record({ on: 'False', p: ['Tuple', 3, 4] })],
  ],
  ['a record after numbers', [1, 2], [record({ a: 1 })]],
  ['a number after records', [record({ a: 1 })], [2]],
  [
    'a row of records',
    [['List', record({ a: 1 })]],
    [['List', record({ a: 2 })]],
  ],
  [
    'a pair that holds a record',
    [['Tuple', 1, record({ a: 1 })]],
    [['Tuple', 2, record({ a: 2 })]],
  ],
  // Not data: the type handler of `List` gives these.
  ['a symbol after numbers', [1], ['x']],
  ['a number after a symbol', ['x'], [1]],
  ['a sum after numbers', [1], [['Add', 'x', 1]]],
  ['a record that holds a symbol', [record({ a: 1 })], [record({ a: 'x' })]],
  [
    'a record after a record that holds a symbol',
    [record({ a: 'x' })],
    [record({ a: 1 })],
  ],
];

describe('the type of a list made by a spread literal', () => {
  test.each(CASES)('%s', (_name, first, added) => {
    const written = list([...first, ...added]).type.toString();
    // No spread literal made the first list.
    expect(append(list(first), added).type.toString()).toBe(written);
    // The first list is itself the result of a spread literal.
    const prefix = append(list([]), first);
    expect(prefix.type.toString()).toBe(list(first).type.toString());
    expect(append(prefix, added).type.toString()).toBe(written);
  });

  test('each list of a chain of appends has the type of the list written out', () => {
    const elements: MathJsonExpression[] = [
      1,
      2,
      0.5,
      ['Rational', 1, 3],
      'NaN',
      str('a'),
      ['List', 1, 2],
      ['List', 3, 4],
      ['Tuple', 1, 2],
      3,
    ];
    for (let start = 0; start < elements.length; start++) {
      let out = list([]);
      for (let k = start; k < elements.length; k++) {
        out = append(out, [elements[k]]);
        expect(out.type.toString()).toBe(
          list(elements.slice(start, k + 1)).type.toString()
        );
      }
    }
  });

  test('a chain of rows keeps the dimensions of a matrix', () => {
    let out = list([]);
    for (let k = 1; k <= 4; k++) out = append(out, [['List', k, k + 1, k + 2]]);
    expect(out.type.toString()).toBe('matrix<integer^(4x3)>');
    expect(append(out, [['List', 1]]).type.toString()).toBe(
      list([
        ['List', 1, 2, 3],
        ['List', 2, 3, 4],
        ['List', 3, 4, 5],
        ['List', 4, 5, 6],
        ['List', 1],
      ]).type.toString()
    );
  });

  test('a list that holds a failed cell is typed as the list written out', () => {
    const failed: MathJsonExpression = ['Divide', 1, str('a')];
    const written = list([1, 2, failed]);
    const joined = append(append(list([]), [1, 2]), [failed]);
    expect(joined.isValid).toBe(false);
    expect(joined.type.toString()).toBe(written.type.toString());
    // A valid element after the failed one.
    expect(append(joined, [3]).type.toString()).toBe(
      list([1, 2, failed, 3]).type.toString()
    );
  });

  test('a list of the host (`ce.list()`) as the first operand', () => {
    const joined = append(ce.list([1, 2, 3]), [0.5]);
    expect(joined.type.toString()).toBe(list([1, 2, 3, 0.5]).type.toString());
  });

  test('the type is computed again after a change of the world version', () => {
    const first = append(list([]), [1, 2, 3]);
    const before = first.type.toString();
    const next = append(first, [4]);
    // An assumption advances the world version.
    ce.assume(ce.parse('n > 0'));
    expect(first.type.toString()).toBe(before);
    expect(next.type.toString()).toBe(list([1, 2, 3, 4]).type.toString());
    expect(append(next, [0.5]).type.toString()).toBe(
      list([1, 2, 3, 4, 0.5]).type.toString()
    );
  });
});

describe('the cost of the type of a list made by a spread literal', () => {
  // The descriptors built are counted (`descriptorStats`): one for each
  // element that the walk describes.
  const builtFor = (x: Expression): number => {
    const before = descriptorStats.built;
    void x.type;
    return descriptorStats.built - before;
  };

  test('only the elements added are described', () => {
    let out = append(list([]), ['a', 'b', 'c', 'd'].map(str));
    expect(builtFor(out)).toBe(4);
    for (let k = 0; k < 20; k++) {
      out = append(out, [str(`s${k}`)]);
      expect(builtFor(out)).toBe(1);
    }
    out = append(out, [str('x'), str('y')]);
    expect(builtFor(out)).toBe(2);
  });

  test('no element of a list of machine numbers is described', () => {
    // The join is a list with a numeric store (`machineNumberJoin()`),
    // typed from its numbers.
    let out = append(list([]), [1, 2, 3]);
    expect(builtFor(out)).toBe(0);
    for (let k = 0; k < 20; k++) {
      out = append(out, [k]);
      expect(builtFor(out)).toBe(0);
    }
    expect(builtFor(append(list([1, 2, 3]), [4]))).toBe(0);
  });

  test('a list of pairs', () => {
    let out = append(list([]), [['Tuple', 0, 0]]);
    void out.type;
    for (let k = 1; k < 20; k++) {
      out = append(out, [['Tuple', k, k * k]]);
      expect(builtFor(out)).toBe(1);
    }
    expect(out.type.toString()).toBe('list<tuple<integer, integer>^20>');
  });

  test.each([
    ['booleans', (k: number): MathJsonExpression => (k % 2 ? 'True' : 'False')],
    ['records', (k: number) => record({ x: k, y: k / 4 })],
    [
      'records that hold a list and a record',
      (k: number) => record({ xs: ['List', k, k], r: record({ on: 'True' }) }),
    ],
  ])('a list of %s', (_name, element) => {
    let out = append(list([]), [element(0)]);
    void out.type;
    for (let k = 1; k < 20; k++) {
      out = append(out, [element(k)]);
      expect(builtFor(out)).toBe(1);
    }
    expect(out.type.toString()).toBe(
      list(Array.from({ length: 20 }, (_, k) => element(k))).type.toString()
    );
  });

  test('every element is described when no spread literal made the first list', () => {
    const first = list(['a', 'b', 'c'].map(str));
    expect(builtFor(append(first, [str('d')]))).toBe(4);
  });

  test('the join reads the type of its first operand, so its walk is known', () => {
    const first = append(list([]), ['a', 'b', 'c'].map(str));
    expect(builtFor(append(first, [str('d')]))).toBe(1);
  });
});

describe('a loop that appends to a list', () => {
  // The number of descriptors built by the whole loop is in proportion to
  // the number of turns: it was in proportion to its square.
  const builtBy = (source: MathJsonExpression, n: number): number => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const f = engine.box(source);
    engine.function('Apply', [f, engine.number(8)]).evaluate();
    const before = descriptorStats.built;
    const value = engine.function('Apply', [f, engine.number(n)]).evaluate();
    expect(value.isValid).toBe(true);
    return descriptorStats.built - before;
  };
  const loop = (element: MathJsonExpression): MathJsonExpression => [
    'Function',
    [
      'Block',
      ['Declare', 'out', { str: 'list' }, ['List']],
      [
        'Loop',
        ['Assign', 'out', ['ListJoin', 'out', ['List', element]]],
        ['Element', 'k', ['Range', 1, 'n']],
      ],
      ['Length', 'out'],
    ],
    'n',
  ];

  test.each([
    ['numbers', ['Multiply', 'k', 'k']],
    ['pairs', ['Tuple', 'k', ['Multiply', 'k', 'k']]],
    ['rows', ['List', 'k', ['Multiply', 'k', 'k']]],
    ['booleans', ['Equal', ['Mod', 'k', 2], 0]],
    ['records', record({ x: 'k', y: ['Multiply', 'k', 'k'] })],
  ] as [string, MathJsonExpression][])('%s', (_name, element) => {
    const [small, large] = [
      builtBy(loop(element), 40),
      builtBy(loop(element), 160),
    ];
    // Four times the turns: about four times the descriptors, not sixteen.
    // A list of numbers builds none (`machineNumberJoin()`).
    expect(large).toBeLessThanOrEqual(6 * small);
  });
});

describe('the value of a loop that appends to a list', () => {
  // The list that the loop builds, against the same list from a
  // comprehension. A stored list of data is not walked at the store
  // (`snapshotRunVariables()`, `listedAssignedValue()`), and the walk of a
  // record builds its entries only when a value changed.
  const run = (source: string): unknown => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    executeEpsil(engine, source);
    return engine.function('f', [6]).evaluate().json;
  };
  const looped = (first: string, element: string) => `
function f(n: integer) {
  let out = ${first}
  for k in 1..n { out = [...out, ${element}] }
  out
}`;
  const listed = (first: string, element: string) => `
function f(n: integer) {
  [...${first}, ...[${element} for k in 1..n]]
}`;

  test.each([
    ['numbers', '[]', 'k * k'],
    ['reals', '[0.5]', 'k / 4.0'],
    ['strings', '["a"]', 'stringFrom(k)'],
    ['pairs', '[(0, 0)]', '(k, k * k)'],
    ['rows', '[[0, 0]]', '[k, k * k]'],
    ['rows of several lengths', '[[0]]', '[j for j in 1..k]'],
    ['booleans', '[true]', 'k % 2 == 0'],
    ['records', '[{x: 0, y: 0}]', '{x: k, y: k * k}'],
    ['records that hold a list', '[{x: 0, ys: [0, 0]}]', '{x: k, ys: [k, k]}'],
    [
      'records that hold a record, a pair and a boolean',
      '[{r: {a: 0}, p: (0, 0), on: true}]',
      '{r: {a: k}, p: (k, k * k), on: k % 2 == 0}',
    ],
    ['records of fractions', '[{x: 0}]', '{x: k * 3}'],
  ])('%s', (_name, first, element) => {
    const value = run(looped(first, element));
    expect(value).toEqual(run(listed(first, element)));
    // The head `List` and the elements: those of the first list and six more.
    expect(Array.isArray(value) && value.length).toBe(first === '[]' ? 7 : 8);
  });

  test('a variable of the run in an appended record is read at the store', () => {
    // The stored record holds the value of `a` at the store, not the
    // variable: a later write of `a` does not change it.
    expect(
      run(`
function f(n: integer) {
  let out = [{x: 0}]
  let a = 1
  for k in 1..n {
    out = [...out, {x: a}]
    a = a + k
  }
  listFrom([r.x for r in out])
}`)
    ).toEqual(['List', 0, 1, 2, 4, 7, 11, 16]);
  });

  test('tagged values', () => {
    expect(
      run(`
type shape = disk(r: real) | square(s: real)
function f(n: integer) {
  let out: list<shape> = []
  for k in 1..n { out = [...out, if k % 2 == 0 { disk(k) } else { square(k) }] }
  listFrom([match s {
    disk(r) => r
    square(q) => -q
  } for s in out])
}`)
    ).toEqual(['List', -1, 2, -3, 4, -5, 6]);
  });
});

describe('a list that holds records of data is its own value', () => {
  // Such a list was evaluated record by record, into a new list, at each
  // read of the variable that held it (CE-3494).
  const level = (x: Expression): number =>
    (x as unknown as { _valueDataLevel(): number })._valueDataLevel();

  test('the level of a record', () => {
    expect(level(ce.box(record({ a: 1, b: str('s'), c: 0.5 })))).toBe(2);
    expect(level(ce.box(record({ a: 'True', b: ['List', 1, 2] })))).toBe(2);
    expect(level(ce.box(record({ a: record({ b: ['Tuple', 1, 2] }) })))).toBe(
      2
    );
    // The approximation of an exact fraction is another number.
    expect(level(ce.box(record({ a: ['Rational', 1, 3] })))).toBe(1);
    expect(level(ce.box(record({ a: ['List', ['Rational', 1, 3]] })))).toBe(1);
    expect(
      level(ce.box(record({ a: record({ b: ['Rational', 1, 3] }) })))
    ).toBe(1);
    expect(level(ce.box(record({ a: 'x' })))).toBe(0);
    expect(level(ce.box(record({ a: ['Add', 'x', 1] })))).toBe(0);
    expect(level(ce.box(record({ a: ['List', 1, 'x'] })))).toBe(0);
    expect(level(ce.box(record({ a: record({ b: 'x' }) })))).toBe(0);
    expect(level(ce.box(record({ a: 'Nothing' })))).toBe(0);
    expect(level(ce.box(record({})))).toBe(2);
  });

  test('the evaluation gives the list itself', () => {
    const xs = list([record({ a: 1, on: 'True' }), record({ a: 0.5 })]);
    expect(xs.evaluate()).toBe(xs);
    expect(xs.N()).toBe(xs);
    const nested = list([
      ['List', record({ a: 1 })],
      ['Tuple', record({})],
    ]);
    expect(nested.evaluate()).toBe(nested);
  });

  test('a numeric approximation of a list of records of fractions', () => {
    const xs = list([record({ a: ['Rational', 1, 4] }), record({ a: 2 })]);
    expect(xs.evaluate()).toBe(xs);
    expect(xs.N().json).toEqual(
      list([record({ a: 0.25 }), record({ a: 2 })]).json
    );
  });

  test('a record that holds a symbol is evaluated at each read', () => {
    ce.declare('u', { type: 'integer', value: 1 });
    const xs = ce.box(['List', record({ a: 'u' }), record({ a: 2 })]);
    expect(xs.evaluate().json).toEqual(
      list([record({ a: 1 }), record({ a: 2 })]).json
    );
    ce.assign('u', 5);
    expect(xs.evaluate().json).toEqual(
      list([record({ a: 5 }), record({ a: 2 })]).json
    );
  });

  test('a variable that holds a list of records', () => {
    ce.declare('rs', { value: list([record({ a: ['Rational', 1, 4] })]) });
    const rs = ce.box('rs');
    expect(rs.evaluate().json).toEqual(
      list([record({ a: ['Rational', 1, 4] })]).json
    );
    expect(rs.N().json).toEqual(list([record({ a: 0.25 })]).json);
    // Twice: the second read of each route gives the same value.
    expect(rs.evaluate().json).toEqual(
      list([record({ a: ['Rational', 1, 4] })]).json
    );
    expect(rs.N().json).toEqual(list([record({ a: 0.25 })]).json);
    ce.assign('rs', list([record({ a: 2 }), record({ a: 3 })]));
    expect(rs.evaluate().json).toEqual(
      list([record({ a: 2 }), record({ a: 3 })]).json
    );
  });

  test('a variable named as a boolean constant', () => {
    // A list of data holds no symbol other than `True` and `False`.
    const engine = new ComputeEngine();
    engine.jit = 'off';
    executeEpsil(
      engine,
      `function f(n: integer) {
  let out = [true]
  for k in 1..n { out = [...out, out[k] && k < 3] }
  out
}`
    );
    expect(engine.function('f', [4]).evaluate().json).toEqual([
      'List',
      'True',
      'True',
      'True',
      'False',
      'False',
    ]);
  });
});
