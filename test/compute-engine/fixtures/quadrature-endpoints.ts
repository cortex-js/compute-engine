export type EndpointBound = number | 'PositiveInfinity' | 'NegativeInfinity';

type EndpointCase = {
  name: string;
  fn: (x: number) => number;
  body: unknown;
  lower: EndpointBound;
  upper: EndpointBound;
  exact: number;
  /** The largest accepted error. */
  accuracy: number;
  /** The lobe grid already covers some forward integrals in this table. */
  kernel?: 'oscillatory' | 'lobe-grid';
  adapterSample?: true;
  /** The compiled `.N()` and `NIntegrate` can also give `NaN`. */
  compiledMayBeNaN?: boolean;
  /** The largest number of evaluations of an interpreted integrand
   * (default 11000). */
  maxCalls?: number;
};

const x = 'x';
export const endpointCases: EndpointCase[] = [
  {
    adapterSample: true,
    name: '∫₀¹ x^(−0.999) dx = 1000',
    fn: (x) => x ** -0.999,
    body: ['Power', x, -0.999],
    lower: 0,
    upper: 1,
    exact: 1000,
    accuracy: 1e-6,
  },
  {
    name: '∫₀¹ x^(−0.99) dx = 100',
    fn: (x) => x ** -0.99,
    body: ['Power', x, -0.99],
    lower: 0,
    upper: 1,
    exact: 100,
    accuracy: 1e-8,
  },
  {
    name: '∫₀^½ 1/(x·ln²x) dx = 1/ln 2',
    fn: (x) => 1 / (x * Math.log(x) ** 2),
    body: ['Divide', 1, ['Multiply', x, ['Power', ['Ln', x], 2]]],
    lower: 0,
    upper: 0.5,
    exact: 1 / Math.LN2,
    accuracy: 1e-10,
  },
  {
    // The shells decrease as `1/k³`: the ε-algorithm does not find their
    // limit, and two of its orders agreed on a value off by 1.7e-7 with an
    // error of 1.2e-8 (`1.040684324 ± 0.000000012`). Only the Levin
    // u-transform is used for such shells.
    name: '∫₀^½ 1/(x·(−ln x)³) dx = 1/(2·ln²2)',
    fn: (x) => 1 / (x * (-Math.log(x)) ** 3),
    body: ['Divide', 1, ['Multiply', x, ['Power', ['Negate', ['Ln', x]], 3]]],
    lower: 0,
    upper: 0.5,
    exact: 1 / (2 * Math.LN2 ** 2),
    accuracy: 1e-7,
  },
  {
    name: '∫₀^½ 1/(x·(−ln x)⁴) dx = 1/(3·ln³2)',
    fn: (x) => 1 / (x * (-Math.log(x)) ** 4),
    body: ['Divide', 1, ['Multiply', x, ['Power', ['Negate', ['Ln', x]], 4]]],
    lower: 0,
    upper: 0.5,
    exact: 1 / (3 * Math.LN2 ** 3),
    accuracy: 1e-8,
  },
  {
    // The shells decrease as `1/k^1.1`, too slowly for the ε-algorithm and
    // the Levin u-transform, and more than half of the integral is in the
    // part of the corner that no shell samples. The tail past the last
    // shell is from a model of the shells (`shellTail`). The result was
    // `5.19 ± 0.79`. The interpreted integrand has a smaller budget of
    // panels, fewer shells, and a less accurate tail.
    name: '∫₀^½ 1/(x·(−ln x)^1.1) dx = (ln 2)^(−0.1)/0.1',
    fn: (x) => (-Math.log(x)) ** -1.1 / x,
    body: ['Divide', 1, ['Multiply', x, ['Power', ['Negate', ['Ln', x]], 1.1]]],
    lower: 0,
    upper: 0.5,
    exact: Math.LN2 ** -0.1 / 0.1,
    accuracy: 1e-3,
  },
  {
    // The result was `4.04 ± 0.38`.
    name: '∫₀^½ 1/(x·(−ln x)^1.2) dx = (ln 2)^(−0.2)/0.2',
    fn: (x) => (-Math.log(x)) ** -1.2 / x,
    body: ['Divide', 1, ['Multiply', x, ['Power', ['Negate', ['Ln', x]], 1.2]]],
    lower: 0,
    upper: 0.5,
    exact: Math.LN2 ** -0.2 / 0.2,
    accuracy: 5e-5,
  },
  {
    // The result was `6.0 ± 2.0`.
    name: '∫₀^½ 1/(x·(−ln x)^1.05) dx = (ln 2)^(−0.05)/0.05',
    fn: (x) => (-Math.log(x)) ** -1.05 / x,
    body: [
      'Divide',
      1,
      ['Multiply', x, ['Power', ['Negate', ['Ln', x]], 1.05]],
    ],
    lower: 0,
    upper: 0.5,
    exact: Math.LN2 ** -0.05 / 0.05,
    accuracy: 5e-3,
  },
  {
    // With `u = −ln x`, the integral is `∫_(ln 2)^∞ e^(−a·u)/u du =
    // E₁(a·ln 2)` for `a = 0.0001`, `8.9997069411733` (series of `E₁`, and
    // an independent quadrature). The shells are about `e^(−a·k·ln 2)/k`:
    // not a power of `k`, so the model of the shells has a rate. The result
    // was `6.9 ± 1.3`.
    name: '∫₀^½ −x^0.0001/(x·ln x) dx = E₁(0.0001·ln 2)',
    fn: (x) => -(x ** 0.0001) / (x * Math.log(x)),
    body: [
      'Divide',
      ['Negate', ['Power', x, 0.0001]],
      ['Multiply', x, ['Ln', x]],
    ],
    lower: 0,
    upper: 0.5,
    exact: 8.999706941173255,
    accuracy: 1e-3,
  },
  {
    // The shells of the compiled quadrature (1500 panels) read as divergent
    // (`shellsDiverge`), so the compiled integrand gives `NaN`. It must never
    // give a wrong value with a tight bound.
    adapterSample: true,
    name: '∫₀¹ t^(−0.995)·ln t dt = −40000',
    fn: (t) => t ** -0.995 * Math.log(t),
    body: ['Multiply', ['Power', x, -0.995], ['Ln', x]],
    lower: 0,
    upper: 1,
    exact: -40000,
    accuracy: 1e-3,
    compiledMayBeNaN: true,
  },
  {
    name: '∫₀¹ (1 − t)^(−0.95)·ln(1 − t) dt = −400',
    fn: (t) => (1 - t) ** -0.95 * Math.log(1 - t),
    body: [
      'Multiply',
      ['Power', ['Subtract', 1, x], -0.95],
      ['Ln', ['Subtract', 1, x]],
    ],
    lower: 0,
    upper: 1,
    exact: -400,
    accuracy: 1e-5,
  },
  {
    name: '∫₀¹ (1 − t)^(−0.95)·ln(10⁻⁶·(1 − t)) dt = 20·ln(10⁻⁶) − 400',
    fn: (t) => (1 - t) ** -0.95 * Math.log(1e-6 * (1 - t)),
    body: [
      'Multiply',
      ['Power', ['Subtract', 1, x], -0.95],
      ['Ln', ['Multiply', 1e-6, ['Subtract', 1, x]]],
    ],
    lower: 0,
    upper: 1,
    exact: 20 * Math.log(1e-6) - 400,
    accuracy: 1e-5,
  },
  {
    name: '∫₀¹ 1/√(1 − x²) dx = π/2',
    fn: (x) => 1 / Math.sqrt(1 - x * x),
    body: ['Divide', 1, ['Sqrt', ['Subtract', 1, ['Power', x, 2]]]],
    lower: 0,
    upper: 1,
    exact: Math.PI / 2,
    accuracy: 1e-12,
  },
  {
    adapterSample: true,
    name: '∫₀¹ 1/√(x·(1 − x)) dx = π (both endpoints)',
    fn: (x) => 1 / Math.sqrt(x * (1 - x)),
    body: ['Divide', 1, ['Sqrt', ['Multiply', x, ['Subtract', 1, x]]]],
    lower: 0,
    upper: 1,
    exact: Math.PI,
    accuracy: 1e-12,
  },
  {
    name: '∫₁^∞ x^(−1.01) dx = 100',
    fn: (x) => x ** -1.01,
    body: ['Power', x, -1.01],
    lower: 1,
    upper: 'PositiveInfinity',
    exact: 100,
    accuracy: 1e-7,
  },
  {
    name: '∫₁⁰ x^(−0.99) dx = −100 (reversed bounds)',
    fn: (x) => x ** -0.99,
    body: ['Power', x, -0.99],
    lower: 1,
    upper: 0,
    exact: -100,
    accuracy: 1e-8,
  },
  // Integrals that were already correct must stay correct.
  {
    name: '∫₀³ cos(20x) dx = sin(60)/20',
    fn: (x) => Math.cos(20 * x),
    body: ['Cos', ['Multiply', 20, x]],
    lower: 0,
    upper: 3,
    exact: Math.sin(60) / 20,
    accuracy: 1e-13,
  },
  {
    // The oscillatory quadrature now adds the sliver it skips at 0: the
    // value was π/2 − 1e-8, 40 times the reported error.
    kernel: 'lobe-grid',
    name: '∫₀^∞ sin x/x dx = π/2',
    fn: (x) => Math.sin(x) / x,
    body: ['Divide', ['Sin', x], x],
    lower: 0,
    upper: 'PositiveInfinity',
    exact: Math.PI / 2,
    accuracy: 1e-9,
  },
  {
    name: '∫ e^(−x²) dx = √π',
    fn: (x) => Math.exp(-x * x),
    body: ['Exp', ['Negate', ['Power', x, 2]]],
    lower: 'NegativeInfinity',
    upper: 'PositiveInfinity',
    exact: Math.sqrt(Math.PI),
    accuracy: 1e-13,
  },
  {
    name: '∫₀¹ x^(−½) dx = 2',
    fn: (x) => 1 / Math.sqrt(x),
    body: ['Power', x, ['Rational', -1, 2]],
    lower: 0,
    upper: 1,
    exact: 2,
    accuracy: 1e-10,
  },
  {
    // The first lobe of the oscillatory quadrature is integrated from 0 by
    // the adaptive quadrature: it was integrated by adaptive Simpson from
    // 1e-8, and the sliver [0, 1e-8] by the midpoint rule, which gave
    // `2.50658840820 ± 0.00000000013` (true error 4.0e-5).
    kernel: 'lobe-grid',
    name: '∫₀^∞ sin x/x^1.5 dx = √(2π)',
    fn: (x) => Math.sin(x) / x ** 1.5,
    body: ['Divide', ['Sin', x], ['Power', x, 1.5]],
    lower: 0,
    upper: 'PositiveInfinity',
    exact: Math.sqrt(2 * Math.PI),
    accuracy: 1e-9,
  },
  {
    kernel: 'oscillatory',
    adapterSample: true,
    name: '∫₀^∞ sin x/√x dx = √(π/2)',
    fn: (x) => Math.sin(x) / Math.sqrt(x),
    body: ['Divide', ['Sin', x], ['Sqrt', x]],
    lower: 0,
    upper: 'PositiveInfinity',
    exact: Math.sqrt(Math.PI / 2),
    accuracy: 1e-9,
    // The lobes decrease like `1/√x`. Each lobe is one GK15 panel, and the
    // integral takes about 3,000 evaluations. With adaptive Simpson, the
    // lobes took about 13,300 evaluations.
    maxCalls: 5000,
  },
  {
    // Reversed bounds: the infinite LOWER bound was read as −∞, which gave
    // +π/2.
    kernel: 'lobe-grid',
    adapterSample: true,
    name: '∫_∞^0 sin x/x dx = −π/2 (reversed bounds)',
    fn: (x) => Math.sin(x) / x,
    body: ['Divide', ['Sin', x], x],
    lower: 'PositiveInfinity',
    upper: 0,
    exact: -Math.PI / 2,
    accuracy: 1e-9,
  },
  {
    // A smooth integrand with a narrow peak at a bound. The adaptive
    // quadrature converges; tanh-sinh (with fewer evaluations) does not, and
    // its value was taken as evidence against the converged result. The
    // shells, which double toward the peak, were then extrapolated to the
    // antilimit −0.99999999977.
    name: '∫₀¹ dx/(10⁻¹² + x²) = 10⁶·arctan(10⁶)',
    fn: (x) => 1 / (1e-12 + x * x),
    body: ['Divide', 1, ['Add', 1e-12, ['Power', x, 2]]],
    lower: 0,
    upper: 1,
    exact: 1e6 * Math.atan(1e6),
    accuracy: 1e-6,
  },
  {
    name: '∫₀¹ dx/(10⁻¹⁶ + x²) = 10⁸·arctan(10⁸)',
    fn: (x) => 1 / (1e-16 + x * x),
    body: ['Divide', 1, ['Add', 1e-16, ['Power', x, 2]]],
    lower: 0,
    upper: 1,
    exact: 1e8 * Math.atan(1e8),
    accuracy: 1e-5,
  },
  {
    // `∫₀¹ cos x/(ε² + x²) dx = arctan(1/ε)/ε + 1 − cos 1 − Si(1) + πε/4 +
    // O(ε²)` for `ε = 10⁻⁶`: the integral of `(cos x − 1)/x²` is
    // `1 − cos 1 − Si(1)`, and the term `πε/4` is the correction of
    // `(cos x − 1)·(1/(ε² + x²) − 1/x²)`. Si(1) = 0.9460830703671830.
    name: '∫₀¹ cos x/(10⁻¹² + x²) dx',
    fn: (x) => Math.cos(x) / (1e-12 + x * x),
    body: ['Divide', ['Cos', x], ['Add', 1e-12, ['Power', x, 2]]],
    lower: 0,
    upper: 1,
    exact:
      1e6 * Math.atan(1e6) +
      1 -
      Math.cos(1) -
      0.946083070367183 +
      (Math.PI * 1e-6) / 4,
    accuracy: 1e-5,
  },
  {
    // A converged result of a smooth integrand stays converged: tanh-sinh
    // did not converge, the shells do not shrink, and the result became
    // `13.82 ± 0.14` (330 panels) or got an error of 8.96e13 (100 panels).
    name: '∫₀¹ dx/(10⁻⁶ + x) = ln(10⁶ + 1)',
    fn: (x) => 1 / (1e-6 + x),
    body: ['Divide', 1, ['Add', 1e-6, x]],
    lower: 0,
    upper: 1,
    exact: Math.log1p(1e6),
    accuracy: 1e-9,
  },
  {
    // The absolute tolerance is scaled down for a small integrand: the
    // fixed 1e-12 made this "converged" at `9.76e-300 ± 8.1e-300`.
    name: '∫₀¹ 10⁻³⁰⁰·x^(−0.999) dx = 10⁻²⁹⁷',
    fn: (x) => 1e-300 * x ** -0.999,
    body: ['Multiply', 1e-300, ['Power', x, -0.999]],
    lower: 0,
    upper: 1,
    exact: 1e-297,
    accuracy: 1e-305,
  },
  {
    name: '∫₀^∞ e^(−x)·ln x dx = −γ',
    fn: (x) => Math.exp(-x) * Math.log(x),
    body: ['Multiply', ['Exp', ['Negate', x]], ['Ln', x]],
    lower: 0,
    upper: 'PositiveInfinity',
    exact: -0.5772156649015329,
    accuracy: 1e-12,
  },
  {
    // `sin(t/2)·cos 2t = (sin(5t/2) − sin(3t/2))/2`, so the integral is
    // `(π/2 − π/2)/2 = 0`. The error of the accelerated lobe sums was the
    // difference of the last two values: `-0.00000000681 ± 0.00000000089`.
    kernel: 'oscillatory',
    adapterSample: true,
    name: '∫₀^∞ sin(x/2)·cos 2x/x dx = 0',
    fn: (x) => (Math.sin(x / 2) * Math.cos(2 * x)) / x,
    body: [
      'Divide',
      ['Multiply', ['Sin', ['Divide', x, 2]], ['Cos', ['Multiply', 2, x]]],
      x,
    ],
    lower: 0,
    upper: 'PositiveInfinity',
    exact: 0,
    accuracy: 1e-11,
    maxCalls: 15000,
  },
  {
    // `sin x·cos 3x = (sin 4x − sin 2x)/2`, so the integral is 0. The lobes
    // repeat a pattern of four lobes whose sum has one sign, and the
    // ε-algorithm gave `0.00001183017 ± 0.00000000075`.
    kernel: 'oscillatory',
    name: '∫₀^∞ sin x·cos 3x/x dx = 0',
    fn: (x) => (Math.sin(x) * Math.cos(3 * x)) / x,
    body: ['Divide', ['Multiply', ['Sin', x], ['Cos', ['Multiply', 3, x]]], x],
    lower: 0,
    upper: 'PositiveInfinity',
    exact: 0,
    accuracy: 1e-7,
  },
  {
    // `sin x·(2 + cos x) = 2·sin x + sin(2x)/2`, so the integral is
    // `π + π/4`. Each lobe has a part of one sign in `1/k²`: the
    // ε-algorithm did not converge, and Monte Carlo gave `4.037 ± 0.065`.
    kernel: 'oscillatory',
    name: '∫₀^∞ sin x·(2 + cos x)/x dx = 5π/4',
    fn: (x) => (Math.sin(x) * (2 + Math.cos(x))) / x,
    body: ['Divide', ['Multiply', ['Sin', x], ['Add', 2, ['Cos', x]]], x],
    lower: 0,
    upper: 'PositiveInfinity',
    exact: (5 * Math.PI) / 4,
    accuracy: 1e-7,
  },
];

export const noValueCases: [
  string,
  (t: number) => number,
  unknown,
  number,
  EndpointBound,
][] = [
  [
    '∫₀¹ sin(ln t)/t dt',
    (t) => Math.sin(Math.log(t)) / t,
    ['Divide', ['Sin', ['Ln', x]], x],
    0,
    1,
  ],
  [
    '∫₀¹ cos(ln t)/t dt',
    (t) => Math.cos(Math.log(t)) / t,
    ['Divide', ['Cos', ['Ln', x]], x],
    0,
    1,
  ],
  [
    '∫₀¹ sin(ln(1 − t))/(1 − t) dt',
    (t) => Math.sin(Math.log(1 - t)) / (1 - t),
    ['Divide', ['Sin', ['Ln', ['Subtract', 1, x]]], ['Subtract', 1, x]],
    0,
    1,
  ],
  [
    '∫₁^∞ sin(ln x)/x dx',
    (t) => Math.sin(Math.log(t)) / t,
    ['Divide', ['Sin', ['Ln', x]], x],
    1,
    'PositiveInfinity',
  ],
  [
    '∫₀¹ sin(3·ln t)/t dt',
    (t) => Math.sin(3 * Math.log(t)) / t,
    ['Divide', ['Sin', ['Multiply', 3, ['Ln', x]]], x],
    0,
    1,
  ],
  [
    '∫₀¹ sin(ln t)/t^1.01 dt',
    (t) => Math.sin(Math.log(t)) / t ** 1.01,
    ['Divide', ['Sin', ['Ln', x]], ['Power', x, 1.01]],
    0,
    1,
  ],
  [
    // The extrapolations agreed on `−2.2e13` with an error of `2.8e17`.
    '∫₀¹ sin(ln t)/t^1.1 dt',
    (t) => Math.sin(Math.log(t)) / t ** 1.1,
    ['Divide', ['Sin', ['Ln', x]], ['Power', x, 1.1]],
    0,
    1,
  ],
];
