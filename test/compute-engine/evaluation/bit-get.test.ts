/**
 * `BitGet(n, k)`, the bit `k` of an integer `n` (CE-3368): 0 or 1, bit 0
 * the least significant bit, a negative `n` read in two's complement, and
 * the same value in compiled code, in the double mode and in the `bigint`
 * mode.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { REAL_FUNCTIONS } from '../../../src/compute-engine/compilation/javascript-runtime';
import { bbitGet } from '../../../src/compute-engine/compilation/bigint-runtime';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
ce.declare('a', 'integer');
ce.declare('b', 'integer');

const value = (json: unknown) =>
  JSON.stringify(ce.box(json as any).evaluate().json);

const epsil = (source: string) =>
  JSON.stringify(executeEpsil(new ComputeEngine(), source).value?.json);

describe('the interpreter', () => {
  test.each([
    [['BitGet', 10, 1], '1'],
    [['BitGet', 10, 0], '0'],
    [['BitGet', 10, 3], '1'],
    [['BitGet', 10, 4], '0'],
    // Two's complement: infinitely many leading 1 bits.
    [['BitGet', -1, 100], '1'],
    [['BitGet', -6, 0], '0'],
    [['BitGet', -6, 1], '1'],
    [['BitGet', -6, 2], '0'],
    [['BitGet', -6, 3], '1'],
    [['BitGet', 0, 0], '0'],
    [['BitGet', ['Power', 2, 100], 100], '1'],
    [['BitGet', ['Power', 2, 100], 99], '0'],
    [['BitGet', 5, 10000000000], '0'],
    [['BitGet', -5, 10000000000], '1'],
  ])('%j is %s', (json, expected) => expect(value(json)).toBe(expected));

  test('a negative index is an error', () => {
    const result = ce.box(['BitGet', 10, -1]).evaluate();
    expect(result.operator).toBe('Error');
    expect(JSON.stringify(result.json)).toContain(
      'expected-non-negative-integer'
    );
  });

  test('a list operand threads, as for the shifts', () => {
    expect(value(['BitGet', 10, ['List', 3, 2, 1, 0]])).toBe(
      '["List",1,0,1,0]'
    );
    expect(value(['BitGet', ['List', 1, 2, 3], 1])).toBe('["List",0,1,1]');
  });

  test('the result type is 0 or 1', () => {
    expect(ce.box(['BitGet', 'a', 'b']).type.toString()).toBe('integer<0..1>');
  });

  test('an unknown operand stays unevaluated', () => {
    expect(value(['BitGet', 'a', 1])).toBe('["BitGet","a",1]');
  });

  test('a real operand that is not an integer is a type error', () => {
    expect(ce.box(['BitGet', 2.5, 1]).isValid).toBe(false);
  });
});

describe('Epsil', () => {
  // The witness of CE-3368, as written.
  test('bitGet(10, 1) is 1 and bitGet(10, 0) is 0', () => {
    expect(epsil('bitGet(10, 1)')).toBe('1');
    expect(epsil('bitGet(10, 0)')).toBe('0');
  });

  test('the cases of the proposal', () => {
    expect(epsil('bitGet(-1, 100)')).toBe('1');
    expect(epsil('bitGet(10, [3, 2, 1, 0])')).toBe('["List",1,0,1,0]');
    expect(epsil('bitGet(10, -1)')).toContain('expected-non-negative-integer');
  });

  test('the binary digits of a number, as in the applications', () => {
    // `bit(k, q) = floor(k / 2^q) % 2` of `quantum-computing`.
    expect(
      epsil('let bit = (k, q) => bitGet(k, q)\n[bit(5, q) for q in 0..3]')
    ).toBe('["List",1,0,1,0]');
    expect(
      epsil(
        'let width = 4\nlet m = 6\nstringJoin([String(bitGet(m, width - k)) for k in 1..width])'
      )
    ).toBe(`"'0110'"`);
  });
});

describe('the kernels of compiled code', () => {
  test('the double kernel', () => {
    const f = REAL_FUNCTIONS.bitget;
    expect([f(10, 0), f(10, 1), f(10, 3), f(-1, 100), f(-6, 1)]).toEqual([
      0, 1, 1, 1, 1,
    ]);
    expect(f(2 ** 60, 60)).toBe(1);
    expect(f(2 ** 60, 59)).toBe(0);
    expect(f(-1, 2000)).toBe(1);
    expect(f(1, 2000)).toBe(0);
    expect(f(10, -1)).toBeNaN();
    expect(f(2.5, 1)).toBeNaN();
    expect(f(NaN, 1)).toBeNaN();
    expect(f(Infinity, 1)).toBeNaN();
  });

  test('the bigint helper', () => {
    expect(bbitGet(10n, 1n)).toBe(1n);
    expect(bbitGet(-1n, 100n)).toBe(1n);
    expect(bbitGet(2n ** 100n, 100n)).toBe(1n);
    expect(() => bbitGet(10n, -1n)).toThrow(RangeError);
  });
});

describe('compiled code', () => {
  const cases: [number, number][] = [
    [10, 0],
    [10, 1],
    [10, 3],
    [-1, 100],
    [-6, 0],
    [-6, 1],
    [2 ** 40 + 4, 2],
    [2 ** 40 + 4, 40],
  ];
  const interpreted = (a: number, b: number) =>
    ce.box(['BitGet', a, b]).evaluate().re;

  test.each(cases)('BitGet(%d, %d) in the double mode', (a, b) => {
    const result = compile(ce.box(['BitGet', 'a', 'b']), {
      to: 'javascript',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a, b })).toBe(interpreted(a, b));
  });

  test.each(cases)('BitGet(%d, %d) in the bigint mode', (a, b) => {
    const result = compile(ce.box(['BitGet', 'a', 'b']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a: BigInt(a), b: BigInt(b) })).toBe(
      BigInt(interpreted(a, b))
    );
  });

  test('a list of indexes threads', () => {
    const result = compile(ce.box(['BitGet', 'a', ['List', 3, 2, 1, 0]]), {
      to: 'javascript',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a: 10 })).toEqual([1, 0, 1, 0]);
  });

  test('a negative index gives NaN, or throws in the bigint mode', () => {
    const double = compile(ce.box(['BitGet', 'a', 'b']), { to: 'javascript' });
    expect(double.run!({ a: 10, b: -1 })).toBeNaN();
    const big = compile(ce.box(['BitGet', 'a', 'b']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(() => big.run!({ a: 10n, b: -1n })).toThrow(RangeError);
  });

  test('the bigint mode is exact above 2^53', () => {
    const result = compile(ce.box(['BitGet', 'a', 'b']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.run!({ a: 2n ** 100n + 2n, b: 1n })).toBe(1n);
    expect(result.run!({ a: 2n ** 100n + 2n, b: 100n })).toBe(1n);
  });

  test('GLSL declines, as for the other bitwise operators', () => {
    expect(compile(ce.box(['BitGet', 'a', 'b']), { to: 'glsl' }).success).toBe(
      false
    );
  });
});
