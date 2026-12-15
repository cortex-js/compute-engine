import { engine as ce } from '../../utils';
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

/**
 * Verified (independent bigint) reference values used below:
 *   2^(3^20) mod 100                = 52
 *   3^1000000 mod 7                 = 4
 *   100! mod 101 (Wilson)           = 100
 *   Mod(2^(3^20), -100) [floored]   = -48
 *   6n ≡ 4 (mod 7)  ⇒ n ≡ 3 (mod 7)
 *   4x ≡ 2 (mod 6)  ⇒ x ≡ 2 (mod 3)
 *   2x ≡ 1 (mod 4)  ⇒ no solution
 *   CRT x≡2(3), x≡3(5), x≡2(7)      ⇒ x ≡ 23 (mod 105)
 *   CRT x≡1(4), x≡2(8)             ⇒ inconsistent
 */

/** The single free parameter of a solved family (the fresh `t`, not `x`). */
/** `expr` with its parameter `ArbitraryInteger(1)` replaced by `k`. */
function atParameter(expr, k: number) {
  return (
    expr.replace(
      { match: ce.box(['ArbitraryInteger', 1]), replace: ce.number(k) },
      { recursive: true }
    ) ?? expr
  );
}

describe('Mod — modular reduction of large integers', () => {
  test('2^(3^20) mod 100', () => {
    expect(ce.parse('2^{3^{20}} \\pmod{100}').evaluate().json).toEqual(52);
  });

  test('3^1000000 mod 7', () => {
    expect(ce.box(['Mod', ['Power', 3, 1000000], 7]).evaluate().json).toEqual(
      4
    );
  });

  test('a large Add combination of huge symbolic powers', () => {
    // 2^(3^20) + 3^(3^20) mod 100 = 52 + 3 = 55
    const N = ['Power', 3, 20];
    const e = ce.box(['Mod', ['Add', ['Power', 2, N], ['Power', 3, N]], 100]);
    expect(e.evaluate().json).toEqual(55);
  });

  test('3·2^(3^20) mod 100', () => {
    // Independent bigint: 2^(3^20) mod 100 = 52, 3·52 mod 100 = 56.
    // The huge exact power must stay symbolic in the Multiply (digit-budget
    // guard) so `reduceModulo` can walk it, rather than overflowing bigint.
    const N = ['Power', 3, 20];
    expect(
      ce.box(['Mod', ['Multiply', 3, ['Power', 2, N]], 100]).evaluate().json
    ).toEqual(56);
  });

  test('(2^(3^20) − 7) mod 100', () => {
    // Independent bigint: (52 − 7) mod 100 = 45.
    const N = ['Power', 3, 20];
    expect(
      ce.box(['Mod', ['Subtract', ['Power', 2, N], 7], 100]).evaluate().json
    ).toEqual(45);
  });

  test('huge Multiply stays symbolic and does not throw', () => {
    // `Multiply(3, 2^(3^20))` must not materialize the multi-million-digit
    // power into the coefficient (would throw `Maximum BigInt size exceeded`).
    const N = ['Power', 3, 20];
    const e = ce.box(['Multiply', 3, ['Power', 2, N]]);
    let evaluated;
    expect(() => {
      evaluated = e.evaluate();
    }).not.toThrow();
    expect(evaluated.operator).toEqual('Multiply');
  });

  test('Negate of a huge symbolic power (floored)', () => {
    // -(2^(3^20)) mod 100 = -52 floored to [0,100) = 48
    const N = ['Power', 3, 20];
    expect(
      ce.box(['Mod', ['Negate', ['Power', 2, N]], 100]).evaluate().json
    ).toEqual(48);
  });

  test('negative divisor keeps floored sign convention', () => {
    expect(
      ce.box(['Mod', ['Power', 2, ['Power', 3, 20]], -100]).evaluate().json
    ).toEqual(-48);
  });

  test('Factorial: 100! mod 101 (Wilson)', () => {
    expect(ce.box(['Mod', ['Factorial', 100], 101]).evaluate().json).toEqual(
      100
    );
  });

  test('Factorial: n! mod m with n ≥ m is 0', () => {
    expect(ce.box(['Mod', ['Factorial', 2026], 3]).evaluate().json).toEqual(0);
  });

  test('plain integer Mod still works', () => {
    expect(ce.box(['Mod', 17, 5]).evaluate().json).toEqual(2);
    expect(ce.box(['Mod', -811, 24]).evaluate().json).toEqual(5);
  });

  test('rational Mod still works', () => {
    expect(
      ce.box(['Mod', ['Rational', 1, 2], ['Rational', 1, 3]]).evaluate().json
    ).toEqual(['Rational', 1, 6]);
  });
});

describe('Congruent — modular congruence of large integers', () => {
  test('true congruence', () => {
    expect(
      ce.parse('2^{3^{20}} \\equiv 52 \\pmod{100}').evaluate().symbol
    ).toEqual('True');
  });

  test('false congruence', () => {
    expect(
      ce.parse('2^{3^{20}} \\equiv 53 \\pmod{100}').evaluate().symbol
    ).toEqual('False');
  });

  // CE-1976: under `.N()` the float of `2^(3^20)` threw an internal error
  // ("Invalid string length"), and the float of `2^2000`, rounded to the
  // working precision, gave the residue of the rounded value. The pure
  // operands are read exactly, as `.evaluate()` reads them.
  test('N() reads a pure operand exactly', () => {
    const big = ['Power', 2, ['Power', 3, 20]];
    expect(ce.box(['Congruent', big, 52, 100]).N().symbol).toEqual('True');
    expect(ce.box(['Congruent', big, 2, 7]).N().symbol).toEqual('False');
    // 2^2000 mod 7 = 4 (2^3 ≡ 1 and 2000 ≡ 2 mod 3)
    expect(ce.box(['Congruent', ['Power', 2, 2000], 4, 7]).N().symbol).toEqual(
      'True'
    );
    expect(ce.box(['Congruent', ['Power', 2, 2000], 3, 7]).N().symbol).toEqual(
      'False'
    );
  });

  test('N() of a pure operand that is not an integer stays unevaluated', () => {
    // The float of 10^20 + 1/3 at 21 digits is the integer 10^20
    const e = ce.box([
      'Congruent',
      ['Add', ['Power', 10, 20], ['Rational', 1, 3]],
      ['Power', 10, 20],
      7,
    ]);
    expect(e.N().symbol).not.toEqual('True');
  });

  test('N() does not read an operand again after a sibling assigns it', () => {
    const engine = new ComputeEngine();
    engine.declare('x', { type: 'integer', value: 0 });
    const e = engine.box([
      'Congruent',
      'x',
      ['Block', ['Assign', 'x', 1], 1],
      7,
    ]);
    expect(e.N().symbol).toEqual('False');
  });

  test('N() reads the value of a user function that shadows Power', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'function Power(x, y) { x + y }\nN(Congruent(Power(2, 3), 5, 7))'
    );
    expect(r.value.toString()).toEqual('"True"');
  });

  test('a float with more digits than the precision stays unevaluated', () => {
    const f = ce.box(['Power', 2, 2000]).N();
    expect(ce.box(['Congruent', f, 4, 7]).evaluate().operator).toEqual(
      'Congruent'
    );
    const h = ce.box(['Power', 2, ['Power', 3, 20]]).N();
    expect(ce.box(['Congruent', h, 2, 7]).evaluate().operator).toEqual(
      'Congruent'
    );
    // Under `.N()`, the float as written is not reduced by the modular walker
    expect(ce.box(['Congruent', f, 4, 7]).N().operator).toEqual('Congruent');
    expect(ce.box(['Congruent', h, 2, 7]).N().operator).toEqual('Congruent');
    expect(
      ce.box(['Congruent', ['Multiply', f, 3], 5, 7]).N().operator
    ).toEqual('Congruent');
  });

  test('symbolic lhs stays symbolic', () => {
    const e = ce.box(['Congruent', ['Add', ['Multiply', 6, 'k1'], 1], 4, 7]);
    expect(e.evaluate().operator).toEqual('Congruent');
  });

  test('symbolic modulus stays symbolic', () => {
    const e = ce.box(['Congruent', 2, 5, 'mSym']);
    expect(e.evaluate().operator).toEqual('Congruent');
  });
});

describe('ModularInverse', () => {
  test('3 mod 7 → 5', () => {
    expect(ce.box(['ModularInverse', 3, 7]).evaluate().json).toEqual(5);
  });

  test('non-coprime stays symbolic', () => {
    expect(ce.box(['ModularInverse', 4, 8]).evaluate().operator).toEqual(
      'ModularInverse'
    );
  });

  test('negative a', () => {
    // -3 ≡ 4 (mod 7); 4·2 = 8 ≡ 1 (mod 7)
    expect(ce.box(['ModularInverse', -3, 7]).evaluate().json).toEqual(2);
  });

  test('modulus 1 → 0', () => {
    expect(ce.box(['ModularInverse', 5, 1]).evaluate().json).toEqual(0);
  });
});

describe('Solving linear congruences', () => {
  test('6n ≡ 4 (mod 7): one parametric root, verified by substitution', () => {
    const cong = ce.parse('6n \\equiv 4 \\pmod 7');
    const roots = cong.solve('n') as any[];
    expect(Array.isArray(roots)).toBe(true);
    expect(roots.length).toBe(1);

    const root = roots[0];
    for (const tv of [0, 1, -1]) {
      const nVal = atParameter(root, tv);
      const check = ce
        .box(['Congruent', ['Multiply', 6, nVal], 4, 7])
        .evaluate();
      expect(check.symbol).toEqual('True');
    }
  });

  test('2x ≡ 1 (mod 4): no solution', () => {
    const roots = ce
      .box(['Congruent', ['Multiply', 2, 'x2'], 1, 4])
      .solve('x2');
    expect(roots).toEqual([]);
  });

  test('4x ≡ 2 (mod 6): family with step 3, verified by substitution', () => {
    const cong = ce.box(['Congruent', ['Multiply', 4, 'x3'], 2, 6]);
    const roots = cong.solve('x3') as any[];
    expect(roots.length).toBe(1);
    const root = roots[0];
    for (const tv of [0, 1, -1, 2]) {
      const xVal = atParameter(root, tv);
      const check = ce
        .box(['Congruent', ['Multiply', 4, xVal], 2, 6])
        .evaluate();
      expect(check.symbol).toEqual('True');
    }
  });

  test('Solve operator form yields the family', () => {
    const cong = ce.box(['Congruent', ['Multiply', 6, 'x4'], 4, 7]);
    const result = ce.box(['Solve', cong, 'x4']).evaluate();
    expect(result.operator).toEqual('List');
    expect(result.nops).toBe(1);
  });
});

describe('Solving systems of congruences (CRT)', () => {
  test('x≡2(3), x≡3(5), x≡2(7) → 23 + 105t', () => {
    const s1 = ce.box(['Congruent', 'x5', 2, 3]);
    const s2 = ce.box(['Congruent', 'x5', 3, 5]);
    const s3 = ce.box(['Congruent', 'x5', 2, 7]);
    const sol = ce.box(['And', s1, s2, s3]).solve('x5');
    expect(sol && !Array.isArray(sol)).toBe(true);

    const root = (sol as Record<string, any>)['x5'];
    for (const tv of [0, 1]) {
      const xVal = atParameter(root, tv);
      for (const [r, m] of [
        [2, 3],
        [3, 5],
        [2, 7],
      ]) {
        const check = ce.box(['Congruent', xVal, r, m]).evaluate();
        expect(check.symbol).toEqual('True');
      }
    }
  });

  test('inconsistent system x≡1(4), x≡2(8) → no solution', () => {
    const i1 = ce.box(['Congruent', 'x6', 1, 4]);
    const i2 = ce.box(['Congruent', 'x6', 2, 8]);
    expect(ce.box(['And', i1, i2]).solve('x6')).toEqual([]);
  });

  test('consistent non-coprime system x≡2(4), x≡6(8) → 6 + 8t', () => {
    const c1 = ce.box(['Congruent', 'x7', 2, 4]);
    const c2 = ce.box(['Congruent', 'x7', 6, 8]);
    const sol = ce.box(['And', c1, c2]).solve('x7');
    expect(sol && !Array.isArray(sol)).toBe(true);
    const root = (sol as Record<string, any>)['x7'];
    for (const tv of [0, 1, -1]) {
      const xVal = atParameter(root, tv);
      for (const [r, m] of [
        [2, 4],
        [6, 8],
      ]) {
        const check = ce.box(['Congruent', xVal, r, m]).evaluate();
        expect(check.symbol).toEqual('True');
      }
    }
  });
});

describe('Mod — non-integer modulus stays out of the ℤ/mℤ fast path', () => {
  // `toBigint` rounds a non-integer (2.5 → 3n), so the modular-reduction
  // fast path must be gated on BOTH operands being integers: without the
  // `b.isInteger` gate, `Mod(5, 2.5)` reduced mod 3 and returned 2.
  test('float modulus uses the float lane', () => {
    expect(ce.box(['Mod', 5, 2.5]).evaluate().re).toBeCloseTo(0, 10);
    expect(ce.box(['Mod', -5, 2.5]).evaluate().re).toBeCloseTo(0, 10);
    expect(ce.box(['Mod', 5.5, 2.5]).evaluate().re).toBeCloseTo(0.5, 10);
    expect(ce.box(['Mod', 7, 2.5]).evaluate().re).toBeCloseTo(2, 10);
  });
});

describe('Mod — exact radical literal operands', () => {
  // The evaluation of an operand folds `√2·10³⁰` into one exact literal
  // (a rational times a radical) before the handler sees it. Such a pair of
  // literals is neither rational (the integer and rational fast paths
  // decline) nor a constant expression (`exactConstantModulo()` declines
  // two literals), so it fell to the float lane, which rounds the dividend
  // to the working precision before it reduces: `Mod(√2·10³⁰, 7)` was the
  // exact integer `5`. The floor of the exact quotient now decides `k`, and
  // the result is the exact `a − m·k`.
  // Reference values (30-digit computation):
  //   √2·10³⁰ mod 7 = 0.698078569671875376948…
  //   (3√5/2) mod (1/3) = 0.0207686329163512112804…
  test('a large radical dividend is reduced exactly', () => {
    const e = ce.parse('\\operatorname{Mod}(\\sqrt{2}\\cdot 10^{30}, 7)');
    expect(e.evaluate().json).toEqual([
      'Add',
      { num: '-1414213562373095048801688724209' },
      ['Multiply', { num: '1e+30' }, ['Sqrt', 2]],
    ]);
    expect(e.N().re).toBeCloseTo(0.698078569671875376948, 14);
  });

  test('a literal dividend that is already folded, under .N()', () => {
    const lit = ce.parse('\\sqrt{2}\\cdot 10^{30}').evaluate();
    expect(ce.box(['Mod', lit, 7]).N().re).toBeCloseTo(
      0.698078569671875376948,
      14
    );
  });

  test('the fractional part of √2 is the exact √2 − 1', () => {
    expect(ce.box(['Mod', ['Sqrt', 2], 1]).evaluate().json).toEqual([
      'Add',
      -1,
      ['Sqrt', 2],
    ]);
    expect(ce.box(['Mod', ['Negate', ['Sqrt', 2]], 1]).evaluate().json).toEqual(
      ['Add', 2, ['Negate', ['Sqrt', 2]]]
    );
  });

  test('the sign of the result follows the divisor', () => {
    expect(ce.box(['Mod', ['Sqrt', 2], -1]).evaluate().json).toEqual([
      'Add',
      -2,
      ['Sqrt', 2],
    ]);
  });

  test('a radical divisor', () => {
    expect(ce.box(['Mod', 7, ['Sqrt', 2]]).evaluate().json).toEqual([
      'Add',
      7,
      ['Multiply', -4, ['Sqrt', 2]],
    ]);
    expect(ce.box(['Mod', ['Sqrt', 8], ['Sqrt', 2]]).evaluate().json).toBe(0);
    expect(ce.box(['Mod', ['Sqrt', 2], ['Sqrt', 3]]).evaluate().json).toEqual([
      'Sqrt',
      2,
    ]);
  });

  test('a rational times a radical, with a rational modulus', () => {
    const e = ce.parse(
      '\\operatorname{Mod}(\\frac{3\\sqrt{5}}{2}, \\frac{1}{3})'
    );
    expect(e.evaluate().N().re).toBeCloseTo(0.0207686329163512112804, 14);
    expect(e.N().re).toBeCloseTo(0.0207686329163512112804, 14);
  });

  test('rational and float operands are unchanged', () => {
    expect(
      ce.box(['Mod', ['Rational', 1, 2], ['Rational', 1, 3]]).evaluate().json
    ).toEqual(['Rational', 1, 6]);
    expect(ce.box(['Mod', 7.5, 2]).evaluate().json).toBe(1.5);
    expect(ce.box(['Mod', -7, 3]).evaluate().json).toBe(2);
  });
});

// `Remainder(a, m) = a − m·k`, with `k` the quotient `a/m` rounded to the
// nearest integer, a tie toward +∞. It jumps where `a/m` is a half-integer,
// so exact operands are read exactly, as `Mod` reads them: the float lanes
// rounded `a/m` to the working precision first, and `Remainder(1/2 − 10⁻³⁰,
// 1)` was `−0.5`. The references are exact fractions (Python `fractions`)
// and mpmath at 60 digits.
describe('Remainder — exact operands are read exactly', () => {
  const nearHalf = ['Subtract', ['Rational', 1, 2], ['Power', 10, -30]];
  const engines = (): [string, ComputeEngine][] => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    const digits21 = new ComputeEngine();
    digits21.precision = 21;
    return [
      ['machine', machine],
      ['21 digits', digits21],
    ];
  };

  test.each(engines())('evaluate() gives the exact remainder (%s)', (_, ce) => {
    const evaluate = (json: unknown) => ce.box(json as any).evaluate();
    expect(
      evaluate(['Remainder', nearHalf, 1]).isSame(evaluate(nearHalf))
    ).toBe(true);
    expect(evaluate(['Remainder', ['Rational', 1, 2], 1]).json).toEqual([
      'Rational',
      -1,
      2,
    ]);
    expect(evaluate(['Remainder', ['Rational', -1, 2], 1]).json).toEqual([
      'Rational',
      -1,
      2,
    ]);
    expect(
      evaluate(['Remainder', ['Rational', 7, 2], ['Rational', 3, 2]]).json
    ).toEqual(['Rational', 1, 2]);
    // 10²⁵ + 1 is beyond a double and beyond 21 digits.
    expect(evaluate(['Remainder', ['Add', ['Power', 10, 25], 1], 7]).json).toBe(
      -3
    );
    // An integer dividend too large to form is reduced in ℤ/7ℤ.
    expect(
      evaluate(['Remainder', ['Power', 2, ['Power', 3, 20]], 7]).json
    ).toBe(1);
    expect(evaluate(['Remainder', ['Sqrt', 2], 1]).toString()).toBe(
      '-1 + sqrt(2)'
    );
  });

  test('.N() approximates the exact remainder', () => {
    const [[, machine], [, digits21]] = engines();
    // The double and the 21-digit value of 1/2 − 10⁻³⁰ are both 0.5.
    expect(machine.box(['Remainder', nearHalf, 1]).N().re).toBe(0.5);
    expect(digits21.box(['Remainder', nearHalf, 1]).N().toString()).toBe('0.5');
    // mpmath: π·10³⁰ − 3141592653589793238462643383280.
    expect(
      digits21
        .box(['Remainder', ['Multiply', 'Pi', ['Power', 10, 30]], 1])
        .N()
        .toString()
    ).toBe('-0.497115802830600624894');
    expect(
      digits21.box(['Remainder', ['Power', 2, ['Power', 3, 20]], 7]).N().re
    ).toBe(1);
    // Built last: constructing an engine sets the precision of the big
    // decimals for the engines built before it.
    const digits50 = new ComputeEngine();
    digits50.precision = 50;
    expect(digits50.box(['Remainder', nearHalf, 1]).N().toString()).toBe(
      '0.499999999999999999999999999999'
    );
  });

  test.each(engines())(
    'a float operand keeps the float route (%s)',
    (_, ce) => {
      for (const [a, b, want] of [
        [5.5, 2, -0.5],
        [0.5, 1, -0.5],
        [-5.5, 2, 0.5],
      ]) {
        const e = ce.box(['Remainder', a, b]);
        expect(e.evaluate().re).toBe(want);
        expect(e.N().re).toBe(want);
        expect(e.evaluate().isExact).toBe(false);
      }
    }
  );

  test('the compiled kernel works on doubles', () => {
    const fn = compile(ce.box(['Remainder', 'a', 'b']))!;
    const run = (a: number, b: number) => fn.run!({ a, b }) as number;
    // Operands that are doubles: the compiled kernel matches `.N()`.
    for (const [a, b] of [
      [5.5, 2],
      [-5, 2],
      [3.5, 1.5],
      [-0.5, 1],
    ]) {
      expect(run(a, b)).toBe(ce.box(['Remainder', a, b]).N().re);
    }
    // It cannot match the exact remainder of 1/2 − 10⁻³⁰, as the compiled
    // `Floor` cannot match an exact operand near an integer: the argument
    // reaches it as the double 0.5, a tie, whose remainder is −0.5.
    expect(run(0.5 - 1e-30, 1)).toBe(-0.5);
  });
});
