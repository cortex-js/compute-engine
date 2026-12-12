import { ComputeEngine } from '../../../src/compute-engine';
import {
  integrateSemiInfiniteOscillatory,
  integrateTrigProduct,
  multiplyTrigSums,
  trigPlanFits,
  trigSumOfPlan,
  type TrigPlan,
  type TrigSum,
} from '../../../src/compute-engine/numerics/oscillatory-quadrature';
import { engine } from '../../utils';

/**
 * A lobe with a finite value and an error with no bound (ROADMAP CE-549).
 *
 * `integrateSemiInfiniteOscillatory` integrates `∫ₐ^∞ f` lobe by lobe. A
 * lobe that holds a singular point is integrated again in two parts, with
 * the singular point at an end of each part (`splitLobe`). When the
 * adaptive quadrature of a part reports an error of `+∞` with a finite
 * value, the result was `{ estimate: NaN, error: NaN }`: the part was taken
 * for a divergence, and the lobe kept the result of its GK15 panels, whose
 * error was larger than every tolerance, at each of the 2000 lobes.
 *
 * The integrand has poles `|t − c|^(−1/2)` at 4 and at the first and the
 * fourth double above 4. The quadrature of the part above 4 cannot bound its
 * error: the sample 3 doubles beyond the second singular point is at the
 * third one, where the integrand is `+∞`.
 *
 * The integral is the sum of the integrals with one pole, which the routine
 * finds with an error of about `3e-11` each.
 */

/** The double `k` doubles above `x`. */
function doubleAt(x: number, k: number): number {
  const buffer = new Float64Array([x]);
  const bits = new BigInt64Array(buffer.buffer);
  bits[0] += BigInt(k);
  return buffer[0];
}

const onePole = (c: number) =>
  integrateSemiInfiniteOscillatory(
    (t) => Math.sin(t) / ((1 + t) * Math.sqrt(Math.abs(t - c))),
    0
  )!;

describe('A LOBE WHOSE ERROR HAS NO BOUND', () => {
  test.each([
    [[0, 1, 4], 4],
    [[0, 1, 4, 13], 4],
    [[0, 1, 4, 13], 5],
  ] as [number[], number][])('poles %j doubles above %p', (offsets, x) => {
    const poles = offsets.map((k) => doubleAt(x, k));
    const r = integrateSemiInfiniteOscillatory(
      (t) =>
        (Math.sin(t) * poles.reduce((s, c) => s + Math.abs(t - c) ** -0.5, 0)) /
        (1 + t),
      0
    );
    expect(r).not.toBeNull();
    const parts = poles.map(onePole);
    const truth = parts.reduce((s, p) => s + p.estimate, 0);
    // A finite value, not `NaN`, within its error, and close to the sum
    // of the integrals with one pole.
    expect(Number.isFinite(r!.estimate)).toBe(true);
    expect(Number.isNaN(r!.error)).toBe(false);
    expect(Math.abs(r!.estimate - truth)).toBeLessThanOrEqual(r!.error);
    expect(Math.abs(r!.estimate - truth)).toBeLessThan(1e-9);
  });

  // A pole that is not integrable still gives no value: the part of the lobe
  // next to it diverges.
  test.each([
    ['sin t/(t − 5)²', (t: number) => Math.sin(t) / (t - 5) ** 2],
    ['sin t/|t − 5|', (t: number) => Math.sin(t) / Math.abs(t - 5)],
    ['sin t/(t − π)²', (t: number) => Math.sin(t) / (t - Math.PI) ** 2],
  ] as [string, (t: number) => number][])('∫₀^∞ %s dt has no value', (_, f) => {
    const r = integrateSemiInfiniteOscillatory(f, 0);
    expect(r === null || !Number.isFinite(r.estimate)).toBe(true);
  });
});

/**
 * Two frequencies whose ratio is not rational (ROADMAP CE-186.1), and a
 * lower bound far from 0 (CE-186.2). The lobes of such an integrand have no
 * period, or their sums converge as `1/k`, and the lobe method gave `NaN`.
 * Each frequency of the product of sines and cosines is integrated on its
 * own (`integrateTrigProduct`).
 *
 * The values come from product-to-sum and the integrals of one frequency:
 * `∫₀^∞ sin(ωt)/√t dt = √(π/(2ω))`, `∫ₐ^∞ sin(ωt)/t dt = π/2 − Si(ωa)`,
 * `∫ₐ^∞ cos(ωt)/t dt = −Ci(ωa)` (computed with mpmath to 30 digits).
 */
describe('A PRODUCT OF SINES AND COSINES (CE-186)', () => {
  const sin = (omega: number, phi = 0): TrigSum => [
    { c: 1, omega, phi, q: 3 },
  ];
  const cos = (omega: number, phi = 0): TrigSum => [
    { c: 1, omega, phi, q: 0 },
  ];
  const s2 = Math.SQRT2;
  const s3 = Math.sqrt(3);
  // sin t·cos(√3·t) = ½·(sin((1 + √3)·t) − sin((√3 − 1)·t))
  const sqrt3Value =
    0.5 *
    (Math.sqrt(Math.PI / (2 * (1 + s3))) - Math.sqrt(Math.PI / (2 * (s3 - 1))));

  test.each([
    [
      'sin t·cos(√2·t)/t from 0',
      multiplyTrigSums(sin(1), cos(s2))!,
      (t: number) => 1 / t,
      0,
      0,
    ],
    [
      'sin t·cos(√3·t)/√t from 0',
      multiplyTrigSums(sin(1), cos(s3))!,
      (t: number) => 1 / Math.sqrt(t),
      0,
      sqrt3Value,
    ],
    // The terms `cos(ωt)/(2t²)` diverge at 0, the integrand does not.
    [
      'sin t·sin(√2·t)/t² from 0',
      multiplyTrigSums(sin(1), sin(s2))!,
      (t: number) => t ** -2,
      0,
      Math.PI / 2,
    ],
    [
      'sin(t + 1)·cos(√2·t − 0.5)/t from 1',
      multiplyTrigSums(sin(1, 1), cos(s2, -0.5))!,
      (t: number) => 1 / t,
      1,
      -0.0245755738822400017,
    ],
    [
      'sin t·cos 3t/t from 100',
      multiplyTrigSums(sin(1), cos(3))!,
      (t: number) => 1 / t,
      100,
      -0.0018662649671709592,
    ],
    [
      'sin t·(2 + cos t)/t from 1000',
      multiplyTrigSums(sin(1), [{ c: 2, omega: 0, phi: 0, q: 0 }, ...cos(1)])!,
      (t: number) => 1 / t,
      1000,
      0.0010346610656715707,
    ],
  ] as [string, TrigSum, (t: number) => number, number, number][])(
    '∫ %s',
    (_, trig, envelope, a, value) => {
      const f = (t: number) =>
        trig.reduce(
          (s, u) => s + u.c * Math.cos(u.omega * t + u.phi + (u.q * Math.PI) / 2),
          0
        ) * envelope(t);
      const r = integrateTrigProduct(f, trig, envelope, a);
      expect(r).not.toBeNull();
      expect(Math.abs(r!.estimate - value)).toBeLessThanOrEqual(r!.error);
      expect(r!.error).toBeLessThan(1e-10);
    }
  );

  // `sin t·cos t` has one frequency: the lobes have a period, and the
  // method adds nothing. `sin²t/t` diverges: its term of frequency 0 is
  // `1/(2t)`.
  test('one frequency, or a divergent term of frequency 0, has no value', () => {
    const one = multiplyTrigSums(sin(1), cos(1))!;
    expect(
      integrateTrigProduct((t) => (Math.sin(t) * Math.cos(t)) / t, one, (t) => 1 / t, 0)
    ).toBeNull();
    const square = multiplyTrigSums(sin(1), sin(1))!;
    expect(
      integrateTrigProduct((t) => Math.sin(t) ** 2 / t, square, (t) => 1 / t, 1)
    ).toBeNull();
  });

  // `sin t·cos t` has no constant term: `cos(−π/2)` is kept as a quarter
  // turn, so the term of frequency 0 is exactly 0.
  test('the product of a sine and a cosine of the same frequency', () => {
    const product = multiplyTrigSums(sin(1), cos(1))!;
    expect(
      product.filter((u) => u.omega === 0).every((u) => u.q === 3)
    ).toBe(true);
  });

  function N(latex: string): { value: number; error: number } {
    const r = engine.parse(latex).N();
    if (r.operator === 'Measurement')
      return { value: r.op1.re, error: r.op2.re };
    return { value: r.re, error: 0 };
  }

  test.each([
    [
      '\\int_0^\\infty \\frac{\\sin t\\cos(\\sqrt2 t)}{t} dt',
      0,
    ],
    [
      '\\int_0^\\infty \\frac{\\sin t\\cos(\\sqrt3 t)}{\\sqrt t} dt',
      sqrt3Value,
    ],
    [
      '\\int_{-\\infty}^0 \\frac{\\sin t\\cos(\\sqrt3 t)}{\\sqrt{-t}} dt',
      -sqrt3Value,
    ],
    [
      '\\int_1^\\infty \\frac{\\sin^2(t)\\cos(\\sqrt2 t)}{t} dt',
      -0.2445006849674605020,
    ],
    [
      '\\int_{1000}^\\infty \\frac{\\sin t\\cos(3t)}{t} dt',
      4.8386855544189625599e-7,
    ],
    [
      '\\int_{100}^\\infty \\frac{\\sin(t)(2+\\cos t)}{t} dt',
      0.018348713539394044694,
    ],
    [
      '\\int_{1000}^\\infty \\frac{\\sin t+\\sin(2t)}{t} dt',
      0.00037970765296693806498,
    ],
  ])('%s', (latex, value) => {
    const r = N(latex);
    expect(Math.abs(r.value - value)).toBeLessThanOrEqual(r.error);
    expect(r.error).toBeLessThan(1e-10);
  });

  test('a divergent product stays NaN', () =>
    expect(
      engine.parse('\\int_0^\\infty \\frac{\\sin^2 t}{t} dt').N().isNaN
    ).toBe(true));
  test('in degrees the frequencies are not read as radians', () => {
    // ∫₁^∞ sin t°·cos(√2·t)°/t² dt = 0.0562823044355 (mpmath). The product
    // method reads the frequencies in radians, so it is not used.
    const ce = new ComputeEngine();
    ce.angularUnit = 'deg';
    const r = ce
      .parse('\\int_1^\\infty \\frac{\\sin t\\cos(\\sqrt2 t)}{t^2} dt')
      .N();
    if (r.isNaN) return;
    const [value, error] =
      r.operator === 'Measurement' ? [r.op1.re, r.op2.re] : [r.re, 0];
    expect(Math.abs(value - 0.0562823044355)).toBeLessThanOrEqual(
      Math.max(error, 1e-9)
    );
  });

  test('a user function named Sin is not rewritten as a sine', () => {
    // With Sin(u) = 1 the integrand is cos(√2·t)/t, whose integral from 1 is
    // −Ci(√2) = −0.4637. The product method would give the value of
    // sin t·cos(√2·t)/t, −0.6731. (The value of cos(√2·t)/t from 1 is not
    // precise yet: CE-2666.)
    const ce = new ComputeEngine();
    ce.assign('Sin', ce.expr(['Function', 1, 'u']));
    const r = ce
      .box([
        'NIntegrate',
        [
          'Function',
          ['Divide', ['Multiply', ['Sin', 't'], ['Cos', ['Multiply', ['Sqrt', 2], 't']]], 't'],
          't',
        ],
        1,
        'PositiveInfinity',
      ])
      .N();
    if (r.isNaN) return;
    const value = r.operator === 'Measurement' ? r.op1.re : r.re;
    expect(Math.abs(value + 0.673078674119313)).toBeGreaterThan(0.1);
  });
});

/**
 * The plan of a sum of cosines (CE-2912): compiled code reads its
 * coefficients, frequencies and phases when it runs, and builds the sum
 * with `trigSumOfPlan`.
 */
describe('A PLAN OF A SUM OF COSINES (CE-2912)', () => {
  // sin(a·t)·(2 + cos(b·t))/d with a = values[0], b = values[2],
  // d = values[5]
  const plan: TrigPlan = {
    div: [
      {
        mul: [
          { cos: [0, 1], q: 3 },
          { add: [{ k: 4 }, { cos: [2, 3], q: 0 }] },
        ],
      },
      5,
    ],
  };

  test('the sum of cosines of the values', () => {
    const values = [Math.SQRT2, 0, 3, 0.5, 2, 4];
    const trig = trigSumOfPlan(plan, values)!;
    const t = 0.7;
    const sum = trig.reduce(
      (s, u) => s + u.c * Math.cos(u.omega * t + u.phi + (u.q * Math.PI) / 2),
      0
    );
    const exact = (Math.sin(Math.SQRT2 * t) * (2 + Math.cos(3 * t + 0.5))) / 4;
    expect(Math.abs(sum - exact)).toBeLessThan(1e-15);
  });

  test('no sum for a value that is not finite or a divisor 0', () => {
    expect(trigSumOfPlan(plan, [NaN, 0, 3, 0.5, 2, 4])).toBeNull();
    expect(trigSumOfPlan(plan, [1, 0, 3, 0.5, Infinity, 4])).toBeNull();
    expect(trigSumOfPlan(plan, [1, 0, 3, 0.5, 2, 0])).toBeNull();
  });

  test('a plan of more terms than a product can have', () => {
    // `sin t·sin 2t·sin 4t·…`: a product of `n` sines has `2^(n−1)` terms.
    const sines = (n: number): TrigPlan => ({
      mul: Array.from({ length: n }, (_, k) => ({ cos: [k + 1, 0], q: 3 })),
    });
    const values = [0, 1, 2, 4, 8, 16, 32, 64, 128];
    expect(trigPlanFits(sines(7))).toBe(true);
    expect(trigSumOfPlan(sines(7), values)!.length).toBe(64);
    expect(trigPlanFits(sines(8))).toBe(false);
    expect(trigSumOfPlan(sines(8), values)).toBeNull();
  });
});
