import { ComputeEngine } from '../../src/compute-engine';
import type { MathJsonExpression } from '../../src/math-json/types';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { validEpsil } from '../utils';

//
// Epsil `match` surface grammar (Phase 3 of the match design,
// docs/LANGUAGE-MODEL.md §2–3): parse, serialize, and
// execute a keyword-led `match subject { case… }` block. The engine `Match`/
// `MatchCase`/`Pin`/`Alternatives` heads (Phases 1–2) are exercised in
// test/compute-engine/match-expression.test.ts; here we cover the Epsil
// syntax that lowers to them.
//

/** Run an Epsil program against a fresh engine (injecting the LaTeX parser). */
function run(source: string): ReturnType<typeof executeEpsil> {
  const ce = new ComputeEngine();
  const parseLatex = (latex: string): MathJsonExpression =>
    ce.parse(latex).json;
  return executeEpsil(ce, source, { parseLatex });
}

/** The diagnostic codes reported when parsing `source`. */
function diagnostics(source: string): string[] {
  const [, diags] = parseEpsil(source);
  return diags.map((d) =>
    Array.isArray(d.message) ? d.message[0] : d.message
  );
}

describe('EPSIL MATCH — parse (each §2 form → MathJSON)', () => {
  test('literal case + wildcard fallback', () => {
    expect(validEpsil('match x {\n  0 => "zero"\n  _ => "other"\n}')).toEqual([
      'Match',
      'x',
      ['MatchCase', 0, { str: 'zero' }],
      ['MatchCase', '_', { str: 'other' }],
    ]);
  });

  test('bare identifier binds (lowered to `_n`), body uses the bare name', () => {
    expect(validEpsil('match x {\n  n => n\n}')).toEqual([
      'Match',
      'x',
      ['MatchCase', '_n', 'n'],
    ]);
  });

  test('or-alternatives (top level) with a pin, lowered to Alternatives', () => {
    expect(
      validEpsil('match x {\n  1 | 2 | == Pi => "small"\n  _ => "big"\n}')
    ).toEqual([
      'Match',
      'x',
      ['MatchCase', ['Alternatives', 1, 2, ['Pin', 'Pi']], { str: 'small' }],
      ['MatchCase', '_', { str: 'big' }],
    ]);
  });

  test('pin of a numeric constant (== Infinity) drops the Pin head (Infinity is a literal)', () => {
    // `Infinity` lexes as a numeric literal in Epsil (like `NaN`), so a pin of
    // it matches structurally — no `Pin` head — same as `== 5`.
    expect(
      validEpsil('match x {\n  == Infinity => "unbounded"\n  _ => "no"\n}')
    ).toEqual([
      'Match',
      'x',
      ['MatchCase', 'PositiveInfinity', { str: 'unbounded' }],
      ['MatchCase', '_', { str: 'no' }],
    ]);
  });

  test('pin of a computed expression → Pin(expr)', () => {
    expect(validEpsil('match x {\n  == f(2) => 1\n  _ => 0\n}')).toEqual([
      'Match',
      'x',
      ['MatchCase', ['Pin', ['f', 2]], 1],
      ['MatchCase', '_', 0],
    ]);
  });

  test('pin of a literal drops the Pin head (matches structurally)', () => {
    expect(validEpsil('match x {\n  == 5 => 1\n  _ => 0\n}')).toEqual([
      'Match',
      'x',
      ['MatchCase', 5, 1],
      ['MatchCase', '_', 0],
    ]);
  });

  test('typed binding `n: integer` → binding + implicit MatchesType guard', () => {
    expect(
      validEpsil(
        'match n {\n  n: integer if n > 0 => "positive integer"\n  _ => "other"\n}'
      )
    ).toEqual([
      'Match',
      'n',
      [
        'MatchCase',
        '_n',
        [
          'And',
          ['MatchesType', 'n', ['TypeFrom', { str: 'integer' }]],
          ['Greater', 'n', 0],
        ],
        { str: 'positive integer' },
      ],
      ['MatchCase', '_', { str: 'other' }],
    ]);
  });

  test('typed binding without an explicit guard emits just the type guard', () => {
    expect(validEpsil('match n {\n  n: integer => 1\n  _ => 0\n}')).toEqual([
      'Match',
      'n',
      [
        'MatchCase',
        '_n',
        ['MatchesType', 'n', ['TypeFrom', { str: 'integer' }]],
        1,
      ],
      ['MatchCase', '_', 0],
    ]);
  });

  test('list-destructuring with a rest → List with `___rest`', () => {
    expect(validEpsil('match xs {\n  [first, ...rest] => first\n}')).toEqual([
      'Match',
      'xs',
      ['MatchCase', ['List', '_first', '___rest'], 'first'],
    ]);
  });

  test('dictionary pattern → literal keys, patternized values', () => {
    expect(validEpsil('match p {\n  {x: px, y: py} => px + py\n}')).toEqual([
      'Match',
      'p',
      [
        'MatchCase',
        [
          'Dictionary',
          ['KeyValuePair', { str: 'x' }, '_px'],
          ['KeyValuePair', { str: 'y' }, '_py'],
        ],
        ['Add', 'px', 'py'],
      ],
    ]);
  });

  test('operator/algebraic pattern with a guard (operands patternized)', () => {
    expect(validEpsil('match z {\n  a + b if a > 0 => a\n  _ => 0\n}')).toEqual(
      [
        'Match',
        'z',
        ['MatchCase', ['Add', '_a', '_b'], ['Greater', 'a', 0], 'a'],
        ['MatchCase', '_', 0],
      ]
    );
  });

  test('tuple pattern binds positionally', () => {
    expect(validEpsil('match p {\n  (x, y) => x\n}')).toEqual([
      'Match',
      'p',
      ['MatchCase', ['Tuple', '_x', '_y'], 'x'],
    ]);
  });

  test('call/constructor pattern keeps the head, patternizes operands', () => {
    expect(validEpsil('match z {\n  f(a, b) => a\n}')).toEqual([
      'Match',
      'z',
      ['MatchCase', ['f', '_a', '_b'], 'a'],
    ]);
  });

  test('cases may be `;`-separated as well as newline-separated', () => {
    expect(validEpsil('match x { 0 => "a"; _ => "b" }')).toEqual([
      'Match',
      'x',
      ['MatchCase', 0, { str: 'a' }],
      ['MatchCase', '_', { str: 'b' }],
    ]);
  });

  test('`match` is an expression (usable as an assignment RHS)', () => {
    expect(validEpsil('let r = match x {\n  0 => "z"\n  _ => "o"\n}')).toEqual([
      'Declare',
      'r',
      [
        'Dictionary',
        [
          'KeyValuePair',
          'value',
          [
            'Match',
            'x',
            ['MatchCase', 0, { str: 'z' }],
            ['MatchCase', '_', { str: 'o' }],
          ],
        ],
      ],
    ]);
  });
});

describe('EPSIL MATCH — diagnostics', () => {
  test('a non-final irrefutable case (bare binding) is flagged', () => {
    expect(diagnostics('match x {\n  Pi => 1\n  0 => 2\n}')).toContain(
      'match-irrefutable-case'
    );
  });

  test('a non-final `_` wildcard case is flagged', () => {
    expect(diagnostics('match x {\n  _ => 1\n  0 => 2\n}')).toContain(
      'match-irrefutable-case'
    );
  });

  test('a final irrefutable case is NOT flagged', () => {
    expect(diagnostics('match x {\n  0 => 1\n  _ => 2\n}')).not.toContain(
      'match-irrefutable-case'
    );
  });

  test('a named binding inside an or-alternative is flagged', () => {
    expect(diagnostics('match x {\n  a | 2 => 1\n  _ => 0\n}')).toContain(
      'match-alternative-binding'
    );
  });

  test('two rests in one list pattern are flagged', () => {
    expect(diagnostics('match xs {\n  [a, ...b, ...c] => a\n}')).toContain(
      'match-multiple-rest'
    );
  });

  test('a case missing its `=>` arrow is flagged', () => {
    expect(diagnostics('match x {\n  0 "zero"\n}')).toContain(
      'match-case-arrow-expected'
    );
  });

  test('comma-separated cases get the targeted separator diagnostic', () => {
    const diags = diagnostics(
      'match x {\n  0 => "zero", 1 => "one", _ => "n"\n}'
    );
    // One diagnostic per comma, and the comma recovers as a separator (no
    // cascade of unexpected-symbol noise).
    expect(diags).toEqual(['match-case-separator', 'match-case-separator']);
  });

  test('a pinned case after a result line is a new case, not a continuation', () => {
    // `"one"` followed by a line starting `== lim` used to fuse into the
    // comparison `"one" == lim`, and the `=>` then diagnosed. At the top
    // level of a case body a linebreak ends the body.
    const r = run(
      'let lim = 5\nf(x) = match x {\n  1 => "one"\n  == lim => "limit"\n  _ => "other"\n}\n(f(1), f(5), f(9))'
    );
    expect(r.value?.toString()).toBe('("one", "limit", "other")');
  });

  test('leading-operator continuation still works inside a parenthesized case body', () => {
    const r = run('match 1 {\n  1 => (10\n    + 5)\n  _ => 0\n}');
    expect(r.value?.toString()).toBe('15');
  });

  test('an anonymous `_` inside an or-alternative is allowed (no binding diagnostic)', () => {
    expect(
      diagnostics('match p {\n  [0, _] | [_, 0] => "edge"\n  _ => "no"\n}')
    ).not.toContain('match-alternative-binding');
  });

  test('a malformed pattern annotation costs only its type guard', () => {
    // The type subparse leaves the cursor at the offending token; the pattern
    // resynchronizes at its own element boundary (the `,`/closer/`=>`), so the
    // rest of the arm — and every later arm — still parses. (It used to
    // resynchronize at a STATEMENT boundary, dropping the remaining arms.)
    const source =
      'match n {\n  a: nosuch => 1\n  b: integer => 2\n  _ => 3\n}';
    expect(diagnostics(source)).toEqual([
      'type-annotation-error',
      // `a` is a bare binding once its guard is gone — irrefutable, non-final.
      'match-irrefutable-case',
    ]);
    const [expr] = parseEpsil(source);
    // The guard prints as the explicit MatchesType call: both heads are
    // public operators, so the text re-parses to the same node. An `is`
    // print-sugar is a named follow-up of the first-class-types plan's R6
    // sugar revisit (`docs/TYPE-SYSTEM.md`).
    expect(serializeEpsil(expr!)).toBe(
      'match n {\n  a => 1\n  b if MatchesType(b, typeFrom("integer")) => 2\n  _ => 3\n}'
    );
  });

  test('…and inside a list pattern, only its own element', () => {
    const source = 'match n {\n  [a: nosuch, c] => 1\n  _ => 3\n}';
    expect(diagnostics(source)).toEqual(['type-annotation-error']);
    const [expr] = parseEpsil(source);
    expect(serializeEpsil(expr!)).toBe('match n {\n  [a, c] => 1\n  _ => 3\n}');
  });
});

describe('EPSIL MATCH — round-trip (parse → serialize → parse fixpoint)', () => {
  const SOURCES = [
    'match x {\n  0 => "zero"\n  _ => "other"\n}',
    'match x {\n  1 | 2 | == Pi => "small"\n  _ => "big"\n}',
    'match xs {\n  [first, ...rest] => first\n}',
    'match n {\n  n if n > 0 => n\n  _ => 0\n}',
    'match x {\n  == limit => 1\n  _ => 0\n}',
    'match p {\n  (x, y) => x\n}',
    'match z {\n  a + b if a > 0 => a\n  _ => 0\n}',
    'match x {\n  1 .. 10 => "in"\n  _ => "out"\n}',
    'match x {\n  0 .. 9 | 100 .. 109 => "in"\n  _ => "out"\n}',
    'match x {\n  0 .. Infinity => "nonneg"\n  _ => "out"\n}',
    'match x {\n  -3 .. -1 => "neg"\n  _ => "out"\n}',
  ];

  test.each(SOURCES)('%s', (src) => {
    const [value, diags] = parseEpsil(src);
    expect(diags.map((d) => d.message)).toEqual([]);
    // Serialize the parsed MathJSON, re-parse, and re-serialize: the two
    // serializations must be identical (a MathJSON-level fixpoint).
    const round1 = serializeEpsil(value);
    const round2 = serializeEpsil(parseEpsil(round1)[0]);
    expect(round2).toBe(round1);
    // And the re-parse must be diagnostic-free.
    expect(parseEpsil(round1)[1].map((d) => d.message)).toEqual([]);
  });
});

describe('EPSIL MATCH — execute (end-to-end)', () => {
  test('constant dispatch (or-alternative + pin of a constant)', () => {
    const { value, diagnostics } = run(
      'match 2 {\n  1 | 2 | == Pi => "small"\n  _ => "big"\n}'
    );
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('"small"');
  });

  test('list destructuring binds and uses the captures', () => {
    const { value, diagnostics } = run('match [3, 4] {\n  [a, b] => a + b\n}');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(7);
  });

  test('a guard selects / falls through', () => {
    expect(
      run(
        'match 5 {\n  n if n > 0 => "pos"\n  _ => "other"\n}'
      ).value.toString()
    ).toBe('"pos"');
    expect(
      run(
        'match -5 {\n  n if n > 0 => "pos"\n  _ => "other"\n}'
      ).value.toString()
    ).toBe('"other"');
  });

  test('CE-3808: a guard that refuses a factor is asked for the others', () => {
    const rest = (factor: string) =>
      run(
        `match 3 * b * c {\n  k * ...m if k == ${factor} => m\n  _ => "none"\n}`
      ).value.toString();
    expect(['3', 'b', 'c', 'd'].map(rest)).toEqual([
      'b * c',
      '3c',
      '3b',
      '"none"',
    ]);
  });

  test.each([
    ['match {x: 1, y: 1} { {x: a, y: a} => a; _ => "no" }', '1'],
    ['match {x: "s", y: "t"} { {x: _, y: _} => 1; _ => 0 }', '1'],
  ])('CE-3808: a dictionary pattern: %s', (source, expected) => {
    expect(run(source).value.toString()).toBe(expected);
  });

  test.each([
    ['{x: 1, y: 2} { {x: a, y: a} => a', '"no"'],
    ['[1, 2] { [a, a] => a', '"no"'],
    ['{x: 1, y: 2} { {x: a, y: b} if a == b => a', '"no"'],
    ['{x: 2, y: 2} { {x: a, y: a} => a', '2'],
    ['{x: 1, y: 2} { {x: a, y: a} if a > 0 => a', '"no"'],
    // `match()` of a string or a dictionary does not read the captures.
    ['{x: "s", y: "t"} { {x: a, y: a} => a', '"no"'],
    ['{x: "s", y: "s"} { {x: a, y: a} => a', '"s"'],
    ['{x: 1, y: "s"} { {x: a, y: a} => a', '"no"'],
    ['{x: {k: 1}, y: {k: 2}} { {x: a, y: a} => 1', '"no"'],
    ['{x: {k: 1}, y: {k: 1}} { {x: a, y: a} => 1', '1'],
    // The name is repeated at another depth, or in a list or a tuple.
    ['{x: 1, y: {z: 2}} { {x: a, y: {z: a}} => a', '"no"'],
    ['[{x: 1}, 2] { [{x: a}, a] => a', '"no"'],
    ['({x: 1}, 1) { ({x: a}, a) => a', '1'],
    // The name of a rest.
    ['{x: [1, 2], y: [1, 3]} { {x: [...r], y: [...r]} => [r]', '"no"'],
    ['[{k: [2, 3]}, 2, 4] { [{k: [...r]}, ...r] => [r]', '"no"'],
    ['[{k: [1/2, 3]}, 1/2, 3] { [{k: [...r]}, ...r] => [r]', '[1/2,3]'],
    // An exact number whose structural form is a call.
    ['{x: sqrt(2), y: sqrt(2)} { {x: a, y: a} => a', 'sqrt(2)'],
    [
      '[[{k: 1}, sqrt(2)], [{k: 1}, sqrt(2)]] { [[{k: _}, ...r], [{k: _}, ...r]] => [r]',
      '[sqrt(2)]',
    ],
    [
      '{x: [sqrt(2), {z: 1}], y: [sqrt(2)]} { {x: [...r, {z: 1}], y: [...r]} => [r]',
      '[sqrt(2)]',
    ],
    // A product matches with the factor that the name already has.
    ['{y: b, x: 3 * b * c} { {y: k, x: k * ...m} => [k, m]', '[b,3c]'],
  ])('CE-4172: a repeated name has one value: match %s', (cases, expected) => {
    expect(run(`match ${cases}; _ => "no" }`).value.toString()).toBe(expected);
  });

  test.each([
    ['match [1, 2] { [r, ...r] => [r]; _ => "no" }', '"no"'],
    ['match [{k: 1}, 2] { [{k: r}, ...r] => [r]; _ => "no" }', '"no"'],
    ['match [2] { [r, ...r] => [r]; _ => "no" }', '"no"'],
    ['match [[2, 3], 2, 3] { [r, ...r] => [r]; _ => "no" }', '"no"'],
    ['match 1..2 { [r, ...r] => [r]; _ => "no" }', '"no"'],
    ['match [1, 2] { [r: integer, ...r] => [r]; _ => "no" }', '"no"'],
    ['match [1, 2] { [r, ...r] if r == 1 => [r]; _ => "no" }', '"no"'],
    ['if let [r, ...r] = [1, 2] { r } else { "no" }', '"no"'],
    // The rest is one element, equal to the other one.
    ['match [2, 2] { [r, ...r] => [r]; _ => "no" }', '[2]'],
    ['match [2, 2] { [...r, r] => [r]; _ => "no" }', '[2]'],
    ['match [2, 2] { [r, ...r] if r == 1 => [r]; _ => "no" }', '"no"'],
    ['match [sqrt(2), sqrt(2)] { [r, ...r] => [r]; _ => "no" }', '[sqrt(2)]'],
    [
      'match [{k: sqrt(2)}, sqrt(2)] { [{k: r}, ...r] => [r]; _ => "no" }',
      '[sqrt(2)]',
    ],
    // A constructor that contains a dictionary, and a computed list.
    ...[
      ['packet({k: 2}, [2])', '[2]'],
      ['packet({k: 2}, [3])', '"no"'],
      ['packet({k: 2}, rest([1, 2]))', '[2]'],
    ].map(([value, expected]) => [
      `type packet = tuple<data: dictionary<integer>, items: list<integer>>\nmatch ${value} { packet({k: r}, [...r]) => [r]; _ => "no" }`,
      expected,
    ]),
    ['match rest([1, 2, 2]) { [r, ...r] => [r]; _ => "no" }', '[2]'],
    // The name decides which factor of the product is the rest.
    ['match (a * b, a) { (p * ...r, r) => [p, r]; _ => "no" }', '[b,a]'],
    ['match (a * b, b) { (p * ...r, r) => [p, r]; _ => "no" }', '[a,b]'],
    ['match (a * b, c) { (p * ...r, r) => [p, r]; _ => "no" }', '"no"'],
    [
      'match {x: a * b, y: a} { {x: p * ...r, y: r} => [p, r]; _ => "no" }',
      '[b,a]',
    ],
  ])(
    'CE-4219: an element and a rest with one name have one value: %s',
    (program, expected) => {
      expect(run(program).value.toString()).toBe(expected);
    }
  );

  test('CE-4435: a constructor with a dictionary and a repeated name', () => {
    const program = `type pair2 = tuple<data: dictionary<integer>, item: integer>
match pair2({k: 2}, 2) { pair2({k: a}, a) => [a]; _ => "no" }`;
    expect(run(program).value.toString()).toBe('[2]');
  });

  describe('CE-4435: a constructor pattern that contains a dictionary', () => {
    const TYPES = `type pair2 = tuple<data: dictionary<integer>, item: integer>
type packet = tuple<data: dictionary<integer>, items: list<integer>>
type outer = tuple<data: dictionary<integer>, next: pair2>
type box = tuple<items: list<integer>, item: integer>
type deep = tuple<data: dictionary<integer>, b: box>
type anys = tuple<data: dictionary<any>, a: any, b: any>
type point = record{x: integer, y: integer}
function point(n: integer) { {x: n, y: 2} }
`;
    test.each([
      ['pair2({k: 2}, 3)', 'pair2({k: a}, a) => [a]', '"no"'],
      ['pair2({k: 2}, 2)', 'pair2({k: a}, a) if a > 1 => [a]', '[2]'],
      ['pair2({k: 2}, 2)', 'pair2({k: a}, a) if a > 2 => [a]', '"no"'],
      ['pair2({k: 2, j: 2}, 5)', 'pair2({k: a, j: a}, == 5) => [a]', '[2]'],
      ['pair2({k: 2, j: 2}, 5)', 'pair2({k: a, j: a}, == 6) => [a]', '"no"'],
      ['pair2({k: 2, j: 2}, 5)', 'pair2({k: a, j: a}) => [a]', '"no"'],
      ['pair2({k: 2}, 3)', 'pair2({k: a}, ...r) => [a, r]', '[2,3]'],
      // At another depth.
      ['[pair2({k: 2}, 2), 2]', '[pair2({k: a}, a), a] => [a]', '[2]'],
      ['{z: pair2({k: 2}, 2)}', '{z: pair2({k: a}, a)} => [a]', '[2]'],
      [
        'outer({k: 2}, pair2({k: 2}, 2))',
        'outer({k: a}, pair2({k: a}, a)) => [a]',
        '[2]',
      ],
      // A computed list, as an operand of a constructor or a tuple.
      ['packet({k: 2}, 2..3)', 'packet({k: a}, [a, b]) => [a, b]', '[2,3]'],
      ['packet({k: 2}, 3..4)', 'packet({k: a}, [a, b]) => [a, b]', '"no"'],
      [
        'deep({k: 2}, box(2..3, 2))',
        'deep({k: a}, box([a, b], a)) => [b]',
        '[3]',
      ],
      ['box(2..3, 2)', 'box([a, b], a) => [a, b]', '[2,3]'],
      ['(2..3, 2)', '([a, b], a) => [a, b]', '[2,3]'],
      ['({k: 2}, 2..3)', '({k: a}, [a, b]) => [a, b]', '[2,3]'],
      // The elements of an anonymous rest are not read, whatever their number.
      ['(1..200000, 1)', '([a, ...], a) => [a]', '[1]'],
      ['(1..200000, 200000)', '([..., b, a], a) => [b, a]', '[199999,200000]'],
      ['(1..200000, 1)', '([a, ..., b], a) => [a, b]', '[1,200000]'],
      ['(1..200000, 2)', '([a, ...], a) => [a]', '"no"'],
      ['(1..1, 1)', '([a, ..., b], a) => [a, b]', '"no"'],
      // The operand that decides the repeated name is next to a product.
      [
        'anys({x: 3 * b * c}, b, 5 * d)',
        'anys({x: k * ...m}, k, p * q) => [k, m]',
        '[b,3c]',
      ],
      // A constructor function: the operands are the parts of the payload.
      ['point(1)', 'point({x: a, y: b}) => [a, b]', '[1,2]'],
      ['point(2)', 'point({x: a, y: a}) => [a]', '[2]'],
      ['point(1)', 'point({x: a, y: a}) => [a]', '"no"'],
      // Not a tagged value.
      ['f({k: 2}, 2)', 'f({k: a}, a) => [a]', '"no"'],
    ])('match %s { %s }', (subject, matchCase, expected) => {
      const program = `${TYPES}match ${subject} { ${matchCase}; _ => "no" }`;
      expect(run(program).value.toString()).toBe(expected);
    });
  });

  test.each([
    ['match {x: 3 * b * c} { {x: k * ...m} if k == b => m; _ => 0 }', '3c'],
    // The key that decides the repeated name is after the product.
    [
      'match {x: 3 * b * c, y: b} { {x: k * ...m, y: k} => [k, m]; _ => "no" }',
      '[b,3c]',
    ],
    [
      'match {x: 3 * b * c, y: [b, 7]} { {x: k * ...m, y: [k, ...t]} => [m, t]; _ => "no" }',
      '[3c,7]',
    ],
    ...['', ' if true'].flatMap((guard) =>
      [
        ['b^2', 'k^2'],
        ['sin(b)', 'sin(k)'],
        ['2 * b', '2 * k'],
        ['[b, 5 * d]', '[k, p * q]'],
        ['[b, d^2]', '[k, p^2]'],
      ].map(([value, pattern]) => [
        `match {x: 3 * b * c, y: ${value}} { {x: k * ...m, y: ${pattern}}${guard} => [k, m]; _ => "no" }`,
        '[b,3c]',
      ])
    ),
    // The guard decides the matches of several values.
    [
      'match {x: 3*b*c, y: 5*b*d} { {x: k * ...m, y: k * ...n} if k == b => [m, n]; _ => 0 }',
      '[3c,5d]',
    ],
    [
      'match {x: 3*b*c, y: 5*b*d} { {x: k * ...m, y: j * ...n} if k == c && j == d => [m, n]; _ => 0 }',
      '[3b,5b]',
    ],
    [
      'match [{x: 3*b*c}, 5*b*d] { [{x: k * ...m}, k * ...n] if k == b => [m, n]; _ => 0 }',
      '[3c,5d]',
    ],
    ['match {x: 3 * b * c} { {x: k * ...m} if k == d => m; _ => 0 }', '0'],
    // The guard is asked once for each match of the pattern, and a pin is
    // evaluated once.
    [
      'let n = 0\nfunction g(k) scope { n = n + 1; k == b }\nlet r = match {x: 3*b*c, y: 5*b*c} { {x: k * ...m, y: _ * ...} if g(k) => m; _ => 0 }\n(r, n)',
      '(3c, 3)',
    ],
    [
      'let n = 0\nfunction g(k) scope { n = n + 1; k }\nlet r = match {x: [2, 3*b]} { {x: [== g(2), k * ...m]} if k == b => m; _ => 0 }\n(r, n)',
      '(3, 1)',
    ],
    // A range is read as a list.
    [
      'match {x: 1..3, y: b * c} { {x: [h, ...t], y: p * q} => [h, t]; _ => 0 }',
      '[1,2,3]',
    ],
    [
      'match {x: [1..3, 5], y: 3 * b} { {x: [[h, ...], n], y: k * m} if k == b => [h, n, m]; _ => 0 }',
      '[1,5,3]',
    ],
    // The names of a function of the program are not those of the matcher.
    [
      'function Tuple(a, b) { 0 }\nmatch {x: 3*b, y: 5*b} { {x: k * m, y: k * n} if k == b => [m, n]; _ => 0 }',
      '[3,5]',
    ],
  ])('CE-4170: a guard on a dictionary pattern: %s', (source, expected) => {
    expect(run(source).value.toString()).toBe(expected);
  });

  test('CE-4170: a wide list of dictionaries with products', () => {
    const matchWide = (
      n: number,
      pattern: (i: number) => MathJsonExpression,
      guard: MathJsonExpression
    ) => {
      const items = (value: (i: number) => MathJsonExpression) =>
        Array.from({ length: n }, (_, i): MathJsonExpression => [
          'Dictionary',
          ['KeyValuePair', { str: 'x' }, value(i)],
        ]);
      return new ComputeEngine()
        .expr([
          'Match',
          ['List', ...items(() => ['Multiply', 'b', 'c'])],
          ['MatchCase', ['List', ...items(pattern)], guard, { str: 'hit' }],
          ['MatchCase', '_', { str: 'none' }],
        ])
        .evaluate();
    };
    // No name: one match for each product, and no search.
    const unnamed = (): MathJsonExpression => ['Multiply', '_', '_'];
    expect(matchWide(1000, unnamed, 'True').string).toBe('hit');
    expect(matchWide(1000, unnamed, 'False').string).toBe('none');
    // More products than the search changes.
    const named = (i: number): MathJsonExpression => [
      'Multiply',
      `_p${i}`,
      `_q${i}`,
    ];
    expect(matchWide(500, named, 'True').string).toBe('hit');
    expect(matchWide(500, named, ['Equal', 'p499', 'c']).string).toBe('hit');
    expect(matchWide(500, named, ['Equal', 'p0', 'c']).op1.string).toBe(
      'match-search-limit'
    );
  });

  describe('CE-4168: the search for a match reaches its limit', () => {
    const set = (n: number, f: (i: number) => number) =>
      `Set(${Array.from({ length: n }, (_, i) => f(i)).join(', ')})`;
    const powers = (n: number) => set(n, (i) => 2 ** i);
    const S = powers(30);
    const H = set(30, (i) => 100 + i);
    const value = (source: string) => run(source).value;

    test('the value is an error, not the value of a later case', () => {
      const program = (subject: string) => `match ${subject} {
  Set(a, b, c, ...r) if a + b + c == 7*2^15 => "found"
  _ => "none"
}`;
      const result = value(program(S));
      expect(result.operator).toBe('Error');
      expect(result.ops![0].string).toBe('match-search-limit');
      expect(result.ops![1].isSame(value(S))).toBe(true);
      expect(value(program(powers(18))).toString()).toBe('"found"');
    });

    test('a guard that is true before the limit selects the case', () => {
      expect(
        value(
          `match ${S} { Set(a, b, c, ...r) if a == 2 => "hit"; _ => "none" }`
        ).toString()
      ).toBe('"hit"');
    });

    test.each([
      [`{x: ${H}, y: 7}`, '{x: Set(a, b, c, ...r)}'],
      [`{x: ${H}, y: 3*u*v}`, '{x: Set(a, b, c, ...r), y: k * ...m}'],
    ])('a dictionary pattern: match %s { %s if … }', (subject, pattern) => {
      const result = value(
        `match ${subject} { ${pattern} if a == 1 => "hit"; _ => "none" }`
      );
      expect(result.op1.string).toBe('match-search-limit');
    });

    test('a sum shared between two rests leaves out some matches', () => {
      const result = value(
        `match ${S} { Set(...r, ...s) if 1 == 2 => "hit"; _ => "none" }`
      );
      expect(result.op1.string).toBe('match-search-limit');
    });

    test.each([
      // Without a guard, there is no search.
      [`{x: ${H}, y: 7}`, '{x: Set(a, b, c, ...r), y: 8}', '"none"'],
      [S, 'Set(a, b, c, ...r)', '"hit"'],
      // A part of the pattern that cannot match.
      [`(${H}, 7)`, '(Set(a, b, c, ...r), 8) if a == 100', '"none"'],
      [`(${H}, 8)`, '(Set(a, b, c, ...r), 8) if a == 100', '"hit"'],
      [`{x: ${H}, y: 7}`, '{x: Set(a, b, c, ...r), y: 8} if a == 1', '"none"'],
      [
        `{x: ${H}, y: 7}`,
        '{x: Set(a, b, c, ...r), y: u^2} if a == 1',
        '"none"',
      ],
      [`{x: ${H}, y: 7}`, '{x: Set(a, b, c, ...r), y: d: string}', '"none"'],
      [`{x: ${H}}`, '{x: Set(_, _, _, ...)} if 1 == 2', '"none"'],
      [`{x: ${H}, y: 7}`, '{x: Set(_, _, _, ...), y: d} if d == 8', '"none"'],
      [`((${H}, 7), 1)`, '((Set(a, b, c, ...r), 8), d) if a == 1', '"none"'],
      [`(${H}, 7)`, '(Set(a, b, c, ...r), x^2) if a == 1', '"none"'],
      [`[${H}, 1, 2]`, '[Set(a, b, c, ...r), ...x, 8] if a == 1', '"none"'],
      [`[${H}, 1, 2]`, '[Set(a, b, c, ...r), x] if a == 1', '"none"'],
      [
        `Set(${H}, [1, 7])`,
        'Set(Set(a, b, c, ...r), [d, 8], ...s) if a == 1',
        '"none"',
      ],
      [
        `Set(${H}, [1, 8], 5)`,
        'Set(Set(a, b, c, ...r), [d, 8], [1, e], ...s) if a == 1',
        '"none"',
      ],
      // A type or a membership that no operand has.
      [`(${H}, 7)`, '(Set(a, b, c, ...r), d: string)', '"none"'],
      [`(${H}, 7)`, '(Set(a, b, c, ...r), d in [1, 2])', '"none"'],
      [S, 'Set(a: string, b, c, ...r)', '"none"'],
      // A repeated name that has one value.
      [`(${H}, 7)`, '(Set(a, b, c, ...r), a) if a > 0', '"none"'],
      // Without a name, the guard has one value.
      [S, 'Set(_, _, _, ...) if 1 == 2', '"none"'],
    ])('no error: match %s { %s => … }', (subject, pattern, expected) => {
      expect(
        value(
          `match ${subject} { ${pattern} => "hit"; _ => "none" }`
        ).toString()
      ).toBe(expected);
    });

    test('a guard with an effect is not evaluated in parts', () => {
      // `a in allowed` can be true only after `enable()`, which the guard
      // reaches for one match.
      const result = value(
        `let allowed = [0]
function enable() { allowed = [32768, 65536, 131072]; true }
match ${S} {
  Set(a, b, c, ...r) if a + b + c == 7*2^15 && enable() && a in allowed => "hit"
  _ => "none"
}`
      );
      expect(result.op1.string).toBe('match-search-limit');
    });

    test('a `while let` whose search stops at the limit ends', () => {
      const r = run(
        `let n = 0
while let Set(a: integer<32768..32768>, b: integer<65536..65536>, c: integer<131072..131072>, ...r) = ${S} {
  n = n + 1
  if n > 3 { break }
}
n`
      );
      expect(r.diagnostics.map((d) => d.message[0])).toEqual(['runtime-error']);
      expect(r.value.toString()).toBe('0');
    });
  });

  test('CE-3808: a guarded list pattern with thousands of operands', () => {
    const ce = new ComputeEngine();
    const numbers = Array.from({ length: 5000 }, (_, i) => i);
    const matchList = (
      subject: (i: number) => MathJsonExpression,
      pattern: (i: number) => MathJsonExpression
    ) =>
      ce
        .expr([
          'Match',
          ['List', ['Multiply', 3, 'b'], ...numbers.map(subject)],
          [
            'MatchCase',
            ['List', ['Multiply', '_k', '_m'], ...numbers.map(pattern)],
            ['Equal', 'k', 'b'],
            'm',
          ],
          ['MatchCase', '_', { str: 'none' }],
        ])
        .evaluate()
        .toString();
    expect(
      matchList(
        (i) => i,
        (i) => i
      )
    ).toBe('3');
    expect(
      matchList(
        (i) => ['Tuple', 1, i],
        (i) => ['Tuple', '_', i]
      )
    ).toBe('3');
  });

  test('pin of a runtime variable matches its value', () => {
    const { value, diagnostics } = run(
      'let limit = 5\nmatch 5 {\n  == limit => "hit"\n  _ => "miss"\n}'
    );
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('"hit"');
  });

  test('first-match order wins', () => {
    expect(
      run('match 1 {\n  1 => "one"\n  _ => "other"\n}').value.toString()
    ).toBe('"one"');
  });

  test('a binding shadows a constant name (`e` binds the captured value)', () => {
    // `(x, e)` binds `e` to the second element, not ExponentialE.
    const { value, diagnostics } = run('match (2, 7) {\n  (x, e) => x + e\n}');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(9);
  });

  test('dictionary pattern binds values by key (open match)', () => {
    const { value, diagnostics } = run(
      'let p = {x: 3, y: 4}\nmatch p {\n  {x: px, y: py} => px + py\n}'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(7);
  });

  describe('CE-4217: a pin of a dictionary', () => {
    const result = (source: string) => {
      const { value, diagnostics } = run(source);
      expect(diagnostics).toEqual([]);
      return value.toString().replaceAll('"', '');
    };

    test.each([
      ['let d = {x: 1}\nmatch d { == d => "yes"; _ => "no" }', 'yes'],
      ['match {x: 1} { == {x: 1} => "yes"; _ => "no" }', 'yes'],
      ['let d = {x: 1}\nmatch [d, 2] { [== d, y] => y; _ => "no" }', '2'],
    ])('the witness %j', (source, expected) => {
      expect(result(source)).toBe(expected);
    });

    test.each([
      ['{x: 1, y: 2}', '{y: 2, x: 1}', 'yes'],
      ['{x: 1, y: 2}', '{x: 1}', 'no'],
      ['{x: 1}', '{x: 1, y: 2}', 'no'],
      ['{x: 2}', '{x: 1}', 'no'],
      ['{}', '{}', 'yes'],
      ['{x: 1}', '{}', 'no'],
      ['5', '{x: 1}', 'no'],
      ['{x: 0.1 + 0.2}', '{x: 0.3}', 'yes'],
      ['{x: [1, 2, 3]}', '{x: 1..3}', 'yes'],
      ['{a: {x: 1}}', '{a: {x: 1}}', 'yes'],
      ['{a: {x: 1, y: 2}}', '{a: {x: 1}}', 'no'],
      ['[{x: 1}]', '[{x: 1}]', 'yes'],
      ['[{x: 1, y: 2}]', '[{x: 1}]', 'no'],
    ])('%s with the pin %s: %s', (subject, pin, expected) => {
      expect(result(`match ${subject} { == ${pin} => "yes"; _ => "no" }`)).toBe(
        expected
      );
    });

    test.each([
      // An element, an entry, an operand and an or-alternative
      ['(d, 2)', '(== d, y) => y', '2'],
      ['{a: d, b: 3}', '{a: == d, b: y} => y', '3'],
      ['{a: {x: 1, y: 2}, b: 3}', '{a: == d, b: y} => y', 'no'],
      ['foo(d, 2)', 'foo(== d, y) => y', '2'],
      ['foo({x: 1, y: 1}, 2)', 'foo(== d, y) => y', 'no'],
      ['d', '1 | == d => "yes"', 'yes'],
      // A repeated name, alone or with a dictionary pattern
      ['[d, 2, 2]', '[== d, y, y] => y', '2'],
      ['[d, 2, {q: 2}]', '[== d, y, {q: y}] => y', '2'],
      ['[{x: 1, z: 1}, 2, {q: 2}]', '[== d, y, {q: y}] => y', 'no'],
    ])('match %s { %s }', (subject, matchCase, expected) => {
      expect(
        result(`let d = {x: 1}\nmatch ${subject} { ${matchCase}; _ => "no" }`)
      ).toBe(expected);
    });
  });

  test('a typed binding gates on the capture type', () => {
    expect(
      run('match 3 {\n  n: integer => "int"\n  _ => "no"\n}').value.toString()
    ).toBe('"int"');
    expect(
      run('match 3.5 {\n  n: integer => "int"\n  _ => "no"\n}').value.toString()
    ).toBe('"no"');
  });
});

describe('EPSIL MATCH — reserved-word interaction', () => {
  test('`` `match` `` (verbatim) is usable as an ordinary symbol', () => {
    expect(validEpsil('`match` + 1')).toEqual(['Add', 'match', 1]);
  });

  test('a bare `match` used as a value (no block) is a diagnostic, not a symbol', () => {
    // `match` is now the keyword form; a bare `match` value is rejected like
    // any keyword head used out of position.
    const diags = diagnostics('y = match');
    expect(diags.length).toBeGreaterThan(0);
  });
});

//
// `otherwise` (2026-08-13): the keyword spelling of the wildcard case
// pattern `_`. Contextual, not reserved — recognized only when the bare word
// is the ENTIRE pattern (followed by `=>` or the guard `if`), and lowered to
// the same `_` node, so it is input sugar with no new pattern kind
// (serialization keeps `_`, like `is` → `in`).
//

describe('EPSIL MATCH — `otherwise` (wildcard synonym)', () => {
  test('lowers to the `_` wildcard', () => {
    expect(
      validEpsil('match x {\n  0 => "zero"\n  otherwise => "other"\n}')
    ).toEqual([
      'Match',
      'x',
      ['MatchCase', 0, { str: 'zero' }],
      ['MatchCase', '_', { str: 'other' }],
    ]);
  });

  test('matches anything and does not bind', () => {
    expect(
      run('match 5 {\n  1 => "one"\n  otherwise => "many"\n}').value.toString()
    ).toBe('"many"');
    // The body's `otherwise` is NOT the subject — the pattern is `_`, which
    // binds nothing, so the symbol stays an ordinary (undeclared) symbol.
    const { value } = run('match 5 {\n  otherwise => otherwise\n}');
    expect(value.toString()).toBe('"otherwise"');
  });

  test('takes a guard, like `_`', () => {
    expect(
      run(
        'match 5 {\n  otherwise if 5 > 3 => "big"\n  _ => "small"\n}'
      ).value.toString()
    ).toBe('"big"');
  });

  test('a non-final `otherwise` draws the irrefutable-case diagnostic', () => {
    expect(diagnostics('match x {\n  otherwise => 1\n  2 => 2\n}')).toContain(
      'match-irrefutable-case'
    );
  });

  test('`otherwise` stays an ordinary identifier outside the pattern head', () => {
    expect(run('let otherwise = 7\notherwise + 1').value.re).toBe(8);
    // Inside a structured pattern it is a BINDING, not a wildcard.
    expect(validEpsil('match x {\n  [otherwise, 2] => otherwise\n}')).toEqual([
      'Match',
      'x',
      ['MatchCase', ['List', '_otherwise', 2], 'otherwise'],
    ]);
  });
});

//
// Range patterns (§8 of the design, 2026-07-31 addendum): `lo..hi` in pattern
// position is an inclusive numeric membership test.
//

describe('EPSIL MATCH — range patterns (parse)', () => {
  test('`lo..hi` lowers to a held two-operand Range pattern', () => {
    expect(validEpsil('match x {\n  1..10 => "in"\n  _ => "out"\n}')).toEqual([
      'Match',
      'x',
      ['MatchCase', ['Range', 1, 10], { str: 'in' }],
      ['MatchCase', '_', { str: 'out' }],
    ]);
  });

  test('the call form `Range(lo, hi)` lowers identically (patternize keys on the operator)', () => {
    expect(
      validEpsil('match x {\n  Range(1, 10) => "in"\n  _ => "out"\n}')
    ).toEqual([
      'Match',
      'x',
      ['MatchCase', ['Range', 1, 10], { str: 'in' }],
      ['MatchCase', '_', { str: 'out' }],
    ]);
  });

  test('negated and infinite bounds are numeric literals', () => {
    expect(
      validEpsil('match x {\n  -3 .. -1 => "neg"\n  _ => "out"\n}')
    ).toEqual([
      'Match',
      'x',
      ['MatchCase', ['Range', -3, -1], { str: 'neg' }],
      ['MatchCase', '_', { str: 'out' }],
    ]);
    expect(
      validEpsil('match x {\n  0..Infinity => "nonneg"\n  _ => "out"\n}')
    ).toEqual([
      'Match',
      'x',
      ['MatchCase', ['Range', 0, 'PositiveInfinity'], { str: 'nonneg' }],
      ['MatchCase', '_', { str: 'out' }],
    ]);
  });

  test('a range pattern serializes back to `lo .. hi`, and so does the range `lo..hi` in expression position', () => {
    const [value] = parseEpsil('match x {\n  1..10 => "in"\n  _ => "out"\n}');
    expect(serializeEpsil(value)).toBe(
      'match x {\n  1 .. 10 => "in"\n  _ => "out"\n}'
    );
    // In expression position, `1..10` is `Range(1, 10, 1)`, which prints as
    // `1 .. 10`; the call `Range(1, 10)` keeps its call spelling.
    expect(serializeEpsil(parseEpsil('let xs = 1..10')[0])).toBe(
      'let xs = 1 .. 10'
    );
    expect(serializeEpsil(parseEpsil('let xs = Range(1, 10)')[0])).toBe(
      'let xs = Range(1, 10)'
    );
  });

  test('ranges are binding-free, so they are legal in or-alternatives', () => {
    expect(
      validEpsil('match x {\n  0..9 | 100..109 => "in"\n  _ => "out"\n}')
    ).toEqual([
      'Match',
      'x',
      [
        'MatchCase',
        ['Alternatives', ['Range', 0, 9], ['Range', 100, 109]],
        { str: 'in' },
      ],
      ['MatchCase', '_', { str: 'out' }],
    ]);
  });
});

describe('EPSIL MATCH — range-pattern diagnostics', () => {
  test('a bare-identifier bound is flagged (it would otherwise bind)', () => {
    expect(diagnostics('match x {\n  n..10 => 1\n  _ => 0\n}')).toContain(
      'range-pattern-bounds'
    );
  });

  test('a computed bound is flagged', () => {
    expect(diagnostics('match x {\n  (1+1)..10 => 1\n  _ => 0\n}')).toContain(
      'range-pattern-bounds'
    );
  });

  test('a NaN bound is flagged', () => {
    expect(diagnostics('match x {\n  NaN..10 => 1\n  _ => 0\n}')).toContain(
      'range-pattern-bounds'
    );
  });

  test('a stepped range is flagged (unsupported in v1)', () => {
    expect(
      diagnostics('match x {\n  Range(1, 10, 2) => 1\n  _ => 0\n}')
    ).toContain('range-pattern-step');
    // `1..10..2` parses as `Range(Range(1, 10), 2)` — also a stepped range.
    expect(diagnostics('match x {\n  1..10..2 => 1\n  _ => 0\n}')).toContain(
      'range-pattern-step'
    );
  });

  test('an empty range (lo > hi) is flagged as an always-dead case', () => {
    expect(diagnostics('match x {\n  10..1 => 1\n  _ => 0\n}')).toContain(
      'range-pattern-empty'
    );
  });

  test('a well-formed range is diagnostic-free (incl. lo == hi)', () => {
    expect(diagnostics('match x {\n  1..10 => 1\n  _ => 0\n}')).toEqual([]);
    expect(diagnostics('match x {\n  2..2 => 1\n  _ => 0\n}')).toEqual([]);
    expect(
      diagnostics('match x {\n  -Infinity..Infinity => 1\n  _ => 0\n}')
    ).toEqual([]);
  });

  test('a `Range` outside pattern position is untouched', () => {
    expect(diagnostics('let xs = n..10\nxs')).toEqual([]);
    // …including a pinned range value, whose operand is an ordinary expression.
    expect(
      diagnostics('match x {\n  == Range(1, 10) => 1\n  _ => 0\n}')
    ).toEqual([]);
  });
});

describe('EPSIL MATCH — range patterns (execute)', () => {
  const inOut = (subject: string): string =>
    run(
      `match ${subject} {\n  1..10 => "in"\n  _ => "out"\n}`
    ).value.toString();

  test('interior and endpoint subjects select; outside falls through', () => {
    expect(inOut('5')).toBe('"in"');
    expect(inOut('1')).toBe('"in"');
    expect(inOut('10')).toBe('"in"');
    expect(inOut('0')).toBe('"out"');
    expect(inOut('11')).toBe('"out"');
  });

  test('float and rational subjects work; non-numbers fall through', () => {
    expect(inOut('2.5')).toBe('"in"');
    expect(inOut('3/2')).toBe('"in"');
    expect(inOut('x')).toBe('"out"'); // symbolic
    expect(inOut('[1, 2]')).toBe('"out"'); // list
    expect(inOut('Range(1, 10)')).toBe('"out"'); // an actual Range value
    expect(inOut('NaN')).toBe('"out"');
    expect(inOut('"a"')).toBe('"out"');
  });

  test('negative and infinite bounds', () => {
    expect(
      run('match -2 {\n  -3 .. -1 => "neg"\n  _ => "out"\n}').value.toString()
    ).toBe('"neg"');
    expect(
      run(
        'match 5 {\n  0..Infinity => "nonneg"\n  _ => "out"\n}'
      ).value.toString()
    ).toBe('"nonneg"');
    expect(
      run(
        'match -5 {\n  0..Infinity => "nonneg"\n  _ => "out"\n}'
      ).value.toString()
    ).toBe('"out"');
  });

  test('or-alternatives of ranges', () => {
    const src = 'match SUBJ {\n  0..9 | 100..109 => "in"\n  _ => "out"\n}';
    expect(run(src.replace('SUBJ', '5')).value.toString()).toBe('"in"');
    expect(run(src.replace('SUBJ', '105')).value.toString()).toBe('"in"');
    expect(run(src.replace('SUBJ', '50')).value.toString()).toBe('"out"');
  });

  test('a guard after a range reads outer-scope names (a range binds nothing)', () => {
    expect(
      run(
        'let lim = 3\nmatch 5 {\n  0..100 if lim > 0 => "in"\n  _ => "out"\n}'
      ).value.toString()
    ).toBe('"in"');
    expect(
      run(
        'let lim = 3\nmatch 5 {\n  0..100 if lim > 10 => "in"\n  _ => "out"\n}'
      ).value.toString()
    ).toBe('"out"');
  });

  test('first-match order wins across overlapping ranges', () => {
    expect(
      run(
        'match 5 {\n  0..10 => "wide"\n  5..6 => "narrow"\n  _ => "out"\n}'
      ).value.toString()
    ).toBe('"wide"');
  });
});

/**
 * Rung 1 of the error-propagation design
 * (`docs/LANGUAGE-MODEL.md`): `match` is the rescue
 * construct at the Epsil surface too. The MathJSON-level pins are in
 * `test/compute-engine/match-expression.test.ts`.
 */
describe('EPSIL MATCH — error subjects (rung 1)', () => {
  test('an error subject falls through literal cases to `_`', () => {
    expect(
      run(
        'match ("a" + 1) {\n  0 => "zero"\n  _ => "rescued"\n}'
      ).value.toString()
    ).toBe('"rescued"');
  });

  test('a bare binding binds the error, and a guard can call `IsError`', () => {
    expect(
      run(
        'match ("a" + 1) {\n  v if IsError(v) => "caught"\n  _ => "no"\n}'
      ).value.toString()
    ).toBe('"caught"');
    expect(
      run(
        'match 5 {\n  v if IsError(v) => "caught"\n  _ => "no"\n}'
      ).value.toString()
    ).toBe('"no"');
  });

  test('an error subject does not match a SHAPE pattern', () => {
    // `"a" + 1` canonicalizes to an invalid `Add`, so `a + b` would otherwise
    // "successfully" destructure a failure. Only `_`, a bare binding, a
    // sequence wildcard, a typed pattern, and an explicit `Error(…)` pattern
    // may match an error subject.
    expect(
      run(
        'match "a" + 1 {\n  a + b => "shape-matched"\n  _ => "wildcard"\n}'
      ).value.toString()
    ).toBe('"wildcard"');
    // A VALID `Add` subject still matches.
    expect(
      run(
        'match x + y {\n  a + b => "shape-matched"\n  _ => "wildcard"\n}'
      ).value.toString()
    ).toBe('"shape-matched"');
  });

  test('an `Error(…)` pattern destructures the error deliberately', () => {
    expect(
      run(
        'match Error("oops") {\n  Error(c) => c\n  _ => "wildcard"\n}'
      ).value.toString()
    ).toBe('"oops"');
  });

  test('a typed pattern does not bind an error subject', () => {
    expect(
      run(
        'match ("a" + 1) {\n  v: number => "num"\n  _ => "fell"\n}'
      ).value.toString()
    ).toBe('"fell"');
    expect(
      run('match 5 {\n  v: number => "num"\n  _ => "fell"\n}').value.toString()
    ).toBe('"num"');
  });

  test('`v: !error` and compound annotations now RESOLVE (the if-let prerequisite)', () => {
    // Formerly a pinned GAP: non-simple annotations were diagnosed
    // `type-pattern-unsupported` and their cases fell through for every
    // subject. The typed-pattern work (first-class types phase 2,
    // `docs/TYPE-SYSTEM.md`) lifted the
    // restriction: the annotation lowers to `MatchesType(v, TypeFrom("T"))`
    // and full type expressions decide their cases.
    expect(
      diagnostics('match 5 {\n  v: !error => "bound"\n  _ => "fell"\n}')
    ).toEqual([]);
    expect(
      diagnostics('match 5 {\n  v: list<integer> => "L"\n  _ => "fell"\n}')
    ).toEqual([]);
    expect(
      diagnostics('match 5 {\n  v: number => "num"\n  _ => "fell"\n}')
    ).toEqual([]);
    // A non-error subject BINDS through `v: !error`...
    expect(
      run(
        'match 5 {\n  v: !error => "bound"\n  _ => "fell"\n}'
      ).value.toString()
    ).toBe('"bound"');
    // ...and an error subject falls through it.
    expect(
      run(
        'match ("a" + 1) {\n  v: !error => "bound"\n  _ => "fell"\n}'
      ).value.toString()
    ).toBe('"fell"');
  });
});

describe('EPSIL MATCH — per-evaluation closures (regression, 2026-08-01)', () => {
  // Guard/body closures used to be cached on the dispatch plan at FIRST
  // evaluation, baking that call's frame into every later call: repeated
  // calls returned stale values, and a base-case-only first call made later
  // recursion descend past the base case forever.

  it('repeated calls of a match-bodied function see each frame', () => {
    const r = run(
      'function ff(n) { match n { 0 => 1; _ => n + 100 } }\n' +
        '[ff(5), ff(7), ff(9), ff(0)]'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('[105,107,109,1]');
  });

  it('recursive fib works after a base-case-only first call', () => {
    const r = run(
      'function fib(n: integer) -> integer { match n { 0 => 0; 1 => 1; _ => fib(n-1) + fib(n-2) } }\n' +
        'fib(0)\n' +
        'fib(10)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('55');
  });
});

//
// Phase 3 of the parameterized-nominal design
// (`docs/TYPE-SYSTEM.md` and the
// §10 "Recursion" obligation): `match` reads a parameterized nominal at its
// instantiated body. The `match` machinery itself is unchanged — a case binds
// VALUES, so the tagged application matches structurally exactly as a
// non-parameterized nominal does.
//
describe('EPSIL MATCH — parameterized nominal subjects (§6)', () => {
  /** `type tree<T> = tuple<value: T, children: list<tree<T>>>` — unannotated,
   * so `out` by the verified default (§4.4). */
  const TREE = 'type tree<T> = tuple<value: T, children: list<tree<T>>>\n';

  it('binds the payload of a tree<T>', () => {
    const r = run(TREE + 'let t = tree(1, [])\nmatch t { tree(v, cs) => v }');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('1');
  });

  it('binds and evaluates at every level of a 3-deep tree', () => {
    const r = run(
      TREE +
        'let t = tree(1, [tree(2, [tree(3, [])])])\n' +
        'match t { tree(v1, cs1) => [v1, ' +
        'match cs1[1] { tree(v2, cs2) => v2 }, ' +
        'match cs1[1] { tree(v2, cs2) => ' +
        'match cs2[1] { tree(v3, cs3) => v3 } }] }'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('[1,2,3]');
  });

  it('the children capture is the nested applications, unexpanded', () => {
    const r = run(
      TREE +
        'let t = tree(1, [tree(2, []), tree(3, [])])\n' +
        'match t { tree(v, cs) => cs }'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('[tree(2, []),tree(3, [])]');
  });

  // The §1 motivating program: a `map` over a recursive parametric container.
  it('a recursive map over a tree rebuilds it with f applied to each value', () => {
    const r = run(
      TREE +
        'function mapTree(t) { match t { tree(v, cs) => ' +
        'tree(v * 10, Map(mapTree, cs)) } }\n' +
        'let t = tree(1, [tree(2, [tree(3, [])]), tree(4, [])])\n' +
        'let m = mapTree(t)\n' +
        '[m.value, m.children[1].value, m.children[1].children[1].value, ' +
        'm.children[2].value]'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('[10,20,30,40]');
  });

  it('the map result is still a tree<T>', () => {
    const r = run(
      TREE +
        'function mapTree(t) { match t { tree(v, cs) => ' +
        'tree(v * 10, Map(mapTree, cs)) } }\n' +
        'mapTree(tree(1, [tree(2, [])]))'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.type.toString()).toBe('tree<integer>');
  });
});

describe('EPSIL MATCH — lazy list subjects', () => {
  // A list VALUE is often lazy: `Rest(xs)`, `Drop(xs, 1)` or `Range(1, 3)`
  // evaluate to a finite indexed collection whose operator is not `List`. A
  // list pattern is structural and needs list elements to descend into, so
  // a case that holds a list pattern reads such a subject as a list
  // (`lazyListLength` in src/compute-engine/boxed-expression/match-dispatch.ts).
  // Before that, `match Rest([1, 2, 3]) { [h, ...] => h; _ => "no" }` took
  // the wildcard.
  test('Rest, Drop and Range subjects match a list pattern', () => {
    expect(
      run('match Rest([1, 2, 3]) { [h, ...] => h; _ => "no" }').value.re
    ).toBe(2);
    expect(
      run('match Drop([1, 2, 3], 1) { [a, b] => a * b; _ => "no" }').value.re
    ).toBe(6);
    expect(
      run('match Range(1, 3) { [a, b, c] => a + b + c; _ => "no" }').value.re
    ).toBe(6);
  });

  test('the rest binding of a lazy subject is itself matchable', () => {
    expect(
      run(
        'match Rest([1, 2, 3]) { [_, ...t] => match [t] { [x] => x; _ => "no-inner" }; _ => "no" }'
      ).value.re
    ).toBe(3);
  });

  test('a string is text, not a list, and a tuple stays atomic', () => {
    expect(run('match "abc" { [h, ...] => h; _ => "no" }').value.string).toBe(
      'no'
    );
    expect(
      run('match (1, 2) { [a, b] => a; (a, b) => b; _ => "no" }').value.re
    ).toBe(2);
  });

  test('an earlier case still sees the subject as it is', () => {
    // Only the case that holds the list pattern reads the subject as a list:
    // a pin ahead of it compares the lazy value verbatim and wins, and the
    // order of the two cases decides.
    expect(
      run(
        'let r = Range(1, 3)\nmatch r { == r => "pinned"; [a, b, c] => a; _ => "no" }'
      ).value.string
    ).toBe('pinned');
    expect(
      run(
        'let r = Range(1, 3)\nmatch r { [a, b, c] => a; == r => "pinned"; _ => "no" }'
      ).value.re
    ).toBe(1);
  });

  test('a case without a list pattern leaves the subject alone', () => {
    // No materialization is needed to take the wildcard, and a lazy subject
    // handed to the body is still the collection it was.
    expect(
      run('match Rest([1, 2, 3]) { 0 => "zero"; x => Length(x) }').value.re
    ).toBe(2);
  });
});

describe('EPSIL MATCH — the location of an error in a case', () => {
  const G = 'function g(x) { 1/x }\n';

  test('the error of the body of the selected case is placed on that case', () => {
    const source =
      G + 'let n = 2\nlet v = match n {\n  1 => 0\n  _ => g("a")\n}\nv';
    const { diagnostics } = run(source);
    expect(diagnostics).toHaveLength(1);
    const [start, end] = diagnostics[0].range;
    expect(source.slice(start, end)).toBe('_ => g("a")');
    expect(String(diagnostics[0].message[2])).toBe('in Match argument 3');
  });

  test('a case of a match that is not the selected one is not reported', () => {
    const source =
      G + 'let n = 1\nlet v = match n {\n  1 => 0\n  _ => g("a")\n}\nv';
    expect(run(source).diagnostics).toEqual([]);
  });
});

// A name that a case binds is a name of the case, not a use of a local that
// the program or the block declares later (CE-3126). A name of the case that
// the case does not bind is a use, and a use before the declaration is a
// static error (`read-before-declaration`).
describe('EPSIL MATCH — a name of a case and a later declaration', () => {
  /** The value of `source`, and the code and the source text of each of its
   * diagnostics. */
  function result(source: string): {
    value: unknown;
    diagnostics: [string, string][];
  } {
    const { value, diagnostics } = run(source);
    return {
      value: value.json,
      diagnostics: diagnostics.map((d) => [
        String(d.message[3] ?? d.message[0]),
        source.slice(d.range[0], d.range[1]),
      ]),
    };
  }

  test.each([
    ['let s = match 2 {\n  k => k + 1\n}\nconst k = 5\ns', 3],
    [
      'let s = match 2 {\n  k if k > 1 => k + 1\n  _ => 0\n}\nconst k = 5\ns',
      3,
    ],
    [
      'let s = match [2, 3] {\n  [k, j] => k + j\n  _ => 0\n}\nconst k = 5\ns',
      5,
    ],
    // A block in the body that declares the name.
    ['let s = match 2 {\n  j => do { let k = j; k }\n}\nconst k = 5\ns', 2],
    // A comprehension in the body whose index is the name.
    [
      'let s = match 3 {\n  j => [k * 2 for k in 1..j]\n}\nconst k = 5\ns',
      ['List', 2, 4, 6],
    ],
    // In a block.
    ['do {\n  let r = match 2 { k => k * 10 }\n  let k = 1\n  r + k\n}', 21],
  ])('%s', (source, expected) => {
    expect(result(source)).toEqual({ value: expected, diagnostics: [] });
  });

  test.each([
    // The body reads the local.
    ['let s = match 2 {\n  _ => k\n}\nconst k = 5\ns', 'k'],
    // A pin reads the local: the pattern is outside the names of its case.
    ['let s = match 2 {\n  == k => 1\n  _ => 0\n}\nconst k = 5\ns', 'k'],
    // A block in the body reads the local.
    ['let s = match 2 {\n  j => do { let a = k; a }\n}\nconst k = 5\ns', 'k'],
    // The initializer of a declaration of the name reads the local.
    [
      'let s = match 2 {\n  j => do { let k = k + j; k }\n}\nconst k = 5\ns',
      'k',
    ],
    // The domain of a comprehension whose index is the name reads the local.
    ['let s = match 2 {\n  j => [k for k in 1..k]\n}\nconst k = 5\ns', 'k'],
    // A bound of a clause in the flat spelling reads the local.
    ['let s = match 2 {\n  j => Sum(k, k, 1, k)\n}\nconst k = 5\ns', 'k'],
    // A capture of another case does not bind the name in this case.
    [
      'let s = match 2 {\n  1 => 0\n  k if k > 5 => k\n  _ => k\n}\nconst k = 5\ns',
      'k',
    ],
  ])('%s', (source, name) => {
    expect(result(source).diagnostics).toEqual([
      ['read-before-declaration', name],
    ]);
  });
});

describe('Epsil pattern constraints', () => {
  test('a malformed constraint reports only the bad operand', () => {
    expect(diagnostics('match x { :bad => 1; _ => 0 }')).toEqual([
      'type-annotation-error',
    ]);
    expect(diagnostics('match x { n in => n; _ => 0 }')).toEqual([
      'expression-expected',
    ]);
  });

  test.each([
    ['match 4 { = 2 + 2 => 1; _ => 0 }', '1'],
    ['match pi { = pi => 1; _ => 0 }', '1'],
    ['match 2.5 { :integer => 1; :real => 2 }', '2'],
    ['match 2.5 { in 1..3 => 1; 1..3 => 2 }', '2'],
    ['match 2 { in set(1, 2) => 1; _ => 0 }', '1'],
    ['let xs = [3, 5]; match 4 { in xs => 1; _ => 0 }', '0'],
    ['let hi = 5; match 4 { n in 1..hi if n > 2 => n; _ => 0 }', '4'],
    ['match (pi, 3, 2) { (= pi, :integer, n in 1..3) => n; _ => 0 }', '2'],
    ['match (1, 2) { (:integer, :integer) => 1; _ => 0 }', '1'],
    ['match [1, 4] { [in 1..3, in 1..3] => 1; _ => 0 }', '0'],
    ['match {x: 3} { {x: :integer} => 1; _ => 0 }', '1'],
    ['match sin(1) { sin(:integer) => 1; _ => 0 }', '1'],
    ['if let (:integer, n in 1..3) = (3, 2) { n } else { 0 }', '2'],
    ['let matchSubject_1 = 7; match 3 { :integer => matchSubject_1 }', '7'],
  ])('%s', (source, expected) => {
    expect(diagnostics(source)).toEqual([]);
    expect(run(source).value.toString()).toBe(expected);
  });

  test.each([
    'match x { = pi => 1; :integer => 2; in xs => 3; _ => 0 }',
    'match x { (:integer, n in 1..hi) if n > 1 => n; _ => 0 }',
    'match x { sin(= pi) => 1; sin(:real) => 2; _ => 0 }',
    'match x { :!error => 1; _ => 0 }',
    'if let [in xs, :integer] = items { 1 }',
    'while let n in 1..3 = x { break }',
  ])('round trip %s', (source) => {
    const printed = serializeEpsil(parseEpsil(source)[0]);
    expect(printed).not.toContain('matchSubject_');
    expect(diagnostics(printed)).toEqual([]);
    expect(validEpsil(printed)).toEqual(validEpsil(source));
  });
});

// The guard and the body of a case are boxed once, in the static scope of the
// `match`, and used again by the later calls and iterations.
describe('EPSIL MATCH: a case is boxed once (CE-3898)', () => {
  const WITNESS = `type Ev = tick(k: integer) | tock
type Box = object{a: integer, b: integer, c: integer}
function handle(x: Box, k: integer) {
  x.a = x.a + k
  x.b = x.b + 1
  x.c = x.c + 2
}
function blockBody(x: Box, n: integer) {
  for k in 1..n {
    match tick(k) {
      tick(j) => {
        x.a = x.a + j
        x.b = x.b + 1
        x.c = x.c + 2
      }
      _ => nothing
    }
  }
}
function callBody(x: Box, n: integer) {
  for k in 1..n {
    match tick(k) {
      tick(j) => handle(x, j)
      _ => nothing
    }
  }
}
let x = Box(a: 0, b: 0, c: 0)
let (t1, _) = timing(blockBody(x, 300))
let (t2, _) = timing(callBody(x, 300))
(t1 / 300, t2 / 300)`;

  test('the witness: a block body does not cost twice the call', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, WITNESS);
    expect(result.diagnostics).toEqual([]);
    const value = result.value;
    const [block, call] = [1, 2].map((i) => value.at(i)!.re);
    expect(block).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(0);
    // The two loops did the same work: 2 × (1 + … + 300), 600 and 1200.
    expect(executeEpsil(ce, '(x.a, x.b, x.c)').value.toString()).toBe(
      '(90300, 600, 1200)'
    );
    // Machine-dependent: only under `CE_PERF=1`. The ratio was 1.85.
    if (process.env.CE_PERF === '1') expect(block / call).toBeLessThan(1.6);
  });

  /** The number of times the call `probe(…)` is boxed when `source` runs. */
  function boxings(source: string): number {
    const ce = new ComputeEngine();
    let count = 0;
    ce.declare('probe', {
      signature: '(number) -> number',
      canonical: (ops, { engine }) => {
        count += 1;
        return engine._fn(
          'probe',
          ops.map((x) => x.canonical)
        );
      },
      evaluate: ([x]) => x,
    });
    const result = executeEpsil(ce, source);
    expect(result.diagnostics).toEqual([]);
    return count;
  }

  test.each([
    [
      'a block body with a local',
      (n: number) => `function f(n) {
  let s = 0
  for k in 1..n { match k { j => { let d = probe(j); s = s + d } } }
  s
}
f(${n})`,
    ],
    [
      'a guard',
      (n: number) => `function f(n) {
  let s = 0
  for k in 1..n { match k { j if probe(j) > 3 => { s = s + 1 }; _ => nothing } }
  s
}
f(${n})`,
    ],
    [
      // The boxing of one case must not make the other one outdated.
      'two cases used in turn, each with a local',
      (n: number) => `function f(n) {
  let s = 0
  for k in 1..n {
    match k { j => { let d = probe(j); s = s + d } }
    match k { j => { let e = [probe(j), 1]; s = s + e[1] } }
  }
  s
}
f(${n})`,
    ],
    [
      'a case in a function that is called at each iteration',
      (
        n: number
      ) => `function g(k) { match k { j => { let d = probe(j); d + k } } }
function f(n) { let s = 0; for k in 1..n { s = s + g(k) }; s }
f(${n})`,
    ],
  ])('the number of boxings does not grow: %s', (_name, program) => {
    expect(boxings(program(40))).toBe(boxings(program(10)));
  });

  test.each([
    [
      'a recursive function reads its own parameter',
      'function f(n) { match n { 0 => 1; m => m * f(m - 1) + n } }\n(f(3), f(1), f(3))',
      '(21, 2, 21)',
    ],
    [
      'the parameter around the match has the value of each call',
      'function f(n, a) { match n { 0 => a; m => f(m - 1, a + n) } }\n(f(5, 0), f(3, 10), f(0, 7))',
      '(15, 16, 7)',
    ],
    [
      'a number, then a list',
      'function f(n) { match 1 { _ => n * 2 } }\n(f(3), f([1, 2]), f(4))',
      '(6, [2,4], 8)',
    ],
    [
      'a function made in a case keeps the values of its call',
      'function g(n) { match n { m => x => x + m + n } }\nlet a = g(1)\nlet b = g(10)\n(a(1), b(1), a(2))',
      '(3, 21, 4)',
    ],
    [
      'a function made in a case keeps the values of its iteration',
      'let hs = []\nfor k in 1..3 { match k { j => { hs = [...hs, x => x + j * 10] } } }\n(hs[1](1), hs[2](1), hs[3](1))',
      '(11, 21, 31)',
    ],
    [
      'a local assigned in a case has one value for each closure',
      'function mk() { let c = 0; () => { match 1 { _ => { c = c + 1; c } } } }\nlet a = mk()\nlet b = mk()\n(a(), a(), b(), a(), b())',
      '(1, 2, 1, 3, 2)',
    ],
    [
      'a variable that changes type between two uses',
      'let v: any = 1\nfunction f(k) { match k { _ => v * 2 } }\nlet a = f(1)\nv = [1, 2, 3]\nlet b = f(1)\n(a, b)',
      '(2, [2,4,6])',
    ],
    [
      'a function passed as an argument differs at each call',
      'function f(n, h) { match n { m => h(m) } }\n(f(2, x => x + 1), f(3, x => x * 5))',
      '(3, 15)',
    ],
  ])('%s', (_name, source, expected) => {
    expect(run(source).value.toString()).toBe(expected);
  });

  test('a definition made after the first use is read by the next one', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function f(n) { match n { m => q(m) } }');
    expect(executeEpsil(ce, 'f(5)').value.toString()).toBe('q(5)');
    executeEpsil(ce, 'function q(x) { x + 1 }');
    expect(executeEpsil(ce, 'f(5)').value.toString()).toBe('6');
    executeEpsil(ce, 'function q(x) { x + 100 }');
    expect(executeEpsil(ce, 'f(5)').value.toString()).toBe('105');
  });

  // The choice between a product and a call, or between an element and a
  // subscripted name, does not depend on the value of the parameter.
  test.each([
    ['InvisibleOperator', ['InvisibleOperator', 'a', ['Delimiter', 3]]],
    ['Subscript', ['Subscript', 'a', 2]],
    ['Multiply', ['Multiply', 'a', 3]],
    ['At', ['At', 'a', 2]],
  ] as [string, MathJsonExpression][])(
    'a case reads %s of a parameter as a plain function does',
    (_name, body) => {
      const ce = new ComputeEngine();
      const value = (b: MathJsonExpression, arg: MathJsonExpression) =>
        ce
          .box(['Apply', ['Function', b, 'a'], arg])
          .evaluate()
          .toString();
      for (const arg of [5, ['List', 1, 2]] as MathJsonExpression[])
        expect(value(['Match', 1, ['MatchCase', '_', body]], arg)).toBe(
          value(body, arg)
        );
    }
  );

  test('a scope that a host pushes gives its own value to a free name', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 4);
    const m = ce.box(['Match', 3, ['MatchCase', '_m', ['Add', 'm', 'w']]]);
    expect(m.evaluate().toString()).toBe('7');
    ce.pushScope();
    ce.declare('w', { type: 'integer', value: 100 });
    expect(m.evaluate().toString()).toBe('103');
    ce.popScope();
    expect(m.evaluate().toString()).toBe('7');
  });
});
