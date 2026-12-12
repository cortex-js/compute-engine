/**
 * CE-1007: a variable that a `let` or a `const` declares has no value until
 * its statement runs, also when the `let` gives it a value. A function called
 * before that statement and that reads the variable gives the error
 * `read-before-initialization`, in a program, in a `do` block and in a
 * `Block` that the host evaluates. Before, the body read the variable as a
 * symbol: `let a = String(g()); let c = 2; function g() { c^2 }` gave
 * `a = "c^2"`.
 *
 * The initializer of a declaration reads the name of the scope around the
 * declaration, and a free name when there is none: `do { let t = t + 1; t }`
 * is `t + 1`, not this error.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

function codeOf(value: unknown): string | undefined {
  const json = JSON.stringify(value);
  return /"ErrorCode","'([a-z-]+)'"/.exec(json)?.[1];
}

function run(source: string): { value: unknown; codes: string[] } {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  return {
    value: value.json,
    codes: diagnostics.map((d) => String(d.message[3])),
  };
}

describe('A CALL BEFORE THE DECLARATION OF A VARIABLE IT READS', () => {
  test.each([
    'let a = String(g())\nlet c = 2\nfunction g() { c^2 }\na',
    'let a = g()\nlet c = 2\nfunction g() { c^2 }\na',
    'let g = (x) => [-x, y]\nlet a = g(3)\nlet y = "abc"\na',
    'let a = g()\nconst c = 2\nfunction g() { c^2 }\na',
    'do { function g() { c^2 }; let a = String(g()); let c = 2; a }',
    'do { let g = () => c^2; let a = g(); let c = 2; a }',
  ])('%j', (source) => {
    expect(codeOf(run(source).value)).toBe('read-before-initialization');
  });

  test('a non-final statement reports the error', () => {
    const { codes } = run(
      'let a = String(g())\nlet c = 2\nfunction g() { c^2 }\n[a, c]'
    );
    expect(codes).toEqual(['read-before-initialization']);
  });

  test('a Block that the host evaluates', () => {
    const ce = new ComputeEngine();
    const value = ce
      .box([
        'Block',
        ['Declare', 'g', ['Function', ['Power', 'c', 2]]],
        ['Declare', 'a', "'unknown'", ['g']],
        ['Declare', 'c', "'unknown'", 2],
        'a',
      ])
      .evaluate();
    expect(codeOf(value.json)).toBe('read-before-initialization');
  });

  test('the asynchronous route gives the same error', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'let a = String(g())\nlet c = 2\nfunction g() { c^2 }\na'
    );
    expect(codeOf(value.json)).toBe('read-before-initialization');
  });

  test('a call after the declaration reads the value', () => {
    expect(
      run('let c = 2\nlet a = String(g())\nfunction g() { c^2 }\na')
    ).toEqual({ value: "'4'", codes: [] });
    expect(run('function g() { c^2 }\nlet c = 2\nlet a = g()\na')).toEqual({
      value: 4,
      codes: [],
    });
  });
});

describe('THE INITIALIZER OF A DECLARATION READS THE NAME AROUND IT', () => {
  test.each([
    ['do { let t = t + 1; t }', ['Add', 't', 1]],
    ['function g(k) { let t = t + 1; t }\ng(1)', ['Add', 't', 1]],
    ['do { let (t, w) = (t, 1); t }', 't'],
    // An element names an earlier target of the pattern: it reads the name
    // around the declaration too.
    ['let (t, w) = (1, t)\nw', 't'],
    // A function literal of the initializer reads the local when it is
    // called, after the declaration ran.
    [
      'let fs = [(n) => if n == 0 { 1 } else { n * fs[1](n - 1) }]\nfs[1](3)',
      6,
    ],
    ['let fs = [(n) => n + 1, (n) => fs[1](n)]\nfs[2](3)', 4],
    ['do { let fs = [(n) => n + 1, (n) => fs[1](n)]; fs[2](3) }', 4],
    // With a binding of the name around the declaration, a function literal
    // that the initializer calls reads it.
    ['let n = 3\ndo { let n = Map((v) => v + n, [1, 2]); n }', ['List', 4, 5]],
    ['let n = 3\ndo { let n = ((v) => v + n)(1); n }', 4],
    // CE-2652: a function literal that the initializer stores in a list, a
    // tuple or a dictionary reads the local when it is called, also when a
    // binding of the name is around the declaration or the initializer
    // reads the name directly. Before, it read the outer binding.
    [
      'let t = 5\ndo { let t = [t, (n) => t]; t[2](0) }',
      ['List', 5, ['Function', ['Block', 't'], 'n']],
    ],
    [
      'do { let t = [t, (n) => t]; t[2](0) }',
      ['List', 't', ['Function', ['Block', 't'], 'n']],
    ],
    [
      'let fs = 1\ndo { let fs = [(n) => n + 1, (n) => fs[1](n)]; fs[2](3) }',
      4,
    ],
    [
      'let t = 5\ndo { let t = (t, (n) => t); t[2](0) }',
      ['Tuple', 5, ['Function', ['Block', 't'], 'n']],
    ],
    [
      'let t = 5\ndo { let t = {"a" -> t, "f" -> ((n) => t)}; t["f"](0)["a"] }',
      5,
    ],
    ['let t = 5\ndo { let t: list = [t, (n) => t]; t[2](0)[1] }', 5],
    [
      'function KeyValuePair(k, f) { f(0) }\nlet t = 5\ndo { let t = KeyValuePair("f", (n) => t); t }',
      5,
    ],
    // A dictionary is boxed by its structure, also when the program binds
    // the name `KeyValuePair` (the `let` puts its value in one).
    [
      'let KeyValuePair = 0\nlet t = 5\ndo { let t = [t, (n) => t]; t[2](0)[1] }',
      5,
    ],
    // The name of a library function: the literal reads the local, not
    // `Max`.
    ['do { let max = [max(1, 2), (n) => max[1]]; max[2](0) }', 2],
    // A function of the program named `Tuple` can call its argument: the
    // literal reads the outer `t`.
    [
      'function Tuple(f) { f(0) }\nlet t = 5\ndo { let t = Tuple((n) => t); t }',
      5,
    ],
  ])('%j', (source, expected) => {
    expect(run(source).value).toEqual(expected);
  });

  test('with no binding around it, a literal that the initializer calls reads the variable', () => {
    expect(
      codeOf(run('do { let n = Map((v) => v + n, [1, 2]); n }').value)
    ).toBe('read-before-initialization');
  });

  test('an outer binding of the name is read', () => {
    expect(run('let t = 5\ndo { let t = t + 1; t }').value).toEqual(6);
  });

  test('a self-referential declaration of the program', () => {
    expect(run('let w = w + 1\nw')).toEqual({
      value: ['Add', 'w', 1],
      codes: [],
    });
  });
});

// CE-2650: an assignment that a call runs before the declaration of the
// variable is the same error, with the payload `assign`. Before, the call
// wrote the variable, and the `let` then replaced the value with no error:
// the witness gave `["2", 0]`.
describe('A CALL BEFORE THE DECLARATION OF A VARIABLE IT ASSIGNS', () => {
  function assignError(value: unknown): boolean {
    return /"ErrorCode","'read-before-initialization'","'\w+'","'assign'"/.test(
      JSON.stringify(value)
    );
  }

  test.each([
    'let a = String(g(1))\nlet t = 0\nfunction g(k) scope { t = k + 1; t }\n[a, t]',
    'do { function g(k) scope { t = k + 1; t }; let a = String(g(1)); let t = 0; [a, t] }',
    'let a = g(3)\nlet acc = 0\nfunction g(n) scope { for i in 1..n { acc = acc + i }; acc }\na',
    'let a = g(1)\nlet (t, u) = (0, 1)\nfunction g(k) scope { (t, u) := (k, k); t }\na',
  ])('%j', (source) => {
    expect(assignError(run(source).value)).toBe(true);
  });

  test('the message names the assignment', () => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      'let a = g(1)\nlet t = 0\nfunction g(k) scope { t = k + 1; t }\n[a, t]'
    );
    expect(diagnostics.map((d) => d.message[1])).toEqual([
      '`t` is assigned before the statement that declares it gives it a value',
    ]);
  });

  test('a Block that the host evaluates', () => {
    const g = [
      'Declare',
      'g',
      "'unknown'",
      ['Function', ['Block', ['Assign', 'c', 5], 'c']],
    ];
    const value = new ComputeEngine()
      .box([
        'Block',
        g,
        ['Declare', 'a', "'unknown'", ['g']],
        ['Declare', 'c', "'unknown'", 2],
        ['List', 'a', 'c'],
      ])
      .evaluate();
    expect(assignError(value.json)).toBe(true);
  });

  test('a subscripted target that names a declared variable', () => {
    const g = [
      'Declare',
      'g',
      "'unknown'",
      ['Function', ['Block', ['Assign', ['Subscript', 'c', 1], 5], 'c_1']],
    ];
    const value = new ComputeEngine()
      .box([
        'Block',
        g,
        ['Declare', 'a', "'unknown'", ['g']],
        ['Declare', 'c_1', "'integer'", 2],
        ['List', 'a', 'c_1'],
      ])
      .evaluate();
    expect(assignError(value.json)).toBe(true);
  });

  test('a variable whose value `forget()` cleared can be assigned', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 1');
    ce.forget('x');
    expect(ce.box(['Assign', 'x', 2]).evaluate().json).toBe(2);
    expect(ce.box('x').evaluate().json).toBe(2);
  });

  test('a variable whose value `assign(name, undefined)` removed can be assigned', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 1');
    ce.assign('x', undefined);
    expect(ce.box(['Assign', 'x', 2]).evaluate().json).toBe(2);
    expect(ce.box('x').evaluate().json).toBe(2);
  });

  test('the asynchronous route gives the same error', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'let a = g(1)\nlet t = 0\nfunction g(k) scope { t = k + 1; t }\na'
    );
    expect(assignError(value.json)).toBe(true);
  });

  test.each([
    // The call runs after the declaration.
    [
      'let t = 0\nlet a = g(1)\nfunction g(k) scope { t = k + 1; t }\n[a, t]',
      ['List', 2, 2],
    ],
    // A `let` with no value gets its value from the first assignment.
    [
      'let t\nlet a = g(1)\nfunction g(k) scope { t = k + 1; t }\n[a, t]',
      ['List', 2, 2],
    ],
    ['let x: integer\nx = 1\nx', 1],
    // A local of a loop body is declared again in each run of the body.
    ['let s = 0\nfor i in 1..3 { let t = i; t = t + 1; s = s + t }\ns', 9],
  ])('%j', (source, expected) => {
    expect(run(source)).toEqual({ value: expected, codes: [] });
  });
});

describe('A VALUE SHIELD', () => {
  // `HoldValues` hides the value of the local: the call reads the symbol,
  // not a variable with no value.
  test.each([
    ['Declare', 'y', "'real'", 3],
    ['Declare', 'y', "'real'"],
  ])('%j', (...declaration) => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(['Function', ['Add', 'x', 0.5], 'x']));
    const value = ce
      .box([
        'Block',
        declaration,
        ['Assign', 'y', 3],
        ['HoldValues', ['g', 'y'], 'y'],
      ])
      .evaluate();
    expect(value.toString()).toBe('y + 0.5');
  });
});
