import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3114: a function whose parameter is typed by its index reads only
// (`f(p) = p[1] + p[2]` types `p` as `tuple<number, number>`) is admitted as
// a callback over a list of lists, as the call `f([1, 2])` admits a list.
// The reads do not prove that the argument is a tuple
// (`indexReadSlotsAdmitCollections()` in
// `boxed-expression/index-read-tuple.ts`). A slot that supplies a value that
// no index read can give a number to is still refused.
//

function run(source: string): { value: string; valid: boolean } {
  const r = executeEpsil(new ComputeEngine(), source);
  return { value: r.value.toString(), valid: r.value.isValid };
}

describe('CE-3114 AN INDEX-READ PARAMETER TAKES A LIST AT A CALLBACK SLOT', () => {
  test.each([
    // The witness of the issue.
    ['f(p) = p[1] + p[2]\nmap(f, [[1, 2], [3, 4]])', '[3,7]'],
    // A point written as a tuple is admitted, as before.
    ['f(p) = p[1] + p[2]\nmap(f, [(1, 2), (3, 4)])', '[3,7]'],
    // One read, made twice.
    ['h(p) = p[1] * p[1]\nmap(h, [[1, 2], [3, 4]])', '[1,9]'],
    // A list of lists that is longer than the reads.
    ['f(p) = p[1] + p[2]\nmap(f, [[1, 2, 5], [3, 4, 5]])', '[3,7]'],
    // A declared list of lists.
    [
      'f(p) = p[1] + p[2]\nlet L: list<list<integer>> = [[1, 2], [3, 4]]\nmap(f, L)',
      '[3,7]',
    ],
    ['f(p) = p[1] + p[2]\nsum(map(f, [[1, 2], [3, 4]]))', '10'],
    // Other operators that take a callback.
    ['f(p) = p[1] + p[2]\nsort([[3, 4], [1, 2]], f)', '[[1,2],[3,4]]'],
    [
      'f(p) = p[1] + p[2]\ngroupBy([[3, 4], [1, 2]], f)',
      '{"3" -> [[1,2]], "7" -> [[3,4]]}',
    ],
    ['g(a, p) = a + p[1]\nreduce([[3, 4], [1, 2]], g, 0)', '4'],
    // A parameter of a user function with a function type
    // (`arrowSlotAdmission()` in `boxed-expression/validate.ts`).
    [
      'f(p) = p[1] + p[2]\napply(k: (list<integer>) -> number, x) = k(x)\napply(f, [1, 2])',
      '3',
    ],
  ])('%s', (source, expected) => {
    const r = run(source);
    expect(r.valid).toBe(true);
    expect(r.value).toBe(expected);
  });

  test.each([
    // A string is not a list of numbers.
    'f(p) = p[1] + p[2]\nmap(f, ["ab", "cd"])',
    // A number is not indexed.
    'f(p) = p[1] + p[2]\nmap(f, [1, 2])',
    // The result type was inferred with `L` as a tuple, and the body uses
    // `L` whole: admitted, the map would be typed as a list of 1-tuples
    // while its value is a list of lists of 2 numbers.
    'f(L) = L[1] + L\nmap(f, [[3, 4], [1, 2]])',
    // The same, with the tuple in a field of a record.
    'f(p) = {v: p[1] + p}\nmap(f, [[3, 4], [1, 2]])',
  ])('still refused: %s', (source) => {
    const r = run(source);
    expect(r.valid).toBe(false);
    expect(r.value).toMatch(/incompatible-type/);
  });
});
