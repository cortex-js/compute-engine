import { ComputeEngine } from '../../../../src/compute-engine.js';
import { Expression } from '../../../../src/math-json/types.ts';
import type { Expression as BoxedExpression } from '../../../../src/compute-engine/global-types';
import { executeEpsil } from '../../../../src/epsil.js';
import { simplify } from '../../../utils.js';
import { isNumber } from '../../../../src/compute-engine/boxed-expression/type-guards.js';

export const ce = new ComputeEngine();
// `x` is a number: `x(-2)` is a product, not a call. Boxing declares
// nothing, so a use does not type `x` for a later expression.
ce.declare('x', 'number');

/**
 * Helper: parse input, simplify, check semantic equality with expected.
 * On failure, reports LaTeX for readability.
 */
function checkSimplify(
  input: string | Expression,
  expected: string | number | Expression
) {
  const a = typeof input === 'string' ? ce.parse(input) : ce.expr(input);
  const b =
    typeof expected === 'number'
      ? ce.expr(expected)
      : typeof expected === 'string'
        ? ce.parse(expected)
        : ce.expr(expected);

  const result = a.simplify();
  if (!result.isSame(b)) {
    // Provide readable failure message
    expect(`${result.latex}`).toBe(`${b.latex}`);
  }
}

// ============================================================
// CANONICALIZATION TEST CASES
// Converted from dormant CANONICALIZATION_TEST_CASES array
// ============================================================

describe('Canonicalization: Arithmetic operations', () => {
  test('-23 stays as integer', () => checkSimplify('-23', -23));
  test('0.3 stays as float', () => checkSimplify('0.3', 0.3));
  test('3/4 stays as rational', () => checkSimplify('3/4', '3/4'));
  test('6/8 reduces to 3/4', () => checkSimplify('6/8', '3/4'));
  test('3/4 + 2 = 11/4', () => checkSimplify('3/4 + 2', '11/4'));
  test('3/4 + 5/7 = 41/28', () => checkSimplify('3/4 + 5/7', '41/28'));
  test('sqrt(3) stays exact', () => checkSimplify('\\sqrt3', '\\sqrt3'));
  test('sqrt(3.1) is computed', () =>
    checkSimplify('\\sqrt{3.1}', { num: '1.76068168616590091458' }));
  test('x+0 = x', () => checkSimplify('x+0', 'x'));
  test('-1234 - 5678 = -6912', () => checkSimplify('-1234 - 5678', -6912));
  test('1.234 + 5678 = 5679.234', () =>
    checkSimplify('1.234 + 5678', 5679.234));
  test('1.234 + 5.678 = 6.912', () => checkSimplify('1.234 + 5.678', 6.912));
  test('1.234 + 5.678 + 1.0001 = 7.9121', () =>
    checkSimplify('1.234 + 5.678 + 1.0001', 7.9121));
  test('2 + 4 = 6', () => checkSimplify('2 + 4', 6));
  test('1/2 + 0.5 = 1', () => checkSimplify('1/2 + 0.5', 1));
  test('sqrt(3) + 3 stays exact', () =>
    checkSimplify('\\sqrt3 + 3', '\\sqrt3 + 3'));
  test('sqrt(3) + 1/2 stays exact', () =>
    checkSimplify('\\sqrt3 + 1/2', '\\sqrt3 + 1/2'));
  test('sqrt(3) + 0.3 is computed', () =>
    checkSimplify('\\sqrt3 + 0.3', { num: '2.03205080756887729353' }));
  test('3.1/2.8 = float', () =>
    checkSimplify('3.1/2.8', '1.10714285714285714286'));
  test('2x * x * 3 * x = 6x^3', () =>
    checkSimplify(' 2x\\times x \\times 3 \\times x', '6x^3'));
  test('2(13.1+x) = 26.2+2x', () => checkSimplify('2(13.1+x)', '26.2+2x'));
  test('2(13.1+x) - 26.2 - 2x = 0', () =>
    checkSimplify('2(13.1+x) - 26.2 - 2x', 0));
});

describe('Canonicalization: Numeric literals', () => {
  test('sqrt(3) - 2 stays exact', () =>
    checkSimplify('\\sqrt3 - 2', '\\sqrt3 - 2'));
  test('(sqrt(5)+1)/4 stays exact', () =>
    checkSimplify('\\frac{\\sqrt5+1}{4}', '\\frac{\\sqrt5}{4}+\\frac14'));
});

describe('Canonicalization: Addition and Subtraction', () => {
  test('-2+x = x-2', () => checkSimplify('-2+x', 'x-2'));
  test('x-(-1) = x+1', () => checkSimplify('x-(-1)', 'x+1'));
  test('x+(-1) = x-1', () => checkSimplify('x+(-1)', 'x-1'));
});

describe('Canonicalization: Multiplication', () => {
  test('1*x = x', () => checkSimplify('1*x', 'x'));
  test('-1*x = -x', () => checkSimplify('-1*x', '-x'));
  test('(-2)*(-x) = 2x', () => checkSimplify('(-2)*(-x)', '2*x'));
  test('2*(-x) = -2x', () => checkSimplify('2*(-x)', '-2*x'));
});

describe('Canonicalization: Combine Like Terms', () => {
  test('x+2x = 3x', () => checkSimplify('x+2*x', '3*x'));
  test('2pi*x^2 - pi*x^2 + 2pi', () =>
    checkSimplify('2*\\pi * x^2-\\pi * x^2+2*\\pi', '\\pi * x^2+ 2\\pi'));
});

describe('Canonicalization: Power of Fraction in Denominator', () => {
  test('x/(y/2)^3 = 8x/y^3', () => checkSimplify('x/(y/2)^3', '(8*x)/y^3'));
  test('x/(2/y)^3 = x*y^3/8', () => checkSimplify('x/(2/y)^3', '1/8*x*y^3'));
  test('x/(pi/2)^3 = 8x/pi^3', () =>
    checkSimplify('x/(\\pi/2)^3', '(8x)/\\pi^3'));
});

describe('Canonicalization: Others', () => {
  test('2(13.1+x)-(26.2+2x) = 0', () =>
    checkSimplify('2\\left(13.1+x\\right)-\\left(26.2+2x\\right)', 0));
  test('sqrt(3)(sqrt(2)x+x)', () =>
    checkSimplify('\\sqrt{3}(\\sqrt2x + x)', '\\sqrt{3}x(1+\\sqrt2)'));
  test('Add(1,2,1.0001) = 4.0001', () =>
    checkSimplify(['Add', 1, 2, 1.0001], 4.0001));
  test('2a < 4b simplifies to a < 2b', () =>
    checkSimplify('2a < 4b', 'a < 2b'));
  // The common factor is removed (`1 < 2`), and a relation between two
  // number literals is then its truth value.
  test('2pi < 4pi simplifies to True', () =>
    checkSimplify('2\\pi < 4\\pi', '\\top'));
  test.skip('(2pi+2pi*e) < 4pi simplifies -- needs factor() to extract common factors from Add', () =>
    checkSimplify('(2\\pi + 2 \\pi e) < 4\\pi', '1 + e < 2'));
});

describe('Canonicalization: Double Powers', () => {
  test('(x^1)^3 = x^3', () => checkSimplify('(x^1)^3', 'x^3'));
  test('(x^2)^{-2} = x^{-4}', () => checkSimplify('(x^2)^{-2}', 'x^{-4}'));
  test('(x^2)^3 = x^6', () => checkSimplify('(x^2)^3', 'x^6'));
  test('(x^{-2})^{-1} = x^2', () => checkSimplify('(x^{-2})^{-1}', 'x^2'));
  test('(pi^{3/2})^2 = pi^3', () => checkSimplify('(\\pi^{3/2})^2', '\\pi^3'));
  test('(x^4)^{-2} = x^{-8}', () => checkSimplify('(x^4)^{-2}', 'x^{-8}'));
  test('(x^{-2})^{-2} = x^4', () => checkSimplify('(x^{-2})^{-2}', 'x^4'));
  // (x^3)^{2/5} must NOT combine to x^{6/5}. An odd inner exponent does not
  // make (a^n)^m = a^{nm} hold on the principal branch when the outer exponent
  // m is non-integer: at x=-4, (x^3)^{2/5} and x^{6/5} differ by a phase. The
  // nested power is left intact (this previously folded unsoundly).
  test('(x^3)^{2/5} stays (x^3)^{2/5}', () =>
    checkSimplify('(x^3)^{2/5}', '(x^3)^{2/5}'));
  test('(x^2)^{1/2} = |x|', () => checkSimplify('(x^2)^{1/2}', '|x|'));
  // (x^3)^{1/3} = x is sound: this parses to Root(x^3, 3), and odd-index Root
  // uses the real (sign-preserving) root, so it is handled by the Root rules,
  // not the (a^n)^m power-combine.
  test('(x^3)^{1/3} = x', () => checkSimplify('(x^3)^{1/3}', 'x'));
});

describe('Canonicalization: Negative Signs and Multiplication and Division', () => {
  test('-(-x) = x', () => checkSimplify('-(-x)', 'x'));
  test('x(-2) = -2x', () => checkSimplify('x(-2)', '-2x'));
  test('(-x)(2) = -2x', () => checkSimplify('(-x)(2)', '-2x'));
  test('(-x)(-2) = 2x', () => checkSimplify('(-x)(-2)', '2x'));
  test('(-x)/(-2) = x/2', () => checkSimplify('(-x)/(-2)', 'x/2'));
  test('(-1)/x = -1/x', () => checkSimplify('(-1)/x', '-1/x'));
  test('2/(-x) = -2/x', () => checkSimplify('2/(-x)', '-2/x'));
  test('(-x)/2 = -x/2', () => checkSimplify('(-x)/2', '-1/2*x'));
});

describe('Canonicalization: Negative Powers in Denominator', () => {
  test('2/pi^{-2} = 2pi^2', () =>
    checkSimplify('\\frac{2}{\\pi^{-2}}', '2\\pi^2'));
  test('2/(x*pi^{-2}) = 2pi^2/x', () =>
    checkSimplify('\\frac{2}{x\\pi^{-2}}', '\\frac{2\\pi^2}{x}'));
});

describe('Canonicalization: Powers: Multiplication', () => {
  test('x*x = x^2', () => checkSimplify('x*x', 'x^2'));
  test('x^2*x^{-3} = 1/x', () => checkSimplify('x^2*x^{-3}', '1/x'));
  test('x^2*x^{-1} = x', () => checkSimplify('x^2*x^{-1}', 'x'));
  test('x^2*x^3 = x^5', () => checkSimplify('x^2*x^3', 'x^5'));
  test('x^{-2}*x^{-1} = 1/x^3', () => checkSimplify('x^{-2}*x^{-1}', '1/x^3'));
  test('x^{2/3}*x^2 = x^{8/3}', () => checkSimplify('x^{2/3}*x^2', 'x^{8/3}'));
  test('x^{5/2}*x^3 = x^{11/2}', () =>
    checkSimplify('x^{5/2}*x^3', 'x^{11/2}'));
  test('pi^{-1}*pi^2 = pi', () => checkSimplify('\\pi^{-1}*\\pi^2', '\\pi'));
  test('sqrt(x)*sqrt(x) = x', () => checkSimplify('\\sqrt{x}*\\sqrt{x}', 'x'));
  test('sqrt(x)*x^2 = x^{5/2}', () =>
    checkSimplify('\\sqrt{x}*x^2', 'x^{5/2}'));
  test('x^3*x = x^4', () => checkSimplify('x^3*x', 'x^4'));
  test('x^{-2}*x = 1/x', () => checkSimplify('x^{-2}*x', '1/x'));
  test('x^{-1/3}*x = x^{2/3}', () => checkSimplify('x^{-1/3}*x', 'x^{2/3}'));
  test('cbrt(x)*x = x^{4/3}', () => checkSimplify('\\sqrt[3]{x}*x', 'x^{4/3}'));
  test('x*x^2*x^{-2} = x', () => checkSimplify('x*x^2*x^{-2}', 'x'));
});

describe('Canonicalization: Powers: Division', () => {
  test('x^2/x^3 = 1/x', () => checkSimplify('x^2/x^3', '1/x'));
  test('x^{-1}/x^3 = 1/x^4', () => checkSimplify('x^{-1}/x^3', '1/x^4'));
  test('x/x^{-1} = x^2', () => checkSimplify('x/x^{-1}', 'x^2'));
  test('pi/pi^{-1} = pi^2', () => checkSimplify('\\pi / \\pi^{-1}', '\\pi^2'));
  test('x/x^3 = 1/x^2', () => checkSimplify('x/x^3', '1/x^2'));
  test('(2x)/x^5 = 2/x^4', () => checkSimplify('(2*x)/x^5', '2/x^4'));
  test('x^5/x^7 = 1/x^2', () => checkSimplify('x^5/x^7', '1/x^2'));
  test('x/x^{-2} = x^3', () => checkSimplify('x/x^{-2}', 'x^3'));
  test('x^2/x = x', () => checkSimplify('x^2/x', 'x'));
  test('x^{-3/5}/x = 1/x^{8/5}', () =>
    checkSimplify('x^{-3/5}/x', '1/x^{8/5}'));
  test('pi^2/pi = pi', () => checkSimplify('\\pi^2/\\pi', '\\pi'));
  test('pi/pi^{-2} = pi^3', () => checkSimplify('\\pi/\\pi^{-2}', '\\pi^3'));
  test('cbrt(x)/x = 1/x^{2/3}', () =>
    checkSimplify('\\sqrt[3]{x}/x', '1/x^{2/3}'));
});

describe('Canonicalization: Distribute', () => {
  test('xy+(x+1)y = 2xy+y', () => checkSimplify('x*y+(x+1)*y', '2xy+y'));
});

describe('Canonicalization: Division by 0', () => {
  // Note: result consistent with Mathematica
  test('1/(1/0) = 0', () => checkSimplify('1/(1/0)', 0));
});

describe('Canonicalization: Division a/a', () => {
  test('pi/pi = 1', () => checkSimplify('\\pi/\\pi', 1));
  test('(pi+1)/(pi+1) = 1', () => checkSimplify('(\\pi+1)/(\\pi+1)', 1));
  test('x/x = 1', () => checkSimplify('x/x', 1));
});

describe('Canonicalization: Dividing by Fraction', () => {
  test('1/(1/pi) = pi', () => checkSimplify('1/(1/\\pi)', '\\pi'));
  test('1/(1/x) = x', () => checkSimplify('1/(1/x)', 'x'));
  test('y/(1/2) = 2y', () => checkSimplify('y/(1/2)', '2*y'));
  test('x/(1/(-pi)) = -pi*x', () =>
    checkSimplify('x/(1/(-\\pi))', '-\\pi * x'));
  test('x/(a/pi) = pi*x/a', () => checkSimplify('x/(a/\\pi)', '(\\pi * x)/a'));
  test('x/(a/b) = bx/a', () => checkSimplify('x/(a/b)', '(b*x)/a'));
  test('(x/y)/(pi/2) = 2x/(pi*y)', () =>
    checkSimplify('(x/y)/(\\pi/2)', '(2*x)/(\\pi * y)'));
});

describe('Canonicalization: Multiplying by Fraction', () => {
  test('2/pi * pi = 2', () => checkSimplify('2/\\pi * \\pi', '2'));
  test('2/3*5/x = 10/(3x)', () => checkSimplify('2/3*5/x', '10/(3*x)'));
  test('a/b*c/d = ac/(bd)', () => checkSimplify('a/b*c/d', '(a*c)/(b*d)'));
});

describe('Canonicalization: Operations Involving 0', () => {
  test('0*pi = 0', () => checkSimplify('0*\\pi', 0));
  test('x-0 = x', () => checkSimplify('x-0', 'x'));
  test('sin(x)+0 = sin(x)', () => checkSimplify('\\sin(x)+0', '\\sin(x)'));
  test('0/0 = NaN', () => checkSimplify('0/0', '\\operatorname{NaN}'));
  test('2/0 = ComplexInfinity', () => checkSimplify('2/0', '\\tilde\\infty'));
  test('0^pi = 0', () => checkSimplify('0^\\pi', 0));
  test('0^{-2} = complex infinity', () =>
    checkSimplify('0^{-2}', '\\tilde\\infty'));
  test('0^{-pi} = complex infinity', () =>
    checkSimplify('0^{-\\pi}', '\\tilde\\infty'));
  // CE-3146: `0^0` is 1
  test('0^0 = 1', () => checkSimplify('0^0', 1));
  test('2^0 = 1', () => checkSimplify('2^0', 1));
  test('pi^0 = 1', () => checkSimplify('\\pi^0', 1));
  test('0/2 = 0', () => checkSimplify('0/2', 0));
  test('sqrt(0) = 0', () => checkSimplify('\\sqrt{0}', 0));
  test('root4(0) = 0', () => checkSimplify('\\sqrt[4]{0}', 0));
  test('e^0 = 1', () => checkSimplify('e^0', 1));
  test('|0| = 0', () => checkSimplify('|0|', 0));
  test('-0 = 0', () => checkSimplify('-0', 0));
  test('0-x = -x', () => checkSimplify('0-x', '-x'));
  test('0x = 0', () => checkSimplify('0x', '0'));
});

describe('Canonicalization: Operations Involving 1', () => {
  test('1x = x', () => checkSimplify('1x', 'x'));
  test('-1x = -x', () => checkSimplify('-1x', '-x'));
  test('x^1 = x', () => checkSimplify('x^1', 'x'));
  test('x/1 = x', () => checkSimplify('x/1', 'x'));
  test('x/(-1) = -x', () => checkSimplify('x/(-1)', '-x'));
});

describe('Canonicalization: Ln', () => {
  test('ln(9)/ln(3) = 2', () => checkSimplify('\\frac{\\ln(9)}{\\ln(3)}', 2));
  test('ln(e^x/y) keeps a denominator of unknown sign', () =>
    checkSimplify('\\ln(e^x/y)', '\\ln(e^x/y)'));
  test('ln(y/e^x) = ln(y)-x', () => checkSimplify('\\ln(y/e^x)', '\\ln(y)-x'));
  test('ln(0) = -infinity', () => checkSimplify('\\ln(0)', '-\\infty'));
  // A logarithm is split or combined only when its arguments are provably
  // non-negative (decision of 2026-10-01, cortex-js/compute-engine#397).
  test('ln(1/x) stays: x is not known non-negative', () =>
    checkSimplify('\\ln(1/x)', '\\ln(1/x)'));
  test('ln(1) = 0', () => checkSimplify('\\ln(1)', 0));
  test('ln(e) = 1', () => checkSimplify('\\ln(e)', 1));
  test('ln(e^x) = x', () => checkSimplify('\\ln(e^x)', 'x'));
  test('ln(e^x/|y|)+ln(|y|) = x', () =>
    checkSimplify('\\ln(e^x/|y|)+\\ln(|y|)', 'x'));
  // A constant ln(e) buried in a Divide numerator/denominator must fold the
  // same way it does inside a bare Multiply (regression: the Divide operand
  // path only ran the numeric-subexpression fold, which skipped Ln).
  test('(y ln(e))/x = y/x', () =>
    checkSimplify('\\frac{y\\ln(e)}{x}', '\\frac{y}{x}'));
  test('y/(x ln(e)) = y/x', () =>
    checkSimplify('\\frac{y}{x\\ln(e)}', '\\frac{y}{x}'));
  // ...but a genuinely-symbolic ln(2) in a Divide stays put (no numericize).
  test('(y ln(2))/x keeps ln(2)', () =>
    checkSimplify('\\frac{y\\ln(2)}{x}', '\\frac{y\\ln(2)}{x}'));
});

// A function literal whose body is a constant keeps the block that holds its
// parameters, so that it can still be applied (CE-3938).
describe('A function literal with a constant body', () => {
  const lnE = ['Ln', 'ExponentialE'] as Expression;

  test.each<[string, Expression, Expression]>([
    [
      'an operand of an accessor',
      ['At', ['Map', ['Function', 0, 'x'], 't'], 1],
      ['At', ['Map', ['Function', ['Block', 0], 'x'], 't'], 1],
    ],
    [
      'a body that folds to a constant',
      ['Reduce', 't', ['Function', lnE, 'a', 'b'], 0],
      ['Reduce', 't', ['Function', ['Block', 1], 'a', 'b'], 0],
    ],
    [
      'the integrand of an integral',
      ['Integrate', ['Function', lnE, 'x'], ['Limits', 'x', 0, 't']],
      ['Integrate', ['Function', ['Block', 1], 'x'], ['Limits', 'x', 0, 't']],
    ],
  ])('%s', (_name, input, expected) => {
    const engine = new ComputeEngine();
    expect(engine.box(input).simplify().json).toEqual(expected);
  });

  test('the simplified expression can be evaluated', () => {
    const engine = new ComputeEngine();
    const expr = engine
      .box(['Add', ['At', ['Map', ['Function', lnE, 'x'], 't'], 1], 'y'])
      .simplify();
    engine.assign('t', engine.box(['List', 5, 7]));
    expect(expr.evaluate().json).toEqual(['Add', 'y', 1]);
  });
});

describe('Canonicalization: Log', () => {
  test('log_c(1) = 0', () => checkSimplify('\\log_c(1)', 0));
  test('log_2(1/x) stays: x is not known non-negative', () =>
    checkSimplify('\\log_2(1/x)', '\\log_2(1/x)'));
  test('log_2(0) = -infinity', () => checkSimplify('\\log_2(0)', '-\\infty'));
});

describe('Canonicalization: Absolute Value', () => {
  test('|pi| = pi', () => checkSimplify('|\\pi|', '\\pi'));
  test('|-pi-1| = pi+1', () => checkSimplify('|-\\pi-1|', '\\pi+1'));
  test('|infinity| = infinity', () => checkSimplify('|\\infty|', '\\infty'));
  test('|-infinity| = infinity', () => checkSimplify('|-\\infty|', '\\infty'));
  test('|-pi| = pi', () => checkSimplify('|-\\pi|', '\\pi'));
  test('|2| = 2', () => checkSimplify('|2|', '2'));
  test('|-1-pi| = pi+1', () => checkSimplify('|-1-\\pi|', '\\pi+1'));
  test('|2x|-2|x| = 0', () => checkSimplify('|2x|-2|x|', '0'));
});

describe('Canonicalization: Powers and Infinity', () => {
  test('(0.5)^{-infinity} = infinity', () =>
    checkSimplify('(0.5)^{-\\infty}', '\\infty'));
  test('(1/2)^infinity = 0', () => checkSimplify('(1/2)^\\infty', '0'));
  test('2^{-infinity} = 0', () => checkSimplify('2^{-\\infty}', '0'));
  test('2^infinity = infinity', () => checkSimplify('2^\\infty', '\\infty'));
  test('2.2^infinity = infinity', () =>
    checkSimplify('2.2^\\infty', '\\infty'));
  test('0.5^infinity = 0', () => checkSimplify('0.5^\\infty', 0));
  test('(-infinity)^{-1} = 0', () => checkSimplify('(-\\infty)^{-1}', 0));
});

describe('Canonicalization: Logs and Infinity', () => {
  test('ln(infinity) = infinity', () =>
    checkSimplify('\\ln(\\infty)', '\\infty'));
  test('log_4(infinity) = infinity', () =>
    checkSimplify('\\log_4(\\infty)', '\\infty'));
  test('log_infinity(2) = 0', () => checkSimplify('\\log_\\infty(2)', '0'));
  test('log_2(infinity) = infinity', () =>
    checkSimplify('\\log_2(\\infty)', '\\infty'));
});

describe('Canonicalization: Roots and Infinity', () => {
  test('sqrt(infinity) = infinity', () =>
    checkSimplify('\\sqrt{\\infty}', '\\infty'));
});

describe('Canonicalization: Multiplication and Infinity', () => {
  test('0.5*infinity = infinity', () =>
    checkSimplify('0.5*\\infty', '\\infty'));
  test('(-0.5)*(-infinity) = infinity', () =>
    checkSimplify('(-0.5)*(-\\infty)', '\\infty'));
  test('pi*(-infinity) = -infinity', () =>
    checkSimplify('\\pi * (-\\infty)', '-\\infty'));
});

describe('Canonicalization: Division and Infinity', () => {
  test('2/infinity = 0', () => checkSimplify('2/\\infty', 0));
  test('-100/(-infinity) = 0', () => checkSimplify('-100/(-\\infty)', 0));
  test('0/infinity = 0', () => checkSimplify('0/\\infty', 0));
});

describe('Canonicalization: Addition/Subtraction and Infinity', () => {
  test('infinity - infinity = NaN', () =>
    checkSimplify('\\infty-\\infty', '\\operatorname{NaN}'));
  test('-infinity - infinity = -infinity', () =>
    checkSimplify('-\\infty-\\infty', '-\\infty'));
  test('infinity + infinity = infinity', () =>
    checkSimplify('\\infty+\\infty', '\\infty'));
  test('infinity + 10 = infinity', () =>
    checkSimplify('\\infty+10', '\\infty'));
  test('infinity - 10 = infinity', () =>
    checkSimplify('\\infty-10', '\\infty'));
  test('-infinity + 10 = -infinity', () =>
    checkSimplify('-\\infty+10', '-\\infty'));
  test('-infinity - 10 = -infinity', () =>
    checkSimplify('-\\infty-10', '-\\infty'));
  test('-10 - infinity = -infinity', () =>
    checkSimplify('-10-\\infty', '-\\infty'));
});

describe('Canonicalization: Inverse Hyperbolic Trig and Infinity', () => {
  test('arsinh(infinity) = infinity', () =>
    checkSimplify('\\arsinh(\\infty)', '\\infty'));
  test('arcosh(infinity) = infinity', () =>
    checkSimplify('\\arcosh(\\infty)', '\\infty'));
  // `arcosh(−∞)` tends to `∞ + iπ` (infinite real part, finite imaginary
  // offset), and such a value is the real infinity `+∞`, as `Ln(−∞)`.
  test('arcosh(-infinity) = infinity', () =>
    checkSimplify('\\arcosh(-\\infty)', '\\infty'));
});

// ============================================================
// RULE TEST CASES
// Converted from dormant RULE_TEST_CASES array.
// These originally required custom rules. Tested here with
// standard simplification only.
// ============================================================

describe('Rules: Roots', () => {
  // `Root(x, n)` is `Power(x, 1/n)` at every point (ruled 2026-09-01): an
  // index of 0 is `x^~oo`, an Error under evaluate() — simplify DECLINES
  // (it used to rewrite to NaN) — and `Root(0, −π) = 0^(−1/π)` is the
  // pole `~oo` (it used to rewrite to NaN).
  test('root(0)(2) declines (evaluate answers the precondition error)', () =>
    checkSimplify('\\sqrt[0]{2}', '\\sqrt[0]{2}'));
  test('root(pi)(0) = 0', () => checkSimplify('\\sqrt[\\pi]{0}', 0));
  test('root(-pi)(0) = ~oo', () =>
    checkSimplify('\\sqrt[-\\pi]{0}', '\\tilde\\infty'));
  test('root(pi)(1) = 1', () => checkSimplify('\\sqrt[\\pi]{1}', 1));
  test('root(-pi)(1) = 1', () => checkSimplify('\\sqrt[-\\pi]{1}', 1));
});

describe('Rules: Nested Roots', () => {
  test('sqrt(sqrt(5)) = 5^{1/4}', () =>
    checkSimplify('\\sqrt{\\sqrt{5}}', '\\sqrt[4]{5}'));
  test('sqrt(sqrt(12)) = 12^{1/4}', () =>
    checkSimplify('\\sqrt{\\sqrt{12}}', '\\sqrt[4]{12}'));
  test('sqrt(2 sqrt(5)) = 20^{1/4}', () =>
    checkSimplify('\\sqrt{2\\sqrt{5}}', '\\sqrt[4]{20}'));
  test('sqrt(-sqrt(5)) does not flatten', () =>
    checkSimplify('\\sqrt{-\\sqrt{5}}', '\\sqrt{-\\sqrt{5}}'));
  test('sqrt(sqrt(sqrt(5))) = 5^{1/8}', () =>
    checkSimplify('\\sqrt{\\sqrt{\\sqrt{5}}}', '\\sqrt[8]{5}'));
  test('sqrt(sqrt(x)) = x^{1/4}', () =>
    checkSimplify('\\sqrt{\\sqrt{x}}', '\\sqrt[4]{x}'));
  test('cbrt(sqrt(x)) = x^{1/6}', () =>
    checkSimplify('\\sqrt[3]{\\sqrt{x}}', '\\sqrt[6]{x}'));
  // At -8, sqrt(cbrt(x)) is √2·i and x^{1/6} is 1.22 + 0.71i (CE-4074)
  test('sqrt(cbrt(x)) stays for an x that can be negative', () =>
    checkSimplify('\\sqrt{\\sqrt[3]{x}}', '\\sqrt{\\sqrt[3]{x}}'));
  test('sqrt(cbrt(p)) = p^{1/6} for p > 0', () => {
    const engine = new ComputeEngine();
    engine.assume(engine.parse('p > 0'));
    expect(engine.parse('\\sqrt{\\sqrt[3]{p}}').simplify().toString()).toBe(
      'root(6)(p)'
    );
  });
  test('root3(root4(x)) = x^{1/12}', () =>
    checkSimplify('\\sqrt[3]{\\sqrt[4]{x}}', '\\sqrt[12]{x}'));
  test('root4(root4(x)) = x^{1/16}', () =>
    checkSimplify('\\sqrt[4]{\\sqrt[4]{x}}', '\\sqrt[16]{x}'));
});

describe('Rules: Double Powers', () => {
  test('(x^{-2})^2 = x^{-4}', () => checkSimplify('(x^{-2})^2', 'x^{-4}'));
  test('(x^{sqrt(2)})^3 = x^{3sqrt(2)}', () =>
    checkSimplify('(x^{\\sqrt{2}})^3', 'x^{3\\sqrt{2}}'));
});

describe('Rules: Multiplying Powers With the Same Base', () => {
  test('e*e^x*e^{-x} = e', () => checkSimplify('e*e^x*e^{-x}', 'e'));
  test('e*(e^x*e^{-x}) = e', () => checkSimplify('e*(e^x*e^{-x})', 'e'));
  test('e^x*e^{-x} = 1', () => checkSimplify('e^x e^{-x}', 1));
  test('e*e^x = e^{x+1}', () => checkSimplify('e*e^x', 'e^{x+1}'));
});

describe('Rules: Negative Signs and Multiplication and Division', () => {
  test('x/(-2) = -x/2', () => checkSimplify('x/(-2)', '-1/2*x'));
});

describe('Rules: Negative Signs and Powers and Roots', () => {
  test('(-x)^3 = -(x^3)', () => checkSimplify('(-x)^3', '-(x^3)'));
  test('(-x)^{4/3} = x^{4/3}', () => checkSimplify('(-x)^{4/3}', 'x^{4/3}'));
  test('(-x)^4 = x^4', () => checkSimplify('(-x)^4', 'x^4'));
  test('(-x)^{3/5} = -(x^{3/5})', () =>
    checkSimplify('(-x)^{3/5}', '-(x^{3/5})'));
  // `(-x)^{3/4}` must NOT simplify to `x^{3/4}`: an even root of a negative
  // base is complex, so for x > 0 the left side is complex while the right is
  // a real positive — at x = 16 they are -5.657 + 5.657i and 8. This stood as
  // a skipped test asserting the two ARE equal, which is false; it is active
  // now, asserting the expression is left alone. See REVIEW.md E6.
  test('(-x)^{3/4} is left unchanged', () =>
    checkSimplify('(-x)^{3/4}', '(-x)^{3/4}'));
  test('cbrt(-2) = -cbrt(2)', () =>
    checkSimplify('\\sqrt[3]{-2}', '-\\sqrt[3]{2}'));
});

describe('Rules: Negative Exponents and Denominator', () => {
  test('(3/x)^{-1} = x/3', () => checkSimplify('(3/x)^{-1}', 'x/3'));
  test('(3/pi)^{-1} = pi/3', () => checkSimplify('(3/\\pi)^{-1}', '\\pi/3'));
  test('(x/pi)^{-3} = pi^3/x^3', () =>
    checkSimplify('(x/\\pi)^{-3}', '\\pi^3 / x^3'));
  test('(pi/e)^{-1} = e/pi', () => checkSimplify('(\\pi/e)^{-1}', 'e/\\pi'));
  test('(x^2/pi^3)^{-2} = pi^6/x^4', () =>
    checkSimplify('(x^2/\\pi^3)^{-2}', '\\pi^6/x^4'));
});

describe('Rules: Powers: Multiplication (float exponents)', () => {
  test('pi^{-0.4}*pi^{0.2} = pi^{-0.2}', () =>
    checkSimplify('\\pi^{-0.4}*\\pi^{0.2}', '\\pi^{-0.2}'));
  test('pi^{-0.4}/pi^{0.2} = pi^{-0.6}', () =>
    checkSimplify('\\pi^{-0.4}/\\pi^{0.2}', '\\pi^{-0.6}'));
  test('pi^{-0.2}*pi = pi^{0.8}', () =>
    checkSimplify('\\pi^{-0.2}*\\pi', '\\pi^{0.8}'));
  test('pi^{-0.2}/pi = pi^{-1.2}', () =>
    checkSimplify('\\pi^{-0.2}/\\pi', '\\pi^{-1.2}'));
  test('pi/pi^{-0.2} = pi^{1.2}', () =>
    checkSimplify('\\pi/\\pi^{-0.2}', '\\pi^{1.2}'));
});

describe('Rules: Powers and Denominators', () => {
  test('x/(pi/y)^3 = x*y^3/pi^3', () =>
    checkSimplify('x/(\\pi/y)^3', 'xy^3/\\pi^3'));
});

describe('Rules: Powers: Division (misc)', () => {
  test('pi^{0.2}/pi^{0.1} = pi^{0.1}', () =>
    checkSimplify('\\pi^{0.2}/\\pi^{0.1}', '\\pi^{0.1}'));
  test('x^{sqrt(2)}/x^3 = x^{sqrt(2)-3}', () =>
    checkSimplify('x^{\\sqrt{2}}/x^3', 'x^{\\sqrt{2}-3}'));
  test('x^{0.3}/x = 1/x^{0.7}', () => checkSimplify('x^{0.3}/x', '1/x^{0.7}'));
});

describe('Rules: Powers and Roots', () => {
  test('root4(16b^4) = 2|b|', () =>
    checkSimplify('\\sqrt[4]{16b^{4}}', '2|b|'));
  test('sqrt(x^4) = x^2', () => checkSimplify('\\sqrt{x^4}', 'x^2'));
  test('root4(x^6) = |x|^{3/2}', () =>
    checkSimplify('\\sqrt[4]{x^6}', [
      'Power',
      ['Abs', 'x'],
      ['Rational', 3, 2],
    ]));
  test('sqrt(x^6) = |x|^3', () => checkSimplify('\\sqrt{x^6}', '|x|^3'));
  test('root4(x^4) = |x|', () => checkSimplify('\\sqrt[4]{x^4}', '|x|'));
});

// The factor that a perfect square pulls out of a root is `x^n`, not
// `|x|^n`, when `x ≥ 0` or `n` is even (CE-2491).
describe('Rules: a perfect square out of a root of a real base', () => {
  const real = new ComputeEngine();
  real.declare('x', 'real');
  real.declare('y', 'real');
  const positive = new ComputeEngine();
  positive.declare('x', 'real');
  positive.declare('y', 'real');
  positive.assume(positive.parse('x > 0'));
  test.each([
    ['\\sqrt{x^5}', 'x^(5/2)', 'x^(5/2)'],
    ['\\sqrt{x^9}', 'x^(9/2)', 'x^(9/2)'],
    ['\\sqrt{x^3}', '|x| * sqrt(x)', 'x^(3/2)'],
    ['\\sqrt{x^6}', '|x|^3', 'x^3'],
    ['\\sqrt{x^4 y}', 'x^2 * sqrt(y)', 'x^2 * sqrt(y)'],
    ['\\sqrt{x^2 y}', '|x| * sqrt(y)', 'x * sqrt(y)'],
    ['\\sqrt[4]{x^8}', 'x^2', 'x^2'],
    ['\\sqrt[4]{x^{12}}', '|x|^3', 'x^3'],
    ['\\sqrt{x^5}-x^2\\sqrt{x}', '0', '0'],
  ])('%s', (input, forReal, forPositive) => {
    expect(real.parse(input).simplify().toString()).toBe(forReal);
    expect(positive.parse(input).simplify().toString()).toBe(forPositive);
  });

  test('the value at a negative x is the value of the root', () => {
    for (const input of ['\\sqrt{x^5}', '\\sqrt{x^9}', '\\sqrt[4]{x^8}']) {
      const e = real.parse(input);
      const at = (v: ReturnType<typeof real.parse>) => v.subs({ x: -2 }).N();
      expect(at(e.simplify()).re).toBeCloseTo(at(e).re, 10);
      expect(at(e.simplify()).im).toBeCloseTo(at(e).im, 10);
    }
  });

  test('a declared-complex base keeps the root', () => {
    const local = new ComputeEngine();
    local.declare('z', 'complex');
    expect(local.parse('\\sqrt{z^5}').simplify().toString()).toBe('sqrt(z^5)');
  });
});

// A product splits the square root of a product into a product of square
// roots only when all the factors but one are ≥ 0: √(x·y) is not √x·√y at
// x = y = -1 (CE-2503).
describe('Rules: the square root of a product in a product', () => {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  ce.declare('y', 'real');
  ce.declare('p', 'real');
  ce.assume(ce.parse('p > 0'));
  test.each([
    ['\\sqrt{x^3 y}', '|x| * sqrt(x * y)'],
    ['\\sqrt{x^5 y}', 'x^2 * sqrt(x * y)'],
    ['\\sqrt{x^7 y^3}', '|y| * sqrt(x * y) * |x|^3'],
    ['x\\sqrt{xy}', 'x * sqrt(x * y)'],
    ['\\sqrt{p x}\\sqrt{x}', 'x * sqrt(p)'],
    ['\\sqrt{xy}\\sqrt{xy}', 'x * y'],
  ])('%s', (input, expected) => {
    expect(ce.parse(input).simplify().toString()).toBe(expected);
  });

  test('the value at negative x and y is the value of the root', () => {
    for (const input of ['\\sqrt{x^3 y}', '\\sqrt{x^5 y}', 'x\\sqrt{xy}']) {
      const e = ce.parse(input);
      const at = (v: ReturnType<typeof ce.parse>) =>
        v.subs({ x: -1, y: -2 }).N();
      expect(at(e.simplify()).re).toBeCloseTo(at(e).re, 10);
      expect(at(e.simplify()).im).toBeCloseTo(at(e).im, 10);
    }
  });

  test('the sign is read from the declarations, not from the values', () => {
    const local = new ComputeEngine();
    local.declare('x', 'real');
    local.declare('y', 'real');
    local.assign('x', 1);
    local.assign('y', 1);
    const e = local.symbol('x').mul(local.parse('\\sqrt{xy}'));
    expect(e.toString()).toBe('x * sqrt(x * y)');
    local.assign('x', -1);
    local.assign('y', -1);
    expect(e.N().re).toBeCloseTo(-1, 10);
  });
});

describe('Rules: Common Denominator', () => {
  test('3/x-1/x = 2/x', () => checkSimplify('3/x-1/x', '2/x'));
  test.skip('1/(x+1)-1/x = -1/(x^2+x) -- common denominator for rational expressions not yet implemented', () =>
    checkSimplify('1/(x+1)-1/x', '-1 / (x^2 + x)'));
  test.skip('1/x-1/(x+1) = 1/(x^2+x) -- common denominator for rational expressions not yet implemented', () =>
    checkSimplify('1/x-1/(x+1)', '1 / (x^2 + x)'));
});

describe('Rules: Distribute', () => {
  test('(x+1)^2-x^2 = 2x+1', () => checkSimplify('(x+1)^2-x^2', '2x+1'));
  test('2*(x+h)^2-2*x^2 = 4xh+2h^2', () =>
    checkSimplify('2*(x+h)^2-2*x^2', '4xh+2h^2'));
});

describe('Rules: Ln', () => {
  test('ln(x^3)-3ln(x) = 0', () => checkSimplify('\\ln(x^3)-3\\ln(x)', '0'));
  test('ln(x^sqrt(2)) = sqrt(2)*ln(x)', () =>
    checkSimplify('\\ln(x^\\sqrt{2})', '\\sqrt{2} \\ln(x)'));
  // `x^(2/3)` is positive for a negative `x` too.
  test('ln(x^{2/3})-4/3*ln(x) = 2/3*ln(|x|)-4/3*ln(x)', () =>
    checkSimplify(
      '\\ln(x^{\\frac{2}{3}})-\\frac{4}{3}\\ln(x)',
      '\\frac{2}{3} \\ln(|x|)-\\frac{4}{3}\\ln(x)'
    ));
  test('ln(pi^{2/3})-1/3*ln(pi) = 1/3*ln(pi)', () =>
    checkSimplify(
      '\\ln(\\pi^{\\frac{2}{3}})-\\frac{1}{3}\\ln(\\pi)',
      '\\frac{1}{3} \\ln(\\pi)'
    ));
  test('ln(sqrt(x))-ln(x)/2 = 0', () =>
    checkSimplify('\\ln(\\sqrt{x})-\\ln(x)/2', 0));
  test('ln(3)+ln(1/3) = 0', () =>
    checkSimplify('\\ln(3)+\\ln(\\frac{1}{3})', 0));
  // Not combined: x and y are not known non-negative (decision of
  // 2026-10-01, cortex-js/compute-engine#397).
  test('ln(xy)-ln(x) stays', () =>
    checkSimplify('\\ln(xy)-\\ln(x)', '\\ln(xy)-\\ln(x)'));
  test('ln(y/x)+ln(x) stays', () =>
    checkSimplify('\\ln(y/x)+\\ln(x)', '\\ln(x)+\\ln(y/x)'));
  test('e^{ln(x)+x} = x*e^x', () => checkSimplify('e^{\\ln(x)+x}', 'x*e^x'));
  test('e^{ln(x)-2x} = x*e^{-2x}', () =>
    checkSimplify('e^{\\ln(x)-2x}', 'x*e^{-2x}'));
  test('e^{ln(x)-y^2} = x*exp(-y^2)', () =>
    checkSimplify('e^{\\ln(x)-y^2}', [
      'Multiply',
      'x',
      ['Exp', ['Negate', ['Power', 'y', 2]]],
    ]));
  test('e^{ln(x)-2*x} = x*e^{-2*x}', () =>
    checkSimplify('e^{\\ln(x)-2*x}', 'x*e^{-2*x}'));
  test('e^ln(x) = x', () => checkSimplify('e^\\ln(x)', 'x'));
  test('e^{3ln(x)} = x^3', () => checkSimplify('e^{3\\ln(x)}', 'x^3'));
  test('e^{ln(x)/3} = x^{1/3}', () =>
    checkSimplify('e^{\\ln(x)/3}', 'x^{1/3}'));
  test('ln(e^x*y) = x+ln(y)', () => checkSimplify('\\ln(e^x*y)', 'x+\\ln(y)'));
  test('ln((x+1)/e^{2x}) = ln(x+1)-2x', () =>
    checkSimplify('\\ln((x+1)/e^{2x})', '\\ln(x+1)-2x'));
});

describe('Rules: Log', () => {
  test('log_c(x^2) = 2*log_c(|x|)', () =>
    checkSimplify('\\log_c(x^2)', '2\\log_c(|x|)'));
  test('log_{1/2}(x) = -log_2(x)', () =>
    checkSimplify('\\log_{1/2}(x)', '-\\log_2(x)'));
  test('log_4(x^3) = 3*log_4(x)', () =>
    checkSimplify('\\log_4(x^3)', '3\\log_4(x)'));
  test('log_3(x^sqrt(2)) = sqrt(2)*log_3(x)', () =>
    checkSimplify('\\log_3(x^\\sqrt{2})', '\\sqrt{2} \\log_3(x)'));
  test('log_4(x^2) = 2*log_4(|x|)', () =>
    checkSimplify('\\log_4(x^2)', '2\\log_4(|x|)'));
  test('log_4(x^{2/3}) = 2/3*log_4(|x|)', () =>
    checkSimplify('\\log_4(x^{\\frac{2}{3}})', '\\frac{2}{3}\\log_4(|x|)'));
  test('log_4(x^{7/4}) = 7/4*log_4(x)', () =>
    checkSimplify('\\log_4(x^{\\frac{7}{4}})', '\\frac{7}{4}\\log_4(x)'));
  test('log_{1/2}(0) = infinity', () =>
    checkSimplify('\\log_{1/2}(0)', '\\infty'));
  // Not combined: x and y are not known non-negative (decision of
  // 2026-10-01, cortex-js/compute-engine#397).
  test('log_c(xy)-log_c(x) stays', () =>
    checkSimplify('\\log_c(xy)-\\log_c(x)', '\\log_c(xy)-\\log_c(x)'));
  test('log_c(y/x)+log_c(x) stays', () =>
    checkSimplify('\\log_c(y/x)+\\log_c(x)', '\\log_c(x)+\\log_c(y/x)'));
  test('c^{log_c(x)+x} = x*c^x', () =>
    checkSimplify('c^{\\log_c(x)+x}', 'x c^x'));
  test('c^{log_c(x)-2*x} = x*c^{-2x}', () =>
    checkSimplify('c^{\\log_c(x)-2*x}', 'x c^{-2*x}'));
  test('c^log_c(x) = x', () => checkSimplify('c^\\log_c(x)', 'x'));
  test('c^{3*log_c(x)} = x^3', () => checkSimplify('c^{3\\log_c(x)}', 'x^3'));
  test('c^{log_c(x)/3} = x^{1/3}', () =>
    checkSimplify('c^{\\log_c(x)/3}', 'x^{1/3}'));
  test('log_c(c^x*y) = x+log_c(y)', () =>
    checkSimplify('\\log_c(c^x*y)', 'x+\\log_c(y)'));
  test('log_c(c^x/|y|) = x-log_c(|y|)', () =>
    checkSimplify('\\log_c(c^x/|y|)', 'x-\\log_c(|y|)'));
  test('log_c(y/c^x) = log_c(y)-x', () =>
    checkSimplify('\\log_c(y/c^x)', '\\log_c(y)-x'));
  test('log_c(c) = 1', () => checkSimplify('\\log_c(c)', 1));
  test('log_c(c^x) = x', () => checkSimplify('\\log_c(c^x)', 'x'));
  // `Log(x, b)` is `Ln(x) / Ln(b)` at every point (ruled 2026-09-01):
  // `Log(0, c)` with a SYMBOLIC base has no single value (`−∞` for
  // `c > 1`, `+∞` for `0 < c < 1`, `~oo` for a complex `c`), so simplify
  // declines (it used to rewrite to NaN); `Log(3, 1) = ln 3 / 0 = ~oo`
  // (it used to rewrite to NaN).
  test('log_c(0) declines for a symbolic base', () =>
    checkSimplify('\\log_c(0)', '\\log_{c}(0)'));
  test('log_1(3) = ~oo', () => checkSimplify('\\log_1(3)', '\\tilde\\infty'));
  test('log_2(x)-log_2(xy) stays: x, y not known non-negative', () =>
    checkSimplify('\\log_2(x)-\\log_2(xy)', '\\log_2(x)-\\log_2(xy)'));
  test('3^{log_3(x)+2} = 9x', () => checkSimplify('3^{\\log_3(x)+2}', '9x'));
});

describe('Rules: Change of Base', () => {
  // NOTE: `log_c(a)·ln(a) = ln(c)` is mathematically false — log_c(a) = ln(a)/ln(c),
  // so log_c(a)·ln(a) = ln(a)²/ln(c), not ln(c). (Removed a skipped test that
  // asserted the wrong identity.)
  test('log_c(a)/log_c(b) = ln(a)/ln(b)', () =>
    checkSimplify('\\log_c(a)/\\log_c(b)', '\\ln(a)/\\ln(b)'));
  test('log_c(a)/ln(a) = 1/ln(c)', () =>
    checkSimplify('\\log_c(a)/\\ln(a)', '1/\\ln(c)'));
  test('ln(a)/log_c(a) = ln(c)', () =>
    checkSimplify('\\ln(a)/\\log_c(a)', '\\ln(c)'));
});

describe('Rules: Absolute Value', () => {
  test('|x/pi| = |x|/pi', () =>
    checkSimplify('|\\frac{x}{\\pi}|', '\\frac{|x|}{\\pi}'));
  test('|2/x| = 2/|x|', () =>
    checkSimplify('|\\frac{2}{x}|', '\\frac{2}{|x|}'));
  test('|x|^{4/3} = x^{4/3}', () => checkSimplify('|x|^{4/3}', 'x^{4/3}'));
  test('|xy|-|x|*|y| = 0', () => checkSimplify('|xy|-|x|*|y|', '0'));
  test('||x|+1| = |x|+1', () => checkSimplify('||x|+1|', '|x|+1'));
  test('| |x| | = |x|', () => checkSimplify('| |x| |', '|x|'));
  test('|2/x|-1/|x| = 1/|x|', () => checkSimplify('|2/x|-1/|x|', '1/|x|'));
  test('|1/x|-1/|x| = 0', () => checkSimplify('|1/x|-1/|x|', '0'));
  test('|x||y|-|xy| = 0', () => checkSimplify('|x||y|-|xy|', '0'));
  test('|-x| = |x|', () => checkSimplify('|-x|', '|x|'));
  test('|pi*x| = pi*|x|', () => checkSimplify('|\\pi * x|', '\\pi * |x|'));
  test('|-pi*x| = pi*|x|', () => checkSimplify('|-\\pi * x|', '\\pi * |x|'));
  test('|x|^4 = x^4', () => checkSimplify('|x|^4', 'x^4'));
  test('|x^2| = x^2', () => checkSimplify('|x^2|', 'x^2'));
  test('|x^3| = |x|^3', () => checkSimplify('|x^3|', '|x|^3'));
  test('|x^{3/5}| = |x|^{3/5}', () => checkSimplify('|x^{3/5}|', '|x|^{3/5}'));
  test('|x^{2/3}| = x^{2/3}', () => checkSimplify('|x^{2/3}|', 'x^{2/3}'));
  test('|x^{4/5}| = x^{4/5}', () => checkSimplify('|x^{4/5}|', 'x^{4/5}'));
  test('|-|-x|| = |x|', () => checkSimplify('|-|-x||', '|x|'));
});

describe('Rules: Even Functions and Absolute Value', () => {
  test('cos(|x+2|) = cos(x+2)', () =>
    checkSimplify('\\cos(|x+2|)', '\\cos(x+2)'));
  test('sec(|x+2|) = sec(x+2)', () =>
    checkSimplify('\\sec(|x+2|)', '\\sec(x+2)'));
  test('cosh(|x+2|) = cosh(x+2)', () =>
    checkSimplify('\\cosh(|x+2|)', '\\cosh(x+2)'));
  test('sech(|x+2|) = sech(x+2)', () =>
    checkSimplify('\\sech(|x+2|)', '\\sech(x+2)'));
});

describe('Rules: Odd Functions and Absolute Value', () => {
  // Sin, Tan, Cot, and Csc are odd but periodic: they are NOT sign-fixed on
  // the positive axis (e.g. sin(4) < 0), so |f(x)| != f(|x|) in general.
  // Counter-example: |sin(4)| = 0.757 but sin(|4|) = sin(4) = -0.757.
  // These must stay unchanged under simplify.
  test('|sin(x)| stays |sin(x)| (sin is periodic, not sign-fixed)', () =>
    checkSimplify('|\\sin(x)|', '|\\sin(x)|'));
  test('|tan(x)| stays |tan(x)| (tan is periodic, not sign-fixed)', () =>
    checkSimplify('|\\tan(x)|', '|\\tan(x)|'));
  test('|cot(x)| stays |cot(x)| (cot is periodic, not sign-fixed)', () =>
    checkSimplify('|\\cot(x)|', '|\\cot(x)|'));
  test('|csc(x)| stays |csc(x)| (csc is periodic, not sign-fixed)', () =>
    checkSimplify('|\\csc(x)|', '|\\csc(x)|'));
  test('|sin(4)| = sin(4) numerically (not sin(|4|))', () => {
    const lhs = ce.parse('|\\sin(4)|').simplify().N();
    const rhs = ce.parse('|\\sin(4)|').N();
    expect(lhs.re).toBeCloseTo(rhs.re, 10);
    expect(lhs.re).toBeCloseTo(0.7568024953, 8);
  });
  // Arcsin is not real for |x| > 1, and there the two sides differ:
  // |Arcsin(2)| is 2.05, and Arcsin(|2|) is 1.57 - 1.32i.
  test('|arcsin(x)| stays |arcsin(x)|', () =>
    checkSimplify('|\\arcsin(x)|', '|\\arcsin(x)|'));
  test('|arctan(x)| = arctan(|x|)', () =>
    checkSimplify('|\\arctan(x)|', '\\arctan(|x|)'));
  // Arccot is odd, but under this engine's (0, pi) range convention it is
  // NOT sign-fixed on the positive axis when reflected through Abs.
  // Counter-example: |Arccot(-2)| ~= 2.678 but Arccot(|-2|) = Arccot(2) ~= 0.464.
  test('|arcctg(x)| stays |arcctg(x)| (arccot range is (0,pi), not sign-fixed)', () =>
    checkSimplify('|\\arcctg(x)|', '|\\arcctg(x)|'));
  test('|arcctg(-2)| = 2.678... numerically (not arcctg(2))', () => {
    const lhs = ce.parse('|\\arcctg(-2)|').simplify().N();
    expect(lhs.re).toBeCloseTo(2.6779450446, 8);
  });
  // Arccsc is not real for |x| < 1, as for Arcsin above.
  test('|arccsc(x)| stays |arccsc(x)|', () =>
    checkSimplify('|\\arccsc(x)|', '|\\arccsc(x)|'));
  test('|sinh(x)| = sinh(|x|)', () =>
    checkSimplify('|\\sinh(x)|', '\\sinh(|x|)'));
  test('|tanh(x)| = tanh(|x|)', () =>
    checkSimplify('|\\tanh(x)|', '\\tanh(|x|)'));
  test('|coth(x)| = coth(|x|)', () =>
    checkSimplify('|\\coth(x)|', '\\coth(|x|)'));
  test('|csch(x)| = csch(|x|)', () =>
    checkSimplify('|\\csch(x)|', '\\csch(|x|)'));
  test('|arsinh(x)| = arsinh(|x|)', () =>
    checkSimplify('|\\arsinh(x)|', '\\arsinh(|x|)'));
  // Artanh is not real for |x| > 1 and Arcoth is not real for |x| < 1, as for
  // Arcsin above: |Artanh(2)| is 1.66, and Artanh(|2|) is 0.55 - 1.57i.
  test('|artanh(x)| stays |artanh(x)|', () =>
    checkSimplify('|\\artanh(x)|', '|\\artanh(x)|'));
  test('|arccoth(x)| stays |arccoth(x)|', () =>
    checkSimplify(
      '|\\operatorname{arccoth}(x)|',
      '|\\operatorname{arccoth}(x)|'
    ));
  test('|arcsch(x)| = arcsch(|x|)', () =>
    checkSimplify('|\\arcsch(x)|', '\\arcsch(|x|)'));
});

describe('Rules: Powers and Infinity', () => {
  test('pi^infinity = infinity', () =>
    checkSimplify('\\pi^\\infty', '\\infty'));
  test('e^infinity = infinity', () => checkSimplify('e^\\infty', '\\infty'));
  test('pi^{-infinity} = 0', () => checkSimplify('\\pi^{-\\infty}', 0));
  test('e^{-infinity} = 0', () => checkSimplify('e^{-\\infty}', 0));
  test('(1/2)^{-infinity} = infinity', () =>
    checkSimplify('(1/2)^{-\\infty}', '\\infty'));
  test('(-infinity)^4 = infinity', () =>
    checkSimplify('(-\\infty)^4', '\\infty'));
  test('infinity^4 = infinity', () => checkSimplify('\\infty^4', '\\infty'));
  test('(-infinity)^{1/3} = -infinity', () =>
    checkSimplify('(-\\infty)^{1/3}', '-\\infty'));
  test('infinity^{1/3} = infinity', () =>
    checkSimplify('\\infty^{1/3}', '\\infty'));
  test('1^{-infinity} = NaN', () =>
    checkSimplify('1^{-\\infty}', '\\operatorname{NaN}'));
  test('1^{infinity} = NaN', () =>
    checkSimplify('1^{\\infty}', '\\operatorname{NaN}'));
  test('infinity^0 = NaN', () =>
    checkSimplify('\\infty^0', '\\operatorname{NaN}'));
  test('infinity^{-3} = 0', () => checkSimplify('\\infty^{-3}', '0'));
  test('(-infinity)^{-5} = 0', () => checkSimplify('(-\\infty)^{-5}', '0'));
  test('infinity^{1.4} = infinity', () =>
    checkSimplify('(\\infty)^{1.4}', '\\infty'));
  test('infinity^{-2} = 0', () => checkSimplify('(\\infty)^{-2}', 0));
});

describe('Rules: Logs and Infinity', () => {
  test('log_infinity(infinity) = NaN', () =>
    checkSimplify('\\log_\\infty(\\infty)', '\\operatorname{NaN}'));
  // Note: this test case has a parse error in original (mismatched braces)
  // '\\log_{1/5}(\\infty}' — skipping
  test('log_{0.5}(infinity) = -infinity', () =>
    checkSimplify('\\log_{0.5}(\\infty)', '-\\infty'));
});

describe('Rules: Roots and Infinity', () => {
  test('cbrt(infinity) = infinity', () =>
    checkSimplify('\\sqrt[3]{\\infty}', '\\infty'));
});

describe('Rules: Multiplication and Infinity', () => {
  test('0*infinity = NaN', () =>
    checkSimplify('0*\\infty', '\\operatorname{NaN}'));
  test('0*(-infinity) = NaN', () =>
    checkSimplify('0*(-\\infty)', '\\operatorname{NaN}'));
  test('(-0.5)*infinity = -infinity', () =>
    checkSimplify('(-0.5)*\\infty', '-\\infty'));
});

describe('Rules: Division and Infinity', () => {
  test('infinity/infinity = NaN', () =>
    checkSimplify('\\infty/\\infty', '\\operatorname{NaN}'));
  test('(-infinity)/(1-3) = infinity', () =>
    checkSimplify('(-\\infty)/(1-3)', '\\infty'));
  test('infinity/2 = infinity', () => checkSimplify('\\infty/2', '\\infty'));
  test('infinity/(-2) = -infinity', () =>
    checkSimplify('\\infty/(-2)', '-\\infty'));
  test('(-infinity)/2 = -infinity', () =>
    checkSimplify('(-\\infty)/2', '-\\infty'));
  test('(-infinity)/(-2) = infinity', () =>
    checkSimplify('(-\\infty)/(-2)', '\\infty'));
  test('(-infinity)/infinity = NaN', () =>
    checkSimplify('(-\\infty)/\\infty', '\\operatorname{NaN}'));
  test('infinity/0.5 = infinity', () =>
    checkSimplify('\\infty/0.5', '\\infty'));
  test('infinity/0 = complex infinity', () =>
    checkSimplify('\\infty/0', '\\tilde\\infty'));
  test('(-infinity)/1.7 = -infinity', () =>
    checkSimplify('(-\\infty)/1.7', '-\\infty'));
});

describe('Rules: Trig and Infinity', () => {
  // The circular functions declare the FINITE `complex` carrier — no
  // value at any infinity — so an infinite argument is an
  // incompatible-type error on the evaluate route, and SIMPLIFY DECLINES
  // rather than claiming the old `NaN`.
  test('sin(infinity) declines', () =>
    checkSimplify('\\sin(\\infty)', '\\sin(\\infty)'));
  test('cos(infinity) declines', () =>
    checkSimplify('\\cos(\\infty)', '\\cos(\\infty)'));
  test('tan(infinity) declines', () =>
    checkSimplify('\\tan(\\infty)', '\\tan(\\infty)'));
  test('cot(infinity) declines', () =>
    checkSimplify('\\cot(\\infty)', '\\cot(\\infty)'));
  test('sec(infinity) declines', () =>
    checkSimplify('\\sec(\\infty)', '\\sec(\\infty)'));
  test('csc(infinity) declines', () =>
    checkSimplify('\\csc(\\infty)', '\\csc(\\infty)'));
  test('sin(-infinity) declines', () =>
    checkSimplify('\\sin(-\\infty)', '\\sin(-\\infty)'));
  test('cos(-infinity) declines', () =>
    checkSimplify('\\cos(-\\infty)', '\\cos(-\\infty)'));
  test('tan(-infinity) declines', () =>
    checkSimplify('\\tan(-\\infty)', '\\tan(-\\infty)'));
  test('cot(-infinity) declines', () =>
    checkSimplify('\\cot(-\\infty)', '\\cot(-\\infty)'));
  test('sec(-infinity) declines', () =>
    checkSimplify('\\sec(-\\infty)', '\\sec(-\\infty)'));
  test('csc(-infinity) declines', () =>
    checkSimplify('\\csc(-\\infty)', '\\csc(-\\infty)'));
});

describe('Rules: Inverse Trig and Infinity', () => {
  // Arcsin/Arccos also carry the finite `complex` carrier (they diverge
  // toward every infinity): simplify declines, the evaluate route
  // reports the incompatible-type error.
  test('arcsin(infinity) declines', () =>
    checkSimplify('\\arcsin(\\infty)', '\\arcsin(\\infty)'));
  test('arccos(infinity) declines', () =>
    checkSimplify('\\arccos(\\infty)', '\\arccos(\\infty)'));
  test('arcsin(-infinity) declines', () =>
    checkSimplify('\\arcsin(-\\infty)', '\\arcsin(-\\infty)'));
  test('arccos(-infinity) declines', () =>
    checkSimplify('\\arccos(-\\infty)', '\\arccos(-\\infty)'));
  test('arctan(infinity) = pi/2', () =>
    checkSimplify('\\arctan(\\infty)', '\\frac{\\pi}{2}'));
  test('arctan(-infinity) = -pi/2', () =>
    checkSimplify('\\arctan(-\\infty)', '\\frac{-\\pi}{2}'));
  test('arcctg(infinity) = 0', () => checkSimplify('\\arcctg(\\infty)', 0));
  test('arcctg(-infinity) = pi', () =>
    checkSimplify('\\arcctg(-\\infty)', '\\pi'));
  test('arcsec(infinity) = pi/2', () =>
    checkSimplify('\\arcsec(\\infty)', '\\frac{\\pi}{2}'));
  test('arcsec(-infinity) = pi/2', () =>
    checkSimplify('\\arcsec(-\\infty)', '\\frac{\\pi}{2}'));
  test('arccsc(infinity) = 0', () => checkSimplify('\\arccsc(\\infty)', 0));
  test('arccsc(-infinity) = 0', () => checkSimplify('\\arccsc(-\\infty)', 0));
});

describe('Rules: Hyperbolic Trig and Infinity', () => {
  test('sinh(infinity) = infinity', () =>
    checkSimplify('\\sinh(\\infty)', '\\infty'));
  test('sinh(-infinity) = -infinity', () =>
    checkSimplify('\\sinh(-\\infty)', '-\\infty'));
  test('cosh(infinity) = infinity', () =>
    checkSimplify('\\cosh(\\infty)', '\\infty'));
  test('cosh(-infinity) = infinity', () =>
    checkSimplify('\\cosh(-\\infty)', '\\infty'));
  test('tanh(infinity) = 1', () => checkSimplify('\\tanh(\\infty)', 1));
  test('tanh(-infinity) = -1', () => checkSimplify('\\tanh(-\\infty)', -1));
  test('coth(infinity) = 1', () => checkSimplify('\\coth(\\infty)', 1));
  test('coth(-infinity) = -1', () => checkSimplify('\\coth(-\\infty)', -1));
  test('sech(infinity) = 0', () => checkSimplify('\\sech(\\infty)', 0));
  test('sech(-infinity) = 0', () => checkSimplify('\\sech(-\\infty)', 0));
  test('csch(infinity) = 0', () => checkSimplify('\\csch(\\infty)', 0));
  test('csch(-infinity) = 0', () => checkSimplify('\\csch(-\\infty)', 0));
});

describe('Rules: Inverse Hyperbolic Trig and Infinity', () => {
  test('arsinh(-infinity) = -infinity', () =>
    checkSimplify('\\arsinh(-\\infty)', '-\\infty'));
  // The imaginary asymptotes of the principal branch (they used to be
  // rewritten to NaN, contradicting the evaluate route's values).
  test('artanh(infinity) = -i pi/2', () =>
    checkSimplify('\\artanh(\\infty)', '-\\frac{\\pi}{2}i'));
  test('artanh(-infinity) = i pi/2', () =>
    checkSimplify('\\artanh(-\\infty)', '\\frac{\\pi}{2}i'));
  test('arccoth(infinity) = 0', () =>
    checkSimplify('\\operatorname{arccoth}(\\infty)', 0));
  test('arccoth(-infinity) = 0', () =>
    checkSimplify('\\operatorname{arccoth}(-\\infty)', 0));
  // Both real approaches give arcosh(0) = iπ/2 (the old NaN rewrite
  // contradicted the evaluate route's value).
  test('arsech(infinity) = i pi/2', () =>
    checkSimplify('\\arsech(\\infty)', '\\frac{\\pi}{2}i'));
  test('arsech(-infinity) = i pi/2', () =>
    checkSimplify('\\arsech(-\\infty)', '\\frac{\\pi}{2}i'));
  test('arcsch(infinity) = 0', () => checkSimplify('\\arcsch(\\infty)', 0));
  test('arcsch(-infinity) = 0', () => checkSimplify('\\arcsch(-\\infty)', 0));
});

describe('Rules: Hyperbolic Trig (arccoth repeat)', () => {
  test('|arccoth(x)| stays |arccoth(x)|', () =>
    checkSimplify(
      '|\\operatorname{arccoth}(x)|',
      '|\\operatorname{arccoth}(x)|'
    ));
});

describe('Rules: odd and even functions of a negated argument', () => {
  // simplify() moves the sign out of the argument of an odd or even function,
  // for a negative number as for `Negate(x)`, so that the terms of a sum
  // cancel. evaluate() keeps `f(-1)` exact and unchanged.
  const cases: [Expression, string, string][] = [
    [
      ['Subtract', ['SinIntegral', 1], ['SinIntegral', -1]],
      '2SinIntegral(1)',
      '-SinIntegral(-1) + SinIntegral(1)',
    ],
    [['Subtract', ['Sin', 1], ['Sin', -1]], '2sin(1)', '-sin(-1) + sin(1)'],
    [['Add', ['Erf', ['Negate', 'x']], ['Erf', 'x']], '0', 'Erf(x) + Erf(-x)'],
    [['Subtract', ['Cos', -2], ['Cos', 2]], '0', '-cos(2) + cos(-2)'],
    [['Subtract', ['Cosh', -2], ['Cosh', 2]], '0', '-cosh(2) + cosh(-2)'],
    [
      ['Subtract', ['Sinh', 1], ['Sinh', -1]],
      '2sinh(1)',
      '-sinh(-1) + sinh(1)',
    ],
    [
      ['Add', ['Arctan', ['Rational', -1, 2]], ['Arctan', ['Rational', 1, 2]]],
      '0',
      'arctan(-1/2) + arctan(1/2)',
    ],
    [
      [
        'Add',
        ['FresnelS', -3],
        ['FresnelS', 3],
        ['FresnelC', -3],
        ['FresnelC', 3],
        ['Erfi', -1],
        ['Erfi', 1],
        ['SinhIntegral', -1],
        ['SinhIntegral', 1],
      ],
      '0',
      'SinhIntegral(-1) + SinhIntegral(1) + FresnelS(-3) + FresnelS(3) + FresnelC(-3) + FresnelC(3) + Erfi(-1) + Erfi(1)',
    ],
    [
      [
        'Add',
        ['Arcsin', ['Negate', 'y']],
        ['Arcsin', 'y'],
        ['Arsinh', -2],
        ['Arsinh', 2],
        ['Artanh', ['Negate', 'y']],
        ['Artanh', 'y'],
      ],
      '0',
      'arcsin(y) + arcsin(-y) + artanh(y) + artanh(-y) + arsinh(-2) + arsinh(2)',
    ],
    [
      [
        'Add',
        ['Arccsc', -2],
        ['Arccsc', 2],
        ['Arccsc', ['Negate', 'y']],
        ['Arccsc', 'y'],
        ['Arcsch', ['Rational', -1, 2]],
        ['Arcsch', ['Rational', 1, 2]],
        ['Arcsch', ['Negate', 'y']],
        ['Arcsch', 'y'],
      ],
      '0',
      // evaluate() folds the special values arccsc(∓2) = ∓π/6, which cancel
      'arccsc(y) + arccsc(-y) + arcsch(y) + arcsch(-y) + arcsch(-1/2) + arcsch(1/2)',
    ],
  ];
  for (const [input, simplified, evaluated] of cases) {
    test(`simplify ${JSON.stringify(input)}`, () => {
      const expr = ce.expr(input);
      expect(expr.simplify().toString()).toBe(simplified);
      expect(expr.evaluate().toString()).toBe(evaluated);
    });
  }

  test('a negative rational moves out although the cost grows', () =>
    expect(
      ce
        .expr(['Sin', ['Rational', -1, 3]])
        .simplify()
        .toString()
    ).toBe('-sin(1/3)'));

  test('the definite integral of a·sin(t)/t over [−1, 1]', () =>
    expect(
      ce
        .parse('\\int_{-1}^1 \\frac{a\\sin t}{t}\\,dt')
        .evaluate()
        .simplify()
        .toString()
    ).toBe('2a * SinIntegral(1)'));

  test('a complex argument keeps its form', () =>
    expect(
      ce
        .expr(['Erf', ['Complex', -1, 1]])
        .simplify()
        .toString()
    ).toBe('Erf((-1 + i))'));

  // A user definition that shadows a library function has another value, so
  // the sign rules of the library function must not apply to it. With
  // `f(t) := t^3 + 1`, `f(-x)` is 1 - x^3: the odd rule f(-x) -> -f(x) would
  // give -x^3 - 1, and the even rule f(-x) -> f(x) would give x^3 + 1. Each
  // case uses its own engine: the definition stays in the scope.
  for (const name of ['Erf', 'Arctan', 'Sinh', 'Sin', 'Cos', 'Cosh']) {
    test(`a shadowed ${name} keeps its value`, () => {
      const engine = new ComputeEngine();
      engine.declare(name, 'function');
      engine.assign(name, engine.parse('t \\mapsto t^3 + 1'));
      const negated = engine.expr([name, ['Negate', 'x']]).simplify();
      expect(negated.evaluate().toString()).toBe('1 - x^3');
      expect(engine.expr([name, -2]).simplify().evaluate().toString()).toBe(
        '-7'
      );
      expect(
        engine
          .expr(['Add', [name, 'x'], [name, ['Negate', 'x']]])
          .simplify()
          .evaluate()
          .toString()
      ).toBe('2');
    });
  }
});

// A user definition that shadows a library function has another value, so no
// identity of the library function applies to its calls: not the special
// values (`sin(0) = 0`), and not the identities that select the function
// inside a sum or a product (`sin²x + cos²x = 1`). For each case, the
// functions in the first column are defined by the user, and `simplify()`
// must keep the value that `evaluate()` gives. Each case uses its own
// engine: the definitions stay in the scope.
describe('SIMPLIFY a call of a shadowed library function', () => {
  const X = 'x';
  const cases: [string[], string, Expression[]][] = [
    [
      ['Sin'],
      't \\mapsto t+1',
      [
        ['Sin', 0],
        ['Sin', 'Pi'],
        ['Sin', ['Divide', 'Pi', 6]],
        ['Multiply', 2, ['Sin', X], ['Cos', X]],
      ],
    ],
    [
      ['Sin', 'Cos'],
      't \\mapsto t+1',
      [
        ['Add', ['Power', ['Sin', X], 2], ['Power', ['Cos', X], 2]],
        ['Subtract', 1, ['Power', ['Sin', X], 2]],
        ['Multiply', 2, ['Sin', X], ['Cos', X]],
      ],
    ],
    [
      ['Cos'],
      't \\mapsto t+1',
      [
        ['Cos', 'Pi'],
        ['Add', ['Power', ['Sin', X], 2], ['Power', ['Cos', X], 2]],
        ['Subtract', 1, ['Power', ['Cos', X], 2]],
      ],
    ],
    [
      ['Tan'],
      't \\mapsto t+1',
      [
        ['Tan', 0],
        ['Tan', ['Divide', 'Pi', 4]],
      ],
    ],
    [
      ['Csc', 'Cot'],
      't \\mapsto t+1',
      [
        ['Csc', ['Divide', 'Pi', 2]],
        ['Cot', ['Divide', 'Pi', 4]],
      ],
    ],
    [
      ['Sinh', 'Tanh'],
      't \\mapsto t+1',
      [
        ['Sinh', 0],
        ['Tanh', 0],
      ],
    ],
    [['Arsinh'], 't \\mapsto t+1', [['Arsinh', 0]]],
    [
      ['Ln'],
      't \\mapsto t+1',
      [
        ['Ln', 1],
        ['Ln', 'ExponentialE'],
        ['Ln', ['Exp', X]],
        ['Ln', ['Power', X, 2]],
        ['Exp', ['Ln', X]],
      ],
    ],
    [
      ['Log'],
      't \\mapsto t+1',
      [
        ['Log', 100],
        ['Log', ['Power', 10, X]],
        ['Log', ['Power', X, 2]],
      ],
    ],
    [
      ['Exp', 'Ln'],
      't \\mapsto t+1',
      [
        ['Ln', ['Exp', X]],
        ['Add', ['Ln', ['Exp', X]], 1],
      ],
    ],
    [
      ['Abs'],
      't \\mapsto t+1',
      [
        ['Abs', -2],
        ['Abs', ['Negate', X]],
        ['Abs', ['Multiply', X, 'y']],
        ['Power', ['Abs', X], 2],
      ],
    ],
    [
      ['Sqrt'],
      't \\mapsto t+1',
      [
        ['Sqrt', 4],
        ['Sqrt', 8],
        ['Sqrt', ['Power', X, 2]],
        ['Power', ['Sqrt', X], 2],
        ['Multiply', ['Sqrt', 2], ['Sqrt', 3]],
      ],
    ],
    [
      ['Root'],
      '(t,n) \\mapsto t+n',
      [
        ['Root', 8, 3],
        ['Power', ['Root', X, 3], 3],
      ],
    ],
    [
      ['Factorial'],
      't \\mapsto t+1',
      [['Divide', ['Factorial', ['Add', 'n', 1]], ['Factorial', 'n']]],
    ],
    [
      ['Binomial'],
      '(a,b) \\mapsto a+b',
      [
        ['Binomial', 'n', 0],
        ['Binomial', 'n', 1],
      ],
    ],
  ];
  for (const [names, body, inputs] of cases) {
    for (const input of inputs) {
      test(`${names.join(', ')}: ${JSON.stringify(input)}`, () => {
        const engine = new ComputeEngine();
        for (const name of names) {
          engine.declare(name, 'function');
          engine.assign(name, engine.parse(body));
        }
        const expr = engine.expr(input);
        expect(expr.simplify().evaluate().toString()).toBe(
          expr.evaluate().toString()
        );
      });
    }
  }

  // A rewrite that keeps the calls of the user function, and uses them only
  // as values, still applies.
  test('a rewrite that keeps the calls applies', () => {
    const engine = new ComputeEngine();
    engine.declare('Sin', 'function');
    engine.assign('Sin', engine.parse('t \\mapsto t+1'));
    expect(
      engine
        .expr(['Multiply', ['Sin', 'x'], ['Sin', 'x']])
        .simplify()
        .toString()
    ).toBe('Sin(x)^2');
  });

  // The arguments of a call of the user function stay visible to the rules.
  // In a sum or a product, the summand `Sin(k)` depends on the index `k`, so
  // the sum must not be done as the sum of a constant: `3sin(k)` or
  // `n·sin(k)` has the index as a free variable. The value at n = 3 is
  // compared too, because `evaluate()` keeps a sum to `n` symbolic.
  const binders: Expression[] = [
    ['Sum', ['Sin', 'k'], ['Limits', 'k', 1, 3]],
    ['Sum', ['Sin', 'k'], ['Limits', 'k', 1, 'n']],
    ['Sum', ['Multiply', 'k', ['Sin', 'k']], ['Limits', 'k', 1, 'n']],
    ['Product', ['Sin', 'k'], ['Limits', 'k', 1, 'n']],
  ];
  for (const input of binders) {
    test(`a binder keeps its index: ${JSON.stringify(input)}`, () => {
      const engine = new ComputeEngine();
      engine.declare('Sin', 'function');
      engine.assign('Sin', engine.parse('t \\mapsto t+1'));
      const expr = engine.expr(input);
      const simplified = expr.simplify();
      expect(simplified.unknowns).not.toContain('k');
      expect(simplified.evaluate().toString()).toBe(expr.evaluate().toString());
      const at3 = (e: typeof expr) => e.subs({ n: 3 }).evaluate().toString();
      expect(at3(simplified)).toBe(at3(expr));
    });
  }

  // The rules must see each call of the user function, not only the
  // different calls: `sin(x)² + cos(x)² + sin(x) + cos(x)` has the same
  // different calls as `sin(x) + cos(x) + 1`, but not the same value. The
  // two values are compared at x = 2.
  const counted: [string[], Expression][] = [
    [
      ['Sin', 'Cos'],
      [
        'Add',
        ['Power', ['Sin', 'x'], 2],
        ['Power', ['Cos', 'x'], 2],
        ['Sin', 'x'],
        ['Cos', 'x'],
      ],
    ],
    [['Sqrt'], ['Multiply', ['Sqrt', 'x'], ['Add', ['Sqrt', 'x'], 1]]],
    [
      ['Sqrt'],
      ['Add', ['Multiply', ['Sqrt', 'x'], ['Sqrt', 'x']], ['Sqrt', 'x']],
    ],
  ];
  for (const [names, input] of counted) {
    test(`each call counts: ${JSON.stringify(input)}`, () => {
      const engine = new ComputeEngine();
      for (const name of names) {
        engine.declare(name, 'function');
        engine.assign(name, engine.parse('t \\mapsto t+1'));
      }
      const expr = engine.expr(input);
      const at2 = (e: typeof expr) => e.subs({ x: 2 }).evaluate().toString();
      expect(at2(expr.simplify())).toBe(at2(expr));
    });
  }

  test('the Fu and trig strategies keep the user function', () => {
    const engine = new ComputeEngine();
    for (const name of ['Sin', 'Cos']) {
      engine.declare(name, 'function');
      engine.assign(name, engine.parse('t \\mapsto t+1'));
    }
    const pythagorean = engine.parse('\\sin(x)^2+\\cos(x)^2');
    expect(pythagorean.simplify({ strategy: 'fu' }).toString()).toBe(
      'Sin(x)^2 + Cos(x)^2'
    );
    expect(
      engine.parse('e^{ix}').simplify({ strategy: 'trig' }).toString()
    ).toBe('e^(i * x)');
  });

  // A function parameter or a block local can also have a library name. It
  // is bound in the local scope of the function body or of the block.
  const user: Expression = ['Function', ['Add', 't', 1], 't'];
  const locals: [string, Expression][] = [
    [
      'a parameter Sin',
      ['Apply', ['Function', ['Add', ['Sin', 0], ['Sin', 'x']], 'Sin'], user],
    ],
    [
      'the parameters Sin and Cos',
      [
        'Apply',
        [
          'Function',
          ['Add', ['Power', ['Sin', 'x'], 2], ['Power', ['Cos', 'x'], 2]],
          'Sin',
          'Cos',
        ],
        user,
        user,
      ],
    ],
    [
      'a block local Ln',
      [
        'Block',
        ['Declare', 'Ln', "'function'"],
        ['Assign', 'Ln', user],
        ['Ln', 1],
      ],
    ],
  ];
  for (const [label, input] of locals) {
    test(label, () => {
      const engine = new ComputeEngine();
      const expr = engine.expr(input);
      expect(expr.simplify().evaluate().toString()).toBe(
        expr.evaluate().toString()
      );
    });
  }

  test('a function literal with a parameter Sin keeps its body', () => {
    const engine = new ComputeEngine();
    expect(
      engine
        .expr(['Function', ['Add', ['Sin', 0], ['Sin', 'x']], 'Sin'])
        .simplify()
        .toString()
    ).toBe('("Sin") => Sin(x) + Sin(0)');
  });

  // The Fu strategy must not apply `sin² + cos² = 1` to the calls of a
  // parameter or a block local named `Sin` and `Cos`.
  const fuLocals: [string, Expression][] = [
    [
      'the parameters Sin and Cos',
      [
        'Apply',
        [
          'Function',
          ['Add', ['Power', ['Sin', 'x'], 2], ['Power', ['Cos', 'x'], 2]],
          'Sin',
          'Cos',
        ],
        user,
        user,
      ],
    ],
    [
      'the block locals Sin and Cos',
      [
        'Block',
        ['Declare', 'Sin', "'function'"],
        ['Declare', 'Cos', "'function'"],
        ['Assign', 'Sin', user],
        ['Assign', 'Cos', user],
        ['Add', ['Power', ['Sin', 'x'], 2], ['Power', ['Cos', 'x'], 2]],
      ],
    ],
  ];
  for (const [label, input] of fuLocals) {
    test(`the Fu strategy keeps ${label}`, () => {
      const engine = new ComputeEngine();
      const expr = engine.expr(input);
      expect(expr.simplify({ strategy: 'fu' }).evaluate().toString()).toBe(
        expr.evaluate().toString()
      );
    });
  }

  // In `(Sin) ↦ e^{ix}`, the trig strategy must not write `cos(x) +
  // i·sin(x)`: in the function body, `Sin` is the parameter. The boxed
  // result could still hold a call of the library `Sin`, so the test reads
  // its MathJSON again, where `Sin` is bound to the parameter.
  test('the trig strategy does not write a call of a parameter', () => {
    const engine = new ComputeEngine();
    const fn = engine.expr([
      'Function',
      ['Power', 'ExponentialE', ['Multiply', 'ImaginaryUnit', 'x']],
      'Sin',
    ]);
    const applied = (f: Expression) =>
      engine.expr(['Apply', f, user]).evaluate().toString();
    expect(applied(fn.simplify({ strategy: 'trig' }).json)).toBe(
      applied(fn.json)
    );
  });
});

describe('Rules: Trig identities', () => {
  test('sin(-x) = -sin(x)', () => checkSimplify('\\sin(-x)', '-\\sin(x)'));
  test('cos(-x) = cos(x)', () => checkSimplify('\\cos(-x)', '\\cos(x)'));
  test('tan(-x) = -tan(x)', () => checkSimplify('\\tan(-x)', '-\\tan(x)'));
  test('csc(-x) = -csc(x)', () => checkSimplify('\\csc(-x)', '-\\csc(x)'));
  test('sec(-x) = sec(x)', () => checkSimplify('\\sec(-x)', '\\sec(x)'));
  test('cot(-x) = -cot(x)', () => checkSimplify('\\cot(-x)', '-\\cot(x)'));
  test('sin(pi-x) = sin(x)', () =>
    checkSimplify('\\sin(\\pi - x)', '\\sin(x)'));
  test('cos(pi-x) = -cos(x)', () =>
    checkSimplify('\\cos(\\pi - x)', '-\\cos(x)'));
  test('tan(pi-x) = -tan(x)', () =>
    checkSimplify('\\tan(\\pi - x)', '-\\tan(x)'));
  test('cot(pi-x) = -cot(x)', () =>
    checkSimplify('\\cot(\\pi - x)', '-\\cot(x)'));
  test('sec(pi-x) = -sec(x)', () =>
    checkSimplify('\\sec(\\pi - x)', '-\\sec(x)'));
  test('csc(pi-x) = csc(x)', () =>
    checkSimplify('\\csc(\\pi - x)', '\\csc(x)'));
  test('sin(pi+x) = -sin(x)', () =>
    checkSimplify('\\sin(\\pi + x)', '-\\sin(x)'));
  test('cos(pi+x) = -cos(x)', () =>
    checkSimplify('\\cos(\\pi + x)', '-\\cos(x)'));
  test('tan(pi+x) = tan(x)', () =>
    checkSimplify('\\tan(\\pi + x)', '\\tan(x)'));
  test('cot(pi+x) = cot(x)', () =>
    checkSimplify('\\cot(\\pi + x)', '\\cot(x)'));
  test('sec(pi+x) = -sec(x)', () =>
    checkSimplify('\\sec(\\pi + x)', '-\\sec(x)'));
  test('csc(pi+x) = -csc(x)', () =>
    checkSimplify('\\csc(\\pi + x)', '-\\csc(x)'));
  test('sin(pi/2-x) = cos(x)', () =>
    checkSimplify('\\sin(\\frac{\\pi}{2} - x)', '\\cos(x)'));
  test('cos(pi/2-x) = sin(x)', () =>
    checkSimplify('\\cos(\\frac{\\pi}{2} - x)', '\\sin(x)'));
  test('tan(pi/2-x) = cot(x)', () =>
    checkSimplify('\\tan(\\frac{\\pi}{2} - x)', '\\cot(x)'));
  test('cot(pi/2-x) = tan(x)', () =>
    checkSimplify('\\cot(\\frac{\\pi}{2} - x)', '\\tan(x)'));
  test('sec(pi/2-x) = csc(x)', () =>
    checkSimplify('\\sec(\\frac{\\pi}{2} - x)', '\\csc(x)'));
  test('csc(pi/2-x) = sec(x)', () =>
    checkSimplify('\\csc(\\frac{\\pi}{2} - x)', '\\sec(x)'));
});

describe('Rules: Inverse Hyperbolic Trig identities', () => {
  test.skip('1/2*ln((x+1)/(x-1)) = arccoth(x) -- ln-to-inverse-hyperbolic rules not yet implemented', () =>
    checkSimplify(
      '\\frac{1}{2}\\ln(\\frac{x+1}{x-1})',
      '\\operatorname{arcoth}(x)'
    ));
  test.skip('ln(x+sqrt(x^2+1)) = arsinh(x) -- ln-to-inverse-hyperbolic rules not yet implemented', () =>
    checkSimplify('\\ln(x+\\sqrt{x^2+1})', '\\arsinh(x)'));
  test.skip('ln(x+sqrt(x^2-1)) = arcosh(x) -- ln-to-inverse-hyperbolic rules not yet implemented', () =>
    checkSimplify('\\ln(x+\\sqrt{x^2-1})', '\\arcosh(x)'));
  test.skip('1/2*ln((1+x)/(1-x)) = artanh(x) -- ln-to-inverse-hyperbolic rules not yet implemented', () =>
    checkSimplify('\\frac{1}{2}\\ln(\\frac{1+x}{1-x})', '\\artanh(x)'));
  test.skip('ln((1+sqrt(1-x^2))/x) = arsech(x) -- ln-to-inverse-hyperbolic rules not yet implemented', () =>
    checkSimplify('\\ln(\\frac{1+\\sqrt{1-x^2}}{x})', '\\arsech(x)'));
  test.skip('ln(1/x+sqrt(1/x^2+1)) = arcsch(x) -- ln-to-inverse-hyperbolic rules not yet implemented', () =>
    checkSimplify(
      '\\ln(\\frac{1}{x} + \\sqrt{\\frac{1}{x^2}+1})',
      '\\arcsch(x)'
    ));
});

describe('Rules: Inverse Trig identities', () => {
  test.skip('arctan(x/sqrt(1-x^2)) = arcsin(x) -- inverse trig conversion rules not yet implemented', () =>
    checkSimplify('\\arctan(x/\\sqrt{1-x^2})', '\\arcsin(x)'));
});

// ============================================================
// EXISTING ACTIVE TESTS (preserved from original file)
// ============================================================

describe('SIMPLIFY', () => {
  test(`simplify(1 + 1e999) (expect precision loss)`, () =>
    expect(simplify('1 + 1e999')).toMatchInlineSnapshot(`
      {
        num: "1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001"
      }
    `));

  test(`\\frac34 + \\frac12`, () =>
    expect(simplify('\\frac34 + \\frac12')).toMatchInlineSnapshot(
      `["Rational", 5, 4]`
    ));

  test(`\\frac34 + 1e99`, () =>
    expect(simplify('\\frac34 + 1e99')).toMatchInlineSnapshot(`
      [
        "Rational",
        {
          num: "4000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003"
        },
        4
      ]
    `));

  test(`1e149 + 1e150`, () =>
    expect(simplify('1e149 + 1e150')).toMatchInlineSnapshot(
      `{num: "11e+149"}`
    ));
});

describe('POLYNOMIAL DIVISION REGRESSION', () => {
  test('Division with single variable should not stack overflow', () =>
    expect(simplify('\\frac{n}{\\pi}')).toMatchInlineSnapshot(
      `["Divide", "n", "Pi"]`
    ));

  test('Division with variable and constant denominator', () =>
    expect(simplify('\\frac{x}{5}')).toMatchInlineSnapshot(
      `["Multiply", ["Rational", 1, 5], "x"]`
    ));

  test('Cancel common polynomial factors (x-1)', () =>
    expect(simplify('\\frac{(x-1)(x+2)}{(x-1)(x+3)}')).toMatchInlineSnapshot(
      `["Divide", ["Add", "x", 2], ["Add", "x", 3]]`
    ));
});

describe('RELATIONAL OPERATORS', () => {
  test(`2a < 4b`, () =>
    expect(simplify('2a \\lt 4b')).toMatchInlineSnapshot(
      `["Less", "a", ["Multiply", 2, "b"]]`
    ));

  test(`2x^2 < 4x^3`, () =>
    expect(simplify('2x^2 \\lt 4x^3')).toMatchInlineSnapshot(
      `["Less", ["Square", "x"], ["Multiply", 2, ["Power", "x", 3]]]`
    ));

  test(`2a < 4ab`, () =>
    expect(simplify('2a < 4ab')).toMatchInlineSnapshot(
      `["Less", "a", ["Multiply", 2, "a", "b"]]`
    ));
});

describe('TRIGONOMETRIC PERIODICITY REDUCTION', () => {
  test('sin(5pi + k) = -sin(k)', () =>
    expect(simplify('\\sin(5\\pi + k)')).toMatchInlineSnapshot(
      `["Negate", ["Sin", "k"]]`
    ));

  test('sin(4pi + k) = sin(k)', () =>
    expect(simplify('\\sin(4\\pi + k)')).toMatchInlineSnapshot(`["Sin", "k"]`));

  test('sin(3pi + k) = -sin(k)', () =>
    expect(simplify('\\sin(3\\pi + k)')).toMatchInlineSnapshot(
      `["Negate", ["Sin", "k"]]`
    ));

  test('cos(5pi + k) = -cos(k)', () =>
    expect(simplify('\\cos(5\\pi + k)')).toMatchInlineSnapshot(
      `["Negate", ["Cos", "k"]]`
    ));

  test('cos(4pi + k) = cos(k)', () =>
    expect(simplify('\\cos(4\\pi + k)')).toMatchInlineSnapshot(`["Cos", "k"]`));

  test('cos(2pi + k) = cos(k)', () =>
    expect(simplify('\\cos(2\\pi + k)')).toMatchInlineSnapshot(`["Cos", "k"]`));

  test('tan(3pi + k) = tan(k)', () =>
    expect(simplify('\\tan(3\\pi + k)')).toMatchInlineSnapshot(`["Tan", "k"]`));

  test('tan(2pi + k) = tan(k)', () =>
    expect(simplify('\\tan(2\\pi + k)')).toMatchInlineSnapshot(`["Tan", "k"]`));

  test('tan(pi + k) = tan(k)', () =>
    expect(simplify('\\tan(\\pi + k)')).toMatchInlineSnapshot(`["Tan", "k"]`));

  test('cot(3pi + k) = cot(k)', () =>
    expect(simplify('\\cot(3\\pi + k)')).toMatchInlineSnapshot(`["Cot", "k"]`));

  test('sin(-3pi + k) = -sin(k)', () =>
    expect(simplify('\\sin(-3\\pi + k)')).toMatchInlineSnapshot(
      `["Negate", ["Sin", "k"]]`
    ));

  test('cos(-4pi + k) = cos(k)', () =>
    expect(simplify('\\cos(-4\\pi + k)')).toMatchInlineSnapshot(
      `["Cos", "k"]`
    ));
});

describe('PYTHAGOREAN IDENTITIES', () => {
  test('sin^2(x) + cos^2(x) = 1', () =>
    expect(simplify('\\sin(x)^2 + \\cos(x)^2')).toMatchInlineSnapshot(`1`));

  test('cos^2(x) + sin^2(x) = 1 (reversed order)', () =>
    expect(simplify('\\cos(x)^2 + \\sin(x)^2')).toMatchInlineSnapshot(`1`));

  test('sin^2(2x) + cos^2(2x) = 1 (complex argument)', () =>
    expect(simplify('\\sin(2x)^2 + \\cos(2x)^2')).toMatchInlineSnapshot(`1`));

  test('1 - sin^2(x) = cos^2(x)', () =>
    expect(simplify('1 - \\sin(x)^2')).toMatchInlineSnapshot(
      `["Square", ["Cos", "x"]]`
    ));

  test('1 - cos^2(x) = sin^2(x)', () =>
    expect(simplify('1 - \\cos(x)^2')).toMatchInlineSnapshot(
      `["Square", ["Sin", "x"]]`
    ));

  test('sin^2(x) - 1 = -cos^2(x)', () =>
    expect(simplify('\\sin(x)^2 - 1')).toMatchInlineSnapshot(
      `["Negate", ["Square", ["Cos", "x"]]]`
    ));

  test('cos^2(x) - 1 = -sin^2(x)', () =>
    expect(simplify('\\cos(x)^2 - 1')).toMatchInlineSnapshot(
      `["Negate", ["Square", ["Sin", "x"]]]`
    ));

  test('-sin^2(x) - cos^2(x) = -1', () =>
    expect(simplify('-\\sin(x)^2 - \\cos(x)^2')).toMatchInlineSnapshot(`-1`));

  test('tan^2(x) + 1 = sec^2(x)', () =>
    expect(simplify('\\tan(x)^2 + 1')).toMatchInlineSnapshot(
      `["Square", ["Sec", "x"]]`
    ));

  test('sec^2(x) - 1 = tan^2(x)', () =>
    expect(simplify('\\sec(x)^2 - 1')).toMatchInlineSnapshot(
      `["Square", ["Tan", "x"]]`
    ));

  test('1 + cot^2(x) = csc^2(x)', () =>
    expect(simplify('1 + \\cot(x)^2')).toMatchInlineSnapshot(
      `["Square", ["Csc", "x"]]`
    ));

  test('csc^2(x) - 1 = cot^2(x)', () =>
    expect(simplify('\\csc(x)^2 - 1')).toMatchInlineSnapshot(
      `["Square", ["Cot", "x"]]`
    ));

  test('a*sin^2(x) + a*cos^2(x) = a', () =>
    expect(simplify('a * \\sin(x)^2 + a * \\cos(x)^2')).toMatchInlineSnapshot(
      `a`
    ));

  // SYM P1-13: the Pythagorean block used to be gated on exactly-two-term
  // sums, so an identity buried in a larger n-ary sum never fired. It now
  // scans pairwise on the trig argument and keeps the remaining terms.
  test('sin^2(x) + cos^2(x) + y = 1 + y (n-ary sum)', () =>
    checkSimplify('\\sin(x)^2 + \\cos(x)^2 + y', '1 + y'));

  test('sin^2(x) + cos^2(x) + 5 = 6 (n-ary, constant folds)', () =>
    checkSimplify('\\sin(x)^2 + \\cos(x)^2 + 5', '6'));

  test('cos^2(x) + sin^2(x) + y = 1 + y (reversed, n-ary)', () =>
    checkSimplify('\\cos(x)^2 + \\sin(x)^2 + y', '1 + y'));

  test('sin^2(x) + cos^2(y) + z stays put (different arguments)', () =>
    checkSimplify(
      '\\sin(x)^2 + \\cos(y)^2 + z',
      '\\sin(x)^2 + \\cos(y)^2 + z'
    ));

  test('1 + tan^2(x) + y = sec^2(x) + y (n-ary)', () =>
    checkSimplify('1 + \\tan(x)^2 + y', '\\sec(x)^2 + y'));

  test('1 + cot^2(x) + y = csc^2(x) + y (n-ary)', () =>
    checkSimplify('1 + \\cot(x)^2 + y', '\\csc(x)^2 + y'));

  test('a*sin^2(x) + a*cos^2(x) + y = a + y (n-ary with coefficient)', () =>
    checkSimplify('a \\sin(x)^2 + a \\cos(x)^2 + y', 'a + y'));

  test('two independent pairs collapse: sin²x+cos²x+sin²z+cos²z = 2', () =>
    checkSimplify('\\sin(x)^2 + \\cos(x)^2 + \\sin(z)^2 + \\cos(z)^2', 2));
});

describe('NEGATIVE BASE POWER RULES', () => {
  test('(-x)^2 = x^2', () =>
    expect(simplify('(-x)^2')).toMatchInlineSnapshot(`["Square", "x"]`));

  test('(-x)^4 = x^4', () =>
    expect(simplify('(-x)^4')).toMatchInlineSnapshot(`["Power", "x", 4]`));

  test('(-x)^3 = -x^3', () =>
    expect(simplify('(-x)^3')).toMatchInlineSnapshot(
      `["Negate", ["Power", "x", 3]]`
    ));

  test('(-x)^5 = -x^5', () =>
    expect(simplify('(-x)^5')).toMatchInlineSnapshot(
      `["Negate", ["Power", "x", 5]]`
    ));

  test('(-x)^{4/3} = x^{4/3}', () =>
    expect(simplify('(-x)^{4/3}')).toMatchInlineSnapshot(
      `["Power", "x", ["Rational", 4, 3]]`
    ));

  test('(-x)^{3/5} = -x^{3/5}', () =>
    expect(simplify('(-x)^{3/5}')).toMatchInlineSnapshot(
      `["Negate", ["Power", "x", ["Rational", 3, 5]]]`
    ));
});

// `simplify()` withholds a `scoped` operator's BODY from the operand pass so
// the closed-form rules can match on its original shape. At the fixpoint those
// rules have had their chance, so the body is simplified once and the driver
// re-run — which is what lets these reduce while the shape-matched closed
// forms below keep working. Doing it per-iteration instead measured 3-4x on
// the general corpus and 11-13x on binder-heavy input, so it belongs at the
// fixpoint (mirroring the trial expansion).
// `⁴√(x²) → √|x|` was the last open claim in SYMBOLIC_FINDINGS P2-1. The rule
// existed and fired, but its result is LARGER (8 → 11), so the cost gate
// rejected it — and that rejection was accidentally masking a soundness bug:
// the rewrite had no real-eligibility guard, so for a declared-complex base it
// produced `√|z|` where the principal value of `⁴√(z²)` at z = i is
// e^{iπ/4} ≈ 0.707+0.707i, not 1.
describe('root-to-abs reduction (SYMBOLIC_FINDINGS P2-1)', () => {
  test('4th-root(x^2) = sqrt(|x|)', () =>
    expect(ce.parse('\\sqrt[4]{x^2}').simplify().toString()).toBe('sqrt(|x|)'));

  test('4th-root(x^8) = x^2 (integer m/n)', () =>
    expect(ce.parse('\\sqrt[4]{x^8}').simplify().toString()).toBe('x^2'));

  test('cube-root(x^6) = x^2 (odd index needs no Abs)', () =>
    expect(ce.parse('\\sqrt[3]{x^6}').simplify().toString()).toBe('x^2'));

  test('a declared-complex base must NOT reduce', () => {
    const c = new ComputeEngine();
    c.declare('z', 'complex');
    expect(c.parse('\\sqrt[4]{z^2}').simplify().toString()).toBe(
      'root(4)(z^2)'
    );
  });
});

describe('binder bodies are simplified at the fixpoint', () => {
  test('integrand: sin^2+cos^2 collapses', () =>
    expect(
      ce.parse('\\int (\\sin^2 x + \\cos^2 x) dx').simplify().toString()
    ).toBe('int(1 dx)'));

  test('integrand: x+x folds (the body is a Block inside a lambda)', () =>
    expect(ce.parse('\\int (x+x) dx').simplify().toString()).toBe(
      'int(2x dx)'
    ));

  test('integrand: a rational cancels', () =>
    expect(ce.parse('\\int \\frac{x^2-1}{x-1} dx').simplify().toString()).toBe(
      'int(x + 1 dx)'
    ));

  test('Sum body reduces, then the closed form applies', () =>
    expect(ce.parse('\\sum_{n=1}^{b}(n+n)').simplify().toString()).toBe(
      'b^2 + b'
    ));

  test('D body reduces', () =>
    expect(
      ce.parse('\\frac{d}{dx}(\\sin^2 x + \\cos^2 x)').simplify().toString()
    ).toBe('D(1, x)'));

  // The two closed forms the withholding exists to protect: simplifying the
  // body FIRST rewrites the shape out from under their pattern.
  test('protected: Sum k(k+1) still reaches its closed form', () =>
    expect(ce.parse('\\sum_{k=1}^{b}(k(k+1))').simplify().toString()).toBe(
      '1/3 * b^3 + b^2 + 2/3 * b'
    ));

  test('protected: telescoping Product (k+1)/k still reaches b+1', () =>
    expect(
      ce.parse('\\prod_{k=1}^{b}\\frac{k+1}{k}').simplify().toString()
    ).toBe('b + 1'));
});

describe('Simplifying an expression that holds a higher-order derivative (CE-332)', () => {
  const ce = new ComputeEngine();
  const points = [0.7, 1.3, 2.3];

  function valueAt(fn: BoxedExpression, x: number): number {
    return ce.box(['Apply', fn, x]).N().re;
  }

  // The derivative of `lower` at `x`, by the five-point central difference.
  // Its error is of order h⁴ (about 1e-11 for h = 1e-3 on these functions),
  // far below the tolerance of the comparison.
  function finiteDifference(lower: BoxedExpression, x: number): number {
    const h = 1e-3;
    return (
      (-valueAt(lower, x + 2 * h) +
        8 * valueAt(lower, x + h) -
        8 * valueAt(lower, x - h) +
        valueAt(lower, x - 2 * h)) /
      (12 * h)
    );
  }

  function expectClose(actual: number, expected: number): void {
    expect(Number.isFinite(actual)).toBe(true);
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(
      1e-6 * Math.max(1, Math.abs(expected))
    );
  }

  test('D(D(n/π, n), n) terminates and has the value 0', () => {
    const expr = ce.box(['D', ['D', ['Divide', 'n', 'Pi'], 'n'], 'n']);
    const simplified = expr.simplify();
    expect(simplified.evaluate().is(0)).toBe(true);
  });

  test('D(D(√(x+√x), x), x) + x terminates and keeps its value', () => {
    const expr = ce.box([
      'Add',
      ['D', ['D', ['Sqrt', ['Add', 'x', ['Sqrt', 'x']]], 'x'], 'x'],
      'x',
    ]);
    const before = expr.evaluate();
    const after = expr.simplify().evaluate();
    for (const x of points)
      expectClose(after.subs({ x }).N().re, before.subs({ x }).N().re);
    // An independent value: d²/dx² √(x+√x) + x, by a finite difference of
    // the first derivative.
    const first = ce.box([
      'Function',
      ce.box(['D', ['Sqrt', ['Add', 'x', ['Sqrt', 'x']]], 'x']).evaluate(),
      'x',
    ]);
    for (const x of points)
      expectClose(after.subs({ x }).N().re, finiteDifference(first, x) + x);
  });
});

// The `|·|`-extraction family (`√(x²) → |x|`, `√(x²y) → |x|√y`, …) and power
// distribution used to be forced through the cost gate by surcharges baked
// into the `Sqrt` and `Power` costs. Those surcharges were removed in favour of
// `purpose: 'transform'` tags, so these behaviors now rest ENTIRELY on the
// tags — nothing about their size keeps them alive, since each ADDS an `Abs`
// or a factor. Lock them down.
describe('|·|-extraction and power distribution survive without cost surcharges', () => {
  test('sqrt(x^2) = |x|', () =>
    expect(simplify('\\sqrt{x^2}')).toMatchInlineSnapshot(`["Abs", "x"]`));

  test('sqrt(x^2 y) = |x| sqrt(y)', () =>
    expect(simplify('\\sqrt{x^2 y}')).toMatchInlineSnapshot(
      `["Multiply", ["Abs", "x"], ["Sqrt", "y"]]`
    ));

  test('sqrt(x^3) = |x| sqrt(x) (odd power)', () =>
    expect(simplify('\\sqrt{x^3}')).toMatchInlineSnapshot(
      `["Multiply", ["Abs", "x"], ["Sqrt", "x"]]`
    ));

  test('sqrt(4x^2) = 2|x|', () =>
    expect(simplify('\\sqrt{4x^2}')).toMatchInlineSnapshot(
      `["Multiply", 2, ["Abs", "x"]]`
    ));

  // A negated base must not block a power rewrite: `(-sin x)^2` scored 5
  // against `sin(x)^2` at 12 while a `Negate` base was priced flat, so the
  // gate kept the negation. A bare symbol base hid it.
  test('(-sin(x))^2 = sin(x)^2 (negated base is costed)', () =>
    expect(simplify('(-\\sin(x))^2')).toMatchInlineSnapshot(
      `["Square", ["Sin", "x"]]`
    ));
});

// A product reads `√(x^n)` as `x^n` to the power ½, and folds `(x^n)^s` into
// `x^(n·s)` only when the value is the same for a negative `x`. The values are
// compared at x = -2, where `√(x³)` is 2.83i and `x^(3/2)` is -2.83i.
describe('folding a power of a power in a product keeps the value', () => {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  const atMinus2 = (e: ReturnType<typeof ce.parse>) => {
    const v = e.subs({ x: -2 }).N();
    return [v.re, v.im];
  };
  test.each([
    'x\\sqrt{x^3}',
    'x^2\\sqrt{x^3}',
    '\\frac{x}{\\sqrt{x^3}}',
    'x\\sqrt{x^5}',
    'x\\sqrt[3]{x^2}',
    'x(x^3)^{2/3}',
    'x(x^{-3})^{1/2}',
  ])('%s', (latex) => {
    const e = ce.parse(latex);
    const [re, im] = atMinus2(e.simplify());
    const [re0, im0] = atMinus2(e);
    expect(re).toBeCloseTo(re0, 10);
    expect(im).toBeCloseTo(im0, 10);
  });

  test('x·√(x³) is not x^(5/2)', () =>
    expect(simplify('x\\sqrt{x^3}')).toMatchInlineSnapshot(
      `["Multiply", "x", ["Sqrt", ["Power", "x", 3]]]`
    ));

  test('x·√(x⁵) = x^(7/2): s·(n - 1) = 2 is even', () =>
    expect(simplify('x\\sqrt{x^5}')).toMatchInlineSnapshot(
      `["Power", "x", ["Rational", 7, 2]]`
    ));

  test('x·(x³)^(2/3) = x³: an odd denominator is the real root', () =>
    expect(simplify('x(x^3)^{2/3}')).toMatchInlineSnapshot(
      `["Power", "x", 3]`
    ));
});

// A negative fractional power `u^(-1/n)` is `1/Root(u, n)`, and the reciprocal
// of a root is a root with a negative index. That root splits a power, a
// quotient or a product only when the value is the same for a negative
// operand. The values are compared at x = -2, y = -3 with the principal value
// of the power, computed here.
describe('the reciprocal of a root keeps the value (CE-2006)', () => {
  const ce = new ComputeEngine();
  const X = -2;
  const Y = -3;
  const principal = (a: number, s: number) => {
    const r = Math.pow(Math.abs(a), s);
    const t = a < 0 ? Math.PI * s : 0;
    return [r * Math.cos(t), r * Math.sin(t)];
  };
  test.each([
    [['Divide', 1, 'x'], 1 / X, 4],
    [['Power', 'x', 3], X ** 3, 4],
    [['Power', 'x', -3], X ** -3, 4],
    [['Power', 'x', 5], X ** 5, 4],
    [['Power', 'x', 5], X ** 5, 6],
    [['Power', 'x', 7], X ** 7, 4],
    [['Power', 'x', 2], X ** 2, 4],
    [['Multiply', 'x', 'y'], X * Y, 4],
    [['Divide', 'y', 'x'], Y / X, 4],
  ] as const)('(%j)^(-1/n), base value %s, n = %s', (base, value, n) => {
    const e = ce.box(['Power', base as any, ['Rational', -1, n]]);
    for (const expr of [e, e.simplify()]) {
      const v = expr.subs({ x: X, y: Y }).N();
      const [re, im] = principal(value, -1 / n);
      expect(v.re).toBeCloseTo(re, 10);
      expect(v.im).toBeCloseTo(im, 10);
    }
  });

  test('(x³)^(-1/3) is 1/x: an odd index is the real root', () =>
    expect(
      JSON.stringify(
        ce.box(['Power', ['Power', 'x', 3], ['Rational', -1, 3]]).json
      )
    ).toBe('["Divide",1,"x"]'));
});

// An odd root is the real root only for a real radicand. For a symbol declared
// `complex` it is the principal value, so `∛(z³)` is not `z`, `∛(zw)` is not
// `∛z·∛w` and `∛(−z)` is not `−∛z`. The values are compared at
// z = w = −1 + i with the same expression boxed in the raw form.
describe('an odd root of a complex value keeps the value (CE-2012)', () => {
  const ce = new ComputeEngine();
  ce.declare('z', 'complex');
  ce.declare('w', 'complex');
  const at = { z: ce.parse('-1+i'), w: ce.parse('-1+i') };
  const third = ['Rational', 1, 3];
  const minusThird = ['Rational', -1, 3];
  test.each([
    ['Power', ['Multiply', 'z', 'w'], minusThird],
    ['Power', ['Power', 'z', 3], minusThird],
    ['Power', ['Power', 'z', 3], third],
    ['Power', ['Negate', 'z'], minusThird],
    ['Power', ['Multiply', -2, 'z'], third],
    ['Multiply', 'z', ['Power', ['Power', 'z', 3], ['Rational', 2, 3]]],
    ['Divide', -1, ['Root', ['Negate', 'z'], 3]],
    ['Root', ['Power', 'z', 6], 3],
  ])('%j', (...input) => {
    const raw = ce
      .box(input as any, { form: 'raw' })
      .subs(at)
      .N();
    const e = ce.box(input as any);
    for (const expr of [e, e.simplify()]) {
      const v = expr.subs(at).N();
      expect(v.re).toBeCloseTo(raw.re, 10);
      expect(v.im).toBeCloseTo(raw.im, 10);
    }
  });

  test('an unconstrained symbol is a generic real: ∛(x³) is x', () =>
    expect(simplify('\\sqrt[3]{x^3}')).toMatchInlineSnapshot(`x`));
});

describe('POWER DISTRIBUTION GUARDS', () => {
  test('(x^{-2})^2 = x^{-4}', () =>
    expect(simplify('(x^{-2})^2')).toMatchInlineSnapshot(
      `["Divide", 1, ["Power", "x", 4]]`
    ));

  test('(x^{sqrt(2)})^3 = x^{3sqrt(2)}', () =>
    expect(simplify('(x^{\\sqrt{2}})^3')).toMatchInlineSnapshot(
      `["Power", "x", ["Multiply", 3, ["Sqrt", 2]]]`
    ));

  test('(3/x)^{-1} = x/3', () =>
    expect(simplify('(3/x)^{-1}')).toMatchInlineSnapshot(
      `["Multiply", ["Rational", 1, 3], "x"]`
    ));

  test('(3/pi)^{-1} = pi/3', () =>
    expect(simplify('(3/\\pi)^{-1}')).toMatchInlineSnapshot(
      `["Multiply", ["Rational", 1, 3], "Pi"]`
    ));

  test('(x/pi)^{-3} = pi^3/x^3', () =>
    expect(simplify('(x/\\pi)^{-3}')).toMatchInlineSnapshot(
      `["Divide", ["Power", "Pi", 3], ["Power", "x", 3]]`
    ));

  // The float exponent `0.5` is written as it is, not as `Sqrt`
  test('(-x)^{0.5} is not distributed', () =>
    expect(simplify('(-x)^{0.5}')).toMatchInlineSnapshot(
      `["Power", ["Negate", "x"], 0.5]`
    ));

  test('(2*3)^{1/2} stays as Sqrt(6)', () =>
    expect(simplify('(2 \\cdot 3)^{1/2}')).toMatchInlineSnapshot(
      `["Sqrt", 6]`
    ));

  test('(a*b)^2 = a^2 * b^2', () =>
    expect(simplify('(a \\cdot b)^2')).toMatchInlineSnapshot(
      `["Multiply", ["Square", "a"], ["Square", "b"]]`
    ));

  test('(pi/e)^{-1} = e/pi', () =>
    expect(simplify('(\\pi/e)^{-1}')).toMatchInlineSnapshot(
      `["Divide", "ExponentialE", "Pi"]`
    ));

  test('(x^2/pi^3)^{-2} = pi^6/x^4', () =>
    expect(simplify('(x^2/\\pi^3)^{-2}')).toMatchInlineSnapshot(
      `["Divide", ["Power", "Pi", 6], ["Power", "x", 4]]`
    ));

  test('x/(pi/y)^3 = xy^3/pi^3', () =>
    expect(simplify('x/(\\pi/y)^3')).toMatchInlineSnapshot(
      `["Divide", ["Multiply", "x", ["Power", "y", 3]], ["Power", "Pi", 3]]`
    ));
});

describe('SIGN-PRESERVING POWER FOLDING (x/√(x²) ≠ 1)', () => {
  // Regression: folding (base^r)^e → base^(r·e) in products dropped the
  // sign of the base when r is even and e is fractional: x/√(x²)
  // canonicalized to 1, losing sign(x) (wrong for x < 0).

  test('x/sqrt(x^2) does not collapse to 1', () => {
    const e = ce.expr(['Divide', 'x', ['Sqrt', ['Power', 'x', 2]]]).simplify();
    expect(e.isSame(1)).toBe(false);
    // Sign-correct: at x = -2 the value is -1
    expect(e.subs({ x: -2 }).N().re).toBeCloseTo(-1, 10);
    expect(e.subs({ x: 3 }).N().re).toBeCloseTo(1, 10);
  });

  test('x·(x²)^(-1/2) does not collapse to 1', () => {
    const e = ce
      .expr([
        'Multiply',
        'x',
        ['Power', ['Power', 'x', 2], ['Rational', -1, 2]],
      ])
      .simplify();
    expect(e.isSame(1)).toBe(false);
  });

  test('sqrt(x^2) still simplifies to |x|', () =>
    expect(simplify('\\sqrt{x^2}')).toMatchInlineSnapshot(`["Abs", "x"]`));

  test('p/sqrt(p^2) = 1 for p > 0', () => {
    ce.pushScope();
    ce.assume(ce.expr(['Greater', 'p', 0]));
    const e = ce.expr(['Divide', 'p', ['Sqrt', ['Power', 'p', 2]]]).simplify();
    ce.popScope();
    expect(e.isSame(1)).toBe(true);
  });

  test('D(sqrt(x^2)) is sign-correct', () => {
    const d = ce.expr(['D', ['Sqrt', ['Power', 'x', 2]], 'x']).evaluate();
    // d/dx |x| = x/|x| = sign(x): -1 at x = -2, +1 at x = 2
    expect(d.subs({ x: -2 }).N().re).toBeCloseTo(-1, 10);
    expect(d.subs({ x: 2 }).N().re).toBeCloseTo(1, 10);
  });

  test('integer outer exponents still fold: (x^2)^3 = x^6', () =>
    expect(simplify('(x^2)^3 \\cdot x')).toMatchInlineSnapshot(
      `["Power", "x", 7]`
    ));

  test('odd inner exponents still fold: x·(x^3)^(1/3) = x^2', () => {
    const e = ce
      .expr(['Multiply', 'x', ['Power', ['Power', 'x', 3], ['Rational', 1, 3]]])
      .simplify();
    expect(e.isSame(ce.expr(['Power', 'x', 2]))).toBe(true);
  });
});

describe('PRINCIPAL-BRANCH FRACTIONAL POWERS (ROADMAP item 15)', () => {
  // Regression family: Product/toNumericValue moved negative signs and
  // factors across fractional powers — each move is a complex phase
  // error: (−u)^(1/4) = e^{iπ/4}·u^(1/4), NOT −u^(1/4) (which is not a
  // 4th root of −u at all).

  test('(−u)^(1/4)·v^(1/4): the −1 stays under the root', () => {
    const rt = ce.expr(['Power', ['Negate', 'u'], ['Rational', 1, 4]]);
    const v = ce.expr(['Power', 'v', ['Rational', 1, 4]]);
    const p = rt.mul(v);
    // numeric principal-branch check at u = 16, v = 81:
    // (−16)^(1/4)·81^(1/4) = 3·2^(3/4)·e^{iπ/4} = 3√2 + 3√2·i
    const n = p.subs({ u: 16, v: 81 }).N();
    expect(n.re).toBeCloseTo(3 * Math.SQRT2, 10);
    expect(n.im).toBeCloseTo(3 * Math.SQRT2, 10);
  });

  test('(−u/w)^(1/4) does not split across the fraction', () => {
    // (u/w)^(1/4) ≠ u^(1/4)/w^(1/4) when w < 0 (conjugate phase)
    const e = ce
      .expr(['Power', ['Negate', ['Divide', 'u', 'w']], ['Rational', 1, 4]])
      .evaluate();
    // principal value at u = 1, w = −1: (−1/−1)^(1/4) = 1
    expect(e.subs({ u: 1, w: -1 }).N().re).toBeCloseTo(1, 10);
    expect(e.subs({ u: 1, w: -1 }).N().im).toBeCloseTo(0, 10);
  });

  test('(−u)² keeps even-power sign (no stray negation)', () => {
    const sq = ce.expr(['Negate', 'u']).pow(2);
    expect(sq.subs({ u: 3 }).N().re).toBeCloseTo(9, 10);
  });

  test('exact numeric radicals still merge: √2·√3 = √6', () =>
    expect(ce.expr(['Multiply', ['Sqrt', 2], ['Sqrt', 3]]).toString()).toBe(
      'sqrt(6)'
    ));

  test('same-base fractional powers still combine: √x·√x = x', () => {
    const e = ce.expr(['Multiply', ['Sqrt', 'x'], ['Sqrt', 'x']]).evaluate();
    expect(e.isSame(ce.symbol('x'))).toBe(true);
  });
});

describe('SQRT AND ROOT POWER SIMPLIFICATION', () => {
  test('sqrt(x^4) = x^2', () =>
    expect(simplify('\\sqrt{x^4}')).toMatchInlineSnapshot(`["Square", "x"]`));

  test('sqrt(x^6) = |x|^3', () =>
    expect(simplify('\\sqrt{x^6}')).toMatchInlineSnapshot(
      `["Power", ["Abs", "x"], 3]`
    ));

  test('root4(x^4) = |x|', () =>
    expect(simplify('\\sqrt[4]{x^4}')).toMatchInlineSnapshot(`["Abs", "x"]`));

  test('(sqrt(x))^3 with unknown sign stays as-is', () =>
    expect(simplify('(\\sqrt{x})^3')).toMatchInlineSnapshot(
      `["Power", ["Sqrt", "x"], 3]`
    ));

  test('(sqrt(x))^4 = x^2', () =>
    expect(simplify('(\\sqrt{x})^4')).toMatchInlineSnapshot(`["Square", "x"]`));
});

// Logarithms of symbols that are not known non-negative are not combined:
// at x = y = -1, ln(x) + ln(y) is 2πi but ln(xy) is 0 (decision of
// 2026-10-01, cortex-js/compute-engine#397). Combining logarithms of
// positive arguments is tested in `issue-397-small-fixes.test.ts`.
describe('LOGARITHM COMBINATION RULES', () => {
  test('ln(x) + ln(y) stays', () =>
    expect(simplify('\\ln(x) + \\ln(y)')).toMatchInlineSnapshot(
      `["Add", ["Ln", "x"], ["Ln", "y"]]`
    ));

  test('ln(a) + ln(b) + ln(c) stays', () =>
    expect(simplify('\\ln(a) + \\ln(b) + \\ln(c)')).toMatchInlineSnapshot(
      `["Add", ["Ln", "a"], ["Ln", "b"], ["Ln", "c"]]`
    ));

  test('ln(x) - ln(y) stays', () =>
    expect(simplify('\\ln(x) - \\ln(y)')).toMatchInlineSnapshot(
      `["Subtract", ["Ln", "x"], ["Ln", "y"]]`
    ));

  test('ln(xy) - ln(x) stays', () =>
    expect(simplify('\\ln(xy) - \\ln(x)')).toMatchInlineSnapshot(
      `["Subtract", ["Ln", ["Multiply", "x", "y"]], ["Ln", "x"]]`
    ));

  test('ln(y/x) + ln(x) stays', () =>
    expect(simplify('\\ln(y/x) + \\ln(x)')).toMatchInlineSnapshot(
      `["Add", ["Ln", "x"], ["Ln", ["Divide", "y", "x"]]]`
    ));

  test('ln(a) + ln(b) - ln(c) stays', () =>
    expect(simplify('\\ln(a) + \\ln(b) - \\ln(c)')).toMatchInlineSnapshot(
      `["Add", ["Ln", "a"], ["Ln", "b"], ["Negate", ["Ln", "c"]]]`
    ));

  test('log_2(x) + log_2(y) stays', () =>
    expect(simplify('\\log_2(x) + \\log_2(y)')).toMatchInlineSnapshot(
      `["Add", ["Log", "x", 2], ["Log", "y", 2]]`
    ));

  test('log_2(x) - log_2(y) stays', () =>
    expect(simplify('\\log_2(x) - \\log_2(y)')).toMatchInlineSnapshot(
      `["Subtract", ["Log", "x", 2], ["Log", "y", 2]]`
    ));

  test('log_c(xy) - log_c(x) stays', () =>
    expect(simplify('\\log_c(xy) - \\log_c(x)')).toMatchInlineSnapshot(
      `["Subtract", ["Log", ["Multiply", "x", "y"], "c"], ["Log", "x", "c"]]`
    ));

  test('ln(x) + ln(y) + z stays', () =>
    expect(simplify('\\ln(x) + \\ln(y) + z')).toMatchInlineSnapshot(
      `["Add", "z", ["Ln", "x"], ["Ln", "y"]]`
    ));

  test('log_e(x) -> ln(x)', () =>
    expect(simplify('\\log_e(x)')).toMatchInlineSnapshot(`["Ln", "x"]`));

  test('log_e(x) + log_e(x) = 2*ln(x)', () =>
    expect(simplify('\\log_e(x) + \\log_e(x)')).toMatchInlineSnapshot(
      `["Multiply", 2, ["Ln", "x"]]`
    ));

  test('log_e(x) + log_e(y) = ln(x) + ln(y)', () =>
    expect(simplify('\\log_e(x) + \\log_e(y)')).toMatchInlineSnapshot(
      `["Add", ["Ln", "x"], ["Ln", "y"]]`
    ));

  test('ln(x) + log_e(y) = ln(x) + ln(y)', () =>
    expect(simplify('\\ln(x) + \\log_e(y)')).toMatchInlineSnapshot(
      `["Add", ["Ln", "x"], ["Ln", "y"]]`
    ));
});

describe('INDETERMINATE FORMS', () => {
  test('0 * infinity = NaN', () =>
    expect(simplify('0 \\times \\infty')).toMatchInlineSnapshot(`NaN`));

  test('0 * (-infinity) = NaN', () =>
    expect(simplify('0 \\times (-\\infty)')).toMatchInlineSnapshot(`NaN`));

  test('infinity * 0 = NaN', () =>
    expect(simplify('\\infty \\times 0')).toMatchInlineSnapshot(`NaN`));

  test('(-infinity) * 0 = NaN', () =>
    expect(simplify('(-\\infty) \\times 0')).toMatchInlineSnapshot(`NaN`));

  test('infinity / infinity = NaN', () =>
    expect(simplify('\\frac{\\infty}{\\infty}')).toMatchInlineSnapshot(`NaN`));

  test('(-infinity) / infinity = NaN', () =>
    expect(simplify('\\frac{-\\infty}{\\infty}')).toMatchInlineSnapshot(`NaN`));

  test('infinity / (-infinity) = NaN', () =>
    expect(simplify('\\frac{\\infty}{-\\infty}')).toMatchInlineSnapshot(`NaN`));

  test('(-infinity) / (-infinity) = NaN', () =>
    expect(simplify('\\frac{-\\infty}{-\\infty}')).toMatchInlineSnapshot(
      `NaN`
    ));

  test('infinity^0 = NaN', () =>
    expect(simplify('\\infty^0')).toMatchInlineSnapshot(`NaN`));
});

//
// Fu Algorithm Advanced Tests
//
const fuTestHelper = (a: string, b: string) => {
  const simplified = ce.parse(a).simplify({ strategy: 'fu' });
  expect(simplified.isSame(ce.parse(b))).toBe(true);
};

describe('Fu Advanced Tests', () => {
  test('2sin(x)cos(x)-sin(2x) [Phase 12: post-Fu arithmetic]', () => {
    fuTestHelper('2\\sin(x)\\cos(x)-\\sin(2x)', '0');
  });

  test('sin^2(x)+cos^2(x)+2x [Phase 11: Pythagorean in compounds]', () => {
    fuTestHelper('\\sin^2(x)+\\cos^2(x)+2x', '1+2x');
  });

  test('sec^2(x)-1 [Phase 10: TR22i inverse Pythagorean]', () => {
    fuTestHelper('\\sec^2(x)-1', '\\tan^2(x)');
  });

  test('cot^2(x)-csc^2(x) [Phase 10: TR22i inverse Pythagorean]', () => {
    fuTestHelper('\\cot^2(x)-\\csc^2(x)', '-1');
  });

  test('2-2sin^2(x) [Phase 11: Pythagorean with coefficients]', () => {
    fuTestHelper('2-2\\sin^2(x)', '2\\cos^2(x)');
  });

  test('cos(-x)+cos(x) [Phase 6: TR3 angle canonicalization]', () => {
    fuTestHelper('\\cos(-x)+\\cos(x)', '2\\cos(x)');
  });

  test('sec(-x)cos(x) [Phase 6: TR3 angle canonicalization]', () => {
    fuTestHelper('\\sec(-x)\\cos(x)', '1');
  });

  test('tan(x)tan(-x) [Phase 6: TR3 angle canonicalization]', () => {
    fuTestHelper('\\tan(x)\\tan(-x)', '-\\tan^2(x)');
  });

  test('sin(x)cos(h+2pi)+sin(-h+pi)cos(-x) [Phase 6+8: TR3+period]', () => {
    fuTestHelper(
      '\\sin(x)\\cos(h+2\\pi)+\\sin(-h+\\pi)\\cos(-x)',
      '\\sin(x+h)'
    );
  });

  test('(1-cos(2x))/2 [Phase 9: TR7i inverse power reduction]', () => {
    fuTestHelper('(1-\\cos(2x))/2', '\\sin^2(x)');
  });

  test('(1+cos(2x))/2 [Phase 9: TR7i inverse power reduction]', () => {
    fuTestHelper('(1+\\cos(2x))/2', '\\cos^2(x)');
  });

  test('sin(x+pi)+2sin(x) [Phase 8: period reduction]', () => {
    fuTestHelper('\\sin(x+\\pi)+2\\sin(x)', '\\sin(x)');
  });

  test('sin(x+h)+sin(x-h) [Phase 13: TR9 sum-to-product]', () => {
    fuTestHelper('\\sin(x+h)+\\sin(x-h)', '2\\sin(x)\\cos(h)');
  });

  test.skip('Fu paper: 1-(1/4)sin^2(2x)-sin^2(y)-cos^4(x) [Phase 14] -- multi-step trig identity not yet implemented', () => {
    fuTestHelper(
      '1-(1/4)*\\sin^2(2x)-\\sin^2(y)-\\cos^4(x)',
      '\\sin(x+y)\\sin(x-y)'
    );
  });

  test('Fu paper: cos(pi/9)cos(2pi/9)cos(3pi/9)cos(4pi/9) [Phase 7+TRmorrie]', () => {
    fuTestHelper(
      '\\cos(\\pi/9)*\\cos(2\\pi/9)*\\cos(3\\pi/9)*\\cos(4\\pi/9)',
      '1/16'
    );
  });

  test('Fu paper: tan sum with special angles [Phase 7+TR12i]', () => {
    fuTestHelper(
      '\\tan(7\\pi/18)+\\tan(5\\pi/18)-\\sqrt{3}\\tan(5\\pi/18)\\tan(7\\pi/18)',
      '-\\sqrt{3}'
    );
  });
});

// Regression: `simplifyOperands` deliberately does not recurse into `Divide`
// operands (preserving factored structure for cancelCommonFactors), so a
// Pythagorean reduction in a numerator/denominator never fired: the
// denominator of (r·cosθ)/(r·sin²θ + r·cos²θ) simplifies to r on its own, but
// the fraction stayed untouched. Trig-bearing operands now get the full
// recursion (the same carve-out the Add/Multiply lazy branch makes).
describe('DIVIDE RECURSES INTO TRIG-BEARING OPERANDS', () => {
  test('(r·cosθ)/(r·sin²θ + r·cos²θ) → cos(θ)', () => {
    expect(
      ce
        .parse('\\frac{r\\cos\\theta}{r\\sin^2\\theta + r\\cos^2\\theta}')
        .simplify()
        .toString()
    ).toBe('cos(theta)');
  });

  test('x/(sin²θ + cos²θ) → x', () => {
    expect(
      ce
        .parse('\\frac{x}{\\sin^2\\theta + \\cos^2\\theta}')
        .simplify()
        .toString()
    ).toBe('x');
  });

  // The factored-structure preservation that motivated the no-recursion rule
  // must survive the carve-out.
  test('factored cancellation still holds: (x-1)(x+2)/((x-1)(x+3))', () => {
    expect(
      ce.parse('\\frac{(x-1)(x+2)}{(x-1)(x+3)}').simplify().toString()
    ).toBe('(x + 2) / (x + 3)');
  });
});

describe('AUTO PARTIAL FRACTION IN SIMPLIFY', () => {
  const engine = ce;

  test('1/((x+1)(x+2)) decomposes when denominator is factored', () => {
    const expr = engine.parse('\\frac{1}{(x+1)(x+2)}');
    const simplified = expr.simplify();
    // Should decompose since denominator is already Multiply
    // Verify numeric equivalence
    for (const val of [0, 2, -3, 5]) {
      const v = engine.number(val);
      expect(simplified.subs({ x: v }).N().re).toBeCloseTo(
        expr.subs({ x: v }).N().re
      );
    }
  });

  test('1/(x²-1) does NOT auto-decompose (denom is Add, not factored)', () => {
    const expr = engine.parse('\\frac{1}{x^2-1}');
    const simplified = expr.simplify();
    // Should NOT partial-fraction because denom is x²-1 (an Add), not factored
    for (const val of [2, -2, 3]) {
      const v = engine.number(val);
      expect(simplified.subs({ x: v }).N().re).toBeCloseTo(
        expr.subs({ x: v }).N().re
      );
    }
  });

  test('(3x+5)/(x+1)² decomposes repeated roots', () => {
    const expr = engine.parse('\\frac{3x+5}{(x+1)^2}');
    const simplified = expr.simplify();
    for (const val of [0, 1, -2, 3]) {
      const v = engine.number(val);
      expect(simplified.subs({ x: v }).N().re).toBeCloseTo(
        expr.subs({ x: v }).N().re
      );
    }
  });

  // Regression: a denominator whose given factors are NOT coprime (here x and
  // x²+x both vanish at 0) made the partial-fraction template inconsistent;
  // solveLinearSystem ignored the 0 = 1 row and returned an all-zero solution,
  // so simplify() collapsed the whole fraction to 0. Must stay value-preserving
  // (the integral ∫(1+x²+x³)/((x−1)x(1+x²)²(1+x+x²)) was returning 0 from this).
  test('1/(x·(x²+x)) must not collapse to 0 (non-coprime factors)', () => {
    for (const latex of [
      '\\frac{1}{x(x^2+x)}',
      '\\frac{1}{x^2(3x^2+2x)}',
      '\\frac{1}{x(x^2+x)(x-1)}',
    ]) {
      const expr = engine.parse(latex);
      const simplified = expr.simplify();
      expect(simplified.is(0)).toBe(false);
      for (const val of [0.7, 1.5, -0.4, 2.3]) {
        const v = engine.number(val);
        expect(simplified.subs({ x: v }).N().re).toBeCloseTo(
          expr.subs({ x: v }).N().re
        );
      }
    }
  });
});

// Regression test for PR #307: simplify() must dispatch its options
// (including custom rules) to the operand re-simplification that runs after a
// top-level rule fires (simplifyNonCommutativeFunction).
describe('CUSTOM RULES APPLY TO OPERANDS OF REWRITTEN EXPRESSIONS', () => {
  test('operands introduced by a custom rule are simplified with the custom rules', () => {
    // Rule 1 rewrites the top level: F(a) -> G(H(a))
    // Rule 2 only applies inside the rewritten result: H(a) -> a
    // Before the fix, the operand re-simplification used the default rules,
    // so H survived: F(x) simplified to G(H(x)) instead of G(x).
    const rules = [
      { match: ['F', '_a'], replace: ['G', ['H', '_a']] },
      // (the replacement must be boxed: a string would be parsed as LaTeX)
      { match: ['H', '_a'], replace: ce.symbol('_a') },
    ];
    const result = ce.expr(['F', 'x']).simplify({ rules });
    expect(result.json).toEqual(['G', 'x']);
  });
});

describe('Denest nested radicals: √(a+b√c) → √x+√y (ROADMAP B2)', () => {
  test('√(3+2√2) = 1+√2', () =>
    checkSimplify('\\sqrt{3+2\\sqrt2}', '1+\\sqrt2'));
  test('√(7+4√3) = 2+√3', () =>
    checkSimplify('\\sqrt{7+4\\sqrt3}', '2+\\sqrt3'));
  test('√(5+2√6) = √2+√3', () =>
    checkSimplify('\\sqrt{5+2\\sqrt6}', '\\sqrt2+\\sqrt3'));
  test('√(11+6√2) = 3+√2', () =>
    checkSimplify('\\sqrt{11+6\\sqrt2}', '3+\\sqrt2'));
  test('√(3−2√2) = √2−1', () =>
    checkSimplify('\\sqrt{3-2\\sqrt2}', '\\sqrt2-1'));
  test('√(2+√3) = √2/2 + √6/2', () =>
    checkSimplify(
      '\\sqrt{2+\\sqrt3}',
      '\\frac{\\sqrt2}{2}+\\frac{\\sqrt6}{2}'
    ));

  // Non-denestable (a²−b²c not a perfect square, or radicand < a) — stay nested.
  test('√(1+√2) stays nested (a²−b²c < 0)', () =>
    checkSimplify('\\sqrt{1+\\sqrt2}', '\\sqrt{1+\\sqrt2}'));
  test('√(5+√2) stays nested (D not a perfect square)', () =>
    checkSimplify('\\sqrt{5+\\sqrt2}', '\\sqrt{5+\\sqrt2}'));
});

describe('SimplifyOptions.rules contract', () => {
  // Per the documented contract (SimplifyOptions.rules): `null` means "use no
  // rules", an omitted value means "use the default simplification rules". A
  // truthiness check used to conflate `null` with omitted, applying the full
  // default ruleset where the docs promise none.
  const pythagorean = ce.box([
    'Add',
    ['Square', ['Sin', 'x']],
    ['Square', ['Cos', 'x']],
  ]);

  test('default rules simplify sin^2+cos^2 to 1', () =>
    expect(pythagorean.simplify().toString()).toBe('1'));

  test('rules:null applies no rules (identity is not rewritten)', () =>
    expect(pythagorean.simplify({ rules: null }).isSame(pythagorean)).toBe(
      true
    ));

  test('rules:[] applies no rules (identity is not rewritten)', () =>
    expect(pythagorean.simplify({ rules: [] }).isSame(pythagorean)).toBe(true));
});

describe('Rules: ln(a)/ln(b) -> k uses exact bigint verification', () => {
  // Correct integer-power cases still reduce.
  test('ln(8)/ln(2) = 3', () => checkSimplify('\\ln(8)/\\ln(2)', 3));
  test('ln(81)/ln(3) = 4', () => checkSimplify('\\ln(81)/\\ln(3)', 4));

  // Above 2^53 the float image of a non-power can collide with b^k
  // (2^60 + 1 rounds to 2^60 as a double), which a `Math.pow` check would
  // wrongly accept. The bigint check keeps it symbolic.
  test('ln(2^60+1)/ln(2) stays symbolic (not 60)', () => {
    const a = (2n ** 60n + 1n).toString();
    const r = ce.parse(`\\ln(${a})/\\ln(2)`).simplify();
    expect(r.isSame(ce.number(60))).toBe(false);
  });

  // A genuine huge power still reduces exactly.
  test('ln(3^40)/ln(3) = 40', () => {
    const p = (3n ** 40n).toString();
    checkSimplify(`\\ln(${p})/\\ln(3)`, 40);
  });
});

describe('Rules: sine angle-addition (default path)', () => {
  test('sin(x)cos(y)+cos(x)sin(y) = sin(x+y)', () =>
    checkSimplify('\\sin(x)\\cos(y)+\\cos(x)\\sin(y)', [
      'Sin',
      ['Add', 'x', 'y'],
    ]));
  test('sin(x)cos(y)-cos(x)sin(y) = sin(x-y)', () =>
    checkSimplify('\\sin(x)\\cos(y)-\\cos(x)\\sin(y)', [
      'Sin',
      ['Subtract', 'x', 'y'],
    ]));
  // Strictly gated: a non-unit coefficient or a third term must not fire.
  test('2sin(x)cos(y)+2cos(x)sin(y) stays a product sum (coeff != 1)', () => {
    const r = ce.parse('2\\sin(x)\\cos(y)+2\\cos(x)\\sin(y)').simplify();
    expect(r.isSame(ce.parse('\\sin(x+y)'))).toBe(false);
  });
  test('sin(x)cos(y)+cos(x)sin(y)+z is untouched (three terms)', () => {
    const r = ce.parse('\\sin(x)\\cos(y)+\\cos(x)\\sin(y)+z').simplify();
    expect(r.isSame(ce.parse('\\sin(x+y)+z'))).toBe(false);
  });
});

describe('Simplify with assumptions', () => {
  test('sqrt(x^2) simplifies to x under x > 0', () => {
    const r = ce.parse('\\mathrm{Simplify}(\\sqrt{x^2}, x>0)').evaluate();
    expect(r.symbol).toBe('x');
  });

  test('sqrt(x^2) is unchanged without an assumption', () => {
    const r = ce.parse('\\mathrm{Simplify}(\\sqrt{x^2})').evaluate();
    expect(r.isSame(ce.parse('|x|'))).toBe(true);
  });

  test('|x| simplifies to -x under x < 0', () => {
    const r = ce.parse('\\mathrm{Simplify}(|x|, x<0)').evaluate();
    expect(r.isSame(ce.box(['Negate', 'x']))).toBe(true);
  });

  test('assumptions do not leak out of the Simplify scope', () => {
    ce.parse('\\mathrm{Simplify}(\\sqrt{x^2}, x>0)').evaluate();
    // After the call, `x` is not known to be positive.
    expect(ce.box(['Greater', 'x', 0]).evaluate().symbol).not.toBe('True');
  });
});

describe('An absolute value whose sign follows from the assumptions (CE-3928)', () => {
  const simplified = (
    facts: string[],
    exprs: string[],
    setup?: (ce: ComputeEngine) => void
  ): string[] => {
    const ce = new ComputeEngine();
    setup?.(ce);
    for (const fact of facts) expect(ce.assume(ce.parse(fact))).toBe('ok');
    return exprs.map((s) => ce.parse(s).simplify().toString());
  };

  test('the volume elements of spherical coordinates and of the torus', () => {
    const output: string[] = [];
    const log = jest
      .spyOn(console, 'log')
      .mockImplementation((line) => void output.push(String(line)));
    let diagnostics: unknown;
    try {
      ({ diagnostics } = executeEpsil(
        new ComputeEngine(),
        `assume(r > 0)
assume(0 < theta < pi)
assume(rho > 0)
assume(c > rho)
assume(y > 0)
print(simplify(sqrt(r^2 * sin(theta)^2)))
print(simplify(sqrt(rho^2 * (c + rho * cos(u))^2)))
print(simplify(sqrt(y^4)), " ", simplify(sqrt(y^(-4))))`
      ));
    } finally {
      log.mockRestore();
    }
    expect(diagnostics).toEqual([]);
    expect(output).toEqual([
      'r * sin(theta)',
      'rho * (c + rho * cos(u))',
      'y^2   y^(-2)',
    ]);
  });

  test('a trigonometric function on an interval where its sign is fixed', () => {
    expect(
      simplified(
        ['0<t<\\pi'],
        ['|\\sin(t)|', '|\\csc(t)|', '|\\cos(\\frac{t}{2})|']
      )
    ).toEqual(['sin(t)', 'csc(t)', 'cos(1/2 * t)']);
    expect(
      simplified(
        ['-\\frac{\\pi}{2}<t<\\frac{\\pi}{2}'],
        ['|\\cos(t)|', '|\\sec(t)|']
      )
    ).toEqual(['cos(t)', 'sec(t)']);
    expect(
      simplified(['0<2t<\\pi'], ['|\\tan(t)|', '|\\cot(t)|', '|\\sin(2t)|'])
    ).toEqual(['tan(t)', 'cot(t)', 'sin(2t)']);
    expect(
      simplified(['\\pi<t<2\\pi'], ['|\\sin(t)|', '|\\cos(\\frac{t}{2})|'])
    ).toEqual(['-sin(t)', '-cos(1/2 * t)']);
  });

  test('the absolute value stays when the sign can change on the interval', () => {
    const kept = ['|cos(t)|', '|tan(t)|', '|sin(2t)|'];
    const exprs = ['|\\cos(t)|', '|\\tan(t)|', '|\\sin(2t)|'];
    expect(simplified(['0<t<\\pi'], exprs)).toEqual(kept);
    // 3.1416 is larger than π
    expect(simplified(['0<t<3.1416'], ['|\\sin(t)|'])).toEqual(['|sin(t)|']);
    expect(simplified(['t>0'], ['|\\sin(t)|'])).toEqual(['|sin(t)|']);
  });

  test('a pole at a closed end of the interval keeps the absolute value', () => {
    expect(
      simplified(['0\\le t\\le\\pi'], ['|\\sin(t)|', '|\\csc(t)|'])
    ).toEqual(['sin(t)', '|csc(t)|']);
  });

  test('the interval is read in the angular unit', () => {
    expect(
      simplified(['0<t<180'], ['|\\sin(t)|', '|\\cos(t)|'], (ce) => {
        ce.angularUnit = 'deg';
      })
    ).toEqual(['sin(t)', '|cos(t)|']);
  });

  test('an impure term is not a constant, and simplify does not evaluate it', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('0<t<\\pi'))).toBe('ok');
    const expr = ce.expr(['Abs', ['Sin', ['Add', 't', ['Random']]]]);
    // `Random()` draws its samples from `Math.random()`
    const random = jest.spyOn(Math, 'random').mockReturnValue(0);
    try {
      expect(expr.simplify().operator).toBe('Abs');
      expect(random).not.toHaveBeenCalled();
    } finally {
      random.mockRestore();
    }
  });

  test('a constant whose value is impure is not read either', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { isConstant: true, value: ce.expr(['Random']) });
    expect(ce.assume(ce.parse('0<t<3'))).toBe('ok');
    const expr = ce.expr(['Abs', ['Sin', ['Add', 't', 'c']]]);
    // With the sample 0.1, `t + c` is in (0.1, 3.1), where the sine is
    // positive; with 0.9 it is not.
    const random = jest.spyOn(Math, 'random').mockReturnValue(0.1);
    try {
      expect(expr.simplify().operator).toBe('Abs');
      expect(random).not.toHaveBeenCalled();
    } finally {
      random.mockRestore();
    }
    // A constant with a pure value is still read
    expect(
      ce.expr(['Abs', ['Sin', ['Add', 't', ['Divide', 'Pi', 100]]]]).simplify()
        .operator
    ).toBe('Sin');
  });

  test('a difference of two ordered symbols', () => {
    expect(simplified(['c>r', 'a>c'], ['|r-c|', '|a-r|', '|a-b|'])).toEqual([
      'c - r',
      'a - r',
      '|a - b|',
    ]);
  });

  test('a sum with a sine or a cosine of a real argument', () => {
    expect(
      simplified(
        ['r>0', 'c>r'],
        [
          '|c-r\\sin(u)|',
          '|r\\cos(u)-c|',
          '|2+\\cos(u)|',
          '|\\cos(u)-1|',
          '|r+c\\cos(u)|',
          '|c+q\\cos(u)|',
          '|1+\\cos(u)+\\sin(v)|',
        ]
      )
    ).toEqual([
      'c - r * sin(u)',
      'c - r * cos(u)',
      'cos(u) + 2',
      '1 - cos(u)',
      '|r + c * cos(u)|',
      '|c + q * cos(u)|',
      '|cos(u) + sin(v) + 1|',
    ]);
  });

  test('a cosine of an argument that can be complex has no bound', () => {
    // cos(ln(-1)) is cosh(π), about 11.6
    expect(
      simplified([], ['|2+\\cos(z)|', '|2-\\cos(\\ln(x))|'], (ce) => {
        ce.declare('z', 'complex');
      })
    ).toEqual(['|cos(z) + 2|', '|2 - cos(ln(x))|']);
  });

  test('the square root of a negative even power', () => {
    expect(
      simplified(
        [],
        ['\\sqrt{w^{-4}}', '\\sqrt{w^{-2}}', '\\sqrt{z^{-2}}'],
        (ce) => {
          ce.declare('z', 'complex');
        }
      )
    ).toEqual(['w^(-2)', '1 / |w|', 'sqrt(z^(-2))']);
  });

  test('the square root of a product with a negative even power', () => {
    expect(
      simplified(
        [],
        [
          '\\sqrt{3w^{-4}}',
          '\\sqrt{5w^{-2}}',
          '\\sqrt{v^{-4}w^{-2}}',
          '\\sqrt{3z^{-2}}',
        ],
        (ce) => {
          ce.declare('z', 'complex');
        }
      )
    ).toEqual([
      'sqrt(3) / w^2',
      'sqrt(5) / |w|',
      '1 / (|w| * v^2)',
      'sqrt(3z^(-2))',
    ]);
  });

  test('an even function of the absolute value of a complex symbol', () => {
    expect(
      simplified(
        [],
        ['\\cos(|z|)', '\\cosh(|z|)', '|2+\\cos(|z|)|', '\\cos(|x|)'],
        (ce) => {
          ce.declare('z', 'complex');
        }
      )
    ).toEqual(['cos(|z|)', 'cosh(|z|)', 'cos(|z|) + 2', 'cos(x)']);
  });

  test('an expression with a non-real constant is not read as real', () => {
    const ce = new ComputeEngine();
    for (const latex of [
      '\\sqrt{(x+i)^{-2}}',
      '\\sqrt{(x+i)^{-4}}',
      '\\sqrt{(x+i)^2}',
      '\\sqrt{3(x+i)^2}',
      '\\sqrt[4]{(x+i)^4}',
      '\\sqrt[3]{(x+i)^3}',
      '\\sqrt{(x+\\sqrt{-2})^2}',
      '|(x+i)^2|',
      '|x+i|^2',
      '|\\sinh(x+i)|',
      '\\cos(|x+i|)',
      '\\ln((x+i)^3)',
      '\\sqrt{(x+\\sin(i))^{-2}}',
      '|x+\\sin(i)|^2',
      '|xe^{i}|',
    ]) {
      const expr = ce.parse(latex);
      const at = (e: BoxedExpression) => e.subs({ x: ce.number(-0.5) }).N();
      const [a, b] = [at(expr), at(expr.simplify())];
      expect([latex, b.re, b.im]).toEqual([
        latex,
        expect.closeTo(a.re, 10),
        expect.closeTo(a.im, 10),
      ]);
    }
    // The absolute value itself is real
    expect(ce.parse('\\sqrt{|x+i|^2}').simplify().toString()).toBe('|x + i|');
  });
});

// The `.simplify()` METHOD is rule-driven and value-blind (decision of
// 2026-07-24, `docs/SCOPING-MODEL.md`): a structural head (`Determinant`,
// `Trace`, `Transpose`, `Length`) that has an unknown and whose result comes
// from a handler rather than a rule is returned UNCHANGED. A CONSTANT
// application (pure, no unknowns, no assigned variable) is folded to its value
// instead, whatever the rule list (decision of 2026-10-12, issue #306), so
// `Max(3, 5)` is `5` while `Max(a, 5)` stays. The `Simplify` OPERATOR
// evaluates its argument first, then simplifies, so it (and `evaluate()`) is
// how a head with unknowns reduces.
describe('simplify() METHOD leaves structural operators unchanged', () => {
  const ce9 = new ComputeEngine();

  test.each([
    ['\\det\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}', 'Determinant'],
    [
      '\\mathrm{Trace}(\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix})',
      'Trace',
    ],
    ['\\mathrm{Length}(\\lbrack a, b, c\\rbrack)', 'Length'],
    [
      '\\mathrm{Transpose}(\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix})',
      'Transpose',
    ],
  ])('%s stays as %s under the method', (latex, head) => {
    expect(ce9.parse(latex).simplify().operator).toBe(head);
  });

  test('a constant Max folds; a Max with an unknown is left to evaluate()', () => {
    expect(ce9.parse('\\mathrm{Max}(3, 5)').simplify().toString()).toBe('5');
    expect(ce9.parse('\\mathrm{Max}(a, 5)').simplify().operator).toBe('Max');
  });

  // `simplify()` is value-blind (ROADMAP Item E): `(a + 2).simplify()` is
  // `a + 2` even when `a := 5`.
  test('the method stays value-blind', () => {
    const ce11 = new ComputeEngine();
    ce11.assign('a', 5);
    expect(ce11.parse('a + 2').simplify().toString()).toBe('a + 2');
  });
});

// The `Simplify` OPERATOR (Ruling 2026-07-24) is evaluate-then-simplify: it
// evaluates its argument (substituting assigned symbol values, running the
// handlers the value-blind method never touches), then applies the rules.
// Probed on BOTH the `ce.box(['Simplify', …])` route AND the `ce.parse` LaTeX
// route (the lazy-operator trap: `ce.function`/box-only tests miss the
// unbound-held-operand failure class).
describe('Simplify OPERATOR evaluates then simplifies', () => {
  const ce9 = new ComputeEngine();

  test('Simplify(Max(3, 5)) → 5', () => {
    expect(
      ce9
        .box(['Simplify', ['Max', 3, 5]])
        .evaluate()
        .toString()
    ).toBe('5');
    expect(
      ce9.parse('\\mathrm{Simplify}(\\max(3, 5))').evaluate().toString()
    ).toBe('5');
  });

  test('Simplify(D(x^2 + a x, x)) → a + 2x', () => {
    const box = ce9
      .box([
        'Simplify',
        ['D', ['Add', ['Power', 'x', 2], ['Multiply', 'a', 'x']], 'x'],
      ])
      .evaluate();
    expect(box.isSame(ce9.parse('a + 2x'))).toBe(true);
    const parsed = ce9
      .parse('\\mathrm{Simplify}(\\frac{d}{dx}(x^2 + a x))')
      .evaluate();
    expect(parsed.isSame(ce9.parse('a + 2x'))).toBe(true);
  });

  test('Simplify(Integrate(x^2, x)) → x^3/3', () => {
    const box = ce9
      .box(['Simplify', ['Integrate', ['Power', 'x', 2], 'x']])
      .evaluate();
    expect(box.isSame(ce9.parse('\\frac{x^3}{3}'))).toBe(true);
    const parsed = ce9.parse('\\mathrm{Simplify}(\\int x^2 \\, dx)').evaluate();
    expect(parsed.isSame(ce9.parse('\\frac{x^3}{3}'))).toBe(true);
  });

  test('Simplify(Determinant([[a,b],[c,d]])) → ad − bc (unassigned)', () => {
    const det = [
      'Determinant',
      ['List', ['List', 'a', 'b'], ['List', 'c', 'd']],
    ];
    expect(
      ce9.box(['Simplify', det]).evaluate().isSame(ce9.parse('a d - b c'))
    ).toBe(true);
    expect(
      ce9
        .parse(
          '\\mathrm{Simplify}(\\det\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix})'
        )
        .evaluate()
        .isSame(ce9.parse('a d - b c'))
    ).toBe(true);
  });

  // The ruling: values substitute at the operator. With `a := 5`, the operator
  // evaluates `a` to `5`, giving `5d − bc` — NOT the symbolic `ad − bc` the
  // retired whitelist briefly produced via the method.
  test('Simplify(Determinant([[a,b],[c,d]])) → 5d − bc with a := 5', () => {
    const ce11 = new ComputeEngine();
    ce11.assign('a', 5);
    const det = [
      'Determinant',
      ['List', ['List', 'a', 'b'], ['List', 'c', 'd']],
    ];
    expect(
      ce11.box(['Simplify', det]).evaluate().isSame(ce11.parse('5 d - b c'))
    ).toBe(true);
    expect(
      ce11
        .parse(
          '\\mathrm{Simplify}(\\det\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix})'
        )
        .evaluate()
        .isSame(ce11.parse('5 d - b c'))
    ).toBe(true);
  });

  test('the Jacobian determinant of the counterexample map reduces to -2', () => {
    const ce10 = new ComputeEngine();
    const f = [
      '(1 + x y)^3 z + y^2 (1 + x y) (4 + 3 x y)',
      'y + 3 x (1 + x y)^2 z + 3 x y^2 (4 + 3 x y)',
      '2 x - 3 x^2 y - x^3 z',
    ];
    const rows = f.map((fi) =>
      ['x', 'y', 'z'].map((v) => ce10.parse(`D_${v}{${fi}}`).evaluate().latex)
    );
    const m =
      '\\begin{bmatrix}' +
      rows.map((r) => r.join(' & ')).join(' \\\\ ') +
      '\\end{bmatrix}';
    expect(
      ce10
        .box(['Simplify', ce10.parse(`\\det${m}`)])
        .evaluate()
        .isSame(-2)
    ).toBe(true);
  });
});

// Rules tagged `purpose: 'expand'` are excluded from simplify()'s scan because
// expansion usually grows an expression. That left simplify() unable to reach a
// strictly *cheaper* distributed form — it never generated the candidate.
// `simplify()` now tries expansion once at the fixpoint and keeps the result
// only when the cost function says it is strictly cheaper.
describe('simplify(): cost-guarded trial expansion', () => {
  const ce12 = new ComputeEngine();

  test('reaches the cheaper distributed form', () => {
    // The case from the Jacobian counterexample: substituting the split-fraction
    // form of z left simplify() stuck at cost 76, with a cost-27 form available.
    const f1 = ce12.parse('(1 + x y)^3 z + y^2 (1 + x y) (4 + 3 x y)');
    const stuck = f1.subs({ z: ce12.parse('-\\frac{3y}{x} + \\frac{2}{x^2}') });

    const before = ce12.costFunction(stuck);
    const after = stuck.simplify();
    expect(ce12.costFunction(after)).toBeLessThan(before);
    expect(after.toString()).toBe('y^2 + (3y) / x + 2 / x^2');
  });

  test('agrees with the equal-valued single-fraction form', () => {
    const f1 = ce12.parse('(1 + x y)^3 z + y^2 (1 + x y) (4 + 3 x y)');
    const viaSplit = f1
      .subs({ z: ce12.parse('-\\frac{3y}{x} + \\frac{2}{x^2}') })
      .simplify();
    const viaDivide = f1
      .subs({ z: ce12.parse('\\frac{2-3xy}{x^2}') })
      .simplify();
    expect(viaSplit.sub(viaDivide).simplify().isSame(0)).toBe(true);
  });

  // The cost gate is the whole safety story: a factored form must survive,
  // because expanding it is more expensive, not less.
  test.each(['(x+1)^2', '(x+1)^5', '(a+b)(c+d)', 'x(y+z)'])(
    'leaves %s factored',
    (src) => {
      const e = ce12.parse(src);
      const s = e.simplify();
      expect(ce12.costFunction(s)).toBeLessThanOrEqual(ce12.costFunction(e));
      expect(s.operator).not.toBe('Add');
    }
  );

  test('expands when the expansion really is cheaper', () => {
    expect(ce12.parse('(x+1)(x-1)').simplify().toString()).toBe('x^2 - 1');
  });

  // The witness of CE-4078, as written
  test('CE-4078: (xy)^2-x^2y^2 is 0', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('(xy)^2-x^2y^2').simplify().toString()).toBe('0');
  });

  test.each([
    ['x^2y^2-(xy)^2', '0'],
    ['(xy)^3-x^3y^3', '0'],
    ['(\\pi x)^2-\\pi^2x^2', '0'],
    ['(xy)^2+x^2y^2', '2x^2 * y^2'],
    ['\\sin((xy)^2-x^2y^2)', '0'],
    // The expansion of the other terms would cost more.
    ['(xy)^2-x^2y^2+(ab+1)^5', '(a * b + 1)^5'],
    ['(xy)^2-x^2y^2+(a+b)^{12}', '(a + b)^(12)'],
    ['(xy)^2-x^2y^2+(x+1)(x-1)', 'x^2 - 1'],
  ])('CE-4078: the power of a product in the sum %s', (src, expected) => {
    const ce = new ComputeEngine();
    expect(ce.parse(src).simplify().toString()).toBe(expected);
  });

  test.each([
    // Nothing combines, so the distributed form costs more.
    ['(xy)^2+1', '(x * y)^2 + 1'],
    ['(xy)^2-(xz)^2', '(x * y)^2 - (x * z)^2'],
    // The power of a numeric factor at a large exponent is not computed: that
    // of `1+i` would be a float.
    ['((1+i)x)^{60000}+x', '((1 + i) * x)^(60000) + x'],
    // False for a non-integer `n`: `x = y = -1`, `n = 1/2`
    ['(xy)^n-x^ny^n', '-x^n * y^n + (x * y)^n'],
  ])('CE-4078: the sum %s is kept', (src, expected) => {
    const ce = new ComputeEngine();
    expect(ce.parse(src).simplify().toString()).toBe(expected);
  });

  test('CE-4078: the power of a product of matrices is not distributed', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'matrix<2x2>');
    ce.declare('B', 'matrix<2x2>');
    const e = ce.box([
      'Subtract',
      ['Power', ['Multiply', 'A', 'B'], 2],
      ['Multiply', ['Power', 'A', 2], ['Power', 'B', 2]],
    ]);
    expect(e.simplify().isSame(e)).toBe(true);
  });

  test('terminates (the trial cannot nest or cycle)', () => {
    expect(() =>
      ce12.parse('((x+1)(x+2) + (y+1)(y+2))^2').simplify()
    ).not.toThrow();
  });
});

// The `.simplify()` METHOD runs no operator `evaluate` handler, so a heavy or
// impure descendant of a structural head stays symbolic under the method. (The
// `Simplify` OPERATOR does evaluate — its cost profile matches `Evaluate` — but
// the method is value-blind and rule-only.)
describe('simplify() METHOD does not run operator handlers', () => {
  test('the Simplify operator resolves a bound symbol; the method does not', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 5);
    // Operator: evaluates its argument (documented) → 7.
    expect(
      ce
        .box(['Simplify', ['Add', 'a', 2]])
        .evaluate()
        .toString()
    ).toBe('7');
    // Method: value-blind → a + 2.
    expect(ce.parse('a + 2').simplify().toString()).toBe('a + 2');
  });

  test('the method does not run a heavy-compute descendant (D stays symbolic)', () => {
    const ce = new ComputeEngine();
    // The method never evaluates the `Transpose` head, so the inner `D` stays
    // symbolic per docs/SIMPLIFY.md.
    const r = ce
      .box(['Transpose', ['List', ['List', ['D', ['Power', 'x', 2], 'x']]]])
      .simplify();
    // The derivative must not have been computed (would be `2x`).
    expect(r.toString()).not.toContain('2x');
    expect(r.toString()).not.toBe('4'); // not any evaluated scalar
    expect(JSON.stringify(r.json)).toContain('D');
  });

  test('a plain Determinant is returned unchanged by the method', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box(['Determinant', ['List', ['List', 'a', 'b'], ['List', 'c', 'd']]])
      .simplify();
    expect(r.operator).toBe('Determinant');
  });
});

// The `.simplify()` method is value-blind ACROSS A BINDER: a variable bound by
// a Function/Block/Sum shadows a same-named global assignment, so its body must
// NOT be folded to the global value. Regression for the §A defect in
// docs/SCOPING-MODEL.md.
describe('simplify() is value-blind across a binder', () => {
  test('a Function literal body is not folded to the global value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // `x` here is the lambda parameter, not the global 5.
    expect(
      ce
        .box(['Function', ['Add', 'x', 1], 'x'])
        .simplify()
        .toString()
    ).toBe('(x) => x + 1');
  });

  test('.evaluate() on the same lambda is unchanged (still value-blind)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(
      ce
        .box(['Function', ['Add', 'x', 1], 'x'])
        .evaluate()
        .toString()
    ).toBe('(x) => x + 1');
  });

  test('a compound bound-variable subexpression in a lambda body is preserved', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // `x^2` would fold to 25 if the bound `x` were resolved to the global.
    expect(
      ce
        .box(['Function', ['Add', ['Power', 'x', 2], 1], 'x'])
        .simplify()
        .toString()
    ).toBe('(x) => x^2 + 1');
  });

  test('a Sum over a bound index that shadows a global stays correct', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // sum_{x=1}^{3} x = 6, never 3·x (the value-bound index used to be read as
    // index-INDEPENDENT because it dropped out of `.unknowns`).
    expect(ce.parse('\\sum_{x=1}^{3} x').simplify().toString()).toBe('6');
  });

  test('a Sum of the bound index squared stays correct', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // sum_{x=1}^{3} x^2 = 1 + 4 + 9 = 14.
    expect(ce.parse('\\sum_{x=1}^{3} x^2').simplify().toString()).toBe('14');
  });

  test('the plain value-blindness invariant still holds (no binder)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(ce.parse('x + 1').simplify().toString()).toBe('x + 1');
  });

  test('a Sum with an unbound index still uses the closed form', () => {
    const ce = new ComputeEngine();
    // No global `k`: the ordinary triangular-number closed form is unaffected.
    expect(ce.parse('\\sum_{k=1}^{n} k').simplify().toString()).toBe(
      '1/2 * (n^2 + n)'
    );
  });
});

// `.simplify()` never substitutes an assigned value — a compound subexpression
// that is "constant" only because it mentions a value-bound symbol must stay
// symbolic. Genuine constants (`Pi`, `e`) still fold under the exactness
// contract. Regression for the broader value-blindness leak: the numeric-fold
// gates used `unknowns.length === 0`, which silently drops value-bound symbols.
describe('simplify() does not fold a value-bound compound subexpression', () => {
  test('a difference with a value-bound square stays symbolic', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    expect(ce.parse('9 - w^2').simplify().toString()).toBe('9 - w^2');
  });

  test('a quotient with a value-bound numerator stays symbolic', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    expect(ce.parse('\\frac{9 - w^2}{4}').simplify().toString()).toBe(
      '-1/4 * w^2 + 9/4'
    );
  });

  test('a product/sum with a value-bound factor stays symbolic', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    expect(ce.parse('w^2 + 2w').simplify().toString()).toBe('w^2 + 2w');
  });

  test('a value-bound modulus is not folded', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    // |w| must not become 5 (value substitution).
    expect(ce.parse('|w|').simplify().toString()).not.toBe('5');
  });

  test('genuinely numeric subexpressions still fold', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\sqrt{1 + 2}').simplify().toString()).toBe('sqrt(3)');
    expect(ce.parse('9 - 4').simplify().toString()).toBe('5');
  });

  test('a constant modulus still folds (|3+4i| -> 5)', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('|3 + 4i|').simplify().toString()).toBe('5');
  });

  test('a built-in constant still folds under the exactness contract', () => {
    const ce = new ComputeEngine();
    // `e` is a constant, not an assigned variable: `ln(e) -> 1` still reduces.
    expect(ce.parse('\\ln(e)').simplify().toString()).toBe('1');
  });

  test('the Simplify OPERATOR still resolves assigned values', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    // The operator (unlike the method) evaluates its argument: 9 - 25 = -16.
    expect(
      ce
        .box(['Simplify', ['Subtract', 9, ['Power', 'w', 2]]])
        .evaluate()
        .toString()
    ).toBe('-16');
  });
});

// ROADMAP Item E: `simplify()` is value-blind for a symbol's SIGN/PARITY.
// The method may use sign/parity from a symbol's DECLARED TYPE and in-scope
// ASSUMPTIONS, but NOT from its ASSIGNED VALUE. `.evaluate()`/`.N()` keep
// reading the value — the blindness belongs to `simplify()`'s VIEW only.
describe('simplify() is value-blind for sign/parity (ROADMAP Item E)', () => {
  test('Abs: assigned positive value does not drop the modulus', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    // Value w=5 is nonnegative, but simplify must not bake that in.
    expect(ce.parse('|w|').simplify().toString()).toBe('|w|');
  });

  test('Abs: a sign ASSUMPTION still drops the modulus', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('w > 0'));
    expect(ce.parse('|w|').simplify().toString()).toBe('w');
  });

  test('even root: √(w²) stays |w|, not w, under an assigned value', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    expect(ce.parse('\\sqrt{w^2}').simplify().toString()).toBe('|w|');
  });

  test('even root: √(w²) → w under a nonnegative assumption', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('w >= 0'));
    expect(ce.parse('\\sqrt{w^2}').simplify().toString()).toBe('w');
  });

  test('Sign: assigned value does not resolve the sign', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    expect(ce.parse('\\operatorname{sign}(w)').simplify().toString()).toBe(
      'Sign(w)'
    );
  });

  test('Sign: a sign ASSUMPTION resolves it to 1', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('w > 0'));
    expect(ce.parse('\\operatorname{sign}(w)').simplify().toString()).toBe('1');
  });

  test('parity: |x^m| stays symbolic when m has an even assigned value', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('m', 'integer');
    ce.assign('m', 2);
    // m=2 is even, which would justify |x^m| → x^m; the assigned parity must
    // NOT drive the rewrite.
    expect(ce.parse('|x^m|').simplify().toString()).toBe('|x^m|');
  });

  test('HEADLINE regression: value baked at simplify then reassigned', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    const e = ce.parse('|w|').simplify();
    ce.assign('w', -3);
    // |−3| = 3. If simplify had baked w ≥ 0 → w, this would wrongly be −3.
    expect(e.evaluate().toString()).toBe('3');
  });

  test('evaluate() and N() still read the assigned value', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    expect(ce.parse('|w|').evaluate().toString()).toBe('5');
    expect(ce.parse('|w|').N().toString()).toBe('5');
  });

  test('a difference with a value-bound square still stays symbolic', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    // Shadowing makes `w` a genuine unknown, so the fold gate skips it too.
    expect(ce.parse('9 - w^2').simplify().toString()).toBe('9 - w^2');
  });

  test('a built-in constant sign still folds (|−π| → π)', () => {
    const ce = new ComputeEngine();
    // Pi is a constant, not an assigned variable: its sign is not blinded.
    expect(ce.parse('|{-\\pi}|').simplify().toString()).toBe('pi');
  });
});

// Decision of 2026-10-12 (issue #306): constant folding is part of
// `simplify()` itself, not of a rule. A pure subexpression with no unknowns
// and no assigned variable whose evaluation is a number literal is folded
// whatever the rule list says — the default rules, a caller's own list, or
// `rules: null`. The rule list controls the symbolic rewrites only.
describe('simplify() folds constants whatever the rule list (issue #306)', () => {
  const ce306 = new ComputeEngine();
  // A rule list that has nothing to say about arithmetic, logarithms or
  // factorials: only the folding of the method itself can change a constant.
  const unrelatedRules = [
    { match: ['Floor', ['Floor', '_x']], replace: ['Floor', '_x'] },
  ] as const;
  const modes: [string, { rules?: any }][] = [
    ['the default rules', {}],
    ['rules: null', { rules: null }],
    ['an unrelated rule list', { rules: unrelatedRules }],
  ];

  test.each(modes)('ln(e) folds inside a sum under %s', (_label, options) => {
    const r = ce306
      .parse('(x \\cdot x) + (x \\cdot x) + \\ln{e} + \\ln{e}')
      .simplify(options);
    // `x·x + x·x → 2x²` is the like-term collection of the addition rule,
    // so it happens only under the default rules; the folding of `ln(e)`
    // happens under every list.
    expect(r.toString()).toBe(
      options.rules === undefined ? '2x^2 + 2' : 'x * x + x * x + 2'
    );
  });

  test.each(modes)('3!, sin(π) and ln(e) fold under %s', (_label, options) => {
    expect(
      ce306
        .parse('\\ln{e} + 3! + 2 \\cdot 3 + \\sin(\\pi)')
        .simplify(options)
        .toString()
    ).toBe('13');
  });

  test.each(modes)('10!/(3!·7!) folds under %s', (_label, options) => {
    expect(
      ce306.parse('\\frac{10!}{3!\\,7!}').simplify(options).toString()
    ).toBe('120');
  });

  test('a constant folds at the top level too', () => {
    expect(ce306.parse('3!').simplify().toString()).toBe('6');
    expect(
      ce306
        .box(['Determinant', ['List', ['List', 1, 2], ['List', 3, 4]]])
        .simplify()
        .toString()
    ).toBe('-2');
    expect(ce306.parse('\\int_0^1 t^2\\,dt').simplify().toString()).toBe('1/3');
  });

  test('a Sum is never folded: its value comes from its closed-form rule', () => {
    // The closed-form rule of the default set gives the value.
    expect(ce306.parse('\\sum_{k=1}^{10} k^2').simplify().toString()).toBe(
      '385'
    );
    // With no rules the sum is kept: constant folding does not iterate.
    expect(
      ce306.parse('\\sum_{k=1}^{10} k^2').simplify({ rules: null }).operator
    ).toBe('Sum');
    // A sum with no closed form is kept, inside a product or alone, and
    // its terms are not enumerated (this would take seconds).
    const noClosedForm = '\\sum_{k=1}^{100000} \\sin(k)';
    expect(ce306.parse(noClosedForm).simplify().operator).toBe('Sum');
    expect(ce306.parse(`2 \\cdot ${noClosedForm}`).simplify().toString()).toBe(
      `2${ce306.parse(noClosedForm).toString()}`
    );
    // A sum in a quotient reaches its closed-form rule.
    expect(
      ce306.parse('\\frac{\\sum_{k=1}^{10} k^2}{x}').simplify().toString()
    ).toBe('385 / x');
  });

  test('the fold rebuilds the ancestor canonically (y·ln(e) is y, not y·1)', () => {
    const r = ce306
      .parse('2 \\cdot 3 \\cdot x + \\ln(e) \\cdot y')
      .simplify({ rules: null });
    expect(r.json).toEqual(['Add', ['Multiply', 6, 'x'], 'y']);
  });

  test('an exact constant that evaluate() keeps symbolic is not folded', () => {
    expect(ce306.parse('\\ln 2 + \\ln 2').simplify().toString()).toBe('2ln(2)');
    expect(ce306.parse('2^{3/5} + x').simplify().toString()).toBe(
      'x + 2^(3/5)'
    );
    // `e^2` stays a power, so the power combination rule still sees it.
    expect(ce306.parse('e^2 \\cdot e^x').simplify().toString()).toBe(
      'e^(x + 2)'
    );
  });

  test('an inexact constant folds to a float, as under evaluate()', () => {
    expect(isNumber(ce306.parse('\\cos(5.1)').simplify())).toBe(true);
  });

  test('an impure subexpression is not folded', () => {
    expect(
      ce306
        .box(['Add', ['Random'], 1])
        .simplify()
        .toString()
    ).toBe('1 + Random()');
  });

  test('the method stays value-blind with no rules', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    expect(ce.parse('9 - w^2').simplify({ rules: null }).toString()).toBe(
      '9 - w^2'
    );
  });

  test('a Hold or an Annotated wrapper is kept; the operand of Annotated folds', () => {
    expect(
      ce306
        .box(['Add', ['Hold', ['Add', 2, 3]], 1])
        .simplify()
        .toString()
    ).toBe('1 + Hold(2 + 3)');
    expect(
      ce306
        .box(['Hold', ['Factorial', 3]])
        .simplify({ rules: null })
        .toString()
    ).toBe('Hold(3!)');
    // The fold of an enclosing node would drop the wrapper: it is declined.
    expect(
      ce306
        .box([
          'Abs',
          ['Annotated', ['Factorial', 3], { dict: { mathStyle: 'normal' } }],
        ])
        .simplify().json
    ).toEqual(['Abs', ['Annotated', 6, { dict: { mathStyle: 'normal' } }]]);
    const annotated = ce306
      .box([
        'Equal',
        'a',
        ['Annotated', ['Factorial', 3], { dict: { mathStyle: 'normal' } }],
      ])
      .simplify();
    expect(annotated.json).toEqual([
      'Equal',
      'a',
      ['Annotated', 6, { dict: { mathStyle: 'normal' } }],
    ]);
  });

  test('a node whose value is a function is not folded, and the fold does not re-enter itself', () => {
    const ce = new ComputeEngine();
    ce.declare('z', 'complex');
    // The `Derivative` handler simplifies the body; a fold there that
    // evaluated `Derivative((z) => Sinc(z), 2)` again did not terminate.
    const d2 = ce.box([
      'Apply',
      ['Derivative', ['Function', ['Block', ['Sinc', 'z']], 'z'], 2],
      'z',
    ]);
    expect(() => d2.simplify()).not.toThrow();
    expect(() => d2.evaluate()).not.toThrow();
  });

  test('an evaluation that throws declines the fold instead of failing simplify()', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('n \\mapsto g(n-1) + 1'));
    expect(ce.parse('g(3)').simplify().toString()).toBe('g(3)');
  });

  // The evaluation of `g(3)` stops at the recursion limit or at a stack
  // overflow, whichever occurs first. Which one occurs first depends on the
  // size of the stack frames, which changes with the optimization of the
  // code. With a low recursion limit, the limit always occurs first. The
  // limit is a `CancellationError`, but the fold must not throw it again as
  // it throws the deadline of the caller.
  test('the recursion limit in the evaluation declines the fold', () => {
    const ce = new ComputeEngine();
    ce.recursionLimit = 20;
    ce.assign('g', ce.parse('n \\mapsto g(n-1) + 1'));
    expect(() => ce.parse('g(3)').evaluate()).toThrow(
      'Recursion limit exceeded'
    );
    expect(ce.parse('g(3)').simplify().toString()).toBe('g(3)');
    expect(ce.parse('2g(3)').simplify().toString()).toBe('2g(3)');
    expect(ce.parse('x + g(3)').simplify().toString()).toBe('x + g(3)');
    // The recursion depth is restored: a function that recurses less deep
    // than the limit still evaluates.
    ce.assign(
      'f',
      ce.box([
        'Function',
        [
          'If',
          ['LessEqual', 'n', 0],
          0,
          ['Add', ['f', ['Subtract', 'n', 1]], 1],
        ],
        'n',
      ])
    );
    expect(ce.box(['f', 15]).evaluate().toString()).toBe('15');
  });

  test('a relation between two number literals is its truth value', () => {
    expect(ce306.parse('3 = 3').simplify().symbol).toBe('True');
    expect(ce306.parse('3 = 4').simplify().symbol).toBe('False');
    expect(ce306.parse('2 + 3 = 5').simplify().symbol).toBe('True');
    expect(
      ce306.parse('\\lceil e\\rceil = \\lfloor\\pi\\rfloor').simplify().symbol
    ).toBe('True');
    expect(ce306.parse('3 < 4').simplify().symbol).toBe('True');
    // A relation with an unknown is not a truth value.
    expect(ce306.parse('x = x').simplify().toString()).toBe('x == x');
  });

  // The two sides of `f(a) = f(a)` cancel. The relation was rewritten as
  // `0 = 0`, and `factor()` then divided both sides by their common
  // coefficient 0, which gave `NaN = NaN`, then `False`.
  test.each([
    ['f(a) = f(a)', 'f(a) == f(a)'],
    ['f(a) \\ne f(a)', 'f(a) != f(a)'],
    ['f(a) \\le f(a)', 'f(a) <= f(a)'],
    ['\\sin(a) = \\sin(a)', 'sin(a) == sin(a)'],
    ['g(x) + 1 = g(x) + 1', 'g(x) + 1 == g(x) + 1'],
  ])('%s is not decided wrongly by simplify()', (input, expected) => {
    expect(ce306.parse(input).simplify().toString()).toBe(expected);
  });

  // CE-4349: `f == g` is replaced by `f - g == 0` only when the two sides can
  // be numbers. The difference of two points is a point, never the number 0.
  describe('a relation whose sides are not numbers keeps its two sides', () => {
    test('two equal points', () => {
      const ce = new ComputeEngine();
      const e = ce.box(['Equal', ['Tuple', 1, 2], ['Tuple', 1, 2]]);
      expect(e.evaluate().symbol).toBe('True');
      expect(e.simplify().toString()).toBe('(1, 2) == (1, 2)');
      expect(e.simplify().evaluate().symbol).toBe('True');

      const ne = ce.box(['NotEqual', ['Tuple', 1, 2], ['Tuple', 1, 2]]);
      expect(ne.evaluate().symbol).toBe('False');
      expect(ne.simplify().evaluate().symbol).toBe('False');
    });

    test('two points with a variable, which gets its value later', () => {
      const ce = new ComputeEngine();
      const e = ce.box(['Equal', ['Tuple', 2, 'x'], ['Tuple', 'x', 2]]);
      const simplified = e.simplify();
      expect(simplified.toString()).toBe('(2, x) == (x, 2)');
      ce.assign('x', 2);
      expect(e.evaluate().symbol).toBe('True');
      expect(simplified.evaluate().symbol).toBe('True');
      ce.assign('x', 3);
      expect(simplified.evaluate().symbol).toBe('False');
    });

    test('the sides are still simplified', () => {
      const ce = new ComputeEngine();
      const e = ce.box([
        'Equal',
        ['Multiply', 2, ['Tuple', 1, 2]],
        ['Tuple', 2, 4],
      ]);
      expect(e.simplify().toString()).toBe('(2, 4) == (2, 4)');
    });

    test('matrices, lists, quantities and strings', () => {
      const ce = new ComputeEngine();
      ce.declare('M', 'matrix');
      ce.declare('L', 'list<number>');
      for (const side of [
        ['Add', 'M', 1],
        ['Add', 'L', 1],
        ['Quantity', 1, 'm'],
        "'a'",
      ])
        expect(ce.box(['Equal', side, side]).simplify().evaluate().symbol).toBe(
          'True'
        );
      expect(
        ce
          .box(['Equal', ['Multiply', 3, 'M'], ['Multiply', 2, 'M']])
          .simplify()
          .toString()
      ).toBe('3M == 2M');
    });

    test('terms of numbers still move to one side', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('x + y = y + 2').simplify().toString()).toBe(
        'x - 2 == 0'
      );
    });

    // CE-4489: the declared type of `p` admits a number and another value,
    // which `p` can get after the simplification.
    test.each([
      ['any', ['Tuple', 0, 0]],
      ['value', ['Tuple', 0, 0]],
      ['number | tuple<number, number>', ['Tuple', 0, 0]],
      ['any', ['List', 0, 0]],
      ['number | list<number>', ['List', 0, 0]],
      ['broadcastable<number>', ['List', 0, 0]],
    ])('a name declared %s that gets the value %j later', (type, value) => {
      const ce = new ComputeEngine();
      ce.declare('p', type);
      const e = ce.box(['Equal', ['Multiply', 3, 'p'], ['Multiply', 2, 'p']]);
      const s = e.simplify();
      const ne = ce.box([
        'NotEqual',
        ['Multiply', 3, 'p'],
        ['Multiply', 2, 'p'],
      ]);
      const sne = ne.simplify();
      expect(s.toString()).toBe('3p == 2p');
      ce.assign('p', ce.box(value as any));
      expect(e.evaluate().symbol).toBe('True');
      expect(s.evaluate().symbol).toBe('True');
      expect(ne.evaluate().symbol).toBe('False');
      expect(sne.evaluate().symbol).toBe('False');
    });

    // The operators between the equation and the name do not hide its type:
    // an integral is typed `number` and is a point when `p` is.
    test.each([
      [['Sin', 'p']],
      [['D', ['Multiply', 'p', 'x'], 'x']],
      [['Integrate', ['Multiply', 'p', 'x'], ['Limits', 'x', 0, 1]]],
      [['First', 'q']],
      [['Expand', 'p']],
    ])('%j, with p declared any and q declared list<any>', (term) => {
      const ce = new ComputeEngine();
      ce.declare('p', 'any');
      ce.declare('q', 'list<any>');
      const e = ce.box([
        'Equal',
        ['Multiply', 3, term],
        ['Multiply', 2, term],
      ] as any);
      const s = e.simplify();
      ce.assign('p', ce.box(['Tuple', 0, 0]));
      ce.assign('q', ce.box(['List', ['Tuple', 0, 0]]));
      expect(e.evaluate().symbol).toBe('True');
      expect(s.evaluate().symbol).toBe('True');
    });

    // No declared type here admits a number, but the term does.
    test.each([
      ['tuple<number, number>', ['If', ['Less', 'c', 1], 'p', 2]],
      ['tuple<number, number>', ['Limit', ['Multiply', 'p', 'x'], 'x', 1]],
      ['tuple<number, number>', ['Reduce', ['List', 'p', 'p'], 'Add']],
      ['list<tuple<number, number>>', ['Sum', 'p']],
      ['list<unknown>', ['First', 'p']],
      ['list<number> | list<tuple<number, number>>', ['First', 'p']],
    ])('with p declared %s, the term %j', (type, term) => {
      const ce = new ComputeEngine();
      ce.declare('p', type);
      ce.declare('c', 'integer');
      const e = ce.box([
        'Equal',
        ['Multiply', 3, term],
        ['Multiply', 2, term],
      ] as any);
      const s = e.simplify();
      const point = ['Tuple', 0, 0];
      ce.assign('c', 0);
      ce.assign(
        'p',
        ce.box(
          (type.startsWith('list') ? ['List', point, point] : point) as any
        )
      );
      expect(e.evaluate().symbol).toBe('True');
      expect(s.evaluate().symbol).toBe('True');
    });

    test('a call of a function whose declared result can be a point', () => {
      const ce = new ComputeEngine();
      ce.declare('f', '(number) -> any');
      ce.declare('g', '(number) -> unknown');
      // An element-wise function of the host.
      ce.declare('k', {
        signature: '(broadcastable<real>) -> any',
        evaluate: (_ops, { engine }) => engine.box(['Tuple', 0, 0]),
      });
      const equations = ['f', 'g', 'k'].map((name) =>
        ce.box([
          'Equal',
          ['Multiply', 3, [name, 1]],
          ['Multiply', 2, [name, 1]],
        ])
      );
      const simplified = equations.map((e) => e.simplify());
      ce.assign('f', ce.parse('t \\mapsto (0, 0)'));
      ce.assign('g', ce.parse('t \\mapsto (0, 0)'));
      expect(equations.map((e) => e.evaluate().symbol)).toEqual(
        Array(3).fill('True')
      );
      expect(simplified.map((e) => e.evaluate().symbol)).toEqual(
        Array(3).fill('True')
      );
    });

    test('a branch that calls a function whose declared result is a point', () => {
      const ce = new ComputeEngine();
      ce.declare('f', '(number) -> tuple<number, number>');
      ce.declare('c', 'integer');
      const term = ['If', ['Less', 'c', 1], ['f', 'c'], 2];
      const e = ce.box([
        'Equal',
        ['Multiply', 3, term],
        ['Multiply', 2, term],
      ] as any);
      const s = e.simplify();
      ce.assign('f', ce.parse('t \\mapsto (0, 0)'));
      ce.assign('c', 0);
      expect(e.evaluate().symbol).toBe('True');
      expect(s.evaluate().symbol).toBe('True');
    });

    // A name with no declared type is read as a number, and so is the call of
    // a function that is not declared. The sum of a list of numbers and the
    // `Boole` of a boolean are numbers.
    test.each([
      ['p'],
      ['r'],
      [['h', 'x']],
      [['Sum', 'L']],
      [['Sum', ['h', 'k'], ['Limits', 'k', 1, 'n']]],
      [['Boole', 'b']],
      [['Sum', 's']],
      [['Mean', 's']],
      [['Length', 'A']],
      [['Sum', ['At', 'L', 'k'], ['Limits', 'k', 1, 'n']]],
      [['If', ['Less', 'r', 1], ['At', 'L', 1], 'x']],
      [['Limit', ['Multiply', 'x', ['At', 'L', 1]], 'x', 1]],
      [['First', ['List', 'u', 'v']]],
      [['Expand', 'x']],
    ])('the term %j is read as a number', (term) => {
      const ce = new ComputeEngine();
      ce.declare('r', 'real');
      ce.declare('b', 'boolean');
      ce.declare('L', 'list<number>');
      ce.declare('A', 'list<any>');
      expect(
        ce
          .box(['Equal', ['Add', 'y', term], ['Add', 2, term]] as any)
          .simplify()
          .toString()
      ).toBe('y - 2 == 0');
    });
  });

  test('Factor of a relation between two zeros keeps the zeros', () => {
    expect(
      ce306
        .box(['Factor', ['Equal', 0, 0]])
        .evaluate()
        .toString()
    ).toBe('0 == 0');
  });

  test('a relation of two equal residue classes simplifies to True', () => {
    const rc = ['ResidueClass', 2, 7] as const;
    expect(ce306.box(['Equal', rc, rc]).simplify().symbol).toBe('True');
  });
});

// A float exponent is not a polynomial degree: the step
// that cancels common polynomial factors declines `x^{2.0}/x`, and the
// general power rule gives `x^{1.0}`, as it gives `x^{1.5}` for `x^{2.5}/x`.
// Before, the float `2.0` was read as the degree `2` and the result was the
// exact `x`.
describe('simplify() keeps a float exponent out of the polynomial steps', () => {
  test('x^{2.0}/x is x^{1.0}', () => {
    expect(ce.parse('x^{2.0}/x').simplify().json).toEqual([
      'Power',
      'x',
      { num: '1.0' },
    ]);
    expect(ce.parse('x^{2.5}/x').simplify().json).toEqual(['Power', 'x', 1.5]);
    expect(ce.parse('x^{2}/x').simplify().json).toEqual('x');
  });

  test('a quotient of polynomials with a float exponent is not cancelled', () => {
    expect(ce.parse('\\frac{x^{2.0}-1}{x-1}').simplify().json).toEqual([
      'Divide',
      ['Add', ['Power', 'x', { num: '2.0' }], -1],
      ['Add', 'x', -1],
    ]);
    expect(ce.parse('\\frac{x^{2}-1}{x-1}').simplify().toString()).toBe(
      'x + 1'
    );
  });
});

describe('The numerator of a quotient is simplified like a term of a sum', () => {
  // The numerator of a `Divide` node used to get constant folding only, so
  // the sign of a negated argument stayed inside it (CE-155.1).
  test('an odd function of a negated argument in a numerator', () => {
    const num = ['Subtract', ['SinIntegral', 1], ['SinIntegral', -1]];
    expect(
      ce
        .box(['Divide', num, 'y'] as Expression)
        .simplify()
        .toString()
    ).toBe('(2SinIntegral(1)) / y');
    expect(
      ce
        .box(['Divide', num, ['Add', 'y', 'z']] as Expression)
        .simplify()
        .toString()
    ).toBe('(2SinIntegral(1)) / (y + z)');
  });
});

describe('An odd or even function of a pure imaginary negative literal', () => {
  // `Complex(0, -1)` is the negation of `Complex(0, 1)` for the sign rules of
  // odd and even functions (CE-154.1).
  test.each<[Expression, string]>([
    [['Add', ['Sin', ['Complex', 0, -1]], ['Sin', ['Complex', 0, 1]]], '0'],
    [
      ['Subtract', ['Cos', ['Complex', 0, -1]], ['Cos', ['Complex', 0, 1]]],
      '0',
    ],
    [['Add', ['Sin', ['Complex', 0, -2]], ['Sin', ['Complex', 0, 2]]], '0'],
  ])('%j', (input, expected) => {
    expect(ce.box(input).simplify().toString()).toBe(expected);
  });
});

describe('A quotient by a constant inside a sum or a product', () => {
  // The quotient is rationalized at its own node, so equal terms combine
  // (CE-154.2, CE-141.1).
  test('1/(2−√2) − 1/(2+√2)', () => {
    expect(
      ce
        .parse('\\frac{1}{2-\\sqrt2}-\\frac{1}{2+\\sqrt2}')
        .simplify()
        .toString()
    ).toBe('sqrt(2)');
  });

  test('the two arctan terms of a Rubi value combine', () => {
    expect(
      ce
        .parse(
          '-\\frac{\\sqrt2}{2}\\arctan(\\frac{-1}{3+2\\sqrt2})+\\frac{\\sqrt2}{2}\\arctan(\\frac{1}{3+2\\sqrt2})'
        )
        .simplify()
        .toString()
    ).toBe('sqrt(2) * arctan(3 - 2sqrt(2))');
  });
});

describe('A subexpression is simplified once', () => {
  // CE-2030. A step is one deadline check of the engine
  // (`ce.withStepBudget()`), and the simplification of a node spends at least
  // one. The counts below are for an engine of their own, so that the types
  // that another test inferred for the symbols do not change them.
  function simplifySteps(expr: Expression): {
    steps: number;
    input: number;
    output: number;
  } {
    const engine = new ComputeEngine();
    const boxed = engine.expr(expr);
    const budget = 100_000;
    const [steps, result] = engine.withStepBudget({ steps: budget }, () => {
      const r = boxed.simplify();
      return [budget - engine.stepsLeft!, r] as const;
    });
    // The value at one point, before and after
    const point: Record<string, number> = {};
    boxed.unknowns.forEach((name, i) => (point[name] = 0.3 + 0.17 * i));
    return {
      steps,
      input: boxed.subs(point).N().re,
      output: result.subs(point).N().re,
    };
  }

  test('nested products of sums', () => {
    // (a₀ + 1)(b₀ + (a₁ + 1)(b₁ + … sin x)), six levels: 332 steps. Without
    // the memo of the nested calls, the operands of each level were
    // simplified again on each pass and for each trial of a rule: 25,967
    // steps, and 18 times more for each two more levels.
    let expr: Expression = ['Sin', 'x'];
    for (let i = 0; i < 6; i++)
      expr = ['Multiply', ['Add', `a_${i}`, 1], ['Add', `b_${i}`, expr]];
    const { steps, input, output } = simplifySteps(expr);
    expect(steps).toBeLessThan(3_000);
    expect(output).toBeCloseTo(input, 9);
  });

  test('an operand that occurs twice at each level', () => {
    // sin(b·u + u + a) with u the level below, ten levels: the expression
    // has 1,024 copies of the innermost level, and 32 steps. Without the
    // memo, 2,561 steps.
    let expr: Expression = 'x';
    for (let i = 0; i < 10; i++)
      expr = ['Sin', ['Add', ['Multiply', `b_${i}`, expr], expr, `a_${i}`]];
    const { steps, input, output } = simplifySteps(expr);
    expect(steps).toBeLessThan(300);
    expect(output).toBeCloseTo(input, 9);
  });

  test('two nodes with the same spelling and different bindings', () => {
    // The free `k` is a complex number, so its √(k²) stays. The `k` of the
    // sum is its index, an integer, so its √(k²) is |k|.
    const engine = new ComputeEngine();
    engine.declare('k', 'complex');
    const root: Expression = ['Sqrt', ['Power', 'k', 2]];
    expect(
      engine
        .expr(['List', root, ['Sum', root, ['Limits', 'k', 1, 'n']]])
        .simplify().json
    ).toEqual(['List', root, ['Sum', ['Abs', 'k'], ['Limits', 'k', 1, 'n']]]);
  });

  test('an exact number and a float with the same value', () => {
    // `isSame()` holds for `|0.5y|` and `|y/2|`: the result of one is not
    // the result of the other.
    const engine = new ComputeEngine();
    engine.declare('y', 'real');
    const float: Expression = ['Abs', ['Multiply', 0.5, 'y']];
    const exact: Expression = ['Abs', ['Multiply', ['Rational', 1, 2], 'y']];
    expect(engine.expr(float).isSame(engine.expr(exact))).toBe(true);
    expect(engine.expr(['List', float, exact]).simplify().json).toEqual([
      'List',
      ['Multiply', 0.5, ['Abs', 'y']],
      ['Multiply', ['Rational', 1, 2], ['Abs', 'y']],
    ]);
  });

  test('a string and the character with the same content', () => {
    // `isSame()` holds for the two calls of `Length`, and they have the same
    // digest. A string has a length; a character is not a collection, so its
    // `Length` stays as written.
    const engine = new ComputeEngine();
    const ofString: Expression = ['Length', { str: 'a' }];
    const ofCharacter: Expression = ['Length', ['CharacterFrom', { str: 'a' }]];
    const a = engine.expr(ofString);
    const b = engine.expr(ofCharacter);
    expect(a.isSame(b)).toBe(true);
    expect(a.digest).toBe(b.digest);
    expect(
      engine.expr(['List', ofString, ofCharacter]).simplify().json
    ).toEqual(['List', 1, b.json]);
    expect(
      engine.expr(['List', ofCharacter, ofString]).simplify().json
    ).toEqual(['List', b.json, 1]);
  });

  test('two constants with the same name and the same value in two scopes', () => {
    // `isSame()` holds for the two `sin(k)`: a constant is compared by its
    // value, and 0.5 is the same number as 1/2. The sine of the float is a
    // float, and the sine of the exact number stays as written.
    const engine = new ComputeEngine();
    const sineOf = (value: Expression) => {
      engine.pushScope();
      engine.declare('k', { type: 'real', isConstant: true, value });
      const result = engine.expr(['Sin', 'k']);
      engine.popScope();
      return result;
    };
    const float = sineOf(0.5);
    const exact = sineOf(['Rational', 1, 2]);
    expect(float.isSame(exact)).toBe(true);
    const [a, b] = engine.function('List', [float, exact]).simplify().ops!;
    expect(a.re).toBeCloseTo(Math.sin(0.5), 12);
    expect(b.json).toEqual(['Sin', 'k']);
    const [c, d] = engine.function('List', [exact, float]).simplify().ops!;
    expect(c.json).toEqual(['Sin', 'k']);
    expect(d.re).toBeCloseTo(Math.sin(0.5), 12);
  });
});

// CE-2422: a quotient in several unknowns loses its common factor, and a small
// sum of polynomial quotients is put over one denominator when that is smaller.
describe('Quotients in several unknowns', () => {
  test.each([
    ['\\frac{x^2-y^2}{x+y}', 'x-y'],
    ['(a^2-b^2)\\left(\\frac{1}{a+b}-\\frac{1}{a-b}\\right)', '-2b'],
    [
      '(a^2+b^2)\\left(\\frac{1}{a+\\imaginaryI b}-\\frac{1}{a-\\imaginaryI b}\\right)',
      '-2\\imaginaryI b',
    ],
    ['\\frac{a^2-b^2}{a+b}-\\frac{a^2-b^2}{a-b}', '-2b'],
  ])('simplify(%s)', (input, expected) => {
    expect(ce.parse(input).simplify().isSame(ce.parse(expected))).toBe(true);
  });

  test('a sum of quotients that is not smaller over one denominator is kept', () => {
    expect(ce.parse('\\frac{1}{x+1}+\\frac{1}{x+2}').simplify().operator).toBe(
      'Add'
    );
  });

  // CE-2451: the sum is put over one denominator only when a common factor
  // cancels, not when the quotient only costs less.
  test.each([
    '\\frac{1}{x}+\\frac{1}{y}',
    '\\frac{1}{x}-\\frac{1}{y}',
    '\\frac{2}{x}+\\frac{3}{y}',
    '\\frac{1}{xy}+\\frac{1}{y}',
    '\\frac{x}{(x+1)y}+\\frac{1}{(x+1)z}',
    '\\frac{x}{(a+b)y}+\\frac{y}{(a+b)z}',
  ])('a sum of quotients with no common factor is kept: %s', (input) => {
    expect(ce.parse(input).simplify().operator).toBe('Add');
  });

  test.each([
    ['\\frac{y}{xy}+\\frac{1}{x}', '\\frac{2}{x}'],
    ['\\frac{x}{x-y}+\\frac{y}{y-x}', '1'],
    ['\\frac{x}{1-x}+\\frac{1}{x-1}', '-1'],
  ])('a common factor cancels over one denominator: %s', (input, expected) => {
    expect(ce.parse(input).simplify().isSame(ce.parse(expected))).toBe(true);
  });

  test('a sum of quotients of a high degree is kept', () => {
    const e = ce.parse('\\frac{1}{x^{500000}+1}+\\frac{1}{x^{500000}+2}');
    expect(e.simplify().isSame(e)).toBe(true);
  });

  // CE-2630 (GitHub #705): simplify splits the quotient into a sum of three
  // quotients, whose common denominator has degree 6 in `x`. Its common
  // factor `x²(x + 3)²` comes from the multivariate GCD, in milliseconds; the
  // Euclidean GCD in `x`, with `y` in its coefficients, took about 30 s and
  // found only `x²`, which left a denominator of degree 4 in `Together`.
  test.each([
    ['\\frac{3xy^2+6+2x}{9x+3x^2}', '\\frac{3xy^2+2x+6}{3(x^2+3x)}'],
    ['\\frac{2xy^2+x+4}{4x+2x^2}', '\\frac{2xy^2+x+4}{2(x^2+2x)}'],
  ])('a quotient in two unknowns is kept: %s', (input, expected) => {
    expect(ce.parse(input).simplify().isSame(ce.parse(expected))).toBe(true);
  });

  test('Together cancels the whole common factor in two unknowns', () => {
    const sum = ce.parse(
      '\\frac{xy^2}{x^2+3x}+\\frac{2x}{3(x^2+3x)}+\\frac{2}{x^2+3x}'
    );
    const result = ce.box(['Together', sum]).evaluate();
    expect(result.isSame(ce.parse('\\frac{3xy^2+2x+6}{3(x^2+3x)}'))).toBe(true);
  });
});
