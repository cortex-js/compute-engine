import { Expression } from '../../../src/math-json/types.ts';
import { engine as ce, latex, check } from '../../utils';
import { ComputeEngine } from '../../../src/compute-engine';
import { latexForm } from '../../latex-function-form';

describe('OPERATOR oprel', () => {
  test('x=1', () =>
    expect(ce.parse('x=1', { form: 'raw' }).json).toEqual(['Equal', 'x', 1]));
  test('x=1+1', () =>
    expect(check('x=1+1')).toMatchInlineSnapshot(`
      box       = ["Equal", "x", ["Add", 1, 1]]
      canonical = ["Equal", "x", 2]
    `));
  test('x+y=1+1', () =>
    expect(check('x+y=1+1')).toMatchInlineSnapshot(`
      box       = ["Equal", ["Add", "x", "y"], ["Add", 1, 1]]
      canonical = ["Equal", ["Add", "x", "y"], 2]
    `));

  test('x<1', () =>
    expect(ce.parse('x<1', { form: 'raw' }).json).toEqual(['Less', 'x', 1]));
  test('x<1+1', () =>
    expect(check('x<1+1')).toMatchInlineSnapshot(`
      box       = ["Less", "x", ["Add", 1, 1]]
      canonical = ["Less", "x", 2]
    `));
  test('x+y<1+1', () =>
    expect(check('x+y<1+1')).toMatchInlineSnapshot(`
      box       = ["Less", ["Add", "x", "y"], ["Add", 1, 1]]
      canonical = ["Less", ["Add", "x", "y"], 2]
    `));

  test('x>=1', () =>
    expect(check('x>=1')).toMatchInlineSnapshot(`
      box       = ["GreaterEqual", "x", 1]
      canonical = ["LessEqual", 1, "x"]
    `));
  test('x>=1+1', () =>
    expect(check('x>=1+1')).toMatchInlineSnapshot(`
      box       = ["GreaterEqual", "x", ["Add", 1, 1]]
      canonical = ["LessEqual", 2, "x"]
    `));
  test('x+y>=1+1', () =>
    expect(check('x+y>=1+1')).toMatchInlineSnapshot(`
      box       = ["GreaterEqual", ["Add", "x", "y"], ["Add", 1, 1]]
      canonical = ["LessEqual", 2, ["Add", "x", "y"]]
    `));

  // `\ne` and `\neq` both parse to NotEqual (`\neq` is a parse-only alias).
  test('x \\ne 1', () =>
    expect(ce.parse('x \\ne 1').json).toEqual(['NotEqual', 'x', 1]));
  test('x \\neq 1', () =>
    expect(ce.parse('x \\neq 1').json).toEqual(['NotEqual', 'x', 1]));
});

describe('OPERATOR add/subtract', () => {
  test('1+2', () =>
    expect(check('1+2')).toMatchInlineSnapshot(`
      box       = ["Add", 1, 2]
      canonical = 3
    `));

  test('1+2+3', () =>
    expect(check('1+2+3')).toMatchInlineSnapshot(`
      box       = ["Add", 1, 2, 3]
      canonical = 6
    `));

  test('1+(2+3)', () =>
    expect(check('1+(2+3)')).toMatchInlineSnapshot(`
      box       = ["Add", 1, ["Delimiter", ["Add", 2, 3]]]
      canonical = 6
    `));

  test('1-2', () =>
    expect(check('1-2')).toMatchInlineSnapshot(`
      box       = ["Subtract", 1, 2]
      canonical = -1
    `));

  test('-1-2', () =>
    expect(check('-1-2')).toMatchInlineSnapshot(`
      box       = ["Subtract", -1, 2]
      canonical = -3
    `));

  test('1+\\infty', () =>
    expect(check('1+\\infty')).toMatchInlineSnapshot(`
      box       = ["Add", 1, "PositiveInfinity"]
      simplify  = +oo
    `));
});

describe('OPERATOR invisible', () => {
  test('2^{3}4+5 // Invisible operator', () =>
    expect(check('2^{3}4+5')).toMatchInlineSnapshot(`
      box       = ["Add", ["InvisibleOperator", ["Power", 2, 3], 4], 5]
      canonical = 37
    `));

  test('2xyz // Invisible operator', () =>
    expect(check('2xyz')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", 2, "x", "y", "z"]
      canonical = ["Multiply", 2, "x", "y", "z"]
    `));
  test('x2z // Invisible operator', () =>
    expect(check('x2z')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", "x", 2, "z"]
      canonical = ["Multiply", 2, "x", "z"]
    `));

  test('2(xyz) // Invisible operator', () =>
    expect(check('2(xyz)')).toMatchInlineSnapshot(`
      box       = [
        "InvisibleOperator",
        2,
        ["Delimiter", ["InvisibleOperator", "x", "y", "z"]]
      ]
      canonical = ["Multiply", 2, "x", "y", "z"]
    `));

  test('q(2q) // Invisible operator as multiply', () =>
    expect(check('q(2q)')).toMatchInlineSnapshot(`
      box       = [
        "InvisibleOperator",
        "q",
        ["Delimiter", ["InvisibleOperator", 2, "q"]]
      ]
      canonical = ["Multiply", 2, "q", "q"]
      simplify  = 2q^2
    `));

  test('f(2q) // Invisible operator as a function', () =>
    expect(check('f(2q)')).toMatchInlineSnapshot(`
      box       = ["f", ["InvisibleOperator", 2, "q"]]
      canonical = ["f", ["Multiply", 2, "q"]]
    `));

  test('(abc)(xyz) // Invisible operator', () =>
    expect(check('(abc)(xyz)')).toMatchInlineSnapshot(`
      box       = [
        "InvisibleOperator",
        ["Delimiter", ["InvisibleOperator", "a", "b", "c"]],
        ["Delimiter", ["InvisibleOperator", "x", "y", "z"]]
      ]
      canonical = ["Multiply", "a", "b", "c", "x", "y", "z"]
    `));
  test('2\\frac{1}{4} // Invisible PLUS operator', () =>
    expect(check('2\\frac{1}{4}')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", 2, ["Divide", 1, 4]]
      canonical = ["Add", 2, ["Rational", 1, 4]]
      simplify  = 9/4
      eval-auto = 9/4
      eval-mach = 9/4
      N-auto    = 2.25
      N-mach    = 2.25
    `));
  test('2\\frac{a}{b} // Invisible MULTIPLY operator', () =>
    expect(check('2\\frac{a}{b}')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", 2, ["Divide", "a", "b"]]
      canonical = ["Multiply", 2, ["Divide", "a", "b"]]
      simplify  = (2a) / b
    `));

  test('2g(x,y) // Undeclared function with multiple args in invisible operator', () =>
    expect(check('2g(x,y)')).toMatchInlineSnapshot(`
      box       = [
        "InvisibleOperator",
        2,
        "g",
        ["Delimiter", ["Sequence", "x", "y"], "(,)"]
      ]
      canonical = ["Multiply", 2, ["g", "x", "y"]]
    `));
});

describe('OPERATOR prefix', () => {
  test('-1 parses as negation and canonicalizes to a negative literal', () => {
    expect(ce.parse('-1', { form: 'raw' }).json).toEqual(['Negate', 1]);
    expect(ce.parse('-1').json).toBe(-1);
  });
  test('-x // Negate', () =>
    expect(ce.parse('-x', { form: 'raw' }).json).toEqual(['Negate', 'x']));
  test('-x-1 // Negate', () =>
    expect(check('-x-1')).toMatchInlineSnapshot(
      `["Subtract", ["Negate", "x"], 1]`
    ));
  test('-x+1 // Negate', () =>
    expect(check('-x+1')).toMatchInlineSnapshot(`
      box       = ["Add", ["Negate", "x"], 1]
      canonical = ["Subtract", 1, "x"]
    `));
  test('-ab // Negate', () =>
    expect(check('-ab')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", ["Negate", "a"], "b"]
      canonical = ["Negate", ["Multiply", "a", "b"]]
    `));
  test('-(ab) // Negate', () =>
    expect(check('-(ab)')).toMatchInlineSnapshot(`
      box       = ["Negate", ["Delimiter", ["InvisibleOperator", "a", "b"]]]
      canonical = ["Negate", ["Multiply", "a", "b"]]
    `));
  // In a mathematical context `--x` reads as double negation, not a C-style
  // pre-decrement. (This also keeps serializer round-trips correct: e.g.
  // `Subtract(x, Negate(y))` serializes and re-parses without meaning change.)
  test('--x // Negate', () =>
    expect(check('--x')).toMatchInlineSnapshot(`
      box       = ["Negate", ["Negate", "x"]]
      canonical = x
    `));
  test('-(-x) // Negate', () =>
    expect(check('-(-x)')).toMatchInlineSnapshot(`
      box       = ["Negate", ["Delimiter", ["Negate", "x"]]]
      canonical = x
    `));
  test('-i // Negate', () =>
    expect(check('-i')).toMatchInlineSnapshot(`
      box       = ["Negate", "i"]
      canonical = ["Complex", 0, -1]
    `));
  test('-\\infty // Negate', () =>
    expect(check('-\\infty')).toMatchInlineSnapshot(`
      box       = ["Negate", "PositiveInfinity"]
      canonical = NegativeInfinity
    `));

  test('+1 // Infix plus', () =>
    expect(ce.parse('+1', { form: 'raw' }).json).toBe(1));
  test('+x // Infix plus', () =>
    expect(ce.parse('+x', { form: 'raw' }).json).toBe('x'));
  test('+i // Infix plus', () =>
    expect(check('+i')).toMatchInlineSnapshot(`
      box       = i
      canonical = ["Complex", 0, 1]
    `));
  test('+\\infty // Infix plus', () =>
    expect(ce.parse('+\\infty', { form: 'raw' }).json).toBe('PositiveInfinity'));
});

describe('OPERATOR infix', () => {
  test('- // Invalid negate', () =>
    expect(check('-')).toMatchInlineSnapshot(
      `invalid   =["Negate", ["Error", "'missing'", ["LatexString", "-"]]]`
    ));
  test('1- // Invalid subtract', () =>
    expect(check('1-')).toMatchInlineSnapshot(`
      invalid   =[
        "Sequence",
        1,
        ["Negate", ["Error", "'missing'", ["LatexString", "-"]]]
      ]
    `));

  test('-1+2+3-4 // Add', () =>
    expect(check('-1+2+3-4')).toMatchInlineSnapshot(`
      box       = ["Add", -1, 2, ["Subtract", 3, 4]]
      canonical = 0
    `));
  test('a-b+c+d // Add', () =>
    expect(check('a-b+c+d')).toMatchInlineSnapshot(`
      box       = ["Add", ["Subtract", "a", "b"], "c", "d"]
      canonical = ["Add", "a", ["Negate", "b"], "c", "d"]
    `));

  test('-2+3x-4', () =>
    expect(check('-2+3x-4')).toMatchInlineSnapshot(`
      box       = ["Add", -2, ["Subtract", ["InvisibleOperator", 3, "x"], 4]]
      canonical = ["Subtract", ["Multiply", 3, "x"], 6]
    `));

  test('3-1 // Subtract stays Subtract in raw JSON', () =>
    expect(ce.parse('3-1', { form: 'raw' })?.toJSON()).toEqual([
      'Subtract',
      3,
      1,
    ]));

  test('(+3)-(+1) // Subtract stays Subtract in raw JSON', () =>
    expect(ce.parse('(+3)-(+1)', { form: 'raw' })?.toJSON()).toEqual([
      'Subtract',
      ['Delimiter', 3],
      ['Delimiter', 1],
    ]));

  test('3-+1 // Subtract stays Subtract in raw JSON', () =>
    expect(ce.parse('3-+1', { form: 'raw' })?.toJSON()).toEqual([
      'Subtract',
      3,
      1,
    ]));

  test('3+-1 // Explicit plus with negative literal keeps numeric RHS in raw JSON', () =>
    expect(ce.parse('3+-1', { form: 'raw' })?.toJSON()).toEqual([
      'Add',
      3,
      -1,
    ]));
});

describe('OPERATOR multiply', () => {
  test('2\\times-x', () =>
    expect(check('2\\times-x')).toMatchInlineSnapshot(`
      box       = ["Multiply", 2, ["Negate", "x"]]
      canonical = ["Multiply", -2, "x"]
    `));
  // `evaluate()` and `.N()` leave a product of sums FACTORED — expanding is
  // `expand()`'s job, and a factored product is exactly as exact while being
  // smaller. Note `simplify` still expands (it goes through `mul()`, whose
  // distribution several normalization paths need).
  test('2(x+1)', () =>
    expect(check('2(x+1)')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", 2, ["Delimiter", ["Add", "x", 1]]]
      canonical = ["Multiply", 2, ["Add", "x", 1]]
      simplify  = 2x + 2
      eval-auto = 2(x + 1)
    `));
  test('2\\pi', () =>
    expect(check('2\\pi')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", 2, "Pi"]
      canonical = ["Multiply", 2, "Pi"]
      eval-auto = 2pi
      eval-mach = 2pi
      N-auto    = 6.28318530717958647693
      N-mach    = 6.283185307179586
    `));

  test('2\\sin(x), function apply', () =>
    expect(check('2\\sin(x)')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", 2, ["Sin", "x"]]
      canonical = ["Multiply", 2, ["Sin", "x"]]
    `));
  test('2\\sin(x)\\frac12, function apply', () =>
    expect(check('2\\sin(x)\\frac12')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", 2, ["Sin", "x"], ["Divide", 1, 2]]
      canonical = ["Sin", "x"]
    `));
  test('3\\pi5', () =>
    expect(check('3\\pi5')).toMatchInlineSnapshot(`
      box       = ["InvisibleOperator", 3, "Pi", 5]
      canonical = ["Multiply", 15, "Pi"]
      eval-auto = 15pi
      eval-mach = 15pi
      N-auto    = 47.1238898038468985769
      N-mach    = 47.12388980384689
    `));
});

describe('OPERATOR divide', () => {
  test('\\frac12', () =>
    expect(check('\\frac12')).toMatchInlineSnapshot(`
      box       = ["Divide", 1, 2]
      canonical = ["Rational", 1, 2]
      eval-auto = 1/2
      eval-mach = 1/2
      N-auto    = 0.5
      N-mach    = 0.5
    `));
  test('\\frac31', () =>
    expect(check('\\frac31')).toMatchInlineSnapshot(`
      box       = ["Divide", 3, 1]
      canonical = 3
    `));
  test('\\frac75', () =>
    expect(check('\\frac75')).toMatchInlineSnapshot(`
      box       = ["Divide", 7, 5]
      canonical = ["Rational", 7, 5]
      eval-auto = 7/5
      eval-mach = 7/5
      N-auto    = 1.4
      N-mach    = 1.4
    `));

  test('\\frac 7 5', () =>
    expect(check('\\frac 7 5')).toMatchInlineSnapshot(`
      box       = ["Divide", 7, 5]
      canonical = ["Rational", 7, 5]
      eval-auto = 7/5
      eval-mach = 7/5
      N-auto    = 1.4
      N-mach    = 1.4
    `));

  test('\\frac    7    5', () =>
    expect(check('\\frac    7    5')).toMatchInlineSnapshot(`
      box       = ["Divide", 7, 5]
      canonical = ["Rational", 7, 5]
      eval-auto = 7/5
      eval-mach = 7/5
      N-auto    = 1.4
      N-mach    = 1.4
    `));

  test('\\frac{10}{5}', () =>
    expect(check('\\frac{10}{5}')).toMatchInlineSnapshot(`
      box       = ["Divide", 10, 5]
      canonical = 2
    `));
  test('\\frac{18}{-3}', () =>
    expect(check('\\frac{18}{-3}')).toMatchInlineSnapshot(`
      box       = ["Divide", 18, -3]
      canonical = -6
    `));
  test('\\frac{-18}{-3}', () =>
    expect(check('\\frac{-18}{-3}')).toMatchInlineSnapshot(`
      box       = ["Divide", -18, -3]
      canonical = 6
    `));
});

describe('OPERATOR partial derivative', () => {
  test('\\partial f', () =>
    expect(check('\\partial f')).toMatchInlineSnapshot(
      `["PartialDerivative", "f"]`
    ));

  test('\\partial_x f', () =>
    expect(check('\\partial_x f')).toMatchInlineSnapshot(
      `["Apply", ["D", "f"], "x"]`
    ));

  test('\\partial_x f(x)', () =>
    expect(check('\\partial_x f(x)')).toMatchInlineSnapshot(`
      box       = ["Apply", ["D", ["Function", ["f", "x"], "x"]], "x"]
      eval-auto = Apply(Derivative(f, 1), x)
    `));

  test('\\frac{\\partial f}{\\partial x}', () =>
    expect(check('\\frac{\\partial f}{\\partial x}')).toMatchInlineSnapshot(
      `["Apply", ["D", "f"], "x"]`
    ));

  test('\\partial_{x,y} f(x,y)', () =>
    expect(check('\\partial_{x,y} f(x,y)')).toMatchInlineSnapshot(`
      box       = [
        "Apply",
        [
          "D",
          [
            "Function",
            ["Apply", ["D", ["Function", ["f", "x", "y"], "x"]], "x"],
            "y"
          ]
        ],
        "y"
      ]
      eval-auto = Apply(Derivative(f, 1, 1), x, y)
    `));

  test('\\partial^2_{x,y} f(x,y)', () =>
    expect(check('\\partial^2_{x,y} f(x,y)')).toMatchInlineSnapshot(`
      box       = [
        "Apply",
        [
          "D",
          [
            "Function",
            ["Apply", ["D", ["Function", ["f", "x", "y"], "x"]], "x"],
            "y"
          ]
        ],
        "y"
      ]
      eval-auto = Apply(Derivative(f, 1, 1), x, y)
    `));

  // A denominator in Euler notation (`\partial_{x,y}`) gives the variables of
  // a Leibniz derivative.
  test('\\frac{\\partial^2}{\\partial_{x,y}} f(x,y)', () =>
    expect(
      ce.parse('\\frac{\\partial^2}{\\partial_{x,y}} f(x,y)').json
    ).toEqual(latexForm(['D', ['f', 'x', 'y'], 'x', 'y'], 'canonical')));

  test('\\frac{\\partial^2 f(x, y, z)}{\\partial_{x,y}}', () =>
    expect(
      ce.parse('\\frac{\\partial^2 f(x, y, z)}{\\partial_{x,y}}').json
    ).toEqual(latexForm(['D', ['f', 'x', 'y', 'z'], 'x', 'y'], 'canonical')));

  // A chain of Euler terms gives its variables in the order written.
  test('\\frac{\\partial^3 f(x,y)}{\\partial_x^2\\partial_y}', () =>
    expect(
      ce.parse('\\frac{\\partial^3 f(x,y)}{\\partial_x^2\\partial_y}').json
    ).toEqual(latexForm(['D', ['f', 'x', 'y'], 'x', 'x', 'y'], 'canonical')));

  // The degree of the numerator is the order of a single variable, as in
  // `\frac{\partial^2}{\partial x} x^3`.
  test('\\frac{\\partial^2}{\\partial_x} x^3', () =>
    expect(
      ce.parse('\\frac{\\partial^2}{\\partial_x} x^3').evaluate().json
    ).toEqual(['Multiply', 6, 'x']));

  test('\\frac{\\partial^2 f}{\\partial_x^2}', () =>
    expect(
      ce.parse('\\frac{\\partial^2 f}{\\partial_x^2}', { canonical: false })
        .json
    ).toEqual(latexForm(['D', 'f', 'x', 'x'], 'f')));

  // A numerator that is not a ∂ marker leaves the fraction a division.
  test('\\frac{1}{\\partial_x}', () =>
    expect(
      ce.parse('\\frac{1}{\\partial_x}', { canonical: false }).json
    ).toEqual(['Divide', 1, ['D', 'Nothing', 'x']]));
});

describe('OPERATOR precedence', () => {
  test('2\\times3+4 // Precedence', () =>
    expect(check('2\\times3+4')).toMatchInlineSnapshot(`
      box       = ["Add", ["Multiply", 2, 3], 4]
      canonical = 10
    `));
  test('-2\\times-3-4 // Precedence', () =>
    expect(check('-2\\times-3-4')).toMatchInlineSnapshot(`
      box       = ["Subtract", ["Multiply", -2, -3], 4]
      canonical = 2
    `));

  test('2\\times3^{n+1}+4 // Precedence', () =>
    expect(check('2\\times3^{n+1}+4')).toMatchInlineSnapshot(
      `["Add", ["Multiply", 2, ["Power", 3, ["Add", "n", 1]]], 4]`
    ));
});

describe('OPERATOR postfix', () => {
  test('2+n! // Precedence', () =>
    expect(check('2+n!')).toMatchInlineSnapshot(`
      box       = ["Add", 2, ["Factorial", "n"]]
      canonical = ["Add", ["Factorial", "n"], 2]
    `));
  test('-5!-2 // Precedence', () =>
    expect(check('-2-5!')).toMatchInlineSnapshot(`
      box       = ["Subtract", -2, ["Factorial", 5]]
      canonical = ["Subtract", ["Negate", ["Factorial", 5]], 2]
      simplify  = -122
    `));
  test('-5! // Precedence', () =>
    expect(check('-5!')).toMatchInlineSnapshot(`
      box       = ["Negate", ["Factorial", 5]]
      simplify  = -120
    `));
  test('-n!', () =>
    expect(check('-n!')).toMatchInlineSnapshot(
      `["Negate", ["Factorial", "n"]]`
    ));
  // -n!! and -n!!! used to be @fixme: Factorial2 on an undeclared symbol
  // produced an incompatible-type Error (while -n! parsed cleanly). Fixed by
  // inferred-type narrowing in validateArguments (validate.ts).
  test('-n!!', () =>
    expect(check('-n!!')).toMatchInlineSnapshot(
      `["Negate", ["Factorial2", "n"]]`
    ));
  test('-n!!!', () =>
    expect(ce.parse('-n!!!')).toMatchInlineSnapshot(
      `["Negate", ["Factorial", ["Factorial2", "n"]]]`
    ));
});

describe('OPERATOR serialize, valid', () => {
  test('1 3/4', () =>
    // 1 + 3/4 folds to 7/4 during canonicalization
    expect(latex(['Add', 1, ['Divide', 3, 4]])).toMatch('\\frac{7}{4}'));

  test('1-2', () =>
    expect(latex(['Subtract', 1, 2])).toMatchInlineSnapshot(`-1`));

  test('1-x', () =>
    expect(latex(['Subtract', 1, 'x'])).toMatchInlineSnapshot(`1-x`));

  test('1-(-2)', () =>
    expect(latex(['Subtract', 1, -2])).toMatchInlineSnapshot(`3`));

  test('1-(x+1)', () =>
    expect(latex(['Subtract', 1, ['Add', 'x', 1]])).toMatchInlineSnapshot(
      `-x`
    ));

  // Since D12-A `1+2i` is an EXACT Gaussian integer, so the subtraction
  // folds at canonicalization: 1 - (1+2i) = -2i.
  test('1-(2i+1)', () =>
    expect(latex(['Subtract', 1, ['Complex', 1, 2]])).toMatchInlineSnapshot(
      `-2\\imaginaryI`
    ));

  test(`['Multiply', 2, 3]`, () =>
    expect(latex(['Multiply', 2, 3])).toMatchInlineSnapshot(`6`));

  test(`['Multiply', 2, 3, 4]`, () =>
    expect(latex(['Multiply', 2, 3, 4])).toMatchInlineSnapshot(`24`));

  test(`['Multiply', ['Divide', 2, 'x'], ['Divide', 'x', 3]]`, () =>
    expect(
      latex(['Multiply', ['Divide', 2, 'x'], ['Divide', 'x', 3]])
    ).toMatchInlineSnapshot(`\\frac{2x}{3x}`));

  test(`['Multiply', ['Divide', 2, 'x'], ['Power', 'x', -2]]`, () =>
    expect(
      latex(['Multiply', ['Divide', 2, 'x'], ['Power', 'x', -2]])
    ).toMatchInlineSnapshot(`\\frac{2}{x^3}`));

  test(`['Divide', 2, 3]`, () =>
    expect(latex(['Divide', 2, 3])).toMatchInlineSnapshot(`\\frac{2}{3}`));
});

describe('OPERATOR serialize, invalid', () => {
  test('1- // Invalid form', () =>
    expect(latex(['Subtract', 1])).toMatchInlineSnapshot(`1`));

  test(`['Subtract', null] // Invalid form`, () =>
    expect(
      latex(['Subtract', null as unknown as Expression])
    ).toMatchInlineSnapshot(`\\error{\\blacksquare}`));
  test(`['Subtract', undefined] // Invalid form`, () =>
    expect(
      latex(['Subtract', undefined as unknown as Expression])
    ).toMatchInlineSnapshot(`\\error{\\blacksquare}`));
  test(`['Subtract', 1] // Invalid form`, () =>
    expect(latex(['Subtract', 1])).toMatchInlineSnapshot(`1`));
  test(`['Subtract', 1, 2, 3] // Invalid form`, () =>
    expect(latex(['Subtract', 1])).toMatchInlineSnapshot(`1`));

  test(`['Multiply', null] // Invalid form`, () =>
    expect(
      latex(['Multiply', null as unknown as Expression])
    ).toMatchInlineSnapshot(`\\error{\\blacksquare}`));
  test(`['Multiply', undefined] // Invalid form`, () =>
    expect(
      latex(['Multiply', undefined as unknown as Expression])
    ).toMatchInlineSnapshot(`\\error{\\blacksquare}`));
  test(`['Multiply', 1] // Invalid form`, () =>
    expect(latex(['Multiply', 1])).toMatchInlineSnapshot(`1`));
  test(`['Multiply', 'NaN'] // Invalid form`, () =>
    expect(latex(['Multiply', 'NaN'])).toMatchInlineSnapshot(
      `\\operatorname{NaN}`
    ));
  test(`['Multiply', 1] // Invalid form`, () =>
    expect(latex(['Multiply', 'Infinity'])).toMatchInlineSnapshot(`\\infty`));

  test(`['Divide'] // Invalid form`, () =>
    expect(latex(['Divide'])).toMatchInlineSnapshot(
      `\\frac{\\error{\\blacksquare}}{\\error{\\blacksquare}}`
    ));

  test(`['Divide', 2] // Invalid form`, () =>
    expect(latex(['Divide', 2])).toMatchInlineSnapshot(
      `\\frac{2}{\\error{\\blacksquare}}`
    ));

  test(`['Divide', 2, 3, 4] // Invalid form`, () =>
    // The n-ary form left-folds to Divide(Divide(2,3),4); since the RT-P1-1
    // exact-division fold (canonicalDivide: exact÷exact → exact literal),
    // that canonicalizes to the literal 1/6.
    expect(latex(['Divide', 2, 3, 4])).toMatchInlineSnapshot(`\\frac{1}{6}`));

  test(`['Divide', null] // Invalid form`, () =>
    expect(
      latex(['Divide', null as unknown as Expression])
    ).toMatchInlineSnapshot(
      `\\frac{\\error{\\blacksquare}}{\\error{\\blacksquare}}`
    ));

  test(`['Divide, undefined'] // Invalid form`, () =>
    expect(
      latex(['Divide', undefined as unknown as Expression])
    ).toMatchInlineSnapshot(
      `\\frac{\\error{\\blacksquare}}{\\error{\\blacksquare}}`
    ));

  test(`['Divide', NaN] // Invalid form`, () =>
    expect(latex(['Divide', NaN])).toMatchInlineSnapshot(
      `\\frac{\\operatorname{NaN}}{\\error{\\blacksquare}}`
    ));
});

describe('APPLY', () => {
  test('inverse function', () => {
    expect(latex(['Apply', ['InverseFunction', 'Sin']])).toMatchInlineSnapshot(
      `\\arcsin(\\error{\\blacksquare})`
    );
    expect(latex(['Apply', ['InverseFunction', 'f']])).toMatchInlineSnapshot(
      `f^{-1}()`
    );
  });

  // The pipeline operator applies the lhs argument to the rhs function:
  // `\rhd`, `\triangleright`, `|>` and `⊳` are synonyms
  test('pipeline x \\rhd f', () =>
    expect(ce.parse('x \\rhd f', { canonical: false }).json).toEqual([
      'Pipe',
      'x',
      'f',
    ]));
  test('pipeline x \\triangleright f', () =>
    expect(ce.parse('x \\triangleright f', { canonical: false }).json).toEqual([
      'Pipe',
      'x',
      'f',
    ]));
  test('pipeline x |> f', () =>
    expect(ce.parse('x |> f', { canonical: false }).json).toEqual([
      'Pipe',
      'x',
      'f',
    ]));
  test('pipeline x ⊳ f', () =>
    expect(ce.parse('x ⊳ f', { canonical: false }).json).toEqual([
      'Pipe',
      'x',
      'f',
    ]));
  test('pipeline chains left-associatively', () =>
    expect(ce.parse('x |> f |> g', { canonical: false }).json).toEqual([
      'Pipe',
      ['Pipe', 'x', 'f'],
      'g',
    ]));
  test('Pipe serializes with pipeline notation', () =>
    expect(ce.box(['Pipe', 'x', 'f']).latex).toBe('x\\rhd f'));
  test('pipeline evaluates', () =>
    expect(ce.parse('\\pi |> \\cos').evaluate().json).toEqual(-1));
  test('|> does not break absolute value: |x|>2', () =>
    expect(ce.parse('|x|>2', { canonical: false }).json).toEqual([
      'Greater',
      ['Abs', 'x'],
      2,
    ]));

  // A `\square` topic marker in the rhs names where the lhs is substituted,
  // allowing a multi-argument call on the right.
  test('pipeline topic marker: single argument', () =>
    expect(ce.parse('x |> f(\\square)', { canonical: false }).json).toEqual([
      'f',
      'x',
    ]));
  test('pipeline topic marker: multi-argument call', () =>
    expect(
      ce.parse('y |> \\operatorname{Solve}(\\square, x)', { canonical: false })
        .json
    ).toEqual(['Solve', 'y', 'x']));
  test('pipeline topic marker: repeated', () =>
    expect(
      ce.parse('x |> f(\\square, \\square)', { canonical: false }).json
    ).toEqual(['f', 'x', 'x']));
  test('pipeline topic marker: chains', () => {
    // A call head is parsed as a call when it is declared a function, and
    // boxing declares no name.
    const engine = new ComputeEngine();
    engine.declare('f', 'function');
    engine.declare('g', 'function');
    expect(
      engine.parse('a |> f(\\square) |> g(\\square)', { canonical: false })
        .json
    ).toEqual(['g', ['f', 'a']]);
  });

  // Prefix pipeline: the lhs is implied, so the stage is an anonymous unary
  // function over the topic. The caller applies it to the piped value.
  test('prefix pipeline: bare function', () =>
    expect(ce.parse('|> f', { canonical: false }).json).toEqual([
      'Function',
      ['Pipe', '_', 'f'],
      '_',
    ]));
  test('prefix pipeline: topic marker', () =>
    expect(
      ce.parse('|> \\operatorname{Solve}(\\square, x)', { canonical: false })
        .json
    ).toEqual(['Function', ['Solve', '_', 'x'], '_']));
  test('prefix pipeline evaluates when applied', () =>
    expect(
      ce.box(['Apply', ce.parse('|> \\cos'), 'Pi']).evaluate().json
    ).toEqual(-1));
});

// `--`/`++` are read as repeated unary minus/plus (double negation), not as
// C-style increment/decrement, and the serializer parenthesizes a negated
// right operand of `Subtract` so round-trips preserve meaning.
describe('Double negation (was C-style --/++)', () => {
  test('x--y // Subtract of a Negate', () =>
    expect(check('x--y')).toMatchInlineSnapshot(`
      box       = ["Subtract", "x", ["Negate", "y"]]
      canonical = ["Add", "x", "y"]
    `));
  test('x++y', () =>
    expect(ce.parse('x++y', { form: 'raw' }).json).toEqual(['Add', 'x', 'y']));

  test('Subtract(x, Negate(y)) serializes with parens', () =>
    expect(
      ce.box(['Subtract', 'x', ['Negate', 'y']], { canonical: false }).latex
    ).toMatchInlineSnapshot(`x-(-y)`));

  test('Subtract(x, Negate(y)) round-trips to the same value', () => {
    const s = ce.box(['Subtract', 'x', ['Negate', 'y']], { canonical: false });
    expect(ce.parse(s.latex).isSame(ce.box(['Add', 'x', 'y']))).toBe(true);
  });

  test('Negate(Negate(x)) round-trips to the same value', () => {
    const s = ce.box(['Negate', ['Negate', 'x']], { canonical: false });
    expect(ce.parse(s.latex).json).toBe('x');
  });
});

describe('OPERATOR postfix after white space', () => {
  // In math mode, white space is nothing: `n !` is `n!`. Before, a `!`
  // after white space found no operand on most routes, and `n !` was read
  // as `n` followed by a `Factorial` of a `missing` error, while `3 !` and
  // `x^2 !` were read as factorials. The member access `.` and the
  // ring-quotient `/` keep the no-space rule.
  const raw = (s: string) => JSON.stringify(ce.parse(s, { form: 'raw' }).json);
  test.each([
    ['n !', '["Factorial","n"]'],
    ['n  !', '["Factorial","n"]'],
    ['(x+1) !', '["Factorial",["Delimiter",["Add","x",1]]]'],
    ['|x| !', '["Factorial",["Abs","x"]]'],
    ['x_1 !', '["Factorial","x_1"]'],
    ['\\sqrt{x} !', '["Factorial",["Sqrt","x"]]'],
    ['n !!', '["Factorial2","n"]'],
    ['n ! = 1', '["Equal",["Factorial","n"],1]'],
    ['n ! != 1', '["NotEqual",["Factorial","n"],1]'],
    ['n != 1', '["NotEqual","n",1]'],
    ['n !^2', '["Power",["Factorial","n"],2]'],
    ['2 ! 3', '["InvisibleOperator",["Factorial",2],3]'],
    ["f '(x)", '["Apply",["Derivative","f",1],"x"]'],
    ['f \\prime(x)', '["Apply",["Derivative","f",1],"x"]'],
    ['30 \\degree', '["Degrees",30]'],
  ])('%s', (input, json) => {
    expect(raw(input)).toBe(json);
  });
  // A `!` after the implicit argument of a function name and white space
  // applies to the call, on the LaTeX route as on the bare-word route, and
  // also when the argument is a number (a number reads its digit groups
  // across white space, so the `!` is reached with the white space already
  // consumed).
  test.each([
    ['\\sin x !', '["Factorial",["Sin","x"]]'],
    ['\\sin x!', '["Sin",["Factorial","x"]]'],
    ['\\sin 2 !', '["Factorial",["Sin",2]]'],
    ['\\sin 2!', '["Sin",["Factorial",2]]'],
    ['\\sin(x) !', '["Factorial",["Sin","x"]]'],
    ['\\ln x !', '["Factorial",["Ln","x"]]'],
    ['\\ln x!', '["Ln",["Factorial","x"]]'],
    ['\\exp x !', '["Factorial",["Exp","x"]]'],
    ['\\det A !', '["Factorial",["Determinant","A"]]'],
    ['\\operatorname{arctg} x !', '["Factorial",["Arctan","x"]]'],
  ])('%s', (input, json) => {
    expect(raw(input)).toBe(json);
  });
  // The body of a big operator or of an integral
  test.each([
    ['\\sum_{n=0}^{10} n !', '["Sum",["Factorial","n"],["Tuple","n",0,10]]'],
    [
      '\\int x ! dx',
      '["Apply",["Integrate",["Function",["Factorial","x"],"x"]],"x"]',
    ],
  ])('%s', (input, json) => {
    expect(raw(input)).toBe(json);
  });
  test('the member access `.` keeps the no-space rule', () => {
    expect(raw('v.x')).toBe('["PointX","v"]');
    expect(raw('v .x')).toContain('"Error"');
  });
  test('the ring quotient reads the same with and without a space', () => {
    expect(raw('\\Z/2\\Z')).toBe('["QuotientRing","Integers",2]');
    expect(raw('\\Z / 2\\Z')).toBe('["QuotientRing","Integers",2]');
  });
  test('a visual space before a bracket is still a product with a list', () => {
    expect(raw('a [1,2]')).toBe('["At","a",1,2]');
    expect(raw('a\\,[1,2]')).toBe('["InvisibleOperator","a",["List",1,2]]');
  });
});
