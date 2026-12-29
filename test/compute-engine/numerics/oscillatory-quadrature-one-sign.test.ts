import { ComputeEngine, isFunction } from '../../../src/compute-engine.js';
import { compile } from '../../../src/compute-engine/compilation/compile-expression.js';
import {
  integrateOneSignOscillatory,
  quadratureWithTailPeaks,
} from '../../../src/compute-engine/numerics/oscillatory-quadrature.js';
import { besselJ } from '../../../src/compute-engine/numerics/special-functions.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';

//
// An integral over an infinite interval of an integrand that oscillates and
// does not change sign (CE-3919). It has no lobes between zeros, and the
// adaptive quadrature does not converge on its tail. The lobes are taken
// between its local minima (`integrateOneSignOscillatory`).
//

type Fn = (t: number) => number;
const { sin, cos, exp, abs, sqrt, PI, SQRT2 } = Math;

function integrate(
  f: Fn,
  a: number,
  b: number,
  options?: { maxIntervals?: number }
) {
  const whole = quadratureWithTailPeaks(f, a, b, {
    singularEndpoints: true,
    ...options,
  });
  const result = integrateOneSignOscillatory(
    f,
    a,
    b,
    whole,
    undefined,
    options
  );
  return { whole, result };
}

const airy: Fn = (t) => (2 * besselJ(1, abs(t)) ** 2) / abs(t);
const bump =
  (center: number, height: number): Fn =>
  (t) =>
    airy(t) + height * exp(-((t - center) ** 2));

describe('CE-3919: an oscillating integrand of one sign', () => {
  // `∫₀^∞ Jₙ(t)²/t dt = 1/(2n)`; the integral of `J₁(t)²·t^(−λ)` is the
  // Weber–Schafheitlin integral, a quotient of Gamma functions.
  test.each([
    ['2·J₁(t)²/t', airy, 0, Infinity, 1],
    ['−2·J₁(t)²/t', (t) => -airy(t), 0, Infinity, -1],
    ['reversed bounds', airy, Infinity, 0, -1],
    ['(−∞, 0]', airy, -Infinity, 0, 1],
    ['(−∞, ∞)', airy, -Infinity, Infinity, 2],
    ['(∞, −∞)', airy, Infinity, -Infinity, -2],
    ['a small scale', (t) => 1e-9 * airy(t), 0, Infinity, 1e-9],
    ['J₁₂(t)²/t', (t) => besselJ(12, t) ** 2 / t, 0, Infinity, 1 / 24],
    ['a high frequency', (t) => airy(20 * t) * 20, 0, Infinity, 1],
    ['a low frequency', (t) => airy(t / 50) / 50, 0, Infinity, 1],
    ['sin⁴t/t²', (t) => sin(t) ** 4 / t ** 2, 0, Infinity, PI / 4],
    // Several minima in each period
    [
      '(sin 3t·sin t/t)²',
      (t) => ((sin(3 * t) * sin(t)) / t) ** 2,
      0,
      Infinity,
      PI / 4,
    ],
    // The minima are not zeros
    [
      '(2 + cos t)/t²',
      (t) => (2 + cos(t)) / t ** 2,
      1,
      Infinity,
      1.9155890494404261,
    ],
    // A half that does not oscillate
    ['eᵗ for t < 0', (t) => (t < 0 ? exp(t) : airy(t)), -Infinity, Infinity, 2],
    // The adaptive quadrature gives no bound for its error
    [
      'sin²t/(1 + t²) from −50',
      (t) => sin(t) ** 2 / (1 + t * t),
      -50,
      Infinity,
      1.348265801250548,
    ],
    // A peak inside the lobes
    ['a peak at 60', bump(60, 1), 0, Infinity, 1 + sqrt(PI)],
  ] as [string, Fn, number, number, number][])('%s', (_, f, a, b, expected) => {
    const { result } = integrate(f, a, b);
    expect(result).not.toBeNull();
    const difference = abs(result!.estimate - expected);
    expect(difference).toBeLessThan(1e-11 * abs(expected));
    expect(difference).toBeLessThanOrEqual(result!.error);
    expect(result!.error).toBeLessThan(1e-9 * abs(expected));
  });

  // Compare evaluation counts, not elapsed time. The adaptive pass is
  // part of the total cost even when the extrapolation declines.
  test.each([
    ['Bessel', airy, 1],
    ['fast Bessel', (x) => 20 * airy(20 * x), 1],
    ['sinc squared', (x) => (sin(x) / x) ** 2, PI / 2],
    [
      'nonzero minima',
      (x) => (2 + cos(x)) / (1 + x * x),
      PI * (1 + exp(-1) / 2),
    ],
    ['peak at 2000', bump(2000, 4e-6), 1 + 4e-6 * sqrt(PI)],
  ] as [string, Fn, number][])(
    'evaluation cost and error of %s',
    (name, f, expected) => {
      let total = 0;
      const sample = (x: number) => {
        total++;
        return f(x);
      };
      const whole = quadratureWithTailPeaks(sample, 0, Infinity, {
        singularEndpoints: true,
      });
      const adaptive = total;
      const lobes = integrateOneSignOscillatory(sample, 0, Infinity, whole);
      const result = lobes ?? whole;
      const difference = abs(result.estimate - expected);
      if (process.env.CE_NUMERIC_REPORT)
        process.stdout.write(
          JSON.stringify({
            name,
            adaptive,
            total,
            ratio: total / adaptive,
            extrapolated: !!lobes,
            before: abs(whole.estimate - expected),
            difference,
            error: result.error,
          }) + '\n'
        );
      expect(difference).toBeLessThanOrEqual(result.error);
      // The original pass plus the lobes cost about 2.4 adaptive passes.
      expect(total).toBeLessThan(2.6 * adaptive);
      if (name === 'peak at 2000') expect(lobes).toBeNull();
      else {
        expect(lobes).not.toBeNull();
        expect(difference).toBeLessThan(1e-10);
      }
    }
  );

  test('an expensive integrand uses fewer lobes', () => {
    let calls = 0;
    const f: Fn = (t) => {
      calls += 1;
      return airy(t);
    };
    const { result } = integrate(f, 0, Infinity, { maxIntervals: 330 });
    expect(abs(result!.estimate - 1)).toBeLessThan(1e-10);
    expect(calls).toBeLessThan(40_000);
  });

  // The lobes of a fast oscillation end where the envelope is not yet a series
  // in `1/t`, and the widths of a slow beat are almost equal. A value is
  // optional, but not a value with an error that is too small.
  const line4 = (w: number) =>
    (PI / (2 * SQRT2)) * exp(-w / SQRT2) * (cos(w / SQRT2) + sin(w / SQRT2));
  test.each([
    ...[50, 100, 285, 300].flatMap((w) => [
      [
        `(2 + cos ${w}t)/(1 + t⁴)`,
        (t: number) => (2 + cos(w * t)) / (1 + t ** 4),
        2 * line4(0) + line4(w),
      ],
      [
        `sin²(${w}t)/(1 + t²)`,
        (t: number) => sin(w * t) ** 2 / (1 + t * t),
        (PI / 4) * (1 - exp(-2 * w)),
      ],
    ]),
    [
      '1/((2 + cos 285t)·(1 + t⁴))',
      (t: number) => 1 / ((2 + cos(285 * t)) * (1 + t ** 4)),
      line4(0) / sqrt(3),
    ],
    ...[1.00025, 1.0004, 1.0007].map((w) => [
      `(2 + cos t + ½·cos ${w}t)/(1 + t²)`,
      (t: number) => (2 + cos(t) + 0.5 * cos(w * t)) / (1 + t * t),
      (PI / 2) * (2 + exp(-1) + 0.5 * exp(-w)),
    ]),
  ] as [string, Fn, number][])('the error of %s', (_, f, expected) => {
    for (const options of [undefined, { maxIntervals: 330 }]) {
      const { whole, result } = integrate(f, 0, Infinity, options);
      if (result === null) continue;
      const difference = abs(result.estimate - expected);
      expect(difference).toBeLessThanOrEqual(result.error);
      expect(difference).toBeLessThan(abs(whole.estimate - expected));
    }
  });

  test('an integrand with a jump in each lobe stops at the limit', () => {
    let calls = 0;
    const f: Fn = (t) => {
      calls += 1;
      return (1 + t - Math.floor(t)) / (1 + t * t);
    };
    const { result } = integrate(f, 0, Infinity, { maxIntervals: 330 });
    expect(result).toBeNull();
    expect(calls).toBeLessThan(60_000);
  });

  // The result of the adaptive quadrature is kept.
  test.each([
    // The integral diverges
    ['J₀(t)²', (t) => besselJ(0, t) ** 2, 0],
    ['sin²t/√t', (t) => sin(t) ** 2 / sqrt(t), 1],
    // The minima have no period
    ['sin²(t²)/t²', (t) => sin(t * t) ** 2 / t ** 2, 0],
    [
      '(sin²t + sin²(√2·t))/t²',
      (t) => (sin(t) ** 2 + sin(SQRT2 * t) ** 2) / t ** 2,
      0,
    ],
    // The lobes do not reach the peak
    ['a peak at 2000', bump(2000, 1), 0],
    ['a small peak at 2000', bump(2000, 1e-5), 0],
    // Within a tenth of the adaptive error, but outside the extrapolated error.
    ['a smaller peak at 2000', bump(2000, 4e-6), 0],
    ['a peak at 1800', bump(1800, 5e-7), 0],
    ['a distant peak', bump(5000, 4e-6), 0],
    // No oscillation
    ['1/(1 + t²)', (t) => 1 / (1 + t * t), 0],
  ] as [string, Fn, number][])('no value for %s', (_, f, a) => {
    expect(integrate(f, a, Infinity).result).toBeNull();
  });

  test('no value over a finite interval', () => {
    expect(integrate(airy, 0, 50).result).toBeNull();
  });
});

describe('CE-3919: the operators', () => {
  const ce = new ComputeEngine();

  // About 10 s: the inner integral is computed at each node of the outer one.
  const nightlyTest = process.env.CE_NIGHTLY === '1' ? test : test.skip;
  nightlyTest('a nested compiled integral keeps its value', () => {
    // The lobes of the inner integral, which give no value here, do not use
    // up the evaluation budget of the nested integrals.
    const f = compile(
      ce.box([
        'Integrate',
        [
          'Function',
          [
            'Integrate',
            [
              'Function',
              [
                'Divide',
                ['Add', 1, ['Fract', 't']],
                ['Add', 'y', ['Power', 't', 2]],
              ],
              't',
            ],
            ['Limits', 't', 0, 'PositiveInfinity'],
          ],
          'y',
        ],
        ['Limits', 'y', 'p', 2],
      ])
    ) as any;
    expect(f.success).toBe(true);
    expect(f.run({ p: 1 })).toBeCloseTo(1.89237, 4);
  });

  // The inner integral does not depend on `t`: the formula has its value.
  test('an inner integral that is a number', () => {
    const v = ce
      .box([
        'Integrate',
        [
          'Function',
          [
            'Multiply',
            ['Divide', ['Power', ['BesselJ', 1, 't'], 2], 't'],
            [
              'NIntegrate',
              ['Function', ['Exp', ['Negate', ['Power', 's', 2]]], 's'],
              0,
              1,
            ],
          ],
          't',
        ],
        ['Limits', 't', 0, 'PositiveInfinity'],
      ])
      .N();
    if (!isFunction(v, 'Measurement')) throw new Error(v.toString());
    expect(Math.abs(v.op1.re - 0.746824132812427 / 2)).toBeLessThan(v.op2.re);
  });

  test('the error of an inner integral that depends on the variable stays in the error', () => {
    const v = ce
      .box([
        'Integrate',
        [
          'Function',
          [
            'Multiply',
            ['Divide', ['Power', ['BesselJ', 1, 't'], 2], 't'],
            [
              'NIntegrate',
              [
                'Function',
                [
                  'Exp',
                  [
                    'Negate',
                    ['Add', ['Power', 's', 2], ['Exp', ['Negate', 't']]],
                  ],
                ],
                's',
              ],
              0,
              1,
            ],
          ],
          't',
        ],
        ['Limits', 't', 0, 'PositiveInfinity'],
      ])
      .N();
    if (!isFunction(v, 'Measurement')) throw new Error(v.toString());
    expect(v.op2.re).toBeGreaterThan(1e-7);
  });

  test('the error covers a small peak beyond the last lobe', () => {
    const v = ce
      .box([
        'Integrate',
        [
          'Function',
          [
            'Add',
            ['Divide', ['Multiply', 2, ['Power', ['BesselJ', 1, 't'], 2]], 't'],
            [
              'Multiply',
              4e-6,
              ['Exp', ['Negate', ['Power', ['Subtract', 't', 2000], 2]]],
            ],
          ],
          't',
        ],
        ['Limits', 't', 0, 'PositiveInfinity'],
      ])
      .N();
    if (!isFunction(v, 'Measurement')) throw new Error(v.toString());
    expect(abs(v.op1.re - (1 + 4e-6 * sqrt(PI)))).toBeLessThanOrEqual(v.op2.re);
  });

  test('the witness', () => {
    const r = executeEpsil(
      ce,
      'nIntegrate(t => 2 * besselJ(1, t)^2 / t, 0, ∞)'
    );
    expect(r.diagnostics).toEqual([]);
    // It was 1.0000006319064294.
    expect(abs(r.value.re - 1)).toBeLessThan(1e-12);
  });

  test('N() of Integrate reports a small error', () => {
    const v = ce
      .box([
        'Integrate',
        [
          'Function',
          ['Divide', ['Multiply', 2, ['Power', ['BesselJ', 1, 't'], 2]], 't'],
          't',
        ],
        ['Limits', 't', 0, 'PositiveInfinity'],
      ])
      .N();
    const value = isFunction(v, 'Measurement') ? v.op1 : v;
    expect(abs(value.re - 1)).toBeLessThan(1e-12);
    if (isFunction(v, 'Measurement')) expect(v.op2.re).toBeLessThan(1e-10);
  });

  test.each([
    ['0', 0, 'PositiveInfinity', 1],
    ['reversed', 'PositiveInfinity', 0, -1],
  ] as const)('the compiled integral, %s', (_, lo, hi, sign) => {
    // A parameter keeps the integral from being folded to a constant.
    const f = compile(
      ce.box([
        'Integrate',
        [
          'Function',
          ['Divide', ['Multiply', 'a', ['Power', ['BesselJ', 1, 't'], 2]], 't'],
          't',
        ],
        ['Limits', 't', lo, hi],
      ])
    ) as any;
    expect(f.success).toBe(true);
    expect(abs(f.run({ a: 2 }) - sign)).toBeLessThan(1e-12);
  });
});
