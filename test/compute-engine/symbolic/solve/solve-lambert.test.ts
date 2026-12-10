import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';

// An unknown declared `real` is solved over the real numbers: the roots are
// `W₀` and, for `-1/e < z < 0`, `W₋₁`. An unknown with no type is solved
// over the complex numbers: the roots are the family `W_t`, `t` an integer.
const ceReal = new ComputeEngine();
ceReal.declare('x', 'real');
const ceComplex = new ComputeEngine();

const e = (a: unknown) => ['Power', 'ExponentialE', a];

type Case = { name: string; equation: unknown; roots: string[] };

// p(x)·b^q(x) = c
const cases: Case[] = [
  {
    name: 'x·e^x = 2',
    equation: ['Equal', ['Multiply', 'x', e('x')], 2],
    roots: ['LambertW(2)'],
  },
  {
    name: 'x·e^x = -1/5 has the two real branches',
    equation: ['Equal', ['Multiply', 'x', e('x')], ['Rational', -1, 5]],
    roots: ['LambertW(-1/5)', 'LambertW(-1/5, -1)'],
  },
  {
    name: 'x·e^x = -1/e is the branch point',
    equation: ['Equal', ['Multiply', 'x', e('x')], ['Negate', e(-1)]],
    roots: ['-1'],
  },
  {
    name: 'x·e^x = -1 has no real root',
    equation: ['Equal', ['Multiply', 'x', e('x')], -1],
    roots: [],
  },
  {
    name: 'x·e^(3x) = 1',
    equation: ['Equal', ['Multiply', 'x', e(['Multiply', 3, 'x'])], 1],
    roots: ['1/3 * LambertW(3)'],
  },
  {
    name: 'x·e^(-x) = 1/2 has no real root',
    equation: [
      'Equal',
      ['Multiply', 'x', e(['Negate', 'x'])],
      ['Rational', 1, 2],
    ],
    roots: [],
  },
  {
    name: '(x + 1)·e^(2x + 2) = 3',
    equation: [
      'Equal',
      ['Multiply', ['Add', 'x', 1], e(['Add', ['Multiply', 2, 'x'], 2])],
      3,
    ],
    roots: ['-1 + 1/2 * LambertW(6)'],
  },
  {
    name: 'x·2^x = 3',
    equation: ['Equal', ['Multiply', 'x', ['Power', 2, 'x']], 3],
    roots: ['LambertW(3ln(2)) / ln(2)'],
  },
  {
    name: '5 = x·2^(x²), the one real root',
    equation: ['Equal', 5, ['Multiply', 'x', ['Power', 2, ['Power', 'x', 2]]]],
    roots: ['sqrt(LambertW(50ln(2)) / (2ln(2)))'],
  },
  {
    name: '2x·e^(x²) = 1',
    equation: ['Equal', ['Multiply', 2, 'x', e(['Power', 'x', 2])], 1],
    roots: ['sqrt(1/2 * LambertW(1/2))'],
  },
  {
    name: 'x²·e^(x²) = 1',
    equation: [
      'Equal',
      ['Multiply', ['Power', 'x', 2], e(['Power', 'x', 2])],
      1,
    ],
    roots: ['sqrt(LambertW(1))', '-sqrt(LambertW(1))'],
  },
  {
    name: 'x²·e^(x²) = -1/5 has no real root',
    equation: [
      'Equal',
      ['Multiply', ['Power', 'x', 2], e(['Power', 'x', 2])],
      ['Rational', -1, 5],
    ],
    roots: [],
  },
];

function realRoots(equation: unknown): Expression[] | null {
  return ceReal.box(equation as any).solve('x') as Expression[] | null;
}

function solveOf(engine: ComputeEngine, equation: unknown): Expression {
  return engine.box(['Solve', equation, 'x'] as any);
}

// The residual of the equation at a root, `lhs - rhs`, as a number
function residual(
  engine: ComputeEngine,
  equation: unknown,
  root: Expression
): number {
  const eq = engine.box(equation as any);
  const f = eq.op1.sub(eq.op2);
  const v = f.subs({ x: root }).N();
  return Math.hypot(v.re, v.im);
}

describe('Solve a Lambert form p(x)·b^q(x) = c (#684)', () => {
  for (const { name, equation, roots } of cases) {
    test(`${name}: roots`, () => {
      expect(realRoots(equation)?.map((r) => r.toString())).toEqual(roots);
    });

    test(`${name}: evaluate() and .N() agree, and each root is a root`, () => {
      const evaluated = solveOf(ceReal, equation).evaluate();
      expect(evaluated.toString()).toBe(`[${roots.join(',')}]`);
      const numeric = solveOf(ceReal, equation).N();
      expect(numeric.operator).toBe('List');
      const approx = numeric.ops!;
      expect(approx.length).toBe(roots.length);
      for (const root of approx)
        expect(residual(ceReal, equation, root)).toBeLessThan(1e-9);
    });
  }

  test('x·e^x = -1/5: both roots are real and the roots are different', () => {
    const [a, b] = realRoots(cases[1].equation)!.map((r) => r.N().re);
    expect(a).toBeCloseTo(-0.2591711018, 9);
    expect(b).toBeCloseTo(-2.5426413578, 9);
  });

  test('x·e^x = -1/5: an exact rational gives exact roots', () => {
    for (const r of realRoots(cases[1].equation)!)
      expect(r.has('LambertW')).toBe(true);
  });

  test('a float gives float roots', () => {
    const roots = realRoots(['Equal', ['Multiply', 'x', e('x')], -0.2])!;
    expect(roots.length).toBe(2);
    expect(roots[0].re).toBeCloseTo(-0.2591711018, 9);
    expect(roots[1].re).toBeCloseTo(-2.5426413578, 9);
    for (const r of roots) {
      expect(r.has('LambertW')).toBe(false);
      expect(
        residual(ceReal, ['Equal', ['Multiply', 'x', e('x')], -0.2], r)
      ).toBeLessThan(1e-9);
    }
    const one = realRoots([
      'Equal',
      ['Multiply', 'x', e(['Multiply', 2, 'x'])],
      1.5,
    ])!;
    expect(one.length).toBe(1);
    expect(one[0].re).toBeCloseTo(0.5249544475, 9);
  });

  test('x³·e^(x³) = -0.2: the real cube roots of both branches', () => {
    const eq = [
      'Equal',
      ['Multiply', ['Power', 'x', 3], e(['Power', 'x', 3])],
      -0.2,
    ];
    const roots = realRoots(eq)!;
    expect(roots.length).toBe(2);
    for (const r of roots) expect(residual(ceReal, eq, r)).toBeLessThan(1e-9);
  });

  test('x·e^(x²) = -0.2: only the root of the sign of the equation', () => {
    const eq = ['Equal', ['Multiply', 'x', e(['Power', 'x', 2])], -0.2];
    const roots = realRoots(eq)!;
    expect(roots.length).toBe(1);
    expect(roots[0].re).toBeLessThan(0);
    expect(residual(ceReal, eq, roots[0])).toBeLessThan(1e-9);
  });

  test('the sign of the constant moves to the other side', () => {
    const eq = ['Equal', ['Subtract', ['Multiply', 'x', e('x')], 2], 0];
    expect(realRoots(eq)?.map((r) => r.toString())).toEqual(['LambertW(2)']);
    const swapped = ['Equal', 2, ['Multiply', 'x', e('x')]];
    expect(realRoots(swapped)?.map((r) => r.toString())).toEqual([
      'LambertW(2)',
    ]);
  });
});

describe('Solve a Lambert form over the complex numbers (#684)', () => {
  // An unknown with no declared type: every branch `W_t` is a root
  test('x·e^x = 2 is the family LambertW(2, t)', () => {
    const r = solveOf(ceComplex, cases[0].equation).evaluate();
    expect(r.toString()).toBe('[LambertW(2, ArbitraryInteger(1))]');
  });

  test('a symbolic right side is solved', () => {
    const r = solveOf(ceComplex, [
      'Equal',
      ['Multiply', 'x', e('x')],
      'a',
    ]).evaluate();
    expect(r.toString()).toBe('[LambertW(a, ArbitraryInteger(1))]');
  });

  // The family at the integer `t = k`
  function atBranch(root: Expression, k: number): Expression {
    const replace = (j: any): any =>
      Array.isArray(j) ? (j[0] === 'ArbitraryInteger' ? k : j.map(replace)) : j;
    return ceComplex.box(replace(root.json));
  }

  const families: [string, unknown][] = [
    ['x·e^x = 2', cases[0].equation],
    ['x·e^x = -1/5', cases[1].equation],
    ['x·e^(3x) = 1', cases[4].equation],
    ['(x + 1)·e^(2x + 2) = 3', cases[6].equation],
    ['x·2^x = 3', cases[7].equation],
    ['x·e^(-x) = 1/2', cases[5].equation],
  ];
  for (const [name, eq] of families) {
    test(`${name}: every branch of the family is a root`, () => {
      const family = solveOf(ceComplex, eq).evaluate();
      expect(family.operator).toBe('List');
      expect(family.nops).toBe(1);
      for (const k of [0, -1, 1, 2, -3])
        expect(
          residual(ceComplex, eq, atBranch(family.ops![0], k))
        ).toBeLessThan(1e-9);
    });
  }

  test('the forms in x^n, n > 1, are not solved over the complex numbers', () => {
    const r = solveOf(ceComplex, cases[8].equation).evaluate();
    expect(r.operator).toBe('Solve');
  });
});

describe('Solve declines outside the Lambert class (#684)', () => {
  const declined: [string, unknown][] = [
    [
      'a symbolic right side, real unknown',
      ['Equal', ['Multiply', 'x', e('x')], 'a'],
    ],
    [
      'p of degree 2 and q of degree 3',
      ['Equal', ['Multiply', ['Power', 'x', 2], e(['Power', 'x', 3])], 1],
    ],
    [
      'two terms with the unknown',
      ['Equal', ['Add', ['Multiply', 'x', e('x')], 'x'], 1],
    ],
    [
      'two exponentials',
      ['Equal', ['Multiply', 'x', e('x'), ['Power', 2, 'x']], 1],
    ],
    [
      'a middle term in the exponent',
      [
        'Equal',
        ['Multiply', ['Power', 'x', 2], e(['Add', ['Power', 'x', 2], 'x'])],
        1,
      ],
    ],
  ];
  for (const [name, eq] of declined) {
    test(`${name}: Solve stays unevaluated`, () => {
      const r = solveOf(ceReal, eq).evaluate();
      expect(r.operator).toBe('Solve');
    });
  }
});

// `α`, `γ`, `ln b` and the constant factors divide the roots: each must be
// known to be nonzero (`x·e^(ax) = 2` at `a = 0` is `x = 2`)
describe('Solve a Lambert form with a symbolic coefficient (#684)', () => {
  const declined = [
    'x e^{ax} = 2',
    'a x e^{x} = 2',
    '(ax + 1) e^{x} = 2',
    'x b^{x} = 2',
  ];
  for (const eq of declined) {
    test(`${eq} with no type for the parameter stays unevaluated`, () => {
      const r = ceComplex
        .function('Solve', [ceComplex.parse(eq), ceComplex.symbol('x')])
        .evaluate();
      expect(r.operator).toBe('Solve');
    });
  }

  const ce = new ComputeEngine();
  ce.declare('a', 'real<1..>');
  ce.declare('b', 'real<2..>');
  const solved: [string, string][] = [
    ['x e^{ax} = 2', '[LambertW(2a, ArbitraryInteger(1)) / a]'],
    ['a x e^{x} = 2', '[LambertW(2 / a, ArbitraryInteger(1))]'],
    ['x b^{x} = 2', '[LambertW(2ln(b), ArbitraryInteger(1)) / ln(b)]'],
    // The factor `e^(γ·s − δ)` is `e^(a - a)`, left out
    ['(x + 1) e^{ax + a} = 2', '[LambertW(2a, ArbitraryInteger(1)) / a - 1]'],
  ];
  for (const [eq, expected] of solved) {
    test(`${eq} with a nonzero parameter is ${expected}`, () => {
      const r = ce.function('Solve', [ce.parse(eq), ce.symbol('x')]).evaluate();
      expect(r.toString()).toBe(expected);
    });
  }

  test('an assumption a ≠ 0 gives the family of x·e^(ax) = 2', () => {
    const assumed = new ComputeEngine();
    assumed.assume(assumed.parse('a \\ne 0'));
    const r = assumed
      .function('Solve', [assumed.parse('x e^{ax} = 2'), assumed.symbol('x')])
      .evaluate();
    expect(r.toString()).toBe('[LambertW(2a, ArbitraryInteger(1)) / a]');
  });
});
