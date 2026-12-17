/**
 * `BitLength(n)`, the number of bits of an integer `n` (CE-3370): 0 for 0,
 * exact for an integer of any size, `BitLength(BitNot(n))` for a negative
 * `n`, and the same value in compiled code, in the double mode and in the
 * `bigint` mode.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { REAL_FUNCTIONS } from '../../../src/compute-engine/compilation/javascript-runtime';
import { bbitLength } from '../../../src/compute-engine/compilation/bigint-runtime';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
ce.declare('a', 'integer');

const value = (json: unknown) =>
  JSON.stringify(ce.box(json as any).evaluate().json);

const epsil = (source: string) =>
  JSON.stringify(executeEpsil(new ComputeEngine(), source).value?.json);

describe('the interpreter', () => {
  test.each([
    [['BitLength', 0], '0'],
    [['BitLength', 1], '1'],
    [['BitLength', 255], '8'],
    [['BitLength', 256], '9'],
    [['BitLength', ['Power', 2, 100]], '101'],
    [['BitLength', ['Subtract', ['Power', 2, 100], 1]], '100'],
    // A negative `n`: the bits of `BitNot(n)`.
    [['BitLength', -1], '0'],
    [['BitLength', -8], '3'],
    [['BitLength', -9], '4'],
    [['BitLength', ['Negate', ['Power', 2, 100]]], '100'],
  ])('%j is %s', (json, expected) => expect(value(json)).toBe(expected));

  test('a list operand threads', () => {
    expect(value(['BitLength', ['List', 0, 1, -1, 7, 8]])).toBe(
      '["List",0,1,0,3,4]'
    );
  });

  test('the result type is a nonnegative integer', () => {
    expect(ce.box(['BitLength', 'a']).type.toString()).toBe('integer<0..>');
  });

  test('an unknown operand stays unevaluated', () => {
    expect(value(['BitLength', 'a'])).toBe('["BitLength","a"]');
  });

  test('a real operand that is not an integer is a type error', () => {
    expect(ce.box(['BitLength', 2.5]).isValid).toBe(false);
  });
});

describe('Epsil', () => {
  // The witness of CE-3370, as written.
  test('the values that the issue expects', () => {
    expect(epsil('bitLength(255)')).toBe('8');
    expect(epsil('bitLength(256)')).toBe('9');
    expect(epsil('bitLength(2^100)')).toBe('101');
    expect(epsil('bitLength(0)')).toBe('0');
  });

  test('the cases of the proposal', () => {
    expect(epsil('bitLength(-8)')).toBe('3');
    expect(epsil('bitLength([1, 2, 3, 4])')).toBe('["List",1,2,2,3]');
  });

  test('the integer root of hashes-and-ciphers', () => {
    const source = [
      'function iroot(n: integer, k: integer) -> integer {',
      '  let x = 2^(ceil(bitLength(n) / k))',
      '  let y = floor(((k - 1) * x + floor(n / x^(k - 1))) / k)',
      '  while y < x {',
      '    x = y',
      '    y = floor(((k - 1) * x + floor(n / x^(k - 1))) / k)',
      '  }',
      '  x',
      '}',
      '[iroot(2 * 2^64, 2), iroot(1000, 3), iroot(999, 3)]',
    ].join('\n');
    expect(epsil(source)).toBe('["List",6074000999,10,9]');
  });
});

describe('the kernels of compiled code', () => {
  test('the double kernel', () => {
    const f = REAL_FUNCTIONS.bitlength;
    expect([f(0), f(1), f(255), f(256), f(-1), f(-8), f(-9)]).toEqual([
      0, 1, 8, 9, 0, 3, 4,
    ]);
    expect(f(2 ** 31)).toBe(32);
    expect(f(-(2 ** 31))).toBe(31);
    expect(f(2 ** 32 - 1)).toBe(32);
    expect(f(2 ** 60)).toBe(61);
    expect(f(-(2 ** 60))).toBe(60);
    expect(f(2 ** 100)).toBe(101);
    expect(f(-(2 ** 100))).toBe(100);
    expect(f(2.5)).toBeNaN();
    expect(f(NaN)).toBeNaN();
    expect(f(Infinity)).toBeNaN();
  });

  test('the bigint helper', () => {
    expect(bbitLength(0n)).toBe(0n);
    expect(bbitLength(255n)).toBe(8n);
    expect(bbitLength(-8n)).toBe(3n);
    expect(bbitLength(2n ** 100n)).toBe(101n);
    expect(bbitLength(-(2n ** 100n))).toBe(100n);
  });
});

describe('compiled code', () => {
  const cases = [0, 1, 255, 256, -1, -8, -9, 2 ** 40 + 4, -(2 ** 40)];
  const interpreted = (a: number) => ce.box(['BitLength', a]).evaluate().re;

  test.each(cases)('BitLength(%d) in the double mode', (a) => {
    const result = compile(ce.box(['BitLength', 'a']), { to: 'javascript' });
    expect(result.success).toBe(true);
    expect(result.run!({ a })).toBe(interpreted(a));
  });

  test.each(cases)('BitLength(%d) in the bigint mode', (a) => {
    const result = compile(ce.box(['BitLength', 'a']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a: BigInt(a) })).toBe(BigInt(interpreted(a)));
  });

  test('the bigint mode is exact above 2^53', () => {
    const result = compile(ce.box(['BitLength', 'a']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.run!({ a: 2n ** 100n - 1n })).toBe(100n);
    expect(result.run!({ a: 2n ** 100n })).toBe(101n);
  });

  test('a list operand threads', () => {
    const result = compile(ce.box(['BitLength', ['List', 'a', 8, -8]]), {
      to: 'javascript',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a: 255 })).toEqual([8, 4, 3]);
  });

  test('GLSL declines, as for the other bitwise operators', () => {
    expect(compile(ce.box(['BitLength', 'a']), { to: 'glsl' }).success).toBe(
      false
    );
  });
});
