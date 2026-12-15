import { ComputeEngine } from '../../../../src/compute-engine';
import { adaptiveQuadrature } from '../../../../src/compute-engine/numerics/gauss-kronrod';

// `1/(u·(−ln u)^q)` with `q ≤ 1` diverges at `u = 0`. Next to an endpoint
// other than 0 the quadrature has fewer than 60 shells, too few for its
// divergence test, and the result was the sum of a truncated tail (or a
// Monte-Carlo value). The shells decrease as a power of the depth whose
// series diverges, so the result now has no value and no sign, and `.N()`
// integrates the halves of the interval with the endpoint at 0, which
// decide when their integrand can be sampled next to 0.

const ce = new ComputeEngine();

describe('CE-3009: slow divergence at an endpoint other than 0', () => {
  test('∫₀¹ dx/((1 − x)·(−ln(1 − x))^0.05) is +∞', () => {
    const r = ce
      .parse('\\int_0^1 \\frac{1}{(1-x)(-\\ln(1-x))^{0.05}}\\,dx')
      .N();
    expect(r.toString()).toBe('+oo');
  });

  test.each([
    // Was `27 ± 12`: the halves compute `1000.5 − (1000.5 − u)`, which is 0
    // for a small `u`, so they do not decide.
    '\\int_{1000}^{1000.5} \\frac{1}{(1000.5-x)(-\\ln(1000.5-x))^{0.05}}\\,dx',
    // Was `14.1 ± 6.5`.
    '\\int_0^1 \\frac{1}{(1-x)(-\\ln(1-x))^{0.9}}\\,dx',
    // Was `2.094 ± 0.092`. The divergence is found, and the tail gives no
    // sign.
    '\\int_2^{\\infty} \\frac{1}{x(\\ln x)^{0.05}}\\,dx',
    // Convergent (`1049.22`), but its shells next to `1000.5` decrease as
    // slowly as those of a divergent integral. Was `65.38 ± 0.84`.
    '\\int_{1000}^{1000.5} (1000.5-x)^{-0.999}(1+100(1000.5-x))\\,dx',
  ])('%s has no value', (latex) => {
    expect(ce.parse(latex).N().toString()).toBe('NaN');
  });

  test('a convergent tail next to 1 keeps its value', () => {
    // `∫ = (ln 2)^(−0.1)/0.1`
    const r = ce
      .parse('\\int_{0.5}^1 \\frac{1}{(1-x)(-\\ln(1-x))^{1.1}}\\,dx')
      .N();
    const exact = Math.LN2 ** -0.1 / 0.1;
    expect(r.operator).toBe('Measurement');
    expect(Math.abs(r.op1.re - exact)).toBeLessThanOrEqual(r.op2.re);
  });

  test('the quadrature reports no value and no sign', () => {
    for (const [q, e] of [
      [0.05, 1],
      [0.05, 1000.5],
      [0.5, 1e6],
    ]) {
      const w = e === 1e6 ? 1e-3 : 0.5;
      const f = (x: number) => 1 / ((e - x) * (-Math.log(e - x)) ** q);
      const r = adaptiveQuadrature(f, e - w, e, { singularEndpoints: true });
      expect([q, e, r.divergent, r.undecided]).toEqual([q, e, true, true]);
    }
  });
});
