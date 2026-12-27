import { engine as ce } from '../../utils';

describe('SUPSUB', () => {
  test('Superscript', () => {
    expect(ce.parse('2^2')).toMatchInlineSnapshot(`4`);
    expect(ce.parse('x^t')).toMatchInlineSnapshot(`["Power", "x", "t"]`);
    expect(ce.parse('2^{10}')).toMatchInlineSnapshot(`1024`);
    expect(ce.parse('\\pi^2')).toMatchInlineSnapshot(`["Square", "Pi"]`);
    expect(ce.parse('2^23')).toMatchInlineSnapshot(`12`);
    expect(ce.parse('2^\\pi')).toMatchInlineSnapshot(`["Power", 2, "Pi"]`);
    expect(ce.parse('2^\\frac12')).toMatchInlineSnapshot(`["Sqrt", 2]`);
    expect(ce.parse('2^{3^4}')).toMatchInlineSnapshot(`["Power", 2, 81]`);
    expect(ce.parse('2^{10}')).toMatchInlineSnapshot(`1024`);
    expect(ce.parse('2^{-2}')).toMatchInlineSnapshot(`["Power", 2, -2]`);
    // `2^3^4` is a "Double superscript" error in LaTeX. It must NOT be
    // gathered into a `List` (which would broadcast to [8, 16] on evaluation).
    expect(ce.parse('2^3^4')).toMatchInlineSnapshot(
      `["Error", "unexpected-superscript", ["LatexString", "^3^4"]]`
    );
    expect(ce.parse('2^{3^4}')).toMatchInlineSnapshot(`["Power", 2, 81]`);
    expect(ce.parse('12^34.5')).toMatchInlineSnapshot(
      `["Multiply", 1728, 4.5]`
    );
    expect(ce.parse('x^2')).toMatchInlineSnapshot(`["Square", "x"]`);
    expect(ce.parse('x^{x+1}')).toMatchInlineSnapshot(
      `["Power", "x", ["Add", "x", 1]]`
    );
  });
  test('Subscript', () => {
    expect(ce.parse('x_0')).toMatchInlineSnapshot(`x_0`);
    expect(ce.parse('x^2_0')).toMatchInlineSnapshot(`["Square", "x_0"]`);
    expect(ce.parse('x_0^2')).toMatchInlineSnapshot(`["Square", "x_0"]`);
    expect(ce.parse('x_{n+1}')).toMatchInlineSnapshot(
      `["Subscript", "x", ["Add", "n", 1]]`
    );
    expect(ce.parse('x_n_{+1}')).toMatchInlineSnapshot(`x_n_1`);
  });
  // CE-305: scripts on the left of a base are `Prescript(base, sub, sup)`
  test('Pre-sup, pre-sub', () => {
    expect(ce.parse('_p^qx').json).toEqual(['Prescript', 'x', 'p', 'q']);
    expect(ce.parse('{}_p^qx').json).toEqual(['Prescript', 'x', 'p', 'q']);
    expect(ce.parse('{}^{14}_{6}C').json).toEqual(['Prescript', 'C', 6, 14]);
    expect(ce.parse('{}_nC_k').json).toEqual([
      'Prescript',
      'C_k',
      'n',
      'Nothing',
    ]);
    // The base keeps its own scripts
    expect(ce.parse('_p^qx_r^s').json).toEqual([
      'Prescript',
      ['Power', 'x_r', 's'],
      'p',
      'q',
    ]);
    expect(ce.parse('_{p+1}^{q+1}x_{r+1}^{s+1}')).toMatchInlineSnapshot(`
      [
        "Prescript",
        ["Power", ["Subscript", "x", ["Add", "r", 1]], ["Add", "s", 1]],
        ["Add", "p", 1],
        ["Add", "q", 1]
      ]
    `);
    expect(ce.parse('a+{}_nC_k').json).toEqual([
      'Add',
      'a',
      ['Prescript', 'C_k', 'n', 'Nothing'],
    ]);
    expect(ce.parse('-{}_1x').json).toEqual([
      'Negate',
      ['Prescript', 'x', 1, 'Nothing'],
    ]);
    expect(ce.parse('f(a, _px)').json).toEqual([
      'f',
      'a',
      ['Prescript', 'x', 'p', 'Nothing'],
    ]);
    expect(ce.parse('\\{_px, _qy\\}', { form: 'raw' }).json).toEqual([
      'Set',
      ['Prescript', 'x', 'p', 'Nothing'],
      ['Prescript', 'y', 'q', 'Nothing'],
    ]);
    expect(
      ce.parse('\\begin{pmatrix}a & _px\\\\ _qy & b\\end{pmatrix}', {
        form: 'raw',
      }).json
    ).toEqual([
      'Matrix',
      [
        'List',
        ['List', 'a', ['Prescript', 'x', 'p', 'Nothing']],
        ['List', ['Prescript', 'y', 'q', 'Nothing'], 'b'],
      ],
    ]);
    // After an operator, a script is a script of the operator, as in TeX
    expect(ce.parse('M\\otimes_R N', { form: 'raw' }).json).toEqual([
      'CircleTimes',
      'M',
      ['InvisibleOperator', '_', 'R', 'N'],
    ]);
    expect(ce.parse('-_1x', { form: 'raw' }).json).toEqual([
      'InvisibleOperator',
      ['Negate', '_'],
      1,
      'x',
    ]);
    // After an operand, `{}` is white space and the scripts belong to the
    // operand, as `\alpha{}_{01}` is `alpha_1` (`script-order.test.ts`)
    expect(ce.parse('x{}_{p+1}^{q+1}x_{r+1}^{s+1}')).toMatchInlineSnapshot(`
      [
        "Multiply",
        ["Power", ["Subscript", "x", ["Add", "p", 1]], ["Add", "q", 1]],
        ["Power", ["Subscript", "x", ["Add", "r", 1]], ["Add", "s", 1]]
      ]
    `);
  });
  test('Pre-sub with no base keeps the symbol `_`', () => {
    expect(ce.parse('-_1').json).toEqual(['Negate', '_']);
    expect(ce.parse('_1+x').json).toEqual(['Add', '_', 'x']);
    expect(ce.parse('(_1)').json).toEqual('_');
  });
  test('A sign after the scripts is an operator, not the base of a prescript', () => {
    expect(ce.parse('_a + 1', { form: 'raw' }).json).toEqual([
      'Add',
      ['InvisibleOperator', '_', 'a'],
      1,
    ]);
    expect(ce.parse('_a - 1', { form: 'raw' }).json).toEqual([
      'Subtract',
      ['InvisibleOperator', '_', 'a'],
      1,
    ]);
  });
  test('A `_` or `^` is not a prescript', () => {
    expect(ce.parse('__a + 1', { form: 'raw' }).json).toEqual([
      'Add',
      '__a',
      1,
    ]);
  });
  test('Prescript round trip', () => {
    for (const latex of [
      '_p^qx',
      '{}^{14}_{6}C',
      '{}_nC_k',
      '_p^qx_r^s',
      '{}_p(a+b)',
      '2\\cdot{}_nC_k',
      '({}_nC_k)^2',
    ]) {
      const expr = ce.parse(latex);
      expect(ce.parse(expr.latex).json).toEqual(expr.json);
    }
    expect(ce.parse('{}^{14}_{6}C').latex).toBe('{{}_{6}^{14}C}');
    // A product: juxtaposed, `{}_{p}` would be a subscript of `a`
    const product = ce.box([
      'Multiply',
      'a',
      ['Prescript', 'x', 'p', 'Nothing'],
    ]);
    expect(product.latex).toBe('a{{}_{p}x}');
    expect(ce.parse(product.latex).json).toEqual(product.json);
  });
  test('Sup/Sub groups', () => {
    expect(ce.parse('(x+1)^{n-1}')).toMatchInlineSnapshot(
      `["Power", ["Add", "x", 1], ["Subtract", "n", 1]]`
    );
    expect(ce.parse('(x+1)_{n-1}')).toMatchInlineSnapshot(
      `["Subscript", ["Add", "x", 1], ["Subtract", "n", 1]]`
    );
    expect(ce.parse('(x+1)^n_0')).toMatchInlineSnapshot(
      `["Power", ["Add", "x", 1], "n_0"]`
    );
    // An unbraced superscript reads `p_q` as one symbol, as in `x^p_q`
    expect(ce.parse('^p_q{x+1}^n_0').json).toEqual([
      'Prescript',
      ['Power', ['Add', 'x', 1], 'n_0'],
      'Nothing',
      'p_q',
    ]);
    expect(ce.parse('^{12}_{34}(x+1)^n_0').json).toEqual([
      'Prescript',
      ['Power', ['Add', 'x', 1], 'n_0'],
      34,
      12,
    ]);
  });
  // CE-305: a run of symbols under an arrow is a run of point labels
  test('Accents', () => {
    expect(ce.parse('\\vec{x}')).toMatchInlineSnapshot(`["OverVector", "x"]`);
    expect(ce.parse('\\vec{AB}').json).toEqual(['OverVector', 'A', 'B']);
    // OverVector has no declared result. The quotient preserves both labels.
    const reciprocal = ce.parse('\\vec{AB}^{-1}');
    expect(reciprocal.json).toEqual(['Divide', 1, ['OverVector', 'A', 'B']]);
    expect(ce.parse(reciprocal.latex).json).toEqual(reciprocal.json);
    expect(ce.parse('\\overrightarrow{AB}').json).toEqual([
      'OverRightArrow',
      'A',
      'B',
    ]);
    expect(ce.parse('\\overleftarrow{A_1B_1}').json).toEqual([
      'OverLeftArrow',
      'A_1',
      'B_1',
    ]);
    expect(ce.parse('\\overleftrightarrow{\\alpha b}').json).toEqual([
      'OverLeftRightArrow',
      'alpha',
      'b',
    ]);
    // Only symbols spread
    expect(ce.parse('\\vec{2x}').json).toEqual([
      'OverVector',
      ['Multiply', 2, 'x'],
    ]);
  });
  test('Accents round trip', () => {
    for (const latex of [
      '\\vec{AB}',
      '\\vec{x}',
      '\\vec{2x}',
      '\\overleftrightarrow{\\alpha b}',
      '\\vec{\\mathrm{AB}C}',
    ]) {
      const expr = ce.parse(latex);
      expect(ce.parse(expr.latex).json).toEqual(expr.json);
    }
    expect(ce.parse('\\overleftrightarrow{\\alpha b}').latex).toBe(
      '\\overleftrightarrow{\\alpha b}'
    );
    // A product of symbols as one operand is written in parentheses
    const product = ce.box(['OverVector', ['Multiply', 'a', 'b']]);
    expect(product.latex).toBe('\\vec{(ab)}');
    expect(ce.parse(product.latex).json).toEqual(product.json);
  });
});

describe('SUBSCRIPT SYMBOL HANDLING', () => {
  // Issue #256: Subscripts on single-letter symbols should create new symbol names
  // to prevent constants like 'i', 'e', 'Pi' from being interpreted before the
  // subscript is applied.

  test('Simple subscripts become part of symbol name', () => {
    // Single letter + simple subscript = symbol
    expect(ce.parse('i_A')).toMatchInlineSnapshot(`i_A`);
    expect(ce.parse('e_1')).toMatchInlineSnapshot(`e_1`);
    expect(ce.parse('x_n')).toMatchInlineSnapshot(`x_n`);
    expect(ce.parse('x_0')).toMatchInlineSnapshot(`x_0`);

    // Braced simple subscripts also become symbols
    expect(ce.parse('A_{n}')).toMatchInlineSnapshot(`A_n`);
    expect(ce.parse('A_{AB}')).toMatchInlineSnapshot(`A_AB`);
  });

  test('Complex subscripts remain as Subscript expressions', () => {
    // Operators in subscript indicate an expression
    expect(ce.parse('A_{n+1}')).toMatchInlineSnapshot(
      `["Subscript", "A", ["Add", "n", 1]]`
    );
    expect(ce.parse('x_{n-1}')).toMatchInlineSnapshot(
      `["Subscript", "x", ["Subtract", "n", 1]]`
    );

    // Parentheses indicate an expression
    expect(ce.parse('A_{(n+1)}')).toMatchInlineSnapshot(
      `["Subscript", "A", ["Add", "n", 1]]`
    );

    // Comma indicates multi-index (Sequence)
    expect(ce.parse('k_{n,m}')).toMatchInlineSnapshot(
      `["Subscript", "k", ["Sequence", "n", "m"]]`
    );
    expect(ce.parse('T_{a,b,c}')).toMatchInlineSnapshot(
      `["Subscript", "T", ["Sequence", "a", "b", "c"]]`
    );
  });

  test('Greek letters with subscripts', () => {
    // Greek letters can have subscripts too
    expect(ce.parse('\\pi_1')).toMatchInlineSnapshot(`Pi_1`);
    expect(ce.parse('\\alpha_n')).toMatchInlineSnapshot(`alpha_n`);
    expect(ce.parse('\\beta_{ij}')).toMatchInlineSnapshot(`beta_ij`);

    // Complex subscripts on Greek letters
    // Note: \gamma is EulerGamma, \delta is KroneckerDelta in the library
    expect(ce.parse('\\epsilon_{n+1}')).toMatchInlineSnapshot(
      `["Subscript", "epsilon", ["Add", "n", 1]]`
    );
  });

  test('Nested subscripts', () => {
    // Nested simple subscripts are flattened into one symbol
    expect(ce.parse('x_{i_j}')).toMatchInlineSnapshot(`x_i_j`);
    expect(ce.parse('A_{n_1}')).toMatchInlineSnapshot(`A_n_1`);
  });

  test('Mixed subscript and superscript', () => {
    // Subscript creates symbol, then superscript applies Power
    expect(ce.parse('x_i^2')).toMatchInlineSnapshot(`["Square", "x_i"]`);
    expect(ce.parse('x_{i}^{2}')).toMatchInlineSnapshot(`["Square", "x_i"]`);
    expect(ce.parse('x^2_i')).toMatchInlineSnapshot(`["Square", "x_i"]`);
    expect(ce.parse('x_{n}^{k}')).toMatchInlineSnapshot(
      `["Power", "x_n", "k"]`
    );
  });

  test('LaTeX commands in subscripts', () => {
    // Greek letters in subscripts
    expect(ce.parse('A_{\\alpha}')).toMatchInlineSnapshot(`A_alpha`);
    expect(ce.parse('A_{\\alpha\\beta}')).toMatchInlineSnapshot(`A_alphabeta`);
    expect(ce.parse('x_{\\mu}')).toMatchInlineSnapshot(`x_mu`);
  });

  test('Original issue #256: i with subscript', () => {
    // 'i' alone is the imaginary unit
    expect(ce.parse('i')).toMatchInlineSnapshot(`["Complex", 0, 1]`);

    // 'i' with subscript is a new symbol, not ImaginaryUnit
    expect(ce.parse('i_A')).toMatchInlineSnapshot(`i_A`);
    expect(ce.parse('i_A+1')).toMatchInlineSnapshot(`["Add", "i_A", 1]`);
    // (Dividing by the imaginary unit folds to multiplying by -i.)
    expect(ce.parse('\\frac{i_{A}}{i}')).toMatchInlineSnapshot(
      `["Multiply", ["Complex", 0, -1], "i_A"]`
    );

    // Similarly for 'e' (ExponentialE)
    expect(ce.parse('e')).toMatchInlineSnapshot(`ExponentialE`);
    expect(ce.parse('e_1')).toMatchInlineSnapshot(`e_1`);
  });
});

describe('COMPLEX SUBSCRIPTS IN ARITHMETIC (Issue #273)', () => {
  // Issue #273: Complex subscripts like a_{n+1} should work in arithmetic operations
  // Previously, these would fail with 'incompatible-type' errors because Subscript
  // returned type 'symbol' instead of allowing numeric type inference.

  test('Complex subscripts in addition', () => {
    // These should NOT produce errors
    expect(ce.parse('a_{n+1}+1').json).toMatchInlineSnapshot(`
      [
        Add,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
        1,
      ]
    `);
    expect(ce.parse('a_{n+1}+a_{m+1}').json).toMatchInlineSnapshot(`
      [
        Add,
        [
          Subscript,
          a,
          [
            Add,
            m,
            1,
          ],
        ],
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
      ]
    `);
    expect(ce.parse('a_{n+1}+b_{n+1}').json).toMatchInlineSnapshot(`
      [
        Add,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
        [
          Subscript,
          b,
          [
            Add,
            n,
            1,
          ],
        ],
      ]
    `);
  });

  test('Complex subscripts in multiplication', () => {
    expect(ce.parse('2a_{n+1}').json).toMatchInlineSnapshot(`
      [
        Multiply,
        2,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
      ]
    `);
    expect(ce.parse('2\\cdot a_{n+1}').json).toMatchInlineSnapshot(`
      [
        Multiply,
        2,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
      ]
    `);
    expect(ce.parse('a_{n+1}\\cdot b_{m+1}').json).toMatchInlineSnapshot(`
      [
        Multiply,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
        [
          Subscript,
          b,
          [
            Add,
            m,
            1,
          ],
        ],
      ]
    `);
  });

  test('Complex subscripts in division', () => {
    expect(ce.parse('\\frac{a_{n+1}}{4}').json).toMatchInlineSnapshot(`
      [
        Multiply,
        [
          Rational,
          1,
          4,
        ],
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
      ]
    `);
    expect(ce.parse('\\frac{a_{n+1}}{b_{m+1}}').json).toMatchInlineSnapshot(`
      [
        Divide,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
        [
          Subscript,
          b,
          [
            Add,
            m,
            1,
          ],
        ],
      ]
    `);
  });

  test('Complex subscripts with exponents', () => {
    expect(ce.parse('a_{n+1}^2').json).toMatchInlineSnapshot(`
      [
        Power,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
        2,
      ]
    `);
    expect(ce.parse('a_{n+1}^{n+2}').json).toMatchInlineSnapshot(`
      [
        Power,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
        [
          Add,
          n,
          2,
        ],
      ]
    `);
  });

  test('Multi-index subscripts in arithmetic', () => {
    // Multi-index subscripts (with comma) should also work in arithmetic
    expect(ce.parse('a_{n,s}+1').json).toMatchInlineSnapshot(`
      [
        Add,
        [
          Subscript,
          a,
          [
            Sequence,
            n,
            s,
          ],
        ],
        1,
      ]
    `);
    expect(ce.parse('2a_{n,s}').json).toMatchInlineSnapshot(`
      [
        Multiply,
        2,
        [
          Subscript,
          a,
          [
            Sequence,
            n,
            s,
          ],
        ],
      ]
    `);
    expect(ce.parse('a_{n,s}^2').json).toMatchInlineSnapshot(`
      [
        Power,
        [
          Subscript,
          a,
          [
            Sequence,
            n,
            s,
          ],
        ],
        2,
      ]
    `);
    expect(ce.parse('a_{n,1}+a_{m,1}').json).toMatchInlineSnapshot(`
      [
        Add,
        [
          Subscript,
          a,
          [
            Sequence,
            m,
            1,
          ],
        ],
        [
          Subscript,
          a,
          [
            Sequence,
            n,
            1,
          ],
        ],
      ]
    `);
  });

  test('Mixed simple and complex subscripts', () => {
    // Mixing simple subscripted symbols with complex subscript expressions
    expect(ce.parse('a_n + a_{n+1}').json).toMatchInlineSnapshot(`
      [
        Add,
        a_n,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
      ]
    `);
    expect(ce.parse('x_0 \\cdot x_{n+1}').json).toMatchInlineSnapshot(`
      [
        Multiply,
        x_0,
        [
          Subscript,
          x,
          [
            Add,
            n,
            1,
          ],
        ],
      ]
    `);
  });

  test('Complex subscripts with superscripts mixed', () => {
    // Complex: both subscript and superscript have expressions
    expect(ce.parse('a_{n+1}^{m+1}').json).toMatchInlineSnapshot(`
      [
        Power,
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
        [
          Add,
          m,
          1,
        ],
      ]
    `);
    // Mixing with addition
    expect(ce.parse('a_{n+1}+a^{m+1}').json).toMatchInlineSnapshot(`
      [
        Add,
        [
          Power,
          a,
          [
            Add,
            m,
            1,
          ],
        ],
        [
          Subscript,
          a,
          [
            Add,
            n,
            1,
          ],
        ],
      ]
    `);
  });
});

describe('TEXT SUBSCRIPTS', () => {
  // Text subscripts like x_{\text{max}} are clearly naming, not indexing
  test('Text subscripts become compound symbols', () => {
    expect(ce.parse('x_{\\text{max}}')).toMatchInlineSnapshot(`x_max`);
    expect(ce.parse('T_{\\text{ambient}}')).toMatchInlineSnapshot(`T_ambient`);
    expect(ce.parse('v_{\\mathrm{max}}')).toMatchInlineSnapshot(`v_max`);
  });

  test('Text subscripts work in arithmetic', () => {
    expect(ce.parse('x_{\\text{max}}+1').json).toMatchInlineSnapshot(`
      [
        Add,
        x_max,
        1,
      ]
    `);
    expect(ce.parse('2\\cdot T_{\\text{ambient}}').json).toMatchInlineSnapshot(`
      [
        Multiply,
        2,
        T_ambient,
      ]
    `);
  });
});

describe('SUBSCRIPTED FUNCTION APPLICATION', () => {
  // f_{n+1}(x) - subscripted function applied to argument
  test('Subscripted function application', () => {
    // The subscript applies to f, then the result is applied to x
    expect(ce.parse('f_{n+1}(x)').json).toMatchInlineSnapshot(`
      [
        Apply,
        [
          Subscript,
          f,
          [
            Add,
            n,
            1,
          ],
        ],
        x,
      ]
    `);
    expect(ce.parse('g_{n}(x)').json).toMatchInlineSnapshot(`
      [
        g_n,
        x,
      ]
    `);
  });
});

describe('PRIMED SYMBOLS WITH SUBSCRIPTS', () => {
  // `f'_n` is `(f_n)'`, not `(f')_n`: the subscript is part of the function's
  // NAME, so the prime applies to the subscripted symbol. `f'_n` and `f_n'`
  // therefore denote the same thing. (The Desmos editor emits the prime-first
  // spelling; before this convention was settled, `f'_n(x)` bound the prime to
  // the bare `f` and the trailing `(x)` degraded to an invisible product.)
  test('Prime with subscript', () => {
    expect(ce.parse("f'_n")).toMatchInlineSnapshot(`["Prime", "f_n"]`);
    expect(ce.parse("f_n'")).toMatchInlineSnapshot(`["Prime", "f_n"]`);
    // A subscript that is an EXPRESSION is not folded into the name (in either
    // spelling): it stays a `Subscript`, which canonicalization then lifts
    // into a function literal of its free variables.
    expect(ce.parse("f'_{n+1}").json).toMatchInlineSnapshot(`
      [
        Derivative,
        [
          Subscript,
          f,
          [
            Add,
            n,
            1,
          ],
        ],
        1,
      ]
    `);
    expect(ce.parse("f_{n+1}'").json).toEqual(ce.parse("f'_{n+1}").json);
  });
});

describe('TYPE-AWARE SUBSCRIPT HANDLING', () => {
  // When a symbol is declared as a collection type, subscripts become At() calls
  test('Collection-typed symbols convert subscripts to At', () => {
    // Create a fresh engine for these tests to avoid pollution
    const { ComputeEngine } = require('../../../src/compute-engine');
    const ce2 = new ComputeEngine();
    ce2.declare('v', 'list<number>');
    ce2.declare('A', 'matrix<number>');

    // Complex subscripts on collection-typed symbols become At
    expect(ce2.parse('v_{n+1}').json).toMatchInlineSnapshot(`
      [
        At,
        v,
        [
          Add,
          n,
          1,
        ],
      ]
    `);

    // Multi-index subscripts (note: using k,j to avoid 'i' being imaginary unit)
    // Multi-index subscripts are unpacked into separate At arguments,
    // consistent with bracket indexing: A[k,j] also produces At(A, k, j)
    expect(ce2.parse('A_{k,j}').json).toMatchInlineSnapshot(`
      [
        At,
        A,
        k,
        j,
      ]
    `);

    // Simple subscripts on collection-typed symbols also become At
    expect(ce2.parse('v_n').json).toMatchInlineSnapshot(`
      [
        At,
        v,
        n,
      ]
    `);
    expect(ce2.parse('v[n]').json).toMatchInlineSnapshot(`
      [
        At,
        v,
        n,
      ]
    `);
  });

  test('At serializes with brackets by default, subscript on request', () => {
    const { ComputeEngine } = require('../../../src/compute-engine');
    const ce2 = new ComputeEngine();
    ce2.declare('v', 'list<number>');
    ce2.declare('A', 'matrix<number>');

    // Default: bracket notation (round-trip-safe — `v[1]` always parses back
    // to At, even when the base is not declared as a collection)
    expect(ce2.box(['At', 'v', 1]).latex).toMatchInlineSnapshot(`v[1]`);
    expect(ce2.box(['At', 'A', 'k', 'j']).latex).toMatchInlineSnapshot(
      `A[k, j]`
    );
    expect(ce2.box(['At', 'v', ['Add', 'n', 1]]).latex).toMatchInlineSnapshot(
      `v[n+1]`
    );

    // Opt-in subscript (conventional mathematical) notation
    expect(
      ce2.box(['At', 'v', 1]).toLatex({ indexStyle: () => 'subscript' })
    ).toMatchInlineSnapshot(`v_1`);
    expect(
      ce2.box(['At', 'A', 'k', 'j']).toLatex({ indexStyle: () => 'subscript' })
    ).toMatchInlineSnapshot(`A_{k,j}`);

    // A compound base is parenthesized so the index binds to the whole base,
    // not just its trailing operand (regression: `At(x+1, 2)` serialized to the
    // ambiguous `x+1_2`, dropping the base grouping). Built structurally to keep
    // the raw `At` (canonicalizing would flag indexing a scalar as a type error).
    expect(
      ce2
        .box(['At', ['Add', 'x', 1], 2], { structural: true })
        .toLatex({ indexStyle: () => 'subscript' })
    ).toMatchInlineSnapshot(`(x+1)_2`);
    expect(
      ce2
        .box(['At', ['Add', 'x', 1], 2], { structural: true })
        .toLatex({ indexStyle: () => 'bracket' })
    ).toMatchInlineSnapshot(`(x+1)[2]`);

    // Both forms round-trip back to At (collection symbol in scope)
    expect(ce2.parse(ce2.box(['At', 'v', 1]).latex).json)
      .toMatchInlineSnapshot(`
      [
        At,
        v,
        1,
      ]
    `);
    expect(
      ce2.parse(
        ce2.box(['At', 'A', 'k', 'j']).toLatex({ indexStyle: () => 'bracket' })
      ).json
    ).toMatchInlineSnapshot(`
      [
        At,
        A,
        k,
        j,
      ]
    `);
  });
});

describe('PRIME', () => {
  test('Valid forms', () => {
    expect(ce.parse("f'")).toMatchInlineSnapshot(`["Derivative", "f", 1]`);
    expect(ce.parse("f''")).toMatchInlineSnapshot(`["Derivative", "f", 2]`);
    expect(ce.parse("f'''")).toMatchInlineSnapshot(`["Derivative", "f", 3]`);
    expect(ce.parse('f\\prime')).toMatchInlineSnapshot(
      `["Derivative", "f", 1]`
    );
    expect(ce.parse('f\\prime\\prime')).toMatchInlineSnapshot(
      `["Derivative", "f", 2]`
    );
    expect(ce.parse('f\\prime\\prime\\prime')).toMatchInlineSnapshot(
      `["Derivative", "f", 3]`
    );
    expect(ce.parse('f\\doubleprime')).toMatchInlineSnapshot(
      `["Derivative", "f", 2]`
    );
    expect(ce.parse('f^{\\prime}')).toMatchInlineSnapshot(
      `["Derivative", "f", 1]`
    );
    expect(ce.parse('f^{\\prime\\prime}')).toMatchInlineSnapshot(
      `["Derivative", "f", 2]`
    );
    expect(ce.parse('f^{\\prime\\prime\\prime}')).toMatchInlineSnapshot(
      `["Derivative", "f", 3]`
    );
    expect(ce.parse('f^{\\doubleprime}')).toMatchInlineSnapshot(
      `["Derivative", "f", 2]`
    );
  });
});
