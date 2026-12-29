import { Expression } from '../../../src/math-json/types.ts';
import { ComputeEngine } from '../../../src/compute-engine';
import { engine as ce, evaluate, latex } from '../../utils';

describe('SUM parsing', () => {
  test('constant body (number literal)', () => {
    expect(ce.parse(`\\sum 3`)).toMatchInlineSnapshot(`["Sum", 3]`);
  });

  test('constant body (symbol)', () => {
    expect(ce.parse(`\\sum \\pi`)).toMatchInlineSnapshot(`["Sum", "Pi"]`);
  });

  test('constant body (expression)', () => {
    expect(ce.parse(`\\sum (1+\\pi)`)).toMatchInlineSnapshot(
      `["Sum", ["Add", 1, "Pi"]]`
    );
  });

  test('index with no lower or upper bounds', () => {
    expect(ce.parse(`\\sum_{k} (1+k)`)).toMatchInlineSnapshot(
      `["Sum", ["Add", "k", 1], ["Limits", "k", "Nothing", "Nothing"]]`
    );
  });

  test('indexes with no lower or upper bounds', () => {
    expect(ce.parse(`\\sum_{k,j} (j+k)`)).toMatchInlineSnapshot(`
      [
        "Sum",
        ["Add", "j", "k"],
        ["Limits", "k", "Nothing", "Nothing"],
        ["Limits", "j", "Nothing", "Nothing"]
      ]
    `);
  });

  test('indexes with no upper bounds', () => {
    expect(ce.parse(`\\sum_{k=1,j=2} (j+k)`)).toMatchInlineSnapshot(`
      [
        "Sum",
        ["Add", "j", "k"],
        ["Limits", "k", 1, "Nothing"],
        ["Limits", "j", 2, "Nothing"]
      ]
    `);
  });

  test('indexes with lower and upper bounds', () => {
    expect(ce.parse(`\\sum_{k = 1, j = 2}^{3 , 4} (j+k)`))
      .toMatchInlineSnapshot(`
      [
        "Sum",
        ["Add", "j", "k"],
        ["Limits", "k", 1, 3],
        ["Limits", "j", 2, 4]
      ]
    `);
  });

  test('indexes with lower and upper bounds as expressions', () => {
    expect(ce.parse(`\\sum_{k = a + 2^3, j = 2 + 3^2}^{3^2 , b} (j+k)`))
      .toMatchInlineSnapshot(`
      [
        "Sum",
        ["Add", "j", "k"],
        ["Limits", "k", ["Add", "a", 8], 9],
        ["Limits", "j", 11, "b"]
      ]
    `);
  });

  test('indexes with lower and missing upper bounds', () => {
    expect(ce.parse(`\\sum_{k = 1, j = 2}^{3} (j+k)`)).toMatchInlineSnapshot(`
      [
        "Sum",
        ["Add", "j", "k"],
        ["Limits", "k", 1, 3],
        ["Limits", "j", 2, "Nothing"]
      ]
    `);
  });

  test('INVALID indexes with lower and extra upper bounds', () => {
    expect(ce.parse(`\\sum_{k = 1, j = 2}^{3 , 4, 7} (j+k)`))
      .toMatchInlineSnapshot(`
      [
        "Sum",
        ["Add", "j", "k"],
        ["Limits", "k", 1, 3],
        ["Limits", "j", 2, 4]
      ]
    `);
  });

  test('i is a valid index (not imaginary unit)', () => {
    expect(ce.parse(`\\sum_{i=0}^{10}\\frac{i}{2}`)).toMatchInlineSnapshot(
      `["Sum", ["Multiply", ["Rational", 1, 2], "i"], ["Limits", "i", 0, 10]]`
    );
  });

  test('sum of a collection', () => {
    expect(
      ce.parse(`\\sum \\lbrack 1, 2, 3, 4, 5\\rbrack`)
    ).toMatchInlineSnapshot(`["Sum", ["List", 1, 2, 3, 4, 5]]`);
  });

  test('single range index', () => {
    expect(ce.parse(`\\sum_{n=0..10}n`)).toMatchInlineSnapshot(
      `["Sum", "n", ["Limits", "n", 0, 10]]`
    );
  });

  test('double range index', () => {
    expect(ce.parse(`\\sum_{n=0..10, m=1..7}(n+m)`)).toMatchInlineSnapshot(`
      [
        "Sum",
        ["Add", "m", "n"],
        ["Limits", "n", 0, 10],
        ["Limits", "m", 1, 7]
      ]
    `);
  });

  test('single range index with step', () => {
    expect(ce.parse(`\\sum_{n=0..2..10}n`)).toMatchInlineSnapshot(
      `["Sum", "n", ["Limits", "n", 0, 10]]`
    );
  });

  // The range `n=0..10` gives its own upper bound, so it takes no
  // superscript item, and the `2` is the upper bound of `m`.
  test('mix of a range and an equation with a superscript', () => {
    expect(ce.parse(`\\sum_{n=0..10, m=1}^{2}(n+m)`)).toMatchInlineSnapshot(`
      [
        "Sum",
        ["Add", "m", "n"],
        ["Limits", "n", 0, 10],
        ["Limits", "m", 1, 2]
      ]
    `);
  });

  test('double indexed collection index', () => {
    // Delimiter is stripped from subscript expressions
    expect(ce.parse(`\\sum_{n,m} k_{n,m}`)).toMatchInlineSnapshot(`
      [
        "Sum",
        ["Subscript", "k", ["Sequence", "n", "m"]],
        ["Limits", "n", "Nothing", "Nothing"],
        ["Limits", "m", "Nothing", "Nothing"]
      ]
    `);
  });

  test('parsing of summation with element in set', () => {
    expect(ce.parse(`\\sum_{n \\in \\{1,2,3\\}}n`)).toMatchInlineSnapshot(
      `["Sum", "n", ["Element", "n", ["Set", 1, 2, 3]]]`
    );
  });

  test('parsing of summation with element in symbol', () => {
    expect(ce.parse(`\\sum_{n \\in S}K_n`)).toMatchInlineSnapshot(
      `["Sum", "K_n", ["Element", "n", "S"]]`
    );
  });

  test('parsing of summation with element in List', () => {
    // [1,5] is now transformed to Interval in Element context (contextual parsing)
    // See contextual interval parsing: 2-element List/Tuple in set context becomes Interval
    expect(ce.parse(`\\sum_{n \\in [1,5]}n`)).toMatchInlineSnapshot(
      `["Sum", "n", ["Element", "n", ["Interval", 1, 5]]]`
    );
  });

  test('multi indexed summation with semicolon separator parses Element', () => {
    // Semicolon separated Element expressions are now parsed
    // N and D are treated as symbols (possibly sets)
    expect(ce.parse(`\\sum_{n \\in N; d \\in D} K`)).toMatchInlineSnapshot(
      `["Sum", "K", ["Element", "n", "N"], ["Element", "d", "D"]]`
    );
  });

  test('multi indexed summation with mixed syntax parses Element', () => {
    // Mixed syntax now parses the Element expression
    // D is treated as a symbol (possibly a set)
    expect(ce.parse(`\\sum_{n = 6; d \\in D} K`)).toMatchInlineSnapshot(
      `["Sum", "K", ["Limits", "n", 6, "Nothing"], ["Element", "d", "D"]]`
    );
  });

  test('UNSUPPORTED summation with inequality constraint', () => {
    // Inequality constraints like d != V are not currently applied during
    // evaluation. `!=` now parses as `NotEqual` (previously the `!` was eaten
    // as a factorial), so the constraint is carried on the `Element` but still
    // ignored by the summation.
    expect(ce.parse(`\\sum_{d \\in D, d != V} K`)).toMatchInlineSnapshot(
      `["Sum", "K", ["Element", "d", "D", ["NotEqual", "d", "V"]]]`
    );
  });

  // A chained `\le` range as the index set. Previously the index was not
  // recognized, so `i` fell through to the imaginary unit and no Limits were
  // built (`["Sum", ["Power", ["Complex", 0, 1], 2]]`).
  test('parsing of summation with `\\le` range', () => {
    expect(ce.parse(`\\sum_{1 \\le i \\le 10} i^2`)).toMatchInlineSnapshot(
      `["Sum", ["Square", "i"], ["Limits", "i", 1, 10]]`
    );
  });

  test('parsing of summation with one-sided `i \\le upper` range', () => {
    // Implied lower bound of 1.
    expect(ce.parse(`\\sum_{i \\le 10} i`)).toMatchInlineSnapshot(
      `["Sum", "i", ["Limits", "i", 1, 10]]`
    );
  });
});

describe('SUM evaluation', () => {
  test('testing evaluating layers of summations', () => {
    expect(evaluate(`\\sum_{n=0,m=4}^{4,8}{n+m}`)).toMatchInlineSnapshot(`200`);
  });

  test('two levels of summations', () => {
    expect(
      evaluate(`\\sum_{n=0}^{4}\\sum_{m=4}^{8}{n+m}`)
    ).toMatchInlineSnapshot(`200`);
  });

  test('more than two levels of summations', () => {
    expect(
      evaluate(`\\sum_{n=0}^{4}(\\sum_{m=4}^{8}(\\sum_{l=0}^{2}{n+m})+n)`)
    ).toMatchInlineSnapshot(`610`);
  });

  test('summation over a `\\le` range evaluates (1^2+…+10^2 = 385)', () => {
    expect(evaluate(`\\sum_{1 \\le i \\le 10} i^2`)).toMatchInlineSnapshot(`385`);
  });
});

describe('SUM with Element indexing set', () => {
  test('sum over finite set', () => {
    expect(evaluate(`\\sum_{n \\in \\{1,2,3\\}}n`)).toMatchInlineSnapshot(`6`);
  });

  test('sum of squares over finite set', () => {
    expect(
      evaluate(`\\sum_{n \\in \\{1,2,3\\}}n^2`)
    ).toMatchInlineSnapshot(`14`);
  });

  test('sum over List bracket notation', () => {
    // EL-1: [1,5] is now treated as Range(1,5) in Element context
    // so \sum_{n \in [1,5]}n = 1+2+3+4+5 = 15
    expect(evaluate(`\\sum_{n \\in [1,5]}n`)).toMatchInlineSnapshot(`15`);
  });

  test('sum over List bracket notation with formula', () => {
    // [1,4] treated as Range(1,4), sum of squares: 1+4+9+16 = 30
    expect(evaluate(`\\sum_{n \\in [1,4]}n^2`)).toMatchInlineSnapshot(`30`);
  });

  test('sum over Range via box', () => {
    // Use box() to create a proper Range-based Sum
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', ['Range', 1, 5]]]);
    expect(expr.evaluate().json).toBe(15);
  });

  test('product over finite set', () => {
    expect(
      evaluate(`\\prod_{k \\in \\{1,2,3,4\\}}k`)
    ).toMatchInlineSnapshot(`24`);
  });

  test('serialization of Sum with Element', () => {
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', ['Set', 1, 2, 3]]]);
    expect(expr.latex).toMatchInlineSnapshot(
      `\\sum_{n\\in \\lbrace1, 2, 3\\rbrace}n`
    );
  });

  test('serialization of Product with Element', () => {
    const expr = ce.expr([
      'Product',
      'k',
      ['Element', 'k', ['Set', 1, 2, 3, 4]],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(
      `\\prod_{k\\in \\lbrace1, 2, 3, 4\\rbrace}k`
    );
  });

  test('round-trip parse -> latex -> parse', () => {
    // The serializer writes a set as \lbrace…\rbrace and the parser reads
    // that spelling back, so a Set expression round-trips.
    const original = `\\sum_{n \\in \\{1,2,3\\}} n`;
    const parsed = ce.parse(original);
    const latex = parsed.latex;
    const reparsed = ce.parse(latex);
    expect(reparsed.json).toEqual(parsed.json);
  });

  // EL-6: Interval support with Open/Closed boundaries
  test('sum over closed Interval via box', () => {
    // Closed interval [1, 5] → iterates 1, 2, 3, 4, 5
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', ['Interval', 1, 5]]]);
    expect(expr.evaluate().json).toBe(15);
  });

  test('sum over half-open Interval (open start) via box', () => {
    // Interval (0, 5] → iterates 1, 2, 3, 4, 5
    const expr = ce.expr([
      'Sum',
      'n',
      ['Element', 'n', ['Interval', ['Open', 0], 5]],
    ]);
    expect(expr.evaluate().json).toBe(15);
  });

  test('sum over half-open Interval (open end) via box', () => {
    // Interval [1, 6) → iterates 1, 2, 3, 4, 5
    const expr = ce.expr([
      'Sum',
      'n',
      ['Element', 'n', ['Interval', 1, ['Open', 6]]],
    ]);
    expect(expr.evaluate().json).toBe(15);
  });

  test('sum over open Interval via box', () => {
    // Interval (0, 6) → iterates 1, 2, 3, 4, 5
    const expr = ce.expr([
      'Sum',
      'n',
      ['Element', 'n', ['Interval', ['Open', 0], ['Open', 6]]],
    ]);
    expect(expr.evaluate().json).toBe(15);
  });

  test('product over Interval via box', () => {
    // Interval [1, 4] → iterates 1, 2, 3, 4
    const expr = ce.expr([
      'Product',
      'k',
      ['Element', 'k', ['Interval', 1, 4]],
    ]);
    expect(expr.evaluate().json).toBe(24); // 1*2*3*4 = 24
  });
});

describe('EL-2: Multiple Element indexing sets', () => {
  // EL-2: Support comma-separated Element expressions like `\sum_{n \in S, m \in T}`

  test('parsing multiple Element indexing sets', () => {
    const expr = ce.parse('\\sum_{n \\in \\{1,2\\}, m \\in \\{3,4\\}} (n+m)');
    // Should parse both Element expressions
    expect(expr.json).toMatchObject([
      'Sum',
      expect.anything(), // body
      ['Element', 'n', expect.anything()],
      ['Element', 'm', expect.anything()],
    ]);
  });

  test('evaluating sum with two Element indexing sets', () => {
    // Sum of (n+m) for n in {1,2} and m in {3,4}
    // = (1+3) + (1+4) + (2+3) + (2+4) = 4 + 5 + 5 + 6 = 20
    const expr = ce.expr([
      'Sum',
      ['Add', 'n', 'm'],
      ['Element', 'n', ['Set', 1, 2]],
      ['Element', 'm', ['Set', 3, 4]],
    ]);
    expect(expr.evaluate().json).toBe(20);
  });

  test('evaluating product with two Element indexing sets', () => {
    // Product of (n*m) for n in {1,2} and m in {3,4}
    // = (1*3) * (1*4) * (2*3) * (2*4) = 3 * 4 * 6 * 8 = 576
    const expr = ce.expr([
      'Product',
      ['Multiply', 'n', 'm'],
      ['Element', 'n', ['Set', 1, 2]],
      ['Element', 'm', ['Set', 3, 4]],
    ]);
    expect(expr.evaluate().json).toBe(576);
  });

  test('mixing Element and Range indexing sets', () => {
    // Sum for n in {1,2} and m from 1 to 2
    // = (1+1) + (1+2) + (2+1) + (2+2) = 2 + 3 + 3 + 4 = 12
    const expr = ce.expr([
      'Sum',
      ['Add', 'n', 'm'],
      ['Element', 'n', ['Set', 1, 2]],
      ['Limits', 'm', 1, 2],
    ]);
    expect(expr.evaluate().json).toBe(12);
  });

  test('serialization of multiple Element indexing sets', () => {
    const expr = ce.expr([
      'Sum',
      ['Add', 'n', 'm'],
      ['Element', 'n', 'S'],
      ['Element', 'm', 'T'],
    ]);
    const latex = expr.latex;
    // Should serialize with both \in expressions
    expect(latex).toContain('n\\in S');
    expect(latex).toContain('m\\in T');
  });
});

describe('EL-3: Condition/Filter Support in Element Expressions', () => {
  // EL-3: Support conditions like `\sum_{n \in S, n > 0}` where the condition
  // filters the values from the set

  test('parsing Element with Greater condition', () => {
    const ce2 = new ComputeEngine();
    const expr = ce2.parse('\\sum_{n \\in S, n > 0} n');
    // Should parse with condition attached to Element
    expect(expr.json).toMatchObject([
      'Sum',
      'n',
      ['Element', 'n', 'S', expect.anything()], // condition is 4th element
    ]);
  });

  test('parsing Element with GreaterEqual condition', () => {
    const ce2 = new ComputeEngine();
    const expr = ce2.parse('\\sum_{n \\in S, n \\ge 2} n');
    expect(expr.json).toMatchObject([
      'Sum',
      'n',
      ['Element', 'n', 'S', expect.anything()],
    ]);
  });

  test('parsing Element with Less condition', () => {
    const ce2 = new ComputeEngine();
    const expr = ce2.parse('\\sum_{n \\in S, n < 0} n');
    expect(expr.json).toMatchObject([
      'Sum',
      'n',
      ['Element', 'n', 'S', expect.anything()],
    ]);
  });

  test('sum with condition n > 0 filters positive values', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('S', ce2.expr(['Set', 1, 2, 3, -1, -2]));
    const expr = ce2.parse('\\sum_{n \\in S, n > 0} n');
    // Should sum only 1+2+3 = 6
    expect(expr.evaluate().json).toBe(6);
  });

  test('sum with condition n >= 2 filters values >= 2', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('S', ce2.expr(['Set', 1, 2, 3, 4, 5, -1, -2]));
    const expr = ce2.parse('\\sum_{n \\in S, n \\ge 2} n');
    // Should sum only 2+3+4+5 = 14
    expect(expr.evaluate().json).toBe(14);
  });

  test('sum with condition n < 0 filters negative values', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('S', ce2.expr(['Set', 1, 2, 3, -1, -2, -3]));
    const expr = ce2.parse('\\sum_{n \\in S, n < 0} n');
    // Should sum only -1-2-3 = -6
    expect(expr.evaluate().json).toBe(-6);
  });

  test('product with condition n > 0', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('S', ce2.expr(['Set', 1, 2, 3, 4, -1, -2]));
    const expr = ce2.parse('\\prod_{n \\in S, n > 0} n');
    // Should multiply only 1*2*3*4 = 24
    expect(expr.evaluate().json).toBe(24);
  });

  test('condition with explicit inline set', () => {
    const ce2 = new ComputeEngine();
    const expr = ce2.expr([
      'Sum',
      'n',
      ['Element', 'n', ['Set', 1, 2, 3, -1, -2], ['Greater', 'n', 0]],
    ]);
    // Should sum only 1+2+3 = 6
    expect(expr.evaluate().json).toBe(6);
  });

  // A condition that reads a symbol with no value is neither True nor False
  // at a value of the domain: the filtered domain is not known, and the sum
  // stays unevaluated. Before, such a value was dropped as if the condition
  // were False, and the sum gave 0 for every x.
  test('condition independent of the index that reads an unknown stays unevaluated', () => {
    const ce2 = new ComputeEngine();
    const expr = ce2.expr([
      'Sum',
      'k',
      ['Element', 'k', ['Set', 1, 2, 3], ['Greater', 'x', 0]],
    ]);
    expect(expr.evaluate().json).toEqual(expr.json);
    ce2.assign('x', 1);
    expect(expr.evaluate().json).toBe(6);
    ce2.assign('x', -1);
    expect(expr.evaluate().json).toBe(0);
  });

  test('condition on the index that reads an unknown stays unevaluated', () => {
    const ce2 = new ComputeEngine();
    const sum = ce2.expr([
      'Sum',
      'k',
      ['Element', 'k', ['Set', 1, 2, 3], ['Greater', 'k', 'x']],
    ]);
    expect(sum.evaluate().operator).toBe('Sum');
    const product = ce2.expr([
      'Product',
      'k',
      ['Element', 'k', ['Range', 1, 4], ['Greater', 'k', 'x']],
    ]);
    expect(product.evaluate().operator).toBe('Product');
    ce2.assign('x', 1);
    expect(sum.evaluate().json).toBe(5);
    expect(product.evaluate().json).toBe(24);
  });

  // An absent verdict reads as False, as the condition of an `If` does: the
  // mask list is shorter than the domain, so `At` gives Missing at k = 3.
  test('an absent condition drops the value', () => {
    const ce2 = new ComputeEngine();
    const expr = ce2.expr([
      'Sum',
      'k',
      [
        'Element',
        'k',
        ['Range', 1, 3],
        ['At', ['List', 'True', 'False'], 'k'],
      ],
    ]);
    expect(expr.evaluate().json).toBe(1);
  });
});

// The LaTeX of a `Sum` or `Product` over an `Element` clause with a condition
// writes the condition after the clause, and the parser reads it back as the
// condition of that clause. Before, the condition was left out, so
// `\sum_{k\in \lbrace1, 2, 3\rbrace}k` parsed again gave 6 instead of 5.
describe('LaTeX round trip of a condition in an Element clause', () => {
  test('the condition is written after the clause', () => {
    const expr = ce.expr([
      'Sum',
      'k',
      ['Element', 'k', ['Set', 1, 2, 3], ['Greater', 'k', 1]],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(
      `\\sum_{k\\in \\lbrace1, 2, 3\\rbrace, 1\\lt k}k`
    );
    expect(ce.parse(expr.latex).evaluate().json).toBe(5);
  });

  const conditions: [string, Expression][] = [
    ['Greater', ['Greater', 'k', 1]],
    ['GreaterEqual', ['GreaterEqual', 'k', 2]],
    ['LessEqual', ['LessEqual', 'k', 4]],
    ['NotEqual', ['NotEqual', 'k', 2]],
    ['And', ['And', ['Greater', 'k', 1], ['Less', 'k', 5]]],
    ['Or', ['Or', ['Less', 'k', 2], ['Greater', 'k', 4]]],
    ['Not', ['Not', ['Equal', 'k', 3]]],
    ['a chain', ['Less', 1, 'k', 5]],
    ['Equal on the index', ['Equal', 'k', 3]],
    ['Equal on an expression', ['Equal', ['Mod', 'k', 2], 0]],
    ['a predicate', ['IsPrime', 'k']],
    ['Element on the index', ['Element', 'k', ['Set', 2, 3]]],
  ];
  for (const [name, condition] of conditions) {
    for (const op of ['Sum', 'Product']) {
      test(`${op}, ${name}: the LaTeX parsed again gives the same value`, () => {
        const expr = ce.expr([
          op,
          'k',
          ['Element', 'k', ['Set', 1, 2, 3, 4, 5, 6], condition],
        ]);
        const reparsed = ce.parse(expr.latex);
        expect(reparsed.isSame(expr)).toBe(true);
        expect(reparsed.evaluate().json).toEqual(expr.evaluate().json);
      });
    }
  }

  test('a condition on each of two clauses', () => {
    const expr = ce.expr([
      'Sum',
      ['Multiply', 'i', 'j'],
      ['Element', 'i', ['Set', 1, 2, 3], ['Greater', 'i', 1]],
      ['Element', 'j', ['Set', 1, 2], ['Less', 'j', 2]],
    ]);
    const reparsed = ce.parse(expr.latex);
    expect(reparsed.isSame(expr)).toBe(true);
    expect(reparsed.evaluate().json).toBe(5);
  });

  // A condition that the parser could read as a new indexing set is written
  // in parentheses.
  test('a condition on another symbol is written in parentheses', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('p', 'boolean');
    const cases: [Expression, string][] = [
      [['Equal', 'x', 1], '\\sum_{k\\in \\lbrace1, 2, 3\\rbrace, (x=1)}k'],
      ['p', '\\sum_{k\\in \\lbrace1, 2, 3\\rbrace, (p)}k'],
    ];
    for (const [condition, latex] of cases) {
      const expr = ce2.expr([
        'Sum',
        'k',
        ['Element', 'k', ['Set', 1, 2, 3], condition],
      ]);
      expect(expr.latex).toBe(latex);
      expect(ce2.parse(expr.latex).isSame(expr)).toBe(true);
    }
    ce2.assign('x', 1);
    ce2.assign('p', true);
    const sum = ce2.expr([
      'Sum',
      'k',
      ['Element', 'k', ['Set', 1, 2, 3], ['Equal', 'x', 1]],
    ]);
    expect(ce2.parse(sum.latex).evaluate().json).toBe(6);
  });

  // A bare number after the clause is a bound with no index, not a
  // condition. The superscript is its upper bound: the clause `k\in S`
  // takes none.
  test('a number after the clause stays a bound with no index', () => {
    expect(ce.parse('\\sum_{k\\in S, 1}^{n} k').json).toEqual([
      'Sum',
      'k',
      ['Element', 'k', 'S'],
      ['Limits', 'Nothing', 1, 'n'],
    ]);
  });

  // An item that binds another index stays a new indexing set.
  test('an item that binds another index is a new clause', () => {
    expect(
      ce.parse('\\sum_{k\\in \\lbrace1,2\\rbrace, j\\in\\lbrace 3,4\\rbrace} kj')
        .json
    ).toMatchInlineSnapshot(`
      [
        Sum,
        [
          Multiply,
          j,
          k,
        ],
        [
          Element,
          k,
          [
            Set,
            1,
            2,
          ],
        ],
        [
          Element,
          j,
          [
            Set,
            3,
            4,
          ],
        ],
      ]
    `);
  });
});

// Every item after an `Element` clause that reads as a condition is a
// condition of that clause, and two or more are joined with `And`. A clause
// with a second condition dropped would sum over every `k>1`, with no message
// that `k<3` was left out.
describe('two or more conditions after an Element clause', () => {
  test('two conditions are joined with And', () => {
    const expr = ce.parse('\\sum_{k\\in \\lbrace1,2,3\\rbrace, k>1, k<3} k');
    expect(expr.json).toEqual([
      'Sum',
      'k',
      [
        'Element',
        'k',
        ['Set', 1, 2, 3],
        ['And', ['Less', 1, 'k'], ['Less', 'k', 3]],
      ],
    ]);
    expect(expr.evaluate().json).toBe(2);
  });

  test('three conditions, on a product', () => {
    const expr = ce.parse(
      '\\prod_{k\\in \\lbrace1,2,3,4,5\\rbrace, k>1, k<5, k\\ne 3} k'
    );
    expect(expr.evaluate().json).toBe(8);
  });

  test('the LaTeX parsed again gives the same sum', () => {
    const expr = ce.parse('\\sum_{k\\in \\lbrace1,2,3\\rbrace, k>1, k<3} k');
    expect(expr.latex).toMatchInlineSnapshot(
      `\\sum_{k\\in \\lbrace1, 2, 3\\rbrace, 1\\lt k\\land k\\lt3}k`
    );
    const reparsed = ce.parse(expr.latex);
    expect(reparsed.isSame(expr)).toBe(true);
    expect(reparsed.evaluate().json).toBe(2);
  });

  test('a new clause after the conditions starts a new indexing set', () => {
    const expr = ce.parse(
      '\\sum_{k\\in \\lbrace1,2,3\\rbrace, k>1, k<3, j\\in\\lbrace1,2\\rbrace, j<2, j>0} kj'
    );
    expect(expr.json).toEqual([
      'Sum',
      ['Multiply', 'j', 'k'],
      [
        'Element',
        'k',
        ['Set', 1, 2, 3],
        ['And', ['Less', 1, 'k'], ['Less', 'k', 3]],
      ],
      ['Element', 'j', ['Set', 1, 2], ['And', ['Less', 'j', 2], ['Less', 0, 'j']]],
    ]);
    expect(expr.evaluate().json).toBe(2);
  });

  // A bare number is a bound with no index, so it ends the conditions.
  test('a number after the conditions is a bound, not a condition', () => {
    expect(ce.parse('\\sum_{k\\in S, k>1, k<5, 1} k').json).toEqual([
      'Sum',
      'k',
      ['Element', 'k', 'S', ['And', ['Less', 1, 'k'], ['Less', 'k', 5]]],
      ['Limits', 'Nothing', 1, 'Nothing'],
    ]);
  });
});

// The superscript items are the upper bounds, in order, of the ranges whose
// subscript item gives no upper bound. A clause `k\in S` and its conditions
// take no superscript item, so in `\sum_{k\in S, j=1}^{3}` the `3` is the
// upper bound of `j`. A pairing by position would give the `3` to the clause
// `k\in S`, and the sum would have no value.
describe('upper bounds of a sum over a set and a range', () => {
  test('the range after an Element clause keeps its upper bound', () => {
    const expr = ce.expr([
      'Sum',
      ['Multiply', 'k', 'j'],
      ['Element', 'k', ['Set', 1, 2, 3]],
      ['Tuple', 'j', 1, 3],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(
      `\\sum_{k\\in \\lbrace1, 2, 3\\rbrace, j=1}^3jk`
    );
    expect(expr.evaluate().json).toBe(36);
    const reparsed = ce.parse(expr.latex);
    expect(reparsed.json).toEqual([
      'Sum',
      ['Multiply', 'j', 'k'],
      ['Element', 'k', ['Set', 1, 2, 3]],
      ['Limits', 'j', 1, 3],
    ]);
    expect(reparsed.isSame(expr)).toBe(true);
    expect(reparsed.evaluate().json).toBe(36);
  });

  test('the condition of the clause takes no upper bound', () => {
    const expr = ce.expr([
      'Sum',
      ['Multiply', 'k', 'j'],
      ['Element', 'k', ['Set', 1, 2, 3], ['Greater', 'k', 1]],
      ['Tuple', 'j', 1, 3],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(
      `\\sum_{k\\in \\lbrace1, 2, 3\\rbrace, 1\\lt k, j=1}^3jk`
    );
    expect(expr.evaluate().json).toBe(30);
    const reparsed = ce.parse(expr.latex);
    expect(reparsed.isSame(expr)).toBe(true);
    expect(reparsed.evaluate().json).toBe(30);
  });

  test('ranges and Element clauses in any order', () => {
    expect(
      ce.parse(
        '\\sum_{k\\in \\lbrace1,2\\rbrace, j=1, m\\in\\lbrace1,2\\rbrace, l=1}^{2, 3} jklm'
      ).json
    ).toEqual([
      'Sum',
      ['Multiply', 'j', 'k', 'l', 'm'],
      ['Element', 'k', ['Set', 1, 2]],
      ['Limits', 'j', 1, 2],
      ['Element', 'm', ['Set', 1, 2]],
      ['Limits', 'l', 1, 3],
    ]);
    // The range first: it takes the superscript item, and the clause none.
    expect(
      ce.parse('\\sum_{j=1, k\\in \\lbrace1,2,3\\rbrace}^{3} jk').json
    ).toEqual([
      'Sum',
      ['Multiply', 'j', 'k'],
      ['Limits', 'j', 1, 3],
      ['Element', 'k', ['Set', 1, 2, 3]],
    ]);
  });

  test('a product over a set and a range', () => {
    const expr = ce.parse('\\prod_{k\\in \\lbrace1,2\\rbrace, j=1}^{3} (j+k)');
    expect(expr.json).toEqual([
      'Product',
      ['Add', 'j', 'k'],
      ['Element', 'k', ['Set', 1, 2]],
      ['Limits', 'j', 1, 3],
    ]);
    expect(expr.evaluate().json).toBe(1440);
  });

  // A range that gives its upper bound in the subscript takes no superscript
  // item, so the superscript is the upper bound of the next range.
  test('a range with its own upper bound takes no superscript item', () => {
    for (const latex of [
      '\\sum_{1\\le i\\le 3, j=1}^{2} ij',
      '\\sum_{i=1..3, j=1}^{2} ij',
      '\\sum_{i\\le 3, j=1}^{2} ij',
    ]) {
      const expr = ce.parse(latex);
      expect(expr.json).toEqual([
        'Sum',
        ['Multiply', 'i', 'j'],
        ['Limits', 'i', 1, 3],
        ['Limits', 'j', 1, 2],
      ]);
      expect(expr.evaluate().json).toBe(18);
    }
  });

  test('two ranges and two upper bounds pair in order', () => {
    expect(ce.parse('\\sum_{i=1, j=1}^{10, 20} ij').json).toEqual([
      'Sum',
      ['Multiply', 'i', 'j'],
      ['Limits', 'i', 1, 10],
      ['Limits', 'j', 1, 20],
    ]);
  });

  // An upper bound with no range to take it is not used.
  test('a superscript item with no range is not used', () => {
    expect(ce.parse('\\sum_{k\\in \\lbrace1,2\\rbrace}^{3} k').json).toEqual([
      'Sum',
      'k',
      ['Element', 'k', ['Set', 1, 2]],
    ]);
    expect(ce.parse('\\sum_{i=1}^{3, 4} i').json).toEqual([
      'Sum',
      'i',
      ['Limits', 'i', 1, 3],
    ]);
  });

  // A range with no upper bound before a range with one has no superscript
  // item to keep its place, so the serializer writes nested operators. The
  // LaTeX parses as the nested sum, which has the same meaning.
  test('a range with no upper bound before a range with one', () => {
    const expr = ce.box([
      'Sum',
      ['Multiply', 'i', 'j'],
      ['Limits', 'i', 1, 'Nothing'],
      ['Limits', 'j', 1, 3],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(`\\sum_{i=1}\\sum_{j=1}^3ij`);
    expect(ce.parse(expr.latex).json).toEqual([
      'Sum',
      ['Sum', ['Multiply', 'i', 'j'], ['Limits', 'j', 1, 3]],
      ['Limits', 'i', 1, 'Nothing'],
    ]);
  });

  test('an upper bound with no subscript item before a range', () => {
    const expr = ce.box([
      'Sum',
      'j',
      ['Limits', 'Nothing', 'Nothing', 5],
      ['Limits', 'j', 1, 3],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(`\\sum^5\\sum_{j=1}^3j`);
    expect(ce.parse(expr.latex).json).toEqual([
      'Sum',
      ['Sum', 'j', ['Limits', 'j', 1, 3]],
      ['Limits', 'Nothing', 'Nothing', 5],
    ]);
  });

  test('nested operators only where the pairing needs them', () => {
    const expr = ce.box([
      'Product',
      ['Multiply', 'i', 'j', 'k', 'm'],
      ['Limits', 'i', 1, 'Nothing'],
      ['Limits', 'j', 1, 3],
      ['Element', 'k', ['Set', 1, 2]],
      ['Limits', 'm', 1, 'Nothing'],
    ]);
    expect(expr.latex).toMatchInlineSnapshot(
      `\\prod_{i=1}\\prod_{j=1, k\\in \\lbrace1, 2\\rbrace, m=1}^3ijkm`
    );
    expect(ce.parse(expr.latex).json).toEqual([
      'Product',
      [
        'Product',
        ['Multiply', 'i', 'j', 'k', 'm'],
        ['Limits', 'j', 1, 3],
        ['Element', 'k', ['Set', 1, 2]],
        ['Limits', 'm', 1, 'Nothing'],
      ],
      ['Limits', 'i', 1, 'Nothing'],
    ]);
  });
});

describe('EL-5: Non-enumerable domains stay symbolic', () => {
  // EL-5: When the domain cannot be enumerated, the expression should
  // remain symbolic instead of returning NaN

  test('sum over unknown symbol stays symbolic', () => {
    // S is an unknown symbol, could be a finite set but we can't determine
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', 'S']]);
    const result = expr.evaluate();
    // Should stay symbolic, not become NaN
    expect(result.operator).toBe('Sum');
    expect(result.isNaN).not.toBe(true);
  });

  test('product over unknown symbol stays symbolic', () => {
    const expr = ce.expr(['Product', 'k', ['Element', 'k', 'T']]);
    const result = expr.evaluate();
    expect(result.operator).toBe('Product');
    expect(result.isNaN).not.toBe(true);
  });

  // EL-4: NonNegativeIntegers and PositiveIntegers can be converted to Limits
  // and will iterate (capped at MAX_ITERATION), so they evaluate to numbers
  // Other infinite sets (Integers, Reals) that can't be iterated stay symbolic

  test('sum over Integers (infinite set) stays symbolic', () => {
    // Integers is bidirectional, cannot be converted to forward iteration
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', 'Integers']]);
    const result = expr.evaluate();
    expect(result.operator).toBe('Sum');
    expect(result.isNaN).not.toBe(true);
  });

  test('sum over Reals (infinite set) stays symbolic', () => {
    // Reals is non-countable, cannot be iterated
    const expr = ce.expr(['Sum', 'x', ['Element', 'x', 'Reals']]);
    const result = expr.evaluate();
    expect(result.operator).toBe('Sum');
    expect(result.isNaN).not.toBe(true);
  });

  test('sum over NegativeIntegers (infinite set) stays symbolic', () => {
    // NegativeIntegers goes in the negative direction, can't be forward iterated
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', 'NegativeIntegers']]);
    const result = expr.evaluate();
    expect(result.operator).toBe('Sum');
    expect(result.isNaN).not.toBe(true);
  });

  test('sum over symbolic Range stays symbolic', () => {
    // Range with symbolic bounds cannot be enumerated
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', ['Range', 1, 'a']]]);
    const result = expr.evaluate();
    expect(result.operator).toBe('Sum');
    expect(result.isNaN).not.toBe(true);
  });

  test('sum over symbolic Interval stays symbolic', () => {
    // Interval with symbolic bounds cannot be enumerated
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', ['Interval', 0, 'b']]]);
    const result = expr.evaluate();
    expect(result.operator).toBe('Sum');
    expect(result.isNaN).not.toBe(true);
  });
});

describe('EL-4 (revised): Infinite series with Element notation', () => {
  // EL-4 (revised 2026-07-05): an infinite domain has no exact value by
  // truncation, so exact `evaluate()` stays SYMBOLIC and `.N()` owns the
  // (capped, truncated) numeric path. NonNegativeIntegers/PositiveIntegers
  // are converted to Limits form and iterated under `.N()` only.

  test('sum over NonNegativeIntegers stays symbolic under evaluate()', () => {
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', 'NonNegativeIntegers']]);
    const result = expr.evaluate();
    expect(result.operator).toBe('Sum');
    expect(result.isNaN).not.toBe(true);
  }, 15000);

  test('a DIVERGENT sum over NonNegativeIntegers stays unevaluated under N()', () => {
    // Σ n diverges: it has no finite value, so `.N()` keeps it symbolic
    // (ruled 2026-08-14 — the previous behavior, answering the truncated
    // partial sum at the iteration cap, was a silently wrong number).
    const expr = ce.expr(['Sum', 'n', ['Element', 'n', 'NonNegativeIntegers']]);
    const result = expr.N();
    expect(result.operator).toBe('Sum');
  }, 15000);

  test('a DIVERGENT product over PositiveIntegers stays unevaluated under both modes', () => {
    // Π k diverges — same ruling as the divergent sum above.
    const expr = ce.expr([
      'Product',
      'k',
      ['Element', 'k', 'PositiveIntegers'],
    ]);
    expect(expr.evaluate().operator).toBe('Product');
    expect(expr.N().operator).toBe('Product');
  }, 15000);

  test('convergent series over PositiveIntegers gives reasonable approximation under N()', () => {
    // Sum 1/n^2 from 1 to infinity approaches π²/6 ≈ 1.6449
    const expr = ce.expr([
      'Sum',
      ['Power', 'n', -2],
      ['Element', 'n', 'PositiveIntegers'],
    ]);
    const result = expr.N();
    expect(result.isNumber).toBe(true);
    const value = result.re;
    expect(typeof value).toBe('number');
    expect(value).toBeGreaterThan(1.6);
    expect(value).toBeLessThan(1.7);
  }, 30000);

  // Regression: an infinite (capped) domain must be accumulated *numerically*
  // under `.N()`. Accumulating Σ 1/n² exactly builds a rational whose
  // denominator is the LCM of 10⁴ squares — an intractable bigint that hung
  // the thread (the Element iteration also bypassed the engine deadline, so
  // `run()` never cancelled).
  // The pass/fail assertion is the RESULT, not elapsed time: returning an
  // unevaluated `Sum` is only reachable through the capped, numeric
  // accumulation path, so the exact-bigint hang cannot produce it. The jest
  // per-test timeout below is a deliberately generous hang backstop (the run
  // takes well under a second on an idle machine); it is not a performance
  // budget, so it must never be tightened to the observed duration.
  test('divergent series over PositiveIntegers terminates under N() (does not hang)', () => {
    const expr = ce.expr([
      'Sum',
      ['Power', 'n', -1], // harmonic series — diverges
      ['Element', 'n', 'PositiveIntegers'],
    ]);
    const result = expr.N();
    // Stays unevaluated (ruled 2026-08-14 — the truncated partial sum it
    // used to answer was a silently wrong number).
    expect(result.operator).toBe('Sum');
  }, 30000);

  test('infinite series with a symbolic body stays symbolic under both modes', () => {
    // Σ xⁿ has a free variable beyond the index, so a truncated partial value
    // is meaningless: keep it symbolic instead of building a 10⁴-term polynomial.
    const expr = ce.expr([
      'Sum',
      ['Power', 'x', 'n'],
      ['Element', 'n', 'NonNegativeIntegers'],
    ]);
    expect(expr.evaluate().operator).toBe('Sum');
    expect(expr.N().operator).toBe('Sum');
  }, 10000);

  test('convergent series with traditional infinite bounds: exact evaluate, numeric N()', () => {
    // Σ_{n=1}^{∞} 1/n² — `.evaluate()` returns the exact closed form π²/6
    // (p-series → ζ(s), 2026-07-10); `.N()` gives the numeric value (the
    // exact accumulation used to exceed the deadline and throw).
    const expr = ce.parse('\\sum_{n=1}^{\\infty} \\frac{1}{n^2}');
    expect(expr.evaluate().json).toEqual([
      'Divide',
      ['Power', 'Pi', 2],
      6,
    ]);
    const result = expr.N();
    expect(result.isNumber).toBe(true);
    expect(result.re).toBeGreaterThan(1.6);
    expect(result.re).toBeLessThan(1.7);
  }, 30000);

  test('convergent series with no closed form stays symbolic under evaluate()', () => {
    // Σ_{n=1}^{∞} 1/(n²+1) has no known closed form in the engine — exact
    // `evaluate()` stays symbolic; `.N()` owns the numeric path
    // (≈ (π·coth π − 1)/2 ≈ 1.07667).
    const expr = ce.parse('\\sum_{n=1}^{\\infty} \\frac{1}{n^2+1}');
    expect(expr.evaluate().operator).toBe('Sum');
    const result = expr.N();
    expect(result.isNumber).toBe(true);
    expect(result.re).toBeGreaterThan(1.07);
    expect(result.re).toBeLessThan(1.08);
  }, 30000);
});

describe('PRODUCT', () => {
  test('k is an Integer (as the index) and used a a Number (in the fraction)', () => {
    expect(evaluate(`\\prod_{k=1}^{10}\\frac{k}{2}`)).toMatchInlineSnapshot(
      `["Rational", 14175, 4]`
    );
  });

  test('i is a valid index', () => {
    expect(evaluate(`\\prod_{i=1}^{10}\\frac{i}{2}`)).toMatchInlineSnapshot(
      `["Rational", 14175, 4]`
    );
  });

  test('product of a collection', () => {
    expect(
      evaluate(`\\prod \\lbrack 1, 2, 3, 4, 5\\rbrack`)
    ).toMatchInlineSnapshot(`120`);
  });

  test('testing the evaluation of products (pis)', () => {
    expect(evaluate(`\\prod_{n=1}^{4}n`)).toMatchInlineSnapshot(`24`);
  });

  test('testing the evaluation of more than two levels of products (pis)', () => {
    expect(
      evaluate(`\\prod_{n=1}^{2}\\prod_{m=1}^{3}nm`)
    ).toMatchInlineSnapshot(`288`);
  });
});

describe('GCD/LCM parsing', () => {
  test('\\gcd with \\left( \\right) delimiters', () => {
    expect(ce.parse('\\gcd\\left(24,37\\right)')).toMatchInlineSnapshot(
      `["GCD", 24, 37]`
    );
  });

  test('\\gcd with regular parentheses', () => {
    expect(ce.parse('\\gcd(24,37)')).toMatchInlineSnapshot(`["GCD", 24, 37]`);
  });

  test('\\operatorname{gcd}', () => {
    expect(ce.parse('\\operatorname{gcd}(24,37)')).toMatchInlineSnapshot(
      `["GCD", 24, 37]`
    );
  });

  test('\\lcm with \\left( \\right) delimiters', () => {
    expect(ce.parse('\\lcm\\left(24,37\\right)')).toMatchInlineSnapshot(
      `["LCM", 24, 37]`
    );
  });

  test('\\lcm with regular parentheses', () => {
    expect(ce.parse('\\lcm(24,37)')).toMatchInlineSnapshot(`["LCM", 24, 37]`);
  });

  test('\\operatorname{lcm}', () => {
    expect(ce.parse('\\operatorname{lcm}(24,37)')).toMatchInlineSnapshot(
      `["LCM", 24, 37]`
    );
  });
});

describe('POWER', () => {
  test('Power Invalid forms', () => {
    expect(latex(['Power'])).toMatchInlineSnapshot(
      `\\error{\\blacksquare}^{\\error{\\blacksquare}}`
    );
    expect(
      latex(['Power', null as unknown as Expression])
    ).toMatchInlineSnapshot(`\\error{\\blacksquare}^{\\error{\\blacksquare}}`);
    expect(
      latex(['Power', undefined as unknown as Expression])
    ).toMatchInlineSnapshot(`\\error{\\blacksquare}^{\\error{\\blacksquare}}`);
    expect(latex(['Power', 1])).toMatchInlineSnapshot(
      `1^{\\error{\\blacksquare}}`
    );
    expect(latex(['Power', NaN])).toMatchInlineSnapshot(
      `\\operatorname{NaN}^{\\error{\\blacksquare}}`
    );
    expect(latex(['Power', Infinity])).toMatchInlineSnapshot(
      `\\infty^{\\error{\\blacksquare}}`
    );
  });
});

describe('FRACTION mixed braced/unbraced arguments', () => {
  test('unbraced numerator, braced denominator', () => {
    expect(ce.parse('\\frac1{-1}')).toMatchInlineSnapshot(`-1`);
  });

  test('braced numerator, unbraced denominator', () => {
    expect(ce.parse('\\frac{900}7')).toMatchInlineSnapshot(
      `["Rational", 900, 7]`
    );
  });

  test('both unbraced', () => {
    expect(ce.parse('\\frac12')).toMatchInlineSnapshot(`["Rational", 1, 2]`);
  });

  test('both braced', () => {
    expect(ce.parse('\\frac{1}{2}')).toMatchInlineSnapshot(
      `["Rational", 1, 2]`
    );
  });

  test('space after command, both unbraced', () => {
    expect(ce.parse('\\frac 12')).toMatchInlineSnapshot(`["Rational", 1, 2]`);
  });

  test('empty groups report missing at each group', () => {
    expect(ce.parse('\\frac{}{}')).toMatchInlineSnapshot(
      `["Divide", ["Error", "'missing'"], ["Error", "'missing'"]]`
    );
  });

  test('Leibniz derivative notation is untouched', () => {
    expect(ce.parse('\\frac{d}{dx}f')).toMatchInlineSnapshot(
      `["Apply", ["D", "f"], "x"]`
    );
    expect(ce.parse('\\frac{\\partial f}{\\partial x}')).toMatchInlineSnapshot(
      `["Apply", ["D", "f"], "x"]`
    );
    expect(ce.parse('\\frac{d^2}{dx^2}f')).toMatchInlineSnapshot(
      `["Apply", ["D", ["D", "f"]], "x"]`
    );
  });
});

describe('BINOMIAL parsing', () => {
  test('braced top, unbraced bottom', () => {
    expect(ce.parse('\\binom{n}k')).toMatchInlineSnapshot(
      `["Binomial", "n", "k"]`
    );
  });

  test('unbraced top, braced bottom', () => {
    expect(ce.parse('\\binom n{k+1}')).toMatchInlineSnapshot(
      `["Binomial", "n", ["Add", "k", 1]]`
    );
  });

  test('infix \\choose primitive', () => {
    expect(ce.parse('{4028 \\choose 2014}')).toMatchInlineSnapshot(
      `["Binomial", 4028, 2014]`
    );
  });
});

describe('SUBTRACTION serialization', () => {
  // A negative number at the start of a difference has no parentheses, and a
  // sum or a difference after a minus sign has parentheses. Each output
  // parses back, in a new engine, to the same canonical expression.
  const roundTrip = (input: Expression | string): string => {
    const ce1 = new ComputeEngine();
    const expr =
      typeof input === 'string'
        ? ce1.parse(input)
        : ce1.box(input, { form: 'raw' });
    const out = expr.latex;
    const ce2 = new ComputeEngine();
    const canonical = typeof input === 'string' ? expr : ce2.box(expr.json);
    // Compare the values at a sample point: the canonical form of a raw
    // `Negate` of a sum is not always the same as the canonical form of the
    // parsed output.
    const point = { x: 0.7, y: 1.3, a: 2.1, b: 0.6 };
    const back = ce2.parse(out);
    if (typeof input === 'string') expect(back.json).toEqual(canonical.json);
    expect(back.subs(point).N().re).toBeCloseTo(
      expr.subs(point).N().re as number,
      12
    );
    return out;
  };

  test.each([
    ['-1-x', '-x-1'],
    ['-2-x', '-x-2'],
    ['-x-1', '-x-1'],
    ['-(x+1)', '-(x+1)'],
    ['-\\frac12-x', '-x-\\frac{1}{2}'],
    ['-1.5-x', '-x-1.5'],
    ['(-1)^2-x', '1-x'],
    ['\\frac{-x-1}{y}', '\\frac{-x-1}{y}'],
    ['2(-1-x)', '2(-x-1)'],
    ['(-1-x)^2', '(-x-1)^2'],
  ])('%s', (input, expected) => {
    expect(roundTrip(input)).toBe(expected);
  });

  test.each([
    [['Subtract', -1, 'x'], '-1-x'],
    [['Subtract', -1.5, 'x'], '-1.5-x'],
    [['Subtract', 'x', -1], 'x-(-1)'],
    [['Subtract', -1, -2], '-1-(-2)'],
    [['Subtract', ['Power', -1, 2], 'x'], '(-1)^2-x'],
    [['Subtract', ['Subtract', -1, 'x'], 'y'], '-1-x-y'],
    [['Subtract', 'y', ['Subtract', -1, 'x']], 'y-(-1-x)'],
    [['Negate', ['Subtract', -1, 'x']], '-(-1-x)'],
    [['Add', 'y', ['Subtract', -1, 'x']], 'y-1-x'],
    [['Add', 'y', ['Negate', ['Subtract', 'a', 'b']]], 'y-(a-b)'],
    [['Add', 'y', ['Negate', ['Subtract', -1, 'x']]], 'y-(-1-x)'],
    [['Add', 'y', ['Negate', ['Add', 'a', 'b']]], 'y-(a+b)'],
    [['Add', ['Negate', ['Add', 'a', 'b']], 'y'], 'y-(a+b)'],
    [['Add', 'y', ['Negate', ['Multiply', 2, 'a']]], 'y-2a'],
  ] as [Expression, string][])('raw %j', (input, expected) => {
    expect(roundTrip(input)).toBe(expected);
  });

  test('the other fraction styles', () => {
    const expr = new ComputeEngine().parse('\\frac{-x-1}{y}');
    expect(expr.toLatex({ fractionStyle: 'inline-solidus' })).toBe('(-x-1)/y');
    expect(expr.toLatex({ fractionStyle: 'factor' })).toBe(
      '\\frac{1}{y}(-x-1)'
    );
    expect(expr.toLatex({ fractionStyle: 'reciprocal' })).toBe(
      '(-x-1)y^{-1}'
    );
  });
});

describe('PRODUCT before a parenthesized group', () => {
  // When the text before a parenthesized factor ends with a symbol name, the
  // product gets an explicit `\times`: juxtaposed, `2v(x+1)` reads as `2`
  // times a CALL of `v`. A nested product (`InvisibleOperator(2, v)`,
  // `Multiply(0.03, v)`) ends with a symbol as well as a bare symbol does.
  // When the text ends with a decimal number and the group starts with a
  // digit, the product also gets a `\times`: `1.5(2)` reads as the repeating
  // decimal `1.5222…`. Each output parses back, in a new engine, to the
  // canonical form of the input.
  const SUM = ['Sum', 'k', ['Limits', 'k', 0, 3]];
  test.each([
    [
      ['Multiply', 'a', ['InvisibleOperator', 0.03, 'v'], SUM],
      'a\\times0.03v\\times(\\sum_{k=0}^3k)',
    ],
    [
      ['Multiply', ['InvisibleOperator', 2, 'v'], ['Add', 'x', 1]],
      '2v\\times(x+1)',
    ],
    [
      ['Multiply', ['InvisibleOperator', ['Negate', 2], 'v'], ['Add', 'x', 1]],
      '-2v\\times(x+1)',
    ],
    [
      ['Multiply', ['Multiply', 0.03, 'v'], ['Add', 'x', 1]],
      '0.03v\\times(x+1)',
    ],
    [
      ['Multiply', ['InvisibleOperator', 'u', 'v'], ['Tuple', 1, 2]],
      'uv\\times(1,2)',
    ],
    [
      ['Multiply', ['InvisibleOperator', 2, 'v_einO'], ['Add', 'x', 1]],
      '2v_{\\mathrm{einO}}\\times(x+1)',
    ],
    [
      ['Multiply', ['InvisibleOperator', 2, 'alpha'], ['Add', 'x', 1]],
      '2\\alpha\\times(x+1)',
    ],
    [
      ['Multiply', ['Multiply', 'u', ['Multiply', 2, 'v']], ['Add', 'x', 1]],
      'u\\times2v\\times(x+1)',
    ],
    [['Multiply', 1.5, ['Delimiter', 2]], '1.5\\times(2)'],
    // A library constant, a power and a function call before the group
    // keep the juxtaposition: they read back as a product.
    [
      ['Multiply', ['InvisibleOperator', 2, 'Pi'], ['Add', 'x', 1]],
      '2\\pi(x+1)',
    ],
    [
      [
        'Multiply',
        ['InvisibleOperator', 2, ['Power', 'v', 2]],
        ['Add', 'x', 1],
      ],
      '2v^2(x+1)',
    ],
    [
      ['Multiply', ['InvisibleOperator', 2, ['Sin', 'v']], ['Add', 'x', 1]],
      '2\\sin(v)(x+1)',
    ],
    [['Multiply', 1.5, ['Add', 'x', 1]], '1.5(x+1)'],
  ] as [Expression, string][])('%j', (input, expected) => {
    for (const form of ['raw', 'structural'] as const) {
      const latex = new ComputeEngine().box(input, { form }).latex;
      expect(latex).toBe(expected);
      expect(new ComputeEngine().parse(latex).json).toEqual(
        new ComputeEngine().box(input).json
      );
    }
  });

  test('canonical products', () => {
    for (const [input, expected] of [
      [['Multiply', 2, 'v', ['Add', 'x', 1]], '2v\\times(x+1)'],
      [
        ['Multiply', 'V_einColor', ['InvisibleOperator', 0.03, 'v_einO'], SUM],
        '0.03V_{\\mathrm{einColor}}v_{\\mathrm{einO}}\\times(\\sum_{k=0}^3k)',
      ],
    ] as [Expression, string][]) {
      const expr = new ComputeEngine().box(input);
      expect(expr.latex).toBe(expected);
      expect(new ComputeEngine().parse(expr.latex).json).toEqual(expr.json);
    }
  });
});

describe('Factorial before = serialization round trip', () => {
  test('a postfix ! is kept apart from the = that follows', () => {
    expect(ce.box(['Equal', ['Factorial', 5], 5]).latex).toBe('5! =5');
    expect(ce.box(['Equal', ['Factorial', 'n'], 'm']).latex).toBe('n! =m');
    expect(ce.box(['Equal', 3, ['Factorial', 5]]).latex).toBe('3=5!');
  });

  test('it parses back to the same expression', () => {
    for (const j of [
      ['Equal', ['Factorial', 5], 5],
      ['Equal', ['Factorial', 'n'], 'm'],
      ['Equal', ['Factorial2', 5], 5],
    ] as const)
      for (const canonical of [true, false])
        expect(
          new ComputeEngine().parse(ce.box(j).latex, { canonical }).json
        ).toEqual(j);
  });
});
