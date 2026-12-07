import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

// CE-2009: a function literal assigned to a symbol declared with a
// `broadcastable<T>` parameter receives `T` (a collection argument is applied
// element-wise), and a parameter typed by its index reads only requires the
// components it reads.

function assignTo(signature: string, value: MathJsonExpression): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('f', { signature });
  ce.assign('f', value);
  return ce;
}

const readFirst: MathJsonExpression = [
  'Function',
  ['Add', ['At', 'p', 1], 'n'],
  'p',
  'n',
];

describe('CE-2009: assignment at a broadcastable point parameter', () => {
  test('the witness: a body that reads p[1] is accepted', () => {
    const ce = assignTo(
      '(broadcastable<tuple<number, number>>, integer) -> unknown',
      readFirst
    );
    expect(
      ce
        .box(['f', ['Tuple', 3, 4], 2])
        .evaluate()
        .toString()
    ).toBe('5');
    expect(
      ce
        .box(['f', ['List', ['Tuple', 3, 4], ['Tuple', 5, 6]], 2])
        .evaluate()
        .toString()
    ).toBe('[5,7]');
  });

  test('a parameter annotated with the point type is accepted', () => {
    const ce = assignTo(
      '(broadcastable<tuple<number, number>>, integer) -> unknown',
      [
        'Function',
        ['Add', ['At', 'p', 1], 'n'],
        ['Typed', 'p', "'tuple<number, number>'"],
        'n',
      ]
    );
    expect(
      ce
        .box(['f', ['Tuple', 3, 4], 2])
        .evaluate()
        .toString()
    ).toBe('5');
  });

  test('a read past the declared point is refused', () => {
    expect(() =>
      assignTo('(broadcastable<tuple<number, number>>, integer) -> unknown', [
        'Function',
        ['Add', ['At', 'p', 3], 'n'],
        'p',
        'n',
      ])
    ).toThrow(/not compatible/);
  });

  test('a read whose component the declared point does not admit is refused', () => {
    expect(() =>
      assignTo(
        '(broadcastable<tuple<string, number>>, integer) -> unknown',
        readFirst
      )
    ).toThrow(/not compatible/);
  });

  test('a body that takes the collection whole is still refused', () => {
    expect(() =>
      assignTo('(broadcastable<real>) -> unknown', [
        'Function',
        ['Length', 'p'],
        'p',
      ])
    ).toThrow(/not compatible/);
  });
});
