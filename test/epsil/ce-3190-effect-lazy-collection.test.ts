import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';
import { listingCountUpperBound } from '../../src/compute-engine/boxed-expression/listed-element';
import type { MathJsonExpression } from '../../src/math-json/types';
import { isFunction } from '../../src/compute-engine/boxed-expression/type-guards';
import type { Expression } from '../../src/compute-engine/global-types';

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
    ).toBe('True');
  });
});

describe('CE-3469: A FILTER OF A DICTIONARY WITH AN EFFECT', () => {
  const KEEP = `let c = 0
function keep(v: integer) scope -> boolean { c = c + 1; v > 3 }
`;
  const VIEW = 'filter({a: 1, b: 6}, e => keep(e[2]))';

  test('assigned to a variable: the witness', () => {
    expect(
      run(`let c = 0
function keep(v: integer) scope -> boolean { c = c + 1; v > 3 }
let u = filter({a: 1, b: 6}, e => keep(e[2]))
(length(u), length(u), c)`)
    ).toBe('(1, 1, 2)');
  });

  test('printed: the witness', () => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = {
      console: { log: (line) => void lines.push(line), readLine: () => '' },
    };
    expect(
      run(
        `let c = 0
function keep(v: integer) scope -> boolean { c = c + 1; v > 3 }
print(filter({a: 1, b: 6}, e => keep(e[2])))
c`,
        ce
      )
    ).toBe('2');
    expect(lines).toEqual(['{"b" -> 6}']);
  });

  test('the stored value is a dictionary', () => {
    expect(
      run(`${KEEP}let u: dictionary<integer> = ${VIEW}
u["y"] = 5
(u["b"], keys(u), u, c)`)
    ).toBe('(6, ["b","y"], {"b" -> 6, "y" -> 5}, 2)');
  });

  test('passed to a function', () => {
    expect(
      run(`${KEEP}function two(d) { (length(d), length(d), d["b"]) }
(two(${VIEW}), c)`)
    ).toBe('((1, 1, 6), 2)');
  });

  test.each([
    ['an element of a list', `[${VIEW}]`, 'u[1]'],
    ['a value of a dictionary', `{q: ${VIEW}}`, 'u.q'],
    ['a join', `join(${VIEW}, {b: 9})`, 'u'],
  ])('%s, assigned and passed to a function', (_, value, read) => {
    expect(
      run(`${KEEP}let u = ${value}
(length(${read}), length(${read}), c)`)
    ).toBe('(1, 1, 2)');
    expect(
      run(`${KEEP}function two(u) { (length(${read}), length(${read})) }
(two(${value}), c)`)
    ).toBe('((1, 1), 2)');
  });

  test('an element of a map has its own effects', () => {
    expect(
      run(`${KEEP}function two(u) { (length(u[1]), length(u[1])) }
(two(map(k => ${VIEW}, 1..2)), c)`)
    ).toBe('((1, 1), 4)');
  });

  test('a predicate with no answer keeps the filter, and runs once', () => {
    expect(
      run(`let c = 0
let u = filter({a: 1, b: 6}, e => { c = c + 1; q > 3 })
c`)
    ).toBe('2');
  });

  test('a filter with no effect stays lazy', () => {
    const ce = new ComputeEngine();
    run('let u = filter({a: 1, b: 6}, e => e[2] > 3)', ce);
    const u = ce.box('u').evaluate();
    expect(u.isLazyCollection).toBe(true);
    expect(u.operator).toBe('Filter');
  });

  test('the asynchronous route', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      `${KEEP}function two(d) { (length(d), length(d)) }
let u = ${VIEW}
(length(u), two(${VIEW}), c)`
    );
    expect(value.toString()).toBe('(1, (1, 1), 4)');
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
    ).toBe('False');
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
    ).toBe('False');
  });

  test('the asynchronous route', async () => {
    const result = await executeEpsilAsync(
      new ComputeEngine(),
      `${BUMP}let t = [[bump(i) for i in 1..2] for j in 1..2]
function two(xs) { (listFrom(xs), listFrom(xs)) }
(t, two(map(bump, 1..2)), c)`
    );
    expect(result.value.toString()).toBe('([[1,2],[3,4]], ([5,6], [5,6]), 6)');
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
    ).toBe('True');
    const ce = new ComputeEngine();
    const value = executeEpsil(
      ce,
      '[x for x in [random() for i in 1..3]]'
    ).value;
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

// Each question about a view (its finiteness, its count, its elements)
// evaluates the operands of the view, so a source such as `1..f() + 1` is
// evaluated once, before the first question.
describe('CE-4135: A SOURCE WITH AN OPERAND THAT HAS AN EFFECT', () => {
  const COUNTER = `let c = 0
function f() scope { c = c + 1; c }
`;

  test('the witness', () => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = {
      console: { log: (line) => void lines.push(line), readLine: () => '' },
    } as typeof ce.effects;
    const result = executeEpsil(
      ce,
      `let c = 0
function f() scope { c = c + 1; c }
let q = [i for i in 1..f() + 1]
print(q)
print(c)`
    );
    expect(result.diagnostics).toEqual([]);
    expect(lines).toEqual(['[1,2]', '1']);
  });

  test.each([
    ['listFrom([i for i in 1..f() + 1])', '[1,2]', 1],
    ['sum([i for i in 1..f() + 1])', '3', 1],
    ['[i for i in 1..f() + 1 if i > 1]', '[2]', 1],
    ['[(i, j) for i in 1..f() + 1, j in 1..i]', '[(1, 1),(2, 1),(2, 2)]', 1],
    ['[i for i in take(5..9, f())]', '[5]', 1],
    ['[i for i in map(x => x, 1..f() + 1)]', '[1,2]', 1],
    ['take([i for i in f()..oo], 2)', '[1,2]', 1],
    ['[x for x in filter(1..f() + 3, x => x > 1)]', '[2,3,4]', 1],
    ['[x for x in map(x => x^2, 1..f() + 1)]', '[1,4]', 1],
    ['[f for f in 1..f() + 1]', '[1,2]', 1],
    [
      `[x for x in ${'map(y => y, '.repeat(10)}1..f() + 1${')'.repeat(10)}]`,
      '[1,2]',
      1,
    ],
    ['map(i => i, 1..f() + 1)', '[1,2]', 1],
    ['map((x, y) => x + y, 1..f() + 1, 1..f() + 1)', '[2,4]', 2],
    ['filter(1..f() + 1, i => i > 1)', '[2]', 1],
    ['reduce(1..f() + 1, (a, b) => a + b, 0)', '3', 1],
  ])('%s', async (source, value, calls) => {
    const program = `${COUNTER}(${source}, c)`;
    const expected = `(${value}, ${calls})`;
    expect(run(program)).toBe(expected);
    const result = await executeEpsilAsync(new ComputeEngine(), program);
    expect(result.value.toString()).toBe(expected);
  });

  test('two reads of a variable read one list', () => {
    expect(
      run(`${COUNTER}let q = [i for i in f()..oo]
(first(q), q[2], c)`)
    ).toBe('(1, 2, 1)');
  });

  test('a list of comprehensions evaluates the operand for each one', () => {
    expect(
      run(`${COUNTER}let q = [[j for j in 1..f()] for i in 1..2]
(q, c)`)
    ).toBe('([[1],[1,2]], 2)');
  });

  // Each level holds the level below it twice: a walk of each path reads the
  // operands of the lowest levels 2^12 times.
  test('a callback that names the index and shares its parts', () => {
    const ce = new ComputeEngine();
    let shared = ce.expr(['Add', 'x', 'y']);
    for (let i = 0; i < 12; i++) shared = ce.function('Max', [shared, shared]);
    const callback = ce.expr(['Function', ['If', 'True', 'x', shared], 'x']);
    const view = ce.expr([
      'Comprehension',
      'x',
      ['Element', 'x', ['Map', callback, ['Range', 1, 2]]],
    ]);
    const nodes = new Set<Expression>();
    let reads = 0;
    const watch = (x: Expression): void => {
      if (!isFunction(x) || nodes.has(x)) return;
      nodes.add(x);
      const ops = x.ops;
      ops.forEach(watch);
      Object.defineProperty(x, 'ops', {
        configurable: true,
        get: () => {
          reads += 1;
          return ops;
        },
      });
    };
    watch(view);
    expect(nodes.size).toBeLessThan(40);
    view.evaluate();
    expect(reads).toBeLessThan(nodes.size * 30);
  });

  test('a random bound: the count and the elements agree', () => {
    const ce = new ComputeEngine();
    const view = ce.expr([
      'Comprehension',
      'i',
      ['Element', 'i', ['Range', 1, ['Random', ['Range', 2, 900]]]],
    ]);
    const value = view.evaluate();
    const elements = [...value.each()];
    expect(elements.length).toBeGreaterThanOrEqual(2);
    expect(value.count).toBe(elements.length);
    expect(value.at(-1)?.re).toBe(elements.length);
  });

  test('a print of an unevaluated view does not evaluate the operand', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '() state -> integer',
      evaluate: () => ce.number(++calls),
    });
    const view = ce.expr([
      'Comprehension',
      'i',
      ['Element', 'i', ['Range', 1, ['Add', ['tick'], 1]]],
    ]);
    expect(view.toString()).toBe(
      'Comprehension(i, Element(i, Range(1, 1 + tick())))'
    );
    expect(calls).toBe(0);
    const value = view.evaluate();
    expect(value.count).toBe(2);
    expect([...value.each()].map((x) => x.re)).toEqual([1, 2]);
    expect(calls).toBe(1);
  });

  // The function of a view is applied for each element, not once.
  test('a source whose only effect is in its function stays lazy', () => {
    expect(
      run(`${BUMP}let q = take([x for x in map(bump, 1..oo)], 3)
(listFrom(q), c)`)
    ).toBe('([1,2,3], 3)');
  });
});

// A comprehension holds its domains as written, so the count of a domain such
// as `1..length(es)` is known only from its value. `replaceAll` with rules held
// in a variable has effects that are not known, so the comprehension is listed
// as one with an effect is.
describe('CE-3952: A COMPUTED DOMAIN', () => {
  function printed(source: string): string[] {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = {
      console: { log: (line) => void lines.push(line), readLine: () => '' },
    } as typeof ce.effects;
    const result = executeEpsil(ce, source);
    expect(result.diagnostics).toEqual([]);
    return lines;
  }

  test('the witness: rules held in a local variable', () => {
    expect(
      printed(`function substituteAll(es: list, v) {
  let rules = [Rule(x, v)]
  [replaceAll(evaluate(es[i]), rules) for i in 1..length(es)]
}
print(substituteAll([x^2, x + 1], 3))
function substituteAll2(es: list, v) {
  [replaceAll(evaluate(es[i]), [Rule(x, v)]) for i in 1..length(es)]
}
print(substituteAll2([x^2, x + 1], 3))`)
    ).toEqual(['[9,4]', '[9,4]']);
  });

  test('a domain that reads a local variable', () => {
    expect(
      printed(`function g(v) {
  let rules = [Rule(x, v)]
  let es = [x^2, x + 1]
  let n = length(es)
  [replaceAll(evaluate(es[i]), rules) for i in 1..n]
}
print(g(3))`)
    ).toEqual(['[9,4]']);
  });

  test('a guard, a second clause that reads the first index', () => {
    expect(
      printed(`function g(es: list, v) {
  let rules = [Rule(x, v)]
  [replaceAll(evaluate(es[i]), rules) for i in 1..length(es) if i > 1]
}
print(g([x^2, x + 1], 3))
function h(es: list, v) {
  let rules = [Rule(x, v)]
  [replaceAll(evaluate(es[i] + j), rules) for i in 1..length(es), j in 1..i]
}
print(h([x^2, x + 1], 3))`)
    ).toEqual(['[4]', '[10,5,6]']);
  });

  test('each effect of the body happens once', () => {
    expect(
      printed(`${BUMP}function g(es) scope { [bump(i) for i in 1..length(es)] }
print(g([x, y]))
print(c)`)
    ).toEqual(['[1,2]', '2']);
  });

  test('an infinite computed domain stays lazy', () => {
    expect(
      printed(`${BUMP}function g(es) scope { [bump(i) for i in length(es)..oo] }
print(first([g([x, y])][1]))
print(c)`)
    ).toEqual(['1', '1']);
  });

  // `first` of a filter that rejects every element searches without end on an
  // engine with no iteration limit.
  test('a domain whose evaluation does not end has no known length', () => {
    const ce = new ComputeEngine();
    ce._liftDefaultIterationLimit();
    const search: MathJsonExpression = [
      'First',
      [
        'Filter',
        ['Range', 1, 'PositiveInfinity'],
        ['Function', ['Less', 'k', 0], 'k'],
      ],
    ];
    const domain = (last: MathJsonExpression): MathJsonExpression => [
      'Apply',
      ['Function', ['Range', 1, last], 'u'],
      1,
    ];
    const bound = (last: MathJsonExpression) =>
      listingCountUpperBound(
        ce.expr(['Comprehension', ['Random'], ['Element', 'i', domain(last)]])
      );
    expect(bound(3)).toBe(3);
    expect(bound(search)).toBeUndefined();
  });

  // The body changes what the function in the second domain reads, so the
  // number of elements is not known before the walk.
  test('a later domain that the body changes', () => {
    expect(
      printed(`let n = 1
function m() { n }
function up() scope { n = n + 1; n }
let q = [up() for i in 1..2, j in 1..m()]
print(q)
print(n)`)
    ).toEqual(['[2,3,4]', '4']);
  });
});

const COUNT = `let n = 0
function t(k) scope { n = n + 1
n }
`;

/** The value on the two routes, which must be the same. */
async function value(source: string): Promise<string> {
  const sync = run(COUNT + source);
  const later = await executeEpsilAsync(new ComputeEngine(), COUNT + source);
  expect(later.value.toString()).toBe(sync);
  return sync;
}

// A comparison reads its operands more than once: to find an absent cell, then
// to compare the cells, and for each pair of a chain.
describe('CE-4603: A COMPARISON OF A COLLECTION WITH AN EFFECT', () => {
  test.each([
    // The witnesses.
    ['[t(k) for k in 1..3] == [1, 2, 3]', '(True, 3)'],
    ['map(t, [1, 2, 3]) == [1, 2, 3]', '(True, 3)'],
    ['map(t, [1, 2, 3]) != [1, 2, 3]', '(False, 3)'],
    // The other operand, and an operand on each side.
    ['[1, 2, 3] == map(t, 1..3)', '(True, 3)'],
    ['map(t, 1..2) == map(k => t(k) - 2, 1..2)', '(True, 4)'],
    // Another list is evaluated before the elements that have the effect.
    ['map(t, 1..2) == [n + 1, n + 2]', '(True, 2)'],
    ['map(t, 1..3) < [n + 2, n + 2, n + 2]', '([True,False,False], 3)'],
    // A number is evaluated at its turn, after the list that is written before it
    // (CE-4719).
    ['map(t, 1..3) < n + 2', '([True,True,True], 3)'],
    ['map(t, 1..3) == n', '([False,False,True], 3)'],
    // Every element is computed, also when a length or a cell decides.
    ['map(t, 1..3) == [1, 2]', '(False, 3)'],
    ['map(t, 1..3) == [5, 2, 3]', '(False, 3)'],
    ['map(t, 1..2) == [missing, 2]', '(False, 2)'],
    // A chain, with operands whose type shows a list or not.
    ['[1, 2] == map(t, 1..2) == [1, 2]', '(True, 2)'],
    ['[1, 2] != map(t, 1..2) != [3, 3]', '(False, 2)'],
    [
      'do { let z: any = 1; z = () => map(t, 1..2); z() == [1, 2] == [1, 2] }',
      '(True, 2)',
    ],
    ['if map(t, 1..2) == [1, 2] { 1 } else { 0 }', '(1, 2)'],
    // The other comparisons.
    ['[1, 2] ≈ map(t, 1..2) ≈ [1, 2]', '(True, 2)'],
    ['[1, 2] ≉ map(t, 1..2)', '(False, 2)'],
    ['identicallyEqual(map(t, 1..2), [1, 2])', '(True, 2)'],
    ['map(t, 1..3) == 2', '([False,True,False], 3)'],
    ['N(map(k => t(k) / 3, 1..2) == [1/3, 2/3])', '(True, 2)'],
    // The cells beside a scalar are read by position.
    ['filter(1..3, k => t(k) > 1) == 2', '([True,False], 3)'],
    ['2 != filter(1..3, k => t(k) > 1)', '([False,True], 3)'],
    ['1 < filter(1..3, k => t(k) > 1) < 3', '([True,False], 3)'],
    ['filter(1..3, k => t(k) > 1) ≈ 2', '([True,False], 3)'],
    ['[t(k) for k in 1..3 if t(k) > 1] == 2', '([False,False], 5)'],
    ['takeWhile(1..3, k => t(k) < 3) == 2', '([False,True], 3)'],
    ['dropWhile(1..3, k => t(k) < 2) == 2', '([True,False], 2)'],
    ['if filter(1..3, k => t(k) > 1) == 2 { 1 } else { 0 }', '([1,0], 3)'],
    // Under `N`, an element near a tie keeps its exact value.
    ['N(map(k => t(k) - 1 + (25! - 1) / 24!, 1..1) < 25)', '([True], 1)'],
    // The other kinds of collection.
    ['filter(1..3, k => t(k) > 0) == [1, 2, 3]', '(True, 3)'],
    ['flatMap(1..3, k => [t(k)]) == [1, 2, 3]', '(True, 3)'],
    ['map(t, set(1, 2, 3)) == set(1, 2, 3)', '(True, 3)'],
    ['map(k => [t(k)], 1..2) == [[1], [2]]', '(True, 2)'],
    // An endless list is not read.
    ['map(t, 1..oo) == [1, 2, 3]', '(False, 0)'],
    // The comparison is not decided, and keeps the elements.
    ['map(t, 1..2) == [x, 2]', '([1,2] == [x,2], 2)'],
  ])('%s', async (expr, expected) => {
    expect(await value(`let b = ${expr}\n(b, n)`)).toBe(expected);
  });

  test('a generator that keeps its state in an object', async () => {
    expect(
      await value(`type G = object { s: integer }
function next(g: G) state { g.s = 2 * g.s + 1
g.s }
let g = G(s: 0)
let b = [next(g) for k in 1..4] == [1, 3, 7, 15]
(b, g.s)`)
    ).toBe('(True, 15)');
  });

  // The condition is not decided for `x`, so the length is not known.
  test('an element that a filter cannot decide leaves the comparison undecided', async () => {
    const result = await value(
      'filter([x, 1], k => do { t(k); k > 0 }) == [1]'
    );
    expect(result).toMatch(/^Filter\([^]* == \[1\]$/);
    // The condition is computed once for each element.
    for (const other of ['[1]', '2'])
      expect(
        await value(`filter([x, 1], k => do { t(k); k > 0 }) == ${other}\nn`)
      ).toBe('2');
  });

  test('a view that the host assigned', () => {
    const ce = new ComputeEngine();
    run(COUNT, ce);
    ce.assign('ys', ce.expr(['Map', 't', ['List', 1, 2, 3]]));
    const same = ce.expr(['Equal', 'ys', ['List', 1, 2, 3]]).evaluate();
    expect(same.toString()).toBe('True');
    expect(ce.expr('n').evaluate().toString()).toBe('3');
  });
});

// A view over the call of a function calls it again at each question about the
// view (its finiteness, its length) and at each read of an element.
describe('CE-4871: AN OPERAND THAT IS A VIEW OVER A CALL WITH AN EFFECT', () => {
  const CALLS = `${COUNT}let g = () => filter(1..3, k => t(k) > 1)
let h = () => do { n = n + 1
[1, 2] }
let c = 0
function f() scope { c = c + 1; c }
`;
  const M = 'map(x => x + 1, h())';

  /** The value of `expr`, and then the variable `counter`, on the two routes. */
  async function check(expr: string, expected: string, counter: string) {
    const ce = new ComputeEngine();
    const sync = run(CALLS + expr, ce);
    expect(`${sync} after ${ce.expr(counter).evaluate()}`).toBe(expected);
    const later = new ComputeEngine();
    const result = await executeEpsilAsync(later, CALLS + expr);
    expect(`${result.value} after ${later.expr(counter).evaluate()}`).toBe(
      expected
    );
  }

  // The programs of the issue, as written.
  test.each([
    ['map(x => x + 1, g()) + 1', '[4,5] after 3', 'n'],
    ['abs(map(x => x + 1, g()))', '[3,4] after 3', 'n'],
    ['map(x => x + 1, g()) == 3', '[True,False] after 3', 'n'],
    ['map(x => x + 1, h()) + 1', '[3,4] after 1', 'n'],
    ['sum(map(x => x + 1, g()))', '7 after 3', 'n'],
    ['(1..f() + 1) + 1', '[2,3] after 1', 'c'],
    ['[i for i in 1..f() + 1] + 1', '[2,3] after 1', 'c'],
    ['abs(1..f() + 1)', '[1,2] after 1', 'c'],
    ['N(3^(1..f() + 1))', '[3,9] after 1', 'c'],
    ['(1..f() + 1) == [1, 2]', 'True after 1', 'c'],
  ])('%s', check);

  test.each([
    [`-${M}`, '[-2,-3] after 1'],
    [`2 / ${M}`, '[1,2/3] after 1'],
    [`${M}^2`, '[4,9] after 1'],
    [`${M} + ${M}`, '[4,6] after 2'],
    [`${M} + [10, 20]`, '[12,23] after 1'],
    [`${M} + [1, 2, 3]`, 'Error("incompatible-dimensions", "2 vs 3") after 1'],
    [`1 < ${M} < 3`, '[True,False] after 1'],
    [`${M} == ${M}`, 'True after 2'],
    [`not ${M} == 3`, '[True,False] after 1'],
    [`(1, 2) * ${M}`, '[(2, 4),(3, 6)] after 1'],
    [`pointList(${M}, 1)`, '[(2, 1),(3, 1)] after 1'],
    [`${M} + y`, '[y + 2,y + 3] after 1'],
    // The callback has an effect too.
    ['map(t, h()) + 1', '[3,4] after 3'],
    // The operands are read in their order.
    [`n + ${M}`, '[2,3] after 1'],
    [`[n, n] + ${M}`, '[2,3] after 1'],
    [`map(k => k + n, [1, 2]) + ${M}`, '[3,5] after 1'],
    // A later operand writes a variable that a callback reads.
    ['map(k => k + n, h()) / t(0)', '[1,3/2] after 2'],
    ['map(k => k + n, h()) + map(x => x, h())', '[3,5] after 2'],
    ['map(x => x, g()) / t(0)', '[1/2,3/4] after 4'],
    [
      'map(k => k + n, h()) / (if [t(0) > 0, true] { [1, 1] })',
      '[2,3] after 2',
    ],
    // Under `N`, the elements stay exact until the result.
    [`N(${M} / 3)`, '[0.666666666666666666667,1] after 1'],
    ['N(floor(map(x => 3 * (x / 3), h())))', '[1,2] after 1'],
    [`N(2^${M})`, '[4,8] after 1'],
    [`N(exp(map(x => 0 * x, h())))`, '[1,1] after 1'],
    [`N(${M}^map(x => x, h()))`, '[2,9] after 2'],
    // A value that is not a list.
    [
      'do { let v = () => do { n = n + 1; 5 }; abs(map(x => x + 1, v())) }',
      'Error(ErrorCode("incompatible-type", "collection", "5"), 5) after 1',
    ],
  ])('%s', (expr, expected) => check(expr, expected, 'n'));

  test('an error names its operand once', async () => {
    const source = `${CALLS}let v = () => do { n = n + 1; 5 }
true and map(x => x > 1, v())`;
    const sync = executeEpsil(new ComputeEngine(), source).value;
    const later = await executeEpsilAsync(new ComputeEngine(), source);
    for (const value of [sync, later.value]) {
      const text = JSON.stringify(value.json);
      expect(text.match(/"'?And'?"/g)).toHaveLength(1);
    }
  });

  test('an operand that the operator skips is not read', async () => {
    const skipped = ['If', 'True', ['Range', 1, ['f']]];
    const expr = ['Coalesce', 1, skipped] as MathJsonExpression;
    for (const isAsync of [false, true]) {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('f', {
        signature: '() -> integer',
        pure: false,
        evaluate: () => ce.number((calls += 1)),
      });
      const x = ce.expr(expr);
      const value = isAsync ? await x.evaluateAsync() : x.evaluate();
      expect([value.toString(), calls]).toEqual(['1', 0]);
    }
  });

  // The evaluation of the view changes nothing, and must not start again.
  test('a source with no value', async () => {
    const ce = new ComputeEngine();
    ce.declare('u', { signature: '() -> list<number>', pure: false });
    const inc = ['Function', ['Add', 'x', 1], 'x'];
    const sum = ce.expr(['Add', ['Map', inc, ['u']], 1] as MathJsonExpression);
    const held = 'Map((_) => _ + 1, Map((x) => x + 1, u()))';
    expect(sum.evaluate().toString()).toBe(held);
    expect((await sum.evaluateAsync()).toString()).toBe(held);
  });

  test('a source that only the asynchronous route evaluates', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('u', {
      signature: '() -> list<number>',
      pure: false,
      evaluateAsync: async () => {
        calls += 1;
        return ce.expr(['List', 1, 2]);
      },
    });
    const inc = ['Function', ['Add', 'x', 1], 'x'];
    const sum = ce.expr(['Add', ['Map', inc, ['u']], 1] as MathJsonExpression);
    expect((await sum.evaluateAsync()).toString()).toBe('[3,4]');
    expect(calls).toBe(1);
  });
});

// An element-wise application reads the length of its operands, then their
// elements. Each read of a `filter` calls its function again.
describe('CE-4819: AN ELEMENT-WISE APPLICATION OVER A FILTER WITH AN EFFECT', () => {
  const F = 'filter(1..3, k => t(k) > 1)';
  const U = 'filter([x, 1], k => do { t(k); k > 0 })';

  // The programs of the issue, as written, then the counter.
  test.each([
    [`abs(${F})`, '[2,3]'],
    [`-${F}`, '[-2,-3]'],
    [`sin(${F})`, '[sin(2),sin(3)]'],
    [`${F} + 1`, '[3,4]'],
  ])('%s', async (expr, expected) => {
    const ce = new ComputeEngine();
    expect(run(COUNT + expr, ce)).toBe(expected);
    expect(ce.expr('n').evaluate().toString()).toBe('3');
    const later = new ComputeEngine();
    const result = await executeEpsilAsync(later, COUNT + expr);
    expect(result.value.toString()).toBe(expected);
    expect(later.expr('n').evaluate().toString()).toBe('3');
  });

  // The condition is not decided for `x`, so the length is not known.
  test.each([
    [`${U} + [5, 6]`, /^Map\([^]*, \[5,6\]\)$/],
    [`${U} * [5, 6]`, /^Map\([^]*, \[5,6\]\)$/],
    // The other filter is listed.
    [`${F} + ${U}`, /^Map\([^]*, \[2,3\], Filter\(/],
    [`if map(k => k > 0, ${U}) { 1 } else { 2 }`, /^If\(Map\(/],
  ])('not decided: %s', async (expr, expected) => {
    expect(await value(expr)).toMatch(expected);
  });

  test('a later condition that is not decided is computed once', async () => {
    const mask = 'filter([true, x > 0], k => t(k) > 0)';
    const source = `if [false, false] { 1 } else if ${mask} { 2 } else { 3 }\nn`;
    expect(await value(source)).toBe('2');
  });

  test.each([
    [`2 * ${F}`, '([4,6], 3)'],
    [`${F} / 2`, '([1,3/2], 3)'],
    [`${F}^2`, '([4,9], 3)'],
    [`${F} + [10, 20]`, '([12,23], 3)'],
    [`${F} + [1, 2, 3]`, '(Error("incompatible-dimensions", "2 vs 3"), 3)'],
    [`-(${F} + 1)`, '([-3,-4], 3)'],
    // Under `N`.
    [`N(${F} / 3)`, '([0.666666666666666666667,1], 3)'],
    [`N(floor(${F} + 1/2))`, '([2,3], 3)'],
    // No element, and an element that the condition does not decide.
    ['abs(filter(1..3, k => t(k) > 5))', '([], 3)'],
    ['abs(filter([x, 1], k => do { t(k); k > 0 }))', '([1], 2)'],
    // The other operands are evaluated before the filter.
    [`${F} + n`, '([2,3], 3)'],
    [`[n + 1, n + 2] + ${F}`, '([3,5], 3)'],
    [`[n + 1, n + 2]^${F}`, '([1,8], 3)'],
    // The elements of a map are computed in step with the others.
    ['map(t, [1, 2]) + map(t, [1, 2])', '([3,7], 4)'],
    [`${F} + map(t, [1, 2])`, '([6,8], 5)'],
    // The other collections whose length is read by a walk.
    ['takeWhile(1..3, k => t(k) < 3) + 1', '([2,3], 3)'],
    ['abs(dropWhile(1..3, k => t(k) < 2))', '([2,3], 2)'],
    ['dedup(map(k => floor(t(k) / 2), 1..4)) + 1', '([1,2,3], 4)'],
    ['[t(k) for k in 1..3 if t(k) > 1] + 1', '([4,6], 5)'],
    [`abs(map(x => x + 1, ${F}))`, '([3,4], 3)'],
    [`abs(reverse(${F}))`, '([3,2], 3)'],
    [`join(${F}, [9]) + 1`, '([3,4,10], 3)'],
    // The filter is the value of a call.
    [`do { let g = () => ${F}; g() + 1 }`, '([3,4], 3)'],
    [`do { let g = () => ${F}; 2 * g() }`, '([4,6], 3)'],
    [`do { let g = () => ${F}; abs(g()) }`, '([2,3], 3)'],
    // Points.
    [`(1, 2) * ${F}`, '([(2, 4),(3, 6)], 3)'],
    [`(1, 2) / ${F}`, '([(1/2, 1),(1/3, 2/3)], 3)'],
    [`pointList(${F}, 1)`, '([(2, 1),(3, 1)], 3)'],
    // A parameter that maps.
    [
      `do { function g(q: broadcastable<number>) { q + 1 }; g(${F}) }`,
      '([3,4], 3)',
    ],
    [`((q: broadcastable<number>) => q + 1)(${F})`, '([3,4], 3)'],
    // A list of conditions, and a list that it selects from.
    [`if map(k => k > 2, ${F}) { 1 } else { 2 }`, '([2,1], 3)'],
    [`if map(k => k > 2, ${F}) { 1 }`, '([NaN,1], 3)'],
    [`if [true, false] { ${F} } else { 0 }`, '([2,0], 3)'],
  ])('%s', async (expr, expected) => {
    expect(await value(`let r = ${expr}\n(r, n)`)).toBe(expected);
  });

  test('a filter that the host assigned', () => {
    const ce = new ComputeEngine();
    run(COUNT, ce);
    const keep = ['Function', ['Greater', ['t', 'k'], 1], 'k'];
    ce.assign(
      'ys',
      ce.expr(['Filter', ['Range', 1, 3], keep] as MathJsonExpression)
    );
    expect(ce.expr(['Add', 'ys', 1]).evaluate().toString()).toBe('[3,4]');
    expect(ce.expr('n').evaluate().toString()).toBe('3');
  });
});

// An operator that reads the count of its operand, then its elements, calls the
// condition of a `filter` again, and gave elements that the condition refused.
describe('CE-4873: AN OPERATOR THAT READS A FILTER WITH AN EFFECT', () => {
  const F = 'filter(1..3, k => t(k) > 1)';

  // The programs of the issue, as written, then the counter.
  test.each([
    [`sort(${F})`, '[2,3]'],
    [`unique(${F})`, '[2,3]'],
    [`chunk(${F}, 1)`, '[[2,3]]'],
    [`tally(${F})`, '([2,3], [1,1])'],
    [`ordering(${F})`, '[1,2]'],
    [`groupBy(${F}, k => k)`, '{"2" -> [2], "3" -> [3]}'],
    [`chunkBy(${F}, k => k)`, '[[2],[3]]'],
    [`norm(${F})`, 'sqrt(13)'],
    [`last(${F})`, '3'],
  ])('%s', async (expr, expected) => {
    const ce = new ComputeEngine();
    expect(run(COUNT + expr, ce)).toBe(expected);
    expect(ce.expr('n').evaluate().toString()).toBe('3');
    const later = new ComputeEngine();
    const result = await executeEpsilAsync(later, COUNT + expr);
    expect(result.value.toString()).toBe(expected);
    expect(later.expr('n').evaluate().toString()).toBe('3');
  });

  test.each([
    // Two walks of 3 calls. The second one refuses no element.
    [`dot(${F}, ${F})`, '(Error("incompatible-dimensions", "2 vs 3"), 6)'],
    [`dot(${F}, [1, 1])`, '(5, 3)'],
    [`distance(${F}, [2, 3])`, '(0, 3)'],
    [`sort(${F}, k => -k)`, '([3,2], 3)'],
    [`sort(${F}, (a, b) => a > b)`, '([3,2], 3)'],
    [`unique(${F}, (a, b) => a == b)`, '([2,3], 3)'],
    [`counts(${F})`, '({"2" -> 1, "3" -> 1}, 3)'],
    [`position(${F}, k => k > 2)`, '([2], 3)'],
    [`partition(${F}, k => k > 2)`, '([[3],[2]], 3)'],
    [`startsWith(${F}, [2])`, '(True, 3)'],
    [`endsWith(${F}, [3])`, '(True, 3)'],
    [`containsSequence(${F}, [2, 3])`, '(True, 3)'],
    [`listFrom(rangeOf(${F}, [3]))`, '([2], 3)'],
    [`count(${F}, 1)`, '(0, 3)'],
    [`reshape(${F}, (2, 1))`, '([[2],[3]], 3)'],
    [`shape(filter([[1, 2], [3, 4]], k => t(k) > 1))`, '((1, 2), 2)'],
    [`PointX(filter([(1, 2), (3, 4)], p => t(p) > 1))`, '([3], 2)'],
    [`PointZ(filter([(1, 2, 3), (4, 5, 6)], p => t(p) > 1))`, '([6], 2)'],
    [`PointZ(${F})`, '(NaN, 3)'],
    [`contains(${F}, 3)`, '(True, 3)'],
    [`contains(${F}, 1)`, '(False, 3)'],
    ['contains(filter(setFrom([1, 2, 3]), k => t(k) > 1), 3)', '(True, 3)'],
    [`3 in ${F}`, '(True, 3)'],
    [`3 not in ${F}`, '(False, 3)'],
    ['3 in filter(setFrom([1, 2, 3]), k => t(k) > 1)', '(True, 3)'],
    // The value that is searched has no value, and the list has no element.
    ['count(filter(1..3, k => t(k) > 3), if c { 2 })', '(0, 3)'],
    // The walk stops at the element that is read.
    [`PointX(${F})`, '(2, 2)'],
    [`first(${F})`, '(2, 2)'],
    [`first(${F}, 7)`, '(2, 2)'],
    [`second(${F})`, '(3, 3)'],
    [`third(${F})`, '(NaN, 3)'],
    [`last(${F}, 7)`, '(3, 3)'],
    // No element.
    ['sort(filter(1..3, k => t(k) > 3))', '([], 3)'],
    ['norm(filter(1..3, k => t(k) > 3))', '(0, 3)'],
    ['first(filter(1..3, k => t(k) > 3))', '(NaN, 3)'],
    ['last(filter(1..3, k => t(k) > 3), 7)', '(7, 3)'],
    // The other collections whose length is read by a walk.
    ['sort(takeWhile(1..3, k => t(k) < 3))', '([1,2], 3)'],
    [`last(map(k => 10 * k, ${F}))`, '(30, 3)'],
    // Under `N`.
    [
      'N(norm(filter([1/3, 2/3], k => t(k) > 1)))',
      '(0.666666666666666666667, 2)',
    ],
    ['N(sort(filter([1/2, 3/2], k => t(k) > 1)))', '([1.5], 2)'],
  ])('%s', async (expr, expected) => {
    expect(await value(`let r = ${expr}\n(r, n)`)).toBe(expected);
  });

  // An element is drawn from the elements that were counted.
  test.each(['1..3', 'setFrom([1, 2, 3])'])(
    'a random element of a filter of %s',
    (source) => {
      for (let seed = 1; seed <= 8; seed++)
        expect(
          run(`${COUNT}let r = withRandomSeed(${seed}, random(filter(${source}, k => t(k) > 2)))
(r, n)`)
        ).toBe('(3, 3)');
    }
  );

  test('a list longer than `maxCollectionSize`', () => {
    const program = (expr: string) => {
      const ce = new ComputeEngine();
      ce.maxCollectionSize = 10;
      return run(`${COUNT}let r = ${expr}\n(r, n)`, ce);
    };
    const long = 'filter(1..40, k => t(k) > 1)';
    expect(program(`last(${long})`)).toBe('(40, 40)');
    expect(program(`shape(${long})`)).toBe('((39), 40)');
    expect(program(`length(sort(${long}))`)).toBe('(39, 40)');
  });

  test('the elements of a filter, in a random order', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const drawn = (expr: string) =>
        run(`${COUNT}let r = withRandomSeed(${seed}, ${expr})\n(sort(r), n)`);
      expect(drawn(`randomShuffle(${F})`)).toBe('([2,3], 3)');
      expect(drawn(`randomSample(${F}, 2)`)).toBe('([2,3], 3)');
    }
  });

  test('an element after a condition that is not decided', () => {
    const U = 'filter([1, x], k => do { t(k); k > 0 })';
    expect(run(`${COUNT}first(${U})`)).toBe('1');
    expect(run(`${COUNT}contains(${U}, 1)`)).toBe('True');
    expect(run(`${COUNT}1 in ${U}`)).toBe('True');
    // The condition accepts 1 at its first call only: it is not called again.
    const once = 'filter([1, x], k => k + t(k) < 3)';
    for (const test of [`contains(${once}, 1)`, `1 in ${once}`])
      expect(run(`${COUNT}let r = ${test}\n(r, n)`)).toBe('(True, 2)');
    // No element of the walk is 7, and `x` could be.
    const ce = new ComputeEngine();
    expect(run(`${COUNT}contains(${once}, 7)`, ce)).toMatch(/^Contains\(/);
    expect(ce.expr('n').evaluate().toString()).toBe('2');
  });

  test('a membership that a value of `x` can change is not decided', () => {
    // `x` could be 1 or 2, also after the test is evaluated.
    const kept = 'filter(setFrom([1, 2, 3]), k => do { t(k); k < 3 })';
    expect(run(`${COUNT}contains(${kept}, x)`)).toMatch(/^Contains\(/);
    expect(run(`${COUNT}contains(${kept}, 2)`)).toBe('True');
    // When `x` is positive, the first element is `x` and not 1.
    const first = 'take(filter([x, 1], k => do { t(k); k > 0 }), 1)';
    expect(run(`${COUNT}contains(${first}, 1)`)).toMatch(/^Contains\(/);
    expect(run(`${COUNT}1 in ${first}`)).not.toMatch(/^(True|False)$/);
    expect(run(`${COUNT}1 not in ${first}`)).not.toMatch(/^(True|False)$/);
  });

  // An exact number and the nearest machine number are two values.
  test('a partial walk is searched as the list is', () => {
    const ce = new ComputeEngine();
    ce.precision = 50;
    const elements = 'filter([14/15, x], k => do { t(k); k > 0 })';
    expect(
      run(`${COUNT}contains(${elements}, 0.93333333333333335)`, ce)
    ).toMatch(/^Contains\(/);
    expect(run(`contains(${elements}, 14/15)`, ce)).toBe('True');
  });

  // The condition is not decided for an element: the operator stays
  // unevaluated, as over a filter with no effect.
  test.each([
    ['sort(U)'],
    ['unique(U)'],
    ['chunk(U, 1)'],
    ['tally(U)'],
    ['ordering(U)'],
    ['groupBy(U, k => k)'],
    ['norm(U)'],
    ['last(U)'],
    ['first(U)'],
    ['dot(U, [1, 1])'],
    ['shape(U)'],
    ['random(U)'],
  ])('not decided: %s', async (expr) => {
    const operator = (p: string) => executeEpsil(new ComputeEngine(), p).value;
    const impure = operator(
      COUNT + expr.replace('U', 'filter([x, 1], k => do { t(k); k > 0 })')
    );
    const pure = operator(expr.replace('U', 'filter([x, 1], k => k > 0)'));
    expect(impure.operator).toBe(pure.operator);
    expect(isFunction(impure) && impure.op1.operator).toBe('Filter');
  });

  test('a filter that the host assigned', () => {
    const ce = new ComputeEngine();
    run(COUNT, ce);
    const keep = ['Function', ['Greater', ['t', 'k'], 1], 'k'];
    ce.assign(
      'ys',
      ce.expr(['Filter', ['Range', 1, 3], keep] as MathJsonExpression)
    );
    expect(ce.expr(['Sort', 'ys']).evaluate().toString()).toBe('[2,3]');
    expect(ce.expr('n').evaluate().toString()).toBe('3');
  });

  test.each([
    // A set of points
    [['Set', ['Tuple', 1, 2], ['Tuple', 3, 4], ['Tuple', 5, 6]], '[3,5]', 3],
    // A list with no point: the read stops at the first accepted element
    [['List', "'a'", "'b'", "'c'", "'d'"], '"b"', 2],
  ] as [MathJsonExpression, string, number][])(
    'PointX of a filter of %j',
    (source, value, calls) => {
      const ce = new ComputeEngine();
      run(COUNT, ce);
      const keep = ['Function', ['Greater', ['t', 'k'], 1], 'k'];
      const e = ce.expr([
        'PointX',
        ['Filter', source, keep],
      ] as MathJsonExpression);
      expect(e.evaluate().toString()).toBe(value);
      expect(ce.expr('n').evaluate().valueOf()).toBe(calls);
    }
  );

  test.each([
    'reverse(1..3)',
    'linspace(1, 3, 3)',
    'filter(1..3, k => t(k) > 0)',
  ])('a symbol with no value in a filter of %s is not decided', (source) => {
    const e = executeEpsil(
      new ComputeEngine(),
      `${COUNT}contains(filter(${source}, k => t(k) > 0), x)`
    ).value;
    expect(e.operator).toBe('Contains');
  });

  test('a symbol that holds a string is not in a filter of a range', () => {
    const ce = new ComputeEngine();
    ce.declare('w', 'string');
    expect(run(`${COUNT}contains(filter(1..3, k => t(k) > 0), w)`, ce)).toBe(
      'False'
    );
  });

  test('a symbol with no value in a filter of a range is not decided', () => {
    const ce = new ComputeEngine();
    const e = executeEpsil(
      ce,
      `${COUNT}contains(filter(1..3, k => do { t(k); k > 1 }), x)`
    ).value;
    expect(e.operator).toBe('Contains');
    ce.assign('x', 2);
    expect(e.evaluate().toString()).toBe('True');
  });

  test('a view with no known length does not run the condition early', () => {
    const ce = new ComputeEngine();
    run(COUNT, ce);
    ce.declare('m', 'integer');
    const keep = ['Function', ['Greater', ['t', 'k'], 0], 'k'];
    const e = ce.expr([
      'Multiply',
      ['List', ['List', 1, 2], ['List', 3, 4]],
      ['Take', ['Filter', ['List', 1, 2], keep], 'm'],
    ] as MathJsonExpression);
    const early = e.evaluate();
    expect(ce.expr('n').evaluate().valueOf()).toBe(0);
    ce.assign('m', 2);
    expect(early.evaluate().toString()).toBe('[5,11]');
  });
});

// A view over a `filter`, a set operator, `N` and an operator with no answer
// also read the condition again for the count, the emptiness and the elements.
describe('CE-5365: A VIEW OR A SET OPERATOR OVER A FILTER WITH AN EFFECT', () => {
  const F = 'filter(1..3, k => t(k) > 1)';
  const G = 'filter(1..3, k => t(k) > 9)';
  const P = 'filter(1..3, k => k > 1)';
  const S = 'filter(setFrom([1, 2, 3]), k => t(k) > 1)';

  // The witnesses of the issue, as written.
  test.each([
    [`flatMap(${F}, k => [k, k])`, '([2,2,3,3], 3)'],
    [`permutations(${F})`, '([[2,3],[3,2]], 3)'],
    [`union(${F}, [9])`, '(Set(2, 3, 9), 3)'],
    [`intersection(${F}, ${F})`, '(Set(2, 3), 6)'],
    [`N(${F})`, '([2,3], 3)'],
    [`intersection(${F}, [2, 3, 4])`, '(Set(2, 3), 3)'],
    [`deleteAt(${G}, 1)`, '(DeleteAt([], 1), 3)'],
    [`replaceAt(${G}, 1, 9)`, '(ReplaceAt([], 1, 9), 3)'],
    [`combinations(${F}, 1)`, '([[2],[3]], 3)'],
    [`PlusMinus(${F}, 1)`, '([[1,2],[3,4]], 3)'],
    // The same calls over a condition with no effect.
    [`flatMap(${P}, k => [k, k])`, '([2,2,3,3], 0)'],
    [`permutations(${P})`, '([[2,3],[3,2]], 0)'],
    [`union(${P}, [9])`, '(Set(2, 3, 9), 0)'],
    [`intersection(${P}, ${P})`, '(Set(2, 3), 0)'],
    [`N(${P})`, '([2,3], 0)'],
    [`PlusMinus(${P}, 1)`, '([[1,2],[3,4]], 0)'],
  ])('%s', async (expr, expected) => {
    expect(await value(`let r = ${expr}\n(r, n)`)).toBe(expected);
  });

  test.each([
    // `N` of a view of the filter, and at a given precision
    [`N(map(k => k / 2, ${F}))`, '([1,1.5], 3)'],
    [`N(take(${F}, 1))`, '([2], 2)'],
    ['N(takeWhile(1..3, k => t(k) < 3))', '([1,2], 3)'],
    ['N(dropWhile(1..3, k => t(k) < 2))', '([2,3], 2)'],
    [
      'N(filter([1/3, 2/3, 4/3], k => t(k) > 1), 30)',
      '([0.666666666666666666666666666667,1.33333333333333333333333333333], 3)',
    ],
    // A view of `flatMap`, `permutations` and `cycle`
    [`length(flatMap(${F}, k => [k, k]))`, '(4, 3)'],
    [`reverse(flatMap(${F}, k => [k, k]))`, '([3,3,2,2], 3)'],
    [`first(permutations(${F}))`, '([2,3], 3)'],
    [`permutations(${S})`, '([[2,3],[3,2]], 3)'],
    [`first(cycle(${F}))`, '(2, 3)'],
    [`cycle(${F})[4]`, '(3, 3)'],
    // No element
    [`flatMap(${G}, k => [k, k])`, '([], 3)'],
    [`permutations(${G})`, '([[]], 3)'],
    [`cycle(${G})`, '([], 3)'],
    [`union(${G}, [9])`, '(Set(9), 3)'],
    [`N(${G})`, '([], 3)'],
    // The other set operators and relations
    [`SetMinus(${S}, 2)`, '(Set(3), 3)'],
    [`SymmetricDifference(${S}, setFrom([2, 7]))`, '(Set(3, 7), 3)'],
    [`SubsetEqual(${F}, [2, 3])`, '(True, 3)'],
    [`SupersetEqual(${F}, [2, 3])`, '(True, 3)'],
    [`NotSubset(${F}, [2, 3, 4])`, '(False, 3)'],
    [`NotSuperset([1, 2, 3], ${F})`, '(False, 3)'],
    [`NotSupersetEqual(${F}, [2, 3])`, '(False, 3)'],
    // A position that the list does not have
    [`insert(${F}, 9, 1)`, '(Insert([2,3], 9, 1), 3)'],
    [`deleteAt(${F}, 7)`, '(DeleteAt([2,3], 7), 3)'],
    [`replaceAt(${F}, 7, 1)`, '(ReplaceAt([2,3], 7, 1), 3)'],
    // A string
    ['permutations(filter("abc", k => t(k) > 1))', '(["bc","cb"], 3)'],
    ['StringFrom(filter([64, 65, 66], k => t(k) > 1))', '("AB", 3)'],
    ['StringFrom(filter([-1, -2, -3], k => t(k) > 1))', '("[-2,-3]", 3)'],
    // The second position does not exist.
    [
      'replaceAt(filter([[1, 2], [3, 4]], k => t(k) > 1), 1, 5, 9)',
      '(ReplaceAt([[3,4]], 1, 5, 9), 2)',
    ],
  ])('%s', async (expr, expected) => {
    expect(await value(`let r = ${expr}\n(r, n)`)).toBe(expected);
  });

  test.each([
    ['PointX(D)', '(["b","c"], 3)'],
    ['PointY(D)', '([2,3], 3)'],
  ])('a filtered dictionary: %s', async (expr, expected) => {
    const program = expr.replace('D', 'filter(d, e => t(e) > 1)');
    expect(
      await value(`let d = {a: 1, b: 2, c: 3}\nlet r = ${program}\n(r, n)`)
    ).toBe(expected);
  });

  test('a list longer than `maxCollectionSize`', () => {
    const program = (expr: string) => {
      const ce = new ComputeEngine();
      ce.maxCollectionSize = 10;
      return run(`${COUNT}let r = ${expr}\n(r, n)`, ce);
    };
    const long = 'filter(1..12, k => t(k) > 1)';
    const runs = '[[2],[3],[4],[5],[6],[7],[8],[9],[10],[11],[12]]';
    expect(program(`chunkBy(${long}, k => k)`)).toBe(`(${runs}, 12)`);
    expect(program(`length(chunkBy(${long}, k => k))`)).toBe('(11, 12)');
    expect(
      program('length(chunkBy(filter(1..40, k => t(k) > 1), k => k))')
    ).toBe('(39, 40)');
    expect(program(`permutations(${long}, 1)`)).toBe(`(${runs}, 12)`);
    expect(program(`N(${long})`)).toBe('([2,3,4,5,6,7,8,9,10,11,12], 12)');
    expect(program(`cycle(${long})[3]`)).toBe('(4, 12)');
    expect(program(`take(cycle(${long}), 3)`)).toBe('([2,3,4], 12)');
    expect(program(`deleteAt(${long}, 2)`)).toBe(
      '([2,4,5,6,7,8,9,10,11,12], 12)'
    );
    expect(program(`insert(${long}, 1, 0)`)).toBe(
      '([0,2,3,4,5,6,7,8,9,10,11,12], 12)'
    );
    // The filter keeps two elements of a long list.
    expect(program('PlusMinus(filter(1..12, k => t(k) > 10), 1)')).toBe(
      '([[10,11],[12,13]], 12)'
    );
    const keys = [...'abcdefghijkl'].map((c, i) => `${c}: ${i + 1}`).join(', ');
    const kept = `filter({${keys}}, e => t(e) > 10)`;
    expect(program(`PointX(${kept})`)).toBe('(["k","l"], 12)');
    expect(program(`union(${kept}, [99])`)).toBe(
      '(Set(99, ("l", 12), ("k", 11)), 12)'
    );
  });

  // The condition is not decided for `x`: the answer has the form that it has
  // with no effect.
  test.each([
    'union(U, [9])',
    'intersection(U, [1, 2])',
    'SetMinus(setFrom([1, 2]), U)',
    'Subset(U, [1, 2])',
    'SubsetEqual([1], U)',
    'permutations(U)',
    'combinations(U, 1)',
    'flatMap(U, k => [k, k])',
    'cycle(U)',
    'N(U)',
  ])('not decided: %s', (expr) => {
    const form = (filter: string) =>
      executeEpsil(new ComputeEngine(), COUNT + expr.replace('U', filter)).value
        .operator;
    expect(form('filter([1, x, 3], k => do { t(k); k > 0 })')).toBe(
      form('filter([1, x, 3], k => k > 0)')
    );
  });

  // `N` and `PlusMinus` leave the element out.
  test('not decided: the values', () => {
    const U = 'filter([1, x, 3], k => do { t(k); k > 0 })';
    expect(run(`${COUNT}let r = N(${U})\n(r, n)`)).toBe('([1,3], 3)');
    expect(run(`${COUNT}PlusMinus(${U}, 1)`)).toBe('[[0,2],[2,4]]');
    expect(run(`${COUNT}SubsetEqual([1], ${U})`)).toBe('True');
    expect(
      run(`${COUNT}StringFrom(filter([65, x, 66], k => do { t(k); k > 0 }))`)
    ).toMatch(/^StringFrom\(/);
  });

  // As with a condition that has no effect
  test('a failed element beside a condition that is not decided', () => {
    const ce = new ComputeEngine();
    run(COUNT, ce);
    const keep = ['Block', ['t', 'k'], ['Greater', 'k', 0]];
    const filter = ['Filter', ['List', 1, 'x', 3], ['Function', keep, 'k']];
    ce.assign('u', ce.expr(filter as MathJsonExpression));
    for (const operator of ['Union', 'Intersection', 'SetMinus']) {
      const failed = ['List', 1, ['Error', "'boom'"]];
      const e = ce.expr([operator, failed, 'u'] as MathJsonExpression);
      expect(e.evaluate().operator).toBe('Error');
    }
  });

  // A `Zip` and a `Map` end with their shortest list.
  test.each([
    ['Zip', [], '[(2, 7),(3, 8)]', 4],
    ['Map', [['Function', ['Add', 'a', 'b'], 'a', 'b']], '[9,11]', 4],
  ] as [string, MathJsonExpression[], string, number][])(
    '%s of an infinite filter for a host',
    (operator, first, expected, calls) => {
      for (const last of ['PositiveInfinity', 30]) {
        const ce = new ComputeEngine();
        if (last === 30) ce.maxCollectionSize = 10;
        run(COUNT, ce);
        const keep = ['Function', ['Greater', ['t', 'k'], 1], 'k'];
        const e = ce.expr([
          operator,
          ...first,
          ['Filter', ['Range', 1, last], keep],
          ['List', 7, 8],
        ] as MathJsonExpression);
        expect(e.evaluate({ materialization: true }).toString()).toBe(expected);
        expect(ce.expr('n').evaluate().valueOf()).toBe(calls);
      }
    }
  );

  test('the lists of a `Zip` are read in step for a host', () => {
    const zip = (first: number, last: number) => {
      const ce = new ComputeEngine();
      run(COUNT, ce);
      const kept = (end: number, limit: number) => [
        'Filter',
        ['Range', 1, end],
        ['Function', ['Greater', ['t', 'k'], limit], 'k'],
      ];
      const e = ce.expr([
        'Zip',
        kept(3, first),
        kept(100, last),
      ] as MathJsonExpression);
      const value = e.evaluate({ materialization: true }).toString();
      return `${value}, ${ce.expr('n').evaluate()}`;
    };
    // The first list has no element: the second one is not read.
    expect(zip(9, 0)).toBe('[], 3');
    expect(zip(0, 0)).toBe('[(1, 1),(2, 2),(3, 3)], 6');
  });

  test('a comprehension over a filter for a host', () => {
    for (const materialization of [true, 5] as const) {
      const ce = new ComputeEngine();
      run(COUNT, ce);
      const keep = ['Function', ['Greater', ['t', 'k'], 1], 'k'];
      const e = ce.expr([
        'Comprehension',
        ['Multiply', 10, 'j'],
        ['Element', 'j', ['Filter', ['Range', 1, 3], keep]],
      ] as MathJsonExpression);
      expect(e.evaluate({ materialization }).toString()).toBe('[20,30]');
      expect(ce.expr('n').evaluate().valueOf()).toBe(3);
    }
  });

  test('a `Zip` awaits a list with an asynchronous function', async () => {
    const ce = new ComputeEngine();
    run(COUNT, ce);
    ce.declare('Later', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => ce.number(x.re * 10),
    });
    const keep = ['Function', ['Greater', ['t', 'k'], 1], 'k'];
    const e = ce.expr([
      'Zip',
      ['Filter', ['Range', 1, 3], keep],
      ['Map', ['Function', ['String', ['Later', 'y']], 'y'], ['List', 7, 8]],
    ] as MathJsonExpression);
    const value = await e.evaluateAsync({ materialization: true });
    expect(value.toString()).toMatch(/"70".*"80"/);
  });

  test('the last elements of a preview for a host', () => {
    const ce = new ComputeEngine();
    run(COUNT, ce);
    const keep = ['Function', ['Greater', ['t', 'k'], 1], 'k'];
    const e = ce.expr(['Filter', ['Range', 1, 5], keep] as MathJsonExpression);
    expect(e.evaluate({ materialization: [1, 1] }).toString()).toBe(
      '[2,...,5]'
    );
    expect(ce.expr('n').evaluate().valueOf()).toBe(5);
  });

  // The operands of `PlusMinus` that have a known length are read in step.
  test('`PlusMinus` of a `map` with an effect', () => {
    const ce = new ComputeEngine();
    run(COUNT, ce);
    const xs = ['Map', 't', ['List', 1, 2]];
    const e = ce.expr(['PlusMinus', xs, 1] as MathJsonExpression);
    expect(e.evaluate().toString()).toBe('[[0,1],[2,3]]');
    expect(ce.expr('n').evaluate().valueOf()).toBe(2);
  });

  // A host lists a view with `materialization`: every element, or a preview.
  test.each([
    ['FlatMap', [['Function', ['List', 'k', 'k'], 'k']], '[2,2,3,3]'],
    ['Permutations', [], '[[2,3],[3,2]]'],
    ['Zip', [['List', 7, 8]], '[(2, 7),(3, 8)]'],
    ['Differences', [], '[1]'],
    ['Scan', [['Function', ['Add', 'a', 'b'], 'a', 'b']], '[2,5]'],
    ['Cycle', [], '[2,3,2,3,2,...]'],
    ['Take', [2], '[2,3]'],
    ['Reverse', [], '[3,2]'],
    ['Join', [['List', 9]], '[2,3,9]'],
    ['Append', [9], '[2,3,9]'],
  ] as [string, MathJsonExpression[], string][])(
    'the elements of %s for a host',
    (operator, rest, expected) => {
      for (const materialization of [true, 5, [5, 5]] as const) {
        const ce = new ComputeEngine();
        run(COUNT, ce);
        const keep = ['Function', ['Greater', ['t', 'k'], 1], 'k'];
        const e = ce.expr([
          operator,
          ['Filter', ['Range', 1, 3], keep],
          ...rest,
        ] as MathJsonExpression);
        expect(e.evaluate({ materialization }).toString()).toBe(expected);
        expect(ce.expr('n').evaluate().valueOf()).toBe(3);
      }
    }
  );
});
