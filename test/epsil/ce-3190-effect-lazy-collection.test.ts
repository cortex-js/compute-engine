import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';
import { listingCountUpperBound } from '../../src/compute-engine/boxed-expression/listed-element';
import type { MathJsonExpression } from '../../src/math-json/types';
import { isFunction } from '../../src/compute-engine/boxed-expression/type-guards';
import type { Expression } from '../../src/compute-engine/global-types';

// Dictionary keys, computed bounds and comprehension domains have their
// own invariants. The general value contract is in collection-values.test.ts.

function run(source: string, ce = new ComputeEngine()): string {
  return executeEpsil(ce, source).value.toString();
}

const BUMP = `let c = 0
function bump(x) scope { c = c + 1; c }
`;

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
