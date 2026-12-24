/**
 * What an assignment statement stores for a lazy collection (user decision
 * 2026-09-30).
 *
 * `Filter`, `Map`, `Scan`, `TakeWhile` and a comprehension are lazy, and the
 * evaluated value keeps by name each variable it reads. Stored as it was, the
 * value followed later assignments of those variables, and a variable
 * assigned a collection over itself was never evaluated. An assignment
 * statement (`Assign`, `Declare` with a value) now stores the list of the
 * elements when the collection is finite and reads a variable
 * (`assignedValue`, `library/core.ts`). The host function `ce.assign()` is
 * not changed.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';
import { CancellationError } from '../../../src/common/interruptible';
import {
  checkEpsil,
  executeEpsil,
  executeEpsilAsync,
  parseEpsil,
  resolveLibraryNames,
} from '../../../src/epsil';

function run(src: string): string {
  const result: any = executeEpsil(new ComputeEngine(), src);
  expect((result.diagnostics ?? []).map((d: any) => d.message)).toEqual([]);
  return String(result.value ?? result.result);
}

function compiled(src: string): unknown {
  const [program] = parseEpsil(src);
  const ce = new ComputeEngine();
  const result = compile(ce.box(resolveLibraryNames(program, src, ce)), {
    to: 'javascript',
  });
  if (!result.success) throw new Error(result.error);
  return result.run!({});
}

// CE-4555: the function is written in place, by a `function` statement when it
// is canonicalized, or by an assignment when it runs.
describe('a stored collection and a new definition of its function', () => {
  /** The value of the last program, each run on one engine. */
  function session(ce: ComputeEngine, ...programs: string[]): string {
    let last = '';
    for (const program of programs) {
      const { value, diagnostics } = executeEpsil(ce, program);
      expect(diagnostics).toEqual([]);
      last = String(value);
    }
    return last;
  }
  const F = 'function f(x: real) { x + 1 }\n';
  const F100 = 'function f(x: real) { x + 100 }\n';

  test('the witness', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'function f(x: real) { x + 1 }\nlet ys = [f(x) for x in 1..3]     // [2, 3, 4]'
    );
    const { value } = executeEpsil(
      ce,
      'function f(x: real) { x + 100 }\nys     // [101, 102, 103]; must be [2, 3, 4]'
    );
    expect(value.toString()).toBe('[2,3,4]');
  });

  test.each([
    ['a map', 'let ys = map(f, [1, 2])', 'ys', '[2,3]'],
    ['a filter', 'let ys = filter([1, 2, 3], x => f(x) > 3)', 'ys', '[3]'],
    ['a constant', 'const ys = map(f, [1, 2])', 'ys', '[2,3]'],
    ['a set', 'let ys = map(f, Set(1, 2))', 'ys', 'Set(2, 3)'],
    ['a tuple', 'let ys = (1, map(f, [1, 2]))', 'ys', '(1, [2,3])'],
    [
      'a map through another function',
      'function g(x: real) { f(x) }\nlet ys = map(g, [1, 2])',
      'ys',
      '[2,3]',
    ],
    [
      'a map through a function with two clauses',
      'function g(0) { 0 }\nfunction g(n: integer) { f(n) }\nlet ys = map(g, [0, 1])',
      'ys',
      '[0,2]',
    ],
    [
      'a map that a closure keeps',
      'function make(xs) { () => xs[1] }\nlet h = make(map(f, 1..3))',
      'h()',
      '2',
    ],
    ['a long map', 'let ys = map(f, 1..10^9)', 'ys[1]', '2'],
    ['an infinite map', 'let ys = map(f, 1..oo)', 'ys[1]', '2'],
  ])('%s keeps its elements', (_name, store, read, expected) => {
    expect(session(new ComputeEngine(), F + store, F100 + read)).toBe(expected);
    const assign = 'f = (x: real) => x + 100\n';
    expect(session(new ComputeEngine(), F + store, assign + read)).toBe(
      expected
    );
  });

  test.each([
    [
      'a new clause',
      'function f(n: integer) { n + 1 }\nlet ys = map(f, [0, 1])',
      'function f(0) { 100 }\nys',
      '[1,2]',
    ],
    [
      'one clause of two',
      'function f(0) { 1 }\nfunction f(n: integer) { n + 1 }\nlet ys = map(f, [0, 1])',
      'function f(0) { 100 }\nys',
      '[1,2]',
    ],
    [
      'a declaration of the type first',
      F + 'let ys = map(f, [1, 2])',
      'let f: (real) -> real\n' + F100 + 'ys',
      '[2,3]',
    ],
    [
      'a read before the new definition',
      F + 'let ys = map(f, [1, 2])',
      'let zs = ys\n' + F100 + '(ys, zs, f(1))',
      '([2,3], [2,3], 101)',
    ],
    [
      'a list declared again from itself',
      F + 'let ys = map(f, [1, 2])',
      'let ys = map(y => 10y, ys)\n' + F100 + 'ys',
      '[20,30]',
    ],
    [
      'a new function that reads the list',
      F + 'let ys = map(f, [1, 2])',
      'function f(x: real) { ys[1] + x }\n[f(1), ys[1]]',
      '[3,2]',
    ],
  ])('%s', (_name, before, after, expected) => {
    expect(session(new ComputeEngine(), before, after)).toBe(expected);
  });

  test('each list keeps the function of its program', () => {
    expect(
      session(
        new ComputeEngine(),
        F + 'let ys = map(f, [1, 2])',
        F100 + 'let zs = map(f, [1, 2])',
        'function f(x: real) { x + 1000 }\n(ys, zs, map(f, [1, 2]))'
      )
    ).toBe('([2,3], [101,102], [1001,1002])');
  });

  test('an assignment in the same program, or in a function', () => {
    const ys = 'let ys = map(f, [1, 2])\n';
    const assign = 'f = (x: real) => x + 100';
    expect(run(`${F}${ys}${assign}\n(ys, f(1))`)).toBe('([2,3], 101)');
    expect(
      run(`${F}${ys}function r() scope { ${assign} }\nr()\n(ys, f(1))`)
    ).toBe('([2,3], 101)');
    expect(
      run(`${F}function r() scope { ${ys} ${assign}; ys }\n(r(), f(1))`)
    ).toBe('([2,3], 101)');
  });

  const CLAUSES = 'function f(1) { 7 }\nfunction f(n: integer) { n + 1 }\n';
  const G = 'function g(x: real) { f(x) }\nlet ys = map(g, [1, 2])\n';
  const ASSIGN = 'f = (x: real) => x + 100';
  const C = 'let c = 1\nfunction f(x: real) { x + c }\n';
  test.each([
    [
      'an infinite map of a function with two clauses',
      CLAUSES + 'let ys = map(f, 1..oo)',
      'function f(1) { 100 }\nys[1]',
      '7',
    ],
    [
      'a long map of a function with two clauses',
      CLAUSES + 'let ys = map(f, 1..10^9)',
      'f = (n: integer) => n + 100\nys[2]',
      '3',
    ],
    [
      'a parameter with the name of the callback',
      `${F}${G}function r(g: real) scope { ${ASSIGN} }`,
      'r(0)\nys',
      '[2,3]',
    ],
    [
      'a list that the assigned value stores',
      `${F}let ys: any = 0\nfunction mk() scope { ys = map(f, [1, 2]); (x: real) => x + 100 }`,
      'f = mk()\nys',
      '[2,3]',
    ],
    [
      'an assignment to a tuple',
      F + 'let ys = map(f, [1, 2])\nlet zs: any = 0',
      '(f, zs) := ((x: real) => x + 100, map(f, [1, 2]))\n(ys, zs, f(1))',
      '([2,3], [2,3], 101)',
    ],
    [
      'a closure that the assigned value makes',
      F + 'function make(xs) { () => xs[1] }\nlet h: any = 0',
      '(f, h) := ((x: real) => x + 100, make(map(f, 1..3)))\n(h(), f(1))',
      '(2, 101)',
    ],
    [
      'a closure with a parameter that hides the callback',
      F +
        'function g(x: real) { f(x) }\nfunction make(xs, g: real) { () => xs[1] + g }\nlet h = make(map(g, 1..3), 0)',
      `${F100}(h(), f(1))`,
      '(2, 101)',
    ],
    [
      'a long function beside a short list',
      `function f(n: integer) { if n > 2 { while true { n } }; n + 1 }
let aa = map(x => f(x), 1..3)
let ys = map(x => f(x), [1, 2])`,
      'function f(n: integer) { n + 100 }\nys',
      '[2,3]',
    ],
    ['the name of the function', F, 'f = map(f, [1, 2])\nf', '[2,3]'],
    [
      'a variable of the function that is declared again',
      C + 'let ys = [f(x) for x in 1..2]',
      `let c = 10\n${F100}(ys, c, f(1))`,
      '([2,3], 10, 101)',
    ],
    [
      'the same, after a let of the function',
      C + 'let ys = map(f, [1, 2])',
      'let f = (x: real) => x + 100\nlet c = 10\n(ys, c)',
      '([2,3], 10)',
    ],
    [
      'a let of a function that a let made, through another function',
      'let f = (x: real) => x + 1\nfunction g(x) { f(x) }\nlet ys = map(g, [1, 2])',
      'let f = (x: real) => x + 100\n(ys, g(1))',
      '([2,3], 101)',
    ],
    [
      'a view of a dictionary',
      F + 'let d = {a: 1, b: 2}\nlet ys = filter(d, x => f(x[2]) > 2)',
      F100 + 'ys',
      '{"b" -> 2}',
    ],
  ])('%s', (_name, before, after, expected) => {
    expect(session(new ComputeEngine(), before, after)).toBe(expected);
  });

  test.each([
    ['a function statement', 'function f(n: integer) { n + 100 }\n'],
    ['an assignment', 'f = (n: integer) => n + 100\n'],
  ])('a function with two clauses, called before %s', (_name, again) => {
    const ce = new ComputeEngine();
    session(ce, CLAUSES + 'let ys = map(f, 1..oo)', '(f(2), ys[2])');
    expect(session(ce, again + '(ys[2], f(2), ys[1])')).toBe('(3, 102, 7)');
  });

  test.each([
    ['a function statement', 'function f(n: integer) { n + 1 }\n'],
    ['an assignment', 'f = (n: integer) => n + 1\n'],
  ])('%s replaces a function that has no end', (_name, repair) => {
    const loop = 'function f(n: integer) { while true { n } }\n';
    const ce = new ComputeEngine();
    expect(session(ce, loop + 'let ys = map(f, 1..3)', repair + 'f(1)')).toBe(
      '2'
    );
  });

  test('an asynchronous run', async () => {
    const ce = new ComputeEngine();
    await executeEpsilAsync(ce, F + 'let ys = [f(x) for x in 1..3]');
    const { value } = await executeEpsilAsync(ce, F100 + 'ys');
    expect(String(value)).toBe('[2,3,4]');
  });

  test('the callback runs only when its function changes', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '(real) -> real',
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    const f = 'function f(x: real) { tick(x) + 1 }\n';
    session(ce, f + 'let ys = map(f, 1..100)', 'function g(x) { x }');
    // A parameter or a loop variable is not the function that has its name,
    // also when that function calls the one that is replaced.
    session(
      ce,
      'function e(x) { 1 }\nfunction g(x) { e(x) }\nfunction h(g: real) { tick(g) }\nlet zs = map(h, 1..9)\nlet us = map(g => tick(g), 1..9)\nlet vs = [tick(g) for g in 1..9]',
      'function e(x) { 2 }',
      'function g(x) { 2 }'
    );
    checkEpsil(ce, F100);
    expect(calls).toBe(0);
    session(ce, F100);
    expect(calls).toBe(100);
    expect(session(ce, 'ys[1]')).toBe('2');
  });

  test('an element that reaches the recursion limit', () => {
    const deep =
      'function f(n: integer) { if n < 1 { 0 } else { f(n - 1) + 1 } }\n';
    expect(
      session(
        new ComputeEngine(),
        deep + 'let ys = map(f, [1, 100000])',
        'function f(n: integer) { n + 7 }\nf(1)'
      )
    ).toBe('8');
  });
});

describe('a variable assigned a lazy collection over itself', () => {
  test.each([
    ['filter', 'xs = filter(xs, c => c > 1)', '[2,3]'],
    ['map', 'xs = map(c => c + 1, xs)', '[2,3,4]'],
    ['scan', 'xs = scan(xs, (a, b) => a + b)', '[1,3,6]'],
    ['takeWhile', 'xs = takeWhile(xs, c => c < 3)', '[1,2]'],
    // This one overflowed the stack.
    ['a comprehension', 'xs = [c * 2 for c in xs]', '[2,4,6]'],
  ])('%s holds the list of the elements', (_label, statement, expected) => {
    expect(run(`let xs = [1, 2, 3]\n${statement}\nxs`)).toBe(expected);
  });

  test('a later read is a computation over a list', () => {
    expect(
      run('let xs = [1, 2, 3]\nxs = filter(xs, c => c > 1)\nlength(xs)')
    ).toBe('2');
    expect(
      run('let xs = [1, 2, 3]\nxs = filter(xs, c => c > 1)\nfirst(xs)')
    ).toBe('2');
  });

  test('in a function body, over a parameter', () => {
    expect(
      run(
        'function h(a: list) { let out = a\n out = filter(out, c => c > 1)\n length(out) }\nh([1, 2, 3])'
      )
    ).toBe('2');
  });

  // CE-1746: the outer `Map` is listed, and each of its elements is an inner
  // `Map` that reads `g`. Stored lazy, each row read the new `g`, itself.
  test('a nested map holds lists of lists', () => {
    const grid = `let n = 3
let g = map(i => map(j => Mod(i + j, 2), Range(1, n)), Range(1, n))`;
    expect(
      run(
        `${grid}\ng = map(i => map(j => 1 - g[i][j], Range(1, n)), Range(1, n))\ng`
      )
    ).toBe('[[1,0,1],[0,1,0],[1,0,1]]');
    expect(
      run(
        `${grid}\ncount(g: list, i: integer, j: integer) = g[i][j]\nlet tick = (t: real) => do { g = map(i => map(j => count(g, i, j) * 0.5, Range(1, n)), Range(1, n)) }\ntick(16)\ntick(16)\ng`
      )
    ).toBe('[[0,0.25,0],[0.25,0,0.25],[0,0.25,0]]');
  });

  test('a nested map over another variable does not follow it', () => {
    expect(
      run(
        'let xs = [1, 2]\nlet ys = map(i => map(j => xs[i] + j, [1, 2]), [1, 2])\nxs = [7, 8]\nys'
      )
    ).toBe('[[2,3],[3,4]]');
  });

  test('an inferred number list rebuilt in a loop compiles', () => {
    // A list local rebuilt whole (CE-1481): the compiled value is the
    // interpreter's.
    for (const src of [
      'let xs = [1, 2, 3, 4, 5, 6]\nfor k in [1, 2, 3] { xs = filter(xs, c => c > k) }\nxs',
      'let xs = [1.5, 2, 3, 4.5, 5, 6]\nfor k in [1, 2, 3] { xs = filter(xs, c => c > k) }\nxs',
      'let xs = [1, 2, 3, 4, 5, 6]\nfor k in [1, 2, 3, 4, 5, 6, 7] { xs = filter(xs, c => c > k) }\nxs',
    ])
      expect(JSON.stringify(compiled(src))).toBe(run(src));
  });
});

describe('a variable assigned a lazy collection over another variable', () => {
  test.each([
    ['filter', 'filter(xs, c => c > 1)', '[2,3]'],
    ['map', 'map(c => c + 1, xs)', '[2,3,4]'],
    ['a comprehension', '[c * 2 for c in xs]', '[2,4,6]'],
  ])('%s does not follow a later assignment', (_label, rhs, expected) => {
    expect(
      run(`let xs = [1, 2, 3]\nlet ys = ${rhs}\nxs = [7, 8]\nlistFrom(ys)`)
    ).toBe(expected);
  });

  test('a destructuring declaration stores each leaf in the same way', () => {
    expect(
      run(
        'let xs = [1, 2, 3]\nlet (ys, n) = (filter(xs, c => c > 1), 5)\nxs = [7, 8]\nlistFrom(ys)'
      )
    ).toBe('[2,3]');
  });

  // Epsil has no bare destructuring `=`; the operator form is reachable
  // from MathJSON.
  test('a destructuring assignment stores each leaf in the same way', () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2, 3]));
    ce.box([
      'Assign',
      ['Tuple', 'ys', 'n'],
      ['Tuple', ['Filter', 'xs', ['Function', ['Greater', 'c', 1], 'c']], 5],
    ]).evaluate();
    ce.assign('xs', ce.box(['List', 7, 8]));
    expect(ce.box(['ListFrom', 'ys']).evaluate().toString()).toBe('[2,3]');
  });

  test('a declaration with a type, and a constant', () => {
    expect(
      run(
        'let xs = [1, 2, 3]\nlet ys: list<number> = filter(xs, c => c > 1)\nxs = [7, 8]\nlistFrom(ys)'
      )
    ).toBe('[2,3]');
    expect(
      run(
        'let xs = [1, 2, 3]\nconst ys = filter(xs, c => c > 1)\nxs = [7, 8]\nlistFrom(ys)'
      )
    ).toBe('[2,3]');
  });

  test('a filter over a set stores a set', () => {
    const ce = new ComputeEngine();
    ce.assign('S', ce.box(['Set', 1, 2, 3]));
    ce.box([
      'Assign',
      'T',
      ['Filter', 'S', ['Function', ['Greater', 'c', 1], 'c']],
    ]).evaluate();
    ce.assign('S', ce.box(['Set', 9]));
    expect(ce.box('T').evaluate().operator).toBe('Set');
    expect(ce.box(['Length', 'T']).evaluate().toString()).toBe('2');
  });
});

// A lazy collection inside a list literal is stored in the same way. With
// `h` assigned again after the statement, the list read `h` by name and gave
// `[10,20]`, while the compiled code and the list written with calls
// (`[[h(1), h(2)]]`) give `[2,3]`.
describe('a lazy collection inside a list literal', () => {
  test.each([
    [
      'at the top level',
      'let h = (k) => k + 1\nlet r = [map(h, [1, 2])]\nh = (k) => k * 10\nr[1]',
    ],
    [
      'in a block',
      'let r = do { let h = (k) => k + 1; let r = [map(h, [1, 2])]; h = (k) => k * 10; r }\nr[1]',
    ],
    [
      'eagerly built',
      'let h = (k) => k + 1\nlet r = [[h(1), h(2)]]\nh = (k) => k * 10\nr[1]',
    ],
  ])('%s uses the function at the statement', (_label, src) => {
    expect(run(src)).toBe('[2,3]');
    // The reassigned `h` is a function value stored in a local, which
    // compiled code does not compile (`docs/COMPILATION-MODEL.md`,
    // "Function values").
    expect(() => compiled(src)).toThrow(/Could not compile/);
  });
});

describe('what stays lazy', () => {
  test('a collection that is not known to be finite', () => {
    const ce = new ComputeEngine();
    ce.assign('k', 3);
    ce.box([
      'Assign',
      'evens',
      [
        'Filter',
        ['Range', 1, 'PositiveInfinity'],
        ['Function', ['Greater', 'c', 'k'], 'c'],
      ],
    ]).evaluate();
    const held = ce.box('evens').evaluate();
    expect(held.operator).toBe('Filter');
    expect(ce.box(['First', 'evens']).evaluate().toString()).toBe('4');
    // The callback holds the value that `k` had at the assignment.
    ce.assign('k', 10);
    expect(ce.box(['First', 'evens']).evaluate().toString()).toBe('4');
  });

  test('a lazy collection that reads no variable', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Assign',
      'r',
      ['Map', ['Function', ['Multiply', 'c', 2], 'c'], ['Range', 1, 1000000]],
    ]).evaluate();
    expect(ce.box('r').evaluate().operator).toBe('Map');
    expect(ce.box(['At', 'r', 10]).evaluate().toString()).toBe('20');
  });

  // A filter over a dictionary is a dictionary: listing it would store a
  // list of key-value pairs, which a keyed read does not understand.
  test('a lazy collection that is neither a list nor a set', () => {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    const source = [
      'Dictionary',
      ['KeyValuePair', { str: 'a' }, 1],
      ['KeyValuePair', { str: 'b' }, 5],
    ];
    const filtered = [
      'Filter',
      source,
      ['Function', ['Greater', ['Second', 'c'], 'k'], 'c'],
    ];
    const before = ce.box(filtered as any).evaluate();
    ce.box(['Assign', 'z', filtered] as any).evaluate();
    const held = ce.box('z').evaluate();
    expect(held.operator).toBe(before.operator);
    expect(held.operator).not.toBe('List');
    // The callback holds the value that `k` had at the assignment.
    ce.assign('k', 10);
    expect(ce.box(['Length', 'z']).evaluate().toString()).toBe('1');
  });

  test('a very large collection stays lazy, and is not a live view', () => {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    ce.box([
      'Assign',
      'big',
      ['Map', ['Function', ['Multiply', 'c', 'k'], 'c'], ['Range', 1, 300000]],
    ]).evaluate();
    expect(ce.box('big').evaluate().operator).toBe('Map');
    ce.assign('k', 10);
    expect(ce.box(['At', 'big', 300000]).evaluate().toString()).toBe('600000');
  });

  // A host that defines one name from another wants the live view.
  test('the host function ce.assign() stores the value it is given', () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2, 3]));
    ce.assign(
      'ys',
      ce
        .box(['Filter', 'xs', ['Function', ['Greater', 'c', 1], 'c']])
        .evaluate()
    );
    ce.assign('xs', ce.box(['List', 7, 8]));
    expect(ce.box(['ListFrom', 'ys']).evaluate().toString()).toBe('[7,8]');
  });
});

// A lazy collection that an assignment does not list holds the values that its
// variables have at the assignment: those of its operands
// (`withOperandValues`, `library/core.ts`) and those that its callback reads
// (`viewOverSavedValues`, `function-utils.ts`) (CE-3184).
describe('a lazy collection that stays lazy holds the values of its variables', () => {
  test.each([
    [
      'a call that returns a dictionary in a map body',
      'function f(n) { {a:n} }; let rows = map(n => f(n), 1..4); rows[1].a',
      '1',
    ],
    [
      'a filter over an infinite range',
      'let k = 3\nlet big = filter(1..oo, c => c > k)\nlet a = first(big)\nk = 10\n[a, first(big)]',
      '[4,4]',
    ],
    [
      'a filter over a set held by a local typed collection<any>',
      'let k = 1\nlet s: collection<any> = set(1, 2, 3)\nlet z = filter(s, c => c > k)\nlet a = length(z)\nk = 2\n[a, length(z)]',
      '[2,2]',
    ],
    [
      'a local of a block',
      'do { let k = 3; let big = filter(1..oo, c => c > k); k = 10; first(big) }',
      '4',
    ],
    [
      'a parameter that the function body assigns later',
      'function h(k) { let big = filter(1..oo, c => c > k)\n k = 10\n first(big) }\nh(3)',
      '4',
    ],
    // The source operand is the collection that `xs` held before the
    // statement.
    [
      'a variable assigned a filter over itself',
      'let k = 3\nlet xs = 1..oo\nxs = filter(xs, c => c > k)\nk = 10\nfirst(xs)',
      '4',
    ],
    [
      'a variable that holds the source view',
      'let k = 3\nlet v = filter(1..oo, c => c > k)\nlet w = map(c => c * k, v)\nk = 10\nfirst(w)',
      '12',
    ],
    [
      'a variable called in the callback',
      'let k = 3\nlet g = (c) => c > k\nlet big = filter(1..oo, c => g(c))\ng = (c) => c > 100\nfirst(big)',
      '4',
    ],
  ])('%s', (_label, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // The parameter `c` of the callback and the index `j` of a comprehension
  // are bound in the collection: a variable with the same name is not read.
  test('a name bound in the collection is not the variable', () => {
    expect(
      run(
        'let c = 50\nlet k = 3\nlet big = filter(1..oo, c => c > k)\nk = 10\nc = 0\nfirst(big)'
      )
    ).toBe('4');
    expect(
      run(
        'let k = 3\nlet j = 100\nlet big = filter(1..oo, c => c > sum([j for j in 1..k]))\nk = 10\nj = 0\nfirst(big)'
      )
    ).toBe('7');
  });

  // A callback that assigns a variable writes the variable itself.
  test('a collection that writes a variable keeps it', () => {
    const ce = new ComputeEngine();
    ce.assign('n', 0);
    ce.box([
      'Assign',
      'big',
      [
        'Map',
        [
          'Function',
          ['Block', ['Assign', 'n', ['Add', 'n', 1]], ['Add', 'c', 'n']],
          'c',
        ],
        ['Range', 1, 'PositiveInfinity'],
      ],
    ]).evaluate();
    expect(ce.box('big').evaluate().has('n')).toBe(true);
  });

  // A collection with an effect is not changed: its callback reads `k` when
  // an element is computed.
  test('a collection that writes one variable and reads another', () => {
    expect(
      run(
        'let n = 0\nlet k = 3\nlet big = map(c => do { n = n + 1; c + k }, 1..oo)\nk = 100\nfirst(big)'
      )
    ).toBe('101');
  });

  // So is a collection whose callback is a closure with an effect: a write by
  // another closure of the same call is read.
  test('a closure with an effect reads a variable that another closure writes', () => {
    expect(
      run(
        'let t = 0\nfunction mk() { let n = 1; let g = x => { t = t + 1; x + n }; let bump = () => { n = 10; n }; (g, bump) }\nlet p = mk()\nlet g = p[1]\nlet bump = p[2]\nlet r = map(g, 1..oo)\nbump()\nr[1]'
      )
    ).toBe('11');
  });

  // `m` is saved, and `z`, which has no value then, is still read in the
  // activation of the call.
  test('a closure with one variable that has no value', () => {
    expect(
      run(
        'function mk(m) { let z: integer; let v = map(x => x * m + (if x > 100 { z } else { 0 }), 1..oo); m = 50; z = 7; v }\nlet r = mk(3)\n[r[2], r[101]]'
      )
    ).toBe('[6,310]');
  });

  // `bump` writes `n`, and the callback reads `n` after the call.
  test('a collection that writes a variable through a call keeps it', () => {
    expect(
      run(
        'let n = 0\nfunction bump() scope -> integer { n = n + 1; n }\nlet big = map(c => do { bump(); n }, 1..oo)\nfirst(big)'
      )
    ).toBe('1');
  });

  // The callback operand `f` is a variable: the collection holds the
  // function value that `f` holds at the statement.
  test('a function value whose parameter has the name of the variable', () => {
    expect(
      run(
        'let f = (f) => f + 1\nlet big = map(f, 1..oo)\nf = (x) => 100\nfirst(big)'
      )
    ).toBe('2');
  });
});

// A lazy collection that a dictionary or a set holds is stored as one that a
// list holds is (CE-3425).
describe('a lazy collection in a dictionary or a set', () => {
  test.each([
    [
      'the value of a key, and the same collection in a list',
      'let k = 3\nlet d = {a: filter(1..oo, c => c > k)}\nlet l = [filter(1..oo, c => c > k)]\nk = 5\n(first(d.a), first(l[1]))',
      '(4, 4)',
    ],
    [
      'a map',
      'let k = 3\nlet d = {a: map(c => c + k, 1..oo)}\nk = 5\nfirst(d.a)',
      '4',
    ],
    [
      'a source longer than the materialization cap',
      'let k = 3\nlet d = {a: map(c => c + k, 1..20_000)}\nk = 5\n(d.a[2], length(d.a))',
      '(5, 20000)',
    ],
    [
      'a list in a dictionary in a dictionary',
      'let k = 3\nlet d = {a: {b: [filter(1..oo, c => c > k)]}}\nk = 5\nfirst(d.a.b[1])',
      '4',
    ],
    [
      'a dictionary in a list',
      'let k = 3\nlet l = [{b: filter(1..oo, c => c > k)}]\nk = 5\nfirst(l[1].b)',
      '4',
    ],
    [
      'the write of an entry',
      'let k = 3\nlet d: dictionary<any> = {a: 1}\nd["b"] = filter(1..oo, c => c > k)\nk = 5\n(d["a"], first(d["b"]))',
      '(1, 4)',
    ],
    [
      'a field of an object',
      'type T = object{f: any}\nlet k = 3\nlet o = T(f: 1)\no.f = {a: filter(1..oo, c => c > k)}\nk = 5\nfirst(o.f.a)',
      '4',
    ],
    [
      'a local that the function assigns later',
      'function f() { let m = 3; let d = {a: filter(1..oo, c => c > m)}; m = 9; d }\nfirst(f().a)',
      '4',
    ],
    [
      'an element of a set',
      'let k = 3\nlet s = set(filter(1..oo, c => c > k))\nk = 5\n[first(x) for x in s]',
      '[4]',
    ],
  ])('%s', (_label, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // The other entries and the order of the keys do not change.
  test('the other entries are kept', () => {
    expect(
      run(
        'let k = 3\nlet d = {z: 1, a: filter(1..oo, c => c > k), "first name": "x"}\nk = 5\n(keys(d), d.z, d["first name"])'
      )
    ).toBe('(["z","a","first name"], 1, "x")');
  });

  // Two names of one value stay one object when nothing in it is replaced.
  test('a dictionary of plain values is stored as it is', () => {
    const ce = new ComputeEngine();
    const d = ce.box({ dict: { a: 1, b: { dict: { c: [1, 2] } } } } as any);
    const value = d.evaluate();
    ce.box(['Assign', 'd', value]).evaluate();
    expect(ce.box('d').evaluate()).toBe(value);
  });
});

// The same program over a short source (listed), over a source longer than
// `ce.maxCollectionSize` and over an infinite source (both lazy) gives the same
// elements (CE-3184).
describe('the length of the source does not change the elements', () => {
  const G = 'function g(k) { filter(SOURCE, c => c > k) }\n';
  test.each([
    ['let k = 3\nlet r = filter(SOURCE, c => c > k)\nk = 10\nr[1]', '4'],
    ['let k = 3\nlet r = [i * k for i in SOURCE]\nk = 10\nr[2]', '6'],
    [`${G}let r = g(3)\nlet s = g(7)\n[r[1], s[1]]`, '[4,8]'],
    [
      'let k = 3\nlet g = c => c > k\nlet r = filter(SOURCE, c => g(c))\nk = 10\nr[1]',
      '4',
    ],
    // The value of a `let` in the callback is a read of `k`.
    [
      'let k = 3\nlet r = map(c => do { let m = k; m = m + 1; m + c }, SOURCE)\nk = 10\nr[1]',
      '5',
    ],
    // `f` reads the global `k`, not the local of the function that calls it.
    [
      'let k = 1\nlet f = x => x + k\nfunction g() { let k = 100; let r = map(c => f(c) + k, SOURCE); k = 7; r }\nlet r = g()\nk = 50\nr[1]',
      '102',
    ],
    // Each closure reads the variables of the call that made it.
    [
      'function mk(k, h) { x => x * k + h(x) }\nlet f = mk(2, mk(3, x => x))\nlet j = 1\nlet r = map(x => f(x) + j, SOURCE)\nj = 0\nr[2]',
      '13',
    ],
    [
      'function h() { let n = 1; let f = x => x + n; let g = x => f(x) * n; let r = map(x => g(x), SOURCE); n = 9; r }\nlet q = h()\nq[2]',
      '3',
    ],
    // A local of the callback is not the variable of the same name.
    [
      'let k = 3\nlet r = map(c => do { let k = 7; k = k + 1; k + c }, SOURCE)\nk = 10\nr[1]',
      '9',
    ],
    // `x` is free in the value of `k`, and is the parameter of the callback.
    ['let k = x + 1\nlet r = map(x => x * k, SOURCE)\nr[2]', '2(x + 1)'],
    [
      'let fac = n => 1 if n <= 1 else n * fac(n - 1)\nlet k = 2\nlet r = map(x => k * fac(x), SOURCE)\nk = 0\nr[4]',
      '48',
    ],
    [
      'let a = arrayFrom([3], "integer")\nlet r = filter(SOURCE, c => c > a[1])\na = arrayFrom([10], "integer")\nr[1]',
      '4',
    ],
  ])('%s', (src, expected) => {
    for (const source of ['1..20', '1..10_001', '1..oo'])
      expect(run(src.replace('SOURCE', source))).toBe(expected);
  });

  test('a filter over a source of a billion elements is not listed', () => {
    expect(
      run('let k = 3\nlet r = filter(1..1_000_000_000, c => c > k)\nr[1]')
    ).toBe('4');
  });

  // The elements of a finite collection are those of the assignment. An
  // infinite collection holds the array itself.
  test('a write to an element of an array', () => {
    const src =
      'let a = arrayFrom([3], "integer")\nlet r = filter(SOURCE, c => c > a[1])\na[1] = 10\nr[1]';
    expect(run(src.replace('SOURCE', '1..20'))).toBe('4');
    expect(run(src.replace('SOURCE', '1..10_001'))).toBe('4');
    expect(run(src.replace('SOURCE', '1..oo'))).toBe('11');
  });

  test('a write to an array that is an element of the source', () => {
    for (const n of ['20', '10_001'])
      expect(
        run(
          `let a = arrayFrom([3], "integer")\nlet k = 1\nlet src = [a for _ in 1..${n}]\nlet r = map(c => c[1] + k, src)\na[1] = 10\nr[1]`
        )
      ).toBe('4');
  });

  // `z` gets its value after the assignment: the collection is listed.
  test.each(['1..3', '1..10_001'])(
    'a function over %s that reads a variable with no value',
    (source) => {
      const r = executeEpsil(
        new ComputeEngine(),
        `let z: integer\nfunction f(x) { x + z }\nlet k = 1\nlet r = map(x => f(x) + k, ${source})\nz = 7\nr[1]`
      );
      expect(String(r.value)).toContain('read-before-initialization');
    }
  );

  // `v` has no value to save: the collection is listed, which reports the read.
  test.each(['1..3', '1..10_001'])(
    'a collection over %s that reads the variable it initializes',
    (source) => {
      const r = executeEpsil(
        new ComputeEngine(),
        `let v = map(x => x + v, ${source})\nv[1]`
      );
      expect(String(r.value)).toContain('read-before-initialization');
    }
  );

  // `v` has no value when the statement runs, whatever the length of the
  // source: an element that reads it is an error (CE-3386).
  const READ_ERROR = 'Error(ErrorCode("read-before-initialization", "v"))';
  const value = (src: string): string =>
    String(executeEpsil(new ComputeEngine(), src).value);

  test('an infinite collection that reads the variable it initializes', () => {
    expect(value('let v = map(x => x + v, 1..oo)\nv[1]')).toBe(READ_ERROR);
  });

  test.each([
    ['let v: any\nv = map(x => x + v, SOURCE)\nv[1]', READ_ERROR],
    ['const v = map(x => x + v, SOURCE)\nv[1]', READ_ERROR],
    ['do { let v = map(x => x + v, SOURCE); v[1] }', READ_ERROR],
    ['function g() { let v = map(x => x + v, SOURCE); v[1] }\ng()', READ_ERROR],
    ['let f = x => x + v\nlet v = map(f, SOURCE)\nv[1]', READ_ERROR],
    ['let v = (map(x => x + v, SOURCE), 2)\nv[1][1]', READ_ERROR],
    ['let v = filter(SOURCE, x => x > length(v))\nv[1]', READ_ERROR],
    // A collection that has an effect.
    [
      'let t = 0\nlet v: any\nv = map(x => do { t = t + 1; x + v }, SOURCE)\nv[1]',
      READ_ERROR,
    ],
    [
      'let t = 0\nlet v: any\nlet f = x => x + v\nv = map(x => do { t = t + 1; f(x) }, SOURCE)\nv[1]',
      READ_ERROR,
    ],
    // Only the elements that read `v` are errors.
    [
      'let v = map(x => if x < 3 { x } else { v[x - 1] }, SOURCE)\n(v[1], v[5])',
      `(1, ${READ_ERROR})`,
    ],
    // A later value of `v` is not read.
    [
      'let v: any\nv = map(x => if x < 5 { x } else { v[1] }, SOURCE)\nlet w = v\nv = [10]\nlet k = 1\nlet u = map(x => x + k, w)\n(u[2], u[6], w[6])',
      `(3, ${READ_ERROR}, ${READ_ERROR})`,
    ],
    // The `v` of the initializer is the outer variable.
    ['let v = 5\ndo { let v = map(x => x + v, SOURCE); v[1] }', '6'],
    // A parameter or a local of the function with the same name.
    ['let v = map(v => v + 1, SOURCE)\nv[2]', '3'],
    ['let v = map(x => do { let v = 3; x + v }, SOURCE)\nv[2]', '5'],
  ])('%s', (src, expected) => {
    for (const source of ['1..20', '1..oo'])
      expect(value(src.replace('SOURCE', source))).toBe(expected);
  });

  test('two infinite collections that read each other', () => {
    expect(
      value(
        'let v: any\nlet b = map(x => x + v, 1..oo)\nv = map(x => x + b[1], 1..oo)\nv[1]'
      )
    ).toBe(READ_ERROR);
  });

  // The collection with an effect reads `b`, which reads `v`.
  test('an indirect read in a collection that has an effect', () => {
    expect(
      value(
        'let t = 0\nlet v: any\nlet b = map(x => x + v, 1..oo)\nv = map(x => do { t = t + 1; x + b[1] }, 1..oo)\nv[1]'
      )
    ).toBe(READ_ERROR);
    // Its other variables are still read when an element is computed.
    expect(
      value(
        'let t = 0\nlet k = 1\nlet v: any\nlet f = x => x + k\nv = map(x => do { t = t + 1; if x > 5 { v[1] } else { f(x) } }, 1..oo)\nk = 10\n(v[1], v[6])'
      )
    ).toBe(`(11, ${READ_ERROR})`);
    // So are those of a function that reads `v`.
    expect(
      value(
        'let t = 0\nlet k = 1\nlet v: any\nlet f = x => if x > 5 { v[1] } else { x + k }\nv = map(x => do { t = t + 1; f(x) }, 1..oo)\nk = 10\n(v[1], v[6])'
      )
    ).toBe(`(11, ${READ_ERROR})`);
  });

  // The statement does not initialize `c`: the collection stays lazy.
  test('a constant that a later statement declares', () => {
    for (const source of ['1..3', '1..oo'])
      expect(
        value(`let a = map(x => x * c, ${source})\nconst c = 2\na[3]`)
      ).toBe('6');
  });

  // The value that `v` has at the second assignment is saved.
  test('a collection over a collection that read its own variable', () => {
    expect(
      value(
        'let v: any\nv = map(x => if x < 5 { x } else { v[1] }, 1..oo)\nv = map(x => x + v[1], 1..oo)\n(v[1], v[2])'
      )
    ).toBe('(2, 3)');
  });

  // Keep the tests of recursive previews short.
  function preview(src: string): string {
    const ce = new ComputeEngine();
    ce.recursionLimit = 16;
    return String(executeEpsil(ce, src).value);
  }

  // A callback can return a view that takes another step to display (CE-3507).
  test.each([
    // A function declared with `function`.
    'function f(x) { x + v }\nlet k = 1\nlet v: any\nv = map(x => f(x) + k, 1..oo)\nv[1]',
    'function f(x) { x + v }\nlet v: any\nv = map(f, 1..oo)\nv[1]',
    'function f(x) { x + v }\nconst v = map(f, 1..oo)\nv[1]',
    // A `let` function that calls itself.
    'let g = (x, k) => if k == 0 { x } else { g(x, k - 1) + v }\nlet v = map(x => g(x, 1), 1..oo)\nv[1]',
    // A collection held by a tuple.
    'let v: any\nlet p = (map(x => x + v, 1..oo), 2)\nv = map(x => x + p[1][1], 1..oo)\nv[1]',
    // Reassignment has the same expansion (CE-3591).
    'function f(x) { x + v }\nlet v: any\nv = 1\nv = map(f, 1..oo)\nv[1]',
  ])('an indirect read: %s', (src) => {
    expect(preview(src)).toContain('recursion-depth-exceeded');
  });

  test('the elements of a collection that holds itself', () => {
    expect(
      preview('function f(x) { x + v }\nlet v: any\nv = map(f, 1..oo)\nfirst(v)')
    ).toContain('recursion-depth-exceeded');
    // A tuple pattern infers list<number>. The nested list violates it.
    expect(
      preview('function f(x) { x + v }\nlet (v, k) = (map(f, 1..oo), 2)\nv[1]')
    ).toContain('incompatible-type');
    // Either alias can be reassigned.
    expect(
      preview(
        'function f(x) { x + v }\nlet v: any\nv = map(f, 1..oo)\nlet u: any\nu = v\nu = 5\nv[1]'
      )
    ).toContain('recursion-depth-exceeded');
    // The same, when the function reads the second variable.
    expect(
      preview(
        'function f(x) { x + v }\nlet u: any\nu = map(f, 1..oo)\nlet v: any\nv = u\nu = 5\nv[1]'
      )
    ).toContain('recursion-depth-exceeded');
    // A leaf of a nested pattern holds an instance of the collection.
    expect(
      preview(
        'function f(x) { x + v }\nlet ((v, k), j) = ((map(f, 1..oo), 2), 3)\nv[1]'
      )
    ).toContain('incompatible-type');
    // An element that is the collection itself, in a finite collection too.
    for (const source of ['1..3', '1..oo'])
      expect(
        preview(
          `function f(x) { if x == 1 { v } else { x } }\nlet v: any\nv = map(f, ${source})\n(v[2], v[1][2])`
        )
      ).toBe('(2, 2)');
  });

  test('an indirect read on the asynchronous route', async () => {
    const ce = new ComputeEngine();
    ce.recursionLimit = 16;
    const r = await executeEpsilAsync(
      ce,
      'function f(x) { x + v }\nlet k = 1\nlet v: any\nv = map(x => f(x) + k, 1..oo)\nv[1]'
    );
    expect(r.value?.isLazyCollection).toBe(true);
    await expect(r.value!.evaluateAsync({ materialization: true }))
      .rejects.toMatchObject({ cause: 'recursion-depth-exceeded' });
    expect(String(r.value)).toContain('recursion-depth-exceeded');
    expect(String(ce.box(['Add', 1, 2]).evaluate())).toBe('3');
  });

  test('calling a collection reports its name without displaying it', () => {
    expect(value('let v = map(x => v(x), 1..oo)\nv[1]')).toBe(
      'Error(ErrorCode("incompatible-type", "function", "list<unknown>"), "v")'
    );
  });

  test('listing a finite view can also recurse', () => {
    expect(
      preview('function f(x) { take(v, 1) }\nlet v: any\nv = map(f, 1..oo)\nv[1]')
    ).toContain('recursion-depth-exceeded');
  });

  test('a finite sequence of nested views can finish', () => {
    let src = '1';
    for (let i = 0; i < 17; i++) src = `map(x${i} => ${src}, 1..1)`;
    expect(value(src)).toBe('['.repeat(17) + '1' + ']'.repeat(17));
  });

  test.each([
    ['take(v, 1)', 'v[2][1]', '42'],
    ['take(v, 0)', 'length(v[2])', '0'],
    ['map(y => y, take(v, 1))', 'v[2][1]', '42'],
  ])('a bounded dependency through %s', async (body, read, expected) => {
    const src =
      'function f(x) { if x == 1 { 42 } else { ' + body + ' } }\n' +
      'let v: any\nv = map(f, 1..oo)\n' + read;
    expect(run(src)).toBe(expected);
    expect(String((await executeEpsilAsync(new ComputeEngine(), src)).value))
      .toBe(expected);
  });

  // A function declared with `function` reads `v` when an element is
  // computed. An element of `v`, or its length, is a value.
  test.each([
    [
      'function f(x) { if x == 1 { 1 } else { 2 * v[x - 1] } }\nlet v: any\nv = map(f, 1..oo)\nv[3]',
      '4',
    ],
    ['function f(x) { length(v) }\nlet v: any\nv = map(f, 1..oo)\nv[1]', '+oo'],
    // `v` holds another value when the element is computed.
    [
      'function f(x) { x + v }\nlet v: any\nv = map(f, 1..oo)\nlet w = v\nv = 5\nw[2]',
      '7',
    ],
    [
      'function f(x) { x + v[1] }\nlet v: any\nv = map(f, 1..oo)\nlet w = v\nv = [10]\nw[1]',
      '11',
    ],
  ])('a read that is a value: %s', (src, expected) => {
    expect(value(src)).toBe(expected);
  });

  // Each turn would add a view over the view of the turn before.
  test('a long list that a loop replaces with a map of itself', () => {
    expect(
      run(
        'let k = 1\nlet xs = [i for i in 1..10_001]\nfor t in 1..12 { xs = map(x => x + k, xs) }\nk = 0\n[xs[1], xs[10_001]]'
      )
    ).toBe('[13,10013]');
  });
});

// A host that boxes the statement does not declare `v`: the read of `v` is a
// symbol with no value, as in a list literal, not the collection itself
// (CE-3509).
describe('a host assignment to an undeclared name that the collection reads', () => {
  test.each(['PositiveInfinity', 3])('the source 1..%s', (hi) => {
    const ce = new ComputeEngine();
    ce.box([
      'Assign',
      'v',
      ['Map', ['Function', ['Add', 'x', 'v'], 'x'], ['Range', 1, hi]],
    ]).evaluate();
    expect(ce.box(['At', 'v', 1]).evaluate().toString()).toBe('v + 1');
    expect(ce.box(['At', 'v', 3]).evaluate().toString()).toBe('v + 3');
  });

  test.each(['PositiveInfinity', 3])(
    'a name that the host declares with no value, the source 1..%s',
    (hi) => {
      const ce = new ComputeEngine();
      ce.declare('v', 'any');
      ce.box([
        'Assign',
        'v',
        ['Map', ['Function', ['Add', 'x', 'v'], 'x'], ['Range', 1, hi]],
      ]).evaluate();
      expect(ce.box(['At', 'v', 1]).evaluate().toString()).toBe('v + 1');
    }
  );

  test('a collection in a tuple of a tuple pattern', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Assign',
      ['Tuple', 'a', 'b'],
      [
        'Tuple',
        [
          'Map',
          ['Function', ['Add', 'x', 'a'], 'x'],
          ['Range', 1, 'PositiveInfinity'],
        ],
        2,
      ],
    ]).evaluate();
    expect(ce.box(['At', 'a', 2]).evaluate().toString()).toBe('a + 2');
    expect(ce.box('b').evaluate().toString()).toBe('2');
  });

  test('a name that has a value reads that value', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'any');
    ce.assign('v', 10);
    ce.box([
      'Assign',
      'v',
      [
        'Map',
        ['Function', ['Add', 'x', 'v'], 'x'],
        ['Range', 1, 'PositiveInfinity'],
      ],
    ]).evaluate();
    expect(ce.box(['At', 'v', 1]).evaluate().toString()).toBe('11');
  });
});

describe('a cancellation while the collection is listed', () => {
  // A cancellation is not an enumeration failure: it propagates, and the
  // assignment does not happen. Before, the listing caught it, stored the
  // lazy value, and the program went on.
  test('an abort propagates and the variable keeps no value', () => {
    const ce = new ComputeEngine();
    ce.declare('zap', {
      signature: '(number) -> number',
      evaluate: () => {
        throw new CancellationError({ cause: 'aborted' });
      },
    });
    ce.assign('k', 2);
    expect(() =>
      ce
        .box([
          'Block',
          [
            'Declare',
            'ys',
            "'unknown'",
            [
              'Map',
              ['Function', ['Multiply', ['zap', 'c'], 'k'], 'c'],
              ['Range', 1, 3],
            ],
          ],
          { str: 'after' },
        ])
        .evaluate()
    ).toThrow(CancellationError);
    expect(ce.box('ys').evaluate().operator).not.toBe('Map');
  });
});

// A value that shares a node in several operands: `a1 := (a0, a0)`,
// `a2 := (a1, a1)`, ... The value at depth 40 has 41 distinct nodes and 2^40
// paths to its leaf. `listedAssignedValue` visits each distinct node once, so
// these evaluations take milliseconds. When it visited a shared node once for
// each path to it, depth 22 took about 0.6 s and depth 40 did not end.
describe('an assigned value that shares a tuple in several operands', () => {
  const DEPTH = 40;

  function sharedTuples(a0: unknown): any {
    const statements: unknown[] = [['Declare', 'a0', "'unknown'", a0]];
    for (let i = 1; i <= DEPTH; i++)
      statements.push([
        'Declare',
        `a${i}`,
        "'unknown'",
        ['Tuple', `a${i - 1}`, `a${i - 1}`],
      ]);
    statements.push(`a${DEPTH}`);
    return ['Block', ...statements];
  }

  // The leaf at the end of the path that takes the last operand at each
  // level. The whole value is not serialized: it has 2^40 leaves.
  function leaf(value: any): unknown {
    for (let i = 0; i < DEPTH; i++) {
      expect(value.operator).toBe('Tuple');
      value = value.ops[1];
    }
    return value.json;
  }

  const lazyA0 = ['Map', ['Function', ['Add', 'c', 'n'], 'c'], ['List', 1, 2]];

  test('at the top level', async () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2]));
    const expr = ce.box(sharedTuples(['Add', 'xs', 1]));
    expect(leaf(expr.evaluate())).toEqual(['List', 2, 3]);
    expect(leaf(await expr.evaluateAsync())).toEqual(['List', 2, 3]);
  });

  test('with a lazy collection at the top level', async () => {
    const ce = new ComputeEngine();
    ce.assign('n', 10);
    const expr = ce.box(sharedTuples(lazyA0));
    expect(leaf(expr.evaluate())).toEqual(['List', 11, 12]);
    expect(leaf(await expr.evaluateAsync())).toEqual(['List', 11, 12]);
  });

  // Two equal views `(p, q)` are two instances, listed separately: the
  // impure host function runs 6 times. The evaluation of `p` is the one
  // instance that `p` holds (CE-1125: a lazy view with an element memo and
  // no evaluate handler evaluates to itself), so `(p, p)` lists that
  // instance once, and its element memo serves the second operand: 3 runs.
  // A budget of 2 elements keeps the impure view of 3 elements lazy in the
  // literal, so the assignment is what lists it.
  test.each([
    ['(p, p)', ['Tuple', 'p', 'p'], 3],
    ['(p, q)', ['Tuple', 'p', 'q'], 6],
  ])('an impure view above the budget, %s', (_, rhs, expectedCalls) => {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 2;
    let calls = 0;
    ce.declare('tick', {
      signature: '(integer) -> integer',
      pure: false,
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    ce.assign('k', 10);
    const view = [
      'Map',
      ['Function', ['Add', ['tick', 'c'], 'k'], 'c'],
      ['Range', 1, 3],
    ];
    ce.assign('p', ce.box(view));
    ce.assign('q', ce.box(view));
    const value = ce
      .box(['Block', ['Declare', 'r', "'unknown'", rhs], 'r'])
      .evaluate();
    expect(value.json).toEqual([
      'Tuple',
      ['List', 11, 12, 13],
      ['List', 11, 12, 13],
    ]);
    expect(calls).toBe(expectedCalls);
  });

  test('in the body of a function', async () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Apply', ['Function', sharedTuples(lazyA0), 'n'], 10]);
    expect(leaf(expr.evaluate())).toEqual(['List', 11, 12]);
    expect(leaf(await expr.evaluateAsync())).toEqual(['List', 11, 12]);
  });
});
