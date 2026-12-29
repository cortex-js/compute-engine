import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// An algorithm that reads a formula replaces a call by the body of the function.
// An index in the body with the name of the parameter is another variable, so its
// name does not change the result.

const value = (code: string) => executeEpsil(new ComputeEngine(), code).value;

test.each([
  ['g(x) = floor(x) + sum(INDEX, (INDEX, 1, 2)); limit(x => g(x), 2, -1)', '4'],
  ['g(x) = sum(INDEX, (INDEX, 1, floor(x))); limit(x => g(x), 2, -1)', '1'],
  [
    'g(x) = x^2 + sum(INDEX, (INDEX, 1, 2)); Integrate(g(x), (x, 0, 1))',
    '10/3',
  ],
  [
    'g(x) = x^2 + sum(INDEX, (INDEX, 1, 2)); Integrate(g(t), (t, 0, 1))',
    '10/3',
  ],
  ['g(x) = x^2 + sum(INDEX, (INDEX, 1, 2)); Solve(g(x) == 7, x)', '[2,-2]'],
  [
    'g(x) = x + integrate(INDEX^2, (INDEX, 0, x)); Integrate(g(x), (x, 0, 1))',
    '7/12',
  ],
  ['g(x) = x + (INDEX => INDEX^2)(3); Integrate(g(x), (x, 0, 1))', '19/2'],
])('%s is %s', (code, expected) => {
  expect(String(value(code.replaceAll('INDEX', 'x')))).toEqual(expected);
  expect(String(value(code.replaceAll('INDEX', 'j')))).toEqual(expected);
});

// The integrand and the clause of an integral get the same new name.
test.each([
  ['g(z) = (x => integrate(x*2, (x, 0, x)))(z); limit(x => g(x), 5)', '25'],
  [
    'g(z) = (x => integrate(x*2, (x, 0, x)))(3); Integrate(g(x), (x, 0, 1))',
    '9',
  ],
])('%s is %s', (code, expected) => {
  expect(String(value(code))).toEqual(expected);
});

test('a jump of the function at the point has no limit', () => {
  const code = 'g(x) = floor(x) + sum(x, (x, 1, 2)); limit(x => g(x), 2)';
  expect(value(code).operator).toEqual('Limit');
});

// The variable of a derivative with the name of the parameter is the parameter.
test('the derivative in the parameter is taken at the argument', () => {
  expect(String(value('g(x) = x + D(x^3, x); g(5)'))).toEqual('80');
  expect(String(value('g(x) = x + D(x^3, x); limit(x => g(x), 2)'))).toEqual(
    '14'
  );
});

// A body with statements, a `match` or a condition on the elements, or that binds the name at two levels, does
// not replace the call: the call is evaluated.
test.each([
  ['g(x) = x + match 3 { x => x }; limit(t => g(t), 2)', '5'],
  ['g(x) = sum([x for x in [x, 1] if x > 1]); limit(t => g(t), 5)', '5'],
  ['g(x) = match x + 1 { x => x^2 }; limit(k => g(k), 2)', '9'],
  ['g(x) = 1 + do { let x = x + 1; x^2 }; limit(k => g(k), 2)', '10'],
  ['g(x) = 1 + do { x += 1; x^2 }; limit(k => g(k), 3)', '17'],
  ['g(x) = k => (match x + 1 { x => x*k }); limit(t => g(t)(2), 5)', '12'],
  [
    'g(x) = if x > 0 { x = 3; sum(x, (x, 1, 2)) + x } else { 1 }; limit(t => g(t), 5)',
    '6',
  ],
  ['g(x) = (x => integrate(x*2, (x, 0, x)))(x); limit(x => g(x), 5)', '25'],
  ['g(x) = x + (k => { let x = x * 2; k + x })(3); limit(t => g(t), 5)', '18'],
])('%s is %s', (code, expected) => {
  expect(String(value(code))).toEqual(expected);
});
