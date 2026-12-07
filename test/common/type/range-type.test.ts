import { BoxedType } from '../../../src/common/type/boxed-type';
import { parseType } from '../../../src/common/type/parse';
import { reduceType } from '../../../src/common/type/reduce';
import { typeToString } from '../../../src/common/type/serialize';
import { narrow } from '../../../src/common/type/subtype';
import { ComputeEngine } from '../../../src/compute-engine';
import { typeMembership } from '../../../src/compute-engine/library/sets';

describe('the `range` index-span type', () => {
  describe('lattice placement', () => {
    const t = (s: string) => new BoxedType(s);

    test('a range is an indexed collection of integers', () => {
      expect(t('range').matches('indexed_collection')).toBe(true);
      expect(t('range').matches('list<integer>')).toBe(true);
      expect(t('range').matches('collection<number>')).toBe(true);
      expect(t('range').matches('value')).toBe(true);
    });

    test('a range is a SUBTYPE of list<integer>, and not the other way round', () => {
      // An index span is a list of integers (since 2026-09-29; it was a
      // sibling of `list`, and a symbol declared `list` refused `1..10`).
      // An arbitrary list or indexed collection is not an index span.
      expect(t('range').matches('list')).toBe(true);
      expect(t('range').matches('list<integer>')).toBe(true);
      expect(t('range').matches('list<string>')).toBe(false);
      expect(t('list<integer>').matches('range')).toBe(false);
      expect(t('list<integer>').matches('range')).toBe(false);
    });

    test('a range is not a collection of the wrong element type', () => {
      expect(t('range').matches('indexed_collection<string>')).toBe(false);
    });
  });

  // A value of the type `range` is a non-empty list of integers, so it can
  // be a value of a list type with a fixed length (CE-2528).
  describe('a range beside a list of fixed length', () => {
    const t = (s: string) => new BoxedType(s);
    const meet = (a: string, b: string) =>
      typeToString(
        reduceType({
          kind: 'intersection',
          types: [parseType(a), parseType(b)],
        })
      );
    const narrowed = (a: string, b: string) =>
      typeToString(narrow(parseType(a), parseType(b)));

    test('couldMatch is true when a non-empty list of integers fits', () => {
      for (const other of [
        'list<integer^3>',
        'list<real^3>',
        'vector<integer^5>',
      ]) {
        expect(t('range').couldMatch(other)).toBe(true);
        expect(t(other).couldMatch('range')).toBe(true);
      }
    });

    test('couldMatch is false when no non-empty list of integers fits', () => {
      for (const other of [
        'list<string^3>',
        'list<integer^0>',
        'list<string>',
        'matrix<integer>',
        'list<list<integer>>',
        // A range holds positive integers only.
        'list<integer<-3..0>^3>',
      ]) {
        expect(t('range').couldMatch(other)).toBe(false);
        expect(t(other).couldMatch('range')).toBe(false);
      }
    });

    test('the meet is kept as written, or is never', () => {
      expect(meet('range', 'list<integer^3>')).toBe(
        'range & vector<integer^3>'
      );
      expect(meet('list<integer^3>', 'range')).not.toBe('never');
      expect(narrowed('range', 'list<integer^3>')).toBe(
        'range & vector<integer^3>'
      );
      expect(narrowed('list<real^3>', 'range')).not.toBe('never');
      expect(meet('range', 'list<string^3>')).toBe('never');
      expect(narrowed('range', 'list<integer^0>')).toBe('never');
      // A supertype of `range` is still met by the subtype rule.
      expect(meet('range', 'list<integer>')).toBe('range');
      expect(narrowed('range', 'vector<integer>')).toBe('range');
    });

    test('a range of three elements is not refuted from list<integer^3>', () => {
      const ce = new ComputeEngine();
      const r = ce.box(['Range', 1, 3]);
      expect(r.type.toString()).toBe('range');
      expect(typeMembership(r, parseType('list<integer^3>'))).not.toBe(false);
      expect(typeMembership(r, parseType('list<string^3>'))).toBe(false);
    });
  });
});
