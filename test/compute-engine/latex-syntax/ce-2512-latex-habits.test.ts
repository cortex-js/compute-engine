/**
 * CE-2512: common LaTeX notations from a survey of typesetting habits are
 * read with their usual meaning, and the forms that the engine writes read
 * back as the same expression.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { LatexSyntax } from '../../../src/latex-syntax';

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

describe('CE-2512 GROUP B', () => {
  test('\\bar is the mean over a list, else the conjugate', () => {
    expect(json('\\bar{z}')).toEqual(['Conjugate', 'z']);
    expect(json('\\bar z')).toEqual(['Conjugate', 'z']);
    expect(json('\\bar{[1, 2, 3]}')).toEqual(['Mean', ['List', 1, 2, 3]]);
    const engine = new ComputeEngine();
    engine.declare('x', 'list<real>');
    engine.declare('v', 'vector');
    engine.declare('r', 'real');
    engine.declare('A', 'set<real>');
    expect(engine.parse('\\bar{x}').json).toEqual(['Mean', 'x']);
    expect(engine.parse('\\bar v').json).toEqual(['Mean', 'v']);
    expect(engine.parse('\\bar{r}').json).toEqual(['Conjugate', 'r']);
    // Over a set, \bar reads as \overline does.
    expect(engine.parse('\\bar{A}').json).toEqual(['Complement', 'A']);
  });

  test('an applied \\mathbb{P} is a function; a bare one is the primes', () => {
    expect(json('\\mathbb{P}(A)')).toEqual(['P_doublestruck', 'A']);
    expect(json('\\mathbb{P}\\left(A\\right)')).toEqual([
      'P_doublestruck',
      'A',
    ]);
    roundTrips('\\mathbb{P}(A)');
    expect(json('\\mathbb{P}')).toBe('Primes');
    expect(json('\\mathbb{P}^2')).toEqual(['VectorSpace', 'Primes', 2]);
    expect(json('7 \\in \\mathbb{P}')).toEqual(['Element', 7, 'Primes']);
  });

  test('\\mathbb{E}[X] is an application, as \\mathbb{E}(X) is', () => {
    expect(json('\\mathbb{E}[X]')).toEqual(['E_doublestruck', 'X']);
    expect(json('\\mathbb{E}\\left[X\\right]')).toEqual([
      'E_doublestruck',
      'X',
    ]);
    expect(json('\\mathbb{E}[X]')).toEqual(json('\\mathbb{E}(X)'));
    roundTrips('\\mathbb{E}[X^2]');
    // A declared list keeps the index reading.
    const engine = new ComputeEngine();
    engine.declare('E_doublestruck', 'list<real>');
    expect(engine.parse('\\mathbb{E}[2]').json).toEqual([
      'At',
      'E_doublestruck',
      2,
    ]);
    // A function declaration, or one inferred by an earlier parse, keeps the
    // application.
    const inferred = new ComputeEngine();
    expect(inferred.parse('\\mathbb{E}[X]').json).toEqual([
      'E_doublestruck',
      'X',
    ]);
    expect(inferred.parse('\\mathbb{E}[X]').json).toEqual([
      'E_doublestruck',
      'X',
    ]);
    const declared = new ComputeEngine();
    declared.declare('E_doublestruck', 'function');
    expect(declared.parse('\\mathbb{E}[X]').json).toEqual([
      'E_doublestruck',
      'X',
    ]);
  });

  test('A^c and \\overline{A} are the complement of a set', () => {
    const engine = new ComputeEngine();
    engine.declare('A', 'set<real>');
    engine.declare('B', 'set<real>');
    for (const s of ['A^{c}', 'A^c', '\\overline{A}'])
      expect(engine.parse(s).json).toEqual(['Complement', 'A']);
    expect(engine.parse('(A \\cup B)^c').json).toEqual([
      'Complement',
      ['Union', 'A', 'B'],
    ]);
    expect(engine.parse('\\overline{A \\cup B}').json).toEqual([
      'Complement',
      ['Union', 'A', 'B'],
    ]);
    // The complement of a compound set is written with parentheses.
    expect(engine.parse('\\overline{A \\cup B}').latex).toBe(
      '(A\\cup B)^\\complement'
    );
    expect(engine.parse('(A\\cup B)^\\complement').json).toEqual([
      'Complement',
      ['Union', 'A', 'B'],
    ]);
    expect(json('\\mathbb{Q}^c')).toEqual(['Complement', 'RationalNumbers']);
    expect(json('\\{1, 2\\}^c')).toEqual(['Complement', ['Set', 1, 2]]);
    // Not a set: as before.
    expect(json('A^{c}')).toEqual(['Power', 'A', 'c']);
    expect(json('\\overline{A}')).toEqual(['Conjugate', 'A']);
    expect(json('x^c')).toEqual(['Power', 'x', 'c']);
    // A braced number set keeps the conjugate reading: `\overline\R` is the
    // closure, `ExtendedRealNumbers`.
    expect(json('\\overline{\\mathbb{R}}')).toEqual([
      'Conjugate',
      'RealNumbers',
    ]);
  });

  test('the complement of a complement is fenced', () => {
    const engine = new ComputeEngine();
    engine.declare('A', 'set<real>');
    const expr = engine.box(['Complement', ['Complement', 'A']]);
    expect(expr.latex).toBe('(A^\\complement)^\\complement');
    expect(engine.parse(expr.latex).json).toEqual([
      'Complement',
      ['Complement', 'A'],
    ]);
  });

  test('the parse option bareLogBase sets the base of a bare \\log', () => {
    expect(json('\\log x')).toEqual(['Log', 'x']);
    const ln = (latex: string) => ce.parse(latex, { bareLogBase: 'e' }).json;
    expect(ln('\\log x')).toEqual(['Ln', 'x']);
    expect(ln('\\log(x)')).toEqual(['Ln', 'x']);
    expect(ln('\\log')).toBe('Ln');
    expect(ln('\\log^{-1} x')).toEqual(['Power', 'ExponentialE', 'x']);
    // A subscript gives the base.
    expect(ln('\\log_2 x')).toEqual(['Log', 'x', 2]);
    expect(ln('\\log_{10} x')).toEqual(['Log', 'x']);
    expect(ce.parse('\\log x', { bareLogBase: 10 }).json).toEqual(['Log', 'x']);
    expect(new LatexSyntax({ bareLogBase: 'e' }).parse('\\log x')).toEqual([
      'Ln',
      'x',
    ]);
  });

  test('\\text{word}( is a function application, as \\operatorname{word}( is', () => {
    for (const s of ['\\text{Var}(X)', '\\text{Var}\\left(X\\right)'])
      expect(json(s)).toEqual(json('\\operatorname{Var}(X)'));
    expect(json('\\text{Var}(X)')).toEqual(['Var', 'X']);
    expect(json('\\text{Cov}(X, Y)')).toEqual(['Cov', 'X', 'Y']);
    roundTrips('\\text{Var}(X)');
    // For a declared function, the raw forms are the same as well.
    const declared = new ComputeEngine();
    declared.declare('Foo', 'function');
    const raw = (s: string) => declared.parse(s, { form: 'raw' }).json;
    expect(raw('\\text{Foo}(x)')).toEqual(['Foo', 'x']);
    expect(raw('\\text{Foo}(x)')).toEqual(raw('\\operatorname{Foo}(x)'));
    // The parser's function path reads both spellings: the raw forms, the
    // reading of a half-open interval, the application policy and the
    // diagnostics are the same.
    const rawForm = (s: string, opts = {}) =>
      ce.parse(s, { form: 'raw', ...opts }).json;
    expect(rawForm('\\text{Var}(X)')).toEqual(
      rawForm('\\operatorname{Var}(X)')
    );
    expect(rawForm('\\text{Domain}(0,1]')).toEqual(
      rawForm('\\operatorname{Domain}(0,1]')
    );
    expect(json('\\text{Domain}(0,1]')).toEqual(
      json('\\operatorname{Domain}(0,1]')
    );
    const multiply = { resolveApplication: () => 'multiply' as const };
    expect(rawForm('\\text{Foo}(2)', multiply)).toEqual(
      rawForm('\\operatorname{Foo}(2)', multiply)
    );
    expect(ce.parse('\\text{Foo}(2)', multiply).json).toEqual(
      ce.parse('\\operatorname{Foo}(2)', multiply).json
    );
    const undeclared = (s: string) =>
      (ce.parse(s, { diagnostics: true }).parseDiagnostics ?? [])
        .filter((d) => d.code === 'undeclared-symbol')
        .map((d) => d.detail?.name);
    expect(undeclared('\\text{Foo}(2)')).toEqual(['Foo']);
    expect(undeclared('\\text{Foo}(2)')).toEqual(
      undeclared('\\operatorname{Foo}(2)')
    );
    // The tokenizer reads a space, `\\ ` and `~` as one space token: any space
    // before the parenthesis keeps the text reading.
    expect(json('\\text{Var} (X)')).toEqual(['Text', "'Var'", 'X']);
    // A word that the symbol scanner reads as another name, or a number name,
    // keeps the text reading.
    for (const s of [
      '\\text{F{oo}}(x)',
      '\\text{F{o}o}(x)',
      '\\text{F{}oo}(x)',
    ])
      expect(json(s)).toEqual(['Text', "'Foo'", 'x']);
    expect(json('\\text{Infinity}(x)')).toEqual(['Text', "'Infinity'", 'x']);
    // With no engine, there is no library to tell `If` from a user function:
    // every word keeps the text reading.
    const standalone = new LatexSyntax();
    expect(standalone.parse('\\text{If}(x>0)')).toEqual([
      'InvisibleOperator',
      "'If'",
      ['Delimiter', ['Greater', 'x', { num: '0' }]],
    ]);
    expect(standalone.parse('\\text{Var}(X)')).toEqual([
      'InvisibleOperator',
      "'Var'",
      ['Delimiter', 'X'],
    ]);
    // A word that names a library operator stays text.
    expect(json('\\text{If}(x>0)')).toEqual(['Text', "'If'", ['Less', 0, 'x']]);
    expect(json('\\text{Hold}(x)')).toEqual(['Text', "'Hold'", 'x']);
    // A written space before the parenthesis keeps the text reading.
    expect(json('\\text{Speed}\\ (\\mathrm{m/s})')).toEqual([
      'Text',
      "'Speed'",
      ['Divide', 'm', 's'],
    ]);
    expect(json('\\text{Area}~(\\mathrm{m}^2)')).toEqual([
      'Text',
      "'Area'",
      ['Power', 'm', 2],
    ]);
    // Text followed by a parenthesis is written with a thin space, and reads
    // back as text.
    const text = ce.box(['Text', "'Set'", ['Tuple', 1, 2]]);
    expect(text.latex).toBe('\\text{Set}\\,(1,2)');
    expect(json(text.latex)).toEqual(['Text', "'Set'", ['Tuple', 1, 2]]);
    roundTrips('\\text{Area}\\,(x,y)');
    // A lowercase word is prose and stays text.
    expect(json('f(x) = 2 \\text{when}(x>0)')).toEqual([
      'Equal',
      ['f', 'x'],
      ['Text', 2, "'when'", ['Less', 0, 'x']],
    ]);
    // Text that is not followed by a parenthesis stays text.
    expect(json('\\text{Var}X')).toEqual(['Text', "'Var'", 'X']);
    // A keyword, a name with a reading of its own, and a word with a space
    // keep the text reading.
    expect(json('\\text{if}(x)')).toEqual(['Text', "'if'", 'x']);
    expect(json('\\text{var}(X)')).toEqual(['Text', "'var'", 'X']);
    expect(json('\\text{sin}(x)')).toEqual(['Text', "'sin'", 'x']);
    expect(json('\\text{a b}(x)')).toEqual(['Text', "'a b'", 'x']);
    expect(json('\\text{hello}\\left\\{a>0\\right\\}')).toEqual([
      'If',
      ['Less', 0, 'a'],
      "'hello'",
    ]);
  });

  test('\\mathbf{u} \\cdot \\mathbf{v} is Dot for two declared vectors', () => {
    expect(json('\\mathbf{u} \\cdot \\mathbf{v}')).toEqual([
      'Multiply',
      'u_bold',
      'v_bold',
    ]);
    const engine = new ComputeEngine();
    engine.declare('u_bold', 'vector');
    engine.declare('v_bold', 'vector');
    engine.declare('U', 'list<real>');
    engine.declare('V', 'list<real>');
    const dot = engine.parse('\\mathbf{u} \\cdot \\mathbf{v}');
    expect(dot.json).toEqual(['Dot', 'u_bold', 'v_bold']);
    expect(engine.parse(dot.latex).json).toEqual(['Dot', 'u_bold', 'v_bold']);
    // A juxtaposition is a product; two lists that are not bold multiply
    // element by element.
    expect(engine.parse('\\mathbf{u}\\mathbf{v}').json).toEqual([
      'Multiply',
      'u_bold',
      'v_bold',
    ]);
    expect(engine.parse('U \\cdot V').json).toEqual(['Multiply', 'U', 'V']);
  });
});
