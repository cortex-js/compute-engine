import type { Expression, RuleStep } from '../global-types.js';
import { isFunction, isNumber } from '../boxed-expression/type-guards.js';
import { infinitePoint } from '../boxed-expression/infinite-point.js';
import { isCollectionShaped } from '../collection-utils.js';

/**
 * True when `x` is a number literal at a non-finite point — `NaN` or one of
 * the three infinities. The infinity test goes through `infinitePoint`,
 * which asks the numeric value: a finite bignum beyond the double range
 * projects `re` to `Infinity`, and it is finite.
 */
function isNonFiniteLiteral(x: Expression): boolean {
  return isNumber(x) && (x.isNaN === true || infinitePoint(x) !== undefined);
}

/**
 * True when `x` is a number literal that `Binomial`'s evaluate handler
 * answers `NaN` for whatever the other operand is: the `NaN` literal (which
 * propagates). The three infinities are NOT in this set — `C(±∞, 0)` and
 * `C(~oo, 0)` are `1`, the value the `C(n, 0) → 1` rewrite gives.
 */
function isIndeterminateLiteral(x: Expression): boolean {
  return isNumber(x) && x.isNaN === true;
}

/**
 * Extracts base + integer offset from an expression.
 * - Symbol `n` → { base: n, offset: 0 }
 * - Add(n, 3) → { base: n, offset: 3 }
 * - Add(n, -2) → { base: n, offset: -2 }
 * - Multiply(2, x) → { base: Multiply(2, x), offset: 0 }
 * - Number → null (pure numeric, no symbolic base)
 */
export function baseOffset(
  expr: Expression
): { base: Expression; offset: number } | null {
  if (isNumber(expr)) return null;

  if (isFunction(expr, 'Add') && expr.nops === 2) {
    const [op1, op2] = [expr.op1, expr.op2];
    if (isNumber(op2) && Number.isInteger(op2.re) && !isNumber(op1))
      return { base: op1, offset: op2.re };
    if (isNumber(op1) && Number.isInteger(op1.re) && !isNumber(op2))
      return { base: op2, offset: op1.re };
  }

  return { base: expr, offset: 0 };
}

/**
 * Simplification rules for Binomial and Choose expressions.
 *
 * Patterns:
 * - C(n, 0) → 1
 * - C(n, 1) → n
 * - C(n, n) → 1
 * - C(n, n-1) → n
 *
 * The two rules that fold to the CONSTANT 1 are guarded against a non-finite
 * first operand, because they are pattern rewrites that never look at a
 * value: without the guard `Binomial(∞, ∞).simplify()` answered `1` where
 * `evaluate()` answers `NaN` (`C(10⁶, 10⁶+d)` is 0 or unbounded depending on
 * `d`, so the diagonal has no limit), and `Binomial(NaN, 0).simplify()`
 * answered `1` where `NaN` must propagate. The two rewrites that return an
 * OPERAND rather than a constant (`C(n, 1) → n`, `C(n, n−1) → n`) need no
 * guard: they agree with `evaluate()` at every point, `NaN` included.
 *
 * The two constant rules are not applied to a list `n` either: `C([4, 5], 0)`
 * is `[1, 1]`.
 */
export function simplifyBinomial(x: Expression): RuleStep | undefined {
  if (x.operator !== 'Binomial' && x.operator !== 'Choose') return undefined;
  if (!isFunction(x)) return undefined;

  const n = x.op1;
  const k = x.op2;
  if (!n || !k) return undefined;

  const ce = x.engine;

  // C(n, 0) → 1. Holds at the three named infinities too (C(±∞, 0) and
  // C(~oo, 0) are 1), so only the point whose value is NaN whatever the
  // second operand (the NaN literal) is excluded.
  if (k.isSame(0) && !isIndeterminateLiteral(n) && !isCollectionShaped(n))
    return { value: ce.One, because: 'C(n,0) -> 1' };

  // C(n, 1) → n
  if (k.isSame(1)) return { value: n, because: 'C(n,1) -> n' };

  // C(n, n) → 1. The diagonal has no limit at any infinite point, so every
  // non-finite literal is excluded here. A symbolic n still simplifies.
  if (k.isSame(n) && !isNonFiniteLiteral(n) && !isCollectionShaped(n))
    return { value: ce.One, because: 'C(n,n) -> 1' };

  // C(n, n-1) → n (structural check via baseOffset)
  const nBO = baseOffset(n);
  const kBO = baseOffset(k);
  if (nBO && kBO && nBO.base.isSame(kBO.base) && nBO.offset - kBO.offset === 1)
    return { value: n, because: 'C(n,n-1) -> n' };

  return undefined;
}

/**
 * Double-factorial reductions to ordinary factorials, for integer-typed
 * arguments of the canonical forms `2n` and `2n+1`:
 *
 * - `Factorial2(2n)   → 2^n · n!`             (n a nonnegative integer)
 * - `Factorial2(2n+1) → (2n+1)! / (2^n · n!)` (n a nonnegative integer)
 *
 * Both are exact closed forms (verified numerically for n = 1..5). The
 * rewrites make the expression structurally larger, so they are tagged
 * `purpose: 'transform'` to bypass the simplification cost gate.
 */
export function simplifyFactorial2(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Factorial2')) return undefined;

  const arg = x.op1;
  if (!arg) return undefined;

  // Leave numeric literals to the `Factorial2` evaluate handler.
  if (isNumber(arg)) return undefined;

  const ce = x.engine;

  // Odd case: (2n+1)!! → (2n+1)! / (2^n · n!)
  // The argument is `Add(2n, 1)`; recover `n` as (arg - 1) / 2.
  // The identity holds only for n ≥ 0, so n must be proven non-negative: a
  // negative odd argument has a finite rational value (`(-1)!! = 1`,
  // `(-3)!! = -1`), while the right side is `~oo/~oo` there, since `n!` and
  // `(2n+1)!` are poles at a negative integer.
  const bo = baseOffset(arg);
  if (bo && bo.offset === 1) {
    const n = bo.base.div(2);
    if (n.isInteger === true && n.isNonNegative === true) {
      const denom = ce._fn('Multiply', [
        ce._fn('Power', [ce.number(2), n]),
        ce._fn('Factorial', [n]),
      ]);
      return {
        value: ce._fn('Divide', [ce._fn('Factorial', [arg]), denom]),
        because: '(2n+1)!! -> (2n+1)! / (2^n n!)',
        purpose: 'transform',
      };
    }
  }

  // Even case: (2n)!! → 2^n · n!
  // The argument is `2n`; recover `n` as arg / 2. The identity also holds
  // for a negative integer n: both sides are the pole `~oo`.
  const n = arg.div(2);
  if (n.isInteger === true && n.isNonNegative !== false) {
    return {
      value: ce._fn('Multiply', [
        ce._fn('Power', [ce.number(2), n]),
        ce._fn('Factorial', [n]),
      ]),
      because: '(2n)!! -> 2^n n!',
      purpose: 'transform',
    };
  }

  return undefined;
}

/**
 * Extracts factorial information from a term in an Add expression.
 * Handles: Factorial(n), Negate(Factorial(n)), Multiply(c, Factorial(n))
 */
function extractFactorialTerm(
  term: Expression
): { coeff: number; factArg: Expression } | null {
  // Direct: Factorial(n)
  if (isFunction(term, 'Factorial')) return { coeff: 1, factArg: term.op1 };

  // Negate(Factorial(n))
  if (
    isFunction(term, 'Negate') &&
    term.op1.operator === 'Factorial' &&
    isFunction(term.op1)
  )
    return { coeff: -1, factArg: term.op1.op1 };

  // Multiply with integer coefficient and Factorial
  if (isFunction(term, 'Multiply')) {
    const ops = term.ops;
    let factIdx = -1;
    for (let i = 0; i < ops.length; i++) {
      if (isFunction(ops[i], 'Factorial')) {
        if (factIdx >= 0) return null; // Multiple factorials
        factIdx = i;
      }
    }
    if (factIdx < 0) return null;

    const factOp = ops[factIdx];
    if (!isFunction(factOp)) return null;
    const factArg = factOp.op1;
    const others = ops.filter((_, i) => i !== factIdx);

    if (
      others.length === 1 &&
      isNumber(others[0]) &&
      Number.isInteger(others[0].re)
    )
      return { coeff: others[0].re, factArg };

    return null;
  }

  return null;
}

/**
 * Simplification for Add expressions containing factorial terms.
 * Factors out the common (smallest) factorial for symbolic expressions.
 *
 * Examples:
 * - n! - (n-1)! → (n-1)! * (n - 1)
 * - (n+1)! - n! → n! * n
 * - (n+1)! + n! → n! * (n + 2)
 */
export function simplifyFactorialAdd(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Add')) return undefined;

  const ops = x.ops;
  if (ops.length < 2) return undefined;

  // Extract factorial info from each operand
  const factTerms: Array<{
    coeff: number;
    factArg: Expression;
    index: number;
  }> = [];

  for (let i = 0; i < ops.length; i++) {
    const info = extractFactorialTerm(ops[i]);
    if (info) factTerms.push({ ...info, index: i });
  }

  // Need at least 2 factorial terms
  if (factTerms.length < 2) return undefined;

  const ce = x.engine;

  // Get base+offset for each factorial argument
  const bos = factTerms.map((f) => ({ ...f, bo: baseOffset(f.factArg) }));
  const validBOs = bos.filter((b) => b.bo !== null);

  if (validBOs.length < 2) return undefined;

  // Check if all share the same symbolic base
  const refBase = validBOs[0].bo!.base;
  if (!validBOs.every((b) => b.bo!.base.isSame(refBase))) return undefined;

  // Find the minimum offset (smallest factorial)
  let minOffset = Infinity;
  for (const b of validBOs) {
    if (b.bo!.offset < minOffset) minOffset = b.bo!.offset;
  }

  // Find the argument expression for the minimum factorial
  const minFactArg = validBOs.find((v) => v.bo!.offset === minOffset)!.factArg;

  // Build the inner terms: for each factorial, compute the partial product
  const innerTerms: Expression[] = [];

  for (const b of validBOs) {
    const d = b.bo!.offset - minOffset;

    if (d === 0) {
      // This term IS the minimum factorial
      innerTerms.push(ce.number(b.coeff));
    } else if (d > 0 && d <= 8) {
      // Build product (minArg+1)(minArg+2)...(minArg+d)
      let product: Expression = minFactArg.add(ce.One);
      for (let i = 2; i <= d; i++) {
        product = product.mul(minFactArg.add(ce.number(i)));
      }
      if (b.coeff === 1) {
        innerTerms.push(product);
      } else if (b.coeff === -1) {
        innerTerms.push(product.neg());
      } else {
        innerTerms.push(ce.number(b.coeff).mul(product));
      }
    } else {
      // Difference too large or negative (shouldn't happen since we found min)
      return undefined;
    }
  }

  // Sum the inner terms
  const innerSum =
    innerTerms.length === 1 ? innerTerms[0] : ce.function('Add', innerTerms);

  // Result: Factorial(minFactArg) * innerSum
  // Use _fn to avoid canonicalization that might re-distribute the product
  const factorialExpr = ce._fn('Factorial', [minFactArg]);
  const factored = ce._fn('Multiply', [factorialExpr, innerSum]);

  // Include any non-factorial terms from the original Add
  const factIndices = new Set(factTerms.map((f) => f.index));
  const nonFactTerms = ops.filter((_, i) => !factIndices.has(i));

  // Cost-gate exempt (structurally preferred factoring): the
  // `purpose: 'transform'` tag replaces the former `factor common factorial`
  // label match in simplify.ts.
  if (nonFactTerms.length > 0)
    return {
      value: ce._fn('Add', [factored, ...nonFactTerms]),
      because: 'factor common factorial',
      purpose: 'transform',
    };

  return {
    value: factored,
    because: 'factor common factorial',
    purpose: 'transform',
  };
}
