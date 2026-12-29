// Check that recursive lowering fits the stack for deep chains and
// Horner polynomials, which add two levels per degree. A stack overflow
// can fall back to interpretation, so check compilation success as well
// as the computed value.
//
// These depths leave headroom for differences in V8 optimization and
// Jest worker history. If a case fails, reproduce it on the first compile
// in a worker and inspect the register count of `node()` in ir/lower.ts
// with `node --print-bytecode`. Moving large cases to helpers can shrink
// each recursive frame.

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import type { Expression } from '../../../../src/compute-engine/global-types';

const ce = new ComputeEngine();

/** `a₀ + x(a₁ + x(… + x·1))` with coefficients 1 to 7. */
function horner(degree: number): Expression {
  let e: Expression = ce.number(1);
  for (let i = 0; i < degree; i++)
    e = ce.function('Add', [
      ce.number((i % 7) + 1),
      ce.function('Multiply', [ce.symbol('x'), e]),
    ]);
  return e;
}

/** `Sin(Cos(Sin(… x)))`, `depth` levels. */
function chain(depth: number): Expression {
  let e: Expression = ce.symbol('x');
  for (let i = 0; i < depth; i++) e = ce.function(i % 2 ? 'Cos' : 'Sin', [e]);
  return e;
}

describe('compiling a deeply nested expression', () => {
  test('a polynomial of degree 155 in Horner form compiles', () => {
    const e = horner(155);
    const result = compile(e);
    expect(result.success).toBe(true);
    expect(result.run!({ x: 0.5 }) as number).toBeCloseTo(
      e.subs({ x: 0.5 }).N().re,
      10
    );
  });

  test('a chain of 340 sines and cosines compiles', () => {
    const e = chain(340);
    const result = compile(e);
    expect(result.success).toBe(true);
    expect(result.run!({ x: 0.5 }) as number).toBeCloseTo(
      e.subs({ x: 0.5 }).N().re,
      10
    );
  });
});
