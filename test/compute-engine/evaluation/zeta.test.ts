import assert from 'node:assert/strict';
import { ComputeEngine } from '../../../src/compute-engine';
import { isNumber } from '../../../src/compute-engine/boxed-expression/type-guards';

const ce = new ComputeEngine();

test('N() boxes both components of the complex Zeta result', () => {
  const s = ['Complex', 0.5, 1] as const;
  const result = ce.expr(['Zeta', s]).N();
  expect(result.re).toBeCloseTo(0.14393642707718906, 13);
  expect(result.im).toBeCloseTo(-0.7220997435316731, 13);
  expect(ce.expr(['HurwitzZeta', s, 1]).N().json).toEqual(result.json);
});

test('a declined complex kernel result leaves Zeta symbolic', () => {
  expect(ce.expr(['Zeta', ['Complex', 0.5, 1e6]]).N().operator).toBe('Zeta');
});

test('evaluate() holds an exact argument and computes an inexact one', () => {
  expect(ce.expr(['Zeta', ['Complex', 1, 2]]).evaluate().operator).toBe('Zeta');
  const result = ce.expr(['Zeta', ['Complex', 0.5, 100.25]]).evaluate();
  assert(isNumber(result));
  expect(result.isExact).toBe(false);
});

test('the real pole is boxed as complex infinity', () => {
  expect(ce.expr(['Zeta', 1]).N().json).toBe('ComplexInfinity');
});

describe('Hurwitz shifts near a positive integer (CE-2372)', () => {
  const engine = new ComputeEngine({ precision: 100 });
  const denominator = 10n ** 23n;

  // mpmath ζ(1.2, a), rounded to 100 significant digits.
  test.each([
    [
      '0.99999999999999999999999',
      '5.591582441177750776536581079942221360352002283314291324297888981208872516439429036203496644229327576',
    ],
    [
      '1.00000000000000000000001',
      '5.591582441177750776536545306904065194907804200598399044589466812240396589802552294846711787745977452',
    ],
  ])('preserves the decimal and exact rational shift %s', (a, expected) => {
    const rational = engine.number([BigInt(a.replace('.', '')), denominator]);
    for (const shift of [engine.number(a), rational]) {
      for (const op of ['HurwitzZeta', 'Zeta']) {
        const value = engine.expr([op, { num: '1.2' }, shift]).N();
        expect(value.bignumRe?.toString()).toBe(expected);
      }
    }
  });

  test('only an integral shift triggers the exact positive-integer identities', () => {
    const shift = engine.number([2n * denominator - 1n, denominator]);
    const symbolic = engine.expr(['HurwitzZeta', 's', shift]).evaluate();
    expect(symbolic.operator).toBe('HurwitzZeta');
    expect(engine.expr(['HurwitzZeta', 's', 1]).evaluate().json).toEqual([
      'Zeta',
      's',
    ]);
  });
});
