import { BoxedType } from '../../../src/common/type/boxed-type';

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
});
