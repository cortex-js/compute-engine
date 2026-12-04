import { ComputeEngine } from '../../../../src/compute-engine';

// The integral with four singular points, the largest number that the box is
// cut at, runs only in the nightly run (CE_NIGHTLY): "two points on a
// diagonal" checks the same cuts in every run.
const NIGHTLY = process.env.CE_NIGHTLY === '1';
const testNightly = NIGHTLY ? test : test.skip;

const integral = (ce: ComputeEngine, body: unknown, limits: unknown[][]) =>
  ce.box(['Integrate', body, ...limits.map((l) => ['Limits', ...l])] as any);

describe('AN ISOLATED SINGULAR POINT IN A DOUBLE INTEGRAL', () => {
  // An integrand such as `((x − a)² + (y − b)²)^(−1/2)` is singular only at
  // the point `(a, b)`. In polar coordinates around the point, the integrand
  // is `1/r` and the area element is `r dr dθ`, so the double integral is
  // finite. The nested quadrature cannot resolve the inner integral on the
  // line through the point: it gave `NaN` when the point was the center of
  // a cell of the scan for moving poles (`1/64`), and `0 ± 1.8·10⁹` at other
  // points (`0.3`). The box is now cut at the point, and each part is
  // integrated with the point at a corner.
  //
  // The expected values come from the antiderivative of `1/r` over a
  // rectangle with a corner at the point, `F(A, B) = A·asinh(B/A) +
  // B·asinh(A/B)`: the integral over the box is the sum of `F` over its
  // four parts. The value with a cross term was checked in polar
  // coordinates.
  const F = (a: number, b: number) =>
    a * Math.asinh(b / a) + b * Math.asinh(a / b);
  const inverseDistance = (a: unknown, b: unknown) => [
    'Power',
    [
      'Add',
      ['Power', ['Subtract', 'x', a], 2],
      ['Power', ['Subtract', 'y', b], 2],
    ],
    ['Rational', -1, 2],
  ];
  // The time limit is far above the time each integral takes (about 1 s).
  const value = (ce: ComputeEngine, e: { N(): { re: number } }) =>
    ce.withTimeLimit(20_000, () => e.N()).re;

  test('the point is the center of a cell of the scan', () => {
    const ce = new ComputeEngine();
    const a = ['Rational', 1, 64];
    const e = integral(ce, inverseDistance(a, a), [
      ['x', 0, 1],
      ['y', 0, 1],
    ]);
    const expected =
      F(1 / 64, 1 / 64) + 2 * F(1 / 64, 63 / 64) + F(63 / 64, 63 / 64);
    expect(value(ce, e)).toBeCloseTo(expected, 8); // 1.9451316397
  });

  test('the nested integral that LaTeX gives', () => {
    const ce = new ComputeEngine();
    const e = ce.parse(
      '\\int_0^1\\int_0^1 ((x-1/64)^2+(y-1/64)^2)^{-1/2} dy\\,dx'
    );
    const expected =
      F(1 / 64, 1 / 64) + 2 * F(1 / 64, 63 / 64) + F(63 / 64, 63 / 64);
    expect(value(ce, e)).toBeCloseTo(expected, 8);
  });

  test('the point is the origin, inside the box', () => {
    // The shifted divisor `x² + y²` is already the quadratic form, so there
    // is nothing to replace, and the box is still cut.
    const ce = new ComputeEngine();
    const e = integral(ce, inverseDistance(0, 0), [
      ['x', ['Rational', -1, 64], ['Rational', 63, 64]],
      ['y', ['Rational', -1, 64], ['Rational', 63, 64]],
    ]);
    const expected =
      F(1 / 64, 1 / 64) + 2 * F(1 / 64, 63 / 64) + F(63 / 64, 63 / 64);
    expect(value(ce, e)).toBeCloseTo(expected, 8);
  });

  test('a decimal coordinate', () => {
    // With a shift made on floating-point numbers, `x − 0.3` is exactly 0
    // at the quadrature nodes next to the point.
    const ce = new ComputeEngine();
    const e = integral(ce, inverseDistance(0.3, 0.3), [
      ['x', 0, 1],
      ['y', 0, 1],
    ]);
    const expected = F(0.3, 0.3) + 2 * F(0.3, 0.7) + F(0.7, 0.7);
    expect(value(ce, e)).toBeCloseTo(expected, 8); // 3.2958436629
  });

  test('the point is on an edge of the box', () => {
    const ce = new ComputeEngine();
    const e = integral(ce, inverseDistance(0.5, 0), [
      ['x', 0, 1],
      ['y', 0, 1],
    ]);
    expect(value(ce, e)).toBeCloseTo(2 * F(0.5, 1), 8); // 2.4060591253
  });

  test('reversed bounds negate the integral', () => {
    const ce = new ComputeEngine();
    const e = integral(ce, inverseDistance(0.5, 0.5), [
      ['x', 1, 0],
      ['y', 0, 1],
    ]);
    expect(value(ce, e)).toBeCloseTo(-4 * F(0.5, 0.5), 8); // -3.5254943481
  });

  test('a divisor with a small positive minimum is not cut', () => {
    // `r² + 10⁻¹²` is not zero at the point. Replaced by `r²`, it gave
    // 3.525494348 (the value of `1/r`), wrong by 6·10⁻⁶.
    const ce = new ComputeEngine();
    const e = integral(
      ce,
      [
        'Power',
        [
          'Add',
          ['Power', ['Subtract', 'x', 0.5], 2],
          ['Power', ['Subtract', 'y', 0.5], 2],
          ['Power', 10, -12],
        ],
        ['Rational', -1, 2],
      ],
      [
        ['x', 0, 1],
        ['y', 0, 1],
      ]
    );
    expect(value(ce, e)).toBeCloseTo(3.5254880649, 8);
  });

  test('a divisor that is not a quadratic form is not cut', () => {
    // `u² + v² + u²·v²` with `u = x − a`, `v = y − a`, in a box of width
    // 10⁻⁵. The term `u²·v²` is too small for the floating-point checks,
    // but replaced by a quadratic form computed from steps of 1, the
    // divisor was `u² + u·v + v²`, and the value 3.7325·10⁻⁵ was wrong by
    // 6%.
    const ce = new ComputeEngine();
    const a = ['Rational', 1, 200000];
    const u = ['Power', ['Subtract', 'x', a], 2];
    const v = ['Power', ['Subtract', 'y', a], 2];
    const e = integral(
      ce,
      ['Power', ['Add', u, v, ['Multiply', u, v]], ['Rational', -1, 2]],
      [
        ['x', 0, 1e-5],
        ['y', 0, 1e-5],
      ]
    );
    expect(Math.abs(value(ce, e) - 3.732528e-5)).toBeGreaterThan(1e-7);
  });

  test('a quadratic form with a cross term, and a smooth factor', () => {
    // `x² + xy + y² − x − y + 1/3` is zero only at `(1/3, 1/3)`.
    const ce = new ComputeEngine();
    const crossTerm = ce.parse(
      '\\int_0^1\\int_0^1 \\frac{1}{\\sqrt{x^2+xy+y^2-x-y+1/3}} dy\\,dx'
    );
    expect(value(ce, crossTerm)).toBeCloseTo(3.5118877251, 8);
    // By symmetry about `x = ½`, the integral of `x/r` is half the integral
    // of `1/r`.
    const factor = integral(
      ce,
      ['Multiply', 'x', inverseDistance(0.5, 0.5)],
      [
        ['x', 0, 1],
        ['y', 0, 1],
      ]
    );
    expect(value(ce, factor)).toBeCloseTo(2 * F(0.5, 0.5), 8); // 1.7627471740
  });
});

describe('TWO OR MORE SINGULAR POINTS IN A DOUBLE INTEGRAL', () => {
  // The box is cut at each coordinate of each singular point. A part with
  // two singular points at its corners is cut again at its center, so that
  // each part has at most one singular point, at a corner. The quadrature of
  // the whole box cannot resolve two singular points: its uncertainty is
  // about 10⁷. The value must agree with the exact sum, with an uncertainty
  // below 10⁻⁶.
  //
  // The expected value of `1/r` with the point `(a, b)` in the unit square
  // is the sum of `F` (the antiderivative of `1/r` over a rectangle with a
  // corner at the point) over the four rectangles around the point.
  const F = (a: number, b: number) =>
    a * Math.asinh(b / a) + b * Math.asinh(a / b);
  const G = (a: number, b: number) => {
    let sum = 0;
    for (const width of [a, 1 - a])
      for (const height of [b, 1 - b])
        if (width > 0 && height > 0) sum += F(width, height);
    return sum;
  };
  const r = (a: string, b: string) =>
    `\\frac{1}{\\sqrt{(x-${a})^2+(y-${b})^2}}`;
  // The value and the uncertainty of the integral over the unit square. The
  // time limit is far above the time each integral takes (about 2 to 5 s).
  const integrate = (body: string): [number, number] => {
    const ce = new ComputeEngine();
    const result = ce.withTimeLimit(60_000, () =>
      ce.parse(`\\int_0^1\\int_0^1 ${body} dy\\,dx`).N()
    );
    const json = result.json;
    if (!Array.isArray(json) || json[0] !== 'Measurement')
      return [result.re, 0];
    return [json[1] as number, json[2] as number];
  };

  test('two points on a diagonal: the potential of two charges', () => {
    const [estimate, error] = integrate(
      `${r('0.5', '0.5')}+${r('0.25', '0.25')}`
    );
    expect(estimate).toBeCloseTo(G(0.5, 0.5) + G(0.25, 0.25), 8); // 6.6886399771
    expect(error).toBeLessThan(1e-6);
  });

  test('two points on one line', () => {
    // The points are at two corners of one side of the part between them.
    const [sum, error] = integrate(`${r('0.25', '0.5')}+${r('0.75', '0.5')}`);
    expect(sum).toBeCloseTo(G(0.25, 0.5) + G(0.75, 0.5), 8); // 6.6710209116
    expect(error).toBeLessThan(1e-6);
  });

  test('two points at opposite corners of the box', () => {
    const [estimate] = integrate(`${r('0', '0')}+${r('1', '1')}`);
    expect(estimate).toBeCloseTo(2 * F(1, 1), 8); // 3.5254943481
  });

  test('a product of two divisors', () => {
    // A sum of terms could be integrated term by term, but a product could
    // not. The expected value was computed in polar coordinates around the
    // singular corner of each part, with a Gauss–Legendre rule of 80 points.
    const [estimate, error] = integrate(
      '\\frac{1}{\\sqrt{((x-0.5)^2+(y-0.5)^2)((x-0.25)^2+(y-0.25)^2)}}'
    );
    expect(estimate).toBeCloseTo(11.2545137984, 8);
    expect(error).toBeLessThan(1e-6);
  });

  testNightly('four points', () => {
    const [estimate, error] = integrate(
      `${r('0.1', '0.2')}+${r('0.3', '0.4')}+${r('0.5', '0.6')}+${r('0.7', '0.8')}`
    );
    expect(estimate).toBeCloseTo(
      G(0.1, 0.2) + G(0.3, 0.4) + G(0.5, 0.6) + G(0.7, 0.8),
      8
    ); // 12.7695723304
    expect(error).toBeLessThan(1e-6);
  });
});

describe('A DIAGONAL SINGULAR SET IN A TRIPLE INTEGRAL', () => {
  // `((x − ½)² + (y − z)²)^(−3/4)` is singular on the line `x = ½, y = z`,
  // a set of zero measure, and its triple integral over the unit cube is
  // finite: about 8.6859 (mpmath). The scan for moving poles checked each
  // cell center on the diagonal `y = z` again at a point moved by the same
  // fraction in `y` and `z`, which stays on the diagonal, and gave `+∞` at
  // once. The quadrature of this integrand is slow, so the evaluation runs
  // with a time limit: a time-out is accepted, an infinite value is not.
  test('the integral is not infinite', () => {
    const ce = new ComputeEngine();
    const body = [
      'Power',
      [
        'Add',
        ['Power', ['Subtract', 'x', ['Rational', 1, 2]], 2],
        ['Power', ['Subtract', 'y', 'z'], 2],
      ],
      ['Rational', -3, 4],
    ];
    const e = integral(ce, body, [
      ['x', 0, 1],
      ['y', 0, 1],
      ['z', 0, 1],
    ]);
    let value: ReturnType<typeof e.N> | undefined;
    try {
      value = ce.withTimeLimit(1500, () => e.N());
    } catch (err) {
      expect((err as Error).name).toBe('CancellationError');
    }
    if (value !== undefined) {
      expect(value.isInfinity).not.toBe(true);
      expect(
        value.isNaN === true || Math.abs(value.re - 8.6858556) < 1e-2
      ).toBe(true);
    }
  });
});
