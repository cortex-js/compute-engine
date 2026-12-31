import { ComputeEngine } from '../../../src/compute-engine';
import { LatexSyntax } from '../../../src/compute-engine/latex-syntax/latex-syntax';
import { _Parser } from '../../../src/compute-engine/latex-syntax/parse';
import { engine as ce } from '../../utils';

describe('DELIMITERS', () => {
  test('Parentheses', () => {
    expect(ce.parse('(2+3)').json).toMatchInlineSnapshot(`5`);
    expect(ce.parse('(2+3, 4+5)').json).toMatchInlineSnapshot(`
      [
        Tuple,
        5,
        9,
      ]
    `);
    expect(ce.parse('(2+3; 4+5)').json).toMatchInlineSnapshot(`
      [
        Tuple,
        5,
        9,
      ]
    `);
    expect(ce.parse('1+(2+3)').json).toMatchInlineSnapshot(`6`);
    expect(ce.parse('1+((2+3))').json).toMatchInlineSnapshot(`6`);
    expect(ce.parse('4(2+3)').json).toMatchInlineSnapshot(`20`);
    expect(ce.parse('4((2+(3)))').json).toMatchInlineSnapshot(`20`);
  });

  test('Function application', () => {
    expect(ce.parse('f(x)').json).toMatchInlineSnapshot(`
      [
        f,
        x,
      ]
    `);
    expect(ce.parse('f(2)').json).toMatchInlineSnapshot(`
      [
        f,
        2,
      ]
    `);
    expect(ce.parse('f(2, 3)').json).toMatchInlineSnapshot(`
      [
        f,
        2,
        3,
      ]
    `);
  });

  test('Indexed access', () => {
    // NOTE (SYM P2-20): the union type string in the incompatible-type error is
    // now emitted in canonical (lexicographic) member order — `dictionary |
    // indexed_collection` rather than the former construction-order
    // `indexed_collection | dictionary`.
    expect(ce.parse('[2]').json).toMatchInlineSnapshot(`
      [
        List,
        2,
      ]
    `);
    expect(ce.parse('[2, 3]').json).toMatchInlineSnapshot(`
      [
        List,
        2,
        3,
      ]
    `);
    expect(ce.parse('[2; 3]').json).toMatchInlineSnapshot(`
      [
        List,
        [
          List,
          2,
        ],
        [
          List,
          3,
        ],
      ]
    `);
    // `f` is declared as a function: a function cannot be indexed, so the
    // bracketed list is its argument.
    expect(ce.parse('f[3]').json).toMatchInlineSnapshot(`
      [
        f,
        [
          List,
          3,
        ],
      ]
    `);
    expect(ce.parse('f[3, 4]').json).toMatchInlineSnapshot(`
      [
        f,
        [
          List,
          3,
          4,
        ],
      ]
    `);
    expect(ce.parse('v[3]').json).toMatchInlineSnapshot(`
      [
        At,
        v,
        3,
      ]
    `);
    expect(ce.parse('v[3, 4]').json).toMatchInlineSnapshot(`
      [
        At,
        v,
        3,
        4,
      ]
    `);
  });

  // A symbol followed by a `\left[...\right]` (or `\left\lbrack...\rbrack`)
  // fenced group must index identically to the plain-bracket `symbol[...]`
  // form. Previously the fenced group was silently dropped (e.g.
  // `A\left[1\right]` parsed to just `["A"]`), losing the index — which broke
  // every Desmos list-indexing row, since Desmos always emits `\left[...\right]`.
  test('Indexed access with \\left[...\\right] fences (parity with plain brackets)', () => {
    const raw = (s: string) =>
      JSON.stringify(ce.parse(s, { canonical: false }).json);

    // Single index
    expect(raw('A\\left[1\\right]')).toEqual(raw('A[1]'));
    expect(raw('A\\left[1\\right]')).toEqual('["At","A",1]');
    expect(raw('A\\left\\lbrack1\\right\\rbrack')).toEqual(raw('A[1]'));

    // List-typed symbol, symbolic index (Desmos `L\left[k\right]`)
    expect(raw('L\\left[k\\right]')).toEqual(raw('L[k]'));
    expect(raw('L\\left[k\\right]')).toEqual('["At","L","k"]');

    // Multi-index
    expect(raw('L\\left[1,2\\right]')).toEqual(raw('L[1,2]'));
    expect(raw('L\\left[1,2\\right]')).toEqual('["At","L",1,2]');

    // Range index
    expect(raw('L\\left[1...5\\right]')).toEqual(raw('L[1...5]'));
    expect(raw('L\\left[1...5\\right]')).toEqual('["At","L",["Range",1,5]]');

    // `D` must index (not crash on the derivative operator path)
    expect(raw('D\\left[1\\right]')).toEqual('["At","D",1]');

    // A standalone `\left[...\right]` NOT preceded by a symbol stays a List
    expect(raw('\\left[1,2\\right]')).toEqual('["List",1,2]');
  });

  // A parenthesized group followed by a bracket indexes the group, matching
  // symbol/list-literal LHS behavior. The group reaches the postfix `[`
  // parser as a `Delimiter` (with `(` fences); only parentheses can present
  // a compound LHS to the bracket, so a bare `x+1[2]` is unaffected.
  // Corpus motivation: Desmos emits `\left(...tuple...\right)\left[range\right]`.
  test('Indexed access with a parenthesized-group LHS', () => {
    const raw = (s: string) =>
      JSON.stringify(ce.parse(s, { canonical: false }).json);

    // Tuple LHS, single/multi/symbolic/range index — plain and \left..\right,
    // plus the mixed fence forms Desmos and hand-authored LaTeX produce.
    expect(raw('(3,4)[1]')).toEqual(
      '["At",["Delimiter",["Sequence",3,4],"\'(,)\'"],1]'
    );
    expect(raw('\\left(1,2,3\\right)\\left[2\\right]')).toEqual(
      '["At",["Delimiter",["Sequence",1,2,3],"\'(,)\'"],2]'
    );
    expect(raw('\\left(a,b\\right)\\left[k\\right]')).toEqual(
      '["At",["Delimiter",["Sequence","a","b"],"\'(,)\'"],"k"]'
    );
    expect(raw('(a,b,c)[2]')).toEqual(
      '["At",["Delimiter",["Sequence","a","b","c"],"\'(,)\'"],2]'
    );
    // Mixed fences: plain `(...)` + `\left[...\right]`, and `\left(...\right)` + `[...]`
    expect(raw('(1,2,3)\\left[2\\right]')).toEqual(
      '["At",["Delimiter",["Sequence",1,2,3],"\'(,)\'"],2]'
    );
    expect(raw('\\left(1,2\\right)[2]')).toEqual(
      '["At",["Delimiter",["Sequence",1,2],"\'(,)\'"],2]'
    );
    // Corpus range index `\left(...\right)\left[r_{ange}\right]`
    expect(raw('\\left(1,2,3\\right)\\left[r_{ange}\\right]')).toEqual(
      '["At",["Delimiter",["Sequence",1,2,3],"\'(,)\'"],"r_ange"]'
    );

    // A non-tuple (scalar-valued) parenthesized group still parses to an
    // indexing `At`; the type layer decides whether the target is indexable.
    expect(raw('(x+1)[2]')).toEqual('["At",["Delimiter",["Add","x",1]],2]');
    expect(raw('(x+1)[1,2]')).toEqual('["At",["Delimiter",["Add","x",1]],1,2]');
    expect(raw('(x+1)[1...5]')).toEqual(
      '["At",["Delimiter",["Add","x",1]],["Range",1,5]]'
    );

    // A tuple LHS canonicalizes to `At(Tuple(...), index)`.
    expect(JSON.stringify(ce.parse('(3,4)[1]').json)).toEqual(
      '["At",["Tuple",3,4],1]'
    );
  });

  // Guard-rails: the parenthesized-group relaxation must NOT change how a
  // bracket binds to a non-`)`-closed LHS. A number literal is never indexed:
  // a bracketed list after it is a factor of a product (Tycho ask 313), and
  // any other bracket after it is an unexpected-operator error. A bare
  // compound never becomes the indexed target, and a declared function
  // application is untouched.
  test('Bracket after non-group LHS is unchanged (no scalar[list] flip)', () => {
    const raw = (s: string) =>
      JSON.stringify(ce.parse(s, { canonical: false }).json);

    // Number LHS before a list: a product, not At.
    expect(raw('2[1,2]')).toEqual('["InvisibleOperator",2,["List",1,2]]');
    // Number LHS before a bracket that is not a list (a half-open interval):
    // still an unexpected `[`.
    expect(raw('2[1,2)')).toEqual(
      '["Sequence",2,["Error","\'unexpected-operator\'",["LatexString","\'[\'"]]]'
    );
    // Bare (unparenthesized) compound: `[` binds to the last operand `1`,
    // which is a number, so the list is a factor of that operand only.
    expect(raw('x+1[2]')).toEqual(
      '["Add","x",["InvisibleOperator",1,["List",2]]]'
    );
    // Symbol LHS multi-index path is preserved.
    expect(raw('x[1,2]')).toEqual('["At","x",1,2]');
  });

  // A postfix bracket after a function-call LHS indexes the call result,
  // extending the symbol/paren-group indexing to `f(x)[i]`. All four fence
  // combinations, multi-index, and range forms mirror the symbol path.
  // Corpus motivation: Desmos emits `C_{ube}\left(u,v\right)\left[y\right]`
  // and `\operatorname{sphere}\left(...\right)\left[range\right]`.
  test('Indexed access with a function-application LHS', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('f', '(number) -> number');
    ce2.declare('F', '(number) -> number');
    const raw = (s: string) =>
      JSON.stringify(ce2.parse(s, { canonical: false }).json);

    // A declared function call, all four fence combinations.
    expect(raw('f(x)[1]')).toEqual('["At",["f","x"],1]');
    expect(raw('f\\left(x\\right)\\left[1\\right]')).toEqual(
      '["At",["f","x"],1]'
    );
    expect(raw('f(x)\\left[1\\right]')).toEqual('["At",["f","x"],1]');
    expect(raw('f\\left(x\\right)[1]')).toEqual('["At",["f","x"],1]');

    // Multi-index and range index, plain and \left..\right forms.
    expect(raw('F(x)[1,2]')).toEqual('["At",["F","x"],1,2]');
    expect(raw('F(x)\\left[1,2\\right]')).toEqual('["At",["F","x"],1,2]');
    expect(raw('F(x)[1...5]')).toEqual('["At",["F","x"],["Range",1,5]]');
    expect(raw('F(x)\\left[1...5\\right]')).toEqual(
      '["At",["F","x"],["Range",1,5]]'
    );

    // A built-in `\operatorname{...}` call (parses to a function head) indexes
    // identically, plain and fenced.
    expect(
      raw('\\operatorname{triangle}\\left(a,b\\right)\\left[1\\right]')
    ).toEqual('["At",["Triangle","a","b"],1]');
    expect(raw('\\operatorname{triangle}(a,b)[1]')).toEqual(
      '["At",["Triangle","a","b"],1]'
    );

    // A trig-function application is likewise indexable (was an error before).
    expect(raw('\\sin(x)[1]')).toEqual('["At",["Sin","x"],1]');

    // Chained indexing nests: the second bracket applies to the `At` LHS,
    // matching the symbol path `x[1][2]`.
    expect(raw('f(x)[1][2]')).toEqual('["At",["At",["f","x"],1],2]');

    // Guard-rail: an UNDECLARED juxtaposition (`g(x)`) is NOT a function
    // application — it parses to `InvisibleOperator` and the bracket binds to
    // the inner parenthesized group, unchanged by this relaxation.
    expect(raw('g(x)[1]')).toEqual(
      '["InvisibleOperator","g",["At",["Delimiter","x"],1]]'
    );
    expect(raw('g\\left(x\\right)\\left[1\\right]')).toEqual(
      '["InvisibleOperator","g",["At",["Delimiter","x"],1]]'
    );
  });
});

describe('Delimiter scale styles (REVIEW.md C1)', () => {
  // wrapString appended a stray `}` for the 'scaled' style and a stray `)`
  // for 'big', producing invalid LaTeX.
  test("'scaled' wraps with \\left…\\right and no trailing brace", () =>
    expect(
      ce.expr(['f', 'x', 'y']).toLatex({ applyFunctionStyle: () => 'scaled' })
    ).toEqual('f\\left(x, y\\right)'));

  test("'big' wraps with \\Bigl…\\Bigr and no trailing paren", () =>
    expect(
      ce.expr(['f', 'x', 'y']).toLatex({ applyFunctionStyle: () => 'big' })
    ).toEqual('f\\Bigl(x, y\\Bigr)'));
});

describe('Fence-less Delimiter around a fenced collection (Tycho item 230)', () => {
  // The serializer fused the Delimiter's parentheses with the collection's
  // own brackets and glued the `\lbrack` command onto the first operand:
  // `Delimiter(List(x, y))` emitted `\lbrackx,y\rbrack`, which the parser
  // rejects as the unknown command `\lbrackx`. The Delimiter now keeps its
  // parentheses around the serialized collection, and every fence spelled
  // as a LaTeX command is joined with a separating space.

  const roundTrip = (json: any) => {
    const latex = ce.box(json, { canonical: false }).latex;
    const reparsed = ce.parse(latex, { canonical: false });
    return { latex, json: JSON.stringify(reparsed.json), valid: reparsed.isValid };
  };

  test('Delimiter(List) keeps its parentheses and re-parses', () => {
    const { latex, json, valid } = roundTrip(['Delimiter', ['List', 'x', 'y']]);
    expect(latex).toEqual('(\\bigl\\lbrack x, y\\bigr\\rbrack)');
    expect(valid).toBe(true);
    expect(json).toEqual('["Delimiter",["List","x","y"]]');
  });

  test('Delimiter(Set) keeps its parentheses and re-parses', () => {
    const { latex, json, valid } = roundTrip(['Delimiter', ['Set', 'x', 'y']]);
    expect(latex).toEqual('(\\lbrace x, y\\rbrace)');
    expect(valid).toBe(true);
    expect(json).toEqual('["Delimiter",["Set","x","y"]]');
  });

  test('a juxtaposed call over a bracketed list round-trips', () => {
    // Production shape from the Desmos importer: `f\left(\left[x,y\right]\right)`
    // is `InvisibleOperator(f, Delimiter(List(x, y)))`; its serialization must
    // re-parse to the same call, not to invalid LaTeX.
    const { json, valid } = roundTrip([
      'InvisibleOperator',
      'f',
      ['Delimiter', ['List', 'x', 'y']],
    ]);
    expect(valid).toBe(true);
    // The shared test engine declares `f` as a function, so the re-parse
    // resolves the juxtaposition directly to the application — the list
    // survives as the call's single argument. (On an engine with `f`
    // undeclared the same LaTeX re-parses to
    // `InvisibleOperator(f, Delimiter(List(x, y)))`, the same structure
    // one binding step earlier.)
    expect(json).toEqual('["f",["List","x","y"]]');
  });

  test('explicit custom bracket delimiters no longer glue onto the operand', () => {
    // Validity only: `;` inside brackets is matrix-row notation to the
    // parser, so `\lbrack x;y\rbrack` re-parses as a list of rows
    // (`List(List(x), List(y))`), not as the original custom-separator
    // Delimiter. That ambiguity is a parser property independent of the
    // serializer spacing this test pins.
    const latex = ce
      .box(['Delimiter', ['List', 'x', 'y'], { str: '[;]' }], {
        canonical: false,
      })
      .latex;
    expect(latex).toEqual('\\lbrack x;y\\rbrack');
    expect(ce.parse(latex, { canonical: false }).isValid).toBe(true);
  });

  test('a plain parenthesized operand is unchanged', () => {
    expect(
      ce.box(['Delimiter', 'x'], { canonical: false }).latex
    ).toEqual('(x)');
  });

  test('Delimiter(Tuple) keeps its parentheses so a call keeps its arity', () => {
    // `f((x,y))` is a call with ONE tuple argument. Fusing the Delimiter's
    // parentheses with the tuple's own emitted `f(x,y)` — a call with TWO
    // scalar arguments after re-parse.
    expect(
      ce.box(['Delimiter', ['Tuple', 'x', 'y']], { canonical: false }).latex
    ).toEqual('((x,y))');
    const call = ce.box(
      ['InvisibleOperator', 'q', ['Delimiter', ['Tuple', 'x', 'y']]],
      { canonical: false }
    );
    expect(call.latex).toEqual('q((x,y))');
    const reparsed = ce.parse(call.latex, { canonical: false });
    expect(reparsed.isValid).toBe(true);
    // The inner parenthesized pair re-parses as a delimited sequence with an
    // explicit '(,)' fence — the parser's spelling of the same delimited
    // tuple — still ONE operand under the call.
    expect(JSON.stringify(reparsed.json)).toEqual(
      '["InvisibleOperator","q",["Delimiter",["Delimiter",["Sequence","x","y"],"\'(,)\'"]]]'
    );
  });
});

describe('NESTED DELIMITERS THAT DO NOT CLOSE', () => {
  // An enclosure that does not close is read again by each enclosure around
  // it. The time must not be exponential in the nesting depth (GitHub #738).
  const parses = (latex: string): number => {
    const spy = jest.spyOn(_Parser.prototype, 'parseExpression');
    try {
      new LatexSyntax().parse(latex);
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  };

  test.each<[string, (n: number) => string]>([
    ['\\sin(', (n) => '\\sin('.repeat(n) + 'x+' + ')'.repeat(n)],
    ['|', (n) => '|'.repeat(2 * n)],
    ['\\left|', (n) => '\\left|'.repeat(n) + 'x'],
    ['[', (n) => '['.repeat(n) + 'x+' + ']'.repeat(n)],
    // Valid input: the bars pair only after a second reading of each body
    ['|x-', (n) => '|x-'.repeat(2 * n) + '1' + '|'.repeat(2 * n)],
    // Each level declares a symbol in a scope of its own
    [
      '\\sum_{i=1}^{n}(',
      (n) => '\\sum_{i=1}^{n}('.repeat(n) + 'x+' + ')'.repeat(n),
    ],
    ['(x\\mapsto(', (n) => '(x\\mapsto('.repeat(n) + 'x+' + ')'.repeat(n)],
  ])('%s: the work is polynomial in the depth', (_, latex) => {
    // Twice the depth, at most 2^3 = 8 times the parses. The depths are small
    // so that an exponential parser fails this test and does not hang.
    expect(parses(latex(6))).toBeLessThan(8 * parses(latex(3)));
  });

  test('the error and the nested absolute values are the same', () => {
    const syntax = new LatexSyntax();
    expect(syntax.parse('|x-|y-|z-1|||')).toEqual([
      'Abs',
      [
        'Subtract',
        'x',
        ['Abs', ['Subtract', 'y', ['Abs', ['Subtract', 'z', 1]]]],
      ],
    ]);
    expect(JSON.stringify(syntax.parse('\\sin(\\sin(x+))'))).toContain('Error');
  });
});
