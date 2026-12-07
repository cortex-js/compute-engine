import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

// CE-1935: in a scope where a user function shadows a library head of the
// MathJSON of an exact number (`Divide` in `["Divide", ["Sqrt", 2], 2]` for
// `√2/2`), the MathJSON qualifies that head (`["Apply", ["Module",
// "Divide"], …]`), so that it is read back as the number, and the
// structural form, which `simplify()`, `explain()`, `replace()` and
// `match()` work on, is the number itself.

function withUserFunction(
  name: string,
  literal: (ce: ComputeEngine) => Expression,
  fn: (ce: ComputeEngine, n: Expression) => void
): void {
  const ce = new ComputeEngine();
  // The literal is boxed before the user function is declared
  const n = literal(ce);
  ce.pushScope();
  ce.declare(name, 'function');
  ce.assign(name, ce.expr(['Function', 1000, 'u', 'v']));
  try {
    fn(ce, n);
  } finally {
    ce.popScope();
  }
}

const SQRT2_2 = (ce: ComputeEngine) => ce.expr(['Divide', ['Sqrt', 2], 2]);
const MINUS_THREE_QUARTERS_SQRT2 = (ce: ComputeEngine) =>
  ce.expr(['Multiply', ['Rational', -3, 4], ['Sqrt', 2]]);
const SQRT2_1_PLUS_I = (ce: ComputeEngine) =>
  ce.expr(['Multiply', ['Sqrt', 2], ['Complex', 1, 1]]);

describe('CE-1935: an exact number in a scope with a user operator', () => {
  test('the witness: √2/2 with a user Divide', () => {
    withUserFunction('Divide', SQRT2_2, (ce, n) => {
      expect(n.simplify().evaluate().isSame(n)).toBe(true);
      expect(n.structural.canonical.evaluate().isSame(n)).toBe(true);
      expect(n.json).toEqual(['Apply', ['Module', 'Divide'], ['Sqrt', 2], 2]);
      expect(ce.expr(n.json).evaluate().isSame(n)).toBe(true);
    });
  });

  test.each<[string, (ce: ComputeEngine) => Expression]>([
    ['Divide', SQRT2_2],
    ['Sqrt', SQRT2_2],
    ['Multiply', MINUS_THREE_QUARTERS_SQRT2],
    ['Rational', MINUS_THREE_QUARTERS_SQRT2],
    ['Sqrt', MINUS_THREE_QUARTERS_SQRT2],
    ['Complex', SQRT2_1_PLUS_I],
    ['Sqrt', SQRT2_1_PLUS_I],
  ])('a user %s: the number keeps its value', (name, literal) => {
    const latex = literal(new ComputeEngine()).latex;
    withUserFunction(name, literal, (ce, n) => {
      expect(n.simplify().isSame(n)).toBe(true);
      expect(n.structural.isSame(n)).toBe(true);
      expect(ce.expr(n.json).isSame(n)).toBe(true);
      expect(ce.expr(n.toMathJson()).isSame(n)).toBe(true);
      expect(ce.expr(n.toMathJson({ shorthands: [] })).isSame(n)).toBe(true);
      expect(n.explain().result.isSame(n)).toBe(true);
      // In a sum, the number is read back as the number
      const sum = ce.function('Add', ['x', n]);
      expect(ce.expr(sum.json).subs({ x: 0 }).N().re).toBeCloseTo(n.N().re, 12);
      // LaTeX has no spelling of the qualifier: the layout is the one of the
      // number outside the scope
      expect(n.latex).toBe(latex);
    });
  });

  test.each(['Divide', 'Sqrt', 'Rational'])(
    'a user %s: the readers of the MathJSON of a number see the library heads',
    (name) => {
      withUserFunction(name, SQRT2_2, (ce, n) => {
        expect(
          ce.function('MinimalPolynomial', [n, 'x']).evaluate().toString()
        ).toBe('2x^2 - 1');
        const third = ce.number([1, 3]);
        expect(
          ce.function('MinimalPolynomial', [third, 'x']).evaluate().toString()
        ).toBe('3x - 1');
      });
    }
  );

  test('an `objects` callback does not drop the qualifier', () => {
    withUserFunction('Divide', SQRT2_2, (ce, n) => {
      const json = n.toMathJson({ objects: () => undefined });
      expect(json).toEqual(['Apply', ['Module', 'Divide'], ['Sqrt', 2], 2]);
      expect(ce.expr(json).isSame(n)).toBe(true);
    });
  });

  test('the digest does not depend on the scope', () => {
    const ce = new ComputeEngine();
    const n = SQRT2_2(ce);
    const outside = n.digest;
    const fresh = SQRT2_2(ce);
    ce.pushScope();
    ce.declare('Divide', 'function');
    ce.assign('Divide', ce.expr(['Function', 1000, 'u', 'v']));
    expect(fresh.digest).toBe(outside);
    ce.popScope();
  });

  test('outside the scope, the heads are not qualified', () => {
    const ce = new ComputeEngine();
    const n = SQRT2_2(ce);
    expect(n.json).toEqual(['Divide', ['Sqrt', 2], 2]);
    expect(n.structural.operator).toBe('Divide');
    ce.pushScope();
    ce.declare('Divide', 'function');
    ce.assign('Divide', ce.expr(['Function', 1000, 'u', 'v']));
    ce.popScope();
    expect(n.json).toEqual(['Divide', ['Sqrt', 2], 2]);
  });
});
