import { ComputeEngine } from '../../../../src/compute-engine';
import { isNumber } from '../../../../src/compute-engine/boxed-expression/type-guards';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

// The roots of the equation `s` in `x`, as strings, or `null` when the
// equation is not solved.
function roots(s: string, x = 'x'): string[] | null {
  return (
    ce
      .parse(s)
      .solve(x)
      ?.map((r) => r.toString()) ?? null
  );
}

// The numeric value of `lhs - rhs` of the equation `s` at each root.
function residuals(s: string, x = 'x'): number[] {
  const eq = ce.parse(s);
  const solutions = eq.solve(x);
  expect(solutions).not.toBeNull();
  if (eq.operator !== 'Equal' || !('op1' in eq) || !('op2' in eq))
    throw new Error('not an equation');
  return solutions!.map((root) => {
    const value = eq.op1
      .sub(eq.op2)
      .subs({ [x]: root })
      .N();
    return Math.hypot(value.re, value.im);
  });
}

// The principal square root takes the values with a positive real part and
// the values `i·t` with a real `t ≥ 0`. The condition of `√u = r` for a
// constant `r` that is not real is decided from this range, not kept as
// `0 ≤ r`.
describe('Solve of a square root equal to a constant that is not real', () => {
  test('√x = i has the root -1', () => {
    expect(roots('\\sqrt{x} = i')).toEqual(['-1']);
    expect(ce.parse('\\sqrt{-1}').evaluate().toString()).toBe('i');
  });

  test('√x = -i has no root', () => {
    expect(roots('\\sqrt{x} = -i')).toEqual([]);
  });

  test('a right side with a positive real part', () => {
    expect(roots('\\sqrt{x} = 1+i')).toEqual(['2i']);
    expect(residuals('\\sqrt{x} = 1+i')[0]).toBeLessThan(1e-12);
  });

  test('a right side with a negative real part has no root', () => {
    expect(roots('\\sqrt{x} = -1+i')).toEqual([]);
  });

  test('a scaled square root and a compound radicand', () => {
    expect(roots('2\\sqrt{x} = 3i')).toEqual(['-9/4']);
    expect(roots('\\sqrt{x+1} = i')).toEqual(['-2']);
  });

  test('an unknown declared complex', () => {
    const engine = new ComputeEngine();
    engine.declare('z', 'complex');
    expect(engine.parse('\\sqrt{z} = i').solve('z')?.map(String)).toEqual([
      '-1',
    ]);
    expect(engine.parse('\\sqrt{z} = -i').solve('z')?.map(String)).toEqual([]);
  });

  test('a symbolic right side keeps its condition', () => {
    expect(
      ce
        .parse('\\sqrt{x} = a')
        .solve('x')
        ?.map((r) => JSON.stringify(r.json))
    ).toEqual(['["If",["LessEqual",0,"a"],["Power","a",2]]']);
  });
});

// A float residual is compared with the size of the quantities of the
// equation at the candidate. With an absolute tolerance, the residual of an
// extraneous candidate of an equation whose terms are all small was read as
// zero.
describe('Solve checks a float residual relative to the size of the terms', () => {
  test('an extraneous root of a squared equation with small terms', () => {
    // Squaring `√x = x - 2` gives the candidates 1 and 4. At x = 1, the
    // residual is 2·10^-30.
    expect(
      roots('1.0\\times10^{-30}\\sqrt{x} = 1.0\\times 10^{-30}(x-2)')
    ).toEqual(['4']);
    expect(
      roots('\\sqrt{1.0\\times10^{-60}x} = 1.0\\times10^{-30}(x-2)')
    ).toEqual(['4']);
  });

  test('a candidate near a small constant', () => {
    // The roots of `u² - u - 2·10^-30 = 0` (`u = √x`) are about `1` and
    // `-2·10^-30`. The second one is not a square root.
    expect(roots('\\sqrt{x} = x - 2.0\\times10^{-30}')).toEqual(['1']);
    // `x² - x - 2·10^-30 = 0` has the roots about `1` and `-2·10^-30`. The
    // second one is negative, and a square root is not negative.
    expect(roots('\\sqrt{x+2.0\\times10^{-30}} = x')).toEqual(['1']);
  });

  test('a root where each term is near zero is kept', () => {
    // `x(x - 10^-30) = 1` has the root about `1 + 5·10^-31`: the two terms
    // are about `0` and `-10^-30` there.
    expect(roots('\\ln(x)+\\ln(x-1.0\\times10^{-30}) = 0')).toEqual(['1']);
    // The two roots are about `10^-30`.
    expect(roots('|x - 1.0\\times10^{-30}| = 0.5 \\times 10^{-30}x')).toEqual([
      '1e-30',
    ]);
  });

  test('the size of a square root is not the size of its argument', () => {
    // Squaring gives the candidate `10^40`, where `√x` is `10^20` and the
    // residual is `2·10^20`. With the size `10^40` of the argument, the
    // residual was read as zero, but the equation has no root.
    expect(roots('\\sqrt{x} = -1.0\\times10^{-20}x - 1')).toEqual([]);
  });

  test('roots of equations with ordinary terms are unchanged', () => {
    expect(roots('x^{-0.5} = 4')).toEqual(['0.0625']);
    expect(roots('x^{-0.5} = 10^{-30}')).toEqual(['1e+60']);
    expect(roots('x^{2.0} + 3x + 2 = 0')).toEqual(['-1', '-2']);
  });
});

// Over the real numbers, the solve of `Solve` over a domain is the solve of
// an unknown declared real. An empty list from it is an answer as it is for
// such an unknown.
describe('Solve over the real numbers gives the proven empty list', () => {
  test('a fractional power equal to a negative number', () => {
    expect(
      ce
        .box(['Solve', ['Equal', ['Power', 'x', 2.5], -4], 'x', 'RealNumbers'])
        .evaluate()
        .toString()
    ).toBe('[]');
    expect(
      ce
        .parse('\\operatorname{Solve}(x^{2.5} = -4, x, \\R)')
        .evaluate()
        .toString()
    ).toBe('[]');
    const engine = new ComputeEngine();
    engine.declare('y', 'real');
    expect(engine.parse('y^{2.5} = -4').solve('y')).toEqual([]);
  });

  test('over the complex numbers, the two roots are given', () => {
    const result = ce
      .box(['Solve', ['Equal', ['Power', 'x', 2.5], -4], 'x', 'ComplexNumbers'])
      .evaluate();
    expect(result.nops).toBe(2);
    // The roots are `4^{0.4}·e^{±2πi/5}`: `2.5·(±2π/5) = ±π`.
    for (const root of result.ops!) {
      const v = root.N();
      expect(Math.hypot(v.re, v.im)).toBeCloseTo(4 ** 0.4, 12);
      expect(Math.abs(Math.atan2(v.im, v.re))).toBeCloseTo(
        (2 * Math.PI) / 5,
        12
      );
    }
  });

  test('a positive right side gives the real root', () => {
    expect(
      ce
        .box(['Solve', ['Equal', ['Power', 'x', 2.5], 4], 'x', 'RealNumbers'])
        .evaluate()
        .ops!.map((r) => r.N().re)
    ).toEqual([expect.closeTo(4 ** 0.4, 12)]);
  });

  test('an equation that the solver cannot solve stays unevaluated', () => {
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['Add', 'x', ['Exp', 'x']], 0],
          'x',
          'RealNumbers',
        ])
        .evaluate().operator
    ).toBe('Solve');
  });
});

// The `n` roots of `k·xⁿ + c = 0` are given by a direct formula. Before, the
// check of each root against the equation took most of the time:
// `x^{256} = 2` took about 15 s.
describe('Solve of a pure power with a large degree', () => {
  // Each root `z` of `xⁿ = c` has `|z|ⁿ = |c|` and `n·arg(z) = arg(c)`
  // modulo 2π, and the `n` roots are different.
  function checkPowerRoots(s: string, n: number, c: number): void {
    const solutions = ce.parse(s).solve('x')!;
    expect(solutions.length).toBe(n);
    const seen = new Set<string>();
    for (const root of solutions) {
      const v = root.N();
      const m = Math.hypot(v.re, v.im) ** n;
      const a = Math.atan2(v.im, v.re) * n;
      expect(Math.hypot(m * Math.cos(a) - c, m * Math.sin(a))).toBeLessThan(
        1e-9 * Math.abs(c)
      );
      seen.add(`${v.re.toFixed(9)},${v.im.toFixed(9)}`);
    }
    expect(seen.size).toBe(n);
  }

  test('x^256 = 2 and x^1000 = 2', () => {
    checkPowerRoots('x^{256} = 2', 256, 2);
    checkPowerRoots('x^{1000} = 2', 1000, 2);
  });

  test('a scaled power with a negative constant', () => {
    checkPowerRoots('2x^{999} + 6 = 0', 999, -3);
  });

  test('the small degrees keep their exact roots', () => {
    expect(roots('x^3 = 8')).toEqual([
      '2',
      '-1 + sqrt(3) * i',
      '-1 - sqrt(3) * i',
    ]);
    expect(roots('x^4 = 16')).toEqual(['-2', '2', '2i', '-2i']);
  });

  test('a real unknown keeps the real roots', () => {
    const engine = new ComputeEngine();
    engine.declare('r', 'real');
    expect(engine.parse('r^{100} = 2').solve('r')?.map(String)).toEqual([
      '-root(100)(2)',
      'root(100)(2)',
    ]);
    expect(engine.parse('r^{4} = -2').solve('r')).toEqual([]);
  });

  test('an integer-valued float exponent above 64 is a degree', () => {
    // Before, the exponent was read as a degree only up to 64, and
    // `x^{100.0} = 2^{100}` gave only the real roots `±2.0`.
    checkPowerRoots('x^{65.0} = 2', 65, 2);
    checkPowerRoots('x^{100.0} = 2^{100}', 100, 2 ** 100);
    const solutions = ce.parse('x^{100.0} = 2^{100}').solve('x')!;
    expect(solutions.every((r) => r.isExact === false)).toBe(true);
  });

  test('a constant with an assigned value of 0 gives one root', () => {
    // The roots of a pure power are not checked against the equation. A
    // symbol with an assigned value has no unknowns, so `x^3 = a` with
    // `a := 0` gave three roots `0`.
    const engine = new ComputeEngine();
    engine.assign('a', 0);
    engine.assign('b', 8);
    expect(engine.parse('x^3 = a').solve('x')?.map(String)).toEqual(['0']);
    expect(engine.parse('x^3 = b').solve('x')?.map(String)).toEqual([
      '2',
      '-1 + sqrt(3) * i',
      '-1 - sqrt(3) * i',
    ]);
    expect(engine.parse('x^3 = \\infty').solve('x')).toEqual([]);
  });
});

// A polynomial of a high degree with no closed form has its roots found
// numerically, with the Aberth iteration above the degree 12. Before, the
// degree was limited to 12, and an integer-valued float exponent was read as
// a degree only up to 64: `x^{65.0} + x = 2` gave no answer.
describe('Solve of a polynomial with a high degree', () => {
  // Each root is a root of the polynomial with the terms `terms` (pairs of a
  // degree and a coefficient), within the rounding error of the
  // evaluation, and the roots are different. The polynomial is evaluated
  // with machine numbers, independently of the engine.
  function checkPolynomialRoots(s: string, terms: [number, number][]): void {
    const n = Math.max(...terms.map(([k]) => k));
    const solutions = ce.parse(s).solve('x')!;
    expect(solutions).not.toBeNull();
    expect(solutions.length).toBe(n);
    const seen = new Set<string>();
    for (const root of solutions) {
      const z = root.N();
      let re = 0;
      let im = 0;
      let size = 0;
      const r = Math.hypot(z.re, z.im);
      const t = Math.atan2(z.im, z.re);
      for (const [k, a] of terms) {
        re += a * r ** k * Math.cos(k * t);
        im += a * r ** k * Math.sin(k * t);
        size += Math.abs(a) * r ** k;
      }
      expect(Math.hypot(re, im) / size).toBeLessThan(1e-12);
      seen.add(`${z.re.toFixed(8)},${z.im.toFixed(8)}`);
    }
    expect(seen.size).toBe(n);
  }

  test('an integer-valued float exponent above 64 in a polynomial', () => {
    const terms: [number, number][] = [
      [65, 1],
      [1, 1],
      [0, -2],
    ];
    checkPolynomialRoots('x^{65.0} + x = 2', terms);
    const solutions = ce.parse('x^{65.0} + x = 2').solve('x')!;
    expect(solutions.every((r) => r.isExact === false)).toBe(true);
  });

  test('the degrees 100 and 500', () => {
    checkPolynomialRoots('2x^{100} - x^{99} + 5 = 0', [
      [100, 2],
      [99, -1],
      [0, 5],
    ]);
    checkPolynomialRoots('x^{500} + 3x^2 - x + 7 = 0', [
      [500, 1],
      [2, 3],
      [1, -1],
      [0, 7],
    ]);
  });

  test('a degree 30 with all its terms', () => {
    const terms = Array.from({ length: 31 }, (_, k): [number, number] => [
      k,
      (k % 7) + 1,
    ]);
    checkPolynomialRoots(
      `${terms.map(([k, a]) => `${a}x^{${k}}`).join('+')} = 0`,
      terms
    );
  });

  test('above the limits, there is no answer', () => {
    // The check of each root takes a time that grows as the square of the
    // degree, and as the product of the degree and the number of terms
    expect(ce.parse('x^{1001.0} + x = 2').solve('x')).toBeNull();
    const terms = Array.from({ length: 151 }, (_, k) => `x^{${k}}`).join('+');
    expect(ce.parse(`${terms} = 2`).solve('x')).toBeNull();
  });
});

// The `n` roots of a pure power are not all built for an unknown declared
// real: only the real roots are. Above the degree 10000, the roots of a pure
// power of a complex unknown are not given: `x^{100000} = 2` took about one
// minute.
describe('Solve of a pure power with a very large degree', () => {
  const engine = new ComputeEngine();
  engine.declare('r', 'real');
  const realRoots = (s: string): string[] | undefined =>
    engine
      .parse(s)
      .solve('r')
      ?.map((r) => r.toString());

  test('a real unknown gets its real roots only', () => {
    expect(realRoots('r^{1000} = 2')).toEqual([
      '-root(1000)(2)',
      'root(1000)(2)',
    ]);
    expect(realRoots('r^{100000} = 2')).toEqual([
      '-root(100000)(2)',
      'root(100000)(2)',
    ]);
    expect(realRoots('r^{1001} = -2')).toEqual(['-root(1001)(2)']);
    expect(realRoots('r^{1000} = -2')).toEqual([]);
    expect(realRoots('r^{3} = 2i')).toEqual([]);
    expect(realRoots('r^{100000.0} = 2')).toEqual([
      '-1.00000693149582830565',
      '1.00000693149582830565',
    ]);
  });

  test('a real domain gets the real roots only', () => {
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['Power', 'x', 100000], 2],
          ['Element', 'x', 'RealNumbers'],
        ])
        .evaluate()
        .toString()
    ).toBe('[-root(100000)(2),root(100000)(2)]');
  });

  test('a complex unknown above the degree 10000 gets no answer', () => {
    expect(ce.parse('x^{10001} = 2').solve('x')).toBeNull();
    expect(
      ce.parse('\\operatorname{Solve}(x^{100000} = 2, x)').evaluate().operator
    ).toBe('Solve');
    // Before, the two real roots `±2^{1/20000}` were the answer
    expect(ce.parse('x^{20000.0} = 2').solve('x')).toBeNull();
    expect(ce.parse('x^{40000} - 3x^{20000} + 2 = 0').solve('x')).toBeNull();
  });
});

// A step that changes only the exactness of a number changes the state of
// the equation: the curation of `explain('solve')` keeps it.
describe("explain('solve') keeps a step that changes the exactness", () => {
  test('a float exponent', () => {
    const ex = ce.parse('x^{2.0} + 3x + 2 = 0').explain('solve');
    expect(ex.steps.map((s) => s.id)).toEqual([
      'solve.harmonize',
      'solve.quadratic-formula',
      'solve.roots',
    ]);
    expect(JSON.stringify(ex.steps[0].value.json)).toBe(
      '["Equal",["Add",["Power","x",2],["Multiply",3,"x"],2],0]'
    );
    expect(JSON.stringify(ex.steps.at(-1)!.value.json)).toBe(
      '["List",["Equal","x",{"num":"-1.0"}],["Equal","x",{"num":"-2.0"}]]'
    );
    expect(JSON.stringify(ex.result.json)).toBe(
      '["List",{"num":"-1.0"},{"num":"-2.0"}]'
    );
  });

  test('an exact equation is unchanged', () => {
    const ex = ce.parse('x^2 + 3x + 2 = 0').explain('solve');
    expect(ex.steps.map((s) => s.id)).toEqual(['solve.quadratic-formula']);
  });
});

// Rational roots are tested exactly. A test of the value at the working
// precision took a candidate for a root when the terms were large, and the
// true root next to it was then removed as its duplicate. A numeric root
// whose value is an integer is a float, so the exact check does not reject
// the root that it approximates.
describe('Solve of a polynomial with large terms', () => {
  test('x³ − 10¹²x² + 10¹² = 0 has three roots, none of them exactly 10¹²', () => {
    const solutions = ce.parse('x^3-10^{12}x^2+10^{12}=0').solve('x')!;
    expect(solutions).toHaveLength(3);
    const large = solutions.find((r) => r.N().re > 1e6)!;
    expect(isNumber(large) && large.isExact).toBe(false);
  });

  test('x⁹ − 1000x⁸ + 1000 = 0 has nine roots, none of them exactly 1000', () => {
    const solutions = ce.parse('x^9-1000x^8+1000=0').solve('x')!;
    expect(solutions).toHaveLength(9);
    const large = solutions.find((r) => r.N().re > 100)!;
    expect(isNumber(large) && large.isExact).toBe(false);
  });

  test('a rational root is exact', () => {
    expect(roots('3x^3-x^2+3x-1=0')).toEqual(['1/3', 'i', '-i']);
    expect(roots('2x^3-3x^2-3x+2=0')).toEqual(['-1', '1/2', '2']);
  });
});

// The roots that the closed-form formulas give for the polynomial itself
// are exact by construction, and are not substituted back.
describe('Solve of a polynomial in x² with closed-form roots', () => {
  test('x⁴ + x² − 1 = 0 has four roots', () => {
    expect(roots('x^4+x^2-1=0')).toEqual([
      '-sqrt(-1/2 + sqrt(5)/2)',
      'sqrt(-1/2 + sqrt(5)/2)',
      'sqrt(-1/2 - sqrt(5)/2)',
      '-sqrt(-1/2 - sqrt(5)/2)',
    ]);
    for (const r of residuals('x^4+x^2-1=0')) expect(r).toBeLessThan(1e-12);
  });

  test('a repeated root is listed once', () => {
    expect(roots('x^2-2x+1=0')).toEqual(['1']);
    expect(roots('x^4-2x^2+1=0')).toEqual(['-1', '1']);
  });
});

// CE-3275: each strategy divides by a coefficient of the equation. A
// coefficient that is zero for each value of its parameters, but that
// `simplify()` does not reduce to 0, gives no answer.
describe('Solve of an equation with a coefficient that is zero for each parameter', () => {
  function solveEpsil(source: string): string | undefined {
    return executeEpsil(new ComputeEngine(), source).value?.toString();
  }

  const TRIG = '(cos(2a) - cos(a)^2 + sin(a)^2)';
  const ABS = '(abs(a)^2 - a^2)';

  test('the witnesses stay unevaluated', () => {
    expect(
      solveEpsil('solve((cos(2a) - cos(a)^2 + sin(a)^2) * u + 1 == 0, u)')
    ).toMatch(/^Solve\(/);
    expect(solveEpsil('solve((abs(a)^2 - a^2) * u + 1 == 0, u)')).toMatch(
      /^Solve\(/
    );
  });

  test.each([
    ['a scaled coefficient', `2 * ${ABS} * u + 1 == 0`],
    ['a large scale', `10^20 * ${TRIG} * u + 1 == 0`],
    ['a second parameter', `b * ${ABS} * u + 1 == 0`],
    // Without its first term, this equation has the root -1.
    ['a quadratic', `${ABS} * u^2 + u + 1 == 0`],
    [
      'a quadratic whose roots simplify to ~∞',
      '(sin(a)^2 + cos(a)^2 - 1) * u^2 + u + 1 == 0',
    ],
    ['a cubic', `${ABS} * u^3 + 1 == 0`],
    ['a square root', `${ABS} * sqrt(u) - 1 == 0`],
    ['a factor of a product', `(u - 2) * (${ABS} * u + 1) == 0`],
    [
      'a difference of large terms',
      '((a + 1)^4 - a^4 - 4a^3 - 6a^2 - 4a - 1) * u + 1 == 0',
    ],
    ['a constant', '(sqrt(5 + 2sqrt(6)) - sqrt(2) - sqrt(3)) * u^3 + 1 == 0'],
  ])('%s', (_name, equation) => {
    expect(solveEpsil(`solve(${equation}, u)`)).toMatch(/^Solve\(/);
  });

  test('a real unknown', () => {
    const engine = new ComputeEngine();
    engine.declare('u', 'real');
    expect(engine.parse('(|a|^2 - a^2) u^2 + u + 1 = 0').solve('u')).toBeNull();
  });

  test('a linear system', () => {
    for (const system of [
      `[${ABS} * u + 1 == 0, v == 1]`,
      `[${ABS} * u + v == 0]`,
    ])
      expect(solveEpsil(`solve(${system}, [u, v])`)).toMatch(/^Solve\(/);
    expect(solveEpsil('solve([(a^2 + 1) * u == 1, v == 1], [u, v])')).toBe(
      '[(1 / (a^2 + 1), 1)]'
    );
  });

  test('a coefficient that is not zero gives its roots', () => {
    for (const [equation, roots] of [
      ['(sin(a) + cos(a)) * u - 1 == 0', '[1 / (sin(a) + cos(a))]'],
      // Zero for a ≥ 0 only
      ['(sqrt(a^2) - a) * u + 1 == 0', '[-1 / (-a + |a|)]'],
      // Small, but not relative to its terms
      [
        '(10^(-30) * sin(a) + 10^(-30) * cos(a)) * u - 1 == 0',
        '[1e+30 / (sin(a) + cos(a))]',
      ],
      // Small relative to its terms, and not zero
      [
        '(sqrt(10^30 + 1) - 10^15) * u - 1 == 0',
        '[1 / (-1000000000000000 + sqrt(1000000000000000000000000000001))]',
      ],
      [
        '(sqrt(1 + v^2 / 299792458^2) - 1) * u == 1',
        '[1 / (sqrt(1/89875517873681764 * v^2 + 1) - 1)]',
      ],
      [
        '((10^(-15) * s + 1)^2 - 1) * u - 1 == 0',
        '[1 / ((1/1000000000000000 * s + 1)^2 - 1)]',
      ],
      // Zero up to a threshold
      ['(max(x, 50000) - 50000) * u == 1', '[1 / (max(50000, x) - 50000)]'],
      [
        '(floor(max(x, 100)) - 100) * u == 1',
        '[1 / (floor(max(100, x)) - 100)]',
      ],
      // Above the range of the machine floats
      ['(10^400 + a) * u + 1 == 0', '[-1 / (a + 1e+400)]'],
    ])
      expect(solveEpsil(`solve(${equation}, u)`)).toBe(roots);
  });

  // The test of the coefficient gives no large value to the bound `n`: a sum
  // of 10^12 terms does not end.
  test('a coefficient with a sum whose bound is a parameter', () => {
    const engine = new ComputeEngine();
    expect(
      engine
        .parse('(\\sum_{k=1}^{n}\\sin(k) - \\sum_{j=1}^{n}\\sin(j)) u + 1 = 0')
        .solve('u')
    ).toBeNull();
  });

  test('a parameter declared complex', () => {
    const engine = new ComputeEngine();
    engine.declare('a', 'complex');
    const solve = (s: string) =>
      engine
        .parse(s)
        .solve('u')
        ?.map((r: Expression) => r.toString()) ?? null;
    // Zero for a real `a` only
    expect(solve('(|a|^2 - a^2) u + 1 = 0')).toEqual(['-1 / (-a^2 + |a|^2)']);
    // Zero for each complex `a`
    expect(solve('(\\cos(2a) - \\cos(a)^2 + \\sin(a)^2) u + 1 = 0')).toBeNull();
    // `-Im(a)·Im(b)`: zero when one of the two parameters is real
    engine.declare('b', 'complex');
    expect(solve('(\\Re(a b) - \\Re(a)\\Re(b)) u = 1')).toHaveLength(1);
  });

  test('a coefficient that is zero in the declared type of a parameter', () => {
    const solve = (type: string, s: string) => {
      const engine = new ComputeEngine();
      engine.declare('n', type);
      return engine.parse(s).solve('u');
    };
    const threshold = '(\\max(n, 100) - 100) u = 1';
    expect(solve('real<0..50>', threshold)).toBeNull();
    expect(solve('real', threshold)).toHaveLength(1);
    expect(
      solve('integer<1..>', '(\\sum_{k=1}^{n} k - \\frac{n(n+1)}{2}) u + 1 = 0')
    ).toBeNull();
  });
});

describe('CE-4605: an equation that reads a constant with a random value', () => {
  // The value of `c` is the expression `2 + Random(…)`: each read of `c` is
  // another number, so the evaluation of the equation at a candidate does not
  // show whether the candidate is a root.
  const withConstant = (domain?: (string | number)[]) => {
    const engine = new ComputeEngine();
    const value = engine.box([
      'Add',
      2,
      domain ? ['Random', domain as any] : ['Random'],
    ]);
    engine.declare('c', { value, isConstant: true });
    return engine;
  };

  test('the witnesses of the issue', () => {
    const ce = withConstant();
    expect(ce.parse('x + c = 9').solve('x')).toBeNull();
    const power = ce
      .box(['Solve', ['Equal', ['Power', 'x', 'c'], 9], 'x'])
      .evaluate();
    expect(power.toString()).toBe('Solve(x^c == 9, x)');
  });

  // With an integer draw, two reads are equal by chance: the answer must not
  // depend on the draws.
  test.each([[undefined], [['Range', 1, 2]]])(
    'the answer does not depend on the draws of Random(%j)',
    (domain) => {
      const ce = withConstant(domain);
      for (let i = 0; i < 10; i++) {
        for (const s of [
          'x + c = 9',
          'x^5 + x = c',
          'x + c = x + 3',
          'x^2 = c',
          'x^3 = c',
          '(x - 1)(x - c) = 0',
          'x = 3 = c',
          '(c - 3)x = 1',
          'e^x = c - 3',
          '\\sqrt{x} = c - 4',
        ])
          expect(ce.parse(s).solve('x')).toBeNull();
        for (const s of ['|x| = x + c - 3', '\\sqrt{x + c} + \\sqrt{x} = 3'])
          expect(ce.box(['Solve', ce.parse(s), 'x']).evaluate().operator).toBe(
            'Solve'
          );
        expect(
          ce.box(['Or', ce.parse('x = 1'), ce.parse('x = c')]).solve('x')
        ).toBeNull();
      }
    }
  );

  test.each([
    ['Equal', 'RealNumbers'],
    ['Equal', ['Range', 1, 10]],
    ['Equal', ['Set', 5, 6]],
    ['Greater', ['Range', 1, 10]],
  ])('`Solve` of a relation `%s` over the domain %j', (relation, domain) => {
    const ce = withConstant(['Range', 1, 2]);
    for (let i = 0; i < 10; i++) {
      const result = ce
        .box([
          'Solve',
          [relation, ['Add', 'x', 'c'], 9],
          ['Element', 'x', domain as any],
        ])
        .evaluate();
      expect(result.operator).toBe('Solve');
    }
  });

  // The operator hides the value of the constant: it is not read.
  test('`Solve` gives the roots with the name of the constant', () => {
    const ce = withConstant(['Range', 1, 2]);
    const roots = ce.box(['Solve', ce.parse('x^2 = c'), 'x']).evaluate();
    expect(roots.toString()).toBe('[sqrt(c),-sqrt(c)]');
  });

  test('`Solve` with a domain: a root or a condition that draws', () => {
    const ce = withConstant(['Range', 1, 2]);
    const domain = (equation: string, ...condition: any[]) =>
      ce
        .box([
          'Solve',
          ce.parse(equation),
          ['Element', 'x', 'RealNumbers', ...condition],
        ])
        .evaluate().operator;
    for (let i = 0; i < 10; i++) {
      expect(domain('x^2 = c - 4')).toBe('Solve');
      expect(domain('x^2 = 4', ['Greater', 'x', ['Subtract', 'c', 2]])).toBe(
        'Solve'
      );
    }
  });

  test('`Solve` over a grid of two unknowns', () => {
    const range = ['Range', 0, 3] as any;
    const result = withConstant(['Range', 1, 2])
      .box([
        'Solve',
        ['Equal', ['Add', 'x', 'y'], 'c'],
        ['Element', 'x', range],
        ['Element', 'y', range],
      ])
      .evaluate();
    expect(result.operator).toBe('Solve');
  });

  test('a draw in the equation, or in the value of a variable', () => {
    const engine = new ComputeEngine();
    engine.declare('p', { value: engine.box(['Random']) });
    expect(
      engine.box(['Equal', ['Add', 'x', ['Random']], 9]).solve('x')
    ).toBeNull();
    expect(engine.parse('x + p = 9').solve('x')).toBeNull();
    // `Solve` keeps the name of a variable, and does not read its value.
    expect(
      engine
        .box(['Solve', engine.parse('x + p = 9'), 'x'])
        .evaluate()
        .toString()
    ).toBe('[9 - p]');
  });

  test('the value of the unknown is not read', () => {
    const engine = new ComputeEngine();
    engine.declare('x', { value: engine.box(['Random']) });
    const equation = engine.parse('x^2 = 4');
    expect(equation.solve('x')?.map(String)).toEqual(['2', '-2']);
    const solve = (unknown: any) =>
      engine.box(['Solve', equation, unknown]).evaluate().toString();
    expect(solve('x')).toBe('[2,-2]');
    expect(solve(['Element', 'x', 'RealNumbers'])).toBe('[2,-2]');
    expect(solve(['Element', 'x', ['Range', 0, 5]])).toBe('[2]');
  });

  test('a coefficient, a condition or the size of a domain that draws', () => {
    const engine = new ComputeEngine();
    engine.declare('c', {
      value: engine.box(['Random', ['Range', 1, 2]]),
      isConstant: true,
    });
    const solve = (equation: any, unknown: any = 'x') =>
      engine.box(['Solve', equation, unknown]).evaluate().operator;
    for (let i = 0; i < 10; i++) {
      expect(solve(engine.parse('c\\sqrt{x + 3} + \\sqrt{x} = 3'))).toBe(
        'Solve'
      );
      expect(solve(['Set', ['Equal', 'x', 2], ['Greater', 'x', 'c']])).toBe(
        'Solve'
      );
      const range = ['Range', 1, ['Subtract', 'c', 1], 1];
      expect(solve(engine.parse('x^2 = 1'), ['Element', 'x', range])).toBe(
        'Solve'
      );
    }
  });

  test('an equation without a draw has the same roots as before', () => {
    const engine = new ComputeEngine();
    engine.declare('c', { value: 3, isConstant: true });
    engine.declare('h', 'function');
    const roots = (s: string) => engine.parse(s).solve('x')?.map(String);
    expect(roots('x + c = 9')).toEqual(['6']);
    // The effects of a function with no body are not known.
    expect(roots('x + h(2) = 9')).toEqual(['9 - h(2)']);
    // A function that prints gives the same value at each call.
    engine.declare('printed', {
      signature: '(number) console -> number',
      evaluate: ([a]) => a.mul(2),
    });
    expect(
      engine
        .box(['Equal', ['Add', 'x', ['printed', 2]], 9])
        .solve('x')
        ?.map(String)
    ).toEqual(['5']);
  });

  test('a domain with no element has no solution', () => {
    expect(
      withConstant()
        .box([
          'Solve',
          ['Equal', ['Add', 'x', 'c'], 9],
          ['Element', 'x', ['List']],
        ])
        .evaluate()
        .toString()
    ).toBe('[]');
  });
});

describe('CE-5051: an equation with a call of a function that has no definition', () => {
  // The value of `g(2)` is not known: the check of a candidate root does not
  // show that the equation has no solution.
  const run = (source: string): string | undefined =>
    executeEpsil(new ComputeEngine(), source).value?.toString();

  test('the witnesses of the issue', () => {
    expect(run('Solve(x + g(2) == 9, x)')).toBe('Solve(x + g(2) == 9, x)');
    expect(run('Solve(2x == g(3), x)')).toBe('Solve(2x == g(3), x)');
    expect(new ComputeEngine().parse('x + g(2) = 9').solve('x')).toBeNull();
  });

  test('the controls of the issue', () => {
    expect(run('Solve(x + g(a) == 9, x)')).toBe('Solve(x + g(a) == 9, x)');
    const ce = new ComputeEngine();
    ce.declare('h', 'function');
    expect(ce.parse('x + h(2) = 9').solve('x')?.map(String)).toEqual([
      '9 - h(2)',
    ]);
  });

  test('a function that gets a value later', () => {
    const ce = new ComputeEngine();
    const equation = ce.parse('x + g(2) = 9');
    expect(equation.solve('x')).toBeNull();
    ce.assign('g', ce.parse('t \\mapsto t^2'));
    expect(equation.solve('x')?.map(String)).toEqual(['5']);
  });

  test.each(['ln(x) == g(2)', 'abs(x) == g(2)', '1/x == g(2)', 'x == g()'])(
    'Solve(%s, x) stays unevaluated',
    (equation) => {
      expect(run(`Solve(${equation}, x)`)).toMatch(/^Solve\(/);
    }
  );

  test('a root with a condition is kept, as with a parameter', () => {
    expect(run('Solve(sqrt(x) == g(2), x)')).toBe('[If(0 <= g(2), g(2)^2)]');
    expect(run('Solve(sqrt(x) == g(a), x)')).toBe('[If(0 <= g(a), g(a)^2)]');
  });

  test('a constant that is not zero still rejects a root', () => {
    expect(run('Solve(sqrt(x) == -sqrt(2), x)')).toBe('[]');
    expect(run('Solve(abs(x) == -Pi, x)')).toBe('[]');
  });

  // `g` is not declared, `k` is declared with a type only, and the handler of
  // `w` gives no value.
  test.each([
    ['x + g(2) = 9', ['Range', 1, 20]],
    ['x + g(2) = 9', ['Set', 5, 6]],
    ['x > g(2)', ['Range', 1, 5]],
    ['g(x) = 1', ['Range', 1, 5]],
    ['x + k(2) = 9', ['Range', 1, 20]],
    ['x > k(2)', ['Range', 1, 5]],
    ['x + w(2) = 9', ['Range', 1, 20]],
    ['x > w(2)', ['Range', 1, 5]],
  ])('`Solve` of %s over the domain %j', (equation, domain) => {
    const ce = new ComputeEngine();
    ce.declare('k', '(number) -> number');
    ce.declare('w', {
      signature: '(number) -> number',
      evaluate: () => undefined,
    });
    const result = ce
      .box(['Solve', ce.parse(equation), ['Element', 'x', domain as any]])
      .evaluate();
    expect(result.operator).toBe('Solve');
  });

  test('`Solve` over a grid of two unknowns', () => {
    const ce = new ComputeEngine();
    const range = ['Range', 0, 3] as any;
    const result = ce
      .box([
        'Solve',
        ce.parse('x + y = g(2)'),
        ['Element', 'x', range],
        ['Element', 'y', range],
      ])
      .evaluate();
    expect(result.operator).toBe('Solve');
  });

  // A pole and an error are not roots, and they are decided.
  test('an element where the equation has no value is not a root', () => {
    const ce = new ComputeEngine();
    const result = ce
      .box([
        'Solve',
        ce.parse('\\frac{1}{x-3} = 1'),
        ['Element', 'x', ['Range', 1, 9]],
      ])
      .evaluate();
    expect(result.toString()).toBe('[4]');
  });
});
