import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { broadcastCallbackResultType } from '../../../src/compute-engine/boxed-expression/callback-broadcast-admission';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';

//
// Type defects of the collection operators found by the tuple-source fix
// (ROADMAP.md, "Defects found by the tuple-source fix" and "Collection
// results that can hold an absent element, after the `Join` fix"). Each case
// checks that the static type of the expression holds its value
// (`value.type.matches(expr.type)`), on the `ce.box` route, on the `ce.parse`
// route where the call can be written in LaTeX, and on the Epsil route where
// it is practical. A lazy value is first listed into a literal, which is
// typed from its elements.
//

/** The value as a literal collection, typed from its elements. A keyed
 * view is materialized (into a `Dictionary`), a string is kept as it is. */
function listed(engine: ComputeEngine, v: Expression): Expression {
  if (v.type.matches('string')) return v;
  if (!v.isCollection || v.isFiniteCollection !== true) return v;
  if (['List', 'Set', 'Tuple', 'Dictionary'].includes(v.operator)) return v;
  if (v.type.matches('dictionary<any>') || v.type.matches('record'))
    return v.evaluate({ materialization: true });
  return engine.function(v.type.matches('set<any>') ? 'Set' : 'List', [
    ...v.each(),
  ]);
}

/** Check the static type of `expr`, and that it holds the value. Answer the
 * value, printed. */
function expectTypeHoldsValue(
  engine: ComputeEngine,
  expr: Expression,
  type: string
): string {
  expect(expr.isValid).toBe(true);
  expect(expr.type.toString()).toBe(type);
  const value = listed(engine, expr.evaluate());
  expect(value.type.matches(expr.type)).toBe(true);
  return value.toString();
}

/** Run an Epsil program; answer its value and the type of the value. */
function epsil(source: string): [string, string] {
  const engine = new ComputeEngine();
  const parseLatex = (latex: string): MathJsonExpression =>
    engine.parse(latex).json;
  const { value, diagnostics } = executeEpsil(engine, source, { parseLatex });
  expect(diagnostics).toEqual([]);
  return [value.toString(), value.type.toString()];
}

const ADD_10: MathJsonExpression = ['Function', ['Add', 'x', 10], 'x'];
const POSITIVE: MathJsonExpression = ['Function', ['Greater', 'x', 0], 'x'];

describe('1. FLATMAP OVER A SOURCE WITH ABSENT CELLS', () => {
  // The callback gets an absent cell as it is: `x ↦ [x, x]` gives
  // `[Missing, Missing]` for it. Before, the result was typed `list<number>`.
  // The source is typed from its value, `list<integer | missing>`: a declared
  // type cannot name `missing`.
  const engine = new ComputeEngine();
  engine.assign('l', engine.box(['List', 1, 'Missing']));

  test.each([
    [
      ['Function', ['List', 'x', 'x'], 'x'],
      'list<integer | missing>',
      '[1,1,"Missing","Missing"]',
    ],
    [['Function', 'x', 'x'], 'list<missing | unknown>', '[1,"Missing"]'],
    [
      ['Function', ['Add', 'x', 1], 'x'],
      'list<integer | missing>',
      '[2,"Missing"]',
    ],
    ['Sqrt', 'list<complex | infinity | missing>', '[1,"Missing"]'],
    // `IsPrime(Missing)` is `Missing`: before, typed `list<boolean>`.
    ['IsPrime', 'list<boolean | missing>', '["False","Missing"]'],
    // A call with `Missing` at an annotated numeric parameter is `Missing`,
    // spliced as one element, and the result type has a `missing` arm.
    [
      ['Function', ['List', 'x'], ['Typed', 'x', "'integer'"]],
      'list<integer | missing>',
      '[1,"Missing"]',
    ],
    // A `Missing` the callback returns for a present cell is kept beside the
    // `Missing` of the absent cell.
    [
      ['Function', ['List', 'x', 'Missing'], ['Typed', 'x', "'integer'"]],
      'list<integer | missing>',
      '[1,"Missing","Missing"]',
    ],
  ] as [MathJsonExpression, string, string][])('%j', (fn, type, value) => {
    expect(
      expectTypeHoldsValue(engine, engine.box(['FlatMap', 'l', fn]), type)
    ).toBe(value);
  });

  test('the parse route', () => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.parse('\\operatorname{FlatMap}(l, x \\mapsto [x, x])'),
        'list<integer | missing>'
      )
    ).toBe('[1,1,"Missing","Missing"]');
    expect(
      expectTypeHoldsValue(
        engine,
        engine.parse(
          '\\operatorname{FlatMap}(l, (x: \\mathrm{integer}) \\mapsto [x])'
        ),
        'list<integer | missing>'
      )
    ).toBe('[1,"Missing"]');
  });

  test('the parse route: a returned Missing beside an absent cell', () => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.parse(
          '\\operatorname{FlatMap}(l, (x: \\mathrm{integer}) \\mapsto [x, \\mathrm{Missing}])'
        ),
        'list<integer | missing>'
      )
    ).toBe('[1,"Missing","Missing"]');
  });

  test('the Epsil route', () => {
    expect(epsil('let l = [1, Missing]\nflatMap(l, x => [x, x])')).toEqual([
      '[1,1,"Missing","Missing"]',
      'list<missing | number>',
    ]);
  });

  test('a callback result that is a union of a list and an absent value', () => {
    // `Reverse(x)` over cells `list<integer> | missing` is a list or
    // `Missing`: the list is spliced, `Missing` is one element.
    const e = new ComputeEngine();
    for (const expr of [
      e.box([
        'FlatMap',
        ['List', ['List', 1, 2], 'Missing'],
        ['Function', ['Reverse', 'x'], 'x'],
      ]),
      e.parse(
        '\\operatorname{FlatMap}([[1, 2], \\mathrm{Missing}], x \\mapsto \\operatorname{Reverse}(x))'
      ),
    ])
      expect(expectTypeHoldsValue(e, expr, 'list<integer | missing>')).toBe(
        '[2,1,"Missing"]'
      );
  });

  test('a callback result typed with a self-referential alias', () => {
    // `cyc = cyc | list<integer>`: the splice walk unfolded it forever.
    const e = new ComputeEngine();
    e.declareType('cyc', 'cyc | list<integer>', { alias: true });
    e.declare('f', '(integer) -> cyc');
    e.assign('f', e.box(['Function', ['List', 'x', 'x'], 'x']));
    for (const expr of [
      e.box(['FlatMap', ['List', 1], 'f']),
      e.parse('\\operatorname{FlatMap}([1], f)'),
      e.function('FlatMap', [e.box(['List', 1]), e.symbol('f')]),
    ])
      expect(expectTypeHoldsValue(e, expr, 'list<integer>')).toBe('[1,1]');
  });

  test('a source with no absent cell keeps its type', () => {
    const e = new ComputeEngine();
    e.declare('i', 'list<integer>');
    e.assign('i', e.box(['List', 1, 2]));
    expect(
      e
        .box(['FlatMap', 'i', ['Function', ['List', 'x', 'x'], 'x']])
        .type.toString()
    ).toBe('list<integer>');
  });
});

describe('1b. MAP OF A LITERAL WITH AN ANNOTATED PARAMETER OVER ABSENT CELLS', () => {
  // A call with `Missing` at an annotated numeric parameter is `Missing`,
  // whatever the body, as an operator over `Missing` is:
  // `Map((x: integer) ↦ x + 1, m)` is `[2, Missing]`, typed
  // `list<integer | missing>`.
  const engine = new ComputeEngine();
  engine.assign('m', engine.box(['List', 1, 'Missing']));
  const annotated = (body: MathJsonExpression): MathJsonExpression => [
    'Function',
    body,
    ['Typed', 'x', "'integer'"],
  ];

  test.each([
    [['Add', 'x', 1], 'list<integer | missing>', '[2,"Missing"]'],
    [['List', 'x'], 'list<missing | vector<integer^1>>', '[[1],"Missing"]'],
    // A `Missing` that the body returns for a present cell is kept beside the
    // `Missing` of the absent cell.
    [
      ['If', ['Greater', 'x', 0], 'Missing', 'x'],
      'list<integer | missing>',
      '["Missing","Missing"]',
    ],
    [['Greater', 'x', 0], 'list<boolean | missing>', '["True","Missing"]'],
  ] as [MathJsonExpression, string, string][])('%j', (body, type, value) => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box(['Map', annotated(body), 'm']),
        type
      )
    ).toBe(value);
  });

  test('several sources of an abstract collection type', () => {
    // The result is an `indexed_collection`: the `Missing` that the body
    // returns for a present cell is kept beside the `Missing` of the absent
    // cell.
    // A store into a declared name accepts a value that holds `Missing`
    // where the declared type accepts a present value.
    const e = new ComputeEngine();
    e.declare('ca', 'collection<integer>');
    e.assign('ca', e.box(['List', 1, 'Missing']));
    e.declare('cb', 'collection<integer>');
    e.assign('cb', e.box(['List', 2, 3]));
    for (const expr of [
      e.box([
        'Map',
        [
          'Function',
          ['If', ['Greater', 'x', 0], 'Missing', 'x'],
          ['Typed', 'x', "'integer'"],
          ['Typed', 'y', "'integer'"],
        ],
        'ca',
        'cb',
      ]),
      e.parse(
        '\\operatorname{Map}((x: \\mathrm{integer}, y: \\mathrm{integer}) \\mapsto \\operatorname{If}(x > 0, \\mathrm{Missing}, x), \\mathrm{ca}, \\mathrm{cb})'
      ),
    ])
      expect(
        expectTypeHoldsValue(e, expr, 'indexed_collection<integer | missing>')
      ).toBe('["Missing","Missing"]');
  });

  test('the parse route', () => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.parse(
          '\\operatorname{Map}((x: \\mathrm{integer}) \\mapsto x + 1, m)'
        ),
        'list<integer | missing>'
      )
    ).toBe('[2,"Missing"]');
  });
});

describe('2. A VIEW OVER AN ABSENT SOURCE', () => {
  // A declared type cannot name `missing` (`Missing` is a result only), so a
  // view over a source typed `list<integer> | missing` is no longer written.
  test('an absent source keeps the view as written', () => {
    const e = new ComputeEngine();
    e.assign('c', 'Missing');
    const expr = e.box(['Map', ADD_10, 'c']);
    expect(expr.toString()).toBe('Map((x) => x + 10, c)');
    expect(expr.evaluate().toString()).toBe('"Missing"');
  });
});

describe('3. ALL-ABSENT TUPLES BELONG TO THE COLLECTION FAMILY', () => {
  // Tuple construction retains the positions; a bare collection contract
  // does not exclude them merely because all coordinates are absent.
  test.each([['Map'], ['Scan'], ['Reduce'], ['Any'], ['ArgMax']])(
    '%s',
    (op) => {
      const engine = new ComputeEngine();
      engine.assign('m', engine.box(['Tuple', 'Missing', 'Missing']));
      const json: MathJsonExpression =
        op === 'Map'
          ? ['Map', ADD_10, 'm']
          : op === 'Scan'
            ? ['Scan', 'm', 'Add']
            : op === 'Reduce'
              ? ['Reduce', 'm', 'Add', 0]
              : op === 'Any'
                ? ['Any', 'm', POSITIVE]
                : ['ArgMax', 'm'];
      expect(engine.box(json).isValid).toBe(true);
    }
  );
});

describe('6. THE RESULT KIND OVER A STRING HELD BY A SYMBOL OF A WIDER TYPE', () => {
  // `Dedup("aab")` is the string `"ab"`. Over `c: list<integer> | string`,
  // a string literal held by `c` gave the list `["a", "b"]`, and an
  // application that evaluates to a string gave the string.
  const HELD: [string, (e: ComputeEngine) => void][] = [
    ['a string literal', (e) => e.assign('c', e.box("'aab'"))],
    [
      'a StringJoin application',
      (e) => e.assign('c', e.box(['StringJoin', ['List', "'a'", "'ab'"]])),
    ],
  ];
  test.each(HELD)('%s', (_, assign) => {
    const engine = new ComputeEngine();
    engine.declare('c', 'list<integer> | string');
    assign(engine);
    for (const [json, value] of [
      [['Dedup', 'c'], '"ab"'],
      [['Filter', 'c', ['Function', 'True', 'x']], '"aab"'],
      [['TakeWhile', 'c', ['Function', 'True', 'x']], '"aab"'],
    ] as [MathJsonExpression, string][]) {
      const expr = engine.box(json);
      const v = expr.evaluate();
      expect(v.toString()).toBe(value);
      expect(v.type.matches(expr.type)).toBe(true);
    }
    expect(engine.box(['Dedup', "'aab'"]).evaluate().toString()).toBe('"ab"');
  });

  test('a view over the symbol gives a string too', () => {
    // Before, `Dedup(Filter(c, p))` was the list `["a", "b"]`.
    const engine = new ComputeEngine();
    engine.declare('c', 'list<integer> | string');
    engine.assign('c', engine.box("'aab'"));
    for (const expr of [
      engine.box(['Dedup', ['Filter', 'c', ['Function', 'True', 'x']]]),
      engine.parse(
        '\\operatorname{Dedup}(\\operatorname{Filter}(c, x \\mapsto \\mathrm{True}))'
      ),
    ]) {
      expect(expr.type.toString()).toBe(
        'list<character> | list<integer> | string'
      );
      const v = expr.evaluate();
      expect(v.toString()).toBe('"ab"');
      expect(v.type.matches(expr.type)).toBe(true);
    }
  });

  test('a view over the symbol holding a list stays a view', () => {
    const engine = new ComputeEngine();
    engine.declare('c', 'list<integer> | string');
    engine.assign('c', engine.box(['List', 1, 1, 2]));
    const expr = engine.box([
      'Dedup',
      ['Filter', 'c', ['Function', 'True', 'x']],
    ]);
    const v = expr.evaluate();
    expect(v.operator).toBe('Dedup');
    const items = listed(engine, v);
    expect(items.toString()).toBe('[1,2]');
    expect(items.type.matches(expr.type)).toBe(true);
  });

  test('Map keeps the symbol', () => {
    const engine = new ComputeEngine();
    engine.declare('c', 'list<integer> | string');
    engine.assign('c', engine.box("'aab'"));
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box(['Map', ['Function', 'x', 'x'], 'c']),
        'list<nothing | unknown>'
      )
    ).toBe('["a","a","b"]');
  });

  test('the parse route', () => {
    const engine = new ComputeEngine();
    engine.declare('c', 'list<integer> | string');
    engine.assign('c', engine.parse('\\text{aab}'));
    const expr = engine.parse('\\operatorname{Dedup}(c)');
    const v = expr.evaluate();
    expect(v.toString()).toBe('"ab"');
    expect(v.type.matches(expr.type)).toBe(true);
  });

  test('the Epsil route', () => {
    expect(epsil('let c: list<integer> | string = "aab"\ndedup(c)')).toEqual([
      '"ab"',
      'string',
    ]);
  });
});

describe('7. A DECLARED SOURCE THAT CAN BE ABSENT', () => {
  test('a declared type that names missing is an error', () => {
    // `Missing` is a result only: a symbol cannot be declared absent.
    const engine = new ComputeEngine();
    expect(() => engine.declare('n', 'missing | integer')).toThrow(
      /cannot be declared/
    );
  });
});

describe('8. MAP OVER AN ALIAS OF A TUPLE', () => {
  // `q: P`, with `P` an alias of a tuple type, was typed
  // `collection<number>`: the alias was not read as its definition.
  const engine = new ComputeEngine();
  engine.declareType('P', 'tuple<integer, integer>', { alias: true });
  engine.declare('q', 'P');
  engine.assign('q', engine.box(['Tuple', 1, 4]));

  test.each([
    [ADD_10, 'list<integer>', '[11,14]'],
    ['Sqrt', 'list<complex>', '[1,2]'],
  ] as [MathJsonExpression, string, string][])('%j', (fn, type, value) => {
    expect(
      expectTypeHoldsValue(engine, engine.box(['Map', fn, 'q']), type)
    ).toBe(value);
  });

  test('the parse route', () => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.parse('\\operatorname{Map}(x \\mapsto x + 10, q)'),
        'list<integer>'
      )
    ).toBe('[11,14]');
  });

  test('a self-referential alias does not unfold forever', () => {
    const e = new ComputeEngine();
    e.declareType('cyc', 'cyc | list<integer>', { alias: true });
    e.declare('k', 'cyc');
    e.assign('k', e.box(['List', 1, 2]));
    const expr = e.box(['Map', ADD_10, 'k']);
    expect(() => expr.type.toString()).not.toThrow();
    const items = e.function('List', [...expr.evaluate().each()]);
    expect(items.toString()).toBe('[11,12]');
    expect(items.type.matches(expr.type)).toBe(true);
  });
});

describe('9. FILTER AND DEDUP OVER A DICTIONARY', () => {
  // A filtered or deduplicated dictionary is a dictionary. Before, the view
  // was listed as a `Set` of entry tuples.
  const SECOND_POSITIVE: MathJsonExpression = [
    'Function',
    ['Greater', ['Second', 'p'], 0],
    'p',
  ];
  const DICT: MathJsonExpression = [
    'Dictionary',
    ['Tuple', "'a'", 1],
    ['Tuple', "'b'", -1],
  ];

  test.each([
    [['Filter', 'd', SECOND_POSITIVE], '{"a" -> 1}'],
    [['Dedup', 'd'], '{"a" -> 1, "b" -> -1}'],
  ] as [MathJsonExpression, string][])('%j', (json, value) => {
    const engine = new ComputeEngine();
    engine.declare('d', 'dictionary<integer>');
    engine.assign('d', engine.box(DICT));
    const expr = engine.box(json);
    expect(expr.type.toString()).toBe('dictionary<integer>');
    expect(expr.toString()).toBe(value);
    const v = expr.evaluate({ materialization: true });
    expect(v.operator).toBe('Dictionary');
    expect(v.toString()).toBe(value);
    expect(v.type.matches(expr.type)).toBe(true);
  });

  test('a record source gives a dictionary', () => {
    // Filtering can remove fields, so the result is not the record. Its
    // values are `any`: an open record can hold more fields, of any type,
    // absent values included.
    const engine = new ComputeEngine();
    const expr = engine.box(['Filter', DICT, SECOND_POSITIVE]);
    expect(expr.type.toString()).toBe('dictionary<any>');
    const v = expr.evaluate({ materialization: true });
    expect(v.toString()).toBe('{"a" -> 1}');
    expect(v.type.matches(expr.type)).toBe(true);
    const absent = engine.box([
      'Filter',
      ['Dictionary', ['Tuple', "'a'", 'Missing']],
      ['Function', 'True', 'p'],
    ]);
    const w = absent.evaluate({ materialization: true });
    expect(w.toString()).toBe('{"a" -> "Missing"}');
    expect(w.type.matches(absent.type)).toBe(true);
  });

  test('the parse route', () => {
    const engine = new ComputeEngine();
    engine.declare('d', 'dictionary<integer>');
    engine.assign('d', engine.box(DICT));
    const expr = engine.parse(
      '\\operatorname{Filter}(d, p \\mapsto \\operatorname{Second}(p) > 0)'
    );
    expect(expr.type.toString()).toBe('dictionary<integer>');
    const v = expr.evaluate({ materialization: true });
    expect(v.toString()).toBe('{"a" -> 1}');
    expect(v.type.matches(expr.type)).toBe(true);
  });

  test('a dictionary arm of a union', () => {
    const engine = new ComputeEngine();
    engine.declare('v', 'tuple<integer, integer> | dictionary<integer>');
    engine.assign('v', engine.box(DICT));
    for (const json of [
      ['Filter', 'v', SECOND_POSITIVE],
      ['Dedup', 'v'],
    ] as MathJsonExpression[]) {
      const expr = engine.box(json);
      const v = expr.evaluate({ materialization: true });
      expect(v.operator).toBe('Dictionary');
      expect(v.type.matches(expr.type)).toBe(true);
    }
  });

  test.each([[6], [7], [12]])(
    'the display of a view over a dictionary of %i entries',
    (n) => {
      // The preview lists five entries and a continuation marker, which a
      // `Dictionary` does not hold: the view printed as an
      // `incompatible-type` error. A dictionary has no form for "and more
      // entries", so the view prints as written.
      const engine = new ComputeEngine();
      engine.declare('d', 'dictionary<integer>');
      engine.assign(
        'd',
        engine.box([
          'Dictionary',
          ...Array.from({ length: n }, (_, i): MathJsonExpression => [
            'Tuple',
            `'k${i}'`,
            i + 1,
          ]),
        ])
      );
      for (const [expr, printed] of [
        [engine.box(['Dedup', 'd']), 'Dedup(d)'],
        [
          engine.box(['Filter', 'd', SECOND_POSITIVE]),
          'Filter(d, (p) => 0 < Second(p))',
        ],
        [engine.parse('\\operatorname{Dedup}(d)'), 'Dedup(d)'],
      ] as [Expression, string][]) {
        expect(expr.toString()).toBe(printed);
        expect(JSON.stringify(expr.json)).not.toContain('Error');
        expect(expr.evaluate({ materialization: 3 }).toString()).toBe(printed);
        const v = expr.evaluate({ materialization: true });
        expect(v.operator).toBe('Dictionary');
        expect(v.count).toBe(n);
        expect(v.type.matches(expr.type)).toBe(true);
      }
    }
  );

  test('nested views over a dictionary arm of a union', () => {
    // The kind is read through the sources of the inner views: before, the
    // outer view was listed as a `Set` of entries.
    const engine = new ComputeEngine();
    engine.declare('v', 'tuple<integer, integer> | dictionary<integer>');
    engine.assign('v', engine.box(DICT));
    for (const expr of [
      engine.box([
        'Filter',
        ['Filter', 'v', ['Function', 'True', 'p']],
        SECOND_POSITIVE,
      ]),
      engine.box(['Dedup', ['Filter', 'v', SECOND_POSITIVE]]),
      engine.parse(
        '\\operatorname{Filter}(\\operatorname{Filter}(v, p \\mapsto \\mathrm{True}), p \\mapsto \\operatorname{Second}(p) > 0)'
      ),
    ]) {
      const value = expr.evaluate({ materialization: true });
      expect(value.toString()).toBe('{"a" -> 1}');
      expect(value.type.matches(expr.type)).toBe(true);
    }
  });

  test('Dedup over a bare record', () => {
    // A symbol declared with the bare `record` takes its fields from each
    // assignment, so `r` is typed `record{a: integer}` here, and so is the
    // deduplicated record.
    const engine = new ComputeEngine();
    engine.declare('r', 'record');
    engine.assign('r', engine.box(['Dictionary', ['Tuple', "'a'", 1]]));
    for (const expr of [
      engine.box(['Dedup', 'r']),
      engine.parse('\\operatorname{Dedup}(r)'),
    ]) {
      expect(expr.type.toString()).toBe('record{a: integer}');
      const value = expr.evaluate({ materialization: true });
      expect(value.toString()).toBe('{"a" -> 1}');
      expect(value.type.matches(expr.type)).toBe(true);
    }
  });

  test('Map over a dictionary arm of a union', () => {
    // The arm was echoed: `dictionary<integer> | list<missing | unknown>`
    // for a value that is a set of entries. The arms are now
    // `collection<unknown>` and `list<missing | unknown>`, and the union
    // reducer keeps the supertype of the two, `collection<unknown>` (user
    // decision 2026-10-23: the reduction is accepted, although it drops the
    // `missing` element arm of the list).
    const engine = new ComputeEngine();
    engine.declare('v', 'tuple<integer, integer> | dictionary<integer>');
    engine.assign('v', engine.box(DICT));
    for (const expr of [
      engine.box(['Map', ['Function', 'x', 'x'], 'v']),
      engine.parse('\\operatorname{Map}(x \\mapsto x, v)'),
    ]) {
      expect(expr.type.toString()).toBe('collection<unknown>');
      const value = expr.evaluate({ materialization: true });
      expect(value.toString()).toBe('Set(("b", -1), ("a", 1))');
      expect(value.type.matches(expr.type)).toBe(true);
    }
  });

  test('the Epsil route', () => {
    // The value of the program is the dictionary of the entries that the
    // `Filter` keeps, so its type is the type of that literal.
    expect(
      epsil(
        'let d: dictionary<integer> = {"a" -> 1, "b" -> -1}\nfilter(d, (p) => p[2] > 0)'
      )
    ).toEqual(['{"a" -> 1}', 'record{a: integer}']);
  });
});

describe('10. MAP OF AN OPERATOR WHOSE DECLARED RESULT IS `any`', () => {
  // The source type was copied: the elements are of the declared result.
  const engine = new ComputeEngine();

  test.each([
    // The elements are characters. The `Missing` that `PointX` gives for an
    // empty string is implicit in the result type of an accessor.
    [
      ['Map', 'PointX', ['List', "'a'", "'b'"]],
      'list<character^2>',
      '["a","b"]',
    ],
    [
      ['Map', 'First', ['List', ['List', 1, 2], ['List', 3]]],
      'list<any>',
      '[1,3]',
    ],
  ] as [MathJsonExpression, string, string][])('%j', (json, type, value) => {
    expect(expectTypeHoldsValue(engine, engine.box(json), type)).toBe(value);
  });

  test('First of an empty element is Missing, implicit in the type', () => {
    // `First([])` is `Missing`, since the element `[]` is typed
    // `list<nothing>`. The result type of an accessor describes the present
    // values and leaves the marker implicit, so the type is `list<integer>`
    // and does not match the value strictly.
    const expr = engine.box(['Map', 'First', ['List', ['List'], ['List', 3]]]);
    expect(expr.type.toString()).toBe('list<integer>');
    expect(expr.evaluate().toString()).toBe('["Missing",3]');
  });

  test('the parse route', () => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.parse(
          '\\operatorname{Map}(\\operatorname{First}, [[1, 2], [3]])'
        ),
        'list<any>'
      )
    ).toBe('[1,3]');
  });
});

describe('11. MAP OF A FUNCTION LITERAL OVER ELEMENTS THAT MAY BE LISTS', () => {
  // With `U: any`, an element of `U` binds whole to the untyped parameter,
  // so the type of each result is `any`. `U` is typed from its declaration,
  // not from the list it holds (a static type does not depend on a value),
  // so the kind of the result is not decided: a `collection`.
  const engine = new ComputeEngine();
  engine.declare('U', 'any');
  engine.assign('U', engine.box(['List', ['List', 1, 4], ['List', 9]]));

  test('a bare parameter', () => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box(['Map', ['Function', ['Sqrt', 'x'], 'x'], 'U']),
        'collection<any>'
      )
    ).toBe('[[1,2],[3]]');
  });

  test('the parse route', () => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.parse('\\operatorname{Map}(x \\mapsto \\sqrt{x}, U)'),
        'collection<any>'
      )
    ).toBe('[[1,2],[3]]');
  });

  test.each([
    // A body that does not read its parameter: every element is the
    // constant.
    [
      ['Function', 1, 'x'],
      '\\operatorname{Map}(x \\mapsto 1, U)',
      'collection<any>',
      '[1,1]',
    ],
    // A parameter whose type the literal states from its use (`collection`,
    // by `Length`): the own result type holds.
    [
      ['Function', ['Length', 'x'], 'x'],
      '\\operatorname{Map}(x \\mapsto \\operatorname{Length}(x), U)',
      'collection<integer | signed_infinity>',
      '[2,1]',
    ],
  ] as [MathJsonExpression, string, string, string][])(
    'no wider type for %j',
    (fn, latex, type, value) => {
      for (const expr of [engine.box(['Map', fn, 'U']), engine.parse(latex)])
        expect(expectTypeHoldsValue(engine, expr, type)).toBe(value);
    }
  );

  test('a recursive alias source does not unfold forever', () => {
    // `R = list<R>`: the walk that looks for an element type of open depth
    // reached `R` again and again (a stack overflow on the `ce.function`
    // route).
    const e = new ComputeEngine();
    e.declareType('R', 'list<R>', { alias: true });
    e.declare('r', 'list<R>');
    e.assign('r', e.box(['List', ['List'], ['List']]));
    for (const expr of [
      e.function('Map', [
        e.function('Function', [e.number(5), e.symbol('x')]),
        e.symbol('r'),
      ]),
      e.box(['Map', ['Function', 5, 'x'], 'r']),
      e.parse('\\operatorname{Map}(x \\mapsto 5, r)'),
    ]) {
      expect(() => expr.type.toString()).not.toThrow();
      const v = listed(e, expr.evaluate());
      expect(v.toString()).toBe('[5,5]');
      expect(v.type.matches(expr.type)).toBe(true);
    }
  });

  test('a source of known scalar elements keeps the type', () => {
    const e = new ComputeEngine();
    e.declare('li', 'list<integer>');
    e.assign('li', e.box(['List', 1, 4]));
    expect(
      e.box(['Map', ['Function', ['Add', 'x', 1], 'x'], 'li']).type.toString()
    ).toBe('list<integer>');
  });
});

describe('12. MAP OF A BROADCASTABLE OPERATOR OVER RAGGED ROWS', () => {
  // The rows of `[[1, 4], [9]]` are `vector<integer^1> | vector<integer^2>`.
  // The callback check did not descend into such a union, and the call was
  // an `incompatible-type` error.
  test.each([['unknown'], ['list']])('a source declared `%s`', (declared) => {
    const engine = new ComputeEngine();
    engine.declare('u', declared);
    engine.assign('u', engine.box(['List', ['List', 1, 4], ['List', 9]]));
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box(['Map', 'Sqrt', 'u']),
        'list<vector<1> | vector<2>>'
      )
    ).toBe('[[1,2],[3]]');
  });

  test('a list literal', () => {
    const engine = new ComputeEngine();
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box(['Map', 'Sqrt', ['List', ['List', 1, 4], ['List', 9]]]),
        'list<vector<1> | vector<2>>'
      )
    ).toBe('[[1,2],[3]]');
  });

  test('the parse route', () => {
    const engine = new ComputeEngine();
    expect(
      expectTypeHoldsValue(
        engine,
        engine.parse(
          '\\operatorname{Map}(\\operatorname{Sqrt}, [[1, 4], [9]])'
        ),
        'list<vector<1> | vector<2>>'
      )
    ).toBe('[[1,2],[3]]');
  });

  test('a union of tuples stays atomic', () => {
    // A tuple is bound whole: a `(x: integer)` callback refuses an element
    // that is a tuple of either arity.
    const engine = new ComputeEngine();
    engine.declare(
      'pp',
      'list<tuple<integer, integer> | tuple<integer, integer, integer>>'
    );
    engine.assign(
      'pp',
      engine.box(['List', ['Tuple', 1, 2], ['Tuple', 1, 2, 3]])
    );
    expect(
      engine.box([
        'Map',
        ['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]],
        'pp',
      ]).isValid
    ).toBe(false);
    expect(
      engine.parse(
        '\\operatorname{Map}((x: \\mathrm{integer}) \\mapsto x + 1, \\mathrm{pp})'
      ).isValid
    ).toBe(false);
  });

  test.each([
    [
      'list<vector<integer^2> | vector<integer^3>>',
      ['List', ['List', 1, 2], ['List', 3, 4, 5]],
      '[[2,4],[6,8,10]]',
      'list<list<number>>',
    ],
    // A row of a fixed length gives a result of the same length.
    [
      'list<vector<integer^2>>',
      ['List', ['List', 1, 2], ['List', 3, 4]],
      '[[2,4],[6,8]]',
      'list<vector<2>>',
    ],
  ] as [string, MathJsonExpression, string, string][])(
    'rows of %s',
    (declared, held, doubled, type) => {
      const engine = new ComputeEngine();
      engine.declare('pr', declared);
      engine.assign('pr', engine.box(held));
      // An annotated literal is applied to a row whole, and its annotation
      // refuses it: refused at boxing.
      expect(
        engine.box([
          'Map',
          ['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]],
          'pr',
        ]).isValid
      ).toBe(false);
      expect(
        engine.parse(
          '\\operatorname{Map}((x: \\mathrm{integer}) \\mapsto x + 1, \\mathrm{pr})'
        ).isValid
      ).toBe(false);
      // A named function with a `broadcastable<number>` parameter maps over
      // each row, and the type says so.
      engine.declare('f', '(broadcastable<number>) -> number');
      engine.assign('f', engine.box(['Function', ['Multiply', 'x', 2], 'x']));
      for (const expr of [
        engine.box(['Map', 'f', 'pr']),
        engine.parse('\\operatorname{Map}(f, \\mathrm{pr})'),
      ])
        expect(expectTypeHoldsValue(engine, expr, type)).toBe(doubled);
      // A parameter declared `number` is strict (P2 of the parameter-binding
      // model): a row is refused, and the `Map` is an `incompatible-type`
      // error at its callback when it is boxed, as `h([1, 2])` is.
      engine.assign(
        'h',
        engine.box([
          'Function',
          ['Multiply', 'x', 2],
          ['Typed', 'x', "'number'"],
        ])
      );
      for (const expr of [
        engine.box(['Map', 'h', 'pr']),
        engine.parse('\\operatorname{Map}(h, \\mathrm{pr})'),
      ]) {
        const value = expr.evaluate();
        expect(expr.type.toString()).toBe('error');
        expect(value.toString()).toMatch(
          /^Map\(Error\(ErrorCode\("incompatible-type", "\(vector<integer\^2>/
        );
        expect(value.type.matches(expr.type)).toBe(true);
      }
    }
  );

  test.each([
    ['(broadcastable<T>) -> T where T', ['Function', 'x', 'x'], '[[1,2],[3]]'],
    [
      '(broadcastable<T>) -> T where T: number',
      ['Function', ['Multiply', 'x', 2], 'x'],
      '[[2,4],[6]]',
    ],
  ] as [string, MathJsonExpression, string][])(
    'a polymorphic user callback %s over rows',
    (signature, body, value) => {
      // The type variable is bound to the leaf type: before, the lifted
      // result named it, and boxing the type threw. The parameter maps
      // because it is declared `broadcastable<T>`.
      const engine = new ComputeEngine();
      engine.declare('g', signature);
      engine.assign('g', engine.box(body));
      engine.declare('rows', 'list<list<integer>>');
      engine.assign('rows', engine.box(['List', ['List', 1, 2], ['List', 3]]));
      for (const expr of [
        engine.box(['Map', 'g', 'rows']),
        engine.parse('\\operatorname{Map}(g, \\mathrm{rows})'),
        engine.function('Map', [engine.symbol('g'), engine.symbol('rows')]),
      ])
        expect(expectTypeHoldsValue(engine, expr, 'list<list<integer>>')).toBe(
          value
        );
    }
  );

  test('a bounded type variable is not bound to a leaf that breaks the bound', () => {
    // `where T: number` over rows of strings: `T` cannot be `string`, so the
    // result is not read as `list<list<string>>`. Each call is an error, which
    // is not part of a type (docs/ERROR-MODEL.md §4).
    const engine = new ComputeEngine();
    engine.declare('g', '(T) -> T where T: number');
    engine.assign('g', engine.box(['Function', ['Multiply', 'x', 2], 'x']));
    engine.declare('srows', 'list<list<string>>');
    engine.assign(
      'srows',
      engine.box(['List', ['List', { str: 'a' }], ['List', { str: 'b' }]])
    );
    const expr = engine.box(['Map', 'g', 'srows']);
    expect(expr.type.toString()).not.toBe('list<list<string>>');
    expect(expr.evaluate().type.matches(expr.type)).toBe(true);
  });

  test('a type variable in a callback parameter is solved against the leaves', () => {
    // `((integer) -> T) -> T` over function leaves solves `T` against the
    // leaf `(integer) -> integer`, so `T` is `integer` (ROADMAP CE-30).
    const lifted = (signature: string, element: string): string | undefined => {
      const t = broadcastCallbackResultType(
        parseType(signature),
        parseType(element)
      );
      return t === undefined ? undefined : typeToString(t);
    };
    expect(
      lifted('((integer) -> T) -> T where T', 'list<(integer) -> integer>')
    ).toBe('list<integer>');
    // A leaf that the parameter does not admit is not solved.
    expect(
      lifted('((integer) -> T) -> T where T', 'list<(string) -> integer>')
    ).toBeUndefined();
    expect(lifted('(T) -> T where T', 'list<integer>')).toBe('list<integer>');
  });

  test('rows of different depths are not descended into', () => {
    // The arms `list<integer>` and `list<list<integer>>` reach different
    // depths: the broadcast admission declines, as at HEAD.
    const engine = new ComputeEngine();
    engine.declare('f', '(number) -> number');
    engine.assign('f', engine.box(['Function', ['Multiply', 'x', 2], 'x']));
    engine.declare('mx', 'list<list<integer> | list<list<integer>>>');
    engine.assign(
      'mx',
      engine.box(['List', ['List', 1, 2], ['List', ['List', 3]]])
    );
    expect(engine.box(['Map', 'f', 'mx']).isValid).toBe(false);
    expect(engine.parse('\\operatorname{Map}(f, \\mathrm{mx})').isValid).toBe(
      false
    );
    expect(
      broadcastCallbackResultType(
        parseType('(number) -> number'),
        parseType('list<integer> | list<list<integer>>')
      )
    ).toBeUndefined();
  });

  test('a callback that the leaves cannot reach is still refused', () => {
    const engine = new ComputeEngine();
    expect(
      engine.box(['Map', 'ToUpperCase', ['List', ['List', 1, 4], ['List', 9]]])
        .isValid
    ).toBe(false);
  });
});

describe('13. MAP WITH A RESULT OF MIXED ELEMENTS', () => {
  // A list literal of mixed elements states no length (`["x", 6]` is
  // `list<integer | string>`), so the type of `Map` does not either.
  const engine = new ComputeEngine();

  test('several sources', () => {
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box([
          'Map',
          ['Function', ['If', ['Equal', 'a', 1], "'x'", 'b'], 'a', 'b'],
          ['List', 1, 2],
          ['List', 5, 6],
        ]),
        'list<integer | string>'
      )
    ).toBe('["x",6]');
  });

  test('one source', () => {
    const expr = engine.box([
      'Map',
      ['Function', ['If', ['Equal', 'x', 1], "'x'", 'x'], 'x'],
      ['List', 1, 2],
    ]);
    expect(expr.type.toString()).toBe('list<integer | string>');
    const v = expr.evaluate({ materialization: true });
    expect(v.toString()).toBe('["x",2]');
    expect(v.type.matches(expr.type)).toBe(true);
  });

  test('numeric elements keep the length', () => {
    expect(
      engine
        .box(['Map', ['Function', ['Add', 'x', 1], 'x'], ['List', 1, 2]])
        .type.toString()
    ).toBe('vector<integer^2>');
  });
});

describe('THE BROADCAST READING OF A CALLBACK OVER ROWS DECLINES', () => {
  test('a recursive alias through a union arm does not overflow the stack', () => {
    // `R = list<R | list<integer>>`: the depth check of the union arms calls
    // the descent again for the `R` arm, with a smaller budget each time.
    const engine = new ComputeEngine();
    engine.declareType('R', 'list<R | list<integer>>', { alias: true });
    engine.declare('r', 'R');
    engine.declare('f', '(number) -> number');
    engine.assign('f', engine.box(['Function', ['Multiply', 2, 'x'], 'x']));
    expect(() => engine.box(['Map', 'f', 'r']).type).not.toThrow();
  });

  test('a leaf that can still hold collections is not read as a scalar', () => {
    // Rows of `list<any>` can hold lists. The parameter of `f` is a strict
    // `number`: a row is refused, and the `Map` is an `incompatible-type`
    // error at its callback.
    const engine = new ComputeEngine();
    engine.declare('f', '(number) -> number');
    engine.assign('f', engine.box(['Function', ['Multiply', 2, 'x'], 'x']));
    engine.declare('rows', 'list<list<any>>');
    engine.assign('rows', engine.box(['List', ['List', ['List', 1, 2]]]));
    const expr = engine.box(['Map', 'f', 'rows']);
    const value = expr.evaluate();
    expect(value.toString()).toBe(
      'Map(Error(ErrorCode("incompatible-type", "(list<any>) any -> unknown", "(number) -> number"), f), "rows")'
    );
    expect(value.type.matches(expr.type)).toBe(true);
  });

  test('an unresolved callback result is not lifted to a row type', () => {
    // An inferred identity callback answers `unknown`; lifted to
    // `list<unknown>`, the type of the `Map` excluded the nested `Missing`.
    const engine = new ComputeEngine();
    engine.declare('rows', 'list<list<any>>');
    engine.assign('rows', engine.box(['List', ['List', 1, 'Missing']]));
    engine.assign('id', engine.box(['Function', 'x', 'x']));
    for (const expr of [
      engine.box(['Map', 'id', 'rows']),
      engine.parse('\\operatorname{Map}(id, \\mathrm{rows})'),
    ])
      expect(expr.evaluate().type.matches(expr.type)).toBe(true);
  });
});

describe('14. ABSENT ELEMENTS AND THE CALLBACK OF A MAP', () => {
  // A callback with no known result (a symbol declared `function`) gives
  // `unknown` elements, with a `missing` arm when an element of the source
  // can be absent (`any` can be). Before, the `unknown` arm was widened to
  // `number`, for a callback that can answer a string.
  test.each([
    ['list<any>', 'list<missing | unknown>'],
    ['dictionary<any>', 'collection<missing | unknown>'],
    ['record', 'collection<missing | unknown>'],
  ])('a callback declared `function` over `%s`', (declared, type) => {
    const engine = new ComputeEngine();
    engine.declare('f', 'function');
    engine.declare('xs', declared);
    expect(engine.box(['Map', 'f', 'xs']).type.toString()).toBe(type);
  });

  test('a callback declared `function` that answers a string', () => {
    const engine = new ComputeEngine();
    engine.declare('f', 'function');
    engine.declare('xs', 'list<any>');
    engine.assign('f', engine.box(['Function', "'s'", 'x']));
    engine.assign('xs', engine.box(['List', "'a'", 'Missing']));
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box(['Map', 'f', 'xs']),
        'list<missing | unknown>'
      )
    ).toBe('["s","s"]');
  });

  test('an element read from a point never adds `missing`', () => {
    // Only an element that can be an empty collection makes `First` answer
    // `Missing`; a point has its coordinates.
    const engine = new ComputeEngine();
    engine.declare('pts', 'list<tuple<number, number>>');
    engine.assign('pts', engine.box(['List', ['Tuple', 1.5, 2]]));
    for (const op of ['PointX', 'First'])
      expect(
        expectTypeHoldsValue(
          engine,
          engine.box(['Map', op, 'pts']),
          'list<number>'
        )
      ).toBe('[1.5]');
  });

  test('FlatMap over a source that holds an absent cell through `any`', () => {
    const engine = new ComputeEngine();
    engine.declare('ys', 'list<any>');
    engine.assign('ys', engine.box(['List', 1, 'Missing']));
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box([
          'FlatMap',
          'ys',
          ['Function', ['List', 'x'], ['Typed', 'x', "'integer'"]],
        ]),
        'list<integer | missing>'
      )
    ).toBe('[1,"Missing"]');
    expect(
      expectTypeHoldsValue(
        engine,
        engine.box(['FlatMap', 'ys', 'IsPrime']),
        'list<boolean | missing>'
      )
    ).toBe('["False","Missing"]');
  });

  test('Map of an annotated literal over a set with an absent element', () => {
    const engine = new ComputeEngine();
    engine.assign('s', engine.box(['Set', 1, -2, 'Missing']));
    const expr = engine.box([
      'Map',
      [
        'Function',
        ['If', ['Greater', 'x', 0], 'Missing', 'x'],
        ['Typed', 'x', "'integer'"],
      ],
      's',
    ]);
    expect(expr.type.toString()).toBe('set<integer | missing>');
    const v = expr.evaluate({ materialization: true });
    expect(v.toString()).toBe('Set(-2, "Missing")');
    expect(v.type.matches(expr.type)).toBe(true);
  });

  test('a source of tensors does not unfold forever', () => {
    // The element type of a `tensor<U>` is `U | tensor<U>`, a new object at
    // each read: a walk through the elements must go toward the cells.
    const engine = new ComputeEngine();
    engine.declare('t', 'list<tensor<integer>>');
    const expr = engine.box([
      'Map',
      ['Function', ['Block', ['Assign', 'y', 1], 'x'], 'x'],
      't',
    ]);
    expect(() => expr.type.toString()).not.toThrow();
  });
});
