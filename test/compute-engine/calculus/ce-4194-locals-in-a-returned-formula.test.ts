import { ComputeEngine } from '../../../src/compute-engine';
import { foldReplacedValue } from '../../../src/compute-engine/boxed-expression/replaced-formula';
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

  test.each([
    // The witnesses, as written.
    ['[D(k*sin(r), r) for k in 0..1]', '[0,cos(r)]'],
    ['[D(sin(k)*r, r) for k in 0..1]', '[0,sin(1)]'],
    [
      'function f(g) { [D(sin(g[i]), r) for i in 1..2] }\nf([1, r^2])',
      '[0,2r * cos(r^2)]',
    ],
    // A local of a function.
    ['function f() { let k = 0; D(k*sin(r), r) }\nf()', '0'],
    [
      'function f() { let k = 0; [D(k*sin(r), r) for j in 1..2] }\nf()',
      '[0,0]',
    ],
    // The derivative is a part of the element.
    ['[(D(k*sin(r), r), k) for k in 0..1]', '[(0, 0),(cos(r), 1)]'],
    [
      '[{a: D(k*sin(r), r), b: k} for k in 0..1]',
      '[{"a" -> 0, "b" -> 0},{"a" -> cos(r), "b" -> 1}]',
    ],
    ['[[D(k*j*sin(r), r) for k in 0..1] for j in 0..1]', '[[0,0],[0,cos(r)]]'],
    // The value of the index decides a condition of the formula.
    ['[D(if k > 0 {r^2} else {r}, r) for k in 0..1]', '[1,2r]'],
    ['[limit(sin(k)*r, r, a) for k in 0..1]', '[0,a * sin(1)]'],
    // The derivative stays a formula: the values of `r` and `a` are not read.
    ['let r = 3\n[D(k*r^2, r) for k in 1..2]', '[2r,4r]'],
    ['let r = 3\nlet a = 5\n[D(a*k*r^2, r) for k in 1..2]', '[2a * r,4a * r]'],
    ['let r = 3\nfunction f() { let k = 2; D(k*r^2, r) }\nf()', '4r'],
    // A function is not evaluated again, and an integral can have no closed form.
    ['[(x => k*x) for k in 0..1]', '[(x) => 0 * x,(x) => x]'],
    [
      '[integrate(exp(-k*r^3)*sin(r), r) for k in 1..1]',
      '[int(sin(r) * e^(-(r^3)) dr)]',
    ],
  ])(
    'CE-4357: a formula is computed with the value of the index: %s',
    (source, expected) => {
      expect(run(source)).toBe(expected);
    }
  );

  test.each([
    ['function f(r) { let k = 2; D(k*s^2, s) + h() }\nf(7)', '2r + 4s'],
    [
      'function f() { let r = 1; let k = 2; D(k*s^2, s) * h() + r }\nf()',
      '8r * s + 1',
    ],
    ['[D(k*s^2, s) * h() for r in 1..1, k in 2..2]', '[8r * s]'],
  ])(
    'CE-4357: a global of a formula stays a symbol where a variable has its name: %s',
    (source, expected) => {
      const h = 'let r = 3\nfunction h() { D(r^2, r) }\n';
      expect(run(h + source)).toBe(expected);
    }
  );

  test.each([
    // The witnesses, as written.
    ['let r = 3\n[D(k*sin(r), r) for k in 0..1]', '[0,cos(r)]'],
    ['let w = 3\nD(0*w*x + sin(0)*w*x, x)', '0'],
    // The value of the variable is not read, also when it is `NaN`.
    ['let r = NaN\n[D(k*sin(r), r) for k in 0..1]', '[0,cos(r)]'],
    ['let r = 3\n[D(k*2.5*sin(r), r) for k in 0..1]', '[0,2.5 * cos(r)]'],
    ['let r = 3\n[D(k*[r, r^2], r) for k in 0..1]', '[[0,0],[1,2r]]'],
    ['let r = 3\nfunction f() { let k = 0; D(k*sin(r), r) }\nf()', '0'],
    ['let w = 3\n[limit(k*w*x, x, 1) for k in 0..1]', '[0,w]'],
    ['let r = 3\n[integrate(k*sin(r), r) for k in 0..1]', '[0,-cos(r)]'],
    ['let w = 3\n[integrate(k*w*x, (x, 0, 1)) for k in 0..1]', '[0,1/2 * w]'],
    ['let w = 3\nintegrate(exp(w*x), (x, 0, 1))', '-1 / w + e^w / w'],
  ])(
    'CE-4621: a product with 0 is 0 where a variable with a value is a symbol: %s',
    (source, expected) => {
      expect(run(source)).toBe(expected);
    }
  );

  test.each([
    // The witness, as written.
    [
      '[D(if r > 0 {k*sin(r)} else {k*r}, r) for k in 0..1]',
      '[If(0 < r, 0, 0),If(0 < r, cos(r), 1)]',
    ],
    // The variable has a value, which is not read.
    [
      'let r = 3\n[D(if r > 0 {k*sin(r)} else {k*r}, r) for k in 0..1]',
      '[If(0 < r, 0, 0),If(0 < r, cos(r), 1)]',
    ],
    [
      'function f() { let k = 0; D(if r > 0 {k*sin(r)} else {k*r}, r) }\nf()',
      'If(0 < r, 0, 0)',
    ],
    [
      '[D(Which(r > 0, k*sin(r), r > -1, k*r, True, k*r^2), r) for k in 0..1]',
      '[Which(0 < r, 0, -1 < r, 0, True, 0),Which(0 < r, cos(r), -1 < r, 1, True, 2r)]',
    ],
    // A conditional in a branch, and in a product.
    [
      '[D(if r > 0 {k*r^2} else if r > -1 {k*sin(r)} else {k*r}, r) for k in 0..0]',
      '[If(0 < r, 0, If(-1 < r, 0, 0))]',
    ],
    [
      '[2*D(if r > 0 {k*sin(r)} else {k*r}, r) for k in 0..1]',
      '[2If(0 < r, 0, 0),2If(0 < r, cos(r), 1)]',
    ],
    // A block that the program wrote is not evaluated.
    [
      '[if q > 0 {k*sin(r)} else {k*r} for k in 0..0]',
      '[If(0 < q, {0sin(r)}, {0r})]',
    ],
    // A branch that calls a recursive function, or gives it to an operator,
    // is not evaluated: no condition stops the calls.
    [
      'function g(n) { Which(n == q, 1, True, n*g(n-1)) }\n[g(k) for k in 0..1]',
      '[Which(0 == q, 1, True, 0g(-1)),Which(1 == q, 1, True, g(0))]',
    ],
    [
      'function g(n) { Which(n == q, 1, True, max(map(g, [n - 1]))) }\n[Which(q > 0, k*g(3), True, k*r) for k in 0..0]',
      '[Which(0 < q, 0g(3), True, 0)]',
    ],
    [
      'function g(a, b) { Which(a == q, 1, True, g(b, a-1)) }\n[Which(q > 0, k*reduce([1, 2], g), True, k*r) for k in 0..0]',
      '[Which(0 < q, 0Reduce([1,2], g), True, 0)]',
    ],
    [
      'let g = (a, b) => a + b\n[Which(q > 0, k*reduce([1, 2], g), True, k*r) for k in 0..0]',
      '[Which(0 < q, 0Reduce([1,2], g), True, 0)]',
    ],
    // A branch that iterates is not evaluated.
    [
      '[Which(q > 0, fold((a, b) => a + b*k, 0, 1..10^9), True, k*r) for k in 0..0]',
      '[Which(0 < q, Reduce(1..1000000000, (a, b) => a + 0 * b, 0), True, 0)]',
    ],
    [
      '[Which(q > 0, mean(repeat(k, 10^8)), True, k*r) for k in 0..0]',
      '[Which(0 < q, Mean(Repeat(0, 100000000)), True, 0)]',
    ],
  ])(
    'CE-4623: a branch of a formula is computed with the value of the index: %s',
    (source, expected) => {
      expect(run(source)).toBe(expected);
    }
  );

  test('CE-4623: a branch that calls a function of a host library is not evaluated', () => {
    let calls = 0;
    const ce = new ComputeEngine({
      libraries: [
        'core',
        'control-structures',
        'logic',
        'relop',
        'collections',
        'arithmetic',
        {
          name: 'host',
          requires: ['arithmetic'],
          definitions: {
            HostF: {
              signature: '(number) -> number',
              evaluate: ([x]) => {
                calls += 1;
                return x;
              },
            },
          },
        },
      ],
    });
    const branch = (k: number | string) =>
      ce.box(['Which', ['Less', 0, 'q'], ['HostF', k], 'True', 1]);
    expect(foldReplacedValue(branch('k'), branch(2)).toString()).toBe(
      'Which(0 < q, HostF(2), True, 1)'
    );
    expect(calls).toBe(0);
  });

  test.each([
    // The witnesses, as written.
    ['[integrate([1, r^2][i], r) for i in 1..2]', '[r,1/3 * r^3]'],
    ['[solve([r - 1, r^2 - 4][i] == 0, r) for i in 1..2]', '[[1],[2,-2]]'],
    [
      'function f(g) { let i = 2; integrate(g[i], r) }\nf([1, r^2])',
      '1/3 * r^3',
    ],
    // Other operators, and an operator that is a part of the element.
    ['[nSolve([r - 1, r^2 - 4][i] == 0, r) for i in 1..2]', '[[1],[2,-2]]'],
    ['[integrate([1, r^2][i], (r, 0, 1)) for i in 1..2]', '[1,1/3]'],
    [
      '[2*integrate([1, r^2][i], r) + i for i in 1..2]',
      '[2r + 1,2/3 * r^3 + 2]',
    ],
    [
      '[{a: integrate([1, r^2][i], r)} for i in 1..2]',
      '[{"a" -> r},{"a" -> 1/3 * r^3}]',
    ],
    ['[solve([r - 1, r^2 - 4][i] == 0, r)[1] for i in 1..2]', '[1,2]'],
    [
      '[[integrate([[1, r], [r^2, r^3]][i][j], r) for i in 1..2] for j in 1..2]',
      '[[r,1/3 * r^3],[1/2 * r^2,1/4 * r^4]]',
    ],
    // The variable is a parameter: the integral is taken at its value.
    [
      'function f(r) { [integrate([1, r^2][i], r) for i in 1..2] }\nf(7)',
      '[7,343/3]',
    ],
    // The value of the variable is not read, and the value of a bound is.
    ['let r = 3\n[integrate([1, r^2][i], r) for i in 1..2]', '[r,1/3 * r^3]'],
    [
      'let r = 3\n[solve([r - 1, r^2 - 4][i] == 0, r) for i in 1..2]',
      '[[1],[2,-2]]',
    ],
    [
      'let a = 5\n[integrate([1, r^2][i], (r, 0, a)) for i in 1..2]',
      '[5,125/3]',
    ],
    // An element that the list does not have, or that is random, stays.
    [
      '[integrate([1, r^2][i], r) for i in 2..3]',
      '[1/3 * r^3,int(At([1,r^2], 3) dr)]',
    ],
    [
      '[integrate([random(), r^2][i], r) for i in 2..2]',
      '[int(At([Random(),r^2], 2) dr)]',
    ],
    // An integral in a branch that is not decided is not computed.
    [
      '[Which(q > 0, integrate(k*r^2, r), True, D(k*r, r)) for k in 2..2]',
      '[Which(0 < q, int(2r^2 dr), True, D(2r, r))]',
    ],
  ])(
    'CE-4355: an operator with no closed form is computed with the value of the index: %s',
    (source, expected) => {
      expect(run(source)).toBe(expected);
    }
  );

  test('CE-4355: an operator over a call that was not made stays', () => {
    const f = 'let f = z => { let w = z; t => t*w*c }';
    expect(run(`function g(c) { ${f}; integrate(f(x)(3), x) }\ng(m)`)).toMatch(
      /^int\(Apply/
    );
  });

  test('CE-4355: an integral over a call that was not made, in a local, stays', () => {
    const f = 'let f = z => { let w = z; t => t*w*c }';
    expect(
      run(
        `function g(c) { ${f}; let k = integrate(f(x)(3), x); D(k*sin(r), r) }\ng(m)`
      )
    ).toMatch(/int\(Apply/);
  });

  test('CE-4355: a condition after one that is not decided is not evaluated', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    const part = (k: number | string, count = false) => {
      const integral = ce.box([
        'Integrate',
        ['Multiply', k, 'x'],
        ['Limits', 'x', 0, 1],
      ]);
      const evaluate = integral.evaluate.bind(integral);
      integral.evaluate = (options) => {
        if (count) calls += 1;
        return evaluate(options);
      };
      return ce._fn('Which', [
        ce.box(['Less', 0, 'q']),
        ce.One,
        ce._fn('Less', [ce.Zero, integral]),
        ce.Zero,
      ]);
    };
    foldReplacedValue(part('k'), part(2, true));
    expect(calls).toBe(0);
  });

  test('CE-4355: a condition that the replacement decides selects the operands', () => {
    const ce = new ComputeEngine();
    const part = (k: number | string) =>
      ce.box([
        'Which',
        ['Less', k, 0],
        1,
        ['Less', 0, ['Integrate', ['Multiply', k, 'x'], ['Limits', 'x', 0, 1]]],
        2,
        'True',
        3,
      ]);
    expect(foldReplacedValue(part('k'), part(2)).json).toBe(2);
  });

  test('CE-4355: an integral that the replacement did not change is not tried again', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    const integral = (k: number | string) =>
      ce.box(['Integrate', ['h', ['Multiply', k, 'x']], 'x']);
    const inner = integral(5);
    const evaluate = inner.evaluate.bind(inner);
    inner.evaluate = (options) => {
      calls += 1;
      return evaluate(options);
    };
    const before = ce._fn('Add', [integral('k'), inner]);
    const after = ce._fn('Add', [integral(2), inner]);
    expect(foldReplacedValue(before, after) === after).toBe(true);
    expect(calls).toBe(0);
  });

  test('CE-4357: a part that occurs many times is computed once', () => {
    const ce = new ComputeEngine();
    const cos = ce.box(['Cos', 'r']);
    let before = ce._fn('Multiply', [ce.symbol('k'), cos]);
    let after = ce._fn('Multiply', [ce.Zero, cos]);
    // 2^40 occurrences: a walk of each one does not end.
    for (let i = 0; i < 40; i++) {
      before = ce._fn('Tuple', [before, before]);
      after = ce._fn('Tuple', [after, after]);
    }
    let folded = foldReplacedValue(before, after);
    for (let i = 0; i < 40; i++)
      folded = (folded as typeof cos & { op1: typeof cos }).op1;
    expect(folded.json).toBe(0);
  });

  test('CE-4357: a random factor is not drawn again', () => {
    expect(run('[D(random()*k*r, r) for k in 2..2]')).toBe('[2Random()]');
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
