

/** Relative closeness; an expected zero must be exactly zero. */
export function close(actual: number, expected: number, tol = 1e-12): boolean {
  if (expected === 0) return actual === 0;
  return Math.abs(actual - expected) <= tol * Math.abs(expected);
}

export function expectComplex(
  actual: { re: number; im: number },
  expected: { re: number; im: number }
): void {
  const ok = close(actual.re, expected.re) && close(actual.im, expected.im);
  if (!ok)
    throw new Error(
      `expected ${expected.re} + ${expected.im}i, got ${actual.re} + ${actual.im}i`
    );
  expect(ok).toBe(true);
}


// 1/(s + s·i) = (1 − i)/(2s)
export const HUGE = 1e308;
export const TINY = 1e-200;
export const INV_HUGE = { re: 0.5 / HUGE, im: -0.5 / HUGE }; // 5e-309 − 5e-309i
export const INV_TINY = { re: 0.5 / TINY, im: -0.5 / TINY }; // 5e199 − 5e199i
