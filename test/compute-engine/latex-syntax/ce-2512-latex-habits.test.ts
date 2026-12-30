/**
 * CE-2512: common LaTeX notations from a survey of typesetting habits are
 * read with their usual meaning, and the forms that the engine writes read
 * back as the same expression.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { LatexSyntax } from '../../../src/latex-syntax';
import { _Parser } from '../../../src/compute-engine/latex-syntax/parse';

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

  // CE-2516
  test('a spacing command ends the condition of a quantifier', () => {
    const same = (spaced: string, comma: string) =>
      expect([spaced, json(spaced)]).toEqual([spaced, json(comma)]);
    same('\\forall x > 0\\; P(x)', '\\forall x > 0, P(x)');
    same('\\forall x \\in S\\; P(x)', '\\forall x \\in S, P(x)');
    same('\\forall x \\in S\\quad P(x)', '\\forall x \\in S, P(x)');
    same('\\forall x \\in S\\, P(x)', '\\forall x \\in S, P(x)');
    same('\\exists! x \\in S\\; P(x)', '\\exists! x \\in S, P(x)');
    same('\\lnot\\forall x > 0\\; P(x)', '\\lnot\\forall x > 0, P(x)');
    same('\\exists x \\in \\R\\; x^2 = 2', '\\exists x \\in \\R, x^2 = 2');
    same('\\forall n \\in \\N\\; n! > 0', '\\forall n \\in \\N, n! > 0');
    same('\\forall x \\in \\R^+\\; P(x)', '\\forall x \\in \\R^+, P(x)');
    same('\\forall x > 0\\; \\neg P(x)', '\\forall x > 0, \\neg P(x)');
    same('\\forall x > 0\\; \\sin x < x', '\\forall x > 0, \\sin x < x');
    expect(
      json('\\forall \\epsilon > 0\\; \\exists \\delta > 0\\; |x| < \\delta')
    ).toEqual([
      'ForAll',
      ['Less', 0, 'epsilon'],
      ['Exists', ['Less', 0, 'delta'], ['Less', ['Abs', 'x'], 'delta']],
    ]);
    same(
      '\\forall x > 0\\; \\exists y > 0, x < y',
      '\\forall x > 0, \\exists y > 0, x < y'
    );
    // The body ends where the body after a comma ends.
    same(
      '\\forall x > 0\\; P(x) \\implies Q',
      '\\forall x > 0, P(x) \\implies Q'
    );
    same(
      '\\forall x > 0\\; P(x) \\land (\\exists y > 0, Q(y))',
      '\\forall x > 0, P(x) \\land (\\exists y > 0, Q(y))'
    );
    same(
      '\\forall x \\in S\\; P(x) \\implies (\\forall y, Q(y))',
      '\\forall x \\in S, P(x) \\implies (\\forall y, Q(y))'
    );
    // A comma after the spaces ends the condition: the spaces are in it.
    expect(json('\\forall x > 2\\,y > 0, P(x)')).toEqual([
      'ForAll',
      ['Less', 0, ['Multiply', 2, 'y'], 'x'],
      ['Predicate', 'P', 'x'],
    ]);
    // A space of `\;` or wider is not a space of the condition.
    same(
      '\\forall x \\in S\\; x > 0 \\quad (x \\in T)',
      '\\forall x \\in S, x > 0 \\quad (x \\in T)'
    );
    same('\\forall x > 0\\; x \\quad y > 0', '\\forall x > 0, x \\quad y > 0');
    // Before a comma of an enclosing list, `\;` is the separator.
    same('f(\\forall x > 0\\; P(x), y)', 'f(\\forall x > 0, P(x), y)');
    // A space before an operator of the condition is a space.
    same('\\forall x\\;\\in S\\quad P(x)', '\\forall x \\in S, P(x)');
    same(
      '\\forall x \\in \\lbrace 0,1\\rbrace\\; P(x)',
      '\\forall x \\in \\lbrace 0,1\\rbrace, P(x)'
    );
    // A `\text` in a group does not prevent the split.
    same(
      '\\forall x \\in \\{n \\mid n \\text{ odd}\\}\\; P(x)',
      '\\forall x \\in \\{n \\mid n \\text{ odd}\\}, P(x)'
    );
    // A space inside the condition is not the separator.
    same('\\forall x \\ge 2\\,\\pi\\; P(x)', '\\forall x \\ge 2\\pi, P(x)');
    same('\\forall x \\in A\\,B\\; P(x)', '\\forall x \\in A B, P(x)');
    same('\\forall x > 1\\,000\\; P(x)', '\\forall x > 1000, P(x)');
    same('\\forall x \\in S\\; |x\\,y| < 1', '\\forall x \\in S, |x y| < 1');
    // A value after the space is not a body: the space stays in the condition.
    expect(json('\\forall x \\ge 2\\,\\pi')).toEqual([
      'ForAll',
      ['LessEqual', ['Multiply', 2, 'Pi'], 'x'],
      'True',
    ]);
    expect(json('\\forall x \\in A\\,B')).toEqual([
      'ForAll',
      ['Element', 'x', ['Multiply', 'A', 'B']],
      'True',
    ]);
    // The wider space is the separator, also before a relation.
    same(
      '\\forall x \\ge 2\\,\\pi\\; \\sin x \\le 1',
      '\\forall x \\ge 2\\pi, \\sin x \\le 1'
    );
    same('\\forall x > 1\\,000\\; f(x) > 0', '\\forall x > 1000, f(x) > 0');
    same('\\forall x \\in A\\,B\\; x > 0', '\\forall x \\in A B, x > 0');
    same('\\forall x > 0\\; x\\,y > 0', '\\forall x > 0, x y > 0');
    // A spaced quantifier in a group reads its own body.
    same(
      '\\forall x \\in \\{y \\mid \\forall z > 0\\; z > y\\}, P(x)',
      '\\forall x \\in \\{y \\mid \\forall z > 0, z > y\\}, P(x)'
    );
    same(
      '\\forall a > 0\\; (\\forall b > 0\\; P(b))',
      '\\forall a > 0, (\\forall b > 0, P(b))'
    );
  });

  // CE-2516: each spacing run is a candidate separator, and a candidate
  // reads the rest of the input. The count of `parseExpression()` calls tells
  // polynomial growth from exponential growth without a wall-clock bound.
  test.each([
    [
      'spaced \\forall',
      (n: number) =>
        Array.from({ length: n }, (_, i) => `\\forall a_{${i}} > 0\\; `).join(
          ''
        ) + 'P(x) + (z > 0)',
    ],
    [
      'spaced \\forall with a value after each space',
      (n: number) =>
        Array.from(
          { length: n },
          (_, i) => `\\forall a_{${i}} > 0\\; y\\; `
        ).join('') + 'P)',
    ],
    [
      'spaced \\text{for all}',
      (n: number) =>
        Array.from(
          { length: n },
          (_, i) => `x_{${i}} \\text{ for all } y_{${i}} > 0`
        ).join(' \\; ') + ' + (z > 0)',
    ],
    [
      'spaced \\forall nested in a set',
      (n: number) => {
        let s = 'P';
        for (let i = n - 1; i >= 0; i--)
          s = `\\forall x_{${i}} \\in \\{y \\mid ${s}\\}\\; Q`;
        return s;
      },
    ],
    [
      'spaced \\forall nested in parentheses',
      (n: number) => {
        let s = 'P(x)';
        for (let i = n - 1; i >= 0; i--) s = `\\forall a_{${i}} > 0\\; (${s})`;
        return s;
      },
    ],
    [
      'spaced \\forall nested in a call',
      (n: number) => {
        let s = 'x';
        for (let i = n - 1; i >= 0; i--) s = `\\forall a_{${i}} > 0\\; f(${s})`;
        return s;
      },
    ],
    [
      'spaced \\forall nested in a call with two arguments',
      (n: number) => {
        let s = 'P(x)';
        for (let i = n - 1; i >= 0; i--)
          s = `f(\\forall a_{${i}} > 0\\; ${s}, y)`;
        return s;
      },
    ],
  ])(
    'a chain of `%s` clauses parses in polynomial time',
    (_, chain: (n: number) => string) => {
      const parses = (n: number): number => {
        const spy = jest.spyOn(_Parser.prototype, 'parseExpression');
        try {
          ce.parse(chain(n), { form: 'raw' });
          return spy.mock.calls.length;
        } finally {
          spy.mockRestore();
        }
      };
      // Twice the clauses, at most 2^3 = 8 times the parses: a cubic passes,
      // and an exponential of base 1.3 or more fails.
      expect(parses(16)).toBeLessThan(8 * parses(8));
    }
  );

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
    ).toBe(
      '\\frac{\\mathrm{d}\\int\\!g(t)\\, \\differentialD t}{\\mathrm{d}x}'
    );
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

  test('the serialize option bareLogBase writes a log that reads back (CE-2532)', () => {
    const natural = { bareLogBase: 'e' } as const;
    for (const [expr, latex] of [
      [['Log', 'x'], '\\log_{10}(x)'],
      [['Ln', 'x'], '\\ln(x)'],
      [['Log', 'x', 2], '\\log_{2}(x)'],
      ['Log', '\\operatorname{Log}'],
    ] as const) {
      const boxed = ce.box(expr);
      expect(boxed.toLatex(natural)).toBe(latex);
      expect(ce.parse(latex, natural).json).toEqual(boxed.json);
    }
    // The default is unchanged.
    expect(ce.box(['Log', 'x']).latex).toBe('\\log(x)');
    // A standalone `LatexSyntax` uses its option for both.
    const syntax = new LatexSyntax(natural);
    expect(syntax.parse(syntax.serialize(['Log', 'x']))).toEqual(['Log', 'x']);
    expect(syntax.parse(syntax.serialize(['Ln', 'x']))).toEqual(['Ln', 'x']);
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

describe('CE-2512 GROUP C', () => {
  // The LaTeX of `expr` with the serialization options `opts`, and a check
  // that it reads back as the same canonical expression.
  const writes = (
    expr: Parameters<typeof ce.box>[0],
    opts: Parameters<ReturnType<typeof ce.box>['toLatex']>[0] = {}
  ) => {
    const boxed = ce.box(expr);
    const latex = boxed.toLatex(opts);
    expect(ce.parse(latex).json).toEqual(boxed.json);
    return latex;
  };

  test('C1: the exponential is written e^{…}, not \\exp(…)', () => {
    expect(writes(['Exp', ['Multiply', 2, 'x']])).toBe('\\exponentialE^{2x}');
    expect(writes(['Exp', ['Multiply', 'ImaginaryUnit', 'theta']])).toBe(
      '\\exponentialE^{\\imaginaryI\\theta}'
    );
    expect(writes(['Exp', 'x'])).toBe('\\exponentialE^{x}');
    // The base follows the `exponentialE` option.
    expect(writes(['Exp', ['Multiply', 2, 'x']], { exponentialE: 'e' })).toBe(
      'e^{2x}'
    );
    roundTrips('\\exp(x+1)^2');
  });

  test('C2: a library function without notation is an operator name', () => {
    expect(writes(['Variance', 'X'])).toBe('\\operatorname{Variance}(X)');
    expect(writes(['Mean', 'X'])).toBe('\\operatorname{mean}(X)');
    expect(writes(['Ceil', 'x', 2])).toBe('\\operatorname{ceil}(x, 2)');
    // The same mechanism writes a function of the user with a long name.
    expect(writes(['speed', 'x'])).toBe('\\operatorname{speed}(x)');
    expect(writes(['f', 'x'])).toBe('f(x)');
    // `\operatorname{mod}` and `\operatorname{var}` read as `Mod` and
    // `Variance`, and `\operatorname{f}` as `f`: these keep `\mathrm`.
    expect(writes(['mod', 'a', 'b'])).toBe('\\mathrm{mod}(a, b)');
    expect(writes(['var', 'x'])).toBe('\\mathrm{var}(x)');
    expect(writes(['f_upright', 'x'])).toBe('\\mathrm{f}(x)');
  });

  test('C3: a word subscript is upright', () => {
    expect(writes('v_out')).toBe('v_{\\mathrm{out}}');
    expect(json('v_{\\text{out}}')).toBe('v_out');
    expect(json('v_{out}')).toBe('v_out');
    expect(writes('v_max')).toBe('v_{\\mathrm{max}}');
    expect(writes('v_bold_out')).toBe('\\boldsymbol{v}_{\\mathrm{out}}');
    // One or two letters, digits, or a name that is upright as a whole:
    // unchanged.
    expect(writes('v_i')).toBe('v_{i}');
    expect(writes('x_ij')).toBe('x_{ij}');
    expect(writes('v_in')).toBe('v_{in}');
    expect(writes('v_12')).toBe('v_{12}');
    expect(writes('speed_max')).toBe('\\mathrm{speed_{max}}');
    expect(writes('x_1_max')).toBe('{x_1}_{max}');
  });

  test('C4: an absolute value is written with \\left| \\right|', () => {
    expect(writes(['Abs', ['Negate', 'x']])).toBe('\\left|-x\\right|');
    expect(writes(['Abs', ['Add', ['Abs', 'x'], -1]])).toBe(
      '\\left|\\left|x\\right|-1\\right|'
    );
    expect(writes(['Count', ['Set', 1, 2]])).toBe(
      '\\left|\\lbrace1, 2\\rbrace\\right|'
    );
  });

  test('C5: a proper subset is written \\subsetneq', () => {
    expect(writes(['Subset', 'A', 'B'])).toBe('A\\subsetneq B');
    expect(writes(['Superset', 'A', 'B'])).toBe('A\\supsetneq B');
    expect(writes(['SubsetEqual', 'A', 'B'])).toBe('A\\subseteq B');
    expect(json('A\\subset B')).toEqual(['Subset', 'A', 'B']);
  });

  test('C6: an assignment is written \\coloneqq', () => {
    expect(writes(['Assign', 'x', 5])).toBe('x\\coloneqq5');
    expect(written('f(x) \\coloneq x^2')).toBe('f(x)\\coloneqq x^2');
    expect(written('x+1 \\text{ where } x \\coloneq 5')).toBe(
      'x+1\\text{ where }x\\coloneqq5'
    );
    // `\\coloneq` is still read, as the same expression.
    for (const s of ['x\\coloneq 5', 'f(x)\\coloneq x^2', 'x\\coloneq 1; x+1'])
      expect(json(s.replace('coloneq', 'coloneqq'))).toEqual(json(s));
  });

  test('C7: a bold symbol is written \\boldsymbol', () => {
    expect(writes('v_bold')).toBe('\\boldsymbol{v}');
    expect(writes('x_1_bold')).toBe('\\boldsymbol{x_1}');
    for (const s of ['\\mathbf{v}', '\\bm{v}', '\\boldsymbol{v}'])
      expect(json(s)).toBe('v_bold');
  });

  test('C8: the differential of an integral is \\differentialD', () => {
    expect(written('\\int \\sin x\\,dx')).toBe(
      '\\int\\!\\sin(x)\\, \\differentialD x'
    );
    roundTrips('\\int \\sin x\\,dx');
    roundTrips('\\int_0^1 \\sin x\\,dx');
    roundTrips('\\iint xy\\,dx\\,dy');
  });

  test('C9: the openIntervalStyle option', () => {
    const halfOpen = ['Interval', ['Open', 'a'], 'b'];
    const rightOpen = ['Interval', 'a', ['Open', 'b']];
    const open = ['Interval', ['Open', 'a'], ['Open', 'b']];
    // The default is unchanged.
    expect(writes(halfOpen)).toBe('\\lparen a, b\\rbrack');
    expect(writes(open)).toBe('\\rbrack a, b\\lbrack');
    expect(writes(['Element', 'x', open])).toBe('x\\in\\lparen a, b\\rparen');
    const reversed = { openIntervalStyle: 'reversed-brackets' } as const;
    // Only an open interval has reversed brackets: a half-open interval keeps
    // a parenthesis, which reads back whatever follows it.
    expect(writes(halfOpen, reversed)).toBe('\\lparen a, b\\rbrack');
    expect(writes(rightOpen, reversed)).toBe('\\lbrack a, b\\rparen');
    expect(writes(open, reversed)).toBe('\\rbrack a, b\\lbrack');
    expect(writes(['Element', 'x', open], reversed)).toBe(
      'x\\in\\rbrack a, b\\lbrack'
    );
    expect(writes(['Union', rightOpen, halfOpen], reversed)).toBe(
      '\\lbrack a, b\\rparen\\cup\\lparen a, b\\rbrack'
    );
    // Two open intervals in a row read as two intervals: `b\\lbrack\\cup\\rbrack`
    // is not an index of `b`.
    expect(writes(['Union', open, open], reversed)).toBe(
      '\\rbrack a, b\\lbrack\\cup\\rbrack a, b\\lbrack'
    );
    expect(
      writes(['And', ['Element', 'x', open], ['Element', 'y', open]], reversed)
    ).toBe('x\\in\\rbrack a, b\\lbrack\\land y\\in\\rbrack a, b\\lbrack');
    expect(json('v\\lbrack 2\\rbrack')).toEqual(['At', 'v', 2]);
    // Outside a reversed interval, a malformed index is still an index with
    // an error in it, and nested indexes parse in linear time.
    const engine = new ComputeEngine();
    engine.declare('v', 'list<integer>');
    engine.declare('A', 'matrix');
    const indexed = (latex: string) => engine.parse(latex).json;
    expect(indexed('y+v[\\frac{a}{}]+1')).toEqual([
      'Add',
      'y',
      ['At', 'v', ['Divide', 'a', ['Error', "'missing'"]]],
      1,
    ]);
    expect(indexed('A[1:]')).toEqual([
      'At',
      'A',
      ['Colon', 1, ['Error', "'missing'"]],
    ]);
    expect(indexed('v[x,]')).toEqual(['At', 'v', 'x', ['Error', "'missing'"]]);
    expect(indexed('v[\\cdot]')).toEqual([
      'At',
      'v',
      ['Error', "'unexpected-command'", ['LatexString', "'\\cdot'"]],
    ]);
    let deep = '\\frac{1}{}';
    for (let i = 0; i < 16; i++) deep = `v[${deep}]`;
    const start = performance.now();
    engine.parse(deep);
    expect(performance.now() - start).toBeLessThan(200);
    // Two half-open intervals in a row read as two intervals.
    const r = ['Interval', 0, ['Open', 1]];
    expect(writes(['Union', r, r])).toBe(
      '\\lbrack0, 1\\rparen\\cup\\lbrack0, 1\\rparen'
    );
    expect(writes(['List', r, r])).toBe(
      '\\bigl\\lbrack\\lbrack0, 1\\rparen, \\lbrack0, 1\\rparen\\bigr\\rbrack'
    );
    expect(writes(['And', ['Element', 'x', r], ['Element', 'y', r]])).toBe(
      'x\\in\\lbrack0, 1\\rparen\\land y\\in\\lbrack0, 1\\rparen'
    );
    // A list that holds an index still reads as a list.
    expect(json('\\lbrack a, v\\lbrack 2\\rbrack\\rbrack')).toEqual([
      'List',
      'a',
      ['At', 'v', 2],
    ]);
  });

  test('CE-2540: an index in a reversed interval declines only before an operator, at the level of the body', () => {
    const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
    const cdotError = [
      'Error',
      "'unexpected-command'",
      ['LatexString', "'\\cdot'"],
    ];
    // `\ldots` can start an expression: it is the index.
    expect(raw('\\rbrack 0, v[\\ldots]\\lbrack')).toEqual([
      'Interval',
      ['Open', 0],
      ['Open', ['At', 'v', 'ContinuationPlaceholder']],
    ]);
    expect(
      raw('\\rbrack 0, v[\\ldots]\\lbrack\\cup\\rbrack 1, 2\\lbrack')
    ).toEqual([
      'Union',
      [
        'Interval',
        ['Open', 0],
        ['Open', ['At', 'v', 'ContinuationPlaceholder']],
      ],
      ['Interval', ['Open', 1], ['Open', 2]],
    ]);
    // So can an opening bar.
    expect(raw('\\rbrack 0, v[|x|]\\lbrack')).toEqual([
      'Interval',
      ['Open', 0],
      ['Open', ['At', 'v', ['Abs', 'x']]],
    ]);
    // In a group or an enclosure nested in the body, the bracket cannot
    // close the interval, so a malformed index keeps its error locally.
    expect(raw('\\rbrack 0, x_{v[\\cdot]}\\lbrack')).toEqual([
      'Interval',
      ['Open', 0],
      ['Open', ['Subscript', 'x', ['At', 'v', cdotError]]],
    ]);
    expect(raw('\\rbrack 0, (v[\\cdot])\\lbrack')).toEqual([
      'Interval',
      ['Open', 0],
      ['Open', ['Delimiter', ['At', 'v', cdotError]]],
    ]);
    // Two intervals joined by an operator still read as two intervals.
    expect(raw(']a, b[\\cup]c, d[')).toEqual([
      'Union',
      ['Interval', ['Open', 'a'], ['Open', 'b']],
      ['Interval', ['Open', 'c'], ['Open', 'd']],
    ]);
    expect(raw('\\rbrack a, b\\lbrack\\cap\\rbrack c, d\\lbrack')).toEqual([
      'Intersection',
      ['Interval', ['Open', 'a'], ['Open', 'b']],
      ['Interval', ['Open', 'c'], ['Open', 'd']],
    ]);
  });

  test('the differentialSpaceStyle option', () => {
    const f = ce.parse('\\int \\sin x\\,dx').json;
    expect(writes(f)).toBe('\\int\\!\\sin(x)\\, \\differentialD x');
    expect(writes(f, { differentialSpaceStyle: 'none' })).toBe(
      '\\int\\!\\sin(x) \\differentialD x'
    );
  });

  test('the inequalityStyle option', () => {
    expect(writes(['LessEqual', 'x', 'y'])).toBe('x\\le y');
    const slanted = { inequalityStyle: 'leqslant' } as const;
    expect(writes(['LessEqual', 'x', 'y'], slanted)).toBe('x\\leqslant y');
    // The canonical form of `x \\ge y` is `y \\le x`.
    const ge = ce.box(['GreaterEqual', 'x', 'y'], { form: 'raw' });
    expect(ge.toLatex(slanted)).toBe('x\\geqslant y');
    expect(json('x\\geqslant y')).toEqual(json('x\\ge y'));
    expect(
      writes(['And', ['Less', 0, 'x'], ['LessEqual', 'x', 1]], slanted)
    ).toBe('0\\lt x\\leqslant1');
  });

  test('the emptySetStyle option', () => {
    expect(writes('EmptySet')).toBe('\\emptyset');
    expect(writes('EmptySet', { emptySetStyle: 'varnothing' })).toBe(
      '\\varnothing'
    );
  });

  test('the impliesStyle option', () => {
    expect(writes(['Implies', 'p', 'q'])).toBe('p\\implies q');
    expect(writes(['Implies', 'p', 'q'], { impliesStyle: 'Rightarrow' })).toBe(
      'p\\Rightarrow q'
    );
  });

  test('the absoluteValueStyle option', () => {
    const abs = ['Abs', ['Negate', 'x']];
    const nested = ['Abs', ['Add', ['Abs', 'x'], -1]];
    expect(writes(abs, { absoluteValueStyle: 'lvert' })).toBe(
      '\\lvert-x\\rvert'
    );
    expect(writes(nested, { absoluteValueStyle: 'lvert' })).toBe(
      '\\lvert\\lvert x\\rvert-1\\rvert'
    );
    expect(writes(abs, { absoluteValueStyle: 'bar' })).toBe('|-x|');
    // A nested bar is fenced with \left|{…}\right| so that it reads back.
    expect(writes(nested, { absoluteValueStyle: 'bar' })).toBe(
      '\\left|{|x|-1}\\right|'
    );
    expect(
      writes(['Abs', ['Multiply', ['Abs', 'x'], ['Abs', 'y']]], {
        absoluteValueStyle: 'bar',
      })
    ).toBe('\\left|{|x||y|}\\right|');
    // Bare bars inside \\left| \\right| chosen for the outer level only.
    const outerScaled = {
      absoluteValueStyle: (_expr: unknown, level: number) =>
        level === 0 ? ('left-right' as const) : ('bar' as const),
    };
    expect(
      writes(
        ['Abs', ['Add', ['Multiply', ['Abs', 'x'], ['Abs', 'y']], -1]],
        outerScaled
      )
    ).toBe('\\left|{|x||y|-1}\\right|');
    expect(() =>
      ce.box(abs).toLatex({ absoluteValueStyle: 'double' as 'bar' })
    ).toThrow(/absoluteValueStyle/);
  });
});
