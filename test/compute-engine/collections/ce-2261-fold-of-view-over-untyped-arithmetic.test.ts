import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// CE-2261: in a function whose parameters have no declared type, `u + v` is
// typed `number` (with `u: any, v: any`, `any`), and its value is a list when
// `u` and `v` are bound to lists. A fold (`Sum`, `Reduce`, `Product`) that
// holds a lazy view over it, `Sum(Map(f, u + v))`, found the view not known
// to be finite and returned it unevaluated. The source of the view is now
// evaluated once before the fold reads it.
//

type Json = MathJsonExpression;

const L: Json = ['List', 1, 2];
const M: Json = ['List', 3, 4];
const double: Json = ['Function', ['Multiply', 2, 'x'], 'x'];
const above4: Json = ['Function', ['Greater', 'x', 4], 'x'];
const anyU: Json = ['Typed', 'u', "'any'"];
const anyV: Json = ['Typed', 'v', "'any'"];

const call = (body: Json, params: Json[], args: Json[]): Json => [
  'Apply',
  ['Function', body, ...params],
  ...args,
];

describe('CE-2261: a fold of a view over arithmetic on untyped parameters', () => {
  test.each<[string, Json, unknown]>([
    [
      'the witness: Sum of a Map',
      call(['Sum', ['Map', double, ['Add', 'u', 'v']]], ['u', 'v'], [L, M]),
      20,
    ],
    [
      'Reduce of a Map',
      call(
        ['Reduce', ['Map', double, ['Add', 'u', 'v']], 'Add'],
        ['u', 'v'],
        [L, M]
      ),
      20,
    ],
    [
      'Reduce of a Map, parameters declared any',
      call(
        ['Reduce', ['Map', double, ['Add', 'u', 'v']], 'Add'],
        [anyU, anyV],
        [L, M]
      ),
      20,
    ],
    [
      'Sum of a Map, parameters declared any',
      call(['Sum', ['Map', double, ['Add', 'u', 'v']]], [anyU, anyV], [L, M]),
      20,
    ],
    [
      'Product of a Map',
      call(
        ['Product', ['Map', double, ['Multiply', 'u', 'v']]],
        ['u', 'v'],
        [L, M]
      ),
      96,
    ],
    [
      'Sum of a Map, one parameter',
      call(
        ['Sum', ['Map', double, ['Multiply', 2, 'u']]],
        ['u'],
        [['List', 1, 2, 3]]
      ),
      24,
    ],
    [
      'Sum of a Filter',
      call(['Sum', ['Filter', ['Add', 'u', 'v'], above4]], ['u', 'v'], [L, M]),
      6,
    ],
    [
      'Reduce of a Filter',
      call(
        ['Reduce', ['Filter', ['Add', 'u', 'v'], above4], 'Add'],
        ['u', 'v'],
        [L, M]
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
    const result = ce
      .expr(
        call(['Sum', ['Map', double, ['Add', 'u', 'v']]], ['u', 'v'], [3, 4])
      )
      .evaluate();
    expect(result.operator).toBe('Error');
    expect(JSON.stringify(result.json)).toContain('incompatible-type');
  });
});
