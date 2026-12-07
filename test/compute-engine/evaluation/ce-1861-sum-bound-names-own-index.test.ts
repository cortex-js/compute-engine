import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// CE-1861: the bound of a clause of `Sum` and `Product` is outside the scope
// of its own index, so in `sum(n, n in 1..n)` the `n` of the range is the
// program variable `n`. The clause is canonicalized in the scope of the sum,
// and the symbol of the bound made there resolved its name again from that
// scope, where the index hides the variable. Before, a statement of the
// program stayed unevaluated: the bound read the index, which has no value.

function epsil(source: string): unknown {
  return executeEpsil(new ComputeEngine(), source).value?.json;
}

describe('CE-1861 the bound of a sum that names its own index reads the program variable', () => {
  test('a sum or a product written as a statement', () => {
    expect(epsil('let n = 3\nsum(n, n in 1..n)')).toBe(6);
    expect(epsil('let n = 3\nproduct(n, n in 1..n)')).toBe(6);
    expect(epsil('let n = 3\n1 + sum(n, n in 1..n)')).toBe(7);
    expect(epsil('let n = 3\ndo { sum(n, n in 1..n) }')).toBe(6);
    expect(epsil('let n = 3\nsum(n^2, n in 1..n)')).toBe(14);
  });

  test('the other spellings of the clause', () => {
    expect(epsil('let n = 3\nSum(n, Limits(n, 1, n))')).toBe(6);
    expect(epsil('let n = 3\nsum(n, n, 1, n)')).toBe(6);
    expect(epsil('let n = 4\nIntegrate(n, Limits(n, 0, n))')).toBe(8);
  });

  test('a nested sum reads the index of the enclosing sum', () => {
    // The inner sum is 1 + … + n for n = 1, 2, 3.
    expect(epsil('let n = 3\nsum(sum(n, n in 1..n), n in 1..n)')).toBe(10);
  });

  test('the bound reads the value of the variable when the sum runs', () => {
    expect(epsil('let n = 3\nn = 5\nsum(n, n in 1..n)')).toBe(15);
    expect(
      epsil('let n = 3\nlet g = () => sum(n, n in 1..n)\nn = 4\ng()')
    ).toBe(10);
    expect(epsil('function f(n) { sum(n, n in 1..n) }\nf(4)')).toBe(10);
  });

  test('a bound boxed in an inner scope reads a later declaration there', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    ce.assign('n', 3);
    ce.pushScope();
    try {
      const upper = ce.box('n');
      const sum = ce.function('Sum', [
        'n',
        ce.function('Limits', ['n', 1, upper]),
      ]);
      expect(sum.evaluate().json).toBe(6);
      ce.declare('n', 'integer');
      ce.assign('n', 5);
      expect(sum.evaluate().json).toBe(15);
    } finally {
      ce.popScope();
    }
  });

  test('the value of a declaration, as before', () => {
    expect(epsil('let n = 3\nlet r = sum(n, n in 1..n)\nr')).toBe(6);
  });
});
