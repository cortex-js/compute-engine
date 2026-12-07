import { ComputeEngine } from '../../../src/compute-engine';

//
// CE-1950: a written list of two operands in an `Element` clause is a range
// when both operands are integers. A bound that is a symbol with an assigned
// value was not evaluated, so `[1, n]` with `n := 3` held 1 and 3, and
// `[1, 3]` held 1, 2 and 3. The bound is now evaluated, as the bound of a
// `Range` is.
//

describe('CE-1950 WRITTEN RANGE WITH AN ASSIGNED BOUND', () => {
  const ce = new ComputeEngine();
  ce.assign('n', 3);

  test('A set comprehension over [1, n] holds every integer from 1 to n', () => {
    const e = ce.expr([
      'Set',
      'k',
      ['Condition', ['Element', 'k', ['List', 1, 'n']]],
    ]);
    expect(e.evaluate().json).toEqual(['Set', 1, 2, 3]);
  });

  test('A sum over [1, n] is the sum over [1, 3]', () => {
    const value = (domain: unknown) =>
      ce.expr(['Sum', 'k', ['Element', 'k', domain]] as any).evaluate().json;
    expect(value(['List', 1, 'n'])).toEqual(6);
    expect(value(['List', 1, 'n'])).toEqual(value(['List', 1, 3]));
  });

  test('A bound that is an expression is evaluated', () => {
    const e = ce.expr([
      'Set',
      'k',
      ['Condition', ['Element', 'k', ['List', ['Subtract', 'n', 1], 'n']]],
    ]);
    expect(e.evaluate().json).toEqual(['Set', 2, 3]);
  });

  test('A bound with no value keeps the two elements', () => {
    const e = ce.expr([
      'Set',
      'k',
      ['Condition', ['Element', 'k', ['List', 1, 'm']]],
    ]);
    expect(e.evaluate().json).toEqual(['Set', 1, 'm']);
  });

  test('A decreasing pair with an assigned bound is the two values, as [3, 1] is', () => {
    const value = (domain: unknown) =>
      ce
        .expr(['Set', 'k', ['Condition', ['Element', 'k', domain]]] as any)
        .evaluate().json;
    expect(value(['List', 'n', 1])).toEqual(value(['List', 3, 1]));
  });
});
