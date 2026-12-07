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
  executeEpsil,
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
    // The callback reads the global `k` when an element is computed.
    ce.assign('k', 10);
    expect(ce.box(['First', 'evens']).evaluate().toString()).toBe('11');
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
    // The callback reads the global `k` when an element is computed.
    ce.assign('k', 10);
    expect(ce.box(['Length', 'z']).evaluate().toString()).toBe('0');
  });

  test('a very large collection is listed, not left as a live view', () => {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    ce.box([
      'Assign',
      'big',
      ['Map', ['Function', ['Multiply', 'c', 'k'], 'c'], ['Range', 1, 300000]],
    ]).evaluate();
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

// A lazy collection that an assignment cannot list stays lazy, as a call
// that keeps the activation it was made in: an operand that is a variable is
// replaced with the value it holds then, and the callback, a function value,
// reads a local through that activation and a global when an element is
// computed (`withOperandValues`, `library/core.ts`;
// `boxed-expression/lazy-view-context.ts`).
describe('a lazy collection that stays lazy reads its variables when an element is computed', () => {
  test.each([
    [
      'a filter over an infinite range',
      'let k = 3\nlet big = filter(1..oo, c => c > k)\nlet a = first(big)\nk = 10\n[a, first(big)]',
      '[4,11]',
    ],
    [
      'a filter over a set held by a local typed collection<any>',
      'let k = 1\nlet s: collection<any> = set(1, 2, 3)\nlet z = filter(s, c => c > k)\nlet a = length(z)\nk = 2\n[a, length(z)]',
      '[2,1]',
    ],
    [
      'a local of a block',
      'do { let k = 3; let big = filter(1..oo, c => c > k); k = 10; first(big) }',
      '11',
    ],
    [
      'a parameter that the function body assigns later',
      'function h(k) { let big = filter(1..oo, c => c > k)\n k = 10\n first(big) }\nh(3)',
      '11',
    ],
    // The source operand is the collection that `xs` held before the
    // statement.
    [
      'a variable assigned a filter over itself',
      'let k = 3\nlet xs = 1..oo\nxs = filter(xs, c => c > k)\nk = 10\nfirst(xs)',
      '11',
    ],
    [
      'a variable that holds the source view',
      'let k = 3\nlet v = filter(1..oo, c => c > k)\nlet w = map(c => c * k, v)\nk = 10\nfirst(w)',
      '110',
    ],
    // The callback reads `g` when an element is computed.
    [
      'a variable called in the callback',
      'let k = 3\nlet g = (c) => c > k\nlet big = filter(1..oo, c => g(c))\ng = (c) => c > 100\nfirst(big)',
      '101',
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
    ).toBe('11');
    expect(
      run(
        'let k = 3\nlet j = 100\nlet big = filter(1..oo, c => c > sum([j for j in 1..k]))\nk = 10\nj = 0\nfirst(big)'
      )
    ).toBe('56');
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

  // The callback reads `k` when an element is computed.
  test('a collection that writes one variable and reads another', () => {
    expect(
      run(
        'let n = 0\nlet k = 3\nlet big = map(c => do { n = n + 1; c + k }, 1..oo)\nk = 100\nfirst(big)'
      )
    ).toBe('101');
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
    const value = ce.box(['Block', ['Declare', 'r', "'unknown'", rhs], 'r']).evaluate();
    expect(value.json).toEqual([
      'Tuple',
      ['List', 11, 12, 13],
      ['List', 11, 12, 13],
    ]);
    expect(calls).toBe(expectedCalls);
  });

  test('in the body of a function', async () => {
    const ce = new ComputeEngine();
    const expr = ce.box([
      'Apply',
      ['Function', sharedTuples(lazyA0), 'n'],
      10,
    ]);
    expect(leaf(expr.evaluate())).toEqual(['List', 11, 12]);
    expect(leaf(await expr.evaluateAsync())).toEqual(['List', 11, 12]);
  });
});
