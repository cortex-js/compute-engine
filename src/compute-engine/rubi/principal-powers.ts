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
// These powers become `e^(s·ln z)` in two places:
//
// - `markCutPowers` marks, in the right side of a rule, each power that is a
//   factor of the product that holds the special function and whose base is
//   the base of its branch cut for every value of the pattern variables.
//   `build` writes a marked power with `cutPower`. The power must be written
//   so when the rule fires: the canonical form of the right side of rule 2.1
//   #6 with `m = 1/3`, `x^(1/3) / (−x)^(1/3) · Γ(4/3, −x)`, is already
//   `−Γ(4/3, −x)`, because the real roots cancel. A power that the rule
//   copies from the integrand (`x^(1/3)` here) is not marked, also when its
//   value equals the base of the cut (`k = −1`, base `x`).
// - `principalBranchPowers` rewrites, in the result of the driver, each
//   power that is a factor of the product that holds the special function,
//   and whose base is negative on the branch cut of that function. It finds
//   the powers that a rule without a special function writes (the prefactor
//   of 1.1.1.2 #39), which a later rule multiplies with the function. A cut
//   that a factor `e^(s·ln z)` of the product already settles is left alone:
//   another power of the same base is the integrand's. This assumes that one
//   power cancels a cut. A chain of rules that writes two powers of the same
//   base for one cut would keep the real root of the second; no integrand
//   that reaches such a chain is known.
//
// Every other power keeps its form: an answer without such a function does
// not change, another term of a sum does not change, and a power whose base
// is the base of a cut of a special function of the integrand keeps the
// convention that the integrand has (the driver gives the integrand). This
// assumes that a power of such a base comes from the integrand. A rule that
// writes a power of that base to cancel the cut of a new call keeps the real
// root; no integrand that reaches such a rule is known.
//
// `simplify()` folds `e^(s·ln z)` to `z^s` when it stands alone or is the
// operand of a function (the generic-real policy of `docs/SIMPLIFY.md`), and
// keeps it as a factor of a product or a term of a sum, which is where these
// powers are. The tests of this rewrite go through `Integrate`, which
// simplifies its result, so that a change of that behavior shows.

import type { IComputeEngine as ComputeEngine } from '../global-types.js';
import type { Expr as Expression, Json } from './types.js';
import { isNumber } from '../boxed-expression/type-guards.js';
import { isLibraryConstant } from '../library-shadowing.js';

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
function hasBranchCutFunction(e: Expression): boolean {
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

/** The base `w` of each factor `e^(s·ln w)` of the product `e`: of `e`
 * itself, of the factors of a product or a quotient, of the operand of a
 * negation and of the base of an integer power. */
function principalPowerBases(
  e: Expression,
  out: Expression[] = []
): Expression[] {
  const ops = e.ops;
  if (!ops) return out;
  const op = e.operator;
  if (op === 'Multiply' || op === 'Divide' || op === 'Negate') {
    for (const o of ops) principalPowerBases(o, out);
    return out;
  }
  if (op !== 'Power') return out;
  if (!isLibraryConstant(ops[0], 'ExponentialE')) {
    if (ops[1].isInteger === true) principalPowerBases(ops[0], out);
    return out;
  }
  const exponent = ops[1];
  const logs = (
    exponent.operator === 'Multiply' ? (exponent.ops ?? []) : [exponent]
  ).filter((o) => o.operator === 'Ln');
  if (logs.length === 1 && logs[0].ops?.length === 1) out.push(logs[0].ops[0]);
  return out;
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
 *
 * A cut whose base is the base of a cut of a special function of `integrand`
 * (the same values at the sample points) is left alone: a power of that
 * base can come from the integrand, with the convention of the integrand
 * (`Γ(s, z)·∛z`, a constant in `x`). The values make the test independent of
 * the form in which the driver gives the result.
 */
export function principalBranchPowers(
  ce: ComputeEngine,
  result: Expression,
  integrand?: Expression
): Expression {
  if (!hasBranchCutFunction(result) || !hasRealRootPower(ce, result))
    return result;

  const names = new Set(result.unknowns);
  for (const name of integrand?.unknowns ?? []) names.add(name);
  const nextValue = sampleValues();
  const points: Record<string, number>[] = [];
  for (let i = 0; i < SAMPLE_POINT_COUNT; i++) {
    const point: Record<string, number> = {};
    for (const name of names) point[name] = nextValue();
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

  const sameValues = (a: Value[], b: Value[]): boolean =>
    a.every((v, i) => close(v, b[i]));

  // The values, at the sample points, of the base of each branch cut of `e`.
  const cutBaseValues = (cuts: BranchCut[]): Value[][] => {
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

  const integrandCuts: BranchCut[] = [];
  if (integrand) collectBranchCuts(integrand, integrandCuts);
  const integrandBases = cutBaseValues(integrandCuts);

  // The values, at the sample points, of each base that is negative on the
  // branch cut of a special function of `e`, that no factor `e^(s·ln w)` of
  // `e` settles, and that is not the base of a cut of the integrand.
  const cutBasesOf = (e: Expression): Value[][] => {
    const cuts: BranchCut[] = [];
    collectBranchCuts(e, cuts);
    if (cuts.length === 0) return [];
    const settled: Value[][] = [];
    for (const w of principalPowerBases(e)) {
      const values = valuesOf(w);
      if (values !== null) settled.push(values);
    }
    return cutBaseValues(cuts).filter(
      (base) =>
        !settled.some((s) => sameValues(s, base)) &&
        !integrandBases.some((b) => sameValues(b, base))
    );
  };

  const isCutBase = (base: Expression, cutBases: Value[][]): boolean => {
    if (cutBases.length === 0) return false;
    const values = valuesOf(base);
    if (values === null) return false;
    return cutBases.some((cut) => sameValues(values, cut));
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

// ---------------------------------------------------------------------------
// The powers that a rule writes to cancel a branch cut
// ---------------------------------------------------------------------------

/** The head of a power that `markCutPowers` marks in the right side of a
 * rule. `build` writes it with `cutPower`. */
export const CUT_POWER = 'RubiCutPower';

/** A branch cut in the right side of a rule: as `BranchCut`, with the
 * argument as corpus MathJSON. */
type JsonBranchCut = { arg: Json; complement: boolean };

function collectJsonBranchCuts(json: Json, out: JsonBranchCut[]): void {
  if (!Array.isArray(json)) return;
  const [head, ...args] = json;
  if (head === 'Gamma' && args.length === 2)
    out.push({ arg: args[1], complement: false });
  else if (head === 'Hypergeometric2F1' && args.length === 4)
    out.push({ arg: args[3], complement: true });
  else if (head === 'AppellF1' && args.length === 6) {
    out.push({ arg: args[4], complement: true });
    out.push({ arg: args[5], complement: true });
  }
  for (const a of args) collectJsonBranchCuts(a, out);
}

/**
 * The real value of a corpus expression at a point that gives each symbol a
 * value, or NaN. A symbol that the point does not hold gets the next value
 * of `next`, so the symbols of two expressions that share the point get the
 * same values. A head other than an arithmetic operator, `Ln` and `Exp`
 * gives NaN, and so does a power of a negative base or the logarithm of a
 * negative number.
 */
function jsonValue(
  json: Json,
  point: Map<string, number>,
  next: () => number
): number {
  if (typeof json === 'number') return json;
  if (typeof json === 'string') {
    if (json === 'ExponentialE') return Math.E;
    if (json === 'Pi') return Math.PI;
    let v = point.get(json);
    if (v === undefined) {
      v = next();
      point.set(json, v);
    }
    return v;
  }
  const [head, ...args] = json;
  const v = args.map((a) => jsonValue(a, point, next));
  switch (head) {
    case 'Add':
      return v.reduce((a, b) => a + b, 0);
    case 'Multiply':
      return v.reduce((a, b) => a * b, 1);
    case 'Subtract':
      return v.length === 2 ? v[0] - v[1] : NaN;
    case 'Negate':
      return v.length === 1 ? -v[0] : NaN;
    case 'Divide':
    case 'Rational':
      return v.length === 2 ? v[0] / v[1] : NaN;
    case 'Power':
      return v.length === 2 ? Math.pow(v[0], v[1]) : NaN;
    case 'Sqrt':
      return v.length === 1 ? Math.sqrt(v[0]) : NaN;
    case 'Ln':
      return v.length === 1 ? Math.log(v[0]) : NaN;
    case 'Exp':
      return v.length === 1 ? Math.exp(v[0]) : NaN;
  }
  return NaN;
}

/** True when the corpus expression `base` is the base of one of `cuts` (the
 * argument of `Gamma`, or the complement of the argument of a hypergeometric
 * function) at the sample points, with every symbol, the pattern variables
 * and `x`, a free parameter. The values are real, so a base that has no real
 * value at a sample point matches nothing. */
function isJsonCutBase(base: Json, cuts: JsonBranchCut[]): boolean {
  const next = sampleValues();
  const points = Array.from(
    { length: SAMPLE_POINT_COUNT },
    () => new Map<string, number>()
  );
  const valuesOf = (json: Json): number[] | null => {
    const values = points.map((point) => jsonValue(json, point, next));
    return values.every(Number.isFinite) ? values : null;
  };
  const baseValues = valuesOf(base);
  if (baseValues === null) return false;
  return cuts.some(({ arg, complement }) => {
    const values = valuesOf(arg);
    if (values === null) return false;
    return values.every((v, i) => {
      const cut = complement ? 1 - v : v;
      return close([baseValues[i], 0], [cut, 0]);
    });
  });
}

/**
 * Mark with the head `CUT_POWER` each power `w^s` of the right side `rhs` of
 * a rule that is a factor of a product that holds a special function, and
 * whose base `w` is the base of the branch cut of that function for every
 * value of the pattern variables: the argument `z` of `Gamma(a, z)`, or
 * `1 − z` for a hypergeometric function of `z`. A power with a literal
 * integer exponent is not marked. The products are those of
 * `principalBranchPowers`, and the integrand of an `Int` is not visited.
 *
 * Return `rhs` itself when it has no such power.
 */
export function markCutPowers(rhs: Json): Json {
  const cutsOf = (json: Json): JsonBranchCut[] => {
    const cuts: JsonBranchCut[] = [];
    collectJsonBranchCuts(json, cuts);
    return cuts;
  };
  if (cutsOf(rhs).length === 0) return rhs;

  const mark = (json: Json, cuts: JsonBranchCut[]): Json => {
    if (!Array.isArray(json) || json.length < 2) return json;
    const [head, ...args] = json;
    if (head === 'Int') return json;
    const separately = (a: Json) => mark(a, cutsOf(a));
    let newArgs: Json[];
    if (head === 'Multiply' || head === 'Divide' || head === 'Negate')
      newArgs = args.map((a) => mark(a, cuts));
    else if (head === 'Power' && args.length === 2) {
      if (Number.isInteger(args[1])) newArgs = [mark(args[0], cuts), args[1]];
      else if (cuts.length > 0 && isJsonCutBase(args[0], cuts))
        return [CUT_POWER, separately(args[0]), separately(args[1])];
      else newArgs = args.map(separately);
    } else newArgs = args.map(separately);
    return newArgs.every((a, i) => a === args[i]) ? json : [head, ...newArgs];
  };
  return mark(rhs, cutsOf(rhs));
}

/**
 * The power `base^exponent` that a rule writes to cancel the branch cut of a
 * special function (see `markCutPowers`): `e^(exponent·ln base)` when the
 * engine can take the real root of a negative `base` for this exponent, and
 * `base^exponent` otherwise, which is then the principal value.
 */
export function cutPower(
  ce: ComputeEngine,
  base: Expression,
  exponent: Expression
): Expression {
  if (base.isNonNegative === true || !canTakeRealRoot(exponent))
    return ce.function('Power', [base, exponent]);
  return ce.function('Exp', [
    ce.function('Multiply', [exponent, ce.function('Ln', [base])]),
  ]);
}
