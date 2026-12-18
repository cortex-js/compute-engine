import {
  betaDensity,
  binomialMass,
  chiSquareCumulative,
  chiSquareDensity,
  devianceTerm,
  fRatioDensity,
  gammaCumulative,
  gammaDensity,
  negativeBinomialMass,
  poissonMass,
  stirlingError,
} from '../../../src/compute-engine/numerics/densities';

// The double kernels of the densities and masses whose closed form leaves
// the doubles (`numerics/densities.ts`), which the compiled `PDF` of the
// Poisson, binomial, negative binomial, chi-square, gamma, beta and F
// distributions calls, and the interpreter's `PDF` at machine precision.
//
// The reference values are mpmath at 50 digits, from the closed form of
// each density in logarithms (`exp(k ln λ − λ − ln Γ(k + 1))` for the
// Poisson mass), at the doubles of the operands.

/** `|actual − expected|` relative to `expected`. */
const relativeError = (actual: number, expected: number): number =>
  Math.abs(actual - expected) / Math.abs(expected);

const KERNELS: Record<string, (x: number, ...parameters: number[]) => number> =
  {
    poissonMass,
    binomialMass,
    negativeBinomialMass,
    gammaDensity,
    chiSquareDensity,
    betaDensity,
    fRatioDensity,
  };

describe('the two terms of the saddle-point form', () => {
  // `ln Γ(n + 1) − ln(√(2πn) (n/e)^n)`: the table (an integer or a
  // half-integer up to 15), the differences below 15, and each number of
  // terms of the series from 15.
  // prettier-ignore
  const STIRLING_ERROR: [operands: [number], value: number][] = [
    [[1e-10], 10.593986934110419187],
    [[0.01], 1.4340079537031842008],
    [[0.3], 0.23606490074821558839],
    [[0.75], 0.10626293633956786156],
    [[1], 0.08106146679532725822],
    [[2.5], 0.033162873519936287485],
    [[3.7], 0.022468770580143145898],
    [[7.3], 0.01140842236802726477],
    [[14.99], 0.0055584380816363296816],
    [[15], 0.005554733551962801371],
    [[15.01], 0.0055510339561873424916],
    [[16.3], 0.0051118337169773966449],
    [[35], 0.0023808876082341119857],
    [[36], 0.0023147552905146838668],
    [[80.5], 0.0010351913627249420942],
    [[81], 0.0010288013577107775094],
    [[500], 0.00016666664444446984119],
    [[501], 0.00016633397657993270518],
    [[1000000], 8.3333333333330555556e-8],
    [[1000000000000000.0], 8.3333333333333333381e-17],
  ];
  // `x ln(x/m) + m − x`: the series next to `x = m`, and the logarithm.
  // prettier-ignore
  const DEVIANCE: [operands: [number, number], value: number][] = [
    [[100, 100.001], 4.999966666964412661e-9],
    [[100, 105], 0.12098358305679969346],
    [[100, 121], 1.9379640391350279912],
    [[100, 123], 2.2985830615673872774],
    [[100, 50], 19.314718055994530942],
    [[1, 1000], 992.09224472101786295],
    [[1000, 1], 5908.7552789821370521],
    [[1e-05, 3], 2.9998638846224636166],
    [[0.3, 0.29], 0.00017046550270440478171],
    [[100000000, 100001000], 0.0049999666669166646667],
    [[2e-323, 1], 1.0],
  ];

  test('stirlingError, within 3e-16', () => {
    // The mass is the exponential of the term: its absolute error is the
    // relative error of the mass.
    for (const [[n], value] of STIRLING_ERROR)
      expect(Math.abs(stirlingError(n) - value)).toBeLessThan(3e-16);
  });

  test('devianceTerm, within 2e-15 of the value', () => {
    for (const [[x, m], value] of DEVIANCE)
      expect(relativeError(devianceTerm(x, m), value)).toBeLessThan(2e-15);
    expect(devianceTerm(3, 3)).toBe(0);
    // `x + m` is not a double: the logarithm, not the series.
    expect(devianceTerm(1e308, 9e307)).toBeCloseTo(5.360515657826e305, -294);
    expect(poissonMass(1e308, 9e307)).toBe(0);
  });
});

describe('densities and masses in doubles', () => {
  // The kernel, the point, then the parameters. Next to the mode, where the
  // exponent of the saddle-point form is small.
  // prettier-ignore
  const NEXT_TO_THE_MODE: [kernel: string, operands: number[], value: number][] = [
    ['poissonMass', [0, 2.5], 0.08208499862389879517],
    ['poissonMass', [3, 2.5], 0.21376301724973644575],
    ['poissonMass', [2, 3], 0.22404180765538774341],
    ['poissonMass', [16, 16.3], 0.098942304547743900145],
    ['poissonMass', [150, 150], 0.0325554094568365513],
    ['poissonMass', [200, 200], 0.028197727685920821799],
    ['poissonMass', [1000, 1000], 0.012614611348721499718],
    ['poissonMass', [10000000, 10000000], 0.00012615662504970278928],
    ['poissonMass', [10000000000, 10000000000], 3.9894228039810815894e-6],
    ['binomialMass', [0, 5, 0.3], 0.16807000000000001333],
    ['binomialMass', [5, 5, 0.3], 0.0024299999999999995504],
    ['binomialMass', [2, 5, 0.3], 0.30869999999999999184],
    ['binomialMass', [515, 1030, 0.5], 0.024855129936574469125],
    ['binomialMass', [1000, 2000, 0.5], 0.01783901114585432073],
    ['binomialMass', [30, 100000, 0.0003], 0.072645424084423711003],
    ['binomialMass', [0, 100000, 1e-06], 0.90483737279405964524],
    ['binomialMass', [5000000, 10000000, 0.5], 0.00025231324589418477862],
    ['negativeBinomialMass', [0, 5, 0.3], 0.0024299999999999995504],
    ['negativeBinomialMass', [3, 1, 0.25], 0.10546875],
    ['negativeBinomialMass', [12, 5, 0.3], 0.061214476775142600324],
    ['negativeBinomialMass', [600, 600, 0.5], 0.011514072634301341317],
    ['negativeBinomialMass', [10000, 100, 0.01], 0.00039464682430993088563],
    ['gammaDensity', [0.2, 0.5, 1], 1.0328830949345566005],
    ['gammaDensity', [1, 1, 2.5], 0.2681280184142557203],
    ['gammaDensity', [3, 2.5, 2], 0.15418032980376927681],
    ['gammaDensity', [200, 200, 1], 0.028197727685920821799],
    ['gammaDensity', [1.7, 170, 0.01], 3.058248109391521622],
    ['gammaDensity', [100000, 100000, 1], 0.0012615652097053005629],
    ['chiSquareDensity', [1, 1], 0.2419707245191433498],
    ['chiSquareDensity', [2.5, 3], 0.18072239266818126994],
    ['chiSquareDensity', [400, 400], 0.014098863842960410899],
    ['chiSquareDensity', [5000, 5000], 0.0039892898254712235519],
    ['betaDensity', [0.1, 0.3, 0.5], 1.1599612084663270591],
    ['betaDensity', [0.1, 0.01, 1], 0.097723722095581064887],
    ['betaDensity', [0.25, 2, 3], 1.6875],
    ['betaDensity', [0.5, 1, 1], 1.0],
    ['betaDensity', [0.7, 2.5, 0.3], 0.57349301265019606798],
    ['betaDensity', [0.5, 600, 600], 27.633774322323219161],
    ['betaDensity', [0.999999, 10000, 0.3], 83129.258129137708069],
    ['betaDensity', [0.9999, 10000, 1.5], 4151.4382108880225267],
    ['fRatioDensity', [0.5, 0.3, 7], 0.19802171624836028123],
    ['fRatioDensity', [1, 1, 1], 0.15915494309189533577],
    ['fRatioDensity', [1.1, 2, 30], 0.32228947899422597925],
    ['fRatioDensity', [3, 3, 20], 0.051901919866487767026],
    ['fRatioDensity', [1, 2000, 2000], 8.9195055729271603651],
    ['fRatioDensity', [0.9, 100000, 0.3], 0.1155692519365244739],
    ['fRatioDensity', [1, 400, 100000], 5.6283001336129496362],
  ];
  // Far from the mode, the value is the exponential of a large number, and
  // its relative error is the absolute error of that number: about 1e-16
  // times it, 3.5e-13 at the worst of these points.
  // prettier-ignore
  const IN_A_TAIL: [kernel: string, operands: number[], value: number][] = [
    ['poissonMass', [200, 2.5], 4.0306667207098689388e-297],
    ['poissonMass', [0, 700], 9.8596765437597708567e-305],
    ['poissonMass', [1300, 1000], 1.6065606386097060576e-20],
    ['poissonMass', [50, 150], 1.5042353649166647069e-21],
    ['binomialMass', [25000, 100000, 0.3], 5.6729080444443600024e-271],
    ['binomialMass', [1, 2000, 0.3], 1.3462733191013244413e-307],
    ['binomialMass', [900, 1030, 0.5], 1.2691235287754947741e-142],
    ['negativeBinomialMass', [10000, 600, 0.01], 4.7933571226930177139e-246],
    ['negativeBinomialMass', [200, 12, 0.9], 2.0032300458395986533e-183],
    ['gammaDensity', [1100, 100000, 0.01], 2.416650289522555362e-205],
    ['gammaDensity', [0.007, 7, 1], 1.6226157317590582143e-16],
    ['gammaDensity', [700, 2.5, 1], 1.3736418950333541132e-300],
    ['chiSquareDensity', [800, 400], 1.567678033237383169e-29],
    ['chiSquareDensity', [0.03, 30], 1.6493957144437163852e-37],
    ['betaDensity', [0.9, 600, 600], 4.6412842395098215415e-265],
    ['betaDensity', [0.01, 100, 7], 1.606075455127958265e-187],
    ['betaDensity', [1e-06, 7, 0.3], 5.9028135444700989669e-37],
    ['fRatioDensity', [2, 2000, 2000], 3.1389784787907703617e-51],
    ['fRatioDensity', [1000, 30, 7], 9.994220421241987917e-13],
    ['fRatioDensity', [0.001, 100000, 0.3], 3.0602544442796198933e-63],
    ['binomialMass', [99999, 100000, 0.999], 3.5420697581012321209e-42],
  ];

  test('next to the mode, within 4e-15', () => {
    for (const [kernel, [x, ...parameters], value] of NEXT_TO_THE_MODE)
      expect([
        kernel,
        x,
        ...parameters,
        relativeError(KERNELS[kernel](x, ...parameters), value) < 4e-15,
      ]).toEqual([kernel, x, ...parameters, true]);
  });

  test('in a tail, within 5e-13', () => {
    for (const [kernel, [x, ...parameters], value] of IN_A_TAIL)
      expect([
        kernel,
        x,
        ...parameters,
        relativeError(KERNELS[kernel](x, ...parameters), value) < 5e-13,
      ]).toEqual([kernel, x, ...parameters, true]);
  });

  test('0 off the support', () => {
    // A mass: off the integers, below 0, above the number of trials.
    expect(poissonMass(2.5, 2)).toBe(0);
    expect(poissonMass(-1, 2)).toBe(0);
    expect(poissonMass(Infinity, 2)).toBe(0);
    expect(binomialMass(2.5, 5, 0.3)).toBe(0);
    expect(binomialMass(-1, 5, 0.3)).toBe(0);
    expect(binomialMass(6, 5, 0.3)).toBe(0);
    expect(negativeBinomialMass(1.5, 5, 0.3)).toBe(0);
    expect(negativeBinomialMass(-1, 5, 0.3)).toBe(0);
    // A density: at and below 0, and at the ends of the unit interval.
    expect(gammaDensity(0, 2, 1)).toBe(0);
    expect(gammaDensity(0, 0.5, 1)).toBe(0);
    expect(gammaDensity(-1, 2, 1)).toBe(0);
    expect(gammaDensity(Infinity, 2, 1)).toBe(0);
    expect(chiSquareDensity(0, 3)).toBe(0);
    expect(betaDensity(0, 2, 3)).toBe(0);
    expect(betaDensity(1, 2, 3)).toBe(0);
    expect(betaDensity(1.5, 2, 3)).toBe(0);
    expect(fRatioDensity(0, 3, 20)).toBe(0);
    expect(fRatioDensity(-2, 3, 20)).toBe(0);
  });

  test('the ends of a probability', () => {
    // `0^0` is 1: every trial fails, or every trial succeeds.
    expect(binomialMass(0, 5, 0)).toBe(1);
    expect(binomialMass(1, 5, 0)).toBe(0);
    expect(binomialMass(5, 5, 1)).toBe(1);
    expect(binomialMass(4, 5, 1)).toBe(0);
    expect(binomialMass(0, 0, 0.3)).toBe(1);
    expect(negativeBinomialMass(0, 5, 1)).toBe(1);
    expect(negativeBinomialMass(2, 5, 1)).toBe(0);
  });

  test('NaN for a NaN operand and for a parameter outside the domain', () => {
    expect(poissonMass(NaN, 2)).toBeNaN();
    expect(poissonMass(2, NaN)).toBeNaN();
    expect(poissonMass(2, 0)).toBeNaN();
    expect(poissonMass(2, -1)).toBeNaN();
    expect(poissonMass(2, Infinity)).toBeNaN();
    expect(binomialMass(2, 5.5, 0.3)).toBeNaN();
    expect(binomialMass(2, -1, 0.3)).toBeNaN();
    expect(binomialMass(2, 5, 1.5)).toBeNaN();
    expect(binomialMass(NaN, 5, 0.3)).toBeNaN();
    expect(negativeBinomialMass(2, 0, 0.3)).toBeNaN();
    expect(negativeBinomialMass(2, 5, 0)).toBeNaN();
    expect(gammaDensity(1, 0, 1)).toBeNaN();
    expect(gammaDensity(1, 2, -1)).toBeNaN();
    expect(gammaDensity(NaN, 2, 1)).toBeNaN();
    expect(chiSquareDensity(1, 0)).toBeNaN();
    expect(betaDensity(0.5, 0, 1)).toBeNaN();
    expect(betaDensity(0.5, 1, Infinity)).toBeNaN();
    expect(fRatioDensity(1, -3, 20)).toBeNaN();
    expect(fRatioDensity(1, 3, NaN)).toBeNaN();
  });

  test('NaN where a quotient of the operands is outside the doubles', () => {
    // The values are 0.5642 and 3.989e14: no wrong number in their place.
    // `P(0.5, 10^-400)` is `1.128e-200`.
    expect(gammaCumulative(1e-200, 0.5, 1e200)).toBeNaN();
    expect(gammaDensity(1e-200, 0.5, 1e200)).toBeNaN();
    expect(fRatioDensity(1e-30, 1, 1e300)).toBeNaN();
    // The density of the shape 1 is `1/θ` at every such point.
    expect(gammaDensity(1e-200, 1, 1e200)).toBe(1e-200);
  });
});

// `x`, `α`, `θ` and `P(α, x/θ)` at the double `x/θ`: mpmath at 50 digits,
// `gammainc(α, 0, x/θ, regularized=True)`.
// prettier-ignore
const GAMMA_CUMULATIVE: [number, number, number, number][] = [
  [1e-10, 2, 1, 4.999999999666667031e-21],
  [1e-05, 2, 1, 4.9999666667916671514e-11],
  [0.5, 2, 1, 0.090204010431049864594],
  [3, 2, 1, 0.80085172652854422808],
  [40, 2, 1, 0.99999999999999982582],
  [0.001, 0.5, 2, 0.02522712063003961172],
  [2.5, 0.5, 2, 0.88615370199334194972],
  [1e-08, 7, 0.25, 3.2507935370158755147e-56],
  [150, 200, 1, 0.000057096885742082442735],
  [200, 200, 1, 0.50940341800723632503],
  [260, 200, 1, 0.99995249987555699124],
  [1e-20, 1, 3, 3.3333333333333332759e-21],
  [5, 1, 3, 0.81112439716243817552],
  [900, 1000, 1, 0.00054990226571178292301],
  [1e-300, 0.01, 1, 0.0010057065285003849153],
  [0.004, 12.5, 0.001, 0.0005050552114072541107],
  [100000, 2.5, 10000, 0.99875026943696862459],
];

describe('the distribution function of a gamma distribution', () => {
  test('within 5e-14, also in the lower tail', () => {
    const bad: string[] = [];
    for (const [x, alpha, theta, want] of GAMMA_CUMULATIVE) {
      const got = gammaCumulative(x, alpha, theta);
      if (!(Math.abs(got - want) <= 5e-14 * want))
        bad.push(`gammaCumulative(${x}, ${alpha}, ${theta}): ${got}, ${want}`);
    }
    expect(bad).toEqual([]);
  });

  test('a chi-square distribution is the gamma one of shape k/2 and scale 2', () => {
    for (const [x, k] of [
      [1e-10, 4],
      [3, 1],
      [40, 7],
      [-1, 3],
    ])
      expect(chiSquareCumulative(x, k)).toBe(gammaCumulative(x, k / 2, 2));
  });

  test('0 off the support, 1 at +∞, NaN outside the domain', () => {
    expect(gammaCumulative(0, 2, 1)).toBe(0);
    expect(gammaCumulative(-3, 2, 1)).toBe(0);
    expect(gammaCumulative(-Infinity, 2, 1)).toBe(0);
    expect(gammaCumulative(Infinity, 2, 1)).toBe(1);
    expect(gammaCumulative(NaN, 2, 1)).toBeNaN();
    expect(gammaCumulative(1, 0, 1)).toBeNaN();
    expect(gammaCumulative(1, 2, -1)).toBeNaN();
    expect(gammaCumulative(1, Infinity, 1)).toBeNaN();
    expect(gammaCumulative(1, 2, NaN)).toBeNaN();
    expect(chiSquareCumulative(1, 0)).toBeNaN();
  });
});
