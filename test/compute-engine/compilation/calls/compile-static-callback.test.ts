import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  ce.declare('inputN', 'integer');
  const { diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

const application = readFileSync(
  'test/epsil/applications/interpolation-quadrature.epsil',
  'utf8'
);

describe('JavaScript calls of known function arguments', () => {
  test.each([
    ['romberg(t => exp(t), 0.0, 1.0, 6)', Math.E - 1],
    ['romberg(t => t * exp(-t), 0.0, 2.0, 7)', 1 - 3 * Math.exp(-2)],
    ['richardson(t => exp(sin(t)), 1.0, 0.25, 6)', Math.exp(Math.sin(1)) * Math.cos(1)],
    ['tanhSinh(t => ln(t) / (1 + t), 1 / 16, 80, 40)', -(Math.PI ** 2) / 12],
    ['tanhSinh(t => sqrt(1 - t^2), 1 / 16, 80, 40)', Math.PI / 4],
  ] as const)('%s', (call, expected) => {
    const name = call.slice(0, call.indexOf('('));
    const start = application.indexOf(`function ${name}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    const source = application.slice(start, application.indexOf('\n}', start) + 2);
    const ce = program(`${source}\nfunction sample() { ${call} }`);
    const expression = ce.expr(['sample']);
    const value = compile(expression, { fallback: false }).run!();
    expect(value).toBeCloseTo(expression.evaluate().re, 12);
    expect(value).toBeCloseTo(expected, 12);
  });

  const invoke = 'function invoke(f,x) { f(x) }\n';

  test('distinguishes callbacks across forwarded calls and a shadowed name', () => {
    const ce = program(`function f(x) { x+100 }
${invoke}
wallis(x) = x^3 - 2*x - 5
function relay(g,x) { invoke(g,x) }
function sample(n:integer) {
  [relay(t=>t+1,n), relay(t=>2*t,n), relay(t=>t+1,n)]
}`);
    const js = compile(ce.expr(['sample', 'inputN']), { fallback: false });
    const named = compile(ce.expr(['relay', 'wallis', 'inputN']), { fallback: false });
    for (const n of [3, 5]) {
      expect(named.run!({ inputN: n } as never)).toBe(
        ce.expr(['relay', 'wallis', n]).evaluate().re
      );
      const reference = ce.expr(['sample', n]).evaluate();
      expect(js.run!({ inputN: n } as never)).toEqual(
        [...reference.each()].map((x) => x.re)
      );
    }
  });

  test('evaluates callback arguments once in order, including unused ones', () => {
    const ce = program(`function pair(f,g,n:integer) {
  let k=n
  let z=f(do {k=k+1;k}, do {k=k+2;k})
  let u=g(do {k=k+1;k}, do {k=k+2;k})
  [z,u,k]
}
function sample(n:integer) { pair((a,b)=>10*a+b,(a,b)=>a+a,n) }`);
    const expression = ce.expr(['sample', 3]);
    const reference = [...expression.evaluate().each()].map((x) => x.re);
    expect(reference).toEqual([46, 14, 9]);
    expect(compile(expression, { fallback: false }).run!()).toEqual(reference);
  });

  test('a function passed by its name at the root and in a user function', () => {
    const ce = program(invoke + `function plusOne(x) { x+1 }
function capture(n:integer) { invoke(plusOne,n) }`);
    const expression = ce.expr(['List', ['invoke', 'plusOne', 2], ['capture', 3]]);
    expect(compile(expression, { fallback: false }).run!()).toEqual([3, 4]);
  });

  const ode = readFileSync('test/epsil/applications/ode-solvers.epsil', 'utf8');
  const part = (from: string, to: string) =>
    ode.slice(ode.indexOf(from), ode.indexOf(to));
  const solverSource =
    part('type tableau', 'const explicitMethods') +
    part('function stages', 'let orders') +
    part('type direction', '// --- The pendulum');

  test('solveIVP can replace the derivative list returned by lotka', () => {
    const ce = program(
      solverSource + part('lotka(t, z) =', 'let lv') +
      'function update(f,t,y) { let fy=f(t,y); fy=f(t,fy); fy }'
    );
    const y = ['List', 10, 5] as const;
    const call = ce.expr(['update', 'lotka', 'inputN', y]);
    const value = compile(call, { fallback: false }).run!({ inputN: 0 } as never);
    const reference = ce.expr(['update', 'lotka', 0, y]).evaluate();
    expect(value).toEqual([...reference.each()].map((x) => x.re));
    expect(value).toEqual([1172.5, -1330]);

    // Even with no events the solver lowers the call of the event field.
    const solver = ce.expr([
      'solveIVP', 'lotka', 0, y, 15, 1e-6, 1e-9, ['List'], 5000,
    ]);
    expect(() => compile(solver, { fallback: false })).toThrow(/Apply.*Field/);
  });

  test('the three ODE models capture only their own constants', () => {
    const ce = program(
      solverSource +
      part('const gravity', 'checkNear("g/L') +
      part('pendulum(t, y) =', 'let swing') +
      part('const sigma', 'let lz') +
      part('const betaS', 'let epidemic') +
      'function derivative(f,t,y) { f(t,y) }'
    );
    for (const [model, state, constants, expected] of [
      ['lorenz', [1, 1, 1], ['sigma', 'rho', 'betaL'], [0, 26, -5/3]],
      ['sir', [0.999, 0.001], ['betaS', 'gammaS'], [-0.0002997, 0.0001997]],
      ['pendulum', [1, 0], ['w2'], [0, -6.54 * Math.sin(1)]],
    ] as const) {
      const y = ['List', ...state] as const;
      const symbolDeps = new Set<string>();
      const expr = ce.expr(['derivative', model, 'inputN', y]);
      const js = compile(expr, { fallback: false, symbolDeps });
      expect(symbolDeps).toEqual(new Set(['derivative', model, ...constants]));
      const actual = js.run!({ inputN: 0 } as never) as number[];
      const reference = [...ce.expr(['derivative', model, 0, y]).evaluate().each()];
      expect(actual).toHaveLength(expected.length);
      expect(reference).toHaveLength(expected.length);
      reference.forEach((x, i) => {
        expect(actual[i]).toBeCloseTo(x.N().re, 13);
        expect(actual[i]).toBeCloseTo(expected[i], 13);
      });
      const solver = ce.expr([
        'solveIVP', model, 0, y, 1.5, 1e-6, 1e-9, ['List'], 5000,
      ]);
      expect(() => compile(solver, { fallback: false })).toThrow(/Apply.*Field/);
    }
  });

  test('the chemistry RK4 callback captures both rate constants', () => {
    const source = readFileSync('test/epsil/applications/chemistry.epsil', 'utf8');
    const ce = program(source.slice(source.indexOf('const k1 ='), source.indexOf('let yEnd =')));
    const callback = ce.expr('consecutive').evaluate();
    const call = ce.expr(['rk4', callback, ['List', 1, 0, 0], 0, 3, 150]);
    const symbolDeps = new Set<string>();
    const js = compile(call, { fallback: false, symbolDeps });
    const result = js.run!() as number[];
    expect(symbolDeps).toEqual(new Set(['rk4', 'k1', 'k2']));
    expect(result).toHaveLength(3);
    const reference = [...call.evaluate().each()];
    expect(reference).toHaveLength(3);
    reference.forEach((x, i) => expect(result[i]).toBeCloseTo(x.re, 13));
    const a = Math.exp(-1.5);
    const b = (0.5 / (0.2 - 0.5)) * (a - Math.exp(-0.6));
    [a, b, 1 - a - b].forEach((x, i) => expect(result[i]).toBeCloseTo(x, 8));
  });

  test('forwarded callbacks keep their lexical constants across specializations', () => {
    const ce = program(`const gain=2
const other=5
scaleBy(x)=x*gain
scaleTwo(x)=x*other
function invoke(f,gain) { f(gain) }
function relay(h,n) { invoke(h,n) }
function inline(n) { relay(x=>x+gain,n) }`);
    const calls = (n: number | string) => ce.expr(['List',
      ['relay', 'scaleBy', n], ['relay', 'scaleTwo', n],
      ['inline', n], ['relay', 'scaleBy', n],
    ]);
    const symbolDeps = new Set<string>();
    const js = compile(calls('inputN'), { fallback: false, symbolDeps });
    expect(symbolDeps).toEqual(new Set([
      'invoke', 'relay', 'inline', 'scaleBy', 'scaleTwo', 'gain', 'other',
    ]));
    for (const n of [3, 7]) {
      const result = js.run!({ inputN: n } as never);
      expect(result).toEqual([2*n, 5*n, n+2, 2*n]);
      expect(result).toEqual([...calls(n).evaluate().each()].map((x) => x.re));
    }
  });

  test('a callback reads the current value of a program variable', () => {
    const ce = program(invoke + 'let gain=2\nscaleBy(x)=x*gain');
    const expr = ce.expr(['invoke', 'scaleBy', 'inputN']);
    const symbolDeps = new Set<string>();
    const js = compile(expr, { fallback: false, symbolDeps });
    expect(js.run!({ inputN: 3 } as never)).toBe(6);
    expect(symbolDeps).toEqual(new Set(['invoke', 'scaleBy', 'gain']));
    executeEpsil(ce, 'gain = 9');
    expect(
      compile(expr, { fallback: false }).run!({ inputN: 3 } as never)
    ).toBe(27);
  });

  test('a callback that reads a name with no number is NaN, as a direct call', () => {
    const ce = program(invoke + 'const gain=unknownZ+1\nscaleBy(x)=x*gain');
    for (const call of [['invoke', 'scaleBy', 'inputN'], ['scaleBy', 'inputN']])
      expect(
        compile(ce.expr(call as never), { fallback: false }).run!({
          inputN: 3,
        } as never)
      ).toBeNaN();
  });

  test('a callback that reads a complex infinity declines', () => {
    const ce = program(invoke + 'const gain=1/0\nscaleBy(x)=x*gain');
    expect(() =>
      compile(ce.expr(['invoke', 'scaleBy', 'inputN']), { fallback: false })
    ).toThrow(/infinite part/);
  });

  // The option makes the name an input in the body of a function that the
  // expression names and does not call.
  test.each([
    ['a callback', ['invoke', 'scaleBy', 3], 15],
    ['Map', ['Sum', ['Map', 'scaleBy', ['List', 1, 2, 3]]], 30],
  ])('the option symbolic applies to a function given to %s', (_, e, value) => {
    const ce = program(invoke + 'let gain=2\nfunction scaleBy(x) { x*gain }');
    const js = compile(ce.expr(e as never), {
      fallback: false,
      symbolic: ['gain'],
    });
    expect(js.run!({ gain: 5 } as never)).toBe(value);
  });

  test('a host input or another constant of the same name cannot replace a capture', () => {
    const ce = program(invoke + 'const gain=2\nscaleBy(x)=x*gain');
    const expr = ce.expr(['invoke', 'scaleBy', 3]);
    expect(compile(expr, { fallback: false }).run!()).toBe(6);
    expect(() => compile(expr, { fallback: false, symbolic: ['gain'] })).toThrow(/is a constant/);
    expect(() => compile(expr, {
      fallback: false, vars: { gain: 'gain' }, hideValues: ['gain'],
    })).toThrow(/gain/);
    ce.pushScope();
    try {
      ce.declare('gain', { value: 8, isConstant: true });
      expect(() => compile(expr, { fallback: false })).toThrow(/a capture/);
    } finally {
      ce.popScope();
    }
  });

  test('a local constant belongs to one activation', () => {
    const ce = program(invoke + `const gain=2
function sample(n) { const gain=n; invoke(x=>x*gain,3) }`);
    expect(ce.expr(['sample', 7]).evaluate().re).toBe(21);
    const js = compile(ce.expr(['sample', 'inputN']), { fallback: false });
    for (const n of [7, 8]) expect(js.run!({ inputN: n } as never)).toBe(3 * n);
  });

  test('capturing a constant preserves argument effects', () => {
    const ce = program(invoke + `const gain=2
function sample(n:integer) {
  let k=n
  let a=invoke(x=>gain*x+x,do {k=k+1;k})
  [a,k]
}`);
    const expr = ce.expr(['sample', 'inputN']);
    const js = compile(expr, { fallback: false });
    const reference = ce.expr(['sample', 2]).evaluate();
    expect([...reference.each()].map((x) => x.re)).toEqual([9, 3]);
    expect(js.run!({ inputN: 2 } as never)).toEqual([9, 3]);
  });

  test.each([
    ['1..3', /list local written whole/],
    ['(1,2)', /list<integer\^2>.*written to a tuple local/],
  ] as const)('a callback returning %s does not prove a list', (body, message) => {
    const ce = program(`function step(f,x) { let a=f(x); a=[3,4]; a }
function entry(q) { step(x=>${body},q) }`);
    expect(() => compile(ce.expr(['entry', 'inputN']), { fallback: false }))
      .toThrow(message);
  });

  test.each([
    ['1', [3/32, 1/8, 3/32]],
    ['t', [5/128, 1/16, 7/128]],
    ['pi^2 * sin(pi * t)', [Math.SQRT1_2, 1, Math.SQRT1_2]],
  ] as const)('fem1d with load %s', (load, expected) => {
    const source = readFileSync('test/epsil/applications/pde-and-structures.epsil', 'utf8');
    const start = source.indexOf('function fem1d(');
    const fem = source.slice(start, source.indexOf('\n}', start) + 2);
    const ce = program(`${fem}
function sample(n:integer) { fem1d(t => ${load}, n) }`);
    const js = compile(ce.expr(['sample', 'inputN']), { fallback: false });
    const values = js.run!({ inputN: 4 } as never) as number[];
    const reference = [...ce.expr(['sample', 4]).evaluate().each()];
    expect(values).toHaveLength(expected.length);
    values.forEach((x, i) => {
      expect(x).toBeCloseTo(reference[i].N().re, 12);
      expect(x).toBeCloseTo(expected[i], 12);
    });
  });

  test('polyfit solves the normal equations from two matrix products', () => {
    const start = application.indexOf('function polyfit(');
    const source = application.slice(start, application.indexOf('\n}', start) + 2);
    const ce = program(source);
    const call = ce.expr(['polyfit', ['Range', 0, 5], ['List', 1, 2, 2, 4, 5, 8], 2]);
    const values = compile(call, { fallback: false }).run!() as number[];
    const reference = [...call.evaluate().each()];
    expect(values).toHaveLength(3);
    [17/14, 9/140, 1/4].forEach((x, i) => {
      expect(values[i]).toBeCloseTo(reference[i].N().re, 12);
      expect(values[i]).toBeCloseTo(x, 12);
    });
  });

  // The order is a quotient of two errors near the rounding of a double: at
  // machine precision the interpreter gives 3.998376278037401 and
  // 4.790027385722385 (`docs/COMPILATION-MODEL.md`, "Allowed differences").
  test('the order of a solver that calls a named derivative (CE-3252)', () => {
    const source = readFileSync('test/epsil/applications/ode-solvers.epsil', 'utf8');
    const ce = program(
      source.slice(source.indexOf('type tableau'), source.indexOf('const explicitMethods')) +
      source.slice(source.indexOf('function stages'), source.indexOf('let orders'))
    );
    for (const name of ['rk4', 'dopri']) {
      const call = ce.function('observedOrder', [ce.expr(name).evaluate(), ce.expr(16)]);
      const value = compile(call, { fallback: false }).run!();
      expect(value).toBeCloseTo(call.evaluate().N().re, 3);
    }
  });

  test('preserves a named callback’s declared result constraint', () => {
    const ce = program(invoke + `function half(x) -> integer { x / 2 }
function sample(n:integer) { invoke(half,n) }`);
    expect(ce.expr(['sample', 3]).evaluate().isValid).toBe(false);
    expect(() => compile(ce.expr(['invoke', 'half', 'inputN']), { fallback: false }))
      .toThrow(/a body of `half` that is not `integer`/);
  });

  test.each([
    'invoke(if n>1 {t=>t+1} else {t=>t*2},n)',
    'invoke((a,b)=>a+b,n)',
  ])('declines %s', (call) => {
    const ce = program(invoke + `function sample(n:integer) { ${call} }`);
    expect(() => compile(ce.expr(['sample', 'inputN']), { fallback: false }))
      .toThrow(/function|arity/);
  });
});

describe('N of a product with a function parameter (CE-3375)', () => {
  const scaled = 'function scaled(f,a,d:integer) { N(a * f(a), d) }\n';

  test.each([
    ['t=>1/(1+t)', 0.75],
    ['t=>t^2', 27],
    ['t=>sqrt(1+t)', 6],
  ] as const)('a callback that gives a number: %s', (callback, expected) => {
    const ce = program(scaled + `function sample(n:integer) { scaled(${callback},n,40) }`);
    const js = compile(ce.expr(['sample', 'inputN']), { fallback: false });
    const value = js.run!({ inputN: 3 } as never);
    expect(value).toBeCloseTo(ce.expr(['sample', 3]).evaluate().re, 12);
    expect(value).toBeCloseTo(expected, 12);
  });

  test.each([
    ['t=>[t,1]', [81, 9]],
    ['t=>(t,1)', [81, 9]],
    ['t=>[sqrt(t-5),1]', [18, 9]],
  ] as const)('a callback that gives a list or a tuple: %s', (callback, expected) => {
    const ce = program(scaled + `function sample(n:integer) { scaled(${callback},n,40) }`);
    const js = compile(ce.expr(['sample', 'inputN']), { fallback: false });
    const reference = ce.expr(['sample', 9]).evaluate();
    expect([...reference.each()].map((x) => x.re)).toEqual(expected);
    expect(js.run!({ inputN: 9 } as never)).toEqual(expected);
  });

  test('an insufficient precision declines', () => {
    const ce = program(scaled + 'function sample(n:integer) { scaled(t=>1/(1+t),n,4) }');
    expect(() => compile(ce.expr(['sample', 'inputN']), { fallback: false }))
      .toThrow(/precision/);
  });
});

describe('literal precision at N', () => {
  const digits = 'function digits(x,d:integer) { N(x,d) }\n';

  const scaled = 'function scaled(f,h,d:integer) { N(h*f(h),d) }\n';

  test('a known callback settles a product to a scalar', () => {
    const ce = program(scaled + 'function sample() { scaled(t=>t+1,2,40) }');
    const expression = ce.expr(['sample']);
    expect(expression.evaluate().re).toBe(6);
    const js = compile(expression, { fallback: false, constantFold: false });
    expect(js.run!()).toBe(6);
  });

  test.each(['[t,t+1]', '(t,t+1)'])('keeps the shape of %s', (result) => {
    const ce = program(scaled +
      `function sample(n:integer) { scaled(t=>${result},n,40) }`);
    const js = compile(ce.expr(['sample', 'inputN']), { fallback: false });
    const reference = ce.expr(['sample', 2]).evaluate();
    expect([...reference.each()].map((x) => x.re)).toEqual([4, 6]);
    expect(js.run!({ inputN: 2 } as never)).toEqual([4, 6]);
  });

  test.each([
    ['scaled(t=>t+1,2,n)', /precision/],
    ['scaled(t=>t+1,2,14)', /precision/],
    ['scaled(t=>"bad",2,40)', /Multiply.*string/],
    ['scaled(t=>true,2,40)', /Multiply.*boolean/],
    ['scaled(t=>[t,"bad"],2,40)', /Multiply.*record/],
    ['scaled(t=>[1,2,3],[1,2],40)', /different lengths or ranks/],
    ['scaled(t=>[[1],[1,2]],2,40)', /Multiply.*record/],
    ['scaled(t=>sqrt(-1),2,40)', /union without a proven real/],
  ] as const)('declines %s', (body, reason) => {
    const ce = program(scaled + `function sample(n:integer) { ${body} }`);
    expect(() => compile(ce.expr(['sample', 'inputN']), { fallback: false }))
      .toThrow(reason);
  });

  test('a field of a union needs a settled representation at the call', () => {
    const ce = program(`type result = tuple<value: real | list<real>>
function read(r:result) { N(r.value,40) }
function known(n:integer) { read(result(n)) }
function mixed(n:integer) { read(if n>0 { result(n) } else { result([1,2]) }) }`);
    const js = compile(ce.expr(['known', 'inputN']), { fallback: false });
    expect(js.run!({ inputN: 2 } as never)).toBe(ce.expr(['known', 2]).evaluate().re);
    expect(() => compile(ce.expr(['mixed', 'inputN']), { fallback: false }))
      .toThrow(/field .* of a union type/);
  });

  test('the product inside N increments a local exactly once', () => {
    const ce = program(`function once(n) {
  let k=n
  let a=N(do { k=k+1; k } * (n+1),40)
  [a,k]
}`);
    const expression = ce.expr(['once', 'inputN']);
    const js = compile(expression, { fallback: false });
    const reference = ce.expr(['once', 2]).evaluate();
    expect([...reference.each()].map((x) => x.re)).toEqual([9, 3]);
    expect(js.run!({ inputN: 2 } as never)).toEqual([9, 3]);
    for (const to of ['interval-js', 'glsl'] as const)
      expect(() => compile(expression, { to, fallback: false }))
        .toThrow(/`N` of a value of type/);
    // The bigint mode reads the parameter of no declared type as an
    // integer, and declines `N`.
    expect(() => compile(expression, { mode: 'bigint', fallback: false }))
      .toThrow(/`N` of a value of type/);
  });

  test('keeps the actual argument for other reads of the parameter', () => {
    const ce = program(`function rounded(x,d:integer) { N(x,d)+d }
function sample() { [rounded(1/3,15),rounded(1/3,40)] }`);
    const expression = ce.expr(['sample']);
    const values = compile(expression, { fallback: false }).run!() as number[];
    [...expression.evaluate().each()].forEach((x, i) =>
      expect(values[i]).toBeCloseTo(x.re, 12)
    );
  });

  test.each([
    'digits(1/3,n)',
    '[digits(1/3,40),digits(1/3,n)]',
    '[digits(1/3,40),digits(1/3,14)]',
    '[digits(1/3,14),digits(1/3,40)]',
  ])('declines %s', (body) => {
    const ce = program(digits + `function sample(n:integer) { ${body} }`);
    expect(() => compile(ce.expr(['sample', 'inputN']), { fallback: false }))
      .toThrow(/precision/);
  });

  test('checks a recursive call preceding the precision read', () => {
    const ce = program(`function recur(n:integer,d:integer) -> real {
  if n>0 { recur(n-1,4) } else { N(1/3,d) }
}`);
    expect(() => compile(ce.expr(['recur', 'inputN', 40]), { fallback: false }))
      .toThrow(/precision/);
  });
});
