import { ComputeEngine } from '../../../../src/compute-engine';

// A polynomial with repeated factors, which the polynomial route cannot solve
// completely, has all of its distinct roots.

jest.setTimeout(60_000);

type Root = [re: number, im: number];

function solve(latex: string) {
  return new ComputeEngine()
    .parse(latex)
    .solve('x') as ReadonlyArray<any> | null;
}

/** `roots` is exactly the set `expected`: nothing missing, extra or repeated */
function expectRoots(roots: ReadonlyArray<any> | null, expected: Root[]) {
  expect(roots).not.toBeNull();
  const actual: Root[] = roots!.map((r) => [r.N().re, r.N().im || 0]);
  const rest = [...actual];
  const missing = expected.filter(([re, im]) => {
    const i = rest.findIndex((r) => Math.hypot(r[0] - re, r[1] - im) < 1e-6);
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
  expect({ missing, extra: rest }).toEqual({ missing: [], extra: [] });
}

const reals = (...xs: number[]): Root[] => xs.map((x) => [x, 0]);
const pair = (re: number, im: number): Root[] => [
  [re, im],
  [re, -im],
];
const numeric = (latex: string): Root[] =>
  solve(latex)!.map((r) => [r.N().re, r.N().im || 0]);

const sqrt2 = Math.SQRT2;
const sqrt3 = Math.sqrt(3);
const sqrt5 = Math.sqrt(5);
const golden = reals((1 + sqrt5) / 2, (1 - sqrt5) / 2);

describe('SOLVE A FACTORED POLYNOMIAL WITH REPEATED FACTORS', () => {
  test.each([3, -3, 5, 1, 2])('%d (x+2)^2 (x-4)^4 (x+3)^2 = 0', (c) => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Equal',
      [
        'Multiply',
        c,
        ['Power', ['Add', 'x', 2], 2],
        ['Power', ['Subtract', 'x', 4], 4],
        ['Power', ['Add', 'x', 3], 2],
      ],
      0,
    ]);
    expectRoots(e.solve('x') as any, reals(-3, -2, 4));
  });

  test.each<[string, Root[]]>([
    ['7(x-1)^3(x-2)^3(x-3)^3(x-4)^3(x-5)^3(x-6)^3=0', reals(1, 2, 3, 4, 5, 6)],
    ['(x-1)^{40}(x-2)^{40}=0', reals(1, 2)],
    ['\\frac{(x-1)^{40}(x-2)^{40}}{3}=0', reals(1, 2)],
    ['(x^2-2)^6(x^2-3)^6(2x-1)=0', reals(0.5, sqrt2, -sqrt2, sqrt3, -sqrt3)],
    ['7(x-6)^5=0', reals(6)],
    ['-7(x-6)^6=0', reals(6)],
    ['7(x-8)^6=0', reals(8)],
    ['(x^2-x-1)^{40}=0', golden],
    // irrational and complex roots, and a partial root set that is completed
    ['5(x^2+x+5)(x-20)^8=0', [...reals(20), ...pair(-0.5, Math.sqrt(19) / 2)]],
    [
      '(x-1)(x^2-x-1)^8(x^2+x-1)^8=0',
      [...reals(1, (-1 + sqrt5) / 2, (-1 - sqrt5) / 2), ...golden],
    ],
    ['(x-1)(x^2-x-1)^{40}=0', [...reals(1), ...golden]],
  ])('%s', (latex, expected) => expectRoots(solve(latex), expected));

  test('3 (x+2)^2 (x-4)^4 (x+3)^2 (x^5-x-1) = 0', () => {
    const quintic = numeric('x^5-x-1=0');
    expect(quintic).toHaveLength(5);
    expectRoots(solve('3(x+2)^2(x-4)^4(x+3)^2(x^5-x-1)=0'), [
      ...reals(-3, -2, 4),
      ...quintic,
    ]);
  });

  test('4 (x^3-11x+70) (x^3+15x+31)^5 = 0', () => {
    const a = numeric('x^3-11x+70=0');
    const b = numeric('x^3+15x+31=0');
    expect([a.length, b.length]).toEqual([3, 3]);
    expectRoots(solve('4(x^3-11x+70)(x^3+15x+31)^5=0'), [...a, ...b]);
  });

  test.each([
    '(x-2)(x+e^x)=0',
    '3(x+2)^2(x-4)^4(x+3)^2(x+e^x)=0',
    '(x-1)(x^2-x-1)^8(x^2+x-1)^8(x+e^x)=0',
    '3(x-1)^2(x^3+ax+1)=0',
    '(x-1)^{40}(x^3+ax+1)=0',
  ])('%s is not fully solved: null, not a subset', (latex) => {
    expect(solve(latex)).toBeNull();
  });

  // Results recorded from the code before the change
  test.each<[string, string[] | null]>([
    ['(x+2)^2(x-4)^4(x+3)^2=0', ['-2', '-3', '4']],
    [
      '(x+2)^2(x-4)^4(x+3)^2(x^5-x-1)=0',
      [
        '(-0.7648844336005847 + 0.3524715460317262i)',
        '(-0.7648844336005847 - 0.3524715460317262i)',
        '(0.18123244446987535 + 1.0839541013177107i)',
        '(0.18123244446987535 - 1.0839541013177107i)',
        '-2',
        '-3',
        '1.1673039782614187',
        '4',
      ],
    ],
    ['3(x^2-2)^4(x-1)=0', ['-sqrt(2)', '1', 'sqrt(2)']],
    [
      '(x-1)(x^2-2)^6(x^2-3)^6=0',
      ['-sqrt(2)', '-sqrt(3)', '1', 'sqrt(2)', 'sqrt(3)'],
    ],
    ['3(x^2+1)^4(x-4)^4(x+3)^2=0', ['-3', '-i', '4', 'i']],
    ['(x^2+1)^{40}(x-1)=0', ['-i', '1', 'i']],
    ['-(x-6)^6=0', ['6']],
    ['3(x+2)^2(x-4)^4(x+3)^2(x-a)=0', ['-2', '-3', '4', 'a']],
    ['(x-1)(x^2-1)(x-a)=0', ['-1', '1', 'a']],
    ['3(x+2)^2(x-4)^4(x+3)^2=1', null],
  ])('%s is unchanged', (latex, expected) => {
    const roots = solve(latex);
    expect(roots && roots.map((r) => r.toString()).sort()).toEqual(expected);
  });

  test('random products of powers of distinct factors (seeded)', () => {
    let seed = 20261229;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const linear = (r: number) => ({
      latex: `(x${r < 0 ? '+' : '-'}${Math.abs(r)})`,
      roots: reals(r),
    });
    // The roots of the factors are all different
    const bases = [
      ...[-30, -7, -3, -2, 1, 4, 6, 8, 20, 50].map(linear),
      { latex: '(2x-1)', roots: reals(0.5) },
      { latex: '(3x+2)', roots: reals(-2 / 3) },
      ...[2, 3, 5, 7].map((n) => ({
        latex: `(x^2-${n})`,
        roots: reals(Math.sqrt(n), -Math.sqrt(n)),
      })),
      { latex: '(x^2+x+5)', roots: pair(-0.5, Math.sqrt(19) / 2) },
      { latex: '(x^2+1)', roots: pair(0, 1) },
      { latex: '(x^2+2x+3)', roots: pair(-1, sqrt2) },
    ];

    const failures: string[] = [];
    for (let i = 0; i < 40; i++) {
      const pool = [...bases];
      // Every fifth case has a single factor
      const count = i % 5 === 0 ? 1 : 2 + random(3);
      let latex = `${[1, 3, -3, 5, 7, -11][random(6)]}`;
      const expected: Root[] = [];
      for (let k = 0; k < count; k++) {
        const [base] = pool.splice(random(pool.length), 1);
        const multiplicity = random(6) === 0 ? 30 : 1 + random(8);
        latex += `${base.latex}^{${multiplicity}}`;
        expected.push(...base.roots);
      }
      latex += '=0';
      try {
        expectRoots(solve(latex), expected);
      } catch {
        failures.push(latex);
      }
    }
    expect(failures).toEqual([]);
  }, 200_000);

  // A symbol with an assigned value is not in `unknowns`: a factor that is zero
  // makes the equation 0 = 0, so no finite set of roots is the answer
  const solveWith = (latex: string, a: number, b = 0) => {
    const ce = new ComputeEngine();
    // Before parsing, so that `a(...)` is a product
    ce.assign('a', a);
    ce.assign('b', b);
    return ce.parse(latex).solve('x') as ReadonlyArray<any> | null;
  };

  test.each([
    'a(x-1)^2(x-2)=0',
    'a(x-6)^3=0',
    'a(x+2)^2(x-4)^4(x+3)^2=0',
    '(ax^2-a)(x-2)=0',
    'ax(x-1)^{40}(x-2)^{40}=0',
    '-a(x-1)^3(x-2)^3=0',
    'a^2(x-1)^3(x-2)^3=0',
    '\\frac{a(x-1)^3(x-2)^3}{3}=0',
    '(a-b)(x-1)^3(x-2)^3=0',
    '(x-1)^3(ax-a)^3=0',
    '(x-1)^{40}(x-2)^{40}(ax+bx-bx)=0',
    '\\sin(a)(x-1)^3(x-2)^3=0',
    '\\ln(a+1)(x-1)^3(x-2)^3=0',
    '\\sin(\\pi)(x-1)^3(x-2)^3=0',
    // Not defined with a = 0
    '\\frac{(x-1)^{40}(x-2)^{40}}{a}=0',
  ])('%s with a = b = 0 is null', (latex) => {
    expect(solveWith(latex, 0)).toBeNull();
  });

  test.each<[string, Root[]]>([
    ['a(x-1)^3(x-2)^3=0', reals(1, 2)],
    ['\\frac{(x-1)^{40}(x-2)^{40}}{a}=0', reals(1, 2)],
    ['(x-1)^3(ax-a)^3=0', reals(1)],
    ['(x-b)^3(x-1)^3=0', reals(1, 5)],
    ['(a-b)(x-1)^3(x-2)^3=0', reals(1, 2)],
  ])('%s with a = 2, b = 5', (latex, expected) => {
    expectRoots(solveWith(latex, 2, 5), expected);
  });

  test('random factored polynomials with a factor that is zero (seeded)', () => {
    let seed = 20261229;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const bases = ['(x-1)', '(x+3)', '(x-20)', '(2x-1)', '(x^2-2)', '(x^2+1)'];
    // Each is zero when a = 0
    const zeros = ['a', 'a^2', '(2a)', '(ax-a)', '(ax^2+ax)'];

    const failures: string[] = [];
    for (let i = 0; i < 30; i++) {
      const pool = [...bases];
      const factors: string[] = [];
      for (let k = 1 + random(3); k > 0; k--) {
        const [base] = pool.splice(random(pool.length), 1);
        // At least 3: a square times `a` is a quadratic, which has a formula
        factors.push(`${base}^{${random(5) === 0 ? 30 : 3 + random(4)}}`);
      }
      factors.splice(
        random(factors.length + 1),
        0,
        zeros[random(zeros.length)]
      );
      const latex = `${[1, 3, -3, 7][random(4)]}${factors.join('')}=0`;
      if (solveWith(latex, 0) !== null) failures.push(latex);
    }
    expect(failures).toEqual([]);
  }, 200_000);

  // The unknown can hold a value, for example a root found earlier: it does
  // not change the roots
  const solveAssigned = (latex: string, x: number) => {
    const ce = new ComputeEngine();
    ce.assign('x', x);
    return ce.parse(latex).solve('x') as ReadonlyArray<any> | null;
  };

  test.each<[string, number, number[]]>([
    ['x-1=0', 1, [1]],
    ['x^2-1=0', 1, [1, -1]],
    ['x^2-5x+6=0', 2, [2, 3]],
    ['(x-1)(x-2)=0', 2, [1, 2]],
    ['\\sin(x)=0', 0, [0, Math.PI]],
    ['e^x-1=0', 0, [0]],
    ['7(x-6)^5=0', 6, [6]],
    ['(x-1)^{40}(x-2)^{40}=0', 2, [1, 2]],
  ])('%s with x := %d', (latex, x, expected) => {
    expectRoots(solveAssigned(latex, x), reals(...expected));
  });

  test('the Solve operator with x assigned a root', () => {
    const solveOperator = (x?: number) => {
      const ce = new ComputeEngine();
      if (x !== undefined) ce.assign('x', x);
      return ce
        .box(['Solve', ce.parse('x^2-5x+6=0').json, 'x'])
        .evaluate()
        .toString();
    };
    expect(solveOperator(2)).toEqual(solveOperator());
    expect(solveOperator(3)).toEqual(solveOperator());
  });

  test('random factored polynomials with x assigned a root (seeded)', () => {
    let seed = 20261229;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const failures: string[] = [];
    for (let i = 0; i < 40; i++) {
      const pool = [-20, -7, -3, -1, 0, 1, 2, 4, 6, 50];
      const roots: number[] = [];
      let latex = `${[1, 3, -3, 7][random(4)]}`;
      for (let k = 1 + random(3); k > 0; k--) {
        const [r] = pool.splice(random(pool.length), 1);
        roots.push(r);
        latex += `(x-(${r}))^{${random(5) === 0 ? 30 : 1 + random(6)}}`;
      }
      latex += '=0';
      const x = roots[random(roots.length)];
      try {
        expectRoots(solveAssigned(latex, x), reals(...roots));
      } catch {
        failures.push(`${latex} with x := ${x}`);
      }
    }
    expect(failures).toEqual([]);
  }, 200_000);

  test('a factor that is zero, with x assigned a root of another', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 0);
    ce.assign('x', 1);
    expect(ce.parse('a(x-1)^2(x-2)=0').solve('x')).toBeNull();
  });

  test('a(x-1) = 0 with a := 0 is true for every x', () => {
    expect(solveWith('a(x-1)=0', 0)).toBeNull();
  });
});

describe('THE EXACT GCD OF A POLYNOMIAL IS LIMITED TO A SMALL DEGREE', () => {
  // Without the limit, the coefficients of the remainders grow with no bound
  // and each of these runs for minutes.
  const dense = (degree: number, seed: number) => {
    let s = seed;
    return [
      'Add',
      ...Array.from({ length: degree + 1 }, (_, i) => {
        s = (s * 1103515245 + 12345) % 2147483648;
        return [
          'Multiply',
          Math.floor((s / 2147483648) * 9) + 1,
          ['Power', 'x', i],
        ];
      }),
    ];
  };

  test('a dense polynomial of degree 100 with no repeated factor', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Equal', dense(100, 7), 0] as any).solve('x')).toBeNull();
  });

  test('the exponents of the factors do not count', () => {
    const ce = new ComputeEngine();
    const p = ['Equal', ['Power', dense(20, 7), 10], 0] as any;
    expect(ce.box(p).solve('x')).toHaveLength(20);
  });
});
