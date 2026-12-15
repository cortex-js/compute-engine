import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { isTransitivelyPure } from '../../src/compute-engine/boxed-expression/transitive-purity';

//
// CE-3056: a finite lazy collection that is the value of a call and reads a
// local of that call.
//
// - An element of a comprehension that is itself a lazy collection (the
//   inner comprehension of `[[r * c for c in keep] for r in keep]`) keeps
//   the activation it was made in after the index values are put in it. It
//   lost it, and read `keep` where it was read: no value, or the caller's.
// - A function whose body declares a local (`let p = s`) is pure, as its
//   calls are: its writes stay in the call. A comprehension over a `Map` of
//   such a function was not known to be finite, and `max` of it stayed
//   unevaluated.
// - An assignment lists a finite lazy collection that reads a variable, also
//   when the variable is a local of the call that made the collection, which
//   the assignment does not see.
//

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3056: A NESTED COMPREHENSION RETURNED BY A CALL', () => {
  test('the witness', () => {
    expect(
      value(`function g() {
  let keep = [1, 2]
  [[r * c for c in keep] for r in keep]
}
g()`)
    ).toBe('[[1,2],[2,4]]');
  });

  test('a variable of the caller with the same name is not read', () => {
    expect(
      value(`function g() {
  let keep = [1, 2]
  [[r * c for c in keep] for r in keep]
}
let keep = [5]
g()`)
    ).toBe('[[1,2],[2,4]]');
  });

  test('three levels', () => {
    expect(
      value(`function g() {
  let keep = [1, 2]
  [[[r * c * d for d in keep] for c in keep] for r in keep]
}
g()`)
    ).toBe('[[[1,2],[2,4]],[[2,4],[4,8]]]');
  });

  test('an inner map', () => {
    expect(
      value(`function g() {
  let keep = [1, 2]
  [map(c => r * c, keep) for r in keep]
}
g()`)
    ).toBe('[[1,2],[2,4]]');
  });

  test('an infinite outer comprehension stays lazy', () => {
    expect(
      value(`function g() {
  let keep = [1, 2]
  [[r * c for c in keep] for r in 1..oo]
}
take(g(), 2)`)
    ).toBe('[[1,2],[2,4]]');
  });

  test('unchanged: at the top level, and over a parameter', () => {
    expect(
      value(`let keep = [1, 2]
[[r * c for c in keep] for r in keep]`)
    ).toBe('[[1,2],[2,4]]');
    expect(
      value(`function g(n) { [[r * c for c in 1..n] for r in 1..n] }
g(2)`)
    ).toBe('[[1,2],[2,4]]');
  });

  test('unchanged: a comprehension over a free symbol stays symbolic', () => {
    expect(value(`function g() { [c * x for c in zz] }\ng()`)).toBe(
      'Comprehension(c * x, Element(c, "zz"))'
    );
  });
});

describe('CE-3056: A FUNCTION WITH A LOCAL IS PURE', () => {
  test('the witness', () => {
    expect(
      value(`function mk(s) { let p = s; p }
max([e for e in map(mk, [1, 2])])`)
    ).toBe('2');
  });

  test('a function literal held by a variable, and inline', () => {
    expect(
      value(`let h = (s) => { let p = s; p }
max([e for e in map(h, [1, 2])])`)
    ).toBe('2');
    expect(
      value(`max([e for e in map((s) => { let p = s; p }, [1, 2])])`)
    ).toBe('2');
  });

  test('unchanged: without a local', () => {
    expect(
      value(`function mk(s) { s + 0 }
max([e for e in map(mk, [1, 2])])`)
    ).toBe('2');
  });

  test('a local does not hide another effect', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `function rnd(s) { let p = random(); p }
let g = 0
function bad(s) scope { g = s; s }
0`
    );
    expect(isTransitivelyPure(ce.box(['Map', 'rnd', ['List', 1, 2]]))).toBe(
      false
    );
    expect(isTransitivelyPure(ce.box(['Map', 'bad', ['List', 1, 2]]))).toBe(
      false
    );
  });
});

describe('CE-3056: AN ASSIGNMENT LISTS THE COLLECTION THAT A CALL RETURNS', () => {
  test('the witness', () => {
    expect(
      value(`function f(m) { filter(1..9, k => k > m) }
let r = f(3)
(head(r), r[1], r)`)
    ).toBe('("List", 4, [4,5,6,7,8,9])');
  });

  test('a map over a local', () => {
    expect(
      value(`function f() { let w = 2; map(k => k * w, [1, 2, 3]) }
let r = f()
(head(r), r)`)
    ).toBe('("List", [2,4,6])');
  });

  test('a list literal returned by the call', () => {
    expect(
      value(`function f(m) { [filter(1..9, k => k > m)] }
let r = f(7)
r`)
    ).toBe('[[8,9]]');
  });

  test('unchanged: a range stays a range', () => {
    expect(
      value(`function f(m) { 1..m }
let r = f(3)
(head(r), r)`)
    ).toBe('("Range", 1..3)');
  });

  test('unchanged: an infinite collection stays lazy', () => {
    expect(
      value(`function f(m) { filter(1..oo, k => k > m) }
let r = f(3)
(head(r), first(r))`)
    ).toBe('("Filter", 4)');
    expect(
      value(`function f(m) { map(k => k + m, 1..oo) }
let r = f(3)
(head(r), first(r))`)
    ).toBe('("Map", 4)');
  });

  test('unchanged: a collection that reads no variable stays lazy', () => {
    expect(
      value(`let r = map(k => k * 2, 1..4)
(head(r), r)`)
    ).toBe('("Map", [2,4,6,8])');
  });
});

describe('CE-3056: A DICTIONARY LITERAL IS A SNAPSHOT', () => {
  test('a finite lazy value is listed', () => {
    expect(value(`{a: [s^2 for s in 1..3]}`)).toBe('{"a" -> [1,4,9]}');
    expect(
      value(`function f(n: integer) { {a: [s^2 for s in 1..n]} }
f(3)`)
    ).toBe('{"a" -> [1,4,9]}');
  });

  test('a guarded comprehension over a local', () => {
    expect(
      value(`function f(n: integer) {
  let xs = 1..n
  {a: [[t for t in xs if t != s] for s in xs]}
}
let d = f(4)
d.a[2]`)
    ).toBe('[1,3,4]');
  });

  test('unchanged: a range stays a range, an infinite view stays lazy', () => {
    expect(
      value(`let k = 3
let d = {a: [s^2 for s in 1..k], b: 1..k, c: filter(1..oo, x => x > k)}
(d.a, d.b, first(d.c))`)
    ).toBe('([1,4,9], 1..3, 4)');
  });
});

describe('CE-3056: A COMPREHENSION WITH AN EFFECT RETURNED BY A CALL', () => {
  test('runs once, at the assignment', () => {
    expect(
      value(`type Cell = object{n: integer}
function run(xs: list) -> list {
  let c = Cell(n: 0)
  [do { c.n = c.n + 1; c.n } for _ in xs]
}
let ys = run([1, 2, 3])
(ys[3], ys[3], ys)`)
    ).toBe('(3, 3, [1,2,3])');
  });
});

describe('CE-3056: A BLOCK WHOSE WRITES STAY IN IT IS PURE', () => {
  test('a comprehension with a `do` block that declares a local', () => {
    expect(
      value(`function f(n: integer) { [do { let b = k; b * 2 } for k in 0..n] }
function g(state: list) { [state[k + 1] for k in 0..length(state) - 1] }
argMax(g(f(3)))`)
    ).toBe('4');
  });

  test('a block that writes its own local', () => {
    expect(
      value(`function f(n: integer) { [do { let b = k; b = b + 1; b } for k in 0..n] }
function g(state: list) { [state[k + 1] for k in 0..length(state) - 1] }
argMax(g(f(3)))`)
    ).toBe('4');
  });

  test('a write outside the block is still an impurity', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let n = 0\n0`);
    expect(
      isTransitivelyPure(
        ce.box(['Block', ['Declare', 'b', 'integer'], ['Assign', 'n', 1], 'b'])
      )
    ).toBe(false);
    // So is a write in a value of a dictionary.
    expect(
      isTransitivelyPure(
        ce.box([
          'List',
          ['Dictionary', ['Tuple', { str: 'a' }, ['Assign', 'n', 2]]],
        ])
      )
    ).toBe(false);
    // So is a call that writes outside, when its argument has a local.
    executeEpsil(ce, `function bump(x) scope { n = n + 1; n + x }\n0`);
    expect(
      isTransitivelyPure(
        ce.box(['bump', ['Block', ['Declare', 'b', 'integer', 1], 'b']])
      )
    ).toBe(false);
  });
});

describe('CE-3056: A COMPREHENSION DOMAIN THAT READS A LAZY PARAMETER', () => {
  test('`0..length(state) - 1` over a view made by another call', () => {
    expect(
      value(`po(state: list, f) = [(-1)^f(k) * state[k + 1] for k in 0..length(state) - 1]
function wrap(state: list) { [state[k + 1] for k in 0..length(state) - 1] }
function g(secret: integer) { wrap(po([1, 1], k => secret * k)) }
g(2)`)
    ).toBe('[1,1]');
  });
});

describe('CE-3056: A MATRIX THAT IS A COMPREHENSION OF ROWS', () => {
  test('conjugateTranspose and diagonal list it, as transpose does', () => {
    expect(
      value(`conjugateTranspose([[k + j * i for k in 0..1] for j in 0..1])`)
    ).toBe('[[0,-i],[1,(1 - i)]]');
    expect(value(`diagonal([[i, 2] for i in 1..2])`)).toBe('[1,2]');
    expect(value(`transpose([[k + j for k in 0..1] for j in 0..1])`)).toBe(
      '[[0,1],[1,2]]'
    );
  });
});
