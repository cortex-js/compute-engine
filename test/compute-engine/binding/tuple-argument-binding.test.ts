import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { deriveApplicationType } from '../../../src/compute-engine/boxed-expression/derive-application-type';
import { describeType } from '../../../src/compute-engine/boxed-expression/operand-descriptor';
import { typeToString } from '../../../src/common/type/serialize';
import { stripMissingFromType } from '../../../src/common/type/utils';
import { isSubtype } from '../../../src/common/type/subtype';

//
// A tuple source of a lazy collection operator (`Map`, `Filter`, `Reduce`,
// `Any`, `ArgMax`, `Dedup`, …). A tuple is a value, not a collection
// (`docs/plans/2026-11-29-tuple-as-value.md`, item 7): each of these
// operators refuses a tuple source with `incompatible-type`, and `ListFrom`
// is the explicit conversion. Before, a tuple was read as a collection of its
// slots (`docs/plans/2026-10-20-bare-tuple-record-any.md`, item 1).
//
// Each case checks three sources: the tuple with an absent slot (refused, at
// boxing or, for its symbol whose type is inferred from its value, at
// evaluation), a tuple of values (refused at boxing), and the list with an
// absent element (the control, typed as before). A lazy value is typed from
// the same derivation as the static type, so it is first listed into a
// `List` literal, which is typed from its elements.
//

// A declared type cannot name `missing` (`docs/ERROR-MODEL.md`, "`Missing`
// is a result only"): `t` and `l` are not declared, and their types are
// inferred from their values.
const ce = new ComputeEngine();
ce.assign('t', ce.box(['Tuple', 1, 'Missing']));
ce.declare('u', 'tuple<integer, integer>');
ce.assign('u', ce.box(['Tuple', 1, 2]));
ce.assign('l', ce.box(['List', 1, 'Missing']));

/** The value as a literal collection, typed from its elements. */
function listed(v: Expression): Expression {
  if (!v.isCollection || v.isFiniteCollection !== true) return v;
  if (['List', 'Set', 'Tuple', 'Dictionary'].includes(v.operator)) return v;
  return ce.function(v.type.matches('set<any>') ? 'Set' : 'List', [
    ...v.each(),
  ]);
}

/** Check that `expr` refuses its tuple source: the call is invalid, or, for
 * a symbol whose type was inferred from its value (admitted provisionally),
 * its value is the `incompatible-type` error. */
function expectRefused(expr: Expression): void {
  if (!expr.isValid) return;
  expect(expr.evaluate().toString()).toMatch(/incompatible-type/);
}

/** Check the static type of `expr`, and that it holds the value. The
 * marker `Missing` is implicit in a result type (`docs/ERROR-MODEL.md`,
 * "`Missing` is a result only"): `Reduce` over `[1, Missing]` is typed
 * `number` and gives `Missing`. So the `missing` arms of the type of the
 * value are removed before it is compared with the static type. */
function expectTypeHoldsValue(expr: Expression, type: string): string {
  expect(expr.isValid).toBe(true);
  expect(expr.type.toString()).toBe(type);
  const value = listed(expr.evaluate());
  expect(isSubtype(stripMissingFromType(value.type.type), expr.type.type)).toBe(
    true
  );
  return value.toString();
}

const ADD_10: MathJsonExpression = ['Function', ['Add', 'x', 10], 'x'];
const POSITIVE: MathJsonExpression = ['Function', ['Greater', 'x', 0], 'x'];
const ABOVE_5: MathJsonExpression = ['Function', ['Greater', 'x', 5], 'x'];
const SUM: MathJsonExpression = ['Function', ['Add', 'a', 'x'], 'a', 'x'];

type Row = {
  /** The operator. */
  name: string;
  /** The call over the source `s`, as MathJSON. */
  json: (s: string) => MathJsonExpression;
  /** The same call as LaTeX, with `%` for the source. */
  latex: string;
  /** The type over `l: list<integer | missing>`. */
  list: string;
};

// `ArgMax`, `ArgMin`, `MaxBy` and `MinBy` stay unevaluated over a source
// with an absent element, for the tuple as for the list control.
const ROWS: Row[] = [
  {
    name: 'Map',
    json: (s) => ['Map', ADD_10, s],
    latex: '\\operatorname{Map}(x \\mapsto x + 10, %)',
    list: 'list<integer | missing^2>',
  },
  {
    name: 'Filter',
    json: (s) => ['Filter', s, POSITIVE],
    latex: '\\operatorname{Filter}(%, x \\mapsto x > 0)',
    list: 'list<integer | missing>',
  },
  {
    name: 'Reduce',
    json: (s) => ['Reduce', s, SUM, 0],
    latex: '\\operatorname{Reduce}(%, (a, x) \\mapsto a + x, 0)',
    list: 'number',
  },
  {
    name: 'Fold',
    json: (s) => ['Fold', SUM, 0, s],
    latex: '\\operatorname{Fold}((a, x) \\mapsto a + x, 0, %)',
    list: 'number',
  },
  {
    name: 'Scan',
    json: (s) => ['Scan', s, SUM, 0],
    latex: '\\operatorname{Scan}(%, (a, x) \\mapsto a + x, 0)',
    // The running value computed with the absent element is `Missing`, and
    // it is an element of the result, so the element type has a `missing`
    // arm. The list control has a value of two elements, so its type has a
    // length.
    list: 'list<missing | number^2>',
  },
  {
    name: 'TakeWhile',
    json: (s) => ['TakeWhile', s, POSITIVE],
    latex: '\\operatorname{TakeWhile}(%, x \\mapsto x > 0)',
    list: 'list<integer | missing>',
  },
  {
    name: 'DropWhile',
    json: (s) => ['DropWhile', s, ABOVE_5],
    latex: '\\operatorname{DropWhile}(%, x \\mapsto x > 5)',
    list: 'list<integer | missing>',
  },
  {
    name: 'FlatMap',
    json: (s) => ['FlatMap', s, ['Function', ['List', ['Add', 'x', 1]], 'x']],
    latex: '\\operatorname{FlatMap}(%, x \\mapsto [x + 1])',
    list: 'list<integer | missing>',
  },
  {
    name: 'Any',
    json: (s) => ['Any', s, POSITIVE],
    latex: '\\operatorname{Any}(%, x \\mapsto x > 0)',
    // An absent element reads as `False` (user decision of 2026-11-02,
    // two-valued comparisons), so the answer is a boolean.
    list: 'boolean',
  },
  {
    name: 'All',
    json: (s) => ['All', s, ABOVE_5],
    latex: '\\operatorname{All}(%, x \\mapsto x > 5)',
    // An absent element reads as `False` (see `Any`).
    list: 'boolean',
  },
  {
    name: 'MaxBy',
    json: (s) => ['MaxBy', s, ['Function', ['Negate', 'x'], 'x']],
    latex: '\\operatorname{MaxBy}(%, x \\mapsto -x)',
    list: 'integer | missing',
  },
  {
    name: 'MinBy',
    json: (s) => ['MinBy', s, ['Function', 'x', 'x']],
    latex: '\\operatorname{MinBy}(%, x \\mapsto x)',
    list: 'integer | missing',
  },
  {
    name: 'ArgMax',
    json: (s) => ['ArgMax', s],
    latex: '\\operatorname{ArgMax}(%)',
    list: 'integer',
  },
  {
    name: 'ArgMin',
    json: (s) => ['ArgMin', s],
    latex: '\\operatorname{ArgMin}(%)',
    list: 'integer',
  },
  {
    name: 'Dedup',
    json: (s) => ['Dedup', s],
    latex: '\\operatorname{Dedup}(%)',
    list: 'list<integer | missing>',
  },
  {
    name: 'Differences',
    json: (s) => ['Differences', s],
    latex: '\\operatorname{Differences}(%)',
    list: 'list<integer>',
  },
];

describe('A TUPLE WITH AN ABSENT SLOT AT THE SOURCE OF A LAZY OPERATOR', () => {
  test.each(ROWS.map((r) => [r.name, r] as const))(
    '%s: the box route refuses the tuple',
    (_, row) => {
      expectRefused(ce.box(row.json('t')));
    }
  );

  test.each(ROWS.map((r) => [r.name, r] as const))(
    '%s: the parse route refuses the tuple',
    (_, row) => {
      expectRefused(ce.parse(row.latex.replace('%', 't')));
    }
  );

  test.each(ROWS.map((r) => [r.name, r] as const))(
    '%s: a tuple of values is refused',
    (_, row) => {
      expect(ce.box(row.json('u')).isValid).toBe(false);
      expect(ce.parse(row.latex.replace('%', 'u')).isValid).toBe(false);
    }
  );

  test.each(ROWS.map((r) => [r.name, r] as const))(
    '%s: the list control is unchanged',
    (_, row) => {
      expectTypeHoldsValue(ce.box(row.json('l')), row.list);
      expectTypeHoldsValue(ce.parse(row.latex.replace('%', 'l')), row.list);
    }
  );
});

describe('THE LIMITS OF THE ADMISSION', () => {
  test.each(['tuple<any, integer>'])('%s is not a collection', (type) => {
    const engine = new ComputeEngine();
    engine.declare('v', type);
    expect(engine.box(['Map', ADD_10, 'v']).isValid).toBe(false);
  });

  test.each(['tuple<integer, integer> | boolean'])(
    '%s still admits a non-collection whole value',
    (type) => {
      const engine = new ComputeEngine();
      engine.declare('v', type);
      expect(engine.box(['Map', ADD_10, 'v']).isValid).toBe(false);
    }
  );

  test('an alias of the tuple, in a union that is refused', () => {
    const engine = new ComputeEngine();
    engine.declareType('P', 'tuple<integer, integer>', { alias: true });
    engine.declare('p', 'P | boolean');
    expect(engine.box(['Map', ADD_10, 'p']).isValid).toBe(false);
    engine.declare('q', 'P');
    expect(engine.box(['Map', ADD_10, 'q']).isValid).toBe(false);
  });

  test.each([
    // Refused: the tuple arm is not a collection, as `number |
    // dictionary<integer>` is refused.
    ['tuple<integer, integer> | dictionary<integer>'],
  ])('%s is refused', (type) => {
    const engine = new ComputeEngine();
    engine.declare('v', type);
    expect(engine.box(['Map', ADD_10, 'v']).isValid).toBe(false);
  });

  test('an identity mapping refuses the tuple', () => {
    expectRefused(ce.box(['Map', ['Function', 'x', 'x'], 't']));
  });
});

// An operand that can be absent as a whole cannot be declared: a declared
// type cannot name `missing` (`docs/ERROR-MODEL.md`, "`Missing` is a result
// only").
describe('AN OPERAND DECLARED ABSENT AS A WHOLE', () => {
  test('is a static error', () => {
    expect(() =>
      new ComputeEngine().declare('w', 'missing | list<integer | missing>')
    ).toThrow();
  });
});

describe('DEDUP DOES NOT KEEP A LENGTH THE SOURCE TYPE STATES', () => {
  // `Dedup` can remove elements, so a result typed with the length of the
  // source would claim more elements than the value has.
  test.each([
    [['Dedup', ['List', 1, 1, 2]], 'list<integer>', '[1,2]'],
    [
      ['Dedup', ['ListFrom', ['Tuple', 1, 'Missing', 'Missing']]],
      'list<integer | missing>',
      '[1,"Missing"]',
    ],
  ] as [MathJsonExpression, string, string][])('%j', (json, type, value) => {
    expect(expectTypeHoldsValue(ce.box(json), type)).toBe(value);
  });

  test('a tuple source is refused', () => {
    expect(ce.box(['Dedup', ['Tuple', 1, 1]]).isValid).toBe(false);
  });

  // A tuple is not a collection, so the arm beside a string or a set is a
  // list.
  test.each([
    // A `string` arm of a union gives `list<character> | string`: see
    // "A STRING ARM OF A UNION SOURCE" below.
    [
      'list<integer> | string',
      ['List', 1, 1],
      'list<character> | list<integer> | string',
      '[1]',
    ],
    [
      'list<integer> | set<integer>',
      ['List', 1, 1],
      'list<integer> | set<integer>',
      '[1]',
    ],
  ] as [string, MathJsonExpression, string, string][])(
    'a union source %s is read arm by arm',
    (declared, held, type, value) => {
      const engine = new ComputeEngine();
      engine.declare('d', declared);
      engine.assign('d', engine.box(held));
      const expr = engine.box(['Dedup', 'd']);
      expect(expr.type.toString()).toBe(type);
      const result = expr.evaluate();
      const items = engine.function('List', [...result.each()]);
      expect(items.toString()).toBe(value);
      expect(items.type.matches(expr.type)).toBe(true);
    }
  );

  test('a set source keeps its type', () => {
    expect(ce.box(['Dedup', ['Set', 1, 2]]).type.toString()).toBe(
      'set<integer>'
    );
  });
});

//
// A `string` arm of a union source of `Dedup` and `Filter`. For the same
// declared type, the result is a list of characters when the symbol holds a
// string literal (the result stays a view over the symbol, typed from the
// union), and a string when it holds an application that evaluates to a
// string (the handler builds the operator again over the string literal).
// So the arm gives `list<character> | string`. A source typed `string`
// alone gives a string on every route. `Map` gives a list on every route.
//
describe('A STRING ARM OF A UNION SOURCE', () => {
  /** The value as a literal: a string as it is, a collection as a list. */
  function settled(engine: ComputeEngine, v: Expression): Expression {
    if (v.type.matches('string')) return v;
    if (!v.isCollection || v.isFiniteCollection !== true) return v;
    return engine.function('List', [...v.each()]);
  }

  const CONSTRUCTIONS: [string, (engine: ComputeEngine) => void][] = [
    ['a string literal', (e) => e.assign('c', e.box("'aab'"))],
    ['ce.string()', (e) => e.assign('c', e.string('aab'))],
    ['a JavaScript string', (e) => e.assign('c', 'aab')],
    ['the parse route', (e) => e.assign('c', e.parse('\\text{aab}'))],
    ['a String application', (e) => e.assign('c', e.box(['String', 'aab']))],
    [
      'a StringJoin application',
      (e) => e.assign('c', e.box(['StringJoin', ['List', "'a'", "'ab'"]])),
    ],
  ];
  const OPERATORS: [string, MathJsonExpression][] = [
    ['Dedup', ['Dedup', 'c']],
    ['Filter', ['Filter', 'c', ['Function', 'True', 'x']]],
    ['Map', ['Map', ['Function', 'x', 'x'], 'c']],
  ];
  const DECLARED: [string, Record<string, string>][] = [
    ['string', { Dedup: 'string', Filter: 'string', Map: 'list<character>' }],
    [
      'list<integer> | string',
      {
        Dedup: 'list<character> | list<integer> | string',
        Filter: 'list<character> | list<integer> | string',
        Map: 'list<nothing | unknown>',
      },
    ],
    // `tuple<integer, integer> | string` is refused: a tuple is not a
    // collection.
  ];

  for (const [declared, types] of DECLARED)
    for (const [construction, assign] of CONSTRUCTIONS)
      test.each(OPERATORS)(`${declared}, ${construction}: %s`, (name, json) => {
        const engine = new ComputeEngine();
        engine.declare('c', declared);
        assign(engine);
        const expr = engine.box(json);
        expect(expr.type.toString()).toBe(types[name]);
        const value = settled(engine, expr.evaluate());
        expect(value.type.matches(expr.type)).toBe(true);
      });

  // The result is a string however the symbol holds its string. Before, a
  // string literal gave the list `["a","b"]`.
  test('the result kind does not depend on how the string is held', () => {
    const literal = new ComputeEngine();
    literal.declare('c', 'list<integer> | string');
    literal.assign('c', literal.box("'aab'"));
    expect(literal.box(['Dedup', 'c']).evaluate().toString()).toBe('"ab"');
    const application = new ComputeEngine();
    application.declare('c', 'list<integer> | string');
    application.assign(
      'c',
      application.box(['StringJoin', ['List', "'a'", "'ab'"]])
    );
    expect(application.box(['Dedup', 'c']).evaluate().toString()).toBe('"ab"');
  });

  test.each([
    ['dedup(c)', 'string', '"ab"'],
    ['filter(c, x => true)', 'string', '"aab"'],
    // The value of the program is the list of the elements of the `Map`.
    ['map(x => x, c)', 'list<character^3>', '["a","a","b"]'],
  ])('the Epsil route: %s', (call, type, value) => {
    const engine = new ComputeEngine();
    const parseLatex = (latex: string): MathJsonExpression =>
      engine.parse(latex).json;
    const result = executeEpsil(
      engine,
      `let c: list<integer> | string = "aab"\n${call}`,
      { parseLatex }
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(value);
    expect(result.value.type.toString()).toBe(type);
  });
});

describe('A SELF-REFERENTIAL ALIAS SOURCE', () => {
  test('Dedup does not unfold it forever', () => {
    const engine = new ComputeEngine();
    engine.declareType('cyc', 'cyc | list<integer>', { alias: true });
    engine.declare('k', 'cyc');
    engine.assign('k', engine.box(['List', 1, 1, 2]));
    const expr = engine.box(['Dedup', 'k']);
    expect(() => expr.type.toString()).not.toThrow();
    const value = expr.evaluate();
    const items = engine.function('List', [...value.each()]);
    expect(items.toString()).toBe('[1,2]');
    expect(items.type.matches(expr.type)).toBe(true);
  });
});

//
// A union source of `Map` (with a callback whose result is not known) and of
// `Filter` is read arm by arm: the value is in one of the arms. Echoed whole,
// `tuple<integer, integer> | dictionary<integer>` claimed a tuple for a
// value that is a list. For `Map`, the arm of the dictionary is
// `collection<unknown>`, and the union reducer keeps it as the supertype of
// the arm of the list, so the union reduces to `collection<unknown>` (user
// decision 2026-10-23: the reduction is accepted). A tuple is not a
// collection now, so the other arm is a list.
//
describe('A UNION SOURCE OF MAP AND FILTER', () => {
  test.each([
    [
      'list<integer> | dictionary<integer>',
      ['List', 1, 2],
      ['Map', ['Function', 'x', 'x'], 'v'],
      'collection<unknown>',
      '[1,2]',
    ],
    [
      'list<integer> | dictionary<integer>',
      ['List', 1, 2],
      ['Filter', 'v', POSITIVE],
      'dictionary<integer> | list<integer>',
      '[1,2]',
    ],
    [
      'list<integer> | set<integer>',
      ['List', 1, 2],
      ['Filter', 'v', POSITIVE],
      'list<integer> | set<integer>',
      '[1,2]',
    ],
  ] as [string, MathJsonExpression, MathJsonExpression, string, string][])(
    '%s: %j',
    (declared, held, json, type, value) => {
      const engine = new ComputeEngine();
      engine.declare('v', declared);
      engine.assign('v', engine.box(held));
      const expr = engine.box(json);
      expect(expr.type.toString()).toBe(type);
      const items = engine.function('List', [...expr.evaluate().each()]);
      expect(items.toString()).toBe(value);
      expect(items.type.matches(expr.type)).toBe(true);
    }
  );

  test('a tuple that holds a tuple with an absent slot is refused', () => {
    // The type of `n` is inferred from its value: a declared type cannot
    // name `missing`.
    const engine = new ComputeEngine();
    engine.assign('n', engine.box(['Tuple', ['Tuple', 1, 'Missing'], 2]));
    expectRefused(engine.box(['Map', ['Function', 'x', 'x'], 'n']));
  });
});

describe('THE EPSIL ROUTE', () => {
  function run(source: string): string {
    const engine = new ComputeEngine();
    const parseLatex = (latex: string): MathJsonExpression =>
      engine.parse(latex).json;
    const { value, diagnostics } = executeEpsil(engine, source, {
      parseLatex,
    });
    expect(diagnostics).toEqual([]);
    return value.toString();
  }

  // A tuple is not a collection: `listFrom` converts it.
  test.each([
    ['map(x => x + 10, listFrom(t))', '[11,"Missing"]'],
    ['filter(listFrom(t), x => x > 0)', '[1]'],
    ['reduce(listFrom(t), (a, x) => a + x, 0)', '"Missing"'],
    ['any(listFrom(t), x => x > 0)', 'True'],
  ])('%s', (call, expected) => {
    expect(run(`let t = (1, Missing)\n${call}`)).toBe(expected);
  });
});
