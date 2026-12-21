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

// `^` with an integer exponent is the matrix power, however the rows are made
// (CE-3377): it was the power of each entry when the rows were ranges, and
// when a list written in place had rows that are calls.
describe('the power of a matrix whose rows are not written as lists', () => {
  const ROWS = `let M = [[1, 2], [3, 4]]
function h(a: integer) -> list<integer> { [a, a + 1] }
`;

  it.each([
    '[1..2, 3..4]',
    '[[1, 2], 3..4]',
    '[1..2, [3, 4]]',
    'reverse([3..4, 1..2])',
    'take([1..2, 3..4, 5..6], 2)',
    '[reverse([2, 1]), reverse([4, 3])]',
    '[M[1], M[2]]',
    '[h(1), h(3)]',
    '[h(1), [3, 4]]',
  ])('%s', (a) => {
    const written = run(
      `${ROWS}((${a})^2, (${a})^0, (${a})^(-1), (${a})^(1/2))`
    );
    const held = run(`${ROWS}let A = ${a}
(A^2, A^0, A^(-1), A^(1/2))`);
    const lists = run(`${ROWS}(M^2, M^0, M^(-1), M^(1/2))`);
    expect(lists).toContain('[[7,10],[15,22]], [[1,0],[0,1]]');
    expect(written).toBe(lists);
    expect(held).toBe(lists);
  });

  it('a product with a reversed list of ranges', () => {
    expect(
      run(`let A = reverse([3..4, 1..2])
(A * A, A * [1, 10])`)
    ).toBe('([[7,10],[15,22]], [21,43])');
  });

  it('a matrix that is not square is an error', () => {
    expect(run('[1..3, 4..6]^2')).toBe(
      'Error("expected-square-matrix", "[[1,2,3],[4,5,6]]")'
    );
  });

  it('rows of different lengths are not a matrix', () => {
    expect(run('[1..2, 1..3]^2')).toBe('[[1,4],[1,4,9]]');
    expect(run(`${ROWS}[h(1), [5]]^2`)).toBe('[[1,4],[25]]');
  });
});

// A row that is a call is evaluated once, whatever power applies.
describe('the rows of the base of a power are evaluated once', () => {
  it.each([
    ['a matrix power', 2, '[[7,10],[15,22]]'],
    ['a power of each entry', { num: '2.0' }, '[[1,4],[9,16]]'],
    ['the exponent 1', 1, '[[1,2],[3,4]]'],
  ])('%s', async (_, exponent, expected) => {
    for (const route of ['evaluate', 'evaluateAsync', 'N'] as const) {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('h', {
        signature: '(integer) -> list<integer>',
        pure: false,
        evaluate: ([x]) => {
          calls += 1;
          return ce.function('List', [x, x.add(ce.One)]);
        },
      });
      const power = ce.box([
        'Power',
        ['List', ['h', 1], ['h', 3]],
        exponent,
      ] as never);
      expect(String(await power[route]())).toBe(expected);
      expect(calls).toBe(2);
    }
  });
});
