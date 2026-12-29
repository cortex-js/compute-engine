import { ComputeEngine } from '../../../src/compute-engine';
import { engine as ce, exprToString } from '../../utils';
import { operator } from '../../../src/math-json/utils';
import type { MathJsonExpression } from '../../../src/math-json/types.ts';
import { latexForm } from '../../latex-function-form';

function parse(s: string) {
  const expr = ce.parse(s);
  return expr.toLatex() + '\n' + expr.toString() + '\n' + exprToString(expr);
}

/** Integrals with no limits specified */
describe('INDEFINITE INTEGRAL', () => {
  test('No index', () => {
    expect(parse('\\int\\sin x + 1 = 2')).toMatchSnapshot();
  });

  test('Index with d', () => {
    expect(parse('\\int\\sin x \\operatorname{d} x+1 = 2')).toMatchSnapshot();
  });

  test('Index with mathrm', () => {
    expect(parse('\\int\\sin x \\mathrm{d}x+1 = 2')).toMatchSnapshot();
  });

  test('Index with operatorname', () => {
    expect(parse('\\int\\sin x \\operatorname{d}x+1 = 2')).toMatchSnapshot();
  });

  test('Index \\alpha', () => {
    expect(parse('\\int\\alpha d\\alpha+1 = 2')).toMatchSnapshot();
  });

  test('Spacing commands', () => {
    expect(parse('\\int\\!\\sin x \\,\\mathrm{d}x+1 = 2')).toMatchSnapshot();
  });

  test('Index in addition', () =>
    expect(parse('\\int3x+kxdx = 2')).toMatchSnapshot());

  // A sum integrand with no differential anywhere parsed to
  // `Add(Integrate(Add(), Nothing), Sin(x), 1)`: the `Add` branch of
  // `parseIntegral()` tested the `indexes` array for truth instead of for its
  // length, so every term was moved out of the integral (found 2026-10-20).
  test('Sum integrand with no differential keeps every term', () => {
    // An integral with no differential carries `Nothing` as its variable.
    expect(ce.parse('\\int\\sin x + 1', { form: 'raw' }).json).toEqual([
      'Integrate',
      ['Add', ['Sin', 'x'], 1],
      'Nothing',
    ]);
    expect(ce.parse('\\int x^2 + 1', { form: 'raw' }).json).toEqual([
      'Integrate',
      ['Add', ['Power', 'x', 2], 1],
      'Nothing',
    ]);
  });

  // The term that holds `dx` and the terms before it are the integrand; the
  // terms after it are added to or subtracted from the integral, with their
  // sign. A term that is only the differential (`(dx)`) is removed. Each
  // input has its differential inside a term (a fraction or parentheses), so
  // the body does not stop at a top-level differential and the sum is split
  // by `splitSumAtDifferential()`. Each row is: the LaTeX, the raw MathJSON,
  // the canonical MathJSON.
  const integrandSplit: [string, unknown, unknown][] = [
    [
      '\\int 3x + \\frac{x\\,dx}{2} + 1',
      [
        'Add',
        [
          'Integrate',
          [
            'Add',
            ['InvisibleOperator', 3, 'x'],
            ['Divide', ['InvisibleOperator', 'x', ['HorizontalSpacing', 3]], 2],
          ],
          'x',
        ],
        1,
      ],
      [
        'Add',
        [
          'Integrate',
          [
            'Function',
            [
              'Block',
              [
                'Add',
                ['Multiply', 3, 'x'],
                ['Multiply', ['Rational', 1, 2], 'x'],
              ],
            ],
            'x',
          ],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ],
        1,
      ],
    ],
    [
      '\\int \\frac{x\\,dx}{2} - 1',
      [
        'Subtract',
        [
          'Integrate',
          ['Divide', ['InvisibleOperator', 'x', ['HorizontalSpacing', 3]], 2],
          'x',
        ],
        1,
      ],
      [
        'Add',
        [
          'Integrate',
          ['Function', ['Block', ['Multiply', ['Rational', 1, 2], 'x']], 'x'],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ],
        -1,
      ],
    ],
    [
      '\\int\\frac{dx}{x}-1',
      ['Subtract', ['Integrate', ['Divide', 1, 'x'], 'x'], 1],
      [
        'Add',
        [
          'Integrate',
          ['Function', ['Block', ['Divide', 1, 'x']], 'x'],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ],
        -1,
      ],
    ],
    [
      '\\int x - \\frac{x\\,dx}{2}',
      [
        'Integrate',
        [
          'Subtract',
          'x',
          ['Divide', ['InvisibleOperator', 'x', ['HorizontalSpacing', 3]], 2],
        ],
        'x',
      ],
      [
        'Integrate',
        [
          'Function',
          ['Block', ['Add', 'x', ['Multiply', ['Rational', -1, 2], 'x']]],
          'x',
        ],
        ['Limits', 'x', 'Nothing', 'Nothing'],
      ],
    ],
    [
      '\\int 1-\\frac{dx}{x}',
      ['Integrate', ['Subtract', 1, ['Divide', 1, 'x']], 'x'],
      [
        'Integrate',
        ['Function', ['Block', ['Add', ['Divide', -1, 'x'], 1]], 'x'],
        ['Limits', 'x', 'Nothing', 'Nothing'],
      ],
    ],
    [
      '\\int a - \\frac{dx}{x} - 1',
      [
        'Subtract',
        ['Integrate', ['Subtract', 'a', ['Divide', 1, 'x']], 'x'],
        1,
      ],
      [
        'Add',
        [
          'Integrate',
          ['Function', ['Block', ['Add', 'a', ['Divide', -1, 'x']]], 'x'],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ],
        -1,
      ],
    ],
    [
      '\\int\\frac{dx}{x}+1',
      ['Add', ['Integrate', ['Divide', 1, 'x'], 'x'], 1],
      [
        'Add',
        [
          'Integrate',
          ['Function', ['Block', ['Divide', 1, 'x']], 'x'],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ],
        1,
      ],
    ],
    [
      '\\int (\\sin x\\,dx) + 1',
      [
        'Add',
        [
          'Integrate',
          [
            'Delimiter',
            ['Sin', ['InvisibleOperator', 'x', ['HorizontalSpacing', 3]]],
          ],
          'x',
        ],
        1,
      ],
      [
        'Add',
        [
          'Integrate',
          ['Function', ['Block', ['Sin', 'x']], 'x'],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ],
        1,
      ],
    ],
    [
      '\\int (x dx) - 1',
      [
        'Subtract',
        ['Integrate', ['Delimiter', 'x'], 'x'],
        1,
      ],
      [
        'Add',
        ['Integrate', 'x', ['Limits', 'x', 'Nothing', 'Nothing']],
        -1,
      ],
    ],
    [
      '\\int (a+b) + \\frac{x\\,dx}{2} + 1',
      [
        'Add',
        [
          'Integrate',
          [
            'Add',
            ['Delimiter', ['Add', 'a', 'b']],
            ['Divide', ['InvisibleOperator', 'x', ['HorizontalSpacing', 3]], 2],
          ],
          'x',
        ],
        1,
      ],
      [
        'Add',
        [
          'Integrate',
          [
            'Function',
            ['Block', ['Add', 'a', 'b', ['Multiply', ['Rational', 1, 2], 'x']]],
            'x',
          ],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ],
        1,
      ],
    ],
    [
      '\\int 3x + (dx) + 1',
      ['Add', ['Integrate', ['InvisibleOperator', 3, 'x'], 'x'], 1],
      [
        'Add',
        [
          'Integrate',
          ['Function', ['Block', ['Multiply', 3, 'x']], 'x'],
          ['Limits', 'x', 'Nothing', 'Nothing'],
        ],
        1,
      ],
    ],
    [
      '\\int x + (dx)',
      ['Integrate', 'x', 'x'],
      ['Integrate', 'x', ['Limits', 'x', 'Nothing', 'Nothing']],
    ],
  ];

  test.each(integrandSplit)(
    'A differential inside a term of a sum ends the integrand there: %s',
    (latex, raw, canonical) => {
      expect(ce.parse(latex, { form: 'raw' }).json).toEqual(latexForm(raw));
      const json = ce.parse(latex).json;
      expect(json).toEqual(latexForm(canonical, 'canonical'));
      expect(JSON.stringify(json)).not.toMatch(/"(Error|Tuple)"/);
    }
  );

  test('Index in negate', () =>
    expect(parse('\\int-xdx = 2')).toMatchSnapshot());

  test('Index inside delimiter', () =>
    expect(parse('\\int(3x+x^2dx) = 2')).toMatchSnapshot());

  test('Index after delimiter', () =>
    expect(parse('\\int(3x+x^2)dx = 2')).toMatchSnapshot());

  test('Index after implicit trig argument', () =>
    expect(parse('\\int\\sin x dx = 2')).toMatchSnapshot());

  test('Index in numerator', () =>
    expect(parse('\\int\\frac{3xdx}{5} = 2')).toMatchSnapshot());

  test('Index in numerator with mathrm', () =>
    expect(parse('\\int\\frac{3x\\mathrm{d}x}{5} = 2')).toMatchSnapshot());

  test('Index with \\differentialD', () =>
    expect(parse('\\int\\sin x \\differentialD x + 1 = 2')).toMatchSnapshot());

  test('Non-standard typesetting (\\cdot)', () =>
    expect(parse('\\int f(t) \\cdot dt')).toMatchSnapshot());

  test('INVALID index in denominator', () =>
    // A differential in the denominator is an error (CE-305.5)
    expect(parse('\\int\\frac{3x}{5dx} = 2')).toMatchSnapshot());
});

/** Integral with limits */
describe('DEFINITE INTEGRAL', () => {
  test('Lower and upper bounds', () => {
    expect(parse('\\int_0^1\\sin x dx')).toMatchSnapshot();
  });

  test('Lower and upper bounds with \\limits', () => {
    expect(parse('\\int\\limits_0^1\\sin x dx')).toMatchSnapshot();
  });

  test('Lower bound only (malformed)', () => {
    expect(parse('\\int_0\\sin x dx')).toMatchSnapshot();
  });

  test('Upper bound only (malformed)', () => {
    expect(parse('\\int^1\\sin x dx')).toMatchSnapshot();
  });

  test('Symbolic lower bound (regions)', () => {
    expect(parse('\\int_G\\sin x dx')).toMatchSnapshot();
  });

  test('Lower and upper bounds with no index', () => {
    expect(parse('\\int_0^1\\sin x')).toMatchSnapshot();
  });
});

describe('MULTIPLE INTEGRALS', () => {
  test('Double integral', () => {
    expect(parse('\\int_1^2\\int_0^1 x^2+y^2 dx dy')).toMatchSnapshot();
  });

  test('Double integral with repeated index', () => {
    expect(parse('\\int_1^2\\int_0^1 x^2 dx dx')).toMatchSnapshot();
  });

  test('Triple integral', () => {
    expect(
      parse('\\int_1^2\\int_0^1\\int_3^4 x^2+y^2+z^2 dx dy dz')
    ).toMatchSnapshot();
  });

  test('Triple integral with \\limits and spacing', () => {
    expect(
      parse(
        '\\int\\limits_1^2\\int\\limits_0^1\\int\\limits_3^4 \\!x^2+y^2+z^2 \\,\\mathrm{d}x \\mathrm{d}y \\mathrm{d}z'
      )
    ).toMatchSnapshot();
  });
});

// The first limit of `Integrate` is the outermost integral (the evaluation
// uses this order). In LaTeX the differentials are written innermost first,
// so the variable of the last differential is the first limit.
describe('ORDER OF THE LIMITS OF A MULTIPLE INTEGRAL', () => {
  const limitVariables = (latex: string) =>
    ce
      .parse(latex)
      .ops!.slice(1)
      .map((limit) => limit.op1.symbol);

  test('\\iint: the last differential is the first limit', () => {
    expect(limitVariables('\\iint xy\\,dx\\,dy')).toEqual(['y', 'x']);
  });

  test('\\iiint: the last differential is the first limit', () => {
    expect(limitVariables('\\iiint xyz\\,dx\\,dy\\,dz')).toEqual([
      'z',
      'y',
      'x',
    ]);
  });

  test('\\oiint: the last differential is the first limit', () => {
    expect(limitVariables('\\oiint f\\,dx\\,dy')).toEqual(['y', 'x']);
  });

  test('differentials inside a group give the same order', () => {
    expect(limitVariables('\\iint_0^1 (xydxdy)')).toEqual(['y', 'x']);
    expect(limitVariables('\\iint \\sin(xydxdy)')).toEqual(['y', 'x']);
    expect(limitVariables('\\iint \\frac{dxdy}{x}')).toEqual(['y', 'x']);
    expect(ce.parse('\\iint_0^1 (xydxdy)').evaluate().toString()).toBe(
      '1/4 * x^2'
    );
  });

  test('the plain-text form names the variables of the limits', () => {
    // The parameters of the integrand are in another order than the limits
    const expr = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'x', 'y'], 'x', 'y'],
      ['Limits', 'y', 0, 1],
      ['Limits', 'x', 0, 3],
    ]);
    expect(expr.toString()).toBe('int_(0)^(1)_(0)^(3)(x * y dx  dy)');
    // A non-canonical integral whose limits are bare variables
    const raw = ce.box(
      ['Integrate', ['Function', ['Multiply', 'x', 'y'], 'x', 'y'], 'y', 'x'],
      { form: 'raw' }
    );
    expect(raw.toString()).toBe('int(x * y dx  dy)');
  });

  test('the bounds of the sign go with the first limit', () => {
    const expr = ce.parse('\\iint_0^1 xy\\,dx\\,dy');
    expect(expr.op2.json).toEqual(['Limits', 'y', 0, 1]);
    expect(expr.op3.json).toEqual(['Limits', 'x', 'Nothing', 'Nothing']);
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
  });

  test('\\iint round-trips with the same order', () => {
    const expr = ce.parse('\\iint xy\\,dx\\,dy');
    expect(expr.latex).toMatchInlineSnapshot(
      `\\iint\\!xy\\, \\differentialD x \\differentialD y`
    );
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
  });

  // With a bound of the inner integral that uses the variable of the outer
  // integral, a change of order changes the value.
  test('a flat integral serializes with its first limit as the first sign', () => {
    const expr = ce.box([
      'Integrate',
      ['Multiply', 'x', 'y'],
      ['Limits', 'y', 0, 1],
      ['Limits', 'x', 0, ['Multiply', 2, 'y']],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(
      `\\int_{0}^{1}\\int_{0}^{2y}\\!xy\\, \\differentialD x \\differentialD y`
    );
    // The plain-text form also writes the differentials innermost first
    expect(expr.toString()).toBe('int_(0)^(1)_(0)^(2y)(x * y dx  dy)');
    expect(expr.evaluate().toString()).toBe('1/2');
    expect(ce.parse(expr.latex).evaluate().toString()).toBe('1/2');
  });

  test('the plain-text form of an integral with no limit names the parameters of its integrand', () => {
    // The plain-text form writes a differential for each parameter,
    // innermost (the last parameter) first, as it does for limits without a
    // variable.
    expect(
      ce.box(['Integrate', ['Function', ['Square', 'x'], 'x']]).toString()
    ).toBe('int(x^2 dx)');
    expect(
      ce
        .box(['Integrate', ['Function', ['Multiply', 'x', 'y'], 'x', 'y']])
        .toString()
    ).toBe('int(x * y dy  dx)');
  });

  test('the LaTeX of an integral with no limit names the parameters of its integrand', () => {
    // One integral sign and one differential for each parameter, innermost
    // (the last parameter) first, so that a parse of the LaTeX gets the
    // variables back.
    const single = ce.box(['Integrate', ['Function', ['Square', 'x'], 'x']]);
    expect(single.latex).toMatchInlineSnapshot(
      `\\int\\!x^2\\, \\differentialD x`
    );
    expect(JSON.stringify(ce.parse(single.latex).json)).toBe(
      '["Apply",["Integrate",["Function",["Block",["Power","x",2]],"x"]],"x"]'
    );

    const double = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'x', 'y'], 'x', 'y'],
    ]);
    expect(double.latex).toMatchInlineSnapshot(
      `\\iint\\!xy\\, \\differentialD y \\differentialD x`
    );
    expect(JSON.stringify(ce.parse(double.latex).json)).toBe(
      '["Integrate",["Function",["Block",["Multiply","x","y"]],"x","y"],["Limits","x","Nothing","Nothing"],["Limits","y","Nothing","Nothing"]]'
    );

    // A function name as integrand has no parameter: one sign and no
    // differential.
    expect(ce.box(['Integrate', 'Sin']).latex).toMatchInlineSnapshot(
      `\\int\\!\\sin`
    );
  });

  test('a flat integral with an outer bound that uses the inner variable', () => {
    const expr = ce.box([
      'Integrate',
      ['Multiply', 'x', 'y'],
      ['Limits', 'x', 0, ['Multiply', 2, 'y']],
      ['Limits', 'y', 0, 1],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(
      `\\int_{0}^{2y}\\int_{0}^{1}\\!xy\\, \\differentialD y \\differentialD x`
    );
    expect(expr.evaluate().toString()).toBe('y^2');
    expect(ce.parse(expr.latex).evaluate().toString()).toBe('y^2');
  });

  test('\\iint_0^1: the bounds are those of the outer integral', () => {
    // `\iint` carries one set of bounds, which go with the outer integral
    // over `y`; the inner integral over `x` has no bounds. With the other
    // order the value would be `1/4 * y^2`.
    expect(
      ce.parse('\\iint_0^1 xy\\,dx\\,dy').evaluate().toString()
    ).toBe('1/4 * x^2');
  });
});

// The differentials can be in the numerator of a fraction, with a space
// between them (`\frac{dx\,dy}{xy}`). With one sign per integral, the inner
// integral takes the first differential and the enclosing integrals take the
// others, as for differentials after the integrand.
describe('DIFFERENTIALS IN THE NUMERATOR OF A MULTIPLE INTEGRAL', () => {
  const raw = (latex: string) => ce.parse(latex, { canonical: false }).json;

  test('a space between the differentials does not stop the search', () => {
    expect(raw('\\iint \\frac{dx\\,dy}{xy}')).toEqual([
      'Integrate',
      ['Divide', 1, ['InvisibleOperator', 'x', 'y']],
      'y',
      'x',
    ]);
    expect(
      ce.parse('\\iint \\frac{dx\\,dy}{xy}').evaluate().toString()
    ).toBe('ln(|x|) * ln(|y|)');
    // A space after the last differential, or before the first one
    expect(raw('\\int_1^2 \\frac{dx\\,}{x}')).toEqual(
      latexForm(['Integrate', ['Divide', 1, 'x'], ['Tuple', 'x', 1, 2]])
    );
    // A space after the fraction that holds the differential
    expect(raw('\\int_1^2 \\frac{dx}{x}\\,')).toEqual(
      raw('\\int_1^2 \\frac{dx\\,}{x}')
    );
    expect(raw('\\iint (x\\,dx\\,dy)')).toEqual([
      'Integrate',
      ['Delimiter', ['InvisibleOperator', 'x', ['HorizontalSpacing', 3]]],
      'y',
      'x',
    ]);
    expect(
      ce.parse('\\iint (x\\,dx\\,dy)').evaluate().toString()
    ).toBe('1/2 * y * x^2');
  });

  test('consecutive signs: each sign takes one differential', () => {
    expect(raw('\\int_1^2\\int_3^4 \\frac{dx\\,dy}{xy}')).toEqual(
      latexForm([
        'Integrate',
        [
          'Integrate',
          ['Divide', 1, ['InvisibleOperator', 'x', 'y']],
          ['Tuple', 'x', 3, 4],
        ],
        ['Tuple', 'y', 1, 2],
      ])
    );
    // The same without a space between the differentials
    expect(raw('\\int_1^2\\int_3^4 \\frac{dxdy}{xy}')).toEqual(
      raw('\\int_1^2\\int_3^4 \\frac{dx\\,dy}{xy}')
    );
    expect(
      ce.parse('\\int_1^2\\int_1^2 \\frac{dx\\,dy}{xy}').evaluate().toString()
    ).toBe('ln(2)^2');
    // The bounds of each sign go with its own variable: x from 3 to 4, y
    // from 1 to 2
    expect(
      ce
        .parse('\\int_1^2\\int_3^4 \\frac{dx\\,dy}{x^2y}')
        .evaluate()
        .toString()
    ).toBe('1/12 * ln(2)');
  });

  test('three signs and a factor before the fraction', () => {
    expect(
      ce
        .parse('\\int_0^1\\int_0^2\\int_0^3 x\\frac{dx\\,dy\\,dz}{1}')
        .evaluate()
        .toString()
    ).toBe('9');
    expect(
      ce
        .parse('\\int_0^1\\int_0^2 2\\frac{dx\\,dy}{x+1}')
        .evaluate()
        .toString()
    ).toBe('2ln(3)');
  });

  test('a single sign keeps all the differentials of its integrand', () => {
    expect(raw('\\int \\frac{dx\\,dy}{xy}')).toEqual(
      raw('\\iint \\frac{dx\\,dy}{xy}')
    );
    // With a term after the integrand, the term is outside the integral
    expect(raw('\\int_3^4 \\frac{dx\\,dy}{xy} + 1')).toEqual([
      'Add',
      [
        'Integrate',
        ['Divide', 1, ['InvisibleOperator', 'x', 'y']],
        ['Tuple', 'y', 3, 4],
        'x',
      ],
      1,
    ]);
  });

  // A term after the inner integrand, or a factor or a negation before the
  // inner integral, gives the same parse as the differentials written after
  // the integrand: the terms after the integrand are outside both integrals.
  test('terms after the integrand are outside the integrals (CE-1046)', () => {
    const same = (fraction: string, tokens: string) =>
      expect(raw(fraction)).toEqual(raw(tokens));
    same(
      '\\int_1^2\\int_3^4 \\frac{dx\\,dy}{xy} + 1',
      '\\int_1^2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy + 1'
    );
    same(
      '\\int_1^2\\int_3^4 \\frac{dx\\,dy}{xy} - 1',
      '\\int_1^2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy - 1'
    );
    // A term before the fraction stays in the integrand
    same(
      '\\int_1^2\\int_3^4 5 - \\frac{dx\\,dy}{xy} + 1',
      '\\int_1^2\\int_3^4 5 - \\frac{1}{xy}\\,dx\\,dy + 1'
    );
    same(
      '\\int_0^1\\int_1^2\\int_3^4 \\frac{dx\\,dy\\,dz}{xy} + 1',
      '\\int_0^1\\int_1^2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy\\,dz + 1'
    );
    expect(
      ce
        .parse('\\int_1^2\\int_3^4 \\frac{dx\\,dy}{xy} + 1')
        .evaluate()
        .toString()
    ).toBe('1 + 2ln(2)^2 - ln(2) * ln(3)');
  });

  test('a factor or a negation before the inner integral (CE-1046)', () => {
    const same = (fraction: string, tokens: string) =>
      expect(raw(fraction)).toEqual(raw(tokens));
    same(
      '\\int_1^2 2\\int_3^4 \\frac{dx\\,dy}{xy}',
      '\\int_1^2 2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy'
    );
    same(
      '\\int_1^2 2\\cdot\\int_3^4 \\frac{dx\\,dy}{xy}',
      '\\int_1^2 2\\cdot\\int_3^4 \\frac{1}{xy}\\,dx\\,dy'
    );
    same(
      '\\int_1^2 2\\int_3^4 \\frac{dx\\,dy}{xy} + 1',
      '\\int_1^2 2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy + 1'
    );
    same(
      '\\int_1^2 -\\int_3^4 \\frac{dx\\,dy}{xy}',
      '\\int_1^2 -\\int_3^4 \\frac{1}{xy}\\,dx\\,dy'
    );
    same(
      '\\int_1^2 -\\int_3^4 \\frac{dx\\,dy}{xy} + 1',
      '\\int_1^2 -\\int_3^4 \\frac{1}{xy}\\,dx\\,dy + 1'
    );
    // A factor before each of the three signs, and a term after
    same(
      '\\int_0^1 3\\int_1^2 2\\int_3^4 \\frac{dx\\,dy\\,dz}{xy} - 1',
      '\\int_0^1 3\\int_1^2 2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy\\,dz - 1'
    );
    expect(
      ce.parse('\\int_1^2 2\\int_3^4 \\frac{dx\\,dy}{xy}').evaluate().toString()
    ).toBe('-2ln(2) * ln(3) + 4ln(2)^2');
  });

  // The inner integral is the last term of the body of the outer integral.
  // The outer integral takes `dy`, and the terms before the inner integral
  // are in its integrand.
  test('a term before the inner integral (CE-1124)', () => {
    const same = (fraction: string, tokens: string) =>
      expect(raw(fraction)).toEqual(raw(tokens));
    expect(raw('\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy}{xy}')).toEqual(
      latexForm([
        'Integrate',
        [
          'Add',
          1,
          [
            'Integrate',
            ['Divide', 1, ['InvisibleOperator', 'x', 'y']],
            ['Tuple', 'x', 3, 4],
          ],
        ],
        ['Tuple', 'y', 1, 2],
      ])
    );
    same(
      '\\int_1^2 1-\\int_3^4 \\frac{dx\\,dy}{xy}',
      '\\int_1^2 1-\\int_3^4 \\frac{1}{xy}\\,dx\\,dy'
    );
    // Several terms, and a factor or a negation before the inner integral
    same(
      '\\int_1^2 1+2-\\int_3^4 \\frac{dx\\,dy}{xy}',
      '\\int_1^2 1+2-\\int_3^4 \\frac{1}{xy}\\,dx\\,dy'
    );
    same(
      '\\int_1^2 1-2+\\int_3^4 \\frac{dx\\,dy}{xy}',
      '\\int_1^2 1-2+\\int_3^4 \\frac{1}{xy}\\,dx\\,dy'
    );
    same(
      '\\int_1^2 1-2\\int_3^4 \\frac{dx\\,dy}{xy}',
      '\\int_1^2 1-2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy'
    );
    same(
      '\\int_1^2 1+-\\int_3^4 \\frac{dx\\,dy}{xy}',
      '\\int_1^2 1+-\\int_3^4 \\frac{1}{xy}\\,dx\\,dy'
    );
    // Three signs, with a term before the second and the third
    same(
      '\\int_0^1 7-\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy\\,dz}{xyz}',
      '\\int_0^1 7-\\int_1^2 1+\\int_3^4 \\frac{1}{xyz}\\,dx\\,dy\\,dz'
    );
    expect(
      ce.parse('\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy}{xy}').evaluate().toString()
    ).toBe('1 + 2ln(2)^2 - ln(2) * ln(3)');
    expect(
      ce.parse('\\int_1^2 1-\\int_3^4 \\frac{dx\\,dy}{xy}').evaluate().toString()
    ).toBe('1 - 2ln(2)^2 + ln(2) * ln(3)');
  });

  // The terms after the inner integrand are outside both integrals, with the
  // sign they are written with, also when the inner integral is subtracted.
  test('terms before and after the inner integral (CE-1124)', () => {
    const same = (fraction: string, tokens: string) =>
      expect(raw(fraction)).toEqual(raw(tokens));
    expect(raw('\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy}{xy} + 5')).toEqual(
      latexForm([
        'Add',
        [
          'Integrate',
          [
            'Add',
            1,
            [
              'Integrate',
              ['Divide', 1, ['InvisibleOperator', 'x', 'y']],
              ['Tuple', 'x', 3, 4],
            ],
          ],
          ['Tuple', 'y', 1, 2],
        ],
        5,
      ])
    );
    same(
      '\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy}{xy} - 5',
      '\\int_1^2 1+\\int_3^4 \\frac{1}{xy}\\,dx\\,dy - 5'
    );
    same(
      '\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy}{xy} - 5 + z',
      '\\int_1^2 1+\\int_3^4 \\frac{1}{xy}\\,dx\\,dy - 5 + z'
    );
    same(
      '\\int_1^2 1+2+\\int_3^4 \\frac{dx\\,dy}{xy} + 5 + z',
      '\\int_1^2 1+2+\\int_3^4 \\frac{1}{xy}\\,dx\\,dy + 5 + z'
    );
    same(
      '\\int_1^2 1-\\int_3^4 \\frac{dx\\,dy}{xy} + 5',
      '\\int_1^2 1-\\int_3^4 \\frac{1}{xy}\\,dx\\,dy + 5'
    );
    same(
      '\\int_1^2 y-\\int_3^4 \\frac{dx\\,dy}{xy} - 5 + z',
      '\\int_1^2 y-\\int_3^4 \\frac{1}{xy}\\,dx\\,dy - 5 + z'
    );
    same(
      '\\int_1^2 1+2\\int_3^4 \\frac{dx\\,dy}{xy} + 5',
      '\\int_1^2 1+2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy + 5'
    );
    same(
      '\\int_0^1 7+\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy\\,dz}{xyz} + 5',
      '\\int_0^1 7+\\int_1^2 1+\\int_3^4 \\frac{1}{xyz}\\,dx\\,dy\\,dz + 5'
    );
    // The term after the inner integrand is an integral with two
    // differentials: the outer integral takes the `dy` of the first one.
    same(
      '\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy}{xy} + \\int_5^6 \\frac{du\\,dv}{uv}',
      '\\int_1^2 1+\\int_3^4 \\frac{1}{xy}\\,dx\\,dy + \\int_5^6 \\frac{du\\,dv}{uv}'
    );
    expect(
      ce
        .parse('\\int_1^2 1+\\int_3^4 \\frac{dx\\,dy}{xy} + 5')
        .evaluate()
        .toString()
    ).toBe('6 + 2ln(2)^2 - ln(2) * ln(3)');
  });

  // The integral ends after the term that holds its differential, so a
  // factor or a minus sign before it does not apply to the terms after it.
  test('a factor or a sign before an integral with its differential in a fraction (CE-1160)', () => {
    const same = (fraction: string, tokens: string) =>
      expect(raw(fraction)).toEqual(raw(tokens));
    same(
      '2\\int_0^1 \\frac{dx}{1+x^2} + 1',
      '2\\int_0^1 \\frac{1}{1+x^2}\\,dx + 1'
    );
    same('-\\int_3^4 \\frac{dx}{x} + 5', '-\\int_3^4 \\frac{1}{x}\\,dx + 5');
    same('1-\\int_3^4 \\frac{dx}{x} + 5', '1-\\int_3^4 \\frac{1}{x}\\,dx + 5');
    same('1-\\int_3^4 \\frac{dx}{x} - 5', '1-\\int_3^4 \\frac{1}{x}\\,dx - 5');
    // A term before the term that holds the differential stays in the
    // integrand
    same(
      '2\\int_3^4 1 - \\frac{2dx}{x} + 5',
      '2\\int_3^4 1 - \\frac{2}{x}\\,dx + 5'
    );
    same(
      '2\\int_1^2\\int_3^4 \\frac{dx\\,dy}{xy} + 1',
      '2\\int_1^2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy + 1'
    );
    // A term before the differential that is joined by another operator
    same(
      '2\\int a \\oplus b + \\frac{dx}{x} + 1',
      '2\\int a \\oplus b + \\frac{1}{x}\\,dx + 1'
    );
    // A `d` that is not a differential, in a term before the differential
    same(
      '\\int 2\\frac{x}{d} + \\frac{dx}{x} + 1',
      '\\int 2\\frac{x}{d} + \\frac{1}{x}\\,dx + 1'
    );
    // The differential in the argument of a function
    same('2\\int \\sin\\frac{dx}{x} + 1', '2\\int \\sin\\frac{1}{x}\\,dx + 1');
    // Visual space before the sign after the integrand
    same('\\int \\frac{dx}{x}\\, - 1', '\\int \\frac{1}{x}\\,dx\\, - 1');
    same(
      '\\int_1^2\\int_3^4 \\frac{dx\\,dy}{xy}\\quad + 1',
      '\\int_1^2\\int_3^4 \\frac{1}{xy}\\,dx\\,dy\\quad + 1'
    );
    expect(ce.parse('\\int_3^4 \\frac{dx}{x}\\, - 1').json).toEqual(
      ce.parse('\\int_3^4 \\frac{1}{x}\\,dx - 1').json
    );
    // A Unicode variable, and a variable in braces
    same('2\\int_1^2 \\frac{dθ}{θ} + 1', '2\\int_1^2 \\frac{1}{θ}\\,dθ + 1');
    same('2\\int_1^2 \\frac{d{x}}{x} + 1', '2\\int_1^2 \\frac{1}{x}\\,dx + 1');
    // A double integral with one differential in the fraction keeps the
    // differential written after the integrand
    expect(operator(raw('\\iint \\frac{dx}{x} + 1\\,dy'))).toBe('Apply');
    // A `d` in a word or in a Leibniz derivative is not a differential
    same(
      '\\int \\mathrm{grad}\\,f + \\frac{dx}{x} + 1',
      '\\int \\mathrm{grad}\\,f + \\frac{1}{x}\\,dx + 1'
    );
    expect(
      ce.parse('2\\int_0^1 \\frac{dx}{1+x^2} + 1').evaluate().toString()
    ).toBe('1 + 1/2 * pi');
    expect(
      ce.parse('-\\int_3^4 \\frac{dx}{x} + 5').evaluate().toString()
    ).toBe('5 - 2ln(2) + ln(3)');
    expect(
      ce.parse('1-\\int_3^4 \\frac{dx}{x} + 5').evaluate().toString()
    ).toBe('6 - 2ln(2) + ln(3)');
  });

  // A term with a `d` that is not a differential makes the body of an
  // integral be parsed again, without the inner integrals and at most twice,
  // so the time stays linear in the length of the input. Before, eight
  // nested integrals of this form took seconds.
  test('terms with a d that is not a differential, in nested integrals (CE-1160)', () => {
    const nested = (k: number): string =>
      k === 0
        ? 'x'
        : `\\int ${nested(k - 1)} + ${'\\frac{x}{dy} + '.repeat(3)}\\frac{dv_${k}}{x}`;
    const start = Date.now();
    const parsed = raw(nested(8));
    // A timing assertion fails on a loaded machine with no change to the
    // code, so it runs only under CE_PERF=1
    if (process.env.CE_PERF === '1')
      expect(Date.now() - start).toBeLessThan(2000);
    expect(operator(parsed)).toBe('Integrate');
    // With diagnostics, the inner integrals are not parsed again either: a
    // result used again records the diagnostics of its first reading
    const withDiagnostics = new ComputeEngine().parse(nested(8), {
      canonical: false,
      diagnostics: true,
    });
    expect(operator(withDiagnostics.json)).toBe('Integrate');
    // A span of zero tokens, from an integral command with no body, does not
    // stop the search for a differential
    expect(operator(raw('\\int{\\int}+1'))).toBe('Integrate');
  });

  // The parser does not keep a brace group, but the group ends the integrand:
  // the terms after the inner integrand that are inside the group stay in it.
  test('a brace group around an inner integral and a term after it (CE-1160)', () => {
    const inner = [
      'Integrate',
      ['Divide', 1, ['InvisibleOperator', 'x', 'y']],
      ['Tuple', 'x', 3, 4],
    ];
    expect(raw('\\int_1^2 1-{\\int_3^4 \\frac{dx\\,dy}{xy} + 5}')).toEqual(
      latexForm([
        'Integrate',
        ['Subtract', 1, ['Add', inner, 5]],
        ['Tuple', 'y', 1, 2],
      ])
    );
    expect(raw('\\int_1^2 2{\\int_3^4 \\frac{dx\\,dy}{xy} + 5}')).toEqual(
      latexForm([
        'Integrate',
        ['InvisibleOperator', 2, ['Add', inner, 5]],
        ['Tuple', 'y', 1, 2],
      ])
    );
    expect(raw('\\int_1^2 -{\\int_3^4 \\frac{dx\\,dy}{xy} + 5}')).toEqual(
      latexForm([
        'Integrate',
        ['Negate', ['Add', inner, 5]],
        ['Tuple', 'y', 1, 2],
      ])
    );
    // A brace group around the inner integrand and a term after it: the
    // term is outside both integrals, also when the inner integral follows
    // another term
    expect(raw('\\int_1^2 1+\\int_3^4 {\\frac{dx\\,dy}{xy} + 5}')).toEqual(
      latexForm([
        'Add',
        ['Integrate', ['Add', 1, inner], ['Tuple', 'y', 1, 2]],
        5,
      ])
    );
  });

  test('an integral with its own differential takes none from a later term (CE-1124)', () => {
    // The first integral has `dy` in its first term and ends before the `+`.
    // The second integral keeps both of its differentials.
    expect(
      raw('\\int_1^2 \\frac{dy}{y} + \\int_3^4 \\frac{dx\\,dz}{xz}')
    ).toEqual(
      latexForm([
        'Add',
        ['Integrate', ['Divide', 1, 'y'], ['Tuple', 'y', 1, 2]],
        [
          'Integrate',
          ['Divide', 1, ['InvisibleOperator', 'x', 'z']],
          ['Tuple', 'z', 3, 4],
          'x',
        ],
      ])
    );
    // An inner integral with one differential gives none to the outer one
    expect(raw('\\int_1^2 1+\\int_3^4 \\frac{dx}{x}')).toEqual(
      raw('\\int_1^2 1+\\int_3^4 \\frac{1}{x}\\,dx')
    );
  });
});

// CE-2205. A big operator reads the product after it as its body. At the top
// level of the body of an integral, the body of the big operator ends before
// a differential that no other differential follows, and the integral reads
// it.
describe('THE DIFFERENTIAL OF AN INTEGRAL AFTER THE BODY OF A BIG OPERATOR', () => {
  const engine = new ComputeEngine();
  const raw = (latex: string) => engine.parse(latex, { form: 'raw' }).json;
  const value = (latex: string) => engine.parse(latex).evaluate().toString();
  const sumOfKX = [
    'Sum',
    ['InvisibleOperator', 'k', 'x'],
    ['Tuple', 'k', 1, 3],
  ];

  test('the integral of a sum written without parentheses', () => {
    const latex = '\\int_0^1 \\sum_{k=1}^{3} k x \\, dx';
    expect(raw(latex)).toEqual(
      latexForm(['Integrate', sumOfKX, ['Tuple', 'x', 0, 1]])
    );
    expect(value(latex)).toBe('3');
    expect(value(latex)).toBe(
      value('\\int_0^1 \\left(\\sum_{k=1}^{3} k x\\right) dx')
    );
    expect(value('\\int_0^1 \\sum_{k=1}^{3} \\sin(x) \\, dx')).toBe(
      '3 - 3cos(1)'
    );
    expect(value('\\int_0^1 \\prod_{k=1}^{2} x \\, dx')).toBe('1/3');
    expect(value('\\int \\sum_{k=1}^{3} x^k dx')).toBe(
      '1/4 * x^4 + 1/3 * x^3 + 1/2 * x^2'
    );
    expect(value('\\int_0^1 2\\sum_{k=1}^{3} k x \\, dx')).toBe('6');
    expect(value('\\int_0^1 -\\sum_{k=1}^{3} k x \\, dx')).toBe('-3');
    expect(value('\\int_0^1 x \\sum_{k=1}^{3} k \\, dx')).toBe('3');
    // After an operator, a term, a fraction and a function with no
    // parentheses, the sum is at the top level of the body
    expect(value('\\int_0^1 x \\times \\sum_{k=1}^{3} k \\, dx')).toBe('3');
    expect(value('\\int_0^1 1 - 2\\sum_{k=1}^{3} k x \\, dx')).toBe('-5');
    expect(value('\\int_0^1 \\frac{1}{2}\\sum_{k=1}^{3} k x \\, dx')).toBe('3/2');
    expect(value('\\int_0^1 \\cos x \\sum_{k=1}^{3} k \\, dx')).toBe(
      '1/6 * sin(6)'
    );
  });

  test('each spelling of the differential', () => {
    for (const differential of [
      'dx',
      'd x',
      '\\mathrm{d}x',
      '\\operatorname{d}x',
      '\\differentialD x',
      '\\cdot dx',
    ])
      expect(raw(`\\int_0^1 \\sum_{k=1}^{3} k x ${differential}`)).toEqual(
        latexForm(['Integrate', sumOfKX, ['Tuple', 'x', 0, 1]])
      );
  });

  test('the body of the big operator ends where the body of the integral ends', () => {
    // A division, the argument of a function, and a nested big operator
    expect(value('\\int_0^1 \\sum_{k=1}^{3} x^k/k \\, dx')).toBe('3/4');
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} \\sin k x \\, dx')).toEqual(
      latexForm([
        'Integrate',
        ['Sum', ['Sin', ['InvisibleOperator', 'k', 'x']], ['Tuple', 'k', 1, 3]],
        ['Tuple', 'x', 0, 1],
      ])
    );
    expect(
      raw('\\int_0^1 \\sum_{i=1}^{2}\\sum_{j=1}^{2} i j x \\, dx')
    ).toEqual(
      latexForm([
        'Integrate',
        [
          'Sum',
          ['Sum', ['InvisibleOperator', 'i', 'j', 'x'], ['Tuple', 'j', 1, 2]],
          ['Tuple', 'i', 1, 2],
        ],
        ['Tuple', 'x', 0, 1],
      ])
    );
    expect(value('\\int_0^1 \\sum_{i=1}^{2}\\sum_{j=1}^{2} i j x \\, dx')).toBe(
      '9/2'
    );
    expect(value('\\int_0^1 \\sin\\sum_{k=1}^{3} k x \\, dx')).toBe(
      '1/6 - 1/6 * cos(6)'
    );
  });

  test('the terms and the factors after the differential are outside the integral', () => {
    const integral = ['Integrate', sumOfKX, ['Tuple', 'x', 0, 1]];
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} k x \\, dx + 1')).toEqual(
      latexForm(['Add', integral, 1])
    );
    expect(
      raw('\\int_0^1 \\sum_{k=1}^{3} k x \\, dx + \\int_3^4 u\\,du')
    ).toEqual(
      latexForm(['Add', integral, ['Integrate', 'u', ['Tuple', 'u', 3, 4]]])
    );
    expect(
      value(
        '\\int_0^1 \\sum_{k=1}^{3} k x \\, dx - \\int_0^1 \\sum_{k=1}^{3} k y \\, dy'
      )
    ).toBe('0');
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} k x \\, dx = 3')).toEqual(
      latexForm(['Equal', integral, 3])
    );
    // As `\int_0^1 x\,dx \cdot 2` and `\int_0^1 x\,dx \int_0^1 y\,dy`
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} k x \\, dx \\cdot 2')).toEqual(
      latexForm(['Multiply', integral, 2])
    );
    expect(
      raw('\\int_0^1 \\sum_{k=1}^{3} k x \\, dx \\int_0^1 y\\,dy')
    ).toEqual(
      latexForm([
        'InvisibleOperator',
        integral,
        ['Integrate', 'y', ['Tuple', 'y', 0, 1]],
      ])
    );
  });

  test('one differential for each integral sign', () => {
    const sumOfKXY = [
      'Sum',
      ['InvisibleOperator', 'k', 'x', 'y'],
      ['Tuple', 'k', 1, 3],
    ];
    expect(
      raw('\\int_0^1\\int_0^1 \\sum_{k=1}^{3} k x y \\, dx \\, dy')
    ).toEqual(
      latexForm([
        'Integrate',
        ['Integrate', sumOfKXY, ['Tuple', 'x', 0, 1]],
        ['Tuple', 'y', 0, 1],
      ])
    );
    expect(
      value('\\int_0^1\\int_0^1 \\sum_{k=1}^{3} k x y \\, dx \\, dy')
    ).toBe('3/2');
    for (const differentials of [
      '\\, dx \\, dy',
      'dx dy',
      'dxdy',
      '\\,\\mathrm{d}x\\,\\mathrm{d}y',
    ])
      expect(raw(`\\iint \\sum_{k=1}^{3} k x y ${differentials}`)).toEqual([
        'Integrate',
        sumOfKXY,
        'y',
        'x',
      ]);
    // The inner integral is in the body of the sum, and takes `dx`
    expect(
      raw('\\int_0^1 \\sum_{k=1}^{3} \\int_0^1 k x y \\, dx \\, dy')
    ).toEqual(
      latexForm([
        'Integrate',
        [
          'Sum',
          [
            'Integrate',
            ['InvisibleOperator', 'k', 'x', 'y'],
            ['Tuple', 'x', 0, 1],
          ],
          ['Tuple', 'k', 1, 3],
        ],
        ['Tuple', 'y', 0, 1],
      ])
    );
    // One sign and two differentials: the sign takes the last one, and the
    // `d` of the first one is a symbol, as in `\int_1^2 \frac{dx}{x}\,dy`
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} k x \\, dx \\, dy')).toEqual(
      latexForm([
        'Integrate',
        [
          'Sum',
          ['InvisibleOperator', 'k', 'x', ['HorizontalSpacing', 3], 'd', 'x'],
          ['Tuple', 'k', 1, 3],
        ],
        ['Tuple', 'y', 0, 1],
      ])
    );
  });

  test('a coefficient named d in the body of the big operator', () => {
    // Only the last differential is the differential of the integral
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} d x^k \\, dx')).toEqual(
      latexForm([
        'Integrate',
        [
          'Sum',
          ['InvisibleOperator', 'd', ['Power', 'x', 'k']],
          ['Tuple', 'k', 1, 3],
        ],
        ['Tuple', 'x', 0, 1],
      ])
    );
    expect(value('\\int_0^1 \\sum_{k=1}^{3} d x^k \\, dx')).toBe('13/12 * d');
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} d k \\, dx')).toEqual(
      latexForm([
        'Integrate',
        ['Sum', ['InvisibleOperator', 'd', 'k'], ['Tuple', 'k', 1, 3]],
        ['Tuple', 'x', 0, 1],
      ])
    );
    // The differential of the integral follows in a later term
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} c d x_k + 1 \\, dx')).toEqual(
      latexForm([
        'Integrate',
        [
          'Add',
          [
            'Sum',
            ['InvisibleOperator', 'c', 'd', ['Subscript', 'x', 'k']],
            ['Tuple', 'k', 1, 3],
          ],
          1,
        ],
        ['Tuple', 'x', 0, 1],
      ])
    );
  });

  test('a sum in a group of the body keeps a d before a variable as a factor', () => {
    expect(raw('\\int_0^1 \\left(\\sum_{k=1}^{3} d x k\\right) dx')).toEqual(
      latexForm([
        'Integrate',
        [
          'Delimiter',
          ['Sum', ['InvisibleOperator', 'd', 'x', 'k'], ['Tuple', 'k', 1, 3]],
        ],
        ['Tuple', 'x', 0, 1],
      ])
    );
    // The `d k` of the sum in parentheses depends on its index: it stays
    // in the body of that sum when a later sum ends before `dx`
    expect(
      raw('\\int_0^1 (\\sum_{k=1}^{3} k d k) \\sum_{j=1}^{2} j x\\,dx')
    ).toEqual(
      latexForm([
        'Integrate',
        [
          'InvisibleOperator',
          [
            'Delimiter',
            ['Sum', ['InvisibleOperator', 'k', 'd', 'k'], ['Tuple', 'k', 1, 3]],
          ],
          ['Sum', ['InvisibleOperator', 'j', 'x'], ['Tuple', 'j', 1, 2]],
        ],
        ['Tuple', 'x', 0, 1],
      ])
    );
    expect(
      value('\\int_0^1 (\\sum_{k=1}^{3} k d k) \\sum_{j=1}^{2} j x\\,dx')
    ).toBe('21d');
    // Each spelling of a group: the differential of the integral is in a
    // fraction, so no differential follows the sum at the top level
    const sumOfKDK = [
      'Sum',
      ['InvisibleOperator', 'k', 'd', 'k'],
      ['Tuple', 'k', 1, 3],
    ];
    for (const [open, close, operator] of [
      ['(', ')', 'Delimiter'],
      ['\\lparen', '\\rparen', 'Delimiter'],
      ['\\left(', '\\right)', 'Delimiter'],
      ['|', '|', 'Abs'],
      ['\\lfloor', '\\rfloor', 'Floor'],
    ])
      expect(
        raw(`\\int_1^2 ${open}\\sum_{k=1}^{3} k d k${close} \\frac{dx}{x}`)
      ).toEqual(
        latexForm([
          'Integrate',
          ['Multiply', [operator, sumOfKDK], ['Divide', 1, 'x']],
          ['Tuple', 'x', 1, 2],
        ])
      );
    // A cell of a matrix: the body of the sum holds `d x_k`
    expect(
      JSON.stringify(
        raw(
          '\\int_0^1 \\begin{pmatrix} \\sum_{k=1}^{3} c\\,d x_k \\\\ 1\\end{pmatrix} dx'
        )
      )
    ).toContain(
      JSON.stringify([
        'Sum',
        [
          'InvisibleOperator',
          'c',
          ['HorizontalSpacing', 3],
          'd',
          ['Subscript', 'x', 'k'],
        ],
        ['Tuple', 'k', 1, 3],
      ])
    );
    // An integral in parentheses takes one differential: the enclosing
    // integral reads none inside the parentheses
    expect(
      raw('\\int_0^1 (\\int_0^1 \\sum_{k=1}^{3} k d k\\,dx)\\,dy')
    ).toEqual(
      latexForm([
        'Integrate',
        ['Delimiter', ['Integrate', sumOfKDK, ['Tuple', 'x', 0, 1]]],
        ['Tuple', 'y', 0, 1],
      ])
    );
    // In an exponent, and in the argument of a function in parentheses, of
    // an integral with no differential of its own, the `d x` at the end of
    // the body of the sum is an error (CE-2262)
    const kTimesError = [
      'Sum',
      ['InvisibleOperator', 'k', ['Error', "'unexpected-differential'"]],
      ['Tuple', 'k', 1, 3],
    ];
    expect(raw('\\int_0^1 y^{\\sum_{k=1}^{3} k d x}')).toEqual([
      'Integrate',
      ['Power', 'y', kTimesError],
      ['Tuple', 'Nothing', 0, 1],
    ]);
    expect(raw('\\int_0^1 f(\\sum_{k=1}^{3} k d x)')).toEqual([
      'Integrate',
      ['InvisibleOperator', 'f', ['Delimiter', kTimesError]],
      ['Tuple', 'Nothing', 0, 1],
    ]);
  });

  // CE-2262
  test('a sum with no body before the differential keeps it, as an error', () => {
    expect(raw('\\int_0^1 \\sum_{k=1}^{3} dx')).toEqual([
      'Integrate',
      ['Sum', ['Error', "'unexpected-differential'"], ['Tuple', 'k', 1, 3]],
      ['Tuple', 'Nothing', 0, 1],
    ]);
  });

  test('the integral in a group ends at the end of the group', () => {
    expect(
      raw('\\left(\\int_0^1 \\sum_{k=1}^{3} k x \\, dx\\right) + 1')
    ).toEqual(
      latexForm([
        'Add',
        ['Delimiter', ['Integrate', sumOfKX, ['Tuple', 'x', 0, 1]]],
        1,
      ])
    );
  });

  test('outside an integral, a d before a variable is a product', () => {
    expect(raw('\\sum_{k=1}^{3} k x \\, dx')).toEqual([
      'Sum',
      ['InvisibleOperator', 'k', 'x', ['HorizontalSpacing', 3], 'd', 'x'],
      ['Tuple', 'k', 1, 3],
    ]);
    // The sum is not in the body of the integral
    expect(raw('\\sum_{k=1}^{3} \\int_0^1 k x \\, dx')).toEqual(
      latexForm([
        'Sum',
        ['Integrate', ['InvisibleOperator', 'k', 'x'], ['Tuple', 'x', 0, 1]],
        ['Tuple', 'k', 1, 3],
      ])
    );
  });

  test('in a cell of a cases environment', () => {
    expect(
      raw(
        '\\begin{cases} \\int_0^1 \\sum_{k=1}^{3} k x \\, dx & t > 0 \\\\ 1 & t \\le 0 \\end{cases}'
      )
    ).toEqual(
      latexForm([
        'Which',
        ['Greater', 't', 0],
        ['Integrate', sumOfKX, ['Tuple', 'x', 0, 1]],
        ['LessEqual', 't', 0],
        1,
      ])
    );
  });

  test('no undeclared-symbol diagnostic for the d or the variable of the differential', () => {
    const undeclared = (latex: string) =>
      (
        new ComputeEngine().parse(latex, { diagnostics: true })
          .parseDiagnostics ?? []
      )
        .filter((d) => d.code === 'undeclared-symbol')
        .map((d) => d.detail?.name);
    expect(undeclared('\\int_0^1 \\sum_{k=1}^{3} k x \\, dx')).toEqual([]);
    // A free symbol of the body is still reported
    expect(undeclared('\\int_0^1 \\sum_{k=1}^{3} k x y \\, dx')).toEqual(['y']);
  });

  test('each integral of a long sum or product of integrals of sums ends at its differential', () => {
    // No integral is in the body of another one, so the parser reads each
    // integral once: the differentials after an integral sign are not
    // searched for the differential of an earlier integral.
    const count = 40;
    const integral = '\\int_0^1 \\sum_{k=1}^{3} k x \\, dx';
    for (const [separator, operator] of [
      [' + ', 'Add'],
      [' ', 'InvisibleOperator'],
      [' \\cdot ', 'Multiply'],
    ]) {
      const result = raw(Array(count).fill(integral).join(separator));
      expect(result).toEqual(
        latexForm([
          operator,
          ...Array(count).fill(['Integrate', sumOfKX, ['Tuple', 'x', 0, 1]]),
        ])
      );
    }
  });

  // CE-2231
  test('the differential in the last factor of the body of the big operator', () => {
    const latex = '\\int_1^2 \\sum_{k=1}^{3} \\frac{k\\,dx}{x}';
    expect(raw(latex)).toEqual(
      latexForm([
        'Integrate',
        [
          'Sum',
          ['Divide', ['InvisibleOperator', 'k', ['HorizontalSpacing', 3]], 'x'],
          ['Tuple', 'k', 1, 3],
        ],
        ['Tuple', 'x', 1, 2],
      ])
    );
    expect(value(latex)).toBe('6ln(2)');
    expect(value('\\int_1^2 \\sum_{k=1}^{3} k\\frac{dx}{x}')).toBe('6ln(2)');
    expect(value('\\int_1^2 \\sum_{k=1}^{3} -\\frac{k\\,dx}{x}')).toBe(
      '-6ln(2)'
    );
    expect(value('\\int_1^2 \\prod_{k=1}^{2} \\frac{k\\,dx}{x}')).toBe('1');
    expect(value('\\int_1^2 \\sum_{k=1}^{3} (dx)')).toBe('3');
    // The enclosing integral, with no differential of its own, takes the
    // last one, `dy`, and the inner integral is made again over `x`, the
    // differential of the fraction
    const nested = '\\int_1^2\\int_1^2 \\sum_{k=1}^{3} k \\frac{dx}{x} \\, dy';
    expect(raw(nested)).toEqual(
      latexForm([
        'Integrate',
        [
          'Integrate',
          ['Sum', ['Multiply', 'k', ['Divide', 1, 'x']], ['Tuple', 'k', 1, 3]],
          ['Tuple', 'x', 1, 2],
        ],
        ['Tuple', 'y', 1, 2],
      ])
    );
    expect(value(nested)).toBe('6ln(2)');
    // A `d` before a variable at the end of the body is a factor
    expect(raw('\\int_0^1\\int_0^1 \\sum_{k=1}^{3} d k \\, dx')).toEqual(
      latexForm([
        'Integrate',
        [
          'Integrate',
          ['Sum', ['InvisibleOperator', 'd', 'k'], ['Tuple', 'k', 1, 3]],
          ['Tuple', 'x', 0, 1],
        ],
        ['Tuple', 'Nothing', 0, 1],
      ])
    );
  });

  // CE-2262
  test('a differential at the end of the body of the big operator is an error', () => {
    const ERROR = ['Error', "'unexpected-differential'"];
    expect(raw('\\int_1^2 \\sum_{k=1}^{3} {k\\,dx}')).toEqual([
      'Integrate',
      [
        'Sum',
        ['InvisibleOperator', 'k', ['HorizontalSpacing', 3], ERROR],
        ['Tuple', 'k', 1, 3],
      ],
      ['Tuple', 'Nothing', 1, 2],
    ]);
    expect(raw('\\int_1^2 \\left(\\sum_{k=1}^{3} k x\\,dx\\right)')).toEqual([
      'Integrate',
      [
        'Delimiter',
        [
          'Sum',
          ['InvisibleOperator', 'k', 'x', ['HorizontalSpacing', 3], ERROR],
          ['Tuple', 'k', 1, 3],
        ],
      ],
      ['Tuple', 'Nothing', 1, 2],
    ]);
    expect(raw('\\int_1^2 \\prod_{k=1}^{2} {-k\\,dx\\,dy}')).toEqual([
      'Integrate',
      [
        'Product',
        ['InvisibleOperator', ['Negate', 'k'], ['HorizontalSpacing', 3], ERROR],
        ['Tuple', 'k', 1, 2],
      ],
      ['Tuple', 'Nothing', 1, 2],
    ]);
    for (const latex of [
      '\\int_1^2 \\sum_{k=1}^{3} {k\\,dx}',
      '\\int_1^2 \\sum_{k=1}^{3} dx',
      '\\int_1^2 (\\sum_{k=1}^{3} k x\\,dx)',
    ])
      expect(value(latex)).toContain('unexpected-differential');
    // A differential after the body is the differential of the integral
    expect(value('\\int_1^2 \\sum_{k=1}^{3} k\\,dx')).toBe('6');
    expect(value('\\int_1^2 \\sum_{k=1}^{3} {k}\\,dx')).toBe('6');
    // A contour integral with its differential keeps `d k` as a product
    expect(
      JSON.stringify(raw('\\int_1^2 (\\oint_C \\sum_{k=1}^{3} d k\\,dx)'))
    ).toContain(
      JSON.stringify([
        'Sum',
        ['InvisibleOperator', 'd', 'k'],
        ['Tuple', 'k', 1, 3],
      ])
    );
  });

  // CE-2229
  test('the integral of a limit, a maximum or a minimum written without parentheses', () => {
    const numeric = (latex: string) => engine.parse(latex).N().re.toFixed(6);
    const limitOfNX = [
      'Limit',
      [
        'Function',
        ['Divide', ['InvisibleOperator', 'n', 'x'], ['Add', 'n', 1]],
        'n',
      ],
      'PositiveInfinity',
    ];
    const limit = '\\int_0^1 \\lim_{n\\to\\infty} \\frac{n x}{n+1} \\, dx';
    expect(raw(limit)).toEqual(
      latexForm(['Integrate', limitOfNX, ['Tuple', 'x', 0, 1]])
    );
    expect(numeric(limit)).toBe('0.500000');
    expect(
      raw('\\int_0^1 \\left(\\lim_{n\\to\\infty} \\frac{n x}{n+1}\\right) dx')
    ).toEqual(
      latexForm(['Integrate', ['Delimiter', limitOfNX], ['Tuple', 'x', 0, 1]])
    );
    expect(raw(`${limit} + 1`)).toEqual(
      latexForm(['Add', ['Integrate', limitOfNX, ['Tuple', 'x', 0, 1]], 1])
    );
    expect(
      numeric('\\int_0^1 2\\lim_{n\\to\\infty} \\frac{n x}{n+1} \\, dx')
    ).toBe('1.000000');
    const maxOfKX = (name: string) => [
      name,
      [
        'Map',
        ['Function', ['InvisibleOperator', 'k', 'x'], 'k'],
        ['Set', 1, 2, 3],
      ],
    ];
    for (const [latex, name, result] of [
      ['\\max', 'Max', '1.500000'],
      ['\\min', 'Min', '0.500000'],
      ['\\sup', 'Supremum', '1.500000'],
      ['\\inf', 'Infimum', '0.500000'],
      ['\\operatorname{max}', 'Max', '1.500000'],
      ['\\operatorname{min}', 'Min', '0.500000'],
      ['\\mathrm{max}', 'Max', '1.500000'],
    ]) {
      const integral = `\\int_0^1 ${latex}_{k\\in\\{1,2,3\\}} k x \\, dx`;
      expect(raw(integral)).toEqual(
        latexForm(['Integrate', maxOfKX(name), ['Tuple', 'x', 0, 1]])
      );
      expect(numeric(integral)).toBe(result);
    }
    // After a factor, the extremum is at the top level of the body
    expect(
      raw('\\int_0^1 y\\operatorname{max}_{k\\in\\{1,2,3\\}} k x \\, dx')
    ).toEqual(
      latexForm([
        'Integrate',
        ['InvisibleOperator', 'y', maxOfKX('Max')],
        ['Tuple', 'x', 0, 1],
      ])
    );
    // The search for the start of `\operatorname{max}` keeps the diagnostic
    // of the factor before it
    expect(
      (
        new ComputeEngine().parse(
          '\\int_0^1 y\\operatorname{max}_{k\\in\\{1,2,3\\}} k x \\, dx',
          { diagnostics: true }
        ).parseDiagnostics ?? []
      )
        .filter((d) => d.code === 'undeclared-symbol')
        .map((d) => d.detail?.name)
    ).toEqual(['y']);
    // Outside an integral, the body reads the `d` and the `x`
    expect(raw('\\lim_{n\\to\\infty} \\frac{n}{n+1} dx')).toEqual([
      'Limit',
      [
        'Function',
        ['InvisibleOperator', ['Divide', 'n', ['Add', 'n', 1]], 'd', 'x'],
        'n',
      ],
      'PositiveInfinity',
    ]);
    expect(raw('\\operatorname{max}_{k\\in\\{1,2,3\\}} k x \\, dx')).toEqual([
      'Max',
      [
        'Map',
        [
          'Function',
          ['InvisibleOperator', 'k', 'x', ['HorizontalSpacing', 3], 'd', 'x'],
          'k',
        ],
        ['Set', 1, 2, 3],
      ],
    ]);
    // A differential follows: the first `d` is a coefficient
    expect(raw('\\int_0^1 \\lim_{n\\to\\infty} d x^n \\, dx')).toEqual(
      latexForm([
        'Integrate',
        [
          'Limit',
          ['Function', ['InvisibleOperator', 'd', ['Power', 'x', 'n']], 'n'],
          'PositiveInfinity',
        ],
        ['Tuple', 'x', 0, 1],
      ])
    );
  });
});

describe('EXOTIC INTEGRALS', () => {
  test('\\oint - contour integral', () => {
    expect(parse('\\oint_V f(s) ds')).toMatchSnapshot();
  });

  test('\\oint - contour integral, no index', () => {
    expect(parse('\\oint_C f')).toMatchSnapshot();
  });

  test('\\intop', () => {
    expect(parse('\\intop_0^1\\sin x dx')).toMatchSnapshot();
  });

  test('\\smallint', () => {
    expect(parse('\\smallint_0^1\\sin x dx')).toMatchSnapshot();
  });

  test('\\iint', () => {
    expect(parse('\\iint_D f(x,y) dx dy')).toMatchSnapshot();
  });
  test('\\iiint', () => {
    expect(parse('\\iiint_V f(x,y,z) dx dy dz')).toMatchSnapshot();
  });
});

describe('REAL WORLD INTEGRALS', () => {
  test('Integral with non standard typesetting', () =>
    expect(
      parse('S_t=S_0+\\int_{t_i}^{t_e}\\left(G-F\\right)\\cdot dt')
    ).toMatchSnapshot());
});

describe('LIMIT', () => {
  expect(parse('\\lim_{x\\to\\infty} f(x)')).toMatchSnapshot(
    `["Limit", ["Function", ["f", "x"], "x"], "PositiveInfinity"]`
  );

  expect(ce.parse('\\lim_{x \\to 0} \\frac{\\sin(x)}{x}')).toMatchSnapshot(
    `["Limit", ["Function", ["Divide", ["Sin", "x"], "x"], "x"], 0]`
  );
  expect(parse('\\lim_{x\\to\\infty} f(x)')).toMatchSnapshot(`
  lim_(x -> +oo) {f(x)}
  \\lim_{x\\to\\infty}f(x)
  Limit,Function,f,x,x,PositiveInfinity
`);
});

describe('NEWTON DOT NOTATION', () => {
  test('First derivative \\dot{x}', () =>
    expect(parse('\\dot{x}')).toMatchSnapshot());

  test('Second derivative \\ddot{x}', () =>
    expect(parse('\\ddot{x}')).toMatchSnapshot());

  test('Third derivative \\dddot{y}', () =>
    expect(parse('\\dddot{y}')).toMatchSnapshot());

  test('Fourth derivative \\ddddot{z}', () =>
    expect(parse('\\ddddot{z}')).toMatchSnapshot());

  test('Dot notation with expression', () =>
    expect(parse('\\dot{x} + \\ddot{x}')).toMatchSnapshot());
});

describe('LAGRANGE PRIME NOTATION WITH ARGUMENTS', () => {
  test("f'(x) - single prime with argument", () =>
    expect(parse("f'(x)")).toMatchSnapshot());

  test("f''(x) - double prime with argument", () =>
    expect(parse("f''(x)")).toMatchSnapshot());

  test("f'''(x) - triple prime with argument", () =>
    expect(parse("f'''(x)")).toMatchSnapshot());

  test("g'(t) - different variable", () =>
    expect(parse("g'(t)")).toMatchSnapshot());

  test("f'(x, y) - multi-argument prime is a first-argument partial", () =>
    expect(parse("f'(x, y)")).toMatchSnapshot());

  test("f' without arguments - returns Derivative", () =>
    expect(parse("f'")).toMatchSnapshot());

  test("\\sin'(x) - known function with prime", () =>
    expect(parse("\\sin'(x)")).toMatchSnapshot());
});

describe('EULER DERIVATIVE NOTATION', () => {
  test('D_x f - first derivative', () =>
    expect(parse('D_x f')).toMatchSnapshot());

  test('D_t x - different variable', () =>
    expect(parse('D_t x')).toMatchSnapshot());

  test('D^2_x f - second derivative', () =>
    expect(parse('D^2_x f')).toMatchSnapshot());

  test('D_x (x^2 + 1) - derivative of expression', () =>
    expect(parse('D_x (x^2 + 1)')).toMatchSnapshot());

  test('D without subscript - should parse as symbol', () =>
    expect(parse('D')).toMatchSnapshot());
});

describe('DERIVATIVE ROUND-TRIP', () => {
  // Verify that parsing and re-serializing produces valid output
  test('Newton dot notation round-trip', () => {
    const expr = ce.parse('\\dot{x}');
    const latex = expr.toLatex();
    const reparsed = ce.parse(latex);
    // The MathJSON should be equivalent (both represent d/dt of x)
    expect(reparsed.json).toEqual(expr.json);
  });

  test('Lagrange prime notation round-trip', () => {
    const expr = ce.parse("f'(x)");
    const latex = expr.toLatex();
    const reparsed = ce.parse(latex);
    expect(reparsed.json).toEqual(expr.json);
  });

  test('Euler notation round-trip', () => {
    const expr = ce.parse('D_x f');
    const latex = expr.toLatex();
    const reparsed = ce.parse(latex);
    expect(reparsed.json).toEqual(expr.json);
  });

  // Item 70: an arity-1 `["D", w]` application (e.g. a user function named
  // `D`) must not silently drop its operand on serialization.
  test('arity-1 D application round-trip (does not drop operand)', () => {
    const latex = ce.box(['D', 'w'], { canonical: false }).toLatex();
    expect(latex).toBe('\\operatorname{D}(w)');
    const reparsed = ce.parse(latex, { canonical: false });
    expect(reparsed.json).toEqual(['D', 'w']);
  });

  test('arity-1 D inside Multiply round-trip (does not drop operand)', () => {
    const latex = ce
      .box(['Multiply', 'u', ['D', 'w']], { canonical: false })
      .toLatex();
    expect(latex).toBe('u\\operatorname{D}(w)');
    // The `w` operand survives the round-trip.
    expect(ce.parse(latex, { canonical: false }).json).toEqual([
      'InvisibleOperator',
      'u',
      ['D', 'w'],
    ]);
  });

  test('recognized D(f, x) serializes in Leibniz notation', () => {
    expect(ce.box(['D', 'f', 'x'], { canonical: false }).toLatex()).toBe(
      '\\frac{\\mathrm{d}f}{\\mathrm{d}x}'
    );
  });
});

// The operand of a Leibniz fraction is a *term*: it takes the sum that follows
// it (matching the `\int … dx` integrand convention) but stops before a
// relational, assignment or arrow operator. Otherwise `\frac{d}{dx}x^2 > 0`
// parses as the derivative of a *boolean*, which then fails to type-check.
describe('LEIBNIZ DERIVATIVE OPERAND EXTENT', () => {
  test('stops before a comparison operator', () => {
    expect(ce.parse('\\frac{d}{dx}x^{2}>0').json).toEqual(
      latexForm(['Less', 0, ['D', ['Power', 'x', 2], 'x']], 'canonical')
    );
  });

  test('stops before a comparison operator (partial derivative)', () => {
    expect(ce.parse('\\frac{\\partial}{\\partial x}x^{2}>0').json).toEqual(
      latexForm(['Less', 0, ['D', ['Power', 'x', 2], 'x']], 'canonical')
    );
  });

  test('stops before a comparison operator (higher order)', () => {
    expect(ce.parse('\\frac{d^2}{dx^2}x^{3}\\ge 0').json).toEqual(
      latexForm(
        ['LessEqual', 0, ['D', ['D', ['Power', 'x', 3], 'x'], 'x']],
        'canonical'
      )
    );
  });

  test('stops before an equation', () => {
    expect(ce.parse('\\frac{d}{dx}x^{2}=2x').json).toEqual(
      latexForm(
        ['Equal', ['D', ['Power', 'x', 2], 'x'], ['Multiply', 2, 'x']],
        'canonical'
      )
    );
  });

  test('the derivative of a comparison evaluates as a comparison', () => {
    expect(ce.parse('\\frac{d}{dx}x^{2}>0').evaluate().toString()).not.toMatch(
      /incompatible-type/
    );
  });

  test('takes a trailing sum (integrand convention)', () => {
    expect(ce.parse('\\frac{d}{dx}x^{2}+1').json).toEqual(
      latexForm(['D', ['Add', ['Power', 'x', 2], 1], 'x'], 'canonical')
    );
  });

  // A fenced operand is delimited by its fence (issue #336): what follows the
  // fence applies to the derivative, not to its operand.
  describe('fenced operand', () => {
    test('a sum after the fence applies to the derivative', () => {
      expect(ce.parse('\\frac{d}{dx}(x^2)+1').json).toEqual(
        latexForm(['Add', ['D', ['Power', 'x', 2], 'x'], 1], 'canonical')
      );
      expect(ce.parse('\\frac{d}{dx}(x)+1', { form: 'raw' }).json).toEqual(
        latexForm(['Add', ['D', ['Delimiter', 'x'], 'x'], 1])
      );
      expect(ce.parse('\\frac{d}{dx}(x^2)+1').evaluate().json).toEqual([
        'Add',
        ['Multiply', 2, 'x'],
        1,
      ]);
    });

    test('a product or quotient after the fence applies to the derivative', () => {
      expect(ce.parse('\\frac{d}{dx}(x^2)\\cdot 2').json).toEqual(
        latexForm(['Multiply', 2, ['D', ['Power', 'x', 2], 'x']], 'canonical')
      );
      expect(ce.parse('\\frac{d}{dx}(x^2)/2').json).toEqual(
        latexForm(
          ['Multiply', ['Rational', 1, 2], ['D', ['Power', 'x', 2], 'x']],
          'canonical'
        )
      );
      expect(ce.parse('\\frac{d}{dx}(x+1)(x-1)').json).toEqual(
        latexForm(
          ['Multiply', ['Add', 'x', -1], ['D', ['Add', 'x', 1], 'x']],
          'canonical'
        )
      );
    });

    test('a \\left…\\right fence delimits the operand too', () => {
      expect(ce.parse('\\frac{d}{dx}\\left(x^2\\right)+1').json).toEqual(
        latexForm(['Add', ['D', ['Power', 'x', 2], 'x'], 1], 'canonical')
      );
    });

    test('a partial derivative and a higher-order derivative stop at the fence', () => {
      expect(ce.parse('\\frac{\\partial}{\\partial x}(x^2y)+y').json).toEqual(
        latexForm(
          ['Add', 'y', ['D', ['Multiply', 'y', ['Power', 'x', 2]], 'x']],
          'canonical'
        )
      );
      expect(ce.parse('\\frac{d^2}{dx^2}(x^3)+1').json).toEqual(
        latexForm(
          ['Add', ['D', ['D', ['Power', 'x', 3], 'x'], 'x'], 1],
          'canonical'
        )
      );
    });

    test('a superscript attached to the fence stays inside the operand', () => {
      expect(ce.parse('\\frac{d}{dx}(x+1)^2').json).toEqual(
        latexForm(['D', ['Power', ['Add', 'x', 1], 2], 'x'], 'canonical')
      );
      expect(ce.parse('\\frac{d}{dx}(x)^2+1').json).toEqual(
        latexForm(['Add', ['D', ['Power', 'x', 2], 'x'], 1], 'canonical')
      );
    });

    test('the fence still holds a whole sum', () => {
      expect(ce.parse('\\frac{d}{dx}(x^3+\\cos(x))').json).toEqual(
        latexForm(
          ['D', ['Add', ['Power', 'x', 3], ['Cos', 'x']], 'x'],
          'canonical'
        )
      );
    });

    test('a comparison after the fence applies to the derivative', () => {
      expect(ce.parse('\\frac{d}{dx}(x^2)>0').json).toEqual(
        latexForm(['Less', 0, ['D', ['Power', 'x', 2], 'x']], 'canonical')
      );
    });

    test('a space before the fence and a sized fence are accepted', () => {
      expect(ce.parse('\\frac{d}{dx} (x^2) + 1').json).toEqual(
        latexForm(['Add', ['D', ['Power', 'x', 2], 'x'], 1], 'canonical')
      );
      expect(ce.parse('\\frac{d}{dx}\\bigl(x^2\\bigr)+1').json).toEqual(
        latexForm(['Add', ['D', ['Power', 'x', 2], 'x'], 1], 'canonical')
      );
    });

    test('each spelling of a parenthesis is a fence', () => {
      // The spellings of `(` that the enclosure parser accepts: `\lparen`,
      // and each sizing prefix, also with the delimiter in braces.
      for (const latex of [
        '\\frac{d}{dx}\\lparen x^2\\rparen+1',
        '\\frac{d}{dx}\\left\\lparen x^2\\right\\rparen+1',
        '\\frac{d}{dx}\\big(x^2\\big)+1',
        '\\frac{d}{dx}\\mleft(x^2\\mright)+1',
        '\\frac{d}{dx}\\mathopen{(}x^2\\mathclose{)}+1',
      ])
        expect(ce.parse(latex).json).toEqual(
          latexForm(['Add', ['D', ['Power', 'x', 2], 'x'], 1], 'canonical')
        );
      expect(
        ce.parse('\\frac{d}{dx}\\lparen x\\rparen+1').evaluate().json
      ).toEqual(2);
    });

    test('only a parenthesis is a fence: another enclosure keeps the term extent', () => {
      expect(ce.parse('\\frac{d}{dx}|x|+1', { form: 'raw' }).json).toEqual(
        latexForm(['D', ['Add', ['Abs', 'x'], 1], 'x'])
      );
    });

    test('an unclosed parenthesis reports the same errors as before', () => {
      expect(ce.parse('\\frac{d}{dx}(x', { form: 'raw' }).json).toEqual(
        latexForm([
          'Sequence',
          ['D', ['Error', "'missing'"], 'x'],
          ['Error', "'unexpected-delimiter'", ['LatexString', "'('"]],
        ])
      );
    });
  });
});

describe('DERIVATIVE EVALUATION', () => {
  test('D of x^2 evaluates to 2x', () => {
    const expr = ce.parse('\\frac{d}{dx} x^2');
    const result = expr.evaluate();
    expect(result.toString()).toBe('2x');
  });

  test('D of sin(x) evaluates to cos(x)', () => {
    const expr = ce.parse('\\frac{d}{dx} \\sin(x)');
    const result = expr.evaluate();
    expect(result.toString()).toBe('cos(x)');
  });

  test('D of square-bracketed sin(x) evaluates to cos(x)', () => {
    const expr = ce.parse('\\frac{d}{\\,\\mathrm{d}x}[\\sin x]');
    expect(expr.json).toEqual(latexForm(['D', ['Sin', 'x'], 'x'], 'canonical'));
    expect(expr.evaluate().toString()).toBe('cos(x)');
  });

  test('compact d/dx notation applies chain rule to unknown functions', () => {
    const expr = ce.parse('d/dx(f(g(x)))');
    expect(expr.json).toEqual(
      latexForm(['D', ['f', ['g', 'x']], 'x'], 'canonical')
    );
    expect(expr.evaluate().json).toEqual([
      'Multiply',
      ['Apply', ['Derivative', 'g', 1], 'x'],
      ['Apply', ['Derivative', 'f', 1], ['g', 'x']],
    ]);
  });

  test('Newton notation evaluates correctly', () => {
    // \dot{t^2} with respect to t should be 2t
    const expr = ce.parse('\\dot{t^2}');
    const result = expr.evaluate();
    expect(result.toString()).toBe('2t');
  });

  test('Euler notation evaluates correctly', () => {
    const expr = ce.parse('D_x x^3');
    const result = expr.evaluate();
    expect(result.toString()).toBe('3x^2');
  });
});

// RT-P0-6: the higher-order Leibniz notation the `D` serializer emits
// (`\frac{d^n}{dx^n} f`) must parse back to the same nested `D`. Previously the
// `d`-branch only accepted a bare `d` numerator, so a `d^n` numerator fell
// through to a `Divide` of symbols — a silent meaning change.
describe('HIGHER-ORDER LEIBNIZ ROUND-TRIP', () => {
  test("f''(x) round-trips through LaTeX", () => {
    const d2 = ce.parse("f''(x)");
    expect(ce.parse(d2.latex).isSame(d2)).toBe(true);
  });

  test("f'''(x) round-trips through LaTeX", () => {
    const d3 = ce.parse("f'''(x)");
    expect(ce.parse(d3.latex).isSame(d3)).toBe(true);
  });

  test('second-order Leibniz of sin round-trips', () => {
    const d2 = ce.parse('\\frac{d^2}{dx^2}\\sin(x)');
    expect(d2.json).toEqual(
      latexForm(['D', ['D', ['Sin', 'x'], 'x'], 'x'], 'canonical')
    );
    expect(d2.evaluate().isSame(ce.parse('-\\sin(x)'))).toBe(true);
  });

  test('single-fraction second-derivative form parses', () => {
    // `\frac{d^2 <fn>}{dx^2}` folds the degree and the function into the
    // numerator; it must parse to the same nested `D` as the split form.
    const d2 = ce.parse('\\frac{d^2 \\sin(x)}{dx^2}');
    expect(d2.json).toEqual(
      latexForm(['D', ['D', ['Sin', 'x'], 'x'], 'x'], 'canonical')
    );
    expect(d2.isSame(ce.parse('\\frac{d^2}{dx^2}\\sin(x)'))).toBe(true);
    expect(d2.evaluate().isSame(ce.parse('-\\sin(x)'))).toBe(true);
  });

  test('first-order Leibniz and prime notation agree after evaluation', () => {
    // Leibniz `d/dx f(x)` parses to D(f(x), x) — the derivative of an applied
    // expression — while prime `f'(x)` parses to Apply(Derivative(f, 1), x):
    // the derivative *function* evaluated at x. Distinct trees (so not
    // isSame at parse time), but both evaluate to the same symbolic
    // derivative.
    const leibniz = ce.parse('\\frac{d}{dx}f(x)').evaluate();
    const prime = ce.parse("f'(x)").evaluate();
    expect(leibniz.isSame(prime)).toBe(true);
  });
});

describe('PARTIAL DERIVATIVE NOTATION (∂)', () => {
  test('Euler ∂_x f(x, y) parses to a first-argument partial', () => {
    const expr = ce.parse('\\partial_x f(x, y)');
    expect(expr.json).toEqual(
      latexForm(['D', ['f', 'x', 'y'], 'x'], 'canonical')
    );
    expect(expr.evaluate().json).toEqual([
      'Apply',
      ['Derivative', 'f', 1, 0],
      'x',
      'y',
    ]);
  });

  test('Euler ∂_x takes an operand that is not a name or a braced group', () => {
    // The operand has the extent of the operand of a Leibniz derivative
    expect(ce.parse('\\partial_x \\sin(x)').json).toEqual(
      latexForm(['D', ['Sin', 'x'], 'x'], 'canonical')
    );
    expect(ce.parse('\\partial_x \\sin(x)').evaluate().json).toEqual([
      'Cos',
      'x',
    ]);
    for (const latex of [
      '\\partial_x (x^2)',
      '\\partial_x x^2',
      '\\partial_x {x^2}',
    ]) {
      expect(ce.parse(latex).json).toEqual(
        latexForm(['D', ['Power', 'x', 2], 'x'], 'canonical')
      );
      expect(ce.parse(latex).evaluate().json).toEqual(['Multiply', 2, 'x']);
    }
    expect(ce.parse('\\partial_x^2 \\sin(x)').evaluate().json).toEqual([
      'Negate',
      ['Sin', 'x'],
    ]);
    // The operand stops before a relational operator
    expect(ce.parse('\\partial_x x^2 = 0', { form: 'raw' }).json).toEqual(
      latexForm(['Equal', ['D', ['Power', 'x', 2], 'x'], 0])
    );
  });

  test('Leibniz ∂/∂x f(x, y) parses to the D operator', () => {
    const expr = ce.parse('\\frac{\\partial}{\\partial x} f(x, y)');
    expect(expr.json).toEqual(
      latexForm(['D', ['f', 'x', 'y'], 'x'], 'canonical')
    );
  });

  test('Leibniz ∂/∂y f(x, y) selects the second argument', () => {
    const expr = ce.parse('\\frac{\\partial}{\\partial y} f(x, y)');
    expect(expr.json).toEqual(
      latexForm(['D', ['f', 'x', 'y'], 'y'], 'canonical')
    );
  });

  test('mixed Leibniz ∂²/∂x∂y f(x, y) collects both variables', () => {
    const expr = ce.parse(
      '\\frac{\\partial^2}{\\partial x \\partial y} f(x, y)'
    );
    expect(expr.json).toEqual(
      latexForm(['D', ['f', 'x', 'y'], 'x', 'y'], 'canonical')
    );
    expect(expr.evaluate().json).toEqual([
      'Apply',
      ['Derivative', 'f', 1, 1],
      'x',
      'y',
    ]);
  });

  test('repeated Leibniz ∂²/∂x² f(x, y) repeats the variable', () => {
    const expr = ce.parse('\\frac{\\partial^2}{\\partial x^2} f(x, y)');
    expect(expr.json).toEqual(
      latexForm(['D', ['f', 'x', 'y'], 'x', 'x'], 'canonical')
    );
    expect(expr.evaluate().json).toEqual([
      'Apply',
      ['Derivative', 'f', 2, 0],
      'x',
      'y',
    ]);
  });

  test('an order above 100 is an order pair, not a list of copies', () => {
    // A short input can ask for a very large order. Above 100, the parser
    // writes the order in `Derivative(f, n)`, instead of `n` nested `D`.
    const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
    const pair = (v: string, n: number | object) => ['Set', v, n];
    expect(raw('\\partial_x^{1000000000} f')).toEqual(
      latexForm(['D', 'f', pair('x', 1000000000)], 'f')
    );
    expect(raw('\\partial_x^{1e400} f')).toEqual(
      latexForm(['D', 'f', pair('x', { num: '1e+400' })], 'f')
    );
    expect(
      raw('\\frac{\\partial^2 f}{\\partial^{1000000000}x\\partial y}')
    ).toEqual(latexForm(['D', 'f', pair('x', 1000000000), 'y'], 'f'));
    expect(
      raw('\\frac{\\partial^2 f}{\\partial x\\,\\partial^{1001} y}')
    ).toEqual(latexForm(['D', 'f', 'x', pair('y', 1001)], 'f'));
    expect(raw('\\frac{\\partial^2 f}{\\partial x\\partial y^{1001}}')).toEqual(
      latexForm(['D', 'f', 'x', pair('y', 1001)], 'f')
    );
    expect(raw('\\frac{\\partial^{1001} f}{\\partial^{1001} x}')).toEqual(
      latexForm(['D', 'f', pair('x', 1001)], 'f')
    );
    expect(raw('\\frac{\\partial^{1001} f}{\\partial x}')).toEqual(
      latexForm(['D', 'f', pair('x', 1001)], 'f')
    );
    expect(raw('\\frac{d^{1000000000}}{dx^{1000000000}} f')).toEqual(
      latexForm(['D', 'f', pair('x', 1000000000)], 'f')
    );
    expect(raw('\\partial_x^{101} f')).toEqual(
      latexForm(['D', 'f', pair('x', 101)], 'f')
    );
    expect(
      JSON.stringify(raw('\\partial_x^{100} f')).match(/"D"/g)
    ).toHaveLength(100);
    // The derivative stays inert.
    expect(
      ce.parse('\\frac{d^{2000}}{dx^{2000}} \\sin(x)').evaluate().json
    ).toEqual(latexForm(['D', ['Sin', 'x'], ['Set', 'x', 2000]], 'canonical'));
  });

  test('an order pair that is not expanded keeps the derivative inert', () => {
    // A function symbol with a large order: the canonical form keeps the
    // pair, instead of an `expected-a-symbol` error.
    expect(ce.box(['D', 'f', ['Set', 'x', 2000]]).json).toEqual([
      'D',
      'f',
      ['Set', 'x', 2000],
    ]);
    const e = ce.parse('\\partial_x^{2000} f');
    expect(e.json).toEqual(latexForm(['D', 'f', ['Set', 'x', 2000]], 'f'));
    expect(e.evaluate().json).toEqual(e.json);
  });

  test('a symbolic order is an order pair, not dropped', () => {
    const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
    expect(raw('\\partial_x^{n} f')).toEqual(
      latexForm(['D', 'f', ['Set', 'x', 'n']], 'f')
    );
    expect(raw('\\frac{\\partial^{n} f}{\\partial x}')).toEqual(
      latexForm(['D', 'f', ['Set', 'x', 'n']], 'f')
    );
    expect(raw('\\frac{\\partial^{n} f}{\\partial x^{n}}')).toEqual(
      latexForm(['D', 'f', ['Set', 'x', 'n']], 'f')
    );
    expect(raw('\\frac{\\partial^2 f}{\\partial x\\partial y^{n}}')).toEqual(
      latexForm(['D', 'f', 'x', ['Set', 'y', 'n']], 'f')
    );
    expect(raw('\\frac{\\partial^2 f}{\\partial^{n}x\\partial y}')).toEqual(
      latexForm(['D', 'f', ['Set', 'x', 'n'], 'y'], 'f')
    );
    // The operand `f(x)` reads as a call or a product with the state of
    // the shared engine: only the order is checked.
    expect((raw('\\frac{d^n}{dx^n} f(x)') as any[])[1][2]).toBe('n');
    // The derivative stays inert
    const e = ce.parse('\\partial_x^{n} {\\sin(x)}');
    expect(e.json).toEqual(
      latexForm(['D', ['Sin', 'x'], ['Set', 'x', 'n']], 'canonical')
    );
    expect(e.evaluate().json).toEqual(e.json);
    expect(ce.parse(e.latex).json).toEqual(e.json);
  });

  test('an order of 0 is no differentiation, a negative order is an error', () => {
    const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
    // The parser keeps the order as written
    expect(raw('\\frac{\\partial^2 f}{\\partial x\\partial y^{0}}')).toEqual(
      latexForm(['D', 'f', 'x', ['Set', 'y', 0]], 'f')
    );
    expect(raw('\\frac{\\partial^2 f}{\\partial x\\partial y^{-3}}')).toEqual(
      latexForm(['D', 'f', 'x', ['Set', 'y', ['Negate', 3]]], 'f')
    );
    // An order of 0 is the operand
    expect(
      ce
        .parse('\\frac{\\partial^2}{\\partial x\\partial y^{0}} (x^2 y)')
        .evaluate().json
    ).toEqual(['Multiply', 2, 'x', 'y']);
    const zero = ce.box(['D', ['Power', 'x', 2], ['Set', 'x', 0]]);
    expect(zero.operator).toBe('D');
    expect(zero.evaluate().json).toEqual(['Power', 'x', 2]);
    // A negative order is an error
    const negative = ce.parse(
      '\\frac{\\partial^2 f}{\\partial x\\partial y^{-3}}'
    );
    expect(negative.isValid).toBe(false);
    expect(negative.evaluate().operator).toBe('Error');
  });

  test('only an integer literal order is expanded or removed', () => {
    // An exact nonzero order is not zero, even when its double
    // approximation underflows to 0
    const tiny = ['Divide', 1, ['Power', 10, 400]];
    const d = ce.box(['D', 'f', ['Set', 'x', tiny]]);
    expect(d.json).toEqual(['D', 'f', ['Set', 'x', tiny]]);
    expect(d.operator).toBe('D');
    expect(d.evaluate().operator).toBe('D');
    // A symbolic order keeps the pair, even when the symbol has the value
    // 0: canonicalization does not read the value of a symbol
    const ce2 = new ComputeEngine();
    ce2.assign('n', 0);
    const e = ce2.box(['D', 'f', ['Set', 'x', 'n']]);
    expect(e.json).toEqual(['D', 'f', ['Set', 'x', 'n']]);
    // A non-integer literal order keeps the pair too
    expect(ce.box(['D', 'f', ['Set', 'x', 2.5]]).json).toEqual([
      'D',
      'f',
      ['Set', 'x', 2.5],
    ]);
  });

  test('the exponent of a first-order numerator is part of the differentiand', () => {
    expect(
      ce.parse('\\frac{\\partial f^{3}}{\\partial x}', { form: 'raw' }).json
    ).toEqual(latexForm(['D', ['Power', 'f', 3], 'x']));
    expect(
      ce.parse('\\frac{\\partial x^{3}}{\\partial x}').evaluate().json
    ).toEqual(['Multiply', 3, ['Power', 'x', 2]]);
    // The exponent of a denominator variable is still its order
    expect(
      ce.parse('\\frac{\\partial^2 f}{\\partial x^{2}}', { form: 'raw' }).json
    ).toEqual(latexForm(['D', 'f', 'x', 'x'], 'f'));
  });

  test('a large order of the d spelling is one D with an order pair', () => {
    const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
    // Up to an order of 100, the d spelling is the nested form
    expect(raw('\\frac{d^2}{dx^2} \\sin(x)')).toEqual(
      latexForm(['D', ['D', ['Sin', 'x'], 'x'], 'x'])
    );
    // Above it, one D with the order pair: an order of 1000 parses and
    // evaluates without a stack overflow
    expect(raw('\\frac{d^{101}}{dx^{101}} \\sin(x)')).toEqual(
      latexForm(['D', ['Sin', 'x'], ['Set', 'x', 101]])
    );
    const e = ce.parse('\\frac{d^{1000}}{dx^{1000}} \\sin(x)');
    expect(e.evaluate().json).toEqual(['Sin', 'x']);
    expect(
      ce.parse('\\frac{d^{101}}{dx^{101}} \\sin(x)').evaluate().json
    ).toEqual(['Cos', 'x']);
    // The pair with an order of 2 is the second derivative
    expect(
      ce.box(['D', ['Power', 'x', 3], ['Set', 'x', 2]]).evaluate().json
    ).toEqual(['Multiply', 6, 'x']);
  });

  test('a first-order partial serializes to Leibniz ∂ notation', () => {
    const expr = ce.box(['D', ['f', 'x', 'y'], 'x']).evaluate();
    expect(expr.latex).toBe('\\frac{\\partial}{\\partial x} f(x, y)');
  });

  test('a mixed partial serializes to Leibniz ∂ notation', () => {
    const expr = ce.box(['D', ['D', ['f', 'x', 'y'], 'x'], 'y']).evaluate();
    expect(expr.latex).toBe(
      '\\frac{\\partial^{2}}{\\partial x \\partial y} f(x, y)'
    );
  });

  test('partial derivative notation round-trips through LaTeX', () => {
    for (const j of [
      ['D', ['f', 'x', 'y'], 'x'],
      ['D', ['f', 'x', 'y'], 'y'],
      ['D', ['D', ['f', 'x', 'y'], 'x'], 'y'],
      ['D', ['D', ['f', 'x', 'y'], 'x'], 'x'],
    ] as const) {
      const evaluated = ce.box(j).evaluate();
      const reparsed = ce.parse(evaluated.latex).evaluate();
      expect(reparsed.isSame(evaluated)).toBe(true);
    }
  });

  test('the multi-index Derivative operator of a name serializes as a call', () => {
    // `f^{(1, 0)}` reads back only when `f` is declared a function (CE-1764).
    expect(ce.box(['Derivative', 'f', 1, 0]).latex).toBe(
      '\\operatorname{Derivative}(f, 1, 0)'
    );
    expect(ce.box(['Derivative', 'f', 2, 1]).latex).toBe(
      '\\operatorname{Derivative}(f, 2, 1)'
    );
  });

  test('a symbolic or multi-index Derivative order round-trips', () => {
    expect(ce.box(['Derivative', 'f', 'k']).latex).toBe(
      '\\operatorname{Derivative}(f, k)'
    );
    expect(ce.parse('f^{(0,1)}').json).toEqual(['Derivative', 'f', 0, 1]);
    for (const j of [
      ['Derivative', 'f', 'k'],
      ['Derivative', 'f', 0, 1],
      ['Derivative', 'f', 2],
    ] as const)
      expect(ce.parse(ce.box(j).latex).json).toEqual(j);
  });

  test('an applied Derivative of a function that is not declared round-trips', () => {
    // `f^{(4)}(x)` read as `x f^4` when `f` was not declared a function.
    const ce2 = new ComputeEngine();
    const e = ce2.parse("f''''(x)");
    expect(e.latex).toBe('f^{(4)}(x)');
    expect(ce2.parse(e.latex).json).toEqual(e.json);
    for (const j of [
      ['Apply', ['Derivative', 'f', 0], 'x'],
      ['Apply', ['Derivative', 'f', 4], 'x'],
      ['Apply', ['Derivative', 'f', 'k'], 'x'],
    ] as const) {
      const ce3 = new ComputeEngine();
      expect(ce3.parse(ce3.box(j).latex).json).toEqual(j);
    }
    expect(new ComputeEngine().parse('f^{(1,0)}(x,y)').json).toEqual([
      'Apply',
      ['Derivative', 'f', 1, 0],
      'x',
      'y',
    ]);
    // Without arguments, or with a variable that is declared, it is a power.
    expect(ce2.parse('g^{(4)}').json).toEqual(['Power', 'g', 4]);
    ce2.declare('y', 'real');
    expect(ce2.parse('y^{(2)}(x)').json).toEqual([
      'Multiply',
      'x',
      ['Power', 'y', 2],
    ]);
  });

  test('invalid derivative orders retain their raw spelling and fail validation', () => {
    // `f^{(-1)}` would read as a power of `f` when `f` is not declared.
    const ce2 = new ComputeEngine();
    expect(ce2.box(['Derivative', 'f', -1], { form: 'raw' }).latex).toBe(
      '\\operatorname{Derivative}(f, -1)'
    );
    expect(ce2.box(['Apply', ['Derivative', 'f', -1], 'x'], { form: 'raw' }).latex).toBe(
      '\\operatorname{Apply}(\\operatorname{Derivative}(f, -1), x)'
    );
    for (const j of [
      ['Derivative', 'f', -1],
      ['Derivative', 'f', -2],
      ['Derivative', 'f', 1, -1],
      ['Derivative', 'f', ['Rational', -1, 2]],
      ['Apply', ['Derivative', 'f', -1], 'x'],
      ['Apply', ['Derivative', 'f', 1.5], 'x'],
    ] as const) {
      const text = ce2.box(j, { form: 'raw' }).latex;
      expect(ce2.parse(text).json).toEqual(ce2.box(j).json);
      expect(ce2.parse(text).isValid).toBe(false);
    }
  });

  test('a multi-index Derivative order is read by the parser, not by canonicalization', () => {
    expect(ce.parse('f^{(0,1)}', { canonical: false }).json).toEqual([
      'Derivative',
      'f',
      0,
      1,
    ]);
    expect(ce.parse('f^{(k)}', { canonical: false }).json).toEqual([
      'Derivative',
      'f',
      'k',
    ]);
  });
});

/**
 * Write `expr` in one new engine and read the text back in another, so that
 * no name is declared for the parse.
 */
function lagrangeRoundTrip(expr: MathJsonExpression): {
  latex: string;
  json: MathJsonExpression;
} {
  const latex = new ComputeEngine().box(expr, { form: 'raw' }).latex;
  const json = new ComputeEngine().parse(latex, { form: 'raw' }).json;
  return { latex, json };
}

// CE-1764. The parser reads the Lagrange text of a derivative with no
// argument list (`f^{\prime}`, `f^{(4)}`) as a derivative only when it knows
// that the base is a function. For a name that is not declared, `f^{(4)}`
// reads as a power of `f` and `f^{\doubleprime}` as `Prime(f, 2)`. The
// serializer cannot see the declarations, so it writes such a derivative as
// a call, `\operatorname{Derivative}(f, 4)`, which reads back in every
// engine.
describe('UNAPPLIED DERIVATIVE OF A NAME THAT IS NOT DECLARED (CE-1764)', () => {
  test.each([
    [['Derivative', 'f', 4], '\\operatorname{Derivative}(f, 4)'],
    [['Derivative', 'f', 'k'], '\\operatorname{Derivative}(f, k)'],
    [['Derivative', 'f', 2], '\\operatorname{Derivative}(f, 2)'],
    [['Derivative', 'f'], '\\operatorname{Derivative}(f)'],
    [['Derivative', 'f', 1, 0], '\\operatorname{Derivative}(f, 1, 0)'],
    [['Derivative', 'f_n', 4], '\\operatorname{Derivative}(f_{n}, 4)'],
  ] as [MathJsonExpression, string][])('%j', (expr, expected) => {
    const { latex, json } = lagrangeRoundTrip(expr);
    expect(latex).toBe(expected);
    expect(json).toEqual(expr);
  });

  test('a declared function reads the call back as the derivative', () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    const e = ce.box(['Derivative', 'f', 4]);
    expect(ce.parse(e.latex).isSame(e)).toBe(true);
  });

  test('a lambda keeps prime marks and writes another order as a call', () => {
    const lambda: MathJsonExpression = ['Function', ['Power', 'x', 2], 'x'];
    expect(lagrangeRoundTrip(['Derivative', lambda, 2])).toEqual({
      latex: '(x\\mapsto x^2)^{\\doubleprime}',
      json: ['Derivative', ['Delimiter', lambda], 2],
    });
    expect(lagrangeRoundTrip(['Derivative', lambda, 4])).toEqual({
      latex: '\\operatorname{Derivative}(x\\mapsto x^2, 4)',
      json: ['Derivative', lambda, 4],
    });
  });

  test('a library function keeps the Lagrange text', () => {
    for (const expr of [
      ['Derivative', 'Sin'],
      ['Derivative', 'Sin', 4],
      ['Derivative', 'Sin', 'k'],
    ] as MathJsonExpression[]) {
      const { latex, json } = lagrangeRoundTrip(expr);
      expect(latex.startsWith('\\sin^')).toBe(true);
      expect(json).toEqual(expr);
    }
  });

  test('a constant is written as a call', () => {
    // The entry of `\pi` reads a superscript as an exponent.
    const { latex, json } = lagrangeRoundTrip(['Derivative', 'Pi']);
    expect(latex).toBe('\\operatorname{Derivative}(\\pi)');
    expect(json).toEqual(['Derivative', 'Pi']);
  });

  test('a library constant is written as a call (CE-3027)', () => {
    // Every engine declares `ExponentialE`, `ImaginaryUnit` and `NaN` as
    // numbers, so `\exponentialE^{(4)}` reads as a power, also before an
    // argument list.
    for (const [expr, expected] of [
      [
        ['Derivative', 'ExponentialE', 4],
        '\\operatorname{Derivative}(\\exponentialE, 4)',
      ],
      [
        ['Derivative', 'ImaginaryUnit'],
        '\\operatorname{Derivative}(\\imaginaryI)',
      ],
      [
        ['Apply', ['Derivative', 'ImaginaryUnit', 4], 'x'],
        '\\operatorname{Apply}(\\operatorname{Derivative}(\\imaginaryI, 4), x)',
      ],
      [
        ['Apply', ['Derivative', 'NaN', 4], 'x'],
        '\\operatorname{Apply}(\\operatorname{Derivative}(\\operatorname{NaN}, 4), x)',
      ],
      // Prime marks before an argument list read back for any name
      [
        ['Apply', ['Derivative', 'ExponentialE', 2], 'x'],
        '\\exponentialE^{\\doubleprime}(x)',
      ],
    ] as [MathJsonExpression, string][]) {
      const { latex, json } = lagrangeRoundTrip(expr);
      expect(latex).toBe(expected);
      expect(json).toEqual(expr);
    }
  });

  test('the canonical derivative of e reads back (CE-3027)', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Derivative', 'ExponentialE', 4]);
    expect(ce.parse(e.latex).isSame(e)).toBe(true);
  });

  test('a logarithm keeps the Lagrange text (CE-3025)', () => {
    for (const [expr, expected] of [
      [['Derivative', 'Ln', 4], '\\ln^{(4)}'],
      [['Derivative', 'Log'], '\\log^{\\prime}'],
      [['Apply', ['Derivative', 'Ln', 4], 'x'], '\\ln^{(4)}(x)'],
      [['Apply', ['Derivative', 'Ln', 'k'], 'x'], '\\ln^{(k)}(x)'],
      [['Apply', ['Derivative', 'Lg', 2], 'x'], '\\lg^{\\doubleprime}(x)'],
      [['Apply', ['Derivative', 'Lb', 4], 'x'], '\\lb^{(4)}(x)'],
    ] as [MathJsonExpression, string][]) {
      const { latex, json } = lagrangeRoundTrip(expr);
      expect(latex).toBe(expected);
      expect(json).toEqual(expr);
    }
  });

  test('an applied lambda with an order of 4 is written as a call', () => {
    const lambda: MathJsonExpression = ['Function', ['Power', 'x', 2], 'x'];
    const expr: MathJsonExpression = ['Apply', ['Derivative', lambda, 4], 'y'];
    const { latex, json } = lagrangeRoundTrip(expr);
    expect(latex).toBe(
      '\\operatorname{Apply}(\\operatorname{Derivative}(x\\mapsto x^2, 4), y)'
    );
    expect(json).toEqual(expr);
  });

  test('an applied derivative keeps the Lagrange text', () => {
    for (const [expr, expected] of [
      [['Apply', ['Derivative', 'f', 4], 'x'], 'f^{(4)}(x)'],
      [['Apply', ['Derivative', 'f', 'k'], 'x'], 'f^{(k)}(x)'],
      [['Apply', ['Derivative', 'f', 2], 'x'], 'f^{\\doubleprime}(x)'],
    ] as [MathJsonExpression, string][]) {
      const { latex, json } = lagrangeRoundTrip(expr);
      expect(latex).toBe(expected);
      expect(json).toEqual(expr);
    }
  });

  test('the canonical form reads back', () => {
    for (const expr of [
      ['Derivative', 'f', 4],
      ['Derivative', 'f', 'k'],
      ['Derivative', 'f'],
      ['Apply', ['Derivative', 'f', 4], 'x'],
      ['Prime', 'f', 4],
      ['Prime', 'f', 'k'],
    ] as MathJsonExpression[]) {
      // `isSame` compares symbols of one engine, so the parse uses the same
      // engine; the raw tests above read the text in a new engine.
      const ce = new ComputeEngine();
      const e = ce.box(expr);
      expect(ce.parse(e.latex).isSame(e)).toBe(true);
    }
  });

  test('a Derivative entry that a host replaced is used inside Apply', () => {
    // The replaced entry gives a "Duplicate definition" warning.
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const ce = new ComputeEngine();
      ce.latexSyntax!.addEntries!([
        {
          name: 'Derivative',
          serialize: (serializer, expr) =>
            `D_{${serializer.serialize((expr as readonly MathJsonExpression[])[1])}}`,
        },
      ]);
      expect(
        ce.box(['Apply', ['Derivative', 'f', 2], 'x'], { form: 'raw' }).latex
      ).toBe('D_{f}(x)');
      expect(
        ce.box(['Apply', ['Derivative', 'Ln', 4], 'x'], { form: 'raw' }).latex
      ).toBe('D_{\\ln}(x)');
    } finally {
      spy.mockRestore();
    }
  });
});

// CE-3025. A prime mark or a Lagrange order after `\ln`, `\log`, `\lg` or
// `\lb` is a derivative of the logarithm, as after `\sin`. Another
// superscript is still an exponent or an inverse.
describe('DERIVATIVE OF A LOGARITHM IN LAGRANGE NOTATION (CE-3025)', () => {
  const raw = (latex: string) =>
    new ComputeEngine().parse(latex, { form: 'raw' }).json;

  test.each([
    ['\\ln^{(4)}(x)', ['Apply', ['Derivative', 'Ln', 4], 'x']],
    ['\\ln^{\\prime}(x)', ['Apply', ['Derivative', 'Ln', 1], 'x']],
    ['\\ln^{\\prime} x', ['Apply', ['Derivative', 'Ln'], 'x']],
    ["\\ln'(x)", ['Apply', ['Derivative', 'Ln', 1], 'x']],
    ['\\log^{\\prime\\prime}(x)', ['Apply', ['Derivative', 'Log', 2], 'x']],
    ['\\lg^{\\prime}(x)', ['Apply', ['Derivative', 'Lg', 1], 'x']],
    ['\\lb^{(4)}(x)', ['Apply', ['Derivative', 'Lb', 4], 'x']],
    ['\\operatorname{ln}^{(3)}(x)', ['Apply', ['Derivative', 'Ln', 3], 'x']],
    ['\\ln^{(4)}', ['Derivative', 'Ln', 4]],
    ['\\ln^{\\prime}', ['Derivative', 'Ln']],
    ['\\lg^{(2)}', ['Derivative', 'Lg', 2]],
    [
      '\\ln^{\\prime}(x)^2',
      ['Power', ['Apply', ['Derivative', 'Ln', 1], 'x'], 2],
    ],
    ['\\ln^{(4)} x+1', ['Add', ['Apply', ['Derivative', 'Ln', 4], 'x'], 1]],
  ] as [string, MathJsonExpression][])('%s', (latex, expected) => {
    expect(raw(latex)).toEqual(expected);
  });

  test('another superscript is an exponent or an inverse', () => {
    expect(raw('\\ln^2 x')).toEqual(['Power', ['Ln', 'x'], 2]);
    expect(raw('\\ln^{-1} x')).toEqual(['Exp', 'x']);
    expect(raw('\\lg^2 x')).toEqual(['Power', ['Log', 'x', 10], 2]);
    expect(raw('\\ln!')).toEqual(['Factorial', 'Ln']);
  });

  test('with bareLogBase e, a bare \\log is the natural logarithm', () => {
    const ce = new ComputeEngine();
    expect(
      ce.parse('\\log^{(4)}(x)', { bareLogBase: 'e', form: 'raw' }).json
    ).toEqual(['Apply', ['Derivative', 'Ln', 4], 'x']);
  });

  test('the derivative evaluates', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\ln^{\\prime}(2)').evaluate().json).toEqual([
      'Rational',
      1,
      2,
    ]);
    expect(ce.parse('\\ln^{(2)}(2)').evaluate().json).toEqual([
      'Rational',
      -1,
      4,
    ]);
  });
});

describe('PRIME OF A NAME WITH AN ORDER OF 4 OR MORE (CE-1764)', () => {
  test('the parse of four prime marks reads back', () => {
    const ce = new ComputeEngine();
    const e = ce.parse("f''''");
    expect(e.json).toEqual(['Prime', 'f', 4]);
    expect(e.latex).toBe('\\operatorname{Prime}(f, 4)');
    expect(new ComputeEngine().parse(e.latex).json).toEqual(e.json);
  });

  test('a symbolic order is kept', () => {
    const { latex, json } = lagrangeRoundTrip(['Prime', 'f', 'k']);
    expect(latex).toBe('\\operatorname{Prime}(f, k)');
    expect(json).toEqual(['Prime', 'f', 'k']);
  });

  test('an order of 1 to 3 keeps the prime marks', () => {
    expect(lagrangeRoundTrip(['Prime', 'f', 2])).toEqual({
      latex: 'f^{\\doubleprime}',
      json: ['Prime', 'f', 2],
    });
  });
});
