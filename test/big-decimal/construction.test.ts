import { BigDecimal } from '../../src/big-decimal';
import { fromRaw } from '../../src/big-decimal/big-decimal';
import { bigintDigits } from '../../src/big-decimal/utils';

// Helper to check internal representation
function rep(d: BigDecimal): { sig: bigint; exp: number } {
  return { sig: d.significand, exp: d.exponent };
}

// ================================================================
// Construction from strings
// ================================================================

describe('Construction from string', () => {
  test('integer string', () => {
    const d = new BigDecimal('123');
    expect(d.significand).toBe(123n);
    expect(d.exponent).toBe(0);
  });

  test('negative integer string', () => {
    const d = new BigDecimal('-42');
    expect(d.significand).toBe(-42n);
    expect(d.exponent).toBe(0);
  });

  test('zero string', () => {
    const d = new BigDecimal('0');
    expect(rep(d)).toEqual({ sig: 0n, exp: 0 });
  });

  test('decimal string', () => {
    const d = new BigDecimal('123.456');
    // 123456 * 10^-3
    expect(d.significand).toBe(123456n);
    expect(d.exponent).toBe(-3);
  });

  test('negative decimal string', () => {
    const d = new BigDecimal('-42.5');
    expect(d.significand).toBe(-425n);
    expect(d.exponent).toBe(-1);
  });

  test('leading zeros', () => {
    const d = new BigDecimal('00123');
    expect(d.significand).toBe(123n);
    expect(d.exponent).toBe(0);
  });

  test('trailing zeros are stripped', () => {
    const d = new BigDecimal('12.300');
    // After normalization: 123 * 10^-1
    expect(d.significand).toBe(123n);
    expect(d.exponent).toBe(-1);
  });

  test('leading decimal point', () => {
    const d = new BigDecimal('.5');
    expect(d.significand).toBe(5n);
    expect(d.exponent).toBe(-1);
  });

  test('leading zeros in fractional part', () => {
    const d = new BigDecimal('-0.001');
    expect(d.significand).toBe(-1n);
    expect(d.exponent).toBe(-3);
  });

  test('integer with trailing zeros', () => {
    const d = new BigDecimal('12000');
    // 12 * 10^3
    expect(d.significand).toBe(12n);
    expect(d.exponent).toBe(3);
  });

  test('explicit positive sign', () => {
    const d = new BigDecimal('+7.5');
    expect(d.significand).toBe(75n);
    expect(d.exponent).toBe(-1);
  });

  test('whitespace is trimmed', () => {
    const d = new BigDecimal('  42  ');
    expect(d.significand).toBe(42n);
    expect(d.exponent).toBe(0);
  });
});

// ================================================================
// Construction from string — scientific notation
// ================================================================

describe('Construction from string (scientific notation)', () => {
  test('positive exponent', () => {
    const d = new BigDecimal('1.5e10');
    // 15 * 10^9
    expect(d.significand).toBe(15n);
    expect(d.exponent).toBe(9);
  });

  test('negative exponent', () => {
    const d = new BigDecimal('1.5E-3');
    // 15 * 10^-4
    expect(d.significand).toBe(15n);
    expect(d.exponent).toBe(-4);
  });

  test('explicit positive exponent sign', () => {
    const d = new BigDecimal('-2.5e+4');
    // -25 * 10^3
    expect(d.significand).toBe(-25n);
    expect(d.exponent).toBe(3);
  });

  test('integer mantissa with exponent', () => {
    const d = new BigDecimal('5e3');
    // 5 * 10^3
    expect(d.significand).toBe(5n);
    expect(d.exponent).toBe(3);
  });

  test('zero exponent', () => {
    const d = new BigDecimal('2.5e0');
    expect(d.significand).toBe(25n);
    expect(d.exponent).toBe(-1);
  });

  test('large exponent', () => {
    const d = new BigDecimal('1e100');
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(100);
  });

  test('very negative exponent', () => {
    const d = new BigDecimal('3e-50');
    expect(d.significand).toBe(3n);
    expect(d.exponent).toBe(-50);
  });
});

// ================================================================
// Construction from number
// ================================================================

describe('Construction from number', () => {
  test('integer number', () => {
    const d = new BigDecimal(42);
    expect(d.significand).toBe(42n);
    expect(d.exponent).toBe(0);
  });

  test('negative integer number', () => {
    const d = new BigDecimal(-7);
    expect(d.significand).toBe(-7n);
    expect(d.exponent).toBe(0);
  });

  test('zero number', () => {
    const d = new BigDecimal(0);
    expect(rep(d)).toEqual({ sig: 0n, exp: 0 });
  });

  test('float number', () => {
    const d = new BigDecimal(3.14);
    // 3.14 => 314 * 10^-2  (toString gives "3.14")
    expect(d.significand).toBe(314n);
    expect(d.exponent).toBe(-2);
  });

  test('float number with many decimals', () => {
    const d = new BigDecimal(0.1);
    // 0.1.toString() === "0.1", so significand=1, exponent=-1
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(-1);
  });

  test('large integer number', () => {
    const d = new BigDecimal(1000000);
    // 1 * 10^6
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(6);
  });

  test('NaN number', () => {
    const d = new BigDecimal(NaN);
    expect(d.significand).toBe(0n);
    expect(d.exponent).toBeNaN();
  });

  test('Infinity number', () => {
    const d = new BigDecimal(Infinity);
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('-Infinity number', () => {
    const d = new BigDecimal(-Infinity);
    expect(d.significand).toBe(-1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('negative zero is just zero', () => {
    const d = new BigDecimal(-0);
    // -0 is integer 0 -> normalize(0n, 0)
    expect(rep(d)).toEqual({ sig: 0n, exp: 0 });
  });

  test('number in scientific notation range', () => {
    // 1.5e10 as a JS number
    const d = new BigDecimal(1.5e10);
    // 15000000000 is an integer
    expect(d.significand).toBe(15n);
    expect(d.exponent).toBe(9);
  });

  test('small float', () => {
    const d = new BigDecimal(0.0025);
    // 0.0025.toString() === "0.0025"
    expect(d.significand).toBe(25n);
    expect(d.exponent).toBe(-4);
  });
});

// ================================================================
// Construction from bigint
// ================================================================

describe('Construction from bigint', () => {
  test('positive bigint', () => {
    const d = new BigDecimal(123n);
    expect(d.significand).toBe(123n);
    expect(d.exponent).toBe(0);
  });

  test('negative bigint', () => {
    const d = new BigDecimal(-456n);
    expect(d.significand).toBe(-456n);
    expect(d.exponent).toBe(0);
  });

  test('zero bigint', () => {
    const d = new BigDecimal(0n);
    expect(rep(d)).toEqual({ sig: 0n, exp: 0 });
  });

  test('bigint with trailing zeros', () => {
    const d = new BigDecimal(12000n);
    expect(d.significand).toBe(12n);
    expect(d.exponent).toBe(3);
  });

  test('very large bigint', () => {
    const d = new BigDecimal(123456789012345678901234567890n);
    expect(d.significand).toBe(12345678901234567890123456789n);
    expect(d.exponent).toBe(1);
  });
});

// ================================================================
// Construction from BigDecimal (copy)
// ================================================================

describe('Construction from BigDecimal (copy)', () => {
  test('copies a normal value', () => {
    const original = new BigDecimal('3.14');
    const copy = new BigDecimal(original);
    expect(copy.significand).toBe(original.significand);
    expect(copy.exponent).toBe(original.exponent);
  });

  test('copies NaN', () => {
    const original = new BigDecimal(NaN);
    const copy = new BigDecimal(original);
    expect(copy.isNaN()).toBe(true);
  });

  test('copies Infinity', () => {
    const original = new BigDecimal(Infinity);
    const copy = new BigDecimal(original);
    expect(copy.significand).toBe(1n);
    expect(copy.exponent).toBe(Infinity);
  });
});

// ================================================================
// Normalization
// ================================================================

describe('Normalization', () => {
  test('trailing zeros in significand are stripped', () => {
    const d = new BigDecimal('12.300');
    expect(d.significand).toBe(123n);
    expect(d.exponent).toBe(-1);
  });

  test('integer trailing zeros', () => {
    const d = new BigDecimal('45000');
    expect(d.significand).toBe(45n);
    expect(d.exponent).toBe(3);
  });

  test('zero normalizes to 0n, 0', () => {
    expect(rep(new BigDecimal('0'))).toEqual({ sig: 0n, exp: 0 });
    expect(rep(new BigDecimal('0.0'))).toEqual({ sig: 0n, exp: 0 });
    expect(rep(new BigDecimal('0.000'))).toEqual({ sig: 0n, exp: 0 });
    expect(rep(new BigDecimal('0e5'))).toEqual({ sig: 0n, exp: 0 });
  });

  test('single trailing zero', () => {
    const d = new BigDecimal('1.0');
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(0);
  });

  test('all zeros after decimal', () => {
    const d = new BigDecimal('100.00');
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(2);
  });
});

// ================================================================
// Special values
// ================================================================

describe('Special values', () => {
  test('NaN from string', () => {
    const d = new BigDecimal('NaN');
    expect(d.significand).toBe(0n);
    expect(d.exponent).toBeNaN();
  });

  test('NaN from number', () => {
    const d = new BigDecimal(NaN);
    expect(d.significand).toBe(0n);
    expect(d.exponent).toBeNaN();
  });

  test('+Infinity from string', () => {
    const d = new BigDecimal('Infinity');
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('+Infinity from +Infinity string', () => {
    const d = new BigDecimal('+Infinity');
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('-Infinity from string', () => {
    const d = new BigDecimal('-Infinity');
    expect(d.significand).toBe(-1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('+Infinity from number', () => {
    const d = new BigDecimal(Infinity);
    expect(d.significand).toBe(1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('-Infinity from number', () => {
    const d = new BigDecimal(-Infinity);
    expect(d.significand).toBe(-1n);
    expect(d.exponent).toBe(Infinity);
  });

  test('empty string becomes NaN', () => {
    const d = new BigDecimal('');
    expect(d.isNaN()).toBe(true);
  });

  test('invalid string becomes NaN', () => {
    const d = new BigDecimal('abc');
    expect(d.isNaN()).toBe(true);
  });
});

// ================================================================
// State checks
// ================================================================

describe('State checks', () => {
  describe('isNaN()', () => {
    test('true for NaN', () => {
      expect(new BigDecimal(NaN).isNaN()).toBe(true);
      expect(new BigDecimal('NaN').isNaN()).toBe(true);
    });

    test('false for normal values', () => {
      expect(new BigDecimal(0).isNaN()).toBe(false);
      expect(new BigDecimal(42).isNaN()).toBe(false);
      expect(new BigDecimal(Infinity).isNaN()).toBe(false);
    });
  });

  describe('isZero()', () => {
    test('true for zero', () => {
      expect(new BigDecimal(0).isZero()).toBe(true);
      expect(new BigDecimal('0').isZero()).toBe(true);
      expect(new BigDecimal('0.0').isZero()).toBe(true);
      expect(new BigDecimal(0n).isZero()).toBe(true);
    });

    test('false for non-zero', () => {
      expect(new BigDecimal(1).isZero()).toBe(false);
      expect(new BigDecimal(-1).isZero()).toBe(false);
    });

    test('false for NaN (significand is 0n but isNaN)', () => {
      expect(new BigDecimal(NaN).isZero()).toBe(false);
    });
  });

  describe('isFinite()', () => {
    test('true for normal values', () => {
      expect(new BigDecimal(0).isFinite()).toBe(true);
      expect(new BigDecimal(42).isFinite()).toBe(true);
      expect(new BigDecimal(-3.14).isFinite()).toBe(true);
      expect(new BigDecimal('1e100').isFinite()).toBe(true);
    });

    test('false for NaN', () => {
      expect(new BigDecimal(NaN).isFinite()).toBe(false);
    });

    test('false for Infinity', () => {
      expect(new BigDecimal(Infinity).isFinite()).toBe(false);
      expect(new BigDecimal(-Infinity).isFinite()).toBe(false);
    });
  });

  describe('isInteger()', () => {
    test('true for integers', () => {
      expect(new BigDecimal(42).isInteger()).toBe(true);
      expect(new BigDecimal('123').isInteger()).toBe(true);
      expect(new BigDecimal(0).isInteger()).toBe(true);
      expect(new BigDecimal(-7).isInteger()).toBe(true);
      expect(new BigDecimal('1000').isInteger()).toBe(true); // exponent = 3
    });

    test('false for non-integers', () => {
      expect(new BigDecimal('3.14').isInteger()).toBe(false);
      expect(new BigDecimal('0.1').isInteger()).toBe(false);
    });

    test('false for non-finite', () => {
      expect(new BigDecimal(NaN).isInteger()).toBe(false);
      expect(new BigDecimal(Infinity).isInteger()).toBe(false);
    });
  });

  describe('isPositive()', () => {
    test('true for positive finite values', () => {
      expect(new BigDecimal(42).isPositive()).toBe(true);
      expect(new BigDecimal('0.5').isPositive()).toBe(true);
      expect(new BigDecimal('1e100').isPositive()).toBe(true);
    });

    test('false for zero', () => {
      expect(new BigDecimal(0).isPositive()).toBe(false);
    });

    test('false for negative', () => {
      expect(new BigDecimal(-1).isPositive()).toBe(false);
    });

    test('true for Infinity', () => {
      expect(new BigDecimal(Infinity).isPositive()).toBe(true);
    });

    test('false for NaN', () => {
      expect(new BigDecimal(NaN).isPositive()).toBe(false);
    });
  });

  describe('isNegative()', () => {
    test('true for negative finite values', () => {
      expect(new BigDecimal(-42).isNegative()).toBe(true);
      expect(new BigDecimal('-0.5').isNegative()).toBe(true);
      expect(new BigDecimal('-1e100').isNegative()).toBe(true);
    });

    test('false for zero', () => {
      expect(new BigDecimal(0).isNegative()).toBe(false);
    });

    test('false for positive', () => {
      expect(new BigDecimal(1).isNegative()).toBe(false);
    });

    test('true for -Infinity', () => {
      expect(new BigDecimal(-Infinity).isNegative()).toBe(true);
    });

    test('false for NaN', () => {
      expect(new BigDecimal(NaN).isNegative()).toBe(false);
    });
  });
});

// ================================================================
// Edge cases
// ================================================================

describe('Edge cases', () => {
  test('very long decimal string', () => {
    const d = new BigDecimal('1.' + '0'.repeat(100) + '1');
    // digits = "1" + "0"*100 + "1" = 10^101 + 1
    expect(d.significand).toBe(100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001n);
    expect(d.exponent).toBe(-101);
  });

  test('scientific notation with decimal mantissa and trailing zeros', () => {
    const d = new BigDecimal('1.200e5');
    // 1200 * 10^(5-3) = 1200 * 10^2 -> normalize -> 12 * 10^4
    expect(d.significand).toBe(12n);
    expect(d.exponent).toBe(4);
  });

  test('negative zero bigint', () => {
    // -0n === 0n in BigInt
    const d = new BigDecimal(-0n);
    expect(rep(d)).toEqual({ sig: 0n, exp: 0 });
  });

  test('MAX_SAFE_INTEGER as number', () => {
    const d = new BigDecimal(Number.MAX_SAFE_INTEGER);
    // 9007199254740991
    expect(d.significand).toBe(9007199254740991n);
    expect(d.exponent).toBe(0);
  });

  test('MIN_SAFE_INTEGER as number', () => {
    const d = new BigDecimal(Number.MIN_SAFE_INTEGER);
    expect(d.significand).toBe(-9007199254740991n);
    expect(d.exponent).toBe(0);
  });
});

// ================================================================
// Static constants
// ================================================================

describe('Static constants', () => {
  test('ZERO', () => {
    expect(BigDecimal.ZERO.isZero()).toBe(true);
    expect(BigDecimal.ZERO.eq(0)).toBe(true);
  });

  test('ONE', () => {
    expect(BigDecimal.ONE.eq(1)).toBe(true);
  });

  test('TWO', () => {
    expect(BigDecimal.TWO.eq(2)).toBe(true);
  });

  test('NEGATIVE_ONE', () => {
    expect(BigDecimal.NEGATIVE_ONE.eq(-1)).toBe(true);
  });

  test('HALF', () => {
    expect(BigDecimal.HALF.toString()).toBe('0.5');
    expect(BigDecimal.HALF.eq(new BigDecimal('0.5'))).toBe(true);
  });

  test('NAN', () => {
    expect(BigDecimal.NAN.isNaN()).toBe(true);
  });

  test('POSITIVE_INFINITY', () => {
    expect(BigDecimal.POSITIVE_INFINITY.isFinite()).toBe(false);
    expect(BigDecimal.POSITIVE_INFINITY.toNumber()).toBe(Infinity);
  });

  test('NEGATIVE_INFINITY', () => {
    expect(BigDecimal.NEGATIVE_INFINITY.isFinite()).toBe(false);
    expect(BigDecimal.NEGATIVE_INFINITY.toNumber()).toBe(-Infinity);
    // isNegative works for -Infinity (significand < 0)
    expect(BigDecimal.NEGATIVE_INFINITY.isNegative()).toBe(true);
  });

  test('PI has correct digits', () => {
    expect(BigDecimal.PI.toString()).toMatch(/^3\.14159265358979323846/);
  });

  describe('EULER_GAMMA (Brent–McMillan, ROADMAP B12)', () => {
    // γ to 130 digits (reference).
    const GAMMA_REF =
      '0.5772156649015328606065120900824024310421593359399235988057672348848677267776646709369470632917467495146314472498070824809605';

    test('matches the reference value to 100 digits', () => {
      const saved = BigDecimal.precision;
      try {
        // Work above the compared width so the boundary digit is not the one
        // being rounded (the reference is truncated, not rounded).
        BigDecimal.precision = 130;
        expect(BigDecimal.EULER_GAMMA.toString().slice(0, 102)).toBe(
          GAMMA_REF.slice(0, 102)
        );
      } finally {
        BigDecimal.precision = saved;
      }
    });

    test('honors precision past the old ~858-digit cap (consistent at 1000 digits)', () => {
      const saved = BigDecimal.precision;
      try {
        // The prior hardcoded ~858-digit literal produced only ~858 correct
        // digits at precision 1000; a computed γ yields the full 1000.
        BigDecimal.precision = 1000;
        const g1000 = BigDecimal.EULER_GAMMA.toString();
        expect(g1000.length).toBe(1002); // "0." + 1000 digits
        // A higher-precision recompute, rounded back to 1000, must agree.
        BigDecimal.precision = 1010;
        const g1010to1000 = BigDecimal.EULER_GAMMA.toPrecision(1000).toString();
        expect(g1010to1000).toBe(g1000);
      } finally {
        BigDecimal.precision = saved;
      }
    });
  });

  test('constants are frozen (immutable)', () => {
    expect(Object.isFrozen(BigDecimal.ZERO)).toBe(true);
    expect(Object.isFrozen(BigDecimal.ONE)).toBe(true);
    expect(Object.isFrozen(BigDecimal.NAN)).toBe(true);
    expect(Object.isFrozen(BigDecimal.PI)).toBe(false); // PI is lazy-computed, not frozen
  });

  test('precision getter/setter works', () => {
    const original = BigDecimal.precision;
    BigDecimal.precision = 100;
    expect(BigDecimal.precision).toBe(100);
    BigDecimal.precision = original; // restore
  });
});

// ================================================================
// _digitCount() — lazily-cached decimal digit count of |significand|
// ================================================================

describe('_digitCount() cache', () => {
  const abs = (n: bigint) => (n < 0n ? -n : n);

  test('matches bigintDigits(|significand|) across constructions', () => {
    const samples: BigDecimal[] = [
      new BigDecimal('0'),
      new BigDecimal('7'),
      new BigDecimal('-7'),
      new BigDecimal('123.456'), // sig 123456
      new BigDecimal('-42.5'),
      new BigDecimal('1000'), // normalizes to sig 1, exp 3
      new BigDecimal(10n ** 99n),
      new BigDecimal(-(10n ** 200n) - 1n),
      fromRaw(999999999999999999999n, -5),
      fromRaw(-(2n ** 400n), 3),
    ];
    for (const d of samples) {
      const expected = bigintDigits(abs(d.significand));
      // First call computes, second call returns the cached value.
      expect(d._digitCount()).toBe(expected);
      expect(d._digitCount()).toBe(expected);
    }
  });

  test('frozen static constants return a digit count without throwing', () => {
    const consts: BigDecimal[] = [
      BigDecimal.ZERO,
      BigDecimal.ONE,
      BigDecimal.TWO,
      BigDecimal.NEGATIVE_ONE,
      BigDecimal.HALF,
      BigDecimal.NAN,
      BigDecimal.POSITIVE_INFINITY,
      BigDecimal.NEGATIVE_INFINITY,
    ];
    for (const c of consts) {
      expect(Object.isFrozen(c)).toBe(true);
      const expected = bigintDigits(abs(c.significand)); // all single-digit → 1
      // Must not throw a strict-mode "add property to frozen object" error.
      expect(() => c._digitCount()).not.toThrow();
      expect(c._digitCount()).toBe(expected);
      expect(c._digitCount()).toBe(expected); // idempotent
    }
  });
});
