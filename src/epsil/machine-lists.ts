/** Finite collections in the private machine target. Lists are persistent.
 * Tuple and mutable array tags survive a read but not a conversion to List. */
import { splitGraphemeClusters } from '../common/grapheme-splitter.js';
import { condition as conditionText } from '../compute-engine/compilation/text-runtime.js';
import { rangeCount } from '../compute-engine/numerics/range-count.js';

// The default automatic capture limit of `ce.maxCollectionSize`.
export const MAX_LISTED_SIZE = 10_000;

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

export const isError = (x: unknown): x is Error => x instanceof Error;

export function noError<T>(x: T): Exclude<T, Error> {
  if (isError(x)) throw x;
  return x as Exclude<T, Error>;
}

/** The mark of an object of the program that can change. */
export const mutable = Symbol('mutable');

/** The first error that `x` is or holds as an element. The fields of an object
 * are not elements. No error is in the values of `seen`. */
export function errorIn(x: unknown, seen?: Set<object>): Error | undefined {
  if (typeof x !== 'object' || x === null) return undefined;
  if (isError(x)) return x;
  if (mutable in x || seen?.has(x)) return undefined;
  let items: unknown[];
  if (Array.isArray(x)) items = x;
  else {
    const prototype = Object.getPrototypeOf(x);
    if (prototype !== null && prototype !== Object.prototype) return undefined;
    items = Object.values(x);
  }
  // Many positions can hold the same value, and an array can hold itself. A
  // short value that holds no other one is cheaper to read again than to record.
  let isRecorded = false;
  for (const [i, item] of items.entries()) {
    const isNested = typeof item === 'object' && item !== null;
    if (!isRecorded && (isNested || i === 8)) {
      isRecorded = true;
      (seen ??= new Set()).add(x);
    }
    if (!isNested) continue;
    const error = errorIn(item, seen);
    if (error) return error;
  }
  return undefined;
}

/** The key that `key` gives for `x`. An error that it is or holds is thrown. */
function validKey(key: Callback, x: unknown): unknown {
  const result = key(x);
  noError(errorIn(result));
  return result;
}

/** Whether the predicate `fn` selects `x`. An error that it gives is thrown. */
function selects(fn: Callback, x: unknown): boolean {
  return noError(fn(x)) === true;
}

/** The elements of `items` that `fn` selects. An error that it gives takes the
 * place of its element. */
function selected(items: unknown[], fn: Callback): unknown[] {
  const result: unknown[] = [];
  for (const x of items) {
    const answer = fn(x);
    if (isError(answer)) result.push(answer);
    else if (answer === true) result.push(x);
  }
  return result;
}

/** The value of `All` (`all`) or `Any`. An element that decides wins, wherever
 * it is. Otherwise the first error is thrown. */
function quantify(all: boolean, items: unknown[], fn: Callback): boolean {
  let error: Error | undefined;
  for (const x of items) {
    const answer = fn(x);
    if (isError(answer)) error ??= answer;
    else if ((answer === true) !== all) return !all;
  }
  noError(error);
  return all;
}

/** The number of elements before the first one that `fn` does not select, and
 * the error that ends them, if any. */
function leading(items: unknown[], fn: Callback): [number, Error[]] {
  for (const [i, x] of items.entries()) {
    const answer = fn(x);
    if (isError(answer)) return [i, [answer]];
    if (answer !== true) return [i, []];
  }
  return [items.length, []];
}

/** The string of the characters or strings `items`, each in the form in which
 * the engine stores a string. Two of them can join into text that is not in
 * that form (`"e"` and a combining accent), but only when the second one starts
 * at U+0300 or above. The test avoids a pass over a long text to which a loop
 * adds other characters. */
export function joinText(items: unknown[]): string {
  let text = '';
  let canCompose = false;
  for (const item of items) {
    const part = String(item);
    canCompose ||= text !== '' && part >= '\u0300';
    text += part;
  }
  return canCompose ? conditionText(text) : text;
}

function rebuild(value: Sequence, items: unknown[]) {
  return typeof value === 'string' ? joinText(items) : items;
}

/** The part `items` of `value` that a predicate selects. A part of a string
 * that holds an error of the predicate is a list. */
function selection(value: Sequence, items: unknown[]) {
  return items.some(isError) ? items : rebuild(value, items);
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
    return items.flatMap((v, i) => (selects(selector, v) ? [i] : []));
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

export function replace(
  root: unknown[],
  args: unknown[],
  accepts?: (v: unknown) => boolean
) {
  let compatible = true;
  const replacement = args.pop();
  if (!args.length) throw new TypeError('Expected a position.');
  function write(current: unknown, axis: number, value: unknown): unknown {
    if (axis === args.length) {
      if (compatible && accepts) compatible = accepts(value);
      return value;
    }
    if (!list(current)) throw new TypeError('Expected a list.');
    const selector = args[axis] as Selector;
    const many = typeof selector !== 'number';
    const selected = many
      ? indexes(current, selector)
      : [position(selector, current.length)];
    const values = many && list(value) ? value : undefined;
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
  const changed = write(root, 0, replacement) as unknown[];
  if (!compatible) throw new TypeError('incompatible-type');
  return changed;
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

/** The zero-based offset of a physical cell. A bad destination is diagnosed
 * before an assignment checks the successful type of its replacement. */
export function cellPosition([array, i]: [unknown[], number]): number {
  const index = position(i, array.length);
  checkPosition(index, array);
  return index;
}

/** The value that a variable has after the assignment of an element of the
 * collection `root` that it holds. A cell of an array changes in place.
 * Otherwise the result is a changed copy, and no array can be on the path. */
export function assignAt(root: unknown[], ...args: unknown[]): unknown[] {
  // The frequent case: one element of a list.
  if (args.length === 2 && !isMutableArray(root)) return replace(root, args);
  const cell = arrayCell(root, args.slice(0, -1));
  if (!cell) return replace(root, args);
  const [array] = cell;
  const index = cellPosition(cell);
  const value = args.at(-1);
  // Machine arrays use JS storage. Keep the packing constraint of the
  // interpreted array when a failed write could not fit in its typed buffer.
  if (
    !isError(value) ||
    ('_expressionCells' in array && array._expressionCells)
  )
    array[index] = value;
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

/** The result `x` of a program, with a string in place of each character. The
 * collections and the records are copies that keep their marks, because a
 * function in the result can still read the values of the program. An object or
 * an array that can change is not copied: such a function can change it. The
 * function gives its results in the same form. */
export function plainResult(x: unknown): unknown {
  const copies = new Map<object, object>();
  const pending: [object, object][] = [];
  function convert(value: unknown): unknown {
    if (value instanceof MachineCharacter) return value.value;
    if (typeof value === 'function')
      return new Proxy(value, {
        apply: (fn, self, args) => plainResult(Reflect.apply(fn, self, args)),
      });
    if (typeof value !== 'object' || value === null) return value;
    const prototype = Object.getPrototypeOf(value);
    const isArray = Array.isArray(value);
    if (!isArray && prototype !== null && prototype !== Object.prototype)
      return value;
    let copy = copies.get(value);
    if (!copy) {
      if (mutable in value || isMutableArray(value)) copy = value;
      else copy = isArray ? [] : (Object.create(prototype) as object);
      copies.set(value, copy);
      pending.push([value, copy]);
    }
    return copy;
  }
  const result = convert(x);
  for (let item = pending.pop(); item; item = pending.pop()) {
    const [from, to] = item;
    if (list(from)) {
      for (const value of from) (to as unknown[]).push(convert(value));
      continue;
    }
    for (const key of Reflect.ownKeys(from)) {
      const field = Object.getOwnPropertyDescriptor(from, key)!;
      field.value = convert(field.value);
      Object.defineProperty(to, key, field);
    }
  }
  return result;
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
      if (typeof selector === 'function')
        return selected(items, selector).map((x) =>
          isError(x) ? x : read(x, axis + 1)
        );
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
    const items = elements(xs);
    noError(errorIn(items));
    // A key that is an error ends the calls. A key that only holds one does not.
    const keyed = items.map((value) => ({
      value,
      key: noError(key(value)),
    }));
    noError(errorIn(keyed.map((pair) => pair.key)));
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
    noError(errorIn(items));
    return rebuild(
      xs,
      items.slice().sort((a, b) => {
        if (!order) return compare(a, b);
        const result = noError(order(a, b));
        if (typeof result === 'number') return result;
        return result === true ? -1 : noError(order(b, a)) === true ? 1 : 0;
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
    let lowest = validKey(key, items[0]);
    for (let i = 1; i < items.length; i++) {
      const next = validKey(key, items[i]);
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
            ? values.findIndex(
                (x) => noError((test ?? equal)(x, item)) === true
              )
            : (seen.get(plain(item)) ?? -1);
        if (index >= 0) counts[index]++;
        else {
          seen.set(plain(item), values.length);
          values.push(item);
          counts.push(1);
        }
      }
      // Whether an error is the same as another element is not known.
      if (values.length > 1) noError(errorIn(values));
      return { values, counts };
    }
    function differs(a: unknown, b: unknown) {
      if (equal(a, b)) return false;
      noError(errorIn(a) ?? errorIn(b));
      return true;
    }
    return {
      Dedup(xs: Sequence) {
        return rebuild(
          xs,
          elements(xs).filter((v, i, a) => !i || differs(v, a[i - 1]))
        );
      },
      ChunkBy(xs: Sequence, key: Callback) {
        const groups: (unknown[] | Error)[] = [];
        let previous: unknown;
        for (const v of elements(xs)) {
          const current = key(v);
          const group = groups.at(-1);
          // An error that the key function gives takes the place of a group.
          if (isError(current)) groups.push(current);
          else if (Array.isArray(group) && equal(previous, current))
            group.push(v);
          else groups.push([v]);
          previous = current;
        }
        return groups.map((group) =>
          isError(group) ? group : rebuild(xs, group)
        );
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
    ArrayFrom: (xs: Sequence, type?: string, expressionCells?: boolean) =>
      Object.defineProperties(elements(xs).slice(), {
        _array: { value: true },
        _expressionCells: {
          value:
            expressionCells ??
            (type === undefined &&
              isMutableArray(xs) &&
              '_expressionCells' in xs &&
              xs._expressionCells),
        },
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
    ListFrom: (xs: Sequence | MachineCharacter) =>
      xs instanceof MachineCharacter ? [xs] : elements(xs).slice(),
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
        ? joinText(xs)
        : xs.flatMap((x) =>
            list(x) ? x : typeof x === 'string' ? elements(x) : [x]
          ),
    Flatten: flatten,
    Repeat(value: unknown, count: number, pure?: boolean) {
      if (count <= 0) return [];
      // A value supplied by a caller can itself be a function. Only a
      // direct call carries a deferred element and its purity.
      if (pure === undefined) return Array<unknown>(count).fill(value);
      const element = value as () => unknown;
      if (pure) return Array<unknown>(count).fill(element());
      if (count > MAX_LISTED_SIZE)
        throw new RangeError(
          'This list exceeds the automatic materialization limit.'
        );
      return Array.from({ length: count }, element);
    },
    Ordering(xs: Sequence, order: Ordering = by(identity)) {
      if (!isOrdering(order)) throw new TypeError('Expected an ordering.');
      const values = elements(xs);
      if (!values.length) return [];
      noError(errorIn(values));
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
      quantify(true, elements(xs), fn),
    Any: (xs: Sequence, fn: Callback = identity) =>
      quantify(false, elements(xs), fn),
    IndexWhere: (xs: Sequence, fn: Callback) =>
      elements(xs).findIndex((x) => selects(fn, x)) + 1,
    Find: (xs: Sequence, fn: Callback) => {
      for (const x of elements(xs)) {
        const answer = fn(x);
        if (isError(answer)) return answer;
        if (answer === true) return x;
      }
      return NaN;
    },
    MaxBy: (xs: Sequence, key: Callback) => extremeBy(xs, key, false, true),
    Second: (xs: Sequence) => elements(xs)[1],
    // The result is a list, also when `xs` is a string: an added value can be
    // of any type.
    Insert(xs: Sequence, index: number, x: unknown) {
      const items = elements(xs).slice();
      const offset = index < 0 ? items.length + 1 + index : index - 1;
      if (!Number.isInteger(offset) || offset < 0 || offset > items.length)
        throw new RangeError('Invalid insertion index.');
      items.splice(offset, 0, x);
      return items;
    },
    Append: (xs: Sequence, x: unknown) => [...elements(xs), x],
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
      const [count, error] = leading(items, fn);
      return selection(xs, [...items.slice(0, count), ...error]);
    },
    MinBy: (xs: Sequence, key: Callback) => extremeBy(xs, key, false),
    ArgMin: (xs: Sequence, key: Callback = identity) =>
      extremeBy(xs, key, true),
    Filter(xs: Sequence | Callback, fn?: Callback) {
      const filter = (source: Sequence, test: Callback) =>
        selection(source, selected(elements(source), test));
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
      const [count, error] = leading(items, fn);
      return selection(xs, [...error, ...items.slice(count + error.length)]);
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
