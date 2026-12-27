import {
  powerSetRows,
  permutationRows,
  combinationRows,
} from '../compute-engine/library/combinatorics.js';
import { bellNumber } from '../compute-engine/numerics/integer-functions.js';
import { REAL_FUNCTIONS } from '../compute-engine/compilation/javascript-runtime.js';
import {
  elements,
  errorIn,
  joinText,
  noError,
  plain,
  tuple,
} from './machine-lists.js';

// These views are eager on the structured target. Bound exponential
// materialization before allocating the product or the next arrangement.
const maxRows = 100_000;
function checkSize(n: number) {
  if (n > maxRows) throw new RangeError('Too many finite arrangements.');
}

function tag(xs: unknown[]) {
  return Object.defineProperty(xs, '_set', { value: true });
}

function arrangements(
  source: unknown[] | string,
  size: number | undefined,
  ordered: boolean
) {
  const xs = elements(source);
  const k = size === undefined && ordered ? xs.length : size;
  if (k === undefined || !Number.isSafeInteger(k))
    throw TypeError('Expected an integer size.');
  if (k < 0 || k > xs.length) return [];
  const text = typeof source === 'string';
  if (!k) return text ? [''] : [[]];
  const result: (unknown[] | string)[] = [];
  for (const row of ordered ? permutationRows(xs, k) : combinationRows(xs, k)) {
    checkSize(result.length + 1);
    result.push(text ? joinText(row) : row);
  }
  return result;
}

/** The functions that compare the elements of two sets throw an error that a
 * set holds, because whether it is the same as another element is not known. */
export function machineSets(equal: (a: unknown, b: unknown) => boolean) {
  const same = (a: unknown, b: unknown) =>
    equal(a, b) || (Number.isNaN(a) && Number.isNaN(b));
  const has = (xs: unknown[], x: unknown) => xs.some((y) => same(x, y));
  const subset = (a: unknown[], b: unknown[]) => a.every((x) => has(b, x));
  const check = (...xs: unknown[][]) => void noError(errorIn(xs));
  function minus(a: unknown[], b: unknown[]) {
    check(a, b);
    return tag(a.filter((x) => !has(b, x)));
  }
  function set(xs: unknown[]) {
    const values = xs.filter((x, i) => xs.findIndex((y) => same(x, y)) === i);
    if (values.every((v) => typeof v === 'number'))
      values.sort((a, b) => a - b);
    return tag(values);
  }
  return {
    SetFrom: set,
    Set: (...args: unknown[]) => set(args),
    Union(...xs: unknown[][]) {
      check(...xs);
      return set(xs.flat());
    },
    Intersection(a: unknown[], b: unknown[]) {
      check(a, b);
      return tag(a.filter((x) => has(b, x)));
    },
    SetMinus: minus,
    Complement: minus,
    SymmetricDifference: (a: unknown[], b: unknown[]) =>
      set([...minus(a, b), ...minus(b, a)]),
    SubsetEqual(a: unknown[], b: unknown[]) {
      if (subset(a, b)) return true;
      check(a, b);
      return false;
    },
    Subset(a: unknown[], b: unknown[]) {
      check(a, b);
      return a.length < b.length && subset(a, b);
    },
    PowerSet(xs: unknown[]) {
      checkSize(2 ** xs.length);
      return tag(Array.from(powerSetRows(xs), tag));
    },
    CartesianProduct(...xs: unknown[][]) {
      let rows: unknown[][] = [[]];
      for (const axis of xs) {
        checkSize(rows.length * axis.length);
        rows = rows.flatMap((row) => axis.map((x) => [...row, x]));
      }
      return tag(rows.map((row) => tuple(...row)));
    },
    Permutations(n: number | string | unknown[], k?: number) {
      if (typeof n === 'number' && (!Number.isSafeInteger(n) || n < 0))
        throw RangeError('Invalid permutation size.');
      if (typeof n === 'number') checkSize(n);
      const xs =
        typeof n === 'number' ? Array.from({ length: n }, (_, i) => i + 1) : n;
      return arrangements(xs, k, true);
    },
    Combinations: (xs: string | unknown[], k: number) =>
      arrangements(xs, k, false),
    BellNumber(n: number) {
      if (!Number.isSafeInteger(n) || n < 0)
        throw RangeError('Invalid Bell number index.');
      const result = bellNumber(n);
      if (result === undefined) throw RangeError('Bell number limit exceeded.');
      return Number(result);
    },
    Subfactorial: REAL_FUNCTIONS.subfactorial,
    KroneckerDelta: (x: unknown, y: unknown) => Number(plain(x) === plain(y)),
    prime: REAL_FUNCTIONS.isprime,
  };
}
