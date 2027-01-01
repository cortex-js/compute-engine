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
 *
 * A value that is one of the arguments of that inner application, or a part
 * of one, is accepted also when it holds a free symbol (CE-3162, user
 * decision of 2026-12-16): it does not grow from level to level.
 *
 * An inner application with an argument that is a proper part of the argument
 * of its caller at the same position is accepted, whatever its value is
 * (CE-3798, user decision of 2026-12-20): a recursion that walks down an
 * expression ends.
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
      // `r(2, p)` declines alone: the recursion of `r` is not part of the
      // one of `h`, which counts the list `[r(2, p)]`.
      'function r(n, s) { if n == 0 { s } else { s + r(n - 1, s) } }\nfunction h(n, s) { if n == 0 { length([r(2, s)]) } else { h(n - 1, s) } }\nh(1, p)',
      '1',
    ],
    // CE-3162: the value is an argument of the inner application, or a part
    // of one. The first two programs are the witnesses of the issue.
    [
      'a formula passed on unchanged',
      'function dv(w, n) { if n == 0 { w } else { dv(w, n - 1) } }\n(dv(x^3, 1), dv(5, 1), dv(x^3, 0))',
      '(x^3, 5, x^3)',
    ],
    [
      'a name that is the value of the base case',
      'function j(F, n) { if n == 0 { F } else { j(F, n - 1) } }\nj(a, 1)',
      'a',
    ],
    [
      'a formula passed on through several levels',
      'function j(F, n) { if n == 0 { F } else { j(F, n - 1) } }\nj(x^3 / 3 + sin(x), 5)',
      '1/3 * x^3 + sin(x)',
    ],
    [
      'a name of the argument list, the second argument',
      'function f(n, s) { if n == 0 { s } else { f(n - 1, s) } }\nf(1, p)',
      'p',
    ],
    [
      'an element of a list',
      'function lastOf(ps) { if length(ps) == 1 { first(ps) } else { lastOf(rest(ps)) } }\nlastOf([p, q + 1, r^2])',
      'r^2',
    ],
    [
      'a value of a dictionary',
      'function m(F, n) { if n == 0 { F.b } else { m(F, n - 1) } }\nm({a: p, b: q + 1}, 2)',
      'q + 1',
    ],
    [
      'a formula in a mutual recursion',
      'function ev(n, s) { if n == 0 { s } else { od(n - 1, s) } }\nfunction od(n, s) { if n == 0 { 0 } else { ev(n - 1, s) } }\nev(4, p / 3)',
      '1/3 * p',
    ],
    [
      'a formula that grows once, at the outermost application',
      'function acc(n, s) { if n == 0 { s } else { acc(n - 1, s^2 + x) } }\nacc(1, p)',
      'p^2 + x',
    ],
  ])('%s gives a value', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  test.each([
    [
      'a value that holds the name and is not a part of an argument',
      'function f(n, s) { if n == 0 { s } else { s + f(n - 1, s) } }\nf(2, p)',
      'f(2, p)',
    ],
    [
      'an argument that grows at each level',
      'function acc(n, s) { if n == 0 { s } else { acc(n - 1, s^2 + x) } }\nacc(20, p)',
      'acc(20, p)',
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

  test('a differentiator written with match (CE-3798)', () => {
    const d = `function freeOf(u, v) -> boolean { replaceAll(evaluate(u), Rule(evaluate(v), freshSymbol)) === u }
hold function d(u, bind v) {
  match u {
    = v => 1
    c if freeOf(c, v) => 0
    p + ...rest => d(p, v) + d(rest, v)
    w^n if freeOf(n, v) => n * w^(n - 1) * d(w, v)
    sin(w) => cos(w) * d(w, v)
    _ => RuntimeError("no-rule")
  }
}
`;
    expect(run(d + 'd(sin(x^2), x)')).toBe('2x * cos(x^2)');
    expect(run(d + 'd((x^2 + 1)^5, x)')).toBe('10x * (x^2 + 1)^4');
    expect(run(d + 'd(sin(sin(x)), x)')).toBe('cos(x) * cos(sin(x))');
    // The rest of a sum is a sum of fewer terms.
    expect(run(d + 'd(x^4 + x^3 + x^2 + x, x)')).toBe('4x^3 + 3x^2 + 2x + 1');
  });

  // CE-3798: each recursive call receives a proper part of an argument.
  test.each([
    [
      'the free symbols of an expression',
      'function s(u) { if head(u) === Symbol { [u] } else { flatten(map(w => s(w), [tail(u)])) } }\ns(x * sin(y + z))',
      '[x,y,z]',
    ],
    [
      'the translation of a tree of a sum type',
      `type formula = atom(n: integer) | neg(a: formula) | conj(a: formula, b: formula) | disj(a: formula, b: formula)
function toExpr(f: formula, names: list) {
  match f {
    atom(n) => names[n]
    neg(a) => not toExpr(a, names)
    conj(a, b) => toExpr(a, names) and toExpr(b, names)
    disj(a, b) => toExpr(a, names) or toExpr(b, names)
  }
}
(toExpr(neg(neg(atom(1))), [p]), toExpr(conj(disj(atom(1), neg(atom(2))), atom(3)), [p, q, r]))`,
      '(p, (p || !q) && r)',
    ],
    [
      'calls of a function with no definition',
      'function m(u) { match u { f(a, b) => f(m(b), m(a))\n _ => u } }\nm(f(x, f(y, z)))',
      'f(f(z, y), x)',
    ],
    [
      'the rest of a list',
      'function h(cs, x) { if length(cs) == 0 { 0 } else { first(cs) + x * h(rest(cs), x) } }\nh([1, 2, 3], z)',
      'z * (3z + 2) + 1',
    ],
    [
      'the rest of a list, with two equal recursive calls',
      'function r(l, x) { if length(l) == 0 { x } else { r(rest(l), x) + g(r(rest(l), x)) } }\nr([1, 2], p)',
      'p + g(p) + g(p + g(p))',
    ],
    ...[
      ['most(cs)', 'last(cs)'],
      ['cs[2..]', 'first(cs)'],
      ['slice(cs, 2, -1)', 'first(cs)'],
      ['slice(cs, 2..3)', 'first(cs)'],
      ['take(cs, -2)', 'first(cs)'],
      ['drop(cs, -1)', 'last(cs)'],
    ].map(([slice, element]) => [
      `the slice ${slice}`,
      `function h(cs) { if length(cs) == 1 { g(cs[1]) } else { [${element}, h(${slice})] } }\nh([a, b, c])`,
      slice === 'take(cs, -2)'
        ? 'h([a,b,c])'
        : element === 'last(cs)'
          ? '[c,[b,g(a)]]'
          : '[a,[b,g(c)]]',
    ]),
    [
      'a list without its first element, with symbols',
      'function h(cs) { if length(cs) == 0 { 0 } else { first(cs) + 2 * h(drop(cs, 1)) } }\nh([a, b, c])',
      'a + 2b + 4c',
    ],
    [
      'the operand of a held slice',
      'hold function m(u) { match u { Rest(l) => g(m(l))\n [a, b] => k(m(b), m(a))\n _ => u } }\nm(Rest([p, q]))',
      'g(k(q, p))',
    ],
  ])('a walk down an argument: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  test.each([
    [
      'the argument is not smaller',
      'function f(l, n) { if n == 0 { first(l) } else { x + f([last(l), first(l)], n - 1) } }\nf([p, q], 3)',
      'f([p,q], 3)',
    ],
    [
      'the part is a part of the argument at another position',
      'function f(a, b) { b + f(first([tail(b)]), b) }\nf(sin(x), sin(y))',
      'f(sin(x), sin(y))',
    ],
    [
      'a number that counts down is not a part',
      'function wrap(k: integer, x) { if k == 0 { x } else { [wrap(k - 1, x)] } }\nwrap(2, p)',
      'wrap(2, p)',
    ],
    [
      'a list and a slice of it in turn',
      'hold function f(u, n) { if evaluate(n) == 0 { x } else { match u { Rest(l) => x + 2 * f(l, evaluate(n) - 1)\n l => x + 2 * f(Rest(l), evaluate(n) - 1) } } }\nf([p, q], 3)',
      'f([p,q], 3)',
    ],
  ])('no walk down an argument: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  test('the test for a walk does not evaluate a held argument', () => {
    // The body never reads `u`, so `tick()` never runs.
    expect(
      run(`let count = 0
function tick() scope { count = count + 1; 1 }
hold function f(u, n) { if evaluate(n) == 0 { x + 1 } else { f(u, evaluate(n) - 1) } }
let r = f(drop([p, q], tick()), 1)
count`)
    ).toBe('0');
  });

  test('a walk down an argument on the asynchronous route', async () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'function h(cs, x) { if length(cs) == 0 { 0 } else { first(cs) + x * h(rest(cs), x) } }'
    );
    const call = ce.box(['h', ['List', 1, 2, 3], 'z']);
    expect((await call.evaluateAsync()).toString()).toBe('z * (3z + 2) + 1');
  });

  test('a ground argument with a value that holds a free symbol is unrolled', () => {
    // Unchanged: the test on the value applies only to an application with
    // an argument that holds a free symbol.
    expect(
      run('function g(n) { if n == 0 { x } else { g(n - 1) } }\ng(3)')
    ).toBe('x');
  });

  test('a numeric request', () => {
    expect(
      run(
        'function j(F, n) { if n == 0 { F } else { j(F, n - 1) } }\nN(j(x / 3, 3))'
      )
    ).toMatch(/^0\.3{10,} \* x$/);
    expect(
      run(
        'function ev(n, s) { if n == 0 { s } else { od(n - 1, s) } }\nfunction od(n, s) { if n == 0 { 0 } else { ev(n - 1, s) } }\nN(ev(4, x / 3))'
      )
    ).toMatch(/^0\.3{10,} \* x$/);
  });

  test('an argument that shares its parts is searched once for each part', () => {
    // Each level of the tower holds the previous one twice: 60 levels are
    // 2^60 paths and about 120 distinct nodes.
    const ce = new ComputeEngine();
    ce.assign(
      'k',
      ce.box([
        'Function',
        ['If', ['Equal', 'n', 0], ['First', 's'], ['k', 0, 's']],
        'n',
        's',
      ])
    );
    let tower = ce.box(['List', 'p']);
    for (let i = 0; i < 60; i++) tower = ce.function('List', [tower, tower]);
    const arg = ce.function('List', [ce.symbol('q'), tower]);
    expect(ce.function('k', [1, arg]).evaluate().toString()).toBe('q');
  });

  test('the hash of a dictionary that shares its parts is computed once for each part', () => {
    // As above, with 2^40 paths. The search reads the hash of each part.
    const ce = new ComputeEngine();
    let tower = ce.box(['Dictionary', ['KeyValuePair', "'a'", 'p']]);
    for (let i = 0; i < 40; i++)
      tower = ce.function('Dictionary', [
        ce.function('KeyValuePair', [ce.string('a'), tower]),
        ce.function('KeyValuePair', [ce.string('b'), tower]),
      ]);
    expect(tower.operator).toBe('Dictionary');
    expect(Number.isInteger(tower.hash)).toBe(true);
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
    expect((await ce.box(['k', 2, 'p']).evaluateAsync()).toString()).toBe('p');
    // The value of the inner application is not a part of its arguments.
    ce.assign(
      'v',
      ce.box([
        'Function',
        [
          'If',
          ['Equal', 'n', 0],
          's',
          ['Add', 's', ['v', ['Subtract', 'n', 1], 's']],
        ],
        'n',
        's',
      ])
    );
    expect((await ce.box(['v', 2, 'p']).evaluateAsync()).toString()).toBe(
      'v(2, p)'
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

  test('the cost of a branching recursion that carries a free symbol', () => {
    // Equal recursive applications share one value during the outermost
    // one (CE-4166), so the body runs once for each different `n`, not
    // about 2·fib(n) times.
    const src = (n: number) =>
      `function fib(n, s) { if n < 2 { 1 } else { fib(n - 1, s) + fib(n - 2, s) } }\nfib(${n}, p)`;
    expect(run(src(20))).toBe('10946');
    expect(run(src(30))).toBe('1346269');
  });
});

describe('equal recursive calls run once during an outermost call (CE-4166)', () => {
  const R =
    'function r(l, x) { if length(l) == 0 { x } else { r(rest(l), x) + g(r(rest(l), x)) } }\n';
  const list = (n: number) =>
    `[${Array.from({ length: n }, (_, i) => i + 1).join(', ')}]`;

  /** The value of `src`, and how many times it calls `tick`, a pure host
   * function that gives its argument. */
  function counted(src: string): { value: any; calls: () => number } {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '(number) -> number',
      pure: true,
      evaluate: ([n]) => {
        calls += 1;
        return n;
      },
    });
    return {
      value: (executeEpsil(ce, src) as any).value,
      calls: () => calls,
    };
  }

  // The body of `R`, with a call of `tick` in each application.
  const COUNTED =
    'function r(l, x) { if tick(length(l)) == 0 { x } else { r(rest(l), x) + g(r(rest(l), x)) } }\n';

  test('the program of the issue', () => {
    // `[1..12]` is a list with one element, a range.
    expect(run(R + 'r([1..12], p)')).toBe('p + g(p)');
    // The same program over a list of 12 elements, written two ways. The
    // value is a sum of 13 terms, `p` and `g` of the value of each level.
    for (const l of [list(12), '[...1..12]'])
      for (const x of ['p', '5']) {
        const { value } = counted(R + `r(${l}, ${x})`);
        expect(value.operator).toBe('Add');
        expect(value.nops).toBe(13);
      }
  });

  test.each([
    ['a symbol with no value', 'p'],
    ['a number', '5'],
  ])('the body runs once for each different call: %s', (_, x) => {
    const { value, calls } = counted(COUNTED + `r(${list(12)}, ${x})`);
    expect(value.nops).toBe(13);
    expect(calls()).toBe(13);
  });

  test('number arguments, with a function that has no definition', () => {
    const { value, calls } = counted(
      'function r(n) { if tick(n) == 0 { 1 } else { r(n - 1) + g(r(n - 1)) } }\nr(12)'
    );
    expect(value.nops).toBe(13);
    expect(calls()).toBe(13);
  });

  test.each([
    [
      'a local that holds the argument',
      'function r(n) { if tick(n) == 0 { 1 } else { let k = n - 1; r(k) + 2*r(k) } }\nr(6)',
      '729',
    ],
    [
      'a local that holds a list',
      'function r(l) { if tick(length(l)) == 0 { 1 } else { let k = rest(l); r(k) + 2*r(k) } }\nr([1, 2, 3, 4, 5, 6])',
      '729',
    ],
    [
      'a local that is assigned in a loop',
      'function r(n) { if tick(n) == 0 { 1 } else { let t = 0; for i in 1..2 { t = t + r(n - 1) }; t } }\nr(6)',
      '64',
    ],
  ])('a body with locals: %s (CE-5161)', (_, src, expected) => {
    const { value, calls } = counted(src);
    expect(value.toString()).toBe(expected);
    expect(calls()).toBe(7);
  });

  test.each([
    [
      'it writes a variable outside it',
      'let c = 0\nfunction r(n) scope { c = c + 1; if tick(n) == 0 { 1 } else { let k = n - 1; r(k) + 2*r(k) } }\nr(4)\nc',
      '31',
      31,
    ],
    [
      'it calls a function that does',
      'let c = 0\nfunction h() scope { c = c + 1; c }\nfunction r(n) scope { let d = h(); if tick(n) == 0 { 1 } else { let k = n - 1; r(k) + 2*r(k) } }\nr(4)\nc',
      '31',
      31,
    ],
    [
      'its value is a closure that writes a local',
      'function r(n) { let c = 0; let f = () => { c = c + 1; c }; if tick(n) == 0 { f } else { let k = n - 1; let a = r(k); let b = r(k); a(); a(); let v = b(); () => v } }\nr(1)()',
      '1',
      3,
    ],
    [
      'its value is an array, which can be written',
      'function r(n) { let a: array<number> = arrayFrom([n, 0]); if tick(n) == 0 { a } else { let k = n - 1; let p: array<number> = r(k); p[1] = 99; let q = r(k); q[1] } }\nr(1)',
      '0',
      3,
    ],
  ])(
    'a body with locals runs for each call when %s (CE-5161)',
    (_, src, expected, runs) => {
      const { value, calls } = counted(src);
      expect(value.toString()).toBe(expected);
      expect(calls()).toBe(runs);
    }
  );

  test('a mutual recursion', () => {
    const { calls } = counted(
      'function r(l, x) { if tick(length(l)) == 0 { x } else { s(l, x) + g(s(l, x)) } }\n' +
        `function s(l, x) { r(rest(l), x) }\nr(${list(12)}, p)`
    );
    expect(calls()).toBe(13);
  });

  test('the asynchronous route', async () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, R);
    const value = await ce
      .box(['r', ['List', ...Array.from({ length: 12 }, (_, i) => i)], 'p'])
      .evaluateAsync();
    expect((value as any).nops).toBe(13);
  });

  test('the values are not kept after the outermost call', () => {
    const { value, calls } = counted(
      COUNTED + `[r(${list(3)}, p), r(${list(3)}, p)]`
    );
    expect(value.nops).toBe(2);
    expect(calls()).toBe(8);
  });

  test('a later value of a name is read', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, R);
    const call = ce.box(['r', ['List', 1, 2], 'p']);
    expect(call.evaluate().toString()).toBe('p + g(p) + g(p + g(p))');
    ce.assign('p', 2);
    expect(call.evaluate().toString()).toBe('2 + g(2) + g(2 + g(2))');
  });

  test.each([
    [
      'an exact number and a float with the same value',
      'function f(l, v) { if length(l) == 0 { v } else { [f(rest(l), 1/2), f(rest(l), 0.5)] } }\nf([a], 1)',
      '[1/2,0.5]',
    ],
    [
      'a list and a slice with the same elements',
      'function f(n, v) { if n == 0 { head(v) } else { [f(n - 1, rest([1, 2])), f(n - 1, [2]), f(n - 1, most([2, 3]))] } }\nf(1, [1])',
      '["Rest","List","Most"]',
    ],
    [
      'two different functions',
      'function f(l, h) { if length(l) == 0 { h(1) } else { [f(rest(l), w => w + first(l)), f(rest(l), w => w * first(l))] } }\nf([3, 5], w => w)',
      '[[6,5],[6,5]]',
    ],
    [
      'two dictionaries with their entries in another order',
      'function f(n, d) { if n == 0 { keys(d) } else { [f(n - 1, {a: 1, b: 2}), f(n - 1, {b: 2, a: 1})] } }\nf(1, {a: 1})',
      '[["a","b"],["b","a"]]',
    ],
    [
      'two different names',
      'function f(l, x) { if length(l) == 0 { x } else { [f(rest(l), p), f(rest(l), q)] } }\nf([1], p)',
      '[p,q]',
    ],
  ])('different calls do not share a value: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  test('a held argument with an effect is evaluated in each call', () => {
    const ce = new ComputeEngine();
    let draws = 0;
    ce.declare('draw', {
      signature: '() -> number',
      pure: false,
      evaluate: () => ce.number((draws += 1)),
    });
    const { value } = executeEpsil(
      ce,
      'function f(l, hold e) { if length(l) == 0 { e } else { [f(rest(l), e), f(rest(l), e)] } }\nf([1], draw())'
    ) as any;
    expect(value.toString()).toBe('[1,2]');
  });

  test('a body that draws a random number runs for each call', () => {
    const ce = new ComputeEngine();
    let draws = 0;
    ce.declare('draw', {
      signature: '() -> number',
      pure: false,
      evaluate: () => ce.number((draws += 1)),
    });
    executeEpsil(
      ce,
      'function f(l, x) { if length(l) == 0 { draw() } else { [f(rest(l), x), f(rest(l), x)] } }'
    );
    ce.box(['f', ['List', 1, 2], 'p']).evaluate();
    expect(draws).toBe(4);
  });
});
