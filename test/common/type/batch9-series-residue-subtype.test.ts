import { isSubtype } from '../../../src/common/type/subtype';
import { parseType } from '../../../src/common/type/parse';

describe('SUBTYPE OF NESTED DIMENSIONS', () => {
  const sub = (a: string, b: string) => isSubtype(parseType(a), parseType(b));

  test.each([
    ['matrix<integer^(2x2)>', 'list<list>'],
    ['matrix<integer^(2x2)>', 'list<list<unknown>>'],
    ['matrix<integer^(2x2)>', 'list<list<integer>>'],
    ['matrix<integer^(2x2)>', 'list<collection>'],
    // The shape of a tensor is spelled in one place, on the outer `matrix` or
    // `tensor` head: the nested spellings `list<vector<integer^2>^2>` and
    // `matrix<list<number>^(1x2)>` are not types. A `tensor` with two axes is
    // the same type as the `matrix` with those axes.
    ['tensor<integer^(2x2)>', 'matrix<integer^(2x2)>'],
    ['tensor<complex^(1x2x3)>', 'tensor<number^(1x2x?)>'],
    ['tensor<complex^(1x2x3)>', 'list<list<list<number>>>'],
    ['tensor<complex^(1x2x3)>', 'list<list>'],
    ['tensor<complex^(1x2x3)>', 'list<list<list>>'],
    ['tensor<complex^(1x2x3)>', 'tensor<number^(1x2x3)>'],
    ['tensor<complex^(1x2x3)>', 'list<list<vector<number^3>>>'],
    ['matrix<integer^(-1x2)>', 'list<vector<integer^2>>'],
  ])('%s is a subtype of %s', (a, b) => {
    expect(sub(a, b)).toBe(true);
  });

  test.each([
    // The rows of a 2×2 matrix have length 2, not 3.
    ['matrix<integer^(2x2)>', 'matrix<integer^(?x3)>'],
    // A 2×2 matrix has 2 rows, not 3.
    ['matrix<integer^(2x2)>', 'matrix<integer^(3x2)>'],
    // The entries are integers, not strings.
    ['matrix<integer^(2x2)>', 'list<list<string>>'],
    // A list is not a set.
    ['matrix<integer^(2x2)>', 'list<set>'],
    // The first two axes are 1×2, not 2×3.
    ['tensor<complex^(1x2x3)>', 'tensor<number^(2x3x?)>'],
    ['tensor<complex^(1x2x3)>', 'tensor<number^(3x?x?)>'],
    ['tensor<complex^(1x2x3)>', 'tensor<number^(2x2x3)>'],
    ['tensor<complex^(1x2x3)>', 'tensor<number^(1x3x3)>'],
    // A complex is not a list: there is no fourth level.
    ['tensor<complex^(1x2x3)>', 'list<list<list<list>>>'],
    // An axis of any length is not an axis of length 3.
    ['matrix<integer^(-1x2)>', 'matrix<integer^(3x2)>'],
    // A list with no shape is not a matrix.
    ['list<list>', 'matrix<integer^(2x2)>'],
    ['list<list<integer>>', 'matrix<integer^(2x2)>'],
    // When the scalar element matches, the rank of a dimensioned type is the
    // number of its dimensions: a matrix is not a vector.
    ['matrix<integer^(2x2)>', 'vector<unknown>'],
    ['matrix<integer^(2x2)>', 'list<any^2>'],
  ])('%s is not a subtype of %s', (a, b) => {
    expect(sub(a, b)).toBe(false);
  });
});
