import assert from 'node:assert/strict';
import { ComputeEngine } from '../../../../src/compute-engine';
import { adaptiveQuadrature } from '../../../../src/compute-engine/numerics/gauss-kronrod';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

test('compiled Integrate finds a narrow peak with a variable bound (CE-1312)', () => {
  const ce = new ComputeEngine();
  const result = compile(
    ce.box([
      'Integrate',
      ['Multiply', ['Power', 'x', 25], ['Exp', ['Negate', 'x']]],
      ['Limits', 'x', 0, 'y'],
    ])
  );

  expect(result.success).toBe(true);
  assert(result.run);
  const expected = 1.5511210043330986e25; // 25!
  for (const y of [1e4, 1e7]) {
    const value = result.run({ y });
    assert(typeof value === 'number');
    expect(Math.abs(value - expected)).toBeLessThan(1e-9 * expected);
  }
});

const ce = new ComputeEngine();
const x = 'x';

describe('a compiled semi-infinite oscillatory integral', () => {
  // `_SYS.integrate` integrates a semi-infinite oscillatory integrand lobe by
  // lobe, as the interpreter does. The integrand has a parameter, so the
  // integral is not folded at compile time. It gave `NaN` for
  // `∫₀^∞ sin x/√x dx` and `2.5237` for `∫₀^∞ sin x/x^1.5 dx`.
  const run = (lower: unknown, upper: unknown, p: number) => {
    const r = compile(
      ce.box([
        'Integrate',
        ['Divide', ['Sin', x], ['Power', x, 'p']],
        ['Limits', x, lower, upper],
      ] as any)
    );
    expect(r.success).toBe(true);
    return r.run!({ p }) as number;
  };
  test.each([
    [0, 'PositiveInfinity', 1.5, Math.sqrt(2 * Math.PI)],
    [0, 'PositiveInfinity', 0.5, Math.sqrt(Math.PI / 2)],
    [0, 'PositiveInfinity', 1, Math.PI / 2],
    ['NegativeInfinity', 0, 1, Math.PI / 2],
    ['PositiveInfinity', 0, 1.5, -Math.sqrt(2 * Math.PI)],
  ])('∫ from %s to %s of sin x/x^%d', (lower, upper, p, exact) => {
    expect(Math.abs(run(lower, upper, p) - exact)).toBeLessThan(1e-9);
  });

  test('a narrow peak at a bound', () => {
    const r = compile(
      ce.box([
        'Integrate',
        ['Divide', 1, ['Add', 'c', ['Power', x, 2]]],
        ['Limits', x, 0, 1],
      ] as any)
    );
    expect(r.success).toBe(true);
    const v = r.run!({ c: 1e-12 }) as number;
    expect(Math.abs(v - 1e6 * Math.atan(1e6))).toBeLessThan(1e-6);
  });
});

describe('a compiled semi-infinite integral of a product of sines and cosines (CE-2670)', () => {
  // The lobes of `sin x·cos(√2·x)` have no period, so the runtime integrates
  // each frequency on its own, as the interpreter does. It gave `NaN`. The
  // exact value: `sin x·cos(b·x) = ½(sin((1 + b)x) + sin((1 − b)x))` and
  // `∫₀^∞ sin(ωx)/x^p dx = sign(ω)·|ω|^(p−1)·Γ(1 − p)·cos(pπ/2)`.
  const run = (lower: unknown, upper: unknown, p: number) => {
    const r = compile(
      ce.box([
        'Integrate',
        [
          'Divide',
          ['Multiply', ['Sin', x], ['Cos', ['Multiply', ['Sqrt', 2], x]]],
          ['Power', x, 'p'],
        ],
        ['Limits', x, lower, upper],
      ] as any)
    );
    expect(r.success).toBe(true);
    // The runtime reads the engine's live draw for its Monte-Carlo fallback.
    expect(r.shippable).toBe(false);
    return r.run!({ p }) as number;
  };
  const b = Math.SQRT2;
  const halfRoot =
    0.5 *
    (Math.sqrt(Math.PI / (2 * (1 + b))) - Math.sqrt(Math.PI / (2 * (b - 1))));
  test.each([
    [0, 'PositiveInfinity', 1, 0],
    [0, 'PositiveInfinity', 0.5, halfRoot],
    ['PositiveInfinity', 0, 0.5, -halfRoot],
    ['NegativeInfinity', 0, 1, 0],
  ])('∫ from %s to %s of sin x·cos(√2·x)/x^%d', (lower, upper, p, exact) => {
    expect(Math.abs(run(lower, upper, p) - exact)).toBeLessThan(1e-9);
  });

  test('a square of a sine, from 1', () => {
    const r = compile(
      ce.parse('\\int_1^\\infty \\frac{\\sin^2 t \\cos(\\sqrt2 t)}{t} dt')
    );
    expect(r.success).toBe(true);
    // The interpreter's value, `-0.2445006849675 ± 6e-12`.
    expect(Math.abs((r.run!({}) as number) + 0.2445006849675)).toBeLessThan(
      1e-10
    );
  });
});

describe('a compiled product of sines and cosines whose frequencies read inputs (CE-2912)', () => {
  // The code computes the frequencies when it runs: with an input `a`,
  // `∫₀^∞ sin t·cos(a·t)/t dt` was `NaN` for `a = √2`. The exact value is
  // `π/4·(sign(1 + a) + sign(1 − a))`.
  test.each([
    [Math.SQRT2, 0],
    [2, 0],
    [0.5, Math.PI / 2],
  ])('∫₀^∞ sin t·cos(a·t)/t dt with a = %d', (a, exact) => {
    const r = compile(
      ce.parse('\\int_0^\\infty \\frac{\\sin t \\cos(a t)}{t} dt')
    );
    expect(r.success).toBe(true);
    expect(Math.abs((r.run!({ a }) as number) - exact)).toBeLessThan(1e-9);
  });

  test('a frequency and a phase of inputs', () => {
    // `∫₀^∞ sin(b·t)·cos(a·t + c)/t dt = ½·sin c·ln(|a − b|/(a + b))` for
    // `a > b > 0`.
    const r = compile(
      ce.parse('\\int_0^\\infty \\frac{\\sin(b t) \\cos(a t + c)}{t} dt')
    );
    expect(r.success).toBe(true);
    const [a, b, c] = [Math.SQRT2, Math.PI / 3, 0.3];
    const exact = 0.5 * Math.sin(c) * Math.log((a - b) / (a + b));
    expect(Math.abs((r.run!({ a, b, c }) as number) - exact)).toBeLessThan(
      1e-9
    );
  });

  test('a frequency that reads the index of a sum', () => {
    const engine = new ComputeEngine();
    engine.declare('n', 'integer');
    const r = compile(
      engine.parse(
        '\\sum_{k=1}^{n} \\int_0^\\infty \\frac{\\sin t \\cos(\\frac{k}{\\sqrt2} t)}{t} dt'
      )
    );
    expect(r.success).toBe(true);
    // `k/√2` is `0.71` (`π/2`), then `1.41` (0).
    expect(Math.abs((r.run!({ n: 2 }) as number) - Math.PI / 2)).toBeLessThan(
      1e-9
    );
  });
});

describe('a compiled integrand that reads a name of `vars` (CE-2922)', () => {
  // A plot host maps a slider to a name of `vars`. Its read gives the same
  // value at each sample: it is not an effect of the integrand, which
  // declined as "an integrand with an effect".
  const engine = new ComputeEngine();
  engine.declare('a', 'real');
  engine.assign('a', Math.SQRT2);
  const options = { vars: { a: '_.a' }, fallback: false } as const;

  test('∫₀¹ cos(a·t) dt', () => {
    const r = compile(engine.parse('\\int_0^1 \\cos(a t)\\,dt'), options);
    expect(r.success).toBe(true);
    for (const a of [Math.SQRT2, 3]) {
      const v = r.run!({ a }) as number;
      expect(Math.abs(v - Math.sin(a) / a)).toBeLessThan(1e-12);
    }
  });

  test('∫₀^∞ sin t·cos(a·t)/t dt', () => {
    const r = compile(
      engine.parse('\\int_0^\\infty \\frac{\\sin t \\cos(a t)}{t} dt'),
      { ...options, hideValues: ['a'] }
    );
    expect(r.success).toBe(true);
    expect(Math.abs(r.run!({ a: Math.SQRT2 }) as number)).toBeLessThan(1e-9);
    expect(Math.abs((r.run!({ a: 0.5 }) as number) - Math.PI / 2)).toBeLessThan(
      1e-9
    );
  });
});

test('compiled ∫₀¹ sin(c·ln t)/t dt has no finite value', () => {
  // The parameter `c` keeps the integral from being folded at compile
  // time, so `_SYS.integrate` runs. It gave `−1.0876274586`.
  const r = compile(
    ce.box([
      'Integrate',
      ['Divide', ['Sin', ['Multiply', 'c', ['Ln', x]]], x],
      ['Limits', x, 0, 1],
    ] as any)
  );
  expect(r.success).toBe(true);
  expect(Number.isFinite(r.run!({ c: 1 }) as number)).toBe(false);
});

// `∫₀^10 ∫₃^4 (y − x)⁻² dx dy`: the inner integral has no value for `y`
// inside [3, 4]. Use one outer panel to exercise the nested runtime path.
test('a compiled inner integral inside a quadrature has no Monte-Carlo fallback', () => {
  const inner = compile(ce.parse('\\int_3^4 (y-x)^{-2} dx'));
  expect(inner.success).toBe(true);
  const values: [number, number][] = [];
  adaptiveQuadrature(
    (y) => {
      const v = inner.run!({ y }) as number;
      values.push([y, v]);
      return v;
    },
    3.4,
    3.6,
    { initialPanels: 1, maxIntervals: 1 }
  );
  expect(values.length).toBe(15);
  // At most nodes, the inner quadrature does not converge and is not
  // better than sampling: with no Monte-Carlo fallback (which never gives
  // `NaN` here), the inner integral has no value. At a node such as
  // `y = 3.5`, the pole is on a boundary of the panels of the inner
  // quadrature, and its result is kept.
  const noValue = values.filter(([, v]) => Number.isNaN(v)).length;
  expect(noValue).toBeGreaterThanOrEqual(5);
});

describe('a list of upper limits in JavaScript (CE-2868)', () => {
  const engine = new ComputeEngine();
  engine.declare('G', 'list<number>');
  const options = { to: 'javascript', mode: 'strict', constantFold: false } as const;

  test('the same integral follows the length and order of each input', () => {
    const result = compile(engine.parse(String.raw`\int_0^G t\,dt`), options);
    assert(result.success && result.run);
    expect(result.run({ G: [2, 4] })).toEqual([2, 8]);
    expect(result.run({ G: [] })).toEqual([]);
    expect(result.run({ G: [-4, 0, 2, 2] })).toEqual([8, 0, 2, 2]);
  });

  test('a list integrand cannot supply a scalar per upper limit', () => {
    const result = compile(
      engine.box([
        'Integrate',
        ['List', 't', ['Multiply', 2, 't']],
        ['Limits', 't', 0, 'G'],
      ]),
      options
    );
    expect(result.success).toBe(false);
  });

  test('the bounds keep their bindings when the formula needs a fallback', () => {
    const ce = new ComputeEngine();
    ce.declare('G', 'list<number>');
    ce.declare('lowerBound', 'real');
    ce.declare('upperBound', 'real');
    const result = compile(
      ce.box([
        'Integrate',
        ['Multiply', 'upperBound', ['Ln', 't']],
        ['Limits', 't', 'lowerBound', 'G'],
      ]),
      options
    );
    assert(result.success && result.run);
    const values = result.run({ G: [1, 2], lowerBound: 0, upperBound: 2 });
    assert(Array.isArray(values));
    expect(values[0]).toBeCloseTo(-2, 10);
    expect(values[1]).toBeCloseTo(4 * Math.log(2) - 4, 10);
  });

  test('normal probabilities use the scalar closed form per element (CE-2892)', () => {
    engine.declare('s', 'real');
    const result = compile(
      engine.parse(String.raw`\frac{1}{\sqrt{2\pi}s}\int_{-\infty}^G e^{-z^2/(2s^2)}\,dz`),
      options
    );
    assert(result.success && result.run);
    expect(result.code).toContain('.erf(');
    expect(result.code).toMatch(/isNaN[\s\S]*irIntegrate/);
    const values = result.run({ G: [0.5, 0, -0.5], s: 0.5 });
    assert(Array.isArray(values));
    expect(values[0]).toBeCloseTo(0.841344746068543, 10);
    expect(values[1]).toBeCloseTo(0.5, 10);
    expect(values[2]).toBeCloseTo(0.158655253931457, 10);
  });

  test('normal probabilities from a common infinite lower limit', () => {
    const result = compile(
      engine.parse(String.raw`\frac{1}{\sqrt{2\pi}}\int_{-\infty}^G e^{-t^2/2}\,dt`),
      options
    );
    assert(result.success && result.run);
    const values = result.run({ G: [1, 0, -1] });
    assert(Array.isArray(values));
    expect(values).toHaveLength(3);
    expect(values[0]).toBeCloseTo(0.841344746068543, 10);
    expect(values[1]).toBeCloseTo(0.5, 10);
    expect(values[2]).toBeCloseTo(0.158655253931457, 10);
  });
});
