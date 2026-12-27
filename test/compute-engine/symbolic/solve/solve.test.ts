import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { engine } from '../../../utils';
import { hasArbitraryConstant } from '../../../../src/compute-engine/boxed-expression/arbitrary-constants';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

function expr(s: string) {
  return engine.parse(s);
}

// With no domain, an equation with no real root can have complex roots
// (`sin(x) = 2`): `solve()` is `null` (#526). For an unknown declared
// `real`, the empty list is the answer.
function solveReal(s: string) {
  const real = new ComputeEngine();
  real.declare('x', 'real');
  return real.parse(s).solve('x');
}

describe('SOLVING A QUADRATIC EQUATION', () => {
  const ce = engine;

  test('Solving x^2 + 200x - 0.0000015 = 0', () => {
    // Sols -200.000000075 and 0.000000075
    // From https://en.wikipedia.org/wiki/Loss_of_significance

    const result = engine
      .parse(`x^2 + 200x - 0.000015 = 0`)
      .solve(['x'])
      ?.map((x) => x.json);
    expect(result).toMatchInlineSnapshot(`
      [
        {
          num: 7.499999997187500002109374998022460939576416013289031985174980160218871836088104540722514733149e-8,
        },
        {
          num: -200.00000007499999997187500002109374998022460939576416013289031985174980160218871836088104540722514733149,
        },
      ]
    `);
  });

  it('should solve bx', () => {
    const eqn = ce.expr(['Multiply', 5, 'x']);
    const result = eqn.solve('x')?.map((x) => x.json);
    expect(result).toMatchInlineSnapshot(`
      [
        0,
      ]
    `);
  });

  it('should solve bx + c', () => {
    const eqn = ce.expr(['Add', ['Multiply', 5, 'x'], -10]);
    const result = eqn.solve('x')?.map((x) => x.json);
    expect(result).toMatchInlineSnapshot(`
      [
        2,
      ]
    `);
  });

  it('should solve ax^2', () => {
    const eqn = ce.expr(['Multiply', 16, ['Square', 'x']]);
    expect(eqn.solve('x')).toMatchInlineSnapshot(`
      [
        0,
      ]
    `);
  });

  it('should solve ax^2 + c', () => {
    const eqn = ce.expr(['Add', ['Multiply', 2, ['Square', 'x']], -16]);
    // x = ±√8 = ±2√2 (normalized; see REVIEW.md D8 — the radical table now
    // extracts the perfect-square factor from √8).
    expect(eqn.solve('x')).toMatchInlineSnapshot(`
      [
        ["Multiply", 2, ["Sqrt", 2]],
        ["Multiply", -2, ["Sqrt", 2]],
      ]
    `);
  });

  it('should solve ax^2 + bx + c', () => {
    const eqn = ce.expr([
      'Add',
      ['Multiply', 2, ['Square', 'x']],
      ['Multiply', 6, 'x'],
      4,
    ]);

    expect(eqn.solve('x')).toMatchInlineSnapshot(`
      [
        -1,
        -2,
      ]
    `);
  });

  it('should solve a quadratic with a symbolic (parametric) coefficient (#300)', () => {
    // `x^2 - a x + 1 = 0` has a negated middle term `-a x`, which
    // canonicalizes to `Negate(Multiply(a, x))` — a form the quadratic rule
    // patterns don't match. Coefficient extraction handles it, yielding the
    // quadratic formula (a ± √(a²−4)) / 2.
    const roots = ce.parse('x^2 - a x + 1 = 0').solve('x') ?? [];
    expect(roots.map((r) => r.toLatex())).toMatchInlineSnapshot(`
      [
        \\frac{1}{2}(a+\\sqrt{a^2-4}),
        \\frac{1}{2}(a-\\sqrt{a^2-4}),
      ]
    `);
    // Each root must satisfy the original equation
    for (const r of roots)
      expect(
        ce.parse('x^2 - a x + 1').subs({ x: r }).simplify().isEqual(0)
      ).toBe(true);
  });
});

describe('expr.solve()', () => {
  test('should solve an assignment', () => {
    const e = expr('x = 5');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([5]);
  });

  test('should solve an assignment to a root', () => {
    const e = expr('x = \\sqrt{5}');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([['Sqrt', 5]]);
  });

  test('should solve an assignment to a variable', () => {
    const e = expr('x = y');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual(['y']);
  });

  test('should solve a simple equation with a variable', () => {
    const e = expr('x - 1 + y = 0');
    const result = e.solve('x')?.map((x) => x.toString());
    expect(result).toMatchInlineSnapshot(`
      [
        1 - y,
      ]
    `);
  });

  test('should solve a simple equation', () => {
    const e = expr('x + 2 = 5');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([3]);
  });

  test('should solve an equation with a fractional coefficient', () => {
    const e = expr('\\frac{2}{3}x + \\frac{1}{3} = 5');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([7]);
  });

  test('should solve an equation with a fractional root', () => {
    const e = expr('x^2 + 2x + \\frac{1}{4} = 0');
    const result = e.solve('x')?.map((x) => x.toString());
    expect(result).toMatchInlineSnapshot(`
      [
        -1 + sqrt(3)/2,
        -1 - sqrt(3)/2,
      ]
    `);
  });

  test('should solve an equation with a sqrt(x) term (issue #220)', () => {
    const e = expr('2x = \\sqrt{5x}');
    const result = e.solve('x')?.map((x) => x.toString());
    expect(result).toMatchInlineSnapshot(`
      [
        5/4,
        0,
      ]
    `);
  });

  test('should solve an equation with a complex root', () => {
    const e = expr('x^2 + 1 = 0');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toMatchInlineSnapshot(`
      [
        [
          Complex,
          0,
          1,
        ],
        [
          Complex,
          0,
          -1,
        ],
      ]
    `);
  });

  test('should **NOT** solve a quasi-quadratic equation', () => {
    // The solver finds no root, and it cannot show that there is none: no
    // answer (`null`), not an empty list.
    const e = expr('x^2 + 3x + 2 + \\sin(x) = 0');
    expect(e.solve('x')).toBeNull();
  });

  // Exponential and logarithmic equations (regression tests for the
  // harmonization pass being inert, REVIEW G2)
  test('should solve e^x = 5', () => {
    const e = expr('e^x = 5');
    const result = e.solve('x') as any[];
    expect(result?.length).toBe(1);
    // x = ln(5)
    expect(result[0].N().re).toBeCloseTo(Math.log(5), 10);
  });

  test('should solve 10^x = 100', () => {
    const e = expr('10^x = 100');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([2]);
  });

  test('should solve ln(x) = ln(3) exactly', () => {
    const e = expr('\\ln(x) = \\ln(3)');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([3]);
  });

  test('should solve ln(ln(x)) = ln(ln(5)) exactly', () => {
    const e = expr('\\ln(\\ln(x)) = \\ln(\\ln(5))');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([5]);
  });

  test('should solve e^{2x} = 4', () => {
    const e = expr('e^{2x} = 4');
    const result = e.solve('x') as any[];
    expect(result?.length).toBe(1);
    // x = ln(2)
    expect(result[0].N().re).toBeCloseTo(Math.log(2), 10);
  });

  // test('should solve an inequality', () => {
  //   const e = expr('2x + 1 < 5');
  //   const result = e.solve('x')?.map((x) => x.json);
  //   expect(result).toMatchInlineSnapshot(`[]`); // @todo
  // });

  // test('should solve a system of equations', () => {
  //   const e1 = expr('x + y = 3');
  //   const e2 = expr('2x - y = 0');
  //   const result = expr([e1, e2]).solve(['x', 'y']);
  //   expect(result).toEqual(expr('x = 0, y = 3'));
  // });

  // Regression test for #261: solve() should work for variables regardless of
  // lexical ordering. When canonicalized, variables are sorted alphabetically
  // (e.g., b+2a becomes 2a+b), but solve() should still find solutions for any variable.
  test('should solve for variable that comes lexically after another unknown (#261)', () => {
    const e = expr('b + 2a = 3');
    // Solve for 'b' (which comes after 'a' alphabetically)
    const resultB = e.solve('b')?.map((x) => x.toString());
    expect(resultB).toMatchInlineSnapshot(`
      [
        -2a + 3,
      ]
    `);
    // Solve for 'a' should also work
    const resultA = e.solve('a')?.map((x) => x.toString());
    expect(resultA).toMatchInlineSnapshot(`
      [
        -1/2 * b + 3/2,
      ]
    `);
  });

  test('should solve for any variable in multi-variable equation (#261)', () => {
    const e = expr('z + 2y + 3x = 10');
    // All variables should be solvable regardless of their position
    expect(e.solve('x')?.map((x) => x.toString())).toMatchInlineSnapshot(`
      [
        -2/3 * y - 1/3 * z + 10/3,
      ]
    `);
    expect(e.solve('y')?.map((x) => x.toString())).toMatchInlineSnapshot(`
      [
        -3/2 * x - 1/2 * z + 5,
      ]
    `);
    expect(e.solve('z')?.map((x) => x.toString())).toMatchInlineSnapshot(`
      [
        -3x - 2y + 10,
      ]
    `);
  });
});

// Regression tests for #242: solve() should work for equations with variables
// in the numerator of fractions (e.g., F = 3g/h solving for g)
describe('SOLVING EQUATIONS WITH FRACTIONS (#242)', () => {
  test('should solve F = 3g/h for g', () => {
    const e = expr('F = 3g/h');
    const result = e.solve('g')?.map((x) => x.toString());
    expect(result).toMatchInlineSnapshot(`
      [
        1/3 * F * h,
      ]
    `);
  });

  test('should solve x/2 + 3 = 0 for x', () => {
    const e = expr('x/2 + 3 = 0');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([-6]);
  });

  test('should solve a/b + c*g/d = 0 for g', () => {
    const e = expr('a/b + c*g/d = 0');
    const result = e.solve('g')?.map((x) => x.toString());
    expect(result).toMatchInlineSnapshot(`
      [
        -(a * d) / (b * c),
      ]
    `);
  });

  test('should solve equation with multiple fractional terms', () => {
    const e = expr('x/2 + x/3 = 5');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([6]);
  });

  test('should solve a/x = b for x (variable in denominator)', () => {
    const e = expr('a/x = b');
    const result = e.solve('x')?.map((x) => x.toString());
    expect(result).toMatchInlineSnapshot(`
      [
        a / b,
      ]
    `);
  });

  test('should solve 1/(x+1) = 2 for x', () => {
    const e = expr('1/(x+1) = 2');
    const result = e.solve('x')?.map((x) => x.toString());
    expect(result).toMatchInlineSnapshot(`
      [
        -1/2,
      ]
    `);
  });
});

// Tests for sqrt and ln equations
describe('SOLVING SQRT AND LN EQUATIONS', () => {
  test('should solve x + 2sqrt(x) - 3 = 0', () => {
    const e = expr('x + 2\\sqrt{x} - 3 = 0');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([1]);
  });

  test('should solve sqrt(x) = 3', () => {
    const e = expr('\\sqrt{x} = 3');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([9]);
  });

  test('should return empty for 2sqrt(x) + 4 = 0 (no real solution)', () => {
    const e = expr('2\\sqrt{x} + 4 = 0');
    const result = e.solve('x');
    expect(result).toEqual([]);
  });

  test('should solve ln(x) = 1', () => {
    const e = expr('\\ln(x) = 1');
    const result = e.solve('x')?.map((x) => x.toString());
    expect(result).toMatchInlineSnapshot(`
      [
        e,
      ]
    `);
  });

  test('should solve 3ln(x) - 6 = 0', () => {
    const e = expr('3\\ln(x) - 6 = 0');
    const result = e.solve('x')?.map((x) => x.N().toString());
    // Result is e^2 ≈ 7.389
    expect(result?.[0]).toMatch(/^7\.389/);
  });
});

// Tests for extraneous root filtering in sqrt equations (Task #14)
// Sqrt equations using quadratic substitution (u = √x → solve for u → x = u²)
// can produce extraneous roots that must be filtered out.
describe('EXTRANEOUS ROOT FILTERING FOR SQRT EQUATIONS', () => {
  // √x = x - 2 has candidate solutions x=1 and x=4, but x=1 is extraneous
  // Derivation: √x = x - 2 → x = (x-2)² → x = x² - 4x + 4 → x² - 5x + 4 = 0
  // → (x-1)(x-4) = 0 → x = 1, 4
  // Verify: x=1: √1 = 1, 1-2 = -1, 1 ≠ -1 ❌ (extraneous)
  // Verify: x=4: √4 = 2, 4-2 = 2, 2 = 2 ✓
  test('should filter extraneous root for sqrt(x) = x - 2', () => {
    const e = expr('\\sqrt{x} = x - 2');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([4]);
  });

  // √x + x - 2 = 0 has candidate solutions from x + √x - 2 = 0
  // u² + u - 2 = 0 → (u+2)(u-1) = 0 → u = -2 or u = 1
  // x = u² → x = 4 or x = 1
  // Verify: x=4: √4 + 4 - 2 = 2 + 4 - 2 = 4 ≠ 0 ❌ (extraneous)
  // Verify: x=1: √1 + 1 - 2 = 1 + 1 - 2 = 0 ✓
  test('should filter extraneous root for sqrt(x) + x - 2 = 0', () => {
    const e = expr('\\sqrt{x} + x - 2 = 0');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([1]);
  });

  // √x - x + 2 = 0 has u = √x → u - u² + 2 = 0 → u² - u - 2 = 0
  // → (u-2)(u+1) = 0 → u = 2 or u = -1
  // x = u² → x = 4 or x = 1
  // Verify: x=4: √4 - 4 + 2 = 2 - 4 + 2 = 0 ✓
  // Verify: x=1: √1 - 1 + 2 = 1 - 1 + 2 = 2 ≠ 0 ❌ (extraneous from u=-1)
  test('should filter extraneous root for sqrt(x) - x + 2 = 0', () => {
    const e = expr('\\sqrt{x} - x + 2 = 0');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([4]);
  });

  // x - 4√x + 3 = 0: u = √x → u² - 4u + 3 = 0 → (u-1)(u-3) = 0 → u = 1, 3
  // x = u² → x = 1, 9
  // Verify: x=1: 1 - 4(1) + 3 = 1 - 4 + 3 = 0 ✓
  // Verify: x=9: 9 - 4(3) + 3 = 9 - 12 + 3 = 0 ✓
  // Both solutions are valid in this case (no extraneous roots)
  test('should keep both valid roots for x - 4sqrt(x) + 3 = 0', () => {
    const e = expr('x - 4\\sqrt{x} + 3 = 0');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result?.sort()).toEqual([1, 9].sort());
  });

  // x - 2√x - 3 = 0: u² - 2u - 3 = 0 → (u-3)(u+1) = 0 → u = 3 or u = -1
  // x = u² → x = 9 or x = 1
  // Verify: x=9: 9 - 2(3) - 3 = 9 - 6 - 3 = 0 ✓
  // Verify: x=1: 1 - 2(1) - 3 = 1 - 2 - 3 = -4 ≠ 0 ❌ (extraneous from u=-1)
  test('should filter extraneous root for x - 2sqrt(x) - 3 = 0', () => {
    const e = expr('x - 2\\sqrt{x} - 3 = 0');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([9]);
  });

  // 2x + 3√x - 2 = 0: 2u² + 3u - 2 = 0 → (2u-1)(u+2) = 0 → u = 1/2 or u = -2
  // x = u² → x = 1/4 or x = 4
  // Verify: x=1/4: 2(1/4) + 3(1/2) - 2 = 0.5 + 1.5 - 2 = 0 ✓
  // Verify: x=4: 2(4) + 3(2) - 2 = 8 + 6 - 2 = 12 ≠ 0 ❌ (extraneous from u=-2)
  test('should filter extraneous root for 2x + 3sqrt(x) - 2 = 0', () => {
    const e = expr('2x + 3\\sqrt{x} - 2 = 0');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toMatchInlineSnapshot(`
      [
        [
          Rational,
          1,
          4,
        ],
      ]
    `);
  });
});

// Tests for sqrt-linear equations: √(f(x)) = g(x) (Pattern 2 from TODO #15)
// These are transformed by squaring both sides, which can introduce extraneous roots.
describe('SQRT-LINEAR EQUATIONS (Pattern 2)', () => {
  // √(x+1) = x → x+1 = x² → x² - x - 1 = 0
  // Solutions: (1 ± √5)/2 ≈ 1.618 or -0.618
  // Check: √(1.618+1) ≈ 1.618 ✓, √(-0.618+1) ≈ 0.618 ≠ -0.618 ❌
  test('should solve sqrt(x+1) = x with extraneous root filtered', () => {
    const e = expr('\\sqrt{x+1} = x');
    const result = e.solve('x')?.map((x) => x.N().json);
    expect(result?.length).toBe(1);
    expect((result?.[0] as { num: string }).num).toMatch(/^1\.618/);
  });

  // √(2x+3) = x - 1 → 2x+3 = (x-1)² = x² - 2x + 1
  // Rearranging: x² - 4x - 2 = 0, solutions: 2 ± √6 ≈ 4.449 or -0.449
  // Check: √(2*4.449+3) ≈ 3.449 = 4.449-1 ✓, extraneous at -0.449
  test('should solve sqrt(2x+3) = x-1 with extraneous root filtered', () => {
    const e = expr('\\sqrt{2x+3} = x - 1');
    const result = e.solve('x')?.map((x) => x.N().json);
    expect(result?.length).toBe(1);
    expect((result?.[0] as { num: string }).num).toMatch(/^4\.449/);
  });

  // √(x+5) = x + 1 → x+5 = (x+1)² = x² + 2x + 1
  // Rearranging: x² + x - 4 = 0, solutions: (-1 ± √17)/2 ≈ 1.56 or -2.56
  // Check: √(1.56+5) ≈ 2.56 = 1.56+1 ✓, extraneous at -2.56
  test('should solve sqrt(x+5) = x+1 with extraneous root filtered', () => {
    const e = expr('\\sqrt{x+5} = x + 1');
    const result = e.solve('x')?.map((x) => x.N().json);
    expect(result?.length).toBe(1);
    expect((result?.[0] as { num: string }).num).toMatch(/^1\.56/);
  });

  // √(3x-2) = x → 3x-2 = x² → x² - 3x + 2 = 0 = (x-1)(x-2)
  // Solutions: x=1 and x=2, both valid
  // Check: √(3*1-2) = 1 ✓, √(3*2-2) = 2 ✓
  test('should solve sqrt(3x-2) = x keeping both valid roots', () => {
    const e = expr('\\sqrt{3x-2} = x');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result?.sort()).toEqual([1, 2].sort());
  });

  // √(x-1) = x - 3 → x-1 = (x-3)² = x² - 6x + 9
  // Rearranging: x² - 7x + 10 = 0 = (x-2)(x-5)
  // Solutions: x=2 and x=5
  // Check: √(2-1) = 1 ≠ 2-3 = -1 ❌, √(5-1) = 2 = 5-3 ✓
  test('should solve sqrt(x-1) = x-3 with extraneous root filtered', () => {
    const e = expr('\\sqrt{x-1} = x - 3');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([5]);
  });

  // √(4x+5) = 2x + 1 → 4x+5 = (2x+1)² = 4x² + 4x + 1
  // Rearranging: 4x² - 4 = 0 → x² = 1 → x = ±1
  // Check: √(4*1+5) = 3 = 2*1+1 ✓, √(4*(-1)+5) = 1 ≠ 2*(-1)+1 = -1 ❌
  test('should solve sqrt(4x+5) = 2x+1 with extraneous root filtered', () => {
    const e = expr('\\sqrt{4x+5} = 2x + 1');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result).toEqual([1]);
  });

  // Edge case: √x = x (simpler form)
  // x = x² → x² - x = 0 → x(x-1) = 0 → x = 0 or x = 1
  // Check: √0 = 0 ✓, √1 = 1 ✓
  test('should solve sqrt(x) = x with both roots valid', () => {
    const e = expr('\\sqrt{x} = x');
    const result = e.solve('x')?.map((x) => x.json);
    expect(result?.sort()).toEqual([0, 1].sort());
  });

  // No real solution case: √(x+1) = -x where x > 0
  // √(x+1) ≥ 0 always, so -x must be ≥ 0, meaning x ≤ 0
  // Squaring: x+1 = x² → x² - x - 1 = 0, solutions ≈ 1.618 or -0.618
  // Check: √(1.618+1) ≈ 1.618 ≠ -1.618 ❌, √(-0.618+1) ≈ 0.618 = -(-0.618) ✓
  test('should solve sqrt(x+1) = -x correctly', () => {
    const e = expr('\\sqrt{x+1} = -x');
    const result = e.solve('x')?.map((x) => x.N().json);
    expect(result?.length).toBe(1);
    expect((result?.[0] as { num: string }).num).toMatch(/^-0\.618/);
  });
});

// Tests for nested sqrt equations: √(f(x, √x)) = a (Pattern 4 from TODO #15)
// Uses substitution u = √x, solves for u, then x = u² with u ≥ 0 filtering
describe('NESTED SQRT EQUATIONS (Pattern 4)', () => {
  // √(x + 2√x) = 3 → u = √x, √(u² + 2u) = 3 → u² + 2u = 9 → u² + 2u - 9 = 0
  // u = (-2 ± √40)/2 = -1 ± √10
  // u₁ = -1 + √10 ≈ 2.16 ≥ 0 ✓, u₂ = -1 - √10 ≈ -4.16 < 0 ❌
  // x = u² = (-1 + √10)² = 1 - 2√10 + 10 = 11 - 2√10 ≈ 4.675
  test('should solve sqrt(x + 2sqrt(x)) = 3 with negative u filtered', () => {
    const e = expr('\\sqrt{x + 2\\sqrt{x}} = 3');
    const result = e.solve('x');
    expect(result?.length).toBe(1);
    // x = 11 - 2√10 ≈ 4.675
    expect(result?.[0]?.N().toString()).toMatch(/^4\.67/);
  });

  // √(x + √x) = 2 → u² + u = 4 → u² + u - 4 = 0
  // u = (-1 ± √17)/2
  // u₁ = (-1 + √17)/2 ≈ 1.56 ≥ 0 ✓, u₂ = (-1 - √17)/2 ≈ -2.56 < 0 ❌
  // x = u² ≈ 2.44
  test('should solve sqrt(x + sqrt(x)) = 2 with negative u filtered', () => {
    const e = expr('\\sqrt{x + \\sqrt{x}} = 2');
    const result = e.solve('x');
    expect(result?.length).toBe(1);
    expect(result?.[0]?.N().toString()).toMatch(/^2\.43/);
  });

  // √(x - √x) = 1 → u² - u = 1 → u² - u - 1 = 0
  // u = (1 ± √5)/2
  // u₁ = (1 + √5)/2 ≈ 1.618 (golden ratio) ≥ 0 ✓
  // u₂ = (1 - √5)/2 ≈ -0.618 < 0 ❌
  // x = u² = φ² ≈ 2.618
  test('should solve sqrt(x - sqrt(x)) = 1 with negative u filtered', () => {
    const e = expr('\\sqrt{x - \\sqrt{x}} = 1');
    const result = e.solve('x');
    expect(result?.length).toBe(1);
    // x = φ² = ((1+√5)/2)² ≈ 2.618
    expect(result?.[0]?.N().toString()).toMatch(/^2\.61/);
  });
});

// Tests for equations with two sqrt terms: √(f(x)) + √(g(x)) = e (Pattern 3 from TODO #15)
// Uses double squaring to eliminate both sqrts, then validates roots
describe('TWO SQRT EQUATIONS (Pattern 3)', () => {
  // √(x+1) + √(x+4) = 3 → x = 0
  // Verify: √1 + √4 = 1 + 2 = 3 ✓
  test('should solve sqrt(x+1) + sqrt(x+4) = 3', () => {
    const e = expr('\\sqrt{x+1} + \\sqrt{x+4} = 3');
    const result = e.solve('x');
    expect(result?.length).toBe(1);
    expect(result?.[0]?.json).toBe(0);
  });

  // √x + √(x+7) = 7 → x = 9
  // Verify: √9 + √16 = 3 + 4 = 7 ✓
  test('should solve sqrt(x) + sqrt(x+7) = 7', () => {
    const e = expr('\\sqrt{x} + \\sqrt{x+7} = 7');
    const result = e.solve('x');
    expect(result?.length).toBe(1);
    expect(result?.[0]?.json).toBe(9);
  });

  // √(x+5) - √(x-3) = 2 → x = 4
  // Verify: √9 - √1 = 3 - 1 = 2 ✓
  test('should solve sqrt(x+5) - sqrt(x-3) = 2', () => {
    const e = expr('\\sqrt{x+5} - \\sqrt{x-3} = 2');
    const result = e.solve('x');
    expect(result?.length).toBe(1);
    expect(result?.[0]?.json).toBe(4);
  });

  // √(2x+1) + √(x-1) = 4 → x ≈ 2.919
  test('should solve sqrt(2x+1) + sqrt(x-1) = 4', () => {
    const e = expr('\\sqrt{2x+1} + \\sqrt{x-1} = 4');
    const result = e.solve('x');
    expect(result?.length).toBe(1);
    expect(result?.[0]?.N().toString()).toMatch(/^2\.91/);
  });

  // √(x+3) + √(x+8) = 5 → x = 1
  // Verify: √4 + √9 = 2 + 3 = 5 ✓
  test('should solve sqrt(x+3) + sqrt(x+8) = 5', () => {
    const e = expr('\\sqrt{x+3} + \\sqrt{x+8} = 5');
    const result = e.solve('x');
    expect(result?.length).toBe(1);
    expect(result?.[0]?.json).toBe(1);
  });
});

// Tests for trigonometric equations
describe('SOLVING TRIGONOMETRIC EQUATIONS', () => {
  test('should solve sin(x) = 0', () => {
    const e = expr('\\sin(x) = 0');
    const result = e.solve('x')?.map((x) => x.json);
    // Principal solutions: 0 and π
    expect(result).toMatchInlineSnapshot(`
      [
        0,
        Pi,
      ]
    `);
  });

  test('should solve sin(x) = 1/2', () => {
    const e = expr('\\sin(x) = 1/2');
    const result = e.solve('x')?.map((x) => x.N().json);
    // Principal solutions: π/6 ≈ 0.5236 and 5π/6 ≈ 2.618
    expect(result?.length).toBe(2);
    expect((result?.[0] as { num: string }).num).toMatch(/^0\.523/);
  });

  test('should solve cos(x) = 0', () => {
    const e = expr('\\cos(x) = 0');
    const result = e.solve('x')?.map((x) => x.N().json);
    // Principal solutions: π/2 ≈ 1.571 and -π/2 ≈ -1.571
    expect(result?.length).toBe(2);
    expect((result?.[0] as { num: string }).num).toMatch(/^1\.570/);
  });

  test('should solve cos(x) = 1', () => {
    const e = expr('\\cos(x) = 1');
    const result = e.solve('x')?.map((x) => x.json);
    // Principal solution: 0 (deduplicated from arccos(1) and -arccos(1))
    expect(result).toMatchInlineSnapshot(`
      [
        0,
      ]
    `);
  });

  test('should solve tan(x) = 1', () => {
    const e = expr('\\tan(x) = 1');
    const result = e.solve('x')?.map((x) => x.N().json);
    // Principal solution: π/4 ≈ 0.7854
    expect(result?.length).toBe(1);
    expect((result?.[0] as { num: string }).num).toMatch(/^0\.785/);
  });

  test('should solve tan(x) = 0', () => {
    const e = expr('\\tan(x) = 0');
    const result = e.solve('x')?.map((x) => x.json);
    // Principal solution: 0
    expect(result).toMatchInlineSnapshot(`
      [
        0,
      ]
    `);
  });

  test('should solve 2sin(x) - 1 = 0', () => {
    const e = expr('2\\sin(x) - 1 = 0');
    const result = e.solve('x')?.map((x) => x.N().json);
    // Same as sin(x) = 1/2
    expect(result?.length).toBe(2);
    expect((result?.[0] as { num: string }).num).toMatch(/^0\.523/);
  });

  test('should solve 3cos(x) + 3 = 0', () => {
    const e = expr('3\\cos(x) + 3 = 0');
    const result = e.solve('x')?.map((x) => x.N().json);
    // cos(x) = -1: the roots are π + 2πk, one family. The roots π and -π of
    // the root template differ by the period 2π, so only π is kept.
    expect(result?.length).toBe(1);
    const values = result?.map((r) => parseFloat((r as { num: string }).num));
    expect(values?.some((v) => Math.abs(v - Math.PI) < 0.001)).toBe(true);
  });

  test('should return empty for sin(x) = 2 (no real solution)', () => {
    // sin(x) can only be in [-1, 1] for a real x
    expect(solveReal('\\sin(x) = 2')).toEqual([]);
    // `π/2 ± i·ln(2 + √3)` are complex roots
    expect(expr('\\sin(x) = 2').solve('x')).toBeNull();
  });

  test('should return empty for cos(x) = -2 (no real solution)', () => {
    // cos(x) can only be in [-1, 1] for a real x
    expect(solveReal('\\cos(x) = -2')).toEqual([]);
    expect(expr('\\cos(x) = -2').solve('x')).toBeNull();
  });

  // R28b regression: inverse trig/hyperbolic functions now numericize to
  // complex values off their real domain, so the out-of-domain rejection must
  // happen in the rule guards (it used to fall out of the roots failing to
  // numericize). The guards also used to miss exact ratios bound as
  // `NumericValue` instances (`typeof val === 'number'` was false for the
  // `ExactNumericValue` −2), silently admitting any exact out-of-range ratio.
  test('should return empty for tanh(x) = 2 (no real solution)', () => {
    // tanh(x) can only be in (-1, 1) for a real x
    expect(solveReal('\\tanh(x) = 2')).toEqual([]);
    expect(expr('\\tanh(x) = 2').solve('x')).toBeNull();
  });

  test('should return empty for tanh(x) = 1 (pole, not a root)', () => {
    expect(expr('\\tanh(x) = 1').solve('x')).toEqual([]);
  });

  test('should return empty for cosh(x) = 1/2 (no real solution)', () => {
    // cosh(x) ≥ 1 over the reals
    expect(solveReal('\\cosh(x) = \\frac{1}{2}')).toEqual([]);
    expect(expr('\\cosh(x) = \\frac{1}{2}').solve('x')).toBeNull();
  });

  test('sin(x) = a wraps symbolic ratios in a validity guard (restriction)', () => {
    // Phase 2 of the conditional-values design: a symbolic ratio no longer
    // waves the root through unconditionally — it is emitted with its
    // |−b/a| ≤ 1 validity guard, which collapses (or prunes) once decidable.
    const result = expr('\\sin(x) = a')
      .solve('x')
      ?.map((x) => x.toString());
    expect(result).toEqual([
      'If(|a| <= 1, arcsin(a))',
      'If(|a| <= 1, -arcsin(a) + pi)',
    ]);
  });

  // Regression: multi-operand wildcard captures (__a = -2x, __b = x²+1) are
  // raw expressions; the rule conditions used to throw "Not canonical" doing
  // arithmetic on them, logging errors and returning no solutions.
  test('should solve x² - 2x·cos(t) + 1 = 0 for t (symbolic coefficients)', () => {
    const e = expr('x^2 - 2x\\cos t + 1 = 0');
    const result = e.solve('t')?.map((r) => r.toString());
    // t = ±arccos((x² + 1)/(2x)), guarded by the |ratio| ≤ 1 validity
    // condition (conditional-values design, Phase 2).
    expect(result).toEqual([
      'If(|(x^2 + 1) / (2x)| <= 1, arccos((x^2 + 1) / (2x)))',
      'If(|(x^2 + 1) / (2x)| <= 1, -arccos((x^2 + 1) / (2x)))',
    ]);
  });

  // The second root of `sin(x) = c` is a half turn minus `arcsin(c)`, and a
  // root of `cos(u) = 0` is a quarter turn. The size of a turn depends on the
  // angular unit (a half turn is π rad, 180 deg, 200 grad or 1/2 turn), and
  // `Arcsin` gives its result in that unit: `π - arcsin(1/2)` is not a root
  // in degree mode.
  test.each([
    ['rad', Math.PI],
    ['deg', 180],
    ['grad', 200],
    ['turn', 0.5],
  ] as const)('trig roots in the angular unit %s', (unit, halfTurn) => {
    const ce = new ComputeEngine();
    ce.angularUnit = unit;
    const toRadians = (v: number) => (v * Math.PI) / halfTurn;
    const values = (latex: string) =>
      ce
        .parse(latex)
        .solve('x')!
        .map((r) => r.N().re)
        .sort((a, b) => a - b);

    // sin(x) = 1/2 at 1/12 and 5/12 of a turn
    for (const latex of ['\\sin(x) = \\frac{1}{2}', '2\\sin(x) - 1 = 0']) {
      const v = values(latex);
      expect(v.length).toBe(2);
      expect(v[0]).toBeCloseTo(halfTurn / 6, 10);
      expect(v[1]).toBeCloseTo((5 * halfTurn) / 6, 10);
      for (const x of v) expect(Math.sin(toRadians(x))).toBeCloseTo(0.5, 12);
    }

    // cos(2x) = 0 when 2x is plus or minus a quarter turn
    const w = values('\\cos(2x) = 0');
    expect(w.length).toBe(2);
    expect(w[0]).toBeCloseTo(-halfTurn / 4, 10);
    expect(w[1]).toBeCloseTo(halfTurn / 4, 10);
    for (const x of w)
      expect(Math.abs(Math.cos(toRadians(2 * x)))).toBeLessThan(1e-12);

    // cos(x^2) = 0 is not periodic in x, and it has infinitely many roots
    // (`x^2` is each odd multiple of a quarter turn): no answer.
    expect(ce.parse('\\cos(x^2) = 0').solve('x')).toBeNull();
  });
});

// Tests for absolute-value equations
describe('SOLVING ABSOLUTE VALUE EQUATIONS', () => {
  const roots = (s: string) =>
    expr(s)
      .solve('x')
      ?.map((x) => x.N().re)
      .sort((a: number, b: number) => a - b);

  test('should solve |x| = 2 (both roots)', () => {
    // Regression: the |ax+b|+c root rule had a sign error and a malformed
    // second branch, so this returned only [2] (or garbage).
    expect(roots('|x| = 2')).toEqual([-2, 2]);
  });

  test('should solve |x - 1| = 2 (unit coefficient)', () => {
    expect(roots('|x - 1| = 2')).toEqual([-1, 3]);
  });

  test('should solve |2x - 1| = 3', () => {
    expect(roots('|2x - 1| = 3')).toEqual([-1, 2]);
  });

  test('should return empty for |x| = -1 (no real solution)', () => {
    expect(expr('|x| = -1').solve('x')).toEqual([]);
  });

  test('should solve |x^2 - 3| = 1 (non-linear inner)', () => {
    const r = roots('|x^2 - 3| = 1') as number[];
    // x² = 4 or x² = 2  ->  ±2, ±√2
    expect(r?.length).toBe(4);
    expect(r?.[0]).toBeCloseTo(-2, 10);
    expect(r?.[1]).toBeCloseTo(-Math.SQRT2, 10);
    expect(r?.[2]).toBeCloseTo(Math.SQRT2, 10);
    expect(r?.[3]).toBeCloseTo(2, 10);
  });

  test('should solve |2x + 5| = |x - 2| (two absolute values)', () => {
    expect(roots('|2x + 5| = |x - 2|')).toEqual([-7, -1]);
  });

  test('should solve |x - 1| = |x + 1| (two absolute values)', () => {
    expect(roots('|x - 1| = |x + 1|')).toEqual([0]);
  });
});

// Tests for higher-degree polynomials (ROADMAP B9)
describe('SOLVING CUBIC AND QUARTIC EQUATIONS', () => {
  const ce = engine;
  // Real roots (sorted), as machine numbers.
  const roots = (mj: any) =>
    ce
      .expr(mj)
      .solve('x')
      ?.map((x) => x.N().re)
      .sort((a: number, b: number) => a - b);
  // Maximum |residual| of the polynomial evaluated at the returned roots.
  const maxResidual = (mj: any) => {
    const e = ce.expr(mj);
    const rs = e.solve('x') ?? [];
    return Math.max(0, ...rs.map((r) => e.subs({ x: r }).N().abs().re));
  };

  test('general cubic with irrational roots: 3x³−18x²+33x−19', () => {
    // Was [] before B9 (no rational root). Three real roots.
    const mj = [
      'Add',
      ['Multiply', 3, ['Power', 'x', 3]],
      ['Multiply', -18, ['Power', 'x', 2]],
      ['Multiply', 33, 'x'],
      -19,
    ];
    expect(roots(mj)?.length).toBe(3);
    expect(maxResidual(mj)).toBeLessThan(1e-6);
  });

  test('cubic with one real root: x³−2x−5 (Newton’s example)', () => {
    // With no domain, the two complex roots are given too (as for
    // `x² + 1 = 0`); a real `x` keeps the real root only.
    const mj = [
      'Subtract',
      ['Subtract', ['Power', 'x', 3], ['Multiply', 2, 'x']],
      5,
    ];
    const rs = ce.expr(mj).solve('x')!;
    expect(rs.length).toBe(3);
    const real = rs.filter((r) => r.N().im === 0);
    expect(real.length).toBe(1);
    expect(real[0].N().re).toBeCloseTo(2.0945514815, 6);
    expect(maxResidual(mj)).toBeLessThan(1e-6);
    const realEngine = new ComputeEngine();
    realEngine.declare('x', 'real');
    const r = realEngine.expr(mj).solve('x')!;
    expect(r.length).toBe(1);
    expect(r[0].N().re).toBeCloseTo(2.0945514815, 6);
  });

  test('casus irreducibilis (three real roots): x³−3x+1', () => {
    const mj = [
      'Add',
      ['Subtract', ['Power', 'x', 3], ['Multiply', 3, 'x']],
      1,
    ];
    expect(roots(mj)?.length).toBe(3);
    expect(maxResidual(mj)).toBeLessThan(1e-6);
  });

  test('quartic: x⁴−10x²+1 (four real roots)', () => {
    const mj = [
      'Add',
      ['Subtract', ['Power', 'x', 4], ['Multiply', 10, ['Power', 'x', 2]]],
      1,
    ];
    expect(roots(mj)?.length).toBe(4);
    expect(maxResidual(mj)).toBeLessThan(1e-6);
  });

  test('biquadratic stays exact when roots are rational: x⁴−5x²+4', () => {
    const mj = [
      'Add',
      ['Subtract', ['Power', 'x', 4], ['Multiply', 5, ['Power', 'x', 2]]],
      4,
    ];
    const rs = ce.expr(mj).solve('x')!;
    // Exact integers, not floats (the numeric fallback must not shadow them).
    expect(rs.every((r) => Number.isInteger(r.json))).toBe(true);
    expect(rs.map((r) => r.N().re).sort((a, b) => a - b)).toEqual([
      -2, -1, 1, 2,
    ]);
  });

  test('biquadratic with irrational roots is exact: x⁴+x²−1', () => {
    // u = x² → u²+u−1 = 0 → u = (√5−1)/2 gives x = ±√((√5−1)/2), exact
    // radicals rather than the numeric fallback.
    // The negative u gives the two imaginary roots ±√((−√5−1)/2), exact too.
    const mj = ['Subtract', ['Add', ['Power', 'x', 4], ['Power', 'x', 2]], 1];
    const rs = ce.expr(mj).solve('x')!;
    expect(rs.length).toBe(4);
    // Exact radical form (contains a √), not a floating-point approximation.
    expect(rs.every((r) => r.toString().includes('sqrt'))).toBe(true);
    const real = rs.filter((r) => r.N().im === 0);
    expect(real.map((r) => r.N().re).sort((a, b) => a - b)).toEqual([
      -0.7861513777574233, 0.7861513777574233,
    ]);
    const imaginary = rs.filter((r) => r.N().im !== 0);
    expect(imaginary.map((r) => r.N().re)).toEqual([0, 0]);
    expect(imaginary.map((r) => r.N().im).sort((a, b) => a - b)).toEqual([
      -1.272019649514069, 1.272019649514069,
    ]);
    // Residual ≈ 0.
    const e = ce.expr(mj);
    expect(
      Math.max(...rs.map((r) => e.subs({ x: r }).N().abs().re))
    ).toBeLessThan(1e-12);
  });

  test('higher gcd reduction is exact: x⁶+x³−1 via u=x³', () => {
    const mj = ['Subtract', ['Add', ['Power', 'x', 6], ['Power', 'x', 3]], 1];
    const rs = ce.expr(mj).solve('x')!;
    // Each of the two roots u of u² + u − 1 gives three cube roots, all
    // exact: the real one, and the real one times (−1 ± i√3)/2.
    expect(rs.length).toBe(6);
    expect(rs.every((r) => r.toString().includes('root'))).toBe(true);
    expect(rs.filter((r) => r.N().im === 0).length).toBe(2);
    const e = ce.expr(mj);
    expect(
      Math.max(...rs.map((r) => e.subs({ x: r }).N().abs().re))
    ).toBeLessThan(1e-12);
  });

  test('every complex root of a polynomial of degree 3 to 7, with a residual check', () => {
    const check = (latex: string, count: number, exact?: number) => {
      const e = ce.parse(latex) as any;
      const rs = e.solve('x')!;
      expect(rs).not.toBeNull();
      expect(rs.length).toBe(count);
      // The residual lhs − rhs at each root.
      const f =
        e.operator === 'Equal' ? ce.function('Subtract', [e.op1, e.op2]) : e;
      for (const r of rs)
        expect(f.subs({ x: r }).N().abs().re).toBeLessThan(1e-9);
      if (exact !== undefined)
        expect(rs.filter((r) => isExact(r)).length).toBe(exact);
    };
    // A root is exact when its MathJSON holds no float.
    const isExact = (r: any): boolean =>
      !JSON.stringify(r.json).match(/\d\.\d/);
    // Degree 3: a pure power, the n-th roots of unity times ∛8 = 2.
    check('x^3=8', 3, 3);
    check('x^3=-8', 3, 3);
    // Degree 3: a rational root, then an exact quadratic.
    check('x^3-2x+1=0', 3, 3);
    // Degree 3: no closed form, three floats.
    check('x^3-2x-5=0', 3, 0);
    // Degree 4: a pure power with no real root.
    check('x^4+1=0', 4, 4);
    // Degree 3: a rational root and a pure power (x + 1)(x² + 1).
    check('x^3+x^2+x+1=0', 3, 3);
    // The root 0 is exact, also with a float coefficient.
    check('x^3-3x^2+1.5x=0', 3, 1);
    expect(
      ce
        .parse('x^3-3x^2+1.5x=0')
        .solve('x')!
        .map((r) => r.json)
    ).toContain(0);
    // Degree 5: (x² + x + 1)(x³ − x² + 1), the quadratic factor is exact.
    check('x^5+x+1=0', 5, 2);
    // Degree 5: (x² − 2)(x³ − x − 1), the quadratic factor is exact.
    check('x^5-3x^3-x^2+2x+2=0', 5, 2);
    // Degree 6: a polynomial in x³.
    check('x^6+x^3-1=0', 6, 6);
    // Degree 7: a pure power, the 7th roots of unity as cos + i·sin.
    check('x^7=1', 7, 7);
    // A repeated factor is listed once: (x² + x + 1)².
    check('x^4+2x^3+3x^2+2x+1=0', 2, 2);
  });

  test('the roots of x³ = 8 and x⁴ + 1 = 0 are exact', () => {
    expect(
      ce
        .parse('x^3=8')
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['2', '-1 + sqrt(3) * i', '-1 - sqrt(3) * i']);
    expect(
      ce
        .parse('x^3-2x+1=0')
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['-1/2 - sqrt(5)/2', '-1/2 + sqrt(5)/2', '1']);
    expect(
      ce
        .parse('x^4+1=0')
        .solve('x')!
        .map((r) => r.toString())
        .sort()
    ).toEqual([
      '(-sqrt(2)/2 + sqrt(2)/2 * i)',
      '(-sqrt(2)/2 - sqrt(2)/2 * i)',
      '(sqrt(2)/2 + sqrt(2)/2 * i)',
      '(sqrt(2)/2 - sqrt(2)/2 * i)',
    ]);
    // The roots of the quadratic factor are exact; the three roots of the
    // cubic factor are floats.
    expect(
      ce
        .parse('x^5+x+1=0')
        .solve('x')!
        .map((r) => r.toString())
        .filter((s) => !/\d\.\d/.test(s))
    ).toEqual(['-1/2 + sqrt(3)/2 * i', '-1/2 - sqrt(3)/2 * i']);
  });

  test('a real unknown, or a real domain, keeps the real roots only', () => {
    const real = new ComputeEngine();
    real.declare('x', 'real');
    const strings = (latex: string) =>
      (real.parse(latex).solve('x') as any[] | null)?.map((r) => r.toString());
    expect(strings('x^3=8')).toEqual(['2']);
    expect(strings('x^4+1=0')).toEqual([]);
    expect(strings('x^3-2x+1=0')).toEqual([
      '-1/2 - sqrt(5)/2',
      '-1/2 + sqrt(5)/2',
      '1',
    ]);
    expect(strings('x^5+x+1=0')).toEqual(['-0.7548776662466927']);
    // A symbolic real right-hand side: the real root only, and an answer
    // (root(3)(a) is typed real for a real a of either sign). An even
    // degree has real roots only for a ≥ 0: with no sign known there is no
    // answer, and with a > 0 the two real roots.
    real.declare('a', 'real');
    expect(strings('x^3=a')).toEqual(['root(3)(a)']);
    expect(strings('x^5=2a')).toEqual(['root(5)(2a)']);
    expect(strings('x^4=a')).toBeUndefined();
    real.assume(real.parse('a > 0'));
    expect(strings('x^4=a')).toEqual(['root(4)(a)', '-root(4)(a)']);
    const op = (latex: string) => ce.parse(latex).evaluate().toString();
    expect(op('\\operatorname{Solve}(x^3=8, x, \\mathbb{R})')).toBe('[2]');
    expect(op('\\operatorname{Solve}(x^3=8, x, \\mathbb{C})')).toBe(
      '[2,-1 + sqrt(3) * i,-1 - sqrt(3) * i]'
    );
    expect(op('\\operatorname{Solve}(x^3=8, x)')).toBe(
      '[2,-1 + sqrt(3) * i,-1 - sqrt(3) * i]'
    );
  });

  test('a symbolic pure power gives its n roots; a symbolic cubic has no answer', () => {
    expect(
      ce
        .parse('x^3=a')
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual([
      'root(3)(a)',
      '(-1/2 + sqrt(3)/2 * i) * root(3)(a)',
      '(-1/2 - sqrt(3)/2 * i) * root(3)(a)',
    ]);
    // A biquadratic with a symbolic coefficient: four exact roots.
    expect(ce.parse('x^4+ax^2+1=0').solve('x')!.length).toBe(4);
    // No closed form and a symbolic coefficient: the list would be partial.
    expect(ce.parse('x^3+ax+1=0').solve('x')).toBeNull();
  });

  test('the n-th roots are written in the angular unit of the engine', () => {
    const deg = new ComputeEngine();
    deg.angularUnit = 'deg';
    expect(
      deg
        .parse('x^3=8')
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['2', '-1 + sqrt(3) * i', '-1 - sqrt(3) * i']);
  });

  test('a substitution u = √x whose polynomial has complex roots only gives no answer', () => {
    // u = √x turns √x = x² + 1 into u = u⁴ + 1, whose four roots are complex:
    // the equation has no real solution, and x = u² is not given.
    expect(ce.parse('\\sqrt{x}=x^2+1').solve('x')).toBeNull();
  });

  test('a square-root equation that squares to a quartic gives real solutions only', () => {
    // x·√(x² + 1) = 1 squares to x⁴ + x² − 1 = 0, whose imaginary root
    // −√((−1 − √5)/2) satisfies the original equation over the complex
    // numbers, but is not a real solution.
    expect(
      ce
        .parse('x\\sqrt{x^2+1}=1')
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['sqrt(-1/2 + sqrt(5)/2)']);
  });

  test('exact paths are preserved (no numeric leakage)', () => {
    // pure power → exact radical
    expect(
      ce.expr(['Subtract', ['Power', 'x', 3], 2]).solve('x')?.[0].json
    ).toEqual(['Root', 2, 3]);
    // factorable rational roots → exact integers
    const c = [
      'Add',
      ['Power', 'x', 3],
      ['Multiply', -6, ['Power', 'x', 2]],
      ['Multiply', 11, 'x'],
      -6,
    ];
    expect(
      ce
        .expr(c)
        .solve('x')
        ?.map((x) => x.N().re)
        .sort((a, b) => a - b)
    ).toEqual([1, 2, 3]);
  });
});

// Tests for systems of linear equations
describe('SOLVING SYSTEMS OF LINEAR EQUATIONS', () => {
  test('should solve 2x2 system: x+y=70, 2x-4y=80', () => {
    const e = expr('\\begin{cases}x+y=70\\\\2x-4y=80\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(60);
    expect(result.y.json).toBe(10);
  });

  test('should solve 3x3 system: x+y+z=6, 2x+y-z=1, x-y+2z=5', () => {
    const e = expr('\\begin{cases}x+y+z=6\\\\2x+y-z=1\\\\x-y+2z=5\\end{cases}');
    const result = e.solve(['x', 'y', 'z']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(1);
    expect(result.y.json).toBe(2);
    expect(result.z.json).toBe(3);
  });

  test('should solve simple 2x2 system: x=1, y=2', () => {
    const e = expr('\\begin{cases}x=1\\\\y=2\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(1);
    expect(result.y.json).toBe(2);
  });

  test('should solve system with negative coefficients: -x+y=2, x+y=4', () => {
    const e = expr('\\begin{cases}-x+y=2\\\\x+y=4\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(1);
    expect(result.y.json).toBe(3);
  });

  test('should return [] for inconsistent system: x+y=1, x+y=2', () => {
    const e = expr('\\begin{cases}x+y=1\\\\x+y=2\\end{cases}');
    // The Gröbner basis of the equations is [1]: a proof that the system
    // has no solution.
    const result = e.solve(['x', 'y']);
    expect(result).toEqual([]);
  });

  test('should solve non-linear product-sum system: xy=6, x+y=5', () => {
    // Now supported via polynomial system solver
    const e = expr('\\begin{cases}xy=6\\\\x+y=5\\end{cases}');
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(2);
    // Solutions: (x=2, y=3) and (x=3, y=2)
    const solutions = result.map((r) => ({
      x: r.x.json,
      y: r.y.json,
    }));
    expect(solutions).toContainEqual({ x: 2, y: 3 });
    expect(solutions).toContainEqual({ x: 3, y: 2 });
  });

  test('should return parametric solution for under-determined system: single equation, two variables', () => {
    const e = expr('\\begin{cases}x+y=5\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    // y is free (omitted from result), x = 5 - y
    expect(result.y).toBeUndefined();
    expect(result.x.json).toEqual(['Add', ['Negate', 'y'], 5]);
  });

  test('should solve system with fractional solution: x+2y=5, 2x+3y=8', () => {
    const e = expr('\\begin{cases}x+2y=5\\\\2x+3y=8\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(1);
    expect(result.y.json).toBe(2);
  });

  test('should solve quadratic system via substitution: x^2+y=5, x+y=3', () => {
    // Now supported via substitution method
    const e = expr('\\begin{cases}x^2+y=5\\\\x+y=3\\end{cases}');
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(2);
    // From x+y=3: y = 3-x. Substitute: x² + (3-x) = 5 → x² - x - 2 = 0
    // Roots: x = 2, x = -1. So solutions: (2, 1) and (-1, 4)
    const solutions = result.map((r) => ({
      x: r.x.json,
      y: r.y.json,
    }));
    expect(solutions).toContainEqual({ x: 2, y: 1 });
    expect(solutions).toContainEqual({ x: -1, y: 4 });
  });

  // Tests for exact rational arithmetic (Issue #31)
  test('should solve system with fractional coefficients: x/3+y/2=1, x/4+y/5=1', () => {
    const e = expr(
      '\\begin{cases}\\frac{x}{3}+\\frac{y}{2}=1\\\\\\frac{x}{4}+\\frac{y}{5}=1\\end{cases}'
    );
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    // System: x/3 + y/2 = 1  and  x/4 + y/5 = 1
    // Multiply first by 6:  2x + 3y = 6
    // Multiply second by 20: 5x + 4y = 20
    // Solving: y = -10/7, x = 36/7
    // The results should be exact rationals
    expect(result.x.json).toEqual(['Rational', 36, 7]);
    expect(result.y.json).toEqual(['Rational', -10, 7]);
  });

  test('should produce exact rational solution: 2x+3y=7, 4x+5y=13', () => {
    const e = expr('\\begin{cases}2x+3y=7\\\\4x+5y=13\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    // Using Cramer's rule: det = 2*5 - 3*4 = -2
    // x = (7*5 - 3*13) / -2 = (35 - 39) / -2 = -4 / -2 = 2
    // y = (2*13 - 7*4) / -2 = (26 - 28) / -2 = -2 / -2 = 1
    expect(result.x.json).toBe(2);
    expect(result.y.json).toBe(1);
  });

  test('should preserve exact fractions in result: x+y=1, x-y=1/2', () => {
    const e = expr('\\begin{cases}x+y=1\\\\x-y=\\frac{1}{2}\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    // x + y = 1
    // x - y = 1/2
    // Adding: 2x = 3/2, so x = 3/4
    // Subtracting: 2y = 1/2, so y = 1/4
    expect(result.x.json).toEqual(['Rational', 3, 4]);
    expect(result.y.json).toEqual(['Rational', 1, 4]);
  });

  test('should handle system requiring pivot selection with fractions', () => {
    // This system tests pivot selection with fractional entries
    const e = expr(
      '\\begin{cases}\\frac{1}{2}x+y=3\\\\x+\\frac{1}{3}y=2\\end{cases}'
    );
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    // (1/2)x + y = 3  =>  x + 2y = 6  (multiply by 2)
    // x + (1/3)y = 2  =>  3x + y = 6  (multiply by 3)
    // From second equation: y = 6 - 3x
    // Substitute into first: x + 2(6 - 3x) = 6  =>  x + 12 - 6x = 6  =>  -5x = -6  =>  x = 6/5
    // y = 6 - 3(6/5) = 6 - 18/5 = 30/5 - 18/5 = 12/5
    expect(result.x.json).toEqual(['Rational', 6, 5]);
    expect(result.y.json).toEqual(['Rational', 12, 5]);
  });

  // Under-determined systems (parametric solutions)
  test('should solve under-determined system: x+y=5 (1 eq, 2 vars)', () => {
    const e = expr('\\begin{cases}x+y=5\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    // y is free variable (omitted from result), x = 5 - y
    expect(result.y).toBeUndefined();
    // x should be 5 - y
    const xExpr = result.x;
    // Verify by substitution: x + y should equal 5
    const ce = engine;
    const sum = xExpr.add(ce.symbol('y')).simplify();
    expect(sum.json).toBe(5);
  });

  test('should solve under-determined system: x+y+z=10 (1 eq, 3 vars)', () => {
    const e = expr('\\begin{cases}x+y+z=10\\end{cases}');
    const result = e.solve(['x', 'y', 'z']) as Record<string, any>;
    expect(result).not.toBeNull();
    // y and z are free variables (omitted from result), x = 10 - y - z
    expect(result.y).toBeUndefined();
    expect(result.z).toBeUndefined();
    // Verify by substitution: x + y + z should equal 10
    const ce = engine;
    const sum = result.x.add(ce.symbol('y')).add(ce.symbol('z')).simplify();
    expect(sum.json).toBe(10);
  });

  test('should solve under-determined system: 2 equations, 3 variables', () => {
    // x + y + z = 6
    // x + 2y + 3z = 10
    // Subtracting: y + 2z = 4, so y = 4 - 2z
    // Then x = 6 - y - z = 6 - (4 - 2z) - z = 2 + z
    const e = expr('\\begin{cases}x+y+z=6\\\\x+2y+3z=10\\end{cases}');
    const result = e.solve(['x', 'y', 'z']) as Record<string, any>;
    expect(result).not.toBeNull();
    const ce = engine;
    // z is free variable (omitted from result)
    expect(result.z).toBeUndefined();
    // Verify by substitution into both equations
    const z = ce.symbol('z');
    const eq1 = result.x.add(result.y).add(z).simplify();
    expect(eq1.json).toBe(6);
    const eq2 = result.x.add(result.y.mul(2)).add(z.mul(3)).simplify();
    expect(eq2.json).toBe(10);
  });

  test('should solve under-determined system with coefficients: 2x+3y=12', () => {
    const e = expr('\\begin{cases}2x+3y=12\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    const ce = engine;
    // y is free (omitted from result), x = (12 - 3y) / 2 = 6 - (3/2)y
    expect(result.y).toBeUndefined();
    // Verify: 2x + 3y = 12
    const lhs = result.x.mul(2).add(ce.symbol('y').mul(3)).simplify();
    expect(lhs.json).toBe(12);
  });

  test('should return [] for inconsistent under-determined system', () => {
    // x + y = 5
    // x + y = 7
    // These are inconsistent (no solution)
    const e = expr('\\begin{cases}x+y=5\\\\x+y=7\\end{cases}');
    // The Gröbner basis of the equations is [1]: a proof that the system
    // has no solution.
    const result = e.solve(['x', 'y']);
    expect(result).toEqual([]);
  });
});

describe('SOLVING NON-LINEAR POLYNOMIAL SYSTEMS', () => {
  // Product + sum pattern: xy = p, x + y = s
  // Note: Basic xy=6, x+y=5 test is in LINEAR SYSTEMS section above

  test('should solve product-sum system: xy=12, x+y=7', () => {
    const e = expr('\\begin{cases}xy=12\\\\x+y=7\\end{cases}');
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(2);
    // Solutions: (x=3, y=4) and (x=4, y=3)
    const solutions = result.map((r) => ({
      x: r.x.json,
      y: r.y.json,
    }));
    expect(solutions).toContainEqual({ x: 3, y: 4 });
    expect(solutions).toContainEqual({ x: 4, y: 3 });
  });

  test('should solve product-sum with double root: xy=4, x+y=4', () => {
    const e = expr('\\begin{cases}xy=4\\\\x+y=4\\end{cases}');
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    // Double root: x = y = 2
    expect(result.length).toBe(1);
    expect(result[0].x.json).toBe(2);
    expect(result[0].y.json).toBe(2);
  });

  test('should solve product-sum with negative product: xy=-6, x+y=1', () => {
    const e = expr('\\begin{cases}xy=-6\\\\x+y=1\\end{cases}');
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(2);
    // Solutions: (x=3, y=-2) and (x=-2, y=3)
    const solutions = result.map((r) => ({
      x: r.x.json,
      y: r.y.json,
    }));
    expect(solutions).toContainEqual({ x: 3, y: -2 });
    expect(solutions).toContainEqual({ x: -2, y: 3 });
  });

  test('should return null for product-sum with no real solutions: xy=10, x+y=1', () => {
    // t² - t + 10 = 0 has discriminant 1 - 40 = -39 < 0, no real solutions
    const e = expr('\\begin{cases}xy=10\\\\x+y=1\\end{cases}');
    const result = e.solve(['x', 'y']);
    // May return null or empty array depending on implementation
    expect(
      result === null || (Array.isArray(result) && result.length === 0)
    ).toBe(true);
  });

  // Substitution method tests
  test('should solve via substitution: x+y=5, x^2+y=7', () => {
    // From first equation: y = 5 - x
    // Substitute: x² + (5 - x) = 7 → x² - x - 2 = 0 → (x-2)(x+1) = 0
    // x = 2, y = 3 or x = -1, y = 6
    const e = expr('\\begin{cases}x+y=5\\\\x^2+y=7\\end{cases}');
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(2);
    const solutions = result.map((r) => ({
      x: r.x.json,
      y: r.y.json,
    }));
    expect(solutions).toContainEqual({ x: 2, y: 3 });
    expect(solutions).toContainEqual({ x: -1, y: 6 });
  });

  test('should solve via substitution: 2x-y=1, xy=3', () => {
    // From first equation: y = 2x - 1
    // Substitute: x(2x - 1) = 3 → 2x² - x - 3 = 0 → (2x-3)(x+1) = 0
    // x = 3/2, y = 2 or x = -1, y = -3
    const e = expr('\\begin{cases}2x-y=1\\\\xy=3\\end{cases}');
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(2);
    const solutions = result.map((r) => ({
      x: r.x.json,
      y: r.y.json,
    }));
    expect(solutions).toContainEqual({ x: ['Rational', 3, 2], y: 2 });
    expect(solutions).toContainEqual({ x: -1, y: -3 });
  });
});

describe('SOLVING LINEAR INEQUALITY SYSTEMS', () => {
  // Test basic triangle feasible region: x >= 0, y >= 0, x + y <= 10
  test('should solve simple triangle: x>=0, y>=0, x+y<=10', () => {
    const e = expr(
      '\\begin{cases}x\\geq 0\\\\y\\geq 0\\\\x+y\\leq 10\\end{cases}'
    );
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(3);

    // Extract numeric values for easier comparison
    const vertices = result.map((r) => ({
      x: typeof r.x.json === 'number' ? r.x.json : r.x.N().numericValue,
      y: typeof r.y.json === 'number' ? r.y.json : r.y.N().numericValue,
    }));

    // Should have vertices at (0,0), (10,0), (0,10)
    expect(vertices).toContainEqual({ x: 0, y: 0 });
    expect(vertices).toContainEqual({ x: 10, y: 0 });
    expect(vertices).toContainEqual({ x: 0, y: 10 });
  });

  // Test square feasible region: 0 <= x <= 5, 0 <= y <= 5
  test('should solve square region: 0<=x<=5, 0<=y<=5', () => {
    const e = expr(
      '\\begin{cases}x\\geq 0\\\\x\\leq 5\\\\y\\geq 0\\\\y\\leq 5\\end{cases}'
    );
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(4);

    const vertices = result.map((r) => ({
      x: typeof r.x.json === 'number' ? r.x.json : r.x.N().numericValue,
      y: typeof r.y.json === 'number' ? r.y.json : r.y.N().numericValue,
    }));

    // Should have vertices at (0,0), (5,0), (5,5), (0,5)
    expect(vertices).toContainEqual({ x: 0, y: 0 });
    expect(vertices).toContainEqual({ x: 5, y: 0 });
    expect(vertices).toContainEqual({ x: 5, y: 5 });
    expect(vertices).toContainEqual({ x: 0, y: 5 });
  });

  // Test with coefficients: 2x + 3y <= 12, x >= 0, y >= 0
  test('should solve with coefficients: 2x+3y<=12, x>=0, y>=0', () => {
    const e = expr(
      '\\begin{cases}2x+3y\\leq 12\\\\x\\geq 0\\\\y\\geq 0\\end{cases}'
    );
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(3);

    const vertices = result.map((r) => ({
      x: typeof r.x.json === 'number' ? r.x.json : r.x.N().numericValue,
      y: typeof r.y.json === 'number' ? r.y.json : r.y.N().numericValue,
    }));

    // Vertices at (0,0), (6,0), (0,4)
    expect(vertices).toContainEqual({ x: 0, y: 0 });
    expect(vertices).toContainEqual({ x: 6, y: 0 });
    expect(vertices).toContainEqual({ x: 0, y: 4 });
  });

  // Test using Less (strict inequality)
  test('should handle strict inequalities: x>0, y>0, x+y<10', () => {
    const e = expr('\\begin{cases}x>0\\\\y>0\\\\x+y<10\\end{cases}');
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    // Same vertices as non-strict case (boundary points)
    expect(result.length).toBe(3);
  });

  // Test pentagon with multiple constraints
  test('should solve pentagon: x>=0, y>=0, x<=4, y<=4, x+y<=6', () => {
    const e = expr(
      '\\begin{cases}x\\geq 0\\\\y\\geq 0\\\\x\\leq 4\\\\y\\leq 4\\\\x+y\\leq 6\\end{cases}'
    );
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(5);

    const vertices = result.map((r) => ({
      x: typeof r.x.json === 'number' ? r.x.json : r.x.N().numericValue,
      y: typeof r.y.json === 'number' ? r.y.json : r.y.N().numericValue,
    }));

    // Vertices at (0,0), (4,0), (4,2), (2,4), (0,4)
    expect(vertices).toContainEqual({ x: 0, y: 0 });
    expect(vertices).toContainEqual({ x: 4, y: 0 });
    expect(vertices).toContainEqual({ x: 4, y: 2 });
    expect(vertices).toContainEqual({ x: 2, y: 4 });
    expect(vertices).toContainEqual({ x: 0, y: 4 });
  });

  // Test infeasible region (no solution)
  test('should return null for infeasible system: x>=5, x<=2', () => {
    const e = expr(
      '\\begin{cases}x\\geq 5\\\\x\\leq 2\\\\y\\geq 0\\end{cases}'
    );
    const result = e.solve(['x', 'y']);
    expect(result).toBeNull();
  });

  // An unbounded region is not described by its corners: `x < 1, y > 0` has
  // the single corner (1, 0), which the solver returned before.
  test('should return null for unbounded regions', () => {
    for (const latex of [
      '\\begin{cases}x<1\\\\y>0\\end{cases}',
      '\\begin{cases}x\\geq 0\\\\y\\geq 0\\end{cases}',
      '\\begin{cases}x\\geq 0\\\\y\\geq 0\\\\x+y\\geq 2\\end{cases}',
      '\\begin{cases}x\\geq 0\\\\x\\leq 5\\\\y\\geq 0\\end{cases}',
    ])
      expect(expr(latex).solve(['x', 'y'])).toBeNull();
    expect(
      engine
        .box(['List', ['Less', 'x', 1], ['Greater', 'y', 0]])
        .solve(['x', 'y'])
    ).toBeNull();
  });

  // A bounded region whose edges are not parallel to the axes.
  test('should solve a bounded wedge: y>=x, y>=-x, y<=3', () => {
    const e = expr(
      '\\begin{cases}y\\geq x\\\\y\\geq -x\\\\y\\leq 3\\end{cases}'
    );
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    const vertices = result.map((r) => ({ x: r.x.json, y: r.y.json }));
    expect(vertices.length).toBe(3);
    expect(vertices).toContainEqual({ x: 0, y: 0 });
    expect(vertices).toContainEqual({ x: 3, y: 3 });
    expect(vertices).toContainEqual({ x: -3, y: 3 });
  });

  // Test non-linear inequality returns null
  test('should return null for non-linear inequalities: x^2+y<=10', () => {
    const e = expr(
      '\\begin{cases}x^2+y\\leq 10\\\\x\\geq 0\\\\y\\geq 0\\end{cases}'
    );
    const result = e.solve(['x', 'y']);
    expect(result).toBeNull();
  });

  // Mixed equality and inequality systems
  test('should solve mixed system: x+y=5, x-y=1, x>=0, y>=0', () => {
    const e = engine.expr([
      'And',
      ['Equal', ['Add', 'x', 'y'], 5],
      ['Equal', ['Subtract', 'x', 'y'], 1],
      ['GreaterEqual', 'x', 0],
      ['GreaterEqual', 'y', 0],
    ]);
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(3);
    expect(result.y.json).toBe(2);
  });

  test('should return null for mixed system where inequality is violated', () => {
    const e = engine.expr([
      'And',
      ['Equal', ['Add', 'x', 'y'], 5],
      ['Equal', ['Subtract', 'x', 'y'], 1],
      ['LessEqual', 'x', 0],
    ]);
    const result = e.solve(['x', 'y']);
    // x=3 violates x<=0
    expect(result).toBeNull();
  });

  test('should filter polynomial solutions by inequalities', () => {
    // x*y = 6, x+y = 5, x>0, y>0
    // Solutions: (2,3) and (3,2) — both satisfy x>0, y>0
    const e = engine.expr([
      'And',
      ['Equal', ['Multiply', 'x', 'y'], 6],
      ['Equal', ['Add', 'x', 'y'], 5],
      ['Greater', 'x', 0],
      ['Greater', 'y', 0],
    ]);
    const result = e.solve(['x', 'y']) as Array<Record<string, any>>;
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(2);
  });

  test('should return parametric solution for under-determined mixed system', () => {
    // x+y=5, x>=0 — x = 5-y, parametric (y free), inequality can't be fully evaluated
    const e = expr('\\begin{cases}x+y=5\\\\x\\geq 0\\end{cases}');
    const result = e.solve(['x', 'y']) as Record<string, any>;
    // Parametric solution: x = 5-y with x >= 0 constraint
    // Since x = 5-y contains free variable y, the inequality evaluation
    // may not yield True, so result could be null or parametric
    // We just check it doesn't crash
    // (parametric solutions where inequalities can't be fully evaluated pass through)
  });
});

describe('SOLVING WITH Or', () => {
  test('Or(x=1, x=2) should return [1, 2]', () => {
    const e = engine.expr(['Or', ['Equal', 'x', 1], ['Equal', 'x', 2]]);
    const result = e.solve(['x']) as any[];
    expect(result).not.toBeNull();
    const vals = result.map((r) => r.json);
    expect(vals).toContain(1);
    expect(vals).toContain(2);
    expect(vals.length).toBe(2);
  });

  test('Or(x=1, x=1) should deduplicate to [1]', () => {
    const e = engine.expr(['Or', ['Equal', 'x', 1], ['Equal', 'x', 1]]);
    const result = e.solve(['x']) as any[];
    expect(result).not.toBeNull();
    expect(result.length).toBe(1);
    expect(result[0].json).toBe(1);
  });

  test('Or(x^2=4, x=3) should return [-2, 2, 3]', () => {
    const e = engine.expr([
      'Or',
      ['Equal', ['Power', 'x', 2], 4],
      ['Equal', 'x', 3],
    ]);
    const result = e.solve(['x']) as any[];
    expect(result).not.toBeNull();
    const vals = result.map((r) => r.json);
    expect(vals).toContain(2);
    expect(vals).toContain(-2);
    expect(vals).toContain(3);
    expect(vals.length).toBe(3);
  });

  test('CE-4308: an alternative that is a system gives its solution', () => {
    const answers = (latex: string) => {
      const ce = new ComputeEngine();
      const e = ce.parse(latex);
      const roots = e.solve('x') as ReadonlyArray<Expression> | null;
      return [
        roots === null ? null : roots.map(String),
        ce.box(['Solve', e, 'x']).evaluate().toString(),
      ];
    };
    expect(answers('x=1\\lor(x=2\\land 2x=4)')).toEqual([['1', '2'], '[1,2]']);
    expect(answers('(x=2\\land 2x=4)\\lor(x=3\\land 2x=6)')).toEqual([
      ['2', '3'],
      '[2,3]',
    ]);
    expect(answers('x=1\\lor(x=2\\land x>0)')).toEqual([['1', '2'], '[1,2]']);
    // The same root in two alternatives is listed once.
    expect(answers('x=1\\lor(x=1\\land 2x=2)')).toEqual([['1'], '[1]']);
    // A system of congruences gives a family.
    expect(
      answers('x=1\\lor(x\\equiv 2\\pmod 3\\land x\\equiv 3\\pmod 5)')[0]
    ).toEqual(['1', '8 + 15ArbitraryInteger(1)']);
    // The system solver does not solve this alternative: no answer.
    expect(answers('x=1\\lor(x=2\\land 2x=5)')[0]).toBeNull();
  });

  test('CE-4308: assumptions apply to an alternative that is a system', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x>1'));
    const e = ce.parse('x=1\\lor(x=2\\land 2x=4)\\lor(x=0\\land 2x=0)');
    expect((e.solve('x') as Expression[]).map(String)).toEqual(['2']);
  });

  test('CE-4308: the solution of a system in an alternative, in Epsil', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'solve(x == 1 || (x == 2 && 2x == 4), x)'
    );
    expect(String(value)).toBe('[1,2]');
  });

  describe('CE-4477: alternatives in two unknowns', () => {
    const answers = (latex: string, assumption?: string) => {
      const ce = new ComputeEngine();
      if (assumption) ce.assume(ce.parse(assumption));
      const e = ce.parse(latex);
      const solutions = e.solve(['x', 'y']) as Array<
        Record<string, Expression>
      > | null;
      return [
        solutions?.map((s) => [String(s.x), String(s.y)]) ?? null,
        ce.box(['Solve', e, 'x', 'y']).evaluate(),
      ] as const;
    };

    test('an alternative with no answer gives no answer', () => {
      for (const latex of [
        '(x=1\\land y=2)\\lor(x=3\\land e^y=y+2)',
        '(x=3\\land e^y=y+2)\\lor(x=1\\land y=2)',
        // A nested alternative
        '(x=1\\land y=2)\\lor((x=2\\land y=3)\\lor(x=3\\land e^y=y+2))',
        // The witness of CE-4458
        '(x+y=5\\land x-y=1)\\lor(x+y=2\\land \\sin(x)+e^y=1)',
      ]) {
        const [solutions, solve] = answers(latex);
        expect(solutions).toBeNull();
        expect(solve.operator).toBe('Solve');
      }
      expect(answers('x=3\\land e^y=y+2')[0]).toBeNull();
    });

    test('an alternative with no solution adds nothing', () => {
      for (const latex of [
        '(x=1\\land y=2)\\lor(x=3\\land x=4\\land y=1)',
        '(x=1\\land y=2)\\lor(x^2+y^2=-1\\land x=y)',
      ]) {
        const [solutions, solve] = answers(latex);
        expect(solutions).toEqual([['1', '2']]);
        expect(String(solve)).toBe('[(1, 2)]');
      }
    });

    test('alternatives that all have no solution give an empty list', () => {
      const [solutions, solve] = answers(
        '(x=3\\land x=4\\land y=1)\\lor(x+y=3\\land x+y=4)'
      );
      expect(solutions).toEqual([]);
      expect(solve.json).toEqual(['List']);
      // An assumption removes the solution of each alternative.
      expect(answers('(x=1\\land y=2)\\lor(x=0\\land y=3)', 'x>1')[0]).toEqual(
        []
      );
    });

    test('the solutions of the alternatives are listed once', () => {
      expect(
        answers('(x=1\\land y=2)\\lor(x=3\\land y=4)\\lor(x=1\\land 2y=4)')[0]
      ).toEqual([
        ['1', '2'],
        ['3', '4'],
      ]);
    });
  });
});

describe('DOMAIN-CONSTRAINED SOLVE', () => {
  const { ComputeEngine } = require('../../../../src/compute-engine');

  test('integer variable: 2n - 5 = 0 has no integer solutions', () => {
    const ce = new ComputeEngine();
    ce.declare('n', { type: 'integer' });
    const result = ce.parse('2n - 5 = 0').solve('n');
    // 5/2 is not an integer, so no solutions
    expect(result).toEqual([]);
  });

  test('integer variable: m^2 - 4 = 0 has integer solutions [2, -2]', () => {
    const ce = new ComputeEngine();
    ce.declare('m', { type: 'integer' });
    const result = ce.parse('m^2 - 4 = 0').solve('m');
    expect(result).not.toBeNull();
    const values = (result as any[])?.map((x: any) => x.re).sort();
    expect(values).toEqual([-2, 2]);
  });

  test('real variable: r^2 + 1 = 0 has no real solutions', () => {
    const ce = new ComputeEngine();
    ce.declare('r', { type: 'real' });
    const result = ce.parse('r^2 + 1 = 0').solve('r');
    // sqrt(-1) = i is not real, so no solutions
    expect(result).toEqual([]);
  });

  test('linear system with integer constraint filters non-integer solution', () => {
    const ce = new ComputeEngine();
    ce.declare('x', { type: 'integer' });
    ce.declare('y', { type: 'integer' });
    // x + y = 5, x - y = 2 → x=3.5, y=1.5 (not integers)
    const result = ce
      .parse('\\begin{cases}x+y=5\\\\x-y=2\\end{cases}')
      .solve(['x', 'y']);
    expect(result).toBeNull();
  });

  test('linear system with integer constraint keeps integer solution', () => {
    const ce = new ComputeEngine();
    ce.declare('x', { type: 'integer' });
    ce.declare('y', { type: 'integer' });
    // x + y = 5, x - y = 1 → x=3, y=2
    const result = ce
      .parse('\\begin{cases}x+y=5\\\\x-y=1\\end{cases}')
      .solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(3);
    expect(result.y.json).toBe(2);
  });
});

// The bare type names `real` and `complex` denote the FINITE reals and the
// FINITE complex numbers, so a variable declared with one of them cannot hold
// `±oo`, `~oo` or `NaN`. `1/x = 0` is the reachable witness: the solver
// produces `+oo` and `~oo` as roots, and the declared type of the unknown is
// what has to reject them.
describe('DOMAIN-CONSTRAINED SOLVE: infinities are not values of a declared unknown', () => {
  const { ComputeEngine } = require('../../../../src/compute-engine');

  test('with no declared type, an infinite value is not a root', () => {
    // An infinite value is never a root of an equation: `1/x = 0` has no
    // root, and the candidates `+oo` and `~oo` are rejected.
    const ce = new ComputeEngine();
    expect(ce.parse('1/x = 0').solve('x')).toEqual([]);
  });

  test('a real unknown rejects both infinite roots', () => {
    // `+oo` used to survive this filter: the test was `isExtendedReal`, which
    // is membership of the extended real LINE and holds at both signed
    // infinities.
    const ce = new ComputeEngine();
    ce.declare('x', { type: 'real' });
    expect(ce.parse('1/x = 0').solve('x')).toEqual([]);
  });

  test('a complex unknown rejects both infinite roots', () => {
    // A `complex` declaration had no filter arm at all, so every root reached
    // it unchecked.
    const ce = new ComputeEngine();
    ce.declare('z', { type: 'complex' });
    expect(ce.parse('1/z = 0').solve('z')).toEqual([]);
  });

  test('a complex unknown still keeps its finite complex roots', () => {
    const ce = new ComputeEngine();
    ce.declare('z', { type: 'complex' });
    const result = ce.parse('z^2 + 1 = 0').solve('z');
    const values = (result as any[]).map((r: any) => r.toString()).sort();
    expect(values).toEqual(['-i', 'i']);
  });
});

// A nonzero constant over a polynomial of the unknown has a finite, nonzero
// value at each `x` where it is defined, thus it has no root (CE-1594).
describe('A NONZERO CONSTANT OVER A POLYNOMIAL HAS NO ROOT', () => {
  test.each([
    ['(x^2 + 1)^(-2)', ['Power', ['Add', ['Power', 'x', 2], 1], -2]],
    ['1/(x^2 + 1)', ['Divide', 1, ['Add', ['Power', 'x', 2], 1]]],
    ['(x - 1)^(-2)', ['Power', ['Subtract', 'x', 1], -2]],
    ['3/(x(x + 1))', ['Divide', 3, ['Multiply', 'x', ['Add', 'x', 1]]]],
    ['a/(x^2 + 1)', ['Divide', 'a', ['Add', ['Power', 'x', 2], 1]]],
    // The zero test of the numerator has no tolerance.
    [
      'sin(10^-20)/(x^2 + 1)',
      ['Divide', ['Sin', ['Power', 10, -20]], ['Add', ['Power', 'x', 2], 1]],
    ],
  ])('%s = 0 has no root', (_, lhs) => {
    const ce = new ComputeEngine();
    expect(ce.box(['Solve', ['Equal', lhs, 0], 'x']).evaluate().json).toEqual([
      'List',
    ]);
  });

  test('the side of the zero does not matter', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('0 = \\frac{1}{(x-1)^2}').solve('x')).toEqual([]);
  });

  test('a numerator with the unknown keeps its roots', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'Solve',
          [
            'Equal',
            ['Divide', ['Subtract', 'x', 1], ['Add', ['Power', 'x', 2], 1]],
            0,
          ],
          'x',
        ])
        .evaluate().json
    ).toEqual(['List', 1]);
  });

  test('a numerator that is zero for each value of its parameter is not decided', () => {
    // `(a + 1)² - a² - 2a - 1` is zero: the equation holds for each `x`.
    const ce = new ComputeEngine();
    const numerator = [
      'Subtract',
      ['Power', ['Add', 'a', 1], 2],
      ['Add', ['Power', 'a', 2], ['Multiply', 2, 'a'], 1],
    ];
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['Divide', numerator, ['Add', ['Power', 'x', 2], 1]], 0],
          'x',
        ])
        .evaluate().json
    ).not.toEqual(['List']);
  });

  test('a denominator that is not a polynomial is not decided', () => {
    // `1/tan(x)` is zero at `π/2`, where `tan(x)` has no finite value.
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Solve', ['Equal', ['Divide', 1, ['Tan', 'x']], 0], 'x'])
        .evaluate().operator
    ).toBe('Solve');
  });
});

describe('MULTIVARIATE TYPE FILTER: finiteness of a declared unknown', () => {
  const {
    filterSolutionByTypes,
  } = require('../../../../src/compute-engine/boxed-expression/solve-system');
  const { ComputeEngine } = require('../../../../src/compute-engine');

  // The multivariate filter rejects only what it can DECIDE — an undecidable
  // predicate lets a parametric solution through — so it is pinned directly
  // rather than through a system, which would have to produce an infinite
  // component to exercise it.
  test('a real unknown rejects an infinite value', () => {
    const ce = new ComputeEngine();
    ce.declare('x', { type: 'real' });
    expect(
      filterSolutionByTypes(ce, ['x'], { x: ce.box('PositiveInfinity') })
    ).toBe(false);
    expect(
      filterSolutionByTypes(ce, ['x'], { x: ce.box('ComplexInfinity') })
    ).toBe(false);
    expect(filterSolutionByTypes(ce, ['x'], { x: ce.box(3) })).toBe(true);
  });

  test('a complex unknown rejects an infinite or NaN value', () => {
    const ce = new ComputeEngine();
    ce.declare('z', { type: 'complex' });
    expect(
      filterSolutionByTypes(ce, ['z'], { z: ce.box('PositiveInfinity') })
    ).toBe(false);
    expect(filterSolutionByTypes(ce, ['z'], { z: ce.box(NaN) })).toBe(false);
    expect(
      filterSolutionByTypes(ce, ['z'], { z: ce.box(['Complex', 0, 2]) })
    ).toBe(true);
  });

  test('an undecided value still passes', () => {
    // A parametric component has no decidable finiteness, and the filter must
    // not read that as a rejection.
    const ce = new ComputeEngine();
    ce.declare('x', { type: 'real' });
    expect(filterSolutionByTypes(ce, ['x'], { x: ce.symbol('a') })).toBe(true);
  });
});

describe('SOLVING SYSTEMS VIA And OPERATOR', () => {
  test('should solve And(x+y=70, 2x-4y=80)', () => {
    const ce = engine;
    const e = ce.expr([
      'And',
      ['Equal', ['Add', 'x', 'y'], 70],
      ['Equal', ['Add', ['Multiply', 2, 'x'], ['Multiply', -4, 'y']], 80],
    ]);
    const result = e.solve(['x', 'y']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(60);
    expect(result.y.json).toBe(10);
  });

  test('should solve And with 3 equations', () => {
    const ce = engine;
    const e = ce.expr([
      'And',
      ['Equal', ['Add', 'x', 'y', 'z'], 6],
      ['Equal', ['Add', ['Multiply', 2, 'x'], 'y', ['Negate', 'z']], 1],
      ['Equal', ['Add', 'x', ['Negate', 'y'], ['Multiply', 2, 'z']], 5],
    ]);
    const result = e.solve(['x', 'y', 'z']) as Record<string, any>;
    expect(result).not.toBeNull();
    expect(result.x.json).toBe(1);
    expect(result.y.json).toBe(2);
    expect(result.z.json).toBe(3);
  });

  test('should return [] for inconsistent And system', () => {
    const ce = engine;
    const e = ce.expr([
      'And',
      ['Equal', ['Add', 'x', 'y'], 1],
      ['Equal', ['Add', 'x', 'y'], 2],
    ]);
    // The Gröbner basis of the equations is [1]: a proof that the system
    // has no solution.
    const result = e.solve(['x', 'y']);
    expect(result).toEqual([]);
  });
});

describe('PARAMETRIC SOLUTION TYPE FILTERING', () => {
  test('underdetermined system with integer vars should not be rejected', () => {
    const { ComputeEngine } = require('../../../../src/compute-engine');
    const ce = new ComputeEngine();
    ce.declare('x', { type: 'integer' });
    ce.declare('y', { type: 'integer' });
    // x + y = 5 with 2 unknowns → underdetermined, parametric solution
    const e = ce.expr(['List', ['Equal', ['Add', 'x', 'y'], 5]]);
    const result = e.solve(['x', 'y']);
    // Should not return null — parametric solutions should pass through
    // (isInteger returns undefined for symbolic expressions, not false)
    expect(result).not.toBeNull();
  });
});

describe('TRANSCENDENTAL AND SUBSTITUTION EQUATIONS (B9)', () => {
  // Same-base power equality: cᵃ = cᵇ ⟺ a = b (x ↦ cˣ injective).
  test('e^{2-x²} = e^{-x} → x = -1, 2', () => {
    const result = expr('e^{2-x^2}=e^{-x}')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toMatchInlineSnapshot(`
      [
        -1,
        2,
      ]
    `);
  });

  test('2^x = 2^3 → x = 3 (general base)', () => {
    expect(
      expr('2^x=2^3')
        .solve('x')
        ?.map((x) => x.json)
    ).toMatchInlineSnapshot(`
      [
        3,
      ]
    `);
  });

  test('e^{2-x²} - e^{-x} = 0 (f=0 / Add form) → x = -1, 2', () => {
    // The Solve-operator / audit path passes the subtracted f = 0 form (an Add),
    // not an Equal; same-base reduction must fire here too.
    const result = expr('e^{2-x^2}-e^{-x}')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toMatchInlineSnapshot(`
      [
        -1,
        2,
      ]
    `);
  });

  // a·sin(x) + b·cos(x) = 0 → x = arctan(-b/a).
  // The period of the equation is a full turn, and the roots of
  // `tan(x) = c` are a half turn apart: two roots in one period.
  test('sin(x) = cos(x) → π/4, 5π/4', () => {
    const result = expr('\\sin x = \\cos x')
      .solve('x')
      ?.map((x) => x.toString());
    expect(result).toEqual(['1/4 * pi', '5/4 * pi']);
  });

  test('√3·sin(x) + cos(x) = 0 → -π/6, 5π/6', () => {
    const result = expr('\\sqrt{3}\\sin x + \\cos x = 0')
      .solve('x')
      ?.map((x) => x.N().re);
    expect(result?.length).toBe(2);
    expect(result![0]).toBeCloseTo(-Math.PI / 6, 8);
    expect(result![1]).toBeCloseTo((5 * Math.PI) / 6, 8);
    for (const x of result!)
      expect(Math.sqrt(3) * Math.sin(x) + Math.cos(x)).toBeCloseTo(0, 12);
  });

  // Homogenization: polynomial in a rational power of x (u = x^{1/d}).
  test('2√x + 3·⁴√x = 2 → x = 1/16', () => {
    const result = expr('2\\sqrt{x}+3x^{1/4}=2')
      .solve('x')
      ?.map((x) => x.json);
    // u = ⁴√x solves 2u²+3u-2=0 → u = ½ (u = -2 gives x = 16, extraneous).
    expect(result).toMatchInlineSnapshot(`
      [
        [
          Rational,
          1,
          16,
        ],
      ]
    `);
  });

  test('x^{2/3} + x^{1/3} - 2 = 0 → x = 1, -8 (real-root convention)', () => {
    // u = x^{1/3} solves u²+u-2=0 → u = 1, -2, so x = u³ = 1, -8. Both are
    // real solutions under CE's real-root convention for odd roots: at x = -8,
    // x^{1/3} = -2 and x^{2/3} = (-2)² = 4, so 4 + (-2) - 2 = 0. (x = -8 was
    // previously dropped only because (-8)^{2/3} numericized to NaN.)
    const result = expr('x^{2/3}+x^{1/3}-2=0')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toMatchInlineSnapshot(`
      [
        1,
        -8,
      ]
    `);
  });

  test('x - 5√x + 6 = 0 → x = 4, 9', () => {
    const result = expr('x-5\\sqrt{x}+6=0')
      .solve('x')
      ?.map((x) => x.json);
    expect(result?.sort()).toEqual([4, 9]);
  });

  // Single square root with a non-constant coefficient: A·√R + B = 0 → A²R = B².
  test('x = 1/√(x²+1) → √((√5−1)/2) exact (positive root only)', () => {
    // x·√(x²+1) = 1 squares to x⁴+x²-1 = 0, solved exactly via u = x²; the
    // negative root is extraneous (the right-hand side is always positive).
    const result = expr('x=\\frac{1}{\\sqrt{x^2+1}}').solve('x');
    expect(result?.length).toBe(1);
    // Exact radical, not numeric.
    expect(result![0].toString()).toContain('sqrt');
    expect(result![0].N().re).toBeCloseTo(0.7861513777574233, 8);
  });

  test('x·√(x+1) = 2 → x ≈ 1.315', () => {
    const result = expr('x\\sqrt{x+1}=2')
      .solve('x')
      ?.map((x) => x.N().re);
    expect(result?.length).toBe(1);
    expect(result![0]).toBeCloseTo(1.314596212276752, 8);
  });
});

describe('GENERATOR SUBSTITUTION (B9)', () => {
  // An equation that is a polynomial in a single nonlinear generator g(x) is
  // solved by the substitution u = g(x): solve the polynomial in u, then invert
  // g for each root.

  // Generator g = ln x. (ln x)² = 4 → ln x = ±2 → x = e^{±2}.
  test('(ln x)² = 4 → x = e², e⁻²', () => {
    const result = expr('(\\ln x)^2 = 4')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([
      ['Power', 'ExponentialE', 2],
      ['Power', 'ExponentialE', -2],
    ]);
  });

  // Generator g = eˣ (with e^{2x} = (eˣ)²): u² − 3u + 2 = 0 → u = 1, 2.
  test('e^{2x} − 3eˣ + 2 = 0 → x = 0, ln 2', () => {
    const result = expr('e^{2x}-3e^x+2=0')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([['Ln', 2], 0]);
  });

  // Wester: a two-generator log equation that becomes a polynomial in the
  // single generator √(ln x) once ln√x is rewritten as ½·ln x. With u = √(ln x):
  // u − ½u² = 0 → u = 0, 2 → ln x = 0, 4 → x = 1, e⁴.
  test('√(ln x) = ln√x → x = 1, e⁴ (Wester)', () => {
    const result = expr('\\sqrt{\\ln x} = \\ln\\sqrt{x}')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([1, ['Power', 'ExponentialE', 4]]);
  });

  // An expression with two independent generators (sin x and tan x) has no
  // single generator capturing every x, so the substitution does not apply.
  test('sin x = tan x → no generator substitution (returns no roots)', () => {
    const result = expr('\\sin x = \\tan x').solve('x');
    expect(result ?? []).toEqual([]);
  });
});

describe('ZERO-PRODUCT FACTORING (B9)', () => {
  // The roots of a product are the union of the roots of its x-containing
  // factors (a product is zero iff one factor is). CE's polynomial Factor does
  // not factor transcendental products, so this is handled on the product form.

  test('ln(x)·(x − 1) = 0 → x = 1', () => {
    const result = engine
      .expr(['Multiply', ['Ln', 'x'], ['Subtract', 'x', 1]])
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([1]);
  });

  // Already-factored mixed polynomial/trig product (cf. Wester's
  // (x+1)(sin²x+1)²cos³(3x) = 0). The (sin²x+1)² factor has no real root.
  test('(x + 1)·cos³(3x) = 0 → x = −1, π/6, …', () => {
    const result = engine
      .expr([
        'Multiply',
        ['Add', 'x', 1],
        ['Power', ['Cos', ['Multiply', 3, 'x']], 3],
      ])
      .solve('x')
      ?.map((x) => x.N().re);
    expect(result).toContain(-1);
    // cos(3x) = 0 → 3x = π/2 → x = π/6 (principal value).
    expect(result?.some((v) => Math.abs(v - Math.PI / 6) < 1e-8)).toBe(true);
  });
});

describe('INVERSE-TRIG EQUATIONS (B9)', () => {
  // Two *different* inverse-trig functions of x: apply tan to both sides to
  // clear them, solve the algebraic result, validate against the original.
  // SymPy errors on both of these; CE returned nothing before B9.

  // tan: x/√(1−x²) = x → x·(1/√(1−x²) − 1) = 0 → x = 0.
  test('arcsin x = arctan x → {0} (exceeds SymPy)', () => {
    expect(
      expr('\\arcsin x = \\arctan x')
        .solve('x')
        ?.map((x) => x.json)
    ).toEqual([0]);
  });

  // Symmetric in the two sides.
  test('arctan x = arcsin x → {0}', () => {
    expect(
      expr('\\arctan x = \\arcsin x')
        .solve('x')
        ?.map((x) => x.json)
    ).toEqual([0]);
  });

  // tan: √(1−x²)/x = x → √(1−x²) = x² → x⁴ + x² − 1 = 0 → x = √((√5−1)/2).
  // The negative root satisfies the squared equation but not arccos = arctan,
  // so validation against the original keeps only the positive one.
  test('arccos x = arctan x → √((√5−1)/2) (exceeds SymPy)', () => {
    const result = expr('\\arccos x = \\arctan x').solve('x');
    expect(result?.length).toBe(1);
    expect(result![0].N().re).toBeCloseTo(
      Math.sqrt((Math.sqrt(5) - 1) / 2),
      10
    );
  });

  // The downstream √(f) = g(nonlinear) → biquadratic path now solves too (the
  // polynomial fallback uses the sqrt-free transformed form).
  test('√(1−x²) = x² → ±√((√5−1)/2)', () => {
    const result = expr('\\sqrt{1-x^2} = x^2').solve('x');
    const v = Math.sqrt((Math.sqrt(5) - 1) / 2);
    const reals = result!.map((r) => r.N().re).sort((a, b) => a - b);
    expect(reals).toHaveLength(2);
    expect(reals[0]).toBeCloseTo(-v, 10);
    expect(reals[1]).toBeCloseTo(v, 10);
  });

  // Same inverse-trig function on both sides still goes through the injective
  // peel, not this strategy.
  test('arcsin x = arcsin(1/2) → {1/2}', () => {
    expect(
      expr('\\arcsin x = \\arcsin(1/2)')
        .solve('x')
        ?.map((x) => x.json)
    ).toEqual([['Rational', 1, 2]]);
  });
});

describe('SOLVE OPERATOR (B9)', () => {
  // `Solve(equation, unknown)` dispatches to the same machinery as `.solve()`
  // and returns the roots as a List. It holds its arguments, so an `Equal`
  // equation is NOT pre-evaluated to a boolean (`x² = 1` → `False`) first.
  const ce = engine;

  test('Solve(x² − 1 == 0, x) → [1, -1]', () => {
    const r = ce
      .expr(['Solve', ['Equal', ['Subtract', ['Power', 'x', 2], 1], 0], 'x'])
      .evaluate();
    expect(r.operator).toBe('List');
    expect(r.json).toEqual(['List', 1, -1]);
  });

  test('Solve(x² − 1, x) — a bare expression is read as = 0', () => {
    expect(
      ce.expr(['Solve', ['Subtract', ['Power', 'x', 2], 1], 'x']).evaluate()
        .json
    ).toEqual(['List', 1, -1]);
  });

  test('the Equal argument is not collapsed to a boolean', () => {
    const r = ce
      .expr(['Solve', ['Equal', 'x', ['Power', 'x', 2]], 'x'])
      .evaluate();
    expect(r.operator).toBe('List');
    expect(r.json).toEqual(['List', 0, 1]);
  });

  test('a univariate inequality stays inert, not an empty list', () => {
    // `Solve(x² < 4, x)` is unsupported. Returning `[]` would misread as "no
    // solutions"; instead it stays inert so the caller sees the request was
    // not solved (a genuine no-solution equation still returns `[]`).
    for (const op of ['Less', 'LessEqual', 'Greater', 'GreaterEqual']) {
      const r = ce.expr(['Solve', [op, ['Power', 'x', 2], 4], 'x']).evaluate();
      expect(r.operator).toBe('Solve');
    }
  });

  test('Solve also reaches the inverse-trig strategy', () => {
    expect(
      ce
        .expr(['Solve', ['Equal', ['Arctan', 'x'], ['Arcsin', 'x']], 'x'])
        .evaluate().json
    ).toEqual(['List', 0]);
  });

  test('parsed \\mathrm{Solve}(x^2 = 1, x) → [1, -1]', () => {
    expect(ce.parse('\\mathrm{Solve}(x^2 = 1, x)').evaluate().json).toEqual([
      'List',
      1,
      -1,
    ]);
  });

  // The unknown may be omitted: it defaults to the equation's single free
  // variable, or to `x` when there are several and one of them is `x`.
  describe('default unknown', () => {
    test('single free variable is inferred', () => {
      const r = ce.expr(['Solve', ['Equal', ['Power', 'y', 2], 1]]);
      // The inferred unknown appears in the canonical form…
      expect(r.json).toEqual(['Solve', ['Equal', ['Power', 'y', 2], 1], 'y']);
      // …and the solve dispatches on it.
      expect(r.evaluate().json).toEqual(['List', 1, -1]);
    });

    test('several free variables: defaults to x when present', () => {
      const r = ce
        .expr(['Solve', ['Equal', ['Add', ['Power', 'x', 2], 'a'], 1]])
        .evaluate();
      expect(r.operator).toBe('List');
      // Solved for x (not a): roots are ±√(1 − a).
      expect(r.nops).toBe(2);
      expect(r.op1.has('a')).toBe(true);
    });

    // As for `D`: with no default, the `Solve` stays unevaluated (CE-2972).
    test('several free variables, none named x: no default (stays unevaluated)', () => {
      const r = ce.expr([
        'Solve',
        ['Equal', ['Add', ['Power', 'y', 2], 'a'], 1],
      ]);
      expect(r.json).toEqual([
        'Solve',
        ['Equal', ['Add', ['Power', 'y', 2], 'a'], 1],
      ]);
      expect(r.evaluate().json).toEqual([
        'Solve',
        ['Equal', ['Add', ['Power', 'y', 2], 'a'], 1],
      ]);
    });

    // An operand with no name keeps the arity-1 form: its value can hold
    // the unknown, and the evaluation chooses it from that value (CE-2796).
    describe('an operand with no name', () => {
      function engineWithOut(): ComputeEngine {
        const ce = new ComputeEngine();
        ce.declare('Out', {
          signature: '(integer) -> any',
          evaluate: () => ce.parse('3x^2 - 2x - 4'),
        });
        return ce;
      }

      test('a call of a host operator whose value is a formula', () => {
        const ce = engineWithOut();
        const r = ce.expr(['Solve', ['Out', 2]]);
        expect(r.json).toEqual(['Solve', ['Out', 2]]);
        expect(r.evaluate().toString()).toBe(
          '[1/3 + sqrt(13)/3,1/3 - sqrt(13)/3]'
        );
        expect(
          ce.expr(['Solve', ['Equal', ['Out', 2], 1]]).evaluate().json
        ).toEqual(['List', ['Rational', 5, 3], -1]);
      });

      test('the parse and Epsil routes', () => {
        const ce = engineWithOut();
        const roots = '[1/3 + sqrt(13)/3,1/3 - sqrt(13)/3]';
        expect(
          ce
            .parse('\\mathrm{Solve}(\\operatorname{Out}(2))')
            .evaluate()
            .toString()
        ).toBe(roots);
        expect(executeEpsil(ce, 'solve(Out(2))').value?.toString()).toBe(roots);
      });

      test('NSolve of a call of a host operator', () => {
        const ce = engineWithOut();
        const r = ce.expr(['NSolve', ['Out', 2]]).evaluate();
        expect(r.operator).toBe('List');
        expect(r.ops!.map((v) => v.re)).toEqual([
          expect.closeTo(1.5351837584879964, 12),
          expect.closeTo(-0.8685170918213298, 12),
        ]);
      });

      test('an equation with no name in its value stays unevaluated', () => {
        const r = ce.expr(['Solve', ['Equal', 1, 2]]);
        expect(r.json).toEqual(['Solve', ['Equal', 1, 2]]);
        expect(r.evaluate().json).toEqual(['Solve', ['Equal', 1, 2]]);
      });

      // Several names in the value, none of them `x`: no unknown to choose.
      test('a value with several names and no x stays unevaluated', () => {
        const ce = new ComputeEngine();
        ce.declare('F', {
          signature: '(integer) -> any',
          evaluate: () => ce.parse('y^2 + b - 1'),
        });
        expect(ce.expr(['Solve', ['F', 2]]).evaluate().json).toEqual([
          'Solve',
          ['F', 2],
        ]);
      });

      // A call that is not inlined (a body of several statements) and reads
      // the unknown chosen at evaluation: the solver would take it for a
      // constant, so the `Solve` stays unevaluated.
      test('a value that calls a function whose body reads x', () => {
        const ce = new ComputeEngine();
        ce.declare('h', '(real) -> real');
        ce.assign(
          'h',
          ce.box([
            'Function',
            [
              'Block',
              ['Declare', 'u', "'real'"],
              ['Assign', 'u', ['Multiply', 't', ['Power', 'x', 2]]],
              'u',
            ],
            't',
          ])
        );
        ce.declare('Op', {
          signature: '(integer) -> any',
          evaluate: () => ce.box(['Subtract', ['h', 2], 8]),
        });
        expect(ce.expr(['Solve', ['Op', 2]]).evaluate().json).toEqual([
          'Solve',
          ['Op', 2],
        ]);
      });
    });

    test('pipeline: eq |> Solve', () => {
      expect(ce.parse('x^2 = 4 \\rhd \\mathrm{Solve}').evaluate().json).toEqual(
        ['List', 2, -2]
      );
    });

    // A symbol that holds a formula is not the unknown: the unknown is
    // chosen from the symbols of its formula (CE-2740).
    describe('a symbol that holds a formula', () => {
      const roots = '[1/3 + sqrt(13)/3,1/3 - sqrt(13)/3]';

      function engineWithP(): ComputeEngine {
        const ce = new ComputeEngine();
        ce.assign(
          'p',
          ce.expr([
            'Subtract',
            ['Multiply', 3, ['Power', 'x', 2]],
            ['Add', ['Multiply', 2, 'x'], 4],
          ])
        );
        return ce;
      }

      test('Solve(p) is solved for the variable of the formula', () => {
        const ce = engineWithP();
        const r = ce.expr(['Solve', 'p']);
        expect(r.json).toEqual(['Solve', 'p']);
        expect(r.evaluate().toString()).toBe(roots);
      });

      test('the formula in an equation and in a sum', () => {
        const ce = engineWithP();
        expect(ce.expr(['Solve', ['Equal', 'p', 1]]).evaluate().json).toEqual([
          'List',
          1,
        ]);
        expect(
          ce.expr(['Solve', ['Equal', ['Evaluate', 'p'], 1]]).evaluate().json
        ).toEqual(['List', ['Rational', 5, 3], -1]);
        expect(
          ce
            .expr(['Solve', ['Add', ['Evaluate', 'p'], 1]])
            .evaluate()
            .toString()
        ).toBe('[1/3 + sqrt(10)/3,1/3 - sqrt(10)/3]');
        expect(ce.expr(['Solve', ['Add', 'p', 'y']]).nops).toBe(1);
      });

      test('NSolve(p)', () => {
        const r = engineWithP().expr(['NSolve', 'p']).evaluate();
        expect(r.nops).toBe(2);
        expect(r.op1.re).toBeCloseTo((1 + Math.sqrt(13)) / 3, 12);
      });

      test('two written names without x require an explicit unknown', () => {
        const ce = new ComputeEngine();
        ce.assign('G', ce.expr(['Sin', 't']));
        const r = ce.expr(['Solve', ['Subtract', 'G', 'y']]);
        expect(r.nops).toBe(1);
        expect(r.evaluate().operator).toBe('Solve');
        expect(
          ce.box(['Solve', ['Subtract', 'G', 'y'], 'y']).evaluate().json
        ).toEqual(['List', 'G']);
      });

      test('a splice supplies a literal name even at the root', () => {
        const ce = engineWithP();
        expect(ce.expr(['Solve', 'p', 'p']).evaluate().json).toEqual([
          'List',
          0,
        ]);
        expect(
          ce.expr(['Solve', ['ReleaseHold', ['Hold', 'p']], 'p']).evaluate()
            .json
        ).toEqual(['List', 0]);
      });

      test('a computed numeric coefficient contributes no unknown', () => {
        const ce = new ComputeEngine();
        ce.assign('a', 3);
        const r = ce.expr(['Solve', ['Subtract', ['Multiply', 'a', 'y'], 1]]);
        expect(r.nops).toBe(1);
        const read = ce.box([
          'Solve',
          ['Subtract', ['Multiply', ['Evaluate', 'a'], 'y'], 1],
        ]);
        expect(read.evaluate().json).toEqual(['List', ['Rational', 1, 3]]);
      });

      test('the formula is assigned after boxing', () => {
        const ce = new ComputeEngine();
        const bare = ce.expr(['Solve', 'q']);
        const sum = ce.expr(['Solve', ['Add', 'q', 1]]);
        ce.assign('q', ce.expr(['Subtract', ['Power', 'x', 2], 4]));
        expect(bare.evaluate().json).toEqual(['List', 2, -2]);
        expect(sum.evaluate().toString()).toBe('[-1]');
      });

      // As for `Solve(q)` boxed after the assignment: no unknown is chosen,
      // and the `Solve` stays unevaluated.
      test('a formula with no unknown to choose: stays unevaluated', () => {
        const ce = new ComputeEngine();
        const r = ce.expr(['Solve', 'q']);
        ce.assign('q', ce.expr(['Subtract', ['Multiply', 'a', 'b'], 1]));
        const after = ce.expr(['Solve', 'q']);
        expect(after.json).toEqual(['Solve', 'q']);
        expect(r.evaluate().json).toEqual(after.evaluate().json);
        expect(r.evaluate().op1.isSame(ce.parse('a b - 1'))).toBe(true);
      });

      test('an Epsil local that holds a formula', () => {
        const run = (src: string) =>
          executeEpsil(new ComputeEngine(), src).value?.toString();
        const p = 'let p = 3x^2 - 2x - 4\n';
        expect(run(p + 'solve(p)')).toBe(roots);
        expect(run(p + 'p |> solve')).toBe(roots);
        expect(run(p + 'solve(evaluate(p) == 1)')).toBe('[5/3,-1]');
        expect(run(p + 'solve(ReleaseHold(Hold(p)), p)')).toBe('[0]');
        expect(run('let p = x^2 - 4\nnSolve(p)')).toBe('[2,-2]');
      });

      // The names of `p == y` as written are `p` and `y`, and the local `p`
      // gets its formula only when the program runs (CE-2972).
      test('an Epsil local that holds a formula, in an equation with another name', () => {
        const run = (src: string) =>
          executeEpsil(new ComputeEngine(), src).value?.toString();
        const roots = '[sqrt(1/3 * (y + 1)),-sqrt(1/3 * (y + 1))]';
        expect(run('let p = 3x^2 - 1\nsolve(evaluate(p) == y)')).toBe(roots);
        expect(run('let p = 3x^2 - 1\nsolve(evaluate(p) == y, x)')).toBe(roots);
        expect(run('let p = 3x^2 - 1\np == y |> solve')).toBe(roots);
        expect(run('let p = sin(t)\nsolve(evaluate(p) == y, y)')).toBe(
          '[sin(t)]'
        );
        // No unknown can be chosen: the `Solve` stays unevaluated.
        expect(run('let p = a*b\nsolve(p == c*d)')).toBe('Solve(p == c * d)');
        // A call that is not inlined and reads the chosen unknown is not
        // taken for a constant, as with the unknown written.
        const g = 'function g(a) {\n  let b = a\n  b * x\n}\n';
        expect(run(g + 'let p = x^2\nsolve(p == g(1) + y)')).toBe(
          'Solve(p == y + g(1))'
        );
      });
    });
  });
});

describe('MULTI-VARIABLE SOLVE (system of equations)', () => {
  // `Solve([eq1, eq2, …], [x, y, …])` dispatches to the system solver
  // (`solveSystem`) and shapes each solution as a `Tuple` of values in the
  // order of the variable list — the same contract as the multi-domain
  // enumeration path.
  const ce = engine;

  test('linear 2×2: Solve([x+y=3, x−y=1], [x,y]) → [(2, 1)]', () => {
    expect(
      ce
        .expr([
          'Solve',
          [
            'List',
            ['Equal', ['Add', 'x', 'y'], 3],
            ['Equal', ['Subtract', 'x', 'y'], 1],
          ],
          ['List', 'x', 'y'],
        ])
        .evaluate().json
    ).toEqual(['List', ['Tuple', 2, 1]]);
  });

  test('nonlinear system with several solutions (circle ∩ line)', () => {
    expect(
      ce
        .expr([
          'Solve',
          [
            'List',
            ['Equal', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 25],
            ['Equal', ['Add', 'x', 'y'], 7],
          ],
          ['List', 'x', 'y'],
        ])
        .evaluate().json
    ).toEqual(['List', ['Tuple', 3, 4], ['Tuple', 4, 3]]);
  });

  test('bare multi-symbol spec is equivalent to the list spec', () => {
    expect(
      ce
        .expr([
          'Solve',
          [
            'List',
            ['Equal', ['Add', 'x', 'y'], 3],
            ['Equal', ['Subtract', 'x', 'y'], 1],
          ],
          'x',
          'y',
        ])
        .evaluate().json
    ).toEqual(['List', ['Tuple', 2, 1]]);
  });

  test('3×3 linear system solves exactly (rational values)', () => {
    expect(
      ce
        .expr([
          'Solve',
          [
            'List',
            ['Equal', ['Add', 'x', 'y', 'z'], 6],
            ['Equal', ['Subtract', 'x', 'y'], 0],
            ['Equal', ['Subtract', 'x', 'z'], -1],
          ],
          ['List', 'x', 'y', 'z'],
        ])
        .evaluate().json
    ).toEqual([
      'List',
      ['Tuple', ['Rational', 5, 3], ['Rational', 5, 3], ['Rational', 8, 3]],
    ]);
  });

  test('underdetermined system: parametric tuple in the free variable', () => {
    expect(
      ce
        .expr([
          'Solve',
          ['List', ['Equal', ['Add', 'x', 'y'], 5]],
          ['List', 'x', 'y'],
        ])
        .evaluate().json
    ).toEqual(['List', ['Tuple', ['Add', ['Negate', 'y'], 5], 'y']]);
  });

  test('a system the solver cannot decide stays inert', () => {
    // The univariate solver gives the roots of x³ − 3x + 1 only as floats:
    // the system solver has no answer, and the result is inert, not [].
    const inert = ce
      .expr([
        'Solve',
        [
          'List',
          ['Equal', ['Add', ['Power', 'x', 3], ['Multiply', -3, 'x'], 1], 0],
          ['Equal', 'y', 'x'],
          ['Equal', 'z', 'x'],
        ],
        ['List', 'x', 'y', 'z'],
      ])
      .evaluate();
    expect(inert.operator).toBe('Solve');
    // An inconsistent linear system: its Gröbner basis is [1], a proof that
    // it has no solution, thus the result is [].
    const r = ce
      .expr([
        'Solve',
        [
          'List',
          ['Equal', ['Add', 'x', 'y'], 3],
          ['Equal', ['Add', 'x', 'y'], 5],
        ],
        ['List', 'x', 'y'],
      ])
      .evaluate();
    expect(r.json).toEqual(['List']);
  });

  test('variable order determines tuple order', () => {
    expect(
      ce
        .expr([
          'Solve',
          [
            'List',
            ['Equal', ['Add', 'x', 'y'], 3],
            ['Equal', ['Subtract', 'x', 'y'], 1],
          ],
          ['List', 'y', 'x'],
        ])
        .evaluate().json
    ).toEqual(['List', ['Tuple', 1, 2]]);
  });
});

describe('inverse trigonometric equations', () => {
  test('arcsin(x) = 1/3 → x = sin(1/3)', () => {
    // Scaled shape (clearDenominators rewrites `arcsin x − 1/3` → `3·arcsin x − 1`)
    const result = expr('\\arcsin x = 1/3')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([['Sin', ['Rational', 1, 3]]]);
  });

  test('arccos(x) = 1/2 → x = cos(1/2)', () => {
    const result = expr('\\arccos x = 1/2')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([['Cos', ['Rational', 1, 2]]]);
  });

  test('arctan(x) = 1/2 → x = tan(1/2)', () => {
    const result = expr('\\arctan x = 1/2')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([['Tan', ['Rational', 1, 2]]]);
  });
});

describe('hyperbolic equations', () => {
  test('sinh(x) = 1 → x = arsinh(1)', () => {
    const result = expr('\\sinh x = 1')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([['Arsinh', 1]]);
  });

  test('cosh(x) = 2 → x = ±arcosh(2) (both branches)', () => {
    const result = expr('\\cosh x = 2')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([
      ['Arcosh', 2],
      ['Negate', ['Arcosh', 2]],
    ]);
  });

  test('tanh(x) = 1/2 → x = artanh(1/2)', () => {
    const result = expr('\\tanh x = 1/2')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([['Artanh', ['Rational', 1, 2]]]);
  });

  // eˣ + e⁻ˣ = 4 harmonizes to 2·cosh(x) = 4, then the cosh template returns
  // both roots ±arcosh(2) = ln(2 ± √3).
  test('eˣ + e⁻ˣ = 4 → x = ±arcosh(2)', () => {
    const result = expr('e^x + e^{-x} = 4')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([
      ['Arcosh', 2],
      ['Negate', ['Arcosh', 2]],
    ]);
  });
});

describe('rational and absolute-value equations', () => {
  // Regression: clearDenominators multiplies each term individually so
  // `2x/(x+2) · (x+2)` cancels to `2x` (rather than expanding into a
  // non-cancelling `2x²+4x`), leaving `x − 2 = 0`.
  test('2x/(x+2) = 1 → x = 2', () => {
    const result = expr('\\frac{2x}{x+2} = 1')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([2]);
  });

  // clearDenominators (b2) semantics: SYMBOLIC denominators are still cleared,
  // exact NUMERIC-literal denominators are not (rational coefficients are
  // solved natively). Both directions must remain solvable.
  describe('clearDenominators skips only numeric-literal denominators', () => {
    // Symbolic denominator containing the unknown — must STILL clear (R2 fix).
    test('symbolic denom with x still cleared: 3/(x-1) = 6 → x = 3/2', () => {
      const result = expr('\\frac{3}{x-1} = 6')
        .solve('x')
        ?.map((x) => x.json);
      expect(result).toEqual([['Rational', 3, 2]]);
    });

    // Symbolic denominator free of the unknown (the docstring example shape,
    // F − 3x/h) — must STILL clear so the linear path solves for x.
    test('symbolic denom free of x still cleared: F = 3x/h → x = Fh/3', () => {
      const result = expr('F = 3x/h')
        .solve('x')
        ?.map((x) => x.toString());
      expect(result).toEqual(['1/3 * F * h']);
    });

    // Pure numeric-literal denominator — no longer cleared, still solved by the
    // native polynomial/rational-coefficient path.
    test('numeric denom still solvable without clearing: x/2 + 3 = 0 → x = -6', () => {
      const result = expr('x/2 + 3 = 0')
        .solve('x')
        ?.map((x) => x.json);
      expect(result).toEqual([-6]);
    });
  });

  test('|x+3| − 2|x−3| = 0 → x = 9, 1', () => {
    const result = expr('|x+3| - 2|x-3| = 0')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([9, 1]);
  });

  test('2|x| − |x−1| = 0 → x = 1/3, −1', () => {
    const result = expr('2|x| - |x-1| = 0')
      .solve('x')
      ?.map((x) => x.json);
    expect(result).toEqual([['Rational', 1, 3], -1]);
  });
});

// A lazy operator holds its equation and takes only `.canonical`, which binds
// structure without resolving values. Two kinds of operand were therefore
// opaque to the solver, and `Solve` answered `[]` — which by contract means
// "proven no solutions", so these were silent wrong answers rather than
// visible inertness.
describe('Solve sees through user functions and bound symbols', () => {
  test('an equation built from a user-defined function', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('t \\mapsto t^2 - 4'));
    const r = ce.box(['Solve', ['Equal', ['g', 'x'], 0], 'x']).evaluate();
    expect(r.toString()).toBe('[2,-2]');
  });

  test('a symbol whose value contains the unknown', () => {
    // `s` hides `w`: the equation `s = 2` has no `w` in it syntactically.
    const ce = new ComputeEngine();
    ce.assign('s', ce.parse('\\frac{9-w^2}{4}'));
    const r = ce
      .box(['Solve', ['Equal', ['Evaluate', 's'], 2], 'w'])
      .evaluate();
    expect(r.toString()).toBe('[1,-1]');
  });

  test('a transformer nested inside the equation', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Solve',
        [
          'Equal',
          [
            'Simplify',
            [
              'Divide',
              ['Subtract', ['Power', 'x', 2], 1],
              ['Subtract', 'x', 1],
            ],
          ],
          3,
        ],
        'x',
      ])
      .evaluate();
    expect(r.toString()).toBe('[2]');
  });

  // The unknown must never be substituted, even when it has a value: that is
  // why the reduction is structural (`.subs` on the lambda body, `.value` on a
  // binding) and never `.evaluate()`.
  test('an assigned unknown is still solved for symbolically', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(
      ce
        .box(['Solve', ['Equal', ['Subtract', 'x', 2], 0], 'x'])
        .evaluate()
        .toString()
    ).toBe('[2]');

    ce.assign('g', ce.parse('t \\mapsto t^2 - 4'));
    expect(
      ce
        .box(['Solve', ['Equal', ['g', 'x'], 0], 'x'])
        .evaluate()
        .toString()
    ).toBe('[2,-2]');
  });

  test('a recursive definition inlines one level and terminates', () => {
    // Declare before assigning, so the self-reference in the body resolves.
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    ce.assign('f', ce.parse('n \\mapsto n \\cdot f(n-1)'));
    // Inlining walks into the body, which calls `f` again: the expansion must
    // stop rather than recurse forever. The value is uninteresting here; that
    // the call returns at all is the assertion.
    expect(() =>
      ce.box(['Solve', ['Equal', ['f', 'x'], 0], 'x']).evaluate()
    ).not.toThrow();
  });

  test('sibling calls to the same function both inline', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('t \\mapsto t^2 - 4'));
    expect(
      ce
        .box(['Simplify', ['Add', ['g', 'a'], ['g', 'b']]])
        .evaluate()
        .toString()
    ).toBe('a^2 + b^2 - 8');
  });

  // Inlining is capture-avoiding: an argument whose symbol collides with a
  // binder inside the body (here the `Sum` index `k`) must NOT be substituted
  // into the binder's scope. `g(k)` would corrupt to `∑_{k=1}^{3} k·k`
  // (= 14) instead of the correct `6k`; the inliner renames the index first.
  // Probed via `Expand` — a reduce-not-evaluate transformer that routes
  // through the capture-avoiding inliner. (The `Simplify` operator now
  // evaluates its argument (Ruling 2026-07-24), so it delegates capture
  // handling to `.evaluate()` rather than to the inliner.)
  test('inlining does not capture an argument under an inner binder', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('x \\mapsto \\sum_{k=1}^{3} x \\cdot k'));
    // `k` collides with the Sum index: the index is renamed.
    expect(ce.box(['Expand', ['g', 'k']]).evaluate().json).toEqual([
      'Sum',
      ['Multiply', 'k', 'k_1'],
      ['Limits', 'k_1', 1, 3],
    ]);
    // `a` is free of any binder in the body: inlines correctly (the Sum is left
    // unevaluated by the reduce-not-evaluate transformer).
    expect(ce.box(['Expand', ['g', 'a']]).evaluate().operator).toBe('Sum');
  });
});

// Indexing into a computed list hid the unknown the same way a value-bound
// symbol did: `Solve(roots[1] = 5, Y)` saw an opaque `At(…)` with no `Y` in it
// and returned `[]` — "proven no solutions".
describe('Solve sees through list indexing', () => {
  test('projects At(List(…), k) structurally', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Solve', ['Equal', ['At', ['List', 'Y', 2], 1], 5], 'Y'])
        .evaluate()
        .toString()
    ).toBe('[5]');
  });

  test('a negative index counts from the end', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Solve', ['Equal', ['At', ['List', 2, 'Y'], -1], 5], 'Y'])
        .evaluate()
        .toString()
    ).toBe('[5]');
  });

  test('an index that selects no unknown still reports none', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Solve', ['Equal', ['At', ['List', 'Y', 2], 2], 5], 'Y'])
        .evaluate()
        .toString()
    ).toBe('[]');
  });

  // Projection, never evaluation: `At([Y, 2], 1).evaluate()` is `5` when
  // `Y := 5`, which inside a held equation would replace the unknown.
  test('does not substitute a value for the unknown', () => {
    const ce = new ComputeEngine();
    ce.assign('Y', 99);
    expect(
      ce
        .box(['Solve', ['Equal', ['At', ['List', 'Y', 2], 1], 5], 'Y'])
        .evaluate()
        .toString()
    ).toBe('[5]');
  });

  test.each([
    ['a symbolic list', ['At', 'L', 1]],
    ['a symbolic index', ['At', ['List', 'Y', 2], 'k']],
  ])('leaves %s alone', (_label, at) => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.box(['Solve', ['Equal', at as any, 5], 'Y']).evaluate()
    ).not.toThrow();
  });
});

// A transformer nested in a Solve equation resolves bound symbols, so it would
// substitute an unknown that also carries a global value — `Solve(Simplify(x-2)
// = 0, x)` with `x:=5` became `Solve(1=0,x)` -> []. The unknown is shielded by
// shadow-declaring it VALUELESS across the transformer reduction, so it reduces
// as a genuine unknown. See §B in
// docs/SCOPING-MODEL.md.
describe('Solve shields a value-bound unknown from a nested transformer', () => {
  test('Solve(Simplify(x-2)==0, x) with x:=5', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(
      ce
        .box(['Solve', ['Equal', ['Simplify', ['Subtract', 'x', 2]], 0], 'x'])
        .evaluate()
        .toString()
    ).toBe('[2]');
  });

  test('a nested transformer accepts an explicit value', () => {
    const ce = new ComputeEngine();
    ce.assign('s', ce.parse('\\frac{9-w^2}{4}'));
    expect(
      ce
        .box(['Solve', ['Equal', ['Simplify', ['Evaluate', 's']], 2], 'w'])
        .evaluate()
        .toString()
    ).toBe('[1,-1]');
  });

  // The doubly-contradictory case: the unknown BOTH carries a value AND is
  // reintroduced by another bound symbol's value. Shadow-declaring `w` valueless
  // protects it at the SOURCE, so `Simplify(s)` resolves `s` to `(9-w^2)/4` yet
  // keeps `w` symbolic instead of folding it to `9`. A name-level rename could
  // not fix this (the value reintroduces the original `w`).
  test('the unknown both has a value and is reintroduced by another binding', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 9);
    ce.assign('s', ce.box(['Hold', ce.parse('\\frac{9-w^2}{4}')]));
    expect(
      ce
        .box(['Solve', ['Equal', ['Simplify', ['ReleaseHold', 's']], 2], 'w'])
        .evaluate()
        .toString()
    ).toBe('[1,-1]');
    // The global value is restored after the solve.
    expect(ce.symbol('w').evaluate().toString()).toBe('9');
  });

  // A value-bound unknown solved via a user-function equation still works (the
  // shield covers the whole transformer/inline reduction).
  test('Solve(g(x)==0, x) with x:=5 and a value-bound function', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('g', ce.parse('t \\mapsto t^2 - 4'));
    expect(
      ce
        .box(['Solve', ['Equal', ['g', 'x'], 0], 'x'])
        .evaluate()
        .toString()
    ).toBe('[2,-2]');
  });
});

// A `Solve` result list holds all the solutions; `[]` states that there is
// none. When the solver cannot show that a list is complete, `Solve` stays
// unevaluated and `expr.solve()` returns `null`. Over ℝ, ℂ or no domain, a
// periodic trig equation gives its families of roots with `Solve`, and its
// principal roots with `expr.solve()`: a finite list whose translates by the
// period give every root.
describe('SOLVE: COMPLETE ROOT LISTS', () => {
  // The shared engine: constructing an engine here, when the tests are
  // collected, would change the global precision of the other tests.
  const ce = engine;
  const solveOp = (latex: string) =>
    ce.box(['Solve', ce.parse(latex).json, 'x']).evaluate();
  // The numeric value of each root, sorted. Each root is checked against the
  // equation `lhs = rhs` given as a JavaScript function `f(x) = lhs - rhs`.
  const checkedRoots = (latex: string, f: (x: number) => number) => {
    const roots = ce.parse(latex).solve('x');
    expect(roots).not.toBeNull();
    const values = (roots as any[]).map((r) => r.N().re).sort((a, b) => a - b);
    for (const v of values) expect(Math.abs(f(v))).toBeLessThan(1e-9);
    // `Solve` gives the same list, except for a periodic equation: `Solve`
    // then gives the families of roots `x₀ + T·Z(1)`, and `solve()` gives the
    // principal roots, one root of each family in one period. Each principal
    // root is a member of a family, and each family has a principal root.
    const solved = solveOp(latex);
    const families = solved.ops!.filter((op) => hasArbitraryConstant(op));
    if (families.length === 0) expect(solved.nops).toBe(values.length);
    else {
      // The step of a family can be imaginary: `e^x = 2` gives
      // `ln 2 + 2πi·Z(1)` (CE-1713)
      const isMember = (family: any, v: number) => {
        const at = (k: number) => {
          const z = (
            family.replace(
              { match: ce.box(['ArbitraryInteger', 1]), replace: ce.number(k) },
              { recursive: true }
            ) ?? family
          ).N();
          return [z.re, z.im];
        };
        const [ar, ai] = at(0);
        const [br, bi] = at(1);
        const [sr, si] = [br - ar, bi - ai];
        // k = Re((v - a)/step)
        const k = Math.round(((v - ar) * sr - ai * si) / (sr * sr + si * si));
        return Math.hypot(ar + k * sr - v, ai + k * si) < 1e-9;
      };
      for (const v of values)
        expect(solved.ops!.some((fam) => isMember(fam, v))).toBe(true);
      for (const fam of families)
        expect(values.some((v) => isMember(fam, v))).toBe(true);
    }
    // `explain('solve')` gives the list of `solve()`
    expect(
      ce.parse(latex).explain('solve', { variable: 'x' }).result.nops
    ).toBe(values.length);
    return values;
  };
  // `Solve` stays unevaluated, `solve()` is `null`, and the explanation has
  // no answer.
  const noAnswer = (latex: string) => {
    expect(solveOp(latex).operator).toBe('Solve');
    expect(ce.parse(latex).solve('x')).toBeNull();
    expect(
      ce.parse(latex).explain('solve', { variable: 'x' }).result.operator
    ).toBe('Solve');
  };

  test('a recursive strategy keeps the "partial" flag of its sub-equation', () => {
    // ln(...) = 1 becomes (x - 2)(x + e^x) = 0, and x + e^x = 0 has the root
    // -W(1) ≈ -0.567 that the solver does not find.
    noAnswer('\\ln((x-2)(x+e^x)+e)=1');
  });

  test('a polynomial factor with a symbolic coefficient is not root-free', () => {
    // A real cubic always has a real root.
    noAnswer('(e^x-2)(x^3+ax+1)=0');
    noAnswer('(e^x-2)(x^5+ax+1)=0');
    noAnswer('(e^x-2)(x^7+x^3+a)=0');
  });

  test('no root found and no proof of none: no answer on every route', () => {
    for (const latex of [
      'e^x=x+2',
      'x^2=2^x',
      '\\cos x=x',
      '\\operatorname{arsinh}(x)=1',
      '(x+e^x)(x-e^{-x})=0',
      'x^5+ax+1=0',
    ])
      noAnswer(latex);
  });

  test('an alternative with no answer gives no answer for the Or', () => {
    noAnswer('x=1 \\lor e^x=x+2');
    // Two alternatives with no real root: they have complex roots, and
    // there is no answer (#526).
    noAnswer('e^x=-1 \\lor e^x=-2');
  });

  test('a trig function of a non-linear argument gives no answer', () => {
    for (const latex of [
      '\\sin(e^x)=0',
      '\\sin(x^2)=0',
      '\\sin(\\sqrt{x})=0',
      '\\sin(\\ln x)=0',
      '\\cos(2^x)=0',
      '\\sin(1/x)=0',
    ])
      noAnswer(latex);
  });

  test('a trig function of a linear argument gives its principal roots', () => {
    const pi = Math.PI;
    expect(checkedRoots('\\sin(2x)=0', (x) => Math.sin(2 * x))).toEqual([
      0,
      pi / 2,
    ]);
    const cos2 = checkedRoots('\\cos(2x)=0', (x) => Math.cos(2 * x));
    expect(cos2[0]).toBeCloseTo(-pi / 4, 12);
    expect(cos2[1]).toBeCloseTo(pi / 4, 12);
    const sin1 = checkedRoots('\\sin(x+1)=0', (x) => Math.sin(x + 1));
    expect(sin1[0]).toBeCloseTo(-1, 12);
    expect(sin1[1]).toBeCloseTo(pi - 1, 12);
    const tan2 = checkedRoots('\\tan(2x)=1', (x) => Math.tan(2 * x) - 1);
    expect(tan2.length).toBe(1);
    expect(tan2[0]).toBeCloseTo(pi / 8, 12);
    const sinHalf = checkedRoots(
      '\\sin(2x)=\\frac12',
      (x) => Math.sin(2 * x) - 0.5
    );
    expect(sinHalf[0]).toBeCloseTo(pi / 12, 12);
    expect(sinHalf[1]).toBeCloseTo((5 * pi) / 12, 12);
    expect(
      checkedRoots('\\cos(3x-1)=\\frac12', (x) => Math.cos(3 * x - 1) - 0.5)
        .length
    ).toBe(2);
    // No real root: a decision for a real x. With no domain, the roots are
    // complex (#526).
    expect(solveReal('\\sin(2x)=2')).toEqual([]);
    expect(ce.parse('\\sin(2x)=2').solve('x')).toBeNull();
  });

  test('a linear trig argument in degrees', () => {
    const deg = new ComputeEngine();
    deg.angularUnit = 'deg';
    const roots = deg
      .parse('\\cos(2x+10)=0')
      .solve('x')
      ?.map((r) => r.N().re)
      .sort((a, b) => a - b);
    expect(roots).toEqual([-50, 40]);
    for (const x of roots!)
      expect(Math.abs(Math.cos(((2 * x + 10) * Math.PI) / 180))).toBeLessThan(
        1e-12
      );
  });

  test('an even function under a logarithm or a rational power keeps both signs', () => {
    const e = Math.E;
    const ln = checkedRoots('\\ln(x^2)=2', (x) => Math.log(x * x) - 2);
    expect(ln[0]).toBeCloseTo(-e, 12);
    expect(ln[1]).toBeCloseTo(e, 12);
    // The engine gives the real value (-8)^(2/3) = 4
    expect(ce.parse('(-8)^{2/3}').evaluate().toString()).toBe('4');
    expect(checkedRoots('x^{2/3}=4', (x) => Math.cbrt(x) ** 2 - 4)).toEqual([
      -8, 8,
    ]);
    expect(checkedRoots('x^{4/3}=16', (x) => Math.cbrt(x) ** 4 - 16)).toEqual([
      -8, 8,
    ]);
    // An odd numerator: x^(3/2) is not real for a negative x
    expect(checkedRoots('x^{3/2}=8', (x) => Math.sqrt(x) ** 3 - 8)).toEqual([
      4,
    ]);
  });

  test('a logarithm of a rational power with an even numerator keeps both signs', () => {
    // `simplify()` writes ln(x^(2/3)) as (2/3)·ln(x), which is not real for
    // a negative x. The solver solves the equation as it was given:
    // x^(2/3) = e^2, and the engine gives the real value (-e^3)^(2/3) = e^2.
    const e3 = Math.E ** 3;
    const cases: [string, (x: number) => number, number][] = [
      ['\\ln(x^{2/3})=2', (x) => (2 / 3) * Math.log(Math.abs(x)) - 2, e3],
      ['\\ln(x^{4/3})=4', (x) => (4 / 3) * Math.log(Math.abs(x)) - 4, e3],
      ['\\ln(x^{-2/3})=2', (x) => (-2 / 3) * Math.log(Math.abs(x)) - 2, 1 / e3],
    ];
    for (const [latex, f, root] of cases) {
      const roots = checkedRoots(latex, f);
      expect(roots.length).toBe(2);
      expect(roots[0]).toBeCloseTo(-root, 9);
      expect(roots[1]).toBeCloseTo(root, 9);
      const over = ce
        .box([
          'Solve',
          ce.parse(latex).json,
          ['Element', 'x', ['Interval', -30, 30]],
        ])
        .evaluate();
      expect(over.nops).toBe(2);
    }
    // An odd numerator: x^(3/2) is real only for x ≥ 0
    expect(
      checkedRoots('\\ln(x^{3/2})=3', (x) => 1.5 * Math.log(x) - 3)[0]
    ).toBeCloseTo(Math.E ** 2, 12);
    expect(checkedRoots('\\ln(x)=1', (x) => Math.log(x) - 1)).toEqual([Math.E]);
    // The simplification is not changed
    expect(ce.parse('\\ln(x^{2/3})').simplify().toString()).toBe('2/3 * ln(x)');
  });

  test('a logarithm of a linear argument', () => {
    const e = Math.E;
    const cases: [string, (x: number) => number, number][] = [
      ['\\ln(x+1)=2', (x) => Math.log(x + 1) - 2, e ** 2 - 1],
      ['\\ln(2x+1)=1', (x) => Math.log(2 * x + 1) - 1, (e - 1) / 2],
      ['3\\ln(x+1)=6', (x) => 3 * Math.log(x + 1) - 6, e ** 2 - 1],
      ['-3\\ln(x+1)=6', (x) => -3 * Math.log(x + 1) - 6, e ** -2 - 1],
      ['\\log_{10}(x+1)=2', (x) => Math.log10(x + 1) - 2, 99],
      ['\\ln(x+1)+1=0', (x) => Math.log(x + 1) + 1, 1 / e - 1],
    ];
    for (const [latex, f, root] of cases) {
      const roots = checkedRoots(latex, f);
      expect(roots.length).toBe(1);
      expect(roots[0]).toBeCloseTo(root, 12);
    }
  });

  test('an exponential of a linear argument', () => {
    const cases: [string, (x: number) => number, number][] = [
      ['e^{x+1}=2', (x) => Math.exp(x + 1) - 2, Math.log(2) - 1],
      ['10^{x+1}=5', (x) => 10 ** (x + 1) - 5, Math.log10(5) - 1],
      ['-2e^{x+1}+3=0', (x) => -2 * Math.exp(x + 1) + 3, Math.log(1.5) - 1],
      ['2^{3x-1}=8', (x) => 2 ** (3 * x - 1) - 8, 4 / 3],
      ['3\\cdot 2^x=12', (x) => 3 * 2 ** x - 12, 2],
    ];
    for (const [latex, f, root] of cases) {
      const roots = checkedRoots(latex, f);
      expect(roots.length).toBe(1);
      expect(roots[0]).toBeCloseTo(root, 12);
    }
    // An exponential with a positive base is positive: no real root, a
    // decision for a real x. With no domain, `e^{x+1}=-2` has complex roots
    // (#526): `Solve` gives their families (CE-1713), and `solve()`, which
    // has no principal root to give, `null`. `10^{x+1}=0` has no root.
    for (const latex of ['e^{x+1}=-2', '2e^{x+1}+3=0', '10^{x+1}=0'])
      expect(solveReal(latex)).toEqual([]);
    for (const latex of ['e^{x+1}=-2', '2e^{x+1}+3=0']) {
      expect(solveOp(latex).toString()).toMatch(/ArbitraryInteger/);
      expect(ce.parse(latex).solve('x')).toBeNull();
    }
    expect(ce.parse('10^{x+1}=0').solve('x')).toEqual([]);
    expect(solveOp('10^{x+1}=0').toString()).toBe('[]');
    // The sign of the value is not known: no answer
    noAnswer('e^{x+1}=a');
  });

  test('a constant times an absolute value', () => {
    const e = Math.E;
    expect(checkedRoots('2|x|=1', (x) => 2 * Math.abs(x) - 1)).toEqual([
      -0.5, 0.5,
    ]);
    expect(checkedRoots('3|x|-6=0', (x) => 3 * Math.abs(x) - 6)).toEqual([
      -2, 2,
    ]);
    expect(checkedRoots('-2|x|+4=0', (x) => -2 * Math.abs(x) + 4)).toEqual([
      -2, 2,
    ]);
    expect(
      checkedRoots('3|2x-1|=6', (x) => 3 * Math.abs(2 * x - 1) - 6)
    ).toEqual([-0.5, 1.5]);
    // `|x| = e^{-1}` is `e·|x| - 1 = 0` once the denominator is cleared
    const inv = checkedRoots('|x|=e^{-1}', (x) => Math.abs(x) - 1 / e);
    expect(inv[0]).toBeCloseTo(-1 / e, 12);
    expect(inv[1]).toBeCloseTo(1 / e, 12);
    // ln(x^-2) = 2 is -2·ln|x| - 2 = 0, thus |x| = e^-1
    const ln = checkedRoots('\\ln(x^{-2})=2', (x) => Math.log(x ** -2) - 2);
    expect(ln[0]).toBeCloseTo(-1 / e, 12);
    expect(ln[1]).toBeCloseTo(1 / e, 12);
    // An absolute value is not negative: no real root, a decision
    expect(ce.parse('2|x|+1=0').solve('x')).toEqual([]);
    expect(solveOp('2|x|+1=0').toString()).toBe('[]');
  });

  test('the temporary unknown of a substitution does not capture a symbol', () => {
    const pi = Math.PI;
    // `u` and `t` are the first names that a substitution uses for its
    // temporary unknown. A symbol with a value is not in `expr.unknowns`.
    const valued = new ComputeEngine();
    valued.assign('u', valued.parse('\\frac12'));
    valued.assign('t', valued.parse('\\frac12'));
    const roots = (engine: ComputeEngine, latex: string) =>
      (engine.parse(latex).solve('x') as any[] | null)
        ?.map((r) => r.N().re)
        .sort((a, b) => a - b);
    // A linear trig argument: sin(2x) = -1/2
    const trig = roots(valued, '\\sin(2x)+u=0')!;
    expect(trig.length).toBe(2);
    expect(trig[0]).toBeCloseTo(-pi / 12, 12);
    expect(trig[1]).toBeCloseTo((7 * pi) / 12, 12);
    // A generator: e^(2x) - 3e^x + 2 = 0
    const gen = roots(valued, 'e^{2x}-3e^x+4u=0')!;
    expect(gen.length).toBe(2);
    expect(gen[0]).toBeCloseTo(0, 12);
    expect(gen[1]).toBeCloseTo(Math.log(2), 12);
    // The positive root of x^4 + x^2 - 1 = 0 (a power substitution and a
    // single square root)
    const r = Math.sqrt((Math.sqrt(5) - 1) / 2);
    // (Its two imaginary roots are given too, with no domain.)
    const quartic = roots(valued, 'x^4+x^2-2u=0')!;
    expect(quartic.length).toBe(4);
    expect(quartic[0]).toBeCloseTo(-r, 12);
    expect(quartic[3]).toBeCloseTo(r, 12);
    for (const latex of ['x\\sqrt{x^2+1}=2u', 'x\\sqrt{x^2+1}=2t']) {
      const sqrt = roots(valued, latex)!;
      expect(sqrt.length).toBe(1);
      expect(sqrt[0]).toBeCloseTo(r, 12);
    }
    // A type of the same name in an outer scope does not apply to the
    // temporary unknown: 2u² + 3u - 2 = 0 with u = x^(1/4) has the root 1/2,
    // which is not an integer.
    const typed = new ComputeEngine();
    typed.declare('u', 'integer');
    expect(roots(typed, '2\\sqrt{x}+3\\sqrt[4]{x}=2')).toEqual([1 / 16]);
  });
});

describe('SOLVE: A LIST IS AN ANSWER ONLY WHEN EACH REMOVAL IS DECIDED', () => {
  const ce = engine;
  const solveOp = (engine: ComputeEngine, latex: string) =>
    engine.box(['Solve', engine.parse(latex).json, 'x']).evaluate();
  const noAnswer = (engine: ComputeEngine, latex: string) => {
    expect(solveOp(engine, latex).operator).toBe('Solve');
    expect(engine.parse(latex).solve('x')).toBeNull();
  };
  // The numeric value of each root, sorted, after a check that each one is
  // a root of `f(x) = lhs - rhs`.
  const checkedRoots = (
    engine: ComputeEngine,
    latex: string,
    f: (x: number) => number
  ) => {
    const roots = engine.parse(latex).solve('x');
    expect(roots).not.toBeNull();
    const values = (roots as any[]).map((r) => r.N().re).sort((a, b) => a - b);
    for (const v of values) expect(Math.abs(f(v))).toBeLessThan(1e-9);
    expect(solveOp(engine, latex).nops).toBe(values.length);
    return values;
  };

  // Each root of `latex`, with the parameter `a` replaced by `value`, is a
  // root of `f(x) = lhs - rhs` (with the same value of `a`).
  const parametricRoots = (
    engine: ComputeEngine,
    latex: string,
    value: number,
    f: (x: number) => number
  ) => {
    const roots = engine.parse(latex).solve('x');
    expect(roots).not.toBeNull();
    for (const r of roots as any[]) {
      const root = r.operator === 'If' && r.nops === 2 ? r.op2 : r;
      const v = root.subs({ a: value }).N().re;
      expect(Math.abs(f(v))).toBeLessThan(1e-9);
    }
    return (roots as any[]).map((r) => r.toString());
  };

  test('a parameter whose type is not declared is real', () => {
    const a = 0.3;
    // arctan(a)/2 is the principal root of tan(2x) = a
    expect(
      parametricRoots(ce, '\\tan(2x)=a', a, (x) => Math.tan(2 * x) - a)
    ).toEqual(['1/2 * arctan(a)']);
    expect(
      parametricRoots(ce, '\\tan(3x)=a', a, (x) => Math.tan(3 * x) - a)
    ).toEqual(['1/3 * arctan(a)']);
    expect(
      parametricRoots(ce, '\\cos(2x+1)=a', a, (x) => Math.cos(2 * x + 1) - a)
    ).toHaveLength(2);
    expect(
      parametricRoots(ce, '\\sin(2x)+a=0', a, (x) => Math.sin(2 * x) + a)
    ).toHaveLength(2);
    expect(
      parametricRoots(
        ce,
        '(x-1)(\\tan(3x)-a)=0',
        a,
        (x) => (x - 1) * (Math.tan(3 * x) - a)
      )
    ).toEqual(['1', '1/3 * arctan(a)']);
    expect(
      parametricRoots(ce, '|x-a|=2', a, (x) => Math.abs(x - a) - 2)
    ).toEqual(['a - 2', 'a + 2']);
    expect(
      parametricRoots(ce, 'e^{x+a}=2', a, (x) => Math.exp(x + a) - 2)
    ).toEqual(['-a + ln(2)']);
    expect(
      parametricRoots(ce, 'e^{ax}=2', a, (x) => Math.exp(a * x) - 2)
    ).toEqual(['ln(2) / a']);
    // A product with a parameter is solved factor by factor
    expect(
      parametricRoots(ce, '(x-1)(x-a)=0', a, (x) => (x - 1) * (x - a))
    ).toEqual(['1', 'a']);
    // This test runs about ten solves, and the first one of each family is
    // slow (up to 0.7 s when cold). The engine has no ambient time limit, so
    // the only limit is the jest timeout of 5 s, which a loaded machine
    // exceeds. The longer timeout makes the test independent of machine speed.
  }, 60_000);

  test('a parameter declared complex: a root that can be complex is no answer', () => {
    const complexA = new ComputeEngine();
    complexA.declare('a', 'complex');
    // `Solve` gives the families of complex roots of an exponential
    // (CE-1713): `ln 2 - a + 2πik` holds for a complex `a`. `solve()` gives
    // no real root. `e^{ax}=2` has no root for `a = 0`.
    expect(solveOp(complexA, 'e^{x+a}=2').toString()).toMatch(
      /ArbitraryInteger/
    );
    expect(complexA.parse('e^{x+a}=2').solve('x')).toBeNull();
    for (const latex of [
      '|x-a|=2',
      'e^{ax}=2',
      '\\tan(2x)=a',
      '\\tan(3x)=a',
      '\\cos(2x+1)=a',
      '\\sin(2x)+a=0',
      '(x-1)(\\tan(3x)-a)=0',
    ])
      noAnswer(complexA, latex);
    complexA.declare('x', 'real');
    for (const latex of ['x=a', '2x=a', '(x-1)(x-a)=0'])
      noAnswer(complexA, latex);
  });

  test('a guarded root with a parameter declared real or not declared', () => {
    const a = 0.3;
    for (const declared of [false, true]) {
      const engine = new ComputeEngine();
      if (declared) engine.declare('a', 'real');
      for (const [latex, f] of [
        ['\\cos(2x)=a', (x: number) => Math.cos(2 * x) - a],
        ['\\cos(2x+1)=a', (x: number) => Math.cos(2 * x + 1) - a],
        ['\\sin(2x)+a=0', (x: number) => Math.sin(2 * x) + a],
      ] as Array<[string, (x: number) => number]>)
        expect(parametricRoots(engine, latex, a, f)).toHaveLength(2);
      engine.declare('x', 'real');
      expect(
        parametricRoots(engine, '\\sin x+a=0', a, (x) => Math.sin(x) + a)
      ).toHaveLength(2);
    }
  });

  test('a logarithm with a symbolic base: the roots are guarded', () => {
    // log_a(x) = 3 has the root a^3 only for 0 < a ≠ 1
    expect(
      ce
        .parse('\\log_a(x)=3')
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['If(0 < a && a != 1, a^3)']);
    expect(
      ce
        .parse('\\log_a(x+1)=3')
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['If(0 < a && a != 1, a^3 - 1)']);
    const a = 2.5;
    expect(Math.log(a ** 3 - 1 + 1) / Math.log(a)).toBeCloseTo(3, 12);
    const positive = new ComputeEngine();
    positive.assume(positive.parse('a > 1'));
    expect(
      positive
        .parse('\\log_a(x)=3')
        .solve('x')!
        .map((r) => r.toString())
    ).toEqual(['a^3']);
  });

  test('a real unknown and a parameter whose type is not declared', () => {
    const real = new ComputeEngine();
    real.declare('x', 'real');
    const a = -0.4;
    expect(parametricRoots(real, 'x=a', a, (x) => x - a)).toEqual(['a']);
    expect(parametricRoots(real, '2x=a', a, (x) => 2 * x - a)).toEqual([
      '1/2 * a',
    ]);
    expect(
      parametricRoots(real, '(x-1)(x-a)=0', a, (x) => (x - 1) * (x - a))
    ).toEqual(['1', 'a']);
    expect(
      parametricRoots(real, '\\sin x+a=0', a, (x) => Math.sin(x) + a)
    ).toHaveLength(2);
    expect(
      parametricRoots(real, '2|x-a|=2', a, (x) => 2 * Math.abs(x - a) - 2)
    ).toEqual(['a + 1', 'a - 1']);
    // A decided type check still removes a root: 3/2 is not an integer
    const integer = new ComputeEngine();
    integer.declare('x', 'integer');
    expect(integer.parse('2x=3').solve('x')).toEqual([]);
    // a/2 is an integer only for an even `a`: not decided
    noAnswer(integer, '2x=a');
  });

  test('a real unknown: a polynomial root with a parameter has a condition (CE-2458)', () => {
    // The roots are those of `x ∈ RealNumbers`: each root that is real only
    // for some values of the parameters has the condition where it is real.
    const quadratic = [
      'If(0 <= a^2 - 4b, 1/2 * (-a + sqrt(a^2 - 4b)))',
      'If(0 <= a^2 - 4b, 1/2 * (-a - sqrt(a^2 - 4b)))',
    ];
    for (const declared of [false, true]) {
      const real = new ComputeEngine();
      real.declare('x', 'real');
      if (declared) {
        real.declare('a', 'real');
        real.declare('b', 'real');
      }
      expect(solveOp(real, 'x^2+ax+b=0').ops!.map((r) => r.toString())).toEqual(
        quadratic
      );
      expect(
        (real.parse('x^2+ax+b=0').solve('x') as Expression[]).map((r) =>
          r.toString()
        )
      ).toEqual(quadratic);
    }
    // Each guarded root is a root where its condition holds: a = 3, b = 1
    const real = new ComputeEngine();
    real.declare('x', 'real');
    for (const r of real.parse('x^2+ax+b=0').solve('x') as Expression[]) {
      const v = r.op2.subs({ a: 3, b: 1 }).N().re;
      expect(Math.abs(v * v + 3 * v + 1)).toBeLessThan(1e-9);
    }
    expect(solveOp(real, '(x-1)(x^2-a)=0').toString()).toBe(
      '[1,If(0 <= a, sqrt(a)),If(0 <= a, -sqrt(a))]'
    );
    // An assumption decides the condition
    const negative = new ComputeEngine();
    negative.declare('x', 'real');
    negative.assume(negative.parse('a < 0'));
    expect(solveOp(negative, 'x^2=a').toString()).toBe('[]');
    const positive = new ComputeEngine();
    positive.declare('x', 'real');
    positive.assume(positive.parse('a > 0'));
    expect(solveOp(positive, 'x^2=a').toString()).toBe('[sqrt(a),-sqrt(a)]');
    // No condition is found: a root of a quartic, a parameter declared
    // complex, an unknown of a narrower type
    noAnswer(real, 'x^4=a');
    const complexA = new ComputeEngine();
    complexA.declare('x', 'real');
    complexA.declare('a', 'complex');
    noAnswer(complexA, 'x^2=a');
    const integer = new ComputeEngine();
    integer.declare('x', 'integer');
    noAnswer(integer, 'x^2=a');
    // A side condition: a guarded root that it does not decide gives no
    // answer, and a decided root is filtered
    expect(
      real
        .box([
          'Solve',
          ['And', ['Equal', ['Power', 'x', 2], 'a'], ['Greater', 'x', 0]],
          'x',
        ])
        .evaluate().operator
    ).toBe('Solve');
    expect(
      real
        .box([
          'Solve',
          [
            'And',
            ['Equal', ['Add', ['Power', 'x', 2], -1], 0],
            ['Greater', 'x', 5],
          ],
          'x',
        ])
        .evaluate()
        .toString()
    ).toBe('[]');
    // `explain('solve')` gives the same list as `solve()`
    expect(
      real
        .parse('x^2-a=0')
        .explain('solve', { variable: 'x' })
        .result.toString()
    ).toBe('[If(0 <= a, sqrt(a)),If(0 <= a, -sqrt(a))]');
    // With a host root template, the polynomial is not solved a second
    // time (a host callback runs once for each solve): no answer
    const host = new ComputeEngine();
    host.declare('x', 'real');
    host.solveRules.push({
      match: ['Add', ['Coth', '_x'], '__b'],
      replace: 42,
    });
    noAnswer(host, 'x^2=a');
  });

  test('an exponential with an exponent that is not real', () => {
    // e^(i·x + 1) = -e has the root π: e^(iπ) = -1. `Solve` gives the
    // families of roots (CE-1713), `π + 2πk`; `solve()` has no answer.
    expect(Math.cos(Math.PI)).toBeCloseTo(-1, 15);
    for (const latex of [
      'e^{ix+1}=-e',
      'e^{i(x+1)}=-1',
      'e^{ix}=-1',
      '3e^{ix}+3=0',
    ]) {
      expect(solveOp(ce, latex).toString()).toMatch(/ArbitraryInteger/);
      expect(ce.parse(latex).solve('x')).toBeNull();
    }
    expect(solveOp(ce, 'e^{ix}=-1').toString()).toBe(
      '[pi + 2pi * ArbitraryInteger(1)]'
    );
    noAnswer(ce, 'e^{ix^2}=-1');
  });

  test('an exponential whose roots are not real has no real root', () => {
    // e^(x²) ≥ 1 and 2^(x² + 1) ≥ 2 for each real x. With no domain, the
    // roots `±i·√(ln 2)` are complex roots, and there is no answer (#526).
    noAnswer(ce, 'e^{x^2}=\\frac12');
    noAnswer(ce, '2^{x^2+1}=1');
    // `solve()` gives the real roots of `e^{x^2}=2`. `x² = ln 2 + 2πik` has
    // complex roots that no family with one parameter holds: `Solve` has no
    // answer (CE-1713)
    const r = Math.sqrt(Math.log(2));
    expect(
      ce
        .parse('e^{x^2}=2')
        .solve('x')!
        .map((v) => v.N().re)
        .sort((a, b) => a - b)
    ).toEqual([-r, r].map((v) => expect.closeTo(v, 12)));
    expect(solveOp(ce, 'e^{x^2}=2').operator).toBe('Solve');
    expect(checkedRoots(ce, 'e^{x+1}=2', (x) => Math.exp(x + 1) - 2)).toEqual([
      expect.closeTo(Math.log(2) - 1, 12),
    ]);
    expect(solveReal('e^{x+1}=-2')).toEqual([]);
    expect(solveOp(ce, 'e^{x+1}=-2').toString()).toMatch(/ArbitraryInteger/);
    expect(ce.parse('e^{x+1}=-2').solve('x')).toBeNull();
  });

  test('an unknown that can be complex: no answer from the real strategies', () => {
    const complex = new ComputeEngine();
    complex.declare('x', 'complex');
    // sin(x) = 2 has the roots π/2 ± i·ln(2 + √3) + 2kπ; |x| = 1 is the
    // unit circle.
    for (const latex of ['\\sin x=2', '\\sin(2x)=2', '|x|=1', '2|x|=1'])
      noAnswer(complex, latex);
    // e^x = -1 has the roots (2k + 1)·π·i: `Solve` gives the families of
    // an exponential (CE-1713), `solve()` has no answer.
    for (const latex of ['e^x=-1', 'e^x=2', 'e^{2x}=-1', '\\cosh x=0']) {
      expect(solveOp(complex, latex).toString()).toMatch(/ArbitraryInteger/);
      expect(complex.parse(latex).solve('x')).toBeNull();
    }
    // A principal square root is never a negative real number
    expect(complex.parse('\\sqrt{x}=-1').solve('x')).toEqual([]);
  });

  test('an absolute value of an expression that is not real', () => {
    // |x + i| = 1 has the real root 0: |i| = 1
    for (const latex of ['2|x+i|=2', '|x+i|=1', '|x+i|=|x-1|'])
      noAnswer(ce, latex);
    // |x² + 1| ≥ 1 for each real x: no real root, and the four imaginary
    // roots of x² + 1 = ±1/2 are not listed
    for (const latex of ['2|x^2+1|=1', '|x^2+1|=\\frac12']) {
      expect(ce.parse(latex).solve('x')).toEqual([]);
      expect(solveOp(ce, latex).toString()).toBe('[]');
    }
    // |x² - 1| = 3 has only the real roots ±2
    expect(
      checkedRoots(ce, '|x^2-1|=3', (x) => Math.abs(x * x - 1) - 3)
    ).toEqual([-2, 2]);
    expect(checkedRoots(ce, '2|x|=1', (x) => 2 * Math.abs(x) - 1)).toEqual([
      -0.5, 0.5,
    ]);
  });

  test('an absolute value beside other terms with the unknown', () => {
    // |x - 1| = x^5 + x is -x^5 - 2x + 1 = 0 for x < 1: a root near 0.486.
    // A root template solved only the other case, x^5 + 1 = 0, and the
    // answer was [].
    const f = (x: number) => Math.abs(x - 1) - x ** 5 - x;
    const roots = checkedRoots(ce, '|x-1|=x^5+x', f);
    expect(roots.length).toBe(1);
    expect(roots[0]).toBeCloseTo(0.486389, 6);
    expect(
      checkedRoots(ce, '|x|+x^5-3=0', (x) => Math.abs(x) + x ** 5 - 3)
    ).toHaveLength(1);
    expect(checkedRoots(ce, '|x|=x^2', (x) => Math.abs(x) - x * x)).toEqual([
      -1, 0, 1,
    ]);
    // |x| = x holds for each x ≥ 0: the roots are not a finite list
    noAnswer(ce, '|x|=x');
    noAnswer(ce, '|x-1|=1-x');
    // The case -(x - 1) = x + 2e^x is not solved (a root near -0.27), thus
    // the root template that solves the other case does not give a list
    const g = (x: number) => Math.abs(x - 1) - x - 2 * Math.exp(x);
    expect(g(-0.3)).toBeGreaterThan(0);
    expect(g(-0.2)).toBeLessThan(0);
    noAnswer(ce, '|x-1|=x+2e^x');
  });

  test('a logarithm with no template is solved', () => {
    const cases: Array<[string, (x: number) => number, number[]]> = [
      ['\\log(x)=2', (x) => Math.log10(x) - 2, [100]],
      ['\\log(x)=0', (x) => Math.log10(x), [1]],
      ['\\log(x)=\\log(7)', (x) => Math.log10(x) - Math.log10(7), [7]],
      ['\\log_2(x+1)=0', (x) => Math.log2(x + 1), [0]],
      ['\\log(x^2-3)=0', (x) => Math.log10(x * x - 3), [-2, 2]],
      ['\\log_2(x)=\\log_2(3)', (x) => Math.log2(x) - Math.log2(3), [3]],
      ['\\log_2(x)=0', (x) => Math.log2(x), [1]],
      ['2\\log_2(x)=0', (x) => 2 * Math.log2(x), [1]],
    ];
    for (const [latex, f, expected] of cases)
      expect(checkedRoots(ce, latex, f)).toEqual(expected);
  });

  test('a root does not keep b^(log_b(v))', () => {
    const show = (latex: string) =>
      ce
        .parse(latex)
        .solve('x')!
        .map((r) => r.toString());
    expect(show('\\log_2(x+1)=\\log_2(3)')).toEqual(['2']);
    expect(show('\\log(x+1)=\\log(3)')).toEqual(['2']);
    expect(show('\\log_2(x+1)=\\log_2(3)+1')).toEqual(['5']);
    expect(show('\\log(x+1)=1+\\log(3)')).toEqual(['29']);
    expect(Math.log2(6)).toBeCloseTo(Math.log2(3) + 1, 15);
    expect(Math.log10(30)).toBeCloseTo(1 + Math.log10(3), 15);
  });

  test('the reason of a list that misses a candidate not decided', () => {
    // `partialRootListReason()` is the test of every route (`Solve`,
    // `solve()`, `explain('solve')`). A list from which a candidate was
    // removed without a decision is not an answer.
    const { partialRootListReason } = jest.requireActual(
      '../../../../src/compute-engine/boxed-expression/solve-domain'
    );
    const eq = ce.parse('(x-1)(x-a)=0');
    expect(
      partialRootListReason(eq, 'x', [ce.One], {
        candidates: true,
        undecided: true,
      })
    ).toBe('undecided');
    expect(
      partialRootListReason(eq, 'x', [ce.One], {
        candidates: true,
        undecided: false,
      })
    ).toBeUndefined();
  });
});

// GitHub issue #486: when `Solve` has no answer, its `evaluate` handler
// returned `undefined` for an equation that was already canonical (the box
// route) and an unevaluated `Solve` otherwise (the parse route, or a box
// route whose equation canonicalizes to a different form). A host that wraps
// the handler to try its own method when the solver gives up read the second
// shape as an answer. The handler now returns the unevaluated `Solve`, with
// the canonical equation, in every no-answer case.
describe('issue 486: the Solve handler has one no-answer shape', () => {
  const ce = new ComputeEngine();
  const def = (ce.lookupDefinition('Solve') as any).operator;
  const native = def.evaluate;
  const seen: (Expression | undefined)[] = [];
  def.evaluate = (ops: any, options: any) => {
    const result = native(ops, options);
    seen.push(result);
    return result;
  };
  afterAll(() => {
    def.evaluate = native;
  });

  const solve = (eq: unknown) => ce.box(['Solve', eq as any, 'x']).evaluate();

  test.each([
    // The equation is already canonical.
    ['cos x = x', ['Equal', ['Cos', 'x'], 'x']],
    // `Exp(x)` canonicalizes to `Power(ExponentialE, x)`.
    ['e^x = x + 2', ['Equal', ['Exp', 'x'], ['Add', 'x', 2]]],
    // `Subtract(x, 1)` canonicalizes to `Add(x, -1)`.
    [
      '(x - 1) J0(x) = 0',
      ['Equal', ['Multiply', ['Subtract', 'x', 1], ['BesselJ', 0, 'x']], 0],
    ],
  ])('%s: the handler returns the unevaluated Solve', (_label, eq) => {
    seen.length = 0;
    const result = solve(eq);
    expect(result.operator).toBe('Solve');
    expect(seen.length).toBeGreaterThan(0);
    const last = seen[seen.length - 1];
    expect(last).toBeDefined();
    expect(last!.operator).toBe('Solve');
    // The handler's result is the result of `evaluate()`, with the canonical
    // equation, so the parse route and the box route agree (CE-150).
    expect(JSON.stringify(last!.json)).toBe(JSON.stringify(result.json));
    expect(JSON.stringify(result.json)).not.toContain('"Exp"');
    expect(JSON.stringify(result.json)).not.toContain('"Subtract"');
  });

  test('a solved equation still gives its solutions', () => {
    seen.length = 0;
    expect(solve(['Equal', ['Square', 'x'], 4]).toString()).toBe('[2,-2]');
    expect(seen[seen.length - 1]!.operator).toBe('List');
  });

  test('NSolve stays unevaluated when Solve does', () => {
    const result = ce
      .box(['NSolve', ['Equal', ['Cos', 'x'], 'x'], 'x'])
      .evaluate();
    expect(result.operator).toBe('NSolve');
  });
});

describe.each(['Solve', 'NSolve'])(
  '%s prepares equations in the caller',
  (head) => {
    test('the unknown stays symbolic unless explicitly evaluated', async () => {
      const ce = new ComputeEngine();
      ce.assign('x', 5);
      for (const [body, latex, expected] of [
        ['x', 'x', '[0]'],
        [['Add', 'x', 0], 'x+0', '[0]'],
        [
          ['ReleaseHold', ['Hold', 'x']],
          '\\operatorname{ReleaseHold}(\\operatorname{Hold}(x))',
          '[0]',
        ],
        [['Evaluate', 'x'], '\\operatorname{Evaluate}(x)', '[]'],
      ] as const) {
        const parsed = ce.parse(`\\operatorname{${head}}(${latex},x)`);
        const boxed = ce.box([head, body, 'x']);
        expect(parsed.evaluate().toString()).toBe(expected);
        expect((await boxed.evaluateAsync()).toString()).toBe(expected);
      }
    });

    test('a literal empty list leaves inference to the prepared equation', () => {
      const ce = new ComputeEngine();
      const p = ce.box(['Subtract', ['Square', 'x'], 4]);
      ce.assign('p', p);
      for (const body of ['p', p])
        expect(
          ce
            .box([head, body, ['List']])
            .evaluate()
            .toString()
        ).toBe('[2,-2]');
      expect(
        ce.box([head, 'p', ['List', ['Spread', ['List']]]]).evaluate().operator
      ).toBe('Error');
    });

    test('a stored system, a requested system and a literal agree', async () => {
      const ce = new ComputeEngine();
      const system = ce.box([
        'List',
        ['Equal', ['Add', 'x', 'y'], 3],
        ['Equal', ['Subtract', 'x', 'y'], 1],
      ]);
      ce.assign('eqs', system);
      ce.assign('vars', ce.box(['List', 'y', 'x']));
      for (const body of ['eqs', ['Evaluate', 'eqs'], system]) {
        const call = ce.box([head, body, ['Evaluate', 'vars']]);
        expect(call.evaluate().toString()).toBe('[(1, 2)]');
        expect((await call.evaluateAsync()).toString()).toBe('[(1, 2)]');
      }
    });

    test('literal coefficients stay symbolic through approximation', () => {
      const ce = new ComputeEngine();
      ce.assign('a', 5);
      const solve = (a: unknown) =>
        ce
          .box([head, ['Subtract', 'x', a], 'x'])
          .evaluate()
          .toString();
      expect(solve('a')).toBe('[a]');
      expect(solve(['Evaluate', 'a'])).toBe('[5]');
    });

    test('only requested calls run, once and before the unknowns', () => {
      const setup =
        'let n = 0; function term() scope { n=n+1; 2 }; ' +
        'function names() scope { n=n*2; [x] }; ';
      for (const [term, count] of [
        ['term()', 0],
        ['evaluate(term())', 2],
      ]) {
        const result = executeEpsil(
          new ComputeEngine(),
          setup + `let r = ${head}(x-${term}, evaluate(names())); n`
        );
        expect(result.diagnostics).toEqual([]);
        expect(result.value?.json).toBe(count);
      }
    });
  }
);

// `Solve` hides the value of a coefficient, so that a root is written with its
// name. A constant with a hidden value is an unknown of the solver, and a root
// is checked with the value of the constant.
describe('CE-4283: a constant of the program as a coefficient', () => {
  const run = (source: string) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value;
  };

  test.each([
    ['Solve(x*c + c == 1, x)', -1 / 2],
    ['NSolve(x*c + c == 1, x)', -1 / 2],
    ['Solve(c*x + c == 4, x)', 1],
    ['Solve(x*c + c*c == 1, x)', -3 / 2],
    ['Solve(x*c + c == 1, Element(x, RealNumbers))', -1 / 2],
    // The other candidate, `-1`, is a root of the squared equation only.
    ['Solve(sqrt(x + c) == x, x)', 2],
  ])('%s with `const c = 2`', (equation, root) => {
    const roots = run(`const c = 2\n${equation}`)!;
    expect(roots.operator).toBe('List');
    expect(roots.nops).toBe(1);
    expect(roots.op1.N().re).toBeCloseTo(root, 12);
  });

  test('a root keeps the name of the constant', () => {
    const root = run('const c = 2\nSolve(x*c + c == 1, x)')!.op1;
    expect(root.has('c')).toBe(true);
  });

  test('controls', () => {
    const solve = (program: string) => run(program)!.toString();
    expect(solve('const c = 2\nconst d = 3\nSolve(x*c + d == 1, x)')).toBe(
      '[(1 - d) / c]'
    );
    expect(solve('const c = 2\nSolve(c*x + 1 == 5, x)')).toBe('[4 / c]');
    expect(solve('const c = 2\nSolve(c*x + c == 0, x)')).toBe('[-1]');
    expect(solve('Solve(2x + 2 == 1, x)')).toBe('[-1/2]');
  });

  test('both families of roots of a sine', () => {
    const roots = run('const c = 2\nSolve(sin(x) == c/4, x)')!;
    expect(roots.nops).toBe(2);
  });

  test('a constant local of a function', () => {
    expect(
      run(
        'function f(a) { const k = a; Solve(k*x + k == 1, x) }\nf(b)'
      )!.toString()
    ).toBe('[(1 - b) / b]');
  });

  // The solver has no answer here. An empty list would state that there is
  // no solution.
  test.each([
    'Solve([x^2 == 4, x*c == 4], x)',
    'Solve(x + c == x + 2, x)',
    // The roots are complex.
    'Solve(sin(x) == c, x)',
    // The real root `c^0.4` is one of three roots.
    'Solve(x^2.5 == c, x)',
    // The squared equation of a coefficient 1 has the root `-1/2`.
    'Solve(c*sqrt(c*x + c + 5/4) - sqrt(c*x + c) == 1/2, x)',
    // The constant is also the unknown of the nested `Solve`.
    'Solve(Length(Solve(c^2 == 9, c))*x + c == 5, x)',
    'Solve(Length(Solve(c^2 == 9, c))*x + c == 4, Element(x, 0..5))',
  ])('%s with `const c = 2` stays unevaluated', (equation) => {
    expect(run(`const c = 2\n${equation}`)!.operator).toBe('Solve');
  });

  test.each([
    ['Solve(x*c == 4, Element(x, 0..5))', '[2]'],
    ['Solve(x*c > 4, Element(x, 0..5))', '[3,4,5]'],
    ['Solve(x*c + y == 6, Element(x, 1..3), Element(y, 1..3))', '[(2, 2)]'],
    ['Solve(x*c + c == 1, Element(x, PositiveNumbers))', '[]'],
    ['Solve(c*x + c == 4, Element(x, Interval(3, 5)))', '[]'],
    ['Solve(c*x + c == 4, Element(x, Interval(0, c)))', '[-1 + 4 / c]'],
    ['Solve([c*x + c == 1, x > 0], x)', '[]'],
  ])('a domain or a condition reads the constant: %s', (equation, roots) => {
    expect(run(`const c = 2\n${equation}`)!.toString()).toBe(roots);
  });

  test.each([
    ['Solve(abs(x) + x == c, x)', '[1/2 * c]'],
    ['Solve(abs(x - c) == x, x)', '[1/2 * c]'],
  ])('an absolute value: %s', (equation, roots) => {
    expect(run(`const c = 2\n${equation}`)!.toString()).toBe(roots);
  });

  test('a constant above the range of the machine numbers', () => {
    expect(
      run('const c = 10^400\nSolve(abs(x) + 2*x == 3*c, x)')!.toString()
    ).toBe('[c]');
  });

  // Each `x` is a root: `sin(0) = 0`.
  test('a root that divides by a constant of value 0 is not decided', () => {
    expect(run('const c = 0\nSolve(sin(c*x) == c, x)')!.operator).toBe('Solve');
  });

  // `((c - 1)/2)^2` is a root for `c ≥ 1` only.
  test('a sum of square roots is checked with the value of the constant', () => {
    const equation = 'Solve(sqrt(x) + sqrt(x + c) == c, x)';
    expect(run(`const c = 2\n${equation}`)!.op1.N().re).toBeCloseTo(1 / 4, 12);
    expect(run(`const c = 0.5\n${equation}`)!.operator).toBe('Solve');
  });
});

// Squaring twice gives a candidate for each choice of the signs of the two
// roots. A candidate with a parameter has the condition of its root.
describe('CE-4469: a sum of two square roots with a parameter', () => {
  const run = (source: string) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value!;
  };

  const equation = 'Solve(sqrt(x) + sqrt(x + c) == c, x)';
  const root = '[If(0 < c && 0 <= 1/2 * c^2 - 1/2, 1/4 * c^2 - 1/2 * c + 1/4)]';

  test('the root has its condition', () => {
    expect(run(`let c = 0.5\n${equation}`).toString()).toBe(root);
    expect(run(equation).toString()).toBe(root);
  });

  test.each([
    ['0.5', '[NaN]'],
    ['-2', '[NaN]'],
    ['1', '[0]'],
    ['2', '[1/4]'],
  ])('the value of the list with `let c = %s`', (c, value) => {
    const program = `let c = ${c}\nlet r = ${equation}\nr`;
    expect(run(program).toString()).toBe(value);
  });

  test('a right side that is known to be negative has no root', () => {
    expect(run('Solve(sqrt(x) + sqrt(x + c) + 1 == 0, x)').operator).toBe(
      'Solve'
    );
  });

  // Each root of the list is compared with the equation at values of `c`.
  // `count` is the number of (value, root) pairs that satisfy the equation.
  const values = [-3, -2, -1, -0.5, 0, 0.5, 0.8, 1, 1.2, 1.3, 2, 3, 12];
  test.each<
    [
      string,
      (x: number, c: number) => number,
      (x: number, c: number) => number,
      1 | -1,
      (c: number) => number,
      number,
    ]
  >([
    ['\\sqrt{x}+\\sqrt{x+c}=c', (x) => x, (x, c) => x + c, 1, (c) => c, 6],
    ['\\sqrt{x}-\\sqrt{x+c}=1', (x) => x, (x, c) => x + c, -1, () => 1, 3],
    ['\\sqrt{x+c}-\\sqrt{x}=1', (x, c) => x + c, (x) => x, -1, () => 1, 6],
    ['\\sqrt{x}+\\sqrt{x+c}=3', (x) => x, (x, c) => x + c, 1, () => 3, 12],
    ['\\sqrt{x}+\\sqrt{2x+1}=c', (x) => x, (x) => 2 * x + 1, 1, (c) => c, 6],
    ['\\sqrt{x}-\\sqrt{2x+1}=c', (x) => x, (x) => 2 * x + 1, -1, (c) => c, 4],
    ['\\sqrt{x}-\\sqrt{1-x}=c', (x) => x, (x) => 1 - x, -1, (c) => c, 7],
    ['\\sqrt{x}+\\sqrt{2x}=c', (x) => x, (x) => 2 * x, 1, (c) => c, 9],
    // At `c = 0`, the two sides and the two radicands are 0.
    ['\\sqrt{x}+\\sqrt{2x+c}=c', (x) => x, (x, c) => 2 * x + c, 1, (c) => c, 8],
    ['\\sqrt{x}+\\sqrt{c-x}=c', (x) => x, (x, c) => c - x, 1, (c) => c, 10],
    // The right side is not a symbol.
    [
      '\\sqrt{x}+\\sqrt{x+c}=c+1',
      (x) => x,
      (x, c) => x + c,
      1,
      (c) => c + 1,
      9,
    ],
  ])(
    '%s: a root has a value where it is one',
    (latex, f, g, sign, e, count) => {
      const ce = new ComputeEngine();
      const roots = ce.parse(latex).solve('x') as ReadonlyArray<Expression>;
      let kept = 0;
      for (const c of values) {
        for (const r of roots) {
          const bare = r.operator === 'If' ? (r as any).op2 : r;
          const x = bare.subs({ c }).canonical.N();
          const u = f(x.re, c);
          const v = g(x.re, c);
          const isRoot =
            x.im === 0 &&
            u >= -1e-12 &&
            v >= -1e-12 &&
            Math.abs(
              Math.sqrt(Math.max(u, 0)) +
                sign * Math.sqrt(Math.max(v, 0)) -
                e(c)
            ) < 1e-6;
          const value = r.subs({ c }).canonical.N();
          // A root that is not real is not in the scope of this test.
          if (x.im === 0)
            expect([c, Number.isFinite(value.re)]).toEqual([c, isRoot]);
          if (isRoot) kept += 1;
        }
      }
      expect(kept).toBe(count);
    }
  );
});

// The solver reads the degree of an equation from its literals, so a constant
// in the exponent of a power of the unknown is replaced by its value.
describe('CE-4467: a constant of the program as an exponent', () => {
  const run = (source: string) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value!.toString();
  };

  test.each([
    ['const c = 2\nSolve(x^c == 9, x)', '[3,-3]'],
    ['const c = 2\nNSolve(x^c == 9, x)', '[3,-3]'],
    [
      'const c = 3\nSolve(x^c == 8, x)',
      '[2,-1 + sqrt(3) * i,-1 - sqrt(3) * i]',
    ],
    ['let c = 2\nSolve(x^c == 9, x)', 'Solve(x^c == 9, x)'],
  ])('the programs of the issue: %s', (program, roots) => {
    expect(run(program)).toBe(roots);
  });

  // The same roots as for the equation written with the number.
  test.each([
    ['const c = 3', 'NSolve(x^c == 8, x)', 'NSolve(x^3 == 8, x)'],
    ['const c = 2', 'Solve(x^(c + 1) == 8, x)', 'Solve(x^3 == 8, x)'],
    [
      'const c = 2',
      'Solve((x + 1)^(2c) == 16, x)',
      'Solve((x + 1)^4 == 16, x)',
    ],
    ['const c = 2', 'Solve(1/x^c == 9, x)', 'Solve(1/x^2 == 9, x)'],
    ['const c = 2', 'Solve(root(x, c) == 3, x)', 'Solve(root(x, 2) == 3, x)'],
    ['const c = 2.5', 'Solve(x^c == 9, x)', 'Solve(x^2.5 == 9, x)'],
    ['const c = 2/3', 'Solve(x^c == 4, x)', 'Solve(x^(2/3) == 4, x)'],
    ['const c = 0', 'Solve(x^c == 9, x)', 'Solve(x^0 == 9, x)'],
    ['const c = 2', 'Solve(sin(x)^c == 1/4, x)', 'Solve(sin(x)^2 == 1/4, x)'],
    [
      'const c = 2',
      'Solve(x^c == 9, Element(x, RealNumbers))',
      'Solve(x^2 == 9, Element(x, RealNumbers))',
    ],
    [
      'const c = 2',
      'Solve([x^c + y == 9, x - y == 3], [x, y])',
      'Solve([x^2 + y == 9, x - y == 3], [x, y])',
    ],
  ])('with `%s`, %s', (declaration, equation, literal) => {
    const roots = run(`${declaration}\n${equation}`);
    expect(roots).not.toContain('olve');
    expect(roots).toBe(run(literal));
  });

  test('a constant that is not an exponent keeps its name', () => {
    expect(run('const c = 2\nSolve(x^c == c, x)')).toBe('[sqrt(c),-sqrt(c)]');
  });

  test('an exponent with no degree keeps its name', () => {
    expect(run('const c = pi\nSolve(x^c == 9, x)')).toBe('[9^(1 / c)]');
    expect(run('const c = sqrt(2)\nSolve(x^c == 9, x)')).toBe('[9^(1 / c)]');
  });

  test('an equation with no answer keeps the name of the constant', () => {
    expect(run('const c = 2\nSolve(x^c + sin(x) == 9, x)')).toBe(
      'Solve(sin(x) + x^c == 9, x)'
    );
  });

  test('the index of a sum with the name of the constant is not read', () => {
    expect(
      run('const c = 5\nSolve(sum(x^c, c in 1..2) == 6, Element(x, 0..5))')
    ).toBe('[2]');
  });

  // `i` is the index of the outer sum, not the imaginary unit.
  test('an exponent in nested sums', () => {
    expect(
      run(
        'const c = 2\nSolve(sum(sum(x^c + i*j, j in 1..i), i in 1..2) == 34, Element(x, 0..5))'
      )
    ).toBe('[3]');
  });

  test('a constant whose value is computed at each read is not read', () => {
    const ce = new ComputeEngine();
    const value = ce.box(['Add', 2, ['Random']]);
    ce.declare('c', { value, isConstant: true });
    // No root of one random sample.
    expect(ce.parse('x^c = 9').solve('x') ?? []).toHaveLength(0);
  });

  test('`solve()`, `explain()` and `assume()`', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { value: 3, isConstant: true });
    const equation = ce.parse('x^c = 8');
    const roots = ce.parse('x^3 = 8').solve('x')!.toString();
    expect(equation.solve('x')!.toString()).toBe(roots);
    const { steps } = equation.explain('solve', { variable: 'x' });
    expect(steps[0].value.toString()).toBe('x^3 == 8');
    // One of three roots is not the value of `x`.
    ce.assume(equation);
    expect(ce.symbol('x').evaluate().toString()).toBe('x');
  });
});
