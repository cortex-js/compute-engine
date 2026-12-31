import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';

// docs/SCOPING-MODEL.md, "Operators that expect a function". A function is an
// ordinary argument, with parameters of its own. A named variable is that name
// everywhere in the formula, also in the formulas that it reads; the formula is
// evaluated with no value for it, and a function that it calls runs as usual.

type Case = [source: string, value: string];

function valueOf(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.toString();
}

const check = (cases: Case[]) =>
  it.each(cases)('%s gives %s', (source, value) => {
    expect(valueOf(source)).toBe(value);
  });

describe('A named variable is that name in the formulas that are read', () => {
  check([
    ['let G = x^2\nD(G, x)', '2x'],
    ['let G = x^2\nD(3*G, x)', '6x'],
    ['let G = x^2\nintegrate(G, (x, 0, 1))', '1/3'],
    ['let G = x^2\nlimit(G, x, 3)', '9'],
    ['let G = x^2\nlimit(2*G, x, 3)', '18'],
    ['let G = exp(x)\nseries(G, x, 0, 1)', '1 + x + BigO(x^2)'],
    ['let p = x^2\nsolve(p == 4, x)', '[2,-2]'],
    ['let eqs = [x + y == 3, x - y == 1]\nsolve(eqs, [x, y])', '[(2, 1)]'],
    [
      'let e = [y - lam, x - lam, x + y - 10]\nsolve(e, [x, y, lam])',
      '[(5, 5, 5)]',
    ],
    [
      'let F = [x^2*y, x + y]\njacobianMatrix(F, [x, y])',
      '[[2x * y,x^2],[1,1]]',
    ],
    ['function g(p) { D(2*p, x) }\ng(x^2)', '4x'],
    ['function g(p) { limit(p, x, 3) }\ng(x^2)', '9'],
    ['function g(p) { [D(p, t) for k in 1..1] }\ng(t^2)', '[2t]'],
    ['function g(p) { () => D(D(2*u*t*p, u), t) }\ng(t)()', '4t'],
  ]);
});

describe('The parameter of a function is separate from a stored formula', () => {
  check([
    ['let G = x^2\nintegrate(x => G, 0, 1)', 'x^2'],
    ['let G = x^2\nD(x => G)(x)', '0'],
    ['let p = x^2\nlimit(x => p, 3)', 'x^2'],
    ['function g(p) { limit(x => p, 3) }\ng(x^2)', 'x^2'],
    ['limit(x => sin(x)/x, 0)', '1'],
  ]);
});

describe('The other names have their values', () => {
  check([
    ['let a = 3\nD(a*x^2, x)', '6x'],
    ['let k = 2\nintegrate(k*x, (x, 0, 1))', '1'],
    ['let a = 5\nsolve(x - a, x)', '[5]'],
    // The value during the call, also after another assignment.
    ['let t = 2\nlet r = [D(t*x^2, x) for k in 1..2]\nt = 9\nr', '[4x,4x]'],
  ]);
});

describe('The variable has no value in the formula', () => {
  check([
    ['let x = 7\nsolve(x^2 == 4, x)', '[2,-2]'],
    ['let x = 5\nlimit(x^2, x, 3)', '9'],
    ['let x = 5\nintegrate(x^2, (x, 0, 3))', '9'],
    ['let x = 5\nD(sum(map(t => t*x^2, [1, 2])), x)', '30'],
    // The value is a formula in `x`, which has its value outside the operator.
    ['let x = 5\nD(x^2, x)', '10'],
    ['let x = 5\nintegrate(x^2, x)', '125/3'],
    ['let x = 5\nfunction g(p) { D(2*p, x) }\ng(x^2)', '0'],
    ['let r = D(x^2, x)\nlet x = 4\nr', '8'],
  ]);
});

describe('A function that the formula calls runs as usual', () => {
  check([
    ['let x = 5\nfunction g(t) { x + t }\nintegrate(g(x), (x, 0, 1))', '11/2'],
    ['let x = 5\nfunction g(t) { x + t }\nD(g(x)*x, x)', '15'],
    ['let x = 5\nfunction g(t) { x + t }\nlimit(g(x) + 1, x, 0)', '6'],
    ['let x = 5\nfunction f(t) { t*x }\nD(f(3), x)', '0'],
    ['function f(t) { t*x }\nD(f(3), x)', '3'],
    // The value of the call is the variable alone.
    ['f(z) = z*x\n[limit(f(1), x, 3), nLimit(f(1), x, 3)]', '[3,3]'],
    ['f(z) = z*x\n[limit(f(1), x, y), limit(f(1), x, [3, 4])]', '[y,[3,4]]'],
    ['f(z) = z*x\n[integrate(f(1), (x, 0, 1)), D(f(1), x)]', '[1/2,1]'],
    [
      'f(z) = z*x\n[integrate(f(1), x), series(f(1), x, 0, 3)]',
      '[1/2 * x^2,x]',
    ],
    ['f(z) = z*x\nsolve(f(1) == 2, x)', '[2]'],
    ['f(z) = z*x\nh(a) = (t => limit(f(1), x, a*t))\nh(3)(2)', '6'],
    ['f(z) = z*x\nlet x = 5\n[limit(f(1), x, 3), limit(f(2), x, 3)]', '[5,10]'],
    ['f(z) = z*y\nlimit(f(1), x, 3)', 'y'],
    [
      'let g = x\n[limit(g, x, 3), integrate(g, (x, 0, 1)), D(g, x)]',
      '[3,1/2,1]',
    ],
  ]);
});

describe('Bounds, points and orders are ordinary arguments', () => {
  check([
    ['let x = 5\nintegrate(x^2, (x, 0, x))', '125/3'],
    ['let x = 5\nlimit(x^2, x, x)', '25'],
    ['let n = 2\nD(t^5, [t, n])', '20t^3'],
    ['let x = 3\nD(t^5, [t, x])', '60t^2'],
    // A bound of a later limit reads the variables before it.
    ['integrate(x*y, (x, 0, 1), (y, 0, x))', '1/8'],
  ]);
});

describe('A computed name', () => {
  check([
    [
      'function gradient(f, vars) { [D(f, evaluate(v)) for v in vars] }\ngradient(x^2*y, [x, y])',
      '[2x * y,x^2]',
    ],
    ['let v = y\nintegrate(x*y^2, (evaluate(v), 0, 1))', '1/3 * x'],
    ['let v = y\nlimit(x*y^2, evaluate(v), 2)', '4x'],
    [
      'let vs = [x, y]\nsolve([x + y == 3, x - y == 1], evaluate(vs))',
      '[(2, 1)]',
    ],
  ]);
});

describe('The name of a constant, a type and an assumption', () => {
  it.each([
    ['nLimit(i^2, i, 2)', 4],
    ['nLimit(t => cos(t), pi, 1)', -1],
    ['nIntegrate(2i, (i, 0, 1))', 1],
    ['nd(i^2, i, 2)', 4],
  ])('%s', (source, expected) => {
    const { value } = executeEpsil(new ComputeEngine(), source);
    expect(value.re).toBeCloseTo(expected, 8);
  });

  check([
    ['solve(i^2 == 4, i)', '[2,-2]'],
    ['solve(pi == 4, pi)', '[4]'],
    ['D(i^3, i)', '-3'],
    ['limit(i^2, i, 2)', '4'],
    ['limit(D(i^3, i), i, 2)', '12'],
    ['limit(D(x^3, x), x, 2)', '12'],
    ['limit(cos, pi, 1)', '-1'],
    ['let u: integer<0..5>\nsolve(u^2 == 4, u)', '[2]'],
    ['assume(column > 0)\nsolve(column^2 == 4, column)', '[2]'],
  ]);
});

describe('A function and a named variable', () => {
  check([
    ['D(z => 5*z^2, t)', '10t'],
    ['D(t => 5*t^2, t)', '10t'],
    ['D(z => 5*z^2, [t, 2])', '10'],
    ['integrate(z => z^2, (t, 0, 1))', '1/3'],
    ['integrate(t => t^2, (t, 0, 1))', '1/3'],
    ['limit(z => z^2, t, 2, 1)', '4'],
    ['limit(t => t^2, t, 2, 1)', '4'],
    ['limit(z => z^2, t, 1)', 't^2'],
    ['series(z => z^2, t, 0)', 't^2'],
    ['series(t => t^2, t, 0)', 't^2'],
    ['solve(z => z^2 - 4, t)', '[2,-2]'],
    ['solve(t => t^2 - 4, t)', '[2,-2]'],
    ['nSolve(z => z^2 - 4, t)', '[2,-2]'],
    ['let v = t; D(z => z^2, evaluate(v))', '2t'],
    ['D(z => z^2, [t, 0])', 't^2'],
    ['D(D(t => t^3), t)', '6t'],
    ['solve(t => t*j - 4, j)', '[2,-2]'],
    ['jacobianMatrix((t, u) => [t*u, u], [x, y])', '[[y,x],[0,1]]'],
    ['jacobianMatrix((t, u) => [t*u, u], [u, t])', '[[t,u],[0,1]]'],
    ['f(t) = t*x\n[D(f, x), D(f(x), x)]', '[2x,2x]'],
    ['let x = 5\nf(t) = t*x\n[D(f, x), D(f(x), x)]', '[5,5]'],
    ['let x = 5\n[D(t => t*x, x), D((t => t*x)(x), x)]', '[10,10]'],
  ]);

  it.each([
    ['nIntegrate(z => z^2, (t, 0, 1))', 1 / 3],
    ['nIntegrate(t => t^2, (t, 0, 1))', 1 / 3],
    ['nd(z => z^2, t, 2)', 4],
    ['nd(t => t^2, t, 2)', 4],
    ['nLimit(z => z^2, t, 2, 1)', 4],
    ['nLimit(t => t^2, t, 2, 1)', 4],
  ])('%s', (source, expected) => {
    const { value } = executeEpsil(new ComputeEngine(), source);
    expect(value.re).toBeCloseTo(expected, 8);
  });

  // It does not matter what gives the function.
  it.each([
    'D(f, x)',
    'let g = f; D(g, x)',
    'let L = [f]; D(L[1], x)',
    'h(n) = t => t^n; D(h(3), x)',
    'g(p) = D(p, x); g(f)',
    'g(p) = D(p, x); g(t => t^3)',
    'g(p, v) = D(p, v); g(f, x)',
  ])('is the formula f(x): %s', (source) => {
    expect(valueOf(`f(t) = t^3\n${source}`)).toBe('3x^2');
  });

  it.each([
    ['integrate(p, (x, 0, 1))', '1/4'],
    ['limit(p, x, 2)', '8'],
    ['solve(p, x in 0..3)', '[0]'],
    ['series(p, x, 0)', 'x^3'],
    ['nIntegrate(p, (x, 0, 1))', '0.25'],
    ['nLimit(p, x, 2)', '8'],
  ])('is the formula p(x) in %s', (body, expected) => {
    expect(valueOf(`f(t) = t^3\ng(p) = ${body}\ng(f)`)).toBe(expected);
    expect(valueOf(`f(t) = t^3\n${body.replace('(p', '(f')}`)).toBe(expected);
  });

  it.each(['t', 'x'])('applies a function of %s only once', (parameter) => {
    const error = /^Error\("unexpected-argument"/;
    expect(valueOf(`D(${parameter} => D(x => x^3), x)`)).toMatch(error);
    expect(valueOf(`make(k) = j => j^k\nD(${parameter} => make(2), x)`))
      .toMatch(error);
    expect(valueOf(`D(${parameter} => sin, x)`)).toMatch(error);
    expect(valueOf(`D(${parameter} => y => y^2, x)`)).toMatch(error);
    expect(valueOf(`integrate(${parameter} => sin, (x, 0, 1))`)).toMatch(error);
  });

  it('is an error for a function of more parameters', () => {
    const f = 'f(a, b) = a*b^2\n';
    const error = /^Error\("unexpected-argument"/;
    expect(valueOf(`${f}D(f, x)`)).toMatch(error);
    expect(valueOf(`${f}g(p) = D(p, x)\ng(f)`)).toMatch(error);
  });

  it('names the variable of a limit: a literal has its own', () => {
    expect(valueOf('f(t) = 1/t\nlimit(f, x, 0, 1)')).toBe('+oo');
    expect(valueOf('let a = 0\nlimit(t => 1/t, a, 1)')).toBe('+oo');
    expect(valueOf('let a = 0\nf(t) = 1/t\nlimit(f, a, 1)')).toBe('1');
  });

  it.each([
    'limit(f, 1)',
    'solve(f)',
    'nSolve(f)',
    'nLimit(f, 1)',
    'nIntegrate(f, 0, 1)',
    'nd(f, 1)',
  ])('%s of a function of two variables is an error', (call) => {
    const error = /^Error\(ErrorCode\("unexpected-argument"/;
    expect(valueOf(`let f = (a, b) => a^2*b\n${call}`)).toMatch(error);
    const literal = call.replace(/\bf\b/, '(a, b) => a^2*b');
    expect(valueOf(literal)).toMatch(error);
  });

  it.each([['findRoot(f, 1)', '`f(x)`, and name its variable `x`']])(
    '%s says what to write',
    (call, text) => {
      expect(valueOf(`let f = t => t^2 - 4\n${call}`)).toContain(text);
    }
  );

  const square = ['Function', ['Power', 't', 2], 't'];
  it.each([
    ['Integrate', square, ['Limits', 'x', 0, 1]],
    ['Limit', square, 'x', 2, 1],
    ['Series', square, 'x', 0],
    ['NIntegrate', square, ['Limits', 'x', 0, 1]],
    ['NLimit', square, 'x', 2, 1],
    ['ND', square, 'x', 2],
    ['Solve', square, 'x'],
  ])('%s preserves the parameter on a round trip', (...form) => {
    const ce = new ComputeEngine();
    const call = ce.box(form as any);
    expect(ce.parse(call.latex).isSame(call)).toBe(true);
    expect(ce.box(call.toMathJson()).isSame(call)).toBe(true);
  });

  it('is the formula f(x) for the name of a function', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.parse('z \\mapsto z^2'));
    expect(ce.parse('\\frac{df}{dx}').evaluate().toString()).toBe('2x');
  });
});

describe('The derivative of a function is a function of the same parameter', () => {
  check([
    ['let t = 7\nlet k = x => t*x^2\nlet f = t => k(t)\nD(f)', '(t) => 14t'],
    ['let a = 7\nD(t => a*t^2)', '(t) => 14t'],
    ['let f = t => t^3\nD(D(f))', '(t) => 6t'],
  ]);
});

// The unknown has no type: the domain says that it is a real number.
describe('An unknown with a domain', () => {
  check([
    ['solve(sin(x) == 0, x in interval(0, 10))', '[0,pi,2pi,3pi]'],
    ['nSolve(cos(x) == 1, x in interval(-1, 1))', '[0]'],
    [
      'function f(a) { solve(sin(x) == 0, x in interval(0, a)) }\nf(4)',
      '[0,pi]',
    ],
    ['solve(x^2 == 4, x in 1..5)', '[2]'],
    ['solve(x^2 == 4, x in [1, 2, 3])', '[2]'],
    ['solve(x^2 == -4, x in realNumbers)', '[]'],
    ['solve([x + y == 3, x - y == 1], [x in 0..5, y in 0..5])', '[(2, 1)]'],
    ['nSolve([x + y == 3, x - y == 1], x in 0..5, y in 0..5)', '[(2, 1)]'],
  ]);
});

describe('The value of the formula', () => {
  check([
    // The terms of a limit cancel exactly.
    ['limit(sqrt(0.1*x + 1) - sqrt(0.1*x), x, oo)', '0'],
    ['let a = 0.1\nlimit(sqrt(a*x + 1) - sqrt(a*x), x, oo)', '0'],
    ['limit(0.5*x, x, 1)', '0.5'],
    ['limit(sin(x)^5/x^(9/2), x, 0, 1)', '0'],
    // An equation stays an equation.
    ['solve(x == x, x)', '[ArbitraryConstant(1)]'],
    ['solve(x == x + 1, x)', '[]'],
    ['let p = x == x\nsolve(p, x)', '[ArbitraryConstant(1)]'],
    // The lists of the formula and of a bound are paired.
    ['let p = [1, 2]\nintegrate(x*p, (x, 0, p))', '[1/2,4]'],
    // An operator that samples a function waits for the value of a name.
    ['nIntegrate(t => t*x^2, 0, 1)', 'NIntegrate((t) => t * x^2, 0, 1)'],
  ]);
});

describe('A limit keeps its form', () => {
  const engine = () => {
    const ce = new ComputeEngine();
    ce.assign('p', ce.parse('x^2'));
    return ce;
  };

  it.each([
    ['a named variable', ['Limit', 'p', 'x', 3], '9'],
    ['a constant as the variable', ['Limit', ['Power', 'Pi', 2], 'Pi', 2], '4'],
    ['a constant as the point', ['NLimit', 'Cos', 'Pi', 1], '-1'],
    ['a function', ['Limit', ['Function', 'p', 'x'], 3], 'x^2'],
  ])('%s', (_name, json, value) => {
    const ce = engine();
    const limit = ce.box(json as any);
    expect(limit.evaluate().toString()).toBe(value);
    const again = ce.box(limit.json);
    expect(again.isSame(limit)).toBe(true);
    expect(again.evaluate().toString()).toBe(value);
  });

  it('names its variable in LaTeX', () => {
    const limit = engine().parse('\\lim_{x\\to 3} 2p');
    expect(limit.evaluate().toString()).toBe('18');
  });
});

describe('Lists', () => {
  check([
    // `[1, 2]*x` at `x = [3, 4]`, as outside the operator.
    ['limit([1, 2]*x, x, [3, 4])', '[3,8]'],
    ['let p = [1, 2]\nlimit(p*x, x, [3, 4])', '[3,8]'],
    ['let x = [3, 4]\nD([1, 2]*x^2, x)', '[6,16]'],
    ['let p = [1, 2]\nintegrate(p*x, (x, 0, [3, 4]))', '[9/2,16]'],
    // The elements of a written list are formulas of their own.
    ['limit([x, x^2], x, [3, 4])', '[[3,4],[9,16]]'],
    [
      'let p = 1..205\nlet r = integrate(p*x, (x, 0, p))\n(r[1], r[205])',
      '(1/2, 8615125/2)',
    ],
  ]);
});

describe('An operator with no closed form', () => {
  check([
    [
      'function f(t) { integrate(q(t), t) }\nf(5)',
      '((t) => int(q(t) dt))|_(5)',
    ],
    ['let a = 3\nlet r = integrate(a*q(t), t)\na = 4\nr', '3int(q(t) dt)'],
    ['let a = 3\nlet r = solve(h(x) == a, x)\na = 4\nr', 'Solve(h(x) == 3, x)'],
    ['integrate(q(t), t) == integrate(q(t), t)', 'True'],
  ]);
});

describe('An operator in a branch that is decided after the call', () => {
  const later = (source: string, x: number): string => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, source);
    ce.assign('u', 1);
    ce.assign('x', x);
    return value.evaluate().toString();
  };
  it.each([
    // The order and the point are the arguments of the call.
    ['a, n', 'D(a*x^5, [x, n])', '2, 3', 1, '120'],
    ['x, n', 'D(x^5, [x, n])', '2, 3', 1, '240'],
    // A formula is read in the variable. A function keeps its own `x`.
    ['a', 'integrate(a*x, (x, 0, 1))', 'x', 5, '1/3'],
    ['g', 'integrate(g(x), (x, 0, 1))', 't => t + x', 5, '11/2'],
    ['g', 'D(g(x)*x, x)', 't => t + x', 5, '15'],
    ['g', 'limit(g(x) + 1, x, 0)', 't => t + x', 5, '6'],
  ])('f(%s) = %s at (%s)', (params, body, args, x, value) => {
    const source = `function f(${params}) { if u > 0 { ${body} } else { 0 } }\nf(${args})`;
    expect(later(source, x)).toBe(value);
  });

  check([
    [
      'function g(c) { let t = c; let L = map(j => D(t^2, t), 1..oo); t = 9; L[1] }\ng(t)',
      '2t',
    ],
    ['function g(c) { let t = 9; limit(t, t, c) }\ng(t)', 't'],
  ]);
});

describe('The routes agree', () => {
  it.each([
    ['let x = 5\nD(x^2, x)', '10'],
    ['let x = 5\nintegrate(x^2, (x, 0, x))', '125/3'],
    ['let G = x^2\nlimit(G, x, 3)', '9'],
    ['let n = 2\nD(t^5, [t, n])', '20t^3'],
    ['let p = x^2\nsolve(p == 4, x)', '[2,-2]'],
  ])('asynchronous: %s gives %s', async (source, value) => {
    const result = await executeEpsilAsync(new ComputeEngine(), source);
    expect(result.value.toString()).toBe(value);
  });

  it('approximates a bound that has the name of the variable', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Multiply', 2, 'x'],
      ['Limits', 'x', 0, 'x'],
    ]);
    expect(e.N().re).toBeCloseTo(25);
    expect(ce.box(['D', ['Power', 'x', 3], 'x']).N().re).toBeCloseTo(75);
  });
});

describe('A variable has its written name everywhere', () => {
  check([
    // An effect of the formula stores the variable by its name.
    ['let c = 0\n[D(do { c = 5*j; c*j }, j), c]', '[10j,5j]'],
    ['let c = 0\n[limit(do { c = 5*j; c*j }, j, 2), c]', '[20,5j]'],
    // It is the `j` of the program after that.
    ['let c = 0\nlet r = D(do { c = 5*j; c*j }, j)\nlet d = c\nD(d, j)', '5'],
    // The function reads the `x` of the program, and its argument the variable.
    ['let x = 5\nlet g = t => x*t\n[D(g(x), x), D(g(x^2), x)]', '[5,50]'],
    ['let x = 2\nD(x*D(x^3, x), x)', '36'],
    ['let x = [1, 2]\nD(x^2, x)', '[2,4]'],
  ]);

  it('gives a host function the name that is written', () => {
    const ce = new ComputeEngine();
    const seen: string[] = [];
    ce.declare('show', {
      signature: '(number) -> number',
      effects: 'any',
      lazy: true,
      evaluate: ([x]) => {
        seen.push(x.toString());
        return ce.One;
      },
    });
    ce.box(['D', ['Multiply', 'x', ['show', 'x']], 'x']).evaluate();
    expect(seen).toEqual(['x']);
  });
});

describe('The formula of a value is in the variable, whenever the operator runs', () => {
  it.each([
    [
      'function h(a) { (x => if u > 0 { D(a*x^3, x) } else { 0 })(2) }\nh(x)',
      '32',
    ],
    [
      'function h(a) { (x => if u > 0 { D(a*x^3, x) + a } else { 0 })(2) }\nh(x)',
      'x + 32',
    ],
    ['function h(a) { x => D(a*x^3, x) }\nh(x)(2)', '32'],
    ['do { let a = x; (x => if u > 0 { D(a*x^3, x) } else { 0 })(2) }', '32'],
    ['do { let a = x; if u > 0 { limit(a*x^3, x, 2) } else { 0 } }', '16'],
    [
      'do { let a = x; if u > 0 { integrate(a*x^3, (x, 0, 1)) } else { 0 } }',
      '1/5',
    ],
  ])('%s gives %s', (source, value) => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, source).value;
    ce.assign('u', 1);
    expect(result.evaluate().toString()).toBe(value);
  });

  it('keeps the variable of an integral in a list that is read later', () => {
    expect(
      valueOf(
        'function g(c) { let t = c; let L = map(j => integrate(q(t), t), 1..oo); t = 9; L[1] }\ng(t)'
      )
    ).toBe('int(q(t) dt)');
  });
});

describe('Lists', () => {
  check([
    // An integral with no closed form is taken at each point.
    [
      'function f(t) { integrate(q(t) + t, t) }\nf([1, 2])',
      '[((t) => int(q(t) dt))|_(1) + 1/2,((t) => int(q(t) dt))|_(2) + 2]',
    ],
    // A long list is not written out.
    ['integrate(1/(x - (1..10001))^2, (x, 0, 5))[9]', '5/36'],
    ['let x = 7\nD((1..10001)*x^2, x)[3]', '42'],
    // A list that a call returned reads the locals of that call.
    [
      'function mk(xs) { let m = length(xs); [x*j for j in 1..m] }\nfunction r(G) { [D(G[j], x) for j in 1..2] }\nr(mk([x, y]))',
      '[1,2]',
    ],
  ]);
});

describe('The value of the formula has the solutions of the formula', () => {
  check([
    ['solve(ln(x^(2/3)) == 1, x)', '[-(e^(3/2)),e^(3/2)]'],
    ['integrate(ln(x^2), x)', '-2x + 2x * ln(|x|)'],
  ]);
});

describe('A part of the formula that is not decided has the values of its names', () => {
  check([
    [
      'function g(c) { D(if x > 0 { x*c } else { c }, x) }\n[g(x), g([1, 2])]',
      '[If(0 < x, 2x, 1),If(0 < x, [1,2], [0,0])]',
    ],
    [
      'function g(c) { integrate(if x > 0 { x*c } else { c }, (x, 1, 2)) }\ng(x)',
      '7/3',
    ],
    ['let p = t\nD(sum(t, (m, 1, p)), t)', 'D(sum_(m=1)^(t)(t), t)'],
    // The `k` of the caller is not the local `k`.
    [
      'function h(p) { let k = t^2; D(D(p*u/k, u), t) }\n[h(k*t), h(m*t)]',
      '[-k / t^2,-m / t^2]',
    ],
    // The branch of a function reads the `x` of the program.
    [
      'let x = 5\nf(t) = if t > 1/2 { x + t } else { 1 }\n[integrate(f(x), (x, 0, 1)), limit(f(x), x, 1)]',
      '[27/8,6]',
    ],
  ]);

  it.each(['ImaginaryUnit', 'Pi', 'x'])('names a variable %s', (v) => {
    const inner = ['Integrate', ['Multiply', 2, v], v];
    const outer = ['Integrate', inner, ['Limits', v, 0, 3]];
    const ce = new ComputeEngine();
    expect(
      ce
        .box(outer as any)
        .evaluate()
        .toString()
    ).toBe('9');
  });
});

describe('A formula that waits for its variable is used as it is written', () => {
  check([
    [
      'function f(x) { let c = 1; if x < 1/2 { c = 2 }; c*x }\n[integrate(f(x), (x, 0, 1)), D(f(x), x), limit(f(x), x, 3)]',
      '[int_(0)^(1)(f(x) dx),D(f(x), x),3]',
    ],
    // The size of the value of `f(x)` doubles at each step.
    [
      `function f(x) { let c = x; ${'c = c*c - c/3 + x/4; '.repeat(9)}c }\nintegrate(f(x), (x, 0, 1))`,
      'int_(0)^(1)(f(x) dx)',
    ],
    // Code that builds an expression by name reads the variable.
    ['let x = 7\nf(z) = z + x\nD(expand(f(1)*x), x)', '8'],
    [
      'function g(c) { D(if x > 0 { let w = x*c; w } else { c }, x) }\ng(x)',
      'If(0 < x, 2x, 1)',
    ],
  ]);

  it('keeps the variable of a derivative in a branch that waits', () => {
    const ce = new ComputeEngine();
    const program =
      'function g(x) { if u > 0 { D(expand(x*(x + 1)), x) } else { 0 } }\ng(7)';
    const result = executeEpsil(ce, program).value;
    ce.assign('u', 1);
    expect(result.evaluate().toString()).toBe('15');
  });
});

describe('A function in a formula reads the names of its place, whenever the operator runs', () => {
  // `f` reads the parameter `x`, which is 7: `f(z)` is `z + 7`.
  const inBranch = (body: string) =>
    `function g(x) { let f = z => z + x; if u > 0 { ${body} } else { 0 } }`;
  it.each([
    ['D(f(1)*x, x)', '8'],
    ['integrate(f(1), (x, 0, 1))', '8'],
    ['nIntegrate(f(1), (x, 0, 1))', '8'],
    ['limit(f(x), x, 0)', '7'],
  ])('%s gives %s', (body, value) => {
    expect(valueOf(`let u = 1\n${inBranch(body)}\ng(7)`)).toBe(value);
    const ce = new ComputeEngine();
    const later = executeEpsil(ce, `${inBranch(body)}\ng(7)`).value;
    ce.assign('u', 1);
    expect(later.evaluate().toString()).toBe(value);
  });

  it('a local function around a function of the caller', () => {
    const ce = new ComputeEngine();
    const later = executeEpsil(
      ce,
      `function f(h) { let g = z => h(z); if u > 0 { integrate(g(1)*x, (x, 0, 1)) } else { 0 } }
function k(x) { f(z => z + x) }
k(7)`
    ).value;
    ce.assign('u', 1);
    expect(later.evaluate().toString()).toBe('4');
  });

  // The `x` that is left in the value of the call is the variable.
  it.each([
    '[if u > 0 { integrate(g(x), (x, 0, 1)) } else { 0 } for g in [t => t*x]][1]',
    'function f(g) { if u > 0 { integrate(g(x), (x, 0, 1)) } else { 0 } }\nf(t => t*x)',
  ])('%s gives 1/3', (source) => {
    const ce = new ComputeEngine();
    const later = executeEpsil(ce, source).value;
    ce.assign('u', 1);
    expect(later.evaluate().toString()).toBe('1/3');
  });

  check([
    [
      'hold function id(e) { e }\nfunction f(g) { id(D(g(x)*x, x)) }\nf(t => t*x)',
      '3x^2',
    ],
    // An error in a branch that is not taken is not the value.
    [
      'function r(n) { if n <= 0 { 1 } else { x*r(n - 1) } }\nD(r(3), x)',
      '3x^2',
    ],
  ]);
});

describe('The bounds of an integral', () => {
  check([
    // The parameters of a function are its own: the bound reads the `x` outside.
    ['let x = 2\nintegrate((x, y) => x*y, (0, 1), (0, x))', '1'],
    ['let x = 2\nintegrate((s, t) => s*t, (0, 1), (0, x))', '1'],
    // A bound is a formula in the variables before it.
    ['integrate(x*y, (x, 0, 1), (y, 0, x))', '1/8'],
    ['let a = x\nintegrate(1, (x, 0, 1), (y, 0, a))', '1/2'],
    ['g(t) = x\nintegrate(1, (x, 0, 1), (y, 0, g(0)))', '1/2'],
    ['let x = 7\nlet y = 2\nintegrate(1, (x, 0, 1), (y, 0, x + y))', '5/2'],
  ]);
});

describe('A value at a list is the one of the formula with the list in its place', () => {
  check([
    ['limit(t => [t^2, t], [1, 2])', '[[1,4],[1,2]]'],
    ['let p = [t, 2*t]\nlimit(p, t, [3, 4])', '[[3,4],[6,8]]'],
    ['let p = [x, 1]\nintegrate(p, (x, 0, [3, 4]))', '[9/2,4]'],
    ['let p = [1, 2]\nintegrate(x*p, (x, 0, p))', '[1/2,4]'],
    // Each element of a list that is written is a formula of its own.
    ['let x = [3, 4]\nD([[1, 2]*x^2, x], x)', '[[6,16],1]'],
    [
      'function f(t) { integrate(q(t), t) }\nf([1, 2])',
      '[((t) => int(q(t) dt))|_(1),((t) => int(q(t) dt))|_(2)]',
    ],
    // The formula reads the whole list.
    [
      'function f(t) { D(mean(t), t) }\nf([1, 2, 6])',
      '((t) => D(Mean(t), t))|_([1,2,6])',
    ],
  ]);
});

describe('An operator with no closed form keeps its point', () => {
  check([
    ['let t = 2\nintegrate(q(t) + t, t)', '((t) => int(q(t) dt))|_(2) + 2'],
    [
      'function h(t) { t*x^2 }\nD(nIntegrate(h, 0, 1)*x, x)',
      'x * D(NIntegrate(h, 0, 1), x) + NIntegrate(h, 0, 1)',
    ],
    ['D([...sort([x, 2]), x], x)', 'D(ListJoin(Sort([x,2]), [x]), x)'],
    ['let k = 0\nlimit(t*ln(k), t, 0)', 'lim_(t -> 0) {-oo * t}'],
  ]);

  it('does not keep a value that was read under another variable', () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.expr(['Multiply', 'x', 'y']));
    ce.assign('y', 3);
    ce.expr(['D', 'a', 'x', 'y']).evaluate();
    const integral = ['Integrate', 'a', ['Tuple', 't', 0, 1]];
    expect(ce.expr(['D', integral, 'x', 'y'] as any).evaluate().json).toBe(1);
  });
});

describe('A formula reads the names of its place, and its operator the variable', () => {
  check([
    ['let x = 5\nh(t) = x + t\nD(if x > 1/2 { h(x) } else { 1 }, x)', '1'],
    [
      'function g(p) { limit(do { let u = p; u = u + p; u*j }, j, 2) }\ng(3)',
      '12',
    ],
    ['let p = 2\nintegrate(evaluate(p)*x, x, 0, p)', '4'],
    [
      'function v(y) { x => (t => x + y)(5) }\nv(integrate(q(t), t))(t)',
      't + int(q(t) dt)',
    ],
    // The `x` of the inner function holds a formula in `t`.
    [
      'function n(t) { x => integrate(integrate(x, t), t) }\nn(5)(q(t))',
      '((t) => int(int(q(t) dt) dt))|_(5)',
    ],
    // A `bind` parameter is the variable of each level.
    [
      'function d(hold e, bind v, p, n) { if n > 0 { d(e, v, D(p, v), n - 1) } else { p } }\nd(w^4, w, w^4, 3)',
      '24w',
    ],
    ['let g = (t) => D(D(Abs(t), t), t)\ng(2)', '0'],
    ['D(1/0, x)', 'NaN'],
    ['limit((floor(x)^2 + 3*floor(x))/(2*x^2 + 1), x, oo)', '1/2'],
  ]);
});

describe('The variable of an operator in a list, a matrix or a local function', () => {
  check([
    [
      'function g(p) { [jacobianMatrix(p*x, [x, y]) for x in 2..3] }\ng(x)',
      '[[4,0],[6,0]]',
    ],
    [
      'function mk(c) { (x, y) => [c*x*y, x] }\nlet f = mk(x)\nfunction g(x, y) { jacobianMatrix(f, [x, y]) }\ng(2, 3)',
      '[[12,4],[1,0]]',
    ],
    [
      'function k(q, z) { limit(q*t, t, z) }\nfunction g(p, x) { limit(k(p, x)*u, u, x) }\ng([1, 2], [3, 4])',
      '[9,32]',
    ],
    [
      'function g(m) { [integrate(k*t*z*s, (t, 0, 1), (s, 0, m)) for k in 1..2] }\ng(t)',
      '[1/8 * z,1/4 * z]',
    ],
    [
      'function i(p) { integrate(if u > 1/2 { p*u } else { p }, (u, 0, 1)) }\ni([1, 2])',
      '[7/8,7/4]',
    ],
    // The local function runs with the `x` of `g`, which is 7.
    [
      'function g(x) { let f = z => x^2*z; let r = x => D(f(1)*x, x); r }\ng(7)(2)',
      '49',
    ],
    [
      'function g(c) { let f = z => { let w = z; D(w*x^3*c, x) }; D(f(x), x) }\ng(m)',
      '12m * x^2',
    ],
    [
      'function g(p) { (f => [D(f(k*t*p), t) for k in 1..2])(z => t*z) }\ng(t)',
      '[3t^2,6t^2]',
    ],
  ]);
});

// A branch that the variable decides is not evaluated.
describe('Every other name has its value, also in a part that is not decided', () => {
  check([
    [
      'let r = 0.05\ntax(x) = if x < 100 { 0 } else { r*(x - 100) }\n[integrate(tax(x), (x, 0, 200)), limit(tax(x), x, 200), nIntegrate(tax(x), (x, 0, 200))]',
      '[250,5,250]',
    ],
    [
      'let r = 0.05\ntax(x) = if x < 100 { 0 } else { r*(x - 100) }\nD(tax(x), x)',
      'If(x < 100, 0, 0.05)',
    ],
    ['let c = 2\nintegrate(if x < c { x } else { c }, (x, 0, 4))', '6'],
    ['const c = 2\nintegrate(if x < c { x } else { c }, (x, 0, 4))', '6'],
    [
      'let c = 2\nlet F = D(if x < c { x } else { c*x }, x)\nc = 3\nF',
      'If(x < 2, 1, 2)',
    ],
    [
      'let c = 2\nlet F = D(x => if x < c { x } else { c*x })\nc = 3\nF(2.5)',
      '2',
    ],
    ['let c = 2\nlimit(if x < 1 && c > 1 { c*x } else { 0 }, x, 1/2)', '1'],
    ['let L = [1, 2]\nlimit(if x < 1 { L*x } else { L }, x, 1/2)', '[1/2,1]'],
    ['let c = 2\nD(sum(c*x^k, (k, 1, n)), x)', 'sum_(k=1)^(n)(2k * x^(k - 1))'],
    [
      'let c = 2\nD(map(t => if t < x { c*x } else { c }, [1, 2]), x)',
      '[If(1 < x, 2, 0),If(2 < x, 2, 0)]',
    ],
    [
      'let c = 2\nsolve(if x < c { c*x } else { x + c } == q, x)',
      'Solve(If(x < 2, {2x}, {x + 2}) == q, x)',
    ],
    // A name that the formula binds is not the one of the program.
    [
      'let k = 7\nintegrate(if x < 2 { sum(k*x, (k, 1, 3)) } else { k }, (x, 0, 4))',
      '26',
    ],
    [
      'let c = 2\nintegrate(if x < 1 { let c = 5; c } else { c }, (x, 0, 2))',
      '7',
    ],
    // The value of an operator in a branch is a formula in its own variable.
    ['let y = 3\nD(if x < 1 { x*D(y^2, y) } else { 0 }, x)', 'If(x < 1, 6, 0)'],
    // An assignment in a branch does not run.
    [
      'let c = 2\nintegrate(if x < 1 { c = c + 1; c } else { c }, (x, 0, 2))\nc',
      '2',
    ],
  ]);

  it('in an expression of the API', () => {
    const ce = new ComputeEngine();
    ce.assign('c', 2);
    const f = ['If', ['Less', 'x', 'c'], 'x', 'c'];
    const F = ce.box(['Integrate', f, ['Limits', 'x', 0, 4]]);
    expect(F.evaluate().toString()).toBe('6');
    ce.assign('c', 3);
    expect(F.evaluate().toString()).toBe('15/2');
  });
});

describe('The limit of a list or of a point is the one of each element', () => {
  check([
    ['f(p) = limit(sin(p*x)/x, x, 0)\nf([1, 2])', '[1,2]'],
    ['limit([x, sin(x)/x], x, 0)', '[0,1]'],
    ['f(t) = (cos(t), sin(t))\nlimit((f(h) - f(0))/h, h, 0)', '(0, 1)'],
    ['limit([[sin(x)/x, 1], [x, 2]], x, 0)', '[[1,1],[0,2]]'],
    ['limit([sin(x)/x, x], x, [0, 1])', '[[1,sin(1)],[0,1]]'],
    ['limit([sin(x)/x, 1/x], x, 0)', '[1,lim_(x -> 0) {1 / x}]'],
  ]);
});

describe('An integral with no other form is tried once in the integral around it', () => {
  it.each([
    'integrate(integrate(integrate(integrate(h(a*b*c*d), a), b), c), d)',
    'integrate(integrate(integrate(integrate(if a*b*c*d > z { 1 } else { 0 }, (a, 0, 1)), (b, 0, 1)), (c, 0, 1)), (d, 0, 1))',
  ])('%s', (source) => {
    const ce = new ComputeEngine();
    const def = (ce.lookupDefinition('Integrate') as any).operator;
    const evaluate = def.evaluate;
    let calls = 0;
    def.evaluate = (...args: unknown[]) => {
      calls += 1;
      return evaluate(...args);
    };
    expect(executeEpsil(ce, source).value.operator).toBe('Integrate');
    // Two for each integral, and two to read the one in its formula.
    expect(calls).toBeLessThanOrEqual(14);
  });
});

describe('A function or a formula that a function receives', () => {
  const evaluated = (source: string, u?: number) => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, source);
    if (u === undefined) return value.toString();
    ce.assign('u', u);
    return value.evaluate().toString();
  };

  // The name that the program gives for `v` is the variable of `D`, and its value is the
  // one of the binder.
  it.each([
    ['sum(D(e, v), (v, 1, 3))', '12'],
    ['product(D(e, v), (v, 1, 3))', '48'],
    ['[D(e, v) for v in 1..3]', '[2,4,6]'],
    ['[integrate(e, v) for v in 1..3]', '[1/3,8/3,9]'],
  ])('a binder of the variable around the operator: %s', (body, value) => {
    expect(evaluated(`hold q(e, bind v) = ${body}\nq(t^2, t)`)).toBe(value);
  });

  it.each([
    // The names around the call of a `hold` function are those of its caller.
    ['hold id(e) = e; function f(x) { id(D(x^2, x)) }; f(5)', '10'],
    [
      'hold s(e) = sum(e, (x, 1, 2)); function f(x) { s(D(x^2, x)) }; f(5)',
      '20',
    ],
    [
      'function f(t) { hold q(e, bind v) = sum(D(e, v), (v, 1, 3)) + D(e, v); q(t^2, t) }; f(5)',
      '22',
    ],
    // An integral that a local holds is not taken at the parameter `x`.
    [
      'function f(x) { let r = x^2; r + 1 }; f(integrate(sin(sin(x)), x))',
      'int(sin(sin(x)) dx)^2 + 1',
    ],
  ])(
    'the names of an argument are those of the caller: %s',
    (source, value) => {
      expect(evaluated(source)).toBe(value);
    }
  );

  it.each([
    ['D(p)(a)', '10'],
    ['integrate(p)(a)', '125/3'],
    ['solve(p)', '[0]'],
  ])(
    'a function in a branch that is decided after the call: %s',
    (body, value) => {
      const source = `f(p, a) = if u > 0 { ${body} } else { 0 }\nf(t => t^2, 5)`;
      expect(evaluated(source, 1)).toBe(value);
    }
  );

  it('the derivative of a function is a function', () => {
    expect(evaluated('g(f) = D(D(f))(2)\ng(t => t^3)')).toBe('12');
    expect(evaluated('D(D(x => x^3))')).toBe('(x) => 6x');
  });
});

describe('A numerical value of a function with a long loop', () => {
  // With no value for `x`, the loop gives a sum of 800 terms, one more at each step.
  // An operator that needs only a number calls the function at each sample instead.
  const S =
    'function S(x) { let s = 0; for k in 1..800 { s = s + sin(k*x)/k^2 }; s }\n';
  let expected = 0;
  for (let k = 1; k <= 800; k++) expected += (1 - Math.cos(k)) / k ** 3;

  it.each([
    'N(integrate(S, 0, 1))',
    'N(integrate(S(x), (x, 0, 1)))',
    'nIntegrate(S, 0, 1)',
    'nIntegrate(S(x), (x, 0, 1))',
  ])('%s', (call) => {
    const start = Date.now();
    const { value } = executeEpsil(new ComputeEngine(), S + call);
    // The sum takes more than 20 s, and the samples less than 1 s.
    expect(Date.now() - start).toBeLessThan(10_000);
    expect(value.re).toBeCloseTo(expected, 8);
  });

  it('a short loop still gives a formula', () => {
    const f = 'function f(x) { let s = 0; for k in 1..3 { s = s + k*x }; s }\n';
    expect(valueOf(`${f}integrate(f, 0, 1)`)).toBe('3');
    expect(valueOf(`${f}integrate(f(x), (x, 0, 1))`)).toBe('3');
  });

  it('a function with an effect runs as often as with no limit on the size', () => {
    const f =
      'let n = 0\nfunction f(x) scope { n = n + 1; let s = 0; for k in 1..200 { s = s + sin(k*x) }; s }\n';
    expect(valueOf(`${f}N(integrate(f(x), (x, 0, 1)))\nn`)).toBe('1');
  });
});
