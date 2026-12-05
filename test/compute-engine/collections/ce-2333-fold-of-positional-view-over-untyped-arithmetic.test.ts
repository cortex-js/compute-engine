import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// CE-2333: in a function whose parameters have no declared type, `u + v` is
// typed `number`, and its value is a list when `u` and `v` are bound to
// lists. A fold (`Sum`, `Reduce`, `Max`) that holds a positional view over
// it (`Rest`, `Take`, `Reverse`), directly or under a `Map`, returned the
// view unevaluated: the overloaded signature of the view (one arm for a
// string, one for an indexed collection) was not read as a source slot, and
// the walk of `Take(u + v, 1)`, whose count is bounded by its literal,
// cannot read the elements of `u + v`. The view is now evaluated before the
// fold reads it.
//

type Json = MathJsonExpression;

const L: Json = ['List', 1, 2];
const M: Json = ['List', 3, 4];
const double: Json = ['Function', ['Multiply', 2, 'x'], 'x'];
const sum: Json = ['Add', 'u', 'v'];

const call = (body: Json, args: Json[] = [L, M]): Json => [
  'Apply',
  ['Function', body, 'u', 'v'],
  ...args,
];

describe('CE-2333: a fold of a positional view over arithmetic on untyped parameters', () => {
  test.each<[string, Json, unknown]>([
    ['the witness: Sum of a Rest', call(['Sum', ['Rest', sum]]), 6],
    ['Sum of a Take', call(['Sum', ['Take', sum, 1]]), 4],
    ['Sum of a Reverse', call(['Sum', ['Reverse', sum]]), 10],
    ['Sum of a Drop', call(['Sum', ['Drop', sum, 1]]), 6],
    ['Sum of a Most', call(['Sum', ['Most', sum]]), 4],
    ['Reduce of a Rest', call(['Reduce', ['Rest', sum], 'Add']), 6],
    ['Product of a Rest', call(['Product', ['Rest', sum]]), 6],
    [
      'Sum of a Map of a Rest',
      call(['Sum', ['Map', double, ['Rest', sum]]]),
      12,
    ],
    [
      'Sum of a Map of a Reverse',
      call(['Sum', ['Map', double, ['Reverse', sum]]]),
      20,
    ],
    [
      'Max of a Map of a Take',
      call(['Max', ['Map', double, ['Take', sum, 1]]]),
      8,
    ],
    [
      'Sum of a Take of a Rest',
      call(
        ['Sum', ['Take', ['Rest', sum], 1]],
        [
          ['List', 1, 2, 5],
          ['List', 3, 4, 6],
        ]
      ),
      6,
    ],
  ])('%s', async (_, expr, expected) => {
    const ce = new ComputeEngine();
    expect(ce.expr(expr).evaluate().json).toEqual(expected);
    expect((await ce.expr(expr).evaluateAsync()).json).toEqual(expected);
  });

  test('numbers for the parameters are an incompatible-type error, as before', () => {
    const ce = new ComputeEngine();
    for (const body of [
      ['Sum', ['Rest', sum]],
      ['Sum', ['Take', sum, 1]],
    ] as Json[]) {
      const result = ce.expr(call(body, [1, 2])).evaluate();
      expect(result.operator).toBe('Error');
      expect(JSON.stringify(result.json)).toContain('incompatible-type');
    }
  });
});
