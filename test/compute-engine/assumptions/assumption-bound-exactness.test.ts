import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

/**
 * An assumed inequality bound is stored and compared EXACTLY.
 *
 * The bound used to be summed in a JavaScript number, so an exact bound the
 * machine cannot represent was rounded to the nearest double in EITHER
 * direction before it was stored, and every reader then took the stored
 * value as exact. `assume(v > 1 − 10⁻³⁰)` stored a strict lower bound of
 * exactly 1, from which `v > 1` was "proven" — refuted by `v = 1 − 10⁻³¹`.
 * The query side rounded too: with `u ≥ 1`, the query `u ≥ 1 + 10⁻³⁰`
 * projected its constant to the double 1 and was "proven" as well.
 */

const parse = (ce: ComputeEngine, s: string) =>
  ce.parse(s).evaluate().toString();

describe('assumption bounds are exact', () => {
  test('a lower bound within an ulp of 1 does not prove v > 1', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('v > 1 - 10^{-30}'));
    // Undecided: `v = 1 − 10⁻³¹` satisfies the assumption and refutes `v > 1`.
    expect(parse(ce, 'v > 1')).toBe('1 < v');
    expect(parse(ce, 'v \\geq 1')).toBe('1 <= v');
    expect(parse(ce, 'v \\leq 1')).toBe('v <= 1');
    expect(parse(ce, 'v < 1')).toBe('v < 1');
    // What the assumption does entail.
    expect(parse(ce, 'v > 1 - 10^{-30}')).toBe('True');
    expect(parse(ce, 'v \\geq 1 - 10^{-30}')).toBe('True');
    expect(parse(ce, 'v > 1 - 10^{-29}')).toBe('True');
    expect(parse(ce, 'v < 1 - 10^{-30}')).toBe('False');
    expect(parse(ce, 'v > 0')).toBe('True');
    expect(ce.symbol('v').isPositive).toBe(true);
  });

  test('the comparison predicates use the exact bound', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('v > 1 - 10^{-30}'));
    expect(ce.symbol('v').isGreater(1)).toBeUndefined();
    expect(ce.symbol('v').isGreater(ce.number(1))).toBeUndefined();
    expect(ce.symbol('v').isLessEqual(1)).toBeUndefined();
    expect(ce.number(1).isLess(ce.symbol('v'))).toBeUndefined();
    expect(ce.symbol('v').isGreater(0.5)).toBe(true);
    expect(ce.number(0.5).isLess(ce.symbol('v'))).toBe(true);
  });

  test('a query constant within an ulp of the bound is not rounded onto it', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('u \\geq 1'));
    // `u = 1` refutes `u ≥ 1 + 10⁻³⁰` and satisfies `u < 1 + 10⁻³⁰`.
    expect(ce.parse('u \\geq 1 + 10^{-30}').evaluate().operator).toBe(
      'LessEqual'
    );
    expect(ce.parse('u < 1 + 10^{-30}').evaluate().operator).toBe('Less');
    expect(parse(ce, 'u \\geq 1')).toBe('True');
    expect(parse(ce, 'u > 0.5')).toBe('True');
    expect(parse(ce, 'u < 0.5')).toBe('False');
  });

  test('a rational bound orders exactly against its neighbouring doubles', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('t > 1/3'));
    // 0.3333333333333333 is the double just below 1/3; 0.33333333333333337
    // is the double just above it.
    expect(parse(ce, 't > 0.3333333333333333')).toBe('True');
    expect(ce.parse('t > 0.33333333333333337').evaluate().operator).toBe(
      'Less'
    );
    expect(parse(ce, 't > 1/3')).toBe('True');
  });

  test('a compatible bound is not refused as a contradiction', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('v > 1 - 10^{-30}'));
    // `1 − 10⁻³⁰ < v < 1` is satisfiable; read as doubles both bounds were 1
    // and the strict pair was a contradiction.
    expect(ce.assume(ce.parse('v < 1'))).toBe('ok');
    expect(parse(ce, 'v < 1')).toBe('True');
    expect(parse(ce, 'v > 1 - 10^{-30}')).toBe('True');
  });

  test('the stored bound is the exact expression', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('t > 1/3'));
    const matches = ce.ask(ce.box(['Greater', 't', '_k']));
    expect(matches).toHaveLength(1);
    expect(matches[0]['_k'].isSame(ce.parse('1/3'))).toBe(true);
  });

  test('a tiny positive lower bound still proves the sign', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('s > 10^{-400}'));
    expect(ce.symbol('s').isPositive).toBe(true);
    expect(parse(ce, 's > 0')).toBe('True');
  });
});

describe('a dyadic rational bound against the equal double', () => {
  test('the equality is recognized in both directions', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('a \\geq 1/2'));
    // `a = 1/2` satisfies the assumption, so `a > 0.5` is not entailed.
    expect(ce.symbol('a').isGreater(0.5)).toBeUndefined();
    expect(ce.symbol('a').isGreaterEqual(0.5)).toBe(true);
    expect(ce.symbol('a').isLess(0.5)).toBe(false);
    expect(ce.number(0.5).isLess(ce.symbol('a'))).toBeUndefined();
    expect(ce.number(0.5).isLessEqual(ce.symbol('a'))).toBe(true);
    ce.assume(ce.parse('b \\leq 3/4'));
    expect(ce.symbol('b').isLessEqual(0.75)).toBe(true);
    expect(ce.symbol('b').isLess(0.75)).toBeUndefined();
    expect(ce.symbol('b').isGreater(0.75)).toBe(false);
  });
});

/**
 * A constant is rounded by `.N()`, and its float can be on the other side of
 * an exact bound than the constant: at 21 digits the float of `2/3` is above
 * `2/3`, and the float of `1/3` is below `1/3`. The bounds must not be
 * compared with that float.
 */
describe('CE-4128: a rounded constant is not compared with an exact bound', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value!.toString();

  test('the witness: x == 2/3 after assume(x <= 2/3)', () => {
    expect(
      run(`assume(x <= 2/3)
[x == 2/3, x != 2/3, N(x < 2/3)]`)
    ).toBe('[x == 2/3,x != 2/3,x < 2/3]');
  });

  test('the witness: r == 1/3 after assume(r >= 1/3)', () => {
    expect(
      run(`assume(r >= 1/3)
[r == 1/3, r != 1/3, N(r > 1/3)]`)
    ).toBe('[r == 1/3,r != 1/3,1/3 < r]');
  });

  const CONSTANTS: [string, MathJsonExpression][] = [
    ['2/3', ['Rational', 2, 3]],
    ['1/3', ['Rational', 1, 3]],
    ['-2/3', ['Rational', -2, 3]],
    ['3/4', ['Rational', 3, 4]],
    ['√2', ['Sqrt', 2]],
    ['√3', ['Sqrt', 3]],
    ['1 + 10⁻³⁰', ['Add', 1, ['Power', 10, -30]]],
  ];
  const RELATIONS = [
    'Equal',
    'NotEqual',
    'Less',
    'LessEqual',
    'Greater',
    'GreaterEqual',
  ];
  // The verdicts of `RELATIONS` for `x` and the bound itself.
  const VERDICTS: Record<string, string> = {
    LessEqual: '? ? ? T F ?',
    GreaterEqual: '? ? F ? ? T',
    Less: 'F T T T F F',
  };
  for (const precision of ['machine', 21, 50] as const)
    test(`evaluate(), N() and the predicates agree at the bound (precision ${precision})`, () => {
      for (const [name, constant] of CONSTANTS)
        for (const [relation, expected] of Object.entries(VERDICTS)) {
          const ce = new ComputeEngine();
          ce.precision = precision;
          expect(ce.assume(ce.box([relation, 'x', constant]))).toBe('ok');
          const verdict = (v: Expression) =>
            v.isSame(true) ? 'T' : v.isSame(false) ? 'F' : '?';
          const queries = RELATIONS.map((op) => ce.box([op, 'x', constant]));
          const label = `${name} ${relation}: `;
          expect(
            label + queries.map((q) => verdict(q.evaluate())).join(' ')
          ).toBe(label + expected);
          expect(label + queries.map((q) => verdict(q.N())).join(' ')).toBe(
            label + expected
          );
          const x = ce.symbol('x');
          const k = ce.box(constant);
          const equal = x.isEqual(k);
          const answers = [
            equal,
            equal === undefined ? undefined : !equal,
            x.isLess(k),
            x.isLessEqual(k),
            x.isGreater(k),
            x.isGreaterEqual(k),
          ];
          expect(
            label +
              answers
                .map((v) => (v === undefined ? '?' : v ? 'T' : 'F'))
                .join(' ')
          ).toBe(label + expected);
        }
    });

  test('a branch, a part of a symbol, a chain, a function and a list', () => {
    expect(
      run(`assume(x <= 2/3)
assume(y >= 1/3)
assume(abs(w) <= 2/3)
let k = 2/3
f(t) = x < t
[N(If(x < 2/3, 1, 2)), N(abs(w) < 2/3), N(0 < y > 1/3), N(f(2/3)), N(x < k), N([x, 5] < 2/3), N([y, 5] == 1/3)]`)
    ).toBe(
      '[If(x < 2/3, 1, 2),|w| < 2/3,1/3 < y,x < 2/3,x < 2/3,[x < 2/3,False],[y == 1/3,False]]'
    );
  });

  test('the asynchronous evaluation of a list', async () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\leq 2/3'));
    const comparison = ce.box(['Less', ['List', 'x', 5], ['Rational', 2, 3]]);
    const value = await comparison.evaluateAsync({
      numericApproximation: true,
    });
    expect(value.toString()).toBe('[x < 2/3,False]');
  });

  test('a bound of a declared type', () => {
    const ce = new ComputeEngine();
    ce.precision = 21;
    ce.declare('x', 'real<..1>');
    const k: MathJsonExpression = ['Subtract', 1, ['Power', 10, -30]];
    // `x = 1` refutes it, and the float of the constant is 1.
    expect(ce.box(['LessEqual', 'x', k]).N().operator).toBe('LessEqual');
  });

  test('a constant away from the bound, and a float bound, still decide', () => {
    expect(
      run(`assume(x <= 0)
assume(y < 0.1)
[x == Pi, x != Sqrt(2), x == 1/3, N(x < Pi), x == Ln(2), y == 1/10, N(y < 1/10)]`)
    ).toBe('[False,True,False,True,False,False,True]');
  });

  /** `evaluate()` and `N()` of the comparisons of `x` with `constant`. */
  const compare = (
    precision: 'machine' | 21,
    assumption: string,
    constant: MathJsonExpression
  ) => {
    const ce = new ComputeEngine();
    ce.precision = precision;
    ce.assume(ce.parse(assumption));
    const queries = RELATIONS.map((op) => ce.box([op, 'x', constant]));
    const verdict = (v: Expression) =>
      v.isSame(true) ? 'T' : v.isSame(false) ? 'F' : '?';
    return [
      queries.map((q) => verdict(q.evaluate())).join(' '),
      queries.map((q) => verdict(q.N())).join(' '),
    ];
  };

  test('a constant that is rounded onto the bound is decided by its exact order', () => {
    // The float of `1 ± e^(-100)` is 1 at both precisions.
    const tiny: MathJsonExpression = ['Exp', -100];
    for (const precision of ['machine', 21] as const) {
      const below = compare(precision, 'x < 1', ['Add', 1, tiny]);
      expect(below[0]).toBe('F T T T F F');
      expect(below[1]).toBe('F T T T F F');
      const above = compare(precision, 'x > 1', ['Subtract', 1, tiny]);
      expect(above[0]).toBe('F T F F T T');
      expect(above[1]).toBe('F T F F T T');
    }
  });

  test('a constant whose computed value is an integer', () => {
    // `tanh(100)` is less than 1, and its computed value is 1.
    for (const precision of ['machine', 21] as const)
      expect(compare(precision, 'x < 1', ['Tanh', 100])).toEqual([
        '? ? ? ? ? ?',
        '? ? ? ? ? ?',
      ]);
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x < 1'));
    const branch = ce.box(['If', ['Less', 'x', ['Tanh', 100]], 1, 2]);
    expect(branch.N().operator).toBe('If');
  });

  test('a symbol is not read again after another operand assigned it', async () => {
    const chain: MathJsonExpression = [
      'Less',
      'k',
      ['Block', ['Assign', 'k', 100], 2],
      ['List', 50, 60],
    ];
    const pair: MathJsonExpression = [
      'LessEqual',
      'k',
      ['Block', ['Assign', 'k', 2], 'x'],
    ];
    const fresh = () => {
      const ce = new ComputeEngine();
      ce.assign('k', ce.box(['Rational', 1, 3]));
      ce.assume(ce.parse('x \\leq 1/3'));
      return ce;
    };
    expect(fresh().box(chain).N().toString()).toBe('[True,True]');
    expect(
      (
        await fresh().box(chain).evaluateAsync({ numericApproximation: true })
      ).toString()
    ).toBe('[True,True]');
    expect(fresh().box(pair).N().operator).toBe('LessEqual');
    // An effect that comes before the read of `k` does not matter.
    const later: MathJsonExpression = [
      'Greater',
      'k',
      ['Block', ['Assign', 'j', 1], 'y'],
    ];
    const ce = new ComputeEngine();
    ce.assign('j', 0);
    ce.assign('k', ce.box(['Rational', 2, 3]));
    ce.assume(ce.parse('y \\leq 2/3'));
    expect(ce.box(later).N().operator).toBe('Less');
  });
});
