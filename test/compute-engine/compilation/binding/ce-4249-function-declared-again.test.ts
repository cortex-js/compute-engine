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

// The new function is written in the binding record that the name has already.
describe('CE-4599: A STORED FUNCTION, AFTER A NEW FUNCTION STATEMENT OR AN ASSIGNMENT', () => {
  const WRAP = 'function wrap(k) { (x: real) => k(x) * 10 }\n';
  const AGAIN = 'function f(x: real) { x + 100 }';
  const ASSIGNED = 'f = (x: real) => x + 100';

  test('the witness', () => {
    const ce = new ComputeEngine();
    expect(run(ce, F + 'let h = f', AGAIN + '\nh(1)')).toBe('2');
    expect(run(ce, 'f(1)')).toBe('101');
  });

  test('the witness with a function that calls the stored one', () => {
    const ce = new ComputeEngine();
    expect(run(ce, F + 'let h = f', 'f = (x: real) => h(x) * 10', 'f(1)')).toBe(
      '20'
    );
  });

  test.each([
    ['a variable', 'let h = f', 'h(1)', '2'],
    ['a constant', 'const h = f', 'h(1)', '2'],
    ['a list', 'let h = [f]', 'h[1](1)', '2'],
    ['a dictionary', 'let h = {a: f}', 'h.a(1)', '2'],
    ['a function made with it', WRAP + 'let h = wrap(f)', 'h(1)', '20'],
    ['two wrappers', WRAP + 'let h = wrap(wrap(f))', 'h(1)', '200'],
    [
      'a function that returns a function',
      'function two(k) { () => (x: real) => k(x) * 10 }\nlet p = two(f)',
      'let h = p()\nh(1)',
      '20',
    ],
    ['a copy', 'let h = f', 'let q = h\nq(1)', '2'],
    ['a callback', 'let h = f', 'map(h, [1, 2])', '[2,3]'],
    ['a derivative', WRAP + 'let h = wrap(f)', 'D(h(x), x)', '10'],
  ])('%s keeps the earlier function', (_name, store, read, value) => {
    for (const again of [AGAIN, ASSIGNED])
      expect(run(new ComputeEngine(), F + store, again, read)).toBe(value);
  });

  // `Derivative` reads the function by its name: the name must resolve to the
  // function that the value keeps.
  test('Derivative of a stored function is that of the earlier function', () => {
    const cube = 'function f(x: real) { x^3 }\n';
    for (const again of [
      'function f(x: real) { x^2 }',
      'f = (x: real) => x^2',
      'let f = (x: real) => x^2',
    ]) {
      const ce = new ComputeEngine();
      run(ce, cube + 'let h = f\nlet hs = [f]', again);
      expect(
        run(ce, '[Derivative(h)(2), Derivative(h, 2)(2), Derivative(hs[1])(2)]')
      ).toBe('[12,12,12]');
      expect(run(ce, 'Derivative(f)(2)')).toBe('4');
    }
    const ce = new ComputeEngine();
    run(
      ce,
      'function f(x: real, y: real) { x^2 * y }\nlet h = f',
      'function f(x: real, y: real) { 7 * x * y }'
    );
    expect(
      run(ce, '[Derivative(h, 1, 0)(3, 5), Derivative(f, 1, 0)(3, 5)]')
    ).toBe('[30,35]');
  });

  test('a stored function with several clauses', () => {
    const clauses =
      'function f(0) { 10 }\nfunction f(n: integer) { n }\nlet h = f';
    for (const again of ['function f(0) { 99 }', 'f = (n) => 7'])
      expect(run(new ComputeEngine(), clauses, again, '[h(0), h(1)]')).toBe(
        '[10,1]'
      );
  });

  test.each([
    ['one time', [F + WRAP + 'f = wrap(f)'], 20],
    ['two times', [F + WRAP, 'f = wrap(f)', 'f = wrap(f)'], 200],
    ['in a loop', [F + WRAP + 'for i in 1..3 { f = wrap(f) }'], 2000],
    [
      'in both operands',
      [F + 'function comp(a, b) { (x: real) => a(b(x)) }\nf = comp(f, f)'],
      3,
    ],
    // The body calls the new `f` and the earlier one.
    [
      'and a recursive call',
      [
        F +
          'function mk(k) { (x: real) => if x > 50 { x } else { f(x + 109) + k(0) } }',
        'f = mk(f)',
      ],
      111,
    ],
  ])('a function that wraps itself: %s', async (_name, programs, value) => {
    expect(await values(...programs, G)).toEqual([value, value, value]);
  });

  test.each([
    ['the earlier and the new function', AGAIN, 121],
    ['the same function again', 'function f(x: real) { x + 1 }', 22],
  ])('compiled code calls %s', async (_name, again, value) => {
    const g = 'function g(u: real) { h(u) + f(u) }';
    expect(await values(F + WRAP + 'let h = wrap(f)\n' + g, again)).toEqual([
      value,
      value,
      value,
    ]);
  });

  test('a function that was read as a value still changes its callers', async () => {
    const g =
      'function ap(k, x: real) { k(x) }\nfunction g(u: real) { ap(f, u) }';
    expect(await values(F + g + '\nlet h = f\ng(1)', AGAIN)).toEqual([
      101, 101, 101,
    ]);
  });

  // The body calls the new `g`, so the literal is boxed again for `g`.
  test('a recursive function keeps a stored function of another name', async () => {
    const mk =
      'function g(u: real) { 0 }\nfunction mk(k) { (x: real) => if x > 0 { g(x - 1) } else { k(x) } }';
    expect(await values(F + mk, 'g = mk(f)', AGAIN)).toEqual([1, 1, 1]);
    expect(await values(F + mk + '\nlet h = f', AGAIN, 'g = mk(h)')).toEqual([
      1, 1, 1,
    ]);
  });

  test('a recursive function keeps a stored function in a dictionary', () => {
    const mk =
      'function g(u: real) { 0 }\nfunction mk(k) { (x: real) => if x > 0 { g(x - 1) } else { {a: k}.a(x) } }';
    expect(run(new ComputeEngine(), F + mk, 'g = mk(f)', AGAIN, 'g(1)')).toBe(
      '1'
    );
  });

  test('the stored function is not equal to the new one', () => {
    for (const again of [AGAIN, ASSIGNED]) {
      const ce = new ComputeEngine();
      run(ce, F + 'let h = f\nlet j = h');
      expect(run(ce, '[h == f, h != f, h === f]')).toBe('[True,False,True]');
      run(ce, again);
      expect(run(ce, '[h == f, h != f, h === f, h == j]')).toBe(
        '[False,True,False,True]'
      );
    }
  });

  test.each(['canonical', 'raw', 'structural'] as const)(
    'a call of a host value keeps its function after a %s substitution',
    (form) => {
      const ce = new ComputeEngine();
      run(ce, F);
      const call = ce.function('Apply', [ce.symbol('f').evaluate(), 'a']);
      const rebuilt =
        form === 'structural'
          ? call.structural.subs({ a: 1 })
          : call.subs({ a: 1 }, { canonical: form === 'canonical' });
      run(ce, AGAIN);
      expect(rebuilt.canonical.evaluate().json).toBe(2);
      expect(rebuilt.structural.evaluate().json).toBe(2);
      expect(call.structural.subs({ a: 1 }).evaluate().json).toBe(2);
    }
  );

  test('a host value keeps its function, and a name does not', () => {
    const ce = new ComputeEngine();
    run(ce, F);
    const name = ce.symbol('f');
    const value = name.evaluate();
    ce.assign('f', ce.parse('x \\mapsto x + 100'));
    expect(ce.function('Apply', [value, 1]).evaluate().json).toBe(2);
    expect(ce.function('Apply', [name, 1]).evaluate().json).toBe(101);
  });
});
