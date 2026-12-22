import { ComputeEngine } from '../../../../src/compute-engine';
import {
  MPoly,
  mpolyFromBoxed,
  mpolyToBoxed,
} from '../../../../src/compute-engine/boxed-expression/multivariate-poly';
import { multivariateGCD } from '../../../../src/compute-engine/boxed-expression/multivariate-gcd';
import { gcdWithAtoms } from '../../../../src/compute-engine/boxed-expression/atom-gcd';
import {
  polynomialDegree,
  polynomialGCD,
} from '../../../../src/compute-engine/boxed-expression/polynomials';
import { executeEpsil } from '../../../../src/epsil';

// A fresh engine: the shared test engine assigns single-letter symbols.
const ce = new ComputeEngine();
const expand = (s: string) => ce.expr(['Expand', ce.parse(s)]).evaluate();
const P = (s: string, vars: string[]) => mpolyFromBoxed(ce, ce.parse(s), vars)!;
const same = (a: unknown, b: string) =>
  (a as ReturnType<typeof ce.expr>).isSame(expand(b));

describe('MPoly kernel', () => {
  test('round-trips a multivariate polynomial', () => {
    const p = P('3x^2 y + x - 5 z^3 + 7', ['x', 'y', 'z']);
    expect(same(mpolyToBoxed(ce, p), '3x^2 y + x - 5 z^3 + 7')).toBe(true);
  });

  test('clears rational coefficients to an integer primitive part', () => {
    const pp = P('(2x+3y)/2', ['x', 'y']).primitivePartInteger();
    expect(same(mpolyToBoxed(ce, pp), '2x+3y')).toBe(true);
  });

  test('add / sub / mul agree with Expand', () => {
    const a = P('x+2y', ['x', 'y']);
    const b = P('3x-y', ['x', 'y']);
    expect(same(mpolyToBoxed(ce, a.add(b)), '4x+y')).toBe(true);
    expect(same(mpolyToBoxed(ce, a.sub(b)), '-2x+3y')).toBe(true);
    expect(same(mpolyToBoxed(ce, a.mul(b)), '(x+2y)(3x-y)')).toBe(true);
  });

  test('content and primitive part', () => {
    const p = P('6x^2 y + 9 x y - 3 y', ['x', 'y']);
    expect(p.contentInteger()).toBe(3n);
    expect(
      same(mpolyToBoxed(ce, p.primitivePartInteger()), '2x^2 y + 3x y - y')
    ).toBe(true);
  });

  test('exact division (and rejection of a non-divisor)', () => {
    const v = ['x', 'y'];
    const q = MPoly.tryDivide(P('x^2 - y^2', v), P('x - y', v));
    expect(q && same(mpolyToBoxed(ce, q), 'x+y')).toBe(true);
    expect(MPoly.tryDivide(P('x^2+1', v), P('x+1', v))).toBeNull();
  });

  test('evaluation and coefficient views round-trip', () => {
    const p = P('x^2 y + 3 x y^2 - x + 5', ['x', 'y']);
    // y = 3 → 3x² + 27x − x + 5 = 3x² + 26x + 5
    expect(same(mpolyToBoxed(ce, p.evalVar(1, 3n)), '3x^2 + 26x + 5')).toBe(
      true
    );
    const cs = p.coeffsInVar(0);
    expect(MPoly.fromVarCoeffs(cs, 0, ['x', 'y']).equals(p)).toBe(true);
  });
});

describe("Brown's modular multivariate GCD", () => {
  // `multivariateGCD` returns a boxed expression (or null). Each case asserts
  // the GCD has the expected value and exactly divides both inputs (the kernel's
  // own soundness contract).
  const gcd = (a: string, b: string, vars: string[]) =>
    multivariateGCD(ce, expand(a), expand(b), vars);
  const divides = (g: ReturnType<typeof ce.expr>, s: string, vars: string[]) =>
    MPoly.tryDivide(P(s, vars), mpolyFromBoxed(ce, g, vars)!) !== null;

  test.each([
    ['(x+y)(x-y)', '(x+y)(x+2y)', ['x', 'y'], 'x+y'],
    ['(x+y+1)^2', '(x+y+1)(x-y+2)', ['x', 'y'], 'x+y+1'],
    ['x^3-y^3', 'x^2-y^2', ['x', 'y'], 'x-y'],
    ['(2x+3y)(x+y)', '(2x+3y)(x-y)', ['x', 'y'], '2x+3y'],
    ['(x+y+z)(x-z)', '(x+y+z)(y+2z)', ['x', 'y', 'z'], 'x+y+z'],
    ['(x y+z)(x+y+z)', '(x y+z)(x-z)', ['x', 'y', 'z'], 'x y+z'],
    ['(2x+y+z)(x-z)', '(2x+y+z)(y+2z)', ['x', 'y', 'z'], '2x+y+z'],
    ['(w+x+y+z)(w-x)', '(w+x+y+z)(y-z)', ['w', 'x', 'y', 'z'], 'w+x+y+z'],
    // CE-2630: the second operand has degree 0 in `y`, so one point of `y`
    // is enough, and at `y = 0` the image of the GCD has an extra `x + 3`.
    ['(3x y^2+2x+6)x^2', 'x^3(x+3)', ['x', 'y'], 'x^2'],
    ['(3x y^2+2x+6)x^2(x+3)^2', '3x^3(x+3)^3', ['x', 'y'], 'x^2(x+3)^2'],
    ['(3x y^2+2x+6)x^2(x+3)^2', '3x^3(x+3)^3', ['y', 'x'], 'x^2(x+3)^2'],
    // CE-2054: the leading coefficient in x of the GCD (1) is a proper
    // divisor of the GCD of the leading coefficients (y), so the
    // interpolated image is y·(x + y) and its primitive part is the GCD.
    ['(x+y)^2(x y+1)', '(x+y)(x y+3)', ['x', 'y'], 'x+y'],
    ['(x+y)^2(x y+1)', '3x^2 y+y^3+4x y^2+2x+2y', ['x', 'y'], 'x+y'],
    // CE-2054: the GCD is a content in x, whose leading coefficient is not 1
    ['(2y+1)(x+1)', '(2y+1)(x+2)', ['x', 'y'], '2y+1'],
    [
      '(2y+1)(3z-1)(x+y)',
      '(2y+1)(3z-1)(x-y z)',
      ['x', 'y', 'z'],
      '(2y+1)(3z-1)',
    ],
  ])('gcd(%s, %s)', (a, b, vars, want) => {
    const g = gcd(a, b, vars as string[]);
    expect(g).not.toBeNull();
    expect(same(g!, want as string)).toBe(true);
    expect(divides(g!, a, vars as string[])).toBe(true);
    expect(divides(g!, b, vars as string[])).toBe(true);
  });

  // At `z = 0` the images share `y x + 1`, whose leading coefficient `y` does
  // not divide the leading coefficient of the GCD: the point is skipped, not
  // the whole GCD (CE-2630).
  test('an evaluation point with no image GCD is skipped', () => {
    const g = gcd(
      '((y x+1)(x+1)+z x^2)(x+y+z)',
      '((y x+1)(x+2)+2z x^2)(x+y+z)',
      ['x', 'y', 'z']
    );
    expect(g).not.toBeNull();
    expect(same(g!, 'x+y+z')).toBe(true);
  });

  test('coprime inputs yield a constant (trivial) gcd', () => {
    const g = gcd('x+y', 'x+2y', ['x', 'y']);
    // 1 (constant) — the operator layer defers this to keep gcd(x,6) unevaluated.
    expect(g === null || g.unknowns.length === 0).toBe(true);
  });
});

// The coefficients of the Euclidean remainders are quotients of expressions
// whose size grows with each division: the calls below ran for minutes. The
// time limit is only a guard against a hang; each call takes less than a
// second.
const HANG_GUARD = 60_000;

/** The value of the Epsil program `source`. */
function run(source: string) {
  const engine = new ComputeEngine();
  return engine.withTimeLimit(HANG_GUARD, () => executeEpsil(engine, source))
    .value;
}

describe('GCD with functions in the coefficients (CE-3936)', () => {
  // The component R^v_uuv of the Riemann tensor of a torus.
  const TORUS = `
let e = (-sin(u) * sin(2u) * cos(u) * rho^4 - c * sin(u) * sin(2u) * rho^3 -
  2c * cos(u) * rho^3 * sin(u)^2 - 2c^2 * rho^2 * sin(u)^2 - cos(2u) * rho^2 *
  (c + rho * cos(u))^2 - c * rho * cos(u) * (c + rho * cos(u))^2) / (c + rho *
  cos(u))^4 + (-sin(2u) * rho^2 - 2c * rho * sin(u))^2 / (4(c + rho *
  cos(u))^4)
print(simplify(e))
`;

  test('simplify of the curvature of the torus ends, with the right value', () => {
    const value = run(`${TORUS}\nsimplify(e)`);
    for (const [u, c, rho] of [
      [0.7, 3, 1],
      [2.5, 2, 0.5],
      [-1.2, 4, 3],
    ])
      expect(value.subs({ u, c, rho }).N().re).toBeCloseTo(
        (-rho * Math.cos(u)) / (c + rho * Math.cos(u)),
        10
      );
  });

  const D = '(c + rho * cos(u))';
  const N = '(c^2 * sin(u) + rho^3 * sin(2u) + c * rho + cos(u))';

  test('a common factor with a function in it cancels', () => {
    const value = run(
      `simplify((${D} * ${N}^3) / (${D}^5 * (c * sin(u) + 1)))`
    );
    expect(value.toString()).toMatchInlineSnapshot(
      `"(sin(2u) * rho^3 + sin(u) * c^2 + c * rho + cos(u))^3 / ((c * sin(u) + 1) * (c + rho * cos(u))^4)"`
    );
  });

  test('polynomialGCD of coprime polynomials is 1', () => {
    expect(
      run(
        `polynomialGCD(-sin(u) * sin(2u) * rho^4 - 2c^2 * sin(u)^2 * rho^2
          - cos(2u) * rho^2 * ${D}^2 - c * rho * cos(u) * ${D}^2, ${D}^4, c)`
      ).is(1)
    ).toBe(true);
  });

  // `gcdWithAtoms()` does not read a root or an exponential, so the size of
  // the Euclidean remainders is limited.
  test.each(['sqrt(u)', 'exp(u)'])(
    'simplify of a quotient with %s in the coefficients ends',
    (f) => {
      const quotient = `(-c * rho^3 * ${f} * sin(u) - 2c^2 * rho^2 * ${f}^2
        - cos(2u) * rho^2 * (c + rho * ${f})^2
        - c * rho * (c + rho * ${f})^3) / (c + rho * ${f})^4`;
      const at = { u: 0.7, c: 3, rho: 1 };
      const value = run(`simplify(${quotient})`);
      expect(value.subs(at).N().re).toBeCloseTo(
        run(`let (u, c, rho) = (0.7, 3, 1); N(${quotient})`).re,
        10
      );
    }
  );

  const box = (s: string) => ce.parse(s);

  test('gcdWithAtoms finds the factor that holds the variable', () => {
    const f = '(x\\sin(u)+y)';
    const a = box(`${f}^2(x+\\cos(u))`);
    const b = box(`${f}(x-\\cos(u))`);
    expect(gcdWithAtoms(a, b, 'x')?.isSame(box(f))).toBe(true);
    // The result of `polynomialGCD` is monic.
    expect(polynomialGCD(a, b, 'x').isSame(box('x+\\frac{y}{\\sin(u)}'))).toBe(
      true
    );
  });

  test('a coefficient that is a sum is expanded', () => {
    const f = '((\\sin(u)+a)x+\\cos(u))';
    const g = polynomialGCD(box(`${f}(x+1)`), box(`${f}(x+2)`), 'x');
    expect(g.isSame(box('x+\\frac{\\cos(u)}{a+\\sin(u)}'))).toBe(true);
  });

  // The caller divides the operands by the GCD, so a function call must stay
  // as it is written.
  test.each(['sin(2(u + v))', 'sin(u * (u + 1))', 'sin((u + v)^4)'])(
    'a factor with %s cancels',
    (f) => {
      const value = run(
        `cancel(((x + ${f}) * (x + 1)) / ((x + ${f}) * (x + 2)), x)`
      );
      expect(value.toString()).toBe('(x + 1) / (x + 2)');
    }
  );

  // The first remainder is `-g`, which has more than 500 nodes, and the second
  // one is 0.
  test('a large common factor is found', () => {
    const g = [
      'Add',
      ['Sin', 'u'],
      ...Array.from({ length: 200 }, (_, i) => ['Power', 'x', i + 1]),
    ];
    const times = (n: number) =>
      ce.expr(['Expand', ['Multiply', ['Add', 'x', n], g]]).evaluate();
    expect(polynomialGCD(times(1), times(2), 'x').isSame(ce.expr(g))).toBe(
      true
    );
  });

  // The coefficients grow at each of the 19 steps of one division.
  test('a long division with a root in a coefficient ends', () => {
    const g = ce.withTimeLimit(HANG_GUARD, () =>
      polynomialGCD(box('x^{20}+1'), box('\\sqrt{u}x^2+bx+a+1'), 'x')
    );
    expect(g.is(1)).toBe(true);
  });

  // The remainders are expanded: their size is compared with the size of the
  // expanded operands.
  test('a large common factor of operands in factored form is found', () => {
    const f = '(x+\\sqrt{a}+b)^{10}';
    const g = polynomialGCD(box(`${f}(x+1)`), box(`${f}(x+2)`), 'x');
    expect(polynomialDegree(g, 'x')).toBe(10);
  });

  // The time of the GCD over the integers grows with the degree.
  test('gcdWithAtoms gives no answer for a large exponent', () => {
    const a = box('x\\sin(u)^{6000}+1');
    expect(gcdWithAtoms(a, box('x\\sin(u)^{6000}+2'), 'x')).toBeUndefined();
  });

  test('a common factor without the variable is a unit', () => {
    const g = gcdWithAtoms(box('\\sin(u)(x+y)'), box('\\sin(u)(x-y)'), 'x');
    expect(g?.is(1)).toBe(true);
  });

  test.each(['x\\sqrt{u}+y', 'xe^u+y', 'x|u|+y', '1.5x+y'])(
    'gcdWithAtoms gives no answer for %s',
    (s) => {
      expect(gcdWithAtoms(box(s), box('x+y'), 'x')).toBeUndefined();
    }
  );
});
