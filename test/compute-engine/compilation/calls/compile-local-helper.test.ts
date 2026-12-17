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

function example(body: string) {
  const ce = program(`function example(t) { ${body} }`);
  return ce.function('example', [ce.number(5)]);
}

describe('JavaScript direct calls to a block-local helper', () => {
  const poly = readFileSync(
    'test/epsil/applications/polynomial-algebra.epsil',
    'utf8'
  );
  const source =
    poly.slice(poly.indexOf('type alias poly'), poly.indexOf('lead(p:')) +
    poly.slice(poly.indexOf('function sylvester'), poly.indexOf('presultant(p:'));

  test('Sylvester rows are shifted coefficients in descending order', () => {
    const ce = program(source);
    for (const [p, q] of [
      [[-2, 1, 1], [-5, 5, -1, 1]],
      [[1, 0, 1], [-2, 0, 0, 1]],
      [[5, -2, 0, 1], [-2, 0, 3]],
      [[3, 5, 2], [5, 4]],
      [[1], [3, 4]],
      [[1, 2], [4]],
    ]) {
      const call = ce.function('sylvester', [
        ce.box(['List', ...p]),
        ce.box(['List', ...q]),
      ]);
      const size = p.length + q.length - 2;
      const expected = Array.from({ length: size }, (_, i) => {
        const c = i < q.length - 1 ? p : q;
        const shift = c === p ? i : i - q.length + 1;
        return Array.from(
          { length: size },
          (_, j) => c[c.length - 1 + shift - j] ?? 0
        );
      });
      expect(
        [...call.evaluate().each()].map((row) => [...row.each()].map((x) => x.re))
      ).toEqual(expected);
      for (const constantFold of [false, true]) {
        const js = compile(call, { ...options, constantFold });
        expect(js.freeSymbols).toEqual([]);
        expect(js.run!()).toEqual(expected);
      }
    }
  });

  test('a loop index shadows the captured name only in the argument', () => {
    const call = example(
      'let size=t; let f=x=>size*x; [f(size) for size in 1..3]'
    );
    expect([...call.evaluate().each()].map((x) => x.re)).toEqual([5, 10, 15]);
    expect(compile(call, options).run!()).toEqual([5, 10, 15]);
  });

  test('an unrolled map binds a fresh capture for the call and its parent', () => {
    const ce = program(`function scale(n: integer) {
      map(k => do { let a=k; let f=x=>x+a; 2*f(1) }, [n,2,3])
    }`);
    ce.declare('inputN', 'integer');
    const js = compile(ce.expr(['scale', 'inputN']), options);
    for (const inputN of [4, 8]) {
      const call = ce.expr(['scale', inputN]);
      const result = [...call.evaluate().each()].map((x) => x.re);
      expect(result).toEqual([2 * (inputN + 1), 6, 8]);
      expect(js.run!({ inputN } as never)).toEqual(result);
    }
  });

  test('a list argument can map or bind whole', () => {
    const mapped = example('let f=x=>x+1; f([1,2])');
    const whole = example('let f=x=>length(x); f([1,2])');
    expect([...mapped.evaluate().each()].map((x) => x.re)).toEqual([2, 3]);
    expect(whole.evaluate().re).toBe(2);
    expect(compile(mapped, options).run!()).toEqual([2, 3]);
    expect(compile(whole, options).run!()).toEqual(2);
  });

  test('joining different fixed widths preserves the individual rows', () => {
    const call = example(
      'let f=x=>[x]; [...[f(i) for i in 1..t], ...[[1,2]]]'
    );
    const rows = [...call.evaluate().each()].map((r) =>
      [...r.each()].map((x) => x.re)
    );
    expect(rows).toEqual([[1], [2], [3], [4], [5], [1, 2]]);
    expect(compile(call, options).run!()).toEqual(rows);
  });

  test('a scalar helper still joins flat lists', () => {
    const call = example('let f=x=>x+1; [...[f(i) for i in 1..t], ...[0]]');
    const values = [...call.evaluate().each()].map((x) => x.re);
    expect(values).toEqual([2, 3, 4, 5, 6, 0]);
    expect(compile(call, options).run!()).toEqual(values);
  });

  test('a row result does not imply a rectangular matrix', () => {
    const call = example(
      'let f=x=>[x]; determinant([...[f(i) for i in 1..t], ...[[1,2]]])'
    );
    expect(() => compile(call, options)).toThrow(/rows|matrix|length/);
  });

  test('arguments run once in order even if repeated or unused', () => {
    for (const [body, answer] of [['a+a', 2], ['10*a+b', 13]] as const) {
      const call = example(`let k=0; let f=(a,b)=>${body}
        let z=f(do {k=k+1;k}, do {k=k+2;k}); (z,k)`);
      expect(call.evaluate().json).toEqual(['Tuple', answer, 3]);
      expect(compile(call, options).run!()).toEqual([answer, 3]);
    }
  });

  test.each([
    'let size=5; let f=x=>size*x; size=9; f(2)',
    'let f=x=>x+1; f=x=>x+3; f(2)',
    'let f=x=>x+1; (f(2),f)',
    'let f=x=>random(); f(2)',
    'let f=(x: real)=>x+1; f(2)',
    'let f=(x,y)=>x+y; f(2)',
  ])('declines an unsupported helper in %s', (body) => {
    const call = example(body);
    expect(() => compile(call, options)).toThrow(/function|argument/);
  });

  test.each([{ to: 'glsl' }, { to: 'interval-js' }, { mode: 'bigint' }])(
    'other targets still decline %j',
    (target) => {
      const call = example('let f=x=>x+1; f(t)');
      expect(() => compile(call, { ...options, ...target } as never)).toThrow();
    }
  );
});
