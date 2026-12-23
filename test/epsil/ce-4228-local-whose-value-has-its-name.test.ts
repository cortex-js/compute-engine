import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

describe('CE-4228: a local whose value has a symbol with its name', () => {
  test.each([
    ['D(t^2, t)', 't + 1', '2(t + 1)'],
    ['D(t^2, t)', 't^2', '2t^2'],
    ['D(D(t^3, t), t)', 't + 1', '6(t + 1)'],
    ['D(t*u^2, u)', 't + 1', '2u * (t + 1)'],
    ['integrate(t*u, (u, 0, 1))', 't + 1', '1/2 * (t + 1)'],
    ['limit(t*u, u, 2)', 't + 1', '2(t + 1)'],
    ['series(t*u, u)', 't + 1', 'u * (t + 1)'],
    ['solve(t*u == 2, u)', 't + 1', '[2 / (t + 1)]'],
    ['[D(t^2, t) for k in 1..1]', 't + 1', '[2(t + 1)]'],
    ['if q > 0 { t } else { 0 }', 't + 1', 'If(0 < q, {t + 1}, {0})'],
    ['HoldValues(t + 1, t)', 't + 1', 't + 1'],
  ])('%s with t = %s', (body, argument, expected) => {
    expect(run(`function g(c) { let t = c; ${body} }\ng(${argument})`)).toBe(
      expected
    );
  });

  test('a call in the value with the name of the local', () => {
    expect(run('function g(c) { let f = c; D(f*u^2, u) }\ng(f(x) + 1)')).toBe(
      '2u * (f(x) + 1)'
    );
    expect(run('function g(c) { let Add = c; D(Add*u^2, u) }\ng(x + 1)')).toBe(
      '2u * (x + 1)'
    );
  });

  test('the index of a comprehension', () => {
    expect(run('[[D(w^2, w) for k in 1..1] for w in [w + 1, w^2, 5]]')).toBe(
      '[[2(w + 1)],[2w^2],[10]]'
    );
  });

  test('a stored value keeps the value at the assignment', () => {
    expect(
      run(
        'function g(c) { let k = c; let r = D(k*u^2, u); k = 9; r }\ng(k + 1)'
      )
    ).toBe('2u * (k + 1)');
    expect(
      run(
        'function g(c) { let k = c; let L = map(j => k*j, 1..oo); k = 9; L[2] }\ng(k + 1)'
      )
    ).toBe('2(k + 1)');
  });

  test.each([
    ['k = k + 1; k', 'k + 2'],
    ['k = k + 1; k = k + 1; (k, k)', '(k + 3, k + 3)'],
    ['let s = k; k = 9; s', 'k + 1'],
    ['let s = 2*k; s', '2(k + 1)'],
  ])('let k = k + 1; %s: the outer k is not replaced', (rest, expected) => {
    expect(run(`do { let k = k + 1; ${rest} }`)).toBe(expected);
  });

  test('a declared global with the name of the local', () => {
    const ce = new ComputeEngine();
    ce.declare('k', 'number');
    const body = [
      'Block',
      ['Declare', 'k', "'any'"],
      ['Assign', 'k', 'c'],
      ['Assign', 'k', ['Add', 'k', 1]],
      'k',
    ];
    const call = ce.box(['Apply', ['Function', body, 'c'], ['Add', 'k', 1]]);
    expect(call.evaluate().toString()).toBe('k + 2');
  });

  test('a loop that changes the local', () => {
    expect(
      run(
        'function g(c) { let k = c; let r = 0; for i in 1..2 { r = r + D(k*u, u); k = k + 1 }; r }\ng(k)'
      )
    ).toBe('2k + 1');
  });

  test('a returned function', () => {
    expect(
      run('function g(c) { let k = c; z => limit(k*u*z, u, 2) }\ng(k + 1)(3)')
    ).toBe('6(k + 1)');
  });
});
