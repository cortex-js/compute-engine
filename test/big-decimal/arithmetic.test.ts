import { BigDecimal } from '../../src/big-decimal';

// Helper to check internal representation
function rep(d: BigDecimal): { sig: bigint; exp: number } {
  return { sig: d.significand, exp: d.exponent };
}

// ================================================================
// neg()
// ================================================================

describe('neg()', () => {
  test('positive to negative', () => {
    const d = new BigDecimal('5').neg();
    expect(d.significand).toBe(-5n);
    expect(d.exponent).toBe(0);
  });

  test('negative to positive', () => {
    const d = new BigDecimal('-3.14').neg();
    expect(d.significand).toBe(314n);
    expect(d.exponent).toBe(-2);
  });

  test('zero stays zero', () => {
    const d = new BigDecimal('0').neg();
    expect(d.isZero()).toBe(true);
    expect(d.significand).toBe(0n);
  });

  test('NaN stays NaN', () => {
    expect(new BigDecimal(NaN).neg().isNaN()).toBe(true);
  });

  test('Infinity negation', () => {
    const d = new BigDecimal(Infinity).neg();
    expect(d.significand).toBe(-1n);
    expect(d.exponent).toBe(Infinity);

    const d2 = new BigDecimal(-Infinity).neg();
    expect(d2.significand).toBe(1n);
    expect(d2.exponent).toBe(Infinity);
  });

  test('double negation', () => {
    const d = new BigDecimal('42.5').neg().neg();
    expect(d.eq(new BigDecimal('42.5'))).toBe(true);
  });
});

// ================================================================
// abs()
// ================================================================

describe('abs()', () => {
  test('negative to positive', () => {
    const d = new BigDecimal('-5').abs();
    expect(d.significand).toBe(5n);
    expect(d.exponent).toBe(0);
  });

  test('positive stays positive', () => {
    const original = new BigDecimal('5');
    const d = original.abs();
    expect(d).toBe(original); // should return same object
  });

  test('zero stays zero', () => {
    const original = new BigDecimal('0');
    const d = original.abs();
    expect(d).toBe(original); // 0n >= 0n is true, returns this
    expect(d.isZero()).toBe(true);
  });

  test('NaN stays NaN', () => {
    expect(new BigDecimal(NaN).abs().isNaN()).toBe(true);
  });

  test('negative Infinity becomes positive Infinity', () => {
    const d = new BigDecimal(-Infinity).abs();
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('positive Infinity stays', () => {
    const d = new BigDecimal(Infinity).abs();
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('negative decimal', () => {
    const d = new BigDecimal('-3.14').abs();
    expect(d.significand).toBe(314n);
    expect(d.exponent).toBe(-2);
  });
});

// ================================================================
// add()
// ================================================================

describe('add()', () => {
  test('simple addition', () => {
    const result = new BigDecimal('2').add(new BigDecimal('3'));
    expect(result.eq(new BigDecimal('5'))).toBe(true);
  });

  test('different exponents (100 + 0.001)', () => {
    const result = new BigDecimal('100').add(new BigDecimal('0.001'));
    expect(result.toString()).toBe('100.001');
  });

  test('negative + positive', () => {
    const result = new BigDecimal('-3').add(new BigDecimal('5'));
    expect(result.eq(new BigDecimal('2'))).toBe(true);
  });

  test('positive + negative', () => {
    const result = new BigDecimal('5').add(new BigDecimal('-3'));
    expect(result.eq(new BigDecimal('2'))).toBe(true);
  });

  test('negative + negative', () => {
    const result = new BigDecimal('-3').add(new BigDecimal('-7'));
    expect(result.eq(new BigDecimal('-10'))).toBe(true);
  });

  test('adding zero', () => {
    const a = new BigDecimal('42');
    const result = a.add(new BigDecimal('0'));
    expect(result.eq(a)).toBe(true);
  });

  test('zero + zero', () => {
    const result = new BigDecimal('0').add(new BigDecimal('0'));
    expect(result.isZero()).toBe(true);
  });

  test('decimal addition (0.1 + 0.2)', () => {
    const result = new BigDecimal('0.1').add(new BigDecimal('0.2'));
    expect(result.eq(new BigDecimal('0.3'))).toBe(true);
  });

  test('NaN propagation', () => {
    expect(new BigDecimal(NaN).add(new BigDecimal('1')).isNaN()).toBe(true);
    expect(new BigDecimal('1').add(new BigDecimal(NaN)).isNaN()).toBe(true);
  });

  test('Infinity + finite → Infinity', () => {
    const result = new BigDecimal(Infinity).add(new BigDecimal('1'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('finite + Infinity → Infinity', () => {
    const result = new BigDecimal('1').add(new BigDecimal(Infinity));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('-Infinity + finite → -Infinity', () => {
    const result = new BigDecimal(-Infinity).add(new BigDecimal('1'));
    expect(result.toNumber()).toBe(-Infinity);
  });

  test('Infinity + (-Infinity) → NaN', () => {
    const result = new BigDecimal(Infinity).add(new BigDecimal(-Infinity));
    expect(result.isNaN()).toBe(true);
  });

  test('-Infinity + Infinity → NaN', () => {
    const result = new BigDecimal(-Infinity).add(new BigDecimal(Infinity));
    expect(result.isNaN()).toBe(true);
  });

  test('Infinity + Infinity → Infinity', () => {
    const result = new BigDecimal(Infinity).add(new BigDecimal(Infinity));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('large + small', () => {
    const result = new BigDecimal('1e20').add(new BigDecimal('1e-20'));
    // Exact — no precision loss. adjustedExp = 20, which is the borderline (plain decimal).
    expect(result.toString()).toBe('100000000000000000000.00000000000000000001');
  });
});

describe('add() and sub() with a large exponent gap', () => {
  test('a zero operand returns the other operand', () => {
    const big = new BigDecimal('1e100000000');
    expect(rep(big.add(BigDecimal.ZERO))).toEqual(rep(big));
    expect(rep(BigDecimal.ZERO.add(big))).toEqual(rep(big));
    expect(rep(big.sub(BigDecimal.ZERO))).toEqual(rep(big));
    expect(rep(BigDecimal.ZERO.sub(big))).toEqual(rep(big.neg()));
  });

  test('add() and sub() are exact up to a gap of a million digits', () => {
    const a = new BigDecimal('1e20000');
    expect(a.add(1).sub(a).toString()).toBe('1');
    const x = new BigDecimal('-1' + '0'.repeat(20000) + '.5');
    expect(x.floor().add(a).toString()).toBe('-1');
    expect(x.ceil().add(a).toString()).toBe('0');
  });

  test('addBounded() past the gap limit rounds as the exact sum', () => {
    // Exact sums would have 10⁹ digits: more than a bigint can hold.
    const a = new BigDecimal('1e1000000000');
    expect(rep(a.addBounded(1).toPrecision(50))).toEqual(rep(a));
    expect(rep(a.subBounded(1).toPrecision(50))).toEqual(rep(a));
    expect(rep(new BigDecimal(1).subBounded(a).toPrecision(50))).toEqual(
      rep(a.neg())
    );
    // 10²⁰⁰⁰⁰ − 10⁻⁵ is strictly between 10²⁰⁰⁰⁰ − 10¹⁰⁰⁰¹ and 10²⁰⁰⁰⁰.
    const top = new BigDecimal('1e20000');
    const b = top.subBounded(new BigDecimal('1e-5'));
    expect(b.lt(top)).toBe(true);
    expect(b.gt(top.sub(new BigDecimal('1e10001')))).toBe(true);
    expect(rep(b.toPrecision(50))).toEqual(rep(top));
  });

  test('addBounded() within the gap limit is exact', () => {
    const a = new BigDecimal('1e5000');
    expect(a.addBounded(1).subBounded(a).toString()).toBe('1');
  });

  test('mulBounded() is mul() up to twice the precision plus 20 digits', () => {
    const saved = BigDecimal.precision;
    BigDecimal.precision = 21;
    try {
      // 27 + 27 digits: the exact product has 54 digits, under the bound
      // of 62, so it is kept whole.
      const a = new BigDecimal('0.123456789012345678901234567');
      const b = new BigDecimal('0.987654321098765432109876543');
      expect(rep(a.mulBounded(b))).toEqual(rep(a.mul(b)));
      // 40 + 40 digits: the exact product has 79 or 80 digits, rounded to 62.
      const c = new BigDecimal('0.' + '7'.repeat(40));
      const p = c.mulBounded(c);
      expect(p.significand.toString().length).toBeLessThanOrEqual(62);
      expect(rep(p)).toEqual(rep(c.mul(c).toPrecision(62)));
    } finally {
      BigDecimal.precision = saved;
    }
  });

  test('mulBounded() keeps a squaring loop at a bounded size', () => {
    // With mul(), the significand doubles at each step: 2^20 digits.
    const saved = BigDecimal.precision;
    BigDecimal.precision = 50;
    try {
      let x = new BigDecimal('0.123456789');
      for (let i = 0; i < 20; i++) x = x.mulBounded(x);
      expect(x.significand.toString().length).toBeLessThanOrEqual(120);
    } finally {
      BigDecimal.precision = saved;
    }
  });

  test('add() and sub() past a gap of a million digits do not throw', () => {
    // The exact difference 1 − 10^(−155504635359666) needs a significand of
    // 1.5·10¹⁴ digits: it threw "Maximum BigInt size exceeded".
    const one = BigDecimal.ONE;
    const tiny = new BigDecimal('1e-155504635359666');
    const d = one.sub(tiny);
    expect(d.lt(one)).toBe(true);
    expect(rep(d.toPrecision(50))).toEqual(rep(one));
    expect(rep(tiny.sub(one).toPrecision(50))).toEqual(rep(one.neg()));
    expect(one.add(tiny).gt(one)).toBe(true);
    expect(rep(one.add(tiny).toPrecision(50))).toEqual(rep(one));
    expect(one.neg().add(tiny).gt(one.neg())).toBe(true);
    expect(rep(one.neg().sub(tiny).toPrecision(50))).toEqual(rep(one.neg()));
    // The larger operand can be the second one, and very large.
    const huge = new BigDecimal('1e155504635359666');
    expect(rep(one.sub(huge).toPrecision(50))).toEqual(rep(huge.neg()));
    expect(rep(huge.add(one).toPrecision(50))).toEqual(rep(huge));
    expect(huge.add(one).gt(huge)).toBe(true);
    // The bounded sum is short: it does not have the digits of the gap.
    expect(d.significand.toString().length).toBeLessThan(20_000);
  });

  test('add() at a gap just above a million digits rounds as the exact sum', () => {
    const a = new BigDecimal('1e-1000010');
    const s = BigDecimal.ONE.add(a);
    expect(s.gt(BigDecimal.ONE)).toBe(true);
    expect(rep(s.toPrecision(100))).toEqual(rep(BigDecimal.ONE));
    const t = BigDecimal.ONE.sub(new BigDecimal('3e-1000010'));
    expect(t.lt(BigDecimal.ONE)).toBe(true);
    expect(t.toPrecision(30).toString()).toBe('1');
  });
});

describe('a significand with many trailing zeros', () => {
  test('is normalized', () => {
    for (const zeros of [
      0, 1, 8, 9, 10, 17, 18, 19, 35, 36, 37, 100, 1000, 12345,
    ]) {
      const d = new BigDecimal(37n * 10n ** BigInt(zeros));
      expect(rep(d)).toEqual({ sig: 37n, exp: zeros });
    }
    const big = new BigDecimal(10n ** 100000n);
    expect(rep(big)).toEqual({ sig: 1n, exp: 100000 });
    const odd = new BigDecimal((10n ** 3000n + 7n) * 10n ** 4321n);
    expect(odd.exponent).toBe(4321);
    expect(odd.significand).toBe(10n ** 3000n + 7n);
  });
});

// ================================================================
// sub()
// ================================================================

describe('sub()', () => {
  test('simple subtraction', () => {
    const result = new BigDecimal('5').sub(new BigDecimal('3'));
    expect(result.eq(new BigDecimal('2'))).toBe(true);
  });

  test('a - a = 0', () => {
    const a = new BigDecimal('42.5');
    const result = a.sub(new BigDecimal('42.5'));
    expect(result.isZero()).toBe(true);
  });

  test('negative result', () => {
    const result = new BigDecimal('3').sub(new BigDecimal('5'));
    expect(result.eq(new BigDecimal('-2'))).toBe(true);
  });

  test('subtracting negative', () => {
    const result = new BigDecimal('5').sub(new BigDecimal('-3'));
    expect(result.eq(new BigDecimal('8'))).toBe(true);
  });

  test('subtracting zero', () => {
    const result = new BigDecimal('42').sub(new BigDecimal('0'));
    expect(result.eq(new BigDecimal('42'))).toBe(true);
  });

  test('NaN propagation', () => {
    expect(new BigDecimal(NaN).sub(new BigDecimal('1')).isNaN()).toBe(true);
    expect(new BigDecimal('1').sub(new BigDecimal(NaN)).isNaN()).toBe(true);
  });

  test('Infinity - Infinity → NaN', () => {
    const result = new BigDecimal(Infinity).sub(new BigDecimal(Infinity));
    expect(result.isNaN()).toBe(true);
  });

  test('Infinity - finite → Infinity', () => {
    const result = new BigDecimal(Infinity).sub(new BigDecimal('5'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('finite - Infinity → -Infinity', () => {
    const result = new BigDecimal('5').sub(new BigDecimal(Infinity));
    expect(result.toNumber()).toBe(-Infinity);
  });
});

// ================================================================
// mul()
// ================================================================

describe('mul()', () => {
  test('simple multiplication', () => {
    const result = new BigDecimal('3').mul(new BigDecimal('4'));
    expect(result.eq(new BigDecimal('12'))).toBe(true);
  });

  test('decimal * decimal (0.1 * 0.2 = 0.02)', () => {
    const result = new BigDecimal('0.1').mul(new BigDecimal('0.2'));
    expect(result.eq(new BigDecimal('0.02'))).toBe(true);
  });

  test('negative * positive', () => {
    const result = new BigDecimal('-3').mul(new BigDecimal('4'));
    expect(result.eq(new BigDecimal('-12'))).toBe(true);
  });

  test('negative * negative', () => {
    const result = new BigDecimal('-3').mul(new BigDecimal('-4'));
    expect(result.eq(new BigDecimal('12'))).toBe(true);
  });

  test('multiply by zero', () => {
    const result = new BigDecimal('42').mul(new BigDecimal('0'));
    expect(result.isZero()).toBe(true);
  });

  test('multiply by one', () => {
    const result = new BigDecimal('42.5').mul(new BigDecimal('1'));
    expect(result.eq(new BigDecimal('42.5'))).toBe(true);
  });

  test('large multiplication', () => {
    const result = new BigDecimal('1e50').mul(new BigDecimal('1e50'));
    expect(result.eq(new BigDecimal('1e100'))).toBe(true);
  });

  test('NaN propagation', () => {
    expect(new BigDecimal(NaN).mul(new BigDecimal('1')).isNaN()).toBe(true);
    expect(new BigDecimal('1').mul(new BigDecimal(NaN)).isNaN()).toBe(true);
  });

  test('Infinity * finite → Infinity', () => {
    const result = new BigDecimal(Infinity).mul(new BigDecimal('5'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('Infinity * negative → -Infinity', () => {
    const result = new BigDecimal(Infinity).mul(new BigDecimal('-5'));
    expect(result.toNumber()).toBe(-Infinity);
  });

  test('-Infinity * negative → Infinity', () => {
    const result = new BigDecimal(-Infinity).mul(new BigDecimal('-5'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('Infinity * 0 → NaN', () => {
    const result = new BigDecimal(Infinity).mul(new BigDecimal('0'));
    expect(result.isNaN()).toBe(true);
  });

  test('0 * Infinity → NaN', () => {
    const result = new BigDecimal('0').mul(new BigDecimal(Infinity));
    expect(result.isNaN()).toBe(true);
  });

  test('Infinity * Infinity → Infinity', () => {
    const result = new BigDecimal(Infinity).mul(new BigDecimal(Infinity));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('Infinity * -Infinity → -Infinity', () => {
    const result = new BigDecimal(Infinity).mul(new BigDecimal(-Infinity));
    expect(result.toNumber()).toBe(-Infinity);
  });
});

// ================================================================
// _mulToPrecision() — fused multiply-then-round
// ================================================================

describe('_mulToPrecision()', () => {
  let savedPrec: number;
  beforeAll(() => {
    savedPrec = BigDecimal.precision;
  });
  afterAll(() => {
    BigDecimal.precision = savedPrec;
  });

  test('matches mul().toPrecision() on simple values', () => {
    BigDecimal.precision = 50;
    const a = new BigDecimal('1.234567890123456789');
    const b = new BigDecimal('9.876543210987654321');
    const fused = a._mulToPrecision(b, 20);
    const plain = a.mul(b).toPrecision(20);
    expect(fused.significand).toBe(plain.significand);
    expect(fused.exponent).toBe(plain.exponent);
  });

  test('short-circuits when the product already fits in prec digits', () => {
    // 3 * 4 = 12 (two digits) rounded to 20 sig digits is unchanged.
    const r = new BigDecimal('3')._mulToPrecision(new BigDecimal('4'), 20);
    expect(r.eq(new BigDecimal('12'))).toBe(true);
    expect(r.significand).toBe(12n);
  });

  test('handles trailing-zero products byte-identically (2 * 5 = 10)', () => {
    const fused = new BigDecimal('2')._mulToPrecision(new BigDecimal('5'), 10);
    const plain = new BigDecimal('2').mul(new BigDecimal('5')).toPrecision(10);
    expect(fused.significand).toBe(plain.significand);
    expect(fused.exponent).toBe(plain.exponent);
    expect(fused.eq(new BigDecimal('10'))).toBe(true);
  });

  test('accepts a number argument', () => {
    const a = new BigDecimal('1.5');
    expect(a._mulToPrecision(4, 10).eq(a.mul(4).toPrecision(10))).toBe(true);
  });

  test.each([
    ['NaN', new BigDecimal(NaN)],
    ['+Infinity', new BigDecimal(Infinity)],
    ['-Infinity', new BigDecimal(-Infinity)],
    ['zero', new BigDecimal(0)],
  ])('falls back to mul().toPrecision() for %s operand', (_label, special) => {
    const a = new BigDecimal('3.14159');
    const fused = a._mulToPrecision(special, 10);
    const plain = a.mul(special).toPrecision(10);
    // NaN significand is 0n with NaN exponent; compare via toString for parity.
    expect(fused.toString()).toBe(plain.toString());
  });

  test('byte-identical to mul().toPrecision() across a fuzz', () => {
    let s = 0xc0ffee ^ 4242;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
    const digs = (n: number) => {
      let x = '';
      for (let i = 0; i < n; i++) x += ((rnd() * 10) | 0).toString();
      return x;
    };
    const precs = [8, 21, 50, 100, 200];
    let mismatches = 0;
    for (let i = 0; i < 20000; i++) {
      const prec = precs[(rnd() * precs.length) | 0];
      BigDecimal.precision = prec;
      const len = 1 + ((rnd() * 40) | 0);
      const sign = rnd() < 0.5 ? '-' : '';
      // mix normal, trailing-zero-rich (even/mult-of-5), and single-digit operands
      const kind = (rnd() * 3) | 0;
      const mk = () => {
        if (kind === 0)
          return new BigDecimal(
            `${sign}${1 + ((rnd() * 9) | 0)}.${digs(len)}e${((rnd() * 20) | 0) - 10}`
          );
        if (kind === 1)
          return new BigDecimal(
            `${sign}${(1 + ((rnd() * 9) | 0)) * 2}${'0'.repeat((rnd() * 6) | 0)}`
          );
        return new BigDecimal(`${sign}${5 + ((rnd() * 4) | 0)}`);
      };
      const a = mk();
      const b = mk();
      const fused = a._mulToPrecision(b, prec);
      const plain = a.mul(b).toPrecision(prec);
      if (
        fused.significand !== plain.significand ||
        !Object.is(fused.exponent, plain.exponent)
      )
        mismatches++;
    }
    expect(mismatches).toBe(0);
  });
});

// ================================================================
// div()
// ================================================================

describe('div()', () => {
  beforeAll(() => {
    BigDecimal.precision = 50;
  });

  afterAll(() => {
    BigDecimal.precision = 50;
  });

  test('10 / 3 ≈ 3.333...', () => {
    const result = new BigDecimal('10').div(new BigDecimal('3'));
    const s = result.toString();
    // Should start with 3.333...
    expect(s.startsWith('3.3333')).toBe(true);
    // Should have many 3s
    expect(s.replace('.', '').replace(/3/g, '').length).toBeLessThanOrEqual(2);
  });

  test('1 / 4 = 0.25 (exact)', () => {
    const result = new BigDecimal('1').div(new BigDecimal('4'));
    expect(result.sub(new BigDecimal('0.25')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('0 / 5 = 0', () => {
    const result = new BigDecimal('0').div(new BigDecimal('5'));
    expect(result.isZero()).toBe(true);
  });

  test('1 / 0 = Infinity', () => {
    const result = new BigDecimal('1').div(new BigDecimal('0'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('-1 / 0 = -Infinity', () => {
    const result = new BigDecimal('-1').div(new BigDecimal('0'));
    expect(result.toNumber()).toBe(-Infinity);
  });

  test('0 / 0 = NaN', () => {
    const result = new BigDecimal('0').div(new BigDecimal('0'));
    expect(result.isNaN()).toBe(true);
  });

  test('NaN / x = NaN', () => {
    expect(new BigDecimal(NaN).div(new BigDecimal('5')).isNaN()).toBe(true);
  });

  test('x / NaN = NaN', () => {
    expect(new BigDecimal('5').div(new BigDecimal(NaN)).isNaN()).toBe(true);
  });

  test('Inf / finite = Inf', () => {
    const result = new BigDecimal(Infinity).div(new BigDecimal('5'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('Inf / negative finite = -Inf', () => {
    const result = new BigDecimal(Infinity).div(new BigDecimal('-5'));
    expect(result.toNumber()).toBe(-Infinity);
  });

  test('-Inf / positive finite = -Inf', () => {
    const result = new BigDecimal(-Infinity).div(new BigDecimal('5'));
    expect(result.toNumber()).toBe(-Infinity);
  });

  test('-Inf / negative finite = Inf', () => {
    const result = new BigDecimal(-Infinity).div(new BigDecimal('-5'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('finite / Inf = 0', () => {
    const result = new BigDecimal('5').div(new BigDecimal(Infinity));
    expect(result.isZero()).toBe(true);
  });

  test('finite / -Inf = 0', () => {
    const result = new BigDecimal('5').div(new BigDecimal(-Infinity));
    expect(result.isZero()).toBe(true);
  });

  test('Inf / Inf = NaN', () => {
    const result = new BigDecimal(Infinity).div(new BigDecimal(Infinity));
    expect(result.isNaN()).toBe(true);
  });

  test('-6 / 3 = -2', () => {
    const result = new BigDecimal('-6').div(new BigDecimal('3'));
    // Should be very close to -2
    expect(result.sub(new BigDecimal('-2')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('6 / -3 = -2', () => {
    const result = new BigDecimal('6').div(new BigDecimal('-3'));
    expect(result.sub(new BigDecimal('-2')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('-6 / -3 = 2', () => {
    const result = new BigDecimal('-6').div(new BigDecimal('-3'));
    expect(result.sub(new BigDecimal('2')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('100 / 10 = 10', () => {
    const result = new BigDecimal('100').div(new BigDecimal('10'));
    expect(result.sub(new BigDecimal('10')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('high precision division', () => {
    BigDecimal.precision = 100;
    const result = new BigDecimal('1').div(new BigDecimal('7'));
    // 1/7 = 0.142857142857... repeating
    const s = result.toString();
    // Should contain the repeating pattern 142857
    expect(s).toContain('142857142857');
    // Check we have approximately 100 significant digits
    const digits = s.replace('-', '').replace('0.', '').replace(/0+$/, '');
    expect(digits.length).toBeGreaterThanOrEqual(95);
    BigDecimal.precision = 50;
  });

  test('1/3 precision check', () => {
    BigDecimal.precision = 50;
    const result = new BigDecimal('1').div(new BigDecimal('3'));
    const s = result.toString();
    // Should have many 3s after 0.
    const fracPart = s.replace('0.', '');
    // All digits should be 3 (possibly with trailing rounding artifact)
    const threeCount = (fracPart.match(/3/g) || []).length;
    expect(threeCount).toBeGreaterThanOrEqual(45);
  });
});

// ================================================================
// inv()
// ================================================================

describe('inv()', () => {
  beforeAll(() => {
    BigDecimal.precision = 50;
  });

  test('inv of 2 = 0.5', () => {
    const result = new BigDecimal('2').inv();
    expect(result.sub(new BigDecimal('0.5')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('inv of 4 = 0.25', () => {
    const result = new BigDecimal('4').inv();
    expect(result.sub(new BigDecimal('0.25')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('inv of 0 = Infinity', () => {
    expect(new BigDecimal('0').inv().toNumber()).toBe(Infinity);
  });

  test('inv of NaN = NaN', () => {
    expect(new BigDecimal(NaN).inv().isNaN()).toBe(true);
  });

  test('inv of Infinity = 0', () => {
    expect(new BigDecimal(Infinity).inv().isZero()).toBe(true);
  });

  test('inv of negative', () => {
    const result = new BigDecimal('-4').inv();
    expect(result.sub(new BigDecimal('-0.25')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });
});

// ================================================================
// pow()
// ================================================================

describe('pow()', () => {
  beforeAll(() => {
    BigDecimal.precision = 50;
  });

  afterAll(() => {
    BigDecimal.precision = 50;
  });

  test('2^10 = 1024', () => {
    const result = new BigDecimal('2').pow(new BigDecimal('10'));
    expect(result.eq(new BigDecimal('1024'))).toBe(true);
  });

  test('3^0 = 1', () => {
    const result = new BigDecimal('3').pow(new BigDecimal('0'));
    expect(result.eq(new BigDecimal('1'))).toBe(true);
  });

  test('2^-1 = 0.5', () => {
    const result = new BigDecimal('2').pow(new BigDecimal('-1'));
    expect(result.sub(new BigDecimal('0.5')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('2^-2 = 0.25', () => {
    const result = new BigDecimal('2').pow(new BigDecimal('-2'));
    expect(result.sub(new BigDecimal('0.25')).abs().lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('(-3)^3 = -27', () => {
    const result = new BigDecimal('-3').pow(new BigDecimal('3'));
    expect(result.eq(new BigDecimal('-27'))).toBe(true);
  });

  test('(-3)^2 = 9', () => {
    const result = new BigDecimal('-3').pow(new BigDecimal('2'));
    expect(result.eq(new BigDecimal('9'))).toBe(true);
  });

  test('0^5 = 0', () => {
    const result = new BigDecimal('0').pow(new BigDecimal('5'));
    expect(result.isZero()).toBe(true);
  });

  test('0^0 = 1', () => {
    const result = new BigDecimal('0').pow(new BigDecimal('0'));
    expect(result.eq(new BigDecimal('1'))).toBe(true);
  });

  test('1^anything = 1', () => {
    expect(new BigDecimal('1').pow(new BigDecimal('100')).eq(new BigDecimal('1'))).toBe(true);
    expect(new BigDecimal('1').pow(new BigDecimal('0')).eq(new BigDecimal('1'))).toBe(true);
  });

  // REVIEW.md D9: the overflow guard used the significand's digit count
  // (floor(log10)+1) as its log10, overestimating by up to a full order of
  // magnitude. Multiplied by a large exponent it falsely reported overflow.
  test('1^1e16 = 1 (overflow estimate must not over-count log10)', () => {
    expect(new BigDecimal('1').pow(1e16).eq(new BigDecimal('1'))).toBe(true);
  });

  test('a single-digit base with a large exponent does not falsely overflow', () => {
    // 2^1e16 has log10 ≈ 3e15 < 9e15, so it is representable (finite).
    expect(new BigDecimal('2').pow(1e16).isFinite()).toBe(true);
  });

  test('a genuine overflow still returns Infinity', () => {
    // 10^1e16 has exponent 1e16 > 9e15 — beyond the representable range.
    expect(new BigDecimal('10').pow(1e16).isFinite()).toBe(false);
    expect(new BigDecimal('1e100').pow(1e15).isFinite()).toBe(false);
  });

  // The exponent `4e369693099` has more digits than a bigint can hold: the
  // magnitude of the result is decided before the exponent is expanded.
  describe('an integer exponent too large to expand (#739)', () => {
    const huge = new BigDecimal('4.28e369693099');
    const pow = (x: string, n = huge) => new BigDecimal(x).pow(n).toString();

    test('overflows or underflows', () => {
      expect(pow('9')).toBe('Infinity');
      expect(pow('-9')).toBe('Infinity');
      expect(pow('0.5')).toBe('0');
      expect(pow('9', huge.neg())).toBe('0');
      expect(pow('0.5', huge.neg())).toBe('Infinity');
    });

    test('a base of 1, -1, 0 or infinity keeps its value', () => {
      expect(pow('1')).toBe('1');
      expect(pow('-1')).toBe('1');
      expect(pow('-1', huge.neg())).toBe('1');
      expect(pow('0')).toBe('0');
      expect(pow('-Infinity')).toBe('Infinity');
      expect(pow('Infinity', huge.neg())).toBe('0');
    });

    test('a base near 1 is not read as 1', () => {
      const near = '1.' + '0'.repeat(29) + '1';
      expect(pow(near)).toBe('Infinity');
      expect(pow('0.' + '9'.repeat(30))).toBe('0');
      expect(pow(near, new BigDecimal('1e60'))).toBe('Infinity');
      // (1 + 10^-30)^(10^30) is e, to 30 digits
      expect(pow(near, new BigDecimal('1e30'))).toMatch(/^2\.71828182845904523536/);
    });

    test('the parity of an odd exponent is kept', () => {
      const odd = new BigDecimal('1' + '0'.repeat(400) + '1');
      expect(pow('-1', odd)).toBe('-1');
      expect(pow('-9', odd)).toBe('-Infinity');
      expect(pow('-Infinity', odd)).toBe('-Infinity');
    });
  });

  test('x^1 = x', () => {
    const x = new BigDecimal('42.5');
    expect(x.pow(new BigDecimal('1')).eq(x)).toBe(true);
  });

  // REVIEW.md D6 follow-up: the non-integer path computes exp(n·ln(base)).
  // ln() is accurate to `precision` *relative* digits, so its absolute error
  // scales with |ln(base)| and, multiplied by n, becomes the result's
  // relative error: 10^100.5 used to be correct to only ~47 of 50 digits.
  // pow now carries ~log10(|n·ln(base)|) extra working digits.
  test('non-integer exponent with a large result keeps full precision', () => {
    // 10^100.5 = sqrt(10)·10^100 (reference: Python decimal, 60 digits)
    const s = new BigDecimal('10').pow(new BigDecimal('100.5')).toString();
    expect(
      s.startsWith('3.1622776601683793319988935444327185337195551393252')
    ).toBe(true);
    expect(s.endsWith('e+100')).toBe(true);
  });

  test('non-integer exponent with a tiny base does not underflow', () => {
    // (1e-200)^0.5 = 1e-100 — exercises square-root range reduction.
    expect(new BigDecimal('1e-200').pow(new BigDecimal('0.5')).toString()).toBe(
      '1e-100'
    );
  });

  test.each([
    [
      '12.5',
      '-1.5',
      60,
      '0.0226274169979695207808270195873551692571147500060311691708269',
    ],
    [
      '0.00731',
      '7.5',
      40,
      '9.536309271059108715956833088230351691472e-17',
    ],
    [
      '1.000000000000000001',
      '-127.5',
      50,
      '0.99999999999999987250000000000000819187499999999965',
    ],
    [
      '2',
      '0.5000000000000000001',
      40,
      '1.414213562373095048899714538556552797744',
    ],
  ])(
    'power %s^%s at %i digits matches an independent reference',
    (base, n, prec, expected) => {
      // Values rounded from mpmath evaluated at 95 digits.
      const result = new BigDecimal(base).pow(new BigDecimal(n), prec);
      expect(result.toString()).toBe(expected);
    }
  );

  test.each([
    ['1.525224999999997530000000000001e20', 0.5, 3, '12300000000'],
    ['1.525225e20', 0.5, 3, '12400000000'],
    ['1.55002500000000024900000000000001', 0.5, 3, '1.25'],
    ['0.639999999998400000000001e20', -0.5, 2, '1.3e-10'],
    ['0.64e20', -0.5, 2, '1.2e-10'],
    ['0.640000000001600000000001e20', -0.5, 2, '1.2e-10'],
    ['0.25', 1.5, 2, '0.12'],
    ['0.250000000000000001000000000000000001', 1.5, 2, '0.13'],
    ['0.16', -1.5, 4, '15.62'],
  ])(
    'power %s^%s at %i digits rounds on the correct side of the midpoint',
    (base, n, prec, expected) => {
      expect(new BigDecimal(base).pow(n, prec).toString()).toBe(expected);
    }
  );

  test('long half-integer powers round on either side of the midpoint (CE-2376)', () => {
    const below = new BigDecimal(
      '1.0296491062501188680516924448512481301774162511263944629722496697205611576088334813716417337857853769'
    );
    const above = below.add(new BigDecimal('1e-100'), 110);
    const reciprocalBelow = new BigDecimal(
      '0.9712046501374647843000966204349708121755470940203646672063500578390268737814933247369172609498298999'
    );
    const reciprocalAbove = reciprocalBelow.add(new BigDecimal('1e-100'), 110);
    // Compare x^15 with 1.245² for positive powers and with 1 / 1.245²
    // in reverse order for negative powers.
    expect(below.pow(7.5, 3).toString()).toBe('1.24');
    expect(above.pow(7.5, 3).toString()).toBe('1.25');
    expect(reciprocalBelow.pow(-7.5, 3).toString()).toBe('1.25');
    expect(reciprocalAbove.pow(-7.5, 3).toString()).toBe('1.24');
  });

  test('long half-integer powers lie within half a unit of the exact power (CE-2434)', () => {
    // A pseudo-random digit generator, so the bases are the same each run.
    let seed = 2434;
    const digits = (count: number) => {
      let s = '';
      for (let i = 0; i < count; i++) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        s += String(seed % 10);
      }
      return s;
    };
    // Each pair has `digits · m` above 1024, so the power takes the
    // directed bounds of `x^m` and not the exact coefficient.
    for (const [baseDigits, m] of [
      [100, 15],
      [100, 41],
      [400, 3],
    ]) {
      for (const lead of ['1.0', '0.9', '3.', '0.0007']) {
        const x = new BigDecimal(lead + digits(baseDigits));
        // `pow` with an integer exponent is exact at this precision.
        const exact = x.pow(m, x._digitCount() * m + 10);
        for (const prec of [3, 20, 50, 120]) {
          for (const sign of [1, -1]) {
            const r = x.pow((sign * m) / 2, prec);
            const ulp = new BigDecimal(
              `1e${r.exponent + r._digitCount() - prec}`
            );
            const lower = r.sub(ulp.div(2, 10));
            const upper = r.add(ulp.div(2, 10));
            if (sign > 0) {
              expect(lower.mul(lower).cmp(exact)).toBeLessThanOrEqual(0);
              expect(upper.mul(upper).cmp(exact)).toBeGreaterThanOrEqual(0);
            } else {
              expect(lower.mul(lower).mul(exact).cmp(1)).toBeLessThanOrEqual(0);
              expect(upper.mul(upper).mul(exact).cmp(1)).toBeGreaterThanOrEqual(
                0
              );
            }
          }
        }
      }
    }
  });

  test('a long half-integer power just below one rounds up to one', () => {
    const x = new BigDecimal(`0.${'9'.repeat(1100)}`);
    expect(x.pow(0.5, 5).toString()).toBe('1');
    expect(x.pow(-0.5, 5).toString()).toBe('1');
    expect(x.pow(1.5, 5).toString()).toBe('1');
  });

  test('fractional powers round on either side of a near midpoint (CE-2376)', () => {
    const above = new BigDecimal(
      '2.0760182711334044526366574897007454610027912746346302999677461343201526842967005865943042000897769459'
    );
    const below = above.sub(new BigDecimal('2e-45'), 110);
    // An exact comparison of x^3 with 1.245^10 puts each power on its side.
    const midpointPower = new BigDecimal('1.245').pow(10, 100);
    expect(above.pow(3, 400).cmp(midpointPower)).toBe(1);
    expect(below.pow(3, 400).cmp(midpointPower)).toBe(-1);
    expect(above.pow(0.3, 3).toString()).toBe('1.25');
    expect(below.pow(0.3, 3).toString()).toBe('1.24');
  });

  test('guard digits do not saturate a fractional power near the exponent bound', () => {
    const base = new BigDecimal('1e-8188362958855427');
    expect(base.pow(1.1, 1).toString()).toBe('2e-9007199254740970');
  });

  test.each([
    // 1.25^4, 0.8^4 and 1.35^10: each power is exactly a midpoint, which
    // rounds to the even neighbor.
    ['2.44140625', 0.25, 2, '1.2'],
    ['0.4096', -0.25, 2, '1.2'],
    ['20.10655586861806640625', 0.1, 2, '1.4'],
    // 0.32768e5000000000000000 = (0.8e3000000000000000)^(5/3), and its
    // −0.6 power is 1.953125e-3000000000000000: the exponents of the exact
    // test exceed the safe integers.
    ['0.32768e5000000000000000', -0.6, 6, '1.95312e-3000000000000000'],
  ])(
    'a fractional power that is exactly a midpoint rounds to even: %s^%s',
    (base, n, prec, expected) => {
      expect(new BigDecimal(base).pow(n, prec).toString()).toBe(expected);
    }
  );

  test('a large half-integer exponent does not require the exact coefficient', () => {
    const exponent = new BigDecimal('100000000000.5');
    const result = new BigDecimal('1.000000000000001').pow(exponent, 50);
    // The exact radicand would have trillions of digits. mpmath at 150 digits.
    expect(result.toString()).toBe(
      '1.0001000050001671708334141678887774760748704611267'
    );
  });

  test('a power near one rounds just below a five-digit midpoint', () => {
    // 1.0001^141.5 = 1.01424986758… lies 0.00133 units in the last
    // place below 1.01425, inside the margin for refining an estimate.
    expect(new BigDecimal('1.0001').pow(141.5, 5).toString()).toBe('1.0142');
  });

  test('a short coefficient with a large half-integer power rounds near a midpoint', () => {
    const exponent = new BigDecimal('46989303972.5');
    // mpmath at 180 digits gives the mantissa 1.244999999972719982...
    expect(new BigDecimal(2).pow(exponent, 3).toString()).toBe(
      '1.24e+14145189971'
    );
  });

  test('half-integer powers retain finite values at large decimal exponents', () => {
    expect(new BigDecimal('1e1000').pow(-1.5).toString()).toBe('1e-1500');
    expect(new BigDecimal('1e-1000').pow(-1.5).toString()).toBe('1e+1500');
  });

  test('half-integer powers saturate outside the decimal exponent range', () => {
    const base = new BigDecimal('1e7000000000000000');
    expect(base.pow(1.5).eq(BigDecimal.POSITIVE_INFINITY)).toBe(true);
    expect(base.pow(-1.5).isZero()).toBe(true);
  });

  test('NaN base → NaN', () => {
    expect(new BigDecimal(NaN).pow(new BigDecimal('2')).isNaN()).toBe(true);
  });

  test('NaN exponent → NaN', () => {
    expect(new BigDecimal('2').pow(new BigDecimal(NaN)).isNaN()).toBe(true);
  });

  test('non-integer exponent on negative base → NaN', () => {
    expect(new BigDecimal('-2').pow(new BigDecimal('1.5')).isNaN()).toBe(true);
  });

  test('Infinity exponent → NaN', () => {
    expect(new BigDecimal('2').pow(new BigDecimal(Infinity)).isNaN()).toBe(true);
  });

  test('0^negative → Infinity', () => {
    const result = new BigDecimal('0').pow(new BigDecimal('-1'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('Infinity^positive → Infinity', () => {
    const result = new BigDecimal(Infinity).pow(new BigDecimal('3'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('(-Infinity)^3 → -Infinity', () => {
    const result = new BigDecimal(-Infinity).pow(new BigDecimal('3'));
    expect(result.toNumber()).toBe(-Infinity);
  });

  test('(-Infinity)^2 → Infinity', () => {
    const result = new BigDecimal(-Infinity).pow(new BigDecimal('2'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('Infinity^negative → 0', () => {
    const result = new BigDecimal(Infinity).pow(new BigDecimal('-2'));
    expect(result.isZero()).toBe(true);
  });

  test('large exponent', () => {
    const result = new BigDecimal('2').pow(new BigDecimal('100'));
    // 2^100 = 1267650600228229401496703205376
    expect(result.eq(new BigDecimal('1267650600228229401496703205376'))).toBe(true);
  });

  test('decimal base with integer exponent', () => {
    const result = new BigDecimal('0.5').pow(new BigDecimal('3'));
    // 0.5^3 = 0.125
    expect(result.eq(new BigDecimal('0.125'))).toBe(true);
  });

  test('negative exponent uses precision', () => {
    BigDecimal.precision = 50;
    const result = new BigDecimal('3').pow(new BigDecimal('-2'));
    // 3^-2 = 1/9 ≈ 0.1111...
    const s = result.toString();
    expect(s.startsWith('0.1111')).toBe(true);
    // Should have many 1s
    const oneCount = (s.replace('0.', '').match(/1/g) || []).length;
    expect(oneCount).toBeGreaterThanOrEqual(40);
  });

  // Non-integer exponent tests
  test('4^0.5 = 2', () => {
    const result = new BigDecimal('4').pow(new BigDecimal('0.5'));
    const diff = result.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('8^(1/3) ≈ 2', () => {
    const exp = new BigDecimal('1').div(new BigDecimal('3'));
    const result = new BigDecimal('8').pow(exp);
    const diff = result.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('e^π via pow', () => {
    const e = new BigDecimal('1').exp();
    const result = e.pow(BigDecimal.PI);
    const expected = BigDecimal.PI.exp();
    const diff = result.sub(expected).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('(-2)^0.5 = NaN (real)', () => {
    expect(new BigDecimal('-2').pow(new BigDecimal('0.5')).isNaN()).toBe(true);
  });

  test('2^1.5 ≈ 2*sqrt(2)', () => {
    const result = new BigDecimal('2').pow(new BigDecimal('1.5'));
    const expected = new BigDecimal('2').mul(new BigDecimal('2').sqrt());
    const diff = result.sub(expected).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('10^0.5 = sqrt(10)', () => {
    const result = new BigDecimal('10').pow(new BigDecimal('0.5'));
    const expected = new BigDecimal('10').sqrt();
    const diff = result.sub(expected).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('0^0.5 = 0', () => {
    const result = new BigDecimal('0').pow(new BigDecimal('0.5'));
    expect(result.isZero()).toBe(true);
  });

  test('0^(-0.5) = Infinity', () => {
    const result = new BigDecimal('0').pow(new BigDecimal('-0.5'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('Infinity^0.5 = Infinity', () => {
    const result = new BigDecimal(Infinity).pow(new BigDecimal('0.5'));
    expect(result.toNumber()).toBe(Infinity);
  });

  test('Infinity^(-0.5) = 0', () => {
    const result = new BigDecimal(Infinity).pow(new BigDecimal('-0.5'));
    expect(result.isZero()).toBe(true);
  });

  test('(-Inf)^0.5 = NaN', () => {
    expect(new BigDecimal(-Infinity).pow(new BigDecimal('0.5')).isNaN()).toBe(true);
  });
});
