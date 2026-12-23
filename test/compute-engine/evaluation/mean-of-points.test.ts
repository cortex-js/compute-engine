/**
 * `Mean` of a collection of points is the point whose coordinate `i` is the
 * mean of the coordinates `i` of the points (CE-2253). The rules of `Mean`
 * for a `NaN`, a complex, a symbolic or an empty datum apply to each
 * coordinate. A collection whose points do not all have the same dimension,
 * or that mixes points and numbers, is an `incompatible-type` error.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';
import { compile } from '../../../src/compile';
import type { MathJsonExpression } from '../../../src/math-json';

const ce = new ComputeEngine();

function mean(...ops: MathJsonExpression[]): {
  type: string;
  value: string;
  N: string;
} {
  const e = ce.box(['Mean', ...ops]);
  return {
    type: e.type.toString(),
    value: e.evaluate().toString(),
    N: e.N().toString(),
  };
}

const pts = (...ps: MathJsonExpression[][]): MathJsonExpression => [
  'List',
  ...ps.map((p) => ['Tuple', ...p] as MathJsonExpression),
];

describe('Mean of points', () => {
  test('the witness of the issue: two points of dimension 3', () => {
    expect(mean(pts([44, 201, 180], [247, 225, 20]))).toEqual({
      type: 'tuple<nan | rational, nan | rational, nan | rational>',
      value: '(291/2, 213, 100)',
      N: '(145.5, 213, 100)',
    });
  });

  test('a list of numbers keeps its mean', () => {
    expect(mean(['List', 1, 2, 6]).value).toBe('3');
    expect(mean(['List', 1, 2, 6]).type).toBe('nan | rational');
  });

  test('several operands form one sample', () => {
    expect(mean(pts([1, 2], [3, 6]), pts([5, 7])).value).toBe('(3, 5)');
    // An empty operand holds no point.
    expect(mean(pts([1, 2], [3, 4]), ['List'])).toMatchObject({
      type: 'tuple<nan | rational, nan | rational>',
      value: '(2, 3)',
    });
    expect(mean(['List'], ['List']).value).toBe('NaN');
  });

  test('each coordinate follows the rules of `Mean`', () => {
    expect(mean(pts([1.5, 2], ['NaN', 6])).value).toBe('(NaN, 4)');
    expect(mean(pts([1, 2], [['Complex', 1, 1], 6])).value).toBe(
      '((1 + 1/2i), 4)'
    );
    expect(mean(pts([1, 2], ['x', 6])).value).toBe('(Mean([1,x]), 4)');
    expect(mean(pts(['a', 'b'], ['c', 'd']))).toMatchObject({
      type: 'tuple<number, number>',
      value: '(Mean([a,c]), Mean([b,d]))',
    });
    expect(mean(pts(['Pi', 2], [3, 6])).N).toBe('(3.07079632679489661923, 4)');
  });

  test('an absent point, and `Nothing`', () => {
    const absent = mean(['List', ['Tuple', 1, 2], 'Missing', ['Tuple', 3, 4]]);
    expect(absent.type).toBe('tuple<number, number>');
    expect(absent.value).toBe(
      ce
        .box([
          'Tuple',
          ['Mean', ['List', 1, 'Missing', 3]],
          ['Mean', ['List', 2, 'Missing', 4]],
        ])
        .evaluate()
        .toString()
    );
    expect(
      mean(['List', ['Tuple', 1, 2], 'Nothing', ['Tuple', 3, 4]]).value
    ).toMatch(/^Error\(ErrorCode\("incompatible-type", "number", "nothing"/);
  });

  test('a set of points', () => {
    expect(mean(['Set', ['Tuple', 1, 2], ['Tuple', 3, 4]]).value).toBe(
      '(2, 3)'
    );
  });

  test('points of two dimensions, or points and numbers, are an error', () => {
    expect(mean(pts([1, 2], [3, 6, 1])).value).toMatch(
      /^Error\(ErrorCode\("incompatible-type"/
    );
    expect(mean(['List', ['Tuple', 1, 2], 3]).value).toMatch(
      /^Error\(ErrorCode\("incompatible-type"/
    );
  });

  test('a symbol declared as a list of points', () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<tuple<real, real>>');
    expect(ce.box(['Mean', 'L']).type.toString()).toBe(
      'tuple<nan | real, nan | real>'
    );
    expect(ce.box(['Mean', 'L']).evaluate().toString()).toBe('Mean(L)');
    ce.assign('L', ce.box(pts([1, 2], [3, 4])));
    expect(ce.box(['Mean', 'L']).evaluate().toString()).toBe('(2, 3)');
    // The empty list has no point: each coordinate is the mean of no datum.
    ce.assign('L', ce.box(['List']));
    expect(ce.box(['Mean', 'L']).evaluate().toString()).toBe('(NaN, NaN)');
  });

  test('the type of `Mean` has a tuple arm only when an operand may hold points', () => {
    const typeOf = (t: string) => {
      const ce = new ComputeEngine();
      ce.declare('V', t);
      return ce.box(['Mean', 'V']).type.toString();
    };
    expect(typeOf('list<real>')).toBe('nan | real');
    expect(typeOf('collection<number>')).toBe('number');
    expect(typeOf('list')).toBe('number | tuple');
    expect(typeOf('value')).toBe('number | tuple');
    expect(typeOf('any')).toBe('number | tuple');
    // A free symbol is read as numbers, as `Add` reads it.
    const ce = new ComputeEngine();
    expect(ce.box(['Mean', 'Q']).type.toString()).toBe('number');
    expect(ce.box(['Sin', ['Mean', 'Q']]).type.toString()).toBe('number');
    // The elements of a list of free symbols are inferred as numbers.
    const e = ce.box(['Mean', ['List', 'p', 'q']]);
    if (!isFunction(e, 'Mean') || !isFunction(e.ops[0], 'List'))
      throw new Error('Expected Mean(List(p, q))');
    expect(e.ops[0].ops[0].type.toString()).toBe('number');
    expect(e.type.toString()).toBe('number');
  });

  test('the mean of a blend over a list of points (art/ifnnzttcqg)', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'b',
      ce.box([
        'Function',
        ['Add', 'c1', ['Multiply', 't', ['Subtract', 'c2', 'c1']]],
        'c1',
        'c2',
        't',
      ])
    );
    ce.assign('P', ce.box(['Tuple', 1, 2, 3]));
    ce.assign(
      'L',
      ce.box(pts([44, 201, 180], [247, 225, 20], [255, 67, 123], [26, 39, 232]))
    );
    ce.assign('T', ce.box(['List', 0.1, 0.2, 0.5, 0.9]));
    const m = ce.box(['Mean', ['b', 'P', 'L', 'T']]);
    expect(m.type.toString()).toBe('tuple<nan | real, nan | real, nan | real>');
    expect(m.evaluate().toString()).toBe('(51.75, 34.575, 74.8)');
  });

  test('a user function that passes its parameter to `Mean`', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Function', ['Mean', 'xs'], 'xs']));
    // An untyped parameter is read as numbers in the signature of `h`, as
    // at `Sum`; a call is typed from its argument.
    expect(ce.box('h').type.toString()).toBe(
      '(xs: collection<number> | collection<tuple> | value) -> number'
    );
    const call = ce.box(['h', pts([1, 2], [3, 4])]);
    expect(call.type.toString()).toBe('tuple<nan | rational, nan | rational>');
    expect(call.evaluate().toString()).toBe('(2, 3)');
  });

  describe('points that an operator with only an `evaluateAsync` handler computes (CE-4153)', () => {
    // `slowF(x)` is `x - 1`; `calls` records each `x`.
    function asyncEngine() {
      const ce = new ComputeEngine();
      const calls: number[] = [];
      ce.declare('slowF', {
        signature: '(integer) -> integer',
        evaluateAsync: async (ops, { engine: e }) => {
          calls.push(ops[0].re);
          return e.number(ops[0].re - 1);
        },
      });
      return { ce, calls };
    }
    const map = (
      body: MathJsonExpression,
      ...xs: number[]
    ): MathJsonExpression => ['Map', ['Function', body, 'x'], ['List', ...xs]];
    const point: MathJsonExpression = ['Tuple', ['slowF', 'x'], 'x'];
    // `first` for the element 1, and `rest` for the others.
    const split = (
      first: MathJsonExpression,
      rest: MathJsonExpression
    ): MathJsonExpression => ['If', ['Less', 'x', 2], first, rest];

    test('the witness of the issue', async () => {
      const { ce, calls } = asyncEngine();
      const e = ce.box(['Mean', map(point, 1, 2)]);
      expect((await e.evaluateAsync()).json).toEqual([
        'Tuple',
        ['Rational', 1, 2],
        ['Rational', 3, 2],
      ]);
      expect(calls).toEqual([1, 2]);
      expect(
        (await e.evaluateAsync({ numericApproximation: true })).toString()
      ).toBe('(0.5, 1.5)');
    });

    test('a view of the points', async () => {
      const { ce } = asyncEngine();
      const pts = map(point, 1, 2, 3);
      for (const [view, value] of [
        [['Take', pts, 2], '(1/2, 3/2)'],
        [['Reverse', pts], '(1, 2)'],
        [['Filter', pts, ['Function', 'True', 'p']], '(1, 2)'],
      ] as [MathJsonExpression, string][])
        expect((await ce.box(['Mean', view]).evaluateAsync()).toString()).toBe(
          value
        );
    });

    test('an absent point is an absent datum of each coordinate', async () => {
      const { ce } = asyncEngine();
      for (const body of [split(point, 'Missing'), split('Missing', point)])
        expect(
          (await ce.box(['Mean', map(body, 1, 2, 3)]).evaluateAsync()).json
        ).toEqual(['Tuple', 'Missing', 'Missing']);
    });

    test.each([
      ['a point and a number', split(point, ['slowF', 'x'])],
      ['a number and a point', split(['slowF', 'x'], point)],
      [
        'points of two dimensions',
        split(point, ['Tuple', ['slowF', 'x'], 1, 2]),
      ],
      ['a point and a string', split(point, ['String', 'x'])],
      ['a point with a string', ['Tuple', ['slowF', 'x'], "'a'"]],
    ] as [string, MathJsonExpression][])(
      '%s: the error of `evaluate()`',
      async (_name, body) => {
        const { ce } = asyncEngine();
        ce.declare('fastF', {
          signature: '(integer) -> integer',
          evaluate: (ops, { engine: e }) => e.number(ops[0].re - 1),
        });
        const sync = JSON.parse(
          JSON.stringify(body).replaceAll('slowF', 'fastF')
        ) as MathJsonExpression;
        const expected = ce.box(['Mean', map(sync, 1, 2, 3)]).evaluate();
        expect(expected.toString()).toMatch(
          /^Error\(ErrorCode\("incompatible-type", "number"/
        );
        const value = await ce
          .box(['Mean', map(body, 1, 2, 3)])
          .evaluateAsync();
        expect(value.json).toEqual(expected.json);
      }
    );

    test('a coordinate that is not a number: the other mean reads every point', async () => {
      const { ce } = asyncEngine();
      // The points are `(1, 0)`, `("a", 1)` and `(3, 2)`.
      ce.declare('k', {
        signature: '(integer) -> unknown',
        evaluate: (ops, { engine: e }) =>
          ops[0].re === 2 ? e.string('a') : ops[0],
      });
      const m = await ce
        .box(['Mean', map(['Tuple', ['k', 'x'], ['slowF', 'x']], 1, 2, 3)])
        .evaluateAsync();
      if (!isFunction(m, 'Tuple')) throw new Error('Expected a tuple');
      expect(m.ops[0].operator).toBe('Error');
      expect(m.ops[1].json).toEqual(1);
    });

    test('a point with no value yet: the unevaluated mean keeps every point', async () => {
      const { ce } = asyncEngine();
      ce.declare('P', 'tuple<integer, integer>');
      ce.declare('c', 'real');
      const results: string[] = [];
      const means = [];
      for (const body of [
        split('P', point),
        ['If', ['Equal', 'x', 2], 'P', point],
        ['If', ['Greater', 'c', 0], point, ['Tuple', 0, ['slowF', 'x']]],
        ['Add', 'P', point],
      ] as MathJsonExpression[]) {
        const m = await ce.box(['Mean', map(body, 1, 2, 3)]).evaluateAsync();
        expect(m.operator).toBe('Mean');
        means.push(m);
      }
      ce.assign('P', ce.box(['Tuple', 5, 5]));
      ce.assign('c', 1);
      for (const m of means) results.push((await m.evaluateAsync()).toString());
      expect(results).toEqual(['(8/3, 10/3)', '(7/3, 3)', '(1, 2)', '(6, 7)']);
    });

    test('a statistic that refuses points stops at the first one', async () => {
      const { ce, calls } = asyncEngine();
      ce.declare('slowPoint', {
        signature: '(integer) -> any',
        evaluateAsync: async (ops, { engine: e }) => {
          calls.push(ops[0].re);
          return e.tuple(ops[0], ops[0]);
        },
      });
      for (const name of ['Median', 'Variance', 'StandardDeviation', 'Mode']) {
        calls.length = 0;
        const value = await ce
          .box([name, ['Map', 'slowPoint', ['List', 1, 2, 3]]])
          .evaluateAsync();
        expect(value.toString()).toMatch(
          /^Error\(ErrorCode\("incompatible-type", "number", "tuple/
        );
        expect(calls).toEqual([1]);
      }
    });
  });

  test('JavaScript averages coordinates, GLSL and interval-js decline', () => {
    const ce = new ComputeEngine();
    ce.declare('M', 'list<tuple<real, real>>');
    for (const expr of [pts([1, 2], [3, 6]), 'M'] as MathJsonExpression[]) {
      const r = compile(ce.box(['Mean', expr]), { fallback: false });
      expect(
        r.run!({
          M: [
            [1, 2],
            [3, 6],
          ],
        })
      ).toEqual([2, 4]);
      for (const to of ['glsl', 'interval-js'] as const) {
        expect(() =>
          compile(ce.box(['Mean', expr]), { to, fallback: false })
        ).toThrow();
      }
    }
  });
});
