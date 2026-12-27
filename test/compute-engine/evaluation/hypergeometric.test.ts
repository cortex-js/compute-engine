import { BigDecimal } from '../../../src/big-decimal';
import { Complex } from 'complex.js';
import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json';
import { expectApprox } from '../fixtures/special-functions';

const ce = new ComputeEngine();

describe('GAUSS HYPERGEOMETRIC ₂F₁', () => {
  // The value is complex on the cut z > 1, except for a polynomial, and can
  // be infinite at z = 1 when c − a − b ≤ 0 (CE-4895).
  test.each<
    [MathJsonExpression, MathJsonExpression, number, number | string, string]
  >([
    [0.5, 1.3, 0.7, 'real', 'complex | infinity'],
    [0.5, 1.3, 0.7, 'real<1<..>', 'complex | infinity'],
    [0.5, 1.3, 0.7, 'real<..<1>', 'real'],
    [0.5, 1.3, 0.7, 'real<..1>', 'infinity | real'],
    [0.5, 1.3, 2.7, 'real<..1>', 'real'],
    [-2, 1.3, 0.7, 'real', 'real'],
    [1.3, -2, 0.7, 'real', 'real'],
    [0.5, 1.3, 0.7, 1.5, 'complex | infinity'],
    [2, 1, 2, 1, 'infinity | real'],
    [1, 2, 4, 1, 'real'],
    // c − a − b is 0, and 5.6e-17 in doubles
    [['Rational', 7, 10], ['Rational', 3, 10], 1, 1, 'infinity | real'],
    [['Rational', 3, 10], ['Rational', 7, 10], 1, 1, 'infinity | real'],
    [0.5, 1.3, 0.7, 'complex', 'number'],
  ])('type of ₂F₁(%j, %j; %d; z) with z: %s', (a, b, c, z, expected) => {
    const engine = new ComputeEngine();
    if (typeof z === 'string') engine.declare('z', z);
    const f = engine.expr([
      'Hypergeometric2F1',
      a,
      b,
      c,
      typeof z === 'string' ? 'z' : z,
    ]);
    expect(f.type.toString()).toBe(expected);
  });

  test('₂F₁(a,b;c;0) = 1 exactly', () => {
    expect(ce.expr(['Hypergeometric2F1', 0.3, 1.7, 2.1, 0]).evaluate().re).toBe(
      1
    );
  });

  test('₂F₁(1,1;2;z) = −ln(1−z)/z at z = 0.3', () => {
    expectApprox(
      ce.expr(['Hypergeometric2F1', 1, 1, 2, 0.3]),
      -Math.log(0.7) / 0.3,
      1e-14
    );
  });

  test('₂F₁(½,½;1;m) = 2K(m)/π at m = 0.5', () => {
    expectApprox(
      ce.expr(['Hypergeometric2F1', 0.5, 0.5, 1, 0.5]),
      (2 * 1.8540746773013719) / Math.PI,
      1e-12
    );
  });

  test('connection formula region: ₂F₁(0.3,0.7;1.5;0.75)', () => {
    expectApprox(
      ce.expr(['Hypergeometric2F1', 0.3, 0.7, 1.5, 0.75]),
      1.1741475518454894,
      1e-12
    );
  });

  test('Pfaff region z < 0: ₂F₁(½,½;1;−3) = 2K(−3)/π', () => {
    expectApprox(
      ce.expr(['Hypergeometric2F1', 0.5, 0.5, 1, -3]),
      0.6864402503091752,
      1e-12
    );
  });

  test('terminating polynomial: ₂F₁(−3,2;0.5;7) = −3297.4', () => {
    expectApprox(ce.expr(['Hypergeometric2F1', -3, 2, 0.5, 7]), -3297.4, 1e-12);
  });

  test('Gauss summation at z = 1: ₂F₁(1,2;4;1) = Γ(4)Γ(1)/(Γ(3)Γ(2)) = 3', () => {
    expectApprox(ce.expr(['Hypergeometric2F1', 1, 2, 4, 1]), 3, 1e-12);
  });

  test('complex z inside the unit disk: ₂F₁(1,1;2;0.3+0.4i)', () => {
    // −ln(1−z)/z at z = 0.3+0.4i = 1.0891035324499092 + 0.2783490042218641i
    const r = ce
      .expr(['Hypergeometric2F1', 1, 1, 2, ['Complex', 0.3, 0.4]])
      .N();
    expect(Math.abs(r.re - 1.0891035324499092)).toBeLessThan(1e-12);
    expect(Math.abs(r.im - 0.2783490042218641)).toBeLessThan(1e-12);
  });
});

describe('GAUSS HYPERGEOMETRIC ₂F₁: ANALYTIC CONTINUATION z ≥ 1', () => {
  // Reference values from mpmath 1.4.1 (mp.dps = 30). Principal branch on
  // the cut z ∈ (1, ∞) is the limit from below (z − i0 convention),
  // matching mpmath and Mathematica.

  const check2F1 = (
    args: (number | unknown[])[],
    re: number,
    im: number,
    tol = 1e-12
  ) => {
    const r = ce.expr(['Hypergeometric2F1', ...args] as any).N();
    expect(Math.abs(r.re - re)).toBeLessThan(tol * Math.max(1, Math.abs(re)));
    expect(Math.abs(r.im - im)).toBeLessThan(tol * Math.max(1, Math.abs(im)));
  };

  test('generic parameters, z = 1.5', () =>
    check2F1(
      [0.3, 0.7, 1.9, 1.5],
      1.26275036536263559882960164948,
      -0.286877976158431065167345248105
    ));

  test('generic parameters, z = 3', () =>
    check2F1(
      [0.3, 0.7, 1.9, 3],
      1.03684144495064269226671491587,
      -0.485809692269339686052848039296
    ));

  test('generic parameters, z = 10', () =>
    check2F1(
      [0.3, 0.7, 1.9, 10],
      0.676634666573655551748265963152,
      -0.514792555149136754326091983874
    ));

  test('complex z outside Pfaff region: z = −2+4i', () =>
    check2F1(
      [0.3, 0.7, 1.9, ['Complex', -2, 4]],
      0.798048453819626480568708748294,
      0.129766092851309196142030013979
    ));

  test('degenerate c−a−b ∈ ℤ: ₂F₁(½,1;3/2;2)', () =>
    check2F1(
      [0.5, 1, 1.5, 2],
      0.623225240140230513394020080251,
      -1.11072073453959156175397024752
    ));

  test('degenerate a−b ∈ ℤ: ₂F₁(½,½;3/2;3)', () =>
    check2F1(
      [0.5, 0.5, 1.5, 3],
      0.906899682117108925297039128821,
      -0.661768020759984578967052612674
    ));

  test('doubly degenerate ₂F₁(1,1;2;4) = −ln(1−z)/z (logarithmic case)', () =>
    check2F1(
      [1, 1, 2, 4],
      -0.274653072167027422848811309231,
      -0.78539816339744830961566084582,
      1e-13
    ));

  test('near-degenerate parameters: ₂F₁(2.5,1.5;4.001;2.5)', () =>
    check2F1(
      [2.5, 1.5, 4.001, 2.5],
      -1.7292523919101244716764712394,
      0.224706399221015210639347904464,
      1e-12
    ));

  test('far along the cut: ₂F₁(½,1;3/2;1000)', () =>
    check2F1(
      [0.5, 1, 1.5, 1000],
      0.001000333533673446908569856316,
      -0.049672941327234008204255470241,
      1e-11
    ));

  test('degenerate slow-convergence gap z → 1⁻: ₂F₁(½,½;2;0.99)', () =>
    check2F1([0.5, 0.5, 2, 0.99], 1.25914024483453058004986685984, 0, 1e-12));

  test('just above/below the cut are conjugates', () => {
    const above = ce
      .expr(['Hypergeometric2F1', 0.7, 1.3, 2.1, ['Complex', 2, 1e-8]])
      .N();
    const below = ce
      .expr(['Hypergeometric2F1', 0.7, 1.3, 2.1, ['Complex', 2, -1e-8]])
      .N();
    expect(Math.abs(above.re - below.re)).toBeLessThan(1e-6);
    expect(Math.abs(above.im + below.im)).toBeLessThan(1e-6);
    // On-cut value matches the limit from below
    const onCut = ce.expr(['Hypergeometric2F1', 0.7, 1.3, 2.1, 2]).N();
    expect(Math.abs(onCut.im - below.im)).toBeLessThan(1e-6);
    expect(onCut.im).toBeLessThan(0);
  });
});

describe('GAUSS HYPERGEOMETRIC ₂F₁: INTEGER b − a AND c − a − b (#354)', () => {
  // When b − a is an integer, the two-term connection formulas at 1/z and
  // 1/(1−z) have a removable singularity, and when c − a − b is an integer
  // so do the ones at 1 − z and 1 − 1/z. The value comes from their
  // logarithmic limits (DLMF 15.8.8–15.8.11). These inputs had both
  // differences integral and were evaluated by averaging two
  // parameter-perturbed values, with a relative error up to 1e-5.
  // Reference values from mpmath 1.4 hyp2f1 (mp.dps = 30); the complex
  // arguments are the doubles nearest to the decimal inputs.
  const checkRel = (
    args: (number | unknown[])[],
    re: number,
    im: number,
    tol = 1e-13
  ) => {
    const r = ce.expr(['Hypergeometric2F1', ...args] as any).N();
    const err = Math.hypot(r.re - re, r.im - im) / Math.hypot(re, im);
    expect(err).toBeLessThan(tol);
  };

  test('₂F₁(−½, ½; 1; 1.17 + 0.45i)', () =>
    checkRel(
      [-0.5, 0.5, 1, ['Complex', 1.17, 0.45]],
      0.678161041593025939876190730963,
      -0.231833110136017025187184840211
    ));

  test('₂F₁(−½, ½; 1; 2.5 + i)', () =>
    checkRel(
      [-0.5, 0.5, 1, ['Complex', 2.5, 1]],
      0.566040177231780980117018764427,
      -0.622083318044884915752341339099
    ));

  test('₂F₁(½, ½; 1; 1.17 + 0.45i)', () =>
    checkRel(
      [0.5, 0.5, 1, ['Complex', 1.17, 0.45]],
      1.14387985545200665095535187086,
      0.534168523406259053956325898534
    ));

  test('b − a = −2 at a large |z|: ₂F₁(5/2, ½; 3; −20 + 5i)', () =>
    checkRel(
      [2.5, 0.5, 3, ['Complex', -20, 5]],
      0.239574142074376352448658543422,
      0.0275961301300816860564032046174
    ));

  test('b − a = 4 with c − a − b = 4: ₂F₁(−5/2, 3/2; 3; 1.5 − 1.5i)', () =>
    checkRel(
      [-2.5, 1.5, 3, ['Complex', 1.5, -1.5]],
      -0.283212285282432843623528634838,
      -0.377712758851470528918430767741
    ));

  test('b − a = 20: ₂F₁(½, 41/2; 3; 0.9 + 0.9i)', () =>
    checkRel(
      [0.5, 20.5, 3, ['Complex', 0.9, 0.9]],
      0.125113342383747864912312640906,
      0.278966856689211284432133400189
    ));

  // Each of the next three inputs was checked (with a temporary trace) to
  // be evaluated by the named formula.
  test('the 1/(1−z) formula: ₂F₁(½, 3/2; 9/4; 0.2 + 1.2i)', () =>
    checkRel(
      [0.5, 1.5, 2.25, ['Complex', 0.2, 1.2]],
      0.851544404274845750538828455642,
      0.310909610986915931097514078063
    ));

  test('the 1 − 1/z formula: ₂F₁(0.3, 1.2; 3.5; 0.8 + 0.7i)', () =>
    checkRel(
      [0.3, 1.2, 3.5, ['Complex', 0.8, 0.7]],
      1.06480820190400323879415959872,
      0.11737134791778677330196165008
    ));

  test('c − a − b = −3 with c − a = −1, a polynomial after the Euler transformation: ₂F₁(3/2, 2; ½; 1.2 + 0.3i)', () =>
    checkRel(
      [1.5, 2, 0.5, ['Complex', 1.2, 0.3]],
      92.6263086026399966939865576572,
      37.6877560309512828703914564408
    ));

  // For a large difference m, the Γ-factors and factorials of the formulas
  // are far outside the range of a double; the terms are scaled so that
  // they are not. These inputs overflowed, gave NaN, or lost all digits.
  test.each([
    [102, 1.00976970108881608187977135025, 0.00308823617528400773360558473896],
    [122, 1.00813873894755354362257136474, 0.00256104104747633261906681064289],
    [142, 1.00697440895475360170008001098, 0.00218758154666710075859283335521],
    [402, 1.00243875323696433699998064866, 0.000755421151622583889169770700703],
  ])('c − a − b = c − 2: ₂F₁(½, 3/2; %d; 1.3 + 0.4i)', (c, re, im) =>
    checkRel([0.5, 1.5, c, ['Complex', 1.3, 0.4]], re, im, 1e-12)
  );

  test.each([
    [
      100.5, 0.0858749613406527306517834350307,
      0.00707182476338193371150804148488,
    ],
    [
      120.5, 0.0784083516209218764488857793666,
      0.00646238007877289241124550052964,
    ],
    [
      140.5, 0.0726022824337347833939003136116,
      0.00598742935344498575993891140021,
    ],
    [
      400.5, 0.0429754730037853791965055523483,
      0.00355236248461086637471617281097,
    ],
  ])('b − a = b − ½: ₂F₁(½, %d; 3; −3 + 0.5i)', (b, re, im) =>
    checkRel([0.5, b, 3, ['Complex', -3, 0.5]], re, im, 1e-12)
  );

  test('a difference within rounding of an integer: ₂F₁(0.3, 2.3; 2.6; 1.17 + 0.45i)', () =>
    // In doubles 2.3 − 0.3 = 1.9999999999999998 and 2.6 − 0.3 − 2.3 = 4.4e-16.
    checkRel(
      [0.3, 2.3, 2.6, ['Complex', 1.17, 0.45]],
      1.11717091723909966297484925864,
      0.593188641608016245115252512551
    ));
});

describe('HYPERGEOMETRIC 2F1 CANCELLATION IN THE CONNECTION FORMULAS', () => {
  // References: mpmath 1.4.1 hyp2f1 (mp.dps = 50).
  let saved: number;
  let mCe: InstanceType<typeof ComputeEngine>;
  let bigCe: InstanceType<typeof ComputeEngine>;
  beforeAll(() => {
    saved = ce.precision;
    mCe = new ComputeEngine();
    mCe.precision = 'machine';
    bigCe = new ComputeEngine();
    bigCe.precision = 30;
  });
  afterAll(() => {
    // BigDecimal.precision is process-global: re-sync the shared engine.
    ce.precision = saved;
  });

  // The two parts of the connection formula at 1 − z (directly, or after
  // the Pfaff map for z < 0) cancel more than the largest term of each
  // series shows: the sums of the series are many times their largest
  // terms. These had 7 to 9 correct digits.
  test.each([
    [[14.31, 4, 42.19, 0.752], 3.4347882158117818547445677404],
    [[19.06, 0.8, 22.79, 0.703], 2.0559600389539591332357824301],
    [[26.12, 5.86, 40.61, 0.905], 296.27811446417902742302601112],
    [[8.93, 7.16, 29.22, -12.378], 0.0000694827824578090118408145062],
  ])('machine ₂F₁(%j)', (args, ref) => {
    const v = mCe.expr(['Hypergeometric2F1', ...args] as any).N().re;
    expect(Math.abs(v - ref) / ref).toBeLessThan(1e-12);
  });

  test('machine ₂F₁ series that grows again after n = −c', () => {
    // The series ₂F₁(a, b; 1 − s; 1 − z) of the connection formula has the
    // third parameter −40.708: its terms fall to about 1e-23 near n = 30,
    // then grow again after n = 41. It was stopped at n = 41 (6 correct
    // digits).
    const v = mCe
      .expr(['Hypergeometric2F1', 6.066, -9.19, 38.584, 0.5193])
      .N().re;
    const ref = 0.47497593674824356389859405666854622777513636520702;
    expect(Math.abs(v - ref) / ref).toBeLessThan(1e-12);
  });

  test('machine ₂F₁ declines a result with about 10 correct digits', () => {
    // The best formula loses more than 1e4 to cancellation: the value
    // stays symbolic instead of a result with a relative error of 2.6e-10
    // (mpmath: −51478700.730699926 + 7336690.4400987610i).
    const v = mCe
      .expr([
        'Hypergeometric2F1',
        19.093,
        21.093,
        -14.428,
        ['Complex', -0.4589, -2.4856],
      ])
      .N();
    expect(v.operator).toBe('Hypergeometric2F1');
  });

  // The two parts t₁ and t₂ of the big-decimal connection formula cancel by
  // about 7 digits: with 10 guard digits these had 23 correct digits of 30.
  test.each([
    [[26.91, 7.09, 38.36, 0.689], '141.2303583945563162585611974049'],
    [[19.06, 7.13, 30, 0.591], '34.82968428543563545350725152039'],
  ])('precision 30 ₂F₁(%j)', (args, ref) => {
    const v = bigCe
      .expr([
        'Hypergeometric2F1',
        ...args.map((x) => ({ num: String(x) })),
      ] as any)
      .N()
      .toString();
    expect(v.replace('.', '').substring(0, 29)).toBe(
      ref.replace('.', '').substring(0, 29)
    );
  });
});

test('a real ₂F₁ expression reaches the high-precision lane', () => {
  const ce = new ComputeEngine({ precision: 50 });
  expect(ce.expr(['Hypergeometric2F1', 1, 1, 2, 0.5]).N().toString()).toMatch(
    /^1\.386294361119890618834464242916353136151000268720/
  );
});

describe('APPELL F₁', () => {
  // Reference values from mpmath 1.4.1 appellf1 (mp.dps = 25)
  test('F₁(a; b₁, b₂; c; 0, 0) = 1 exactly', () => {
    expect(ce.expr(['AppellF1', 0.5, 0.3, 0.7, 1.5, 0, 0]).evaluate().re).toBe(
      1
    );
  });

  test('generic arguments in the unit bidisk', () => {
    expectApprox(
      ce.expr(['AppellF1', 0.5, 0.3, 0.7, 1.5, 0.4, -0.6]),
      0.9300535584584346754744453,
      1e-13
    );
    expectApprox(
      ce.expr(['AppellF1', 2, 0.5, 1.5, 3.5, -0.8, 0.9]),
      3.774476419098384890015794,
      1e-12
    );
  });

  test('terminating b₁ index allows |x| > 1', () => {
    expectApprox(
      ce.expr(['AppellF1', 0.5, -2, 0.5, 1.5, 3, 0.2]),
      0.847918058054131974583958,
      1e-13
    );
  });

  test('outside the convergence domain stays symbolic', () => {
    const r = ce.expr(['AppellF1', 0.5, 0.3, 0.7, 1.5, 2, 3]).N();
    expect(r.operator).toBe('AppellF1');
  });
});

describe('KUMMER CONFLUENT HYPERGEOMETRIC ₁F₁', () => {
  test('₁F₁(a;b;0) = 1 exactly', () => {
    expect(ce.expr(['Hypergeometric1F1', 0.3, 1.7, 0]).evaluate().re).toBe(1);
  });

  test('₁F₁(1;2;z) = (eᶻ−1)/z at z = 2', () => {
    expectApprox(
      ce.expr(['Hypergeometric1F1', 1, 2, 2]),
      (Math.exp(2) - 1) / 2,
      1e-14
    );
  });

  test('Kummer transformation region z < 0: ₁F₁(½;3/2;−4) = √π·erf(2)/4', () => {
    expectApprox(
      ce.expr(['Hypergeometric1F1', 0.5, 1.5, -4]),
      0.44104069538121077,
      1e-13
    );
  });

  test('generic parameters: ₁F₁(2.5;1.2;3.7) ≈ 235.41539872666385', () => {
    expectApprox(
      ce.expr(['Hypergeometric1F1', 2.5, 1.2, 3.7]),
      235.41539872666385,
      1e-12
    );
  });
});

describe('hypergeometric precision and real argument transformations', () => {
  const bigCe = new ComputeEngine({ precision: 50 });

  test('₁F₁(1;2;2) = (e²−1)/2 to 50 digits', () => {
    // (e^2-1)/2 = 3.1945280494653251136152137302875039065901577852759
    expect(bigCe.expr(['Hypergeometric1F1', 1, 2, 2]).N().toString()).toMatch(
      /^3\.194528049465325113615213730287503906590157785275/
    );
  });

  test('NU-P1-2: 2F1 integer c−a−b, z near 1 (was NaN → symbolic)', () => {
    // Direct series now covers z ∈ (0.95, 1) at full working precision.
    expect(
      bigCe.expr(['Hypergeometric2F1', 1, 1, 2, 0.99]).N().toString()
    ).toMatch(/^4\.6516870565536276444807908175/);
    expect(
      bigCe.expr(['Hypergeometric2F1', 1, 2, 3, 0.97]).N().toString()
    ).toMatch(/^5\.3917693640556524107572274895/);
  });

  test('NU-P1-2: 2F1 Pfaff image z ≲ −19 (was NaN → symbolic)', () => {
    expect(
      bigCe.expr(['Hypergeometric2F1', 1, 1, 2, -40]).N().toString()
    ).toMatch(/^0\.0928393016676076950966690843259/);
  });
});

describe('Generalized hypergeometric series', () => {
  test('complex ₃F₃ preserves exact arguments and evaluates both parts at requested precision', () => {
    const engine = new ComputeEngine({ precision: 36 });
    const f = engine.expr([
      'HypergeometricPFQ',
      ['List', 1, 1, 1],
      ['List', 2, 2, 2],
      'ImaginaryUnit',
    ]);
    expect(f.evaluate().isSame(f)).toBe(true);
    const value = f.N();
    expect(value.bignumRe?.toString()).toBe(
      '0.981810799391358088712795914159007303'
    );
    expect(value.bignumIm?.toString()).toBe(
      '0.122434028796737838763955505519835242'
    );
  });

  test('the dilogarithm series stays exact until approximated', () => {
    const f = ce.expr([
      'HypergeometricPFQ',
      ['List', 1, 1, 1],
      ['List', 2, 2],
      ['Rational', 1, 2],
    ]);
    expect(f.evaluate().isSame(f)).toBe(true);
    expectApprox(f, Math.PI ** 2 / 6 - Math.log(2) ** 2, 1e-14);
    expect(ce.parse(f.latex).isSame(f)).toBe(true);
    expect(ce.expr(f.json).isSame(f)).toBe(true);
  });

  test('zero argument, empty lists and termination outside the disk', () => {
    expect(
      ce.expr(['HypergeometricPFQ', ['List', 1], ['List', 2], 0]).evaluate()
        .json
    ).toBe(1);
    expectApprox(
      ce.expr(['HypergeometricPFQ', ['List'], ['List'], 1]),
      Math.E,
      1e-14
    );
    expectApprox(
      ce.expr(['HypergeometricPFQ', ['List', -2], ['List'], 3]),
      4,
      1e-14
    );
  });

  test('the derivative shifts the parameters and differentiates the argument', () => {
    const derivative = ce.expr([
      'D',
      [
        'HypergeometricPFQ',
        ['List', 1, 1, 1],
        ['List', 2, 2],
        ['Multiply', 2, 'x'],
      ],
      'x',
    ]);
    expect(
      derivative
        .evaluate()
        .isSame(
          ce.expr([
            'Multiply',
            ['Rational', 1, 2],
            [
              'HypergeometricPFQ',
              ['List', 2, 2, 2],
              ['List', 3, 3],
              ['Multiply', 2, 'x'],
            ],
          ])
        )
    ).toBe(true);
  });

  test('unsupported series stay symbolic, invalid parameter shapes are rejected', () => {
    for (const [a, b] of [
      ['ImaginaryUnit', 1],
      [1, 'ImaginaryUnit'],
    ])
      expect(
        ce
          .expr([
            'HypergeometricPFQ',
            ['List', a],
            ['List', b],
            'ImaginaryUnit',
          ])
          .N().operator
      ).toBe('HypergeometricPFQ');
    for (const arg of [1, 2, ['Complex', 0, 1], 'x'])
      expect(
        ce.expr(['HypergeometricPFQ', ['List', 1, 1], ['List', 2], arg]).N()
          .operator
      ).toBe('HypergeometricPFQ');
    expect(
      ce.expr(['HypergeometricPFQ', ['List', 1], ['List', 0], 0.5]).N().operator
    ).toBe('HypergeometricPFQ');
    expect(ce.expr(['HypergeometricPFQ', 1, ['List', 1], 1]).isValid).toBe(
      false
    );
    expect(
      ce.expr(['HypergeometricPFQ', ['List', 'True'], ['List', 1], 1]).isValid
    ).toBe(false);
  });
});
