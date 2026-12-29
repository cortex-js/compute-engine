import { ComputeEngine } from '../../../src/compute-engine';

//
// An orthogonal polynomial of a literal degree is its polynomial before
// `Series`, `D` and `Integrate` read it: `ChebyshevT(3, x)` is `4x³ − 3x`. A
// symbolic or non-integer degree has no polynomial, and stays unevaluated.
//

const ce = new ComputeEngine();
const HEADS = [
  'ChebyshevT',
  'ChebyshevU',
  'HermiteH',
  'LegendreP',
  'LaguerreL',
] as const;
const DEGREES = [0, 1, 2, 3, 5];

const poly = (head: string, n: number) =>
  ce.expr([head, n, 'x'] as never).evaluate();
const series = (f: unknown, point: unknown, n: number) =>
  ce.expr(['Series', f, 'x', point, n] as never);
const D = (f: unknown) => ce.expr(['D', f, 'x'] as never);

describe('SERIES OF ORTHOGONAL POLYNOMIALS', () => {
  for (const head of HEADS)
    for (const n of DEGREES)
      for (const point of [0, 1, ['Rational', 1, 2]]) {
        const p = poly(head, n);
        const name = `Series(${head}(${n}, x), x, ${JSON.stringify(point)}, 4)`;
        test(`${name} is that of its polynomial (evaluate)`, () => {
          expect(series([head, n, 'x'], point, 4).evaluate().json).toEqual(
            series(p.json, point, 4).evaluate().json
          );
        });
        test(`${name} is that of its polynomial (N)`, () => {
          expect(series([head, n, 'x'], point, 4).N().json).toEqual(
            series(p.json, point, 4).N().json
          );
        });
      }

  // T₋ₙ is Tₙ. The degree 65 is past MAX_EXPANDED_ORTHOGONAL_DEGREE.
  test.each([-3, 65])('ChebyshevT(%s, x) is its polynomial', (n) => {
    const f = ['ChebyshevT', n, 'x'];
    const p = poly('ChebyshevT', Math.abs(n)).json;
    expect(
      series(f, 0, 4)
        .evaluate()
        .isSame(series(p, 0, 4).evaluate())
    ).toBe(true);
    expect(D(f).evaluate().isSame(D(p).evaluate())).toBe(true);
    const integral = (g: unknown) =>
      ce.expr(['Integrate', g, 'x'] as never).evaluate();
    expect(integral(f).isSame(integral(p))).toBe(true);
  });

  const exact: [unknown, unknown][] = [
    [
      ['ChebyshevT', 3, 'x'],
      ['Add', ['Multiply', 4, ['Power', 'x', 3]], ['Multiply', -3, 'x']],
    ],
    [
      ['HermiteH', 3, 'x'],
      ['Add', ['Multiply', 8, ['Power', 'x', 3]], ['Multiply', -12, 'x']],
    ],
  ];
  for (const [f, expected] of exact)
    test(`Series(${JSON.stringify(f)}, x, 0, 4) is its polynomial, no O() term`, () => {
      expect(series(f, 0, 4).evaluate().json).toEqual(expected);
    });

  test('Series(ChebyshevU(5, x), x, 1, 3) is the expansion of 32x⁵ − 32x³ + 6x at 1', () => {
    const explicit = [
      'Add',
      ['Multiply', 32, ['Power', 'x', 5]],
      ['Multiply', -32, ['Power', 'x', 3]],
      ['Multiply', 6, 'x'],
    ];
    expect(series(['ChebyshevU', 5, 'x'], 1, 3).evaluate().json).toEqual(
      series(explicit, 1, 3).evaluate().json
    );
  });

  test('a compound argument expands: Series(ChebyshevT(3, Cos(x)), x, 0, 4)', () => {
    expect(
      ce
        .expr([
          'Normal',
          series(['ChebyshevT', 3, ['Cos', 'x']], 0, 4),
        ] as never)
        .evaluate()
        .isSame(
          ce
            .expr([
              'Add',
              1,
              ['Multiply', ['Rational', -9, 2], ['Power', 'x', 2]],
              ['Multiply', ['Rational', 27, 8], ['Power', 'x', 4]],
            ] as never)
            .evaluate()
        )
    ).toBe(true);
  });

  test('a sum with another term expands: Series(LegendreP(2, x) + Sin(x), x, 0, 3)', () => {
    expect(
      ce
        .expr([
          'Normal',
          series(['Add', ['LegendreP', 2, 'x'], ['Sin', 'x']], 0, 3),
        ] as never)
        .evaluate()
        .isSame(
          ce
            .expr([
              'Normal',
              series(['Add', poly('LegendreP', 2).json, ['Sin', 'x']], 0, 3),
            ] as never)
            .evaluate()
        )
    ).toBe(true);
  });

  const declined: [string, unknown][] = [
    ['a symbolic degree', ['ChebyshevT', 'n', 'x']],
    ['a non-integer degree', ['HermiteH', ['Rational', 5, 2], 'x']],
  ];
  for (const [what, f] of declined)
    test(`${what} stays unevaluated: ${JSON.stringify(f)}`, () => {
      const s = series(f, 0, 4);
      expect(s.evaluate().isSame(s)).toBe(true);
      expect(s.N().operator).toBe('Series');
    });
});

describe('DERIVATIVE OF ORTHOGONAL POLYNOMIALS', () => {
  for (const head of HEADS)
    for (const n of DEGREES) {
      const name = `D(${head}(${n}, x), x)`;
      test(`${name} is that of its polynomial (evaluate)`, () => {
        expect(D([head, n, 'x']).evaluate().json).toEqual(
          D(poly(head, n).json).evaluate().json
        );
      });
      test(`${name} is that of its polynomial (N)`, () => {
        expect(D([head, n, 'x']).N().json).toEqual(
          D(poly(head, n).json).N().json
        );
      });
    }

  const literal: [unknown, unknown][] = [
    [
      ['ChebyshevT', 3, 'x'],
      ['Add', ['Multiply', 12, ['Power', 'x', 2]], -3],
    ],
    [
      ['HermiteH', 3, 'x'],
      ['Add', ['Multiply', 24, ['Power', 'x', 2]], -12],
    ],
    [['ChebyshevT', 0, 'x'], 0],
    [['ChebyshevT', 3, 'y'], 0],
    [
      ['ChebyshevT', 3, ['Multiply', 0.5, 'x']],
      ['Add', ['Multiply', 1.5, ['Power', 'x', 2]], -1.5],
    ],
  ];
  for (const [f, expected] of literal)
    test(`D(${JSON.stringify(f)}, x) is ${JSON.stringify(expected)}`, () => {
      expect(D(f).evaluate().json).toEqual(expected);
    });

  test('the chain rule runs through the argument: D(ChebyshevT(3, Cos(x)), x)', () => {
    expect(
      D(['ChebyshevT', 3, ['Cos', 'x']])
        .evaluate()
        .isSame(
          D([
            'Add',
            ['Multiply', 4, ['Power', ['Cos', 'x'], 3]],
            ['Multiply', -3, ['Cos', 'x']],
          ]).evaluate()
        )
    ).toBe(true);
  });

  test('a second derivative: D(D(HermiteH(4, x), x), x) is 192x² − 96', () => {
    expect(D(D(['HermiteH', 4, 'x']).json).evaluate().json).toEqual([
      'Add',
      ['Multiply', 192, ['Power', 'x', 2]],
      -96,
    ]);
  });

  const declined: [string, unknown][] = [
    ['a symbolic degree', ['ChebyshevT', 'n', 'x']],
    ['a non-integer degree', ['LaguerreL', ['Rational', 5, 2], 'x']],
  ];
  for (const [what, f] of declined)
    test(`${what} keeps the inert derivative: ${JSON.stringify(f)}`, () => {
      expect(D(f).evaluate().operator).toBe('Apply');
      expect(D(f).N().operator).toBe('Apply');
    });
});

describe('INTEGRAL OF ORTHOGONAL POLYNOMIALS', () => {
  const integrate = (f: unknown, limits: unknown = 'x') =>
    ce.expr(['Integrate', f, limits] as never).evaluate();

  for (const head of HEADS)
    for (const n of DEGREES)
      test(`Integrate(${head}(${n}, x), x) is that of its polynomial`, () => {
        expect(integrate([head, n, 'x']).json).toEqual(
          integrate(poly(head, n).json).json
        );
      });

  test('Integrate(ChebyshevT(3, x), x) is x⁴ − 3x²/2', () => {
    expect(
      integrate(['ChebyshevT', 3, 'x']).isSame(
        ce.parse('x^4 - \\frac{3}{2}x^2')
      )
    ).toBe(true);
  });

  test('a definite integral: ∫₀¹ ChebyshevT(3, x) dx is −1/2', () => {
    expect(
      integrate(['ChebyshevT', 3, 'x'], ['Limits', 'x', 0, 1]).json
    ).toEqual(['Rational', -1, 2]);
  });

  test('a parameter: Integrate(LaguerreL(2, a, x), x) differentiates back', () => {
    const f = ce.expr(['LaguerreL', 2, 'a', 'x']).evaluate();
    const F = integrate(['LaguerreL', 2, 'a', 'x']);
    expect(F.has('Integrate')).toBe(false);
    expect(
      ce
        .expr(['Subtract', D(F.json).evaluate().json, f.json] as never)
        .simplify()
        .isSame(0)
    ).toBe(true);
  });

  test('a composite argument: Integrate(ChebyshevT(3, Cos(x)), x) is sin x − 4/3 sin³ x', () => {
    expect(
      integrate(['ChebyshevT', 3, ['Cos', 'x']]).isSame(
        ce.parse('\\sin x - \\frac{4}{3}\\sin^3 x')
      )
    ).toBe(true);
  });

  const declined: [string, unknown][] = [
    ['a symbolic degree', ['ChebyshevT', 'n', 'x']],
  ];
  for (const [what, f] of declined)
    test(`${what} stays unevaluated: ${JSON.stringify(f)}`, () => {
      expect(integrate(f).operator).toBe('Integrate');
    });
});
