import { ComputeEngine } from '../../../../src/compute-engine';

// CE-2406: the predicates on the written form of an expression. The operand
// of `Hold` is read as written, from the raw parse of the LaTeX.

const ce = new ComputeEngine();

type Predicate = 'IsCollected' | 'IsExpanded' | 'IsFactored' | 'IsLowestTerms';

/** The value of `predicate(Hold(latex))`, with the raw parse of `latex`. */
function check(predicate: Predicate, latex: string): string {
  const written = ce.parse(latex, { form: 'raw' }).json;
  return ce
    .box([predicate, ['Hold', written]])
    .evaluate()
    .toString();
}

/** The cases of a predicate: each LaTeX string with its expected value. */
function cases(predicate: Predicate, yes: string[], no: string[]) {
  describe(predicate, () => {
    test.each(yes)(`${predicate}(Hold(%s)) is True`, (latex) =>
      expect(check(predicate, latex)).toBe('"True"')
    );
    test.each(no)(`${predicate}(Hold(%s)) is False`, (latex) =>
      expect(check(predicate, latex)).toBe('"False"')
    );
  });
}

cases(
  'IsCollected',
  [
    'a^2+2ab+b^2',
    '(a+b)^2',
    '5x+y',
    '-\\frac{3}{4}x+1',
    '\\sqrt2 x+x',
    'x^n+x^m',
    '2(x+1)+x',
    '\\sqrt{x\\cdot x+1}',
    '(x^1+1)^{\\frac12}',
    'f(x+x)',
    '0',
    '2\\cdot\\frac{1}{x}',
  ],
  [
    '1.5x+2.5x',
    '2\\cdot 3x',
    '-(-(x+1))+x',
    '2x+3x',
    'a^2+ab+ba+b^2',
    'x+y+x',
    '\\frac{3x}{2}+\\frac{x}{2}',
    '\\pi x+2\\pi x',
    'x\\cdot x',
    'x^2\\cdot x',
    'x^1+1',
    '1x+2',
    'x+0',
    '\\frac{x}{1}',
    '(x+x)^2',
  ]
);

cases(
  'IsExpanded',
  ['a^2+2ab+b^2', 'x^2-1', '\\frac{1}{2}x+\\frac12', '\\frac{1}{x+1}', '6x+4'],
  [
    '(a+b)^2',
    '2(x+1)',
    '-(x+1)',
    'x-(y+1)',
    '2x-(y-3)',
    '(x-1)(x+1)',
    '\\frac{x+1}{2}',
    '\\frac{1}{(x+1)^2}',
    'a^2+ab+ba+b^2',
  ]
);

cases(
  'IsFactored',
  [
    '(x-1)(x+1)',
    '-(x-1)(x+1)',
    '2(3x+2)',
    'x^2+1',
    '(x+1)^2',
    '(x+y)^2(x-y)',
    'xy(x+y)',
    'x(x+1)',
    '(x+y+1)(x+y+2)',
    'x(x+\\frac12)',
    '(\\sin x-1)(\\sin x+1)',
    '\\frac{x-1}{(x+1)^2}',
    '(x+1)^n',
    'e^x(x+1)',
    '2^x(x+1)',
    '\\sqrt{x^2-1}(x+1)',
    '12',
  ],
  [
    'x^2-1',
    'a^2+2ab+b^2',
    '6x+4',
    '(2x+2)(x-1)',
    '(x+1)(x+1)',
    '(x+1)(-x-1)',
    '(\\sin x+1)(-\\sin x-1)',
    'x\\cdot x',
    '(x^2-1)^n',
    '\\frac{(x-1)(x+1)}{x-1}',
  ]
);

cases(
  'IsLowestTerms',
  ['\\frac12', '\\frac{x}{2}', '\\frac{1}{-2}', '\\frac{x^2-1}{x-1}', '1.5'],
  [
    '\\frac{2}{4}',
    '-\\frac{6}{4}x',
    '\\frac{2x}{4}',
    '\\frac{2x+4}{6}',
    '\\sqrt{\\frac{2}{4}}',
    '\\sin(\\frac{2}{4}x)',
    '3^2/9',
    '3^{65}/9',
  ]
);

describe('THE OPERAND OF A WRITTEN-FORM PREDICATE', () => {
  test('a held operand is read as written on the box, parse and function routes', () => {
    expect(
      ce.box(['IsLowestTerms', ['Hold', ['Divide', 2, 4]]]).evaluate().json
    ).toBe('False');
    expect(
      ce
        .parse(
          '\\operatorname{IsLowestTerms}(\\operatorname{Hold}(\\frac{2}{4}))'
        )
        .evaluate().json
    ).toBe('False');
    expect(
      ce
        .function('IsLowestTerms', [ce.box(['Hold', ['Divide', 2, 4]])])
        .evaluate().json
    ).toBe('False');
  });

  test('an operand that is not held is read in its canonical form', () => {
    // The canonical form of `2/4` is `1/2`.
    expect(
      ce.parse('\\operatorname{IsLowestTerms}(\\frac{2}{4})').evaluate().json
    ).toBe('True');
    expect(
      ce.function('IsLowestTerms', [ce.parse('\\frac{2}{4}')]).evaluate().json
    ).toBe('True');
    // The canonical `√2` is a number literal, and not a coefficient.
    expect(
      ce.parse('\\operatorname{IsCollected}(\\sqrt2 x+x)').evaluate().json
    ).toBe('True');
    // The canonical form keeps the power of a sum.
    expect(
      ce.parse('\\operatorname{IsExpanded}((a+b)^2)').evaluate().json
    ).toBe('False');
  });

  test('a symbol with a value is read as a variable', () => {
    const engine = new ComputeEngine();
    engine.assign('x', 2);
    const written = engine.parse('x^2-1', { form: 'raw' }).json;
    expect(engine.box(['IsFactored', ['Hold', written]]).evaluate().json).toBe(
      'False'
    );
    expect(engine.box(['IsExpanded', ['Hold', written]]).evaluate().json).toBe(
      'True'
    );
  });

  test('the type of a predicate is boolean', () => {
    expect(
      ce.box(['IsFactored', ['Hold', ['Add', 'x', 1]]]).type.toString()
    ).toBe('boolean');
  });

  test('an invalid held operand stays an error', () => {
    const result = ce
      .box(['IsExpanded', ['Hold', ['Add', 'x', ['Error', "'missing'"]]]])
      .evaluate();
    expect(result.isValid).toBe(false);
  });
});
