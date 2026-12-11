/**
 * The type of a call of a function with a parameter declared
 * `broadcastable<T>`, where `T` cannot hold a tuple, over an argument whose
 * type can hold a tuple that it does not state as one: a union with a tuple
 * arm, an abstract collection, or `any` (CE-2315). The call maps such a tuple
 * over its components (`docs/plans/2026-11-28-parameter-binding-model.md`,
 * section 2b), and the type of the call must hold the value.
 */

import { ComputeEngine } from '../../../src/compute-engine';

type Json = unknown;

const RESULTS: [string, Json][] = [
  ['tuple<number, number>', ['Tuple', 'x', 'x']],
  ['number', ['Multiply', 2, 'x']],
  ['boolean', ['Greater', 'x', 0]],
  ['list<number>', ['List', 'x', 'x']],
];

const ARGUMENTS: [string, Json][] = [
  ['list<real | tuple<real, real>>', ['List', 1, ['Tuple', 1, 2]]],
  ['any', ['Tuple', 1, 2]],
  ['list<any>', ['List', 1, ['Tuple', 1, 2]]],
  ['value', ['Tuple', 1, 2]],
  ['real | tuple<real, real>', ['Tuple', 1, 2]],
  ['tuple<integer, integer> | list<integer>', ['Tuple', 1, 2]],
  // A tuple is not a collection (`docs/plans/2026-11-29-tuple-as-value.md`,
  // item 1): a collection type holds no tuple.
  ['collection', ['List', 1, 2]],
  ['collection<integer>', ['List', 1, 2]],
  ['list<collection<integer>>', ['List', ['List', 1, 2], ['List', 3]]],
  ['collection<collection<integer>>', ['List', ['List', 1, 2], ['List', 3]]],
  ['indexed_collection<tuple<integer, integer>>', ['List', ['Tuple', 1, 2]]],
  ['collection<tuple<integer, integer>>', ['List', ['Tuple', 1, 2]]],
  ['broadcastable<tuple<integer, integer>>', ['List', ['Tuple', 1, 2]]],
  ['tuple<real, any>', ['Tuple', 1, ['Tuple', 1, 2]]],
  [
    'broadcastable<real | tuple<real, real>>',
    ['List', ['List', 1, 2], ['List', 3, 4]],
  ],
  ['broadcastable<real | tuple<real, real>>', ['List', ['Tuple', 1, 2]]],
  // A list in a tuple is mapped too.
  ['tuple<real, any>', ['Tuple', 1, ['List', 1, 2]]],
  ['tuple<real, value>', ['Tuple', 1, ['List', 1, 2]]],
];

describe('the type of the call holds its value', () => {
  for (const [result, body] of RESULTS) {
    test.each(ARGUMENTS)(`-> ${result}, b: %s := %j`, (type, value) => {
      const ce = new ComputeEngine();
      ce.declare('g', `(x: broadcastable<number>) -> ${result}`);
      ce.assign('g', ce.box(['Function', body, 'x'] as any));
      ce.declare('b', type);
      ce.assign('b', ce.box(value as any));
      const call = ce.box(['g', 'b']);
      const v = call.evaluate();
      expect(v.isValid).toBe(true);
      expect(v.type.matches(call.type)).toBe(true);
    });
  }
});

describe('the types of the witness', () => {
  function call(type: string, value: Json): string {
    const ce = new ComputeEngine();
    ce.declare('g', '(x: broadcastable<number>) -> tuple<number, number>');
    ce.assign('g', ce.box(['Function', ['Tuple', 'x', 'x'], 'x']));
    ce.declare('b', type);
    ce.assign('b', ce.box(value as any));
    return ce.box(['g', 'b']).type.toString();
  }

  test('a list with a tuple arm in its cells', () =>
    expect(
      call('list<real | tuple<real, real>>', ['List', 1, ['Tuple', 1, 2]])
    ).toBe(
      'list<tuple<number, number> | tuple<tuple<number, number>, tuple<number, number>>>'
    ));

  test('a union with a tuple arm', () =>
    expect(call('real | tuple<real, real>', ['Tuple', 1, 2])).toBe(
      'tuple<number, number> | tuple<tuple<number, number>, tuple<number, number>>'
    ));

  test('an abstract collection', () =>
    expect(call('collection<integer>', ['List', 1, 2])).toBe(
      'list<tuple<number, number>> | tuple'
    ));

  test('a wide type', () => {
    // `R | tuple | list<R | tuple | list<any>>`, and `tuple<number, number>`
    // is a `tuple`.
    expect(call('any', ['Tuple', 1, 2])).toBe(
      'list<list<any> | tuple> | tuple'
    );
    expect(call('list<any>', ['List', 1, ['Tuple', 1, 2]])).toBe(
      'list<list<list<any> | tuple> | tuple>'
    );
  });

  test('an alias that names itself', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(x: broadcastable<number>) -> tuple<number, number>');
    ce.assign('g', ce.box(['Function', ['Tuple', 'x', 'x'], 'x']));
    ce.declareType('pcyc', 'pcyc | list<real | tuple<real, real>>', {
      alias: true,
    });
    ce.declare('b', 'pcyc');
    ce.assign('b', ce.box(['List', 1, ['Tuple', 1, 2]]));
    const call = ce.box(['g', 'b']);
    expect(call.type.toString()).toBe(
      'list<tuple<number, number> | tuple<tuple<number, number>, tuple<number, number>>>'
    );
    expect(call.evaluate().type.matches(call.type)).toBe(true);
  });

  test('a type that states its tuples keeps its type', () => {
    expect(call('tuple<real, real>', ['Tuple', 1, 2])).toBe(
      'tuple<tuple<number, number>, tuple<number, number>>'
    );
    expect(call('list<real>', ['List', 1, 2])).toBe('list<tuple<real, real>>');
  });
});

describe('a second argument beside the argument', () => {
  test('a scalar beside it keeps the cell by cell type', () => {
    const ce = new ComputeEngine();
    ce.declare(
      'h',
      '(x: broadcastable<number>, y: broadcastable<number>) -> number'
    );
    ce.assign('h', ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']));
    ce.declare('b', 'list<real | tuple<real, real>>');
    ce.assign('b', ce.box(['List', 1, ['Tuple', 1, 2]]));
    const call = ce.box(['h', 'b', 1]);
    expect(call.type.toString()).toBe('list<number | tuple<number, number>>');
    expect(call.evaluate().type.matches(call.type)).toBe(true);
  });

  test('a list beside it gives any', () => {
    const ce = new ComputeEngine();
    ce.declare(
      'h',
      '(x: broadcastable<number>, y: broadcastable<number>) -> number'
    );
    ce.assign('h', ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']));
    ce.declare('b', 'any');
    ce.assign('b', ce.box(['Tuple', 1, 2]));
    const call = ce.box(['h', 'b', ['List', 1, 2]]);
    expect(call.type.toString()).toBe('any');
    expect(call.evaluate().toString()).toBe('[(2, 3),(3, 4)]');
  });
});

describe('a nominal type stays folded', () => {
  // A nominal type is not its definition: the argument is refused, and the
  // call is not typed from the body of the declaration.
  test('a nominal list with a tuple arm in its cells', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(x: broadcastable<number>) -> tuple<number, number>');
    ce.assign('g', ce.box(['Function', ['Tuple', 'x', 'x'], 'x']));
    ce.declareType('pn', 'list<real | tuple<real, real>>');
    ce.declare('b', 'pn');
    expect(ce.box(['g', 'b']).type.toString()).toBe('error');
  });
});

describe('a parameter that maps one rank only', () => {
  // `broadcastable<number | list<number>>` binds a list element whole, so
  // `[[1, 2]]` gives `[2]`, not a list of lists.
  test('an abstract collection of lists', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(x: broadcastable<number | list<number>>) -> number');
    ce.assign('g', ce.box(['Function', ['Length', 'x'], 'x']));
    ce.declare('b', 'collection<list<number>>');
    ce.assign('b', ce.box(['List', ['List', 1, 2]]));
    const call = ce.box(['g', 'b']);
    const v = call.evaluate();
    expect(v.toString()).toBe('[2]');
    expect(v.type.matches(call.type)).toBe(true);
  });
});

describe('Apply of a function literal', () => {
  test('a list with a tuple arm in its cells', () => {
    const ce = new ComputeEngine();
    ce.declare('d', 'list<real | tuple<real, real>>');
    ce.assign('d', ce.box(['List', 1, ['Tuple', 1, 2]]));
    const literal = ce.box([
      'Function',
      ['Tuple', 'x', 'x'],
      ['Typed', 'x', "'broadcastable<number>'"],
    ]);
    const call = ce.function('Apply', [literal, ce.symbol('d')]);
    expect(call.type.toString()).toBe(
      'list<tuple<number, number> | tuple<tuple<number, number>, tuple<number, number>>>'
    );
    expect(call.evaluate().type.matches(call.type)).toBe(true);
  });
});
