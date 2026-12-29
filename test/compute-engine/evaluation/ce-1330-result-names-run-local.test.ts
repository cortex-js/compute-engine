/**
 * CE-1330: the value of a call or of a block that the engine cannot decide
 * yet (an `If` whose condition reads a free name) names the values of the
 * locals of the call or the block, not the locals: a local has no value once
 * its call or block has ended. A parameter in the same place was already
 * replaced with its value (`bindingKeyedSubs`).
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

function run(src: string): string {
  const result: any = executeEpsil(new ComputeEngine(), src);
  expect(result.diagnostics ?? []).toEqual([]);
  return String(result.value ?? result.result);
}

describe('a local named by the result of a call or a block', () => {
  test.each([
    [
      'a local of a call, in an undecided branch',
      'function f(a) { let k = a^2; if t > 0 { k + 1 } else { 0 } }\nf(5)',
      'If(0 < t, {26}, {0})',
    ],
    [
      'a local of a call, in a sum with a free bound',
      'function g(a) { let k = a^2; sum(k * i * t, i, 1, m) }\ng(5)',
      'sum_(i=1)^(m)(25i * t)',
    ],
    [
      'a local of a call with no parameter',
      'function f() { let k = 3; if t > 0 { k + 1 } else { 0 } }\nf()',
      'If(0 < t, {4}, {0})',
    ],
    [
      'a local of a block',
      'do { let k = 25; if t > 0 { k + 1 } else { 0 } }',
      'If(0 < t, {26}, {0})',
    ],
    [
      'locals of nested blocks',
      'do { let k = 25; do { let j = k; if t > 0 { j + k } else { 0 } } }',
      'If(0 < t, {50}, {0})',
    ],
  ])('%s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // The host gives `t` a value after the run: a `let t` after the call would
  // make the read of `t` in the call `read-before-initialization` (CE-1007).
  test.each([
    [
      'the branch is read after the condition gets a value',
      'function f(a) { let k = a^2; if t > 0 { k + 1 } else { 0 } }\nf(5)',
      '26',
    ],
    [
      'a global of the same name is not read',
      'let k = 100\nfunction f(a) { let k = a; if t > 0 { k + 1 } else { 0 } }\nf(2)',
      '3',
    ],
  ])('%s', (_, src, expected) => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, src);
    expect(result.diagnostics).toEqual([]);
    ce.assign('t', 1);
    expect(result.value.evaluate().toString()).toBe(expected);
  });

  test('a function value keeps its local, and applied reads its value', () => {
    const src =
      'function f(a) { let k = a^2; let g = x => k + x; if t > 0 { g } else { 0 } }';
    expect(run(`${src}\nf(5)`)).toBe('If(0 < t, {(x) => k + x}, {0})');
    expect(run(`${src}\nlet t = 1\nf(5)(1)`)).toBe('26');
  });

  test('CE-4234: a printed call of a local function names the value of a parameter', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const { diagnostics } = executeEpsil(
        new ComputeEngine(),
        'function g(c) { let f = z => z + c; if q > 0 { f(1) } else { 0 } }\nprint(g(5))'
      );
      expect(diagnostics).toEqual([]);
      expect(log.mock.calls).toEqual([
        ['If(0 < q, {Apply((z) => z + 5, 1)}, {0})'],
      ]);
    } finally {
      log.mockRestore();
    }
  });

  // The value of the held form once `q` is 1, in the engine that made it and in
  // another engine that reads its MathJSON, which has no locals.
  test.each([
    [
      'a function that reads a parameter',
      'function g(c) { let f = z => z + c; if q > 0 { f(1) } else { 0 } }\ng(5)',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'a function statement',
      'function g(c) { function f(z) { z + c }; if q > 0 { f(1) } else { 0 } }\ng(5)',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'a function that reads a local',
      'function g(a) { let c = a; let f = z => z + c; if q > 0 { f(1) } else { 0 } }\ng(5)',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'the last value of the variable',
      'function g(c) { let f = z => z + c; c = 9; if q > 0 { f(1) } else { 0 } }\ng(5)',
      'If(0 < q, {Apply((z) => z + 9, 1)}, {0})',
      '10',
    ],
    [
      'a symbolic argument with the name of the parameter of the function',
      'function g(c) { let f = z => z + c; if q > 0 { f(1) } else { 0 } }\ng(z)',
      'If(0 < q, {Apply(("z_1") => z + "z_1", 1)}, {0})',
      'z + 1',
    ],
    [
      'a function that calls another local function',
      'function g(c) { let f = z => z + c; let h = z => f(z) * c; if q > 0 { h(1) } else { 0 } }\ng(5)',
      'If(0 < q, {Apply((z) => 5Apply((z) => z + 5, z), 1)}, {0})',
      '30',
    ],
    [
      'a function in a local list',
      'function g(c) { let fs = [z => z + c, z => z * c]; if q > 0 { fs[2](7) } else { 0 } }\ng(5)',
      'If(0 < q, {Apply((z) => 5z, 7)}, {0})',
      '35',
    ],
    [
      'a function that is an argument',
      'function g(c) { let f = z => z + c; let t = (h, z) => h(h(z)); if q > 0 { t(f, 1) } else { 0 } }\ng(5)',
      'If(0 < q, {Apply((h, z) => h(h(z)), (z) => z + 5, 1)}, {0})',
      '11',
    ],
    [
      'a function of the caller',
      'function g(h) { if q > 0 { h(1) } else { 0 } }\nfunction m(a) { let n = a; g(z => z + n) }\nm(5)',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'a function of a caller with no local',
      'function h(f) { if q > 0 { f(1) } else { 0 } }\nfunction g(c) { h(z => z + c) }\ng(5)',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'a variable of the branch with the name of the parameter',
      'function g(c) { let f = z => z + c; if q > 0 { let c = 2; f(1) * c } else { 0 } }\ng(5)',
      undefined,
      '12',
    ],
    [
      'a function of an outer block',
      'function g(c) { let f = z => z + c; do { let h = z => f(z) + 1; if q > 0 { h(1) } else { 0 } } }\ng(5)',
      'If(0 < q, {Apply((z) => Apply((z) => z + 5, z) + 1, 1)}, {0})',
      '7',
    ],
    [
      'a returned function',
      'function g(c) { let f = z => z + c; x => if q > 0 { f(x) } else { 0 } }\ng(5)(1)',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'a stored result',
      'function g(c) { let f = z => z + c; let r = if q > 0 { f(1) } else { 0 }; r }\ng(5)',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'the index of a sum with the name of the argument',
      'function g(c) { let f = z => z + c; if q > 0 { sum(f(n), (n, 1, 3)) } else { 0 } }\ng(n)',
      'If(0 < q, {sum_(n_1=1)^(3)(Apply((z) => n + z, "n_1"))}, {0})',
      '3n + 6',
    ],
  ])('CE-4234: a call that was not made: %s', (_, src, held, expected) => {
    const ce = new ComputeEngine();
    const { value, diagnostics } = executeEpsil(ce, src);
    expect(diagnostics).toEqual([]);
    if (held !== undefined) expect(value!.toString()).toBe(held);
    const json = JSON.parse(JSON.stringify(value!.json));
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe(expected);
    const other = new ComputeEngine();
    other.assign('q', 1);
    expect(other.box(json).evaluate().toString()).toBe(expected);
  });

  // A formula is read in the variable of the operator, as when the condition
  // is decided before the call.
  test.each([
    ['integrate(f(x), (x, 0, 1))', 'x', '1'],
    ['integrate(f(x), (x, 0, 1))', 'y', 'y + 1/2'],
    ['limit(f(x), x, 2)', 'x', '4'],
    ['D(f(x) * x, x)', 'x', '4x'],
    ['D(sum(f(n) * x, (n, 1, 2)), x)', 'x', '4x + 3'],
    ['sum(integrate(f(x) * n, (x, 0, 1)), (n, 1, 2))', 'x + n', '3n + 3'],
  ])('CE-4234: %s with the argument %s', (body, argument, expected) => {
    const src = `function g(a) { let c = a; let f = z => z + c; if q > 0 { ${body} } else { 0 } }\ng(${argument})`;
    const decided = executeEpsil(new ComputeEngine(), `let q = 1\n${src}`);
    expect(decided.value!.simplify().toString()).toBe(expected);
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, src);
    ce.assign('q', 1);
    expect(value!.evaluate().simplify().toString()).toBe(expected);
  });

  test.each([
    [
      'itself',
      'function g(n) { let k = 1; let f = m => if m <= 0 { k } else { m * f(m - 1) }; if q > 0 { f(n) } else { 0 } }\ng(4)',
      '24',
    ],
    [
      'itself, in a stored result',
      'function g(n) { let f = m => if m <= 0 { 1 } else { m * f(m - 1) }; let r = if q > 0 { f(n) } else { 0 }; r }\ng(4)',
      '24',
    ],
    [
      'a function that calls it',
      'function g(c) { let even = n => if n == 0 { c } else { odd(n - 1) }; let odd = n => if n == 0 { 0 } else { even(n - 1) }; if q > 0 { even(4) } else { 0 } }\ng(5)',
      '5',
    ],
  ])('CE-4234: a function that calls %s', (_, src, expected) => {
    const ce = new ComputeEngine();
    const { value, diagnostics } = executeEpsil(ce, src);
    expect(diagnostics).toEqual([]);
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe(expected);
  });

  test('CE-4234: a function shares a local that another function writes', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(a) {
        let n = a; let get = z => z + n; let inc = () => { n = n + 1; n }; let give = () => get
        (if q > 0 { get(1) } else { 0 }, if q > 0 { get } else { 0 }, if q > 0 { give() } else { 0 }, inc)
      }
      let t = g(5)
      t[4]()
      (t[1], t[2], t[3])`
    );
    ce.assign('q', 1);
    const [call, get, given] = (value!.evaluate() as any).ops;
    expect(call.toString()).toBe('7');
    for (const f of [get, given])
      expect(
        ce
          .function('Apply', [f, ce.number(1)])
          .evaluate()
          .toString()
      ).toBe('7');
  });

  test.each([
    [
      'the activation of another function',
      'function wrap(w) { let h = w; () => h() }\nfunction g(a) { let n = a; let get = z => z + n; let inc = wrap(() => { n = n + 1; n }); (if q > 0 { get(1) } else { 0 }, inc) }\nlet t = g(5)\nt[2]()\nt[1]',
      '7',
    ],
    [
      'the parameter of another function',
      'function wrap(w) { () => w() }\nfunction g(a) { let n = a; let get = z => z + n; let inc = wrap(() => { n = n + 1; n }); (if q > 0 { get(1) } else { 0 }, inc) }\nlet t = g(5)\nt[2]()\nt[1]',
      '7',
    ],
    [
      'a global variable',
      'let r: any = 0\nfunction g(a) scope { let n = a; let get = z => z + n; r = () => { n = n + 1; n }; if q > 0 { get(1) } else { 0 } }\nlet t = g(5)\nr()\nt',
      '7',
    ],
    [
      'a field of a mutable object in a global variable',
      'type Holder = object{act: any}\nlet r: any = 0\nfunction g(a) any { let n = a; let get = z => z + n; r = Holder(act: () => { n = n + 1; n }); if q > 0 { get(1) } else { 0 } }\nlet t = g(5)\nr.act()\nt',
      '7',
    ],
    [
      'a mutable array in a global variable',
      'let r: any = 0\nfunction g(a) any { let n = a; let get = z => z + n; r = arrayFrom([() => { n = n + 1; n }], "any"); if q > 0 { get(1) } else { 0 } }\nlet t = g(5)\nr[1]()\nt',
      '7',
    ],
    [
      'a list in a global variable',
      'let r: any = 0\nfunction g(a) scope { let n = a; let get = z => z + n; r = [() => { n = n + 1; n }]; if q > 0 { get(1) } else { 0 } }\nlet t = g(5)\nr[1]()\nt',
      '7',
    ],
  ])(
    'CE-4234: a function shares a local with a writer held by %s',
    (_, src, expected) => {
      const ce = new ComputeEngine();
      const { value } = executeEpsil(ce, src);
      ce.assign('q', 1);
      expect(value!.evaluate().toString()).toBe(expected);
    }
  );

  test('CE-4234: a global function that writes its own variable of the same name does not count', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let n = 0\nfunction inc() scope { n = n + 1; n }\nfunction g(a) { let n = a; let get = z => z + n; if q > 0 { get(1) } else { 0 } }\ng(5)'
    );
    expect(value!.toString()).toBe('If(0 < q, {Apply((z) => z + 5, 1)}, {0})');
  });

  test.each([
    ['z => D(f(x), x) + z', 'x^2', '3x^2 + 1'],
    ['z => integrate(f(x), (x, 0, 1)) + z', 'x', '4/3'],
    ['z => limit(f(x), x, 2) + z', 'x', '5'],
  ])(
    'CE-4234: a calculus operator in a second local function: %s',
    (h, argument, expected) => {
      const ce = new ComputeEngine();
      const { value } = executeEpsil(
        ce,
        `function g(a) { let v = a; let f = z => z * v; let h = ${h}; if q > 0 { h(1) } else { 0 } }\ng(${argument})`
      );
      ce.assign('q', 1);
      expect(value!.evaluate().simplify().toString()).toBe(expected);
    }
  );

  // The first three programs are the witnesses of the issue, as written.
  test.each([
    [
      'a function that another function made',
      'function mk(c) { let k = c; z => z + k }\nfunction g(h) { if q > 0 { h(1) } else { 0 } }\ng(mk(5))',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'the variable of a loop',
      'function g(c) { let r = 0; for i in 1..3 { let f = z => z * i + c; r = r + (if q > 0 { f(1) } else { 0 }) }; r }\ng(5)',
      undefined,
      '21',
    ],
    [
      'a second local function with a calculus operator',
      'function g(a) { let v = a; let f = z => z * v; let h = z => D(f(x), x) + z; if q > 0 { h(1) } else { 0 } }\ng(x^2)',
      'If(0 < q, {Apply((z) => z + D(Apply((z) => z * x^2, x), x), 1)}, {0})',
      '3x^2 + 1',
    ],
    [
      'a local that the function assigned before it ended',
      'function mk(c) { let k = c; k = k + 1; z => z + k }\nfunction g(h) { if q > 0 { h(1) } else { 0 } }\ng(mk(5))',
      'If(0 < q, {Apply((z) => z + 6, 1)}, {0})',
      '7',
    ],
    [
      'a function that calls a function of another ended call',
      'function mk(c) { let k = c; z => z + k }\nfunction wrap(h) { let w = h; z => w(z) * 2 }\nfunction g(h) { if q > 0 { h(1) } else { 0 } }\ng(wrap(mk(5)))',
      'If(0 < q, {Apply((z) => 2Apply((z) => z + 5, z), 1)}, {0})',
      '12',
    ],
    [
      'a function in a list argument',
      'function mk(c) { let k = c; z => z + k }\nfunction g(hs) { if q > 0 { hs[2](1) } else { 0 } }\ng([mk(5), mk(7)])',
      'If(0 < q, {Apply((z) => z + 7, 1)}, {0})',
      '8',
    ],
    [
      'the element of a list',
      'function mk(c) { let k = c; z => z + k }\nfunction g(h) { map(n => if q > 0 { h(n) } else { 0 }, [1, 2]) }\ng(mk(5))',
      '[If(0 < q, {Apply((z) => z + 5, 1)}, {0}),If(0 < q, {Apply((z) => z + 5, 2)}, {0})]',
      '[6,7]',
    ],
    [
      'a value stored in a global variable',
      'let r = 0\nfunction mk(c) { let k = c; z => z + k }\nfunction g(h) scope { r = if q > 0 { h(1) } else { 0 }; 1 }\ng(mk(5))\nr',
      'If(0 < q, {Apply((z) => z + 5, 1)}, {0})',
      '6',
    ],
    [
      'the variable of a loop of the program',
      'let r = 0; for i in 1..3 { let f = z => z * i; r = r + (if q > 0 { f(1) } else { 0 }) }; r',
      undefined,
      '6',
    ],
    [
      'the local of a block of the program',
      'let r = 0; do { let j = 7; let f = z => z * j; r = if q > 0 { f(1) } else { 0 } }; r',
      'If(0 < q, {Apply((z) => 7z, 1)}, {0})',
      '7',
    ],
    [
      'a derivative of a function that another function made',
      'function mk(c) { let k = c; z => z * k }\nfunction g(h) { if q > 0 { D(h(x), x) } else { 0 } }\ng(mk(x^2))',
      'If(0 < q, {D(Apply((z) => z * x^2, x), x)}, {0})',
      '3x^2',
    ],
    [
      'a value with the name of the parameter of the function',
      'function mk(c) { let k = c; z => z + k }\nfunction g(h) { if q > 0 { h(1) } else { 0 } }\ng(mk(z))',
      'If(0 < q, {Apply(("z_1") => z + "z_1", 1)}, {0})',
      'z + 1',
    ],
  ])(
    'CE-4265: the MathJSON of a call that was not made: %s',
    (_, src, held, expected) => {
      const ce = new ComputeEngine();
      const { value, diagnostics } = executeEpsil(ce, src);
      expect(diagnostics).toEqual([]);
      if (held !== undefined) expect(value!.toString()).toBe(held);
      const json = JSON.parse(JSON.stringify(value!.json));
      ce.assign('q', 1);
      expect(value!.evaluate().simplify().toString()).toBe(expected);
      const other = new ComputeEngine();
      other.assign('q', 1);
      expect(other.box(json).evaluate().simplify().toString()).toBe(expected);
    }
  );

  // Each value differs from the one of a copy made when the call was stored.
  test.each([
    [
      'another function that the ended call returned',
      'function mk(c) { let k = c; (z => z + k, () => { k = k + 1; k }) }\nfunction g(h) { if q > 0 { h(1) } else { 0 } }\nlet t = mk(5)\nlet r = g(t[1])\nt[2]()\nr',
      '7',
    ],
    [
      'a function of a block that is still running',
      'let r = 0; do { let j = 7; let f = z => z * j; let up = () => { j = j + 1; j }; r = if q > 0 { f(1) } else { 0 }; up() }; r',
      '8',
    ],
    [
      'a later statement of the block',
      'let r = 0; do { let j = 7; let f = z => z * j; r = if q > 0 { f(1) } else { 0 }; j = 9 }; r',
      '9',
    ],
  ])(
    'CE-4265: a function shares a variable that %s writes',
    (_, src, expected) => {
      const ce = new ComputeEngine();
      const { value } = executeEpsil(ce, src);
      ce.assign('q', 1);
      expect(value!.evaluate().toString()).toBe(expected);
    }
  );

  test('CE-4265: a string that the program parses can write a variable', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      'let r = 0; do { let j = 7; let f = z => z * j; r = if q > 0 { f(1) } else { 0 }; Parse("j := 9") }; r'
    );
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe('9');
  });

  // The argument of the call is read in the variable of the operator, also when
  // a local of the function holds a formula in that variable.
  test.each([
    [
      'of another call',
      'function mk(c) { let k = c; z => D(z * k * x, x) }\nfunction g(h) { if q > 0 { h(x) } else { 0 } }\ng(mk(x))',
      '2x^2',
    ],
    [
      'of another call, with an integral',
      'function mk(c) { let k = c; z => integrate(z * k * x, (x, 0, 1)) }\nfunction g(h) { if q > 0 { h(x) } else { 0 } }\ng(mk(x))',
      '1/3 * x',
    ],
    [
      'of another call, with two derivatives',
      'function mk(c) { let k = c; z => D(D(z * k * x^3, x), x) }\nfunction g(h) { if q > 0 { h(3) } else { 0 } }\ng(mk(x))',
      '18x^2',
    ],
    [
      'of an iteration',
      'let r = 0; for i in 1..2 { let k = i * x; let f = z => D(z * k * x, x); r = r + (if q > 0 { f(x) } else { 0 }) }; r',
      '6x^2',
    ],
    [
      'of the call itself',
      'function g(a) { let k = a; let f = z => D(z * k * x, x); if q > 0 { f(x) } else { 0 } }\ng(x)',
      '2x^2',
    ],
    [
      'of the call itself, with two derivatives',
      'function g(a) { let k = a; let f = z => D(D(z * k * x^3, x), x); if q > 0 { f(3) } else { 0 } }\ng(x)',
      '18x^2',
    ],
  ])(
    'CE-4265: a calculus operator reads the argument and a local %s',
    (_, src, expected) => {
      const decided = executeEpsil(new ComputeEngine(), `let q = 1\n${src}`);
      expect(decided.value!.simplify().toString()).toBe(expected);
      const ce = new ComputeEngine();
      const { value } = executeEpsil(ce, src);
      ce.assign('q', 1);
      expect(value!.evaluate().simplify().toString()).toBe(expected);
    }
  );

  // An operator that reads its operand as it is written needs the name of the
  // function, and so does a parameter with the name of the variable.
  test.each([
    ['z => expand(f(x)) + z', '2', '2x + 6'],
    ['z => polynomialDegree(f(x), x) + z', '2', '2'],
    ['z => sum(solve(f(x) == 6, x)) + z', '2', '3/2'],
    ['z => D(f, x) + z', '2', '3'],
    ['x => D(f(x), x) + x', 'x^2', 'x^2 + 2x + 1'],
  ])('CE-4265: the value of the local function %s', (h, argument, expected) => {
    const src = `function mk(a) { let v = a; let f = z => z * v + 5; ${h} }\nfunction g(h) { if q > 0 { h(1) } else { 0 } }\ng(mk(${argument}))`;
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, src);
    ce.assign('q', 1);
    expect(value!.evaluate().simplify().toString()).toBe(expected);
  });

  test('CE-4234: the held form does not double in size with each function', () => {
    let body = 'let f0 = z => z + c; ';
    // Six calls at each of eight levels: 6^8 copies without a limit.
    for (let i = 1; i <= 8; i++) {
      const calls = [0, 1, 2, 3, 4, 5].map((k) => `f${i - 1}(z + ${k})`);
      body += `let f${i} = z => ${calls.join(' + ')}; `;
    }
    const { value } = executeEpsil(
      new ComputeEngine(),
      `function g(c) { ${body} if q > 0 { f8(1) } else { 0 } }\ng(5)`
    );
    expect(value!.operator).toBe('If');
    expect(value!.toString().length).toBeLessThan(50_000);
  });

  test.each([
    ['an assignment', 'k = k + 1'],
    ['a compound assignment', 'k += 1'],
  ])('a deferred write to a local with %s is rejected', (_, write) => {
    const src = `function f(a) { let k = a; if t > 0 { do { ${write}; k } } else { 0 } }`;
    expect(run(`${src}\nf(2)`)).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), 0 < t)'
    );
  });

  test.each([
    [
      'a destructuring assignment',
      ['Block', ['Assign', ['Tuple', 'k', 'j'], ['Tuple', 3, 4]], 'k'],
    ],
    ['a call of a closure that writes it', ['Block', ['c'], 'k']],
    ['a closure that writes it, applied', ['Block', ['Apply', 'c'], 'k']],
  ])('a deferred write to a local with %s is rejected', (_, branch) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const r = ce
      .box([
        'Block',
        ['Declare', 'k', "'unknown'", 2],
        ['Declare', 'j', "'unknown'", 0],
        [
          'Declare',
          'c',
          "'unknown'",
          ['Function', ['Block', ['AddTo', 'k', 1], 0]],
        ],
        ['If', 'C', branch as any, 0],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
  });

  test.each([
    [
      'a shield of a local in a block',
      'do { let k = 3; HoldValues(k + 1, k) }',
      'k + 1',
    ],
    [
      'an error keeps the names the program wrote',
      'function f(n) { let i = 1; while i <= n { i = i + 1 }; i }\nf(m)',
      'Error(ErrorCode("incompatible-type", "boolean"), i <= m)',
    ],
  ])('%s', (_, src, expected) => {
    const result: any = executeEpsil(new ComputeEngine(), src);
    expect(String(result.value ?? result.result)).toBe(expected);
  });

  // CE-3341: the type of the local `fs` is `list<function>`, which keeps no
  // effect. The effects of the call come from the value of `fs`.
  test('a deferred call of a closure in a local list that writes a local is rejected', () => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const r = ce
      .box([
        'Block',
        ['Declare', 'k', "'unknown'", 2],
        [
          'Declare',
          'fs',
          "'unknown'",
          ['List', ['Function', ['Block', ['AddTo', 'k', 1], 0]]],
        ],
        ['If', 'C', ['Block', ['Apply', ['At', 'fs', 1]], 'k'], 0],
      ])
      .evaluate();
    expect(r.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), C)'
    );
    ce.assign('C', true);
    expect(r.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), C)'
    );
  });

  test.each([
    [
      'a closure in a local list',
      'do { let k = 2; let fs = [() => { k += 1; 0 }]; if C { fs[1](); k } else { 0 } }',
    ],
    [
      'a closure in a nested local list',
      'do { let k = 2; let fs = [[() => { k += 1; 0 }]]; if C { fs[1][1](); k } else { 0 } }',
    ],
    [
      'a closure in a field of a local record',
      'do { let k = 2; let r = {f: () => { k += 1; 0 }}; if C { r.f(); k } else { 0 } }',
    ],
    [
      'the first closure of a local list',
      'do { let k = 2; let fs = [() => { k += 1; 0 }]; if C { First(fs)(); k } else { 0 } }',
    ],
    [
      'the last closure of a local list',
      'do { let k = 2; let fs = [() => 1, () => { k += 1; 0 }]; if C { Last(fs)(); k } else { 0 } }',
    ],
    [
      'a closure of the rest of a local list',
      'do { let k = 2; let fs = [() => 1, () => { k += 1; 0 }]; if C { Rest(fs)[1](); k } else { 0 } }',
    ],
    [
      'a closure in a local list, at an index that is not a literal',
      'do { let k = 2; let i = 1; let fs = [() => 1, () => { k += 1; 0 }]; if C { fs[i](); k } else { 0 } }',
    ],
    [
      'a closure in a local list of a function',
      'function f() { let k = 2; let fs = [() => { k += 1; 0 }]; if C { fs[1](); k } else { 0 } }\nf()',
    ],
  ])('a deferred call of %s that writes a local is rejected', (_, src) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const result: any = executeEpsil(ce, src);
    expect(result.diagnostics ?? []).toEqual([]);
    expect(String(result.value ?? result.result)).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), C)'
    );
  });

  test('a deferred call of a pure closure in a local list is held', () => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const result: any = executeEpsil(
      ce,
      'do { let k = 2; let fs = [() => 1]; if C { fs[1]() + k } else { 0 } }'
    );
    expect(String(result.value ?? result.result)).toBe(
      'If(C, {2 + Apply(() => 1)}, {0})'
    );
    ce.assign('C', true);
    expect((result.value ?? result.result).evaluate().toString()).toBe('3');
  });

  // A literal index or key selects its closure: a sibling that writes a
  // local does not count. The held form still names `k` (CE-3545).
  test.each([
    [
      'a local list with a writer at another index',
      'let fs = [() => 1, () => { k += 1; 0 }]',
      'fs[1]()',
    ],
    [
      'a local record with a writer in another field',
      'let r = {f: () => 1, g: () => { k += 1; 0 }}',
      'r.f()',
    ],
  ])('a deferred call of a pure closure in %s is held', (_, decl, call) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const result: any = executeEpsil(
      ce,
      `do { let k = 2; ${decl}; if C { ${call} + k } else { 0 } }`
    );
    expect(String(result.value ?? result.result)).toMatch(/^If\(C, /);
  });

  test('a value made outside the block keeps a global of the name of a local', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 100);
    ce.declare('z', 'unknown');
    ce.assign('z', ce.box(['Hold', ['Add', 'y', 1]]));
    const r = ce
      .box(['Block', ['Declare', 'y', "'unknown'", 3], 'z'])
      .evaluate();
    expect(r.toString()).toBe('Hold(y + 1)');
    expect(ce.box(['ReleaseHold', r]).evaluate().toString()).toBe('101');
  });

  test('a shield nested in the value of a block keeps the local', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 'k', "'unknown'", 3],
        ['List', ['HoldValues', ['Add', 'k', 1], 'k'], 'k'],
      ])
      .evaluate();
    expect(r.toString()).toBe('[k + 1,3]');
  });

  test('a function literal in an undecided branch reads the value of the local', () => {
    for (const name of ['a', 'k']) {
      const ce = new ComputeEngine();
      ce.declare('C', 'boolean');
      ce.assign(
        'f',
        ce.box([
          'Function',
          [
            'Block',
            ['Declare', 'k', "'unknown'", 'a'],
            [
              'If',
              'C',
              ['Function', ['Add', name, 'x'], 'x'],
              ['Function', 0, 'x'],
            ],
          ],
          'a',
        ])
      );
      const r = ce.box(['f', 5]).evaluate();
      expect(r.toString()).toBe('If(C, (x) => x + 5, (x) => 0)');
      ce.assign('C', ce.symbol('True'));
      expect(ce.box(['Apply', r.evaluate(), 1]).evaluate().toString()).toBe(
        '6'
      );
    }
  });

  // CE-2515: request the local coefficient before choosing the variable.
  test.each([
    ['a local of a block', 'do { let y = 3; D(evaluate(y) * t) }', '3'],
    ['the variable written', 'do { let y = 3; D(evaluate(y) * t, t) }', '3'],
    [
      'a local of a call',
      'function f() { let y = 3; D(evaluate(y) * t) }\nf()',
      '3',
    ],
    ['a parameter', 'function f(y) { D(evaluate(y) * t^2) }\nf(3)', '6t'],
    ['in a list', 'do { let y = 3; [D(evaluate(y) * t), 1] }', '[3,1]'],
    ['in a sum', 'do { let y = 3; D(evaluate(y) * t) + 1 }', '4'],
    ['in a product', 'do { let y = 3; 2 * D(evaluate(y) * t^2) }', '12t'],
    [
      'in a dictionary',
      'do { let y = 3; {"a": D(evaluate(y) * t)} }',
      '{"a" -> 3}',
    ],
    [
      'a parameter with the name of the argument',
      'function f(t) { let y = 3; D(evaluate(y) * t) }\nf(t)',
      '3',
    ],
    [
      'nested blocks',
      'do { let z = 2; do { let y = 3; D(evaluate(y) * t * evaluate(z)) } }',
      '6',
    ],
    [
      'a series with the variable written',
      'do { let y = 3; Series(y * Exp(t), t, 0, 2) }',
      '3 + 3t + 3/2 * t^2 + BigO(t^3)',
    ],
    [
      'a series',
      'do { let y = 3; Series(evaluate(y) * Sin(t)) }',
      '3t - 1/2 * t^3 + 1/40 * t^5 + BigO(t^7)',
    ],
    // With two unknowns, no variable is chosen: the local is read, and the
    // derivative stays.
    ['two unknowns', 'do { let y = 3; D(evaluate(y) * t * z) }', 'D(3t * z)'],
    // A branch that was not evaluated keeps the derivative: its formula can
    // call a function whose value changes before the branch is taken.
    [
      'an undecided branch',
      'do { let y = 3; if u > 0 { D(evaluate(y) * t) } else { 0 } }',
      'If(0 < u, {D(Evaluate(3) * t)}, {0})',
    ],
  ])('a derivative with no variable: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // An implicit variable is chosen after parameter substitution.
  test.each([
    [
      'a closure over a local',
      'let y = 3; let g = (t) => D(evaluate(y) * t^2); g(2)',
      'D(() => 12)',
    ],
    [
      'a definition before the local',
      'g(t) = D(evaluate(y) * t^2); let y = 3; g(2)',
      'D(() => 12)',
    ],
    [
      'a closure made by a call',
      'function f() { let y = 3; (t) => D(evaluate(y) * t^2) }\nf()(2)',
      'D(() => 12)',
    ],
    [
      'a closure over a parameter',
      'function f(y) { let g = (t) => D(evaluate(y) * t^2); g(2) }\nf(3)',
      'D(() => 12)',
    ],
    [
      'the variable written',
      'let y = 3; let g = (t) => D(evaluate(y) * t^2, t); g(2)',
      '12',
    ],
    // A free symbol among the candidates is the variable, as `t` is in
    // `function f(y) { D(evaluate(y) * t^2) }` above.
    ['a free symbol', 'let g = (t) => D(y * evaluate(t)^2); g(2)', '4'],
    [
      'a symbol argument',
      'let y = 3; let g = (t) => D(evaluate(y) * t^2); g(z)',
      '6z',
    ],
    [
      'in a list',
      'let y = 3; let g = (t) => [D(evaluate(y) * t^2), D(evaluate(y) * t^3)]; g(2)',
      '[D(() => 12),D(() => 24)]',
    ],
    ['a candidate x', 'let g = (t) => D(x * evaluate(t)^2); g(2)', '4'],
    [
      'a series',
      'let y = 3; let g = (t) => Series(evaluate(y) * Sin(t)); g(2)',
      'Series(3sin(2))',
    ],
    [
      'a series with the variable written',
      'let y = 3; let g = (t) => Series(evaluate(y) * Sin(t), t); g(2)',
      '14/5 + BigO(128)',
    ],
    // A delayed branch records the argument for insertion.
    [
      'an undecided branch',
      'let y = 3; let g = (t) => if u > 0 { D(evaluate(y) * t^2) } else { 0 }; g(2)',
      'If(0 < u, {D(Evaluate(y) * Evaluate(2)^2)}, {0})',
    ],
  ])('a derivative with no variable in a function: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // A local stays literal in a compound. Parameters supply their values.
  test.each([
    [
      'a local',
      'let y = 3; let g = (t) => { let u = t^2; D(y * u) }; g(2)',
      'D(u * y)',
    ],
    [
      'two parameters',
      'let y = 3; let g = (t, s) => D(y * t^2 * s); g(2, 5)',
      '20',
    ],
    ['one parameter', 'let y = 3; let g = (t) => D(y * t^2); g(2)', '4'],
  ])(
    'a derivative infers the variable after substitution: %s',
    (_, src, expected) => {
      expect(run(src)).toBe(expected);
    }
  );

  test.each([
    [
      'a local',
      'let y = 3; let g = (t) => { let u = t^2; if v > 0 { D(y * evaluate(u)) } else { 0 } }; g(2)',
      4,
    ],
    [
      'two parameters',
      'let y = 3; let g = (t, s) => if v > 0 { D(y * evaluate(t)^2 * evaluate(s)) } else { 0 }; g(2, 5)',
      20,
    ],
  ])('explicit coefficients in a delayed branch: %s', (_, src, expected) => {
    const ce = new ComputeEngine();
    const result: any = executeEpsil(ce, src);
    expect(result.diagnostics ?? []).toEqual([]);
    const value = result.value ?? result.result;
    expect(value.operator).toBe('If');
    ce.assign('v', 1);
    expect(value.evaluate().json).toBe(expected);
  });

  test.each([
    [
      'a series with a local',
      'let y = 3; let g = (t) => { let u = t^2; Series(y * Sin(u)) }; g(2)',
      ['Series', ['Multiply', 'y', ['Sin', 'u']]],
    ],
    // The variable written is kept.
    [
      'two parameters, the variable written',
      'let y = 3; let g = (t, s) => D(y * t^2 * s, t); g(2, 5)',
      60,
    ],
  ])('a derivative with no variable keeps none: %s', (_, src, expected) => {
    const result: any = executeEpsil(new ComputeEngine(), src);
    expect(result.diagnostics ?? []).toEqual([]);
    expect((result.value ?? result.result).json).toEqual(expected);
  });

  // A free symbol among the candidates that are left is still the variable.
  test.each([
    [
      'a local',
      'let g = (t) => { let u = t^2; D(y * evaluate(u)) }; g(2)',
      '4',
    ],
    [
      'two parameters',
      'let g = (t, s) => D(y * evaluate(t)^2 * evaluate(s)); g(2, 5)',
      '20',
    ],
  ])('a derivative in a free symbol: %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // An argument `1` reduces the formula to the bare symbol `y`.
  test.each([
    [
      'a local',
      'let y = 3; let g = (t) => { let u = t^2; D(y * evaluate(u)) }; g(1)',
    ],
    [
      'two parameters',
      'let y = 3; let g = (t, s) => D(y * evaluate(t)^2 * evaluate(s)); g(1, 1)',
    ],
  ])('a derivative whose formula becomes a symbol: %s', (_, src) => {
    const ce = new ComputeEngine();
    const result: any = executeEpsil(ce, src);
    expect(result.diagnostics ?? []).toEqual([]);
    const value = result.value ?? result.result;
    expect(value.json).toEqual(1);
    ce.assign('y', 3);
    expect(value.evaluate().json).toEqual(1);
  });

  test.each([
    ['limit(evaluate(p)*x, x, p)', '9'],
    ['series(evaluate(p)*t^4, t, 0, p)', 'BigO(t^4)'],
    ['D(evaluate(p)*t^4, [t, p])', '72t'],
    ['integrate(evaluate(p)*x, x, 0, p)', '27/2'],
    ['integrate(evaluate(p)*x, (x, 0, p))', '27/2'],
  ])(
    'a delayed formula keeps both the request and the ordinary value in %s',
    (formula, expected) => {
      const ce = new ComputeEngine();
      const result = executeEpsil(
        ce,
        `do { let p = 3; if u > 0 { ${formula} } else { 0 } }`
      );
      expect(result.diagnostics).toEqual([]);
      expect(result.value.operator).toBe('If');
      ce.assign('u', 1);
      expect(result.value.evaluate().toString()).toBe(expected);
    }
  );

  // Neither a stored coefficient nor a local of the call resolves the
  // ambiguity between the two written variables.
  test('a series with no variable stays without one when evaluated', () => {
    const ce = new ComputeEngine();
    const result: any = executeEpsil(
      ce,
      'let y = 3; let g = (t) => { let u = t^2; Series(y * Sin(u)) }; g(2)'
    );
    const value = result.value ?? result.result;
    ce.assign('y', 3);
    expect(value.evaluate().json).toEqual([
      'Series',
      ['Multiply', 'y', ['Sin', 'u']],
    ]);
  });

  test('the parameter of a returned closure supplies its argument', () => {
    expect(
      run(
        'let y = 3; let g = (t, s) => (y) => D(y * evaluate(t)^2 * evaluate(s)); g(2, 5)(7)'
      )
    ).toBe('D(() => 140)');
  });

  // The variable `k` of the set-builder shadows the parameter `k`: it holds
  // no value of the call, so `t` is not chosen, and `k` is not replaced.
  test('a derivative with no variable under a set-builder variable', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 3);
    const f = ce.box([
      'Function',
      [
        'Set',
        ['D', ['Multiply', 'y', ['Power', ['Evaluate', 't'], 2], 'k']],
        ['Condition', ['Element', 'k', 'Integers']],
      ],
      't',
      'k',
    ]);
    expect(ce.box(['Apply', f, 2, 7]).evaluate().json).toEqual([
      'Set',
      ['D', ['Multiply', 'y', ['Power', ['Evaluate', 2], 2], 'k']],
      ['Condition', ['Element', 'k', 'Integers']],
    ]);
  });

  test('a held derivative with no variable keeps the local', () => {
    expect(run('do { let y = 3; Hold(D(y * t)) }')).toBe('Hold(D(y * t))');
  });
});

// The end of `mk` replaces its parameters in the function that it returns, not
// in the local function `r`, which that function reads by its name.
describe('CE-4799: a local function reads a parameter of a call that has ended', () => {
  /** The value of `source`, and its value once `q` is 0.5. */
  const values = (source: string): [string, string] => {
    const ce = new ComputeEngine();
    const { value, diagnostics } = executeEpsil(ce, source);
    expect(diagnostics ?? []).toEqual([]);
    const symbolic = value!.toString();
    ce.assign('q', 0.5);
    return [symbolic, value!.evaluate().toString()];
  };

  test.each([
    [
      'the branch is the parameter',
      `function mk(a) { let r = n => if n < 1 { a } else { n }; z => r(z) }
let f = mk(2)
f(q)`,
      'If(q < 1, {2}, {q})',
      '2',
    ],
    [
      'the call is an operand',
      `function mk(a) { let r = n => if n < 1 { a } else { n }; z => z * r(z) }
let f = mk(2)
f(q)`,
      'q * If(q < 1, {2}, {q})',
      '1',
    ],
    [
      'a global has the name of the parameter',
      `function mk(a) { let r = n => if n < 1 { a } else { n }; z => r(z) }
let f = mk(2)
let a = 77
f(q)`,
      'If(q < 1, {2}, {q})',
      '2',
    ],
    [
      'the argument names a symbol of the caller with the name of the parameter',
      `function mk(a) { let r = n => if n < 1 { a } else { n }; z => r(z) }
let f = mk(a + 1)
f(q)`,
      'If(q < 1, {a + 1}, {q})',
      'a + 1',
    ],
    [
      'the arguments name the parameters in the other order',
      `function mk(a, b) { let r = n => if n < 1 { a - b } else { n }; z => r(z) }
let f = mk(b, a)
f(q)`,
      'If(q < 1, {-a + b}, {q})',
      '-a + b',
    ],
    [
      'two local functions',
      `function mk(a) { let r = n => if n < 1 { a } else { n }; let s = m => r(m) + 1; z => s(z) }
let f = mk(2)
f(q)`,
      'If(q < 1, {2}, {q}) + 1',
      '3',
    ],
    [
      'the parameter is a function',
      `function mk(a) { let r = n => if n < 1 { a(3) } else { n }; z => r(z) }
let f = mk(t => t^2)
f(q)`,
      'If(q < 1, {Apply((t) => t^2, 3)}, {q})',
      '9',
    ],
    [
      'the argument is a formula in the variable of the derivative',
      `function mk(a) { let r = n => if n < 1 { D(a * x, x) } else { n }; z => r(z) }
let f = mk(x)
f(q)`,
      'If(q < 1, {D(x * x, x)}, {q})',
      '2x',
    ],
    [
      'the argument has the name of the index of a sum',
      `function mk(a) { let r = n => if n < 1 { sum(a * k, (k, 1, 3)) } else { n }; z => r(z) }
let f = mk(k)
f(q)`,
      'If(q < 1, {sum_(k_1=1)^(3)(k * "k_1")}, {q})',
      '6k',
    ],
    [
      'another function writes the parameter',
      `function mk(a) { let r = n => if n < 1 { a } else { n }; (() => { a = a + 1; a }, z => r(z)) }
let (inc, f) = mk(1)
let v = f(q)
inc()
(v, f(q))`,
      '(If(q < 1, {1}, {q}), If(q < 1, {2}, {q}))',
      '(1, 2)',
    ],
    [
      'a function in the result writes the parameter',
      `function mk(a) { let r = n => (if n < 1 { a } else { n }, y => { a = a + y; a }); z => r(z) }
let f = mk(1)
let v = f(q)
(v[1], v[2](5), v[2](5), v[1])`,
      '(If(q < 1, {1}, {q}), 6, 11, If(q < 1, {1}, {q}))',
      '(1, 6, 11, 1)',
    ],
    [
      'each call of a function has its own parameter',
      `function mk(a) { let r = n => if n < 1 { a } else { n }; z => r(z) }
let f = mk(2)
let g = mk(3)
(f(q), g(q), f(q))`,
      '(If(q < 1, {2}, {q}), If(q < 1, {3}, {q}), If(q < 1, {2}, {q}))',
      '(2, 3, 2)',
    ],
  ])('%s', (_, source, symbolic, decided) => {
    expect(values(source)).toEqual([symbolic, decided]);
  });
});

describe('CE-4263: a part of an undecided branch that reads its variables later', () => {
  /** The value of `source` once `q` is `q`, in the engine that ran it and in
   * another engine that reads its MathJSON, which has no locals. */
  const values = (source: string, q: number): [string, string] => {
    const ce = new ComputeEngine();
    const { value, diagnostics } = executeEpsil(ce, source);
    expect(diagnostics ?? []).toEqual([]);
    const json = JSON.parse(JSON.stringify(value!.json));
    ce.assign('q', q);
    const other = new ComputeEngine();
    other.assign('q', q);
    return [
      value!.evaluate().toString(),
      other.box(json).evaluate().toString(),
    ];
  };

  // The programs of the issue, as written.
  test.each([
    [
      'a comprehension',
      'function g(a) { let c = a; if q > 0 { [c * n for n in 1..3] } else { [0] } }\ng(5)',
      1,
      '[5,10,15]',
    ],
    [
      'a numerical integral of a local function',
      'function g(a) { let c = a; let f = z => z + c; if q > 0 { nIntegrate(f, 0, 1) } else { 0 } }\ng(5)',
      1,
      '5.5',
    ],
    [
      'a numerical integral of a function that reads a local',
      'function g(a) { let c = a; if q > 0 { nIntegrate(x => x + c, 0, 1) } else { 0 } }\ng(5)',
      1,
      '5.5',
    ],
    [
      'an integral of a local function',
      'function g(k) { let f = z => z * k; if q > 0 { integrate(f, (0, 1)) } else { 0 } }\ng(5)',
      1,
      '5/2',
    ],
    [
      'a limit of a local function',
      'function g(k) { let f = z => z * k; if q > 0 { limit(f, 2) } else { 0 } }\ng(5)',
      1,
      '10',
    ],
    [
      'a map',
      'function g(a) { let c = a; if q > 0 { map(z => z + c, [1, 2]) } else { [0] } }\ng(5)',
      1,
      '[6,7]',
    ],
    [
      'a filter',
      'function g(a) { let c = a; if q > 0 { filter([1, 7], z => z > c) } else { [0] } }\ng(5)',
      1,
      '[7]',
    ],
    [
      'a comprehension in a local function that reads a parameter',
      'function mk(a) { let r = n => if n < 1 { [a * j for j in 1..3] } else { [n] }; z => r(z) }\nlet f = mk(2)\nf(q)',
      0.5,
      '[2,4,6]',
    ],
    [
      'a pipe in a local function that reads a parameter',
      'function mk(a) { let r = n => if n < 1 { [1, 2] |> map(j => a * j) } else { [n] }; z => r(z) }\nlet f = mk(2)\nf(q)',
      0.5,
      '[2,4]',
    ],
  ])('%s', (_, source, q, expected) => {
    expect(values(source, q)).toEqual([expected, expected]);
  });

  const inBranch = (body: string, argument: string) =>
    `function g(a) { let c = a; let f = z => z * c; if q > 0 { ${body} } else { [0] } }\ng(${argument})`;

  test.each([
    ['[c * n for n in 1..3]', 'n', '[n,2n,3n]'],
    ['[c * n for n in 1..c]', '3', '[3,6,9]'],
    ['[n for n in 1..9 if n > c]', '5', '[6,7,8,9]'],
    ['[[c * n * m for n in 1..2] for m in 1..2]', '5', '[[5,10],[10,20]]'],
    ['[map(z => z * c + n, [1, 2]) for n in 1..2]', '5', '[[6,11],[7,12]]'],
    ['[f(n) for n in 1..2]', '5', '[5,10]'],
    ['[map(f, [n]) for n in 1..2]', '5', '[[5],[10]]'],
    ['[nIntegrate(x => x + c * n, 0, 1) for n in 1..2]', '5', '[5.5,10.5]'],
    ['[nIntegrate(x => x + c * n, 0, 1) for n in 1..2]', 'x', '[NaN,NaN]'],
    ['take([c * n for n in 1..oo], 2)', '5', '[5,10]'],
    ['length([c * n for n in 1..c])', '5', '5'],
    ['reverse(1..c)', '3', '[3,2,1]'],
    ['[1, 2] |> map(j => c * j)', 'j', '[j,2j]'],
    ['[1, 2] |> map(t => f(t))', '5', '[5,10]'],
    [
      '[1, 2] |> map(j => [j * c * k for k in 1..2])',
      'j + k',
      '[[j + k,2(j + k)],[2(j + k),4(j + k)]]',
    ],
    ['[1, 2, 7] |> takeWhile(j => j < c)', '5', '[1,2]'],
    ['[1, 2, 7] |> dropWhile(j => j < c)', '5', '[7]'],
    ['[1, 2] |> flatMap(j => [j, c])', '5', '[1,5,2,5]'],
    ['[1, 7] |> maxBy(j => (j - c)^2)', '5', '1'],
    ['y |> (t => expand(t * (t + c)))', '5', 'y^2 + 5y'],
    ['let d = 3; map(z => z * d, [1, 2])', '5', '[3,6]'],
    ['let d = c + 1; map(z => z * c * d, [1, 2])', '5', '[30,60]'],
    ['let d = c; filter([1, 7], z => z > d)', '5', '[7]'],
    ['1 |> (t => table(c + t, (c, 2)))', '5', '[2,3]'],
    ['1 |> (t => table(c + t, (k, 2)))', '5', '[6,6]'],
    ['6 |> (t => factor(x^2 - c * x + t, x))', '5', '(x - 3) * (x - 2)'],
    ['1 |> (t => factor(c^2 - t, x))', 'x', '(x - 1) * (x + 1)'],
    ['1 |> (t => distribute(c * (t + x)))', '5', '5x + 5'],
    ['1 |> (t => table(k => k + t, c + 1))', '2', '[2,3,4]'],
    ['1 |> (t => [c + t for c in 1..2])', '5', '[2,3]'],
    ['nIntegrate(c, 0, 1)', 'x^2', '0.3333333333333333'],
    ['nIntegrate(c, 0, 1)', 'x', '0.5'],
    ['nIntegrate(2 * c, 0, 1)', 'x^2', '0.6666666666666666'],
    ['nLimit(x => x + c, 2)', '5', '7'],
    ['nLimit(f, 2)', '5', '10'],
  ])('%s with the argument %s', (body, argument, expected) => {
    const source = inBranch(body, argument);
    // The same value as with the condition decided before the call.
    const decided = new ComputeEngine();
    decided.assign('q', 1);
    expect(executeEpsil(decided, source).value!.evaluate().toString()).toBe(
      expected
    );
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, source);
    const json = JSON.parse(JSON.stringify(value!.json));
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe(expected);
    const other = new ComputeEngine();
    other.assign('q', 1);
    expect(other.box(json).evaluate().toString()).toBe(expected);
  });

  test.each([
    [
      'the locals of an inner block and of the call',
      'function g(a) { let c = a; do { let d = c + 1; if q > 0 { map(z => z * c * d, [1, 2]) } else { [0] } } }\ng(5)',
      '[30,60]',
    ],
    [
      'the locals of two functions',
      'function mk(a) { let c = a; z => { let d = c + 1; if z > 0 { [t * c * d for t in 1..2] } else { [0] } } }\nmk(5)(q)',
      '[30,60]',
    ],
    [
      'a local with the name of a local of a function that the branch calls',
      'function g(b) { let c = b; let k = a => { let c = 1; a + c }; if q > 0 { [k(c * n) for n in 1..2] } else { [0] } }\ng(5)',
      '[6,11]',
    ],
    [
      'a local function with the name of a local of a function that the branch calls',
      'function g(b) { let f = z => z * b; let k = a => { let f = z => 1; 2 * a + f(1) }; if q > 0 { k(3 * limit(f, 2)) } else { 0 } }\ng(5)',
      '61',
    ],
    [
      'a map that names a variable of its block and a local of the call',
      'function g(a) { let c = a; let k = u => { let c = 1; u + c }; if q > 0 { let d = 3; map(z => if z > 0 { c * z } else { d }, [1, k(1)]) } else { [0] } }\ng(5)',
      '[5,10]',
    ],
    [
      'a bound with no value in place of a condition',
      'function g(a) { let c = a; let f = z => z + c; nIntegrate(f, 0, q) }\ng(5)',
      '5.5',
    ],
  ])('%s', (_, source, expected) => {
    expect(values(source, 1)).toEqual([expected, expected]);
  });

  // An assignment stores the value that the variable holds then.
  test.each([
    [
      'a comprehension',
      'function g(a) { let c = a; let r = if q > 0 { [c * n for n in 1..3] } else { [0] }; c = 100; r }\ng(5)',
      '[5,10,15]',
    ],
    [
      'a map',
      'function g(a) { let c = a; let r = if q > 0 { map(z => z + c, [1, 2]) } else { [0] }; c = 100; r }\ng(5)',
      '[6,7]',
    ],
    [
      'a pipe',
      'function g(a) { let r = if q > 0 { [1, 2] |> map(z => z + a) } else { [0] }; a = 100; r }\ng(5)',
      '[6,7]',
    ],
    [
      'a reduction',
      'function g(a) { let c = a; let r = if q > 0 { reduce([1, 2], (u, v) => u + v * c) } else { 0 }; c = 100; r }\ng(5)',
      '11',
    ],
    [
      'a limit of a local function',
      'function g(a) { let c = a; let f = z => z + c; let r = if q > 0 { limit(f, 1) } else { 0 }; f = z => 0; r }\ng(5)',
      '6',
    ],
    [
      'the variable of a loop',
      'let r = []\nfor c in 1..2 { r = [...r, if q > 0 { [c * n for n in 1..2] } else { [0] }] }\nr',
      '[[1,2],[2,4]]',
    ],
    [
      'the variable of a loop, in a numerical integral',
      'function g(a) { let r = []; for k in 1..2 { r = [...r, if q > 0 { nIntegrate(x => k * x + a, 0, 1) } else { 0 }] }; r }\ng(5)',
      '[5.5,6]',
    ],
    [
      'a variable of the program',
      'let c = 5\nlet r = if q > 0 { [c * n for n in 1..3] } else { [0] }\nc = 100\nr',
      '[5,10,15]',
    ],
  ])('a stored branch with %s', (_, source, expected) => {
    expect(values(source, 1)).toEqual([expected, expected]);
  });

  test.each([
    [
      'a variable that holds a function',
      'let f = z => 100 * z\nfunction g(e) { let f = z => z; let u = f(1); if q > 0 { e } else { u } }\ng(nIntegrate(f, 0, q))',
      '50',
    ],
    [
      'a function definition',
      'function f(z) { 100 * z }\nfunction g(e) { let f = z => z; let u = f(1); e + 0 * u }\ng(nIntegrate(f, 0, q))',
      '50',
    ],
    [
      'a name in a pipe',
      'let c = 7\nfunction g(e) { let c = 1; if q > 0 { e } else { [c] } }\ng(if q > 0 { [1, 2] |> map(j => c * j) } else { [0] })',
      '[7,14]',
    ],
  ])(
    '%s of the caller is not a local of the same name',
    (_, source, expected) => {
      const ce = new ComputeEngine();
      const { value } = executeEpsil(ce, source);
      ce.assign('q', 1);
      expect(value!.evaluate().toString()).toBe(expected);
    }
  );

  test('a quotation keeps the name', () => {
    expect(
      values(
        'function g(a) { let c = a; if q > 0 { [1, 2] |> map(j => Hold(c + j)) } else { [c] } }\ng(5)',
        1
      )
    ).toEqual(['[Hold(c + j),Hold(c + j)]', '[Hold(c + j),Hold(c + j)]']);
  });
});
