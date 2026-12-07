import { containsSignatureArm } from '../../../src/common/type/utils';
import { parseType } from '../../../src/common/type/parse';

describe('containsSignatureArm: the callable write-classifier', () => {
  const CASES: [string, boolean][] = [
    ['integer', false],
    ['string', false],
    ['function', true],
    ['unknown', true], // opaque: conservative
    ['any', true],
    ['(number) -> number', true],
    ['list<integer>', false],
    ['list<(number) -> number>', true], // the R1 shape
    ['tuple<integer, (number) -> boolean>', true],
    ['set<(number) -> number>', true],
    ['dictionary<(number) -> number>', true],
    ['((number) -> number) | nothing', true], // the At-over-callbacks union
    ['integer | string', false],
    ['broadcastable<number>', false],
  ];
  // An applied parameterized nominal keeps its type arguments — an arm in an
  // argument position must classify as containing (reference `args` branch).
  test('applied nominal reference with a callable argument -> true', () => {
    expect(
      containsSignatureArm({
        kind: 'reference',
        name: 'box',
        alias: false,
        def: 'integer',
        args: [parseType('(number) -> number')!],
      })
    ).toBe(true);
  });
  for (const [t, expected] of CASES)
    test(`${t} -> ${expected}`, () =>
      expect(containsSignatureArm(parseType(t))).toBe(expected));
});
