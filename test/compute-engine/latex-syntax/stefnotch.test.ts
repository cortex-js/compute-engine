import { engine as ce } from '../../utils';

function parse(s: string) {
  return ce.parse(s);
}

describe('STEFNOTCH #9', () => {
  test('\\int_{\\placeholder{⬚}}^{\\placeholder{⬚}}3x', () => {
    expect(parse('\\int_{\\placeholder{⬚}}^{\\placeholder{⬚}}3x'))
      .toMatchInlineSnapshot(`
      [
        "Integrate",
        ["Function", ["Multiply", 3, "x"], "x"],
        [
          "Limits",
          "Nothing",
          ["Error", "expected-closing-delimiter", ["LatexString", "{⬚}"]],
          ["Error", "expected-closing-delimiter", ["LatexString", "{⬚}"]]
        ]
      ]
    `);
  });
});

describe('STEFNOTCH #10', () => {
  test('1/ \\displaystyle \\left(\\sin^{-1}\\left(x\\right)\\right)^{\\prime}', () => {
    expect(
      parse(
        '\\displaystyle \\left(\\sin^{-1}\\left(x\\right)\\right)^{\\prime}'
      )
    ).toMatchInlineSnapshot(`
      [
        "Annotated",
        ["Derivative", ["Function", ["Arcsin", "x"], "x"], 1],
        {dict: {mathStyle: "normal"}}
      ]
    `);
  });

  test('2/ 1^{\\sin(x)}', () => {
    expect(parse('1^{\\sin(x)}')).toMatchInlineSnapshot(`1`);
  });

  test('3/ 3\\text{hello}6', () => {
    expect(parse('3\\text{hello}6')).toMatchInlineSnapshot(
      `["Text", 3, "'hello'", 6]`
    );
  });

  test('4/ \\color{red}3', () => {
    expect(parse('\\color{red}3')).toMatchInlineSnapshot(
      `["Annotated", 3, {dict: {color: "red"}}]`
    );
  });

  test('4b/ \\color{blue}{x+y}', () => {
    expect(parse('\\color{blue}{x+y}')).toMatchInlineSnapshot(
      `["Annotated", ["Add", "x", "y"], {dict: {color: "blue"}}]`
    );
  });

  test('5/ \\ln(3)', () => {
    expect(parse('\\ln(3)')).toMatchInlineSnapshot(`["Ln", 3]`);
  });

  test('6/ f:[a,b]\\to\\R', () => {
    expect(parse('f:[a,b]\\to\\R')).toMatchInlineSnapshot(
      `["Colon", "f", ["To", ["List", "a", "b"], "RealNumbers"]]`
    );
  });

  test('6b/ x:\\R', () => {
    expect(parse('x:\\R')).toMatchInlineSnapshot(
      `["Colon", "x", "RealNumbers"]`
    );
  });

  test('7/ \\lim_{n\\to\\infty}3', () => {
    expect(parse('\\lim_{n\\to\\infty}3')).toMatchInlineSnapshot(
      `["Limit", ["Function", 3, "n"], "PositiveInfinity"]`
    );
  });

  test('8a/ \\mleft(x\\mright) parses like \\left(x\\right)', () => {
    expect(parse('\\mleft(x\\mright)')).toMatchInlineSnapshot(`x`);
  });

  test('8/ \\begin{cases} 3 & x < 5 \\\\ 7 & \\text{else} \\end{cases}', () => {
    expect(
      parse('\\begin{cases} 3 & x < 5 \\\\ 7 & \\text{else} \\end{cases}')
    ).toMatchInlineSnapshot(`["Which", ["Less", "x", 5], 3, "True", 7]`);
  });
});

describe('STEFNOTCH #12', () => {
  test('1/ e^{i\\pi\\text{nope!?\\lparen sum}}', () => {
    expect(parse('e^{i\\pi\\text{nope!?\\lparen sum}}')).toMatchInlineSnapshot(`
      [
        "Power",
        "ExponentialE",
        [
          "Error",
          ["ErrorCode", "incompatible-type", "'number'", "'string'"],
          ["Text", ["Complex", 0, 1], "Pi", "nope!?\\lparensum"]
        ]
      ]
    `);
  });
});

describe('STEFNOTCH #13', () => {
  test('1/ Q(\\varepsilon)\\coloneq\\lceil\\frac{4}{\\varepsilon^2}\\rceil', () => {
    expect(
      parse('Q(\\varepsilon)\\coloneq\\lceil\\frac{4}{\\varepsilon^2}\\rceil')
    ).toMatchInlineSnapshot(`
      [
        "Assign",
        "Q",
        [
          "Function",
          ["Ceil", ["Divide", 4, ["Square", "epsilonSymbol"]]],
          "epsilonSymbol"
        ]
      ]
    `);
  });

  test('2/ x_{1,2}=1,2', () => {
    // Delimiter is stripped from subscript expressions
    expect(parse('x_{1,2}=1,2')).toMatchInlineSnapshot(
      `["Pair", ["Equal", ["Subscript", "x", ["Sequence", 1, 2]], 1], 2]`
    );
  });

  test('3/  \\{1,2\\}', () => {
    expect(parse('\\{1,2\\}')).toMatchInlineSnapshot(`["Set", 1, 2]`);
  });

  test('4/ \\[1,2\\]', () => {
    expect(parse('[1,2]')).toMatchInlineSnapshot(`["List", 1, 2]`);
  });

  // The statement is ill-typed (`Equivalent` takes booleans, and `2/√n` is a
  // number), and boxing says so: the operand is wrapped in an
  // `incompatible-type` error, as `Sin("banana")` is.
  test('5/ \\frac{2}{\\sqrt{n}}\\Leftrightarrow n>\\frac{5}{n^2}', () => {
    expect(parse('\\frac{2}{\\sqrt{n}}\\Leftrightarrow n>\\frac{5}{n^2}'))
      .toMatchInlineSnapshot(`
      [
        "Equivalent",
        [
          "Error",
          ["ErrorCode", "incompatible-type", "'boolean'", "'number'"],
          ["Divide", 2, ["Sqrt", "n"]]
        ],
        ["Less", ["Divide", 5, ["Square", "n"]], "n"]
      ]
    `);
  });

  test('6/ |a_n|\\le\\frac{2}{\\sqrt{n}}\\Rightarrow a_n\\to0=0', () => {
    expect(parse('|a_n|\\le\\frac{2}{\\sqrt{n}}\\Rightarrow a_n\\to0=0'))
      .toMatchInlineSnapshot(`
      [
        "Implies",
        ["LessEqual", ["Abs", "a_n"], ["Divide", 2, ["Sqrt", "n"]]],
        ["Equal", ["To", "a_n", 0], 0]
      ]
    `);
  });

  // Note that the (\\mod) applies to the entire equation, not just the 11
  test('7/ 26\\equiv11(\\pmod5)', () => {
    expect(parse('3\\equiv5\\pmod7')).toMatchInlineSnapshot(
      `["Congruent", 3, 5, 7]`
    );
  });

  test('8/ a={displaystyle lim_{n\\toinfin}a_n}', () => {
    expect(parse('a={\\displaystyle \\lim_{n\\to \\infty}a_n}'))
      .toMatchInlineSnapshot(`
      [
        "Equal",
        "a",
        [
          "Annotated",
          ["Limit", ["Function", "a_n", "n"], "PositiveInfinity"],
          {dict: {mathStyle: "normal"}}
        ]
      ]
    `);
  });

  test('9/  \\forall x\\in\\C^2:|x|<0', () => {
    expect(parse('\\forall x\\in\\C^2:|x|<0')).toMatchInlineSnapshot(`
      [
        "ForAll",
        ["Element", "x", ["VectorSpace", "ComplexNumbers", 2]],
        ["Less", ["Abs", "x"], 0]
      ]
    `);
  });

  // Note: With tight quantifier scope (issue #263), \implies is now outside
  // the ForAll scope, matching standard FOL conventions where
  // \forall n: P(n) \implies Q(n) parses as (\forall n: P(n)) \implies Q(n)
  test('10/ \\forall n\\colon a_n\\le c_n\\le b_n\\implies\\lim_{n\\to\\infin}c_n=a', () => {
    expect(
      parse(
        '\\forall n\\colon a_n\\le c_n\\le b_n\\implies\\lim_{n\\to\\infin}c_n=a'
      )
    ).toMatchInlineSnapshot(`
      [
        "Implies",
        ["ForAll", "n", ["LessEqual", "a_n", "c_n", "b_n"]],
        [
          "Equal",
          ["Limit", ["Function", "c_n", "n"], "PositiveInfinity"],
          "a"
        ]
      ]
    `);
  });
});
