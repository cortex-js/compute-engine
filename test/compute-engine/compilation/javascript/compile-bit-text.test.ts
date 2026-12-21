import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const options = { fallback: false, constantFold: false } as const;

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

describe('JavaScript text of a binary digit', () => {
  // The digits are written with arithmetic, not with `integerString`, because
  // `String(floor(m / 2^k) % 2)` is the expression under test.
  const defs = `function toBits(m: integer, width: integer) -> string {
  stringJoin([String(floor(m / 2^(width - k)) % 2) for k in 1..width])
}

function covers(imp: string, m: integer) -> boolean {
  let bits = toBits(m, length(imp))
  all(1..length(imp), k => imp[k] == "-" or imp[k] == bits[k])
}`;

  test.each([false, true])(
    'application calls with folding %s',
    (constantFold) => {
      const ce = program(defs);
      const opts = { ...options, constantFold };
      for (const [name, first] of [
        ['toBits', 'integer'],
        ['covers', 'string'],
      ]) {
        const fn = ce.box([
          'Function',
          [name, 'a', 'b'],
          ['Typed', 'a', "'" + first + "'"],
          ['Typed', 'b', "'integer'"],
        ]);
        const typed = compile(fn, opts);
        expect(typed.freeSymbols).toEqual([]);
        function check(
          a: string | number,
          b: number,
          expected: string | boolean
        ) {
          const call = ce.box([
            name,
            typeof a === 'string' ? { str: a } : a,
            b,
          ]);
          const value =
            typeof expected === 'string'
              ? ce.string(expected)
              : ce.box(expected ? 'True' : 'False');
          expect(call.evaluate().isSame(value)).toBe(true);
          expect(compile(call, opts).run!()).toBe(expected);
          expect(typed.run!(a, b)).toBe(expected);
        }
        if (name === 'toBits') {
          for (const [n, width] of [
            [3, 4],
            [0, 3],
            [-7, 5],
            [22, 3],
            [1, 35],
          ]) {
            check(
              n,
              width,
              BigInt.asUintN(width, BigInt(n)).toString(2).padStart(width, '0')
            );
          }
        } else {
          check('0-01', 0, false);
          check('0-01', 5, true);
          check('---1', -1, true);
        }
      }
    }
  );

  test('sign extension and negative positions', () => {
    const ce = program('');
    ce.declare('m', 'integer');
    ce.declare('k', 'integer');
    const digit = ce.box([
      'String',
      ['Mod', ['Floor', ['Divide', 'm', ['Power', 2, 'k']]], 2],
    ]);
    const js = compile(digit, options);
    const big = compile(digit, { ...options, mode: 'bigint' } as never);
    for (const [m, k] of [
      [-1, 1024],
      [0, -1100],
      [7, -1],
      [-3, 2],
      [Number.MAX_SAFE_INTEGER, 52],
    ]) {
      const expected = String((BigInt(m) >> BigInt(k)) & 1n);
      expect(digit.subs({ m, k }).evaluate().isSame(ce.string(expected))).toBe(
        true
      );
      expect(js.run!({ m, k })).toBe(expected);
      // The bigint mode computes the quotient exactly: the digit, or the
      // `RangeError` of `2^k` at a negative `k`, which is not an integer.
      const exact = () => big.run!({ m: BigInt(m), k: BigInt(k) } as never);
      if (k < 0) expect(exact).toThrow(RangeError);
      else expect(exact()).toBe(expected);
    }
    for (const target of [
      { to: 'interval-js' },
      { to: 'glsl' },
    ] as const)
      expect(() => compile(digit, { ...options, ...target })).toThrow();
  });

  test('the dividend runs once', () => {
    const ce = program(`function digit(m: integer, k: integer) {
      let x = 0
      let s = String(floor((if m > 0 { x = x + 1; m } else { 0 }) / 2^k) % 2)
      if x == 1 { s } else { "bad" }
    }`);
    const call = ce.box(['digit', 7, 1]);
    expect(call.evaluate().isSame(ce.string('1'))).toBe(true);
    expect(compile(call, options).run!()).toBe('1');
  });

  test('a real exponent keeps the ordinary power', () => {
    const ce = program('');
    ce.declare('t', 'real');
    ce.declare('k', 'integer');
    const text = ce.box([
      'String',
      ['Mod', ['Floor', ['Divide', 'k', ['Power', 2, 't']]], 2],
    ]);
    expect(compile(text, options).run!({ k: 2, t: 0.5 })).toBe('1');
  });

  test('an integer lane alone cannot establish a digit', () => {
    const ce = program('');
    ce.declare('t', 'real');
    ce.declare('k', 'integer');
    for (const x of [
      ['Ln', 't'],
      ['Divide', 't', ['Power', 2, 'k']],
      ['Divide', 'k', ['Power', 3, 'k']],
    ]) {
      const text = ce.box(['String', ['Mod', ['Floor', x], 2]]);
      expect(() => compile(text, options)).toThrow('String of an operand');
    }
  });
});
