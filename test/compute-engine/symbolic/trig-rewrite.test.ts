import { engine as ce } from '../../utils';
import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// Tests for the trigonometric rewrite verbs: TrigExpand, TrigToExp, TrigReduce.
//

/**
 * Check that `original` and `transformed` are numerically equal at a battery of
 * sample points. `vars` are the free variables to substitute; each is assigned
 * a value from `points`.
 */
function assertNumericallyEqual(
  original: Expression,
  transformed: Expression,
  vars: string[],
  { complex = false, tol = 1e-9 }: { complex?: boolean; tol?: number } = {}
) {
  // A handful of deterministic "random-ish" sample points, chosen to avoid
  // poles of tan/sec/csc/cot.
  const reals = [0.3, 0.7, 1.1, -0.5, 2.2, -1.7];
  const points: { re: number; im: number }[] = reals.map((re) => ({
    re,
    im: 0,
  }));
  if (complex)
    points.push(
      { re: 0.4, im: 0.6 },
      { re: -0.8, im: 0.3 },
      { re: 1.2, im: -0.7 }
    );

  for (let i = 0; i < points.length; i++) {
    // Assign each variable a distinct point (rotate through the list).
    const sub: Record<string, Expression> = {};
    for (let v = 0; v < vars.length; v++) {
      const p = points[(i + v) % points.length];
      sub[vars[v]] =
        p.im === 0 ? ce.number(p.re) : ce.number(ce.complex(p.re, p.im));
    }

    const a = original.subs(sub).N();
    const b = transformed.subs(sub).N();

    const ar = a.re ?? NaN;
    const ai = a.im ?? 0;
    const br = b.re ?? NaN;
    const bi = b.im ?? 0;

    const ok =
      Number.isFinite(ar) &&
      Number.isFinite(br) &&
      Math.abs(ar - br) <= tol &&
      Math.abs(ai - bi) <= tol;

    if (!ok) {
      throw new Error(
        `Mismatch at ${JSON.stringify(sub)}: ` +
          `original=${a.toString()} (${ar}+${ai}i) vs ` +
          `transformed=${b.toString()} (${br}+${bi}i)\n` +
          `  original: ${original.toString()}\n` +
          `  transformed: ${transformed.toString()}`
      );
    }
  }
}

function apply(op: string, latex: string): Expression {
  return ce.function(op, [ce.parse(latex)]).evaluate();
}

/** Does the JSON of `expr` contain any non-integer (decimal) numeric literal? */
function hasDecimalLiteral(expr: Expression): boolean {
  const json = JSON.stringify(expr.json);
  // Matches a number token with a fractional or exponent part.
  return /-?\d+\.\d+|-?\d+e[-+]?\d+/i.test(json);
}

//
// The battery of expressions exercised for numeric equivalence.
//
const BATTERY: { latex: string; vars: string[]; complex?: boolean }[] = [
  { latex: '\\sin(x+y)', vars: ['x', 'y'], complex: true },
  { latex: '\\cos(x+y)', vars: ['x', 'y'], complex: true },
  { latex: '\\tan(x+y)', vars: ['x', 'y'] },
  { latex: '\\sin(2x)', vars: ['x'], complex: true },
  { latex: '\\cos(3x)', vars: ['x'], complex: true },
  { latex: '\\sin(x+y+z)', vars: ['x', 'y', 'z'], complex: true },
  { latex: '\\sinh(x+y)', vars: ['x', 'y'], complex: true },
  { latex: '\\cosh(2x)', vars: ['x'], complex: true },
  { latex: '\\tanh(x+y)', vars: ['x', 'y'] },
  { latex: '\\sec(x+y)', vars: ['x', 'y'] },
  { latex: '\\csc(x+y)', vars: ['x', 'y'] },
  { latex: '\\cot(x+y)', vars: ['x', 'y'] },
  { latex: '\\sin(x)^2', vars: ['x'], complex: true },
  { latex: '\\sin(x)^3', vars: ['x'], complex: true },
  { latex: '\\sin(x)\\cos(x)', vars: ['x'], complex: true },
  { latex: '\\sin(x)\\sin(y)', vars: ['x', 'y'], complex: true },
  { latex: '\\sin(2x)\\cos(3x)', vars: ['x'], complex: true },
  { latex: 'x^2 + \\sin(x+y)\\ln(x)', vars: ['x', 'y'] },
];

describe('TrigExpand', () => {
  test('addition formulas', () => {
    expect(apply('TrigExpand', '\\sin(a+b)').toString()).toBe(
      `sin(b) * cos(a) + sin(a) * cos(b)`
    );
    expect(apply('TrigExpand', '\\cos(a+b)').toString()).toBe(
      `cos(a) * cos(b) - sin(a) * sin(b)`
    );
    expect(apply('TrigExpand', '\\tan(a+b)').toString()).toBe(
      `(tan(a) + tan(b)) / (1 - tan(a) * tan(b))`
    );
  });

  test('multiple-angle formulas', () => {
    expect(apply('TrigExpand', '\\sin(2x)').toString()).toBe(
      `2sin(x) * cos(x)`
    );
    expect(apply('TrigExpand', '\\cos(3x)').toString()).toBe(
      `cos(x)^3 - 3cos(x) * sin(x)^2`
    );
  });

  test('hyperbolic', () => {
    expect(apply('TrigExpand', '\\sinh(x+y)').toString()).toBe(
      `sinh(y) * cosh(x) + sinh(x) * cosh(y)`
    );
    expect(apply('TrigExpand', '\\cosh(2x)').toString()).toBe(
      `sinh(x)^2 + cosh(x)^2`
    );
  });

  test('numeric equivalence', () => {
    for (const { latex, vars, complex } of BATTERY) {
      const original = ce.parse(latex);
      const transformed = ce.function('TrigExpand', [original]).evaluate();
      assertNumericallyEqual(original, transformed, vars, { complex });
    }
  });

  test('exact coefficients (no floats)', () => {
    expect(hasDecimalLiteral(apply('TrigExpand', '\\sin(x+y)'))).toBe(false);
    expect(hasDecimalLiteral(apply('TrigExpand', '\\cos(3x)'))).toBe(false);
  });

  test('passthrough when nothing to expand', () => {
    const sinx = ce.parse('\\sin(x)');
    expect(ce.function('TrigExpand', [sinx]).evaluate().isSame(sinx)).toBe(
      true
    );

    const poly = ce.parse('x+1');
    expect(ce.function('TrigExpand', [poly]).evaluate().isSame(poly)).toBe(
      true
    );
  });

  test('pill-guard: sum argument is transformed', () => {
    const sinxy = ce.parse('\\sin(x+y)');
    expect(ce.function('TrigExpand', [sinxy]).evaluate().isSame(sinxy)).toBe(
      false
    );
  });

  test('idempotent', () => {
    for (const latex of [
      '\\sin(x+y)',
      '\\tan(x+y)',
      '\\sin(2x)',
      '\\sec(x+y)',
    ]) {
      const once = apply('TrigExpand', latex);
      const twice = ce.function('TrigExpand', [once]).evaluate();
      expect(once.isSame(twice)).toBe(true);
    }
  });
});

describe('TrigToExp', () => {
  test('circular functions', () => {
    expect(apply('TrigToExp', '\\sin(x)').toString()).toBe(
      `-i/2 * e^(i * x) + i/2 * e^(-i * x)`
    );
    expect(apply('TrigToExp', '\\cos(x)').toString()).toBe(
      `1/2 * (e^(i * x) + e^(-i * x))`
    );
  });

  test('hyperbolic functions', () => {
    expect(apply('TrigToExp', '\\sinh(x)').toString()).toBe(
      `1/2 * (-e^(-x) + e^x)`
    );
  });

  test('numeric equivalence', () => {
    for (const { latex, vars, complex } of BATTERY) {
      const original = ce.parse(latex);
      const transformed = ce.function('TrigToExp', [original]).evaluate();
      assertNumericallyEqual(original, transformed, vars, { complex });
    }
  });

  test('exact for exact input (no floats)', () => {
    const r = apply('TrigToExp', '\\sin(x)');
    expect(hasDecimalLiteral(r)).toBe(false);

    // sin(1): stays in exponential form, no floating-point literal.
    const s1 = apply('TrigToExp', '\\sin(1)');
    expect(hasDecimalLiteral(s1)).toBe(false);

    // ...and it is numerically equal to sin(1).
    const lhs = ce.function('TrigToExp', [ce.parse('\\sin(1)')]).N();
    const rhs = ce.parse('\\sin(1)').N();
    expect(Math.abs((lhs.re ?? NaN) - (rhs.re ?? NaN))).toBeLessThan(1e-12);
  });

  test('idempotent', () => {
    for (const latex of ['\\sin(x)', '\\cos(x)', '\\tan(x)', '\\sinh(x)']) {
      const once = apply('TrigToExp', latex);
      const twice = ce.function('TrigToExp', [once]).evaluate();
      expect(once.isSame(twice)).toBe(true);
    }
  });
});

describe('TrigReduce', () => {
  test('power reduction', () => {
    expect(apply('TrigReduce', '\\sin(x)^2').toString()).toBe(
      `-1/2 * cos(2x) + 1/2`
    );
    expect(apply('TrigReduce', '\\cos(x)^2').toString()).toBe(
      `1/2 * cos(2x) + 1/2`
    );
    expect(apply('TrigReduce', '\\sin(x)^3').toString()).toBe(
      `-1/4 * sin(3x) + 3/4 * sin(x)`
    );
  });

  test('product to sum', () => {
    expect(apply('TrigReduce', '\\sin(x)\\cos(x)').toString()).toBe(
      `1/2 * sin(2x)`
    );
    expect(apply('TrigReduce', '\\sin(x)\\sin(y)').toString()).toBe(
      `-1/2 * cos(x + y) + 1/2 * cos(x - y)`
    );
  });

  test('hyperbolic', () => {
    expect(apply('TrigReduce', '\\cosh(x)^2').toString()).toBe(
      `1/2 * cosh(2x) + 1/2`
    );
  });

  test('numeric equivalence', () => {
    for (const { latex, vars, complex } of BATTERY) {
      const original = ce.parse(latex);
      const transformed = ce.function('TrigReduce', [original]).evaluate();
      assertNumericallyEqual(original, transformed, vars, { complex });
    }
  });

  test('exact coefficients (no floats)', () => {
    expect(hasDecimalLiteral(apply('TrigReduce', '\\sin(x)^2'))).toBe(false);
    expect(hasDecimalLiteral(apply('TrigReduce', '\\sin(x)^3'))).toBe(false);
  });

  test('passthrough', () => {
    const sinx = ce.parse('\\sin(x)');
    expect(ce.function('TrigReduce', [sinx]).evaluate().isSame(sinx)).toBe(
      true
    );

    const poly = ce.parse('x+1');
    expect(ce.function('TrigReduce', [poly]).evaluate().isSame(poly)).toBe(
      true
    );
  });

  test('idempotent', () => {
    for (const latex of [
      '\\sin(x)^2',
      '\\sin(x)^3',
      '\\sin(x)\\cos(x)',
      '\\cosh(x)^2',
    ]) {
      const once = apply('TrigReduce', latex);
      const twice = ce.function('TrigReduce', [once]).evaluate();
      expect(once.isSame(twice)).toBe(true);
    }
  });

  test('TrigReduce inverts TrigExpand', () => {
    for (const latex of ['\\sin(2x)', '\\cos(2x)', '\\sin(3x)']) {
      const expanded = ce.function('TrigExpand', [ce.parse(latex)]).evaluate();
      const reduced = ce.function('TrigReduce', [expanded]).evaluate();
      assertNumericallyEqual(ce.parse(latex), reduced, ['x'], {
        complex: true,
      });
    }
  });
});

describe('TrigReduce: quotients (CE-3814)', () => {
  test('the witness programs', () => {
    const run = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value!;
    expect(run('trigReduce(tan(x))').json).toEqual(['Tan', 'x']);
    expect(run('trigReduce(tan(x) * cos(x) - sin(x))').json).toBe(0);
  });

  // [input, result, variables]
  const QUOTIENTS: [string, string, string[]][] = [
    ['\\sec x', 'sec(x)', ['x']],
    ['\\frac{\\sin x}{\\cos x}', 'tan(x)', ['x']],
    ['\\frac{1}{\\sin^2 x}', 'csc(x)^2', ['x']],
    ['\\tan^2 x', 'sec(x)^2 - 1', ['x']],
    ['\\sec^2 x-\\tan^2 x', '1', ['x']],
    ['\\cot^2 x-\\csc^2 x', '-1', ['x']],
    ['\\tan(x)\\sin(x)', '-cos(x) + sec(x)', ['x']],
    ['\\sec x\\csc x', 'tan(x) + cot(x)', ['x']],
    ['(1+\\tan x)^2\\cos^2 x', 'sin(2x) + 1', ['x']],
    // The sine is odd
    ['\\tan(1-x)\\cos(x-1)', '-sin(x - 1)', ['x']],
    // A multiple of the angle that has the pole
    ['\\frac{\\sin 2x}{\\cos x}', '2sin(x)', ['x']],
    ['\\frac{\\sin(2x-2)}{\\cos(x-1)}', '2sin(x - 1)', ['x']],
    ['\\frac{\\cos 2x}{\\cos x}', '2cos(x) - sec(x)', ['x']],
    // Each multiple goes to the nearest pole that it cancels
    [
      '\\frac{\\cos(6x)}{\\cos(2x)\\cos(3x)}',
      '-sec(3x) + 2cos(4x) * sec(3x)',
      ['x'],
    ],
    [
      '\\frac{\\sin(2x)\\sin(6x)}{\\cos(x)\\cos(3x)}',
      '-2cos(4x) + 2cos(2x)',
      ['x'],
    ],
    // The pole cancels only after a product-to-sum step
    ['2\\sin(x)\\cos(2x)\\sec(3x)', 'tan(3x) - sin(x) * sec(3x)', ['x']],
    // Hyperbolic: cosh^2 - sinh^2 = 1
    ['\\tanh x', 'tanh(x)', ['x']],
    ['\\coth x\\sinh x-\\cosh x', '0', ['x']],
    ['\\tanh^2 x+\\operatorname{sech}^2 x', '1', ['x']],
    ['\\coth^2 x-\\operatorname{csch}^2 x', '1', ['x']],
    // Independent angles
    ['\\tan(x)\\cos(y)^2', '1/2 * tan(x) + 1/2 * cos(2y) * tan(x)', ['x', 'y']],
    // Above the limit on the exponents
    ['\\tan(x)^{30}', 'tan(x)^(30)', []],
  ];
  test.each(QUOTIENTS)('%s', (latex, expected, vars) => {
    const r = apply('TrigReduce', latex);
    expect(r.toString()).toBe(expected);
    if (vars.length > 0) assertNumericallyEqual(ce.parse(latex), r, vars);
    expect(ce.function('TrigReduce', [r]).evaluate().isSame(r)).toBe(true);
  });

  // No exponential is left in a coefficient, a denominator or an operand.
  test.each([
    ['\\frac{\\sin^2 x}{x}', '1 / (2x) - cos(2x) / (2x)'],
    [
      '\\frac{\\sin^2 x}{1+\\cos x}',
      '1 / (2(cos(x) + 1)) - cos(2x) / (2(cos(x) + 1))',
    ],
    ['\\ln(\\sin^2 x)', 'ln(-1/2 * cos(2x) + 1/2)'],
    ['\\sin(x)^n', 'sin(x)^n'],
    ['\\sum_{k=1}^{3}\\sin^2(kx)', 'sum_(k=1)^(3)(-1/2 * cos(2k * x) + 1/2)'],
  ])('%s', (latex, expected) => {
    expect(apply('TrigReduce', latex).toString()).toBe(expected);
  });

  test('a random factor is not copied', () => {
    const reduce = (e: any) => ce.box(['TrigReduce', e]).evaluate();
    const draws = (e: Expression) =>
      (JSON.stringify(e.json).match(/Random/g) ?? []).length;
    const square = reduce(['Multiply', ['Random'], ['Power', ['Sin', 'x'], 2]]);
    expect(square.toString()).toBe('1/2 * (1 - cos(2x)) * Random()');
    expect(
      draws(reduce(['Divide', ['Power', ['Sin', 'x'], 2], ['Random']]))
    ).toBe(1);
    const sum = [
      'Add',
      ['Multiply', ['Random'], ['Exp', 'x']],
      ['Multiply', ['Random'], ['Exp', ['Negate', 'x']]],
    ];
    expect(draws(reduce(sum))).toBe(2);
    expect(draws(reduce(['Multiply', ['Random'], ['Sinh', 'x']]))).toBe(1);
  });

  // An angle that is not one number, the same at each evaluation, or that is
  // at a pole: the pole does not cancel.
  const L = ['List', 'x', 'y'];
  const RIGHT_ANGLE = ['Divide', 'Pi', 2];
  test.each<[string, any, string]>([
    ['list', ['Multiply', ['Sec', L], ['Cos', 'x']], 'cos(x) * sec([x,y])'],
    [
      'list that is repeated',
      ['Multiply', ['Sec', L], ['Cos', L]],
      'sec([x,y]) * cos([x,y])',
    ],
    [
      'product of lists',
      ['Multiply', ['Sin', L], ['Cos', L]],
      '1/2 * sin([2x,2y])',
    ],
    [
      'random draws',
      ['Multiply', ['Sec', ['Random']], ['Cos', ['Random']]],
      'cos(Random()) * sec(Random())',
    ],
    [
      'constant pole',
      ['Multiply', ['Tan', RIGHT_ANGLE], ['Cos', RIGHT_ANGLE]],
      'cos(1/2 * pi) * tan(1/2 * pi)',
    ],
    [
      'decimal multiples',
      [
        'Multiply',
        ['Cos', ['Multiply', 1.5, 'x']],
        ['Sec', ['Multiply', 0.5, 'x']],
      ],
      '2cos(x) - 1',
    ],
    [
      'name of an object member',
      ['Multiply', ['toString', 'x'], ['Tan', 'x']],
      'tan(x) * toString(x)',
    ],
  ])('%s', (_label, json, expected) => {
    const r = ce.function('TrigReduce', [ce.box(json)]).evaluate();
    expect(r.toString()).toBe(expected);
  });

  test('a power of a product of matrices is not distributed', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'matrix');
    ce.declare('B', 'matrix');
    const square = ['Power', ['Multiply', 'A', 'B'], 2] as any;
    const reduce = (e: any) => ce.box(['TrigReduce', e]).evaluate();
    expect(
      reduce(['Multiply', ['Tan', 'x'], square]).isSame(
        ce.box(['Multiply', ['Tan', 'x'], square])
      )
    ).toBe(true);
    // A decimal exponent is the element-wise power
    const elementwise = ['Power', 'A', { num: '2.0' }] as any;
    expect(
      reduce(['Multiply', ['Tan', 'x'], elementwise]).isSame(
        ce.box(['Multiply', ['Tan', 'x'], elementwise])
      )
    ).toBe(true);
    // A division by a matrix is element-wise
    const quotient = ['Divide', ['Power', ['Sin', 'x'], 2], 'A'] as any;
    expect(reduce(quotient).isSame(ce.box(quotient))).toBe(true);
  });

  test('a power above the limit has a bounded number of terms', () => {
    const e = ce.parse('\\frac{\\sin(x)^{32}}{\\cos x}');
    const r = ce.function('TrigReduce', [e]).evaluate();
    expect(r.nops).toBeLessThan(40);
    assertNumericallyEqual(e, r, ['x']);
  });

  const scaled = (k: number, v: string) => ['Multiply', k, v];
  const cos2 = (angle: any) => ['Power', ['Cos', angle], 2];
  const PI_4 = ['Divide', 'Pi', 4];
  const X_MINUS_Y = ['Subtract', 'x', 'y'];
  test.each<[string, any, string, string[]]>([
    [
      'a large multiple that cancels',
      [
        'Multiply',
        ['Sec', 'x'],
        ['Sec', scaled(100000, 'x')],
        ['Cos', scaled(100000, 'x')],
      ],
      'sec(x)',
      ['x'],
    ],
    [
      'decimal exponent of sinh',
      ['Power', ['Sinh', 'x'], { num: '2.0' }],
      'sinh(x)^2',
      ['x'],
    ],
    [
      'decimal exponent of cosh',
      ['Power', ['Cosh', 'x'], { num: '2.0' }],
      'cosh(x)^2',
      ['x'],
    ],
    [
      'decimal multiple and a difference',
      ['Multiply', cos2(scaled(0.5, 'x')), cos2(['Subtract', 'x', 'y'])],
      '1/4 * cos(x) + 1/8 * cos(x - 2y) + 1/8 * cos(-3x + 2y) + 1/4 * cos(-2x + 2y) + 1/4',
      ['x', 'y'],
    ],
    [
      'two decimal multiples',
      ['Multiply', cos2(scaled(0.5, 'x')), cos2(scaled(0.5, 'y'))],
      '1/4 * cos(x) + 1/4 * cos(y) + 1/8 * cos(x + y) + 1/8 * cos(x - y) + 1/4',
      ['x', 'y'],
    ],
    [
      'a zero term in the angle',
      ['Multiply', cos2(scaled(0.5, 'x')), ['Cos', 'y']],
      '1/2 * cos(y) + 1/4 * cos(x + y) + 1/4 * cos(x - y)',
      ['x', 'y'],
    ],
    [
      'decimal ratio of the angles',
      ['Divide', ['Sin', scaled(3, 'x')], ['Cos', scaled(1.5, 'x')]],
      '2sin(1.5 * x)',
      ['x'],
    ],
    // Decimal exponents that cancel
    [
      'square of a cosine of a scaled difference',
      cos2(scaled(0.5, X_MINUS_Y)),
      '1/2 * cos(x - y) + 1/2',
      ['x', 'y'],
    ],
    [
      'fourth power of a cosine of a scaled difference',
      ['Power', ['Cos', scaled(0.5, X_MINUS_Y)], 4],
      '1/8 * cos(-2x + 2y) + 1/2 * cos(x - y) + 3/8',
      ['x', 'y'],
    ],
    [
      'fourth power of a cosine of a scaled sum',
      ['Power', ['Cos', scaled(0.5, ['Add', 'x', 'y'])], 4],
      '1/8 * cos(-2x - 2y) + 1/2 * cos(x + y) + 3/8',
      ['x', 'y'],
    ],
    [
      'square of a sine of a scaled difference',
      ['Power', ['Sin', scaled(1.5, X_MINUS_Y)], 2],
      '-1/2 * cos(-3x + 3y) + 1/2',
      ['x', 'y'],
    ],
    [
      'fourth power of a cosine of a difference of decimal multiples',
      ['Power', ['Cos', ['Subtract', scaled(0.5, 'x'), scaled(0.5, 'y')]], 4],
      '1/8 * cos(-2x + 2y) + 1/2 * cos(x - y) + 3/8',
      ['x', 'y'],
    ],
    // A constant angle with a special value folds beside a symbolic factor
    [
      'special value and a symbol',
      ['Multiply', 'x', cos2(PI_4)],
      '1/2 * x',
      ['x'],
    ],
    [
      'special value and a constant',
      ['Multiply', 'Pi', ['Power', ['Sin', PI_4], 2]],
      '1/2 * pi',
      [],
    ],
    [
      'special value and a cosine',
      ['Multiply', ['Cos', 'x'], cos2(PI_4)],
      '1/2 * cos(x)',
      ['x'],
    ],
  ])('%s', (_label, json, expected, vars) => {
    const e = ce.box(json);
    const r = ce.function('TrigReduce', [e]).evaluate();
    expect(r.toString()).toBe(expected);
    expect(JSON.stringify(r.json)).not.toMatch(/Complex|ImaginaryUnit/);
    assertNumericallyEqual(e, r, vars);
  });

  test('a product of many angles has a bounded number of terms', () => {
    const vars = Array.from({ length: 10 }, (_, i) => `v_${i}`);
    const secCsc = (v: string, n: number) => [
      ['Power', ['Sec', v], n],
      ['Power', ['Csc', v], n],
    ];
    // The limit on the number of terms, then the limit on the degree
    for (const [names, n] of [
      [vars, 1],
      [vars.slice(0, 3), 8],
    ] as const) {
      const factors = names.flatMap((v) => secCsc(v, n));
      const e = ce.box(['Multiply', ...factors] as any);
      const r = ce.function('TrigReduce', [e]).evaluate();
      expect(r.operator).not.toBe('Add');
      const point = Object.fromEntries(names.map((v, i) => [v, 0.5 + i / 10]));
      const ratio = r.subs(point).N().re / e.subs(point).N().re;
      expect(ratio).toBeCloseTo(1, 9);
    }
  });
});

describe('TrigReduce: a term with a constant pole (CE-4178)', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value!;

  test.each([
    'sec(pi/2) * cos(pi/2)^2',
    'tan(pi/2) * cos(pi/2)^2',
    'csc(pi) * sin(pi)^2',
    'cos(pi/2)^3 / cos(pi/2)',
    'coth(0) * sinh(0)^2',
    'ln(0) * cos(pi/2)^2',
    'x * sec(pi/2) * cos(pi/2)^2',
    'sec(x - x + pi/2) * cos(pi/2)^2',
    '(sin(x) + sec(pi/2)) * cos(pi/2)^2',
    'sqrt(sec(pi/2) * cos(pi/2)^2)',
    'sin(x)^2 + sec(pi/2) * cos(pi/2)^2',
    'cos(pi/2)^2 / (x * cos(pi/2) + cos(pi/2))',
    'cos(pi/2)^2 / (y * (x * cos(pi/2) + cos(pi/2)) + cos(pi/2))',
    'cos(pi/2)^2 / sqrt(x * cos(pi/2))',
    'abs(x * sec(pi/2)) * cos(pi/2)^2',
    'ln(x * cos(pi/2)) * cos(pi/2)^2',
    // CE-4345
    'log(x * sec(pi/2), 3) * cos(pi/2)^2',
    'root(x * sec(pi/2), 3) * cos(pi/2)^2',
    'cos(pi/2)^2 / root(x * cos(pi/2), 3)',
  ])('trigReduce(%s) has no value', (source) => {
    expect(run(source).isNaN).toBe(true);
    expect(run(`trigReduce(${source})`).evaluate().isNaN).toBe(true);
  });

  test('the term stays as it is, and the other terms are reduced', () => {
    expect(run('trigReduce(sec(pi/2) * cos(pi/2)^2)').toString()).toBe(
      'sec(1/2 * pi) * cos(1/2 * pi)^2'
    );
    expect(
      run('trigReduce(sin(x)^2 + sec(pi/2) * cos(pi/2)^2)').toString()
    ).toBe('-1/2 * cos(2x) + 1/2 + sec(1/2 * pi) * cos(1/2 * pi)^2');
  });

  test.each([
    ['\\int_0^\\infty e^{-xt^2} dt'],
    ['\\sum_{n=1}^{\\infty} \\frac{x^n}{n^2}'],
    ['\\lim_{n\\to\\infty} (1+\\frac{x}{n})^n'],
  ])('the infinite bound of %s is not a pole', (factor) => {
    const r = apply('TrigReduce', `\\sin(x)\\cos(x)${factor}`);
    expect(r.toString()).toContain('1/2 * sin(2x)');
  });

  test('an integrand with an infinite bound is reduced', () => {
    const r = apply('TrigReduce', '\\int_0^\\infty \\sin(t)^2 e^{-xt} dt');
    expect(r.toString()).toContain('cos(2t)');
  });

  // With a cost that doubles at each level, this test does not end.
  test('the cost of nested functions does not double at each level', () => {
    let nested: any = 'x';
    for (let i = 0; i < 40; i++) nested = ['Ln', ['Add', nested, 1]];
    const e = ce.box(['Multiply', nested, ['Sin', 'x'], ['Cos', 'x']]);
    const r = ce.function('TrigReduce', [e]).evaluate();
    expect(r.toString()).toContain('1/2 * sin(2x)');
  });

  // The cube root of 0 is 0, not a pole.
  test('a root of 0 does not stop the reduction', () => {
    expect(
      run('trigReduce(root(x * cos(pi/2), 3) * sin(y) * cos(y))').toString()
    ).toContain('1/2 * sin(2y)');
  });

  test('a constant with a finite value does not stop the reduction', () => {
    expect(run('trigReduce(tan(1) * cos(pi/2)^2)').json).toBe(0);
    expect(run('trigReduce(ln(2) * sin(x) * cos(x))').toString()).toBe(
      '1/2 * sin(2x) * ln(2)'
    );
  });
});

describe('TrigReduce: products of an exponential and a circular function (CE-4124)', () => {
  test('the witness programs', () => {
    const run = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value!.toString();
    expect(run('trigReduce(e^x * sin(x)^2)')).toBe(
      '1/2 * sinh(x) + 1/2 * cosh(x) - 1/2 * cos(2x) * sinh(x) - 1/2 * cos(2x) * cosh(x)'
    );
    expect(run('trigReduce(sinh(x) * sin(x))')).toBe('sin(x) * sinh(x)');
  });

  // [input, result, variables]: no imaginary number in the result
  test.each<[string, string, string[]]>([
    ['e^{-x}\\cos x', 'cos(x) * cosh(x) - cos(x) * sinh(x)', ['x']],
    ['\\cosh(x)\\cos(y)', 'cos(y) * cosh(x)', ['x', 'y']],
    ['e^{x}\\sin(x)+e^{-x}\\sin(x)', '2sin(x) * cosh(x)', ['x']],
    [
      '\\cosh^2(x)\\sin^2(x)',
      '-1/4 * cos(2x) + 1/4 * cosh(2x) - 1/4 * cos(2x) * cosh(2x) + 1/4',
      ['x'],
    ],
    [
      'e^{\\frac{x}{3}}\\sin(\\frac{x}{2})',
      'sin(1/2 * x) * sinh(1/3 * x) + sin(1/2 * x) * cosh(1/3 * x)',
      ['x'],
    ],
    [
      'e^{\\sqrt{2}x}\\cos(\\sqrt{3}x)',
      'cos(sqrt(3) * x) * sinh(sqrt(2) * x) + cos(sqrt(3) * x) * cosh(sqrt(2) * x)',
      ['x'],
    ],
    [
      'e^{\\frac{x}{\\pi}}\\sin(\\frac{x}{\\pi})',
      'sin(x / pi) * sinh(x / pi) + sin(x / pi) * cosh(x / pi)',
      ['x'],
    ],
    [
      'e^{0.5x}\\sin(1.5x)',
      'sin(1.5 * x) * sinh(0.5 * x) + sin(1.5 * x) * cosh(0.5 * x)',
      ['x'],
    ],
    ['\\sinh(x)\\sin(x)\\sec(x)', 'tan(x) * sinh(x)', ['x']],
  ])('%s', (latex, expected, vars) => {
    const e = ce.parse(latex);
    const r = ce.function('TrigReduce', [e]).evaluate();
    expect(r.toString()).toBe(expected);
    expect(JSON.stringify(r.json)).not.toMatch(/Complex|ImaginaryUnit/);
    assertNumericallyEqual(e, r, vars, { complex: true });
    expect(ce.function('TrigReduce', [r]).evaluate().isSame(r)).toBe(true);
  });

  test('a function of one complex angle stays as it is', () => {
    const reduce = (e: any) => ce.box(['TrigReduce', e]).evaluate();
    const z = ['Multiply', ['Complex', 1, 1], 'x'];
    const w = ['Multiply', ['Complex', 1, -1], 'x'];
    expect(reduce(['Sin', z]).toString()).toBe('sin((1 + i) * x)');
    expect(reduce(['Power', ['Sin', z], 2]).toString()).toBe(
      '-1/2 * cos((2 + 2i) * x) + 1/2'
    );
    // The imaginary parts of two conjugate angles cancel
    expect(reduce(['Add', ['Sin', z], ['Sin', w]]).toString()).toBe(
      '2sin(x) * cosh(x)'
    );
  });

  test('an exponent that does not split keeps its value', () => {
    const e = ce.box([
      'Multiply',
      ['Exp', ['Multiply', ['Ln', ['Complex', 1, 1]], 'x']],
      ['Sin', 'x'],
    ] as any);
    const r = ce.function('TrigReduce', [e]).evaluate();
    assertNumericallyEqual(e, r, ['x'], { complex: true });
  });

  test('one exponential of a complex exponent has real angles', () => {
    expect(apply('TrigReduce', 'e^{(1+2i)x}').toString()).toBe(
      'i * sin(2x) * sinh(x) + i * sin(2x) * cosh(x) + cos(2x) * sinh(x) + cos(2x) * cosh(x)'
    );
  });

  test('lists are regrouped element by element', () => {
    const ce = new ComputeEngine();
    ce.declare('l', 'list<number>');
    const reduce = (e: any) => ce.box(['TrigReduce', e]).evaluate().toString();
    const L = ['List', 'x', 'y'];
    const X = ['List', 'x', 'x'];
    expect(reduce(['Multiply', ['Sinh', L], ['Sin', L]])).toBe(
      'sinh([x,y]) * sin([x,y])'
    );
    // A scalar angle and a list angle
    expect(reduce(['Multiply', ['Sinh', L], ['Sin', 'x']])).toBe(
      'sin(x) * sinh([x,y])'
    );
    expect(reduce(['Multiply', ['Sinh', X], ['Sin', X]])).toBe(
      'sin([x,x]) * sinh(x)'
    );
    // A symbol with a list type: no angle `0·l`
    expect(reduce(['Multiply', ['Sin', 'l'], ['Cos', 'l']])).toBe(
      '1/2 * sin(2l)'
    );
    expect(reduce(['Multiply', ['Sinh', 'x'], ['Sin', 'l']])).toBe(
      'sin(l) * sinh(x)'
    );
  });

  test('the sine of NaN does not cancel', () => {
    const e = ce.box([
      'TrigReduce',
      ['Multiply', ['Sin', 'NaN'], ['Sinh', 'x']],
    ]);
    expect(e.evaluate().N().isSame(0)).toBe(false);
  });
});

describe('TrigReduce: products of functions of a constant (CE-4176)', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value!;

  test('the witness programs', () => {
    expect(run('trigReduce(tan(1) * cos(1)^2)').toString()).toBe(
      '1/2 * sin(2)'
    );
    expect(run('trigReduce(sin(pi/7)^2)').toString()).toBe(
      '1/2 - 1/2 * cos(2/7 * pi)'
    );
    expect(run('trigReduce(sinh(1)^2)').toString()).toBe(
      '-1/2 + 1/2 * cosh(2)'
    );
  });

  test.each([
    ['sin(1) * cos(1) / x', 'sin(2) / (2x)'],
    ['(sin(1) + cos(1))^2', '1 + sin(2)'],
    ['sin(-1) * cos(1)', '-1/2 * sin(2)'],
    ['cos(x) * cos(1)^2', '1/4 * cos(x - 2) + 1/4 * cos(x + 2) + 1/2 * cos(x)'],
    // A multiple of one angle is the angle of another factor
    ['sin(1)^2 * cos(2)', '-1/4 - 1/4 * cos(4) + 1/2 * cos(2)'],
    ['sinh(1) * cosh(1)', '1/2 * sinh(2)'],
    ['sinh(x) * sinh(1)', '-1/2 * cosh(x - 1) + 1/2 * cosh(x + 1)'],
    ['sinh(2) * cosh(1)', '1/2 * sinh(1) + 1/2 * sinh(3)'],
    ['e * sinh(1)', '-1/2 + 1/2 * sinh(2) + 1/2 * cosh(2)'],
    // An imaginary angle changes a circular function to a hyperbolic one
    ['sin(i)^2', '1/2 - 1/2 * cosh(2)'],
    ['sinh(i)^2', '-1/2 + 1/2 * cos(2)'],
    // The special values
    ['sinh(i * pi/4)^2', '-1/2'],
    ['cos(pi/3)^2', '1/4'],
    ['sin(pi/8)^4', '3/8 - sqrt(2)/4'],
    ['cos(x) * cos(pi/3)^2', '1/4 * cos(x)'],
    // One function of a constant is not a product
    ['cos(pi)', 'cos(pi)'],
    ['x * sin(pi/2)', 'x * sin(1/2 * pi)'],
    // The angles `x(6 - √2)` and `x(√2 - 6)` are opposite
    [
      'sin(6x) * cos(sqrt(2) * x)',
      '1/2 * sin(x * (6 - sqrt(2))) + 1/2 * sin(x * (6 + sqrt(2)))',
    ],
    ['sin(x * (sqrt(2) - 1))', 'sin(x * (-1 + sqrt(2)))'],
    ['cos(x * (1 - sqrt(2)))', 'cos(x * (-1 + sqrt(2)))'],
    [
      'sinh(x * (sqrt(2) - 1))^3',
      '-3/4 * sinh(x * (-1 + sqrt(2))) + 1/4 * sinh(3x * (-1 + sqrt(2)))',
    ],
    // A negative power of `e` with nothing to pair with stays as it is
    ['x * e^(-2)', 'x / e^2'],
    ['cosh(x) * e^(-2)', 'cosh(x) / e^2'],
  ])('trigReduce(%s)', (source, expected) => {
    const e = run(source);
    const r = run(`trigReduce(${source})`);
    expect(r.toString()).toBe(expected);
    expect(JSON.stringify(r.json)).not.toMatch(/Complex|ImaginaryUnit/);
    const value = (x: Expression) => x.subs({ x: 0.7 }).N().re;
    expect(value(r)).toBeCloseTo(value(e), 9);
    expect(run(`trigReduce(${r.toString()})`).toString()).toBe(r.toString());
  });

  test.each([
    ['1 / (4e^100)', Math.exp(-100) / 4],
    ['e^(-100) * sin(1)', Math.exp(-100) * Math.sin(1)],
    ['sin(1e-10)^2', 1e-20],
    ['sinh(1e-10)^2', 1e-20],
    // At x = 0, the other term of the sum is 0
    ['cosh(x) / e^100 + x * sin(1)', Math.exp(-100)],
    ['cosh(x) / e^100 + x * sinh(1)', Math.exp(-100)],
    ['e^(-100) * sin(1) + x * e^100 * cos(1)', Math.exp(-100) * Math.sin(1)],
  ])('the small value of %s keeps its digits', (source, expected) => {
    const r = run(`trigReduce(${source})`).subs({ x: 0 }).N().re;
    expect(r / expected).toBeCloseTo(1, 9);
  });

  test('equal angles with a constant sum as a factor are collected', () => {
    const r = run('trigReduce(sin(sqrt(2) * x) * cos(6x) * cos(x))');
    expect(r.nops).toBe(4);
    expect(JSON.stringify(r.json)).not.toMatch(/Complex|ImaginaryUnit/);
    const value = Math.sin(0.7 * Math.SQRT2) * Math.cos(4.2) * Math.cos(0.7);
    expect(r.subs({ x: 0.7 }).N().re).toBeCloseTo(value, 9);
    // The pole cancels when the coefficients are `i` and `-i`
    expect(
      run(
        'trigReduce(tan(i * x * (sqrt(2) - 1)) * cos(-i * x * (sqrt(2) - 1)))'
      ).toString()
    ).toBe('i * sinh(x * (-1 + sqrt(2)))');
  });

  test('a high power has one term for each multiple of the angle', () => {
    const r = run('trigReduce(sin(1)^100)');
    expect(r.nops).toBe(51);
    expect(r.N().re).toBeCloseTo(Math.sin(1) ** 100, 9);
  });

  test('the angles are in the unit of the engine', () => {
    const ce = new ComputeEngine();
    ce.angularUnit = 'deg';
    const reduce = (e: any) => ce.box(['TrigReduce', e]).evaluate().toString();
    expect(reduce(['Power', ['Sin', 1], 2])).toBe('1/2 - 1/2 * cos(2)');
    expect(reduce(['Power', ['Sin', 45], 2])).toBe('1/2');
    expect(reduce(['Multiply', ['Cos', 6], ['Cos', ['Sqrt', 2]]])).toBe(
      '1/2 * cos(-6 - sqrt(2)) + 1/2 * cos(-6 + sqrt(2))'
    );
  });
});

describe('TrigReduce: a coefficient with a constant sum (CE-4397)', () => {
  const run = (source: string, unit: 'rad' | 'deg' = 'rad') => {
    const engine = new ComputeEngine();
    engine.angularUnit = unit;
    return executeEpsil(engine, source).value!;
  };

  test('the witness program', () => {
    expect(
      run('trigReduce(x * (sqrt(5) - 1) * sinh(x) * cosh(y))').toString()
    ).toBe(
      '1/2 * x * (-1 + sqrt(5)) * sinh(x + y) + 1/2 * x * (-1 + sqrt(5)) * sinh(x - y)'
    );
  });

  test.each([
    // The expansion distributes `i/2` over the sum
    [
      'x * (sqrt(5) - 1) * sin(x) * cos(y)',
      '1/2 * x * (-1 + sqrt(5)) * sin(x + y) + 1/2 * x * (-1 + sqrt(5)) * sin(x - y)',
    ],
    ['x * (sqrt(5) - 1) * sin(x)', 'x * (-1 + sqrt(5)) * sin(x)'],
    ['x * (1 - sqrt(5)) * sinh(x)', '-(x * (-1 + sqrt(5)) * sinh(x))'],
    ['x * (sqrt(5) - 1) * tan(x) * cos(x)', 'x * (-1 + sqrt(5)) * sin(x)'],
    [
      'x * (sqrt(5) - 1) * sin(x)^2 + x * (sqrt(5) - 1) * cos(x)^2',
      'x * (-1 + sqrt(5))',
    ],
    // The coefficients of one function differ by a rational factor
    [
      'x * (sqrt(5) - 2) * sin(x) * cos(y) + x * (sqrt(5) - 2) * sin(x + y)',
      '1/2 * x * (-2 + sqrt(5)) * sin(x - y) + 3/2 * x * (-2 + sqrt(5)) * sin(x + y)',
    ],
    // `add()` makes the constant sum
    ['sqrt(5) * x * sinh(x) - x * sinh(x)', 'x * (-1 + sqrt(5)) * sinh(x)'],
    ['sqrt(2) * x * sin(x) + x * sin(x)', 'x * (1 + sqrt(2)) * sin(x)'],
    ['x * (sqrt(5) - 1) * sin(x) - x * sqrt(5) * sin(x) + x * sin(x)', '0'],
    // A complex constant sum
    [
      'x * (sqrt(5) - i) * sin(x) * cos(y)',
      '1/2 * x * (sqrt(5) - i) * sin(x + y) + 1/2 * x * (sqrt(5) - i) * sin(x - y)',
    ],
    // The passes for a quotient do not change the coefficient
    [
      'x * (sqrt(5) - i) * sin(x) + tan(y)',
      'x * (sqrt(5) - i) * sin(x) + tan(y)',
    ],
    // A constant sum in a denominator
    [
      'x * sin(x) * cos(y) / (1 - sqrt(5)) + x * cos(x) * sin(y) / (sqrt(5) - 1)',
      '-(x * sin(x - y)) / (-1 + sqrt(5))',
    ],
    // `add()` collects a coefficient that is only a constant sum
    [
      '(1 - sqrt(5)) * sin(x) * cos(y)',
      '1/2 * (1 - sqrt(5)) * sin(x + y) + 1/2 * (1 - sqrt(5)) * sin(x - y)',
    ],
  ])('trigReduce(%s)', (source, expected) => {
    for (const unit of ['rad', 'deg'] as const) {
      const r = run(`trigReduce(${source})`, unit);
      expect(r.toString()).toBe(expected);
      const value = (x: Expression) => x.subs({ x: 0.7, y: -0.4 }).N();
      const e = value(run(source, unit));
      expect(value(r).re).toBeCloseTo(e.re, 9);
      expect(value(r).im).toBeCloseTo(e.im, 9);
      expect(run(`trigReduce(${r.toString()})`, unit).toString()).toBe(
        r.toString()
      );
    }
  });
});

describe('TrigReduce: a constant sum beside a list or a matrix (CE-4397)', () => {
  test('a list literal', () => {
    const run = (s: string) => executeEpsil(new ComputeEngine(), s).value!;
    const source = '[x, y] * (sqrt(5) - 1) * sin(x)';
    const r = run(`trigReduce(${source})`);
    expect(JSON.stringify(r.json)).not.toMatch(/Complex|ImaginaryUnit|Cos/);
    const value = (x: Expression) => x.subs({ x: 0.7, y: -0.4 }).N();
    const [actual, expected] = [value(r), value(run(source))];
    for (const i of [1, 2])
      expect(actual.at(i)!.re).toBeCloseTo(expected.at(i)!.re, 9);
  });

  test('a sum with a spread argument is one factor', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'trigReduce(Add(...zs, 1 - sqrt(5)) * x * sin(x))'
    ).value!;
    expect(r.toString()).toBe('x * (Spread("zs") + 1 - sqrt(5)) * sin(x)');
  });

  test('a matrix symbol', () => {
    const engine = new ComputeEngine();
    engine.declare('M', 'matrix<2x2>');
    const product = [
      'Multiply',
      'M',
      ['Subtract', ['Sqrt', 5], 1],
      ['Sin', 'x'],
    ];
    expect(
      engine
        .box(['TrigReduce', product] as any)
        .evaluate()
        .toString()
    ).toBe('M * (-1 + sqrt(5)) * sin(x)');
  });
});

describe('Trig rewrite: angular units', () => {
  const Z = ['Multiply', ['Complex', 1, 1], 'x'];
  const W = ['Multiply', ['Complex', 1, -1], 'x'];
  const EXPRESSIONS: any[] = [
    ['Power', ['Sin', 'x'], 2],
    ['Add', ['Sin', Z], ['Sin', W]],
    ['Cosh', Z],
    ['Multiply', ['Exp', 'x'], ['Power', ['Sin', 'x'], 2]],
    ['Exp', ['Multiply', ['Complex', 0, 1], 'x']],
    ['Multiply', ['Sin', ['Multiply', ['Sqrt', -2], 'x']], ['Cos', 'x']],
  ];
  test.each(['deg', 'grad', 'turn'] as const)(
    'the value does not change in %s',
    (unit) => {
      const ce = new ComputeEngine();
      ce.angularUnit = unit;
      for (const json of EXPRESSIONS)
        for (const op of ['TrigReduce', 'TrigToExp']) {
          const e = ce.box(json);
          const r = ce.function(op, [e]).evaluate();
          const a = e.subs({ x: 0.7 }).N();
          const b = r.subs({ x: 0.7 }).N();
          expect(b.re).toBeCloseTo(a.re, 9);
          expect(b.im).toBeCloseTo(a.im, 9);
        }
    }
  );

  test('the angles are in the unit of the engine', () => {
    const ce = new ComputeEngine();
    ce.angularUnit = 'deg';
    const reduce = (e: any) => ce.box(['TrigReduce', e]).evaluate().toString();
    expect(reduce(EXPRESSIONS[0])).toBe('-1/2 * cos(2x) + 1/2');
    expect(reduce(EXPRESSIONS[1])).toBe('2sin(x) * cosh(1/180 * pi * x)');
    expect(reduce(['Sin', ['Add', 'x', ['Complex', 0, 1]]])).toBe('sin(x + i)');
    expect(reduce(['Power', ['Cos', 60], 2])).toBe('1/4');
    expect(reduce(['Multiply', 'x', ['Power', ['Cos', 45], 2]])).toBe(
      '1/2 * x'
    );
    // 180 degrees has a special value, π degrees has none
    expect(
      ce
        .box(['TrigReduce', ['Power', ['Cos', 'Pi'], 2]])
        .evaluate()
        .N().re
    ).toBeCloseTo(0.99699, 4);
  });

  test('a matrix angle keeps the value in degrees', () => {
    const ce = new ComputeEngine();
    ce.angularUnit = 'deg';
    ce.declare('A', 'matrix');
    const e = ce.box(['Multiply', ['Exp', 'x'], ['Cos', 'A']]);
    const r = ce.function('TrigReduce', [e]).evaluate();
    ce.assign('A', ce.box(['List', ['List', 0, 30], ['List', 45, 60]]));
    ce.assign('x', 1);
    const cells = (m: Expression): number[] =>
      [...m.N().each()].flatMap((row) => [...row.each()].map((c) => c.re));
    const expected = [0, 30, 45, 60].map(
      (d) => Math.E * Math.cos((d * Math.PI) / 180)
    );
    cells(r).forEach((c, i) => expect(c).toBeCloseTo(expected[i], 9));
    expect(cells(r)).toHaveLength(4);
  });

  test('a sum with no imaginary number has the same form in each unit', () => {
    const run = (unit: 'rad' | 'deg', json: any) => {
      const ce = new ComputeEngine();
      ce.angularUnit = unit;
      return ce.box(['TrigReduce', json]).evaluate().toString();
    };
    const scaled = (k: number) => ['Multiply', k, 'x'];
    for (const json of [
      ['Multiply', ['Sin', ['Multiply', 'x', 'y']], ['Cos', ['Add', 'x', 'y']]],
      [
        'Multiply',
        ['Sin', ['Subtract', 'x', 'y']],
        ['Cosh', ['Add', 'x', 'y']],
      ],
      [
        'Multiply',
        ['Sin', scaled(1.5)],
        ['Cos', scaled(0.5)],
        ['Sinh', scaled(0.5)],
      ],
      ['Multiply', 'Pi', ['Sin', scaled(1.5)], ['Cos', scaled(0.5)]],
    ])
      expect(run('deg', json)).toBe(run('rad', json));
  });
});

describe('TrigReduce: collections, relations and absence', () => {
  test('a list is reduced element by element', () => {
    const r = ce
      .box([
        'TrigReduce',
        ['List', ['Multiply', ['Sin', 'x'], ['Cos', 'x']], 3],
      ])
      .evaluate();
    expect(r.toString()).toBe('[1/2 * sin(2x),3]');
  });
  test('an equation is reduced on both sides', () => {
    const r = ce
      .box([
        'TrigReduce',
        ['Equal', ['Multiply', ['Sin', 'x'], ['Cos', 'x']], 3],
      ])
      .evaluate();
    expect(r.toString()).toBe('1/2 * sin(2x) == 3');
  });
  test('an absent operand is refused, as under TrigExpand', () => {
    const refused =
      'Error(ErrorCode("incompatible-type", "value", "missing"), "Missing")';
    expect(ce.box(['TrigReduce', 'Missing']).evaluate().toString()).toBe(
      refused
    );
    expect(ce.box(['TrigExpand', 'Missing']).evaluate().toString()).toBe(
      refused
    );
  });
  test('Nothing gives the same answer under both verbs', () => {
    expect(ce.box(['TrigReduce', 'Nothing']).evaluate().toString()).toBe(
      ce.box(['TrigExpand', 'Nothing']).evaluate().toString()
    );
  });
});

describe('Trig rewrite: round-trip serialization', () => {
  test('unevaluated form serializes and re-parses', () => {
    for (const op of ['TrigExpand', 'TrigToExp', 'TrigReduce']) {
      const box = ce.box([op, ['Sin', 'x']], { canonical: false });
      const latex = box.latex;
      const reparsed = ce.parse(latex);
      expect(reparsed.json).toEqual([op, ['Sin', 'x']]);
    }
  });
});

describe('Trig rewrite: the operand denotes a value', () => {
  test('a symbol that holds a formula is rewritten through its value', () => {
    const ce = new ComputeEngine();
    ce.assign('y', ce.box(['Sin', ['Multiply', 2, 'x']]));
    expect(ce.box(['TrigExpand', 'y']).evaluate().toString()).toBe(
      '2sin(x) * cos(x)'
    );
    expect(
      ce
        .box(['TrigExpand', ['Multiply', 2, 'y']])
        .evaluate()
        .toString()
    ).toBe('4sin(x) * cos(x)');
    expect(ce.box(['TrigToExp', 'y']).evaluate().toString()).toBe(
      '-i/2 * e^(2i * x) + i/2 * e^(-2i * x)'
    );
    expect(
      ce
        .box(['TrigReduce', ['Power', 'y', 2]])
        .evaluate()
        .toString()
    ).toBe('-1/2 * cos(4x) + 1/2');
    expect(
      ce.parse('\\operatorname{TrigExpand}(y)').evaluate().toString()
    ).toBe('2sin(x) * cos(x)');
  });
  test('the variable of Solve or Integrate is not replaced by its value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['TrigReduce', ['Power', ['Sin', 'x'], 2]], 0],
          'x',
        ])
        .evaluate()
        .toString()
    ).toBe('[pi * ArbitraryInteger(1)]');
    // The value of an indefinite integral is a formula in `x`, taken at `x = 5`.
    expect(
      ce
        .box(['Integrate', ['TrigToExp', ['Sin', 'x']], 'x'])
        .evaluate()
        .toString()
    ).toBe('-1/2 * cos(-5) - 1/2 * cos(5) - i/2 * sin(-5) - i/2 * sin(5)');
  });
  test('an inner rewrite is evaluated before the outer one', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['TrigReduce', ['TrigExpand', ['Cos', ['Multiply', 2, 'x']]]])
        .evaluate()
        .toString()
    ).toBe('cos(2x)');
    expect(
      ce
        .parse(
          '\\operatorname{TrigReduce}(\\operatorname{TrigExpand}(\\cos(2x)))'
        )
        .evaluate()
        .toString()
    ).toBe('cos(2x)');
    expect(
      ce
        .box(['TrigExpand', ['TrigReduce', ['Power', ['Sin', 'x'], 2]]])
        .evaluate()
        .toString()
    ).toBe('-1/2 * cos(x)^2 + 1/2 * sin(x)^2 + 1/2');
    expect(
      ce
        .box(['TrigReduce', ['TrigToExp', ['Cos', 'x']]])
        .evaluate()
        .toString()
    ).toBe('cos(x)');
    expect(
      ce
        .box(['Expand', ['TrigToExp', ['Sin', 'x']]])
        .evaluate()
        .toString()
    ).toBe('-i/2 * e^(i * x) + i/2 * e^(-i * x)');
  });
});

// The rewritten form has several copies of the angle, and each copy of a call
// that draws a random number is another number.
describe('Trig rewrite: an angle with a random number (CE-4583)', () => {
  const OPERATORS = [
    ...['Sin', 'Cos', 'Tan', 'Sec', 'Csc', 'Cot'],
    ...['Sinh', 'Cosh', 'Tanh', 'Sech', 'Csch', 'Coth'],
  ];

  test('the witness', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'trigExpand(sin(random() + 1))'
    );
    expect(value.toString()).toBe('sin(1 + Random())');
    // The sine of one number of [1, 2).
    const n = value.N().re;
    expect(n).toBeGreaterThanOrEqual(Math.sin(1));
    expect(n).toBeLessThanOrEqual(1);
  });

  test.each(OPERATORS)('%s keeps an angle that draws', (op) => {
    for (const angle of [
      ['Add', ['Random'], 1],
      ['Add', ['Random'], 'x'],
      ['Multiply', 2, ['Random']],
    ])
      for (const verb of ['TrigExpand', 'TrigToExp']) {
        const call = ce.box([op, angle] as any);
        const result = ce.box([verb, [op, angle]] as any).evaluate();
        expect(result.json).toEqual(call.json);
      }
  });

  test('the other functions of the expression are rewritten', () => {
    expect(
      ce
        .box([
          'TrigExpand',
          [
            'Add',
            ['Sin', ['Multiply', 2, 'x']],
            ['Cos', ['Add', ['Random'], 1]],
          ],
        ])
        .evaluate()
        .toString()
    ).toBe('2sin(x) * cos(x) + cos(1 + Random())');
  });

  test('a call with unknown effects is expanded', () => {
    expect(
      ce
        .box(['TrigExpand', ['Sin', ['Add', ['h', 'x'], 'y']]])
        .evaluate()
        .toString()
    ).toBe('sin(y) * cos(h(x)) + sin(h(x)) * cos(y)');
  });
});
