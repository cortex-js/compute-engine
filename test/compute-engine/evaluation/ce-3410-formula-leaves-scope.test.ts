import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

const I = (c: string) => `integrate(max(${c}, sin(x*w)), (x, 0, 1))`;

function run(source: string) {
  const ce = new ComputeEngine();
  return { ce, value: executeEpsil(ce, source).value as any };
}

describe('CE-3410: a symbolic formula takes the values of the scope it leaves', () => {
  test.each([
    ['an index', `[${I('m')} for m in [x + 1]][1]`, 1.5],
    // The integral of the larger of `x^2` and `sin(x)`.
    ['a local', `do { let p = x^2; ${I('p')} }`, 0.46903084],
    ['a stored local', `do { let k = x; let r = ${I('k')}; k = 7; r }`, 0.5],
    ['a parameter', `function f(a) { ${I('a')} }\nf(x)`, 0.5],
    [
      'a held argument',
      `hold function id(e) { e }\nfunction f(a) { id(${I('a')}) }\nf(x)`,
      0.5,
    ],
  ])('%s: the x that it holds is the variable of the integral', (_, src, n) => {
    const { ce, value } = run(src);
    expect(value.has(['a', 'k', 'm', 'p'])).toBe(false);
    ce.assign('x', 5);
    ce.assign('w', 1);
    expect(value.N().re).toBeCloseTo(n, 8);
  });

  test.each([
    ['an index', '[if u > 0 { D(m*x^2, x) } else {0} for m in [x]][1]', 75],
    [
      'a local',
      'function f(a) { let p = x^2; if u > 0 { D(p, x) } else {0} }\nf(1)',
      10,
    ],
    [
      'a stored local',
      'do { let k = x; let r = if u > 0 { D(k*x^2, x) } else {0}; k = 7; r }',
      75,
    ],
  ])('%s: a derivative is taken at the x of the value', (_, src, n) => {
    const { ce, value } = run(src);
    ce.assign('u', 1);
    const derivative = value.evaluate();
    ce.assign('x', 5);
    expect(derivative.N().re).toBeCloseTo(n, 10);
  });

  test.each([
    ['a local', `do { let k = 2; let r = ${I('k')}; k = 7; r }`],
    ['a parameter', `function f(k) { let r = ${I('k')}; k = 7; r }\nf(2)`],
    ['a list', `do { let k = 2; let r = [${I('k')}]; k = 7; r[1] }`],
  ])('%s: a stored integral keeps the value at the store', (_, src) => {
    const { ce, value } = run(src);
    ce.assign('w', 1);
    expect(value.N().re).toBeCloseTo(2, 8);
  });

  test.each([
    ['an index', `[${I('g(x)')} for g in [t => t + x]][1]`, 1],
    [
      'an index in a branch',
      '[if u > 0 { integrate(g(x), (x, 0, 1)) } else {0} for g in [t => t*x]][1]',
      1 / 3,
    ],
    [
      'a held derivative',
      'hold function id(e) { e }\nfunction f(g) { id(D(g(x)*x, x)) }\nf(t => t*x)',
      75,
    ],
    [
      'a held limit',
      'hold function id(e) { e }\nfunction f(g) { id(limit(g(x) + 1, x, 0)) }\nf(t => t + x)',
      1,
    ],
    // The function is called when `x` has no value: its `x` is the variable.
  ])('%s: the x in the value of a call is the variable', (_, src, n) => {
    const { ce, value } = run(src);
    ce.assign('u', 1);
    const result = value.evaluate();
    ce.assign('x', 5);
    ce.assign('w', 1);
    expect(result.N().re).toBeCloseTo(n, 8);
  });

  // As when the integral is computed at once: the integral of `x + x` is 1.
  test('the x that a local function writes is the variable', () => {
    const { ce, value } = run(`do { let g = t => t + x; ${I('g(x)')} }`);
    ce.assign('x', 5);
    ce.assign('w', 1);
    expect(value.N().re).toBeCloseTo(1, 8);
  });

  test.each([
    ['t^2', 'integrate(evaluate(x), (t, 0, 1))', 1 / 3],
    ['t^2', 'D(evaluate(x), t)', 4],
    ['t^2', 'limit(evaluate(x) + 1, t, 0)', 1],
    ['3', 'D(t^5, [t, x])', 240],
  ])('a renamed local x = %s keeps the request in %s', (local, f, n) => {
    const { ce, value } = run(
      `[if u > 0 { let x = ${local}; p + ${f} } else {0} for p in [x]][1]`
    );
    ce.assign('u', 1);
    const result = value.evaluate();
    ce.assign('x', 5);
    ce.assign('t', 2);
    expect(result.N().re).toBeCloseTo(n + 5, 8);
  });

  test('a stored limit keeps the value at the store', () => {
    const { value } = run(
      'do { let k = 2; let r = limit(max(k, sin(w/x)), x, 0); k = 7; r }'
    );
    expect(value.toString()).toBe('lim_(x -> 0) {max(2, sin(w / x))}');
  });

  test('a stored branch reads a parameter at the store', () => {
    const { value } = run(
      'function f(k) { let r = if u > 0 { k } else { 0 }; k = 7; r }\nf(2)'
    );
    expect(value.toString()).toBe('If(0 < u, {2}, {0})');
  });

  test('a stored function still reads the last value of a local', () => {
    const { value } = run('do { let k = 2; let g = x => k*x; k = 7; g(1) }');
    expect(value.re).toBe(7);
  });

  test('a formula in a hold argument reads the ordinary parameter when forced', () => {
    const { value } = run(
      'hold function id(e) { e }\nfunction f(p) { id(D(p, x)) }\nf(x^2)'
    );
    expect(value.json).toEqual(['Multiply', 2, 'x']);
  });
});

test('CE-3412: a sum index in the composite subscript of a derivative', () => {
  const ce = new ComputeEngine();
  const x = ['Subscript', 'x', ['Add', 'i', 1]] as const;
  const sum = ce.expr([
    'Sum',
    ['D', ['Multiply', 'i', [...x]], [...x]],
    ['Limits', 'i', 1, 2],
  ] as any);
  expect(sum.evaluate().re).toBe(3);
});
