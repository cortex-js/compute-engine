import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3491: an element read (`At`) of a collection whose count is read by a
// walk (a `Filter`, a `TakeWhile`) and that is not pure (its source applies
// a function that writes a variable) reads the collection by one walk. The
// read read the count, a walk that applies the callbacks, and then walked
// the collection again for each position.
//

const BUMP = `let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
`;

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3491: AN ELEMENT READ OF AN IMPURE FILTER', () => {
  test('the witness', () => {
    expect(
      value(`let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
let u = filter(map(bump, [1, 6, 12]), x => x > 0)[1..2]
(u, c)`)
    ).toBe('([1,7], 7)');
  });

  test('takeWhile in place of filter', () => {
    expect(
      value(
        `${BUMP}let u = takeWhile(map(bump, [1, 6, 12]), x => x > 0)[1..2]\n(u, c)`
      )
    ).toBe('([1,7], 7)');
  });

  test('the forms the issue compares with give the same value', () => {
    expect(
      value(
        `${BUMP}let u = slice(filter(map(bump, [1, 6, 12]), x => x > 0), 1, 2)\n(u, c)`
      )
    ).toBe('([1,7], 7)');
    expect(value(`${BUMP}let u = map(bump, [1, 6, 12])[1..2]\n(u, c)`)).toBe(
      '([1,7], 7)'
    );
  });

  test('the predicate is applied once for each element read', () => {
    expect(
      value(`let n = 0
function keep(x: integer) scope -> boolean { n = n + 1; true }
let u = filter(1..10000, keep)[1..2]
(u, n)`)
    ).toBe('([1,2], 2)');
  });

  test('a position from the end lists the collection once', () => {
    expect(
      value(
        `${BUMP}let u = filter(map(bump, [1, 6, 12]), x => x > 0)[-1]\n(u, c)`
      )
    ).toBe('(19, 19)');
    expect(
      value(
        `${BUMP}let u = filter(map(bump, [1, 6, 12]), x => x > 0)[-2..-1]\n(u, c)`
      )
    ).toBe('([7,19], 19)');
  });

  test('a gather and a mask', () => {
    expect(
      value(
        `${BUMP}let u = filter(map(bump, [1, 6, 12]), x => x > 0)[[3, 1]]\n(u, c)`
      )
    ).toBe('([19,1], 19)');
    expect(
      value(
        `${BUMP}let u = filter(map(bump, [1, 6, 12]), x => x > 0)[[true, false, true]]\n(u, c)`
      )
    ).toBe('([1,19], 19)');
  });

  test('a position past the end walks the collection once', () => {
    expect(
      value(
        `${BUMP}let u = filter(map(bump, [1, 6, 12]), x => x > 0)[5]\n(u, c)`
      )
    ).toBe('(NaN, 19)');
    expect(
      value(
        `${BUMP}let u = filter(map(bump, [1, 6, 12]), x => x > 0)[[5]]\n(u, c)`
      )
    ).toBe('([NaN], 19)');
    expect(
      value(
        `${BUMP}let u = filter(map(bump, [1, 6, 12]), x => x > 0)[2..5]\n(u, c)`
      )
    ).toBe('([7,19,NaN,NaN], 19)');
    expect(
      value(
        `${BUMP}let u = takeWhile(map(bump, [1, 6, 12]), x => x < 10)[3]\n(u, c)`
      )
    ).toBe('(NaN, 19)');
  });

  test('a miss in a collection of any elements walks it once', () => {
    const KEEP = `let n = 0
function keep(x) scope -> boolean { n = n + 1; true }
`;
    expect(value(`${KEEP}let u = filter(["a", 1, "b"], keep)[5]\n(u, n)`)).toBe(
      '("Missing", 3)'
    );
    expect(
      value(`${KEEP}let u = filter(["a", 1, "b"], keep)[[1, 5]]\n(u, n)`)
    ).toBe('(["a","Missing"], 3)');
    // The elements of the walk are numbers: the marker is `NaN`.
    expect(
      value(
        `${KEEP}let xs: list<any> = [1, 2, 3]\nlet u = filter(xs, keep)[5]\n(u, n)`
      )
    ).toBe('(NaN, 3)');
    expect(
      value(
        `${KEEP}let xs: list<any> = [1, 2, 3]\nlet u = filter(xs, keep)[[1, 5]]\n(u, n)`
      )
    ).toBe('([1,NaN], 3)');
    // An entry that names no position: the marker reads every element.
    expect(
      value(
        `${KEEP}let xs: list<any> = [1, "a"]\nlet u = filter(xs, keep)[[1, 0]]\n(u, n)`
      )
    ).toBe('([1,"Missing"], 2)');
    expect(
      value(
        `${KEEP}let xs: list<any> = [1, 2, 3]\nlet u = filter(xs, keep)[[0]]\n(u, n)`
      )
    ).toBe('([NaN], 3)');
    expect(
      value(
        `${KEEP}let xs: list<any> = [1, 2, 3]\nlet u = filter(xs, keep)[[1, NaN]]\n(u, n)`
      )
    ).toBe('([1,NaN], 3)');
  });

  test('a map over a pure filter applies its callback to the element read only', () => {
    expect(
      value(
        `${BUMP}let u = map(bump, filter([1, 6, 12], x => x > 0))[2]\n(u, c)`
      )
    ).toBe('(6, 6)');
    expect(
      value(
        `${BUMP}let u = map(bump, filter([1, 6, 12], x => x > 0))[[3, 2]]\n(u, c)`
      )
    ).toBe('([12,18], 18)');
  });

  test('a user function named List does not take the listed elements', () => {
    expect(
      value(`function List(x) { 0 }
let n = 0
function keep(x) scope -> boolean { n = n + 1; true }
let u = filter(1..5, keep)[-1]
(u, n)`)
    ).toBe('(5, 5)');
  });

  test('a read from the end of an infinite filter does not walk it', () => {
    const KEEP = `let n = 0
function keep(x) scope -> boolean { n = n + 1; true }
`;
    expect(value(`${KEEP}let u = filter(1..oo, keep)[-1]\n(u, n)`)).toBe(
      '(At(Filter(1..oo, "keep"), -1), 0)'
    );
    expect(
      value(`${KEEP}let u = filter(1..oo, keep)[[true, false, true]]\n(u, n)`)
    ).toBe('(At(Filter(1..oo, "keep"), ["True","False","True"]), 0)');
    expect(value(`${KEEP}let u = filter(1..oo, keep)[3]\n(u, n)`)).toBe(
      '(3, 3)'
    );
  });

  test('a chained read', () => {
    expect(
      value(
        `${BUMP}let u = filter(map(x => [bump(x), x], [1, 6, 12]), p => p[1] > 0)[2, 1]\n(u, c)`
      )
    ).toBe('(7, 7)');
  });

  test('a pure filter is read as before', () => {
    expect(value(`filter([1, 2, 3, 4], x => x > 1)[1..2]`)).toBe('[2,3]');
    expect(value(`filter([1, 2, 3, 4], x => x > 1)[-1]`)).toBe('4');
    expect(value(`filter([1, 2, 3, 4], x => x > 1)[7]`)).toBe('NaN');
  });
});
