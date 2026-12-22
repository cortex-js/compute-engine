import type { Expression } from '../global-types.js';
import { mul } from '../boxed-expression/arithmetic-mul-div.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import {
  contextAssumptions,
  factsAreAbout,
  hasAssumptions,
  isFactTrue,
  signFromChains,
} from '../boxed-expression/constraint-subject.js';
import { nonNegativeSign, nonPositiveSign } from '../boxed-expression/sgn.js';
import { halfTurnAngle } from '../boxed-expression/trigonometry.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { isEligibleRealRewrite } from '../function-properties/index.js';
import { isLibraryOperator, shadowsLibraryName } from '../library-shadowing.js';

/** `1` for a value that is `≥ 0`, `-1` for a value that is `≤ 0`. */
type WeakSign = 1 | -1;

/** An end of an interval. The interval does not hold a `strict` end. */
type Bound = { value: Expression; strict: boolean };

/**
 * The sign of `x`, from its own sign and from the assumptions that `x.sgn`
 * does not read:
 *
 * - the order of two symbols: `c - r` is positive when `c > r`;
 * - an interval of the argument of a trigonometric function: `sin(t)` is
 *   positive when `0 < t < π`;
 * - the range of a sine and a cosine in a sum: `c + r·cos(u)` is positive
 *   when `c > r > 0`, because it is at least `c - r`.
 *
 * `undefined` when none of these proves a sign. The symbols of the argument of
 * a sine or a cosine are read as real, unless their type says otherwise, as in
 * the other rules of `simplify()` (`docs/SIMPLIFY.md`, generic real policy).
 *
 * `x.sgn` stays without these proofs, because it is read by `solve()` and by
 * the comparisons, which keep an undecided answer on purpose (see
 * `signFromChains()`).
 */
export function signFromAssumptions(x: Expression): WeakSign | undefined {
  return signOf(x, new Map());
}

/** The signs found so far. The factors of a term of a sum are read twice: for
 * the sign of the term, and for its bound. */
type Signs = Map<Expression, WeakSign | undefined>;

function signOf(x: Expression, signs: Signs): WeakSign | undefined {
  if (!signs.has(x)) signs.set(x, computeSign(x, signs));
  return signs.get(x);
}

function computeSign(x: Expression, signs: Signs): WeakSign | undefined {
  if (x.isNonNegative === true) return 1;
  if (x.isNonPositive === true) return -1;
  if (!isFunction(x)) return undefined;

  if (isLibraryOperator(x, 'Negate')) {
    const s = signOf(x.op1, signs);
    return s === undefined ? undefined : s === 1 ? -1 : 1;
  }

  if (isLibraryOperator(x, 'Multiply')) return signOfProduct(x.ops, signs);
  if (isLibraryOperator(x, 'Add')) return signOfSum(x.ops, x, signs);

  return signOfTrig(x);
}

function signOfProduct(
  factors: ReadonlyArray<Expression>,
  signs: Signs
): WeakSign | undefined {
  let result: WeakSign = 1;
  for (const factor of factors) {
    const s = signOf(factor, signs);
    if (s === undefined) return undefined;
    if (s === -1) result = result === 1 ? -1 : 1;
  }
  return result;
}

function signOfSum(
  terms: ReadonlyArray<Expression>,
  sum: Expression,
  signs: Signs
): WeakSign | undefined {
  const first = signOf(terms[0], signs);
  if (first !== undefined && terms.every((t) => signOf(t, signs) === first))
    return first;

  const order = signFromChains(sum.engine, sum);
  if (nonNegativeSign(order) === true) return 1;
  if (nonPositiveSign(order) === true) return -1;

  // Replace each term `k·cos(u)` by `-|k|` for a lower bound of the sum, and
  // by `|k|` for an upper bound.
  const fixed: Expression[] = [];
  const amplitudes: Expression[] = [];
  for (const term of terms) {
    const factors = amplitude(term);
    if (factors === undefined) {
      fixed.push(term);
      continue;
    }
    const s = signOfProduct(factors, signs);
    if (s === undefined) return undefined;
    const k = factors.length === 0 ? term.engine.One : mul(...factors);
    amplitudes.push(s === 1 ? k : k.neg());
  }
  if (amplitudes.length === 0) return undefined;
  const deviation = amplitudes.map((k) => k.neg());
  if (isNonNegativeBound(add(...fixed, ...deviation))) return 1;
  // The negation of the upper bound
  const negated = fixed.map((term) => term.neg());
  if (isNonNegativeBound(add(...negated, ...deviation))) return -1;
  return undefined;
}

/** True when a bound of a sum, which is a sum without the terms that
 * `amplitude()` accepts, is known to be `≥ 0`. */
function isNonNegativeBound(x: Expression): boolean {
  return (
    x.isNonNegative === true ||
    nonNegativeSign(signFromChains(x.engine, x)) === true
  );
}

/**
 * The factors of `k` in a term `±k·sin(u)·cos(v)…`, whose absolute value is at
 * most `|k|`. `undefined` when the term has no sine or cosine of a real
 * argument.
 */
function amplitude(term: Expression): Expression[] | undefined {
  if (isBoundedByOne(term)) return [];
  if (!isFunction(term)) return undefined;
  if (isLibraryOperator(term, 'Negate')) return amplitude(term.op1);
  if (!isLibraryOperator(term, 'Multiply')) return undefined;
  const others = term.ops.filter((factor) => !isBoundedByOne(factor));
  return others.length === term.nops ? undefined : others;
}

/** True when `x` is a sine or a cosine of a real argument. */
function isBoundedByOne(x: Expression): boolean {
  return (
    isFunction(x) &&
    (isLibraryOperator(x, 'Sin') || isLibraryOperator(x, 'Cos')) &&
    isRealForRealSymbols(x.op1)
  );
}

/** The operators that give a real number for real operands. */
const REAL_OPERATORS = ['Negate', 'Add', 'Multiply', 'Divide', 'Sin', 'Cos'];

/**
 * True when `x` is a real number for each real value of its symbols. A
 * logarithm or a root is not: `cos(ln(x))` is about 11.6 at `x = -1`.
 */
function isRealForRealSymbols(x: Expression): boolean {
  if (x.isExtendedReal === true) return true;
  if (isSymbol(x))
    return (
      (x.type.isUnknown || x.type.matches('number')) && isEligibleRealRewrite(x)
    );
  if (!isFunction(x)) return false;
  if (isLibraryOperator(x, 'Power'))
    return x.op2.isInteger === true && isRealForRealSymbols(x.op1);
  return (
    REAL_OPERATORS.some((name) => isLibraryOperator(x, name)) &&
    x.ops.every(isRealForRealSymbols)
  );
}

/**
 * The sign of a trigonometric function on the interval of its argument that
 * the assumptions give, when the function does not change sign on it.
 */
function signOfTrig(x: Expression): WeakSign | undefined {
  if (!isFunction(x) || x.nops !== 1) return undefined;
  const name = ['Sin', 'Cos', 'Tan', 'Cot', 'Sec', 'Csc'].find((name) =>
    isLibraryOperator(x, name)
  );
  if (name === undefined) return undefined;
  const ce = x.engine;
  if (shadowsLibraryName(ce, 'Pi')) return undefined;

  const interval = intervalOf(x.op1);
  if (interval === undefined) return undefined;
  const [lower, upper] = interval;

  // The function keeps its sign between two successive multiples of `step`,
  // counted from `start`, and changes it at each multiple.
  const half = halfTurnAngle(ce);
  const quarter = half.div(2);
  const isQuarterTurn = name === 'Tan' || name === 'Cot';
  const step = isQuarterTurn ? quarter : half;
  const start = name === 'Cos' || name === 'Sec' ? quarter.neg() : ce.Zero;

  const middle = lower.value.add(upper.value).div(2).sub(start).N().re;
  const k = Math.floor(middle / step.N().re);
  if (!Number.isSafeInteger(k)) return undefined;
  const first = start.add(step.mul(k));
  const last = first.add(step);

  const below = compareConstants(first, lower.value);
  const above = compareConstants(upper.value, last);
  if (below === undefined || below > 0) return undefined;
  if (above === undefined || above > 0) return undefined;
  // At a multiple, the sine and the cosine are 0, but the other functions can
  // have a pole.
  if (name !== 'Sin' && name !== 'Cos') {
    if (below === 0 && !lower.strict) return undefined;
    if (above === 0 && !upper.strict) return undefined;
  }
  return k % 2 === 0 ? 1 : -1;
}

/** The order of two real constants, or `undefined` when they are too near one
 * another for their numeric values to decide it. */
function compareConstants(a: Expression, b: Expression): number | undefined {
  const difference = a.sub(b);
  if (difference.isSame(0)) return 0;
  const [x, y] = [a.N().re, b.N().re];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const margin = 1e-10 * Math.max(1, Math.abs(x), Math.abs(y));
  if (Math.abs(x - y) <= margin) return undefined;
  return x < y ? -1 : 1;
}

/** The interval of `t = a·s + b`, for the interval of the symbol `s` that the
 * assumptions give. */
function intervalOf(t: Expression): [Bound, Bound] | undefined {
  if (!hasAssumptions(t.engine)) return undefined;
  const symbols = t.unknowns;
  if (symbols.length !== 1) return undefined;
  const form = linearIn(t, symbols[0]);
  if (form === undefined) return undefined;
  const { coefficient, constant, symbol } = form;
  if (!factsAreAbout(symbol)) return undefined;

  const [lower, upper] = boundsOfSymbol(symbol, symbols[0]);
  if (lower === undefined || upper === undefined) return undefined;
  const image = ({ value, strict }: Bound): Bound => ({
    value: value.mul(coefficient).add(constant),
    strict,
  });
  return coefficient.isPositive === true
    ? [image(lower), image(upper)]
    : [image(upper), image(lower)];
}

/**
 * The constant bounds of a symbol. They include a bound that is not a number
 * literal (`t < π`, `2t < π`), which `getInequalityBoundsFromAssumptions()`
 * does not give.
 */
function boundsOfSymbol(
  symbol: Expression,
  name: string
): [Bound | undefined, Bound | undefined] {
  const ce = symbol.engine;
  let lower: Bound | undefined;
  let upper: Bound | undefined;
  if (symbol.isNonNegative === true)
    lower = { value: ce.Zero, strict: symbol.isPositive === true };
  if (symbol.isNonPositive === true)
    upper = { value: ce.Zero, strict: symbol.isNegative === true };

  // An assumed inequality is stored as `f < 0` or `f ≤ 0`.
  for (const [fact, records] of contextAssumptions(ce)) {
    if (!isFactTrue(records) || !isFunction(fact)) continue;
    const strict = fact.operator === 'Less';
    if (!strict && fact.operator !== 'LessEqual') continue;
    if (fact.nops !== 2 || !fact.op2.isSame(0)) continue;
    const form = linearIn(fact.op1, name);
    if (form === undefined) continue;
    const bound = {
      value: form.constant.neg().div(form.coefficient),
      strict,
    };
    if (form.coefficient.isPositive === true)
      upper = tightest(upper, bound, -1);
    else lower = tightest(lower, bound, 1);
  }
  return [lower, upper];
}

/** The tighter of two bounds: the larger for `direction = 1`, the smaller for
 * `direction = -1`. */
function tightest(a: Bound | undefined, b: Bound, direction: 1 | -1): Bound {
  if (a === undefined) return b;
  const order = compareConstants(b.value, a.value);
  if (order === 0) return b.strict ? b : a;
  return order === direction ? b : a;
}

/** `x` as `coefficient·symbol + constant`, with a real number literal that is
 * not 0 for the coefficient, and a constant that holds no variable. */
function linearIn(
  x: Expression,
  name: string
):
  | { symbol: Expression; coefficient: Expression; constant: Expression }
  | undefined {
  const ce = x.engine;
  let symbol: Expression | undefined;
  let coefficient = ce.One;
  const constants: Expression[] = [];
  for (const term of isFunction(x, 'Add') ? x.ops : [x]) {
    if (!term.has(name)) {
      if (!isRealConstant(term)) return undefined;
      constants.push(term);
      continue;
    }
    if (symbol !== undefined) return undefined;
    symbol = term;
    if (isFunction(symbol, 'Negate')) {
      coefficient = coefficient.neg();
      symbol = symbol.op1;
    }
    if (isFunction(symbol, 'Divide') && isRealLiteral(symbol.op2)) {
      coefficient = coefficient.div(symbol.op2);
      symbol = symbol.op1;
    }
    if (isFunction(symbol, 'Multiply') && symbol.nops === 2) {
      const [a, b] = symbol.ops;
      if (!isRealLiteral(a)) return undefined;
      coefficient = coefficient.mul(a);
      symbol = b;
    }
    if (!isSymbol(symbol, name)) return undefined;
  }
  if (symbol === undefined) return undefined;
  return { symbol, coefficient, constant: add(ce.Zero, ...constants) };
}

/** True for a finite real number literal that is not 0. */
function isRealLiteral(x: Expression): boolean {
  return isNumber(x) && x.isFinite === true && x.im === 0 && !x.isSame(0);
}

/** True for an expression without a variable, such as `π/2`. A variable with
 * a value is not a constant: `simplify()` does not read its value. An impure
 * function such as `Random()` is not a constant: `N()` would draw a sample. */
function isRealConstant(x: Expression): boolean {
  if (isSymbol(x))
    return (
      x.valueDefinition?.isConstant === true &&
      x.value?.isPure !== false &&
      isReal(x)
    );
  if (isNumber(x)) return isReal(x);
  return (
    isFunction(x) &&
    x.isPure === true &&
    x.ops.every(isRealConstant) &&
    isReal(x)
  );
}

function isReal(x: Expression): boolean {
  const value = x.N();
  return Number.isFinite(value.re) && value.im === 0;
}
