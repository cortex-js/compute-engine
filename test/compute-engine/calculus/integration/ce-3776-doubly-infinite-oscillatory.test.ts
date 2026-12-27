import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

//
// CE-3776: over `(−∞, ∞)`, an integrand that oscillates on both tails is
// integrated on `(−∞, 0]` and `[0, ∞)` by its lobes, as on a semi-infinite
// interval, when the adaptive quadrature does not converge
// (`integrateRealPart`, library/integrand-quadrature.ts, and `integrate`,
// compilation/javascript-runtime.ts). Before, the value of the quadrature
// (`π/e` was `1.1557239`) or of Monte Carlo (`∫ sin x/x dx = π` was `21`) was
// used.
//

const ce = new ComputeEngine();

function run(source: string): number[] {
  const r = executeEpsil(ce, source);
  expect(r.diagnostics).toEqual([]);
  const v = r.value;
  return v.operator === 'List' ? v.ops!.map((x) => x.re) : [v.re];
}

describe('CE-3776: nIntegrate over (−∞, ∞) of an oscillating integrand', () => {
  test('the witness', () => {
    // The integrand of the third element does not change sign (CE-3919).
    const [a, b, c] =
      run(`[nIntegrate(x => cos(x) / (x^2 + 1), -∞, ∞), N(π / e),
 nIntegrate(t => 2 * besselJ(1, t)^2 / t, 0, ∞)]`);
    expect(Math.abs(a - Math.PI / Math.E)).toBeLessThan(1e-14);
    expect(Math.abs(a - b)).toBeLessThan(1e-14);
    expect(Math.abs(c - 1)).toBeLessThan(1e-12);
  });

  test.each([
    ['nIntegrate(x => cos(x) / (x^2 + 1), ∞, -∞)', -Math.PI / Math.E],
    ['nIntegrate(x => sin(x) / x, -∞, ∞)', Math.PI],
    ['nIntegrate(x => cos(2x) / (x^2 + 1), -∞, ∞)', Math.PI * Math.exp(-2)],
    ['nIntegrate(x => sin(x) / (x^2 + 1), -∞, ∞)', 0],
    ['nIntegrate(x => x * sin(x) / (x^2 + 1), -∞, ∞)', Math.PI / Math.E],
    ['nIntegrate(x => cos(x^2), -∞, ∞)', Math.sqrt(Math.PI / 2)],
    // No oscillation: the quadrature converges, and the lobes are not used.
    ['nIntegrate(x => exp(-x^2), -∞, ∞)', Math.sqrt(Math.PI)],
  ])('%s', (source, expected) => {
    const [v] = run(source);
    expect(Math.abs(v - expected)).toBeLessThan(1e-12);
  });

  test('a divergent oscillating integrand has no value', () => {
    expect(run('nIntegrate(x => sin(x), -∞, ∞)')[0]).toBeNaN();
  });

  test('the compiled integral', () => {
    // A parameter keeps the integral from being folded to a constant.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const [lo, hi, sign] of [
        ['NegativeInfinity', 'PositiveInfinity', 1],
        ['PositiveInfinity', 'NegativeInfinity', -1],
      ] as const) {
        const f = compile(
          ce.box([
            'Integrate',
            [
              'Function',
              [
                'Divide',
                ['Cos', ['Multiply', 'a', 'x']],
                ['Add', ['Power', 'x', 2], 1],
              ],
              'x',
            ],
            ['Limits', 'x', lo, hi],
          ])
        ) as any;
        expect(f.success).toBe(true);
        expect(
          Math.abs(f.run({ a: 1 }) - (sign * Math.PI) / Math.E)
        ).toBeLessThan(1e-14);
      }
    } finally {
      warn.mockRestore();
    }
  });

  test('compiled: each half is integrated by frequency when its lobes have no period', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const f = compile(
        ce.box([
          'Integrate',
          [
            'Function',
            [
              'Divide',
              [
                'Multiply',
                'a',
                ['Sin', 'x'],
                ['Cos', ['Multiply', ['Sqrt', 2], 'x']],
              ],
              'x',
            ],
            'x',
          ],
          ['Limits', 'x', 'NegativeInfinity', 'PositiveInfinity'],
        ])
      ) as any;
      expect(f.success).toBe(true);
      expect(Math.abs(f.run({ a: 1 }))).toBeLessThan(1e-12);
    } finally {
      warn.mockRestore();
    }
  });

  test('a half whose lobes have no value gives NaN, not a sampled value', () => {
    // A pole at 3 in `[0, ∞)`: the lobes of that half have no value.
    expect(run('nIntegrate(x => sin(x) / (x - 3), -∞, ∞)')[0]).toBeNaN();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const [lo, hi] of [
        ['NegativeInfinity', 'PositiveInfinity'],
        ['PositiveInfinity', 'NegativeInfinity'],
      ]) {
        const f = compile(
          ce.box([
            'Integrate',
            [
              'Function',
              ['Divide', ['Multiply', 'a', ['Sin', 'x']], ['Subtract', 'x', 3]],
              'x',
            ],
            ['Limits', 'x', lo, hi],
          ])
        ) as any;
        expect(f.success).toBe(true);
        expect(f.run({ a: 1 })).toBeNaN();
      }
    } finally {
      warn.mockRestore();
    }
  });
});
