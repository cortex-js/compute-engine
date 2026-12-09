import assert from 'node:assert/strict';
import { Complex } from 'complex.js';
import { carlsonRJComplex } from '../../../src/compute-engine/numerics/numeric-complex';
import { isNumber } from '../../../src/compute-engine/boxed-expression/type-guards';
import { ComputeEngine } from '../../../src/compute-engine';
import { expectApprox } from '../fixtures/special-functions';

const ce = new ComputeEngine();

describe('ELLIPTIC INTEGRALS (parameter convention m = k²)', () => {
  test('K(0) = π/2', () => {
    expectApprox(ce.expr(['EllipticK', 0]), Math.PI / 2, 1e-14);
  });

  test('K(0.5) ≈ 1.8540746773013719', () => {
    expectApprox(ce.expr(['EllipticK', 0.5]), 1.8540746773013719, 1e-13);
  });

  test('E(0.5) ≈ 1.3506438810476755', () => {
    expectApprox(ce.expr(['EllipticE', 0.5]), 1.3506438810476755, 1e-13);
  });

  test('K(−1) ≈ 1.3110287771460598 (negative parameter)', () => {
    expectApprox(ce.expr(['EllipticK', -1]), 1.3110287771460598, 1e-13);
  });

  test('E(−1) ≈ 1.9100988945138560 (negative parameter)', () => {
    expectApprox(ce.expr(['EllipticE', -1]), 1.910098894513856, 1e-13);
  });

  test('K(0.99) ≈ 3.6956373629898747 (near the singularity)', () => {
    expectApprox(ce.expr(['EllipticK', 0.99]), 3.6956373629898747, 1e-12);
  });

  test('K(1) = +∞ exactly (Fungrim 45b157)', () => {
    expect(ce.expr(['EllipticK', 1]).evaluate().toString()).toBe('+oo');
  });

  test('E(1) = 1 exactly', () => {
    expect(ce.expr(['EllipticE', 1]).evaluate().re).toBe(1);
  });

  // DLMF 19.6.1 (issue #409)
  test('K(0) = E(0) = π/2 exactly; a float 0.0 numericizes', () => {
    for (const op of ['EllipticK', 'EllipticE']) {
      expect(ce.expr([op, 0]).evaluate().toString()).toBe('1/2 * pi');
      const v = ce.expr([op, { num: '0.0' }]).evaluate();
      assert(isNumber(v));
      expect(v.isExact).toBe(false);
      expect(v.re).toBeCloseTo(Math.PI / 2, 14);
    }
  });

  test('K(2) is complex: ≈ 1.3110287771 − 1.3110287771i (m > 1)', () => {
    const r = ce.expr(['EllipticK', 2]).N();
    expect(Math.abs(r.re - 1.3110287771460598)).toBeLessThan(1e-12);
    expect(Math.abs(r.im + 1.3110287771460598)).toBeLessThan(1e-12);
  });

  test('Legendre relation: E(m)K(1−m) + E(1−m)K(m) − K(m)K(1−m) = π/2', () => {
    const m = 0.3;
    const K = (x: number) => ce.expr(['EllipticK', x]).N().re;
    const E = (x: number) => ce.expr(['EllipticE', x]).N().re;
    const lhs = E(m) * K(1 - m) + E(1 - m) * K(m) - K(m) * K(1 - m);
    expect(Math.abs(lhs - Math.PI / 2)).toBeLessThan(1e-13);
  });

  test('AGM relation: K(m) = π/(2·AGM(1, √(1−m))) (Fungrim e15f43)', () => {
    const m = 0.7;
    const agmVal = ce.expr(['AGM', 1, Math.sqrt(1 - m)]).N().re;
    expectApprox(ce.expr(['EllipticK', m]), Math.PI / (2 * agmVal), 1e-13);
  });

  test('AGM(1, 2) ≈ 1.4567910310469068', () => {
    expectApprox(ce.expr(['AGM', 1, 2]), 1.4567910310469068, 1e-14);
  });

  test('AGM(z) is shorthand for AGM(1, z)', () => {
    expectApprox(ce.expr(['AGM', 2]), 1.4567910310469068, 1e-14);
  });
});

// Regression for cortex-js/compute-engine#346 part 1: complete E(m) at
// complex m went through an AGM cₙ-sum (A&S 17.6.4 continued to complex m)
// that returned wrong values in some regions off the real axis, from the
// third significant digit on (E(0.57+0.23i) came out as 1.3175 − 0.1205i,
// where the value is 1.3248 − 0.1197i), while `EllipticE(π/2, m)` (built on
// Carlson R_F/R_D) stayed correct. E(m) is now computed from R_F/R_D too.
// Reference values from mpmath 1.3 (`ellipe`), dps=30.
describe('COMPLEX-ARGUMENT EllipticE, EllipticK', () => {
  const expectComplex = (expr: any, re: number, im: number, tol = 1e-11) => {
    const v = expr.N();
    const scale = Math.hypot(re, im) * tol + tol;
    expect(Math.abs(v.re - re)).toBeLessThan(scale);
    expect(Math.abs(v.im - im)).toBeLessThan(scale);
  };
  const z = (re: number, im: number): any => ['Complex', re, im];

  test('E(0.57+0.23i) matches mpmath (the issue #346 repro)', () =>
    expectComplex(
      ce.expr(['EllipticE', z(0.57, 0.23)]),
      1.3248077726970516,
      -0.1197294454595117
    ));

  test('E(0.57+0.23i) matches E(π/2, 0.57+0.23i)', () => {
    const complete = ce.expr(['EllipticE', z(0.57, 0.23)]).N();
    const incomplete = ce
      .expr(['EllipticE', ['Divide', 'Pi', 2], z(0.57, 0.23)])
      .N();
    expect(Math.abs(complete.re - incomplete.re)).toBeLessThan(1e-11);
    expect(Math.abs(complete.im - incomplete.im)).toBeLessThan(1e-11);
  });

  test('E(2+i) matches mpmath (|m| > 1)', () =>
    expectComplex(
      ce.expr(['EllipticE', z(2, 1)]),
      0.991052601328069,
      -0.81879421395609
    ));

  test('E(−1+0.5i) matches mpmath (Re m < 0)', () =>
    expectComplex(
      ce.expr(['EllipticE', z(-1, 0.5)]),
      1.9175827859942576,
      -0.148960405566028
    ));

  test('E(0.3−0.4i) matches mpmath', () =>
    expectComplex(
      ce.expr(['EllipticE', z(0.3, -0.4)]),
      1.4625128107172381,
      0.1751606054169262
    ));

  // The quasi-periodic reduction (DLMF 19.2.10) for φ outside [−π/2, π/2]
  // adds 2k·E(m), so it inherits the complete-E fix directly.
  test('E(2, 0.57+0.23i): incomplete E at φ outside [−π/2, π/2]', () =>
    expectComplex(
      ce.expr(['EllipticE', 2, z(0.57, 0.23)]),
      1.6245313286877133,
      -0.1863687686016351
    ));

  test('K(0.57+0.23i) matches mpmath (the AGM route of K is unchanged)', () =>
    expectComplex(
      ce.expr(['EllipticK', z(0.57, 0.23)]),
      1.8599100402588483,
      0.2088229435403994
    ));

  test('real-argument path unchanged: E(0.5), E(−1), K(0.5)', () => {
    expectApprox(ce.expr(['EllipticE', 0.5]), 1.3506438810476755, 1e-13);
    expectApprox(ce.expr(['EllipticE', -1]), 1.910098894513856, 1e-13);
    expectApprox(ce.expr(['EllipticK', 0.5]), 1.8540746773013719, 1e-13);
  });

  // Real m > 1 also goes through the complex kernel. E(2) has equal real and
  // imaginary parts (exactly, by the reciprocal-modulus transformation), so
  // this checks the branch (Im > 0) and the accuracy of that route.
  test('E(2): equal real and imaginary parts, Im > 0', () => {
    const v = ce.expr(['EllipticE', 2]).N();
    expect(Math.abs(v.re - 0.5990701173677961)).toBeLessThan(1e-14);
    expect(Math.abs(v.im - 0.5990701173677961)).toBeLessThan(1e-14);
  });

  // Large |m|: the Carlson duplication loops overflowed above |m| ≈ 1e154
  // (a complex `pow(1.5)`, then a product of the order of |A|^{3/2}), which
  // left `EllipticE(1e300)` unevaluated. R_J now scales its arguments by
  // homogeneity, so E stays finite over the double range. For real m → +∞,
  // E(m) ≈ i·√m (DLMF 19.6.1 gives the growth; the real part, π/(4√m), is
  // below the relative precision of the complex value there).
  test('E(m) is finite at large |m| and grows like √m', () => {
    for (const [re, im] of [
      [1e200, 0],
      [1e300, 0],
      [-1e250, 0],
      [1e200, 1e200],
      [-1e250, 1e250],
    ]) {
      const v = ce.expr(['EllipticE', ['Complex', re, im]]).N();
      expect(Number.isFinite(v.re)).toBe(true);
      expect(Number.isFinite(v.im)).toBe(true);
      const mag = Math.hypot(re, im);
      const ratio = Math.hypot(v.re, v.im) / Math.sqrt(mag);
      expect(Math.abs(ratio - 1)).toBeLessThan(0.25);
    }
    const v = ce.expr(['EllipticE', 1e300]).N();
    expect(Math.abs(v.im / 1e150 - 1)).toBeLessThan(1e-12);
    const w = ce.expr(['EllipticE', -1e250]).N();
    expect(Math.abs(w.re / 1e125 - 1)).toBeLessThan(1e-12);
    expect(w.im).toBe(0);
  });

  // A real φ = ±π/2 is the complete integral. Through the general formula,
  // cos²(π/2) is 3.7e-33 rather than 0, and for m near 1 the two Carlson
  // terms grow like a logarithm and their difference lost every digit:
  // E(π/2 | 1 + 1e-20i) came out as 14.6 − 0.79i. It now routes to E(m).
  test('E(±π/2 | m) is the complete E(m), also for m near 1', () => {
    const v = ce.expr(['EllipticE', ['Divide', 'Pi', 2], z(1, 1e-20)]).N();
    expect(Math.abs(v.re - 1)).toBeLessThan(1e-12);
    expect(Math.abs(v.im)).toBeLessThan(1e-12);
    const w = ce
      .expr(['EllipticE', ['Negate', ['Divide', 'Pi', 2]], z(0.57, 0.23)])
      .N();
    expect(Math.abs(w.re + 1.3248077726970516)).toBeLessThan(1e-11);
    expect(Math.abs(w.im - 0.1197294454595117)).toBeLessThan(1e-11);
  });
});

//
// ---------------- Incomplete elliptic integrals (Carlson kernels) ----------------
// Reference values from mpmath 1.4 (ellipf/ellipe/ellippi, which share the
// Mathematica argument conventions: amplitude first, parameter m = k² last).
//

describe('INCOMPLETE ELLIPTIC INTEGRALS', () => {
  test('F(0|m) = 0 exactly', () => {
    expect(ce.expr(['EllipticF', 0, 0.7]).evaluate().re).toBe(0);
  });

  test('F(0.5|0.3) ≈ 0.5061402119623553', () => {
    expectApprox(ce.expr(['EllipticF', 0.5, 0.3]), 0.5061402119623553, 1e-13);
  });

  test('F(π/2|m) = K(m)', () => {
    const F = ce.expr(['EllipticF', ['Divide', 'Pi', 2], 0.6]).N().re;
    const K = ce.expr(['EllipticK', 0.6]).N().re;
    expect(Math.abs(F - K)).toBeLessThan(1e-13);
  });

  test('F(0.7|35/33) ≈ 0.7705379731043967 (parameter > 1)', () => {
    expectApprox(
      ce.expr(['EllipticF', 0.7, ['Rational', 35, 33]]),
      0.7705379731043967,
      1e-13
    );
  });

  test('F(2.5|0.4) ≈ 2.8960580511047858 (quasi-periodic extension)', () => {
    expectApprox(ce.expr(['EllipticF', 2.5, 0.4]), 2.8960580511047858, 1e-13);
  });

  test('F(−1.1|0.7) is odd in the amplitude', () => {
    expectApprox(ce.expr(['EllipticF', -1.1, 0.7]), -1.2745510218519169, 1e-13);
  });

  test('F(1.2|1.5) is complex when m·sin²φ > 1', () => {
    // mpmath: ellipf(1.2, 1.5) ≈ 1.6566381702 − 0.8479746002i
    const r = ce.expr(['EllipticF', 1.2, 1.5]).N();
    expect(Math.abs(r.re - 1.6566381702365942)).toBeLessThan(1e-12);
    expect(Math.abs(r.im - -0.8479746001827331)).toBeLessThan(1e-12);
  });

  test('E(0|m) = 0 exactly (two-argument form)', () => {
    expect(ce.expr(['EllipticE', 0, 0.7]).evaluate().re).toBe(0);
  });

  test('E(1.2|0.9) ≈ 0.9670376602886750 (incomplete, 2-arg)', () => {
    expectApprox(ce.expr(['EllipticE', 1.2, 0.9]), 0.967037660288675, 1e-13);
  });

  test('E(π/2|m) = E(m) (incomplete at π/2 is the complete integral)', () => {
    const Einc = ce.expr(['EllipticE', ['Divide', 'Pi', 2], 0.6]).N().re;
    const E = ce.expr(['EllipticE', 0.6]).N().re;
    expect(Math.abs(Einc - E)).toBeLessThan(1e-13);
  });

  test('E(0.9|−23/39) ≈ 0.9578110789725323 (negative parameter)', () => {
    expectApprox(
      ce.expr(['EllipticE', 0.9, ['Rational', -23, 39]]),
      0.9578110789725323,
      1e-13
    );
  });

  test('Π(0.3; 0.5|0.2) ≈ 0.5166436894954441 (incomplete, 3-arg)', () => {
    expectApprox(
      ce.expr(['EllipticPi', 0.3, 0.5, 0.2]),
      0.5166436894954441,
      1e-13
    );
  });

  test('Π(0.5; 2.2|0.3) ≈ 3.7827124221245074 (quasi-periodic extension)', () => {
    expectApprox(
      ce.expr(['EllipticPi', 0.5, 2.2, 0.3]),
      3.7827124221245074,
      1e-12
    );
  });

  test('Π(0.3|0.2) ≈ 1.9935011581986862 (complete, 2-arg)', () => {
    expectApprox(ce.expr(['EllipticPi', 0.3, 0.2]), 1.9935011581986862, 1e-13);
  });

  test('Π(0; φ|m) = F(φ|m) (zero characteristic)', () => {
    const P = ce.expr(['EllipticPi', 0, 0.8, 0.4]).N().re;
    const F = ce.expr(['EllipticF', 0.8, 0.4]).N().re;
    expect(Math.abs(P - F)).toBeLessThan(1e-13);
  });
});

describe('COMPLEX-PARAMETER EllipticPi (#422)', () => {
  // Reference values from mpmath 1.4 (`ellippi`, 20 digits). Outside the
  // argument configurations where the Carlson duplication theorem is known
  // to be valid (Re m > 1, or a characteristic n > 1), `carlsonRJComplex`
  // integrates the first part of the defining integral numerically along a
  // segment that leaves the real axis, as mpmath does, and these inputs all
  // take that route. They answered `ComplexInfinity` before.
  const expectComplex = (expr: any, re: number, im: number, tol = 1e-13) => {
    const v = expr.N();
    const scale = Math.hypot(re, im) * tol;
    expect(Math.abs(v.re - re)).toBeLessThan(scale);
    expect(Math.abs(v.im - im)).toBeLessThan(scale);
  };
  const z = (re: number, im: number): any => ['Complex', re, im];

  test('Π(2 | π/2 + 10⁻⁶i): a pole of the integrand next to the path', () =>
    // The characteristic n = 2 puts a pole on the real axis at a distance
    // of 2.5·10⁻⁷ from the integration segment; `carlsonRJComplex`
    // subtracts it analytically.
    expectComplex(
      ce.expr(['EllipticPi', 2, z(1.5707963267948966, 1e-6)]),
      -0.75756177117795986781,
      -6.1635025009534055746,
      1e-12
    ));

  test('Π(2 | 10¹⁰ + i): a pole next to a long path', () =>
    expectComplex(
      ce.expr(['EllipticPi', 2, z(1e10, 1)]),
      0.0000379223779682521189804345118539,
      0.000116527693470328035527012744283,
      1e-12
    ));

  test('Π(2 ± 10⁻¹⁴i | 0.3): a nearly real characteristic above 1', () => {
    // The pole of the integrand is 5·10⁻¹⁵ from the integration segment;
    // `carlsonRJComplex` subtracts it with the branch of the segment. The
    // two sides of the real axis give conjugate values.
    expectComplex(
      ce.expr(['EllipticPi', z(2, 1e-14), 0.3]),
      -0.15182298474780313919,
      1.703767831557402738,
      1e-12
    );
    expectComplex(
      ce.expr(['EllipticPi', z(2, -1e-14), 0.3]),
      -0.15182298474780313911,
      -1.703767831557402738,
      1e-12
    );
  });

  test('Π(2 ± 10⁻¹⁵i; π/2 + i | 0.3): a branch point next to the path', () => {
    // x = cos²φ ≈ −1.381 − 2.2·10⁻¹⁶i puts the branch point −x of the
    // integrand 2.2·10⁻¹⁶ above the integration segment, in its interior.
    // `carlsonRJComplex` splits the segment there and computes the distance
    // of each node to −x from its offset to the split point (CE-2443: the
    // real part had an error of 7·10⁻⁵ for −10⁻¹⁵i and −10⁻⁶i).
    const phi = z(1.5707963267948966, 1);
    expectComplex(
      ce.expr(['EllipticPi', z(2, -1e-15), phi, 0.3]),
      -0.151822984747810732002444,
      -2.541016641078802528532045,
      1e-12
    );
    expectComplex(
      ce.expr(['EllipticPi', z(2, -1e-6), phi, 0.3]),
      -0.151821337505942802910959,
      -2.541016727052596246329374,
      1e-12
    );
    expectComplex(
      ce.expr(['EllipticPi', z(2, 1e-15), phi, 0.3]),
      -0.1518229847478121723857983,
      0.866519022036001399924013,
      1e-12
    );
  });

  test('Π(3 + 10⁻¹³i | 0.5 + 0.5i): a nearly real characteristic, complex m', () =>
    expectComplex(
      ce.expr(['EllipticPi', z(3, 1e-13), z(0.5, 0.5)]),
      -0.20145133647151367048,
      0.97331309791034633492,
      1e-12
    ));

  test('Π(2 + 10⁻⁹i | π/2 + 10⁻⁶i): the pole off the axis, a small margin', () =>
    expectComplex(
      ce.expr(['EllipticPi', z(2, 1e-9), z(1.5707963267948966, 1e-6)]),
      -0.75756967132176009968,
      0.61811288592922070776,
      1e-12
    ));

  test('Π(2 | −5 ± 10⁻⁸i): the two sides of the real axis', () => {
    expectComplex(
      ce.expr(['EllipticPi', 2, z(-5, 1e-8)]),
      0.370886146862066717991485725257,
      -0.839625954253366675842101201031
    );
    expectComplex(
      ce.expr(['EllipticPi', 2, z(-5, -1e-8)]),
      0.370886145662601069160975716368,
      -0.839625954109347302324988353084
    );
  });

  test('Π(0.5 | 1.2 + 0.5i): Re m > 1', () =>
    expectComplex(
      ce.expr(['EllipticPi', 0.5, z(1.2, 0.5)]),
      2.4222884856310676535,
      1.4397130015184150915
    ));

  test('Π(0.3 | −2 + i)', () =>
    expectComplex(
      ce.expr(['EllipticPi', 0.3, z(-2, 1)]),
      1.3405995116625893975,
      0.13255942378466497872
    ));

  test('Π(1 + i | 0.3): a complex characteristic', () =>
    expectComplex(
      ce.expr(['EllipticPi', z(1, 1), 0.3]),
      1.1660193503749007285,
      1.2553187211387750345
    ));

  test('Π(−3 + 2i | 0.5 − 0.5i)', () =>
    expectComplex(
      ce.expr(['EllipticPi', z(-3, 2), z(0.5, -0.5)]),
      0.79908733973142223574,
      0.09939382029527715183
    ));

  test('Π(3 | 0.5 + 0.5i): a real characteristic above 1', () =>
    expectComplex(
      ce.expr(['EllipticPi', 3, z(0.5, 0.5)]),
      0.03599704988153406972,
      -1.4246827893404509107
    ));

  test('Π(0.5 | 2 ± 10⁻⁹i) are conjugates (Schwarz reflection)', () => {
    expectComplex(
      ce.expr(['EllipticPi', 0.5, z(2, 1e-9)]),
      1.5327383495309688618,
      2.1041333950576347747,
      1e-11
    );
    expectComplex(
      ce.expr(['EllipticPi', 0.5, z(2, -1e-9)]),
      1.5327383495309688618,
      -2.1041333950576347747,
      1e-11
    );
  });

  test('Π(0.5; 1 + 0.5i | 1.2 + 0.5i): incomplete, complex amplitude', () =>
    expectComplex(
      ce.expr(['EllipticPi', 0.5, z(1, 0.5), z(1.2, 0.5)]),
      0.7653528221862625506,
      0.95496435429134770559
    ));

  test('Π(2; 0.8 | 1.5 + 0.1i): incomplete, n > 1', () =>
    expectComplex(
      ce.expr(['EllipticPi', 2, 0.8, z(1.5, 0.1)]),
      3.3544162071794271,
      -2.9707579250271044004
    ));

  test('Π(0.5; 5 + 6i − 2π | −7 − 8i): the mpmath documentation example', () =>
    expectComplex(
      ce.expr(['EllipticPi', 0.5, z(5 - 2 * Math.PI, 6), z(-7, -8)]),
      -0.36128566200767476604,
      0.52177353399848078298
    ));

  test('a real n > 1 with a real m stays the Cauchy principal value', () => {
    // The real kernel gives the principal value of the integral through
    // the pole (DLMF 19.2(ii)); mpmath gives −0.1518 − 1.7038i there, the
    // value for n + i0⁺, whose real part is the principal value.
    expectApprox(ce.expr(['EllipticPi', 2, 0.3]), -0.15182298474781241, 1e-13);
  });

  test('R_J with two branch points one rounding unit apart, on the two sides of the path', () => {
    // −x = 1 and −y = 1 − 2⁻⁵³ + 10⁻¹⁸i are on the two sides of the
    // integration segment, next to its middle. The first pass over the
    // whole segment, which sets the tolerance of the sub-intervals, was
    // 10¹⁶ there (CE-2487: the value was 27.4167 − 1.0995i). Reference:
    // mpmath 1.4, `elliprj`, 50 digits.
    const r = carlsonRJComplex(
      new Complex(-1, 0),
      new Complex(-1 + 2 ** -53, -1e-18),
      new Complex(1, 0),
      new Complex(2, 0)
    );
    const [re, im] = [27.358670984009058, -1.1043518550983018];
    const scale = Math.hypot(re, im) * 1e-13;
    expect(Math.abs(r.re - re)).toBeLessThan(scale);
    expect(Math.abs(r.im - im)).toBeLessThan(scale);
  });

  test('1 − n·sin²φ real and negative, with n and φ complex, stays on one side of the cut', () => {
    // The EllipticPi term of the Rubi antiderivative of
    // √(a + b·x² + c·x⁴)/√(d + e·x²) at a = 1.7, b = 0.6, c = 2.3,
    // d = 1.1, e = 0.7. n·sin²φ = 1 + d/(e·x²) is real, but n and sin²φ
    // are not, so the computed Im p of p = 1 − n·sin²φ is rounding noise.
    // Its sign chose the side of the cut of R_J, and the value jumped by
    // a residue term between x = 0.30999 and x = 0.31 (CE-2396).
    const [a, b, c, d, e] = [1.7, 0.6, 2.3, 1.1, 0.7];
    const root = ['Sqrt', b * b - 4 * a * c];
    const w = ['Add', -b * d + 2 * a * e, ['Multiply', d, root]];
    const pi = (x: number) =>
      ce
        .expr([
          'EllipticPi',
          ['Divide', w, 2 * a * e],
          [
            'Arcsin',
            [
              'Divide',
              ['Multiply', ['Sqrt', 2], ['Sqrt', a], ['Sqrt', e + d / (x * x)]],
              ['Sqrt', w],
            ],
          ],
          [
            'Divide',
            ['Subtract', b * d - 2 * a * e, ['Multiply', d, root]],
            ['Add', b * d - 2 * a * e, ['Multiply', d, root]],
          ],
        ] as any)
        .N();
    // The value at x = 0.2, where the noise had the sign + already.
    const v = pi(0.2);
    expect(Math.abs(v.re - -0.2908722017909424)).toBeLessThan(1e-12);
    expect(Math.abs(v.im - -1.2507527330844734)).toBeLessThan(1e-12);
    // The value is continuous in x: a step of 10⁻⁵ changes it by less
    // than 10⁻³ at each of 50 points of [0.01, 4.9].
    for (let i = 0; i < 50; i++) {
      const x = 0.01 + (i * 4.89) / 49;
      const [p, q] = [pi(x), pi(x + 1e-5)];
      expect(Math.hypot(p.re - q.re, p.im - q.im)).toBeLessThan(1e-3);
    }
    expect(pi(0.31).im).toBeCloseTo(pi(0.30999).im, 3);
  });

  test('a real Im p inside the rounding bound takes the side + i0⁺ (known limit)', () => {
    // p = 1 − i·sin²(π/4 − 20i) is −5.9·10¹⁶ − 23.03i (mpmath, 30
    // digits). The double computation gives Im p = −32, inside the
    // rounding bound 105 of the cancellation, so p is taken as real and
    // the value is that of the side + i0⁺. mpmath gives
    // 2.0871369169589 − 0.4336100106234i. The rounding error of Re sin²φ
    // there is about 9, so no bound separates this case from noise.
    const v = ce
      .expr(['EllipticPi', z(0, 1), z(0.7853981633974485, -20), 0.5])
      .N();
    expect(v.re).toBeCloseTo(-0.3790188539437914, 10);
    expect(v.im).toBeCloseTo(-0.8338119961280124, 10);
  });
});

describe('elliptic integral precision', () => {
  test('K(0.5) to 50 digits', () => {
    // mpmath: 1.8540746773013719184338503471952600462175988235217
    const bigCe = new ComputeEngine({ precision: 50 });
    expect(bigCe.expr(['EllipticK', 0.5]).N().toString()).toMatch(
      /^1\.854074677301371918433850347195260046217598823521/
    );
  });
});
