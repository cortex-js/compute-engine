import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// The static type of a `Match` is the join of the types of its case bodies.
// The bodies are raw, so a body that is not a literal (a number, a string, or
// a list or a tuple of literals) makes the `Match` `unknown` (CE-1731).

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

  test('a case that is not a literal makes the result unknown', () => {
    const half =
      'function half(s: string, t: real) { match s { == "a" => t / 2; _ => 0 } }\n';
    expect(run(half + 'half').type).toBe('(s: string, t: real) -> unknown');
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

  test('a case that binds the name List does not type its list', () => {
    // The body `[1]` calls the capture `List`, here `g`: its value is `g(1)`.
    expect(
      run('let g = (x) => "s"\nlet w = match g { List => [1] }\nw').value
    ).toBe("'s'");
    expect(run('function k(n) { match n { List => [1] } }\nk').type).toBe(
      '(n: unknown) -> unknown'
    );
    expect(run('function k(n) { match n { Tuple => (1, 2) } }\nk').type).toBe(
      '(n: unknown) -> unknown'
    );
  });

  test('a list with an element that is not a literal makes the result unknown', () => {
    // `n` can be a list, and `1/2` is not a literal in a raw body.
    expect(
      run('function k(n) { match n { == 0 => [n, 2]; _ => [1, 2] } }\nk').type
    ).toBe('(n: unknown) -> unknown');
    expect(
      run('function k(n) { match n { == 0 => [1/2, 2]; _ => [1, 2] } }\nk').type
    ).toBe('(n: unknown) -> unknown');
  });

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

  test('a call of a function whose result is unknown is not typed nothing', () => {
    // The walk of the body at the call typed each case `nothing`.
    expect(
      run('function f(n) { match n { _ => n * 2 } }\nf(3) + 1').value
    ).toBe(7);
  });
});
