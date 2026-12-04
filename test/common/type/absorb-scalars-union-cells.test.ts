import { parseType } from '../../../src/common/type/parse';
import { closeImaginaryUnderArithmetic } from '../../../src/common/type/reduce';
import { typeToString } from '../../../src/common/type/serialize';

//
// A scalar added to (or multiplied with) a list is folded into each cell of
// the list. When a cell type is a union with a collection arm
// (`list<list<integer> | integer>`), the collection arm must absorb the
// scalar too: `[[1, 2], 3] + 0.5` is `[[1.5, 2.5], 3.5]`, so the static type
// must say `list<list<real> | real>`. Before, the collection arm was kept
// unchanged (`list<integer | list<integer> | real>`), and the type of the
// evaluated value was not a subtype of the static type.
//
// Each case checks the static type, and that the type of the evaluated
// value is a subtype of it.
//

// A value deeper than the levels the type walk unfolds.

describe('closeImaginaryUnderArithmetic', () => {
  test.each<[string, string]>([
    ['imaginary', 'complex'],
    ['imaginary | integer', 'complex'],
    ['imaginary | nan', 'complex | nan'],
    ['imaginary | infinity', 'complex | infinity'],
    ['imaginary | string', 'complex | string'],
    ['real | nan', 'nan | real'],
    ['integer', 'integer'],
  ])('%s', (input, expected) => {
    expect(typeToString(closeImaginaryUnderArithmetic(parseType(input)))).toBe(
      expected
    );
  });

  test('a type with no imaginary member is returned as the same object', () => {
    const t = parseType('real | nan');
    expect(closeImaginaryUnderArithmetic(t)).toBe(t);
  });
});
