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
