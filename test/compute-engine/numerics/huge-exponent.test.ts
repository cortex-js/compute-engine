import { ComputeEngine } from '../../../src/compute-engine';
import { bigint } from '../../../src/compute-engine/numerics/bigint';

// The exponent `9^{9^9}` is a float of 369,693,100 digits. The numerical value
// of a power with such an exponent never expands the exponent to an integer:
// that takes seconds, no time limit can stop it, and it fails (#739).

const ce = new ComputeEngine();
const N = (s: string) => ce.parse(s).N().toString();

describe('N() of a power with an exponent too large to expand', () => {
  test('a positive base overflows or underflows', () => {
    expect(N('9^{9^{9^9}}')).toBe('+oo');
    expect(N('9^{9^{9^{9^9}}}')).toBe('+oo');
    expect(N('9^{-9^{9^9}}')).toBe('0');
    expect(N('0.5^{9^{9^9}}')).toBe('0');
  });

  test('a sign that depends on a rounded exponent is not guessed', () => {
    const exponent = '4.28124773175747048037e+369693099';
    expect(N('(-9)^{9^{9^9}}')).toBe(`(-9)^(${exponent})`);
    expect(N('(-1)^{9^{9^9}}')).toBe(`(-1)^(${exponent})`);
    expect(N('i^{9^{9^9}}')).toBe(`i^(${exponent})`);
    // The value 0 does not depend on the sign.
    expect(N('(-0.5)^{9^{9^9}}')).toBe('0');
    expect(N('(2i)^{9^{9^9}}')).toBe('~oo');
  });

  test('powers of i with an ordinary exponent', () => {
    const i = ce.number(ce.complex(0, 1));
    const at = (n: number | string) =>
      ce
        .function('Power', [i, ce.parse(String(n))])
        .N()
        .toString();
    expect([4, 5, 6, 7].map(at)).toEqual(['1', 'i', '-1', '-i']);
    expect(N('(2i)^{101}')).toBe('2.53530120045645880299e+30i');
  });
});

test('bigint() of a big decimal too large to expand is null', () => {
  expect(bigint(ce.bignum('4e369693099'))).toBeNull();
  expect(bigint(ce.bignum('4e1000001'))).toBeNull();
  expect(bigint(ce.bignum('4e30'))).toBe(4n * 10n ** 30n);
});
