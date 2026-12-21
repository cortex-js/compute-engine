/**
 * Lists of lists of integers whose rows have a length known at run time (the
 * lane `rows`) in `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`, "The
 * `bigint` mode"; `compilation/ir/README.md`, "The rows lane"): every
 * element, length, count and index is a `bigint`.
 *
 * - A comprehension or a `Map` whose element is a list of a run-time length
 *   (Pascal's triangle), and its readers: `Length`, `Count`, an element, a
 *   row, `Map`, `Fold`, `Flatten`, `Join`, a filter of the rows.
 * - An input of type `list<list<integer>>`, of rows of different lengths, an
 *   empty row and no row; an element out of range is the pole `NaN`.
 * - An input of type `matrix<integer>`: `Transpose`, `MatrixMultiply`,
 *   `Trace`, `Determinant`, `MatrixPower`, an operation on the elements.
 * - `IdentityMatrix(n)`, `ZeroMatrix(n)`, `Chunk`, `Partition`.
 * - The declines that remain: a row of reals, `Inverse` and the numeric
 *   kernels.
 *
 * Each program gives the interpreter's value, with the passes and with
 * none. Every loop of the code counts to a length of its small inputs, and
 * each run has a time limit.
 */

import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types.js';
import { compileSlice } from '../../../../src/compute-engine/compilation/ir/index.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';

/** A value as a tree: a list or a tuple is an array of its elements, and a
 *  scalar is its text. */
type Tree = string | Tree[];

type Types = Record<string, string>;

/** The value of compiled code: a `bigint` as its digits, a boolean as
 *  `True` or `False`. A `number` is marked with `#`, so that it never
 *  equals the text of an integer of the interpreter: the mode gives a
 *  `bigint`. */
function tree(x: unknown): Tree {
  if (typeof x === 'bigint') return String(x);
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (typeof x === 'number') return `#${x}`;
  if (Array.isArray(x)) return x.map(tree);
  throw new Error(`cannot read ${String(x)}`);
}

/** The interpreter's value as a tree, in the terms of `tree()`. */
function engineTree(e: Expression): Tree {
  if (isNumber(e) && e.isInteger === true) return String(toBigint(e));
  if (isSymbol(e, 'True')) return 'True';
  if (isSymbol(e, 'False')) return 'False';
  if (isFunction(e, 'List') || isFunction(e, 'Tuple'))
    return e.ops.map(engineTree);
  // A list that the interpreter holds lazily (a `Comprehension`, a `Map`):
  // its elements.
  if (e.isFiniteCollection === true) return [...e.each()].map(engineTree);
  throw new Error(`cannot read the value ${e.toString()}`);
}

/** A cell of an input in the MathJSON of the interpreter. */
const mathjson = (x: unknown): unknown =>
  typeof x === 'bigint' || typeof x === 'number'
    ? { num: String(x) }
    : Array.isArray(x)
      ? ['List', ...x.map(mathjson)]
      : x;

/** The program `source`, an Epsil text or a MathJSON expression, with the
 *  inputs declared in `types`. */
function expression(source: unknown, types: Types) {
  const ce = new ComputeEngine();
  for (const [name, type] of Object.entries(types)) ce.declare(name, type);
  if (typeof source !== 'string')
    return { ce, expr: ce.box(source as never) };
  const { ast } = parseSource(source, 'test.epsil', ce);
  resolveLibraryNames(ast!, source, ce);
  const e = ce.box(ast!);
  return {
    ce,
    expr: isFunction(e, 'Program') ? ce._fn('Block', e.ops) : e,
  };
}

/** Run `f` with a time limit of the engine `ce`. */
const limited = <T>(ce: ComputeEngine, f: () => T): T =>
  ce.withTimeLimit(20_000, f);

/** The runs of the code of `source` in the mode, with the passes and with
 *  none, and the code with the passes, its preamble first. */
function both(
  source: unknown,
  types: Types
): {
  runs: ((inputs: Record<string, unknown>) => unknown)[];
  code: string;
} {
  const withPasses = expression(source, types);
  const r = compile(withPasses.expr, {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  expect(r.mode).toBe('bigint');
  const none = expression(source, types);
  const plain = compileSlice(none.expr, {
    target: 'javascript',
    mode: 'bigint',
    passes: false,
  });
  // The code of `compileSlice()` has no entry checks, which convert the
  // `number` cells of a list input: the host gives `bigint` cells there.
  const cells = (x: unknown): unknown =>
    typeof x === 'number'
      ? BigInt(x)
      : Array.isArray(x)
        ? x.map(cells)
        : x;
  return {
    runs: [
      (x) => limited(withPasses.ce, () => r.run!(x as never)),
      (x) =>
        limited(none.ce, () =>
          plain.run(
            Object.fromEntries(
              Object.entries(x).map(([k, v]) => [k, cells(v)])
            ) as never
          )
        ),
    ],
    code: `${r.preamble ?? ''}\n${r.code}`,
  };
}

/** `source` compiles in the mode with the inputs declared in `types`, and
 *  at each of `inputs` its value, with the passes and with none, is the
 *  interpreter's, which reads the inputs as their values. The code with
 *  the passes. */
function agreesAt(
  source: unknown,
  types: Types,
  inputs: Record<string, unknown>[] = [{}]
): string {
  const { runs, code } = both(source, types);
  for (const x of inputs) {
    const { ce, expr } = expression(source, types);
    const values = Object.fromEntries(
      Object.entries(x).map(([k, v]) => [k, ce.box(mathjson(v) as never)])
    );
    const want = engineTree(limited(ce, () => expr.subs(values).evaluate()));
    for (const run of runs) expect(tree(run(x))).toEqual(want);
  }
  return code;
}

/** The value of `source` in the mode at `x`, with the passes and with
 *  none, or the error it throws; both are the same. */
function valueAt(
  source: unknown,
  types: Types,
  x: Record<string, unknown>
): unknown {
  const values = both(source, types).runs.map((run) => {
    try {
      return run(x);
    } catch (e) {
      return e;
    }
  });
  expect(String(values[1])).toEqual(String(values[0]));
  return values[0];
}

/** The message of the decline of `source` in the mode. An error of the
 *  compiler is not a decline. */
function declines(source: unknown, types: Types = {}): string {
  let message: string;
  try {
    compile(expression(source, types).expr, {
      mode: 'bigint',
      fallback: false,
    } as never);
    throw new Error(`${JSON.stringify(source)} compiles`);
  } catch (e) {
    message = String(e);
  }
  expect(message).toMatch(/^CompileDeclineError: /);
  expect(message).not.toMatch(/internal error| compiles$/);
  return message;
}

const PASCAL = 'let t = [[binomial(n, k) for k in 0..n] for n in 0..m]\n';
const M = { m: 'integer' };
const ROWS = { g: 'list<list<integer>>' };
const MATRIX = { M: 'matrix<integer>' };

describe('bigint mode: a list of lists that the program makes', () => {
  test("Pascal's triangle, also of no row", () => {
    const code = agreesAt(`${PASCAL}t`, M, [
      { m: 4 },
      { m: 1 },
      { m: 0 },
      { m: -1 },
    ]);
    // The length of each row is read as a number where JavaScript reads
    // one, and the count of the rows is a `bigint`.
    expect(code).toMatch(/BigInt\(/);
  });

  test('its readers: Length, Count, an element, a row, Map, Fold, Flatten', () => {
    agreesAt(
      `${PASCAL}(length(t), count(t), t[3][2], t[-1][-2], t[4, 3], sum(first(t)), sum(last(t)))`,
      M,
      [{ m: 4 }, { m: 9 }]
    );
    agreesAt(`${PASCAL}t |> map(r => sum(r))`, M, [
      { m: 0 },
      { m: 5 },
      // Sums beyond 2^53.
      { m: 70 },
    ]);
    agreesAt(`${PASCAL}t |> map(r => length(r))`, M, [{ m: 3 }]);
    agreesAt(`${PASCAL}t |> fold((a, r) => a + max(r), 0)`, M, [
      { m: 0 },
      { m: 60 },
    ]);
    agreesAt(`${PASCAL}flatten(t)`, M, [{ m: 3 }, { m: -1 }]);
    agreesAt(`${PASCAL}join(t, [[7, 8]])`, M, [{ m: 2 }]);
  });

  test('a row at an index known at run time', () => {
    const p = `${PASCAL}(sum(t[i]), length(t[i]), first(t[i]))`;
    agreesAt(p, { ...M, i: 'integer' }, [
      { m: 4, i: 2 },
      { m: 4, i: -1 },
    ]);
    // Out of range, the interpreter's row is `Missing`, and its length
    // and its first element: the code gives the pole NaN.
    expect(
      valueAt(`${PASCAL}length(t[i])`, { ...M, i: 'integer' }, { m: 4, i: 9 })
    ).toBeNaN();
    expect(
      valueAt(`${PASCAL}first(t[i])`, { ...M, i: 'integer' }, { m: 4, i: 0 })
    ).toBeNaN();
  });

  test('an element out of range is the pole NaN, the interpreter\'s NaN', () => {
    const types = { ...M, i: 'integer', j: 'integer' };
    agreesAt(`${PASCAL}t[i][j] + t[i, j]`, types, [
      { m: 4, i: 3, j: 2 },
      { m: 4, i: -2, j: -1 },
    ]);
    for (const x of [
      { m: 4, i: 1, j: 2 },
      { m: 4, i: 6, j: 1 },
      { m: 4, i: 2, j: 0 },
      { m: 4, i: 2n ** 70n, j: 1 },
    ]) {
      expect(valueAt(`${PASCAL}t[i][j]`, types, x)).toBeNaN();
      expect(valueAt(`${PASCAL}t[i, j]`, types, x)).toBeNaN();
    }
  });

  test('rows of one length known before the list is made', () => {
    // The list is a matrix (`matrixRows` of `passes.ts`): the length of a
    // row out of range is the pole NaN, the interpreter's `Missing`.
    const p = 'let t = [[x * n for x in xs] for n in 1..p]\n';
    const types = { xs: 'list<integer>', p: 'integer', i: 'integer' };
    const xs = [1n, 2n, 3n];
    agreesAt(`${p}(length(t[i]), sum(t[i]), length(t), t[i][2])`, types, [
      { xs, p: 2n, i: 1n },
      { xs, p: 2n, i: -1n },
      { xs: [4n, 5n], p: 3n, i: 3n },
    ]);
    agreesAt(`${p}length(t[i])`, types, [
      { xs, p: 2n, i: 2n },
      { xs: [], p: 2n, i: 2n },
    ]);
    for (const i of [0n, 5n, -3n])
      expect(valueAt(`${p}length(t[i])`, types, { xs, p: 2n, i })).toBeNaN();
  });

  test('a filter of the rows', () => {
    agreesAt('[[k for k in 1..n] for n in 1..m if n % 2 == 0]', M, [
      { m: 5 },
      { m: 1 },
    ]);
  });

  test('a Map whose value is a Range', () => {
    agreesAt(
      ['Map', ['Function', ['Range', 1, 'i'], 'i'], ['Range', 1, 'n']],
      { n: 'integer' },
      [{ n: 3 }, { n: 0 }]
    );
  });

  test('a user function of such a list', () => {
    agreesAt(
      'rowsum(g: list<list<integer>>) = g |> map(r => sum(r))\nrowsum(G)',
      { G: 'list<list<integer>>' },
      [{ G: [[1, 2], [3], []] }, { G: [] }]
    );
    agreesAt(
      [
        'Apply',
        ['Function', ['Length', 'g'], ['Typed', 'g', "'list<list<integer>>'"]],
        'G',
      ],
      { G: 'list<list<integer>>' },
      [{ G: [[1], [2, 3]] }]
    );
  });
});

describe('bigint mode: an input of type `list<list<integer>>`', () => {
  const big = [[2n ** 70n, -3n], [], [5n, 2n ** 53n + 1n, 7n]];

  test('Length, Map, Flatten, of rows of different lengths and an empty row', () => {
    for (const p of [
      'length(g)',
      'g |> map(r => sum(r))',
      'g |> map(r => length(r))',
      'flatten(g)',
      'flatten(g) |> sum',
    ])
      agreesAt(p, ROWS, [{ g: [[1, 2], [3], []] }, { g: [] }, { g: big }]);
  });

  test('an element, at indices known at run time', () => {
    const types = { ...ROWS, i: 'integer', j: 'integer' };
    for (const p of ['g[i][j]', 'g[i, j]'])
      agreesAt(p, types, [
        { g: big, i: 1, j: 1 },
        { g: big, i: 3, j: -2 },
        { g: big, i: -1, j: 3 },
      ]);
    // An index out of range: the pole NaN, where the interpreter gives NaN
    // or `Missing`.
    for (const x of [
      { g: big, i: 2, j: 1 },
      { g: big, i: 4, j: 1 },
      { g: big, i: 0, j: 1 },
    ]) {
      expect(valueAt('g[i][j]', types, x)).toBeNaN();
      expect(valueAt('g[i, j]', types, x)).toBeNaN();
    }
  });

  test('a Map and a Filter of the rows, and an If beside a literal', () => {
    const at = [{ g: [[1, 2, 3], [4]] }, { g: [] }, { g: big }];
    agreesAt(['Map', ['Function', ['Multiply', 2, 'r'], 'r'], 'g'], ROWS, at);
    agreesAt(
      ['Filter', 'g', ['Function', ['Greater', ['Length', 'r'], 1], 'r']],
      ROWS,
      at
    );
    const types = { ...ROWS, n: 'integer' };
    for (const other of [['List', ['List', 1, 2], ['List', 3, 4]], ['List']])
      agreesAt(['If', ['Less', 'n', 1], other, 'g'], types, [
        { g: big, n: 0 },
        { g: big, n: 2 },
      ]);
  });

  test('the cells of the host are numbers or bigints', () => {
    const { runs } = both('g |> map(r => sum(r))', ROWS);
    expect(runs[0]({ g: [[1, 2n], [3]] })).toEqual([3n, 3n]);
    expect(() => runs[0]({ g: [[1.5]] })).toThrow(TypeError);
  });
});

describe('bigint mode: an input of type `matrix<integer>`', () => {
  const A = [
    [1n, 2n, 3n],
    [4n, 5n, 2n ** 60n],
  ];
  const S = [
    [2n, 1n],
    [2n ** 40n, 3n],
  ];

  test('Transpose, an element, Length, Flatten, an operation on the elements', () => {
    for (const json of [
      ['Transpose', 'M'],
      ['Length', 'M'],
      ['Flatten', 'M'],
      ['Add', 'M', 'M'],
      ['Multiply', 3, 'M'],
      ['At', 'M', 2, -1],
    ])
      agreesAt(json, MATRIX, [{ M: A }, { M: S }]);
  });

  test('an operation on the elements of two matrices', () => {
    const MN = { ...MATRIX, N: 'matrix<integer>' };
    const N = [
      [10n, 2n ** 61n],
      [-30n, 40n],
    ];
    agreesAt(['Add', 'M', 'N'], MN, [{ M: S, N }]);
    agreesAt(['Subtract', ['Multiply', 2, 'M'], 'N'], MN, [{ M: S, N }]);
    agreesAt(['Add', 'M', ['IdentityMatrix', 2]], MATRIX, [{ M: S }]);
    // Two sizes: the interpreter's `incompatible-dimensions`.
    expect(valueAt(['Add', 'M', 'N'], MN, { M: A, N })).toBeInstanceOf(
      RangeError
    );
  });

  test('MatrixMultiply, Trace, Determinant, MatrixPower', () => {
    agreesAt(['MatrixMultiply', 'M', ['Transpose', 'M']], MATRIX, [
      { M: A },
      { M: S },
    ]);
    agreesAt(['MatrixMultiply', 'M', 'N'], { ...MATRIX, N: 'matrix<integer>' }, [
      { M: S, N: A },
    ]);
    agreesAt(['Trace', 'M'], MATRIX, [{ M: S }]);
    const code = agreesAt(['Determinant', 'M'], MATRIX, [
      { M: S },
      { M: [[3n]] },
      {
        M: [
          [2n, 0n, 1n],
          [1n, 2n ** 62n, 0n],
          [0n, 1n, 1n],
        ],
      },
    ]);
    expect(code).toMatch(/_SYS\.bdet\(/);
    agreesAt(['MatrixPower', 'M', 'p'], { ...MATRIX, p: 'integer' }, [
      { M: [[1n, 1n], [1n, 0n]], p: 90 },
      { M: S, p: 0 },
    ]);
    agreesAt(
      'f(M: matrix<integer>) = trace(matrixMultiply(M, transpose(M)))\nf(A)',
      { A: 'matrix<integer>' },
      [{ A }]
    );
  });

  test('two lengths that differ throw a RangeError, the interpreter\'s error', () => {
    for (const [json, types, x] of [
      [['Trace', 'M'], MATRIX, { M: A }],
      [['Determinant', 'M'], MATRIX, { M: A }],
      [['MatrixPower', 'M', 2], MATRIX, { M: A }],
      [['Length', ['MatrixPower', 'M', 2]], MATRIX, { M: A }],
      [
        ['MatrixMultiply', 'M', 'N'],
        { ...MATRIX, N: 'matrix<integer>' },
        { M: A, N: A },
      ],
    ] as const)
      expect(valueAt(json, types, x)).toBeInstanceOf(RangeError);
  });
});

describe('bigint mode: the constructors of a run-time extent, Chunk and Partition', () => {
  test('IdentityMatrix, ZeroMatrix', () => {
    const n = { n: 'integer' };
    agreesAt(['IdentityMatrix', 'n'], n, [{ n: 1 }, { n: 3 }]);
    agreesAt(['ZeroMatrix', 'n'], n, [{ n: 2 }]);
    agreesAt(['Transpose', ['Add', ['IdentityMatrix', 'n'], 'n']], n, [
      { n: 2 },
    ]);
    agreesAt(['Determinant', ['Multiply', 2, ['IdentityMatrix', 'n']]], n, [
      { n: 3 },
    ]);
    // An extent below 1 is the interpreter's error.
    expect(valueAt(['IdentityMatrix', 'n'], n, { n: 0 })).toBeInstanceOf(
      RangeError
    );
  });

  test('Chunk and Partition of a list of integers', () => {
    const L = { L: 'list<integer>', k: 'integer' };
    const lists = [
      { L: [1, 2, 3, 4, 5], k: 2 },
      { L: [2n ** 70n, 1n], k: 3 },
      { L: [], k: 3 },
    ];
    agreesAt(['Chunk', 'L', 'k'], L, lists);
    agreesAt(['Partition', 'L', 'k'], L, lists);
    agreesAt(['Length', ['Chunk', 'L', 2]], L, [{ L: [1, 2, 3, 4, 5] }]);
    agreesAt(
      ['Partition', 'L', ['Function', ['Greater', 'x', 2], 'x']],
      { L: 'list<integer>' },
      [{ L: [1, 2, 3, 4] }]
    );
    // A count where the interpreter leaves the form unevaluated.
    expect(valueAt(['Chunk', 'L', 'k'], L, { L: [1, 2], k: 0 })).toBeInstanceOf(
      RangeError
    );
  });
});

describe('bigint mode: what still declines', () => {
  test('a row of reals', () => {
    expect(declines(['Length', 'g'], { g: 'list<list<real>>' })).toMatch(
      /list<list<real>>/
    );
    expect(
      declines('[[sqrt(k) for k in 1..n] for n in 1..m]', M)
    ).toMatch(/Sqrt|bigint/);
  });

  test('Inverse and the numeric kernels', () => {
    expect(declines(['Inverse', 'M'], MATRIX)).toMatch(/`Inverse` of a matrix/);
    for (const json of [
      ['Norm', 'M'],
      ['MatrixRank', 'M'],
      ['RowReduce', 'M'],
      ['LinearSolve', 'M', ['List', 1, 2]],
    ])
      expect(declines(json, MATRIX)).toMatch(
        /Could not compile: (Norm|MatrixRank|RowReduce|LinearSolve)\(/
      );
  });
});
