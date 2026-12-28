import type {
  Expression,
  FunctionInterface,
  SymbolInterface,
} from '../global-types.js';
import { isLibraryConstant, isLibraryOperator } from '../library-shadowing.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';
import { sgn } from './sgn.js';
import { keepsZeroProducts } from './hidden-values.js';
import {
  hasAssignedVariable,
  rebuildCall,
  zeroProductReadsVariable,
} from './utils.js';
import { callsUserFunction } from './opens-scope.js';
import { staticFact } from './static-fact.js';

/**
 * Whether the numerator `x` of a quotient by zero is provably not zero, so
 * that `x/0` is a pole and folds to `ComplexInfinity`. A numerator that may be
 * zero keeps the quotient: `x/0` is `0/0`, the indeterminate form, when `x`
 * is 0. With `x: real` and no value, `x/0` stays `x/0` until `x` has a value.
 *
 * A number literal other than 0 is not zero (the caller handles the literal
 * 0 and `NaN` first). Any other numerator is not zero when its sign, known
 * from its type and the assumptions, excludes 0: `positive` (`π`,
 * `x^2 + 1` with `x: real`, `e^x`), `negative`, or `not-zero` (a symbol
 * declared `real & !0`, or one with the assumption `d ≠ 0`).
 * A numerator that reads a variable with an assigned value keeps the
 * quotient, because its sign comes from the value that the variable holds
 * now, and a canonical form must not depend on that value: `a/0` folded to
 * `ComplexInfinity` while `a := 5` would be wrong after `a := 0`.
 */
export function isProvablyNonZeroNumerator(x: Expression): boolean {
  if (isNumber(x)) return !x.isNaN && !x.isSame(0);
  const s = sgn(x);
  if (s !== 'positive' && s !== 'negative' && s !== 'not-zero') return false;
  return !hasAssignedVariable(x);
}

/**
 * Whether `x` is a constant symbol whose value may be zero or the number 0,
 * or a negation, a product, a quotient, a power, a square root or a root that
 * holds one as a factor (see `holdsFactor()`). The rules that are correct
 * only for a nonzero operand do not apply to it: with `z` a constant of value
 * 0, `z/z` and `0/z` are `0/0`, which has no value, so they are not `1` and
 * `0`; the same holds for `0/(z·x)` and `z^n/z^n`, and for the number 0 in
 * the place of `z`: `0/(0·x)` and `0^n/0^n`. `z^0` is `0^0`, which is `1`,
 * but `(1/z)^0` is `(~∞)^0`, which is `NaN` (`zeroFactorValue()`). A caller
 * answers for an operand that is the number 0 itself before it asks.
 * The value of a constant does not change, so the canonical form may read it.
 * A constant with no value is not read: `c/c` is `1`, as `x/x` is for a free
 * variable. A value that is not a number and has no known sign (a sum with a
 * free variable, a list) may be zero too: the rules keep the quotient or the
 * power of such a constant, and `evaluate()` reads the value.
 */
export function isConstantThatMayBeZero(x: Expression): boolean {
  return holdsFactor(x, (s) => {
    if (!s.isConstant) return false;
    const value = s.value;
    return value !== undefined && !isProvablyNonZeroNumerator(value);
  });
}

/**
 * Whether `x` is a constant symbol whose value is the number 0 (exact or
 * float) or that number itself, or a negation, a product, a quotient, a
 * power, a square root or a root that holds one as a factor (see
 * `holdsFactor()`). The value of such an
 * operand, when it is a number, is `0`, an infinity or `NaN` (`0·∞`, `x/0`,
 * `0^{-1}`): `zeroFactorValue()` tells which. An operand that may be a
 * collection (`z·L` with `L` a list) has a collection value: a caller that
 * folds checks that the type is a number, as `canonicalPower` does.
 */
export function isConstantZero(x: Expression): boolean {
  return holdsFactor(x, (s) => {
    if (!s.isConstant) return false;
    const value = s.value;
    return value !== undefined && isNumber(value) && value.isSame(0);
  });
}

/**
 * For an operand that holds a constant of value 0 or the number 0 as a factor
 * (`isConstantZero()`), whether its value is `0` (`'zero'`: `z`, `-z`,
 * `2z`, `z·t` with `t` finite, `z^2`, `√z`, `z/3`) or not finite
 * (`'nonfinite'`: `1/z`, `z^{-1}`, `t/z`, which are `~∞` or `NaN`, and `z·w`
 * with `w` infinite, which is `NaN`). `undefined` when the operand gives
 * neither from what an assignment cannot change (`staticFact()`): `z·t` with
 * `t` of unknown finiteness, `z/t` with `t` that may be 0, `z^t`. Only the
 * values of constants are read, so a canonical form may use the answer:
 * `(z·t)^0` is `1` and `(1/z)^0` is `NaN`.
 */
export function zeroFactorValue(
  x: Expression
): 'zero' | 'nonfinite' | undefined {
  if (isNumber(x)) return x.isSame(0) ? 'zero' : undefined;
  if (isSymbol(x)) {
    if (!x.isConstant) return undefined;
    const value = x.value;
    return value !== undefined && isNumber(value) && value.isSame(0)
      ? 'zero'
      : undefined;
  }
  if (!isFunction(x) || !isLibraryOperator(x)) return undefined;
  const finite = (e: Expression) => staticFact(e, (y) => y.isFinite) === true;
  const notFinite = (e: Expression) =>
    staticFact(e, (y) => y.isFinite) === false;
  switch (x.operator) {
    case 'Negate':
    case 'Sqrt':
      return zeroFactorValue(x.op1);
    case 'Multiply': {
      const values = x.ops.map(zeroFactorValue);
      if (values.includes('nonfinite')) return 'nonfinite';
      if (!values.includes('zero')) return undefined;
      // `0·∞` is `NaN`
      if (x.ops.some((op, i) => values[i] === undefined && notFinite(op)))
        return 'nonfinite';
      return x.ops.every((op, i) => values[i] === 'zero' || finite(op))
        ? 'zero'
        : undefined;
    }
    case 'Divide': {
      // A divisor of value 0 or not finite: `x/0` is `~∞` or `NaN`, and
      // `0/∞` reads as `NaN` here too (the caller only needs `nonfinite`
      // to be a value whose power `0` is `NaN`).
      const den = zeroFactorValue(x.op2);
      if (den !== undefined) return 'nonfinite';
      const num = zeroFactorValue(x.op1);
      if (num === 'nonfinite') return 'nonfinite';
      if (num === 'zero' && finite(x.op2) && isProvablyNonZeroNumerator(x.op2))
        return 'zero';
      return undefined;
    }
    case 'Power':
    case 'Root': {
      const base = zeroFactorValue(x.op1);
      if (base !== 'zero') return base;
      const e = x.op2;
      if (x.operator === 'Root') {
        if (!isNumber(e) || e.isSame(0)) return undefined;
        // `Root(0, ±∞)` is `NaN`
        if (e.isFinite === false) return 'nonfinite';
      }
      if (staticFact(e, (y) => y.isPositive) === true) return 'zero';
      if (staticFact(e, (y) => y.isNegative) === true) return 'nonfinite';
      return undefined;
    }
  }
  return undefined;
}

/**
 * Whether `x` is a symbol that passes `test` or the number 0 (exact or
 * float), or a call of the library operator `Negate`, `Multiply` or `Divide`
 * with an operand that holds one, or of `Power`, `Sqrt` or `Root` (with a
 * number index other than 0) whose base holds one. A zero factor makes the
 * value of each of these, when it is a number, `0`, an infinity or `NaN`. A
 * sum (`x + z`) and an exponent (`x^z`) do not hold the factor: with `z` 0
 * their value is the value of another operand, `x` and `1`.
 *
 * The canonical form keeps the number 0 as a factor where the other operand
 * can change the value: `0·x` (`NaN` when `x` is infinite) and `0^n` (`NaN`
 * or an infinity when `n` is not positive).
 */
function holdsFactor(
  x: Expression,
  test: (s: Expression & SymbolInterface) => boolean
): boolean {
  if (isSymbol(x)) return test(x);
  if (isNumber(x)) return x.isSame(0);
  if (!isFunction(x) || !isLibraryOperator(x)) return false;
  switch (x.operator) {
    case 'Negate':
    case 'Multiply':
    case 'Divide':
      return x.ops.some((op) => holdsFactor(op, test));
    case 'Power':
    case 'Sqrt':
      return holdsFactor(x.op1, test);
    case 'Root':
      // A root of index 0 is an error, not a value: it is not read through
      return isNumber(x.op2) && x.op2.isSame(0) === false
        ? holdsFactor(x.op1, test)
        : false;
  }
  return false;
}

/**
 * Whether the scalar `x` has no finite value for any value of its variables,
 * because it holds an infinite number literal or a quotient by the number 0:
 * `∞·x` is infinite, or `NaN` when `x` is 0, and so are `ln(∞·x)`, `∛(∞·x)`,
 * `∞·x + 1`, `sinh(∞·x)` and `x/0`. A product of 0 and such a factor is `NaN`.
 * A symbol counts when its type or its constant value is infinite or `NaN`.
 * The value of a variable is not read, because it can change.
 *
 * The answer is `false` where the value can be finite: a divisor
 * (`1/(∞·x)`), the base of a logarithm, an exponent, a negative power or
 * root, and every function not listed here (`arctan(∞·x)`).
 */
export function isNeverFinite(
  x: Expression,
  visited: Set<Expression> = new Set()
): boolean {
  if (isNumber(x)) return x.isFinite === false || x.isNaN === true;
  if (isSymbol(x))
    return (
      (x.isInfinity === true || x.isNaN === true) && !hasAssignedVariable(x)
    );
  if (!isFunction(x) || !isLibraryOperator(x)) return false;
  // A subexpression that several operands share is read once: the search ends
  // at the first `true`, so one that was read before gave `false`.
  if (visited.has(x)) return false;
  visited.add(x);
  switch (x.operator) {
    case 'Add':
    case 'Multiply':
      return x.ops.some((op) => isNeverFinite(op, visited));
    case 'Negate':
    case 'Abs':
    case 'Sqrt':
    case 'Ln':
    case 'Log':
      return isNeverFinite(x.op1, visited);
    case 'Divide':
      return (
        (isNumber(x.op2) && x.op2.isSame(0)) || isNeverFinite(x.op1, visited)
      );
    case 'Power':
    case 'Root':
      return (
        isNumber(x.op2) &&
        x.op2.isPositive === true &&
        isNeverFinite(x.op1, visited)
      );
  }
  // A second operand can make the value finite: `Γ(2, ∞)` is 0.
  return (
    x.nops === 1 &&
    INFINITE_AT_INFINITY.has(x.operator) &&
    isNeverFinite(x.op1, visited)
  );
}

/**
 * The functions of one operand, other than those that `isNeverFinite()` reads
 * by name, that have no finite value at any infinity. Some of them (`Sinh`)
 * give an error at `~∞`, so `0·sinh(x/0)` is `NaN` where its evaluation with
 * `x = 2` gives that error: neither is a value.
 */
const INFINITE_AT_INFINITY: ReadonlySet<string> = new Set([
  'Sinh',
  'Cosh',
  'Arsinh',
  'Arcosh',
  'Erfi',
  'Gamma',
  'GammaLn',
  'Digamma',
  'Factorial',
  'Factorial2',
  'Floor',
  'Ceil',
  'Round',
  'Fract',
  'Conjugate',
  'LambertW',
  'LogIntegral',
  'Truncate',
  'LogGamma',
  'HarmonicNumber',
  'BarnesG',
  'LogBarnesG',
  'SinhIntegral',
  'CoshIntegral',
  'AiryBiPrime',
  'ErfInv',
  'EllipticE',
  'Real',
  'Re',
]);

/** The functions whose evaluation gives an error at each infinity. */
const ERROR_AT_INFINITY: ReadonlySet<string> = new Set([
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
  'Arcsin',
  'Arccos',
  'Haversine',
  'InverseHaversine',
]);

/**
 * Whether `x` is or holds a call that has no value at an infinity, with an
 * operand that is never finite (`isNeverFinite()`): `sin(∞·x)`,
 * `1/(cos(∞·x) + 1)`. The evaluation of `x` gives an error when its variables
 * have a value, so a product of 0 and `x`, and a quotient that has one of
 * them, must keep `x`: a fold to 0 would hide the error.
 *
 * Only operands that are always evaluated are read. Those of a lazy operator
 * are not (`If(b, sin(∞·x), 1)` can be 1), except for a sum and a product,
 * which evaluate all their operands, and for an `If` whose condition or whose
 * two branches give an error. Nor are the body of a function literal and the
 * operands of an operator with its own scope, whose variables are not those of
 * `x`.
 *
 * `known` holds the answers for the whole walk, so that an operand that several
 * expressions share is read once.
 */
export function holdsErrorAtInfinity(
  x: Expression,
  known: Map<Expression, boolean> = new Map()
): boolean {
  if (!isFunction(x) || x._isLiteralData()) return false;
  let result = known.get(x);
  if (result !== undefined) return result;
  const holds = (op: Expression) => holdsErrorAtInfinity(op, known);
  const def = x.operatorDefinition;
  if (
    ERROR_AT_INFINITY.has(x.operator) &&
    isLibraryOperator(x) &&
    isNeverFinite(x.op1)
  )
    result = true;
  else if (x.operator === 'Function' || def?.scoped === true) result = false;
  else if (isLibraryOperator(x, 'If') && x.nops === 3)
    result = holds(x.op1) || (holds(x.op2) && holds(x.op3));
  else if (
    def?.lazy === true &&
    !isLibraryOperator(x, 'Add') &&
    !isLibraryOperator(x, 'Multiply')
  )
    result = false;
  else result = x.ops.some(holds);
  known.set(x, result);
  return result;
}

/**
 * Whether the evaluation of the factor `x` can give an infinity or `NaN` that
 * its canonical form does not show, so that a product of 0 and `x` must not
 * fold to 0 before `x` is evaluated:
 *
 * - `x` calls a function that is not of the library (`k(0)`, `k(a·0)`,
 *   `k(0) + 1`), whose value only its evaluation tells. The declared result
 *   type is not read: a function declared with the result `real` can return
 *   an infinity;
 * - `x` is or holds an expression whose value depends on no free variable and
 *   that is not known to be finite (`cot(0)`, `a/sin(0)`, `cot(0·a)`). A sum,
 *   a product or a power that holds `0·a` is finite when its other operands
 *   are: `2·0·(b + 0·a)` folds to 0, as `2·0·a` does.
 *
 * The answer is `false` for a library function of a free variable (`cot(x)`):
 * the canonical form may remove the points where such a factor has no value.
 * It is also `false` for a collection, whose value is not a number.
 */
export function mayEvaluateToNonFinite(x: Expression): boolean {
  if (!isFunction(x) || x.type.matches('collection')) return false;
  return callsUserFunction(x) || holdsNonFiniteConstant(x);
}

/**
 * Whether the scalar `x` is or holds an expression whose value depends on no
 * free variable and that is not known to be finite (`sec(π/2)`, `ln(0)`,
 * `x·sec(π/2)`), so that a rewrite of the product `0·x` must keep `x`.
 *
 * This is `mayEvaluateToNonFinite()` without the calls of a user function of
 * a free variable: a rewrite of `0·f(x)` gives 0, as that of `0·x` does.
 */
export function mayHoldNonFiniteConstant(x: Expression): boolean {
  if (!isFunction(x) || x.type.matches('collection')) return false;
  return holdsNonFiniteConstant(x);
}

/**
 * Whether `x` is or holds a number expression whose value depends on no free
 * variable (`dependsOnVariable()`) and that is not known to be finite, or a
 * quotient whose divisor is such an expression and may be 0 (`a/sin(0)`).
 * The operands decide for a function that is finite at all finite operands
 * (`isFiniteAtFiniteOperands()`) and whose own finiteness is not known.
 *
 * `depends` holds the answers of `dependsOnVariable()` for the whole walk, so
 * that the cost is linear in the size of a graph with shared operands.
 */
function holdsNonFiniteConstant(
  x: Expression,
  seen: Set<Expression> = new Set(),
  depends: Map<Expression, boolean> = new Map()
): boolean {
  // Literal data holds no call. The operands of a list that holds its numbers
  // unboxed are costly to read.
  if (!isFunction(x) || seen.has(x) || x._isLiteralData()) return false;
  seen.add(x);
  // A type that only may be a number counts: `Which(c, cot(0))` has the type
  // `missing | number`.
  if (!dependsOnVariable(x, depends)) {
    if (x.isFinite === true || x.type.isDisjointFrom('number')) return false;
    if (x.isFinite === false || !isFiniteAtFiniteOperands(x)) return true;
    // The operands decide. The free variable of `0·b` counts as finite, as it
    // does in `2·0·b`, unless its type excludes a finite value (`nan`).
    if (
      x.ops.some(
        (op) =>
          op.isFinite === false ||
          (!isFunction(op) &&
            op.isFinite !== true &&
            !dependsOnVariable(op, depends))
      )
    )
      return true;
  } else if (
    isLibraryOperator(x, 'Divide') &&
    !dependsOnVariable(x.op2, depends) &&
    !isProvablyNonZeroNumerator(x.op2)
  )
    return true;
  return x.ops.some((op) => holdsNonFiniteConstant(op, seen, depends));
}

/**
 * Whether the library function call `x` has a finite value whenever its
 * operands are finite numbers: `1 + 0·b`, `(1 + 0·b)^2` and `sin(0·b)`, but
 * not `cot(0·b)` or `ln(0·b)`. The answer is `false` when an operand is not a
 * number: the norm `|(∞, 3)|` is infinite, and the walk of the operands does
 * not read the components of a tuple.
 */
function isFiniteAtFiniteOperands(x: Expression & FunctionInterface): boolean {
  if (!isLibraryOperator(x)) return false;
  if (x.ops.some((op) => op.type.isDisjointFrom('number'))) return false;
  switch (x.operator) {
    case 'Add':
    case 'Multiply':
    case 'Negate':
    case 'Abs':
    case 'Sqrt':
    case 'Exp':
    case 'Sin':
    case 'Cos':
      return true;
    case 'Divide':
      return isProvablyNonZeroNumerator(x.op2);
    case 'Power':
      return (
        (isNumber(x.op2) && x.op2.isPositive === true) ||
        isLibraryConstant(x.op1, 'ExponentialE')
      );
    case 'Root':
      return isNumber(x.op2) && x.op2.isPositive === true;
  }
  return false;
}

/**
 * Whether the value of `x` depends on a free variable. A product with the
 * factor 0, which the canonical form keeps (`0·a`), does not depend on the
 * other factors: its value is 0 for every finite value of them.
 */
function dependsOnVariable(
  x: Expression,
  depends: Map<Expression, boolean>
): boolean {
  if (!isFunction(x)) return x.unknowns.length > 0;
  if (x._isLiteralData()) return false;
  const known = depends.get(x);
  if (known !== undefined) return known;
  let result: boolean;
  if (
    isLibraryOperator(x, 'Multiply') &&
    x.ops.some((op) => isNumber(op) && op.isSame(0))
  )
    result = false;
  // A parameter of a function literal and the variable of a sum or an integral
  // are not free.
  else if (
    (x.operator === 'Function' || x.operatorDefinition?.scoped === true) &&
    x.unknowns.length === 0
  )
    result = false;
  else result = x.ops.some((op) => dependsOnVariable(op, depends));
  depends.set(x, result);
  return result;
}

/**
 * `expr` with each product of 0 and numbers replaced by 0: `√(0·x) + x` is
 * `√0 + x`. The canonical form keeps `0·x`, because `x` can get a list or an
 * infinity as its value later. An operation that reads `x` as a finite number
 * (a derivative, an equation to solve, the coefficients of a polynomial) reads
 * its operand with this function.
 *
 * The product is kept when another factor can have no finite value: with
 * `0·ln(x) + x = 0`, 0 is not a root. A variable with an assigned value keeps
 * the product too, unless it is one of `unknowns`, the variables of the
 * operation. A divisor is not replaced by 0: `1/(0·x)` is kept, and
 * `1/(0·x + 1)` is `1/1`.
 *
 * The operands of an operator that does not evaluate them, or that has a
 * scope, are not read. Nor is any operand while a limit is taken
 * (`withZeroProductsKept()`).
 */
export function foldZeroProducts(
  expr: Expression,
  unknowns: ReadonlyArray<string> = []
): Expression {
  if (keepsZeroProducts()) return expr;

  const finite = new Map<Expression, boolean>();
  const isFinite = (x: Expression): boolean => {
    if (isNumber(x)) return x.isFinite === true;
    if (isSymbol(x))
      return (
        (x.type.isUnknown || x.type.matches('number')) &&
        (unknowns.includes(x.symbol) ||
          (!isNeverFinite(x) && !zeroProductReadsVariable(x)))
      );
    if (!isFunction(x) || x._isLiteralData()) return false;
    let result = finite.get(x);
    if (result === undefined) {
      // The operands first: `Divide(...xs)` has no second operand to read
      result = x.ops.every(isFinite) && isFiniteAtFiniteOperands(x);
      finite.set(x, result);
    }
    return result;
  };

  const folded = new Map<Expression, Expression>();
  const fold = (x: Expression): Expression => {
    if (!isFunction(x) || !x.isCanonical || x._isLiteralData()) return x;
    let result = folded.get(x);
    if (result !== undefined) return result;
    result = x;
    const def = x.operatorDefinition;
    const zero = isLibraryOperator(x, 'Multiply')
      ? x.ops.find((op) => isNumber(op) && op.isSame(0))
      : undefined;
    if (zero !== undefined && x.ops.every(isFinite)) result = zero;
    else if (
      def?.scoped !== true &&
      (def?.lazy !== true || FOLDED_LAZY_OPERATORS.has(x.operator))
    ) {
      const ops = x.ops.map(fold);
      const divisor = divisorIndex(x);
      if (divisor !== undefined && ops[divisor]?.isSame(0))
        ops[divisor] = x.ops[divisor];
      // `0/(x − 1)` is 0, and `(0·x)/(x − 1)` has no value at 1
      if (isLibraryOperator(x, 'Divide') && ops[0].isSame(0) && !isFinite(x))
        ops[0] = x.ops[0];
      if (ops.some((op, i) => op !== x.ops[i])) result = rebuildCall(x, ops);
    }
    folded.set(x, result);
    return result;
  };
  return fold(expr);
}

/** The position of the operand of `x` that is a divisor: the second operand of
 * a quotient, and the base of a power whose exponent is not positive. */
function divisorIndex(x: Expression & FunctionInterface): number | undefined {
  if (isLibraryOperator(x, 'Divide')) return 1;
  if (isLibraryOperator(x, 'Power') && x.op2.isPositive !== true) return 0;
  return undefined;
}

/** The lazy operators whose operands `foldZeroProducts()` reads. */
const FOLDED_LAZY_OPERATORS: ReadonlySet<string> = new Set([
  'Add',
  'Multiply',
  'Equal',
  'NotEqual',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'And',
  'Or',
  'List',
  'If',
  'Which',
]);
