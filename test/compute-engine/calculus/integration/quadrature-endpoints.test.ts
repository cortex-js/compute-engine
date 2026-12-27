import assert from 'node:assert/strict';
import { ComputeEngine } from '../../../../src/compute-engine';
import {
  isFunction,
  isNumber,
} from '../../../../src/compute-engine/boxed-expression/type-guards';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { endpointCases as cases, noValueCases } from '../../fixtures/quadrature-endpoints';

const ce = new ComputeEngine();
const x = 'x';
const nightly = process.env.CE_NIGHTLY === '1';
let calls = 0;

cases.forEach((c, i) =>
  ce.declare(`Opaque${i}`, {
    signature: '(number) -> number',
    evaluate: ([v], { engine }) => {
      if (!isNumber(v)) return undefined;
      calls += 1;
      return engine.number(c.fn(v.re));
    },
  })
);

function integrandOf(i: number, compiled: boolean): unknown {
  return compiled ? cases[i].body : [`Opaque${i}`, x];
}

/** `.N()` of `Integrate`: the value and the reported error. */
function integrateN(
  i: number,
  compiled: boolean
): { value: number; error: number } {
  const c = cases[i];
  calls = 0;
  const r: Expression = ce
    .box([
      'Integrate',
      integrandOf(i, compiled),
      ['Limits', x, c.lower, c.upper],
    ] as any)
    .N();
  if (!isFunction(r, 'Measurement')) return { value: r.re, error: 0 };
  const [v, e] = r.ops;
  return { value: v.re, error: e.re };
}

function nIntegrate(i: number, compiled: boolean): number {
  const c = cases[i];
  calls = 0;
  return ce
    .box([
      'NIntegrate',
      ['Function', integrandOf(i, compiled), x],
      c.lower,
      c.upper,
    ] as any)
    .evaluate().re;
}

describe.each([
  ['compiled', true],
  ['interpreted', false],
])('a singular endpoint, %s integrand', (_label, compiled) => {
  cases.forEach((c, i) => {
    if (!nightly && !c.adapterSample) return;
    test(`.N(): ${c.name}`, () => {
      const r = integrateN(i, compiled);
      if (compiled && c.compiledMayBeNaN && Number.isNaN(r.value)) return;
      const trueError = Math.abs(r.value - c.exact);
      expect(trueError).toBeLessThanOrEqual(c.accuracy);
      // The reported error covers the true error.
      expect(trueError).toBeLessThanOrEqual(
        Math.max(r.error, 4 * Number.EPSILON * Math.abs(c.exact))
      );
      // An interpreted integrand stays within about 1e4 evaluations for
      // each part.
      if (!compiled) expect(calls).toBeLessThanOrEqual(c.maxCalls ?? 11000);
    });

    test(`NIntegrate: ${c.name}`, () => {
      const v = nIntegrate(i, compiled);
      if (compiled && c.compiledMayBeNaN && Number.isNaN(v)) return;
      expect(Math.abs(v - c.exact)).toBeLessThanOrEqual(c.accuracy);
    });
  });
});

describe('a divergent integral is still found', () => {
  // The extrapolation runs only after the divergence test of the shells: a
  // pole at an endpoint gives `+∞` (the sign comes from the pole check at
  // the bound), never a finite extrapolated value.
  test.each([
    ['∫₀¹ t⁻² dt', ['Power', x, -2], 0, 1],
    ['∫₀¹ dt/t', ['Divide', 1, x], 0, 1],
    ['∫₀^{π/2} tan t dt', ['Tan', x], 0, ['Divide', 'Pi', 2]],
  ])('%s is +∞', (_name, body, lower, upper) => {
    const r = ce
      .box(['Integrate', body, ['Limits', x, lower, upper]] as any)
      .N();
    expect(r.isInfinity).toBe(true);
    expect(r.isPositive).toBe(true);
  });

  test('∫₁^∞ dt/t has no finite value', () => {
    const r = ce
      .box([
        'Integrate',
        ['Divide', 1, x],
        ['Limits', x, 1, 'PositiveInfinity'],
      ] as any)
      .N();
    expect(Number.isFinite(r.re)).toBe(false);
  });

  test('∫₀¹ dt/(1 − t), a pole at a nonzero bound, has no finite value', () => {
    // The shells next to 1 do not shrink: the integral is reported
    // divergent, not extrapolated.
    const r = ce
      .box([
        'Integrate',
        ['Divide', 1, ['Subtract', 1, x]],
        ['Limits', x, 0, 1],
      ] as any)
      .N();
    expect(Number.isFinite(r.re)).toBe(false);
  });
});

describe('a power singularity close to 1/x at a nonzero bound', () => {
  // CE-1072: the result was `+∞`. The exact value is `1/(1 − 0.99993)`.
  test('∫₀¹ (1 − t)^(−0.99993) dt', () => {
    const r = ce.parse('\\int_0^1 (1-x)^{-0.99993}\\,dx').N();
    assert(isFunction(r, 'Measurement'));
    const exact = 1 / (1 - 0.99993);
    expect(Math.abs(r.op1.re - exact)).toBeLessThanOrEqual(r.op2.re);
    expect(r.op2.re).toBeLessThanOrEqual(1e-6 * exact);
  });
});

describe('an iterated integral with a singular endpoint', () => {
  // The value and the reported error of `.N()` of an iterated integral.
  const iterated = (body: unknown, ...limits: unknown[][]) => {
    const r: Expression = ce
      .box(['Integrate', body, ...limits.map((l) => ['Limits', ...l])] as any)
      .N();
    if (!isFunction(r, 'Measurement')) return { value: r.re, error: 0 };
    const [v, e] = r.ops;
    return { value: v.re, error: e.re };
  };

  // The nodes of the level with the singularity are packed next to the
  // bound, where the inner values and their errors are huge. The error of
  // the inner levels was averaged over the nodes and multiplied by the
  // range, which gave `0 ± 1.3e+289` for an integral of 2000.
  const nestedCases = [
    ['∫₀² ∫₀¹ y^(−0.999) dy dx = 2000', ['Power', 'y', -0.999], 2000, 1e-6],
    ['∫₀² ∫₀¹ y^(−½) dy dx = 4', ['Power', 'y', -0.5], 4, 1e-9],
    [
      '∫₀² ∫₀¹ −y^(−0.999) dy dx = −2000',
      ['Negate', ['Power', 'y', -0.999]],
      -2000,
      1e-6,
    ],
  ] as const;
  // The full grid also checks that negating the integrand negates the value.
  test.each(nightly ? nestedCases : nestedCases.slice(0, 2))(
    '%s',
    (_name, body, exact, accuracy) => {
      for (const limits of [
        [
          ['y', 0, 1],
          ['x', 0, 2],
        ],
        [
          ['x', 0, 2],
          ['y', 0, 1],
        ],
      ]) {
        const r = iterated(body, ...limits);
        const trueError = Math.abs(r.value - exact);
        expect(trueError).toBeLessThanOrEqual(accuracy);
        expect(trueError).toBeLessThanOrEqual(Math.max(r.error, 1e-12));
        expect(r.error).toBeLessThanOrEqual(accuracy);
      }
    }
  );

  test('∫₀⁶ ∫₀¹ sin(x)·y^(−½) dy dx = 2·(1 − cos 6)', () => {
    const r = iterated(
      ['Multiply', ['Sin', 'x'], ['Power', 'y', -0.5]],
      ['y', 0, 1],
      ['x', 0, 6]
    );
    expect(Math.abs(r.value - 2 * (1 - Math.cos(6)))).toBeLessThanOrEqual(
      1e-10
    );
    expect(r.error).toBeLessThanOrEqual(1e-9);
  });

  test('a level that does not converge reports at least the Monte-Carlo error', () => {
    // ∫₀¹ sin(1/y) dy = sin 1 − Ci(1) does not converge in the panel budget
    // of a nested level, and its result is kept. Its error is at least
    // `|estimate|/√1e4`, the standard error of the 1e4-sample Monte-Carlo
    // estimate it replaces, as for a one-limit integral. Ci(1) =
    // 0.337403922900968.
    const exact = 2 * (Math.sin(1) - 0.337403922900968);
    for (const limits of [
      [
        ['y', 0, 1],
        ['x', 0, 2],
      ],
      [
        ['x', 0, 2],
        ['y', 0, 1],
      ],
    ]) {
      const r = iterated(['Sin', ['Divide', 1, 'y']], ...limits);
      expect(Math.abs(r.value - exact)).toBeLessThanOrEqual(1e-5);
      expect(r.error).toBeGreaterThanOrEqual(0.01 * Math.abs(exact) * 0.999);
    }
  });

  test('a smooth iterated integral is unchanged', () => {
    const r = iterated(
      ['Add', ['Square', 'x'], ['Square', 'y']],
      ['x', 0, 2],
      ['y', 1, 3]
    );
    expect(Math.abs(r.value - 68 / 3)).toBeLessThanOrEqual(1e-12);
    expect(r.error).toBeLessThanOrEqual(1e-12);
    const p = iterated(['Multiply', 'x', 'y'], ['x', 0, 2], ['y', 1, 3]);
    expect(Math.abs(p.value - 8)).toBeLessThanOrEqual(1e-12);
  });

  test('a divergent inner level is +∞', () => {
    const r = ce
      .box([
        'Integrate',
        ['Power', 'y', -2],
        ['Limits', 'y', 0, 1],
        ['Limits', 'x', 0, 2],
      ] as any)
      .N();
    expect(r.toString()).toBe('+oo');
  });
});

describe('integrals with no value skip sampling', () => {
  const cases = nightly ? noValueCases : noValueCases.slice(0, 1);
  cases.forEach(([, fn], i) =>
    ce.declare(`NoValue${i}`, {
      signature: '(number) -> number',
      evaluate: ([v], { engine }) =>
        isNumber(v) ? engine.number(fn(v.re)) : undefined,
    })
  );

  // The shells oscillate without shrinking: the quadrature reports that the
  // integral has no value, and `.N()` and `NIntegrate` give `NaN`, with no
  // sign. The Monte-Carlo fallback gave values such as `−1.995 ± 0.037`.
  test.each(cases.map((c, i) => [...c, i] as const))(
    '%s: .N() and NIntegrate have no finite value',
    (_name, _fn, body, lower, upper, i) => {
      for (const integrand of [body, [`NoValue${i}`, x]]) {
        const r = ce
          .box(['Integrate', integrand, ['Limits', x, lower, upper]] as any)
          .N();
        expect(Number.isFinite(r.re)).toBe(false);
        const v = ce
          .box(['NIntegrate', ['Function', integrand, x], lower, upper] as any)
          .evaluate().re;
        expect(Number.isFinite(v)).toBe(false);
      }
    }
  );
});

describe('endpoint and lobe routing', () => {
  test('.N() of ∫₀¹ cos(ln t)/t^0.999 dt', () => {
    const r = ce.parse('\\int_0^1 \\frac{\\cos(\\ln t)}{t^{0.999}} dt').N();
    expect(Math.abs(r.re - 0.001 / (1 + 1e-6))).toBeLessThan(1e-8);
  });

  test('a pole at a bound of large magnitude has no finite value', () => {
    // Next to 10⁶, the corner panel reaches the spacing of the doubles after
    // 29 bisections, too few for the block ratio of the shells: the
    // quadrature gave `22.7 ± 0.58`.
    const body = ['Divide', 1, ['Subtract', x, 1e6]];
    const r = ce
      .box(['Integrate', body, ['Limits', x, 1e6, 1e6 + 1]] as any)
      .N();
    expect(Number.isFinite(r.re)).toBe(false);
    const v = ce
      .box(['NIntegrate', ['Function', body, x], 1e6, 1e6 + 1] as any)
      .evaluate().re;
    expect(Number.isFinite(v)).toBe(false);
  });

  test('a convergent singularity at a bound of large magnitude is finite', () => {
    // ∫ (x − 10⁶)^(−½) dx = 2 on [10⁶, 10⁶ + 1].
    const r = ce
      .box([
        'Integrate',
        ['Power', ['Subtract', x, 1e6], -0.5],
        ['Limits', x, 1e6, 1e6 + 1],
      ] as any)
      .N();
    const value = isFunction(r, 'Measurement') ? r.ops[0].re : r.re;
    expect(Math.abs(value - 2)).toBeLessThan(1e-3);
  });

  test('.N() of the parsed integral', () => {
    const v = ce
      .parse('\\int_0^\\infty \\frac{\\sin t}{\\sqrt{|t-5|}}\\,dt')
      .N();
    expect(Math.abs(v.re - -1.9671167915329387)).toBeLessThan(1e-9);
  });
});

describe('Measurement error includes quadrature rounding', () => {
  const exact = 0.14251419793571091570872;
  test('Integrate(…).N()', () => {
    const r = ce.parse('\\int_1^2 \\frac{\\ln^3 t}{t-1}\\,dt').N();
    assert(isFunction(r, 'Measurement'));
    const [v, e] = r.ops;
    expect(e.re).toBeGreaterThanOrEqual(Number.EPSILON * v.re);
    expect(Math.abs(v.re - exact)).toBeLessThanOrEqual(e.re);
  });
  test('the error of an odd integral includes the rounding near zero', () => {
    const v = ce.parse('\\int_{-30}^{30} x^3\\,dx').N();
    const [value, error] =
      isFunction(v, 'Measurement')
        ? [v.ops[0].re, v.ops[1].re]
        : [v.re, 0];
    expect(Math.abs(value)).toBeLessThanOrEqual(error);
    expect(error).toBeLessThan(1e-8);
  });
});

test('Integrate keeps the unresolved corner estimate and covers the missing tail', () => {
  const exact = 1 / Math.log(Math.log(100));
  const r = ce
    .parse('\\int_0^{0.01} \\frac{1}{x(-\\ln x)(\\ln(-\\ln x))^2} dx')
    .N();
  assert(isFunction(r, 'Measurement'));
  const [v, e] = r.ops;
  // Sampling gave roughly 0.322 for this integral, well outside the
  // preserved quadrature estimate.
  expect(Math.abs(v.re - 0.5027844358121724)).toBeLessThanOrEqual(1e-6);
  expect(Math.abs(v.re - exact)).toBeLessThanOrEqual(e.re);
  expect(e.re).toBeGreaterThanOrEqual(0.2568410441142719 * 0.999);
});

describe('Measurement covers a slowly decaying endpoint tail', () => {
  const tails = [
    ['\\int_0^{1/2} \\frac{dt}{t(-\\ln t)^{1.1}}', Math.LN2 ** -0.1 / 0.1],
    ['\\int_0^{1/2} \\frac{dt}{t(-\\ln t)^{1.2}}', Math.LN2 ** -0.2 / 0.2],
    ['\\int_0^{1/2} \\frac{dt}{t(-\\ln t)^{1.05}}', Math.LN2 ** -0.05 / 0.05],
    // `E₁(0.0001·ln 2)`.
    ['\\int_0^{1/2} \\frac{-t^{0.0001}}{t\\ln t}\\,dt', 8.999706941173255],
    // A control: the Levin u-transform finds this one.
    ['\\int_0^{1/2} \\frac{dt}{t(-\\ln t)^{2}}', 1 / Math.LN2],
  ] as const;
  test.each(nightly ? tails : [tails[0], tails[3]])('%s', (latex, exact) => {
    const r = ce.parse(latex).N();
    assert(isFunction(r, 'Measurement'));
    const [v, e] = r.ops;
    expect(Math.abs(v.re - exact)).toBeLessThanOrEqual(e.re);
    expect(e.re).toBeLessThanOrEqual(1e-3 * exact);
  });
});

test('the Mehler–Dirichlet integral has a finite error that covers the true error', () => {
  const ce = new ComputeEngine();
  const f = [
    'Function',
    [
      'Multiply',
      [
        'Divide',
        1,
        [
          'Sqrt',
          ['Add', ['Cos', 't'], ['Negate', ['Cos', ['Rational', 1, 2]]]],
        ],
      ],
      ['Cos', ['Multiply', ['Rational', 1, 2], 't']],
    ],
    't',
  ] as const;
  const result = ce
    .box(['N', ['Integrate', f, ['Limits', 't', 0, ['Rational', 1, 2]]]])
    .evaluate();
  assert(isFunction(result, 'Measurement'));
  const value = result.op1.re;
  const error = result.op2.re;
  // The quadrature does not converge here (its error is about `1.2e-7`),
  // so the engine reports at least the standard error of the Monte-Carlo
  // estimate it replaces, `|estimate|/√10⁷ ≈ 7e-4` (`integrateRealPart`,
  // `library/integrand-quadrature.ts`). Only a finite error that covers the true error
  // is checked.
  expect(Number.isFinite(error)).toBe(true);
  expect(Math.abs(value - Math.PI / Math.SQRT2)).toBeLessThanOrEqual(error);
});
