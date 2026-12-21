/**
 * `BitRotateLeft(n, k, width)` and `BitRotateRight(n, k, width)` (CE-3366):
 * the `width` bits of `n` modulo `2^width` rotated `k` places, a negative
 * `n` read in two's complement and `k` modulo `width`, and the same value in
 * compiled code, in the double mode and in the `bigint` mode.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { REAL_FUNCTIONS } from '../../../src/compute-engine/compilation/javascript-runtime';
import {
  brotateLeft,
  brotateRight,
} from '../../../src/compute-engine/compilation/bigint-runtime';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
ce.declare('a', 'integer');
ce.declare('b', 'integer');
ce.declare('w', 'integer');

const value = (json: unknown) =>
  JSON.stringify(ce.box(json as any).evaluate().json);

const epsil = (source: string) =>
  JSON.stringify(executeEpsil(new ComputeEngine(), source).value?.json);

describe('the interpreter', () => {
  test.each([
    [['BitRotateLeft', 1, 1, 8], '2'],
    [['BitRotateLeft', 128, 1, 8], '1'],
    [['BitRotateRight', 1, 1, 8], '128'],
    [['BitRotateRight', 0x12345678, 8, 32], String(0x78123456)],
    [['BitRotateLeft', 0x12345678, 8, 32], String(0x34567812)],
    // `k` modulo `width`.
    [['BitRotateLeft', 1, 9, 8], '2'],
    [['BitRotateLeft', 1, 8, 8], '1'],
    [['BitRotateLeft', 1, 0, 8], '1'],
    // A negative `k` rotates the other way.
    [['BitRotateLeft', 1, -1, 8], '128'],
    [['BitRotateRight', 1, -1, 8], '2'],
    [['BitRotateRight', 1, -9, 8], '2'],
    // `n` modulo `2^width`: two's complement, and the high bits dropped.
    [['BitRotateRight', -1, 3, 8], '255'],
    [['BitRotateLeft', -2, 1, 8], '253'],
    [['BitRotateLeft', 0x1ff, 0, 8], '255'],
    [['BitRotateLeft', 5, 1, 1], '1'],
    // A word wider than a double.
    [['BitRotateRight', 1, 1, 64], '{"num":"9223372036854775808"}'],
    [['BitRotateLeft', ['Power', 2, 99], 1, 100], '1'],
  ])('%j is %s', (json, expected) => expect(value(json)).toBe(expected));

  test('a width that is not positive is an error', () => {
    for (const width of [0, -8]) {
      const result = ce.box(['BitRotateLeft', 1, 1, width]).evaluate();
      expect(result.operator).toBe('Error');
      expect(JSON.stringify(result.json)).toContain(
        'expected-positive-integer'
      );
    }
  });

  test('a width past the limit of the shifts stays unevaluated', () => {
    expect(value(['BitRotateLeft', 1, 1, 10_000_000_000])).toBe(
      '["BitRotateLeft",1,1,10000000000]'
    );
  });

  test('a list of values or of places threads, as for the shifts', () => {
    expect(value(['BitRotateRight', ['List', 1, 2, 4], 1, 8])).toBe(
      '["List",128,1,2]'
    );
    expect(value(['BitRotateLeft', 1, ['List', 0, 1, 7], 8])).toBe(
      '["List",1,2,128]'
    );
  });

  test('the result type is a nonnegative integer', () => {
    expect(ce.box(['BitRotateLeft', 'a', 'b', 'w']).type.toString()).toBe(
      'integer<0..>'
    );
  });

  test('an unknown operand stays unevaluated', () => {
    expect(value(['BitRotateLeft', 'a', 1, 8])).toBe(
      '["BitRotateLeft","a",1,8]'
    );
  });

  test('a real operand that is not an integer is a type error', () => {
    expect(ce.box(['BitRotateLeft', 2.5, 1, 8]).isValid).toBe(false);
    expect(ce.box(['BitRotateLeft', 2, 1, 8.5]).isValid).toBe(false);
  });
});

describe('Epsil', () => {
  // The witness of CE-3366, as written.
  test('the witness', () => {
    expect(epsil('bitRotateRight(0x12345678, 8, 32)  // 0x78123456')).toBe(
      String(0x78123456)
    );
    expect(epsil('bitRotateRight(1, 1, 8)            // 128')).toBe('128');
    expect(epsil('bitRotateLeft(1, 1, 8)             // 2')).toBe('2');
  });

  test('the rotations of the 32-bit hashes, by the definitions they replace', () => {
    // The definitions of `hashes-and-ciphers` before CE-3366.
    const program = (call: string) => `const W32 = 2^32
shl(x: integer, r: integer) = bitShiftLeft(x, r) % W32
rotr(x: integer, r: integer) = bitShiftRight(x, r) + shl(x, 32 - r)
rotl(x: integer, r: integer) = rotr(x, 32 - r)
${call}`;
    for (const [x, r] of [
      [0xdeadbeef, 7],
      [0x80000001, 31],
      [0x6a09e667, 13],
      [1, 1],
    ]) {
      expect(epsil(program(`bitRotateRight(${x}, ${r}, 32)`))).toBe(
        epsil(program(`rotr(${x}, ${r})`))
      );
      expect(epsil(program(`bitRotateLeft(${x}, ${r}, 32)`))).toBe(
        epsil(program(`rotl(${x}, ${r})`))
      );
    }
  });
});

describe('the kernels of compiled code', () => {
  test('the double kernels', () => {
    const left = REAL_FUNCTIONS.bitrotateleft;
    const right = REAL_FUNCTIONS.bitrotateright;
    expect([left(1, 1, 8), right(1, 1, 8), left(128, 1, 8)]).toEqual([
      2, 128, 1,
    ]);
    expect(right(0x12345678, 8, 32)).toBe(0x78123456);
    expect(left(0x80000000, 1, 32)).toBe(1);
    expect(right(1, 1, 32)).toBe(0x80000000);
    expect(right(-1, 3, 32)).toBe(0xffffffff);
    expect(left(-2, 1, 8)).toBe(253);
    expect(left(1, -1, 8)).toBe(128);
    expect(left(1, 2 ** 53 + 2, 8)).toBe(4);
    // The low 32 bits of an integer above 2^32, and of one above 2^53.
    expect(left(2 ** 32 + 3, 0, 32)).toBe(3);
    expect(left(2 ** 60 + 2 ** 9, 1, 32)).toBe(2 ** 10);
    expect(left(1, 1, 31)).toBe(2);
    expect(right(1, 1, 31)).toBe(2 ** 30);
    // A word of more than 32 bits.
    expect(right(1, 1, 40)).toBe(2 ** 39);
    expect(left(2 ** 39, 1, 40)).toBe(1);
    expect(right(1, 1, 64)).toBe(2 ** 63);
    expect(left(1, 1, 0)).toBeNaN();
    expect(left(1, 1, -8)).toBeNaN();
    expect(left(2.5, 1, 8)).toBeNaN();
    expect(left(1, 1, 8.5)).toBeNaN();
    expect(left(NaN, 1, 8)).toBeNaN();
    expect(left(Infinity, 1, 8)).toBeNaN();
    expect(left(1, 1, 10_000_000_000)).toBeNaN();
  });

  test('the double kernels agree with the interpreter', () => {
    const interpreted = (head: string, n: number, k: number, w: number) =>
      ce.box([head, n, k, w]).evaluate().re;
    for (const w of [1, 5, 8, 16, 31, 32, 33, 48, 53])
      for (const n of [0, 1, 6, -1, -7, 0x12345678, 2 ** 32 + 5, 2 ** 52 + 9])
        for (const k of [0, 1, 3, -2, w - 1, w + 2]) {
          expect([w, n, k, REAL_FUNCTIONS.bitrotateleft(n, k, w)]).toEqual([
            w,
            n,
            k,
            interpreted('BitRotateLeft', n, k, w),
          ]);
          expect([w, n, k, REAL_FUNCTIONS.bitrotateright(n, k, w)]).toEqual([
            w,
            n,
            k,
            interpreted('BitRotateRight', n, k, w),
          ]);
        }
  });

  test('the bigint helpers', () => {
    expect(brotateLeft(1n, 1n, 8n)).toBe(2n);
    expect(brotateRight(1n, 1n, 8n)).toBe(128n);
    expect(brotateRight(1n, 1n, 100n)).toBe(2n ** 99n);
    expect(brotateLeft(-1n, 5n, 70n)).toBe(2n ** 70n - 1n);
    expect(() => brotateLeft(1n, 1n, 0n)).toThrow(RangeError);
    expect(() => brotateRight(1n, 1n, 10_000_000_000n)).toThrow(RangeError);
  });
});

describe('compiled code', () => {
  const cases: [string, number, number, number][] = [
    ['BitRotateLeft', 1, 1, 8],
    ['BitRotateRight', 1, 1, 8],
    ['BitRotateRight', 0x12345678, 8, 32],
    ['BitRotateLeft', 0x80000000, 1, 32],
    ['BitRotateLeft', -2, 1, 8],
    ['BitRotateRight', 5, -1, 8],
    ['BitRotateRight', 1, 1, 40],
  ];
  const interpreted = (head: string, n: number, k: number, w: number) =>
    ce.box([head, n, k, w]).evaluate().re;

  test.each(cases)('%s(%d, %d, %d) in the double mode', (head, a, b, w) => {
    const result = compile(ce.box([head, 'a', 'b', 'w']), {
      to: 'javascript',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a, b, w })).toBe(interpreted(head, a, b, w));
  });

  test.each(cases)('%s(%d, %d, %d) in the bigint mode', (head, a, b, w) => {
    const result = compile(ce.box([head, 'a', 'b', 'w']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a: BigInt(a), b: BigInt(b), w: BigInt(w) })).toBe(
      BigInt(interpreted(head, a, b, w))
    );
  });

  test('a constant word of 32 bits', () => {
    const result = compile(ce.box(['BitRotateRight', 'a', 'b', 32]), {
      to: 'javascript',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a: 0x12345678, b: 8 })).toBe(0x78123456);
  });

  test('a list of places threads', () => {
    const result = compile(
      ce.box(['BitRotateLeft', 'a', ['List', 0, 1, 7], 8]),
      { to: 'javascript' }
    );
    expect(result.success).toBe(true);
    expect(result.run!({ a: 1 })).toEqual([1, 2, 128]);
  });

  test('a width that is not positive gives NaN, or throws in the bigint mode', () => {
    const double = compile(ce.box(['BitRotateLeft', 'a', 'b', 'w']), {
      to: 'javascript',
    });
    expect(double.run!({ a: 1, b: 1, w: 0 })).toBeNaN();
    const big = compile(ce.box(['BitRotateLeft', 'a', 'b', 'w']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(() => big.run!({ a: 1n, b: 1n, w: 0n })).toThrow(RangeError);
  });

  test('the bigint mode is exact above 2^53', () => {
    const result = compile(ce.box(['BitRotateRight', 'a', 'b', 'w']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.run!({ a: 1n, b: 1n, w: 100n })).toBe(2n ** 99n);
  });

  test('GLSL declines, as for the other bitwise operators', () => {
    expect(
      compile(ce.box(['BitRotateLeft', 'a', 'b', 'w']), { to: 'glsl' }).success
    ).toBe(false);
  });
});
