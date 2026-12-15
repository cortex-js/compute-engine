import assert from 'node:assert/strict';
import {
  endpointCases,
  noValueCases,
  type EndpointBound,
} from '../fixtures/quadrature-endpoints';
import { adaptiveQuadrature } from '../../../src/compute-engine/numerics/gauss-kronrod';
import {
  extrapolateCorner,
  resolveSingularEndpoints,
} from '../../../src/compute-engine/numerics/endpoint-quadrature';
import { integrateSemiInfiniteOscillatory } from '../../../src/compute-engine/numerics/oscillatory-quadrature';

function numericBound(bound: EndpointBound): number {
  if (bound === 'PositiveInfinity') return Infinity;
  if (bound === 'NegativeInfinity') return -Infinity;
  return bound;
}

describe('A quadrature with a singular endpoint', () => {
  const cases = endpointCases.filter((c) => c.kernel !== 'lobe-grid');
  test.each(cases)('$name', (c) => {
    const lower = numericBound(c.lower);
    const upper = numericBound(c.upper);
    const result =
      c.kernel === 'oscillatory'
        ? integrateSemiInfiniteOscillatory(c.fn, lower)
        : adaptiveQuadrature(c.fn, lower, upper, {
            singularEndpoints: true,
            // This integrand converges with the smaller panel budget.
            ...(c.compiledMayBeNaN ? { maxIntervals: 330 } : {}),
          });
    assert(result);
    const difference = Math.abs(result.estimate - c.exact);
    expect(difference).toBeLessThanOrEqual(c.accuracy);
    expect(difference).toBeLessThanOrEqual(
      Math.max(result.error, 4 * Number.EPSILON * Math.abs(c.exact))
    );
  });
});

describe('the quadrature rejects integrals with no value', () => {
  test.each(noValueCases)(
    '%s: the quadrature does not converge',
    (_name, fn, _body, lower, upper) => {
      const b = numericBound(upper);
      for (const maxIntervals of [100, 330, 1500]) {
        const r = adaptiveQuadrature(fn, lower, b, {
          maxIntervals,
          singularEndpoints: true,
        });
        expect(r.extrapolated).not.toBe(true);
        expect(r.converged).toBe(false);
        if (!r.divergent)
          expect(r.error).toBeGreaterThanOrEqual(
            0.1 * Math.max(1, Math.abs(r.estimate))
          );
      }
    }
  );
});

describe('an oscillation that shrinks slowly has a value', () => {
  // ∫₀¹ cos(ln t)/t^a dt = s/(1 + s²) with s = 1 − a (substitute
  // t = e^(−u)). The shells next to 0 oscillate, and their envelope shrinks
  // by the factor 2^(−s) at each shell. The largest shell in the last
  // quarter was compared with the largest in the first quarter: at more
  // than 0.9 times, the integral was given no value.
  test.each([0.999, 0.9999])('∫₀¹ cos(ln t)/t^%s dt', (a) => {
    const s = 1 - a;
    const exact = s / (1 + s * s);
    for (const maxIntervals of [100, 330, 1500]) {
      const r = adaptiveQuadrature(
        (t) => Math.cos(Math.log(t)) / t ** a,
        0,
        1,
        { maxIntervals, singularEndpoints: true }
      );
      expect(r.divergent).toBe(false);
      expect(Math.abs(r.estimate - exact)).toBeLessThan(1e-8);
    }
  });

  test('the panels with no error estimate are replaced with their corner', () => {
    // With 1500 panels, the panels next to 0 with a finite value and no
    // finite error estimate were in the Gauss–Kronrod sum, but not in the
    // value of the corner that its extrapolation replaces. The result was
    // `0.010051002 ± 1.8e-10`.
    const r = adaptiveQuadrature(
      (t) => Math.cos(Math.log(t)) / t ** 0.99,
      0,
      1,
      { maxIntervals: 1500, singularEndpoints: true }
    );
    expect(Math.abs(r.estimate - 0.01 / 1.0001)).toBeLessThan(1e-9);
  });
});

describe('the correction of a singular endpoint', () => {
  test('a converged result is kept when tanh-sinh does not converge', () => {
    // 100 panels, 4 starting panels: a nested level of an iterated
    // integral. The result was the antilimit −0.9999999971.
    const r = adaptiveQuadrature((x) => 1 / (1e-8 + x * x), 0, 1, {
      maxIntervals: 100,
      initialPanels: 4,
      singularEndpoints: true,
    });
    expect(r.converged).toBe(true);
    expect(Math.abs(r.estimate - 1e4 * Math.atan(1e4))).toBeLessThan(1e-8);
  });

  test.each([
    ['(1 − x)^(−1/2)', (x: number) => (1 - x) ** -0.5, 2, 1e-10],
    ['(1 − x)^(−0.999)', (x: number) => (1 - x) ** -0.999, 1000, 1e-4],
  ])('one starting panel: ∫₀¹ %s is not counted twice', (_, f, exact, tol) => {
    // The single starting panel is the corner of both endpoints. All its
    // panels were counted in the lower corner, and the correction of the
    // upper corner added the whole integral once more: `4` for `2`.
    const r = adaptiveQuadrature(f, 0, 1, {
      initialPanels: 1,
      singularEndpoints: true,
    });
    expect(Math.abs(r.estimate - exact)).toBeLessThan(tol);
  });

  test.each([100, 330, 1500])(
    '∫₀¹ dx/(10⁻⁶ + x) stays converged (%i panels)',
    (maxIntervals) => {
      const r = adaptiveQuadrature((x) => 1 / (1e-6 + x), 0, 1, {
        maxIntervals,
        singularEndpoints: true,
      });
      expect(r.converged).toBe(true);
      expect(Math.abs(r.estimate - Math.log1p(1e6))).toBeLessThan(1e-10);
      expect(r.error).toBeLessThan(1e-9);
    }
  );

  test('an unresolved tail with a non-finite estimate is divergent', () => {
    const corner = {
      shells: [],
      shellErrors: [],
      value: 0,
      error: 0,
      width: 1,
      endpoint: 0,
    };
    const r = resolveSingularEndpoints(
      (x) => x,
      0,
      1,
      {
        estimate: Infinity,
        error: Infinity,
        converged: false,
        divergent: false,
        unresolved: true,
        magnitude: Infinity,
        lo: corner,
        hi: corner,
      },
      { rtol: 1e-10, atol: 1e-12, maxEvaluations: 100, deadline: undefined }
    );
    expect(r.divergent).toBe(true);
  });

  test('a pole at a bound of large magnitude is divergent', () => {
    expect(
      adaptiveQuadrature((x) => 1 / (x - 1e6), 1e6, 1e6 + 1).divergent
    ).toBe(true);
  });
});

describe('the error of a numeric integral is not less than its rounding', () => {
  // The integrand is evaluated in doubles, and the panel values are summed in
  // doubles. `∫₁² ln³t/(t − 1) dt` gave
  // `0.1425141979357109345283 ± 0.0000000000000000000031`: the true error of
  // the double estimate is 1.9e-17.
  const exact = 0.14251419793571091570872;
  test('adaptiveQuadrature', () => {
    const r = adaptiveQuadrature((t) => Math.log(t) ** 3 / (t - 1), 1, 2, {
      singularEndpoints: true,
    });
    expect(r.converged).toBe(true);
    expect(r.error).toBeGreaterThanOrEqual(Number.EPSILON * r.estimate);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
  });
  test('a result is not converged when its error is larger than the tolerance', () => {
    // GK15 integrates `x²` exactly, and the adaptive loop meets the
    // tolerance `1e-16/3`. The error is raised to the rounding of the
    // estimate, `2.96e-16`, which is larger than that tolerance.
    const r = adaptiveQuadrature((x) => x * x, 0, 1, { atol: 0, rtol: 1e-16 });
    expect(r.error).toBeGreaterThan(1e-16 * r.estimate);
    expect(r.converged).toBe(false);
    const s = adaptiveQuadrature((x) => x * x, 0, 1, { atol: 0, rtol: 1e-15 });
    expect(s.converged).toBe(true);
  });
  // An odd integrand on a symmetric interval: the estimate is about 0, and
  // the rounding is at the scale of the sum of the magnitudes of the panel
  // values. When the rounding was compared with `rtol·|estimate|`, the
  // result was not converged, and `.N()` used Monte Carlo:
  // `∫₋₃₀³⁰ x³ dx` was `-160 ± 190`.
  test.each([
    ['x³', (x: number) => x ** 3, 30],
    ['1000·x', (x: number) => 1000 * x, 10],
    ['x³·e^(−x²/100)', (x: number) => x ** 3 * Math.exp(-(x * x) / 100), 30],
  ])('∫ of the odd integrand %s is converged', (_name, f, c) => {
    const r = adaptiveQuadrature(f, -c, c);
    expect(r.converged).toBe(true);
    expect(Math.abs(r.estimate)).toBeLessThanOrEqual(r.error);
  });
  test('the oscillatory quadrature', () => {
    // `∫₀^∞ e^(−t/5)·cos 3t dt = (1/5)/(1/25 + 9)`. Its error was 3.5e-16,
    // and its true error is 4.4e-16.
    const r = integrateSemiInfiniteOscillatory(
      (t) => Math.exp(-t / 5) * Math.cos(3 * t),
      0
    )!;
    expect(Math.abs(r.estimate - 0.2 / (0.04 + 9))).toBeLessThanOrEqual(
      r.error
    );
  });
});

describe('oscillatory integrals with a closed form', () => {
  // Each value is within its error. `∫₀^∞ sin t/t^p dt = π/(2·Γ(p)·sin(πp/2))`
  // and `∫₀^∞ cos t/t^p dt = Γ(1 − p)·sin(πp/2)`; the values are from mpmath.
  const half = Math.PI / 2;
  test.each([
    ['sin(t/2)/t', 0, (t: number) => Math.sin(t / 2) / t, half],
    ['sin t/t', 0, (t: number) => Math.sin(t) / t, half],
    ['sin 2t/t', 0, (t: number) => Math.sin(2 * t) / t, half],
    ['sin 3t/t', 0, (t: number) => Math.sin(3 * t) / t, half],
    ['sin(t + 2)/(t + 2)', -2, (t: number) => Math.sin(t + 2) / (t + 2), half],
    ['sin(t − 1)/(t − 1)', 1, (t: number) => Math.sin(t - 1) / (t - 1), half],
    ['sin(t − 5)/(t − 5)', 5, (t: number) => Math.sin(t - 5) / (t - 5), half],
    [
      'sin t/t^0.9',
      0,
      (t: number) => Math.sin(t) / t ** 0.9,
      1.488240487497361,
    ],
    [
      'sin t/t^1.2',
      0,
      (t: number) => Math.sin(t) / t ** 1.2,
      1.7988338344869936,
    ],
    [
      'sin t/t^1.5',
      0,
      (t: number) => Math.sin(t) / t ** 1.5,
      2.5066282746310007,
    ],
    [
      'sin t/t^1.7',
      0,
      (t: number) => Math.sin(t) / t ** 1.7,
      3.8078678365560488,
    ],
    [
      'cos t/t^0.2',
      0,
      (t: number) => Math.cos(t) / t ** 0.2,
      0.3597667668973987,
    ],
    [
      'cos t/t^0.5',
      0,
      (t: number) => Math.cos(t) / t ** 0.5,
      1.2533141373155003,
    ],
    [
      'cos t/t^0.8',
      0,
      (t: number) => Math.cos(t) / t ** 0.8,
      4.3661518275890945,
    ],
    // A lower bound far from 0: `∫ₐ^∞ sin t/t dt = π/2 − Si(a)`. The GK15
    // nodes are rounded to the spacing of the doubles at `a`, and the
    // rounding of the lobes has one sign. With `a = 10⁴`, the result was
    // `-0.0000952185910152 ± 3.9e-15`, `5.0e-14` from the integral.
    ['sin t/t', 300, (t: number) => Math.sin(t) / t, -8.476141885290002e-5],
    ['sin t/t', 10000, (t: number) => Math.sin(t) / t, -9.521859106529649e-5],
    // The columns of the ε-algorithm after the one where it converged
    // amplify the rounding of the lobes: with `a = 10001`, the result was
    // `-0.000025735698199 ± 2.7e-14`, `1.26e-13` from the integral; with
    // `a = 70001`, `5.0e-13` from it with an error of `4.9e-13`; and with
    // `a = 100003`, `6.2e-13` from it with an error of `4.1e-13`.
    ['sin t/t', 10001, (t: number) => Math.sin(t) / t, -2.5735698324205726e-5],
    ['sin t/t', 70001, (t: number) => Math.sin(t) / t, 1.427797634253958e-5],
    ['sin t/t', 100003, (t: number) => Math.sin(t) / t, 9.842835372439392e-6],
    // Far from 0, the lobes decrease by less than 5% over the window of
    // `lobesDecaying`, and the lobes were not taken to decrease: the result
    // was `null`, and `.N()` gave a Monte-Carlo value or `NaN`. The value is
    // `√(2π)·(½ − S(√(2a/π)))`, with the Fresnel integral `S`, from mpmath.
    [
      'sin t/√t',
      100000,
      (t: number) => Math.sin(t) / Math.sqrt(t),
      -0.0031602557903345477,
    ],
  ])('∫ from a of %s (a = %d)', (_name, a, f, exact) => {
    const r = integrateSemiInfiniteOscillatory(f, a)!;
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
    expect(r.error).toBeLessThan(1e-9);
  });
});

describe('an oscillatory integral with irregular lobes', () => {
  // The value of each integral is within its error, or the integral has no
  // value (`NaN`): it is never a value with an error that is too small.
  const r2 = Math.SQRT2;
  const r3 = Math.sqrt(3);
  test.each([
    // Two frequencies whose ratio is not rational: the widths of the lobes
    // have no period. The scan for the next zero stopped after a narrow lobe,
    // and Monte Carlo gave `0.072 ± 0.018`.
    [
      'sin t·cos(√2·t)/t',
      (t: number) => (Math.sin(t) * Math.cos(r2 * t)) / t,
      0,
    ],
    [
      'sin t·cos(√3·t)/√t',
      (t: number) => (Math.sin(t) * Math.cos(r3 * t)) / Math.sqrt(t),
      0.5 *
        (Math.sqrt(Math.PI / (2 * (1 + r3))) -
          Math.sqrt(Math.PI / (2 * (r3 - 1)))),
    ],
    [
      '(sin t + sin(√2·t))/t',
      (t: number) => (Math.sin(t) + Math.sin(r2 * t)) / t,
      Math.PI,
    ],
    // Two frequencies whose ratio is rational: the lobes repeat a pattern.
    [
      '(sin t + sin 2t)/t',
      (t: number) => (Math.sin(t) + Math.sin(2 * t)) / t,
      Math.PI,
    ],
    [
      'sin 3t·cos t/t',
      (t: number) => (Math.sin(3 * t) * Math.cos(t)) / t,
      Math.PI / 2,
    ],
    [
      'sin t·cos 2.5t/t',
      (t: number) => (Math.sin(t) * Math.cos(2.5 * t)) / t,
      0,
    ],
    [
      'sin t·cos 3t/√t',
      (t: number) => (Math.sin(t) * Math.cos(3 * t)) / Math.sqrt(t),
      0.5 * (Math.sqrt(Math.PI / 8) - Math.sqrt(Math.PI / 4)),
    ],
    [
      '10⁶·sin t·cos 3t/t',
      (t: number) => (1e6 * Math.sin(t) * Math.cos(3 * t)) / t,
      0,
    ],
    // The ε value was accepted with the spread of the ε values as its
    // error: `-1.868e-12 ± 1.74e-12`.
    ['sin t·cos 10t/t', (t: number) => (Math.sin(t) * Math.cos(10 * t)) / t, 0],
  ])('∫₀^∞ %s dt', (_name, f, exact) => {
    const r = integrateSemiInfiniteOscillatory(f, 0);
    // The integrand oscillates: the result is not `null`, which would let
    // the caller sample the integrand.
    expect(r).not.toBeNull();
    if (Number.isNaN(r!.estimate)) return;
    expect(Math.abs(r!.estimate - exact)).toBeLessThanOrEqual(r!.error);
  });
});

describe('an oscillatory integral with an integrable singularity', () => {
  // The GK15 panels of the lobe that contains the singular point do not
  // converge. That lobe is integrated again in two parts, with the singular
  // point at an end of each part. The values are from mpmath, by a
  // substitution that removes the singularity, and agree with `quad` with
  // the singular point as a breakpoint plus `quadosc` for the tail.
  test.each([
    // Inside a lobe. The result was `-1.96685088 ± 6.6e-10`, `2.7e-4` from
    // the integral. The integral is
    // `∫₀^√5 2·sin(5 − u²) du + √(π/2)·(sin 5 + cos 5)`.
    [
      'sin t/√|t − 5|',
      (t: number) => Math.sin(t) / Math.sqrt(Math.abs(t - 5)),
      -1.9671167915329387,
    ],
    // A logarithmic singularity inside a lobe. The integral was not found
    // (the result was `null`).
    [
      'sin t·ln|t − 5|/t',
      (t: number) => (Math.sin(t) * Math.log(Math.abs(t - 5))) / t,
      2.9294785250940905,
    ],
    // At the end of a lobe, where the integrand is 0 but is `+∞` at the
    // double nearest to `π`. The integral is
    // `∫₀^√π 2·sin(w²) dw − √(π/2)`. A lobe with a value that is not
    // finite at one point makes the result `NaN` if the lobe is not
    // integrated again.
    [
      'sin t/√|t − π|',
      (t: number) => Math.sin(t) / Math.sqrt(Math.abs(t - Math.PI)),
      0.5363488016527897,
    ],
    // A pole at the end of two lobes. The integral is
    // `∫₀^π sin v/v^1.5 dv − √(2π)`. The result was `1.25699002 ± 8.0e-10`.
    // When the lobe before the pole ended at `10⁻¹⁴` before it, the result
    // was `0.14484092867668 ± 2.6e-10`, `5.0e-8` from the integral.
    [
      'sin t/|t − π|^1.5',
      (t: number) => Math.sin(t) / Math.abs(t - Math.PI) ** 1.5,
      0.14484097841008297,
    ],
  ])('∫₀^∞ %s dt', (_name, f, exact) => {
    const r = integrateSemiInfiniteOscillatory(f, 0)!;
    expect(Number.isFinite(r.estimate)).toBe(true);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
    expect(r.error).toBeLessThan(1e-9);
  });
});

describe('an oscillatory integral whose lobes have an error', () => {
  // The value is within its error and is not `NaN`. The values are from
  // mpmath: `∫ₐ^∞ sin t/√t dt = √(2π)·(½ − S(√(2a/π)))`, with the Fresnel
  // integral `S`; the integral with two singular points is the sum of the
  // integrals with one, each a sum of Fresnel integrals (see
  // `sin t/√|t − 5|` above); the integral of `sin t/(t·√|t − 50|)` is a sum
  // of lobes with `quad` and `nsum`.
  test.each([
    // The rounding of the lobes far from 0 is larger than the tolerance of
    // the ε-algorithm, and the ratio of the differences of the ε values was
    // 1: the result was `NaN`.
    [
      'sin t/√t',
      10000,
      (t: number) => Math.sin(t) / Math.sqrt(t),
      -0.009521706418367215,
    ],
    // The error of the lobes that hold `t = 5` and `t = 20` is larger than
    // the tolerance of the ε-algorithm: the loop integrated all the lobes,
    // and the result was `NaN`.
    [
      'sin t/√|t − 5| + sin t/√|t − 20|',
      0,
      (t: number) =>
        Math.sin(t) / Math.sqrt(Math.abs(t - 5)) +
        Math.sin(t) / Math.sqrt(Math.abs(t - 20)),
      0.5444937842680909,
    ],
    // With an absolute tolerance for the lobes, no lobe met it, the split
    // of a lobe with no singular point failed, and the lobe that holds
    // `t = 50` was not split: the result was `NaN` after 7.0M evaluations.
    [
      '10¹²·sin t/(t·√|t − 50|)',
      1,
      (t: number) => (1e12 * Math.sin(t)) / (t * Math.sqrt(Math.abs(t - 50))),
      0.0754720923306389e12,
    ],
    // A bump of one sign after some periods. The Levin value of the blocks
    // of lobes before the bump was used, and the lobes after it were left
    // out: the result was `1.0e-8 ± 2.5e-8`. The integral is
    // `0 + √π·(1 + erf 60)/2`.
    [
      'sin t·cos 3t/t + e^(−(t − 60)²)',
      0,
      (t: number) =>
        (Math.sin(t) * Math.cos(3 * t)) / t + Math.exp(-((t - 60) ** 2)),
      1.772453850905516,
    ],
  ])('∫ from a of %s (a = %d)', (_name, a, f, exact) => {
    const r = integrateSemiInfiniteOscillatory(f, a)!;
    expect(Number.isFinite(r.estimate)).toBe(true);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
    expect(r.error).toBeLessThan(1e-6 * Math.max(1, Math.abs(exact)));
  });

  test('the tolerance of a lobe is relative', () => {
    // With an absolute tolerance, `10¹²·sin t/t` took 34,622 evaluations
    // and `sin t/t` 2,387.
    const count = (c: number) => {
      let n = 0;
      const r = integrateSemiInfiniteOscillatory((t) => {
        n += 1;
        return (c * Math.sin(t)) / t;
      }, 0)!;
      expect(Math.abs(r.estimate - (c * Math.PI) / 2)).toBeLessThanOrEqual(
        r.error
      );
      return n;
    };
    expect(count(1e12)).toBeLessThanOrEqual(1.1 * count(1));
  });
});

describe('an oscillatory integral whose lobes repeat a pattern', () => {
  // `sin at·cos bt = (sin((a + b)t) + sin((a − b)t))/2`, and
  // `∫₀^∞ sin kt/t^p dt = k^(p − 1)·π/(2·Γ(p)·sin(πp/2))`. The values are from
  // mpmath, and agree with the sums of single-frequency integrals.
  //
  // The lobes of `sin t·cos 6t` have the widths `π/12`, five times `π/6`,
  // and `π/12` again: the period of the widths is 7 lobes. Only the last
  // `3·m` widths were compared for a period `m`, so the run of five equal
  // widths gave the period 1, and the Levin value was not tried again with
  // the block of 14 lobes: the result was `NaN`.
  test.each([
    [
      'sin t·cos 6t/√t',
      (t: number) => (Math.sin(t) * Math.cos(6 * t)) / Math.sqrt(t),
      -0.043395452107162784,
    ],
    [
      'sin t·cos 10t/t^0.25',
      (t: number) => (Math.sin(t) * Math.cos(10 * t)) / t ** 0.25,
      -0.01522162351257732,
    ],
    [
      'sin 3t·cos t/t',
      (t: number) => (Math.sin(3 * t) * Math.cos(t)) / t,
      Math.PI / 2,
    ],
    [
      'sin t·cos 3t/√t',
      (t: number) => (Math.sin(t) * Math.cos(3 * t)) / Math.sqrt(t),
      -0.12978492839750394,
    ],
  ])('∫₀^∞ %s dt', (_name, f, exact) => {
    const r = integrateSemiInfiniteOscillatory(f, 0)!;
    expect(Number.isFinite(r.estimate)).toBe(true);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
  });
});

describe('a divergent oscillatory integral has no value', () => {
  // `sin t·(1 + sin t) = sin t + sin²t`, and `∫₁^∞ sin²t/t^p dt` diverges
  // for `p ≤ 1`. The sums of pairs of lobes have one sign and decrease as
  // `j^(−p)`: they have no sum, but their Levin value was finite
  // (`-0.14277 ± 0.000069` for `p = ½`). A pole of order 2 inside a lobe
  // (`sin t/(t − 5)²`) gave `-217023352.094 ± 0.0013`: the error of the
  // panels of that lobe was not reported.
  test.each([
    [
      'sin t·(1 + sin t)/√t',
      1,
      (t: number) => (Math.sin(t) * (1 + Math.sin(t))) / Math.sqrt(t),
    ],
    [
      'sin t·(1 + sin t)/t^0.9',
      1,
      (t: number) => (Math.sin(t) * (1 + Math.sin(t))) / t ** 0.9,
    ],
    ['sin t/(t − 5)²', 0, (t: number) => Math.sin(t) / (t - 5) ** 2],
    // A pole that is not integrable, inside a lobe and at the end of a
    // lobe: the parts of the lobe next to the pole diverge.
    [
      'sin t/|t − 5|^1.1',
      0,
      (t: number) => Math.sin(t) / Math.abs(t - 5) ** 1.1,
    ],
    ['sin t/(t − π)²', 0, (t: number) => Math.sin(t) / (t - Math.PI) ** 2],
    // Far from 0, the lobes must decrease less to be taken to decrease
    // (`lobesDecaying`), but lobes that do not decrease, or a divergent
    // part of one sign, still give no value.
    ['sin t', 100000, (t: number) => Math.sin(t)],
    [
      'sin t·(1 + sin t)/√t',
      100000,
      (t: number) => (Math.sin(t) * (1 + Math.sin(t))) / Math.sqrt(t),
    ],
  ])('∫ from a of %s (a = %d)', (_name, a, f) => {
    const r = integrateSemiInfiniteOscillatory(f, a);
    expect(r === null || !Number.isFinite(r.estimate)).toBe(true);
  });
});

describe('a singular corner that is not resolved', () => {
  test('reports an unresolved corner and covers the true error', () => {
    // ∫₀^0.01 dx/(x·(−ln x)·ln²(−ln x)) = 1/ln(ln 100) = 0.6548…. The shells
    // decrease too slowly for an extrapolation to be accepted. The
    // quadrature gives 0.5028 ± 0.223 (the error includes the missing
    // 0.152, from the tail of a power fitted to the shells; it was
    // 0.5028 ± 0.144), and Monte Carlo gave 0.3220 ± 0.0063 (52 standard
    // errors from the integral) in 2.4 s.
    const f = (x: number) =>
      1 / (x * -Math.log(x) * Math.log(-Math.log(x)) ** 2);
    const q = adaptiveQuadrature(f, 0, 0.01, { singularEndpoints: true });
    expect(q.converged).toBe(false);
    expect(q.singularCorner).toBe(true);
    expect(
      Math.abs(q.estimate - 1 / Math.log(Math.log(100)))
    ).toBeLessThanOrEqual(q.error);
  });

  test('a panel with no value inside the interval makes the error infinite', () => {
    // The panels inside `[3, 4]` have no value and the totals skip them.
    // The error of the other panels (0) was reported as the error, so a
    // caller kept the estimate as accurate.
    const r = adaptiveQuadrature(
      (y) => (y >= 3 && y <= 4 ? Infinity : 1),
      0,
      10
    );
    expect(r.converged).toBe(false);
    expect(r.error).toBe(Infinity);
    // When the values inside `[3, 4]` are `NaN`, not infinite, the loop
    // stops at the first bisection that gives two `NaN` children, and the
    // integral has no value (`nanRegion`).
    const n = adaptiveQuadrature((y) => (y >= 3 && y <= 4 ? NaN : 1), 0, 10);
    expect(n.converged).toBe(false);
    expect(n.estimate).toBeNaN();
    expect(n.nanRegion).toBe(true);
    // A non-finite value at an isolated point (the center of a starting
    // panel) is still bisected away.
    const p = adaptiveQuadrature(
      (y) => (y === 0.53125 ? NaN : Math.cos(y)),
      0,
      1
    );
    expect(p.converged).toBe(true);
    expect(Math.abs(p.estimate - Math.sin(1))).toBeLessThanOrEqual(1e-14);
  });
});

describe('shells that decrease as a power of the depth with an exponent below 1.5', () => {
  // The shells next to 0 are about `k^(−p)` at depth `k`. The Levin
  // u-transform needs `p ≥ 1.5` (`LEVIN_MIN_DECAY`), so these tails were
  // not extrapolated, and the reported error did not include them: the
  // results were `5.19 ± 0.79`, `4.04 ± 0.38`, `6.0 ± 2.0` and `6.9 ± 1.3`.
  test('a model whose tail is not accepted widens the error', () => {
    // `∫₀^½ dt/(t·(ln 1000 − ln t)^1.1) = (ln 2000)^(−0.1)/0.1`. The tail
    // of the model of the shells has an error above the error accepted for
    // an extrapolated result, so the Gauss–Kronrod result is kept, and its
    // error must include the missing tail. It was `2.99 ± 0.76`.
    const exact = Math.log(2000) ** -0.1 / 0.1;
    const r = adaptiveQuadrature(
      (t) => (Math.log(1000) - Math.log(t)) ** -1.1 / t,
      0,
      0.5,
      { singularEndpoints: true }
    );
    expect(r.divergent).toBe(false);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
  });

  test('shells that no model fits widen the error by the tail', () => {
    // `∫₀^½ ((−ln t)^(−1.1) + (−ln t)^(−1.6))/t dt = (ln 2)^(−0.1)/0.1 +
    // (ln 2)^(−0.6)/0.6`. No model of `shellTail` fits the shells of a sum
    // of two powers, and the error did not include the missing tail: the
    // result was `7.24 ± 0.39`.
    const exact = Math.LN2 ** -0.1 / 0.1 + Math.LN2 ** -0.6 / 0.6;
    const r = adaptiveQuadrature(
      (t) => ((-Math.log(t)) ** -1.1 + (-Math.log(t)) ** -1.6) / t,
      0,
      0.5,
      { singularEndpoints: true }
    );
    expect(r.divergent).toBe(false);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
  });

  test('a slow exponential decrease that the power fits is in the error', () => {
    // `∫₀^½ t^(10⁻⁸)/(t·(−ln t)^1.1) dt`. With `u = −ln t`, it is
    // `∫_(ln 2)^∞ e^(−a·u)·u^(−1.1) du` for `a = 10⁻⁸`, `8.6796499739674`
    // (Simpson sum after `u = ln 2·e^w`, checked against
    // `(ln 2)^(−0.1)/0.1` minus the reduction `a^0.1·∫ (1 − e^(−v))·v^(−1.1)
    // dv`). The power fits the shells, but the factor `t^(10⁻⁸)` reduces the
    // tail past the last shell from `5.18` to `3.49`. The result was
    // `10.3730 ± 0.0005`.
    const r = adaptiveQuadrature(
      (t) => (t ** 1e-8 * (-Math.log(t)) ** -1.1) / t,
      0,
      0.5,
      { singularEndpoints: true }
    );
    expect(r.divergent).toBe(false);
    expect(Math.abs(r.estimate - 8.6796499739674)).toBeLessThanOrEqual(r.error);
  });

  test.each([
    // The corner at 1 has fewer than 30 accurate shells, too few to accept
    // the tail of a model, but the tail of a power fitted to them is in the
    // error. The results were `3.396 ± 1.019` and `7.011 ± 2.966`.
    [
      '∫_(1/2)^1 (−ln(1 − t))^(−1.1)/(1 − t) dt',
      (t: number) => (-Math.log(1 - t)) ** -1.1 / (1 - t),
      0.5,
      Math.LN2 ** -0.1 / 0.1,
    ],
    [
      '∫₀¹ g(t) + g(1 − t) dt, g(t) = (−ln(t/2))^(−1.1)/t',
      (t: number) =>
        (-Math.log(t / 2)) ** -1.1 / t +
        (-Math.log((1 - t) / 2)) ** -1.1 / (1 - t),
      0,
      (2 * Math.LN2 ** -0.1) / 0.1,
    ],
    // Two singular corners: the error includes the corrections of both. It
    // was `6.608 ± 5.182` (the larger correction only).
    [
      '∫₀¹ (−ln(t/2))^(−1.1)/t + (−ln((1 − t)/2))^(−2)/(1 − t) dt',
      (t: number) =>
        (-Math.log(t / 2)) ** -1.1 / t +
        (-Math.log((1 - t) / 2)) ** -2 / (1 - t),
      0,
      Math.LN2 ** -0.1 / 0.1 + 1 / Math.LN2,
    ],
  ])('%s: the error covers the missing tails', (_name, f, lower, exact) => {
    const r = adaptiveQuadrature(f, lower, 1, { singularEndpoints: true });
    expect(r.divergent).toBe(false);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
  });

  test('the shells of a divergent integral have no accepted tail', () => {
    // The shells of `∫₀^½ dt/(t·(−ln t))` are `ln((k + 2)/(k + 1))`. A power
    // fits them with an exponent a little below `−1`, and its tail is finite
    // and large: the corner was `2.96e6 ± 1.54e7`, with `ok: true`.
    const shells = Array.from({ length: 1000 }, (_, k) =>
      Math.log((k + 2) / (k + 1))
    );
    const x = extrapolateCorner({
      shells,
      shellErrors: shells.map((v) => v * 1e-15),
      value: shells.reduce((a, b) => a + b, 0),
      error: 0,
      width: 0.5,
      endpoint: 0,
    });
    expect(x.ok).toBe(false);
  });
});

describe('a power singularity close to 1/x at a nonzero endpoint', () => {
  // CE-1072. Next to an endpoint `e ≠ 0` the deepest shells are only some
  // doubles wide, so their block ratios agree only to their rounding, and
  // the divergence test of the shells read `(1 − x)^(−0.99993)` as a pole.
  // The extrapolation of the shells now gives `w^(1 − p)/(1 − p)` on an
  // interval of width `w`.
  test.each([
    [0.99993, 0, 1, (x: number) => (1 - x) ** -0.99993],
    [0.9993, 0, 1, (x: number) => (1 - x) ** -0.9993],
    [0.99999, 0, 1, (x: number) => (1 - x) ** -0.99999],
    [0.9999, 0.25, 1, (x: number) => (x - 0.25) ** -0.9999],
    [0.9999, 3, 3.7, (x: number) => (3.7 - x) ** -0.9999],
    [0.999, 1000, 1000.5, (x: number) => (1000.5 - x) ** -0.999],
  ])('p = %s on [%s, %s]', (p, a, b, f) => {
    const r = adaptiveQuadrature(f, a, b, { singularEndpoints: true });
    const exact = (b - a) ** (1 - p) / (1 - p);
    expect(r.divergent).toBe(false);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
    expect(r.error).toBeLessThanOrEqual(1e-5 * exact);
  });

  // A pole, and a logarithmic factor whose block ratios rise toward 1, stay
  // divergences.
  test.each([
    ['1/(1 − x)', 0, 1, (x: number) => 1 / (1 - x)],
    ['1/(1 − x) − 10⁴', 0, 1, (x: number) => 1 / (1 - x) - 1e4],
    ['(1 − x)^(−1.00001)', 0, 1, (x: number) => (1 - x) ** -1.00001],
    ['1/(1000.5 − x)', 1000, 1000.5, (x: number) => 1 / (1000.5 - x)],
    [
      '1/((1 − x)·(−ln(1 − x))^0.01)',
      0,
      1,
      (x: number) => 1 / ((1 - x) * (-Math.log(1 - x)) ** 0.01),
    ],
  ])('%s on [%s, %s] diverges', (_name, a, b, f) => {
    const r = adaptiveQuadrature(f, a, b, { singularEndpoints: true });
    expect(r.divergent).toBe(true);
  });
});
