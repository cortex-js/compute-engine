import { BigDecimal } from '../../src/big-decimal';
import { referencePrecisions, references } from './decimal-reference-values';

type ReferenceCase = [
  label: keyof typeof references,
  evaluate: (precision: number) => BigDecimal,
];

const exactCases: ReferenceCase[] = [
  ['1/7', (p) => BigDecimal.ONE.div(7, p)],
  ['22/7', (p) => new BigDecimal('22').div(7, p)],
  ['sqrt(0.5)', (p) => new BigDecimal('0.5').sqrt(p)],
  ['cos(2)', (p) => new BigDecimal('2').cos(p)],
  ['atan(2)', (p) => new BigDecimal('2').atan(p)],
];

const approximateCases: ReferenceCase[] = [
  ['sqrt(2)', (p) => new BigDecimal('2').sqrt(p)],
  ['sqrt(3)', (p) => new BigDecimal('3').sqrt(p)],
  ['exp(1)', (p) => BigDecimal.ONE.exp(p)],
  ['exp(0.5)', (p) => new BigDecimal('0.5').exp(p)],
  ['exp(10)', (p) => new BigDecimal('10').exp(p)],
  ['exp(-1)', (p) => new BigDecimal('-1').exp(p)],
  ['ln(2)', (p) => new BigDecimal('2').ln(p)],
  ['ln(10)', (p) => new BigDecimal('10').ln(p)],
  ['ln(0.5)', (p) => new BigDecimal('0.5').ln(p)],
  ['sin(1)', (p) => BigDecimal.ONE.sin(p)],
  ['sin(0.5)', (p) => new BigDecimal('0.5').sin(p)],
  ['sin(2)', (p) => new BigDecimal('2').sin(p)],
  ['cos(1)', (p) => BigDecimal.ONE.cos(p)],
  ['cos(0.5)', (p) => new BigDecimal('0.5').cos(p)],
  ['atan(1)', (p) => BigDecimal.ONE.atan(p)],
  ['atan(0.5)', (p) => new BigDecimal('0.5').atan(p)],
];

describe.each(exactCases)('%s', (label, evaluate) => {
  test.each(referencePrecisions)('matches the reference at %i digits', (p) => {
    expect(evaluate(p).toString()).toBe(references[label][p]);
  });
});

describe.each(approximateCases)('%s', (label, evaluate) => {
  test.each(referencePrecisions)(
    'is within one unit in the last place at %i digits',
    (precision) => {
      const expected = new BigDecimal(references[label][precision]);
      const error = evaluate(precision).sub(expected).abs();
      // Normalization can remove trailing zeros from the significand.
      const digits = expected.abs().significand.toString().length;
      const ulp = new BigDecimal(
        '1e' + (expected.exponent + digits - precision)
      );
      expect(error.lte(ulp)).toBe(true);
    }
  );
});
