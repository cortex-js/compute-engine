import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const options = { fallback: false, constantFold: false } as const;

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

describe('JavaScript Dot of two real matrices', () => {
  test('controllability matrix and its consumers', () => {
    const source = readFileSync(
      'test/epsil/applications/circuits-and-control.epsil',
      'utf8'
    );
    const tf = source.match(/^type tf = .+$/m);
    const start = source.indexOf('type ss =');
    const end = source.indexOf('// scipy: numpy.hstack');
    expect(tf).not.toBeNull();
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const ce = program(tf![0] + '\n' + source.slice(start, end));
    const call = ce.function('ctrb', [ce.expr('P').evaluate()]);
    // Form B, AB, A²B by applying the companion matrix to a column.
    const rows: number[][] = [[], [], []];
    let column = [0, 0, 1];
    for (let i = 0; i < 3; i++) {
      column.forEach((x, j) => rows[j].push(x));
      const [, y, z] = column;
      column = [y, z, -5 * y - 6 * z];
    }
    expect(
      [...call.evaluate().each()].map((r) => [...r.each()].map((x) => x.re))
    ).toEqual(rows);
    for (const constantFold of [false, true]) {
      const opts = { ...options, constantFold };
      const js = compile(call, opts);
      expect(js.freeSymbols).toEqual([]);
      expect(js.run!()).toEqual(rows);
      for (const [head, value] of [
        ['MatrixRank', 3],
        ['Determinant', -1],
      ] as const) {
        const result = ce.function(head, [call]);
        expect(result.evaluate().re).toBe(value);
        expect(compile(result, opts).run!()).toBe(value);
      }
    }
  });

  test('dynamic rectangular inputs retain both axes and check inner lengths', () => {
    const ce = new ComputeEngine();
    ce.declare('M', 'matrix<real>');
    ce.declare('A', 'matrix<real>');
    const expr = ce.box(['Dot', 'M', 'A']);
    const js = compile(expr, options);
    const M = [
      [1, 2, 3],
      [4, 5, 6],
    ];
    const A = [[1], [0], [2]];
    expect(js.run!({ M, A })).toEqual([[7], [16]]);
    expect(js.run!({ M: [[0.5]], A: [[-3]] })).toEqual([[-1.5]]);
    expect(() => js.run!({ M, A: [[1], [2]] })).toThrow(RangeError);
    expect(
      compile(ce.box(['Dot', 'M', ['Transpose', 'M']]), options).run!({ M })
    ).toEqual([
      [14, 32],
      [32, 77],
    ]);
  });

  test('matrix operands run once, from left to right', () => {
    const ce = program(`function product(n: integer) {
      let x = 0
      let a = dot(
        (if n > 0 { x = x + 1; [[x, 2]] } else { [[1, 1]] }),
        (if n > 0 { x = x + 1; [[x + 10], [3]] } else { [[2], [2]] })
      )
      a[1][1] + 10*x
    }`);
    const call = ce.box(['product', 1]);
    expect(call.evaluate().re).toBe(38);
    expect(compile(call, options).run!()).toBe(38);
  });

  test('point lists pair rows, nested tuples and mixed shapes decline', () => {
    const ce = new ComputeEngine();
    const points = ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]);
    const matrix = ce.box(['List', ['List', 1, 2], ['List', 3, 4]]);
    const nested = ce.box(['Tuple', ['Tuple', 1, 2], ['Tuple', 3, 4]]);
    const dot = (a: typeof matrix, b: typeof matrix) =>
      ce.function('Dot', [a, b]);
    expect(compile(dot(points, points), options).run!()).toEqual([5, 25]);
    expect(compile(dot(matrix, matrix), options).run!()).toEqual([
      [7, 10],
      [15, 22],
    ]);
    for (const other of [
      points,
      nested,
      ce.box(['Tuple', ['List', 1, 2], ['List', 3, 4]]),
      ce.box(['List', ['List', 1, 2]]),
      ce.box(['List', ['List', 1], ['List', 2, 3]]),
    ])
      expect(() => compile(dot(matrix, other), options)).toThrow();
    for (const target of [
      { mode: 'bigint' },
      { to: 'interval-js' },
      { to: 'glsl' },
    ] as const)
      expect(() =>
        compile(dot(matrix, matrix), { ...options, ...target })
      ).toThrow();
  });
});
