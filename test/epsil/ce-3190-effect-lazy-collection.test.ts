import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';

//
// CE-3190: a finite lazy collection that has an effect (its function
// assigns a variable outside itself, prints, draws a random number, or
// calls a function that does) is listed when it is assigned or passed to a
// function, so that the effect happens once, there, and not again at each
// read. A collection with no effect, and an infinite one, stay lazy.
//

function run(source: string, ce = new ComputeEngine()): string {
  return executeEpsil(ce, source).value.toString();
}

const BUMP = `let c = 0
function bump(x) scope { c = c + 1; c }
`;

describe('CE-3190: A LAZY COLLECTION WITH AN EFFECT', () => {
  test('passed to a function: the witness', () => {
    expect(
      run(`let c = 0
function bump() scope { c = c + 1; c }
function two(xs: list<integer>) { (listFrom(xs), listFrom(xs)) }
two([bump() for _ in 1..3])`)
    ).toBe('([1,2,3], [1,2,3])');
  });

  test('assigned to a variable: the witness', () => {
    expect(
      run(`${BUMP}let a = [bump(k) for k in 1..3]
let s1 = sum(a)
let s2 = sum(a)
(s1, s2, c)`)
    ).toBe('(6, 6, 3)');
  });

  test('a map, assigned', () => {
    expect(
      run(`${BUMP}let a = map(bump, 1..3)
(sum(a), sum(a), c)`)
    ).toBe('(6, 6, 3)');
  });

  test('a map, passed to a function', () => {
    expect(
      run(`${BUMP}function two(xs) { (listFrom(xs), listFrom(xs)) }
(two(map(bump, 1..3)), c)`)
    ).toBe('(([1,2,3], [1,2,3]), 3)');
  });

  test('a map, passed to a function held in a variable', () => {
    expect(
      run(`${BUMP}let two = (xs) => (listFrom(xs), listFrom(xs))
two(map(bump, 1..3))`)
    ).toBe('([1,2,3], [1,2,3])');
  });

  test('the value of a call, assigned', () => {
    expect(
      run(`${BUMP}function g() scope { [bump(k) for k in 1..3] }
let a = g()
(sum(a), sum(a), c)`)
    ).toBe('(6, 6, 3)');
  });

  test('a variable read by a closure', () => {
    expect(
      run(`${BUMP}let a = [bump(k) for k in 1..3]
let h = () => sum(a)
(h(), h(), c)`)
    ).toBe('(6, 6, 3)');
  });

  test('a printing body prints once, at the assignment', () => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = {
      console: { log: (line) => void lines.push(line), readLine: () => '' },
    };
    expect(
      run(
        `function shout(x) { print(x); x }
let a = [shout(k) for k in 1..3]
print("after")
(sum(a), sum(a))`,
        ce
      )
    ).toBe('(6, 6)');
    expect(lines).toEqual(['1', '2', '3', 'after']);
  });

  test('a printing body prints once, at the call', () => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = {
      console: { log: (line) => void lines.push(line), readLine: () => '' },
    };
    run(
      `function shout(x) { print(x); x }
function two(xs) { print("in"); (sum(xs), sum(xs)) }
two(map(shout, 1..2))`,
      ce
    );
    expect(lines).toEqual(['1', '2', 'in']);
  });

  test('a random body gives one list', () => {
    expect(
      run(`let a = [random() for k in 1..3]
sum(a) == sum(a)`)
    ).toBe('"True"');
  });
});

describe('CE-3190: A LAZY COLLECTION THAT STAYS LAZY', () => {
  test('a pure collection stays lazy when assigned', () => {
    const ce = new ComputeEngine();
    run(
      `function sq(k) { k * k }
let a = map(sq, 1..1000000000)
a[3]`,
      ce
    );
    const a = ce.box('a').evaluate();
    expect(a.isLazyCollection).toBe(true);
    expect(a.operator).toBe('Map');
  });

  test('a pure collection stays lazy when passed to a function', () => {
    const ce = new ComputeEngine();
    run(
      `function sq(k) { k * k }
function id(xs) { xs }
let a = id([sq(k) for k in 1..5])
a[2]`,
      ce
    );
    const a = ce.box('a').evaluate();
    expect(a.isLazyCollection).toBe(true);
    expect(a.operator).toBe('Comprehension');
  });

  test('an infinite collection with an effect is not listed when assigned', () => {
    expect(
      run(`${BUMP}let a = map(bump, 1..oo)
let c0 = c
(c0, first(a))`)
    ).toBe('(0, 1)');
  });

  test('an infinite collection with an effect is not listed at a call', () => {
    expect(
      run(`${BUMP}function firstOf(xs) { first(xs) }
(firstOf(map(bump, 1..oo)), c)`)
    ).toBe('(1, 1)');
  });
});

describe('CE-3190: A NESTED LAZY COLLECTION WITH AN EFFECT', () => {
  // The inner comprehension reads no index of the outer one, so its
  // evaluation gives the same node for each outer element. Each element is
  // a computation of its own: the number of calls is the number of cells.

  test('assigned', () => {
    expect(
      run(`${BUMP}let t = [[bump(i) for i in 1..2] for j in 1..2]
(t, c)`)
    ).toBe('([[1,2],[3,4]], 4)');
  });

  test('three levels', () => {
    expect(
      run(`${BUMP}let t = [[[bump(i) for i in 1..2] for j in 1..2] for k in 1..2]
(t, c)`)
    ).toBe('([[[1,2],[3,4]],[[5,6],[7,8]]], 8)');
  });

  test('passed to a function, not assigned', () => {
    expect(
      run(`${BUMP}function rows(xs) { (xs, xs, c) }
rows([[bump(i) for i in 1..2] for j in 1..2])`)
    ).toBe('([[1,2],[3,4]], [[1,2],[3,4]], 4)');
  });

  test('a map whose function gives the same comprehension for each element', () => {
    expect(
      run(`${BUMP}function same(x) scope { [bump(i) for i in 1..2] }
let t = map(same, 1..2)
(t, c)`)
    ).toBe('([[1,2],[3,4]], 4)');
  });

  test('a function that gives the same comprehension, called twice', () => {
    expect(
      run(`function r(x) { [random() for i in 1..2] }
let a = r(1)
let b = r(2)
a == b`)
    ).toBe('"False"');
  });

  test('in a tuple and in a record', () => {
    expect(
      run(`${BUMP}let t = [([bump(i) for i in 1..2], j) for j in 1..2]
(t, c)`)
    ).toBe('([([1,2], 1),([3,4], 2)], 4)');
    expect(
      run(`${BUMP}let t = [{v: [bump(i) for i in 1..2]} for j in 1..2]
(t, c)`)
    ).toBe('([{"v" -> [1,2]},{"v" -> [3,4]}], 4)');
  });

  test('a map in the body', () => {
    expect(
      run(`${BUMP}let t = [map(bump, 1..2) for j in 1..2]
(t, c)`)
    ).toBe('([[1,2],[3,4]], 4)');
  });

  test('the rows of a random body are drawn separately', () => {
    expect(
      run(`let t = [[random() for i in 1..2] for j in 1..2]
t[1] == t[2]`)
    ).toBe('"False"');
  });

  test('the asynchronous route', async () => {
    const result = await executeEpsilAsync(
      new ComputeEngine(),
      `${BUMP}let t = [[bump(i) for i in 1..2] for j in 1..2]
function two(xs) { (listFrom(xs), listFrom(xs)) }
(t, two(map(bump, 1..2)), c)`
    );
    expect(result.value.toString()).toBe(
      '([[1,2],[3,4]], ([5,6], [5,6]), 6)'
    );
  });
});

describe('CE-3190: A COMPREHENSION WHOSE DOMAIN HAS AN EFFECT', () => {
  // The finiteness of a lazy domain with an effect is read from its form,
  // with no user code run, so the comprehension is listed. The domain of the
  // first clause is computed once for each walk.

  test('assigned', () => {
    expect(
      run(`${BUMP}let t = [x for x in [bump(i) for i in 1..3]]
(t, t, c)`)
    ).toBe('([1,2,3], [1,2,3], 3)');
  });

  test('with a guard', () => {
    expect(
      run(`${BUMP}let t = [x for x in [bump(i) for i in 1..3] if x > 1]
(t, t, c)`)
    ).toBe('([2,3], [2,3], 3)');
    expect(
      run(`${BUMP}let t = [x for x in [bump(i) for i in 1..3] if x > 1]
(sum(t), c)`)
    ).toBe('(5, 3)');
  });

  test('a first clause, then a pure one', () => {
    expect(
      run(`${BUMP}let t = [x + y for x in [bump(i) for i in 1..2], y in 1..2]
(t, t, c)`)
    ).toBe('([2,3,3,4], [2,3,3,4], 2)');
  });

  test('a later clause is computed for each element of the clauses before it', () => {
    expect(
      run(`${BUMP}let t = [(x, y) for x in 1..2, y in [bump(i) for i in 1..2]]
(t, c)`)
    ).toBe('([(1, 1),(1, 2),(2, 3),(2, 4)], 4)');
  });

  test('a map domain', () => {
    expect(
      run(`${BUMP}let t = [x for x in map(bump, 1..3)]
(t, t, c)`)
    ).toBe('([1,2,3], [1,2,3], 3)');
  });

  test('a random domain, assigned and as the value of the program', () => {
    expect(
      run(`let t = [x for x in [random() for i in 1..3]]
t == t`)
    ).toBe('"True"');
    const ce = new ComputeEngine();
    const value = executeEpsil(ce, '[x for x in [random() for i in 1..3]]')
      .value;
    expect(value.operator).toBe('List');
    expect(value.nops).toBe(3);
  });

  test('an infinite domain stays lazy', () => {
    expect(
      run(`${BUMP}let t = [x for x in [bump(i) for i in 1..oo]]
(first(t), c)`)
    ).toBe('(1, 1)');
  });
});

describe('CE-3190: AN INLINE FUNCTION LITERAL', () => {
  test('applied to a map', () => {
    expect(
      run(`${BUMP}let r = ((xs) => (listFrom(xs), listFrom(xs)))(map(bump, 1..3))
(r, c)`)
    ).toBe('(([1,2,3], [1,2,3]), 3)');
  });

  test('a pipe, with |> and ~>', () => {
    expect(
      run(`${BUMP}let r = map(bump, 1..3) |> (xs => (sum(xs), sum(xs)))
(r, c)`)
    ).toBe('((6, 6), 3)');
    expect(
      run(`${BUMP}let r = map(bump, 1..3) ~> (xs => (sum(xs), sum(xs)))
(r, c)`)
    ).toBe('((6, 6), 3)');
  });

  test('two arguments', () => {
    expect(
      run(`${BUMP}let r = ((xs, ys) => (sum(xs), sum(xs), sum(ys), sum(ys)))(map(bump, 1..2), map(bump, 1..2))
(r, c)`)
    ).toBe('((3, 3, 7, 7), 4)');
  });

  test('in the function of a map: once for each call', () => {
    expect(
      run(`${BUMP}let t = map(k => (xs => (sum(xs), sum(xs)))([bump(i) for i in 1..2]), 1..2)
(t, c)`)
    ).toBe('([(3, 3),(7, 7)], 4)');
  });

  test('the asynchronous route', async () => {
    const result = await executeEpsilAsync(
      new ComputeEngine(),
      `${BUMP}let r = map(bump, 1..3) |> (xs => (sum(xs), sum(xs)))
(r, c)`
    );
    expect(result.value.toString()).toBe('((6, 6), 3)');
  });
});
