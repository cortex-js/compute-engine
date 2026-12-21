/**
 * Matrices of integers in `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`,
 * "The `bigint` mode"; `compilation/ir/README.md`, "Matrices"): the matrix
 * operations that the default JavaScript mode compiles, with exact integer
 * values.
 *
 * - The element of a matrix: `a[i, j]` and `a[i][j]`, at constant indices
 *   and at indices known at run time, from the end when negative; an index
 *   out of range is the pole `NaN`, the interpreter's `NaN`. A row `a[i]`
 *   at an index that can be out of range compiles only as the whole
 *   program, where it is the pole for the interpreter's `Missing`; under
 *   another operation (`IsMissing`, `Length`) it declines.
 * - `MatrixPower` by an exponent from 0 (`_SYS.bmatrixPower`): the corpus
 *   program `rosetta/fibonacci-matrix`, whose element `F(90)` the default
 *   mode rounds; a negative exponent known at run time throws a
 *   `RangeError`, and one past the cap of the interpreter is the pole.
 * - `Determinant` (`_SYS.bdet`, the elimination of Bareiss): sizes 1 to 5,
 *   a singular matrix, a zero pivot, entries beyond 2^53, a matrix input of
 *   a stated size.
 * - The constructors (`IdentityMatrix`, `OnesMatrix`, `ZeroMatrix`, `Ones`,
 *   `Zeros`, `Fill`, `Diagonal`) and `Flatten`, `Shape`, `Rank`.
 * - The declines that remain: `Inverse`, a negative literal exponent, a
 *   matrix that is not square, a real entry. A matrix of a size known at
 *   run time is a list of lists of run-time length
 *   (`ir-bigint-rows.test.ts`).
 *
 * Each program gives the interpreter's value, with the passes and with
 * none.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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
  throw new Error(`cannot read the value ${e.toString()}`);
}

/** The Epsil program `source`. */
function program(source: string): Expression {
  const ce = new ComputeEngine();
  const { ast } = parseSource(source, 'test.epsil', ce);
  resolveLibraryNames(ast!, source, ce);
  const e = ce.box(ast!);
  return isFunction(e, 'Program') ? ce._fn('Block', e.ops) : e;
}

/** The runs of the code of `make()` in the mode, with the passes and with
 *  none, and the code with the passes, its preamble first. */
function both(make: () => Expression): {
  runs: ((inputs: Record<string, unknown>) => unknown)[];
  code: string;
} {
  const r = compile(make(), {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  expect(r.mode).toBe('bigint');
  const plain = compileSlice(make(), {
    target: 'javascript',
    mode: 'bigint',
    passes: false,
  });
  // The code of `compileSlice()` has no entry checks, which convert the
  // `number` cells of a list input: the host gives `bigint` cells there.
  const cells = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map((c) => (typeof c === 'number' ? BigInt(c) : cells(c)))
      : x;
  return {
    runs: [
      (x) => r.run!(x as never),
      (x) =>
        plain.run(
          Object.fromEntries(
            Object.entries(x).map(([k, v]) => [k, cells(v)])
          ) as never
        ),
    ],
    code: `${r.preamble ?? ''}\n${r.code}`,
  };
}

/** `source` compiles in the mode, and its value, with the passes and with
 *  none, is the interpreter's. The code with the passes. */
function agrees(source: string): string {
  const { runs, code } = both(() => program(source));
  const want = engineTree(program(source).evaluate());
  for (const run of runs) expect(tree(run({}))).toEqual(want);
  return code;
}

/** The message of the decline of `source` in the mode. */
function declines(source: string): string {
  try {
    compile(program(source), { mode: 'bigint', fallback: false } as never);
  } catch (e) {
    return String(e);
  }
  throw new Error(`${source} compiles`);
}

/** A cell of an input in the MathJSON of the interpreter. */
const mathjson = (x: unknown): unknown =>
  typeof x === 'bigint'
    ? { num: String(x) }
    : Array.isArray(x)
      ? ['List', ...x.map(mathjson)]
      : x;

/** The MathJSON expression `json`, of the inputs declared in `types`. */
function expression(json: unknown, types: Record<string, string>) {
  const ce = new ComputeEngine();
  for (const [name, type] of Object.entries(types)) ce.declare(name, type);
  return { ce, expr: ce.box(json as never) };
}

/** `json` compiles in the mode with the inputs declared in `types`, and at
 *  each of `inputs` its value, with the passes and with none, is the
 *  interpreter's, which reads the inputs as their values. The code with
 *  the passes. */
function agreesAt(
  json: unknown,
  types: Record<string, string>,
  inputs: Record<string, unknown>[]
): string {
  const { runs, code } = both(() => expression(json, types).expr);
  for (const x of inputs) {
    const { ce, expr } = expression(json, types);
    const values = Object.fromEntries(
      Object.entries(x).map(([k, v]) => [k, ce.box(mathjson(v) as never)])
    );
    const want = engineTree(expr.subs(values).evaluate());
    for (const run of runs) expect(tree(run(x))).toEqual(want);
  }
  return code;
}

/** The value of `json` in the mode at `x`, with the passes and with none;
 *  both are the same. */
function valueAt(
  json: unknown,
  types: Record<string, string>,
  x: Record<string, unknown>
): unknown {
  const values = both(() => expression(json, types).expr).runs.map((run) => {
    try {
      return run(x);
    } catch (e) {
      return e;
    }
  });
  expect(String(values[1])).toEqual(String(values[0]));
  return values[0];
}

const CORPUS = join(__dirname, '../../../epsil/corpus');

const A = ['List', ['List', 1, ['Power', 2, 70]], ['List', 3, 4]];
const INDICES = { i: 'integer', j: 'integer' };

describe('bigint mode: the element of a matrix', () => {
  test('at constant indices, from the end when negative', () => {
    agrees(`
      let a = [[1, 2^70], [3, 4]]
      (a[2, 1], a[1][2], a[-1, -2], a[1, 2] - a[1][-1], a[2])`);
  });

  test('at indices known at run time: `a[i, j]` and `a[i][j]`', () => {
    const code = agreesAt(['At', A, 'i', 'j'], INDICES, [
      { i: 1, j: 2 },
      { i: 2, j: 1 },
      { i: -1, j: -1 },
      { i: -2, j: 2n },
    ]);
    // Two reads of `bat`: of the row, then of its element.
    expect(code).toMatch(/_SYS\.bat\(_SYS\.bat\(/);
    agreesAt(['At', ['At', A, 'i'], 'j'], INDICES, [
      { i: 1, j: 2 },
      { i: -2, j: -1 },
    ]);
    agreesAt(['At', A, 'i'], { i: 'integer' }, [{ i: 1 }, { i: -1 }]);
  });

  test('a row at an index that can be out of range, read by no element read, declines', () => {
    // The interpreter's row at `i = 3` is `Missing`: `IsMissing` gives
    // `True`, `Length` `Missing`, `Coalesce` the default. A read of the row
    // whose value no operation reads would be removed, and give the values
    // of a present row.
    for (const json of [
      ['IsMissing', ['At', A, 'i']],
      ['Length', ['At', A, 'i']],
      ['Coalesce', ['At', A, 'i'], ['List', 0, 0]],
    ]) {
      const make = () => expression(json, { i: 'integer' }).expr;
      expect(() =>
        compile(make(), { mode: 'bigint', fallback: false } as never)
      ).toThrow(/an index that can be out of range/);
      expect(() =>
        compileSlice(make(), {
          target: 'javascript',
          mode: 'bigint',
          passes: false,
        })
      ).toThrow(/an index that can be out of range/);
    }
  });

  test('an element of a row at an index that can be out of range, under another operation', () => {
    for (const json of [
      ['Add', 1, ['At', ['At', A, 'i'], 'j']],
      ['At', ['At', A, 'i'], 2],
      ['At', ['At', A, 'i'], -1],
      ['Add', ['At', A, 'i', 'j'], ['At', A, 'j', 'i']],
    ]) {
      agreesAt(json, INDICES, [
        { i: 1, j: 1 },
        { i: 2, j: 2 },
        { i: -1, j: -1 },
      ]);
      // The interpreter's value is `NaN` at each of these.
      for (const x of [{ i: 3n, j: 1n }, { i: 0n, j: 2n }, { i: -3n, j: 2n }])
        expect(valueAt(json, INDICES, x)).toBeNaN();
    }
    // The sum of a row out of range is the pole, where the interpreter
    // gives `Missing`.
    const sum = ['Sum', ['At', ['At', A, 'i'], 'k'], ['Limits', 'k', 1, 2]];
    agreesAt(sum, INDICES, [{ i: 1 }, { i: 2 }, { i: -1 }]);
    expect(valueAt(sum, INDICES, { i: 3n })).toBeNaN();
  });

  test('a part of a row at an index that can be out of range declines', () => {
    // `Length` of a part of a stated length reads no element of the row,
    // so the read of the row would be removed.
    for (const json of [
      ['At', ['At', A, 'i'], ['List', 1, 2]],
      ['Length', ['At', ['At', A, 'i'], ['List', 1, 2]]],
      ['Length', ['At', ['At', A, 'i'], ['Range', 1, 2]]],
    ]) {
      const make = () => expression(json, { i: 'integer' }).expr;
      expect(() =>
        compile(make(), { mode: 'bigint', fallback: false } as never)
      ).toThrow(/a part, other than one element, of a row/);
      expect(() =>
        compileSlice(make(), {
          target: 'javascript',
          mode: 'bigint',
          passes: false,
        })
      ).toThrow(/a part, other than one element, of a row/);
    }
  });

  test('a row whose element is read is not the row of another reader', () => {
    // The row `a[i]` is lowered for the read of its element first. The
    // second `a[i]` is an equal node, and `Length` reads no element of it.
    const row = ['At', A, 'i'];
    for (const json of [
      ['Block', ['Declare', 'u', "'integer'", ['At', row, 1]], ['Length', row]],
      ['Tuple', ['At', row, 1], ['Length', row]],
      ['Tuple', ['At', row, 1], ['IsMissing', row]],
    ]) {
      const make = () => expression(json, { i: 'integer' }).expr;
      expect(() =>
        compile(make(), { mode: 'bigint', fallback: false } as never)
      ).toThrow(/an index that can be out of range/);
      expect(() =>
        compileSlice(make(), {
          target: 'javascript',
          mode: 'bigint',
          passes: false,
        })
      ).toThrow(/an index that can be out of range/);
    }
    // Two elements of the same row still compile.
    agreesAt(['Add', ['At', row, 1], ['At', row, 2]], INDICES, [
      { i: 1 },
      { i: 2 },
      { i: -1 },
    ]);
  });

  test('a row read in a loop', () => {
    agrees(`
      f(n) = do {
        let a = [[1, 2, 3], [4, 5, n], [7, 8, 9]]
        (sum([a[i, i] for i in 1..3]), sum([a[i][4 - i] for i in 1..3]))
      }
      (f(2^70), f(-1))`);
  });

  test('an index out of range is the pole NaN, the interpreter\'s NaN', () => {
    for (const x of [
      { i: 3, j: 1 },
      { i: 1, j: 3 },
      { i: 0, j: 1 },
      { i: 1, j: -3 },
      { i: 2n ** 70n, j: 1 },
    ]) {
      const read = ['At', A, mathjson(x.i), x.j];
      expect(expression(read, {}).expr.evaluate().isNaN).toBe(true);
      expect(valueAt(['At', A, 'i', 'j'], INDICES, x)).toBeNaN();
    }
  });
});

describe('bigint mode: MatrixPower', () => {
  test('rosetta/fibonacci-matrix: the exact element F(90)', () => {
    const source = readFileSync(
      join(CORPUS, 'rosetta/fibonacci-matrix.epsil'),
      'utf8'
    );
    const code = agrees(source);
    expect(code).toMatch(/_SYS\.bmatrixPower\(/);
    const { runs } = both(() => program(source));
    const [, f90] = runs[0]({}) as [unknown, bigint, bigint];
    // The default mode gives the double 2880067194370816000.
    expect(f90).toBe(2880067194370816120n);
  });

  test('by an exponent known at run time, from 0', () => {
    const code = agreesAt(
      ['MatrixPower', ['List', ['List', 1, 1], ['List', 1, 0]], 'p'],
      { p: 'integer' },
      [{ p: 0 }, { p: 1 }, { p: 2 }, { p: 7 }, { p: 90 }, { p: 300 }]
    );
    expect(code).toMatch(/_SYS\.bmatrixPower\(/);
  });

  test('entries beyond 2^53, of several matrices', () => {
    agreesAt(
      [
        'MatrixPower',
        ['List', ['List', ['Power', 2, 40], 1], ['List', 'n', -3]],
        'p',
      ],
      { n: 'integer', p: 'integer' },
      [
        { n: 5, p: 3 },
        { n: -(2n ** 60n), p: 4 },
        { n: 0, p: 11 },
      ]
    );
    agreesAt(
      [
        'MatrixPower',
        [
          'List',
          ['List', 2, 1, 0],
          ['List', 'n', 3, 1],
          ['List', 0, -1, 1],
        ],
        'p',
      ],
      { n: 'integer', p: 'integer' },
      [
        { n: 1, p: 0 },
        { n: 7, p: 13 },
        { n: 2n ** 70n, p: 3 },
      ]
    );
  });

  test('an element of a power, and a power of a built matrix', () => {
    agrees(`
      f(k) = matrixPower([[1, 1], [1, 0]], k)[1, 2]
      (f(90), f(91) - f(90), f(1))`);
    agreesAt(
      ['MatrixPower', ['Add', ['IdentityMatrix', 3], 'n'], 'p'],
      { n: 'integer', p: 'integer' },
      [
        { n: 1, p: 5 },
        { n: 2n ** 62n, p: 2 },
      ]
    );
  });

  test('a negative exponent known at run time throws a RangeError', () => {
    // The interpreter's value is the inverse, here a matrix of integers
    // ([[0, 1], [1, -1]]): the mode computes no inverse, and gives no value.
    const q = ['MatrixPower', ['List', ['List', 1, 1], ['List', 1, 0]], 'p'];
    const e = valueAt(q, { p: 'integer' }, { p: -1 });
    expect(e).toBeInstanceOf(RangeError);
    expect(String(e)).toMatch(/a negative exponent/);
  });

  test('an exponent past the cap of the interpreter is the pole NaN', () => {
    const q = ['MatrixPower', ['List', ['List', 1, 1], ['List', 1, 0]], 'p'];
    expect(
      isFunction(
        expression(['MatrixPower', q[1], 1000001], {}).expr.evaluate(),
        'MatrixPower'
      )
    ).toBe(true);
    expect(valueAt(q, { p: 'integer' }, { p: 1000001 })).toBeNaN();
  });
});

describe('bigint mode: Determinant', () => {
  test('sizes 1 to 5, computed at run time', () => {
    const code = agrees(`
      d(n) = (
        det([[n]]),
        det([[n, 1], [2, n]]),
        det([[2, n, 1], [1, 3, 2], [1, 1, n]]),
        det([[2, 1, 0, n], [1, 0, 4, 1], [0, 5, 1, 2], [3, 1, 1, 0]]),
        det([[1, 2, 3, 4, 5], [2, 3, 1, 0, 1], [0, 1, n, 2, 3], [5, 0, 2, 1, 1], [1, 1, 1, 1, 2]])
      )
      (d(0), d(1), d(-7), d(2^70), d(-(2^70) + 1))`);
    expect(code).toMatch(/_SYS\.bdet\(/);
  });

  test('a singular matrix and a zero pivot that needs a row exchange', () => {
    agrees(`
      d(n) = (
        det([[1, 2, 3], [4, 5, 6], [7, 8, n]]),
        det([[0, n], [n, 0]]),
        det([[0, 1, 2], [0, 3, n], [5, 6, 7]]),
        det([[0, 0, 1], [0, n, 0], [1, 0, 0]]),
        det([[n, 2 * n], [3, 6]])
      )
      (d(9), d(0), d(2^70), d(-3))`);
  });

  test('a matrix input of a stated size, and a built matrix', () => {
    agreesAt(['Determinant', 'M'], { M: 'matrix<integer^(3x3)>' }, [
      { M: [[1, 2, 3], [4, 5, 6], [7, 8, 10]] },
      { M: [[0, 2n ** 70n, 1], [1, 0, 0], [0, 1, 2n ** 70n]] },
      { M: [[0, 0, 0], [1, 2, 3], [4, 5, 6]] },
    ]);
    agreesAt(
      [
        'Determinant',
        ['Add', ['IdentityMatrix', 4], ['Multiply', 'n', ['OnesMatrix', 4]]],
      ],
      { n: 'integer' },
      [{ n: 0 }, { n: 2n ** 70n }, { n: -1 }]
    );
  });
});

describe('bigint mode: the constructors and the shape', () => {
  test('a constant matrix and an operation on its elements', () => {
    agrees('identityMatrix(3)');
    agreesAt(
      ['Add', ['IdentityMatrix', 3], ['Multiply', 'n', ['OnesMatrix', 3]]],
      { n: 'integer' },
      [{ n: 2 }, { n: 2n ** 70n }]
    );
    agreesAt(
      [
        'Tuple',
        ['ZeroMatrix', 2, 3],
        ['OnesMatrix', 'n', 2],
        ['Zeros', 'n', 2],
        ['Ones', 'n'],
        ['Fill', ['Power', 2, 70], 'n', 2],
      ],
      { n: 'integer' },
      [{ n: 1 }, { n: 3 }]
    );
  });

  test('an extent below 1 of `OnesMatrix` throws, the interpreter\'s error', () => {
    const json = ['OnesMatrix', 'n', 2];
    expect(
      expression(['OnesMatrix', 0, 2], {}).expr.evaluate().toString()
    ).toMatch(/expected-positive-integer/);
    const e = valueAt(json, { n: 'integer' }, { n: 0 });
    expect(e).toBeInstanceOf(RangeError);
    expect(String(e)).toMatch(/expected-positive-integer/);
  });

  test('Diagonal, Flatten, Shape, Rank, Transpose and Trace', () => {
    agreesAt(
      [
        'Tuple',
        ['Diagonal', ['List', 1, 'n']],
        ['Diagonal', ['List', ['List', 1, 2], ['List', 3, 'n']]],
        ['Flatten', ['List', ['List', 1, 'n'], ['List', 3, 4]]],
        ['Shape', ['List', ['List', 1, 'n', 0], ['List', 3, 4, 0]]],
        ['Rank', ['List', ['List', 1, 'n'], ['List', 3, 4]]],
        ['Transpose', ['List', ['List', 1, 'n'], ['List', 3, 4]]],
        ['Trace', ['List', ['List', 1, 'n'], ['List', 3, 4]]],
      ],
      { n: 'integer' },
      [{ n: 2n ** 70n }]
    );
  });
});

describe('bigint mode: the matrix operations that decline', () => {
  test.each<[string, string, RegExp]>([
    [
      '`Inverse`: rational entries',
      'f(n) = inverse([[n, 1], [1, 1]])\nf(2)',
      /`Inverse` of a matrix, whose entries are rationals/,
    ],
    [
      '`MatrixPower` by a negative literal exponent',
      'f(n) = matrixPower([[n, 1], [1, 0]], -1)[1, 1]\nf(2)',
      /`MatrixPower` by a negative exponent/,
    ],
    [
      'a matrix that is not square',
      'f(n) = det([[n, 1, 2], [3, 4, 5]])\nf(2)',
      /not square/,
    ],
    [
      'a power of a matrix that is not square',
      'f(n) = matrixPower([[n, 1, 2], [3, 4, 5]], 2)[1, 1]\nf(2)',
      /not square/,
    ],
    [
      'a real entry',
      'f(n) = det([[1.5, n], [1, 2]])\nf(2)',
      /not an integer \(the bigint mode\)/,
    ],
    ['`Norm`', 'f(n) = norm([[n, 1], [1, 1]])\nf(2)', /`Norm` of a matrix/],
    [
      'the inverse of a corpus program: rosetta/matrix-arithmetic',
      readFileSync(join(CORPUS, 'rosetta/matrix-arithmetic.epsil'), 'utf8'),
      /`Inverse` of a matrix/,
    ],
  ])('%s', (_name, source, message) => {
    expect(declines(source)).toMatch(message);
  });

});

describe('bigint mode: a matrix of a size known at run time', () => {
  // A list of lists of run-time length (`ir-bigint-rows.test.ts`).
  test('`Determinant` of a matrix of a run-time order, and of a matrix input', () => {
    agrees('f(n) = det(identityMatrix(n))\nf(2)');
    agreesAt(['Determinant', 'M'], { M: 'matrix<integer>' }, [
      { M: [[1n, 2n ** 60n], [3n, 4n]] },
    ]);
  });
});
