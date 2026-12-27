import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';

// The roots of x^n = c are complex radicals times powers of 2. Simplifying
// them must keep the imaginary part.

const ce = new ComputeEngine();

type Complex = [re: number, im: number];

const value = (e: Expression): Complex => {
  const v = e.N();
  return [v.re, v.im];
};

const distance = (a: Complex, b: Complex): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);

const power = ([a, b]: Complex, n: number): Complex => {
  let [re, im] = [1, 0];
  for (let k = 0; k < n; k++) [re, im] = [re * a - im * b, re * b + im * a];
  return [re, im];
};

function solveRoots(n: number, c: number): Complex[] {
  const roots = ce
    .expr(['Equal', ['Power', 'x', n], c])
    .solve('x') as ReadonlyArray<Expression> | null;
  return (roots ?? []).map(value);
}

// What is wrong with the roots of x^n = c, or `null` if nothing is
function defect(n: number, c: number): string | null {
  const roots = solveRoots(n, c);
  if (roots.length !== n) return `x^${n}=${c}: ${roots.length} roots`;
  for (let i = 0; i < n; i++) {
    if (!(distance(power(roots[i], n), [c, 0]) < 1e-9 * Math.abs(c)))
      return `x^${n}=${c}: ${roots[i]} is not a root`;
    for (let j = 0; j < i; j++)
      if (!(distance(roots[i], roots[j]) > 1e-6))
        return `x^${n}=${c}: ${roots[i]} is repeated`;
  }
  return null;
}

describe('Solve x^n = c', () => {
  test('x^4 = -8 has the roots 2^(1/4) (±1 ± i)', () => {
    const roots = solveRoots(4, -8);
    expect(roots.length).toBe(4);
    const r = 2 ** 0.25;
    for (const expected of [
      [r, r],
      [r, -r],
      [-r, r],
      [-r, -r],
    ] as Complex[])
      expect(roots.filter((z) => distance(z, expected) < 1e-12).length).toBe(1);
    expect(defect(4, -8)).toBeNull();
  });

  test.each([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
    'x^%i = c has that many distinct roots, for c in -40..40',
    (n) => {
      const defects: string[] = [];
      for (let c = -40; c <= 40; c++) {
        if (c === 0) continue;
        const d = defect(n, c);
        if (d !== null) defects.push(d);
      }
      expect(defects).toEqual([]);
    },
    60_000
  );
});

describe('Simplify keeps a complex radical coefficient of a power', () => {
  // (a√p + i b√p) 2^e
  const term = (p: number, a: number, b: number, e: any): Expression =>
    ce
      .expr([
        'Multiply',
        [
          'Add',
          ['Multiply', a, ['Sqrt', p]],
          ['Multiply', b, 'ImaginaryUnit', ['Sqrt', p]],
        ],
        ['Power', 2, e],
      ])
      .evaluate();

  // The values of `expr` and of its simplification, at x = 0.3
  const check = (expr: Expression) => {
    const at = (e: Expression) => value(e.subs({ x: 0.3 }));
    const before = at(expr);
    const after = at(expr.simplify());
    expect([String(expr), distance(before, after) < 1e-9]).toEqual([
      String(expr),
      true,
    ]);
  };

  test.each([
    [1, 1, ['Rational', 3, 4]],
    [1, -1, ['Rational', 3, 4]],
    [1, 2, ['Rational', 3, 4]],
    [1, 1, 'x'],
  ])('(%i√2 + %i i√2) 2^%j', (a, b, e) => check(term(2, a, b, e)));

  test('seeded random coefficients', () => {
    let seed = 12345;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const nonZero = () => (random(2) ? 1 : -1) * (1 + random(5));
    for (let i = 0; i < 200; i++) {
      const p = [2, 3, 5, 6, 8][random(5)];
      const e = random(4) === 0 ? 'x' : ['Rational', 1 + random(11), 4];
      check(term(p, nonZero(), nonZero(), e));
    }
  });

  test('a real radical coefficient still joins the power', () => {
    const expr = ce.expr(['Multiply', ['Sqrt', 2], ['Power', 2, 'x']]);
    const expected = ce.expr(['Power', 2, ['Add', 'x', ['Rational', 1, 2]]]);
    expect(expr.simplify().isSame(expected)).toBe(true);
  });
});
