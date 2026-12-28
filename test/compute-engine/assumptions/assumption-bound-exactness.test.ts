import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { MachineNumericValue } from '../../../src/compute-engine/numeric-value/machine-numeric-value';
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

// A float and an exact number can be equal for a comparison and have different
// values: `1/10 = 0.1` is `True` at machine precision, where `0.1` is a double.
describe('CE-4197: a bound and a constant that are equal only once rounded', () => {
  test('the witness: y = 1/10 after assume(y >= 0.1) at machine precision', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.assume(ce.parse('y \\ge 0.1'));
    expect(ce.parse('y = 0.1').evaluate().toString()).toBe('y == 0.1');
    expect(ce.parse('y = 1/10').evaluate().toString()).toBe('y == 1/10');
    expect(ce.parse('1/10 = 0.1').evaluate().toString()).toBe('True');
  });

  // An exact number and a float with an equal value at the precision. The float
  // is above the exact number in some pairs, and below it in the others.
  const PAIRS: ['machine' | 21, string, string][] = [
    ['machine', '1/10', '0.1'],
    ['machine', '1/3', '0.3333333333333333'],
    ['machine', '\\sqrt{2}', '1.4142135623730951'],
    [21, '1/3', '0.333333333333333333333'],
    [21, '2/3', '0.666666666666666666667'],
  ];
  const engine = (precision: 'machine' | 21, ...assumptions: string[]) => {
    const ce = new ComputeEngine();
    ce.precision = precision;
    for (const s of assumptions) expect(ce.assume(ce.parse(s))).toBe('ok');
    return ce;
  };
  /** The verdicts of `=`, `≠`, `<`, `≤`, `>`, `≥` for `y` and `k`. */
  const verdicts = (ce: ComputeEngine, k: string) => {
    const letter = (v: Expression) =>
      v.isSame(true) ? 'T' : v.isSame(false) ? 'F' : '?';
    const y = ce.symbol('y');
    const c = ce.parse(k);
    const result = ['=', '\\ne', '<', '\\le', '>', '\\ge']
      .map((op) => letter(ce.parse(`y ${op} ${k}`).evaluate()))
      .join('');
    const answer = (v: boolean | undefined) =>
      v === undefined ? '?' : v ? 'T' : 'F';
    expect(
      [y.isLess(c), y.isLessEqual(c), y.isGreater(c), y.isGreaterEqual(c)]
        .map(answer)
        .join('')
    ).toBe(result.slice(2));
    expect(answer(y.isEqual(c))).toBe(result[0]);
    return result;
  };

  test.each(PAIRS)('precision %s, %s and %s', (precision, exact, float) => {
    const given = (op: string, bound: string, k: string) =>
      verdicts(engine(precision, `y ${op} ${bound}`), k);

    // An exact `y` just past the bound can round to it: nothing is proved.
    expect(given('\\ge', float, exact)).toBe('??????');
    expect(given('\\le', float, exact)).toBe('??????');
    // The rounded value of `y` is past the bound, so `y` is.
    expect(given('>', float, exact)).toBe('FTFFTT');
    expect(given('<', float, exact)).toBe('FTTTFF');
    // The rounded value of `y` can be the float.
    for (const op of ['\\ge', '>'])
      expect(given(op, exact, float)).toBe('??F??T');
    for (const op of ['\\le', '<'])
      expect(given(op, exact, float)).toBe('???TF?');
  });

  test.each(PAIRS)(
    'two assumptions, precision %s, %s and %s',
    (precision, exact, float) => {
      // Each of the two is kept, whatever their order.
      for (const [r, s] of [
        [`y \\ge ${float}`, `y \\ge ${exact}`],
        [`y > ${exact}`, `y > ${float}`],
        [`y \\ge ${exact}`, `y > ${float}`],
      ]) {
        const ce = engine(precision, r, s);
        expect(ce.parse(r).evaluate().toString()).toBe('True');
        expect(ce.parse(s).evaluate().toString()).toBe('True');
      }
      // `y` can be the exact number, or an exact number near it.
      for (const pair of [
        [`y \\ge ${float}`, `y \\le ${exact}`],
        [`y \\le ${float}`, `y \\ge ${exact}`],
      ]) {
        const ce = engine(precision, ...pair);
        const k = ce.parse(exact);
        expect(ce.box(['Equal', 'y', k]).evaluate().operator).toBe('Equal');
        expect(ce.box(['NotEqual', 'y', k]).evaluate().operator).toBe(
          'NotEqual'
        );
      }
      // No value of `y` satisfies the two.
      const ce = engine(precision, `y < ${float}`);
      expect(ce.assume(ce.parse(`y \\ge ${exact}`))).toBe('contradiction');
      // The second follows from the first.
      expect(ce.assume(ce.parse(`y \\le ${exact}`))).toBe('tautology');

      const two = engine(precision, `a \\ge ${float}`, `b \\le ${exact}`);
      const other = engine(precision, `a \\ge ${exact}`, `b \\le ${float}`);
      for (const e of [two, other]) {
        expect(e.symbol('a').isGreater(e.symbol('b'))).toBeUndefined();
        expect(e.symbol('a').isGreaterEqual(e.symbol('b'))).toBeUndefined();
      }
      // A strict float bound separates the two.
      for (const pair of [
        [`a > ${float}`, `b \\le ${exact}`],
        [`a \\ge ${exact}`, `b < ${float}`],
      ]) {
        const e = engine(precision, ...pair);
        expect(e.symbol('a').isGreater(e.symbol('b'))).toBe(true);
        expect(e.symbol('b').isLess(e.symbol('a'))).toBe(true);
      }
    }
  );

  test('a constant that is not reduced to a number', () => {
    const ce = engine('machine', 'y \\ge 0.6666666666666666', 'y \\le 2/3');
    const k = ce.parse('\\cos(0)\\cdot 2/3');
    expect(ce.symbol('y').isEqual(k)).toBeUndefined();
    expect(ce.symbol('y').isLess(k)).toBeUndefined();
    expect(ce.symbol('y').isLessEqual(k)).toBe(true);
  });

  test('a part of a symbol', () => {
    const ce = engine('machine', '|w| \\ge 0.1');
    expect(ce.parse('|w| > 1/10').evaluate().toString()).toBe('1/10 < |w|');
  });
});

// `h` is the double nearest to 14/15, `0.93333333333333334813…`. Its shortest
// digits are the decimal `L`, which is below. The two numbers are written with
// the same digits.
describe('A DOUBLE BESIDE A DECIMAL BOUND IS READ BY ITS VALUE (CE-4125)', () => {
  const L = { num: '0.9333333333333333' };
  const setup = () => {
    const ce = new ComputeEngine();
    const h = ce.number(new MachineNumericValue(14 / 15));
    return { ce, h, L: ce.box(L), y: ce.symbol('y') };
  };

  test('the witness: y ≥ L does not prove y ≥ h', () => {
    const ce = new ComputeEngine();
    const h = ce.number(new MachineNumericValue(14 / 15));
    const L = ce.box({ num: '0.9333333333333333' });
    const y = ce.symbol('y');
    ce.assume(ce.function('GreaterEqual', [y, L]));
    expect(y.isGreaterEqual(h)).toBeUndefined();
    ce.assign('y', L);
    expect(y.isGreaterEqual(h)).toBe(false);
  });

  test('the operators and the reversed operands', () => {
    const { ce, h, L, y } = setup();
    ce.assume(ce.function('GreaterEqual', [y, L]));
    expect(h.isLessEqual(y)).toBeUndefined();
    expect(ce.function('GreaterEqual', [y, h]).evaluate().operator).toBe(
      'LessEqual'
    );
    expect(ce.function('Less', [y, h]).evaluate().operator).toBe('Less');
    expect(ce.function('GreaterEqual', [y, L]).evaluate().toString()).toBe(
      'True'
    );
    // A JavaScript number is the decimal of its shortest digits.
    expect(y.isGreaterEqual(14 / 15)).toBe(true);
  });

  test('a bound of a part, Abs(y) ≥ L', () => {
    const { ce, h, L, y } = setup();
    const abs = ce.function('Abs', [y]);
    ce.assume(ce.function('GreaterEqual', [abs, L]));
    expect(ce.function('GreaterEqual', [abs, h]).evaluate().operator).toBe(
      'LessEqual'
    );
    expect(ce.function('GreaterEqual', [abs, L]).evaluate().toString()).toBe(
      'True'
    );
  });

  test('a bound that is a double', () => {
    const { ce, h, L, y } = setup();
    ce.assume(ce.function('LessEqual', [y, h]));
    expect(y.isLessEqual(h)).toBe(true);
    expect(y.isLessEqual(L)).toBeUndefined();
    const z = ce.symbol('z');
    ce.assume(ce.function('GreaterEqual', [z, h]));
    expect(z.isGreater(L)).toBe(true);
  });

  test('the bounds of two symbols', () => {
    const { ce, h, L } = setup();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((s) => ce.symbol(s));
    ce.assume(ce.function('GreaterEqual', [a, L]));
    ce.assume(ce.function('LessEqual', [b, h]));
    expect(a.isGreaterEqual(b)).toBeUndefined();
    ce.assume(ce.function('GreaterEqual', [c, h]));
    ce.assume(ce.function('LessEqual', [d, L]));
    expect(c.isGreater(d)).toBe(true);
  });

  test('two assumptions, one with the decimal and one with the double', () => {
    const { ce, h, L } = setup();
    const assume = (op: string, s: string, k: Expression) =>
      ce.assume(ce.function(op, [ce.symbol(s), k]));
    // Values between L and h exist.
    expect(assume('Greater', 'a', L)).toBe('ok');
    expect(assume('Less', 'a', h)).toBe('ok');
    expect(ce.symbol('a').isGreater(L)).toBe(true);
    expect(ce.symbol('a').isLess(h)).toBe(true);
    expect(ce.symbol('a').isLess(ce.box({ num: '0.93333333333333334' }))).toBe(
      undefined
    );
    // The second bound is tighter, and is kept.
    expect(assume('GreaterEqual', 'b', L)).toBe('ok');
    expect(assume('GreaterEqual', 'b', h)).toBe('ok');
    expect(ce.symbol('b').isGreaterEqual(h)).toBe(true);
    // No value is at least h and at most L.
    expect(assume('LessEqual', 'c', L)).toBe('ok');
    expect(assume('GreaterEqual', 'c', h)).toBe('contradiction');
  });

  test('a bound of a type still admits the double of its digits', () => {
    const ce = new ComputeEngine();
    const tenth = ce.number(new MachineNumericValue(0.1));
    ce.declare('u', 'real<..0.1>');
    const u = ce.symbol('u');
    expect(u.isLessEqual(tenth)).toBe(true);
    expect(u.isLess(tenth)).toBeUndefined();
    // With an assumption too, the tightest bound decides.
    ce.assume(ce.function('Less', [u, tenth]));
    expect(u.isLess(tenth)).toBe(true);
    expect(u.isLess(ce.box({ num: '0.1' }))).toBeUndefined();
  });

  test('the witness of CE-4369: the type real<..0.1> does not prove u ≤ 0.1', () => {
    const ce = new ComputeEngine();
    const m = ce.number(new MachineNumericValue(0.1));
    const D = ce.box({ num: '0.1' });
    ce.declare('u', 'real<..0.1>');
    const u = ce.symbol('u');
    expect(u.isLessEqual(D)).toBeUndefined();
    expect(D.isGreaterEqual(u)).toBeUndefined();
    ce.assign('u', m);
    expect(u.isLessEqual(D)).toBe(false);
  });

  // A closed end of a type range admits the double and the decimal of its
  // digits. The double 0.1 is above the decimal, and the double 0.3 is below.
  test.each([
    ['real<..0.1>', 0.1, 'isLessEqual', true, undefined],
    ['real<0.1..>', 0.1, 'isGreaterEqual', undefined, true],
    ['real<..0.3>', 0.3, 'isLessEqual', undefined, true],
    ['real<0.3..>', 0.3, 'isGreaterEqual', true, undefined],
    // An open end excludes the two.
    ['real<..<0.1>', 0.1, 'isLess', true, true],
    ['real<0.3<..>', 0.3, 'isGreater', true, true],
    // The double 0.5 is the decimal.
    ['real<..0.5>', 0.5, 'isLessEqual', true, true],
  ] as const)(
    'at 21 digits, a value of the type %s, the double %d and its decimal: %s (CE-4369)',
    (type, d, predicate, besideDouble, besideDecimal) => {
      const ce = new ComputeEngine();
      ce.declare('u', type);
      const u = ce.symbol('u');
      expect(u[predicate](ce.number(new MachineNumericValue(d)))).toBe(
        besideDouble
      );
      expect(u[predicate](ce.box({ num: String(d) }))).toBe(besideDecimal);
      expect(u[predicate](d)).toBe(besideDecimal);
      expect(u[predicate](ce.number([Math.round(d * 10), 10]))).toBe(
        besideDecimal
      );
    }
  );

  test.each([21, 50])(
    'at %d digits, a proof from a type holds for the double and the decimal of its end (CE-4369)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const PREDICATES = [
        'isLess',
        'isLessEqual',
        'isGreater',
        'isGreaterEqual',
        'isEqual',
      ] as const;
      let i = 0;
      // The last double is the integer 2^60, whose shortest digits are the
      // integer 1152921504606847000.
      // The standard run takes a sample of the ends.
      const ends = process.env.CE_NIGHTLY
        ? [0.1, 0.3, 0.5, -0.1, 2 ** 60]
        : [0.3, 2 ** 60];
      for (const d of ends) {
        const values = [
          ce.number(new MachineNumericValue(d)),
          ce.number(d),
          ce.number(new MachineNumericValue(d * (1 + 2 ** -52))),
          ce.number(new MachineNumericValue(d * (1 - 2 ** -52))),
        ];
        for (const type of [
          `real<..${d}>`,
          `real<${d}..>`,
          `real<..<${d}>`,
          `real<${d}<..>`,
          `real<${d}..${d}>`,
        ]) {
          const free = `u${i++}`;
          ce.declare(free, type);
          const u = ce.symbol(free);
          for (const value of values) {
            const held = `v${i++}`;
            ce.declare(held, type);
            try {
              ce.assign(held, value);
            } catch {
              continue; // The type does not admit this value
            }
            for (const k of values)
              for (const predicate of PREDICATES) {
                const claim = u[predicate](k);
                if (claim === undefined) continue;
                expect([type, predicate, String(k), claim]).toEqual([
                  type,
                  predicate,
                  String(k),
                  value[predicate](k),
                ]);
              }
          }
        }
      }
    }
  );

  test.each([
    ['real<..0.1>', 'LessEqual', 0.1, 'isLessEqual'],
    ['real<0.3..>', 'GreaterEqual', 0.3, 'isGreaterEqual'],
  ] as const)(
    'for the type %s, an assumption %s %d that the type does not decide is recorded (CE-4369)',
    (type, operator, d, predicate) => {
      const ce = new ComputeEngine();
      ce.declare('u', type);
      const u = ce.symbol('u');
      const fact = ce.function(operator, [u, ce.number(d)]);
      expect(u[predicate](d)).toBeUndefined();
      expect(ce.assume(fact)).toBe('ok');
      expect(u[predicate](d)).toBe(true);
      expect(ce.assume(fact)).toBe('tautology');
    }
  );

  test('a real symbol compared with an infinity is still a tautology', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const x = ce.symbol('x');
    expect(ce.assume(ce.function('Less', [x, ce.PositiveInfinity]))).toBe(
      'tautology'
    );
    expect(ce.assume(ce.function('Less', [ce.NegativeInfinity, x]))).toBe(
      'tautology'
    );
  });

  test('at machine precision, the bound of a type does not order a rational that is equal to it (CE-4399)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.declare('b', 'real<..0.6666666666666666>');
    expect(ce.parse('b \\ge 2/3').evaluate().operator).toBe('LessEqual');
    expect(ce.parse('b < 2/3').evaluate().operator).toBe('Less');
    ce.assign('b', ce.parse('0.6666666666666666'));
    expect(ce.parse('b \\ge 2/3').evaluate().toString()).toBe('True');
  });

  test.each([15, 16, 17, 21, 50])(
    'at %d digits, the bounds agree with the comparison of the values',
    (precision) => {
      const { ce, h, L, y } = setup();
      ce.precision = precision;
      ce.assume(ce.function('GreaterEqual', [y, L]));
      expect(y.isGreaterEqual(h)).toBe(
        L.isGreaterEqual(h) === true ? true : undefined
      );
      const z = ce.symbol('z');
      ce.assume(ce.function('LessEqual', [z, L]));
      expect(z.isLess(h)).toBe(L.isLess(h) === true ? true : undefined);
    }
  );

  // The first decimal has the shortest digits of `h`. The others can have more
  // digits than the working precision, and are below or above `h`.
  const DECIMALS = [
    '0.9333333333333333',
    '0.93333333333333334',
    '0.93333333333333339',
    '0.9333333333333333481362',
    '0.9333333333333333481364',
  ];
  test.each(
    [15, 16, 17, 21, 50].flatMap((p) => DECIMALS.map((d) => [p, d] as const))
  )(
    'at %d digits, a proof with h and %s holds for a value equal to the bound',
    (precision, digits) => {
      const { ce, h } = setup();
      ce.precision = precision;
      const D = ce.box({ num: digits });
      let i = 0;
      for (const [bound, k] of [
        [h, D],
        [D, h],
      ]) {
        for (const op of ['GreaterEqual', 'LessEqual']) {
          const s = ce.symbol(`s${i++}`);
          expect(ce.assume(ce.function(op, [s, bound]))).toBe('ok');
          const proofs = [
            [s.isLess(k), bound.isLess(k)],
            [s.isLessEqual(k), bound.isLessEqual(k)],
            [s.isGreater(k), bound.isGreater(k)],
            [s.isGreaterEqual(k), bound.isGreaterEqual(k)],
            [s.isEqual(k), bound.isEqual(k)],
          ];
          for (const [proof, value] of proofs)
            if (proof !== undefined) expect(proof).toBe(value);
        }
        // `bound` is in both ranges when it compares so with `k`.
        const s = ce.symbol(`s${i++}`);
        ce.assume(ce.function('LessEqual', [s, bound]));
        expect(ce.assume(ce.function('GreaterEqual', [s, k]))).toBe(
          bound.isGreaterEqual(k) === true ? 'ok' : 'contradiction'
        );
        // Two lower bounds: each one is proved after the two assumptions,
        // unless the decimal has more digits than the precision.
        if (digits.length - 2 > Math.max(precision, 16)) continue;
        for (const op of ['GreaterEqual', 'Greater']) {
          const t = ce.symbol(`s${i++}`);
          ce.assume(ce.function('GreaterEqual', [t, bound]));
          expect(ce.assume(ce.function(op, [t, k]))).toBe(
            (op === 'Greater' ? bound.isGreater(k) : bound.isGreaterEqual(k))
              ? 'tautology'
              : 'ok'
          );
          expect(t.isGreaterEqual(bound)).toBe(true);
          expect(t.isGreaterEqual(k)).toBe(true);
          if (op === 'Greater') expect(t.isGreater(k)).toBe(true);
        }
      }
    }
  );

  test('a decimal with more digits than the precision, beside the integer 1', () => {
    const { ce } = setup();
    const D = ce.box({ num: '0.999999999999999999999999999999' });
    const one = ce.number(new MachineNumericValue(1));
    const [v, w] = [ce.symbol('v'), ce.symbol('w')];
    ce.assume(ce.function('Greater', [v, D]));
    expect(v.isGreater(one)).toBeUndefined();
    ce.assume(ce.function('GreaterEqual', [w, one]));
    expect(w.isGreater(D)).toBe(true);
  });

  test.each<MathJsonExpression>([
    { num: '0.499999999999999999999999999999' },
    [
      'Rational',
      { num: '499999999999999999999999999999' },
      { num: '1000000000000000000000000000000' },
    ],
  ])('y > 1/2 − 10^(-30), as %j, does not exclude the double 0.5', (bound) => {
    const { ce, y } = setup();
    const half = ce.number(new MachineNumericValue(0.5));
    ce.assume(ce.function('Greater', [y, ce.box(bound)]));
    expect(y.isGreater(half)).toBeUndefined();
    expect(y.isLessEqual(half)).toBeUndefined();
    // 1/2 satisfies the two.
    expect(ce.assume(ce.function('LessEqual', [y, half]))).toBe('ok');
  });

  test('bounds of types and of assumptions do not prove two symbols equal', () => {
    const ce = new ComputeEngine();
    const [x, y] = ['x', 'y'].map((name) => {
      ce.declare(name, 'real<..0.1>');
      const s = ce.symbol(name);
      ce.assume(ce.function('GreaterEqual', [s, ce.box({ num: '0.1' })]));
      return s;
    });
    // `x` can be the double 0.1, and `y` the decimal.
    expect(x.isGreater(y)).toBeUndefined();
    expect(x.isEqual(y)).toBeUndefined();
  });
});

describe('A BOUND AND A FLOAT THAT ARE EQUAL ONLY ONCE ROUNDED (CE-4377)', () => {
  test.each([15, 16])(
    'the witness: at %d digits, z ≥ h does not prove z > 14/15',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const h = ce.number(new MachineNumericValue(14 / 15));
      const Q = ce.box(['Rational', 14, 15]);
      const z = ce.symbol('z');
      ce.assume(ce.function('GreaterEqual', [z, h]));
      expect(z.isGreater(Q)).toBeUndefined();
      expect(h.isGreater(Q)).toBe(false);
    }
  );

  test('the witness: at 17 digits, y ≤ 0.3 does not prove y < 0.3000000000000000001', () => {
    const ce = new ComputeEngine();
    ce.precision = 17;
    const D = ce.box({ num: '0.3' });
    const k = ce.box({ num: '0.3000000000000000001' });
    const y = ce.symbol('y');
    ce.assume(ce.function('LessEqual', [y, D]));
    expect(y.isLess(k)).toBeUndefined();
    expect(D.isLess(k)).toBe(false);
    // The weak relation is still proved.
    expect(y.isLessEqual(k)).toBe(true);
    ce.declare('r', 'real<..0.3>');
    expect(ce.symbol('r').isLess(k)).toBeUndefined();
    expect(ce.symbol('r').isLessEqual(k)).toBe(true);
  });

  test('at 21 digits, the two decimals are different, and y ≤ 0.3 proves y < k', () => {
    const ce = new ComputeEngine();
    const k = ce.box({ num: '0.3000000000000000001' });
    const y = ce.symbol('y');
    ce.assume(ce.function('LessEqual', [y, ce.box({ num: '0.3' })]));
    expect(y.isLess(k)).toBe(true);
  });

  const DECIMALS = [
    { num: '0.2999999999999999999' },
    { num: '0.3' },
    { num: '0.3000000000000000001' },
  ];
  test('a float bound equal to 2π once rounded, beside an exact bound', () => {
    const ce = new ComputeEngine();
    ce.precision = 17;
    const w = ce.function('Multiply', [2, 'Pi']);
    const F = ce.box({ num: '6.2831853071795864770' });
    const Q = ce.box([
      'Rational',
      { num: '62831853071795864769253' },
      { num: '10000000000000000000000' },
    ]);
    expect(F.isGreater(w)).toBe(false);
    const s = ce.symbol('s');
    expect(ce.assume(ce.function('GreaterEqual', [s, F]))).toBe('ok');
    expect(ce.assume(ce.function('LessEqual', [s, Q]))).toBe('ok');
    expect(s.isGreater(w)).toBeUndefined();
    expect(s.isEqual(w)).toBeUndefined();
    // The same with the signs reversed, for an upper bound
    const t = ce.symbol('t');
    expect(ce.assume(ce.function('LessEqual', [t, F.neg()]))).toBe('ok');
    expect(ce.assume(ce.function('GreaterEqual', [t, Q.neg()]))).toBe('ok');
    expect(t.isLess(w.neg())).toBeUndefined();
    expect(t.isEqual(w.neg())).toBeUndefined();
  });

  // The first three are adjacent, and equal at 16 digits.
  const DOUBLES = [
    1.2999999999999998, 1.3, 1.3000000000000003, 1.300000000000001,
  ];

  test('at 16 digits, the adjacent doubles of the next test are equal', () => {
    const ce = new ComputeEngine();
    ce.precision = 16;
    const [a, b, c, d] = DOUBLES.map((x) =>
      ce.number(new MachineNumericValue(x))
    );
    expect(a.isEqual(b)).toBe(true);
    expect(b.isEqual(c)).toBe(true);
    expect(c.isEqual(d)).toBe(false);
    const y = ce.symbol('y');
    ce.assume(ce.function('LessEqual', [y, b]));
    expect(y.isLess(c)).toBeUndefined();
    expect(y.isLessEqual(c)).toBe(true);
  });

  test.each(
    [15, 16, 17, 18, 21].flatMap((p) =>
      (['decimals', 'doubles'] as const).map((kind) => [p, kind] as const)
    )
  )(
    'at %d digits, a proof between two %s holds for a value equal to the bound',
    (precision, kind) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const values =
        kind === 'decimals'
          ? DECIMALS.map((x) => ce.box(x))
          : DOUBLES.map((x) => ce.number(new MachineNumericValue(x)));
      let i = 0;
      const symbolWith = (op: string, bound: Expression) => {
        const s = ce.symbol(`s${i++}`);
        expect(ce.assume(ce.function(op, [s, bound]))).toBe('ok');
        return s;
      };
      for (const bound of values)
        for (const k of values) {
          const isLess = bound.isLess(k) === true;
          const isGreater = bound.isGreater(k) === true;

          const upper = symbolWith('LessEqual', bound);
          expect(upper.isLess(k)).toBe(isLess ? true : undefined);
          expect(upper.isEqual(k)).toBe(isLess ? false : undefined);
          const lower = symbolWith('GreaterEqual', bound);
          expect(lower.isGreater(k)).toBe(isGreater ? true : undefined);
          expect(lower.isEqual(k)).toBe(isGreater ? false : undefined);

          // A part of a symbol
          const abs = ce.function('Abs', [ce.symbol(`s${i++}`)]);
          ce.assume(ce.function('LessEqual', [abs, bound]));
          const partIsLess = ce.function('Less', [abs, k]).evaluate();
          expect(partIsLess.isSame(ce.True)).toBe(isLess);
          expect(partIsLess.isSame(ce.False)).toBe(false);

          // Two symbols, each with one bound
          const other = symbolWith('GreaterEqual', k);
          expect(upper.isLess(other)).toBe(isLess ? true : undefined);
          expect(other.isGreater(upper)).toBe(isLess ? true : undefined);

          // `bound` satisfies the two assumptions when it is at least `k`.
          expect(ce.assume(ce.function('GreaterEqual', [upper, k]))).toBe(
            isLess ? 'contradiction' : 'ok'
          );
          if (!isLess) expect(upper.isGreaterEqual(k)).toBe(true);
        }
    }
  );
});

describe('A FLOAT BOUND EQUAL TO AN EXACT CONSTANT ONLY ONCE ROUNDED (CE-4737)', () => {
  test('the witness: at 17 digits, s ≥ F does not prove s ≥ 2π', () => {
    const ce = new ComputeEngine();
    ce.precision = 17;
    const w = ce.function('Multiply', [2, 'Pi']);
    const F = ce.box({ num: '6.2831853071795864770' }); // just above 2π
    const P = ce.number([62831853071795864769252n, 10n ** 22n]); // just below 2π
    const s = ce.symbol('s');
    ce.assume(ce.function('GreaterEqual', [s, F]));
    expect(P.isGreaterEqual(F)).toBe(true);
    expect(P.isGreaterEqual(w)).toBe(false);
    expect(s.isGreaterEqual(w)).toBeUndefined();
    const query = ce.function('GreaterEqual', [s, w]);
    for (const value of [query.evaluate(), query.N()]) {
      expect(value.isSame(ce.True)).toBe(false);
      expect(value.isSame(ce.False)).toBe(false);
    }
  });

  // At machine precision, a constant symbol has a type whose ends are floats.
  test.each([
    ['Pi', '3.141592653589793'],
    ['GoldenRatio', '1.618033988749895'],
    ['ExponentialE', '2.718281828459045'],
  ])('at 15 digits, the float of %s as a bound', (name, digits) => {
    const ce = new ComputeEngine();
    ce.precision = 15;
    const k = ce.symbol(name);
    const F = ce.box({ num: digits });
    const symbolWith = (op: string, s: string) => {
      ce.assume(ce.function(op, [ce.symbol(s), F]));
      return ce.symbol(s);
    };
    const upper = symbolWith('LessEqual', 'a');
    expect(upper.isLessEqual(k)).toBeUndefined();
    expect(upper.isGreater(k)).toBeUndefined();
    expect(k.isGreaterEqual(upper)).toBeUndefined();
    const lower = symbolWith('GreaterEqual', 'b');
    expect(lower.isGreaterEqual(k)).toBeUndefined();
    expect(k.isLessEqual(lower)).toBeUndefined();
    // A strict bound still proves the relation.
    expect(symbolWith('Less', 'c').isLess(k)).toBe(true);
    expect(symbolWith('Greater', 'd').isGreater(k)).toBe(true);
  });

  test('a part of a symbol, and a variable that holds the constant', () => {
    const ce = new ComputeEngine();
    ce.precision = 17;
    const F = ce.box({ num: '6.2831853071795864770' });
    ce.assign('k', ce.function('Multiply', [2, 'Pi']));
    const abs = ce.function('Abs', [ce.symbol('z')]);
    ce.assume(ce.function('LessEqual', [abs, F]));
    ce.assume(ce.function('LessEqual', [ce.symbol('y'), F]));
    for (const x of [abs, ce.symbol('y')]) {
      const query = ce.function('LessEqual', [x, ce.symbol('k')]);
      expect(query.evaluate().isSame(ce.True)).toBe(false);
      expect(query.N().isSame(ce.True)).toBe(false);
    }
  });

  // At 15 digits, 2 ln 3 is computed as the double below its nearest double.
  test.each([undefined, 0])(
    'a constant that is computed with a wrong last digit (tolerance: %p)',
    (tolerance) => {
      const ce = new ComputeEngine();
      ce.precision = 15;
      if (tolerance !== undefined) ce.tolerance = tolerance;
      const w = ce.function('Multiply', [2, ['Ln', 3]]);
      const below = w.N();
      const nearest = ce.number(2.1972245773362196);
      expect(nearest.isGreater(below)).toBe(true);
      const P = ce.number([219722457733621938n, 10n ** 17n]);
      expect(P.isGreater(below)).toBe(true);
      expect(P.isGreaterEqual(nearest)).toBe(true);
      expect(P.isLess(w)).toBe(true);

      ce.assume(ce.function('GreaterEqual', [ce.symbol('s'), nearest]));
      expect(ce.symbol('s').isGreaterEqual(w)).toBeUndefined();
      ce.assume(ce.function('Greater', [ce.symbol('t'), below]));
      expect(ce.symbol('t').isGreater(w)).toBeUndefined();
      ce.assume(ce.function('Greater', [ce.symbol('u'), nearest]));
      expect(ce.symbol('u').isGreater(w)).toBe(true);
    }
  );

  // The value of the constant is just below 5·10⁹, but it is computed as 10¹⁰.
  test.each([['6000000000.5'], ['6000000001']])(
    'a variable that holds a constant whose terms cancel, beside s ≤ %s',
    (bound) => {
      const ce = new ComputeEngine();
      const w = ce.parse('\\sqrt{10^{60}+10^{40}}-10^{30}');
      ce.assign('k', w);
      const s = ce.symbol('s');
      ce.assume(ce.function('LessEqual', [s, { num: bound }]));
      expect(ce.number(6000000000).isLess(w)).toBe(false);
      for (const x of [w, ce.symbol('k')]) {
        expect(s.isLess(x)).toBeUndefined();
        expect(s.isLessEqual(x)).toBeUndefined();
      }
    }
  );

  test('two weak bounds at the float do not prove an equality', () => {
    const ce = new ComputeEngine();
    ce.precision = 17;
    const F = ce.box({ num: '6.2831853071795864770' });
    const s = ce.symbol('s');
    ce.assume(ce.function('GreaterEqual', [s, F]));
    ce.assume(ce.function('LessEqual', [s, F]));
    expect(s.isEqual(ce.function('Multiply', [2, 'Pi']))).toBeUndefined();
  });

  test('N() of a comparison with a fraction is undecided as evaluate() is', () => {
    const ce = new ComputeEngine();
    ce.precision = 17;
    const s = ce.symbol('s');
    ce.assume(ce.function('GreaterEqual', [s, { num: '0.33333333333333333' }]));
    const query = ce.function('GreaterEqual', [s, ['Rational', 1, 3]]);
    expect(query.evaluate().isSame(ce.True)).toBe(false);
    expect(query.N().isSame(ce.True)).toBe(false);
  });

  test.each([15, 17])(
    'at %d digits, a constant whose value is a float is still proved',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const third = { num: '0.33333333333333333' };
      ce.declare('c', {
        type: 'real',
        isConstant: true,
        value: ce.box(third),
      });
      const s = ce.symbol('s');
      ce.assume(ce.function('GreaterEqual', [s, third]));
      const n = ce.function('N', [['Rational', 1, 3]]);
      for (const k of [n, ce.symbol('c')]) {
        expect(s.isGreaterEqual(k)).toBe(true);
        const query = ce.function('GreaterEqual', [s, k]);
        expect(query.N().isSame(ce.True)).toBe(true);
      }
    }
  );

  test('a float bound that differs from 2π at the working precision', () => {
    const ce = new ComputeEngine();
    const w = ce.function('Multiply', [2, 'Pi']);
    const s = ce.symbol('s');
    // At the default 21 digits
    ce.assume(
      ce.function('GreaterEqual', [s, { num: '6.2831853071795864770' }])
    );
    expect(s.isGreater(w)).toBe(true);
    ce.assume(ce.function('LessEqual', [ce.symbol('t'), { num: '6.28' }]));
    expect(ce.symbol('t').isLess(w)).toBe(true);
  });
});

describe('N() and a difference smaller than the digits that are kept (CE-4174)', () => {
  // 1 − 10⁻³⁰: its float is 1.
  const A: MathJsonExpression = [
    'Rational',
    { num: '999999999999999999999999999999' },
    { num: '1000000000000000000000000000000' },
  ];
  const A_LATEX =
    '\\frac{999999999999999999999999999999}{1000000000000000000000000000000}';
  // Just below 1: its float is the machine number 1.
  const T: MathJsonExpression = ['Tanh', 100];
  const X_PLUS_Z: MathJsonExpression = ['Add', 'x', 'z'];
  const RESIDUAL = '\\frac{2x}{3}-\\frac{x}{3}-\\frac{x}{3}';

  const engine = (assumption: string): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('z', 'real');
    ce.assume(ce.parse(assumption));
    return ce;
  };
  const below = (lhs: MathJsonExpression): MathJsonExpression => [
    'Function',
    ['Less', lhs, 'c'],
    'c',
  ];
  const operatorOf = (x: Expression) => x.operator;

  test('the sign of a cancelled term does not come from its rounding', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assume(ce.parse('x > 0'));
    const e = ce.parse('0 < \\frac{2x}{3}-\\frac{x}{3}-\\frac{x}{3}');
    expect(e.evaluate().toString()).toBe('False');
    expect(e.N().toString()).toBe('False');
  });

  test.each([
    [`${RESIDUAL} > 0`, 'False'],
    [`${RESIDUAL} < 0`, 'False'],
    [`0 \\le ${RESIDUAL}`, 'True'],
    [`-1 < 0 < ${RESIDUAL}`, 'False'],
    [`0 < |${RESIDUAL}|`, 'False'],
    [`0 < \\sqrt[3]{${RESIDUAL}}`, 'False'],
    [`[0, 1] < ${RESIDUAL}`, '[False,False]'],
    [`0 < [${RESIDUAL}, 1]`, '[False,True]'],
    // The terms do not cancel.
    ['0 < x(\\sqrt2-1)', 'True'],
    ['0 < \\frac{x}{10^{12}}', 'True'],
    ['0 < x(\\sin 1-\\cos 1)', 'True'],
    ['0 < x\\sum_{k=1}^{20}\\frac1k', 'True'],
    // A small coefficient that is not a rounding error.
    ['0 < x(1-\\cos(10^{-6}))', 'True'],
    ['0 < x(1-\\tanh(15))', 'True'],
    ['0 < x(\\ln 2-\\frac{69314718055}{10^{11}})', 'True'],
    ['0 < \\frac{x}{10^{20}}(\\ln 2-\\frac12)', 'True'],
    ['0 < \\frac{x(1-\\cos 1)}{10^{20}}', 'True'],
    ['0 < \\frac{x}{10^{20}}\\sum_{k=1}^{20}\\frac1k', 'True'],
    // A small term that cancels with nothing.
    ['0 < x(\\ln2-\\frac12)+10^{-20}', 'True'],
    // A cancellation in the body of a sum.
    [`0 < \\sum_{k=1}^{3}(${RESIDUAL})`, 'False'],
    // A cancelled term beside a small factor.
    [`0 < \\frac{1}{10^{20}}(${RESIDUAL})`, 'False'],
  ])('with x > 0, N(%s) is %s', (latex, expected) => {
    expect(engine('x>0').parse(latex).N().toString()).toBe(expected);
  });

  test('a large exact power is not evaluated for a sign or an element', () => {
    const ce = engine('x>0');
    const evaluated = jest.spyOn(
      Object.getPrototypeOf(ce.box(['Power', 'x', 2])),
      'evaluate'
    );
    // Daily interest for 30 years: the exact power has 50 000 digits.
    const growth: MathJsonExpression = [
      'Power',
      ['Rational', 36501, 36500],
      10950,
    ];
    const sign = ce.box([
      'Less',
      0,
      ['Multiply', 'x', ['Subtract', growth, 1]],
    ]);
    const count = ce.box([
      'CountIf',
      ['Multiply', ['Range', 1, 3], growth],
      ['Function', ['Less', 'c', 2], ['Typed', 'c', "'number'"]],
    ]);
    // The power is the value of a variable, or has a small factor.
    ce.assign('g', ce.box(growth));
    const variable = ce.box([
      'CountIf',
      ['Multiply', ['Range', 1, 3], 'g'],
      ['Function', ['Less', 'c', 2], ['Typed', 'c', "'number'"]],
    ]);
    const small = ce.box([
      'Less',
      0,
      ['Multiply', 'x', ['Subtract', growth, 1], ['Power', 10, -20]],
    ]);
    evaluated.mockClear();
    expect(variable.N().toString()).toBe('1');
    expect(small.N().toString()).toBe('True');
    expect(sign.N().toString()).toBe('True');
    expect(count.N().toString()).toBe('1');
    const digits = evaluated.mock.results.map(
      ({ value }) => String(value?.toString?.() ?? '').length
    );
    evaluated.mockRestore();
    expect(Math.max(0, ...digits)).toBeLessThan(1000);
  });

  test('an awaited coefficient is not replaced by its call', async () => {
    const ce = engine('x>0');
    ce.declare('slow', {
      signature: '(number) -> real',
      evaluateAsync: async () => ce.number(1e-12),
    });
    const e = ce.box(['Less', 0, ['Multiply', 'x', ['slow', 3]]]);
    const value = await e.evaluateAsync({ numericApproximation: true });
    expect(value.toString()).toBe('True');
  });

  test('the elements of a computed list are read exactly', () => {
    const ce = new ComputeEngine();
    const third = (op: string): MathJsonExpression => [
      op,
      ['Divide', ['Range', 1, 3], 3],
      [
        'Function',
        ['LessEqual', ['Rational', 2, 3], 'c'],
        ['Typed', 'c', "'number'"],
      ],
    ];
    expect(ce.box(third('CountIf')).N().toString()).toBe('2');
    expect(ce.box(third('Position')).N().toString()).toBe('[2,3]');
    // The length of a written list is not the cost of one element.
    const integers = Array.from({ length: 40 }, (_, i) => i + 1);
    const long = ce.box([
      'CountIf',
      ['Divide', ['List', ...integers], 3],
      [
        'Function',
        ['LessEqual', ['Rational', 2, 3], 'c'],
        ['Typed', 'c', "'number'"],
      ],
    ]);
    expect(long.N().toString()).toBe('39');
  });

  test('the terms cancel in the value of a variable', () => {
    const ce = engine('x>0');
    ce.assign('s', ce.parse('x\\sum_{k=1}^{6}\\frac16-x'));
    expect(ce.box(['Less', 0, 's']).N().toString()).toBe('False');
  });

  test('with x < 0, and in a condition and a function', () => {
    const ce = engine('x<0');
    expect(ce.parse(`${RESIDUAL} < 0`).N().toString()).toBe('False');
    expect(ce.parse(`0 \\le ${RESIDUAL}`).N().toString()).toBe('True');
    const condition = ce.parse(`${RESIDUAL} < 0`);
    expect(ce.function('If', [condition, 1, 2]).N().toString()).toBe('2');
    ce.assign('f', ce.parse(`x \\mapsto ${RESIDUAL} < 0`));
    expect(ce.box(['f', 'x']).N().toString()).toBe('False');
  });

  test('the bounds of a symbol are compared with the exact number', () => {
    expect(engine('x<1').parse(`x < ${A_LATEX}`).N().operator).toBe('Less');
    expect(
      engine('x\\le 1').parse('x \\ne \\sum_{k=1}^{6}\\frac16').N().operator
    ).toBe('NotEqual');
    const cells = engine('x<\\frac12')
      .parse('[x,z] < \\frac{10^{30}-2}{2\\cdot10^{30}}')
      .N();
    expect([...cells.each()].map(operatorOf)).toEqual(['Less', 'Less']);
  });

  test('a list, a tuple and a chain with x <= 2/3', () => {
    const N = (e: MathJsonExpression) => {
      const ce = engine('x\\le\\frac23');
      ce.assign('k', ce.box(['Rational', 2, 3]));
      ce.declare('j', 'integer');
      return ce.box(e).N();
    };
    const third = N(['Less', 'x', ['Divide', ['Range', 1, 2], 3]]);
    expect([...third.each()].map(operatorOf)).toEqual(['Less', 'Less']);
    for (const head of ['List', 'Tuple'])
      expect(
        N(['Equal', [head, 'x', 1], [head, ['Rational', 2, 3], 1]]).operator
      ).toBe('Equal');
    const chain = N([
      'Less',
      ['List', 'x', 5],
      'k',
      ['Block', ['Assign', 'j', 1], 2],
    ]);
    expect([...chain.each()].map((c) => c.toString())).toEqual([
      expect.stringContaining('x <'),
      'False',
    ]);
  });

  test.each([
    'CountIf',
    'Position',
    'Find',
    'IndexWhere',
    'Count',
    'Partition',
  ])('%s reads the written element near a tie', async (op) => {
    // Undecided: the assumption does not prove it.
    for (const [assumption, element, lhs] of [
      ['x<1', A, 'x'],
      ['x+z<1', T, X_PLUS_Z],
      ['x+z<1', A, X_PLUS_Z],
      ['x<1', T, 'x'],
    ] as [string, MathJsonExpression, MathJsonExpression][]) {
      const call: MathJsonExpression = [op, ['List', element], below(lhs)];
      const ce = engine(assumption);
      expect(ce.box(call).evaluate().operator).toBe(op);
      expect(ce.box(call).N().operator).toBe(op);
      const awaited = await ce
        .box(call)
        .evaluateAsync({ numericApproximation: true });
      expect(awaited.operator).toBe(op);
    }
  });

  test('a predicate is decided on the written element', () => {
    const ce = new ComputeEngine();
    ce.assign('L', ce.box(['List', A, T, 0, 1]));
    const isBelow1: MathJsonExpression = ['Function', ['Less', 'c', 1], 'c'];
    const N = (e: MathJsonExpression) => ce.box(e).N().toString();
    for (const xs of ['L', ['List', A, T, 0, 1]] as MathJsonExpression[]) {
      expect(N(['CountIf', xs, isBelow1])).toBe('3');
      expect(N(['Count', xs, isBelow1])).toBe('3');
      expect(N(['Position', xs, isBelow1])).toBe('[1,2,3]');
      expect(N(['IndexWhere', xs, isBelow1])).toBe('1');
      expect(N(['Partition', xs, isBelow1])).toBe('[[1,1,0],[1]]');
      expect(N(['ChunkBy', xs, isBelow1])).toBe('[[1,1,0],[1]]');
      expect(N(['GroupBy', xs, isBelow1])).toBe(
        '{"True" -> [1,1,0], "False" -> [1]}'
      );
    }
  });

  test('a function that calls itself reads its written argument', () => {
    // h(p) := if at < 0 then h(next) else lhs < at
    const recursive = (
      param: MathJsonExpression,
      at: MathJsonExpression,
      next: MathJsonExpression,
      lhs: MathJsonExpression
    ): MathJsonExpression => [
      'Function',
      [
        'Block',
        ['If', ['Less', at, 0], ['Return', ['h', next]]],
        ['Less', lhs, at],
      ],
      param,
    ];
    const N = (
      assumption: string,
      h: MathJsonExpression,
      argument: MathJsonExpression
    ) => {
      const ce = engine(assumption);
      ce.assign('h', ce.box(h));
      return ce.box(['h', argument]).N();
    };
    const plus1 = (x: MathJsonExpression): MathJsonExpression => ['Add', x, 1];
    expect(N('x<1', recursive('c', 'c', plus1('c'), 'x'), A).operator).toBe(
      'Less'
    );
    // A rest parameter
    const first: MathJsonExpression = ['At', 'cs', 1];
    expect(
      N('x+z<1', recursive(['Spread', 'cs'], first, plus1(first), X_PLUS_Z), T)
        .operator
    ).toBe('Less');
    // A second argument with no exact source, or with a costly one
    const both = (other: MathJsonExpression) => {
      const ce = engine('x+z<1');
      const h = recursive(['Spread', 'cs'], first, plus1(first), X_PLUS_Z);
      ce.assign('h', ce.box(h));
      return ce.box(['h', T, other]).N().operator;
    };
    expect(both("'unused'")).toBe('Less');
    expect(both('x')).toBe('Less');
    // An exact number with more than 1000 digits
    const near1 = engine('x+z<1');
    near1.assign(
      'h',
      near1.box(recursive(['Spread', 'cs'], first, plus1(first), X_PLUS_Z))
    );
    const long = near1.number([10n ** 600n - 1n, 10n ** 600n]);
    expect(near1.box(['h', long, 2]).N().operator).toBe('Less');
    expect(both(['Sum', ['Divide', 1, 'k'], ['Limits', 'k', 1, 50]])).toBe(
      'Less'
    );
    // A destructured parameter
    expect(
      N(
        'x+z<1',
        recursive(
          ['Tuple', 'c', 'd'],
          'c',
          ['Tuple', plus1('c'), 'd'],
          X_PLUS_Z
        ),
        ['Tuple', T, 1]
      ).operator
    ).toBe('Less');
  });
});
