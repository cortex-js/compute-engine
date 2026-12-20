import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function section(source: string, start: string, end: string) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(last).toBeGreaterThan(first);
  return source.slice(first, last);
}

describe.each([false, true])('record lists in loops, folding %s', (constantFold) => {
  const options = { fallback: false, constantFold };

  test('the amortization schedule agrees with the interpreter and integer cents', () => {
    const source = readFileSync(
      'test/epsil/applications/quantitative-finance.epsil',
      'utf8'
    );
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const definitions = source.split('\n').filter((line) =>
      /^(roundHalfUp|growth|pmt)\(/.test(line)
    );
    expect(definitions).toHaveLength(3);
    const result = executeEpsil(ce, [
      ...definitions,
      section(source, 'type alias installment', 'let schedule'),
    ].join('\n'));
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const call = ce.expr(['amortize', 10000, ['Divide', 6, 100], 12]);
    const interpreted = [...call.evaluate().each()];
    const f = compile(call, options);
    expect(f.freeSymbols).toEqual([]);
    const rows = f.run!();
    expect(rows).toHaveLength(12);
    expect(interpreted).toHaveLength(12);
    let balance = 1000000;
    for (let k = 1; k <= 12; k++) {
      const interest = Math.floor((balance + 100) / 200);
      const principal = k === 12 ? balance : 86066 - interest;
      balance -= principal;
      expect(rows[k - 1]).toEqual({
        k,
        interest: expect.closeTo(interest / 100, 8),
        principal: expect.closeTo(principal / 100, 8),
        balance: expect.closeTo(balance / 100, 8),
      });
      for (const key of ['k', 'interest', 'principal', 'balance'])
        expect(rows[k - 1][key]).toBeCloseTo(
          interpreted[k - 1].get(key)!.re, 8
        );
    }
  });

  test('a divisor and a variable-length coefficient list', () => {
    const source = readFileSync(
      'test/epsil/applications/polynomial-algebra.epsil',
      'utf8'
    );
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const result = executeEpsil(ce, [
      section(source, 'type alias poly =', 'function pgcd'),
      section(source, 'function cyclotomic', '// sympy: cyclotomic'),
    ].join('\n'));
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const f = compile(ce.box([
      'Function', ['cyclotomic', 'n'], ['Typed', 'n', "'integer'"],
    ]), options);
    expect(f.freeSymbols).toEqual([]);
    for (const [n, expected] of [
      [1, [-1, 1]],
      [6, [1, -1, 1]],
      [15, [1, -1, 0, 1, -1, 1, 0, -1, 1]],
    ] as const) {
      const call = ce.expr(['cyclotomic', n]);
      expect(call.evaluate().json).toEqual(['List', ...expected]);
      expect(compile(call, options).run!()).toEqual(expected);
      expect(f.run!(n)).toEqual(expected);
    }
  });

  test('a list in place of the pair loses its tuple identity', () => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const expr = executeEpsil(ce, `(n: integer) => {
      let xs = []
      for k in 1..n { xs = [...xs, (k, [i/2 for i in 1..k])] }
      xs = [...xs, [n, [1/2, 3/4]]]
      xs
    }`);
    expect(expr.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(() => compile(expr.value, options)).toThrow(/other than a tuple append/);
  });

  function loop(tail: string) {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const expr = executeEpsil(ce, `(n: integer) => {
      let rows = []
      for k in 1..n {
        if k > 1 { rows = [...rows, {k, score: k*k}] }
      }
      ${tail}
      rows
    }`);
    expect(expr.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    return compile(expr.value, options);
  }

  test('a conditional append can skip every row', () => {
    const f = loop('');
    expect(f.run!(0)).toEqual([]);
    expect(f.run!(1)).toEqual([]);
    expect(f.run!(3)).toEqual([{ k: 2, score: 4 }, { k: 3, score: 9 }]);
  });

  test.each(['{k: 2, other: 3}', '{k: 2, score: 3.5}', '{score: 4, k: 2}'])(
    'a replacement with another layout declines for %s',
    (row) => {
      expect(() => loop(`rows = [${row}]`)).toThrow(/different layout/);
    }
  );
});
