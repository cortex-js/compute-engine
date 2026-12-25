import { checkDeadline } from '../../common/interruptible.js';
import { withCallableBinding } from '../boxed-expression/binders.js';
import { functionLiteralParameterName } from '../boxed-expression/function-literal.js';
import { isFunction } from '../boxed-expression/type-guards.js';
import {
  inlineLambdaApplications,
  liftIntegrand,
} from '../boxed-expression/utils.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { limit } from '../numerics/numeric.js';

/** The machine samples of a function literal, at the arguments of `limit()`. */
type Sampler = (literal: Expression) => (t: number) => number;

/** `⌊u⌋` is `u − c`, where `c` is a number that changes with `u`. */
const ROUNDING = ['Floor', 'Ceil', 'Round', 'Truncate'];

/** The remainder of a division by a constant is a bounded number. */
const REMAINDERS = ['Fract', 'Mod', 'Remainder'];

/** A function that holds none of these operators is not examined. */
const JUMPING = [
  ...ROUNDING,
  ...REMAINDERS,
  'Sign',
  'Heaviside',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'Equal',
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
];

/**
 * The operators whose value at a real operand continues the value at an
 * integer operand. `GCD`, or `cos(πn)`, does not: a call of any other operator
 * is replaced as a whole.
 */
const CONTINUOUS: ReadonlySet<string> = new Set(
  (
    'Add Subtract Negate Multiply Divide Rational Power Root Sqrt Square Exp ' +
    'Ln Log Lb Abs Max Min Arcsin Arccos Arctan Arccot Sinh Cosh Tanh Coth ' +
    'Sech Csch Arsinh Arcosh Artanh Which If'
  ).split(' ')
);

/** The number of arguments where the jumping terms are observed. */
const OBSERVATIONS = 64;

/** The number of arguments of `farArguments()`. */
const FAR_OBSERVATIONS = 32;

/** A term with fewer values than this is not examined. */
const MIN_OBSERVATIONS = 16;

/** The most values of a term that is replaced by one of its values. */
const MAX_VALUES = 8;

/** The most sets of observed values that are tried. */
const MAX_STATES = 16;

/**
 * The relative tolerance between the limits for two sets of values. It is
 * smaller than the tolerance of `limit()`, because a jump can be small next to
 * the limit.
 */
const TOLERANCE = 1e-8;

/** The tolerance of `limit()`, absolute below 1 and relative above. */
const LIMIT_TOLERANCE = 1e-6;

/**
 * A term of the body that keeps jumping, and what replaces it, from its
 * observation at the argument number `i`:
 * - `value`: the term is the constant `observed[i]` (1 for a condition that is
 *   true, 0 for one that is false);
 * - `offset`: the term, a rounding of `u`, is `u − observed[i]`;
 * - `sign`: the term, a power of a negative constant `b`, is
 *   `observed[i]·|b|^e`.
 */
type JumpingTerm = {
  term: Expression;
  kind: 'value' | 'offset' | 'sign';
  observed: number[];
};

/**
 * The limit of the function literal `f` at `target`, or NaN when `f` has no
 * limit because it keeps jumping there. `value` is the limit that the samples
 * of `f` give.
 *
 * Samples do not show that a function which keeps jumping between two values
 * has no limit: a few of them in a row can be on the same side of the jumps
 * (`1 + (-1)^⌊x⌋/1000 + 1/x`), and all the doubles above 2^53 are even. So the
 * jumps are read from the expression. Each term that keeps jumping near the
 * target is replaced by a smooth term with the value that it has, relative to
 * its operand, at one argument, and the limit is computed again. When `f` has a
 * limit, it is the limit for each argument: `⌊x⌋/x` becomes `(x − c)/x`, and
 * the limit is 1 for each `c`. The function above gives 0.999 and 1.001. All
 * the terms take their values at the same argument, so that
 * `⌊x + 1⌋ − ⌊x⌋` stays 1.
 *
 * The result is NaN only when two of these limits differ, or when their common
 * value is far from `value`. A smooth function with no numeric limit is
 * ignored. The result is `value` when it is as accurate as the limit of the
 * smooth functions, and that limit otherwise: the samples of `⌊πx⌋/x` give only
 * 6 digits.
 *
 * It is `value`, without a test, for a jump that this function cannot read: in
 * a body of several statements, in a call that is not inlined, in a term with
 * many values that is not a rounding (`cos(⌊x⌋)`), or with a period longer than
 * the observed arguments (about 2^34).
 *
 * When `f` has complex values, `value` is the limit of its real or imaginary
 * part, and `part` samples that part. `sampler` gives NaN for a value that is
 * not real: a term with such values is not examined.
 */
export function limitWithJumps(
  ce: ComputeEngine,
  f: Expression,
  sampler: Sampler,
  target: number,
  direction: number,
  value: number,
  part: Sampler = sampler
): number {
  if (!isFunction(f, 'Function') || f.nops !== 2) return value;
  const parameter = f.op2;
  const variable = functionLiteralParameterName(parameter);
  const lifted = liftIntegrand(f);
  if (variable === '' || lifted === f) return value;
  const names = new Set([variable]);
  const body = inlineLambdaApplications(
    lifted,
    { n: 100, variables: names },
    names
  );
  if (!body.has(JUMPING)) return value;

  const literal = (e: Expression) => ce.function('Function', [e, parameter]);
  const sides = direction === 0 ? [-1, 1] : [direction < 0 ? -1 : 1];
  // The tolerance of `limit()` is absolute below 1. In this unit, a small limit
  // is near 1, so that the jumps next to it are seen.
  const unit = value === 0 ? 1 : Math.min(1, Math.abs(value));
  let result = value;
  for (const side of sides) {
    const limitOf = (sample: (t: number) => number): number =>
      limit(sample, target, side, ce._deadline);
    const observeAt = (e: Expression, args: number[]): number[] => {
      const sample = sampler(literal(e));
      const observed: number[] = [];
      for (const t of args) {
        checkDeadline(ce._deadline);
        const y = sample(t);
        if (!Number.isFinite(y)) break;
        observed.push(y);
      }
      return observed;
    };
    const args = observedArguments(target, side);
    const farArgs = farArguments(target, side);
    const terms = jumpingTerms(body, variable, {
      observe: (e) => observeAt(e, args),
      isConstantFar: (e) => {
        const observed = observeAt(e, farArgs);
        return (
          observed.length === FAR_OBSERVATIONS &&
          observed.every((y) => y === observed[0])
        );
      },
      hasLimit: (e) => Number.isFinite(limitOf(sampler(literal(e)))),
    });
    if (terms.length === 0) continue;

    const smooth: { e: Expression; y: number }[] = [];
    for (const i of distinctStates(terms)) {
      const e = replaceTerms(body, variable, terms, i);
      const f = part(literal(e));
      const y = limitOf((t) => f(t) / unit) * unit;
      if (Number.isNaN(y)) continue;
      smooth.push({ e, y });
      const first = smooth[0];
      const difference = y - first.y;
      const scale = Math.max(unit, Math.abs(y));
      if (Math.abs(difference) <= TOLERANCE * scale) continue;
      // A smaller difference than the tolerance of `limit()` can be the
      // rounding of the samples. The limit of the difference then decides. It is
      // computed from an expression, where the terms that are equal cancel.
      if (Math.abs(difference) > LIMIT_TOLERANCE * scale) return NaN;
      const d = part(literal(e.sub(first.e)));
      const ratio = limitOf((t) => d(t) / difference);
      if (Math.abs(ratio - 1) < 0.1) return NaN;
    }
    if (smooth.length === 0) continue;
    const error = Math.abs(smooth[0].y - value);
    if (error <= TOLERANCE * Math.max(unit, Math.abs(value))) continue;
    // One smooth limit alone does not replace a value that differs from it.
    const tolerance = smooth.length > 1 ? 1e-3 : 1e-5;
    if (error > Math.max(LIMIT_TOLERANCE, tolerance * Math.abs(value)))
      return NaN;
    result = smooth[0].y;
  }
  return result;
}

/**
 * The arguments where the jumping terms are observed, at distances from 2^10
 * to about 2^34 (their inverses for a finite target). They approach the target.
 *
 * At ∞ they are multiples of 2^-16, so that `x + 1`, `x + 1/2` and `2x` are
 * exact and the fractional parts of these agree. Next to a finite target that
 * is not 0, the offsets stay well above the distance between two doubles.
 */
function observedArguments(target: number, side: number): number[] {
  const args: number[] = [];
  for (let k = 0; k < OBSERVATIONS; k++) {
    const distance = Math.round(2 ** 26 * 1.3 ** k) / 2 ** 16;
    args.push(
      Number.isFinite(target)
        ? target + (side * Math.max(1, Math.abs(target))) / distance
        : side * distance
    );
  }
  return args;
}

/**
 * Arguments at distances from 2^42 to about 2^52, where the parity of `x` is
 * still visible. A term with a constant value there has stopped jumping:
 * `sgn(sin(x) + x/10^12)`. There are none for a finite target that is not 0,
 * because such an offset rounds.
 */
function farArguments(target: number, side: number): number[] {
  if (Number.isFinite(target) && target !== 0) return [];
  return Array.from({ length: FAR_OBSERVATIONS }, (_, k) => {
    const distance = Math.round(2 ** 42 * 1.25 ** k);
    return side * (target === 0 ? 1 / distance : distance);
  });
}

/** The outermost terms of `body` that keep jumping, and the terms inside a
 * rounding or an exponent that is itself such a term. */
function jumpingTerms(
  body: Expression,
  variable: string,
  using: {
    /** The values up to the first argument with no finite value: a sum stops
     * having one when its number of terms is over the iteration budget. */
    observe: (e: Expression) => number[];
    isConstantFar: (e: Expression) => boolean;
    hasLimit: (e: Expression) => boolean;
  }
): JumpingTerm[] {
  const { observe, isConstantFar, hasLimit } = using;
  const terms: JumpingTerm[] = [];
  const visited: Expression[] = [];

  const visit = (e: Expression): void => {
    if (!isFunction(e) || !e.has(variable) || !e.has(JUMPING)) return;
    if (visited.some((x) => x.isSame(e))) return;
    visited.push(e);
    const op = e.operator;
    const library = isLibraryOperator(e, op);

    if (library && op === 'Power' && isNegativeConstant(e.op1, variable)) {
      const ce = e.engine;
      const observed = observe(ce.function('Power', [ce.number(-1), e.op2]));
      if (
        observed.length >= MIN_OBSERVATIONS &&
        observed.every((y) => y === 1 || y === -1)
      ) {
        terms.push({ term: e, kind: 'sign', observed });
        visit(e.op2);
      }
      return;
    }
    if (library && CONTINUOUS.has(op)) {
      e.ops.forEach(visit);
      return;
    }

    const numeric = isCondition(e) ? e.engine.function('If', [e, 1, 0]) : e;
    const observed = observe(numeric);
    if (observed.length < MIN_OBSERVATIONS) return;
    // The noise of `cos(πn)` does not make different values.
    const keys = observed.map((y) => Number(y.toPrecision(6)));
    if (keys.every((y) => y === keys[0])) return;
    // The term converges: `cos(Mod(x, 3)/x)`.
    const half = Math.floor(observed.length / 2);
    if (spread(observed.slice(half)) < spread(observed.slice(0, half)) / 10)
      return;
    const returns = !isMonotonic(keys);

    if (returns && new Set(keys).size <= MAX_VALUES) {
      if (isConstantFar(numeric)) return;
      const values = keys.map((key) => observed[keys.indexOf(key)]);
      terms.push({ term: e, kind: 'value', observed: values });
    } else if (library && REMAINDERS.includes(op)) {
      // `Mod(x, 10^20)` is `x` at each observed argument, and
      // `Mod((2 + (-1)^⌊x⌋)·x^(-1/5), 1)` converges slowly.
      if (
        returns &&
        e.ops.slice(1).every((m) => !m.has(variable)) &&
        !hasLimit(e.op1)
      )
        terms.push({ term: e, kind: 'value', observed });
    } else if (library && ROUNDING.includes(op)) {
      // `⌊1 + 1/x⌋` stops jumping, although it can jump at first.
      if (hasLimit(e.op1)) return;
      const operand = observe(e.op1);
      if (operand.length < observed.length) return;
      const offsets = observed.map((y, i) => operand[i] - y);
      terms.push({ term: e, kind: 'offset', observed: offsets });
      visit(e.op1);
    }
  };

  visit(body);
  return terms;
}

function isNegativeConstant(e: Expression, variable: string): boolean {
  if (e.has(variable)) return false;
  const value = e.N();
  return value.re < 0 && value.im === 0;
}

function isCondition(e: Expression): boolean {
  return e.type.matches('boolean');
}

function spread(ys: number[]): number {
  return Math.max(...ys) - Math.min(...ys);
}

function isMonotonic(ys: number[]): boolean {
  const steps = ys.slice(1).map((y, i) => y - ys[i]);
  return steps.every((d) => d >= 0) || steps.every((d) => d <= 0);
}

/**
 * The numbers of the observations that differ the most: those with the
 * smallest, the largest and two middle values of a term, then those with a new
 * combination of the terms that have few values.
 */
function distinctStates(terms: JumpingTerm[]): number[] {
  const count = Math.min(...terms.map(({ observed }) => observed.length));
  const states = new Set<number>();
  const few = terms.filter(
    ({ observed }) => new Set(observed).size <= MAX_VALUES
  );
  for (const term of terms) {
    const ys = term.observed.slice(0, count);
    const sorted = [...ys].sort((a, b) => a - b);
    // `|x − round(x)|` has the same value at both ends of the range of
    // `x − round(x)`.
    const quantiles = few.includes(term) ? [0, 1] : [0, 1, 0.5, 0.25];
    for (const q of quantiles)
      states.add(ys.indexOf(sorted[Math.floor(q * (count - 1))]));
  }
  const combinations = new Set<string>();
  for (let i = 0; i < count; i++) {
    const combination = few.map(({ observed }) => observed[i]).join();
    if (!combinations.has(combination)) states.add(i);
    combinations.add(combination);
  }
  return [...states].slice(0, MAX_STATES);
}

/** `e`, where each of the `terms` has its observation number `i`. */
function replaceTerms(
  e: Expression,
  variable: string,
  terms: JumpingTerm[],
  i: number
): Expression {
  if (!isFunction(e) || !e.has(variable)) return e;
  const ce = e.engine;
  const inside = (x: Expression) => replaceTerms(x, variable, terms, i);
  const rebuild = (ops: Expression[]): Expression =>
    withCallableBinding(e, () => ce.function(e.operator, ops));

  const jump = terms.find(({ term }) => term.isSame(e));
  if (jump !== undefined) {
    const y = jump.observed[i];
    if (isCondition(e)) return ce.symbol(y === 1 ? 'True' : 'False');
    if (jump.kind === 'value') return ce.number(y);
    if (jump.kind === 'offset') return inside(e.op1).sub(ce.number(y));
    return ce.number(y).mul(rebuild([e.op1.neg(), inside(e.op2)]));
  }
  // A term inside a call that is replaced as a whole keeps its form.
  const op = e.operator;
  if (!CONTINUOUS.has(op) || !isLibraryOperator(e, op)) return e;
  const ops = e.ops.map(inside);
  if (ops.every((x, k) => x === e.ops[k])) return e;
  // `x − ⌊x⌋` is `x − (x − c)`, which rounds to 0 for a large `x`. These
  // methods cancel the two operands.
  if (op === 'Negate') return ops[0].neg();
  if (op === 'Add') return ops.reduce((a, b) => a.add(b));
  return rebuild(ops);
}
