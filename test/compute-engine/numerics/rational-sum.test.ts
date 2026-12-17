import { engine as ce } from '../../utils';
import { add } from '../../../src/compute-engine/numerics/rationals';

// The two products of `a/b + c/d` can each be beyond the safe-integer range
// and cancel to a small sum, which the doubles give with a rounding error.
describe('A sum of rationals whose products cancel', () => {
  test('is exact', () => {
    expect(add([320194163917055, 1], [-614446488292587, 29])).toEqual([
      8671184265302008n,
      29n,
    ]);
    expect(add([1, 3], [1, 6])).toEqual([9, 18]);
  });

  test('is exact in an expression', () => {
    expect(
      ce
        .box(['Subtract', 320194163917055, ['Rational', 614446488292587, 29]])
        .evaluate().json
    ).toEqual(['Rational', 8671184265302008, 29]);
  });
});
