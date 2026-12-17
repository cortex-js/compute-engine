import {
  isCenteredSquareBigint,
  isOctahedralBigint,
  isSquareBigint,
  isTriangularBigint,
} from '../../../src/compute-engine/numerics/figurate-numbers';
import { ComputeEngine } from '../../../src/compute-engine';

const upTo = (n: number, test: (n: bigint) => boolean) =>
  Array.from({ length: n + 4 }, (_, i) => i - 3).filter((k) => test(BigInt(k)));

describe('FIGURATE NUMBERS', () => {
  test('the first ones', () => {
    expect(upTo(50, isSquareBigint)).toEqual([0, 1, 4, 9, 16, 25, 36, 49]);
    expect(upTo(45, isTriangularBigint)).toEqual([1, 3, 6, 10, 15, 21, 28, 36, 45]);
    expect(upTo(61, isCenteredSquareBigint)).toEqual([1, 5, 13, 25, 41, 61]);
    expect(upTo(146, isOctahedralBigint)).toEqual([1, 6, 19, 44, 85, 146]);
  });

  // The root was computed at the working precision (21 digits), so a square
  // of more than twice as many digits was not recognized.
  test('the interpreter recognizes one of 60 digits', () => {
    const ce = new ComputeEngine();
    const k = 10n ** 30n + 57n;
    const value = (head: string, n: bigint) =>
      ce.box([head, { num: String(n) }]).evaluate().symbol;
    for (const [head, n] of [
      ['IsSquare', k * k],
      ['IsTriangular', (k * (k + 1n)) / 2n],
      ['IsCenteredSquare', k * k + (k + 1n) * (k + 1n)],
      ['IsOctahedral', (k * (2n * k * k + 1n)) / 3n],
    ] as const) {
      expect(value(head, n)).toBe('True');
      expect(value(head, n + 1n)).toBe('False');
    }
  });
});
