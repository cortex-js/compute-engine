/**
 * A chained access `At(R, i, j)` (`R[i, j]`) with scalar indices has the type
 * and the value of the nested access `At(At(R, i), j)`: the `evaluate`
 * handler of `At` reads the indices one at a time, and each index applies to
 * the value that the index before it selected. After a collection index, the
 * next indices read each selected element (CE-3118). JavaScript reads a
 * numeric matrix cell with two scalar indices.
 */
import { readFileSync } from 'node:fs';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression.js';
import { executeEpsil } from '../../../../src/epsil.js';

/** An engine with `R` and `n` declared, and the functions of the calls. */
function engine(type: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('h2', ce.box(['Function', ['Add', 'p', 1], 'p'] as never));
  ce.assign('h3', ce.box(['Function', ['At', 'p', 2], 'p'] as never));
  ce.declare('R', type);
  ce.declare('n', 'integer');
  return ce;
}

describe('A chained read has the type of the nested read', () => {
  // The chained read `At(x, i, j)` is the nested read `At(At(x, i), j)`: each
  // index applies to the value that the index before it selected. So a step
  // through a tuple reads a slot, through a record a field, and through a
  // dictionary a value. They were peeled with the element type of an
  // iteration: with `t: tuple<list<real>, real>`, `At(t, 1, 2)` was typed
  // `list<real>`, and its value is a real number.
  const BASES_OF_READS = [
    ['tuple<list<real>, real>', 't', ['At', 't', 1, 2], 'real'],
    ['record{a: list<real>}', 'r', ['At', 'r', { str: 'a' }, 1], 'real'],
    ['list<record{a: real}>', 'L', ['At', 'L', 1, { str: 'a' }], 'real'],
    ['dictionary<list<real>>', 'd', ['At', 'd', { str: 'a' }, 1], 'real'],
    ['list<tuple<real, list<real>>>', 'tl', ['At', 'tl', 1, 2, 1], 'real'],
    ['list<list<real>>', 'm', ['At', 'm', 1, ['List', 1, 2]], 'list<real>'],
  ] as const;
  test.each(BASES_OF_READS)('%s: %s', (type, name, read, expected) => {
    const ce = new ComputeEngine();
    ce.declare(name, type);
    const chained = ce.box(read as never);
    expect(chained.type.toString()).toBe(expected);
    const [, base, ...indexes] = read as readonly unknown[];
    let nested: unknown = base;
    for (const i of indexes) nested = ['At', nested, i];
    expect(ce.box(nested as never).type.toString()).toBe(expected);
  });

  test.each([[['At', 't', 2, 1]], [['At', 't', 2, 1, 1]]])(
    'a read of a scalar with more indexes is an error, and declines: %j',
    (json) => {
      const ce = new ComputeEngine();
      ce.declare('t', 'tuple<list<real>, real>');
      const read = ce.box(json as never);
      expect(read.type.toString()).toBe('error');
      expect(() => compile(read, { fallback: false })).toThrow(
        /Could not compile/
      );
    }
  );

  // JavaScript has no lowering of a read of a record or a dictionary.
  test.each([
    ['record{a: list<real>}', 'r', ['At', 'r', { str: 'a' }, 1]],
    ['list<record{a: real}>', 'L', ['At', 'L', 1, { str: 'a' }]],
    ['dictionary<list<real>>', 'd', ['At', 'd', { str: 'a' }, 1]],
  ] as const)('a read through %s declines', (type, name, read) => {
    const ce = new ComputeEngine();
    ce.declare(name, type);
    expect(() => compile(ce.box(read as never), { fallback: false })).toThrow(
      /Could not compile/
    );
  });

  // A literal index outside a tuple: the read is absent, and the type `unknown`
  // holds its value.
  test('an absent step absorbs the remaining steps', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'tuple<list<real>, real>');
    ce.assign('t', ce.box(['Tuple', ['List', 1.5, 2.5], 3.5] as never));
    const read = ce.box(['At', 't', 9, 1] as never);
    expect(read.type.toString()).toBe('unknown');
    expect(read.evaluate().toString()).toBe('"Missing"');
  });

  // The marker has the domain of the read: a number gives `NaN`, as the nested
  // read does, also when a step goes through a record, a dictionary or a tuple.
  test.each([
    [
      'list<tuple<real, string>>',
      'X',
      ['List', ['Tuple', 1.5, "'a'"]],
      ['At', 'X', 9, 1],
    ],
    [
      'list<record{a: real}>',
      'L',
      ['List', ['Dictionary', ['KeyValuePair', "'a'", 1.5]]],
      ['At', 'L', 9, { str: 'a' }],
    ],
    [
      'dictionary<list<real>>',
      'd',
      ['Dictionary', ['KeyValuePair', "'a'", ['List', 1.5]]],
      ['At', 'd', { str: 'z' }, 1],
    ],
  ] as const)('%s: the marker is NaN', (type, name, value, read) => {
    const ce = new ComputeEngine();
    ce.declare(name, type);
    ce.assign(name, ce.box(value as never));
    expect(
      ce
        .box(read as never)
        .evaluate()
        .toString()
    ).toBe('NaN');
  });
});

describe('The interval target compiles a chained At', () => {
  // `R[1, 2]` of a rank-3 tensor is a row, which an interval cannot hold:
  // `_IA.at` answered `entire` where the interpreter gives `[3, 4]`. The
  // read declines (`At` on interval-js declines a read of a list or a point
  // that is used as a value).
  test('a read of a row of a rank-3 tensor declines', () => {
    const ce = engine('tensor<real^2x2x2>');
    let success: boolean;
    try {
      success = compile(ce.box(['At', 'R', 1, 2] as never), {
        to: 'interval-js',
        fallback: false,
      })!.success;
    } catch {
      success = false;
    }
    expect(success).toBe(false);
  });
});

describe('Shader targets decline a chained At', () => {
  // The compiler declines an `At` with an index for each level.
  test.each([
    ['glsl', 'matrix<real^2x2>', /`At` with an index for each level/],
    ['glsl', 'list<list<real>>', /`At` with an index for each level/],
  ] as const)('%s, %s', (to, type, message) => {
    const ce = engine(type);
    expect(() =>
      compile(ce.box(['At', 'R', 1, 2] as never), { to, fallback: false })
    ).toThrow(message);
  });
});

describe('JavaScript At with two scalar matrix indices', () => {
  const options = { fallback: false, constantFold: false } as const;
  test.each(['matrix<real>', 'matrix<integer^2x2>'])(
    '%s reads and absence',
    (type) => {
      const ce = engine(type);
      ce.declare('j', 'real');
      const R = [
        [1, 2],
        [3, 4],
      ];
      const read = ce.box(['At', 'R', 'n', 'j']);
      const cell = compile(read, options);
      const present = compile(
        ce.function('Coalesce', [read, ce.number(42)]),
        options
      );
      ce.assign('R', ce.box(['List', ['List', 1, 2], ['List', 3, 4]]));
      for (const [n, j] of [
        [1, 2],
        [-1, -2],
        [0, 1],
        [1, 0],
        [3, 1],
        [1, -3],
        [1, 1.5],
      ]) {
        const expected = read.subs({ n, j }).evaluate().re;
        expect(cell.run!({ R, n, j })).toBe(expected);
        expect(present.run!({ R, n, j })).toBe(
          Number.isNaN(expected) ? 42 : expected
        );
      }
    }
  );

  test('negative columns count from the selected row, including empty rows', () => {
    const ce = engine('list<list<real>>');
    const R = [[1, 2], [], [3]];
    for (const j of [-1, 2]) {
      const cell = compile(ce.box(['At', 'R', 'n', j]), options);
      const nested = compile(ce.box(['At', ['At', 'R', 'n'], j]), options);
      for (const n of [1, 2, 3, -1, 4]) {
        const expected = nested.run!({ R, n });
        expect(cell.run!({ R, n })).toBe(expected);
      }
      expect(cell.run!({ R, n: 2 })).toBeNaN();
      expect(cell.run!({ R, n: 3 })).toBe(j === -1 ? 3 : NaN);
    }
  });

  test('the matrix and both indices run once in order', () => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const code = `function access(n: integer) {
      let x = 0
      let a = (if n > 0 { x = x + 1; [[1,2],[3,4]] } else { [[0,0],[0,0]] })[
        (if n > 0 { x = x + 1; x - 1 } else { 1 }),
        (if n > 0 { x = x + 1; x - 1 } else { 1 })
      ]
      a + 10*x
    }`;
    expect(
      executeEpsil(ce, code).diagnostics.filter((d) => d.severity === 'error')
    ).toEqual([]);
    const call = ce.box(['access', 1]);
    expect(call.evaluate().re).toBe(32);
    expect(compile(call, options).run!()).toBe(32);
  });

  test('a collection index, point list, higher rank or extra index declines', () => {
    const ce = engine('matrix<real^2x2>');
    for (const x of [
      ['At', 'R', 1, ['List', 1, 2]],
      ['At', 'R', ['List', 1, 2], 1],
      ['At', ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]], 1, 2],
      ['At', ['List', ['List', ['List', 1]]], 1, 1],
      ['At', 'R', 1, 1, 1],
    ])
      expect(() => compile(ce.box(x), options)).toThrow();
    for (const target of [
      { mode: 'bigint' },
      { to: 'interval-js' },
      { to: 'glsl' },
    ] as const)
      expect(() =>
        compile(ce.box(['At', 'R', 1, 1]), { ...options, ...target })
      ).toThrow();
  });
});

describe('JavaScript matrix cell replacement', () => {
  const options = { fallback: false, constantFold: false } as const;

  test.each(['matrix<real>', 'matrix<integer^2x2>'])(
    '%s copies the matrix and widens a cell to real',
    (type) => {
      const ce = engine(type);
      ce.declare('j', 'real');
      const expr = ce.box(['ReplaceAt', 'R', 'n', 'j', 2.5]);
      const update = compile<'javascript', number[][]>(expr, options).run!;
      const det = compile(ce.function('Determinant', [expr]), options).run!;
      const R = [[1, 2], [3, 4]];
      R.forEach(Object.freeze);
      Object.freeze(R);
      const args = { R, n: -1, j: -2 };
      const result = update(args);
      expect(result).toEqual([[1, 2], [2.5, 4]]);
      expect(result[0]).not.toBe(R[0]);
      expect(det(args)).toBeCloseTo(-1);
      for (const [n, j] of [[0, 1], [-3, 1], [1, 0], [1, 3], [1, 1.5]])
        expect(() => update({ R, n, j })).toThrow(/out-of-range/);
    }
  );

  test('a negative column is relative to the selected row', () => {
    const ce = engine('list<list<integer>>');
    const run = compile(ce.box(['ReplaceAt', 'R', 'n', -1, 8]), options).run!;
    const R = [[1, 2], [], [3]];
    expect(run({ R, n: 1 })).toEqual([[1, 8], [], [3]]);
    expect(run({ R, n: -1 })).toEqual([[1, 2], [], [8]]);
    expect(() => run({ R, n: 2 })).toThrow(/out-of-range/);
    expect(() => run({ R: [], n: 1 })).toThrow(/out-of-range/);
  });

  test('a local copy keeps earlier values and evaluates each operand once', () => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const code = `function edit(n: integer) {
      let G = [[1,2],[3,4]]
      let before = G
      let x = 0
      G[(if n > 0 { x = x + 1; x } else { 1 }),
        (if n > 0 { x = x + 1; x } else { 1 })] =
        (if n > 0 { x = x + 1; x / 2 } else { 0 })
      G[1,2] + 10 * before[1,2] + 100 * x
    }`;
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const call = ce.box(['edit', 1]);
    expect(call.evaluate().re).toBe(321.5);
    expect(compile(call, options).run!()).toBe(321.5);
  });

  test('a private matrix separates repeated rows and takes one copy before a loop', () => {
    const ce = engine('matrix<integer>');
    ce.jit = 'off';
    expect(executeEpsil(ce, `
function sweep(A: matrix<integer>, n: integer) {
  let G = A
  for i in 1..n {
    if i > 1 { G[i,-1] = G[i-1,-1] + 0.5 }
    G[i,-1] = G[i,-1] + length(G) - 1
  }
  G
}
function snapshot(A: matrix<integer>) {
  let G = A
  G[1,1] = 8
  let previous = G
  let before = G[1,1]
  G[1,1] = 2 * before
  [previous[1,1], before, G[1,1]]
}`).diagnostics).toEqual([]);
    const row = Object.freeze([1, 2]);
    const R = [row, row];
    for (const constantFold of [false, true]) {
      const opts = { ...options, constantFold };
      const sweep = compile<'javascript', number[][]>(ce.box(['sweep', 'R', 'n']), opts);
      const source = sweep.preamble!;
      expect(source.match(/r => Array.from\(r\)/g)).toHaveLength(1);
      expect(source.indexOf('r => Array.from(r)')).toBeLessThan(source.indexOf('for ('));
      expect(sweep.run!({ R, n: 0 })).toEqual([[1, 2], [1, 2]]);
      expect(sweep.run!({ R, n: 2 })).toEqual([[1, 3], [1, 4.5]]);
      expect(() => sweep.run!({ R, n: 3 })).toThrow(/out-of-range/);
      expect(() => sweep.run!({ R: [[]], n: 1 })).toThrow(/out-of-range/);
      const snapshot = compile(ce.box(['snapshot', 'R']), opts);
      expect(snapshot.run!({ R })).toEqual([8, 8, 16]);
      expect(R).toEqual([[1, 2], [1, 2]]);
    }
  });

  test('an indexed write through an open list parameter carries rows across iterations', () => {
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    const code = `function sweep(A: list, n: integer) {
      let G = A
      for i in 1..n { G[i,1] = G[i,1] + 0.5 }
      G[1,1] + G[2,1]
    }`;
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const run = compile(ce.box(['sweep', 'R', 'n']), options).run!;
    const R = [[1, 2], [3, 4]];
    expect(run({ R, n: 0 })).toBe(4);
    expect(run({ R, n: 2 })).toBe(5);
    expect(R).toEqual([[1, 2], [3, 4]]);
  });

  test.each([false, true])('linear algebra with explicit matrix annotation %s', (typed) => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const definitions = app.match(
      /^rows\(A\) = .*|^function (?:cholesky|jacobiRotation)\([^]*?^}/gm
    )!.join('\n');
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const code = typed
      ? definitions.replace(/\bfunction (\w+)\(A/g, 'function $1(A: matrix<real>')
      : definitions;
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    ce.declare('A', 'matrix<real>');
    const A = [[4, -2, 1], [-2, 4, -2], [1, -2, 4]];
    const s = Math.sqrt(3);
    const c = Math.SQRT1_2;
    for (const [call, expected] of [
      [ce.box(['cholesky', 'A']), [[2, 0, 0], [-1, s, 0], [0.5, -s / 2, s]]],
      [ce.box(['jacobiRotation', 'A', 1, 2]), [[c, c, 0], [-c, c, 0], [0, 0, 1]]],
    ] as const) {
      const result = compile<'javascript', number[][]>(call, options).run!({ A });
      expect(result).toHaveLength(3);
      expected.forEach((row, i) => {
        expect(result[i]).toHaveLength(3);
        row.forEach((x, j) => expect(result[i][j]).toBeCloseTo(x, 13));
      });
    }
  });

  test('invalid fixed indices, collections, points and other targets decline', () => {
    const ce = engine('matrix<integer^2x2>');
    for (const expr of [
      ['ReplaceAt', 'R', 0, 1, 5],
      ['ReplaceAt', 'R', 1, 3, 5],
      ['ReplaceAt', 'R', ['List', 1, 2], 1, 5],
      ['ReplaceAt', 'R', 1, 2, 'True'],
      ['ReplaceAt', ['List', ['Tuple', 1, 2]], 1, 1, 5],
    ])
      expect(() => compile(ce.box(expr), options)).toThrow();
    for (const target of [{ mode: 'bigint' }, { to: 'interval-js' }, { to: 'glsl' }] as const)
      expect(() => compile(ce.box(['ReplaceAt', 'R', 1, 2, 3]), {
        ...options, ...target,
      })).toThrow();
  });
});

describe('JavaScript numeric row replacement', () => {
  const options = { fallback: false, constantFold: false } as const;

  test.each(['matrix<integer^2x2>', 'list<list<integer>>'])(
    '%s accepts a row of a different width and keeps the inputs independent',
    (type) => {
      const ce = engine(type);
      ce.declare('row', 'list<real>');
      const expr = ce.box(['ReplaceAt', 'R', 'n', 'row']);
      const run = compile<'javascript', number[][]>(expr, options).run!;
      const R = [[1, 2], [3, 4]];
      const row = [0.5, 3, 8];
      const out = run({ R, n: -1, row });
      expect(out).toEqual([[1, 2], row]);
      expect(out[0]).not.toBe(R[0]);
      expect(out[1]).not.toBe(row);
      expect(run({ R, n: 1, row: [] })).toEqual([[], [3, 4]]);
      for (const n of [0, -3, 3])
        expect(() => run({ R, n, row })).toThrow(/out-of-range/);
      expect(() => compile(ce.box(['ReplaceAt', 'R', 1, ['Tuple', 1, 2]]), options)).toThrow();
    }
  );

  test('a swap snapshots both rows and carries the new order through loops', () => {
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    const code = `
function pivot(A: matrix<real>, n: integer) {
  let M = A
  for i in 1..n { (M[1], M[-1]) := (M[-1], M[1]) }
  M
}
function pair(i: integer, j: integer) {
  let M = [[1,2],[3,4]]
  (M[i], M[j]) := ([0.5], M[i])
  M
}`;
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const run = compile(ce.box(['pivot', 'R', 'n']), options).run!;
    const R = [[1, 2], [3, 4], [5, 6]];
    expect(run({ R, n: 1 })).toEqual([[5, 6], [3, 4], [1, 2]]);
    expect(run({ R, n: 2 })).toEqual([[1, 2], [3, 4], [5, 6]]);
    expect(R).toEqual([[1, 2], [3, 4], [5, 6]]);
    const pair = compile(ce.box(['pair', 1, 'n']), options).run!;
    expect(pair({ n: 2 })).toEqual([[0.5], [1, 2]]);
    expect(pair({ n: -2 })).toEqual([[1, 2], [3, 4]]);
  });

  test('a row write can widen integer rows in a loop or clear one row', () => {
    const ce = engine('list<list<integer>>');
    ce.jit = 'off';
    const code = `
function writeRows(A: list, n: integer) {
  let M = A
  for k in 1..n { M[k] = [0.25, k] }
  M[1,1] + M[2,2]
}
function clearRow(A: list, k: integer) {
  let M = A
  M[k] = []
  length(M[k])
}`;
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const R = [[1, 2], [3, 4]];
    const run = compile(ce.box(['writeRows', 'R', 'n']), options).run!;
    expect(run({ R, n: 0 })).toBe(5);
    expect(run({ R, n: 2 })).toBe(2.25);
    expect(compile(ce.box(['clearRow', 'R', 2]), options).run!({ R })).toBe(0);
  });

  test('only width-preserving paths keep the matrix proof through a loop', () => {
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    const code = `
function flip(A: matrix<real>, n: integer) {
  let M = A
  for i in 1..n { (M[1], M[-1]) := (M[-1], M[1]) }
  transpose(M)
}
function adjust(A: matrix<real>, n: integer) {
  let M = A
  if n > 0 { M[1, 1] = n } else { (M[1], M[-1]) := (M[-1], M[1]) }
  transpose(M)
}
function resize(A: matrix<real>, n: integer) {
  let M = A
  for i in 1..n { if i == 1 { M[1] = [0] } }
  {data: M}
}`;
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const R = [[1, 2], [3, 4], [5, 6]];
    const flip = compile(ce.box(['flip', 'R', 'n']), options).run!;
    expect(flip({ R, n: 0 })).toEqual([[1, 3, 5], [2, 4, 6]]);
    expect(flip({ R, n: 1 })).toEqual([[5, 3, 1], [6, 4, 2]]);
    const adjust = compile(ce.box(['adjust', 'R', 'n']), options).run!;
    expect(adjust({ R, n: 0 })).toEqual([[5, 3, 1], [6, 4, 2]]);
    expect(adjust({ R, n: 8 })).toEqual([[8, 3, 5], [2, 4, 6]]);
    const data = ['Field', ['resize', 'R', 'n'], "'data'"];
    expect(compile(ce.box(data), options).run!({ R, n: 1 })).toEqual([
      [0], [3, 4], [5, 6],
    ]);
    expect(() => compile(ce.box(['Transpose', data]), options)).toThrow();
  });

  test('whole matrix arguments in the triangular and elimination helpers', () => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const code = app.match(
      /^(?:rows|cols)\(A\) = .*|^type alias RREF = .*|^function (?:rref|forwardSub|backSub|gaussJordanInverse)\([^]*?^}/gm
    )!.join('\n');
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    ce.declare('rhs', 'list<real>');
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    for (const constantFold of [false, true]) {
      const run = (name: string, ...args: string[]) =>
        compile(ce.box([name, 'R', ...args]), { ...options, constantFold }).run!;
      const rhs = [4, 7];
      expect(run('forwardSub', 'rhs')({ R: [[1, 0], [2, 1]], rhs })).toEqual([4, -1]);
      expect(run('backSub', 'rhs')({ R: [[2, 1], [0, 2]], rhs })).toEqual([0.25, 3.5]);
      expect(rhs).toEqual([4, 7]);
      expect(run('rref')({ R: [[0, 2, 4], [1, 2, 3]] })).toEqual({
        R: [[1, 0, -1], [0, 1, 2]], pivots: [1, 2],
      });
      expect(run('gaussJordanInverse')({ R: [[4, 2], [2, 3]] })).toEqual([
        [0.375, -0.25], [-0.25, 0.5],
      ]);
    }
  });

  test('a constant from a collection helper bounds only rows that fit', () => {
    const ce = engine('matrix<real^2x3>');
    ce.jit = 'off';
    ce.declare('S', 'matrix<integer^3x2>');
    const code = `
function width(A: collection) { length(A[1]) }
function count(A: collection) { length(A) }
function spans(A, B) { [length(A[i]) for i in 1..count(B)] }`;
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const inputs = { R: [[1, 2, 3], [4, 5, 6]], S: [[1, 2], [3, 4], [5, 6]] };
    const widths = ce.box(['List', ['width', 'S'], ['width', 'R']]);
    expect(compile(widths, options).run!(inputs)).toEqual([2, 3]);
    expect(compile(ce.box(['spans', 'S', 'R']), options).run!(inputs)).toEqual([2, 2]);
    expect(() => compile(ce.box(['spans', 'R', 'S']), options)).toThrow(
      /an index that can be out of range/
    );
  });

  test('fixed matrix arguments supply dimensions through the application helpers', () => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const code = app.match(
      /^(?:rows|cols)\(A\) = .*|^type alias (?:LU|RREF) = record\{[^}]*\}|^function (?:luFactor|rref|cholesky|gaussJordanInverse)\([^]*?^}/gm
    )!.join('\n');
    const ce = engine('matrix<real^2x2>');
    ce.jit = 'off';
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    for (const constantFold of [false, true]) {
      const run = (name: string) =>
        compile(ce.box([name, 'R']), { ...options, constantFold }).run!({
          R: [[4, 2], [2, 5]],
        });
      expect(run('cholesky')).toEqual([[2, 0], [1, 2]]);
      expect(run('rref')).toEqual({ R: [[1, 0], [0, 1]], pivots: [1, 2] });
      expect(run('gaussJordanInverse')).toEqual([
        [0.3125, -0.125], [-0.125, 0.25],
      ]);
      expect(run('luFactor')).toEqual({
        L: [[1, 0], [0.5, 1]], U: [[4, 2], [0, 4]], perm: [1, 2], sign: 1,
      });
    }
  });

  test('an open parameter distinguishes matrices from unequal rows in either order', () => {
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    ce.declare('T', 'list<list<real>>');
    expect(executeEpsil(ce, 'widths(A) = [length(row) for row in A]').diagnostics).toEqual([]);
    const inputs = { R: [[1, 2], [3, 4]], T: [[5], [6, 7, 8]] };
    for (const order of [['R', 'T'], ['T', 'R']]) {
      const call = ce.box(['List', ...order.map((n) => ['widths', n])]);
      for (const constantFold of [false, true]) {
        const run = compile(call, { ...options, constantFold }).run!;
        expect(run(inputs)).toEqual(
          order.map((n) => n === 'R' ? [2, 2] : [1, 3])
        );
        expect(run({ ...inputs, T: [] })).toEqual(
          order.map((n) => n === 'R' ? [2, 2] : [])
        );
      }
    }
  });

  test('the LU solve binds a permuted vector and the forward result as lists', () => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const code = app.match(
      /^rows\(A\) = .*|^type alias LU = record\{[^}]*\}|^type Solution = .*|^function (?:luFactor|forwardSub|backSub|luSolve)\([^]*?^}/gm
    )!.join('\n');
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    ce.declare('rhs', 'list<real>');
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const expr = ce.box(['luSolve', ['luFactor', 'R'], 'rhs']);
    for (const head of ['Range', 'Tuple']) {
      const other = ce.box(['forwardSub', 'R', [head, 1, 2]]);
      expect(() => compile(other, options)).toThrow(/list local written in place/);
    }
    const R = JSON.parse(app.match(/^const B = (\[.*\])/m)![1]);
    const rhs = [1, 2, 3, 4];
    for (const constantFold of [false, true]) {
      type Answer = { _tag: 'solved'; x: number[] } | { _tag: 'singular'; column: number };
      const run = compile<'javascript', Answer>(expr, { ...options, constantFold }).run!;
      const result = run({ R, rhs });
      expect(result._tag).toBe('solved');
      if (result._tag === 'solved') {
        expect(result.x).toHaveLength(4);
        [1, 0.5, -1.5, 1].forEach((x, i) => expect(result.x[i]).toBeCloseTo(x, 12));
      }
      expect(rhs).toEqual([1, 2, 3, 4]);
      expect(run({ R: [[1, 2], [2, 4]], rhs: [1, 2] })).toEqual({
        _tag: 'singular', column: 2,
      });
    }
  });

  test.each(['integer', 'real'])('a diagonal checks every row of a %s table', (lane) => {
    const ce = engine(`list<list<${lane}>>`);
    const expr = ce.box(['Diagonal', 'R']);
    for (const constantFold of [false, true]) {
      const run = compile(expr, { ...options, constantFold }).run!;
      expect(run({ R: [[1, 2, 3], [4, 5, 6]] })).toEqual([1, 5]);
      expect(run({ R: [[1], [2], [3]] })).toEqual([1]);
      expect(run({ R: [] })).toEqual([]);
      expect(() => run({ R: [[1], [2], [3, 4]] })).toThrow(/incompatible-dimensions/);
      expect(() => run({ R: [[1, 2], [3]] })).toThrow(/incompatible-dimensions/);
    }
    const conditional = ce.box(['If', ['Greater', 'n', 0], ['Diagonal', 'R'], ['List', 0]]);
    const choose = compile(conditional, options).run!;
    const R = [[1, 2], [3]];
    expect(choose({ R, n: 0 })).toEqual([0]);
    expect(() => choose({ R, n: 1 })).toThrow(/incompatible-dimensions/);
    const matrix = engine(`matrix<${lane}>`);
    expect(compile(matrix.box(['Diagonal', 'R']), options).code).not.toContain('_agree');
  });

  test('QR, least squares and iteration preserve computed matrix shapes', () => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const code = app.match(
      /^(?:rows|cols|matvec|normInf)\(.*|^reflector\([^]*?^\]|^offNorm\(A\) =\n.*|^type alias Eigen = record\{[^}]*\}|^function (?:matmul|backSub|householder|householderQR|leastSquares|qrAlgorithm|jacobiRotation|jacobiEigen|expm)\([^]*?^}/gm
    )!.join('\n');
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    ce.declare('rhs', 'list<real>');
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const R = Array.from({ length: 6 }, (_, i) => [1, i, i * i]);
    const rhs = [1.1, 1.9, 3.2, 3.8, 5.1, 6.2];
    const A = [[4, -2, 1], [-2, 4, -2], [1, -2, 4]];
    for (const constantFold of [false, true]) {
      const run = <T>(name: string, ...args: (string | number)[]) =>
        compile<'javascript', T>(ce.box([name, 'R', ...args]), {
          ...options, constantFold,
        }).run!;
      const qr = run<[number[][], number[][]]>('householderQR');
      expect(qr({ R: [[3, 4]] })).toEqual([[[1]], [[3, 4]]]);
      const [Q, U] = qr({ R });
      expect(Q).toHaveLength(6);
      expect(U).toHaveLength(6);
      Q.forEach((row, i) => {
        expect(row).toHaveLength(6);
        expect(U[i]).toHaveLength(3);
        Q.forEach((other, j) =>
          expect(row.reduce((s, x, k) => s + x * other[k], 0)).toBeCloseTo(+(i === j), 11)
        );
        R[i].forEach((cell, j) => {
          expect(row.reduce((s, x, k) => s + x * U[k][j], 0)).toBeCloseTo(cell, 11);
          if (i > j) expect(U[i][j]).toBeCloseTo(0, 11);
        });
      });
      const fit = run<number[]>('leastSquares', 'rhs')({ R, rhs });
      expect(fit).toHaveLength(3);
      [1.08928571428572, 0.88607142857143, 0.026785714285714].forEach(
        (x, i) => expect(fit[i]).toBeCloseTo(x, 11)
      );
      const T = run<number[][]>('qrAlgorithm', 30)({ R: A });
      const { values } = run<{ values: number[] }>('jacobiEigen', 1e-12)({ R: A });
      values.sort((a, b) => b - a);
      [(9 + Math.sqrt(33)) / 2, 3, (9 - Math.sqrt(33)) / 2].forEach((x, i) => {
        expect(values[i]).toBeCloseTo(x, 10);
        expect(T[i][i]).toBeCloseTo(x, 10);
      });
      expect(run('expm', 16)({ R: [[0, 1], [0, 0]] })).toEqual([[1, 1], [0, 1]]);
    }
  });

  test('LU records and solved vectors keep their proofs through inverse iteration', () => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const code = app.match(
      /^(?:rows|matvec)\(.*|^type alias LU = record\{[^}]*\}|^type Solution .*|^function (?:luFactor|forwardSub|backSub|luSolve|inverseIteration)\([^]*?^}/gm
    )!.join('\n');
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    ce.declare('shift', 'real');
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const R = [[4, -2, 1], [-2, 4, -2], [1, -2, 4]];
    for (const constantFold of [false, true]) {
      const expr = ce.box(['inverseIteration', 'R', 'shift', 'n']);
      const run = compile(expr, { ...options, constantFold }).run!;
      expect(run({ R, shift: 1.5, n: 30 })).toBeCloseTo((9 - Math.sqrt(33)) / 2, 10);
      expect(run({ R, shift: 2.8, n: 30 })).toBeCloseTo(3, 10);
      expect(run({ R: [[2]], shift: 2, n: 1 })).toBe(2);
    }
  });

  test('range pairs select rows then columns, including absent positions', () => {
    const ce = engine('list<list<real>>');
    const x = ce.box(['At', 'R', ['Range', 1, 'n', 1], ['Range', -1, -2, -1]]);
    const run = compile(x, options).run!;
    const R = [[1, 2, 3], [4]];
    expect(run({ R, n: 0 })).toEqual([]);
    // #638 represents an absent row inside a computed table as [].
    const read = ce.box(['At', ['List', ['List', 1, 2, 3], ['List', 4]],
      ['Range', 1, 3, 1], ['Range', -1, -2, -1]]);
    expect(read.evaluate().json).toEqual([
      'List', ['List', 3, 2], ['List', 4, 'NaN'], 'Missing',
    ]);
    expect(run({ R, n: 3 })).toEqual([[3, 2], [4, NaN], []]);
  });

  test('recompute the current width on every loop pass', () => {
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    expect(executeEpsil(ce, `
function turns(A, n: integer) {
  let M = A
  for i in 1..n { M = transpose(M) }
  transpose(M)
}`).diagnostics).toEqual([]);
    const run = compile(ce.box(['turns', 'R', 'n']), options).run!;
    const R = [[1, 2, 3], [4, 5, 6]];
    expect(run({ R, n: 0 })).toEqual([[1, 4], [2, 5], [3, 6]]);
    expect(run({ R, n: 1 })).toEqual(R);
    expect(run({ R, n: 2 })).toEqual([[1, 4], [2, 5], [3, 6]]);
  });

  test('computed fixed matrices bind and replace rows with their own dimensions', () => {
    const ce = engine('matrix<real^2x3>');
    ce.jit = 'off';
    expect(executeEpsil(ce, `
function alternate(A, n: integer) {
  let M = N(A)
  for i in 1..n {
    if i == 2 { M = N(A) / 2 } else { M = transpose(M) }
  }
  transpose(M)
}`).diagnostics).toEqual([]);
    const R = [[2, 4, 6], [8, 10, 12]];
    const run = compile(ce.box(['alternate', 'R', 'n']), options).run!;
    expect(run({ R, n: 0 })).toEqual([[2, 8], [4, 10], [6, 12]]);
    expect(run({ R, n: 1 })).toEqual(R);
    expect(run({ R, n: 2 })).toEqual([[1, 4], [2, 5], [3, 6]]);
    expect(run({ R, n: 3 })).toEqual([[1, 2, 3], [4, 5, 6]]);
  });

  test('Householder selects a reflector or an identity of run-time size', () => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const code = app.match(
      /^reflector\([^]*?^\]|^function householder\([^]*?^}/gm
    )!.join('\n');
    const ce = engine('list<real>');
    ce.jit = 'off';
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const expr = ce.box(['householder', 'R', 2, 'n']);
    for (const constantFold of [false, true]) {
      const run = compile<'javascript', number[][]>(expr, { ...options, constantFold }).run!;
      const R = [3, 4];
      const H = run({ R, n: 3 });
      expect(run({ R: [0], n: 2 })).toEqual([[1, 0], [0, 1]]);
      expect(R).toEqual([3, 4]);
      expect(H[0]).toEqual([1, 0, 0]);
      expect(H).toHaveLength(3);
      for (const [i, expected] of [[1, -5], [2, 0]]) {
        expect(H[i]).toHaveLength(3);
        expect(H[i][0]).toBe(0);
        expect(3 * H[i][1] + 4 * H[i][2]).toBeCloseTo(expected, 12);
      }
      expect(run({ R: [0, 0], n: 3 })).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    }
  });

  test('computed matrices in the Jacobi singular value and condition number examples', () => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const code = app.match(
      /^(?:rows|hilbert)\(.*\) = .*|^function (?:singularValuesJacobi|cond2)\([^]*?^}/gm
    )!.join('\n');
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    for (const constantFold of [false, true]) {
      const opts = { ...options, constantFold };
      const hilbert = compile<'javascript', number[][]>(ce.box(['hilbert', 'n']), opts).run!;
      const H = hilbert({ n: 4 });
      expect(H).toEqual(Array.from({ length: 4 }, (_, i) =>
        Array.from({ length: 4 }, (_, j) => 1 / (i + j + 1))
      ));
      const cond = compile(ce.box(['cond2', 'R']), opts).run!;
      expect(cond({ R: H })).toBeCloseTo(15513.73873893128, 6);
      const expr = ce.box(['singularValuesJacobi', 'R', 1e-14]);
      const sv = compile<'javascript', number[]>(expr, opts).run!;
      const R = [[1, 2], [3, 4], [5, 6]];
      const sizes = ce.box([
        'List',
        ['rows', ['Transpose', 'R']],
        ['rows', ['List', 1, 2, 3]],
        ['rows', 'R'],
      ]);
      expect(compile(sizes, opts).run!({ R })).toEqual([2, 3, 3]);
      const values = sv({ R });
      expect(values).toHaveLength(2);
      expect(values[0]).toBeCloseTo(9.52551809156511, 12);
      expect(values[1]).toBeCloseTo(0.5143005806586446, 12);
      expect(R).toEqual([[1, 2], [3, 4], [5, 6]]);
    }
  });

  test('Bareiss and complete LU factorization in the linear algebra application', () => {
    const app = readFileSync('test/epsil/applications/linear-algebra.epsil', 'utf8');
    const code = app.match(
      /^rows\(A\) = .*|^luDet\(f: LU\) = .*|^type alias LU = record\{[^}]*\}|^function (?:bareiss|luFactor)\([^]*?^}/gm
    )!.join('\n');
    const ce = engine('matrix<real>');
    ce.jit = 'off';
    expect(executeEpsil(ce, code).diagnostics).toEqual([]);
    const matrix = (name: string) =>
      JSON.parse(app.match(new RegExp('^const ' + name + ' = (\\[.*\\])', 'm'))![1]);
    for (const constantFold of [false, true]) {
      const run = (name: string) =>
        compile(ce.box([name, 'R']), { ...options, constantFold }).run!;
      const bareiss = run('bareiss');
      expect(bareiss({ R: matrix('D4') })).toBe(1361);
      expect(bareiss({ R: matrix('Q44') })).toBe(0);
      expect(bareiss({ R: [[0, 1], [1, 0]] })).toBe(-1);
      type LU = { L: number[][]; U: number[][]; perm: number[]; sign: number };
      const expr = ce.box(['luFactor', 'R']);
      const lu = compile<'javascript', LU>(expr, { ...options, constantFold }).run!;
      const R: number[][] = matrix('B');
      const { L, U, perm, sign } = lu({ R });
      expect(perm).toEqual([3, 4, 2, 1]);
      expect(sign).toBe(-1);
      expect(U.reduce((d, row, i) => d * row[i], sign)).toBeCloseTo(8, 12);
      for (let i = 0; i < R.length; i++) {
        expect(L[i][i]).toBe(1);
        for (let j = 0; j < R.length; j++) {
          if (j > i) expect(L[i][j]).toBe(0);
          if (j < i) expect(U[i][j]).toBeCloseTo(0, 12);
          const cell = L[i].reduce((sum, l, k) => sum + l * U[k][j], 0);
          expect(cell).toBeCloseTo(R[perm[i] - 1][j], 12);
        }
      }
      const det = ce.box(['luDet', ['luFactor', 'R']]);
      expect(compile(det, { ...options, constantFold }).run!({ R })).toBeCloseTo(8, 12);
      expect(R).toEqual(matrix('B'));
      expect(lu({ R: [[0, 1], [1, 0]] })).toEqual({
        L: [[1, 0], [0, 1]], U: [[1, 0], [0, 1]], perm: [2, 1], sign: -1,
      });
      const cell = ce.box(['At', ['Field', ['luFactor', 'R'], "'U'"], 2, 2]);
      expect(compile(cell, { ...options, constantFold }).run!({ R })).toBe(1.75);
    }
  });
});
