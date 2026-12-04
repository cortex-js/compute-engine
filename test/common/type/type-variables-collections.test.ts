import { isSubtype } from '../../../src/common/type/subtype';
import { parseType } from '../../../src/common/type/parse';
import { collectionElementType } from '../../../src/common/type/utils';
import { typeToString } from '../../../src/common/type/serialize';

describe('TYPE VARIABLES / collections — the dimensioned-actual rule', () => {
  test('`collectionElementType` reads the rows of a matrix; `isSubtype` reads the same', () => {
    // These two are the element-extraction rule the solver mirrors and the
    // admission rule it re-checks against; they agree at every rank, which
    // is what lets `indexed_collection<T>` instantiate at a matrix actual.
    const m = parseType('matrix<integer^(2x3)>');
    expect(typeToString(collectionElementType(m)!)).toBe('vector<integer^3>');
    expect(
      isSubtype(m, parseType('indexed_collection<vector<integer^3>>'))
    ).toBe(true);
    // The elements of a matrix are its rows, not its cells: a matrix is not
    // an indexed collection of integers.
    expect(isSubtype(m, parseType('indexed_collection<integer>'))).toBe(false);
    // Rank 1 is unchanged (there is no dimension to peel).
    const v = parseType('list<string^2>');
    expect(typeToString(collectionElementType(v)!)).toBe('string');
    expect(isSubtype(v, parseType('indexed_collection<string>'))).toBe(true);
    expect(isSubtype(v, parseType('indexed_collection<list<string>>'))).toBe(
      false
    );
  });
});
