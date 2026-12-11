import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import type { Type } from '../../../src/common/type/types';
import {
  indexReadTupleAtCollectionSlot,
  indexReadTupleExtension,
  isIndexReadTuple,
  markIndexReadTuple,
} from '../../../src/compute-engine/boxed-expression/index-read-tuple';
import { ComputeEngine } from '../../../src/compute-engine';

// `indexReadTupleAtCollectionSlot` (`boxed-expression/index-read-tuple.ts`)
// gives the type a bare parameter typed only by its index reads (`p[2] + 1`
// gives `tuple<unknown, number>`) takes at a slot that requires a collection
// that is not a tuple. With a union requirement, it kept only the filled
// tuples when any arm gave one, so `indexed_collection<integer> |
// list<real>` became `tuple<integer, integer>` and the `list<real>`
// alternative was lost; the union it built was not reduced (duplicate arms
// stayed), and a filled tuple was checked against the whole requirement, not
// against its own arm.
//
// A tuple is a value, not a collection, so a filled tuple satisfies no
// collection arm: the parameter becomes the indexed collection of the arm,
// with an element type that holds every read
// (`docs/plans/2026-11-29-tuple-as-value.md`, item 1 and D6).

function reads(...components: Type[]): Type {
  return markIndexReadTuple({
    kind: 'tuple',
    elements: components.map((type) => ({ type })),
  });
}

function show(t: Type | undefined): string {
  return t === undefined ? 'undefined' : typeToString(t);
}

describe('an index-read tuple at a collection slot', () => {
  const current = reads('unknown', 'number');

  test('a single constructor arm the filled tuple satisfies', () => {
    const r = indexReadTupleAtCollectionSlot(
      current,
      parseType('indexed_collection<integer>')
    );
    expect(show(r)).toBe('indexed_collection<integer>');
    expect(isIndexReadTuple(r!)).toBe(false);
  });

  test('a single constructor arm a tuple is not: the arm itself', () => {
    const r = indexReadTupleAtCollectionSlot(
      current,
      parseType('list<number>')
    );
    expect(show(r)).toBe('list<number>');
  });

  test('two arms: both kept', () => {
    const r = indexReadTupleAtCollectionSlot(
      current,
      parseType('indexed_collection<integer> | list<real>')
    );
    expect(show(r)).toBe('indexed_collection<integer> | list<real>');
  });

  test('the order of the arms does not change the answer', () => {
    const a = indexReadTupleAtCollectionSlot(
      current,
      parseType('indexed_collection<integer> | list<real>')
    );
    const b = indexReadTupleAtCollectionSlot(
      current,
      parseType('list<real> | indexed_collection<integer>')
    );
    expect(show(a)).toBe(show(b));
  });

  test('duplicate arms are reduced', () => {
    const r = indexReadTupleAtCollectionSlot(
      current,
      parseType('list<integer> | list<integer>')
    );
    expect(show(r)).toBe('list<integer>');
  });

  test('a subsumed filled tuple is reduced into the wider one', () => {
    const r = indexReadTupleAtCollectionSlot(
      current,
      parseType('indexed_collection<integer> | indexed_collection<real>')
    );
    expect(show(r)).toBe('indexed_collection<real>');
  });

  test('an arm whose element type conflicts with a read contributes nothing', () => {
    const r = indexReadTupleAtCollectionSlot(
      current,
      parseType('indexed_collection<integer> | indexed_collection<string>')
    );
    expect(show(r)).toBe('indexed_collection<integer>');
  });

  test('a union current with no index-read tuple member: the rule does not apply', () => {
    const union = indexReadTupleAtCollectionSlot(
      current,
      parseType('indexed_collection<integer> | list<real>')
    )!;
    expect(
      indexReadTupleAtCollectionSlot(
        union,
        parseType('indexed_collection<number> | string')
      )
    ).toBeUndefined();
  });

  test('a union without an index-read tuple member: the rule does not apply', () => {
    expect(
      indexReadTupleAtCollectionSlot(
        parseType('list<real> | tuple<integer, integer>'),
        parseType('indexed_collection<number>')
      )
    ).toBeUndefined();
  });

  test('no admitting arm: the rule does not apply', () => {
    expect(
      indexReadTupleAtCollectionSlot(
        current,
        parseType('string | tuple<number>')
      )
    ).toBeUndefined();
    expect(
      indexReadTupleAtCollectionSlot(current, parseType('list<string>'))
    ).toBeUndefined();
  });
});

describe('an index-read tuple at a longer tuple slot after a union slot', () => {
  test('a union of collections has no tuple member to extend', () => {
    const union = indexReadTupleAtCollectionSlot(
      reads('unknown', 'number'),
      parseType('indexed_collection<integer> | list<real>')
    )!;
    expect(
      indexReadTupleExtension(
        union,
        parseType('tuple<integer, integer, integer>')
      )
    ).toBeUndefined();
  });

  test('a longer slot that index reads typed: the union keeps its list (CE-1489)', () => {
    // The slot proves no shape, so `list<real>` stays possible: the union
    // is not extended.
    const union = indexReadTupleAtCollectionSlot(
      reads('unknown', 'number'),
      parseType('indexed_collection<integer> | list<real>')
    )!;
    expect(
      indexReadTupleExtension(union, reads('number', 'number', 'number'))
    ).toBeUndefined();
  });

  test('a longer tuple whose components conflict: the rule does not apply', () => {
    const union = indexReadTupleAtCollectionSlot(
      reads('unknown', 'number'),
      parseType('indexed_collection<integer> | list<real>')
    )!;
    expect(
      indexReadTupleExtension(union, parseType('tuple<string, string, string>'))
    ).toBeUndefined();
  });

  // No value is both a collection (the slot of `g`) and a tuple (the slot of
  // `h`).
  test('a function literal with a union slot then a three-tuple slot is invalid', () => {
    const ce = new ComputeEngine();
    ce.declare('g', {
      type: '(indexed_collection<integer> | list<real>) -> number',
    });
    ce.declare('h', { type: '(tuple<integer, integer, integer>) -> number' });
    const fn = ce.box([
      'Function',
      ['Block', ['Add', ['At', 'p', 2], 1], ['g', 'p'], ['h', 'p']],
      'p',
    ]);
    expect(fn.isValid).toBe(false);
  });
});
