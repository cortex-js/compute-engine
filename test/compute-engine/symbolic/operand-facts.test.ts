import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';

//
// Facts that a declared type, an assumption or the written form proves: an
// integer is its own Floor, Ceil, Round and Truncate, a real is its own real
// part and conjugate, and a factor divides a product. `evaluate()` and
// `simplify()` give the same result. A change of form (an integer term that
// leaves Floor) is made by `simplify()` only.
//

const ce = new ComputeEngine();
for (const s of ['a', 'b', 'k']) ce.declare(s, 'integer');
ce.declare('r', 'real');
ce.declare('y', 'real');
ce.declare('w', 'complex');
ce.assume(ce.box(['Greater', 'p', 0]));
ce.assume(ce.box(['LessEqual', 'q', 0]));

const str = (json: unknown, how: 'evaluate' | 'N' | 'simplify'): string =>
  ce
    .box(json as never)
    [how]()
    .toString();

describe('Facts from declared integers, reals and assumptions', () => {
  // [expression, the result of evaluate(), .N() and simplify()]
  const cases: [unknown[], string][] = [
    [['Floor', 'a'], 'a'],
    [['Ceil', 'a'], 'a'],
    [['Round', 'a'], 'a'],
    [['Truncate', 'a'], 'a'],
    [['Fract', 'a'], '0'],
    [['Floor', ['Add', 'a', 'b']], 'a + b'],
    [['Round', ['Multiply', 2, 'a']], '2a'],
    [['Divides', 'a', ['Multiply', 'a', 'b']], 'True'],
    [['Divides', 'a', ['Multiply', 'a', 'b', 'k']], 'True'],
    [['Divides', 'a', 'a'], 'True'],
    [['Divides', 'a', ['Negate', 'a']], 'True'],
    [['Divides', 'a', ['Power', 'a', 2]], 'True'],
    [['Divides', 3, ['Multiply', 6, 'k']], 'True'],
    [['NotDivides', 'a', ['Multiply', 'a', 'b']], 'False'],
    [['Re', 'r'], 'r'],
    [['Im', 'r'], '0'],
    [['Conjugate', 'r'], 'r'],
    [['Re', 'a'], 'a'],
    [['Re', 'p'], 'p'],
    [['Im', 'p'], '0'],
    [['Conjugate', 'p'], 'p'],
    [['Re', 'q'], 'q'],
    [['Im', 'q'], '0'],
    [['Re', ['Add', 'r', 1]], 'r + 1'],
    [['Im', ['Sin', 'r']], '0'],
    [['Conjugate', ['Multiply', 2, 'r']], '2r'],
  ];
  for (const [json, expected] of cases) {
    const text = JSON.stringify(json);
    for (const how of ['evaluate', 'N', 'simplify'] as const)
      test(`${text} = ${expected} (${how})`, () => {
        expect(str(json, how)).toBe(expected);
      });
  }

  test('the parse route', () => {
    expect(ce.parse('\\lfloor a \\rfloor').evaluate().toString()).toBe('a');
    expect(ce.parse('\\Re(r)').evaluate().toString()).toBe('r');
    expect(ce.parse('\\lfloor y + 1 \\rfloor').simplify().toString()).toBe(
      'floor(y) + 1'
    );
  });

  // [expression, the result of simplify()]; evaluate() keeps the expression
  const rewrites: [unknown[], string][] = [
    [['Floor', ['Add', 'y', 1]], 'floor(y) + 1'],
    [['Ceil', ['Add', 'y', 2]], 'ceil(y) + 2'],
    [['Floor', ['Add', 'y', 'k']], 'k + floor(y)'],
    [['Ceil', ['Add', 'y', 'k', 3]], 'k + ceil(y) + 3'],
    [['Floor', ['Subtract', 'y', 1]], 'floor(y) - 1'],
    [['Fract', ['Add', 'y', 1]], 'Fract(y)'],
    [['Fract', ['Add', 'a', ['Rational', 1, 2]]], '1/2'],
  ];
  for (const [json, expected] of rewrites) {
    const text = JSON.stringify(json);
    test(`${text} = ${expected} (simplify only)`, () => {
      expect(str(json, 'simplify')).toBe(expected);
      expect(ce.box(json as never).evaluate().operator).toBe(json[0]);
    });
  }

  const unchanged: unknown[][] = [
    // No integer is proved
    ['Floor', 'r'],
    ['Floor', 'z'],
    ['Floor', ['Divide', 'a', 2]],
    ['Floor', ['Add', 'y', 'r']],
    ['Floor', ['Add', 'y', ['Rational', 1, 2]]],
    // The step form
    ['Floor', 'a', 10],
    // Round at a tie that goes to the even integer, and Truncate across 0,
    // do not commute with an integer shift
    ['Round', ['Add', 'y', 1]],
    ['Truncate', ['Add', 'y', 1]],
    // The form does not show a multiple of the divisor
    ['Divides', 'a', ['Multiply', 'b', 'k']],
    ['Divides', 'a', ['Add', 'a', 'b']],
    ['Divides', 4, ['Multiply', 6, 'k']],
    ['Divides', ['Multiply', 'a', 'b'], 'a'],
    // A factor that is not an integer: 2 does not divide 2·(1/2)
    ['Divides', 'a', ['Multiply', 'a', 'r']],
    // No real is proved
    ['Re', 'z'],
    ['Im', 'z'],
    ['Conjugate', 'z'],
    ['Re', 'w'],
    ['Conjugate', 'w'],
    ['Re', ['Sqrt', 'r']],
    ['Re', ['Add', 'r', 'ImaginaryUnit']],
  ];
  for (const json of unchanged) {
    test(`${JSON.stringify(json)} is unchanged`, () => {
      const x = ce.box(json as never);
      expect(x.evaluate().isSame(x)).toBe(true);
      expect(x.simplify().isSame(x)).toBe(true);
    });
  }

  // The compiled code computes from the values of its inputs: it gives the
  // value of the interpreter for an input of its declared type.
  const compiled: [unknown[], Record<string, number>[]][] = [
    [
      ['Floor', 'a'],
      [{ a: 7 }, { a: -3 }],
    ],
    [
      ['Round', 'a'],
      [{ a: 7 }, { a: -3 }],
    ],
    [['Truncate', 'a'], [{ a: -3 }]],
    [
      ['Fract', 'a'],
      [{ a: 7 }, { a: -3 }],
    ],
    [
      ['Floor', ['Add', 'y', 1]],
      [{ y: 2.5 }, { y: -2.5 }, { y: -3 }],
    ],
    [['Ceil', ['Add', 'y', 'k', 3]], [{ y: -2.5, k: -1 }]],
    [
      ['Fract', ['Add', 'y', 1]],
      [{ y: 2.25 }, { y: -2.25 }],
    ],
    [
      ['Real', 'r'],
      [{ r: 2.5 }, { r: -1 }],
    ],
    [['Imaginary', 'r'], [{ r: 2.5 }]],
    [['Conjugate', 'r'], [{ r: 2.5 }]],
  ];
  for (const [json, points] of compiled) {
    test(`${JSON.stringify(json)} compiled gives the value of the interpreter`, () => {
      const expr = ce.box(json as never);
      const f = compile(expr, { fallback: false }).run as unknown as (
        vars: Record<string, number>
      ) => number;
      for (const point of points) {
        // `+ 0`: the compiled `Math.ceil(-0.5)` is `-0`, the same value as 0
        const value = f(point) + 0;
        expect(value).toBe(expr.subs(point).evaluate().re + 0);
        expect(value).toBe(expr.simplify().subs(point).evaluate().re + 0);
      }
    });
  }
});
