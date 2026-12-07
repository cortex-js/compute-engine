import { ComputeEngine } from '../../../src/compute-engine';
import { numberMatrixInverse } from '../../../src/compute-engine/numerics/linear-algebra';

// The inverse of a matrix of machine numbers (`numberMatrixInverse()` of
// `numerics/linear-algebra.ts`), the kernel of `.N()` of `Inverse` and of
// `Inverse` in compiled JavaScript. A rounding residue of the elimination is
// not a pivot, and keeps its value.

const ce = new ComputeEngine();

// For `d = 2⁻⁴⁴`, the elimination of column 1 leaves `d` in rows 2 and 3. In
// row 2 it is small against its bound (about 2), so it is not a pivot. It is
// not 0 either: the determinant is `d`, and the last row of the inverse is
// `[1, −1, 1]`. With a 0 in place of the `d` of row 2, the last row was
// `[−1, 1, 0]`, the inverse of another matrix.
const d = 2 ** -44;
const NEAR_SINGULAR = [
  [1, 1, 0],
  [1, 1 + d, 1],
  [0, d, 2],
];

describe('INVERSE OF A MATRIX OF MACHINE NUMBERS', () => {
  test('a small entry that is not a residue keeps its value', () => {
    const inverse = numberMatrixInverse(NEAR_SINGULAR)!;
    expect(inverse[2]).toEqual([1, -1, 1]);
    // The first row: `[(2 + d) / d, −2 / d, 1 / d]`.
    expect(inverse[0][0] / ((2 + d) / d)).toBeCloseTo(1, 10);
    expect(inverse[0][1] / (-2 / d)).toBeCloseTo(1, 10);
    expect(inverse[0][2] / (1 / d)).toBeCloseTo(1, 10);
  });

  test('Inverse(…).N() gives the same rows', () => {
    const json = [
      'List',
      ...NEAR_SINGULAR.map((row) => ['List', ...row]),
    ] as any;
    const inverse = ce.box(['Inverse', json]).N();
    expect(inverse.operator).toBe('List');
    expect(inverse.ops![2].ops!.map((x) => x.re)).toEqual([1, -1, 1]);
  });

  test('a singular matrix with a rounding residue has no inverse', () => {
    expect(
      numberMatrixInverse([
        [3, 2, 1],
        [1, 1, 1],
        [4, 3, 2],
      ])
    ).toBeUndefined();
    // After two steps, the one candidate left in column 3 is a residue: no
    // pivot.
    expect(
      numberMatrixInverse([
        [0.1, 0.2, 0.3],
        [0.4, 0.5, 0.6],
        [0.7, 0.8, 0.9],
      ])
    ).toBeUndefined();
  });

  test('a column of zeros has no inverse', () => {
    expect(
      numberMatrixInverse([
        [1, 0, 2],
        [3, 0, 4],
        [5, 0, 7],
      ])
    ).toBeUndefined();
  });

  test('a NaN entry gives a matrix of NaN', () => {
    expect(
      numberMatrixInverse([
        [1, NaN, 1],
        [1, 1, 1],
        [4, 3, 2],
      ])
    ).toEqual([
      [NaN, NaN, NaN],
      [NaN, NaN, NaN],
      [NaN, NaN, NaN],
    ]);
  });

  test('a regular matrix with a pivot below a zero', () => {
    // After column 1, the entry of row 2 in column 2 is 0 and the entry of
    // row 3 is 1: the pivot is in row 3.
    const inverse = numberMatrixInverse([
      [1, 2, 3],
      [2, 4, 7],
      [1, 3, 4],
    ])!;
    const expected = [
      [5, -1, -2],
      [1, -1, 1],
      [-2, 1, 0],
    ];
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++)
        expect(inverse[i][j]).toBeCloseTo(expected[i][j], 12);
  });
});
