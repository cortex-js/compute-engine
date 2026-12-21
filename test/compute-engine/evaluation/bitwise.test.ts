/**
 * The bitwise operators of integers (CE-3102): `BitAnd`, `BitOr`, `BitXor`,
 * `BitNot`, `BitShiftLeft` and `BitShiftRight`, and their Epsil spellings.
 *
 * An integer of any size is read in two's complement, with infinitely many
 * leading 1 bits when it is negative, as Python's and Mathematica's are. The
 * compiled code of the `javascript` target gives the interpreter's value, in
 * the double mode and in the `bigint` mode.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { REAL_FUNCTIONS } from '../../../src/compute-engine/compilation/javascript-runtime';
import {
  bshiftLeft,
  bshiftRight,
} from '../../../src/compute-engine/compilation/bigint-runtime';
import {
  MAX_SHIFT_BITS,
  shiftBits,
} from '../../../src/compute-engine/numerics/bigint';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
for (const v of ['a', 'b', 'c']) ce.declare(v, 'integer');
ce.declare('xs', 'list<integer>');

const value = (json: unknown) =>
  JSON.stringify(ce.box(json as any).evaluate().json);

describe('the interpreter (CE-3102)', () => {
  test.each([
    [['BitAnd', 12, 10], '8'],
    [['BitOr', 12, 10], '14'],
    [['BitXor', 12, 10], '6'],
    [['BitXor', 6, 3], '5'],
    [['BitNot', 12], '-13'],
    [['BitNot', -1], '0'],
    // Two or more operands, folded from the left.
    [['BitAnd', 12, 10, 9], '8'],
    [['BitXor', 1, 2, 4, 8], '15'],
    // A negative integer has infinitely many leading 1 bits.
    [['BitAnd', -1, 255], '255'],
    [['BitAnd', -12, 255], '244'],
    [['BitOr', -12, 10], '-2'],
    [['BitXor', -1, 5], '-6'],
    [['BitShiftLeft', 3, 4], '48'],
    [['BitShiftRight', 48, 4], '3'],
    // A shift to the right rounds toward -∞.
    [['BitShiftRight', -5, 1], '-3'],
    [['BitShiftRight', 5, 100], '0'],
    [['BitShiftRight', -5, 100], '-1'],
    // A negative count shifts the other way.
    [['BitShiftLeft', 48, -4], '3'],
    [['BitShiftRight', 3, -4], '48'],
    [['BitShiftLeft', 0, 10000000000], '0'],
  ])('%j is %s', (json, expected) => expect(value(json)).toBe(expected));

  test('an integer above 2^53 is exact', () => {
    expect(value(['BitXor', ['Power', 2, 100], 1])).toBe(
      JSON.stringify({ num: (2n ** 100n + 1n).toString() })
    );
    expect(value(['BitAnd', ['Subtract', ['Power', 2, 80], 1], 255])).toBe(
      '255'
    );
    expect(value(['BitShiftRight', ['Power', 2, 100], 99])).toBe('2');
  });

  test('a list operand threads, as `Mod` does', () => {
    expect(value(['BitXor', ['List', 1, 2, 3], 7])).toBe('["List",6,5,4]');
    expect(value(['BitAnd', ['List', 12, 7], ['List', 10, 2]])).toBe(
      '["List",8,2]'
    );
    expect(value(['BitShiftLeft', 1, ['List', 0, 1, 2]])).toBe(
      '["List",1,2,4]'
    );
  });

  test('the result type is integer', () => {
    expect(ce.box(['BitXor', 'a', 'b']).type.toString()).toBe('integer');
    expect(ce.box(['BitNot', 'a']).type.toString()).toBe('integer');
    expect(ce.box(['BitShiftLeft', 'a', 'b']).type.toString()).toBe('integer');
  });

  test('an unknown operand stays unevaluated', () => {
    expect(value(['BitXor', 'a', 3])).toBe('["BitXor","a",3]');
  });

  test('a real operand that is not an integer is a type error', () => {
    expect(ce.box(['BitAnd', 2.5, 3]).isValid).toBe(false);
  });

  test('a shift to more than a million decimal digits stays unevaluated', () => {
    expect(value(['BitShiftLeft', 1, 100000000])).toBe(
      '["BitShiftLeft",1,100000000]'
    );
    expect(value(['BitShiftRight', 1, -100000000])).toBe(
      '["BitShiftRight",1,-100000000]'
    );
  });
});

describe('the shift kernel', () => {
  test('a shift rounds toward -∞ and keeps the sign', () => {
    expect(shiftBits(-5n, -1n)).toBe(-3n);
    expect(shiftBits(-1n, -1000n)).toBe(-1n);
    expect(shiftBits(7n, -3n)).toBe(0n);
    expect(shiftBits(-8n, -3n)).toBe(-1n);
    expect(shiftBits(-9n, -3n)).toBe(-2n);
    expect(shiftBits(3n, 2n)).toBe(12n);
  });

  test('the size limit is on the bits of the result', () => {
    const k = BigInt(MAX_SHIFT_BITS);
    expect(shiftBits(1n, k - 1n)).toBe(1n << (k - 1n));
    expect(shiftBits(1n, k)).toBeUndefined();
    expect(shiftBits(3n, k - 1n)).toBeUndefined();
  });
});

describe('the double kernels of compiled code', () => {
  const F = REAL_FUNCTIONS;
  test('32-bit operands', () => {
    expect([F.bitand(12, 10), F.bitor(12, 10), F.bitxor(12, 10)]).toEqual([
      8, 14, 6,
    ]);
    expect([F.bitand(-12, 255), F.bitor(-12, 10), F.bitnot(12)]).toEqual([
      244, -2, -13,
    ]);
  });

  test('operands beyond 32 bits are not cut to 32 bits', () => {
    expect(F.bitand(2 ** 40 + 7, 6)).toBe(6);
    expect(F.bitor(2 ** 40, 1)).toBe(2 ** 40 + 1);
    expect(F.bitxor(2 ** 52, -1)).toBe(-(2 ** 52) - 1);
    expect(F.bitand(-(2 ** 50), 2 ** 51 + 2 ** 50)).toBe(2 ** 51 + 2 ** 50);
  });

  test('unsigned 32-bit operands give an unsigned result', () => {
    expect(F.bitxor(0xffffffff, 0xedb88320)).toBe(0x12477cdf);
    expect(F.bitand(0xffffffff, 0x80000000)).toBe(0x80000000);
    expect(F.bitor(0x80000000, 1)).toBe(0x80000001);
    // A negative and an unsigned operand: two's complement.
    expect(F.bitand(-1, 0xffffffff)).toBe(0xffffffff);
  });

  test('a non-finite operand gives NaN', () => {
    expect(F.bitand(NaN, 1)).toBeNaN();
    expect(F.bitxor(Infinity, 1)).toBeNaN();
    expect(F.bitshiftleft(NaN, 1)).toBeNaN();
  });

  test('shifts', () => {
    expect(F.bitshiftleft(3, 40)).toBe(3 * 2 ** 40);
    expect(F.bitshiftright(-5, 1)).toBe(-3);
    expect(F.bitshiftright(2 ** 60 + 2 ** 12, 12)).toBe(2 ** 48 + 1);
    expect(F.bitshiftright(-1, 2000)).toBe(-1);
    expect(F.bitshiftright(1, 2000)).toBe(0);
    expect(F.bitshiftright(-1, 1074)).toBe(-1);
    expect(F.bitshiftleft(48, -4)).toBe(3);
    expect(Object.is(F.bitshiftleft(-0, 3), 0)).toBe(true);
  });

  test('the bigint shifts throw past the size limit', () => {
    expect(bshiftLeft(3n, 4n)).toBe(48n);
    expect(bshiftRight(-5n, 1n)).toBe(-3n);
    expect(() => bshiftLeft(1n, 100000000n)).toThrow(RangeError);
    expect(() => bshiftRight(1n, -100000000n)).toThrow(
      'BitShiftRight(1, -100000000)'
    );
  });
});

describe('compiled code (CE-3102)', () => {
  const programs: [unknown, Record<string, number | number[]>][] = [
    [['BitXor', 'a', 'b'], { a: 6, b: 3 }],
    [['BitAnd', 'a', 'b', 'c'], { a: -6, b: 2 ** 40 + 7, c: 12 }],
    [['BitOr', 'a', 'b'], { a: 2 ** 50, b: -3 }],
    [['BitNot', 'a'], { a: 12 }],
    [['BitShiftLeft', 'a', 'b'], { a: 3, b: 40 }],
    [['BitShiftLeft', 'a', 'b'], { a: 48, b: -4 }],
    [['BitShiftRight', 'a', 'b'], { a: -5, b: 1 }],
    [['BitShiftRight', 'a', 'b'], { a: -5, b: 2000 }],
    [['BitXor', 'xs', 'a'], { a: 7, xs: [1, 2, 3] }],
    // An 8-bit rotation to the left, as in a cipher.
    [
      [
        'BitAnd',
        ['BitOr', ['BitShiftLeft', 'a', 3], ['BitShiftRight', 'a', 5]],
        255,
      ],
      { a: 0b10110001 },
    ],
  ];

  const interpreted = (json: unknown, inputs: Record<string, unknown>) => {
    const values = Object.fromEntries(
      Object.entries(inputs).map(([k, v]) => [
        k,
        ce.box(Array.isArray(v) ? ['List', ...v] : (v as number)),
      ])
    );
    return ce
      .box(json as any)
      .subs(values)
      .evaluate().re;
  };

  test.each(programs)('%j in the double mode', (json, inputs) => {
    const result = compile(ce.box(json as any), { to: 'javascript' });
    expect(result.success).toBe(true);
    const got = result.run!(inputs);
    if (Array.isArray(inputs.xs)) {
      const expected = ce
        .box(json as any)
        .subs({
          xs: ce.box(['List', ...inputs.xs]),
          a: ce.box(inputs.a as number),
        })
        .evaluate().json;
      expect(['List', ...(got as number[])]).toEqual(expected);
    } else expect(got).toBe(interpreted(json, inputs));
  });

  test.each(programs)('%j in the bigint mode', (json, inputs) => {
    const result = compile(ce.box(json as any), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.success).toBe(true);
    const args = Object.fromEntries(
      Object.entries(inputs).map(([k, v]) => [
        k,
        Array.isArray(v) ? v.map((x) => BigInt(x)) : BigInt(v),
      ])
    );
    const got = result.run!(args);
    if (Array.isArray(inputs.xs))
      expect(got).toEqual(
        inputs.xs.map((x) => BigInt(x ^ (inputs.a as number)))
      );
    else expect(got).toBe(BigInt(interpreted(json, inputs)));
  });

  test('the bigint mode is exact above 2^53', () => {
    const result = compile(ce.box(['BitXor', 'a', 'b']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.run!({ a: 2n ** 100n, b: 1n })).toBe(2n ** 100n + 1n);
  });

  test('a real operand that is not an integer gives NaN', () => {
    // The interpreter refuses `BitAnd(2, 2.5)` with a type error.
    const ce2 = new ComputeEngine();
    ce2.declare('x', 'real');
    const e = ce2.box(['BitAnd', ['Floor', 'x'], 'x']);
    expect(e.subs({ x: 2.5 }).evaluate().operator).toBe('Error');
    const result = compile(e, { to: 'javascript' });
    expect(result.success).toBe(true);
    expect(result.run!({ x: 6 })).toBe(6);
    expect(result.run!({ x: 2.5 })).toBeNaN();
    const not = compile(ce2.box(['BitNot', 'x']), { to: 'javascript' });
    expect(not.run!({ x: 2.5 })).toBeNaN();
  });
});

describe('Epsil', () => {
  test('the library names have their lowercase spelling', () => {
    const engine = new ComputeEngine();
    const result = executeEpsil(
      engine,
      '[bitAnd(12, 10), bitOr(12, 10), bitXor(6, 3), bitNot(0), bitShiftLeft(1, 10), bitShiftRight(-5, 1)]'
    );
    expect(JSON.stringify(result.value?.json)).toBe(
      '["List",8,14,5,-1,1024,-3]'
    );
  });

  // CRC-32 (IEEE 802.3, the polynomial reflected, 0xEDB88320) of the
  // bytes of "123456789" is 0xCBF43926.
  const CRC32 = [
    'let crc32 = (bytes: list<integer>) => do {',
    '  let c = 0xFFFFFFFF',
    '  for b in bytes {',
    '    c = bitXor(c, b)',
    '    for k in 1..8 {',
    '      c = if bitAnd(c, 1) == 1 { bitXor(bitShiftRight(c, 1), 0xEDB88320) } else { bitShiftRight(c, 1) }',
    '    }',
    '  }',
    '  bitXor(c, 0xFFFFFFFF)',
    '}',
  ].join('\n');
  const BYTES = [49, 50, 51, 52, 53, 54, 55, 56, 57];

  test('a CRC-32 checksum', () => {
    const engine = new ComputeEngine();
    const result = executeEpsil(
      engine,
      `${CRC32}\ncrc32([${BYTES.join(', ')}])`
    );
    expect(JSON.stringify(result.value?.json)).toBe(String(0xcbf43926));
  });

  test('a CRC-32 checksum compiles in both modes', () => {
    // The local `c`, of no stated type and written by the loop, is on the
    // real lane of the double mode.
    const engine = new ComputeEngine();
    executeEpsil(engine, CRC32);
    const f = engine.box('crc32').value!;
    const double = compile(f, { to: 'javascript' });
    expect(double.success).toBe(true);
    expect((double.run as (...args: unknown[]) => unknown)(BYTES)).toBe(
      0xcbf43926
    );
    const big = compile(f, { to: 'javascript', mode: 'bigint' });
    expect(big.success).toBe(true);
    expect(
      (big.run as (...args: unknown[]) => unknown)(BYTES.map((x) => BigInt(x)))
    ).toBe(0xcbf43926n);
  });
});
