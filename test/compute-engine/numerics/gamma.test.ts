import { Complex } from 'complex.js';
import { BigDecimal } from '../../../src/big-decimal';
import { ComputeEngine } from '../../../src/compute-engine';
import { bernoulliRational } from '../../../src/compute-engine/numerics/bernoulli';
import { gamma as gammaComplex } from '../../../src/compute-engine/numerics/numeric-complex';
import {
  gamma,
  bigDigamma,
  bigGamma,
  bigPolygamma,
  bigTrigamma,
  computeBernoulliEven,
  getBernoulliRationals,
  gammaln,
  zeta,
} from '../../../src/compute-engine/numerics/special-functions';
import { expectRelativeAccuracy } from '../../big-decimal/precision-test-helpers';

describe('Digamma near its positive zero', () => {
  test.each([
    [
      '1.46163214496836234126265954232572132846819620400644635129598840859878644035379181',
      '-9.6769576714002425127187476169943760207591204779589e-78',
    ],
    [
      '1.46163214496836234126265954232572132846819620400644635129598840859878644035381181',
      '9.6764872375521808958301476171986387874660238575843e-78',
    ],
  ])('keeps all the digits of the decimal argument %s', (argument, expected) => {
    // mpmath at 240 digits, rounded to 50.
    const ce = new ComputeEngine({ precision: 50 });
    expect(bigDigamma(ce, new BigDecimal(argument), 50).toString()).toBe(
      expected
    );
    expect(ce.expr(['Digamma', { num: argument }]).N().bignumRe?.toString()).toBe(
      expected
    );
  });

  test('recomputes a rational argument at the precision required by cancellation', () => {
    const ce = new ComputeEngine({ precision: 50 });
    const argument = ce.number([
      1461632144968362341262659542335n,
      1000000000000000000000000000007n,
    ]);
    // mpmath at 240 digits, rounded to 50.
    const expected = '-9.2195310222820894577557035027463163147222860561273e-31';
    expect(ce.function('Digamma', [argument]).N().bignumRe?.toString()).toBe(
      expected
    );
    expect(
      ce.function('PolyGamma', [ce.Zero, argument]).N().bignumRe?.toString()
    ).toBe(expected);
  });
});

describe('Digamma near its negative zeros (CE-2430)', () => {
  test.each([
    [
      '-0.50408300826445540925826930453330249895538518236857984517726958450959383371347886',
      '4.1352332661232897642434999628805456238240762655987e-80',
    ],
    [
      '-0.50408300826445540925826930453330249895538518236857984517726958450959383371347887',
      '-4.8045652926688447330663918262236255460666807660422e-80',
    ],
  ])('resolves cancellation at %s', (argument, expected) => {
    // mpmath at 250 digits, rounded to 50.
    const ce = new ComputeEngine({ precision: 50 });
    expect(bigDigamma(ce, new BigDecimal(argument), 50).toString()).toBe(
      expected
    );
    expect(ce.expr(['Digamma', { num: argument }]).N().bignumRe?.toString()).toBe(
      expected
    );
  });

  test.each([
    [
      -5040830082648n,
      10000000000007n,
      '7.3908569258691700672850957641829228530758981892992e-14',
    ],
    [
      -99999999999999999999999999999999999987597867525331098795207605567584720737747627n,
      1000000000000000000000000000000000000000000017n,
      '-7.9826363044071488366936777714447073293882856410129e-44',
    ],
  ])('rereads the rational %s/%s at sufficient precision', (n, d, expected) => {
    // mpmath at 290 digits, rounded to 50.
    const ce = new ComputeEngine({ precision: 50 });
    const argument = ce.number([n, d]);
    expect(ce.function('Digamma', [argument]).N().bignumRe?.toString()).toBe(
      expected
    );
    expect(
      ce.function('PolyGamma', [ce.Zero, argument]).N().bignumRe?.toString()
    ).toBe(expected);
  });

  test.each([
    ['-1.25', '3.7141391202135278303731132371828193068299249606669'],
    [
      '-0.999999999999999999999999999999999999999999999',
      '-9.9999999999999999999999999999999999999999999957722e+44',
    ],
  ])('uses one pass away from a zero at %s', (argument, expected) => {
    const ce = new ComputeEngine({ precision: 50 });
    const readAgain = jest.fn(() => undefined);
    expect(
      bigDigamma(ce, new BigDecimal(argument), 50, readAgain).toString()
    ).toBe(expected);
    expect(readAgain).not.toHaveBeenCalled();
  });
});

describe('real Gamma kernel accuracy and range', () => {
  test('machine Γ(n) is bit-exact at integer arguments (= (n-1)!)', () => {
    // Regression: the Lanczos factor Γ(1) ≈ 1 - 3e-16 used to poison the
    // otherwise-exact integer product (Γ(5) returned 23.999999999999993).
    let factorial = 1;
    for (let n = 1; n <= 19; n++) {
      expect(gamma(n)).toBe(factorial);
      factorial *= n;
    }
  });

  test('machine Γ(z) is within 2 ulp at sample points of [1/2, 2) and through the recurrence (CE-206)', () => {
    // References from the bignum Γ at 30 digits; each argument is exact in
    // binary. The Lanczos kernel that the Taylor polynomial of 1/Γ(1 + x)
    // replaced was 5 ulp off at 3/2. `ulpsOf` counts in units of |ref|·2⁻⁵³,
    // which is at most one ulp, so the bound is at most 2 ulp.
    const cases: Array<[number, number]> = [
      [0.5625, 1.58194556776012356475],
      [0.75, 1.22541670246517764513],
      [1.25, 0.906402477055477077983],
      [1.5, 0.886226925452758013649],
      [1.75, 0.919062526848883233847],
      [1.875, 0.953445812745034832346],
      [2.5, 1.32934038817913702047],
      [10.25, 639232.598779576794284],
    ];
    for (const [z, expected] of cases)
      expect(ulpsOf(gamma(z), expected)).toBeLessThanOrEqual(2);
  });

  test('machine ζ(s) at a negative non-integer gets the accuracy of Γ (CE-206)', () => {
    // ζ(s) = 2^s π^(s−1) sin(πs/2) Γ(1 − s) ζ(1 − s): Γ(3/2) was the factor
    // that put ζ(−1/2) 4 ulp off.
    const cases: Array<[number, number]> = [
      [-0.5, -0.207886224977354566017],
      [-2.5, 0.00851692877785033054236],
    ];
    for (const [s, expected] of cases)
      expect(ulpsOf(zeta(s), expected)).toBeLessThanOrEqual(2);
  });

  test('machine Γ(z) near a negative integer and past the reflection overflow', () => {
    const cases: [number, number][] = [
      [-1.000001, 999999.57729934337931],
      [-0.999999, -1000000.4227569912748],
      [-2.0000001, -4999999.5467908204879],
      [-3.0001, 1666.4573519137095329],
      [-10.000000001, -275.57316879075266264],
      [-170.9999, -8.0620470501669080858e-306],
      [-171.0001, 8.0537561394733231167e-306],
    ];
    for (const [z, expected] of cases)
      expect(Math.abs(gamma(z) / expected - 1)).toBeLessThan(1e-12);
  });

  test('Γ(z) keeps full relative accuracy for large positive reals', () => {
    const cases: Array<[number, number]> = [
      [40.5, 1.2860502482549915e47],
      [46.5, 8.091157444918836e56],
      [80.5, 7.989215727687125e117],
      [140.5, 1.1367323214599712e240],
      [170.5, 5.56209241456e305],
    ];
    for (const [z, expected] of cases) {
      const actual = gamma(z);
      expect(Math.abs(actual / expected - 1)).toBeLessThan(5e-15);
    }
  });

  test('machine Γ(z) is finite up to the overflow threshold (CE-2340)', () => {
    // The product residue·…·(z − 1) overflows at these points, but Γ(z) does
    // not. References from the bignum Γ at 40 digits; each argument is exact
    // in binary.
    const cases: Array<[number, number]> = [
      [171.623046875, 1.785439238320852e308],
      [171.6240234375, 1.7944280199058900478e308],
      [171.62432861328125, 1.7972462861176822486e308],
    ];
    for (const [z, expected] of cases)
      expect(Math.abs(gamma(z) / expected - 1)).toBeLessThan(5e-15);

    expect(Number.isFinite(gamma(171.6243769563027))).toBe(true);
    expect(gamma(171.6243769563028)).toBe(Infinity);

    const ce = new ComputeEngine({ precision: 'machine' });
    const value = ce.expr(['Gamma', 171.624]).N().re;
    expect(Math.abs(value / 1.7942117599248544e308 - 1)).toBeLessThan(1e-13);
  });
});

describe('real bignum trigamma recurrence', () => {
  const precision = 50;
  const ce = new ComputeEngine({ precision });

  test('preserves the leading reciprocal square for a tiny argument', () => {
    const value = bigTrigamma(ce, new BigDecimal('2.5e-2000000'), precision);
    expect(value.toString()).toBe('1.6e+3999999');
  });

  // mpmath at 160 digits, rounded to 50.
  const fraction =
    '3123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789';
  test.each([
    [`0.${fraction}`, '11.369759515419541739464421573817860625879405383556'],
    [`12.${fraction}`, '0.084606756372235252469287431212073301864734123075306'],
    ['73.5', '0.013698415935907818020022078115674925660692962968182'],
    [`73.${'9'.repeat(100)}`, '0.01360523231738567365335942280455787646835424561747'],
  ])('matches the reference for ψ₁(%s)', (x, expected) => {
    const value = bigTrigamma(ce, new BigDecimal(x), precision);
    expect(value.toString()).toBe(expected);
  });
});

describe('bigGamma past the exponent range (CE-180.3)', () => {
  test('a result smaller than the smallest number is NaN, not 0', () => {
    const v = bigGamma({}, new BigDecimal('-1000000000000000.5'), 21);
    expect(v.isNaN()).toBe(true);
    // Just inside the range, the value is still computed.
    const w = bigGamma({}, new BigDecimal('-100000000000000.5'), 21);
    expect(w.isNaN()).toBe(false);
    expect(w.isZero()).toBe(false);
  });
});

describe('complex gamma at a large argument (CE-192)', () => {
  // Reference values from mpmath at 30 digits.
  test.each([
    [54.731, 0, 7.8797874499767954e70, 0],
    [120.3, 0.5, -1.7139346435729035e197, 1.5924680903037904e197],
    [80.5, 0.25, 3.654391175236337e117, 7.100925854972333e117],
  ])('Γ(%p + %pi) has a small relative error', (re, im, er, ei) => {
    const g = gammaComplex(new Complex(re, im));
    const err = Math.hypot(g.re - er, g.im - ei) / Math.hypot(er, ei);
    // On the real axis the error was 1.9e-14 before the argument was shifted
    // down; with the shift it is 7e-15.
    expect(err).toBeLessThan(im === 0 ? 1e-14 : 3e-14);
  });
});

/** |got − ref| in units of ulp(ref) for doubles. */
function ulpsOf(got: number, ref: number): number {
  if (got === ref) return 0;
  return Math.abs(got - ref) / (Math.abs(ref) * (Number.EPSILON / 2));
}

describe('machine log Gamma accuracy', () => {
  // mpmath dps=25: loggamma(z)
  const REFS: [number, number][] = [
    [1.5, -0.1207822376352452223455184],
    [10, 12.80182748008146961120772],
    [50, 144.5657439463448860089184],
    [100, 359.134205369575398776044],
    [170, 701.4372638087370853464547],
    [300, 1409.202067470411787487377],
  ];

  test.each(REFS)('gammaln(%p) within 4 ulp or 3e-16 absolute', (z, ref) => {
    // 4 ulp matches the nightly MACHINE_ULP bar for the Wave-3 kernels
    // (observed: ≤3.75 ulp ≈ 15.7 digits; was ~10.5 digits). The
    // absolute-error alternative covers small z where ln Γ ≈ 0 and the
    // relative ulp metric inflates (ln Γ has zeros at z = 1, 2); an absolute
    // error ≤ 3e-16 in ln Γ means exp(gammaln) — the downstream consumer —
    // is correct to ~2.7 ulp.
    const got = gammaln(z);
    const okUlp = ulpsOf(got, ref) <= 4;
    const okAbs = Math.abs(got - ref) <= 3e-16;
    expect(okUlp || okAbs).toBe(true);
  });

  test('gammaln(1) and gammaln(2) are exactly 0', () => {
    expect(gammaln(1)).toBe(0);
    expect(gammaln(2)).toBe(0);
  });

  test('gamma(150.5) via exp(gammaln) to ≥ 12.5 digits', () => {
    // mpmath dps=25: gamma(150.5) = 4.661072627097377918444637e+261
    // (was ~10.5 digits with the 3-term Stirling gammaln)
    const REF = 4.661072627097377918444637e261;
    expect(Math.abs(gamma(150.5) / REF - 1)).toBeLessThan(3e-13);
  });

});

describe('arbitrary-precision Gamma', () => {
  // Gamma(n) = (n - 1)! for positive integers.
  test.each([50, 100, 500])(
    'has exact integer values at %i digits',
    (precision) => {
      const ce = new ComputeEngine({ precision });
      let factorial = 1n;
      for (let n = 1; n <= 20; n++) {
        const actual = bigGamma(ce, new BigDecimal(n), precision);
        expect(actual.toBigInt()).toBe(factorial);
        expect(actual.isInteger()).toBe(true);
        factorial *= BigInt(n);
      }
    }
  );

  // With 24 guard digits these inputs shift by 15, 16, 17, 66, 67 and 257.
  // They cover all quartic tails and a deadline-check boundary. References
  // are mpmath Gamma at 100 extra digits, rounded to the requested precision.
  test.each<[string, number, string]>([
    [
      '59.125', 50,
      '3.9095312381140790710235703718907483451992589109334e+78',
    ],
    [
      '58.125', 50,
      '6.7260752483683080791803361236830079057191551155843e+76',
    ],
    [
      '57.125', 50,
      '1.177431115688106447121284222964202696843615775157e+75',
    ],
    [
      '8.125', 50,
      '6490.8642321473465798559976465536495223880716076868',
    ],
    [
      '7.125', 50,
      '910.99848872243460769908738898998589787902759406131',
    ],
    [
      '7.125', 240,
      '910.998488722434607699087388989985897879027594061308515213511464' +
        '9123146412806669767272298389418348423723963324553470884640228248' +
        '1778750196881787239530290464219738730815143118293057106911327528' +
        '2856216120105275616956228072415516403176187846519',
    ],
  ])(
    'rounds Γ(%s) at %i digits across shift-product boundaries',
    (z, p, expected) => {
      const context = { _deadline: Infinity, _deadlineFrame: undefined };
      const result = bigGamma(context, new BigDecimal(z), p);
      expect(result.eq(new BigDecimal(expected))).toBe(true);
    }
  );

  test.each([50, 100, 500])(
    'matches the half-integer identities at %i digits',
    (precision) => {
      const ce = new ComputeEngine({ precision });
      const work = precision + 50;
      const rootPi = BigDecimal.pi(work).sqrt(work);
      const half = bigGamma(ce, BigDecimal.HALF, precision);
      const threeHalves = bigGamma(ce, new BigDecimal('1.5'), precision);
      expectRelativeAccuracy(half, rootPi, precision - 1);
      expectRelativeAccuracy(threeHalves, rootPi.div(2, work), precision - 1);
    }
  );
});

describe('higher-order polygamma', () => {
  test.each([
    [
      'order comparable to the working precision',
      200,
      224,
      '224.125',
      '-1.22203333204793830470330019233920444534037421649521083611774997366' +
        '31353226737278995592952567326559518593630952076794558003026503673100' +
        '69178936947495647146218814977327561540374433787404135486887825702518' +
        '74e-98',
    ],
    [
      'an argument too large for the fixed-point grid',
      50,
      2,
      '1.123e10000',
      '-7.92940293974684588174564219837938862717453963868882564e-20001',
    ],
    [
      'cancelling terms at a negative half-integer',
      100,
      1000,
      '-1.5',
      '-1.84797265872726381747480143350667305444841029311644411093166563941' +
        '54847218570239922659835734245369088652e+2169',
    ],
    [
      'cancelling terms very close to a negative half-integer',
      100,
      100,
      '-1.5000000000000000000000000000001',
      '-9.55904666838322451090024932654942566392110425341098502394245709887' +
        '5351633830941251333355968739034799e+159',
    ],
    [
      'cancelling terms that lose more digits than the working precision',
      60,
      100,
      '-2.49999999999999999999999999999999999999999999999999999999999999' +
        '999999999999999999',
      '9.55904656387964284397272316002648298367157451505728235731814e+110',
    ],
    [
      'a distance to a half-integer that the guard digits round away',
      100,
      1000,
      `-1.5${'0'.repeat(198)}1`,
      '-3.45274059205839811100271983614255222889215893264704154165579835644' +
        '8478609706446759263900488142801773e+2672',
    ],
    [
      'an integral-bound cutoff at the maximum order',
      200,
      10000,
      '50.125',
      '-1.62316942237231559776543727462690564622284604270124672027935301083' +
        '51536934678009417263129845123953435915308709110767813056522570078933' +
        '51225965136042183154872207319466124221341987737834478096401303290767' +
        '85e+18657',
    ],
  ] as const)(
    'preserves relative accuracy for %s',
    (_, precision, order, x, expected) => {
      const ce = new ComputeEngine({ precision });
      const value = bigPolygamma(
        ce,
        new BigDecimal(order),
        new BigDecimal(x),
        precision
      );
      // References computed with mpmath 1.3.0 at 65 extra digits.
      expectRelativeAccuracy(value, new BigDecimal(expected), precision - 1);
    }
  );

  test('declines a cancellation that needs more than the maximum guard digits', () => {
    // Two evaluations would agree on ψ₁₀₀₀(−1.5), as each rounds away the
    // distance 10⁻⁵⁴¹; the value is about −3.45e+2330.
    const ce = new ComputeEngine({ precision: 50 });
    const x = new BigDecimal(`-1.5${'0'.repeat(540)}1`);
    expect(bigPolygamma(ce, new BigDecimal(1000), x, 50).isNaN()).toBe(true);
  });

  test('checks the evaluation budget while shifting a large negative argument', () => {
    const ce = new ComputeEngine({ precision: 50 });
    expect(() =>
      ce.withStepBudget({ steps: 2 }, () =>
        bigPolygamma(ce, BigDecimal.TWO, new BigDecimal('-10000.25'), 50)
      )
    ).toThrow('Step budget exhausted');
  });
});

// ================================================================
// Bernoulli number computation
// ================================================================

describe('Bernoulli number computation', () => {
  test('large Gamma builds extend a cached Bernoulli prefix and round the last digits', () => {
    const context = { _deadline: Infinity, _deadlineFrame: undefined };
    const prefix = getBernoulliRationals(context, 736);
    const x = new BigDecimal('1.25');
    // Interrupt after the tangent recurrence has reconstructed the old
    // column and started extending it. Only completed batches are cached.
    context._deadline = prefix.length + 10;
    let tick = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => ++tick);
    try {
      expect(() => bigGamma(context, x, 5000)).toThrow('Timeout exceeded');
    } finally {
      clock.mockRestore();
    }
    expect(getBernoulliRationals(context, 1)).toBe(prefix);
    context._deadline = Infinity;
    const result = bigGamma(context, x, 5000).toString();
    // mpmath at 5100 digits, rounded to 5000 significant digits.
    expect(result).toHaveLength(5002);
    expect(result.slice(-48)).toBe(
      '606242099929163970586913101027020797790053114742'
    );
    const grown = getBernoulliRationals(context, 1);
    expect(grown.length).toBeGreaterThan(prefix.length);
    expect(grown[prefix.length - 1]).toBe(prefix[prefix.length - 1]);
  });

  test('Gamma rounds correctly when later Stirling terms reuse a wider coefficient table', () => {
    const context = { _deadline: Infinity, _deadlineFrame: undefined };
    const x = new BigDecimal('1.25');
    bigGamma(context, x, 500);
    // 146 requested digits plus the 24 guard digits starts the narrower
    // products. Reference: mpmath Gamma at 280 digits, rounded to 146.
    const expected =
      '0.906402477055477077982671288966918000748791920720016366858344499' +
      '89247981088468228040459003418084607509036793784810517999147288102' +
      '350563999435661472';
    expect(bigGamma(context, x, 146).toString()).toBe(expected);
  });

  test('digamma rounds correctly with a wider cached Stirling table', () => {
    const ce = new ComputeEngine();
    bigGamma(ce, new BigDecimal('1.25'), 500);
    // mpmath at 250 digits, rounded to 146, where narrowing first applies.
    const expected =
      '-2.356642319020284260966561199943729360574094096926656910235303934946236' +
      '456737650576807834510529225533117547316082115519561369219427197185609536' +
      '8639';
    expect(bigDigamma(ce, new BigDecimal('0.43'), 146).toString()).toBe(expected);
  });

  test('trigamma rounds correctly with fresh and wider Stirling coefficient tables', () => {
    // mpmath at 250 digits, rounded to 146, where narrowing first applies.
    const expected =
      '0.0136984159359078180200220781156749256606929629681817617345266071284277' +
      '704107341706121198375619471419286071600838391267241118464457754380792359' +
      '71882';
    const point = new BigDecimal('73.5');
    expect(bigTrigamma(new ComputeEngine(), point, 146).toString()).toBe(expected);

    const ce = new ComputeEngine();
    bigGamma(ce, new BigDecimal('1.25'), 500);
    expect(bigTrigamma(ce, point, 146).toString()).toBe(expected);
  });

  test('a shorter Stirling series builds fewer Bernoulli numbers at the same precision', () => {
    const ce = new ComputeEngine({ precision: 200 });
    bigDigamma(ce, new BigDecimal('1.1e15'), 200);
    const shortLength = getBernoulliRationals(ce, 1).length;

    const x = new BigDecimal('1.25');
    const psi = bigDigamma(ce, x, 200);
    const fresh = bigDigamma(new ComputeEngine(), x, 200);
    expect(psi.eq(fresh)).toBe(true);
    expect(bigDigamma(ce, x, 50).eq(fresh.toPrecision(50))).toBe(true);
    expect(getBernoulliRationals(ce, 1).length).toBeGreaterThan(shortLength);
  });

  test('higher-order polygamma grows the cached series to the required precision', () => {
    const ce = new ComputeEngine({ precision: 200 });
    bigPolygamma(ce, BigDecimal.TWO, new BigDecimal('1.1e47'), 200);
    const shortLength = getBernoulliRationals(ce, 1).length;

    const value = bigPolygamma(ce, new BigDecimal(200), new BigDecimal(300), 200);
    // mpmath at 280 digits, rounded to 200.
    expect(value.toString()).toBe(
      '-2.0343035127674900862393456808644476159887738129102802395193837868871' +
        '5316023788735322821144294976141722675130273687298325517733133605152965' +
        '29424312361424158571742878880679684324867792751398853916769941e-123'
    );
    expect(getBernoulliRationals(ce, 1).length).toBeGreaterThan(shortLength);
  });

  test('exact values across all three classes of the recurrence', () => {
    expect(computeBernoulliEven(9)).toEqual([
      [1n, 6n],
      [-1n, 30n],
      [1n, 42n],
      [-1n, 30n],
      [5n, 66n],
      [-691n, 2730n],
      [7n, 6n],
      [-3617n, 510n],
      [43867n, 798n],
    ]);
  });

  test('an interrupted extension preserves the cached prefix and can be retried', () => {
    const ce = { _deadline: Infinity, _deadlineFrame: undefined };
    const prefix = getBernoulliRationals(ce, 12);
    const prefixLength = prefix.length;

    // Let several recurrence rows finish before interrupting the extension.
    let tick = 0;
    ce._deadline = 10;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => ++tick);
    try {
      expect(() => getBernoulliRationals(ce, 30)).toThrow('Timeout exceeded');
    } finally {
      clock.mockRestore();
    }
    expect(getBernoulliRationals(ce, 12)).toBe(prefix);

    ce._deadline = Infinity;
    const grown = getBernoulliRationals(ce, 30);
    expect(prefix).toHaveLength(prefixLength);
    expect(grown).toEqual(computeBernoulliEven(grown.length));
    expect(getBernoulliRationals(ce, 12)).toBe(grown);
  });

  test('all 200 reduced pairs agree with the defining Bernoulli recurrence', () => {
    const table = computeBernoulliEven(200);
    expect(table).toHaveLength(200);
    for (let i = 0; i < table.length; i++)
      expect(table[i]).toEqual(bernoulliRational(2 * (i + 1)));
  });
});
