import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// The static type of a `Match` is the join of the types of its case bodies.
// A body of literals, variables of a known type and calls of library operators
// has a type; any other body makes the `Match` `unknown` (CE-1731, CE-3297).

function run(source: string): { value: unknown; type: string } {
  const r = executeEpsil(new ComputeEngine(), source);
  expect(r.diagnostics).toEqual([]);
  return { value: r.value?.json, type: r.value?.type.toString() ?? '' };
}

describe('the static type of a Match', () => {
  test('a recursive function whose base case is not a literal', () => {
    expect(
      run(
        'function fac(n) { match n { == 0 => n + 1; _ => n * fac(n - 1) } }\nfac(3)'
      ).value
    ).toBe(6);
  });

  test('a recursive function whose base case is a literal', () => {
    expect(
      run(
        'function fac(n) { match n { == 0 => 1; _ => n * fac(n - 1) } }\nfac(5)'
      ).value
    ).toBe(120);
  });

  test('a case that computes with a typed parameter is in the join', () => {
    const half =
      'function half(s: string, t: real) { match s { == "a" => t / 2; _ => 0 } }\n';
    // Not `integer`, the type of the other case alone: the value below is 3/2.
    expect(run(half + 'half').type).toBe('(s: string, t: real) -> real');
    expect(run(half + 'half("a", 3)').value).toEqual(['Rational', 3, 2]);
  });

  test('cases that are all literals give the join of their types', () => {
    expect(
      run('function k(n) { match n { == 0 => 1; _ => "a" } }\nk').type
    ).toBe('(n: unknown) -> integer | string');
  });

  test('a list or a tuple of literals has the type of its value (CE-3128)', () => {
    expect(
      run('function k(n) { match n { == 0 => [3, 4]; _ => [5, 6] } }\nk').type
    ).toBe('(n: unknown) -> vector<integer^2>');
    expect(
      run('function k(n) { match n { == 0 => [1, 2]; _ => [[1], [2]] } }\nk')
        .type
    ).toBe('(n: unknown) -> matrix<integer^(2x1)> | vector<integer^2>');
    expect(
      run('function k(n) { match n { _ => [[1, 2], [3, 4]] } }\nk').type
    ).toBe('(n: unknown) -> matrix<integer^(2x2)>');
    expect(
      run('function k(n) { match n { == 0 => (1, "a"); _ => (2.5, "b") } }\nk')
        .type
    ).toBe('(n: unknown) -> tuple<real, string>');
  });

  test('a list that holds the same list twice, at each of 30 levels, is typed once per level', () => {
    const ce = new ComputeEngine();
    let t = ce.number(1);
    for (let i = 0; i < 30; i++)
      t = ce.function('List', [t, t], { form: 'raw' });
    const m = ce.function('Match', [
      ce.symbol('c'),
      ce.function('MatchCase', [ce.symbol('_', { canonical: false }), t], {
        form: 'raw',
      }),
    ]);
    expect(m.type.toString()).toBe(
      `tensor<integer^(${Array(30).fill(2).join('x')})>`
    );
  });

  test('a list in a case that binds the name List is a list', () => {
    // The literal `[1]` does not call the capture `List`.
    expect(
      run('let g = (x) => "s"\nlet w = match g { List => [1] }\nw').value
    ).toEqual(['List', 1]);
  });

  test('a list with an element of unknown type makes the result unknown', () => {
    // `n` can be a list.
    expect(
      run('function k(n) { match n { == 0 => [n, 2]; _ => [1, 2] } }\nk').type
    ).toBe('(n: unknown) -> unknown');
    expect(
      run('function k(n) { match n { == 0 => [1/2, 2]; _ => [1, 2] } }\nk').type
    ).toBe('(n: unknown) -> vector<rational^2>');
  });

  test('a list from a match whose case reads a variable, divided by a number, is a list (CE-3297)', () => {
    // The witness of the issue, as written.
    expect(
      run(
        'let n = 3\n' +
          'let c = 1\n' +
          'let w = match c { 1 => [n, 2]; _ => [5, 6] }\n' +
          'let v = [1, 2]\n' +
          'v = w / 5\n' +
          'v'
      ).value
    ).toEqual(['List', ['Rational', 3, 5], ['Rational', 2, 5]]);
  });

  test.each([
    ['a sum in a list', 'match 1 { 1 => [n + 1, 2]; _ => [5, 6] }', 4],
    ['a variable that holds a list', 'match 1 { 1 => a; _ => [5, 6] }', 1],
    ['a later case', 'match 7 { 1 => [5, 6]; _ => [n, 2] }', 3],
  ])('a case that reads a variable: %s (CE-3297)', (_name, source, first) => {
    expect(
      run(
        `let n = 3\nlet a = [1, 2]\nlet w = ${source}\nlet v = [1, 2]\nv = w / 5\nv`
      ).value
    ).toEqual(['List', ['Rational', first, 5], ['Rational', 2, 5]]);
  });

  test('a case that reads a typed parameter or a local has a type (CE-3297)', () => {
    expect(
      run('function f(n: integer) { match n { 1 => [n, 2]; _ => [5, 6] } }\nf')
        .type
    ).toBe('(n: integer) -> vector<integer^2>');
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      'function h(c) { let n = 3; let w = match c { 1 => [n, 2]; _ => [5, 6] }; let v = [1, 2]; v = w / 5; v }\nh(1)'
    );
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.value?.json).toEqual([
      'List',
      ['Rational', 3, 5],
      ['Rational', 2, 5],
    ]);
  });

  test('a local computed from a parameter with no type keeps the result unknown (CE-3297)', () => {
    // `n + 1` types `a` as a number, and `a` is a list in this call.
    expect(
      run(
        'function f(n) { let a = n + 1; let b = match 1 { 0 => 7; _ => a }; b[1] }\nf([1, 2])'
      ).value
    ).toBe(2);
  });

  test('a function whose case reads a variable of the program follows its new declaration (CE-3297)', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'let x = 3\nfunction g(n: integer) { match n { 1 => x; _ => 0 } }\ng(1)'
    );
    const r = executeEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g(1)\nz');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.json).toEqual(['List', 1, 2]);
  });

  test('a case that multiplies a matrix by a vector can be stored in a list (CE-3297)', () => {
    expect(
      run(
        'let L = [[1, 2], [3, 4]]\nlet z = [1]\nz = match 1 { 1 => L * [1, 2]; _ => [1] }\nz'
      ).value
    ).toEqual(['List', 5, 11]);
  });

  test.each([
    ['L + [1, 2]', [2, 3], [5, 6]],
    ['L - [1, 2]', [0, 1], [1, 2]],
  ])(
    'a case that combines a matrix and a vector can be stored in a matrix: %s (CE-3297)',
    (source, row1, row2) => {
      expect(
        run(
          `let L = [[1, 2], [3, 4]]\nlet z = [[1]]\nz = match 1 { 1 => ${source}; _ => [[1]] }\nz`
        ).value
      ).toEqual(['List', ['List', ...row1], ['List', ...row2]]);
    }
  );

  test('a case that reads its own capture is unknown (CE-3297)', () => {
    // The capture `x` is a string, and the variable `x` is an integer.
    expect(
      run(
        'function k(s) { let x = 5; match s { [x] => [x, 2]; _ => [x, 6] } }\nk'
      ).type
    ).toBe('(s: unknown) -> unknown');
    expect(
      run(
        'function k(s) { let x = 5; match s { [x] => [x, 2]; _ => [x, 6] } }\nk(["a"])'
      ).value
    ).toEqual(['List', "'a'", 2]);
  });

  test.each([
    ['integer', 'vector<integer^1>'],
    ['any', 'unknown'],
  ])(
    'a case shared by two matches has the type of each scope: %s (CE-3297)',
    (outer, type) => {
      const ce = new ComputeEngine();
      ce.declare('p', outer);
      const shared = ce.function(
        'MatchCase',
        [
          ce.symbol('_', { canonical: false }),
          ce.function('List', [ce.symbol('p', { canonical: false })], {
            form: 'raw',
          }),
        ],
        { form: 'raw' }
      ).canonical;
      const first = ce.function('Match', [ce.number(1), shared]);
      ce.pushScope();
      ce.declare('p', 'string');
      const second = ce.function('Match', [ce.number(1), shared]);
      ce.popScope();
      expect(first.type.toString()).toBe(type);
      expect(second.type.toString()).toBe('list<string^1>');
    }
  );

  test('a list from a match divided by a number is a list (CE-3128)', () => {
    expect(
      run(
        'let c = 1\n' +
          'let w = match c { 1 => [3, 4]; _ => [5, 6] }\n' +
          'let v = [1, 2]\n' +
          'v = w / 5\n' +
          'v'
      ).value
    ).toEqual(['List', ['Rational', 3, 5], ['Rational', 4, 5]]);
  });

  test('without a case that takes every value, the result is unknown', () => {
    // The value at `n = 3` is `Error("match-no-case", 3)`.
    expect(
      run('function g(n) { match n { == 0 => 1; == 1 => 2 } }\ng').type
    ).toBe('(n: unknown) -> unknown');
    expect(
      run('function g(n) { match n { == 0 => 1; _ if n > 5 => 2 } }\ng').type
    ).toBe('(n: unknown) -> unknown');
    expect(run('function g(n) { match n { == 0 => 1; m => 2 } }\ng').type).toBe(
      '(n: unknown) -> integer'
    );
  });

  test.each([
    // The value can be `Error("match-search-limit", s)`.
    ['Set(a, b, c, ...r)', 'unknown'],
    ['k * ...m', 'unknown'],
    ['[k * ...m, 1]', 'unknown'],
    // The number of matches does not grow with the subject.
    ['a + b', 'integer'],
    ['a - b', 'integer'],
    ['(a + b) * (c + d)', 'integer'],
    ['[h, ...t]', 'integer'],
    // A dictionary pattern (CE-4170).
    ['{x: k * ...m}', 'unknown'],
    ['{x: a + b, y: [h, ...t]}', 'integer'],
  ])(
    'the search for a match that a guard accepts: %s (CE-4168)',
    (pattern, type) => {
      const f = (guard: string) =>
        run(`function f(s) { match s { ${pattern}${guard} => 1; _ => 0 } }\nf`)
          .type;
      expect(f(' if s == 0')).toBe(`(s: unknown) -> ${type}`);
      expect(f('')).toBe('(s: unknown) -> integer');
    }
  );

  test('a call of a function whose result is unknown is not typed nothing', () => {
    // The walk of the body at the call typed each case `nothing`.
    expect(
      run('function f(n) { match n { _ => n * 2 } }\nf(3) + 1').value
    ).toBe(7);
  });
});
