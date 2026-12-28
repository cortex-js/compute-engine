import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const F = 'function f(x: real) { x + 1 }\n';
const G = 'function g(u: real) { f(u) }';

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
