/** Finite collections in the private machine target. Lists are persistent.
 * Tuple and mutable array tags survive a read but not a conversion to List. */
import { splitGraphemeClusters } from '../common/grapheme-splitter.js';
import { rangeCount } from '../compute-engine/numerics/range-count.js';

type Sequence = unknown[] | string;
type Callback = (...args: unknown[]) => unknown;
type Span = { start?: number; end?: number; step?: number };
type Selector = number | unknown[] | Span | Callback;

export function tuple(...values: unknown[]) {
  return Object.defineProperty(values, '_tuple', { value: true });
}

export function elements(value: unknown): unknown[] {
  if (typeof value === 'string') return splitGraphemeClusters(value);
  if (!Array.isArray(value)) throw new TypeError('Expected a collection.');
  return value;
}

function rebuild(value: Sequence, items: unknown[]) {
  return typeof value === 'string' ? items.join('') : items;
}

function range(start: number, end?: number, step?: number) {
  if (end === undefined) [start, end] = [1, start];
  const stride = step ?? (start > end ? -1 : 1);
  const size = rangeCount(start, end, stride);
  if (!Number.isSafeInteger(size))
    throw new RangeError('Expected a finite range.');
  return Array.from({ length: size }, (_, i) => start + i * stride);
}

function position(i: number, length: number) {
  return i < 0 ? length + i : i - 1;
}

// A Range is already a list of one-based indices. An open span first
// resolves each endpoint against the length of the selected axis.
function indexes(items: unknown[], selector: Exclude<Selector, number>) {
  if (Array.isArray(selector)) {
    if (selector.every((x) => typeof x === 'boolean'))
      return items.flatMap((_, i) => (selector[i] ? [i] : []));
    return selector.map((i) => {
      if (typeof i !== 'number') throw new TypeError('Expected an index.');
      return position(i, items.length);
    });
  }
  if (typeof selector === 'function')
    return items.flatMap((v, i) => (selector(v) === true ? [i] : []));
  const step = selector.step ?? 1;
  const start = selector.start ?? (step > 0 ? 1 : items.length);
  const end = selector.end ?? (step > 0 ? items.length : 1);
  return range(
    position(start, items.length),
    position(end, items.length),
    step
  );
}

/** The code of the error for an assignment to an element of a value that no
 * variable holds: a list in a field of an object or in a cell of an array. */
export const IMMUTABLE_VALUE = 'immutable-value-assignment';

function replace(root: unknown[], args: unknown[]) {
  const replacement = args.pop();
  if (!args.length) throw new TypeError('Expected a position.');
  function write(current: unknown, axis: number, value: unknown): unknown {
    if (axis === args.length) return value;
    if (!list(current)) throw new TypeError('Expected a list.');
    const selector = args[axis] as Selector;
    const many = typeof selector !== 'number';
    const selected = many
      ? indexes(current, selector)
      : [position(selector, current.length)];
    const values = many && Array.isArray(value) ? value : undefined;
    if (values && values.length !== selected.length)
      throw new RangeError('Incompatible replacement shape.');
    if (many && new Set(selected).size !== selected.length)
      throw new RangeError('Repeated destination.');
    const result = current.slice();
    for (const [k, index] of selected.entries()) {
      checkPosition(index, current);
      result[index] = write(
        current[index],
        axis + 1,
        values ? values[k] : value
      );
    }
    return result;
  }
  return write(root, 0, replacement) as unknown[];
}

function checkPosition(index: number, items: unknown[]) {
  if (!Number.isInteger(index) || index < 0 || index >= items.length)
    throw new RangeError('out-of-range');
}

/** The array and the index of the cell at `positions`, when the last collection
 * on the path is an array. Throws when an array on the path holds another
 * collection there, because nothing can store an element of that value. */
export function arrayCell(
  root: unknown,
  positions: readonly unknown[]
): [unknown[], number] | undefined {
  if (!positions.every((x) => typeof x === 'number')) return;
  let base = root;
  let inArray = isMutableArray(base);
  for (const i of positions.slice(0, -1)) {
    if (!Array.isArray(base) || isSet(base)) break;
    base = base[position(i, base.length)];
    inArray ||= isMutableArray(base);
  }
  if (isMutableArray(base)) return [base, positions.at(-1)!];
  if (inArray) throw new TypeError(IMMUTABLE_VALUE);
  return;
}

/** The value that a variable has after the assignment of an element of the
 * collection `root` that it holds. A cell of an array changes in place.
 * Otherwise the result is a changed copy, and no array can be on the path. */
export function assignAt(root: unknown[], ...args: unknown[]): unknown[] {
  // The frequent case: one element of a list.
  if (args.length === 2 && !isMutableArray(root)) return replace(root, args);
  const cell = arrayCell(root, args.slice(0, -1));
  if (!cell) return replace(root, args);
  const [array, i] = cell;
  const index = position(i, array.length);
  checkPosition(index, array);
  array[index] = args.at(-1);
  return list(root) ? root.slice() : root;
}

export function isTuple(value: unknown): value is unknown[] & { _tuple: true } {
  return Array.isArray(value) && '_tuple' in value && value._tuple === true;
}
export function isSet(value: unknown): value is unknown[] & { _set: true } {
  return Array.isArray(value) && '_set' in value;
}
export function isMutableArray(
  value: unknown
): value is unknown[] & { _array: true } {
  return Array.isArray(value) && '_array' in value;
}

export function list(value: unknown): value is unknown[] {
  return (
    Array.isArray(value) &&
    !('_tuple' in value) &&
    !('_array' in value) &&
    !('_set' in value)
  );
}

/** Lift scalar kernels through equally shaped lists, repeating scalars. */
export function broadcast<T extends unknown[]>(
  scalar: (...args: T) => unknown
) {
  function apply(...args: unknown[]): unknown {
    const xs = args.find(list);
    if (!xs) return scalar(...(args as T));
    if (args.some((x) => list(x) && x.length !== xs.length))
      throw new RangeError('Incompatible dimensions.');
    return xs.map((_, i) => apply(...args.map((x) => (list(x) ? x[i] : x))));
  }
  return apply;
}

/** Lift one axis at a time. The operation decides whether a pair of
 * collections has a whole-value meaning before descending another axis. */
export function thread(
  apply: (a: unknown, b: unknown) => unknown,
  a: unknown,
  b: unknown
): unknown[] {
  if (list(a) && list(b)) {
    if (a.length !== b.length) throw new RangeError('Incompatible dimensions.');
    return a.map((x, i) => apply(x, b[i]));
  }
  if (list(a)) return a.map((x) => apply(x, b));
  if (list(b)) return b.map((x) => apply(a, x));
  throw new TypeError('Expected a list.');
}

function flatten(xs: unknown[], depth = Infinity): unknown[] {
  return depth <= 0
    ? xs
    : xs.flatMap((x) => (list(x) ? flatten(x, depth - 1) : [x]));
}

function identity(x: unknown) {
  return x;
}

// Character and string compare by text, but differ under type tests.
// Retain the distinction only for plans that can observe it.
export class MachineCharacter {
  constructor(readonly value: string) {}
  toString() {
    return this.value;
  }
}

export function plain(x: unknown) {
  return typeof x === 'object' && x instanceof MachineCharacter ? x.value : x;
}

export function characterElements(x: unknown) {
  const items = elements(x);
  return typeof x === 'string'
    ? items.map((c) => new MachineCharacter(c as string))
    : items;
}

function collections(elements: (value: unknown) => unknown[]) {
  function at(value: Sequence, ...selectors: Selector[]): unknown {
    function read(current: unknown, axis: number): unknown {
      if (axis === selectors.length) return current;
      const items = elements(current);
      const selector = selectors[axis];
      const get = (index: number) =>
        Number.isInteger(index) && index >= 0 && index < items.length
          ? read(items[index], axis + 1)
          : NaN;
      if (typeof selector === 'number')
        return get(position(selector, items.length));
      return indexes(items, selector).map(get);
    }
    return read(value, 0);
  }

  function portion(xs: Sequence, count: number, take: boolean) {
    const items = elements(xs);
    const before = take === count >= 0;
    return rebuild(xs, before ? items.slice(0, count) : items.slice(count));
  }

  function combine(fn: Callback, ...sources: Sequence[]) {
    if (!sources.length)
      throw new TypeError('Expected at least one collection.');
    const lists = sources.map(elements);
    const length = Math.min(...lists.map((xs) => xs.length));
    return Array.from({ length }, (_, i) => fn(...lists.map((xs) => xs[i])));
  }

  function reduce(xs: Sequence, fn: Callback, ...seed: unknown[]) {
    const items = elements(xs);
    let result = seed.length ? seed[0] : items[0];
    for (let i = seed.length ? 0 : 1; i < items.length; i++)
      result = fn(result, items[i]);
    return result;
  }

  function compare(a: unknown, b: unknown): number {
    a = plain(a);
    b = plain(b);
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const order = compare(a[i], b[i]);
        if (order !== 0) return order;
      }
      return a.length - b.length;
    }
    if (typeof a === 'number' && typeof b === 'number') {
      if (Number.isNaN(a) || Number.isNaN(b))
        return Number(Number.isNaN(a)) - Number(Number.isNaN(b));
      return a === b ? 0 : a - b;
    }
    if (typeof a === 'string' && typeof b === 'string')
      return a === b ? 0 : a < b ? -1 : 1;
    throw new TypeError('Expected comparable keys.');
  }

  // A By ordering is itself a pipe stage. Reverse changes the comparison
  // direction, preserving the original order of records with equal keys.
  function by(key: Callback, descending = false) {
    return Object.assign(
      (xs: unknown): Sequence => {
        if (!Array.isArray(xs) && typeof xs !== 'string')
          throw new TypeError('Expected a collection.');
        return sortBy(xs, key, descending);
      },
      { key, descending }
    );
  }

  type Ordering = ReturnType<typeof by>;

  function reverse(xs: Ordering): Ordering;
  function reverse(xs: Sequence): Sequence;
  function reverse(xs: Sequence | Ordering) {
    if (typeof xs === 'function') return by(xs.key, !xs.descending);
    return rebuild(xs, elements(xs).slice().reverse());
  }

  function sortBy(xs: Sequence, key: Callback, descending: boolean) {
    const keyed = elements(xs).map((value) => ({ value, key: key(value) }));
    keyed.sort((a, b) =>
      descending ? compare(b.key, a.key) : compare(a.key, b.key)
    );
    return rebuild(
      xs,
      keyed.map((pair) => pair.value)
    );
  }

  function isOrdering(fn: Callback): fn is Ordering {
    return 'key' in fn && 'descending' in fn;
  }

  function sort(xs: Sequence, order?: Callback): Sequence {
    if (order && isOrdering(order)) return order(xs);
    if (order?.length === 1) return sortBy(xs, order, false);
    const items = elements(xs);
    return rebuild(
      xs,
      items.slice().sort((a, b) => {
        if (!order) return compare(a, b);
        const result = order(a, b);
        if (typeof result === 'number') return result;
        return result === true ? -1 : order(b, a) === true ? 1 : 0;
      })
    );
  }

  function extremeBy(
    xs: Sequence,
    key: Callback,
    index: boolean,
    largest = false
  ) {
    const items = elements(xs);
    if (!items.length) throw new RangeError('Expected a nonempty collection.');
    let best = 0;
    let lowest = key(items[0]);
    for (let i = 1; i < items.length; i++) {
      const next = key(items[i]);
      if (largest ? compare(next, lowest) > 0 : compare(next, lowest) < 0) {
        best = i;
        lowest = next;
      }
    }
    return index ? best + 1 : items[best];
  }

  function deleteAt(xs: Sequence, i: number) {
    const items = elements(xs).slice();
    const index = position(i, items.length);
    if (!Number.isInteger(index) || index < 0 || index >= items.length)
      throw new RangeError('out-of-range');
    items.splice(index, 1);
    return rebuild(xs, items);
  }

  /** Share the runtime's structural equality for compound keys. Primitive
   * keys, such as the strings in a k-mer histogram, use a single pass. */
  function machineGrouping(equal: (a: unknown, b: unknown) => boolean) {
    function tally(xs: Sequence, test?: Callback) {
      const values: unknown[] = [];
      const counts: number[] = [];
      const seen = new Map<unknown, number>();
      for (const item of elements(xs)) {
        const index =
          test ||
          (typeof item === 'object' && !(item instanceof MachineCharacter))
            ? values.findIndex((x) => (test ?? equal)(x, item) === true)
            : (seen.get(plain(item)) ?? -1);
        if (index >= 0) counts[index]++;
        else {
          seen.set(plain(item), values.length);
          values.push(item);
          counts.push(1);
        }
      }
      return { values, counts };
    }
    return {
      Dedup(xs: Sequence) {
        return rebuild(
          xs,
          elements(xs).filter((v, i, a) => !i || !equal(v, a[i - 1]))
        );
      },
      ChunkBy(xs: Sequence, key: Callback) {
        const groups: unknown[][] = [];
        let previous: unknown;
        for (const v of elements(xs)) {
          const current = key(v);
          if (!groups.length || !equal(previous, current)) groups.push([]);
          groups.at(-1)!.push(v);
          previous = current;
        }
        return groups.map((group) => rebuild(xs, group));
      },
      Unique: (xs: Sequence, test?: Callback) =>
        rebuild(xs, tally(xs, test).values),
      Tally: (xs: Sequence) => {
        const { values, counts } = tally(xs);
        return tuple(values, counts);
      },
    };
  }

  const machineLists = {
    Tuple: tuple,
    Range: range,
    _IndexSpan: (start?: number, end?: number, step?: number) => ({
      start,
      end,
      step,
    }),
    At: at,
    ReplaceAt: (xs: unknown[], ...args: unknown[]) => replace(xs, args),
    ArrayFrom: (xs: Sequence, type?: string) =>
      Object.defineProperties(elements(xs).slice(), {
        _array: { value: true },
        _cellType: {
          // A copy of an array of any type keeps the type of its cells.
          value:
            type ??
            (isMutableArray(xs) && '_cellType' in xs
              ? xs._cellType
              : undefined),
        },
      }),
    Swap(a: unknown[], b: unknown[]) {
      if (!(
        isMutableArray(a) &&
        isMutableArray(b) &&
        '_cellType' in a &&
        '_cellType' in b &&
        a._cellType === b._cellType
      ))
        throw new TypeError('Expected matching arrays.');
      // Keep references to both array objects live, including through fields.
      const n = a.length;
      const m = b.length;
      for (let i = 0; i < Math.max(n, m); i++) [a[i], b[i]] = [b[i], a[i]];
      a.length = m;
      b.length = n;
      return null;
    },
    ListFrom: (xs: Sequence) => elements(xs).slice(),
    IsEmpty: (xs: Sequence) => elements(xs).length === 0,
    Length: (xs: Sequence) => elements(xs).length,
    First(xs: Sequence, fallback?: unknown) {
      const items = elements(xs);
      return items.length ? items[0] : fallback;
    },
    Last(xs: Sequence, fallback?: unknown) {
      const items = elements(xs);
      return items.length ? items.at(-1) : fallback;
    },
    Rest: (xs: Sequence) => portion(xs, 1, false),
    Take: (xs: Sequence, n: number) => portion(xs, n, true),
    Drop: (xs: Sequence, n: number) => portion(xs, n, false),
    Most: (xs: Sequence) => portion(xs, -1, false),
    DeleteAt: deleteAt,
    Reverse: reverse,
    By: by,
    Join: (...xs: unknown[]) =>
      xs.every((x) => typeof x === 'string')
        ? xs.join('')
        : xs.flatMap((x) => (list(x) ? x : [x])),
    Flatten: flatten,
    Repeat: (value: unknown, count: number) =>
      Array<unknown>(count).fill(value),
    Ordering(xs: Sequence, order: Ordering = by(identity)) {
      if (!isOrdering(order)) throw new TypeError('Expected an ordering.');
      const values = elements(xs);
      if (!values.length) return [];
      return sortBy(
        range(1, values.length),
        (i) => order.key(values[Number(i) - 1]),
        order.descending
      );
    },
    Sort: sort,
    Map: (fn: Callback, ...xs: Sequence[]) =>
      xs.length
        ? combine(fn, ...xs)
        : (source: Sequence) => combine(fn, source),
    All: (xs: Sequence, fn: Callback = identity) =>
      elements(xs).every((x) => fn(x) === true),
    Any: (xs: Sequence, fn: Callback = identity) =>
      elements(xs).some((x) => fn(x) === true),
    IndexWhere: (xs: Sequence, fn: Callback) =>
      elements(xs).findIndex((x) => fn(x) === true) + 1,
    Find: (xs: Sequence, fn: Callback) => {
      const items = elements(xs);
      const i = items.findIndex((x) => fn(x) === true);
      return i === -1 ? NaN : items[i];
    },
    MaxBy: (xs: Sequence, key: Callback) => extremeBy(xs, key, false, true),
    Second: (xs: Sequence) => elements(xs)[1],
    Insert(xs: Sequence, index: number, x: unknown) {
      const items = elements(xs).slice();
      const offset = index < 0 ? items.length + 1 + index : index - 1;
      if (!Number.isInteger(offset) || offset < 0 || offset > items.length)
        throw new RangeError('Invalid insertion index.');
      items.splice(offset, 0, x);
      return rebuild(xs, items);
    },
    Append: (xs: Sequence, x: unknown) => rebuild(xs, [...elements(xs), x]),
    FlatMap: (xs: Sequence, fn: Callback) => elements(xs).flatMap((x) => fn(x)),
    Tabulate(fn: Callback, m: number, n?: number) {
      if (
        !Number.isSafeInteger(m) ||
        m < 0 ||
        (n !== undefined && (!Number.isSafeInteger(n) || n < 0))
      )
        throw new RangeError('Expected nonnegative dimensions.');
      return Array.from({ length: m }, (_, i) =>
        n === undefined
          ? fn(i + 1)
          : Array.from({ length: n }, (_, j) => fn(i + 1, j + 1))
      );
    },
    cyclePrefix(xs: Sequence, skip: number, count: number) {
      if (
        !Number.isSafeInteger(count) ||
        count < 0 ||
        !Number.isSafeInteger(skip) ||
        skip < 0
      )
        throw new RangeError('Expected finite nonnegative counts.');
      const items = elements(xs);
      return items.length
        ? Array.from(
            { length: count },
            (_, i) => items[((skip % items.length) + i) % items.length]
          )
        : [];
    },
    TakeWhile(xs: Sequence, fn: Callback) {
      const items = elements(xs);
      const i = items.findIndex((x) => fn(x) !== true);
      return rebuild(xs, items.slice(0, i < 0 ? items.length : i));
    },
    MinBy: (xs: Sequence, key: Callback) => extremeBy(xs, key, false),
    ArgMin: (xs: Sequence, key: Callback = identity) =>
      extremeBy(xs, key, true),
    Filter(xs: Sequence | Callback, fn?: Callback) {
      const filter = (source: Sequence, test: Callback) =>
        rebuild(
          source,
          elements(source).filter((x) => test(x) === true)
        );
      if (typeof xs === 'function')
        return (source: Sequence) => filter(source, xs);
      return filter(xs, fn!);
    },
    iterate(fn: Callback, initial: unknown, count: number) {
      if (!Number.isSafeInteger(count) || count < 0)
        throw new RangeError('Expected a finite count.');
      let acc = initial;
      return Array.from({ length: count }, (_, i) => {
        acc = fn.length === 1 ? fn(acc) : fn(i + 1, acc);
        return acc;
      });
    },
    Scan(xs: Sequence, fn: Callback, ...seed: unknown[]) {
      let acc = seed[0];
      return elements(xs).map((x, i) => {
        acc = i || seed.length ? fn(acc, x) : x;
        return acc;
      });
    },
    DropWhile(xs: Sequence, fn: Callback) {
      const items = elements(xs);
      const i = items.findIndex((x) => fn(x) !== true);
      return rebuild(xs, i < 0 ? [] : items.slice(i));
    },
    RotateLeft(xs: Sequence, count = 1) {
      const items = elements(xs);
      const start = count % items.length;
      return rebuild(xs, items.slice(start).concat(items.slice(0, start)));
    },
    Reduce: reduce,
    Fold: (fn: Callback, seed: unknown, xs: Sequence) => reduce(xs, fn, seed),
    Zip: (...xs: Sequence[]) => combine(tuple, ...xs),
  };

  return { machineLists, machineGrouping };
}

export const ordinaryCollections = collections(elements);
export const characterCollections = collections(characterElements);
export const { machineLists, machineGrouping } = ordinaryCollections;
