import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { compileSlice } from '../../../../src/compute-engine/compilation/ir/index';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

// Compiled arithmetic is machine arithmetic: a float where the interpreter
// gives an exact number is expected. An operation that reads every digit of
// its operand is different. The remainders (`Mod`, `Remainder`) and the
// common divisor and multiple (`GCD`, `LCM`) of a double beyond 2^53 - 1 are
// computed on the rounding of the value, not on the value, so they give a
// different number: the double of `2^60 + 1` has the remainder `6` by 10, and
// the interpreter answers `7`. On JavaScript the value is NaN for a dividend
// whose static type is an integer (`docs/COMPILATION-MODEL.md`, "Integer
// operations beyond the safe integer range"; CE-3234).

const ce = new ComputeEngine();
ce.declare('k', 'real');
// `GCD` and `LCM` do not type their operands, so the inputs are declared.
ce.declare('x', 'real');
ce.declare('m', 'real');

function compiled(json: unknown) {
  const r = compile(ce.box(json as never), { fallback: false });
  expect(r.success).toBe(true);
  return r;
}

function runWith(json: unknown, vars: Record<string, number>): unknown {
  return compiled(json).run!(vars as never);
}

describe('an operand beyond the safe integer range', () => {
  it('Mod by 1 is not checked: its value does not depend on the lost digits', () => {
    // The remainder by 1 of every double beyond 2^53 is 0, which is also the
    // exact answer for the integer the double rounds.
    expect(runWith(['Mod', 'x', 1], { x: 2 ** 60 })).toBe(0);
  });
});

describe('CE-3234: the remainder of an integer beyond the safe integers', () => {
  const engine = new ComputeEngine();
  engine.declare('n', 'integer');
  engine.declare('p', 'integer<0..>');
  engine.declare('small', 'integer<0..1000>');
  engine.declare('y', 'real');
  engine.declare('L', 'list<integer>');
  const code = (json: unknown, options = {}) =>
    compile(engine.box(json as never), { fallback: false, ...options });
  const MAX = Number.MAX_SAFE_INTEGER;

  /** The value of the call `call` of the Epsil program `source`, compiled. */
  const call = (source: string, json: unknown) => {
    const own = new ComputeEngine();
    const { diagnostics } = executeEpsil(own, source);
    expect(diagnostics).toEqual([]);
    const r = compile(own.box(json as never), { fallback: false });
    return {
      text: `${r.preambleOnce}\n${r.code}`,
      value: r.run!() as unknown,
      interpreted: own.box(json as never).evaluate().json,
    };
  };

  it('a linear congruential generator is NaN from the first lost product', () => {
    const r = call(
      'function lcg(seed: integer, n: integer) { let x = seed; let out = []; for _ in 1..n { x = (1103515245 * x + 12345) % 2147483648; out = [...out, x] }; out }',
      ['lcg', 7, 5]
    );
    expect(r.interpreted).toEqual([
      'List',
      1282168116,
      642666333,
      712265938,
      1486001571,
      2131988640,
    ]);
    expect(r.value).toEqual([1282168116, NaN, NaN, NaN, NaN]);
  });

  // An integer cell holds no NaN: the store of the lost word throws.
  it('a seed table of integer cells throws at the lost word', () => {
    const table =
      'function table(seed: integer) { let mt = arrayFrom([seed, 0, 0], "integer"); for i in 1..2 { let prev = mt[i]; mt[i + 1] = (1812433253 * bitXor(prev, bitShiftRight(prev, 30)) + i) % 4294967296 }; listFrom(mt) }';
    expect(() => call(table, ['table', 5489])).toThrow(/incompatible-type/);
  });

  it.each([
    [['Mod', 'n', 7], { n: MAX }, MAX % 7],
    [['Mod', 'n', 7], { n: MAX + 1 }, NaN],
    [['Mod', 'n', 7], { n: -MAX - 1 }, NaN],
    [['Mod', 'n', 1], { n: 2 ** 60 }, 0],
    [['Mod', 'n', 'y'], { n: 2 ** 60, y: 1 }, 0],
    [['Mod', 'n', 'y'], { n: 2 ** 60, y: 7 }, NaN],
    [['Mod', ['Multiply', 'n', 'n'], 7], { n: 1e9 + 1 }, NaN],
    [['Mod', ['Factorial', 'n'], 7], { n: 25 }, NaN],
    [['Mod', ['Factorial', 'n'], 7], { n: 5 }, 1],
    [['Mod', ['Power', 2, 'p'], 7], { p: 80 }, NaN],
    [['Remainder', 'n', 7], { n: MAX }, 3],
    [['Remainder', 'n', 7], { n: MAX + 1 }, NaN],
    [['Mod', 'L', 7], { L: [2 ** 60, 5] }, [NaN, 5]],
    // A real dividend is the double that the host gives.
    [['Mod', 'y', 7], { y: 1e20 }, 2],
  ])('%j at %j is %p', (json, vars, expected) => {
    expect(code(json).run!(vars as never)).toEqual(expected);
  });

  it('the check is the same with no passes', () => {
    const run = (n: number, passes: boolean) =>
      compileSlice(engine.box(['Mod', ['Multiply', 'n', 'n'], 7]), {
        target: 'javascript',
        passes: passes ? undefined : false,
      }).run({ n });
    for (const passes of [true, false]) {
      expect(run(5, passes)).toBe(4);
      expect(run(1e9 + 1, passes)).toBe(NaN);
    }
  });

  it('no check where the range of the dividend is safe', () => {
    const sum = (body: unknown, last: unknown) => [
      'Sum',
      body,
      ['Limits', 'k', 1, last],
    ];
    for (const json of [
      ['Mod', 'small', 7],
      ['Mod', ['Add', ['Multiply', 'small', 1000], 5], 7],
      ['Remainder', 'small', 7],
      ['Mod', ['Length', 'L'], 7],
      ['Mod', ['Min', ['Max', 'n', 0], 63], 7],
      sum(['Mod', 'k', 7], 'n'),
      sum(['Mod', ['Multiply', 1000, 'k'], 7], 'n'),
      sum(['Mod', ['Power', 'k', 2], 7], 1000),
    ])
      expect(code(json).code).toMatch(/_SYS\.ir\.(mod|remainder)\(/);
    for (const json of [
      ['Mod', 'n', 7],
      ['Mod', ['Min', 'n', 63], 7],
      sum(['Mod', ['Power', 'k', 2], 7], 'n'),
    ])
      expect(code(json).code).toContain('_SYS.ir.safemod(');
  });

  it('a local bounded by its own remainder has no check', () => {
    const r = call(
      'function minstd(n: integer) { let x = 1; for _ in 1..n { x = (16807 * x) % 2147483647 }; x }',
      ['minstd', 10]
    );
    expect(r.text).not.toContain('safemod');
    expect(r.value).toBe(r.interpreted);
  });

  it('an element written in place keeps the check', () => {
    const r = call(
      'function f(n: integer) { let a = [1, 2]; a[1] = n * n; a[1] % 7 }',
      ['f', 1000000001]
    );
    expect(r.text).toContain('safemod');
    expect(r.value).toBe(NaN);
  });

  // The static type of the dividend is `number` or a wide union, and the
  // program computes it from integers only.
  it.each([
    [
      'a 64-bit constant in a local',
      'function f(s: integer, n: integer) { let a = 6364136223846793005; let x = s; for _ in 1..n { x = (a * x + 1442695040888963407) % 18446744073709551616 }; x }',
      ['f', 7, 3],
    ],
    [
      'a recursive function with no declared result',
      'function g(n: integer) { if n <= 1 { 1 } else { n * g(n - 1) } }; function f(n: integer) { g(n) % 7 }',
      ['f', 25],
    ],
    [
      'the maximum of a list local',
      'function f(n: integer) { let b = [n * n, 5]; max(b) % 7 }',
      ['f', 1000000001],
    ],
    [
      'the argument of a parameter with no declared type',
      'function next(x) { (x * 6364136223846793005 + 1) % 18446744073709551616 }; function f(n: integer) { let x = n; for _ in 1..5 { x = next(x) }; x }',
      ['f', 3],
    ],
    [
      'the square of a local',
      'function f(n: integer) { let m = 2^61 - 1; let x = n; for _ in 1..4 { x = x^2 % m }; x }',
      ['f', 1000000001],
    ],
    [
      'the square of a 64-bit constant',
      'function f(n: integer) { let x = 6364136223846793005; (x^2) % 1000003 }',
      ['f', 1],
    ],
    [
      'an element of a list written in place',
      'function f(n: integer) { let a = [6364136223846793005, 5]; a[1] = a[1] + n; a[1] % 1000 }',
      ['f', 3],
    ],
    [
      'the square of a checked remainder',
      'function g(a, m) { let x = a % m; (x*x) % m }; function f(n: integer) { g(n, 2305843009213693951) }',
      ['f', 9007199254],
    ],
    [
      'a modular power',
      'function g(a, b, m) { let r = 1; let x = a % m; let k = b; while k > 0 { if k % 2 == 1 { r = (r * x) % m }; x = (x*x) % m; k = floor(k/2) }; r }; function f(n: integer) { g(n, 100, 2^61 - 1) }',
      ['f', 3],
    ],
    [
      'the product of a bit operation (FNV-1a)',
      'function f(n: integer) { let h = 14695981039346656037; for c in [n, 98] { h = bitXor(h, c); h = (h * 1099511628211) % 18446744073709551616 }; h }',
      ['f', 97],
    ],
    [
      'an element of a long table of 64-bit integers',
      `function f(n: integer) { let K = [${Array.from({ length: 200 }, (_, i) => 6364136223846793005n + 1234567891011n * BigInt(i)).join(', ')}]; (K[2] + n) % 1000 }`,
      ['f', 3],
    ],
    // The engine types `1.0e17` as an integer, and so the product.
    [
      'the product of a float constant of an integer type',
      'function f(n: integer) { const c = 1.0e17; (c * n) % 7 }',
      ['f', 1],
    ],
  ])('%s is an integer dividend', (_, source, json) => {
    expect(call(source, json).value).toBe(NaN);
  });

  // The call has two results, the length of the list and the list.
  it('an element of a list that a function returns', () => {
    const source = (first: string) =>
      `function g(n: integer) { let a = ${first}; [a + k for k in 1..n] }; function f(n: integer) { let v = g(n); let x = v[1]; x % 7 }`;
    expect(call(source('2^60'), ['f', 3]).value).toBe(NaN);
    expect(call(source('1.5e20'), ['f', 3]).value).not.toBe(NaN);
    const small = call(source('10'), ['f', 3]);
    expect(small.value).toBe(4);
    expect(small.interpreted).toBe(4);
  });

  // The double of a float literal is its exact value.
  it.each([
    [
      'function f(n: integer) { let a = 1.5e20; a = a * n; a % 7 }',
      ['f', 1],
      3,
    ],
    [
      'function g(x) { x % 7 }; function f(n: integer) { g(1.0e17 * n) }',
      ['f', 1],
      5,
    ],
  ])('%s is not checked', (source, json, expected) => {
    const r = call(source, json);
    expect(r.value).toBe(expected);
    expect(ce.box(r.interpreted as never).re).toBe(expected);
  });

  it('a value computed from a real is not checked', () => {
    const real =
      'function f(x: real) { let a = x; for _ in 1..3 { a = a * 2 }; a % 7 }';
    expect(call(real, ['f', 110000000000000000]).value).toBe(2);
  });

  it('the bigint mode is exact', () => {
    const r = code(['Mod', 'n', 10], { mode: 'bigint' });
    expect(r.run!({ n: 2n ** 60n + 1n } as never)).toBe(7n);
  });
});

describe('safe integers agree with the interpreter', () => {
  const values = [-1000003, -17, -7, -1, 0, 1, 7, 17, 360, 1000003, 2 ** 52];
  const divisors = [-7, -3, 3, 7, 10, 97];

  it('Mod', () => {
    const r = compiled(['Mod', 'x', 'm']);
    // `+ 0` reads a signed zero as `0`: compiled code gives no fidelity at
    // signed zeros.
    for (const x of values)
      for (const m of divisors)
        expect((r.run!({ x, m } as never) as number) + 0).toBe(
          ce.box(['Mod', x, m]).evaluate().re
        );
  });
});

describe('constant fold of an operand beyond the safe integer range', () => {
  const folded = (json: unknown) => {
    const r = compiled(json);
    return { code: r.code, value: r.run!({} as never) };
  };

  it.each([
    [['Mod', ['Power', 2, 100], 7], 2],
    [['Mod', ['Add', ['Power', 2, 60], 1], 10], 7],
    [['GCD', ['Power', 2, 100], 6], 2],
  ])('%j folds to %p', (json, expected) => {
    expect(ce.box(json as never).evaluate().re).toBe(expected);
    expect(folded(json).value).toBe(expected);
  });

  it('a digit operator throws for an operand beyond the range (CE-233)', () => {
    // `DigitSum` reads every digit: of the double 2^1000 it would sum the
    // digits of a number that the rounding may have made.
    expect(() => runWith(['DigitSum', ['Power', 'x', 1000]], { x: 2 })).toThrow(
      /safe integer range/
    );
    expect(runWith(['DigitSum', ['Power', 'x', 10]], { x: 2 })).toBe(7);
  });
});
