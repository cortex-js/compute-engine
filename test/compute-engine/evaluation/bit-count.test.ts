/**
 * `BitCount(n)`, the number of 1 bits of an integer `n` (its population
 * count): exact for an integer of any size, `BitCount(BitNot(n))` for a
 * negative `n`, as `BitLength`, and the same value in compiled code, in the
 * double mode and in the `bigint` mode.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { REAL_FUNCTIONS } from '../../../src/compute-engine/compilation/javascript-runtime';
import { bbitCount } from '../../../src/compute-engine/compilation/bigint-runtime';
import { popCount } from '../../../src/compute-engine/numerics/bigint';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
ce.declare('a', 'integer');

const value = (json: unknown) =>
  JSON.stringify(ce.box(json as any).evaluate().json);

const epsil = (source: string) =>
  JSON.stringify(executeEpsil(new ComputeEngine(), source).value?.json);

/** The 1 bits of the binary text of `n`, or of `~n` when `n` is negative. */
const reference = (n: bigint) =>
  [...(n < 0n ? ~n : n).toString(2)].filter((c) => c === '1').length;

describe('the interpreter', () => {
  test.each([
    [['BitCount', 0], '0'],
    [['BitCount', 1], '1'],
    [['BitCount', 13], '3'],
    [['BitCount', 255], '8'],
    [['BitCount', 256], '1'],
    [['BitCount', ['Power', 2, 100]], '1'],
    [['BitCount', ['Subtract', ['Power', 2, 100], 1]], '100'],
    // A negative `n`: the 1 bits of `BitNot(n)`.
    [['BitCount', -1], '0'],
    [['BitCount', -8], '3'],
    [['BitCount', -9], '1'],
    [['BitCount', ['Negate', ['Power', 2, 100]]], '100'],
  ])('%j is %s', (json, expected) => expect(value(json)).toBe(expected));

  test('a list operand threads', () => {
    expect(value(['BitCount', ['List', 0, 1, -1, 7, 8]])).toBe(
      '["List",0,1,0,3,1]'
    );
  });

  test('the result type is a nonnegative integer', () => {
    expect(ce.box(['BitCount', 'a']).type.toString()).toBe('integer<0..>');
  });

  test('an unknown operand stays unevaluated', () => {
    expect(value(['BitCount', 'a'])).toBe('["BitCount","a"]');
  });

  test('a real operand that is not an integer is a type error', () => {
    expect(ce.box(['BitCount', 2.5]).isValid).toBe(false);
  });
});

describe('the bigint helper', () => {
  test('popCount agrees with the binary text across word boundaries', () => {
    const cases = [
      0n,
      1n,
      0xffffffffn,
      0x100000000n,
      2n ** 64n - 1n,
      2n ** 200n + 2n ** 33n + 5n,
      3n ** 150n,
      -1n,
      -(2n ** 32n),
      -(3n ** 101n),
    ];
    for (const n of cases) expect(popCount(n)).toBe(reference(n));
  });

  test('popCount counts an integer of 10^5 bits and more exactly', () => {
    const big = 3n ** 70_000n; // about 111,000 bits
    expect(popCount(big)).toBe(reference(big));
    expect(popCount(-big)).toBe(reference(-big));
    expect(popCount(2n ** 200_000n - 1n)).toBe(200_000);
  });
});

describe('Epsil', () => {
  test('bitCount, the spelling that error-correcting-codes.epsil needs', () => {
    expect(epsil('bitCount(13)')).toBe('3');
    expect(epsil('bitCount(2^100 - 1)')).toBe('100');
    expect(epsil('bitCount([1, 2, 3, 4])')).toBe('["List",1,1,2,1]');
    expect(epsil('bitCount(bitXor(0b1011, 0b0110))')).toBe('3');
  });
});

describe('the kernels of compiled code', () => {
  test('the double kernel', () => {
    const f = REAL_FUNCTIONS.bitcount;
    expect([f(0), f(1), f(13), f(255), f(-1), f(-8), f(-9)]).toEqual([
      0, 1, 3, 8, 0, 3, 1,
    ]);
    expect(f(2 ** 32 - 1)).toBe(32);
    expect(f(2 ** 53 - 1)).toBe(53);
    expect(f(-(2 ** 60))).toBe(60);
    expect(f(2.5)).toBeNaN();
    expect(f(NaN)).toBeNaN();
    expect(f(Infinity)).toBeNaN();
  });

  test('the double kernel agrees with the bigint helper at the word edges', () => {
    const f = REAL_FUNCTIONS.bitcount;
    const edges = [
      2 ** 31 - 1,
      2 ** 31,
      -(2 ** 31),
      -(2 ** 31) - 1,
      2 ** 32 - 1,
      2 ** 32,
      2 ** 32 + 5,
      -(2 ** 32) - 5,
      2 ** 53 - 1,
      -(2 ** 53 - 1),
      0x1234_5678_9abc,
      -0x1234_5678_9abc,
      2 ** 60 + 2 ** 40,
    ];
    for (const a of edges) expect(f(a)).toBe(Number(bbitCount(BigInt(a))));
  });

  test('the bigint helper', () => {
    expect(bbitCount(0n)).toBe(0n);
    expect(bbitCount(13n)).toBe(3n);
    expect(bbitCount(-8n)).toBe(3n);
    expect(bbitCount(2n ** 100n - 1n)).toBe(100n);
  });
});

describe('compiled code', () => {
  const cases = [0, 1, 13, 255, 256, -1, -8, -9, 2 ** 40 + 7, -(2 ** 40)];
  const interpreted = (a: number) => ce.box(['BitCount', a]).evaluate().re;

  test.each(cases)('BitCount(%d) in the double mode', (a) => {
    const result = compile(ce.box(['BitCount', 'a']), { to: 'javascript' });
    expect(result.success).toBe(true);
    expect(result.run!({ a })).toBe(interpreted(a));
  });

  test.each(cases)('BitCount(%d) in the bigint mode', (a) => {
    const result = compile(ce.box(['BitCount', 'a']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a: BigInt(a) })).toBe(BigInt(interpreted(a)));
  });

  test('the bigint mode is exact above 2^53', () => {
    const result = compile(ce.box(['BitCount', 'a']), {
      to: 'javascript',
      mode: 'bigint',
    });
    expect(result.run!({ a: 2n ** 100n - 1n })).toBe(100n);
  });

  test('a list operand threads', () => {
    const result = compile(ce.box(['BitCount', ['List', 'a', 8, -8]]), {
      to: 'javascript',
    });
    expect(result.success).toBe(true);
    expect(result.run!({ a: 255 })).toEqual([8, 1, 3]);
  });

  test('GLSL declines, as for the other bitwise operators', () => {
    expect(compile(ce.box(['BitCount', 'a']), { to: 'glsl' }).success).toBe(
      false
    );
  });
});
