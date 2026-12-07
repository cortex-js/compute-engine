import { BigDecimal } from '../../src/big-decimal';

export function withPrecision<T>(precision: number, fn: () => T): T {
  const saved = BigDecimal.precision;
  BigDecimal.precision = precision;
  try {
    return fn();
  } finally {
    BigDecimal.precision = saved;
  }
}

export function expectRelativeAccuracy(
  actual: BigDecimal,
  expected: BigDecimal,
  digits: number
): void {
  const tolerance = expected.abs().mul(new BigDecimal(`1e-${digits}`));
  expect(actual.sub(expected).abs().lte(tolerance)).toBe(true);
}

/**
 * Run `f` with `BigDecimal.precision` replaced by an accessor that throws on
 * a read, so a call that reads the static fails.
 */
export function withoutStatic<T>(f: () => T): T {
  const saved = BigDecimal.precision;
  Object.defineProperty(BigDecimal, 'precision', {
    configurable: true,
    get() {
      throw new Error('BigDecimal.precision was read');
    },
    set() {
      throw new Error('BigDecimal.precision was written');
    },
  });
  try {
    return f();
  } finally {
    Object.defineProperty(BigDecimal, 'precision', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: saved,
    });
  }
}
