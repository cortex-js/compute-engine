import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { compile } from '../../../src/compile';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';

//
// CE-1246. The index reads of a bare parameter type it as a tuple
// (`L ↦ L[1] + L` types `L` as `tuple<number>`), but they do not prove that
// the argument is a point: a list is read the same way. So a sum of such a
// parameter and a scalar is not the `scalar + tuple` mistake that `Add`
// rejects at boxing. The function is defined, and its value on a list is the
// element-wise sum. On a point, the evaluation still gives the error.
//

const BODY: MathJsonExpression = ['Add', ['At', 'L', 1], 'L'];

function engineWithM(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('m', ce.box(['Function', BODY, 'L']));
  return ce;
}

describe('a bare parameter read by index and used in a sum', () => {
  test('the function literal is valid and its result type is not error', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', BODY, 'L']);
    expect(f.isValid).toBe(true);
    expect(f.type.toString()).toBe(
      '(L: tuple<number>) -> number | tuple<number>'
    );
  });

  test('a call on a list adds the element to each element', () => {
    const ce = engineWithM();
    expect(ce.box(['m', ['List', 3, 4]]).evaluate().json).toEqual([
      'List',
      6,
      7,
    ]);
    expect(ce.box(['m', ['List', 3, 4, 10]]).evaluate().json).toEqual([
      'List',
      6,
      7,
      13,
    ]);
  });

  test('a numeric evaluation of a call on a list gives the same sum', () => {
    const ce = engineWithM();
    const values = (json: MathJsonExpression) => {
      const r = ce.box(json).N();
      return isFunction(r, 'List') ? r.ops.map((x) => x.re) : r.json;
    };
    expect(values(['m', ['List', 1, 2]])).toEqual([2, 3]);
    expect(values(['N', ['m', ['List', 1, 2]]])).toEqual([2, 3]);
    // A read of the second element. Its function was already valid, and its
    // numeric evaluation gave the same error.
    ce.assign('h', ce.box(['Function', ['Add', ['At', 'L', 2], 'L'], 'L']));
    expect(values(['h', ['List', 1, 2]])).toEqual([3, 4]);
  });

  test.each([
    [
      ['Subtract', 'L', ['At', 'L', 1]],
      [0, 1],
    ],
    [
      ['Subtract', ['At', 'L', 1], 'L'],
      [0, -1],
    ],
    [
      ['Add', ['At', 'L', 1], ['Negate', 'L']],
      [0, -1],
    ],
    [
      ['Add', ['At', 'L', 1], ['Multiply', 2, 'L']],
      [9, 11],
    ],
  ] as [MathJsonExpression, number[]][])(
    'the arithmetic of the list beside the element is element-wise: %j',
    (body, expected) => {
      const ce = new ComputeEngine();
      ce.assign('f', ce.box(['Function', body, 'L']));
      expect(ce.box('f').type.toString()).toBe(
        '(L: tuple<number>) -> number | tuple<number>'
      );
      for (const r of [
        ce.box(['f', ['List', 3, 4]]).evaluate(),
        ce.box(['f', ['List', 3, 4]]).N(),
      ]) {
        expect(isFunction(r, 'List') ? r.ops.map((x) => x.re) : r.json).toEqual(
          expected
        );
      }
    }
  );

  test('a numeric evaluation evaluates the parameter before a list co-operand broadcasts', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box(['Function', ['Add', ['At', 'L', 1], 'L', ['Range', 1, 2]], 'L'])
    );
    expect(ce.box(['f', ['List', 3, 4]]).evaluate().json).toEqual([
      'List',
      7,
      9,
    ]);
    const n = ce.box(['f', ['List', 3, 4]]).N();
    expect(isFunction(n, 'List') ? n.ops.map((x) => x.re) : n.json).toEqual([
      7, 9,
    ]);
  });

  test('a call on a point is still the scalar + tuple error', () => {
    const ce = engineWithM();
    expect(ce.box(['m', ['Tuple', 3, 4]]).evaluate().json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'tuple'", "'number'"],
    ]);
    ce.declare('p', 'tuple<number, number>');
    expect(ce.box(['m', 'p']).evaluate().operator).toBe('Error');
  });

  test('a declared or annotated point beside a scalar is still rejected at boxing', () => {
    const ce = new ComputeEngine();
    ce.declare('T', 'tuple<number>');
    expect(ce.box(['Add', ['At', 'T', 1], 'T']).operator).toBe('Error');
    expect(
      ce.box(['Function', BODY, ['Typed', 'L', "'tuple<number>'"]]).isValid
    ).toBe(false);
  });

  test('compiled code declines the call', () => {
    const ce = engineWithM();
    ce.declare('x', 'list<number>');
    expect(() => compile(ce.box(['m', 'x']), { fallback: false })).toThrow(
      /Could not compile/
    );
  });
});
