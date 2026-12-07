import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';

describe('`state` round-trips in the specifier slot', () => {
  const roundTrip = (s: string): string => typeToString(parseType(s));

  test('alone', () => {
    expect(roundTrip('(integer) state -> nothing')).toBe(
      '(integer) state -> nothing'
    );
  });

  test('alphabetical canonical order among labels', () => {
    // Parsing accepts any order; serialization is canonical.
    expect(roundTrip('(integer) state random -> integer')).toBe(
      '(integer) random state -> integer'
    );
    expect(roundTrip('(integer) scope state -> integer')).toBe(
      '(integer) scope state -> integer'
    );
  });

  test('exclusive with `any` and `pure`, like every label', () => {
    expect(() => parseType('(integer) any state -> integer')).toThrow();
    expect(() => parseType('(integer) pure state -> integer')).toThrow();
    expect(() => parseType('(integer) state state -> integer')).toThrow();
  });

  test('an unknown label still fails closed', () => {
    expect(() => parseType('(integer) mutate -> integer')).toThrow();
  });
});
