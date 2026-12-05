/**
 * A recursive function that passes a free symbol on to its recursive call
 * (CE-2062, user decision of 2026-12-04).
 *
 * A recursive definition is not unrolled symbolically (`SymbolicRecursion`,
 * `function-utils.ts`). An application inside another application of the
 * same function literal, with an argument that holds a free symbol, declines
 * the outermost application only when its VALUE holds a free symbol too.
 * Before, the free symbol in the argument was enough, so `h(1, p)` below
 * stayed `h(1, p)`, although its value `1` holds no symbol.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

function run(src: string): string {
  const ce = new ComputeEngine();
  return String((executeEpsil(ce, src) as any).value);
}

describe('a recursion that passes a free symbol on', () => {
  test.each([
    [
      'a name passed on unchanged',
      'function h(n, s) { if n == 0 { 1 } else { h(n - 1, s) } }\nh(1, p)',
      '1',
    ],
    [
      'a list of names',
      'function cnt(ps) { if length(ps) == 0 { 1 } else { 2 * cnt(rest(ps)) } }\ncnt([p1])',
      '2',
    ],
    [
      'a list of names, recursive calls in a loop',
      'function cnt(ps) { if length(ps) == 0 { 1 } else { let t = 0; for k in 1..2 { t = t + cnt(rest(ps)) }; t } }\ncnt([p1, p2])',
      '4',
    ],
    [
      'mutual recursion',
      'function ev(n, s) { if n == 0 { 1 } else { od(n - 1, s) } }\nfunction od(n, s) { if n == 0 { 0 } else { ev(n - 1, s) } }\nev(3, p)',
      '0',
    ],
    [
      'an independent recursion that declines inside it',
      // `r(1, p)` declines alone: the recursion of `r` is not part of the
      // one of `h`, which counts the list `[r(1, p)]`.
      'function r(n, s) { if n == 0 { s } else { r(n - 1, s) } }\nfunction h(n, s) { if n == 0 { length([r(1, s)]) } else { h(n - 1, s) } }\nh(1, p)',
      '1',
    ],
  ])('%s gives a value', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  test.each([
    [
      'a value that holds the name',
      'function f(n, s) { if n == 0 { s } else { f(n - 1, s) } }\nf(1, p)',
      'f(1, p)',
    ],
    [
      'a value that grows at each level',
      'function S(x, y, r) { x * r + y }\nfunction R(i, x, y) { if i == 0 { x } else { R(i - 1, x, y) + 0.5 * S(x, y, R(i - 1, x, y)) } }\nR(8, x, y)',
      'R(8, x, y)',
    ],
    [
      'a recursion with no base case, at the recursion limit',
      'function u(n, s) { u(n + 1, s) }\nu(1, p)',
      'u(1, p)',
    ],
    [
      'a mutual recursion, at its outermost application',
      'function g(n, x) { if n == 0 { 0 } else { x + k(n - 1, x) } }\nfunction k(n, x) { if n == 0 { 0 } else { x + g(n - 1, x) } }\ng(4, x)',
      'g(4, x)',
    ],
  ])('%s still declines', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  test('a ground argument with a value that holds a free symbol is unrolled', () => {
    // Unchanged: the test on the value applies only to an application with
    // an argument that holds a free symbol.
    expect(
      run('function g(n) { if n == 0 { x } else { g(n - 1) } }\ng(3)')
    ).toBe('x');
  });

  test('the asynchronous route', async () => {
    const ce = new ComputeEngine();
    ce.assign(
      'h',
      ce.box([
        'Function',
        ['If', ['Equal', 'n', 0], 1, ['h', ['Subtract', 'n', 1], 's']],
        'n',
        's',
      ])
    );
    ce.assign(
      'k',
      ce.box([
        'Function',
        ['If', ['Equal', 'n', 0], 's', ['k', ['Subtract', 'n', 1], 's']],
        'n',
        's',
      ])
    );
    expect((await ce.box(['h', 2, 'p']).evaluateAsync()).toString()).toBe('1');
    expect((await ce.box(['k', 2, 'p']).evaluateAsync()).toString()).toBe(
      'k(2, p)'
    );
    // A recursion with no base case declines at the recursion limit.
    ce.assign('u', ce.box(['Function', ['u', ['Add', 'n', 1], 's'], 'n', 's']));
    expect((await ce.box(['u', 1, 'p']).evaluateAsync()).toString()).toBe(
      'u(1, p)'
    );
  });

  test('a mutual recursion on the asynchronous route', async () => {
    const ce = new ComputeEngine();
    const dispatch = (callee: string) =>
      ce.box([
        'Function',
        [
          'Which',
          ['Equal', 'n', 0],
          0,
          'True',
          ['Add', 'x', [callee, ['Subtract', 'n', 1], 'x']],
        ],
        'n',
        'x',
      ]);
    ce.declare('g', '(number, number) -> number');
    ce.declare('k', '(number, number) -> number');
    ce.assign('g', dispatch('k'));
    ce.assign('k', dispatch('g'));
    expect((await ce.box(['g', 4, 2]).evaluateAsync()).toString()).toBe('8');
    expect((await ce.box(['g', 4, 'x']).evaluateAsync()).toString()).toBe(
      'g(4, x)'
    );
  });

  test(
    'the cost of a branching recursion that carries a free symbol',
    () => {
      // The application memo keys on number arguments only, so each
      // application of `fib(n, p)` runs its body: about 2·fib(n)
      // applications. Measured on 2026-12-05 (Windows box, one process):
      // n = 20 about 1 s, n = 25 about 7.5 s, n = 30 about 78 s to 98 s.
      // Before CE-2062 the call declined at the first recursive application.
      // The standard run uses n = 20, so that it stays short; a run with
      // `CE_PERF=1` also runs n = 30.
      const src = (n: number) =>
        `function fib(n, s) { if n < 2 { 1 } else { fib(n - 1, s) + fib(n - 2, s) } }\nfib(${n}, p)`;
      expect(run(src(20))).toBe('10946');
      if (process.env.CE_PERF === '1') expect(run(src(30))).toBe('1346269');
    },
    process.env.CE_PERF === '1' ? 600_000 : undefined
  );
});
