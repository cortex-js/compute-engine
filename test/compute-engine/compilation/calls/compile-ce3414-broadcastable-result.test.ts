/**
 * CE-3414: a function whose stated result is `broadcastable<T>`, called with
 * a list that its parameter binds whole, compiles when `T` or a list of `T`
 * admits the value of the body. An imported Desmos function that returns a
 * point has the result `broadcastable<collection<number> | integer | tuple>`.
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../../src/math-json/types';

type Json = MathJsonExpression;

const POINT_OR_NUMBERS = 'broadcastable<collection<number> | integer | tuple>';

/** `F(P) = 10 (M - P) / |P - M|^3`, of `neyret/3eiljfuzoa`. */
const FIELD: Json = [
  'Multiply',
  10,
  [
    'Divide',
    ['Subtract', 'M', 'P'],
    [
      'Power',
      [
        'Add',
        ['Square', ['Subtract', ['PointX', 'P'], ['PointX', 'M']]],
        ['Square', ['Subtract', ['PointY', 'P'], ['PointY', 'M']]],
      ],
      ['Rational', 3, 2],
    ],
  ],
];

function engine(body: Json, parameter: string, result: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('M', ce.box(['Tuple', 3.11, 1.83]));
  ce.assign(
    'Q',
    ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4], ['Tuple', 0.5, 1]])
  );
  ce.declare('F', `(P: ${parameter}) -> ${result}`);
  ce.assign(
    'F',
    ce.box([
      'Function',
      ['Block', ['Typed', body, `'${result}'`]],
      ['Typed', 'P', `'${parameter}'`],
    ])
  );
  return ce;
}

/** Numbers to 9 digits, in nested arrays. */
function plain(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(plain);
  return typeof x === 'number' ? Number(x.toPrecision(9)) : x;
}

function interpreted(x: Expression): unknown {
  if (x.operator === 'List' || x.operator === 'Tuple')
    return x.ops!.map(interpreted);
  return plain(x.re);
}

function run(ce: ComputeEngine, expr: Json): unknown {
  const r = compile(ce.box(expr), { to: 'javascript', fallback: false });
  return plain((r.run as (v: object) => unknown)({}));
}

describe('CE-3414: a stated `broadcastable` result at a list bound whole', () => {
  test.each([POINT_OR_NUMBERS, 'broadcastable<tuple>'])(
    'a function of a point, result `%s`',
    (result) => {
      const ce = engine(FIELD, 'collection<any> | tuple', result);
      const origin: Json = ['F', ['Tuple', 0, 0]];
      for (const x of [
        ['F', 'Q'],
        origin,
        ['Subtract', ['F', 'Q'], origin],
      ] as Json[])
        expect(run(ce, x)).toEqual(interpreted(ce.box(x).N()));
      expect(run(ce, ['F', 'Q'])).toEqual([
        [2.22443664, -0.179220013],
        [0.107236266, -2.11547907],
        [1.27046223, 0.404016725],
      ]);
    }
  );

  test('a flat list of numbers', () => {
    const ce = engine(
      ['Multiply', 2, 'P'],
      'collection<any> | tuple',
      POINT_OR_NUMBERS
    );
    const x: Json = ['F', ['List', 1, 2.5, 4]];
    expect(run(ce, x)).toEqual([2, 5, 8]);
    expect(interpreted(ce.box(x).N())).toEqual([2, 5, 8]);
  });

  test('a result that does not admit a list of points declines', () => {
    const ce = engine(
      FIELD,
      'collection<any> | tuple',
      'broadcastable<number>'
    );
    expect(() => run(ce, ['F', 'Q'])).toThrow(/a body of `F` that is not/);
  });
});
