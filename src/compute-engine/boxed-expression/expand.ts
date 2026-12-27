import type {
  IComputeEngine as ComputeEngine,
  Expression,
  FunctionInterface,
} from '../global-types.js';

import { isRelationalOperator } from '../latex-syntax/utils.js';
import { checkDeadline } from '../../common/interruptible.js';
import { isContinuationOperand, isFunction, isNumber } from './type-guards.js';
import { isSpreadArithmetic } from './spread-argument.js';

import { asSmallInteger } from './numerics.js';
import { mul, expandProducts, negateTerm } from './arithmetic-mul-div.js';
import { isInvalidNonCanonical } from './error-value.js';
import { add, canonicalAdd } from './arithmetic-add.js';
import {
  mayBeMatrixValued,
  matrixProductFactors,
  mayBeTensorProductOperand,
  typeMayHoldNumber,
} from './matrix-operand.js';
import { holdsKindValue, residueFoldOrKeep } from './residue-class.js';
import { isMergeable } from './effects-of.js';
import {
  isConstantThatMayBeZero,
  mayHoldNonFiniteConstant,
} from './maybe-zero.js';
import { isLibraryOperator, libraryFn } from '../library-shadowing.js';
import { isListValued } from '../collection-utils.js';

const binomials = [
  [1],
  [1, 1],
  [1, 2, 1],
  [1, 3, 3, 1],
  [1, 4, 6, 4, 1],
  [1, 5, 10, 10, 5, 1],
  [1, 6, 15, 20, 15, 6, 1],
  [1, 7, 21, 35, 35, 21, 7, 1],
  [1, 8, 28, 56, 70, 56, 28, 8, 1],
];

export function choose(n: number, k: number): number {
  while (n >= binomials.length) {
    const s = binomials.length;
    const nextRow = [1];
    const prev = binomials[s - 1];
    for (let i = 1; i < s; i++) nextRow[i] = prev[i - 1] + prev[i];

    nextRow[s] = 1;
    binomials.push(nextRow);
  }
  return binomials[n][k];
}

function multinomialCoefficient(k: number[]): bigint {
  let n = k.reduce((acc, v) => acc + v, 0);
  let prod = BigInt(1);
  for (let i = 0; i < k.length; i += 1) {
    // Every division in this binomial recurrence is exact. A machine-number
    // Pascal table rounds large coefficients before symbolic cancellation.
    const m = Math.min(k[i], n - k[i]);
    let binomial = BigInt(1);
    for (let j = 1; j <= m; j++)
      binomial = (binomial * BigInt(n - m + j)) / BigInt(j);
    prod *= binomial;
    n -= k[i];
  }
  return prod;
}

// Return all the combinations of n non-negative integers that sum to exp.
function* powers(n: number, exp: number): Generator<number[]> {
  if (n === 1) {
    yield [exp];
    return;
  }

  for (let i = 0; i <= exp; i += 1)
    for (const p of powers(n - 1, exp - i)) yield [i, ...p];
}

/**
 * Is `x` a float literal, such as `1.0` or `2.0`? A power with a float
 * exponent is not expanded as an integer power: the expansion would drop the
 * float (`x^{1.0}` would become `x`, `x^{0.0}` the exact `1`, and
 * `(a+b)^{2.0}` would have exact coefficients). A float operand makes a
 * numeric result a float.
 */
function isFloatLiteral(x: Expression): boolean {
  return isNumber(x) && !x.isExact;
}

/**
 * Can the term `x` of a sum be a matrix with two axes? This is the case for
 * a `Matrix` literal, an operand whose type admits a matrix
 * (`typeMayHoldMatrix()`: `matrix`, `tensor<number>`, `any`, ...), and a
 * product, a power or a negation of such an operand. A vector or a list of
 * numbers is not (its product is element-wise, so it commutes), nor is a
 * number or an operand of unknown type.
 */
function mayBeMatrixTerm(x: Expression): boolean {
  if (mayBeMatrixValued(x)) return true;
  if (isFunction(x, 'Negate')) return mayBeMatrixTerm(x.op1);
  if (isFunction(x, 'Multiply')) return x.ops.some(mayBeMatrixTerm);
  if (isFunction(x, 'Power')) return mayBeMatrixTerm(x.op1);
  return false;
}

/**
 * The most terms that the ordered expansion of a power of a sum of matrices
 * produces (the sum has `n` terms, the power `k`: `n^k` terms before the like
 * terms are combined). A power with more terms is left as it is: the
 * expansion of `(A + B)^8` has 256 terms, that of `(A + B + C)^8` 6561.
 */
const MAX_ORDERED_EXPANSION_TERMS = 1024;

/**
 * The most terms that the multinomial expansion of a power of a sum
 * produces. A power with more terms is left as it is: each term computes a
 * coefficient of up to `n` digits in `O(n)` big-integer steps, so
 * `(x^65536 + 1)^65536` (65537 terms of about 20,000 digits) did not return,
 * from `expand()` or from a `simplify()` that tries it. The bound admits
 * `(x + y + z + w)^32` (6545 terms).
 */
const MAX_MULTINOMIAL_EXPANSION_TERMS = 8192;

/**
 * The most terms times the exponent in the multinomial expansion of a power
 * of a sum. A power with more is left as it is. The coefficients of a
 * binomial grow with the exponent, so its expansion costs more per term than
 * that of a sum of more terms: `(x + 1)^4095` (bound reached) takes about
 * 1.5 s, `(x + 1)^8191` about 10 s, `(x + y + z + w)^32` (6545 terms) about
 * 1 s.
 */
const MAX_MULTINOMIAL_EXPANSION_WORK = 4096 * 4096;

/**
 * The number of terms of the multinomial expansion of the power `exp` of a
 * sum of `m` terms, `C(exp + m − 1, m − 1)`, or `Infinity` once it exceeds
 * {@link MAX_MULTINOMIAL_EXPANSION_TERMS}.
 */
function multinomialTermCount(m: number, exp: number): number {
  const k = Math.min(m - 1, exp);
  let count = 1;
  for (let i = 1; i <= k; i += 1) {
    count = (count * (exp + m - 1 - k + i)) / i;
    if (count > MAX_MULTINOMIAL_EXPANSION_TERMS) return Infinity;
  }
  return count;
}

/**
 * Expand the power `exp` (an integer, at least 2) of a product or a quotient:
 * the power is distributed over the factors, `(a·b)^n -> a^n·b^n`, then the
 * product of the powers is expanded. The power is distributed for an integer
 * exponent only: `√(a·b)` is not `√a·√b` when `a` and `b` are negative.
 *
 * The power of a product with two factors that may be collections is not
 * expanded: two matrices do not commute (`(p·q)^2` is `p·q·p·q`, not
 * `p^2·q^2`), and the product of a matrix and a vector is a vector, whose
 * power is element-wise. A scalar factor commutes with every other factor.
 * Nor is the power of a quotient by a denominator that may be a collection: a
 * division by a matrix is element-wise, and the power of a matrix is not.
 */
function expandPowerOfProduct(
  base: Expression & FunctionInterface,
  exp: number
): Expression | null {
  if (!base.isValid) return null;
  const isQuotient = base.operator === 'Divide';
  if (
    isQuotient
      ? mayBeTensorProductOperand(base.ops[1])
      : matrixProductFactors(base.ops).length > 1
  )
    return null;
  const powers: Expression[] = [];
  for (const [i, x] of base.ops.entries()) {
    // As in `expandFunction()`, the denominator of a quotient is not expanded.
    const power = isQuotient && i === 1 ? null : expandPower(x, exp, true);
    // `pow()` distributes the power of a quotient without a test for a matrix,
    // so it is not called for a nested product or quotient that was refused.
    if (
      power === null &&
      mayBeTensorProductOperand(x) &&
      ['Multiply', 'Divide', 'Negate', 'Power'].includes(x.operator)
    )
      return null;
    powers.push(power ?? x.pow(exp));
  }
  return expandFunction(base.engine, base.operator, powers);
}

/**
 * Has `x` a direct `ContinuationPlaceholder` operand (`2 · 4 · … · 2n`)? Such
 * a sum or product is a notational object: an expansion would fold the samples
 * across the ellipsis. A sum or a product with a spread argument
 * (`Add(...xs)`) is not expanded either: its operands are not known.
 */
function isNotational(x: Expression): boolean {
  return (
    isFunction(x) &&
    (x.ops.some((op) => isContinuationOperand(op)) || isSpreadArithmetic(x))
  );
}

/** Use the multinomial theorem (https://en.wikipedia.org/wiki/Multinomial_theorem) to expand the expression.
 * The expression must be a power of a sum of terms.
 * The power must be a positive integer.
 * - expr = '(a + b)^2'
 *     ->  'a^2 + 2ab + b^2'
 * - expr = '(a + b)^3'
 *    -> 'a^3 + 3a^2b + 3ab^2 + b^3'
 */

function expandPower(
  base: Expression,
  exp: number,
  powersOfProducts: boolean
): Expression | null {
  const ce = base.engine;
  if (exp < 0) {
    // The negative power of a matrix is its inverse, not the element-wise
    // quotient that `inv()` makes: `(p·q)^(-1)` is not `1/(p·q)`.
    if (mayBeMatrixValued(base)) return null;
    const expr = expandPower(base, -exp, powersOfProducts);
    return expr ? expr.inv() : null;
  }
  // A base that holds a constant symbol whose value may be zero keeps the
  // power (`isConstantThatMayBeZero()`): with `z` a constant of value 0,
  // `(1/z)^0` is `(~∞)^0`, which is `NaN`, not `1`.
  // The power of a list is a list: `[1, 2]^0` is `[1, 1]`, not `1`.
  if (exp === 0)
    return isConstantThatMayBeZero(base) || isListValued(base) ? null : ce.One;
  if (exp === 1) return expand(base, powersOfProducts);
  // A sum or a product with an ellipsis is notational (see `expand()`)
  if (isNotational(base)) return null;
  if (isFunction(base, 'Negate')) {
    if (Number.isInteger(exp)) {
      const sign = exp % 2 === 0 ? 1 : -1;
      const result = expandPower(base.op1, exp, powersOfProducts);
      if (result === null) return null;
      return sign > 0 ? result : result.neg();
    }
  }

  // Subtract is non-canonical, so we don't expect to see it here.
  console.assert(base.operator !== 'Subtract');

  if (powersOfProducts) {
    if (isFunction(base, 'Multiply') || isFunction(base, 'Divide'))
      return expandPowerOfProduct(base, exp);

    // A power of a power, as in the factors of `(x(y(n + 1))^2)^3`
    if (isFunction(base, 'Power') && !isFloatLiteral(base.op2)) {
      const inner = asSmallInteger(base.op2);
      // A product of exponents that is not a safe integer would be rounded.
      if (inner !== null && inner >= 2 && Number.isSafeInteger(inner * exp))
        return expandPower(base.op1, inner * exp, true);
    }
  }

  // Any other base is expanded only if it is a sum.
  if (!isFunction(base, 'Add')) return null;

  // The expansion has several copies of each term of the sum. A term that
  // draws (`r(t)`, with `r` a function with the `random` effect, see
  // `isMergeable()`) is one value, and its copies would be independent
  // values: `(r(t) + 1)^2` is not `r(t)^2 + 2r(t) + 1`. Such a power is
  // not expanded.
  if (!isMergeable(base)) return null;

  // Terms that may be matrices do not commute: the product of two matrices
  // is the matrix product. The multinomial theorem below assumes that they
  // do (`(p + q)^2` is not `p^2 + 2p·q + q^2`), so the power is expanded as
  // a product of `exp` copies of the sum, in order: `(p + q)^2` is
  // `p^2 + p·q + q·p + q^2`. Vectors and lists of numbers are not matrices:
  // their product is element-wise and commutes.
  //
  // A sum in which a term may be a matrix and another may be a number
  // (`A + x`, `A + B` with `B: any`) is not expanded: the sum of a matrix and
  // a number adds the number to every entry, so `(A + x)^2` is not
  // `A^2 + 2xA + x^2`. Every term must be a matrix by its type. A power with
  // more than `MAX_ORDERED_EXPANSION_TERMS` terms is not expanded either.
  const matrixTerms = base.ops.filter(mayBeMatrixTerm).length;
  if (matrixTerms >= 1) {
    if (
      matrixTerms < 2 ||
      !base.ops.every((t) => mayBeMatrixTerm(t) && !typeMayHoldNumber(t))
    )
      return null;
    if (base.ops.length ** exp > MAX_ORDERED_EXPANSION_TERMS) return null;
    const deadline = ce._deadline;
    let result: Expression = base;
    for (let i = 1; i < exp; i += 1) {
      checkDeadline(deadline);
      result = expandProducts(ce, [result, base]) ?? result;
    }
    return result;
  }

  // Apply the multinomial theorem
  // https://en.wikipedia.org/wiki/Multinomial_theorem
  // (a + b + c)^n = sum_{k1 + k2 + ... + km = n} (n choose k1, k2, ..., km) a^k1 b^k2 ... c^km
  // where the sum is over all non-negative integers k1, k2, ..., km such that k1 + k2 + ... + km = n
  // and (n choose k1, k2, ..., km) = n! / (k1! k2! ... km!)
  // For example, (a + b)^3 = (a + b)^2 (a + b) = (a^2 + 2ab + b^2) (a + b) = a^3 + 3a^2b + 3ab^2 + b^3
  // The multinomial theorem is a generalization of the binomial theorem.
  // For example, (a + b)^2 = a^2 + 2ab + b^2
  // (a + b + c)^2 = (a + b + c) (a + b + c) = a^2 + b^2 + c^2 + 2ab + 2ac + 2bc
  // (a + b + c)^3 = (a + b + c) (a + b + c) (a + b + c) = a^3 + b^3 + c^3 + 3a^2b + 3a^2c + 3b^2a + 3b^2c + 3c^2a + 3c^2b + 6abc

  const terms = base.ops;
  const termCount = multinomialTermCount(terms.length, exp);
  if (
    termCount > MAX_MULTINOMIAL_EXPANSION_TERMS ||
    termCount * exp > MAX_MULTINOMIAL_EXPANSION_WORK
  )
    return null;
  const it = powers(terms.length, exp);

  const result: Expression[] = [];
  const deadline = ce._deadline;
  let count = 0;
  for (const val of it) {
    // The loop makes at most `MAX_MULTINOMIAL_EXPANSION_TERMS` terms, but the
    // big-integer coefficients of a binomial with a high exponent make it
    // slow. Checkpoint the engine deadline
    // (stride-amortized) so that the expansion honors the `withTimeLimit`
    // span (e.g. the compiler's symbolic-antiderivative attempt).
    if ((++count & 0xff) === 0) checkDeadline(deadline);
    const product = [ce.number(multinomialCoefficient(val))];
    for (let i = 0; i < val.length; i += 1) {
      if (val[i] !== 0) {
        if (val[i] === 1) product.push(terms[i]);
        else product.push(terms[i].pow(val[i]));
      }
    }
    result.push(mul(...product));
  }
  return add(...result);
}

/**
 * Are `factors` the factors of a product of 0 and a constant expression that
 * is infinite (`0·sec(π/2)`, `0·x·ln(0)`)? The value of such a product is
 * `NaN`, and the fold of an expansion gives 0.
 *
 * Only a numeric evaluation tells `0·sec(π/2)` from `0·tan(1)`, which is 0 and
 * must not stop the expansion of the expression that holds it. It runs only
 * for a product with a factor 0 and a constant that is not known to be finite.
 * A factor that draws or can have another effect is not evaluated, and does
 * not keep the product (`0·f(2)`, with `f` not declared).
 */
function isZeroTimesNonFinite(factors: ReadonlyArray<Expression>): boolean {
  const zero = factors.find((x) => isNumber(x) && x.isSame(0));
  if (zero === undefined) return false;
  const constants = factors.filter(
    (x) => mayHoldNonFiniteConstant(x) && x.isPure
  );
  if (constants.length === 0) return false;
  const product = libraryFn(zero.engine, 'Multiply', [zero, ...constants]);
  return product.N().isNaN === true;
}

/**
 * Does a sum, a product, a quotient or a power that an expansion of `x` opens
 * hold a product for which `isZeroTimesNonFinite()` is true?
 */
function holdsZeroTimesNonFinite(
  x: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (!isFunction(x) || !isLibraryOperator(x) || seen.has(x)) return false;
  seen.add(x);
  switch (x.operator) {
    case 'Multiply':
      if (isZeroTimesNonFinite(x.ops)) return true;
      break;
    case 'Add':
    case 'Negate':
    case 'Divide':
    case 'Power':
      break;
    default:
      return false;
  }
  return x.ops.some((op) => holdsZeroTimesNonFinite(op, seen));
}

/** Attempt to transform the expression (h, ops) into a sum. See `expand()` for
 * `powersOfProducts`. */
export function expandFunction(
  ce: ComputeEngine,
  h: string,
  ops: ReadonlyArray<Expression>,
  powersOfProducts = true
): Expression | null {
  // See `expand()`: an expression with a residue class is not expanded.
  if (ops.some(holdsKindValue)) return null;
  // A product, a quotient or a power that holds `0·sec(π/2)` is not expanded:
  // the distribution would fold that product to 0.
  if (
    (h === 'Multiply' && isZeroTimesNonFinite(ops)) ||
    ((h === 'Multiply' || h === 'Divide' || h === 'Power') &&
      ops.some((x) => holdsZeroTimesNonFinite(x)))
  )
    return null;
  let result: Expression | null = null;

  //
  // Divide
  //
  if (h === 'Divide') {
    const num = expand(ops[0], powersOfProducts);
    // Each term of the numerator gets a copy of the denominator, so a
    // denominator that draws (see `isMergeable()`) is not distributed:
    // `(x + 1)/r(t)` is not `x/r(t) + 1/r(t)`.
    // A term that is an invalid tree is not canonical, and `.div()` refuses
    // it: its quotient is kept as written.
    if (
      isFunction(num, 'Add') &&
      !isSpreadArithmetic(num) &&
      isMergeable(ops[1])
    )
      return add(
        ...num.ops.map((x) =>
          isInvalidNonCanonical(x)
            ? ce._fn('Divide', [x, ops[1]], { canonical: false })
            : x.div(ops[1])
        )
      );
    return libraryFn(ce, 'Divide', [num, ops[1]]);
  }

  //
  // Multiply
  //
  if (h === 'Multiply') {
    // First expand Power operands (e.g., (x+h)^2 -> x^2+2xh+h^2)
    // so that expandProducts can distribute the coefficient.
    // Only expand powers (`expandPower()` returns `null` for a base that it
    // does not expand), not other operands, to avoid
    // losing Add structure (e.g., Add(x, sqrt(2)*x) -> x*(1+sqrt(2)))
    const expandedOps = ops.map((op) => {
      if (isFunction(op, 'Power') && !isFloatLiteral(op.op2)) {
        const exp = asSmallInteger(op.op2);
        if (exp !== null && exp >= 2)
          return expandPower(op.op1, exp, powersOfProducts) ?? op;
      }
      return op;
    });
    return expandProducts(ce, expandedOps);
  }

  //
  // Negate
  //
  if (h === 'Negate') return negateTerm(expand(ops[0], powersOfProducts));

  //
  //
  // Add
  //

  if (h === 'Add') {
    const kept: Expression[] = [];
    const others: Expression[] = [];
    for (const x of ops) (holdsZeroTimesNonFinite(x) ? kept : others).push(x);
    if (kept.length === 0)
      return add(...ops.map((x) => expand(x, powersOfProducts)));
    // `add()` drops a term with a zero coefficient, so a term that holds
    // `0·sec(π/2)` is put beside the sum of the other terms.
    if (others.length === 0) return null;
    return canonicalAdd(ce, [
      add(...others.map((x) => expand(x, powersOfProducts))),
      ...kept,
    ]);
  }

  //
  // Power
  //
  if (h === 'Power') {
    const exp = asSmallInteger(ops[1]);
    result =
      exp !== null && !isFloatLiteral(ops[1])
        ? expandPower(ops[0], exp, powersOfProducts)
        : null;
    // A number-literal base has no structural expansion, but "expanding" a
    // constant power still computes it — Expand((2+3i)^1000) yields the exact
    // Gaussian integer, matching SymPy's expand(). The evaluation is the
    // exact power fold, already guarded against huge results
    // (MAX_EXACT_POW_DIGITS); if it stays symbolic, the power is returned
    // unchanged.
    if (result === null && exp !== null && isNumber(ops[0]))
      result = libraryFn(ce, 'Power', [ops[0], ops[1]]).evaluate();
  }

  return result;
}

/** Apply the distributive law if the expression is a product of sums.
 * For example, a(b + c) = ab + ac
 * Expand the expression if it is an integer power of a sum, a product or a
 * quotient: (a(b + c))^2 = a^2b^2 + 2a^2bc + a^2c^2
 * Expand the terms of the expression if it is a sum or negate.
 * If the expression is a fraction, expand the numerator.
 * If the expression is a relational operator, expand the operands.
 * Return the expression unchanged if it cannot be expanded.
 *
 * With `powersOfProducts` false, a power of a product or a quotient is left as
 * it is. The `expand` rule of `simplify()` uses it: another rule distributes
 * these powers without expanding the sums in them, and the rule has no bound
 * on the size of the result.
 */
export function expand(expr: Expression, powersOfProducts = true): Expression {
  // To expand an expression, we need to use its canonical form
  expr = expr.canonical;

  if (typeof expr.operator !== 'string') return expr;

  // An expression with a residue class is not expanded: the distribution
  // and the cancellations of an expansion do not know the ring of the class
  // (`(c·(x + 1))/c` is not `x + 1` when `c` has no inverse). A closed
  // expression is folded by the residue rules instead
  // (`residueFoldOrKeep()`).
  if (holdsKindValue(expr)) return residueFoldOrKeep(expr);

  // A notational sum or product (see `isNotational()`) and its negation are
  // left as they are, as by the other fold barriers: `−(2 · 4 · … · 2n)` is
  // not `−16 · … · n`.
  if (
    isNotational(expr) ||
    (isFunction(expr, 'Negate') && isNotational(expr.op1))
  )
    return expr;

  //
  // Expand relational operators
  //
  if (isRelationalOperator(expr.operator)) {
    const ops = isFunction(expr) ? expr.ops : [];
    return expr.engine._fn(
      expr.operator,
      ops.map((x) => expand(x, powersOfProducts))
    );
  }

  return (
    expandFunction(
      expr.engine,
      expr.operator,
      isFunction(expr) ? expr.ops : [],
      powersOfProducts
    ) ?? expr
  );
}

/**
 * Recursive expand of all terms in the expression.
 *
 * `expand()` only expands the top level of the expression.
 */
export function expandAll(expr: Expression): Expression {
  if (!expr.operator || !isFunction(expr)) return expr;

  const ops = expr.ops.map((x) => expandAll(x));

  // No operand expanded: reuse the node instead of re-canonicalizing it.
  if (ops.every((x, i) => x === expr.ops[i])) return expand(expr);
  return expand(expr.engine.function(expr.operator, ops));
}
