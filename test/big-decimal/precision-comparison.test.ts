/**
 * Precision comparison: BigDecimal vs reference values
 *
 * Checks results at multiple precision levels. Snapshots record matching
 * significant digits for cases where rounding differences are permitted.
 */

import { BigDecimal } from '../../src/big-decimal';
import {
  referencePrecisions as PRECS,
  references,
  type ReferencePrecision,
} from './decimal-reference-values';
import { withPrecision } from './precision-test-helpers';

// ---------- Helpers ----------

/**
 * Extract the significant digit string from a numeric string.
 * Strips sign, decimal point, leading zeros. Preserves trailing zeros.
 */
function sigDigits(s: string): string {
  if (s.startsWith('-') || s.startsWith('+')) s = s.slice(1);
  const eIdx = s.search(/[eE]/);
  if (eIdx !== -1) s = s.slice(0, eIdx);
  s = s.replace('.', '');
  s = s.replace(/^0+/, '');
  return s;
}

/**
 * Count matching significant digits between two numeric strings.
 * Returns the number of leading digits that agree.
 */
function matchingDigits(a: string, b: string): number {
  const da = sigDigits(a);
  const db = sigDigits(b);
  const len = Math.min(da.length, db.length);
  for (let i = 0; i < len; i++) {
    if (da[i] !== db[i]) return i;
  }
  return len;
}

/**
 * Run a precision comparison and return a summary string for snapshot testing.
 *
 * `ourFn` computes the BigDecimal result at the given precision.
 * `refFn` computes the reference result at the given precision.
 */
function precisionReport(
  label: string,
  precisions: typeof PRECS,
  ourFn: (prec: ReferencePrecision) => string,
  refFn: (prec: ReferencePrecision) => string
): string {
  const lines: string[] = [label];
  for (const prec of precisions) {
    const ours = ourFn(prec);
    const ref = refFn(prec);
    const digits = matchingDigits(ours, ref);
    lines.push(`  prec=${prec}: ${digits} matching digits (of ${prec})`);
  }
  return lines.join('\n');
}

// ================================================================
// Arithmetic (div, sqrt) — compare with reference values
// ================================================================

describe('Precision: Arithmetic vs reference values', () => {
  test('1/7', () => {
    const report = precisionReport(
      '1/7',
      PRECS,
      (p) =>
        withPrecision(p, () =>
          new BigDecimal('1').div(new BigDecimal('7')).toString()
        ),
      (p) => references['1/7'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "1/7
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('22/7', () => {
    const report = precisionReport(
      '22/7',
      PRECS,
      (p) =>
        withPrecision(p, () =>
          new BigDecimal('22').div(new BigDecimal('7')).toString()
        ),
      (p) => references['22/7'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "22/7
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('sqrt(2)', () => {
    const report = precisionReport(
      'sqrt(2)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('2').sqrt().toString()),
      (p) => references['sqrt(2)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "sqrt(2)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('sqrt(3)', () => {
    const report = precisionReport(
      'sqrt(3)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('3').sqrt().toString()),
      (p) => references['sqrt(3)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "sqrt(3)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test.each(PRECS)('sqrt(0.5) at %i digits', (p) => {
    const actual = withPrecision(p, () => new BigDecimal('0.5').sqrt());
    expect(actual.toString()).toBe(references['sqrt(0.5)'][p]);
  });
});

// ================================================================
// Transcendentals — compare with reference values
// ================================================================

describe('Precision: Transcendentals vs reference values', () => {
  test('exp(1)', () => {
    const report = precisionReport(
      'exp(1)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('1').exp().toString()),
      (p) => references['exp(1)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "exp(1)
        prec=50: 47 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('exp(0.5)', () => {
    const report = precisionReport(
      'exp(0.5)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('0.5').exp().toString()),
      (p) => references['exp(0.5)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "exp(0.5)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('exp(10)', () => {
    const report = precisionReport(
      'exp(10)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('10').exp().toString()),
      (p) => references['exp(10)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "exp(10)
        prec=50: 50 matching digits (of 50)
        prec=100: 99 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('exp(-1)', () => {
    const report = precisionReport(
      'exp(-1)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('-1').exp().toString()),
      (p) => references['exp(-1)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "exp(-1)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('ln(2)', () => {
    const report = precisionReport(
      'ln(2)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('2').ln().toString()),
      (p) => references['ln(2)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "ln(2)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('ln(10)', () => {
    const report = precisionReport(
      'ln(10)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('10').ln().toString()),
      (p) => references['ln(10)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "ln(10)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 499 matching digits (of 500)"
    `);
  });

  test('ln(0.5)', () => {
    const report = precisionReport(
      'ln(0.5)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('0.5').ln().toString()),
      (p) => references['ln(0.5)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "ln(0.5)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });
});

// ================================================================
// Trigonometry — compare with reference values
// ================================================================

describe('Precision: Trigonometry vs reference values', () => {
  test('sin(1)', () => {
    const report = precisionReport(
      'sin(1)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('1').sin().toString()),
      (p) => references['sin(1)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "sin(1)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 499 matching digits (of 500)"
    `);
  });

  test('sin(0.5)', () => {
    const report = precisionReport(
      'sin(0.5)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('0.5').sin().toString()),
      (p) => references['sin(0.5)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "sin(0.5)
        prec=50: 49 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('sin(2)', () => {
    const report = precisionReport(
      'sin(2)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('2').sin().toString()),
      (p) => references['sin(2)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "sin(2)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('cos(1)', () => {
    const report = precisionReport(
      'cos(1)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('1').cos().toString()),
      (p) => references['cos(1)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "cos(1)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('cos(0.5)', () => {
    const report = precisionReport(
      'cos(0.5)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('0.5').cos().toString()),
      (p) => references['cos(0.5)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "cos(0.5)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test.each(PRECS)('cos(2) at %i digits', (p) => {
    const actual = withPrecision(p, () => new BigDecimal('2').cos());
    expect(actual.toString()).toBe(references['cos(2)'][p]);
  });

  test('atan(1)', () => {
    const report = precisionReport(
      'atan(1)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('1').atan().toString()),
      (p) => references['atan(1)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "atan(1)
        prec=50: 50 matching digits (of 50)
        prec=100: 99 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test('atan(0.5)', () => {
    const report = precisionReport(
      'atan(0.5)',
      PRECS,
      (p) => withPrecision(p, () => new BigDecimal('0.5').atan().toString()),
      (p) => references['atan(0.5)'][p]
    );
    expect(report).toMatchInlineSnapshot(`
      "atan(0.5)
        prec=50: 50 matching digits (of 50)
        prec=100: 100 matching digits (of 100)
        prec=500: 500 matching digits (of 500)"
    `);
  });

  test.each(PRECS)('atan(2) at %i digits', (p) => {
    const actual = withPrecision(p, () => new BigDecimal('2').atan());
    expect(actual.toString()).toBe(references['atan(2)'][p]);
  });
});
