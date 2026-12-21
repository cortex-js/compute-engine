import { BigDecimal } from '../../src/big-decimal';
import { fromFixedPoint } from '../../src/big-decimal/transcendentals';

// Save and restore precision around tests
const DEFAULT_PRECISION = 50;

beforeEach(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

afterAll(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

describe('CE-3384: fixed-point conversion rounds once', () => {
  test('ln(6033) is just below 8.705', () => {
    expect(new BigDecimal(6033).ln(3).toString()).toBe('8.7');
  });

  // Inverse images of 0.705 ± 10^-14, computed at 50 digits with mpmath.
  test.each([
    ['sin', '0.7824231458434149693200133', '0.7824231458434431698192018'],
    ['cos', '0.7883731809514816499113084', '0.7883731809514534494121199'],
    ['atan', '0.8508718493519503011108755', '0.8508718493519847807689559'],
    ['exp', '-0.3495574761698825836341822', '-0.349557476169854214839856'],
  ] as const)('%s resolves both sides of 0.705', (op, below, above) => {
    expect(new BigDecimal(below)[op](2).toString()).toBe('0.7');
    expect(new BigDecimal(above)[op](2).toString()).toBe('0.71');
  });

  test.each([1n, -1n])('midpoints and adjacent binary units, sign %s', (sign) => {
    const unit = 1n << 80n;
    for (const factor of [1n, 100000000n]) {
      const mid = (5n * unit * factor) / 4n;
      for (const delta of [-1n, 0n, 1n]) {
        const result = fromFixedPoint(sign * (mid + delta), 80, 2);
        const expected = new BigDecimal(delta < 0n ? '1.2' : '1.3');
        expect(result.eq(expected.mul(new BigDecimal(sign * factor)))).toBe(true);
      }
    }
  });
});

// ================================================================
// D6: range reduction across the fixed-point bridge
// ================================================================
//
// REVIEW.md D6: the fixed-point bridge (`toFixedPoint`) is an
// *absolute*-precision grid, so arguments/results far from 1 used to
// underflow to an exact 0 (exp(-200) → 0, sqrt(1e-100) → 0, sin(1e-100) → 0)
// or silently lose leading digits, and ln of a tiny value hung forever
// (`fpsqrt(0) = 0` infinite loop). The fix factors the decimal exponent out
// of the argument before the kernel: exp(x) = exp(r)·10^k (r ∈ [0, ln 10)),
// ln(x) = ln(m) + e·ln 10 (m ∈ [1, 10)), sqrt(x) = sqrt(m)·10^k
// (m ∈ [1, 100)), cbrt(x) = cbrt(m)·10^k (m ∈ [1, 1000)). Small
// trig/hyperbolic arguments short-circuit (f(x) = x·(1 + O(x²)) rounds to x)
// or compensate the lost leading digits in the working precision.

/** Number of matching leading significant digits between two decimal strings. */
function digitsAgree(a: string, b: string): number {
  const norm = (s: string) => s.replace('-', '').replace('.', '').split('e')[0];
  const [x, y] = [norm(a), norm(b)];
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  return i;
}

/** Decimal exponent of a finite non-zero value: |x| ∈ [10^e, 10^(e+1)). */
function decimalExponentOf(x: BigDecimal): number {
  const sig = x.significand < 0n ? -x.significand : x.significand;
  return x.exponent + sig.toString().length - 1;
}

/** Relative difference |a - b| / |b| is below `bound` (given as a string). */
function relClose(a: BigDecimal, b: BigDecimal, bound: string): boolean {
  return a.sub(b).div(b).abs().lt(new BigDecimal(bound));
}

describe('D6: exp at large magnitudes', () => {
  // References computed independently (Python decimal, 115 digits).
  test('exp(-200) is correct to full precision', () => {
    const s = new BigDecimal('-200').exp().toString();
    expect(s.startsWith('1.383896526736737530648681456979084685403047582339')).toBe(true);
    expect(s.endsWith('e-87')).toBe(true);
  });

  test('exp(-80) ≥ 48 correct digits', () => {
    const s = new BigDecimal('-80').exp().toString();
    expect(s.startsWith('1.804851387845415172312128357350027421171103097839')).toBe(true);
    expect(s.endsWith('e-35')).toBe(true);
  });

  test('exp(80) ≥ 48 correct digits', () => {
    const s = new BigDecimal('80').exp().toString();
    expect(s.startsWith('5.540622384393510052571173395831661292485672883268')).toBe(true);
    expect(s.endsWith('e+34')).toBe(true);
  });

  test('exp(700) ≥ 48 correct digits', () => {
    const s = new BigDecimal('700').exp().toString();
    expect(s.startsWith('1.014232054735004509455329595231267615204679572243')).toBe(true);
    expect(s.endsWith('e+304')).toBe(true);
  });

  test('exp(-700) ≥ 48 correct digits', () => {
    const s = new BigDecimal('-700').exp().toString();
    expect(s.startsWith('9.859676543759770856705372947849465105115600181400')).toBe(true);
    expect(s.endsWith('e-305')).toBe(true);
  });

  test('exp(1e16) is finite with the exact decimal exponent', () => {
    // ⌊1e16 / ln 10⌋ = 4342944819032518 — still a safe-integer exponent.
    const r = new BigDecimal('1e16').exp();
    expect(r.isFinite()).toBe(true);
    expect(decimalExponentOf(r)).toBe(4342944819032518);
  });

  test('exp saturates at the representational exponent bound', () => {
    // Beyond |x/ln 10| > Number.MAX_SAFE_INTEGER the decimal exponent of the
    // result is not exactly representable: saturate to +Infinity / 0
    // (documented policy), consistent with exp(±Infinity).
    const big = new BigDecimal('2.1e16').exp();
    expect(big.isFinite()).toBe(false);
    expect(big.isNaN()).toBe(false);
    expect(big.significand > 0n).toBe(true);

    expect(new BigDecimal('-2.1e16').exp().isZero()).toBe(true);

    // Astronomically large arguments saturate without building
    // magnitude-sized working bigints.
    const huge = new BigDecimal('1e9999').exp();
    expect(huge.isFinite()).toBe(false);
    expect(huge.significand > 0n).toBe(true);
    expect(new BigDecimal('-1e9999').exp().isZero()).toBe(true);
  });
});

describe('D6: ln at large magnitudes', () => {
  // This computation used to hang forever (fpln(0n) sqrt-reduction loop);
  // if the fix regresses, the jest per-test timeout will catch it.
  test('ln(1e-100) = -100·ln(10) to full precision', () => {
    const r = new BigDecimal('1e-100').ln();
    expect(
      r.toString().startsWith('-230.258509299404568401799145468436420760110148862')
    ).toBe(true);

    const expected = new BigDecimal('10').ln().mul(-100);
    expect(r.sub(expected).abs().lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('ln(1e+100) = +100·ln(10) to full precision', () => {
    expect(
      new BigDecimal('1e100')
        .ln()
        .toString()
        .startsWith('230.258509299404568401799145468436420760110148862')
    ).toBe(true);
  });

  test('ln(1e±300) = ±300·ln(10) to full precision', () => {
    const prefix = '690.775527898213705205397436405309262280330446588';
    expect(new BigDecimal('1e300').ln().toString().startsWith(prefix)).toBe(true);
    expect(new BigDecimal('1e-300').ln().toString().startsWith('-' + prefix)).toBe(
      true
    );
  });

  test('ln(2) to full precision', () => {
    expect(
      new BigDecimal('2')
        .ln()
        .toString()
        .startsWith('0.69314718055994530941723212145817656807550013436')
    ).toBe(true);
  });
});

describe('D6: exp/ln round-trips across 200 orders of magnitude', () => {
  test('exp(ln(x)) ≈ x for x spanning 1e-100 .. 1e100', () => {
    for (const s of ['1e-100', '3.7e-50', '0.5', '3.7', '4.2e50', '1e100']) {
      const x = new BigDecimal(s);
      expect(relClose(x.ln().exp(), x, '1e-45')).toBe(true);
    }
  });

  test('ln(exp(x)) ≈ x for large-magnitude x', () => {
    for (const s of ['-200', '-80', '80', '200', '700', '-700']) {
      const x = new BigDecimal(s);
      expect(x.exp().ln().sub(x).abs().lt(new BigDecimal('1e-44'))).toBe(true);
    }
  });
});

describe('D6: sqrt range reduction', () => {
  test('sqrt of tiny values does not underflow to 0', () => {
    expect(new BigDecimal('1e-100').sqrt().toString()).toBe('1e-50');
    expect(new BigDecimal('4e-100').sqrt().toString()).toBe('2e-50');
  });

  test('sqrt(2e-90) = sqrt(2)·1e-45 to full precision', () => {
    const s = new BigDecimal('2e-90').sqrt().toString();
    expect(s.startsWith('1.414213562373095048801688724209698078569671875376')).toBe(true);
    expect(s.endsWith('e-45')).toBe(true);
  });

  test('sqrt(2e300) = sqrt(2)·1e+150 to full precision', () => {
    const s = new BigDecimal('2e300').sqrt().toString();
    expect(s.startsWith('1.414213562373095048801688724209698078569671875376')).toBe(true);
    expect(s.endsWith('e+150')).toBe(true);
  });

  test('sqrt round-trips at full relative precision for tiny/huge x', () => {
    for (const s of ['1.7e-123', '5e-7', '9.4e211']) {
      const x = new BigDecimal(s);
      const root = x.sqrt();
      expect(relClose(root.mul(root), x, '1e-48')).toBe(true);
    }
  });
});

describe('D6: cbrt range reduction', () => {
  test('cbrt of tiny values does not underflow to 0', () => {
    expect(new BigDecimal('8e-99').cbrt().toString()).toBe('2e-33');
    expect(new BigDecimal('-8e-99').cbrt().toString()).toBe('-2e-33');
    expect(new BigDecimal('1e-300').cbrt().toString()).toBe('1e-100');
  });

  test('cbrt round-trips at full relative precision for tiny/huge x', () => {
    for (const s of ['2e-61', '3.1e-200', '7e155']) {
      const x = new BigDecimal(s);
      const root = x.cbrt();
      expect(relClose(root.mul(root).mul(root), x, '1e-47')).toBe(true);
    }
  });
});

describe('D6: precision sweep (20/50/100 digits)', () => {
  // References computed independently (Python decimal, 115 digits).
  const EXP_M200 =
    '1.383896526736737530648681456979084685403047582339477209393925353112436030450992987808798982287027040947149891771217e-87';
  const LN_1EM100 =
    '-230.2585092994045684017991454684364207601101488628772976033327900967572609677352480235997205089598298341967784042286';
  const SQRT_2 =
    '1.414213562373095048801688724209698078569671875376948073176679737990732478462107038850387534327641572735013846230912';

  test.each([20, 50, 100])('precision %i', (prec) => {
    BigDecimal.precision = prec;
    expect(
      digitsAgree(new BigDecimal('-200').exp().toString(), EXP_M200)
    ).toBeGreaterThanOrEqual(prec - 2);
    expect(
      digitsAgree(new BigDecimal('1e-100').ln().toString(), LN_1EM100)
    ).toBeGreaterThanOrEqual(prec - 2);
    expect(
      digitsAgree(new BigDecimal('2e-90').sqrt().toString(), SQRT_2)
    ).toBeGreaterThanOrEqual(prec - 2);
  });
});

describe('D6: trig/hyperbolic small arguments', () => {
  test('tiny arguments return x, not a wrong exact 0', () => {
    // f(x) = x·(1 + O(x²)): at 50 digits, f(1e-100) is exactly 1e-100.
    for (const fn of ['sin', 'tan', 'atan', 'asin', 'sinh', 'tanh'] as const) {
      expect(new BigDecimal('1e-100')[fn]().toString()).toBe('1e-100');
      expect(new BigDecimal('-1e-100')[fn]().toString()).toBe('-1e-100');
    }
    expect(new BigDecimal('1e-100').cos().toString()).toBe('1');
    expect(new BigDecimal('1e-100').cosh().toString()).toBe('1');
  });

  // References: x ± x³/6 etc. (Python decimal, 60 digits); the small-argument
  // working-precision compensation keeps full relative precision where the
  // absolute-precision bridge used to truncate ~|e| leading digits.
  test('small (not tiny) arguments keep full relative precision', () => {
    const x20 = new BigDecimal('1.2345678901234567890123456789e-20');
    expect(
      x20.sin().toString().startsWith('1.23456789012345678901234567889999999999996863872')
    ).toBe(true);
    expect(
      x20.atan().toString().startsWith('1.23456789012345678901234567889999999999993727745')
    ).toBe(true);
    expect(
      x20.asin().toString().startsWith('1.23456789012345678901234567890000000000003136127')
    ).toBe(true);

    const x15 = new BigDecimal('1.2345678901234567890123456789e-15');
    expect(
      x15.sinh().toString().startsWith('1.23456789012345678901234567890031361272872560962')
    ).toBe(true);
    expect(
      x15.tanh().toString().startsWith('1.23456789012345678901234567889937277454254878074')
    ).toBe(true);
  });
});

describe('D6: trig/hyperbolic large arguments', () => {
  test('sin/cos(1e300) reduce mod 2π at full precision', () => {
    // References computed independently (Python decimal, 400-digit π).
    expect(
      new BigDecimal('1e300')
        .sin()
        .toString()
        .startsWith('-0.98575042516037699660904753142989546907771531256')
    ).toBe(true);
    expect(
      new BigDecimal('1e300')
        .cos()
        .toString()
        .startsWith('-0.16821444437424507285187566443555584453305088766')
    ).toBe(true);
  });

  test('trig of huge arguments reduces via on-demand π (no longer NaN)', () => {
    // mod-2π reduction of 10^3000 needs ~3000 digits of π. Beyond the ~2370
    // stored digits, π is now computed on demand (Chudnovsky), so the result
    // is the correct value rather than NaN. Validated against an independent
    // reduction (1e3000 − ⌊1e3000/2π⌋·2π) computed at 3200 digits.
    BigDecimal.precision = 50;
    const x = new BigDecimal('1e3000');
    expect(x.sin().isNaN()).toBe(false);
    expect(x.cos().isNaN()).toBe(false);

    BigDecimal.precision = 3200;
    const twoPi = BigDecimal.PI.mul(2);
    const k = x.div(twoPi).floor();
    const r = x.sub(k.mul(twoPi));
    const refSin = r.sin().toPrecision(50).toString();
    const refCos = r.cos().toPrecision(50).toString();
    BigDecimal.precision = 50;
    expect(x.sin().toString()).toBe(refSin);
    expect(x.cos().toString()).toBe(refCos);
  });

  test('trig past the on-demand π cap still reports NaN', () => {
    // An absurd magnitude would need >1e6 digits of π to reduce — capped.
    expect(new BigDecimal('1e2000000').sin().isNaN()).toBe(true);
    expect(new BigDecimal('1e2000000').cos().isNaN()).toBe(true);
  });

  test('tanh of huge arguments rounds to ±1 (and terminates)', () => {
    // Used to attempt exp(2e9) − 1 with exponent alignment, building a
    // ~10⁹-digit bigint.
    expect(new BigDecimal('1e9').tanh().toString()).toBe('1');
    expect(new BigDecimal('-1e9').tanh().toString()).toBe('-1');
  });

  test('sinh/cosh of large arguments avoid exponent-alignment blowup', () => {
    const s = new BigDecimal('1e6').sinh();
    // log10(e^1e6 / 2) = 1e6/ln 10 − log10 2 → decimal exponent 434294
    expect(decimalExponentOf(s)).toBe(434294);
    expect(new BigDecimal('1e6').cosh().eq(s)).toBe(true);
    expect(new BigDecimal('-1e6').sinh().eq(s.neg())).toBe(true);
  });
});

// Wave-4 NU-P1 numeric-precision fixes. References independently computed with
// mpmath at ≥80 guard digits (from the exact decimal inputs), not from the code
// under test. Each asserts full working precision where the old code lost
// −log10(result) digits to cancellation.
describe('NU-P1 precision fixes (mpmath-pinned)', () => {
  test('NU-P1-4: pow integer path carries guard digits through the ladder', () => {
    BigDecimal.precision = 34;
    // 0.999999999999^1e6 was wrong from digit ~28 (per-squaring rounding).
    const s = new BigDecimal('0.999999999999').pow(1000000).toString();
    expect(s).toBe('0.9999990000004999993333338749994083');
    BigDecimal.precision = 50;
  });

  test('NU-P1-5: acos near +1 is cancellation-free', () => {
    // acos(1 − 1e-40): result ≈ 1.414e-20, needs the half-angle identity.
    const s = new BigDecimal(
      '0.9999999999999999999999999999999999999999'
    )
      .acos()
      .toString();
    expect(
      digitsAgree(s, '1.41421356237309504880168872420969807856968366049e-20')
    ).toBeGreaterThanOrEqual(47);
  });

  test('NU-P1-5: acos near +1 (1 − 1e-20)', () => {
    const s = new BigDecimal('0.99999999999999999999').acos().toString();
    expect(
      digitsAgree(s, '1.4142135623730950488028672355116756577770092676309e-10')
    ).toBeGreaterThanOrEqual(48);
  });

  test('NU-P1-5: acos near −1 via the mirror identity', () => {
    const s = new BigDecimal('-0.999999999999999999999999999999')
      .acos()
      .toString();
    expect(
      digitsAgree(s, '3.1415926535897918242490810101844540825084451895592')
    ).toBeGreaterThanOrEqual(48);
  });

  test('NU-P1-6: cos near a zero sizes the guard to the cancellation', () => {
    // cos of π/2 truncated to 40 digits ≈ 5.8e-40; a fixed 15-digit guard left
    // only ~22 correct digits.
    const s = new BigDecimal('1.570796326794896619231321691639751442098')
      .cos()
      .toString();
    expect(
      digitsAgree(s, '5.8469968755291048747229615390820314310449931401741e-40')
    ).toBeGreaterThanOrEqual(48);
  });

  test('NU-P1-6: tan near a pole sizes the guard to the cancellation', () => {
    const s = new BigDecimal('1.570796326794896619231321691639751442098')
      .tan()
      .toString();
    expect(
      digitsAgree(s, '1710279689365334692301700436803735939673.6227591018')
    ).toBeGreaterThanOrEqual(48);
  });

  test('NU-P1-6: cos/tan away from zeros unaffected', () => {
    expect(
      digitsAgree(
        new BigDecimal('0.5').cos().toString(),
        '0.87758256189037271611628158260382965199164519710974'
      )
    ).toBeGreaterThanOrEqual(48);
    expect(
      digitsAgree(
        new BigDecimal('0.5').tan().toString(),
        '0.54630248984379051325517946578028538329755172017979'
      )
    ).toBeGreaterThanOrEqual(48);
  });

  test('NU-P1-7: nthRoot snaps perfect powers and keeps full precision', () => {
    // Perfect powers snap to the exact integer root (no 3.999…9 tail).
    expect(new BigDecimal('64').nthRoot(3).toString()).toBe('4');
    expect(new BigDecimal('64').cbrt().toString()).toBe('4');
    expect(new BigDecimal('1024').nthRoot(10).toString()).toBe('2');
    // Non-perfect roots keep full working precision.
    expect(
      digitsAgree(
        new BigDecimal('2').nthRoot(3).toString(),
        '1.2599210498948731647672106072782283505702514647015'
      )
    ).toBeGreaterThanOrEqual(48);
    expect(
      digitsAgree(
        new BigDecimal('10').nthRoot(7).toString(),
        '1.389495494373137637129985217353011622113046714491'
      )
    ).toBeGreaterThanOrEqual(48);
  });
});

// The cos/tan cancellation guard (NU-P1-6) escalates working precision only
// when the result is near a zero/pole. This battery pins, at four precisions,
// that (a) benign O(1) arguments stay full-precision on the single base-guard
// pass (the fast path — no redundant escalation), and (b) near-cancellation
// arguments still escalate to full precision. References independently computed
// with mpmath at ≥ target+40 guard digits from the exact decimal inputs.
describe('cos/tan conditional cancellation guard (mpmath-pinned, 15/21/50/100)', () => {
  // [fn, input, { precision: expected-value }]
  const CASES: [string, string, Record<number, string>][] = [
    // Benign — must reach full precision on the base-guard pass alone.
    [
      'cos',
      '1',
      {
        15: '0.540302305868140',
        21: '0.540302305868139717401',
        50: '0.54030230586813971740093660744297660373231042061792',
        100: '0.5403023058681397174009366074429766037323104206179222276700972553811003947744717645179518560871830893',
      },
    ],
    [
      'sin',
      '1',
      {
        15: '0.841470984807897',
        21: '0.841470984807896506653',
        50: '0.84147098480789650665250232163029899962256306079837',
        100: '0.8414709848078965066525023216302989996225630607983710656727517099919104043912396689486397435430526959',
      },
    ],
    [
      'tan',
      '1',
      {
        15: '1.55740772465490',
        21: '1.55740772465490223051',
        50: '1.5574077246549022305069748074583601730872507723815',
        100: '1.557407724654902230506974807458360173087250772381520038383946605698861397151727289555099965202242984',
      },
    ],
    // Near-cancellation — π/2 truncated to 20 digits; cos → 3.1e-20 (loss ≈ 20).
    // The base 15-digit guard alone would leave < target correct digits, so the
    // guard must escalate. tan at the same point cancels via cos → ±huge.
    [
      'cos',
      '1.5707963267948966192',
      {
        15: '3.13216916397514e-20',
        21: '3.13216916397514420986e-20',
        50: '3.1321691639751442098584699687552910487467174804835e-20',
        100: '3.132169163975144209858469968755291048746717480483481011732258821416887871047812359698146213069706542e-20',
      },
    ],
    [
      'tan',
      '1.5707963267948966192',
      {
        15: '3.19267557928086e+19',
        21: '3.19267557928086302882e+19',
        50: '3.1926755792808630288234945910964343187344695164181e+19',
        100: '3.192675579280863028823494591096434318734469516418107556059802200367660156971880415661214844125432664e+19',
      },
    ],
    // Near a zero of sin — π truncated to 20 digits; sin → -3.7e-20 (loss ≈ 20).
    [
      'sin',
      '3.1415926535897932385',
      {
        15: '-3.73566167204971e-20',
        21: '-3.73566167204971158028e-20',
        50: '-3.7356616720497115802830600624894179025046719061066e-20',
        100: '-3.735661672049711580283060062489417902504671906106645059802258436714202294171520925220076732740613175e-20',
      },
    ],
  ];

  const saved = BigDecimal.precision;
  afterAll(() => {
    BigDecimal.precision = saved;
  });

  for (const [fn, input, refs] of CASES) {
    for (const p of [15, 21, 50, 100]) {
      test(`${fn}(${input}) @${p}`, () => {
        BigDecimal.precision = p;
        const x = new BigDecimal(input);
        const got = (
          fn === 'cos' ? x.cos() : fn === 'sin' ? x.sin() : x.tan()
        ).toString();
        // Allow a 2-ulp slack on the least-significant digits.
        expect(digitsAgree(got, refs[p])).toBeGreaterThanOrEqual(p - 2);
      });
    }
  }
});
