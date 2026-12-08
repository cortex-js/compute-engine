import { BigDecimal } from '../../src/big-decimal';
import { expectRelativeAccuracy } from './precision-test-helpers';

// Save and restore precision around tests
const DEFAULT_PRECISION = 50;

beforeEach(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

afterAll(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

// ================================================================
// sin
// ================================================================

describe('BigDecimal sin', () => {
  test('sin(0) = 0', () => {
    expect(new BigDecimal('0').sin().isZero()).toBe(true);
  });

  test('sin(π/2) ≈ 1', () => {
    const piHalf = BigDecimal.PI.div(new BigDecimal('2'));
    const diff = piHalf.sin().sub(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('sin(π) ≈ 0', () => {
    const diff = BigDecimal.PI.sin().abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('sin retains significant digits just below π', () => {
    const x = new BigDecimal('3.141592653589793238462643383279502884197');
    // mpmath at 120 digits, rounded to 50 significant digits.
    const expected = new BigDecimal(
      '1.6939937510582097494459230781640628620899862803483e-40'
    );
    expect(x.sin(50).eq(expected)).toBe(true);
    expect(x.neg().sin(50).eq(expected.neg())).toBe(true);
  });

  test('sin(3π/2) ≈ -1', () => {
    const threePiHalf = BigDecimal.PI.mul(new BigDecimal('3')).div(new BigDecimal('2'));
    const diff = threePiHalf.sin().sub(new BigDecimal('-1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('sin(2π) ≈ 0', () => {
    const twoPi = BigDecimal.PI.mul(new BigDecimal('2'));
    const diff = twoPi.sin().abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('sin(π/6) ≈ 0.5', () => {
    const piSixth = BigDecimal.PI.div(new BigDecimal('6'));
    const diff = piSixth.sin().sub(new BigDecimal('0.5')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('sin(-x) = -sin(x)', () => {
    const x = new BigDecimal('1.234');
    const sinX = x.sin();
    const sinNegX = x.neg().sin();
    const diff = sinX.add(sinNegX).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test.each([50, 100, 500])(
    'sin²(x) + cos²(x) ≈ 1 at %i digits',
    (precision) => {
      const x = new BigDecimal('1.234');
      const s = x.sin(precision);
      const c = x.cos(precision);
      const sum = s.mul(s).add(c.mul(c));
      expectRelativeAccuracy(sum, BigDecimal.ONE, precision - 2);
    }
  );

  test('sin(NaN) = NaN', () => {
    expect(BigDecimal.NAN.sin().isNaN()).toBe(true);
  });

  test('sin(+Infinity) = NaN', () => {
    expect(BigDecimal.POSITIVE_INFINITY.sin().isNaN()).toBe(true);
  });

  test('sin(-Infinity) = NaN', () => {
    expect(BigDecimal.NEGATIVE_INFINITY.sin().isNaN()).toBe(true);
  });

  test('sin(large angle) via reduction', () => {
    // sin(100) should work correctly via argument reduction
    const result = new BigDecimal('100').sin();
    // sin(100) ≈ -0.50636564...
    const expected = new BigDecimal('-0.506365641109759');
    const diff = result.sub(expected).abs();
    expect(diff.lt(new BigDecimal('1e-14'))).toBe(true);
  });

  test('sin(negative large angle)', () => {
    // sin(-7) ≈ -0.6569865987...
    const result = new BigDecimal('-7').sin();
    const expected = new BigDecimal('-0.6569865987');
    const diff = result.sub(expected).abs();
    expect(diff.lt(new BigDecimal('1e-9'))).toBe(true);
  });

  test('static BigDecimal.sin works', () => {
    expect(BigDecimal.sin(new BigDecimal('0')).isZero()).toBe(true);
  });
});

// ================================================================
// cos
// ================================================================

describe('BigDecimal cos', () => {
  test('cos(0) = 1', () => {
    expect(new BigDecimal('0').cos().eq(1)).toBe(true);
  });

  test('cos(π/2) ≈ 0', () => {
    const piHalf = BigDecimal.PI.div(new BigDecimal('2'));
    const diff = piHalf.cos().abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cos(π) ≈ -1', () => {
    const diff = BigDecimal.PI.cos().sub(new BigDecimal('-1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cos(2π) ≈ 1', () => {
    const twoPi = BigDecimal.PI.mul(new BigDecimal('2'));
    const diff = twoPi.cos().sub(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cos(π/3) ≈ 0.5', () => {
    const piThird = BigDecimal.PI.div(new BigDecimal('3'));
    const diff = piThird.cos().sub(new BigDecimal('0.5')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cos(-x) = cos(x)', () => {
    const x = new BigDecimal('2.345');
    const cosX = x.cos();
    const cosNegX = x.neg().cos();
    const diff = cosX.sub(cosNegX).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cos(NaN) = NaN', () => {
    expect(BigDecimal.NAN.cos().isNaN()).toBe(true);
  });

  test('cos(+Infinity) = NaN', () => {
    expect(BigDecimal.POSITIVE_INFINITY.cos().isNaN()).toBe(true);
  });

  test('cos(-Infinity) = NaN', () => {
    expect(BigDecimal.NEGATIVE_INFINITY.cos().isNaN()).toBe(true);
  });

  test('static BigDecimal.cos works', () => {
    expect(BigDecimal.cos(new BigDecimal('0')).eq(1)).toBe(true);
  });
});

// ================================================================
// tan
// ================================================================

describe('BigDecimal tan', () => {
  test('tan(0) = 0', () => {
    expect(new BigDecimal('0').tan().isZero()).toBe(true);
  });

  test('tan(π/4) ≈ 1', () => {
    const piFourth = BigDecimal.PI.div(new BigDecimal('4'));
    const diff = piFourth.tan().sub(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('tan(π) ≈ 0', () => {
    const diff = BigDecimal.PI.tan().abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  // mpmath at 550 digits, rounded to 15 significant digits.
  test.each([
    ['3.141592653589793238462643383279502884197', '-1.69399375105821e-40'],
    ['3.141592653589793238462643383279502884198', '8.30600624894179e-40'],
    [
      '3.141592653589793238462643383279502884197169399375105820974944592307816406286208998628034825342117067982148086513282306647093844609550582231725359408128481117450284102701938521105559644622948954930381964428810975665933446',
      '-1.28475648233787e-220',
    ],
  ])('tan(%s) resolves the distance from π (CE-2346)', (input, expected) => {
    expect(new BigDecimal(input).tan(15).toString()).toBe(expected);
  });

  test('tan(x) = sin(x)/cos(x)', () => {
    const x = new BigDecimal('0.7');
    const tanX = x.tan();
    const ratio = x.sin().div(x.cos());
    const diff = tanX.sub(ratio).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('tan(-x) = -tan(x)', () => {
    const x = new BigDecimal('0.5');
    const tanX = x.tan();
    const tanNegX = x.neg().tan();
    const diff = tanX.add(tanNegX).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('tan(NaN) = NaN', () => {
    expect(BigDecimal.NAN.tan().isNaN()).toBe(true);
  });

  test('tan(+Infinity) = NaN', () => {
    expect(BigDecimal.POSITIVE_INFINITY.tan().isNaN()).toBe(true);
  });

  test('tan(-Infinity) = NaN', () => {
    expect(BigDecimal.NEGATIVE_INFINITY.tan().isNaN()).toBe(true);
  });

  test('static BigDecimal.tan works', () => {
    expect(BigDecimal.tan(new BigDecimal('0')).isZero()).toBe(true);
  });
});

// ================================================================
// atan
// ================================================================

describe('BigDecimal atan', () => {
  test('atan(0) = 0', () => {
    expect(new BigDecimal('0').atan().isZero()).toBe(true);
  });

  test('atan(1) ≈ π/4', () => {
    const piFourth = BigDecimal.PI.div(new BigDecimal('4'));
    const diff = new BigDecimal('1').atan().sub(piFourth).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan(-1) ≈ -π/4', () => {
    const negPiFourth = BigDecimal.PI.div(new BigDecimal('4')).neg();
    const diff = new BigDecimal('-1').atan().sub(negPiFourth).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan(+Inf) = π/2', () => {
    const piHalf = BigDecimal.PI.div(new BigDecimal('2'));
    const diff = BigDecimal.POSITIVE_INFINITY.atan().sub(piHalf).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan(-Inf) = -π/2', () => {
    const negPiHalf = BigDecimal.PI.div(new BigDecimal('2')).neg();
    const diff = BigDecimal.NEGATIVE_INFINITY.atan().sub(negPiHalf).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan(NaN) = NaN', () => {
    expect(BigDecimal.NAN.atan().isNaN()).toBe(true);
  });

  test('atan(tan(x)) ≈ x for x in (-π/2, π/2)', () => {
    const x = new BigDecimal('0.7');
    const diff = x.tan().atan().sub(x).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan(-x) = -atan(x)', () => {
    const x = new BigDecimal('2.5');
    const diff = x.atan().add(x.neg().atan()).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test.each([
    [
      '0.39999999999999999999999',
      '0.38050637711236488630357929612077793208361261018009845945502143683074040240784328987509344049410951535856659318058642954941982916119064471896349868357931568109716567767418238806699524533754178791170666',
    ],
    [
      '0.40000000000000000000001',
      '0.38050637711236488630359653750008827691119881707665018359295247131349880100283830128734213184403502822638951881646051680598128914245904335101152940742288647926811964445298625715634459563407798696219371',
    ],
  ])('atan(%s) matches the reference around the halving cutoff', (x, expected) => {
    expect(new BigDecimal(x).atan(200).toString()).toBe(expected);
  });

  // The series kernel used from 512 bits groups its terms by four. Machin's
  // formula checks it against π from the Chudnovsky series, through a long
  // series (1/5, about 150 to 430 terms) and a short one (1/239, about 40 to
  // 250 terms).
  test.each([150, 200, 300, 500, 1000])(
    'CE-2436: Machin’s formula gives π at %i digits',
    (p) => {
      const w = p + 10;
      const a = new BigDecimal('0.2').atan(w);
      const b = BigDecimal.ONE.div(new BigDecimal(239), w).atan(w);
      const machin = a.mul(16).sub(b.mul(4));
      expectRelativeAccuracy(machin, BigDecimal.pi(w), p);
    }
  );

  // At 12,000 digits, atan(0.07) needs about 6,600 terms: past about 4,870
  // the product of four denominators is not exact, and the kernel takes one
  // division per term. Two halvings, atan(x) = 2·atan(x/(1 + √(1 + x²))),
  // give a series of about 4,000 terms, which stays grouped.
  test('CE-2436: atan past the grouped terms agrees with two halvings', () => {
    const w = 12020;
    const half = (v: BigDecimal) =>
      v.div(BigDecimal.ONE.add(BigDecimal.ONE.add(v.mul(v)).sqrt(w)), w);
    const x = new BigDecimal('0.07');
    expectRelativeAccuracy(x.atan(w), half(half(x)).atan(w).mul(4), 12000);
  });

  test('atan(large value) close to π/2', () => {
    const piHalf = BigDecimal.PI.div(new BigDecimal('2'));
    const result = new BigDecimal('1000').atan();
    const diff = result.sub(piHalf).abs();
    expect(diff.lt(new BigDecimal('0.002'))).toBe(true);
  });

  test('static BigDecimal.atan works', () => {
    expect(BigDecimal.atan(new BigDecimal('0')).isZero()).toBe(true);
  });
});

// ================================================================
// asin
// ================================================================

describe('BigDecimal asin', () => {
  test('asin(0) = 0', () => {
    expect(new BigDecimal('0').asin().isZero()).toBe(true);
  });

  // mpmath 1.4.1 at 220 decimal digits, rounded to 50 significant digits.
  test.each([
    ['1', '1.5707963267948966192313216916397514420985846996876'],
    [
      '0.' + '9'.repeat(85),
      '1.570796326794896619231321691639751442098584252474',
    ],
    [
      '0.' + '9'.repeat(97),
      '1.5707963267948966192313216916397514420985846996871',
    ],
    [
      '0.' + '9'.repeat(130),
      '1.5707963267948966192313216916397514420985846996876',
    ],
  ])('CE-2358: asin keeps 50 digits near both endpoints (%s)', (x, expected) => {
    expect(new BigDecimal(x).asin(50).toString()).toBe(expected);
    expect(new BigDecimal('-' + x).asin(50).toString()).toBe('-' + expected);
  });

  test('asin(0.5) ≈ π/6', () => {
    const piSixth = BigDecimal.PI.div(new BigDecimal('6'));
    const diff = new BigDecimal('0.5').asin().sub(piSixth).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('sin(asin(x)) ≈ x', () => {
    const x = new BigDecimal('0.3');
    const diff = x.asin().sin().sub(x).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test.each([150, 200, 300, 500])(
    'CE-2436: sin(asin(0.3)) = 0.3 at %i digits',
    (p) => {
      const x = new BigDecimal('0.3');
      expectRelativeAccuracy(x.asin(p + 10).sin(p + 10), x, p);
    }
  );

  test('asin(2) = NaN (out of range)', () => {
    expect(new BigDecimal('2').asin().isNaN()).toBe(true);
  });

  test('asin(-2) = NaN (out of range)', () => {
    expect(new BigDecimal('-2').asin().isNaN()).toBe(true);
  });

  test('asin(NaN) = NaN', () => {
    expect(BigDecimal.NAN.asin().isNaN()).toBe(true);
  });

  test('asin(+Inf) = NaN', () => {
    expect(BigDecimal.POSITIVE_INFINITY.asin().isNaN()).toBe(true);
  });

  test('asin(-x) = -asin(x)', () => {
    const x = new BigDecimal('0.7');
    const diff = x.asin().add(x.neg().asin()).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('static BigDecimal.asin works', () => {
    expect(BigDecimal.asin(new BigDecimal('0')).isZero()).toBe(true);
  });
});

// ================================================================
// acos
// ================================================================

describe('BigDecimal acos', () => {
  test('acos(1) ≈ 0', () => {
    const diff = new BigDecimal('1').acos().abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('acos(-1) ≈ π', () => {
    const diff = new BigDecimal('-1').acos().sub(BigDecimal.PI).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('acos(0) ≈ π/2', () => {
    const piHalf = BigDecimal.PI.div(new BigDecimal('2'));
    const diff = new BigDecimal('0').acos().sub(piHalf).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('acos(0.5) ≈ π/3', () => {
    const piThird = BigDecimal.PI.div(new BigDecimal('3'));
    const diff = new BigDecimal('0.5').acos().sub(piThird).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cos(acos(x)) ≈ x', () => {
    const x = new BigDecimal('0.6');
    const diff = x.acos().cos().sub(x).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('acos(2) = NaN (out of range)', () => {
    expect(new BigDecimal('2').acos().isNaN()).toBe(true);
  });

  test('acos(NaN) = NaN', () => {
    expect(BigDecimal.NAN.acos().isNaN()).toBe(true);
  });

  test('acos(+Inf) = NaN', () => {
    expect(BigDecimal.POSITIVE_INFINITY.acos().isNaN()).toBe(true);
  });

  test('asin(x) + acos(x) ≈ π/2', () => {
    const x = new BigDecimal('0.4');
    const piHalf = BigDecimal.PI.div(new BigDecimal('2'));
    const sum = x.asin().add(x.acos());
    const diff = sum.sub(piHalf).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('static BigDecimal.acos works', () => {
    const diff = BigDecimal.acos(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });
});

// ================================================================
// atan2
// ================================================================

describe('BigDecimal.atan2', () => {
  test('atan2(0, 1) = 0', () => {
    const result = BigDecimal.atan2(new BigDecimal('0'), new BigDecimal('1'));
    expect(result.isZero()).toBe(true);
  });

  test('atan2(1, 1) ≈ π/4', () => {
    const piFourth = BigDecimal.PI.div(new BigDecimal('4'));
    const result = BigDecimal.atan2(new BigDecimal('1'), new BigDecimal('1'));
    const diff = result.sub(piFourth).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan2(1, 0) ≈ π/2', () => {
    const piHalf = BigDecimal.PI.div(new BigDecimal('2'));
    const result = BigDecimal.atan2(new BigDecimal('1'), new BigDecimal('0'));
    const diff = result.sub(piHalf).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan2(-1, 0) ≈ -π/2', () => {
    const negPiHalf = BigDecimal.PI.div(new BigDecimal('2')).neg();
    const result = BigDecimal.atan2(new BigDecimal('-1'), new BigDecimal('0'));
    const diff = result.sub(negPiHalf).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan2(0, -1) ≈ π', () => {
    const result = BigDecimal.atan2(new BigDecimal('0'), new BigDecimal('-1'));
    const diff = result.sub(BigDecimal.PI).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan2(0, 0) = 0', () => {
    const result = BigDecimal.atan2(new BigDecimal('0'), new BigDecimal('0'));
    expect(result.isZero()).toBe(true);
  });

  test('atan2(-1, -1) ≈ -3π/4', () => {
    const expected = BigDecimal.PI.mul(new BigDecimal('3')).div(new BigDecimal('4')).neg();
    const result = BigDecimal.atan2(new BigDecimal('-1'), new BigDecimal('-1'));
    const diff = result.sub(expected).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan2(1, -1) ≈ 3π/4', () => {
    const expected = BigDecimal.PI.mul(new BigDecimal('3')).div(new BigDecimal('4'));
    const result = BigDecimal.atan2(new BigDecimal('1'), new BigDecimal('-1'));
    const diff = result.sub(expected).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan2 with number y argument', () => {
    const result = BigDecimal.atan2(1, new BigDecimal('1'));
    const piFourth = BigDecimal.PI.div(new BigDecimal('4'));
    const diff = result.sub(piFourth).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('atan2(NaN, x) = NaN', () => {
    expect(BigDecimal.atan2(BigDecimal.NAN, new BigDecimal('1')).isNaN()).toBe(true);
  });

  test('atan2(y, NaN) = NaN', () => {
    expect(BigDecimal.atan2(new BigDecimal('1'), BigDecimal.NAN).isNaN()).toBe(true);
  });
});
