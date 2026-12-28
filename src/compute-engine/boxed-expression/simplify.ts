import { hasMappedCollection } from './boxed-operator-definition.js';
import { foldZeroProducts } from './maybe-zero.js';
import { withHiddenValues } from './hidden-values.js';
import { negatedArgument } from './negated-argument.js';
import {
  CancellationError,
  checkDeadline,
} from '../../common/interruptible.js';
import { replace } from './rules.js';
import { optionalParameterTarget } from './function-literal.js';
import { isPatternRule } from './rule-index.js';
import {
  binderBoundAt,
  declaredBinders,
  ownIndexClauseAt,
  pointVariableNames,
} from './binding-sites.js';
import { solvesForConstant } from './constant-unknown.js';
import {
  deferFormula,
  formulaBinder,
  pendingFormula,
} from './operand-evaluation.js';
import { sameSyntactic } from './compare.js';
import { holdMap } from './hold.js';
import { holdsSpreadArgument } from './spread-argument.js';
import { expToTrig } from './exp-to-trig.js';
import { add } from './arithmetic-add.js';
import { expand } from './expand.js';
import {
  holdsKindValue,
  isResidueClass,
  RESIDUE_ARITHMETIC,
} from './residue-class.js';
import { isKindType } from './value-kinds.js';
import { withOperandsWrittenBefore } from './kind-dispatch.js';
import { isApplySiteCall } from './apply-site.js';
import { matchRadicandInDenominator } from './radicand-in-denominator.js';
import { sameBasePowers } from './same-base-powers.js';
import {
  hasAssignedVariable,
  assignedVariableNames,
  isOperatorDef,
  isValueDef,
} from './utils.js';
import {
  hasCallableHome,
  markBorrowedOperator,
  markCallableHome,
  withCallableBinding,
} from './binders.js';
import {
  isLibraryOperator,
  isQualifiedName,
  isShadowedSymbol,
  libraryNamesShadowedIn,
  shadowedLibraryNames,
} from '../library-shadowing.js';
import type {
  Expression,
  SimplifyOptions,
  BoxedRuleSet,
  RuleStep,
  RuleSteps,
  BoxedOperatorDefinition,
  BoxedDefinition,
} from '../global-types.js';
import type { Type } from '../../common/type/types.js';
import { isSubtype } from '../../common/type/subtype.js';
import { COLLECTION_SHAPE_TYPE } from '../../common/type/primitive.js';
import {
  isNumber,
  isSymbol,
  isFunction,
  isString,
  isContinuationOperand,
  isFreeCallHead,
} from './type-guards.js';

type InternalSimplifyOptions = SimplifyOptions & {
  useVariations: boolean;
  /** When set (only by `expr.explain()`), `simplifyOperands` records the
   * lifted operand-level sub-chain into each `'simplified operands'` aggregate
   * step's `substeps`. Off (undefined) in the plain `simplify()` path — no
   * allocation, byte-identical driver behavior. */
  collectSubsteps?: boolean;
  /** Set on the inner call of the trial expansion (see the end of
   * `simplify()`) so the trial cannot nest. */
  noExpansionTrial?: boolean;
  /** Set on the inner call of the binder-body pass (see the end of
   * `simplify()`) so that pass cannot nest. */
  noBinderBodyPass?: boolean;
  /** Set on the call that simplifies the expression in which each
   * occurrence of a shadowed library name is replaced by an opaque name
   * (`simplifyShadowedCallsMasked()`), so that the replacement is not done
   * again. */
  shadowedCallsMasked?: boolean;
  /** On the same call, the library names that a user definition of the
   * scope chain of the caller shadows. The masked expression is simplified
   * in a scope where these names read their library definitions again
   * (`simplifyShadowedCallsMasked()`). */
  shadowedNames?: ReadonlySet<string>;
};

// Trig functions with constructible special values
const CONSTRUCTIBLE_TRIG = ['Sin', 'Cos', 'Tan', 'Csc', 'Sec', 'Cot'];

/**
 * Check if an expression contains a constructible trig function somewhere
 * in its subexpressions. Used to determine if we need to recursively
 * simplify an operand to get constructible value simplification.
 */
function containsConstructibleTrig(expr: Expression): boolean {
  if (CONSTRUCTIBLE_TRIG.includes(expr.operator)) return true;
  if (!isFunction(expr)) return false;
  return expr.ops.some((op) => containsConstructibleTrig(op));
}

// Odd and even functions of one argument whose simplify rules move the sign
// out of a negated argument: f(-x) = -f(x) or f(-x) = f(x). The rules are in
// `symbolic/simplify-trig.ts`, `symbolic/simplify-hyperbolic.ts` and
// `symbolic/simplify-rules.ts`. Keep this list the same as the functions of
// those rules. The circular functions are not in this list, because
// `containsConstructibleTrig()` already selects them.
const ODD_EVEN_FUNCTIONS = new Set([
  'Sinh',
  'Tanh',
  'Coth',
  'Csch',
  'Cosh',
  'Sech',
  'Arcsin',
  'Arctan',
  'Arccsc',
  'Arsinh',
  'Artanh',
  'Arcsch',
  'SinIntegral',
  'SinhIntegral',
  'Erf',
  'Erfi',
  'FresnelS',
  'FresnelC',
]);

/** True when `expr` is a square root or an n-th root (`Sqrt`, `Root`). */
function isRadical(expr: Expression | undefined): boolean {
  return expr?.operator === 'Sqrt' || expr?.operator === 'Root';
}

/**
 * True when `expr` is a sum with unknowns and with a term that the operand
 * pass of a sum simplifies on its own: `|u|`, `√u` or `ⁿ√u`, or the negation
 * of one of them. A sum with a `ContinuationPlaceholder` term is false: it
 * is a notation that `simplify()` leaves as written (the ellipsis barrier of
 * `simplifyExpression()`).
 */
function hasAbsOrRadicalTerm(expr: Expression): boolean {
  if (!isFunction(expr, 'Add') || expr.unknowns.length === 0) return false;
  if (expr.ops.some((t) => isContinuationOperand(t))) return false;
  return expr.ops.some((t) => {
    const u = isFunction(t, 'Negate') ? t.op1 : t;
    return u.operator === 'Abs' || isRadical(u);
  });
}

/**
 * True when `expr` is, or contains, a quotient whose denominator is a constant
 * that is not a number literal (`1/(2−√2)`).
 */
function containsConstantQuotient(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (
    expr.operator === 'Divide' &&
    !isNumber(expr.op2) &&
    expr.op2.unknowns.length === 0 &&
    expr.op2.isPure === true
  )
    return true;
  return expr.ops.some(containsConstantQuotient);
}

/**
 * Check if an expression contains a call f(-x) of an odd or even function
 * f, where the argument is `Negate(x)`, a finite constant with a negative
 * value (`−1/2`, `−3 + 2√2`), or an expression written with a minus sign in
 * front (`−2x`, `−a − c`, `(−a − c)/d`; see `negatedArgument()`). In
 * a sum or a product, such an operand must be simplified, so that the sign
 * moves out of the argument: then `f(1) - f(-1)` becomes `2f(1)` and
 * `f(x) + f(-x)` becomes `0` for an odd f. A user definition that shadows
 * the library function has no sign rule, so its call is not selected.
 */
function containsNegatedOddEvenCall(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (
    ODD_EVEN_FUNCTIONS.has(expr.operator) &&
    expr.nops === 1 &&
    isLibraryOperator(expr)
  ) {
    // The arguments that `negatedArgument()` rewrites.
    if (negatedArgument(expr.op1) !== undefined) return true;
  }
  return expr.ops.some((op) => containsNegatedOddEvenCall(op));
}

/**
 * True when `expr` is a logarithm term of a sum or a product: an `Ln` or a
 * `Log` of any base, alone, negated (`-ln(x^3)`) or with a number-literal
 * coefficient (`3ln(x^3)`). Such an operand must be simplified before the
 * like terms are collected: then `ln(x^3)` becomes `3ln(x)`, and
 * `ln(x^3) - 3ln(x)`, `3ln(x) - ln(x^3)` and `log(x^3) - 3log(x)` become
 * `0`. The rules of `Log` keep its base (`log_2(x^3)` becomes `3log_2(x)`),
 * so a `Log` operand is selected for every base, not only for the base `e`.
 */
function isLogarithmTerm(expr: Expression): boolean {
  if (isFunction(expr, 'Negate')) return isLogarithmTerm(expr.op1);
  if (
    isFunction(expr, 'Multiply') &&
    expr.nops === 2 &&
    isNumber(expr.op1) &&
    !isFunction(expr.op2, 'Multiply')
  )
    return isLogarithmTerm(expr.op2);
  return expr.operator === 'Ln' || expr.operator === 'Log';
}

/**
 * The value that a constant function expression folds to, or `undefined`
 * when `expr` is not a foldable constant.
 *
 * `simplify()` folds a constant subexpression whatever the rule list says:
 * constant folding is part of the method itself, not a rewrite rule, so a
 * caller that gives its own rules, or `rules: null`, gets the same folding
 * as the default rules. The rule list controls the symbolic rewrites only.
 * (Decision on GitHub issue #306.)
 *
 * A subexpression folds when all of these hold:
 * - it is pure: evaluating it has no effect and gives the same value each
 *   time (`Random() + 1` is not folded);
 * - it has no unknowns (a symbol bound by an enclosing `Integrate` or
 *   function literal is not an unknown, so `∫_0^1 t² dt` folds);
 * - it is value-blind: none of its symbols is a variable with an assigned
 *   value (`w²` with `w := 5` stays `w²`, since substituting a value is the
 *   job of `evaluate()`, not of `simplify()`); the library constants (`Pi`,
 *   `ExponentialE`) are not variables, so `cos(π)` folds;
 * - its evaluation is a number literal, or a value of a value kind (a
 *   residue class; a value whose type is a kind type). The exactness
 *   contract of `evaluate()` keeps `ln 2`, `√2`, `2^(3/5)` and `e²`
 *   symbolic, so those are not folded; `ln e`, `3!`, `sin π`, `|−3|` and the
 *   determinant of a numeric matrix are.
 *
 * Three kinds of node are never folded, at the node and when the node holds
 * one of them anywhere inside (`UNFOLDABLE_HEADS`):
 * - a `Hold` or an `Annotated` wrapper: the first withholds its operand from
 *   evaluation, the second carries presentation (`\\displaystyle`) that
 *   evaluation drops, so `Abs(Annotated(3!, …))` keeps its annotation (the
 *   `3!` inside it folds at its own node);
 * - an iterated `Sum` or `Product`: its evaluation enumerates the terms,
 *   which is unbounded work (`Σ_{k=1}^{10⁹} k`) and gives a symbolic sum
 *   that is not a number when there is no closed form
 *   (`Σ_{k=1}^{10⁵} sin k`). The value of such a sum comes from its
 *   closed-form rules, as it did before constant folding existed;
 * - a node whose type says the value cannot be a number: a function value,
 *   a boolean, a string or a collection. The type check is cheaper than the
 *   evaluation it avoids, and it is what keeps a `Derivative` of a function
 *   literal (type `(unknown) -> number`, no unknowns because the parameter
 *   is bound) out of the fold: its evaluate handler simplifies the body, and
 *   a fold there that evaluated the same node again did not terminate.
 *
 * A node is not folded while a fold of the same node (syntactically) is in
 * progress: an evaluate handler that calls `simplify()` (the `Derivative`
 * and `Integrate` handlers do) can return an expression that still holds
 * the node being folded, and the inner fold would re-enter the outer one.
 * The inner `simplify()` keeps its folding of every other constant.
 *
 * A fold is an optimization: an evaluation that throws (a recursion limit,
 * a stack overflow in a user function) declines the fold and the node is
 * kept. The recursion limit and the iteration limit are `CancellationError`s
 * too, but they are limits of the evaluation of the node, not of the caller
 * (`isEvaluationLimit()`), so they also decline the fold. Every other
 * `CancellationError` (the deadline of `withTimeLimit`, a step budget, an
 * abort) is thrown again, so a time limit still stops `simplify()`.
 *
 * The checks are ordered by cost: the operator and the type are cheap,
 * `isPure` is memoized, `unknowns` walks the expression,
 * `hasAssignedVariable` walks it and consults the scope, and the walk for
 * an unfoldable head runs only on a node that passed every other check.
 */
const UNFOLDABLE_HEADS = new Set(['Hold', 'Annotated', 'Sum', 'Product']);

function containsUnfoldableHead(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (UNFOLDABLE_HEADS.has(expr.operator)) return true;
  return expr.ops.some((op) => containsUnfoldableHead(op));
}

const foldsInProgress: Expression[] = [];

/**
 * True while `simplify()` evaluates a constant subexpression to fold it
 * (`foldedConstant()`). The evaluation can run any evaluate handler, for
 * example the one of `Derivative` or `Integrate`, so code that calls
 * `simplify()` from an evaluate handler can read this to know that it runs
 * inside a simplification.
 */
export function isFoldingConstant(): boolean {
  return foldsInProgress.length > 0;
}

/** True when `e` is the cancellation that the engine throws when an
 * evaluation exceeds `recursionLimit` or `iterationLimit`. Such a limit is
 * reached by the expression that is evaluated (a user function that recurses
 * without bound), not by the caller: the caller did not set a deadline that
 * expired. Which of a stack overflow and the recursion limit occurs first
 * depends on the size of the stack frames, so the two must give the same
 * result. */
function isEvaluationLimit(e: CancellationError): boolean {
  const cause = (e as { cause?: unknown }).cause;
  return (
    cause === 'recursion-depth-exceeded' || cause === 'iteration-limit-exceeded'
  );
}

function foldedConstant(expr: Expression): Expression | undefined {
  if (!isFunction(expr)) return undefined;
  if (UNFOLDABLE_HEADS.has(expr.operator)) return undefined;
  const type = expr.type;
  if (
    type.matches('function') ||
    type.matches('boolean') ||
    type.matches('string') ||
    type.matches(COLLECTION_SHAPE_TYPE)
  )
    return undefined;
  if (expr.isPure !== true) return undefined;
  if (expr.unknowns.length !== 0) return undefined;
  if (hasAssignedVariable(expr)) return undefined;
  if (containsUnfoldableHead(expr)) return undefined;
  if (foldsInProgress.some((x) => sameSyntactic(x, expr))) return undefined;
  foldsInProgress.push(expr);
  let evaluated: Expression;
  try {
    evaluated = expr.evaluate();
  } catch (e) {
    if (e instanceof CancellationError && !isEvaluationLimit(e)) throw e;
    return undefined;
  } finally {
    foldsInProgress.pop();
  }
  if (
    !isNumber(evaluated) &&
    !isResidueClass(evaluated) &&
    !isKindType(evaluated.engine, evaluated.type.type)
  )
    return undefined;
  // A kind value (a residue class) evaluates to itself: no fold, and no step
  // to report.
  if (sameSyntactic(evaluated, expr)) return undefined;
  return evaluated;
}

/**
 * True when `expr`, a node that is not canonical, binds a name that boxing
 * replaces by the value of a constant in the current scope
 * (`holdUntil: 'never'`), such as `i` or `e`. An operand of such a node has no
 * link to the variable yet: evaluated alone, the `i^3` of `D(i^3, i)` is `-i`.
 */
function bindsReplacedConstant(expr: Expression): boolean {
  const binders = declaredBinders(expr);
  if (binders === undefined) return false;
  for (const name of binders.visibleFrom.keys()) {
    const def = expr.engine.lookupDefinition(name);
    if (isValueDef(def) && def.value.holdUntil === 'never') return true;
  }
  return false;
}

/**
 * Fold every constant subexpression of `expr` (see `foldedConstant()`), top
 * down, and return the result; when nothing folded, `expr` itself, or the call
 * that replaces it (`currentCall()`).
 *
 * This is the operand treatment of the routes that do not simplify an
 * operand recursively: the operands of a lazy operator (`Add`, `Multiply`)
 * that have no dedicated treatment, and the operands of `Divide`. The
 * operand of a `Hold` is left as it is; the operand of an `Annotated` is
 * folded, the wrapper is kept.
 *
 * An ancestor of a folded node is rebuilt with the canonicalizing
 * constructor, so `y · ln(e)` becomes `y`, not a `Multiply(y, 1)` flagged
 * canonical. A head that holds a body or a scope (`Sum`, `Integrate`, a
 * function literal, a block) is rebuilt with `_fn` and its scope carried
 * over, as `simplifyBinderBodies()` does, because its `canonical` handler
 * would re-wrap the body.
 *
 * The operands of a node that is not canonical and binds a name such as `i`
 * are left as they are (`bindsReplacedConstant()`), and so are those of a
 * solver with such an unknown (`solvesForConstant()`).
 */
function foldConstants(expr: Expression): Expression {
  expr = currentCall(expr);
  if (!isFunction(expr)) return expr;
  if (expr.operator === 'Hold') return expr;
  const folded = foldedConstant(expr);
  if (folded !== undefined) return folded;
  if (!expr.isCanonical && bindsReplacedConstant(expr)) return expr;
  if (solvesForConstant(expr)) return expr;
  const newOps = expr.ops.map((op, i) =>
    i === 0 && expr.operator === 'Function'
      ? asLiteralBody(op, foldConstants(op))
      : foldConstants(op)
  );
  if (newOps.every((op, i) => op === expr.ops[i])) return expr;
  const ce = expr.engine;
  if (
    hasBodyAtOperand0(expr) ||
    expr.operator === 'Function' ||
    expr.operator === 'Block' ||
    (expr.operatorDefinition?.scoped ?? false) !== false
  )
    return ce._fn(expr.operator, newOps, { scope: expr.localScope });
  return ce.function(expr.operator, newOps);
}

/**
 * The body of a function literal whose body `body` was simplified to
 * `simplified`.
 *
 * The body of a canonical function literal is a `Block` whose scope holds the
 * parameters, and a literal with another body cannot be applied. The
 * simplification of a block with a constant value gives the bare constant, so
 * the block is put back around it, with its scope: `x ↦ ln(e)` becomes `x ↦ 1`
 * with the body `Block(1)`. Returns `body` when the result is the same
 * expression.
 */
function asLiteralBody(body: Expression, simplified: Expression): Expression {
  if (simplified === body || !isFunction(body, 'Block')) return simplified;
  if (
    isFunction(simplified, 'Block') &&
    simplified.localScope === body.localScope
  )
    return simplified;
  if (body.nops === 1 && sameSyntactic(body.op1, simplified)) return body;
  return body.engine._fn('Block', [simplified], { scope: body.localScope });
}

/**
 * Is the term `x` of a sum an integer power of a product or a quotient, or a
 * negation, a product or a quotient that `expand()` searches for one?
 */
function hasPowerOfProduct(x: Expression): boolean {
  if (isFunction(x, 'Power')) {
    const base = x.op1.operator;
    return (
      (base === 'Multiply' || base === 'Divide') &&
      isNumber(x.op2) &&
      x.op2.isInteger === true
    );
  }
  if (isFunction(x, 'Negate') || isFunction(x, 'Divide'))
    return hasPowerOfProduct(x.op1);
  if (isFunction(x, 'Multiply')) return x.ops.some(hasPowerOfProduct);
  return false;
}

/** The largest product of nested literal integer exponents in `x`: 6 for
 * `(x(yz)^2)^3`. */
function nestedExponent(x: Expression): number {
  if (!isFunction(x)) return 1;
  const inner = Math.max(1, ...x.ops.map(nestedExponent));
  if (x.operator !== 'Power' || !isNumber(x.op2) || !x.op2.isInteger)
    return inner;
  return inner * Math.max(1, Math.abs(x.op2.re));
}

/** The largest exponent (see `nestedExponent()`) for which
 * `distributePowersOfProducts()` distributes a power. The distribution
 * computes the power of a numeric factor: that of `17/13` at the exponent
 * 50000 takes seconds, and that of `1+i` is a float. */
const MAX_DISTRIBUTED_EXPONENT = 1000;

/**
 * Distribute the integer powers of products and quotients in the terms of the
 * sum `expr`: `(xy)^2 - x^2y^2` is `x^2y^2 - x^2y^2`. The other terms are kept
 * as written. Returns `undefined` when there is no such power.
 *
 * The operand pass does not simplify the terms of a sum on their own
 * (`simplifyOperands()`), so the rule that distributes these powers does not
 * reach them.
 */
function distributePowersOfProducts(expr: Expression): Expression | undefined {
  if (!isFunction(expr, 'Add')) return undefined;
  // A sum with an ellipsis is a notational object.
  if (expr.ops.some((x) => isContinuationOperand(x))) return undefined;
  let changed = false;
  let budget = MAX_TRIAL_EXPANSION_TERMS;
  const ops = expr.ops.map((x) => {
    if (!hasPowerOfProduct(x) || nestedExponent(x) > MAX_DISTRIBUTED_EXPONENT)
      return x;
    const termCount = expandedTermBound(x);
    if (termCount > budget) return x;
    budget -= termCount;
    changed = true;
    return expand(x);
  });
  // `add()` combines the like terms.
  return changed ? add(...ops) : undefined;
}

/**
 * Cheap structural pre-check: is there a product or power that expansion could
 * act on at all? Keeps the trial expansion below from calling `expand()` on
 * every expression that reaches the fixpoint.
 */
function mightExpand(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (
    expr.operator === 'Multiply' &&
    expr.ops.some((x) => isFunction(x, 'Add'))
  )
    return true;
  if (expr.operator === 'Power' && isFunction(expr.op1, 'Add')) return true;
  return expr.ops.some(mightExpand);
}

/** Cap on the number of terms the trial expansion may produce. Beyond this the
 * expansion is skipped — the acceptance gate rejects a growth anyway, and
 * running `expand()` first would allocate the multinomial blow-up before the
 * cost check could reject it. */
const MAX_TRIAL_EXPANSION_TERMS = 1000;

/** Upper bound on the term count of `expand(expr)` — the product of operand
 * counts for a `Multiply`, `baseᵉˣᵖ` for an integer-power of a sum. Returns
 * `Infinity` for a blow-up so the caller skips the trial. */
function expandedTermBound(expr: Expression): number {
  if (!isFunction(expr)) return 1;
  const op = expr.operator;
  if (op === 'Add')
    return expr.ops.reduce((s, x) => s + expandedTermBound(x), 0);
  if (op === 'Multiply')
    return expr.ops.reduce((p, x) => p * expandedTermBound(x), 1);
  // `expand()` expands the operand of a negation and the numerator of a
  // quotient, also in the base of a power.
  if (op === 'Negate' || op === 'Divide') return expandedTermBound(expr.op1);
  if (op === 'Power') {
    const base = expandedTermBound(expr.op1);
    const n = isNumber(expr.op2) ? expr.op2.re : undefined;
    // Use the exponent's magnitude: `expand()` fully expands the positive
    // power even for a negative exponent, so `(a+b)^-10000` blows up just as
    // `(a+b)^10000` does.
    if (base > 1 && n !== undefined && Number.isInteger(n) && n !== 0) {
      const k = Math.abs(n);
      return k > 40 ? Infinity : Math.pow(base, k);
    }
    return base;
  }
  // Any other head is atomic for expansion purposes (it is not grown).
  return 1;
}

/**
 * Value-blind entry point for the PUBLIC `.simplify()` methods (on
 * `BoxedSymbol`/`BoxedFunction`). It enforces ROADMAP Item E's invariant:
 *
 * > `simplify()` may use sign/parity derived from a symbol's DECLARED TYPE and
 * > in-scope ASSUMPTIONS, but NOT from its ASSIGNED VALUE. An assigned value is
 * > treated as if the symbol were merely declared with that value's type.
 *
 * The seam: while `simplify` runs, every assigned, non-constant free symbol
 * of `expr` has no value (keeping its declared type). With no value,
 * `BoxedSymbol.sgn`/`isOdd`/`isEven` fall back to type + assumptions, so no
 * value leaks into a sign/parity-driven rewrite. `.evaluate()`/`.N()`/type
 * inference are untouched — only `simplify()`'s VIEW is blinded.
 *
 * Re-entrancy is automatically safe: a rule that recursively calls
 * `.simplify()` on a sub-expression re-enters here, but the symbols have no
 * value then, so `assignedVariableNames` returns nothing.
 */
/** The pattern rules of each rule set (see `isPatternRule()`), computed once
 *  per rule set object. The standard rule set is cached by the engine and
 *  rebuilt when its rules change, so the key changes with it. The nested
 *  `simplify()` calls on the operands receive the same rule set object as the
 *  call that started them (see the rule set selection in `simplify()`), so
 *  one computation serves the whole expression tree. */
const patternRulesCache = new WeakMap<BoxedRuleSet, BoxedRuleSet>();

function patternRulesOf(rules: BoxedRuleSet): BoxedRuleSet {
  let result = patternRulesCache.get(rules);
  if (result === undefined) {
    result = { rules: rules.rules.filter(isPatternRule) };
    patternRulesCache.set(rules, result);
  }
  return result;
}

export function simplifyValueBlind(
  expr: Expression,
  options?: Partial<InternalSimplifyOptions>
): RuleSteps {
  const ce = expr.engine;
  // A variable whose value holds a residue class is not shadowed: the
  // simplification barrier for classes must see the class, or `q/q` with
  // `q := ResidueClass(2, 4)` simplifies to 1, and `1/q` has no value. The
  // barrier then keeps every arithmetic expression with `q` as it is.
  const shadow = assignedVariableNames(expr).filter(
    (n) => !holdsKindValue(ce.box({ sym: n }))
  );
  if (shadow.length === 0)
    return withSimplifyMemo(() => simplifyFolded(expr, options));

  // The values are hidden for the simplification (`withHiddenValues()`),
  // under a cache key of its own (`ce._withValueShieldKey`): a sign derived
  // from a value outside is not served inside, and a sign derived inside,
  // blind to the value, is not served after it.
  const defs: object[] = [];
  for (const n of shadow) {
    const def = ce.lookupDefinition(n);
    if (isValueDef(def)) defs.push(def.value);
  }
  return withHiddenValues(defs, () =>
    ce._withValueShieldKey(() =>
      withSimplifyMemo(() => simplifyFolded(expr, options))
    )
  );
}

/**
 * The results of the nested `simplify()` calls of one simplification, so that
 * a subexpression is simplified once.
 *
 * The driver simplifies the operands of a node on each pass of its loop,
 * again after a rule rewrote the node, and again in the trial expansion.
 * Each of these calls simplifies the operands of the operand in the same way,
 * so without the memo the number of calls is exponential in the depth of the
 * expression, while the number of different subexpressions stays small.
 *
 * A result is kept for a node, and it is also the result of each other node
 * that has the same structure, the same number literals and the same
 * bindings: the rules and the trial expansion build such nodes again and
 * again. Two nodes are the same for the memo when all of these hold:
 * - they have the same `digest`, that is the same MathJSON: the exact `1/2`
 *   and the float `0.5` are different;
 * - `isSame()` holds, which compares the binding of each symbol and of each
 *   call head: the `k` of a sum index and a free `k` are different, and so
 *   are a call of the library `Sqrt` and a call of a user function `Sqrt`;
 * - at each position, their nodes have the same kind and read the same
 *   definition (`sameKindsAndDefinitions()`): the string `"a"` and the
 *   character `a` have the same digest and `isSame()` holds for them, but
 *   `Length` has a value for the first only;
 * - both are canonical, or both are structural.
 *
 * A result is kept for one set of options and one evaluation context,
 * because both change the result (`noExpansionTrial`, the rules, the scope
 * that `simplifyShadowedCallsMasked()` pushes).
 *
 * The memo lasts for one call of a public `simplify()` method
 * (`simplifyValueBlind()`, `simplifyFromOutside()`). The definitions, the
 * assumptions and the hidden values do not change during that time. A public
 * `simplify()` method that a rule or an evaluate handler calls starts a memo
 * of its own: it can run in another scope, or during the folding of a
 * constant (`isFoldingConstant()`).
 *
 * One thing can change during that time: the type that the engine infers
 * for a symbol with no declared type, when a rule makes a new expression
 * with that symbol. A result that was computed with the wider type is kept.
 * It is still a correct result; without the memo, a later pass over the
 * same node could simplify it further.
 */
class SimplifyMemoResults {
  /** The result of each node that was looked up */
  private readonly byNode = new Map<Expression, RuleSteps>();
  /** For each digest, the nodes that were simplified, with their result */
  private readonly byDigest = new Map<
    string,
    { expr: Expression; result: RuleSteps }[]
  >();

  constructor(
    readonly options: Partial<InternalSimplifyOptions> | undefined,
    readonly context: unknown
  ) {}

  get(expr: Expression): RuleSteps | undefined {
    const known = this.byNode.get(expr);
    if (known !== undefined) return known;
    const candidates = this.byDigest.get(expr.digest);
    if (candidates === undefined) return undefined;
    for (const { expr: other, result } of candidates) {
      if (
        other.isCanonical !== expr.isCanonical ||
        other.isStructural !== expr.isStructural ||
        !other.isSame(expr) ||
        !sameKindsAndDefinitions(other, expr)
      )
        continue;
      // A chain with no step says that `other` is already simplified, and
      // its value is `other`: the same answer for `expr` has the value
      // `expr`, so that the caller keeps its own node.
      const steps: RuleSteps =
        result.length === 1 ? [{ value: expr, because: 'initial' }] : result;
      this.byNode.set(expr, steps);
      return steps;
    }
    return undefined;
  }

  set(expr: Expression, result: RuleSteps): void {
    this.byNode.set(expr, result);
    const digest = expr.digest;
    const candidates = this.byDigest.get(digest);
    if (candidates === undefined) this.byDigest.set(digest, [{ expr, result }]);
    else candidates.push({ expr, result });
  }
}

/**
 * True when `a` and `b`, two expressions with the same digest for which
 * `isSame()` holds, also have, at each position, nodes of the same kind
 * that read the same definition.
 *
 * The digest and `isSame()` do not tell a string from the character with
 * the same content, and they do not read the order of the entries of a
 * dictionary. So the nodes at one position must have the same kind, and a
 * node that is not a function expression, a number, a symbol or a string
 * (a character, a dictionary, an object) is the same only as itself.
 *
 * `isSame()` also holds for two symbols, or two call heads, that read
 * different definitions which denote the same thing: two constants of the
 * same name with the same value in two scopes, where one can hold the float
 * `0.5` and the other the exact `1/2`, and two sums with the same spelling,
 * each with its own index. So the two nodes at one position must read the
 * same definition (`baseDefinition`).
 */
function sameKindsAndDefinitions(a: Expression, b: Expression): boolean {
  if (a === b) return true;
  if (a._kind !== b._kind) return false;
  if (isFunction(a) && isFunction(b)) {
    if (a.baseDefinition !== b.baseDefinition) return false;
    // Two lists that keep their numbers without boxes hold only numbers,
    // which `isSame()` compared.
    if (a._numericStore !== undefined && b._numericStore !== undefined)
      return true;
    if (a.nops !== b.nops) return false;
    return a.ops.every((x, i) => sameKindsAndDefinitions(x, b.ops[i]));
  }
  if (isSymbol(a)) return a.baseDefinition === b.baseDefinition;
  return isNumber(a) || isString(a);
}

let simplifyMemo: SimplifyMemoResults[] | undefined;

/**
 * `simplify()` for a caller outside this file (`BoxedNumber.simplify()`,
 * `explain()`), with a memo of its own, as `simplifyValueBlind()` has: such
 * a caller can run in another scope than the simplification around it, or
 * during the folding of a constant.
 */
export function simplifyFromOutside(
  expr: Expression,
  options?: Partial<InternalSimplifyOptions>
): RuleSteps {
  return withSimplifyMemo(() => simplifyFolded(expr, options));
}

/** `simplify()` of `expr` with its products of 0 replaced by 0
 * (`foldZeroProducts()`), which is a step of the result. */
function simplifyFolded(
  expr: Expression,
  options?: Partial<InternalSimplifyOptions>
): RuleSteps {
  const folded = foldZeroProducts(expr);
  if (folded === expr) return simplify(expr, options);
  return [
    { value: expr, because: 'initial' },
    { value: folded, because: '0 * x -> 0' },
    ...simplify(folded, options).slice(1),
  ];
}

function withSimplifyMemo<T>(fn: () => T): T {
  const saved = simplifyMemo;
  simplifyMemo = [];
  try {
    return fn();
  } finally {
    simplifyMemo = saved;
  }
}

/** True when `a` and `b` have the same value for each option. The values are
 * compared by identity: the nested calls receive the rule set, the cost
 * function and the set of shadowed names of the call that started them. */
function sameSimplifyOptions(
  a: Partial<InternalSimplifyOptions> | undefined,
  b: Partial<InternalSimplifyOptions> | undefined
): boolean {
  if (a === b) return true;
  const x = (a ?? {}) as Record<string, unknown>;
  const y = (b ?? {}) as Record<string, unknown>;
  for (const k in x) if (x[k] !== y[k]) return false;
  for (const k in y) if (x[k] !== y[k]) return false;
  return true;
}

/** The results that the memo holds for `options` in the current evaluation
 * context. */
function simplifyMemoResults(
  memo: SimplifyMemoResults[],
  ce: Expression['engine'],
  options: Partial<InternalSimplifyOptions> | undefined
): SimplifyMemoResults {
  const context = ce.context;
  for (const results of memo)
    if (
      results.context === context &&
      sameSimplifyOptions(results.options, options)
    )
      return results;
  const results = new SimplifyMemoResults(options, context);
  memo.push(results);
  return results;
}

/**
 * The call `expr` boxed again when the definition or the types that it was
 * boxed against changed (`BoxedFunction._reboxedForCallee()`), else `expr`.
 * The type and the value of `expr` are those of the same call.
 *
 * A call is replaced before it is rebuilt from its operands: the callback of
 * `Map(x ↦ x, L)`, boxed when `L` held strings, has the parameter
 * `x: string`, and a call made of this callback and an `L` that holds numbers
 * is an `incompatible-type` error.
 */
function currentCall(expr: Expression): Expression {
  if (!isFunction(expr) || !expr.isValid) return expr;
  const call = expr as unknown as {
    _reboxedForCallee?: () => Expression | undefined;
  };
  return call._reboxedForCallee?.() ?? expr;
}

function simplify(
  expr: Expression,
  options?: Partial<InternalSimplifyOptions>,
  steps?: RuleSteps
): RuleSteps {
  expr = currentCall(expr);

  // Each entry point of this file starts a memo (`simplifyValueBlind()`,
  // `simplifyFromOutside()`). A call that continues a chain of steps depends
  // on that chain, and a number, a symbol or a string has no operands to
  // simplify again. An expression that is not pure is simplified each time:
  // its result is not known to be the same for two calls. The elements of a
  // list are simplified one by one, each with the memo, and the digest of a
  // list of many numbers costs more than that walk.
  if (
    simplifyMemo === undefined ||
    steps !== undefined ||
    !isFunction(expr) ||
    expr.operator === 'List' ||
    expr.isPure !== true
  )
    return simplifyWithoutMemo(expr, options, steps);
  const results = simplifyMemoResults(simplifyMemo, expr.engine, options);
  const known = results.get(expr);
  if (known !== undefined) return known;
  const result = simplifyWithoutMemo(expr, options);
  results.set(expr, result);
  return result;
}

function simplifyWithoutMemo(
  expr: Expression,
  options?: Partial<InternalSimplifyOptions>,
  steps?: RuleSteps
): RuleSteps {
  // The simplify driver's progress, cycle and change checks are all SYNTACTIC
  // (`sameSyntactic`): simplification rewrites spelling, and its machinery
  // (shadow scopes, rule application, re-canonicalization) can re-box a
  // spelled-identical result with different bindings. Binding-aware equality
  // here would treat such a result as "new", defeating the cycle guards and
  // recording no-op steps.
  const hasSeen = (x: Expression) =>
    steps && steps.some((y) => sameSyntactic(y.value, x));

  // Check we are not recursing infinitely
  if (hasSeen(expr)) return steps!;

  // Additional safety: limit maximum simplification steps to prevent stack overflow
  // This catches cases where .simplify() is called recursively in new contexts
  const MAX_SIMPLIFY_STEPS = 1000;
  if (steps && steps.length >= MAX_SIMPLIFY_STEPS) {
    console.warn(
      `Simplification exceeded ${MAX_SIMPLIFY_STEPS} steps, stopping to prevent infinite recursion`
    );
    return steps;
  }

  if (!steps) steps = [{ value: expr, because: 'initial' }];

  //
  // 1/ Use the canonical form, if applicable
  //
  if (!expr.isValid) return steps;

  if (!(expr.isCanonical || expr.isStructural)) {
    const canonical = expr.canonical;
    if (!(canonical.isCanonical || canonical.isStructural)) return steps;
    // Don't pass steps when recursing for canonicalization.
    // The non-canonical form is structurally the same (isSame returns true),
    // so the hasSeen check would incorrectly trigger and skip simplification.
    return simplify(canonical, options);
  }

  const ce = expr.engine;

  //
  // 1b/ The standard rules and the `fu` and `trig` strategies use identities
  // of the library functions. When a user definition, a function parameter
  // or a block local shadows a library name, these identities are false for
  // its calls. So the name of each call is replaced by an opaque operator
  // first (see `simplifyShadowedCallsMasked()`). A caller that gives its own
  // rules decides what they apply to, so this is not done for its rules. The
  // `fu` strategy does not use the rules of the caller, so it is always done
  // for `fu`.
  //
  if (
    (options?.rules === undefined || options.strategy === 'fu') &&
    !options?.shadowedCallsMasked
  ) {
    const masked = simplifyShadowedCallsMasked(expr, options, steps);
    if (masked !== undefined) return masked;
  }

  //
  // 2/ If the 'fu' strategy is requested, apply the Fu algorithm
  //
  if (options?.strategy === 'fu') {
    // Strategy: Try both approaches and pick the best result
    // 1. Fu first (preserves symbolic patterns like Morrie's law)
    // 2. Simplify first, then Fu (handles period reduction for angle contraction)

    const costFn = (e: Expression) => ce.costFunction(e);

    // Approach 1: Fu first (for Morrie-like patterns)
    const fuFirst = ce._fuAlgorithm(expr);
    let result1 = fuFirst?.value ?? expr;
    if (fuFirst) {
      const postSimplified = result1.simplify();
      if (!sameSyntactic(postSimplified, result1)) {
        result1 = postSimplified;
      }
    }

    // Approach 2: Simplify first, then Fu (for period reduction patterns)
    const preSimplified = expr.simplify();
    const fuSecond = ce._fuAlgorithm(preSimplified);
    let result2 = fuSecond?.value ?? preSimplified;
    if (fuSecond) {
      const postSimplified = result2.simplify();
      if (!sameSyntactic(postSimplified, result2)) {
        result2 = postSimplified;
      }
    }

    // Pick the best result (lower cost wins)
    const cost1 = costFn(result1);
    const cost2 = costFn(result2);
    const bestResult = cost1 <= cost2 ? result1 : result2;

    if (!sameSyntactic(bestResult, expr)) {
      steps.push({ value: bestResult, because: 'fu' });
    }

    return steps as RuleSteps;
  }

  //
  // 2b/ If the 'trig' strategy is requested, rewrite exponentials of an
  // imaginary argument to trigonometric form (e^{iθ} → cos θ + i·sin θ) before
  // the standard simplification. This is the opt-in inverse of the default
  // evaluate() behavior, which keeps e^{iθ} symbolic for a symbolic angle.
  //
  if (options?.strategy === 'trig') {
    const converted = expToTrig(expr);
    // The conversion writes calls of `Cos` and `Sin` by name. Where a
    // user definition, a function parameter or a block local shadows one of
    // these names, the new call is a call of the user function, so the
    // result is not equal to the input, and it is not used. With the
    // standard rules, the calls of shadowed names that were in the input
    // are opaque symbols at this point (step 1b), so each call that the
    // search finds is a new one. With the rules of a caller, a call that was
    // in the input also prevents the conversion. In the scope of step 1b, a
    // name that the scope chain of the caller shadows reads the library
    // definition again (`shadowedNames`), so the new call is a library
    // call. It is not used either: the result would show the name of a user
    // function for a library call.
    if (
      !sameSyntactic(converted, expr) &&
      !hasShadowedOccurrence(converted, options.shadowedNames)
    ) {
      expr = converted;
      steps.push({ value: expr, because: 'exp-to-trig' });
    }
    // The conversion above rewrites the whole expression, so the nested
    // calls do not do it again. A nested call simplifies a function body or
    // a block without the expression that contains it, so it cannot see a
    // parameter or a block local that shadows `Cos` or `Sin`.
    options = { ...options, strategy: 'default' };
    // fall through to the standard rule loop to simplify the trig form
  }

  // Rules tagged `purpose: 'expand'` grow expressions by design: they are
  // excluded from simplify()'s scan (the 'standard-simplification' set is
  // already filtered in its build closure), but remain reachable via
  // `expr.replace()`.
  // Ruleset selection per the documented `rules` contract
  // (`SimplifyOptions.rules`): `null` means "use no rules" (structural /
  // numeric folding only), an omitted (`undefined`) value means "use the
  // default simplification rules", and any provided value is used as the custom
  // ruleset. A truthy check conflated `null` with omitted, applying the full
  // default ruleset where the docs promise none — so branch on the exact value.
  // Capture the caller's original `rules` mode before it is overwritten below:
  // `null` means "no rules, structural/numeric folding only", which also
  // disables the trial expansion (an `expand()` is a rule-driven rewrite).
  const rulesWereNull = options?.rules === null;

  let rules: BoxedRuleSet;
  if (options?.rules === null) {
    rules = { rules: [] };
  } else if (options?.rules !== undefined) {
    const boxed = ce.rules(options.rules, { canonical: true });
    // Reuse a set that has no 'expand' rule left, as is: the nested
    // `simplify()` calls on the operands receive the set that this call
    // filtered, and keeping the same object lets `patternRulesOf()` find the
    // pattern subset it computed for it.
    rules = boxed.rules.some((r) => r.purpose === 'expand')
      ? { rules: boxed.rules.filter((r) => r.purpose !== 'expand') }
      : boxed;
  } else rules = ce.getRuleSet('standard-simplification')!;

  options = { ...options, rules };

  //
  // 3/ Loop until the expression has been previously seen,
  // or no rules can be applied
  //
  do {
    const newSteps = simplifyExpression(expr, rules, options, steps);

    if (newSteps.length <= steps.length) break;

    // Record the new expression as the current one
    expr = newSteps.at(-1)!.value;

    steps = newSteps;

    // An expression that is not valid is not simplified, as at the start of
    // this function. Each pass over a call that its handler refuses would
    // put the error of the previous pass in a new error, without end.
    if (!expr.isValid) return steps;
  } while (!steps.slice(0, -1).some((x) => sameSyntactic(x.value, expr)));

  //
  // 4/ Binder-body pass
  //
  // A `scoped` operator (Sum, Product, D, Integrate) withholds its BODY from
  // `simplifyOperands`, so the rule scan always sees the body's original
  // shape. That is load-bearing: the closed-form rules match on shape, and
  // simplifying first rewrites it out from under them (`Σ k(k+1)` becomes
  // `Σ (k²+k)` and the sum-of-products rule misses; the telescoping
  // `∏ (k+1)/k` becomes `∏ (1/k + 1)`).
  //
  // At the fixpoint those rules have had every chance and none fired, so there
  // is no longer a shape to protect. Simplify the body once here and re-run
  // the driver. Doing it here rather than inside `simplifyExpression` is what
  // keeps it affordable: that function is re-entered by the loop above, so a
  // per-iteration body pass re-simplified every body on every pass — measured
  // at 3-4x on the general corpus and 11-13x on binder-heavy input.
  //
  // Like the expansion trial below, it runs once, after the loop, with the
  // pass disabled on the inner call so it cannot nest.
  //
  if (!options.noBinderBodyPass && isFunction(expr)) {
    const withBody = simplifyBinderBodies(expr, options);
    if (withBody !== undefined && !sameSyntactic(withBody, expr)) {
      const settled = simplify(withBody, {
        ...options,
        noBinderBodyPass: true,
      }).at(-1)!.value;
      steps = [...steps, { value: settled, because: 'simplified body' }];
      expr = settled;
    }
  }

  //
  // 5/ Cost-guarded trial expansion
  //
  // Rules tagged `purpose: 'expand'` are excluded from the scan above because
  // expansion usually grows an expression. That left `simplify()` unable to
  // reach a strictly *cheaper* distributed form — it never generated the
  // candidate. For `(-3y/x + 2/x²)·(1+xy)³` the stuck form costs 76 and the
  // distributed, recombined form costs 27; `Expand(expr).simplify()` found it
  // immediately, `expr.simplify()` could not.
  //
  // So try each expansion exactly once, at the fixpoint, and keep the result
  // only when the cost function says it is strictly cheaper. This cannot cycle —
  // it runs after the loop and the inner call has the trial disabled — and it cannot
  // blow up, because the cost gate is the acceptance test.
  //
  // The powers of products in the terms of a sum are tried first, without the
  // other terms: in `(xy)^2 - x^2y^2 + (a+b)^12`, the first two terms cancel,
  // and the expansion of the third would make the whole candidate cost more.
  //
  if (!options.noExpansionTrial && !rulesWereNull && !holdsKindValue(expr)) {
    const expansions = [
      distributePowersOfProducts,
      (x: Expression) =>
        mightExpand(x) && expandedTermBound(x) <= MAX_TRIAL_EXPANSION_TERMS
          ? expand(x)
          : undefined,
    ];
    const costFn =
      options.costFunction ?? ((e: Expression) => ce.costFunction(e));
    for (const expansion of expansions) {
      const expanded = expansion(expr);
      if (expanded === undefined || sameSyntactic(expanded, expr)) continue;
      const settled = simplify(expanded, {
        ...options,
        noExpansionTrial: true,
      }).at(-1)!.value;
      if (costFn(settled) < costFn(expr)) {
        steps = [...steps, { value: settled, because: 'expanded (cheaper)' }];
        expr = settled;
      }
    }
  }

  return steps as RuleSteps;
}

/**
 * The cost gate: a rewrite is kept only if it does not make the expression
 * more expensive. Equal cost is allowed (a reordering into an equivalent form
 * is not progress, but it is not regress either, and the fixpoint loop's
 * dedup guard stops it cycling).
 *
 * This is strict on purpose. The gate used to tolerate growth — 30%, later
 * `min(30%, 10 cost units)` — so that mathematically preferred rewrites that
 * happen to score worse could survive. That tolerance was doing two jobs at
 * once, and it was bad at both:
 *
 * - Instrumenting the gate over the full test suite (1,324 growth attempts)
 *   found the proportional form approving a single rewrite that added
 *   **1,693** cost units, and a chain that walked one expression from cost
 *   7,098 to 10,133 — every step waved through as a "simplification".
 *
 * - 90% of the rewrites living on the tolerance were the generic `expand`
 *   rule, and what it bought was *worse* output: expansion was blowing
 *   factored closed forms apart. Removing the slack restores them —
 *   `Sum(a + d·n)` returns the textbook `(b+1)(a + b·d/2)` instead of a
 *   four-term polynomial, `∫√(1-x²)` regains `½(x√(1-x²) + arcsin x)`, and
 *   `Solve` returns `arccos((x²+1)/(2x))`, which finally agrees with the
 *   guard condition it is reported alongside.
 *
 * A rewrite that genuinely is preferred despite scoring larger does not need
 * a numeric allowance — it declares itself with `purpose: 'transform'`, which
 * bypasses this gate outright (see `simplifyNonCommutativeFunction`). Every
 * such rule now carries the tag; reach for that, not for a tolerance here.
 *
 * When adding a tag, check it actually reaches this gate: the aggregated head
 * dispatcher attributes a pass to the LAST rule that fires, so a tagged rule
 * whose result a later untagged rule re-derives will lose the tag. That is why
 * the `expand` rule declines a negated sum and leaves `-(x+1)` to the tagged
 * `negation` rule.
 */
function isCheaper(
  oldExpr: Expression,
  newExpr: Expression | null | undefined,
  costFunction?: (expr: Expression) => number
): boolean {
  if (newExpr === null || newExpr === undefined) return false;
  if (oldExpr === newExpr) return false;

  if (sameSyntactic(oldExpr, newExpr)) return false;

  const ce = oldExpr.engine;

  costFunction ??= (x) => ce.costFunction(x);

  return costFunction(newExpr) <= costFunction(oldExpr);
}

/**
 * Lift the sub-chain produced by fully simplifying an operand into
 * whole-expression context and append it to `substepsOut`. Only reached when
 * collecting (during `expr.explain()`); the plain `simplify()` path passes
 * `substepsOut === undefined` and never allocates.
 *
 * `build` is the same constructor the branch's return path uses (so lifted
 * intermediate states match how the aggregate value is built); `prefix` is the
 * already-simplified earlier operands and `suffix` the untouched original
 * later operands (operands are processed in order).
 */
function collectOperandSubsteps(
  chain: RuleSteps,
  substepsOut: RuleSteps,
  prefix: readonly Expression[],
  suffix: readonly Expression[],
  build: (ops: Expression[]) => Expression
): void {
  const lift = (v: Expression) => build([...prefix, v, ...suffix]);
  // Skip index 0 (the `'initial'` seed of the operand's own chain).
  for (let i = 1; i < chain.length; i++) {
    const s = chain[i];
    // Flatten a nested `'simplified operands'` aggregate that carries its own
    // substeps: those values are already lifted into this operand's context by
    // the deeper recursion, so re-lift them one level up. A bare
    // `'simplified operands'` step (no substeps) is kept as-is and curated
    // generically upstream.
    const inner =
      s.because === 'simplified operands' && s.substeps ? s.substeps : [s];
    for (const sub of inner) {
      const step: RuleStep = { value: lift(sub.value), because: sub.because };
      if (sub.purpose !== undefined) step.purpose = sub.purpose;
      substepsOut.push(step);
    }
  }
}

/**
 * Fully simplify one operand `x` at position `index` (of `ops`), capturing its
 * lifted sub-chain into `substepsOut` when collecting. `prefix` is the running
 * array of already-simplified operands (indices `< index`). Returns the
 * simplified operand value.
 */
function simplifyOperandCapture(
  x: Expression,
  index: number,
  ops: readonly Expression[],
  prefix: readonly Expression[],
  options: Partial<SimplifyOptions> | undefined,
  substepsOut: RuleSteps | undefined,
  build: (ops: Expression[]) => Expression
): Expression {
  const chain = simplify(x, options);
  if (substepsOut && chain.length > 1)
    collectOperandSubsteps(
      chain,
      substepsOut,
      prefix,
      ops.slice(index + 1),
      build
    );
  return chain.at(-1)!.value;
}

/**
 * The scoped operators whose operand 0 IS the withheld body. `scoped` alone is
 * too coarse to use here: it is also true for the quantifiers (`ForAll`,
 * `Exists`, …), whose operand 0 is the bound-variable/condition and whose body
 * is operand 1, and for `Block`, whose operands are a statement SEQUENCE whose
 * value is the LAST one. Simplifying operand 0 of either would be aiming at
 * the wrong thing. These four are exactly the heads the withholding in
 * `simplifyOperands` exists to protect.
 */
const BINDER_BODY_AT_OP0 = ['Sum', 'Product', 'D', 'Integrate'];

/**
 * True when `expr`'s operand 0 is the withheld body this pass should simplify.
 *
 * `Block` earns a conditional yes: a lambda's body lowers to a single-statement
 * `Block`, so reaching it is the whole point for `Integrate` — but a
 * MULTI-statement `Block` is a sequence whose later statements observe the
 * side effects of earlier ones and whose value is the LAST operand, so operand
 * 0 is not "the body" there and it is left alone.
 */
function hasBodyAtOperand0(expr: Expression): boolean {
  if (BINDER_BODY_AT_OP0.includes(expr.operator)) return true;
  return expr.operator === 'Block' && isFunction(expr) && expr.ops.length === 1;
}

/**
 * Simplify the bodies that the operators in `BINDER_BODY_AT_OP0` withhold from
 * the operand pass, anywhere in `expr`. Returns `undefined` when no body
 * changed, also when a call was replaced (`currentCall()`).
 *
 * A body arrives in one of two shapes: `Sum`/`Product`/`D` hold the raw
 * expression (`n + n`), while `Integrate` holds a function literal
 * (`(x) => x + x`). A literal cannot just be handed to `simplify()` — the
 * `Function` head is lazy and holds its own body in turn — so rebuild it around
 * the simplified inner body, reusing the SAME parameter operands and carrying
 * the original `localScope` across so the binding survives.
 */
function simplifyBinderBodies(
  expr: Expression,
  options: Partial<InternalSimplifyOptions>
): Expression | undefined {
  expr = currentCall(expr);
  if (!isFunction(expr)) return undefined;

  // Ellipsis fold barrier: a function with a direct `ContinuationPlaceholder`
  // operand is a notational object, left untouched by `simplifyExpression`.
  // Repeat that guard here so this pass cannot reach inside one after the main
  // loop has declined it.
  if (expr.ops.some((x) => isContinuationOperand(x))) return undefined;

  if (!expr.isCanonical && bindsReplacedConstant(expr)) return undefined;
  if (solvesForConstant(expr) || pendingFormula(expr)) return undefined;

  const ce = expr.engine;

  const simplifyBody = (body: Expression): Expression | undefined => {
    if (isFunction(body, 'Function')) {
      const inner = body.ops[0];
      if (inner === undefined) return undefined;
      // Do NOT set `noBinderBodyPass` here. A body is a proper subexpression,
      // so descending terminates by structural induction, and the flag would
      // defeat the pass exactly where it is needed: a lambda's body is a
      // `Block`, which is ITSELF a withheld-body operator, so disabling the
      // pass one level down left `∫(x+x)dx` untouched.
      const r = asLiteralBody(inner, simplify(inner, options).at(-1)!.value);
      if (sameSyntactic(r, inner)) return undefined;
      return ce._fn('Function', [r, ...body.ops.slice(1)], {
        scope: body.localScope,
      });
    }
    const r = simplify(body, options).at(-1)!.value;
    return sameSyntactic(r, body) ? undefined : r;
  };

  const isBodyHead = hasBodyAtOperand0(expr);

  let changed = false;
  const ops = expr.ops.map((op, i) => {
    if (i === 0 && isBodyHead) {
      const b = simplifyBody(op);
      if (b !== undefined) {
        changed = true;
        return b;
      }
      return op;
    }
    // Recurse elsewhere so a binder nested inside another expression is
    // reached too.
    const nested = simplifyBinderBodies(op, options);
    if (nested !== undefined) {
      changed = true;
      return nested;
    }
    return op;
  });

  if (!changed) return undefined;

  // Rebuild carrying the original scope. `_fn` for a binder head — its
  // `canonical` handler would re-wrap the function literal (the reason
  // `simplifyOperands` avoids it there) — but the CANONICALIZING constructor
  // for any other ancestor on the path, since replacing an operand of an
  // `Add`/`Multiply`/`List` can change its canonical form (folding, ordering)
  // and `_fn` would return it flagged canonical without re-folding.
  return isBodyHead
    ? ce._fn(expr.operator, ops, { scope: expr.localScope })
    : ce.function(expr.operator, ops, { scope: expr.localScope } as any);
}

function simplifyOperands(
  expr: Expression,
  options?: Partial<SimplifyOptions>,
  // Out-param: when provided (only by `simplifyExpression` during
  // `expr.explain()`), the operand-level sub-chains are lifted and appended
  // here to enrich the `'simplified operands'` aggregate step. When undefined,
  // this function is byte-for-byte the plain simplify path.
  substepsOut?: RuleSteps,
  // Out-param: when provided, each operand that the simplification changed
  // and that holds a kind value is recorded, with the operand as it was
  // written before the simplification. The kind step of
  // `simplifyExpression()` gives these to the hooks of the kinds as the
  // written operands (`withOperandsWrittenBefore()`, `kind-dispatch.ts`).
  writtenBeforeOut?: Map<Expression, Expression>
): Expression {
  if (!isFunction(expr)) return expr;

  // A `Hold` withholds its operand from every rewrite, the constant folding
  // of the lazy branch below included: `Hold(3!)` stays `Hold(3!)`.
  if (expr.operator === 'Hold') return expr;

  // The equation is held as written: simplified alone, the `i^2` of
  // `Solve(i^2 = 4, i)` is `-1`.
  if (solvesForConstant(expr)) return expr;

  const def = expr.operatorDefinition;

  // For scoped functions (Sum, Product, D), use holdMap but simplify non-body operands
  if (def?.scoped === true) {
    // The operands of a formula that is not bound yet (`Integrate(y, i)`,
    // whose integrand is a symbol) are raw: simplified alone, its variable `i`
    // is the imaginary unit.
    if (pendingFormula(expr) && bindsReplacedConstant(expr)) return expr;
    // Use _fn() to bypass canonicalization - operands are already canonical.
    // This avoids triggering handlers like D's canonicalFunctionLiteralArguments
    // which would add extra Function wrappers.
    // The rebuilt expression keeps the local scope of `expr`: the scope holds
    // the binding of the index, and the body is not re-canonicalized, so
    // without it the index in the body is read as a free symbol. With
    // `g(0) = 0.5`, `Sum(k, Limits(k, g(0), 3))` gave `4k`, not 6.
    const build = (o: Expression[]) =>
      carryPendingFormula(
        expr,
        expr.engine._fn(expr.operator, o, { scope: expr.localScope })
      );
    const simplifiedOps: Expression[] = [];
    for (let i = 0; i < expr.ops.length; i++) {
      const x = expr.ops[i];
      // Don't simplify the body (first operand) to allow pattern-matching rules to work
      if (i === 0) simplifiedOps.push(x);
      // Simplify other operands (like Limits)
      else
        simplifiedOps.push(
          simplifyOperandCapture(
            x,
            i,
            expr.ops,
            simplifiedOps,
            options,
            substepsOut,
            build
          )
        );
    }
    return build(simplifiedOps);
  }

  // For non-scoped functions, we need to balance simplification with holdMap semantics

  // First get the operands through holdMap
  const ops = holdMap(expr, (x) => x);

  // Collection literals (List — including the rows of a matrix) are lazy to
  // avoid eager element evaluation, but simplify() should still reach each
  // element. Unlike Add/Multiply, a List has no cross-element simplify rules
  // to interfere with, so simplifying elements independently is safe.
  if (expr.operator === 'List') {
    const build = (o: Expression[]) => expr.engine.function('List', o);
    const simplifiedOps: Expression[] = [];
    for (let i = 0; i < ops.length; i++)
      simplifiedOps.push(
        simplifyOperandCapture(
          ops[i],
          i,
          ops,
          simplifiedOps,
          options,
          substepsOut,
          build
        )
      );
    const changed = simplifiedOps.some((op, i) => !sameSyntactic(op, ops[i]));
    if (!changed) return expr;
    return build(simplifiedOps);
  }

  // For lazy functions (Multiply, Add), only simplify Sum/Product operands
  // and expressions containing constructible trig functions
  // to avoid interfering with their special handling in simplify-rules.
  // Every other operand gets constant folding only (`foldConstants()`), so
  // the rules see `3!` as `6` and `ln(e)` as `1` whatever the rule list.
  // Also simplify Power expressions with negative bases and fractional exponents
  // to ensure proper sign factoring (e.g., (-2x)^{3/5} -> -(2x)^{3/5}).
  //
  // The logical connectives (`And`, `Or`, `Nand`, `Nor`, `Implies`) are lazy
  // too, but only so that they SHORT-CIRCUIT at evaluation
  // (`library/logic.ts`): every parameter is `boolean`, so a held operand is
  // an ordinary boolean expression — never a body, a callback or a binder —
  // and the logic rules (`A ∧ ¬A → False`, absorption, CNF/DNF cleanup) need
  // every operand fully simplified first. They take the ordinary recursive
  // branch below, as they did before they became lazy. The property is read
  // off the signature (`holdsOnlyBooleanOperands`), not off a list of names.
  if (def?.lazy && !holdsOnlyBooleanOperands(def)) {
    const build = (o: Expression[]) => expr.engine.function(expr.operator, o);
    const simplifiedOps: Expression[] = [];
    const full = (x: Expression, i: number) =>
      simplifyOperandCapture(
        x,
        i,
        ops,
        simplifiedOps,
        options,
        substepsOut,
        build
      );
    for (let i = 0; i < ops.length; i++) {
      const x = ops[i];
      if (
        x.operator === 'Sum' ||
        x.operator === 'Product' ||
        containsConstructibleTrig(x) ||
        containsNegatedOddEvenCall(x)
      )
        simplifiedOps.push(full(x, i));
      // A logarithm term is simplified so that like terms cancel: ln(x^3)
      // becomes 3ln(x), so ln(x^3) - 3ln(x) is 0 (`isLogarithmTerm()`).
      else if (isLogarithmTerm(x)) simplifiedOps.push(full(x, i));
      // Simplify Abs operands to enable cancellation
      // (e.g., |xy| -> |x||y| so that |xy| - |x||y| = 0)
      // Also handle Negate(Abs(...)) which appears in subtraction expressions
      else if (x.operator === 'Abs') simplifiedOps.push(full(x, i));
      else if (isFunction(x, 'Negate') && x.op1?.operator === 'Abs')
        simplifiedOps.push(full(x, i));
      // A square root or an n-th root that is a term of a sum is simplified:
      // with `x > 0`, `√(x²) + 1` is `x + 1`, and `x − √(x²)` is 0. A root
      // factor of a product is not: the rules of the product combine it with
      // the other factors (`x·√(x⁵)` is `x^(7/2)`), and a simplified root
      // (`√(x³)` is `|x|·√x`) would keep them apart. The simplified term is
      // kept only when it costs no more than the term as written: `√(x⁵)`
      // alone gives `√x·|x|²`, and a sum keeps `√(x⁵)`.
      // A quotient with a root factor whose radicand divides the denominator
      // is simplified in the same way, so that `√(a·t)/(a·t²)` becomes
      // `1/(t·√(a·t))` and cancels with a term `−1/(t·√(a·t))`
      // (`matchRadicandInDenominator()`).
      // A product or a quotient of powers of one base with a symbolic exponent
      // is simplified in the same way, so that `r^n/r^2` becomes `r^(n-2)` and
      // cancels with a term `-r^(n-2)` (`sameBasePowers()`). It has no cost
      // condition: `a·r^2·r^n` costs less than `a·r^(n+2)`, and the rule of a
      // product that combines them is exempt from the cost check too.
      else if (
        expr.operator === 'Add' &&
        (isRadical(x) ||
          (isFunction(x, 'Negate') && isRadical(x.op1)) ||
          matchRadicandInDenominator(isFunction(x, 'Negate') ? x.op1 : x) !==
            undefined ||
          sameBasePowers(x).length > 0)
      ) {
        const chain = simplify(x, options);
        const term = chain.at(-1)!.value;
        const cost =
          options?.costFunction ??
          ((e: Expression) => e.engine.costFunction(e));
        if (cost(term) <= cost(x) || sameBasePowers(x).length > 0) {
          if (substepsOut && chain.length > 1)
            collectOperandSubsteps(
              chain,
              substepsOut,
              simplifiedOps,
              ops.slice(i + 1),
              build
            );
          simplifiedOps.push(term);
        } else simplifiedOps.push(foldConstants(x));
      }
      // Power expressions with fractional exponents may need sign factoring
      // e.g., (-2x)^{3/5} should become -(2x)^{3/5} for correct real evaluation
      else if (
        isFunction(x, 'Power') &&
        x.op2?.isRational === true &&
        !x.op2.isInteger
      )
        simplifiedOps.push(full(x, i));
      // A quotient by a constant that is not a number literal (`π/(2−√2)`,
      // or `arctan(1/(3+2√2))`) is rationalized at its own node. Without
      // this, the terms of `1/(2−√2) − 1/(2+√2)` keep their radical
      // denominators and do not combine into `√2` (CE-154.2, CE-141.1).
      else if (containsConstantQuotient(x)) simplifiedOps.push(full(x, i));
      // Fold the constant subexpressions of every other operand
      else simplifiedOps.push(foldConstants(x));
    }
    recordWrittenBefore(ops, simplifiedOps, writtenBeforeOut);
    return build(simplifiedOps);
  }

  // For non-lazy, non-scoped functions (e.g., Factorial2, Sqrt, Degrees),
  // recursively simplify operands. This ensures expressions like Factorial2(-1 + 2*3)
  // become Factorial2(5) and Degrees(tan(90-0.000001)) becomes Degrees(tan(89.999999)).
  //
  // EXCEPTION: For Divide expressions, only fold the constant subexpressions
  // but don't do full recursive simplification. This preserves factored polynomial
  // structure for the cancelCommonFactors rule.
  // e.g., (x-1)(x+2)/((x-1)(x+3)) should cancel to (x+2)/(x+3), not expand first.
  // But x^(1+2)/(1+2) should still simplify to x^3/3.
  if (expr.operator === 'Divide') {
    const build = (o: Expression[]) => expr.engine._fn(expr.operator, o);
    const simplifiedOps: Expression[] = [];
    for (let i = 0; i < ops.length; i++) {
      const x = ops[i];
      // A trig-bearing operand gets the full recursion (the same carve-out
      // the Add/Multiply branch above makes): identities such as
      // r·sin²θ + r·cos²θ → r fire only inside the operand, so skipping it
      // left e.g. (r·cosθ)/(r·sin²θ + r·cos²θ) entirely un-simplified even
      // though the denominator alone simplifies. A `Sum` or `Product`
      // operand gets the full recursion too, so that its closed-form rules
      // run (constant folding never iterates a sum). Other operands get
      // constant folding only, preserving factored polynomial structure for
      // the cancelCommonFactors rule.
      // The operand kinds that an `Add` or `Multiply` simplifies fully (an
      // odd or even function of a negated argument, `Ln`, `Abs`, a fractional
      // power) are simplified fully here too: `(Si(1) − Si(−1))/2` needs
      // `Si(−1) → −Si(1)` in its numerator (CE-155.1).
      if (
        containsConstructibleTrig(x) ||
        containsNegatedOddEvenCall(x) ||
        x.operator === 'Sum' ||
        x.operator === 'Product' ||
        x.operator === 'Ln' ||
        x.operator === 'Abs' ||
        (isFunction(x, 'Power') &&
          x.op2?.isRational === true &&
          !x.op2.isInteger)
      )
        simplifiedOps.push(
          simplifyOperandCapture(
            x,
            i,
            ops,
            simplifiedOps,
            options,
            substepsOut,
            build
          )
        );
      // A sum with an `Abs` or root term gets the operand pass of the sum,
      // without the rules of the sum: with `x > 0`, the numerator of
      // `(|x| + 1)/y` becomes `x + 1`, as `|x| + 1` alone does, and the
      // sum is not factored or expanded, so `cancelCommonFactors` still
      // sees it as written (CE-2489).
      else if (hasAbsOrRadicalTerm(x)) {
        // The sub-steps of the pass are values of the sum: lift them into
        // the quotient for `explain()`.
        const steps: RuleSteps | undefined = substepsOut ? [] : undefined;
        const term = foldConstants(simplifyOperands(x, options, steps));
        if (substepsOut && steps!.length > 0)
          collectOperandSubsteps(
            [{ value: x, because: 'initial' }, ...steps!],
            substepsOut,
            simplifiedOps,
            ops.slice(i + 1),
            build
          );
        simplifiedOps.push(term);
      } else simplifiedOps.push(foldConstants(x));
    }
    const changed = simplifiedOps.some((op, i) => !sameSyntactic(op, ops[i]));
    if (!changed) return expr;
    recordWrittenBefore(ops, simplifiedOps, writtenBeforeOut);
    return build(simplifiedOps);
  }

  // Use _fn() since operands are already canonical (simplified above). A
  // call with a free head (`isFreeCallHead()`, `binding-unit.ts`) has no
  // definition for `_fn()` to bind, so it is rebuilt with the free head of
  // `expr`: a node from `_fn()` would not be canonical.
  const build = (o: Expression[]) =>
    isFreeCallHead(expr)
      ? (
          expr as unknown as {
            _withSameBinding(ops: ReadonlyArray<Expression>): Expression;
          }
        )._withSameBinding(o)
      : expr.engine._fn(expr.operator, o);
  const simplifiedOps: Expression[] = [];
  for (let i = 0; i < ops.length; i++) {
    const x = ops[i];
    // A function operand is simplified recursively; a constant one is folded
    // by `simplifyExpression()` at its own node (`√(1+2)` is `√3`).
    if (isFunction(x))
      simplifiedOps.push(
        simplifyOperandCapture(
          x,
          i,
          ops,
          simplifiedOps,
          options,
          substepsOut,
          build
        )
      );
    else simplifiedOps.push(x);
  }
  recordWrittenBefore(ops, simplifiedOps, writtenBeforeOut);
  return build(simplifiedOps);
}

/**
 * Record in `out` each operand of `simplified` that differs from the operand
 * at the same position of `written` and that holds a kind value, with that
 * written operand (the out-param of `simplifyOperands()`). Only an operand
 * that holds a kind value is recorded: a hook of a kind reads it, and such an
 * operand is never a shared number literal or symbol.
 */
function recordWrittenBefore(
  written: ReadonlyArray<Expression>,
  simplified: ReadonlyArray<Expression>,
  out: Map<Expression, Expression> | undefined
): void {
  if (out === undefined || written.length !== simplified.length) return;
  simplified.forEach((x, i) => {
    if (x !== written[i] && holdsKindValue(x)) out.set(x, written[i]);
  });
}

function simplifyExpression(
  expr: Expression,
  rules: BoxedRuleSet,
  options: Partial<InternalSimplifyOptions>,
  steps: RuleSteps
): RuleSteps {
  // Respect the engine deadline (the enclosing `withTimeLimit` span):
  // simplifyExpression is the
  // per-node choke point of the simplification recursion, and each call does
  // a full rule scan, so an unstrided check is cheap relative to the work.
  checkDeadline(expr.engine._deadlineFrame);

  //
  // 1/ If a number or a string, no simplification to do
  //
  if (isNumber(expr) || isString(expr)) return steps;

  //
  // 2/ Simplify a symbol
  //
  if (isSymbol(expr)) {
    const result = replace(expr, rules, {
      recursive: false,
      form: 'canonical',
      useVariations: false,
      refuseRepeatedDraws: true,
    });
    if (result.length > 0) return [...steps, ...result];
    return steps;
  }

  //
  // Ellipsis fold barrier: an `Add`/`Multiply` (or any operator) with a direct
  // `ContinuationPlaceholder` operand is a notational object. Leave it and its
  // operand structure unchanged rather than folding across the elided terms.
  //
  if (isFunction(expr) && expr.ops.some((x) => isContinuationOperand(x)))
    return steps;

  //
  // 3/ Simplify a function expression
  //

  // Simplify the operands...
  // When `expr.explain()` asks for it, collect the operand-level sub-chain so
  // the aggregate `'simplified operands'` step can surface the real rule work
  // it summarizes. `substeps` stays undefined (no allocation) otherwise, and
  // is inert enrichment — the chain length, ordering, and driver logic
  // (`hasSeen`, length comparisons, cycle checks) are unaffected.
  const substeps: RuleSteps | undefined = options.collectSubsteps
    ? []
    : undefined;
  const original = expr;
  const stepsBefore = steps;
  const writtenBefore = new Map<Expression, Expression>();
  const alt = simplifyOperands(expr, options, substeps, writtenBefore);
  const operandsChanged = !sameSyntactic(alt, expr);
  if (operandsChanged) {
    const aggregate: RuleStep =
      substeps && substeps.length > 0
        ? { value: alt, because: 'simplified operands', substeps }
        : { value: alt, because: 'simplified operands' };
    steps = [...steps, aggregate];
    expr = alt;
  }

  // The barrier of the VALUE KINDS (`docs/plans/2026-10-26-value-kinds.md`,
  // section 4.6): at a node whose operator is an arithmetic operator
  // (`RESIDUE_ARITHMETIC`, group 1) or an APPLY SITE of a kind (an operator
  // such as `Sin` that admits a kind value only through the `admittedAs`
  // carrier of the kind, `isApplySiteCall()`), and that holds a kind value
  // at any depth by the non-strict reading (`holdsKindValue()`: a residue
  // class, a value of a kind registered by the host, a symbol declared with
  // a kind type or with a kind arm beside numbers), no rewrite rule applies;
  // only the evaluation through the kind's own hooks and the folding of the
  // kind-free terms run. Every other node (`Equal`, `If`, `Tuple`, …)
  // simplifies as before, after its kind-free operands. The identities of
  // the numbers are wrong for a kind: for a measurement `U` with
  // independent errors, `Sin(U)^2 + Cos(U)^2` is not `1` (`Add` and
  // `Power` are of group 1, `Sin` and `Cos` are apply sites).
  //
  // Arithmetic on residue classes is the job of the evaluate handlers, which
  // know the ring: `ResidueClass(5, 7) + ResidueClass(4, 7)` is
  // `ResidueClass(2, 7)`, and `ResidueClass(1, 5) + ResidueClass(2, 5) + x`
  // is `x + ResidueClass(3, 5)`. When they leave the expression as it is,
  // simplification stops here. The generic rules do not know the ring: they
  // read `c/c` as the integer 1 even when the class `c` has no inverse
  // (`ResidueClass(2, 4)`), and `c - c` as the integer 0. The test looks
  // through every operator (`holdsKindValue()`): `S/S` with
  // `S := Sum(ResidueClass(k, 4), k, 1, 3)` has no value either.
  //
  // The terms of a sum (the factors of a product) with no class are
  // simplified together first, as one sum (product), and then put back
  // beside the terms with a class: `sin²x + cos²x + c` is `1 + c`, then
  // the class `c + 1`. A number literal is kept beside the class, which the
  // residue rules fold it with: simplified with the other factors, the `0` of
  // `0·x·c` would absorb `x` and give the class 0, where evaluation gives
  // `x·ResidueClass(0, n)`.
  if (
    isFunction(expr) &&
    holdsKindValue(expr) &&
    (RESIDUE_ARITHMETIC.includes(expr.operator) || isApplySiteCall(expr))
  ) {
    if (expr.isPure !== true || hasAssignedVariable(expr)) return steps;
    let value: Expression = expr;
    if (expr.operator === 'Add' || expr.operator === 'Multiply') {
      const isFree = (x: Expression) => !isNumber(x) && !holdsKindValue(x);
      const free = expr.ops.filter(isFree);
      if (free.length >= 2) {
        const together = simplify(expr.engine.function(expr.operator, free), {
          ...options,
          noExpansionTrial: true,
        }).at(-1)!.value;
        value = expr.engine.function(expr.operator, [
          together,
          ...expr.ops.filter((x) => !isFree(x)),
        ]);
      }
    }
    // A hook reads in `ops.written[i]` the operand as it was written before
    // the simplification of the operands, as under `evaluate()`: the term
    // `Negate(Celsius(5))` of a difference, not the `Celsius(-5)` that the
    // simplification made of it when the kind gives a value for the
    // negation.
    const folded =
      writtenBefore.size === 0
        ? value.evaluate()
        : withOperandsWrittenBefore(writtenBefore, () => value.evaluate());
    if (sameSyntactic(folded, expr)) return steps;
    return [
      ...steps,
      {
        value: folded,
        because: RESIDUE_ARITHMETIC.includes(expr.operator)
          ? 'residue class arithmetic'
          : 'value kind',
      },
    ];
  }

  // A `NaN` operand at a position whose NaN policy is `propagate` decides
  // the value, as it does for `evaluate()`: `sin(NaN)` simplifies to `NaN`.
  const nanAnswer = propagatedNanOperand(expr) ?? handledNanOperand(expr);
  if (nanAnswer !== undefined)
    return [...steps, { value: nanAnswer, because: 'NaN operand' }];

  // Try to simplify the function expression
  const result = simplifyNonCommutativeFunction(expr, rules, options, steps);

  // A pattern rule (a rule with a `match` pattern, or a compiled one such as
  // a Fungrim identity) expects the canonical spelling of its operands.
  // Simplifying the operands can change that spelling (`-(1/2)·π` becomes
  // `-π/2`, `√(πz/2)` is split into `(√2/2)·√π·√z`), and the pattern then
  // no longer matches. So when the operands changed, also try the pattern
  // rules on the node as it was before, and keep that result when it is
  // cheaper. The other rules are written for simplified operands and are not
  // tried again: measured on 2026-09-24 over the 6,087 distinct `simplify()`
  // inputs of the test suite, trying all rules again made `simplify()` about
  // three times slower and gave worse results (`10!/(3!·7!)` became
  // `Binomial(10, 3)` instead of `120`); trying only the pattern rules had
  // no measurable cost, changed none of those results, and let `simplify()`
  // apply 35 more of the bundled Fungrim identities.
  if (operandsChanged) {
    const patternRules = patternRulesOf(rules);
    if (patternRules.rules.length > 0) {
      const pre = simplifyNonCommutativeFunction(
        original,
        patternRules,
        options,
        stepsBefore
      );
      if (pre.length > stepsBefore.length) {
        const costFn =
          options.costFunction ??
          ((e: Expression) => original.engine.costFunction(e));
        const post = result.length > steps.length ? result : steps;
        if (costFn(pre.at(-1)!.value) < costFn(post.at(-1)!.value)) return pre;
      }
    }
  }

  if (result.length > steps.length) return result;

  // No rule rewrote the node. A constant node is folded to its value here,
  // whatever the rule list: `3!` is `6` and `Determinant([[1,2],[3,4]])` is
  // `-2`, at the top level as well as inside a sum. The conditions are in
  // `foldedConstant()`; a `Sum` or `Product` is never folded, so the value
  // of `Σ_{k=1}^{10^9} k` comes from its closed-form rule, without
  // iterating.
  const folded = foldedConstant(expr);
  if (folded !== undefined)
    return [...steps, { value: folded, because: 'constant folding' }];

  // NOTE: Trying permutations of operands for commutative functions is
  // NOT needed:
  //
  // 1. Pattern-based rules already try permutations via `matchPermutations:
  //    true` (default) which permutes the *pattern* operands to find matches.
  //
  // 2. Most simplification rules (90%+) are functional, not pattern-based.
  //    Functional rules have direct access to operands and can check any
  //    ordering they need.
  //
  // 3. Canonicalization sorts commutative operators during boxing, providing
  //    consistent ordering that most rules rely on.
  //
  // 4. The performance cost would be factorial: 6× for 3 operands, 24× for
  //    4 operands, 720× for 6 operands - far exceeding any benefit.
  //
  // 5. Rules that truly need custom permutation logic
  //    (like factorPerfectSquare) implement it internally with controlled
  //    complexity.

  return steps;
}

/**
 * Whether evaluating the operand `x` can have an effect, or give an error:
 * it is not pure (`g(1)` for a function `g` that is not pure), or its type
 * is `error` or `never` (`RuntimeError("boom")`). `evaluate()` evaluates
 * the operands of an operator that is not lazy before it applies the NaN
 * policy: such an operand then runs its effect, or its error is the value
 * (`Arctan2(NaN, RuntimeError("boom"))` evaluates to the error). A value
 * of `NaN` from `simplify()` would drop the effect or the error.
 */
function operandMayActOrFail(x: Expression): boolean {
  return x.isPure !== true || x.type.matches('error');
}

/**
 * The value of a function expression that has a `NaN` number-literal
 * operand at a position whose NaN policy is `propagate`, or
 * `undefined` when no such operand decides the value.
 *
 * This applies to `simplify()` the NaN-policy step of evaluation
 * (`BoxedFunction.evaluate()` in `boxed-function.ts`), with the same
 * exclusions: a lazy operator and a user-defined function handle their own
 * operands, and a broadcastable operator with a collection operand applies
 * the policy to each element. Only number literals are read, not the value
 * of a symbol, because `simplify()` does not substitute assigned values. A
 * position whose policy is `reject` leaves the expression to `evaluate()`,
 * which reports the error. An operand that can have an effect or give an
 * error (`operandMayActOrFail()`) leaves the expression to `evaluate()`
 * too. The answer is `NaN`.
 */
function propagatedNanOperand(expr: Expression): Expression | undefined {
  if (!isFunction(expr)) return undefined;
  const ops = expr.ops;
  if (!ops.some((x) => isNumber(x) && x.isNaN === true)) return undefined;
  if (ops.some((x) => operandMayActOrFail(x))) return undefined;
  const def = expr.operatorDefinition;
  if (!def || def.lazy === true || def.isUserFunctionDefinition)
    return undefined;
  if (hasMappedCollection(def, ops)) return undefined;
  let sawPropagate = false;
  for (let i = 0; i < ops.length; i++) {
    const x = ops[i];
    if (!isNumber(x) || x.isNaN !== true) continue;
    const policy = def.resolvedNanBehaviorAt(i);
    if (policy === 'reject') return undefined;
    if (policy === 'propagate') sawPropagate = true;
  }
  return sawPropagate ? expr.engine.NaN : undefined;
}

/**
 * The value of a function expression that has a `NaN` number-literal
 * operand at a position whose NaN policy is `inert` or `handle`, when the
 * operator's own `evaluate` handler answers `NaN` for it. Otherwise
 * `undefined`.
 *
 * Under such a policy the framework does not decide the value: the handler
 * reads the `NaN` operand itself. `Max` and `Min` are of this kind:
 * `Max(x, NaN)` evaluates to `NaN`, whatever `x` holds. Without this step,
 * `simplify()` left `Max(x, NaN)` unchanged while `evaluate()` answered
 * `NaN`.
 *
 * The handler is called on the operands as they are (canonical, not
 * evaluated), without substituting the value of a symbol, because
 * `simplify()` does not substitute assigned values. Only a `NaN` answer is
 * kept, and any other answer is left to `evaluate()`. A handler that answers
 * `NaN` while an operand is still a symbol may do so because it did not
 * read the symbol as a number: `Hypot(w, NaN)` is `NaN` for a symbol `w`,
 * but `+∞` when `w` holds `+∞`. So the answer is kept only when the handler
 * also answers `NaN` with each operand that is not a number literal
 * replaced by `+∞`, `−∞`, `0` and `1`. The library handlers that own a
 * `NaN` operand as an absent datum (`Max`, `Min`, the statistics
 * aggregates) answer `NaN` whatever the other operands are. The exclusions
 * are those of `propagatedNanOperand()`, including a `NaN` at a `reject`
 * position (left to `evaluate()`, which reports the error) and an operand
 * that can have an effect or give an error, plus an operator that is not
 * pure, whose handler must not run outside an evaluation. A cancellation
 * (a deadline, an abort) is passed on; any other failure of the handler,
 * including the recursion limit or the iteration limit
 * (`isEvaluationLimit()`), leaves the expression as it is.
 */
function handledNanOperand(expr: Expression): Expression | undefined {
  if (!isFunction(expr)) return undefined;
  const ops = expr.ops;
  if (!ops.some((x) => isNumber(x) && x.isNaN === true)) return undefined;
  const def = expr.operatorDefinition;
  if (
    !def ||
    def.lazy === true ||
    def.isUserFunctionDefinition ||
    !def.pure ||
    typeof def.evaluate !== 'function'
  )
    return undefined;
  // The handler can evaluate an operand (`Max` reads the elements of a
  // `Map`), so an operand that can have an effect or give an error must not
  // reach it here.
  if (ops.some((x) => operandMayActOrFail(x))) return undefined;
  if (hasMappedCollection(def, ops)) return undefined;
  let handledAt = false;
  for (let i = 0; i < ops.length; i++) {
    const x = ops[i];
    if (!isNumber(x) || x.isNaN !== true) continue;
    const policy = def.resolvedNanBehaviorAt(i);
    if (policy === 'reject') return undefined;
    if (policy === 'inert' || policy === 'handle') handledAt = true;
  }
  if (!handledAt) return undefined;
  const ce = expr.engine;
  const answer = (operands: ReadonlyArray<Expression>) => {
    try {
      const value = def.evaluate!(operands, {
        numericApproximation: false,
        engine: ce,
        materialization: false,
        expression: expr,
        effects: ce.effects,
      });
      return value !== undefined && isNumber(value) && value.isNaN === true
        ? value
        : undefined;
    } catch (e) {
      if (e instanceof CancellationError && !isEvaluationLimit(e)) throw e;
      return undefined;
    }
  };
  const result = answer(ops);
  if (result === undefined) return undefined;
  // The answer must not depend on the value of an operand that is not a
  // number literal. A handler can give an infinity precedence over `NaN`:
  // `Hypot(+∞, NaN)` is `+∞`, but `Hypot(w, NaN)` answers `NaN` while `w`
  // is a symbol, whatever value `w` holds. So the handler is also asked with
  // each such operand replaced by `+∞`, `−∞`, `0` and `1`, and the answer
  // is kept only when each of these is `NaN` too.
  if (ops.some((x) => !isNumber(x))) {
    const probes = [ce.PositiveInfinity, ce.NegativeInfinity, ce.Zero, ce.One];
    for (const value of probes)
      if (answer(ops.map((x) => (isNumber(x) ? x : value))) === undefined)
        return undefined;
  }
  return result;
}

/**
 * The definition of `name` in the system scope, where the standard library
 * is installed, or `undefined` when the library does not define the name.
 */
function libraryDefinition(ce: Expression['engine'], name: string) {
  return ce._evalContextStack[0]?.lexicalScope.bindings.get(name);
}

/**
 * True when `x` is an occurrence of a shadowed library name: a call of a
 * name that the library defines as a function, when the call is not bound to
 * the library operator (`isLibraryOperator()`), or a symbol of a name that
 * the library defines as a constant, when the symbol does not denote the
 * library value (`isShadowedSymbol()`). The test reads the definition that
 * the node is bound to, so it is correct for a node made in another scope
 * than the current one: a call of a user `Sqrt` made in a scope that is
 * popped is still an occurrence, and a call of the library `Sqrt`
 * simplified in a scope that declares a user `Sqrt` is not.
 *
 * A node whose name is in `locals`, the library names that a local scope
 * around it in the simplified expression shadows (a parameter `Sin` of a
 * function literal), is an occurrence, whatever its definition: a node with
 * no definition reads the local binding, and a node bound to the library
 * operator there was made outside the local scope, and reads the local
 * binding when its MathJSON is boxed again. For a node with no definition
 * and another name, the current scope decides (the fallback of
 * `isLibraryOperator()` and `isShadowedSymbol()`). A qualified name
 * (`isQualifiedName()`), such as the base that `Exp` makes, is never an
 * occurrence: its MathJSON names the library constant.
 *
 * A call of the library operator with a spread argument is an occurrence too
 * (`isOpaqueSpreadCall()`).
 */
function isShadowedOccurrence(
  x: Expression,
  locals: ReadonlySet<string>
): boolean {
  if (isSymbol(x)) {
    if (isQualifiedName(x)) return false;
    const def = libraryDefinition(x.engine, x.symbol);
    if (!isValueDef(def) || !def.value.isConstant) return false;
    if (locals.has(x.symbol)) return true;
    return isShadowedSymbol(x);
  }
  if (!isFunction(x)) return false;
  if (!isOperatorDef(libraryDefinition(x.engine, x.operator))) return false;
  if (locals.has(x.operator)) return true;
  return !isLibraryOperator(x) || isOpaqueSpreadCall(x);
}

/**
 * True when no rule can read the operands of the call `x`, because one of them
 * is a spread argument, which stands for any number of operands: read as one
 * operand, `Multiply(...xs)` is `...xs`, and its square is `Power(...xs, 2)`.
 * A call of a lazy operator is excluded, because it can hold its operands as
 * written (`Hold`), but not one of `LAZY_OPERATORS_OF_VALUES`. A `Sequence` is
 * not a call: its operands are operands of the call around it.
 */
function isOpaqueSpreadCall(x: Expression): boolean {
  if (x.operator === 'Sequence' || !holdsSpreadArgument(x)) return false;
  return (
    x.operatorDefinition?.lazy !== true ||
    LAZY_OPERATORS_OF_VALUES.has(x.operator)
  );
}

/** The lazy operators whose operands are values, and that have a rule which
 * replaces a call with one operand by this operand, or by its negation. */
const LAZY_OPERATORS_OF_VALUES: ReadonlySet<string> = new Set([
  'Add',
  'Multiply',
  'And',
  'Or',
  'Nand',
  'Nor',
]);

/**
 * True when `expr` can have an occurrence of a shadowed library name (see
 * `isShadowedOccurrence()`): a node bound to another definition than the
 * library one, or a node with a library name and no definition, which only
 * `mapShadowedOccurrences()` can decide, because it reads the local scopes
 * of `expr`, or a function literal or a local scope that binds a library
 * name, or a call with a spread argument. This search makes no allocation, and
 * it is done on each call of `simplify()`, where the usual answer is false.
 */
function mayHaveShadowedOccurrence(expr: Expression): boolean {
  if (isSymbol(expr)) {
    if (expr.valueDefinition !== undefined)
      return isShadowedOccurrence(expr, NO_NAMES);
    const def = libraryDefinition(expr.engine, expr.symbol);
    return isValueDef(def) && def.value.isConstant === true;
  }
  if (!isFunction(expr)) return false;
  if (isOperatorDef(libraryDefinition(expr.engine, expr.operator))) {
    if (
      expr.operatorDefinition === undefined &&
      expr.valueDefinition === undefined
    )
      return true;
    if (!isLibraryOperator(expr)) return true;
    if (isOpaqueSpreadCall(expr)) return true;
  }
  const ce = expr.engine;
  if (expr.operator === 'Function')
    for (const operand of expr.ops.slice(1)) {
      const p = optionalParameterTarget(operand);
      if (isSymbol(p) && libraryDefinition(ce, p.symbol) !== undefined)
        return true;
    }
  const local = expr.localScope;
  if (local !== undefined)
    for (const name of local.bindings.keys())
      if (libraryDefinition(ce, name) !== undefined) return true;
  return expr.ops.some(mayHaveShadowedOccurrence);
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** The definition that the occurrence `x` is bound to, or `undefined` for
 * a node with no definition. Two occurrences of a name with different
 * definitions are two different functions or constants. */
function occurrenceDefinition(x: Expression): object | undefined {
  if (isSymbol(x)) return x.valueDefinition;
  return x.operatorDefinition ?? x.valueDefinition;
}

/**
 * True when operand `i` of `expr` binds a name, and is not a use of the
 * name: a parameter of a function literal, or the name that a `Declare` or
 * an `Assign` defines. A library constant name, such as `Pi`, can be a
 * parameter or a block local, and it must stay a name in these operands.
 */
function isBindingOperand(expr: Expression, i: number): boolean {
  if (expr.operator === 'Function') return i > 0;
  return i === 0 && (expr.operator === 'Declare' || expr.operator === 'Assign');
}

/**
 * `expr` with the operands `ops`.
 *
 * A function literal and an expression with a local scope (a block, a sum)
 * keep their local scope, and are not canonicalized again: the canonical
 * handler of `Function` would wrap the body again, and the canonical form
 * of a body is made in its own scope. An expression with an operand that is
 * not canonical (the index of `Limits`, which stays raw) is not
 * canonicalized again either: that operand would be canonicalized outside
 * its scope. Other canonical expressions are canonicalized again, because a
 * new operand can change their canonical form (the order of the operands).
 *
 * The new node is bound to the definition of `expr` (`withCallableBinding()`),
 * not to the definition that its name has in the current scope: a call of the
 * library `Sqrt` simplified in a scope that declares a user `Sqrt` stays a
 * call of the library `Sqrt`.
 */
function withOperands(expr: Expression, ops: Expression[]): Expression {
  return carryPendingFormula(
    expr,
    withCallableBinding(expr, () => rebuildWithOperands(expr, ops))
  );
}

/** Give `copy`, a node rebuilt from `expr`, the record that binds a pending
 * formula (`deferFormula()`), and return it. A formula such as
 * `Integrate(y, i)`, whose integrand is a symbol, is bound when it is
 * evaluated, by the record of its node. */
function carryPendingFormula(expr: Expression, copy: Expression): Expression {
  const bind = formulaBinder(expr);
  if (bind !== undefined && !pendingFormula(copy)) deferFormula(copy, bind);
  return copy;
}

function rebuildWithOperands(expr: Expression, ops: Expression[]): Expression {
  const ce = expr.engine;
  if (
    expr.operator === 'Function' ||
    expr.localScope !== undefined ||
    ops.some((x) => !(x.isCanonical || x.isStructural))
  )
    return ce._fn(expr.operator, ops, {
      scope: expr.localScope,
      canonical: expr.isCanonical,
    });
  if (expr.isCanonical) return ce.function(expr.operator, ops);
  return ce.function(expr.operator, ops, { form: 'structural' });
}

/**
 * The local binding of an occurrence, in the walk of
 * `mapShadowedOccurrences()`.
 *
 * `scope` is the innermost local scope that binds the name. `variable`
 * identifies the variable that the occurrence denotes: two occurrences of a
 * name with the same `variable` are the same variable for a rule. It is
 * `scope`, except in a node whose value is a function of the variable that it
 * binds (`pointVariableNames()`): a `D`, a `Series`, and an `Integrate` with
 * no bounds. In `Sum(D(i^2, i), Limits(i, 1, 3))`, the `D` has a scope of its
 * own for `i`, but each term is the derivative at the index `i`, so the
 * variable of the `D` is the index of the sum.
 */
type LocalBinder = {
  scope: NonNullable<Expression['localScope']>;
  variable: NonNullable<Expression['localScope']>;
};

/** Whether `name`, which a node binds, is in scope in its operand `i`.
 * `sites` are the binding sites of the node. A name that is not at a site (a
 * local of a `Block`) is in scope in each operand. */
function isBoundInOperand(
  sites: ReturnType<typeof declaredBinders>,
  name: string,
  i: number
): boolean {
  return !sites?.visibleFrom.has(name) || binderBoundAt(sites, name, i);
}

/**
 * `expr`, with each occurrence of a shadowed library name replaced by the
 * value that `f` returns for it. When `f` returns `undefined`, the
 * occurrence is kept.
 *
 * An occurrence is a call of a name that the library defines as a function,
 * when the call is not bound to the library operator, or a symbol of a name
 * that the library defines as a constant (such as `Pi`), when the symbol
 * does not denote the library value (`isShadowedOccurrence()`). Other names
 * are not occurrences, because no library identity applies to them: a user
 * variable named `N` is not a call of the library function `N`, and a user
 * variable named `m` or `s` replaces a library unit symbol (the meter, the
 * second), which is not a constant.
 *
 * The operands of a call occurrence are searched for other occurrences
 * first, and `f` receives these operands, with their occurrences replaced,
 * as its last argument. When `f` returns `undefined` for a call, the call is
 * kept: a caller that only searches returns `undefined` for each occurrence.
 * The result then differs from `expr` only where a call boxed against a
 * definition that changed is replaced (`currentCall()`).
 *
 * A node is an occurrence by the definition it is bound to, or by its name
 * when `locals` has it (see `isShadowedOccurrence()`). `locals` holds the
 * library names that the local scopes around the node shadow: inside a
 * function literal, its
 * parameters with a library name are added, and inside an expression with
 * a local scope (a function body, a block), the library names that the
 * bindings of this scope shadow are added (`libraryNamesShadowedIn()`).
 * These local scopes are not in the current scope chain while the
 * expression is simplified, so the current scope cannot decide for such a
 * node.
 *
 * `f` also receives the innermost local scope that contains the occurrence,
 * and the local binding in `expr` of its name (`LocalBinder`, `undefined`
 * when no local scope in `expr` binds it). A nested scope that does not bind
 * the name reads the same binding as the scope around it: in
 * `Sum(Sin(Sum(k, Limits(k, 1, i))), Limits(i, 0, n))`, the `i` in the inner
 * bound is the index of the outer sum. An operand that is outside the scope
 * of a name that `expr` binds also reads the binding around `expr`
 * (`isBoundInOperand()`): in `Sum(Sum(i, Limits(i, 1, i)), Limits(i, 0, n))`,
 * the upper bound of the inner sum is the index of the outer sum.
 *
 * `points` is set when `expr` is the function literal that holds the
 * integrand of an integral with no bounds, or the block that is the body of
 * this literal (the scope of the block binds the parameters). It holds the
 * variables of the integral, which the literal does not bind again
 * (`LocalBinder`). Only this function sets it.
 */
function mapShadowedOccurrences(
  expr: Expression,
  locals: ReadonlySet<string>,
  scope: Expression['localScope'],
  binders: ReadonlyMap<string, LocalBinder>,
  f: (
    x: Expression,
    scope: Expression['localScope'],
    binder: LocalBinder | undefined,
    ops?: Expression[]
  ) => Expression | undefined,
  points?: ReadonlySet<string>
): Expression {
  expr = currentCall(expr);
  const ce = expr.engine;
  if (isSymbol(expr)) {
    if (!isShadowedOccurrence(expr, locals)) return expr;
    return f(expr, scope, binders.get(expr.symbol)) ?? expr;
  }
  if (!isFunction(expr)) return expr;
  const isCall = isShadowedOccurrence(expr, locals);

  const local = expr.localScope;
  const pointNames = points ?? pointVariableNames(expr);
  let inner = locals;
  let innerBinders = binders;
  const added = new Set<string>();
  const add = (name: string) => {
    if (libraryDefinition(ce, name) === undefined) return;
    added.add(name);
    if (!inner.has(name)) {
      if (inner === locals) inner = new Set(locals);
      (inner as Set<string>).add(name);
    }
    if (local === undefined) return;
    if (innerBinders === binders) innerBinders = new Map(binders);
    const outer = pointNames?.has(name) ? binders.get(name) : undefined;
    (innerBinders as Map<string, LocalBinder>).set(name, {
      scope: local,
      variable: outer?.variable ?? local,
    });
  };
  if (expr.operator === 'Function')
    for (const operand of expr.ops.slice(1)) {
      // A parameter with a default value is read inside its `Optional`.
      const p = optionalParameterTarget(operand);
      if (isSymbol(p)) add(p.symbol);
    }
  if (local !== undefined)
    for (const name of libraryNamesShadowedIn(ce, local)) add(name);

  // The walk of an operand `op`, or of an operand of a clause, that is
  // outside the scope of the names `outside`: these names have the meaning
  // that they have around `expr`.
  const walk = (op: Expression, outside: readonly string[]): Expression => {
    let names = inner;
    let opBinders = innerBinders;
    if (outside.length > 0) {
      names = new Set(inner);
      opBinders = new Map(innerBinders);
      for (const name of outside) {
        if (!locals.has(name)) (names as Set<string>).delete(name);
        const binder = binders.get(name);
        if (binder === undefined)
          (opBinders as Map<string, LocalBinder>).delete(name);
        else (opBinders as Map<string, LocalBinder>).set(name, binder);
      }
    }
    // The literal of an integrand, then the block that is its body
    const isIntegrand =
      (expr.operator === 'Integrate' && op.operator === 'Function') ||
      (expr.operator === 'Function' && op.operator === 'Block');
    return mapShadowedOccurrences(
      op,
      names,
      local ?? scope,
      opBinders,
      f,
      isIntegrand ? pointNames : undefined
    );
  };

  const sites = added.size === 0 ? undefined : declaredBinders(expr, 'post');
  let changed = false;
  const ops = expr.ops.map((op, i) => {
    if (isBindingOperand(expr, i)) return op;
    const outside = [...added].filter(
      (name) => !isBoundInOperand(sites, name, i)
    );
    const own = ownIndexClauseAt(expr, i, sites);
    let r: Expression;
    if (
      own !== undefined &&
      isFunction(op) &&
      !isShadowedOccurrence(op, inner)
    ) {
      const clauseOps = op.ops.map((x, j) =>
        walk(
          x,
          own.outside(j)
            ? [...outside, ...own.names.filter((name) => added.has(name))]
            : outside
        )
      );
      r = clauseOps.every((x, j) => x === op.ops[j])
        ? op
        : withOperands(op, clauseOps);
    } else r = walk(op, outside);
    if (r !== op) changed = true;
    return r;
  });
  if (isCall) {
    const r = f(expr, scope, binders.get(expr.operator), ops);
    if (r !== undefined) return r;
  }
  return changed ? withOperands(expr, ops) : expr;
}

/** True when `expr` has an occurrence of a shadowed library name (see
 * `mapShadowedOccurrences()`). A node whose name is in `names` is an
 * occurrence, whatever its definition. */
function hasShadowedOccurrence(
  expr: Expression,
  names: ReadonlySet<string> = NO_NAMES
): boolean {
  if (names.size === 0 && !mayHaveShadowedOccurrence(expr)) return false;
  let found = false;
  mapShadowedOccurrences(expr, names, undefined, new Map(), () => {
    found = true;
    return undefined;
  });
  return found;
}

/**
 * Simplify `expr` with each occurrence of a shadowed library name replaced
 * by an opaque name, then put the occurrences back in each step. Return
 * `undefined` when `expr` has no such occurrence, which is the usual case.
 * See `mapShadowedOccurrences()` for what an occurrence is.
 *
 * The standard rules, the Fu transformations and the `trig` strategy are
 * identities of the library functions. They select a function by its name,
 * also when the call is an operand of a sum or a product:
 * `sin(x)² + cos(x)² → 1`, `sin(0) → 0`, `√x·√x → x`. With a user
 * definition `Sin(t) := t + 1`, these identities are false for a call of
 * `Sin`.
 *
 * In a call, only the name of the function is replaced: `Sin(k)` becomes
 * `_shadowed1(k)`, where `_shadowed1` is an operator with no definition
 * other than its signature. No rule selects this name, and the operator
 * has no `evaluate` handler, no special values and no flags (it is not
 * commutative, idempotent or an involution), so no identity of the library
 * function applies to its calls. The rewrites that are true for every
 * function still apply: `Sin(x)·Sin(x)` becomes `Sin(x)²`, and the calls in
 * `Sin(x)² + Sin(x)` keep their number. The arguments stay visible, so the
 * rules see on which variables a call depends: in `Sum(Sin(k), (k, 1, n))`
 * the summand depends on the index `k`, and the sum is not done as the sum
 * of a constant. A shadowed constant (a user `Pi`) has no arguments, so it
 * is replaced by an opaque symbol.
 *
 * The calls of a name with the same binding get the same operator, and the
 * constants of a name with the same binding get the same symbol, so the rules
 * see that they are equal, and that a factor depends on the index of a sum also
 * when it reads the index in a nested scope. The variable of a `D`, of a
 * `Series` or of an integral with no bounds, inside a node that binds the same
 * name, is the variable of that node, and gets its symbol (`LocalBinder`):
 * `Sum(D(i^2, i), Limits(i, 1, 3))` is not the sum of a constant. During the
 * simplification, a scope that binds the constant also binds its opaque symbol,
 * to the same definition. An occurrence with another binding
 * gets another name (a parameter `Sin` and a global user function `Sin`). The
 * result type of an operator is the type of its calls (`unknown` when the calls
 * have different types), and each symbol has the type of its constant, so a rule
 * that reads the sign or the domain of a value still applies. The opaque names
 * are declared in a scope that is discarded after the simplification, and the
 * returned steps do not contain them.
 *
 * A call bound to the library operator is not an occurrence, also when a
 * user definition in the current scope chain shadows its name: the library
 * rules apply to it. But a rule builds the calls of its result by name
 * (`sin(x + π)² → sin(x)²`), and in the current scope chain such a name
 * reads the user definition. So the simplification is done in a scope where
 * each library name that the current scope chain shadows is bound to its
 * library definition again (as `withBorrowedBinding()`, `binders.ts`,
 * does for one name). The occurrences are opaque names there, so this
 * binding does not change them.
 */
function simplifyShadowedCallsMasked(
  expr: Expression,
  options: Partial<InternalSimplifyOptions> | undefined,
  steps: RuleSteps
): RuleSteps | undefined {
  const ce = expr.engine;
  // The library names that a user definition in the current scope chain
  // shadows, with their library definitions. A name that a caller-supplied
  // library defined reads its library definition already.
  const system = ce._evalContextStack[0]?.lexicalScope;
  const borrowed: [string, BoxedDefinition][] = [];
  for (const name of shadowedLibraryNames(ce)) {
    const library = system?.bindings.get(name);
    if (library !== undefined && ce.lookupDefinition(name) !== library)
      borrowed.push([name, library]);
  }
  // In the usual case, the current scope chain shadows no library name, no
  // node is bound to another definition than the library one, and no node
  // is unbound: skip the search.
  if (borrowed.length === 0 && !mayHaveShadowedOccurrence(expr))
    return undefined;

  // An occurrence is identified by its name, by whether it is a call, by
  // the definition it is bound to, and by the local scope that binds its
  // name.
  type Occurrence = {
    name: string;
    isCall: boolean;
    def: object | undefined;
    binder: LocalBinder | undefined;
    /** The innermost local scope of the first occurrence: the name has the
     * same definition there as in each other occurrence. */
    scope: Expression['localScope'];
    /** The first occurrence: the constant symbol, or a call */
    value: Expression;
    /** The types of the occurrences */
    types: Set<string>;
    /** The opaque name */
    mask?: string;
    /** For a constant, the opaque symbol */
    symbol?: Expression;
  };
  const isUnbound = (x: Expression): boolean =>
    isSymbol(x) && x.valueDefinition === undefined;
  const found: Occurrence[] = [];
  const indexOf = (x: Expression, binder: LocalBinder | undefined) => {
    const isCall = isFunction(x);
    const name = isCall ? x.operator : isSymbol(x) ? x.symbol : '';
    const def = occurrenceDefinition(x);
    return found.findIndex(
      (o) =>
        o.binder?.scope === binder?.scope &&
        // One node can be an operand of two sums, with the index of each
        // as its variable.
        o.binder?.variable === binder?.variable &&
        o.isCall === isCall &&
        o.name === name &&
        o.def === def
    );
  };
  const current = mapShadowedOccurrences(
    expr,
    NO_NAMES,
    undefined,
    new Map(),
    (x, scope, binder) => {
      const i = indexOf(x, binder);
      if (i >= 0) found[i].types.add(x.type.toString());
      else
        found.push({
          name: isFunction(x) ? x.operator : isSymbol(x) ? x.symbol : '',
          isCall: isFunction(x),
          def: occurrenceDefinition(x),
          binder,
          scope,
          value: x,
          types: new Set([x.type.toString()]),
        });
      return undefined;
    }
  );
  if (found.length === 0 && borrowed.length === 0) return undefined;

  // A call whose function was replaced by one that refuses the operands is an
  // error, and an expression that is not valid is not simplified.
  if (!current.isValid) {
    steps.push({ value: current, because: 'simplified operands' });
    return steps;
  }

  // The occurrences that get one opaque name. The constants of a name that
  // denote the same variable (`LocalBinder.variable`) are one group, also when
  // each reads the variable in a scope of its own: the two `i` of
  // `Sum(D(i^2, i), Limits(i, 1, 3))`, in the body and in the clause. A rule
  // finds by name that the body depends on the index.
  const groups: Occurrence[][] = [];
  for (const o of found) {
    const group =
      o.isCall || o.binder === undefined
        ? undefined
        : groups.find(
            ([x]) =>
              !x.isCall &&
              x.name === o.name &&
              x.binder?.variable === o.binder!.variable
          );
    if (group === undefined) groups.push([o]);
    else group.push(o);
  }

  // The name of each opaque operator or symbol is not used in `expr` and has
  // no definition in the current scope chain. The name of a symbol starts with
  // the name of its constant (`prefix`), not with `_`: `subs()` reads a symbol
  // that starts with `_` as a wildcard, and replaces it in `D(_x^2, _x)`, where
  // a variable is replaced at a point (`pointEntries()`, `boxed-function.ts`).
  const used = new Set(expr.symbols);
  let count = 0;
  const freshName = (prefix: string) => {
    for (;;) {
      const name = `${prefix}_shadowed${++count}`;
      if (!used.has(name) && ce.lookupDefinition(name) === undefined)
        return name;
    }
  };

  // A call with the operator `name`, canonical or structural like `like`
  const call = (name: string, ops: Expression[], like: Expression) =>
    like.isCanonical
      ? ce._fn(name, ops)
      : ce.function(name, ops, { form: 'structural' });

  const occurrences = new Map<string, Occurrence[]>();
  // The local scopes of `expr` that bind an opaque name during the
  // simplification
  const aliases: [LocalBinder['scope'], string][] = [];
  let inner: RuleSteps | undefined;
  ce.pushScope();
  const maskScope = ce.context.lexicalScope;
  try {
    for (const group of groups) {
      const isCall = group[0].isCall;
      const types = new Set(group.flatMap((o) => [...o.types]));
      // A type that `declare` does not accept, or that makes a function
      // definition for a constant, is replaced by `unknown`.
      const type = types.size === 1 ? [...types][0] : 'unknown';
      for (const t of [type, 'unknown']) {
        const name = freshName(isCall ? '' : group[0].name);
        try {
          if (isCall) ce.declare(name, { signature: `(any*) -> ${t}` });
          else ce.declare(name, { type: t });
        } catch {
          continue;
        }
        let symbol: Expression | undefined;
        if (!isCall) {
          symbol = ce._bindingSymbol(name, maskScope);
          if (symbol === undefined) continue;
        }
        for (const o of group) {
          o.mask = name;
          o.symbol = symbol;
          // An occurrence that is not bound (an operand of `Hold`, the
          // variable of `Integrate(y, i)`) gets a symbol that is not bound, so
          // that `constantIn()` can tell the two apart.
          if (!isCall && isUnbound(o.value)) {
            o.symbol = ce.symbol(name, { canonical: false });
            continue;
          }
          // The scope that binds the constant binds the opaque name to the
          // same definition, so that a rule that evaluates the masked
          // expression sets the opaque index of a sum in the scope of the sum.
          // Without this binding, the value was set in `maskScope`, and the
          // index kept it after the sum.
          const scope = o.binder?.scope;
          const def = scope?.bindings.get(o.name);
          if (scope === undefined || !isValueDef(def)) continue;
          scope.bindings.set(name, def);
          aliases.push([scope, name]);
          o.symbol = ce._bindingSymbol(name, scope) ?? symbol;
        }
        occurrences.set(name, group);
        break;
      }
    }
    if (found.every((o) => o.mask !== undefined)) {
      const masked = mapShadowedOccurrences(
        expr,
        NO_NAMES,
        undefined,
        new Map(),
        (x, _scope, binder, ops) => {
          const o = found[indexOf(x, binder)];
          return ops === undefined ? o.symbol : call(o.mask!, ops, x);
        }
      );
      // The borrowed bindings are set after the masked expression is made.
      // The walk above decides again which nodes are occurrences, and for a
      // node with no definition (a raw operand of a lazy operator, such as
      // the operand of `ReleaseHold`), it reads the current scope. With a
      // borrowed binding, a raw call of a user `Sin` would read the library
      // `Sin` there, and would not be masked, although the first walk, in
      // the scope of the caller, found it.
      //
      // The scope of the chain that holds a borrowed binding is its home, and
      // it is marked before the binding is set here: a call bound to it in this
      // scope would mark this scope, which would then stay alive for as long as
      // the definition (see `withBorrowedBinding()`).
      for (const [name, library] of borrowed) {
        if (system !== undefined && !hasCallableHome(library))
          markCallableHome(library, system);
        maskScope.bindings.set(name, library);
        if ('operator' in library) markBorrowedOperator(maskScope, name);
      }
      inner = simplify(masked, {
        ...options,
        shadowedCallsMasked: true,
        shadowedNames: new Set(borrowed.map(([name]) => name)),
      });
    }
  } finally {
    for (const [scope, name] of aliases) scope.bindings.delete(name);
    // The scope borrows the library definitions: popping it must not
    // dispose them.
    for (const [name] of borrowed) maskScope.bindings.delete(name);
    ce.popScope();
  }
  if (inner === undefined) return undefined;

  // A call of an opaque operator is made again with the original name, in
  // the local scope of the occurrence, so that the name has the same
  // definition as in the occurrence (a parameter `Sin`). A call bound to a
  // definition that the current scope does not read (a user `Sqrt` of a
  // scope that was popped) is bound to that definition again
  // (`withCallableBinding()`).
  //
  // `scopes` are the local scopes around `x`, the innermost last. The
  // constants of a group can be bound in different scopes: in
  // `Sum(D(i^2, i), Limits(i, 1, 3))`, a symbol in the `D` gets the constant
  // bound in the scope of the `D`, and a symbol outside it the index of the
  // sum. When no scope around `x` binds a constant of the group (a rule
  // removed the scope), the symbol gets the outermost constant.
  //
  // A rule can also make a binder during the simplification, whose scope binds
  // the opaque name: a sum of one term puts its index in the bound of
  // `Sum(i^3 + y, Limits(i, 1, i))`, and makes the inner sum again. This scope
  // gets the name of the constant in place of the opaque name.
  //
  // A symbol that is not bound gets a constant that is not bound, and a bound
  // symbol a bound constant, when the group has one.
  const rebound = new Map<string, Map<LocalBinder['scope'], Expression>>();
  const constantIn = (
    x: Expression & { symbol: string },
    group: Occurrence[],
    scopes: readonly LocalBinder['scope'][]
  ): Expression => {
    const mask = x.symbol;
    const { name } = group[0];
    const unbound = isUnbound(x);
    const find = (f: (o: Occurrence) => boolean): Occurrence | undefined =>
      group.find((o) => f(o) && isUnbound(o.value) === unbound) ??
      group.find(f);
    for (let i = scopes.length - 1; i >= 0; i--) {
      const scope = scopes[i];
      const o = find((o) => o.binder?.scope === scope);
      if (o !== undefined) return o.value;
      let made = rebound.get(mask)?.get(scope);
      const def = scope.bindings.get(mask);
      if (made === undefined && def !== undefined) {
        scope.bindings.delete(mask);
        scope.bindings.set(name, def);
        made = ce._bindingSymbol(name, scope);
        if (made !== undefined) {
          if (!rebound.has(mask)) rebound.set(mask, new Map());
          rebound.get(mask)!.set(scope, made);
        }
      }
      if (made !== undefined) return made;
    }
    // The parameter of a function literal is not an occurrence, so the group
    // of `(i) => D(i^2, i)` has no outermost constant.
    const outermost = find((o) => o.binder?.scope === o.binder?.variable);
    return (outermost ?? group[0]).value;
  };
  const unmask = (
    x: Expression,
    scopes: readonly LocalBinder['scope'][] = []
  ): Expression => {
    if (isSymbol(x)) {
      const group = occurrences.get(x.symbol);
      if (group === undefined) return x;
      const o = group[0];
      if (!o.isCall) return constantIn(x, group, scopes);
      // The name of an opaque operator as an operand (`Derivative(_shadowed1)`)
      return ce._inScope(o.scope, () => ce.symbol(o.name));
    }
    if (!isFunction(x)) return x;
    const local = x.localScope;
    const inner = local === undefined ? scopes : [...scopes, local];
    let changed = false;
    const ops = x.ops.map((op) => {
      const r = unmask(op, inner);
      if (r !== op) changed = true;
      return r;
    });
    const o = occurrences.get(x.operator)?.[0];
    if (o !== undefined && o.isCall)
      return ce._inScope(o.scope, () =>
        withCallableBinding(o.value, () => call(o.name, ops, x))
      );
    return changed ? withOperands(x, ops) : x;
  };

  // The first step of `inner` is the masked `expr`.
  for (const step of inner.slice(1)) {
    const value = unmask(step.value);
    if (sameSyntactic(value, steps.at(-1)!.value)) continue;
    const result: RuleStep = { ...step, value };
    if (step.substeps)
      result.substeps = step.substeps.map((s) => ({
        ...s,
        value: unmask(s.value),
      }));
    steps.push(result);
  }
  return steps;
}

function simplifyNonCommutativeFunction(
  expr: Expression,
  rules: BoxedRuleSet,
  options: Partial<InternalSimplifyOptions>,
  steps: RuleSteps
): RuleSteps {
  let result = replace(expr, rules, {
    recursive: false,
    form: 'canonical',
    useVariations: options.useVariations ?? false,
    // A rule whose repeated wildcard captured a draw is not applied: the two
    // occurrences of `Random()` are two independent values.
    refuseRepeatedDraws: true,
  });

  if (result.length === 0) return steps;

  // The pass applies every rule in order, each to the result of the one
  // before, and the cost check below compares only its LAST value with
  // `expr`. A later rule can rewrite a cheaper intermediate value into a more
  // expensive one: the built-in `sin(x)·sin(y) → (cos(x−y) − cos(x+y))/2`
  // turns the `sin(a)·sin(b)` that an identity just produced back into the
  // input, and `expand` distributes a product that an identity produced. So
  // when the pass ends where it started, or its last value is rejected, keep
  // the cheapest value that the pass reached, if it is cheaper than `expr`.
  // This cannot cycle: the next pass applies the same later rule to that
  // value, and the cost check rejects its more expensive result.
  const cheapestPrefix = (): RuleSteps | undefined => {
    if (result.length < 2) return undefined;
    const costFn =
      options.costFunction ?? ((e: Expression) => expr.engine.costFunction(e));
    let best = -1;
    let bestCost = costFn(expr);
    for (let i = 0; i < result.length - 1; i++) {
      const c = costFn(result[i].value);
      if (c < bestCost) {
        best = i;
        bestCost = c;
      }
    }
    if (best < 0) return undefined;
    const kept = result.slice(0, best + 1);
    const value = simplifyOperands(kept.at(-1)!.value, options);
    // Strictly cheaper, not `isCheaper()` (which accepts an equal cost): the
    // cost then decreases from pass to pass, which is what rules out a cycle.
    if (!(costFn(value) < costFn(expr))) return undefined;
    kept[kept.length - 1] = { ...kept.at(-1)!, value };
    return [...steps, ...kept];
  };

  // Two rules could be conflicting, for example: `ln(xy) = ln(x) + ln(y)`
  // and `ln(x) + ln(y) = ln(xy)`, resulting in a loop. In this case,
  // we bail out, unless a value on the way was cheaper.

  let last = result.at(-1)!.value;
  if (sameSyntactic(last, expr)) return cheapestPrefix() ?? steps;

  // Post-rule operand cleanup: NOT captured as substeps — it stays absorbed
  // into the rule step (as today), so `explain()` attributes it to the rule.
  last = simplifyOperands(last, options);

  // If the simplified expression is not cheaper, we're done.
  //
  // Exception 1: rules that are mathematically preferred even when structurally
  // larger (power combination `-4·2^x → -2^(x+2)`, log rewrites `ln(x^n) →
  // n·ln(x)`, odd-root sign extraction, Abs identities `|xy| → |x||y|`,
  // quotient-power distribution, factorial factoring). Each such rule now tags
  // its step with `purpose: 'transform'` at the source (simplify-log.ts,
  // simplify-abs.ts, simplify-power.ts, simplify-factorial.ts,
  // simplify-rules.ts) instead of the cost gate string-matching on the fragile
  // `because` label. `isTransformPurpose` below is the single check that
  // replaces those per-label predicates.
  const because = result.at(-1)!.because;
  // Expand may produce more nodes but enables term cancellation
  // Accept when expansion reduces terms or eliminates Power-of-Add patterns
  const isExpandWithSimplification =
    because === 'expand' &&
    (() => {
      if (!isFunction(last) || !isFunction(expr)) return false;
      // Fewer terms means cancellation happened
      if (
        expr.operator === 'Add' &&
        last.operator === 'Add' &&
        last.nops < expr.nops
      )
        return true;
      // Expansion eliminated Power(Add(...), n) patterns — the result is flatter
      if (
        expr.operator === 'Add' &&
        last.operator === 'Add' &&
        last.nops <= expr.nops
      ) {
        // Check if original had Power-of-Add that was expanded away
        const hasPowerOfAdd = (e: Expression): boolean => {
          if (isFunction(e, 'Power') && e.op1?.operator === 'Add') return true;
          if (isFunction(e)) return e.ops.some(hasPowerOfAdd);
          return false;
        };
        return hasPowerOfAdd(expr) && !hasPowerOfAdd(last);
      }
      return false;
    })();
  // Steps from rules tagged `purpose: 'transform'` are mathematically
  // preferred rewrites: they are exempt from the cost gate. A pass applies
  // every rule in order, so other rules can fire AFTER the transform, on its
  // result (for example `expand` reordering the sum that
  // `Digamma(1/2) → -2 ln 2 - γ` produced). Those later steps are not
  // exempt: they are gated against the value right after the last transform
  // step, and when they are not cheaper than it the pass stops at that
  // transform step.
  let lastTransform = -1;
  for (let i = result.length - 1; i >= 0; i--) {
    if (result[i].purpose === 'transform') {
      lastTransform = i;
      break;
    }
  }
  if (lastTransform >= 0) {
    if (
      lastTransform < result.length - 1 &&
      !isExpandWithSimplification &&
      !isCheaper(result[lastTransform].value, last, options?.costFunction)
    ) {
      result = result.slice(0, lastTransform + 1);
      last = simplifyOperands(result.at(-1)!.value, options);
    }
  } else if (
    !isCheaper(expr, last, options?.costFunction) &&
    !isExpandWithSimplification
  )
    return cheapestPrefix() ?? steps;

  result.at(-1)!.value = last;
  return [...steps, ...result];
}

/**
 * Does every parameter of this operator's signature accept only booleans?
 * A lazy operator with that shape (the logical connectives) holds plain
 * boolean expressions, never a body/callback/binder operand, so `simplify`
 * may recurse into its operands as it does for a strict operator. See the
 * `def.lazy` branch of `simplifyFunctionOperands`.
 */
function holdsOnlyBooleanOperands(def: BoxedOperatorDefinition): boolean {
  const sig = def.signature.type;
  if (typeof sig === 'string' || sig.kind !== 'signature') return false;
  const params: Type[] = [
    ...(sig.args?.map((x) => x.type) ?? []),
    ...(sig.optArgs?.map((x) => x.type) ?? []),
    ...(sig.variadicArg ? [sig.variadicArg.type] : []),
  ];
  if (params.length === 0) return false;
  return params.every((t) => isSubtype(t, 'boolean'));
}
