/**
 * Two defects of a limit at a symbolic point (2026-10-18).
 *
 * 1. A direction marker on the last term of the limit point applies to the
 *    whole point: `\lim_{x\to a+1^+}` is `\lim_{x\to (a+1)^+}`. Before, the
 *    parser read `1^+` as `PseudoInverse(1)`, and the limit was two-sided at
 *    the point `a + PseudoInverse(1)`.
 *
 * 2. A limit at a symbolic point is the GENERIC answer (`lim_{x→a} 1/x` is
 *    `1/a`), except where that answer has a jump at a value the parameter
 *    can take (user decision of 2026-10-18, "generic, except jumps").
 *    `lim_{x→a} |x|/x` was `|a|/a`, which is `1` or `−1` and is not the
 *    limit at `a = 0`. The limit now stays unevaluated, unless the sign of
 *    `a` or an assumption `a ≠ 0` is known.
 */
import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();
ce.declare('a', 'real');
ce.declare('b', 'real');
ce.declare('c', 'real');
ce.declare('d', 'real');
ce.assume(ce.parse('b \\ne 0'));
ce.assume(ce.parse('c > 0'));
ce.assume(ce.parse('d < 0'));

const limit = (latex: string) => ce.parse(latex).evaluate();
const isInert = (latex: string) => expect(limit(latex).operator).toBe('Limit');

describe('A DIRECTION MARKER ON THE LAST TERM OF THE LIMIT POINT', () => {
  test('x \\to a+1^+ is x \\to (a+1)^+', () => {
    expect(ce.parse('\\lim_{x\\to a+1^+} x', { form: 'raw' }).json).toEqual([
      'Limit',
      'x',
      'x',
      ['Add', 'a', 1],
      1,
    ]);
  });

  test('x \\to a-1^- is from below', () => {
    expect(ce.parse('\\lim_{x\\to a-1^-} x', { form: 'raw' }).json).toEqual([
      'Limit',
      'x',
      'x',
      ['Subtract', 'a', 1],
      -1,
    ]);
  });

  test('x \\to -1^+ is -1 from above', () => {
    expect(ce.parse('\\lim_{x\\to -1^+} x', { form: 'raw' }).json).toEqual([
      'Limit',
      'x',
      'x',
      ['Negate', 1],
      1,
    ]);
    expect(limit('\\lim_{x\\to -1^+} \\frac{|x+1|}{x+1}').json).toBe(1);
  });

  test('x \\to 2\\pi^- is 2\\pi from below', () => {
    expect(ce.parse('\\lim_{x\\to 2\\pi^-} x', { form: 'raw' }).json).toEqual([
      'Limit',
      'x',
      'x',
      ['InvisibleOperator', 2, 'Pi'],
      -1,
    ]);
  });

  test('the one-sided limits at 1+1', () => {
    expect(limit('\\lim_{x\\to 1+1^+} \\frac{|x-2|}{x-2}').json).toBe(1);
    expect(limit('\\lim_{x\\to 1+1^-} \\frac{|x-2|}{x-2}').json).toBe(-1);
  });

  test('a marker on a number or on a group', () => {
    expect(ce.parse('\\lim_{x\\to 0^+} x', { form: 'raw' }).json).toEqual([
      'Limit',
      'x',
      'x',
      0,
      1,
    ]);
    expect(ce.parse('\\lim_{x\\to (a+1)^+} x', { form: 'raw' }).json).toEqual([
      'Limit',
      'x',
      'x',
      ['Delimiter', ['Add', 'a', 1]],
      1,
    ]);
  });

  test('a marker on a term that is not the last one is not a direction', () => {
    expect(ce.parse('\\lim_{x\\to a^+ + 1} x', { form: 'raw' }).json).toEqual([
      'Limit',
      'x',
      'x',
      ['Add', ['PseudoInverse', 'a'], 1],
    ]);
  });

  test('outside a limit point, 1^+ keeps its meaning', () => {
    expect(ce.parse('a+1^+', { form: 'raw' }).json).toEqual([
      'Add',
      'a',
      ['PseudoInverse', 1],
    ]);
  });

  test('the serialized one-sided limit parses back', () => {
    const e = ce.box(['Limit', ['Function', 'x', 'x'], ['Add', 'a', 1], 1]);
    // `\lim` names its variable.
    expect(ce.parse(e.latex).json).toEqual([
      'Limit',
      'x',
      'x',
      ['Add', 'a', 1],
      1,
    ]);
    expect(ce.parse(e.latex).evaluate().isSame(e.evaluate())).toBe(true);
  });
});

describe('A LIMIT AT A SYMBOLIC POINT WITH A JUMP', () => {
  test('lim_{x→a} |x|/x stays unevaluated', () => {
    isInert('\\lim_{x\\to a} \\frac{|x|}{x}');
    isInert('\\lim_{x\\to a+1} \\frac{|x|}{x}');
    isInert('\\lim_{x\\to a} \\frac{|x-1|}{x-1}');
    isInert('\\lim_{x\\to 0} \\frac{|x+a|}{x+a}');
  });

  test('the other spellings of the sign', () => {
    isInert('\\lim_{x\\to a} \\frac{x}{|x|}');
    isInert('\\lim_{x\\to a} \\frac{|x|}{-x}');
    isInert('\\lim_{x\\to a} 2\\frac{|x|}{x}');
    isInert('\\lim_{x\\to a} \\frac{|x|^3}{x^3}');
    isInert('\\lim_{x\\to a} \\frac{\\sqrt{x^2}}{x}');
    isInert('\\lim_{x\\to a} \\operatorname{sgn}(x)');
    isInert('\\lim_{x\\to a} \\lfloor x \\rfloor');
  });

  test('with a ≠ 0 known, it is |a|/a', () => {
    expect(limit('\\lim_{x\\to b} \\frac{|x|}{x}').toString()).toBe('|b| / b');
    expect(limit('\\lim_{x\\to c} \\frac{|x|}{x}').json).toBe(1);
    expect(limit('\\lim_{x\\to d} \\frac{|x|}{x}').json).toBe(-1);
  });

  test('a jump that is in the body already is the limit', () => {
    expect(limit('\\lim_{x\\to 0} x + \\frac{|a|}{a}').toString()).toBe(
      '|a| / a'
    );
  });
});

describe('A LIMIT AT A SYMBOLIC POINT IS THE GENERIC ANSWER', () => {
  test('a pole or a removable singularity at a value of the parameter', () => {
    expect(limit('\\lim_{x\\to a} \\frac{1}{x}').toString()).toBe('1 / a');
    expect(limit('\\lim_{x\\to a} \\frac{\\sin x}{x}').toString()).toBe(
      'sin(a) / a'
    );
    expect(limit('\\lim_{x\\to 0} \\frac{1}{x+a}').toString()).toBe('1 / a');
    expect(limit('\\lim_{x\\to a} \\frac{x}{x^2+a^2}').toString()).toBe(
      '1 / (2a)'
    );
    expect(limit('\\lim_{x\\to a} \\tan x').toString()).toBe('tan(a)');
  });

  test('no singularity', () => {
    expect(limit('\\lim_{x\\to a} \\frac{1}{x^2+1}').toString()).toBe(
      '1 / (a^2 + 1)'
    );
    expect(limit('\\lim_{x\\to a} |x|').toString()).toBe('|a|');
    expect(limit('\\lim_{x\\to a} x^2+1').toString()).toBe('a^2 + 1');
    expect(limit('\\lim_{x\\to a} \\frac{x^2-a^2}{x-a}').toString()).toBe('2a');
    expect(limit('\\lim_{x\\to 0} \\frac{\\sin(a x)}{x}').toString()).toBe('a');
  });

  test('a numeric point is unchanged', () => {
    expect(limit('\\lim_{x\\to 0} \\frac{\\sin x}{x}').json).toBe(1);
    expect(limit('\\lim_{x\\to 0^+} \\frac{|x|}{x}').json).toBe(1);
    expect(limit('\\lim_{x\\to a^+} \\frac{1}{x-a}').json).toBe(
      'PositiveInfinity'
    );
    expect(limit('\\lim_{x\\to \\pi} \\frac{1}{x}').toString()).toBe('1 / pi');
  });
});

const laurentEngine = new ComputeEngine();
const evalLatex = (latex: string) =>
  laurentEngine.parse(latex).evaluate().toString();

describe('Laurent limits around a symbolic point', () => {
  test('a simple pole, from each side', () => {
    expect(evalLatex('\\lim_{x\\to a^+}\\frac{1}{x-a}')).toBe('+oo');
    expect(evalLatex('\\lim_{x\\to a^-}\\frac{1}{x-a}')).toBe('-oo');
    // Box route, Wolfram-style operands.
    expect(
      ce
        .box(['Limit', ['Divide', 1, ['Subtract', 'x', 'a']], 'x', 'a', -1])
        .evaluate()
        .toString()
    ).toBe('-oo');
  });

  test('a two-sided limit follows the convention of a numeric point', () => {
    // Both sides agree for an even pole; they disagree for an odd pole, which
    // stays unevaluated (as `lim_{x→0} 1/x` does).
    expect(evalLatex('\\lim_{x\\to a}\\frac{1}{(x-a)^2}')).toBe('+oo');
    expect(evalLatex('\\lim_{x\\to 0}\\frac{1}{x^2}')).toBe('+oo');
    expect(
      laurentEngine.parse('\\lim_{x\\to a}\\frac{1}{x-a}').evaluate().operator
    ).toBe('Limit');
  });

  test('a logarithm and a jump', () => {
    expect(evalLatex('\\lim_{x\\to a^+}\\ln(x-a)')).toBe('-oo');
    // From the left, the real logarithm is not defined: unevaluated, as at 0.
    expect(
      laurentEngine.parse('\\lim_{x\\to a^-}\\ln(x-a)').evaluate().operator
    ).toBe('Limit');
    expect(evalLatex('\\lim_{x\\to a^+}\\frac{|x-a|}{x-a}')).toBe('1');
    expect(evalLatex('\\lim_{x\\to a^-}\\frac{|x-a|}{x-a}')).toBe('-1');
    expect(evalLatex('\\lim_{x\\to a^+}(x-a)\\ln(x-a)')).toBe('0');
  });

  test('the result agrees with the limit at a number', () => {
    const at = (latex: string) => evalLatex(latex);
    expect(at('\\lim_{x\\to a^+}\\frac{1}{x-a}')).toBe(
      at('\\lim_{x\\to 3^+}\\frac{1}{x-3}')
    );
    expect(at('\\lim_{x\\to a^+}\\ln(x-a)')).toBe(
      at('\\lim_{x\\to 3^+}\\ln(x-3)')
    );
    expect(at('\\lim_{x\\to a^+}(x-a)\\Gamma(x-a)')).toBe(
      at('\\lim_{x\\to 0^+}x\\Gamma(x)')
    );
  });

  test('a point that is an expression or a constant', () => {
    expect(evalLatex('\\lim_{x\\to (a+1)^+}\\frac{1}{x-a-1}')).toBe('+oo');
    expect(evalLatex('\\lim_{x\\to \\pi^+}\\frac{1}{x-\\pi}')).toBe('+oo');
  });

  test('a sign that depends on a parameter is not guessed', () => {
    // 1/(x² − a²) near a⁺ is 1/(2a·t + t²): its sign is the sign of `a`.
    expect(
      laurentEngine.parse('\\lim_{x\\to a^+}\\frac{1}{x^2-a^2}').evaluate()
        .operator
    ).toBe('Limit');
    expect(
      laurentEngine.parse('\\lim_{x\\to a^+}\\frac{x}{x-a}').evaluate().operator
    ).toBe('Limit');
    // With an assumption, the sign is known.
    const engine = new ComputeEngine();
    engine.assume(engine.parse('a > 0'));
    expect(
      engine.parse('\\lim_{x\\to a^+}\\frac{x}{x-a}').evaluate().toString()
    ).toBe('+oo');
    expect(
      engine.parse('\\lim_{x\\to a^-}\\frac{x}{x-a}').evaluate().toString()
    ).toBe('-oo');
  });

  test('the shift variable does not capture a free `t` and does not leak', () => {
    const engine = new ComputeEngine();
    engine.assume(engine.parse('t > 0'));
    expect(
      engine.parse('\\lim_{x\\to a^+}\\frac{t}{x-a}').evaluate().toString()
    ).toBe('+oo');
    expect(
      engine.parse('\\lim_{x\\to a^-}\\frac{t}{x-a}').evaluate().toString()
    ).toBe('-oo');
    const fresh = new ComputeEngine();
    fresh.parse('\\lim_{x\\to a^+}\\frac{1}{x-a}').evaluate();
    expect(fresh.lookupDefinition('t')).toBeUndefined();
  });

  test('the limits that substitution already found are unchanged', () => {
    expect(evalLatex('\\lim_{x\\to a^+}x^2')).toBe('a^2');
    expect(evalLatex('\\lim_{x\\to a^-}\\frac{x^2-a^2}{x-a}')).toBe('2a');
    expect(evalLatex('\\lim_{x\\to a^+}\\frac{\\sin(x)-\\sin(a)}{x-a}')).toBe(
      'cos(a)'
    );
  });
});

describe('One-sided limits with no Laurent expansion', () => {
  // These limits declined at a number as well as at a symbol, so the
  // one-sided limits at a symbolic point that reduce to them declined too.
  test('a constant base raised to an exponent that tends to an infinity', () => {
    expect(evalLatex('\\lim_{x\\to 0^+}e^{-1/x}')).toBe('0');
    expect(evalLatex('\\lim_{x\\to 0^-}e^{-1/x}')).toBe('+oo');
    expect(evalLatex('\\lim_{x\\to 0^+}2^{1/x}')).toBe('+oo');
    expect(evalLatex('\\lim_{x\\to 0^+}(1/2)^{1/x}')).toBe('0');
    expect(evalLatex('\\lim_{x\\to a^+}e^{-1/(x-a)}')).toBe('0');
    expect(evalLatex('\\lim_{x\\to a^-}e^{-1/(x-a)}')).toBe('+oo');
    // The two sides disagree: no two-sided limit.
    expect(
      laurentEngine.parse('\\lim_{x\\to 0}e^{-1/x}').evaluate().operator
    ).toBe('Limit');
    // A base whose position relative to 1 is not known.
    expect(
      laurentEngine.parse('\\lim_{x\\to 0^+}b^{1/x}').evaluate().operator
    ).toBe('Limit');
  });

  test('a nonzero numerator over a root that tends to 0', () => {
    expect(evalLatex('\\lim_{x\\to 0^+}\\frac{1}{\\sqrt{x}}')).toBe('+oo');
    expect(evalLatex('\\lim_{x\\to 0^+}\\frac{1}{\\sqrt[3]{x}}')).toBe('+oo');
    expect(evalLatex('\\lim_{x\\to 0^+}\\frac{-1}{x^{3/2}}')).toBe('-oo');
    expect(evalLatex('\\lim_{x\\to 0^+}\\frac{1}{-2\\sqrt{x}}')).toBe('-oo');
    expect(evalLatex('\\lim_{x\\to 1^-}\\frac{1}{\\sqrt{1-x}}')).toBe('+oo');
    expect(evalLatex('\\lim_{x\\to a^+}\\frac{1}{\\sqrt{x-a}}')).toBe('+oo');
    // L'Hôpital gives `cos x / ((3/2)√x)`.
    expect(evalLatex('\\lim_{x\\to 0^+}\\frac{\\sin x}{x^{3/2}}')).toBe('+oo');
    // From the side where the root is not real, no limit.
    expect(
      laurentEngine.parse('\\lim_{x\\to 0^-}\\frac{1}{\\sqrt{x}}').evaluate()
        .operator
    ).toBe('Limit');
    expect(
      laurentEngine.parse('\\lim_{x\\to 1^+}\\frac{1}{\\sqrt{1-x}}').evaluate()
        .operator
    ).toBe('Limit');
    // A constant factor of unknown sign.
    expect(
      laurentEngine.parse('\\lim_{x\\to 0^+}\\frac{1}{b\\sqrt{x}}').evaluate()
        .operator
    ).toBe('Limit');
  });
});
