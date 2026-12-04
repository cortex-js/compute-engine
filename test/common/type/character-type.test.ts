import { BoxedType } from '../../../src/common/type/boxed-type';

describe('lattice placement', () => {
  test('`string` is an indexed collection of characters', () => {
    expect(new BoxedType('string').matches('indexed_collection<character>')).toBe(
      true
    );
    expect(new BoxedType('string').matches('collection')).toBe(true);
  });

  test('`string` is NO LONGER a scalar; `character` is one', () => {
    // The `scalar` branch of `value` is now "a boolean, a character, or a
    // number". A declaration `x: scalar` no longer admits a string.
    expect(new BoxedType('string').matches('scalar')).toBe(false);
    expect(new BoxedType('character').matches('scalar')).toBe(true);
  });

  test('`character` and `string` are mutually non-subtypes', () => {
    // Disjointness is what keeps a character from being statically iterable
    // while the runtime says it has no elements.
    expect(new BoxedType('character').matches('string')).toBe(false);
    expect(new BoxedType('string').matches('character')).toBe(false);
  });

  test('`string` and `list<character>` are SIBLINGS, not subtypes', () => {
    // Grapheme segmentation is not stable under concatenation, so a string is
    // not a list of its characters.
    expect(new BoxedType('list<character>').matches('string')).toBe(false);
    expect(new BoxedType('string').matches('list<character>')).toBe(false);
  });

  test('a string is NOT broadcast-eligible at the type level', () => {
    // The type-level mirror of runtime broadcast atomicity: `broadcastable<T>`
    // means "a T or an indexed collection of T", and a string is neither for
    // `T = character`, exactly as a tuple is not.
    expect(new BoxedType('string').matches('broadcastable<character>')).toBe(false);
  });

  test('the type parser accepts `character`', () => {
    expect(new BoxedType('character').toString()).toBe('character');
    expect(new BoxedType('list<character>').toString()).toBe('list<character>');
  });
});
