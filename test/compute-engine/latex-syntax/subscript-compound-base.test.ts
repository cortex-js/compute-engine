import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

/**
 * The base of a `Subscript` is written in parentheses when it is compound, as
 * the base of a power is. A subscript binds to the last token before it, so
 * without the parentheses `Subscript(x+1, 2)` was written `x+1_{2}`, which
 * reads back as `x + BaseForm(1, 2)`.
 */

const ce = new ComputeEngine();

describe('SUBSCRIPT OF A COMPOUND BASE', () => {
  test.each<[MathJsonExpression, string]>([
    [['Subscript', ['Add', 'x', 1], 2], '(x+1)_{2}'],
    [['Subscript', ['Subtract', 'a', 'b'], 'k'], '(a-b)_{k}'],
    [['Subscript', ['Multiply', 2, 'x'], 1], '(2x)_{1}'],
    [['Subscript', ['Negate', 'x'], 1], '(-x)_{1}'],
    [['Subscript', -2, 'k'], '(-2)_{k}'],
    [['Subscript', ['Power', 'x', 2], 1], '(x^2)_{1}'],
    [['Subscript', ['Divide', 'x', 'y'], 1], '(\\frac{x}{y})_{1}'],
    [['Subscript', ['Rational', 1, 2], 3], '(\\frac{1}{2})_{3}'],
    [['Subscript', ['Factorial', 'n'], 1], '(n!)_{1}'],
  ])('%j is written %s and reads back', (input, latex) => {
    const expr = ce.box(input);
    expect(expr.toLatex()).toBe(latex);
    expect(ce.parse(latex).json).toEqual(expr.json);
  });

  // A base that is a symbol, a number, or ends with a closing delimiter is
  // not fenced
  test.each<[MathJsonExpression, string]>([
    [['Subscript', 'A', ['Add', 'n', 1]], 'A_{n+1}'],
    [['Subscript', 1.5, 'k'], '1.5_{k}'],
    [['Subscript', ['Sin', 'x'], 1], '\\sin(x)_{1}'],
    [['Subscript', ['Sqrt', 'x'], 1], '\\sqrt{x}_{1}'],
    [['Subscript', ['Abs', 'x'], 1], '\\left|x\\right|_{1}'],
    [['Subscript', ['Set', 1, 2], 1], '\\lbrace1, 2\\rbrace_{1}'],
    // The conjugate of a number is braced, so that it does not read as a
    // residue class
    [['Subscript', ['Conjugate', 3], 5], '{\\overline{3}}_{5}'],
  ])('%j is written %s and reads back', (input, latex) => {
    const expr = ce.box(input);
    expect(expr.toLatex()).toBe(latex);
    expect(ce.parse(latex).json).toEqual(expr.json);
  });

  // The fence of a negative number uses the configured group style, as the
  // fence of a compound base does
  test.each<[MathJsonExpression, string]>([
    [['Subscript', -2, 'k'], '\\Bigl(-2\\Bigr)_{k}'],
    [['Subscript', ['Add', 'x', 1], 2], '\\Bigl(x+1\\Bigr)_{2}'],
  ])('with the big group style, %j is written %s', (input, latex) => {
    const expr = ce.box(input);
    expect(expr.toLatex({ groupStyle: () => 'big' })).toBe(latex);
    expect(ce.parse(latex).json).toEqual(expr.json);
  });

  test('a solidus fraction as a base is fenced', () => {
    const expr = ce.box(['Subscript', ['Divide', 'x', 'y'], 1]);
    const latex = expr.toLatex({ fractionStyle: () => 'inline-solidus' });
    expect(latex).toBe('(x/y)_{1}');
    expect(ce.parse(latex).json).toEqual(expr.json);
  });
});

/**
 * A function application written as a name followed by a parenthesized
 * argument list is fenced when the parser reads the name as a symbol: on a
 * new engine where `g` is not declared, `g(x+1)_{k}` reads back as the
 * product of `g` and `Subscript((x+1), k)`. A base that ends with a
 * superscript is fenced too: `\exponentialE^{x}_{1}` reads back as
 * `Power(Subscript(e, 1), x)`. A function whose LaTeX command parses its own
 * arguments (`\sin`, `\max`) is not fenced.
 */
describe('SUBSCRIPT OF A FUNCTION APPLICATION', () => {
  test.each<[MathJsonExpression, string]>([
    [['Subscript', ['g', ['Add', 'x', 1]], 'k'], '(g(x+1))_{k}'],
    [['Subscript', ['Overline', 'x'], 1], '(\\operatorname{Overline}(x))_{1}'],
    [['Subscript', ['Gamma', 'x'], 1], '(\\Gamma(x))_{1}'],
    [['Subscript', ['Exp', 'x'], 1], '(\\exponentialE^{x})_{1}'],
    [['Subscript', ['Sin', 'x'], 1], '\\sin(x)_{1}'],
    [['Subscript', ['Max', 'x', 'y'], 1], '\\max(x, y)_{1}'],
  ])('%j is written %s and reads back on a new engine', (input, latex) => {
    const expr = new ComputeEngine().box(input);
    expect(expr.toLatex()).toBe(latex);
    expect(new ComputeEngine().parse(latex).json).toEqual(expr.json);
  });
});

/**
 * A subscript with several indices is written with commas. The `Sequence`
 * serializer juxtaposes its operands with a space, and `A_{n m}` reads back
 * as the symbol `A_nm`, `A_{\imaginaryI j}` as the symbol
 * `A_ImaginaryUnitj`.
 */
describe('F39: SUBSCRIPT WITH SEVERAL INDICES', () => {
  test.each<[string, string]>([
    ['A_{i,j}', 'A_{\\imaginaryI, j}'],
    ['A_{n,m}', 'A_{n, m}'],
    ['M_{1,2}', 'M_{1, 2}'],
    ['x_{n,m+1}', 'x_{n, m+1}'],
    ['A_{n,m,k}', 'A_{n, m, k}'],
  ])('%s is written %s and reads back', (input, latex) => {
    const expr = ce.parse(input);
    expect(expr.latex).toBe(latex);
    expect(ce.parse(latex).isSame(expr)).toBe(true);
  });

  test('A single index is written without a comma', () => {
    expect(ce.parse('A_{n+1}').latex).toBe('A_{n+1}');
    expect(ce.parse('A_n').latex).toBe('A_{n}');
  });

  test('A nested Sequence index is flattened', () => {
    const expr = ce.box([
      'Subscript',
      'A',
      ['Sequence', ['Sequence', 'a', 'b'], 'c'],
    ]);
    expect(expr.latex).toBe('A_{a, b, c}');
  });

  test('An indexed collection with two indices is written with brackets', () => {
    const expr = ce.box(['At', 'A', 'n', 'm']);
    expect(expr.latex).toBe('A[n, m]');
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
  });
});

/**
 * CE-1613. Inside a subscript, the parser joins a numeral and its own
 * subscript into the name of a symbol: `x_{101010_{2}}` reads as the symbol
 * `x_101010_2`. An index that is a numeral in another base is braced.
 */
describe('CE-1613: SUBSCRIPT WHOSE INDEX IS IN ANOTHER BASE', () => {
  test.each<[MathJsonExpression, string]>([
    [['Subscript', 'x', ['BaseForm', 42, 2]], 'x_{{101010_{2}}}'],
    [['Subscript', 'x', ['BaseForm', ['Add', 'b', 2], 'b']], 'x_{{12_{b}}}'],
  ])('%j is written %s and reads back', (input, latex) => {
    const expr = ce.box(input);
    expect(expr.latex).toBe(latex);
    expect(ce.parse(latex).json).toEqual(expr.json);
  });

  test('An index with a letter digit reads back as the number', () => {
    // `\text{2a}_{16}` reads back as the number 42 (CE-1400), so the index
    // reads back as `x_42`, and not as the symbol `x_twoa_16`
    const expr = ce.box(['Subscript', 'x', ['BaseForm', 42, 16]]);
    expect(expr.latex).toBe('x_{{\\text{2a}_{16}}}');
    expect(ce.parse(expr.latex).json).toEqual('x_42');
  });

  test.each<[MathJsonExpression, string]>([
    // The functional form and a compound index already read back
    [
      ['Subscript', 'x', ['BaseForm', 42, 100]],
      'x_{\\operatorname{BaseForm}(42, 100)}',
    ],
    [['Subscript', 'x', ['Add', ['BaseForm', 42, 2], 1]], 'x_{101010_{2}+1}'],
    [['Subscript', 'x', ['Sequence', ['BaseForm', 42, 2], 3]], 'x_{101010_{2}, 3}'],
  ])('%j is written %s without braces', (input, latex) => {
    const expr = ce.box(input, { canonical: false });
    expect(expr.latex).toBe(latex);
    expect(ce.parse(latex).isSame(ce.box(input))).toBe(true);
  });
});
