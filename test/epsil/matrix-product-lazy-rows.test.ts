import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

/** The value of an Epsil program, as a string. */
function run(source: string): string {
  const r = executeEpsil(new ComputeEngine(), source);
  return String(r.value);
}

// `*` of two matrices is the matrix product, however the factors are made
// (`docs/BROADCAST-MODEL.md`, "`Multiply` of matrices"). A list whose rows
// are `reverse`, `take`, `map` or range values is the matrix of those rows
// (CE-3342): it was the product of each entry.
describe('a matrix whose rows are lazy collections', () => {
  it('the witness of CE-3342', () => {
    expect(
      run(`let M = [[2, 1], [4, 3]]
let A = [reverse(r) for r in M]
let y = [1, 10]
(A * A, A^2, dot(A, A), A * y)`)
    ).toBe('([[7,10],[15,22]], [[7,10],[15,22]], [[7,10],[15,22]], [21,43])');
  });

  it.each([
    ['[take(r, 2) for r in M]', '([[8,5],[20,13]], [12,34])'],
    ['[map(v => v, r) for r in M]', '([[8,5],[20,13]], [12,34])'],
    ['map(reverse, M)', '([[7,10],[15,22]], [21,43])'],
    ['[1..2, 3..4]', '([[7,10],[15,22]], [21,43])'],
  ])('rows of %s', (rows, expected) => {
    expect(
      run(`let M = [[2, 1], [4, 3]]
let A = ${rows}
let y = [1, 10]
(A * A, A * y)`)
    ).toBe(expected);
  });

  // A row written as a list beside a lazy row, first or last.
  it('a list row beside a range row', () => {
    expect(
      run(`let A = [[1, 2], 3..4]
let B = [1..2, [3, 4]]
(A * A, B * B, A * [1, 10])`)
    ).toBe('([[7,10],[15,22]], [[7,10],[15,22]], [21,43])');
  });

  // The rectangular case of `test/epsil/applications/sparse-matrices.epsil`:
  // it was "incompatible dimensions 2 vs 1".
  it('a matrix of 3 rows of `take` times a vector', () => {
    expect(
      run(`let H = [[1, 2, 9], [3, 4, 9], [5, 6, 9]]
let Hk = [take(H[i], 2) for i in 1..3]
Hk * [1, 10]`)
    ).toBe('[21,43,65]');
  });

  // Rows of different lengths are not a matrix: the product stays the
  // product of each entry, as for the list literal `[[2, 1], [4]]`.
  it('rows of different lengths are not a matrix', () => {
    expect(
      run(`let M = [[2, 1], [4, 3]]
let G = [take(M[1], 2), take(M[2], 1)]
(G * G, [[2, 1], [4]] * [[2, 1], [4]])`)
    ).toBe('([[4,1],[16]], [[4,1],[16]])');
  });
});
