/**
 * `.N()` of a sum of exact terms that cancel computes the sum again at a
 * raised precision (CE-1249): at the working precision, the
 * difference of two large terms loses its digits. The expected values were
 * computed with mpmath at 60 digits.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

describe('N of an exact sum that cancels', () => {
  test('a power of e minus an integer', () => {
    // e⁴⁰ is about 2.4·10¹⁷: the difference loses 18 of the 21 digits.
    const ce = new ComputeEngine();
    const x = ce.box([
      'Subtract',
      ['Power', 'ExponentialE', 40],
      { num: '235385266837019985' },
    ]);
    expect(x.N().toString()).toBe('0.407899910749034804509');
  });

  test('the exact remainder of Mod by an irrational divisor (CE-1249)', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Mod',
        { num: '81129638414606663681390495662081' },
        ['Sqrt', 2],
      ])
      .evaluate();
    expect(r.N().toString()).toBe('1.05464095093706286692');
  });

  test('the same remainder after a substitution (CE-1249)', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    const r = ce
      .box(['Mod', ['Multiply', 'n', 'n'], ['Sqrt', 2]])
      .subs({ n: 9007199254740991 })
      .evaluate();
    expect(r.N().toString()).toBe('1.05464095093706286692');
  });

  test('a rounding function still uses the exact operand at machine precision', () => {
    // `√(10⁶⁰ + 10⁴⁰) − 10³⁰` is `4999999999.9999999999875…`: its double
    // is `5·10⁹`, a float, and its floor is `4999999999`.
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const s = [
      'Subtract',
      ['Sqrt', ['Add', ['Power', 10, 60], ['Power', 10, 40]]],
      ['Power', 10, 30],
    ];
    const value = ce.box(s).N();
    expect(value.isExact).toBe(false);
    expect(value.re).toBe(5e9);
    expect(ce.box(['Floor', s]).N().re).toBe(4999999999);
    expect(ce.box(['Ceil', s]).N().re).toBe(5000000000);
  });

  test('a constant times a power of ten minus an integer', () => {
    const ce = new ComputeEngine();
    const x = ce.box([
      'Subtract',
      ['Multiply', 'Pi', { num: '1e30' }],
      { num: '3141592653589793238462643383279' },
    ]);
    expect(x.N().toString()).toBe('0.502884197169399375106');
  });

  test('a loss of a few digits', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\pi-\\frac{22}{7}').N().toString()).toBe(
      '-0.00126448926734961868021'
    );
  });

  test('at machine precision', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    expect(ce.parse('e^{40}-235385266837019985').N().re).toBeCloseTo(
      0.4078999107490348,
      14
    );
  });

  test('a sum whose exact value is 0 stays near 0', () => {
    const ce = new ComputeEngine();
    const x = ce.box([
      'Subtract',
      ['Sin', ['Divide', 'Pi', 12]],
      ['Divide', ['Subtract', ['Sqrt', 6], ['Sqrt', 2]], 4],
    ]);
    expect(Math.abs(x.N().re)).toBeLessThan(1e-20);
  });

  test('on the asynchronous route', async () => {
    const ce = new ComputeEngine();
    const x = ce.parse('e^{40}-235385266837019985');
    const r = await x.evaluateAsync({ numericApproximation: true });
    expect(r.toString()).toBe('0.407899910749034804509');
  });

  test('an operand with a bound variable is not evaluated again', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('f', {
      signature: '(integer) -> real',
      evaluate: ([k]) => {
        calls += 1;
        return ce.box(['Divide', 1, ['Power', k, 2]]).N();
      },
    });
    const x = ce.box([
      'Subtract',
      ['Sum', ['f', 'k'], ['Limits', 'k', 1, 50]],
      ['Divide', ['Power', 'Pi', 2], 6],
    ]);
    expect(x.N().re).toBeCloseTo(-0.0198013332266971, 14);
    expect(calls).toBe(50);
  });

  describe('a variable that holds an exact number (CE-1979)', () => {
    // `10^30` stays a `Power`, and its numeric value is a float: added to
    // it, the 31 digits of `y` are rounded to the working precision.
    const P: MathJsonExpression = ['Power', 10, 30];
    const engine = () => {
      const ce = new ComputeEngine();
      ce.assign('y', ce.box(['Add', P, 1]).evaluate());
      return ce;
    };

    test('a difference of the variable and a number close to it', () => {
      const ce = engine();
      const d: MathJsonExpression = ['Subtract', 'y', P];
      expect(ce.box(d).N().toString()).toBe('1');
      expect(ce.box(['Equal', d, 1]).N().json).toBe('True');
      expect(ce.box(['Less', d, 1]).N().json).toBe('False');
      expect(ce.box(['Add', 'y', ['Negate', P], 'Pi']).N().toString()).toBe(
        '4.14159265358979323846'
      );
    });

    test('an operand computed from the variable', () => {
      const ce = engine();
      expect(
        ce
          .box(['Subtract', ['Multiply', 2, 'y'], ['Multiply', 2, P]])
          .N()
          .toString()
      ).toBe('2');
      expect(
        ce
          .box(['Subtract', ['Divide', 'y', 3], ['Divide', P, 3]])
          .N()
          .toString()
      ).toBe('0.333333333333333333333');
    });

    test('a sum that is exactly 0 is the float 0 (CE-2221)', () => {
      // At 21 digits, the rounding noise of the terms is `-1`.
      const ce = engine();
      const s: MathJsonExpression = ['Add', 'y', ['Negate', P], -1];
      const v = ce.box(s).N();
      expect(v.re).toBe(0);
      expect(v.isExact).toBe(false);
      expect(ce.box(['Equal', s, 0]).N().json).toBe('True');
      expect(ce.box(['Sign', s]).N().re).toBe(0);
      // With no variable: √(10⁶⁰ + 2·10³⁰ + 1) − 10³⁰ − 1
      const r: MathJsonExpression = [
        'Sqrt',
        ['Add', ['Power', 10, 60], ['Multiply', 2, P], 1],
      ];
      expect(ce.box(['Add', r, ['Negate', P], -1]).N().re).toBe(0);
    });

    test('at machine precision', () => {
      const ce = engine();
      ce.precision = 'machine';
      expect(ce.box(['Subtract', 'y', P]).N().re).toBe(1);
      expect(ce.box(['Add', 'y', ['Negate', P], -1]).N().re).toBe(0);
    });

    test('on the asynchronous route', async () => {
      const ce = engine();
      const r = await ce
        .box(['Subtract', 'y', P])
        .evaluateAsync({ numericApproximation: true });
      expect(r.toString()).toBe('1');
    });

    test('a parameter bound to an exact argument, in a body of several statements', () => {
      // The body applies a comparison, so the parameter is bound to the
      // exact value of the argument, as `y` is above.
      const ce = new ComputeEngine();
      const body = (last: MathJsonExpression): MathJsonExpression => [
        'Function',
        ['Block', ['Declare', 'z', 'integer'], ['Assign', 'z', 1], last],
        'x',
      ];
      const d: MathJsonExpression = ['Subtract', 'x', P];
      ce.assign('f', ce.box(body(['Equal', d, 1])));
      ce.assign('g', ce.box(body(['Less', d, 1])));
      expect(ce.box(['f', ['Add', P, 1]]).N().json).toBe('True');
      expect(ce.box(['g', ['Add', P, 1]]).N().json).toBe('False');
    });

    test('a sum of integer values stays an exact integer', () => {
      // No digit is lost in a sum of exact rational values, so it is not
      // computed again, and its value is not a float.
      const ce = new ComputeEngine();
      ce.assign('k', 1001);
      const r = ce.box(['Subtract', 'k', 1000]).N();
      expect(r.isExact).toBe(true);
      expect(r.re).toBe(1);
    });

    test('a variable that holds a float is not read at a higher precision', () => {
      // The float `10^30 + 1` rounded to 21 digits is `10^30`: its other
      // digits are not known.
      const ce = new ComputeEngine();
      ce.assign('t', ce.box({ num: '1.00000000000000000000e30' }));
      expect(ce.box(['Subtract', 't', P]).N().re).toBe(0);
    });
  });

  describe('evaluate() of a sum with a float term (CE-2223)', () => {
    // The exact terms are added exactly before the float term: each exact
    // term rounded to 21 digits on its own gave `10^30 − 10^30 + 1.5`.
    const P: MathJsonExpression = ['Power', 10, 30];
    const n: MathJsonExpression = { num: '1000000000000000000000000000001' };

    test('two large exact terms that nearly cancel', () => {
      const ce = new ComputeEngine();
      expect(ce.box(['Add', n, ['Negate', P], 1.5]).evaluate().re).toBe(2.5);
      expect(ce.box(['Add', 1.5, n, ['Negate', P]]).evaluate().re).toBe(2.5);
    });

    test('variables that hold the exact terms', () => {
      const ce = new ComputeEngine();
      ce.assign('y', ce.box(['Add', P, 1]).evaluate());
      ce.assign('w', ce.box(P).evaluate());
      expect(ce.box(['Add', 'y', ['Negate', 'w'], 1.5]).evaluate().re).toBe(
        2.5
      );
    });

    test('exact radicals added to a float term', () => {
      // The exact sum `√2 + √3` has two values, each added to the float.
      const ce = new ComputeEngine();
      expect(
        ce
          .box([
            'Add',
            ['Multiply', 2, ['Sqrt', 2]],
            ['Negate', ['Sqrt', 2]],
            0.5,
            ['Sqrt', 3],
          ])
          .evaluate()
          .toString()
      ).toBe('3.64626436994197234233');
    });
  });

  describe('N of a sum with a decimal literal (CE-2276)', () => {
    const power: MathJsonExpression = ['Power', 10, 30];
    const n: MathJsonExpression = { num: '1000000000000000000000000000001' };
    const sum: MathJsonExpression = ['Add', n, ['Negate', power], 1.5];

    test.each([21, 'machine'] as const)('at precision %s', (precision) => {
      const ce = new ComputeEngine({ precision });
      expect(ce.box(sum).N().re).toBe(2.5);
    });

    test('on the asynchronous route', async () => {
      const ce = new ComputeEngine();
      const r = await ce.box(sum).evaluateAsync({ numericApproximation: true });
      expect(r.re).toBe(2.5);
    });

    test('one exact addend does not change machine float cancellation', () => {
      const ce = new ComputeEngine({ precision: 'machine' });
      const value = ce.box(['Add', 0.1, 0.2, ['Rational', -3, 10]]).N();
      expect(value.re).toBe(0.1 - 0.3 + 0.2);
    });

    test('unrelated exact addends do not change machine float cancellation', () => {
      const ce = new ComputeEngine({ precision: 'machine' });
      const value = ce
        .box([
          'Add',
          10000000000.1,
          -10000000000.2,
          ['Rational', 2, 25],
          ['Power', 10, -2],
        ])
        .N();
      expect(value.re).toBe(0.08 - 10000000000.2 + 10000000000.1 + 0.01);
    });

    test.each<{ term: MathJsonExpression; retry: boolean }>([
      { term: 1.25, retry: true },
      { term: 't', retry: false },
      { term: ['Multiply', 0.5, 'Pi'], retry: false },
    ])('raises precision with $term: $retry', ({ term, retry }) => {
      const ce = new ComputeEngine();
      ce.assign('t', 1.25);
      const precisions: number[] = [];
      ce.declare('f', {
        signature: '() -> real',
        evaluate: () => {
          precisions.push(ce.precision);
          return ce.box(power).N();
        },
      });
      ce.box(['Add', n, ['Negate', ['f']], 1.5, term]).N();
      expect(precisions[0]).toBe(21);
      expect(precisions.some((precision) => precision > 21)).toBe(retry);
    });

    test('a decimal literal does not cause a side effect to repeat', () => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('f', {
        signature: '(integer) -> real',
        pure: false,
        evaluate: () => {
          calls += 1;
          return ce.number(1.25);
        },
      });
      ce.box(['Add', n, ['Negate', power], 1.5, ['f', 1]]).N();
      expect(calls).toBe(1);
    });
  });

  test('the precision of the engine is restored', () => {
    const ce = new ComputeEngine();
    ce.parse('e^{40}-235385266837019985').N();
    expect(ce.precision).toBe(21);
    expect(ce.box('Pi').N().toString()).toBe('3.14159265358979323846');
  });
});
