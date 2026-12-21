import { ComputeEngine } from '../../src/compute-engine.js';
import { machineRandom } from '../../src/epsil/machine-random.js';
import { machineMath } from '../../src/epsil/machine-math.js';

describe('Machine arithmetic for Epsil programs', () => {
  const ce = new ComputeEngine({ precision: 'machine' });
  const product = jest.fn(() => [5, 11]);
  const math = machineMath(ce, product);

  test('replay needs neither the engine nor new kernels', () => {
    expect(ce.lookupDefinition('epsilLeft')).toBeUndefined();
    const box = jest.spyOn(ce, 'box');
    try {
      expect(math.Add(0.1, 0.2)).toBe(0.30000000000000004);
      expect(math.Multiply(2, 3, 4)).toBe(24);
      expect(math.Divide(1, 3)).toBe(1 / 3);
      expect(math.Power(-3, 2)).toBe(9);
      expect(math.Power(9, 0.5)).toBe(3);
      expect(math.Log(100)).toBe(2);
      expect(math.Log(8, 2)).toBe(3);
      expect(math.Arctan2(1, 0)).toBe(Math.PI / 2);
      expect(math.Round(2.5)).toBe(3);
      expect(math.Truncate(-1.5)).toBe(-1);
      expect(math.GammaLn(4)).toBeCloseTo(Math.log(6), 13);
      expect(math.Erfc(0)).toBe(1);
      expect(math.Binomial(5, 2)).toBe(10);
      expect(box).not.toHaveBeenCalled();
    } finally {
      box.mockRestore();
    }
  });

  test('broadcast over lists and delegate matrix products', () => {
    const rows = [[1, 2], [3, 4]];
    expect(math.Subtract(rows, [1, 2])).toEqual([[0, 1], [1, 2]]);
    expect(math.Divide(12, rows)).toEqual([[12, 6], [4, 3]]);
    expect(math.Sqrt([[0, 4], [9, 16]])).toEqual([[0, 2], [3, 4]]);
    expect(math.Multiply([1, 2], [3, 4])).toEqual([3, 8]);
    expect(product).not.toHaveBeenCalled();
    expect(math.Multiply(rows, [1, 2])).toEqual([5, 11]);
    expect(product).toHaveBeenCalledWith(rows, [1, 2]);
  });

  test('a tuple is a point and a list of points threads by point', () => {
    const point = Object.defineProperty([3, 4], '_tuple', { value: true });
    expect(math.Abs(point)).toBe(5);
    expect(math.Abs([point, point])).toEqual([5, 5]);
    expect(math.Abs(math.Add(point, point))).toBe(10);
    const scaled = math.Multiply(2, point);
    expect(scaled).toEqual([6, 8]);
    expect(Object.getOwnPropertyDescriptor(scaled, '_tuple')).toMatchObject({
      enumerable: false,
      value: true,
    });
    expect(() => math.Multiply(point, point)).toThrow(TypeError);
  });

  test('reject incompatible dimensions, arity and nonnumeric values', () => {
    expect(() => math.Add([1], [2, 3])).toThrow(RangeError);
    expect(() => math.Power([[1, 2], [3, 4]], 2)).toThrow(TypeError);
    expect(() => math.Divide(1)).toThrow(TypeError);
    expect(() => math.Add(2, '3')).toThrow(TypeError);
  });
});

describe('Machine random operations', () => {
  test('seeded draws match interpreter order and preserve strings', () => {
    const r = machineRandom();
    expect(r.seed(7, () => r.Random())).toBe(0.08483070468009213);
    expect(r.seed(7, () => r.RandomChoice([1, 2, 3, 4, 5, 6], 5)))
      .toEqual([1, 2, 2, 5, 2]);
    expect(r.seed(7, () => r.RandomChoice('abc', 4))).toBe('aaac');
    const items = [1, 2, 3, 4];
    expect(r.seed(7, () => r.RandomShuffle(items))).toEqual([2, 3, 4, 1]);
    expect(items).toEqual([1, 2, 3, 4]);
    expect(() => r.RandomChoice([], 0)).toThrow(RangeError);
    expect(() => r.RandomChoice(items, 1000001)).toThrow();
  });

  test('independent and nested draws do not disturb an enclosing frame', () => {
    const a = machineRandom();
    const b = machineRandom();
    const draws = () => [a.Random(), a.Random()];
    const expected = a.seed('seed', draws);
    expect(a.seed('seed', () => {
      const first = a.Random();
      expect(b.seed('seed', () => b.Random())).toBe(first);
      expect(() => a.seed(7, () => {
        a.Random();
        throw Error('stop');
      })).toThrow('stop');
      return [first, a.Random()];
    })).toEqual(expected);
  });
});
