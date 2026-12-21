import {
  powerSetRows,
  permutationRows,
  combinationRows,
} from '../compute-engine/library/combinatorics.js';
import { bellNumber } from '../compute-engine/numerics/integer-functions.js';
import { REAL_FUNCTIONS } from '../compute-engine/compilation/javascript-runtime.js';
import { tuple } from './machine-lists.js';

// These views are eager on the structured target. Bound exponential
// materialization before allocating the product or the next arrangement.
const maxRows = 100_000;
function checkSize(n: number) {
  if (n > maxRows) throw new RangeError('Too many finite arrangements.');
}

function tag(xs: unknown[]) {
  return Object.defineProperty(xs, '_set', { value: true });
}

function arrangements(xs: unknown[], k: number, ordered: boolean) {
  if (!Array.isArray(xs) || !Number.isSafeInteger(k))
    throw TypeError('Expected a list and a size.');
  if (k < 0 || k > xs.length) return [];
  if (!k) return [[]];
  const result: unknown[][] = [];
  for (const row of ordered ? permutationRows(xs, k) : combinationRows(xs, k)) {
    checkSize(result.length + 1);
    result.push(row);
  }
  return result;
}

export function machineSets(equal: (a: unknown, b: unknown) => boolean) {
  const same = (a: unknown, b: unknown) =>
    equal(a, b) || (Number.isNaN(a) && Number.isNaN(b));
  const has = (xs: unknown[], x: unknown) => xs.some((y) => same(x, y));
  const subset = (a: unknown[], b: unknown[]) => a.every((x) => has(b, x));
  const minus = (a: unknown[], b: unknown[]) =>
    tag(a.filter((x) => !has(b, x)));
  function set(xs: unknown[]) {
    const values = xs.filter((x, i) => xs.findIndex((y) => same(x, y)) === i);
    if (values.every((v) => typeof v === 'number'))
      values.sort((a, b) => a - b);
    return tag(values);
  }
  return {
    SetFrom: set,
    Set: (...args: unknown[]) => set(args),
    Union: (...xs: unknown[][]) => set(xs.flat()),
    Intersection: (a: unknown[], b: unknown[]) =>
      tag(a.filter((x) => has(b, x))),
    SetMinus: minus,
    Complement: minus,
    SymmetricDifference: (a: unknown[], b: unknown[]) =>
      set([...minus(a, b), ...minus(b, a)]),
    SubsetEqual: subset,
    Subset: (a: unknown[], b: unknown[]) => a.length < b.length && subset(a, b),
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
    Permutations(n: number | unknown[], k?: number) {
      if (typeof n === 'number' && (!Number.isSafeInteger(n) || n < 0))
        throw RangeError('Invalid permutation size.');
      if (typeof n === 'number') checkSize(n);
      const xs =
        typeof n === 'number' ? Array.from({ length: n }, (_, i) => i + 1) : n;
      return arrangements(xs, k ?? xs.length, true);
    },
    Combinations: (xs: unknown[], k: number) => arrangements(xs, k, false),
    BellNumber(n: number) {
      if (!Number.isSafeInteger(n) || n < 0)
        throw RangeError('Invalid Bell number index.');
      const result = bellNumber(n);
      if (result === undefined) throw RangeError('Bell number limit exceeded.');
      return Number(result);
    },
    Subfactorial: REAL_FUNCTIONS.subfactorial,
    KroneckerDelta: (x: number, y: number) => Number(x === y),
    prime: REAL_FUNCTIONS.isprime,
  };
}
