import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

// Two EXACT numbers (integers, rationals, rationals times the square root of
// an integer, and pure expressions that evaluate to them) are compared
// exactly, with no tolerance, by the methods `isEqual()`, `isLess()`,
// `isLessEqual()`, `isGreater()`, `isGreaterEqual()` and
// `isIdenticallyEqual()`, as they are by the operators `Equal`, `Less`…
// The engine tolerance applies only when a float is involved. `is()` keeps
// its tolerance, and `isSame()` stays structural. (User decision
// 2026-09-30.)

const ce = new ComputeEngine();

const BIG_SQRT2: MathJsonExpression = [
  'Divide',
  { num: '1414213562373095048801689' },
  ['Power', 10, 24],
];

// [a, b, order of a and b]
const EXACT_PAIRS: [string, MathJsonExpression, MathJsonExpression, number][] =
  [
    [
      '1/3 vs 3333333333333/10^13',
      ['Rational', 1, 3],
      ['Rational', 3333333333333, 10000000000000],
      1,
    ],
    [
      '1/2 - 10^-30 vs 1/2',
      ['Subtract', ['Rational', 1, 2], ['Power', 10, -30]],
      ['Rational', 1, 2],
      -1,
    ],
    ['sqrt(2) vs its 24-digit decimal', ['Sqrt', 2], BIG_SQRT2, -1],
    // An exact constant that is not an exact number is ordered at a raised
    // precision. `π − 314159265358979323846264338327950288/10³⁵` is
    // `4.2·10⁻³⁶` and `π − 314159265358979323846264338327950289/10³⁵` is
    // `−5.8·10⁻³⁶` (Mathematica: `N[Pi - …/10^35, 5]`).
    [
      'pi vs a 36-digit rational below it',
      'Pi',
      ['Rational', '314159265358979323846264338327950288', '1e35'],
      1,
    ],
    [
      'pi vs a 36-digit rational above it',
      'Pi',
      ['Rational', '314159265358979323846264338327950289', '1e35'],
      -1,
    ],
  ];

describe('EXACT COMPARISON METHODS', () => {
  for (const [label, x, y, order] of EXACT_PAIRS) {
    test(`methods agree with the operators: ${label}`, () => {
      const a = ce.box(x);
      const b = ce.box(y);
      expect(a.isEqual(b)).toBe(false);
      expect(a.isIdenticallyEqual(b)).toBe(false);
      expect(a.isLess(b)).toBe(order < 0);
      expect(a.isLessEqual(b)).toBe(order < 0);
      expect(a.isGreater(b)).toBe(order > 0);
      expect(a.isGreaterEqual(b)).toBe(order > 0);
      // The reversed operand order gives the opposite relation
      expect(b.isEqual(a)).toBe(false);
      expect(b.isLess(a)).toBe(order > 0);
      expect(b.isGreater(a)).toBe(order < 0);

      const op = (name: string) => ce.box([name, x, y]).evaluate().symbol;
      expect(op('Equal')).toBe(a.isEqual(b) ? 'True' : 'False');
      expect(op('Less')).toBe(a.isLess(b) ? 'True' : 'False');
      expect(op('Greater')).toBe(a.isGreater(b) ? 'True' : 'False');
      expect(op('LessEqual')).toBe(a.isLessEqual(b) ? 'True' : 'False');
      expect(op('GreaterEqual')).toBe(a.isGreaterEqual(b) ? 'True' : 'False');
    });
  }

  test('is() keeps the tolerance, isSame() stays structural', () => {
    for (const [, x, y] of EXACT_PAIRS) {
      expect(ce.box(x).is(ce.box(y))).toBe(true);
      expect(ce.box(x).isSame(ce.box(y))).toBe(false);
    }
  });

  test('two equal exact numbers are equal', () => {
    const a = ce.box(['Rational', 1, 2]);
    expect(a.isEqual(ce.box(['Divide', 2, 4]))).toBe(true);
    expect(a.isLessEqual(ce.box(['Rational', 1, 2]))).toBe(true);
    expect(a.isLess(ce.box(['Rational', 1, 2]))).toBe(false);
    expect(
      ce.box(['Sqrt', 8]).isEqual(ce.box(['Multiply', 2, ['Sqrt', 2]]))
    ).toBe(true);
    expect(ce.box(['Add', 2, 3]).isEqual(5)).toBe(true);
  });

  test('an expression that evaluates to an exact number', () => {
    // `(25! − 1)/24!` is `25 − 1/24!`: its float is 25
    const f = ce.parse('\\frac{25!-1}{24!}');
    expect(f.isEqual(25)).toBe(false);
    expect(f.isEqual(ce.number(25))).toBe(false);
    expect(f.isLess(25)).toBe(true);
    expect(f.isGreaterEqual(25)).toBe(false);

    const held = ce.box(['Subtract', ['Rational', 1, 2], ['Power', 10, -30]], {
      form: 'structural',
    });
    expect(held.isEqual(ce.box(['Rational', 1, 2]))).toBe(false);
    expect(held.isLess(ce.box(['Rational', 1, 2]))).toBe(true);
  });

  test('a float keeps the tolerance', () => {
    const tenth = ce.box(['Rational', 1, 10]);
    expect(tenth.isEqual(0.1)).toBe(true);
    expect(tenth.isEqual(ce.number(0.1))).toBe(true);
    expect(tenth.isLess(0.1)).toBe(false);
    expect(tenth.isGreater(0.1)).toBe(false);
    expect(ce.box(['Equal', ['Rational', 1, 10], 0.1]).evaluate().symbol).toBe(
      'True'
    );
    const nearHalf = ce.box([
      'Subtract',
      ['Rational', 1, 2],
      ['Power', 10, -30],
    ]);
    expect(nearHalf.isEqual(0.5)).toBe(true);
    expect(nearHalf.isLess(0.5)).toBe(false);
  });

  test('a constant that is not an exact number keeps the tolerance', () => {
    expect(ce.box('Pi').isEqual(ce.parse('3.14159265358979323846'))).toBe(true);
  });
});

describe('CE-3225: an integral is compared by its exact value', () => {
  // Each case has its own engine: the first integral computed numerically
  // makes the first measurement of the engine, and the answer must not
  // depend on it.
  const integral = '\\int_0^\\infty e^{-3t}\\,dt';

  test('the integral of e^{-3t} is equal to 1/3', () => {
    const ce = new ComputeEngine();
    const I = ce.parse('\\int_0^\\infty e^{-3t}\\,dt');
    expect(I.evaluate().json).toEqual(['Rational', 1, 3]);
    expect(I.isEqual(ce.parse('\\frac13'))).toBe(true);
    expect(ce.parse('\\frac13').isEqual(I)).toBe(true);
    expect(I.N().operator).toBe('Measurement');
    expect(I.isEqual(ce.parse('\\frac13'))).toBe(true);
  });

  test.each([
    [integral, '\\frac13'],
    [`1+${integral}`, '\\frac43'],
    ['\\int_1^2 \\frac1t\\,dt', '\\ln 2'],
    ['\\int_0^\\infty e^{-t^2}\\,dt', '\\frac{\\sqrt\\pi}{2}'],
    ['\\int_0^1 e^t\\,dt', 'e-1'],
  ])('%s is equal to %s in each comparison method', (a, b) => {
    const compare = (f: (x: Expression, y: Expression) => unknown) => {
      const ce = new ComputeEngine();
      return f(ce.parse(a), ce.parse(b));
    };
    expect(compare((x, y) => x.isEqual(y))).toBe(true);
    expect(compare((x, y) => x.isIdenticallyEqual(y))).toBe(true);
    expect(compare((x, y) => x.isLessEqual(y))).toBe(true);
    expect(compare((x, y) => x.isGreaterEqual(y))).toBe(true);
    expect(compare((x, y) => x.isLess(y))).toBe(false);
    expect(compare((x, y) => x.isGreater(y))).toBe(false);
  });

  test('an integral is not equal to a near value', () => {
    const ce = new ComputeEngine();
    const I = ce.parse(integral);
    const near = ce.box(['Rational', 3333333333333333, 10000000000000000]);
    expect(I.isEqual(near)).toBe(false);
    expect(I.isGreater(near)).toBe(true);
  });

  test('an integral in a symbol, in a function body and in a tuple', () => {
    const ce = new ComputeEngine();
    const third = ce.box(['Rational', 1, 3]);
    ce.assign('c', ce.parse(integral));
    expect(ce.box('c').isEqual(third)).toBe(true);

    const ce2 = new ComputeEngine();
    ce2.assign('f', ce2.parse('k \\mapsto \\int_0^\\infty e^{-kt}\\,dt'));
    expect(ce2.box(['f', 3]).isEqual(ce2.box(['Rational', 1, 3]))).toBe(true);

    const ce3 = new ComputeEngine();
    const pair = ce3.box(['Tuple', ce3.parse(integral), 1]);
    const value = ce3.box(['Tuple', ['Rational', 1, 3], 1]);
    expect(pair.isEqual(value)).toBe(true);
    // The exact value of `3y` is 1; its numeric value is 0.999…
    ce3.assign('y', ce3.box(['Rational', 1, 3]));
    const withSymbol = ce3.box([
      'Tuple',
      ce3.parse(integral),
      ['Multiply', 3, 'y'],
    ]);
    expect(withSymbol.isEqual(value)).toBe(true);
  });

  test('an integral with no closed form is compared by its estimate', () => {
    const ce = new ComputeEngine();
    const I = ce.parse('\\int_0^1 \\sin(\\sin t)\\,dt');
    expect(I.isEqual(ce.parse('\\int_0^1 \\sin(\\sin u)\\,du'))).toBe(true);
    expect(I.isEqual(1)).toBe(false);
    expect(I.isLess(1)).toBe(true);
    expect(I.isGreater(0)).toBe(true);
    expect(I.isLess(ce.PositiveInfinity)).toBe(true);
    const pair = ce.box(['Tuple', I, ce.parse(integral)]);
    expect(pair.isEqual(ce.box(['Tuple', I, ['Rational', 1, 3]]))).toBe(true);
    expect(pair.isEqual(ce.box(['Tuple', 1, ['Rational', 1, 3]]))).toBe(false);
  });

  test('calls of a function whose integral has no closed form', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.parse('k \\mapsto \\int_0^1 \\sin(\\sin(k t))\\,dt'));
    const f3 = ce.box(['f', 3]);
    expect(f3.isEqual(ce.box(['f', 3]))).toBe(true);
    expect(f3.isEqual(ce.box(['f', 7]))).toBe(false);
    expect(f3.isEqual(1)).toBe(false);
    expect(f3.isEqual(ce.parse('\\int_0^1 \\sin(\\sin(3t))\\,dt'))).toBe(true);
    expect(f3.isGreater(ce.box(['f', 7]))).toBe(true);
    expect(f3.isLess(1)).toBe(true);
    // The estimate is a float: no tolerance (`f(3)` is 0.59216553450279…)
    const near = ce.box(['Rational', 592165534503, 10 ** 12]);
    expect(f3.isEqual(near)).toBe(false);
    expect(f3.isLess(near)).toBe(true);
    expect(ce.box(['f', ['Rational', 1, 10 ** 12]]).isEqual(0)).toBe(false);
    // A tuple with a `NaN` component is not equal to itself
    ce.assign('n', ce.NaN);
    const withNaN = ce.box(['Tuple', ['Tuple', ce.parse(integral), 'n'], 1]);
    expect(withNaN.isEqual(withNaN)).toBe(false);
  });

  test('an impure operand with no order is not evaluated again', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.number({ re: 1, im: 1 });
      },
    });
    const tick = ce.box(['tick']);
    tick.N();
    const callsOfN = calls;
    calls = 0;
    expect(tick.isLess(3)).toBeUndefined();
    // One `.N()` of the operand, and one of its difference with 3
    expect(calls).toBeLessThanOrEqual(2 * callsOfN);
  });
});
