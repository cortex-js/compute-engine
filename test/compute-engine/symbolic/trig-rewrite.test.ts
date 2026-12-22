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
    expect(apply('TrigExpand', '\\sin(a+b)').toString()).toBe(`sin(b) * cos(a) + sin(a) * cos(b)`);
    expect(apply('TrigExpand', '\\cos(a+b)').toString()).toBe(`cos(a) * cos(b) - sin(a) * sin(b)`);
    expect(apply('TrigExpand', '\\tan(a+b)').toString()).toBe(`(tan(a) + tan(b)) / (1 - tan(a) * tan(b))`);
  });

  test('multiple-angle formulas', () => {
    expect(apply('TrigExpand', '\\sin(2x)').toString()).toBe(`2sin(x) * cos(x)`);
    expect(apply('TrigExpand', '\\cos(3x)').toString()).toBe(`cos(x)^3 - 3cos(x) * sin(x)^2`);
  });

  test('hyperbolic', () => {
    expect(apply('TrigExpand', '\\sinh(x+y)').toString()).toBe(`sinh(y) * cosh(x) + sinh(x) * cosh(y)`);
    expect(apply('TrigExpand', '\\cosh(2x)').toString()).toBe(`sinh(x)^2 + cosh(x)^2`);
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
    expect(
      ce.function('TrigExpand', [sinx]).evaluate().isSame(sinx)
    ).toBe(true);

    const poly = ce.parse('x+1');
    expect(ce.function('TrigExpand', [poly]).evaluate().isSame(poly)).toBe(true);
  });

  test('pill-guard: sum argument is transformed', () => {
    const sinxy = ce.parse('\\sin(x+y)');
    expect(
      ce.function('TrigExpand', [sinxy]).evaluate().isSame(sinxy)
    ).toBe(false);
  });

  test('idempotent', () => {
    for (const latex of ['\\sin(x+y)', '\\tan(x+y)', '\\sin(2x)', '\\sec(x+y)']) {
      const once = apply('TrigExpand', latex);
      const twice = ce.function('TrigExpand', [once]).evaluate();
      expect(once.isSame(twice)).toBe(true);
    }
  });
});

describe('TrigToExp', () => {
  test('circular functions', () => {
    expect(apply('TrigToExp', '\\sin(x)').toString()).toBe(`-1/2i * e^(i * x) + 1/2i * e^(-i * x)`);
    expect(apply('TrigToExp', '\\cos(x)').toString()).toBe(`1/2 * (e^(i * x) + e^(-i * x))`);
  });

  test('hyperbolic functions', () => {
    expect(apply('TrigToExp', '\\sinh(x)').toString()).toBe(`1/2 * (-e^(-x) + e^x)`);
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
    expect(apply('TrigReduce', '\\sin(x)^2').toString()).toBe(`-1/2 * cos(2x) + 1/2`);
    expect(apply('TrigReduce', '\\cos(x)^2').toString()).toBe(`1/2 * cos(2x) + 1/2`);
    expect(apply('TrigReduce', '\\sin(x)^3').toString()).toBe(`-1/4 * sin(3x) + 3/4 * sin(x)`);
  });

  test('product to sum', () => {
    expect(
      apply('TrigReduce', '\\sin(x)\\cos(x)').toString()
    ).toBe(`1/2 * sin(2x)`);
    expect(
      apply('TrigReduce', '\\sin(x)\\sin(y)').toString()
    ).toBe(`-1/2 * cos(x + y) + 1/2 * cos(x - y)`);
  });

  test('hyperbolic', () => {
    expect(apply('TrigReduce', '\\cosh(x)^2').toString()).toBe(`1/2 * cosh(2x) + 1/2`);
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
    expect(ce.function('TrigReduce', [sinx]).evaluate().isSame(sinx)).toBe(true);

    const poly = ce.parse('x+1');
    expect(ce.function('TrigReduce', [poly]).evaluate().isSame(poly)).toBe(true);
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
      assertNumericallyEqual(ce.parse(latex), reduced, ['x'], { complex: true });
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
    ['product of lists', ['Multiply', ['Sin', L], ['Cos', L]], '1/2 * sin([2x,2y])'],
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
      ['Multiply', ['Cos', ['Multiply', 1.5, 'x']], ['Sec', ['Multiply', 0.5, 'x']]],
      '2cos(x) - 1',
    ],
    ['name of an object member', ['Multiply', ['toString', 'x'], ['Tan', 'x']], 'tan(x) * toString(x)'],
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

describe('TrigReduce: collections, relations and absence', () => {
  test('a list is reduced element by element', () => {
    const r = ce.box(['TrigReduce', ['List', ['Multiply', ['Sin', 'x'], ['Cos', 'x']], 3]]).evaluate();
    expect(r.toString()).toBe('[1/2 * sin(2x),3]');
  });
  test('an equation is reduced on both sides', () => {
    const r = ce.box(['TrigReduce', ['Equal', ['Multiply', ['Sin', 'x'], ['Cos', 'x']], 3]]).evaluate();
    expect(r.toString()).toBe('1/2 * sin(2x) == 3');
  });
  test('an absent operand is refused, as under TrigExpand', () => {
    const refused = 'Error(ErrorCode("incompatible-type", "value", "missing"), "Missing")';
    expect(ce.box(['TrigReduce', 'Missing']).evaluate().toString()).toBe(refused);
    expect(ce.box(['TrigExpand', 'Missing']).evaluate().toString()).toBe(refused);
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
      '-1/2i * e^(2i * x) + 1/2i * e^(-2i * x)'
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
    expect(
      ce
        .box(['Integrate', ['TrigToExp', ['Sin', 'x']], 'x'])
        .evaluate()
        .toString()
    ).toBe('-1/2 * e^(i * x) - 1/2 * e^(-i * x)');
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
    ).toBe('-1/2i * e^(i * x) + 1/2i * e^(-i * x)');
  });
});
