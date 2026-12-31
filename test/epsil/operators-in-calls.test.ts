import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';

// docs/SCOPING-MODEL.md, "Operators that expect a function": the functions that a
// formula calls run as usual, also when they use the same operator.

type Case = [source: string, value: string];

const check = (cases: Case[]) =>
  it.each(cases)('%s gives %s', (source, value) => {
    const { value: result } = executeEpsil(new ComputeEngine(), source);
    expect(result.toString()).toBe(value);
  });

const PICARD = 'P(f) = t => 1 + integrate(f(s), (s, 0, t))\n';

describe('A function that uses an operator is composed with itself', () => {
  check([
    [`${PICARD}P(P(P(P(t => 1))))(1)`, '65/24'],
    [`${PICARD}let g = t => 1\nfor k in 1..4 { g = P(g) }\ng(1)`, '65/24'],
    ['L(f) = a => limit(f(x), x, a)\nL(L(L(L(x => x^2))))(3)', '9'],
    [`${PICARD}P(P(P(t => 1)))(z)`, '1/6 * z^3 + 1/2 * z^2 + z + 1'],
    // A recursion that has no end leaves the operator unevaluated.
    ['r(n) = n*r(n - 1)\nD(r(x), x)', 'Apply(Derivative(r, 1), x)'],
    [
      'r(n) = n*r(n - 1)\nD([r(x), r(2x)], x)',
      '[Apply(Derivative(r, 1), x),2Apply(Derivative(r, 1), 2x)]',
    ],
    ['r(n) = n*r(n - 1)\nintegrate(r(x), (x, 0, 1))', 'int_(0)^(1)(r(x) dx)'],
    ['r(t, n) = if n < 1 { 1 } else { t*r(t, n - 1) }\nD(r(x, 5), x)', '5x^4'],
  ]);
});

// The parameter of a function is its own, also when an argument holds a parameter with the
// same name.
describe('Nested functions with parameters of the same name', () => {
  check([
    [
      'b(x) = limit(h => ((x + h)^4 - x^4)/h, 0)\nc(x) = limit(h => (b(x + h) - b(x))/h, 0)\nc(2)',
      '48',
    ],
    ['b(x) = integrate(h => x*h, 0, 1)\nintegrate(h => b(h), 0, 1)', '1/4'],
    ['b(x) = D(h => x*h^2)\nD(h => b(h)(1))', '(h) => 2'],
    ['b(x) = integrate(h => x*h^2, 0, 1)\nD(h => b(h^2))', '(h) => 2/3 * h'],
  ]);
});

describe('A bound reads the call that evaluates the operator', () => {
  check([
    [
      'P(w) = t => N(integrate(w*s, (s, 0, t)))\nP(3)(1)',
      '1.5000000000000000 ± 0.0000000000000013',
    ],
    ['P(w) = t => 2*integrate(w*s, (s, 0, t))\nP(3)(1)', '3'],
  ]);
});

describe('An operator with one operand is a function, before the operand is known', () => {
  const g = (body: string) => `function g(p) { ${body} }\ng(x => x^3)`;
  check([
    [g('map(D(p), [1, 2])'), '[3,12]'],
    [g('nIntegrate(D(p), 0, 1)'), '1'],
    [g('integrate(D(p), 0, 1)'), '1'],
    [g('limit(D(p), 1)'), '3'],
    [g('D(D(p))(2)'), '12'],
    [g('let q = integrate(p); q(2)'), '4'],
  ]);
});

describe('D runs the body of the function that it receives', () => {
  check([
    ['A(f) = t => D(f)(t)\nD(A(sin))(1)', '-sin(1)'],
    ['D(x => 1/0)', '(x) => NaN'],
    ['D(x => k(x))', '(x) => Apply(Derivative(k, 1), x)'],
  ]);
});

describe('An error has the name of the parameter as it is written', () => {
  const error =
    'Error("unexpected-argument", "the operand is a function: write its value, as in `f(x)`, and name `x`")';
  check([
    ['integrate(x => (y => x*y), 0, 1)', error],
    ['D(x => (y => x*y))', error],
    ['limit(x => (y => x*y), 1)', error],
    ['solve(x => (y => x*y))', error],
  ]);
});

describe('An asynchronous operand is awaited', () => {
  it.each<Case>([
    ['D(x => evaluate(af())*x)', '(x) => 3'],
    ['integrate(evaluate(af())*x, (x, 0, 1))', '3/2'],
    ['nIntegrate(x => x^2, 0, af())', '9'],
    ['nIntegrate(x^2, (x, 0, af()))', '9'],
    ['nLimit(x => x^2, af())', '9'],
    ['nLimit(x^2, x, af())', '9'],
    ['round(nd(x => x^2, af()))', '6'],
    ['round(nd(x^2, x, af()))', '6'],
  ])('%s gives %s', async (source, value) => {
    const ce = new ComputeEngine();
    ce.declare('af', {
      signature: '() -> number',
      evaluateAsync: async () => ce.number(3),
    });
    const { value: result } = await executeEpsilAsync(ce, source);
    expect(result.toString()).toBe(value);
  });
});
