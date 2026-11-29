// Principal-value powers next to the special functions of a Rubi result.
//
// Rubi writes its antiderivatives for a system in which `z^s` is always the
// principal value `e^(s·ln z)`. The engine gives the real root instead when
// `z` is a negative real and `s` is a rational with an odd denominator:
// `(−8)^(2/3)` is `4`, not `−2 + 3.46i`. The two conventions agree for a
// power that an integrand with nonnegative bases carries into its
// antiderivative. They differ for a power that a rule writes next to an
// incomplete gamma function or a hypergeometric function to cancel the branch
// cut of that function: `z^(−s)·Γ(s, z)` is smooth across `z < 0`, and
// `(1−z)^s·₂F₁(a, b; c; z)` across `z > 1`, only when the power is the
// principal value, because the special function is the principal value. With
// the real root, the derivative of the answer is not the integrand where the
// base is negative.
//
// `principalBranchPowers` rewrites these powers, and only these, as
// `e^(s·ln z)`: a power that is a factor of the product that holds the
// special function, and whose base is negative on the branch cut of that
// function. Every other power keeps its form: an answer without such a
// function does not change, another term of a sum does not change, and a
// power that comes from the integrand keeps the convention that the
// integrand has.
//
// `simplify()` folds `e^(s·ln z)` to `z^s` when it stands alone or is the
// operand of a function (the generic-real policy of `docs/SIMPLIFY.md`), and
// keeps it as a factor of a product or a term of a sum, which is where these
// powers are. The tests of this rewrite go through `Integrate`, which
// simplifies its result, so that a change of that behavior shows.

import type { IComputeEngine as ComputeEngine } from '../global-types.js';
import type { Expr as Expression } from './types.js';
import { isNumber } from '../boxed-expression/type-guards.js';

/** A complex value as `[re, im]`. */
type Value = [number, number];

/** The number of sample points at which two bases must agree. */
const SAMPLE_POINT_COUNT = 2;

/** A fixed sequence of pseudo-random values in (0.3, 2.3) (mulberry32). The
 * values of the symbols must have no simple relation: with values in an
 * arithmetic progression, `a + c` and `2·b` agree at every point. */
function sampleValues(): () => number {
  let state = 0x2016ce;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return 0.3 + (2 * ((t ^ (t >>> 14)) >>> 0)) / 4294967296;
  };
}

function valueAt(e: Expression, point: Record<string, number>): Value | null {
  const v = e.subs(point).N();
  if (!isNumber(v)) return null;
  const re = v.re;
  const im = v.im;
  if (!Number.isFinite(re) || !Number.isFinite(im)) return null;
  return [re, im];
}

/** The tolerance is relative to the values, with no absolute floor: two
 * small values of opposite sign, such as `10^-12·x` and `−10^-12·x`, are not
 * close. */
function close(a: Value, b: Value): boolean {
  const scale = Math.max(Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1]));
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-9 * scale;
}

/** A special function whose value has a branch cut that a rule cancels with
 * a power. The cut is where `base` is negative: `base` is `arg` for the
 * incomplete gamma function `Gamma(s, z)` (cut `z < 0`), and `1 − arg` for
 * the hypergeometric functions (cut `z > 1`). */
type BranchCut = { arg: Expression; complement: boolean };

function collectBranchCuts(e: Expression, out: BranchCut[]): void {
  const ops = e.ops;
  if (!ops) return;
  const op = e.operator;
  if (op === 'Gamma' && ops.length === 2)
    out.push({ arg: ops[1], complement: false });
  else if (op === 'Hypergeometric2F1' && ops.length === 4)
    out.push({ arg: ops[3], complement: true });
  else if (op === 'AppellF1' && ops.length === 6) {
    out.push({ arg: ops[4], complement: true });
    out.push({ arg: ops[5], complement: true });
  }
  for (const o of ops) collectBranchCuts(o, out);
}

/** True when `e` holds an incomplete gamma function or a hypergeometric
 * function. */
export function hasBranchCutFunction(e: Expression): boolean {
  const cuts: BranchCut[] = [];
  collectBranchCuts(e, cuts);
  return cuts.length > 0;
}

/** True when a power with this exponent can be the real root of a negative
 * base: the exponent is not an integer, and it is not a rational with an even
 * denominator (for which the engine gives the principal value). An exponent
 * with a free symbol qualifies, because the symbol can later get such a
 * value. */
function canTakeRealRoot(exponent: Expression): boolean {
  if (exponent.isInteger === true) return false;
  if (!isNumber(exponent) || exponent.isRational !== true) return true;
  return exponent.denominator.re % 2 !== 0;
}

/** The base and the exponent of `e` when it is a power that can be the real
 * root of a negative base, or null. */
function realRootPower(
  ce: ComputeEngine,
  e: Expression
): { base: Expression; exponent: Expression } | null {
  const ops = e.ops;
  if (!ops || ops.length !== 2) return null;
  let exponent: Expression;
  if (e.operator === 'Power') exponent = ops[1];
  else if (e.operator === 'Root') exponent = ce.One.div(ops[1]);
  else return null;
  const base = ops[0];
  if (base.isNonNegative === true || !canTakeRealRoot(exponent)) return null;
  return { base, exponent };
}

function hasRealRootPower(ce: ComputeEngine, e: Expression): boolean {
  if (realRootPower(ce, e) !== null) return true;
  return e.ops?.some((o) => hasRealRootPower(ce, o)) ?? false;
}

/**
 * Rewrite as `e^(s·ln w)` each power `w^s` of `result` that is a factor of a
 * product that holds a special function, whose base `w` is negative on the
 * branch cut of that function, and whose exponent can make the engine take
 * the real root of a negative base. The base is the argument `z` of an
 * incomplete gamma function `Gamma(a, z)`, or the complement `1 − z` of the
 * argument of a hypergeometric function.
 *
 * The terms of a sum are separate: a power is not rewritten for a special
 * function of another term. The factors of a product, of a quotient and of
 * an integer power are one product, also when the special function is in a
 * sum that is one of the factors (`w^(−s)·(Γ(s, w) + c)`).
 *
 * Two expressions are the same base when their values agree at the sample
 * points of the free symbols, so `1 + d·(a+b·x)/(b·c − a·d)` and
 * `b·(c+d·x)/(b·c − a·d)` are one base. A base or an argument that has no
 * finite value at a sample point matches nothing, and its power keeps its
 * form.
 */
export function principalBranchPowers(
  ce: ComputeEngine,
  result: Expression
): Expression {
  if (!hasBranchCutFunction(result) || !hasRealRootPower(ce, result))
    return result;

  const nextValue = sampleValues();
  const points: Record<string, number>[] = [];
  for (let i = 0; i < SAMPLE_POINT_COUNT; i++) {
    const point: Record<string, number> = {};
    for (const name of result.unknowns) point[name] = nextValue();
    points.push(point);
  }

  // The values of an expression at the sample points, or null when one of
  // them is not finite.
  const valuesByExpression = new Map<Expression, Value[] | null>();
  const valuesOf = (e: Expression): Value[] | null => {
    let values = valuesByExpression.get(e);
    if (values !== undefined) return values;
    values = [];
    for (const point of points) {
      const v = valueAt(e, point);
      if (v === null) {
        values = null;
        break;
      }
      values.push(v);
    }
    valuesByExpression.set(e, values);
    return values;
  };

  // The values, at the sample points, of each base that is negative on the
  // branch cut of a special function of `e`.
  const cutBasesOf = (e: Expression): Value[][] => {
    const cuts: BranchCut[] = [];
    collectBranchCuts(e, cuts);
    const bases: Value[][] = [];
    for (const { arg, complement } of cuts) {
      const values = valuesOf(arg);
      if (values === null) continue;
      bases.push(
        complement ? values.map(([re, im]): Value => [1 - re, -im]) : values
      );
    }
    return bases;
  };

  const isCutBase = (base: Expression, cutBases: Value[][]): boolean => {
    if (cutBases.length === 0) return false;
    const values = valuesOf(base);
    if (values === null) return false;
    return cutBases.some((cut) => values.every((v, i) => close(v, cut[i])));
  };

  // `cutBases` are the cut bases of the product of which `e` is a factor.
  const rewrite = (e: Expression, cutBases: Value[][]): Expression => {
    const ops = e.ops;
    if (!ops || ops.length === 0) return e;
    const op = e.operator;
    const separately = (o: Expression) => rewrite(o, cutBasesOf(o));
    let newOps: Expression[];
    if (op === 'Multiply' || op === 'Divide' || op === 'Negate')
      newOps = ops.map((o) => rewrite(o, cutBases));
    else if (op === 'Power' && ops[1].isInteger === true)
      newOps = [rewrite(ops[0], cutBases), ops[1]];
    else {
      const power = realRootPower(ce, e);
      if (power !== null && isCutBase(power.base, cutBases))
        return ce.function('Exp', [
          ce.function('Multiply', [
            separately(power.exponent),
            ce.function('Ln', [separately(power.base)]),
          ]),
        ]);
      // The terms of a sum and the operands of a function are expressions of
      // their own.
      newOps = ops.map(separately);
    }
    return newOps.every((o, i) => o === ops[i]) ? e : ce.function(op, newOps);
  };
  return rewrite(result, cutBasesOf(result));
}
