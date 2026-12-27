import { MachineSymbolic } from './machine-symbolic.js';
import { Complex } from 'complex.js';
import { besselI, sinc } from '../compute-engine/numerics/special-functions.js';
import { serializeSymbol } from '../compute-engine/boxed-expression/ascii-math.js';
import { DISPLAY_MATERIALIZATION } from '../compute-engine/boxed-expression/abstract-boxed-expression.js';
import { MAX_SIZE_EAGER_COLLECTION } from '../compute-engine/collection-utils.js';
import { MAX_REBUILD_VIEW_DEPTH } from '../compute-engine/library/collections.js';
import { MAX_DISPLAYED_ARRAY_CELLS } from '../compute-engine/boxed-expression/object-walk.js';
import { machineRendering } from './machine-rendering.js';
import { machineColors, MachineColor, colorMatches } from './machine-colors.js';
import { machineSets } from './machine-sets.js';
import { rowOperations } from './machine-tensors.js';
import {
  REAL_FUNCTIONS,
  SYS_HELPERS,
} from '../compute-engine/compilation/javascript-runtime.js';
import {
  mean,
  median,
  quartiles,
  variance,
} from '../compute-engine/numerics/statistics.js';
import { ComputeEngine } from '../compute-engine.js';
import { DEFAULT_TOLERANCE } from '../compute-engine/numerics/numeric.js';
import {
  MachineDistribution,
  machineDistributions,
} from './machine-distributions.js';
import {
  type OrthogonalPolynomial,
  orthogonalPolynomial,
  orthogonalPolynomialComplex,
} from '../compute-engine/numerics/orthogonal-polynomials.js';
import type { Origin } from './machine-previews.js';
import { errorCode, isErrorCode, machineText, quoted } from './machine-text.js';
import { quantityText } from './machine-unit-text.js';
import {
  type UnitExpression,
  cancelUnitFactors,
  flattenUnitFactors,
  unitExpressionFromFactors,
  convertCompoundUnit,
  getExpressionDimension,
  getExpressionScale,
  isDimensionless,
  logarithmicExponent,
  parseUnitDSL,
} from '../compute-engine/numerics/unit-data.js';
import {
  holdsTemperature,
  isTemperatureReading,
  isTemperatureSum,
  temperatureSumMap,
} from '../compute-engine/library/quantity-arithmetic.js';
import { machineMath } from './machine-math.js';
import {
  arrayCell,
  assignAt,
  broadcast,
  IMMUTABLE_VALUE,
  errorIn,
  isError,
  isMutableArray,
  isTuple,
  isSet,
  joinText,
  elements as ordinaryElements,
  characterElements,
  MachineCharacter,
  mutable,
  noError,
  plain,
  list,
  thread,
  ordinaryCollections,
  characterCollections,
  tuple,
} from './machine-lists.js';

function realSample(values: unknown[]): number[] {
  if (!values.every((x) => typeof x === 'number'))
    throw new TypeError('Expected a real sample.');
  return values;
}

// For complex samples the squared distance from the mean is the
// sum of the squared real and imaginary deviations.
function sampleVariance(args: unknown[]) {
  if (args.length === 1 && args[0] instanceof MachineDistribution)
    return args[0].variance();
  const xs = args.flat();
  if (!xs.some((x) => x instanceof Complex)) return variance(realSample(xs));
  return (
    variance(realSample(xs.map((x) => (x instanceof Complex ? x.re : x)))) +
    variance(xs.map((x) => (x instanceof Complex ? x.im : 0)))
  );
}

const tag = Symbol('constructor');
function kind(x: unknown) {
  return typeof x === 'object' && x !== null && tag in x ? x[tag] : undefined;
}
function equal(a: unknown, b: unknown): boolean {
  if (a instanceof MachineSymbolic) return a.same(b);
  if (b instanceof MachineSymbolic) return false;
  if (a instanceof MachineColor || b instanceof MachineColor)
    return (
      a instanceof MachineColor &&
      b instanceof MachineColor &&
      colorMatches(a, b, 1e-6)
    );
  if (a === b) return true;
  if (isError(a) || isError(b))
    return isError(a) && isError(b) && a.message === b.message;
  // Unequal primitive values cannot alias. The only mixed representation
  // with value equality is a character and its grapheme string.
  if (typeof a !== 'object' || typeof b !== 'object')
    return typeof a !== typeof b && plain(a) === plain(b);
  if (a instanceof MachineCharacter || b instanceof MachineCharacter)
    return plain(a) === plain(b);
  if (a instanceof Complex || b instanceof Complex)
    return (
      a instanceof Complex &&
      b instanceof Complex &&
      a.re === b.re &&
      a.im === b.im
    );
  if (
    !a ||
    !b ||
    Array.isArray(a) !== Array.isArray(b) ||
    a instanceof MachineDistribution !== b instanceof MachineDistribution ||
    mutable in a ||
    mutable in b ||
    isMutableArray(a) ||
    isMutableArray(b) ||
    kind(a) !== kind(b)
  )
    return false;
  if (a instanceof Quantity || b instanceof Quantity)
    return (
      a instanceof Quantity &&
      b instanceof Quantity &&
      a.value === b.as(a.unit).value
    );
  if (isTuple(a) !== isTuple(b)) return false;
  if (isSet(a) || isSet(b))
    return (
      isSet(a) &&
      isSet(b) &&
      a.length === b.length &&
      a.every((x) => b.some((y) => equal(x, y)))
    );
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) => Object.hasOwn(b, k) && equal(Reflect.get(a, k), Reflect.get(b, k))
    )
  );
}

/** Whether two values are a set and a list, or two sets of different sizes. */
function setsDiffer(a: unknown, b: unknown): boolean {
  if (isSet(a)) return list(b) || (isSet(b) && a.length !== b.length);
  return list(a) && isSet(b);
}

/** Whether two lists have equal elements, or the first error met when no pair
 * of elements differs. */
function compareLists(a: unknown[], b: unknown[]): boolean | Error {
  if (a.length !== b.length) return false;
  let error: Error | undefined;
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i], b[i]];
    if (setsDiffer(x, y)) return false;
    const pair =
      list(x) && list(y)
        ? compareLists(x, y)
        : (errorIn(x) ?? errorIn(y) ?? equal(x, y));
    if (pair === false) return false;
    if (pair !== true) error ??= pair;
  }
  return error ?? true;
}

/** Whether two tuples or two records are different whatever the value of the
 * errors that they hold. */
function fieldsDiffer(a: object, b: object): boolean {
  const keys = Object.keys(a);
  if (kind(a) !== kind(b) || keys.length !== Object.keys(b).length) return true;
  return keys.some((k) => {
    const [x, y] = [Reflect.get(a, k), Reflect.get(b, k)];
    if (isTuple(x) && isTuple(y)) return fieldsDiffer(x, y);
    return !errorIn(x) && !errorIn(y) && !equal(x, y);
  });
}

/** The value of `a == b`. When it depends on the value of an error that a
 * collection holds, that error is thrown. Two dictionaries are compared as
 * they are written. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' && typeof b !== 'object') return equal(a, b);
  if (list(a) && list(b)) return noError(compareLists(a, b));
  noError(a);
  noError(b);
  if (setsDiffer(a, b)) return false;
  const result = equal(a, b);
  const isTagged = kind(a) !== undefined && kind(b) !== undefined;
  if ((isTuple(a) && isTuple(b)) || isTagged) {
    if (!result && !fieldsDiffer(a as object, b as object))
      noError(errorIn(a) ?? errorIn(b));
  } else if (
    isSet(a) !== isSet(b)
      ? !isTuple(a) && !isTuple(b)
      : isSet(a) ||
        (isMutableArray(a) && isMutableArray(b) && a.length === b.length)
  )
    noError(errorIn(a) ?? errorIn(b));
  return result;
}

// The numerical test of ApproxEqual: each part of the difference chops to 0.
// Two lists or two tuples compare their elements. NaN and an absent value
// are not close to anything. A pair of other values is undecided: the engine
// leaves it unevaluated, unless another pair of elements is not close.
function approximately(tolerance: number) {
  function verdict(a: unknown, b: unknown): boolean | undefined {
    if (typeof a === 'number' && typeof b === 'number')
      return Math.abs(a - b) <= tolerance;
    if (a === undefined || a === null || b === undefined || b === null)
      return false;
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    // The engine does not compare constructor values.
    if (kind(a) !== undefined || kind(b) !== undefined) return undefined;
    if ((list(a) && list(b)) || (isTuple(a) && isTuple(b))) {
      if (a.length !== b.length) return false;
      let result: boolean | undefined = true;
      for (const [i, x] of a.entries()) {
        const pair = verdict(x, b[i]);
        if (pair === false) return false;
        if (pair === undefined) result = undefined;
      }
      return result;
    }
    const [x, y] = [a, b].map((v) => list(v) || isTuple(v));
    if (x && y) return false;
    const [p, q] = [a, b].map(
      (v) => typeof v === 'number' || v instanceof Complex
    );
    if ((x && q) || (y && p)) return false;
    if (!p || !q) return undefined;
    const d = new Complex(a as number | Complex).sub(b as number | Complex);
    return Math.abs(d.re) <= tolerance && Math.abs(d.im) <= tolerance;
  }
  return (a: unknown, b: unknown): boolean => {
    const result = verdict(a, b);
    if (result === undefined)
      throw new TypeError('Expected numbers to compare.');
    return result;
  };
}

// Pattern pins, captures and grouping always compare whole values.
// Language equality maps only a list paired with a scalar.
function comparison(
  test: (a: unknown, b: unknown) => boolean,
  equality = false
) {
  function apply(a: unknown, b: unknown): unknown {
    if (!list(a) && !list(b)) return test(a, b);
    // `nothing` is not a scalar to pair with each element of a list.
    if (equality && (a === null || b === null)) return test(a, b);
    const whole =
      equality &&
      typeof a === 'object' &&
      a !== null &&
      typeof b === 'object' &&
      b !== null &&
      !(
        a instanceof MachineColor ||
        b instanceof MachineColor ||
        a instanceof MachineCharacter ||
        b instanceof MachineCharacter ||
        a instanceof Quantity ||
        b instanceof Quantity ||
        a instanceof Complex ||
        b instanceof Complex
      );
    return whole ? test(a, b) : thread(equality ? cell : apply, a, b);
  }
  // An element that is an error is the result for that element.
  function cell(a: unknown, b: unknown): unknown {
    if (isError(a)) return a;
    return isError(b) ? b : apply(a, b);
  }
  return apply;
}

function ordered(value: unknown) {
  value = plain(value);
  if (typeof value === 'number' || typeof value === 'string') return value;
  // Non-real values are unordered. NaN makes all four relations false.
  if (value instanceof Complex) return value.im === 0 ? value.re : NaN;
  if (value instanceof Quantity) return value.valueOf();
  if (value === undefined) return NaN;
  throw new TypeError('Expected an ordered value.');
}

function condition(value: unknown) {
  if (typeof value === 'boolean') return value;
  if (missing(value)) return false;
  throw new TypeError('Expected a scalar condition.');
}

/** The error in the arguments that `f(...xs)` gives, if any. */
function firstError(xs: unknown): unknown {
  if (isError(xs)) return xs;
  return Array.isArray(xs) ? xs.find(isError) : undefined;
}

/** A function of the runtime as a callback: its value is the first argument
 * that is an error. */
function strict(fn: (...args: unknown[]) => unknown) {
  const call = (...args: unknown[]) => args.find(isError) ?? fn(...args);
  // The number of parameters of a callback can select what it receives.
  return Object.defineProperty(call, 'length', { value: fn.length });
}

/** The value of `And` (`all`) or `Or` when an operand can be an error. An
 * operand that decides the result wins, wherever it is. Otherwise the value
 * is the first error. */
function decide(all: boolean, ...operands: (() => unknown)[]) {
  let error: Error | undefined;
  for (const operand of operands) {
    const value = operand();
    if (isError(value)) error ??= value;
    else if (condition(value) !== all) return !all;
  }
  return error ?? all;
}

function construct(shape: string, name: string, fields: string[]) {
  const make = (...args: unknown[]) => {
    if (args.length !== fields.length)
      throw new TypeError('Wrong constructor arity for ' + name);
    const value =
      shape === 'tuple' || shape === 'variant'
        ? tuple(...args)
        : Object.create(null);
    if (shape === 'object')
      Object.defineProperty(value, mutable, { value: true });
    Object.defineProperty(value, tag, { value: name });
    for (const [i, key] of fields.entries())
      Object.defineProperty(value, key, {
        value: args[i],
        enumerable: !Array.isArray(value),
        writable: shape === 'object',
      });
    return value;
  };
  return Object.defineProperty(make, tag, { value: name });
}

function named(
  fn: (...args: unknown[]) => unknown,
  indices: number[],
  values: unknown[]
) {
  const args: unknown[] = [];
  indices.forEach((index, i) => {
    args[index] = values[i];
  });
  return fn(...args);
}

function concrete(x: unknown): unknown {
  if (list(x)) return x.map(concrete);
  if (typeof x !== 'number' && !(x instanceof Complex))
    throw new TypeError('Expected a number.');
  return x;
}

function project(x: unknown, part: 'Re' | 'Im' | 'Conjugate'): unknown {
  if (list(x)) return x.map((v) => project(v, part));
  if (typeof x === 'number') return part === 'Im' && !Number.isNaN(x) ? 0 : x;
  if (!(x instanceof Complex)) throw new TypeError('Expected a number.');
  return part === 'Conjugate' ? x.conjugate() : part === 'Im' ? x.im : x.re;
}

// The arrays and objects whose text is in progress. Each can hold itself.
const open = new Set<object>();

function reference(x: object, elided: string, write: () => string): string {
  if (open.has(x)) return elided;
  open.add(x);
  try {
    return write();
  } finally {
    open.delete(x);
  }
}

function arrayText(
  x: unknown[] & { _cellType?: string },
  nested: (v: unknown) => string
): string {
  const type = x._cellType ?? 'any';
  const summary = 'array<' + type + '> of ' + x.length;
  if (x.length > MAX_DISPLAYED_ARRAY_CELLS) return summary;
  return reference(
    x,
    summary,
    () =>
      'arrayFrom([' +
      x.map(nested).join(', ') +
      '], ' +
      JSON.stringify(type) +
      ')'
  );
}

/** The text of a value of a record or an object type of the program. */
function nominalText(
  x: object,
  name: string,
  nested: (v: unknown) => string
): string {
  if (!(mutable in x))
    return name + '(' + Object.values(x).map(nested).join(', ') + ')';
  return reference(
    x,
    name + '(...)',
    () =>
      name +
      '(' +
      Object.entries(x)
        .map(([k, v]) => k + ': ' + nested(v))
        .join(', ') +
      ')'
  );
}

/** The text of a value. `inView` tells that a lazy view holds the value.
 * `asKey` gives the text of a dictionary key (`keyText()`). */
function text(x: unknown, inView = false, asKey = false): string {
  const nested = (v: unknown) => nestedText(v, inView, asKey);
  if (asKey) {
    const name = symbolName(x);
    if (name !== undefined) return name;
  }
  if (x === Infinity) return '+oo';
  if (x === -Infinity) return '-oo';
  if (x instanceof MachineSymbolic) return x.toString();
  if (x instanceof MachineColor) return x.toString();
  if (x instanceof Quantity)
    return quantityText(text(x.value), x.unit, typeof x.value === 'number');
  if (x instanceof MachineCharacter) return x.value;
  if (isError(x)) {
    const operands = Array.isArray(x.cause) ? x.cause : [x.message];
    return 'Error(' + operands.map(nested).join(', ') + ')';
  }
  if (isErrorCode(x))
    return 'ErrorCode(' + [x.code, ...x.args].map(nested).join(', ') + ')';
  if (x instanceof Complex) {
    // Complex.toString drops small components. Keep every binary64 digit.
    const magnitude = Math.abs(x.im);
    const imag = (magnitude === 1 ? '' : String(magnitude)) + 'i';
    return x.re === 0
      ? (x.im < 0 ? '-' : '') + imag
      : '(' + x.re + (x.im < 0 ? ' - ' : ' + ') + imag + ')';
  }
  if (Array.isArray(x) && kind(x))
    return String(kind(x)) + '(' + x.map(nested).join(', ') + ')';
  if (isMutableArray(x)) return arrayText(x, nested);
  if (Array.isArray(x)) {
    const values = x.map(nested);
    if (isSet(x)) return 'Set(' + values.join(', ') + ')';
    return isTuple(x)
      ? '(' + values.join(', ') + ')'
      : '[' + values.join(',') + ']';
  }
  if (x === null) return 'nothing';
  if (x === undefined) return 'missing';
  const name = kind(x);
  if (typeof x === 'object' && typeof name === 'string')
    return nominalText(x, name, nested);
  if (typeof x === 'object' && Object.getPrototypeOf(x) === null) {
    const entries = Object.entries(x);
    if (!entries.length) return '{->}';
    return (
      '{' +
      entries.map(([k, v]) => quoted(k) + ' -> ' + nested(v)).join(', ') +
      '}'
    );
  }
  if (x instanceof MachineDistribution) return x.toString();
  if (typeof x === 'object' && x) return JSON.stringify(x);
  return String(x);
}

/** The name of the symbol that the interpreter has for a value. */
function symbolName(x: unknown): string | undefined {
  if (x === true) return 'True';
  if (x === false) return 'False';
  if (x === null) return 'Nothing';
  if (x === undefined) return 'Missing';
  // A constructor that is not called (`red` in `type Color = red | green`).
  if (typeof x === 'function' && tag in x) return String(x[tag]);
  return undefined;
}

/** The key of the dictionary entry for a value, in the result of `GroupBy`
 * and `Counts`. The interpreter writes the text of the MathJSON value there,
 * not the Epsil text that `print` shows: a boolean is `True`, and most symbols
 * in a list or a tuple have quotes (`serializeSymbol()`). */
function keyText(x: unknown): string {
  return typeof x === 'string' ? x : preview(x, [], false, true);
}

function nestedText(x: unknown, inView: boolean, asKey = false): string {
  x = plain(x);
  if (typeof x === 'string') return quoted(x);
  if (asKey) {
    const name = symbolName(x);
    if (name !== undefined) return serializeSymbol(name);
  }
  const bounds = Array.isArray(x) && ranges.get(x);
  if (!bounds) return text(x, inView, asKey);
  if (inView) return preview(x, [true]);
  const [start, end, step] = bounds;
  if (step !== 1) return 'Range(' + bounds.map((v) => text(v)).join(', ') + ')';
  return text(start) + '..' + (end < 0 ? '(' + text(end) + ')' : text(end));
}

// The arrays that are ranges in the interpreter, with the two bounds and the
// step that the program gives. The text of a list, a tuple or a record that
// holds a range shows `1..11`. A lazy view computes the elements of a range
// that it holds.
const ranges = new WeakMap<unknown[], readonly number[]>();

/** The array of a range, recorded as a range. */
function rangeOf(...args: number[]): unknown[] {
  if (args.length === 1) args.unshift(1);
  const [start, end, step] = args;
  const xs = ordinaryCollections.machineLists.Range(start, end, step);
  ranges.set(xs, args);
  return xs;
}

// The arrays that are lazy views in the interpreter because their source is
// long, or because the operator always gives a view and another branch of the
// program gives a list. `rebuilds` is the number of nested rebuilds (`insert`,
// `deleteAt`, `replaceAt`) at the start of the view. A view that keeps the name
// of a variable with a list is `named`: an assignment makes it a list.
const longViews = new WeakMap<
  unknown[],
  { rebuilds: number; named: boolean }
>();

/** Record that an array is a long view when an operator maps over more
 * elements than the interpreter computes at once. */
function longCells(x: unknown, named: boolean): unknown {
  if (list(x) && x.length > MAX_SIZE_EAGER_COLLECTION)
    longViews.set(x, { rebuilds: 0, named });
  return x;
}

/** Record that an array is a lazy view of any length. */
function lazyView(x: unknown, named: boolean): unknown {
  if (list(x)) longViews.set(x, { rebuilds: 0, named });
  return x;
}

/** Whether a sum keeps the name of a variable that is one of its terms, when
 * the types of the terms `xs` are not known (`NameTest`). */
function keepsName(test: 'view' | 'sum', ...xs: unknown[]): boolean {
  if (test === 'sum' && !xs.some(isTuple)) return xs.some(list);
  return xs.some((x) => list(x) && longViews.get(x)?.named);
}

/** Whether the interpreter computes at once a product with a point that has the
 * factor `x`: a number, a list of numbers or a table. With `withPoints`, `x` can
 * be the product of the point and other factors, which has a point in place of
 * each number. */
function scalesPoint(x: unknown, withPoints: boolean): boolean {
  const size = lengths(x, withPoints);
  // A list of empty rows is not a table.
  return size !== undefined && size.length <= 2 && size[1] !== 0;
}

/** The lengths of a list of numbers, or of rows of equal lengths, that the
 * interpreter holds in memory. A number has none, and neither has a point when
 * `withPoints` is true. */
function lengths(x: unknown, withPoints = false): number[] | undefined {
  if (typeof x === 'number' || x instanceof Complex) return [];
  if (withPoints && isTuple(x)) return [];
  if (!list(x) || longViews.has(x) || ranges.has(x)) return;
  const first = x.length ? lengths(x[0], withPoints) : [];
  if (!first) return;
  for (let i = 1; i < x.length; i++) {
    const row = lengths(x[i], withPoints);
    if (row?.length !== first.length || row.some((n, k) => n !== first[k]))
      return;
  }
  return [x.length, ...first];
}

/** Whether the interpreter computes the sum of two values at once: a number
 * and a list of numbers, or two lists with the same lengths. */
function addsAtOnce(x: unknown, y: unknown): boolean {
  const [a, b] = [lengths(x), lengths(y)];
  if (!a || !b) return false;
  if (!a.length || !b.length) return a.length + b.length <= 1;
  return a.length === b.length && a.every((n, i) => n === b[i]);
}

/** The array of a value that the interpreter keeps as a list. A copy, because
 * another name can hold the same array as a view. */
function listed(x: unknown): unknown {
  return list(x) && longViews.has(x) ? x.slice() : x;
}

/** The array that a variable holds after an assignment. */
function stored(x: unknown): unknown {
  return list(x) && longViews.get(x)?.named ? x.slice() : x;
}

// The nested views of a list that a function prints (`planPreviews()`). Only
// the copy that the call passes has an entry. The entry is null when the program
// does not know whether the list is a view.
const viewLevels = new WeakMap<unknown[], readonly boolean[] | null>();

function markViews(x: unknown, levels: readonly boolean[] | null): unknown {
  if (!list(x) || (levels?.length === 0 && !viewLevels.has(x))) return x;
  const copy = x.slice();
  if (levels?.length !== 0) viewLevels.set(copy, levels);
  const view = longViews.get(x);
  if (view) longViews.set(copy, view);
  const bounds = ranges.get(x);
  if (bounds) ranges.set(copy, bounds);
  return copy;
}

/** The text of a value whose outer lists are lazy views in the interpreter,
 * which shows the two ends of a long view. A level that is false is a view
 * only when `longViews` or `ranges` holds the array. With no levels, the list
 * can be a view, so the ranges that it holds show their elements. */
function preview(
  x: unknown,
  levels: readonly boolean[] | null | undefined = Array.isArray(x)
    ? viewLevels.get(x)
    : [],
  inView = levels === null,
  asKey = false
): string {
  if (!list(x)) return text(x, inView, asKey);
  const [always, ...inner] = levels ?? [];
  const isLong = always === false && longViews.has(x);
  if (!always && !isLong && !ranges.has(x)) return text(x, inView, asKey);
  const [head, tail] = DISPLAY_MATERIALIZATION;
  const cells = (xs: unknown[]) =>
    xs.map((v) =>
      inner.length && list(v)
        ? preview(v, inner, true, asKey)
        : nestedText(v, true, asKey)
    );
  const shown =
    x.length > head + tail
      ? [...cells(x.slice(0, head)), '...', ...cells(x.slice(-tail))]
      : cells(x);
  return '[' + shown.join(',') + ']';
}

function concatenate(x: unknown, y: unknown): unknown {
  // An element that is an error is the result for that element.
  if (isError(x)) return x;
  if (isError(y)) return y;
  if (list(x) || list(y)) return thread(concatenate, x, y);
  return joinText([text(x), text(y)]);
}

function missing(x: unknown): boolean {
  return (
    x === undefined ||
    Number.isNaN(x) ||
    (isTuple(x) && x.length > 0 && x.every(Number.isNaN))
  );
}

function matches(value: unknown) {
  return (x: unknown) =>
    equal(value, x) || (Number.isNaN(value) && Number.isNaN(x));
}

/** Whether an element of `xs` is `value`. When none is, an error that `xs`
 * holds is thrown: it could be the value. */
function member(xs: unknown[], value: unknown): boolean {
  if (xs.some(matches(value))) return true;
  noError(errorIn(xs));
  return false;
}

/** Whether `predicate` selects `value`, or the error that it gives. An absent
 * answer does not select the value. */
function verdict(
  predicate: (x: unknown) => unknown,
  value: unknown
): boolean | Error {
  const answer = predicate(value);
  if (isError(answer)) return answer;
  if (typeof answer !== 'boolean' && !missing(answer))
    throw new TypeError('Expected a boolean from the predicate.');
  return answer === true;
}

function unitOf(unit: UnitExpression) {
  const expr = typeof unit === 'string' ? parseUnitDSL(unit) : unit;
  if (!expr) throw new TypeError('Unknown unit.');
  return expr;
}

function measured(value: number, expr: UnitExpression) {
  const factors = flattenUnitFactors(expr);
  const reduced = factors && cancelUnitFactors(factors);
  if (!reduced) throw new TypeError('Unsupported unit product.');
  let unit = unitExpressionFromFactors(reduced.factors);
  // A degree left by a compound unit is a difference: `3 degC/m * 2 m`.
  if (unit === 'degC') unit = 'deltaK';
  if (unit === 'degF') unit = 'deltaF';
  const magnitude = value * reduced.magnitudeScale;
  return unit ? new Quantity(magnitude, unit) : magnitude;
}

class Quantity {
  constructor(
    readonly value: number,
    readonly unit: UnitExpression
  ) {}
  valueOf() {
    const { value, unit } = kelvin(this);
    return value * scaleOf(unit);
  }
  as(unit: UnitExpression) {
    if (unit === this.unit) return this;
    const from = unitOf(this.unit);
    const to = unitOf(unit);
    const converted =
      from && to ? convertCompoundUnit(this.value, from, to) : null;
    if (converted == null) throw new TypeError('Incompatible units.');
    return new Quantity(converted, unit);
  }
}

const isQuantity = (x: unknown): x is Quantity => x instanceof Quantity;

function scaleOf(unit: UnitExpression) {
  const scale = getExpressionScale(unitOf(unit));
  if (!scale) throw new TypeError('Unknown unit.');
  return scale;
}

/** A reading in `degC` or `degF` in kelvin, and another value unchanged. A
 * negation, a product, a quotient, a power and an order comparison read a
 * temperature from absolute zero. */
function kelvin<T>(x: T): T | Quantity {
  return isQuantity(x) && (x.unit === 'degC' || x.unit === 'degF')
    ? x.as('K')
    : x;
}

/** The number of `x` when it is a dimensionless quantity, and `x` otherwise. A
 * level (`dB`) is not a number. */
function plainNumber(x: Quantity | number) {
  if (!isQuantity(x)) return x;
  const unit = unitOf(x.unit);
  const dimension = getExpressionDimension(unit);
  return dimension &&
    isDimensionless(dimension) &&
    logarithmicExponent(unit) === 0
    ? x.as('rad').value
    : x;
}

/** The product of all the factors of a product that holds a quantity, and
 * `undefined` for other factors. The interpreter multiplies the factors at once
 * (`quantityMultiply()`). When only one has a dimension and it is a
 * temperature, the dimensionless factors are numbers: `300 K * 50 percent` is
 * `150 K`, and `300 W * 50 percent` keeps its two units. */
function factors(xs: unknown[]): Quantity | number | undefined {
  if (!xs.some(isQuantity)) return undefined;
  if (!xs.every((x) => typeof x === 'number' || isQuantity(x)))
    return undefined;
  let values = xs.map(kelvin) as (Quantity | number)[];
  const dimensioned = values.filter((x) => {
    const dimension = isQuantity(x) && getExpressionDimension(unitOf(x.unit));
    return isQuantity(x) && (!dimension || !isDimensionless(dimension));
  }) as Quantity[];
  if (
    dimensioned.length === 1 &&
    isTemperatureReading(unitOf(dimensioned[0].unit))
  )
    values = values.map(plainNumber);
  const value = values
    .map((x) => (isQuantity(x) ? x.value : x))
    .reduce((x, y) => x * y);
  const units = values.filter(isQuantity).map((q) => q.unit);
  return units.length === 1
    ? new Quantity(value, units[0])
    : plainNumber(measured(value, ['Multiply', ...units.map(unitOf)]));
}

/** The sum of `terms`, where a term with `negated` set is subtracted. The
 * interpreter adds all the terms of a sum at once (`quantityAdd()`): the
 * result has the unit with the largest scale, and the numbers of temperatures
 * that are added and subtracted tell whether it is a temperature or a
 * difference. */
function total(terms: Quantity[], negated: boolean[]) {
  if (terms.some((q) => typeof q.value !== 'number'))
    throw new TypeError('Expected real magnitudes to add.');
  const values = terms.map((q, i) => (negated[i] ? -q.value : q.value));
  const units = terms.map((q) => unitOf(q.unit));
  if (holdsTemperature(units)) {
    // A negative number of kelvins is a subtracted temperature.
    const signs = units.map((u, i) =>
      values[i] && isTemperatureReading(u) && u !== 'degC' && u !== 'degF'
        ? values[i] < 0
        : negated[i]
    );
    if (isTemperatureSum(units, signs)) {
      const map = temperatureSumMap(units, signs);
      if (!map) throw new TypeError('Incompatible units.');
      const sum = values.reduce((acc, x, i) => {
        const [n, d] = map.factors[i];
        return acc + (n === d ? x : (x * Number(n)) / Number(d));
      }, 0);
      const offset = Number(map.offset[0]) / Number(map.offset[1]);
      return new Quantity(sum + offset, map.unit);
    }
  }
  let { unit } = terms[0];
  if (terms.some((q) => q.unit !== unit)) {
    let largest = 0;
    for (const q of terms) {
      const scale = scaleOf(q.unit);
      if (scale > largest) [largest, unit] = [scale, q.unit];
    }
  }
  return new Quantity(
    values
      .map((x, i) => new Quantity(x, terms[i].unit).as(unit).value)
      .reduce((x, y) => x + y),
    unit
  );
}

function storeElement(root: unknown[], ...args: unknown[]) {
  if (Array.isArray(root)) return assignAt(root, ...args);
  if (typeof root !== 'object' || args.length !== 2)
    throw new TypeError('Expected a dictionary and a single key.');
  return Object.assign(Object.create(null), root, {
    [String(args[0])]: args[1],
  });
}

// Compensate additions in a long scalar reduction. Inputs, accumulator,
// correction and result are all doubles. Comparisons remain exact.
function sum(xs: number[]) {
  let total = 0;
  let correction = 0;
  for (const x of xs) {
    const next = total + x;
    correction +=
      Math.abs(total) >= Math.abs(x) ? total - next + x : x - next + total;
    total = next;
  }
  return Number.isFinite(total) ? total + correction : total;
}

function extremum(largest: boolean, xs: (number | Quantity | number[])[]) {
  const values = xs.flat();
  if (!values.every((x) => typeof x === 'number')) {
    // A comparison with an error is false: the other value would win.
    const error = errorIn(values);
    if (error) return error;
    return values.reduce((x, y) => ((largest ? x >= y : x <= y) ? x : y));
  }
  return largest ? Math.max(...values) : Math.min(...values);
}

function unary(fn: (x: number) => number) {
  function apply(x: unknown): unknown {
    if (list(x)) return x.map(apply);
    if (typeof x !== 'number') throw new TypeError('Expected a number.');
    return fn(x);
  }
  return apply;
}

function binary(fn: (x: number, y: number) => number) {
  function apply(x: unknown, y: unknown): unknown {
    if (typeof x === 'number' && typeof y === 'number') return fn(x, y);
    return thread(apply, x, y);
  }
  return apply;
}

function bitFold(fn: (x: number, y: number) => number) {
  const apply = binary(fn);
  return (...args: unknown[]) => args.reduce(apply);
}

function orthogonal(kind: OrthogonalPolynomial) {
  return broadcast((n: number, x: number | Complex) => {
    if (x instanceof Complex) {
      const z = orthogonalPolynomialComplex(kind, n, x);
      return z.im === 0 ? z.re : z;
    }
    if (!Number.isSafeInteger(n) || typeof x !== 'number')
      throw new TypeError('Expected integer degree and real argument.');
    return orthogonalPolynomial(kind, n, x);
  });
}

export function machineRuntime(
  math = machineMath(new ComputeEngine({ precision: 'machine' })),
  distinguishCharacters = false,
  tolerance = DEFAULT_TOLERANCE
) {
  const close = approximately(tolerance);
  const { machineLists, machineGrouping } = distinguishCharacters
    ? characterCollections
    : ordinaryCollections;
  const elements = distinguishCharacters ? characterElements : ordinaryElements;
  /** The element of a string is replaced in the list of its characters. */
  const store = (root: string | unknown[], ...args: unknown[]) =>
    typeof root === 'string' && args.length === 2 && typeof args[0] === 'number'
      ? assignAt(elements(root), ...args)
      : storeElement(root as unknown[], ...args);
  /** The array and the index of the cell that an assignment changes, or
   * nothing when it changes the list that a variable holds. */
  function cellOf(base: unknown, ...positions: unknown[]) {
    const error = [base, ...positions].find(isError);
    if (error) throw error;
    return arrayCell(base, positions);
  }
  /** Add to one cell of an array, and give the new value of the cell. */
  function addToCell([array, index]: [unknown[], number], rhs: () => unknown) {
    const value = add(machineLists.At(array, index), rhs());
    assignAt(array, index, value);
    return value;
  }
  const characters = distinguishCharacters
    ? (s: string) =>
        machineText.Characters(s).map((c) => new MachineCharacter(c))
    : machineText.Characters;
  function countIf(
    items: unknown[],
    predicate: (x: unknown) => unknown
  ): number | Error {
    let count = 0;
    for (const x of items) {
      const passes = verdict(predicate, x);
      // An error that the predicate gives is the value of the call.
      if (isError(passes)) return passes;
      if (passes) count++;
    }
    return count;
  }
  function partition(
    xs: string | unknown[],
    size: number | ((x: unknown) => unknown),
    step?: number
  ) {
    const items = elements(xs);
    if (typeof size === 'function') {
      // The elements that pass, then the others.
      const groups: [unknown[], unknown[]] = [[], []];
      for (const x of items) {
        const passes = verdict(size, x);
        // An error that the predicate gives is the value of the call.
        if (isError(passes)) return passes;
        groups[passes ? 0 : 1].push(x);
      }
      return typeof xs === 'string' ? groups.map(joinText) : groups;
    }
    if (!Number.isSafeInteger(size) || !Number.isSafeInteger(step ?? 1))
      throw new TypeError('Expected integer window parameters.');
    const n = SYS_HELPERS.partitionSize(size);
    const rows =
      step === undefined
        ? SYS_HELPERS.partition(items, n)
        : Array.from(
            {
              length: Math.max(
                0,
                1 +
                  Math.floor(
                    (items.length - n) / SYS_HELPERS.partitionSize(step)
                  )
              ),
            },
            (_, i) => items.slice(i * step, i * step + n)
          );
    return typeof xs === 'string' ? rows.map(joinText) : rows;
  }
  /** Call `fn`, and record that its result is a long view. */
  function viewOf(
    origin: Exclude<Origin, 'cells' | 'added' | 'lazy'>,
    named: boolean,
    fn: (...args: unknown[]) => unknown,
    ...args: unknown[]
  ) {
    const result = fn(...args);
    if (!list(result)) return result;
    const views = args.map((x) => (list(x) ? longViews.get(x) : undefined));
    named ||= views.some((v) => v?.named);
    if (origin === 'named') return longCells(result, named);
    const isProduct = origin === 'product' || origin === 'scaled';
    const isTested = origin === 'numbers' || isProduct;
    if (['mapped', 'point', 'parts'].includes(origin) || isTested) {
      // `r[1] + 1` is a view when `r[1]` is a range.
      const onRange =
        origin !== 'parts' && args.some((x) => list(x) && ranges.has(x));
      const hasRows =
        origin === 'point'
          ? !args.every((x) => scalesPoint(x, true))
          : isTested &&
            result.some((x) => list(x) || isTuple(x)) &&
            !(origin === 'scaled' && args.every((x) => lengths(x))) &&
            !(
              isProduct &&
              args.some(isTuple) &&
              args.every((x) => isTuple(x) || scalesPoint(x, false))
            );
      if (onRange || hasRows || views.some((v) => v))
        if (origin === 'parts') longViews.set(result, { rebuilds: 0, named });
        else longCells(result, named);
      return result;
    }
    const [source, index] = args as [string | unknown[], unknown];
    if (elements(source).length <= MAX_SIZE_EAGER_COLLECTION) return result;
    // The interpreter computes a list when several positions change at once,
    // and when the source already has the maximum number of nested rebuilds.
    const rebuilds = origin === 'windows' ? 0 : (views[0]?.rebuilds ?? 0) + 1;
    if (
      origin === 'windows' ||
      (typeof index === 'number' && rebuilds <= MAX_REBUILD_VIEW_DEPTH)
    )
      longViews.set(result, { rebuilds, named });
    return result;
  }
  const add = (x: unknown, y: unknown) =>
    isQuantity(x) && isQuantity(y)
      ? total([x, y], [false, false])
      : math.Add(x, y);
  /** The value of `x` after `x += y`, recorded when it is a long view.
   * `isView` tells that an operand is always a view. */
  function addTo(isView: boolean, x: unknown, y: unknown) {
    const result = add(x, y);
    if (!list(result) || result.length <= MAX_SIZE_EAGER_COLLECTION)
      return result;
    // The assignment lists a view that keeps the name of a variable.
    const isNamed = [x, y].some((v) => list(v) && longViews.get(v)?.named);
    if (!isNamed && (isView || !addsAtOnce(x, y))) longCells(result, false);
    return result;
  }
  type ResidueTerms = [x: unknown, y: unknown, z: unknown, m: unknown];
  /** `(x * y + z) % m`, exact for integers when `m` is a power of 2. */
  function residue(...[x, y, z, m]: ResidueTerms): unknown {
    if (typeof z === 'number' && typeof m === 'number') {
      if (typeof x === 'number' && typeof y === 'number') {
        if (
          m >= 1 &&
          m <= 2 ** 32 &&
          Number.isInteger(Math.log2(m)) &&
          [x, y, z].every(Number.isSafeInteger)
        )
          return ((Math.imul(x, y) + (z | 0)) >>> 0) % m;
      } else if (list(x) && typeof y === 'number')
        return x.map((v) => residue(v, y, z, m));
      else if (typeof x === 'number' && list(y))
        return y.map((v) => residue(x, v, z, m));
    }
    return math.Mod(math.Add(math.Multiply(x, y), z), m);
  }
  const multiply = (x: unknown, y: unknown) =>
    factors([x, y]) ?? math.Multiply(x, y);
  // Balanced reduction bounds the depth of multiplication for long lists.
  function product(xs: unknown[], start: number, end: number): unknown {
    if (start === end) return 1;
    if (end - start === 1) return xs[start];
    const middle = Math.floor((start + end) / 2);
    return math.Multiply(product(xs, start, middle), product(xs, middle, end));
  }
  return {
    ...math,
    ...machineLists,
    ...machineText,
    ...machineRendering,
    ...machineColors,
    ...machineGrouping(equal),
    ...rowOperations,
    pipe(route: string, xs: unknown[], fn: (v: unknown) => unknown) {
      if (route === 'whole') return fn(xs);
      if (route === 'project') {
        if (!list(xs)) return fn(xs);
        const fields = xs.map((v) => fn(v));
        // An error takes the place of its element.
        return fields.every((x) => typeof x === 'boolean' || isError(x))
          ? xs.flatMap((x, i) => {
              const field = fields[i];
              return isError(field) ? [field] : field ? [x] : [];
            })
          : fields;
      }
      if (route === 'Sort') return machineLists.Sort(xs, fn);
      if (route === 'Filter') return machineLists.Filter(xs, fn);
      if (route === 'scalar' && !list(xs)) return fn(xs);
      return machineLists.Map(fn, xs);
    },
    member(receiver: object, name: string) {
      if (receiver instanceof MachineColor) {
        if (name === 'matches') return colorMatches.bind(null, receiver);
        if (name === 'update')
          return machineColors.ColorUpdate.bind(null, receiver);
      }
      if (
        receiver &&
        Object.getPrototypeOf(receiver) === null &&
        Object.hasOwn(receiver, name)
      ) {
        const fn = Reflect.get(receiver, name);
        if (typeof fn === 'function') return fn;
      }
      throw new TypeError('Expected a procedure field.');
    },
    ZeroMatrix: (m: number, n = m) =>
      Array.from({ length: m }, () => Array(n).fill(0)),
    Characters: characters,
    CharacterFrom(s: string) {
      const xs = characters(s);
      if (xs.length !== 1) throw new TypeError('Expected a single character.');
      return xs[0];
    },
    Median(xs: number[]) {
      const error = errorIn(xs);
      if (error) return error;
      return xs.some(Number.isNaN) ? NaN : median(xs);
    },
    Quartiles(xs: number[]) {
      noError(errorIn(xs));
      return tuple(
        ...(xs.some(Number.isNaN) ? [NaN, NaN, NaN] : quartiles(xs))
      );
    },
    InterquartileRange(xs: number[]) {
      noError(errorIn(xs));
      if (xs.some(Number.isNaN)) return NaN;
      const [a, , b] = quartiles(xs);
      return b - a;
    },
    Skewness: SYS_HELPERS.skewness,
    Kurtosis: SYS_HELPERS.kurtosis,
    Correlation(xs: number[] | [number, number][], ys?: number[]) {
      if (ys) return SYS_HELPERS.correlation(xs as number[], ys);
      const pairs = xs as [number, number][];
      return SYS_HELPERS.correlation(
        pairs.map((x) => x[0]),
        pairs.map((x) => x[1])
      );
    },
    Histogram(data: number[], bins: number | number[]) {
      const edges =
        typeof bins === 'number' ? SYS_HELPERS.binEdges(data, bins)[0] : bins;
      return SYS_HELPERS.binCounts(data, edges)[0].map((n, i) =>
        tuple(edges[i], n)
      );
    },
    Differences(xs: unknown[]) {
      return xs.slice(1).map((v, i) => math.Subtract(v, xs[i]));
    },
    Chunk(xs: string | unknown[], n: number) {
      if (!Number.isSafeInteger(n))
        throw new RangeError('Expected an integer group count.');
      const chunks = SYS_HELPERS.chunk(elements(xs), n);
      return typeof xs === 'string' ? chunks.map(joinText) : chunks;
    },
    SlidingWindow: (xs: string | unknown[], size: number, step = 1) =>
      partition(xs, size, step),
    GraphemeClusters: characters,
    Partition: partition,
    BitXor: bitFold(REAL_FUNCTIONS.bitxor),
    BitOr: bitFold(REAL_FUNCTIONS.bitor),
    BitAnd: bitFold(REAL_FUNCTIONS.bitand),
    BitCount: unary(REAL_FUNCTIONS.bitcount),
    BitLength: unary(REAL_FUNCTIONS.bitlength),
    BitShiftLeft: binary(REAL_FUNCTIONS.bitshiftleft),
    BitShiftRight: binary(REAL_FUNCTIONS.bitshiftright),
    BitGet: binary(REAL_FUNCTIONS.bitget),
    BitRotateLeft: (x: unknown, k: unknown, width: number) =>
      binary((n, shift) => REAL_FUNCTIONS.bitrotateleft(n, shift, width))(x, k),
    BitRotateRight: (x: unknown, k: unknown, width: number) =>
      binary((n, shift) => REAL_FUNCTIONS.bitrotateright(n, shift, width))(
        x,
        k
      ),
    NthPrime: unary(REAL_FUNCTIONS.nthprime),
    ModularInverse: binary(REAL_FUNCTIONS.modularinverse),
    FromDigits(digits: number[], base = 10) {
      noError(errorIn(digits));
      return digits.reduce((a, b) => a * base + b, 0);
    },
    NotElement: (x: unknown, xs: unknown[] | string) =>
      !member(elements(xs), x),
    ErrorCode: errorCode,
    Mean(...args: unknown[]) {
      if (args.length === 1 && args[0] instanceof MachineDistribution)
        return args[0].mean();
      const xs = args.flat();
      if (!xs.some((x) => x instanceof Complex)) return mean(realSample(xs));
      const re = mean(
        realSample(xs.map((x) => (x instanceof Complex ? x.re : x)))
      );
      const im = mean(xs.map((x) => (x instanceof Complex ? x.im : 0)));
      return im === 0 ? re : new Complex(re, im);
    },
    Variance: (...args: unknown[]) => sampleVariance(args),
    StandardDeviation: (...args: unknown[]) => Math.sqrt(sampleVariance(args)),
    Mode(...args: unknown[]) {
      return SYS_HELPERS.mode(realSample(args.flat()));
    },
    Covariance(xs: number[] | [number, number][], ys?: number[]) {
      if (ys) return SYS_HELPERS.covariance(realSample(xs), realSample(ys));
      const pairs = xs as [number, number][];
      return SYS_HELPERS.covariance(
        realSample(pairs.map((x) => x[0])),
        realSample(pairs.map((x) => x[1]))
      );
    },
    LegendreP: orthogonal('LegendreP'),
    ChebyshevT: orthogonal('ChebyshevT'),
    ChebyshevU: orthogonal('ChebyshevU'),
    LaguerreL: orthogonal('LaguerreL'),
    HermiteH: orthogonal('HermiteH'),
    PolynomialFit(xs: number[], ys: number[], degree: number) {
      return SYS_HELPERS.polynomialFit(
        realSample(xs),
        realSample(ys),
        degree
      )[0];
    },
    LinearRegression(xs: number[], ys: number[]) {
      return tuple(
        ...SYS_HELPERS.polynomialFit(realSample(xs), realSample(ys), 1)[0]
      );
    },
    NIntegrate(fn: (x: number) => number, a: number, b: number) {
      return SYS_HELPERS.integrate(fn, a, b, undefined, () => {
        throw new RangeError('Random quadrature is unavailable.');
      });
    },
    BinCounts(data: number[], bins: number | number[]) {
      if (typeof bins === 'number' && !Number.isSafeInteger(bins))
        throw new RangeError('Expected an integer bin count.');
      const edges =
        typeof bins === 'number' ? SYS_HELPERS.binEdges(data, bins)[0] : bins;
      return SYS_HELPERS.binCounts(data, edges)[0];
    },
    ...machineDistributions,
    _ScalarIndex: (x: number) => x,
    StringMatch: (...args: Parameters<typeof machineText.StringMatch>) =>
      machineText.StringMatch(...args) ?? null,
    DeleteAt(
      xs: string | unknown[] | Record<string, unknown>,
      key: number | string
    ) {
      if (typeof xs === 'string' || Array.isArray(xs)) {
        if (typeof key !== 'number') throw new TypeError('Expected an index.');
        return machineLists.DeleteAt(xs, key);
      }
      const copy = Object.assign(Object.create(null), xs);
      delete copy[key];
      return copy;
    },
    DictionaryFrom: (entries: [string, unknown][]) =>
      Object.assign(Object.create(null), Object.fromEntries(entries)),
    Keys: Object.keys,
    Values: Object.values,
    GroupBy(xs: string | unknown[], key: (x: unknown) => unknown) {
      const groups: Record<string, unknown[]> = Object.create(null);
      for (const x of elements(xs)) {
        const k = key(x);
        // An error that the key function gives is the value of the call.
        if (k instanceof Error) return k;
        (groups[keyText(k)] ??= []).push(x);
      }
      return groups;
    },
    CountIf: (xs: string | unknown[], predicate: (x: unknown) => unknown) =>
      countIf(elements(xs), predicate),
    Contains: (xs: string | unknown[], x: unknown) => member(elements(xs), x),
    ContainsSequence(xs: string | unknown[], part: string | unknown[]) {
      if (typeof xs === 'string' && typeof part === 'string')
        return xs.includes(part);
      if (!Array.isArray(xs) || !Array.isArray(part)) throw new TypeError();
      return (
        !part.length ||
        xs.some(
          (_, i) =>
            i + part.length <= xs.length &&
            part.every((x, j) => equal(x, xs[i + j]))
        )
      );
    },
    AssertPresent: (x: unknown) => {
      if (missing(x)) throw new TypeError('Expected a present value.');
      return x;
    },
    RuntimeError: (code: string | ReturnType<typeof errorCode>) =>
      isErrorCode(code)
        ? new Error(text(code), { cause: [code] })
        : new Error(code),
    NumberFrom(s: string, base?: string | number) {
      try {
        return machineText.NumberFrom(s, base);
      } catch (e) {
        if (e instanceof RangeError) return e;
        throw e;
      }
    },
    By: (...keys: ((x: unknown) => unknown)[]) =>
      machineLists.By((x) =>
        keys.map((key) => {
          const value = key(x);
          return value instanceof Quantity ? value.valueOf() : value;
        })
      ),
    IsError: isError,
    strict,
    decide,
    firstError,
    noError,
    residue,
    residueView(named: boolean, kept: boolean, ...terms: ResidueTerms) {
      const result = residue(...terms);
      const isView = (x: unknown) =>
        list(x) && (longViews.has(x) || ranges.has(x));
      const hasName = terms.some((x) => list(x) && longViews.get(x)?.named);
      return longCells(
        result,
        named || hasName || (kept && terms.slice(0, 3).some(isView))
      );
    },
    items(x: unknown[]) {
      if (Array.isArray(x)) return x;
      if (typeof x === 'string') return characters(x);
      if (isError(x)) throw x;
      return Object.entries(x).map(([k, v]) => tuple(k, v));
    },
    ReplaceAt: (xs: unknown[], ...args: unknown[]) =>
      Array.isArray(xs)
        ? machineLists.ReplaceAt(xs, ...args)
        : store(xs, ...args),
    Length: (x: unknown[]) =>
      Array.isArray(x) || typeof x === 'string'
        ? machineLists.Length(x)
        : Object.keys(x).length,
    At(root: unknown[], ...ix: number[]) {
      const first = plain(ix[0]);
      const key: unknown = Array.isArray(first) ? first.map(plain) : first;
      if (typeof key === 'function' && 'descending' in key) return key(root);
      if (Array.isArray(root) && typeof key === 'string')
        return root.map((x) =>
          Object.hasOwn(x as object, key)
            ? Reflect.get(x as object, key)
            : undefined
        );
      if (
        Array.isArray(root) &&
        Array.isArray(key) &&
        key.length &&
        key.every((k) => typeof k === 'string')
      )
        return root.map((x) =>
          Object.fromEntries(
            key.map((k) => [
              k,
              Object.hasOwn(x as object, k)
                ? Reflect.get(x as object, k)
                : undefined,
            ])
          )
        );
      if (Array.isArray(root) || typeof root === 'string')
        return machineLists.At(root, ...ix);
      return Object.hasOwn(root, ix[0]) ? root[ix[0]] : undefined;
    },
    Timing: (thunk: () => unknown) => {
      const start = globalThis.performance.now();
      const result = thunk();
      return tuple(1000 * (globalThis.performance.now() - start), result);
    },
    quantity: (x: number, u: UnitExpression) => new Quantity(x, u),
    Negate(x: unknown) {
      x = kelvin(x);
      return isQuantity(x) ? new Quantity(-x.value, x.unit) : math.Negate(x);
    },
    Abs(x: unknown) {
      x = kelvin(x);
      return isQuantity(x)
        ? new Quantity(Math.abs(x.value), x.unit)
        : math.Abs(x);
    },
    QuantityMagnitude: (x: Quantity) => x.value,
    Add: add,
    Subtract: (x: unknown, y: unknown) =>
      isQuantity(x) && isQuantity(y)
        ? total([x, y], [false, true])
        : math.Subtract(x, y),
    /** The sum of all the terms of nested sums when they are quantities and
     * one is a temperature, and `undefined` otherwise. */
    temperatures: (terms: unknown[], negated: boolean[]) =>
      terms.every(isQuantity) &&
      holdsTemperature(terms.map((q) => unitOf(q.unit)))
        ? total(terms, negated)
        : undefined,
    UnitConvert: (x: Quantity, u: UnitExpression) => x.as(u),
    factors,
    Multiply: (...args: unknown[]) => args.reduce(multiply),
    Power(x: unknown, y: number) {
      if (y === 1 && isQuantity(x)) return x;
      x = kelvin(x);
      return isQuantity(x)
        ? measured(x.value ** y, ['Power', unitOf(x.unit), y])
        : math.Power(x, y);
    },
    Sqrt(x: unknown) {
      x = kelvin(x);
      return isQuantity(x)
        ? measured(Math.sqrt(x.value), ['Power', unitOf(x.unit), 0.5])
        : math.Sqrt(x);
    },
    Divide(x: unknown, y: unknown) {
      [x, y] = [kelvin(x), kelvin(y)];
      // A dimensionless divisor of a temperature is a number.
      if (
        isQuantity(x) &&
        isQuantity(y) &&
        isTemperatureReading(unitOf(x.unit))
      )
        y = plainNumber(y);
      if (isQuantity(x) && isQuantity(y))
        return plainNumber(
          measured(x.value / y.value, [
            'Divide',
            unitOf(x.unit),
            unitOf(y.unit),
          ])
        );
      if (isQuantity(x) && typeof y === 'number')
        return new Quantity(x.value / y, x.unit);
      if (isQuantity(y) && typeof x === 'number')
        return measured(x / y.value, ['Power', unitOf(y.unit), -1]);
      return math.Divide(x, y);
    },
    Element: (x: unknown, xs: unknown[] | string) =>
      typeof xs === 'string'
        ? machineText.Characters(xs).includes(String(x))
        : member(xs, x),
    record(
      name: string,
      fields: string[],
      args: unknown[],
      make: (...a: unknown[]) => unknown
    ) {
      const whole =
        args.length === 1 &&
        typeof args[0] === 'object' &&
        args[0] &&
        fields.every((k) => Object.hasOwn(args[0] as object, k));
      const obj = whole ? args[0] : make(...args);
      if (
        !obj ||
        typeof obj !== 'object' ||
        !fields.every((k) => Object.hasOwn(obj, k))
      )
        throw new TypeError('Invalid record ' + name);
      return construct(
        'record',
        name,
        fields
      )(...fields.map((k) => Reflect.get(obj, k)));
    },
    construct,
    named,
    tag: kind,
    store,
    /** The array and the index of the cell that an assignment changes, when
     * its target does not start with a variable (`b.xs[1] = 9`). */
    cell(base: unknown, ...positions: unknown[]) {
      const cell = cellOf(base, ...positions);
      if (!cell) throw new TypeError(IMMUTABLE_VALUE);
      return cell;
    },
    cellOf,
    addToCell,
    increment(xs: unknown[], indices: number[], rhs: () => unknown) {
      const error = indices.find(isError);
      if (error) throw error;
      // `rhs` can change the path to the cell of an inner array.
      const cell = indices.length > 1 ? cellOf(xs, ...indices) : undefined;
      if (cell) {
        addToCell(cell, rhs);
        return list(xs) ? xs.slice() : xs;
      }
      const old = machineLists.At(xs, ...indices);
      return assignAt(xs, ...indices, add(old, rhs()));
    },
    addTo,
    longCells,
    lazyView,
    keepsName,
    viewOf,
    listed,
    stored,
    markViews,
    preview,
    rangeOf,
    line: (...args: unknown[]) => args.map((x) => preview(x, [])).join(' '),
    String: (...args: unknown[]) => args.reduce(concatenate, ''),
    // Apply a verified tree of scalar kernels. No boxed operations.
    substitute(x: unknown, ...args: number[]) {
      if (!args.every((arg) => typeof arg === 'number'))
        throw new TypeError('Expected real substitution values.');
      function apply(v: unknown): unknown {
        if (Array.isArray(v)) return v.map(apply);
        if (typeof v === 'number') return v;
        if (typeof v !== 'function') throw new TypeError('Expected a formula.');
        return v(...args);
      }
      return apply(x);
    },
    Simplify: concrete,
    imaginary: () => new Complex(0, 1),
    Conjugate: (x: unknown) => project(x, 'Conjugate'),
    Im: (x: unknown) => project(x, 'Im'),
    Re: (x: unknown) => project(x, 'Re'),
    Real: (x: unknown) => project(x, 'Re'),
    Sinc: unary(sinc),
    BesselI: binary(besselI),
    Zeros(n: number) {
      if (!Number.isSafeInteger(n) || n < 0)
        throw new RangeError('Expected a length.');
      return Array(n).fill(0);
    },

    N: (x: unknown) => x,
    ND(f: (x: number) => unknown, x: number, shape?: 'scalar' | 'vector') {
      // The stencil answers a plain array for a point and for a list. With no
      // `shape`, it samples `f` at `x` first: that value says which one it is.
      let point: boolean | undefined;
      const sample = (t: number) => {
        const value = f(t);
        // A value of a declared type (`P(3, 9)`) is a point too: the
        // derivative is a plain tuple, without the name of the type.
        if (t === x) point ??= isTuple(value);
        return value;
      };
      const value = SYS_HELPERS.nd(sample, 1, shape)(x);
      return point && Array.isArray(value) ? tuple(...value) : value;
    },
    property: (x: object, k: string, get: (x: object) => unknown) =>
      Object.hasOwn(x, k) ? Reflect.get(x, k) : get(x),
    isReal: (x: unknown) => typeof x === 'number',
    isList: list,
    isTuple: (x: unknown) => isTuple(x) && kind(x) === undefined,
    isInteger: Number.isInteger,
    isCharacter: (x: unknown) => x instanceof MachineCharacter,
    isString: (x: unknown) => typeof x === 'string',
    isNumber: (x: unknown) => typeof x === 'number' || x instanceof Complex,
    isRecord: (x: unknown) =>
      typeof x === 'object' &&
      x !== null &&
      !(mutable in x) &&
      !isErrorCode(x) &&
      (Object.getPrototypeOf(x) === null ||
        Object.getPrototypeOf(x) === Object.prototype),
    IsTrue: (x: unknown) => x === true,
    IsMissing: missing,
    condition,
    same: equal,
    chainAnd: comparison((x, y) => condition(x) && condition(y)),
    Equal: comparison(sameValue, true),
    NotEqual: comparison((x, y) => !sameValue(x, y), true),
    ApproxEqual: comparison(close, true),
    NotApproxEqual: comparison((x, y) => !close(x, y), true),
    Less: comparison((x, y) => ordered(x) < ordered(y)),
    Greater: comparison((x, y) => ordered(x) > ordered(y)),
    LessEqual: comparison((x, y) => ordered(x) <= ordered(y)),
    GreaterEqual: comparison((x, y) => ordered(x) >= ordered(y)),

    Counts(xs: unknown[] | string) {
      const counts: Record<string, number> = Object.create(null);
      for (const item of typeof xs === 'string'
        ? machineText.Characters(xs)
        : xs) {
        // An error that is an element, or is in one, is the value of the call.
        const error = errorIn(item);
        if (error) return error;
        const key = keyText(item);
        counts[key] = (counts[key] ?? 0) + 1;
      }
      return counts;
    },
    Count(xs: unknown[] | string, ...test: unknown[]) {
      const items = typeof xs === 'string' ? characters(xs) : xs;
      if (!test.length) return items.length;
      const [value] = test;
      if (typeof value === 'function')
        return countIf(items, value as (x: unknown) => unknown);
      // Whether an error is the value to count is not known.
      noError(errorIn(items));
      return items.filter(matches(value)).length;
    },
    IndexOf(xs: string | unknown[], value: unknown) {
      const isValue = matches(value);
      const seen = new Set<object>();
      return (
        elements(xs).findIndex((x) => {
          noError(errorIn(x, seen));
          return isValue(x);
        }) + 1
      );
    },
    ...machineSets(equal),

    Sum: (xs: unknown[]) =>
      xs.every((x) => typeof x === 'number')
        ? sum(xs)
        : xs.every(isQuantity)
          ? total(xs, Array(xs.length).fill(false))
          : xs.reduce(add),
    // The interpreter multiplies quantities from left to right, and the order
    // decides which factors scale a temperature.
    Product: (xs: unknown[]) =>
      xs.some(isQuantity)
        ? xs.map(kelvin).reduce(multiply)
        : product(xs, 0, xs.length),
    Max: (...xs: (number | number[])[]) => extremum(true, xs),
    Min: (...xs: (number | number[])[]) => extremum(false, xs),
  };
}
