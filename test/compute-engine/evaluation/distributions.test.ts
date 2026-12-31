import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';
import { BigDecimal } from '../../../src/big-decimal';
import {
  gammaP,
  gammaQ,
  betaRegularized,
  bigGammaP,
  bigGammaQ,
  bigBetaRegularized,
} from '../../../src/compute-engine/numerics/special-functions';

// Golden reference values below were generated with the repo's mpmath venv:
//   ./venv/bin/python3 -c "import mpmath; mpmath.mp.dps=D; \
//     P=lambda a,x: mpmath.gammainc(a,0,x,regularized=True); \
//     Q=lambda a,x: mpmath.gammainc(a,x,mpmath.inf,regularized=True); \
//     I=lambda a,b,x: mpmath.betainc(a,b,0,x,regularized=True); print(...)"

function relErr(got: number, want: number): number {
  return Math.abs(got - want) / Math.abs(want);
}

describe('regularized incomplete gamma/beta kernels', () => {
  describe('machine gammaP / gammaQ', () => {
    // P via series (x < a+1) and Q via 1−series
    test('a=3, x=1 (series branch)', () => {
      expect(relErr(gammaP(3, 1), 0.08030139707139419601119057)).toBeLessThan(
        1e-13
      );
      expect(relErr(gammaQ(3, 1), 0.9196986029286058039888094)).toBeLessThan(
        1e-13
      );
    });

    // Q via continued fraction (x ≥ a+1) and P via 1−CF
    test('a=3, x=10 (continued-fraction branch)', () => {
      expect(relErr(gammaP(3, 10), 0.9972306042844884240563289)).toBeLessThan(
        1e-13
      );
      expect(relErr(gammaQ(3, 10), 0.002769395715511575943671082)).toBeLessThan(
        1e-13
      );
    });

    test('a=0.5 (half-integer), both branches', () => {
      expect(
        relErr(gammaP(0.5, 0.5), 0.6826894921370858971704651)
      ).toBeLessThan(1e-13);
      expect(relErr(gammaQ(0.5, 2), 0.04550026389635841440056527)).toBeLessThan(
        1e-13
      );
    });

    test('a=100, x=100 (large argument, near boundary)', () => {
      expect(
        relErr(gammaP(100, 100), 0.5132987982791486648573143)
      ).toBeLessThan(1e-13);
      expect(
        relErr(gammaQ(100, 100), 0.4867012017208513351426857)
      ).toBeLessThan(1e-13);
    });

    test('a=2, x=0.1 (small x)', () => {
      expect(
        relErr(gammaP(2, 0.1), 0.004678840160444470021611702)
      ).toBeLessThan(1e-13);
    });

    test('x=0 endpoints', () => {
      expect(gammaP(3, 0)).toBe(0);
      expect(gammaQ(3, 0)).toBe(1);
    });

    test('large-x underflow is clean (a=3, x=1000)', () => {
      // Q(3,1000) ≈ 2.5e−429 underflows to 0 in double; P must round to 1.
      expect(gammaP(3, 1000)).toBe(1);
      expect(gammaQ(3, 1000)).toBe(0);
    });

    test('domain errors → NaN', () => {
      expect(gammaP(0, 1)).toBeNaN();
      expect(gammaP(-1, 1)).toBeNaN();
      expect(gammaP(3, -1)).toBeNaN();
      // a pole of Γ: 1/Γ(a) = 0, as the GammaRegularized head answers
      expect(gammaQ(0, 1)).toBe(0);
      expect(gammaQ(0, 0)).toBeNaN();
      expect(gammaP(NaN, 1)).toBeNaN();
      expect(gammaP(3, NaN)).toBeNaN();
    });

    test('P(a, +∞) = 1 and Q(a, +∞) = 0', () => {
      expect(gammaP(3, Infinity)).toBe(1);
      expect(gammaP(0.5, Infinity)).toBe(1);
      expect(gammaP(Infinity, Infinity)).toBeNaN();
      expect(gammaQ(3, Infinity)).toBe(0);
    });

    test('P + Q = 1 identity at assorted points', () => {
      for (const [a, x] of [
        [3, 1],
        [3, 10],
        [0.5, 0.5],
        [0.5, 2],
        [100, 100],
        [2, 0.1],
      ] as [number, number][]) {
        expect(relErr(gammaP(a, x) + gammaQ(a, x), 1)).toBeLessThan(1e-14);
      }
    });
  });

  describe('machine betaRegularized', () => {
    // x < (a+1)/(a+b+2): direct continued fraction. Boundary for a=2,b=3 is
    // 3/7 ≈ 0.4286, so x=0.3 is below and x=0.6 above (symmetry branch).
    test('a=2, b=3, x=0.3 (direct branch)', () => {
      expect(
        relErr(betaRegularized(0.3, 2, 3), 0.3482999999999999804156658)
      ).toBeLessThan(1e-13);
    });

    test('a=2, b=3, x=0.6 (symmetry branch)', () => {
      expect(
        relErr(betaRegularized(0.6, 2, 3), 0.8207999999999999744204615)
      ).toBeLessThan(1e-13);
    });

    test('a=2, b=3, x at the reflection boundary 3/7', () => {
      expect(
        relErr(
          betaRegularized(0.42857142857142855, 2, 3),
          0.5735110370678883398903501
        )
      ).toBeLessThan(1e-13);
    });

    test('a=0.5, b=0.5 (arcsine distribution)', () => {
      expect(
        relErr(betaRegularized(0.3, 0.5, 0.5), 0.3690101195655453750437202)
      ).toBeLessThan(1e-13);
    });

    test('a=5, b=2, x=0.9', () => {
      expect(
        relErr(betaRegularized(0.9, 5, 2), 0.8857350000000000437050396)
      ).toBeLessThan(1e-13);
    });

    test('a=100, b=100, x=0.5 = 1/2 by symmetry', () => {
      // Large equal parameters at the reflection midpoint are near the
      // double-precision floor for the continued fraction (~13 good digits).
      expect(relErr(betaRegularized(0.5, 100, 100), 0.5)).toBeLessThan(1e-12);
    });

    test('endpoints x=0 → 0, x=1 → 1', () => {
      expect(betaRegularized(0, 2, 3)).toBe(0);
      expect(betaRegularized(1, 2, 3)).toBe(1);
    });

    test('domain errors → NaN', () => {
      expect(betaRegularized(0.5, 0, 3)).toBeNaN();
      expect(betaRegularized(0.5, 2, -1)).toBeNaN();
      // outside [0, 1] the value is real only for an integer b (or a)
      expect(betaRegularized(-0.1, 2.5, 3)).toBeNaN();
      expect(betaRegularized(1.1, 2, 2.5)).toBeNaN();
      expect(betaRegularized(NaN, 2, 3)).toBeNaN();
    });

    test('I_x(a,b) + I_{1−x}(b,a) = 1 identity', () => {
      for (const [x, a, b] of [
        [0.3, 2, 3],
        [0.6, 2, 3],
        [0.3, 0.5, 0.5],
        [0.9, 5, 2],
      ] as [number, number, number][]) {
        expect(
          relErr(betaRegularized(x, a, b) + betaRegularized(1 - x, b, a), 1)
        ).toBeLessThan(1e-14);
      }
    });
  });

  describe('bignum kernels', () => {
    // BigDecimal.precision is process-global: save and restore it.
    let savedPrecision: number;
    let ce: InstanceType<typeof ComputeEngine>;
    const B = (s: string) => new BigDecimal(s);

    beforeAll(() => {
      savedPrecision = BigDecimal.precision;
      ce = new ComputeEngine();
    });
    afterAll(() => {
      BigDecimal.precision = savedPrecision;
    });

    // Relative error |got − want|/|want| as a plain number, computed with a
    // little headroom so the near-cancellation of the subtraction does not
    // itself lose the digits we are trying to measure.
    function bigRelErr(got: BigDecimal, wantStr: string): number {
      const saved = BigDecimal.precision;
      BigDecimal.precision = saved + 30;
      try {
        const want = B(wantStr);
        return got.sub(want).abs().div(want.abs()).toNumber();
      } finally {
        BigDecimal.precision = saved;
      }
    }

    describe('50-digit precision', () => {
      beforeEach(() => {
        BigDecimal.precision = 50;
      });

      // 60-digit mpmath goldens; assert agreement to ~48 digits (a few ulps
      // of the 50-digit working precision).
      test('P(3,1) series branch', () => {
        expect(
          bigRelErr(
            bigGammaP(ce, B('3'), B('1'), BigDecimal.precision),
            '0.080301397071394196011190574596347831385472172420580413730407995'
          )
        ).toBeLessThan(1e-48);
      });

      test('Q(3,10) continued-fraction branch', () => {
        expect(
          bigRelErr(
            bigGammaQ(ce, B('3'), B('10'), BigDecimal.precision),
            '0.0027693957155115759436710824491935872245130034208604631248033496'
          )
        ).toBeLessThan(1e-48);
      });

      test('P(0.5, 2) half-integer', () => {
        expect(
          bigRelErr(
            bigGammaP(ce, B('0.5'), B('2'), BigDecimal.precision),
            '0.954499736103641585599434725666933125056447552596643132032668'
          )
        ).toBeLessThan(1e-48);
      });

      test('P(100,100) large argument', () => {
        expect(
          bigRelErr(
            bigGammaP(ce, B('100'), B('100'), BigDecimal.precision),
            '0.51329879827914866485731425656402916347092514992794507395962821'
          )
        ).toBeLessThan(1e-48);
      });

      test('I_0.3(2,3) direct branch', () => {
        expect(
          bigRelErr(
            bigBetaRegularized(
              ce,
              B('0.3'),
              B('2'),
              B('3'),
              BigDecimal.precision
            ),
            '0.34830000000000000000000000000000000000000000000000000000000003'
          )
        ).toBeLessThan(1e-48);
      });

      test('I_0.6(2,3) symmetry branch', () => {
        expect(
          bigRelErr(
            bigBetaRegularized(
              ce,
              B('0.6'),
              B('2'),
              B('3'),
              BigDecimal.precision
            ),
            '0.82080000000000000000000000000000000000000000000000000000000005'
          )
        ).toBeLessThan(1e-48);
      });

      test('I_0.3(0.5,0.5) arcsine', () => {
        expect(
          bigRelErr(
            bigBetaRegularized(
              ce,
              B('0.3'),
              B('0.5'),
              B('0.5'),
              BigDecimal.precision
            ),
            '0.36901011956554538275543055877873651465472430538798006067044338'
          )
        ).toBeLessThan(1e-48);
      });

      test('I_0.4(100,100) large parameters', () => {
        expect(
          bigRelErr(
            bigBetaRegularized(
              ce,
              B('0.4'),
              B('100'),
              B('100'),
              BigDecimal.precision
            ),
            '0.002160094938055144472032463246962837390046068972996652296746663'
          )
        ).toBeLessThan(1e-48);
      });
    });

    describe('200-digit precision', () => {
      beforeEach(() => {
        BigDecimal.precision = 200;
      });

      // 210-digit mpmath goldens; assert agreement to ~198 digits.
      test('P(3,1)', () => {
        expect(
          bigRelErr(
            bigGammaP(ce, B('3'), B('1'), BigDecimal.precision),
            '0.080301397071394196011190574596347831385472172420580413730407995756346260637750491607131814135200890633431686807890011979382560518024677478433366026264753042269514081556654712378402522187135959137530700053288810105'
          )
        ).toBeLessThan(1e-197);
      });

      test('Q(3,10)', () => {
        expect(
          bigRelErr(
            bigGammaQ(ce, B('3'), B('10'), BigDecimal.precision),
            '0.0027693957155115759436710824491935872245130034208604631248033496447109647184724391808040252773028147216241913604708477380696571461519157437190681842102742886212204454622374492021810446296088179465410795850088854383'
          )
        ).toBeLessThan(1e-197);
      });

      test('P(0.5, 2)', () => {
        expect(
          bigRelErr(
            bigGammaP(ce, B('0.5'), B('2'), BigDecimal.precision),
            '0.954499736103641585599434725666933125056447552596643132032667999739047419294448503303461695848420770154976925636115409175104155957095571425952408638944835043393175406461528619918753177595069872605295863277453195'
          )
        ).toBeLessThan(1e-197);
      });

      test('P(100,100)', () => {
        expect(
          bigRelErr(
            bigGammaP(ce, B('100'), B('100'), BigDecimal.precision),
            '0.51329879827914866485731425656402916347092514992794507395962820895714163586078377811246212485160014343612125460624022991523405575984575952899146058562603507420250386181639273709723365110122853180385214908074836176'
          )
        ).toBeLessThan(1e-197);
      });

      test('I_0.3(0.5,0.5)', () => {
        expect(
          bigRelErr(
            bigBetaRegularized(
              ce,
              B('0.3'),
              B('0.5'),
              B('0.5'),
              BigDecimal.precision
            ),
            '0.36901011956554538275543055877873651465472430538798006067044339803172287280223375502188522835979933952187592862577019687251436662736618937727918664151552636372196514003902602192104321574552112810557277164979750014'
          )
        ).toBeLessThan(1e-197);
      });

      test('I_0.4(100,100)', () => {
        expect(
          bigRelErr(
            bigBetaRegularized(
              ce,
              B('0.4'),
              B('100'),
              B('100'),
              BigDecimal.precision
            ),
            '0.0021600949380551444720324632469628373900460689729966522967466661985293896437484794778819431104526698065556954104911455611308078470609185901775744602142472385544426326124861159877637580945499357184000000000000000037'
          )
        ).toBeLessThan(1e-197);
      });
    });

    describe('identities and domain', () => {
      test('P + Q = 1 (50 digits)', () => {
        BigDecimal.precision = 50;
        for (const [a, x] of [
          ['3', '1'],
          ['3', '10'],
          ['0.5', '2'],
          ['100', '100'],
        ] as [string, string][]) {
          const sum = bigGammaP(ce, B(a), B(x), BigDecimal.precision).add(
            bigGammaQ(ce, B(a), B(x), BigDecimal.precision)
          );
          expect(bigRelErr(sum, '1')).toBeLessThan(1e-48);
        }
      });

      test('I_x(a,b) + I_{1−x}(b,a) = 1 (50 digits)', () => {
        BigDecimal.precision = 50;
        for (const [x, a, b] of [
          ['0.3', '2', '3'],
          ['0.6', '2', '3'],
          ['0.3', '0.5', '0.5'],
        ] as [string, string, string][]) {
          const sum = bigBetaRegularized(
            ce,
            B(x),
            B(a),
            B(b),
            BigDecimal.precision
          ).add(
            bigBetaRegularized(
              ce,
              B('1').sub(B(x)),
              B(b),
              B(a),
              BigDecimal.precision
            )
          );
          expect(bigRelErr(sum, '1')).toBeLessThan(1e-48);
        }
      });

      test('domain errors → NaN BigNum', () => {
        BigDecimal.precision = 50;
        expect(
          bigGammaP(ce, B('0'), B('1'), BigDecimal.precision).isNaN()
        ).toBe(true);
        expect(
          bigGammaP(ce, B('3'), B('-1'), BigDecimal.precision).isNaN()
        ).toBe(true);
        expect(
          bigGammaQ(ce, B('-2'), B('1'), BigDecimal.precision).isNaN()
        ).toBe(true);
        expect(
          bigBetaRegularized(
            ce,
            B('0.5'),
            B('0'),
            B('3'),
            BigDecimal.precision
          ).isNaN()
        ).toBe(true);
        expect(
          bigBetaRegularized(
            ce,
            B('1.5'),
            B('2'),
            B('2.5'),
            BigDecimal.precision
          ).isNaN()
        ).toBe(true);
      });

      test('endpoints', () => {
        BigDecimal.precision = 50;
        expect(
          bigGammaP(ce, B('3'), B('0'), BigDecimal.precision).isZero()
        ).toBe(true);
        expect(
          bigGammaQ(ce, B('3'), B('0'), BigDecimal.precision).eq(BigDecimal.ONE)
        ).toBe(true);
        expect(
          bigBetaRegularized(
            ce,
            B('0'),
            B('2'),
            B('3'),
            BigDecimal.precision
          ).isZero()
        ).toBe(true);
        expect(
          bigBetaRegularized(
            ce,
            B('1'),
            B('2'),
            B('3'),
            BigDecimal.precision
          ).eq(BigDecimal.ONE)
        ).toBe(true);
      });
    });
  });
});

//
// Phase 1 distributions: constructors, PDF/CDF/Quantile closed forms,
// GammaRegularized/BetaRegularized operators, Mean/Variance/StandardDeviation
// overloads, LaTeX round-trip and parameter validation.
//

describe('distribution operators', () => {
  const ce = new ComputeEngine();
  const ev = (e: any) => ce.box(e).evaluate().toString();
  const napp = (e: any) => ce.box(e).N().re;

  describe('GammaRegularized / BetaRegularized operators', () => {
    test('special values fold on the evaluate path', () => {
      expect(ev(['GammaRegularized', 3, 0])).toBe('1'); // Q(a,0)=1 for a > 0
      expect(ev(['GammaRegularized', 1, 'z'])).toBe('e^(-z)'); // Q(1,z)=e^{-z}
      // I_0 = 0 and I_1 = 1 need PROVABLY POSITIVE a and b: below zero the
      // incomplete integral diverges at the endpoint and the endpoint values
      // are not 0 and 1 (I_1(−1, 3) and I_1(2, −1) are both NaN). With
      // symbolic parameters nothing is proven, so the application stays
      // symbolic instead of folding to a value that may be wrong.
      expect(ev(['BetaRegularized', 0, 2, 3])).toBe('0');
      expect(ev(['BetaRegularized', 1, 2, 3])).toBe('1');
      expect(ev(['BetaRegularized', 0, 'a', 'b'])).toBe(
        'BetaRegularized(0, a, b)'
      );
      expect(ev(['BetaRegularized', 1, 'a', 'b'])).toBe(
        'BetaRegularized(1, a, b)'
      );
    });

    test('exact args stay symbolic', () => {
      // `Q(n, z)` for a positive integer n and a real z is the exact finite
      // sum `e^{−z}·Σ_{k<n} z^k/k!`, so the exactness contract asks for it on
      // the evaluate path — `Q(3, 10) = 61·e^{−10}`. (A non-integer first
      // operand other than 1/2 stays a call.)
      expect(ev(['GammaRegularized', 3, 10])).toBe('61 / e^(10)');
      expect(ev(['GammaRegularized', ['Rational', 5, 2], 10])).toBe(
        'GammaRegularized(5/2, 10)'
      );
      // `I_x(a, b)` for positive integers a and b and a rational x is the
      // exact finite sum of DLMF §8.17(ii).
      expect(ev(['BetaRegularized', ['Rational', 3, 10], 2, 3])).toBe(
        '3483/10000'
      );
      expect(
        ev(['BetaRegularized', ['Rational', 3, 10], ['Rational', 5, 2], 3])
      ).toBe('BetaRegularized(3/10, 5/2, 3)');
    });

    test('Q(1/2, z) is erfc(√z) at an exact z (CE-3029)', () => {
      const half = ['Rational', 1, 2];
      expect(ev(['GammaRegularized', half, 2])).toBe('Erfc(sqrt(2))');
      expect(ev(['GammaRegularized', half, 4])).toBe('Erfc(2)');
      expect(ev(['GammaRegularized', half, 0])).toBe('1');
      // mpmath: gammainc(0.5, 2, regularized=True)
      const value = 0.0455002638963584144;
      const q = ce.box(['GammaRegularized', half, 2]);
      expect(q.evaluate().N().re).toBeCloseTo(value, 15);
      expect(q.N().re).toBeCloseTo(value, 15);
      // A float operand gives a float, and a symbol keeps the call.
      expect(ce.box(['GammaRegularized', 0.5, 2]).evaluate().re).toBeCloseTo(
        value,
        15
      );
      expect(ev(['GammaRegularized', half, 'z'])).toBe(
        'GammaRegularized(1/2, z)'
      );
    });

    test('Q(1/2, z) at z < 0 is complex, on every route (CE-3029)', () => {
      // mpmath: gammainc(0.5, z, regularized=True)
      const half = ['Rational', 1, 2];
      const exact = ce.box(['GammaRegularized', half, -2]);
      for (const v of [
        exact.evaluate().N(),
        exact.N(),
        ce.box(['GammaRegularized', 0.5, -2]).evaluate(),
      ]) {
        expect(v.re).toBeCloseTo(1, 14);
        expect(v.im).toBeCloseTo(-3.77312251159902, 13);
      }
      const between = ce.box(['GammaRegularized', half, -1, 1]).N();
      expect(between.re).toBeCloseTo(0.842700792949715, 14);
      expect(between.im).toBeCloseTo(-1.6504257587975429, 14);
    });

    test('a user definition of Erfc keeps the call unevaluated (CE-3029)', () => {
      const e = new ComputeEngine();
      e.assign('Erfc', e.box(['Function', 42, 'x']));
      const half = ['Rational', 1, 2] as const;
      for (const head of ['GammaRegularized', 'Gamma'])
        expect(e.box([head, half, 2]).evaluate().operator).toBe(head);
    });

    test('inexact args numericize on the evaluate path', () => {
      expect(napp(['GammaRegularized', 3.0, 10.0])).toBeCloseTo(
        0.002769395715511576,
        12
      );
    });

    test('.N() matches the kernels', () => {
      expect(napp(['GammaRegularized', 3, 10])).toBeCloseTo(
        0.002769395715511576,
        12
      );
      expect(napp(['BetaRegularized', 0.3, 2, 3])).toBeCloseTo(0.3483, 12);
    });

    test('Q(n, z) for n > 20 and z < 0: .N() sums the closed form (CE-197.2)', () => {
      // mpmath, gammainc(a, z, regularized=True) at 20 digits:
      // (25, -10) = 10226.529592661114152, (30, -15) = -1587112603.3512113312
      // and (25, -5) = 1.00000238924711229.
      expect(
        napp(['GammaRegularized', 25, -10]) / 10226.529592661114
      ).toBeCloseTo(1, 9);
      expect(
        napp(['GammaRegularized', 30, -15]) / -1587112603.3512113
      ).toBeCloseTo(1, 9);
      expect(napp(['GammaRegularized', 25, -5])).toBeCloseTo(
        1.00000238924711,
        11
      );
      // evaluate() keeps the long sum symbolic.
      expect(ev(['GammaRegularized', 25, -2])).toBe('GammaRegularized(25, -2)');
    });

    test('complex args stay symbolic', () => {
      expect(ev(['GammaRegularized', ['Complex', 1, 1], 2])).toContain(
        'GammaRegularized'
      );
    });

    test('high-precision (50-digit) .N()', () => {
      const saved = BigDecimal.precision;
      const hce = new ComputeEngine();
      hce.precision = 50;
      try {
        const s = hce.box(['GammaRegularized', 3, 10]).N().toString();
        // 50-digit mpmath golden for Q(3,10)
        expect(s.startsWith('0.00276939571551157594367108244919')).toBe(true);
      } finally {
        BigDecimal.precision = saved;
      }
    });
  });

  describe('distribution constructors validate parameters', () => {
    test('out-of-range literal parameters produce an error node', () => {
      expect(ce.box(['NormalDistribution', 0, -1]).isValid).toBe(false);
      expect(ce.box(['NormalDistribution', 0, 0]).isValid).toBe(false);
      expect(ce.box(['BinomialDistribution', 4, 2]).isValid).toBe(false);
      expect(ce.box(['BinomialDistribution', -1, 0.5]).isValid).toBe(false);
      expect(ce.box(['BinomialDistribution', 2.5, 0.5]).isValid).toBe(false);
      expect(ce.box(['PoissonDistribution', -1]).isValid).toBe(false);
      expect(ce.box(['ExponentialDistribution', 0]).isValid).toBe(false);
      expect(ce.box(['UniformDistribution', 1, 0]).isValid).toBe(false);
    });

    test('valid and symbolic parameters pass through', () => {
      expect(ce.box(['NormalDistribution', 0, 1]).isValid).toBe(true);
      expect(ce.box(['NormalDistribution', 'mu', 'sigma']).isValid).toBe(true);
      expect(ce.box(['BinomialDistribution', 'n', 'p']).isValid).toBe(true);
      expect(ce.box(['UniformDistribution', 'a', 'b']).isValid).toBe(true);
    });
  });

  describe('PDF / CDF closed forms (§3.2)', () => {
    test('Normal PDF/CDF/Quantile lower to elementary + Erf forms', () => {
      expect(ev(['PDF', ['NormalDistribution', 'mu', 'sigma'], 'x'])).toContain(
        'e^'
      );
      expect(ev(['CDF', ['NormalDistribution', 0, 1], 'x'])).toContain('Erf');
      expect(ev(['Quantile', ['NormalDistribution', 0, 1], 'p'])).toContain(
        'ErfInv'
      );
    });

    test('CE-2832 and CE-2834: binomial support survives substitution', () => {
      const mass = ce
        .box(['PDF', ['BinomialDistribution', 'n', 'p'], 'k'])
        .evaluate();
      for (const [n, p, k] of [
        [3, 0, 0],
        [3, 1, 3],
        [0, 0, 0],
        [0, 1, 0],
      ]) {
        expect(ev(['PDF', ['BinomialDistribution', n, p], k])).toBe('1');
        expect(mass.subs({ n, p, k }).evaluate().re).toBe(1);
      }
      const cdf = ce
        .box(['CDF', ['BinomialDistribution', 'n', ['Rational', 1, 2]], 3])
        .evaluate();
      for (const n of [2, 3, 4])
        expect(cdf.subs({ n }).evaluate().re).toBe(n <= 3 ? 1 : 15 / 16);
    });

    test('CE-2830: certain success after substitution puts all mass at zero', () => {
      for (const d of [
        ['GeometricDistribution', 'p'],
        ['NegativeBinomialDistribution', 2, 'p'],
      ]) {
        const mass = ce.box(['PDF', d, 'k']).evaluate();
        const top = ce.box(['Quantile', d, 1]).evaluate();
        expect(mass.subs({ p: 1, k: 0 }).evaluate().re).toBe(1);
        expect(mass.subs({ p: 1, k: 1 }).evaluate().re).toBe(0);
        expect(top.subs({ p: 1 }).evaluate().re).toBe(0);
        expect(top.subs({ p: 0.5 }).evaluate().re).toBe(Infinity);
      }
    });

    test('Binomial PMF is the exact rational Binomial(n,k)p^k(1-p)^{n-k}', () => {
      // PDF(Binomial(4, 1/2), 2) = C(4,2)(1/2)^2(1/2)^2 = 6/16 = 3/8
      expect(
        ev(['PDF', ['BinomialDistribution', 4, ['Rational', 1, 2]], 2])
      ).toBe('3/8');
      // Binomial CDF lowers to BetaRegularized
      expect(ev(['CDF', ['BinomialDistribution', 'n', 'p'], 'k'])).toContain(
        'BetaRegularized'
      );
    });

    test('Poisson PMF/CDF', () => {
      // PMF(Poisson(3), 2) = 3^2 e^{-3}/2! = 9/(2 e^3)
      expect(ev(['PDF', ['PoissonDistribution', 3], 2])).toBe('9 / (2e^3)');
      expect(ev(['CDF', ['PoissonDistribution', 'l'], 'k'])).toContain(
        'GammaRegularized'
      );
    });

    test('Uniform / Exponential elementary forms', () => {
      expect(ev(['PDF', ['UniformDistribution', 'a', 'b'], 'x'])).toContain(
        '/'
      );
      expect(ev(['CDF', ['ExponentialDistribution', 'l'], 'x'])).toContain(
        'e^'
      );
    });

    test('discrete PMF at a numeric non-integer point is 0', () => {
      expect(
        ev(['PDF', ['BinomialDistribution', 4, ['Rational', 1, 2]], 2.5])
      ).toBe('0');
      expect(ev(['PDF', ['PoissonDistribution', 3], 1.5])).toBe('0');
    });

    test('continuous CDF clamps outside numeric support', () => {
      expect(ev(['CDF', ['UniformDistribution', 0, 1], -1])).toBe('0');
      expect(ev(['CDF', ['UniformDistribution', 0, 1], 2])).toBe('1');
      expect(ev(['CDF', ['ExponentialDistribution', 2], -1])).toBe('0');
      expect(
        ev(['CDF', ['BinomialDistribution', 4, ['Rational', 1, 2]], 4])
      ).toBe('1');
    });
  });

  describe('D and Integrate use the closed form (CE-1379)', () => {
    const realLine = ['Limits', 'x', 'NegativeInfinity', 'PositiveInfinity'];
    const normal = ['NormalDistribution', 0, 1];

    test('the integral of a density over the real line is 1', () => {
      expect(ev(['Integrate', ['PDF', normal, 'x'], realLine])).toBe('1');
      expect(
        ev(['Integrate', ['Multiply', 'x', ['PDF', normal, 'x']], realLine])
      ).toBe('0');
      // A density with a support is a `Which` (CE-1457).
      const exponential = ['ExponentialDistribution', 2];
      expect(ev(['Integrate', ['PDF', exponential, 'x'], realLine])).toBe('1');
      expect(
        ev([
          'Integrate',
          ['PDF', exponential, 'x'],
          ['Limits', 'x', 0, 'PositiveInfinity'],
        ])
      ).toBe('1');
      expect(
        ev(['Integrate', ['PDF', ['UniformDistribution', 0, 2], 'x'], realLine])
      ).toBe('1');
    });

    test('a definite and an indefinite integral of a density', () => {
      expect(
        ev(['Integrate', ['PDF', normal, 'x'], ['Limits', 'x', 0, 1]])
      ).toBe('1/2 * Erf(sqrt(2)/2)');
      expect(
        ev([
          'Integrate',
          ['PDF', normal, 'x'],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ])
      ).toBe('1/2 * Erf(sqrt(2)/2 * x)');
      expect(
        ev([
          'Integrate',
          ['PDF', ['ExponentialDistribution', 3], 'x'],
          ['Limits', 'x', 0, 1],
        ])
      ).toBe('1 - e^(-3)');
      expect(
        ev([
          'Integrate',
          ['PDF', ['UniformDistribution', 0, 2], 'x'],
          ['Limits', 'x', 0, 1],
        ])
      ).toBe('1/2');
    });

    test('the derivative of a distribution function is the density', () => {
      expect(ev(['D', ['CDF', normal, 'x'], 'x'])).toBe(
        ev(['PDF', normal, 'x'])
      );
      expect(ev(['D', ['CDF', ['ExponentialDistribution', 3], 'x'], 'x'])).toBe(
        'Which(x < 0, 0, True, 3e^(-3x))'
      );
      expect(ev(['D', ['CDF', normal, 'x'], 'x', 'x'])).toBe(
        ev(['D', ['PDF', normal, 'x'], 'x'])
      );
    });

    test('a named distribution can be read explicitly', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('d', ce2.box(normal));
      const ev2 = (e: any) => ce2.box(e).evaluate().toString();
      const distribution = ['Evaluate', 'd'];
      expect(ev2(['Integrate', ['PDF', distribution, 'x'], realLine])).toBe(
        '1'
      );
      expect(ev2(['D', ['CDF', distribution, 'x'], 'x'])).toBe(
        ev2(['PDF', 'd', 'x'])
      );
    });

    test('an integral that has no closed form keeps the value of its integrand', () => {
      expect(
        ev([
          'Integrate',
          ['CDF', normal, 'x'],
          ['Limits', 'x', 'NegativeInfinity', 0],
        ])
      ).toBe('int_(-oo)^(0)(1/2 * Erfc(-sqrt(2)/2 * x) dx)');
    });

    test('a discrete distribution', () => {
      // The distribution function is constant between the integers. The mass is 0
      // off the integers: the closed form, which holds at the integers only, is
      // not integrated.
      expect(ev(['D', ['CDF', ['PoissonDistribution', 2], 'x'], 'x'])).toBe(
        'Which(x < 0, 0, True, 0)'
      );
      expect(
        ev([
          'Integrate',
          ['PDF', ['PoissonDistribution', 2], 'x'],
          ['Limits', 'x', 0, 1],
        ])
      ).toBe(
        'int_(0)^(1)(Which(floor(x) == x && 0 <= x, 2^x / (x! * e^2), True, 0) dx)'
      );
    });
  });

  describe('exactness contract', () => {
    test('Normal CDF stays exact (no floats), .N() numericizes', () => {
      const s = ev(['CDF', ['NormalDistribution', 0, 1], 1]);
      expect(s).toContain('Erf');
      expect(s).not.toMatch(/\d\.\d/); // no decimal float
      expect(napp(['CDF', ['NormalDistribution', 0, 1], 1])).toBeCloseTo(
        0.8413447460685429,
        12
      );
    });

    test('CE-3394: the CDF of a normal distribution keeps the digits of the lower tail', () => {
      // References: `(1 + Erf(z/√2)) / 2` at a precision of 200 digits.
      const ce = new ComputeEngine();
      const a = ce
        .box([
          'CDF',
          ['NormalDistribution', ['Rational', 5, 2], ['Rational', 1, 2]],
          -3,
        ])
        .N();
      expect(a.re).toBe(1.9106595744986757e-28);
      const b = ce
        .box(['CDF', ['NormalDistribution', 0, ['Rational', 1, 2]], -3])
        .N();
      expect(b.re).toBe(9.86587645037698e-10);
      const c = ce.box(['CDF', ['NormalDistribution', 0, 1], -11.5]).N();
      expect(c.re).toBe(6.595771446113675e-31);
      // The upper tail is next to 1.
      expect(ce.box(['CDF', ['NormalDistribution', 0, 1], 11.5]).N().re).toBe(
        1
      );
    });

    test('CE-3394: the CDF of a normal distribution at machine precision', () => {
      const ce = new ComputeEngine();
      ce.precision = 'machine';
      const cdf = (x: number) =>
        ce.box(['CDF', ['NormalDistribution', 0, 1], x]).N().re;
      expect(relErr(cdf(-11.5), 6.595771446113675e-31)).toBeLessThan(1e-13);
      expect(relErr(cdf(-6), 9.86587645037698e-10)).toBeLessThan(1e-13);
    });

    test('CE-3394: the symmetry of a normal distribution simplifies', () => {
      const cdf = (x: any) => ['CDF', ['NormalDistribution', 'mu', 'sigma'], x];
      const simplified = (e: any) => ce.box(e).evaluate().simplify().toString();
      const above = cdf(['Add', 'mu', 't']);
      const below = cdf(['Subtract', 'mu', 't']);
      expect(simplified(['Add', above, below])).toBe('1');
      // P(μ − σ < X ≤ μ + σ)
      expect(
        simplified([
          'Subtract',
          cdf(['Add', 'mu', 'sigma']),
          cdf(['Subtract', 'mu', 'sigma']),
        ])
      ).toBe('Erf(sqrt(2)/2)');
      const standard = ['NormalDistribution', 0, 1];
      expect(
        simplified([
          'Subtract',
          [
            'Integrate',
            ['PDF', standard, 'x'],
            ['Limits', 'x', 'NegativeInfinity', 'a'],
          ],
          ['CDF', standard, 'a'],
        ])
      ).toBe('0');
    });

    test('Binomial PMF at exact rationals is an exact rational', () => {
      expect(
        ev(['PDF', ['BinomialDistribution', 4, ['Rational', 1, 2]], 2])
      ).toBe('3/8');
    });

    test('Poisson CDF .N() matches golden', () => {
      // P(X<=2) for Poisson(3) = e^{-3}(1+3+9/2) = 8.5 e^{-3}
      expect(napp(['CDF', ['PoissonDistribution', 3], 2])).toBeCloseTo(
        0.42319008112684353,
        12
      );
    });
  });

  describe('quantiles', () => {
    test('Normal quantile exact form and endpoints', () => {
      expect(ev(['Quantile', ['NormalDistribution', 0, 1], 'p'])).toContain(
        'ErfInv'
      );
      expect(ev(['Quantile', ['NormalDistribution', 0, 1], 0])).toBe('-oo');
      expect(ev(['Quantile', ['NormalDistribution', 0, 1], 1])).toBe('+oo');
    });

    test('continuous CDF(Quantile(p)) = p', () => {
      for (const p of [0.1, 0.3, 0.5, 0.9, 0.975]) {
        const q = ce.box(['Quantile', ['NormalDistribution', 2, 3], p]);
        expect(
          ce.box(['CDF', ['NormalDistribution', 2, 3], q]).N().re
        ).toBeCloseTo(p, 10);
        const qe = ce.box(['Quantile', ['ExponentialDistribution', 2], p]);
        expect(
          ce.box(['CDF', ['ExponentialDistribution', 2], qe]).N().re
        ).toBeCloseTo(p, 10);
      }
    });

    test('discrete Quantile: exact under evaluate(), float under .N()', () => {
      // `evaluate()` with exact operands decides each `CDF(k) ≥ p` with
      // bigint rationals (`binomialQuantileExact`, `poissonQuantileExact`
      // in `numerics/distributions.ts`) and gives an exact integer.
      const q = ce.box([
        'Quantile',
        ['BinomialDistribution', 10, ['Rational', 1, 2]],
        ['Rational', 1, 2],
      ]);
      const qe = q.evaluate();
      expect([qe.toString(), qe.isExact]).toEqual(['5', true]);
      expect(q.N().re).toBe(5);
      const qp = ce
        .box(['Quantile', ['PoissonDistribution', 9], ['Rational', 19, 20]])
        .evaluate();
      expect([qp.toString(), qp.isExact]).toEqual(['14', true]);
    });

    test('discrete Quantile under evaluate() is exact at a CDF jump', () => {
      const B = ['BinomialDistribution', 10, ['Rational', 1, 2]];
      // CDF(5) = 319/512: p at the jump gives 5, p just above it gives 6.
      expect(ev(['Quantile', B, ['Rational', 319, 512]])).toBe('5');
      expect(ev(['Quantile', B, ['Rational', 319001, 512000]])).toBe('6');
      // 1/2 + 10^-13 is above CDF(0) = 1/2, so the quantile is 1. The
      // float search of `.N()` gives 1 too; with 1/2 + 10^-15, within its
      // tolerance, it gives 0.
      expect(
        ev([
          'Quantile',
          ['BinomialDistribution', 1, ['Rational', 1, 2]],
          ['Add', ['Rational', 1, 2], ['Power', 10, -13]],
        ])
      ).toBe('1');
      // Operands beyond the double range: the seed of the search is still
      // finite, and an exact p that rounds to the double 1 is compared
      // exactly (CDF(0) = 1 − 10^-500 ≥ 1 − 10^-400).
      expect(
        ev([
          'Quantile',
          ['BinomialDistribution', 3, ['Subtract', 1, ['Power', 10, -400]]],
          ['Rational', 1, 2],
        ])
      ).toBe('3');
      expect(
        ev([
          'Quantile',
          ['BinomialDistribution', 1, ['Power', 10, -500]],
          ['Subtract', 1, ['Power', 10, -400]],
        ])
      ).toBe('0');
      // A Poisson p below 1 that rounds to the double 1: the float seed is
      // +oo, and the steps start in the far tail.
      const near1 = ev([
        'Quantile',
        ['PoissonDistribution', 3],
        ['Subtract', 1, ['Power', 10, -17]],
      ]);
      expect(near1).toMatch(/^\d+$/);
      const k1 = Number(near1);
      const tail = (k: number) =>
        ce
          .box([
            'Subtract',
            ['CDF', ['PoissonDistribution', 3], k],
            ['Subtract', 1, ['Power', 10, -17]],
          ])
          .N().re;
      expect([tail(k1) >= 0, tail(k1 - 1) < 0]).toEqual([true, true]);
      // Further from 1, beyond the steps of the search: no value, no error.
      expect(
        ce
          .box([
            'Quantile',
            ['PoissonDistribution', 3],
            ['Subtract', 1, ['Power', 10, -400]],
          ])
          .evaluate().operator
      ).toBe('Quantile');
      // The upper tail is summed when k is above n/2.
      expect(
        ev([
          'Quantile',
          ['BinomialDistribution', 10, ['Rational', 1, 2]],
          ['Rational', 1023, 1024],
        ])
      ).toBe('9');
      expect(
        ev([
          'Quantile',
          ['BinomialDistribution', 10, ['Rational', 1, 2]],
          ['Rational', 1024 * 1000 - 1, 1024 * 1000],
        ])
      ).toBe('10');
    });

    test('discrete Quantile under evaluate() agrees with the CDF', () => {
      const dists = [
        ['BinomialDistribution', 20, ['Rational', 1, 3]],
        ['BinomialDistribution', 7, 0],
        ['BinomialDistribution', 7, 1],
        ['PoissonDistribution', 3],
        ['PoissonDistribution', ['Rational', 7, 2]],
        ['PoissonDistribution', ['Rational', 1, 1000]],
      ];
      for (const d of dists) {
        for (let i = 1; i < 40; i++) {
          const p = ['Rational', i, 40];
          const k = ce.box(['Quantile', d, p]).evaluate();
          expect(k.isExact).toBe(true);
          const kv = k.re;
          // CDF(k) ≥ p > CDF(k - 1): exactly for a binomial (a rational
          // CDF), numerically for a Poisson (`e^-λ` times a rational, never
          // equal to p).
          const at = (j: number) => {
            const diff = ce.box(['Subtract', ['CDF', d, j], p]).evaluate();
            if (diff.sgn !== undefined) return diff.sgn;
            return diff.N().re < 0 ? 'negative' : 'positive';
          };
          expect([JSON.stringify(d), i, at(kv)]).not.toContainEqual('negative');
          if (kv > 0)
            expect([JSON.stringify(d), i, at(kv - 1)]).toContainEqual(
              'negative'
            );
        }
      }
    });

    test('discrete Quantile under evaluate() stays symbolic outside the exact search', () => {
      // A parameter that is not rational.
      expect(
        ce
          .box([
            'Quantile',
            ['PoissonDistribution', ['Sqrt', 2]],
            ['Rational', 1, 2],
          ])
          .evaluate().operator
      ).toBe('Quantile');
      // A distribution above the size limits of the exact search.
      expect(
        ce
          .box(['Quantile', ['PoissonDistribution', 1001], ['Rational', 1, 2]])
          .evaluate().operator
      ).toBe('Quantile');
      expect(
        ce
          .box([
            'Quantile',
            ['BinomialDistribution', 25001, ['Rational', 1, 2]],
            ['Rational', 1, 2],
          ])
          .evaluate().operator
      ).toBe('Quantile');
      // A Poisson `λ` whose denominator is above 64 bits.
      expect(
        ce
          .box([
            'Quantile',
            ['PoissonDistribution', ['Power', 10, -200000]],
            ['Rational', 1, 2],
          ])
          .evaluate().operator
      ).toBe('Quantile');
      // `.N()` still gives the value.
      expect(
        ce
          .box(['Quantile', ['PoissonDistribution', 1001], ['Rational', 1, 2]])
          .N().re
      ).toBe(1001);
    });

    test('discrete Quantile(CDF(k)) = k at integer k', () => {
      for (const k of [0, 2, 3, 5, 7]) {
        const p = ce.box([
          'CDF',
          ['BinomialDistribution', 10, ['Rational', 1, 2]],
          k,
        ]);
        expect(
          ce
            .box([
              'Quantile',
              ['BinomialDistribution', 10, ['Rational', 1, 2]],
              p,
            ])
            .N().re
        ).toBe(k);
      }
      for (const k of [0, 1, 3, 4, 6]) {
        const p = ce.box(['CDF', ['PoissonDistribution', 3], k]);
        expect(ce.box(['Quantile', ['PoissonDistribution', 3], p]).N().re).toBe(
          k
        );
      }
    });

    test('float discrete Quantile just above a CDF jump (CE-1453)', () => {
      // The tolerance of the float search is relative to the tail, 10^-14:
      // a p 10^-13 above CDF(0) = 1/2 gives 1, also as a float.
      const B = ['BinomialDistribution', 1, ['Rational', 1, 2]];
      for (const p of [0.5000000000001, 0.50000000000001]) {
        expect(ce.box(['Quantile', B, p]).evaluate().re).toBe(1);
        expect(ce.box(['Quantile', B, p]).N().re).toBe(1);
      }
      expect(ce.box(['Quantile', B, 0.5]).N().re).toBe(0);
      // A small p: CDF(0) of Binomial(100, 1/2) is 2^-100, so p = 10^-29
      // (above it, below CDF(1)) gives 1. The absolute tolerance of before
      // gave 0 for every p below 10^-12.
      const B100 = ['BinomialDistribution', 100, ['Rational', 1, 2]];
      expect(ce.box(['Quantile', B100, 1e-29]).N().re).toBe(1);
      const P150 = ['PoissonDistribution', 150];
      expect(ce.box(['Quantile', P150, 1e-60]).N().re).toBe(3);
    });

    test('CE-2828: an exact geometric quantile near the integer size limit', () => {
      const dist = ['GeometricDistribution', ['Rational', 1, 5500]];
      const q = ce.box(['Quantile', dist, ['Rational', 1, 2]]).evaluate();
      expect(q.isSame(3811)).toBe(true);
      expect(q.isExact).toBe(true);
    });

    test('CE-2828: a probability below one may round to one as a double', () => {
      const p = ['Subtract', 1, ['Power', 10, -18]];
      const half = ['Rational', 1, 2];
      const engine = new ComputeEngine();
      for (const precision of [21, 'machine'] as const) {
        engine.precision = precision;
        for (const [dist, k] of [
          [['BinomialDistribution', 100, half], 91],
          [['BinomialDistribution', 1000, ['Rational', 1, 3]], 467],
          [['HypergeometricDistribution', 50, 50, 100], 45],
          [['PoissonDistribution', 1], 19],
          [['GeometricDistribution', half], 59],
          [['NegativeBinomialDistribution', 2, half], 64],
        ] as const) {
          const q = engine.box(['Quantile', dist, p]);
          expect(q.evaluate().re).toBe(k);
          const numeric = q.N();
          expect(numeric.re).toBe(k);
          expect(numeric.isExact).toBe(false);
        }
        const uniform = engine.box([
          'Quantile',
          ['UniformDistribution', 0, 1],
          p,
        ]);
        expect(uniform.evaluate().isSame(engine.box(p).evaluate())).toBe(true);
        expect(
          engine.box(['Quantile', ['NormalDistribution', 0, 1], p]).N().re
        ).toBeCloseTo(8.757290348782315, 12);
        expect(
          engine.box(['Quantile', ['ExponentialDistribution', 1], p]).N().re
        ).toBeCloseTo(18 * Math.LN10, 12);
      }
    });

    test('float discrete Quantile near 1 agrees with the exact search', () => {
      // Above 1/2 the float search has an absolute tolerance of 6·10^-16 on
      // 1 − p: down to 1 − p = 10^-14 it gives the exact quantile.
      const dists = [
        ['PoissonDistribution', 150],
        ['BinomialDistribution', 400, ['Rational', 1, 3]],
        ['BinomialDistribution', 3000, ['Rational', 93, 100]],
      ];
      for (const d of dists) {
        for (const e of [-12, -13, -14]) {
          const p = ['Subtract', 1, ['Power', 10, e]];
          const q = ce.box(['Quantile', d, p]);
          expect([d, e, q.N().re]).toEqual([d, e, q.evaluate().re]);
        }
      }
    });

    test('float discrete Quantile(CDF(k)) = k at each precision', () => {
      // In the tails, and for a CDF value from a bignum kernel (precision
      // 50) or a finite sum (Poisson), which can differ from the machine
      // kernel of the search by more than its tolerance.
      const cases: [any, number[]][] = [
        [
          ['BinomialDistribution', 30, 0.93],
          [1, 5, 12, 25],
        ],
        [
          ['BinomialDistribution', 400, ['Rational', 1, 3]],
          [60, 130, 150],
        ],
        [
          ['BinomialDistribution', 3000, 0.93],
          [2780, 2797],
        ],
        [
          ['PoissonDistribution', 150],
          [2, 25, 72, 135],
        ],
        [
          ['PoissonDistribution', 20],
          [5, 10, 24],
        ],
        [
          ['PoissonDistribution', 3],
          [7, 15, 20],
        ],
      ];
      for (const precision of ['machine', 21, 50] as const) {
        const ce2 = new ComputeEngine();
        ce2.precision = precision;
        for (const [d, ks] of cases) {
          for (const k of ks) {
            const p = ce2.box(['CDF', d, k]).N();
            const q = ce2.box(['Quantile', d, p]).N().re;
            expect([precision, d, k, q]).toEqual([precision, d, k, k]);
          }
        }
      }
    });

    test('Uniform / Exponential / Binomial / Poisson endpoints', () => {
      expect(ev(['Quantile', ['UniformDistribution', 'a', 'b'], 0])).toBe('a');
      expect(ev(['Quantile', ['UniformDistribution', 'a', 'b'], 1])).toBe('b');
      expect(ev(['Quantile', ['ExponentialDistribution', 'l'], 0])).toBe('0');
      expect(ev(['Quantile', ['ExponentialDistribution', 'l'], 1])).toBe('+oo');
      expect(
        ce
          .box(['Quantile', ['BinomialDistribution', 4, ['Rational', 1, 2]], 1])
          .N().re
      ).toBe(4);
      expect(ce.box(['Quantile', ['PoissonDistribution', 3], 0]).N().re).toBe(
        0
      );
    });

    test('p out of range produces an error node', () => {
      expect(
        ce.box(['Quantile', ['NormalDistribution', 0, 1], 2]).evaluate().isValid
      ).toBe(false);
      expect(
        ce.box(['Quantile', ['NormalDistribution', 0, 1], -0.5]).evaluate()
          .isValid
      ).toBe(false);
    });
  });

  describe('Mean / Variance / StandardDeviation on distributions', () => {
    test('exact closed forms', () => {
      expect(ev(['Mean', ['NormalDistribution', 'mu', 'sigma']])).toBe('mu');
      expect(
        ev(['StandardDeviation', ['NormalDistribution', 'mu', 'sigma']])
      ).toBe('sigma');
      expect(
        ev(['Variance', ['BinomialDistribution', 10, ['Rational', 1, 2]]])
      ).toBe('5/2');
      expect(ev(['Mean', ['PoissonDistribution', 'lambda']])).toBe('lambda');
      expect(ev(['Variance', ['PoissonDistribution', 'lambda']])).toBe(
        'lambda'
      );
      expect(ev(['StandardDeviation', ['UniformDistribution', 0, 1]])).toBe(
        'sqrt(3)/6'
      );
      expect(ev(['Mean', ['ExponentialDistribution', 'l']])).toBe('1 / l');
      // Numeric moment checks
      expect(
        napp(['Mean', ['BinomialDistribution', 10, ['Rational', 1, 4]]])
      ).toBeCloseTo(2.5, 12);
      expect(napp(['Variance', ['ExponentialDistribution', 2]])).toBeCloseTo(
        0.25,
        12
      );
    });

    test('data path is untouched', () => {
      expect(
        ce
          .box(['Mean', ['List', 1, 2, 3, 4]])
          .evaluate()
          .toString()
      ).toBe('5/2');
      expect(
        ce
          .box(['Variance', ['List', 1, 2, 3, 4]])
          .evaluate()
          .toString()
      ).toBe('5/3');
      expect(
        ce.box(['StandardDeviation', ['List', 2, 4, 4, 4, 5, 5, 7, 9]]).N().re
      ).toBeCloseTo(2.138089935, 6);
    });
  });

  describe('LaTeX round-trip', () => {
    const cases: any[] = [
      ['NormalDistribution', 0, 1],
      ['BinomialDistribution', 4, ['Rational', 1, 2]],
      ['PoissonDistribution', 3],
      ['UniformDistribution', 0, 1],
      ['ExponentialDistribution', 2],
      ['PDF', ['NormalDistribution', 0, 1], 'x'],
      ['CDF', ['NormalDistribution', 0, 1], 'x'],
      ['Quantile', ['NormalDistribution', 0, 1], 'p'],
      ['GammaRegularized', 3, 'z'],
      ['BetaRegularized', 'x', 2, 3],
    ];
    for (const c of cases) {
      test(`round-trips ${c[0]}`, () => {
        const e = ce.box(c);
        expect(e.latex).toContain(`\\operatorname{${c[0]}}`);
        expect(ce.parse(e.latex).operator).toBe(c[0]);
      });
    }
  });
});

// Golden values from mpmath at 30 digits (`betainc`, `gammainc`, `findroot`
// on the CDF), rounded to the engine's default 21 digits.
describe('t, chi-square, F, gamma, beta, geometric, negative binomial and hypergeometric distributions', () => {
  const ce = new ComputeEngine();
  const ev = (e: any) => ce.box(e).evaluate().toString();
  const n = (e: any) => ce.box(e).N().toString();

  test('the witness: a t CDF and a t critical value', () => {
    expect(ev(['CDF', ['StudentTDistribution', 10], 2.228138852])).toBe(
      '0.975000000000581744579'
    );
    expect(ev(['Quantile', ['StudentTDistribution', 10], 0.975])).toBe(
      '2.2281388519862747484'
    );
    expect(ev(['Quantile', ['StudentTDistribution', 10], 0.025])).toBe(
      '-2.2281388519862747484'
    );
  });

  test('p-values of chi-square and F tests', () => {
    expect(ev(['CDF', ['ChiSquareDistribution', 4], 9.488])).toBe(
      '0.950005594422005374128'
    );
    expect(ev(['CDF', ['FRatioDistribution', 3, 20], 3.098])).toBe(
      '0.949981629893228218665'
    );
    expect(ev(['Quantile', ['ChiSquareDistribution', 4], 0.95])).toBe(
      '9.4877290367811567517'
    );
    expect(ev(['Quantile', ['FRatioDistribution', 3, 20], 0.95])).toBe(
      '3.09839121214078009933'
    );
  });

  test('gamma and beta probabilities', () => {
    expect(ev(['CDF', ['GammaDistribution', 2, 3], 4])).toBe(
      '1 - 7 / (3e^(4/3))'
    );
    expect(ev(['PDF', ['GammaDistribution', 2, 3], 4])).toBe('4 / (9e^(4/3))');
    expect(ev(['Quantile', ['GammaDistribution', 2.5, 3], 0.5])).toBe(
      '6.52719028664329097574'
    );
    expect(ev(['CDF', ['BetaDistribution', 2, 3], ['Rational', 1, 2]])).toBe(
      '11/16'
    );
    expect(ev(['PDF', ['BetaDistribution', 2, 3], ['Rational', 1, 2]])).toBe(
      '3/2'
    );
    expect(ev(['Quantile', ['BetaDistribution', 2, 3], 0.5])).toBe(
      '0.385727568132389548276'
    );
  });

  test('a density at a symbolic point is its closed form, which compiles', () => {
    expect(ev(['PDF', ['StudentTDistribution', 10], 'x'])).toBe(
      '984375/8 * (1 / (x^2 + 10))^(11/2)'
    );
    expect(ev(['PDF', ['ChiSquareDistribution', 4], 'x'])).toBe(
      'Which(0 < x, 1/4 * x * e^(-1/2 * x), True, 0)'
    );
    expect(ev(['PDF', ['BetaDistribution', 2, 3], 'x'])).toBe(
      'Which(0 < x && x < 1, 12x * (1 - x)^2, True, 0)'
    );
    expect(ev(['CDF', ['StudentTDistribution', 10], 'x'])).toContain(
      'BetaRegularized'
    );
    expect(ev(['CDF', ['ChiSquareDistribution', 4], 'x'])).toBe(
      'Which(x <= 0, 0, True, 1 - GammaRegularized(2, 1/2 * x))'
    );
    // Compiled, each gives the interpreter's value at x = 3.
    const te = new ComputeEngine();
    te.declare('x', 'real');
    for (const d of [
      ['StudentTDistribution', 10],
      ['ChiSquareDistribution', 3],
      ['FRatioDistribution', 3, 20],
      ['GammaDistribution', 2.5, 3],
      ['BetaDistribution', 2, 3],
      ['GeometricDistribution', 0.3],
      ['NegativeBinomialDistribution', 3, 0.4],
      ['HypergeometricDistribution', 10, 7, 20],
    ] as any[])
      for (const op of ['PDF', 'CDF']) {
        // The hypergeometric CDF has no closed form at a symbolic point.
        if (op === 'CDF' && d[0] === 'HypergeometricDistribution') continue;
        const f = compile(te.box([op, d, 'x']).evaluate(), { fallback: false });
        expect(f.success).toBe(true);
        expect(f.run!({ x: 3 })).toBeCloseTo(te.box([op, d, 3]).N().re, 12);
      }
  });

  test('at machine precision, a density where a factor of its closed form is not a double', () => {
    // `λ^k`, `k!`, `C(n, k)`, `Γ(α)` and `B(a, b)` are outside the doubles
    // at these parameters; the closed form gave 0, an infinity or NaN. The
    // value is that of the double kernel (`numerics/densities.ts`), within
    // a few ulps of the value at the default precision.
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    const cases: [unknown, number][] = [
      [['PDF', ['PoissonDistribution', 1000], 1000], 0.012614611348721499],
      [['PDF', ['PoissonDistribution', 200], 200], 0.02819772768592082],
      [
        ['PDF', ['BinomialDistribution', 2000, ['Rational', 1, 2]], 1000],
        0.01783901114585432,
      ],
      [
        ['PDF', ['NegativeBinomialDistribution', 600, ['Rational', 1, 2]], 600],
        0.011514072634301341,
      ],
      [['PDF', ['ChiSquareDistribution', 400], 400], 0.014098863842960411],
      [['PDF', ['GammaDistribution', 200, 1], 200], 0.02819772768592082],
      [
        ['PDF', ['BetaDistribution', 600, 600], ['Rational', 1, 2]],
        27.63377432232322,
      ],
      [['PDF', ['FRatioDistribution', 2000, 2000], 1], 8.91950557292716],
    ];
    for (const [json, value] of cases) {
      const got = machine.box(json as never).N().re;
      expect([json, Math.abs(got - value) < 1e-14 * value]).toEqual([
        json,
        true,
      ]);
      // The value at the default precision, of the closed form.
      expect(Math.abs(ce.box(json as never).N().re - value)).toBeLessThan(
        1e-14 * value
      );
    }
    // Off the support, and an exact result, are not the kernel's.
    expect(
      machine.box(['PDF', ['PoissonDistribution', 1000], 2.5]).N().json
    ).toBe(0);
    expect(
      machine.box(['PDF', ['GammaDistribution', 200, 1], 0]).N().json
    ).toBe(0);
    expect(
      machine
        .box(['PDF', ['PoissonDistribution', 2], 3])
        .evaluate()
        .toString()
    ).toBe('4 / (3e^2)');
  });

  test('a density is 0 off its support, also at its end points', () => {
    expect(ev(['PDF', ['GammaDistribution', 1, 2], 0])).toBe('0');
    expect(ev(['PDF', ['ChiSquareDistribution', 3], -1])).toBe('0');
    expect(ev(['PDF', ['BetaDistribution', 2, 3], 1])).toBe('0');
    expect(ev(['PDF', ['StudentTDistribution', 3], 'PositiveInfinity'])).toBe(
      '0'
    );
    expect(ev(['CDF', ['BetaDistribution', 2, 3], 2])).toBe('1');
    expect(ev(['CDF', ['FRatioDistribution', 2, 3], 0])).toBe('0');
    expect(ev(['CDF', ['StudentTDistribution', 3], 0])).toBe('1/2');
    expect(ev(['CDF', ['StudentTDistribution', 3], 'NegativeInfinity'])).toBe(
      '0'
    );
  });

  test('continuous quantiles: end points, symmetry, exact operands', () => {
    expect(ev(['Quantile', ['StudentTDistribution', 10], 0])).toBe('-oo');
    expect(ev(['Quantile', ['StudentTDistribution', 10], 1])).toBe('+oo');
    expect(
      ev(['Quantile', ['StudentTDistribution', 10], ['Rational', 1, 2]])
    ).toBe('0');
    expect(ev(['Quantile', ['ChiSquareDistribution', 3], 0])).toBe('0');
    expect(ev(['Quantile', ['BetaDistribution', 2, 3], 1])).toBe('1');
    // No closed form: an exact probability stays symbolic, and `.N()` gives
    // the value.
    expect(
      ev(['Quantile', ['StudentTDistribution', 10], ['Rational', 3, 4]])
    ).toBe('Quantile(StudentTDistribution(10), 3/4)');
    expect(
      n(['Quantile', ['StudentTDistribution', 10], ['Rational', 3, 4]])
    ).toBe('0.699812061312431627344');
    expect(ev(['Quantile', ['StudentTDistribution', 'nu'], 0.3])).toBe(
      'Quantile(StudentTDistribution(nu), 0.3)'
    );
  });

  test('a quantile in a far tail keeps its digits', () => {
    // 1 − 10^−30 rounds to the double 1, and the quantile is finite.
    expect(
      n([
        'Quantile',
        ['StudentTDistribution', 10],
        ['Subtract', 1, ['Power', 10, -30]],
      ])
    ).toBe('2564.52393174261527932');
    // The Cauchy distribution: tan(π(p − ½)).
    expect(ev(['Quantile', ['StudentTDistribution', 1], 1e-12])).toBe(
      '-318309886183.790671538'
    );
    // P(a, x) ≈ x^a/Γ(a + 1) near 0.
    expect(ev(['Quantile', ['GammaDistribution', 0.01, 1], 0.1])).toBe(
      '5.66073814706188123175e-101'
    );
  });

  test('machine Student t quantiles past the range of a squared double', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    // For one degree of freedom the quantile is -cot(πp). The other
    // reference inverts the regularized beta function at 65 decimal digits.
    for (const [nu, p, expected] of [
      [1, 1e-200, -3.183098861837907e199],
      [0.001, 0.3, -1.1166011909601053e220],
    ]) {
      const value = machine.box(['Quantile', ['StudentTDistribution', nu], p]).N();
      expect(value.re / expected).toBeCloseTo(1, 10);
    }
  });

  test('a quantile at machine precision and at 60 digits', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expect(
      machine.box(['Quantile', ['StudentTDistribution', 10], 0.975]).N().re
    ).toBeCloseTo(2.228138851986275, 14);
    const big = new ComputeEngine();
    big.precision = 60;
    expect(
      big
        .box(['Quantile', ['StudentTDistribution', 10], 0.975])
        .N()
        .toString()
    ).toBe('2.22813885198627474839549066320180671785601936641673315471948');
  });

  test('CDF(Quantile(p)) = p', () => {
    const dists: any[] = [
      ['StudentTDistribution', 2.5],
      ['ChiSquareDistribution', 7],
      ['FRatioDistribution', 5, 2],
      ['GammaDistribution', 0.5, 4],
      ['BetaDistribution', 0.5, 3],
    ];
    for (const d of dists)
      for (const p of [0.001, 0.2, 0.5, 0.8, 0.999]) {
        const q = ce.box(['Quantile', d, p]).evaluate();
        expect(ce.box(['CDF', d, q]).N().re).toBeCloseTo(p, 14);
      }
  });

  test('geometric: failures before the first success', () => {
    const g = ['GeometricDistribution', ['Rational', 1, 3]];
    expect(ev(['PDF', g, 2])).toBe('4/27');
    expect(ev(['PDF', g, 2.5])).toBe('0');
    expect(ev(['PDF', g, -1])).toBe('0');
    expect(ev(['CDF', g, 2])).toBe('19/27');
    expect(ev(['CDF', g, 2.5])).toBe('19/27');
    expect(ev(['Quantile', g, ['Rational', 1, 2]])).toBe('1');
    expect(ev(['Quantile', g, ['Rational', 19, 27]])).toBe('2');
    expect(ev(['Quantile', g, 0.5])).toBe('1');
    expect(ev(['Quantile', ['GeometricDistribution', 1e-9], 0.99])).toBe(
      '4605170183'
    );
    // At p = 1 the mass is all at 0.
    expect(ev(['PDF', ['GeometricDistribution', 1], 0])).toBe('1');
    expect(ev(['Quantile', ['GeometricDistribution', 1], 0.7])).toBe('0');
    expect(ev(['PDF', ['GeometricDistribution', 'p'], 'k'])).toBe(
      'Which(floor(k) == k && 0 <= k, p * (1 - p)^k, True, 0)'
    );
  });

  test('negative binomial: failures before the n-th success', () => {
    const d = ['NegativeBinomialDistribution', 3, ['Rational', 1, 2]];
    expect(ev(['PDF', d, 2])).toBe('3/16');
    expect(ev(['CDF', d, 2])).toBe('1/2');
    // 1 − P(at most 2 successes in 10 trials) = 1 − 56/1024.
    expect(ev(['CDF', d, 7])).toBe('121/128');
    expect(ev(['Quantile', d, ['Rational', 1, 2]])).toBe('2');
    expect(
      ev(['Quantile', ['NegativeBinomialDistribution', 3, 0.5], 0.9])
    ).toBe('6');
  });

  test('hypergeometric: n draws from N items, K of them successes', () => {
    const d = ['HypergeometricDistribution', 10, 7, 20];
    expect(ev(['PDF', d, 3])).toBe('105/323');
    expect(ev(['PDF', d, 8])).toBe('0');
    expect(ev(['CDF', d, 3])).toBe('1/2');
    expect(ev(['CDF', d, 3.5])).toBe('1/2');
    expect(ev(['CDF', d, 7])).toBe('1');
    expect(ev(['Quantile', d, ['Rational', 1, 2]])).toBe('3');
    expect(ev(['Quantile', d, 0.5])).toBe('3');
    expect(ev(['Quantile', d, 1])).toBe('7');
    // A support whose bottom is above 0: max(0, n + K − N) = 5.
    const e = ['HypergeometricDistribution', 10, 15, 20];
    expect(ev(['PDF', e, 4])).toBe('0');
    expect(ev(['Quantile', e, 0])).toBe('5');
    expect(ev(['PDF', e, 'k'])).toBe(
      'Which(floor(k) == k && 5 <= k && k <= 10, 1/184756 * Binomial(15, k) * Binomial(5, 10 - k), True, 0)'
    );
  });

  test('constructors validate their parameters', () => {
    for (const bad of [
      ['StudentTDistribution', 0],
      ['ChiSquareDistribution', -1],
      ['FRatioDistribution', 1, 0],
      ['GammaDistribution', 1, -2],
      ['BetaDistribution', 'Pi', 0],
      ['GeometricDistribution', 0],
      ['GeometricDistribution', 1.5],
      ['NegativeBinomialDistribution', 0, 0.5],
      ['NegativeBinomialDistribution', 1.5, 0.5],
      ['HypergeometricDistribution', 30, 7, 20],
      ['HypergeometricDistribution', 3, 21, 20],
      ['HypergeometricDistribution', -1, 2, 20],
    ] as any[])
      expect(ce.box(bad).isValid).toBe(false);
    for (const good of [
      ['StudentTDistribution', 'nu'],
      ['GammaDistribution', 0.5, 2],
      ['GeometricDistribution', 1],
      ['HypergeometricDistribution', 0, 0, 0],
    ] as any[])
      expect(ce.box(good).isValid).toBe(true);
  });

  test('a float hypergeometric quantile of a large population', () => {
    // The mass at the bottom of the support, 1/C(4000, 2000), is far below
    // the double range.
    expect(
      ev(['Quantile', ['HypergeometricDistribution', 2000, 2000, 4000], 0.5])
    ).toBe('1000');
    expect(
      ev([
        'Quantile',
        ['HypergeometricDistribution', 50000, 50000, 100000],
        0.975,
      ])
    ).toBe('25155');
  });

  test('a lower-tail gamma CDF keeps its digits', () => {
    // 1 − Q(α, z) cancels where the CDF is small; mpmath gives
    // 4.99999999966666666668e-21 and 2.65961440479179952944e-10.
    expect(ev(['CDF', ['GammaDistribution', 2, 1], 1e-10])).toBe(
      '4.99999999966666666668e-21'
    );
    expect(ev(['CDF', ['ChiSquareDistribution', 3], 1e-6])).toBe(
      '2.65961440479179952944e-10'
    );
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expect(
      machine.box(['CDF', ['GammaDistribution', 2, 1], 1e-10]).N().re
    ).toBeCloseTo(4.99999999966666e-21, 33);
  });

  test('a discrete float quantile: Quantile(CDF(k)) = k, and small masses', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    for (const d of [
      ['GeometricDistribution', 0.013],
      ['NegativeBinomialDistribution', 7, 0.05],
      ['HypergeometricDistribution', 50, 30, 120],
    ] as any[])
      for (let k = 1; k < 40; k++) {
        const p = machine.box(['CDF', d, k]).N();
        if (p.re >= 1) break;
        expect(machine.box(['Quantile', d, p]).N().re).toBe(k);
      }
    // Masses of about 10^−15: ln 2/10^−15 − 1 = 693147180559944.3…, and
    // the double CDF resolves the quantile to about one point there.
    const q = ce.box(['Quantile', ['GeometricDistribution', 1e-15], 0.5]).N();
    expect(Math.abs(q.re - 693147180559944)).toBeLessThanOrEqual(2);
  });

  test('edge cases of the float searches', () => {
    // A quantile past 2^53 has no integer double: it stays unevaluated
    // (the search used to loop).
    expect(ev(['Quantile', ['GeometricDistribution', 1e-20], 0.5])).toBe(
      'Quantile(GeometricDistribution(1e-20), 0.5)'
    );
    // Near 1 the search is on the upper tail: the exact quantiles of these
    // doubles are 97 and 1125 (mpmath); the double CDF resolves them to
    // within a point.
    const g = ce
      .box(['Quantile', ['GeometricDistribution', 0.3], 0.9999999999999991])
      .N().re;
    expect(Math.abs(g - 97)).toBeLessThanOrEqual(1);
    expect(
      ev([
        'Quantile',
        ['HypergeometricDistribution', 2000, 2000, 4000],
        0.999999999999999,
      ])
    ).toBe('1125');
    // Near the median of a t distribution: tan(π·10^−12) for ν = 1.
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expect(
      machine.box(['Quantile', ['StudentTDistribution', 1], 0.500000000001]).N()
        .re
    ).toBeCloseTo(3.14152315615637e-12, 24);
    expect(ev(['Quantile', ['StudentTDistribution', 10], 0.6])).toBe(
      '0.26018482949208023537'
    );
    // The floor of the exact point, not of its double.
    expect(
      ev([
        'CDF',
        ['HypergeometricDistribution', 10, 7, 20],
        ['Subtract', 4, ['Power', 10, -30]],
      ])
    ).toBe('1/2');
  });

  test('Mean, Variance and StandardDeviation', () => {
    const moments = (d: any) =>
      ['Mean', 'Variance', 'StandardDeviation']
        .map((o) => ev([o, d]))
        .join(' | ');
    expect(moments(['StudentTDistribution', 10])).toBe('0 | 5/4 | sqrt(5)/2');
    // No mean for ν ≤ 1; an infinite variance for 1 < ν ≤ 2.
    expect(moments(['StudentTDistribution', 1])).toBe('NaN | NaN | NaN');
    expect(moments(['StudentTDistribution', 1.5])).toBe('0 | +oo | +oo');
    expect(moments(['StudentTDistribution', 'nu'])).toBe(
      'Mean(StudentTDistribution(nu)) | Variance(StudentTDistribution(nu)) | StandardDeviation(StudentTDistribution(nu))'
    );
    expect(moments(['ChiSquareDistribution', 4])).toBe('4 | 8 | 2sqrt(2)');
    expect(moments(['FRatioDistribution', 3, 20])).toBe(
      '10/9 | 175/162 | 5sqrt(14)/18'
    );
    expect(moments(['FRatioDistribution', 3, 3])).toBe('3 | +oo | +oo');
    expect(moments(['GammaDistribution', 2, 3])).toBe('6 | 18 | 3sqrt(2)');
    expect(moments(['BetaDistribution', 2, 3])).toBe('2/5 | 1/25 | 1/5');
    expect(moments(['GeometricDistribution', ['Rational', 1, 3]])).toBe(
      '2 | 6 | sqrt(6)'
    );
    expect(
      moments(['NegativeBinomialDistribution', 3, ['Rational', 1, 2]])
    ).toBe('3 | 6 | sqrt(6)');
    expect(moments(['HypergeometricDistribution', 10, 7, 20])).toBe(
      '7/2 | 91/76 | sqrt(1729)/38'
    );
  });

  test('the closed forms are what D and Integrate work on', () => {
    expect(
      ce
        .box([
          'Integrate',
          ['PDF', ['BetaDistribution', 2, 3], 'x'],
          ['Limits', 'x', 0, 1],
        ])
        .evaluate()
        .toString()
    ).toBe('1');
  });

  test('LaTeX round-trip', () => {
    for (const c of [
      ['StudentTDistribution', 10],
      ['ChiSquareDistribution', 4],
      ['FRatioDistribution', 3, 20],
      ['GammaDistribution', 2, 3],
      ['BetaDistribution', 2, 3],
      ['GeometricDistribution', ['Rational', 1, 3]],
      ['NegativeBinomialDistribution', 3, ['Rational', 1, 2]],
      ['HypergeometricDistribution', 10, 7, 20],
    ] as any[]) {
      const e = ce.box(c);
      expect(e.latex).toContain(`\\operatorname{${c[0]}}`);
      expect(ce.parse(e.latex).isSame(e)).toBe(true);
    }
  });
});
