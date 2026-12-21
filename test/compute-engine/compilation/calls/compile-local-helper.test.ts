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
    'let f=x=>x+1; f=x=>x+3; f(2)',
    'let f=x=>x+1; (f(2),f)',
    'let f=(x,y)=>x+y; f(2)',
  ])('declines an unsupported helper in %s', (body) => {
    const call = example(body);
    expect(() => compile(call, options)).toThrow(/function|argument/);
  });

  test.each([
    ['let size=5; let f=x=>size*x; size=9; f(2)', 18],
    ['let f=(x: real)=>x+1; f(2)', 3],
    ['let n=2; let f=x=>sum([x*j for j in 1..n]); n=3; f(1)', 6],
    ['let f=x=>{let y=x; y=3; y}; f(1)', 3],
    ['let a=2; let f=x=>count([1,2], v=>v<a); a=3; f(1)', 2],
  ])('a call reads the current value of a local: %s', (body, expected) => {
    const call = example(body);
    expect(call.evaluate().re).toBe(expected);
    expect(compile(call, options).run!()).toBe(expected);
  });

  test('a random draw in a helper runs at each call', () => {
    const call = example('let f=x=>{let y=random(); x+y}; [f(1), f(1)]');
    const [x, y] = compile(call, options).run!() as unknown as number[];
    for (const v of [x, y]) expect(v >= 1 && v < 2).toBe(true);
    expect(x).not.toBe(y);
  });

  test.each([{ to: 'glsl' }, { to: 'interval-js' }, { mode: 'bigint' }])(
    'other targets still decline %j',
    (target) => {
      const call = example('let f=x=>x+1; f(t)');
      expect(() => compile(call, { ...options, ...target } as never)).toThrow();
    }
  );
});

describe('A helper that captures a parameter and a callback supplied to Map', () => {
  test('the American and European puts agree with the independent NumPy trees', () => {
    const app = readFileSync(
      'test/epsil/applications/quantitative-finance.epsil',
      'utf8'
    );
    const start = app.indexOf('function crr(');
    const ce = program(app.slice(start, app.indexOf('\n}', start) + 2));
    const payoff = executeEpsil(ce, 's => max(105 - s, 0)').value;
    for (const [american, expected] of [
      [true, 9.23411337270681],
      [false, 9.027276354814017],
    ] as const) {
      const call = ce.function('crr', [
        ...[100, 105, 0.5, 0.03, 0.25, 100].map((n) => ce.number(n)),
        payoff,
        american ? ce.True : ce.False,
      ]);
      const reference = call.evaluate().re;
      expect(reference).toBeCloseTo(expected, 11);
      for (const constantFold of [false, true]) {
        const js = compile(call, { ...options, constantFold });
        expect(js.freeSymbols).toEqual([]);
        expect(js.run!()).toBeCloseTo(reference, 11);
        expect(js.run!()).toBeCloseTo(expected, 12);
      }
    }
  });

  test('the helper captures the parameter before the loop shadows it', () => {
    const call = example('let f=x=>t*x; [f(t) for t in 1..3]');
    expect([...call.evaluate().each()].map((x) => x.re)).toEqual([5, 10, 15]);
    expect(compile(call, options).run!()).toEqual([5, 10, 15]);
  });

  test('the mapped callback keeps its own scope and identity', () => {
    const ce = program(`function transform(f, Pi: integer) { map(f, [Pi, Pi + 1]) }
function both(n: integer) {
  [...transform(x => x + pi, n), ...transform(x => 2*x, n)]
}`);
    const call = ce.expr(['both', 3]);
    const expected = [3 + Math.PI, 4 + Math.PI, 6, 8];
    expect([...call.evaluate().each()].map((x) => x.N().re)).toEqual(expected);
    expect(compile(call, options).run!()).toEqual(expected);
  });

  test('a mapped callback with an annotated parameter', () => {
    const ce = program('function transform(f) { map(f, [1, 2]) }');
    const call = ce.function('transform', [
      executeEpsil(ce, '(x: integer) => 2 * x').value,
    ]);
    expect(compile(call, options).run!()).toEqual([2, 4]);
  });

  test.each(['x => random()', '(x, y) => x + y'])(
    'declines an unsupported callback %s',
    (callback) => {
      const ce = program('function transform(f) { map(f, [1, 2]) }');
      const call = ce.function('transform', [executeEpsil(ce, callback).value]);
      expect(() => compile(call, options)).toThrow(/function|parameter/);
    }
  );
});

test('Gauss–Legendre uses the current integer parameter in the local derivative', () => {
  const app = readFileSync(
    'test/epsil/applications/interpolation-quadrature.epsil',
    'utf8'
  );
  const ce = program(app.slice(app.indexOf('type rule ='), app.indexOf('/// Clenshaw')));
  const wrapper = ce.expr([
    'Function', ['gaussLegendre', 'm'], ['Typed', 'm', "'integer'"],
  ]);
  type Rule = { nodes: number[]; weights: number[] };
  for (const constantFold of [false, true]) {
    const js = compile(wrapper, { ...options, constantFold });
    expect(js.freeSymbols).toEqual([]);
    for (const n of [1, 5, 10, 2]) {
      const call = ce.expr(['gaussLegendre', n]);
      const expected = call.evaluate();
      const closed = compile(call, { ...options, constantFold });
      expect(closed.freeSymbols).toEqual([]);
      for (const result of [js.run!(n), closed.run!()] as Rule[]) {
        expect(Object.keys(result).sort()).toEqual(['nodes', 'weights']);
        for (const key of ['nodes', 'weights'] as const) {
          const field = ce.function('Field', [expected, ce.string(key)]).evaluate();
          expect(result[key]).toHaveLength(n);
          const values = [...field.each()];
          expect(values).toHaveLength(n);
          values.forEach((x, j) => expect(result[key][j]).toBeCloseTo(x.re, 12));
        }
        // An n-node rule integrates every polynomial through degree 2n-1.
        for (let k = 0; k < 2 * n; k++) {
          const moment = result.nodes.reduce(
            (sum, x, j) => sum + result.weights[j] * x ** k,
            0
          );
          expect(moment).toBeCloseTo(k % 2 ? 0 : 2 / (k + 1), 13);
        }
      }
    }
  }
});

describe('Bindings inside a local helper', () => {
  function application(file: string, name: string) {
    const source = readFileSync(`test/epsil/applications/${file}.epsil`, 'utf8');
    const start = source.indexOf(`function ${name}(`);
    return program(source.slice(start, source.indexOf('\n}', start) + 2));
  }

  test('the empirical CDF predicate binds its own observation', () => {
    const ce = application('statistics', 'ks2');
    const wrapper = ce.box([
      'Function',
      ['ks2', 'arg_1', 'arg_2'],
      ['Typed', 'arg_1', "'list<real>'"],
      ['Typed', 'arg_2', "'list<real>'"],
    ]);
    for (const constantFold of [true, false]) {
      const js = compile(wrapper, { ...options, constantFold });
      expect(js.freeSymbols).toEqual([]);
      for (const [xs, ys] of [
        [[5.1, 4.9, 6.2, 5.8, 6, 5.5, 5.3, 6.1, 4.7, 5.9],
         [6.3, 5.9, 6.8, 7.1, 6.5, 6, 6.9, 7.3, 6.6, 6.2, 7, 6.4]],
        [[1], [1]],
        [[-1, -1, 3], [0, 3]],
        [[2, 1], [3, 4, 5]],
      ]) {
        const call = ce.box(['ks2', ['List', ...xs], ['List', ...ys]]);
        // Compare integer counts on a common denominator, including ties.
        const below = (a: number[], t: number) => a.filter((v) => v <= t).length;
        const gap = Math.max(...[...xs, ...ys].map((t) =>
          Math.abs(below(xs, t) * ys.length - below(ys, t) * xs.length)
        )) / (xs.length * ys.length);
        expect(call.evaluate().re).toBeCloseTo(gap, 14);
        expect(js.run!(xs, ys)).toBeCloseTo(gap, 14);
        expect(compile(call, { ...options, constantFold }).run!()).toBeCloseTo(gap, 14);
      }
    }
  });

  test('the range sees the parameter and the element sees the index', () => {
    const ce = program(`function prefixSums(x: list) {
      let prefix = j => sum([x[j] for j in 1..j])
      [prefix(x) for x in 1..3]
    }`);
    const call = ce.box(['prefixSums', ['List', 1, 2, 4]]);
    const expected = [1, 3, 7];
    expect([...call.evaluate().each()].map((v) => v.re)).toEqual(expected);
    for (const constantFold of [true, false])
      expect(compile(call, { ...options, constantFold }).run!()).toEqual(expected);
  });

  test('a helper reads the enclosing list through its own range index', () => {
    const ce = application('signal-processing', 'dwtStep');
    const call = ce.box(['dwtStep', ['List', 1, 3, 7, 2], ['List', 1, 2]]);
    const expected = [[7, 11], [-1, 12]];
    expect(
      [...call.evaluate().each()].map((row) => [...row.each()].map((x) => x.re))
    ).toEqual(expected);
    for (const constantFold of [true, false]) {
      const js = compile(call, { ...options, constantFold });
      expect(js.freeSymbols).toEqual([]);
      expect(js.run!()).toEqual(expected);
    }
  });

  test('a coefficient lookup captures the series even inside nested loops', () => {
    const ce = application('interpolation-quadrature', 'pade');
    const call = ce.box(['pade', ['List', 1, 1, 0.5], 1, 1]);
    const expected = [[1, 0.5], [1, -0.5]];
    expect(
      [...call.evaluate().each()].map((row) => [...row.each()].map((x) => x.re))
    ).toEqual(expected);
    for (const constantFold of [true, false])
      expect(compile(call, { ...options, constantFold }).run!()).toEqual(expected);
  });

  test('each endpoint gets its own slope estimate', () => {
    const ce = application('interpolation-quadrature', 'pchipSlopes');
    const call = ce.box([
      'pchipSlopes', ['Range', 0, 5], ['List', 0, 0, 1, 4, 4, 5],
    ]);
    const expected = [0, 0, 1.5, 0, 0, 1.5];
    expect([...call.evaluate().each()].map((x) => x.re)).toEqual(expected);
    for (const constantFold of [true, false])
      expect(compile(call, { ...options, constantFold }).run!()).toEqual(expected);
  });
});
