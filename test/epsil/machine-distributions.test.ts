import { compileEpsil } from '../../src/epsil/compile-program.js';

function run(source: string) {
  const result = compileEpsil(source, { structured: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  const entry = result.program.link({});
  const first = entry.run();
  expect(entry.run()).toEqual(first);
  return first;
}

describe('Machine distribution services', () => {
  // For continuous laws an interior quantile round-trips. The density
  // checks use elementary cases, including t(1) = Cauchy and F(2,2).
  test.each([
    ['normalDistribution(0,1)', 1 / Math.sqrt(2 * Math.PI), 0],
    ['uniformDistribution(-2,3)', 0.2, 1],
    ['exponentialDistribution(2)', 2 / Math.E, 0.5],
    ['gammaDistribution(2,1)', 1 / Math.E, 1],
    ['betaDistribution(2,2)', 1.5, 0.5],
    ['chiSquareDistribution(2)', 0.5 / Math.E, 2],
    ['studentTDistribution(1)', 1 / Math.PI, 0],
    ['fRatioDistribution(2,2)', 0.25, 1],
  ] as const)('%s', (d, density, x) => {
    const result = run(
      `let law = ${d}\n[pdf(law,${x}), cdf(law, quantile(law, 0.7))]`
    ) as number[];
    expect(result[0]).toBeCloseTo(density, 12);
    expect(result[1]).toBeCloseTo(0.7, 12);
  });

  test.each([
    ['binomialDistribution(3,0.5)', 1 / 8],
    ['poissonDistribution(1)', 1 / Math.E],
    ['geometricDistribution(0.5)', 0.5],
    ['negativeBinomialDistribution(2,0.5)', 0.25],
    ['hypergeometricDistribution(2,2,4)', 1 / 6],
  ] as const)('%s counts integer outcomes', (d, mass) => {
    const result = run(
      `let law = ${d}\n[pdf(law,0), pdf(law,0.5), cdf(law,0.5), quantile(law,0.1)]`
    ) as number[];
    expect(result[0]).toBeCloseTo(mass, 12);
    expect(result[1]).toBe(0);
    expect(result[2]).toBeCloseTo(mass, 12);
    expect(result[3]).toBe(0);
  });

  test('shifted support and vector probabilities', () => {
    expect(run('quantile([NaN,1,2],0.5)')).toBeNaN();
    expect(run('quantile(hypergeometricDistribution(3,3,4),[0,1])')).toEqual([
      2, 3,
    ]);
    expect(run('let xs = [3,1,2]\n[quantile(xs,[0,0.5,1]),xs]')).toEqual([
      [1, 2, 3],
      [3, 1, 2],
    ]);
  });

  test('seeded sampling without replacement follows the engine draw order', () => {
    expect(run('withRandomSeed(7, randomSample(1..20,5))')).toEqual([
      2, 5, 7, 16, 8,
    ]);
    expect(run('withRandomSeed(7, randomSample("abcd",3))')).toBe('abc');
  });

  test('regularized functions and inverse error function', () => {
    expect(run('betaRegularized(0.5,2,2)')).toBeCloseTo(0.5, 12);
    expect(run('gammaRegularized(2,1)')).toBeCloseTo(2 / Math.E, 12);
    expect(run('erfInv(0.3)')).toBeCloseTo(0.2724627147267543, 12);
  });
});
