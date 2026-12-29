import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../../src/math-json/types.ts';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.ts';

import { engine } from '../../../utils';

const ce = engine;

/** Evaluate a `Solve` expression and return its solution values as numbers,
 *  sorted ascending. Throws if the result is not a decided `List`. */
function solutions(expr: Expression): number[] {
  const r = expr.evaluate();
  if (r.operator !== 'List')
    throw new Error(`Expected a List, got ${r.operator}: ${r.toString()}`);
  // `.N().re` (not `.re`): a periodic-expansion result is an EXACT π-multiple,
  // a symbolic value whose bare `.re` is `NaN` — numericize before comparing.
  return r.ops!.map((o) => o.N().re).sort((a, b) => a - b);
}

/** True if the `Solve` expression stayed unevaluated (undecided). */
function isUnevaluated(expr: Expression): boolean {
  return expr.evaluate().operator === 'Solve';
}

/** Evaluate a multi-variable `Solve` and return its solution tuples as arrays
 *  of numbers, in the (lexicographic) order the engine produced them. Throws if
 *  the result is not a decided `List` of `Tuple`s. */
function tuples(expr: Expression): number[][] {
  const r = expr.evaluate();
  if (r.operator !== 'List')
    throw new Error(`Expected a List, got ${r.operator}: ${r.toString()}`);
  return r.ops!.map((t) => {
    if (t.operator !== 'Tuple')
      throw new Error(`Expected a Tuple, got ${t.operator}: ${t.toString()}`);
    return t.ops!.map((o) => o.re);
  });
}

describe('SOLVE OVER A DOMAIN — symbolic + membership filter', () => {
  test('quadratic filtered by an integer range keeps both integer roots', () => {
    // x^2 - 5x + 6 = 0 → {2, 3}; both in 1..1000.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 2], ['Multiply', -5, 'x'], 6], 0],
      ['Element', 'x', ['Range', 1, 1000]],
    ]);
    expect(solutions(expr)).toEqual([2, 3]);
  });

  test('quadratic drops the root that falls outside the range', () => {
    // Same equation, x ∈ 3..1000 → only 3 survives.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 2], ['Multiply', -5, 'x'], 6], 0],
      ['Element', 'x', ['Range', 3, 1000]],
    ]);
    expect(solutions(expr)).toEqual([3]);
  });

  test('type refinement discards a non-integer root over an integer domain', () => {
    // 2x^2 - 3x + 1 = 0 → {1, 1/2}. Over an integer Range only 1 is kept, and
    // NOT via enumeration (symbolic path found roots).
    const expr = ce.box([
      'Solve',
      [
        'Equal',
        ['Add', ['Multiply', 2, ['Power', 'x', 2]], ['Multiply', -3, 'x'], 1],
        0,
      ],
      ['Element', 'x', ['Range', 0, 5]],
    ]);
    expect(solutions(expr)).toEqual([1]);
  });

  test('empty List (decided: no solutions) vs unevaluated', () => {
    // x^2 = 2 has real roots ±√2 (found symbolically) but none is an integer in
    // 1..10 → decided empty List, not "unevaluated".
    const expr = ce.box([
      'Solve',
      ['Equal', ['Power', 'x', 2], 2],
      ['Element', 'x', ['Range', 1, 10]],
    ]);
    const r = expr.evaluate();
    expect(r.operator).toBe('List');
    expect(r.ops!.length).toBe(0);
  });
});

describe('SOLVE OVER A DOMAIN — predicate enumeration', () => {
  test('Congruent enumerates 2^n ≡ 1 (mod 7) over 1..20', () => {
    const expr = ce.box([
      'Solve',
      ['Congruent', ['Power', 2, 'n'], 1, 7],
      ['Element', 'n', ['Range', 1, 20]],
    ]);
    expect(solutions(expr)).toEqual([3, 6, 9, 12, 15, 18]);
  });

  test('enumeration yields ascending domain order', () => {
    const r = ce
      .box([
        'Solve',
        ['Congruent', ['Power', 2, 'n'], 1, 7],
        ['Element', 'n', ['Range', 1, 20]],
      ])
      .evaluate();
    // Values are already ascending without re-sorting.
    expect(r.ops!.map((o) => o.re)).toEqual([3, 6, 9, 12, 15, 18]);
  });

  test('Divides enumerates multiples of 3 in 1..20', () => {
    const expr = ce.box([
      'Solve',
      ['Divides', 3, 'n'],
      ['Element', 'n', ['Range', 1, 20]],
    ]);
    expect(solutions(expr)).toEqual([3, 6, 9, 12, 15, 18]);
  });

  test('3-operand Element applies the extra boolean condition', () => {
    // 2^n ≡ 1 (mod 7) AND n > 5 → drop 3.
    const expr = ce.box([
      'Solve',
      ['Congruent', ['Power', 2, 'n'], 1, 7],
      ['Element', 'n', ['Range', 1, 20], ['Greater', 'n', 5]],
    ]);
    expect(solutions(expr)).toEqual([6, 9, 12, 15, 18]);
  });
});

describe('SOLVE OVER A DOMAIN — exactness of confirmation', () => {
  test('large-integer solution confirmed exactly (2^n + n = 2^55 + 55)', () => {
    // 2^55 + 55 = 36028797018964023. No closed form (exponential + linear) →
    // enumeration. The compiled float sieve is exact only up to rounding; the
    // exact-confirmation stage certifies n = 55 via bigint arithmetic.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 2, 'n'], 'n'], { num: '36028797018964023' }],
      ['Element', 'n', ['Range', 1, 80]],
    ]);
    expect(solutions(expr)).toEqual([55]);
  });

  test('float-sieve false positive is rejected by exact confirmation', () => {
    // 2^n = 2^55 + 2 has NO solution, but at n = 55 the float residual rounds
    // to 0 (ulp = 8 at that magnitude) so the compiled sieve accepts it. Exact
    // confirmation (2^55 ≠ 2^55 + 2) rejects → decided empty List, no wrong
    // answer.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Power', 2, 'n'], { num: '36028797018963970' }],
      ['Element', 'n', ['Range', 50, 60]],
    ]);
    const r = expr.evaluate();
    expect(r.operator).toBe('List');
    expect(r.ops!.length).toBe(0);
  });

  test('exact match at the same magnitude is found (2^n = 2^55)', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Power', 2, 'n'], { num: '36028797018963968' }],
      ['Element', 'n', ['Range', 50, 60]],
    ]);
    expect(solutions(expr)).toEqual([55]);
  });
});

describe('SOLVE OVER A DOMAIN — budget and interruption', () => {
  test('over-budget unsolvable equation stays unevaluated (and is fast)', () => {
    // 2^x + x = C has no closed form → enumeration. Range 1..10^8 exceeds the
    // compiled budget (10^6) → return the expression unevaluated. Must NOT sweep
    // the range: assert it returns quickly.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 2, 'x'], 'x'], 999999999999],
      ['Element', 'x', ['Range', 1, 100000000]],
    ]);
    // Returning at all is the assertion: sweeping the enumeration this test
    // rejects does not finish, so an over-budget spec that was NOT declined
    // would hang here rather than answer slowly. The jest per-test timeout is
    // the backstop for that; an elapsed-millisecond check would only add
    // sensitivity to load on the machine running the suite.
    expect(isUnevaluated(expr)).toBe(true);
  });

  test('deadline interruption propagates a CancellationError', () => {
    const c = new ComputeEngine();
    // A zero-length span: the deadline is already reached when the
    // enumeration stride check runs (`checkDeadline` fires on `now >= at`).
    expect(() =>
      c.withTimeLimit(0, () =>
        c
          .box([
            'Solve',
            ['Divides', 3, 'n'],
            ['Element', 'n', ['Range', 1, 9000]],
          ])
          .evaluate()
      )
    ).toThrow();
  });
});

describe('SOLVE OVER A DOMAIN — API surface', () => {
  test('no-domain single-unknown Solve is unchanged', () => {
    const r = ce
      .box(['Solve', ['Equal', ['Power', 'x', 2], 4], 'x'])
      .evaluate();
    expect(r.operator).toBe('List');
    expect(r.ops!.map((o) => o.re).sort((a, b) => a - b)).toEqual([-2, 2]);
  });

  test('LaTeX \\operatorname{Solve}(x^2=4, x \\in 1..10) parses to Element and evaluates', () => {
    const p = ce.parse('\\operatorname{Solve}(x^2=4, x \\in 1..10)');
    expect(p.json).toEqual([
      'Solve',
      ['Equal', ['Power', 'x', 2], 4],
      ['Element', 'x', ['Range', 1, 10]],
    ]);
    expect(solutions(p)).toEqual([2]);
  });

  test('an invalid spec reports the error, it does not solve', () => {
    // A number where a symbol/Element spec is expected → error operand. Rung
    // 3 of the error-propagation design bubbles it out of the frozen
    // `Solve(…Error…)` tree; what is pinned is that no solving happens.
    const expr = ce.box(['Solve', ['Equal', ['Power', 'x', 2], 4], 42]);
    expect(expr.evaluate().operator).toBe('Error');
  });
});

describe('SOLVE OVER A DOMAIN — multi-variable enumeration', () => {
  test('taxicab: x^3+y^3=1729 over 1..12 × 1..12, lexicographic order', () => {
    // The 4 representations of 1729 as a sum of two positive cubes, first spec
    // (x) varying slowest.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 3], ['Power', 'y', 3]], 1729],
      ['Element', 'x', ['Range', 1, 12]],
      ['Element', 'y', ['Range', 1, 12]],
    ]);
    expect(tuples(expr)).toEqual([
      [1, 12],
      [9, 10],
      [10, 9],
      [12, 1],
    ]);
  });

  test('boolean predicate: x+y even over 1..2 × 1..2', () => {
    const expr = ce.box([
      'Solve',
      ['Congruent', ['Add', 'x', 'y'], 0, 2],
      ['Element', 'x', ['Range', 1, 2]],
      ['Element', 'y', ['Range', 1, 2]],
    ]);
    expect(tuples(expr)).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  test('per-spec condition applies to its own variable (x > 5)', () => {
    // Same taxicab, but the condition on the x spec drops (1, 12).
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 3], ['Power', 'y', 3]], 1729],
      ['Element', 'x', ['Range', 1, 12], ['Greater', 'x', 5]],
      ['Element', 'y', ['Range', 1, 12]],
    ]);
    expect(tuples(expr)).toEqual([
      [9, 10],
      [10, 9],
      [12, 1],
    ]);
  });

  test('three variables: x+y+z=6 over 1..3 (lexicographic)', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', 'x', 'y', 'z'], 6],
      ['Element', 'x', ['Range', 1, 3]],
      ['Element', 'y', ['Range', 1, 3]],
      ['Element', 'z', ['Range', 1, 3]],
    ]);
    expect(tuples(expr)).toEqual([
      [1, 2, 3],
      [1, 3, 2],
      [2, 1, 3],
      [2, 2, 2],
      [2, 3, 1],
      [3, 1, 2],
      [3, 2, 1],
    ]);
  });

  test('product over budget stays unevaluated (and is fast)', () => {
    // 10^4 × 10^4 = 10^8 exceeds the compiled budget (10^6) → inert, without
    // sweeping the product.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', 'x', 'y'], 5],
      ['Element', 'x', ['Range', 1, 10000]],
      ['Element', 'y', ['Range', 1, 10000]],
    ]);
    // Returning at all is the assertion: sweeping the enumeration this test
    // rejects does not finish, so an over-budget spec that was NOT declined
    // would hang here rather than answer slowly. The jest per-test timeout is
    // the backstop for that; an elapsed-millisecond check would only add
    // sensitivity to load on the machine running the suite.
    expect(isUnevaluated(expr)).toBe(true);
  });

  test('a bare-symbol spec mixed with domain specs stays inert', () => {
    // `y` has no domain → the whole thing is undecidable → unevaluated.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', 'x', 'y'], 5],
      ['Element', 'x', ['Range', 1, 3]],
      'y',
    ]);
    expect(expr.evaluate().operator).toBe('Solve');
  });

  test('deadline interruption propagates a CancellationError', () => {
    const c = new ComputeEngine();
    // Zero-length span, as above: expired on arrival.
    expect(() =>
      c.withTimeLimit(0, () =>
        c
          .box([
            'Solve',
            ['Equal', ['Add', 'x', 'y'], 5],
            ['Element', 'x', ['Range', 1, 200]],
            ['Element', 'y', ['Range', 1, 200]],
          ])
          .evaluate()
      )
    ).toThrow();
  });
});

describe('SOLVE OVER A DOMAIN — periodic root-family expansion', () => {
  /** Assert two ascending numeric lists agree within a small tolerance (CE's
   *  exact π-multiples numericize to the last ULP, not bit-identically to a
   *  JS `k*Math.PI/n`). */
  function expectClose(actual: number[], expected: number[]): void {
    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < actual.length; i++)
      expect(actual[i]).toBeCloseTo(expected[i], 10);
  }

  /** True if every solution value is exact (a π-multiple or 0), not a float. */
  function allExactPi(expr: Expression): boolean {
    const r = expr.evaluate();
    if (r.operator !== 'List') return false;
    return r.ops!.every((o) => {
      const j = JSON.stringify(o.json);
      return j.includes('Pi') || j === '0';
    });
  }

  test('sin x = 1/2 over Interval(0, 4π) → [π/6, 5π/6, 13π/6, 17π/6], exact', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Sin', 'x'], ['Rational', 1, 2]],
      ['Element', 'x', ['Interval', 0, ['Multiply', 4, 'Pi']]],
    ]);
    // π/6, 5π/6, 13π/6, 17π/6
    expectClose(solutions(expr), [
      Math.PI / 6,
      (5 * Math.PI) / 6,
      (13 * Math.PI) / 6,
      (17 * Math.PI) / 6,
    ]);
    expect(allExactPi(expr)).toBe(true);
    // Exact structural check on the first family member.
    const first = expr.evaluate().ops![0];
    expect(first.isSame(ce.box(['Multiply', ['Rational', 1, 6], 'Pi']))).toBe(
      true
    );
  });

  test('cos x = 1 over [0, 6.5π] → [0, 2π, 4π, 6π] (endpoint inclusion)', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Cos', 'x'], 1],
      ['Element', 'x', ['Interval', 0, ['Multiply', 6.5, 'Pi']]],
    ]);
    expect(solutions(expr)).toEqual([0, 2 * Math.PI, 4 * Math.PI, 6 * Math.PI]);
    expect(allExactPi(expr)).toBe(true);
  });

  test('tan x = 1 over [0, 2π] → [π/4, 5π/4] (period π)', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Tan', 'x'], 1],
      ['Element', 'x', ['Interval', 0, ['Multiply', 2, 'Pi']]],
    ]);
    expect(solutions(expr)).toEqual([Math.PI / 4, (5 * Math.PI) / 4]);
    expect(allExactPi(expr)).toBe(true);
  });

  test('scaled argument sin(2x) = 1 over [0, 2π] → [π/4, 5π/4] (period π)', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Sin', ['Multiply', 2, 'x']], 1],
      ['Element', 'x', ['Interval', 0, ['Multiply', 2, 'Pi']]],
    ]);
    expect(solutions(expr)).toEqual([Math.PI / 4, (5 * Math.PI) / 4]);
    expect(allExactPi(expr)).toBe(true);
  });

  test('scaled argument cos(2x) = 1/2 over [0, 2π] → [π/6, 5π/6, 7π/6, 11π/6]', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Cos', ['Multiply', 2, 'x']], ['Rational', 1, 2]],
      ['Element', 'x', ['Interval', 0, ['Multiply', 2, 'Pi']]],
    ]);
    expectClose(solutions(expr), [
      Math.PI / 6,
      (5 * Math.PI) / 6,
      (7 * Math.PI) / 6,
      (11 * Math.PI) / 6,
    ]);
    expect(allExactPi(expr)).toBe(true);
  });

  test('periodic expansion over an integer Range (sin x = 0 in 0..20)', () => {
    // Roots are multiples of π; none is an integer except 0, so an integer
    // Range keeps only 0 (the membership filter is step-aware).
    const expr = ce.box([
      'Solve',
      ['Equal', ['Sin', 'x'], 0],
      ['Element', 'x', ['Range', 0, 20]],
    ]);
    expect(solutions(expr)).toEqual([0]);
  });

  test('mixed polynomial + trig (x + sin x = 1) is NOT expanded — stays inert', () => {
    // The unknown appears outside the trig function → not a candidate for
    // expansion; no closed form and an Interval is not enumerable → inert.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', 'x', ['Sin', 'x']], 1],
      ['Element', 'x', ['Interval', 0, 10]],
    ]);
    expect(expr.evaluate().operator).toBe('Solve');
  });

  test('huge domain does not hang: sin x = 0 over Interval(0, 10^9)', () => {
    // span / period ≈ 1.6·10^8 exceeds MAX_PERIODIC_EXPANSION. The list of
    // roots is too long to give, and the principal roots [0, π] are only a
    // part of it: the `Solve` stays unevaluated. The jest per-test timeout is
    // the backstop for the case that does not end (an expansion of ~1.6·10⁸
    // periods).
    const expr = ce.box([
      'Solve',
      ['Equal', ['Sin', 'x'], 0],
      ['Element', 'x', ['Interval', 0, 1000000000]],
    ]);
    expect(isUnevaluated(expr)).toBe(true);
  });

  test('huge domain without a principal root: sin x = 0 over [10^8, 10^9] stays unevaluated', () => {
    // No principal root (0, π) is in the domain, but the domain holds about
    // 2.9·10^8 roots. The answer must not be the empty list.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Sin', 'x'], 0],
      ['Element', 'x', ['Interval', 100000000, 1000000000]],
    ]);
    expect(isUnevaluated(expr)).toBe(true);
  });

  test('huge domain, scaled argument: cos(3x) = 1/2 over [0, 10^7] stays unevaluated', () => {
    // The period is 2π/3: the domain holds about 4.8·10^6 periods, with two
    // roots in each period.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Cos', ['Multiply', 3, 'x']], ['Rational', 1, 2]],
      ['Element', 'x', ['Interval', 0, 10000000]],
    ]);
    expect(isUnevaluated(expr)).toBe(true);
  });

  test('huge integer Range is enumerated: sin x = 0 over -10^4..10^4 → [0]', () => {
    // Over the cap of the expansion, but the integer domain is small enough to
    // enumerate. Of the multiples of π, only 0 is an integer.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Sin', 'x'], 0],
      ['Element', 'x', ['Range', -10000, 10000]],
    ]);
    expect(solutions(expr)).toEqual([0]);
  });

  test('x·sin x = 0 over [-10, 10] → each multiple of π in the domain', () => {
    // The root finder gives [0, π]. The factor sin(x) is periodic: its
    // family in the domain gives ±π, ±2π and ±3π, and a numeric scan of the
    // product checks the list.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Multiply', 'x', ['Sin', 'x']], 0],
      ['Element', 'x', ['Interval', -10, 10]],
    ]);
    const actual = solutions(expr);
    expect(actual.length).toBe(7);
    actual.forEach((v, i) => expect(v).toBeCloseTo((i - 3) * Math.PI, 12));
  });

  test('x·sin x = 0 over [0, 3] → [0] (a numeric scan shows the list is complete)', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Multiply', 'x', ['Sin', 'x']], 0],
      ['Element', 'x', ['Interval', 0, 3]],
    ]);
    expect(solutions(expr)).toEqual([0]);
  });

  test('sin(x²) = 0 over [0, 5] stays unevaluated (a trig function of a non-linear argument)', () => {
    // The roots are √(kπ) for k = 0..7; the root finder gives only 0.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Sin', ['Power', 'x', 2]], 0],
      ['Element', 'x', ['Interval', 0, 5]],
    ]);
    expect(isUnevaluated(expr)).toBe(true);
  });

  test('non-periodic quadratic over a range is unaffected (exact roots)', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 2], ['Multiply', -5, 'x'], 6], 0],
      ['Element', 'x', ['Range', 1, 1000]],
    ]);
    expect(solutions(expr)).toEqual([2, 3]);
  });
});

describe('SOLVE OVER A DOMAIN — periodic root families are complete', () => {
  // The solver expands its principal roots by the spacing of the roots, which
  // can be shorter than the period of the equation: `sin x + cos x` has the
  // period 2π, but its roots are π apart. A numeric scan of the domain checks
  // the final list; when the scan finds a root that is not in the list, the
  // `Solve` stays unevaluated. Each case below compares the result with the
  // roots listed by hand, and checks each root numerically.
  const pi = Math.PI;
  const cases: Array<
    [
      name: string,
      lhs: MathJsonExpression,
      rhs: MathJsonExpression,
      lo: number,
      hi: number,
      f: (x: number) => number,
      expected: number[],
    ]
  > = [
    [
      'sin x + cos x = 0',
      ['Add', ['Sin', 'x'], ['Cos', 'x']],
      0,
      0,
      7,
      (x) => Math.sin(x) + Math.cos(x),
      [(3 * pi) / 4, (7 * pi) / 4],
    ],
    [
      'sin x - cos x = 0',
      ['Subtract', ['Sin', 'x'], ['Cos', 'x']],
      0,
      0,
      7,
      (x) => Math.sin(x) - Math.cos(x),
      [pi / 4, (5 * pi) / 4],
    ],
    [
      'sin(2x) = 0',
      ['Sin', ['Multiply', 2, 'x']],
      0,
      0,
      7,
      (x) => Math.sin(2 * x),
      [0, pi / 2, pi, (3 * pi) / 2, 2 * pi],
    ],
    [
      'sin x cos x = 0',
      ['Multiply', ['Sin', 'x'], ['Cos', 'x']],
      0,
      0,
      7,
      (x) => Math.sin(x) * Math.cos(x),
      [0, pi / 2, pi, (3 * pi) / 2, 2 * pi],
    ],
    [
      'tan x = 1',
      ['Tan', 'x'],
      1,
      0,
      7,
      (x) => Math.tan(x) - 1,
      [pi / 4, (5 * pi) / 4],
    ],
    [
      'cos(2x) = 1/2',
      ['Cos', ['Multiply', 2, 'x']],
      ['Rational', 1, 2],
      0,
      7,
      (x) => Math.cos(2 * x) - 0.5,
      [pi / 6, (5 * pi) / 6, (7 * pi) / 6, (11 * pi) / 6, (13 * pi) / 6],
    ],
    [
      'sin x = 1/2',
      ['Sin', 'x'],
      ['Rational', 1, 2],
      0,
      7,
      (x) => Math.sin(x) - 0.5,
      [pi / 6, (5 * pi) / 6, (13 * pi) / 6],
    ],
    [
      'sin(x)^2 = 1/4',
      ['Power', ['Sin', 'x'], 2],
      ['Rational', 1, 4],
      0,
      7,
      (x) => Math.sin(x) ** 2 - 0.25,
      [pi / 6, (5 * pi) / 6, (7 * pi) / 6, (11 * pi) / 6, (13 * pi) / 6],
    ],
    [
      'sin(x/2) = 0',
      ['Sin', ['Divide', 'x', 2]],
      0,
      -7,
      14,
      (x) => Math.sin(x / 2),
      [-2 * pi, 0, 2 * pi, 4 * pi],
    ],
    [
      'sin(3x) = 0',
      ['Sin', ['Multiply', 3, 'x']],
      0,
      0,
      7,
      (x) => Math.sin(3 * x),
      [0, 1, 2, 3, 4, 5, 6].map((k) => (k * pi) / 3),
    ],
    [
      'sin(x + 1) = 0',
      ['Sin', ['Add', 'x', 1]],
      0,
      0,
      7,
      (x) => Math.sin(x + 1),
      [pi - 1, 2 * pi - 1],
    ],
    [
      'sin x + cos x = 0 over a wide interval',
      ['Add', ['Sin', 'x'], ['Cos', 'x']],
      0,
      -20,
      30,
      (x) => Math.sin(x) + Math.cos(x),
      Array.from({ length: 16 }, (_, k) => ((4 * k - 25) * pi) / 4),
    ],
    [
      // `sin(2x)` is written with `sin x` and `cos x`, and the common factor
      // `sin x` is taken out (`sin x · (1 + 2 cos x)`).
      'sin x + sin(2x) = 0',
      ['Add', ['Sin', 'x'], ['Sin', ['Multiply', 2, 'x']]],
      0,
      0.1,
      7,
      (x) => Math.sin(x) + Math.sin(2 * x),
      [(2 * pi) / 3, pi, (4 * pi) / 3, 2 * pi],
    ],
    [
      // The periods 2π and 2π/√2 have no common multiple. The solver keeps
      // its roots only because the scan finds no other root.
      'sin(x) cos(√2 x) = 0 (no common period)',
      ['Multiply', ['Sin', 'x'], ['Cos', ['Multiply', ['Sqrt', 2], 'x']]],
      0,
      -1,
      3,
      (x) => Math.sin(x) * Math.cos(Math.SQRT2 * x),
      [0, pi / (2 * Math.SQRT2)],
    ],
  ];

  test.each(cases)('%s', (_name, lhs, rhs, lo, hi, f, expected) => {
    const expr = ce.box([
      'Solve',
      ['Equal', lhs, rhs],
      ['Element', 'x', ['Interval', lo, hi]],
    ]);
    const actual = solutions(expr);
    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < actual.length; i++) {
      expect(actual[i]).toBeCloseTo(expected[i], 10);
      expect(Math.abs(f(actual[i]))).toBeLessThan(1e-9);
    }
  });

  // The solver finds only some of the roots of these equations. A partial
  // list is not an answer: the `Solve` stays unevaluated.
  const incomplete: Array<
    [name: string, lhs: MathJsonExpression, lo: number, hi: number]
  > = [
    // Roots: 2π/3, π, 4π/3, 2π. The solver finds none of them: it does not
    // take the common factor `sin x` out of a sum that has no multiple angle.
    [
      'sin x + 2 sin x cos x = 0',
      ['Add', ['Sin', 'x'], ['Multiply', 2, ['Sin', 'x'], ['Cos', 'x']]],
      0.1,
      7,
    ],
  ];

  test.each(incomplete)('%s stays unevaluated', (_name, lhs, lo, hi) => {
    const expr = ce.box([
      'Solve',
      ['Equal', lhs, 0],
      ['Element', 'x', ['Interval', lo, hi]],
    ]);
    expect(isUnevaluated(expr)).toBe(true);
  });

  // The solver gives only `π/2` for the whole product. Each factor gives
  // its own roots in the domain, and their union is the answer.
  test('sin(13x) cos x = 0 over [0.05, 2] → π/2 and the multiples of π/13', () => {
    const actual = solutions(
      ce.box([
        'Solve',
        [
          'Equal',
          ['Multiply', ['Sin', ['Multiply', 13, 'x']], ['Cos', 'x']],
          0,
        ],
        ['Element', 'x', ['Interval', 0.05, 2]],
      ])
    );
    const expected = [1, 2, 3, 4, 5, 6, 7, 8]
      .map((k) => (k * Math.PI) / 13)
      .concat([Math.PI / 2])
      .sort((a, b) => a - b);
    expect(actual.length).toBe(expected.length);
    for (const [i, v] of actual.entries())
      expect(v).toBeCloseTo(expected[i], 12);
  });

  // The two factors have near-equal periods: their product has the period
  // `4000000000π`, and its principal roots give only a part of the roots.
  // Each factor gives its own roots, and two roots that are `1.6·10^-9`
  // apart (`π/a` and `π`) are two roots.
  test('sin(x) sin(a x) = 0 over [0, 10] with a = 2000000001/2000000000', () => {
    const a: MathJsonExpression = ['Rational', 2000000001, 2000000000];
    const result = ce
      .box([
        'Solve',
        ['Equal', ['Multiply', ['Sin', 'x'], ['Sin', ['Multiply', a, 'x']]], 0],
        ['Element', 'x', ['Interval', 0, 10]],
      ])
      .evaluate();
    expect(result.toString()).toBe(
      '[0,2000000000/2000000001 * pi,pi,4000000000/2000000001 * pi,2pi,2000000000/666666667 * pi,3pi]'
    );
  });

  test('sin(x) sin(3x/2) = 0 over [0, 10] → the union of the two families', () => {
    const actual = solutions(
      ce.box([
        'Solve',
        [
          'Equal',
          [
            'Multiply',
            ['Sin', 'x'],
            ['Sin', ['Multiply', ['Rational', 3, 2], 'x']],
          ],
          0,
        ],
        ['Element', 'x', ['Interval', 0, 10]],
      ])
    );
    const expected = [0, 2 / 3, 1, 4 / 3, 2, 8 / 3, 3].map((k) => k * Math.PI);
    expect(actual.length).toBe(expected.length);
    for (const [i, v] of actual.entries())
      expect(v).toBeCloseTo(expected[i], 12);
  });

  test('sin(x) sin(√2 x) = 0 over [1, 4] → π/√2, π', () => {
    // The periods of the two factors have no common multiple. Each factor
    // gives its own family in the domain, and a numeric scan of the product
    // checks the union.
    const actual = solutions(
      ce.box([
        'Solve',
        [
          'Equal',
          ['Multiply', ['Sin', 'x'], ['Sin', ['Multiply', ['Sqrt', 2], 'x']]],
          0,
        ],
        ['Element', 'x', ['Interval', 1, 4]],
      ])
    );
    expect(actual.length).toBe(2);
    expect(actual[0]).toBeCloseTo(Math.PI / Math.SQRT2, 12);
    expect(actual[1]).toBeCloseTo(Math.PI, 12);
  });
});

describe('SOLVE OVER A DOMAIN — the numeric scan that checks a root list', () => {
  const solve = (
    lhs: MathJsonExpression,
    rhs: MathJsonExpression,
    lo: MathJsonExpression,
    hi: MathJsonExpression,
    engine: ComputeEngine = ce
  ) =>
    engine.box([
      'Solve',
      ['Equal', lhs, rhs],
      ['Element', 'x', ['Interval', lo, hi]],
    ]);

  // Near x = 10^8, a tolerance proportional to |x| (10^-6·|x| = 100) let a
  // root that is not in the list match a root that is.
  test('a product near 10^8: each factor gives all its roots', () => {
    // Roots: the multiples of π/13 and the odd multiples of π/2. The solver
    // finds only some of them for the whole product, but each factor gives
    // all its roots in the domain: 29 multiples of π/13 and 2 odd multiples
    // of π/2.
    const product = solutions(
      solve(
        ['Multiply', ['Sin', ['Multiply', 13, 'x']], ['Cos', 'x']],
        0,
        100000000,
        100000007
      )
    );
    const expected = [
      ...Array.from({ length: 29 }, (_, i) => ((413802853 + i) * Math.PI) / 13),
      (63661979 * Math.PI) / 2,
      (63661981 * Math.PI) / 2,
    ].sort((a, b) => a - b);
    expect(product.length).toBe(expected.length);
    for (const [i, v] of product.entries())
      expect(v).toBeCloseTo(expected[i], 6);
    // Roots: four multiples of π/13. The root finder gives the principal
    // roots of sin(13x) = 0 (0 and π/13, period 2π/13), and the expansion
    // gives all four.
    const actual = solutions(
      solve(['Sin', ['Multiply', 13, 'x']], 0, 100000000, 100000001)
    );
    expect(actual.length).toBe(4);
    for (const [i, v] of actual.entries())
      expect(v).toBeCloseTo(((413802853 + i) * Math.PI) / 13, 6);
  });

  // Near 10^17 the index k of a root kπ is above 2^53, where `k + 1` can be
  // the same float as `k`: the expansion loop did not end.
  test('a domain near 10^17 gives no answer, and no endless loop', () => {
    expect(
      isUnevaluated(solve(['Sin', 'x'], 0, 100000000000000000, 1e17 + 64))
    ).toBe(true);
  });

  test('a complete list near 10^8 is still an answer', () => {
    const actual = solutions(solve(['Sin', 'x'], 0, 100000000, 100000007));
    expect(actual.length).toBe(2);
    expect(actual[0]).toBeCloseTo(31830989 * Math.PI, 6);
    expect(actual[1]).toBeCloseTo(31830990 * Math.PI, 6);
  });

  // A root where f touches zero between an end of the domain and the first
  // sample of the scan.
  test('a root that touches zero next to an end of the domain', () => {
    // Roots: 6π/13 ≈ 1.449966 (sin(13x)^2 touches zero) and π/2. The solver
    // finds only π/2 for the whole product, but each factor gives all its
    // roots in the domain.
    const product = solutions(
      solve(
        [
          'Multiply',
          ['Power', ['Sin', ['Multiply', 13, 'x']], 2],
          ['Cos', 'x'],
        ],
        0,
        1.4499,
        1.6
      )
    );
    expect(product.length).toBe(2);
    expect(product[0]).toBeCloseTo((6 * Math.PI) / 13, 12);
    expect(product[1]).toBeCloseTo(Math.PI / 2, 12);
    // The root π is in the first cell of the scan, and it is in the list.
    const actual = solutions(solve(['Power', ['Sin', 'x'], 2], 0, 3.1415, 3.2));
    expect(actual).toEqual([Math.PI]);
  });

  // x·√(cos x + 99/100) is not real between arccos(-0.99) and
  // 2π - arccos(-0.99), and it is 0 at both ends of that interval.
  test('a root at the edge of a region where f is not real', () => {
    const lhs: MathJsonExpression = [
      'Multiply',
      'x',
      ['Sqrt', ['Add', ['Cos', 'x'], ['Rational', 99, 100]]],
    ];
    const edge = Math.acos(-0.99);
    expect(Math.abs(Math.cos(2 * Math.PI - edge) + 0.99)).toBeLessThan(1e-15);
    // The root `2π - arccos(-0.99) ≈ 3.28313` is in the list: the factor
    // `√(cos x + 99/100)` gives its family in the domain. The scan checks
    // the edges of the region where the function is not real.
    const all = solutions(solve(lhs, 0, 0, 7));
    expect(all.length).toBe(3);
    expect(all[0]).toBe(0);
    expect(all[1]).toBeCloseTo(edge, 12);
    expect(all[2]).toBeCloseTo(2 * Math.PI - edge, 12);
    const right = solutions(solve(lhs, 0, 3.1, 7));
    expect(right.length).toBe(1);
    expect(right[0]).toBeCloseTo(2 * Math.PI - edge, 12);
    // The two roots in [0, 3.2] are in the list.
    const actual = solutions(solve(lhs, 0, 0, 3.2));
    expect(actual.length).toBe(2);
    expect(actual[0]).toBe(0);
    expect(actual[1]).toBeCloseTo(edge, 12);
  });

  // When the scan finds no root, the empty list is a decision.
  test.each([
    ['sin x = 0 over [0.1, 0.2]', ['Sin', 'x'], 0, 0.1, 0.2],
    ['sin x = 2 over [0, 7]', ['Sin', 'x'], 2, 0, 7],
    [
      '√(cos x + 99/100) + 1 = 0 over [0, 7]',
      ['Add', ['Sqrt', ['Add', ['Cos', 'x'], ['Rational', 99, 100]]], 1],
      0,
      0,
      7,
    ],
  ] as Array<[string, MathJsonExpression, MathJsonExpression, number, number]>)(
    '%s has no root',
    (_name, lhs, rhs, lo, hi) => {
      expect(solutions(solve(lhs, rhs, lo, hi))).toEqual([]);
    }
  );

  // A trig function reads its argument in the angular unit of the engine,
  // thus the period of `sin x` is 360 in degree mode. A half turn is π rad,
  // 180 deg, 200 grad or 1/2 turn.
  test.each([
    ['rad', Math.PI],
    ['deg', 180],
    ['grad', 200],
    ['turn', 0.5],
  ] as const)('periodic roots in the angular unit %s', (unit, h) => {
    const engine = new ComputeEngine();
    engine.angularUnit = unit;
    // `k` half turns. An end of the domain at a multiple of π is exact in
    // radians.
    const halfTurns = (k: number): MathJsonExpression =>
      unit === 'rad' ? ['Multiply', k, 'Pi'] : k * h;

    // The upper end of the domain and the roots, in half turns
    const cases: Array<
      [
        lhs: MathJsonExpression,
        rhs: MathJsonExpression,
        hi: number,
        expected: number[],
      ]
    > = [
      [['Sin', 'x'], ['Rational', 1, 2], 4, [1, 5, 13, 17].map((k) => k / 6)],
      [['Sin', ['Multiply', 2, 'x']], 0, 2, [0, 0.5, 1, 1.5, 2]],
      [['Add', ['Sin', 'x'], ['Cos', 'x']], 0, 4, [0.75, 1.75, 2.75, 3.75]],
      [['Tan', 'x'], 1, 2, [0.25, 1.25]],
      [['Sin', 'x'], 0, 0.5, [0]],
    ];
    for (const [lhs, rhs, hi, expected] of cases) {
      const actual = solutions(solve(lhs, rhs, 0, halfTurns(hi), engine));
      expect(actual.length).toBe(expected.length);
      expected.forEach((k, i) => expect(actual[i]).toBeCloseTo(k * h, 10));
      const f = engine.box(['Subtract', lhs, rhs]);
      for (const x of actual) {
        const y = f.subs({ x: engine.number(x) }).N().re;
        expect(Math.abs(y)).toBeLessThan(1e-9);
      }
    }

    // No root between 1/18 and 1/9 of a half turn (10 and 20 degrees)
    expect(solutions(solve(['Sin', 'x'], 0, h / 18, h / 9, engine))).toEqual(
      []
    );
  });
});

describe('SOLVE OVER A DOMAIN — a root list is given only when it is complete', () => {
  const solveIn = (
    f: MathJsonExpression,
    domain: MathJsonExpression,
    engine: ComputeEngine = ce
  ) => engine.box(['Solve', f, ['Element', 'x', domain]]);

  // Each value is a root of `f`, numerically.
  const expectRoots = (f: MathJsonExpression, roots: number[]) => {
    const fn = ce.box(f);
    for (const x of roots)
      expect(Math.abs(fn.subs({ x: ce.number(x) }).N().re)).toBeLessThan(1e-9);
  };

  // Two principal roots 1.15·10^-10 apart give two families. Their numeric
  // positions were compared to 10^-9 of the spacing, so one family was lost:
  // the result was a list of 3 of the 6 roots.
  test('two principal roots that are very near give two families', () => {
    const f: MathJsonExpression = [
      'Multiply',
      ['Subtract', ['Sin', 'x'], ['Rational', 1, 2]],
      [
        'Subtract',
        ['Sin', 'x'],
        ['Add', ['Rational', 1, 2], ['Power', 10, -10]],
      ],
    ];
    const actual = solutions(solveIn(f, ['Interval', 0, 7]));
    const a = Math.asin(0.5 + 1e-10);
    const expected = [
      Math.PI / 6,
      a,
      Math.PI - a,
      (5 * Math.PI) / 6,
      (13 * Math.PI) / 6,
      2 * Math.PI + a,
    ];
    expect(actual.length).toBe(6);
    expected.forEach((v, i) => expect(actual[i]).toBeCloseTo(v, 12));
    expectRoots(f, actual);
  });

  // The value of a haversine is `(1 - cos(x))/2`.
  test('(x - 1)·Haversine(x) over [0.5, 20]', () => {
    const f = ['Multiply', ['Subtract', 'x', 1], ['Haversine', 'x']];
    const roots = solutions(
      solveIn(f as MathJsonExpression, ['Interval', 0.5, 20])
    );
    expect(roots).toEqual([
      1,
      ...[2, 4, 6].map((k) => expect.closeTo(k * Math.PI, 9)),
    ]);
  });

  // The root finder does not give all the roots of an equation with a
  // function such as `BesselJ` or `Sinc`, and the scan cannot check it. The
  // results were `[1]`.
  test.each([
    [
      '(x - 1)·Sinc(x) over [0.5, 20]',
      ['Multiply', ['Subtract', 'x', 1], ['Sinc', 'x']],
      ['Interval', 0.5, 20],
    ],
    [
      '(x - 1)·BesselJ(0, x) over [0.5, 10]',
      ['Multiply', ['Subtract', 'x', 1], ['BesselJ', 0, 'x']],
      ['Interval', 0.5, 10],
    ],
    // A factor that oscillates much faster than the trig terms can have
    // roots between two samples of the scan.
    [
      'sin(x)·(BesselJ(0, 500x) + 1/100) over [3, 3.3]',
      [
        'Multiply',
        ['Sin', 'x'],
        ['Add', ['BesselJ', 0, ['Multiply', 500, 'x']], ['Rational', 1, 100]],
      ],
      ['Interval', 3, 3.3],
    ],
  ] as Array<[string, MathJsonExpression, MathJsonExpression]>)(
    '%s stays unevaluated',
    (_name, f, domain) => {
      expect(isUnevaluated(solveIn(f, domain))).toBe(true);
    }
  );

  test('a haversine is a periodic term of the equation', () => {
    // hav(x) = (1 - cos x)/2 is 0 at 2kπ: no such root is in [0.5, 6].
    expect(
      solutions(
        solveIn(
          ['Multiply', ['Subtract', 'x', 1], ['Haversine', 'x']],
          ['Interval', 0.5, 6]
        )
      )
    ).toEqual([1]);
    // A finite domain is enumerated: hav(πx) = 0 for each even x.
    expect(
      solutions(
        solveIn(
          [
            'Multiply',
            ['Subtract', 'x', 1],
            ['Haversine', ['Multiply', 'Pi', 'x']],
          ],
          ['Range', -4, 4]
        )
      )
    ).toEqual([-4, -2, 0, 1, 2, 4]);
  });

  // Over a domain that is not bounded, the principal roots are the answer
  // only over the whole real line and the complex numbers. `sin(πx) = 0`
  // over the integers was `[0]`, but each integer is a root.
  test('a periodic equation over an unbounded domain', () => {
    const sinPiX: MathJsonExpression = ['Sin', ['Multiply', 'Pi', 'x']];
    expect(isUnevaluated(solveIn(sinPiX, 'Integers'))).toBe(true);
    expect(solutions(solveIn(sinPiX, ['Range', -3, 3]))).toEqual([
      -3, -2, -1, 0, 1, 2, 3,
    ]);
    expect(
      isUnevaluated(solveIn(['Sin', 'x'], ['Interval', 0, 'PositiveInfinity']))
    ).toBe(true);
    expect(
      isUnevaluated(solveIn(['Multiply', 'x', ['Sin', 'x']], 'Integers'))
    ).toBe(true);
    // A finite set is enumerated: 1 is also a root.
    expect(
      solutions(solveIn(sinPiX, ['Set', 0, ['Rational', 1, 2], 1]))
    ).toEqual([0, 1]);
    // Over the real numbers: the family of roots `πt`, with an integer `t`
    expect(solveIn(['Sin', 'x'], 'RealNumbers').evaluate().toString()).toBe(
      '[pi * ArbitraryInteger(1)]'
    );
  });

  // A root where f is flat: near the root π of sin(x)^10, |f| < 10^-16 on
  // an interval of width 0.05. A sample in that interval was taken as the
  // position of a root that is not in the list, and the list was rejected.
  test('a root of high multiplicity', () => {
    expect(
      solutions(
        solveIn(
          ['Power', ['Sin', 'x'], 10],
          ['Interval', 0, ['Multiply', 2, 'Pi']]
        )
      )
    ).toEqual([0, Math.PI, 2 * Math.PI]);
    expect(
      solutions(solveIn(['Power', ['Cos', 'x'], 20], ['Interval', 0, 7]))
    ).toEqual([Math.PI / 2, (3 * Math.PI) / 2]);
    const f: MathJsonExpression = [
      'Multiply',
      ['Power', ['Subtract', 'x', 1], 9],
      ['Sin', 'x'],
    ];
    expect(solutions(solveIn(f, ['Interval', 0.5, 4]))).toEqual([1, Math.PI]);
  });

  // A trig function gives its families of roots with an integer parameter.
  // A function that the root finder cannot invert and that is not periodic
  // has no such families: the list `[1]` was only a part of the roots.
  test('a function that is not periodic, over ℝ and without a domain', () => {
    const f: MathJsonExpression = [
      'Multiply',
      ['Subtract', 'x', 1],
      ['BesselJ', 0, 'x'],
    ];
    expect(isUnevaluated(ce.box(['Solve', f, 'x']))).toBe(true);
    expect(isUnevaluated(solveIn(f, 'RealNumbers'))).toBe(true);
    // A trig function gives its family of roots `πt`
    expect(
      ce
        .box(['Solve', ['Sin', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('[pi * ArbitraryInteger(1)]');
  });

  // `x + e^x = 0` has the root -W(1) ≈ -0.567143, which the root finder does
  // not find. The answer was `[2]`.
  test('a factor with no closed-form root', () => {
    const f: MathJsonExpression = [
      'Multiply',
      ['Subtract', 'x', 2],
      ['Add', 'x', ['Exp', 'x']],
    ];
    const w = -0.5671432904097838;
    expect(Math.abs(w + Math.exp(w))).toBeLessThan(1e-15);
    expect(isUnevaluated(ce.box(['Solve', f, 'x']))).toBe(true);
    expect(isUnevaluated(solveIn(f, 'RealNumbers'))).toBe(true);
    expect(isUnevaluated(solveIn(f, ['Interval', -1, 3]))).toBe(true);

    // A factor with no root is shown to have none: these do not change
    const cases: Array<[MathJsonExpression, number[]]> = [
      [
        ['Multiply', ['Subtract', 'x', 2], ['Add', 'x', 3]],
        [-3, 2],
      ],
      [['Multiply', ['Subtract', 'x', 2], ['Exp', 'x']], [2]],
      [['Multiply', ['Subtract', 'x', 2], ['Add', ['Exp', 'x'], 1]], [2]],
      [['Multiply', 'x', ['Ln', 'x']], [1]],
    ];
    for (const [g, expected] of cases) {
      expect(solutions(solveIn(g, 'RealNumbers'))).toEqual(expected);
      // With no domain, `e^x + 1` has the complex roots `(2k + 1)πi`
      // (CE-1713)
      if (JSON.stringify(g).includes('["Add",["Exp","x"],1]'))
        expect(ce.box(['Solve', g, 'x']).evaluate().toString()).toBe(
          '[2,2i * pi * ArbitraryInteger(1) + i * pi]'
        );
      else expect(solutions(ce.box(['Solve', g, 'x']))).toEqual(expected);
    }
    // `x² + 1` has no real root. With no domain, the roots `±i` are roots
    // too when `x` has no type, so only the real domain is checked.
    expect(
      solutions(
        solveIn(
          ['Multiply', ['Subtract', 'x', 2], ['Add', ['Power', 'x', 2], 1]],
          'RealNumbers'
        )
      )
    ).toEqual([2]);

    // Over a bounded domain, the numeric scan can show that the list is
    // complete: `Haversine(x)` gives no root, and has none in [0.5, 6].
    expect(
      solutions(
        solveIn(
          ['Multiply', ['Subtract', 'x', 1], ['Haversine', 'x']],
          ['Interval', 0.5, 6]
        )
      )
    ).toEqual([1]);
  });

  // `expr.solve()` returns `null` (no answer) for a list that is only a
  // part of the roots. It returned `[1]` and `[2]`.
  test('expr.solve() gives no partial list', () => {
    const solve = (f: MathJsonExpression) => ce.box(f).solve('x');
    expect(
      solve(['Multiply', ['Subtract', 'x', 1], ['BesselJ', 0, 'x']])
    ).toBeNull();
    expect(
      solve(['Multiply', ['Subtract', 'x', 2], ['Add', 'x', ['Exp', 'x']]])
    ).toBeNull();
    const values = (f: MathJsonExpression) =>
      (solve(f) as ReadonlyArray<Expression>)
        .map((r) => r.N().re)
        .sort((a, b) => a - b);
    expect(values(['Multiply', ['Subtract', 'x', 2], ['Exp', 'x']])).toEqual([
      2,
    ]);
    expect(values(['Multiply', ['Subtract', 'x', 2], ['Add', 'x', 3]])).toEqual(
      [-3, 2]
    );
    expect(values(['Multiply', 'x', ['Ln', 'x']])).toEqual([1]);
    const sin = values(['Equal', ['Sin', 'x'], ['Rational', 1, 2]]);
    expect(sin.length).toBe(2);
    expect(sin[0]).toBeCloseTo(Math.PI / 6, 12);
    expect(sin[1]).toBeCloseTo((5 * Math.PI) / 6, 12);
  });

  // The common roots of a list of equations in one unknown are the
  // candidates of an equation that gives all its roots. A list where each
  // equation gives only a part of its roots has no answer: it was `[2]`.
  test('the common roots of equations that give a part of their roots', () => {
    const f: MathJsonExpression = [
      'Equal',
      ['Multiply', ['Subtract', 'x', 2], ['Add', 'x', ['Exp', 'x']]],
      0,
    ];
    const g: MathJsonExpression = [
      'Equal',
      [
        'Multiply',
        ['Subtract', 'x', 2],
        ['Add', 'x', ['Exp', 'x']],
        ['Add', 'x', 5],
      ],
      0,
    ];
    expect(isUnevaluated(ce.box(['Solve', ['List', f, g], 'x']))).toBe(true);
    // The roots of `sin(πx) = 0` are all the integers (the family `t`), and
    // the root list of `f` is only a part of its roots: there is no answer,
    // although the only common root is 2. The answer was `[2]`, from the
    // principal roots `0` and `1` of `sin(πx) = 0`, which do not hold all the
    // common roots.
    expect(
      isUnevaluated(
        ce.box([
          'Solve',
          ['List', f, ['Equal', ['Sin', ['Multiply', 'Pi', 'x']], 0]],
          'x',
        ])
      )
    ).toBe(true);
  });

  // The alternatives of an `Or` have the union of their roots as solutions.
  // When one alternative has no answer, the union is not an answer.
  test('expr.solve() of alternatives with a partial list', () => {
    const partial: MathJsonExpression = [
      'Equal',
      ['Multiply', ['Subtract', 'x', 1], ['BesselJ', 0, 'x']],
      0,
    ];
    expect(ce.box(['Or', ['Equal', 'x', 3], partial]).solve('x')).toBeNull();
    const both = ce
      .box(['Or', ['Equal', 'x', 3], ['Equal', 'x', 4]])
      .solve('x') as ReadonlyArray<Expression>;
    expect(both.map((r) => r.re)).toEqual([3, 4]);
  });

  // `explain('solve')` gives the same result as `solve()`: the explanation
  // of a partial list says that there is no complete answer, and why.
  test('explain("solve") of a partial list', () => {
    const product = ce.box([
      'Multiply',
      ['Subtract', 'x', 2],
      ['Add', 'x', ['Exp', 'x']],
    ]);
    const e = product.explain('solve', { variable: 'x' });
    expect(e.result.operator).toBe('Solve');
    expect(e.steps.at(-1)!.id).toBe('solve.incomplete-factor');
    expect(e.steps.at(-1)!.description).toMatch(/^No complete answer/);

    // The unknown in a function that the solver cannot invert, with no
    // factor of a product
    const bessel = ce.box(['Subtract', ['BesselJ', 0, 'x'], 'x']);
    expect(bessel.solve('x')).toBeNull();
    const b = bessel.explain('solve', { variable: 'x' });
    expect(b.result.operator).toBe('Solve');
    expect(b.steps.at(-1)!.id).toBe('solve.incomplete-non-invertible');

    // A complete list is unchanged
    const quadratic = ce.box(['Equal', ['Power', 'x', 2], 4]);
    const q = quadratic.explain('solve', { variable: 'x' });
    expect(q.result.operator).toBe('List');
    expect(q.result.ops!.map((r) => r.re).sort()).toEqual([-2, 2]);
  });

  // A root template that the host adds to `ce.solveRules` is the host's
  // claim of a solution: it is used also for a function that the solver
  // cannot invert. J₁(0) = 0.
  test('a user root template for a function the solver cannot invert', () => {
    const engine = new ComputeEngine();
    const j1: MathJsonExpression = ['BesselJ', 1, 'x'];
    expect(engine.box(j1).solve('x')).toBeNull();
    engine.solveRules.push({ match: ['BesselJ', 1, '_x'], replace: 0 });
    const roots = engine.box(j1).solve('x') as ReadonlyArray<Expression>;
    expect(roots.map((r) => r.re)).toEqual([0]);
    expect(solutions(engine.box(['Solve', j1, 'x']))).toEqual([0]);
    const product: MathJsonExpression = ['Multiply', ['Subtract', 'x', 1], j1];
    expect(solutions(engine.box(['Solve', product, 'x']))).toEqual([0, 1]);
    expect(
      engine.box(product).explain('solve', { variable: 'x' }).result.operator
    ).toBe('List');
    // A candidate of a template that the check rejects does not show that
    // there is no root: J₀(2.405) is not 0.
    const other = new ComputeEngine();
    other.solveRules.push({
      match: ['BesselJ', 0, '_x'],
      replace: ['Rational', 2405, 1000],
    });
    expect(isUnevaluated(other.box(['Solve', ['BesselJ', 0, 'x'], 'x']))).toBe(
      true
    );
    // For the same reason, such a rejected candidate does not show that a
    // factor of a product has no root: the template J₀(x) → 0 is wrong, and
    // J₀ has real roots (2.405, …), thus `[1]` is not all the roots.
    const zero = new ComputeEngine();
    zero.solveRules.push({ match: ['BesselJ', 0, '_x'], replace: 0 });
    const j0Product: MathJsonExpression = [
      'Multiply',
      ['Subtract', 'x', 1],
      ['BesselJ', 0, 'x'],
    ];
    expect(zero.box(j0Product).solve('x')).toBeNull();
    expect(isUnevaluated(zero.box(['Solve', j0Product, 'x']))).toBe(true);
  });

  // The solver runs with the library `Pi` (CE-1784): a root written with the
  // library π names it `["Module", "Pi"]` in its MathJSON, which keeps its
  // value when it is boxed again in the scope of the user `Pi`.
  test('a user value of Pi', () => {
    const engine = new ComputeEngine();
    engine.pushScope();
    engine.declare('Pi', { value: 3 });
    const roots = solveIn(
      ['Multiply', 'x', ['Sin', 'x']],
      ['Interval', 0, 4],
      engine
    ).evaluate();
    expect(roots.json).toEqual(['List', 0, ['Module', 'Pi']]);
    const values = engine.expr(roots.json).N();
    expect(values.ops.map((r) => r.re)).toEqual([0, Math.PI]);
    expect(
      solveIn(['Sin', 'x'], 'RealNumbers', engine).evaluate().json
    ).toEqual([
      'List',
      ['Multiply', ['Module', 'Pi'], ['ArbitraryInteger', 1]],
    ]);
    // The root π is not in the domain
    expect(
      solutions(
        solveIn(
          ['Multiply', ['Subtract', 'x', 1], ['Sin', 'x']],
          ['Interval', 0.5, 2],
          engine
        )
      )
    ).toEqual([1]);
    engine.popScope();

    // In degrees, the half turn is 180 and the roots hold no π
    const deg = new ComputeEngine();
    deg.angularUnit = 'deg';
    deg.pushScope();
    deg.declare('Pi', { value: 3 });
    const r = solveIn(['Sin', 'x'], ['Interval', 0, 360], deg).evaluate();
    expect(r.json).toEqual(['List', 0, 180, 360]);
    deg.popScope();
  });
});

describe('SOLVE OVER A DOMAIN — Interval domains (filter-only)', () => {
  test('quadratic keeps the root inside the interval', () => {
    // x^2 - 5x + 6 = 0 → {2, 3}; Interval(Open(2.5), 10] keeps only 3.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 2], ['Multiply', -5, 'x'], 6], 0],
      ['Element', 'x', ['Interval', ['Open', 2.5], 10]],
    ]);
    expect(solutions(expr)).toEqual([3]);
  });

  test('open endpoint drops a root that lands on it', () => {
    // Root 3 sits exactly on the open lower endpoint → dropped.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 2], ['Multiply', -5, 'x'], 6], 0],
      ['Element', 'x', ['Interval', ['Open', 3], 10]],
    ]);
    const r = expr.evaluate();
    expect(r.operator).toBe('List');
    expect(r.ops!.length).toBe(0);
  });

  test('closed endpoint keeps a root that lands on it', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 2], ['Multiply', -5, 'x'], 6], 0],
      ['Element', 'x', ['Interval', 3, 10]],
    ]);
    expect(solutions(expr)).toEqual([3]);
  });

  test('infinite endpoint keeps positive roots, drops negative', () => {
    // x^2 = 4 → {-2, 2}; Interval(Open(0), +∞) keeps only 2.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Power', 'x', 2], 4],
      ['Element', 'x', ['Interval', ['Open', 0], 'PositiveInfinity']],
    ]);
    expect(solutions(expr)).toEqual([2]);
  });

  test('no real root in the interval → decided empty List', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 'x', 2], ['Multiply', -5, 'x'], 6], 0],
      ['Element', 'x', ['Interval', 10, 20]],
    ]);
    const r = expr.evaluate();
    expect(r.operator).toBe('List');
    expect(r.ops!.length).toBe(0);
  });

  test('symbolically unsolved equation over an interval stays inert', () => {
    // 2^x + x = 100 has no closed form → no symbolic roots; an Interval is not
    // enumerable → the expression stays unevaluated (never enumerated).
    const expr = ce.box([
      'Solve',
      ['Equal', ['Add', ['Power', 2, 'x'], 'x'], 100],
      ['Element', 'x', ['Interval', 0, 10]],
    ]);
    expect(isUnevaluated(expr)).toBe(true);
  });
});

describe('SOLVE — assumption bounds routed through root filtering', () => {
  // A fresh engine per test: assumptions are process-global within an engine's
  // scope, and these tests deliberately install bound assumptions — use an
  // isolated engine so nothing leaks into the shared `engine` other suites use.
  const roots = (r: Expression): number[] => {
    const v = r.evaluate();
    if (v.operator !== 'List')
      throw new Error(`Expected a List, got ${v.operator}: ${v.toString()}`);
    return v.ops!.map((o) => o.N().re).sort((a, b) => a - b);
  };

  test('assume(n > 0) drops the negative root of n^2 = 16 (operator + method)', () => {
    const e = new ComputeEngine();
    e.assume(e.parse('n > 0'));
    // Via the `Solve` operator.
    expect(
      roots(e.box(['Solve', ['Equal', ['Power', 'n', 2], 16], 'n']))
    ).toEqual([4]);
    // Via `expr.solve('n')` (same outer boundary).
    const m = e.parse('n^2 = 16').solve('n') as Expression[];
    expect(m.map((x) => x.N().re).sort((a, b) => a - b)).toEqual([4]);
  });

  test('assume(n ∈ 1..10) keeps the in-range root of n^2 = 16', () => {
    const e = new ComputeEngine();
    e.assume(e.parse('n \\in 1..10'));
    expect(
      roots(e.box(['Solve', ['Equal', ['Power', 'n', 2], 16], 'n']))
    ).toEqual([4]);
  });

  test('assume(n ∈ 1..10) drops a root past the upper bound → decided empty', () => {
    const e = new ComputeEngine();
    e.assume(e.parse('n \\in 1..10'));
    // n^2 = 400 → {-20, 20}; 20 > 10 → both dropped, empty List is the answer.
    const r = e
      .box(['Solve', ['Equal', ['Power', 'n', 2], 400], 'n'])
      .evaluate();
    expect(r.operator).toBe('List');
    expect(r.ops!.length).toBe(0);
  });

  test('NotEqual assumption drops the excluded root', () => {
    const e = new ComputeEngine();
    e.assume(e.parse('x \\ne 3'));
    expect(
      roots(e.box(['Solve', ['Equal', ['Power', 'x', 2], 9], 'x']))
    ).toEqual([-3]);
  });

  test('an assumption on a different symbol does not filter', () => {
    const e = new ComputeEngine();
    e.assume(e.parse('m > 0')); // constrains `m`, not the unknown `n`
    expect(
      roots(e.box(['Solve', ['Equal', ['Power', 'n', 2], 16], 'n']))
    ).toEqual([-4, 4]);
  });

  test('CE-2559: with a > 0, the bound x > 0 is decided at each root', () => {
    // x^2 = a → {±√a}. With `x > 0` the filter tests `-√a < 0` and
    // `√a < 0` (the stored form of `x > 0` is `-x < 0`). With `a > 0`, the
    // sign of `√a` decides both: `√a` is kept and `-√a` is removed.
    const e = new ComputeEngine();
    e.assume(e.parse('a > 0'));
    e.assume(e.parse('x > 0'));
    expect(e.parse('x^2 = a').solve('x')!.map(String)).toEqual(['sqrt(a)']);
  });

  test('CE-2559: with a > 0, the bound x < 0 keeps -√a', () => {
    const e = new ComputeEngine();
    e.assume(e.parse('a > 0'));
    e.assume(e.parse('x < 0'));
    expect(e.parse('x^2 = a').solve('x')!.map(String)).toEqual(['-sqrt(a)']);
  });

  test('CE-2551: with x > 0, -√a is not a solution of x^2 = a', () => {
    const e = new ComputeEngine();
    e.declare('x', 'real');
    e.assume(e.parse('x > 0'));
    expect(e.parse('x^2 = a').solve('x')).toBeNull();
    expect(e.parse('x^2 + x + a = 0').solve('x')).toBeNull();
    // The `Solve` operator stays unevaluated.
    const r = e.box(['Solve', ['Equal', ['Power', 'x', 2], 'a'], 'x']);
    expect(r.evaluate().operator).toBe('Solve');
    // Over the real numbers, as before.
    expect(
      e
        .box([
          'Solve',
          ['Equal', ['Power', 'x', 2], 'a'],
          ['Element', 'x', 'RealNumbers'],
        ])
        .evaluate().operator
    ).toBe('Solve');
    // A root at which the bound is decided is still kept or removed.
    expect(e.parse('x^2 = 4').solve('x')!.map(String)).toEqual(['2']);
  });

  test('CE-2551: an undeclared unknown with x > 0', () => {
    const e = new ComputeEngine();
    e.assume(e.parse('x > 0'));
    expect(e.parse('x^2 = a').solve('x')).toBeNull();
  });

  test('CE-2551: two bounds, each decided at each root', () => {
    // `x > 0` removes `-2`, and `x ≠ 5` is `True` at `2`.
    const e = new ComputeEngine();
    e.assume(e.parse('x > 0'));
    e.assume(e.parse('x \\ne 5'));
    expect(e.parse('x^2 = 4').solve('x')!.map(String)).toEqual(['2']);
  });

  test('CE-2561: a bound that removes a principal root of a periodic equation', () => {
    // `x > 0` removes the principal root `0` of `cos(x) = 1`, but its family
    // `2πt` holds `2π`: there is no answer, not an empty list.
    const e = new ComputeEngine();
    e.assume(e.box(['Greater', 'x', 0]));
    expect(e.box(['Equal', ['Cos', 'x'], 1]).solve('x')).toBeNull();
    expect(
      e.box(['Solve', ['Equal', ['Cos', 'x'], 1], 'x']).evaluate().operator
    ).toBe('Solve');
    expect(
      e
        .box([
          'Solve',
          ['Or', ['Equal', ['Cos', 'x'], 1], ['Equal', 'x', 3]],
          'x',
        ])
        .evaluate().operator
    ).toBe('Solve');
    // `sin(x) = 0`: the family of `0` is lost when only `π` is kept.
    expect(e.box(['Equal', ['Sin', 'x'], 0]).solve('x')).toBeNull();
    // `cos(x) = 0`: the family of `-π/2` holds `3π/2`.
    expect(e.box(['Equal', ['Cos', 'x'], 0]).solve('x')).toBeNull();
    expect(
      e.box(['Or', ['Equal', ['Cos', 'x'], 1], ['Equal', 'x', 3]]).solve('x')
    ).toBeNull();
    // A trig function in a factor of a product: the family `2πt` of
    // `cos(x) = 1` holds `2π`.
    expect(
      e
        .box([
          'Equal',
          ['Multiply', ['Subtract', 'x', 5], ['Subtract', ['Cos', 'x'], 1]],
          0,
        ])
        .solve('x')
    ).toBeNull();
    expect(
      e.box(['Equal', ['Multiply', 'x', ['Sin', 'x']], 0]).solve('x')
    ).toBeNull();
    // `sin(x) = -1`: `-π/2` is removed, and `3π/2` of the same family is kept.
    expect(
      e
        .box(['Equal', ['Sin', 'x'], -1])
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['3/2 * pi']);
    // A bound that keeps each principal root: one root of each family.
    expect(
      e
        .box(['Equal', ['Sin', 'x'], ['Rational', 1, 2]])
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['1/6 * pi', '5/6 * pi']);
    // No root at all is still an empty list.
    expect(e.box(['Equal', ['Cos', 'x'], 2]).solve('x')).toEqual([]);
    // A polynomial equation is still filtered.
    expect(
      e
        .box(['Equal', ['Power', 'x', 2], 4])
        .solve('x')!
        .map(String)
    ).toEqual(['2']);
  });

  test('popScope restores unfiltered behavior', () => {
    const e = new ComputeEngine();
    e.pushScope();
    e.assume(e.parse('n > 0'));
    let m = e.parse('n^2 = 16').solve('n') as Expression[];
    expect(m.map((x) => x.N().re).sort((a, b) => a - b)).toEqual([4]);
    e.popScope();
    // The assumption is gone with its scope → both roots return.
    m = e.parse('n^2 = 16').solve('n') as Expression[];
    expect(m.map((x) => x.N().re).sort((a, b) => a - b)).toEqual([-4, 4]);
  });

  test('explicit domain and assumption restrict conjunctively', () => {
    // n ∈ -10..10 keeps {-4, 4}; assume(n > 3) further drops -4.
    const e = new ComputeEngine();
    e.assume(e.parse('n > 3'));
    const expr = e.box([
      'Solve',
      ['Equal', ['Power', 'n', 2], 16],
      ['Element', 'n', ['Range', -10, 10]],
    ]);
    expect(roots(expr)).toEqual([4]);
  });
});

describe('SOLVE — collection-shaped first argument (lifted constraints)', () => {
  // The digit puzzle: 100a+10b+c = 11(a²+b²+c²), a ∈ 1..9, b,c ∈ 0..9.
  const digitEq: MathJsonExpression = [
    'Equal',
    ['Add', ['Multiply', 100, 'a'], ['Multiply', 10, 'b'], 'c'],
    [
      'Multiply',
      11,
      ['Add', ['Power', 'a', 2], ['Power', 'b', 2], ['Power', 'c', 2]],
    ],
  ];

  test('full LaTeX expression with brace-set constraints and brace variable list', () => {
    const expr = ce.parse(
      '\\mathrm{Solve}(\\{100a+10b+c=11(a^2+b^2+c^2),a\\in\\{1,\\dots,9\\},b\\in\\{0,\\dots,9\\},c\\in\\{0,\\dots,9\\}\\},\\{a,b,c\\})'
    );
    expect(tuples(expr)).toEqual([
      [5, 5, 0],
      [8, 0, 3],
    ]);
  });

  test('bracket spelling (regression) stays working', () => {
    const expr = ce.parse(
      '\\mathrm{Solve}(100a+10b+c=11(a^2+b^2+c^2), a\\in\\lbrack1,\\dots,9\\rbrack, b\\in\\lbrack0,\\dots,9\\rbrack, c\\in\\lbrack0,\\dots,9\\rbrack)'
    );
    expect(tuples(expr)).toEqual([
      [5, 5, 0],
      [8, 0, 3],
    ]);
  });

  test('Set variable list: Solve(x^2=4, {x}) returns both roots', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Power', 'x', 2], 4],
      ['Set', 'x'],
    ]);
    expect(solutions(expr)).toEqual([-2, 2]);
  });

  test('pure system spelled as a Set solves like the List form', () => {
    const eq1: MathJsonExpression = ['Equal', ['Add', 'x', 'y'], 3];
    const eq2: MathJsonExpression = ['Equal', ['Subtract', 'x', 'y'], 1];
    const asSet = ce.box(['Solve', ['Set', eq1, eq2], ['List', 'x', 'y']]);
    const asList = ce.box(['Solve', ['List', eq1, eq2], ['List', 'x', 'y']]);
    expect(tuples(asSet)).toEqual([[2, 1]]);
    expect(tuples(asSet)).toEqual(tuples(asList));
  });

  test('And-joined equation + Element constraints with an explicit variable list', () => {
    const expr = ce.box([
      'Solve',
      [
        'And',
        digitEq,
        ['Element', 'a', ['Range', 1, 9]],
        ['Element', 'b', ['Range', 0, 9]],
        ['Element', 'c', ['Range', 0, 9]],
      ],
      ['List', 'a', 'b', 'c'],
    ]);
    expect(tuples(expr)).toEqual([
      [5, 5, 0],
      [8, 0, 3],
    ]);
  });

  test('arity-1: Set bundling equation + Elements, no variable list', () => {
    const expr = ce.box([
      'Solve',
      [
        'Set',
        digitEq,
        ['Element', 'a', ['Range', 1, 9]],
        ['Element', 'b', ['Range', 0, 9]],
        ['Element', 'c', ['Range', 0, 9]],
      ],
    ]);
    expect(tuples(expr)).toEqual([
      [5, 5, 0],
      [8, 0, 3],
    ]);
  });

  test('duplicate domain merges conjunctively (intersection honored)', () => {
    // 2a = a + 5 → a = 5. The lifted domain 1..9 and the arg-position domain
    // 1..5 both hold at a = 5.
    const eq: MathJsonExpression = [
      'Equal',
      ['Multiply', 2, 'a'],
      ['Add', 'a', 5],
    ];
    // A single unknown → Phase 1 univariate pipeline → a List of scalar values.
    const inBoth = ce.box([
      'Solve',
      ['Set', eq, ['Element', 'a', ['Range', 1, 9]]],
      ['List', ['Element', 'a', ['Range', 1, 5]]],
    ]);
    expect(solutions(inBoth)).toEqual([5]);

    // 2a = a + 7 → a = 7: inside the lifted 1..9 but outside the arg 1..5, so
    // the intersection rules it out (decided empty).
    const eqOut: MathJsonExpression = [
      'Equal',
      ['Multiply', 2, 'a'],
      ['Add', 'a', 7],
    ];
    const outside = ce.box([
      'Solve',
      ['Set', eqOut, ['Element', 'a', ['Range', 1, 9]]],
      ['List', ['Element', 'a', ['Range', 1, 5]]],
    ]);
    expect(solutions(outside)).toEqual([]);
  });

  test('lifted Element for a symbol not in the variable list stays inert', () => {
    const expr = ce.box([
      'Solve',
      ['Set', digitEq, ['Element', 'z', ['Range', 1, 9]]],
      ['List', 'a', 'b'],
    ]);
    expect(isUnevaluated(expr)).toBe(true);
  });

  // §D: the value-bound-unknown shield is computed from the positional specs,
  // which are EMPTY for an arity-1 bundled solve — the unknown is discovered
  // only when the bundled `Element` specs are lifted, AFTER the nested
  // transformer reduces. So a value-bound bundled unknown had its global value
  // folded away before the code learned it was the solve target. The unknown
  // must sit DIRECTLY under the transformer (the `s := (9-w²)/4` indirection
  // form does not exhibit the gap). A fresh engine — `assign` mutates it.
  test('a value-bound bundled unknown is shielded (§D)', () => {
    const fresh = new ComputeEngine();
    fresh.assign('w', 9);
    const eqn: MathJsonExpression = [
      'Equal',
      ['Simplify', ['Subtract', 9, ['Power', 'w', 2]]],
      8,
    ];
    const elem: MathJsonExpression = ['Element', 'w', ['Range', -3, 3]];
    // The positional form already conforms; the bundled form must match it.
    const positional = fresh.box(['Solve', eqn, elem]);
    const bundled = fresh.box(['Solve', ['Set', eqn, elem]]);
    // 9 − w² = 8 ⟺ w² = 1 ⟺ w = ±1, within −3..3.
    expect(solutions(positional)).toEqual([-1, 1]);
    expect(solutions(bundled)).toEqual([-1, 1]);
    // The global value survives the solve.
    expect(fresh.box('w').evaluate().re).toBe(9);
  });
});

describe('SOLVE — trailing bare domain-name spec (Mathematica)', () => {
  test('bare Integers domain applies to the unknown', () => {
    // Solve(x^2 = 4, x, Integers) → both integer roots.
    const expr = ce.box([
      'Solve',
      ['Equal', ['Power', 'x', 2], 4],
      'x',
      'Integers',
    ]);
    expect(solutions(expr)).toEqual([-2, 2]);
  });

  test('bare Integers domain: no integer solution decides []', () => {
    // 2x = 3 → x = 3/2, not an integer → [] (a decision, via the integer path).
    const linear = ce.box([
      'Solve',
      ['Equal', ['Multiply', 2, 'x'], 3],
      'x',
      'Integers',
    ]);
    expect(solutions(linear)).toEqual([]);

    // x^2 = 2 → ±√2, irrational → [] over the integers.
    const quad = ce.box([
      'Solve',
      ['Equal', ['Power', 'x', 2], 2],
      'x',
      'Integers',
    ]);
    expect(solutions(quad)).toEqual([]);
  });

  test('bare Reals domain applies to the unknown (real roots)', () => {
    const expr = ce.box([
      'Solve',
      ['Equal', ['Power', 'x', 2], 4],
      'x',
      'RealNumbers',
    ]);
    expect(solutions(expr)).toEqual([-2, 2]);
  });

  test('no bare domain: real-domain solve is unchanged', () => {
    // x^2 = 2 without a domain keeps the two symbolic sqrt roots.
    const expr = ce.box(['Solve', ['Equal', ['Power', 'x', 2], 2], 'x']);
    const r = expr.evaluate();
    expect(r.operator).toBe('List');
    expect(r.nops).toBe(2);
  });
});

describe('SOLVE — inequality/predicate side conditions', () => {
  test('single-variable side condition filters the roots (keeps positive)', () => {
    // Solve({x^2 = 4, x > 0}, x) → [2]  (was an overclaimed []).
    const expr = ce.box([
      'Solve',
      ['Set', ['Equal', ['Power', 'x', 2], 4], ['Greater', 'x', 0]],
      'x',
    ]);
    expect(solutions(expr)).toEqual([2]);
  });

  test('side condition that excludes every root decides []', () => {
    const expr = ce.box([
      'Solve',
      ['Set', ['Equal', ['Power', 'x', 2], 4], ['Greater', 'x', 5]],
      'x',
    ]);
    expect(solutions(expr)).toEqual([]);
  });

  test('multi-variable side condition filters candidate tuples', () => {
    // Solve({a + b = 5, a ∈ 0..5, b ∈ 0..5, a < b}, {a, b}).
    const expr = ce.box([
      'Solve',
      [
        'Set',
        ['Equal', ['Add', 'a', 'b'], 5],
        ['Element', 'a', ['Range', 0, 5]],
        ['Element', 'b', ['Range', 0, 5]],
        ['Less', 'a', 'b'],
      ],
      ['List', 'a', 'b'],
    ]);
    expect(tuples(expr)).toEqual([
      [0, 5],
      [1, 4],
      [2, 3],
    ]);
  });
});

describe('SOLVE OVER A DOMAIN — complete root lists', () => {
  const solveIn = (latex: string, lo: number, hi: number) =>
    ce.box([
      'Solve',
      ce.parse(latex).json,
      ['Element', 'x', ['Interval', lo, hi]],
    ]);

  test('a partial list is not certified when a missing root is very near a listed one', () => {
    // Roots: 0 and about 5·10^-9. The factor x + e^x - 1 - 10^-8 is not
    // solved, and its root is within the tolerance of the scan from 0.
    expect(
      isUnevaluated(solveIn('\\sin(x)\\cdot(x+e^x-1-10^{-8})=0', -1, 1))
    ).toBe(true);
  });

  test('a partial list is certified when each root found is resolved', () => {
    // The factor x + e^x + 5 is not solved, but it has no root in [1, 4]
    // (its root is near -5): the only root in the domain is π.
    expect(solutions(solveIn('\\sin(x)\\cdot(x+e^x+5)=0', 1, 4))).toEqual([
      Math.PI,
    ]);
  });

  test('ln(x^2) = 2 over [-5, 5] → -e, e', () => {
    const actual = solutions(solveIn('\\ln(x^2)=2', -5, 5));
    expect(actual.length).toBe(2);
    expect(actual[0]).toBeCloseTo(-Math.E, 12);
    expect(actual[1]).toBeCloseTo(Math.E, 12);
  });

  test('a product: each periodic factor gives its family in the domain', () => {
    const a = solutions(solveIn('(x-1)\\cos(x)=0', 0, 5));
    expect(a.length).toBe(3);
    expect(a[0]).toBeCloseTo(1, 12);
    expect(a[1]).toBeCloseTo(Math.PI / 2, 12);
    expect(a[2]).toBeCloseTo((3 * Math.PI) / 2, 12);
    const b = solutions(solveIn('e^x\\sin(x)=0', -1, 7));
    expect(b.length).toBe(3);
    b.forEach((v, i) => expect(v).toBeCloseTo(i * Math.PI, 12));
  });

  test('sin(2x) = 0 over [0, 7] uses the period π', () => {
    const actual = solutions(solveIn('\\sin(2x)=0', 0, 7));
    expect(actual.length).toBe(5);
    actual.forEach((v, i) => expect(v).toBeCloseTo((i * Math.PI) / 2, 12));
  });

  test('samples do not prove that a list is complete: a narrow dip has roots', () => {
    // f(x) = sin(x) - 2·e^(-10¹²·(sin(x) - 1/2)²) is near sin(x) > 0 on
    // [0.3, 0.8], except in a dip of width about 3·10⁻⁶ at π/6 where
    // f(π/6) = -3/2. It has two roots there. The samples of the scan do not
    // see the dip; the interval enclosures cannot exclude a root there.
    const f = (x: number) =>
      Math.sin(x) - 2 * Math.exp(-1e12 * (Math.sin(x) - 0.5) ** 2);
    expect(f(Math.PI / 6)).toBeLessThan(0);
    expect(f(0.3)).toBeGreaterThan(0);
    expect(
      isUnevaluated(
        solveIn('\\sin(x)-2\\exp(-10^{12}(\\sin(x)-\\frac12)^2)=0', 0.3, 0.8)
      )
    ).toBe(true);
  });

  test('an enclosure with no real value is not a proof', () => {
    // f(x) = √(sin x/(sin x − 2)) − 2·e^(−10¹²·(sin x + 1/2)²) is real on
    // [3.3, 4], with two roots near 7π/6 where f(7π/6) = √(1/5) − 2. The
    // numerator √(sin x) of one fraction is not real there: its enclosure
    // shows nothing.
    const f = (x: number) =>
      Math.sqrt(Math.sin(x) / (Math.sin(x) - 2)) -
      2 * Math.exp(-1e12 * (Math.sin(x) + 0.5) ** 2);
    expect(f(3.3)).toBeGreaterThan(0);
    expect(f((7 * Math.PI) / 6)).toBeLessThan(0);
    expect(f(4)).toBeGreaterThan(0);
    expect(
      isUnevaluated(
        solveIn(
          '\\sqrt{\\frac{\\sin x}{\\sin x-2}}-2\\exp(-10^{12}(\\sin x+\\frac12)^2)=0',
          3.3,
          4
        )
      )
    ).toBe(true);
  });

  test('a product of fractions has one numerator: tan(x)·cos(x)', () => {
    // The numerator of tan(x)·cos(x) is sin(x): its enclosure is near 1 at
    // the pole π/2
    expect(solutions(solveIn('\\tan(x)\\cos(x)=0', 0.5, 4))).toEqual([Math.PI]);
  });

  test('interval enclosures prove the lists that the scan accepts', () => {
    const pi = Math.PI;
    const sin = solutions(solveIn('\\sin(x)=\\frac12', 0, 7));
    expect(sin.length).toBe(3);
    [pi / 6, (5 * pi) / 6, (13 * pi) / 6].forEach((v, i) =>
      expect(sin[i]).toBeCloseTo(v, 12)
    );
    expect(solutions(solveIn('x\\sin(x)=0', 0.5, 4))).toEqual([pi]);
    // A root of multiplicity 10: |f| < 10⁻¹⁶ on a width of 0.05 around π
    const flat = solutions(solveIn('\\sin(x)^{10}=0', 0, 7));
    expect(flat.length).toBe(3);
    [0, pi, 2 * pi].forEach((v, i) => expect(flat[i]).toBeCloseTo(v, 12));
    // No root: the enclosure of sin(x) - 2 is at most -1
    expect(solutions(solveIn('\\sin(x)=2', 0, 7))).toEqual([]);
    // A pole in the domain: the enclosure of tan(x) - 1 is not bounded near
    // π/2, but the enclosure of its numerator sin(x) - cos(x) excludes 0
    const tan = solutions(solveIn('\\tan(x)=1', 0, 7));
    expect(tan.length).toBe(2);
    expect(tan[0]).toBeCloseTo(pi / 4, 12);
    expect(tan[1]).toBeCloseTo((5 * pi) / 4, 12);
  });
});

describe('SOLVE — the type of the unknown and free parameters', () => {
  // `1/x` with `x: real` is typed `infinity | nan | real`: it is the pole
  // `~oo` at `x = 0`. Each finite value of it is real, so it is a real root
  // of `t·x = 1` for a real `t`. The root was removed, and the equation
  // stayed unsolved when `t` was declared `real`.
  test.each([
    ['t and x declared real', ['t', 'x']],
    ['t declared real', ['t']],
    ['nothing declared', []],
  ])('t·x = 1, %s', (_, declared) => {
    const ce = new ComputeEngine();
    for (const name of declared) ce.declare(name, 'real');
    for (const eq of [
      ['Equal', ['Multiply', 't', 'x'], 1],
      ['Equal', ['Multiply', 'x', 't'], 1],
    ])
      expect(
        ce
          .box(['Solve', eq, 't'] as MathJsonExpression)
          .evaluate()
          .toString()
      ).toBe('[1 / x]');
    expect(
      ce.parse('\\operatorname{Solve}(t\\cdot x=1, t)').evaluate().toString()
    ).toBe('[1 / x]');
  });

  // An assignment infers the type of a symbol from the value: `x := 5`
  // gives `x` the type `integer`. That type does not restrict the values of
  // `x` as the unknown of an equation: the solver kept the integer roots
  // only, and `Solve(2x = 1, x)` was `[]`. A declared type still does.
  test('an unknown with a value has no type from that value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const solve = (eq: MathJsonExpression) =>
      ce
        .box(['Solve', eq, 'x'] as MathJsonExpression)
        .evaluate()
        .toString();
    expect(solve(['Equal', ['Multiply', 2, 'x'], 1])).toBe('[1/2]');
    expect(solve(['Equal', ['Power', 'x', 2], 2])).toBe('[sqrt(2),-sqrt(2)]');
    expect(solve(['Equal', ['Power', 'x', 2], -1])).toBe('[i,-i]');
    expect(ce.box('x').evaluate().toString()).toBe('5');

    const declared = new ComputeEngine();
    declared.declare('x', 'integer');
    declared.assign('x', 5);
    const solveDeclared = (eq: MathJsonExpression) =>
      declared
        .box(['Solve', eq, 'x'] as MathJsonExpression)
        .evaluate()
        .toString();
    expect(solveDeclared(['Equal', ['Multiply', 2, 'x'], 1])).toBe('[]');
    expect(solveDeclared(['Equal', ['Multiply', 2, 'x'], 4])).toBe('[2]');
  });

  // With `x := 3` and `y := 4`, both are typed `integer` by their values.
  // The integer (diophantine) solver took the equation and answered `[]`:
  // `2x + 4y` is even. The unknowns are not integers, and the answer is the
  // one of an engine with no assignment.
  test('a system whose unknowns have values is not an integer system', () => {
    const json = [
      'Solve',
      ['Equal', ['Add', ['Multiply', 2, 'x'], ['Multiply', 4, 'y']], 1],
      ['List', 'x', 'y'],
    ] as MathJsonExpression;
    const fresh = new ComputeEngine().box(json).evaluate().toString();
    const ce = new ComputeEngine();
    ce.assign('x', 3);
    ce.assign('y', 4);
    const result = ce.box(json).evaluate().toString();
    expect(result).not.toBe('[]');
    expect(result).toBe(fresh);
  });

  // A candidate of a domain whose check still has a free parameter is not
  // decided: `x − a` at `x = 1` is `1 − a`, which is zero for `a = 1`. Each
  // candidate was removed, and the answer `[]` stated that there is no
  // solution.
  test('a predicate with a free parameter keeps the enumeration unsolved', () => {
    // `x > a` at `x = 1` is `1 > a`, which holds for `a < 1`.
    expect(
      isUnevaluated(
        ce.box([
          'Solve',
          ['Greater', 'x', 'a'],
          ['Element', 'x', ['Range', 1, 5]],
        ])
      )
    ).toBe(true);
    expect(
      solutions(
        ce.box([
          'Solve',
          ['Greater', 'x', 2],
          ['Element', 'x', ['Range', 1, 5]],
        ])
      )
    ).toEqual([3, 4, 5]);
  });

  test('a free parameter keeps the enumeration unsolved', () => {
    expect(
      isUnevaluated(
        ce.box([
          'Solve',
          ['Equal', ['Subtract', 'x', 'a'], 0],
          ['Element', 'x', ['Range', 1, 5]],
        ])
      )
    ).toBe(true);
    expect(
      isUnevaluated(
        ce.box([
          'Solve',
          ['Equal', ['Add', 'x', 'y'], 'a'],
          ['Element', 'x', ['Range', 1, 3]],
          ['Element', 'y', ['Range', 1, 3]],
        ])
      )
    ).toBe(true);
    expect(
      solutions(
        ce.box([
          'Solve',
          ['Equal', ['Power', 'x', 2], 4],
          ['Element', 'x', ['Range', -5, 5]],
        ])
      )
    ).toEqual([-2, 2]);
  });
});

// The roots `±√a` of `x² = a` are not real for `a < 0`. Over the real line,
// a polynomial root with a parameter whose membership is not decided is
// kept with the condition that makes it real; over another domain, or when
// there is no such condition, the `Solve` stays unevaluated.
describe('SOLVE OVER THE REAL LINE — a root with a parameter', () => {
  const solve = (
    eq: MathJsonExpression,
    domain: MathJsonExpression = 'RealNumbers'
  ): MathJsonExpression =>
    new ComputeEngine()
      .box(['Solve', eq, ['Element', 'x', domain]] as MathJsonExpression)
      .evaluate().json;

  test('x² = a gives ±√a with the condition 0 ≤ a', () => {
    const guarded = [
      'List',
      ['If', ['LessEqual', 0, 'a'], ['Sqrt', 'a']],
      ['If', ['LessEqual', 0, 'a'], ['Negate', ['Sqrt', 'a']]],
    ];
    expect(solve(['Equal', ['Power', 'x', 2], 'a'])).toEqual(guarded);
    expect(
      new ComputeEngine()
        .box(['Solve', ['Equal', ['Power', 'x', 2], 'a'], 'x', 'RealNumbers'])
        .evaluate().json
    ).toEqual(guarded);
    expect(
      solve(
        ['Equal', ['Power', 'x', 2], 'a'],
        ['Interval', ['Negate', 'PositiveInfinity'], 'PositiveInfinity']
      )
    ).toEqual(guarded);
  });

  test('the condition is the radicand of the root', () => {
    expect(solve(['Equal', 'x', ['Sqrt', 'a']])).toEqual([
      'List',
      ['If', ['LessEqual', 0, 'a'], ['Sqrt', 'a']],
    ]);
    const r = new ComputeEngine()
      .box([
        'Solve',
        ['Equal', ['Add', ['Power', 'x', 2], 'x'], 'a'],
        ['Element', 'x', 'RealNumbers'],
      ])
      .evaluate();
    expect(r.nops).toBe(2);
    for (const root of r.ops!)
      expect(root.op1.json).toEqual([
        'LessEqual',
        0,
        ['Add', ['Multiply', 4, 'a'], 1],
      ]);
  });

  test('an assumption on the parameter decides the condition', () => {
    const ce = new ComputeEngine();
    const eq = ['Equal', ['Power', 'x', 2], 'a'];
    const solveIn = () =>
      ce
        .box([
          'Solve',
          eq,
          ['Element', 'x', 'RealNumbers'],
        ] as MathJsonExpression)
        .evaluate().json;
    ce.pushScope();
    ce.assume(ce.box(['Greater', 'a', 0]));
    expect(solveIn()).toEqual([
      'List',
      ['Sqrt', 'a'],
      ['Negate', ['Sqrt', 'a']],
    ]);
    ce.popScope();
    ce.pushScope();
    ce.assume(ce.box(['Less', 'a', 0]));
    expect(solveIn()).toEqual(['List']);
    ce.popScope();
  });

  test('a root that is real for each value of the parameter has no condition', () => {
    expect(solve(['Equal', ['Power', 'x', 2], ['Power', 'a', 2]])).toEqual([
      'List',
      ['Abs', 'a'],
      ['Negate', ['Abs', 'a']],
    ]);
    expect(solve(['Equal', ['Power', 'x', 2], 4])).toEqual(['List', 2, -2]);
    expect(solve(['Equal', ['Power', 'x', 2], -1])).toEqual(['List']);
  });

  test('with no condition, or over another domain, Solve stays unevaluated', () => {
    // `±a·√b` is real for `a = 0` also: `0 ≤ b` is not the exact condition.
    for (const [eq, domain] of [
      [['Equal', ['Power', 'x', 2], ['Multiply', 'b', ['Power', 'a', 2]]]],
      [['Equal', ['Power', 'x', 4], 'a']],
      [['Equal', ['Power', 'x', 2], 'a'], 'Integers'],
    ] as Array<[MathJsonExpression, MathJsonExpression?]>)
      expect((solve(eq, domain) as any[])[0]).toBe('Solve');
  });

  // The guard `0 ≤ a` states only where the root is real: a constraint on
  // the unknown that is not decided at the root gives no answer.
  test('a condition on the unknown that is not decided gives no answer', () => {
    for (const condition of [
      ['Less', 'x', -5],
      ['Greater', 'x', 0],
    ] as MathJsonExpression[])
      expect(
        new ComputeEngine()
          .box([
            'Solve',
            ['Equal', ['Power', 'x', 2], 'a'],
            ['Element', 'x', 'RealNumbers', condition],
          ] as MathJsonExpression)
          .evaluate().operator
      ).toBe('Solve');
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.assume(ce.box(['Greater', 'x', 0]));
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['Power', 'x', 2], 'a'],
          ['Element', 'x', 'RealNumbers'],
        ])
        .evaluate().operator
    ).toBe('Solve');
    ce.popScope();
  });

  test('over the complex numbers, x² = a gives ±√a', () => {
    expect(solve(['Equal', ['Power', 'x', 2], 'a'], 'ComplexNumbers')).toEqual([
      'List',
      ['Sqrt', 'a'],
      ['Negate', ['Sqrt', 'a']],
    ]);
  });
});

// An equality chain `a = b = c` is two equations. The solvers that read
// only the first two operands must not answer for the chain.
describe('SOLVE AN EQUALITY CHAIN OVER A DOMAIN', () => {
  test('a chain over two finite domains keeps only the common solutions', () => {
    // 2x + 3y = 7 and 7 = x + 2: x = 5, y = -1.
    const r = ce
      .box([
        'Solve',
        [
          'Equal',
          ['Add', ['Multiply', 2, 'x'], ['Multiply', 3, 'y']],
          7,
          ['Add', 'x', 2],
        ],
        ['Element', 'x', ['Range', -10, 10]],
        ['Element', 'y', ['Range', -10, 10]],
      ])
      .evaluate();
    expect(r.json).toEqual(['List', ['Tuple', 5, -1]]);
  });

  test('a chain over the integers is not solved as its first link', () => {
    const r = ce
      .box([
        'Solve',
        [
          'Equal',
          ['Add', ['Multiply', 2, 'x'], ['Multiply', 3, 'y']],
          7,
          ['Add', 'x', 2],
        ],
        ['Element', 'x', 'Integers'],
        ['Element', 'y', 'Integers'],
      ])
      .evaluate();
    expect(r.operator).toBe('Solve');
  });

  test('a periodic chain over an interval is not solved as its first link', () => {
    // sin(x) = 0 = x has the only solution 0, not every k·π in [-10, 10].
    const r = ce
      .box([
        'Solve',
        ['Equal', ['Sin', 'x'], 0, 'x'],
        ['Element', 'x', ['Interval', -10, 10]],
      ])
      .evaluate();
    expect(r.json).toEqual(['List', 0]);
  });

  // Over an interval, the roots of the first link are filtered by the
  // other links.
  const overInterval = (chain: MathJsonExpression) =>
    ce.box(['Solve', chain, ['Element', 'x', ['Interval', -10, 10]]]);

  test('a polynomial chain over an interval keeps the common root', () => {
    expect(
      solutions(overInterval(['Equal', ['Square', 'x'], 4, ['Add', 'x', 2]]))
    ).toEqual([2]);
    expect(
      solutions(
        overInterval(['Equal', ['Square', 'x'], 4, ['Multiply', 2, 'x']])
      )
    ).toEqual([2]);
  });

  test('a chain of four sides over an interval checks each link', () => {
    expect(
      solutions(
        overInterval([
          'Equal',
          ['Square', 'x'],
          4,
          ['Add', 'x', 2],
          ['Multiply', 2, 'x'],
        ])
      )
    ).toEqual([2]);
  });

  test('a chain with no common root over an interval has no solution', () => {
    // The roots of x² = 4 are -2 and 2; 4 = x + 3 holds only at 1.
    expect(
      solutions(overInterval(['Equal', ['Square', 'x'], 4, ['Add', 'x', 3]]))
    ).toEqual([]);
  });

  test('a chain over an interval applies the condition', () => {
    const r = ce.box([
      'Solve',
      ['Equal', ['Square', 'x'], 4, ['Add', 'x', 2]],
      ['Element', 'x', ['Interval', -10, 10], ['Less', 'x', 0]],
    ]);
    expect(solutions(r)).toEqual([]);
  });

  test('a chain over a range keeps its solution', () => {
    const r = ce.box([
      'Solve',
      ['Equal', ['Square', 'x'], 4, ['Add', 'x', 2]],
      ['Element', 'x', ['Range', -10, 10]],
    ]);
    expect(solutions(r)).toEqual([2]);
  });

  test('a chain over a range that is too large to enumerate', () => {
    const r = ce.box([
      'Solve',
      ['Equal', ['Square', 'x'], 4, ['Add', 'x', 2]],
      ['Element', 'x', ['Range', -1e9, 1e9]],
    ]);
    expect(solutions(r)).toEqual([2]);
  });

  test('a chain with an undecided link over an interval stays unevaluated', () => {
    // At x = 2, the link 4 = x + a holds only when a = 2.
    expect(
      isUnevaluated(
        overInterval(['Equal', ['Square', 'x'], 4, ['Add', 'x', 'a']])
      )
    ).toBe(true);
  });

  test('a root family parameter cannot capture a symbol of another link', () => {
    // The roots of sin(x) = 0 are πt with a fresh integer t. The `t` of the
    // last link is the user's symbol, which is not an integer: the root πt
    // makes that link 0 = 0, but πt is not the solution set.
    ce.pushScope();
    try {
      ce.declare('t', 'number');
      const r = ce.box([
        'Solve',
        ['Equal', ['Sin', 'x'], 0, ['Subtract', 'x', ['Multiply', 'Pi', 't']]],
        ['Element', 'x', 'RealNumbers'],
      ]);
      expect(isUnevaluated(r)).toBe(true);
    } finally {
      ce.popScope();
    }
  });

  test('a chain is solved by a later link when a link gives no answer', () => {
    // x = |x| has infinitely many roots, 2 = 2 has no unknown and x = x is
    // an identity: the link with the unknown and a finite root list is used.
    for (const chain of [
      ['Equal', 'x', ['Abs', 'x'], 2],
      ['Equal', 2, 2, 'x'],
      ['Equal', 'x', 'x', 2],
    ] as MathJsonExpression[])
      expect(solutions(overInterval(chain))).toEqual([2]);
  });

  test('a chain with a parameter in its roots', () => {
    expect(
      overInterval([
        'Equal',
        ['Multiply', 'a', 'x'],
        1,
        ['Multiply', 'a', 'x'],
      ]).evaluate().json
    ).toEqual([
      'List',
      [
        'If',
        [
          'And',
          ['LessEqual', -10, ['Divide', 1, 'a']],
          ['LessEqual', ['Divide', 1, 'a'], 10],
        ],
        ['Divide', 1, 'a'],
      ],
    ]);
  });

  test('a chain over each domain is decided with the exact comparison of the interpreter', () => {
    // `Equal(2, 2, 2.0000000000001)` is `False`: two numbers are compared
    // exactly. The enumeration of a small range checks each element with the
    // chain, and no element is a solution. A chain with a float has no answer
    // when the domain cannot be enumerated.
    const chain: MathJsonExpression = ['Equal', 'x', 2, 2.0000000000001];
    expect(
      solutions(ce.box(['Solve', chain, ['Element', 'x', ['Range', -10, 10]]]))
    ).toEqual([]);
    for (const domain of [
      ['Interval', -10, 10],
      ['Range', -1e9, 1e9],
    ] as MathJsonExpression[])
      expect(
        isUnevaluated(ce.box(['Solve', chain, ['Element', 'x', domain]]))
      ).toBe(true);
    expect(
      tuples(
        ce.box([
          'Solve',
          ['Equal', ['Add', 'x', 'y'], 2, 2.0000000000001],
          ['Element', 'x', ['Range', 0, 3]],
          ['Element', 'y', ['Range', 0, 3]],
        ])
      )
    ).toEqual([]);
  });

  test('a root is checked with the whole chain, not link by link', () => {
    // The sides of the chain differ, so the chain is False at every element.
    expect(
      ce.box(['Equal', 2, 2, 2.00000000008, 2.00000000016]).evaluate().symbol
    ).toBe('False');
    const chain: MathJsonExpression = [
      'Equal',
      'x',
      2,
      2.00000000008,
      2.00000000016,
    ];
    // A chain with a float has no answer over an interval.
    expect(
      isUnevaluated(
        ce.box(['Solve', chain, ['Element', 'x', ['Interval', -10, 10]]])
      )
    ).toBe(true);
    expect(
      solutions(ce.box(['Solve', chain, ['Element', 'x', ['Range', -10, 10]]]))
    ).toEqual([]);
  });

  // x² = 4 = 2|x| holds at -2 and 2.
  const absChain: MathJsonExpression = [
    'Equal',
    ['Square', 'x'],
    4,
    ['Multiply', 2, ['Abs', 'x']],
  ];

  test('a chain over an interval with a side condition', () => {
    expect(solutions(overInterval(absChain))).toEqual([-2, 2]);
    expect(
      solutions(
        ce.box([
          'Solve',
          ['List', absChain, ['Greater', 'x', 0]],
          ['Element', 'x', ['Interval', -10, 10]],
        ])
      )
    ).toEqual([2]);
  });

  test('a chain over an interval with an assumption on the unknown', () => {
    ce.pushScope();
    try {
      ce.assume(ce.box(['Greater', 'x', 0]));
      expect(solutions(overInterval(absChain))).toEqual([2]);
    } finally {
      ce.popScope();
    }
  });

  test('a chain over an interval with an open end', () => {
    const r = ce.box([
      'Solve',
      absChain,
      ['Element', 'x', ['Interval', ['Open', -2], 10]],
    ]);
    expect(solutions(r)).toEqual([2]);
  });

  test('a chain over an interval with a rational root', () => {
    expect(
      solutions(
        overInterval([
          'Equal',
          ['Square', 'x'],
          ['Rational', 9, 4],
          ['Multiply', ['Rational', 3, 2], 'x'],
        ])
      )
    ).toEqual([1.5]);
  });

  test('a chain with a float over an interval stays unevaluated', () => {
    expect(
      isUnevaluated(
        overInterval(['Equal', ['Square', 'x'], 2.25, ['Multiply', 1.5, 'x']])
      )
    ).toBe(true);
  });

  test('a chain with a float is not solved by the exact root of a link', () => {
    // The root 2.0000000000001 of the first link is not an integer, and the
    // chain is `False` at x = 2: 2 and 2.0000000000001 are different.
    const chain: MathJsonExpression = ['Equal', 'x', 2.0000000000001, 2];
    for (const domain of [
      'Integers',
      ['Range', -1e9, 1e9],
    ] as MathJsonExpression[])
      expect(
        isUnevaluated(ce.box(['Solve', chain, ['Element', 'x', domain]]))
      ).toBe(true);
    expect(
      solutions(ce.box(['Solve', chain, ['Element', 'x', ['Range', -10, 10]]]))
    ).toEqual([]);
  });

  test('a chain over the complex numbers keeps the complex roots', () => {
    // x² = -1 at ±i, and i⁶ = (-i)⁶ = -1.
    const r = ce
      .box([
        'Solve',
        ['Equal', ['Square', 'x'], -1, ['Power', 'x', 6]],
        ['Element', 'x', 'ComplexNumbers'],
      ])
      .evaluate();
    expect(r.operator).toBe('List');
    expect(r.ops!.map((v) => [v.re, v.im]).sort()).toEqual([
      [0, -1],
      [0, 1],
    ]);
  });

  test('a chain of root families over the reals stays unevaluated', () => {
    // The roots of sin(x) = 0 are the family k·π with a free integer k, at
    // which the link 0 = sin(2x) is not decided.
    const r = ce.box([
      'Solve',
      ['Equal', ['Sin', 'x'], 0, ['Sin', ['Multiply', 2, 'x']]],
      ['Element', 'x', 'RealNumbers'],
    ]);
    expect(isUnevaluated(r)).toBe(true);
  });
});

describe('SOLVE AN EQUATION WITH A FLOAT OVER A DOMAIN', () => {
  // `Equal(2, 2.0000000000001)` is `False`: two numbers are compared exactly.
  // An element of a finite domain is a solution only if the equation is
  // `True` at that element. When the domain removes the root 2.0000000000001,
  // no other element satisfies the equation.
  const eq: MathJsonExpression = ['Equal', 'x', 2.0000000000001];
  const solve = (
    equation: MathJsonExpression,
    domain: MathJsonExpression
  ): Expression => ce.box(['Solve', equation, ['Element', 'x', domain]]);

  test('a domain that is not enumerated gives no answer', () => {
    // A Range of more than 10,000 elements is over the budget of the
    // interpreter, and a predicate with a float is not compiled.
    for (const domain of [
      'Integers',
      'RationalNumbers',
      ['Range', -1e9, 1e9],
      ['Range', 0, 100000],
    ] as MathJsonExpression[])
      expect(isUnevaluated(solve(eq, domain))).toBe(true);
    expect(isUnevaluated(solve(['Equal', 'x', 0.5], 'RationalNumbers'))).toBe(
      true
    );
  });

  test('only an element equal to the root is a solution', () => {
    expect(
      solve(['Equal', 'x', 2.5], ['List', 2.5, 2.50000000001]).evaluate().json
    ).toEqual(['List', 2.5]);
    expect(solutions(solve(eq, ['Set', 2, 5]))).toEqual([]);
    expect(solutions(solve(eq, ['Set', 2, 2.0000000000001]))).toEqual([
      2.0000000000001,
    ]);
  });

  test('the solutions are elements of the domain, not the root', () => {
    expect(solve(eq, ['Range', 0, 10, 0.5]).evaluate().json).toEqual(['List']);
    expect(
      solve(['Equal', 'x', 2.5], ['Range', 0, 10, 0.5]).evaluate().json
    ).toEqual(['List', 2.5]);
  });

  test('a product with a float factor', () => {
    const product: MathJsonExpression = [
      'Equal',
      ['Multiply', ['Subtract', 'x', 3], ['Subtract', 'x', 2.0000000000001]],
      0,
    ];
    expect(solutions(solve(product, ['Range', -10, 10]))).toEqual([3]);
    expect(isUnevaluated(solve(product, 'Integers'))).toBe(true);
  });

  test('a trig equation and an inequality are enumerated', () => {
    const cosine: MathJsonExpression = ['Equal', ['Cos', 'x'], 0.9999999999999];
    expect(solutions(solve(cosine, ['Range', -10, 10]))).toEqual([]);
    // `4 ≤ 3.9999999999999` is `False`: x = ±2 are not solutions.
    const square: MathJsonExpression = [
      'LessEqual',
      ['Power', 'x', 2],
      3.9999999999999,
    ];
    expect(solutions(solve(square, ['Range', -5, 5]))).toEqual([-1, 0, 1]);
  });

  test('a condition and an assumption remove elements', () => {
    const half: MathJsonExpression = ['Equal', ['Multiply', 0.5, 'x'], 1];
    const conditioned = (cond: MathJsonExpression) =>
      ce.box(['Solve', half, ['Element', 'x', ['Range', -10, 10], cond]]);
    expect(solutions(conditioned(['Greater', 'x', 1]))).toEqual([2]);
    expect(solutions(conditioned(['Greater', 'x', 3]))).toEqual([]);
    ce.pushScope();
    try {
      ce.assume(ce.box(['Greater', 'x', 2.5]));
      expect(solutions(solve(half, ['Range', -10, 10]))).toEqual([]);
    } finally {
      ce.popScope();
    }
  });

  test('the integers near a root are not the solutions', () => {
    // The root of 10^-12·x = 5·10^-13 is 0.5, and the equation is `False` at
    // each integer. An equation with a float over ℤ gives no answer.
    const flat: MathJsonExpression = ['Equal', ['Multiply', 1e-12, 'x'], 5e-13];
    const r = solutions(solve(flat, ['Range', -200, 200]));
    expect(r).toEqual([]);
    expect(isUnevaluated(solve(flat, 'Integers'))).toBe(true);
    expect(isUnevaluated(solve(['Equal', 'x', 2.5], 'Integers'))).toBe(true);
  });

  test('a small range is enumerated with the exact comparison', () => {
    expect(solutions(solve(eq, ['Range', -10, 10]))).toEqual([]);
    expect(
      solutions(solve(['Equal', 'x', 2.5], ['Range', -10, 10, 0.5]))
    ).toEqual([2.5]);
  });

  test('a root that the domain keeps is listed as it is', () => {
    expect(solve(eq, ['Interval', -10, 10]).evaluate().json).toEqual([
      'List',
      2.0000000000001,
    ]);
    expect(solve(eq, 'RealNumbers').evaluate().json).toEqual([
      'List',
      2.0000000000001,
    ]);
  });

  test('over the real numbers, a root that the domain removes is not replaced', () => {
    // Over a domain of real numbers, the solutions are the exact roots of
    // the equation with its floats. The answer is `[]` when the domain or
    // the real type removes every exact root. This is the documented
    // contract of `Solve` (reference page of `Solve`, "An equation with a
    // decimal number").
    expect(ce.box(['Equal', 10, 10.0000000000001]).evaluate().json).toBe(
      'False'
    );
    expect(
      solve(['Equal', 'x', 10.0000000000001], ['Interval', -10, 10]).evaluate()
        .json
    ).toEqual(['List']);
    // The roots are ±1e-10·i, and the equation is `False` at x = 0.
    const square: MathJsonExpression = ['Equal', ['Power', 'x', 2], -1e-20];
    expect(ce.box(['Equal', ['Power', 0, 2], -1e-20]).evaluate().json).toBe(
      'False'
    );
    expect(solve(square, 'RealNumbers').evaluate().json).toEqual(['List']);
  });

  test('an exact equation over the integers still has no solution', () => {
    expect(
      solve(['Equal', 'x', ['Rational', 5, 2]], 'Integers').evaluate().json
    ).toEqual(['List']);
  });

  test('x² = 4.0000000001 is false at x = ±2', () => {
    // The evaluation gives the residual -1e-10 at x = 2, which is not zero:
    // the equation is `False` at x = ±2, and no element of the range is a
    // solution.
    const square: MathJsonExpression = [
      'Equal',
      ['Power', 'x', 2],
      4.0000000001,
    ];
    expect(
      ce.box(['Equal', ['Power', 2, 2], 4.0000000001]).evaluate().symbol
    ).toBe('False');
    expect(isUnevaluated(solve(square, 'Integers'))).toBe(true);
    expect(solutions(solve(square, ['Range', -10, 10]))).toEqual([]);
  });

  test('an unknown declared integer has no root list', () => {
    ce.pushScope();
    try {
      ce.declare('n', 'integer');
      expect(ce.box(['Equal', 'n', 2.0000000000001]).solve('n')).toBeNull();
      // The solve gives no list for these equations with a float, whose
      // unknown is an integer.
      for (const latex of [
        '|n| = 2.0000000000001',
        '\\sin(n) = 0.0000000000001',
        '0.5n = 1',
      ])
        expect(ce.parse(latex).solve('n')).toBeNull();
      // The float exponent 1.0 is removed before the solve, and the
      // evaluation of the equation is `False` at n = 2.
      const power = ce.parse(
        'n^{1.0} = \\frac{20000000000001}{10000000000000}'
      );
      expect(power.subs({ n: 2 }).evaluate().symbol).toBe('False');
      expect(power.solve('n')).toBeNull();
    } finally {
      ce.popScope();
    }
  });

  test('a solve inside a solve of a float equation is a new solve', () => {
    // A host solve rule solves the exact `n = 2`, with `n` an integer, while
    // the solve of `x = 2.0000000000001` is active. The float of the outer
    // equation does not apply to it: in this engine and in another engine,
    // the answer is [2].
    const outerEngine = new ComputeEngine();
    const otherEngine = new ComputeEngine();
    outerEngine.declare('n', 'integer');
    otherEngine.declare('n', 'integer');
    const nested: unknown[] = [];
    let active = false;
    outerEngine.solveRules = [
      () => {
        if (active) return undefined;
        active = true;
        try {
          for (const engine of [outerEngine, otherEngine])
            nested.push(
              engine
                .box(['Equal', 'n', 2])
                .solve('n')
                ?.map((r) => r.json) ?? null
            );
        } finally {
          active = false;
        }
        return undefined;
      },
      ...outerEngine.solveRules,
    ];
    const outer = outerEngine.box(['Equal', 'x', 2.0000000000001]).solve('x');
    expect(outer?.map((r) => (r as Expression).json)).toEqual([
      2.0000000000001,
    ]);
    expect(nested).toEqual([[2], [2]]);
  });
});

describe('SOLVE A SYSTEM WITH A COMPARISON CHAIN', () => {
  test('an equality chain in a linear system is two equations', () => {
    const r = ce
      .box(['List', ['Equal', ['Add', 'x', 'y'], 1, ['Subtract', 'x', 'y']]])
      .solve(['x', 'y']) as Record<string, Expression>;
    expect(r.x.json).toBe(1);
    expect(r.y.json).toBe(0);
  });

  test('an inconsistent system with an equality chain has no solution', () => {
    // x + y = 1 = x - y gives (1, 0), which is not on x = 2y.
    const r = ce
      .box([
        'List',
        ['Equal', ['Add', 'x', 'y'], 1, ['Subtract', 'x', 'y']],
        ['Equal', 'x', ['Multiply', 2, 'y']],
      ])
      .solve(['x', 'y']);
    expect(r).toEqual([]);
  });

  test('an inequality chain bounds the region on each side', () => {
    const r = ce
      .box([
        'List',
        ['LessEqual', ['Add', 'x', 'y'], 10],
        ['LessEqual', 0, 'x', 2],
        ['GreaterEqual', 'y', 0],
      ])
      .solve(['x', 'y']) as Array<Record<string, Expression>>;
    expect(r.map((v) => [v.x.json, v.y.json])).toEqual([
      [0, 0],
      [2, 0],
      [2, 8],
      [0, 10],
    ]);
  });
});

// A root with a parameter can satisfy a condition for some values of the
// parameter only: it is given with that condition.
describe('SOLVE — a condition that is not decided at a root (CE-4607)', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value.toString();

  test('the value of the parameter decides the condition', () => {
    expect(run('let c = 0\nlet r = Solve([x == c, x > 1], x)\nr')).toBe('[]');
    expect(run('let c = 3\nlet r = Solve([x == c, x > 1], x)\nr')).toBe('[3]');
  });

  test.each([
    ['Solve([x == c, x > 1], x)', '[If(1 < c, c)]'],
    ['Solve(x == c and x > 1, x)', '[If(1 < c, c)]'],
    [
      'Solve([x^2 == c, x > 1], x)',
      '[If(1 < sqrt(c), sqrt(c)),If(1 < -sqrt(c), -sqrt(c))]',
    ],
    ['Solve(x == c, Element(x, Interval(1, 5)))', '[If(1 <= c && c <= 5, c)]'],
    ['Solve(x == c, Element(x, Interval(Open(0), oo)))', '[If(0 < c, c)]'],
    // Only the root with the parameter has a condition.
    ['Solve([(x - c)*(x - 3) == 0, x > 1], x)', '[3,If(1 < c, c)]'],
    ['Solve([(x - c)*(x + 3) == 0, x > 1], x)', '[If(1 < c, c)]'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('the condition of a root is kept with that of the solver', () => {
    expect(run('Solve([sqrt(x + c) == c, x > 1], x)')).toBe(
      '[If(0 <= c && 1 < c^2 - c, c^2 - c)]'
    );
  });

  test('over the real line, a parameter with no type is real', () => {
    expect(run('Solve(x == c, x, RealNumbers)')).toBe('[c]');
  });

  test('a condition that names a parameter, over an enumerated domain', () => {
    expect(run('Solve(x^2 < 5, Element(x, 0..5, x > a))')).toBe(
      '[If(a < 0, 0),If(a < 1, 1),If(a < 2, 2)]'
    );
    expect(
      run('Solve(x + y == 3, Element(x, 1..5, x > a), Element(y, 1..5))')
    ).toBe('[If(a < 1, (1, 2)),If(a < 2, (2, 1))]');
  });

  test('a condition of one unknown can name another unknown', () => {
    expect(
      run('Solve(x + y == 5, Element(x, 1..5, x > y), Element(y, 1..5))')
    ).toBe('[(3, 2),(4, 1)]');
  });

  test('a solution of a system has the condition', () => {
    const system = 'Solve(x + y == c and x - y == 0 and x > 1, [x, y])';
    expect(run(system)).toBe('[If(1 < 1/2 * c, (1/2 * c, 1/2 * c))]');
    expect(run(`let c = 6\nlet r = ${system}\nr`)).toBe('[(3, 3)]');
  });

  test('a chain of equalities over a domain with a symbolic bound', () => {
    expect(run('Solve(x^2 == 4 == x + 2, Element(x, Interval(0, a)))')).toBe(
      '[If(2 <= a, 2)]'
    );
  });
});

describe('SOLVE OVER A DOMAIN WITH A SYMBOLIC BOUND', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value.toString();

  test('a root below the numeric lower bound is removed', () => {
    // -2 is not in Interval(0, a) for any value of a. Whether 2 is in it
    // depends on a, and the root is given with that condition.
    expect(run('Solve(u^2 == 4, Element(u, Interval(0, a)))')).toBe(
      '[If(2 <= a, 2)]'
    );
    expect(run('Solve(u^2 == 4, Element(u, 0..a))')).toBe(
      '[If(Element(2, 0..a), 2)]'
    );
  });

  test('a root above the numeric upper bound is removed', () => {
    expect(run('Solve(u^2 == 9, Element(u, Interval(a, 0)))')).toBe(
      '[If(a <= -3, -3)]'
    );
  });

  test('a root whose membership depends on each bound has both conditions', () => {
    expect(run('Solve(u^2 == 4, Element(u, Interval(-a, a)))')).toBe(
      '[If(-a <= 2 && 2 <= a, 2),If(-a <= -2 && -2 <= a, -2)]'
    );
  });

  test('the condition is decided by the value of the bound', () => {
    const solve = (domain: string, a: number) =>
      run(`let a = ${a}\nlet r = Solve(u^2 == 4, Element(u, ${domain}))\nr`);
    for (const domain of ['Interval(0, a)', '0..a', '[1, a]']) {
      expect(solve(domain, 2)).toBe('[2]');
      expect(solve(domain, 1)).toBe('[]');
    }
  });

  test('an element of a list domain that has no value can be the root', () => {
    expect(run('Solve(x == 2, Element(x, [1, a]))')).toBe(
      '[If(Element(2, [1,a]), 2)]'
    );
    expect(run('Solve(x == 1, Element(x, [1, a]))')).toBe('[1]');
    expect(run('Solve(x == 2, Element(x, [1, 3]))')).toBe('[]');
    expect(run('const a = 2\nSolve(x == 2, Element(x, [1, a]))')).toBe('[2]');
    expect(run('let L = [1, a]\nlet r = Solve(x == 2, Element(x, L))\nr')).toBe(
      '[If(Element(2, [1,a]), 2)]'
    );
  });

  test('a root with a parameter can be an element of a list of numbers', () => {
    const engine = new ComputeEngine();
    engine.declare('c', 'integer');
    expect(
      engine
        .box(['Solve', ['Equal', 'x', 'c'], ['Element', 'x', ['List', 1, 3]]])
        .evaluate()
        .toString()
    ).toBe('[If(Element(c, [1,3]), c)]');
  });

  test('an assumption on the bound decides the membership', () => {
    const engine = new ComputeEngine();
    engine.assume(engine.box(['Greater', 'a', 3]));
    expect(
      engine
        .box([
          'Solve',
          ['Equal', ['Square', 'u'], 4],
          ['Element', 'u', ['Interval', 0, 'a']],
        ])
        .evaluate()
        .toString()
    ).toBe('[2]');
  });

  test('an interval that starts at +∞ or ends at -∞ has no root', () => {
    expect(run('Solve(x == 2, Element(x, Interval(oo, a)))')).toBe('[]');
    expect(run('Solve(x == 2, Element(x, Interval(a, -oo)))')).toBe('[]');
    expect(run('Solve(x == 2, Element(x, Interval(a, oo)))')).toBe(
      '[If(a <= 2, 2)]'
    );
  });

  test('a value outside the source of a filter is not a root', () => {
    const solve = (equation: string) =>
      run(`Solve(${equation}, Element(x, filter(1..10, i => i > a)))`);
    expect(solve('2x == 5')).toBe('[]');
    expect(solve('x == 3')).toBe(
      '[If(Element(3, Filter(1..10, (i) => a < i)), 3)]'
    );
  });

  test('a range with no step can count down, so each root is kept', () => {
    // Range(0, a) holds -2 when a <= -2: [...Range(0, -3)] is [0, -1, -2, -3].
    const solve = (domain: MathJsonExpression) =>
      ce
        .box(['Solve', ['Equal', ['Square', 'u'], 4], ['Element', 'u', domain]])
        .evaluate()
        .toString();
    expect(solve(['Range', 0, 'a'])).toBe(
      '[If(Element(2, Range(0, a)), 2),If(Element(-2, Range(0, a)), -2)]'
    );
    expect(ce.box(['Element', -2, ['Range', 0, 'a']]).evaluate().operator).toBe(
      'Element'
    );
    expect(ce.box(['Element', -2, ['Range', 0, -3]]).evaluate().json).toBe(
      'True'
    );
  });

  test('a range with no step that counts down is decomposed with swapped bounds', () => {
    const engine = new ComputeEngine();
    engine.pushScope();
    expect(engine.assume(engine.box(['Element', 'x', ['Range', 0, -3]]))).toBe(
      'ok'
    );
    expect(engine.box(['LessEqual', 'x', 0]).evaluate().json).toBe('True');
    expect(engine.box(['GreaterEqual', 'x', -3]).evaluate().json).toBe('True');
    engine.assume(engine.box(['Less', 'b', -3]));
    expect(engine.box(['Element', 2, ['Range', 0, 'b']]).evaluate().json).toBe(
      'False'
    );
    engine.popScope();
  });

  test('a range with no step and a free end gives no bound, unless its direction is known', () => {
    const engine = new ComputeEngine();
    engine.assume(engine.box(['Element', 'x', ['Range', 1, 'n']]));
    expect(engine.box(['GreaterEqual', 'x', 1]).evaluate().json).not.toBe(
      'True'
    );
    engine.assume(engine.box(['GreaterEqual', 'm', 1]));
    engine.assume(engine.box(['Element', 'y', ['Range', 1, 'm']]));
    expect(engine.box(['GreaterEqual', 'y', 1]).evaluate().json).toBe('True');
    engine.assume(engine.box(['Element', 'z', ['Range', 1, 'p', 1]]));
    expect(engine.box(['GreaterEqual', 'z', 1]).evaluate().json).toBe('True');
    // `q <= 0` decides that Range(0, q) counts down, also when `q = 0`
    engine.assume(engine.box(['LessEqual', 'q', 0]));
    engine.assume(engine.box(['Element', 'w', ['Range', 0, 'q']]));
    expect(engine.box(['LessEqual', 'w', 0]).evaluate().json).toBe('True');
    expect(engine.box(['Element', 2, ['Range', 0, 'q']]).evaluate().json).toBe(
      'False'
    );
    expect(
      engine
        .box([
          'Solve',
          ['Equal', ['Square', 'u'], 4],
          ['Element', 'u', ['Range', 0, 'q']],
        ])
        .evaluate()
        .toString()
    ).toBe('[If(Element(-2, Range(0, q)), -2)]');
  });

  test('an integer between the bounds of a range that starts at a non-integer is not decided an element', () => {
    // Range(0.5, 2.5) and Range(2.5, 0.5) hold 0.5, 1.5 and 2.5.
    const engine = new ComputeEngine();
    engine.declare('k', 'integer');
    engine.assume(engine.box(['LessEqual', 1, 'k']));
    engine.assume(engine.box(['LessEqual', 'k', 2]));
    for (const range of [
      ['Range', 0.5, 2.5],
      ['Range', 2.5, 0.5],
    ] as MathJsonExpression[])
      expect(engine.box(['Element', 'k', range]).evaluate().json).not.toBe(
        'True'
      );
    expect(engine.box(['Element', 'k', ['Range', 0, 3]]).evaluate().json).toBe(
      'True'
    );
    expect(engine.box(['Element', 'k', ['Range', 3, 0]]).evaluate().json).toBe(
      'True'
    );
  });
});
