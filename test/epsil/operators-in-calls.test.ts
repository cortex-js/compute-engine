import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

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
    // The recursion has no end, at the variable as at any other name.
    [
      'r(n) = n*r(n - 1)\nD(r(x), x)',
      'Error("Recursion limit exceeded", "recursion-depth-exceeded")',
    ],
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
