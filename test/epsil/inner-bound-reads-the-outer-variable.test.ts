import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// The bounds of an inner sum or integral read the variable of the `limit` or the
// `Integrate` around it, also when the inner index has the same name. The name of
// the index then does not change the result.

const value = (code: string) => executeEpsil(new ComputeEngine(), code).value;

test.each([
  ['limit(x => sum(1, (INDEX, 1, floor(x))), 2)'],
  ['limit(x => sum(INDEX, (INDEX, 1, 2 + floor(x))), 1)'],
  ['limit(x => length([INDEX for INDEX in 1..(3 + floor(x))]), 1)'],
  ['limit(x => length(Set(INDEX, Element(INDEX, 1..(3 + floor(x))))), 1)'],
  ['limit(x => integrate(INDEX, (INDEX, 0, floor(x))), 2)'],
])('a jump in the bound has no limit: %s', (code) => {
  expect(value(code.replaceAll('INDEX', 'x')).operator).toEqual('Limit');
  expect(value(code.replaceAll('INDEX', 'j')).operator).toEqual('Limit');
});

test.each([
  ['limit(x => sum(INDEX, (INDEX, 1, floor(1 - 1/x))), PositiveInfinity)', 0],
  ['limit(x => sum(INDEX, (INDEX, 1, 2 + floor(x))), 1/2)', 3],
  ['Integrate(sum(1, (INDEX, 1, 1 + floor(x))), (x, 0, 3))', 6],
  ['Integrate(integrate(1, (INDEX, 0, abs(x - 1))), (x, 0, 2))', 1],
  ['Integrate(sum(INDEX, (INDEX, 1, 2)) * abs(x), (x, -1, 1))', 3],
])('%s is %j', (code, expected) => {
  expect(value(code.replaceAll('INDEX', 'x')).json).toEqual(expected);
  expect(value(code.replaceAll('INDEX', 'j')).json).toEqual(expected);
});
