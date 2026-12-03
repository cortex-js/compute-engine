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
