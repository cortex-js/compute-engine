import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil';

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

/** The value of `body` with `k` = 2 and `x` = 3. */
const operators: [body: string, expected: string][] = [
  ['integrate(k*t, (t, 0, 1))', '1'],
  ['D(k*t, t)', '2'],
  ['D(k*x*t, t)', '6'],
  ['D(D(k*t*u, u), t)', '2'],
  ['limit(k*t, t, 2)', '4'],
  ['series(k*t, t, 0, 2)', '2t'],
  ['solve(k*t == 4, t)', '[2]'],
  ['jacobianMatrix([k*t], [t])', '[[2]]'],
  ['integrate(t, (t, 0, k))', '2'],
  ['nIntegrate(t => k*t, 0, 1)', '1'],
];

describe('CE-4194: a formula in a returned value reads the locals of the function', () => {
  test.each(operators)('%s during the call', (body, expected) => {
    expect(run(`function g(x) { let k = 2; ${body} }\ng(3)`)).toBe(expected);
  });

  test.each(operators)('%s in a returned list', (body, expected) => {
    const g = `function g(x) { let k = 2; [${body} for j in 1..2] }`;
    expect(run(`${g}\ng(3)`)).toBe(`[${expected},${expected}]`);
    expect(run(`${g}\nlet r = g(3)\nr[2]`)).toBe(expected);
  });

  test.each(operators)('%s in a returned function', (body, expected) => {
    expect(run(`function g(x) { let k = 2; z => ${body} }\ng(3)(1)`)).toBe(
      expected
    );
  });

  test.each([
    // The value of the local has the name of an index or of a parameter.
    [
      'function g(x) { let k = j; [D(k*t*j, t) for j in 1..2] }\ng(3)',
      '[j,2j]',
    ],
    ['function g(x) { let k = z; z => D(k*t, t) }\ng(3)(1)', 'z'],
    ['function g(p) { let k = p; z => D(k*t, t) }\ng(m*t)(1)', 'm * t'],
    // The function reads the last value of the local.
    [
      'function g(x) { let k = 2; let f = z => D(k*t, t); k = 5; f }\ng(3)(1)',
      '5',
    ],
    [
      'function g(x) { let k = 0; z => do { k = k + 1; D(k*t, t) } }\nlet c = g(3)\n[c(1), c(1), c(1)]',
      '[1,2,3]',
    ],
    // A closure next to the formula writes another local.
    [
      'function g(x) { let k = 2; let m = 0; z => [D(k*t, t), (y => do { m = m + y; m })(5)] }\ng(3)(1)',
      '[2,5]',
    ],
    [
      'function g(x) { let k = 2; let m = 0; let c = y => do { m = m + y; m }; (D(k*t, t), c) }\nlet r = g(3)\n[r[1], r[2](5), r[2](5)]',
      '[2,5,10]',
    ],
    [
      'function g(x) { let k = 2; let m = 0; z => (D(k*t, t), y => do { m = m + y; m }) }\nlet r = g(3)(1)\n[r[1], r[2](5), r[2](5)]',
      '[2,5,10]',
    ],
    // A closure next to the formula writes the same local.
    [
      'function g(x) { let k = 2; z => (D(k*t, t), y => do { k = k + y; k }) }\nlet r = g(3)(1)\n[r[1], r[2](5), r[2](5), r[1]]',
      '[2,7,12,2]',
    ],
    [
      'function g(x) { let k = 2; (D(k*t, t), y => do { k = k + y; k }) }\nlet r = g(3)\n[r[1], r[2](5), r[2](5), r[1]]',
      '[2,7,12,2]',
    ],
    // Another function reads the value while the call is running.
    [
      'function app(f) { let r = f(0); r }\nfunction g(x) { let k = 2; app(z => D(k*t, t)) }\ng(1)',
      '2',
    ],
    [
      'function app(f) { let r = f(0); r }\nfunction g(p) { app(z => D(p*t, t)) }\ng(t)',
      '2t',
    ],
    [
      'function app(f) { let r = f(0); r }\nfunction g(x) { [app(z => D(j*t, t)) for j in 1..3] }\ng(1)',
      '[1,2,3]',
    ],
    [
      'function app(L) { let r = L[1]; r }\nfunction g(x) { let k = 2; app([D(k*t, t) for j in 1..2]) }\ng(3)',
      '2',
    ],
    // Each call of a recursion has its own local.
    [
      'function f(n, h) { let k = n; if n == 0 { h(0) } else { f(n-1, z => D(k*t, t) + h(z)) } }\nf(3, z => 0)',
      '6',
    ],
    [
      'function f(n, h) { let k = 10*n; if n == 1 { h(0) + k } else { f(n-1, z => D(k*t, t)) } }\nf(2, z => 0)',
      '30',
    ],
    // The value is stored in another local, or read before the call ends.
    ['function g(x) { let k = 2; let a = D(k*t, t); k = 5; a }\ng(3)', '2'],
    [
      'function g(x) { let k = 2; let f = z => D(k*t, t); let a = f(1); k = 5; (a, f(1), f) }\nlet r = g(3)\n[r[1], r[2], r[3](1)]',
      '[2,5,5]',
    ],
    [
      'function g(x) { let k = 2; let r = [D(k*t, t) for j in 1..2]; (r[1], r) }\nlet q = g(3)\n[q[1], q[2][1], q[2][2]]',
      '[2,2,2]',
    ],
    // A local that holds a list is paired with the list of a bound.
    [
      'function g(x) { let q = [1, 2]; z => integrate(q*t, (t, 0, z)) }\ng(1)([10, 20])',
      '[50,400]',
    ],
    // Locals of several scopes.
    [
      'function g(x) { let k = 2; z => (y => D(k*t*z*y, t)) }\ng(3)(4)(5)',
      '40',
    ],
    [
      'function g(x) { let k = 2; do { let m = 3; z => D(k*m*t*z, t) } }\ng(3)(4)',
      '24',
    ],
    [
      'function g(x) { let L = []; for i in 1..3 { L = [...L, z => D(i*t*z, t)] }; L }\ng(3)[2](4)',
      '8',
    ],
    [
      'function g(x) { let k = 2; [[D(k*t*i*j, t) for i in 1..2] for j in 1..2] }\ng(3)',
      '[[2,4],[4,8]]',
    ],
    ['function g(x) { let k = 2; [D(k*t*j, t) for j in 1..oo] }\ng(3)[4]', '8'],
    [
      'function g(x) { let k = 2; [1, 2] |> map(j => D(k*t*j, t)) }\ng(3)',
      '[2,4]',
    ],
    // A conditional that is not decided.
    [
      'function g(x) { let k = 2; z => if q > 0 { k + z } else { 0 } }\ng(3)(1)',
      'If(0 < q, {3}, {0})',
    ],
    // The value of a program variable with the same name is not read.
    [
      'let k = 7\nfunction g(x) { let k = 2; z => D(k*t, t) }\ng(3)(1) + k',
      '9',
    ],
    // The index of a running iteration is replaced in the complete element.
    ['[D(t*(j => j*i*t*(m*t))(3), t) for i in 1..2]', '[9m * t^2,18m * t^2]'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a value that holds the same part many times is read once', () => {
    const pairs = Array.from(
      { length: 40 },
      (_, i) => `let a${i + 1} = (a${i}, a${i})`
    ).join('; ');
    const start = performance.now();
    expect(
      run(
        `function g(x) { let k = 2; z => do { let a0 = (y => k + y, 1); ${pairs}; (D(k*t, t), a40) } }\ng(3)(1)[1]`
      )
    ).toBe('2');
    expect(performance.now() - start).toBeLessThan(5000);
  });

  test('CE-4134: a stored table of derivatives has the values of its elements', () => {
    const f =
      'function f(g) { [[D(g[i][j], evaluate(r)) for j in 1..2] for i in 1..2] }';
    const call = 'f([[1, 0], [0, r^2]])';
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      `${f}\nprint(${call})\nlet b = ${call}\nprint(b)`
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['[[0,0],[0,2r]]', '[[0,0],[0,2r]]']);
  });

  test.each([
    ['function f(g) { [D(g[i], r) for i in 1..2] }\nf([1, r^2])', '[0,2r]'],
    ['function f(g) { let i = 2; D(g[i], r) }\nf([1, r^2])', '2r'],
    [
      'function f(g) { [[D(g[i][j], r) for j in 1..2] for i in 1..2] }\nf([[1, 0], [0, r^2]])',
      '[[0,0],[0,2r]]',
    ],
    [
      'function f(g) { [D(g[i, j], r) for i in 1..2, j in 1..2] }\nf([[1, 0], [0, r^2]])',
      '[0,0,0,2r]',
    ],
    [
      'function f(g) { [D(first(g[i]), r) for i in 1..2] }\nf([(r, 1), (r^2, 2)])',
      '[1,2r]',
    ],
    // An index that is computed, counts from the end, or is out of range.
    ['function f(g) { [D(g[i + 1], r) for i in 0..1] }\nf([1, r^2])', '[0,2r]'],
    ['function f(g) { [D(g[-i], r) for i in 1..2] }\nf([1, r^2])', '[2r,0]'],
    ['function f(g) { [D(g[i], r) for i in 1..3] }\nf([1, r^2])', '[0,2r,NaN]'],
    [
      'function f(g) { [D(g[i], r) for i in 2..3] }\nf([[r, 1], [r^2, 2]])',
      '[[2r,0],"Missing"]',
    ],
    ['let a = [(x => [[1, 2], [3, 4]][i, 1]) for i in 3..3]\na[1](1)', 'NaN'],
    ['[limit([1, r^2][i], r, 2) for i in 1..2]', '[1,4]'],
    // The elements of a list in a function are known when the function is
    // called: an argument can be several elements, a point or a string.
    ['let a = [(x => [tail(x), 7][i]) for i in 2..2]\na[1]((2, 3, 4))', '3'],
    [
      'let a = [(x => pointList(x, 5)[i]) for i in 1..1]\na[1]([3, 4])',
      '(3, 5)',
    ],
    ['let a = [(x => [x, x][i]) for i in 3..3]\na[1](1)', 'NaN'],
    ['let a = [(x => [1, x][i]) for i in 3..3]\na[1]("s")', '"Missing"'],
    ['let a = [(x => [x][i]) for i in 2..2]\na[1]((1, 2))', '(NaN, NaN)'],
    // The element stays a formula: the value of `r` is not read.
    ['let r = 3\n[D([1, r^2][i], r) for i in 1..2]', '[0,2r]'],
    // A list whose other elements have an effect is not selected from.
    [
      '[(x => [random(), 7][i] + x) for i in 2..2]',
      '[(x) => x + At([Random(),7], 2)]',
    ],
  ])('CE-4239: the element of a list at an index: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('the asynchronous route gives the same values', async () => {
    for (const result of ['z => D(k*t, t)', '[D(k*t, t) for j in 1..2]']) {
      const read = result.startsWith('z') ? 'g(3)(1)' : 'g(3)[1]';
      const { value } = await executeEpsilAsync(
        new ComputeEngine(),
        `function g(x) { let k = 2; ${result} }\n${read}`
      );
      expect(value!.toString()).toBe('2');
    }
  });
});
