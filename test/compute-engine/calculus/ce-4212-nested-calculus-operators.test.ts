import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

/** The argument is a formula in the variable of the outer operator. The value
 * is the one of the body with the argument written in place of `p`. */
const cases: [body: string, argument: string, expected: string][] = [
  ['D(D(2*u*t*p, u), t)', 't', '4t'],
  ['D(D(2*u*t*p, u), t)', 'u*t', '8t * u'],
  ['D(3*D(2*u*t*p, u), t)', 't', '12t'],
  ['D(D(D(s*u*t*p, s), u), t)', 't', '2t'],
  ['D(p*D(u*p, u), t)', 't', '2t'],
  ['D(D(p, u), t)', 'u*t', '1'],
  ['integrate(integrate(2*u*t*p, (u, 0, 1)), (t, 0, 1))', 't', '1/3'],
  ['integrate(integrate(p, (u, 0, t)), (t, 0, 1))', 't', '1/3'],
  ['integrate(D(2*u*t*p, u), (t, 0, 1))', 't', '2/3'],
  ['D(integrate(2*u*t*p, (u, 0, 1)), t)', 't', '2t'],
  ['limit(D(2*u*t*p, u), t, 2)', 't', '8'],
  ['limit(limit(2*u*t*p, u, 3), t, 2)', 't', '24'],
  ['limit(limit(2*u*t*p, u, 3), t, 2)', 'u*t', '72'],
  ['integrate(limit(p*t, t, 2)*x, (x, 0, 1))', 't*x', '4/3'],
  ['series(D(u*t*p, u), t, 0, 3)', 't', 't^2 + BigO(t^4)'],
  ['solve(D(u*t*p, u) == 4, t)', 't', '[2,-2]'],
  ['D([D(u*t*p, u), p], t)', 't', '[2t,1]'],
  // A solver inside another operator.
  ['limit(first(solve(2*u == p, u)), t, 4)', 't', '2'],
  [
    'integrate(first(solve([u == p, s == t], [u, s])), (t, 0, 1))',
    't',
    '(1/2, 1/2)',
  ],
  [
    'integrate(first(solve(2*u == p, u)), (t, 0, 1))',
    't',
    'int_(0)^(1)(First(Solve(2u == t, u)) dt)',
  ],
  // The argument does not have the variable of the outer operator.
  ['D(D(2*u*t*p, u), t)', '5', '10'],
  ['D(D(2*u*t*p, u), t)', 'm', '2m'],
  ['D(D(2*u*t*p, u), t)', 'u', '4u'],
  // The `t` of the inner sum is an index, not the variable of `D`.
  ['D(sum(D(u*t*p, u), (t, 1, 2)), t)', '5', '0'],
  // An index with the name of the parameter hides it.
  ['D(sum(D(u*p, u), (p, 1, 2)), t)', 't', '0'],
  ['D(t*sum(D(u*p, u), (p, 1, 2)), t)', 't', '3'],
  // The `j` of the argument is not the index.
  ['integrate(sum(D(j*u*t*p, u), (j, 1, 2)), (t, 0, 1))', 'j*u*t', '2j * u'],
  // An operator in a bound.
  ['D(integrate(1, (u, 0, D(v*p, v))), t)', 't', '1'],
];

describe('CE-4212: a formula argument is read in the variables of nested operators', () => {
  test.each(cases)(
    '%s with %s, during the call',
    (body, argument, expected) => {
      expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    }
  );

  test.each(cases)('%s with %s, in a list', (body, argument, expected) => {
    expect(
      run(`function g(p) { [${body} for i in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
  });

  test.each(cases)('%s with %s, in a function', (body, argument, expected) => {
    expect(run(`function g(p) { z => ${body} }\ng(${argument})(1)`)).toBe(
      expected
    );
  });
});

test('an operator below many sums reads the argument', () => {
  let body = 'D(u*t*p, u)';
  for (let i = 0; i < 110; i++) body = `(1 + ${body})`;
  expect(run(`function g(p) { D(${body}, t) }\ng(t)`)).toBe('2t');
});

test('an index does not capture a name of the argument, in a list', () => {
  expect(
    run(
      'function g(p) { [D(sum(D(j*u*t*p, u), (j, 1, 2)), t) for i in 1..1] }\ng(j*u*t)'
    )
  ).toBe('[12j * t * u]');
});

test('a deep formula is boxed', () => {
  const ce = new ComputeEngine();
  let deep = ce.expr(['D', 'x', 'x'], { form: 'raw' });
  for (let i = 0; i < 1000; i++)
    deep = ce.function('Sin', [deep], { form: 'raw' });
  const d = ce.function('D', [deep, ce.symbol('x')]);
  expect(d.operator).toBe('D');
  expect(d.isValid).toBe(true);
});
