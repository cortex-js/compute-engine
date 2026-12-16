import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { cyclePairKey } from '../../../src/common/type/subtype';

/**
 * Consistency of the subtype relation (`matches`) and of the overlap
 * predicate (`couldMatch`), and three typing gaps found with them: the
 * type-variable solver and an operand typed with an alias, the element
 * union of a broadcast over a list whose cells can be absent, and a
 * `Missing` element of a list literal.
 *
 * For the typing cases, the static type of the expression must hold its
 * value: `value.type.matches(staticType)`, on the box route and on the parse
 * route.
 */

const ce = new ComputeEngine();

// A sample of types: scalars, the absence markers, the tops, unions, and the
// composite kinds (tuples, records, dictionaries, lists, matrices, sets,
// abstract collections, broadcastables).
const SAMPLE = [
  'any',
  'unknown',
  'nothing',
  'missing',
  'never',
  'error',
  'integer',
  'number',
  'string',
  'boolean',
  'character',
  'integer | missing',
  'number | nothing',
  'list',
  'list<any>',
  'list<integer>',
  'list<integer | missing>',
  'list<missing>',
  'list<number>',
  'list<character>',
  'list<list<integer>>',
  'list<list<list<integer>>>',
  'list<list<string>>',
  'list<list>',
  'list<list<integer> | list<string>>',
  'list<integer^3>',
  'vector<integer>',
  'vector<3>',
  'matrix<integer>',
  'matrix',
  'matrix<any>',
  'range',
  'tuple',
  'tuple<integer>',
  'tuple<x: integer>',
  'tuple<any>',
  'tuple<integer, integer>',
  'tuple<integer, any>',
  'tuple<integer, missing>',
  'tuple<missing>',
  'tuple<unknown>',
  'record',
  'record{a: integer}',
  'record{a: integer, b: any}',
  'record{a: integer, b: missing}',
  'record{a: integer, b: integer}',
  'record{a: integer, b: string}',
  'record{a: any}',
  'record{a: unknown}',
  'dictionary',
  'dictionary<any>',
  'dictionary<integer>',
  'dictionary<integer | missing>',
  'collection',
  'collection<any>',
  'collection<integer>',
  'collection<character>',
  'collection<tuple<string, integer>>',
  'collection<tuple<"a", integer>>',
  'collection<tuple<"b", integer>>',
  'indexed_collection',
  'indexed_collection<any>',
  'indexed_collection<integer>',
  'indexed_collection<integer | missing>',
  'indexed_collection<character>',
  'set',
  'set<any>',
  'set<integer>',
  'set<missing>',
  'broadcastable<any>',
  'broadcastable<unknown>',
  'broadcastable<integer>',
  'broadcastable<number>',
  'broadcastable<character>',
  'broadcastable<integer | missing>',
  'list<integer> | integer',
  'integer | list<any>',
  'tuple<integer> | missing',
  '!integer',
  'value',
  'scalar',
  'expression',
];

const TYPES = SAMPLE.map((s) => [s, ce.type(s)] as const);
const SUB = new Map<string, boolean>();
const key = (a: string, b: string) => `${a} <: ${b}`;
for (const [a, ta] of TYPES)
  for (const [b, tb] of TYPES) SUB.set(key(a, b), ta.matches(tb));

/**
 * The transitivity violations that are still open, each for a reason that
 * needs a design decision. A violation `a <: b <: c` with `a ⊄ c` is skipped
 * when it is of one of these kinds:
 *
 * - The middle or the last type is `unknown` or a type that the blanket
 *   `T <: unknown` rule admits although `T` holds an absence marker
 *   (`broadcastable<any>`, `!integer`). The role of `unknown` is being
 *   redesigned (it becomes an inference marker), so these edges are not
 *   changed here.
 * - A tuple or a string below `broadcastable<T>` through
 *   `indexed_collection<T>`. `broadcastable<T>` is read as
 *   `T | indexed_collection<T>` everywhere but in the rule that excludes
 *   tuples and strings (a broadcast binds them atomically); which of the two
 *   readings is wrong is a design decision.
 * - A record with an extra field below a dictionary or a bare `record`
 *   through the record without that field. Records are open (width
 *   subtyping), so a record type says nothing about its other fields, and
 *   the record-to-dictionary rule should not claim them; changing that rule
 *   changes the typing of record operations.
 */

describe('THE SUBTYPE RELATION ON A SAMPLE OF TYPES', () => {
  it('a matrix is a broadcastable of its cells, and a list of its rows', () => {
    // `broadcastable<integer>` is `integer | tensor<integer>`, and a matrix
    // is a tensor; a matrix is a list of its rows, never of its cells.
    expect(ce.type('matrix<integer>').matches('list<integer>')).toBe(false);
    expect(ce.type('matrix<integer>').matches('list<vector<integer>>')).toBe(
      true
    );
    expect(ce.type('matrix<integer>').matches('broadcastable<integer>')).toBe(
      true
    );
    expect(ce.type('matrix').matches('broadcastable<number>')).toBe(true);
    // The row reading holds through `broadcastable<T>`, which is
    // `T | list<T>` for a non-numeric `T`.
    expect(
      ce.type('matrix<integer>').matches('broadcastable<list<integer>>')
    ).toBe(true);
    // An element-wise operator over a matrix reaches its cells.
    const v = ce.box(['Multiply', 2, ['List', ['List', 1, 2], ['List', 3, 4]]]);
    expect(v.evaluate().type.matches('broadcastable<integer>')).toBe(true);
  });

  it('a self-referential alias is a subtype of `any` at every depth', () => {
    const ce = new ComputeEngine();
    ce.declareType('R', 'list<R>', { alias: true });
    expect(ce.type('R').matches('list<any>')).toBe(true);
    expect(ce.type('R').matches('indexed_collection<any>')).toBe(true);
  });

  it('a self-referential alias of a list of values is a list of values', () => {
    // A value of `R = list<R>` is a list of lists of values, so it is a
    // `list<unknown>` and a `list<expression>`.
    const ce = new ComputeEngine();
    ce.declareType('R', 'list<R>', { alias: true });
    expect(ce.type('R').matches('list')).toBe(true);
    expect(ce.type('R').matches('list<unknown>')).toBe(true);
    expect(ce.type('R').matches('list<list<unknown>>')).toBe(true);
    expect(ce.type('R').matches('list<expression>')).toBe(true);
    expect(ce.type('R').matches('value')).toBe(true);
    expect(ce.type('R').matches('integer')).toBe(false);
    // An alias whose body names `missing` (`list<J> | missing`,
    // `list<M | missing>`) cannot be declared since 2026-11-02
    // (`docs/ERROR-MODEL.md`, "`Missing` is a result only").
    expect(() =>
      ce.declareType('J', 'list<J> | missing', { alias: true })
    ).toThrow(/cannot be declared/);
  });

  it('a mutually recursive alias is checked against each new target', () => {
    // The case `A = B`, `B = list<A> | missing` cannot be declared since
    // 2026-11-02 (a declared type cannot name `missing`).
    const ce = new ComputeEngine();
    // Two aliases that each hold a list of the other are the same type.
    ce.declareType('ma', 'list<type mb>', { alias: true });
    ce.declareType('mb', 'list<ma>', { alias: true });
    expect(ce.type('ma').matches('mb')).toBe(true);
    expect(ce.type('mb').matches('ma')).toBe(true);
    expect(ce.type('ma').matches('list<list<unknown>>')).toBe(true);
  });

  it('a record with a field named `kind` is keyed by its fields', () => {
    // The fields of a record type are a map from names to types, not a type
    // node: a field named `kind` with the type `value` must not make the
    // record read as a value type. If it did, every such record would share
    // one key, and the cycle rule would assume the inner question
    // `R <: record{kind: value, next: string}` because the outer one has the
    // same key. The value `{kind: v, next: {kind: v, next: 1}}` of `R` is
    // not a value of the target.
    const ce = new ComputeEngine();
    ce.declareType('R', 'record{kind: value, next: R | integer}', {
      alias: true,
    });
    expect(
      ce
        .type('R')
        .matches(
          'record{kind: value, next: record{kind: value, next: string} | integer}'
        )
    ).toBe(false);
    expect(ce.type('R').matches('record{kind: value, next: any}')).toBe(true);
    // Both types are parsed first: the keys of two calls are comparable only
    // while no question in between drops the interning table.
    const withInteger = ce.type('record{kind: value, next: integer}').type;
    const withString = ce.type('record{kind: value, next: string}').type;
    expect(cyclePairKey(withInteger)).not.toBe(cyclePairKey(withString));
  });

  it('a signature target with and without a stated purity', () => {
    // A bare arrow and a `pure` arrow state the same empty effect set, so
    // both answers hold, and a different result type is still refused.
    const ce = new ComputeEngine();
    ce.declareType('F', '(F) -> integer', { alias: true });
    expect(ce.type('F').matches('(F) pure -> integer')).toBe(true);
    expect(ce.type('F').matches('(F) -> integer')).toBe(true);
    expect(ce.type('F').matches('(F) -> string')).toBe(false);
  });

  it('an alias that names itself as a union arm has the values of its other arms', () => {
    const ce = new ComputeEngine();
    ce.declareType('pt', 'tuple<number, number>', { alias: true });
    ce.declareType('cyp', 'cyp | tuple<number, number>', { alias: true });
    expect(ce.type('cyp').matches('pt')).toBe(true);
    expect(ce.type('cyp').matches('tuple')).toBe(true);
    expect(ce.type('cyp').matches('list')).toBe(false);
  });
});

describe('COULDMATCH ON A SAMPLE OF TYPES', () => {
  it('follows a long chain of aliases to an empty type', () => {
    // `E10 = E9`, …, `E1 = E0`, `E0 = never`: the chain is followed to its
    // end, with no depth limit on alias hops.
    const ce = new ComputeEngine();
    ce.declareType('E0', 'never', { alias: true });
    for (let i = 1; i <= 10; i++)
      ce.declareType(`E${i}`, `E${i - 1}`, { alias: true });
    // `record{a: any?, b: integer?}` overlaps every record of the keys `a`
    // and `b` whose fields have values, so only the empty field refutes it.
    expect(
      ce.type('record{a: E10}').couldMatch('record{a: any?, b: integer?}')
    ).toBe(false);
    expect(
      ce.type('record{a: any?, b: integer?}').couldMatch('record{a: E10}')
    ).toBe(false);
    expect(ce.type('E10').couldMatch('integer')).toBe(false);
  });

  it('keeps the reference keys of an emptiness check through a nested subtype test', () => {
    // `A = (tuple<I> & tuple<string>) | S`: the disjointness test of the
    // intersection runs `isSubtype` on aliases while the emptiness check of
    // `A` still holds its reference keys. The keys must stay valid, or `S`
    // could reuse the key of `A` and be taken for an unproductive cycle.
    const ce = new ComputeEngine();
    ce.declareType('I', 'integer', { alias: true });
    ce.declareType('S', 'string', { alias: true });
    ce.declareType('A', '(tuple<I> & tuple<string>) | S', { alias: true });
    expect(ce.type('A').couldMatch('string')).toBe(true);
    expect(ce.type('string').couldMatch('A')).toBe(true);
    expect(ce.type('A').couldMatch('integer')).toBe(false);
  });

  it('two applications of one generic type are not a cycle', () => {
    // `Wrap<Wrap<integer>>` holds `Wrap(Wrap(1))`. Its definition reaches
    // `Wrap<integer>`: the same declaration with other arguments, which is
    // another type, not an unproductive cycle.
    const ce = new ComputeEngine();
    ce.declareType('Wrap', 'T', { typeParams: ['T'] });
    const wrapped = ce.type('Wrap<Wrap<integer>>');
    expect(wrapped.couldMatch(wrapped)).toBe(true);
    // `Wrap` is nominal: a value of it is not an `integer`, as before.
    expect(wrapped.couldMatch('integer')).toBe(false);
    expect(ce.type('integer').couldMatch(wrapped)).toBe(false);
  });

  it('sees an empty field through an alias', () => {
    const ce = new ComputeEngine();
    ce.declareType('Empty', 'never', { alias: true });
    expect(
      ce.type('record{a: Empty}').couldMatch('record{a: any?, b: integer?}')
    ).toBe(false);
    expect(
      ce.type('record{a: any?, b: integer?}').couldMatch('record{a: Empty}')
    ).toBe(false);
    // A field that holds values keeps the overlap.
    expect(
      ce
        .type('record{a: tuple<integer>}')
        .couldMatch('record{a: any?, b: integer?}')
    ).toBe(true);
  });
});

/** The static type of `build()` holds its value. */
function expectSound(e: Expression): void {
  const value = e.evaluate();
  expect(value.type.matches(e.type)).toBe(true);
}

/** The type of the elements of a lazy collection, once materialized as a
 * list literal. */
function materializedType(e: Expression): string {
  const value = e.evaluate();
  const elements = [...(value.each?.() ?? [])].map((x) => x.json);
  return ce.box(['List', ...elements] as any).type.toString();
}

describe('THE TYPE-VARIABLE SOLVER AND AN ALIAS OPERAND', () => {
  // The element type of the alias was `integer | missing` until a declared
  // type could no longer name `missing` (`docs/ERROR-MODEL.md`, "`Missing`
  // is a result only"); any union element type shows the same binding.
  const ce = new ComputeEngine();
  ce.declareType('L', 'list<integer | string>', { alias: true });
  ce.declareType('Q', 'list<integer>', { alias: true });
  ce.declare('a', 'L');
  ce.assign('a', ce.box(['List', 3, "'x'"]));
  ce.declare('b', 'Q');
  ce.declare('c', 'list<integer | string>');
  ce.assign('c', ce.box(['List', 3, "'x'"]));

  it('binds the element type of an alias of a list (box route)', () => {
    const e = ce.box(['Sort', 'a']);
    expect(e.type.toString()).toBe('list<integer | string>');
    expectSound(e);
    expect(ce.box(['Sort', 'b']).type.toString()).toBe('list<integer>');
  });

  it('binds the element type of an alias of a list (parse route)', () => {
    const e = ce.parse('\\mathrm{Sort}(a)');
    expect(e.type.toString()).toBe('list<integer | string>');
    expectSound(e);
    expect(ce.parse('\\mathrm{Sort}(b)').type.toString()).toBe('list<integer>');
  });

  it('gives the alias the type of its written-out definition', () => {
    expect(ce.box(['Sort', 'a']).type.toString()).toBe(
      ce.box(['Sort', 'c']).type.toString()
    );
  });

  it('keeps the alias name for an echoed result', () => {
    expect(ce.box(['Reverse', 'a']).type.toString()).toBe('L');
  });

  it('terminates on a self-referential and a mutually recursive alias', () => {
    const ce = new ComputeEngine();
    ce.declareType('R', 'list<R>', { alias: true });
    ce.declareType('J', 'list<J> | integer', { alias: true });
    ce.declare('r', 'R');
    ce.declare('j', 'list<J>');
    expect(ce.box(['Sort', 'r']).type.toString()).toBe('list<R>');
    expect(ce.box(['First', 'r']).type.toString()).toBe('R');
    expect(ce.box(['Sort', 'j']).type.toString()).toBe('list<J>');
    // A list element has no order, so this sort is an error (CE-3084).
    ce.assign('j', ce.box(['List', 3, ['List', 1, 2]]));
    expect(ce.box(['Sort', 'j']).evaluate().operator).toBe('Error');
    ce.assign('j', ce.box(['List', 3, 1]));
    expectSound(ce.box(['Sort', 'j']));
  });

  it('terminates on an alias whose union names the alias itself', () => {
    // `cyc = cyc | list<integer>`: the `cyc` arm of the definition meets the
    // same parameter pattern again without descending into it.
    const ce = new ComputeEngine();
    ce.declareType('cyc', 'cyc | list<integer>', { alias: true });
    ce.declare('k', 'cyc');
    ce.assign('k', ce.box(['List', 1, 2]));
    const sorted = ce.box(['Sort', 'k']);
    expect(sorted.type.toString()).toBe('list<integer>');
    expectSound(sorted);
    const mapped = ce.box(['Map', ['Function', ['Add', 'x', 10], 'x'], 'k']);
    expect(() => mapped.type.toString()).not.toThrow();
    const items = ce.function('List', [...mapped.evaluate().each()]);
    expect(items.toString()).toBe('[11,12]');
    expect(items.type.matches(mapped.type)).toBe(true);
  });
});

describe('A BROADCAST OVER A LIST WHOSE CELLS CAN BE ABSENT', () => {
  // A declared type cannot name `missing`, so the absent cells are written in
  // the operand.
  const ce = new ComputeEngine();
  const b2 = ['List', 1, 'Missing', 3];

  it('reduces the cell of an undeclared function to `any` (box route)', () => {
    // `Total` has no definition: its call binds the collection whole. A
    // tuple is not a collection (`docs/plans/2026-11-29-tuple-as-value.md`),
    // so the source of the `Map` is a list.
    expect(
      ce
        .box(['Total', ['Map', ['Function', 'x', 'x'], ['List', 1, 'Missing']]])
        .type.toString()
    ).toBe('unknown');
    expectSound(ce.box(['Total', b2] as any));
  });

  it('reduces the cell of an undeclared function to `any` (parse route)', () => {
    expectSound(ce.parse('\\mathrm{Total}([1, \\mathrm{Missing}, 3])'));
  });
});

// `Undefined` is not an absent value since 2026-11-02 (`docs/ERROR-MODEL.md`,
// "`Missing` is a result only"): these cases use `Missing`.
describe('A `Missing` ELEMENT OF A LIST LITERAL', () => {
  // A row of `Zip` whose coordinates are all absent stays a tuple (it is not
  // one `Missing`), so the element type has no whole-element `missing` arm.
  it('is an absent element for `Zip` (box route)', () => {
    const e = ce.box(['Zip', ['List', 1, 'Missing'], ['List', 2, 'Missing']]);
    expect(e.type.toString()).toBe(
      'list<tuple<integer | missing, integer | missing>>'
    );
    expect(ce.type(materializedType(e)).matches(e.type)).toBe(true);
    const f = ce.box(['Zip', ['List', 1, 'Missing'], ['List', 2, 3]]);
    expect(ce.type(materializedType(f)).matches(f.type)).toBe(true);
  });

  it('is an absent element for `Zip` (parse route)', () => {
    const e = ce.parse(
      '\\mathrm{Zip}([1, \\mathrm{Missing}], [2, \\mathrm{Missing}])'
    );
    expect(e.type.toString()).toBe(
      'list<tuple<integer | missing, integer | missing>>'
    );
    expect(ce.type(materializedType(e)).matches(e.type)).toBe(true);
  });
});
