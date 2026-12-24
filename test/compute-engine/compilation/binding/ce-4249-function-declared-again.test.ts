/**
 * CE-4249: a program declares again, with `let` or `const`, a function that an
 * earlier program made with `function`. A function made before calls the new
 * one, in the interpreter and in the compiled code.
 */
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { checkEpsil, executeEpsil } from '../../../../src/epsil.js';

const F = 'function f(x: real) { x + 1 }\n';
const G = 'function g(u: real) { f(u) }';
const F100 = 'let f = (x: real) => x + 100';

/** The text of the value of each program, run in order on one engine. */
function run(ce: ComputeEngine, ...programs: string[]): string {
  let last = '';
  for (const program of programs) {
    const { value, diagnostics } = executeEpsil(ce, program);
    expect(diagnostics).toEqual([]);
    last = value.toString();
  }
  return last;
}

/** The interpreter's value of `g(1)`, synchronous and asynchronous, and the
 * value of the compiled `g(t)` at `t = 1`. */
async function values(...programs: string[]): Promise<unknown[]> {
  const ce = new ComputeEngine();
  ce.declare('t', 'real');
  run(ce, ...programs);
  return [
    ce.box(['g', 1]).evaluate().json,
    (await ce.box(['g', 1]).evaluateAsync()).json,
    compile(ce.box(['g', 't']), { fallback: false }).run!({ t: 1 }),
  ];
}

describe('CE-4249: A FUNCTION IS DECLARED AGAIN AS A VARIABLE', () => {
  test('the witness', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    executeEpsil(
      ce,
      'function f(x: real) { x + 1 }\nfunction g(u: real) { f(u) }'
    );
    const { value } = executeEpsil(ce, 'let f = (x: real) => x + 100\ng(1)');
    expect(value.json).toBe(101);
    expect(
      compile(ce.box(['g', 't']), { fallback: false }).run!({ t: 1 })
    ).toBe(101);
  });

  test('the witness of a callback', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function f(x) { x + 1 }\nfunction g() { map(f, [1]) }');
    executeEpsil(ce, 'let f = (x) => x + 100');
    expect(ce.box(['g']).evaluate().toString()).toBe('[101]');
    // With no folding, so that the callback is lowered.
    const options = { fallback: false, constantFold: false };
    expect(compile(ce.box(['g']), options).run!()).toEqual([101]);
  });

  test.each([
    ['a constant', [F + G, 'const f = (x: real) => x + 100']],
    ['three declarations', [F + G, 'let f = (x: real) => 5x', F100]],
    [
      'a function, a variable, a function',
      [F + G, 'let f = (x: real) => 5x', 'function f(x: real) { x + 100 }'],
    ],
    [
      'an assignment after the declaration',
      [F + G, 'let f = (x: real) => 5x', 'f = (x: real) => x + 100'],
    ],
    [
      'a call through another function',
      [F + 'function k(u: real) { f(u) }\nfunction g(u: real) { k(u) }', F100],
    ],
    [
      'a branch',
      [F + 'function g(u: real) { if u > 0 { f(u) } else { 0 } }', F100],
    ],
    ['a pipe', [F + 'function g(u: real) { u |> f }', F100]],
    ['a control: a function again', [F + G, 'function f(x: real) { x + 100 }']],
  ])('%s', async (_name, programs) => {
    expect(await values(...programs)).toEqual([101, 101, 101]);
  });

  test('an expression that the host made before the declaration', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    run(ce, F);
    const call = ce.box(['f', 't']);
    const callback = ce.box(['Map', 'f', ['List', 1]]);
    run(ce, F100);
    expect(compile(call, { fallback: false }).run!({ t: 1 })).toBe(101);
    expect(callback.evaluate().toString()).toBe('[101]');
  });

  test.each([
    ['let f = f(1)\nf', '2'],
    ['let f = map(f, [1, 2])\nf', '[2,3]'],
    ['let f = g(1)\nf', '2'],
    ['let f = f\nf(1)', '2'],
    ['let r = g(1)\nlet f = (x: real) => x + 100\n[r, g(1)]', '[2,101]'],
  ])('the initializer reads the earlier function: %s', (program, value) => {
    expect(run(new ComputeEngine(), F + G, program)).toBe(value);
  });

  // Until the last declaration gives its value, a call made before reads the
  // definition just before it, not the first one.
  test.each([
    ['function f(x: real) { x + 1 }\n'],
    ['let f = (x: real) => x + 1\n'],
  ])('a third declaration, after %s', (first) => {
    const programs = [first + G, F100];
    expect(run(new ComputeEngine(), ...programs, 'let f = g(1)\nf')).toBe(
      '101'
    );
    expect(
      run(
        new ComputeEngine(),
        ...programs,
        'let r = g(1)\nlet f = (x: real) => x + 200\n[r, g(1)]'
      )
    ).toBe('[101,201]');
  });

  test.each([
    ['a variable', 'let h = f', 'h(1)', '2'],
    ['a list', 'let h = [f]', 'h[1](1)', '2'],
    [
      'a function made with it',
      'function w(k) { (x: real) => k(x) * 10 }\nlet h = w(f)',
      'h(1)',
      '20',
    ],
    ['a comprehension', 'let h = [f(x) for x in 1..3]', 'h', '[2,3,4]'],
    ['a lazy map', 'const h = map(f, [1, 2])', 'h', '[2,3]'],
    [
      'a lazy map through another function',
      G + '\nlet h = map(x => g(x) + 1, [1, 2])',
      'h',
      '[3,4]',
    ],
  ])('%s keeps the earlier function', (_name, store, read, value) => {
    const ce = new ComputeEngine();
    expect(run(ce, F + store, F100, read)).toBe(value);
  });

  test.each([
    ['let q = h\nq(1)', '2'],
    ['let (a, b) = (h, 5)\na(1)', '2'],
    ['function k(x: real) { let q = h; q(x) }\nk(1)', '2'],
  ])('a copy of a stored function: %s', (program, value) => {
    const ce = new ComputeEngine();
    expect(run(ce, F + 'let h = f', F100, program)).toBe(value);
  });

  test.each(['let', 'const'])('a captured map survives a new %s', (kind) => {
    const ce = new ComputeEngine();
    const store =
      F +
      'let ys = map(f, 1..3)\nfunction make(xs) { () => xs[1] }\n' +
      'let h = make(ys)\nlet before = h()';
    expect(
      run(
        ce,
        store,
        kind + ' f = (x: real) => x + 100',
        '[before, h(), ys[1], f(1)]'
      )
    ).toBe('[2,2,2,101]');
  });

  test('a captured local keeps its comprehension through another closure', () => {
    const ce = new ComputeEngine();
    const store =
      F +
      'function make() { let ys = [f(x) for x in 1..3]; () => ys[1] }\n' +
      'function wrap(k) { () => k() }\nlet h = wrap(make())';
    expect(run(ce, store, F100, 'h()')).toBe('2');
  });

  test('closures in a list share the captured map', () => {
    const ce = new ComputeEngine();
    const store =
      F +
      'function make(xs) { [() => xs[1], () => xs[2]] }\n' +
      'let pair = make(map(f, 1..3))';
    expect(run(ce, store, F100, '[pair[1](), pair[2]()]')).toBe('[2,3]');
  });

  test('a stored collection that the same program declares again', () => {
    const ce = new ComputeEngine();
    const ys = 'let ys = [f(x) for x in 1..3]';
    expect(run(ce, F + ys, F100 + '\nlet ys = ys[1]\nys')).toBe('2');
  });

  // A long or an infinite collection is not listed: the declaration returns at
  // once. A callback given by its name keeps the earlier function, also in a
  // copy of the view.
  test.each([
    ['let', '1..10^9'],
    ['const', '1..10^9'],
    ['let', '1..oo'],
  ])('a long lazy map, replaced by a %s: %s', (kind, source) => {
    const ce = new ComputeEngine();
    const again = `${kind} f = (x: real) => x + 100`;
    const programs = [F + `let ys = map(f, ${source})`, again];
    expect(run(ce, ...programs, 'ys[1]')).toBe('2');
    expect(run(ce, 'let zs = ys\nzs[1]')).toBe('2');
  });

  test('a declaration with no value, then an assignment', () => {
    const ce = new ComputeEngine();
    const later = 'let f\nf = (x: real) => x + 100';
    expect(run(ce, F + 'let ys = map(f, [1, 2])', later, 'ys')).toBe('[2,3]');
    expect(run(ce, 'f(1)')).toBe('101');
  });

  test('the symbolic operators read the stored function', () => {
    const ce = new ComputeEngine();
    run(
      ce,
      'function f(x: real) { x^2 }\nlet h = f',
      'let f = (x: real) => x^3'
    );
    expect(run(ce, 'D(h(x), x)')).toBe('2x');
    expect(run(ce, 'integrate(h(x), (x, 0, 1))')).toBe('1/3');
    expect(run(ce, 'solve(h(x) == 4, x)')).toBe('[2,-2]');
  });

  test('a stored collection with an element that has no value', () => {
    const deep =
      'function deep(n: integer) { if n < 1 { 0 } else { deep(n - 1) + 1 } }\n';
    const ys = 'let ys = map(deep, [1, 100000])\n';
    const ce = new ComputeEngine();
    expect(run(ce, deep + ys + F, F100, 'f(1)')).toBe('101');
    expect(run(ce, 'let deep = (n: integer) => n + 100\ndeep(1)', 'f(1)')).toBe(
      '101'
    );
  });

  test('the new function wraps the earlier one', () => {
    const ce = new ComputeEngine();
    const wrap = 'function wrap(k) { (x: real) => k(x) * 10 }\n';
    expect(
      run(ce, F + 'let h = f', 'let f = (x: real) => h(x) + 10', 'f(1)')
    ).toBe('12');
    expect(
      run(
        new ComputeEngine(),
        F + 'function w(k) { (x: real) => { let q = k; q(x) * 10 } }',
        'let f = w(f)\nf(1)'
      )
    ).toBe('20');
    expect(
      run(new ComputeEngine(), F + wrap + G, 'let f = wrap(f)\nf(1)')
    ).toBe('20');
    expect(
      run(
        new ComputeEngine(),
        F + wrap + G,
        'let f = wrap(f)',
        'let f = wrap(f)',
        '[f(1), g(1)]'
      )
    ).toBe('[200,200]');
  });

  // The operands of the call in `g` were put in order for the first function.
  test.each([
    [
      'another default',
      'function f(x: real, k: real = 2) { x * k }\nfunction g(u: real) { f(u) }',
      'let f = (x: real, k: real = 5) => x * k + 100',
      105,
    ],
    [
      'fewer parameters',
      'function f(x: real, k: real = 2) { x * k }\nfunction g(u: real) { f(u) }',
      F100,
      101,
    ],
    [
      'named arguments in another order',
      'function f(x: real, k: real) { x - k }\nfunction g(u: real) { f(k: 3, x: u) }',
      'let f = (k: real, x: real) => x - k',
      -2,
    ],
    [
      'named arguments in another order, a function again',
      'function f(x: real, k: real) { x - k }\nfunction g(u: real) { f(k: 3, x: u) }',
      'function f(k: real, x: real) { x - k }',
      -2,
    ],
  ])('a new function with %s', (_name, before, after, value) => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    run(ce, before, after);
    expect(ce.box(['g', 1]).evaluate().json).toBe(value);
    expect(() => compile(ce.box(['g', 't']), { fallback: false })).toThrow(
      'whose new definition has other parameters'
    );
  });

  test('a variable that holds no function', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, F + G);
    expect(executeEpsil(ce, 'let f = 3\nf + 2').value.json).toBe(5);
    expect(ce.box(['g', 1]).evaluate().json).not.toBe(2);
  });

  test('a refused or a checked declaration replaces nothing', () => {
    const ce = new ComputeEngine();
    run(ce, F + G);
    checkEpsil(ce, F100);
    expect(ce.box(['g', 1]).evaluate().json).toBe(2);
    const { diagnostics } = executeEpsil(ce, 'let f: string = 3');
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(ce.box(['g', 1]).evaluate().json).toBe(2);
    expect(run(ce, F100, 'g(1)')).toBe('101');
  });

  test('the callers have the effects of the new function', () => {
    const ce = new ComputeEngine();
    run(ce, F + G + '\nfunction k(u: real) { g(u) }');
    expect(ce.box(['k', 1]).isPure).toBe(true);
    run(ce, 'let f = (x: real) => x + Random()');
    expect([ce.box(['g', 1]).isPure, ce.box(['k', 1]).isPure]).toEqual([
      false,
      false,
    ]);
    run(ce, F100);
    expect([ce.box(['g', 1]).isPure, ce.box(['k', 1]).isPure]).toEqual([
      true,
      true,
    ]);
  });
});
