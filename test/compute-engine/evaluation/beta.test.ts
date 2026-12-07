import { ComputeEngine } from '../../../src/compute-engine';
import { expectApprox } from '../fixtures/special-functions';

const ce = new ComputeEngine();

describe('BETA FUNCTION', () => {
  test('B(1, 1) = 1', () => {
    expectApprox(ce.expr(['Beta', 1, 1]), 1);
  });

  test('B(2, 3) = 1/12', () => {
    expectApprox(ce.expr(['Beta', 2, 3]), 1 / 12);
  });

  test('B(0.5, 0.5) = π', () => {
    expectApprox(ce.expr(['Beta', 0.5, 0.5]), Math.PI, 1e-8);
  });

  test('B(3, 4) = 1/60', () => {
    expectApprox(ce.expr(['Beta', 3, 4]), 1 / 60);
  });

  // Regression: a Γ-pole argument used to return silent overflow garbage
  // (B(-1, 2) → −2.97e49). B(a, b) has a pole where Γ(a) or Γ(b) has a pole
  // and it is not cancelled; match the Gamma(-1) → ~oo convention.
  test('B(-1, 2) is a pole (~oo), not garbage', () => {
    expect(ce.expr(['Beta', -1, 2]).evaluate().toString()).toContain('oo');
    expect(ce.expr(['Beta', -1, 2]).N().toString()).toContain('oo');
  });

  test('B(0, 2) and B(2, -1) are poles (~oo)', () => {
    expect(ce.expr(['Beta', 0, 2]).evaluate().toString()).toContain('oo');
    expect(ce.expr(['Beta', 2, -1]).evaluate().toString()).toContain('oo');
    expect(ce.expr(['Beta', -1, -1]).evaluate().toString()).toContain('oo');
  });

  // Exactness contract: a non-positive-integer argument that is NOT a pole
  // reduces to an exact rational (not a float) under evaluate().
  test('B(-2, 2) = 1/2 (exact)', () => {
    expect(ce.expr(['Beta', -2, 2]).evaluate().toString()).toBe('1/2');
  });

  test('B(-3, 2) = 1/6 and B(2, 3) = 1/12 (exact under evaluate)', () => {
    expect(ce.expr(['Beta', -3, 2]).evaluate().toString()).toBe('1/6');
    expect(ce.expr(['Beta', 2, 3]).evaluate().toString()).toBe('1/12');
  });

  // Regression (nightly exactness grid): an exact IRRATIONAL argument used to
  // numericize. `B(a, m) = (m-1)!/(a(a+1)…)` was built with the `.add()` /
  // `.mul()` methods, which fold two exact literals to a machine float, so
  // `√2 + 1` became 2.41421356… on the first factor and the whole result went
  // inexact. Integer/rational arguments fold exactly, which is why only the
  // irrational case showed it.
  // Has `evaluate()` numericized to a float? Only a NUMBER LITERAL carries
  // `isExact`, and only an inexact one reports `false` — an exact closed form
  // such as `1 / (√2·(1+√2))` is a `Divide`, for which `isExact` is undefined.
  const numericized = (e: unknown) => (e as { isExact?: boolean }).isExact === false;

  test('B(√2, 2) stays exact under evaluate', () => {
    const r = ce.expr(['Beta', ['Sqrt', 2], 2]).evaluate();
    expect(numericized(r)).toBe(false);
    // B(a, 2) = 1/(a(a+1)) = 1/(√2(1+√2)) = 1/(2+√2)
    expect(r.N().re).toBeCloseTo(1 / (2 + Math.SQRT2), 12);
  });

  test('B(√2, 3) and B(2, √2) stay exact (either argument position)', () => {
    const r3 = ce.expr(['Beta', ['Sqrt', 2], 3]).evaluate();
    expect(numericized(r3)).toBe(false);
    expect(r3.N().re).toBeCloseTo(
      2 / (Math.SQRT2 * (1 + Math.SQRT2) * (2 + Math.SQRT2)),
      12
    );
    // The reduction is symmetric: the positive integer may be either operand.
    const rSwap = ce.expr(['Beta', 2, ['Sqrt', 2]]).evaluate();
    expect(numericized(rSwap)).toBe(false);
    expect(rSwap.N().re).toBeCloseTo(1 / (2 + Math.SQRT2), 12);
  });

  // The other half of the contract: an INEXACT argument must still numericize
  // (that used to come free from `.mul()` folding the floats).
  test('B(2.5, 2) numericizes under evaluate', () => {
    const r = ce.expr(['Beta', 2.5, 2]).evaluate();
    expect(numericized(r)).toBe(true);
    expect(r.re).toBeCloseTo(1 / (2.5 * 3.5), 12);
  });
});

// CE-1297 and CE-1227: B(a, b) = Γ(a)Γ(b)/Γ(a + b) at a pole of Γ(a + b).
// With a and b not integers the value is 0; with an integer pair −n, m
// (n ≥ m > 0) the poles cancel and the value is finite.
describe('BETA FUNCTION AT A POLE OF Γ(a + b)', () => {
  const half = (n: number) => ['Rational', n, 2] as const;

  test('B(-1/2, -1/2) and B(-5/2, 1/2) are 0 under evaluate and N', () => {
    for (const [a, b] of [
      [half(-1), half(-1)],
      [half(-5), half(1)],
      [['Rational', 1, 3], ['Rational', -4, 3]],
    ] as const) {
      expect(ce.expr(['Beta', a, b]).evaluate().toString()).toBe('0');
    }
    expect(ce.expr(['Beta', half(-1), half(-1)]).N().re).toBe(0);
    expect(ce.expr(['Beta', half(-5), half(1)]).N().re).toBe(0);
    // Under N() the handler reads the operands as written: the rounded
    // values of 1/3 and -4/3 do not sum to -1.
    const thirds = ['Beta', ['Rational', 1, 3], ['Rational', -4, 3]] as const;
    expect(ce.expr(thirds).N().re).toBe(0);
    const big = new ComputeEngine();
    big.precision = 50;
    expect(big.expr(thirds).N().re).toBe(0);
  });

  test('B(-2.5, 0.5) is 0 under evaluate, and at 50 digits', () => {
    expect(ce.expr(['Beta', -2.5, 0.5]).evaluate().re).toBe(0);
    const big = new ComputeEngine();
    big.precision = 50;
    expect(big.expr(['Beta', -2.5, 0.5]).N().re).toBe(0);
    expect(big.expr(['Beta', half(-1), half(-1)]).N().re).toBe(0);
  });

});
