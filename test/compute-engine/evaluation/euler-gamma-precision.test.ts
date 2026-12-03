import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();

const cases: [number, string][] = [
  [60, '1042159335939923598805767'],
];
if (process.env.CE_NIGHTLY === '1')
  cases.push([1000, '5873629596133298574739302']);

test.each(cases)('EulerGamma keeps the requested %d digits', (precision, suffix) => {
  const ce = new ComputeEngine({ precision });
  const value = ce.expr('EulerGamma').N().toString();
  // mpmath euler at 1020 digits, rounded to the requested precision.
  expect(value).toHaveLength(precision + 2);
  expect(value.startsWith('0.57721566490153286060651209008240')).toBe(true);
  expect(value.endsWith(suffix)).toBe(true);
  expect(ce.expr(['Digamma', 1]).N().toString()).toBe('-' + value);
});
