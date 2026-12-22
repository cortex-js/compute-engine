import { compileEpsil } from '../../src/epsil/compile-program.js';

function run(source: string) {
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const entry = unit.program.link();
  const value = entry.run();
  expect(entry.run()).toEqual(value);
  return value;
}

describe('Verified numerical services', () => {
  test('sample and distribution moments use distinct domains', () => {
    expect(
      run(`let xs = [1,2,3]
let d = normalDistribution(7,3)
[mean(d), variance(d), standardDeviation(d), variance(xs),
 standardDeviation(xs), mode([3,1,3,1]), covariance(xs,2*xs), covariance([(1,2),(2,4),(3,6)])]`)
    ).toEqual([7, 9, 3, 1, 1, 1, 2, 2]);
  });

  test('coefficient order and regression shape', () => {
    const [a, b, c] = run(`let x = [1,2,3,4]
let line = linearRegression(x,2*x+1)
[line[1],line[2],polynomialFit(x,1+2*x+3*x^2,2)[3]]`) as number[];
    expect(a).toBeCloseTo(1, 12);
    expect(b).toBeCloseTo(2, 12);
    expect(c).toBeCloseTo(3, 12);
  });

  test('fit and root kernels capture the current scalar on each call', () => {
    const [a, b, c] =
      run(`function solveFor(t: real) {findRoot(x^2-t,[(x,1)]).parameters.x}
let fit = findFit([(0,1),(1,3),(2,5)],m*x+b,[m,b],[x])
[fit.parameters.m,solveFor(4),solveFor(9)]`) as number[];
    expect(a).toBeCloseTo(2, 7);
    expect(b).toBeCloseTo(2, 7);
    expect(c).toBeCloseTo(3, 7);
  });

  test('adaptive quadrature through a real density', () => {
    expect(
      run('nIntegrate(x => pdf(exponentialDistribution(2),x),0,oo)')
    ).toBeCloseTo(1, 9);
  });

  test('erases requested precision and preserves lexical names', () => {
    expect(
      run(
        'function f(e:real) { e+1 }\n[N(1/3,50), f(2), e, infinity, legendreP(2,0)]'
      )
    ).toEqual([1 / 3, 3, Math.E, Infinity, -0.5]);
  });

  test('type comparisons on a static signature', () => {
    expect(
      run(`function logDensity(x:real) pure -> real {-x^2}
Subtype(type(logDensity), "(real) random -> real")`)
    ).toBe(true);
  });

  test('insert is persistent and counts negative positions from the end', () => {
    expect(
      run('let xs=[1,3]\n[insert(xs,-2,2), xs, insert(xs,-1,4), isEmpty([])]')
    ).toEqual([[1, 2, 3], [1, 3], [1, 3, 4], true]);
  });

  test.each([
    'nIntegrate(x => random(),0,1)',
    'nIntegrate(x => exp(i*x),0,pi)',
    'findRoot(random()+x,[(x,1)])',
    'findFit([(1,2)],a*x,[(a,1,0,2)],[x])',
    'function f(x) {Subtype(type(x),"integer")}\nf(3)',
  ])('declines before entry for %s', (source) => {
    expect(compileEpsil('print(1)\n' + source, { structured: true }).kind).toBe(
      'declined'
    );
  });
});

test('vector-only fits use one-based indices', () => {
  expect(run('findFit([1,3,5],m*x+b,[m,b],[x]).parameters.b')).toBeCloseTo(
    -1,
    7
  );
});

test('sample moments and Legendre polynomials respect complex inputs', () => {
  const [v, sd, avg, p] = run(
    '[variance([1,1+2i,3]), standardDeviation([i,-i]), mean([i,-i]), legendreP(2,i)]'
  ) as number[];
  expect(v).toBeCloseTo(8 / 3, 13);
  expect(sd).toBeCloseTo(Math.SQRT2, 13);
  expect(avg).toBe(0);
  expect(p).toBe(-2);
});

test('scalar services preserve the axes of broadcast inputs', () => {
  expect(run('legendreP(2,[0,1,2])')).toEqual([-0.5, 1, 5.5]);
  expect(run('gammaRegularized(2,[0,1])')).toEqual([
    1,
    expect.closeTo(2 / Math.E, 12),
  ]);
  expect(run('betaRegularized([0,0.5,1],2,2)')).toEqual([
    0,
    expect.closeTo(0.5, 12),
    1,
  ]);
  expect(run('erfInv([0,0.3])')).toEqual([
    0,
    expect.closeTo(0.2724627147267543, 12),
  ]);
  expect(run('quantile([1,2,3],[[0,0.5],[0.75,1]])')).toEqual([
    [1, 2],
    [2.5, 3],
  ]);
});
