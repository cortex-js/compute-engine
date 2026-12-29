import { ComputeEngine } from '../../../../src/compute-engine';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../../src/epsil/execute-epsil';

// The variable of a factored polynomial is the name that the program wrote, so
// it cancels with that name, and an assumption about the name applies to it.
test.each([
  ['let p = factor(r, r)\nassume(r > 0)\n[p - r, p - r - 1]', '[0,-1]'],
  [
    'let p = factor(r^2 - 1, r)\nassume(r > 0)\n[p - (r - 1)*(r + 1), factor(r, r)/r]',
    '[0,1]',
  ],
  // The argument of a call takes the place of the parameter.
  ['function f(k) { factor(k^2 - 1, k) }\nf(y)', '(y - 1) * (y + 1)'],
])('%s', async (source, expected) => {
  for (const execute of [executeEpsil, executeEpsilAsync]) {
    const { value } = await execute(new ComputeEngine(), source);
    expect(String(value)).toBe(expected);
  }
});
