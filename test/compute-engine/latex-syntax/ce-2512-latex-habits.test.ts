/**
 * CE-2512: common LaTeX notations from a survey of typesetting habits are
 * read with their usual meaning, and the forms that the engine writes read
 * back as the same expression.
 */
import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();
const json = (latex: string) => ce.parse(latex).json;
const written = (latex: string) => ce.parse(latex).latex;
const roundTrips = (latex: string) =>
  expect(json(written(latex))).toEqual(json(latex));

describe('CE-2512 READINGS', () => {
  test('A^* is the conjugate transpose, as A^\\ast is', () => {
    for (const s of ['A^*', 'A^{*}', 'z^{*}'])
      expect(json(s)).toEqual(['ConjugateTranspose', s[0]]);
    expect(json('\\mathbb{Z}^*')).toEqual(['Superstar', 'Integers']);
    expect(written('\\mathbb{Z}^*')).toBe('\\mathbb{Z}^*');
    expect(json('\\N^*')).toBe('PositiveIntegers');
    // A set expression keeps the modifier of a set.
    expect(json('(\\mathbb{Z}/n\\mathbb{Z})^*')).toEqual([
      'Superstar',
      ['QuotientRing', 'Integers', 'n'],
    ]);
    roundTrips('(\\mathbb{Z}/n\\mathbb{Z})^*');
    expect(json('((\\mathbb{Z}))^*')).toEqual(['Superstar', 'Integers']);
    expect(json('(\\mathbb{R}_{\\geq0})^*')).toEqual([
      'Superstar',
      'NonNegativeNumbers',
    ]);
    expect(json('\\mathbb{F}_q^*')).toEqual(['Superstar', 'F_doublestruck_q']);
    roundTrips('\\mathbb{F}_q^*');
    // A Superstar of another operand is written as a call, which reads back.
    const star = ce.box(['Superstar', 'x']);
    expect(ce.parse(star.latex).json).toEqual(['Superstar', 'x']);
  });

  test('an upright T superscript is the transpose', () => {
    for (const s of [
      'A^{\\mathsf{T}}',
      'A^{\\mathrm{T}}',
      'A^\\mathsf{T}',
      'A^\\mathrm{T}',
    ])
      expect([s, json(s)]).toEqual([s, ['Transpose', 'A']]);
    // A quantity in tesla is not affected.
    expect(json('5\\,\\mathrm{T}')).toEqual(['Quantity', 5, 'T']);
  });

  test('a spacing command ends the variable of a quantifier', () => {
    const forAll = ['ForAll', 'x', ['Predicate', 'P', 'x']];
    expect(json('\\forall x\\; P(x)')).toEqual(forAll);
    expect(json('\\forall x \\quad P(x)')).toEqual(forAll);
    expect(json('\\exists x\\; P(x)')).toEqual([
      'Exists',
      'x',
      ['Predicate', 'P', 'x'],
    ]);
    expect(json('\\forall x\\; \\neg P(x)')).toEqual(
      json('\\forall x, \\neg P(x)')
    );
    // Before an operator of a condition, a space is only a space.
    const inS = ['ForAll', ['Element', 'x', 'S'], ['Predicate', 'P', 'x']];
    expect(json('\\forall x\\, \\in S, P(x)')).toEqual(inS);
    expect(json('\\forall x\\,\\in\\, S, P(x)')).toEqual(inS);
    expect(json('\\forall x\\,∈ S, P(x)')).toEqual(inS);
    // A space inside a condition is not a separator.
    expect(json('\\forall x \\in A \\cup\\, B, P(x)')).toEqual(
      json('\\forall x \\in A \\cup B, P(x)')
    );
    expect(json('\\forall x \\ge 2\\,\\pi, P(x)')).toEqual(
      json('\\forall x \\ge 2\\pi, P(x)')
    );
    expect(json('\\forall x > 1\\,000, P(x)')).toEqual(
      json('\\forall x > 1000, P(x)')
    );
  });

  test('a bare bar in a set is the set-builder separator', () => {
    for (const [bar, mid] of [
      [
        '\\{x \\in \\mathbb{R} | x > 0\\}',
        '\\{x \\in \\mathbb{R} \\mid x > 0\\}',
      ],
      ['\\{a, b | c\\}', '\\{a, b \\mid c\\}'],
      ['\\{x | x > 0, x < 5\\}', '\\{x \\mid x > 0, x < 5\\}'],
    ])
      expect([bar, json(bar)]).toEqual([bar, json(mid)]);
  });

  test('\\norm{x} is a norm, as \\|x\\| is', () => {
    expect(json('\\norm{x}')).toEqual(json('\\|x\\|'));
    expect(json('\\norm{x}')).toEqual(['Norm', 'x']);
  });

  test('\\Pr is a function', () => {
    expect(json('\\Pr(A)')).toEqual(['Pr', 'A']);
    expect(json('\\operatorname{Pr}(A)')).toEqual(['Pr', 'A']);
    expect(written('\\Pr(A)')).toBe('\\Pr(A)');
  });

  test('the other spellings of a proper subset and superset', () => {
    for (const s of ['\\subsetneqq', '\\varsubsetneq', '\\varsubsetneqq'])
      expect(json(`A ${s} B`)).toEqual(['Subset', 'A', 'B']);
    for (const s of ['\\supsetneqq', '\\varsupsetneq', '\\varsupsetneqq'])
      expect(json(`A ${s} B`)).toEqual(['Superset', 'A', 'B']);
  });

  test('a trailing comma is punctuation, as a period is', () => {
    expect(json('a^2+b^2=c^2,')).toEqual(json('a^2+b^2=c^2'));
    expect(json('x,')).toBe('x');
    expect(json('x,.')).toBe('x');
    expect(json('(x,)')).toEqual(['Tuple', 'x']);
    expect(json('1,2,')).toEqual(['Tuple', 1, 2]);
  });
});

describe('CE-2512 WRITTEN FORMS', () => {
  test('BigO is written with \\mathcal{O}', () => {
    expect(written('\\mathcal{O}(n)')).toBe('\\mathcal{O}\\left(n\\right)');
    roundTrips('\\mathcal{O}(n)');
  });

  test('a norm of order 2 keeps its subscript', () => {
    expect(written('\\|x\\|_2')).toBe('\\left\\Vert x\\right\\Vert_2');
    roundTrips('\\|x\\|_2');
    roundTrips('\\|x\\|');
  });

  test('a derivative of an expression of several variables uses \\partial', () => {
    expect(written('\\frac{\\partial}{\\partial x} f(x,y)')).toBe(
      '\\frac{\\partial f(x, y)}{\\partial x}'
    );
    roundTrips('\\frac{\\partial}{\\partial x} f(x,y)');
    roundTrips('\\frac{\\partial}{\\partial x} (x^2 y)');
    // One variable, or a dependent variable alone, keeps the upright d.
    expect(written('\\frac{d}{dx} x^2')).toBe(
      '\\frac{\\mathrm{d}x^2}{\\mathrm{d}x}'
    );
    expect(written('\\frac{d}{dx} \\sin(\\pi x)')).toBe(
      '\\frac{\\mathrm{d}\\sin(\\pi x)}{\\mathrm{d}x}'
    );
    // A bound variable is not another variable.
    expect(
      ce.box(['D', ['Integrate', ['g', 't'], 't'], 'x'], { canonical: false })
        .latex
    ).toBe('\\frac{\\mathrm{d}\\int\\!g(t)\\, \\mathrm{d}t}{\\mathrm{d}x}');
    expect(written('\\frac{dy}{dx}')).toBe(
      '\\frac{\\mathrm{d}y}{\\mathrm{d}x}'
    );
  });
});
