import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3485: the constructor of an object type and `arrayFrom` store each
// field and each cell as a store to a field or to a cell does
// (`assignedValue()`): a lazy collection that reads a variable keeps the
// value that the variable holds when the object or the array is made.
//

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3485: VALUES STORED BY A CONSTRUCTOR', () => {
  test('the witness: an endless filter in a field', () => {
    expect(
      value(`type T = object{f: any}
let k = 3
let o = T(f: filter(1..oo, c => c > k))
k = 5
first(o.f)`)
    ).toBe('4');
  });

  test('the witness: a filter of a source above maxCollectionSize', () => {
    expect(
      value(`type T = object{xs: list<integer>}
let k = 3
let o = T(xs: filter(1..20_000, c => c > k))
k = 5
first(o.xs)`)
    ).toBe('4');
  });

  test('the witness: an endless filter in a cell of arrayFrom', () => {
    expect(
      value(`let k = 3
let a = arrayFrom([filter(1..oo, c => c > k)], "any")
k = 5
first(a[1])`)
    ).toBe('4');
  });

  test('a finite filter in a field is listed, as by a field store', () => {
    const tail = `k = 5
o.f`;
    const expected = '[4,5,6,7,8,9,10]';
    expect(
      value(`type T = object{f: any}
let k = 3
let o = T(f: filter(1..10, c => c > k))
${tail}`)
    ).toBe(expected);
    expect(
      value(`type T = object{f: any}
let k = 3
let o = T(f: 0)
o.f = filter(1..10, c => c > k)
${tail}`)
    ).toBe(expected);
  });

  test('a lazy collection in a list in a field', () => {
    expect(
      value(`type T = object{f: any}
let k = 3
let o = T(f: [filter(1..oo, c => c > k)])
k = 5
first(o.f[1])`)
    ).toBe('4');
  });

  test('a field made in a function reads its parameter', () => {
    expect(
      value(`type T = object{f: any}
function mk(k: integer) -> T { T(f: filter(1..oo, c => c > k)) }
let o = mk(3)
first(o.f)`)
    ).toBe('4');
  });

  test('a callback with an effect runs once, when the field is made', () => {
    expect(
      value(`let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
type T = object{f: any}
let o = T(f: map(bump, [1, 2, 3]))
let u = o.f
let v = o.f
(u, v, c)`)
    ).toBe('([1,3,6], [1,3,6], 6)');
  });

  test('cells made from a lazy source and from Repeat', () => {
    expect(
      value(`let k = 3
let a = arrayFrom(map(i => filter(1..oo, c => c > k + i), [1, 2]), "any")
k = 10
(first(a[1]), first(a[2]))`)
    ).toBe('(5, 6)');
    expect(
      value(`let k = 3
let a = arrayFrom(Repeat(filter(1..oo, c => c > k), 2), "any")
k = 5
(first(a[1]), first(a[2]))`)
    ).toBe('(4, 4)');
  });
});
