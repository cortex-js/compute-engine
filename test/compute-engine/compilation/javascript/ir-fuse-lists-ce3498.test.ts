/**
 * CE-3498: list operations that build no list they do not need, in compiled
 * JavaScript (`forward`, `filters` and `matrixRows` of
 * `compilation/ir/passes.ts`; `compilation/ir/README.md`, "Lists").
 *
 * - CE-3498.1: a `Map` of a `Filter` stores the image in the loop of the
 *   filter.
 * - CE-3498.2: a build whose body holds a loop is computed where it is
 *   read; the product of two matrices is computed only at the elements read.
 * - CE-3498.3: an element-wise operation in the body of a loop, or of the
 *   second operand of `Dot`, is computed at the element read.
 * - CE-3498.4: a slice (`Take`, `Drop`, `xs[a..b]`) is read where it is.
 * - CE-3498.5: two reductions of one list are one loop, also `Max` and `Min`;
 *   a sum of a constant is a product.
 * - CE-3498.6: a comprehension of several generators with a condition after
 *   the last one is one filter of the product.
 *
 * Each program is compared with the interpreter.
 */
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import {
  executeEpsil,
  parseEpsil,
  resolveLibraryNames,
} from '../../../../src/epsil.js';

type Value = number | number[] | number[][];
type Inputs = Record<string, Value>;

const TYPES: Record<string, string> = {
  xs: 'list<real>',
  ys: 'list<real>',
  A: 'matrix<real>',
  B: 'matrix<real>',
  i: 'integer',
  j: 'integer',
  n: 'integer',
  r: 'real',
};

const boxed = (v: Value): any =>
  Array.isArray(v) ? ['List', ...(v as Value[]).map(boxed)] : v;

/** The number of loops (each charges its passes with `_SYS.tick`) and of
 *  arrays in the code of `src`, after a comparison of its values with the
 *  interpreter's at each of `cases`. */
function check(src: string, cases: Inputs[]): [arrays: number, loops: number] {
  const ce = new ComputeEngine();
  for (const name of Object.keys(cases[0])) ce.declare(name, TYPES[name]);
  const expr = ce.box(resolveLibraryNames(parseEpsil(src)[0], src, ce));
  const result = compile(expr, { to: 'javascript', fallback: false } as any);
  for (const inputs of cases) {
    for (const [name, v] of Object.entries(inputs))
      ce.assign(name, ce.box(boxed(v)));
    const plain = (x: any): unknown =>
      x.operator === 'List' || x.operator === 'Tuple'
        ? x.ops.map(plain)
        : x.symbol === 'True'
          ? true
          : x.symbol === 'False'
            ? false
            : x.re;
    expect([src, inputs, result.run!(inputs as any)]).toEqual([
      src,
      inputs,
      plain(expr.evaluate({ materialization: true })),
    ]);
  }
  const count = (s: string) => result.code!.split(s).length - 1;
  return [count('new Array(') + count('= [];'), count('_SYS.tick(')];
}

const LISTS: Inputs[] = [
  { xs: [] },
  { xs: [-1] },
  { xs: [3, -1, 4, 1.5, 5] },
  { xs: [0.5, 0.25, -9, 2.5, -3, 7] },
];

describe('CE-3498.1: a Map of a Filter is one loop', () => {
  test.each([
    '[x * x for x in xs if x > 0]',
    'map(x => 2 * x, filter(xs, x => x > 0))',
    'map(y => y + 1, map(x => 2 * x, filter(xs, x => x > 0)))',
    '[if x > 2 then x * x else -x for x in xs if x > 0]',
    '[x > 2 for x in xs if x > 0]',
    '[(x, x * x) for x in xs if x > 0]',
    'map(x => 2 * x, filter(map(y => y - 1, xs), x => x > 0))',
  ])('%s', (src) => expect(check(src, LISTS)).toEqual([1, 1]));

  test('a factor that reads no element is computed before the filter', () =>
    expect(
      check(
        '[x * sqrt(r + 1) for x in xs if x > 0]',
        LISTS.map((x) => ({ ...x, r: 3 }))
      )
    ).toEqual([1, 1]));

  test('an image that is a sum is computed only where it is kept', () => {
    expect(
      check('[sum([x * y for y in ys]) for x in xs if x > 0]', [
        { xs: [1, -2, 3], ys: [4, 5] },
        { xs: [1], ys: [] },
        { xs: [], ys: [1] },
      ])
    ).toEqual([1, 2]);
  });

  test('the count of the filter is still known', () =>
    expect(
      check('length([x * x for x in xs if x > 0])', LISTS)
    ).toEqual([0, 1]));

  test('an image that reads the count keeps the list', () => {
    const src = 'let v = filter(xs, x => x > 0); map(x => x / length(v), v)';
    expect(check(src, LISTS)).toEqual([2, 2]);
  });

  test('a filter read twice keeps its list', () => {
    const src = 'let v = filter(xs, x => x > 0); (map(x => 2 * x, v), v)';
    expect(check(src, LISTS)[0]).toBe(2);
  });
});

const MATRICES: Inputs[] = [
  { A: [[1, 2], [3, 4]], B: [[5, 6], [7, 8]] },
  { A: [[1.5]], B: [[-2]] },
  {
    A: [[1, 0, 2], [-1, 3, 1], [2, 2, 0.5]],
    B: [[3, 1, 0], [2, 1, 4], [1, 0, -1]],
  },
];

describe('CE-3498.2: a build whose body holds a loop', () => {
  test.each([
    'sum(map(row => sum(row), A))',
    'max(map(row => sum(row), A))',
    'sum(filter(map(row => sum(row), A), s => s > 3))',
  ])('%s', (src) =>
    expect(check(src, MATRICES.map(({ A }) => ({ A })))).toEqual([0, 2])
  );

  test('length(dot(A, B)[i]) computes no element', () =>
    expect(
      check(
        'length(dot(A, B)[i])',
        MATRICES.map((m) => ({ ...m, i: 1 }))
      )
    ).toEqual([0, 0]));

  test.each([
    ['trace(dot(A, B))', [0, 2]],
    ['diagonal(dot(A, B))', [1, 2]],
  ] as const)('%s reads only the diagonal', (src, expected) =>
    expect(check(src, MATRICES)).toEqual(expected)
  );

  test('dot(A, B)[i][j] computes one element', () => {
    const indices = [-4, -3, -1, 0, 1, 2, 3, 4];
    const cases = MATRICES.flatMap((m) =>
      indices.flatMap((i) => indices.map((j) => ({ ...m, i, j })))
    );
    expect(check('dot(A, B)[i][j]', cases)).toEqual([0, 1]);
  });

  test('dot(A, B)[1][j] at a constant row', () =>
    expect(
      check('dot(A, B)[1][j]', MATRICES.map((m) => ({ ...m, j: 1 })))
    ).toEqual([0, 1]));

  test('a product that is the result is a matrix', () =>
    expect(check('dot(A, B)', MATRICES)).toEqual([2, 3]));

  test('a product read twice is computed once', () =>
    expect(
      check('let C = dot(A, B); (trace(C), C[1][1])', MATRICES)[0]
    ).toBe(2));

  test('a trace of a matrix that is not square fails', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'matrix<real>');
    ce.declare('B', 'matrix<real>');
    const run = compile(ce.box(['Trace', ['Dot', 'A', 'B']]), {
      to: 'javascript',
      fallback: false,
    } as any).run!;
    const A = [[1, 2]];
    const B = [[1, 2], [3, 4]];
    expect(() => run({ A, B } as any)).toThrow(/expected-square-matrix/);
  });

  test('rows that a check proves to exist are read under the check', () => {
    const ce = new ComputeEngine();
    for (const name of ['A', 'B', 'n']) ce.declare(name, TYPES[name]);
    const run = compile(
      ce.box(['Sum', ['Trace', ['Add', 'A', 'B']], ['Tuple', 'i', 1, 'n']]),
      { to: 'javascript', fallback: false } as any
    ).run!;
    const [A, B] = [[[1, 2], [3, 4]], [[1, 2]]];
    expect(run({ A, B, n: 0 } as any)).toBe(0);
    expect(() => run({ A, B, n: 1 } as any)).toThrow(RangeError);
    expect(run({ A, B: A, n: 2 } as any)).toBe(20);
  });

  test('a count of 2^32 elements is refused as the build refused it', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    const src = 'sum(map(k => sum(map(m => m * k, 1..3)), 1..n))';
    const expr = ce.box(resolveLibraryNames(parseEpsil(src)[0], src, ce));
    const { run, code } = compile(expr, {
      to: 'javascript',
      fallback: false,
    } as any);
    expect(code).not.toContain('new Array(');
    expect(run!({ n: 3 })).toBe(36);
    expect(() => run!({ n: 2 ** 32 })).toThrow(/a list of more than/);
  });
});

/** The arrays and the loops of the code of the user function `f` of `src`,
 *  called with arguments of the types `types`, after a comparison with the
 *  interpreter at each of `calls`. */
function checkFunction(
  src: string,
  types: string[],
  calls: Value[][]
): [arrays: number, loops: number] {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  executeEpsil(ce, src);
  const names = types.map((_, k) => `p${k}`);
  const { run, code } = compile(
    ce.box([
      'Function',
      ['f', ...names],
      ...names.map((p, k) => ['Typed', p, { str: types[k] }]),
    ] as any),
    { to: 'javascript', fallback: false } as any
  );
  for (const args of calls) {
    const value = ce
      .box(['f', ...args.map(boxed)] as any)
      .evaluate({ materialization: true });
    expect([src, args, (run as any)(...args)]).toEqual([
      src,
      args,
      value.operator === 'List' ? value.ops!.map((x) => x.re) : value.re,
    ]);
  }
  const count = (s: string) => code!.split(s).length - 1;
  return [count('new Array(') + count('= [];'), count('_SYS.tick(')];
}

describe('CE-3498.3: an element-wise operation in the body of a loop', () => {
  const rows: Value[][] = [
    [[[1, 2], [3, 4]]],
    [[[1.5, -2, 0.25]]],
    [[[2], [-3], [0.5]]],
  ];
  test.each([
    ['[sum(row^2) for row in A]', 'matrix<real>'],
    ['[sum(row^2) for row in A]', 'list<list<real>>'],
    ['[max(abs(row - 1)) for row in A]', 'matrix<real>'],
    ['[sum(2 * row + 1) for row in A]', 'list<list<real>>'],
  ])('%s of a %s makes the result only', (body, type) =>
    expect(
      checkFunction(`function f(A: ${type}) { ${body} }`, [type], rows)
    ).toEqual([1, 2])
  );

  test('rows of two lengths', () =>
    expect(
      checkFunction(
        'function f(A: list<list<real>>) { [sum(row^2) for row in A] }',
        ['list<list<real>>'],
        [[[[1, 2, 3], [4]]], [[[0.5], [1, 2]]]]
      )
    ).toEqual([1, 2]));

  const PAIRS: Inputs[] = [
    { xs: [1, 2, 3], ys: [4, -5, 0.5] },
    { xs: [2], ys: [3] },
  ];
  test.each([
    'dot(xs - 1, 2 * ys)',
    'dot(xs, map(y => y * y, ys))',
    'dot(map(x => x + 1, xs), map(y => y * y, ys))',
  ])('%s makes no list', (src) =>
    expect(check(src, PAIRS)).toEqual([0, 1])
  );

  test('lists of two lengths are refused', () => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<real>');
    ce.declare('ys', 'list<real>');
    const src = 'dot(xs - 1, 2 * ys)';
    const { run } = compile(
      ce.box(resolveLibraryNames(parseEpsil(src)[0], src, ce)),
      { to: 'javascript', fallback: false } as any
    );
    expect(() => run!({ xs: [1, 2], ys: [1, 2, 3] } as any)).toThrow(
      /incompatible-dimensions/
    );
  });

  test('a factor of every row is computed once', () =>
    expect(
      checkFunction(
        'function f(A: matrix<real>, v: list<real>) { [dot(row - 1, 2 * v) for row in A] }',
        ['matrix<real>', 'list<real>'],
        [[[[1, 2], [3, 4]], [5, 6]]]
      )
    ).toEqual([2, 3]));

  test('a loop over the length of another list (Dot)', () => {
    // `Dot` reads its second list over the length of the first, after it
    // compares the two lengths: lengths that differ throw a `RangeError`,
    // the interpreter's `incompatible-dimensions`.
    const ce = new ComputeEngine();
    ce.declare('A', 'list<real>');
    ce.declare('B', 'list<real>');
    for (const body of [['If', ['Greater', 'x', 0], 'x', 0], 1]) {
      const dot = compile(
        ce.box(['Dot', 'A', ['Map', ['Function', body, 'x'], 'B']]),
        { to: 'javascript', fallback: false } as any
      );
      expect(dot.code).not.toMatch(/new Array\(|= \[\];/);
      expect(() => dot.run!({ A: [1, 2, 3], B: [5] })).toThrow(RangeError);
      expect(dot.run!({ A: [1, 2], B: [5, -1] })).toBe(body === 1 ? 3 : 5);
    }
  });
});

describe('CE-3498.4: a slice read by one consumer is no copy', () => {
  const XS = [4, -1, 2.5, 8, 0.5];
  const withN = (ns: number[]): Inputs[] => ns.map((n) => ({ xs: XS, n }));

  test('the difference of two slices is one loop', () => {
    expect(
      check('drop(xs, 1) - take(xs, n - 1)', withN([5]))
    ).toEqual([1, 1]);
    expect(check('xs[2..n] - xs[1..n - 1]', withN([2, 3, 5]))).toEqual([1, 1]);
  });

  test.each([
    'sum(drop(xs, 1)^2)',
    'sum(take(xs, n))',
    'sum(take(xs, n) * take(xs, n))',
    'sum(drop(xs, n))',
  ])('%s makes no list', (src) =>
    expect(check(src, withN([-7, -2, -1, 0, 1, 3, 5, 9]))).toEqual([0, 1])
  );

  test('a prefix of a pure map feeds the reduction directly', () => {
    expect(check('xs |> map(t => t^2) |> take(2) |> sum', LISTS)).toEqual([0, 1]);
  });

  test('taking a prefix preserves the size guard of the mapped list', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    const src = '1..n |> map(t => t^2) |> take(2) |> sum';
    const expr = ce.box(resolveLibraryNames(parseEpsil(src)[0], src, ce));
    const { run } = compile(expr, { to: 'javascript', fallback: false });
    expect(run!({ n: 3 })).toBe(5);
    expect(() => run!({ n: 2 ** 32 })).toThrow(/a list of more than/);
  });

  test('a slice read by several reductions is no copy', () => {
    const src = 'let t = drop(xs, 1); sum(t) / length(t) + max(t)';
    expect(check(src, [{ xs: XS }, { xs: [1, 2] }])[0]).toBe(0);
  });

  test('a slice that is the result, or that a list reads, is a copy', () => {
    expect(check('drop(xs, 1)', [{ xs: XS }, { xs: [] }])).toEqual([1, 1]);
    expect(
      check('let t = drop(xs, 1); (t, sum(t))', [{ xs: XS }])[0]
    ).toBe(1);
  });

  test('a list that is not a view and is read twice is computed once', () => {
    const src =
      'let t = map(x => x * x + 1, xs); sum(t) + t[1] + sum(map(x => x * t[2], xs))';
    expect(check(src, [{ xs: XS }])[0]).toBe(1);
  });

  test('slices of two lengths are refused', () => {
    for (const src of ['drop(xs, 1) - take(xs, n)', 'xs[2..n] - xs[1..n]']) {
      const ce = new ComputeEngine();
      ce.declare('xs', 'list<real>');
      ce.declare('n', 'integer');
      const { run } = compile(
        ce.box(resolveLibraryNames(parseEpsil(src)[0], src, ce)),
        { to: 'javascript', fallback: false } as any
      );
      expect(() => run!({ xs: XS, n: 2 } as any)).toThrow(
        /incompatible-dimensions/
      );
    }
  });

  test('a slice of 2^32 elements is refused as the copy refused it', () => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<real>');
    ce.declare('n', 'integer');
    const src = 'xs[2..n] - xs[1..n - 1]';
    const { run } = compile(
      ce.box(resolveLibraryNames(parseEpsil(src)[0], src, ce)),
      { to: 'javascript', fallback: false } as any
    );
    expect(() => run!({ xs: XS, n: 2 ** 32 + 1 } as any)).toThrow(
      /a list of more than/
    );
  });
});

describe('CE-3498.5: the reductions of one list', () => {
  test.each([
    'let ps = xs[_ >= 0]; (min(ps), max(ps))',
    'let ps = xs[_ >= 0]; (min(ps), mean(ps), max(ps))',
    'xs[_ >= 0] |> (sum, max)',
    'xs[_ >= 0] |> (min, mean, max)',
    'xs |> (_^2) |> (sum, max)',
  ])('%s needs no intermediate list', (src) => {
    expect(check(src, [...LISTS, { xs: [3, 3, 8] }])).toEqual([0, 1]);
  });

  test('an empty test used before the reductions stays before them', () => {
    const src = `
      let ps = xs[_ > 0]
      let empty = length(ps) == 0
      let v = 4 if empty else 8
      (min(ps), max(ps), v)
    `;
    check(src, LISTS);
  });

  test.each([
    'max(xs) - min(xs)',
    '(max(xs), min(xs), sum(xs), mean(xs))',
    'sum([1 for x in xs if x > 0])',
    'sum([-3 for x in xs if x > 0])',
  ])('%s is one loop', (src) =>
    expect(check(src, LISTS.slice(1))).toEqual([0, 1])
  );

  test('a constant that is not an integer is added at each pass', () =>
    expect(
      check('sum([0.1 for x in xs if x > 0])', LISTS)
    ).toEqual([0, 2]));

  test('a sum of ones over a list is its length', () =>
    expect(check('sum([1 for x in xs])', LISTS)).toEqual([0, 0]));

  test('a reduction that reads the first one is a second loop', () =>
    expect(
      check('let m = max(xs); sum([x / m for x in xs])', LISTS.slice(2))[1]
    ).toBe(2));
});

describe('CE-3498.6: several generators with a condition after the last', () => {
  const NS: Inputs[] = [0, 1, 2, 3, 7].map((n) => ({ n }));
  test.each([
    '[i * j for i in 1..n, j in 1..n if i < j]',
    '[100 * i + 10 * j + k for i in 1..n, j in 1..2, k in 1..n if i < k]',
    '[(i, j) for i in 1..n, j in 1..n if i < j]',
    '[i < 2 for i in 1..n, j in 1..n if i != j]',
  ])('%s: one loop, one array', (src) =>
    expect(check(src, NS)).toEqual([1, 1])
  );

  test('a reduction makes no list', () =>
    expect(check('sum([i * j for i in 1..n, j in 1..n if i < j])', NS)).toEqual(
      [0, 1]
    ));

  test('a source that is a list', () =>
    expect(
      check('[x * j for x in xs, j in 1..n if x > 0 and j != 2]', [
        { xs: [1, -2, 3], n: 3 },
        { xs: [], n: 2 },
      ])
    ).toEqual([1, 1]));

  // The final range is evaluated for each outer index. The first
  // example has about n ln(n) elements, not n squared.
  test.each([
    '[1 for i in 1..n, j in 1..floor(n / i)]',
    '[i * j for i in 1..n, j in i + 1..n]',
    '[i * j for i in 1..n, j in 1..i if j != 2]',
  ])('%s visits the dependent range in order', (src) => {
    check(src, NS);
  });

  test.each([
    '[i * j for i in 1..n if i == 1, j in 1..n]',
    '[i * x for i in 1..n, x in drop([1, 2, 3], i)]',
  ])('%s declines', (src) =>
    expect(() => check(src, NS)).toThrow(/several clauses/)
  );
});
