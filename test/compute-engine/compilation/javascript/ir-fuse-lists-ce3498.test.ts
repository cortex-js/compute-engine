/**
 * CE-3498: list operations that build no list they do not need, in compiled
 * JavaScript (`forward`, `filters` and `matrixRows` of
 * `compilation/ir/passes.ts`; `compilation/ir/README.md`, "Lists").
 *
 * - CE-3498.1: a `Map` of a `Filter` stores the image in the loop of the
 *   filter.
 * - CE-3498.2: a build whose body holds a loop is computed where it is
 *   read; the product of two matrices is computed only at the elements read.
 *
 * Each program is compared with the interpreter.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import {
  executeEpsil,
  parseEpsil,
  resolveLibraryNames,
} from '../../../../src/epsil';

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
