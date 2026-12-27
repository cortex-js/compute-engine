/**
 * `Integrate` of `Boole(condition)` times a polynomial over a box: the
 * region is reduced to iterated bounds by a cylindrical decomposition
 * (polynomial inequalities of degree at most 2 in the inner variable, joined
 * by `And`, `Or` and `Not`) and integrated in closed form. A region outside
 * that class leaves the integral unevaluated.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { integrateBooleRegion } from '../../../../src/compute-engine/library/boole-integrate';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

const ce = new ComputeEngine();

const sq = (v: unknown) => ['Power', v, 2];
const disc = (cx: number, r2: number) => [
  'Less',
  ['Add', sq(['Add', 'x', -cx]), sq('y')],
  r2,
];
const limits = (v: string, lo: unknown, hi: unknown) => ['Limits', v, lo, hi];
const PLUS = 'PositiveInfinity';
const MINUS = 'NegativeInfinity';
const whole = [limits('x', MINUS, PLUS), limits('y', MINUS, PLUS)];
const integral2 = (body: unknown, ...l: unknown[]) => [
  'Integrate',
  ['Function', ['Block', body], 'x', 'y'],
  ...l,
];
const integral1 = (body: unknown, lo: unknown, hi: unknown) => [
  'Integrate',
  ['Function', ['Block', body], 'x'],
  limits('x', lo, hi),
];
const nested = (body: unknown, outer: unknown, inner: unknown) => [
  'Integrate',
  [
    'Function',
    ['Block', ['Integrate', ['Function', ['Block', body], 'y'], inner]],
    'x',
  ],
  outer,
];
const boole = (c: unknown, f?: unknown) =>
  f === undefined ? ['Boole', c] : ['Multiply', ['Boole', c], f];

const exact = (e: unknown) => ce.box(e as never).evaluate();
const numeric = (e: unknown) => ce.box(e as never).N();

/** Midpoint-grid estimate of the integral of `f` over the points of
 * `[x0, x1] × [y0, y1]` that satisfy `pred`. */
function grid(
  pred: (x: number, y: number) => boolean,
  f: (x: number, y: number) => number,
  [x0, x1, y0, y1]: number[],
  n = 200
): number {
  const [hx, hy] = [(x1 - x0) / n, (y1 - y0) / n];
  let sum = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const [x, y] = [x0 + (i + 0.5) * hx, y0 + (j + 0.5) * hy];
      if (pred(x, y)) sum += f(x, y);
    }
  return sum * hx * hy;
}

interface Case {
  name: string;
  integral: unknown;
  /** The exact answer as MathJSON, when it is a pinned row. */
  json?: unknown;
  /** The closed form, evaluated. */
  value: number;
  estimate: number;
}

const BOX: [number, number, number, number] = [-3, 3, -3, 3];
const cases: Case[] = [
  {
    name: 'two discs, intersection',
    integral: integral2(boole(['And', disc(0, 1), disc(1, 2)]), ...whole),
    json: ['Add', -1, 'Pi'],
    value: Math.PI - 1,
    estimate: grid(
      (x, y) => x * x + y * y < 1 && (x - 1) ** 2 + y * y < 2,
      () => 1,
      BOX
    ),
  },
  {
    name: 'two discs, union',
    integral: integral2(boole(['Or', disc(0, 1), disc(1, 2)]), ...whole),
    json: ['Add', 1, ['Multiply', 2, 'Pi']],
    value: 1 + 2 * Math.PI,
    estimate: grid(
      (x, y) => x * x + y * y < 1 || (x - 1) ** 2 + y * y < 2,
      () => 1,
      BOX
    ),
  },
  {
    name: 'annulus weighted by x^2, strict',
    integral: integral2(
      boole(['Less', 1, ['Add', sq('x'), sq('y')], 2], sq('x')),
      ...whole
    ),
    json: ['Multiply', ['Rational', 3, 4], 'Pi'],
    value: (3 * Math.PI) / 4,
    estimate: grid(
      (x, y) => x * x + y * y > 1 && x * x + y * y < 2,
      (x) => x * x,
      BOX
    ),
  },
  {
    name: 'annulus weighted by x^2, closed',
    integral: integral2(
      boole(['LessEqual', 1, ['Add', sq('x'), sq('y')], 2], sq('x')),
      ...whole
    ),
    json: ['Multiply', ['Rational', 3, 4], 'Pi'],
    value: (3 * Math.PI) / 4,
    estimate: grid(
      (x, y) => x * x + y * y >= 1 && x * x + y * y <= 2,
      (x) => x * x,
      BOX
    ),
  },
  {
    name: 'quartic region, the complement of 4x^4 - 4x^2 + y^2 <= 0',
    integral: integral2(
      boole([
        'Not',
        [
          'LessEqual',
          [
            'Add',
            ['Multiply', 4, ['Power', 'x', 4]],
            ['Multiply', -4, sq('x')],
            sq('y'),
          ],
          0,
        ],
      ]),
      limits('x', -1, 1),
      limits('y', -1, 1)
    ),
    json: ['Rational', 4, 3],
    value: 4 / 3,
    estimate: grid(
      (x, y) => !(4 * x ** 4 - 4 * x * x + y * y <= 0),
      () => 1,
      [-1, 1, -1, 1]
    ),
  },
  {
    name: 'parabola y^2 < x (radicand of degree 1)',
    integral: integral2(
      boole(['Less', sq('y'), 'x']),
      limits('x', 0, 4),
      limits('y', -3, 3)
    ),
    value: 32 / 3,
    estimate: grid(
      (x, y) => y * y < x,
      () => 1,
      [0, 4, -3, 3]
    ),
  },
  {
    name: 'hyperbola y^2 < x^2 - 1 (a logarithm)',
    integral: integral2(
      boole(['Less', sq('y'), ['Subtract', sq('x'), 1]]),
      limits('x', 1, 3),
      limits('y', -10, 10)
    ),
    value: 6 * Math.SQRT2 - Math.log(3 + 2 * Math.SQRT2),
    estimate: grid(
      (x, y) => y * y < x * x - 1,
      () => 1,
      [1, 3, -10, 10],
      400
    ),
  },
  {
    name: 'triangle weighted by x*y',
    integral: integral2(
      boole(
        [
          'And',
          ['Greater', 'x', 0],
          ['Greater', 'y', 0],
          ['Less', ['Add', 'x', 'y'], 1],
        ],
        ['Multiply', 'x', 'y']
      ),
      limits('x', -1, 2),
      limits('y', -1, 2)
    ),
    json: ['Rational', 1, 24],
    value: 1 / 24,
    estimate: grid(
      (x, y) => x > 0 && y > 0 && x + y < 1,
      (x, y) => x * y,
      [-1, 2, -1, 2]
    ),
  },
  {
    name: 'half disc cut along y = x (cuts at +-1/sqrt(2))',
    integral: integral2(
      boole([
        'And',
        ['Less', ['Add', sq('x'), sq('y')], 1],
        ['Greater', 'y', 'x'],
      ]),
      ...whole
    ),
    json: ['Multiply', ['Rational', 1, 2], 'Pi'],
    value: Math.PI / 2,
    estimate: grid(
      (x, y) => x * x + y * y < 1 && y > x,
      () => 1,
      BOX
    ),
  },
  {
    name: 'half-plane in a square',
    integral: integral2(
      boole(['Less', ['Add', 'x', 'y'], 1]),
      limits('x', 0, 1),
      limits('y', 0, 1)
    ),
    json: ['Rational', 1, 2],
    value: 1 / 2,
    estimate: grid(
      (x, y) => x + y < 1,
      () => 1,
      [0, 1, 0, 1]
    ),
  },
  {
    name: 'ellipse 2x^2 + y^2 < 1',
    integral: integral2(
      boole(['Less', ['Add', ['Multiply', 2, sq('x')], sq('y')], 1]),
      ...whole
    ),
    value: Math.PI / Math.SQRT2,
    estimate: grid(
      (x, y) => 2 * x * x + y * y < 1,
      () => 1,
      BOX
    ),
  },
  {
    name: 'disc inside a rectangle, cut by a strip',
    integral: integral2(
      boole(['Less', ['Add', sq('x'), sq('y')], 1]),
      limits('x', -2, 2),
      limits('y', ['Rational', -1, 2], ['Rational', 1, 2])
    ),
    value: Math.PI / 3 + Math.sqrt(3) / 2,
    estimate: grid(
      (x, y) => x * x + y * y < 1,
      () => 1,
      [-2, 2, -0.5, 0.5]
    ),
  },
];

describe('INTEGRATE OF A BOOLE REGION OVER A BOX', () => {
  for (const c of cases) {
    test(`${c.name}: evaluate(), N() and the grid agree`, () => {
      const e = ce.box(c.integral as never);
      expect(e.evaluate().operator).not.toBe('Integrate');
      expect(Math.abs(e.N().re - c.value)).toBeLessThan(1e-9);
      // evaluate() then N() and N() give the same number.
      expect(Math.abs(e.evaluate().N().re - e.N().re)).toBeLessThan(1e-12);
      expect(
        Math.abs(c.estimate - c.value) / Math.max(1, c.value)
      ).toBeLessThan(0.03);
      if (c.json !== undefined) expect(e.evaluate().json).toEqual(c.json);
    });
  }

  test('the exact answer is symbolic, not a float', () => {
    expect(JSON.stringify(exact(cases[0].integral).json)).toBe(
      '["Add",-1,"Pi"]'
    );
  });
});

describe('INTEGRATE OF A BOOLE REGION IN x ALONE', () => {
  test('Boole(x < 2) over [0, 5] is 2', () => {
    expect(exact(integral1(boole(['Less', 'x', 2]), 0, 5)).json).toBe(2);
  });
  test('Boole(x^2 < 2) over the line is 2 sqrt(2), exact and N()', () => {
    const e = integral1(boole(['Less', sq('x'), 2]), MINUS, PLUS);
    expect(exact(e).json).toEqual(['Multiply', 2, ['Sqrt', 2]]);
    expect(numeric(e).re).toBeCloseTo(2 * Math.SQRT2, 12);
  });
  test('x^2 Boole(x^2 < 4) over the line is 16/3', () => {
    expect(
      exact(integral1(boole(['Less', sq('x'), 4], sq('x')), MINUS, PLUS)).json
    ).toEqual(['Rational', 16, 3]);
  });
  test('Boole(x^2 < 1 or x > 3) over [-5, 5] is 4', () => {
    expect(
      exact(
        integral1(
          boole(['Or', ['Less', sq('x'), 1], ['Greater', 'x', 3]]),
          -5,
          5
        )
      ).json
    ).toBe(4);
  });
});

describe('INTEGRATE OF A BOOLE REGION: THE OTHER ROUTES', () => {
  test('the nested integral, which is what a double LaTeX integral parses to, is the multiple integral', () => {
    const e = nested(
      boole(['And', disc(0, 1), disc(1, 2)]),
      limits('x', MINUS, PLUS),
      limits('y', MINUS, PLUS)
    );
    expect(exact(e).json).toEqual(['Add', -1, 'Pi']);
    expect(numeric(e).re).toBeCloseTo(Math.PI - 1, 12);
  });

  test('the parse route gives the same value', () => {
    const e = ce.parse(
      '\\int_{-\\infty}^{\\infty}\\int_{-\\infty}^{\\infty} \\mathrm{Boole}(x^2+y^2<1)\\,dy\\,dx'
    );
    expect(e.evaluate().json).toBe('Pi');
    expect(e.N().re).toBeCloseTo(Math.PI, 12);
  });

  test('a decimal bound gives a float under evaluate()', () => {
    const e = integral2(
      boole(['Less', ['Add', sq('x'), sq('y')], 1]),
      limits('x', -1, 1),
      limits('y', -1, 1.5)
    );
    const value = exact(e);
    expect(value.isExact).toBe(false);
    expect(value.re).toBeCloseTo(Math.PI, 12);
  });

  test('compiled code declines, as for any integral of a Boole', () => {
    const e = ce.box(
      integral2(
        boole(['Less', ['Add', sq('x'), sq('y')], 1]),
        limits('x', -1, 1),
        limits('y', -1, 1)
      ) as never
    );
    for (const to of ['javascript', 'wgsl'])
      expect(
        (compile(e, { to } as never) as { success: boolean }).success
      ).toBe(false);
  });
});

describe('INTEGRATE OF A BOOLE REGION: WHAT STAYS UNEVALUATED', () => {
  const declined: [string, unknown][] = [
    ['an unbounded region', integral1(boole(['Greater', 'x', 0]), MINUS, PLUS)],
    [
      'an inner degree above 2',
      integral2(
        boole(['Less', ['Power', 'y', 3], 'x']),
        limits('x', 0, 1),
        limits('y', -1, 1)
      ),
    ],
    [
      'an inner coefficient that depends on x',
      integral2(
        boole(['Less', ['Multiply', 'x', 'y'], 1]),
        limits('x', 0, 2),
        limits('y', 0, 1)
      ),
    ],
    [
      'an equality',
      integral2(
        boole(['Equal', ['Add', sq('x'), sq('y')], 1]),
        limits('x', -2, 2),
        limits('y', -2, 2)
      ),
    ],
    [
      'a condition that is not a polynomial',
      integral2(
        boole(['Less', ['Sin', 'x'], 'y']),
        limits('x', 0, 3),
        limits('y', 0, 1)
      ),
    ],
    [
      'a critical polynomial with an irreducible factor of degree above 2',
      integral2(
        boole([
          'Less',
          sq('y'),
          ['Subtract', ['Subtract', ['Power', 'x', 3], 'x'], 1],
        ]),
        limits('x', 2, 3),
        limits('y', -9, 9)
      ),
    ],
    [
      'a bound that is a symbol',
      integral2(
        boole(['Less', ['Add', sq('x'), sq('y')], 1]),
        limits('x', 0, 'a'),
        limits('y', -1, 1)
      ),
    ],
  ];
  for (const [name, e] of declined)
    test(`${name} stays an Integrate under evaluate()`, () => {
      expect(exact(e).operator).toBe('Integrate');
    });
});

describe('INTEGRATE OF A BOOLE REGION: SHARED CURVES, REVERSED RANGES, WORK', () => {
  const unit = boole(['Less', ['Add', sq('x'), sq('y')], 1]);

  test('two atoms with a common factor in y: the other curves are cut where they cross, 7/4', () => {
    // y² − (2x + 1)y + x² + x has the curves y = x and y = x + 1, and y² − x² the curves y = ±x.
    const a1 = [
      'Add',
      sq('y'),
      ['Negate', ['Multiply', ['Add', ['Multiply', 2, 'x'], 1], 'y']],
      sq('x'),
      'x',
    ];
    const a2 = ['Subtract', sq('y'), sq('x')];
    const e = integral2(
      boole(['And', ['Less', a1, 0], ['Less', a2, 0]]),
      limits('x', -2, 0),
      limits('y', -3, 3)
    );
    expect(exact(e).json).toEqual(['Rational', 7, 4]);
    expect(numeric(e).re).toBeCloseTo(1.75, 10);
  });

  test('a reversed inner range is the negated integral, -π', () => {
    const e = integral2(unit, limits('x', -2, 2), limits('y', 3, -3));
    expect(exact(e).json).toEqual(['Negate', 'Pi']);
    expect(
      ce
        .parse(
          '\\int_{-2}^{2}\\int_{3}^{-3} \\operatorname{Boole}(x^2+y^2<1)\\,dy\\,dx'
        )
        .evaluate().json
    ).toEqual(['Negate', 'Pi']);
  });

  test('a reversed outer range is the negated integral, and both reversed give π', () => {
    expect(
      exact(integral2(unit, limits('x', 2, -2), limits('y', -3, 3))).json
    ).toEqual(['Negate', 'Pi']);
    expect(
      exact(integral2(unit, limits('x', 2, -2), limits('y', 3, -3))).json
    ).toEqual('Pi');
  });

  const heavy: [string, unknown][] = [
    [
      'nested powers, 12 and 12',
      ['Power', ['Add', ['Power', ['Add', 'x', 'y'], 12], 1], 12],
    ],
    [
      'nested powers, 4 three times',
      [
        'Power',
        ['Add', ['Power', ['Add', ['Power', ['Add', 'x', 'y'], 4], 1], 4], 1],
        4,
      ],
    ],
  ];
  // The generic routes that follow a declined hook take their own time on such an integrand, so the
  // hook is timed alone, as `evaluate()` and `.N()` both call it.
  for (const [name, f] of heavy)
    for (const approximate of [false, true])
      test(`${name}: the hook declines at once (${approximate ? '.N()' : 'evaluate()'})`, () => {
        const fn = ce.box([
          'Function',
          ['Block', boole(['Less', ['Add', sq('x'), sq('y')], 1], f)],
          'x',
          'y',
        ] as never);
        const lims = [limits('x', -1, 1), limits('y', -1, 1)].map((l) =>
          ce.box(l as never)
        );
        const start = Date.now();
        expect(integrateBooleRegion(ce, fn, lims, approximate)).toBeUndefined();
        expect(Date.now() - start).toBeLessThan(2000);
      });
});

describe('INTEGRATE OF A BOOLE REGION: NEARLY EQUAL CUTS, IDENTITIES, ARCSIN', () => {
  const tiny = ['Rational', 1, 1e14];
  // Two cuts, or a cut and a bound, closer than the sample can separate are one only when they are
  // exactly equal; otherwise the integral is 1 or stays unevaluated, never 0.
  const nearlyEqual: [string, unknown][] = [
    [
      'two x-cuts 10^-14 apart',
      integral1(boole(['Less', 0, 'x', tiny], 1e14), -1, 1),
    ],
    [
      'an x-cut 10^-14 from a bound',
      integral1(boole(['Less', 0, 'x', tiny], 1e14), 0, 1),
    ],
    [
      'two y-curves 10^-14 apart',
      integral2(
        boole(['Less', 0, 'y', tiny], 1e14),
        limits('x', 0, 1),
        limits('y', -1, 1)
      ),
    ],
    [
      'a y-curve 10^-14 from a bound',
      integral2(
        boole(['Less', ['Subtract', 1, tiny], 'y'], 1e14),
        limits('x', 0, 1),
        limits('y', 0, 1)
      ),
    ],
  ];
  for (const [name, e] of nearlyEqual)
    test(`${name}: 1 or unevaluated`, () => {
      const v = exact(e);
      expect(
        v.operator === 'Integrate' || Math.abs(v.re - 1) < 1e-12
      ).toBe(true);
    });

  test('a comparison whose sides are equal polynomials is decided by its strictness', () => {
    expect(exact(integral1(boole(['LessEqual', 'x', 'x']), 0, 1)).json).toBe(1);
    expect(exact(integral1(boole(['Less', 'x', 'x']), 0, 1)).json).toBe(0);
    expect(
      exact(
        integral2(
          boole(['GreaterEqual', ['Subtract', 'y', 'y'], 0]),
          limits('x', 0, 1),
          limits('y', 0, 1)
        )
      ).json
    ).toBe(1);
  });

  // x² + xy + y² < 1 over x in [-1/2, 3], y in [-3, 7/10]: the closed form has an Arcsin of a
  // sine that is not an exact angle.
  const ellipse = integral2(
    boole(['Less', ['Add', sq('x'), ['Multiply', 'x', 'y'], sq('y')], 1]),
    limits('x', ['Rational', -1, 2], 3),
    limits('y', -3, ['Rational', 7, 10])
  );
  const estimate = grid(
    (x, y) => x * x + x * y + y * y < 1,
    () => 1,
    [-0.5, 3, -3, 0.7],
    800
  );
  test('a tilted ellipse: the closed form uses Arcsin and its N() is the area', () => {
    const v = exact(ellipse);
    expect(JSON.stringify(v.json)).toContain('"Arcsin"');
    expect(JSON.stringify(v.json)).not.toContain('"Asin"');
    expect(v.N().re).toBeCloseTo(2.5124832635857, 10);
    expect(Math.abs(v.N().re - estimate)).toBeLessThan(1e-2);
  });

  test('the Arcsin of the closed form is read in the engine angular unit', () => {
    const deg = new ComputeEngine();
    deg.angularUnit = 'deg';
    expect(deg.box(ellipse as never).evaluate().N().re).toBeCloseTo(
      2.5124832635857,
      10
    );
  });
});

test('an unbounded x with a condition in y alone is infinite', () => {
  // The integral of the inner value 2 over the real line, as for the two nested
  // integrals.
  const region = integral2(
    boole(['Less', sq('y'), 1]),
    limits('x', MINUS, PLUS),
    limits('y', -2, 2)
  );
  expect(exact(region).toString()).toBe('+oo');
});
