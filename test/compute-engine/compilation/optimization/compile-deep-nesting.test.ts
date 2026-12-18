// The compiler is recursive: each level of a nested expression keeps a few
// frames on the stack, and an expression nested deeply enough overflows it.
// The compile then fails safely (`success: false`, and `run` calls the
// interpreter), but the expression is not compiled. A polynomial in Horner
// form, `a₀ + x(a₁ + x(a₂ + …))`, nests two levels per degree, so this limit
// is reached by a realistic expression. On 2026-10-24 a `Sin`/`Cos` chain
// compiled up to a depth of about 280, and Horner form up to a degree of
// about 120 to 140.
//
// Two changes raised the limits to about 420 and 205 to 228: the large
// cases of `compileExpr` and `_compileInner` moved to helper functions, so
// the frames on the stack are smaller, and two callbacks on the path of
// every operand were removed. The fold check reads `unknowns` from a memo of
// the compilation, so a deep node does not walk the rest of the tree on top
// of the compiler's stack.
//
// The limit is not one number. The size of a frame depends on the tier of
// the V8 just-in-time compiler that runs the function: an interpreted frame
// is larger than an optimized one. So the limit is lowest for the first
// compile in a process, and it rises as the compiler functions get
// optimized. The lowest case that the test suite exercises is the first
// compile of this file in a Jest worker that has already run other test
// files; in that worker the limit was lower than in a Jest process that runs
// this file alone. Measured on 2026-11-01 at commit b889aeb06 (`npx jest
// -w 2 -- test/compute-engine/compile-*.test.ts`, 277 files on two
// workers): the first compile succeeded at a chain depth of 325 and failed
// at 350, and succeeded at a Horner degree of 160 and failed at 175. In a
// process that ran this file alone, the first search found 374 and 249,
// and a second search in the same process 840 and 437.
//
// On 2026-11-08 the inline cases of `compile()`, `compileExpression()`,
// `_compileInner()` and `compileExpr()` moved to helper functions, and the
// first-compile limits in a warm worker rose from 342 to 429 for the chain
// and from a degree of 166 to 193 for Horner form. They were measured with
// a binary search over Jest runs (one Jest worker, three compile test files
// before the compile), and the Horner limit with the same search on a
// Horner probe.
//
// The depths below are about 20% below these limits, so that the test does
// not depend on the exact size of the stack or on which test files ran
// before it in the same worker. A failure of this test means that the stack
// use per level of nesting grew by about a quarter since 2026-11-08: between
// 2026-10-24 (commit e181a868a) and 2026-11-01, the limits measured with
// `tsx` fell from 499 and 342 to 374 and 249, and the test's former depths
// of 350 and 150 lost their margin (the full suite failed at the release
// commit b889aeb06).
//
// By 2026-12-18 the locals added to the cases of `node()` (`ir/lower.ts`)
// had used the margin: at commit e3833d915 the first compile of a Node
// process (an esbuild bundle, one process per depth) reached a chain depth of
// 337 and a degree of 158. Eight cases moved to helper functions, and the same
// measure gives 433 and 199. When this test fails, look first at the register
// count of `node()` (`node --print-bytecode`): it fell from 216 to 140.
//
// ROADMAP CE-320.2.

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
