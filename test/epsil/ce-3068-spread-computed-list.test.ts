import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3068: a spread in a call argument list splices a finite list held in a
// lazy form (a comprehension, a `map`, a range) as it splices a `List`
// literal (`_spliceSpreadOps` in `boxed-function.ts`).
//

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3068 SPREAD OF A COMPUTED LIST', () => {
  test('the witness', () => {
    expect(
      value(
        'let ys = [k for k in 1..3]\nf(a, b, c) = a + b + c\n(f(...ys), max(1, ...ys), max(1, ...map(k => k, [1, 2, 3])))'
      )
    ).toBe('(6, 3, 3)');
  });

  test.each([
    ['max(1, ...(1..4))', '4'],
    ['f(a, b, c) = a + b + c\nf(...(1..3))', '6'],
    ['g(...r) = r\ng(...[k^2 for k in 1..3])', '[1,4,9]'],
    // A list literal and a tuple splice as before.
    ['f(a, b, c) = a + b + c\nf(...[1, 2, 3])', '6'],
    ['f(a, b, c) = a + b + c\nf(...(1, 2, 3))', '6'],
  ])('%s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test.each([
    // An infinite collection is not walked: the call stays symbolic.
    ['g(...r) = r\ng(...(1..oo))', 'g(Spread(1..oo))'],
    ['g(...r) = r\ng(...cycle([1, 2]))', 'g(Spread(Cycle([1,2])))'],
    // The elements are not known, although their number is.
    [
      'g(...r) = length([...r])\ng(...linspace(a, 1, 3))',
      'g(Spread(Linspace(a, 1, 3)))',
    ],
    // A symbol with no value stays symbolic.
    ['max(1, ...q)', 'max(1, Spread(q))'],
  ])('stays symbolic: %s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });
});
