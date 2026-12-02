import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { withoutUnreadLocals } from '../utils';

// CE-2219: a function with no declared signature that calls itself with a
// named argument matches the names against the parameters of its own
// literal. While the body is boxed, the name of the function has no
// parameter names (the recursion knot of `DefineFunction`), so the call was
// `argument-names-unavailable`.

function run(source: string) {
  const ce = new ComputeEngine();
  const r = executeEpsil(ce, source);
  return {
    codes: r.diagnostics.map((d) => d.code),
    value: r.value?.toString(),
  };
}

function check(source: string) {
  // Some programs below declare a local that they never read.
  return withoutUnreadLocals(
    checkEpsil(new ComputeEngine(), source).diagnostics
  ).map((d) => d.code);
}

describe('CE-2219: a named self-call of a function', () => {
  const witness = `function pw(x: real, n: integer) -> real { if n == 0 { 1 } else { x * pw(x, n: n - 1) } }
pw(2, n: 3)`;

  test('the witness runs', () => {
    expect(run(witness)).toEqual({ codes: [], value: '8' });
  });

  test('the witness checks with no diagnostic', () => {
    expect(check(witness)).toEqual([]);
  });

  test('names in another order, with no parameter types', () => {
    expect(
      run(`function pw(x, n) { if n == 0 { 1 } else { x * pw(n: n - 1, x: x) } }
pw(n: 3, x: 2)`)
    ).toEqual({ codes: [], value: '8' });
  });

  test('a parameter with a default that the self-call skips', () => {
    expect(
      run(`function pw(x, k = 1, n = 3) { if n == 0 { k } else { x * pw(n: n - 1, x: x) } }
pw(2)`)
    ).toEqual({ codes: [], value: '8' });
  });

  test('a skipped default that names a constant is not filled', () => {
    // A local of the body has the name of the constant: filled into the
    // self-call, the default would read the local, 9, not 2.
    expect(
      check(`const weight = 2
function f(n, k = weight, z = 0) { let weight = 9; if n == 0 { k } else { f(n - 1, z: 0) } }
f(1)`)
    ).toEqual(['argument-optional-skipped']);
    expect(
      run(`const weight = 2
function f(n, k = weight, z = 0) { let weight = 9; if n == 0 { k } else { f(n: n - 1, k: k) } }
f(1)`)
    ).toEqual({ codes: [], value: '2' });
  });

  test('a mutual recursion with named calls', () => {
    expect(
      run(`function f(a, b) { a - b }
function g(a, b) { if a > 10 { f(b: a, a: b) } else { g(b: b, a: a + 5) } }
g(1, 2)`)
    ).toEqual({ codes: [], value: '-9' });
  });

  test('a later clause of another arity keeps the names of the first', () => {
    expect(
      run(`function f(x, n) { if n == 0 { 1 } else { x * f(x, n: n - 1) } }
function f(x, n, k) { x + n + k }
f(2, 3)`)
    ).toEqual({ codes: [], value: '8' });
  });

  test('a name that the function does not declare', () => {
    expect(
      check(`function pw(x, n) { if n == 0 { 1 } else { x * pw(x, m: n - 1) } }
pw(2, 3)`)
    ).toEqual(['argument-name-unknown']);
  });

  test('a self-call in a later clause has no single list of names', () => {
    expect(
      check(`function f(0) { 1 }
function f(n) { n * f(n: n - 1) }
f(4)`)
    ).toContain('argument-names-unavailable');
  });

  test('the MathJSON route', () => {
    const ce = new ComputeEngine();
    const self = (n: unknown, x: unknown) => [
      'g',
      ['NamedArgument', "'n'", n],
      ['NamedArgument', "'x'", x],
    ];
    const def = ce.box([
      'DefineFunction',
      'g',
      [
        'Function',
        [
          'If',
          ['Equal', 'n', 0],
          1,
          ['Multiply', 'x', self(['Subtract', 'n', 1], 'x')],
        ],
        'x',
        'n',
      ],
    ] as any);
    expect(def.toString()).toBe(
      'DefineFunction(g, (x, n) => If(n == 0, 1, x * g(x, n - 1)))'
    );
    def.evaluate();
    expect(
      ce
        .box(self(3, 2) as any)
        .evaluate()
        .toString()
    ).toBe('8');
  });
});
