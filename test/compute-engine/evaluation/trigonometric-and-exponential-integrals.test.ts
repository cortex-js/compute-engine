import { ComputeEngine } from '../../../src/compute-engine';
import { expectApprox } from '../fixtures/special-functions';

const ce = new ComputeEngine();

// Sine and cosine integrals (ROADMAP B2: ∫sin x/x → Si, ∫cos x/x → Ci).
// Numeric evaluation is machine-precision only (no bignum kernel; ROADMAP B1).
describe('SINE & COSINE INTEGRALS (Si, Ci)', () => {
  test('Si(1) ≈ 0.9460830703671830', () =>
    expectApprox(ce.expr(['SinIntegral', 1]), 0.946083070367183, 1e-12));

  test('Si(2) ≈ 1.6054129768026948', () =>
    expectApprox(ce.expr(['SinIntegral', 2]), 1.6054129768026948, 1e-12));

  test('Si(10) ≈ 1.6583475942188740 (continued-fraction regime)', () =>
    expectApprox(ce.expr(['SinIntegral', 10]), 1.658347594218874, 1e-12));

  test('Si is odd: Si(−1) = −Si(1)', () =>
    expectApprox(ce.expr(['SinIntegral', -1]), -0.946083070367183, 1e-12));

  test('Si(0) = 0, Si(∞) = π/2', () => {
    expect(ce.expr(['SinIntegral', 0]).N().re).toBe(0);
    expectApprox(
      ce.expr(['SinIntegral', ce.PositiveInfinity]),
      Math.PI / 2,
      1e-12
    );
  });

  test('Ci(1) ≈ 0.3374039229009681', () =>
    expectApprox(ce.expr(['CosIntegral', 1]), 0.3374039229009681, 1e-12));

  test('Ci(2) ≈ 0.4229808287748649', () =>
    expectApprox(ce.expr(['CosIntegral', 2]), 0.4229808287748649, 1e-12));

  test('Ci(10) ≈ −0.04545643300445537', () =>
    expectApprox(ce.expr(['CosIntegral', 10]), -0.04545643300445537, 1e-12));

  test('Ci(0) = −∞', () =>
    expect(ce.expr(['CosIntegral', 0]).evaluate().re).toBe(-Infinity));

  test('d/dx Si(x) = sin(x)/x, d/dx Ci(x) = cos(x)/x', () => {
    expect(
      ce
        .expr(['D', ['SinIntegral', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toEqual('sin(x) / x');
    expect(
      ce
        .expr(['D', ['CosIntegral', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toEqual('cos(x) / x');
  });
});

// Exponential and logarithmic integrals (ROADMAP B2: ∫eˣ/x → Ei,
// ∫1/ln x → li). Machine-precision only (no bignum kernel; ROADMAP B1).
describe('EXPONENTIAL & LOGARITHMIC INTEGRALS (Ei, li)', () => {
  test('Ei(1) ≈ 1.8951178163559368', () =>
    expectApprox(ce.expr(['ExpIntegralEi', 1]), 1.8951178163559368, 1e-12));

  test('Ei(2) ≈ 4.954234356001890 (asymptotic-free regime)', () =>
    expectApprox(ce.expr(['ExpIntegralEi', 2]), 4.95423435600189, 1e-12));

  test('Ei(10) ≈ 2492.2289762418777', () =>
    expectApprox(ce.expr(['ExpIntegralEi', 10]), 2492.2289762418777, 1e-9));

  test('Ei(40) ≈ 6.0397182636112e15 (asymptotic-series regime)', () =>
    expectApprox(ce.expr(['ExpIntegralEi', 40]), 6.0397182636112e15, 1e-12));

  test('Ei is not odd: Ei(−1) ≈ −0.21938393439552029', () =>
    expectApprox(ce.expr(['ExpIntegralEi', -1]), -0.21938393439552029, 1e-12));

  test('Ei(0) = −∞, Ei(+∞) = +∞, Ei(−∞) = 0', () => {
    expect(ce.expr(['ExpIntegralEi', 0]).evaluate().re).toBe(-Infinity);
    expect(ce.expr(['ExpIntegralEi', ce.PositiveInfinity]).evaluate().re).toBe(
      Infinity
    );
    expect(ce.expr(['ExpIntegralEi', ce.NegativeInfinity]).evaluate().re).toBe(
      0
    );
  });

  // Exactness contract: a transcendental of an exact argument stays symbolic
  // under evaluate(); only .N() numericizes.
  test('Ei(2) stays symbolic under evaluate(), numericizes under N()', () => {
    expect(ce.expr(['ExpIntegralEi', 2]).evaluate().toString()).toEqual(
      'ExpIntegralEi(2)'
    );
    expectApprox(ce.expr(['ExpIntegralEi', 2]).N(), 4.95423435600189, 1e-12);
  });

  test('li(2) ≈ 1.0451637801174927', () =>
    expectApprox(ce.expr(['LogIntegral', 2]), 1.0451637801174927, 1e-12));

  test('li(10) ≈ 6.165599504787297', () =>
    expectApprox(ce.expr(['LogIntegral', 10]), 6.165599504787297, 1e-11));

  // Ramanujan–Soldner constant μ: li(μ) = 0.
  test('li(μ) = 0 at the Ramanujan–Soldner constant', () =>
    expect(
      Math.abs(ce.expr(['LogIntegral', 1.4513692348833810502]).N().re!)
    ).toBeLessThan(1e-12));

  test('li(0) = 0, li(1) = −∞', () => {
    expect(ce.expr(['LogIntegral', 0]).evaluate().re).toBe(0);
    expect(ce.expr(['LogIntegral', 1]).evaluate().re).toBe(-Infinity);
  });

  test('d/dx Ei(x) = e^x/x, d/dx li(x) = 1/ln x', () => {
    expect(
      ce
        .expr(['D', ['ExpIntegralEi', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toEqual('e^x / x');
    expect(
      ce
        .expr(['D', ['LogIntegral', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toEqual('1 / ln(x)');
  });
});

// Complex-argument numeric evaluation of Ei, Si, Ci (closes a Rubi-
// verification gap). Reference values from mpmath (dps=20); the underlying
// kernels are built on E₁(z) = Γ(0, z) via incompleteGammaUpperComplex, so
// accuracy tracks that kernel (≲1e-12 for small/moderate |z|, degrading toward
// ~1e-10 in the large-|z| asymptotic region — see numeric-complex.ts).
describe('COMPLEX-ARGUMENT Ei, Si, Ci', () => {
  // Assert a complex .N() result within an absolute+relative tolerance.
  const expectComplex = (expr: any, re: number, im: number, tol = 1e-11) => {
    const v = expr.N();
    const scale = Math.hypot(re, im) * tol + tol;
    expect(Math.abs(v.re - re)).toBeLessThan(scale);
    expect(Math.abs(v.im - im)).toBeLessThan(scale);
  };
  const z = (re: number, im: number): any => ['Complex', re, im];

  // --- Reference values pinned from the task (mpmath, 20 digits) ---
  test('Ei(2+3i) = −0.361551944599640 + 5.270548435813695i', () =>
    expectComplex(
      ce.expr(['ExpIntegralEi', z(2, 3)]),
      -0.36155194459964029541,
      5.270548435813694627
    ));

  test('Ei(−1+i) = −0.000281624451981 + 2.962268118550434i', () =>
    expectComplex(
      ce.expr(['ExpIntegralEi', z(-1, 1)]),
      -0.00028162445198141832551,
      2.9622681185504342983
    ));

  test('Si(2+3i) = 4.547513889562289 + 1.399196580646055i', () =>
    expectComplex(
      ce.expr(['SinIntegral', z(2, 3)]),
      4.5475138895622892199,
      1.3991965806460547895
    ));

  test('Ci(2+3i) = 1.408292501520850 − 2.983617742029605i', () =>
    expectComplex(
      ce.expr(['CosIntegral', z(2, 3)]),
      1.4082925015208495188,
      -2.9836177420296050931
    ));

  // --- Four quadrants (moderate |z|) ---
  test('Ei/Si/Ci at 5−4i (fourth quadrant)', () => {
    expectComplex(
      ce.expr(['ExpIntegralEi', z(5, -4)]),
      -25.859146300916343214,
      -2.0659670718537599856
    );
    expectComplex(
      ce.expr(['SinIntegral', z(5, -4)]),
      -1.7404102535672612819,
      3.1604160641549284249
    );
    expectComplex(
      ce.expr(['CosIntegral', z(5, -4)]),
      -3.1627164950516224925,
      -3.3124076201488326073
    );
  });

  test('Ei/Si/Ci at −5+4i (second quadrant)', () => {
    expectComplex(
      ce.expr(['ExpIntegralEi', z(-5, 4)]),
      0.0001035016551439969064,
      3.1425282146397831621
    );
    expectComplex(
      ce.expr(['SinIntegral', z(-5, 4)]),
      1.7404102535672612819,
      -3.1604160641549284249
    );
    expectComplex(
      ce.expr(['CosIntegral', z(-5, 4)]),
      -3.1627164950516224925,
      -0.17081496655903936887
    );
  });

  test('Ei/Si/Ci at −0.1−0.2i (third quadrant, small |z|)', () => {
    expectComplex(
      ce.expr(['ExpIntegralEi', z(-0.1, -0.2)]),
      -1.027547308779188102,
      -2.2243571819434269873
    );
    expectComplex(
      ce.expr(['SinIntegral', z(-0.1, -0.2)]),
      -0.10061179436187763154,
      -0.20011047698957614353
    );
    expectComplex(
      ce.expr(['CosIntegral', z(-0.1, -0.2)]),
      -0.91315779064180127647,
      -2.0444689459704626664
    );
  });

  // --- Both imaginary half-axes (branch-cut / signed-zero sensitive) ---
  test('Ei/Si/Ci on the upper imaginary axis (3i)', () => {
    expectComplex(
      ce.expr(['ExpIntegralEi', z(0, 3)]),
      0.11962978600800032763,
      3.4194488547943648756
    );
    expectComplex(
      ce.expr(['SinIntegral', z(0, 3)]),
      0.0,
      4.9734404758598067977
    );
    expectComplex(
      ce.expr(['CosIntegral', z(0, 3)]),
      4.9603920947656097603,
      1.5707963267948966192
    );
  });

  test('Ei/Si/Ci on the lower imaginary axis (−3i)', () => {
    expectComplex(
      ce.expr(['ExpIntegralEi', z(0, -3)]),
      0.11962978600800032763,
      -3.4194488547943648756
    );
    expectComplex(
      ce.expr(['SinIntegral', z(0, -3)]),
      0.0,
      -4.9734404758598067977
    );
    expectComplex(
      ce.expr(['CosIntegral', z(0, -3)]),
      4.9603920947656097603,
      -1.5707963267948966192
    );
  });

  // --- Large |z| asymptotic region (the incomplete-Γ kernel's harder band) ---
  test('Ei/Si/Ci at −30+40i (large |z|, asymptotic branch)', () => {
    expectComplex(
      ce.expr(['ExpIntegralEi', z(-30, 40)]),
      1.8442670872039556112e-15,
      3.1415926535897933699,
      1e-9
    );
    expectComplex(
      ce.expr(['SinIntegral', z(-30, 40)]),
      2097913261506350.3259,
      -1149478706763855.1113,
      1e-9
    );
    expectComplex(
      ce.expr(['CosIntegral', z(-30, 40)]),
      -1149478706763855.1113,
      -2097913261506348.7551,
      1e-9
    );
  });

  test('Ei/Si/Ci at 50+10i (large |z|)', () => {
    expectComplex(
      ce.expr(['ExpIntegralEi', z(50, 10)]),
      -96553591638824579850.0,
      -37865406213393255819.0,
      1e-9
    );
    expectComplex(
      ce.expr(['SinIntegral', z(50, 10)]),
      -214.30061584511994363,
      -18.939440913649358639,
      1e-9
    );
    expectComplex(
      ce.expr(['CosIntegral', z(50, 10)]),
      -18.939441324476748194,
      215.87141138636322563,
      1e-9
    );
  });

  // --- Exactness contract: a Gaussian-integer argument stays symbolic under
  // evaluate(), numericizes under N(). ---
  test('Ei(2+3i) stays symbolic under evaluate(), numericizes under N()', () => {
    expect(
      ce
        .expr(['ExpIntegralEi', z(2, 3)])
        .evaluate()
        .toString()
    ).toEqual('ExpIntegralEi((2 + 3i))');
    expectComplex(
      ce.expr(['ExpIntegralEi', z(2, 3)]),
      -0.36155194459964029541,
      5.270548435813694627
    );
  });

  // Ei is real only for a real argument (CE-4895)
  test.each([
    ['real', 'real | signed_infinity'],
    ['real | signed_infinity', 'real | signed_infinity'],
    ['broadcastable<real>', 'broadcastable<real | signed_infinity>'],
    ['complex', 'complex | infinity'],
    ['complex | signed_infinity', 'complex | infinity'],
    ['complex | infinity', 'number'],
    ['real | nan', 'number'],
    ['number', 'number'],
  ])('type of Ei(x) with x: %s', (type, expected) => {
    const engine = new ComputeEngine();
    engine.declare('x', type);
    expect(engine.expr(['ExpIntegralEi', 'x']).type.toString()).toBe(expected);
  });

  // --- Regression: the real-argument path is untouched ---
  test('real-argument path unchanged (Ei(3), Si(2), Ci(2), Ei(−2), Ci(−2))', () => {
    expectApprox(ce.expr(['ExpIntegralEi', 3]), 9.933832570625415, 1e-12);
    expectApprox(ce.expr(['SinIntegral', 2]), 1.6054129768026948, 1e-12);
    expectApprox(ce.expr(['CosIntegral', 2]), 0.4229808287748649, 1e-12);
    expectApprox(ce.expr(['ExpIntegralEi', -2]), -0.04890051070806112, 1e-12);
    // Ci(−2) is the PRINCIPAL value Ci(2) + iπ (ruled 2026-09-01; the
    // machine kernel used to return the real part Ci(|x|) alone).
    const cm2 = ce.expr(['CosIntegral', -2]).N();
    expect(Math.abs(cm2.re - 0.4229808287748649)).toBeLessThan(1e-12);
    expect(cm2.im).toBeCloseTo(Math.PI, 12);
  });
});

// Hyperbolic sine and cosine integrals (Shi, Chi) — the engine-side kernels
// behind the Rubi Chapter-7 inverse-hyperbolic corpus (RUBI.md §5, Phase R21).
// Real kernels build on Ei: Shi(x) = (Ei(x)−Ei(−x))/2, Chi(|x|) =
// (Ei(|x|)+Ei(−|x|))/2. Complex kernels reuse the validated Si/Ci kernels:
// Shi(z) = −i·Si(iz), Chi(z) = Ci(iz) − iπ/2 (reflected into the left
// half-plane). Reference values from mpmath (dps=25).
describe('HYPERBOLIC SINE & COSINE INTEGRALS (Shi, Chi)', () => {
  test('Shi(1) ≈ 1.0572508753757285', () =>
    expectApprox(ce.expr(['SinhIntegral', 1]), 1.0572508753757285, 1e-12));

  test('Shi(2) ≈ 2.5015674333549756', () =>
    expectApprox(ce.expr(['SinhIntegral', 2]), 2.5015674333549756, 1e-12));

  test('Shi(10) ≈ 1246.1144901994233', () =>
    expectApprox(ce.expr(['SinhIntegral', 10]), 1246.1144901994233, 1e-9));

  test('Shi is odd: Shi(−1) = −Shi(1)', () =>
    expectApprox(ce.expr(['SinhIntegral', -1]), -1.0572508753757285, 1e-12));

  test('Shi(0) = 0, Shi(±∞) = ±∞', () => {
    expect(ce.expr(['SinhIntegral', 0]).N().re).toBe(0);
    expect(ce.expr(['SinhIntegral', ce.PositiveInfinity]).evaluate().re).toBe(
      Infinity
    );
    expect(ce.expr(['SinhIntegral', ce.NegativeInfinity]).evaluate().re).toBe(
      -Infinity
    );
  });

  test('Chi(1) ≈ 0.8378669409802082', () =>
    expectApprox(ce.expr(['CoshIntegral', 1]), 0.8378669409802082, 1e-12));

  test('Chi(2) ≈ 2.4526669226469145', () =>
    expectApprox(ce.expr(['CoshIntegral', 2]), 2.4526669226469145, 1e-12));

  test('Chi(10) ≈ 1246.1144860424544', () =>
    expectApprox(ce.expr(['CoshIntegral', 10]), 1246.1144860424544, 1e-9));

  test('Chi(0) = −∞, Chi(∞) = ∞', () => {
    expect(ce.expr(['CoshIntegral', 0]).evaluate().re).toBe(-Infinity);
    expect(ce.expr(['CoshIntegral', ce.PositiveInfinity]).evaluate().re).toBe(
      Infinity
    );
  });

  test('Chi(−2) is the principal value Chi(2) + iπ', () => {
    // Ruled 2026-09-01; the machine kernel used to return the real part
    // Chi(|x|) alone.
    const c = ce.expr(['CoshIntegral', -2]).N();
    expect(Math.abs(c.re - 2.4526669226469145)).toBeLessThan(1e-12);
    expect(c.im).toBeCloseTo(Math.PI, 12);
  });

  test('d/dx Shi(x) = sinh(x)/x, d/dx Chi(x) = cosh(x)/x', () => {
    expect(
      ce
        .expr(['D', ['SinhIntegral', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toEqual('sinh(x) / x');
    expect(
      ce
        .expr(['D', ['CoshIntegral', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toEqual('cosh(x) / x');
  });

  // --- Complex arguments (reuse the Si/Ci complex kernels) ---
  const expectComplex = (expr: any, re: number, im: number, tol = 1e-11) => {
    const v = expr.N();
    const scale = Math.hypot(re, im) * tol + tol;
    expect(Math.abs(v.re - re)).toBeLessThan(scale);
    expect(Math.abs(v.im - im)).toBeLessThan(scale);
  };
  const z = (re: number, im: number): any => ['Complex', re, im];

  test('Shi/Chi at 2+3i (first quadrant)', () => {
    expectComplex(
      ce.expr(['SinhIntegral', z(2, 3)]),
      -0.19318907627191982917,
      2.6454325553623696248
    );
    expectComplex(
      ce.expr(['CoshIntegral', z(2, 3)]),
      -0.16836286832772046624,
      2.6251158804513250022
    );
  });

  test('Shi/Chi at 5−4i (fourth quadrant)', () => {
    expectComplex(
      ce.expr(['SinhIntegral', z(5, -4)]),
      -12.929624901285743606,
      -1.0334513164518749546
    );
    expectComplex(
      ce.expr(['CoshIntegral', z(5, -4)]),
      -12.929521399630599609,
      -1.032515755401885031
    );
  });

  test('Shi/Chi at −5+4i (second quadrant)', () => {
    expectComplex(
      ce.expr(['SinhIntegral', z(-5, 4)]),
      12.929624901285743606,
      1.0334513164518749546
    );
    expectComplex(
      ce.expr(['CoshIntegral', z(-5, 4)]),
      -12.929521399630599609,
      2.1090768981879082075
    );
  });

  test('Shi/Chi at −0.1−0.2i (third quadrant, small |z|)', () => {
    expectComplex(
      ce.expr(['SinhIntegral', z(-0.1, -0.2)]),
      -0.099389572304054796745,
      -0.19988825634331751975
    );
    expectComplex(
      ce.expr(['CoshIntegral', z(-0.1, -0.2)]),
      -0.92815773647513330525,
      -2.0244689256001094676
    );
  });

  // Branch-cut / signed-zero sensitive: on the imaginary axis iz lands on the
  // real axis, so Chi's +iπ upper-branch restoration is exercised here.
  test('Shi/Chi on the upper imaginary axis (3i)', () => {
    expectComplex(
      ce.expr(['SinhIntegral', z(0, 3)]),
      0.0,
      1.8486525279994682564
    );
    expectComplex(
      ce.expr(['CoshIntegral', z(0, 3)]),
      0.11962978600800032763,
      1.5707963267948966192
    );
  });

  test('Shi/Chi on the lower imaginary axis (−3i)', () => {
    expectComplex(
      ce.expr(['SinhIntegral', z(0, -3)]),
      0.0,
      -1.8486525279994682564
    );
    expectComplex(
      ce.expr(['CoshIntegral', z(0, -3)]),
      0.11962978600800032763,
      -1.5707963267948966192
    );
  });

  test('Shi/Chi at 50+10i (large |z|)', () => {
    expectComplex(
      ce.expr(['SinhIntegral', z(50, 10)]),
      -48276795819412289925.0,
      -18932703106696627910.0,
      1e-9
    );
    expectComplex(
      ce.expr(['CoshIntegral', z(50, 10)]),
      -48276795819412289925.0,
      -18932703106696627910.0,
      1e-9
    );
  });

  // Exactness contract: a Gaussian-integer argument stays symbolic under
  // evaluate(), numericizes under N().
  test('Shi(2) stays symbolic under evaluate(), numericizes under N()', () => {
    expect(ce.expr(['SinhIntegral', 2]).evaluate().toString()).toEqual(
      'SinhIntegral(2)'
    );
    expectApprox(ce.expr(['SinhIntegral', 2]).N(), 2.5015674333549756, 1e-12);
  });
});
