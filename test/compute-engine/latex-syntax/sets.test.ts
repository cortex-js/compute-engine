import { ComputeEngine } from '../../../src/compute-engine';
import { latex, engine as ce } from '../../utils';

function parse(s) {
  return ce.parse(s);
}

describe('SERIALIZING SETS', () => {
  test('Set', () => {
    expect(latex(['Set'])).toMatchInlineSnapshot(`\\lbrace\\rbrace`);
    expect(latex(['Set', 2, 5, 7])).toMatchInlineSnapshot(
      `\\lbrace2, 5, 7\\rbrace`
    );
    // With lambda-condition
    // expect(
    //   latex(['Set', 'Numbers', ['Condition', ['NotEqual', '_', 0]]])
    // ).toMatchInlineSnapshot(
    //   `\\mathrm{Set}(\\mathrm{Number}, \\mathrm{Condition}(0\\ne\\text{\\_}))`
    // );
    // With predicate and named arguments.
    // `Filter` over an infinite base serializes as its faithful operator form
    // (round-trips) instead of an elided, lossy materialized preview.
    expect(
      latex(['Filter', 'Numbers', ['NotEqual', '_', 0]])
    ).toMatchInlineSnapshot(
      `\\operatorname{Filter}(\\mathrm{Numbers}, \\operatorname{\\_1}\\mapsto\\operatorname{\\_1}\\ne0)`
    );
  });

  test('Complement', () => {
    expect(latex(['Complement', 'A'])).toMatchInlineSnapshot(`A^\\complement`);
  });

  // test('Range', () => {});

  test('Interval serialization', () => {
    // Serialized in a NEUTRAL position, so each spelling has to re-parse as an
    // `Interval` on its own. See `tycho-items-93-94.test.ts` for the full
    // round-trip matrix and for the set-operator positions, where the operator
    // forces the set reading and the bracket notation is kept.

    // Closed interval [a, b]: no bracket spelling is available, since `[3, 4]`
    // is also how a two-element list is written.
    expect(latex(['Interval', 3, 4])).toMatchInlineSnapshot(
      `\\mathrm{Interval}(3, 4)`
    );
    // Open-closed interval (a, b]
    expect(latex(['Interval', ['Open', 3], 4])).toMatchInlineSnapshot(
      `\\lparen3, 4\\rbrack`
    );
    // Closed-open interval [a, b)
    expect(latex(['Interval', 3, ['Open', 4]])).toMatchInlineSnapshot(
      `\\lbrack3, 4\\rparen`
    );
    // Open interval: ISO reversed brackets, since `(3, 4)` re-parses as a
    // parenthesized sequence.
    expect(latex(['Interval', ['Open', 3], ['Open', 4]])).toMatchInlineSnapshot(
      `\\rbrack3, 4\\lbrack`
    );
  });

  test('Multiple', () => {
    expect(latex(['Multiple', 'Integers'])).toMatchInlineSnapshot(``);
    expect(latex(['Multiple', 'Integers', 1])).toMatchInlineSnapshot(``);
    expect(latex(['Multiple', 'Integers', 1, 0])).toMatchInlineSnapshot(``);
    expect(latex(['Multiple', 'Integers', 2])).toMatchInlineSnapshot(``);
    expect(latex(['Multiple', 'Integers', 2, 0])).toMatchInlineSnapshot(``);
    expect(latex(['Multiple', 'Integers', 2, 1])).toMatchInlineSnapshot(``);
    expect(latex(['Multiple', 'Pi', 2, 3])).toMatchInlineSnapshot(``);
    expect(
      latex(['Multiple', ['Divide', 'Pi', 2], 2, 3])
    ).toMatchInlineSnapshot(``);
  });

  // test('Union, Intersection, etc...', () => {
  //   expect(latex(['Union', 'Integers', 'RealNumbers'])).toMatchInlineSnapshot(
  //     `\\Z\\cup\\R`
  //   );
  //   expect(
  //     latex(['Intersection', 'Integers', 'RealNumbers'])
  //   ).toMatchInlineSnapshot(`\\Z\\cap\\R`);
  //   expect(latex(['Complement', 'ComplexNumber'])).toMatchInlineSnapshot(
  //     `\\mathrm{ComplexNumber}^{\\complement}`
  //   );
  //   expect(latex(['CartesianProduct'])).toMatchInlineSnapshot(
  //     `\\mathrm{CartesianProduct}(\\error{\\blacksquare})`
  //   );
  //   expect(latex(['CartesianProduct', 'Integers'])).toMatchInlineSnapshot(
  //     `\\mathrm{CartesianProduct}(\\Z)`
  //   );
  //   expect(
  //     latex(['CartesianProduct', 'Integers', 'Integers'])
  //   ).toMatchInlineSnapshot(`\\mathrm{CartesianProduct}(\\Z, \\Z)`);
  //   expect(
  //     latex(['CartesianProduct', 'Integers', 'RationalNumbers'])
  //   ).toMatchInlineSnapshot(`\\mathrm{CartesianProduct}(\\Z, \\Q)`);
  //   expect(
  //     latex(['CartesianProduct', 'Integers', 'Integers', 'Integers'])
  //   ).toMatchInlineSnapshot(`\\mathrm{CartesianProduct}(\\Z, \\Z, \\Z)`);
  //   expect(latex(['CartesianPower', 'Integers', 3])).toMatchInlineSnapshot(
  //     `\\mathrm{CartesianPower}(\\Z, 3)`
  //   );
  //   expect(latex(['CartesianPower', 'Integers', 'n'])).toMatchInlineSnapshot(
  //     `\\mathrm{CartesianPower}(\\Z, n)`
  //   );
  // });
});

describe('PARSING INTERVALS', () => {
  // Issue #254: Interval notation parsing from MathLive

  it('should parse half-open intervals with mismatched brackets', () => {
    // [a, b) - closed-open (American notation)
    expect(parse('[3, 4)').json).toMatchInlineSnapshot(`
      [
        Interval,
        3,
        [
          Open,
          4,
        ],
      ]
    `);

    // (a, b] - open-closed (American notation)
    expect(parse('(3, 4]').json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          3,
        ],
        4,
      ]
    `);
  });

  it('should parse intervals with ISO/European reversed bracket notation', () => {
    // ]a, b[ - open interval (ISO notation)
    // This uses reversed brackets which are unambiguous
    expect(parse(']3, 4[').json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          3,
        ],
        [
          Open,
          4,
        ],
      ]
    `);

    // Note: [a, b[ and ]a, b] are NOT supported with plain brackets because
    // they conflict with nested list parsing. Use American notation instead:
    // [a, b) for closed-open, (a, b] for open-closed
  });

  it('should parse intervals with LaTeX bracket commands', () => {
    // Using \lbrack and \rparen
    expect(parse('\\lbrack 3, 4\\rparen').json).toMatchInlineSnapshot(`
      [
        Interval,
        3,
        [
          Open,
          4,
        ],
      ]
    `);

    // Using \lparen and \rbrack
    expect(parse('\\lparen 3, 4\\rbrack').json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          3,
        ],
        4,
      ]
    `);
  });

  it('should parse intervals with \\mathopen and \\mathclose', () => {
    // Using \mathopen and \mathclose with brackets (as Range serializes)
    expect(parse('\\mathopen\\lbrack 3, 4\\mathclose\\rbrack').json)
      .toMatchInlineSnapshot(`
      [
        List,
        3,
        4,
      ]
    `);

    // Using \mathopen and \mathclose for half-open interval
    expect(parse('\\mathopen\\lbrack 3, 4\\mathclose\\rparen').json)
      .toMatchInlineSnapshot(`
      [
        Interval,
        3,
        [
          Open,
          4,
        ],
      ]
    `);

    // Using \mathopen and \mathclose with parentheses
    expect(parse('\\mathopen( 3, 4\\mathclose)').json).toMatchInlineSnapshot(`
      [
        Tuple,
        3,
        4,
      ]
    `);
  });

  it('should parse intervals with \\left and \\right', () => {
    // \left[ ... \right) - closed-open interval
    expect(parse('\\left[ 3, 4 \\right)').json).toMatchInlineSnapshot(`
      [
        Interval,
        3,
        [
          Open,
          4,
        ],
      ]
    `);

    // \left( ... \right] - open-closed interval
    expect(parse('\\left( 3, 4 \\right]').json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          3,
        ],
        4,
      ]
    `);

    // \left[ ... \right] - closed interval (remains List for backward compat)
    expect(parse('\\left[ 3, 4 \\right]').json).toMatchInlineSnapshot(`
      [
        List,
        3,
        4,
      ]
    `);

    // \left( ... \right) - open interval (remains Tuple for backward compat)
    expect(parse('\\left( 3, 4 \\right)').json).toMatchInlineSnapshot(`
      [
        Tuple,
        3,
        4,
      ]
    `);

    // \left] ... \right[ - open interval (ISO notation)
    expect(parse('\\left] 3, 4 \\right[').json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          3,
        ],
        [
          Open,
          4,
        ],
      ]
    `);
  });

  it('should parse intervals with \\bigl and \\bigr', () => {
    // \bigl[ ... \bigr) - closed-open interval
    expect(parse('\\bigl[ 3, 4 \\bigr)').json).toMatchInlineSnapshot(`
      [
        Interval,
        3,
        [
          Open,
          4,
        ],
      ]
    `);

    // \Bigl( ... \Bigr] - open-closed interval
    expect(parse('\\Bigl( 3, 4 \\Bigr]').json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          3,
        ],
        4,
      ]
    `);
  });

  it('should parse intervals with expressions as endpoints', () => {
    // Variables
    expect(parse('[x, y)').json).toMatchInlineSnapshot(`
      [
        Interval,
        x,
        [
          Open,
          y,
        ],
      ]
    `);

    // Expressions
    expect(parse('(a+b, c-d]').json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          [
            Add,
            a,
            b,
          ],
        ],
        [
          Add,
          c,
          [
            Negate,
            d,
          ],
        ],
      ]
    `);
  });

  it('should parse intervals with infinity', () => {
    // [0, +∞)
    expect(parse('[0, +\\infty)').json).toMatchInlineSnapshot(`
      [
        Interval,
        0,
        [
          Open,
          PositiveInfinity,
        ],
      ]
    `);

    // (-∞, 0]
    expect(parse('(-\\infty, 0]').json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          NegativeInfinity,
        ],
        0,
      ]
    `);
  });

  it('should maintain backward compatibility for matched brackets', () => {
    // [a, b] should remain a List (not an interval)
    expect(parse('[3, 4]').json).toMatchInlineSnapshot(`
      [
        List,
        3,
        4,
      ]
    `);

    // (a, b) should remain a Tuple (not an interval)
    expect(parse('(3, 4)').json).toMatchInlineSnapshot(`
      [
        Tuple,
        3,
        4,
      ]
    `);
  });

  it('should reject invalid interval bodies', () => {
    // Single element - not valid for interval, falls back to other parsing
    expect(parse('[3)').json).not.toHaveProperty('0', 'Interval');

    // Three elements - not valid for interval
    expect(parse('[3, 4, 5)').json).not.toHaveProperty('0', 'Interval');
  });
});

// describe('PARSING SETS', () => {
//   // test('Set', () => {
//   //   // Empty set
//   //   expect(parse('\\lbrace\\rbrace')).toMatchInlineSnapshot(`EmptySet`);

//   //   // Finite set
//   //   expect(parse('\\{1, 2, 3\\}')).toMatchInlineSnapshot(`["Set", 1, 2, 3]`);

//   //   // Infinite sets
//   //   // expect(parse('\\{1, 2, 3...\\}')).toMatchInlineSnapshot(); // @todo
//   //   // expect(parse('\\{1, 2, 3, ...\\}')).toMatchInlineSnapshot(); // @todo
//   //   // expect(parse('\\{...-2, -1, 0, 1, 2, 3...\\}')).toMatchInlineSnapshot();// @todo
//   //   // expect(parse('\\{...-2, -1, 0\\}')).toMatchInlineSnapshot();// @todo
//   // });
//   test.skip('Union, Intersection, etc...', () => {
//     expect(parse('\\N \\cup \\R')).toMatchInlineSnapshot(
//       `["Union", "NonNegativeIntegers", "RealNumbers"]`
//     );
//     expect(parse('\\N \\cap \\R')).toMatchInlineSnapshot(
//       `["Intersection", "NonNegativeIntegers", "RealNumbers"]`
//     );
//     expect(parse('\\N \\setminus \\R')).toMatchInlineSnapshot(
//       `["SetMinus", "NonNegativeIntegers", "RealNumbers"]`
//     );
//     expect(parse('\\N^\\complement')).toMatchInlineSnapshot(
//       `["Complement", "NonNegativeIntegers"]`
//     );
//     expect(parse('\\N \\times \\N')).toMatchInlineSnapshot(`
//       [
//         "Multiply",
//         [
//           "Error",
//           ["ErrorCode", "'incompatible-type'", "'number'", "'set<integer>'"]
//         ],
//         [
//           "Error",
//           ["ErrorCode", "'incompatible-type'", "'number'", "'set<integer>'"]
//         ]
//       ]
//     `); // @fixme
//     expect(parse('\\N^3')).toMatchInlineSnapshot(`
//       [
//         "Power",
//         [
//           "Error",
//           ["ErrorCode", "'incompatible-type'", "'number'", "'set<integer>'"]
//         ],
//         3
//       ]
//     `); // @fixme
//     expect(parse('\\N^{n}')).toMatchInlineSnapshot(`
//       [
//         "Power",
//         [
//           "Error",
//           ["ErrorCode", "'incompatible-type'", "'number'", "'set<integer>'"]
//         ],
//         "n"
//       ]
//     `);
//   }); // @fixme
// });

describe('PARSING A BRACE CONDITION', () => {
  // A condition alone in braces is the value 1 where it holds, also when the
  // condition is restricted: the restriction stays over the condition, as in
  // the branch `\{x>0\{c\}: 5, 1\}`.
  it('reads a restricted condition alone as If(condition, 1)', () => {
    expect(ce.parse('\\{x>0\\{c\\}\\}', { canonical: false }).json).toEqual([
      'If',
      ['If', 'c', ['Greater', 'x', 0]],
      1,
    ]);
  });
});

describe('PARSING COMPLEMENT', () => {
  it('should parse complement', () => {
    expect(parse('A^\\complement').json).toMatchObject(['Complement', 'A']);
    expect(parse('A^{\\complement}').json).toMatchObject(['Complement', 'A']);
  });
});

describe('SET OPERATOR PRECEDENCE WITH LOGIC', () => {
  // Set membership operators should bind tighter than logic operators
  // Precedence: \in (240) > \land (235) > \lor (230)

  it('should parse set membership with Or', () => {
    // x ∈ A ∨ y ∈ B → (x ∈ A) ∨ (y ∈ B)
    expect(parse('x \\in A \\lor y \\in B').json).toMatchInlineSnapshot(`
      [
        Or,
        [
          Element,
          x,
          A,
        ],
        [
          Element,
          y,
          B,
        ],
      ]
    `);
  });

  it('should parse set membership with And', () => {
    // x ∈ A ∧ y ∈ B → (x ∈ A) ∧ (y ∈ B)
    expect(parse('x \\in A \\land y \\in B').json).toMatchInlineSnapshot(`
      [
        And,
        [
          Element,
          x,
          A,
        ],
        [
          Element,
          y,
          B,
        ],
      ]
    `);
  });

  it('should parse subset with Or', () => {
    // P ⊂ Q ∨ R ⊂ S → (P ⊂ Q) ∨ (R ⊂ S)
    expect(parse('P \\subset Q \\lor R \\subset S').json)
      .toMatchInlineSnapshot(`
      [
        Or,
        [
          Subset,
          P,
          Q,
        ],
        [
          Subset,
          R,
          S,
        ],
      ]
    `);
  });

  it('should parse subset with And', () => {
    // P ⊂ Q ∧ R ⊂ S → (P ⊂ Q) ∧ (R ⊂ S)
    expect(parse('P \\subset Q \\land R \\subset S').json)
      .toMatchInlineSnapshot(`
      [
        And,
        [
          Subset,
          P,
          Q,
        ],
        [
          Subset,
          R,
          S,
        ],
      ]
    `);
  });

  it('should parse set membership with implies', () => {
    // x ∈ A → y ∈ B
    expect(parse('x \\in A \\implies y \\in B').json).toMatchInlineSnapshot(`
      [
        Implies,
        [
          Element,
          x,
          A,
        ],
        [
          Element,
          y,
          B,
        ],
      ]
    `);
  });

  it('should parse union/intersection with equality', () => {
    // A ∪ B = C → (A ∪ B) = C
    expect(parse('A \\cup B = C').json).toMatchInlineSnapshot(`
      [
        Equal,
        [
          Union,
          A,
          B,
        ],
        C,
      ]
    `);

    // A ∩ B = C → (A ∩ B) = C
    // Note: using X, Y, Z to avoid special symbols like N (NonNegativeIntegers)
    expect(parse('X \\cap Y = Z').json).toMatchInlineSnapshot(`
      [
        Equal,
        [
          Intersection,
          X,
          Y,
        ],
        Z,
      ]
    `);
  });

  it('should parse element of union/intersection', () => {
    // x ∈ A ∪ B → x ∈ (A ∪ B)
    expect(parse('x \\in A \\cup B').json).toMatchInlineSnapshot(`
      [
        Element,
        x,
        [
          Union,
          A,
          B,
        ],
      ]
    `);
  });

  it('should round-trip set expressions with logic', () => {
    const tests = [
      'x\\in A\\lor y\\in B',
      'x\\in A\\land y\\in B',
      'P\\subset Q\\lor R\\subset S',
    ];

    for (const latex of tests) {
      const expr1 = parse(latex);
      const expr2 = parse(expr1.latex);
      expect(expr2.json).toEqual(expr1.json);
    }
  });
});

describe('RANGE AND INTERVAL SERIALIZATION', () => {
  it('should serialize Range with a..b notation', () => {
    // Range with symbolic bounds serializes as a..b
    // Note: must use materialization:false to prevent lazy evaluation to List
    const range = ce.expr(['Range', 'a', 'b']);
    expect(range.toLatex({ materialization: false })).toBe('a..b');
  });

  it('should round-trip Range expressions', () => {
    // Parse a..b -> Range -> serialize -> parse again
    const expr1 = ce.parse('a..b');
    expect(expr1.json).toMatchInlineSnapshot(`
      [
        Range,
        a,
        b,
      ]
    `);

    // Round-trip with materialization:false
    const latex = expr1.toLatex({ materialization: false });
    expect(latex).toBe('a..b');

    const expr2 = ce.parse(latex);
    expect(expr2.json).toEqual(expr1.json);
  });

  it('should round-trip Interval expressions', () => {
    // Closed interval [a, b]. This used to come back as `List(3, 4)` — the
    // serializer emitted `\lbrack3, 4\rbrack`, which the parser reads as a
    // two-element list. That was recorded here as a backward-compatibility
    // limitation, but it is silently destructive wherever the list reading is
    // also valid (Tycho item 93: under `RandomChoice` it turns a uniform real
    // draw into a Bernoulli pick of the values 0 and 1). A closed interval is
    // now serialized in the unambiguous function form and round-trips.
    const closed = ce.expr(['Interval', 3, 4]);
    const closedLatex = closed.latex;
    expect(closedLatex).toMatchInlineSnapshot(`\\mathrm{Interval}(3, 4)`);
    const closedReparsed = ce.parse(closedLatex);
    expect(closedReparsed.json).toMatchInlineSnapshot(`
      [
        Interval,
        3,
        4,
      ]
    `);

    // Half-open interval [a, b)
    const halfOpen = ce.expr(['Interval', 3, ['Open', 4]]);
    const halfOpenLatex = halfOpen.latex;
    expect(halfOpenLatex).toMatchInlineSnapshot(`\\lbrack3, 4\\rparen`);
    const halfOpenReparsed = ce.parse(halfOpenLatex);
    expect(halfOpenReparsed.json).toMatchInlineSnapshot(`
      [
        Interval,
        3,
        [
          Open,
          4,
        ],
      ]
    `);

    // Open-closed interval (a, b]
    const openClosed = ce.expr(['Interval', ['Open', 3], 4]);
    const openClosedLatex = openClosed.latex;
    expect(openClosedLatex).toMatchInlineSnapshot(`\\lparen3, 4\\rbrack`);
    const openClosedReparsed = ce.parse(openClosedLatex);
    expect(openClosedReparsed.json).toMatchInlineSnapshot(`
      [
        Interval,
        [
          Open,
          3,
        ],
        4,
      ]
    `);
  });

  it('should parse intervals with \\mathopen/\\mathclose round-trip', () => {
    // The \mathopen/\mathclose prefixes should be handled correctly
    const tests = [
      '\\mathopen\\lbrack 3, 4\\mathclose\\rparen', // half-open [3,4)
      '\\mathopen( 3, 4\\mathclose\\rbrack', // open-closed (3,4]
    ];

    for (const latex of tests) {
      const expr1 = ce.parse(latex);
      expect(expr1.json[0]).toBe('Interval');
    }
  });

  // CE-2534: a half-open interval that ends just before the closing delimiter
  // of a tuple or a list. The interval entry with the other closing spelling
  // (`\lbrack … )`) must not read `\rparen` as an error in its body and take
  // the `)` of the tuple.
  it('should round-trip a half-open interval at the end of a tuple or list', () => {
    const closedOpen = ['Interval', 0, ['Open', 1]];
    const openClosed = ['Interval', ['Open', 0], 1];
    for (const expr of [
      ['Tuple', closedOpen, closedOpen],
      ['Tuple', 2, closedOpen],
      ['Tuple', openClosed, openClosed],
      ['List', closedOpen, closedOpen],
      ['List', 2, openClosed],
    ]) {
      const boxed = ce.expr(expr as any);
      expect(ce.parse(boxed.latex).isSame(boxed)).toBe(true);
    }
    expect(ce.expr(['Tuple', closedOpen, closedOpen]).latex).toBe(
      '(\\lbrack0, 1\\rparen,\\lbrack0, 1\\rparen)'
    );
  });

  it('should read a stray closing delimiter command as a stray `)`', () => {
    expect(parse('x\\rparen').json).toMatchInlineSnapshot(`
      [
        Sequence,
        x,
        [
          Error,
          'unexpected-delimiter',
          [
            LatexString,
            '\\rparen',
          ],
        ],
      ]
    `);
  });
});

describe('SET BUILDER NOTATION', () => {
  it('should parse set builder with \\mid', () => {
    // \{x \mid x > 0\}
    expect(parse('\\{x \\mid x > 0\\}').json).toMatchInlineSnapshot(`
      [
        Set,
        x,
        [
          Condition,
          [
            Greater,
            x,
            0,
          ],
        ],
      ]
    `);
  });

  it('should parse set builder with \\mid and element-of', () => {
    // \{x \in \R \mid x > 0\}
    expect(parse('\\{x \\in \\R \\mid x > 0\\}').json).toMatchInlineSnapshot(`
      [
        Set,
        [
          Element,
          x,
          RealNumbers,
        ],
        [
          Condition,
          [
            Greater,
            x,
            0,
          ],
        ],
      ]
    `);
  });

  it('should parse set builder with \\lbrace and \\rbrace', () => {
    // \lbrace x \mid x > 0 \rbrace
    expect(parse('\\lbrace x \\mid x > 0 \\rbrace').json)
      .toMatchInlineSnapshot(`
      [
        Set,
        x,
        [
          Condition,
          [
            Greater,
            x,
            0,
          ],
        ],
      ]
    `);
  });

  it('should parse set builder with \\left and \\right', () => {
    // \left\{ x \mid x > 0 \right\}
    expect(parse('\\left\\{ x \\mid x > 0 \\right\\}').json)
      .toMatchInlineSnapshot(`
      [
        Set,
        x,
        [
          Condition,
          [
            Greater,
            x,
            0,
          ],
        ],
      ]
    `);
  });

  it('should round-trip set builder notation', () => {
    const expr1 = parse('\\{x \\mid x > 0\\}');
    const serialized = expr1.latex;
    const expr2 = parse(serialized);
    expect(expr2.latex).toBe(serialized);
  });

  it('should round-trip set builder with element-of', () => {
    const expr1 = parse('\\{x \\in \\R \\mid x > 0\\}');
    const serialized = expr1.latex;
    const expr2 = parse(serialized);
    expect(expr2.latex).toBe(serialized);
  });

  it('should serialize set builder from MathJSON', () => {
    expect(
      latex(['Set', 'x', ['Condition', ['Greater', 'x', 0]]])
    ).toMatchInlineSnapshot(`\\lbrace x\\mid x\\gt0\\rbrace`);
  });

  it('should still parse enumerated sets', () => {
    expect(parse('\\{1, 2, 3\\}').json).toMatchInlineSnapshot(`
      [
        Set,
        1,
        2,
        3,
      ]
    `);
  });

  it('should still parse empty sets', () => {
    expect(parse('\\{\\}').json).toMatchInlineSnapshot(`EmptySet`);
  });

  it('should still parse single-element sets', () => {
    expect(parse('\\{42\\}').json).toMatchInlineSnapshot(`
      [
        Set,
        42,
      ]
    `);
  });
});

// A `+`/`-`/`*` superscript on a set symbol is a signed-set modifier, exactly
// as the braced form — not a matrix pseudo-inverse. The unbraced `\Z^+` used to
// misparse as `PseudoInverse(Integers)` (breaking `\sum_{n \in \Z^+}`).
describe('PARSING SET SUPERSCRIPTS (signed sets, not PseudoInverse)', () => {
  it('unbraced \\Z^+ matches braced \\Z^{+} → PositiveIntegers', () => {
    expect(parse('\\Z^+').json).toBe('PositiveIntegers');
    expect(parse('\\Z^{+}').json).toBe('PositiveIntegers');
  });

  it('\\N^+ and \\Z^- keep their signed-set meanings', () => {
    expect(parse('\\N^+').json).toBe('PositiveIntegers');
    expect(parse('\\Z^-').json).toBe('NegativeIntegers');
    expect(parse('\\R^+').json).toBe('PositiveNumbers');
  });

  it('\\sum_{n \\in \\Z^+} n is valid (no PseudoInverse leak)', () => {
    const sum = parse('\\sum_{n \\in \\Z^+} n');
    expect(sum.isValid).toBe(true);
    expect(JSON.stringify(sum.json)).not.toContain('PseudoInverse');
  });

  it('a non-set (e.g. matrix-typed) base still yields PseudoInverse', () => {
    ce.pushScope();
    ce.declare('M', 'matrix');
    expect(ce.parse('M^+').json).toEqual(['PseudoInverse', 'M']);
    ce.popScope();
  });
});

describe('CHAINED SET RELATIONS', () => {
  // A repeated set relation folds into one call, the way `a < b < c` parses
  // to `Less(a, b, c)`. The relation heads declare `(any, any*)`, so the
  // chain boxes as a valid call and evaluates pair by pair.
  it('parses a chain flat', () => {
    expect(parse('\\mathbb{Z} \\subset \\mathbb{Q} \\subset \\mathbb{R}').json)
      .toMatchInlineSnapshot(`
      [
        Subset,
        Integers,
        RationalNumbers,
        RealNumbers,
      ]
    `);
    expect(parse('A \\subseteq B \\subseteq C').json).toEqual([
      'SubsetEqual',
      'A',
      'B',
      'C',
    ]);
    expect(parse('A \\supset B \\supset C').json).toEqual([
      'Superset',
      'A',
      'B',
      'C',
    ]);
    expect(parse('A \\supseteq B \\supseteq C').json).toEqual([
      'SupersetEqual',
      'A',
      'B',
      'C',
    ]);
    // Interval operands keep their bracket reading inside a chain.
    expect(parse('[0,1] \\subset [0,2] \\subset [0,3]').json).toEqual([
      'Subset',
      ['Interval', 0, 1],
      ['Interval', 0, 2],
      ['Interval', 0, 3],
    ]);
  });

  it('keeps an explicit grouping nested', () => {
    expect(parse('(A \\subset B) \\subset C').json).toEqual([
      'Subset',
      ['Subset', 'A', 'B'],
      'C',
    ]);
  });

  // The relation heads admit one operand (`Subset(D)`). An infix spelling
  // would drop the head, so the form is written in function notation.
  it('serializes a one-operand relation in function notation', () => {
    expect(latex(['Subset', 'D'])).toMatchInlineSnapshot(
      `\\operatorname{Subset}(D)`
    );
    expect(parse('\\mathrm{Subset}(D)').json).toEqual(['Subset', 'D']);
    expect(latex(['Subset', ['Interval', 'a', 'b']])).toMatchInlineSnapshot(
      `\\operatorname{Subset}(\\mathrm{Interval}(a, b))`
    );
  });

  it('serializes a chain and evaluates it', () => {
    expect(latex(['Subset', 'A', 'B', 'C'])).toMatchInlineSnapshot(
      `A\\subsetneq B\\subsetneq C`
    );
    expect(
      parse('\\mathbb{Z} \\subset \\mathbb{Q} \\subset \\mathbb{R}').evaluate()
    ).toMatchInlineSnapshot(`True`);
  });
});

// A bar `|` after the whole element of a set, followed by an expression that
// reaches the closing brace, is the set-builder separator: `\{x | x \ne 0\}`
// reads as `\{x \mid x \ne 0\}` (CE-2512), in the strict and in the lenient
// grammar. A bar that delimits an absolute value inside a set is not affected.
describe('A BAR AS THE SET-BUILDER SEPARATOR', () => {
  for (const strict of [true, false]) {
    describe(strict ? 'strict grammar' : 'lenient grammar', () => {
      test('\\{x | x \\ne 0\\} reads as with \\mid', () => {
        const expr = ce.parse('\\{x | x \\ne 0\\}', { strict });
        expect(expr.json).toEqual([
          'Set',
          'x',
          ['Condition', ['NotEqual', 'x', 0]],
        ]);
        expect(expr.isValid).toBe(true);
      });

      test('other spellings of the braces and of the bar', () => {
        for (const [input, withMid] of [
          ['\\{x|x>0\\}', '\\{x\\mid x>0\\}'],
          ['\\{x \\vert x>0\\}', '\\{x \\mid x>0\\}'],
          ['\\lbrace x | x>0 \\rbrace', '\\lbrace x \\mid x>0 \\rbrace'],
          ['\\left\\{x | x>0\\right\\}', '\\left\\{x \\mid x>0\\right\\}'],
          ['\\{|x| | x > 0\\}', '\\{|x| \\mid x > 0\\}'],
          ['\\{x | x > 0, x < 5\\}', '\\{x \\mid x > 0, x < 5\\}'],
          [
            '\\{x \\in \\mathbb{R} | x > 0\\}',
            '\\{x \\in \\mathbb{R} \\mid x > 0\\}',
          ],
        ])
          expect([input, ce.parse(input, { strict }).json]).toEqual([
            input,
            ce.parse(withMid, { strict }).json,
          ]);
      });

      test('the set is a subexpression like any other', () => {
        expect(ce.parse('1+\\{x|x>0\\}', { strict }).json).toEqual(
          ce.parse('1+\\{x\\mid x>0\\}', { strict }).json
        );
      });

      test('\\mid and : are still separators', () => {
        const expected = ['Set', 'x', ['Condition', ['NotEqual', 'x', 0]]];
        expect(ce.parse('\\{x \\mid x \\ne 0\\}', { strict }).json).toEqual(
          expected
        );
        expect(ce.parse('\\{x : x \\ne 0\\}', { strict }).json).toEqual(
          expected
        );
        expect(ce.parse('\\{x \\mid |x| < 1\\}', { strict }).json).toEqual([
          'Set',
          'x',
          ['Condition', ['Less', ['Abs', 'x'], 1]],
        ]);
      });

      test('an absolute value inside a set is not affected', () => {
        expect(ce.parse('\\{2|x|, 3\\}', { strict }).json).toEqual([
          'Set',
          3,
          ['Multiply', 2, ['Abs', 'x']],
        ]);
        expect(ce.parse('\\{|x|, 3\\}', { strict }).json).toEqual([
          'Set',
          3,
          ['Abs', 'x'],
        ]);
        expect(ce.parse('\\{|x|\\}', { strict }).json).toEqual([
          'Set',
          ['Abs', 'x'],
        ]);
        expect(ce.parse('|\\{x\\}|', { strict }).json).toEqual([
          'Count',
          ['Set', 'x'],
        ]);
      });
    });
  }
});

describe('A CHAIN OF \\setminus IS ONE SetMinus', () => {
  // `A \setminus B \setminus C` removes B and then C; read as
  // `A \setminus (B \setminus C)` it gave `{1, 3, 4}` for `{1, 2, 3, 4}`
  // minus `{2}` minus `{4}`.
  const cases: [string, any][] = [
    ['A\\setminus B\\setminus C', ['SetMinus', 'A', 'B', 'C']],
    ['A\\backslash B\\backslash C', ['SetMinus', 'A', 'B', 'C']],
    ['A\\setminus B\\setminus C\\setminus D', ['SetMinus', 'A', 'B', 'C', 'D']],
    ['A\\setminus(B\\setminus C)', ['SetMinus', 'A', ['SetMinus', 'B', 'C']]],
    ['(A\\setminus B)\\setminus C', ['SetMinus', ['SetMinus', 'A', 'B'], 'C']],
  ];
  for (const [src, json] of cases)
    test(`${src} parses as ${JSON.stringify(json)}`, () => {
      expect(ce.parse(src).json).toEqual(json);
      // The written form reads back as the same call.
      expect(ce.parse(ce.box(json).latex).json).toEqual(json);
    });

  test('{1,2,3,4} \\setminus {2} \\setminus {4} evaluates to {1, 3}', () => {
    expect(
      ce.parse('\\{1,2,3,4\\}\\setminus\\{2\\}\\setminus\\{4\\}').evaluate()
        .json
    ).toEqual(['Set', 1, 3]);
  });

  test('a right operand spelled as a SetMinus call stays one operand', () => {
    expect(
      ce.parse('A\\setminus B\\setminus\\operatorname{SetMinus}(C, D)').json
    ).toEqual(['SetMinus', 'A', 'B', ['SetMinus', 'C', 'D']]);
    expect(
      ce
        .parse(
          '\\{1,2,3,4\\}\\setminus\\operatorname{SetMinus}(\\{2,4\\},\\{4\\})'
        )
        .evaluate().json
    ).toEqual(['Set', 1, 3, 4]);
  });

  test('a chain written from SetMinus(A, B, C) reads back as SetMinus(A, B, C)', () => {
    const expr = ce.box(['SetMinus', 'A', 'B', 'C']);
    expect(expr.latex).toBe('A\\setminus B\\setminus C');
    expect(ce.parse(expr.latex).json).toEqual(['SetMinus', 'A', 'B', 'C']);
  });
});

describe('A SPACING COMMAND AFTER A SET OPERATOR IS NOT ITS OPERAND', () => {
  // The space was read as the right operand of `\setminus`, and the
  // expression became a tuple with an `incompatible-type` error.
  const cases: [string, any][] = [
    ['A \\setminus\\, B', ['SetMinus', 'A', 'B']],
    ['A\\setminus \\; B', ['SetMinus', 'A', 'B']],
    ['A \\backslash\\, B', ['SetMinus', 'A', 'B']],
    ['A \\setminus\\, B \\setminus\\, C', ['SetMinus', 'A', 'B', 'C']],
    ['A \\subset\\, B \\subset\\, C', ['Subset', 'A', 'B', 'C']],
    // The bracket pair after the space is still read as an interval.
    ['A \\setminus\\, [0, 1)', ['SetMinus', 'A', ['Interval', 0, ['Open', 1]]]],
    ['A \\cup\\, [0, 1)', ['Union', 'A', ['Interval', 0, ['Open', 1]]]],
    ['x \\in\\, [0, 1)', ['Element', 'x', ['Interval', 0, ['Open', 1]]]],
    [
      '\\forall x \\in A \\setminus\\, B, P(x)',
      [
        'ForAll',
        ['Element', 'x', ['SetMinus', 'A', 'B']],
        ['Predicate', 'P', 'x'],
      ],
    ],
  ];
  for (const [src, json] of cases)
    test(`${src} parses as ${JSON.stringify(json)}`, () => {
      expect(ce.parse(src).json).toEqual(json);
    });
});

describe('INTERVALS WITH REVERSED BRACKETS AND SEMICOLONS (#740)', () => {
  const closedOpen = (a: any, b: any) => ['Interval', a, ['Open', b]];
  const openClosed = (a: any, b: any) => ['Interval', ['Open', a], b];
  const open = (a: any, b: any) => ['Interval', ['Open', a], ['Open', b]];

  const check = (cases: [string, any][], decimalSeparator: '.' | '{,}') => {
    const ce = new ComputeEngine();
    ce.latexOptions = { ...ce.latexOptions, decimalSeparator };
    for (const [latex, json] of cases)
      expect([latex, ce.parse(latex).json]).toEqual([latex, json]);
  };

  test('a half-open interval', () =>
    check(
      [
        ['[0,1[', closedOpen(0, 1)],
        [']0,1]', openClosed(0, 1)],
        ['\\left[0,1\\right[', closedOpen(0, 1)],
        ['\\left]0,1\\right]', openClosed(0, 1)],
        ['\\bigl[0,1\\bigr[', closedOpen(0, 1)],
        ['\\mathopen{]}0,1\\mathclose{]}', openClosed(0, 1)],
        ['\\lbrack0,1\\lbrack', closedOpen(0, 1)],
        ['\\rbrack0,1\\rbrack', openClosed(0, 1)],
        [']-\\infty,0]', openClosed('NegativeInfinity', 0)],
        ['x\\in[0,1[', ['Element', 'x', closedOpen(0, 1)]],
        ['x\\in]0,1]', ['Element', 'x', openClosed(0, 1)]],
      ],
      '.'
    ));

  test('an operator or a delimiter after the closing bracket', () =>
    check(
      [
        ['[0,1[\\cup]2,3]', ['Union', closedOpen(0, 1), openClosed(2, 3)]],
        ['[0,1[\\cup[2,3[', ['Union', closedOpen(0, 1), closedOpen(2, 3)]],
        [']0,1]\\cup]2,3]', ['Union', openClosed(0, 1), openClosed(2, 3)]],
        [']0,1[\\cup]2,3]', ['Union', open(0, 1), openClosed(2, 3)]],
        [
          '\\left[0,1\\right[\\cup\\left]2,3\\right]',
          ['Union', closedOpen(0, 1), openClosed(2, 3)],
        ],
        [
          '[a,b[\\cap]c,d]',
          ['Intersection', closedOpen('a', 'b'), openClosed('c', 'd')],
        ],
        [
          '\\left[0,1\\right[\\cup]2,3]',
          ['Union', closedOpen(0, 1), openClosed(2, 3)],
        ],
        ['([0,1[,]2,3])', ['Tuple', closedOpen(0, 1), openClosed(2, 3)]],
        ['[[0,1[,2]', ['List', closedOpen(0, 1), 2]],
        ['\\lbrack ]0,1[,2\\rbrack', ['List', open(0, 1), 2]],
        ['\\lbrack 2,]0,1[\\rbrack', ['List', 2, open(0, 1)]],
        ['\\left[2,]0,1]\\right]', ['List', 2, openClosed(0, 1)]],
      ],
      '.'
    ));

  test('an index in a bound', () =>
    check(
      [
        ['[v[1],v[2][', closedOpen(['At', 'v', 1], ['At', 'v', 2])],
        [']v[1],v[2]]', openClosed(['At', 'v', 1], ['At', 'v', 2])],
        [']\\min\\{0,a\\},1]', openClosed(['Min', ['Set', 0, 'a']], 1)],
        [']v[1],v[2][', open(['At', 'v', 1], ['At', 'v', 2])],
        [']v[1]w,u]', openClosed(['Multiply', 'w', ['At', 'v', 1]], 'u')],
      ],
      '.'
    ));

  test('lists and indexes keep their reading', () =>
    check(
      [
        ['[0,1]', ['List', 0, 1]],
        ['[[0,1],[2,3]]', ['List', ['List', 0, 1], ['List', 2, 3]]],
        ['[a,b[c]]', ['List', 'a', ['At', 'b', 'c']]],
        ['[a,b[-1]]', ['List', 'a', ['At', 'b', -1]]],
        ['[1,2[3,4]]', ['List', 1, ['Multiply', 2, ['List', 3, 4]]]],
        ['[v[1]w,u]', ['List', ['Multiply', 'w', ['At', 'v', 1]], 'u']],
        [
          '\\lbrack v[1]w,u\\rbrack',
          ['List', ['Multiply', 'w', ['At', 'v', 1]], 'u'],
        ],
        [
          'v[1]x,y\\in]0,1]',
          [
            'Tuple',
            ['Multiply', 'x', ['At', 'v', 1]],
            ['Element', 'y', openClosed(0, 1)],
          ],
        ],
        ['[a,x\\in[1,2)]', ['List', 'a', ['Element', 'x', closedOpen(1, 2)]]],
        ['[1,2;3,4]', ['List', ['List', 1, 2], ['List', 3, 4]]],
        ['[0;1]', ['List', ['List', 0], ['List', 1]]],
        ['(0;1)', ['Tuple', 0, 1]],
      ],
      '.'
    ));

  test.each(['.', '{,}'] as const)(
    'a semicolon between the bounds, decimal separator %s',
    (separator) =>
      check(
        [
          [']0;1[', open(0, 1)],
          ['[0;1[', closedOpen(0, 1)],
          [']0;1]', openClosed(0, 1)],
          ['[0;1)', closedOpen(0, 1)],
          ['(0;1]', openClosed(0, 1)],
          ['x\\in[0;1]', ['Element', 'x', ['Interval', 0, 1]]],
          ['x\\in(0;1)', ['Element', 'x', open(0, 1)]],
          [
            '[0;1]\\cup[2;3]',
            ['Union', ['Interval', 0, 1], ['Interval', 2, 3]],
          ],
        ],
        separator
      )
  );

  test('a decimal comma in a bound', () =>
    check(
      [
        [']0{,}5;1[', open(0.5, 1)],
        ['x\\in[0{,}5;1]', ['Element', 'x', ['Interval', 0.5, 1]]],
        ['[0{,}5,1{,}5[', closedOpen(0.5, 1.5)],
      ],
      '{,}'
    ));

  test('three values are not an interval', () => {
    const ce = new ComputeEngine();
    for (const latex of [']0,5;1[', '[0,5;1)', ']0;1;2]', '[0,1,2['])
      expect([latex, ce.parse(latex).isValid]).toEqual([latex, false]);
  });

  // A pair of one-element lists is not the pair of bounds `[0;1]`.
  test('a list of lists is not a pair of bounds', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('x\\in[[0],[1]]').json).not.toEqual(
      ce.parse('x\\in[0;1]').json
    );
  });
});

describe('THE STYLE OF AN INTERVAL IN LATEX', () => {
  const closed = ['Interval', 0.5, 1];
  const rightOpen = ['Interval', 0.5, ['Open', 1]];
  const leftOpen = ['Interval', ['Open', 0.5], 1];
  const open = ['Interval', ['Open', 0.5], ['Open', 1]];

  test('reversed brackets, semicolon and decimal comma', () => {
    const ce = new ComputeEngine();
    ce.latexOptions = {
      ...ce.latexOptions,
      decimalSeparator: '{,}',
      openIntervalStyle: 'reversed-brackets',
      intervalSeparatorStyle: 'semicolon',
    };
    const cases: [any, string][] = [
      [rightOpen, '\\lbrack0{,}5; 1\\lbrack'],
      [leftOpen, '\\rbrack0{,}5; 1\\rbrack'],
      [open, '\\rbrack0{,}5; 1\\lbrack'],
      [['Element', 'x', closed], 'x\\in\\lbrack0{,}5; 1\\rbrack'],
      // The function form is a call: its arguments keep the comma.
      [closed, '\\mathrm{Interval}(0{,}5, 1)'],
    ];
    for (const [json, latex] of cases) {
      expect(ce.box(json).latex).toBe(latex);
      expect(ce.parse(latex).json).toEqual(json);
    }
  });

  test('the separator does not depend on the decimal separator', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Element', 'x', closed] as any);
    expect(expr.toLatex({ decimalSeparator: '{,}' })).toBe(
      'x\\in\\lbrack0{,}5, 1\\rbrack'
    );
    expect(expr.toLatex({ intervalSeparatorStyle: 'semicolon' })).toBe(
      'x\\in\\lbrack0.5; 1\\rbrack'
    );
  });

  test.each(['parentheses', 'reversed-brackets'] as const)(
    'an interval reads back next to a bracket or an operator: %s',
    (openIntervalStyle) => {
      const ce = new ComputeEngine();
      for (const intervalSeparatorStyle of ['comma', 'semicolon'] as const)
        for (const i of [rightOpen, leftOpen, open])
          for (const json of [
            ['List', 2, i],
            ['List', i, 2],
            ['List', 'x', ['Add', i, -1]],
            ['List', 2, ['Element', 'x', i]],
            ['Union', i, i],
            ['And', ['Element', 'x', i], ['Element', 'y', i]],
          ]) {
            const expr = ce.box(json as any);
            const latex = expr.toLatex({
              openIntervalStyle,
              intervalSeparatorStyle,
            });
            expect([latex, ce.parse(latex).json]).toEqual([latex, expr.json]);
          }
    }
  );
});
