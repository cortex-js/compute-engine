import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// CE-2280: a function statement in a block declares a local whose type is
// the signature that its literal writes, with the names of its parameters
// (`writtenSignatureOf()`). A literal that wrote no type gave the bare
// `function`, which gives no parameter names, so a named call of the local
// was `argument-names-unavailable`.

function run(source: string) {
  const ce = new ComputeEngine();
  const r = executeEpsil(ce, source);
  return {
    codes: r.diagnostics.map((d) => d.code),
    value: r.value?.toString(),
  };
}

describe('CE-2280: a named call of a local function with no parameter types', () => {
  test('the witness runs', () => {
    expect(
      run(`function outer(a) { function pw(x, n) { if n == 0 { 1 } else { x * pw(x, n - 1) } }; pw(a, n: 2) }
outer(3)`)
    ).toEqual({ codes: [], value: '9' });
  });

  test('the witness checks with no diagnostic', () => {
    expect(
      checkEpsil(
        new ComputeEngine(),
        `function outer(a) { function pw(x, n) { if n == 0 { 1 } else { x * pw(x, n - 1) } }; pw(a, n: 2) }
outer(3)`
      ).diagnostics.map((d) => d.code)
    ).toEqual([]);
  });

  test('a named self-call in the body of the local', () => {
    expect(
      run(`function outer(a) { function pw(x, n) { if n == 0 { 1 } else { x * pw(n: n - 1, x: x) } }; pw(a, 2) }
outer(3)`)
    ).toEqual({ codes: [], value: '9' });
  });

  test('names in another order, in a do block', () => {
    expect(run('do { function g(p, q) { p - q }; g(q: 1, p: 10) }')).toEqual({
      codes: [],
      value: '9',
    });
  });

  test('named arguments for parameters with defaults', () => {
    expect(
      run(`function outer(a) { function f(x, k = 1, y = 2) { x + k + y }; f(a) + f(a, y: 5, k: 4) }
outer(3)`)
    ).toEqual({ codes: [], value: '18' });
  });

  test('a named argument after a skipped default', () => {
    expect(
      run(`function outer(a) { function f(x, k = 1, y = 2) { x + k + y }; f(a, y: 5) }
outer(3)`)
    ).toEqual({ codes: [], value: '9' });
  });

  test('a positional call with fewer arguments is a partial application', () => {
    expect(
      run('do { function g(x, y) { x + y }; let h = g(1); h(2) }')
    ).toEqual({ codes: [], value: '3' });
  });

  test('a wildcard parameter has no name', () => {
    expect(run('do { function f(_, x) { x }; f(_: 1, x: 2) }').codes).toEqual([
      'argument-name-unknown',
    ]);
    expect(run('do { function f(_, x) { x }; f(1, x: 2) }')).toEqual({
      codes: [],
      value: '2',
    });
  });

  test('a local that an assignment writes gives no names', () => {
    // The assignment can give the local a function with other names, so
    // the names of the literal are not a contract of the local.
    expect(
      run(`function outer(a) { function sq(x) { x * x }; sq = (p) => p + 1; sq(x: a) }
outer(3)`).codes
    ).toContain('argument-names-unavailable');
  });

  test('a named call between two local functions', () => {
    expect(
      run(`function parity(n) {
  function isEven(k) { if k == 0 { true } else { isOdd(k: k - 1) } }
  function isOdd(k) { if k == 0 { false } else { isEven(k: k - 1) } }
  isEven(k: n)
}
parity(10)`)
    ).toEqual({ codes: [], value: '"True"' });
  });

  test('a positional call and a list argument are unchanged', () => {
    expect(
      run(`function outer(n) { function d(t) { 2 * t }; [d(n), d([1, 2])] }
outer(3)`)
    ).toEqual({ codes: [], value: '[6,[2,4]]' });
  });

  test('a name that is not a parameter is still an error', () => {
    expect(
      run(`function outer(a) { function sq(x) { x * x }; sq(y: a) }
outer(3)`).codes
    ).toContain('argument-name-unknown');
  });
});
