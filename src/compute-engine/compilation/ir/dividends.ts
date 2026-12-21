/**
 * The check of the dividend of `Mod` and `Remainder` on JavaScript
 * (README, "The contracts"). A double beyond ±(2^53 − 1) is the rounding of
 * the integer that produced it, so its remainder is another number, not a
 * less precise one: the operations `safemod` and `saferemainder` give NaN
 * there. At the end of the lowering, `checkDividends()` makes them where the
 * static type of the dividend is an integer or the program computes the
 * dividend from integers only. `dropDividendChecks()`, run after the passes,
 * removes the check where the program bounds the dividend.
 */

import { isSubtype } from '../../../common/type/subtype.js';
import { collectionElementType } from '../../../common/type/utils.js';
import type { Type } from '../../../common/type/types.js';

import {
  argsOf,
  entryOf,
  outsOf,
  regionsOf,
  useIndex,
  type Instr,
  type Program,
  type Region,
  type V,
} from './ir.js';

/** The operation with the check of each operation without one. */
const CHECKED_DIVIDEND: Readonly<Record<string, string>> = {
  'mod': 'safemod',
  'mod.int': 'safemod.int',
  'remainder': 'saferemainder',
  'remainder.int': 'saferemainder.int',
};

const UNCHECKED_DIVIDEND: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(CHECKED_DIVIDEND).map(([f, checked]) => [checked, f])
);

/** Finite integers, with the values that have no remainder (`n!` of an
 *  integer `n` has the type `integer | infinity`). */
const INTEGERS: Type = {
  kind: 'union',
  types: ['integer', 'infinity', 'nan'],
};

/** The type of the numbers of a value of the type `t`: `t`, or the type of
 *  the elements of a list, of any rank. */
function numberType(t: Type): Type {
  for (let k = 0; k < 8; k++) {
    const element = collectionElementType(t);
    if (element === undefined) break;
    t = element;
  }
  return t;
}

/** The static type `t` of a dividend is an integer, or a list of them. */
export function isIntegerType(t: Type): boolean {
  t = numberType(t);
  return t !== 'never' && isSubtype(t, INTEGERS);
}

/** The static type `t` of a dividend bounds it within the safe integers. */
export function isBoundedType(t: Type): boolean {
  t = numberType(t);
  return typeof t === 'object' && t.kind === 'numeric' && isSafe(boundsOf(t));
}

/** The operations whose value is an integer (or not finite) when each
 *  operand is one. */
const CLOSED_ON_INTEGERS = new Set([
  ...['add', 'sub', 'mul', 'neg', 'abs', 'min', 'max', 'emin', 'emax'],
  ...['mod', 'remainder', 'factorial', 'binomial', 'rbinomial'],
]);

/** The operations whose elements, or whose value, are elements of their
 *  operand 0; the last four, of a list written in place. */
const ELEMENT_READS = new Set([
  ...['elem', 'at', 'atu'],
  ...['copy', 'get', 'getat', 'getatu'],
]);

/** What the lowering knows of the values on the lane `real`, whose type does
 *  not say whether they are integers. */
export type RealLaneFacts = {
  /** The constants of an exact integer of 2^53 or more, and the lists held
   *  whole (`numbers`) of exact integers. The double of a float literal
   *  (`1.5e20`) is whole too, and is its exact value. */
  readonly exactIntegers: Set<V>;
  /** The parameters of user functions with no declared type. One declared
   *  `real` can receive an integer literal, whose double is its value. */
  readonly untypedParams: Set<V>;
};

/**
 * The values that the program computes from integers only: the values of the
 * lane `integer`, the constants `exactIntegers`, and the arithmetic of such
 * values, through locals, loops, calls and lists. The static type of a local
 * is `number`, and that of the call of a recursive function can be a wide
 * union, so the type does not prove them. The result is the greatest set that
 * satisfies the rules: a value that depends on itself is in it unless another
 * source is not an integer.
 */
function integerValues(p: Program, facts: RealLaneFacts): (v: V) => boolean {
  /** The values that each value is computed from. */
  const sources = new Map<V, V[]>();
  const not = new Set<V>();
  const functions = new Map(p.functions.map((f) => [f.name, f.body]));
  const constants = new Map<V, number>();
  /** The elements written in place, each with its list. */
  const writes: [list: V, element: V][] = [];
  for (const v of facts.untypedParams) sources.set(v, []);
  const walk = (r: Region): void => {
    for (const i of r.body) {
      switch (i.k) {
        case 'const': {
          const c = i.value.value;
          if (typeof c !== 'number') break;
          constants.set(i.out, c);
          // A constant that is not finite has no remainder: the fold of a
          // `Max` of a list starts at -∞, and an empty list gives NaN.
          if (facts.exactIntegers.has(i.out) || !Number.isFinite(c))
            sources.set(i.out, []);
          break;
        }
        case 'numbers':
          if (facts.exactIntegers.has(i.out)) sources.set(i.out, []);
          break;
        case 'list':
          sources.set(i.out, [...i.args]);
          break;
        case 'op': {
          const name = i.op.split('.')[0];
          const exponent =
            name === 'pow' ? constants.get(i.args[1]) : undefined;
          if (CLOSED_ON_INTEGERS.has(name)) sources.set(i.out, [...i.args]);
          // A bit operation on the lane `real` gives an integer or NaN.
          else if (name.startsWith('rbit')) sources.set(i.out, []);
          else if (
            ELEMENT_READS.has(name) ||
            (Number.isInteger(exponent) && exponent! >= 0)
          )
            sources.set(i.out, [i.args[0]]);
          else if (i.op === 'set' || i.op === 'set.cell') {
            const element = i.args.at(-1)!;
            writes.push([i.args[0], element]);
            sources.set(i.out, [element]);
          }
          break;
        }
        case 'if':
          i.outs.forEach((o, k) =>
            sources.set(o, [i.then.yields[k], i.else.yields[k]])
          );
          break;
        case 'loop':
          i.outs.forEach((o, k) => {
            sources.set(o, [i.init[k], i.body.yields[k]]);
            sources.set(i.body.params[k + 1], [i.init[k], i.body.yields[k]]);
          });
          break;
        case 'call': {
          const { params, yields } = functions.get(i.fn)!;
          // The body has one yield. A call that gives a list of a run-time
          // length has the length, of the lane `integer`, before the list.
          sources.set(i.outs[i.outs.length - 1], [yields[0]]);
          i.args.forEach((a, k) => {
            if (facts.untypedParams.has(params[k]))
              sources.get(params[k])!.push(a);
          });
          break;
        }
        case 'region':
          if (i.op === 'build')
            sources.set(i.outs[0], [i.regions[0].yields[0]]);
          break;
      }
      regionsOf(i).forEach(walk);
    }
  };
  for (const f of p.functions) walk(f.body);
  for (const [list, element] of writes) sources.get(list)?.push(element);

  const holds = (v: V) =>
    p.types[v].lane === 'integer' || (sources.has(v) && !not.has(v));
  for (let changed = true; changed;) {
    changed = false;
    for (const [v, from] of sources)
      if (!not.has(v) && !from.every(holds)) {
        not.add(v);
        changed = true;
      }
  }
  return holds;
}

/** Gives the check to each remainder of `remainders` whose dividend is an
 *  integer. The value of the map: the static type of the dividend proves it. */
export function checkDividends(
  p: Program,
  remainders: ReadonlyMap<V, boolean>,
  facts: RealLaneFacts
): void {
  if (remainders.size === 0) return;
  let holds: ((v: V) => boolean) | undefined;
  // Renamed after the walk: `integerValues()` reads the unchecked names.
  const checked: (Instr & { k: 'op' })[] = [];
  const walk = (r: Region): void => {
    for (const i of r.body) {
      const typed = i.k === 'op' ? remainders.get(i.out) : undefined;
      if (
        i.k === 'op' &&
        typed !== undefined &&
        (typed ||
          p.types[i.args[0]].lane === 'integer' ||
          (holds ??= integerValues(p, facts))(i.args[0]))
      )
        checked.push(i);
      regionsOf(i).forEach(walk);
    }
  };
  for (const f of p.functions) walk(f.body);
  for (const i of checked) i.op = CHECKED_DIVIDEND[i.op] ?? i.op;
}

/** A value (each element of a list) is NaN or in `[lo, hi]`. */
type Range = readonly [lo: number, hi: number];

const ANY: Range = [-Infinity, Infinity];

/** The most elements of a list and the most passes of a loop with no
 *  `Break`, past which the code throws. */
const MAX_COUNT = 2 ** 32;

/** The most operations between a dividend and the values that bound it. */
const MAX_DEPTH = 64;

const isSafe = ([lo, hi]: Range): boolean =>
  lo >= -Number.MAX_SAFE_INTEGER && hi <= Number.MAX_SAFE_INTEGER;

const boundsOf = (t: { lower?: number; upper?: number }): Range => [
  t.lower ?? -Infinity,
  t.upper ?? Infinity,
];

/** The least range that holds `xs`; `ANY` when one is NaN (`0 · ∞`). */
const hull = (xs: readonly number[]): Range =>
  xs.length === 0 || xs.some(Number.isNaN)
    ? ANY
    : [
        xs.reduce((a, b) => Math.min(a, b)),
        xs.reduce((a, b) => Math.max(a, b)),
      ];

const join = (rs: readonly Range[]): Range => hull(rs.flat());

/**
 * Removes the check of each dividend that the program bounds within the safe
 * integers: a constant, the index of a loop or a build, a length, an input
 * of a ranged type, and the arithmetic of such values. The arithmetic of
 * doubles is monotone, so the operation on the ends bounds the double that
 * the code computes.
 */
export function dropDividendChecks(p: Program): void {
  const checked = operations(p, (op) => op in UNCHECKED_DIVIDEND);
  if (checked.length === 0) return;
  const { rangeOf } = rangeAnalysis(p);
  for (const i of checked)
    if (isSafe(rangeOf(i.args[0]))) i.op = UNCHECKED_DIVIDEND[i.op];
}

/** The operation with no test of each test of a value for integer cells. */
const UNCHECKED_CELL: Readonly<Record<string, string>> = {
  'arr.set.int.chk': 'arr.set.int',
  'arr.set.int.chk.r': 'arr.set.int.r',
  'icell': 'icell.ok',
};

/** The operations whose value is finite when each operand is finite and the
 *  range of the value is (the sum of two values of a finite range can still
 *  round to ±∞). */
const FINITE_ON_FINITE = new Set([
  ...['add', 'sub', 'mul', 'neg', 'abs', 'min', 'max'],
  ...['floor', 'ceil', 'trunc', 'round', 'sign'],
]);

/**
 * Removes the test of the value of each store in integer cells
 * (`arr.set.int.chk`; `icell` of a byte of a tuple cell) where the program
 * proves the value finite, through no cycle. The sources are a finite
 * constant, the index of a loop whose start is finite, the index of a build,
 * a length, an input of a declared real type (`integer` and `real` exclude
 * ±∞), a parameter of the entry on the lane `integer`, `boole` and `icell`.
 * An operation is one of `FINITE_ON_FINITE`, or a quotient or a remainder by
 * a constant that is not 0, of finite operands, and its range
 * (`rangeAnalysis()`) is finite. A read of a cell or of an element can be
 * NaN (an index that names no cell), and so can a remainder whose dividend
 * the double lost (`safemod`).
 */
export function dropCellChecks(p: Program): void {
  const checked = operations(p, (op) => op in UNCHECKED_CELL);
  if (checked.length === 0) return;
  const { rangeOf, def, finiteParams } = rangeAnalysis(p);
  const known = new Map<V, boolean>();
  let depth = 0;
  const finite = (v: V): boolean => {
    const cached = known.get(v);
    if (cached !== undefined) return cached;
    if (depth >= MAX_DEPTH) return false;
    const { lane, shape } = p.types[v];
    if ((lane !== 'integer' && lane !== 'real') || shape.length > 0)
      return false;
    // A value that depends on itself is not proved (a carried name).
    known.set(v, false);
    depth += 1;
    const i = def.get(v);
    const result =
      i === undefined ? (finiteParams.get(v)?.(finite) ?? false) : from(i, v);
    depth -= 1;
    known.set(v, result);
    return result;
  };
  const constant = (v: V): number | undefined => {
    const i = def.get(v);
    return i?.k === 'const' && typeof i.value.value === 'number'
      ? i.value.value
      : undefined;
  };
  const from = (i: Instr, v: V): boolean => {
    switch (i.k) {
      case 'const':
        return Number.isFinite(i.value.value);
      case 'if': {
        const k = i.outs.indexOf(v);
        return finite(i.then.yields[k]) && finite(i.else.yields[k]);
      }
      case 'op': {
        // `boole` is 0 or 1; `icell` throws for a value that is not finite.
        if (
          i.op === 'arr.len' ||
          i.op === 'field.len' ||
          i.op === 'rows.count' ||
          i.op === 'boole' ||
          i.op === 'icell'
        )
          return true;
        // The operation on finite operands can round to ±∞.
        const [lo, hi] = rangeOf(v);
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) return false;
        const name = i.op.split('.')[0];
        if (FINITE_ON_FINITE.has(name)) return i.args.every(finite);
        if (name === 'div' || name === 'mod' || name === 'remainder') {
          const c = constant(i.args[1]);
          return (
            c !== undefined &&
            c !== 0 &&
            Number.isFinite(c) &&
            finite(i.args[0])
          );
        }
        return false;
      }
      default:
        return false;
    }
  };
  for (const i of checked) {
    const value = i.args[i.args.length - 1];
    if (finite(value)) i.op = UNCHECKED_CELL[i.op];
  }
}

/** The operations of `p` whose name passes `test`. */
function operations(
  p: Program,
  test: (op: string) => boolean
): (Instr & { k: 'op' })[] {
  const found: (Instr & { k: 'op' })[] = [];
  const walk = (r: Region): void => {
    for (const i of r.body) {
      if (i.k === 'op' && test(i.op)) found.push(i);
      regionsOf(i).forEach(walk);
    }
  };
  for (const f of p.functions) walk(f.body);
  return found;
}

/**
 * The range of the values of `p` (`rangeOf()`): a value is NaN or in its
 * range. With the definition of each value, and, for each parameter of a
 * region or a function that is finite when its sources are
 * (`finiteParams`), the test of those sources: the index of a loop, from
 * its start; the index of a build; a length; an input of a declared real
 * type; a parameter of the entry on the lane `integer`.
 */
function rangeAnalysis(p: Program): {
  rangeOf: (v: V) => Range;
  def: ReadonlyMap<V, Instr>;
  finiteParams: ReadonlyMap<V, (finite: (v: V) => boolean) => boolean>;
} {
  /** The range of a parameter of a region, from what gives its value. */
  const params = new Map<V, () => Range>();
  const finiteParams = new Map<V, (finite: (v: V) => boolean) => boolean>();
  const walk = (r: Region): void => {
    for (const i of r.body) {
      if (i.k === 'loop') {
        const [index, ...carried] = i.body.params;
        finiteParams.set(index, (finite) => finite(i.lo));
        params.set(index, () => {
          const [lo, start] = rangeOf(i.lo);
          const last = i.exit === undefined ? start + MAX_COUNT : Infinity;
          return [lo, Math.max(lo, Math.min(rangeOf(i.hi)[1], last))];
        });
        carried.forEach((c, k) =>
          params.set(c, () =>
            join([rangeOf(i.init[k]), rangeOf(i.body.yields[k])])
          )
        );
      }
      if (
        i.k === 'region' &&
        (i.op === 'build' ||
          i.op === 'parallel.build' ||
          i.op === 'filter' ||
          i.op === 'filter.prefix')
      ) {
        params.set(i.regions[0].params[0], () => [0, MAX_COUNT]);
        finiteParams.set(i.regions[0].params[0], () => true);
      }
      regionsOf(i).forEach(walk);
    }
  };
  for (const f of p.functions) walk(f.body);

  for (const f of p.functions)
    f.body.params.forEach((v, k) => {
      if (f.lengthOf[k]) {
        params.set(v, () => [0, MAX_COUNT]);
        finiteParams.set(v, () => true);
      }
    });
  const entry = entryOf(p);
  entry.body.params.forEach((v, k) => {
    const input = p.inputs?.get(entry.paramNames[k]);
    const { lane } = p.types[v];
    if (
      entry.lengthOf[k] ||
      (lane !== 'integer' && lane !== 'real') ||
      input?.declared !== true
    )
      return;
    if (typeof input.type === 'object' && input.type.kind === 'numeric') {
      const range = boundsOf(input.type);
      params.set(v, () => range);
    }
    // `real` excludes ±∞, and a value outside the declared type is
    // unspecified (NaN for `real`).
    if (isSubtype(input.type, 'real')) finiteParams.set(v, () => true);
  });
  // A parameter of the entry on the lane `integer` (`(v: integer) => …`)
  // has an integer type, which excludes NaN and ±∞.
  entry.body.params.forEach((v, k) => {
    if (!entry.lengthOf[k] && p.types[v].lane === 'integer')
      finiteParams.set(v, () => true);
  });

  const { def } = useIndex(p);
  const ranges = new Map<V, Range>();
  let depth = 0;
  function rangeOf(v: V): Range {
    const known = ranges.get(v);
    if (known !== undefined) return known;
    if (depth >= MAX_DEPTH) return ANY;
    // The value of a carried name that its own yield reads.
    ranges.set(v, ANY);
    const i = def.get(v);
    depth += 1;
    const range =
      i === undefined ? (params.get(v)?.() ?? ANY) : instruction(i, v);
    depth -= 1;
    ranges.set(v, range);
    return range;
  }

  const instruction = (i: Instr, v: V): Range => {
    switch (i.k) {
      case 'const':
        return typeof i.value.value === 'number' ? hull([i.value.value]) : ANY;
      case 'numbers':
        return hull(i.values);
      case 'list':
        return join(argsOf(i).map(rangeOf));
      case 'if': {
        const k = i.outs.indexOf(v);
        return join([rangeOf(i.then.yields[k]), rangeOf(i.else.yields[k])]);
      }
      case 'loop': {
        const k = i.outs.indexOf(v);
        return join([rangeOf(i.init[k]), rangeOf(i.body.yields[k])]);
      }
      case 'op':
        return operation(i);
      default:
        return ANY;
    }
  };

  const operation = (i: Instr & { k: 'op' }): Range => {
    const name = i.op.split('.')[0];
    const x = () => rangeOf(i.args[0]);
    const y = () => rangeOf(i.args[1]);
    /** The magnitude of a divisor that is one number, not 0. */
    const divisor = (): number | undefined => {
      const [lo, hi] = y();
      return lo === hi && lo !== 0 && Number.isFinite(lo) ? lo : undefined;
    };
    const products = (f: (a: number, b: number) => number): Range => {
      const [a, b] = [x(), y()];
      return hull(a.flatMap((s) => b.map((t) => f(s, t))));
    };
    if (i.op === 'arr.len' || i.op === 'field.len' || i.op === 'rows.count')
      return [0, MAX_COUNT];
    switch (name) {
      case 'add':
        return hull([x()[0] + y()[0], x()[1] + y()[1]]);
      case 'sub':
        return hull([x()[0] - y()[1], x()[1] - y()[0]]);
      case 'mul':
        return products((a, b) => a * b);
      case 'div':
        return divisor() === undefined ? ANY : products((a, b) => a / b);
      case 'neg':
        return [-x()[1], -x()[0]];
      case 'abs': {
        const [lo, hi] = x();
        return [Math.max(0, lo, -hi), Math.max(-lo, hi)];
      }
      case 'min':
        return [Math.min(x()[0], y()[0]), Math.min(x()[1], y()[1])];
      case 'max':
        return [Math.max(x()[0], y()[0]), Math.max(x()[1], y()[1])];
      case 'floor':
      case 'ceil':
      case 'trunc':
        return [Math[name](x()[0]), Math[name](x()[1])];
      case 'round':
        // Half away from zero: within 1 of the operand.
        return [Math.floor(x()[0]), Math.ceil(x()[1])];
      case 'sign':
        return [-1, 1];
      case 'boole':
        return [0, 1];
      case 'mod':
      case 'safemod': {
        const c = divisor();
        return c === undefined ? ANY : [Math.min(0, c), Math.max(0, c)];
      }
      case 'remainder':
      case 'saferemainder': {
        const c = Math.abs(divisor() ?? Infinity);
        return [-c, c];
      }
      case 'elem':
      case 'at':
      case 'atu':
        return x();
      default:
        return ANY;
    }
  };

  return { rangeOf, def, finiteParams };
}

/** The stores of the byte of a channel of a `color` cell. The value is the
 *  last operand. The other stores of an integer in a typed array have the
 *  test of `dropCellChecks()`. */
const CHANNEL_STORES = new Set(['arr.setcb', 'arr.setcb.r']);

/**
 * Gives a test to each store, in a channel of a `color` cell, of a value that
 * the program computes from a remainder that kept its check. The typed array
 * stores 0 for NaN, so the store would turn the NaN of a lost dividend into a
 * finite number that the interpreter does not give. The test (`arr.stored`)
 * throws, as the store in an `array<integer>` does. Any other NaN channel is
 * stored as 0, with no test. The tests of the channels of one cell are made
 * before its first byte is written (before its `arr.touch`), so a store that
 * throws writes nothing. Run after `dropDividendChecks()`.
 *
 * The remainder is followed through arithmetic, locals, branches, loops,
 * calls, lists and regions. It is not followed through a cell of an array,
 * a field of an object or a function of the host.
 */
export function checkStoredRemainders(p: Program): void {
  const lost = new Set<V>();
  const stores: [region: Region, store: Instr & { k: 'op' }][] = [];
  const scan = (r: Region): void => {
    for (const i of r.body) {
      if (i.k === 'op' && i.op in UNCHECKED_DIVIDEND) lost.add(i.out);
      if (i.k === 'op' && CHANNEL_STORES.has(i.op)) stores.push([r, i]);
      regionsOf(i).forEach(scan);
    }
  };
  for (const f of p.functions) scan(f.body);
  if (lost.size === 0 || stores.length === 0) return;

  /** The values that each value is computed from. */
  const sources = new Map<V, V[]>();
  const from = (v: V, xs: readonly V[]): void => {
    const known = sources.get(v);
    if (known === undefined) sources.set(v, [...xs]);
    else known.push(...xs);
  };
  const functions = new Map(p.functions.map((f) => [f.name, f.body]));
  const walk = (r: Region): void => {
    for (const i of r.body) {
      switch (i.k) {
        case 'list':
          from(i.out, i.args);
          break;
        case 'op':
          from(i.out, i.args);
          // An element written in place is an element of its list.
          if (i.op === 'set' || i.op === 'set.cell')
            from(i.args[0], [i.args.at(-1)!]);
          break;
        case 'if':
          i.outs.forEach((o, k) =>
            from(o, [i.then.yields[k], i.else.yields[k]])
          );
          break;
        case 'loop':
          i.outs.forEach((o, k) => {
            from(o, [i.init[k], i.body.yields[k]]);
            from(i.body.params[k + 1], [i.init[k], i.body.yields[k]]);
          });
          break;
        case 'call': {
          const { params, yields } = functions.get(i.fn)!;
          for (const o of i.outs) from(o, yields);
          i.args.forEach((a, k) => from(params[k], [a]));
          break;
        }
        case 'region': {
          // The values of a region and the parameters of its bodies: from
          // every operand and every value that a body gives.
          const all = [...i.args, ...i.regions.flatMap((x) => x.yields)];
          for (const o of i.outs) from(o, all);
          for (const x of i.regions) for (const v of x.params) from(v, all);
          break;
        }
      }
      regionsOf(i).forEach(walk);
    }
  };
  for (const f of p.functions) walk(f.body);
  for (let changed = true; changed;) {
    changed = false;
    for (const [v, xs] of sources)
      if (!lost.has(v) && xs.some((x) => lost.has(x))) {
        lost.add(v);
        changed = true;
      }
  }

  const tests = new Map<Instr, Instr>();
  for (const [, store] of stores) {
    const k = store.args.length - 1;
    const v = store.args[k];
    if (!lost.has(v)) continue;
    const tested = p.types.push(p.types[v]) - 1;
    tests.set(store, { k: 'op', out: tested, op: 'arr.stored', args: [v] });
    store.args[k] = tested;
  }
  if (tests.size === 0) return;
  for (const r of new Set(stores.map(([region]) => region))) {
    const body: Instr[] = [];
    /** Where the store of the bytes of a cell of each array starts. */
    const touched = new Map<V, number>();
    for (const i of r.body) {
      const test = tests.get(i);
      if (test !== undefined && test.k === 'op' && i.k === 'op') {
        // Not before the instruction that computes the value.
        const computed = body.findIndex((x) =>
          outsOf(x).includes(test.args[0])
        );
        const at = Math.max(
          touched.get(i.args[0]) ?? body.length,
          computed + 1
        );
        body.splice(at, 0, test);
        for (const [a, k] of touched) if (k >= at) touched.set(a, k + 1);
      }
      if (i.k === 'op' && i.op === 'arr.touch')
        touched.set(i.args[0], body.length);
      body.push(i);
    }
    r.body = body;
  }
}
