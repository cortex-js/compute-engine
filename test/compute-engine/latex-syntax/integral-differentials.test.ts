import { ComputeEngine } from '../../../src/compute-engine';
import { operator } from '../../../src/math-json/utils';
import { latexForm } from '../../latex-function-form';

// CE-1030: the differential of an integral can be at the end of the last
// factor of a product: `\int_1^2 2\frac{dx}{x}`, `\int 3(x\,dx)`. Before the
// fix, the parser searched only the end of the product, found no
// differential, and the canonical form took the free symbol `d` as the
// integration variable: `\int_1^2 2\frac{dx}{x}` evaluated to 3, not 2 ln 2.
describe('a differential in the last factor of a product (CE-1030)', () => {
  const ce = new ComputeEngine();
  const raw = (s: string) => ce.parse(s, { form: 'raw' }).json;
  const value = (s: string) => ce.parse(s).evaluate().json;

  test('a constant before a fraction that holds the differential', () => {
    expect(raw('\\int_1^2 2\\frac{dx}{x}')).toEqual(
      latexForm([
        'Integrate',
        ['Multiply', 2, ['Divide', 1, 'x']],
        ['Tuple', 'x', 1, 2],
      ])
    );
    expect(value('\\int_1^2 2\\frac{dx}{x}')).toEqual(
      value('\\int_1^2 \\frac{2dx}{x}')
    );
    expect(value('\\int_1^2 2\\frac{dx}{x}')).toEqual([
      'Multiply',
      2,
      ['Ln', 2],
    ]);
  });

  test('an indefinite integral', () => {
    expect(value('\\int 2\\frac{dx}{x}')).toEqual([
      'Multiply',
      2,
      ['Ln', ['Abs', 'x']],
    ]);
  });

  test('the numerator keeps its other factors', () => {
    expect(raw('\\int_0^1 2\\frac{x dx}{3}')).toEqual(
      latexForm([
        'Integrate',
        ['Multiply', 2, ['Divide', 'x', 3]],
        ['Tuple', 'x', 0, 1],
      ])
    );
    expect(value('\\int_0^1 2\\frac{x dx}{3}')).toEqual(['Rational', 1, 3]);
  });

  test('an explicit product and a negative constant', () => {
    expect(value('\\int_1^2 2\\cdot\\frac{dx}{x}')).toEqual([
      'Multiply',
      2,
      ['Ln', 2],
    ]);
    expect(value('\\int_1^2 -2\\frac{dx}{x}')).toEqual([
      'Multiply',
      -2,
      ['Ln', 2],
    ]);
  });

  test('a variable before the fraction', () => {
    expect(value('\\int_1^2 x\\frac{dx}{x^2}')).toEqual(['Ln', 2]);
  });

  test('a term after the integral', () => {
    expect(raw('\\int_1^2 2\\frac{dx}{x} + 1')).toEqual(
      latexForm([
        'Add',
        [
          'Integrate',
          ['Multiply', 2, ['Divide', 1, 'x']],
          ['Tuple', 'x', 1, 2],
        ],
        1,
      ])
    );
  });

  test('the differential in parentheses at the end of a product', () => {
    expect(raw('\\int_0^1 3(x dx)')).toEqual(
      latexForm([
        'Integrate',
        ['InvisibleOperator', 3, ['Delimiter', 'x']],
        ['Tuple', 'x', 0, 1],
      ])
    );
    expect(value('\\int_0^1 3(x dx)')).toEqual(['Rational', 3, 2]);
    // Parentheses that hold only the differential after a number are
    // removed.
    expect(raw('\\int_0^1 3(dx)')).toEqual(
      latexForm(['Integrate', 3, ['Tuple', 'x', 0, 1]])
    );
    expect(value('\\int_0^1 3(dx)')).toEqual(3);
  });

  test('an integer before a numeric fraction is a product, not a mixed number', () => {
    // `2\frac{1}{3}` is the mixed number 7/3, but `2\frac{dx}{3}` is 2/3.
    expect(raw('\\int_0^1 2\\frac{dx}{3}')).toEqual(
      latexForm([
        'Integrate',
        ['Multiply', 2, ['Divide', 1, 3]],
        ['Tuple', 'x', 0, 1],
      ])
    );
    expect(value('\\int_0^1 2\\frac{dx}{3}')).toEqual(['Rational', 2, 3]);
    expect(value('\\int_0^1 -2\\frac{dx}{3}')).toEqual(['Rational', -2, 3]);
    expect(value('\\int_0^1 2\\frac{3dx}{4}')).toEqual(['Rational', 3, 2]);
  });

  test('a function call keeps its argument', () => {
    // `f(x dx)` is the call `f(x)`, not the product `f·x`.
    expect(raw('\\int_0^1 2f(x dx)')).toEqual(
      latexForm([
        'Integrate',
        ['InvisibleOperator', 2, 'f', ['Delimiter', 'x']],
        ['Tuple', 'x', 0, 1],
      ])
    );
    expect(ce.parse('\\int_0^1 2f(x dx)').json).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', 2, ['f', 'x']]], 'x'],
      ['Limits', 'x', 0, 1],
    ]);
    // Parentheses that hold only the differential after a symbol are not
    // taken out: `f` can be a function, and removing them would leave `2f`.
    expect(raw('\\int_0^1 2f(dx)')).toEqual([
      'Integrate',
      [
        'InvisibleOperator',
        2,
        'f',
        ['Delimiter', ['InvisibleOperator', 'd', 'x']],
      ],
      ['Tuple', 'Nothing', 0, 1],
    ]);
  });

  test('a function argument that is only the differential is not taken out', () => {
    // Taking `dx` out of `\sin(dx)` would leave `\sin` with no argument.
    const json = raw('\\int_0^1 2x\\sin(dx)');
    expect(json).toEqual([
      'Integrate',
      ['InvisibleOperator', 2, 'x', ['Sin', ['InvisibleOperator', 'd', 'x']]],
      ['Tuple', 'Nothing', 0, 1],
    ]);
  });

  test('a differential at the end of a denominator is still an error', () => {
    expect(raw('\\int_1^2 2\\frac{x}{3dx}')).toEqual([
      'Integrate',
      [
        'InvisibleOperator',
        2,
        ['Divide', 'x', ['Error', "'unexpected-differential'"]],
      ],
      ['Tuple', 'Nothing', 1, 2],
    ]);
  });
});

// CE-1045: the parser searches a product for the differential of an integral
// only at the end of the product and in its last factor. When a factor that
// holds the differential is followed by another factor
// (`\int_1^2 \frac{dx}{x}\cdot 2`), no differential was found, the `d` stayed
// a free symbol, and the canonical form took it as the integration variable:
// the integral evaluated to 3, not 2 ln 2. Now such a factor is replaced by an
// `unexpected-differential` error, as a differential at the end of a
// denominator is, and the expression is not valid.
describe('a differential in a factor before another factor (CE-1045)', () => {
  const ce = new ComputeEngine();
  const raw = (s: string) => ce.parse(s, { form: 'raw' }).json;
  const ERROR = ['Error', "'unexpected-differential'"];

  test('a fraction with the differential before an explicit product', () => {
    expect(raw('\\int_1^2 \\frac{dx}{x}\\cdot 2')).toEqual([
      'Integrate',
      ['Multiply', ERROR, 2],
      ['Tuple', 'Nothing', 1, 2],
    ]);
    const expr = ce.parse('\\int_1^2 \\frac{dx}{x}\\cdot 2');
    expect(expr.isValid).toBe(false);
    expect(expr.evaluate().operator).toBe('Error');
  });

  test('a fraction with the differential before an invisible product', () => {
    expect(raw('\\int_1^2 \\frac{dx}{x} 2')).toEqual([
      'Integrate',
      ['InvisibleOperator', ERROR, 2],
      ['Tuple', 'Nothing', 1, 2],
    ]);
    expect(ce.parse('\\int_1^2 \\frac{dx}{x} 2').isValid).toBe(false);
  });

  test('the differential in parentheses before another factor', () => {
    expect(raw('\\int_0^1 (x\\,dx) 3')).toEqual([
      'Integrate',
      ['InvisibleOperator', ERROR, 3],
      ['Tuple', 'Nothing', 0, 1],
    ]);
  });

  test('a product inside the last factor', () => {
    expect(raw('\\int_0^1 2(\\frac{dx}{x} 3)')).toEqual([
      'Integrate',
      ['InvisibleOperator', 2, ['Delimiter', ['InvisibleOperator', ERROR, 3]]],
      ['Tuple', 'Nothing', 0, 1],
    ]);
  });

  test('a term after the product', () => {
    expect(ce.parse('\\int_0^1 \\frac{dx}{x}\\cdot 2 + 1').isValid).toBe(
      false
    );
  });

  test('the differential in the last factor is still taken out', () => {
    expect(ce.parse('\\int_1^2 2\\frac{dx}{x}').evaluate().json).toEqual([
      'Multiply',
      2,
      ['Ln', 2],
    ]);
  });

  test('parentheses after a symbol that hold more than the differential', () => {
    // `parseSubintegrand()` takes the differential out of `x(x\,dx)` when it
    // is the last factor, so before another factor it is misplaced.
    expect(raw('\\int_1^2 x(x\\,dx) 2')).toEqual([
      'Integrate',
      ['InvisibleOperator', 'x', ERROR, 2],
      ['Tuple', 'Nothing', 1, 2],
    ]);
    expect(ce.parse('\\int_1^2 f(x\\,dx) 2').isValid).toBe(false);
  });

  test('an inner integral that takes the differential of the last factor', () => {
    // The inner integral takes `dy`; the outer one finds no differential,
    // and `\frac{dx}{x}` before the last factor is misplaced.
    expect(
      ce.parse('\\int_1^2\\int_1^3 \\frac{dx}{x}\\frac{dy}{y}').isValid
    ).toBe(false);
  });

  test('a double integral sign that finds one of its two differentials', () => {
    expect(raw('\\iint_1^2 \\frac{dx}{x}\\frac{dy}{y}')).toEqual(
      latexForm([
        'Integrate',
        ['Multiply', ERROR, ['Divide', 1, 'y']],
        ['Tuple', 'y', 1, 2],
      ])
    );
  });

  test('parentheses after a symbol are a call, not a misplaced differential', () => {
    // `f(dx)` can be a call of the function `f`: parentheses that hold only
    // the differential after a symbol are not marked, as they are not taken
    // out when they are the last factor.
    expect(raw('\\int_0^1 f(dx) 2')).toEqual([
      'Integrate',
      [
        'InvisibleOperator',
        'f',
        ['Delimiter', ['InvisibleOperator', 'd', 'x']],
        2,
      ],
      ['Tuple', 'Nothing', 0, 1],
    ]);
  });
});

// CE-1162: a double integral with one differential in a fraction and the
// other after the integrand gives the same parse as the spelling with both
// differentials after the integrand.
//
// - With two signs on one command (`\iint`) and one differential after the
//   integrand, the integrand is searched for the other one, which comes first
//   in the written order.
// - With two `\int` commands, the inner integral reads the differential after
//   the integrand and keeps its body as parsed. It also records the reading
//   with the differential of the fraction, and the outer integral, which has
//   no differential of its own, takes the last one.
//
// An integral with one differential for each sign and no enclosing integral
// keeps a `d` before a variable as a symbol (CE-1123).
//
// The file also holds the test of CE-1032: a differential written with
// `\differentialD` inside a fraction.
describe('a differential in a fraction and one after the integrand (CE-1162)', () => {
  const ce = new ComputeEngine();
  const raw = (s: string) => ce.parse(s, { form: 'raw' }).json;

  /** The names of the `undeclared-symbol` diagnostics of `latex`, read with a
   * new engine so that no earlier parse has declared a symbol. */
  function undeclaredNames(latex: string): unknown[] {
    const expr = new ComputeEngine().parse(latex, { diagnostics: true });
    return (expr.parseDiagnostics ?? [])
      .filter((d) => d.code === 'undeclared-symbol')
      .map((d) => d.detail?.name);
  }

  test('two integral commands', () => {
    expect(raw('\\int_3^4\\int_1^2 \\frac{dx}{x}\\,dy')).toEqual(
      raw('\\int_3^4\\int_1^2 \\frac{1}{x}\\,dx\\,dy')
    );
    expect(
      new ComputeEngine()
        .parse('\\int_3^4\\int_1^2 \\frac{dx}{x}\\,dy')
        .evaluate()
        .toString()
    ).toBe('ln(2)');
    expect(undeclaredNames('\\int_3^4\\int_1^2 \\frac{dx}{x}\\,dy')).toEqual(
      []
    );
    // A term after the inner integrand, in a brace group, is outside the
    // inner integral: its `x` is free
    expect(
      undeclaredNames('\\int_3^4\\int_1^2 {\\frac{dx\\,dy}{xy} + x}')
    ).toEqual(['x']);
  });

  test('one command with two signs', () => {
    expect(raw('\\iint_1^2 \\frac{dx}{x}\\,dy')).toEqual(
      raw('\\iint_1^2 \\frac{1}{x}\\,dx\\,dy')
    );
    expect(undeclaredNames('\\iint_1^2 \\frac{dx}{x}\\,dy')).toEqual([]);
  });

  test('a factor before and a term after the integrals', () => {
    expect(raw('2\\int_3^4\\int_1^2 \\frac{dx}{x}\\,dy + 5')).toEqual(
      raw('2\\int_3^4\\int_1^2 \\frac{1}{x}\\,dx\\,dy + 5')
    );
  });

  // CE-1032: the differential operator of MathLive, `\differentialD`, is
  // read in a fraction as `d` and `\mathrm{d}` are.
  test('a differential written \\differentialD in a fraction (CE-1032)', () => {
    expect(raw('\\int_1^2 \\frac{\\differentialD x}{x}')).toEqual(
      raw('\\int_1^2 \\frac{1}{x}\\,\\differentialD x')
    );
    expect(
      new ComputeEngine()
        .parse('\\int_1^2 \\frac{\\differentialD x}{x}')
        .evaluate()
        .toString()
    ).toBe('ln(2)');
    // A derivative in Leibniz notation with the same command
    expect(raw('\\frac{\\differentialD}{\\differentialD x}x^2')).toEqual(
      latexForm(['D', ['Power', 'x', 2], 'x'])
    );
  });

  test('an enclosing integral with a differential of its own does not take one', () => {
    // The outer integral has `dz` after the 1: the inner integral keeps its
    // body as parsed, and the 1 is in the integrand of the outer integral
    expect(raw('\\int_0^1 \\int_0^2 \\frac{dx}{x}\\,dy + 1\\,dz')).toEqual(
      latexForm([
        'Integrate',
        [
          'Add',
          [
            'Integrate',
            ['Divide', ['InvisibleOperator', 'd', 'x'], 'x'],
            ['Tuple', 'y', 0, 2],
          ],
          1,
        ],
        ['Tuple', 'z', 0, 1],
      ])
    );
    // The same with two inner integrals before `dz`, and with a term whose
    // `d` is not a differential
    expect(
      operator(
        raw(
          '\\int_0^1 \\int_1^2 \\frac{dx}{x}\\,dy + \\int_3^4 \\frac{du}{u}\\,dv + 1\\,dz'
        )
      )
    ).toBe('Integrate');
    expect(
      raw('\\int_3^4\\int_1^2 \\frac{dx}{x}\\,dy + d{2} + 1\\,dz')
    ).toEqual(
      latexForm([
        'Integrate',
        [
          'Add',
          [
            'Integrate',
            ['Divide', ['InvisibleOperator', 'd', 'x'], 'x'],
            ['Tuple', 'y', 1, 2],
          ],
          ['InvisibleOperator', 'd', 2],
          1,
        ],
        ['Tuple', 'z', 3, 4],
      ])
    );
    // The differential of the outer integral in its other spellings
    const withDz = raw('\\int_3^4\\int_1^2 \\frac{dx}{x}\\,dy + 1\\,dz');
    for (const dz of ['\\mathrm{d}z', '\\operatorname{d}z', '\\differentialD z'])
      expect(raw(`\\int_3^4\\int_1^2 \\frac{dx}{x}\\,dy + 1\\,${dz}`)).toEqual(
        withDz
      );
    // A relation ends the body: the differential after it is not this
    // integral's, and the 1 is outside the integrals
    expect(
      raw('\\int_3^5\\int_1^2 \\frac{dx}{x}\\,dy + 1 \\approx \\int_0^1 z\\,dz')
    ).toEqual(
      raw('\\int_3^5\\int_1^2 \\frac{1}{x}\\,dx\\,dy + 1 \\approx \\int_0^1 z\\,dz')
    );
    // A later differential of another inner integral: the outer integral
    // takes no differential, as it has none
    expect(
      raw('\\int_0^2 \\int_1^2 \\frac{dx}{x}\\,dy + \\int_3^4 u\\,du')
    ).toEqual(
      latexForm([
        'Integrate',
        [
          'Add',
          [
            'Integrate',
            ['Divide', ['InvisibleOperator', 'd', 'x'], 'x'],
            ['Tuple', 'y', 1, 2],
          ],
          ['Integrate', 'u', ['Tuple', 'u', 3, 4]],
        ],
        ['Tuple', 'Nothing', 0, 2],
      ])
    );
    // A `d` at the end of the input is a symbol, and the parse ends
    expect(raw('\\int_0^1 \\int_0^2 \\frac{dx}{x}\\,dy + d')).toEqual([
      'Add',
      raw('\\int_0^1 \\int_0^2 \\frac{1}{x}\\,dx\\,dy'),
      'd',
    ]);
    // A `dy` in a term of a sum is a product with a coefficient `d`
    expect(raw('\\int_0^1\\int_0^1 (c+dy)\\,dx')).toEqual(
      latexForm([
        'Integrate',
        [
          'Integrate',
          ['Delimiter', ['Add', 'c', ['InvisibleOperator', 'd', 'y']]],
          ['Tuple', 'x', 0, 1],
        ],
        ['Tuple', 'Nothing', 0, 1],
      ])
    );
    // Two differentials in the fraction are more than one enclosing sign
    // takes: the inner body is kept as parsed
    expect(raw('\\int_3^4\\int_1^2 \\frac{dx\\,dz}{x}\\,dy')).toEqual(
      latexForm([
        'Integrate',
        [
          'Integrate',
          [
            'Divide',
            ['InvisibleOperator', 'd', 'x', ['HorizontalSpacing', 3], 'd', 'z'],
            'x',
          ],
          ['Tuple', 'y', 1, 2],
        ],
        ['Tuple', 'Nothing', 3, 4],
      ])
    );
  });

  test('with no enclosing integral, the d stays a symbol (CE-1123)', () => {
    expect(raw('\\int_1^2 \\frac{dx}{x}\\,dy')).toEqual(
      latexForm([
        'Integrate',
        ['Divide', ['InvisibleOperator', 'd', 'x'], 'x'],
        ['Tuple', 'y', 1, 2],
      ])
    );
  });
});
