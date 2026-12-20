import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function engine(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

function application(name: string, ...sections: [string, string][]) {
  const text = readFileSync(
    'test/epsil/applications/' + name + '.epsil',
    'utf8'
  );
  return sections
    .map(([a, b]) => {
      const start = text.indexOf(a);
      const end = text.indexOf(b, start);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      return text.slice(start, end);
    })
    .join('\n');
}

const matrix = 'let A = [[1, 2], [4, 8], [16, 32]]; ';

function typed(body: string, constantFold: boolean) {
  const ce = engine('function f(n: integer) { ' + matrix + body + ' }');
  const literal = ce.box(['Function', ['f', 'n'], ['Typed', 'n', "'integer'"]]);
  return compile(literal, { fallback: false, constantFold });
}

describe.each([true, false])('bounded row reads, fold=%s', (constantFold) => {
  const options = { fallback: false, constantFold };
  test('comprehension and nested loop use the offset of the right range', () => {
    const rows = typed('[sum(A[r]) for r in 1..3]', constantFold);
    expect(rows.run!(0)).toEqual([3, 12, 48]);
    const cells = typed(
      'let s = 0; for r in 1..3 { for c in 1..2 { s = s + A[r][c] } }; s',
      constantFold
    );
    expect(cells.run!(0)).toBe(63);
  });

  test('a scan can stop early or take the last pair', () => {
    const f = typed(
      'let k = 1; while k < 2 and k < n { k = k + 1 }; A[k]+A[k+1]',
      constantFold
    );
    expect(f.run!(0)).toEqual([5, 10]);
    expect(f.run!(99)).toEqual([20, 40]);
    expect(f.run!(1)).toEqual([5, 10]);
    const last = typed(
      'let k = 1; while k < 3 { k = k + 1 }; sum(A[k])',
      constantFold
    );
    expect(last.run!(0)).toBe(48);
  });

  test('decline when a read may reach an absent row', () => {
    for (const body of [
      '[length(A[r]) for r in 1..0]',
      '[length(A[r]) for r in 1..4]',
      '[length(A[r]) for r in 1..n]',
      '[length(A[r+1]) for r in 1..3]',
      'let k = 0; while k < 2 and k < n { k = k + 1 }; length(A[k])',
      'let k = 1; while k < 3 and k < n { k = k + 1 }; length(A[k+1])',
      'let k = 1; while k < 2 or k < n { k = k + 1 }; length(A[k+1])',
      'let k = 1; while k <= 2 and k < n { k = k + 1 }; length(A[k+1])',
      'let k = 1; while k < 2 and k < n { k = k + 2 }; length(A[k+1])',
    ])
      expect(() => typed(body, constantFold)).toThrow(
        /index that can be out of range/
      );
  });

  test('jointLogLikelihood reads each class mean and variance', () => {
    const ce = engine(
      application(
        'machine-learning',
        ['type alias gnbModel =', 'function fitGnb('],
        ['function jointLogLikelihood(', 'function gnbPredict(']
      )
    );
    const call = ce.expr([
      'jointLogLikelihood',
      [
        'Dictionary',
        [
          'KeyValuePair',
          { str: 'theta' },
          ['List', ['List', 1, 2], ['List', 3, 4], ['List', 4, 3]],
        ],
        [
          'KeyValuePair',
          { str: 'sigma2' },
          ['List', ['List', 1, 1], ['List', 2, 2], ['List', 3, 3]],
        ],
        ['KeyValuePair', { str: 'prior' }, ['List', 0.3, 0.4, 0.3]],
      ],
      ['List', 3, 4],
    ]);
    const expected = [...call.evaluate({ materialization: true }).each()].map(
      (x) => expect.closeTo(x.re, 11)
    );
    expect(expected).toHaveLength(3);
    const f = compile(call, options);
    expect(f.freeSymbols).toEqual([]);
    expect(f.run!()).toEqual(expected);
  });

  test('dense ODE output reads the two rows around t', () => {
    const ce = engine(
      application('ode-solvers', ['type status =', 'function crosses('])
    );
    // The two state variables are t and t², with derivatives 1 and 2t.
    const mesh = ce
      .expr([
        'solution',
        ['List', 0, 1, 2],
        ['List', ['List', 0, 0], ['List', 1, 1], ['List', 2, 4]],
        ['List', ['List', 1, 0], ['List', 1, 2], ['List', 1, 4]],
        ['List'],
        ['finished'],
        1,
        0,
      ])
      .evaluate();
    for (const t of [0, 0.25, 1, 1.5, 2]) {
      const call = ce.function('sol', [mesh, ce.number(t)]);
      const expected = [...call.evaluate().each()].map((x) => x.re);
      expect(expected).toEqual([t, t * t]);
      const f = compile(call, options);
      expect(f.freeSymbols).toEqual([]);
      expect(f.run!()).toEqual(expected);
    }
  });
});
