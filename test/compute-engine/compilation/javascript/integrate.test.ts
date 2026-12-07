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
