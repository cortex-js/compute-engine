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

  test('an explicit argument cannot authorize a captured name in the same program', () => {
    const ce = program(invoke + `function plusOne(x) { x+1 }
function capture(n:integer) { invoke(plusOne,n) }`);
    const expression = ce.expr(['List', ['invoke', 'plusOne', 2], ['capture', 3]]);
    expect(() => compile(expression, { fallback: false })).toThrow(/captured function/);
  });

  test('keeps captured ODE callbacks interpreted (CE-3252)', () => {
    const source = readFileSync('test/epsil/applications/ode-solvers.epsil', 'utf8');
    const ce = program(
      source.slice(source.indexOf('type tableau'), source.indexOf('const explicitMethods')) +
      source.slice(source.indexOf('function stages'), source.indexOf('let orders'))
    );
    for (const name of ['rk4', 'dopri']) {
      const call = ce.function('observedOrder', [ce.expr(name).evaluate(), ce.expr(16)]);
      expect(() => compile(call, { fallback: false })).toThrow(/captured function/);
    }
  });

  test('preserves a named callback’s declared result constraint', () => {
    const ce = program(invoke + `function half(x) -> integer { x / 2 }
function sample(n:integer) { invoke(half,n) }`);
    expect(ce.expr(['sample', 3]).evaluate().isValid).toBe(false);
    expect(() => compile(ce.expr(['invoke', 'half', 'inputN']), { fallback: false }))
      .toThrow(/unannotated/);
  });

  test.each([
    'invoke(t=>t+n,3)',
    'invoke(if n>1 {t=>t+1} else {t=>t*2},n)',
    'invoke((a,b)=>a+b,n)',
  ])('declines %s', (call) => {
    const ce = program(invoke + `function sample(n:integer) { ${call} }`);
    expect(() => compile(ce.expr(['sample', 'inputN']), { fallback: false }))
      .toThrow(/function|arity/);
  });
});

describe('literal precision at N', () => {
  const digits = 'function digits(x,d:integer) { N(x,d) }\n';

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
