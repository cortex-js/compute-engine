import {
  assignAt,
  machineGrouping,
  machineLists as op,
  tuple,
} from '../../src/epsil/machine-lists.js';

describe('machine program collections', () => {
  test('ranges include the endpoint and spans resolve negative positions first', () => {
    expect(op.Range(4, 1)).toEqual([4, 3, 2, 1]);
    expect(op.Range(4, 1, 1)).toEqual([]);
    expect(op.Range(0, 0.3, 0.1)).toHaveLength(4);
    const xs = [10, 20, 30, 40];
    expect(op.At(xs, op._IndexSpan(undefined, -3, -1))).toEqual([40, 30, 20]);
    expect(op.At(xs, op.Range(1, -1, 1))).toEqual([]);
    expect(op.At(xs, [2, 1, -1, 5])).toEqual([20, 10, 40, NaN]);
    expect(op.At(xs, [false, true])).toEqual([20]);
    expect(op.At(xs, (x) => Number(x) > 30)).toEqual([40]);
  });

  test('selectors act on successive axes and list updates copy changed paths', () => {
    const rows = [
      [1, 2],
      [3, 4],
    ];
    expect(op.At(rows, [2, 1], -1)).toEqual([4, 2]);
    expect(op.ReplaceAt(rows, [1, 2], 1, [8, 9])).toEqual([
      [8, 2],
      [9, 4],
    ]);
    expect(assignAt(rows, 1, -1, 7)).toEqual([
      [1, 7],
      [3, 4],
    ]);
    expect(rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(() => op.ReplaceAt(rows, 0, 5)).toThrow(RangeError);
    expect(() => op.ReplaceAt(rows, [2, -1], 5)).toThrow(RangeError);
    expect(() => op.ReplaceAt(rows, [1, 2], [5])).toThrow(RangeError);
  });

  test('array writes follow aliases while conversions isolate storage', () => {
    const cells = op.ArrayFrom(op.Repeat(0, 3), 'integer');
    const snapshot = op.ListFrom(cells);
    expect(assignAt(cells, 1, 12)).toBe(cells);
    assignAt([cells], 1, -1, 6);
    // An assignment stores one cell of an array, never a selection.
    expect(() => assignAt(cells, [1, 2], 10)).toThrow(TypeError);
    expect(() => assignAt([cells], [1], 1, 10)).toThrow(TypeError);
    expect(cells).toEqual([12, 0, 6]);
    expect(cells).toHaveProperty('_cellType', 'integer');
    expect(snapshot).toEqual([0, 0, 0]);
    expect(snapshot).not.toHaveProperty('_array');
    expect(() => op.ReplaceAt(cells, 1, 2)).toThrow(TypeError);
  });

  test('slicing respects signed counts and string grapheme clusters', () => {
    const xs = [1, 2, 3, 4];
    expect(op.Take(xs, -2)).toEqual([3, 4]);
    expect(op.Drop(xs, -2)).toEqual([1, 2]);
    expect(op.Drop(xs, 0)).toEqual(xs);
    expect(op.Take(xs, 0)).toEqual([]);
    expect(op.Length('a🇫🇷')).toBe(2);
    expect(op.First('a🇫🇷')).toBe('a');
    expect(op.Last('a🇫🇷')).toBe('🇫🇷');
    expect(op.Rest('a🇫🇷')).toBe('🇫🇷');
    expect(op.Reverse('a🇫🇷')).toBe('🇫🇷a');
  });

  test('flatten and join preserve tuples as elements', () => {
    const pair = tuple(1, 2);
    expect(Object.keys(pair)).toEqual(['0', '1']);
    expect(op.Join([0], pair, [3])).toEqual([0, pair, 3]);
    expect(op.Flatten([pair, [3, [4]]])).toEqual([pair, 3, 4]);
    expect(op.Flatten([pair, [3, [4]]], 1)).toEqual([pair, 3, [4]]);
    const zipped = op.Zip([1, 2], [3]);
    expect(zipped).toEqual([[1, 3]]);
    expect(zipped[0]).toHaveProperty('_tuple', true);
  });

  test('callback ordering follows the resolved operators', () => {
    const add = (x: unknown, y: unknown) => Number(x) + Number(y);
    const xs = [1, 2, 3];
    expect(op.Map(add, xs, [4, 5])).toEqual([5, 7]);
    expect(op.Filter(xs, (x) => Number(x) > 1)).toEqual([2, 3]);
    expect(op.Reduce(xs, add)).toBe(6);
    expect(op.Reduce(xs, add, 10)).toBe(16);
    expect(op.Fold((a, b) => 2 * Number(a) + Number(b), 0, [3, 2, 1])).toBe(17);
  });

  test('sort uses each key once and accepts signed and predicate comparators', () => {
    const xs = [2, -1, 1, 10];
    const keys: unknown[] = [];
    expect(
      op.Sort(xs, (x) => {
        keys.push(x);
        return Math.abs(Number(x));
      })
    ).toEqual([-1, 1, 2, 10]);
    expect(keys).toEqual(xs);
    expect(op.Sort(xs, (x, y) => Number(y) - Number(x))).toEqual([
      10, 2, 1, -1,
    ]);
    expect(op.Sort(xs, (x, y) => Number(x) > Number(y))).toEqual([
      10, 2, 1, -1,
    ]);
    expect(op.Sort(xs)).toEqual([-1, 1, 2, 10]);
    expect(xs).toEqual([2, -1, 1, 10]);
  });

  test('search short-circuits and distinguishes a zero index from a missing value', () => {
    const even = (x: unknown) => Number(x) % 2 === 0;
    expect(op.All([])).toBe(true);
    expect(op.Any([])).toBe(false);
    expect(op.All([true, false])).toBe(false);
    expect(op.Any([false, true])).toBe(true);
    const seen: unknown[] = [];
    expect(
      op.All([2, 3, 4], (x) => {
        seen.push(x);
        return even(x);
      })
    ).toBe(false);
    expect(seen).toEqual([2, 3]);
    expect(op.Any([1, 3, 4], even)).toBe(true);
    expect(op.IndexWhere([1, 4, 6], even)).toBe(2);
    expect(op.IndexWhere([1, 3], even)).toBe(0);
    expect(op.Find([1, 4, 6], even)).toBe(4);
    expect(op.Find([1, 3], even)).toBeNaN();
  });

  test('frontier search chooses the first minimum and removes only that entry', () => {
    const queue = [tuple(3, 'a'), tuple(1, 'b'), tuple(1, 'c')];
    const cost = (x: unknown) => (Array.isArray(x) ? x[0] : NaN);
    expect(op.MinBy(queue, cost)).toBe(queue[1]);
    expect(op.ArgMin(queue, cost)).toBe(2);
    expect(op.ArgMin([4, 3, 2])).toBe(3);
    expect(op.DeleteAt(queue, 2)).toEqual([queue[0], queue[2]]);
    expect(op.DeleteAt(queue, -1)).toEqual(op.Most(queue));
    expect(queue).toHaveLength(3);
    expect(() => op.DeleteAt(queue, 4)).toThrow(RangeError);
  });

  test('descending By is a callable pipe stage with stable ties', () => {
    const components = [[1], [2, 3], [4]];
    const size = (x: unknown) => (Array.isArray(x) ? x.length : 0);
    const lengths = op.Map(size);
    if (typeof lengths !== 'function')
      throw new Error('Expected a pipe stage.');
    expect(lengths(components)).toEqual([1, 2, 1]);
    const order = op.By(size);
    const descending = op.Reverse(order);
    expect(descending(components)).toEqual([[2, 3], [1], [4]]);
    expect(op.Sort(components, descending)).toEqual([[2, 3], [1], [4]]);
    expect(order(components)).toEqual([[1], [4], [2, 3]]);
  });

  test('tally preserves first occurrence order for strings and compound values', () => {
    const { Tally, Unique } = machineGrouping(
      (x, y) => Array.isArray(x) && Array.isArray(y) && x[0] === y[0]
    );
    const result = Tally(['CG', 'AG', 'CG', 'GC', 'CG']);
    expect(result).toHaveProperty('_tuple', true);
    expect(result).toEqual([
      ['CG', 'AG', 'GC'],
      [3, 1, 1],
    ]);
    expect(Unique('cabca')).toBe('cab');
    expect(Unique([[3], [2], [3]])).toEqual([[3], [2]]);
    expect(
      Unique([1, -1, 2], (a, b) => Math.abs(Number(a)) === Math.abs(Number(b)))
    ).toEqual([1, 2]);
  });
});
