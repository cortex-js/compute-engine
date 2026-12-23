import type { Expression, RuleStep } from '../global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import {
  hasInexactLiteral,
  matchesRationalPattern,
} from '../boxed-expression/rational-body.js';
import { asFloat } from '../boxed-expression/float-result.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import { emptyBigOpValue } from './big-op-identity.js';
import { bigOpClosedFormStep } from './big-op-closed-form.js';

/**
 * Whether a bound of a `Sum` or `Product` is proved not to be an integer, so
 * that a closed form must not substitute it for the index.
 *
 * The enumeration of the operator rounds a numeric bound down
 * (`reduceBigOp()` in `library/utils.ts`), and a closed form does not: with
 * `y: real`, `Σ_{k=1}^{y} (1/k − 1/(k+1))` has the closed form
 * `1 − 1/(y+1)`, which is about 0.714 at `y = 2.5`, while the sum at
 * `y = 2.5` is 2/3. The value then depends on whether the closed form was
 * made before or after the substitution.
 *
 * A bound is proved not to be an integer when it is not an integer
 * (`isInteger` is false: `2.5`, `π`), when it holds a symbol declared with a
 * type that is not an integer type (`real`, `number`, `complex`), or when
 * every symbol in it is declared or constant and its type is not an integer
 * type (`n/2` or `n + 1/2` with `n: integer` has the type `rational`, and
 * `isInteger` is undefined). A call of a host function whose fixed result
 * type is a real type that is not an integer type is handled as such a
 * declared symbol (`isNonIntegerCallOfFixedType()`). An undeclared symbol,
 * or a symbol whose type was only inferred, is a generic value and does not prevent the closed form, as
 * with the other conventions for generic symbols (`x/x → 1`): `u − 1` with
 * an undeclared `u` has the type `number`, and keeps the closed form. An
 * infinite bound is not an integer, but it is the range of a series, and the
 * series rules read it.
 */
export function boundIsNotInteger(bound: Expression): boolean {
  if (bound.isInfinity === true) return false;
  if (bound.isInteger === true) return false;
  if (bound.isInteger === false) return true;
  // A bound with a free symbol can have a constant value, and the
  // enumeration reads that value (`bigopBoundValue()` in
  // `library/utils.ts`): `D(x, x) + 0.5` has `x` free and the value 1.5, so
  // `Π_{k=1}^{D(x, x) + 0.5} k` is 1, and its closed form
  // `(D(x, x) + 0.5)!` is about 1.329.
  const value = constantBoundValue(bound);
  if (value !== undefined)
    return Number.isFinite(value) && !Number.isInteger(value);
  if (holdsDeclaredNonIntegerSymbol(bound)) return true;
  return holdsOnlyDeclaredSymbols(bound) && !isIntegerOrInfinityType(bound);
}

/** The real value of a pure function expression whose value has no free
 * symbol, or `undefined`. The bound `D(x, x) + 0.5` has `x` free (the
 * derivative is taken at `x`) and the value 1.5. A value with a free symbol
 * (`2x` for `D(x^2, x)`) or with an imaginary part that is not zero has no
 * real value to read. */
function constantBoundValue(bound: Expression): number | undefined {
  if (!isFunction(bound) || !bound.isPure) return undefined;
  const value = bound.evaluate({ numericApproximation: true });
  if (value.unknowns.length > 0) return undefined;
  const im = value.im;
  if (!Number.isNaN(im) && im !== 0) return undefined;
  const re = value.re;
  return Number.isNaN(re) ? undefined : re;
}

/** Whether the type of `e` admits only integers and infinities. The type of
 * `n!` or of `Length(L)` includes an infinity (`infinity | integer`), but
 * each finite value is an integer, so the bound can take the closed form. */
function isIntegerOrInfinityType(e: Expression): boolean {
  return e.type.matches('integer | infinity');
}

/** Whether a symbol has a declared type: it is not undeclared, its type was
 * not only inferred, and the type is not `unknown` or `any`. */
function hasDeclaredType(e: Expression): boolean {
  const def = e.valueDefinition;
  if (def === undefined || def.inferredType) return false;
  const t = e.type;
  return !t.isUnknown && t.type !== 'any';
}

/** Whether each symbol of `e` is a constant or has a declared type
 * (`hasDeclaredType()`). */
function holdsOnlyDeclaredSymbols(e: Expression): boolean {
  if (isSymbol(e)) return e.isConstant || hasDeclaredType(e);
  if (isFunction(e)) return e.ops.every(holdsOnlyDeclaredSymbols);
  return true;
}

/** Whether `e` holds a symbol with a declared numeric type that is not an
 * integer type, or a call whose fixed result type is such a type
 * (`isNonIntegerCallOfFixedType()`). */
function holdsDeclaredNonIntegerSymbol(e: Expression): boolean {
  if (isSymbol(e)) {
    // A symbol whose type is not numeric (the list `L` of `Length(L)`) is
    // not a numeric part of the bound.
    if (e.isConstant || !hasDeclaredType(e) || !e.type.matches('number'))
      return false;
    return !isIntegerOrInfinityType(e);
  }
  if (isFunction(e))
    return (
      isNonIntegerCallOfFixedType(e) ||
      e.ops.some(holdsDeclaredNonIntegerSymbol)
    );
  return false;
}

/**
 * Whether `e` is a call of a host function whose result type is fixed by
 * the function, not by the types of the arguments, and is a numeric type
 * that is not an integer type.
 *
 * A host function with no type handler has the result type of its
 * signature, declared or inferred from its body, for every argument. With
 * `g(t) := 0.5 if t < 1`, `g(n)` has the type `missing | real` also when `n`
 * is undeclared, so a generic `n` does not make `g(n)` an integer: the
 * closed form of `Σ_{k=g(n)}^{3} k` is 6.125 at `n = 0`, and the sum is 6.
 *
 * Only a real result type proves that the call is not generic: `real`,
 * `finite_real`, `rational`, or such a type with `missing` or `NaN`. A
 * result type of `number` (`h(t) := 2t` with an untyped `t`) is the type of
 * a generic value, and keeps the closed form, as the same bound written
 * inline (`2n`) does. A library operator, or a host function with a type
 * handler, computes its type from the types of its arguments, and an
 * undeclared symbol in them keeps the convention for generic symbols. A
 * call of a symbol whose function type was only inferred is also generic.
 *
 * The binding is the one the call kept when it was boxed
 * (`docs/SCOPING-MODEL.md`, "Callable resolution"), not the binding of the
 * same name in the current scope: a call `r(n)` boxed in a scope that
 * declares `r: (real) -> real` keeps that binding after the scope is
 * removed, or under a shadowing `r`.
 *
 * A closed form that relied on the result type of a call is not changed
 * when the function is defined again: with `u(t) := 3`, the closed form of
 * `Σ_{k=1}^{u(n)} k` is `(u(n) + u(n)^2)/2`, which is 6. After
 * `u(t) := 2.5` that closed form is 4.375, and the sum is 3. This is
 * the case of a value assigned to an undeclared `n` after the closed form
 * of `Σ_{k=1}^{n} k` was made, which the convention for generic symbols
 * accepts.
 */
function isNonIntegerCallOfFixedType(e: Expression): boolean {
  if (!isFunction(e)) return false;
  const opDef = e.operatorDefinition;
  if (opDef !== undefined) {
    if (opDef._standardLibrary || opDef.type !== undefined) return false;
  } else {
    const def = e.valueDefinition;
    if (def === undefined || def.inferredType) return false;
  }
  const t = e.type;
  // A result that can be `missing` (no case of a `Which` applies) is a bound
  // with no value: it does not make the bound an integer.
  return (
    t.matches('real | infinity | nan | missing') &&
    !t.matches('integer | infinity | nan | missing')
  );
}

/**
 * The body and index of a `Sum` or `Product` whose single range has
 * infinitely many terms: an upper bound of +∞, a lower bound of −∞, or no
 * bounds at all (`\sum_k f`, which runs over `k = 1..+∞`). Returns undefined
 * for a finite range, an empty range (`Σ_{k=+∞}^{5}`), a range with one
 * bound only, or more than one indexing clause.
 */
export function infiniteRange(
  x: Expression
): { body: Expression; index: string } | undefined {
  if (!isFunction(x) || x.nops !== 2) return undefined;
  const body = x.op1;
  const limits = x.op2;
  if (!isFunction(limits, 'Limits')) return undefined;
  const index = sym(limits.op1);
  if (!index || index === 'Nothing') return undefined;
  return limitsHaveInfinitelyManyTerms(limits) ? { body, index } : undefined;
}

/**
 * Whether a `Limits` clause has infinitely many terms: no bounds at all
 * (`1..+∞`), an upper bound of +∞ with a lower bound that is not +∞, or a
 * lower bound of −∞ with an upper bound that is not −∞. `Limits(k, +∞, 5)`
 * is an empty range, and a clause with one bound only has no value.
 */
export function limitsHaveInfinitelyManyTerms(limits: Expression): boolean {
  if (!isFunction(limits, 'Limits')) return false;
  const lower = limits.op2;
  const upper = limits.op3;
  const noLower = sym(lower) === 'Nothing';
  const noUpper = sym(upper) === 'Nothing';
  if (noLower && noUpper) return true;
  if (noLower || noUpper) return false;
  const upperIsPosInf = upper.isInfinity === true && upper.isPositive === true;
  const lowerIsNegInf = lower.isInfinity === true && lower.isNegative === true;
  const lowerIsPosInf = lower.isInfinity === true && lower.isPositive === true;
  const upperIsNegInf = upper.isInfinity === true && upper.isNegative === true;
  return (upperIsPosInf && !lowerIsPosInf) || (lowerIsNegInf && !upperIsNegInf);
}

/** Whether `e` is ±∞ or ~∞, or has such an operand at any depth. */
function hasInfinity(e: Expression): boolean {
  if (e.isInfinity === true) return true;
  return isFunction(e) && e.ops.some(hasInfinity);
}

/**
 * Whether a step of the `Sum`/`Product` rules can be kept for a range with
 * infinitely many terms (see `infiniteRange()`).
 *
 * The rules are closed forms for a finite range `a..b`. With `b = +∞` they
 * put the infinite bound into the closed form, and the result is the limit
 * only when the arithmetic with ∞ can decide it. When the body has a free
 * symbol, that limit depends on the sign or the size of the symbol:
 * `Σ_{k≥1} (1 + x·k)` is +∞ for `x > 0` and −∞ for `x < 0`, but the closed
 * form folded to `+∞`; `Σ_{k≥1} k·x` gave `+∞·x`, which is wrong at `x = 0`.
 * So a step whose value has an infinity is kept only when the body has no
 * free symbol other than the index. A step with no value (`NaN`,
 * as from `∞ − ∞` or `0·∞`) is never kept: `evaluate()` keeps
 * such a sum as it is.
 */
export function keepInfiniteRangeStep(
  range: { body: Expression; index: string },
  step: RuleStep
): boolean {
  if (step.value.isNaN === true) return false;
  if (!hasInfinity(step.value)) return true;
  return range.body.unknowns.every((s) => s === range.index);
}

/**
 * `Sum(c, …)` over a range with infinitely many terms, for a body `c` that
 * does not depend on the index: 0 for the body 0, and ±∞ when the sign of
 * the body is known. Otherwise undefined: `Σ_{k≥1} y` is +∞ for `y > 0`,
 * −∞ for `y < 0` and 0 for `y = 0`, so the sum stays as it is (as it does
 * under `evaluate()`). Does not call `simplify()`: it runs inside a
 * simplification rule.
 */
function constantSumOverInfiniteRange(body: Expression): RuleStep | undefined {
  const ce = body.engine;
  // An impure body (a random draw, a call with effects) is not the same value
  // in each term, and reading its sign could evaluate it and run its effects.
  if (!isTransitivelyPure(body)) return undefined;
  if (body.isSame(0))
    return { value: ce.Zero, because: 'sum of zero', purpose: 'transform' };
  if (body.isPositive === true)
    return {
      value: ce.PositiveInfinity,
      because: 'divergent sum of a positive constant',
      purpose: 'transform',
    };
  if (body.isNegative === true)
    return {
      value: ce.NegativeInfinity,
      because: 'divergent sum of a negative constant',
      purpose: 'transform',
    };
  return undefined;
}

/**
 * Simplify a `Sum`. A range with infinitely many terms is read through
 * `infiniteRange()`: a body that does not depend on the index is handled by
 * `constantSumOverInfiniteRange()`, and the steps of the other rules are
 * checked by `keepInfiniteRangeStep()`. When no rule gives a step, the sum
 * gets the closed form that `evaluate()` gives, when there is one
 * (`bigOpClosedFormStep()`): a telescoping sum
 * `Σ_{k=2}^{n} (sin(k+1) − sin(k))` is `sin(n+1) − sin(2)`, a geometric
 * series in a free ratio `Σ_{k≥0} x^k` is `If(|x| < 1, 1/(1 − x))`, and
 * `Σ_{k≥1} 1/k²` is `π²/6`.
 */
export function simplifySum(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Sum')) return undefined;
  const range = infiniteRange(x);
  if (range && !range.body.symbols.includes(range.index))
    return constantSumOverInfiniteRange(range.body);
  const step = simplifySumRules(x);
  if (step !== undefined && (!range || keepInfiniteRangeStep(range, step)))
    return step;
  return bigOpClosedFormStep(x);
}

/**
 * Sum simplification rules extracted from simplify-rules.ts.
 * Handles 16 patterns for simplifying Sum expressions.
 */
function simplifySumRules(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Sum')) return undefined;
  // The rules below read only the first indexing clause, and the sums they
  // build keep only that clause. With more than one clause
  // (`Sum(i·j, Limits(i, 1, 3), Limits(j, 1, 2))`), the other indexes would
  // be read as free symbols and their clauses lost (that sum gave `6j`, not
  // 18), so the sum stays as it is.
  if (x.nops > 2) return undefined;

  const body = x.op1;
  const limits = x.op2;
  if (!body || !isFunction(limits, 'Limits')) return undefined;

  const index = sym(limits.op1);
  let lower = limits.op2;
  let upper = limits.op3;
  if (!index || !lower || !upper) return undefined;

  const ce = x.engine;

  // Index-dependence must be VALUE-BLIND. The index is bound by the `Sum`, so
  // it counts as a dependence whether or not a same-named global carries a
  // value: with `x := 5`, `Sum(x, [x,1,3])` is `6`, never `3·x` (which is what
  // `.unknowns` — it drops a value-bound symbol — would wrongly produce by
  // classifying the body `x` as index-independent). `.symbols` is the
  // syntactic occurrence set, so it always sees the bound index.
  const dependsOnIndex = (e: Expression): boolean => e.symbols.includes(index);

  // Simplify nested Sum/Product in the body first
  if (body.operator === 'Sum' || body.operator === 'Product') {
    const simplifiedBody = body.simplify();
    if (!simplifiedBody.isSame(body)) {
      // The new sum is built on the scope of `x`. The scope of a nested sum
      // in the body has the scope of `x` as its parent, and the index of `x`
      // is bound there. On a new scope, the nested sum would read the index
      // from the scope of `x`, which the new sum does not update: with
      // `g(0) = 0.5`, `Sum(Sum(k, Limits(k, g(0), j)), Limits(j, 1, 3))`
      // gave 18 (the last value of `j` for each term), not 10.
      const newSum = ce.function('Sum', [simplifiedBody, limits], {
        scope: x.localScope,
      });
      return { value: newSum, because: 'simplified nested sum/product' };
    }
  }

  // A `Nothing` bound is an absent bound, not a value. With no bounds
  // (`\sum_k f`, `Limits(k, Nothing, Nothing)`) the sum runs over
  // `k = 1..+∞`, so the rules below read the bounds 1 and +∞, as
  // `evaluate()` and `N()` do (`withDefaultBigOpBounds()` in
  // `library/utils.ts`). A sum the rules rebuild keeps the clause with no
  // bounds. With one bound only (`\sum_{k=1} f`) the sum has no value, so it
  // stays as it is.
  const noLower = sym(lower) === 'Nothing';
  const noUpper = sym(upper) === 'Nothing';
  if (noLower !== noUpper) return undefined;
  if (noLower && noUpper) {
    // A clause with no index and no bounds has no index to run over.
    if (index === 'Nothing') return undefined;
    lower = ce.One;
    upper = ce.PositiveInfinity;
  }

  // Handle numeric bounds edge cases
  if (isNumber(lower) && isNumber(upper)) {
    const lowerVal = lower.numericValue;
    const upperVal = upper.numericValue;
    if (
      typeof lowerVal === 'number' &&
      typeof upperVal === 'number' &&
      Number.isInteger(lowerVal) &&
      Number.isInteger(upperVal)
    ) {
      // Empty range: upper < lower → the identity for addition, `0`, or a
      // vector of `0` for a vector body (`emptyBigOpValue()`)
      if (upperVal < lowerVal) {
        return { value: emptyBigOpValue(x, 'Sum'), because: 'empty sum' };
      }
      // Single iteration: upper == lower → substitute and return body
      if (upperVal === lowerVal) {
        return {
          value: body.subs({ [index]: lower }).simplify(),
          because: 'single term sum',
        };
      }
    }
  }

  // A bound proved not to be an integer (`y: real`, `2.5`) is not put into
  // a closed form: `evaluate()` rounds it down (`boundIsNotInteger()`).
  if (boundIsNotInteger(lower) || boundIsNotInteger(upper)) return undefined;

  // For a symbolic upper bound `b`, the closed forms below are the generic
  // answer, as in Mathematica: they fire without a proof that `b ≥ a − 1`.
  // They equal the finite sum for `b ≥ a − 1`; below that they give the
  // continuation of the closed form, not the empty sum 0 (user decision
  // 2026-10-19). A numeric empty range is handled above.
  // If body doesn't depend on index: Sum(c, [n, a, b]) → (b - a + 1) * c
  if (!dependsOnIndex(body)) {
    const count = upper.sub(lower).add(ce.One).simplify();
    // Check for empty range with symbolic bounds
    if (isNumber(count) && count.numericValue !== undefined) {
      const countVal =
        typeof count.numericValue === 'number'
          ? count.numericValue
          : count.numericValue.re;
      if (countVal <= 0) {
        return { value: emptyBigOpValue(x, 'Sum'), because: 'empty sum' };
      }
    }
    return {
      value: count.mul(body.simplify()),
      because: 'sum of constant',
    };
  }

  // If body is just the index: Sum(n, [n, a, b]) → (b(b+1) - (a-1)a) / 2
  if (sym(body) === index) {
    // General formula: sum from a to b = sum from 1 to b - sum from 1 to (a-1)
    // = b(b+1)/2 - (a-1)a/2 = (b(b+1) - a(a-1)) / 2
    const a = lower;
    const b = upper;
    const result = b
      .mul(b.add(ce.One))
      .sub(a.mul(a.sub(ce.One)))
      .div(2);
    return { value: result.simplify(), because: 'triangular number' };
  }

  // If body is index squared: Sum(n^2, [n, 1, b]) → b(b+1)(2b+1)/6
  if (
    isFunction(body, 'Power') &&
    sym(body.op1) === index &&
    body.op2.isSame(2) &&
    lower.isSame(1)
  ) {
    // Sum of squares formula: b(b+1)(2b+1)/6
    // Note: Don't simplify() here as the expanded form is more expensive
    const b = upper;
    const result = b.mul(b.add(ce.One)).mul(b.mul(2).add(ce.One)).div(6);
    return { value: result, because: 'sum of squares' };
  }

  // If body is index cubed: Sum(n^3, [n, 1, b]) → [b(b+1)/2]^2
  if (
    isFunction(body, 'Power') &&
    sym(body.op1) === index &&
    body.op2.isSame(3) &&
    lower.isSame(1)
  ) {
    // Sum of cubes formula: [b(b+1)/2]^2 = b^2(b+1)^2/4
    const b = upper;
    const triangular = b.mul(b.add(ce.One)).div(2);
    return { value: triangular.pow(2), because: 'sum of cubes' };
  }

  // Note: Sum of fourth powers and fifth powers formulas are not included
  // because their closed-form expressions are more expensive than the Sum
  // expression itself (cost ratio > 1.2), so they don't pass the simplify
  // cost threshold. They can still be evaluated numerically.

  // Alternating unit series: Sum((-1)^n, [n, 0, b]) → (1 + (-1)^b) / 2
  if (
    isFunction(body, 'Power') &&
    body.op1.isSame(-1) &&
    sym(body.op2) === index &&
    lower.isSame(0)
  ) {
    const b = upper;
    // (1 + (-1)^b) / 2 = 1 if b even, 0 if b odd
    const result = ce.One.add(ce.number(-1).pow(b)).div(2);
    return { value: result, because: 'alternating unit series' };
  }

  // Alternating linear series: Sum((-1)^n * n, [n, 0, b]) → (-1)^b * floor((b+1)/2)
  if (isFunction(body, 'Multiply') && lower.isSame(0)) {
    // Check for (-1)^n * n pattern
    let hasAlternating = false;
    let hasIndex = false;
    for (const op of body.ops) {
      if (
        isFunction(op, 'Power') &&
        op.op1.isSame(-1) &&
        sym(op.op2) === index
      ) {
        hasAlternating = true;
      } else if (sym(op) === index) {
        hasIndex = true;
      }
    }
    if (hasAlternating && hasIndex && body.ops.length === 2) {
      const b = upper;
      // (-1)^b * floor((b+1)/2)
      const result = ce.function('Multiply', [
        ce.function('Power', [ce.number(-1), b]),
        ce.function('Floor', [
          ce.function('Divide', [
            ce.function('Add', [b, ce.One]),
            ce.number(2),
          ]),
        ]),
      ]);
      return { value: result, because: 'alternating linear series' };
    }
  }

  // Arithmetic progression: Sum(a + d*n, [n, 0, b]) → (b+1)*a + d*b*(b+1)/2
  // Detect pattern: Add with constant and index-linear term
  if (isFunction(body, 'Add')) {
    let constant: Expression | null = null;
    let coefficient: Expression | null = null;

    for (const term of body.ops) {
      if (!dependsOnIndex(term)) {
        // Constant term
        constant = constant ? constant.add(term) : term;
      } else if (sym(term) === index) {
        // Just the index variable (coefficient = 1)
        coefficient = coefficient ? coefficient.add(ce.One) : ce.One;
      } else if (
        isFunction(term, 'Multiply') &&
        term.ops.filter(dependsOnIndex).length === 1 &&
        term.ops.some((op) => sym(op) === index)
      ) {
        // c * n form - extract coefficient. The index is the only factor that
        // depends on the index: `n * 2^n` is not linear in `n`.
        const coef = term.ops.filter((op) => sym(op) !== index);
        const c = coef.length === 1 ? coef[0] : ce.function('Multiply', coef);
        coefficient = coefficient ? coefficient.add(c) : c;
      } else {
        // More complex term - can't simplify as arithmetic progression
        constant = null;
        coefficient = null;
        break;
      }
    }

    if (constant !== null && coefficient !== null) {
      // General arithmetic progression: Sum(a + d*n, [n, m, b])
      // = (b - m + 1) * (a + d*(m + b)/2)
      // = number of terms * average value
      const m = lower;
      const b = upper;

      if (lower.isSame(0)) {
        // Simpler case: Sum from n=0 to b of (a + d*n) = (b+1)*(a + d*b/2)
        const bPlus1 = ce.function('Add', [b, ce.One]);
        const inner = ce.function('Add', [
          constant,
          ce.function('Divide', [
            ce.function('Multiply', [coefficient, b]),
            ce.number(2),
          ]),
        ]);
        const result = ce.function('Multiply', [bPlus1, inner]);
        return { value: result, because: 'arithmetic progression' };
      } else {
        // General case: Sum from n=m to b of (a + d*n) = (b-m+1)*(a + d*(m+b)/2)
        const numTerms = ce.function('Add', [
          ce.function('Subtract', [b, m]),
          ce.One,
        ]);
        const avgIndex = ce.function('Divide', [
          ce.function('Add', [m, b]),
          ce.number(2),
        ]);
        const avgValue = ce.function('Add', [
          constant,
          ce.function('Multiply', [coefficient, avgIndex]),
        ]);
        const result = ce.function('Multiply', [numTerms, avgValue]);
        return { value: result, because: 'arithmetic progression' };
      }
    }
  }

  // Geometric series: Sum(r^n, [n, 0, b]) → (1 - r^(b+1)) / (1 - r)
  // Also handles: Sum(r^n, [n, 1, b]) → r * (1 - r^b) / (1 - r)
  // With an infinite upper bound, the term `r^(b+1)` of the closed forms is
  // the limit of `r^n`. For a free ratio (`x`) it stays `x^(+∞)`, which is
  // not a value, so the rule does not apply. The sum then gets the closed
  // form of `evaluate()` with its condition (`x/(1 − x)` when `|x| < 1`),
  // from `bigOpClosedFormStep()`. For a number ratio the limit has a value
  // (`(1/2)^(+∞)` is 0), and the rule applies. The rule also applies when
  // the limit is +∞ (`2^(+∞)`): the terms are positive and the sum is +∞.
  // Any other limit is not the value of the sum: `(−2)^(+∞)` is complex
  // infinity and `(−1)^(+∞)` is NaN, but the partial sums of `Σ (−2)^k` and
  // `Σ (−1)^k` are real and oscillate. The rule then does not apply, and the
  // sum stays unevaluated, as with `evaluate()`.
  //
  // The closed forms are built with `ce.function()`, not with the `.sub()`,
  // `.pow()` and `.div()` methods: the methods fold exact numbers to floats,
  // so the ratio `1/√2` gave `2.414…` instead of `1 + √2`.
  // With `b = +∞` the exponent is written +∞, not `+∞ + 1`, which the
  // canonical form does not fold, so that `r^(+∞)` gets its limit (0 for
  // `r = 1/√2`).
  const geometricTail = (r: Expression): Expression =>
    ce.function('Power', [
      r,
      upper.isInfinity === true && upper.isPositive === true
        ? ce.PositiveInfinity
        : ce.function('Add', [upper, ce.One]),
    ]);
  const tailHasNoValue = (r: Expression): boolean => {
    if (upper.isInfinity !== true) return false;
    const tail = geometricTail(r);
    if (isFunction(tail, 'Power') && tail.op2.isInfinity === true) return true;
    return (
      upper.isPositive === true &&
      tail.isFinite !== true &&
      !tail.isSame(ce.PositiveInfinity)
    );
  };
  if (
    isFunction(body, 'Power') &&
    sym(body.op2) === index &&
    !dependsOnIndex(body.op1) &&
    !tailHasNoValue(body.op1)
  ) {
    const r = body.op1;

    // Both closed forms below are cost-gate exempt (`purpose: 'transform'`):
    // resolving a Sum into a closed form is preferred whatever the two sides
    // score, and the closed form is routinely the larger of the two.
    if (lower.isSame(0) || lower.isSame(1)) {
      // Sum from n=0 to b of r^n = (1 - r^(b+1)) / (1 - r)
      // Sum from n=1 to b of r^n = (r - r^(b+1)) / (1 - r)
      // Note: The second form is more compact than r*(1-r^b)/(1-r)
      const first = lower.isSame(0) ? ce.One : r;
      const numerator = ce.function('Subtract', [first, geometricTail(r)]);
      const denominator = ce.function('Subtract', [ce.One, r]);
      return {
        value: ce.function('Divide', [numerator, denominator]),
        because: 'geometric series',
        purpose: 'transform',
      };
    }
  }

  // Sum of binomial coefficients: Sum(C(n,k), [k, 0, n]) → 2^n
  if (
    isFunction(body, 'Binomial') &&
    lower.isSame(0) &&
    sym(body.op2) === index
  ) {
    const n = body.op1;
    // Check if upper bound equals n (the first argument of Binomial)
    if (n && upper.isSame(n)) {
      const result = ce.function('Power', [ce.number(2), n]);
      return { value: result, because: 'sum of binomial coefficients' };
    }
  }

  // Alternating binomial sum: Sum((-1)^k * C(n,k), [k, 0, n]) → 0 (for n > 0)
  // Pattern: Multiply with (-1)^k and Binomial(n, k)
  if (isFunction(body, 'Multiply') && lower.isSame(0)) {
    let hasBinomial = false;
    let hasAlternating = false;
    let binomialN: Expression | null = null;

    for (const op of body.ops) {
      if (isFunction(op, 'Binomial') && sym(op.op2) === index) {
        hasBinomial = true;
        binomialN = op.op1 ?? null;
      } else if (
        isFunction(op, 'Power') &&
        op.op1.isSame(-1) &&
        sym(op.op2) === index
      ) {
        hasAlternating = true;
      }
    }

    if (
      hasBinomial &&
      hasAlternating &&
      binomialN &&
      upper.isSame(binomialN) &&
      // Only valid for n > 0 (at n = 0 the sum is 1, not 0). Fail closed:
      // require the bound to be *provably* positive; otherwise stay
      // symbolic rather than risk a wrong answer at n = 0.
      binomialN.isGreater(0) === true
    ) {
      return { value: ce.Zero, because: 'alternating binomial sum' };
    }

    // Weighted binomial sum: Sum(k * C(n,k), [k, 0, n]) → n * 2^(n-1)
    let hasIndex = false;
    binomialN = null;
    hasBinomial = false;

    for (const op of body.ops) {
      if (sym(op) === index) {
        hasIndex = true;
      } else if (isFunction(op, 'Binomial') && sym(op.op2) === index) {
        hasBinomial = true;
        binomialN = op.op1 ?? null;
      }
    }

    if (
      hasIndex &&
      hasBinomial &&
      binomialN &&
      upper.isSame(binomialN) &&
      body.ops.length === 2
    ) {
      // n * 2^(n-1)
      const n = binomialN;
      const result = ce.function('Multiply', [
        n,
        ce.function('Power', [ce.number(2), n.sub(ce.One)]),
      ]);
      return { value: result, because: 'weighted binomial sum' };
    }

    // Weighted squared binomial sum: Sum(k^2 * C(n,k), [k, 0, n]) → n(n+1) * 2^(n-2)
    let hasIndexSquared = false;
    binomialN = null;
    hasBinomial = false;

    for (const op of body.ops) {
      if (
        isFunction(op, 'Power') &&
        sym(op.op1) === index &&
        op.op2.isSame(2)
      ) {
        hasIndexSquared = true;
      } else if (isFunction(op, 'Binomial') && sym(op.op2) === index) {
        hasBinomial = true;
        binomialN = op.op1 ?? null;
      }
    }

    if (
      hasIndexSquared &&
      hasBinomial &&
      binomialN &&
      upper.isSame(binomialN) &&
      body.ops.length === 2
    ) {
      // n(n+1) * 2^(n-2)
      const n = binomialN;
      const result = ce.function('Multiply', [
        n,
        n.add(ce.One),
        ce.function('Power', [ce.number(2), n.sub(ce.number(2))]),
      ]);
      return { value: result, because: 'weighted squared binomial sum' };
    }

    // Weighted cubed binomial sum: Sum(k^3 * C(n,k), [k, 0, n]) → n²(n+3) * 2^(n-3)
    let hasIndexCubed = false;
    binomialN = null;
    hasBinomial = false;

    for (const op of body.ops) {
      if (
        isFunction(op, 'Power') &&
        sym(op.op1) === index &&
        op.op2.isSame(3)
      ) {
        hasIndexCubed = true;
      } else if (isFunction(op, 'Binomial') && sym(op.op2) === index) {
        hasBinomial = true;
        binomialN = op.op1 ?? null;
      }
    }

    if (
      hasIndexCubed &&
      hasBinomial &&
      binomialN &&
      upper.isSame(binomialN) &&
      body.ops.length === 2
    ) {
      // n²(n+3) * 2^(n-3)
      const n = binomialN;
      const result = ce.function('Multiply', [
        ce.function('Power', [n, ce.number(2)]),
        n.add(ce.number(3)),
        ce.function('Power', [ce.number(2), n.sub(ce.number(3))]),
      ]);
      return { value: result, because: 'weighted cubed binomial sum' };
    }

    // Alternating weighted binomial: Sum((-1)^k * k * C(n,k), [k, 0, n]) → 0 for n >= 2
    let hasAltTerm = false;
    let hasIndexTerm = false;
    binomialN = null;
    hasBinomial = false;

    for (const op of body.ops) {
      if (
        isFunction(op, 'Power') &&
        op.op1.isSame(-1) &&
        sym(op.op2) === index
      ) {
        hasAltTerm = true;
      } else if (sym(op) === index) {
        hasIndexTerm = true;
      } else if (isFunction(op, 'Binomial') && sym(op.op2) === index) {
        hasBinomial = true;
        binomialN = op.op1 ?? null;
      }
    }

    if (
      hasAltTerm &&
      hasIndexTerm &&
      hasBinomial &&
      binomialN &&
      upper.isSame(binomialN) &&
      body.ops.length === 3 &&
      // Only valid for n >= 2 (wrong at n = 0 and n = 1). Fail closed:
      // require the bound to be provably >= 2.
      binomialN.isGreaterEqual(2) === true
    ) {
      return { value: ce.Zero, because: 'alternating weighted binomial sum' };
    }
  }

  // Sum of binomial coefficient squares: Sum(C(n,k)^2, [k, 0, n]) → C(2n, n)
  if (
    isFunction(body, 'Power') &&
    body.op1.operator === 'Binomial' &&
    isFunction(body.op1) &&
    body.op2.isSame(2) &&
    lower.isSame(0)
  ) {
    const binomial = body.op1;
    const n = binomial.op1;
    const k = binomial.op2;
    if (n && sym(k) === index && upper.isSame(n)) {
      // C(2n, n)
      const result = ce.function('Binomial', [
        ce.function('Multiply', [ce.number(2), n]),
        n,
      ]);
      return { value: result, because: 'sum of binomial squares' };
    }
  }

  // Sum of k*(k+1): Sum(k*(k+1), [k, 1, n]) → n(n+1)(n+2)/3
  if (
    isFunction(body, 'Multiply') &&
    body.ops.length === 2 &&
    lower.isSame(1)
  ) {
    const [op1, op2] = body.ops;
    // Check for k * (k+1) pattern
    const isKTimesKPlus1 =
      (sym(op1) === index &&
        op2.operator === 'Add' &&
        isFunction(op2) &&
        op2.ops.length === 2 &&
        op2.ops.some((o) => sym(o) === index) &&
        op2.ops.some((o) => o.isSame(1))) ||
      (sym(op2) === index &&
        op1.operator === 'Add' &&
        isFunction(op1) &&
        op1.ops.length === 2 &&
        op1.ops.some((o) => sym(o) === index) &&
        op1.ops.some((o) => o.isSame(1)));

    if (isKTimesKPlus1) {
      // n(n+1)(n+2)/3
      const n = upper;
      const result = ce.function('Divide', [
        ce.function('Multiply', [
          n,
          ce.function('Add', [n, ce.One]),
          ce.function('Add', [n, ce.number(2)]),
        ]),
        ce.number(3),
      ]);
      return { value: result, because: 'sum of k*(k+1)' };
    }
  }

  // Partial fractions / telescoping: Sum(1/(k·(k+1)), [k, 1, n]) → n/(n+1)
  // and Sum(1/(k·(k−1)), [k, 2, n]) → (n−1)/n. The body is compared with
  // the pattern as a rational function of the index
  // (`matchesRationalPattern`), so `1/(k² + k)` and `1/k − 1/(k+1)` are
  // recognized too, and a body with a pole or a `0/0` factor in the domain
  // stays symbolic. An infinite upper bound gives the limit, 1, directly:
  // substituting `n = +∞` into the finite form gives `∞/∞`. A float literal
  // in the body gives a float.
  if (lower.isSame(1) || lower.isSame(2)) {
    const a = lower.re;
    const pattern =
      a === 1
        ? ce.box([
            'Divide',
            1,
            ['Multiply', ce.symbol(index), ['Add', ce.symbol(index), 1]],
          ])
        : ce.box([
            'Divide',
            1,
            ['Multiply', ce.symbol(index), ['Add', ce.symbol(index), -1]],
          ]);
    if (matchesRationalPattern(body, pattern, index, a)) {
      const n = upper;
      const infinite = n.isInfinity === true && n.isPositive === true;
      const exact = infinite
        ? ce.One
        : a === 1
          ? n.div(n.add(ce.One))
          : n.sub(ce.One).div(n);
      const value = hasInexactLiteral(body) ? asFloat(exact.N()) : exact;
      return {
        value,
        because:
          a === 1
            ? 'partial fractions (telescoping)'
            : 'partial fractions (telescoping k*(k-1))',
      };
    }
  }

  // Factor out constants: Sum(c * f(n), [n, a, b]) → c * Sum(f(n), [n, a, b])
  if (isFunction(body, 'Multiply')) {
    const constantFactors: Expression[] = [];
    const indexFactors: Expression[] = [];

    for (const factor of body.ops) {
      if (dependsOnIndex(factor)) {
        indexFactors.push(factor);
      } else {
        constantFactors.push(factor);
      }
    }

    // Only factor out if there are both constant and index-dependent factors
    if (constantFactors.length > 0 && indexFactors.length > 0) {
      const constant =
        constantFactors.length === 1
          ? constantFactors[0]
          : ce.function('Multiply', constantFactors);
      // Over an infinite range the remaining sum can be ±∞, and `c·∞` is ±∞
      // only for a constant `c` of known sign: `Σ_{k≥1} k·x` became `x·∞`,
      // which is wrong at `x = 0`. So a constant of unknown sign is not
      // factored out of such a sum.
      const infinite = upper.isInfinity === true || lower.isInfinity === true;
      if (
        infinite &&
        constant.isPositive !== true &&
        constant.isNegative !== true
      )
        return undefined;
      const indexPart =
        indexFactors.length === 1
          ? indexFactors[0]
          : ce.function('Multiply', indexFactors);
      // On the scope of `x`, for the reason given at the nested-sum rule
      // above: a nested sum in `indexPart` reads the index from that scope.
      const newSum = ce.function('Sum', [indexPart, limits], {
        scope: x.localScope,
      });
      return {
        value: constant.mul(newSum),
        because: 'factor out constant from sum',
      };
    }
  }

  return undefined;
}
