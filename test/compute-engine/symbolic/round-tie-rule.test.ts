import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';

/**
 * `Round` at a half rounds AWAY FROM ZERO, at every precision and on every
 * route (user decision, 2026-09-21): `Round(-0.5)` is `-1`, `Round(-1.5)` is
 * `-2`, `Round(0.5)` is `1` and `Round(2.5)` is `3`. JavaScript `Math.round`
 * rounds a half toward `+∞` instead, so no route may call it directly for
 * `Round`.
 *
 * The engine is built inside each test, because the precision of the
 * big-number library is module-global: an engine built at one precision
 * changes the precision of an engine built before it.
 */

/** The four values the decision names, and the two other halves beside them. */
const TIES: [number, number][] = [
  [-0.5, -1],
  [0.5, 1],
  [-1.5, -2],
  [2.5, 3],
  [-2.5, -3],
  [1.5, 2],
];

function engineAt(precision: 'machine' | number): ComputeEngine {
  const ce = new ComputeEngine();
  ce.precision = precision;
  return ce;
}

describe.each(['machine', 21] as const)('Round at a half (precision %s)', (p) => {
  test('a machine float rounds away from zero', () => {
    const ce = engineAt(p);
    for (const [x, want] of TIES)
      expect([x, ce.box(['Round', x]).evaluate().re]).toEqual([x, want]);
  });

  test('an exact rational rounds away from zero', () => {
    const ce = engineAt(p);
    expect(ce.box(['Round', ['Rational', -1, 2]]).evaluate().re).toBe(-1);
    expect(ce.box(['Round', ['Rational', -3, 2]]).evaluate().re).toBe(-2);
    expect(ce.box(['Round', ['Rational', 1, 2]]).evaluate().re).toBe(1);
    expect(ce.box(['Round', ['Rational', 5, 2]]).evaluate().re).toBe(3);
  });

  test('the step form rounds a half away from zero too', () => {
    const ce = engineAt(p);
    // `Round(x, step)` is `Round(x/step)·step`, so the tie of the quotient
    // follows the same rule: −0.125·100 is −12.5, which rounds to −13.
    expect(ce.box(['Round', -0.125, ['Rational', 1, 100]]).evaluate().re).toBeCloseTo(-0.13, 12);
    expect(ce.box(['Round', 0.125, ['Rational', 1, 100]]).evaluate().re).toBeCloseTo(0.13, 12);
    expect(ce.box(['Round', -1.25, ['Rational', 1, 10]]).evaluate().re).toBeCloseTo(-1.3, 12);
    expect(ce.box(['Round', 1.25, ['Rational', 1, 10]]).evaluate().re).toBeCloseTo(1.3, 12);
    // A step of 100 rounds to hundreds with the same rule: −1250/100 is
    // −12.5, which rounds to −13, hence −1300.
    expect(ce.box(['Round', -1250, 100]).evaluate().re).toBe(-1300);
    expect(ce.box(['Round', 1250, 100]).evaluate().re).toBe(1300);
  });

  test('the sign agrees with the value', () => {
    const ce = engineAt(p);
    expect(ce.box(['Round', -0.5]).sgn).toBe('negative');
    expect(ce.box(['Round', -0.5]).evaluate().re).toBe(-1);
  });
});

describe('Round at a half over a list of machine numbers', () => {
  test('a short list rounds every element away from zero', () => {
    const ce = engineAt('machine');
    const r = ce.box(['Round', ['List', -0.5, 0.5, -1.5, 2.5]]).evaluate();
    expect(r.operator).toBe('List');
    expect(r.ops!.map((x) => x.re)).toEqual([-1, 1, -2, 3]);
  });

  test('a list of 200 numbers takes the eager kernel and rounds away from zero', () => {
    const ce = engineAt('machine');
    // Above a hundred elements the list is computed at once on doubles
    // (`machine-broadcast.ts`), which is the route this pins. The first six
    // elements are the halves; the rest are quarters, which no rule ties.
    const values = [
      ...TIES.map(([x]) => x),
      ...Array.from({ length: 194 }, (_, i) => i - 97 + 0.25),
    ];
    ce.declare('L', { value: ce.box(['List', ...values]) });
    const r = ce.box(['Round', 'L']).evaluate();
    expect(r.operator).toBe('List');
    const got = r.ops!.map((x) => x.re);
    expect(got.length).toBe(200);
    expect(got.slice(0, 6)).toEqual(TIES.map(([, want]) => want));
    // Every element answers what the same value answers on its own.
    for (let i = 0; i < values.length; i++)
      expect([values[i], got[i]]).toEqual([
        values[i],
        ce.box(['Round', values[i]]).evaluate().re,
      ]);
  });
});

describe('Round at a half in compiled JavaScript', () => {
  test('the compiled value matches the interpreter', () => {
    const ce = engineAt('machine');
    ce.declare('x', 'real');
    const fn = compile(ce.box(['Round', 'x']));
    expect(fn).not.toBeNull();
    for (const [x, want] of TIES)
      expect([x, fn!.run({ x })]).toEqual([x, want]);
  });

  test('the compiled step form matches the interpreter', () => {
    const ce = engineAt('machine');
    ce.declare('x', 'real');
    const fn = compile(ce.box(['Round', 'x', ['Rational', 1, 100]]));
    expect(fn).not.toBeNull();
    expect(fn!.run({ x: -0.125 })).toBeCloseTo(-0.13, 12);
    expect(fn!.run({ x: 0.125 })).toBeCloseTo(0.13, 12);
    const tens = compile(ce.box(['Round', 'x', 100]));
    expect(tens!.run({ x: -1250 })).toBe(-1300);
  });
});

/**
 * The rounding family answers an EXACT number for a float argument, as in
 * Mathematica (cortex-js/compute-engine#351): `Round(2.5)` is the integer `3`,
 * not the float `3.0`, and `Round(3.14159, 1/100)` is the rational `157/50`. This
 * is an exception to the rule that a float operand makes a numeric result a
 * float. Under `.N()` the result is a float.
 */
describe('Rounding a float gives an exact result', () => {
  test('the step form gives an exact rational', () => {
    const ce = engineAt('machine');
    const r = ce.box(['Round', 3.14159, ['Rational', 1, 100]]).evaluate();
    expect(r.json).toEqual(['Rational', 157, 50]);
    expect(r.isExact).toBe(true);
    // A step of 100 rounds to hundreds and gives an exact integer.
    const tens = ce.box(['Round', 1234.5, 100]).evaluate();
    expect(tens.json).toBe(1200);
    expect(tens.isExact).toBe(true);
  });

  test('Round, Floor, Ceil and Truncate give exact integers', () => {
    const ce = engineAt('machine');
    const cases: [string, number, number][] = [
      ['Round', 2.5, 3],
      ['Floor', 2.7, 2],
      ['Ceil', 2.2, 3],
      ['Truncate', -2.7, -2],
    ];
    for (const [op, x, want] of cases) {
      const r = ce.box([op, x]).evaluate();
      expect([op, x, r.json, r.isExact]).toEqual([op, x, want, true]);
    }
  });

  test('a big-decimal float rounds to an exact integer', () => {
    const ce = engineAt(30);
    const x = ce.parse('2.5');
    expect(x.isExact).toBe(false);
    const r = ce.box(['Round', x]).evaluate();
    expect(r.json).toBe(3);
    expect(r.isExact).toBe(true);
  });

  test('a large float keeps all its digits', () => {
    const ce = engineAt('machine');
    const r = ce.parse('\\lfloor 10^{20} + 0.5 \\rfloor').evaluate();
    expect(r.isExact).toBe(true);
    expect(r.isSame(ce.number(10n ** 20n))).toBe(true);
    const m = ce.box(['Floor', 1e20]).evaluate();
    expect(m.isExact).toBe(true);
    expect(m.isSame(ce.number(10n ** 20n))).toBe(true);
  });

  test('a float with an exponent too large to write out stays a float', () => {
    // The integer of `1.5e600000000` has 600 million digits: it is not
    // materialized (that threw "Maximum BigInt size exceeded" after several
    // seconds). The float is returned, as `ce.number()` does for such a big
    // decimal.
    const ce = engineAt(30);
    const x = ce.number(ce.bignum('1.5e600000000'));
    for (const op of ['Floor', 'Ceil', 'Round', 'Truncate']) {
      const r = ce.box([op, x]).evaluate();
      expect(r.isExact).toBe(false);
      expect(r.isSame(x)).toBe(true);
    }
  });

  test('infinities and NaN are unchanged', () => {
    const ce = engineAt('machine');
    expect(ce.box(['Round', 'PositiveInfinity']).evaluate().json).toBe(
      'PositiveInfinity'
    );
    expect(ce.box(['Round', 'NaN']).evaluate().json).toBe('NaN');
  });

  test('under N the result is a float', () => {
    const ce = engineAt('machine');
    const r = ce.box(['Round', 3.14159, ['Rational', 1, 100]]).N();
    expect(r.isExact).toBe(false);
    expect(r.re).toBeCloseTo(3.14, 12);
    expect(ce.box(['Round', 2.5]).N().json).toEqual({ num: '3.0' });
  });
});

/**
 * `Floor`, `Ceil`, `Truncate` and `Round` of an EXACT real literal are
 * computed with `bigint` arithmetic, at every precision
 * (cortex-js/compute-engine#382). Before, the value was first converted to
 * a double or to a big decimal at the working precision, so a value with
 * more integer digits than that precision lost its low digits:
 * `Floor((25! − 1)/24!)` was `25`, not `24`.
 *
 * The expected values are computed here with `bigint` division, independently
 * of the engine.
 */
describe.each(['machine', 21, 60] as const)(
  'Rounding of an exact literal (precision %s)',
  (p) => {
    const F24 = 620448401733239439360000n; // 24!
    const BIG = 15511210043330985983999999n; // 25! − 1

    // Independent reference: floor, ceil, trunc and round-half-away-from-zero
    // of `num/den`, with `den > 0`.
    const floorDiv = (n: bigint, d: bigint) => {
      const q = n / d;
      return n % d !== 0n && n < 0n ? q - 1n : q;
    };
    const reference = (n: bigint, d: bigint) => {
      const floor = floorDiv(n, d);
      const exact = n % d === 0n;
      const ceil = exact ? floor : floor + 1n;
      const trunc = n < 0n ? ceil : floor;
      // |n/d| rounded half away from zero, then the sign restored.
      const a = n < 0n ? -n : n;
      const r = (2n * a + d) / (2n * d);
      return {
        Floor: floor,
        Ceil: ceil,
        Truncate: trunc,
        Round: n < 0n ? -r : r,
      };
    };
    const big = (n: bigint) => ({ num: n.toString() });

    const RATIONALS: [bigint, bigint][] = [
      [BIG, F24], // 24.99…: the reported case
      [BIG, 3n],
      [-BIG, 3n],
      [BIG, 2n], // a tie
      [-BIG, 2n], // a negative tie
      [BIG, 1n], // a big integer
      [-BIG, 1n],
      [10n ** 30n + 10n, 1n],
      [123456789012345678901234567n, 10n],
      [10n ** 30n / 2n - 1n, 10n ** 30n], // 1/2 − 10⁻³⁰
      [-(10n ** 30n / 2n - 1n), 10n ** 30n],
      [7n, 123456789012345678901234567n],
      [-7n, 123456789012345678901234567n],
      [5n, 2n],
      [-5n, 2n],
    ];

    test.each(['Floor', 'Ceil', 'Truncate', 'Round'] as const)(
      '%s of an exact rational is exact',
      (op) => {
        const ce = engineAt(p);
        for (const [n, d] of RATIONALS) {
          const r = ce.box([op, ['Rational', big(n), big(d)]]).evaluate();
          const want = reference(n, d)[op];
          expect([op, `${n}/${d}`, r.isExact, r.toString()]).toEqual([
            op,
            `${n}/${d}`,
            true,
            ce.number(want).toString(),
          ]);
        }
      }
    );

    test('a rational times a radical is rounded exactly', () => {
      const ce = engineAt(p);
      // ⌊√2·10⁴⁰⌋ = isqrt(2·10⁸⁰), and √2·10⁴⁰ is not an integer.
      const x = ['Multiply', ['Sqrt', 2], ['Power', 10, 40]];
      const floor = 14142135623730950488016887242096980785696n;
      expect(floor * floor <= 2n * 10n ** 80n).toBe(true);
      expect((floor + 1n) ** 2n > 2n * 10n ** 80n).toBe(true);
      expect(ce.box(['Floor', x]).evaluate().toString()).toBe(
        ce.number(floor).toString()
      );
      expect(ce.box(['Ceil', x]).evaluate().toString()).toBe(
        ce.number(floor + 1n).toString()
      );
      // −(3/7)·√5 ≈ −0.958
      const y = ['Multiply', ['Rational', -3, 7], ['Sqrt', 5]];
      expect(ce.box(['Floor', y]).evaluate().json).toBe(-1);
      expect(ce.box(['Ceil', y]).evaluate().json).toBe(0);
      expect(ce.box(['Round', y]).evaluate().json).toBe(-1);
      expect(ce.box(['Truncate', y]).evaluate().json).toBe(0);
    });

    test('Fract and the step form of Round use the exact floor', () => {
      const ce = engineAt(p);
      // BIG = 25! − 1 ≡ 2 (mod 3)
      expect(
        ce.box(['Fract', ['Rational', big(BIG), 3]]).evaluate().json
      ).toEqual(['Rational', 2, 3]);
      expect(ce.box(['Fract', big(BIG)]).evaluate().json).toBe(0);
      // Round(BIG/3, 1/100) = round(100·BIG/3)/100
      const scaled = reference(100n * BIG, 3n).Round;
      expect(
        ce
          .box(['Round', ['Rational', big(BIG), 3], ['Rational', 1, 100]])
          .evaluate()
          .toString()
      ).toBe(
        ce
          .box(['Rational', big(scaled), 100])
          .evaluate()
          .toString()
      );
    });

    test('the sign of Round of an exact literal is exact', () => {
      const ce = engineAt(p);
      const r = ce.box([
        'Round',
        ['Rational', big(10n ** 30n / 2n - 1n), big(10n ** 30n)],
      ]);
      expect(r.sgn).toBe('zero');
    });
  }
);

/**
 * `.N()` promises a RESULT correct to the working precision, not a float at
 * every step (user decision, 2026-09-30). A rounding function jumps at a
 * point, so an operand whose exact value is known is rounded exactly under
 * `.N()` too: the float of `(25! − 1)/24!` at 21 digits is `25`, but its
 * floor is `24`. Each expected value below was checked in Mathematica 15
 * (`N[Floor[(25!-1)/24!]]` is `24.`, `N[Round[1/2 - 10^-30]]` is `0.`,
 * `N[FractionalPart[(25!-1)/3]]` is `0.6666…`) and is computed here again
 * with `bigint` arithmetic.
 */
describe.each(['machine', 21] as const)(
  'Rounding of an exact operand under N (precision %s)',
  (p) => {
    const F24 = 620448401733239439360000n; // 24!
    const BIG = 15511210043330985983999999n; // 25! − 1
    const big = (n: bigint) => ({ num: n.toString() });
    // (25! − 1)/24! with the factorial unevaluated, so that the operand is
    // an expression, not a literal.
    const quotient = ['Divide', big(BIG), ['Factorial', 24]];
    // 1/2 − 10⁻³⁰: an exact value whose float is 0.5.
    const nearHalf = ['Subtract', ['Rational', 1, 2], ['Power', 10, -30]];

    test('the rounding family rounds the exact value', () => {
      const ce = engineAt(p);
      const q = BIG / F24; // BIG is not a multiple of 24!
      expect(q).toBe(24n);
      expect(BIG % F24 !== 0n).toBe(true);
      const cases: [string, bigint][] = [
        ['Floor', q],
        ['Truncate', q],
        ['Ceil', q + 1n],
        // 2·(BIG mod 24!) ≥ 24!, so the value rounds up.
        ['Round', 2n * (BIG % F24) >= F24 ? q + 1n : q],
      ];
      for (const [op, expected] of cases) {
        const r = ce.box([op, quotient]).N();
        expect(r.toString()).toBe(expected.toString());
        // The result of `.N()` is a float, also when the exact value of the
        // operand decided it.
        expect(r.isExact).toBe(false);
      }
    });

    test('the floor of a big exact integer is that integer, approximated', () => {
      const ce = engineAt(p);
      // The integer is exact, so the float is the integer approximated to
      // the working precision: its relative error is at most one unit in
      // the last digit.
      const r = ce.box(['Floor', big(BIG)]).N();
      expect(r.isExact).toBe(false);
      expect(Math.abs(r.re / Number(BIG) - 1)).toBeLessThan(1e-15);
    });

    test('Round of a value just below a half rounds down', () => {
      const ce = engineAt(p);
      expect(ce.box(['Round', nearHalf]).N().re).toBe(0);
      // (25! − 1)/24! − 1/2 = (2·BIG − 24!)/(2·24!), just below 24.5.
      const n = 2n * BIG - F24;
      const d = 2n * F24;
      expect(n / d).toBe(24n);
      expect(2n * (n % d) < d).toBe(true);
      expect(
        ce
          .box(['Round', ['Subtract', quotient, ['Rational', 1, 2]]])
          .N()
          .toString()
      ).toBe('24');
      // Round((25! − 1)/24! − 1/200, 1/100): 100 times the value is just below
      // 2499.5, so the result is 24.99, approximated.
      const s = 100n * (200n * BIG - F24);
      const t = 200n * F24;
      expect(s / t).toBe(2499n);
      expect(2n * (s % t) < t).toBe(true);
      const r = ce
        .box(['Round', ['Subtract', quotient, ['Rational', 1, 200]], ['Rational', 1, 100]])
        .N();
      expect(r.isExact).toBe(false);
      expect(r.re).toBe(24.99);
    });

    test('Fract is computed exactly, and the result is approximated', () => {
      const ce = engineAt(p);
      // BIG ≡ 2 (mod 3)
      expect(BIG % 3n).toBe(2n);
      const r = ce.box(['Fract', ['Divide', big(BIG), 3]]).N();
      expect(r.isExact).toBe(false);
      expect(Math.abs(r.re - 2 / 3)).toBeLessThan(1e-15);
    });

    test('the parse route rounds the exact value', () => {
      const ce = engineAt(p);
      expect(
        ce
          .parse('\\lfloor\\frac{15511210043330985983999999}{24!}\\rfloor')
          .N()
          .toString()
      ).toBe('24');
    });

    test('a float operand and an operand with no exact value do not change', () => {
      const ce = engineAt(p);
      expect(ce.box(['Floor', 2.7]).N().re).toBe(2);
      expect(ce.box(['Round', 3.14159, ['Rational', 1, 100]]).N().re).toBe(3.14);
      // π·10³⁰ has no exact number value: the float is rounded.
      const r = ce.box(['Floor', ['Multiply', 'Pi', ['Power', 10, 30]]]).N();
      expect(r.isExact).toBe(false);
      expect(r.re / 1e30).toBeCloseTo(Math.PI, 12);
    });

    test('the sign of a rounding function of an exact expression is exact', () => {
      const ce = engineAt(p);
      // The canonical operand is `Add(1/2, −10⁻³⁰)`, not a literal: the
      // predicates compare it with 1/2 within the tolerance.
      expect(ce.box(['Round', nearHalf]).sgn).toBe('zero');
      expect(ce.box(['Round', nearHalf], { form: 'structural' }).sgn).toBe(
        'zero'
      );
      const nearOne = ['Subtract', 1, ['Power', 10, -30]];
      expect(ce.box(['Floor', nearOne]).sgn).toBe('zero');
      expect(ce.box(['Truncate', nearOne]).sgn).toBe('zero');
      const nearMinusOne = ['Add', -1, ['Power', 10, -30]];
      expect(ce.box(['Ceil', nearMinusOne]).sgn).toBe('zero');
      // The values agree with the signs.
      expect(ce.box(['Floor', nearOne]).evaluate().json).toBe(0);
      expect(ce.box(['Ceil', nearMinusOne]).evaluate().json).toBe(0);
    });
  }
);

/**
 * Under `.N()`, a broadcast of a function that jumps at a point (`Floor`,
 * `Ceil`, `Round`, `Truncate`, `Fract`, `Sign`) over a collection uses the
 * exact elements of an exact collection, as the scalar case does. The
 * broadcast built its cells from the elements AFTER their approximation: at
 * 21 digits, the third element of `Range(1, 3)/3` is `0.999…`, and its floor
 * was `0`.
 */
describe.each(['machine', 21] as const)(
  'A broadcast of a rounding function under N (precision %s)',
  (p) => {
    // 25! = 15511210043330985984000000, so X = 25 − 1/24!: its floor is 24
    // and its ceiling is 25.
    const X = [
      'Divide',
      { num: '15511210043330985983999999' },
      ['Factorial', 24],
    ];
    const thirds = ['Divide', ['Range', 1, 3], 3];

    test('a list that is a collection only after evaluation', () => {
      const ce = engineAt(p);
      expect(ce.box(['Floor', thirds]).N().toString()).toBe('[0,0,1]');
      expect(ce.box(['Ceil', thirds]).N().toString()).toBe('[1,1,1]');
      expect(ce.box(['Truncate', thirds]).N().toString()).toBe('[0,0,1]');
      // Fract(k/3) is 1/3, 2/3, 0.
      const fract = ce.box(['Fract', thirds]).N();
      expect(fract.toString().endsWith(',0]')).toBe(true);
      // Sign(k/3 − 1) is −1, −1, 0.
      expect(
        ce
          .box(['Sign', ['Subtract', thirds, 1]])
          .N()
          .toString()
      ).toBe('[-1,-1,0]');
      // Round(k/2 − 10⁻³⁰) is 0, 1, 1: each value is just below a half.
      expect(
        ce
          .box([
            'Round',
            ['Subtract', ['Divide', ['Range', 1, 3], 2], ['Power', 10, -30]],
          ])
          .N()
          .toString()
      ).toBe('[0,1,1]');
    });

    // A list literal of exact elements: no function maps over a tuple.
    test('the elements of a list literal', () => {
      const ce = engineAt(p);
      expect(
        ce
          .box(['Floor', ['List', X, 1]])
          .N()
          .toString()
      ).toBe('[24,1]');
      expect(
        ce
          .box(['Ceil', ['List', X, 1]])
          .N()
          .toString()
      ).toBe('[25,1]');
      // The same values as without `.N()`.
      expect(
        ce
          .box(['Floor', ['List', X, 1]])
          .evaluate()
          .toString()
      ).toBe('[24,1]');
    });

    test('a lazy broadcast (more than 100 elements)', () => {
      const ce = engineAt(p);
      const r = ce.box(['Floor', ['Divide', ['Range', 1, 300], 3]]).N();
      const at = (k: number) => ce.box(['At', r, k]).evaluate().re;
      expect([at(3), at(299), at(300)]).toEqual([1, 99, 100]);
    });

    // Q = 1 − 10⁻³⁰: its float is 1 at both precisions, and its floor is 0.
    const Q = [
      'Rational',
      '999999999999999999999999999999',
      '1000000000000000000000000000000',
    ];

    test('a collection with a float element keeps its exact elements', () => {
      const ce = engineAt(p);
      expect(
        ce
          .box(['Floor', ['Abs', ['List', Q, 1.5]]])
          .N()
          .toString()
      ).toBe('[0,1]');
      // A lazy broadcast (more than 100 elements).
      const lazy = ce
        .box([
          'Floor',
          ['Abs', ['Join', ['List', Q], ['Range', 1, 300], ['List', 1.5]]],
        ])
        .N();
      const at = (k: number) => ce.box(['At', lazy, k]).evaluate().re;
      expect([at(1), at(2), at(302)]).toEqual([0, 1, 1]);
    });

    test('a lazy Map computes an element with an exact input exactly', () => {
      // At machine precision, the elements of a lazy `Map` under `.N()` are
      // computed by a compiled function on doubles
      // (`library/map-auto-compile.ts`). It received the float of an exact
      // input: the floor of Q was 1, and `Floor(√x·√3)` at 3 was 2 (the
      // product of the doubles is 2.9999999999999996).
      const ce = engineAt(p);
      const at = (json: unknown, k: number) =>
        ce.box(['At', ce.box(json as never).N(), k]).evaluate().re;
      expect(at(['Floor', ['Join', ['List', Q], ['Range', 1, 300]]], 1)).toBe(
        0
      );
      const body = ['Floor', ['Multiply', ['Sqrt', 'x'], ['Sqrt', 3]]];
      expect(
        at(['Map', ['Function', body, 'x'], ['Range', 1, 300]], 3)
      ).toBe(3);
    });

    test('a lazy Map that calls a function-valued symbol', () => {
      // A symbol declared `function` and assigned a literal has a value,
      // not an operator definition. Before 2026-10-17 the body of the value
      // was not read for a function that jumps at a point, and the compiled
      // code computed `Floor(√x·√3)` at the exact 3 with doubles: 2.
      const ce = engineAt(p);
      ce.declare('g', 'function');
      const body = ['Floor', ['Multiply', ['Sqrt', 'x'], ['Sqrt', 3]]];
      ce.assign('g', ce.box(['Function', body, 'x'] as never));
      const m = ce
        .box(['Map', ['Function', ['g', 'x'], 'x'], ['Range', 1, 300]])
        .N();
      const values = [...m.each()].map((x) => x.re);
      expect([values[2], values[11], values[26]]).toEqual([3, 6, 9]);
    });

    test('an exact rational times a range keeps its value', () => {
      // The float of Q is the integer 1, and the proof that a `Map` is
      // computed exactly with integers (`map-exact-proof.ts`) read Q as the
      // integer 1: the first element of `Q·Range(1, 300)` was 1, not Q.
      const ce = engineAt(p);
      const m = ce.box(['Multiply', ['Range', 1, 300], Q]).evaluate();
      expect(ce.box(['At', m, 1]).evaluate().json).toEqual(
        ce.box(Q).json
      );
      expect(
        ce.box(['At', ce.box(['Floor', m]).evaluate(), 2]).evaluate().re
      ).toBe(1);
    });

    test('the elements of a nested collection', () => {
      const ce = engineAt(p);
      expect(
        ce
          .box(['Floor', ['Abs', ['List', ['List', Q, 2]]]])
          .N()
          .toString()
      ).toBe('[[0,2]]');
    });

    test('the parse route', () => {
      const ce = engineAt(p);
      expect(
        ce
          .parse('\\lfloor\\frac{\\operatorname{Range}(1,3)}{3}\\rfloor')
          .N()
          .toString()
      ).toBe('[0,0,1]');
    });

    test('the async route', async () => {
      const ce = engineAt(p);
      const opts = { numericApproximation: true };
      const list = await ce.box(['Floor', thirds]).evaluateAsync(opts);
      expect(list.toString()).toBe('[0,0,1]');
      const pair = await ce
        .box(['Floor', ['List', X, 1]])
        .evaluateAsync(opts);
      expect(pair.toString()).toBe('[24,1]');
      const lazy = await ce
        .box(['Floor', ['Divide', ['Range', 1, 300], 3]])
        .evaluateAsync(opts);
      expect(ce.box(['At', lazy, 300]).evaluate().re).toBe(100);
    });

    test('a broadcast far from a jump does not change', () => {
      const ce = engineAt(p);
      expect(
        ce
          .box(['Floor', ['Multiply', ['Range', 1, 4], 1.5]])
          .N()
          .toString()
      ).toBe('[1,3,4,6]');
      expect(
        ce
          .box(['Floor', ['Divide', ['Range', 1, 3], 4]])
          .N()
          .toString()
      ).toBe('[0,0,0]');
      expect(
        ce
          .box(['Round', ['List', 2.4, 3.6]])
          .N()
          .toString()
      ).toBe('[2,4]');
    });
  }
);

/**
 * `Mod` and `Heaviside` jump at a point too: `Mod(a, m)` where `a/m` is an
 * integer, and `Heaviside` at 0. Under `.N()`, they use the exact values of
 * exact operands near that point, as the rounding family does. At 21
 * digits, the float of X = (25! − 1)/24! is `25`: `Mod(X, 1)` was `0` and
 * `Heaviside(X − 25)` was `1/2`.
 */
describe.each(['machine', 21] as const)(
  'Mod and Heaviside of an exact operand under N (precision %s)',
  (p) => {
    const F24 = 620448401733239439360000n; // 24!
    const BIG = 15511210043330985983999999n; // 25! − 1
    const X = ['Divide', { num: BIG.toString() }, ['Factorial', 24]];
    const X_LATEX = '\\frac{15511210043330985983999999}{24!}';

    test('the values, checked with bigint arithmetic', () => {
      // X = 24 + (24! − 1)/24!: Mod(X, 1) = 1 − 1/24!.
      expect(BIG / F24).toBe(24n);
      expect(BIG % F24).toBe(F24 - 1n);
      // 25·24! − BIG = 1: X < 25, and Mod(25, X) = 25 − X = 1/24!.
      expect(25n * F24 - BIG).toBe(1n);
    });

    test('Mod uses the exact values of its operands', () => {
      const ce = engineAt(p);
      const r = ce.box(['Mod', X, 1]).N();
      expect(r.isExact).toBe(false);
      expect(r.re).toBe(1);
      const s = ce.box(['Mod', 25, X]).N();
      expect(s.isExact).toBe(false);
      expect(s.re * Number(F24)).toBeCloseTo(1, 12);
      // Far from a jump, and with a float operand, nothing changes.
      expect(ce.box(['Mod', 7, 3]).N().json).toBe(1);
      expect(ce.box(['Mod', 7.5, 2]).N().re).toBe(1.5);
    });

    test('Heaviside uses the exact value of its operand', () => {
      const ce = engineAt(p);
      expect(ce.box(['Heaviside', ['Subtract', X, 25]]).N().json).toBe(0);
      expect(ce.box(['Heaviside', ['Subtract', 25, X]]).N().json).toBe(1);
      expect(ce.box(['Heaviside', 0]).N().json).toEqual(['Rational', 1, 2]);
    });

    test('a broadcast', () => {
      const ce = engineAt(p);
      expect(ce.box(['Mod', ['List', 1, 2, X], 1]).N().toString()).toBe(
        '[0,0,1]'
      );
      const r = ce.box(['Mod', 25, ['List', X, 3]]).N();
      expect(ce.box(['At', r, 1]).evaluate().re * Number(F24)).toBeCloseTo(
        1,
        12
      );
      expect(ce.box(['At', r, 2]).evaluate().re).toBe(1);
      expect(
        ce
          .box(['Heaviside', ['List', -1, 0, ['Subtract', X, 25]]])
          .N()
          .toString()
      ).toBe('[0,1/2,0]');
    });

    test('the parse route', () => {
      const ce = engineAt(p);
      expect(ce.parse(`${X_LATEX} \\bmod 1`).N().re).toBe(1);
      expect(
        ce.parse(`\\operatorname{Heaviside}(${X_LATEX}-25)`).N().json
      ).toBe(0);
    });
  }
);

/**
 * An EXACT constant expression that is not an exact number (`π·10³⁰`,
 * `e^10`, `ln 2`) is rounded from enclosures of its value at a precision
 * that is raised until the result is decided, as in Mathematica (user
 * decision 2026-09-30). The expected values are Mathematica 15.0 results.
 * A value exactly at a jump is never decided: it stays unevaluated under
 * `evaluate()`, and under `.N()` it is taken to be at the jump, as
 * Mathematica's `N` does when it reaches `$MaxExtraPrecision`.
 */
describe.each(['machine', 21] as const)(
  'Rounding an exact constant expression (precision %s)',
  (p) => {
    const PI_E30 = ['Multiply', 'Pi', ['Power', 10, 30]];

    test('the rounding family returns the exact integer', () => {
      const ce = engineAt(p);
      const cases: [unknown, string][] = [
        [['Floor', PI_E30], '3141592653589793238462643383279'],
        [['Ceil', PI_E30], '3141592653589793238462643383280'],
        [
          ['Floor', ['Multiply', -1, 'Pi', ['Power', 10, 30]]],
          '-3141592653589793238462643383280',
        ],
        [
          ['Round', ['Multiply', 'Pi', ['Power', 10, 20]]],
          '314159265358979323846',
        ],
        [
          ['Truncate', ['Multiply', -1, 'ExponentialE', ['Power', 10, 25]]],
          '-27182818284590452353602874',
        ],
        [
          ['Floor', ['Multiply', ['Sin', 1], ['Power', 10, 30]]],
          '841470984807896506652502321630',
        ],
        [
          ['Floor', ['Multiply', ['Zeta', 3], ['Power', 10, 40]]],
          '12020569031595942853997381615114499907649',
        ],
        [['Ceil', ['Power', 'ExponentialE', 10]], '22027'],
        [['Round', ['Add', ['Sqrt', 2], ['Sqrt', 3]]], '3'],
        [['Floor', ['Ln', 2]], '0'],
      ];
      for (const [x, want] of cases) {
        const r = ce.box(x as any).evaluate();
        expect([x, r.toString(), r.isExact]).toEqual([x, want, true]);
      }
    });

    test('far from a jump', () => {
      const ce = engineAt(p);
      expect(
        ce.box(['Floor', ['Multiply', ['Sin', 1], 10]]).evaluate().json
      ).toBe(8);
      expect(ce.box(['Floor', ['Multiply', ['Sin', 1], 10]]).N().re).toBe(8);
    });

    test('Round(x, step), Fract and Mod', () => {
      const ce = engineAt(p);
      // Mathematica: `Round[Pi, 1/10^25]`, `FractionalPart[Pi]`,
      // `Mod[Pi 10^30, 1]`.
      expect(
        ce
          .box(['Round', 'Pi', ['Power', 10, -25]])
          .evaluate()
          .isSame(
            ce.number([15707963267948966192313217n, 5000000000000000000000000n])
          )
      ).toBe(true);
      expect(
        ce.box(['Fract', 'Pi']).evaluate().isSame(ce.parse('\\pi-3'))
      ).toBe(true);
      const mod = ce.box(['Mod', PI_E30, 1]).evaluate();
      expect(
        mod.isSame(
          ce
            .box([
              'Subtract',
              PI_E30,
              { num: '3141592653589793238462643383279' },
            ])
            .evaluate()
        )
      ).toBe(true);
      // The value of the fractional digits after the 30th digit of π:
      // 0.502884197169399375105820974944…
      expect(ce.box(['Mod', PI_E30, 1]).N().re).toBeCloseTo(
        0.5028841971693994,
        14
      );
      expect(ce.box(['Fract', PI_E30]).N().re).toBeCloseTo(
        0.5028841971693994,
        14
      );
    });

    test('a value exactly at a jump stays unevaluated', () => {
      const ce = engineAt(p);
      // `(√2 + √3)² − 2√6` is `5`. Mathematica leaves
      // `Floor[(Sqrt[2] + Sqrt[3])^2 - 2 Sqrt[6]]` unevaluated too.
      const x = [
        'Subtract',
        ['Power', ['Add', ['Sqrt', 2], ['Sqrt', 3]], 2],
        ['Multiply', 2, ['Sqrt', 6]],
      ];
      expect(ce.box(['Floor', x]).evaluate().operator).toBe('Floor');
      // Mathematica: `N[Floor[(Sqrt[2] + Sqrt[3])^2 - 2 Sqrt[6]]]` is `5`.
      expect(ce.box(['Floor', x]).N().re).toBe(5);
      expect(ce.box(['Ceil', x]).N().re).toBe(5);
      expect(ce.box(['Fract', x]).N().re).toBe(0);
      expect(ce.box(['Mod', x, 1]).N().re).toBe(0);
      // `ln 6 − ln 2 − ln 3` is 0. Mathematica:
      // `N[Sign[Log[6] - Log[2] - Log[3]]]` is `0`.
      const zero = ['Subtract', ['Ln', 6], ['Add', ['Ln', 2], ['Ln', 3]]];
      expect(ce.box(['Sign', zero]).evaluate().operator).toBe('Sign');
      expect(ce.box(['Sign', zero]).N().re).toBe(0);
      expect(ce.box(['Heaviside', zero]).N().re).toBe(0.5);
      // At a half-integer, the tie rule rounds away from zero.
      expect(
        ce.box(['Round', ['Subtract', ['Rational', -5, 2], zero]]).N().re
      ).toBe(-3);
    });

    test('a value whose terms cancel at the working precision', () => {
      const ce = engineAt(p);
      // `√(10⁶⁰ + 10⁴⁰) − 10³⁰` is `4999999999.9999999999875…`, and it is
      // `10¹⁰` at 21 digits. Mathematica: `Floor[…]` is `4999999999`,
      // `Ceiling[…]` is `5000000000`.
      const s = [
        'Subtract',
        ['Sqrt', ['Add', ['Power', 10, 60], ['Power', 10, 40]]],
        ['Power', 10, 30],
      ];
      expect(ce.box(['Floor', s]).evaluate().json).toBe(4999999999);
      expect(ce.box(['Floor', s]).N().re).toBe(4999999999);
      expect(ce.box(['Ceil', s]).evaluate().json).toBe(5000000000);
      expect(ce.box(['Mod', s, 1]).N().re).toBeCloseTo(0.9999999999875, 12);
    });

    test('the .N() forms', () => {
      const ce = engineAt(p);
      const r = ce.box(['Floor', PI_E30]).N();
      expect(r.isExact).toBe(false);
      expect(r.re).toBe(3.141592653589793e30);
      expect(ce.box(['Ceil', ['Power', 'ExponentialE', 10]]).N().re).toBe(
        22027
      );
    });

    test('a broadcast', () => {
      const ce = engineAt(p);
      expect(
        ce
          .box(['Floor', ['List', PI_E30, 'ExponentialE']])
          .evaluate()
          .toString()
      ).toBe('[3141592653589793238462643383279,2]');
    });

    test('the parse route', () => {
      const ce = engineAt(p);
      expect(
        ce.parse('\\lfloor \\pi\\cdot 10^{30}\\rfloor').evaluate().toString()
      ).toBe('3141592653589793238462643383279');
      expect(ce.parse('\\lceil e^{10}\\rceil').evaluate().json).toBe(22027);
    });

    test('Sign and Heaviside', () => {
      const ce = engineAt(p);
      const q8 = [
        'Divide',
        { num: '314159265358979323846264338327950288' },
        ['Power', 10, 35],
      ];
      const q9 = [
        'Divide',
        { num: '314159265358979323846264338327950289' },
        ['Power', 10, 35],
      ];
      // Mathematica: `Sign[Pi - q8]` is 1, `Sign[Pi - q9]` is -1.
      for (const f of ['evaluate', 'N'] as const) {
        expect(ce.box(['Sign', ['Subtract', 'Pi', q8]])[f]().json).toBe(1);
        expect(ce.box(['Sign', ['Subtract', 'Pi', q9]])[f]().json).toBe(-1);
        expect(ce.box(['Heaviside', ['Subtract', 'Pi', q8]])[f]().json).toBe(1);
        expect(ce.box(['Heaviside', ['Subtract', 'Pi', q9]])[f]().json).toBe(0);
      }
    });
  }
);

/**
 * An enclosure that is still wide at the last precision does not count as
 * "at a jump": the float decides. The error bound of `sin` grows with its
 * argument, and the precision limit grows with the magnitude of the first
 * enclosure, so `sin(10²⁰⁰)` is decided at about 290 digits. The values are
 * Mathematica 15.0 results with `$MaxExtraPrecision = 2000`:
 * `sin(10²⁰⁰) = 0.969171481070262959066135…`,
 * `FractionalPart[Pi 10^200] = 0.442881097566593344612847…`,
 * `Mod[Pi 10^200, 7] = 4.442881097566593344612847…`.
 */
describe('An exact constant with a large argument or magnitude', () => {
  const SIN = ['Sin', ['Power', 10, 200]];
  const PI_E200 = ['Multiply', 'Pi', ['Power', 10, 200]];

  test('sin(10^200)', () => {
    const ce = engineAt(21);
    expect(ce.box(['Sign', SIN]).N().re).toBe(1);
    expect(ce.box(['Heaviside', SIN]).N().re).toBe(1);
    expect(ce.box(['Fract', SIN]).N().re).toBeCloseTo(0.969171481070263, 14);
    expect(ce.box(['Mod', SIN, 1]).N().re).toBeCloseTo(0.969171481070263, 14);
    expect(ce.box(['Round', SIN, ['Rational', 1, 1000]]).N().re).toBe(0.969);
  });

  test('π·10^200', () => {
    const ce = engineAt(21);
    expect(ce.box(['Fract', PI_E200]).N().re).toBeCloseTo(
      0.4428810975665933,
      14
    );
    expect(ce.box(['Mod', PI_E200, 7]).N().re).toBeCloseTo(
      4.442881097566593,
      14
    );
  });

  test('a magnitude beyond the limit uses the float, and is fast', () => {
    const ce = engineAt(21);
    const start = Date.now();
    const r = ce.box(['Floor', ['Power', 'Pi', 1000000]]).N();
    // The time depends on the load of the machine, so the limit is asserted
    // only in a `CE_PERF=1` run. The checks below (inexact result and value)
    // do not depend on time.
    if (process.env.CE_PERF === '1')
      expect(Date.now() - start).toBeLessThan(2000);
    expect(r.isExact).toBe(false);
    expect(r.toString()).toBe('7.45923232449144786349e+497149');
  }, 20000);

  test('an exact base raised to a large integer keeps the working precision', () => {
    const ce = engineAt(21);
    // Mathematica: `N[Pi^1000000, 25]` is `7.459232324491447863494856…`,
    // `N[Pi^-1000000, 25]` is `1.340620531038597921040399…`.
    expect(ce.box(['Power', 'Pi', 1000000]).N().toString()).toBe(
      '7.45923232449144786349e+497149'
    );
    expect(ce.box(['Power', 'Pi', -1000000]).N().toString()).toBe(
      '1.34062053103859792104e-497150'
    );
  });
});

/**
 * An exact constant is evaluated exactly before its enclosures are
 * computed: `π + 10⁻¹⁵⁰ − π` evaluates to the exact number `10⁻¹⁵⁰`, and
 * both routes see that number. A value that no evaluation simplifies, and
 * that is smaller than about `10^−(working + 50)` times its largest term, is
 * taken to be at the jump under `.N()` (a documented limit): it stays
 * unevaluated under `evaluate()`.
 */
describe('An exact constant is evaluated before it is enclosed', () => {
  const X = ['Subtract', ['Add', 'Pi', ['Power', 10, -150]], 'Pi'];
  // `(√2 + √3)² − 5 − 2√6` is 0, and `evaluate()` does not expand the
  // square, so this value is `10⁻¹⁵⁰` behind terms of size 10.
  const R = [
    'Add',
    ['Power', ['Add', ['Sqrt', 2], ['Sqrt', 3]], 2],
    -5,
    ['Multiply', -2, ['Sqrt', 6]],
    ['Power', 10, -150],
  ];

  test('a value that evaluation folds to an exact number', () => {
    const ce = engineAt(21);
    for (const f of ['evaluate', 'N'] as const) {
      expect(ce.box(['Sign', X])[f]().re).toBe(1);
      expect(ce.box(['Heaviside', X])[f]().re).toBe(1);
      expect(ce.box(['Less', 0, X])[f]().symbol).toBe('True');
    }
    expect(ce.box(X).isEqual(0)).toBe(false);
  });

  test('the documented limit: a value no evaluation simplifies', () => {
    const ce = engineAt(21);
    expect(ce.box(['Sign', R]).evaluate().operator).toBe('Sign');
    expect(ce.box(['Sign', R]).N().re).toBe(0);
    expect(ce.box(R).isEqual(0)).toBe(true);
    expect(ce.box(['Less', 0, R]).evaluate().symbol).toBe('False');
    expect(ce.box(['Less', 0, R]).N().symbol).toBe('False');
  });
});

/**
 * The operand `1/(√(10⁴⁰ + 1) − 10²⁰)` is `√(10⁴⁰ + 1) + 10²⁰`, about
 * `2·10²⁰ + 5·10⁻²¹`. At the first precision of the enclosures (31 digits)
 * the denominator rounds to `0` and has no enclosure. That failure depends
 * on the precision, so the enclosures are computed again at a higher
 * precision, where the terms no longer cancel.
 */
describe('An exact constant whose enclosure needs a higher precision', () => {
  const X = [
    'Divide',
    1,
    ['Subtract', ['Sqrt', ['Add', ['Power', 10, 40], 1]], ['Power', 10, 20]],
  ];

  test('a denominator that is 0 at the first precision', () => {
    const ce = engineAt(21);
    const floor = ce.box(['Floor', X]).evaluate();
    expect(floor.isSame(ce.number(200000000000000000000n))).toBe(true);
    const ceil = ce.box(['Ceil', X]).evaluate();
    expect(ceil.isSame(ce.number(200000000000000000001n))).toBe(true);
    expect(ce.box(['Sign', X]).evaluate().re).toBe(1);
    expect(ce.box(['Less', X, ['Power', 10, 21]]).evaluate().symbol).toBe(
      'True'
    );
  });

  // Above 325 digits the relative error of one rounding, `10^(2 − digits)`,
  // is not a double: it was `0`, and every enclosure was a point.
  // `cos(10⁻²¹⁰)` is `1 − 5·10⁻⁴²¹`, and its floor is `0`.
  test('a precision above 325 digits keeps an error bound', () => {
    const ce = engineAt(400);
    const x = ['Floor', ['Cos', ['Power', 10, -210]]];
    expect(ce.box(x).evaluate().re).toBe(0);
    expect(ce.box(x).N().re).toBe(0);
  });
});

describe('An exact base raised to an integer at machine precision', () => {
  test('the result is the double nearest to the exact value', () => {
    const ce = engineAt('machine');
    // Mathematica: `N[Pi^10, 20]` is `93648.047476083020974`, and the
    // nearest double is 93648.04747608303. `N[(7/3)^10, 20]` is
    // `4783.7431455232095378`.
    expect(ce.box(['Power', 'Pi', 10]).N().re).toBe(93648.04747608303);
    expect(ce.box(['Power', ['Rational', 7, 3], 10]).N().re).toBe(
      4783.74314552321
    );
    // An integer power of an integer is exact.
    expect(ce.box(['Power', 2, 100]).evaluate().toString()).toBe(
      '1267650600228229401496703205376'
    );
    expect(ce.box(['Power', 2, 100]).N().re).toBe(1.2676506002282294e30);
  });
});

describe('The sign of a Floor in the arguments of a function call', () => {
  // In `f(⌊31x⌋/31, ⌊31y⌋/31)` with `f = (x, y) ↦ √(x² + y²)`, the body
  // computes the sign of `⌊31x⌋` many times, and each one compares `31x`
  // with `1`. That `x` is the free `x` of the caller, but during the call
  // the name `x` is also the parameter of `f`, which has a value, so
  // `.unknowns` of `31x` was empty. The exact order of two constants
  // (`exactOrder()` in `boxed-expression/compare.ts`) then tried a higher
  // precision and a symbolic proof for each comparison: about 8 s for this
  // call (0.142.0 to 0.144.0), against about 15 ms for the same call with
  // the arguments `x/31` and `y/31`. The bound is loose for a loaded
  // machine.
  test('does not order the free symbol as a constant', () => {
    const ce = engineAt(21);
    ce.assign(
      'f',
      ce.parse('(x,y) \\mapsto \\sqrt{x^2+y^2}', { strict: false })
    );
    const call = ce.parse(
      'f(\\frac{\\lfloor 31x\\rfloor}{31},\\frac{\\lfloor 31y\\rfloor}{31})',
      { strict: false }
    );
    const start = performance.now();
    const result = call.evaluate();
    const elapsed = performance.now() - start;
    expect(result.toString()).toBe(
      'sqrt(1/961 * floor(31x)^2 + 1/961 * floor(31y)^2)'
    );
    // The time depends on the load of the machine, so the limit is asserted
    // only in a `CE_PERF=1` run. The result string above does not depend on
    // time.
    if (process.env.CE_PERF === '1') expect(elapsed).toBeLessThan(2000);
  });
});
