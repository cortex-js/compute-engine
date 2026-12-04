import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import {
  collectionElementType,
  indexElementType,
} from '../../../src/common/type/utils';

const POINT = 'broadcastable<tuple<number, number>>';

const TEXT = 'broadcastable<string>';

// A selector of one string is a string; a selector of a tensor of strings
// is a list of its elements, which are strings or tensors of strings.

describe('the element type readers', () => {
  const show = (t: ReturnType<typeof indexElementType>) =>
    t === undefined ? 'undefined' : typeToString(t);

  test.each([
    [POINT, 'number | tensor<tuple<number, number>> | tuple<number, number>'],
    [TEXT, 'character | string | tensor<string>'],
  ])('indexElementType(%s) adds the elements of the cell', (decl, expected) => {
    expect(show(indexElementType(parseType(decl)))).toBe(expected);
  });

  test.each([
    [POINT, 'tensor<tuple<number, number>> | tuple<number, number>'],
    [TEXT, 'string | tensor<string>'],
  ])(
    'collectionElementType(%s) still reads a tuple or a string as one cell',
    (decl, expected) => {
      expect(show(collectionElementType(parseType(decl)))).toBe(expected);
    }
  );

  test('a cell that cannot be indexed adds nothing', () => {
    const t = parseType('broadcastable<number>');
    expect(show(indexElementType(t))).toBe(show(collectionElementType(t)));
  });
});
