import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

function run(source: string) {
  const ce = new ComputeEngine();
  return { ce, value: executeEpsil(ce, source).value as any };
}

const printed = (source: string) => run(source).value.toString();

const branch = (formula: string) => `if u > 0 { ${formula} } else { 0 }`;

/** The value of `source` with `u`, then the others, assigned. */
function later(source: string, values: Record<string, number> = {}) {
  const { ce, value } = run(source);
  ce.assign('u', 1);
  const result = value.evaluate();
  for (const [name, x] of Object.entries(values)) ce.assign(name, x);
  return result.N();
}

const I = (c: string) => `integrate(max(${c}, sin(x*w)), (x, 0, 1))`;

describe('CE-3474: an unsolved equation takes the values of its scope', () => {
  test.each([
    [
      'a parameter',
      'function f(a) { solve(cos(x) == a*x, x) }\n(f(1), f(2))',
      '(Solve(cos(x) == x, x), Solve(cos(x) == 2x, x))',
    ],
    [
      'NSolve',
      'function f(a) { NSolve(cos(x) == a*x, x) }\nf(2)',
      'NSolve(cos(x) == 2x, x)',
    ],
    ['a local', 'do { let k = 3; solve(h(x) == k, x) }', 'Solve(h(x) == 3, x)'],
    [
      'a stored local',
      'do { let k = 2; let r = solve(h(x) == k, x); k = 7; r }',
      'Solve(h(x) == 2, x)',
    ],
    [
      'an index',
      '[solve(h(x) == m, x) for m in [1, 2]]',
      '[Solve(h(x) == 1, x),Solve(h(x) == 2, x)]',
    ],
    [
      'a held argument',
      'hold function id(e) { e }\nfunction f(p) { id(solve(h(x) == p, x)) }\nf(4)',
      'Solve(h(x) == 4, x)',
    ],
    [
      'a held argument with a solution',
      'hold function id(e) { let p = 100; e }\nfunction f(p) { id(solve(x^2 == p, x)) }\nf(4)',
      '[2,-2]',
    ],
    [
      'an argument with the name of the unknown',
      'function f(a) { solve(h(x) == a, x) }\nf(x + 1)',
      'Solve(h(x) == x + 1, x)',
    ],
    [
      'an argument with the names of two unknowns',
      'function f(a) { solve([h(x) + y == a, x - y == 1], [x, y]) }\nf(x*y)',
      'Solve([y + h(x) == x * y,x - y == 1], x, y)',
    ],
    // The `a` of `g` is the global.
    [
      'a global with the name of a parameter of the caller',
      'function g(n) { solve(h(x) == a, x) }\nfunction f(a) { g(a) }\nf(3)',
      'Solve(h(x) == a, x)',
    ],
    [
      'the same in a branch',
      `function g(n) { ${branch('solve(x^2 == a, x)')} }\nfunction f(a) { g(a) }\nf(3)`,
      'If(0 < u, {Solve(x^2 == a, x)}, {0})',
    ],
    [
      'a domain',
      `function f(a) { ${branch('Solve(x^2 == 4, Element(x, 0..a))')} }\nf(3)`,
      'If(0 < u, {Solve(x^2 == 4, Element(x, 0..3))}, {0})',
    ],
    [
      'a Jacobian',
      `function f(a) { ${branch('JacobianMatrix([a*x, y], [x, y])')} }\nf(2)`,
      'If(0 < u, {JacobianMatrix([2x,y], [x,y])}, {0})',
    ],
  ])('%s', (_, source, expected) => {
    expect(printed(source)).toBe(expected);
  });

  test.each([
    [
      'a parameter that holds the equation',
      `function f(eq) { ${branch('solve(eq, x)')} }\nf(x^2 - 4)`,
      '[2,-2]',
    ],
    [
      'a local that holds the equation',
      `do { let eq = x^2 - 4; ${branch('solve(eq, x)')} }`,
      '[2,-2]',
    ],
    [
      'a parameter that holds a system',
      `function f(eq) { ${branch('solve(eq, [x, y])')} }\nf([x + y == 3, x - y == 1])`,
      '[(2, 1)]',
    ],
    [
      'a domain condition, with a parameter named like the unknown',
      `function f(x) { ${branch('Solve(x^2 == 4, Element(x, RealNumbers, x > 0))')} }\nf(3)`,
      '[2]',
    ],
    [
      'a parameter in a domain condition',
      `function f(a) { ${branch('Solve(t^2 == 4, Element(t, RealNumbers, t > a))')} }\nf(0)`,
      '[2]',
    ],
    [
      'an inserted unknown restricted to positive roots',
      `function f(a) { ${branch('Solve(x^2 == a, Element(x, RealNumbers, x > 0))')} }\nf(x)`,
      '[1]',
    ],
    [
      'a nested derivative in the unknown',
      `function f(a) { ${branch('solve(D(x^3, x) == a, x)')} }\nf(3*x^2)`,
      '[ArbitraryConstant(1)]',
    ],
    [
      'a domain condition next to a name that supplies the equation',
      `let eq = x^2 - 4\nfunction f(x) { ${branch('Solve(eq, Element(x, RealNumbers, x > 0))')} }\nf(3)`,
      '[2]',
    ],
  ])('%s', (_, source, expected) => {
    expect(later(source).toString()).toBe(expected);
  });

  test('the index of a sum', () => {
    const { value } = run('sum(solve(h(x) == m, x)[1], (m, 0, 2))');
    expect(value.has('m')).toBe(false);
    expect(value.nops).toBe(3);
  });

  test('an unknown with the name of a parameter is not replaced', () => {
    const source = `function f(x) { ${branch('solve(x^2 == 4, x)')} }\nf(3)`;
    expect(later(source).json).toEqual(['List', 2, -2]);
  });
});

describe('CE-3478: a subscript reads the index of the sum around a formula', () => {
  test.each([
    ['\\int_0^1 x y_i dx', '1/2 * "y_1" + 1/2 * "y_2"'],
    ['\\int x y_i dx', '1/2 * "y_1" * x^2 + 1/2 * "y_2" * x^2'],
    ['\\frac{d}{dx} (x y_i)', '"y_1" + "y_2"'],
    ['\\lim_{x\\to 0} (x + y_i)', '"y_1" + "y_2"'],
    ['\\frac{\\partial}{\\partial x_i} (x_i y_i)', '"y_1" + "y_2"'],
  ])('%s', async (term, expected) => {
    const sum = new ComputeEngine().parse(`\\sum_{i=1}^{2} ${term}`);
    expect(sum.evaluate().toString()).toBe(expected);
    expect((await sum.evaluateAsync()).toString()).toBe(expected);
  });
});

describe('CE-3482: a formula with a pending request takes the values', () => {
  test.each([
    [
      'a symbolic order',
      `function f(a, n) { ${branch('D(a*x^5, [x, n])')} }\nf(2, 3)`,
      120,
    ],
    [
      'the variable is a parameter',
      `function f(x, n) { ${branch('D(x^5, [x, n])')} }\nf(2, 3)`,
      240,
    ],
    [
      'the argument holds the variable',
      `function f(a, n) { ${branch('D(a*x^5, [x, n])')} }\nf(x, 3)`,
      120,
    ],
    [
      'an inner derivative',
      `function f(a, n) { ${branch('D(D(a*x^5, x), [x, n])')} }\nf(2, 2)`,
      120,
    ],
    [
      'a variable that a request supplies',
      `function f(a, v) { ${branch('D(a*x^5, evaluate(v))')} }\nf(2, x)`,
      10,
    ],
    [
      'an integral',
      `function f(a, b) { ${branch('integrate(max(a, evaluate(b)*sin(x)), (x, 0, 1))')} }\nf(4, 3)`,
      4,
    ],
    ['a sum', `sum(${branch('D(m*x^5, [x, m])')}, (m, 1, 2))`, 45],
    [
      'a comprehension',
      `[${branch('D(m*x^5, [x, m])')} for m in [1, 2]][2]`,
      40,
    ],
    [
      'a stored local',
      `do { let k = 2; let n = 3; let r = ${branch('D(k*x^5, [x, n])')}; k = 7; n = 1; r }`,
      120,
    ],
    [
      'a called parameter',
      // The `x` that is left in the value of `g(x)` is the variable: `3x^2`.
      `function f(g, n) { ${branch('D(g(x)*x, [x, n])')} }\nf(t => t*x, 1)`,
      3,
    ],
  ])('%s', (_, source, expected) => {
    expect(later(source, { x: 1 }).re).toBeCloseTo(expected, 8);
  });

  // The request supplies a formula in the written variable, so the variable
  // cannot be renamed apart from the first argument.
  test('a request that supplies a part of the formula', () => {
    const source = `function f(a, b, n) { ${branch('D(a*evaluate(b), [x, n])')} }\nf(x, x^3, 1)`;
    expect(later(source, { x: 2 }).re).toBeCloseTo(32, 8);
  });

  test('a bound that holds the variable', () => {
    const source = `function f(a, b) { ${branch('integrate(a*evaluate(b)*x, (x, 0, x))')} }\nf(x, 2)`;
    expect(later(source, { x: 2 }).re).toBeCloseTo(16 / 3, 8);
  });

  test.each([
    ['D(a*D(x^5, x), [x, n])', 400],
    ['D(a*D(x^5, [x, 2]), [x, n])', 640],
    ['D(a*integrate(x^2, x), [x, n])', 32 / 3],
    ['D(a*integrate(x^2, (x, 0, x)), [x, n])', 32 / 3],
  ])(
    'an inserted variable in the nested formula of %s',
    (formula, expected) => {
      const source = `function f(a, n) { ${branch(formula)} }\nf(x, 1)`;
      expect(later(source, { x: 2 }).re).toBeCloseTo(expected, 8);
    }
  );

  test('the unknown of a nested solver is not a parameter', () => {
    const source = `function f(x, n) { ${branch('D(solve(x^2 == t, x)[1], [t, n])')} }\nf(3, 1)`;
    expect(printed(source)).toBe(
      'If(0 < u, {D(At(Solve(x^2 == t, x), 1), t)}, {0})'
    );
  });

  test('a symbol with the name of an internal placeholder', () => {
    const source = `function f(a) { ${branch('D(a*KeptFormulaPart0*x*evaluate(2), x)')} }\nf(7)`;
    expect(later(source).toString()).toBe('14 * "KeptFormulaPart0"');
  });

  test('a global with the name of a parameter of the caller stays', () => {
    const value = later(
      `function g(n) { ${branch('D(y*x^5, [x, n])')} }\nfunction f(y) { g(y) }\nf(3)`
    );
    expect(value.toString()).toBe('60y * x^2');
  });
});

describe('CE-3484: a formula that is one local', () => {
  test.each([
    ['integrate(p, (x, 0, 1))', '1/3'],
    ['limit(p, x, 3)', '9'],
    ['series(p, x, 0, 2)', 'x^2'],
    ['D(p, [x, 0])', 'x^2'],
  ])('%s uses the stored local', (formula, expected) => {
    expect(printed(`do { let p = x^2; ${formula} }`)).toBe(expected);
  });

  test('in a branch that is not decided', () => {
    const source = `function f(a) { let p = max(x, sin(x*w)); ${branch('integrate(p, (x, 0, 1))')} }\nf(2)`;
    expect(run(source).value.has('p')).toBe(false);
    expect(later(source, { x: 5, w: 1 }).re).toBeCloseTo(0.5, 8);
  });

  test('a name that HoldValues keeps stays a name', () => {
    expect(printed('do { let y = 3; HoldValues(y, y) }')).toBe('y');
  });
});

describe('CE-3476: an assignment in a loop stores the loop variable', () => {
  test.each([
    ['a for loop', `for m in [1, 2] { r = [...r, ${I('m')}] }`],
    [
      'a nested loop',
      `for m in [1, 2] { for n in [0] { r = [...r, ${I('m + n')}] } }`,
    ],
  ])('%s', (_, loop) => {
    const { ce, value } = run(`let r = []\n${loop}\nr`);
    ce.assign('w', 1);
    expect(value.ops.map((x: any) => Math.round(x.N().re * 1e6) / 1e6)).toEqual(
      [1, 2]
    );
  });

  test('a branch that is not decided', () => {
    expect(
      printed(`let r = []\nfor m in [1, 2] { r = [...r, ${branch('m')}] }\nr`)
    ).toBe('[If(0 < u, {1}, {0}),If(0 < u, {2}, {0})]');
  });
});

// The function is called when `x` has no value: an `x` in its value is the variable.
describe('CE-3486: a function passed as an argument is called in the formula', () => {
  test.each([
    [I('g(x)'), 1],
    ['integrate(g(x), (x, 0, 1))', 1],
    ['integrate(g(x), x)', 25],
    ['D(g(x)*x, x)', 20],
    ['limit(g(x) + 1, x, 0)', 1],
  ])('%s', (formula, expected) => {
    const source = `function f(g) { ${formula} }\nf(t => t + x)`;
    expect(later(source, { x: 5, w: 1 }).re).toBeCloseTo(expected, 8);
  });

  test('a function called by its name is read by name', () => {
    expect(printed('let g = a => a*x^2\nD(g(2), x)')).toBe('4x');
  });
});

describe('CE-3488: the variable binds a spliced argument in a delayed branch', () => {
  test.each([
    ['D(a*sin(x), x)', Math.sin(5) + 5 * Math.cos(5)],
    ['D(D(a*x^3, x), x)', 300],
    ['integrate(a*x, x)', 125 / 3],
  ])('%s', (formula, expected) => {
    const source = `function f(a) { ${branch(formula)} }\nf(x)`;
    expect(later(source, { x: 5 }).re).toBeCloseTo(expected, 8);
  });

  test('a series', () => {
    const value = later(
      `function f(a) { ${branch('series(a*sin(x), x, 0, 3)')} }\nf(x)`
    );
    expect(value.has('x_1')).toBe(false);
  });

  test('under a function literal that is renamed too', () => {
    const source = `function f(a) { ${branch('(x => D(a*x^3, x))(2)')} }\nf(x)`;
    expect(later(source, { x: 5 }).re).toBeCloseTo(32, 8);
  });
});
