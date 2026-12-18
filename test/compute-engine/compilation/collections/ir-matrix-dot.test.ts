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

describe('JavaScript Dot of a real matrix and vector', () => {
  test('both orders retain the vector axis and check inner dimensions', () => {
    const ce = new ComputeEngine();
    ce.declare('M', 'matrix<real>');
    ce.declare('v', 'list<real>');
    const left = compile(ce.box(['Dot', 'M', 'v']), options);
    const right = compile(ce.box(['Dot', 'v', 'M']), options);
    const M = [
      [1, 2, 3],
      [4, 5, 6],
    ];
    expect(left.run!({ M, v: [1, 0, 2] })).toEqual([7, 16]);
    expect(right.run!({ M, v: [1, -2] })).toEqual([-7, -8, -9]);
    expect(left.run!({ M: [[1, 2]], v: [3, 4] })).toEqual([11]);
    expect(right.run!({ M: [[1], [2]], v: [3, 4] })).toEqual([11]);
    expect(() => left.run!({ M, v: [1, 2] })).toThrow(RangeError);
    expect(() => right.run!({ M, v: [1, 2, 3] })).toThrow(RangeError);
  });

  test('points, unequal fixed sizes and other targets decline', () => {
    const ce = new ComputeEngine();
    ce.declare('M', 'matrix<real^2x2>');
    ce.declare('v', 'vector<real^2>');
    for (const operand of [
      ce.box(['Tuple', 1, 2]),
      ce.box(['List', 1, 2, 3]),
    ]) {
      const m = ce.box('M');
      for (const args of [
        [operand, m],
        [m, operand],
      ])
        expect(() => compile(ce.function('Dot', args), options)).toThrow();
    }
    for (const target of [
      { mode: 'bigint' },
      { to: 'interval-js' },
      { to: 'glsl' },
    ] as const)
      expect(() =>
        compile(ce.box(['Dot', 'M', 'v']), { ...options, ...target })
      ).toThrow();
  });

  test('OLS coefficients, standard errors, R² and two-sided probabilities', () => {
    const source = readFileSync(
      'test/epsil/applications/statistics.epsil',
      'utf8'
    );
    const section = (start: string, stop: string) => {
      const a = source.indexOf(start);
      const b = source.indexOf(stop, a);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeGreaterThan(a);
      return source.slice(a, b);
    };
    const ce = program(
      [
        section('const x1 =', '/// Central moment'),
        section('const eps =', '// scipy.special.gammainc'),
        section('type dist =', '/// Probability mass'),
        section('twoSided(t: real', '// scipy.stats.<family>'),
        section('function ols(', 'let fit = ols('),
      ].join('\n')
    );
    // The sampled call holds the rows of the comprehension as lists.
    const X = ce.function(
      'List',
      [...ce.expr('design').evaluate().each()].map((row) =>
        ce.function('List', [...row.each()])
      )
    );
    const call = ce.function('ols', [X, ce.expr('y2').evaluate()]);
    const result = call.evaluate();
    // Exact normal equations, diagonal cofactors of X'X and Student's
    // two-sided tail integral with seven degrees of freedom.
    const reference = {
      beta: [5298 / 3725, 9737 / 11175, 4013 / 2682],
      se: [0.4337027807939762, 0.06625281454134319, 0.08121666174477542],
      r2: 327490217 / 330509565,
      p: [0.013498347058416987, 3.4303245084622593e-6, 3.4405720955759783e-7],
    };
    for (const constantFold of [false, true]) {
      const js = compile(call, { ...options, constantFold });
      expect(js.freeSymbols).toEqual([]);
      const fit = js.run!() as typeof reference;
      expect(fit.r2).toBeCloseTo(reference.r2, 12);
      expect(fit.r2).toBeCloseTo(result.get('r2')!.re, 12);
      for (const key of ['beta', 'se', 'p'] as const) {
        const values = [...result.get(key)!.each()];
        expect(fit[key]).toHaveLength(3);
        for (const [i, expected] of reference[key].entries()) {
          const tolerance = key === 'p' ? expected * 1e-8 : 1e-12;
          expect(Math.abs(fit[key][i] - expected)).toBeLessThan(tolerance);
          expect(Math.abs(fit[key][i] - values[i].re)).toBeLessThan(tolerance);
        }
      }
    }
  });
});
